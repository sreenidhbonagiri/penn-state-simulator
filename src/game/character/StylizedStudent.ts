import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CharacterMaterials, CharacterRig } from './CharacterModel';

/**
 * Chunky, toy-like student (original design): big round head, puffy navy
 * Penn State hoodie with a folded hood and drawstrings, backpack, dark jeans,
 * white sneakers. Rigid rounded parts on a joint hierarchy, so the shared
 * CharacterAnimator drives it exactly like the classic rig (same joint names).
 *
 * Authored facing +Z with the sole at y = 0; root yaw π turns it to face −Z.
 */

/** Penn State "Nittany Navy" and darker rib knit. */
export const HOODIE_NAVY = 0x0f2348;
const HOODIE_RIB = 0x0a1a38;

/** Unscaled authored height (sole to top of hair). */
const AUTHORED_HEIGHT = 1.74;

/** Leg segment lengths (authored units): hip→knee, knee→ankle, ankle→sole. */
export const THIGH = 0.34;
export const SHIN = 0.33;
export const ANKLE_HEIGHT = 0.09;
const HIP_HEIGHT = ANKLE_HEIGHT + SHIN + THIGH;

function mat(color: number, roughness = 0.86): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
}

function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  name = '',
  shadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.name = name;
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

/** "PENN STATE" chest print as a transparent canvas texture (browser only). */
export function chestPrintTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f4f1ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 66px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('PENN', 256, 48);
  ctx.fillText('STATE', 256, 116);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createStylizedStudentRig(height = 1.72): CharacterRig {
  const print = chestPrintTexture();
  const extra = {
    rib: mat(HOODIE_RIB, 0.92),
    sole: mat(0xd9d6cf, 0.7),
    lace: mat(0xe9e6df, 0.8),
    packTrim: mat(0x5b626c, 0.8),
    print: new THREE.MeshStandardMaterial({
      map: print,
      transparent: true,
      roughness: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      visible: print !== null,
    }),
  };
  const materials: CharacterMaterials = {
    skin: mat(0xe0b08c, 0.7),
    hair: mat(0x2b1d14, 0.9),
    hoodie: mat(HOODIE_NAVY, 0.9),
    hoodieAccent: extra.rib,
    pants: mat(0x1d2433, 0.92),
    shoes: mat(0xf4f3ef, 0.6),
    backpack: mat(0x353a42, 0.82),
    eyeDark: mat(0x15151a, 0.4),
    dispose() {
      for (const m of [
        this.skin, this.hair, this.hoodie, this.pants, this.shoes, this.backpack, this.eyeDark,
        extra.rib, extra.sole, extra.lace, extra.packTrim, extra.print,
      ]) m.dispose();
      print?.dispose();
    },
  };
  const M = materials;

  const root = new THREE.Group();
  root.name = 'StylizedStudent';
  root.scale.setScalar(height / AUTHORED_HEIGHT);
  root.rotation.y = Math.PI;

  const bodyVisible = new THREE.Group();
  bodyVisible.name = 'CharacterBody';
  root.add(bodyVisible);

  // ---- Legs: hip joint 0.76, knee 0.42, ankle 0.09 ----
  const hips = new THREE.Group();
  hips.position.y = HIP_HEIGHT;
  bodyVisible.add(hips);
  // Seat of the jeans bridging the legs under the hoodie hem.
  const seat = mesh(new THREE.SphereGeometry(0.15, 16, 10), M.pants, 'Seat');
  seat.scale.set(1.3, 0.75, 0.95);
  seat.position.y = 0.01;
  hips.add(seat);

  const makeLeg = (side: -1 | 1) => {
    const upper = new THREE.Group();
    upper.position.set(side * 0.1, 0, 0);
    hips.add(upper);
    const thigh = mesh(new THREE.CapsuleGeometry(0.088, 0.2, 4, 12), M.pants, 'Thigh');
    thigh.position.y = -0.17;
    upper.add(thigh);
    const lower = new THREE.Group();
    lower.position.y = -THIGH;
    upper.add(lower);
    const knee = mesh(new THREE.SphereGeometry(0.084, 12, 8), M.pants, 'Knee', false);
    lower.add(knee);
    const shin = mesh(new THREE.CapsuleGeometry(0.08, 0.19, 4, 12), M.pants, 'Shin');
    shin.position.y = -0.155;
    lower.add(shin);
    // Jeans hem: slightly flared cuff over the shoe.
    const cuff = mesh(new THREE.CylinderGeometry(0.086, 0.092, 0.05, 14), M.pants, 'Cuff', false);
    cuff.position.y = -SHIN + 0.045;
    lower.add(cuff);
    const foot = new THREE.Group();
    foot.position.y = -SHIN; // ankle, ANKLE_HEIGHT above the sole
    lower.add(foot);
    // Chunky sneaker: rounded upper, pale sole, toe cap, laces.
    const upperShoe = mesh(new RoundedBoxGeometry(0.15, 0.1, 0.27, 3, 0.045), M.shoes, 'Shoe');
    upperShoe.position.set(0, -0.035, 0.045);
    foot.add(upperShoe);
    const sole = mesh(new RoundedBoxGeometry(0.158, 0.035, 0.285, 2, 0.015), extra.sole, 'Sole');
    sole.position.set(0, -0.0725, 0.045);
    foot.add(sole);
    const laces = mesh(new THREE.BoxGeometry(0.07, 0.012, 0.09), extra.lace, 'Laces', false);
    laces.position.set(0, 0.016, 0.075);
    laces.rotation.x = -0.25;
    foot.add(laces);
    return { upper, lower, foot };
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  // ---- Torso: puffy hoodie (lathe, oval section) ----
  const torso = new THREE.Group();
  torso.position.y = 0.04;
  hips.add(torso);
  const profile = [
    [0.0, -0.06], [0.2, -0.06], [0.235, -0.02], [0.25, 0.08], [0.252, 0.26],
    [0.24, 0.4], [0.2, 0.47], [0.12, 0.505], [0.0, 0.51],
  ].map(([r, y]) => new THREE.Vector2(r!, y!));
  const body = mesh(new THREE.LatheGeometry(profile, 28), M.hoodie, 'HoodieBody');
  body.scale.set(1, 1, 0.7);
  torso.add(body);
  // Ribbed waistband.
  const hem = mesh(new THREE.CylinderGeometry(0.212, 0.205, 0.07, 28, 1, true), extra.rib, 'Hem');
  hem.scale.set(1, 1, 0.7);
  hem.position.y = -0.03;
  hem.geometry.computeVertexNormals();
  torso.add(hem);
  const hemCap = mesh(new THREE.CircleGeometry(0.205, 28), extra.rib, 'HemCap', false);
  hemCap.rotation.x = Math.PI / 2;
  hemCap.scale.set(1, 0.7, 1);
  hemCap.position.y = -0.065;
  torso.add(hemCap);
  // Kangaroo pocket: a thin rounded pad on the belly.
  const pocket = mesh(new RoundedBoxGeometry(0.24, 0.11, 0.03, 2, 0.012), M.hoodie, 'Pocket', false);
  pocket.position.set(0, 0.07, 0.172);
  pocket.rotation.x = -0.05;
  torso.add(pocket);
  // Chest print, wrapped on the hoodie's curve.
  const printBand = mesh(
    new THREE.CylinderGeometry(0.2535, 0.2535, 0.105, 16, 1, true, -0.48, 0.96),
    extra.print,
    'ChestPrint',
    false,
  );
  printBand.scale.set(1, 1, 0.7);
  printBand.position.y = 0.25;
  torso.add(printBand);

  // Folded hood: a soft collar ring plus the bunched hood resting on the back.
  const collar = mesh(new THREE.TorusGeometry(0.115, 0.045, 10, 24), M.hoodie, 'HoodCollar');
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1, 0.85, 1);
  collar.position.set(0, 0.5, -0.01);
  torso.add(collar);
  const hood = mesh(new THREE.SphereGeometry(0.13, 16, 10), M.hoodie, 'Hood');
  hood.scale.set(1.35, 0.7, 0.75);
  hood.position.set(0, 0.47, -0.13);
  torso.add(hood);
  for (const side of [-1, 1] as const) {
    const string = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6), extra.lace, 'Drawstring', false);
    string.position.set(side * 0.045, 0.4, 0.15);
    string.rotation.x = 0.28;
    torso.add(string);
    const tip = mesh(new THREE.SphereGeometry(0.013, 6, 4), extra.lace, 'DrawstringTip', false);
    tip.position.set(side * 0.045, 0.32, 0.172);
    torso.add(tip);
  }

  // Backpack on −Z with straps over the shoulders.
  const pack = mesh(new RoundedBoxGeometry(0.34, 0.38, 0.15, 3, 0.05), M.backpack, 'Backpack');
  pack.position.set(0, 0.24, -0.235);
  torso.add(pack);
  const packPocket = mesh(new RoundedBoxGeometry(0.24, 0.15, 0.06, 2, 0.025), extra.packTrim, 'BackpackPocket');
  packPocket.position.set(0, 0.15, -0.315);
  torso.add(packPocket);
  const packHandle = mesh(new THREE.TorusGeometry(0.035, 0.01, 6, 12, Math.PI), extra.packTrim, 'BackpackHandle', false);
  packHandle.position.set(0, 0.43, -0.235);
  torso.add(packHandle);
  for (const side of [-1, 1] as const) {
    const strap = mesh(new RoundedBoxGeometry(0.042, 0.17, 0.022, 2, 0.01), M.backpack, 'Strap', false);
    strap.position.set(side * 0.135, 0.36, 0.17);
    strap.rotation.set(-0.12, 0, side * -0.05);
    torso.add(strap);
    const over = mesh(new THREE.TorusGeometry(0.11, 0.016, 6, 12, Math.PI * 0.9), M.backpack, 'StrapOver', false);
    over.rotation.set(0, Math.PI / 2, 0);
    over.position.set(side * 0.13, 0.43, -0.03);
    torso.add(over);
  }

  // ---- Head: big and round ----
  const neck = mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.08, 12), M.skin, 'Neck', false);
  neck.position.y = 0.53;
  torso.add(neck);
  const head = new THREE.Group();
  head.position.y = 0.72; // head centre at 1.46
  torso.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.2, 28, 20), M.skin, 'HeadMesh');
  skull.scale.set(1, 1.02, 0.97);
  head.add(skull);
  for (const side of [-1, 1] as const) {
    const ear = mesh(new THREE.SphereGeometry(0.04, 10, 8), M.skin, 'Ear', false);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(side * 0.198, -0.005, -0.01);
    head.add(ear);
  }
  // Hair: a rounded mop over the crown and back with a soft fringe.
  const hairCap = mesh(
    new THREE.SphereGeometry(0.214, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.6),
    M.hair,
    'Hair',
  );
  hairCap.rotation.x = -0.5;
  hairCap.position.set(0, 0.012, -0.012);
  head.add(hairCap);
  const crown = mesh(new THREE.SphereGeometry(0.17, 20, 12), M.hair, 'HairCrown', false);
  crown.scale.set(1.22, 0.8, 1.2);
  crown.position.set(0, 0.1, -0.01);
  head.add(crown);
  const fringe = mesh(new THREE.SphereGeometry(0.1, 16, 10), M.hair, 'Fringe', false);
  fringe.scale.set(1.6, 0.5, 0.5);
  fringe.position.set(0.025, 0.118, 0.148);
  fringe.rotation.set(0.75, 0, -0.16);
  head.add(fringe);
  for (const side of [-1, 1] as const) {
    const sideburn = mesh(new THREE.SphereGeometry(0.06, 10, 8), M.hair, 'Sideburn', false);
    sideburn.scale.set(0.45, 1, 0.9);
    sideburn.position.set(side * 0.182, 0.04, -0.03);
    head.add(sideburn);
  }

  // Face on +Z: simple dark eyes, brows, a small nose and mouth.
  const faceZ = 0.187;
  for (const side of [-1, 1] as const) {
    const eye = mesh(new THREE.SphereGeometry(0.021, 10, 8), M.eyeDark, 'EyePupil', false);
    eye.scale.set(0.85, 1.25, 0.5);
    eye.position.set(side * 0.066, 0.005, faceZ);
    head.add(eye);
    const glint = mesh(new THREE.SphereGeometry(0.006, 6, 4), extra.lace, 'EyeGlint', false);
    glint.position.set(side * 0.066 + 0.006, 0.014, faceZ + 0.009);
    head.add(glint);
    const brow = mesh(new RoundedBoxGeometry(0.05, 0.012, 0.012, 1, 0.005), M.hair, 'Brow', false);
    brow.position.set(side * 0.068, 0.058, faceZ - 0.006);
    brow.rotation.z = side * -0.12;
    head.add(brow);
  }
  const nose = mesh(new THREE.SphereGeometry(0.018, 10, 8), M.skin, 'Nose', false);
  nose.scale.set(1, 0.9, 0.8);
  nose.position.set(0, -0.03, faceZ + 0.012);
  head.add(nose);
  const mouth = mesh(
    new THREE.TorusGeometry(0.022, 0.0045, 4, 10, Math.PI),
    M.eyeDark,
    'Mouth',
    false,
  );
  mouth.rotation.z = Math.PI;
  mouth.position.set(0, -0.068, faceZ - 0.012);
  head.add(mouth);

  // ---- Arms: shoulder 0.4 up the torso, hanging slightly out ----
  const makeArm = (side: -1 | 1) => {
    const upper = new THREE.Group();
    upper.position.set(side * 0.255, 0.4, 0);
    upper.rotation.z = side * 0.1;
    torso.add(upper);
    const shoulder = mesh(new THREE.SphereGeometry(0.085, 14, 10), M.hoodie, 'Shoulder');
    upper.add(shoulder);
    const arm = mesh(new THREE.CapsuleGeometry(0.075, 0.13, 4, 12), M.hoodie, 'UpperArm');
    arm.position.y = -0.11;
    upper.add(arm);
    const lower = new THREE.Group();
    lower.position.y = -0.22;
    upper.add(lower);
    const forearm = mesh(new THREE.CapsuleGeometry(0.07, 0.1, 4, 12), M.hoodie, 'Forearm');
    forearm.position.y = -0.07;
    lower.add(forearm);
    const cuff = mesh(new THREE.CylinderGeometry(0.06, 0.058, 0.05, 12), extra.rib, 'SleeveCuff', false);
    cuff.position.y = -0.17;
    lower.add(cuff);
    const hand = mesh(new THREE.SphereGeometry(0.058, 12, 10), M.skin, 'Hand');
    hand.scale.set(0.85, 1, 0.9);
    hand.position.y = -0.225;
    lower.add(hand);
    return { upper, lower };
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  return {
    root,
    bodyVisible,
    head,
    torso,
    leftUpperArm: armL.upper,
    leftLowerArm: armL.lower,
    rightUpperArm: armR.upper,
    rightLowerArm: armR.lower,
    leftUpperLeg: legL.upper,
    leftLowerLeg: legL.lower,
    rightUpperLeg: legR.upper,
    rightLowerLeg: legR.lower,
    leftFoot: legL.foot,
    rightFoot: legR.foot,
    materials,
    height,
    gait: { hips, thigh: THIGH, shin: SHIN, ankleHeight: ANKLE_HEIGHT },
  };
}
