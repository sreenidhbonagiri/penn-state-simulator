import type { InputManager } from '../game/InputManager';

/** Stick travel (CSS px) from its centre to full push. */
export const STICK_RADIUS = 56;
/** Pushes under this fraction of the radius count as centred. */
export const STICK_DEADZONE = 0.12;
/** Touch look turns this many times the mouse sensitivity per CSS pixel dragged. */
export const TOUCH_LOOK_SCALE = 3;

/**
 * Stick vector for a thumb `dx, dy` px from the stick's centre (screen y
 * down): forward and right in -1..1, with a dead zone rescaled so movement
 * starts smoothly just past it, and length capped at 1.
 */
export function stickAxes(dx: number, dy: number, radius = STICK_RADIUS, deadzone = STICK_DEADZONE): { forward: number; right: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { forward: 0, right: 0 };
  const push = Math.min(1, len / radius);
  if (push <= deadzone) return { forward: 0, right: 0 };
  const scaled = (push - deadzone) / (1 - deadzone);
  return { forward: (-dy / len) * scaled, right: (dx / len) * scaled };
}

/**
 * Whether to show touch controls: `?touch=1` / `?touch=0` force it; otherwise
 * a device whose main pointer is a finger (phones, tablets).
 */
export function prefersTouch(search = typeof location === 'undefined' ? '' : location.search): boolean {
  const asked = new URLSearchParams(search).get('touch');
  if (asked === '1') return true;
  if (asked === '0') return false;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export interface TouchHandlers {
  onBike: () => void;
  onMap: () => void;
  onPause: () => void;
  onCamera: () => void;
  /** Mouse sensitivity setting (rad per mouse count); touch look scales from it. */
  lookSensitivity: () => number;
}

interface Drag {
  id: number;
  x: number;
  y: number;
}

/**
 * On-screen controls for phones and tablets: a floating stick under the left
 * thumb (it appears where the thumb lands), drag anywhere on the right to
 * look, and buttons in the right thumb's arc. Both thumbs work at once. Any
 * interruption (a cancelled touch, rotation, the app going to the background,
 * the controls hiding) releases everything held.
 */
export class TouchControls {
  readonly root: HTMLElement;
  private readonly moveZone: HTMLElement;
  private readonly lookZone: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly sprintButton: HTMLButtonElement;
  private readonly bikeButton: HTMLButtonElement;
  private move: (Drag & { cx: number; cy: number }) | null = null;
  private look: Drag | null = null;
  private visible = false;

  constructor(
    parent: HTMLElement,
    private readonly input: InputManager,
    private readonly handlers: TouchHandlers,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'touch-controls hidden';
    this.root.innerHTML = `
      <div class="touch-zone touch-move" aria-hidden="true"></div>
      <div class="touch-zone touch-look" aria-hidden="true"></div>
      <div class="touch-stick" aria-hidden="true"><div class="touch-stick-knob"></div></div>
      <div class="touch-hint" aria-hidden="true">
        <span>Left thumb: walk</span><span>Drag right side: look</span>
      </div>
      <div class="touch-top">
        <button type="button" class="touch-btn small" data-touch="map" aria-label="Campus map">Map</button>
        <button type="button" class="touch-btn small" data-touch="pause" aria-label="Pause">
          <span class="pause-glyph" aria-hidden="true"></span>
        </button>
      </div>
      <div class="touch-pad">
        <button type="button" class="touch-btn" data-touch="camera" aria-label="First or third person">View</button>
        <button type="button" class="touch-btn" data-touch="bike" aria-label="Get on or off the bike" aria-pressed="false">Bike</button>
        <button type="button" class="touch-btn" data-touch="sprint" aria-label="Run" aria-pressed="false">Run</button>
        <button type="button" class="touch-btn jump" data-touch="jump" aria-label="Jump">Jump</button>
      </div>
    `;
    parent.appendChild(this.root);
    this.moveZone = this.root.querySelector('.touch-move')!;
    this.lookZone = this.root.querySelector('.touch-look')!;
    this.stick = this.root.querySelector('.touch-stick')!;
    this.knob = this.root.querySelector('.touch-stick-knob')!;
    this.sprintButton = this.root.querySelector('[data-touch="sprint"]')!;
    this.bikeButton = this.root.querySelector('[data-touch="bike"]')!;

    this.moveZone.addEventListener('pointerdown', this.onMoveDown);
    this.lookZone.addEventListener('pointerdown', this.onLookDown);
    this.root.addEventListener('pointermove', this.onPointerMove);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.root.addEventListener(type, this.onPointerEnd);
    }
    // Long-press menus, text selection and the iOS magnifier.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.querySelectorAll<HTMLButtonElement>('[data-touch]').forEach((button) => {
      // React on touch-down (no 300 ms wait, works mid-drag); keep the
      // press from starting a look drag underneath.
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.press(button.dataset.touch ?? '');
      });
      // Keyboard and switch-access users still get a normal click.
      button.addEventListener('click', (event) => {
        if (event.detail === 0) this.press(button.dataset.touch ?? '');
      });
    });

    window.addEventListener('blur', this.release);
    window.addEventListener('pagehide', this.release);
    // Rotation (not 'resize': iOS resizes whenever Safari's bars slide).
    window.addEventListener('orientationchange', this.release);
    screen.orientation?.addEventListener?.('change', this.release);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (!visible) this.release();
  }

  isVisible(): boolean {
    return this.visible;
  }

  /** Light the Bike button while riding. */
  setRiding(riding: boolean): void {
    this.bikeButton.classList.toggle('on', riding);
    this.bikeButton.setAttribute('aria-pressed', String(riding));
  }

  /** Show the first-time hint (fades by itself after a few seconds). */
  showHint(): void {
    const hint = this.root.querySelector('.touch-hint');
    if (!hint) return;
    hint.classList.remove('show');
    void (hint as HTMLElement).offsetWidth;
    hint.classList.add('show');
  }

  /**
   * Let go of everything held: stick centred, look drag ended. Run is a
   * toggle the player set, so it stays as it was.
   */
  readonly release = (): void => {
    this.endMove();
    this.look = null;
    this.input.clearTouch();
  };

  dispose(): void {
    this.release();
    window.removeEventListener('blur', this.release);
    window.removeEventListener('pagehide', this.release);
    window.removeEventListener('orientationchange', this.release);
    screen.orientation?.removeEventListener?.('change', this.release);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.root.remove();
  }

  private press(action: string): void {
    if (action === 'jump') this.input.pressJump();
    if (action === 'sprint') this.setSprint(!this.input.isTouchSprint());
    if (action === 'bike') this.handlers.onBike();
    if (action === 'camera') this.handlers.onCamera();
    if (action === 'map') this.handlers.onMap();
    if (action === 'pause') this.handlers.onPause();
  }

  private setSprint(on: boolean): void {
    this.input.setTouchSprint(on);
    this.sprintButton.classList.toggle('on', on);
    this.sprintButton.setAttribute('aria-pressed', String(on));
  }

  private readonly onVisibility = (): void => {
    if (document.hidden) this.release();
  };

  private readonly onMoveDown = (event: PointerEvent): void => {
    if (this.move) return;
    event.preventDefault();
    this.capture(event);
    // Keep the whole stick on screen even when the thumb lands at the edge.
    const margin = STICK_RADIUS + 8;
    const cx = Math.max(margin, Math.min(window.innerWidth - margin, event.clientX));
    const cy = Math.max(margin, Math.min(window.innerHeight - margin, event.clientY));
    this.move = { id: event.pointerId, x: event.clientX, y: event.clientY, cx, cy };
    this.placeStick(cx, cy);
    this.stick.classList.add('active');
    this.root.querySelector('.touch-hint')?.classList.remove('show');
    this.updateStick(event.clientX, event.clientY);
  };

  private readonly onLookDown = (event: PointerEvent): void => {
    if (this.look) return;
    event.preventDefault();
    this.capture(event);
    this.look = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.move && event.pointerId === this.move.id) {
      event.preventDefault();
      this.updateStick(event.clientX, event.clientY);
      return;
    }
    if (this.look && event.pointerId === this.look.id) {
      event.preventDefault();
      const k = this.handlers.lookSensitivity() * TOUCH_LOOK_SCALE;
      this.input.addTouchLook((event.clientX - this.look.x) * k, (event.clientY - this.look.y) * k);
      this.look.x = event.clientX;
      this.look.y = event.clientY;
    }
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    if (this.move && event.pointerId === this.move.id) this.endMove();
    if (this.look && event.pointerId === this.look.id) this.look = null;
  };

  private capture(event: PointerEvent): void {
    try {
      (event.target as Element).setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured.
    }
  }

  private updateStick(x: number, y: number): void {
    const m = this.move;
    if (!m) return;
    let dx = x - m.cx;
    let dy = y - m.cy;
    // Thumb slid past the rim: drag the stick along so a turn back is immediate.
    const len = Math.hypot(dx, dy);
    const follow = STICK_RADIUS * 1.35;
    if (len > follow) {
      m.cx += (dx / len) * (len - follow);
      m.cy += (dy / len) * (len - follow);
      this.placeStick(m.cx, m.cy);
      dx = x - m.cx;
      dy = y - m.cy;
    }
    const a = stickAxes(dx, dy);
    this.input.setTouchAxes(a.forward, a.right);
    const k = Math.min(1, STICK_RADIUS / Math.max(1e-6, Math.hypot(dx, dy)));
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  }

  /** Stick centred at a screen point (while held; at rest the stylesheet places it). */
  private placeStick(x: number, y: number): void {
    this.stick.style.left = '0px';
    this.stick.style.top = '0px';
    this.stick.style.transform = `translate(${x}px, ${y}px)`;
  }

  private endMove(): void {
    this.move = null;
    this.stick.classList.remove('active');
    this.stick.removeAttribute('style');
    this.knob.style.transform = 'translate(0px, 0px)';
    this.input.setTouchAxes(0, 0);
  }
}
