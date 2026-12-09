import * as THREE from 'three';

/**
 * Split one large mesh into square XZ cells by triangle centroid, so each
 * cell frustum-culls on its own. Campus-wide merged surfaces (roads, paths)
 * were single meshes 2.7 km across: every triangle was drawn even when it was
 * behind the camera. Each piece keeps the source material, name and flags.
 *
 * Returns the source mesh untouched when it would fit in one cell.
 */
export function splitMeshByGrid(mesh: THREE.Mesh, cellSize: number): THREE.Object3D[] {
  const src = mesh.geometry;
  const pos = src.getAttribute('position');
  if (!pos || Array.isArray(mesh.material)) return [mesh];
  src.computeBoundingBox();
  const box = src.boundingBox!;
  if (box.max.x - box.min.x <= cellSize && box.max.z - box.min.z <= cellSize) return [mesh];

  const index = src.getIndex();
  const triCount = (index ? index.count : pos.count) / 3;
  const vertexOf = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
  // Numeric cell keys (insertion order, and so the pieces, are unchanged).
  const cells = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < 3; k++) {
      const v = vertexOf(t, k);
      cx += pos.getX(v);
      cz += pos.getZ(v);
    }
    const key = (Math.floor(cx / 3 / cellSize) + 0x8000) * 0x10000 + (Math.floor(cz / 3 / cellSize) + 0x8000);
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(t);
  }
  if (cells.size <= 1) return [mesh];

  const names = Object.keys(src.attributes);
  const out: THREE.Mesh[] = [];
  // Vertex remap shared by all cells: `stamp` marks which cell wrote `remap`.
  const stamp = new Int32Array(pos.count).fill(-1);
  const remap = new Int32Array(pos.count);
  let cellNo = 0;
  for (const tris of cells.values()) {
    // Compact the vertices this cell uses and re-index them.
    const order: number[] = [];
    const idx = new Uint32Array(tris.length * 3);
    let c = 0;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = vertexOf(t, k);
        let n: number;
        if (stamp[v] === cellNo) {
          n = remap[v]!;
        } else {
          n = order.length;
          stamp[v] = cellNo;
          remap[v] = n;
          order.push(v);
        }
        idx[c++] = n;
      }
    }
    cellNo += 1;
    const geo = new THREE.BufferGeometry();
    for (const name of names) {
      const a = src.getAttribute(name) as THREE.BufferAttribute;
      const size = a.itemSize;
      const Ctor = (a.array as Float32Array).constructor as new (n: number) => Float32Array;
      const arr = new Ctor(order.length * size);
      for (let i = 0; i < order.length; i++) {
        for (let s = 0; s < size; s++) arr[i * size + s] = a.array[order[i]! * size + s]!;
      }
      geo.setAttribute(name, new THREE.BufferAttribute(arr, size, a.normalized));
    }
    geo.setIndex(new THREE.BufferAttribute(order.length > 65535 ? idx : new Uint16Array(idx), 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const piece = new THREE.Mesh(geo, mesh.material);
    piece.name = mesh.name;
    piece.castShadow = mesh.castShadow;
    piece.receiveShadow = mesh.receiveShadow;
    piece.renderOrder = mesh.renderOrder;
    piece.userData = { ...mesh.userData };
    piece.position.copy(mesh.position);
    piece.quaternion.copy(mesh.quaternion);
    piece.scale.copy(mesh.scale);
    out.push(piece);
  }
  src.dispose();
  return out;
}

/** Replace every large mesh directly under `group` with grid pieces. */
export function splitGroupByGrid(group: THREE.Group, cellSize: number): void {
  for (const child of [...group.children]) {
    if (!(child as THREE.Mesh).isMesh) continue;
    const pieces = splitMeshByGrid(child as THREE.Mesh, cellSize);
    if (pieces.length === 1 && pieces[0] === child) continue;
    group.remove(child);
    for (const p of pieces) group.add(p);
  }
}
