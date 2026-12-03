// Velocity Apex — configuration: track shape, cars, race rules, colours.
// One job: every tunable number lives here so the other modules stay dumb.

export const CONFIG = {
  canvasWidth: 1280,
  canvasHeight: 720,
  // Fixed-step simulation: 60 ticks a second, the same on every machine.
  step: 1 / 60,
  totalLaps: 3,
  // World: the circuit lives in a 5000 x 3500 box; the camera follows the player.
  worldWidth: 5000,
  worldHeight: 3500,
  trackWidth: 128,
  // Car physics (arcade, px / seconds).
  car: {
    accel: 380,
    brake: 620,
    reverseAccel: 260,
    topSpeed: 400,
    topSpeedOffTrack: 180,
    nitroTopSpeed: 520,
    nitroAccel: 560,
    nitroSeconds: 2.5,
    nitroPerLap: 3,
    steerRate: 2.6, // radians per second at full lock, scaled by speed
    grip: 6.0, // how fast lateral velocity is killed (higher = less drift)
    radius: 15,
    offTrackDrag: 1.6, // extra drag multiplier on grass
    wallBounce: 0.45, // speed kept after a barrier hit
  },
  // AI drivers: name, colour, skill (0..1), lateral offset on the racing line.
  rivals: [
    { name: 'VEX', color: '#2f7bff', skill: 0.86, offset: -26 },
    { name: 'NOVA', color: '#e5484d', skill: 0.8, offset: 22 },
    { name: 'ORION', color: '#8b5cf6', skill: 0.74, offset: 0 },
  ],
  player: { name: 'YOU', color: '#ff7a1a' },
  // Checkpoints: one gate every N centreline samples; all gates in order = one lap.
  gateEvery: 28,
  // Countdown lights, seconds per light.
  countdownStep: 0.8,
  // Camera.
  cameraZoom: 0.92,
  cameraLerp: 5.0,
  // Best lap persistence key.
  bestKey: 'velocity-apex-best-lap-ms',
};

export const COLORS = {
  grassLight: '#3f9e4d',
  grassDark: '#378f45',
  asphalt: '#3a3f47',
  asphaltEdge: '#2c3038',
  kerbRed: '#d93b3b',
  kerbWhite: '#f2f2f2',
  lineWhite: '#e8e8e8',
  lineYellow: '#f5c542',
  sand: '#cbb37a',
  treeDark: '#1f6b2e',
  treeLight: '#2f8f3f',
  grandstand: '#5b6470',
  grandstandRoof: '#39404d',
  tyre: '#1c1e22',
  hudPanel: 'rgba(10, 14, 22, 0.72)',
  hudText: '#ffffff',
  hudDim: '#b9c2cc',
  hudAccent: '#ffb020',
  checkDark: '#14161a',
  checkLight: '#f5f5f5',
};

// The circuit: control points of a closed loop (Catmull-Rom in track.js).
// A fast main straight along the bottom, a hairpin right, S-curves up the
// left side and a long sweeper back — readable as a race track at a glance.
// A lap is ~11.7k px, about 40 seconds at race speed.
export const TRACK_POINTS = [
  [1000, 2875],
  [1900, 3060],
  [2900, 3010],
  [3750, 2800],
  [4300, 2375],
  [4510, 1750],
  [4250, 1200],
  [3625, 850],
  [2875, 750],
  [2125, 825],
  [1500, 1050],
  [1075, 1500],
  [950, 2125],
  [825, 2500],
];
