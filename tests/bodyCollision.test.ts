import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { collectTriangles } from '../src/world/campus/BuildingClearance';
import { buildBodyCollision } from '../src/world/campus/bodyCollision';
import { CollisionSpatialIndex, moveCircleWithIndexedCollisions } from '../src/world/CollisionSpatialIndex';
import { WalkDeckIndex } from '../src/world/walkDecks';

const RADIUS = 0.35;
// Off the world grid on purpose: the stairs at Pattee run at about 43 degrees.
const ROT = 0.75;
const ORIGIN = new THREE.Vector3(10, 0, 20);

function box(group: THREE.Group, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  group.add(new THREE.Mesh(geo));
}

/**
 * Six box steps (0.17 m rise, 0.35 m tread) up to a 1.02 m landing, between
 * two 1.5 m cheek blocks; a table and a kerb on the open ground beside them.
 * Built in a local frame: steps climb toward -z, width x -W..W. A wide flight
 * means long, thin tread and riser triangles, as at Pattee.
 */
const W = 7;
function scene() {
  const g = new THREE.Group();
  for (let k = 0; k < 6; k++) box(g, -W, W, 0, (k + 1) * 0.17, -(k + 1) * 0.35, -k * 0.35);
  box(g, -W, W, 0, 1.02, -4.1, -2.1);
  box(g, W, W + 0.6, 0, 1.5, -4.1, 0);
  box(g, -W - 0.6, -W, 0, 1.5, -4.1, 0);
  box(g, 10, 11, 0, 0.75, -1, 0); // table
  box(g, 13, 17, 0, 0.12, -1.5, -1.2); // kerb
  g.rotation.y = ROT;
  g.position.copy(ORIGIN);
  const decks = new WalkDeckIndex([]);
  const result = buildBodyCollision(collectTriangles(g), {
    solids: new CollisionSpatialIndex([]),
    decks,
    ground: () => 0,
  });
  return { decks, result, index: new CollisionSpatialIndex(result.colliders, { cellSize: 4 }) };
}

const toWorld = (u: number, v: number) => new THREE.Vector3(u, 0, v).applyAxisAngle(new THREE.Vector3(0, 1, 0), ROT).add(ORIGIN);
const toLocal = (x: number, z: number) => new THREE.Vector3(x, 0, z).sub(ORIGIN).applyAxisAngle(new THREE.Vector3(0, 1, 0), -ROT);

/** Walk in small steps the way the player does: collide at the feet height, then stand on the surface. */
function walk(s: ReturnType<typeof scene>, from: [number, number], dir: [number, number], metres: number, startY = 0) {
  const start = toWorld(from[0], from[1]);
  const d = toWorld(dir[0], dir[1]).sub(ORIGIN).normalize();
  let pos = { x: start.x, z: start.z };
  let y = startY;
  for (let t = 0; t < metres / 0.05; t++) {
    const res = moveCircleWithIndexedCollisions({ position: pos, radius: RADIUS, y }, { x: d.x * 0.05, z: d.z * 0.05 }, s.index);
    pos = res.position;
    y = s.decks.surfaceAt(pos.x, pos.z, y, 0);
  }
  const local = toLocal(pos.x, pos.z);
  return { u: local.x, v: local.z, y };
}

describe('body collision', () => {
  const s = scene();

  it('turns a flight of steps into treads that can be climbed and descended', () => {
    expect(s.result.treads.length).toBeGreaterThanOrEqual(7);
    const up = walk(s, [0, 1], [0, -1], 5);
    expect(up.y).toBeCloseTo(1.02, 2);
    expect(up.v).toBeLessThan(-3);
    // Near a cheek block too, not just down the middle.
    expect(walk(s, [W - 0.6, 1], [0, -1], 5).y).toBeCloseTo(1.02, 2);
    const down = walk(s, [0, -3.5], [0, 1], 5, 1.02);
    expect(down.y).toBe(0);
    expect(down.v).toBeGreaterThan(0.5);
  });

  it('stops a body at a cheek block beside the stairs', () => {
    const across = walk(s, [W - 3, -3], [1, 0], 4, 1.02);
    expect(across.y).toBeCloseTo(1.02, 2);
    // The face is at u = W: held off by the radius, give or take a cell.
    expect(across.u).toBeGreaterThan(W - RADIUS - 0.35);
    expect(across.u).toBeLessThan(W - RADIUS + 0.05);
  });

  it('keeps a table solid and never makes its top a tread', () => {
    const c = toWorld(10.5, -0.5);
    expect(s.decks.surfaceAt(c.x, c.z, 0, 0)).toBe(0);
    const into = walk(s, [10.5, 2], [0, -1], 3);
    expect(into.y).toBe(0);
    expect(into.v).toBeGreaterThan(0);
  });

  it('lets a body step up onto a kerb one step high', () => {
    const over = walk(s, [15, 0], [0, -1], 1.35);
    expect(over.v).toBeLessThan(-1.25);
    expect(over.y).toBeCloseTo(0.12, 2);
  });
});
