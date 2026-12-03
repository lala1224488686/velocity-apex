// Velocity Apex — boot + fixed-step loop.
// One job: own the canvas, run the race at 60 Hz, hand demo shots to shots.js.

import { CONFIG } from './config.js';
import { input } from './input.js';
import { createRace, tick, render, PHASE } from './race.js';
import { applyDemo, setupShot, driveAutopilot, autopilotDeps } from './shots.js';
import { nearestSample, samplePoint, track } from './track.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(canvas.clientWidth * dpr);
  canvas.height = Math.floor(canvas.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

input.attach(canvas);

// Wire the autopilot's track queries (kept out of shots.js to avoid a cycle).
autopilotDeps.nearestSample = nearestSample;
autopilotDeps.samplePoint = samplePoint;
autopilotDeps.track = track;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || '7') || 7;
const race = createRace(seed);
const demo = applyDemo(race, params);
let autopilot = false;
let frozen = false;

if (demo) {
  if (demo.shot) {
    const state = setupShot(race, demo.shot, canvas.clientWidth, canvas.clientHeight);
    autopilot = state.autopilot;
    frozen = state.frozen;
  } else if (demo.demo) {
    race._autoStart = true;
    autopilot = true;
  }
}

// Fixed-step loop with an accumulator; rendering interpolates nothing
// (60 Hz sim == 60 Hz display on any normal monitor).
let last = performance.now();
let acc = 0;
const STEP_MS = CONFIG.step * 1000;

function frame(now) {
  const elapsed = Math.min(now - last, 250);
  last = now;
  acc += elapsed;
  let steps = 0;
  while (acc >= STEP_MS && steps < 5) {
    if (!frozen) {
      if (autopilot) driveAutopilot(race, CONFIG.step, canvas.clientWidth, canvas.clientHeight);
      else tick(race, CONFIG.step, canvas.clientWidth, canvas.clientHeight);
    }
    acc -= STEP_MS;
    steps++;
  }
  if (steps === 5) acc = 0;
  render(race, ctx, canvas.clientWidth, canvas.clientHeight);
  announce(race);
  requestAnimationFrame(frame);
}

// Screen-reader status line, updated only when the phase or lap changes.
let lastAnnounce = '';
function announce(race) {
  const player = race.player;
  const text =
    race.phase === PHASE.TITLE
      ? 'Velocity Apex. Press Enter to race.'
      : race.phase === PHASE.COUNTDOWN
        ? 'Get ready.'
        : race.phase === PHASE.RESULTS
          ? 'Race over. Press Enter to race again.'
          : `Lap ${Math.min(player.lap, CONFIG.totalLaps)} of ${CONFIG.totalLaps}, ${Math.round(Math.abs(player.speed) * 0.55)} kilometres per hour.`;
  if (text !== lastAnnounce) {
    lastAnnounce = text;
    status.textContent = text;
  }
}

requestAnimationFrame(frame);

// Debug hook: lets automated playtests read live race state.
window.__race = race;
window.__phase = PHASE;
