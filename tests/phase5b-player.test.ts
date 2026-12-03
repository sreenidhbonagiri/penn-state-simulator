import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Player, DEFAULT_PLAYER_CONFIG } from '../src/game/Player';
import {
  CharacterAnimator,
  resolveState,
} from '../src/game/character/CharacterAnimator';
import { createCharacterRig } from '../src/game/character/CharacterModel';
import {
  DEFAULT_CAMERA_CONFIG,
  ThirdPersonCamera,
} from '../src/game/ThirdPersonCamera';
import { findSafeSpawn } from '../src/world/CampusWorld';
import { validateWorldData } from '../src/data/loadWorldData';
import {
  DEFAULT_SETTINGS,
  LEGACY_DEFAULT_CAMERA_DISTANCE,
  loadSettings,
  type GameSettings,
} from '../src/ui/Settings';
import {
  mapLandmarkLabel,
  mapPlayerArrowRotation,
  projectWorldToMapCanvas,
} from '../src/ui/CampusMap';
import { compassRotationDegrees } from '../src/ui/HUD';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeTerrainHeights,
  validateTerrainMeta,
} from '../src/world/terrain/TerrainData';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';

const root = resolve(__dirname, '..');
const worldJson = JSON.parse(
  readFileSync(resolve(root, 'public/data/world.json'), 'utf8'),
);
const terrainMeta = validateTerrainMeta(
  JSON.parse(readFileSync(resolve(root, 'public/data/terrain.json'), 'utf8')),
);
const terrainBin = readFileSync(resolve(root, 'public/data/terrain.bin')).buffer;

function blankInput(partial: Partial<Parameters<Player['update']>[1]> = {}) {
  return {
    axes: { forward: 0, right: 0 },
    sprint: false,
    jumpPressed: false,
    escapePressed: false,
    mouseDeltaX: 0,
    mouseDeltaY: 0,
    wheelDelta: 0,
    pointerLocked: true,
    ...partial,
  };
}

describe('character animation states', () => {
  it('transitions idle → walk → sprint → jump → fall → land', () => {
    let state = resolveState('idle', {
      grounded: true,
      horizontalSpeed: 0,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: false,
    }, 0);
    expect(state).toBe('idle');

    state = resolveState(state, {
      grounded: true,
      horizontalSpeed: 1.5,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: true,
    }, 0);
    expect(state).toBe('walk');

    state = resolveState(state, {
      grounded: true,
      horizontalSpeed: 4.2,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: true,
    }, 0);
    expect(state).toBe('sprint');

    state = resolveState(state, {
      grounded: false,
      horizontalSpeed: 2,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 3,
      moving: true,
    }, 0);
    expect(state).toBe('jump');

    state = resolveState(state, {
      grounded: false,
      horizontalSpeed: 2,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: -1,
      moving: true,
    }, 0);
    expect(state).toBe('fall');

    state = resolveState(state, {
      grounded: true,
      horizontalSpeed: 0.5,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: false,
    }, 0);
    expect(state).toBe('land');
  });

  it('advances gait phase by distance so faster travel covers more cycles', () => {
    const rig = createCharacterRig();
    const slow = new CharacterAnimator(rig);
    const fast = new CharacterAnimator(rig);
    const base = {
      grounded: true,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: true,
    };
    for (let i = 0; i < 30; i++) {
      slow.update(1 / 60, { ...base, horizontalSpeed: 1.6 });
      fast.update(1 / 60, { ...base, horizontalSpeed: 4.5 });
    }
    expect(Math.abs(fast.getPhase())).toBeGreaterThan(Math.abs(slow.getPhase()));
    expect(fast.getState()).toBe('sprint');
    expect(slow.getState()).toBe('walk');
    rig.materials.dispose();
  });

  it('keeps the same phase advance per metre across different frame times', () => {
    const rig = createCharacterRig();
    const a = new CharacterAnimator(rig);
    const b = new CharacterAnimator(rig);
    const input = {
      grounded: true,
      horizontalSpeed: 1.6,
      walkSpeed: 1.6,
      sprintSpeed: 4.5,
      velocityY: 0,
      moving: true,
    };
    // Same distance: 1.6 m/s × 0.5 s
    for (let i = 0; i < 30; i++) a.update(1 / 60, input);
    for (let i = 0; i < 10; i++) b.update(1 / 20, input);
    expect(Math.abs(a.getPhase() - b.getPhase())).toBeLessThan(1e-6);
    rig.materials.dispose();
  });
});

describe('camera limits and modes', () => {
  it('clamps distance and switches first/third person', () => {
    const cam = new ThirdPersonCamera(16 / 9);
    cam.setDistance(100);
    expect(cam.getDistance()).toBeLessThanOrEqual(DEFAULT_CAMERA_CONFIG.maxDistance);
    cam.setDistance(0.1);
    expect(cam.getDistance()).toBeGreaterThanOrEqual(DEFAULT_CAMERA_CONFIG.minDistance);
    expect(cam.getMode()).toBe('third');
    expect(cam.toggleMode()).toBe('first');
    expect(cam.getMode()).toBe('first');
  });
});

