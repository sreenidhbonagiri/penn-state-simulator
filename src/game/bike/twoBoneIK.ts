import * as THREE from 'three';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _bend = new THREE.Vector3();
const _knee = new THREE.Vector3();
const _end = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

/**
 * Turn `bone` (in world space) so that the point `childWorld` it carries moves
 * onto `targetWorld`. Works for any bone axis convention: it rotates the
 * bone's current direction onto the wanted one by the smallest rotation.
 */
export function aimBone(bone: THREE.Object3D, childWorld: THREE.Vector3, targetWorld: THREE.Vector3): void {
  bone.getWorldPosition(_a);
  _from.subVectors(childWorld, _a);
  _to.subVectors(targetWorld, _a);
  if (_from.lengthSq() < 1e-10 || _to.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(_from.normalize(), _to.normalize());
  bone.getWorldQuaternion(_wq);
  _wq.premultiply(_q);
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_pq);
    _wq.premultiply(_pq.invert());
  }
  bone.quaternion.copy(_wq);
  bone.updateWorldMatrix(false, true);
}

/**
 * Analytic two-bone IK (hip-knee-ankle, shoulder-elbow-wrist): place the end
 * of `upper -> lower -> end` on `target`, bending the middle joint toward
 * `pole`. Bone lengths are taken from the current pose; out-of-reach targets
 * are reached for in a straight line. All points are in world space.
 */
export function solveTwoBoneIK(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  end: THREE.Object3D,
  target: THREE.Vector3,
  pole: THREE.Vector3,
): void {
  upper.getWorldPosition(_a);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b);
  const l2 = _b.distanceTo(_c);
  _dir.subVectors(target, _a);
  const reach = _dir.length();
  if (reach < 1e-6 || l1 < 1e-6 || l2 < 1e-6) return;
  _dir.multiplyScalar(1 / reach);
  const d = THREE.MathUtils.clamp(reach, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);

  // Bend direction: the pole, made perpendicular to the reach line.
  _bend.subVectors(pole, _a);
  _bend.addScaledVector(_dir, -_bend.dot(_dir));
  if (_bend.lengthSq() < 1e-10) _bend.set(0, 0, 1).addScaledVector(_dir, -_dir.z);
  _bend.normalize();

  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _knee.copy(_a).addScaledVector(_dir, l1 * cosA).addScaledVector(_bend, l1 * sinA);
  _end.copy(_a).addScaledVector(_dir, d);

  aimBone(upper, _b, _knee);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  aimBone(lower, _c, _end);
}
