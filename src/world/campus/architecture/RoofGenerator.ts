import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import type { BuildingStyle, RoofStyleId } from './BuildingStyle';
import { footprintAreaApprox } from '../ringGeometry';

export interface RoofGenerationResult {
  mesh: THREE.Mesh | null;
  kind: RoofStyleId;
  reason: string;
}

function footprintMetrics(polygon: RingPolygon): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
  depth: number;
  cx: number;
  cz: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of polygon.outer) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX,
    depth: maxZ - minZ,
    cx: (minX + maxX) * 0.5,
    cz: (minZ + maxZ) * 0.5,
  };
}

/**
 * Create roof geometry sitting on top of the wall (does not increase wall height).
 * Flat roofs return null (ExtrudeGeometry already has a cap).
 *
 * Height contract: `wallTopY` is the absolute top of the exterior wall / eave.
 * Pitched roofs rise ABOVE that; they do not replace wall height.
 */
export function createRoofMesh(
  footprint: RingPolygon,
  style: BuildingStyle,
  wallTopY: number,
  material: THREE.Material,
): RoofGenerationResult {
  if (style.roofStyle === 'flat' || style.roofRise <= 0.05) {
    return { mesh: null, kind: 'flat', reason: 'flat_or_zero_rise' };
  }

  const area = footprintAreaApprox(footprint);
  if (area < 12 || area > 2500) {
    return { mesh: null, kind: 'flat', reason: 'area_out_of_range' };
  }
  if (footprint.holes.length > 0) {
    return { mesh: null, kind: 'flat', reason: 'courtyard_holes' };
  }
  if (footprint.outer.length > 10) {
    return { mesh: null, kind: 'flat', reason: 'complex_footprint' };
  }

  const m = footprintMetrics(footprint);
  // Prefer axis-aligned pitched roofs for near-rectangular footprints.
  const rectArea = m.width * m.depth;
  if (rectArea <= 0 || area / rectArea < 0.72) {
    return { mesh: null, kind: 'flat', reason: 'non_rectangular' };
  }

  const rise = Math.min(style.roofRise, Math.max(m.width, m.depth) * 0.22);
  if (style.roofStyle === 'gabled') {
    const alongZ = m.depth >= m.width;
    const halfW = (alongZ ? m.width : m.depth) * 0.5;
    const halfL = (alongZ ? m.depth : m.width) * 0.5;
    const shape = new THREE.Shape();
    // Cross-section in XY, then rotate into place.
    shape.moveTo(-halfW, 0);
    shape.lineTo(halfW, 0);
    shape.lineTo(0, rise);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: halfL * 2,
      bevelEnabled: false,
    });
    // Extrude along +Z in shape space; reorient.
    if (alongZ) {
      // Ridge parallel to Z: extrude was along Z already after rotate?
      // Shape in X/Y, extrude depth -> Z. Rotate so Y up stays, center it.
      geo.translate(0, 0, -halfL);
    } else {
      geo.rotateY(Math.PI / 2);
      geo.translate(0, 0, 0);
      // After rotateY, depth spans X; recenter.
      geo.translate(-halfL, 0, 0);
      // Wait - need careful placement. Simpler approach below.
    }
    // Simpler robust approach: use BufferGeometry prism for gable.
    geo.dispose();
  }

  // Explicit prism roofs (reliable).
  if (style.roofStyle === 'gabled') {
    const alongZ = m.depth >= m.width;
    const positions: number[] = [];
    const indices: number[] = [];
    if (alongZ) {
      const x0 = m.minX;
      const x1 = m.maxX;
      const z0 = m.minZ;
      const z1 = m.maxZ;
      const xm = m.cx;
      const y0 = wallTopY;
      const y1 = wallTopY + rise;
      // bottom rectangle + ridge
      const verts = [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
        [xm, y1, z0],
        [xm, y1, z1],
      ];
      for (const v of verts) positions.push(v[0]!, v[1]!, v[2]!);
      indices.push(
        0, 1, 4,
        3, 2, 5,
        0, 4, 5, 0, 5, 3,
        1, 2, 5, 1, 5, 4,
      );
    } else {
      const x0 = m.minX;
      const x1 = m.maxX;
      const z0 = m.minZ;
      const z1 = m.maxZ;
      const zm = m.cz;
      const y0 = wallTopY;
      const y1 = wallTopY + rise;
      const verts = [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
        [x0, y1, zm],
        [x1, y1, zm],
      ];
      for (const v of verts) positions.push(v[0]!, v[1]!, v[2]!);
      indices.push(
        0, 1, 5, 0, 5, 4,
        3, 2, 5, 3, 5, 4,
        0, 4, 3,
        1, 2, 5,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'GabledRoof';
    return { mesh, kind: 'gabled', reason: 'ok' };
  }

  if (style.roofStyle === 'hipped') {
    const inset = Math.min(m.width, m.depth) * 0.22;
    const x0 = m.minX;
    const x1 = m.maxX;
    const z0 = m.minZ;
    const z1 = m.maxZ;
    const xi0 = x0 + inset;
    const xi1 = x1 - inset;
    const zi0 = z0 + inset;
    const zi1 = z1 - inset;
    const y0 = wallTopY;
    const y1 = wallTopY + rise;
    const positions = [
      x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
      xi0, y1, zi0, xi1, y1, zi0, xi1, y1, zi1, xi0, y1, zi1,
    ];
    const indices = [
      0, 1, 5, 0, 5, 4,
      1, 2, 6, 1, 6, 5,
      2, 3, 7, 2, 7, 6,
      3, 0, 4, 3, 4, 7,
      4, 5, 6, 4, 6, 7,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'HippedRoof';
    return { mesh, kind: 'hipped', reason: 'ok' };
  }

  return { mesh: null, kind: 'flat', reason: 'unsupported' };
}
