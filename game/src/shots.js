// Demo mode for screenshots and testing: ?shot=<name>&seed=<n>.
// An autopilot drives the player's car with the same physics and input
// path as a human, so every shot is a real render of the game itself.
//   ?shot=title   — title screen over the grid
//   ?shot=start   — countdown lights on the grid (frozen at light 2)
//   ?shot=race    — mid-race, lap 2, pack racing
//   ?shot=finish  — results screen after a full simulated race
// ?demo=1 plays hands-free from the title (same autopilot).
// setupShot returns { autopilot, frozen }: frozen frames never advance,
// so a shot's state is exact.

import { CONFIG } from './config.js';
import { PHASE, startCountdown, tick } from './race.js';
import { input } from './input.js';

// Autopilot: steer toward the racing line, throttle by the corner ahead.
export function autopilotControl(race) {
  const car = race.player;
  const { nearestSample, samplePoint, track } = autopilotDeps;
  const near = nearestSample(car.x, car.y);
  const half = CONFIG.trackWidth / 2;
  let target;
  if (near.dist > half * 0.8) {
    // Off the road: recover straight to the nearest centreline point.
    target = near.point;
  } else {
    const look = Math.floor(6 + (Math.abs(car.speed) / CONFIG.car.topSpeed) * 10);
    target = samplePoint((near.index + look) % track.points.length);
  }
  const want = Math.atan2(target[1] - car.y, target[0] - car.x);
  let d = want - car.angle;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  const steer = Math.max(-1, Math.min(1, d * 2.4));
  // Brake for the corner ahead: scan the next stretch for sharp curvature
  // and slow down before it, instead of sailing in too hot and grinding
  // the outside wall.
  let sharpAhead = false;
  for (let i = 0; i < 22; i++) {
    if (Math.abs(samplePoint(near.index + i).curve) > 0.025) {
      sharpAhead = true;
      break;
    }
  }
  const corner = Math.abs(target.curve) > 0.02;
  const braking = sharpAhead && car.speed > 280;
  return {
    up: !braking && car.speed < (corner ? 280 : 390),
    down: braking,
    left: steer < -0.12,
    right: steer > 0.12,
    nitro: false,
    mouseSteer: steer * 0.4,
  };
}

// Wired up by main.js (avoids a circular import with track.js).
export const autopilotDeps = { nearestSample: null, samplePoint: null, track: null };

export function applyDemo(race, params) {
  const shot = params.get('shot');
  const demo = params.get('demo') === '1';
  if (!shot && !demo) return null;
  return { shot, demo };
}

// Drive the race into the state a shot needs. Returns how the frame loop
// should treat it afterwards.
export function setupShot(race, shot, canvasW, canvasH) {
  const dt = CONFIG.step;
  if (shot === 'title') {
    // Title over the drifting camera; the normal tick runs, no autopilot.
    return { autopilot: false, frozen: false };
  }
  if (shot === 'start') {
    startCountdown(race);
    // Advance to the second light, then freeze: the frame is exact.
    for (let i = 0; i < Math.floor(CONFIG.countdownStep * 1.4 * 60); i++) {
      tick(race, dt, canvasW, canvasH);
    }
    return { autopilot: false, frozen: true };
  }
  if (shot === 'race' || shot === 'finish') {
    startCountdown(race);
    // Fast-forward the race, stopping on a "battle" frame: lap 2 with a
    // rival close by, so the cover shows cars racing together.
    const dtFrames = 60;
    let guard = 0;
    while (guard++ < 60 * 200) {
      for (let i = 0; i < dtFrames; i++) {
        driveAutopilot(race, dt, canvasW, canvasH);
        if (race.phase === PHASE.RESULTS) break;
      }
      if (race.phase === PHASE.RESULTS) break;
      const p = race.player;
      // A rival ahead of the player, close by: the cover shows a fight,
      // not a lonely car (a rival behind sits off the bottom of the frame).
      let battle = false;
      if (p.lap >= 2) {
        const fx = Math.cos(p.angle);
        const fy = Math.sin(p.angle);
        for (const c of race.cars) {
          if (c === p) continue;
          const dx = c.x - p.x;
          const dy = c.y - p.y;
          const ahead = dx * fx + dy * fy;
          const dist = Math.hypot(dx, dy);
          if (ahead > 0 && dist < 450) {
            battle = true;
            break;
          }
        }
      }
      if (battle || race.raceMs > 100000) break;
    }
    if (shot === 'finish') {
      // Keep simulating until the player finishes the race.
      let guard = 0;
      while (race.phase !== PHASE.RESULTS && guard++ < 60 * 240) {
        driveAutopilot(race, dt, canvasW, canvasH);
      }
      return { autopilot: true, frozen: false };
    }
    // Race shot: freeze on the battle frame so the pack stays together
    // in the cover image.
    return { autopilot: false, frozen: true };
  }
  return { autopilot: false, frozen: false };
}

// One autopilot tick: inject synthetic input, then run the normal tick.
export function driveAutopilot(race, dt, canvasW, canvasH) {
  if (race.phase === PHASE.TITLE) {
    // Hands-free demo only: a shot never auto-starts from the title.
    if (!race._autoStart) return;
    startCountdown(race);
  }
  if (race.phase === PHASE.RACING) {
    const ctrl = autopilotControl(race);
    input.up = ctrl.up;
    input.down = ctrl.down;
    input.left = ctrl.left;
    input.right = ctrl.right;
    input.nitro = ctrl.nitro;
    input.pointer = null;
    input.pointerDown = false;
    // Temporarily override poll() so tick() reads our synthetic state.
    const realPoll = input.poll;
    input.poll = () => {};
    tick(race, dt, canvasW, canvasH);
    input.poll = realPoll;
  } else {
    tick(race, dt, canvasW, canvasH);
  }
  input.endTick();
}
