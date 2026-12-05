import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEFAULT_BIKE_CONFIG, type BikeState } from './bikePhysics';

/**
 * Procedural city bike in Nittany navy: diamond frame, upright riser bar,
 * fenders, rear rack. Local frame: forward is -Z, right is +X, ground at y=0.
 * Geometry is merged per material so the whole bike is ~15 draw calls.
 */

const R = DEFAULT_BIKE_CONFIG.wheelRadius;
const REAR_AXLE = new THREE.Vector3(0, R, 0.47);
const FRONT_AXLE = new THREE.Vector3(0, R, -0.59);
const BB = new THREE.Vector3(0, 0.29, 0.03);
const SEAT_CLUSTER = new THREE.Vector3(0, 0.77, 0.18);
const HEAD_TOP = new THREE.Vector3(0, 0.92, -0.43);
const HEAD_BOTTOM = new THREE.Vector3(0, 0.77, -0.475);
const SADDLE = new THREE.Vector3(0, 0.89, 0.235);
export const CRANK_LENGTH = 0.17;
const PEDAL_X = 0.13;
const GRIP = new THREE.Vector3(0.27, 1.04, -0.35);

/** Where the rider's pelvis bone sits, in bike space. */
export const RIDER_PELVIS = new THREE.Vector3(0, 0.98, 0.23);

const STEER_AXIS = new THREE.Vector3().subVectors(HEAD_TOP, FRONT_AXLE).normalize();

function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

function box(w: number, h: number, d: number, at: THREE.Vector3): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(at.x, at.y, at.z);
  return g;
}

/** Strip to position/normal so mixed primitives merge. */
function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  }
  return out;
}

function merged(parts: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(mergeGeometries(parts.map(clean)), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Arc of a tube around the wheel (fender). */
function fender(center: THREE.Vector3, from: number, to: number): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R + 0.035, 0.018, 4, 18, to - from);
  g.scale(1, 1, 2.2);
  g.rotateZ(from);
  g.rotateY(Math.PI / 2);
  g.translate(center.x, center.y, center.z);
  return g;
}

