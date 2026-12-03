import * as THREE from 'three';
import {
  cameraRelativeDirection,
  displacementFromSpeed,
  normalizeDirection,
} from './movement';
import type { InputSnapshot } from './InputManager';
import {
  clampToBounds,
  moveCircleWithCollisions,
  type PolygonFootprint,
} from '../world/Collision';
import {
  moveCircleWithIndexedCollisions,
  type CollisionSpatialIndex,
} from '../world/CollisionSpatialIndex';
import { createCharacterRig, type CharacterRig } from './character/CharacterModel';
import { CharacterAnimator } from './character/CharacterAnimator';

export interface PlayerMovementConfig {
  walkSpeed: number;
  sprintSpeed: number;
  jumpSpeed: number;
  gravity: number;
  radius: number;
  height: number;
  rotationSpeed: number;
  /** Fallback ground Y when no sampler is provided. */
  groundY: number;
  /** Max upward step that snaps the player to terrain while walking (meters). */
  maxStepUp: number;
  /** Slope grade beyond which horizontal speed is reduced (rise/run). */
  steepGrade: number;
}

export const DEFAULT_PLAYER_CONFIG: Readonly<PlayerMovementConfig> = {
  walkSpeed: 1.6,
  sprintSpeed: 4.5,
  jumpSpeed: 4.8,
  gravity: 9.81,
  radius: 0.35,
  height: 1.7,
  rotationSpeed: 12,
  groundY: 0,
  maxStepUp: 0.55,
  steepGrade: 0.65,
};

export interface PlayerState {
  position: THREE.Vector3;
  velocityY: number;
  yaw: number;
  grounded: boolean;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type GroundSampler = (x: number, z: number) => number;

/**
 * Locomotion + collision controller with a separate stylized character visual/rig.
 */
export class Player {
  readonly object: THREE.Group;
  readonly config: PlayerMovementConfig;
  readonly rig: CharacterRig;

  private readonly spawn = new THREE.Vector3();
  private spawnYaw = 0;
  private readonly position = new THREE.Vector3();
  private velocityY = 0;
  private yaw = 0;
  private grounded = true;
  private horizontalSpeed = 0;
  private moving = false;
  private readonly animator: CharacterAnimator;
  private bounds: WorldBounds | null = null;
  private groundSampler: GroundSampler;
  private firstPerson = false;

  constructor(
    spawnPosition: THREE.Vector3,
    config: Partial<PlayerMovementConfig> = {},
    options?: {
      spawnYaw?: number;
      bounds?: WorldBounds;
      groundSampler?: GroundSampler;
    },
  ) {
    this.config = { ...DEFAULT_PLAYER_CONFIG, ...config };
    this.spawn.copy(spawnPosition);
    this.spawnYaw = options?.spawnYaw ?? 0;
    this.bounds = options?.bounds ?? null;
    this.groundSampler =
      options?.groundSampler ?? ((_x, _z) => this.config.groundY);
    this.position.copy(spawnPosition);
    this.position.y = this.sampleGround(this.position.x, this.position.z);
    this.spawn.y = this.position.y;
    this.yaw = this.spawnYaw;

    this.object = new THREE.Group();
    this.object.name = 'Player';
    this.rig = createCharacterRig(this.config.height);
    this.animator = new CharacterAnimator(this.rig);
    this.object.add(this.rig.root);
    this.syncTransform();
  }

  getHorizontalSpeed(): number {
    return this.horizontalSpeed;
  }

  getAnimatorState(): string {
    return this.animator.getState();
  }

  setFirstPersonVisible(firstPerson: boolean): void {
    this.firstPerson = firstPerson;
    this.rig.bodyVisible.visible = !firstPerson;
  }

  setBounds(bounds: WorldBounds | null): void {
    this.bounds = bounds;
  }

  setGroundSampler(sampler: GroundSampler): void {
    this.groundSampler = sampler;
  }

  sampleGround(x: number, z: number): number {
    return this.groundSampler(x, z);
  }

  getRadius(): number {
    return this.config.radius;
  }

  getPosition(): THREE.Vector3 {
    return this.position.clone();
  }

  getYaw(): number {
    return this.yaw;
  }

  isGrounded(): boolean {
    return this.grounded;
  }

  getState(): PlayerState {
    return {
      position: this.position.clone(),
      velocityY: this.velocityY,
      yaw: this.yaw,
      grounded: this.grounded,
    };
  }

  reset(): void {
    this.position.copy(this.spawn);
    this.position.y = this.sampleGround(this.spawn.x, this.spawn.z);
    this.velocityY = 0;
    this.yaw = this.spawnYaw;
    this.grounded = true;
    this.syncTransform();
  }

  teleport(x: number, y: number, z: number, yaw?: number): void {
    this.position.set(x, y, z);
    this.velocityY = 0;
    this.grounded = true;
    if (yaw !== undefined) {
      this.yaw = yaw;
    }
    this.syncTransform();
  }

