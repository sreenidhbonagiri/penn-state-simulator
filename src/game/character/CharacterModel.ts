import * as THREE from 'three';

export interface CharacterMaterials {
  skin: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  hoodie: THREE.MeshStandardMaterial;
  hoodieAccent: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  shoes: THREE.MeshStandardMaterial;
  backpack: THREE.MeshStandardMaterial;
  eyeDark: THREE.MeshStandardMaterial;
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
  /**
   * Present on rigs whose feet are planted by IK (two-bone legs that hang
   * straight down at rest). Lengths are in the rig's authored units.
   */
  gait?: {
    hips: THREE.Object3D;
    thigh: number;
    shin: number;
    /** Ankle joint height above the sole. */
    ankleHeight: number;
  };
}

/**
 * Low-poly student tuned for normal third-person distance: clearer proportions,
 * connected shoulders/knees, readable hoodie/pants/shoes, light backpack silhouette.
 * Collision/movement stay on Player; this is visual only. Joint names match CharacterAnimator.
 */
export function createCharacterRig(height = 1.72): CharacterRig {
  const scale = height / 1.72;
  const materials: CharacterMaterials = {
    skin: new THREE.MeshStandardMaterial({ color: 0xc9a07e, roughness: 0.78, metalness: 0.02 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x2a221c, roughness: 0.9, metalness: 0.02 }),
    hoodie: new THREE.MeshStandardMaterial({ color: 0x1a3a6e, roughness: 0.72, metalness: 0.04 }),
    hoodieAccent: new THREE.MeshStandardMaterial({
      color: 0x143056,
      roughness: 0.78,
      metalness: 0.03,
    }),
    pants: new THREE.MeshStandardMaterial({ color: 0x2c3340, roughness: 0.88, metalness: 0.03 }),
    shoes: new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.55, metalness: 0.08 }),
    backpack: new THREE.MeshStandardMaterial({ color: 0x3a4554, roughness: 0.82, metalness: 0.04 }),
    eyeDark: new THREE.MeshStandardMaterial({
      color: 0x1a1a1e,
      roughness: 0.55,
      metalness: 0.04,
      // Slightly unlit so painted eyes read at gameplay distance.
      emissive: new THREE.Color(0x0a0a0c),
      emissiveIntensity: 0.15,
    }),
    dispose() {
      this.skin.dispose();
      this.hair.dispose();
      this.hoodie.dispose();
      this.hoodieAccent.dispose();
      this.pants.dispose();
      this.shoes.dispose();
      this.backpack.dispose();
      this.eyeDark.dispose();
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

  // Hips a touch higher so legs read longer at gameplay distance.
  const hips = new THREE.Group();
  hips.position.y = 0.96;
  bodyVisible.add(hips);

  const torso = new THREE.Group();
  torso.position.y = 0.16;
  hips.add(torso);

  // Hoodie body — stacked boxes for a readable tapered silhouette.
  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.23), materials.hoodie);
  torsoMesh.position.y = 0.22;
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.25), materials.hoodie);
  chest.position.y = 0.42;
  chest.castShadow = true;
  torso.add(chest);
  const hoodieHem = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.12, 0.25), materials.hoodieAccent);
  hoodieHem.position.y = -0.08;
  torso.add(hoodieHem);
  const kangaroo = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.06), materials.hoodieAccent);
  kangaroo.position.set(0, 0.12, 0.14);
  torso.add(kangaroo);

  // Soft shoulder caps so arms read connected to the hoodie.
  const leftShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), materials.hoodie);
  leftShoulder.position.set(-0.24, 0.44, 0);
  leftShoulder.scale.set(1.15, 0.85, 1.05);
  leftShoulder.castShadow = true;
  torso.add(leftShoulder);
  const rightShoulder = leftShoulder.clone();
  rightShoulder.position.x = 0.24;
  torso.add(rightShoulder);

  // Folded hood: flat on the upper back/shoulders, tapering onto the pack flap.
  // Neck stays visible above; nothing rises behind the head.
  const hoodBase = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.07, 0.16), materials.hoodie);
  hoodBase.position.set(0, 0.445, -0.1);
  hoodBase.castShadow = true;
  torso.add(hoodBase);
  const hoodFold = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.12), materials.hoodie);
  hoodFold.position.set(0, 0.45, -0.15);
  hoodFold.castShadow = true;
  torso.add(hoodFold);
  const hoodTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.08), materials.hoodieAccent);
  hoodTip.position.set(0, 0.455, -0.19);
  torso.add(hoodTip);

  // Daypack on local −Z (back). After root yaw π that is behind the chest/toes.
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 0.12), materials.backpack);
  pack.position.set(0, 0.26, -0.18);
  pack.castShadow = true;
  pack.name = 'Backpack';
  torso.add(pack);
  const packFlap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.055, 0.13), materials.backpack);
  packFlap.position.set(0, 0.415, -0.18);
  packFlap.name = 'BackpackFlap';
  torso.add(packFlap);
  const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.34, 0.02), materials.backpack);
  strapL.position.set(-0.12, 0.3, 0.02);
  torso.add(strapL);
  const strapR = strapL.clone();
  strapR.position.x = 0.12;
  torso.add(strapR);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.09, 8), materials.skin);
  neck.position.y = 0.55;
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.7;
  torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), materials.skin);
  headMesh.castShadow = true;
  headMesh.name = 'HeadMesh';
  head.add(headMesh);
  // Cap on crown + back (−Z) so the +Z forehead/face stays clear.
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.136, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
    materials.hair,
  );
  hair.position.set(0, 0.048, -0.028);
  hair.name = 'Hair';
  head.add(hair);

  // Face on local +Z — same side as chest pocket and toe tip. Root yaw π keeps
  // that as movement-forward; backpack stays on −Z behind the body.
  const faceZ = 0.118;
  for (const side of [-1, 1] as const) {
    // Thin dark boxes flush on the face — readable at gameplay distance without
    // protruding white spheres.
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.015, 0.008), materials.eyeDark);
    eye.position.set(side * 0.04, 0.02, faceZ);
    eye.name = 'EyePupil';
    head.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.007, 0.008), materials.hair);
    brow.position.set(side * 0.04, 0.048, faceZ - 0.002);
    brow.rotation.z = side * -0.18;
    brow.name = 'Brow';
    head.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.028, 0.034), materials.skin);
  nose.position.set(0, -0.002, faceZ + 0.016);
  nose.name = 'Nose';
  head.add(nose);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.008, 0.008), materials.eyeDark);
  mouth.position.set(0, -0.048, faceZ - 0.002);
  mouth.name = 'Mouth';
  head.add(mouth);

  const shoulderY = 0.44;
  const shoulderX = 0.3;

  const leftUpperArm = new THREE.Group();
  leftUpperArm.position.set(-shoulderX, shoulderY, 0);
  torso.add(leftUpperArm);
  const luaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.2, 3, 6), materials.hoodie);
  luaMesh.position.y = -0.13;
  luaMesh.castShadow = true;
  leftUpperArm.add(luaMesh);
  const leftLowerArm = new THREE.Group();
  leftLowerArm.position.y = -0.28;
  leftUpperArm.add(leftLowerArm);
  const leftElbow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), materials.hoodie);
  leftElbow.position.y = 0.02;
  leftLowerArm.add(leftElbow);
  const llaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.18, 3, 6), materials.hoodie);
  llaMesh.position.y = -0.11;
  leftLowerArm.add(llaMesh);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), materials.skin);
  leftHand.position.y = -0.24;
  leftLowerArm.add(leftHand);

  const rightUpperArm = new THREE.Group();
  rightUpperArm.position.set(shoulderX, shoulderY, 0);
  torso.add(rightUpperArm);
  const ruaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.2, 3, 6), materials.hoodie);
  ruaMesh.position.y = -0.13;
  ruaMesh.castShadow = true;
  rightUpperArm.add(ruaMesh);
  const rightLowerArm = new THREE.Group();
  rightLowerArm.position.y = -0.28;
  rightUpperArm.add(rightLowerArm);
  const rightElbow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), materials.hoodie);
  rightElbow.position.y = 0.02;
  rightLowerArm.add(rightElbow);
  const rlaMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.18, 3, 6), materials.hoodie);
  rlaMesh.position.y = -0.11;
  rightLowerArm.add(rlaMesh);
  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), materials.skin);
  rightHand.position.y = -0.24;
  rightLowerArm.add(rightHand);

  const leftUpperLeg = new THREE.Group();
  leftUpperLeg.position.set(-0.11, 0.02, 0);
  hips.add(leftUpperLeg);
  const lulMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.3, 3, 6), materials.pants);
  lulMesh.position.y = -0.2;
  lulMesh.castShadow = true;
  leftUpperLeg.add(lulMesh);
  const leftLowerLeg = new THREE.Group();
  leftLowerLeg.position.y = -0.4;
  leftUpperLeg.add(leftLowerLeg);
  const leftKnee = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), materials.pants);
  leftKnee.position.y = 0.02;
  leftLowerLeg.add(leftKnee);
  const lllMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.28, 3, 6), materials.pants);
  lllMesh.position.y = -0.17;
  leftLowerLeg.add(lllMesh);
  const leftFoot = new THREE.Group();
  leftFoot.position.y = -0.36;
  leftLowerLeg.add(leftFoot);
  const lfMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.065, 0.22), materials.shoes);
  lfMesh.position.set(0, -0.015, 0.05);
  lfMesh.castShadow = true;
  leftFoot.add(lfMesh);
  const lfToe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.045, 0.07), materials.shoes);
  lfToe.position.set(0, -0.02, 0.14);
  leftFoot.add(lfToe);

  const rightUpperLeg = new THREE.Group();
  rightUpperLeg.position.set(0.11, 0.02, 0);
  hips.add(rightUpperLeg);
  const rulMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.3, 3, 6), materials.pants);
  rulMesh.position.y = -0.2;
  rulMesh.castShadow = true;
  rightUpperLeg.add(rulMesh);
  const rightLowerLeg = new THREE.Group();
  rightLowerLeg.position.y = -0.4;
  rightUpperLeg.add(rightLowerLeg);
  const rightKnee = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), materials.pants);
  rightKnee.position.y = 0.02;
  rightLowerLeg.add(rightKnee);
  const rllMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.28, 3, 6), materials.pants);
  rllMesh.position.y = -0.17;
  rightLowerLeg.add(rllMesh);
  const rightFoot = new THREE.Group();
  rightFoot.position.y = -0.36;
  rightLowerLeg.add(rightFoot);
  const rfMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.065, 0.22), materials.shoes);
  rfMesh.position.set(0, -0.015, 0.05);
  rfMesh.castShadow = true;
  rightFoot.add(rfMesh);
  const rfToe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.045, 0.07), materials.shoes);
  rfToe.position.set(0, -0.02, 0.14);
  rightFoot.add(rfToe);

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