export class BikeModel {
  readonly root = new THREE.Group();
  private readonly rearWheel = new THREE.Group();
  private readonly frontWheel = new THREE.Group();
  private readonly steerPivot = new THREE.Group();
  private readonly steerContent = new THREE.Group();
  private readonly crank = new THREE.Group();
  private readonly pedals: THREE.Object3D[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor() {
    this.root.name = 'Bike';
    const navy = new THREE.MeshStandardMaterial({ color: 0x0f2a5c, roughness: 0.38, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.85 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.3, metalness: 0.85 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.7 });
    this.materials.push(navy, dark, metal, leather);

    // Frame (fixed to the bike).
    const stays = [-0.055, 0.055];
    const frame = [
      tube(SEAT_CLUSTER, BB, 0.017),
      tube(new THREE.Vector3(0, 0.75, 0.165), new THREE.Vector3(0, 0.885, -0.425), 0.016),
      tube(BB, new THREE.Vector3(0, 0.79, -0.47), 0.021),
      tube(HEAD_BOTTOM, HEAD_TOP, 0.022),
      ...stays.map((x) => tube(new THREE.Vector3(x * 0.4, 0.3, 0.06), REAR_AXLE.clone().setX(x), 0.01)),
      ...stays.map((x) => tube(new THREE.Vector3(x * 0.3, 0.76, 0.17), REAR_AXLE.clone().setX(x), 0.009)),
      fender(REAR_AXLE, Math.PI * 0.15, Math.PI * 0.95),
    ];
    this.root.add(merged(frame, navy));
    const rackTop = 0.66;
    const fittings = [
      tube(SEAT_CLUSTER, new THREE.Vector3(0, 0.865, 0.21), 0.012),
      // Rear rack.
      ...stays.map((x) => tube(new THREE.Vector3(x * 1.6, rackTop, 0.2), new THREE.Vector3(x * 1.6, rackTop, 0.66), 0.006)),
      ...stays.map((x) => tube(new THREE.Vector3(x * 1.6, rackTop, 0.62), REAR_AXLE.clone().setX(x * 1.3), 0.006)),
      box(0.13, 0.008, 0.04, new THREE.Vector3(0, rackTop, 0.64)),
      // Chainring and the chain line to the rear hub.
      (() => {
        const g = new THREE.TorusGeometry(0.09, 0.008, 4, 20);
        g.rotateY(Math.PI / 2);
        g.translate(0.05, BB.y, BB.z);
        return g;
      })(),
      tube(new THREE.Vector3(0.05, BB.y + 0.09, BB.z), new THREE.Vector3(0.05, R + 0.04, REAR_AXLE.z), 0.004, 4),
      tube(new THREE.Vector3(0.05, BB.y - 0.09, BB.z), new THREE.Vector3(0.05, R - 0.04, REAR_AXLE.z), 0.004, 4),
      // Kickstand folded along the chainstay.
      tube(new THREE.Vector3(-0.05, 0.28, 0.12), new THREE.Vector3(-0.06, 0.2, 0.36), 0.008),
    ];
    this.root.add(merged(fittings, metal));
    const saddle = new THREE.SphereGeometry(0.1, 10, 6);
    saddle.scale(0.8, 0.28, 1.35);
    saddle.translate(SADDLE.x, SADDLE.y, SADDLE.z);
    this.root.add(merged([saddle], leather));

    // Wheels.
    this.rearWheel.position.copy(REAR_AXLE);
    this.buildWheel(this.rearWheel, dark, metal);
    this.root.add(this.rearWheel);

    // Steering: fork, front fender, stem, bars, grips and the front wheel turn
    // together about the head tube.
    this.steerPivot.position.copy(HEAD_TOP);
    this.steerContent.position.copy(HEAD_TOP).negate();
    this.steerPivot.add(this.steerContent);
    this.root.add(this.steerPivot);
    const forkCrown = new THREE.Vector3(0, 0.74, -0.485);
    const steerNavy = [
      ...stays.map((x) => tube(forkCrown.clone().setX(x * 0.8), FRONT_AXLE.clone().setX(x * 0.9), 0.011)),
      box(0.12, 0.025, 0.04, forkCrown),
      fender(FRONT_AXLE, Math.PI * 0.05, Math.PI * 0.75),
    ];
    this.steerContent.add(merged(steerNavy, navy));
    const stemTop = new THREE.Vector3(0, 1.0, -0.41);
    const barMid = new THREE.Vector3(0, 1.0, -0.39);
    const steerMetal = [
      tube(HEAD_TOP, stemTop, 0.013),
      tube(barMid, new THREE.Vector3(0.17, 1.02, -0.37), 0.011),
      tube(barMid, new THREE.Vector3(-0.17, 1.02, -0.37), 0.011),
      tube(new THREE.Vector3(0.17, 1.02, -0.37), GRIP.clone().setX(0.2), 0.011),
      tube(new THREE.Vector3(-0.17, 1.02, -0.37), GRIP.clone().setX(-0.2), 0.011),
      // Bell.
      (() => {
        const g = new THREE.SphereGeometry(0.022, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
        g.translate(-0.13, 1.03, -0.385);
        return g;
      })(),
    ];
    this.steerContent.add(merged(steerMetal, metal));
    const grips = [1, -1].map((s) => {
      const a = GRIP.clone().setX(0.2 * s);
      const b = GRIP.clone().setX(0.31 * s);
      return tube(a, b, 0.017, 8);
    });
    // Headlamp.
    const lamp = new THREE.CylinderGeometry(0.03, 0.025, 0.05, 10);
    lamp.rotateX(Math.PI / 2);
    lamp.translate(0, 0.83, -0.53);
    this.steerContent.add(merged([...grips, lamp], dark));
    this.frontWheel.position.copy(FRONT_AXLE);
    this.buildWheel(this.frontWheel, dark, metal);
    this.steerContent.add(this.frontWheel);

    // Cranks and pedals.
    this.crank.position.copy(BB);
    const arms = [
      tube(new THREE.Vector3(PEDAL_X - 0.03, 0, 0), new THREE.Vector3(PEDAL_X - 0.03, -CRANK_LENGTH, 0), 0.012, 6),
      tube(new THREE.Vector3(-PEDAL_X + 0.03, 0, 0), new THREE.Vector3(-PEDAL_X + 0.03, CRANK_LENGTH, 0), 0.012, 6),
      tube(new THREE.Vector3(-PEDAL_X + 0.03, 0, 0), new THREE.Vector3(PEDAL_X - 0.03, 0, 0), 0.014, 8),
    ];
    this.crank.add(merged(arms, metal));
    const pedalGeo = clean(new THREE.BoxGeometry(0.09, 0.022, 0.07));
    this.geometries.push(pedalGeo);
    for (const [x, y] of [[PEDAL_X, -CRANK_LENGTH], [-PEDAL_X, CRANK_LENGTH]] as const) {
      const pedal = new THREE.Mesh(pedalGeo, dark);
      pedal.castShadow = true;
      pedal.position.set(x, y, 0);
      this.crank.add(pedal);
      this.pedals.push(pedal);
    }
    this.root.add(this.crank);

    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !this.geometries.includes(m.geometry)) this.geometries.push(m.geometry);
    });
  }

  private buildWheel(group: THREE.Group, dark: THREE.Material, metal: THREE.Material): void {
    const tire = new THREE.TorusGeometry(R - 0.021, 0.021, 6, 32);
    tire.rotateY(Math.PI / 2);
    group.add(merged([tire], dark));
    const rim = new THREE.TorusGeometry(R - 0.045, 0.01, 4, 32);
    rim.rotateY(Math.PI / 2);
    const hub = new THREE.CylinderGeometry(0.022, 0.022, 0.09, 8);
    hub.rotateZ(Math.PI / 2);
    const parts: THREE.BufferGeometry[] = [rim, hub];
    const n = 18;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const side = i % 2 === 0 ? 0.035 : -0.035;
      const rimPt = new THREE.Vector3(0, Math.cos(a) * (R - 0.05), Math.sin(a) * (R - 0.05));
      parts.push(tube(new THREE.Vector3(side, 0, 0), rimPt, 0.0022, 3));
    }
    group.add(merged(parts, metal));
  }

  /** Pose the moving parts from the physics state. */
  update(state: BikeState): void {
    this.rearWheel.rotation.x = -state.wheelAngle;
    this.frontWheel.rotation.x = -state.wheelAngle;
    this.steerPivot.quaternion.setFromAxisAngle(STEER_AXIS, state.steer);
    this.crank.rotation.x = -state.crankAngle;
    for (const pedal of this.pedals) pedal.rotation.x = state.crankAngle;
  }

  /** Pedal centres in bike space for crank angle `a` (right pedal at the bottom at 0). */
  static pedalPositions(a: number, outRight: THREE.Vector3, outLeft: THREE.Vector3): void {
    const c = Math.cos(a) * CRANK_LENGTH;
    const s = Math.sin(a) * CRANK_LENGTH;
    outRight.set(PEDAL_X, BB.y - c, BB.z + s);
    outLeft.set(-PEDAL_X, BB.y + c, BB.z - s);
  }

  /** World positions of the right and left grips (follow the steering). */
  gripsWorld(outRight: THREE.Vector3, outLeft: THREE.Vector3): void {
    outRight.set(0.255, GRIP.y + 0.01, GRIP.z);
    outLeft.set(-0.255, GRIP.y + 0.01, GRIP.z);
    this.steerContent.localToWorld(outRight);
    this.steerContent.localToWorld(outLeft);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
