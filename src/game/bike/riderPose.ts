import * as THREE from 'three';
import type { CharacterRig } from '../character/CharacterModel';
import { aimBone, solveTwoBoneIK } from './twoBoneIK';

/** World-space targets for one frame of riding. */
export interface RiderTargets {
  pelvis: THREE.Vector3;
  rightPedal: THREE.Vector3;
  leftPedal: THREE.Vector3;
  rightGrip: THREE.Vector3;
  leftGrip: THREE.Vector3;
  /** Bike axes in world space (unit). */
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
}

export function createRiderTargets(): RiderTargets {
  return {
    pelvis: new THREE.Vector3(),
    rightPedal: new THREE.Vector3(),
    leftPedal: new THREE.Vector3(),
    rightGrip: new THREE.Vector3(),
    leftGrip: new THREE.Vector3(),
    forward: new THREE.Vector3(0, 0, -1),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
  };
}

interface Limb {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  end: THREE.Object3D;
  /** Ball of the foot (legs only), to tip the foot onto the pedal. */
  ball?: THREE.Object3D | undefined;
}

/** The joints the riding pose drives, for either avatar. */
export interface RiderRig {
  root: THREE.Object3D;
  /** Moved so it sits over the saddle. */
  pelvis: THREE.Object3D;
  /** Lean toward the bars, shared out in order. */
  spine: THREE.Object3D[];
  /** Turns the head back up to look ahead. */
  neck?: THREE.Object3D | undefined;
  legs: Limb[];
  arms: Limb[];
  /** Joints reset to rest each frame (rigs with no clip underneath). */
  rest?: Array<{ o: THREE.Object3D; q: THREE.Quaternion; p: THREE.Vector3 }>;
}

/** Rider rig for the Quaternius/UE humanoid skeleton (bones by name). */
export function riderRigFromBones(root: THREE.Object3D, bones: Map<string, THREE.Bone>): RiderRig | null {
  const b = (n: string) => bones.get(n);
  const pelvis = b('pelvis');
  if (!pelvis) return null;
  const limb = (u: string, l: string, e: string, ball?: string): Limb[] => {
    const upper = b(u), lower = b(l), end = b(e);
    return upper && lower && end ? [{ upper, lower, end, ball: ball ? b(ball) : undefined }] : [];
  };
  return {
    root,
    pelvis,
    spine: [b('spine_01'), b('spine_02')].filter((x): x is THREE.Bone => !!x),
    neck: b('neck_01'),
    legs: [...limb('thigh_r', 'calf_r', 'foot_r', 'ball_r'), ...limb('thigh_l', 'calf_l', 'foot_l', 'ball_l')],
    arms: [...limb('upperarm_r', 'lowerarm_r', 'hand_r'), ...limb('upperarm_l', 'lowerarm_l', 'hand_l')],
  };
}

/**
 * Rider rig for the procedural students. Their hands and toes are meshes, not
 * joints, so empty markers are added at the wrist and the ball of the foot.
 * The rest pose is captured now and restored every frame.
 */
