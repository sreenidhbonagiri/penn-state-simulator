import {
  BirdScheduler,
  ambienceGain,
  birdActivity,
  windLevel,
  type SongEvent,
} from './ambienceModel';

/**
 * Quiet outdoor ambience: a soft breeze with leaf rustle under occasional
 * birdsong that follows the sun (lively by day, tapering at dusk, silent at
 * night). Everything is synthesised with Web Audio at run time: original
 * sound, no recordings or downloads, and never the same loop twice.
 *
 * One AudioContext and one graph for the page's life, so pausing, resuming
 * and going back to the title can never stack a second track: inactive, the
 * output fades out and the context is suspended.
 */

/** Everything audible, built once on a context (live or offline). */
export interface AmbienceGraph {
  master: GainNode;
  /** Schedule birds and gusts up to `until` (s, on the context clock). */
  schedule(until: number, sunElevationDeg: number): void;
  /** Songs scheduled so far. */
  songs: number;
  /** Looping noise sources started (always 1). */
  beds: number;
}

const BIRD_BUS = 0.22;
const WIND_BED = 0.11;
const RUSTLE = 0.025;
const OUTPUT = 0.8;

function noiseBuffer(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    // Pinkish noise (Paul Kellet's economy filter) for a softer bed.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
    }
    // Crossfade the end into the start so the loop has no click.
    const fade = Math.floor(ctx.sampleRate * 0.25);
    for (let i = 0; i < fade; i++) {
      const u = i / fade;
      d[i] = d[i]! * u + d[len - fade + i]! * (1 - u);
    }
  }
  return buf;
}

/** A short open-air reflection tail for the birds (generated, not sampled). */
function airImpulse(ctx: BaseAudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 1.4);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      lp += (Math.random() * 2 - 1 - lp) * 0.35; // dull the tail
      d[i] = lp * Math.exp(-t * 4.2) * (t < 0.012 ? t / 0.012 : 1);
    }
  }
  return buf;
}

export function buildAmbienceGraph(ctx: BaseAudioContext, rand: () => number): AmbienceGraph {
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  // Breeze: looping pink noise through a moving low-pass, plus a thin
  // high band for leaves that swells with the gusts.
  const bed = ctx.createBufferSource();
  bed.buffer = noiseBuffer(ctx, 11, Math.floor(rand() * 1e9));
  bed.loop = true;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 480;
  low.Q.value = 0.6;
  const high = ctx.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.value = 70;
  const wind = ctx.createGain();
  wind.gain.value = WIND_BED;
  const leafBand = ctx.createBiquadFilter();
  leafBand.type = 'bandpass';
  leafBand.frequency.value = 2400;
  leafBand.Q.value = 0.5;
  const leaves = ctx.createGain();
  leaves.gain.value = RUSTLE * 0.5;
  bed.connect(low).connect(high).connect(wind).connect(master);
  bed.connect(leafBand).connect(leaves).connect(master);
  bed.start();

  // Birds: dry plus a little air.
  const birds = ctx.createGain();
  birds.gain.value = BIRD_BUS;
  const air = ctx.createConvolver();
  air.buffer = airImpulse(ctx);
  const airWet = ctx.createGain();
  airWet.gain.value = 0.35;
  birds.connect(master);
  birds.connect(air).connect(airWet).connect(master);

  const scheduler = new BirdScheduler(rand, ctx.currentTime);
  let nextGust = ctx.currentTime;

  const graph: AmbienceGraph = {
    master,
    songs: 0,
    beds: 1,
    schedule(until, elevation) {
      const level = windLevel(elevation);
      while (nextGust < until) {
        // Drift towards a new breeze strength every few seconds.
        const g = 0.5 + 0.7 * rand() ** 1.6;
        const tc = 1.2 + rand() * 2;
        const at = Math.max(nextGust, ctx.currentTime);
        wind.gain.setTargetAtTime(WIND_BED * level * g, at, tc);
        low.frequency.setTargetAtTime(300 + 420 * g, at, tc);
        leaves.gain.setTargetAtTime(RUSTLE * level * Math.max(0, g - 0.45) * 1.6, at, tc);
        nextGust += 2.5 + rand() * 5.5;
      }
      for (const ev of scheduler.plan(until, birdActivity(elevation))) {
        playSong(ctx, birds, ev);
        graph.songs += 1;
      }
    },
  };
  return graph;
}

