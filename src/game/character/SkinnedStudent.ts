import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { LocomotionState } from './CharacterAnimator';
import { LOOK_OPTIONS, type Look } from './appearance';
import { applyRiderPose, riderRigFromBones, type RiderRig, type RiderTargets } from '../bike/riderPose';
import { groundFeetOnSlope, groundingLegsFromBones, type GroundingLeg, type GroundSampler } from './footGrounding';
import { tuneJump, tuneSprint } from './clipTuning';
import { chestPrintTexture } from './StylizedStudent';
import { applyRelaxedStance, FINGER_RELAX, stanceRigFromBones, type StanceRig } from './relaxedStance';
import { createIdleLife, stepIdleLife } from './idleLife';

/**
 * Rigged, skinned student avatar.
 *
 * Default body: a MakeHuman build (CC0; `tools/avatar/build_makehuman.py`)
 * with modelled tee, jeans, sneakers and hair, on a rig whose rest frames are
 * aligned to the clip rig so the clips drive it unchanged. Its tee, jeans,
 * hair and brows are greyscale and tinted from the Customize swatches.
 *
 * `?avatar=classic`: Quaternius "Universal Base Characters", whose free body
 * ships in underwear; clothes are painted on the skin in the shader.
 *
 * Clips: Quaternius "Universal Animation Library" (CC0 1.0), bound by bone
 * name.
 *
 * The locomotion state still comes from CharacterAnimator (shared with the
 * procedural fallback); this class only picks and blends clips, matching
 * playback rate to ground speed so feet plant instead of skating.
 */

/** Colours for one student (sRGB hex). */
export interface StudentColors {
  skin: number;
  hair: number;
  hoodie: number;
  pants: number;
  shoes: number;
}

export interface SkinnedStudentAssets {
  body: GLTF;
  hair: GLTF | null;
  anims: GLTF;
  nativeSpeed: Record<string, number>;
}

const ANKLE_ABOVE_HEEL = 0.07;
const _s = new THREE.Vector3();

/** Bind-pose height of the source body (metres). */
const SOURCE_HEIGHT = 1.81;
const FADE = 0.18;
/** Blend from a stride into the standing pose: long enough to settle visibly. */
export const SETTLE_FADE = 0.32;
const STRIDES = new Set(['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop']);

type ClipName =
  | 'Idle_Loop'
  | 'Walk_Loop'
  | 'Jog_Fwd_Loop'
  | 'Sprint_Loop'
  | 'Jump_Start'
  | 'Jump_Loop'
  | 'Jump_Land';

/** Shared only by clones of the same template at the same base height. */
export interface StudentRigCache {
  stanceSpeed?: SkinnedStudent['stanceSpeed'];
  print?: THREE.CanvasTexture | null;
}

export class SkinnedStudent {
  readonly root: THREE.Group;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<ClipName, THREE.AnimationAction>();
  private current: ClipName | null = null;
  private lastState: LocomotionState | null = null;
  private readonly scale: number;
  private readonly nativeSpeed: Record<string, number>;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private bones = new Map<string, THREE.Bone>();
  private riderRig: RiderRig | null | undefined;
  private readonly stance: StanceRig | null;
  private readonly groundingLegs: GroundingLeg[];
  /** Clothing / skin colours the body shader reads (linear RGB). */
  private readonly look = {
    uTop: { value: new THREE.Color() },
    uPants: { value: new THREE.Color() },
    uShoe: { value: new THREE.Color() },
    uSkin: { value: new THREE.Color(1, 1, 1) },
  };
  private hairMats: THREE.MeshStandardMaterial[] = [];
  /** MakeHuman body: materials tinted from the Customize swatches. */
  private readonly tinted = new Map<string, THREE.MeshStandardMaterial[]>();
  private readonly tintGain: Record<string, number | string> = {};

  /** True for the MakeHuman body (modelled clothes, own hair; nothing painted). */
  readonly modelled: boolean;

