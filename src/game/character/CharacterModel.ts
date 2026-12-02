import * as THREE from 'three';

export interface CharacterMaterials {
  skin: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  hoodie: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  shoes: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export interface CharacterRig {
  root: THREE.Group;
  /** Hide in first-person. */
  bodyVisible: THREE.Group;
  head: THREE.Object3D;
  torso: THREE.Object3D;
  leftUpperArm: THREE.Object3D;
  leftLowerArm: THREE.Object3D;
  rightUpperArm: THREE.Object3D;
  rightLowerArm: THREE.Object3D;
  leftUpperLeg: THREE.Object3D;
  leftLowerLeg: THREE.Object3D;
  rightUpperLeg: THREE.Object3D;
  rightLowerLeg: THREE.Object3D;
  leftFoot: THREE.Object3D;
  rightFoot: THREE.Object3D;
  materials: CharacterMaterials;
  height: number;
}

/**
 * Lightweight hierarchical low-poly student: navy hoodie, dark jeans, white sneakers.
 * Collision/movement stay on Player; this is visual only.
 */
export function createCharacterRig(height = 1.72): CharacterRig {
  const scale = height / 1.72;
  const materials: CharacterMaterials = {
    skin: new THREE.MeshStandardMaterial({ color: 0xc9a07e, roughness: 0.78, metalness: 0.02 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x2a221c, roughness: 0.9, metalness: 0.02 }),
    hoodie: new THREE.MeshStandardMaterial({ color: 0x1a3a6e, roughness: 0.72, metalness: 0.04 }),
    pants: new THREE.MeshStandardMaterial({ color: 0x2c3340, roughness: 0.88, metalness: 0.03 }),
    shoes: new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.55, metalness: 0.08 }),
    dispose() {
      this.skin.dispose();
      this.hair.dispose();
      this.hoodie.dispose();
      this.pants.dispose();
      this.shoes.dispose();
    },
  };

  const root = new THREE.Group();
  root.name = 'CharacterRig';
  root.scale.setScalar(scale);
  // Face local −Z so yaw 0 matches camera-forward (north) and toes lead movement.
  root.rotation.y = Math.PI;

  const bodyVisible = new THREE.Group();
  bodyVisible.name = 'CharacterBody';
  root.add(bodyVisible);

  const hips = new THREE.Group();
  hips.position.y = 0.92;
  bodyVisible.add(hips);

  const torso = new THREE.Group();
  torso.position.y = 0.18;
  hips.add(torso);
  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.24), materials.hoodie);
  torsoMesh.position.y = 0.2;
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);
  const hoodieSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.26), materials.hoodie);
  hoodieSkirt.position.y = -0.12;
  torso.add(hoodieSkirt);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), materials.skin);
  neck.position.y = 0.52;
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.68;
  torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), materials.skin);
  headMesh.castShadow = true;
  head.add(headMesh);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), materials.hair);
  hair.position.set(0, 0.04, -0.01);
  head.add(hair);

  const shoulderY = 0.42;
  const shoulderX = 0.28;

  const leftUpperArm = new THREE.Group();
  leftUpperArm.position.set(-shoulderX, shoulderY, 0);
  torso.add(leftUpperArm);
  const luaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.22, 3, 6), materials.hoodie);
  luaMesh.position.y = -0.14;
  luaMesh.castShadow = true;
  leftUpperArm.add(luaMesh);
  const leftLowerArm = new THREE.Group();
  leftLowerArm.position.y = -0.3;
  leftUpperArm.add(leftLowerArm);
  const llaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.2, 3, 6), materials.hoodie);
  llaMesh.position.y = -0.12;
  leftLowerArm.add(llaMesh);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), materials.skin);
  leftHand.position.y = -0.26;
  leftLowerArm.add(leftHand);

  const rightUpperArm = new THREE.Group();
  rightUpperArm.position.set(shoulderX, shoulderY, 0);
  torso.add(rightUpperArm);
  const ruaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.22, 3, 6), materials.hoodie);
  ruaMesh.position.y = -0.14;
  ruaMesh.castShadow = true;
  rightUpperArm.add(ruaMesh);
  const rightLowerArm = new THREE.Group();
  rightLowerArm.position.y = -0.3;
  rightUpperArm.add(rightLowerArm);
  const rlaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.2, 3, 6), materials.hoodie);
  rlaMesh.position.y = -0.12;
  rightLowerArm.add(rlaMesh);
  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), materials.skin);
  rightHand.position.y = -0.26;
  rightLowerArm.add(rightHand);

  const leftUpperLeg = new THREE.Group();
  leftUpperLeg.position.set(-0.1, 0, 0);
  hips.add(leftUpperLeg);
  const lulMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.28, 3, 6), materials.pants);
  lulMesh.position.y = -0.18;
  lulMesh.castShadow = true;
  leftUpperLeg.add(lulMesh);
  const leftLowerLeg = new THREE.Group();
  leftLowerLeg.position.y = -0.38;
  leftUpperLeg.add(leftLowerLeg);
  const lllMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.26, 3, 6), materials.pants);
  lllMesh.position.y = -0.16;
  leftLowerLeg.add(lllMesh);
  const leftFoot = new THREE.Group();
  leftFoot.position.y = -0.34;
  leftLowerLeg.add(leftFoot);
  const lfMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.2), materials.shoes);
  lfMesh.position.set(0, -0.02, 0.04);
  lfMesh.castShadow = true;
  leftFoot.add(lfMesh);

  const rightUpperLeg = new THREE.Group();
  rightUpperLeg.position.set(0.1, 0, 0);
  hips.add(rightUpperLeg);
  const rulMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.28, 3, 6), materials.pants);
  rulMesh.position.y = -0.18;
  rulMesh.castShadow = true;
  rightUpperLeg.add(rulMesh);
  const rightLowerLeg = new THREE.Group();
  rightLowerLeg.position.y = -0.38;
  rightUpperLeg.add(rightLowerLeg);
  const rllMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.26, 3, 6), materials.pants);
  rllMesh.position.y = -0.16;
  rightLowerLeg.add(rllMesh);
  const rightFoot = new THREE.Group();
  rightFoot.position.y = -0.34;
  rightLowerLeg.add(rightFoot);
  const rfMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.2), materials.shoes);
  rfMesh.position.set(0, -0.02, 0.04);
  rfMesh.castShadow = true;
  rightFoot.add(rfMesh);

  return {
    root,
    bodyVisible,
    head,
    torso,
    leftUpperArm,
    leftLowerArm,
    rightUpperArm,
    rightLowerArm,
    leftUpperLeg,
    leftLowerLeg,
    rightUpperLeg,
    rightLowerLeg,
    leftFoot,
    rightFoot,
    materials,
    height,
  };
}
