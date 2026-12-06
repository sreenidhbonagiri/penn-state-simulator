import * as THREE from 'three';
import { solveTwoBoneIK } from '../bike/twoBoneIK';
import { breath, drift, type IdleLife } from './idleLife';

/**
 * A relaxed standing pose layered on the library's idle clip.
 *
 * The only idle loops in the CC0 library are a guard-ready stance (feet wide
 * and staggered, hips and shoulders twisted, fists up by the hips) and a
 * talking idle with hand gestures. Neither reads as a student waiting on a
 * walk. The clip still drives the breathing in the spine, neck and head; on
 * top of it this squares the hips and shoulders to the facing direction, sets
 * the feet hip-width apart and pointing ahead, lets the arms hang beside the
 * thighs with a soft elbow, and opens the fists.
 *
 * Everything is blended by `weight` (the idle clip's effective weight), so the
 * cross-fades into and out of walking stay continuous.
 */

export interface StanceRig {
  root: THREE.Object3D;
  pelvis: THREE.Bone;
  spine: THREE.Bone;
  /** spine_01..03 then neck_01: tilted back to stand the torso up. */
  chain: THREE.Bone[];
  neck: THREE.Bone | null;
  legs: Array<{
    side: number;
    upper: THREE.Bone;
    lower: THREE.Bone;
    foot: THREE.Bone;
    ball: THREE.Bone;
    /** Clip pose of the ankle, read before the hips move (scratch). */
    ankle: THREE.Vector3;
    ankleQ: THREE.Quaternion;
  }>;
  arms: Array<{
    side: number;
    upper: THREE.Bone;
    lower: THREE.Bone;
    hand: THREE.Bone;
    handRest: THREE.Quaternion;
    /** First thumb joint: its direction from the wrist says which way the palm faces. */
    thumb: THREE.Bone | null;
  }>;
  /** Rest height of the pelvis above the ankles, in the root's frame (0 if unknown). */
  hipAboveAnkle: number;
  /** `keep`: how much of the clip's fist curl this joint keeps at idle. */
  fingers: Array<{ bone: THREE.Bone; rest: THREE.Quaternion; keep: number }>;
  /** Head orientation relative to the root in the rest pose (looking ahead). */
  head: { bone: THREE.Bone; rest: THREE.Quaternion } | null;
}

/** Ankles this far either side of the centre line (player metres). */
export const STANCE_HALF_WIDTH = 0.1;
/** Toes turn out this much from straight ahead (rad). */
const TOE_OUT = 0.12;
/** How far the fingers open from the clip's curl toward the straight rest pose. */
export const FINGER_RELAX = 0.65;
/** How far the head turns from the clip toward looking straight ahead. */
const HEAD_LEVEL = 0.85;
/** Hips this far below full leg extension when standing (root units). */
export const KNEE_SOFT = 0.012;
/** Hand this fraction of the arm's length below the shoulder: a soft elbow. */
export const ARM_HANG = 0.955;
/**
 * Standing posture, as the forward lean (rad) of each back segment:
 * spine_01>02 and 02>03 (lower and middle back) and 03>neck (upper back).
 * The guard idle hunches ~22° overall; tilting the whole upper back straight
 * instead arched the middle back and pushed the chest out. A relaxed spine
 * curves gently forward, more toward the top, with the shoulders about over
 * the hips. NECK_LEAN is the neck-to-head lean (the head level).
 */
export const SPINE_CURVE = [0.05, 0.1, 0.24];
/** Lean of the pelvis-to-spine_01 segment: the pelvis level, not tipped forward (bottom out). */
export const PELVIS_LEAN = 0.03;
export const NECK_LEAN = 0.12;
/**
 * Weight shift at full lean onto one foot (root units / rad): hips over toward
 * that foot, its hip a little higher (the other knee softens), and the
 * shoulders tilting gently the other way.
 */