  constructor(
    assets: SkinnedStudentAssets,
    height: number,
    cache?: StudentRigCache,
    root = new THREE.Group(),
  ) {
    this.root = root;
    this.root.name = 'SkinnedStudent';
    const extras = assets.body.asset?.extras as
      | { height?: number; tint?: Record<string, number | string> }
      | undefined;
    const bodyHeight = extras?.height;
    Object.assign(this.tintGain, extras?.tint ?? {});
    this.modelled = typeof bodyHeight === 'number';
    this.scale = height / (this.modelled ? bodyHeight! : SOURCE_HEIGHT);
    this.nativeSpeed = assets.nativeSpeed;

    const model = assets.body.scene;
    // The source faces +Z; the player's forward at yaw 0 is -Z.
    model.rotation.y = Math.PI;
    model.scale.setScalar(this.scale);
    this.root.add(model);

    const bones = new Map<string, THREE.Bone>();
    model.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) bones.set(obj.name, obj as THREE.Bone);
      const mesh = obj as THREE.SkinnedMesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Skinned bounds follow the bind pose; never cull the player.
        mesh.frustumCulled = false;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const part = /^mh_([a-z]+)_/.exec(mat?.name ?? '')?.[1];
        if (part && mat) this.tinted.set(part, [...(this.tinted.get(part) ?? []), mat]);
        if (mat && /Superhero/i.test(mat.name)) {
          applyClothing(mat, this.look);
          if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) slimLimbs(mesh as THREE.SkinnedMesh);
          loosenClothes(mesh.geometry);
        }
        this.disposables.push(mesh.geometry);
        if (mat) this.disposables.push(mat);
      }
    });

    this.bones = bones;
    // "PENN STATE" on the hoodie chest: the builder leaves a decal patch.
    const letters = this.tinted.get('letters') ?? [];
    if (letters.length) {
      const print = cache?.print === undefined ? chestPrintTexture() : cache.print;
      if (cache) cache.print = print;
      else if (print) this.disposables.push(print);
      for (const m of letters) {
        m.map = print;
        m.transparent = true;
        m.depthWrite = false;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -2;
        m.visible = print !== null;
        m.needsUpdate = true;
      }
    }
    if (assets.hair && !this.modelled) this.hairMats = attachHair(assets.hair.scene, model, bones, this.disposables);
    // The brows share the hair texture; colour them with the hair, not white.
    model.traverse((obj) => {
      const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (/eyebrow/i.test(obj.name) && mat?.isMeshStandardMaterial) this.hairMats.push(mat);
    });
    this.setLook({ skin: 1, hair: 1, hoodie: 2, pants: 1, shoes: 0 });
    if (!this.modelled) softenProportions(bones);
    // The clip rig's hips are at the Quaternius body's height; scale its pelvis
    // bob and crouch to a body of other proportions.
    const pelvisMap = this.modelled ? clipPelvisMap(model, assets.anims.scene) : null;
    // Read rest rotations before any clip plays.
    this.stance = stanceRigFromBones(this.root, bones);
    this.groundingLegs = groundingLegsFromBones(bones);

    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of assets.anims.animations) {
      // Keep rotations everywhere, translation only on the pelvis (bob and
      // jump crouch); per-bone translations/scales from the source rig are
      // identical to bind pose and only cost time.
      clip.tracks = clip.tracks.filter(
        (t) =>
          (t.name.endsWith('.quaternion') || t.name === 'pelvis.position') &&
          // The MakeHuman rig has no twist or leaf bones.
          (!this.modelled || bones.has(t.name.slice(0, t.name.lastIndexOf('.')))),
      );
      if (pelvisMap) {
        for (const t of clip.tracks) if (t.name === 'pelvis.position') remapPelvisTrack(t, pelvisMap);
      }
    }
    tuneClips(assets.anims.animations, (clip) => this.lowestFoot(model, clip));
    for (const clip of assets.anims.animations) {
      const name = clip.name as ClipName;
      const action = this.mixer.clipAction(clip);
      if (name === 'Jump_Start' || name === 'Jump_Land') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(name, action);
    }
    if (cache?.stanceSpeed) {
      Object.assign(this.stanceSpeed, cache.stanceSpeed);
    } else {
      this.measureStanceSpeeds(bones);
      if (cache) cache.stanceSpeed = this.stanceSpeed;
    }
    this.play('Idle_Loop', 0);
    this.groundFeet(bones);
  }

  /**
   * Speed at which each loop's planted foot travels backward, at timeScale 1
   * and in player metres. Playback is matched to this rather than to the
   * clip's average root speed: in-place clips sway the pelvis, so the stance
   * foot moves ~16% faster than the average and jog/sprint skated backward.
   */
  readonly stanceSpeed: Partial<Record<ClipName, number>> = {};

  private measureStanceSpeeds(bones: Map<string, THREE.Bone>): void {
    const feet = ['ball_l', 'ball_r'].map((n) => bones.get(n)).filter((b): b is THREE.Bone => !!b);
    if (feet.length === 0) return;
    const p = new THREE.Vector3();
    for (const name of ['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'] as const) {
      const action = this.actions.get(name);
      if (!action) continue;
      const duration = action.getClip().duration;
      if (!(duration > 0)) continue;
      this.mixer.stopAllAction();
      action.reset().play();
      const dt = 1 / 120;
      const steps = Math.ceil(duration / dt);
      const tracks = feet.map(() => [] as Array<[number, number, number]>);
      this.mixer.update(0);
      for (let i = 0; i <= steps; i++) {
        this.root.updateMatrixWorld(true);
        feet.forEach((foot, f) => {
          this.root.worldToLocal(foot.getWorldPosition(p));
          tracks[f]!.push([p.x, p.y, p.z]);
        });
        this.mixer.update(dt);
      }
      const speeds: number[] = [];
      for (const track of tracks) {
        const minY = Math.min(...track.map((s) => s[1]));
        for (let i = 1; i < track.length; i++) {
          const a = track[i - 1]!;
          const b = track[i]!;
          if (a[1] > minY + 0.015 || b[1] > minY + 0.015) continue;
          speeds.push(Math.hypot(b[0] - a[0], b[2] - a[2]) / dt);
        }
      }
      action.stop();
      if (speeds.length < 4) continue;
      speeds.sort((x, y) => x - y);
      const median = speeds[speeds.length >> 1]!;
      if (median > 0.2) this.stanceSpeed[name] = median;
    }
    this.mixer.stopAllAction();
  }

  /**
   * The clips' pelvis height differs slightly from the body's rest pose, which
   * sinks the toes a few centimetres. Lift the model so the ball of the foot in
   * the idle pose sits where it does in the rest pose.
   */
  private groundFeet(bones: Map<string, THREE.Bone>): void {
    const ball = bones.get('ball_l');
    if (!ball) return;
    const model = this.root.children[0];
    this.root.updateMatrixWorld(true);
    const restY = ball.getWorldPosition(new THREE.Vector3()).y;
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    const idleY = ball.getWorldPosition(new THREE.Vector3()).y;
    model.position.y += restY - idleY;
    this.groundOffset = restY - idleY;
  }

  /**
   * Lowest foot point (ball, or heel below the ankle) at each pelvis key of
   * `clip`, in the pelvis parent's units, from a throwaway mixer.
   */
  private lowestFoot(model: THREE.Object3D, clip: THREE.AnimationClip): number[] | null {
    const pelvis = clip.tracks.find((t) => t.name === 'pelvis.position');
    const bones = ['ball_l', 'ball_r', 'foot_l', 'foot_r'].map((n) => model.getObjectByName(n));
    const parent = model.getObjectByName('pelvis')?.parent;
    if (!pelvis || bones.some((b) => !b) || !parent) return null;
    const mixer = new THREE.AnimationMixer(model);
    const action = mixer.clipAction(clip);
    action.play();
    const p = new THREE.Vector3();
    const out: number[] = [];
    for (const t of pelvis.times) {
      action.time = t;
      mixer.update(0);
      model.updateMatrixWorld(true);
      let low = Infinity;
      bones.forEach((b, i) => {
        parent.worldToLocal(b!.getWorldPosition(p));
        // Ankle joints sit ~7 cm above the heel.
        low = Math.min(low, i < 2 ? p.z : p.z - ANKLE_ABOVE_HEEL / parent.getWorldScale(_s).z);
      });
      out.push(low);
    }
    action.stop();
    mixer.uncacheRoot(model);
    return out;
  }

  /** Vertical lift applied to sit the idle pose on the ground (metres). */
  groundOffset = 0;

  getClip(): string | null {
    return this.current;
  }

  update(dt: number, state: LocomotionState, horizontalSpeed: number): void {
    const target = this.clipFor(state, horizontalSpeed);
    if (state !== this.lastState || target !== this.current) {
      const settling = target === 'Idle_Loop' && this.current !== null && STRIDES.has(this.current);
      this.play(target, state === 'land' ? 0.08 : settling ? SETTLE_FADE : FADE);
      this.lastState = state;
    }
    const action = this.current ? this.actions.get(this.current) : null;
    if (action) {
      const native =
        this.stanceSpeed[this.current!] ?? (this.nativeSpeed[this.current!] ?? 0) * this.scale;
      if (native > 0 && horizontalSpeed > 0.05) {
        // Match cadence to ground speed so the planted foot stays put (bounded
        // so a slow walk does not look like a shuffle or a fast one frantic).
        action.timeScale = THREE.MathUtils.clamp(horizontalSpeed / native, 0.6, 1.7);
      } else {
        action.timeScale = 1;
      }
    }
    // Jump_Start hands over to the airborne loop when it finishes.
    if (this.current === 'Jump_Start') {
      const a = this.actions.get('Jump_Start')!;
      if (a.time >= a.getClip().duration - 0.02) this.play('Jump_Loop', 0.12);
    }
    this.mixer.update(dt);
    this.relax(dt);
  }

  /**
   * Relaxed stance over the guard-ready idle clip, by the idle's blend weight;
   * while moving, only open the fists a little.
   */
  private readonly idleLife = createIdleLife();

  private relax(dt: number): void {
    if (!this.stance) return;
    const idle = this.actions.get('Idle_Loop');
    const w = idle && idle.isRunning() ? idle.getEffectiveWeight() : 0;
    stepIdleLife(this.idleLife, dt, w);
    if (w > 0.001) applyRelaxedStance(this.stance, w, this.idleLife);
    if (w < 0.999) {
      const k = (1 - w) * FINGER_RELAX * 0.6;
      for (const f of this.stance.fingers) f.bone.quaternion.slerp(f.rest, k);
    }
  }

  private readonly _fwd = new THREE.Vector3();
  /**
   * After the player's transform is current: lift any foot that the clip left
   * inside sloped ground. Returns the largest lift (m), for checks.
   */
  groundOnSlope(sample: GroundSampler): number {
    if (this.groundingLegs.length === 0) return 0;
    this.root.updateMatrixWorld(true);
    // Player forward is -Z of the root.
    this._fwd.set(0, 0, -1).transformDirection(this.root.matrixWorld);
    this._fwd.y = 0;
    this._fwd.normalize();
    const lift = groundFeetOnSlope(this.groundingLegs, sample, this._fwd);
    this.lastLift = lift;
    return lift;
  }

  /** Largest foot lift applied on the last grounded frame (m). */
  lastLift = 0;

  /** Seated on the bike: idle clip underneath, IK pose on top. */
  updateRiding(dt: number, targets: RiderTargets): void {
    if (this.current !== 'Idle_Loop') this.play('Idle_Loop', 0.1);
    const idle = this.actions.get('Idle_Loop');
    if (idle) idle.timeScale = 1;
    this.lastState = 'idle';
    this.mixer.update(dt);
    if (this.riderRig === undefined) this.riderRig = riderRigFromBones(this.root, this.bones);
    if (this.riderRig) applyRiderPose(this.riderRig, targets);
  }

  /**
   * Apply the Customize choices: skin tone, hair, top (the "hoodie" swatch
   * colours the tee), jeans and sneakers.
   */
  setLook(look: Look): void {
    const pick = (part: keyof Look) => LOOK_OPTIONS[part][look[part]]?.color ?? LOOK_OPTIONS[part][0]!.color;
    this.setLookColors({ skin: pick('skin'), hair: pick('hair'), hoodie: pick('hoodie'), pants: pick('pants'), shoes: pick('shoes') });
  }

  /** The same tints from any colours (sRGB hex): NPC students use this. */
  setLookColors(c: StudentColors): void {
    this.look.uTop.value.setHex(c.hoodie);
    this.look.uPants.value.setHex(c.pants);
    this.look.uShoe.value.setHex(c.shoes);
    // The body texture's skin is a light tan; tint it toward the choice.
    const ref = new THREE.Color(SKIN_TEXTURE_REF);
    const want = new THREE.Color(c.skin);
    this.look.uSkin.value.setRGB(want.r / ref.r, want.g / ref.g, want.b / ref.b);
    for (const m of this.hairMats) m.color.setHex(c.hair).multiplyScalar(HAIR_TEXTURE_GAIN);
    if (this.modelled) this.tintModelled(c);
  }

  /** Show or hide the chest print (MakeHuman body). */
  setPrint(on: boolean): void {
    for (const m of this.tinted.get('letters') ?? []) m.visible = on && !!m.map;
  }

  /** Backpack colour (sRGB hex), or null to leave it off (MakeHuman body). */
  setBackpack(color: number | null): void {
    for (const part of ['pack', 'packpocket', 'strap']) {
      for (const m of this.tinted.get(part) ?? []) {
        m.visible = color !== null;
        if (color !== null) m.color.setHex(color).multiplyScalar(part === 'packpocket' ? 0.8 : part === 'strap' ? 0.7 : 1);
      }
    }
  }

  /**
   * The MakeHuman tee, jeans, hair and brows are greyscale textures; the
   * builder stored the gain that maps their average to the swatch colour.
   */
  private tintModelled(c: StudentColors): void {
    const gain = (k: string) => {
      const g = this.tintGain[k];
      return typeof g === 'number' && g > 0 ? g : 1;
    };
    const set = (part: string, hex: number, k: number) => {
      for (const m of this.tinted.get(part) ?? []) m.color.setHex(hex).multiplyScalar(k);
    };
    set('tee', c.hoodie, gain('tee'));
    set('hoodie', c.hoodie, gain('hoodie'));
    // Ribbed cuffs and waistband: the same fleece colour, a shade deeper.
    set('rib', c.hoodie, gain('rib') * 0.78);
    // White lettering; navy on light hoodies so it stays readable.
    const light = new THREE.Color(c.hoodie).getHSL({ h: 0, s: 0, l: 0 }).l > 0.5;
    set('letters', light ? 0x1b2c55 : 0xffffff, 1);
    set('jeans', c.pants, gain('jeans'));
    // The sneakers' texture is white; the swatch tints it directly.
    set('shoe', c.shoes, 1);
    set('hair', c.hair, gain('hair'));
    // Brows are near-black in the texture: never brighten them past the hair.
    set('brow', c.hair, Math.min(gain('brow'), gain('hair')));
    const refHex = this.tintGain.skinRef;
    const ref = new THREE.Color(typeof refHex === 'string' ? refHex : SKIN_TEXTURE_REF);
    const want = new THREE.Color(c.skin);
    for (const m of this.tinted.get('skin') ?? []) m.color.setRGB(want.r / ref.r, want.g / ref.g, want.b / ref.b);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    for (const d of this.disposables) d.dispose();
  }

  private clipFor(state: LocomotionState, speed: number): ClipName {
    switch (state) {
      case 'walk':
        return 'Walk_Loop';
      case 'sprint':
        return speed > 5.6 ? 'Sprint_Loop' : 'Jog_Fwd_Loop';
      case 'jump':
        return this.current === 'Jump_Loop' ? 'Jump_Loop' : 'Jump_Start';
      case 'fall':
        return 'Jump_Loop';
      case 'land':
        return 'Jump_Land';
      case 'idle':
      default:
        return 'Idle_Loop';
    }
  }

  private play(name: ClipName, fade: number): void {
    const next = this.actions.get(name);
    if (!next || this.current === name) return;
    const prev = this.current ? this.actions.get(this.current) : null;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, false);
    else if (prev) prev.stop();
    this.current = name;
  }
}

