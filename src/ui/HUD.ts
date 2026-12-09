import {
  DEFAULT_SETTINGS,
  type GameSettings,
  type GraphicsQuality,
} from './Settings';
import {
  LOOK_OPTIONS,
  LOOK_PARTS,
  DEFAULT_LOOK,
  type Look,
  type LookPart,
} from '../game/character/appearance';

export type GameScreen =
  | 'loading'
  | 'title'
  | 'customize'
  | 'playing'
  | 'paused'
  | 'settings'
  | 'error';

export interface HUDHandlers {
  onPlay: () => void;
  onResume: () => void;
  onReturnToTitle: () => void;
  onOpenCustomize: () => void;
  onOpenSettings: () => void;
  onCloseOverlay: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onLookChanged: (look: Look) => void;
  onTimeOfDay: (hour: number | 'live') => void;
}

export interface AttributionInfo {
  text: string;
  url: string;
}

/** Preview times offered in Settings and cycled by N (live State College time is the default). */
export const TIME_CHOICES: Array<{ hour: number; label: string }> = [
  { hour: 9, label: 'Morning · 9:00' },
  { hour: 13, label: 'Midday · 13:00' },
  { hour: 16.5, label: 'Afternoon · 16:30' },
  { hour: 17.8, label: 'Golden hour · 17:48' },
  { hour: 18.6, label: 'Sunset · 18:36' },
  { hour: 19.3, label: 'Dusk · 19:18' },
  { hour: 22, label: 'Night · 22:00' },
];

const PART_LABELS: Record<LookPart, string> = {
  skin: 'Skin',
  hair: 'Hair',
  hoodie: 'Hoodie',
  pants: 'Pants',
  shoes: 'Shoes',
};

const CONTROLS: Array<[string[], string]> = [
  [['W', 'A', 'S', 'D'], 'Walk · steer the bike'],
  [['Shift'], 'Run · pedal harder'],
  [['Space'], 'Jump'],
  [['B'], 'Get on or off the bike'],
  [['Mouse'], 'Look · wheel to zoom'],
  [['V'], 'First or third person'],
  [['M'], 'Campus map'],
  [['N'], 'Next time of day'],
  [['R'], 'Back to the start'],
  [['Esc'], 'Pause'],
];

const TOUCH_CONTROLS: Array<[string[], string]> = [
  [['Left thumb'], 'Walk · steer the bike (push further to go faster)'],
  [['Drag right'], 'Look around'],
  [['Run'], 'Run · pedal harder (tap again to stop)'],
  [['Jump'], 'Jump'],
  [['Bike'], 'Get on or off the bike'],
  [['View'], 'First or third person'],
  [['Map'], 'Campus map · pinch to zoom, drag to pan'],
  [['❙❙'], 'Pause'],
];

function controlsListHtml(rows: Array<[string[], string]>): string {
  return rows
    .map(([keys, what]) => `<li><span class="keys">${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</span><span>${what}</span></li>`)
    .join('');
}

/**
 * CSS degrees for the compass N marker. Player yaw uses Three.js −Z forward
 * (east = −π/2); positive CSS rotate is clockwise, so +yaw keeps N geographic.
 */
export function compassRotationDegrees(playerYaw: number): number {
  return (playerYaw * 180) / Math.PI;
}

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/**
 * DOM overlay. Brand rules: one font, one text colour (hierarchy by opacity
 * only), one glass panel style. All player options live in one Settings panel.
 */
export class HUD {
  private readonly root: HTMLElement;
  private readonly titleScreen: HTMLElement;
  private readonly customizeScreen: HTMLElement;
  private readonly pauseScreen: HTMLElement;
  private readonly settingsScreen: HTMLElement;
  private readonly errorScreen: HTMLElement;
  private readonly fpsLabel: HTMLElement;
  private readonly hintLabel: HTMLElement;
  private readonly compassLabel: HTMLElement;
  private readonly hudChrome: HTMLElement;
  private readonly areaBanner: HTMLElement;
  private areaBannerTimer: number | null = null;
  private readonly playingWidgets: Array<{ setVisible(visible: boolean): void }> = [];
  private compassHidden = false;
  private readonly attributionLabel: HTMLAnchorElement;
  private readonly titleFade: HTMLElement;
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private look: Look = { ...DEFAULT_LOOK };
  private showFps = false;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private shownFps = 0;
  private shotName = '';
  private readonly handlers: HUDHandlers;

