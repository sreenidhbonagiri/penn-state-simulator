import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyRelaxedStance,
  KNEE_SOFT,
  STANCE_HALF_WIDTH,
  stanceRigFromBones,
} from '../src/game/character/relaxedStance';
import {
  clipPelvisMap,
  loosenClothes,
  remapPelvisTrack,
  slimLimbs,
  useClassicBody,
} from '../src/game/character/SkinnedStudent';
import {
  ANKLE_CLEARANCE,
  BALL_CLEARANCE,
  footPenetration,
  groundFeetOnSlope,
  groundingLegsFromBones,
} from '../src/game/character/footGrounding';

/** A small humanoid skeleton, facing -Z, in the player's frame. */
function skeleton() {
  const root = new THREE.Group();
  const bones = new Map<string, THREE.Bone>();
  const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = Object.assign(new THREE.Bone(), { name });
    b.position.set(x, y, z);
    parent.add(b);
    bones.set(name, b);
    return b;
  };
  const pelvis = bone('pelvis', root, 0, 0.9, 0);
  const spine = bone('spine_01', pelvis, 0, 0.1, 0);
  bone('Head', spine, 0, 0.6, 0);
  for (const [s, x] of [['l', -1], ['r', 1]] as const) {
    const thigh = bone(`thigh_${s}`, pelvis, x * 0.1, 0, 0);
    const calf = bone(`calf_${s}`, thigh, 0, -0.4, 0);
    const foot = bone(`foot_${s}`, calf, 0, -0.41, 0);
    bone(`ball_${s}`, foot, 0, -0.07, -0.13);
    const ua = bone(`upperarm_${s}`, spine, x * 0.18, 0.35, 0);
    const la = bone(`lowerarm_${s}`, ua, 0, -0.24, 0);
    const hand = bone(`hand_${s}`, la, 0, -0.23, 0);
    bone(`index_01_${s}`, hand, 0, -0.05, 0);
  }
  return { root, bones };
}

function local(root: THREE.Object3D, b: THREE.Object3D) {
  root.updateMatrixWorld(true);
  return root.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
}

