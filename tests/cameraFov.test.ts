import { describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA_FOV, ThirdPersonCamera } from '../src/game/ThirdPersonCamera';

// Decided at checkpoint G (2026-12-07): the gameplay follow camera keeps a
// 63° vertical FOV (55° was the alternative). The title and top-down
// cameras have their own FOVs.
describe('gameplay camera field of view', () => {
  it('is 63 degrees', () => {
    expect(DEFAULT_CAMERA_FOV).toBe(63);
    const rig = new ThirdPersonCamera(16 / 9);
    expect(rig.camera.fov).toBe(63);
  });
});
