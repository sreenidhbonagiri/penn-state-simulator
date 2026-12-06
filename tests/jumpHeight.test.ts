import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAYER_CONFIG, simulateVerticalMotion } from '../src/game/Player';

describe('jump height', () => {
  it('rises about 0.60 m and lands after about 0.7 s at 60 Hz', () => {
    let s = { y: 0, velocityY: 0, grounded: true };
    let apex = 0;
    let frames = 0;
    do {
      s = simulateVerticalMotion(s, DEFAULT_PLAYER_CONFIG, 1 / 60, frames === 0);
      apex = Math.max(apex, s.y);
      frames++;
    } while (!s.grounded && frames < 240);
    expect(apex).toBeGreaterThan(0.58);
    expect(apex).toBeLessThan(0.62);
    expect(frames / 60).toBeGreaterThan(0.65);
    expect(frames / 60).toBeLessThan(0.75);
  });
});