  constructor(root: HTMLElement, handlers: HUDHandlers) {
    this.root = root;
    this.handlers = handlers;
    this.root.innerHTML = '';
    this.root.className = 'ui-root';

    this.titleScreen = document.createElement('section');
    this.titleScreen.className = 'screen title-screen hidden';
    this.titleScreen.innerHTML = `
      <div class="title-shade" aria-hidden="true"></div>
      <div class="title-column">
        <p class="eyebrow">University Park, Pennsylvania</p>
        <h1 class="title-wordmark">Penn State <br />Simulator</h1>
        <p class="tagline">Walk or ride across campus in real time: the sun rises and sets with State College.</p>
        <nav class="title-menu" aria-label="Main menu">
          <button type="button" class="button primary" data-action="play">Play</button>
          <button type="button" class="button" data-action="customize">Customize</button>
          <button type="button" class="button" data-action="settings">Settings</button>
        </nav>
        <p class="fineprint">An unofficial fan project, not affiliated with The Pennsylvania State University.
          Built from OpenStreetMap and USGS public data.</p>
      </div>
      <div class="title-caption" aria-live="polite">
        <span class="caption-name" data-role="shot-name"></span>
        <span class="caption-text" data-role="shot-caption"></span>
      </div>
    `;
    this.titleFade = document.createElement('div');
    this.titleFade.className = 'title-fade';
    this.titleFade.setAttribute('aria-hidden', 'true');
    this.titleScreen.append(this.titleFade);

    this.customizeScreen = document.createElement('section');
    this.customizeScreen.className = 'screen customize-screen hidden';
    this.customizeScreen.innerHTML = `
      <div class="glass customize-panel">
        <p class="eyebrow">Customize</p>
        <h2>Your student</h2>
        ${LOOK_PARTS.map(
          (part) => `
          <div class="look-row">
            <span class="look-label">${PART_LABELS[part]}<span class="look-value" data-look-value="${part}"></span></span>
            <div class="swatches" role="radiogroup" aria-label="${PART_LABELS[part]}">
              ${LOOK_OPTIONS[part]
                .map(
                  (s, i) =>
                    `<button type="button" class="swatch" role="radio" data-part="${part}" data-index="${i}"
                      aria-label="${s.label}" title="${s.label}" style="--swatch:${hex(s.color)}"></button>`,
                )
                .join('')}
            </div>
          </div>`,
        ).join('')}
        <div class="button-row">
          <button type="button" class="button" data-action="randomize">Surprise me</button>
          <button type="button" class="button primary" data-action="close-overlay">Done</button>
        </div>
      </div>
    `;

    this.pauseScreen = document.createElement('section');
    this.pauseScreen.className = 'screen overlay pause-screen hidden';
    this.pauseScreen.innerHTML = `
      <div class="glass menu-panel">
        <p class="eyebrow">Paused</p>
        <h2>Take a breather</h2>
        <div class="stack">
          <button type="button" class="button primary" data-action="resume">Resume</button>
          <button type="button" class="button" data-action="settings">Settings</button>
          <button type="button" class="button" data-action="title">Title screen</button>
        </div>
      </div>
    `;

    this.settingsScreen = document.createElement('section');
    this.settingsScreen.className = 'screen overlay settings-screen hidden';
    this.settingsScreen.innerHTML = `
      <div class="glass settings-panel">
        <p class="eyebrow">Settings</p>
        <div class="settings-columns">
          <div>
            <h2>Game</h2>
            <label class="setting-row">Time of day
              <select data-setting="timeOfDay">
                <option value="live">Live · State College time</option>
                ${TIME_CHOICES.map((t) => `<option value="${t.hour}">Preview · ${t.label}</option>`).join('')}
              </select>
            </label>
            <label class="setting-row">Graphics
              <select data-setting="graphicsQuality">
                <option value="auto">Auto (holds 60 fps)</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
            <label class="setting-row"><span data-role="look-label">Mouse sensitivity</span>
              <input data-setting="mouseSensitivity" type="range" min="0.0008" max="0.005" step="0.0001" />
            </label>
            <label class="setting-row">Camera distance
              <input data-setting="cameraDistance" type="range" min="2.2" max="14" step="0.1" />
            </label>
            <label class="setting-row toggle-row">
              <input data-setting="showFps" type="checkbox" /> Show frame rate
            </label>
            <h2>Sound</h2>
            <label class="setting-row">Ambience volume
              <input data-setting="ambienceVolume" type="range" min="0" max="1" step="0.05" aria-label="Ambience volume (birdsong and breeze)" />
            </label>
            <label class="setting-row toggle-row">
              <input data-setting="ambienceMuted" type="checkbox" /> Mute ambience
            </label>
          </div>
          <div>
            <h2>Controls</h2>
            <ul class="controls-list" data-role="controls-list">${controlsListHtml(CONTROLS)}</ul>
          </div>
        </div>
        <div class="button-row end">
          <button type="button" class="button primary" data-action="close-overlay">Done</button>
        </div>
      </div>
    `;

    this.errorScreen = document.createElement('section');
    this.errorScreen.className = 'screen overlay error-screen hidden';
    this.errorScreen.innerHTML = `
      <div class="glass menu-panel">
        <p class="eyebrow">Something went wrong</p>
        <h2>Unable to start</h2>
        <p class="body-text" data-role="error-message">This browser could not create a WebGL context.</p>
      </div>
    `;

    this.hudChrome = document.createElement('div');
    this.hudChrome.className = 'hud-chrome hidden';
    this.hudChrome.innerHTML = `
      <div class="glass chip"><kbd>M</kbd> Map <kbd>B</kbd> Bike <kbd>V</kbd> Camera <kbd>N</kbd> Time preview <kbd>Esc</kbd> Pause</div>
    `;

    this.fpsLabel = document.createElement('div');
    this.fpsLabel.className = 'glass chip fps-label hidden';
    this.fpsLabel.textContent = '-- fps';

    this.hintLabel = document.createElement('div');
    this.hintLabel.className = 'glass chip hint-label hidden';
    this.hintLabel.textContent = 'Click to look around with the mouse';

    this.compassLabel = document.createElement('div');
    this.compassLabel.className = 'glass compass-label hidden';
    this.compassLabel.innerHTML = '<span>N</span>';

    this.areaBanner = document.createElement('div');
    this.areaBanner.className = 'area-banner';
    this.areaBanner.setAttribute('role', 'status');
    this.areaBanner.innerHTML = `
      <div class="area-banner-eyebrow">Now entering</div>
      <div class="area-banner-title"></div>
      <div class="area-banner-rule"></div>
      <div class="area-banner-sub"></div>
    `;

    this.attributionLabel = document.createElement('a');
    this.attributionLabel.className = 'attribution-label hidden';
    this.attributionLabel.target = '_blank';
    this.attributionLabel.rel = 'noopener noreferrer';
    this.attributionLabel.textContent = '© OpenStreetMap contributors';
    this.attributionLabel.href = 'https://www.openstreetmap.org/copyright';

    this.root.append(
      this.titleScreen,
      this.customizeScreen,
      this.pauseScreen,
      this.settingsScreen,
      this.errorScreen,
      this.hudChrome,
      this.fpsLabel,
      this.hintLabel,
      this.compassLabel,
      this.areaBanner,
      this.attributionLabel,
    );

    for (const screen of [this.titleScreen, this.customizeScreen, this.pauseScreen, this.settingsScreen]) {
      this.bindActions(screen);
    }
    this.wireSettingsInputs();
    this.wireSwatches();
  }

