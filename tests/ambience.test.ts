import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BirdScheduler,
  ambienceGain,
  birdActivity,
  makeBird,
  songNotes,
  windLevel,
  SONG_KINDS,
} from '../src/audio/ambienceModel';
import { rng } from '../src/game/npc/npcLooks';
import { DEFAULT_SETTINGS, loadSettings, normalizeSettings, saveSettings } from '../src/ui/Settings';

describe('ambience model', () => {
  it('birds are lively by day, taper through dusk and fall silent at night', () => {
    expect(birdActivity(40)).toBe(1);
    expect(birdActivity(10)).toBe(1);
    expect(birdActivity(2)).toBeGreaterThan(0.3);
    expect(birdActivity(2)).toBeLessThan(birdActivity(8));
    expect(birdActivity(-4)).toBeLessThan(0.1);
    expect(birdActivity(-8)).toBe(0);
    for (let e = -20; e < 40; e += 0.5) expect(birdActivity(e + 0.5)).toBeGreaterThanOrEqual(birdActivity(e));
    expect(windLevel(-30)).toBeLessThan(windLevel(30));
  });

  it('mute and zero volume are silent; volume follows a gentle curve', () => {
    expect(ambienceGain(0.8, true)).toBe(0);
    expect(ambienceGain(0, false)).toBe(0);
    expect(ambienceGain(1, false)).toBe(1);
    expect(ambienceGain(0.5, false)).toBeGreaterThan(0.25);
    expect(ambienceGain(0.5, false)).toBeLessThan(0.5);
  });

  it('every kind of song is in a bird range and no two songs are the same', () => {
    const rand = rng(3);
    for (const kind of SONG_KINDS) {
      const bird = makeBird(rand, 0, kind);
      const a = songNotes(bird, rand);
      const b = songNotes(bird, rand);
      expect(a.length).toBeGreaterThan(0);
      expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
      for (const n of [...a, ...b]) {
        for (const f of [n.f0, n.f1, n.fMid ?? n.f0]) {
          expect(f).toBeGreaterThan(1400);
          expect(f).toBeLessThan(9500);
        }
        expect(n.dur).toBeGreaterThan(0.015);
        expect(n.amp).toBeLessThanOrEqual(1);
      }
    }
  });

  it('by day: occasional songs with variety, gaps and quiet spells, never one bird three times running', () => {
    const s = new BirdScheduler(rng(11));
    const songs = s.plan(600, 1);
    const perMinute = songs.length / 10;
    expect(perMinute).toBeGreaterThan(6);
    expect(perMinute).toBeLessThan(30);
    const kinds = new Set(songs.map((e) => e.bird.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(4);
    const birds = new Set(songs.map((e) => e.bird.id));
    expect(birds.size).toBeGreaterThan(5); // the cast changes over time
    let longest = 0;
    for (let i = 1; i < songs.length; i++) {
      const prev = songs[i - 1]!;
      const gap = songs[i]!.at - (prev.at + prev.length);
      expect(gap).toBeGreaterThan(0.2); // songs never overlap
      longest = Math.max(longest, gap);
      if (i >= 2) {
        const same = songs[i]!.bird === prev.bird && prev.bird === songs[i - 2]!.bird;
        expect(same).toBe(false);
      }
      expect(JSON.stringify(songs[i]!.notes)).not.toBe(JSON.stringify(prev.notes));
    }
    expect(longest).toBeGreaterThan(7); // some lulls
  });

  it('at dusk fewer songs, at night none, and they come back in the morning', () => {
    const day = new BirdScheduler(rng(5)).plan(600, birdActivity(30)).length;
    const dusk = new BirdScheduler(rng(5)).plan(600, birdActivity(0)).length;
    expect(dusk).toBeLessThan(day * 0.75);
    expect(dusk).toBeGreaterThan(0);
    const s = new BirdScheduler(rng(5));
    expect(s.plan(600, birdActivity(-20))).toHaveLength(0);
    const morning = s.plan(700, birdActivity(20));
    expect(morning.length).toBeGreaterThan(3);
    expect(morning[0]!.at).toBeGreaterThanOrEqual(600);
  });
});

describe('ambience settings', () => {
  it('default on at half volume, clamped, and remembered across loads', () => {
    expect(DEFAULT_SETTINGS.ambienceVolume).toBe(0.5);
    expect(DEFAULT_SETTINGS.ambienceMuted).toBe(false);
    expect(normalizeSettings({ ambienceVolume: 3 }).ambienceVolume).toBe(1);
    expect(normalizeSettings({ ambienceVolume: -1 }).ambienceVolume).toBe(0);
    // An older save without the fields gets the defaults.
    expect(normalizeSettings({ showFps: true }).ambienceVolume).toBe(0.5);
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveSettings({ ...DEFAULT_SETTINGS, ambienceVolume: 0.2, ambienceMuted: true }, storage);
    const back = loadSettings(storage);
    expect(back.ambienceVolume).toBe(0.2);
    expect(back.ambienceMuted).toBe(true);
  });
});

// A minimal stand-in for Web Audio: counts contexts and looping sources.
class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; return this; }
  setTargetAtTime(v: number) { this.value = v; return this; }
  linearRampToValueAtTime(v: number) { this.value = v; return this; }
  exponentialRampToValueAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
}
class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  pan = new FakeParam();
  type = '';
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  connect<T>(n: T): T { return n; }
  disconnect() {}
  start() { if (this.loop) FakeContext.loops += 1; }
  stop() {}
}
class FakeContext {
  static made = 0;
  static loops = 0;
  state: 'running' | 'suspended' = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  constructor() { FakeContext.made += 1; }
  createGain() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createBufferSource() { return new FakeNode(); }
  createConvolver() { return new FakeNode(); }
  createStereoPanner() { return new FakeNode(); }
  createOscillator() { return new FakeNode(); }
  createBuffer(ch: number, len: number) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { getChannelData: (c: number) => data[c]! };
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
}

