import * as THREE from 'three';

/**
 * Trailer mode (?trailer=1): one scripted 15-second take for screen
 * recording. No UI, no input, 16:9, max quality. Press R to restart.
 *
 * World coordinates are metres: +X east, -Z north, Old Main near the origin.
 * Every timing, position and hour below can be tweaked; reload to see it.
 */

// ── Timeline (seconds) ──────────────────────────────────────────────────────
export const SHOT = {
  /** 1. Golden-hour aerial pushing in on the Old Main bell tower. */
  aerialEnd: 3,
  /** 2. Glide down to the third-person chase behind the bike. */
  landEnd: 7,
  /** 3. Riding on past the HUB with a slight sway. */
  rideEnd: 10,
  /** 4. Rise and pull back to Beaver Stadium and Mount Nittany. */
  revealEnd: 14,
  /** 5. Sunset to night, then hold. */
  nightEnd: 14.5,
  /** Freeze on the last frame. */
  end: 15,
} as const;

/** Render quality for the take (lower these if your machine drops below 60 fps). */
export const RENDER = { maxPixelRatio: 2, shadowMapSize: 4096 };

/**
 * Sky domes baked during the black pre-roll (a live rebuild hitches ~100 ms):
 * the take swaps to the nearest one as the clock moves. More = smoother sky
 * changes, but each costs ~10 MB of GPU memory and ~0.1 s of pre-roll.
 */
export const SKY_HOURS = [17.8, 17.92, 18.04, 18.16, 18.28, 18.4, 18.5, 18.65, 18.8, 19.0, 19.25, 19.5];

/** Students for the take: more than gameplay's quiet-lawn level so the frame feels alive. */
export const CROWD = { max: 64, quiet: 34, spawnMin: 14, spawnMax: 60 };

/** Black screen before the take while shaders, shadows and students warm up. */
export const PREROLL_SECONDS = 1.2;

// ── Time of day (State College local hours) ─────────────────────────────────
/** Calendar day for the sun's path; null keeps today. Format 'YYYY-MM-DD'. */
export const DATE: string | null = '2026-10-18';
/** Late golden hour at the start, sunset by the stadium reveal, then night. */
export const HOUR_START = 17.8;
export const HOUR_SUNSET = 18.5;
export const HOUR_NIGHT = 19.5;

// ── Landmarks ───────────────────────────────────────────────────────────────
export const OLD_MAIN_TOWER = { x: 1, z: 4, lookHeight: 30 };
export const BEAVER_STADIUM = { x: 545, z: -1712 };

// ── Shot 1: aerial (camera from → to, both looking at the bell tower) ───────
export const AERIAL_FROM = { x: -92, y: 76, z: 172 };
export const AERIAL_TO = { x: -40, y: 48, z: 95 };
/** The glide stays at least this high over the roofs until its last stretch. */
export const GLIDE_MIN_HEIGHT = 62;

// ── Shots 2–3: the ride (path the bike follows, in order) ───────────────────
// Down the middle of Pollock Road (its OSM centreline) along Old Main's north
// side and past the HUB; the busy sidewalks either side stay clear of the bike.
export const RIDE_PATH: Array<[number, number]> = [
  [-39.5, -79.0],
  [37.2, -156.5],
  [82.3, -206.1],
  [120.2, -249.8],
  [165.3, -304.9],
  [206.5, -355.8],
];
/** Bike top speed (m/s); the in-game sprint is 11. */
export const RIDE_SPEED = 14;
/** When the bike sets off, and how long it takes to reach top speed. */
export const RIDE_START = 0.6;
export const RIDE_RAMP = 1.2;

// ── Chase camera (bike-relative: behind, up, to the right) ──────────────────
/** Where the glide comes down: high behind the bike, over the open road. */
export const GLIDE_APPROACH = { behind: 28, up: 50, right: 0, lookAhead: 18, lookUp: 1.0 };
export const CHASE = { behind: 6.4, up: 2.3, right: 0.6, lookAhead: 9, lookUp: 1.1, fov: 52 };
/**
 * Shot 3 swings the camera out to the bike's left (negative right), looking
 * ahead across the bike so the HUB, on the road's right, fills the background.
 */
