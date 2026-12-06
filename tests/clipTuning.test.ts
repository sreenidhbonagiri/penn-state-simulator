import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  meanRotation,
  scaleAboutMean,
  scalePositions,
  shiftMean,
  towardPose,
  trimStart,
  tuneJump,
  tuneSprint,
} from '../src/game/character/clipTuning';
import { holdFootProfile } from '../src/game/character/SkinnedStudent';

const X = new THREE.Vector3(1, 0, 0);
const qx = (deg: number) => new THREE.Quaternion().setFromAxisAngle(X, THREE.MathUtils.degToRad(deg));
const angleX = (v: ArrayLike<number>, k: number) => {
  const q = new THREE.Quaternion(v[k * 4], v[k * 4 + 1], v[k * 4 + 2], v[k * 4 + 3]);
  return THREE.MathUtils.radToDeg(2 * Math.atan2(q.x, q.w));
};
const rotTrack = (name: string, degs: number[]) =>
  new THREE.QuaternionKeyframeTrack(
    `${name}.quaternion`,
    degs.map((_, i) => i * 0.1),
    degs.flatMap((d) => qx(d).toArray()),
  );

describe('clip tuning', () => {
  it('averages a rotation track', () => {
    const t = rotTrack('upperarm_l', [10, 30, 50]);
    expect(THREE.MathUtils.radToDeg(meanRotation(t.values).angleTo(qx(30)))).toBeLessThan(0.5);
  });

  it('shrinks a swing about its mean without moving the mean', () => {
    const t = rotTrack('upperarm_l', [-40, 0, 40, 0]);
    scaleAboutMean(t, 0.5);
    expect(angleX(t.values, 0)).toBeCloseTo(-20, 0);
    expect(angleX(t.values, 2)).toBeCloseTo(20, 0);
  });

  it('shifts a posture toward a target and reports the change', () => {
    const t = rotTrack('spine_01', [50, 60, 70]);
    const d = shiftMean(t, qx(20), 0.5);
    expect(angleX(t.values, 1)).toBeCloseTo(40, 0);
    expect(angleX(t.values, 2) - angleX(t.values, 0)).toBeCloseTo(20, 0);
    expect(THREE.MathUtils.radToDeg(d.angleTo(qx(-20)))).toBeLessThan(0.5);
  });

  it('pulls keys toward a pose', () => {
    const t = rotTrack('calf_l', [100]);
    towardPose(t, qx(0), 0.4);
    expect(angleX(t.values, 0)).toBeCloseTo(40, 0);
  });

  it('scales positions about a point and trims a clip start', () => {
    const p = new THREE.VectorKeyframeTrack('pelvis.position', [0, 0.5, 1], [0, 0, 1, 0, 0, 0.5, 0, 0, 1]);
    scalePositions(p, 0.5, new THREE.Vector3(0, 0, 1));
    expect(p.values[5]).toBeCloseTo(0.75);
    const clip = new THREE.AnimationClip('c', -1, [p]);
    trimStart(clip, 0.25);
    expect(clip.duration).toBeCloseTo(0.75);
    expect(p.values[2]).toBeCloseTo(0.875);
  });

  it('keeps the foot-height profile when the pelvis bob is scaled', () => {
    const p = new THREE.VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0, 0.9, 0, 0, 0.95]);
    holdFootProfile(p, [0, 0], [0.01, -0.02]);
    expect(p.values[2]).toBeCloseTo(0.89);
    expect(p.values[5]).toBeCloseTo(0.97);
  });

  it('stands the sprint up toward the walk and calms the arms', () => {
    const sprint = new THREE.AnimationClip('Sprint_Loop', -1, [
      rotTrack('spine_01', [50, 54, 50, 46]),
      rotTrack('upperarm_l', [-80, 0, 80, 0]),
    ]);
    const walk = new THREE.AnimationClip('Walk_Loop', -1, [rotTrack('spine_01', [20, 20]), rotTrack('upperarm_l', [0, 0])]);
    tuneSprint(sprint, walk);
    const spine = sprint.tracks[0]!.values;
    expect(angleX(spine, 0)).toBeLessThan(30);
    expect(angleX(spine, 0)).toBeGreaterThan(20);
    const arm = sprint.tracks[1]!.values;
    expect(angleX(arm, 2) - angleX(arm, 0)).toBeLessThan(120);
  });

  it('skips the jump wind-up and shortens the landing', () => {
    const pelvis = (name: string, zs: number[]) =>
      new THREE.VectorKeyframeTrack(name, zs.map((_, i) => i * 0.1), zs.flatMap((z) => [0, 0, z]));
    const start = new THREE.AnimationClip('Jump_Start', -1, [pelvis('pelvis.position', [0.9, 0.55, 0.9, 1.0]), rotTrack('calf_l', [0, 90, 20, 0])]);
    const loop = new THREE.AnimationClip('Jump_Loop', -1, [rotTrack('calf_l', [100, 100])]);
    const landZ = Array.from({ length: 13 }, (_, i) => (i === 2 ? 0.45 : 0.9));
    const land = new THREE.AnimationClip('Jump_Land', -1, [pelvis('pelvis.position', landZ)]);
    const idle = new THREE.AnimationClip('Idle_Loop', -1, [pelvis('pelvis.position', [0.9, 0.9]), rotTrack('calf_l', [0, 0])]);
    tuneJump(start, loop, land, idle);
    expect(start.duration).toBeLessThan(0.3);
    expect(angleX(loop.tracks[0]!.values, 0)).toBeLessThan(50);
    expect(land.duration).toBeLessThanOrEqual(0.75 + 1e-6);
    expect(Math.min(...Array.from(land.tracks[0]!.values).filter((_, i) => i % 3 === 2))).toBeGreaterThan(0.7);
  });
});
