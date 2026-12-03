import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createExtrudedMesh } from '../src/world/campus/ringGeometry';
import {
  mergePiecesByChunkMaterial,
  meshToMergePieces,
} from '../src/world/campus/mergeChunkMeshes';

function rectFootprint(x0: number, z0: number, w: number, d: number) {
  return {
    outer: [
      [x0, z0],
      [x0 + w, z0],
      [x0 + w, z0 + d],
      [x0, z0 + d],
    ],
    holes: [] as number[][][],
  };
}

describe('ordinary façade material split', () => {
  it('keeps wall color on extruded sides after chunk merge (non-indexed ExtrudeGeometry)', () => {
    const wall = new THREE.MeshStandardMaterial({ color: 0xb8956e });
    const roof = new THREE.MeshStandardMaterial({ color: 0x5a5652 });
    const mesh = createExtrudedMesh(rectFootprint(0, 0, 10, 8), 12, [wall, roof]);
    expect(mesh).not.toBeNull();
    expect(mesh!.geometry.index).toBeNull();
    expect(mesh!.geometry.groups.length).toBeGreaterThanOrEqual(2);

    const pieces = meshToMergePieces(mesh!, '0,0');
    const wallPieces = pieces.filter((p) => p.material === wall);
    const roofPieces = pieces.filter((p) => p.material === roof);
    expect(wallPieces.length).toBeGreaterThan(0);
    expect(roofPieces.length).toBeGreaterThan(0);
    expect(wallPieces.every((p) => p.castShadow)).toBe(true);
    expect(roofPieces.every((p) => p.castShadow)).toBe(true);

    const merged = mergePiecesByChunkMaterial(pieces, 'MergedTest');
    const wallMeshes = merged.meshes.filter((m) => m.material === wall);
    const roofMeshes = merged.meshes.filter((m) => m.material === roof);
    expect(wallMeshes.length).toBe(1);
    expect(roofMeshes.length).toBe(1);
    expect(wallMeshes[0]!.castShadow).toBe(true);
    expect(roofMeshes[0]!.castShadow).toBe(true);

    // Side hit at mid-height should use the wall material, not the roof lid color.
    const group = new THREE.Group();
    for (const m of merged.meshes) group.add(m);
    group.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(5, 6, 20),
      new THREE.Vector3(0, 0, -1),
    );
    const hit = raycaster.intersectObject(group, true)[0];
    expect(hit).toBeTruthy();
    expect((hit!.object as THREE.Mesh).material).toBe(wall);

    wall.dispose();
    roof.dispose();
    merged.dispose();
  });

  it('merges same-style walls and roofs across buildings in one chunk', () => {
    const wall = new THREE.MeshStandardMaterial({ color: 0xb8956e });
    const roof = new THREE.MeshStandardMaterial({ color: 0x5a5652 });
    const pieces = [
      ...meshToMergePieces(
        createExtrudedMesh(rectFootprint(0, 0, 8, 6), 10, [wall, roof])!,
        '0,0',
      ),
      ...meshToMergePieces(
        createExtrudedMesh(rectFootprint(20, 0, 8, 6), 10, [wall, roof])!,
        '0,0',
      ),
      ...meshToMergePieces(
        createExtrudedMesh(rectFootprint(40, 0, 8, 6), 10, [wall, roof])!,
        '0,0',
      ),
    ];

    const merged = mergePiecesByChunkMaterial(pieces, 'MergedTest');
    expect(merged.meshes.filter((m) => m.material === wall)).toHaveLength(1);
    expect(merged.meshes.filter((m) => m.material === roof)).toHaveLength(1);
    expect(merged.meshes.find((m) => m.material === wall)?.userData.mergedCount).toBe(3);
    expect(merged.meshes.find((m) => m.material === roof)?.userData.mergedCount).toBe(3);

    wall.dispose();
    roof.dispose();
    merged.dispose();
  });
});