describe('relaxed stance', () => {
  it('turns a wide, twisted guard stance into a square, hip-width stand', () => {
    const { root, bones } = skeleton();
    root.rotation.y = 0.8; // the player can face anywhere
    const rig = stanceRigFromBones(root, bones)!;
    // Guard stance: hips twisted, legs spread wide, fingers curled.
    bones.get('pelvis')!.rotation.y = 0.3;
    bones.get('thigh_l')!.rotation.z = -0.25;
    bones.get('thigh_r')!.rotation.z = 0.25;
    bones.get('index_01_l')!.rotation.x = 1.2;
    applyRelaxedStance(rig, 1);

    const fl = local(root, bones.get('foot_l')!);
    const fr = local(root, bones.get('foot_r')!);
    expect(fl.x).toBeCloseTo(-STANCE_HALF_WIDTH, 2);
    expect(fr.x).toBeCloseTo(STANCE_HALF_WIDTH, 2);
    // Hips square to the facing direction.
    const tl = local(root, bones.get('thigh_l')!);
    const tr = local(root, bones.get('thigh_r')!);
    expect(Math.abs(tr.z - tl.z)).toBeLessThan(0.01);
    // Toes point ahead (-Z), turned out only slightly.
    for (const s of ['l', 'r']) {
      const f = local(root, bones.get(`foot_${s}`)!);
      const b = local(root, bones.get(`ball_${s}`)!);
      expect(Math.abs(Math.atan2(-(b.x - f.x), -(b.z - f.z)))).toBeLessThan(0.2);
    }
    // Hands hang below the shoulders, beside the body.
    for (const s of ['l', 'r']) {
      const sh = local(root, bones.get(`upperarm_${s}`)!);
      const h = local(root, bones.get(`hand_${s}`)!);
      expect(sh.y - h.y).toBeGreaterThan(0.4);
      expect(Math.abs(h.x)).toBeGreaterThan(Math.abs(sh.x) - 0.02);
    }
    // Fingers open toward their straight rest pose.
    expect(bones.get('index_01_l')!.rotation.x).toBeLessThan(0.5);
  });

  it('stands up out of the guard crouch and keeps the feet where the clip put them', () => {
    const { root, bones } = skeleton();
    const rig = stanceRigFromBones(root, bones)!;
    // Crouch: hips 5 cm down, knees bent to keep the ankles on the ground.
    bones.get('pelvis')!.position.y -= 0.05;
    for (const s of ['l', 'r']) {
      bones.get(`thigh_${s}`)!.rotation.x = -0.45;
      bones.get(`calf_${s}`)!.rotation.x = 0.9;
    }
    root.updateMatrixWorld(true);
    const ankleBefore = local(root, bones.get('foot_l')!).y;
    applyRelaxedStance(rig, 1);
    const pelvis = local(root, bones.get('pelvis')!).y;
    const ankle = local(root, bones.get('foot_l')!).y;
    expect(ankle).toBeCloseTo(ankleBefore, 3);
    expect(pelvis - ankle).toBeCloseTo(rig.hipAboveAnkle - KNEE_SOFT, 3);
    // Elbows soft, not bent up like the guard stance.
    const p = (n: string) => local(root, bones.get(n)!);
    const elbow = p('upperarm_l').sub(p('lowerarm_l')).angleTo(p('hand_l').sub(p('lowerarm_l')));
    expect(elbow).toBeGreaterThan(THREE.MathUtils.degToRad(135));
    expect(elbow).toBeLessThan(THREE.MathUtils.degToRad(165));
  });

  it('leaves the clip pose untouched at zero weight', () => {
    const { root, bones } = skeleton();
    const rig = stanceRigFromBones(root, bones)!;
    bones.get('thigh_l')!.rotation.z = -0.25;
    const before = local(root, bones.get('foot_l')!).clone();
    applyRelaxedStance(rig, 0);
    expect(local(root, bones.get('foot_l')!).distanceTo(before)).toBeLessThan(1e-9);
  });
});

describe('body shape', () => {
  /** One upper-arm bone along +X with a ring of vertices around it. */
  function arm() {
    const a = Object.assign(new THREE.Bone(), { name: 'upperarm_l' });
    const b = Object.assign(new THREE.Bone(), { name: 'lowerarm_l' });
    b.position.set(0.3, 0, 0);
    a.add(b);
    const geo = new THREE.CylinderGeometry(0.06, 0.06, 0.3, 8, 1).rotateZ(Math.PI / 2).translate(0.15, 0, 0);
    const n = geo.attributes.position!.count;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    const g = new THREE.Group();
    g.add(a, mesh);
    g.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([a, b]));
    return mesh;
  }

  it('thins a limb toward its bone axis without changing its length', () => {
    const mesh = arm();
    const pos = mesh.geometry.attributes.position!;
    const radius = () => {
      let r = 0;
      for (let i = 0; i < pos.count; i++) r = Math.max(r, Math.hypot(pos.getY(i), pos.getZ(i)));
      return r;
    };
    const length = () => {
      mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.max.x - mesh.geometry.boundingBox!.min.x;
    };
    const len0 = length();
    slimLimbs(mesh);
    expect(radius()).toBeCloseTo(0.06 * 0.8, 4);
    expect(length()).toBeCloseTo(len0, 6);
    // Applying twice is a no-op.
    slimLimbs(mesh);
    expect(radius()).toBeCloseTo(0.06 * 0.8, 4);
  });

  it('loosens the jeans and tee along the normal, not the bare skin', () => {
    // Points at shin, waist and head height, each with an outward (+Z) normal.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.3, 0.1, 0, 1.05, 0.1, 0, 1.7, 0.1], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    loosenClothes(geo);
    const z = (i: number) => geo.attributes.position!.getZ(i);
    expect(z(0)).toBeGreaterThan(0.11); // straight-cut jeans
    expect(z(1)).toBeGreaterThan(0.115); // tee stands off the waist
    expect(z(2)).toBeCloseTo(0.1, 6); // head untouched
  });
});

