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
  PATH_COVERAGE_EXPAND,
  PATH_SURFACE_LIFT,
  solidsFromBuildings,
} from '../src/world/campus/SurfaceGenerator';
import {
  createDrapedSurfaceGeometry,
  expandPolygon,
  expandRing,
} from '../src/world/campus/ringGeometry';
import {
  OLD_MAIN_APPROACH_BOUNDS,
  polishOldMainApproachSurfaces,
} from '../src/world/campus/oldMainApproachPolish';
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
    const expectedPathLift = sampler.sample(sampleX, sampleZ) + PATH_SURFACE_LIFT;
    expect(pathY).toBeCloseTo(expectedPathLift, 3);
    // Keep lift low so feet (terrain-grounded) stay flush with pavement.
    expect(pathY - sampler.sample(sampleX, sampleZ)).toBeGreaterThan(0.03);
    expect(pathY - sampler.sample(sampleX, sampleZ)).toBeLessThanOrEqual(0.08);

    // Terrain and grass overlays share one lawn albedo (no hard color seam).
    expect((materials.ground.color.getHex())).toBe(materials.grass.color.getHex());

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

describe('path coverage expand', () => {
  it('grows a simple square ring outward so sidewalk wedges can close', () => {
    const square = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ];
    const grown = expandRing(square, 0.4);
    expect(grown).toHaveLength(4);
    // Area must increase.
    const area = (ring: number[][]) => {
      let a = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]!;
        const q = ring[(i + 1) % ring.length]!;
        a += p[0]! * q[1]! - q[0]! * p[1]!;
      }
      return Math.abs(a) * 0.5;
    };
    expect(area(grown)).toBeGreaterThan(area(square));
  });
});

/** Highest Y of any triangle covering (x,z) on a draped mesh (XZ barycentric). */
function meshHeightAt(
  mesh: THREE.Mesh,
  x: number,
  z: number,
): number | null {
  const pos = mesh.geometry.getAttribute('position');
  const idx = mesh.geometry.index;
  let best: number | null = null;
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = pos.getX(i0);
    const z0 = pos.getZ(i0);
    const y0 = pos.getY(i0);
    const x1 = pos.getX(i1);
    const z1 = pos.getZ(i1);
    const y1 = pos.getY(i1);
    const x2 = pos.getX(i2);
    const z2 = pos.getZ(i2);
    const y2 = pos.getY(i2);
    const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
    if (Math.abs(denom) < 1e-12) continue;
    const a = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / denom;
    const b = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / denom;
    const c = 1 - a - b;
    if (a < -1e-4 || b < -1e-4 || c < -1e-4) continue;
    const y = a * y0 + b * y1 + c * y2;
    if (best === null || y > best) best = y;
  }
  return best;
}