/** Sing one song: sine whistles with a touch of overtone, placed in space. */
function playSong(ctx: BaseAudioContext, dest: AudioNode, ev: SongEvent): void {
  const start = Math.max(ev.at, ctx.currentTime + 0.02);
  const pan = ctx.createStereoPanner();
  pan.pan.value = ev.bird.pan;
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 9000 - 5500 * ev.bird.distance;
  const level = ctx.createGain();
  level.gain.value = 1 - 0.7 * ev.bird.distance;
  tone.connect(pan).connect(level).connect(dest);
  let left = ev.notes.length;
  for (const n of ev.notes) {
    const t0 = start + n.t;
    const t1 = t0 + n.dur;
    const env = ctx.createGain();
    const attack = Math.min(0.012, n.dur * 0.25);
    const release = Math.min(0.03, n.dur * 0.35);
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(n.amp, t0 + attack);
    env.gain.setValueAtTime(n.amp, Math.max(t0 + attack, t1 - release));
    env.gain.linearRampToValueAtTime(0, t1);
    env.connect(tone);
    for (const [mult, amp] of [
      [1, 1],
      [2, 0.07],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f = osc.frequency;
      f.setValueAtTime(n.f0 * mult, t0);
      if (n.fMid) {
        f.exponentialRampToValueAtTime(n.fMid * mult, t0 + n.dur * 0.5);
        f.exponentialRampToValueAtTime(n.f1 * mult, t1);
      } else {
        f.exponentialRampToValueAtTime(n.f1 * mult, t1);
      }
      const g = ctx.createGain();
      g.gain.value = amp;
      osc.connect(g).connect(env);
      osc.start(t0);
      osc.stop(t1 + 0.01);
      if (mult === 1) {
        osc.onended = () => {
          env.disconnect();
          if (--left === 0) tone.disconnect();
        };
      }
    }
  }
}

export interface AmbienceStats {
  state: AudioContextState | 'none';
  active: boolean;
  contexts: number;
  beds: number;
  songs: number;
  gain: number;
  /** The level the output is heading for (0 while paused or muted). */
  target: number;
  activity: number;
}

/** The live ambience for the game: start on Play, then follow the screen. */
export class CampusAmbience {
  private ctx: AudioContext | null = null;
  private graph: AmbienceGraph | null = null;
  private active = false;
  private volume = 0.5;
  private muted = false;
  private elevation = 30;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private contexts = 0;
  private target = 0;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this.sync());
      // Some browsers (iOS Safari) only let a context resume inside a tap: on
      // the first touch or click after coming back, try again.
      const unlock = (): void => {
        if (this.ctx && this.active && !document.hidden && this.ctx.state !== 'running') this.sync();
      };
      document.addEventListener('pointerdown', unlock, { passive: true });
      document.addEventListener('touchend', unlock, { passive: true });
    }
  }

  /**
   * Create the audio on the first Play (browsers allow sound only after a
   * click), then activate. Safe to call again: nothing is rebuilt.
   */
  start(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.contexts += 1;
      this.graph = buildAmbienceGraph(this.ctx, Math.random);
    }
    this.active = true;
    this.sync();
  }

  /** Audible only while playing; otherwise fade out and suspend. */
  setActive(on: boolean): void {
    if (this.active === on) return;
    this.active = on;
    this.sync();
  }

  setVolume(volume: number, muted: boolean): void {
    this.volume = volume;
    this.muted = muted;
    this.sync();
  }

  /** The sun's elevation (deg) from the game's lighting. */
  setSunElevation(deg: number): void {
    this.elevation = deg;
  }

  /** Per frame: keep birds and breeze scheduled a little ahead. */
  update(): void {
    const ctx = this.ctx;
    if (!ctx || !this.graph || !this.active || ctx.state !== 'running') return;
    this.graph.schedule(ctx.currentTime + 0.5, this.elevation);
  }

  stats(): AmbienceStats {
    return {
      state: this.ctx?.state ?? 'none',
      active: this.active,
      contexts: this.contexts,
      beds: this.graph?.beds ?? 0,
      songs: this.graph?.songs ?? 0,
      gain: this.graph ? Number(this.graph.master.gain.value.toFixed(3)) : 0,
      target: Number(this.target.toFixed(3)),
      activity: Number(birdActivity(this.elevation).toFixed(2)),
    };
  }

  private sync(): void {
    const ctx = this.ctx;
    const graph = this.graph;
    if (!ctx || !graph) return;
    const audible = this.active && !document.hidden;
    const target = audible ? ambienceGain(this.volume, this.muted) * OUTPUT : 0;
    this.target = target;
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (audible) {
      // iOS reports 'interrupted' after a call or a trip to the home screen.
      if (ctx.state !== 'running') void ctx.resume();
      graph.master.gain.cancelScheduledValues(ctx.currentTime);
      graph.master.gain.setTargetAtTime(target, ctx.currentTime, 0.35);
    } else {
      graph.master.gain.cancelScheduledValues(ctx.currentTime);
      graph.master.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      // Once faded, stop the clock (no CPU, nothing piles up).
      this.suspendTimer = setTimeout(() => {
        this.suspendTimer = null;
        if (!(this.active && !document.hidden) && ctx.state === 'running') void ctx.suspend();
      }, 700);
    }
  }
}

/**
 * Render `seconds` of ambience offline (for checks and listening samples):
 * 16-bit stereo WAV bytes at full volume.
 */
export async function renderAmbienceWav(seconds: number, sunElevationDeg: number, seed = 1): Promise<ArrayBuffer> {
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, Math.floor(rate * seconds), rate);
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const graph = buildAmbienceGraph(ctx, rand);
  graph.master.gain.value = ambienceGain(1, false) * OUTPUT;
  graph.schedule(seconds, sunElevationDeg);
  const buf = await ctx.startRendering();
  return encodeWav(buf);
}

function encodeWav(buf: AudioBuffer): ArrayBuffer {
  const ch = buf.numberOfChannels;
  const n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c]![i]!));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return out.buffer;
}
