import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import { STYLE_CATALOG } from '../src/world/campus/architecture/StyleRegistry';
import { collectWallWindows } from '../src/world/campus/architecture/FacadeGenerator';
import { ensureFacadeDetailInTree } from '../src/world/facadeDetail';
import { detailUniforms } from '../src/world/surfaceDetail';
import type { RingPolygon } from '../src/data/WorldData';

describe('shared façade materials', () => {
  it('gives every architecture material shared procedural PBR detail', () => {
    const m = createArchitectureMaterials();
    const expected: Array<[THREE.MeshStandardMaterial, string]> = [
      [m.walls.historic_stone, 'limestone'],
      [m.walls.historic_brick, 'brick'],
      [m.walls.modern_brick, 'brick'],
      [m.walls.modern_glass, 'curtain'],
      [m.walls.utility, 'concrete'],
      [m.roofs.flat, 'membrane'],
      [m.roofs.shingle, 'shingle'],
      [m.trim, 'smooth'],
    ];
    for (const [mat, kind] of expected) {
      expect(mat.userData.facadeKind).toBe(kind);
      expect(detailUniforms.has(mat)).toBe(true);
    }
    // One program per kind, shared by every building that uses it.
    expect(m.walls.historic_brick.customProgramCacheKey()).toBe(
      m.walls.modern_brick.customProgramCacheKey(),
    );
    expect(m.glass.userData.windowGlass).toBe(true);
    // Glass gets its colour from the shader; base emissive must stay black or
    // every window glows white.
    expect(m.glass.emissive.getHex()).toBe(0x000000);
    m.dispose();
  });

  it('fades the screen-space brick bump once the courses are below a few pixels', () => {
    const m = createArchitectureMaterials();
    const shader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <project_vertex>',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <metalnessmap_fragment>\n#include <emissivemap_fragment>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>',
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    m.walls.modern_brick.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
    // The bump is built from 2x2-quad derivatives: it must be scaled by texels
    // per pixel (not just distance) or big walls shimmer in motion.
    expect(shader.fragmentShader).toMatch(/fwidth\(uv \* uFdTile\)/);
    expect(shader.fragmentShader).toMatch(/fdFade \*= 1\.0 - smoothstep\(1\.5, 4\.0/);
    m.dispose();
  });

  it('re-attaches detail to cloned materials (landmarks clone a lot)', () => {
    const m = createArchitectureMaterials();
    const clone = m.walls.modern_brick.clone();
    clone.color.setHex(0x9b735c);
    expect(clone.userData.facadeKind).toBe('brick');
    expect(detailUniforms.has(clone)).toBe(false);
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), clone));
    ensureFacadeDetailInTree(root);
    expect(detailUniforms.has(clone)).toBe(true);
    m.dispose();
  });
});

describe('façade window placement', () => {
  const style = STYLE_CATALOG.modern_brick;
  const opts = { baseY: 0, wallTopY: 14, minWorldY: 0 };

  it('fills long walls end to end (no 14-window cap)', () => {
    const ring = [
      [0, 0],
      [0, 10],
      [80, 10],
      [80, 0],
    ];
    const specs = collectWallWindows({ outer: ring, holes: [] } as unknown as RingPolygon, style, opts);
    const southFacing = specs.filter((s) => s.z < 0.5 && s.x > 1 && s.x < 79);
    const xs = [...new Set(southFacing.map((s) => Math.round(s.x)))];
    expect(xs.length).toBeGreaterThan(14);
    expect(Math.min(...xs)).toBeLessThan(8);
    expect(Math.max(...xs)).toBeGreaterThan(72);
    // Glass sits just proud of the wall, not 0.35 m out.
    for (const s of southFacing) expect(Math.abs(s.z)).toBeLessThan(0.2);
  });

  it('places a window rhythm along curved walls made of short segments', () => {
    // Half-round bay of 2 m facets (each too short for a window on its own).
    const ring: number[][] = [];
    const r = 12;
    for (let i = 0; i <= 18; i++) {
      const a = Math.PI * (i / 18);
      ring.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    ring.push([-r, -6], [r, -6]);
    const specs = collectWallWindows({ outer: ring, holes: [] } as unknown as RingPolygon, style, opts);
    const onCurve = specs.filter((s) => Math.hypot(s.x, s.z) > r - 0.5 && s.z > 1);
    expect(onCurve.length).toBeGreaterThan(6);
    // Each faces outward from the curve.
    for (const s of onCurve) {
      const out = { x: Math.sin(s.rotY), z: Math.cos(s.rotY) };
      expect(out.x * s.x + out.z * s.z).toBeGreaterThan(0);
    }
  });
});
