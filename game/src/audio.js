// Synthesised sound: engine hum, skid noise, countdown beeps, finish
// jingle. All WebAudio, no assets. Silent until the first user gesture.

let ctx = null;
let engineOsc = null;
let engineOsc2 = null;
let engineGain = null;
let skidSrc = null;
let skidGain = null;
let muted = false;

function ensure() {
  if (ctx) return true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc2 = ctx.createOscillator();
    engineOsc2.type = 'square';
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 900;
    engineOsc.connect(low);
    engineOsc2.connect(low);
    low.connect(engineGain);
    engineGain.connect(ctx.destination);
    engineOsc.start();
    engineOsc2.start();
    // Skid: looped white noise through a bandpass.
    const len = ctx.sampleRate * 1;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    skidSrc = ctx.createBufferSource();
    skidSrc.buffer = buf;
    skidSrc.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1100;
    band.Q.value = 0.8;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidSrc.connect(band);
    band.connect(skidGain);
    skidGain.connect(ctx.destination);
    skidSrc.start();
    return true;
  } catch {
    return false;
  }
}

export const audio = {
  get muted() {
    return muted;
  },

  // Call from any user gesture (Enter / click): browsers need one.
  unlock() {
    if (ensure() && ctx.state === 'suspended') ctx.resume().catch(() => {});
  },

  toggleMute() {
    muted = !muted;
    if (engineGain) engineGain.gain.value = 0;
    if (skidGain) skidGain.gain.value = 0;
    return muted;
  },

  // Per-tick engine update: speedRatio 0..1, offTrack and nitro colour it.
  engine(speedRatio, skidding, nitro) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const base = 55 + speedRatio * 165 + (nitro ? 45 : 0);
    engineOsc.frequency.setTargetAtTime(base, t, 0.05);
    engineOsc2.frequency.setTargetAtTime(base * 1.5 + 3, t, 0.05);
    engineGain.gain.setTargetAtTime(0.035 + speedRatio * 0.05, t, 0.08);
    skidGain.gain.setTargetAtTime(skidding ? 0.05 : 0, t, 0.06);
  },

  engineOff() {
    if (!ctx) return;
    const t = ctx.currentTime;
    engineGain.gain.setTargetAtTime(0, t, 0.05);
    skidGain.gain.setTargetAtTime(0, t, 0.05);
  },

  beep(freq, seconds, when = 0) {
    if (!ensure() || muted) return;
    try {
      const t = ctx.currentTime + when;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + seconds + 0.05);
    } catch {
      // Sound is garnish: never let it break the game.
    }
  },

  countdownTick(final) {
    this.beep(final ? 880 : 440, final ? 0.5 : 0.18);
  },

  crash() {
    if (!ensure() || muted) return;
    try {
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.22);
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.3);
    } catch {
      // ignore
    }
  },

  lapJingle() {
    this.beep(660, 0.12, 0);
    this.beep(880, 0.12, 0.12);
  },

  finishJingle() {
    [523, 659, 784, 1047].forEach((f, i) => this.beep(f, 0.22, i * 0.14));
  },
};
