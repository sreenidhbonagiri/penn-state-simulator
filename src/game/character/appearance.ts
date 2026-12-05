import * as THREE from 'three';
import type { CharacterRig } from './CharacterModel';

/**
 * The student's look: a few colour choices, saved to localStorage. Applies to
 * the procedural stylized student (the default avatar) by recolouring its
 * materials, so changing the look costs nothing at runtime.
 */

export interface Swatch {
  label: string;
  color: number;
}

export const LOOK_OPTIONS = {
  skin: [
    { label: 'Porcelain', color: 0xf1cfb4 },
    { label: 'Light', color: 0xe0b08c },
    { label: 'Tan', color: 0xc58c62 },
    { label: 'Olive', color: 0xa87a4f },
    { label: 'Brown', color: 0x7d5234 },
    { label: 'Deep', color: 0x4f3121 },
  ],
  hair: [
    { label: 'Black', color: 0x16110d },
    { label: 'Dark brown', color: 0x2b1d14 },
    { label: 'Chestnut', color: 0x5a3720 },
    { label: 'Auburn', color: 0x7a3b1f },
    { label: 'Blond', color: 0xc49a5a },
    { label: 'Grey', color: 0x9a968f },
  ],
  hoodie: [
    { label: 'Nittany navy', color: 0x0f2348 },
    { label: 'Beaver blue', color: 0x1e407c },
    { label: 'Heather grey', color: 0x8a8d92 },
    { label: 'White', color: 0xeeeeea },
    { label: 'Pine', color: 0x2c4a36 },
    { label: 'Charcoal', color: 0x2c2e33 },
  ],
  pants: [
    { label: 'Dark denim', color: 0x1d2433 },
    { label: 'Mid denim', color: 0x3e5576 },
    { label: 'Khaki', color: 0xb19d78 },
    { label: 'Black', color: 0x18191c },
    { label: 'Grey', color: 0x5d6067 },
  ],
  shoes: [
    { label: 'White', color: 0xf4f3ef },
    { label: 'Black', color: 0x1b1b1e },
    { label: 'Navy', color: 0x17264a },
    { label: 'Tan', color: 0xa8825a },
  ],
} satisfies Record<string, Swatch[]>;

export type LookPart = keyof typeof LOOK_OPTIONS;
export type Look = Record<LookPart, number>;

export const LOOK_PARTS: LookPart[] = ['skin', 'hair', 'hoodie', 'pants', 'shoes'];
export const DEFAULT_LOOK: Readonly<Look> = { skin: 1, hair: 1, hoodie: 0, pants: 0, shoes: 0 };

const STORAGE_KEY = 'penn-state-simulator-look-v1';

/** Clamp each choice to a valid index (bad or missing values fall back). */
export function normalizeLook(raw: Partial<Record<string, unknown>> | null | undefined): Look {
  const out = { ...DEFAULT_LOOK };
  for (const part of LOOK_PARTS) {
    const v = Number(raw?.[part]);
    if (Number.isInteger(v) && v >= 0 && v < LOOK_OPTIONS[part].length) out[part] = v;
  }
  return out;
}

export function loadLook(storage: Pick<Storage, 'getItem'> = localStorage): Look {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return normalizeLook(raw ? (JSON.parse(raw) as Record<string, unknown>) : null);
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

export function saveLook(look: Look, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(look));
  } catch {
    // Private mode / quota: the look still applies for this visit.
  }
}

const _c = new THREE.Color();

/** Recolour a procedural rig. The chest print turns navy on light hoodies. */
export function applyLook(rig: CharacterRig, look: Look): void {
  const m = rig.materials;
  m.skin.color.setHex(LOOK_OPTIONS.skin[look.skin]!.color);
  m.hair.color.setHex(LOOK_OPTIONS.hair[look.hair]!.color);
  const hoodie = LOOK_OPTIONS.hoodie[look.hoodie]!.color;
  m.hoodie.color.setHex(hoodie);
  m.hoodieAccent.color.setHex(hoodie).multiplyScalar(0.72);
  m.pants.color.setHex(LOOK_OPTIONS.pants[look.pants]!.color);
  m.shoes.color.setHex(LOOK_OPTIONS.shoes[look.shoes]!.color);
  const print = rig.root.getObjectByName('ChestPrint') as THREE.Mesh | undefined;
  const printMat = print?.material as THREE.MeshStandardMaterial | undefined;
  if (printMat) {
    const light = _c.setHex(hoodie).getHSL({ h: 0, s: 0, l: 0 }).l > 0.5;
    printMat.color.setHex(light ? 0x1b2c55 : 0xffffff);
  }
}
