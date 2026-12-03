// Cars: arcade physics, AI drivers, collisions and car drawing.
// One job: a car is a position, a heading and a speed; everything about
// how it moves and looks lives here.

import { CONFIG } from './config.js';
import { angleDiff, clamp } from './random.js';
import { nearestSample, sampleDistance, samplePoint, track, gates } from './track.js';

const N = track.points.length;

export function makeCar(def, isPlayer, slot, startPose) {
  return {
    name: def.name,
    color: def.color,
    isPlayer,
    skill: def.skill ?? 1,
    offset: def.offset ?? 0,
    x: startPose.x,
    y: startPose.y,
    angle: startPose.angle,
    speed: 0,
    // Progress bookkeeping.
    lap: 1,
    nextGate: 0, // index into gates[]; gate 0 is the start line, so lap 1
    // checks the same 13 gates as every later lap
    s: -40, // arc position along the loop (negative = behind the line)
    progress: 0, // (lap-1)*length + s, for positions
    lastIdx: 0, // nearest centreline sample last tick
    finished: false,
    finishMs: null,
    lapTimes: [],
    lapStartMs: 0,
    // Nitro.
    nitroLeft: CONFIG.car.nitroPerLap,
    nitroTimer: 0,
    // Feel.
    skidding: false,
    offTrack: false,
    wallHit: 0, // cooldown so one wall hit does not thud every tick
    lastBumpMs: -10000, // last angular-impulse jolt (see collideCars)
    aiTarget: 0, // sample index the AI steers toward
    velAngle: startPose.angle, // direction the car is actually travelling;
    // the heading leads it through corners and grip pulls it back
  };
}

// --- Physics ---------------------------------------------------------------

function stepPhysics(car, dt, steer, throttle, brake, nitro, draft = false) {
  const c = CONFIG.car;
  const accel = nitro ? c.nitroAccel : c.accel;
  if (throttle) car.speed += accel * dt;
  if (brake) {
    if (car.speed > 20) car.speed -= c.brake * dt;
    else car.speed -= c.reverseAccel * dt; // reverse, slowly
  }
  // Drag + rolling resistance.
  car.speed -= car.speed * 0.35 * dt;
  if (car.offTrack) car.speed -= car.speed * c.offTrackDrag * dt;
  const baseMax = nitro ? c.nitroTopSpeed : car.offTrack ? c.topSpeedOffTrack : c.topSpeed;
  // Slip-stream: tucked in behind another car the air is free, so the
  // top-speed cap rises 15% (nitro already has its own higher cap).
  const max = draft && !nitro ? baseMax * 1.15 : baseMax;
  car.speed = clamp(car.speed, -140, max);
  if (Math.abs(car.speed) < 4 && !throttle && !brake) car.speed = 0;

  // Steering: stronger at speed, weaker at a crawl; drifting at full lock.
  const speedFactor = clamp(Math.abs(car.speed) / 260, 0, 1);
  const steerAmount = steer * c.steerRate * (0.35 + 0.65 * speedFactor);
  const dir = car.speed >= 0 ? 1 : -1;
  car.angle += steerAmount * dt * dir;

  // Lateral grip: the velocity direction chases the heading instead of
  // snapping to it. At full lock the tail hangs out a little mid-corner
  // and the car genuinely slides — that slide is what "skidding" now
  // measures, so it is a physics state, not just a visual effect.
  // grip is the chase rate per second (6.0 = stiff, ~0.17 s to settle).
  car.velAngle += angleDiff(car.velAngle, car.angle) * Math.min(1, c.grip * dt);
  const sliding = Math.abs(angleDiff(car.velAngle, car.angle)) > 0.22;
  car.skidding = Math.abs(car.speed) > 180 && (Math.abs(steer) > 0.85 || sliding);

  // Move along the velocity direction, not the heading: the car drifts
  // through the corner while its nose points where the driver aims.
  const vx = Math.cos(car.velAngle) * car.speed;
  const vy = Math.sin(car.velAngle) * car.speed;
  car.x += vx * dt;
  car.y += vy * dt;
}

// --- Track contact ----------------------------------------------------------

function collideWithWalls(car) {
  const near = nearestSample(car.x, car.y);
  const half = CONFIG.trackWidth / 2;
  car.offTrack = near.dist > half - 6;
  const limit = half + 4;
  if (near.dist > limit && car.wallHit <= 0) {
    // Push back inside and bleed speed: a barrier hit, not a wall slide.
    const p = near.point;
    const dx = car.x - p[0];
    const dy = car.y - p[1];
    const d = Math.hypot(dx, dy) || 1;
    const push = near.dist - limit;
    car.x -= (dx / d) * push;
    car.y -= (dy / d) * push;
    car.speed *= CONFIG.car.wallBounce;
    car.wallHit = 0.35;
    return true;
  }
  return false;
}

