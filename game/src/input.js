// Keyboard + mouse input. One job: expose the current control state and
// edge-triggered key presses; the game logic never touches events directly.

const KEYS = new Set();

export const input = {
  // Held state, read every tick.
  up: false,
  down: false,
  left: false,
  right: false,
  nitro: false,
  // Mouse steering: pointer position in canvas pixels, or null when idle.
  pointer: null,
  pointerDown: false,
  // Edge-triggered presses, consumed once by the game loop.
  pressed: new Set(),

  attach(canvas) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      KEYS.add(e.code);
      this.pressed.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => KEYS.delete(e.code));
    window.addEventListener('blur', () => KEYS.clear());
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.pointerDown = true;
      const r = canvas.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    });
    window.addEventListener('pointerup', () => {
      this.pointerDown = false;
    });
  },

  // Call once per tick: fold the raw key set into the control state.
  poll() {
    this.up = KEYS.has('ArrowUp') || KEYS.has('KeyW');
    this.down = KEYS.has('ArrowDown') || KEYS.has('KeyS');
    this.left = KEYS.has('ArrowLeft') || KEYS.has('KeyA');
    this.right = KEYS.has('ArrowRight') || KEYS.has('KeyD');
    this.nitro = KEYS.has('Space') || KEYS.has('ShiftLeft') || KEYS.has('ShiftRight');
  },

  // True once for the tick in which the key went down.
  wasPressed(code) {
    return this.pressed.has(code);
  },

  // Call at the end of each tick: clear the edge set.
  endTick() {
    this.pressed.clear();
  },
};