export const WEIGHT_SHIFT = { hips: 0.026, drop: 0.008, hipTilt: 0.05, shoulderCounter: 1.1 };
/** Chest lift per breath (rad) and how far a glance turns the neck vs the head. */
export const BREATH_CHEST = 0.011;
export const GLANCE_NECK_SHARE = 0.35;

/**
 * A relaxed hand curls most at the knuckles and least at the finger tips,
 * the little finger a touch more than the index; the thumb stays loose. Keeping
 * an even share of the clip's fist at every joint reads as a claw instead.
 */
export function fingerKeep(finger: string, joint: number): number {
  if (finger === 'thumb') return 0.25;
  const byJoint = [0.34, 0.2, 0.12][joint - 1] ?? 0.15;
  const byFinger = { index: 0.85, middle: 1, ring: 1.08, pinky: 1.15 }[finger] ?? 1;
  return byJoint * byFinger;
}

/**
 * Collect the bones. Call while the skeleton is still in its rest pose (before
 * any clip has played): finger and hand rest rotations are read here.
 */
export function stanceRigFromBones(root: THREE.Object3D, bones: Map<string, THREE.Bone>): StanceRig | null {
  const get = (n: string) => bones.get(n);
  const pelvis = get('pelvis');
  const spine = get('spine_01');
  if (!pelvis || !spine) return null;
  const legs: StanceRig['legs'] = [];
  const arms: StanceRig['arms'] = [];
  for (const [s, side] of [['l', -1], ['r', 1]] as const) {
    const upper = get(`thigh_${s}`);
    const lower = get(`calf_${s}`);
    const foot = get(`foot_${s}`);
    const ball = get(`ball_${s}`);
    if (upper && lower && foot && ball) {
      legs.push({ side, upper, lower, foot, ball, ankle: new THREE.Vector3(), ankleQ: new THREE.Quaternion() });
    }
    const ua = get(`upperarm_${s}`);
    const la = get(`lowerarm_${s}`);
    const hand = get(`hand_${s}`);
    if (ua && la && hand) {
      arms.push({ side, upper: ua, lower: la, hand, handRest: hand.quaternion.clone(), thumb: get(`thumb_01_${s}`) ?? null });
    }
  }
  const fingers: StanceRig['fingers'] = [];
  for (const [name, bone] of bones) {
    const m = /^(thumb|index|middle|ring|pinky)_0([1-3])_[lr]$/.exec(name);
    if (m) fingers.push({ bone, rest: bone.quaternion.clone(), keep: fingerKeep(m[1]!, Number(m[2])) });
  }
  const headBone = get('Head');
  let head: StanceRig['head'] = null;
  if (headBone) {
    root.updateMatrixWorld(true);
    const rest = root.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(headBone.getWorldQuaternion(new THREE.Quaternion()));
    head = { bone: headBone, rest };
  }
  let hipAboveAnkle = 0;
  if (legs.length > 0) {
    root.updateMatrixWorld(true);
    const y = (b: THREE.Object3D) => root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).y;
    hipAboveAnkle = y(pelvis) - legs.reduce((s, l) => s + y(l.foot), 0) / legs.length;
  }
  const chain = ['spine_01', 'spine_02', 'spine_03'].map(get).filter((b): b is THREE.Bone => !!b);
  return { root, pelvis, spine, chain, neck: get('neck_01') ?? null, legs, arms, fingers, head, hipAboveAnkle };
}

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _t = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _footQ = new THREE.Quaternion();

function rotateAboutUp(o: THREE.Object3D, angle: number): void {
  rotateAbout(o, UP, angle);
}

function rotateAbout(o: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
  _q.setFromAxisAngle(axis, angle);
  o.getWorldQuaternion(_wq).premultiply(_q);
  if (o.parent) _wq.premultiply(o.parent.getWorldQuaternion(_pq).invert());
  o.quaternion.copy(_wq);
  o.updateWorldMatrix(false, true);
}

