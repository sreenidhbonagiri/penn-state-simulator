import * as THREE from 'three';
import type { Player } from './Player';
import type { PolygonFootprint } from '../world/Collision';
import { footprintAppliesAt, pointInSolid } from '../world/Collision';
import type { GroundSampler } from './Player';

export type CameraMode = 'third' | 'first';

export interface ThirdPersonCameraConfig {
  distance: number;
  minDistance: number;
  maxDistance: number;
  height: number;
  lookAtHeight: number;
  mouseSensitivity: number;
  minPitch: number;
  maxPitch: number;
  followResponsiveness: number;
  obstructionPadding: number;
  terrainClearance: number;
  firstPersonEyeHeight: number;
}

export const DEFAULT_CAMERA_CONFIG: Readonly<ThirdPersonCameraConfig> = {
  // Closer over-shoulder framing: avatar fills the lower frame, path stays readable.
  // Aim/FOV chosen so Old Main clock faces clear at spawn without a title-style pullback.
  distance: 5.4,
  minDistance: 2.2,
  maxDistance: 14,
  height: 1.05,
  lookAtHeight: 1.95,
  mouseSensitivity: 0.0022,
  // Positive pitch = look up (same as first-person). Range preserves prior look limits.
  minPitch: -0.78,
  maxPitch: 0.45,
  followResponsiveness: 14,
  obstructionPadding: 0.4,
  terrainClearance: 0.5,
  firstPersonEyeHeight: 1.58,
};

/** Default vertical FOV for the gameplay follow camera (title camera is separate). */
export const DEFAULT_CAMERA_FOV = 63;

/**
 * Third-person follow camera with wheel zoom, close over-shoulder default, and optional FP.
 */
