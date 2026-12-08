export interface Vec2 {
  x: number;
  z: number;
}

/**
 * Normalize a 2D movement vector. Zero-length input stays zero.
 */
export function normalizeDirection(x: number, z: number): Vec2 {
  const length = Math.hypot(x, z);
  if (length <= 1e-8) {
    return { x: 0, z: 0 };
  }
  return { x: x / length, z: z / length };
}

/**
 * Frame-rate-independent displacement from a unit direction and speed.
 */
export function displacementFromSpeed(
  direction: Vec2,
  speedMetersPerSecond: number,
  deltaSeconds: number,
): Vec2 {
  const distance = speedMetersPerSecond * Math.max(0, deltaSeconds);
  return {
    x: direction.x * distance,
    z: direction.z * distance,
  };
}

/**
 * Build a camera-relative walk direction from WASD-style axes.
 * Forward (+1) moves into the camera's look direction projected onto XZ.
 */
export function cameraRelativeDirection(
  forwardAxis: number,
  rightAxis: number,
  cameraYawRadians: number,
): Vec2 {
  const sin = Math.sin(cameraYawRadians);
  const cos = Math.cos(cameraYawRadians);

  // Camera looks toward -Z at yaw 0. Yaw increases clockwise when viewed from above
  // so that mouse-right turns the view to the right.
  const forwardX = -sin;
  const forwardZ = -cos;
  const rightX = cos;
  const rightZ = -sin;

  return normalizeDirection(
    forwardX * forwardAxis + rightX * rightAxis,
    forwardZ * forwardAxis + rightZ * rightAxis,
  );
}

/** Coast time constants (s): a walk stops within a step, a sprint within a stride. */
export const COAST_TAU_WALK = 0.08;
export const COAST_TAU_SPRINT = 0.18;
/** Below this speed (m/s) a coast ends. */
export const COAST_STOP_SPEED = 0.12;

/**
 * With no movement input, carry the last ground velocity and let it decay
 * exponentially instead of stopping dead: the body (and the stride clip,
 * whose rate follows ground speed) runs out of the last step. Any new input
 * replaces the carried velocity at once, so steering stays immediate.
 */
export function coastVelocity(vx: number, vz: number, dt: number, walkSpeed: number): Vec2 {
  const speed = Math.hypot(vx, vz);
  if (speed < COAST_STOP_SPEED || dt <= 0) return { x: 0, z: 0 };
  const tau = speed > walkSpeed * 1.5 ? COAST_TAU_SPRINT : COAST_TAU_WALK;
  const k = Math.exp(-dt / tau);
  if (speed * k < COAST_STOP_SPEED) return { x: 0, z: 0 };
  return { x: vx * k, z: vz * k };
}

/** A solid round body something can bump into (a student). */
export interface BlockingCircle {
  x: number;
  z: number;
  r: number;
}

/**
 * Trim a step so a circle of `radius` at `pos` does not move into any of the
 * `blockers`: it walks up to contact, then slides around them. Motion away
 * from or past a body is kept, so a body that has stepped into the mover never
 * traps it.
 */
export function blockByCircles(
  pos: Vec2,
  radius: number,
  desired: Vec2,
  blockers: readonly BlockingCircle[],
): Vec2 {
  let mx = desired.x;
  let mz = desired.z;
  if (mx === 0 && mz === 0) return { x: 0, z: 0 };
  // Twice round: sliding off one body can push into a neighbour.
  for (let pass = 0; pass < 2; pass++) {
    for (const b of blockers) {
      const minD = radius + b.r;
      const ex = pos.x + mx - b.x;
      const ez = pos.z + mz - b.z;
      if (ex * ex + ez * ez >= minD * minD) continue;
      let nx = pos.x - b.x;
      let nz = pos.z - b.z;
      let d = Math.hypot(nx, nz);
      if (d < 1e-6) {
        // Exactly on top: treat the body as straight ahead.
        const l = Math.hypot(mx, mz);
        nx = -mx / l;
        nz = -mz / l;
        d = 0;
      } else {
        nx /= d;
        nz /= d;
      }
      const t = mx * nx + mz * nz; // < 0: moving towards the body
      if (t >= 0) continue;
      const gap = Math.max(0, d - minD);
      const inward = Math.min(-t, gap);
      // Drop the inward part, then put back only what reaches contact.
      mx = mx - nx * t - nx * inward;
      mz = mz - nz * t - nz * inward;
    }
  }
  return { x: mx, z: mz };
}
