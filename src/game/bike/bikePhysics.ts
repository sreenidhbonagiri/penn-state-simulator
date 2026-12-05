/**
 * Bicycle handling as a pure step function (no three.js objects), so it can be
 * tested and reused. A kinematic bicycle model: the rear wheel follows the
 * heading, the front wheel's steer angle sets the turn rate (speed x tan(steer)
 * / wheelbase), and the visual lean is the angle that balances that turn.
 *
 * Yaw convention matches the player: forward is (-sin yaw, -cos yaw), so a
 * right turn (D) lowers yaw.
 */

export interface BikeConfig {
  /** Cruising top speed (m/s). About 27 km/h. */
  cruiseSpeed: number;
  /** Top speed while holding Shift (m/s). */
  sprintSpeed: number;
  accel: number;
  sprintAccel: number;
  /** Deceleration while holding S (m/s^2). */
  brake: number;
  /** Rolling and air drag while coasting (m/s^2 at cruise speed). */
  coastDrag: number;
  /** Slow backward walk-the-bike speed (m/s). */
  reverseSpeed: number;
  /** Steer angle at walking pace (rad); less at speed. */
  maxSteer: number;
  /** How fast the bars turn (1/s). */
  steerResponse: number;
  wheelbase: number;
  wheelRadius: number;
  /** Max visual lean (rad). */
  maxLean: number;
  /** Crank turns per wheel turn (1 / gear ratio). */
  crankRatio: number;
}

export const DEFAULT_BIKE_CONFIG: Readonly<BikeConfig> = {
  cruiseSpeed: 7.5,
  sprintSpeed: 11,
  accel: 3.2,
  sprintAccel: 4.2,
  brake: 7,
  coastDrag: 0.45,
  reverseSpeed: 1.4,
  maxSteer: 0.55,
  steerResponse: 7,
  wheelbase: 1.06,
  wheelRadius: 0.34,
  maxLean: 0.42,
  crankRatio: 1 / 2.6,
};

export interface BikeState {
  speed: number;
  yaw: number;
  /** Front wheel steer angle (rad); positive turns left. */
  steer: number;
  /** Visual lean (rad); positive leans right. */
  lean: number;
  /** Wheel rotation (rad). */
  wheelAngle: number;
  /** Crank rotation (rad); only advances while pedalling. */
  crankAngle: number;
  pedalling: boolean;
}

export interface BikeInput {
  forward: number;
  right: number;
  sprint: boolean;
}

export function createBikeState(yaw = 0): BikeState {
  return { speed: 0, yaw, steer: 0, lean: 0, wheelAngle: 0, crankAngle: 0, pedalling: false };
}

const G = 9.81;

function approach(value: number, target: number, rate: number, dt: number): number {
  const t = 1 - Math.exp(-rate * dt);
  return value + (target - value) * t;
}

/**
 * Advance the bike by dt. `grade` is rise over run along the heading (uphill
 * positive), which slows the bike going up and speeds it going down.
 */
export function stepBike(
  state: BikeState,
  input: BikeInput,
  dt: number,
  grade = 0,
  config: BikeConfig = DEFAULT_BIKE_CONFIG,
): BikeState {
  const s = { ...state };
  if (!(dt > 0)) return s;

  const top = input.sprint ? config.sprintSpeed : config.cruiseSpeed;
  const accel = input.sprint ? config.sprintAccel : config.accel;
  s.pedalling = false;

  if (input.forward > 0) {
    if (s.speed < 0) s.speed = Math.min(0, s.speed + config.brake * dt);
    else if (s.speed < top) {
      // Pedalling eases off toward top speed instead of hitting a wall.
      const room = 1 - s.speed / top;
      s.speed = Math.min(top, s.speed + accel * Math.max(0.15, room) * dt);
      s.pedalling = true;
    } else {
      s.speed = Math.max(top, s.speed - config.coastDrag * dt);
      s.pedalling = true;
    }
  } else if (input.forward < 0) {
    if (s.speed > 0.05) s.speed = Math.max(0, s.speed - config.brake * dt);
    else s.speed = Math.max(-config.reverseSpeed, s.speed - config.accel * dt);
  } else {
    // Coast: drag grows with speed; settles to a stop.
    const drag = config.coastDrag * (0.35 + 0.65 * Math.abs(s.speed) / config.cruiseSpeed);
    if (s.speed > 0) s.speed = Math.max(0, s.speed - drag * dt);
    else if (s.speed < 0) s.speed = Math.min(0, s.speed + config.brake * 0.5 * dt);
  }

  // Gravity along the slope (halved: riders soft-pedal hills, brake downhill).
  const slope = Math.atan(grade);
  if (Math.abs(s.speed) > 0.2 || input.forward !== 0) {
    s.speed -= G * Math.sin(slope) * 0.5 * dt;
    s.speed = Math.min(s.speed, config.sprintSpeed * 1.15);
  }

  // Bars: less steer at speed so high-speed turns stay wide and stable.
  const steerLimit = config.maxSteer / (1 + Math.abs(s.speed) * 0.22);
  s.steer = approach(s.steer, -input.right * steerLimit, config.steerResponse, dt);

  const yawRate = (s.speed * Math.tan(s.steer)) / config.wheelbase;
  s.yaw += yawRate * dt;

  // Lean that balances the turn: tan(lean) = v * omega / g (right turn leans right).
  const targetLean = Math.max(
    -config.maxLean,
    Math.min(config.maxLean, Math.atan((-s.speed * yawRate) / G)),
  );
  s.lean = approach(s.lean, targetLean, 6, dt);

  const roll = (s.speed * dt) / config.wheelRadius;
  s.wheelAngle = (s.wheelAngle + roll) % (Math.PI * 2);
  if (s.pedalling) s.crankAngle = (s.crankAngle + roll * config.crankRatio) % (Math.PI * 2);
  return s;
}
