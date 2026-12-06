import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createCharacterRig } from '../src/game/character/CharacterModel';
import { DEFAULT_PLAYER_CONFIG } from '../src/game/Player';

describe('character face', () => {
  it('includes recessed eyes, brows, nose, and mouth on the head', () => {
    const rig = createCharacterRig();
    const names = new Set<string>();
    rig.head.traverse((obj) => {
      if (obj.name) names.add(obj.name);
    });
    expect(names.has('EyePupil')).toBe(true);
    expect(names.has('Brow')).toBe(true);
    expect(names.has('Nose')).toBe(true);
    expect(names.has('Mouth')).toBe(true);
    // No protruding white eye spheres.
    expect(names.has('EyeWhite')).toBe(false);
    let pupils = 0;
    let brows = 0;
    rig.head.traverse((obj) => {
      if (obj.name === 'EyePupil') pupils += 1;
      if (obj.name === 'Brow') brows += 1;
    });
    expect(pupils).toBe(2);
    expect(brows).toBe(2);
    // Authored face sits on +Z with chest/toes (not the backpack −Z side).
    const nose = rig.head.getObjectByName('Nose');
    expect(nose).toBeTruthy();
    expect(nose!.position.z).toBeGreaterThan(0);
    const pack = rig.torso.getObjectByName('Backpack');
    expect(pack).toBeTruthy();
    expect(pack!.position.z).toBeLessThan(0);
    rig.materials.dispose();
  });

  it('keeps the face forward and the backpack behind after rig transforms', () => {
    const rig = createCharacterRig();
    // Root already has yaw π (authored +Z → world −Z / north). Add a parent
    // yaw of 0 so world facing matches player yaw 0 (north).
    const holder = new THREE.Group();
    holder.add(rig.root);
    holder.updateMatrixWorld(true);

    const nose = rig.head.getObjectByName('Nose')!;
    const pack = rig.torso.getObjectByName('Backpack')!;
    const chest = rig.torso.children.find(
      (c) => c instanceof THREE.Mesh && Math.abs(c.position.z - 0.14) < 0.02,
    );
    expect(chest).toBeTruthy();

    const noseW = new THREE.Vector3();
    const packW = new THREE.Vector3();
    const chestW = new THREE.Vector3();
    nose.getWorldPosition(noseW);
    pack.getWorldPosition(packW);
    chest!.getWorldPosition(chestW);

    // Forward is −Z in world at yaw 0: face/chest more northern (smaller z) than pack.
    expect(noseW.z).toBeLessThan(packW.z);
    expect(chestW.z).toBeLessThan(packW.z);
    // Face and chest share the forward half-space relative to the pack.
    expect(noseW.z).toBeLessThan((packW.z + chestW.z) * 0.5);

    holder.remove(rig.root);
    rig.materials.dispose();
  });
});

describe('sightseeing sprint pace', () => {
  it('keeps walk at sightseeing pace and sprint faster than the prior 4.5 m/s', () => {
    expect(DEFAULT_PLAYER_CONFIG.walkSpeed).toBeCloseTo(1.6, 5);
    expect(DEFAULT_PLAYER_CONFIG.sprintSpeed).toBeGreaterThan(4.5);
    expect(DEFAULT_PLAYER_CONFIG.sprintSpeed).toBeCloseTo(6.0, 5);
  });
});