describe('foot grounding on slopes', () => {
  it('measures how far a foot is inside the ground', () => {
    expect(footPenetration(0.5, 0, 0.6, 0)).toBe(0);
    expect(footPenetration(0.0, 0.03, 0.2, 0)).toBeCloseTo(0.03 + BALL_CLEARANCE, 9);
    expect(footPenetration(0.2, 0, 0.05, 0.02)).toBeCloseTo(0.02 + ANKLE_CLEARANCE - 0.05, 9);
  });

  it('lifts a foot out of rising ground and leaves a clear foot alone', () => {
    const { root, bones } = skeleton();
    root.updateMatrixWorld(true);
    const legs = groundingLegsFromBones(bones);
    const ankleL = local(root, bones.get('foot_l')!).clone();
    const ankleR = local(root, bones.get('foot_r')!).clone();
    const footQ = bones.get('foot_l')!.getWorldQuaternion(new THREE.Quaternion());
    // Ground rises toward -x: 8 cm under the left foot, nothing under the right.
    const sample = (x: number) => (x < 0 ? 0.08 + ankleL.y - ANKLE_CLEARANCE - 0.0 : -1);
    const lift = groundFeetOnSlope(legs, sample, new THREE.Vector3(0, 0, -1));
    expect(lift).toBeGreaterThan(0.07);
    const l = local(root, bones.get('foot_l')!);
    expect(l.y - ankleL.y).toBeCloseTo(lift, 3);
    // Foot keeps its orientation; the other foot does not move.
    expect(bones.get('foot_l')!.getWorldQuaternion(new THREE.Quaternion()).angleTo(footQ)).toBeLessThan(1e-4);
    expect(local(root, bones.get('foot_r')!).distanceTo(ankleR)).toBeLessThan(1e-9);
  });
});

describe('clip pelvis on another body', () => {
  /** Root > pelvis > thigh > calf > foot, legs `leg` long, pelvis at `hip`. */
  function rig(hip: number, leg: number) {
    const root = new THREE.Group();
    const names = ['pelvis', 'thigh_l', 'calf_l', 'foot_l'];
    const ys = [hip, -0.05, -leg / 2, -leg / 2];
    let parent: THREE.Object3D = root;
    for (let i = 0; i < names.length; i++) {
      const b = Object.assign(new THREE.Bone(), { name: names[i] });
      b.position.set(0, ys[i]!, 0);
      parent.add(b);
      parent = b;
    }
    return root;
  }

  it('maps the clip rest pelvis to the body rest pelvis and scales the motion by leg length', () => {
    const clip = rig(0.92, 0.84);
    const body = rig(0.88, 0.8);
    const map = clipPelvisMap(body, clip)!;
    expect(map.k).toBeCloseTo(0.8 / 0.84, 6);
    const track = new THREE.VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0.92, 0, 0.01, 0.88, 0]);
    remapPelvisTrack(track, map);
    expect(Array.from(track.values.slice(0, 3))).toEqual([0, 0.88, 0].map((v) => expect.closeTo(v, 6)));
    expect(track.values[4]).toBeCloseTo(0.88 - 0.04 * map.k, 6);
    expect(track.values[3]).toBeCloseTo(0.01 * map.k, 6);
    // Applying twice is a no-op (clips are shared between constructions).
    remapPelvisTrack(track, map);
    expect(track.values[4]).toBeCloseTo(0.88 - 0.04 * map.k, 6);
  });

  it('uses the MakeHuman body unless the classic one is asked for', () => {
    expect(useClassicBody('')).toBe(false);
    expect(useClassicBody('?debug=1')).toBe(false);
    expect(useClassicBody('?avatar=classic')).toBe(true);
  });
});