/**
 * The free base body is a "Superhero" build. Narrow the chest and pull the
 * shoulders in so it reads as an ordinary student. The clips only drive
 * rotations (and pelvis position), so these rest-pose scales survive animation.
 * The neck takes the inverse scale so the head keeps its shape.
 */
export const CHEST_WIDTH = 0.88;
export const CHEST_DEPTH = 0.94;
function softenProportions(bones: Map<string, THREE.Bone>): void {
  const chest = bones.get('spine_03');
  const neck = bones.get('neck_01');
  const waist = bones.get('spine_02');
  if (chest) chest.scale.set(CHEST_WIDTH, 1, CHEST_DEPTH);
  if (neck) neck.scale.set(1 / CHEST_WIDTH, 1, 1 / CHEST_DEPTH);
  // Undo the wasp waist a little.
  if (waist) waist.scale.set(1.04, 1, 1.04);
}

/**
 * Radial scale per limb bone: vertices skinned to the bone move toward its
 * axis (bone origin to child origin, in the bind pose), so the superhero
 * musculature thins to an ordinary build without changing bone lengths, joint
 * positions or the animation. Blended by skin weight, so joints stay smooth.
 */
export const LIMB_SLIM: Record<string, [child: string, scale: number]> = {
  upperarm_l: ['lowerarm_l', 0.8],
  upperarm_r: ['lowerarm_r', 0.8],
  lowerarm_l: ['hand_l', 0.86],
  lowerarm_r: ['hand_r', 0.86],
  thigh_l: ['calf_l', 0.9],
  thigh_r: ['calf_r', 0.9],
  calf_l: ['foot_l', 0.9],
  calf_r: ['foot_r', 0.9],
  neck_01: ['Head', 0.86],
  clavicle_l: ['upperarm_l', 0.88],
  clavicle_r: ['upperarm_r', 0.88],
};