  update(
    deltaSeconds: number,
    input: InputSnapshot,
    cameraYaw: number,
    footprints: readonly PolygonFootprint[],
    collisionIndex?: CollisionSpatialIndex | null,
  ): void {
    const dt = Math.max(0, deltaSeconds);
    const direction = cameraRelativeDirection(
      input.axes.forward,
      input.axes.right,
      cameraYaw,
    );

    const previousY = this.sampleGround(this.position.x, this.position.z);
    let speed = input.sprint ? this.config.sprintSpeed : this.config.walkSpeed;
    const prevX = this.position.x;
    const prevZ = this.position.z;

    // Probe a short look-ahead for steep uphill slowdown (documented behavior).
    if (direction.x !== 0 || direction.z !== 0) {
      const look = 0.75;
      const aheadY = this.sampleGround(
        this.position.x + direction.x * look,
        this.position.z + direction.z * look,
      );
      const grade = (aheadY - previousY) / look;
      if (grade > this.config.steepGrade) {
        speed *= 0.55;
      }
    }

    const desired = displacementFromSpeed(direction, speed, dt);
    this.moving = desired.x !== 0 || desired.z !== 0;

    if (this.moving) {
      const body = {
        position: { x: this.position.x, z: this.position.z },
        radius: this.config.radius,
      };
      const resolved = collisionIndex
        ? moveCircleWithIndexedCollisions(body, desired, collisionIndex)
        : moveCircleWithCollisions(body, desired, footprints);
      this.position.x = resolved.position.x;
      this.position.z = resolved.position.z;

      const facing = normalizeDirection(desired.x, desired.z);
      if (facing.x !== 0 || facing.z !== 0) {
        // Authored mesh +Z is aimed at player −Z (CharacterModel root yaw π).
        // Three.js Y rotation maps that forward to (-sin(yaw), -cos(yaw)).
        const targetYaw = Math.atan2(-facing.x, -facing.z);
        this.yaw = dampAngle(this.yaw, targetYaw, this.config.rotationSpeed, dt);
      }
    }

    if (this.bounds) {
      const clamped = clampToBounds(
        { x: this.position.x, z: this.position.z },
        this.config.radius,
        this.bounds,
      );
      this.position.x = clamped.x;
      this.position.z = clamped.z;
    }

    const groundY = this.sampleGround(this.position.x, this.position.z);

    if (input.jumpPressed && this.grounded) {
      this.velocityY = this.config.jumpSpeed;
      this.grounded = false;
    }

    this.velocityY -= this.config.gravity * dt;
    this.position.y += this.velocityY * dt;

    if (this.grounded || this.velocityY <= 0) {
      const deltaGround = groundY - this.position.y;
      if (this.position.y <= groundY + 0.02) {
        // Land / stick to terrain. Allow small step-ups while walking.
        if (this.grounded && deltaGround > 0 && deltaGround <= this.config.maxStepUp) {
          this.position.y = groundY;
          this.velocityY = 0;
          this.grounded = true;
        } else if (this.position.y <= groundY) {
          this.position.y = groundY;
          this.velocityY = 0;
          this.grounded = true;
        } else {
          this.grounded = false;
        }
      } else {
        this.grounded = false;
      }
    } else {
      this.grounded = false;
    }

    // While grounded, follow terrain continuously (including downhill).
    if (this.grounded) {
      this.position.y = groundY;
      this.velocityY = 0;
    }

    const dx = this.position.x - prevX;
    const dz = this.position.z - prevZ;
    this.horizontalSpeed = dt > 0 ? Math.hypot(dx, dz) / dt : 0;

    this.animator.update(dt, {
      grounded: this.grounded,
      horizontalSpeed: this.horizontalSpeed,
      walkSpeed: this.config.walkSpeed,
      sprintSpeed: this.config.sprintSpeed,
      velocityY: this.velocityY,
      moving: this.moving,
    });

    this.syncTransform();
  }

  disposeVisual(): void {
    this.rig.materials.dispose();
  }

  private syncTransform(): void {
    this.object.position.copy(this.position);
    this.object.rotation.y = this.yaw;
    this.rig.bodyVisible.visible = !this.firstPerson;
  }
}

export function dampAngle(
  current: number,
  target: number,
  speed: number,
  deltaSeconds: number,
): number {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const t = 1 - Math.exp(-speed * Math.max(0, deltaSeconds));
  return current + delta * t;
}

/** Test helper: vertical integration against a dynamic ground height. */
export function simulateVerticalMotion(
  state: { y: number; velocityY: number; grounded: boolean },
  config: Pick<PlayerMovementConfig, 'gravity' | 'groundY' | 'jumpSpeed'>,
  deltaSeconds: number,
  jumpPressed: boolean,
  groundY: number = config.groundY,
): { y: number; velocityY: number; grounded: boolean } {
  let { y, velocityY, grounded } = state;
  const dt = Math.max(0, deltaSeconds);

  if (jumpPressed && grounded) {
    velocityY = config.jumpSpeed;
    grounded = false;
  }

  velocityY -= config.gravity * dt;
  y += velocityY * dt;

  if (y <= groundY) {
    y = groundY;
    velocityY = 0;
    grounded = true;
  } else {
    grounded = false;
  }

  return { y, velocityY, grounded };
}