export const RIDE_SIDE = { behind: 2.5, up: 1.6, right: -6.0, lookAhead: 3, lookUp: 1.7, fov: 54 };
/** Shot 4 first slides over the road centre behind the bike (clear of roadside trees), then climbs. */
export const LIFT = { behind: 9, up: 2.4, right: 0, lookAhead: 8, lookUp: 1.4 };
export const SWAY = { side: 0.35, up: 0.18, roll: 0.025, hz: 0.45 };

// ── Shot 4: reveal (camera end pose and what it looks at) ───────────────────
// The stadium sits left of centre with Mount Nittany's ridge rising beyond on the right.
export const REVEAL_POS = { x: 0, y: 230, z: -700 };
export const REVEAL_LOOK = { x: 1149, y: -20, z: -1664 };
export const REVEAL_FOV = 36;
/** Aerial field of view (degrees, vertical). */
export const AERIAL_FOV = 42;

// ─────────────────────────────────────────────────────────────────────────────

/** True when the page asked for trailer mode. */
export function trailerRequested(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('trailer') === '1';
}

/** Largest 16:9 box that fits the window (CSS pixels). */
export function trailerViewport(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, Math.min(width, Math.floor((height * 16) / 9)));
  return { width: w, height: Math.max(1, Math.round((w * 9) / 16)) };
}

/** What the game lends the trailer. */
export interface TrailerHost {
  /** Avatar and crowd have loaded (or failed), so the take can start. */
  ready(): boolean;
  ground(x: number, z: number): number;
  /** Bake the sky domes for these hours (slow; before the take). */
  bakeSkies(hours: readonly number[]): void;
  /** Light the campus for this hour and show the nearest baked sky. */
  setHour(hour: number): void;
  /** Put the bike and rider here (yaw: 0 faces north, +PI/2 faces west). */
  ride(dt: number, x: number, z: number, yaw: number, speed: number, lean: number): void;
  /** Students, sun shadows, detail and grass around this view. */
  stepWorld(dt: number, camera: THREE.PerspectiveCamera, detailAt: { x: number; z: number }, crowd: boolean): void;
  /** Send students walking near the ride while nobody is watching. */
  warmCrowd(at: { x: number; z: number }, seconds: number): void;
  render(camera: THREE.PerspectiveCamera): void;
}

type Vec3 = { x: number; y: number; z: number };

