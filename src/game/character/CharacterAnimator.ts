import type { CharacterRig } from './CharacterModel';

export type LocomotionState = 'idle' | 'walk' | 'sprint' | 'jump' | 'fall' | 'land';

export interface AnimatorInput {
  grounded: boolean;
  horizontalSpeed: number;
  walkSpeed: number;
  sprintSpeed: number;
  velocityY: number;
  moving: boolean;
}

/** Metres per full left+right gait cycle (2π). Tuned to default walk/sprint speeds. */
export const WALK_STRIDE_LENGTH = 0.94;
export const SPRINT_STRIDE_LENGTH = 1.73;

/**
 * Planted-foot gait for rigs with `gait` metadata (world metres, per full
 * left+right cycle). Stance feet move back exactly as far as the body moves
 * forward, so they stay put on the ground; legs are solved by two-bone IK.
 */
export interface GaitParams {
  /** Distance travelled per full cycle (two steps). */
  stride: number;
  /** Fraction of the cycle each foot is planted (< 0.5 gives a flight phase). */
  duty: number;
  /** Swing-foot lift (m). */
  lift: number;
  /** Pelvis lowered while moving (m), so stance legs can reach. */
  drop: number;
  /** Pelvis bob amplitude (m). */
  bob: number;
  arm: number;
  elbow: number;
  lean: number;
}

