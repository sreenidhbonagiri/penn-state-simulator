/**
 * Campus ambience, the part that decides what plays and when (no Web Audio
 * here, so it is testable): how lively the birds are for the sun's height,
 * a small changing cast of birds each with its own kind of song, and a
 * scheduler that spaces their songs with quiet spells and the odd reply.
 *
 * Every song is drawn fresh from its bird's template with random variation,
 * so no two are identical; the sound itself is synthesised (original, no
 * recordings), see CampusAmbience.ts.
 */

export type SongKind = 'whistle' | 'warble' | 'trill' | 'chip' | 'slur';

export const SONG_KINDS: readonly SongKind[] = ['whistle', 'warble', 'trill', 'chip', 'slur'];

export interface Bird {
  id: number;
  kind: SongKind;
  /** Pitch multiplier for this individual (0.85-1.2). */
  pitch: number;
  /** Stereo position, -1 (left) to 1 (right). */
  pan: number;
  /** 0 near .. 1 far: quieter and duller with distance. */
  distance: number;
  /** Tempo multiplier for this individual. */
  tempo: number;
}

/** One whistle: a frequency glide (f0 -> optional fMid -> f1) with a level. */
export interface Note {
  /** Start, seconds from the song's start. */
  t: number;
  dur: number;
  f0: number;
  fMid?: number;
  f1: number;
  /** 0..1 */
  amp: number;
}

export interface SongEvent {
  /** Absolute start time (the audio clock). */
  at: number;
  bird: Bird;
  notes: Note[];
  /** Length of the song (s). */
  length: number;
}

type Rand = () => number;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * How lively the birds are, 0..1, from the sun's elevation (deg): full by
 * day, tapering through golden hour and dusk, silent once it is dark.
 */
export function birdActivity(sunElevationDeg: number): number {
  return smoothstep(-7, 9, sunElevationDeg);
}

/** Breeze level, 0..1: a little calmer at night. */
export function windLevel(sunElevationDeg: number): number {
  return 0.7 + 0.3 * smoothstep(-10, 10, sunElevationDeg);
}

/** Output gain for the player's setting (a gentle curve; 0 when muted). */
export function ambienceGain(volume: number, muted: boolean): number {
  if (muted || !(volume > 0)) return 0;
  return Math.min(1, volume) ** 1.6;
}

/** A new individual of a random kind somewhere around the listener. */
export function makeBird(rand: Rand, id: number, kind?: SongKind): Bird {
  return {
    id,
    kind: kind ?? SONG_KINDS[Math.floor(rand() * SONG_KINDS.length)]!,
    pitch: 0.85 + rand() * 0.35,
    pan: (rand() * 2 - 1) * 0.9,
    distance: rand() ** 0.8,
    tempo: 0.85 + rand() * 0.3,
  };
}

const between = (rand: Rand, a: number, b: number): number => a + (b - a) * rand();

