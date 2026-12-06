import * as THREE from 'three';

/**
 * Tone down the animation library's athletic clips so the student moves like
 * an ordinary person.
 *
 * The CC0 library's sprint is a track sprint (torso pitched ~30° past the
 * walk, arms pumping through ~80°, knees folding to 50°), and its jump is a
 * gymnast's: a 35 cm squat wind-up, knees tucked to the chest in the air and
 * a 45 cm squat on landing. These edits run once on load, on the same rig, so
 * every body that uses the clips gets them:
 *
 *  - `scaleAboutMean`: shrink a bone's swing about its average rotation
 *    (arm swing, shoulder twist, leg drive) without changing its phase.
 *  - `shiftMean`: move a bone's average rotation part of the way toward the
 *    same bone's average in a reference clip (the walk's upright torso, the
 *    idle's standing legs), keeping its motion around that average.
 *  - `towardPose`: pull every key toward a reference pose (a softer crouch).
 *
 * Stride speed is re-measured from the edited clips (SkinnedStudent), so
 * playback still matches ground speed and the feet do not slide.
 */

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();
const _m = new THREE.Quaternion();
const _i = new THREE.Quaternion();

/** Normalised average of a quaternion track (signs aligned to the first key). */
export function meanRotation(values: ArrayLike<number>): THREE.Quaternion {
  const n = values.length / 4;
  const sum = new THREE.Vector4(0, 0, 0, 0); // Vector4() defaults to w = 1
  const ref = new THREE.Vector4(values[0], values[1], values[2], values[3]);
  const v = new THREE.Vector4();
  for (let k = 0; k < n; k++) {
    v.set(values[k * 4]!, values[k * 4 + 1]!, values[k * 4 + 2]!, values[k * 4 + 3]!);
    if (v.dot(ref) < 0) v.multiplyScalar(-1);
    sum.add(v);
  }
  sum.normalize();
  return new THREE.Quaternion(sum.x, sum.y, sum.z, sum.w);
}

function eachKey(track: THREE.KeyframeTrack, fn: (q: THREE.Quaternion) => void): void {
  const v = track.values;
  for (let k = 0; k < v.length; k += 4) {
    _a.set(v[k]!, v[k + 1]!, v[k + 2]!, v[k + 3]!);
    fn(_a);
    v[k] = _a.x;
    v[k + 1] = _a.y;
    v[k + 2] = _a.z;
    v[k + 3] = _a.w;
  }
}

/** q -> M * slerp(I, M^-1 q, a): swing scaled by `a` about the mean M. */
export function scaleAboutMean(track: THREE.KeyframeTrack, a: number): void {
  const mean = meanRotation(track.values);
  const inv = mean.clone().invert();
  eachKey(track, (q) => {
    _b.copy(inv).multiply(q);
    _i.identity().slerp(_b, a);
    q.copy(mean).multiply(_i);
  });
}

/**
 * Move the mean M a fraction `b` toward `target`: q -> C q with
 * C = slerp(M, T, b) M^-1. Returns the change in the bone's own frame
 * (M^-1 C M), so children can be counter-rotated to keep their world pose.
 */
export function shiftMean(track: THREE.KeyframeTrack, target: THREE.Quaternion, b: number): THREE.Quaternion {
  const mean = meanRotation(track.values);
  const want = mean.clone().slerp(target, b);
  const c = want.clone().multiply(mean.clone().invert());
  eachKey(track, (q) => q.premultiply(c));
  return mean.clone().invert().multiply(c).multiply(mean);
}

/** Premultiply every key by `d` (counter-rotate a child after its parent moved). */
export function premultiplyTrack(track: THREE.KeyframeTrack, d: THREE.Quaternion): void {
  eachKey(track, (q) => q.premultiply(d));
}