/** Yaw (rad) of the line from `a` to `b` in the root's frame, about +Y. */
function lineYaw(root: THREE.Object3D, a: THREE.Object3D, b: THREE.Object3D): number {
  root.worldToLocal(a.getWorldPosition(_a));
  root.worldToLocal(b.getWorldPosition(_b));
  return Math.atan2(_b.z - _a.z, _b.x - _a.x);
}

const _side = new THREE.Vector3();
const _fwdAxis = new THREE.Vector3();
const _upAxis = new THREE.Vector3();

/** Forward lean (rad) of the line from `a` to `b` in the root's frame (forward is -z). */
export function leanOf(root: THREE.Object3D, a: THREE.Object3D, b: THREE.Object3D): number {
  root.worldToLocal(a.getWorldPosition(_a));
  root.worldToLocal(b.getWorldPosition(_b));
  return Math.atan2(-(_b.z - _a.z), _b.y - _a.y);
}

/**
 * Tilt `bones` back about the body's side axis, sharing the angle, until the
 * line `from`-`to` leans `target`. The hips and legs do not move.
 */
function standUp(
  rig: StanceRig,
  bones: THREE.Bone[],
  share: number[],
  from: THREE.Object3D,
  to: THREE.Object3D,
  target: number,
  w: number,
): void {
  if (!bones.length) return;
  _side.set(1, 0, 0).transformDirection(rig.root.matrixWorld);
  // Lower joints swing the line further per radian; two passes converge.
  for (let pass = 0; pass < 2; pass++) {
    const excess = leanOf(rig.root, from, to) - target;
    if (excess <= 0.002) return;
    bones.forEach((b, i) => rotateAbout(b, _side, excess * w * (share[i] ?? 1 / bones.length)));
  }
}

/**
 * Set each back segment to its relaxed lean, bottom up (each bone's segment
 * depends only on it and the bones below, which are already set).
 */
function shapeSpine(rig: StanceRig, w: number): void {
  _side.set(1, 0, 0).transformDirection(rig.root.matrixWorld);
  rig.chain.forEach((bone, i) => {
    const child = rig.chain[i + 1] ?? rig.neck;
    if (!child) return;
    const target = SPINE_CURVE[i] ?? SPINE_CURVE[SPINE_CURVE.length - 1]!;
    rotateAbout(bone, _side, (leanOf(rig.root, bone, child) - target) * w);
  });
}

const _f = new THREE.Vector3();
const _want = new THREE.Vector3();
const _cross = new THREE.Vector3();

/**
 * Roll the forearm about its own axis (the hand stays put) until the thumb
 * points forward and a little inward: palm to the thigh, as a relaxed arm hangs.
 */
function palmToThigh(rig: StanceRig, arm: StanceRig['arms'][number], w: number): void {
  const { root } = rig;
  arm.lower.getWorldPosition(_a);
  arm.hand.getWorldPosition(_b);
  _f.subVectors(_b, _a).normalize();
  arm.thumb!.getWorldPosition(_t).sub(_b);
  _t.addScaledVector(_f, -_t.dot(_f)).normalize();
  // Forward is -z in the root's frame; inward is toward the centre line.
  _want.set(-arm.side * 0.45, 0, -0.9).transformDirection(root.matrixWorld);
  _want.addScaledVector(_f, -_want.dot(_f)).normalize();
  const angle = Math.atan2(_cross.crossVectors(_t, _want).dot(_f), _t.dot(_want));
  rotateAbout(arm.lower, _f, angle * w);
}

