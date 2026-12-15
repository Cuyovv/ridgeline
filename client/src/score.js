// Trick naming + Rep (style points) with a chain multiplier.
const TAU = Math.PI * 2;

export class Score {
  constructor(onChange) {
    this.total = 0;
    this.chain = [];
    this.chainPts = 0;
    this.timer = 0;
    this.onChange = onChange;
    this.cool = {};
  }

  get mult() {
    return 1 + Math.floor(this.chain.length / 2) * 0.5;
  }

  add(name, pts, opts = {}) {
    this.chain.push({ name, pts, t: performance.now(), ...opts });
    this.chainPts += pts;
    this.timer = 4.5;
    this.onChange?.('add', { name, pts });
  }

  // once per `sec` seconds for repeating bonuses
  addCooled(key, sec, name, pts) {
    const now = performance.now();
    if (this.cool[key] && now - this.cool[key] < sec * 1000) return;
    this.cool[key] = now;
    this.add(name, pts);
  }

  land(ev) {
    const t = ev.trick;
    const out = [];
    if (!t) return out;
    const flips = Math.round(t.pitch / TAU);
    const spins = Math.round(Math.abs(t.yaw) / TAU);
    if (flips) {
      const n = Math.abs(flips);
      const base = flips < 0 ? 'Backflip' : 'Frontflip';
      out.push([`${n === 2 ? 'Double ' : n === 3 ? 'Triple ' : ''}${base}`, 650 * n * (flips > 0 ? 1.3 : 1)]);
    }
    if (spins) out.push([`${spins * 360}`, 420 * spins]);
    if (t.maxRoll > 0.6) out.push([t.maxRoll > 0.85 ? 'Whip' : 'Table top', t.maxRoll > 0.85 ? 220 : 140]);
    if (t.superman > 0.3) out.push(['Superman', 250 + Math.round(t.superman * 300)]);
    if (ev.air > 2.3) out.push(['Huge air', Math.round(ev.air * 160)]);
    else if (ev.air > 1.0) out.push([`Air ${ev.air.toFixed(1)}s`, Math.round(ev.air * 110)]);
    if (out.length && ev.sketch < 0.06 && ev.air > 0.8) out.push(['Clean', 60]);
    for (const [n, p] of out) this.add(n, Math.round(p));
    if (ev.sketch > 0.35 && out.length) this.onChange?.('sketch', {});
    return out;
  }

  bail() {
    const lost = this.chainPts;
    this.chain = [];
    this.chainPts = 0;
    this.timer = 0;
    this.onChange?.('lost', { lost });
  }

  update(dt, grounded) {
    if (!this.chain.length) return;
    if (grounded) this.timer -= dt;
    if (this.timer <= 0) {
      const banked = Math.round(this.chainPts * this.mult);
      this.total += banked;
      this.onChange?.('bank', { banked, mult: this.mult, count: this.chain.length });
      this.chain = [];
      this.chainPts = 0;
    }
  }

  reset() {
    this.total = 0;
    this.chain = [];
    this.chainPts = 0;
    this.timer = 0;
  }
}
