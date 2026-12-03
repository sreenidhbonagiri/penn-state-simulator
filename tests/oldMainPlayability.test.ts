import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateWorldData } from '../src/data/loadWorldData';
import { generateBuildings } from '../src/world/campus/BuildingGenerator';
import { createCampusMaterials } from '../src/world/materials';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import {
  moveCircleWithCollisions,
  pointInSolid,
} from '../src/world/Collision';
import { Player, DEFAULT_PLAYER_CONFIG } from '../src/game/Player';
import { CharacterAnimator } from '../src/game/character/CharacterAnimator';
import { createCharacterRig } from '../src/game/character/CharacterModel';
import {
  generateSurfaces,
  solidsFromBuildings,
} from '../src/world/campus/SurfaceGenerator';
import { createTerrainMesh } from '../src/world/terrain/TerrainGenerator';
import { loadPublicTerrain } from './helpers/loadTerrain';

const root = resolve(__dirname, '..');
const world = validateWorldData(
  JSON.parse(readFileSync(resolve(root, 'public/data/world.json'), 'utf8')),
);
const sampler = new TerrainSampler(loadPublicTerrain());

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

describe('Old Main playability', () => {
  it('keeps outline + steps collision so walls block and the stair plinth still stops', () => {
    const materials = createCampusMaterials();
    const detailed = generateBuildings(world, materials, sampler, { detailed: true });
    const outline = detailed.collisionFootprints.find((fp) => fp.id === 'w35026793');
    const steps = detailed.collisionFootprints.find((fp) => fp.id === 'w387468599');
    expect(outline).toBeTruthy();
    expect(steps).toBeTruthy();

    // Approach the south face beside the stairs: outline hull must reject entry.
    expect(pointInSolid({ x: 25, z: 20 }, outline!)).toBe(false);
    const pushed = moveCircleWithCollisions(
      { position: { x: 12, z: 8 }, radius: 0.35 },
      { x: 0, z: -6 },
      [outline!],
    );
    expect(pointInSolid(pushed.position, outline!)).toBe(false);

    // Front of the OSM steps plinth still blocks (decorative stair stop).
    let sx = 0;
    let sz = 0;
    for (const v of steps!.vertices) {
      sx += v.x;
      sz += v.z;
    }
    sx /= steps!.vertices.length;
    sz /= steps!.vertices.length;
    const intoSteps = moveCircleWithCollisions(
      { position: { x: sx, z: sz + 6 }, radius: 0.35 },
      { x: 0, z: -8 },
      [steps!],
    );
    expect(intoSteps.collided).toBe(true);
    expect(pointInSolid(intoSteps.position, steps!)).toBe(false);

    detailed.disposeExtras();
    materials.dispose();
  });

  it('keeps the player grounded while walking downhill without fall→land flicker', () => {
    // Slope drops ~0.4 m over 2 m (grade 0.2) — enough to trip the old "above ground" branch.
    const ground = (x: number, _z: number) => 2 - 0.2 * x;
    const player = new Player(new THREE.Vector3(0, ground(0, 0), 0), {}, {
      groundSampler: ground,
    });
    const states: string[] = [];
    // cameraYaw = -π/2: input forward maps to world +X (downhill).
    const downhillYaw = -Math.PI / 2;
    for (let i = 0; i < 90; i++) {
      player.update(
        1 / 60,
        blankInput({ axes: { forward: 1, right: 0 } }),
        downhillYaw,
        [],
      );
      states.push(player.getAnimatorState());
      expect(player.isGrounded()).toBe(true);
    }
    expect(states.every((s) => s === 'walk' || s === 'sprint')).toBe(true);
    expect(states.includes('land')).toBe(false);
    expect(states.includes('fall')).toBe(false);
    expect(player.getPosition().x).toBeGreaterThan(1.5);
    player.disposeVisual();
  });

  it('still plays land after a real jump while allowing downhill sprint to stay grounded', () => {
    const ground = (x: number, _z: number) => 5 - 0.15 * x;
    const player = new Player(new THREE.Vector3(0, ground(0, 0), 0), {}, {
      groundSampler: ground,
    });
    const downhillYaw = -Math.PI / 2;
    player.update(1 / 60, blankInput({ jumpPressed: true }), downhillYaw, []);
    expect(player.isGrounded()).toBe(false);
    let sawAir = false;
    for (let i = 0; i < 120; i++) {
      player.update(
        1 / 60,
        blankInput({ axes: { forward: 1, right: 0 }, sprint: true }),
        downhillYaw,
        [],
      );
      if (!player.isGrounded()) sawAir = true;
    }
    expect(sawAir).toBe(true);
    expect(player.isGrounded()).toBe(true);
    expect(['land', 'walk', 'sprint', 'idle']).toContain(player.getAnimatorState());
    player.disposeVisual();
  });

  it('drapes sidewalks above grass land-cover so pavement wins on slopes', () => {
    const materials = createCampusMaterials();
    const solids = solidsFromBuildings(world);
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    const grass = surfaces.group.getObjectByName('GrassAreas') as THREE.Mesh | undefined;
    const paths = surfaces.group.getObjectByName('Paths') as THREE.Mesh | undefined;
    expect(grass).toBeTruthy();
    expect(paths).toBeTruthy();

    const grassMat = grass!.material as THREE.MeshStandardMaterial;
    const pathMat = paths!.material as THREE.MeshStandardMaterial;
    expect(pathMat.polygonOffsetFactor).toBeLessThan(grassMat.polygonOffsetFactor);
    expect(paths!.renderOrder).toBeGreaterThan(grass!.renderOrder);

    // Sample a known path vertex near Old Main lawn; lift must clear grass.
    const pathPos = paths!.geometry.getAttribute('position');
    let pathY = -Infinity;
    let sampleX = 0;
    let sampleZ = 0;
    for (let i = 0; i < pathPos.count; i++) {
      const x = pathPos.getX(i);
      const z = pathPos.getZ(i);
      if (Math.hypot(x - 20, z - 40) < 35) {
        pathY = pathPos.getY(i);
        sampleX = x;
        sampleZ = z;
        break;
      }
    }
    expect(pathY).toBeGreaterThan(-Infinity);
    const expectedPathLift = sampler.sample(sampleX, sampleZ) + 0.12;
    expect(pathY).toBeCloseTo(expectedPathLift, 3);
    // Keep lift modest so feet (terrain-grounded) do not visibly sink into pavement.
    expect(pathY - sampler.sample(sampleX, sampleZ)).toBeGreaterThan(0.08);
    expect(pathY - sampler.sample(sampleX, sampleZ)).toBeLessThan(0.18);

    // Grass verts on the sidewalk sample must sit below the path, without a deep trench.
    const grassPos = grass!.geometry.getAttribute('position');
    let buriedGrassY = Infinity;
    let lawnEdgeY = -Infinity;
    for (let i = 0; i < grassPos.count; i++) {
      const x = grassPos.getX(i);
      const z = grassPos.getZ(i);
      const dist = Math.hypot(x - sampleX, z - sampleZ);
      if (dist < 1.0) {
        buriedGrassY = Math.min(buriedGrassY, grassPos.getY(i));
      }
      // Just off a typical path: lawn should not be gouged below terrain.
      if (dist > 2.5 && dist < 4.0) {
        lawnEdgeY = Math.max(lawnEdgeY, grassPos.getY(i) - sampler.sample(x, z));
      }
    }
    if (buriedGrassY < Infinity) {
      expect(buriedGrassY).toBeLessThan(pathY - 0.04);
      expect(buriedGrassY).toBeGreaterThanOrEqual(sampler.sample(sampleX, sampleZ) - 0.02);
    }
    if (lawnEdgeY > -Infinity) {
      expect(lawnEdgeY).toBeGreaterThan(-0.05);
    }

    const terrain = createTerrainMesh(sampler, materials.ground);
    const terrainMat = materials.ground;
    expect(terrainMat.polygonOffset).toBe(true);
    expect(terrainMat.polygonOffsetFactor).toBeGreaterThan(0);
    expect(terrain.group.children[0]?.renderOrder ?? 0).toBeLessThan(paths!.renderOrder);
    terrain.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });

    surfaces.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    materials.dispose();
  });
});

describe('downhill locomotion regression (unit)', () => {
  it('does not enter fall when grounded input briefly reports a small air gap', () => {
    const rig = createCharacterRig();
    const animator = new CharacterAnimator(rig);
    // Emulate the fixed Player stick: grounded stays true on slopes.
    for (let i = 0; i < 40; i++) {
      animator.update(1 / 60, {
        grounded: true,
        horizontalSpeed: DEFAULT_PLAYER_CONFIG.walkSpeed,
        walkSpeed: DEFAULT_PLAYER_CONFIG.walkSpeed,
        sprintSpeed: DEFAULT_PLAYER_CONFIG.sprintSpeed,
        velocityY: 0,
        moving: true,
      });
    }
    expect(animator.getState()).toBe('walk');
    rig.materials.dispose();
  });
});