export function slimLimbs(mesh: THREE.SkinnedMesh): void {
  const geo = mesh.geometry;
  if (geo.userData.slimmed) return;
  const skel = mesh.skeleton;
  const index = new Map(skel.bones.map((b, i) => [b.name, i] as const));
  const origin = (i: number) => new THREE.Vector3().setFromMatrixPosition(skel.boneInverses[i]!.clone().invert());
  const segs = new Map<number, { a: THREE.Vector3; ab: THREE.Vector3; len2: number; k: number }>();
  for (const [name, [child, k]] of Object.entries(LIMB_SLIM)) {
    const i = index.get(name);
    const j = index.get(child);
    if (i === undefined || j === undefined) continue;
    const a = origin(i);
    const ab = origin(j).sub(a);
    segs.set(i, { a, ab, len2: ab.lengthSq(), k });
  }
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute;
  const sw = geo.getAttribute('skinWeight') as THREE.BufferAttribute;
  if (!pos || !si || !sw || segs.size === 0) return;
  const bindInv = mesh.bindMatrixInverse;
  const p = new THREE.Vector3();
  const proj = new THREE.Vector3();
  const delta = new THREE.Vector3();
  for (let v = 0; v < pos.count; v++) {
    p.fromBufferAttribute(pos, v).applyMatrix4(mesh.bindMatrix);
    delta.set(0, 0, 0);
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(v, c);
      if (w <= 0) continue;
      const seg = segs.get(si.getComponent(v, c));
      if (!seg) continue;
      const t = THREE.MathUtils.clamp(proj.subVectors(p, seg.a).dot(seg.ab) / seg.len2, 0, 1);
      proj.copy(seg.a).addScaledVector(seg.ab, t);
      delta.addScaledVector(proj.sub(p), w * (1 - seg.k));
    }
    if (delta.lengthSq() === 0) continue;
    p.add(delta).applyMatrix4(bindInv);
    pos.setXYZ(v, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.userData.slimmed = true;
}

/**
 * The clothes are painted on the skin, so they read as leggings and a
 * compression shirt. Push the clothed regions out along the (welded) normal:
 * the jeans widen toward the hem like a straight cut, and the tee stands off
 * the waist so it drapes from the chest instead of following the V-taper.
 * Regions match the paint masks in applyClothing (bind-pose height), with
 * soft edges so the surface never steps.
 */
export function loosenClothes(geo: THREE.BufferGeometry): void {
  if (geo.userData.loosened) return;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  if (!pos || !nrm) return;
  const ss = THREE.MathUtils.smoothstep;
  const key = (i: number) => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
  // Weld split vertices (UV / hard-edge seams) so they move together.
  const welded = new Map<string, THREE.Vector3>();
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    const n = welded.get(k) ?? new THREE.Vector3();
    n.x += nrm.getX(i);
    n.y += nrm.getY(i);
    n.z += nrm.getZ(i);
    welded.set(k, n);
  }
  for (const n of welded.values()) n.normalize();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ax = Math.abs(pos.getX(i));
    const jeans = ss(y, 0.12, 0.16) * (1 - ss(y, 0.97, 1.0));
    const jeansOff = jeans * (0.007 + 0.012 * (1 - ss(y, 0.2, 0.55)));
    const collar = 1.47 + 0.09 * ss(ax, 0.065, 0.15);
    const shirt = ss(y, 0.95, 0.98) * (1 - ss(y, collar - 0.04, collar)) * (1 - ss(ax, 0.33, 0.37));
    const waist = ss(y, 0.96, 1.05) * (1 - ss(y, 1.12, 1.28));
    const shirtOff = shirt * (0.009 + 0.016 * waist);
    const off = Math.max(jeansOff, shirtOff);
    if (off <= 0) continue;
    const n = welded.get(key(i))!;
    pos.setXYZ(i, pos.getX(i) + n.x * off, y + n.y * off, pos.getZ(i) + n.z * off);
  }
  pos.needsUpdate = true;
  geo.userData.loosened = true;
}

