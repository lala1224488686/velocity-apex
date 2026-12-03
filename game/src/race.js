// Race: the state machine (title -> countdown -> racing -> results),
// the clock, particles, camera and the per-tick orchestration.
// One job: know what phase the race is in and advance the world one tick.

import { CONFIG, COLORS } from './config.js';
import { clamp, lerp, mulberry32 } from './random.js';
import { audio } from './audio.js';
import { input } from './input.js';
import { track, startPose, drawTrack, drawMinimap } from './track.js';
import {
  makeCar,
  stepCars,
  positions,
  positionOf,
  respawn,
  drawCar,
} from './cars.js';

export const PHASE = {
  TITLE: 'title',
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  PAUSED: 'paused',
  RESULTS: 'results',
};

export function createRace(seed = 7) {
  const rng = mulberry32(seed);
  const cars = [];
  const defs = [
    { ...CONFIG.player, isPlayer: true },
    ...CONFIG.rivals.map((r) => ({ ...r, isPlayer: false })),
  ];
  // Grid order shuffles per seed; the player always starts at the back
  // and fights through the pack.
  const order = [...defs.slice(1).sort(() => rng() - 0.5), defs[0]];
  order.forEach((def, slot) => {
    const pose = startPose(slot);
    cars.push(makeCar(def, def.isPlayer, slot, pose));
  });
  const player = cars.find((c) => c.isPlayer);
  return {
    seed,
    phase: PHASE.TITLE,
    cars,
    player,
    raceMs: 0, // running clock, starts at GO
    countdownMs: 0,
    countdownLight: 0, // 0..3 lights lit
    camera: { x: player.x, y: player.y },
    timeMs: 0, // wall-clock-ish time for animations
    particles: [],
    skidMarks: [],
    events: [], // {at, text} feed: lap done, best lap, position changes
    lastPos: 4,
    bestLapMs: readBest(),
    newBest: false,
    resultsAt: null,
    mouseSteer: 0,
    shake: 0, // camera-shake impulse, frames left; set on wall hits and
    // collision jolts, decays one per tick (see render)
  };
}

function readBest() {
  try {
    const v = localStorage.getItem(CONFIG.bestKey);
    return v ? Number(v) : null;
  } catch {
    return null;
  }
}

function saveBest(ms) {
  try {
    localStorage.setItem(CONFIG.bestKey, String(Math.floor(ms)));
  } catch {
    // ignore
  }
}

function addEvent(race, text) {
  race.events.push({ at: race.raceMs, text });
  if (race.events.length > 5) race.events.shift();
}

function spawnParticles(race, car, kind, n) {
  for (let i = 0; i < n; i++) {
    race.particles.push({
      x: car.x - Math.cos(car.angle) * 16 + (Math.random() - 0.5) * 10,
      y: car.y - Math.sin(car.angle) * 16 + (Math.random() - 0.5) * 10,
      vx: -Math.cos(car.angle) * 40 + (Math.random() - 0.5) * 60,
      vy: -Math.sin(car.angle) * 40 + (Math.random() - 0.5) * 60,
      life: kind === 'smoke' ? 0.7 : 0.35,
      max: kind === 'smoke' ? 0.7 : 0.35,
      kind,
      size: kind === 'smoke' ? 7 + Math.random() * 6 : 2 + Math.random() * 2,
    });
  }
  if (race.particles.length > 400) race.particles.splice(0, race.particles.length - 400);
}

function updateParticles(race, dt) {
  for (const p of race.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
  }
  race.particles = race.particles.filter((p) => p.life > 0);
}

// --- Phase transitions ------------------------------------------------------

export function startCountdown(race) {
  race.phase = PHASE.COUNTDOWN;
  race.countdownMs = 0;
  race.countdownLight = 0;
  audio.unlock();
  audio.beep(440, 0.15);
}

export function backToTitle(race) {
  const fresh = createRace(race.seed);
  Object.assign(race, fresh);
  audio.engineOff();
}