  /** Touch play: no keyboard hints; the Settings list shows the on-screen controls. */
  setTouchMode(on: boolean): void {
    this.root.classList.toggle('touch-mode', on);
    const list = this.settingsScreen.querySelector('[data-role="controls-list"]');
    if (list) list.innerHTML = controlsListHtml(on ? TOUCH_CONTROLS : CONTROLS);
    const label = this.settingsScreen.querySelector('[data-role="look-label"]');
    if (label) label.textContent = on ? 'Look sensitivity' : 'Mouse sensitivity';
  }

  setSettings(settings: GameSettings): void {
    this.settings = { ...settings };
    this.showFps = settings.showFps;
    this.syncSettingsForm();
  }

  getSettings(): GameSettings {
    return { ...this.settings };
  }

  setLook(look: Look): void {
    this.look = { ...look };
    for (const part of LOOK_PARTS) {
      this.customizeScreen.querySelectorAll<HTMLElement>(`[data-part="${part}"]`).forEach((el) => {
        const on = Number(el.dataset.index) === look[part];
        el.classList.toggle('selected', on);
        el.setAttribute('aria-checked', String(on));
      });
      const value = this.customizeScreen.querySelector(`[data-look-value="${part}"]`);
      if (value) value.textContent = LOOK_OPTIONS[part][look[part]]!.label;
    }
  }

