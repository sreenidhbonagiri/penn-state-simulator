import type { WorldData } from '../data/WorldData';
import { MapRenderer, screenToWorld, type MapView } from './map/MapRenderer';

export interface MapPlayerPose {
  x: number;
  z: number;
  yaw: number;
}

/**
 * Canvas rotation for the player arrow. Tip is authored toward canvas −Y (north).
 * Player yaw uses Three.js −Z forward (east = −π/2), so negate for map east=right.
 */
export function mapPlayerArrowRotation(playerYaw: number): number {
  return -playerYaw;
}

export interface MapProjectionInput {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  canvasWidth: number;
  canvasHeight: number;
  zoom: number;
  panX: number;
  panZ: number;
}

/** Pure projection helper (north up: smaller world Z → smaller canvas Y). */
export function projectWorldToMapCanvas(
  x: number,
  z: number,
  input: MapProjectionInput,
): { x: number; y: number } {
  const { minX, maxX, minZ, maxZ } = input.bounds;
  const width = maxX - minX || 1;
  const height = maxZ - minZ || 1;
  const pad = 28;
  const usableW = input.canvasWidth - pad * 2;
  const usableH = input.canvasHeight - pad * 2;
  const scale = Math.min(usableW / width, usableH / height) * input.zoom;
  const cx = (minX + maxX) * 0.5 + input.panX;
  const cz = (minZ + maxZ) * 0.5 + input.panZ;
  return {
    x: input.canvasWidth * 0.5 + (x - cx) * scale,
    y: input.canvasHeight * 0.5 + (z - cz) * scale,
  };
}

/**
 * Display-only map labels keyed by stable landmark / building id.
 * Baked `landmark.name` values are left unchanged in world.json.
 */
const MAP_LANDMARK_LABEL_BY_ID: Readonly<Record<string, string>> = {
  w431712457: 'HUB–Robeson Center',
  // POI node at Erickson Food Science Building (building id w65372430).
  n593899120: 'Berkey Creamery',
  // Multipolygon stadium shell (distinct from Bryce Jordan Center w432216054).
  r1637058: 'Beaver Stadium',
};

/** Resolve the text drawn on the campus map for a landmark. */
export function mapLandmarkLabel(landmark: { id: string; name: string }): string {
  return MAP_LANDMARK_LABEL_BY_ID[landmark.id] ?? landmark.name;
}

/**
 * Full campus map (M): the flat cartographic style shared with the minimap,
 * north up, scroll or +/- to zoom, drag to pan, recentre on the player.
 * +X east, −Z north (same as world).
 */
export class CampusMap {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  readonly renderer: MapRenderer;
  private readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private open = false;
  private zoom = 1;
  private panX = 0;
  private panZ = 0;
  /** Fingers or the mouse on the map: one pans, two pinch-zoom about their midpoint. */
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private player: MapPlayerPose = { x: 0, z: 0, yaw: 0 };
  private readonly onClose: (() => void) | null;
  private lastDraw = 0;

