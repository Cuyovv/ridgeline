// Synthesised engines (four-stroke thump, two-stroke ring, electric whine)
// plus wind and tyre noise. No samples.
import { clamp } from './noise.js';

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.rpm = 0.2;
    this.voice = '4t';
  }

  // '4t' | '4t-big' | '2t' | 'ev' | 'ev-light'
  setVoice(v) {
    this.voice = v || '4t';
    if (!this.ctx) return;
    const ev = this.voice.startsWith('ev');
    const t = this.ctx.currentTime;
    this.amDepth.gain.setTargetAtTime(this.voice === '2t' ? 0.12 : this.voice === '4t-big' ? 0.6 : 0.45, t, 0.05);
    if (ev) this.engineGain.gain.setTargetAtTime(0, t, 0.05);
    else this.evGain.gain.setTargetAtTime(0, t, 0.05);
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
    const amDepth = (this.amDepth = ctx.createGain());
    amDepth.gain.value = 0.45;
    const amBase = ctx.createGain();
    amBase.gain.value = 0.6;
    this.am.connect(amDepth).connect(amBase.gain);
    this.o1.connect(g1).connect(shaper);
    this.o2.connect(g2).connect(shaper);
    shaper.connect(amBase).connect(this.lp).connect(eg).connect(master);

    // electric drive: motor tone + inverter whine, both tied to wheel speed
    this.evGain = ctx.createGain();
    this.evGain.gain.value = 0;
    const evLp = (this.evLp = ctx.createBiquadFilter());
    evLp.type = 'lowpass';
    evLp.frequency.value = 2400;
    this.ev1 = ctx.createOscillator();
    this.ev1.type = 'sine';
    this.ev2 = ctx.createOscillator();
    this.ev2.type = 'triangle';
    this.ev3 = ctx.createOscillator();
    this.ev3.type = 'sawtooth';
    const e1 = ctx.createGain();
    e1.gain.value = 0.7;
    const e2 = ctx.createGain();
    e2.gain.value = 0.22;
    const e3 = ctx.createGain();
    e3.gain.value = 0.05;
    this.ev1.connect(e1).connect(evLp);
    this.ev2.connect(e2).connect(evLp);
    this.ev3.connect(e3).connect(evLp);
    evLp.connect(this.evGain).connect(master);
    for (const o of [this.ev1, this.ev2, this.ev3]) o.start();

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
    this.setVoice(this.voice);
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
    const v = this.voice;
    if (v.startsWith('ev')) {
      // direct drive: the pitch follows the wheel, no gears
      const light = v === 'ev-light';
      const wheel = !active || phys.bailed ? 0 : sp + (phys.grounded ? 0 : phys.throttle * 8);
      this.evW = (this.evW ?? 0) + (wheel - (this.evW ?? 0)) * Math.min(1, dt * 6);
      const f = (light ? 95 : 70) + this.evW * (light ? 46 : 36);
      this.ev1.frequency.setTargetAtTime(f, t, 0.03);
      this.ev2.frequency.setTargetAtTime(f * 3.01, t, 0.03);
      this.ev3.frequency.setTargetAtTime(f * 7.02, t, 0.03);
      this.evLp.frequency.setTargetAtTime(1200 + phys.throttle * 2600, t, 0.05);
      const g = (phys.bailed ? 0 : 0.03 + phys.throttle * 0.1 + Math.min(1, this.evW / 25) * 0.05) * (active ? 1 : 0.4);
      this.evGain.gain.setTargetAtTime(g, t, 0.06);
      this.engineGain.gain.setTargetAtTime(0, t, 0.05);
    } else {
      // a two-stroke fires every revolution and revs higher; a big four-stroke lopes
      const mul = v === '2t' ? 2.1 : v === '4t-big' ? 0.82 : 1;
      const f = (26 + this.rpm * 86) * mul; // firing frequency in Hz
      this.o1.frequency.setTargetAtTime(f, t, 0.03);
      this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
      this.am.frequency.setTargetAtTime(f * 0.5, t, 0.03);
      this.lp.frequency.setTargetAtTime((380 + phys.throttle * 1900 + this.rpm * 900) * (v === '2t' ? 1.5 : 1), t, 0.05);
      this.engineGain.gain.setTargetAtTime((phys.bailed ? 0.05 : 0.14 + phys.throttle * 0.12) * (active ? 1 : 0.4) * (v === '2t' ? 0.85 : 1), t, 0.08);
    }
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
