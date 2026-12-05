/**
 * Auto graphics: steer the render scale from real frame times to hold ~60
 * fps, and only step the preset down (or back up) when resolution alone
 * cannot. Pure logic: feed it frame times, apply what it returns.
 *
 * Frame times are vsync-capped, so "fast enough" means meeting the display's
 * refresh; a step up is tried only after a calm spell, and a level that was
 * too slow is not retried for a while (no oscillation).
 */

export type Preset = 'low' | 'medium' | 'high';

export interface AutoState {
  preset: Preset;
  /** Fraction of the preset's pixel ratio (0.6 .. 1). */
  scale: number;
}

export const AUTO_MIN_SCALE = 0.6;
const STEP = 0.1;
/** Average frame time above this is too slow (ms). */
const SLOW_MS = 19;
/** At or under this counts as holding 60 fps (ms). */
const OK_MS = 17.4;
const WINDOW_S = 1;
const CALM_WINDOWS_TO_STEP_UP = 4;
const RETRY_AFTER_S = 25;
const PRESETS: Preset[] = ['low', 'medium', 'high'];

export class AutoQuality {
  state: AutoState;
  private sum = 0;
  private frames = 0;
  private windowTime = 0;
  private calm = 0;
  private clock = 0;
  /** Levels found too slow, with the time they may be tried again. */
  private readonly blocked = new Map<string, number>();

  constructor(initial: AutoState = { preset: 'high', scale: 1 }) {
    this.state = { ...initial };
  }

  /**
   * Add one frame (seconds). Returns the new state when it changed, else
   * null. Frames longer than 0.25 s (tab switch, hitch) are ignored.
   */
  update(dt: number): AutoState | null {
    if (!(dt > 0) || dt > 0.25) return null;
    this.clock += dt;
    this.sum += dt * 1000;
    this.frames += 1;
    this.windowTime += dt;
    if (this.windowTime < WINDOW_S) return null;
    const avg = this.sum / this.frames;
    this.sum = 0;
    this.frames = 0;
    this.windowTime = 0;

    if (avg > SLOW_MS) {
      this.calm = 0;
      this.block(this.state);
      return this.stepDown();
    }
    if (avg <= OK_MS) {
      this.calm += 1;
      if (this.calm >= CALM_WINDOWS_TO_STEP_UP) {
        this.calm = 0;
        return this.stepUp();
      }
    } else {
      this.calm = 0;
    }
    return null;
  }

  private key(s: AutoState): string {
    return `${s.preset}:${s.scale.toFixed(2)}`;
  }

  private block(s: AutoState): void {
    this.blocked.set(this.key(s), this.clock + RETRY_AFTER_S);
  }

  private allowed(s: AutoState): boolean {
    const until = this.blocked.get(this.key(s));
    return until === undefined || this.clock >= until;
  }

  private stepDown(): AutoState | null {
    const { preset, scale } = this.state;
    if (scale - STEP >= AUTO_MIN_SCALE - 1e-6) {
      this.state = { preset, scale: round(scale - STEP) };
      return { ...this.state };
    }
    const i = PRESETS.indexOf(preset);
    if (i > 0) {
      // A cheaper preset at full scale costs less than this one at minimum.
      this.state = { preset: PRESETS[i - 1]!, scale: 0.8 };
      return { ...this.state };
    }
    return null;
  }

  private stepUp(): AutoState | null {
    const { preset, scale } = this.state;
    let next: AutoState | null = null;
    if (scale + STEP <= 1 + 1e-6) next = { preset, scale: round(scale + STEP) };
    else {
      const i = PRESETS.indexOf(preset);
      if (i < PRESETS.length - 1) next = { preset: PRESETS[i + 1]!, scale: AUTO_MIN_SCALE + 0.1 };
    }
    if (!next || !this.allowed(next)) return null;
    this.state = next;
    return { ...this.state };
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

const STORAGE_KEY = 'penn-state-simulator-auto-quality-v1';

export function loadAutoState(storage: Pick<Storage, 'getItem'> = localStorage): AutoState {
  try {
    const raw = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null') as Partial<AutoState> | null;
    const preset = PRESETS.includes(raw?.preset as Preset) ? (raw!.preset as Preset) : 'high';
    const scale = Number(raw?.scale);
    return { preset, scale: scale >= AUTO_MIN_SCALE && scale <= 1 ? scale : 1 };
  } catch {
    return { preset: 'high', scale: 1 };
  }
}

export function saveAutoState(state: AutoState, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}
