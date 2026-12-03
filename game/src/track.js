// The circuit: Catmull-Rom centreline, distance queries, checkpoints and
// all track drawing (grass, asphalt, kerbs, start line, scenery).
// One job: know where the road is and what it looks like.

import { CONFIG, COLORS, TRACK_POINTS } from './config.js';
import { clamp, mulberry32 } from './random.js';

// --- Centreline -----------------------------------------------------------

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Sample the closed loop into dense points with tangents and curvature.
function buildCentreline(points, perSegment = 26) {
  const n = points.length;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let s = 0; s < perSegment; s++) {
      pts.push(catmullRom(p0, p1, p2, p3, s / perSegment));
    }
  }
  // Tangents + cumulative length + curvature.
  let total = 0;
  const count = pts.length;
  for (let i = 0; i < count; i++) {
    const a = pts[(i - 1 + count) % count];
    const b = pts[(i + 1) % count];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    pts[i].tx = dx / len;
    pts[i].ty = dy / len;
    pts[i].angle = Math.atan2(dy, dx);
    if (i > 0) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    pts[i].s = total;
  }
  total += Math.hypot(pts[0][0] - pts[count - 1][0], pts[0][1] - pts[count - 1][1]);
  for (const p of pts) p.sTotal = total;
  // Curvature: angle change per step, for kerb placement.
  for (let i = 0; i < count; i++) {
    const prev = pts[(i - 1 + count) % count].angle;
    const next = pts[(i + 1) % count].angle;
    let d = next - prev;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d <= -Math.PI) d += Math.PI * 2;
    pts[i].curve = d;
  }
  return { points: pts, length: total };
}

export const track = buildCentreline(TRACK_POINTS);
const N = track.points.length;

// Gates: every gateEvery-th sample is a checkpoint; gate 0 is the start line.
export const gates = [];
for (let i = 0; i < N; i += CONFIG.gateEvery) gates.push(i);
export const GATE_COUNT = gates.length;

// --- Queries --------------------------------------------------------------