/** Lay the relaxed stance over the current (clip) pose. */
export function applyRelaxedStance(rig: StanceRig, weight: number, life?: IdleLife): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 0.001) return;
  const { root } = rig;
  root.updateMatrixWorld(true);

  // Square the hips, then the shoulders, to the facing direction. (The root
  // only yaws, so its up axis is world up.)
  const [legL, legR] = rig.legs[0]?.side === -1 ? [rig.legs[0], rig.legs[1]] : [rig.legs[1], rig.legs[0]];
  if (legL && legR) rotateAboutUp(rig.pelvis, lineYaw(root, legL.upper, legR.upper) * w);
  const [armL, armR] = rig.arms[0]?.side === -1 ? [rig.arms[0], rig.arms[1]] : [rig.arms[1], rig.arms[0]];
  if (armL && armR) rotateAboutUp(rig.spine, lineYaw(root, armL.upper, armR.upper) * w);

  // Centre the pelvis over the feet (the guard stance carries it back).
  // The clips' feet, before the hips move.
  let ankleY = 0;
  for (const leg of rig.legs) {
    leg.foot.getWorldQuaternion(leg.ankleQ);
    root.worldToLocal(leg.foot.getWorldPosition(leg.ankle));
    ankleY += leg.ankle.y / rig.legs.length;
  }

  if (rig.pelvis.parent) {
    rig.pelvis.getWorldPosition(_a);
    root.worldToLocal(_a);
    _a.x *= 1 - w;
    const shift = life?.shift ?? 0;
    _a.x += shift * WEIGHT_SHIFT.hips * w;
    _a.y -= Math.abs(shift) * WEIGHT_SHIFT.drop * w;
    _a.z = THREE.MathUtils.lerp(_a.z, 0.02, w);
    // The guard idle crouches ~4 cm; stand up to just short of locked knees.
    if (rig.hipAboveAnkle > 0 && rig.legs.length > 0) {
      const stand = ankleY + rig.hipAboveAnkle - KNEE_SOFT;
      if (stand > _a.y) _a.y = THREE.MathUtils.lerp(_a.y, stand, w);
    }
    root.localToWorld(_a);
    rig.pelvis.parent.worldToLocal(_a);
    rig.pelvis.position.copy(_a);
    rig.pelvis.updateWorldMatrix(false, true);
    // Level the pelvis (the guard clip tips it forward, which throws the
    // chest out ahead of the hips); the legs are solved after this.
    if (rig.chain[0]) {
      _side.set(1, 0, 0).transformDirection(root.matrixWorld);
      const tip = leanOf(root, rig.pelvis, rig.chain[0]) - PELVIS_LEAN;
      if (tip > 0) rotateAbout(rig.pelvis, _side, tip * w);
    }
    if (shift) {
      // Hip hike over the standing leg; the torso tilts back the other way.
      _fwdAxis.set(0, 0, 1).transformDirection(root.matrixWorld);
      const tilt = shift * WEIGHT_SHIFT.hipTilt * w;
      rotateAbout(rig.pelvis, _fwdAxis, tilt);
      if (rig.chain[0]) rotateAbout(rig.chain[0], _fwdAxis, -tilt * WEIGHT_SHIFT.shoulderCounter);
    }
  }

  for (const leg of rig.legs) {
    // Keep the clip's foot orientation (flat on the ground) and height.
    _footQ.copy(leg.ankleQ);
    _t.copy(leg.ankle);
    _t.x = THREE.MathUtils.lerp(_t.x, leg.side * STANCE_HALF_WIDTH, w);
    // A slight, natural stagger: the left foot a few centimetres ahead.
    _t.z = THREE.MathUtils.lerp(_t.z, leg.side < 0 ? 0.05 : 0.09, w);
    root.localToWorld(_t);
    // Knees bend forward.
    leg.upper.getWorldPosition(_pole);
    root.worldToLocal(_pole);
    _pole.z -= 1;
    _pole.x += leg.side * 0.1;
    root.localToWorld(_pole);
    solveTwoBoneIK(leg.upper, leg.lower, leg.foot, _t, _pole);
    // Restore the foot's world orientation, then turn it to point ahead
    // (toes slightly out).
    if (leg.foot.parent) {
      _wq.copy(_footQ);
      leg.foot.parent.getWorldQuaternion(_pq).invert();
      leg.foot.quaternion.copy(_pq.multiply(_wq));
      leg.foot.updateWorldMatrix(false, true);
    }
    leg.foot.getWorldPosition(_a);
    leg.ball.getWorldPosition(_b);
    root.worldToLocal(_a);
    root.worldToLocal(_b);
    const heading = Math.atan2(-(_b.x - _a.x), -(_b.z - _a.z));
    const want = -leg.side * TOE_OUT;
    const turn = THREE.MathUtils.euclideanModulo(want - heading + Math.PI, Math.PI * 2) - Math.PI;
    rotateAboutUp(leg.foot, turn * w);
  }

  // A relaxed back with the shoulders over the hips, then the head level.
  shapeSpine(rig, w);
  if (rig.neck && rig.head) standUp(rig, [rig.neck], [1], rig.neck, rig.head.bone, NECK_LEAN, w);
  // Breathing: the upper chest lifts a little on each breath.
  const chest = rig.chain[rig.chain.length - 1];
  if (life && chest) {
    _side.set(1, 0, 0).transformDirection(root.matrixWorld);
    rotateAbout(chest, _side, breath(life) * BREATH_CHEST * w);
  }

  for (const arm of rig.arms) {
    // Hands hang beside the thighs, the elbows soft and slightly back. Arm
    // length is read in the current pose (bone scales above it shear the rest).
    root.worldToLocal(arm.lower.getWorldPosition(_a));
    root.worldToLocal(arm.hand.getWorldPosition(_b));
    arm.upper.getWorldPosition(_t);
    root.worldToLocal(_t);
    const reach = _t.distanceTo(_a) + _a.distanceTo(_b);
    _t.x += arm.side * 0.05;
    _t.y -= reach * ARM_HANG;
    _t.z -= 0.01;
    root.localToWorld(_t);
    arm.hand.getWorldPosition(_a);
    _t.lerp(_a, 1 - w);
    arm.upper.getWorldPosition(_pole);
    root.worldToLocal(_pole);
    _pole.z += 1;
    _pole.x += arm.side * 0.4;
    _pole.y -= 0.3;
    root.localToWorld(_pole);
    solveTwoBoneIK(arm.upper, arm.lower, arm.hand, _t, _pole);
    // Straight wrist (the guard clip cocks it forward), then roll the forearm
    // so the thumb leads and the palm faces the thigh.
    arm.hand.quaternion.slerp(arm.handRest, w);
    arm.hand.updateWorldMatrix(false, true);
    if (arm.thumb) palmToThigh(rig, arm, w);
  }

  for (const f of rig.fingers) f.bone.quaternion.slerp(f.rest, (1 - f.keep) * w);

  // The guard stance tucks the chin; bring the gaze up toward level ahead.
  if (rig.head && rig.head.bone.parent) {
    const hb = rig.head.bone;
    root.getWorldQuaternion(_q).multiply(rig.head.rest);
    hb.getWorldQuaternion(_wq).slerp(_q, HEAD_LEVEL * w);
    hb.parent!.updateWorldMatrix(true, false);
    hb.quaternion.copy(hb.parent!.getWorldQuaternion(_pq).invert().multiply(_wq));
    hb.updateWorldMatrix(false, true);
  }
  // Glances: turn the neck and head together, with a slow drift while holding.
  if (life && rig.head) {
    const yaw = (life.yaw + drift(life) * 0.03) * w;
    const nod = (life.pitch + drift(life) * 0.012) * w;
    _side.set(1, 0, 0).transformDirection(root.matrixWorld);
    _upAxis.set(0, 1, 0).transformDirection(root.matrixWorld);
    if (rig.neck) {
      rotateAbout(rig.neck, _upAxis, yaw * GLANCE_NECK_SHARE);
      rotateAbout(rig.neck, _side, -nod * GLANCE_NECK_SHARE);
    }
    rotateAbout(rig.head.bone, _upAxis, yaw * (1 - GLANCE_NECK_SHARE));
    rotateAbout(rig.head.bone, _side, -nod * (1 - GLANCE_NECK_SHARE));
  }
  root.updateMatrixWorld(true);
}
