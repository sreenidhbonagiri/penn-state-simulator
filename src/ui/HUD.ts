import {
  DEFAULT_SETTINGS,
  type GameSettings,
  type GraphicsQuality,
} from './Settings';

export type GameScreen =
  | 'loading'
  | 'title'
  | 'playing'
  | 'paused'
  | 'controls'
  | 'settings'
  | 'error';

export interface HUDHandlers {
  onPlay: () => void;
  onResume: () => void;
  onReturnToTitle: () => void;
  onOpenControls: () => void;
  onOpenSettings: () => void;
  onCloseOverlay: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
}

export interface AttributionInfo {
  text: string;
  url: string;
}

/**
 * CSS degrees for the compass N marker. Player yaw uses Three.js −Z forward
 * (east = −π/2); positive CSS rotate is clockwise, so +yaw keeps N geographic.
 */
export function compassRotationDegrees(playerYaw: number): number {
  return (playerYaw * 180) / Math.PI;
}

/**
 * Minimal DOM overlay: title, controls, settings, pause, map hook, FPS, attribution.
 */
export class HUD {
  private readonly root: HTMLElement;
  private readonly loadingScreen: HTMLElement;
  private readonly titleScreen: HTMLElement;
  private readonly pauseScreen: HTMLElement;
  private readonly controlsScreen: HTMLElement;
  private readonly settingsScreen: HTMLElement;
  private readonly errorScreen: HTMLElement;
  private readonly fpsLabel: HTMLElement;
  private readonly hintLabel: HTMLElement;
  private readonly compassLabel: HTMLElement;
  private readonly hudChrome: HTMLElement;
  private readonly attributionLabel: HTMLAnchorElement;
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private showFps = false;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private shownFps = 0;
  private readonly handlers: HUDHandlers;

  constructor(root: HTMLElement, handlers: HUDHandlers) {
    this.root = root;
    this.handlers = handlers;
    this.root.innerHTML = '';
    this.root.className = 'ui-root';

    this.loadingScreen = document.createElement('section');
    this.loadingScreen.className = 'overlay loading-screen';
    this.loadingScreen.innerHTML = `
      <div class="panel">
        <p class="eyebrow">University Park</p>
        <h1>Loading campus</h1>
        <p class="subtitle" data-role="loading-message">Reading OpenStreetMap world data…</p>
      </div>
    `;

    this.titleScreen = document.createElement('section');
    this.titleScreen.className = 'overlay title-screen hidden';
    this.titleScreen.innerHTML = `
      <div class="panel title-panel">
        <p class="eyebrow">Unofficial fan project</p>
        <h1>Penn State Simulator</h1>
        <p class="subtitle">University Park, Pennsylvania</p>
        <p class="disclaimer">Not affiliated with The Pennsylvania State University. Built from OpenStreetMap and USGS public data for free exploration.</p>
        <div class="button-row">
          <button type="button" class="primary-button" data-action="play">Play</button>
          <button type="button" class="secondary-button" data-action="controls">Controls</button>
          <button type="button" class="secondary-button" data-action="settings">Settings</button>
        </div>
      </div>
    `;

    this.pauseScreen = document.createElement('section');
    this.pauseScreen.className = 'overlay pause-screen hidden';
    this.pauseScreen.innerHTML = `
      <div class="panel">
        <h1>Paused</h1>
        <p class="subtitle">Pointer lock released.</p>
        <div class="button-row">
          <button type="button" class="primary-button" data-action="resume">Resume</button>
          <button type="button" class="secondary-button" data-action="settings">Settings</button>
          <button type="button" class="secondary-button" data-action="title">Title</button>
        </div>
      </div>
    `;

    this.controlsScreen = document.createElement('section');
    this.controlsScreen.className = 'overlay controls-screen hidden';
    this.controlsScreen.innerHTML = `
      <div class="panel">
        <h1>Controls</h1>
        <ul class="controls-list">
          <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move</li>
          <li><kbd>Shift</kbd> Sprint</li>
          <li><kbd>Space</kbd> Jump</li>
          <li>Mouse Look · wheel Zoom</li>
          <li><kbd>V</kbd> First / third person</li>
          <li><kbd>M</kbd> Campus map</li>
          <li><kbd>Esc</kbd> Pause</li>
          <li><kbd>R</kbd> Reset to spawn</li>
        </ul>
        <button type="button" class="primary-button" data-action="close-overlay">Back</button>
      </div>
    `;

    this.settingsScreen = document.createElement('section');
    this.settingsScreen.className = 'overlay settings-screen hidden';
    this.settingsScreen.innerHTML = `
      <div class="panel">
        <h1>Settings</h1>
        <label class="setting-row">Mouse sensitivity
          <input data-setting="mouseSensitivity" type="range" min="0.0008" max="0.005" step="0.0001" />
        </label>
        <label class="setting-row">Camera distance
          <input data-setting="cameraDistance" type="range" min="2.2" max="14" step="0.1" />
        </label>
        <label class="setting-row">Graphics quality
          <select data-setting="graphicsQuality">
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
        <label class="setting-row checkbox-row">
          <input data-setting="showFps" type="checkbox" /> Show FPS
        </label>
        <button type="button" class="primary-button" data-action="close-overlay">Done</button>
      </div>
    `;

    this.errorScreen = document.createElement('section');
    this.errorScreen.className = 'overlay error-screen hidden';
    this.errorScreen.innerHTML = `
      <div class="panel">
        <h1>Unable to start</h1>
        <p class="subtitle" data-role="error-message">This browser could not create a WebGL context.</p>
      </div>
    `;

    this.hudChrome = document.createElement('div');
    this.hudChrome.className = 'hud-chrome hidden';
    this.hudChrome.innerHTML = `
      <div class="hud-chip">M Map · B Bike · V Camera · N Time · Esc Pause</div>
    `;

    this.fpsLabel = document.createElement('div');
    this.fpsLabel.className = 'fps-label hidden';
    this.fpsLabel.textContent = 'FPS --';

    this.hintLabel = document.createElement('div');
    this.hintLabel.className = 'hint-label hidden';
    this.hintLabel.textContent = 'Click the game to capture the mouse';

    this.compassLabel = document.createElement('div');
    this.compassLabel.className = 'compass-label hidden';
    this.compassLabel.textContent = 'N';

    this.attributionLabel = document.createElement('a');
    this.attributionLabel.className = 'attribution-label hidden';
    this.attributionLabel.target = '_blank';
    this.attributionLabel.rel = 'noopener noreferrer';
    this.attributionLabel.textContent = '© OpenStreetMap contributors';
    this.attributionLabel.href = 'https://www.openstreetmap.org/copyright';

    this.root.append(
      this.loadingScreen,
      this.titleScreen,
      this.pauseScreen,
      this.controlsScreen,
      this.settingsScreen,
      this.errorScreen,
      this.hudChrome,
      this.fpsLabel,
      this.hintLabel,
      this.compassLabel,
      this.attributionLabel,
    );

    this.bindActions(this.titleScreen);
    this.bindActions(this.pauseScreen);
    this.bindActions(this.controlsScreen);
    this.bindActions(this.settingsScreen);
    this.wireSettingsInputs();
  }