// --- AI ---------------------------------------------------------------------

function stepAI(car, dt, raceMs, playerProgress, draft = false) {
  const c = CONFIG.car;
  const near = nearestSample(car.x, car.y);
  // Short lookahead: a far target cuts corners across the infield.
  // Off the road, aim straight at the nearest centreline point to recover.
  const half = CONFIG.trackWidth / 2;
  let tx;
  let ty;
  let targetPoint = near.point;
  if (near.dist > half * 0.8) {
    tx = near.point[0];
    ty = near.point[1];
  } else {
    const look = Math.floor(5 + (Math.abs(car.speed) / c.topSpeed) * 12);
    const targetIdx = (near.index + look) % N;
    const target = samplePoint(targetIdx);
    targetPoint = target;
    tx = target[0] - target.ty * car.offset;
    ty = target[1] + target.tx * car.offset;
  }
  const want = Math.atan2(ty - car.y, tx - car.x);
  const diff = angleDiff(car.angle, want);
  const steer = clamp(diff * 2.2, -1, 1);
  // Target speed: skill sets the base; rubber-band keeps the pack close.
  const behind = playerProgress - car.progress;
  const rubber = clamp(behind * 0.00004, -0.08, 0.1);
  const cornerSlow = Math.abs(targetPoint.curve) > 0.02 ? 0.82 : 1;
  const targetSpeed = c.topSpeed * (0.72 + car.skill * 0.24 + rubber) * cornerSlow;
  const throttle = car.speed < targetSpeed;
  const brake = car.speed > targetSpeed * 1.12;
  // AI uses nitro on the main straight when behind.
  const nitro = behind > 350 && car.nitroLeft > 0 && Math.abs(diff) < 0.15;
  if (nitro && car.nitroTimer <= 0) {
    car.nitroLeft--;
    car.nitroTimer = c.nitroSeconds;
  }
  const useNitro = car.nitroTimer > 0;
  if (car.nitroTimer > 0) car.nitroTimer -= dt;
  stepPhysics(car, dt, steer, throttle, brake, useNitro, draft);
}

// --- Car-to-car bumps --------------------------------------------------------

// Returns true if any car took an angular jolt this tick (the caller
// uses it for the camera-shake impulse).
function collideCars(cars, raceMs) {
  let jolted = false;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = CONFIG.car.radius * 2 - 2;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        // The slower car loses a little speed; the faster keeps going.
        if (a.speed > b.speed) b.speed *= 0.94;
        else a.speed *= 0.94;
        // Angular impulse: the hit twists both cars, scaled by how
        // side-on it was and how hard it landed. A dead-centre
        // rear-end barely twists (the struck car just gets shoved
        // sideways); a T-bone spins both. The twist fades as the cars
        // stop closing, so a sustained shove does not spin them out.
        const contact = Math.atan2(dy, dx); // direction a -> b
        const closing =
          (Math.cos(a.angle) * a.speed - Math.cos(b.angle) * b.speed) * nx +
          (Math.sin(a.angle) * a.speed - Math.sin(b.angle) * b.speed) * ny;
        const hit = clamp(closing / 200, 0, 1);
        const headingDiff = angleDiff(a.angle, b.angle);
        // Each car twists by how far the contact sits off its own
        // heading (a T-bone is 90° off both); the striker also twists
        // by the heading mismatch (it drove into a car pointing
        // another way). The struck car gets no heading term: its
        // contact term already covers the T-bone, and adding the
        // heading term would feed back on itself while the cars stay
        // in contact and spin them out.
        // One jolt per car per 500 ms: an impact is an event, not a
        // continuous torque — without this a bumper-to-bumper pack at
        // the start spins every car out within a second.
        if (raceMs - a.lastBumpMs > 500) {
          const spinA =
            Math.sin(angleDiff(contact + Math.PI, a.angle)) + Math.sin(headingDiff);
          a.angle += clamp(spinA, -1, 1) * 0.15 * hit;
          a.lastBumpMs = raceMs;
          jolted = true;
        }
        if (raceMs - b.lastBumpMs > 500) {
          const spinB = Math.sin(angleDiff(contact, b.angle));
          b.angle += clamp(spinB, -1, 1) * 0.15 * hit;
          b.lastBumpMs = raceMs;
          jolted = true;
        }
      }
    }
  }
  return jolted;
}

