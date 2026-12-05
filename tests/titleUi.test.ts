import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FADE_SECONDS, FLYOVER_SHOTS, SHOT_SECONDS, flyoverFrame } from '../src/game/TitleFlyover';
import { DEFAULT_LOOK, LOOK_OPTIONS, applyLook, loadLook, normalizeLook, saveLook } from '../src/game/character/appearance';
import { createStylizedStudentRig } from '../src/game/character/StylizedStudent';
import { TIME_CHOICES } from '../src/ui/HUD';

const flat = () => 300;

describe('title flyover', () => {
  it('visits every landmark in turn, above the ground, looking at it', () => {
    const camera = new THREE.PerspectiveCamera();
    const seen = new Set<string>();
    for (let i = 0; i < FLYOVER_SHOTS.length; i++) {
      const f = flyoverFrame(i * SHOT_SECONDS + SHOT_SECONDS / 2, camera, flat);
      seen.add(f.shot.name);
      expect(f.fade).toBe(0);
      expect(camera.position.y).toBeGreaterThan(300 + 5);
      const toTarget = new THREE.Vector3(f.shot.x, 300 + f.shot.lookY, f.shot.z).sub(camera.position).normalize();
      const forward = camera.getWorldDirection(new THREE.Vector3());
      expect(forward.dot(toTarget)).toBeGreaterThan(0.999);
    }
    expect(seen.size).toBe(FLYOVER_SHOTS.length);
    for (const name of ['Old Main', 'Beaver Stadium', 'Westgate Building', 'Eisenhower Auditorium', 'Hetzel Union Building']) {
      expect(seen.has(name)).toBe(true);
    }
  });

  it('fades to dark between shots but not at the very start, and loops', () => {
    const camera = new THREE.PerspectiveCamera();
    expect(flyoverFrame(0, camera, flat).fade).toBe(0);
    expect(flyoverFrame(SHOT_SECONDS - 0.01, camera, flat).fade).toBeGreaterThan(0.95);
    expect(flyoverFrame(SHOT_SECONDS + FADE_SECONDS * 0.5, camera, flat).fade).toBeCloseTo(0.5, 1);
    const loop = flyoverFrame(FLYOVER_SHOTS.length * SHOT_SECONDS + 3, camera, flat);
    expect(loop.index).toBe(0);
  });
});

describe('student look', () => {
  it('normalizes bad saved values and round-trips through storage', () => {
    expect(normalizeLook({ skin: 99, hair: -1, hoodie: '2', pants: 1.5 })).toEqual({ ...DEFAULT_LOOK, hoodie: 2 });
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadLook(storage)).toEqual(DEFAULT_LOOK);
    saveLook({ skin: 4, hair: 2, hoodie: 1, pants: 3, shoes: 2 }, storage);
    expect(loadLook(storage)).toEqual({ skin: 4, hair: 2, hoodie: 1, pants: 3, shoes: 2 });
    store.set('penn-state-simulator-look-v1', '{not json');
    expect(loadLook(storage)).toEqual(DEFAULT_LOOK);
  });

  it('recolours the stylized student', () => {
    const rig = createStylizedStudentRig();
    applyLook(rig, { skin: 5, hair: 4, hoodie: 3, pants: 2, shoes: 1 });
    expect(rig.materials.skin.color.getHex()).toBe(new THREE.Color(LOOK_OPTIONS.skin[5]!.color).getHex());
    expect(rig.materials.hoodie.color.getHex()).toBe(new THREE.Color(LOOK_OPTIONS.hoodie[3]!.color).getHex());
    expect(rig.materials.pants.color.getHex()).toBe(new THREE.Color(LOOK_OPTIONS.pants[2]!.color).getHex());
    rig.materials.dispose();
  });
});

describe('settings time choices', () => {
  it('match the hours the time-of-day table is tuned for', () => {
    expect(TIME_CHOICES.map((t) => t.hour)).toEqual([9, 13, 16.5, 17.8, 18.6, 19.3, 22]);
  });
});