describe('vertical look consistency (mouse down = look down)', () => {
  it('lowers pitch when the mouse moves down', () => {
    const cam = new ThirdPersonCamera(16 / 9);
    cam.setPitch(0);
    cam.applyMouseDelta(0, 40);
    expect(cam.getPitch()).toBeLessThan(0);
    cam.setPitch(0);
    cam.applyMouseDelta(0, -40);
    expect(cam.getPitch()).toBeGreaterThan(0);
  });

  it('raises the third-person camera when looking down', () => {
    const cam = new ThirdPersonCamera(16 / 9);
    const player = new Player(new THREE.Vector3(0, 0, 0));
    cam.setMode('third');
    cam.setYaw(0);
    cam.setPitch(0);
    cam.snapToPlayer(player, []);
    const levelY = cam.camera.position.y;

    cam.setPitch(-0.35);
    cam.snapToPlayer(player, []);
    expect(cam.camera.position.y).toBeGreaterThan(levelY);

    cam.setPitch(0.35);
    cam.snapToPlayer(player, []);
    expect(cam.camera.position.y).toBeLessThan(levelY);
    player.disposeVisual();
  });

  it('looks downward in first-person when pitch is negative', () => {
    const cam = new ThirdPersonCamera(16 / 9);
    const player = new Player(new THREE.Vector3(0, 0, 0));
    cam.setMode('first');
    cam.setYaw(0);
    cam.setPitch(-0.3);
    cam.snapToPlayer(player, []);
    const down = new THREE.Vector3();
    cam.camera.getWorldDirection(down);
    expect(down.y).toBeLessThan(0);

    cam.setPitch(0.3);
    cam.snapToPlayer(player, []);
    const up = new THREE.Vector3();
    cam.camera.getWorldDirection(up);
    expect(up.y).toBeGreaterThan(0);
    player.disposeVisual();
  });
});

describe('safe lawn spawn', () => {
  it('places the player outdoors facing Old Main', () => {
    const world = validateWorldData(worldJson);
    const heights = decodeTerrainHeights(terrainMeta, terrainBin);
    const terrain = new TerrainSampler({ meta: terrainMeta, heights });
    const spawn = findSafeSpawn(world, [], terrain);
    expect(spawn.position.z).toBeGreaterThan(40);
    expect(Math.abs(spawn.yaw) < 0.35).toBe(true);
    const oldMain = world.landmarks.find((l) => l.name === 'Old Main')!;
    expect(spawn.position.z).toBeGreaterThan(oldMain.z + 40);
  });
});

describe('settings persistence helpers', () => {
  it('keeps default settings shape for localStorage payloads', () => {
    const payload: GameSettings = {
      ...DEFAULT_SETTINGS,
      mouseSensitivity: 0.003,
      cameraDistance: 9,
      graphicsQuality: 'medium',
      showFps: true,
    };
    const raw = JSON.stringify(payload);
    const parsed = JSON.parse(raw) as GameSettings;
    expect(parsed.mouseSensitivity).toBeCloseTo(0.003, 5);
    expect(parsed.cameraDistance).toBe(9);
    expect(parsed.graphicsQuality).toBe('medium');
    expect(parsed.showFps).toBe(true);
  });
});

