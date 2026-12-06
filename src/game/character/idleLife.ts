/**
 * Small, unhurried motion for a student standing still, layered on the
 * relaxed stance (and faded by the idle weight like it):
 *
 *  - weight shift: every few seconds the hips settle toward one foot (or back
 *    to the middle), as people do instead of standing perfectly square;
 *  - breathing: a slow rise and fall of the chest;
 *  - glances: the head turns now and then to look around, holds, and comes
 *    back, with a little drift while it holds.
 *
 * Deterministic for a given seed, so tests and recordings repeat.
 */

export interface IdleLife {
  /** Seconds spent idle (resets when the student moves off). */
  t: number;
  /** -1 (weight on the left foot) .. 1 (right foot), eased. */
  shift: number;
  shiftTarget: number;
  nextShift: number;
  /** Head turn (rad, left positive) and nod (rad, down positive), eased. */
  yaw: number;
  pitch: number;
  yawTarget: number;
  pitchTarget: number;
  nextLook: number;
  seed: number;
}

/** Tuning (seconds, radians, metres). */
export const IDLE_LIFE = {
  /** First weight shift this long after stopping, then every 5-9 s. */
  firstShift: 2.2,
  shiftEvery: [5, 9] as const,
  /** Time constant of the hips settling over. */
  shiftEase: 0.9,
  /** First glance, then every 3-7 s. */
  firstLook: 1.6,
  lookEvery: [3, 7] as const,
  lookEase: 0.38,
  /** Largest glance either way, and the nod range. */
  lookYaw: 0.42,
  lookPitch: [-0.06, 0.1] as const,
  /** One breath every 4.2 s. */
  breathPeriod: 4.2,
};

export function createIdleLife(seed = 7): IdleLife {
  return {
    t: 0,
    shift: 0,
    shiftTarget: 0,
    nextShift: IDLE_LIFE.firstShift,
    yaw: 0,
    pitch: 0,
    yawTarget: 0,
    pitchTarget: 0,
    nextLook: IDLE_LIFE.firstLook,
    seed,
  };
}

/** Park-Miller step: 0..1. */
function rand(s: IdleLife): number {
  s.seed = (s.seed * 48271) % 2147483647;
  return s.seed / 2147483647;
}

const ease = (v: number, target: number, dt: number, tau: number) => v + (target - v) * (1 - Math.exp(-dt / tau));

/** Advance the idle motion; `idle` is how idle the student is (0..1). */
export function stepIdleLife(s: IdleLife, dt: number, idle: number): void {
  if (idle < 0.05) {
    // Moving: start fresh (and square) next time he stops.
    s.t = 0;
    s.shift = s.shiftTarget = 0;
    s.yaw = s.yawTarget = s.pitch = s.pitchTarget = 0;
    s.nextShift = IDLE_LIFE.firstShift;
    s.nextLook = IDLE_LIFE.firstLook;
    return;
  }
  s.t += dt;
  const L = IDLE_LIFE;
  if (s.t >= s.nextShift) {
    // Mostly onto one leg or the other; sometimes back to the middle.
    const r = rand(s);
    s.shiftTarget = r < 0.2 ? 0 : (Math.abs(s.shiftTarget) > 0.3 ? -Math.sign(s.shiftTarget) : r < 0.6 ? -1 : 1) * (0.7 + 0.3 * rand(s));
    s.nextShift = s.t + L.shiftEvery[0] + (L.shiftEvery[1] - L.shiftEvery[0]) * rand(s);
  }
  if (s.t >= s.nextLook) {
    // Half the time look back ahead; otherwise glance somewhere nearby.
    const r = rand(s);
    if (r < 0.45 || Math.abs(s.yawTarget) > 0.2) {
      s.yawTarget = (rand(s) - 0.5) * 0.12;
      s.pitchTarget = 0;
    } else {
      s.yawTarget = (rand(s) < 0.5 ? -1 : 1) * L.lookYaw * (0.4 + 0.6 * rand(s));
      s.pitchTarget = L.lookPitch[0] + (L.lookPitch[1] - L.lookPitch[0]) * rand(s);
    }
    s.nextLook = s.t + L.lookEvery[0] + (L.lookEvery[1] - L.lookEvery[0]) * rand(s);
  }
  s.shift = ease(s.shift, s.shiftTarget, dt, L.shiftEase);
  s.yaw = ease(s.yaw, s.yawTarget, dt, L.lookEase);
  s.pitch = ease(s.pitch, s.pitchTarget, dt, L.lookEase);
}

/** Breathing, -1..1 (inhale positive). */
export function breath(s: IdleLife): number {
  return Math.sin((s.t * 2 * Math.PI) / IDLE_LIFE.breathPeriod);
}

/** A slow drift (-1..1) for the head while it holds a look. */
export function drift(s: IdleLife): number {
  return 0.6 * Math.sin(s.t * 0.9) + 0.4 * Math.sin(s.t * 2.3 + 1.1);
}