  /** Show live time, or the Settings preview choice closest to `hour`. */
  setTimeOfDay(hour: number | 'live'): void {
    const select = this.settingsScreen.querySelector<HTMLSelectElement>('[data-setting="timeOfDay"]');
    if (!select) return;
    if (hour === 'live') {
      select.value = 'live';
      return;
    }
    let best = TIME_CHOICES[0]!;
    for (const t of TIME_CHOICES) if (Math.abs(t.hour - hour) < Math.abs(best.hour - hour)) best = t;
    select.value = String(best.hour);
  }

  /** Title flyover caption and fade (0 clear .. 1 dark). */
  setTitleShot(name: string, caption: string, fade: number): void {
    if (name !== this.shotName) {
      this.shotName = name;
      const n = this.titleScreen.querySelector('[data-role="shot-name"]');
      const c = this.titleScreen.querySelector('[data-role="shot-caption"]');
      if (n) n.textContent = name;
      if (c) c.textContent = caption;
    }
    this.titleFade.style.opacity = fade.toFixed(3);
  }

  /** Kept for the sandbox environment's title copy. */
  setEnvironmentCopy(environment: 'campus' | 'sandbox'): void {
    const tagline = this.titleScreen.querySelector('.tagline');
    if (tagline && environment === 'sandbox') {
      tagline.textContent = 'Temporary sandbox · University Park campus is the default.';
    }
  }

  setAttribution(info: AttributionInfo | null): void {
    if (!info) {
      this.attributionLabel.classList.add('hidden');
      return;
    }
    this.attributionLabel.textContent = info.text;
    this.attributionLabel.href = info.url;
    this.attributionLabel.classList.remove('hidden');
  }

  setScreen(screen: GameScreen, errorMessage?: string): void {
    const playing = screen === 'playing';
    this.titleScreen.classList.toggle('hidden', screen !== 'title');
    this.customizeScreen.classList.toggle('hidden', screen !== 'customize');
    this.pauseScreen.classList.toggle('hidden', screen !== 'paused');
    this.settingsScreen.classList.toggle('hidden', screen !== 'settings');
    this.errorScreen.classList.toggle('hidden', screen !== 'error');
    this.hudChrome.classList.toggle('hidden', !playing);
    this.compassLabel.classList.toggle('hidden', !playing || this.compassHidden);
    for (const w of this.playingWidgets) w.setVisible(playing);
    if (!playing) this.hideAreaTitle();
    this.hintLabel.classList.toggle('hidden', !playing);
    this.fpsLabel.classList.toggle('hidden', !playing || !this.showFps);
    this.root.dataset.screen = screen;

    if (screen === 'error' && errorMessage) {
      const message = this.errorScreen.querySelector('[data-role="error-message"]');
      if (message) message.textContent = errorMessage;
    }
    // Keyboard users land on the screen's first button.
    const first = this.root.querySelector<HTMLElement>(`.screen:not(.hidden) .button.primary`);
    if (first && screen !== 'playing') first.focus({ preventScroll: true });
  }

  setPointerHintVisible(visible: boolean): void {
    this.hintLabel.classList.toggle('hidden', !visible);
  }

  /** Widgets (minimap, clock) shown only while playing. Hides the corner compass: the minimap has its own N. */
  addPlayingWidget(widget: { setVisible(visible: boolean): void }, replacesCompass = false): void {
    this.playingWidgets.push(widget);
    if (replacesCompass) {
      this.compassHidden = true;
      this.compassLabel.classList.add('hidden');
    }
    widget.setVisible(this.root.dataset.screen === 'playing');
  }

  /** Title at the top when the player walks into a named place; fades after a few seconds. */
  showAreaTitle(title: string, subtitle: string): void {
    const t = this.areaBanner.querySelector('.area-banner-title');
    const sub = this.areaBanner.querySelector('.area-banner-sub');
    if (t) t.textContent = title;
    if (sub) sub.textContent = subtitle;
    this.areaBanner.classList.remove('show');
    // Restart the entrance transition.
    void this.areaBanner.offsetWidth;
    this.areaBanner.classList.add('show');
    if (this.areaBannerTimer !== null) window.clearTimeout(this.areaBannerTimer);
    this.areaBannerTimer = window.setTimeout(() => this.hideAreaTitle(), 3800);
  }