describe('Old Main lawn sidewalk ribbon (diff.png)', () => {
  it('oblique player-camera rays: terrain chunks vs merged Paths near (14,55)', () => {
    // Final build meshes (not sampler Y alone). Camera matches
    // setGameplayView({ x:14, z:55, yaw:0, pitch:0.1 }) third-person framing.
    const materials = createCampusMaterials();
    const solids = solidsFromBuildings(world);
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    const terrain = createTerrainMesh(sampler, materials.ground);
    const paths = surfaces.group.getObjectByName('Paths') as THREE.Mesh | undefined;
    expect(paths).toBeTruthy();
    expect(world.paths.find((p) => p.id === 'w37861543')).toBeTruthy();

    const terrainMeshes: THREE.Mesh[] = [];
    terrain.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) terrainMeshes.push(obj);
    });
    expect(terrainMeshes.length).toBeGreaterThan(0);

    const playerX = 14;
    const playerZ = 55;
    const playerY = sampler.sample(playerX, playerZ);
    const yaw = 0;
    const pitch = 0.1;
    const distance = 10;
    const lookAtHeight = 1.95;
    const lookAt = new THREE.Vector3(playerX, playerY + lookAtHeight, playerZ);
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    const offset = new THREE.Vector3(
      sinYaw * cosPitch,
      -sinPitch,
      cosYaw * cosPitch,
    ).normalize();
    const camPos = lookAt.clone().addScaledVector(offset, distance);
    camPos.y = Math.max(camPos.y, playerY + 1.05);

    const camera = new THREE.PerspectiveCamera(63, 16 / 9, 0.1, 500);
    camera.position.copy(camPos);
    camera.lookAt(lookAt);
    camera.updateMatrixWorld(true);
    terrain.group.updateMatrixWorld(true);
    surfaces.group.updateMatrixWorld(true);

    const targets: THREE.Object3D[] = [...terrainMeshes, paths!];
    const raycaster = new THREE.Raycaster();

    type HitRow = {
      aimX: number;
      aimZ: number;
      first: string | null;
      firstDist: number | null;
      pathDist: number | null;
      terrainOccludesPath: boolean;
    };
    const rows: HitRow[] = [];

    const castToward = (aimX: number, aimY: number, aimZ: number): HitRow => {
      const dir = new THREE.Vector3(aimX, aimY, aimZ).sub(camPos).normalize();
      raycaster.set(camPos, dir);
      const hits = raycaster.intersectObjects(targets, false);
      let pathDist: number | null = null;
      let first: string | null = null;
      let firstDist: number | null = null;
      for (const h of hits) {
        const name = h.object.name.startsWith('TerrainChunk_')
          ? 'terrain'
          : h.object.name === 'Paths'
            ? 'path'
            : h.object.name || 'other';
        if (first === null) {
          first = name;
          firstDist = h.distance;
        }
        if (name === 'path' && pathDist === null) pathDist = h.distance;
      }
      const terrainOccludesPath =
        first === 'terrain' && pathDist !== null && firstDist !== null && pathDist > firstDist + 0.001;
      return { aimX, aimZ, first, firstDist, pathDist, terrainOccludesPath };
    };

    // Aim at east-ribbon corridor in front of the player (visible strip in screenshot).
    // Preserve lawn between footways: do not require pavement at (14,55) itself.
    for (let z = 48; z <= 58; z += 0.5) {
      for (let x = 14.5; x <= 19.5; x += 0.5) {
        const terr = sampler.sample(x, z);
        rows.push(castToward(x, terr + PATH_SURFACE_LIFT, z));
      }
    }

    // Also NDC samples on the right half of the player-height frame (oblique view rays).
    const ndc = new THREE.Vector2();
    for (let nx = 0.15; nx <= 0.95; nx += 0.2) {
      for (let ny = -0.6; ny <= 0.2; ny += 0.2) {
        ndc.set(nx, ny);
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(targets, false);
        let pathDist: number | null = null;
        let first: string | null = null;
        let firstDist: number | null = null;
        for (const h of hits) {
          const name = h.object.name.startsWith('TerrainChunk_')
            ? 'terrain'
            : h.object.name === 'Paths'
              ? 'path'
              : h.object.name || 'other';
          if (first === null) {
            first = name;
            firstDist = h.distance;
          }
          if (name === 'path' && pathDist === null) pathDist = h.distance;
        }
        const aim = raycaster.ray.origin
          .clone()
          .addScaledVector(raycaster.ray.direction, firstDist ?? 20);
        rows.push({
          aimX: +aim.x.toFixed(2),
          aimZ: +aim.z.toFixed(2),
          first,
          firstDist,
          pathDist,
          terrainOccludesPath:
            first === 'terrain' &&
            pathDist !== null &&
            firstDist !== null &&
            pathDist > firstDist + 0.001,
        });
      }
    }

    const occlusions = rows.filter((r) => r.terrainOccludesPath);
    const pathFirst = rows.filter((r) => r.first === 'path').length;
    const terrainFirst = rows.filter((r) => r.first === 'terrain').length;
    const summary = {
      player: { x: playerX, z: playerZ, y: playerY },
      camera: { x: camPos.x, y: camPos.y, z: camPos.z },
      rays: rows.length,
      pathFirst,
      terrainFirst,
      terrainOccludesPath: occlusions.length,
      firstOcclusions: occlusions.slice(0, 12),
    };
    // eslint-disable-next-line no-console
    console.log(
      '[sidewalk-oblique-rays]',
      JSON.stringify(
        summary,
        (_k, v) => (typeof v === 'number' ? Number(Number(v).toFixed(4)) : v),
        2,
      ),
    );

    // Only fail when a ray hits terrain first and still intersects pavement behind it.
    expect(
      occlusions.length,
      `terrain occludes pavement on ${occlusions.length} oblique rays`,
    ).toBe(0);

    surfaces.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    terrain.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    materials.dispose();
    // Brute-force raycasts against the merged campus Paths mesh (now conformed
    // to the terrain grid, ~1M tris) — slower than the 5 s default.
  }, 60_000);

  it('samples pavement vs terrain vs grass across the strip near (14,55)', () => {
    // Local geometry repro for setGameplayView({ x:14, z:55, yaw:0, pitch:0.1 }).
    // No browser — compare generated triangles (including face midpoints).
    const east = world.paths.find((p) => p.id === 'w37861543');
    expect(east).toBeTruthy();

    const draped = expandPolygon(east!.polygon, PATH_COVERAGE_EXPAND);
    const pathGeo = createDrapedSurfaceGeometry(
      draped,
      sampler,
      PATH_SURFACE_LIFT,
      1.0,
      { conformToTerrain: true },
    );
    expect(pathGeo).toBeTruthy();
    const pathMesh = new THREE.Mesh(pathGeo!);

    const materials = createCampusMaterials();
    const solids = solidsFromBuildings(world);
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    const grass = surfaces.group.getObjectByName('GrassAreas') as THREE.Mesh;
    expect(grass).toBeTruthy();

    type Row = {
      x: number;
      z: number;
      terr: number;
      pathH: number | null;
      grassH: number | null;
      top: 'path' | 'grass' | 'terrain' | 'none';
    };
    const rows: Row[] = [];

    const classify = (x: number, z: number): Row => {
      const terr = sampler.sample(x, z);
      const pathH = meshHeightAt(pathMesh, x, z);
      const grassH = meshHeightAt(grass, x, z);
      let top: Row['top'] = 'none';
      const candidates: Array<{ name: Row['top']; y: number }> = [
        { name: 'terrain', y: terr },
      ];
      if (pathH !== null) candidates.push({ name: 'path', y: pathH });
      if (grassH !== null) candidates.push({ name: 'grass', y: grassH });
      candidates.sort((a, b) => b.y - a.y);
      top = candidates[0]!.name;
      return { x, z, terr, pathH, grassH, top };
    };

    // Dense grid across the visible east-ribbon strip (camera looks north from ~14,55).
    for (let z = 48; z <= 62; z += 0.5) {
      for (let x = 12; x <= 20; x += 0.5) {
        rows.push(classify(x, z));
      }
    }

    // Also sample every path-triangle centroid + edge midpoints (between vertices).
    const pos = pathGeo!.getAttribute('position');
    const triCount = pos.count / 3;
    for (let t = 0; t < triCount; t++) {
      const i = t * 3;
      const x0 = pos.getX(i);
      const z0 = pos.getZ(i);
      const x1 = pos.getX(i + 1);
      const z1 = pos.getZ(i + 1);
      const x2 = pos.getX(i + 2);
      const z2 = pos.getZ(i + 2);
      const cx = (x0 + x1 + x2) / 3;
      const cz = (z0 + z1 + z2) / 3;
      if (cx < 12 || cx > 20 || cz < 48 || cz > 62) continue;
      rows.push(classify(cx, cz));
      rows.push(classify((x0 + x1) * 0.5, (z0 + z1) * 0.5));
      rows.push(classify((x1 + x2) * 0.5, (z1 + z2) * 0.5));
      rows.push(classify((x2 + x0) * 0.5, (z2 + z0) * 0.5));
    }

    const onPath = rows.filter((r) => r.pathH !== null);
    const missingNearCamera = rows.filter(
      (r) =>
        r.pathH === null &&
        r.x >= 13 &&
        r.x <= 18 &&
        r.z >= 52 &&
        r.z <= 58,
    );
    const terrainAbovePath = onPath.filter(
      (r) => r.pathH !== null && r.terr > r.pathH - 0.005,
    );
    const grassAbovePath = onPath.filter(
      (r) =>
        r.pathH !== null &&
        r.grassH !== null &&
        r.grassH >= r.pathH - 0.002,
    );

    const summary = {
      pathId: 'w37861543',
      camera: { x: 14, z: 55 },
      gridAndFaceSamples: rows.length,
      pavementPresentSamples: onPath.length,
      missingPavementNearCamera: missingNearCamera.length,
      terrainAbovePath: terrainAbovePath.length,
      grassAbovePath: grassAbovePath.length,
      sampleNearCamera: rows.filter(
        (r) => Math.hypot(r.x - 14, r.z - 55) < 1.5,
      ),
      firstTerrainWins: terrainAbovePath.slice(0, 8),
      firstGrassWins: grassAbovePath.slice(0, 8),
      firstMissing: missingNearCamera.slice(0, 8),
    };

    // Always print so a non-reproducing run still documents samples.
    // eslint-disable-next-line no-console
    console.log(
      '[sidewalk-strip]',
      JSON.stringify(
        summary,
        (_k, v) => (typeof v === 'number' ? Number(v.toFixed?.(4) ?? v) : v),
        2,
      ),
    );

    // Reproduce-or-report: only assert a defect the samples actually show.
    // If pavement is present and neither terrain nor grass wins on faces, the
    // baked geometry does not reproduce a green strip — leave render code alone.
    const reproduced =
      terrainAbovePath.length > 0 || grassAbovePath.length > 0;
    if (reproduced) {
      expect(
        terrainAbovePath.length + grassAbovePath.length,
        `green strip cause: terrainWins=${terrainAbovePath.length} grassWins=${grassAbovePath.length}`,
      ).toBe(0);
    } else {
      // Geometry does not reproduce the strip; keep this as a coverage smoke check.
      expect(onPath.length).toBeGreaterThan(20);
      expect(summary.sampleNearCamera.some((r) => r.pathH === null)).toBe(true);
    }

    pathGeo!.dispose();
    surfaces.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    materials.dispose();
  });
});