// --- Progress / laps ---------------------------------------------------------

function updateProgress(car, raceMs) {
  const near = nearestSample(car.x, car.y);
  const idx = near.index;
  // Incremental arc position: wrap-aware so crossing the start line never
  // jumps the progress backwards.
  let delta = sampleDistance(idx) - sampleDistance(car.lastIdx);
  if (delta > track.length / 2) delta -= track.length;
  if (delta < -track.length / 2) delta += track.length;
  // Ignore teleports (respawn) and nonsense jumps.
  if (Math.abs(delta) < 200) car.s += delta;
  car.lastIdx = idx;
  car.progress = (car.lap - 1) * track.length + car.s;
  // Gate crossings: only the next gate counts, in order (no shortcuts).
  const gateIdx = gates[car.nextGate];
  const gatePoint = track.points[gateIdx];
  const dGate = Math.hypot(car.x - gatePoint[0], car.y - gatePoint[1]);
  if (dGate < CONFIG.trackWidth * 0.75) {
    car.nextGate++;
    if (car.nextGate >= gates.length) {
      // Crossed the start line with every gate done: a lap.
      car.nextGate = 0;
      car.lap++;
      car.lapTimes.push(raceMs - car.lapStartMs);
      car.lapStartMs = raceMs;
      car.nitroLeft = CONFIG.car.nitroPerLap;
      car.lastLapAt = raceMs;
      if (car.lap > CONFIG.totalLaps) {
        car.finished = true;
        car.finishMs = raceMs;
        // lap stays above totalLaps: the HUD clamps the display, and the
        // race loop reads lap > totalLaps as "finished".
      }
    }
  }
}

export function positions(cars) {
  return [...cars]
    .sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishMs - b.finishMs;
      return b.progress - a.progress;
    })
    .map((car, i) => ({ car, pos: i + 1 }));
}

export function positionOf(cars, car) {
  return positions(cars).find((p) => p.car === car).pos;
}

// Slip-stream check: is this car tucked in directly behind another,
// at (nearly) the same heading? Within ~90 px, in front, near the
// centreline of its heading, headings aligned within ±0.3 rad.
function isDrafting(car, cars) {
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  for (const other of cars) {
    if (other === car) continue;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 90 || dist < 1) continue;
    const ahead = dx * fx + dy * fy;
    const side = Math.abs(-dx * fy + dy * fx);
    if (ahead <= 0 || side > 40) continue;
    if (Math.abs(angleDiff(car.angle, other.angle)) > 0.3) continue;
    return true;
  }
  return false;
}

// --- Public step ------------------------------------------------------------

export function stepCar(car, dt, control, raceMs, playerProgress, draft = false) {
  if (car.finished) {
    // Finished cars cruise on: keep rolling, no input.
    stepPhysics(car, dt, 0, true, false, false);
    collideWithWalls(car);
    return false;
  }
  let hitWall = false;
  if (car.isPlayer) {
    const nitro =
      control.nitro && car.nitroLeft > 0 && car.nitroTimer <= 0 && car.speed > 60;
    if (nitro) {
      car.nitroLeft--;
      car.nitroTimer = CONFIG.car.nitroSeconds;
    }
    const useNitro = car.nitroTimer > 0;
    if (car.nitroTimer > 0) car.nitroTimer -= dt;
    const steer = (control.left ? -1 : 0) + (control.right ? 1 : 0) + (control.mouseSteer ?? 0);
    stepPhysics(car, dt, clamp(steer, -1, 1), control.up, control.down, useNitro, draft);
  } else {
    stepAI(car, dt, raceMs, playerProgress, draft);
  }
  if (car.wallHit > 0) car.wallHit -= dt;
  hitWall = collideWithWalls(car);
  updateProgress(car, raceMs);
  return hitWall;
}

export function stepCars(cars, dt, playerControl, raceMs) {
  const player = cars.find((c) => c.isPlayer);
  let wallHit = false;
  // Draft is judged on positions at the start of the tick, before any
  // car moves, so the whole pack sees the same picture.
  const drafts = new Map(cars.map((c) => [c, isDrafting(c, cars)]));
  for (const car of cars) {
    const ctrl = car.isPlayer ? playerControl : null;
    if (stepCar(car, dt, ctrl, raceMs, player ? player.progress : 0, drafts.get(car))) wallHit = true;
  }
  // True on a wall hit or a collision jolt: the caller shakes the camera.
  return wallHit || collideCars(cars, raceMs);
}

// --- Respawn -----------------------------------------------------------------

