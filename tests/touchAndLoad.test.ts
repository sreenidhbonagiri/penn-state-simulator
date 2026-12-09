import { describe, expect, it } from 'vitest';
import { STICK_DEADZONE, STICK_RADIUS, prefersTouch, stickAxes } from '../src/ui/TouchControls';
import { InputManager } from '../src/game/InputManager';
import { pointInPolygon, type Vec2 } from '../src/world/Collision';
import { decodeTerrainHeights, type TerrainMeta } from '../src/world/terrain/TerrainData';

describe('touch stick', () => {
  it('is centred inside the dead zone and full at the rim', () => {
    expect(stickAxes(0, -STICK_RADIUS * STICK_DEADZONE * 0.9)).toEqual({ forward: 0, right: 0 });
    const up = stickAxes(0, -STICK_RADIUS);
    expect(up.forward).toBeCloseTo(1);
    expect(up.right).toBeCloseTo(0);
    const far = stickAxes(STICK_RADIUS * 3, 0);
    expect(far.right).toBeCloseTo(1);
    expect(Math.hypot(far.forward, far.right)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('grows smoothly from the dead zone (a half push is under half speed)', () => {
    const half = stickAxes(0, -STICK_RADIUS / 2);
    expect(half.forward).toBeGreaterThan(0.35);
    expect(half.forward).toBeLessThan(0.5);
  });

  it('honours ?touch= overrides', () => {
    expect(prefersTouch('?touch=1')).toBe(true);
    expect(prefersTouch('?touch=0')).toBe(false);
  });
});

describe('InputManager touch input', () => {
  const fakeCanvas = { addEventListener() {}, removeEventListener() {} } as unknown as HTMLElement;
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const make = () => {
    g.window ??= { addEventListener() {}, removeEventListener() {} };
    g.document ??= { addEventListener() {}, removeEventListener() {}, pointerLockElement: null };
    const input = new InputManager(fakeCanvas);
    input.setEnabled(true);
    return input;
  };

  it('uses the stick, adds look turns once, and clears on release', () => {
    const input = make();
    input.setTouchAxes(0.5, -0.25);
    input.addTouchLook(0.1, -0.05);
    input.addTouchLook(0.1, 0);
    const a = input.beginFrame();
    expect(a.axes).toEqual({ forward: 0.5, right: -0.25 });
    expect(a.touchLookYaw).toBeCloseTo(0.2);
    expect(a.touchLookPitch).toBeCloseTo(-0.05);
    const b = input.beginFrame();
    expect(b.touchLookYaw).toBe(0);
    expect(b.axes).toEqual({ forward: 0.5, right: -0.25 });
    input.clearTouch();
    expect(input.beginFrame().axes).toEqual({ forward: 0, right: 0 });
  });

  it('ignores touch while disabled and drops it when disabled', () => {
    const input = make();
    input.setTouchAxes(1, 0);
    input.setEnabled(false);
    input.setEnabled(true);
    expect(input.beginFrame().axes).toEqual({ forward: 0, right: 0 });
    input.setEnabled(false);
    input.setTouchAxes(1, 0);
    input.pressJump();
    input.setEnabled(true);
    const s = input.beginFrame();
    expect(s.axes).toEqual({ forward: 0, right: 0 });
    expect(s.jumpPressed).toBe(false);
  });

  it('runs with the Run toggle and jumps once per press', () => {
    const input = make();
    input.setTouchSprint(true);
    input.pressJump();
    const s = input.beginFrame();
    expect(s.sprint).toBe(true);
    expect(s.jumpPressed).toBe(true);
    expect(input.beginFrame().jumpPressed).toBe(false);
  });
});

/** The original full edge scan, for comparing against the banded test. */
function scanAll(point: Vec2, vertices: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const vi = vertices[i]!;
    const vj = vertices[j]!;
    if (vi.z > point.z !== vj.z > point.z && point.x < ((vj.x - vi.x) * (point.z - vi.z)) / (vj.z - vi.z + Number.EPSILON) + vi.x) inside = !inside;
  }
  return inside;
}

describe('pointInPolygon on long rings', () => {
  it('matches the full edge scan, edges and vertices included', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    // A wobbly star with 400 vertices, some at repeated heights.
    const ring: Vec2[] = [];
    for (let i = 0; i < 400; i++) {
      const a = (i / 400) * Math.PI * 2;
      const r = 50 + 30 * Math.sin(a * 7) + rnd() * 10;
      ring.push({ x: Math.round(Math.cos(a) * r * 4) / 4, z: Math.round(Math.sin(a) * r * 4) / 4 });
    }
    const probes: Vec2[] = [...ring, ...ring.map((v) => ({ x: v.x + 0.001, z: v.z }))];
    for (let i = 0; i < 4000; i++) probes.push({ x: (rnd() - 0.5) * 200, z: (rnd() - 0.5) * 200 });
    for (const p of probes) expect(pointInPolygon(p, ring)).toBe(scanAll(p, ring));
  });
});

describe('terrain gradient predictor', () => {
  it('decodes residuals back to the exact centimetre grid', () => {
    const width = 5;
    const height = 4;
    const cm = Array.from({ length: width * height }, (_, i) => ((i * 37) % 23) - 11 + Math.floor(i / width) * 40);
    const r = new Int16Array(width * height);
    const at = (x: number, z: number) => (x < 0 || z < 0 ? 0 : cm[z * width + x]!);
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) r[z * width + x] = at(x, z) - at(x - 1, z) - at(x, z - 1) + at(x - 1, z - 1);
    }
    const meta = { width, height, quantizationMeters: 0.01, predictor: 'gradient' } as unknown as TerrainMeta;
    const h = decodeTerrainHeights(meta, r.buffer);
    for (let i = 0; i < cm.length; i++) expect(h[i]).toBeCloseTo(cm[i]! * 0.01, 6);
  });
});