  setSettings(settings: GameSettings): void {
    this.settings = { ...settings };
    this.showFps = settings.showFps;
    this.syncSettingsForm();
    this.fpsLabel.classList.toggle(
      'hidden',
      !this.showFps || this.fpsLabel.classList.contains('force-hidden'),
    );
  }

  getSettings(): GameSettings {
    return { ...this.settings };
  }

  setLoadingMessage(message: string): void {
    const el = this.loadingScreen.querySelector('[data-role="loading-message"]');
    if (el) el.textContent = message;
  }

  setEnvironmentCopy(environment: 'campus' | 'sandbox'): void {
    const subtitle = this.titleScreen.querySelector('.subtitle');
    if (subtitle) {
      subtitle.textContent =
        environment === 'sandbox'
          ? 'Temporary sandbox · University Park campus is the default.'
          : 'University Park, Pennsylvania';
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
    this.loadingScreen.classList.toggle('hidden', screen !== 'loading');
    this.titleScreen.classList.toggle('hidden', screen !== 'title');
    this.pauseScreen.classList.toggle('hidden', screen !== 'paused');
    this.controlsScreen.classList.toggle('hidden', screen !== 'controls');
    this.settingsScreen.classList.toggle('hidden', screen !== 'settings');
    this.errorScreen.classList.toggle('hidden', screen !== 'error');
    this.hudChrome.classList.toggle('hidden', !playing);
    this.compassLabel.classList.toggle('hidden', !playing);
    this.hintLabel.classList.toggle('hidden', !playing);
    this.fpsLabel.classList.toggle('hidden', !playing || !this.showFps);

    if (screen === 'error' && errorMessage) {
      const message = this.errorScreen.querySelector('[data-role="error-message"]');
      if (message) message.textContent = errorMessage;
    }
  }

  setPointerHintVisible(visible: boolean): void {
    this.hintLabel.classList.toggle('hidden', !visible);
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
      this.fpsLabel.textContent = `FPS ${this.shownFps}`;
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
        if (action === 'controls') this.handlers.onOpenControls();
        if (action === 'settings') this.handlers.onOpenSettings();
        if (action === 'close-overlay') this.handlers.onCloseOverlay();
      });
    });
  }

  private wireSettingsInputs(): void {
    const sens = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="mouseSensitivity"]',
    );
    const dist = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="cameraDistance"]',
    );
    const quality = this.settingsScreen.querySelector<HTMLSelectElement>(
      '[data-setting="graphicsQuality"]',
    );
    const fps = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="showFps"]',
    );
    const emit = (): void => {
      this.settings = {
        mouseSensitivity: Number(sens?.value ?? this.settings.mouseSensitivity),
        cameraDistance: Number(dist?.value ?? this.settings.cameraDistance),
        graphicsQuality: (quality?.value as GraphicsQuality) ?? 'high',
        showFps: Boolean(fps?.checked),
      };
      this.showFps = this.settings.showFps;
      this.handlers.onSettingsChanged(this.settings);
    };
    sens?.addEventListener('input', emit);
    dist?.addEventListener('input', emit);
    quality?.addEventListener('change', emit);
    fps?.addEventListener('change', emit);
  }

  private syncSettingsForm(): void {
    const sens = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="mouseSensitivity"]',
    );
    const dist = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="cameraDistance"]',
    );
    const quality = this.settingsScreen.querySelector<HTMLSelectElement>(
      '[data-setting="graphicsQuality"]',
    );
    const fps = this.settingsScreen.querySelector<HTMLInputElement>(
      '[data-setting="showFps"]',
    );
    if (sens) sens.value = String(this.settings.mouseSensitivity);
    if (dist) dist.value = String(this.settings.cameraDistance);
    if (quality) quality.value = this.settings.graphicsQuality;
    if (fps) fps.checked = this.settings.showFps;
  }
}