describe('settings v1 → v2 migration', () => {
  it('prefers v2, falls back to v1, migrates legacy zoom 11, keeps custom prefs', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    // Fresh install → defaults.
    expect(loadSettings(storage)).toEqual({ ...DEFAULT_SETTINGS });

    // v1 with old default zoom 11 → new default distance; other prefs retained; written to v2.
    store.set(
      'penn-state-simulator-settings-v1',
      JSON.stringify({
        mouseSensitivity: 0.0035,
        cameraDistance: LEGACY_DEFAULT_CAMERA_DISTANCE,
        graphicsQuality: 'medium',
        showFps: true,
      }),
    );
    const migrated = loadSettings(storage);
    expect(migrated.cameraDistance).toBe(DEFAULT_SETTINGS.cameraDistance);
    expect(migrated.mouseSensitivity).toBeCloseTo(0.0035, 5);
    expect(migrated.graphicsQuality).toBe('medium');
    expect(migrated.showFps).toBe(true);
    expect(store.has('penn-state-simulator-settings-v2')).toBe(true);

    // Custom zoom in range is preserved (not forced to the new default).
    store.clear();
    store.set(
      'penn-state-simulator-settings-v1',
      JSON.stringify({
        mouseSensitivity: 0.0022,
        cameraDistance: 8.5,
        graphicsQuality: 'low',
        showFps: false,
      }),
    );
    expect(loadSettings(storage).cameraDistance).toBe(8.5);

    // Existing v2 wins over stale v1.
    store.set(
      'penn-state-simulator-settings-v1',
      JSON.stringify({
        cameraDistance: LEGACY_DEFAULT_CAMERA_DISTANCE,
        graphicsQuality: 'low',
        showFps: true,
        mouseSensitivity: 0.001,
      }),
    );
    store.set(
      'penn-state-simulator-settings-v2',
      JSON.stringify({
        cameraDistance: 7,
        graphicsQuality: 'high',
        showFps: false,
        mouseSensitivity: 0.004,
      }),
    );
    const preferred = loadSettings(storage);
    expect(preferred.cameraDistance).toBe(7);
    expect(preferred.graphicsQuality).toBe('high');
    expect(preferred.showFps).toBe(false);
    expect(preferred.mouseSensitivity).toBeCloseTo(0.004, 5);

    // A v2 save with zoom 11 is intentional and must not be remapped.
    store.clear();
    store.set(
      'penn-state-simulator-settings-v2',
      JSON.stringify({
        mouseSensitivity: 0.0022,
        cameraDistance: LEGACY_DEFAULT_CAMERA_DISTANCE,
        graphicsQuality: 'high',
        showFps: false,
      }),
    );
    expect(loadSettings(storage).cameraDistance).toBe(LEGACY_DEFAULT_CAMERA_DISTANCE);
  });
});

describe('map arrow and compass vs player −Z yaw', () => {
  it('points the map arrow east when the player faces +X', () => {
    // Three.js −Z forward: facing east ⇒ yaw −π/2; canvas east is +rotate.
    const facing = { x: 1, z: 0 };
    const yaw = Math.atan2(-facing.x, -facing.z);
    expect(yaw).toBeCloseTo(-Math.PI / 2, 5);
    expect(mapPlayerArrowRotation(yaw)).toBeCloseTo(Math.PI / 2, 5);
  });

  it('places compass N to the left when facing east', () => {
    const yaw = -Math.PI / 2;
    expect(compassRotationDegrees(yaw)).toBeCloseTo(-90, 5);
  });
});

describe('campus map orientation', () => {
  it('maps increasing world −Z toward decreasing canvas Y (north up)', () => {
    const a = projectWorldToMapCanvas(0, 0, {
      bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      canvasWidth: 720,
      canvasHeight: 520,
      zoom: 1,
      panX: 0,
      panZ: 0,
    });
    const north = projectWorldToMapCanvas(0, -50, {
      bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      canvasWidth: 720,
      canvasHeight: 520,
      zoom: 1,
      panX: 0,
      panZ: 0,
    });
    const east = projectWorldToMapCanvas(50, 0, {
      bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      canvasWidth: 720,
      canvasHeight: 520,
      zoom: 1,
      panX: 0,
      panZ: 0,
    });
    expect(north.y).toBeLessThan(a.y);
    expect(east.x).toBeGreaterThan(a.x);
  });

  it('displays HUB–Robeson Center for landmark w431712457 without renaming other HUB labels', () => {
    expect(
      mapLandmarkLabel({ id: 'w431712457', name: 'Hetzel Union Building' }),
    ).toBe('HUB–Robeson Center');
    expect(
      mapLandmarkLabel({ id: 'w35837141', name: 'HUB Parking Deck' }),
    ).toBe('HUB Parking Deck');
    expect(
      mapLandmarkLabel({ id: 'w429763056', name: 'HUB Lawn Gazebo' }),
    ).toBe('HUB Lawn Gazebo');
  });

  it('displays Berkey Creamery for verified POI node n593899120', () => {
    expect(
      mapLandmarkLabel({ id: 'n593899120', name: 'Berkey Creamery' }),
    ).toBe('Berkey Creamery');
  });

  it('displays Beaver Stadium for r1637058 without renaming Bryce Jordan Center', () => {
    expect(
      mapLandmarkLabel({ id: 'r1637058', name: 'Beaver Stadium' }),
    ).toBe('Beaver Stadium');
    expect(
      mapLandmarkLabel({ id: 'w432216054', name: 'Bryce Jordan Center' }),
    ).toBe('Bryce Jordan Center');
  });
});

describe('player character visual', () => {
  it('builds a hierarchical rig and reports animator state while moving', () => {
    const player = new Player(new THREE.Vector3(0, 0, 0));
    expect(player.rig.root.children.length).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) {
      player.update(
        1 / 60,
        blankInput({ axes: { forward: 1, right: 0 }, sprint: false }),
        0,
        [],
      );
    }
    expect(['walk', 'idle', 'land']).toContain(player.getAnimatorState());
    expect(player.getHorizontalSpeed()).toBeGreaterThan(0);
    expect(player.config.height).toBe(DEFAULT_PLAYER_CONFIG.height);
    player.disposeVisual();
  });
});