const smoother = (u: number): number => {
  const t = Math.min(1, Math.max(0, u));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const span = (t: number, a: number, b: number): number => (t - a) / (b - a);
const mix = (a: number, b: number, w: number): number => a + (b - a) * w;
const mix3 = (a: Vec3, b: Vec3, w: number): Vec3 => ({ x: mix(a.x, b.x, w), y: mix(a.y, b.y, w), z: mix(a.z, b.z, w) });

/** Arc-length lookup on a smoothed polyline (Catmull-Rom, sampled). */
class Path {
  private readonly pts: Array<{ x: number; z: number; d: number }> = [];
  readonly length: number;

  constructor(points: Array<[number, number]>) {
    const p = points.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(p, false, 'centripetal');
    const samples = curve.getSpacedPoints(Math.max(64, points.length * 40));
    let d = 0;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]!;
      if (i > 0) d += Math.hypot(s.x - samples[i - 1]!.x, s.z - samples[i - 1]!.z);
      this.pts.push({ x: s.x, z: s.z, d });
    }
    this.length = d;
  }

  /** Position at distance d (clamped to the path). */
  at(d: number): { x: number; z: number } {
    const pts = this.pts;
    const dist = Math.min(this.length, Math.max(0, d));
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid]!.d <= dist) lo = mid;
      else hi = mid;
    }
    const a = pts[lo]!;
    const b = pts[hi]!;
    const w = b.d > a.d ? (dist - a.d) / (b.d - a.d) : 0;
    return { x: mix(a.x, b.x, w), z: mix(a.z, b.z, w) };
  }

  /** Heading (game yaw) at distance d, from a short chord. */
  yawAt(d: number): number {
    const a = this.at(d - 1.5);
    const b = this.at(d + 1.5);
    return Math.atan2(-(b.x - a.x), -(b.z - a.z));
  }
}

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class Trailer {
  readonly camera = new THREE.PerspectiveCamera(AERIAL_FOV, 16 / 9, 0.5, 6000);
  private readonly path = new Path(RIDE_PATH);
  private readonly curtain: HTMLDivElement;
  private phase: 'loading' | 'preroll' | 'running' | 'frozen' = 'loading';
  private startMs = 0;
  private prerollMs = 0;
  private lastHour = NaN;
  private lastRideT = 0;

  constructor(private readonly host: TrailerHost) {
    document.documentElement.classList.add('trailer-mode');
    this.curtain = document.createElement('div');
    this.curtain.id = 'trailer-curtain';
    document.body.appendChild(this.curtain);
    window.addEventListener('keydown', this.onKey);
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.code !== 'KeyR' || e.repeat || this.phase === 'loading') return;
    e.preventDefault();
    this.begin(performance.now());
  };

  /** Called every animation frame instead of the game's own tick. */
  frame(nowMs: number, dt: number): void {
    if (this.phase === 'loading') {
      if (!this.host.ready()) return;
      this.phase = 'preroll';
      this.prerollMs = nowMs;
      this.warmUp();
      return;
    }
    if (this.phase === 'preroll') {
      // Keep drawing the opening frame under the curtain so it is compiled.
      this.pose(0, 0);
      this.host.render(this.camera);
      if (nowMs - this.prerollMs >= PREROLL_SECONDS * 1000) this.begin(nowMs);
      return;
    }
    if (this.phase === 'running') {
      const t = (nowMs - this.startMs) / 1000;
      if (t >= SHOT.end) {
        this.pose(SHOT.end, 0);
        this.phase = 'frozen';
      } else {
        this.pose(t, dt);
      }
    }
    this.host.render(this.camera);
  }

  private begin(nowMs: number): void {
    this.startMs = nowMs;
    this.lastRideT = 0;
    this.lastHour = NaN;
    this.phase = 'running';
    this.pose(0, 0);
    this.curtain.classList.add('open');
  }

  /** Draw each shot's key view once and get students walking before the take. */
  private warmUp(): void {
    this.host.bakeSkies(SKY_HOURS);
    for (const t of [SHOT.revealEnd, SHOT.rideEnd, SHOT.landEnd, 0]) {
      this.pose(t, 0);
      this.host.render(this.camera);
    }
    const mid = this.path.at(RIDE_SPEED * ((SHOT.landEnd + SHOT.rideEnd) / 2 - RIDE_START));
    this.host.warmCrowd(mid, 25);
    this.pose(0, 0);
  }

  private hourAt(t: number): number {
    if (t <= SHOT.revealEnd) return mix(HOUR_START, HOUR_SUNSET, smoother(t / SHOT.revealEnd) * 0.5 + (t / SHOT.revealEnd) * 0.5);
    return mix(HOUR_SUNSET, HOUR_NIGHT, smoother(span(t, SHOT.revealEnd, SHOT.nightEnd)));
  }

  /** Bike pose at time t: rolling at RIDE_SPEED from RIDE_START. */
  private rideAt(t: number): { x: number; z: number; yaw: number; speed: number; lean: number; d: number } {
    // Pushes off and reaches top speed over RIDE_RAMP seconds.
    const tau = Math.max(0, t - RIDE_START);
    const d = tau < RIDE_RAMP ? (RIDE_SPEED * tau * tau) / (2 * RIDE_RAMP) : RIDE_SPEED * (tau - RIDE_RAMP / 2);
    const speedNow = RIDE_SPEED * Math.min(1, tau / RIDE_RAMP);
    const p = this.path.at(d);
    const yaw = this.path.yawAt(d);
    const ahead = this.path.yawAt(d + RIDE_SPEED * 0.6);
    const turnRate = (wrapAngle(ahead - yaw) / 0.6) * (speedNow / RIDE_SPEED);
    // Balanced lean for the turn (right turn leans right), as the bike does.
    const lean = Math.max(-0.4, Math.min(0.4, Math.atan((-speedNow * turnRate) / 9.81)));
    const moving = d < this.path.length;
    return { ...p, yaw, speed: moving ? speedNow : 0, lean: moving ? lean : 0, d };
  }

  /** Bike-relative camera offset → world pose. */
  private chasePose(
    ride: { x: number; z: number; yaw: number },
    c: { behind: number; up: number; right: number; lookAhead: number; lookUp: number },
  ): { pos: Vec3; look: Vec3 } {
    const fx = -Math.sin(ride.yaw);
    const fz = -Math.cos(ride.yaw);
    const rx = -fz;
    const rz = fx;
    const g = this.host.ground(ride.x, ride.z);
    const px = ride.x - fx * c.behind + rx * c.right;
    const pz = ride.z - fz * c.behind + rz * c.right;
    const py = Math.max(g, this.host.ground(px, pz)) + c.up;
    const lx = ride.x + fx * c.lookAhead;
    const lz = ride.z + fz * c.lookAhead;
    return { pos: { x: px, y: py, z: pz }, look: { x: lx, y: this.host.ground(lx, lz) + c.lookUp, z: lz } };
  }

  private pose(t: number, dt: number): void {
    // Light: the hour drifts through golden hour, then drops to night.
    const hour = this.hourAt(t);
    if (hour !== this.lastHour) {
      this.host.setHour(hour);
      this.lastHour = hour;
    }

    // Bike: from RIDE_START, at full speed along the path.
    const rideDt = Math.max(0, t - this.lastRideT);
    this.lastRideT = t;
    const ride = this.rideAt(t);
    this.host.ride(dt > 0 ? rideDt : 0, ride.x, ride.z, ride.yaw, ride.speed, ride.lean);

    const tower: Vec3 = {
      x: OLD_MAIN_TOWER.x,
      y: this.host.ground(OLD_MAIN_TOWER.x, OLD_MAIN_TOWER.z) + OLD_MAIN_TOWER.lookHeight,
      z: OLD_MAIN_TOWER.z,
    };
    const chase = this.chasePose(ride, CHASE);

    let pos: Vec3;
    let look: Vec3;
    let fov: number;
    let roll = 0;
    if (t < SHOT.aerialEnd) {
      // 1. Slow push in on the bell tower (eased in, still moving at the end).
      pos = this.aerialPos(t);
      look = tower;
      fov = AERIAL_FOV;
    } else if (t < SHOT.landEnd) {
      // 2. Glide down into the chase behind the bike.
      const u = span(t, SHOT.aerialEnd, SHOT.landEnd);
      const w = smoother(u);
      // Over the roofs to a point high behind the bike, then down the open
      // road into the chase. It starts from where the push-in would have
      // carried on, so it never stops dead.
      const approach = this.chasePose(ride, GLIDE_APPROACH);
      // One easing over most of the shot keeps the glide's speed even.
      const w1 = smoother(Math.min(1, u / 0.8));
      pos = mix3(this.aerialPos(t), approach.pos, w1);
      // Never lower than the treetops on the way (easing to the approach height).
      pos.y = Math.max(pos.y, this.host.ground(pos.x, pos.z) + mix(GLIDE_MIN_HEIGHT, GLIDE_APPROACH.up, w1));
      // Then a steep dive down the road, straight in behind the rider.
      pos = mix3(pos, chase.pos, smoother(span(u, 0.55, 1)));
      look = mix3(tower, chase.look, smoother(Math.min(1, w * 1.35)));
      fov = mix(AERIAL_FOV, CHASE.fov, w);
    } else if (t < SHOT.rideEnd) {
      // 3. Swing out to the bike's side with a slow handheld sway.
      const side = this.sidePoseAt(t);
      pos = side.pos;
      look = side.look;
      roll = side.roll;
      fov = side.fov;
    } else {
      // 4–5. Rise and pull back to the stadium, then hold through the night fall.
      // Starts from the live side shot (still travelling with the bike) and
      // slides over the open road behind the rider before climbing.
      const tc = Math.min(t, SHOT.revealEnd);
      const side = this.sidePoseAt(t);
      const lift = this.chasePose(this.rideAt(t), LIFT);
      const wC = smoother(span(tc, SHOT.rideEnd, SHOT.rideEnd + 0.8));
      const rideEndPose = { ...side, pos: mix3(side.pos, lift.pos, wC), look: mix3(side.look, lift.look, wC) };
      const w = smoother(span(tc, SHOT.rideEnd + 0.8, SHOT.revealEnd));
      // Height leads, distance follows: it climbs clear of the roofs before it travels.
      const wUp = smoother(span(tc, SHOT.rideEnd + 0.4, SHOT.rideEnd + 2.6));
      pos = {
        x: mix(rideEndPose.pos.x, REVEAL_POS.x, w),
        y: mix(rideEndPose.pos.y, REVEAL_POS.y, wUp),
        z: mix(rideEndPose.pos.z, REVEAL_POS.z, w),
      };
      // The look target turns first, so the stadium comes into view early.
      const wLook = smoother(Math.min(1, span(Math.min(t, SHOT.revealEnd), SHOT.rideEnd + 0.5, SHOT.rideEnd + 2.9)));
      look = mix3(rideEndPose.look, REVEAL_LOOK, wLook);
      fov = mix(RIDE_SIDE.fov, REVEAL_FOV, w);
      roll = rideEndPose.roll * (1 - w);
      if (t > SHOT.revealEnd) {
        // A last, barely-there drift so the hold is not dead still before the freeze.
        const k = Math.min(t, SHOT.end) - SHOT.revealEnd;
        pos.y += k * 0.8;
      }
    }

    const cam = this.camera;
    cam.position.set(pos.x, pos.y, pos.z);
    cam.up.set(0, 1, 0);
    cam.lookAt(look.x, look.y, look.z);
    if (roll !== 0) cam.rotateZ(roll);
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);

    // Detail follows the bike on the ground and the stadium once in the air.
    const toStadium = t <= SHOT.rideEnd ? 0 : smoother(span(t, SHOT.rideEnd + 1, SHOT.revealEnd));
    const detailAt = {
      x: mix(t < SHOT.aerialEnd ? tower.x : ride.x, BEAVER_STADIUM.x, toStadium * 0.5),
      z: mix(t < SHOT.aerialEnd ? tower.z : ride.z, BEAVER_STADIUM.z, toStadium * 0.5),
    };
    this.host.stepWorld(this.phase === 'frozen' ? 0 : dt, cam, detailAt, true);
  }

  /** Shot 1's push-in, carried on past its end at the same speed (for shot 2). */
  private aerialPos(t: number): Vec3 {
    const u = t / SHOT.aerialEnd;
    // Eases in; leaves at 0.4 of the full move per shot length (its end slope).
    const w = u < 1 ? u * u * (3 - 2 * u) * 0.6 + u * 0.4 : 1 + (u - 1) * 0.4;
    return mix3(AERIAL_FROM, AERIAL_TO, w);
  }

  /**
   * Shot 3's camera at time t: the chase swinging out to the bike's side
   * with sway (shot 4 lifts off from this, so it is defined past rideEnd).
   */
  private sidePoseAt(t: number): { pos: Vec3; look: Vec3; roll: number; fov: number } {
    const ride = this.rideAt(t);
    const w = smoother(span(t, SHOT.landEnd, SHOT.landEnd + 2));
    const c = {
      behind: mix(CHASE.behind, RIDE_SIDE.behind, w),
      up: mix(CHASE.up, RIDE_SIDE.up, w),
      right: mix(CHASE.right, RIDE_SIDE.right, w),
      lookAhead: mix(CHASE.lookAhead, RIDE_SIDE.lookAhead, w),
      lookUp: mix(CHASE.lookUp, RIDE_SIDE.lookUp, w),
    };
    const pose = this.chasePose(ride, c);
    const sway = smoother(span(t, SHOT.landEnd, SHOT.landEnd + 1));
    const ph = (t - SHOT.landEnd) * Math.PI * 2 * SWAY.hz;
    pose.pos.x += Math.cos(ride.yaw) * Math.sin(ph) * SWAY.side * sway;
    pose.pos.z += -Math.sin(ride.yaw) * Math.sin(ph) * SWAY.side * sway;
    pose.pos.y += Math.sin(ph * 1.7 + 0.6) * SWAY.up * sway;
    const roll = Math.sin(ph * 0.8 + 1.1) * SWAY.roll * sway;
    return { ...pose, roll, fov: mix(CHASE.fov, RIDE_SIDE.fov, w) };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.curtain.remove();
    document.documentElement.classList.remove('trailer-mode');
  }
}