// Nearest centreline sample to (x, y). Brute force over ~360 samples is
// cheap (4 cars x 60 ticks) and exact enough for an arcade game.
export function nearestSample(x, y) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < N; i++) {
    const p = track.points[i];
    const dx = p[0] - x;
    const dy = p[1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { index: best, dist: Math.sqrt(bestD), point: track.points[best] };
}

// Distance along the loop (0..length) for a sample index.
export function sampleDistance(i) {
  return track.points[((i % N) + N) % N].s;
}

export function samplePoint(i) {
  return track.points[((i % N) + N) % N];
}

// Start-line pose: sample 0, facing along the road ahead of the line.
// The heading comes from the chord to sample +40, not the Catmull-Rom
// tangent at sample 0: the control point before the line sits far to the
// north, which skews that tangent across the road and would launch the
// grid diagonally off the straight.
export const startHeading = Math.atan2(
  track.points[40][1] - track.points[0][1],
  track.points[40][0] - track.points[0][0],
);

export function startPose(slot) {
  const p = track.points[0];
  // Slots stagger two per row behind the line, alternating sides.
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1 : 1;
  const back = 26 + row * 46;
  const nx = -Math.sin(startHeading);
  const ny = Math.cos(startHeading);
  return {
    x: p[0] - Math.cos(startHeading) * back + nx * side * 30,
    y: p[1] - Math.sin(startHeading) * back + ny * side * 30,
    angle: startHeading,
  };
}

// --- Scenery (seeded, fixed at load) --------------------------------------

const rng = mulberry32(20261202);
export const scenery = (() => {
  const trees = [];
  const stacks = [];
  const grassDots = [];
  for (let i = 0; i < 220; i++) {
    const x = 60 + rng() * (CONFIG.worldWidth - 120);
    const y = 60 + rng() * (CONFIG.worldHeight - 120);
    if (nearestSample(x, y).dist < CONFIG.trackWidth * 0.95) continue;
    trees.push({ x, y, r: 12 + rng() * 14, shade: rng() });
  }
  for (let i = 0; i < 48; i++) {
    const idx = Math.floor(rng() * N);
    const p = track.points[idx];
    const side = rng() > 0.5 ? 1 : -1;
    const off = CONFIG.trackWidth / 2 + 26 + rng() * 20;
    stacks.push({ x: p[0] - p.ty * side * off, y: p[1] + p.tx * side * off });
  }
  for (let i = 0; i < 600; i++) {
    grassDots.push({
      x: rng() * CONFIG.worldWidth,
      y: rng() * CONFIG.worldHeight,
      r: 2 + rng() * 7,
      dark: rng() > 0.5,
    });
  }
  return { trees, stacks, grassDots };
})();

// Grandstands sit beside the main straight (samples near index 0).
export const grandstands = (() => {
  const list = [];
  for (const [at, side] of [[-140, -1], [-40, -1], [60, -1]]) {
    const idx = ((Math.round(at / 10) % N) + N) % N;
    const p = track.points[idx];
    const off = CONFIG.trackWidth / 2 + 200;
    list.push({ x: p[0] - p.ty * side * off, y: p[1] + p.tx * side * off, angle: p.angle });
  }
  return list;
})();

// --- Drawing ----------------------------------------------------------------

function pathThrough(ctx, offset) {
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const p = track.points[i % N];
    const x = p[0] - p.ty * offset;
    const y = p[1] + p.tx * offset;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawTrack(ctx) {
  const half = CONFIG.trackWidth / 2;
  // Grass base + mottling.
  ctx.fillStyle = COLORS.grassLight;
  ctx.fillRect(0, 0, CONFIG.worldWidth, CONFIG.worldHeight);
  for (const d of scenery.grassDots) {
    ctx.fillStyle = d.dark ? COLORS.grassDark : 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Sand run-off outside two fast corners (samples 60..90 and 210..240).
  for (const [a, b] of [[60, 92], [208, 238]]) {
    ctx.strokeStyle = COLORS.sand;
    ctx.lineWidth = 34;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = a; i <= b; i++) {
      const p = track.points[i % N];
      const off = half + 22;
      const x = p[0] - p.ty * off;
      const y = p[1] + p.tx * off;
      if (i === a) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Asphalt: wide dark stroke, then the road surface.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.asphaltEdge;
  ctx.lineWidth = CONFIG.trackWidth + 10;
  pathThrough(ctx, 0);
  ctx.stroke();
  ctx.strokeStyle = COLORS.asphalt;
  ctx.lineWidth = CONFIG.trackWidth;
  pathThrough(ctx, 0);
  ctx.stroke();
  // Centre dashed line.
  ctx.strokeStyle = 'rgba(232,232,232,0.55)';
  ctx.lineWidth = 3;
  ctx.setLineDash([26, 30]);
  pathThrough(ctx, 0);
  ctx.stroke();
  ctx.setLineDash([]);
  // Edge lines.
  for (const off of [-half + 5, half - 5]) {
    ctx.strokeStyle = COLORS.lineWhite;
    ctx.lineWidth = 3;
    pathThrough(ctx, off);
    ctx.stroke();
  }
  // Red/white kerbs on corners: where |curvature| is high, alternate blocks.
  for (let i = 0; i < N; i++) {
    const p = track.points[i];
    if (Math.abs(p.curve) < 0.012) continue;
    const block = Math.floor(i / 3) % 2 === 0;
    ctx.strokeStyle = block ? COLORS.kerbRed : COLORS.kerbWhite;
    ctx.lineWidth = 9;
    ctx.beginPath();
    const a = track.points[(i - 1 + N) % N];
    const b = track.points[(i + 1) % N];
    const side = p.curve > 0 ? -1 : 1; // outside of the corner
    ctx.moveTo(a[0] - a.ty * side * (half + 2), a[1] + a.tx * side * (half + 2));
    ctx.lineTo(b[0] - b.ty * side * (half + 2), b[1] + b.tx * side * (half + 2));
    ctx.stroke();
  }
  // Start / finish: checkered band across the road at sample 0.
  drawStartLine(ctx);
  // Scenery.
  drawScenery(ctx);
}

function drawStartLine(ctx) {
  const p = track.points[0];
  const half = CONFIG.trackWidth / 2;
  const cols = 8;
  const rows = 2;
  const w = (CONFIG.trackWidth / 2 + 4) / cols;
  const h = 16 / rows;
  ctx.save();
  ctx.translate(p[0], p[1]);
  ctx.rotate(startHeading);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? COLORS.checkLight : COLORS.checkDark;
      ctx.fillRect(-half - 2 + c * w, -8 + r * h, w, h);
    }
  }
  // Start gantry posts.
  ctx.fillStyle = '#22252b';
  ctx.fillRect(-half - 8, -14, 6, 28);
  ctx.fillRect(half + 2, -14, 6, 28);
  ctx.fillStyle = '#ffb020';
  ctx.fillRect(-half - 8, -16, CONFIG.trackWidth + 16, 5);
  ctx.restore();
}

function drawScenery(ctx) {
  // Grandstands beside the main straight.
  for (const g of grandstands) {
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);
    ctx.fillStyle = COLORS.grandstandRoof;
    ctx.fillRect(-60, -28, 120, 56);
    ctx.fillStyle = COLORS.grandstand;
    ctx.fillRect(-60, -22, 120, 44);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let r = 0; r < 4; r++) ctx.fillRect(-54, -17 + r * 10, 108, 4);
    ctx.restore();
  }
  // Tyre stacks.
  for (const s of scenery.stacks) {
    ctx.fillStyle = COLORS.tyre;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2c2f36';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Trees.
  for (const t of scenery.trees) {
    ctx.fillStyle = t.shade > 0.5 ? COLORS.treeDark : COLORS.treeLight;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Minimap: the whole loop shrunk into a box, cars as dots.
export function drawMinimap(ctx, x, y, w, h, cars, playerIndex) {
  const sx = w / CONFIG.worldWidth;
  const sy = h / CONFIG.worldHeight;
  ctx.save();
  ctx.fillStyle = 'rgba(10,14,22,0.72)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = '#c8ccd2';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const p = track.points[i % N];
    const px = x + p[0] * sx;
    const py = y + p[1] * sy;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  cars.forEach((car, i) => {
    ctx.fillStyle = car.color;
    ctx.beginPath();
    ctx.arc(x + car.x * sx, y + car.y * sy, i === playerIndex ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    if (i === playerIndex) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  });
  ctx.restore();
}

export function clampToWorld(v, lo, hi) {
  return clamp(v, lo, hi);
}