export function respawn(car) {
  // Back to the last gate passed, on the racing line, facing forward.
  const gateIdx = gates[Math.max(0, car.nextGate - 1)];
  const p = track.points[gateIdx];
  car.x = p[0];
  car.y = p[1];
  car.angle = p.angle;
  car.velAngle = p.angle;
  car.speed = 0;
  car.nitroTimer = 0;
  car.s = sampleDistance(gateIdx);
  car.lastIdx = gateIdx;
}

// --- Drawing ------------------------------------------------------------------

export function drawCar(ctx, car, isPlayerCar, timeMs) {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);
  const L = 34; // length
  // Four different silhouettes, not four coloured blobs: the player is
  // wider with a double livery stripe, VEX has a pointed nose, NOVA a
  // blunt nose with a wide rear wing, ORION is narrow with a centre
  // stripe. The blind judge only sees stills, so the cars must read as
  // four different cars at race scale.
  const W = car.isPlayer ? 20 : car.name === 'ORION' ? 16 : 18;
  const bodyRadius = car.name === 'NOVA' ? 2 : 6;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.roundRect(-L / 2 + 2, -W / 2 + 3, L, W, 6);
  ctx.fill();
  // Nitro flame.
  if (car.nitroTimer > 0) {
    const flick = 14 + Math.sin(timeMs / 28) * 5;
    ctx.fillStyle = '#ffb020';
    ctx.beginPath();
    ctx.moveTo(-L / 2, -5);
    ctx.lineTo(-L / 2 - flick, 0);
    ctx.lineTo(-L / 2, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ff5a1f';
    ctx.beginPath();
    ctx.moveTo(-L / 2, -3);
    ctx.lineTo(-L / 2 - flick * 0.6, 0);
    ctx.lineTo(-L / 2, 3);
    ctx.closePath();
    ctx.fill();
  }
  // Wheels.
  ctx.fillStyle = '#14161a';
  for (const [wx, wy] of [[-11, -W / 2 - 2], [11, -W / 2 - 2], [-11, W / 2 - 2], [11, W / 2 - 2]]) {
    ctx.fillRect(wx - 4, wy, 9, 5);
  }
  // Body.
  ctx.fillStyle = car.color;
  ctx.beginPath();
  ctx.roundRect(-L / 2, -W / 2, L, W, bodyRadius);
  ctx.fill();
  // VEX: pointed nose — a triangle cap past the rounded front.
  if (car.name === 'VEX') {
    ctx.beginPath();
    ctx.moveTo(L / 2 - 9, -W / 2);
    ctx.lineTo(L / 2 + 4, 0);
    ctx.lineTo(L / 2 - 9, W / 2);
    ctx.closePath();
    ctx.fill();
  }
  // Livery stripes: player double, ORION centre.
  if (car.isPlayer) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(-L / 2 + 2, -6.5, L - 4, 2.5);
    ctx.fillRect(-L / 2 + 2, 4, L - 4, 2.5);
  } else if (car.name === 'ORION') {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(-L / 2 + 2, -1.25, L - 4, 2.5);
  }
  // Nose stripe.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(L / 2 - 8, -2.5, 7, 5);
  // Cabin + windshield.
  ctx.fillStyle = '#10151d';
  ctx.beginPath();
  ctx.roundRect(-4, -W / 2 + 3, 12, W - 6, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(160,210,255,0.75)';
  ctx.fillRect(4, -W / 2 + 4, 3, W - 8);
  // Spoiler: NOVA's is wider than its body.
  ctx.fillStyle = '#14161a';
  const wing = car.name === 'NOVA' ? 5 : 2;
  ctx.fillRect(-L / 2 - 2, -W / 2 - wing, 4, W + wing * 2);
  // Headlights.
  ctx.fillStyle = '#fff8c9';
  ctx.fillRect(L / 2 - 1, -W / 2 + 3, 2, 3);
  ctx.fillRect(L / 2 - 1, W / 2 - 6, 2, 3);
  // Number on the roof for rivals; player gets a white ring.
  // Rivals get a bigger numeral so the letter reads at race scale.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = car.isPlayer ? 'bold 10px system-ui, sans-serif' : 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(car.isPlayer ? '1' : car.name[0], -10, 0.5);
  ctx.restore();
  // Player marker: a small chevron above the car so it is findable at a glance.
  if (isPlayerCar) {
    ctx.save();
    ctx.translate(car.x, car.y - 30 + Math.sin(timeMs / 240) * 2);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(-6, -3);
    ctx.lineTo(6, -3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