/** q -> slerp(pose, q, k): keep a fraction `k` of the clip's deviation from `pose`. */
export function towardPose(track: THREE.KeyframeTrack, pose: THREE.Quaternion, k: number): void {
  _m.copy(pose);
  eachKey(track, (q) => {
    if (q.dot(_m) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    _b.copy(_m).slerp(q, k);
    q.copy(_b);
  });
}

/** Position keys: about their mean (`about` undefined) or a given point, scaled by `k`. */
export function scalePositions(track: THREE.KeyframeTrack, k: number, about?: THREE.Vector3): void {
  const v = track.values;
  const n = v.length / 3;
  const c = about?.clone() ?? new THREE.Vector3();
  if (!about) {
    for (let i = 0; i < n; i++) c.add(new THREE.Vector3(v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!));
    c.multiplyScalar(1 / n);
  }
  for (let i = 0; i < n; i++) {
    v[i * 3] = c.x + (v[i * 3]! - c.x) * k;
    v[i * 3 + 1] = c.y + (v[i * 3 + 1]! - c.y) * k;
    v[i * 3 + 2] = c.z + (v[i * 3 + 2]! - c.z) * k;
  }
}

/** Drop keys before `t0` and shift the rest to start at 0 (value at t0 interpolated). */
export function trimStart(clip: THREE.AnimationClip, t0: number): void {
  for (const track of clip.tracks) {
    const size = track.getValueSize();
    const interp = interpolant(track);
    const first = Array.from(interp.evaluate(t0) as ArrayLike<number>);
    const times: number[] = [0];
    const values: number[] = [...first];
    for (let k = 0; k < track.times.length; k++) {
      const t = track.times[k]!;
      if (t <= t0 + 1e-4) continue;
      times.push(t - t0);
      for (let j = 0; j < size; j++) values.push(track.values[k * size + j]!);
    }
    track.times = new Float32Array(times);
    track.values = new Float32Array(values);
  }
  clip.resetDuration();
}

/** The track's own interpolant (slerp for quaternions); missing from three's typings. */
function interpolant(track: THREE.KeyframeTrack): THREE.Interpolant {
  return (track as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant();
}

const bone = (t: THREE.KeyframeTrack) => t.name.slice(0, t.name.lastIndexOf('.'));
const isRot = (t: THREE.KeyframeTrack) => t.name.endsWith('.quaternion');

/** Per-bone mean rotations of a clip (reference postures). */
export function meanPose(clip: THREE.AnimationClip): Map<string, THREE.Quaternion> {
  const out = new Map<string, THREE.Quaternion>();
  for (const t of clip.tracks) if (isRot(t)) out.set(bone(t), meanRotation(t.values));
  return out;
}

/** Rotation of every bone at time `t` of a clip. */
export function poseAt(clip: THREE.AnimationClip, t: number): Map<string, THREE.Quaternion> {
  const out = new Map<string, THREE.Quaternion>();
  for (const track of clip.tracks) {
    if (!isRot(track)) continue;
    const v = interpolant(track).evaluate(t) as ArrayLike<number>;
    out.set(bone(track), new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize());
  }
  return out;
}

export function pelvisAt(clip: THREE.AnimationClip, t: number): THREE.Vector3 | null {
  const track = clip.tracks.find((x) => x.name === 'pelvis.position');
  if (!track) return null;
  const v = interpolant(track).evaluate(t) as ArrayLike<number>;
  return new THREE.Vector3(v[0], v[1], v[2]);
}

/** Bone groups of the shared humanoid rig. */
const SPINE = ['spine_01', 'spine_02', 'spine_03'];
const HEAD = ['neck_01', 'Head'];
const ARMS = ['clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r'];
const LEGS = ['thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r'];

/** How much of each edit (exported for tests and tuning notes). */
export const SPRINT_TUNE = {
  /** Torso and head posture moved this far toward the walk's. */
  torsoUpright: 0.8,
  pelvisUpright: 0.6,
  headUpright: 0.8,
  /** Swing kept (1 = clip). */
  spineTwist: 0.6,
  clavicle: 0.5,
  upperArm: 0.68,
  lowerArm: 0.75,
  thigh: 0.82,
  calf: 0.85,
  /** Elbow opened toward the jog's less clenched arm carriage. */
  elbowOpen: 0.25,
  pelvisBob: 0.6,
};

export const JUMP_TUNE = {
  /** Start the take-off clip at its deepest crouch plus this (s): no wind-up after the key press. */
  startAfterCrouch: 0.06,
  /** Fraction of the take-off / landing deviation from standing kept. */
  startKeep: 0.45,
  airKeep: 0.42,
  landKeep: 0.38,
  /** Arms and thighs at take-off: kept closer to standing (no wide arms, no splayed knees). */
  startArmsKeep: 0.25,
  startThighKeep: 0.32,
  airArmsKeep: 0.35,
  /** Landing clip starts here (s), skipping the long squat recovery tail. */
  landEnd: 0.75,
};

function tracksOf(clip: THREE.AnimationClip, names: string[]): THREE.KeyframeTrack[] {
  const set = new Set(names);
  return clip.tracks.filter((t) => isRot(t) && set.has(bone(t)));
}

/** Sprint: upright torso, relaxed shoulders and a smaller arm swing. */
export function tuneSprint(sprint: THREE.AnimationClip, walk: THREE.AnimationClip): void {
  const T = SPRINT_TUNE;
  const walkMean = meanPose(walk);
  const shift = (names: string[], b: number) => {
    for (const t of tracksOf(sprint, names)) {
      const w = walkMean.get(bone(t));
      if (w) shiftMean(t, w, b);
    }
  };
  // Pelvis: tilt back toward the walk, legs counter-rotated so the stride
  // itself (and so the planted foot) stays where the clip had it.
  const pelvis = tracksOf(sprint, ['pelvis'])[0];
  const wp = walkMean.get('pelvis');
  if (pelvis && wp) {
    const d = shiftMean(pelvis, wp, T.pelvisUpright).invert();
    for (const t of tracksOf(sprint, ['thigh_l', 'thigh_r'])) premultiplyTrack(t, d);
  }
  shift(SPINE, T.torsoUpright);
  shift(HEAD, T.headUpright);
  shift(['clavicle_l', 'clavicle_r'], T.torsoUpright);
  shift(['lowerarm_l', 'lowerarm_r'], T.elbowOpen);
  const scale = (names: string[], a: number) => {
    for (const t of tracksOf(sprint, names)) scaleAboutMean(t, a);
  };
  scale(SPINE, T.spineTwist);
  scale(['clavicle_l', 'clavicle_r'], T.clavicle);
  scale(['upperarm_l', 'upperarm_r'], T.upperArm);
  scale(['lowerarm_l', 'lowerarm_r'], T.lowerArm);
  scale(['thigh_l', 'thigh_r'], T.thigh);
  scale(['calf_l', 'calf_r'], T.calf);
  for (const t of sprint.tracks) if (t.name === 'pelvis.position') scalePositions(t, T.pelvisBob);
}

function lowestPelvisTime(clip: THREE.AnimationClip): number {
  const track = clip.tracks.find((x) => x.name === 'pelvis.position');
  if (!track) return 0;
  // The rig's root is Z-up: pelvis height is the Z component.
  let best = Infinity;
  let at = 0;
  for (let k = 0; k < track.times.length; k++) {
    const h = track.values[k * 3 + 2]!;
    if (h < best) {
      best = h;
      at = track.times[k]!;
    }
  }
  return at;
}

/**
 * Jump: start at the push-off (the jump leaves the ground on the key press,
 * so the wind-up would play in the air), soften every pose toward standing,
 * and cut the landing's long squat recovery.
 */
export function tuneJump(
  start: THREE.AnimationClip,
  loop: THREE.AnimationClip,
  land: THREE.AnimationClip,
  idle: THREE.AnimationClip,
): void {
  const J = JUMP_TUNE;
  const stand = poseAt(idle, 0);
  const standPelvis = pelvisAt(idle, 0);
  const soften = (clip: THREE.AnimationClip, keep: number, armsKeep = keep, thighKeep = keep) => {
    for (const t of clip.tracks) {
      const name = bone(t);
      if (isRot(t)) {
        const p = stand.get(name);
        const k = ARMS.includes(name) ? armsKeep : name.startsWith('thigh') ? thighKeep : keep;
        if (p && name !== 'root') towardPose(t, p, k);
      } else if (t.name === 'pelvis.position' && standPelvis) {
        scalePositions(t, keep, standPelvis);
      }
    }
  };
  trimStart(start, Math.min(start.duration * 0.8, lowestPelvisTime(start) + J.startAfterCrouch));
  soften(start, J.startKeep, J.startArmsKeep, J.startThighKeep);
  soften(loop, J.airKeep, J.airArmsKeep);
  // Landing: keep the absorb (first part) and recover over the cut-down tail.
  const cut = Math.min(land.duration, J.landEnd);
  for (const t of land.tracks) {
    const keep: number[] = [];
    for (let k = 0; k < t.times.length; k++) if (t.times[k]! <= cut + 1e-4) keep.push(k);
    const size = t.getValueSize();
    t.times = new Float32Array(keep.map((k) => t.times[k]!));
    t.values = new Float32Array(keep.flatMap((k) => Array.from(t.values.slice(k * size, k * size + size))));
  }
  land.resetDuration();
  soften(land, J.landKeep);
}

export { LEGS, SPINE, HEAD, ARMS };
