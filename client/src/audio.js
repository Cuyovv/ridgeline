// Synthesised single-cylinder four-stroke + wind + tyre noise. No samples.
import { clamp } from './noise.js';

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.rpm = 0.2;
  }

  start() {
    if (this.ctx) return this.ctx.resume();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    const master = (this.master = ctx.createGain());
    master.gain.value = 0.0;
    master.connect(ctx.destination);

    // engine: saw + sub square through a soft clipper and a throttle-swept low-pass
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.6);
    }
    shaper.curve = curve;
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = 3;
    this.lp.frequency.value = 600;
    const eg = (this.engineGain = ctx.createGain());
    eg.gain.value = 0.22;
    this.o1 = ctx.createOscillator();
    this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator();
    this.o2.type = 'square';
    const g1 = ctx.createGain();
    g1.gain.value = 0.55;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    // "thump": amplitude modulation at the firing frequency
    this.am = ctx.createOscillator();
    this.am.type = 'sine';
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.45;
    const amBase = ctx.createGain();
    amBase.gain.value = 0.6;
    this.am.connect(amDepth).connect(amBase.gain);
    this.o1.connect(g1).connect(shaper);
    this.o2.connect(g2).connect(shaper);
    shaper.connect(amBase).connect(this.lp).connect(eg).connect(master);

    // noise sources
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = last * 0.92 + (Math.random() * 2 - 1) * 0.08;
      d[i] = last * 5;
    }
    const mk = (type, f, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const fl = ctx.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(fl).connect(g).connect(master);
      src.start();
      return { g, fl };
    };
    this.wind = mk('bandpass', 700, 0.6);
    this.tyre = mk('lowpass', 260, 0.7);
    this.buf = buf;
    for (const o of [this.o1, this.o2, this.am]) o.start();
    master.gain.setTargetAtTime(0.5, ctx.currentTime, 0.4);
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.1);
  }

  update(dt, phys, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const sp = phys.speed;
    // fake 5-speed box: rpm climbs within a gear then drops on the shift
    const gears = [0, 6, 11, 16, 21, 30];
    let g = 0;
    while (g < gears.length - 2 && sp > gears[g + 1]) g++;
    const within = clamp((sp - gears[g]) / (gears[g + 1] - gears[g]), 0, 1);
    let target = 0.18 + within * 0.72;
    if (!phys.grounded) target = 0.25 + phys.throttle * 0.75; // free-rev in the air
    target = Math.max(target, 0.18 + phys.throttle * 0.25);
    if (!active || phys.bailed) target = 0.15;
    this.rpm += (target - this.rpm) * Math.min(1, dt * (target > this.rpm ? 7 : 4));
    const f = 26 + this.rpm * 86; // firing frequency in Hz
    this.o1.frequency.setTargetAtTime(f, t, 0.03);
    this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.am.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.lp.frequency.setTargetAtTime(380 + phys.throttle * 1900 + this.rpm * 900, t, 0.05);
    this.engineGain.gain.setTargetAtTime((phys.bailed ? 0.05 : 0.14 + phys.throttle * 0.12) * (active ? 1 : 0.4), t, 0.08);
    this.wind.g.gain.setTargetAtTime(clamp(sp / 30, 0, 1) ** 2 * 0.35, t, 0.1);
    this.wind.fl.frequency.setTargetAtTime(500 + sp * 25, t, 0.1);
    this.tyre.g.gain.setTargetAtTime(phys.grounded ? clamp(sp / 20, 0, 1) * (0.35 + phys.slip * 0.6) : 0, t, 0.05);
  }

  thud(strength = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.32);
    const n = ctx.createBufferSource();
    n.buffer = this.buf;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.35 * strength, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    const fl = ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.value = 900;
    n.connect(fl).connect(ng).connect(this.master);
    n.start(t, Math.random());
    n.stop(t + 0.25);
  }

  blip() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(880, t);
    o.frequency.setValueAtTime(1320, t + 0.07);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.26);
  }
}
