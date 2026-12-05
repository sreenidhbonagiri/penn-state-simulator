import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Player, type ProceduralRigKind } from '../src/game/Player';
import { HOODIE_NAVY, createStylizedStudentRig } from '../src/game/character/StylizedStudent';

const input = (forward: number, sprint = false) => ({
  axes: { forward, right: 0 },
  sprint,
  jumpPressed: false,
  escapePressed: false,
  mouseDeltaX: 0,
  mouseDeltaY: 0,
  wheelDelta: 0,
  pointerLocked: true,
});

/** Lowest sole point of each foot in world space. */
function soles(player: Player): Array<THREE.Vector3> {
  player.object.updateMatrixWorld(true);
  return [player.rig.leftFoot, player.rig.rightFoot].map((foot) => {
    const box = new THREE.Box3().setFromObject(foot, true);
    const centre = box.getCenter(new THREE.Vector3());
    return new THREE.Vector3(centre.x, box.min.y, centre.z);
  });
}

/**
 * Median horizontal ground speed of whichever foot is planted (lowest), as a
 * fraction of body speed. 0 = no skating; 1 = the foot slides with the body.
 */
function stanceSlip(
  kind: ProceduralRigKind,
  sprint: boolean,
): { slip: number; minY: number; down: number } {
  const player = new Player(new THREE.Vector3(0, 0, 0), {}, { rig: kind });
  const dt = 1 / 120;
  for (let i = 0; i < 120; i++) player.update(dt, input(1, sprint), 0, []);
  const ratios: number[] = [];
  let minY = Infinity;
  let downFrames = 0;
  let prev = soles(player);
  let prevBody = player.getPosition();
  for (let i = 0; i < 360; i++) {
    player.update(dt, input(1, sprint), 0, []);
    const now = soles(player);
    const body = player.getPosition();
    const bodySpeed = Math.hypot(body.x - prevBody.x, body.z - prevBody.z) / dt;
    const k = now[0]!.y < now[1]!.y ? 0 : 1;
    minY = Math.min(minY, now[k]!.y);
    if (now[k]!.y < 0.01) downFrames += 1;
    const footSpeed = Math.hypot(now[k]!.x - prev[k]!.x, now[k]!.z - prev[k]!.z) / dt;
    // Only frames where that foot is actually down (sprint has flight phases).
    if (bodySpeed > 0.5 && now[k]!.y < 0.01 && prev[k]!.y < 0.01) ratios.push(footSpeed / bodySpeed);
    prev = now;
    prevBody = body;
  }
  ratios.sort((a, b) => a - b);
  player.disposeVisual();
  return { slip: ratios[Math.floor(ratios.length / 2)]!, minY, down: downFrames / 360 };
}

describe('stylized student', () => {
  it('is the default avatar: navy hoodie, chest print, backpack behind, face forward', () => {
    const player = new Player(new THREE.Vector3());
    expect(player.getAvatarKind()).toBe('stylized');
    expect(player.rig.materials.hoodie.color.getHex()).toBe(
      new THREE.Color(HOODIE_NAVY).getHex(),
    );
    player.object.updateMatrixWorld(true);
    const at = (name: string) =>
      player.rig.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
    // Player yaw 0 faces −Z: the nose leads, the backpack trails.
    expect(at('Nose').z).toBeLessThan(at('Backpack').z);
    expect(player.rig.root.getObjectByName('ChestPrint')).toBeTruthy();
    player.disposeVisual();
  });

  it('stands at the player height with soles on the ground', () => {
    const rig = createStylizedStudentRig(1.72);
    rig.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rig.root, true);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeGreaterThan(1.68);
    expect(box.max.y).toBeLessThan(1.78);
    rig.materials.dispose();
  });

  it('keeps the planted foot from skating when walking and sprinting', () => {
    for (const sprint of [false, true]) {
      const { slip, minY, down } = stanceSlip('stylized', sprint);
      expect(slip).toBeLessThan(0.05);
      // Walking always has a foot down; running has short flight phases.
      expect(down).toBeGreaterThan(sprint ? 0.45 : 0.98);
      // Planted sole stays at the ground (within 3 cm, no sinking).
      expect(Math.abs(minY)).toBeLessThan(0.03);
    }
  });

  it('can switch to the classic rig and back', () => {
    const player = new Player(new THREE.Vector3());
    player.setProceduralRig('classic');
    expect(player.getAvatarKind()).toBe('classic');
    expect(player.rig.root.getObjectByName('ChestPrint')).toBeUndefined();
    player.setProceduralRig('stylized');
    expect(player.getAvatarKind()).toBe('stylized');
    player.disposeVisual();
  });
});