/** Average sRGB skin colour of the source body texture. */
const SKIN_TEXTURE_REF = 0xd9a283;
/**
 * The hair texture is near-neutral; this gain on a swatch (linear) lands the
 * shaded hair close to the swatch colour (checked against Dark brown and Blond).
 */
const HAIR_TEXTURE_GAIN = 7;

/** Rebind the head-rigged hair mesh to the body's bones by name. */
function attachHair(
  hairScene: THREE.Object3D,
  model: THREE.Object3D,
  bones: Map<string, THREE.Bone>,
  disposables: Array<{ dispose: () => void }>,
): THREE.MeshStandardMaterial[] {
  const mats: THREE.MeshStandardMaterial[] = [];
  const meshes: THREE.SkinnedMesh[] = [];
  hairScene.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(obj as THREE.SkinnedMesh);
  });
  const body = (() => {
    let found: THREE.SkinnedMesh | null = null;
    model.traverse((obj) => {
      if (!found && (obj as THREE.SkinnedMesh).isSkinnedMesh) found = obj as THREE.SkinnedMesh;
    });
    return found as THREE.SkinnedMesh | null;
  })();
  if (!body) return mats;
  for (const hair of meshes) {
    const src = hair.skeleton;
    const mapped = src.bones.map((b) => bones.get(b.name));
    if (mapped.some((b) => !b)) continue;
    const skeleton = new THREE.Skeleton(mapped as THREE.Bone[], src.boneInverses);
    hair.removeFromParent();
    body.parent!.add(hair);
    hair.bind(skeleton, body.bindMatrix);
    hair.castShadow = true;
    hair.frustumCulled = false;
    const mat = hair.material as THREE.MeshStandardMaterial;
    if (mat) {
      // Dark brown, slightly sheened (the source texture is near-neutral).
      mat.color.setRGB(0.42, 0.27, 0.17);
      mat.roughness = 0.6;
      disposables.push(mat);
      mats.push(mat);
    }
    disposables.push(hair.geometry);
  }
  return mats;
}