export function riderRigFromProcedural(rig: CharacterRig): RiderRig | null {
  const hips = rig.gait?.hips ?? rig.torso.parent;
  if (!hips) return null;
  const marker = (parent: THREE.Object3D, x: number, y: number, z: number) => {
    const m = new THREE.Object3D();
    m.name = 'RiderMarker';
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const arms: Limb[] = [
    { upper: rig.rightUpperArm, lower: rig.rightLowerArm, end: marker(rig.rightLowerArm, 0, -0.2, 0) },
    { upper: rig.leftUpperArm, lower: rig.leftLowerArm, end: marker(rig.leftLowerArm, 0, -0.2, 0) },
  ];
  const legs: Limb[] = [
    { upper: rig.rightUpperLeg, lower: rig.rightLowerLeg, end: rig.rightFoot, ball: marker(rig.rightFoot, 0, -0.06, 0.11) },
    { upper: rig.leftUpperLeg, lower: rig.leftLowerLeg, end: rig.leftFoot, ball: marker(rig.leftFoot, 0, -0.06, 0.11) },
  ];
  const joints = [hips, rig.torso, rig.head, ...arms.flatMap((l) => [l.upper, l.lower]), ...legs.flatMap((l) => [l.upper, l.lower, l.end])];
  return {
    root: rig.root,
    pelvis: hips,
    spine: [rig.torso],
    neck: rig.head,
    legs,
    arms,
    rest: joints.map((o) => ({ o, q: o.quaternion.clone(), p: o.position.clone() })),
  };
}

const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _t = new THREE.Vector3();
const _hip = new THREE.Vector3();

/** Rotate a joint about a world axis, keeping its children attached. */
function rotateWorld(o: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
  _q.setFromAxisAngle(axis, angle);
  o.getWorldQuaternion(_wq).premultiply(_q);
  if (o.parent) _wq.premultiply(o.parent.getWorldQuaternion(_pq).invert());
  o.quaternion.copy(_wq);
  o.updateWorldMatrix(false, true);
}

/** Torso lean toward the bars (rad); the neck gives most of it back. */
const TORSO_LEAN = 0.32;

/**
 * Seated pose: pelvis on the saddle, back leaned toward the bars, feet on the
 * pedals (knees forward), hands on the grips (elbows out and down). Each limb
 * takes the pedal or grip on its own side of the bike, whatever the rig calls
 * left and right.
 */
export function applyRiderPose(rig: RiderRig, t: RiderTargets): void {
  if (rig.rest) for (const r of rig.rest) { r.o.quaternion.copy(r.q); r.o.position.copy(r.p); }
  rig.root.updateMatrixWorld(true);

  const pelvis = rig.pelvis;
  if (pelvis.parent) {
    _v.copy(t.pelvis);
    pelvis.parent.worldToLocal(_v);
    pelvis.position.copy(_v);
    pelvis.updateWorldMatrix(false, true);
  }
  // Square the pelvis to the bike (clips may sway it).
  pelvis.getWorldPosition(_hip);

  const n = rig.spine.length;
  for (const s of rig.spine) rotateWorld(s, t.right, -TORSO_LEAN / n);
  if (rig.neck) rotateWorld(rig.neck, t.right, TORSO_LEAN * 0.7);

  for (const leg of rig.legs) {
    leg.upper.getWorldPosition(_v);
    const right = _v.sub(_hip).dot(t.right) > 0;
    const s = right ? 1 : -1;
    const pedal = right ? t.rightPedal : t.leftPedal;
    // Ankle above and behind the pedal so the ball of the foot is on it.
    _t.copy(pedal).addScaledVector(t.up, 0.075).addScaledVector(t.forward, -0.085);
    leg.upper.getWorldPosition(_pole);
    _pole.addScaledVector(t.forward, 1).addScaledVector(t.up, 0.25).addScaledVector(t.right, 0.12 * s);
    solveTwoBoneIK(leg.upper, leg.lower, leg.end, _t, _pole);
    if (leg.ball) {
      _t.copy(pedal).addScaledVector(t.up, 0.02);
      aimBone(leg.end, leg.ball.getWorldPosition(_v), _t);
    }
  }

  for (const arm of rig.arms) {
    arm.upper.getWorldPosition(_v);
    const right = _v.sub(_hip).dot(t.right) > 0;
    const s = right ? 1 : -1;
    const grip = right ? t.rightGrip : t.leftGrip;
    arm.upper.getWorldPosition(_pole);
    _pole.addScaledVector(t.right, 0.45 * s).addScaledVector(t.up, -0.5).addScaledVector(t.forward, -0.2);
    // Wrist a little behind and above the grip centre (the palm wraps it).
    _t.copy(grip).addScaledVector(t.up, 0.03).addScaledVector(t.forward, -0.04);
    solveTwoBoneIK(arm.upper, arm.lower, arm.end, _t, _pole);
  }
}
