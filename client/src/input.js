// Keyboard + gamepad, merged into one control state.
const KEYS = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  whipL: ['KeyQ'],
  whipR: ['KeyE'],
  hop: ['Space'],
  wheelie: ['ShiftLeft', 'ShiftRight'],
};

export class Input {
  constructor() {
    this.down = new Set();
    this.pressed = new Set();
    this.enabled = true;
    this.padPrev = {};
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  any(list) {
    return list.some((k) => this.down.has(k));
  }

  // true once per key press (consumed)
  hit(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  padHit(btn) {
    return this.padButtons?.[btn] && !this.padPrev[btn];
  }

  read() {
    const s = {
      throttle: false,
      brake: false,
      steer: 0,
      pitch: 0,
      whip: 0,
      hop: false,
      wheelie: false,
    };
    if (!this.enabled) return s;
    s.throttle = this.any(KEYS.throttle);
    s.brake = this.any(KEYS.brake);
    s.steer = (this.any(KEYS.right) ? 1 : 0) - (this.any(KEYS.left) ? 1 : 0);
    s.pitch = (s.throttle ? 1 : 0) - (s.brake ? 1 : 0);
    s.whip = (this.any(KEYS.whipR) ? 1 : 0) - (this.any(KEYS.whipL) ? 1 : 0);
    s.hop = this.any(KEYS.hop);
    s.wheelie = this.any(KEYS.wheelie);

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = [...pads].find((p) => p && p.connected);
    this.padPrev = this.padButtons || {};
    this.padButtons = {};
    if (pad) {
      const b = (i) => pad.buttons[i]?.value || 0;
      const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
      const lx = dz(pad.axes[0] || 0);
      const ly = dz(pad.axes[1] || 0);
      const rt = b(7);
      const lt = b(6);
      if (rt > 0.1) s.throttle = true;
      if (lt > 0.1) s.brake = true;
      if (lx) s.steer = Math.max(-1, Math.min(1, lx * 1.2));
      if (ly) s.pitch = -ly;
      else if (rt > 0.1 || lt > 0.1) s.pitch = (rt > 0.1 ? 1 : 0) - (lt > 0.1 ? 1 : 0);
      if (b(4) > 0.5) s.whip = -1;
      if (b(5) > 0.5) s.whip = 1;
      if (b(0) > 0.5) s.hop = true;
      if (b(1) > 0.5) s.wheelie = true;
      this.padButtons = { a: b(0) > 0.5, y: b(3) > 0.5, start: b(9) > 0.5, back: b(8) > 0.5, x: b(2) > 0.5 };
    }
    return s;
  }
}
