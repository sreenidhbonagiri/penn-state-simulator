import * as THREE from 'three';
import {
  cameraRelativeDirection,
  displacementFromSpeed,
  normalizeDirection,
  coastVelocity,
  blockByCircles,
  type BlockingCircle,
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
import { createStylizedStudentRig } from './character/StylizedStudent';
import type { SkinnedStudent } from './character/SkinnedStudent';
import { BikeModel, RIDER_PELVIS } from './bike/BikeModel';
import { createBikeState, stepBike, DEFAULT_BIKE_CONFIG, type BikeState } from './bike/bikePhysics';
import { applyRiderPose, createRiderTargets, riderRigFromProcedural, type RiderRig } from './bike/riderPose';

/** Collision radius while riding (the bike is longer than it is wide). */
const BIKE_RADIUS = 0.5;


/** Slowest walk (fraction of full) from a barely pushed touch stick. */
const ANALOG_MIN_SPEED = 0.4;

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
  // Sightseeing walk stays 1.6; an easy student run (6.0) for campus crossing.
  // The jump is a small hop: 3.52 m/s rises 0.60 m with 60 Hz steps.
  sprintSpeed: 6.0,
  jumpSpeed: 3.52,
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

export type ProceduralRigKind = 'stylized' | 'classic';

function buildRig(kind: ProceduralRigKind, height: number): CharacterRig {
  return kind === 'classic' ? createCharacterRig(height) : createStylizedStudentRig(height);
}

/**
 * Locomotion + collision controller with a separate stylized character visual/rig.
 */
export class Player {
  readonly object: THREE.Group;
  readonly config: PlayerMovementConfig;
  rig: CharacterRig;
  /** Which procedural rig is built: the stylized student (default) or the classic one. */
  private rigKind: ProceduralRigKind = 'stylized';

  private readonly spawn = new THREE.Vector3();
  private spawnYaw = 0;
  private readonly position = new THREE.Vector3();
  private velocityY = 0;
  private yaw = 0;
  private grounded = true;
  private horizontalSpeed = 0;
  private moving = false;
  /** Ground velocity carried into a coast when input stops (m/s). */
  private carryX = 0;
  private carryZ = 0;
  private animator: CharacterAnimator;
  /** Rigged student; when null the procedural rig (fallback) is shown. */
  private skinned: SkinnedStudent | null = null;
  private bounds: WorldBounds | null = null;
  /** Solid bodies near a point (the students), checked every step. */
  private blockers: ((x: number, z: number, y: number) => readonly BlockingCircle[]) | null = null;
  private groundSampler: GroundSampler;
  private surfaceSampler: ((x: number, z: number, refY: number) => number) | null = null;
  private firstPerson = false;
  /**
   * Everything visible hangs off this group so riding can pitch it with the
   * slope and lean it into turns about the ground contact line.
   */
  private readonly body = new THREE.Group();
  private bike: BikeModel | null = null;
  private bikeState: BikeState | null = null;
  private readonly riderTargets = createRiderTargets();
  /** Procedural rig's joints for the riding pose (rest captured at build). */
  private riderRig: RiderRig | null = null;
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(
    spawnPosition: THREE.Vector3,
    config: Partial<PlayerMovementConfig> = {},
    options?: {
      spawnYaw?: number;
      bounds?: WorldBounds;
      groundSampler?: GroundSampler;
      /** Walking surface for feet at refY (bridges); falls back to ground. */
      surfaceSampler?: (x: number, z: number, refY: number) => number;
      rig?: ProceduralRigKind;
    },
  ) {
    this.config = { ...DEFAULT_PLAYER_CONFIG, ...config };
    this.spawn.copy(spawnPosition);
    this.spawnYaw = options?.spawnYaw ?? 0;
    this.bounds = options?.bounds ?? null;
    this.groundSampler =
      options?.groundSampler ?? ((_x, _z) => this.config.groundY);
    this.surfaceSampler = options?.surfaceSampler ?? null;
    this.position.copy(spawnPosition);
    this.position.y = this.sampleGround(this.position.x, this.position.z);
    this.spawn.y = this.position.y;
    this.yaw = this.spawnYaw;

    this.object = new THREE.Group();
    this.object.name = 'Player';
    this.rigKind = options?.rig ?? 'stylized';
    this.rig = buildRig(this.rigKind, this.config.height);
    this.animator = new CharacterAnimator(this.rig);
    this.riderRig = riderRigFromProcedural(this.rig);
    this.object.add(this.body);
    this.body.add(this.rig.root);
    this.syncTransform();
  }

  isRiding(): boolean {
    return this.bikeState !== null;
  }

  /** Bike speed (m/s, negative when rolling back); 0 on foot. */
  getBikeSpeed(): number {
    return this.bikeState?.speed ?? 0;
  }

  /** Get on the bike (spawns under the player) or off it. Returns riding. */
  toggleBike(): boolean {
    if (this.bikeState) {
      this.dismount();
      return false;
    }
    if (!this.grounded) return false;
    if (!this.bike) this.bike = new BikeModel();
    this.body.add(this.bike.root);
    this.bikeState = createBikeState(this.yaw);
    this.bike.update(this.bikeState);
    this.syncTransform();
    return true;
  }

  private dismount(): void {
    this.bikeState = null;
    this.bike?.root.removeFromParent();
    // Hand the procedural rig back to the walk animator from its rest pose.
    for (const r of this.riderRig?.rest ?? []) {
      r.o.quaternion.copy(r.q);
      r.o.position.copy(r.p);
    }
    this.body.rotation.set(0, 0, 0);
    this.horizontalSpeed = 0;
    this.carryX = 0;
    this.carryZ = 0;
    this.syncTransform();
  }

  getHorizontalSpeed(): number {
    return this.horizontalSpeed;
  }

  getAnimatorState(): string {
    return this.animator.getState();
  }

  /** Show the rigged student instead of the procedural fallback rig. */
  attachSkinnedAvatar(avatar: SkinnedStudent): void {
    this.detachSkinnedAvatar();
    this.skinned = avatar;
    this.body.add(avatar.root);
    this.syncTransform();
  }

  /** Back to the procedural fallback rig. */
  detachSkinnedAvatar(): void {
    if (!this.skinned) return;
    this.skinned.root.removeFromParent();
    this.skinned.dispose();
    this.skinned = null;
    this.syncTransform();
  }

  getAvatarKind(): 'student' | ProceduralRigKind {
    return this.skinned ? 'student' : this.rigKind;
  }

  /** Swap the procedural rig (drops any rigged student). */
  setProceduralRig(kind: ProceduralRigKind): void {
    this.detachSkinnedAvatar();
    if (kind === this.rigKind) return;
    this.rig.root.removeFromParent();
    this.rig.materials.dispose();
    this.rigKind = kind;
    this.rig = buildRig(kind, this.config.height);
    this.animator = new CharacterAnimator(this.rig);
    this.riderRig = riderRigFromProcedural(this.rig);
    this.body.add(this.rig.root);
    this.syncTransform();
  }

  getAvatarClip(): string | null {
    return this.skinned?.getClip() ?? null;
  }

  setFirstPersonVisible(firstPerson: boolean): void {
    this.firstPerson = firstPerson;
    this.rig.bodyVisible.visible = !firstPerson;
    if (this.skinned) this.skinned.root.visible = !firstPerson;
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

  /** Surface under the feet: a deck within step reach, else the ground. */
  private groundAt(x: number, z: number): number {
    return this.surfaceSampler
      ? this.surfaceSampler(x, z, this.position.y)
      : this.groundSampler(x, z);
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
    if (this.bikeState) this.dismount();
    this.position.copy(this.spawn);
    this.position.y = this.sampleGround(this.spawn.x, this.spawn.z);
    this.velocityY = 0;
    this.carryX = 0;
    this.carryZ = 0;
    this.yaw = this.spawnYaw;
    this.grounded = true;
    this.syncTransform();
  }

  teleport(x: number, y: number, z: number, yaw?: number): void {
    this.position.set(x, y, z);
    this.carryX = 0;
    this.carryZ = 0;
    this.velocityY = 0;
    this.grounded = true;
    if (yaw !== undefined) {
      this.yaw = yaw;
    }
    if (this.bikeState) {
      this.bikeState.speed = 0;
      this.bikeState.yaw = this.yaw;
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
    if (this.bikeState) {
      this.updateRiding(dt, input, footprints, collisionIndex);
      return;
    }
    const direction = cameraRelativeDirection(
      input.axes.forward,
      input.axes.right,
      cameraYaw,
    );

    const previousY = this.groundAt(this.position.x, this.position.z);
    let speed = input.sprint ? this.config.sprintSpeed : this.config.walkSpeed;
    // A touch stick part-way out walks slower (keys are always full speed).
    const push = Math.hypot(input.axes.forward, input.axes.right);
    if (push > 0 && push < 1) speed *= Math.max(ANALOG_MIN_SPEED, push);
    const prevX = this.position.x;
    const prevZ = this.position.z;

    // Probe a short look-ahead for steep uphill slowdown (documented behavior).
    if (direction.x !== 0 || direction.z !== 0) {
      const look = 0.75;
      const aheadY = this.groundAt(
        this.position.x + direction.x * look,
        this.position.z + direction.z * look,
      );
      const grade = (aheadY - previousY) / look;
      if (grade > this.config.steepGrade) {
        speed *= 0.55;
      }
    }

    let desired = displacementFromSpeed(direction, speed, dt);
    const hasInput = desired.x !== 0 || desired.z !== 0;
    let coasting = false;
    if (hasInput) {
      if (dt > 0) {
        this.carryX = desired.x / dt;
        this.carryZ = desired.z / dt;
      }
    } else if (this.grounded && (this.carryX !== 0 || this.carryZ !== 0)) {
      const v = coastVelocity(this.carryX, this.carryZ, dt, this.config.walkSpeed);
      this.carryX = v.x;
      this.carryZ = v.z;
      desired = { x: v.x * dt, z: v.z * dt };
      coasting = desired.x !== 0 || desired.z !== 0;
    }
    this.moving = desired.x !== 0 || desired.z !== 0;

    if (this.moving) {
      const body = {
        position: { x: this.position.x, z: this.position.z },
        radius: this.config.radius,
        y: this.position.y,
      };
      desired = this.blockByBodies(desired, this.config.radius);
      const resolved = collisionIndex
        ? moveCircleWithIndexedCollisions(body, desired, collisionIndex)
        : moveCircleWithCollisions(body, desired, footprints);
      this.position.x = resolved.position.x;
      this.position.z = resolved.position.z;
      if (coasting && dt > 0) {
        // A wall ends the coast: carry only what actually moved.
        this.carryX = (this.position.x - prevX) / dt;
        this.carryZ = (this.position.z - prevZ) / dt;
      }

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

    const groundY = this.groundAt(this.position.x, this.position.z);
    const wasGrounded = this.grounded;

    if (input.jumpPressed && this.grounded) {
      this.velocityY = this.config.jumpSpeed;
      this.grounded = false;
    }

    this.velocityY -= this.config.gravity * dt;
    this.position.y += this.velocityY * dt;

    if (wasGrounded && !input.jumpPressed) {
      // Stay glued on gentle uphill/downhill. The prior branch treated
      // "slightly above a lower ground sample" as airborne, which flickered
      // fall→land and interrupted walk cycles on slopes.
      const heightAboveGround = this.position.y - groundY;
      if (heightAboveGround > this.config.maxStepUp) {
        this.grounded = false;
      } else {
        this.position.y = groundY;
        this.velocityY = 0;
        this.grounded = true;
      }
    } else if (this.velocityY <= 0 && this.position.y <= groundY) {
      this.position.y = groundY;
      this.velocityY = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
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
    this.skinned?.update(dt, this.animator.getState() as never, this.horizontalSpeed);

    this.syncTransform();
    if (this.skinned && this.grounded) this.skinned.groundOnSlope(this.sampleFoot);
  }

  /** Students and other bodies the player cannot walk or ride through. */
  setBlockers(fn: ((x: number, z: number, y: number) => readonly BlockingCircle[]) | null): void {
    this.blockers = fn;
  }

  private blockByBodies(desired: { x: number; z: number }, radius: number): { x: number; z: number } {
    if (!this.blockers || (desired.x === 0 && desired.z === 0)) return desired;
    const near = this.blockers(this.position.x, this.position.z, this.position.y);
    return near.length ? blockByCircles(this.position, radius, desired, near) : desired;
  }

  private readonly sampleFoot = (x: number, z: number): number => this.groundAt(x, z);

  /** Bike handling: heading-relative controls, slope pitch, lean, IK rider. */
  private updateRiding(
    dt: number,
    input: InputSnapshot,
    footprints: readonly PolygonFootprint[],
    collisionIndex?: CollisionSpatialIndex | null,
  ): void {
    const cfg = DEFAULT_BIKE_CONFIG;
    const half = cfg.wheelbase / 2;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const groundFront = this.groundAt(this.position.x + fx * half, this.position.z + fz * half);
    const groundRear = this.groundAt(this.position.x - fx * half, this.position.z - fz * half);
    const grade = (groundFront - groundRear) / cfg.wheelbase;

    let state = stepBike(
      this.bikeState!,
      { forward: input.axes.forward, right: input.axes.right, sprint: input.sprint },
      dt,
      grade,
    );
    const prevX = this.position.x;
    const prevZ = this.position.z;
    const nfx = -Math.sin(state.yaw);
    const nfz = -Math.cos(state.yaw);
    const desired = this.blockByBodies({ x: nfx * state.speed * dt, z: nfz * state.speed * dt }, BIKE_RADIUS);
    if (desired.x !== 0 || desired.z !== 0) {
      const body = { position: { x: prevX, z: prevZ }, radius: BIKE_RADIUS, y: this.position.y };
      const resolved = collisionIndex
        ? moveCircleWithIndexedCollisions(body, desired, collisionIndex)
        : moveCircleWithCollisions(body, desired, footprints);
      this.position.x = resolved.position.x;
      this.position.z = resolved.position.z;
      // Mostly blocked: a bump that scrubs off speed (sliding along a wall
      // keeps the part of the motion that got through).
      const want = Math.hypot(desired.x, desired.z);
      const got = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
      if (got < want * 0.5) state = { ...state, speed: state.speed * (got / want) * 0.6 };
    }
    if (this.bounds) {
      const c = clampToBounds({ x: this.position.x, z: this.position.z }, BIKE_RADIUS, this.bounds);
      this.position.x = c.x;
      this.position.z = c.z;
    }
    this.bikeState = state;
    this.yaw = state.yaw;
    this.position.y = this.groundAt(this.position.x, this.position.z);
    this.velocityY = 0;
    this.grounded = true;
    this.horizontalSpeed = dt > 0 ? Math.hypot(this.position.x - prevX, this.position.z - prevZ) / dt : 0;
    this.moving = this.horizontalSpeed > 0.05;

    // Pitch with the slope (nose up uphill), lean into the turn.
    this.body.rotation.set(Math.atan(grade), 0, -state.lean);
    this.syncTransform();
    this.poseRider(dt, state);
  }

  /**
   * Scripted ride (trailer mode): put the bike at x, z heading `yaw` at
   * `speed` m/s with `lean`, ignoring input and collisions, and pose the bike
   * and rider as a real ride would (wheels roll, pedals turn).
   */
  scriptRide(dt: number, x: number, z: number, yaw: number, speed: number, lean: number): void {
    if (!this.bikeState && !this.toggleBike()) return;
    const cfg = DEFAULT_BIKE_CONFIG;
    const half = cfg.wheelbase / 2;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const grade = (this.groundAt(x + fx * half, z + fz * half) - this.groundAt(x - fx * half, z - fz * half)) / cfg.wheelbase;
    const roll = (Math.max(0, speed) * Math.max(0, dt)) / cfg.wheelRadius;
    const prev = this.bikeState!;
    const state: BikeState = {
      ...prev,
      speed,
      yaw,
      lean,
      steer: 0,
      pedalling: speed > 0.2,
      wheelAngle: (prev.wheelAngle + roll) % (Math.PI * 2),
      crankAngle: (prev.crankAngle + roll * cfg.crankRatio) % (Math.PI * 2),
    };
    this.bikeState = state;
    this.yaw = yaw;
    this.position.set(x, this.groundAt(x, z), z);
    this.velocityY = 0;
    this.grounded = true;
    this.horizontalSpeed = speed;
    this.moving = speed > 0.05;
    this.body.rotation.set(Math.atan(grade), 0, -lean);
    this.syncTransform();
    this.poseRider(dt, state);
  }

  /** Bike wheels and cranks, then the rider's hands, feet and pelvis on it. */
  private poseRider(dt: number, state: BikeState): void {
    this.bike!.update(state);
    this.object.updateMatrixWorld(true);

    {
      const t = this.riderTargets;
      const bikeRoot = this.bike!.root;
      t.pelvis.copy(RIDER_PELVIS);
      bikeRoot.localToWorld(t.pelvis);
      BikeModel.pedalPositions(state.crankAngle, this.tmpRight, this.tmpLeft);
      t.rightPedal.copy(this.tmpRight);
      t.leftPedal.copy(this.tmpLeft);
      bikeRoot.localToWorld(t.rightPedal);
      bikeRoot.localToWorld(t.leftPedal);
      this.bike!.gripsWorld(t.rightGrip, t.leftGrip);
      bikeRoot.getWorldQuaternion(this.tmpQuat);
      t.forward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      t.right.set(1, 0, 0).applyQuaternion(this.tmpQuat);
      t.up.set(0, 1, 0).applyQuaternion(this.tmpQuat);
      if (this.skinned) this.skinned.updateRiding(dt, t);
      else if (this.riderRig) applyRiderPose(this.riderRig, t);
    }
  }

  disposeVisual(): void {
    this.rig.materials.dispose();
    this.bike?.dispose();
  }

  private syncTransform(): void {
    this.object.position.copy(this.position);
    this.object.rotation.y = this.yaw;
    this.rig.root.visible = this.skinned === null;
    this.rig.bodyVisible.visible = !this.firstPerson;
    if (this.skinned) this.skinned.root.visible = !this.firstPerson;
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
