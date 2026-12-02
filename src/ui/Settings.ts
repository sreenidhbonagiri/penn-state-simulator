export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GameSettings {
  mouseSensitivity: number;
  cameraDistance: number;
  graphicsQuality: GraphicsQuality;
  showFps: boolean;
}

export const DEFAULT_SETTINGS: Readonly<GameSettings> = {
  mouseSensitivity: 0.0022,
  cameraDistance: 11,
  graphicsQuality: 'high',
  showFps: false,
};

const STORAGE_KEY = 'penn-state-simulator-settings-v1';

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      mouseSensitivity: clamp(
        Number(parsed.mouseSensitivity ?? DEFAULT_SETTINGS.mouseSensitivity),
        0.0005,
        0.008,
      ),
      cameraDistance: clamp(
        Number(parsed.cameraDistance ?? DEFAULT_SETTINGS.cameraDistance),
        2.2,
        18,
      ),
      graphicsQuality:
        parsed.graphicsQuality === 'low' ||
        parsed.graphicsQuality === 'medium' ||
        parsed.graphicsQuality === 'high'
          ? parsed.graphicsQuality
          : DEFAULT_SETTINGS.graphicsQuality,
      showFps: Boolean(parsed.showFps ?? DEFAULT_SETTINGS.showFps),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / private mode failures.
  }
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
