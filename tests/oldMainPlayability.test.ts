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
import { surfaceHeightAt } from '../src/world/walkDecks';
import { CharacterAnimator } from '../src/game/character/CharacterAnimator';
import { createCharacterRig } from '../src/game/character/CharacterModel';
import {
  generateSurfaces,
  LAND_COVER_LIFT,
  PATH_COVERAGE_EXPAND,
  PATH_SURFACE_LIFT,
  ROAD_SURFACE_LIFT,
  solidsFromBuildings,
} from '../src/world/campus/SurfaceGenerator';
import {
  createDrapedSurfaceGeometry,
  expandPolygon,
  expandRing,
} from '../src/world/campus/ringGeometry';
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
  it('keeps the outline solid and makes the stairs, terrace and forecourt walkable', () => {
    const materials = createCampusMaterials();
    const detailed = generateBuildings(world, materials, sampler, { detailed: true });
    const outline = detailed.collisionFootprints.find((fp) => fp.id === 'w35026793');
    expect(outline).toBeTruthy();

    // Approach the south face beside the stairs: outline hull must reject entry.
    expect(pointInSolid({ x: 25, z: 20 }, outline!)).toBe(false);
    const pushed = moveCircleWithCollisions(
      { position: { x: 12, z: 8 }, radius: 0.35, y: 1 },
      { x: 0, z: -6 },
      [outline!],
    );
    expect(pointInSolid(pushed.position, outline!)).toBe(false);

    // Walk like the player: feet follow the walk surface, collision sees them.
    const decks = detailed.walkDecks;
    const solids = detailed.collisionFootprints;
    const walk = (x: number, z: number, dx: number, dz: number, metres: number) => {
      const len = Math.hypot(dx, dz);
      let pos = { x, z };
      let y = sampler.sample(x, z);
      for (let i = 0; i < metres / 0.25; i++) {
        const moved = moveCircleWithCollisions(
          { position: pos, radius: 0.35, y },
          { x: (dx / len) * 0.25, z: (dz / len) * 0.25 },
          solids,
        );
        pos = moved.position;
        y = surfaceHeightAt(decks, pos.x, pos.z, y, sampler.sample(pos.x, pos.z));
      }
      return { ...pos, y };
    };
    const terraceY = 2.5;
    // South lawn walks → forecourt steps → central flight → terrace.
    const south = walk(7.2, 52, 0, -1, 10);
    expect(south.y).toBeGreaterThan(sampler.sample(7.2, 52) + 0.5);
    const up = walk(16.9, 23.7, -0.672, -0.74, 9);
    expect(up.y).toBeGreaterThan(terraceY);
    // West footway (the live-playtest dead end) → new flight → terrace walk.
    const west = walk(-14.5, 36, 0.69, -0.72, 10);
    expect(west.y).toBeGreaterThan(terraceY);
    // A body on the lawn still cannot walk into the wing behind the terrace.
    const wing = walk(-1.9, 32.6, -0.672, -0.74, 12);
    expect(pointInSolid(wing, outline!)).toBe(false);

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

  it('stacks ground layers exactly: terrain < land cover < paths < roads', () => {
    const materials = createCampusMaterials();
    const solids = solidsFromBuildings(world);
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    const paths = surfaces.group.getObjectByName('Paths') as THREE.Mesh | undefined;
    expect(paths).toBeTruthy();
    // Mapped lawn is the terrain lawn: no coplanar overlay to z-fight or shade apart.
    expect(surfaces.group.getObjectByName('GrassAreas')).toBeUndefined();
    expect(surfaces.counts.grass).toBeGreaterThan(0);
    expect(materials.ground.color.getHex()).toBe(materials.grass.color.getHex());
    expect(materials.ground.userData.surfaceKind).toBe('lawn');
    expect(LAND_COVER_LIFT).toBeGreaterThan(0);
    expect(LAND_COVER_LIFT + 0.005).toBeLessThan(PATH_SURFACE_LIFT);
    expect(PATH_SURFACE_LIFT).toBeLessThan(ROAD_SURFACE_LIFT);

    const garden = surfaces.group.getObjectByName('GardenAreas') as THREE.Mesh | undefined;
    expect(garden).toBeTruthy();
    expect(paths!.renderOrder).toBeGreaterThan(garden!.renderOrder);

    // A known path vertex near Old Main lawn sits exactly at terrain + lift.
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
    expect(pathY).toBeCloseTo(sampler.sample(sampleX, sampleZ) + PATH_SURFACE_LIFT, 3);

    // Garden beds are conformed too: every vertex at terrain + LAND_COVER_LIFT.
    const gPos = garden!.geometry.getAttribute('position');
    let worst = 0;
    for (let i = 0; i < gPos.count; i += 97) {
      const d = gPos.getY(i) - sampler.sample(gPos.getX(i), gPos.getZ(i)) - LAND_COVER_LIFT;
      worst = Math.max(worst, Math.abs(d));
    }
    expect(worst).toBeLessThan(1e-3);

    const terrain = createTerrainMesh(sampler, materials.ground);
    expect(materials.ground.polygonOffset).toBe(true);
    expect(materials.ground.polygonOffsetFactor).toBeGreaterThan(0);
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

    // Raycast only the triangles near the strip: the merged campus Paths mesh
    // is ~1M triangles, and brute-forcing it blocked the worker for 20+ s,
    // long enough for Vitest's worker RPC (onTaskUpdate) to time out.
    const region = new THREE.Box3(
      new THREE.Vector3(playerX - 30, -1e4, playerZ - 40),
      new THREE.Vector3(playerX + 30, 1e4, playerZ + 25),
    );
    const cropped = (mesh: THREE.Mesh, name: string): THREE.Mesh | null => {
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const src = geo.getAttribute('position');
      const out: number[] = [];
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      for (let i = 0; i + 2 < src.count; i += 3) {
        a.fromBufferAttribute(src, i).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(src, i + 1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(src, i + 2).applyMatrix4(mesh.matrixWorld);
        if (!region.containsPoint(a) && !region.containsPoint(b) && !region.containsPoint(c)) continue;
        out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
      if (geo !== mesh.geometry) geo.dispose();
      if (out.length === 0) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      m.name = name;
      return m;
    };
    const targets: THREE.Object3D[] = [
      ...terrainMeshes.map((m) => cropped(m, m.name)),
      cropped(paths!, 'Paths'),
    ].filter((m): m is THREE.Mesh => m !== null);
    expect(targets.some((m) => m.name === 'Paths')).toBe(true);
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

    // Only fail when a ray hits terrain first and still intersects pavement behind it.
    expect(
      occlusions.length,
      `terrain occludes pavement on ${occlusions.length} oblique rays: ${JSON.stringify(summary)}`,
    ).toBe(0);

    surfaces.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    terrain.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    materials.dispose();
    for (const t of targets) (t as THREE.Mesh).geometry.dispose();
  });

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
    // Mapped lawn is no longer drawn as an overlay (it is the terrain lawn).
    expect(surfaces.group.getObjectByName('GrassAreas')).toBeUndefined();
    const grass = null as THREE.Mesh | null;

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
      const grassH = grass ? meshHeightAt(grass, x, z) : null;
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


    // Reproduce-or-report: only assert a defect the samples actually show.
    // If pavement is present and neither terrain nor grass wins on faces, the
    // baked geometry does not reproduce a green strip — leave render code alone.
    const reproduced =
      terrainAbovePath.length > 0 || grassAbovePath.length > 0;
    if (reproduced) {
      expect(
        terrainAbovePath.length + grassAbovePath.length,
        `green strip cause: ${JSON.stringify(summary)}`,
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

describe('shared ground surfaces', () => {
  it('uses one lawn material on terrain with world-space detail and no vertex tint', () => {
    const materials = createCampusMaterials();
    const terrain = createTerrainMesh(sampler, materials.ground);
    let chunks = 0;
    terrain.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      chunks += 1;
      // Vertex colours multiplied by the lawn albedo squared it to near-black.
      expect(obj.geometry.getAttribute('color')).toBeUndefined();
      expect((obj.material as THREE.MeshStandardMaterial).vertexColors).toBe(false);
    });
    expect(chunks).toBeGreaterThan(0);
    for (const [mat, kind] of [
      [materials.ground, 'lawn'],
      [materials.grass, 'lawn'],
      [materials.garden, 'garden'],
      [materials.path, 'concrete'],
      [materials.road, 'asphalt'],
    ] as const) {
      expect(mat.userData.surfaceKind).toBe(kind);
      expect(typeof mat.onBeforeCompile).toBe('function');
    }
    terrain.group.traverse((obj) => {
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