/**
 * Paint everyday clothes onto the body by bind-pose region: sneakers, jeans,
 * a navy crew-neck tee with short sleeves. Clothing areas drop most of the
 * anatomy normal map and get fabric weave / denim grain and fabric roughness.
 */
type LookUniforms = Record<'uTop' | 'uPants' | 'uShoe' | 'uSkin', { value: THREE.Color }>;

function applyClothing(material: THREE.MeshStandardMaterial, look: LookUniforms): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, look);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBind;
uniform vec3 uTop;
uniform vec3 uPants;
uniform vec3 uShoe;
uniform vec3 uSkin;
float clothMask;
float clothRough;
float stHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  float y = vBind.y;
  float ax = abs(vBind.x);
  float shoe = 1.0 - step(0.13, y);
  float sole = 1.0 - step(0.035, y);
  float jeans = step(0.13, y) * (1.0 - step(1.0, y));
  // Crew neck: low in front, at the neck behind, rising over the trapezius
  // so the shoulders are covered. Sleeves end mid upper-arm.
  float collar = mix(1.515, 1.47, step(-0.005, vBind.z)) + 0.09 * smoothstep(0.065, 0.15, ax);
  float hemY = 0.965;
  float shirt = step(hemY, y) * (1.0 - step(collar, y)) * (1.0 - step(0.37, ax));
  float rib = shirt * (1.0 - step(0.012, collar - y)); // collar rib
  float hem = shirt * (1.0 - step(0.018, y - hemY));
  vec3 col = diffuseColor.rgb * uSkin;
  clothRough = 0.0;
  // Mid-wash denim: twill diagonal, lighter on thighs and knees, darker seams.
  float twill = sin((vBind.x + vBind.y) * 900.0) * 0.5 + 0.5;
  float fade = smoothstep(0.35, 0.75, y) * (1.0 - smoothstep(0.75, 0.95, y)) + (1.0 - smoothstep(0.0, 0.05, abs(y - 0.5)));
  // (Linear colour: these sit in the lighting pipeline, not sRGB.)
  vec3 denim = mix(uPants * 0.75, uPants * 1.6, fade * 0.65) * (0.88 + 0.12 * twill);
  // Heather-grey jersey: two-tone fleck.
  float fleck = stHash(floor(vBind.xy * 700.0) + floor(vBind.z * 700.0));
  vec3 tee = uTop * mix(0.82, 1.12, fleck);
  tee *= 1.0 - 0.3 * (rib + hem);
  vec3 sneaker = mix(uShoe, vec3(0.75, 0.73, 0.69), sole);
  col = mix(col, denim, jeans);
  col = mix(col, tee, shirt);
  col = mix(col, sneaker, shoe);
  clothMask = clamp(jeans + shirt + shoe, 0.0, 1.0);
  clothRough = jeans * 0.92 + shirt * 0.95 + shoe * 0.7;
  diffuseColor.rgb = col;
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, clothRough, clothMask);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
// Fabric hides most of the anatomy sculpt (abs / pecs) in the normal map.
normal = normalize(mix(normal, nonPerturbedNormal, clothMask * 0.85));`,
      );
  };
  material.customProgramCacheKey = () => 'student-clothing';
  material.needsUpdate = true;
}

export interface PelvisMap {
  /** Rest pelvis position of the body and of the clip rig (parent frame). */
  body: THREE.Vector3;
  clip: THREE.Vector3;
  /** Body leg length over clip-rig leg length. */
  k: number;
}

function legLength(root: THREE.Object3D): number {
  root.updateMatrixWorld(true);
  const p = (n: string) => root.getObjectByName(n)?.getWorldPosition(new THREE.Vector3());
  const [a, b, c] = [p('thigh_l'), p('calf_l'), p('foot_l')];
  return a && b && c ? a.distanceTo(b) + b.distanceTo(c) : 0;
}

/**
 * How to carry the clip rig's pelvis motion onto a body of other proportions:
 * the offset from the clip's rest pelvis, scaled by leg length, about the
 * body's own rest pelvis. (Scaling the raw position instead bends the knees
 * whenever the pelvis bone sits at a different height above the hips.)
 */
export function clipPelvisMap(body: THREE.Object3D, clipScene: THREE.Object3D): PelvisMap | null {
  const bp = body.getObjectByName('pelvis');
  const cp = clipScene.getObjectByName('pelvis');
  const lb = legLength(body);
  const lc = legLength(clipScene);
  if (!bp || !cp || !(lb > 0) || !(lc > 0)) return null;
  // World lengths: the body may be scaled; positions are in the unscaled parent frame.
  const sb = bp.parent ? bp.parent.getWorldScale(new THREE.Vector3()).x : 1;
  const sc = cp.parent ? cp.parent.getWorldScale(new THREE.Vector3()).x : 1;
  return { body: bp.position.clone(), clip: cp.position.clone(), k: lb / sb / (lc / sc) };
}

const tuned = new WeakSet<THREE.AnimationClip>();
/**
 * Natural sprint and jump (clipTuning.ts); once per clip set, which is shared.
 * `lowestFoot` samples the lowest foot height at each pelvis key; after tuning,
 * the pelvis is moved so that profile matches the original clip, so the feet
 * touch down (and leave the ground) exactly when they did before.
 */
function tuneClips(clips: THREE.AnimationClip[], lowestFoot: (clip: THREE.AnimationClip) => number[] | null): void {
  const by = (n: string) => clips.find((c) => c.name === n);
  const walk = by('Walk_Loop');
  const keepContact = (clip: THREE.AnimationClip, edit: () => void) => {
    const before = lowestFoot(clip);
    edit();
    const after = lowestFoot(clip);
    const pelvis = clip.tracks.find((t) => t.name === 'pelvis.position');
    if (before && after && pelvis) holdFootProfile(pelvis, before, after);
  };
  // The jog plays on the way up to sprint speed: same treatment.
  for (const run of [by('Sprint_Loop'), by('Jog_Fwd_Loop')]) {
    if (run && walk && !tuned.has(run)) {
      keepContact(run, () => tuneSprint(run, walk));
      tuned.add(run);
    }
  }
  const [start, loop, land, idle] = ['Jump_Start', 'Jump_Loop', 'Jump_Land', 'Idle_Loop'].map(by);
  if (start && loop && land && idle && !tuned.has(start)) {
    tuneJump(start, loop, land, idle);
    // Landing: the feet stay planted through the absorb.
    const after = lowestFoot(land);
    const pelvis = land.tracks.find((t) => t.name === 'pelvis.position');
    if (after && pelvis) holdFootProfile(pelvis, after.map(() => Math.min(...after)), after);
    tuned.add(start);
  }
}

/**
 * Lower or raise each pelvis key by how much the lowest foot moved (heights
 * in the pelvis's parent frame, which is Z-up in this rig).
 */
export function holdFootProfile(pelvis: THREE.KeyframeTrack, before: number[], after: number[]): void {
  const n = Math.min(pelvis.times.length, before.length, after.length);
  for (let k = 0; k < n; k++) pelvis.values[k * 3 + 2]! -= after[k]! - before[k]!;
}

const remapped = new WeakSet<THREE.KeyframeTrack>();
export function remapPelvisTrack(track: THREE.KeyframeTrack, map: PelvisMap): void {
  if (remapped.has(track)) return;
  const v = track.values;
  const b = [map.body.x, map.body.y, map.body.z];
  const c = [map.clip.x, map.clip.y, map.clip.z];
  for (let i = 0; i < v.length; i++) v[i] = b[i % 3]! + map.k * (v[i]! - c[i % 3]!);
  remapped.add(track);
}

/**
 * The MakeHuman student (modelled clothes) unless `?avatar=classic` asks for
 * the earlier Quaternius body with painted clothes.
 */
export function useClassicBody(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('avatar') === 'classic';
}

/** Load all avatar assets (dynamic import keeps GLTFLoader out of the main chunk). */
export async function loadSkinnedStudentAssets(base = '/models'): Promise<SkinnedStudentAssets> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const classic = useClassicBody();
  const [body, hair, anims, meta] = await Promise.all([
    loader.loadAsync(`${base}/${classic ? 'student.glb' : 'student-mh.glb'}`),
    classic ? loader.loadAsync(`${base}/student-hair.glb`).catch(() => null) : null,
    loader.loadAsync(`${base}/student-anims.glb`),
    fetch(`${base}/student-anims.json`).then((r) => r.json() as Promise<{ nativeSpeed: Record<string, number> }>),
  ]);
  return { body, hair, anims, nativeSpeed: meta.nativeSpeed };
}