export const WALK_GAIT: GaitParams = {
  stride: 0.9, duty: 0.56, lift: 0.07, drop: 0.05, bob: 0.01, arm: 0.45, elbow: -0.35, lean: 0.03,
};
export const SPRINT_GAIT: GaitParams = {
  stride: 2.6, duty: 0.25, lift: 0.22, drop: 0.12, bob: 0.03, arm: 0.95, elbow: -1.25, lean: 0.16,
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Foot offset along the walk (m, + forward of the hip), lift (m) and toe pitch for cycle position u. */
export function footCycle(u: number, g: GaitParams): { z: number; y: number; pitch: number } {
  const half = (g.duty * g.stride) / 2;
  if (u < g.duty) return { z: half - u * g.stride, y: 0, pitch: 0 };
  const s = (u - g.duty) / (1 - g.duty);
  return {
    z: -half + 2 * half * ((1 - Math.cos(Math.PI * s)) / 2),
    y: g.lift * Math.sin(Math.PI * s),
    pitch: 0.55 * Math.sin(Math.PI * s) * (1 - 2 * s),
  };
}

/**
 * Frame-rate independent hierarchical locomotion poses. No external animation libs.
 * Step phase advances by distance traveled (not wall-clock), so feet stay planted
 * when frame time jitters and do not skate when speed changes.
 */
export class CharacterAnimator {
  private phase = 0;
  private state: LocomotionState = 'idle';
  private landTimer = 0;
  private idlePhase = 0;
  private blend = 1;
  /** 0 = standing, 1 = full gait (eases so starts and stops do not pop). */
  private gaitWeight = 0;
  /** 0 = walk parameters, 1 = sprint parameters. */
  private sprintBlend = 0;
  private readonly hipRestY: number;

  constructor(private readonly rig: CharacterRig) {
    this.hipRestY = rig.gait?.hips.position.y ?? 0;
  }

  private gaitParams(): GaitParams {
    const t = this.sprintBlend;
    const w = WALK_GAIT;
    const r = SPRINT_GAIT;
    return {
      stride: lerp(w.stride, r.stride, t),
      duty: lerp(w.duty, r.duty, t),
      lift: lerp(w.lift, r.lift, t),
      drop: lerp(w.drop, r.drop, t),
      bob: lerp(w.bob, r.bob, t),
      arm: lerp(w.arm, r.arm, t),
      elbow: lerp(w.elbow, r.elbow, t),
      lean: lerp(w.lean, r.lean, t),
    };
  }

  getState(): LocomotionState {
    return this.state;
  }

  getPhase(): number {
    return this.phase;
  }

  update(dt: number, input: AnimatorInput): void {
    const clampedDt = Math.max(0, Math.min(0.05, dt));
    const next = resolveState(this.state, input, this.landTimer);
    if (next === 'land' && this.state !== 'land') {
      this.landTimer = 0.22;
    }
    this.state = next;
    if (this.landTimer > 0) {
      this.landTimer = Math.max(0, this.landTimer - clampedDt);
    }

    const speed = Math.max(0, input.horizontalSpeed);
    const distance = speed * clampedDt;
    const moving = this.state === 'walk' || this.state === 'sprint';
    this.gaitWeight += ((moving ? 1 : 0) - this.gaitWeight) * (1 - Math.exp(-10 * clampedDt));
    this.sprintBlend +=
      ((this.state === 'sprint' ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-6 * clampedDt));
    // Full gait cycle (2π) covers one stride length; sprint takes longer steps.
    const strideLength = !moving
      ? 0
      : this.rig.gait
        ? this.gaitParams().stride
        : this.state === 'sprint'
          ? SPRINT_STRIDE_LENGTH
          : WALK_STRIDE_LENGTH;
    if (strideLength > 0 && distance > 0) {
      this.phase += (distance / strideLength) * Math.PI * 2;
    } else if (this.state !== 'walk' && this.state !== 'sprint') {
      this.phase *= Math.exp(-4 * clampedDt);
    }
    this.idlePhase += clampedDt * 1.4;
    this.applyPose(clampedDt, input);
  }

  private applyPose(dt: number, input: AnimatorInput): void {
    const r = this.rig;
    if (r.gait) {
      r.gait.hips.position.y = this.hipRestY;
      r.torso.rotation.y = 0;
      if (this.state !== 'jump' && this.state !== 'fall') {
        this.applyPlantedGait();
        return;
      }
    }
    const swing = Math.sin(this.phase);
    const swingOpp = -swing;
    let legAmp = 0;
    let armAmp = 0;
    let kneeAmp = 0;
    let bob = 0;

    if (this.state === 'walk') {
      legAmp = 0.55;
      armAmp = 0.4;
      kneeAmp = 0.55;
      bob = Math.abs(swing) * 0.02;
    } else if (this.state === 'sprint') {
      legAmp = 0.85;
      armAmp = 0.7;
      kneeAmp = 0.85;
      bob = Math.abs(swing) * 0.035;
    } else if (this.state === 'idle') {
      bob = Math.sin(this.idlePhase) * 0.012;
    }

    // Soft blend toward target amplitudes.
    this.blend = 1 - Math.exp(-10 * dt);

    if (this.state === 'jump') {
      setRotX(r.leftUpperLeg, -0.35);
      setRotX(r.rightUpperLeg, -0.2);
      setRotX(r.leftLowerLeg, 0.55);
      setRotX(r.rightLowerLeg, 0.35);
      setRotX(r.leftUpperArm, -0.6);
      setRotX(r.rightUpperArm, -0.45);
      setRotX(r.leftLowerArm, -0.2);
      setRotX(r.rightLowerArm, -0.15);
      setRotX(r.torso, 0.08);
    } else if (this.state === 'fall') {
      setRotX(r.leftUpperLeg, -0.15);
      setRotX(r.rightUpperLeg, -0.1);
      setRotX(r.leftLowerLeg, 0.25);
      setRotX(r.rightLowerLeg, 0.2);
      setRotX(r.leftUpperArm, 0.5);
      setRotX(r.rightUpperArm, 0.55);
      setRotX(r.leftLowerArm, 0.3);
      setRotX(r.rightLowerArm, 0.35);
      setRotX(r.torso, -0.05);
    } else if (this.state === 'land') {
      const crouch = Math.min(1, this.landTimer / 0.22);
      setRotX(r.leftUpperLeg, 0.35 * crouch);
      setRotX(r.rightUpperLeg, 0.35 * crouch);
      setRotX(r.leftLowerLeg, 0.7 * crouch);
      setRotX(r.rightLowerLeg, 0.7 * crouch);
      setRotX(r.leftUpperArm, 0.2 * crouch);
      setRotX(r.rightUpperArm, 0.2 * crouch);
      setRotX(r.torso, 0.12 * crouch);
      r.root.position.y = -0.06 * crouch;
    } else {
      setRotX(r.leftUpperLeg, swing * legAmp);
      setRotX(r.rightUpperLeg, swingOpp * legAmp);
      setRotX(r.leftLowerLeg, Math.max(0, -swing) * kneeAmp);
      setRotX(r.rightLowerLeg, Math.max(0, swing) * kneeAmp);
      setRotX(r.leftUpperArm, swingOpp * armAmp);
      setRotX(r.rightUpperArm, swing * armAmp);
      setRotX(r.leftLowerArm, -0.15 - Math.max(0, swingOpp) * 0.25);
      setRotX(r.rightLowerArm, -0.15 - Math.max(0, swing) * 0.25);
      setRotX(r.torso, this.state === 'idle' ? Math.sin(this.idlePhase) * 0.02 : swing * 0.04);
      r.root.position.y = bob;
      // Plant the trailing foot flatter; tip the leading foot as it swings forward.
      setRotX(r.leftFoot, -Math.max(0, swing) * 0.32 + Math.max(0, -swing) * 0.08);
      setRotX(r.rightFoot, -Math.max(0, swingOpp) * 0.32 + Math.max(0, -swingOpp) * 0.08);
    }

    if (this.state !== 'land') {
      // Ease root bob back.
      r.root.position.y += (bob - r.root.position.y) * this.blend;
    }

    void input;
  }

  /** Idle, walk, sprint and landing for IK rigs: soles stay on the ground. */
  private applyPlantedGait(): void {
    const r = this.rig;
    const gait = r.gait!;
    const scale = r.root.scale.y || 1;
    const g = this.gaitParams();
    const w = this.gaitWeight;
    r.root.position.y = 0;

    const u0 = (((this.phase / (Math.PI * 2)) % 1) + 1) % 1;
    const left = footCycle(u0, g);
    const right = footCycle((u0 + 0.5) % 1, g);
    // Pelvis: highest at mid-stance when walking, lowest when running.
    const bobSign = lerp(1, -1, this.sprintBlend);
    const bob = g.bob * bobSign * Math.cos(4 * Math.PI * (u0 - g.duty / 2));
    const crouch = this.state === 'land' ? Math.min(1, this.landTimer / 0.22) * 0.12 : 0;
    const breathe = this.state === 'idle' ? Math.sin(this.idlePhase) * 0.004 : 0;
    gait.hips.position.y =
      this.hipRestY + (-w * (g.drop - bob) - crouch + breathe) / scale;

    const hipY = gait.hips.position.y;
    const reach = (gait.thigh + gait.shin) * 0.9995;
    const legs: Array<[typeof left, THREE_Object, THREE_Object, THREE_Object]> = [
      [left, r.leftUpperLeg, r.leftLowerLeg, r.leftFoot],
      [right, r.rightUpperLeg, r.rightLowerLeg, r.rightFoot],
    ];
    for (const [foot, upper, lower, ankle] of legs) {
      const z = (foot.z * w) / scale;
      const y = gait.ankleHeight + (foot.y * w) / scale;
      const dy = hipY + upper.position.y - y;
      const d = Math.min(reach, Math.max(1e-4, Math.hypot(dy, z)));
      const toward = Math.atan2(z, dy);
      const l1 = gait.thigh;
      const l2 = gait.shin;
      const hipBend = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
      const knee = Math.PI - Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2))));
      upper.rotation.x = -(toward + hipBend);
      lower.rotation.x = knee;
      // Sole level with the ground, plus toe-off / heel-strike pitch in swing.
      ankle.rotation.x = -(upper.rotation.x + lower.rotation.x) + foot.pitch * w;
    }

    // Arms counter-swing the legs; elbows bend more at a run.
    const half = Math.max(1e-3, (g.duty * g.stride) / 2);
    const swingL = Math.max(-1.3, Math.min(1.3, left.z / half)) * w;
    const swingR = Math.max(-1.3, Math.min(1.3, right.z / half)) * w;
    r.leftUpperArm.rotation.x = swingL * g.arm;
    r.rightUpperArm.rotation.x = swingR * g.arm;
    r.leftLowerArm.rotation.x = lerp(-0.12, g.elbow, w);
    r.rightLowerArm.rotation.x = lerp(-0.12, g.elbow, w);
    r.torso.rotation.x = g.lean * w + crouch * 1.2 + (this.state === 'idle' ? Math.sin(this.idlePhase) * 0.015 : 0);
    r.torso.rotation.y = (swingR - swingL) * 0.05;
  }
}

type THREE_Object = CharacterRig['leftFoot'];

function setRotX(obj: { rotation: { x: number } }, x: number): void {
  obj.rotation.x = x;
}

export function resolveState(
  current: LocomotionState,
  input: AnimatorInput,
  landTimer: number,
): LocomotionState {
  if (!input.grounded) {
    return input.velocityY > 0.4 ? 'jump' : 'fall';
  }
  if (current === 'land' && landTimer > 0) {
    return 'land';
  }
  if (current === 'fall' || current === 'jump') {
    return 'land';
  }
  if (!input.moving || input.horizontalSpeed < 0.15) {
    return 'idle';
  }
  if (input.horizontalSpeed > (input.walkSpeed + input.sprintSpeed) * 0.55) {
    return 'sprint';
  }
  return 'walk';
}
