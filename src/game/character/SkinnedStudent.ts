import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { LocomotionState } from './CharacterAnimator';
import { LOOK_OPTIONS, type Look } from './appearance';
import { applyRiderPose, riderRigFromBones, type RiderRig, type RiderTargets } from '../bike/riderPose';

/**
 * Rigged, skinned student avatar.
 *
 * Body, eyes, brows and hair are Quaternius "Universal Base Characters" and
 * the clips are the "Universal Animation Library" (both CC0 1.0, same 65-bone
 * humanoid rig, so clips bind by bone name). The free body ships in
 * underwear; everyday clothes (crew-neck tee, jeans, sneakers) are painted on
 * the same skinned surface in the shader, so they bend exactly with the body.
 *
 * The locomotion state still comes from CharacterAnimator (shared with the
 * procedural fallback); this class only picks and blends clips, matching
 * playback rate to ground speed so feet plant instead of skating.
 */

export interface SkinnedStudentAssets {
  body: GLTF;
  hair: GLTF | null;
  anims: GLTF;
  nativeSpeed: Record<string, number>;
}

/** Bind-pose height of the source body (metres). */
const SOURCE_HEIGHT = 1.81;
const FADE = 0.18;

type ClipName =
  | 'Idle_Loop'
  | 'Walk_Loop'
  | 'Jog_Fwd_Loop'
  | 'Sprint_Loop'
  | 'Jump_Start'
  | 'Jump_Loop'
  | 'Jump_Land';

export class SkinnedStudent {
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<ClipName, THREE.AnimationAction>();
  private current: ClipName | null = null;
  private lastState: LocomotionState | null = null;
  private readonly scale: number;
  private readonly nativeSpeed: Record<string, number>;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private bones = new Map<string, THREE.Bone>();
  private riderRig: RiderRig | null | undefined;
  /** Clothing / skin colours the body shader reads (linear RGB). */
  private readonly look = {
    uTop: { value: new THREE.Color() },
    uPants: { value: new THREE.Color() },
    uShoe: { value: new THREE.Color() },
    uSkin: { value: new THREE.Color(1, 1, 1) },
  };
  private hairMats: THREE.MeshStandardMaterial[] = [];

  constructor(assets: SkinnedStudentAssets, height: number) {
    this.root.name = 'SkinnedStudent';
    this.scale = height / SOURCE_HEIGHT;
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
        if (mat && /Superhero/i.test(mat.name)) applyClothing(mat, this.look);
        this.disposables.push(mesh.geometry);
        if (mat) this.disposables.push(mat);
      }
    });

    this.bones = bones;
    if (assets.hair) this.hairMats = attachHair(assets.hair.scene, model, bones, this.disposables);
    this.setLook({ skin: 1, hair: 1, hoodie: 2, pants: 1, shoes: 0 });
    softenProportions(bones);

    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of assets.anims.animations) {
      const name = clip.name as ClipName;
      // Keep rotations everywhere, translation only on the pelvis (bob and
      // jump crouch); per-bone translations/scales from the source rig are
      // identical to bind pose and only cost time.
      clip.tracks = clip.tracks.filter(
        (t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position',
      );
      const action = this.mixer.clipAction(clip);
      if (name === 'Jump_Start' || name === 'Jump_Land') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(name, action);
    }
    this.measureStanceSpeeds(bones);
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

  /** Vertical lift applied to sit the idle pose on the ground (metres). */
  groundOffset = 0;

  getClip(): string | null {
    return this.current;
  }

  update(dt: number, state: LocomotionState, horizontalSpeed: number): void {
    const target = this.clipFor(state, horizontalSpeed);
    if (state !== this.lastState || target !== this.current) {
      this.play(target, state === 'land' ? 0.08 : FADE);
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
  }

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
    this.look.uTop.value.setHex(pick('hoodie'));
    this.look.uPants.value.setHex(pick('pants'));
    this.look.uShoe.value.setHex(pick('shoes'));
    // The body texture's skin is a light tan; tint it toward the choice.
    const ref = new THREE.Color(SKIN_TEXTURE_REF);
    const want = new THREE.Color(pick('skin'));
    this.look.uSkin.value.setRGB(want.r / ref.r, want.g / ref.g, want.b / ref.b);
    for (const m of this.hairMats) m.color.setHex(pick('hair')).multiplyScalar(HAIR_TEXTURE_GAIN);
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

/** Load all avatar assets (dynamic import keeps GLTFLoader out of the main chunk). */
export async function loadSkinnedStudentAssets(base = '/models'): Promise<SkinnedStudentAssets> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const [body, hair, anims, meta] = await Promise.all([
    loader.loadAsync(`${base}/student.glb`),
    loader.loadAsync(`${base}/student-hair.glb`).catch(() => null),
    loader.loadAsync(`${base}/student-anims.glb`),
    fetch(`${base}/student-anims.json`).then((r) => r.json() as Promise<{ nativeSpeed: Record<string, number> }>),
  ]);
  return { body, hair, anims, nativeSpeed: meta.nativeSpeed };
}
