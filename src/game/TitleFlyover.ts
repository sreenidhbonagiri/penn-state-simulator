import * as THREE from 'three';

/**
 * Title-screen flyover: the camera drifts on a slow arc around each landmark
 * in turn, with a short fade to the next. Positions are in world metres
 * (+X east, -Z north); the azimuth is measured from south (+Z) toward east.
 */
export interface FlyoverShot {
  name: string;
  caption: string;
  x: number;
  z: number;
  /** Orbit radius and camera height above the landmark's ground (m). */
  radius: number;
  height: number;
  /** Look-at height above ground (m). */
  lookY: number;
  /** Start azimuth and how far the arc travels during the shot (rad). */
  azimuth: number;
  sweep: number;
}

export const FLYOVER_SHOTS: FlyoverShot[] = [
  { name: 'Old Main', caption: 'The bell tower over the Old Main lawn', x: 1, z: 4, radius: 125, height: 30, lookY: 20, azimuth: -0.35, sweep: 0.55 },
  { name: 'Pattee and Paterno Library', caption: 'Pattee Mall and the library steps', x: -265, z: -175, radius: 150, height: 58, lookY: 10, azimuth: 0.05, sweep: 0.45 },
  { name: 'Hetzel Union Building', caption: 'The HUB and its lawn', x: 154, z: -186, radius: 130, height: 40, lookY: 6, azimuth: -0.55, sweep: 0.45 },
  { name: 'Eisenhower Auditorium', caption: 'Eisenhower Auditorium on Shortlidge Road', x: 111, z: -563, radius: 135, height: 48, lookY: 10, azimuth: -1.9, sweep: 0.45 },
  { name: 'Westgate Building', caption: 'Westgate, bridging Atherton Street', x: -480, z: 301, radius: 130, height: 24, lookY: 10, azimuth: 0.15, sweep: 0.4 },
  { name: 'Beaver Stadium', caption: 'Beaver Stadium in the shadow of Mount Nittany', x: 545, z: -1712, radius: 380, height: 110, lookY: 15, azimuth: -0.9, sweep: 0.35 },
];

export const SHOT_SECONDS = 11;
export const FADE_SECONDS = 0.9;

export interface FlyoverFrame {
  shot: FlyoverShot;
  index: number;
  /** 0 clear .. 1 black (fade between shots). */
  fade: number;
}

/** Camera pose for time `t` (seconds since the title opened). */
export function flyoverFrame(
  t: number,
  camera: THREE.PerspectiveCamera,
  ground: (x: number, z: number) => number,
  shots: FlyoverShot[] = FLYOVER_SHOTS,
): FlyoverFrame {
  const time = Math.max(0, t);
  const index = Math.floor(time / SHOT_SECONDS) % shots.length;
  const shot = shots[index]!;
  const local = time % SHOT_SECONDS;
  const u = local / SHOT_SECONDS;
  // Ease the arc so each shot settles rather than cutting at full speed.
  const eased = u * u * (3 - 2 * u) * 0.35 + u * 0.65;
  const a = shot.azimuth + shot.sweep * eased;
  const g = ground(shot.x, shot.z);
  const camX = shot.x + Math.sin(a) * shot.radius;
  const camZ = shot.z + Math.cos(a) * shot.radius;
  const camY = Math.max(g + shot.height, ground(camX, camZ) + 6);
  camera.position.set(camX, camY, camZ);
  camera.up.set(0, 1, 0);
  camera.lookAt(shot.x, g + shot.lookY, shot.z);
  camera.updateMatrixWorld(true);

  const edge = Math.min(local, SHOT_SECONDS - local);
  const fade = edge < FADE_SECONDS ? 1 - edge / FADE_SECONDS : 0;
  return { shot, index, fade: time < FADE_SECONDS ? 0 : fade };
}