describe('ambience lifecycle', () => {
  beforeEach(() => {
    FakeContext.made = 0;
    FakeContext.loops = 0;
    vi.useFakeTimers();
    vi.stubGlobal('window', { AudioContext: FakeContext });
    vi.stubGlobal('document', { hidden: false, addEventListener: () => {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('play, pause, resume, title and play again keep one context and one breeze', async () => {
    const { CampusAmbience } = await import('../src/audio/CampusAmbience');
    const a = new CampusAmbience();
    a.setVolume(0.5, false);
    // Nothing before Play (no sound without a click).
    a.update();
    expect(a.stats().state).toBe('none');
    a.start();
    expect(a.stats().gain).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) {
      a.setActive(false); // pause / title
      expect(a.stats().gain).toBe(0);
      vi.advanceTimersByTime(800);
      expect(a.stats().state).toBe('suspended');
      a.setActive(true); // resume
      a.start(); // Play again from the title
      expect(a.stats().state).toBe('running');
    }
    expect(FakeContext.made).toBe(1);
    expect(FakeContext.loops).toBe(1);
    expect(a.stats().contexts).toBe(1);
  });

  it('mute silences and unmuting restores, without rebuilding', async () => {
    const { CampusAmbience } = await import('../src/audio/CampusAmbience');
    const a = new CampusAmbience();
    a.setVolume(0.6, false);
    a.start();
    const on = a.stats().gain;
    a.setVolume(0.6, true);
    expect(a.stats().gain).toBe(0);
    a.setVolume(0.6, false);
    expect(a.stats().gain).toBe(on);
    expect(FakeContext.made).toBe(1);
  });

  it('resuming quickly after pausing cancels the pending suspend', async () => {
    const { CampusAmbience } = await import('../src/audio/CampusAmbience');
    const a = new CampusAmbience();
    a.start();
    a.setActive(false);
    vi.advanceTimersByTime(300);
    a.setActive(true);
    vi.advanceTimersByTime(1000);
    expect(a.stats().state).toBe('running');
  });
});
