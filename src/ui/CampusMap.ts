import type { WorldData } from '../data/WorldData';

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
 * Canvas 2D campus map from baked world.json. +X east, −Z north (same as world).
 * Drawn with north up: screenY decreases as world Z decreases.
 */
export class CampusMap {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly data: WorldData;
  private readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private open = false;
  private zoom = 1;
  private panX = 0;
  private panZ = 0;
  private dragging = false;
  private lastMx = 0;
  private lastMy = 0;
  private player: MapPlayerPose = { x: 0, z: 0, yaw: 0 };
  private readonly onClose: (() => void) | null;

  constructor(
    data: WorldData,
    parent: HTMLElement,
    options?: { onClose?: () => void },
  ) {
    this.data = data;
    this.onClose = options?.onClose ?? null;
    this.bounds = { ...data.region.bbox } as unknown as {
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
    };
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const b of data.buildings) {
      if (b.parentId) continue;
      for (const p of b.footprint.outer) {
        minX = Math.min(minX, p[0]!);
        maxX = Math.max(maxX, p[0]!);
        minZ = Math.min(minZ, p[1]!);
        maxZ = Math.max(maxZ, p[1]!);
      }
    }
    if (Number.isFinite(minX)) {
      this.bounds = { minX, maxX, minZ, maxZ };
    }

    this.root = document.createElement('div');
    this.root.className = 'campus-map-root hidden';
    this.root.innerHTML = `
      <button type="button" class="campus-map-close" data-action="close-map" aria-label="Close map">Close</button>
    `;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'campus-map-canvas';
    this.canvas.width = 960;
    this.canvas.height = 700;
    this.root.appendChild(this.canvas);
    parent.appendChild(this.root);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Campus map requires 2D canvas context');
    this.ctx = ctx;

    this.root
      .querySelector('[data-action="close-map"]')
      ?.addEventListener('click', () => {
        // When Game provides onClose, it owns the transition (toggleMap + input).
        // Calling setOpen(false) first would make that toggle reopen the map.
        if (this.onClose) {
          this.onClose();
        } else {
          this.setOpen(false);
        }
      });

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointermove', this.onPointerMove);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('hidden', !open);
    if (open) this.draw();
  }

  toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  setPlayer(pose: MapPlayerPose): void {
    this.player = pose;
    if (this.open) this.draw();
  }

  /** World meters → canvas pixels (north up). */
  worldToCanvas(x: number, z: number): { x: number; y: number } {
    return projectWorldToMapCanvas(x, z, {
      bounds: this.bounds,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      zoom: this.zoom,
      panX: this.panX,
      panZ: this.panZ,
    });
  }

  draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(10, 22, 36, 0.96)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    // Lawn backdrop
    ctx.fillStyle = 'rgba(78, 118, 72, 0.42)';
    ctx.fillRect(22, 22, w - 44, h - 44);

    // Roads — darker asphalt, thicker
    ctx.fillStyle = 'rgba(52, 54, 58, 0.92)';
    ctx.strokeStyle = 'rgba(36, 38, 42, 0.95)';
    ctx.lineWidth = 1;
    for (const road of this.data.roads) {
      this.fillRing(road.polygon.outer);
    }

    // Sidewalks / paths — light concrete, distinct from roads
    ctx.strokeStyle = 'rgba(210, 205, 195, 0.88)';
    ctx.lineWidth = 1.6;
    for (const path of this.data.paths) {
      this.strokeRing(path.polygon.outer);
    }

    // Buildings — warm stone, stronger outline
    ctx.fillStyle = 'rgba(198, 178, 148, 0.92)';
    ctx.strokeStyle = 'rgba(55, 42, 28, 0.55)';
    ctx.lineWidth = 0.9;
    for (const b of this.data.buildings) {
      if (b.parentId) continue;
      this.fillRing(b.footprint.outer);
    }

    // Landmark labels with simple deconfliction
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    ctx.font = '600 13px "IBM Plex Sans", sans-serif';
    for (const lm of this.data.landmarks) {
      const p = this.worldToCanvas(lm.x, lm.z);
      const text = mapLandmarkLabel(lm);
      const tw = ctx.measureText(text).width;
      let lx = p.x + 8;
      let ly = p.y - 8;
      const box = { x: lx, y: ly - 12, w: tw + 4, h: 16 };
      let attempts = 0;
      while (
        attempts < 8 &&
        placed.some(
          (q) =>
            box.x < q.x + q.w &&
            box.x + box.w > q.x &&
            box.y < q.y + q.h &&
            box.y + box.h > q.y,
        )
      ) {
        ly += 14;
        box.y = ly - 12;
        attempts += 1;
      }
      placed.push({ ...box });
      ctx.beginPath();
      ctx.fillStyle = '#ffffff';
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5f7fb';
      ctx.fillText(text, lx, ly);
    }

    // Player — arrow tip is drawn toward canvas −Y (north / world −Z).
    const pp = this.worldToCanvas(this.player.x, this.player.z);
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.rotate(mapPlayerArrowRotation(this.player.yaw));
    ctx.fillStyle = '#4ea1ff';
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(245,247,251,0.85)';
    ctx.font = '12px "IBM Plex Sans", sans-serif';
    ctx.fillText('Campus map · scroll zoom · drag pan · M or Close', 24, h - 22);
    ctx.fillText('N', w - 32, 34);
  }

  dispose(): void {
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.root.remove();
  }

  private strokeRing(ring: number[][]): void {
    if (ring.length < 2) return;
    const ctx = this.ctx;
    ctx.beginPath();
    const first = this.worldToCanvas(ring[0]![0]!, ring[0]![1]!);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < ring.length; i++) {
      const p = this.worldToCanvas(ring[i]![0]!, ring[i]![1]!);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  private fillRing(ring: number[][]): void {
    if (ring.length < 3) return;
    const ctx = this.ctx;
    ctx.beginPath();
    const first = this.worldToCanvas(ring[0]![0]!, ring[0]![1]!);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < ring.length; i++) {
      const p = this.worldToCanvas(ring[i]![0]!, ring[i]![1]!);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.open) return;
    event.preventDefault();
    const factor = event.deltaY > 0 ? 0.9 : 1.1;
    this.zoom = Math.min(4, Math.max(0.6, this.zoom * factor));
    this.draw();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.open) return;
    this.dragging = true;
    this.lastMx = event.clientX;
    this.lastMy = event.clientY;
  };

  private readonly onPointerUp = (): void => {
    this.dragging = false;
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging || !this.open) return;
    const dx = event.clientX - this.lastMx;
    const dy = event.clientY - this.lastMy;
    this.lastMx = event.clientX;
    this.lastMy = event.clientY;
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const width = maxX - minX || 1;
    const height = maxZ - minZ || 1;
    const scale =
      Math.min(
        (this.canvas.width - 56) / width,
        (this.canvas.height - 56) / height,
      ) * this.zoom;
    this.panX -= dx / scale;
    this.panZ += dy / scale;
    this.draw();
  };
}
