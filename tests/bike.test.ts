import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createBikeState, stepBike, DEFAULT_BIKE_CONFIG, type BikeInput } from '../src/game/bike/bikePhysics';
import { solveTwoBoneIK } from '../src/game/bike/twoBoneIK';
import { Player } from '../src/game/Player';
import type { InputSnapshot } from '../src/game/InputManager';

const ride = (input: BikeInput, seconds: number, start = createBikeState(0), grade = 0) => {
  let s = start;
  for (let i = 0; i < seconds * 60; i++) s = stepBike(s, input, 1 / 60, grade);
  return s;
};

const snapshot = (forward: number, right = 0, sprint = false): InputSnapshot => ({
  axes: { forward, right },
  sprint,
  jumpPressed: false,
  escapePressed: false,
  mouseDeltaX: 0,
  mouseDeltaY: 0,
  wheelDelta: 0,
  pointerLocked: true,
});

describe('bike handling', () => {
  it('pedals up to cruise speed, faster with Shift, and brakes hard', () => {
    const cruise = ride({ forward: 1, right: 0, sprint: false }, 15);
    expect(cruise.speed).toBeGreaterThan(DEFAULT_BIKE_CONFIG.cruiseSpeed * 0.95);
    expect(cruise.speed).toBeLessThanOrEqual(DEFAULT_BIKE_CONFIG.cruiseSpeed + 1e-6);
    const sprint = ride({ forward: 1, right: 0, sprint: true }, 15);
    expect(sprint.speed).toBeGreaterThan(cruise.speed + 2);
    // Faster than running on foot (6.8 m/s).
    expect(cruise.speed).toBeGreaterThan(6.8);
    const braked = ride({ forward: -1, right: 0, sprint: false }, 1.5, cruise);
    expect(braked.speed).toBeLessThanOrEqual(0.05);
    const coasted = ride({ forward: 0, right: 0, sprint: false }, 3, cruise);
    expect(coasted.speed).toBeGreaterThan(0);
    expect(coasted.speed).toBeLessThan(cruise.speed);
  });

  it('turns right on D (yaw falls), leans into the turn, and coasts without pedalling', () => {
    const moving = ride({ forward: 1, right: 0, sprint: false }, 4);
    const turned = ride({ forward: 1, right: 1, sprint: false }, 1, moving);
    expect(turned.yaw).toBeLessThan(moving.yaw - 0.3);
    expect(turned.lean).toBeGreaterThan(0.05);
    expect(turned.lean).toBeLessThanOrEqual(DEFAULT_BIKE_CONFIG.maxLean);
    const crank = turned.crankAngle;
    const coast = ride({ forward: 0, right: 0, sprint: false }, 1, turned);
    expect(coast.crankAngle).toBe(crank);
    expect(coast.wheelAngle).not.toBe(turned.wheelAngle);
  });

  it('climbs slower than it descends', () => {
    const up = ride({ forward: 1, right: 0, sprint: false }, 6, createBikeState(0), 0.12);
    const down = ride({ forward: 1, right: 0, sprint: false }, 6, createBikeState(0), -0.12);
    expect(up.speed).toBeLessThan(down.speed);
  });
});

describe('two-bone IK', () => {
  it('puts the end of a chain on a reachable target, bending toward the pole', () => {
    const root = new THREE.Group();
    const upper = new THREE.Object3D();
    const lower = new THREE.Object3D();
    const end = new THREE.Object3D();
    root.add(upper);
    upper.add(lower);
    lower.add(end);
    upper.position.set(0, 1, 0);
    lower.position.set(0, -0.45, 0);
    end.position.set(0, -0.43, 0);
    // A rotated parent, so local axes differ from world axes.
    root.rotation.set(0.3, 1.1, -0.2);
    root.updateMatrixWorld(true);
    const target = new THREE.Vector3(0.3, 0.35, -0.2);
    const pole = new THREE.Vector3(0, 1, -2);
    solveTwoBoneIK(upper, lower, end, target, pole);
    root.updateMatrixWorld(true);
    expect(end.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(1e-3);
    // Knee bends toward the pole side (-Z).
    const knee = lower.getWorldPosition(new THREE.Vector3());
    const hip = upper.getWorldPosition(new THREE.Vector3());
    const mid = hip.clone().lerp(target, 0.5);
    expect(knee.z).toBeLessThan(mid.z);
  });
});

describe('player on the bike', () => {
  it('mounts on B, rides faster than running, stops at walls, and dismounts', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0), {}, { spawnYaw: 0 });
    expect(player.toggleBike()).toBe(true);
    expect(player.isRiding()).toBe(true);
    for (let i = 0; i < 600; i++) player.update(1 / 60, snapshot(1), 0, []);
    expect(player.getHorizontalSpeed()).toBeGreaterThan(7);
    // Yaw 0 rides north (-Z).
    expect(player.getPosition().z).toBeLessThan(-40);

    // A wall across the path: the bike stops short of it.
    const p = player.getPosition();
    const wallZ = p.z - 6;
    const wall = { id: "wall", vertices: [{ x: -50, z: wallZ }, { x: 50, z: wallZ }, { x: 50, z: wallZ - 4 }, { x: -50, z: wallZ - 4 }] };
    for (let i = 0; i < 180; i++) player.update(1 / 60, snapshot(1), 0, [wall]);
    expect(player.getPosition().z).toBeGreaterThan(wallZ);
    expect(player.getBikeSpeed()).toBeLessThan(3);

    expect(player.toggleBike()).toBe(false);
    expect(player.isRiding()).toBe(false);
  });
});
