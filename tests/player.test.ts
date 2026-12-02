import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAYER_CONFIG,
  simulateVerticalMotion,
} from '../src/game/Player';
import { Player } from '../src/game/Player';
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

describe('player reset', () => {
  it('restores spawn position and grounded state', () => {
    const spawn = new THREE.Vector3(3, 0, -4);
    const player = new Player(spawn);
    player.update(
      0.5,
      {
        axes: { forward: 1, right: 0 },
        sprint: true,
        jumpPressed: true,
        escapePressed: false,
        mouseDeltaX: 0,
        mouseDeltaY: 0,
        wheelDelta: 0,
        pointerLocked: true,
      },
      0,
      [],
    );
    player.reset();
    const state = player.getState();
    expect(state.position.x).toBeCloseTo(spawn.x, 6);
    expect(state.position.z).toBeCloseTo(spawn.z, 6);
    expect(state.position.y).toBe(0);
    expect(state.velocityY).toBe(0);
    expect(state.grounded).toBe(true);
    expect(state.yaw).toBe(0);
  });
});
