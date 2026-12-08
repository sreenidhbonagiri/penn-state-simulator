/** 'auto' steers resolution (and, if needed, the preset) from frame times. */
export type GraphicsQuality = 'auto' | 'low' | 'medium' | 'high';

export interface GameSettings {
  mouseSensitivity: number;
  cameraDistance: number;
  graphicsQuality: GraphicsQuality;
  showFps: boolean;
  /** Birdsong and breeze, 0..1. */
  ambienceVolume: number;
  ambienceMuted: boolean;
}

export const DEFAULT_SETTINGS: Readonly<GameSettings> = {
  mouseSensitivity: 0.0022,
  cameraDistance: 5.4,
  graphicsQuality: 'auto',
  showFps: false,
  ambienceVolume: 0.5,
  ambienceMuted: false,
};

/** Pre-polish default follow distance still present in many v1 payloads. */
export const LEGACY_DEFAULT_CAMERA_DISTANCE = 11;

const STORAGE_KEY_V1 = 'penn-state-simulator-settings-v1';
const STORAGE_KEY_V2 = 'penn-state-simulator-settings-v2';

const CAMERA_DISTANCE_MIN = 2.2;
const CAMERA_DISTANCE_MAX = 14;

export function normalizeSettings(
  parsed: Partial<GameSettings>,
  options?: { migrateLegacyDefaultZoom?: boolean },
): GameSettings {
  let cameraDistance = Number(
    parsed.cameraDistance ?? DEFAULT_SETTINGS.cameraDistance,
  );
  // Only remap the old default when reading a v1 payload. A deliberate v2 save
  // of 11 must round-trip as 11.
  if (
    options?.migrateLegacyDefaultZoom &&
    cameraDistance === LEGACY_DEFAULT_CAMERA_DISTANCE
  ) {
    cameraDistance = DEFAULT_SETTINGS.cameraDistance;
  }

  return {
    mouseSensitivity: clamp(
      Number(parsed.mouseSensitivity ?? DEFAULT_SETTINGS.mouseSensitivity),
      0.0005,
      0.008,
    ),
    cameraDistance: clamp(
      cameraDistance,
      CAMERA_DISTANCE_MIN,
      CAMERA_DISTANCE_MAX,
    ),
    graphicsQuality:
      parsed.graphicsQuality === 'auto' ||
      parsed.graphicsQuality === 'low' ||
      parsed.graphicsQuality === 'medium' ||
      parsed.graphicsQuality === 'high'
        ? parsed.graphicsQuality
        : DEFAULT_SETTINGS.graphicsQuality,
    showFps: Boolean(parsed.showFps ?? DEFAULT_SETTINGS.showFps),
    ambienceVolume: clamp(Number(parsed.ambienceVolume ?? DEFAULT_SETTINGS.ambienceVolume), 0, 1),
    ambienceMuted: Boolean(parsed.ambienceMuted ?? DEFAULT_SETTINGS.ambienceMuted),
  };
}

/**
 * Prefer v2. Fall back to v1 when v2 is missing so sensitivity / quality / FPS
 * survive the camera-distance key bump. Migrated payloads are written to v2.
 */
export function loadSettings(
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): GameSettings {
  try {
    const v2Raw = storage.getItem(STORAGE_KEY_V2);
    const v1Raw = storage.getItem(STORAGE_KEY_V1);
    const raw = v2Raw ?? v1Raw;
    if (!raw) return { ...DEFAULT_SETTINGS };

    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    const migratingFromV1 = !v2Raw && Boolean(v1Raw);
    const settings = normalizeSettings(parsed, {
      migrateLegacyDefaultZoom: migratingFromV1,
    });

    if (migratingFromV1) {
      try {
        storage.setItem(STORAGE_KEY_V2, JSON.stringify(settings));
      } catch {
        // Ignore quota / private mode failures on migrate-write.
      }
    }

    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  settings: GameSettings,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  try {
    storage.setItem(STORAGE_KEY_V2, JSON.stringify(settings));
  } catch {
    // Ignore quota / private mode failures.
  }
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
