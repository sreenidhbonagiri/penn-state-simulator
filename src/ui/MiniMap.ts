import { MapRenderer } from './map/MapRenderer';
import type { MapPlayerPose } from './CampusMap';

/** Metres from the centre to the rim of the minimap. */
export const MINIMAP_RADIUS_M = 95;

/** Screen offset of the north marker on the rim for a heading-up map turned by `rotation`. */
export function northMarkerOffset(rotation: number, r: number): { x: number; y: number } {
  // World north (−Z) at screen angle `rotation` from straight up.
  return { x: r * Math.sin(rotation), y: -r * Math.cos(rotation) };
}

/**
 * Round heading-up minimap, top left: the map turns with the camera so
 * "up" is the way the camera looks; N rides the rim.
 */
export class MiniMap {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly north: HTMLElement;
  private readonly placeLabel: HTMLElement;
  private lastDraw = 0;
  private place = '';

  constructor(
    private readonly renderer: MapRenderer,
    parent: HTMLElement,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'minimap hidden';
    this.root.innerHTML = `
      <div class="minimap-dial">
        <canvas class="minimap-canvas" aria-label="Minimap"></canvas>
        <div class="minimap-north">N</div>
      </div>
      <div class="minimap-place"></div>
    `;
    this.canvas = this.root.querySelector('canvas')!;
    this.north = this.root.querySelector('.minimap-north')!;
    this.placeLabel = this.root.querySelector('.minimap-place')!;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap requires a 2D canvas context');
    this.ctx = ctx;
    parent.appendChild(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  setPlace(name: string): void {
    if (name === this.place) return;
    this.place = name;
    this.placeLabel.textContent = name;
  }

  /** Redraw (about 30 Hz). `cameraYaw` turns the map so the camera's forward is up. */
  update(player: MapPlayerPose, cameraYaw: number, force = false): void {
    const now = performance.now();
    if (!force && now - this.lastDraw < 33) return;
    this.lastDraw = now;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(rect.width * dpr);
    if (this.canvas.width !== size) {
      this.canvas.width = size;
      this.canvas.height = size;
    }
    // Camera forward is (−sin yaw, −cos yaw); rotating the map by yaw puts it at screen up.
    const rotation = cameraYaw;
    this.renderer.draw(
      this.ctx,
      { cx: player.x, cz: player.z, scale: size / 2 / MINIMAP_RADIUS_M, rotation, width: size, height: size },
      { labels: 'all', dpr, player, compact: true },
    );
    const r = rect.width / 2;
    const o = northMarkerOffset(rotation, r - 1);
    this.north.style.transform = `translate(${(r + o.x).toFixed(1)}px, ${(r + o.y).toFixed(1)}px) translate(-50%, -50%)`;
  }

  dispose(): void {
    this.root.remove();
  }
}