/** One song for `bird`, freshly varied. */
export function songNotes(bird: Bird, rand: Rand): Note[] {
  const p = bird.pitch * between(rand, 0.96, 1.04);
  const k = 1 / bird.tempo;
  const notes: Note[] = [];
  let t = 0;
  switch (bird.kind) {
    case 'whistle': {
      // Clear two- or three-note whistle, each step lower ("fee-bee").
      const steps = rand() < 0.75 ? 2 : 3;
      let f = between(rand, 3700, 4100) * p;
      for (let i = 0; i < steps; i++) {
        const dur = between(rand, 0.26, 0.38) * k;
        notes.push({ t, dur, f0: f, f1: f * between(rand, 0.97, 0.995), amp: i === 0 ? 0.75 : 0.65 });
        t += dur + between(rand, 0.04, 0.09) * k;
        f *= between(rand, 0.84, 0.9);
      }
      break;
    }
    case 'warble': {
      // A caroling phrase of short up-and-down notes.
      const n = 3 + Math.floor(rand() * 5);
      for (let i = 0; i < n; i++) {
        const dur = between(rand, 0.1, 0.22) * k;
        const f0 = between(rand, 2200, 3300) * p;
        const f1 = f0 * between(rand, 0.82, 1.22);
        notes.push({ t, dur, f0, fMid: Math.max(f0, f1) * between(rand, 1.05, 1.18), f1, amp: between(rand, 0.45, 0.75) });
        t += dur + between(rand, 0.05, 0.14) * k;
      }
      break;
    }
    case 'trill': {
      // A fast run of identical chirps, slightly falling or rising.
      const n = 8 + Math.floor(rand() * 11);
      const rate = between(rand, 13, 20) * bird.tempo;
      const drift = between(rand, -0.12, 0.08);
      const crescendo = rand() < 0.5;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const f0 = 5200 * p * (1 + drift * u);
        notes.push({ t, dur: 0.034, f0, f1: f0 * 0.72, amp: 0.35 + 0.35 * (crescendo ? u : 1 - u * 0.6) });
        t += 1 / rate;
      }
      break;
    }
    case 'chip': {
      // One to three sharp chips.
      const n = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i++) {
        const f0 = between(rand, 6000, 7000) * p;
        notes.push({ t, dur: between(rand, 0.022, 0.04), f0, f1: f0 * 0.72, amp: between(rand, 0.45, 0.6) });
        t += between(rand, 0.15, 0.42) * k;
      }
      break;
    }
    case 'slur': {
      // Repeated down-slurred whistles ("cheer cheer cheer"), sometimes a tail.
      const n = 3 + Math.floor(rand() * 4);
      const f0 = between(rand, 3600, 4200) * p;
      const f1 = between(rand, 1800, 2200) * p;
      for (let i = 0; i < n; i++) {
        const dur = between(rand, 0.16, 0.24) * k;
        notes.push({ t, dur, f0: f0 * between(rand, 0.98, 1.02), f1, amp: between(rand, 0.55, 0.7) });
        t += dur + between(rand, 0.08, 0.12) * k;
      }
      if (rand() < 0.4) {
        for (let i = 0; i < 4; i++) {
          notes.push({ t, dur: 0.05, f0: 3000 * p, f1: 2300 * p, amp: 0.45 });
          t += 0.09 * k;
        }
      }
      break;
    }
  }
  return notes;
}

export function songLength(notes: readonly Note[]): number {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.t + n.dur);
  return end;
}

/** Birds within earshot at once. */
export const CAST_SIZE = 5;

/**
 * Plans songs on the audio clock. Call `plan(until, activity)` as time goes
 * on; it returns the songs that start before `until`.
 */
export class BirdScheduler {
  readonly birds: Bird[] = [];
  private nextAt: number;
  private nextId = 0;
  private last: Bird | null = null;
  private sinceSwap = 0;

  constructor(
    private readonly rand: Rand,
    start = 0,
  ) {
    for (let i = 0; i < CAST_SIZE; i++) this.birds.push(makeBird(rand, this.nextId++));
    // Ensure some variety of kinds in the first cast.
    this.birds[0]!.kind = 'whistle';
    this.birds[1]!.kind = 'warble';
    this.nextAt = start + 0.5 + rand() * 2;
  }

  /** Songs starting before `until` at this liveliness (0 = silent). */
  plan(until: number, activity: number): SongEvent[] {
    const out: SongEvent[] = [];
    if (activity < 0.03) {
      // Night: nobody sings; pick up a moment after the birds wake.
      if (this.nextAt < until) this.nextAt = until + this.rand() * 3;
      return out;
    }
    while (this.nextAt < until) {
      const bird = this.pick();
      const notes = songNotes(bird, this.rand);
      const length = songLength(notes);
      out.push({ at: this.nextAt, bird, notes, length });
      this.last = bird;
      this.nextAt += length + this.gap(activity);
      if (++this.sinceSwap >= 8 && this.rand() < 0.35) this.swap();
    }
    return out;
  }

  private pick(): Bird {
    // Mostly someone other than the last singer; sometimes the same bird
    // sings again (as real ones do), never three times running.
    const others = this.birds.filter((b) => b !== this.last);
    if (this.last && this.rand() < 0.25 && this.birds.includes(this.last) && !this.repeated) {
      this.repeated = true;
      return this.last;
    }
    this.repeated = false;
    return others[Math.floor(this.rand() * others.length)]!;
  }

  private repeated = false;

  /** Silence after a song: shorter when lively, with replies and quiet spells. */
  private gap(activity: number): number {
    const r = this.rand();
    if (r < 0.2) return between(this.rand, 0.25, 1.1); // a quick reply
    if (r > 0.88) return between(this.rand, 7, 16) / Math.sqrt(activity); // a lull
    const mean = 2.2 / activity;
    return Math.min(30, 0.6 + -Math.log(1 - this.rand() * 0.999) * mean);
  }

  /** One bird leaves and a new one arrives, so the cast keeps changing. */
  private swap(): void {
    this.sinceSwap = 0;
    const i = Math.floor(this.rand() * this.birds.length);
    this.birds[i] = makeBird(this.rand, this.nextId++);
  }
}