describe('Old Main approach polish', () => {
  it('adds subtle grass vertex colors only inside the approach bbox', () => {
    const materials = createCampusMaterials();
    const solids = solidsFromBuildings(world);
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    const terrain = createTerrainMesh(sampler, materials.ground);
    const root = new THREE.Group();
    root.add(surfaces.group);
    root.add(terrain.group);
    polishOldMainApproachSurfaces(root);

    const grass = surfaces.group.getObjectByName('GrassAreas') as THREE.Mesh;
    expect(grass).toBeTruthy();
    expect((grass.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);

    let terrainTinted = 0;
    terrain.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.name.startsWith('TerrainChunk_')) return;
      const colors = obj.geometry.getAttribute('color');
      if (!colors) return;
      expect((obj.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
      terrainTinted += 1;
    });
    expect(terrainTinted).toBeGreaterThan(0);

    const colors = grass.geometry.getAttribute('color');
    const pos = grass.geometry.getAttribute('position');
    expect(colors).toBeTruthy();
    let inside = 0;
    let outside = 0;
    let varied = false;
    const firstInside: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const inBox =
        x >= OLD_MAIN_APPROACH_BOUNDS.minX &&
        x <= OLD_MAIN_APPROACH_BOUNDS.maxX &&
        z >= OLD_MAIN_APPROACH_BOUNDS.minZ &&
        z <= OLD_MAIN_APPROACH_BOUNDS.maxZ;
      if (inBox) {
        inside += 1;
        if (firstInside.length === 0) {
          firstInside.push(colors.getX(i), colors.getY(i), colors.getZ(i));
        } else if (
          Math.abs(colors.getX(i) - firstInside[0]!) > 0.002 ||
          Math.abs(colors.getY(i) - firstInside[1]!) > 0.002
        ) {
          varied = true;
        }
      } else {
        outside += 1;
      }
    }
    expect(inside).toBeGreaterThan(10);
    expect(outside).toBeGreaterThan(10);
    expect(varied).toBe(true);
    root.traverse((obj) => {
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