  constructor(data: WorldData, parent: HTMLElement, options?: { onClose?: () => void }, renderer?: MapRenderer) {
    this.onClose = options?.onClose ?? null;
    this.renderer = renderer ?? new MapRenderer(data, (id, name) => mapLandmarkLabel({ id, name }));
    this.bounds = { ...this.renderer.index.bounds };

    this.root = document.createElement('div');
    this.root.className = 'campus-map-root hidden';
    this.root.innerHTML = `
      <div class="campus-map-title"><span>Penn State</span> University Park</div>
      <button type="button" class="campus-map-close" data-action="close-map" aria-label="Close map">Close <kbd>M</kbd></button>
      <div class="campus-map-tools">
        <button type="button" data-action="zoom-in" aria-label="Zoom in">+</button>
        <button type="button" data-action="zoom-out" aria-label="Zoom out">&minus;</button>
        <button type="button" data-action="recenter" aria-label="Center on player">&#x2316;</button>
      </div>
      <div class="campus-map-help"><span class="help-mouse">Scroll to zoom · drag to pan</span><span class="help-touch">Pinch to zoom · drag to pan</span></div>
    `;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'campus-map-canvas';
    this.canvas.width = 960;
    this.canvas.height = 700;
    this.root.prepend(this.canvas);
    parent.appendChild(this.root);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Campus map requires 2D canvas context');
    this.ctx = ctx;

    this.root.querySelector('[data-action="close-map"]')?.addEventListener('click', () => {
      // When Game provides onClose, it owns the transition (toggleMap + input).
      // Calling setOpen(false) first would make that toggle reopen the map.
      if (this.onClose) this.onClose();
      else this.setOpen(false);
    });
    this.root.querySelector('[data-action="zoom-in"]')?.addEventListener('click', () => this.zoomBy(1.4));
    this.root.querySelector('[data-action="zoom-out"]')?.addEventListener('click', () => this.zoomBy(1 / 1.4));
    this.root.querySelector('[data-action="recenter"]')?.addEventListener('click', () => this.recenter());

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('pointermove', this.onPointerMove);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('hidden', !open);
    if (open) {
      this.resize();
      // Open around the player at a walking-scale zoom.
      this.zoom = Math.max(this.zoom, 2.2);
      this.recenter();
    }
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  setPlayer(pose: MapPlayerPose): void {
    this.player = pose;
    if (!this.open) return;
    const now = performance.now();
    if (now - this.lastDraw > 33) this.draw();
  }

  private input() {
    return {
      bounds: this.bounds,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      zoom: this.zoom,
      panX: this.panX,
      panZ: this.panZ,
    };
  }

  /** World meters → canvas pixels (north up). */
  worldToCanvas(x: number, z: number): { x: number; y: number } {
    return projectWorldToMapCanvas(x, z, this.input());
  }

  /** The renderer view equal to projectWorldToMapCanvas for the current zoom and pan. */
  view(): MapView {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const scale = Math.min((w - 56) / (maxX - minX || 1), (h - 56) / (maxZ - minZ || 1)) * this.zoom;
    return {
      cx: (minX + maxX) * 0.5 + this.panX,
      cz: (minZ + maxZ) * 0.5 + this.panZ,
      scale,
      rotation: 0,
      width: w,
      height: h,
    };
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round((rect.width || 960) * dpr);
    const h = Math.round((rect.height || 700) * dpr);
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private dpr(): number {
    const rect = this.canvas.getBoundingClientRect();
    return rect.width > 0 ? this.canvas.width / rect.width : 1;
  }

  private zoomBy(f: number): void {
    this.zoom = Math.min(14, Math.max(0.6, this.zoom * f));
    this.draw();
  }

  recenter(): void {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    this.panX = this.player.x - (minX + maxX) * 0.5;
    this.panZ = this.player.z - (minZ + maxZ) * 0.5;
    this.draw();
  }

  draw(): void {
    // Rotation or a resized window while open: match the canvas to its new box.
    if (this.open) this.resize();
    this.lastDraw = performance.now();
    this.renderer.draw(this.ctx, this.view(), { labels: 'all', dpr: this.dpr(), player: this.player });
    // North arrow, top left of the canvas.
    const ctx = this.ctx;
    const d = this.dpr();
    ctx.save();
    ctx.translate(30 * d, 70 * d);
    ctx.fillStyle = 'rgba(255, 252, 244, 0.92)';
    ctx.beginPath();
    ctx.arc(0, 0, 15 * d, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#16305f';
    ctx.font = `700 ${12 * d}px "Avenir Next", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, 1 * d);
    ctx.restore();
  }

  dispose(): void {
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.root.remove();
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.open) return;
    event.preventDefault();
    // Zoom about the cursor.
    const rect = this.canvas.getBoundingClientRect();
    const d = this.dpr();
    const sx = (event.clientX - rect.left) * d;
    const sy = (event.clientY - rect.top) * d;
    const before = screenToWorld(this.view(), sx, sy);
    const factor = Math.exp(-event.deltaY * 0.0015);
    this.zoom = Math.min(14, Math.max(0.6, this.zoom * factor));
    const after = screenToWorld(this.view(), sx, sy);
    this.panX += before.x - after.x;
    this.panZ += before.z - after.z;
    this.draw();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.open) return;
    event.preventDefault();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
  };

  /** Zoom by `factor` keeping the map point under canvas pixel (sx, sy) fixed. */
  private zoomAbout(factor: number, sx: number, sy: number): void {
    const before = screenToWorld(this.view(), sx, sy);
    this.zoom = Math.min(14, Math.max(0.6, this.zoom * factor));
    const after = screenToWorld(this.view(), sx, sy);
    this.panX += before.x - after.x;
    this.panZ += before.z - after.z;
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const prev = this.pointers.get(event.pointerId);
    if (!prev || !this.open) return;
    const others = [...this.pointers.entries()].filter(([id]) => id !== event.pointerId);
    const d = this.dpr();
    if (others.length === 0) {
      const dx = (event.clientX - prev.x) * d;
      const dy = (event.clientY - prev.y) * d;
      const scale = this.view().scale;
      this.panX -= dx / scale;
      this.panZ -= dy / scale;
    } else {
      // Pinch with the first other finger: zoom by the change in spread,
      // pan by the midpoint's travel.
      const o = others[0]![1];
      const before = Math.hypot(prev.x - o.x, prev.y - o.y);
      const after = Math.hypot(event.clientX - o.x, event.clientY - o.y);
      const rect = this.canvas.getBoundingClientRect();
      const mx0 = ((prev.x + o.x) / 2 - rect.left) * d;
      const my0 = ((prev.y + o.y) / 2 - rect.top) * d;
      const mx1 = ((event.clientX + o.x) / 2 - rect.left) * d;
      const my1 = ((event.clientY + o.y) / 2 - rect.top) * d;
      if (before > 4 && after > 4) this.zoomAbout(after / before, mx0, my0);
      const scale = this.view().scale;
      this.panX -= (mx1 - mx0) / scale;
      this.panZ -= (my1 - my0) / scale;
    }
    prev.x = event.clientX;
    prev.y = event.clientY;
    this.draw();
  };
}
