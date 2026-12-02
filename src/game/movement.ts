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
