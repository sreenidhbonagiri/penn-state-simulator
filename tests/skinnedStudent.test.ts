import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { SkinnedStudent, CHEST_WIDTH } from '../src/game/character/SkinnedStudent';

/** Minimal stand-in for the packed GLBs: same bone names, empty clips. */
function fakeAssets() {
  const names = ['root', 'pelvis', 'spine_02', 'spine_03', 'neck_01', 'foot_l', 'ball_l'];
  const bones = names.map((n) => Object.assign(new THREE.Bone(), { name: n }));
  for (let i = 1; i < bones.length; i++) bones[i - 1]!.add(bones[i]!);
  bones[6]!.position.set(0.1, 0.015, 0.05);
  const geo = new THREE.BoxGeometry(0.2, 1.8, 0.2);
  const count = geo.attributes.position!.count;
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(count * 4).fill(0), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const mat = new THREE.MeshStandardMaterial({ name: 'MI_Superhero' });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  const scene = new THREE.Group();
  scene.add(bones[0]!, mesh);
  mesh.bind(new THREE.Skeleton(bones));
  const clip = (name: string, duration = 1) =>
    new THREE.AnimationClip(name, duration, [
      new THREE.QuaternionKeyframeTrack('pelvis.quaternion', [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]),
      // Dropped by the filter: per-bone scale is bind pose in the source.
      new THREE.VectorKeyframeTrack('spine_03.scale', [0, duration], [1, 1, 1, 1, 1, 1]),
    ]);
  const animations = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Jump_Loop', 'Jump_Land']
    .map((n) => clip(n))
    .concat(clip('Jump_Start', 0.3));
  return {
    body: { scene } as unknown as GLTF,
    hair: null,
    anims: { animations } as unknown as GLTF,
    nativeSpeed: { Walk_Loop: 0.975, Jog_Fwd_Loop: 5.357, Sprint_Loop: 8.25 },
  };
}

describe('SkinnedStudent', () => {
  it('maps locomotion states to clips and hands jump start over to the air loop', () => {
    const s = new SkinnedStudent(fakeAssets(), 1.72);
    expect(s.getClip()).toBe('Idle_Loop');
    s.update(1 / 60, 'walk', 1.6);
    expect(s.getClip()).toBe('Walk_Loop');
    s.update(1 / 60, 'sprint', 4);
    expect(s.getClip()).toBe('Jog_Fwd_Loop');
    s.update(1 / 60, 'sprint', 6.8);
    expect(s.getClip()).toBe('Sprint_Loop');
    s.update(1 / 60, 'jump', 0);
    expect(s.getClip()).toBe('Jump_Start');
    for (let i = 0; i < 30; i++) s.update(1 / 60, 'jump', 0);
    expect(s.getClip()).toBe('Jump_Loop');
    s.update(1 / 60, 'fall', 0);
    expect(s.getClip()).toBe('Jump_Loop');
    s.update(1 / 60, 'land', 0);
    expect(s.getClip()).toBe('Jump_Land');
    s.update(1 / 60, 'idle', 0);
    expect(s.getClip()).toBe('Idle_Loop');
    s.dispose();
  });

  it('matches playback to how fast the planted foot moves, not the average root speed', () => {
    const assets = fakeAssets();
    // Walk clip: the pelvis (and so the foot) slides 1 source-metre per second.
    const walk = assets.anims.animations.find((c) => c.name === 'Walk_Loop')!;
    walk.tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0, 0.5, 0, 0, -0.5]));
    const s = new SkinnedStudent(assets, 1.72);
    expect(s.stanceSpeed.Walk_Loop).toBeCloseTo(1.72 / 1.81, 1);
    // Clips whose feet never move fall back to the packed average speeds.
    expect(s.stanceSpeed.Sprint_Loop).toBeUndefined();
    s.dispose();
  });

  it('shares calibrated strides while keeping each student’s animation independent', () => {
    const assets = fakeAssets();
    const walk = assets.anims.animations.find((c) => c.name === 'Walk_Loop')!;
    walk.tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0, 0.5, 0, 0, -0.5]));
    const cache = {};
    const first = new SkinnedStudent(assets, 1.72, cache);
    const second = new SkinnedStudent({ ...fakeAssets(), anims: assets.anims }, 1.72, cache);
    expect(second.stanceSpeed.Walk_Loop).toBeCloseTo(1.72 / 1.81, 1);
    const pelvis = first.root.getObjectByName('pelvis')!;
    const rest = pelvis.position.clone();
    second.update(0.25, 'walk', 1);
    expect(second.getClip()).toBe('Walk_Loop');
    expect(first.getClip()).toBe('Idle_Loop');
    expect(pelvis.position).toEqual(rest);
    expect(second.root.getObjectByName('pelvis')!.position).not.toEqual(rest);
    first.dispose();
    second.dispose();
  });

  it('faces -Z at the player height, keeps rest-pose proportions and only rotation tracks', () => {
    const assets = fakeAssets();
    const s = new SkinnedStudent(assets, 1.72);
    const model = s.root.children[0]!;
    expect(model.rotation.y).toBeCloseTo(Math.PI);
    expect(model.scale.x).toBeCloseTo(1.72 / 1.81);
    const chest = model.getObjectByName('spine_03')!;
    expect(chest.scale.x).toBeCloseTo(CHEST_WIDTH);
    for (const clip of assets.anims.animations) {
      expect(clip.tracks.every((t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position')).toBe(true);
    }
    s.update(1, 'walk', 1.6);
    expect(chest.scale.x).toBeCloseTo(CHEST_WIDTH);
    s.dispose();
  });
});
