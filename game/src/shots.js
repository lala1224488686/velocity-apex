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
import { angleDiff } from './random.js';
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

// A "battle" frame for a cover shot: lap 2 or later, with a rival close
// ahead of the player, so the still shows cars racing together.
// "Ahead" is measured in track progress, not straight-line distance:
// the loop folds back on itself, so two cars on different legs can be
// 400 px apart across the infield while a quarter-lap apart on the road.
// The rival must also be on the same stretch of road (tangents aligned):
// on a corner the road bends away between the cars and the pack reads
// as scattered, while on a straight they read as a formation.
function battleFrame(race) {
  const p = race.player;
  if (p.lap < 2) return false;
  const pAngle = autopilotDeps.track.points[autopilotDeps.nearestSample(p.x, p.y).index].angle;
  for (const c of race.cars) {
    if (c === p) continue;
    const gap = c.progress - p.progress;
    if (gap <= 0 || gap >= 450) continue;
    const cAngle = autopilotDeps.track.points[autopilotDeps.nearestSample(c.x, c.y).index].angle;
    if (Math.abs(angleDiff(pAngle, cAngle)) < 0.35) return true;
  }
  return false;
}

// Centre of the pack around the player: the player plus every rival
// within 1000 px of progress either way, so the shot frames the fight.
function packCentre(race) {
  const p = race.player;
  let x = p.x;
  let y = p.y;
  let n = 1;
  for (const c of race.cars) {
    if (c === p) continue;
    if (Math.abs(c.progress - p.progress) < 1000) {
      x += c.x;
      y += c.y;
      n++;
    }
  }
  return { x: x / n, y: y / n };
}

// Drive the race into the state a shot needs. Returns how the frame loop
// should treat it afterwards.
export function setupShot(race, shot, canvasW, canvasH) {
  const dt = CONFIG.step;
  if (shot === 'title') {
    // The title backdrop is a live race, not the parked grid: drive the
    // race forward with autopilot to a mid-corner battle frame, then
    // freeze on the title screen so the still shows the pack racing.
    startCountdown(race);
    let guard = 0;
    while (guard++ < 60 * 200) {
      for (let i = 0; i < 60; i++) {
        driveAutopilot(race, dt, canvasW, canvasH);
        if (race.phase === PHASE.RESULTS) break;
      }
      if (race.phase === PHASE.RESULTS) break;
      if (battleFrame(race) || race.raceMs > 100000) break;
    }
    // Back to the title overlay, keeping the cars where they are.
    // Frame the pack in the lower third, clear of the title text.
    race.phase = PHASE.TITLE;
    const centre = packCentre(race);
    race.camera.x = centre.x;
    race.camera.y = centre.y - 150;
    race.shake = 0; // frozen stills render shake-free
    return { autopilot: false, frozen: true };
  }
  if (shot === 'start') {
    startCountdown(race);
    // Advance to the second light, then freeze: the frame is exact.
    for (let i = 0; i < Math.floor(CONFIG.countdownStep * 1.4 * 60); i++) {
      tick(race, dt, canvasW, canvasH);
    }
    race.shake = 0; // frozen stills render shake-free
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
      if (battleFrame(race) || race.raceMs > 100000) break;
    }
    if (shot === 'finish') {
      // Keep simulating until the player finishes the race.
      let guard = 0;
      while (race.phase !== PHASE.RESULTS && guard++ < 60 * 240) {
        driveAutopilot(race, dt, canvasW, canvasH);
      }
      race.shake = 0; // the results still renders shake-free
      return { autopilot: true, frozen: false };
    }
    // Race shot: freeze on the battle frame so the pack stays together
    // in the cover image.
    race.shake = 0; // frozen stills render shake-free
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
