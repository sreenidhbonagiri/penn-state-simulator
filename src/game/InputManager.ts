export interface MovementAxes {
  forward: number;
  right: number;
}

export interface InputSnapshot {
  /** Keyboard axes are -1, 0 or 1; the touch stick gives analog values (length up to 1). */
  axes: MovementAxes;
  sprint: boolean;
  jumpPressed: boolean;
  escapePressed: boolean;
  mouseDeltaX: number;
  mouseDeltaY: number;
  wheelDelta: number;
  pointerLocked: boolean;
  /** Camera turn from touch drags this frame, in radians (yaw, pitch). Optional for older callers. */
  touchLookYaw?: number;
  touchLookPitch?: number;
}

/**
 * Keyboard and pointer-lock mouse input, plus the touch controls' stick,
 * look drags and buttons (fed in by TouchControls).
 * Call beginFrame() once per update so edge-triggered actions fire once.
 */
export class InputManager {
  private readonly keysDown = new Set<string>();
  private jumpPressed = false;
  private escapePressed = false;
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private wheelDelta = 0;
  private pointerLocked = false;
  private enabled = false;
  private readonly canvas: HTMLElement;
  private touchForward = 0;
  private touchRight = 0;
  private touchSprint = false;
  private touchLookYaw = 0;
  private touchLookPitch = 0;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) {
      return;
    }
    if (event.code === 'Tab') {
      event.preventDefault();
    }
    this.keysDown.add(event.code);
    if (event.code === 'Space') {
      event.preventDefault();
      this.jumpPressed = true;
    }
    if (event.code === 'Escape') {
      this.escapePressed = true;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.code);
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.enabled || !this.pointerLocked) {
      return;
    }
    this.mouseDeltaX += event.movementX;
    this.mouseDeltaY += event.movementY;
  };

  private readonly onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.wheelDelta = 0;
    this.clearTouch();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.enabled) return;
    event.preventDefault();
    this.wheelDelta += event.deltaY;
  };

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('blur', this.onBlur);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keysDown.clear();
      this.jumpPressed = false;
      this.escapePressed = false;
      this.mouseDeltaX = 0;
      this.mouseDeltaY = 0;
      this.wheelDelta = 0;
      this.clearTouch();
      this.releasePointerLock();
    }
  }

  /** Touch stick, -1..1 each (released: 0, 0). */
  setTouchAxes(forward: number, right: number): void {
    if (!this.enabled) return;
    this.touchForward = forward;
    this.touchRight = right;
  }

  setTouchSprint(on: boolean): void {
    this.touchSprint = on;
  }

  isTouchSprint(): boolean {
    return this.touchSprint;
  }

  /** Camera turn from a touch drag, radians (accumulated until the next frame). */
  addTouchLook(yaw: number, pitch: number): void {
    if (!this.enabled) return;
    this.touchLookYaw += yaw;
    this.touchLookPitch += pitch;
  }

  /** Jump button (edge-triggered like Space). */
  pressJump(): void {
    if (this.enabled) this.jumpPressed = true;
  }

  /** Drop held touch input: the stick returns to centre and pending look turns are discarded. */
  clearTouch(): void {
    this.touchForward = 0;
    this.touchRight = 0;
    this.touchLookYaw = 0;
    this.touchLookPitch = 0;
  }

  async requestPointerLock(): Promise<void> {
    if (document.pointerLockElement === this.canvas) {
      this.pointerLocked = true;
      return;
    }
    try {
      await this.canvas.requestPointerLock();
    } catch {
      // Browsers may reject lock outside a user gesture; UI can retry on click.
    }
  }

  releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
    this.pointerLocked = false;
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  beginFrame(): InputSnapshot {
    const forward =
      (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') ? 1 : 0) -
      (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight') ? 1 : 0) -
      (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft') ? 1 : 0);

    // The stick adds to the keys; keys win when both are held.
    const touching = this.touchForward !== 0 || this.touchRight !== 0;
    const snapshot: InputSnapshot = {
      axes: forward !== 0 || right !== 0 || !touching
        ? { forward, right }
        : { forward: this.touchForward, right: this.touchRight },
      sprint: this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight') || this.touchSprint,
      jumpPressed: this.jumpPressed,
      escapePressed: this.escapePressed,
      mouseDeltaX: this.mouseDeltaX,
      mouseDeltaY: this.mouseDeltaY,
      wheelDelta: this.wheelDelta,
      pointerLocked: this.pointerLocked,
      touchLookYaw: this.touchLookYaw,
      touchLookPitch: this.touchLookPitch,
    };

    this.jumpPressed = false;
    this.touchLookYaw = 0;
    this.touchLookPitch = 0;
    this.escapePressed = false;
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.wheelDelta = 0;
    return snapshot;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
    this.releasePointerLock();
  }
}