  hideAreaTitle(): void {
    this.areaBanner.classList.remove('show');
    if (this.areaBannerTimer !== null) window.clearTimeout(this.areaBannerTimer);
    this.areaBannerTimer = null;
  }

  setCompassYaw(yaw: number): void {
    this.compassLabel.style.transform = `rotate(${compassRotationDegrees(yaw).toFixed(3)}deg)`;
  }

  updateFps(deltaSeconds: number): void {
    if (!this.showFps) return;
    this.fpsFrames += 1;
    this.fpsTimer += deltaSeconds;
    if (this.fpsTimer >= 0.5) {
      this.shownFps = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsLabel.textContent = `${this.shownFps} fps`;
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }
  }

  getShownFps(): number {
    return this.shownFps;
  }

  private bindActions(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) => {
      el.addEventListener('click', () => {
        const action = el.dataset.action;
        if (action === 'play') this.handlers.onPlay();
        if (action === 'resume') this.handlers.onResume();
        if (action === 'title') this.handlers.onReturnToTitle();
        if (action === 'customize') this.handlers.onOpenCustomize();
        if (action === 'settings') this.handlers.onOpenSettings();
        if (action === 'close-overlay') this.handlers.onCloseOverlay();
        if (action === 'randomize') {
          const look = { ...this.look };
          for (const part of LOOK_PARTS) look[part] = Math.floor(Math.random() * LOOK_OPTIONS[part].length);
          this.setLook(look);
          this.handlers.onLookChanged(look);
        }
      });
    });
  }

  private wireSwatches(): void {
    this.customizeScreen.querySelectorAll<HTMLElement>('.swatch').forEach((el) => {
      el.addEventListener('click', () => {
        const part = el.dataset.part as LookPart;
        const look = { ...this.look, [part]: Number(el.dataset.index) };
        this.setLook(look);
        this.handlers.onLookChanged(look);
      });
    });
  }

  private field<T extends HTMLElement>(name: string): T | null {
    return this.settingsScreen.querySelector<T>(`[data-setting="${name}"]`);
  }

  private wireSettingsInputs(): void {
    const sens = this.field<HTMLInputElement>('mouseSensitivity');
    const dist = this.field<HTMLInputElement>('cameraDistance');
    const quality = this.field<HTMLSelectElement>('graphicsQuality');
    const fps = this.field<HTMLInputElement>('showFps');
    const time = this.field<HTMLSelectElement>('timeOfDay');
    const vol = this.field<HTMLInputElement>('ambienceVolume');
    const mute = this.field<HTMLInputElement>('ambienceMuted');
    const emit = (): void => {
      this.settings = {
        mouseSensitivity: Number(sens?.value ?? this.settings.mouseSensitivity),
        cameraDistance: Number(dist?.value ?? this.settings.cameraDistance),
        graphicsQuality: (quality?.value as GraphicsQuality) ?? 'auto',
        showFps: Boolean(fps?.checked),
        ambienceVolume: Number(vol?.value ?? this.settings.ambienceVolume),
        ambienceMuted: Boolean(mute?.checked),
      };
      this.showFps = this.settings.showFps;
      this.handlers.onSettingsChanged(this.settings);
    };
    sens?.addEventListener('input', emit);
    dist?.addEventListener('input', emit);
    quality?.addEventListener('change', emit);
    fps?.addEventListener('change', emit);
    vol?.addEventListener('input', emit);
    mute?.addEventListener('change', emit);
    time?.addEventListener('change', () =>
      this.handlers.onTimeOfDay(time.value === 'live' ? 'live' : Number(time.value)),
    );
  }

  private syncSettingsForm(): void {
    const sens = this.field<HTMLInputElement>('mouseSensitivity');
    const dist = this.field<HTMLInputElement>('cameraDistance');
    const quality = this.field<HTMLSelectElement>('graphicsQuality');
    const fps = this.field<HTMLInputElement>('showFps');
    if (sens) sens.value = String(this.settings.mouseSensitivity);
    if (dist) dist.value = String(this.settings.cameraDistance);
    if (quality) quality.value = this.settings.graphicsQuality;
    if (fps) fps.checked = this.settings.showFps;
    const vol = this.field<HTMLInputElement>('ambienceVolume');
    const mute = this.field<HTMLInputElement>('ambienceMuted');
    if (vol) vol.value = String(this.settings.ambienceVolume);
    if (mute) mute.checked = this.settings.ambienceMuted;
  }
}