function finishRace(race) {
  race.phase = PHASE.RESULTS;
  race.resultsAt = race.raceMs;
  audio.engineOff();
  audio.finishJingle();
  const best = Math.min(...race.player.lapTimes.filter((t) => Number.isFinite(t)));
  if (Number.isFinite(best) && (race.bestLapMs == null || best < race.bestLapMs)) {
    race.bestLapMs = best;
    race.newBest = true;
    saveBest(best);
  }
}

// --- Input -------------------------------------------------------------------

function playerControl(race, canvasW, canvasH) {
  // Mouse steering: pointer left/right of screen centre steers.
  let mouseSteer = 0;
  if (input.pointer && input.pointerDown) {
    const dx = (input.pointer.x - canvasW / 2) / (canvasW / 2);
    mouseSteer = clamp(dx * 1.4, -1, 1);
  }
  return {
    up: input.up || input.pointerDown,
    down: input.down,
    left: input.left,
    right: input.right,
    nitro: input.nitro,
    mouseSteer,
  };
}

// --- Tick ---------------------------------------------------------------------

export function tick(race, dt, canvasW, canvasH) {
  race.timeMs += dt * 1000;
  input.poll();
  // Camera shake decays one frame per tick, whatever the phase.
  if (race.shake > 0) race.shake--;

  if (input.wasPressed('KeyM')) {
    const m = audio.toggleMute();
    addEvent(race, m ? 'Sound off' : 'Sound on');
  }

  switch (race.phase) {
    case PHASE.TITLE: {
      // Gentle camera drift over the grid for the title backdrop.
      const t = race.timeMs / 1000;
      race.camera.x = lerp(race.camera.x, 1500 + Math.sin(t * 0.08) * 320, 0.02);
      race.camera.y = lerp(race.camera.y, 2650 + Math.cos(t * 0.06) * 200, 0.02);
      if (input.wasPressed('Enter') || input.wasPressed('Space') || input.pointerDown) {
        audio.unlock();
        startCountdown(race);
      }
      break;
    }
    case PHASE.COUNTDOWN: {
      race.countdownMs += dt * 1000;
      const light = Math.min(3, Math.floor(race.countdownMs / (CONFIG.countdownStep * 1000)) + 1);
      if (light !== race.countdownLight) {
        race.countdownLight = light;
        audio.countdownTick(false);
      }
      if (race.countdownMs >= CONFIG.countdownStep * 1000 * 3 + 350) {
        race.phase = PHASE.RACING;
        for (const car of race.cars) car.lapStartMs = 0;
        audio.countdownTick(true);
        addEvent(race, 'GO!');
      }
      break;
    }
    case PHASE.RACING: {
      race.raceMs += dt * 1000;
      if (input.wasPressed('KeyP') || input.wasPressed('Escape')) {
        race.phase = PHASE.PAUSED;
        audio.engineOff();
        break;
      }
      if (input.wasPressed('KeyR')) {
        respawn(race.player);
        addEvent(race, 'Back on track');
      }
      const control = playerControl(race, canvasW, canvasH);
      const prevLapTimes = race.player.lapTimes.length;
      const wallHit = stepCars(race.cars, dt, control, race.raceMs);
      if (wallHit) {
        audio.crash();
        spawnParticles(race, race.player, 'spark', 8);
        // 4-frame camera jolt: a wall hit or a collision now has impact
        // you can feel (and see in a still as a shifted frame).
        race.shake = 4;
      }
      // Lap / finish events.
      if (race.player.lapTimes.length > prevLapTimes) {
        if (race.player.finished) {
          addEvent(race, `Finished! ${fmtLapShort(race.player.finishMs)}`);
        } else {
          const done = race.player.lapTimes.length;
          const lt = race.player.lapTimes[done - 1];
          addEvent(race, `Lap ${done} done — ${fmtLapShort(lt)}`);
          audio.lapJingle();
        }
      }
      // Position feed.
      const pos = positionOf(race.cars, race.player);
      if (pos !== race.lastPos) {
        addEvent(race, pos < race.lastPos ? `P${pos} — up!` : `P${pos}`);
        race.lastPos = pos;
      }
      // Skid marks + smoke when drifting or off track. Marks follow the
      // velocity direction (velAngle), i.e. where the tyres actually went.
      for (const car of race.cars) {
        if (car.skidding && Math.abs(car.speed) > 200) {
          spawnParticles(race, car, 'smoke', 1);
          race.skidMarks.push({ x: car.x, y: car.y, angle: car.velAngle, life: 5 });
        }
        if (car.offTrack && Math.abs(car.speed) > 150 && car.isPlayer) {
          spawnParticles(race, car, 'smoke', 1);
        }
      }
      if (race.skidMarks.length > 600) race.skidMarks.splice(0, race.skidMarks.length - 600);
      for (const m of race.skidMarks) m.life -= dt;
      race.skidMarks = race.skidMarks.filter((m) => m.life > 0);
      updateParticles(race, dt);
      // Engine sound follows the player.
      audio.engine(
        clamp(Math.abs(race.player.speed) / CONFIG.car.topSpeed, 0, 1),
        race.player.skidding,
        race.player.nitroTimer > 0,
      );
      // Camera chases the player, leading slightly in the direction of
      // travel so the road ahead (and the cars ahead) stay in frame.
      const lead = 140;
      const tx = race.player.x + Math.cos(race.player.angle) * lead;
      const ty = race.player.y + Math.sin(race.player.angle) * lead;
      race.camera.x = lerp(race.camera.x, tx, 1 - Math.exp(-CONFIG.cameraLerp * dt));
      race.camera.y = lerp(race.camera.y, ty, 1 - Math.exp(-CONFIG.cameraLerp * dt));
      // Everyone finished? The race ends when the player finishes.
      // Guard on the phase: finishRace flips it to RESULTS itself, so
      // without this a refactor could call it twice in one tick.
      if (race.player.finished && race.phase === PHASE.RACING) finishRace(race);
      break;
    }
    case PHASE.PAUSED: {
      if (input.wasPressed('KeyP') || input.wasPressed('Escape') || input.wasPressed('Enter')) {
        race.phase = PHASE.RACING;
      }
      if (input.wasPressed('KeyT')) backToTitle(race);
      break;
    }
    case PHASE.RESULTS: {
      // AI cars keep cruising behind the results panel; particles settle.
      stepCars(race.cars, dt, { up: false, down: false, left: false, right: false, nitro: false, mouseSteer: 0 }, race.raceMs);
      updateParticles(race, dt);
      if (input.wasPressed('Enter') || input.wasPressed('KeyR')) {
        backToTitle(race);
        startCountdown(race);
      }
      if (input.wasPressed('KeyT')) backToTitle(race);
      break;
    }
  }
  input.endTick();
}

