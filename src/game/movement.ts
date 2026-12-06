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
