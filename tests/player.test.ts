import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAYER_CONFIG,
  simulateVerticalMotion,
} from '../src/game/Player';
import { Player } from '../src/game/Player';
import { cameraRelativeDirection } from '../src/game/movement';
import * as THREE from 'three';

describe('jumping and landing', () => {
  it('leaves the ground when jump is pressed while grounded', () => {
    const afterJump = simulateVerticalMotion(
      { y: 0, velocityY: 0, grounded: true },
      DEFAULT_PLAYER_CONFIG,
      1 / 60,
      true,
    );
    expect(afterJump.grounded).toBe(false);
    expect(afterJump.velocityY).toBeGreaterThan(0);
    expect(afterJump.y).toBeGreaterThan(0);
  });

  it('lands and clears vertical velocity', () => {
    let state = { y: 0.2, velocityY: -2, grounded: false };
    for (let i = 0; i < 30; i++) {
      state = simulateVerticalMotion(state, DEFAULT_PLAYER_CONFIG, 1 / 60, false);
    }
    expect(state.grounded).toBe(true);
    expect(state.y).toBe(DEFAULT_PLAYER_CONFIG.groundY);
    expect(state.velocityY).toBe(0);
  });
});

const idleInput = {
  axes: { forward: 0, right: 0 },
  sprint: false,
  jumpPressed: false,
  escapePressed: false,
  mouseDeltaX: 0,
  mouseDeltaY: 0,
  wheelDelta: 0,
  pointerLocked: true,
} as const;

function moveInput(forward: number, right: number) {
  return { ...idleInput, axes: { forward, right } };
}

/** Settle facing with long steps so dampAngle converges. */
function faceToward(
  player: Player,
  forward: number,
  right: number,
  cameraYaw: number,
): void {
  player.update(1, moveInput(forward, right), cameraYaw, []);
  player.update(1, moveInput(forward, right), cameraYaw, []);
}

/**
 * World-space direction the character model actually faces.
 * Authored mesh forward is +Z; CharacterModel root yaw π aims that at player −Z.
 */
function modelForwardWorld(player: Player): { x: number; z: number } {
  player.object.updateMatrixWorld(true);
  const origin = new THREE.Vector3(0, 0, 0).applyMatrix4(player.rig.root.matrixWorld);
  const tip = new THREE.Vector3(0, 0, 1).applyMatrix4(player.rig.root.matrixWorld);
  const dir = tip.sub(origin);
  const len = Math.hypot(dir.x, dir.z) || 1;
  return { x: dir.x / len, z: dir.z / len };
}

function expectFacesTravel(
  player: Player,
  travel: { x: number; z: number },
): void {
  const forward = modelForwardWorld(player);
  expect(forward.x).toBeCloseTo(travel.x, 3);
  expect(forward.z).toBeCloseTo(travel.z, 3);
}

describe('player reset', () => {
  it('restores spawn position and grounded state', () => {
    const spawn = new THREE.Vector3(3, 0, -4);
    const player = new Player(spawn);
    player.update(0.5, { ...moveInput(1, 0), sprint: true, jumpPressed: true }, 0, []);
    player.reset();
    const state = player.getState();
    expect(state.position.x).toBeCloseTo(spawn.x, 6);
    expect(state.position.z).toBeCloseTo(spawn.z, 6);
    expect(state.position.y).toBe(0);
    expect(state.velocityY).toBe(0);
    expect(state.grounded).toBe(true);
    expect(state.yaw).toBe(0);
    player.disposeVisual();
  });
});

describe('character facing follows travel (−Z model convention)', () => {
  it('faces each cardinal travel direction at camera yaw 0', () => {
    const cases: Array<{
      label: string;
      forward: number;
      right: number;
      travel: { x: number; z: number };
    }> = [
      { label: 'W / north', forward: 1, right: 0, travel: { x: 0, z: -1 } },
      { label: 'S / south', forward: -1, right: 0, travel: { x: 0, z: 1 } },
      { label: 'D / east', forward: 0, right: 1, travel: { x: 1, z: 0 } },
      { label: 'A / west', forward: 0, right: -1, travel: { x: -1, z: 0 } },
    ];

    for (const c of cases) {
      const player = new Player(new THREE.Vector3(0, 0, 0));
      faceToward(player, c.forward, c.right, 0);
      expectFacesTravel(player, c.travel);
      player.disposeVisual();
    }
  });

  it('faces camera-forward travel after the camera yaws right', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    const cameraYaw = Math.PI / 2;
    const travel = cameraRelativeDirection(1, 0, cameraYaw);
    faceToward(player, 1, 0, cameraYaw);
    expectFacesTravel(player, travel);
    // Camera yaw π/2 looks toward −X.
    expect(travel.x).toBeCloseTo(-1, 5);
    expect(player.getPosition().x).toBeLessThan(0);
    player.disposeVisual();
  });
});