export class ThirdPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly config: ThirdPersonCameraConfig;

  private yaw = 0;
  /** Slight positive pitch looks up so Old Main clocks clear while staying close. */
  private pitch = 0.05;
  private hasSnap = false;
  private mode: CameraMode = 'third';
  private readonly desiredPosition = new THREE.Vector3();
  private readonly lookAtPoint = new THREE.Vector3();
  private readonly sphericalOffset = new THREE.Vector3();
  private groundSampler: GroundSampler | null = null;

  constructor(
    aspect: number,
    config: Partial<ThirdPersonCameraConfig> = {},
  ) {
    this.config = { ...DEFAULT_CAMERA_CONFIG, ...config };
    this.camera = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV, aspect, 0.1, 1700);
  }

  getYaw(): number {
    return this.yaw;
  }

  setYaw(yaw: number): void {
    this.yaw = yaw;
  }

  getPitch(): number {
    return this.pitch;
  }

  setPitch(pitch: number): void {
    this.pitch = THREE.MathUtils.clamp(
      pitch,
      this.config.minPitch,
      this.config.maxPitch,
    );
  }

  getMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.hasSnap = false;
  }

  toggleMode(): CameraMode {
    this.setMode(this.mode === 'third' ? 'first' : 'third');
    return this.mode;
  }

  getDistance(): number {
    return this.config.distance;
  }

  setDistance(distance: number): void {
    this.config.distance = THREE.MathUtils.clamp(
      distance,
      this.config.minDistance,
      this.config.maxDistance,
    );
  }

  adjustDistance(delta: number): void {
    this.setDistance(this.config.distance + delta);
  }

  setMouseSensitivity(value: number): void {
    this.config.mouseSensitivity = THREE.MathUtils.clamp(value, 0.0005, 0.008);
  }

  setGroundSampler(sampler: GroundSampler | null): void {
    this.groundSampler = sampler;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(aspect, 0.0001);
    this.camera.updateProjectionMatrix();
  }

  applyMouseDelta(deltaX: number, deltaY: number): void {
    this.yaw -= deltaX * this.config.mouseSensitivity;
    // Positive deltaY (mouse/trackpad down) lowers pitch → look down in both modes.
    this.pitch -= deltaY * this.config.mouseSensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch,
      this.config.minPitch,
      this.config.maxPitch,
    );
  }

  /** Turn by angles in radians (touch look: its own sensitivity, already applied). */
  applyLookRadians(yaw: number, pitch: number): void {
    this.yaw -= yaw;
    this.pitch -= pitch;
    this.pitch = THREE.MathUtils.clamp(this.pitch, this.config.minPitch, this.config.maxPitch);
  }

  /** Hard-reset follow state, used when returning to title / spawn. */
  snapToPlayer(player: Player, footprints: readonly PolygonFootprint[] = []): void {
    this.hasSnap = false;
    this.update(1, player, footprints);
  }

  update(
    deltaSeconds: number,
    player: Player,
    footprints: readonly PolygonFootprint[],
  ): void {
    if (this.mode === 'first') {
      this.updateFirstPerson(player);
      return;
    }

    const playerPos = player.getPosition();
    this.lookAtPoint.set(
      playerPos.x,
      playerPos.y + this.config.lookAtHeight,
      playerPos.z,
    );

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);

    // At yaw 0 / pitch 0 the camera sits on +Z looking toward the player (-Z).
    // Positive pitch = look up (camera drops); negative = look down (camera rises),
    // matching first-person and mouse-down → look-down.
    this.sphericalOffset.set(
      sinYaw * cosPitch,
      -sinPitch + this.config.height * 0.08,
      cosYaw * cosPitch,
    );
    const offsetLen = this.sphericalOffset.length() || 1;
    this.sphericalOffset.multiplyScalar(1 / offsetLen);

    const minCamY = playerPos.y + this.config.terrainClearance + 1.05;
    this.desiredPosition.copy(this.lookAtPoint).addScaledVector(this.sphericalOffset, this.config.distance);
    this.desiredPosition.y = Math.max(minCamY, this.desiredPosition.y);
    // Check the actual eased orbit. During a turn the chord from the old
    // position can still cut a corner even when the ideal ray is clear.
    const follow = this.hasSnap
      ? 1 - Math.exp(-this.config.followResponsiveness * Math.max(0, deltaSeconds))
      : 1;
    this.hasSnap = true;
    this.camera.position.lerp(this.desiredPosition, follow);
    this.sphericalOffset.subVectors(this.camera.position, this.lookAtPoint);
    const fraction = obstructionFraction(this.lookAtPoint, this.sphericalOffset, footprints, this.config.obstructionPadding);
    this.camera.position.copy(this.lookAtPoint).addScaledVector(this.sphericalOffset, fraction);
    const terrainY = this.groundSampler?.(this.camera.position.x, this.camera.position.z) ?? playerPos.y;
    this.camera.position.y = Math.max(this.camera.position.y, minCamY, terrainY + this.config.terrainClearance);

    // Under an overhang (a cantilever soffit) the camera stays below it.
    for (const fp of footprints) {
      if (!fp.overhead || fp.minY === undefined || fp.minY < playerPos.y + 2.2) continue;
      const cap = fp.minY - 0.35;
      if (this.camera.position.y > cap && pointInSolid({ x: this.camera.position.x, z: this.camera.position.z }, fp)) {
        this.camera.position.y = cap;
      }
    }

    this.camera.lookAt(this.lookAtPoint);
    // Pressed against a wall the camera ends up at the head: hide the avatar
    // instead of filling the screen with the back of it.
    player.object.visible = this.camera.position.distanceTo(this.lookAtPoint) > 0.75;
  }

  private updateFirstPerson(player: Player): void {
    const pos = player.getPosition();
    const eyeY = pos.y + this.config.firstPersonEyeHeight;
    this.camera.position.set(pos.x, eyeY, pos.z);
    const lookDist = 8;
    const lookX = pos.x - Math.sin(this.yaw) * Math.cos(this.pitch) * lookDist;
    const lookY = eyeY + Math.sin(this.pitch) * lookDist;
    const lookZ = pos.z - Math.cos(this.yaw) * Math.cos(this.pitch) * lookDist;
    this.camera.lookAt(lookX, lookY, lookZ);
    this.hasSnap = true;
  }
}

/** First segment crossing, including thin trunks and courtyard boundaries. */
export function obstructionFraction(
  origin: THREE.Vector3,
  offset: THREE.Vector3,
  obstacles: readonly PolygonFootprint[],
  padding: number,
): number {
  const length = offset.length();
  if (length < 0.12) return 1;
  // Include the clearance beyond the lens or the camera oscillates as
  // easing advances it into and back out of the padding each frame.
  const margin = padding / length;
  let nearest = 1 + margin;
  for (const fp of obstacles) {
    if (fp.overhead) continue;
    for (const ring of fp.holes?.length ? [fp.vertices, ...fp.holes] : [fp.vertices]) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]!;
        const b = ring[i]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const det = offset.x * dz - offset.z * dx;
        if (Math.abs(det) < 1e-8) continue;
        const x = a.x - origin.x;
        const z = a.z - origin.z;
        const t = (x * dz - z * dx) / det;
        if (t < 0 || t > nearest) continue;
        const u = (x * offset.z - z * offset.x) / det;
        if (u < 0 || u > 1 || !footprintAppliesAt(fp, origin.y + t * offset.y)) continue;
        nearest = t;
      }
    }
  }
  return Math.max(0.12 / length, nearest - margin);
}
