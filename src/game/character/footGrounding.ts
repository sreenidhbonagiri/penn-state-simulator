import * as THREE from 'three';
import { solveTwoBoneIK } from '../bike/twoBoneIK';

/**
 * Keep feet out of sloped ground.
 *
 * The clips plant their feet on a flat plane through the player's root. On a
 * slope the ground is not that plane: walking downhill, the trailing
 * (uphill) foot sinks into the grass for part of each stride. After the clip
 * (and the relaxed stance) have posed the leg, this checks the ball and the
 * ankle of each foot against the real ground under them and, if either is
 * below its rest clearance, lifts that ankle by the difference with two-bone
 * IK, keeping the foot's world orientation. It only ever lifts, so strides on
 * flat ground are untouched.
 */

export interface GroundingLeg {
  upper: THREE.Bone;
  lower: THREE.Bone;
  foot: THREE.Bone;
  ball: THREE.Bone;
}

export type GroundSampler = (x: number, z: number) => number;

/** Rest clearance of the ball and ankle joints above the sole (player metres). */
export const BALL_CLEARANCE = 0.014;
export const ANKLE_CLEARANCE = 0.085;
/** Never lift a foot more than this (m): larger gaps are steps, not slope. */
export const MAX_LIFT = 0.15;

export function groundingLegsFromBones(bones: Map<string, THREE.Bone>): GroundingLeg[] {
  const legs: GroundingLeg[] = [];
  for (const s of ['l', 'r']) {
    const upper = bones.get(`thigh_${s}`);
    const lower = bones.get(`calf_${s}`);
    const foot = bones.get(`foot_${s}`);
    const ball = bones.get(`ball_${s}`);
    if (upper && lower && foot && ball) legs.push({ upper, lower, foot, ball });
  }
  return legs;
}

const _ball = new THREE.Vector3();
const _ankle = new THREE.Vector3();
const _t = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

/** How far the foot must rise so neither joint is below its clearance (m). */
export function footPenetration(
  ballY: number,
  ballGround: number,
  ankleY: number,
  ankleGround: number,
): number {
  return Math.max(0, ballGround + BALL_CLEARANCE - ballY, ankleGround + ANKLE_CLEARANCE - ankleY);
}

/**
 * Lift any foot that is in the ground. `forward` is the player's facing in
 * world space (knees bend toward it). Returns the largest lift applied (m).
 */
export function groundFeetOnSlope(
  legs: readonly GroundingLeg[],
  sample: GroundSampler,
  forward: THREE.Vector3,
): number {
  let most = 0;
  for (const leg of legs) {
    leg.ball.getWorldPosition(_ball);
    leg.foot.getWorldPosition(_ankle);
    const lift = Math.min(
      MAX_LIFT,
      footPenetration(_ball.y, sample(_ball.x, _ball.z), _ankle.y, sample(_ankle.x, _ankle.z)),
    );
    if (lift <= 0.002) continue;
    most = Math.max(most, lift);
    leg.foot.getWorldQuaternion(_q);
    _t.copy(_ankle);
    _t.y += lift;
    leg.upper.getWorldPosition(_pole).addScaledVector(forward, 1);
    solveTwoBoneIK(leg.upper, leg.lower, leg.foot, _t, _pole);
    if (leg.foot.parent) {
      leg.foot.parent.getWorldQuaternion(_pq).invert();
      leg.foot.quaternion.copy(_pq.multiply(_q));
      leg.foot.updateWorldMatrix(false, true);
    }
  }
  return most;
}