describe('stopping', () => {
  const run = (player: Player, input: Parameters<Player['update']>[1], seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) player.update(1 / 60, input, 0, []);
  };

  it('runs out of a sprint over about a stride instead of stopping dead', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    run(player, { ...moveInput(1, 0), sprint: true }, 1);
    const z0 = player.getPosition().z;
    player.update(1 / 60, idleInput, 0, []);
    // Still travelling on the first frame without input...
    expect(z0 - player.getPosition().z).toBeGreaterThan(0.05);
    run(player, idleInput, 1);
    const coast = z0 - player.getPosition().z;
    // ...and comes to rest within one sprint stride (1.73 m).
    expect(coast).toBeGreaterThan(0.6);
    expect(coast).toBeLessThan(1.73);
    const zStill = player.getPosition().z;
    run(player, idleInput, 0.5);
    expect(player.getPosition().z).toBe(zStill);
  });

  it('stops a walk within a step and lets new input take over at once', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    run(player, moveInput(1, 0), 1);
    const z0 = player.getPosition().z;
    run(player, idleInput, 1);
    expect(z0 - player.getPosition().z).toBeLessThan(0.25);
    // Mid-coast from a sprint, pressing back reverses on the next frame.
    run(player, { ...moveInput(1, 0), sprint: true }, 1);
    player.update(1 / 60, idleInput, 0, []);
    const zb = player.getPosition().z;
    player.update(1 / 60, moveInput(-1, 0), 0, []);
    expect(player.getPosition().z).toBeGreaterThan(zb);
  });
});

describe('students are solid', () => {
  const student = { x: 0, z: -3, r: 0.28 };
  const gap = (p: THREE.Vector3) => Math.hypot(p.x - student.x, p.z - student.z);

  it('cannot walk or sprint through a student', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    player.setBlockers(() => [student]);
    let closest = Infinity;
    for (let t = 0; t < 3; t += 1 / 60) {
      player.update(1 / 60, { ...moveInput(1, 0), sprint: true }, 0, []);
      closest = Math.min(closest, gap(player.getPosition()));
    }
    expect(closest).toBeGreaterThanOrEqual(0.35 + 0.28 - 1e-6);
    // Stopped against them, not past.
    expect(player.getPosition().z).toBeGreaterThan(student.z);
    player.disposeVisual();
  });

  it('slides round a student met off-centre and carries on', () => {
    const player = new Player(new THREE.Vector3(0.25, 0, 0));
    player.setBlockers(() => [student]);
    let closest = Infinity;
    for (let t = 0; t < 3; t += 1 / 60) {
      player.update(1 / 60, moveInput(1, 0), 0, []);
      closest = Math.min(closest, gap(player.getPosition()));
    }
    expect(closest).toBeGreaterThanOrEqual(0.35 + 0.28 - 1e-6);
    expect(player.getPosition().z).toBeLessThan(student.z - 0.5);
    player.disposeVisual();
  });

  it('cannot ride a bike through a student', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    player.setBlockers(() => [student]);
    expect(player.toggleBike()).toBe(true);
    let closest = Infinity;
    for (let t = 0; t < 4; t += 1 / 60) {
      player.update(1 / 60, { ...moveInput(1, 0), sprint: true }, 0, []);
      closest = Math.min(closest, gap(player.getPosition()));
    }
    expect(closest).toBeGreaterThanOrEqual(0.5 + 0.28 - 1e-6);
    expect(player.getPosition().z).toBeGreaterThan(student.z);
    player.disposeVisual();
  });
});
