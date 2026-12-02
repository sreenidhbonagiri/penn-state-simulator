import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import { createCorniceMesh } from '../src/world/campus/architecture/FacadeGenerator';
import {
  createExtrudedMesh,
  ringPolygonToShape,
} from '../src/world/campus/ringGeometry';
import {
  mergePiecesByChunkMaterial,
  meshToMergePieces,
  primaryChunkKeyForRing,
} from '../src/world/campus/mergeChunkMeshes';

function firstDownHit(
  root: THREE.Object3D,
  x: number,
  z: number,
): THREE.Intersection | undefined {
  root.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, 80, z),
    new THREE.Vector3(0, -1, 0),
  );
  return raycaster.intersectObject(root, true)[0];
}

describe('Beaver Stadium courtyard lid', () => {
  it('keeps r1637058 field open through extrusion, cornice, and chunk merge', () => {
    const world = validateWorldData(worldJson);
    const stadium = world.buildings.find((b) => b.id === 'r1637058');
    expect(stadium).toBeTruthy();
    expect(stadium!.footprint.holes.length).toBe(1);

    const footprint = stadium!.footprint;
    const hole = footprint.holes[0]!;
    const fieldX =
      hole.reduce((sum, p) => sum + p[0]!, 0) / Math.max(hole.length, 1);
    const fieldZ =
      hole.reduce((sum, p) => sum + p[1]!, 0) / Math.max(hole.length, 1);

    // Point on the south shell between outer rim and field hole.
    const outerZs = footprint.outer.map((p) => p[1]!);
    const holeZs = hole.map((p) => p[1]!);
    const shellX = fieldX;
    const shellZ = (Math.max(...outerZs) + Math.max(...holeZs)) / 2;

    const shape = ringPolygonToShape(footprint);
    expect(shape).not.toBeNull();
    expect(shape!.holes.length).toBe(1);

    const wall = new THREE.MeshStandardMaterial({ color: 0x555555 });
    const roof = new THREE.MeshStandardMaterial({ color: 0xe8dcc8 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x888888 });

    const groundY = -1;
    const height = stadium!.height;
    const extrude = createExtrudedMesh(footprint, height, [wall, roof]);
    expect(extrude).not.toBeNull();
    extrude!.name = 'BeaverStadiumExtrude';
    extrude!.position.y = groundY;

    const cornice = createCorniceMesh(
      footprint,
      groundY + height,
      0.35,
      trim,
    );
    expect(cornice).not.toBeNull();

    // Regression: cornice must not cover the baked inner ring (the prior lid).
    expect(firstDownHit(cornice!, fieldX, fieldZ)).toBeUndefined();

    const chunkKey = primaryChunkKeyForRing(footprint.outer);
    expect(chunkKey).toBe('2,-7');
    const merged = mergePiecesByChunkMaterial([
      ...meshToMergePieces(extrude!, chunkKey),
      ...meshToMergePieces(cornice!, chunkKey),
    ]);
    const group = new THREE.Group();
    group.name = 'MergedBuildings_2,-7';
    for (const mesh of merged.meshes) group.add(mesh);

    expect(firstDownHit(group, fieldX, fieldZ)).toBeUndefined();
    const shellHit = firstDownHit(group, shellX, shellZ);
    expect(shellHit).toBeTruthy();
    expect(shellHit!.object.name.startsWith('MergedBuildings_')).toBe(true);

    wall.dispose();
    roof.dispose();
    trim.dispose();
    merged.dispose();
    extrude!.geometry.dispose();
  });
});
