/**
 * How each NPC student looks. Every NPC is the player's own MakeHuman student
 * (same body, rig, clothes and clips), so the crowd and the player read as one
 * cast; they differ in skin and hair tone, hoodie colour and print, trousers,
 * shoes, height and build, and whether they carry a backpack (and its colour).
 *
 * `body` names the base model: 'm' (student-mh.glb, the player's) or 'f'
 * (student-mh-f.glb: the same outfit on a female MakeHuman body). The crowd
 * picks from whatever bodies are loaded.
 */

export type NpcBody = 'm' | 'f';

export interface NpcLook {
  body: NpcBody;
  skin: number;
  hair: number;
  hoodie: number;
  /** "PENN STATE" across the chest. */
  print: boolean;
  pants: number;
  shoes: number;
  backpack: number | null;
  /** Standing height (m). */
  height: number;
  /** Shoulder-to-hip breadth relative to the base build. */
  build: number;
}

/** Skin tones (sRGB), spread across the campus population. */
export const NPC_SKIN = [0xf1cfb4, 0xe8bd9b, 0xe0b08c, 0xd29d76, 0xc58c62, 0xa87a4f, 0x8f6440, 0x7d5234, 0x5f3c26, 0x4f3121];
export const NPC_HAIR = [0x16110d, 0x16110d, 0x2b1d14, 0x2b1d14, 0x3d2817, 0x5a3720, 0x7a3b1f, 0xa47a45, 0xc49a5a, 0x8a8178];
/** Hoodies: Penn State blues and whites most, then everyday colours. */
export const NPC_HOODIE = [
  0x0f2348, 0x0f2348, 0x1e407c, 0x1e407c, 0xeeeeea, 0x8a8d92, 0x8a8d92, 0x2c2e33, 0x2c4a36, 0x6b2a2a, 0xb8a27a, 0x3b5f8a, 0x5c4b6e,
  0xd7d2c4,
];
export const NPC_PANTS = [0x1d2433, 0x1d2433, 0x3e5576, 0x3e5576, 0x5b7393, 0xb19d78, 0x18191c, 0x5d6067, 0x4a4d3a];
export const NPC_SHOES = [0xf4f3ef, 0xf4f3ef, 0x1b1b1e, 0x17264a, 0xa8825a, 0x8a8d92, 0x7a2a26];
export const NPC_PACK = [0x1b1d22, 0x1b1d22, 0x2a3a5c, 0x4a4f57, 0x6b2a2a, 0x2f4a3a, 0x8c6a3f, 0x0f2348];

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

/** A look for seed `seed`, on one of the loaded `bodies`. */
export function npcLook(seed: number, bodies: readonly NpcBody[] = ['m']): NpcLook {
  const r = rng(seed * 2654435761);
  const body = pick(r, bodies.length ? bodies : (['m'] as const));
  const skin = Math.floor(r() * NPC_SKIN.length);
  // Darker skin, darker hair mostly; any hair on lighter skin.
  const hairPool = skin >= 6 ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const hair = pick(r, hairPool);
  const hoodie = Math.floor(r() * NPC_HOODIE.length);
  const print = r() < 0.4;
  const pants = Math.floor(r() * NPC_PANTS.length);
  const shoes = Math.floor(r() * NPC_SHOES.length);
  const backpack = r() < 0.7 ? Math.floor(r() * NPC_PACK.length) : null;
  // Heights: men 1.66-1.90 m, women 1.55-1.76 m (roughly the middle 90%).
  const h = (r() + r() + r()) / 3;
  const height = body === 'f' ? 1.55 + h * 0.21 : 1.66 + h * 0.24;
  const build = 0.94 + r() * 0.12;
  return { body, skin, hair, hoodie, print, pants, shoes, backpack, height, build };
}

/**
 * Walking speed (m/s) for a look, in proportion to height: stride length
 * follows leg length, so the walk clip plays at the same rate on every body
 * and the feet stay planted (women's legs are shorter for their height).
 */
export function npcWalkSpeed(look: NpcLook, r: () => number): number {
  const base = 1.12 + r() * 0.3;
  return base * (look.height / 1.72);
}