function fmtLapShort(ms) {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(ms % 1000);
  return `${s}.${String(mm).padStart(3, '0')}s`;
}

// --- Rendering ---------------------------------------------------------------

export function render(race, ctx, canvasW, canvasH) {
  const W = canvasW;
  const H = canvasH;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#1c2b1a';
  ctx.fillRect(0, 0, W, H);

  const zoom = CONFIG.cameraZoom;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(zoom, zoom);
  // Camera shake: a short deterministic jolt (sin/cos of the race clock,
  // so the same seed still gives the same screenshots — no Math.random).
  if (race.shake > 0) {
    const s = race.shake * 2;
    ctx.translate(
      Math.sin(race.timeMs * 0.061) * s,
      Math.cos(race.timeMs * 0.077) * s,
    );
  }
  ctx.translate(-race.camera.x, -race.camera.y);
  drawTrack(ctx);
  // Skid marks.
  ctx.strokeStyle = 'rgba(20,20,24,0.5)';
  ctx.lineWidth = 4;
  for (const m of race.skidMarks) {
    ctx.beginPath();
    ctx.moveTo(m.x - Math.cos(m.angle) * 8, m.y - Math.sin(m.angle) * 8);
    ctx.lineTo(m.x + Math.cos(m.angle) * 8, m.y + Math.sin(m.angle) * 8);
    ctx.stroke();
  }
  // Cars, rivals first so the player draws on top.
  const order = positions(race.cars);
  for (const { car } of [...order].reverse()) {
    drawCar(ctx, car, car === race.player, race.timeMs);
  }
  // Particles.
  for (const p of race.particles) {
    const a = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.kind === 'smoke' ? `rgba(200,200,200,${0.35 * a})` : `rgba(255,180,60,${a})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (p.kind === 'smoke' ? 1 + (1 - a) : 1), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  drawHud(race, ctx, W, H);
}

function drawHud(race, ctx, W, H) {
  const player = race.player;
  const pos = positionOf(race.cars, player);
  const total = race.cars.length;
  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // Top bar: lap, position, clock.
  ctx.fillStyle = COLORS.hudPanel;
  ctx.beginPath();
  ctx.roundRect(12, 12, 300, 64, 10);
  ctx.fill();
  ctx.fillStyle = COLORS.hudText;
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const lapShown = Math.min(player.lap, CONFIG.totalLaps);
  ctx.fillText(`LAP ${lapShown}/${CONFIG.totalLaps}`, 26, 42);
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillStyle = pos === 1 ? '#ffd34d' : COLORS.hudText;
  ctx.fillText(`P${pos}/${total}`, 150, 42);
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillStyle = COLORS.hudDim;
  ctx.fillText(fmtClock(race.raceMs), 26, 64);
  const best = player.lapTimes.length
    ? Math.min(...player.lapTimes)
    : race.bestLapMs;
  ctx.fillText(`BEST ${best ? fmtLapShort(best) : '--.--'}`, 150, 64);

  // Speed, bottom right: big number + nitro pips.
  const kmh = Math.round(Math.abs(player.speed) * 0.55);
  ctx.fillStyle = COLORS.hudPanel;
  ctx.beginPath();
  ctx.roundRect(W - 208, H - 92, 196, 80, 10);
  ctx.fill();
  ctx.fillStyle = COLORS.hudText;
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(String(kmh), W - 66, H - 34);
  ctx.font = '14px system-ui, sans-serif';
  ctx.fillStyle = COLORS.hudDim;
  ctx.fillText('km/h', W - 26, H - 34);
  // Nitro gauge.
  for (let i = 0; i < CONFIG.car.nitroPerLap; i++) {
    const filled = i < player.nitroLeft || (player.nitroTimer > 0 && i === player.nitroLeft);
    ctx.fillStyle = filled ? '#ff9f1c' : 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.roundRect(W - 196 + i * 30, H - 84, 24, 10, 3);
    ctx.fill();
  }
  ctx.fillStyle = COLORS.hudDim;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('NITRO [SPACE]', W - 196, H - 64);

  // Minimap, bottom left.
  drawMinimap(ctx, 12, H - 132, 190, 120, race.cars, race.cars.indexOf(player));

  // Position tower, right edge.
  const rows = positions(race.cars);
  ctx.fillStyle = COLORS.hudPanel;
  ctx.beginPath();
  ctx.roundRect(W - 148, 92, 136, 30 + rows.length * 24, 10);
  ctx.fill();
  ctx.font = 'bold 14px system-ui, sans-serif';
  rows.forEach(({ car, pos: p }, i) => {
    const y = 92 + 26 + i * 24;
    ctx.fillStyle = car.color;
    ctx.fillRect(W - 136, y - 11, 10, 10);
    ctx.fillStyle = car === player ? '#ffffff' : COLORS.hudDim;
    ctx.textAlign = 'left';
    ctx.fillText(`P${p}  ${car.name}`, W - 120, y);
  });

  // Event feed, under the top bar.
  ctx.textAlign = 'left';
  ctx.font = '15px system-ui, sans-serif';
  race.events.slice(-3).forEach((e, i) => {
    ctx.fillStyle = `rgba(255,255,255,${0.9 - i * 0.25})`;
    ctx.fillText(e.text, 26, 100 + i * 20);
  });

  // Phase overlays.
  if (race.phase === PHASE.TITLE) drawTitle(race, ctx, W, H);
  if (race.phase === PHASE.COUNTDOWN) drawCountdown(race, ctx, W, H);
  if (race.phase === PHASE.PAUSED) drawPaused(ctx, W, H);
  if (race.phase === PHASE.RESULTS) drawResults(race, ctx, W, H);
  ctx.restore();
}

function fmtClock(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const mm = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(mm).padStart(3, '0')}`;
}

function drawTitle(race, ctx, W, H) {
  ctx.fillStyle = 'rgba(8,10,16,0.55)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffb020';
  ctx.font = 'bold 84px system-ui, sans-serif';
  // Thick amber outline so the title reads as a logo, not plain text.
  ctx.strokeStyle = '#ff7a00';
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  ctx.strokeText('VELOCITY APEX', W / 2, H / 2 - 110);
  ctx.fillText('VELOCITY APEX', W / 2, H / 2 - 110);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText('3 laps · 4 cars · one champion', W / 2, H / 2 - 62);
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillStyle = '#d5dae0';
  ctx.fillText('↑ / W accelerate · ↓ / S brake & reverse · ← → steer · SPACE nitro · R reset · P pause · M mute', W / 2, H / 2 - 18);
  ctx.fillText('Mouse: hold to drive, steer by pointer. Stay on the asphalt — grass is slow.', W / 2, H / 2 + 10);
  const blink = Math.sin(race.timeMs / 300) > -0.2;
  if (blink) {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('Press ENTER to race', W / 2, H / 2 + 66);
  }
  if (race.bestLapMs) {
    ctx.fillStyle = '#ffd34d';
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText(`Best lap: ${fmtLapShort(race.bestLapMs)}`, W / 2, H / 2 + 100);
  }
}

function drawCountdown(race, ctx, W, H) {
  ctx.textAlign = 'center';
  // Three lights.
  for (let i = 0; i < 3; i++) {
    const lit = i < race.countdownLight;
    ctx.fillStyle = lit ? '#ff3b30' : 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(W / 2 - 70 + i * 70, H / 2 - 90, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.fillText(race.countdownLight < 3 ? 'GET READY' : 'GO!', W / 2, H / 2 - 20);
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = '#d5dae0';
  ctx.fillText('Hold ↑ to launch — don\'t jump the lights', W / 2, H / 2 + 16);
}

function drawPaused(ctx, W, H) {
  ctx.fillStyle = 'rgba(8,10,16,0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2 - 10);
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillStyle = '#d5dae0';
  ctx.fillText('P / Enter — resume · T — back to title', W / 2, H / 2 + 30);
}

function drawResults(race, ctx, W, H) {
  ctx.fillStyle = 'rgba(8,10,16,0.72)';
  ctx.fillRect(0, 0, W, H);
  const rows = positions(race.cars);
  const panelW = 560;
  const panelH = 120 + rows.length * 44;
  const x0 = (W - panelW) / 2;
  const y0 = (H - panelH) / 2 - 20;
  ctx.fillStyle = 'rgba(16,20,28,0.95)';
  ctx.beginPath();
  ctx.roundRect(x0, y0, panelW, panelH, 14);
  ctx.fill();
  ctx.strokeStyle = '#ffb020';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffb020';
  ctx.font = 'bold 40px system-ui, sans-serif';
  const myPos = positionOf(race.cars, race.player);
  ctx.fillText(myPos === 1 ? '🏆 YOU WIN!' : `RACE OVER — P${myPos}`, W / 2, y0 + 56);
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = '#d5dae0';
  const total = fmtClock(race.player.finishMs ?? race.raceMs);
  ctx.fillText(`Your time ${total}${race.newBest ? '  ·  ★ NEW BEST LAP!' : ''}`, W / 2, y0 + 86);
  ctx.textAlign = 'left';
  rows.forEach(({ car, pos: p }, i) => {
    const y = y0 + 116 + i * 44;
    ctx.fillStyle = car.color;
    ctx.beginPath();
    ctx.arc(x0 + 40, y - 6, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(`P${p}  ${car.name}${car.isPlayer ? '  ★' : ''}`, x0 + 62, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#b9c2cc';
    ctx.font = '18px system-ui, sans-serif';
    const t = car.finishMs != null ? fmtClock(car.finishMs) : 'DNF';
    ctx.fillText(t, x0 + panelW - 28, y);
    ctx.textAlign = 'left';
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px system-ui, sans-serif';
  const blink = Math.sin(race.timeMs / 300) > -0.2;
  if (blink) ctx.fillText('ENTER — race again · T — title', W / 2, y0 + panelH + 34);
}
