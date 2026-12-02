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

/**
 * Frame-rate independent hierarchical locomotion poses. No external animation libs.
 * Reuses scratch angles; no per-frame allocations beyond locals.
 */
export class CharacterAnimator {
  private phase = 0;
  private state: LocomotionState = 'idle';
  private landTimer = 0;
  private idlePhase = 0;
  private blend = 1;

  constructor(private readonly rig: CharacterRig) {}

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

    const speed = input.horizontalSpeed;
    const strideHz =
      this.state === 'sprint'
        ? 2.6
        : this.state === 'walk'
          ? 1.7
          : 0;
    if (strideHz > 0) {
      // Tie cadence to actual speed so feet don't skate.
      const ref = this.state === 'sprint' ? input.sprintSpeed : input.walkSpeed;
      const speedFactor = ref > 0.01 ? Math.min(1.35, speed / ref) : 1;
      this.phase += clampedDt * Math.PI * 2 * strideHz * Math.max(0.35, speedFactor);
    } else {
      this.phase *= Math.exp(-4 * clampedDt);
    }
    this.idlePhase += clampedDt * 1.4;
    this.applyPose(clampedDt, input);
  }

  private applyPose(dt: number, input: AnimatorInput): void {
    const r = this.rig;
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
      // Slight foot pitch to reduce skate feel.
      setRotX(r.leftFoot, -Math.max(0, swing) * 0.25);
      setRotX(r.rightFoot, -Math.max(0, swingOpp) * 0.25);
    }

    if (this.state !== 'land') {
      // Ease root bob back.
      r.root.position.y += (bob - r.root.position.y) * this.blend;
    }

    void input;
  }
}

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
