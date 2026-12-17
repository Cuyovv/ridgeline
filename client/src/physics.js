// Arcade dirt-bike model over the analytic height field.
// Conventions: yaw rotates about +Y (0 = facing +Z / downhill),
// pitch > 0 is nose-down, roll > 0 is leaning right. Euler order 'YXZ'.
import * as THREE from 'three';
import { clamp, smoothstep } from './noise.js';
import { BIKES } from './bikes.js';

const G = 10.5;
const STICK = 1.2; // m/s of lift off the surface needed to leave the ground
const ABSORB = 25;
// Drawn chassis on springs (the physics pose stays simple and exact).
const TRAVEL = 0.15; // usable wheel travel, metres
const EXT = 0.7; // how far (in travels) a wheel may hang below its rest position
const K_Y = 400; // ~3.2 Hz heave
const C_Y = 30;
const K_P = 300; // ~2.8 Hz pitch
const C_P = 27; // m/s^2 of upward kick the suspension can soak up
const TAU = Math.PI * 2;
// how closely the dampers follow the ground's own motion (1 = exactly)
const FF = 0.8;

const _n = new THREE.Vector3();
const _f = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _up = new THREE.Vector3();
const _fw = new THREE.Vector3();
const _b = new THREE.Vector3();
// rider body points (bike-local) that must never go through the dirt
const BODY = [
  [0, 1.62, -0.02, 'Head first'],
  [0, 1.32, -0.14, 'Body slam'],
];

const wrap = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};

export class BikePhysics {
  constructor(track, spec = BIKES[0]) {
    this.track = track;
    this.setBike(spec);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.normal = new THREE.Vector3(0, 1, 0);
    // previous step's pose, for smooth rendering between fixed steps
    this.prevPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.renderPos = new THREE.Vector3();
    this.renderQuat = new THREE.Quaternion();
    this.chQuat = new THREE.Quaternion();
    this.prevChQuat = new THREE.Quaternion();
    this.events = [];
    this.reset(3);
  }

  reset(z, yawOverride) {
    const tp = this.track.trailPoint(z);
    this.pos.set(tp.x, tp.y, tp.z);
    this.vel.set(0, 0, 0);
    this.yaw = yawOverride ?? tp.yaw;
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.yawRate = 0;
    this.groundPitchPrev = 0;
    this.groundPitchRate = 0;
    this.lean = 0;
    this.steer = 0;
    this.grounded = true;
    this.airTime = 0;
    this.compF = 0;
    this.compR = 0;
    this.preload = 0;
    this.throttle = 0;
    this.brake = 0;
    this.surface = 0;
    this.slip = 0;
    this.bailed = false;
    this.superman = 0;
    this.trick = null;
    this.speed = 0;
    this.foamT = 0;
    this.foamDone = false;
    this.foamPit = null;
    this.whip = 0; // -1..1, bike kicked sideways under the rider (visual)
    this.wheelie = 0; // nose-up angle on the back wheel
    this.wheelieT = 0;
    this.yawRateG = 0;
    this._updateGroundPose(1, true);
    // sprung chassis, starting at rest on the wheels
    this.chY = (this.hfS + this.hrS) / 2;
    this.chVy = 0;
    this.chP = this.pitch;
    this.chPv = 0;
    this.chOff = 0;
    this.chPOff = 0;
    this.drawF = 0;
    this.yTPrev = this.chY;
    this.yTv = 0;
    this._chassis(0);
    this.prevChY = this.drawY;
    this.prevDrawF = this.drawF;
    this.prevChQuat.copy(this.chQuat);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.interpolate(1);
  }

  // blend the last two fixed steps for this display frame
  interpolate(alpha) {
    this.renderPos.lerpVectors(this.prevPos, this.pos, alpha);
    this.renderPos.y = this.prevChY + (this.drawY - this.prevChY) * alpha;
    // a wheelie pivots the chassis about the back tyre
    const f = this.prevDrawF + (this.drawF - this.prevDrawF) * alpha;
    if (f) {
      this.renderPos.x += Math.sin(this.yaw) * f;
      this.renderPos.z += Math.cos(this.yaw) * f;
    }
    this.renderQuat.slerpQuaternions(this.prevChQuat, this.chQuat, alpha);
  }

  // per-bike tuning (see bikes.js)
  setBike(spec) {
    this.spec = spec;
    this.wb = spec.wheelbase;
    this.hwb = spec.wheelbase / 2;
  }

  get forward() {
    return _fw.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  // ------------------------------------------------------------------ step
  step(dt, inp) {
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.prevChY = this.drawY;
    this.prevDrawF = this.drawF;
    this.prevChQuat.copy(this.chQuat);
    if (this.bailed) return;
    this.throttle += ((inp.throttle ? 1 : 0) - this.throttle) * Math.min(1, dt * 8);
    this.brake = inp.brake ? 1 : 0;
    // dropped into the foam pit: no crash, whatever the landing
    const pit = this.track.pits.length ? this.track.foamAt(this.pos.x, this.pos.z) : null;
    if (this.foamT > 0 || (pit && this.pos.y < this.track.heightAt(this.pos.x, pit.z0 - 1) - 0.25)) {
      this._foam(dt, pit);
      this.speed = this.vel.length();
      this._chassis(dt);
      return;
    }
    if (this.grounded) this._ground(dt, inp);
    else this._air(dt, inp);
    this.speed = this.vel.length();
    this._collide();
    if (!this.bailed) this._chassis(dt);
  }

  // The drawn bike: a chassis on spring/damper suspension over the two
  // contact patches. While grounded the tyres always stay on the dirt:
  // the forks and swingarm hang out to follow dips, and if that isn't
  // enough the chassis is pulled down (or up, at the bump stops) onto them.
  // In the air it follows the physics pose exactly (tricks), easing out
  // any offset. A wheelie pivots the drawn chassis about the back tyre.
  _chassis(dt) {
    const p = this.pos;
    const hwb = this.hwb;
    const tr = this.track;
    const ux = Math.sin(this.yaw);
    const uz = Math.cos(this.yaw);
    // ground under each tyre for a chassis at height y, pitch pv
    // (a pitched bike's wheels sit closer in; f shifts it along the heading)
    const contact = (y, pv, f) => {
      const c = Math.cos(pv) * hwb;
      const s = Math.sin(pv) * hwb;
      this._cF = (tr.groundAt(p.x + ux * (f + c), p.z + uz * (f + c)) - (y - s)) / TRAVEL;
      this._cR = (tr.groundAt(p.x + ux * (f - c), p.z + uz * (f - c)) - (y + s)) / TRAVEL;
    };
    if (this.grounded) {
      const yT = (this.hfS + this.hrS) / 2 - this.preload * 0.6 * TRAVEL;
      // dampers work against motion relative to the ground under the bike,
      // so a long slope or crest is followed without the chassis trailing
      // behind it; only the bumps get soaked up
      if (dt > 0) {
        const r = (yT - this.yTPrev) / dt;
        this.yTv += (clamp(r, -40, 40) - this.yTv) * Math.min(1, dt * 30);
      }
      this.yTPrev = yT;
      this.chVy += (K_Y * (yT - this.chY) - C_Y * (this.chVy - this.yTv * FF)) * dt;
      this.chY += this.chVy * dt;
      this.chPv += (K_P * wrap(this.pitchG - this.chP) - C_P * (this.chPv - this.groundPitchRate * FF)) * dt;
      this.chP += this.chPv * dt;
      for (let it = 0; it < 3; it++) {
        // wheelie: rotate nose-up about the back tyre's contact
        const wh = this.wheelie;
        const pv = this.chP - wh;
        const y = this.chY + Math.sin(this.chP) * hwb - Math.sin(pv) * hwb;
        const f = (Math.cos(pv) - Math.cos(this.chP)) * hwb;
        contact(y, pv, f);
        let cF = this._cF;
        let cR = this._cR;
        let fix = 0;
        const over = Math.max(cF, cR) - 1;
        if (over > 0) {
          // bottomed out: the wheel pushes the whole chassis up
          fix = over;
          if (this.chVy < 0) this.chVy = 0;
        }
        const under = -EXT - Math.max(cF, cR);
        if (under > 0) {
          // both tyres would leave the dirt: the chassis comes down to them
          fix = -under;
          if (this.chVy > 0) this.chVy = 0;
        }
        if (fix) {
          this.chY += fix * TRAVEL;
          cF -= fix;
          cR -= fix;
        }
        // one tyre hanging past full droop (the pitch spring lagging the
        // ground): tip the chassis about the other one until it touches.
        // Not over a lip, where that wheel really is in the air.
        let tip = 0;
        if (cF < -EXT && wh < 0.02 && Math.abs(this.hf0 - this.hfS) < 0.01) tip = ((-EXT - cF) * TRAVEL) / this.wb;
        else if (cR < -EXT && Math.abs(this.hr0 - this.hrS) < 0.01) tip = -((-EXT - cR) * TRAVEL) / this.wb;
        this.compF = clamp(cF, -EXT, 1);
        this.compR = clamp(cR, -EXT, 1);
        this.drawY = y + fix * TRAVEL;
        this.drawF = f;
        this.drawP = pv;
        if (Math.abs(tip) < 1e-4) break;
        this.chP += tip;
        this.chY -= Math.abs(tip) * hwb;
        if (tip * this.chPv < 0) this.chPv = 0;
      }
    } else {
      const k = Math.exp(-dt * 9);
      this.chOff *= k;
      this.chPOff *= k;
      this.drawF *= k;
      this.chY = p.y + this.chOff;
      this.chVy = this.vel.y;
      this.chP = this.pitch + this.chPOff;
      this.chPv = this.pitchRate;
      this.compF += (-EXT - this.compF) * Math.min(1, dt * 10);
      this.compR += (-EXT - this.compR) * Math.min(1, dt * 10);
      // still brushing the ground (just off a lip, or about to land): the
      // wheels stay on top of it, and the chassis rides up if they bottom out
      contact(this.chY, this.chP, this.drawF);
      const needF = this._cF;
      const needR = this._cR;
      const over = Math.max(needF, needR) - 1;
      if (over > 0) {
        this.chOff += over * TRAVEL;
        this.chY += over * TRAVEL;
      }
      this.compF = Math.min(1, Math.max(this.compF, needF - Math.max(0, over)));
      this.compR = Math.min(1, Math.max(this.compR, needR - Math.max(0, over)));
      this.drawY = this.chY;
      this.drawP = this.chP;
    }
    _e.set(this.drawP, this.yaw, this.roll, 'YXZ');
    this.chQuat.setFromEuler(_e);
  }

  _ground(dt, inp) {
    const tr = this.track;
    const p = this.pos;
    const v = this.vel;
    tr.normalAt(p.x, p.z, _n);
    this.normal.copy(_n);
    this.surface = tr.surfaceAt(p.x, p.z);
    const grassy = this.surface;

    // frame on the ground plane
    _f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    _f.addScaledVector(_n, -_f.dot(_n)).normalize();
    _s.crossVectors(_n, _f).normalize(); // left
    let vf = v.dot(_f);
    let vs = v.dot(_s);

    // gravity along the slope: g - n (g . n)
    v.y -= G * dt;
    v.addScaledVector(_n, G * _n.y * dt);

    // engine & brakes
    const B = this.spec;
    const maxV = B.top - grassy * 6;
    if (this.throttle > 0.01 && vf < maxV) {
      const a = B.power * this.throttle * (1 - (Math.max(0, vf) / maxV) ** B.curve) * (1 - grassy * 0.25);
      v.addScaledVector(_f, a * dt);
    }
    if (this.brake) {
      if (vf > 0.6) v.addScaledVector(_f, -Math.min(vf, B.brake * dt));
      else if (vf > -3.5) v.addScaledVector(_f, -5 * dt); // creep backwards
    }
    vf = v.dot(_f);
    // rolling resistance + aero
    const sp = v.length();
    if (sp > 0.01) {
      const rr = (0.12 + grassy * 0.55) * G * 0.1 + 0.0042 * sp * sp;
      v.multiplyScalar(Math.max(0, sp - rr * dt) / sp);
    }

    // wheelie (Shift): up on the back wheel, balanced on the throttle
    this._wheelie(dt, inp, vf);
    this.whip *= 1 - Math.min(1, dt * 10);

    // steering: bar angle shrinks with speed; yaw rate from bicycle model
    // (with the front wheel up there's only a little body steering)
    const target = inp.steer * (0.6 / (1 + Math.abs(vf) * 0.11)) * (1 - Math.min(0.6, this.wheelie));
    this.steer += (target - this.steer) * Math.min(1, dt * 7);
    // turn rate the tyres can actually hold (braking lets the rear step out)
    const gripTurn = (G * (1.3 - grassy * 0.4) * B.grip * (this.brake ? 1.7 : 1.08)) / Math.max(Math.abs(vf), 4);
    const wantRate = clamp((vf * Math.tan(-this.steer)) / this.wb, -gripTurn, gripTurn);
    this.yawRateG += (wantRate - this.yawRateG) * Math.min(1, dt * 9);
    const yawRate = this.yawRateG;
    this.yaw += yawRate * dt;

    // lateral grip, limited: exceeding it makes the bike drift
    vs = v.dot(_s);
    const grip = G * (1.3 - grassy * 0.4) * B.grip * (this.brake ? 0.85 : 1);
    const dv = clamp(-vs, -grip * dt, grip * dt);
    v.addScaledVector(_s, dv);
    this.slip = Math.min(1, Math.abs(vs + dv) / 4);

    // stay on the surface plane
    const vn = v.dot(_n);
    if (vn < 0) v.addScaledVector(_n, -vn);

    // bunny hop: hold to preload, release to pop
    if (inp.hop) this.preload = Math.min(1, this.preload + dt * 3);
    else if (this.preload > 0.25) {
      v.addScaledVector(_n, (2.2 + this.preload * 2.4) * B.hop);
      this.events.push({ type: 'hop' });
      this.preload = 0;
      p.addScaledVector(_n, 0.06);
      this._integrate(dt);
      this._takeoff();
      return;
    } else this.preload = 0;

    // lean into corners (visual + used for the trick check)
    const latAcc = vf * yawRate;
    const leanT = clamp(Math.atan(latAcc / G) * -1, -0.8, 0.8);
    this.lean += (leanT - this.lean) * Math.min(1, dt * 6);

    this._integrate(dt);
    // ground contact
    const h = tr.groundAt(p.x, p.z);
    const sep = p.y - h;
    if (h - p.y > 0.55 && sp > 2) {
      // ran into a ramp side or a wall
      this._wall(sp);
      return;
    }
    tr.normalAt(p.x, p.z, _n);
    // Suspension soaks up a limited upward kick each step (gravity plus the
    // shocks), so ruts and small kinks don't throw the bike in the air while
    // lips, kickers and fast crests still launch it.
    let lift = v.dot(_n);
    if (lift > 0 && !tr.isLip(p.z)) {
      const ab = Math.min(lift, (G * _n.y + ABSORB) * dt);
      v.addScaledVector(_n, -ab);
      lift -= ab;
    }
    if (sep < 0.12 && lift < STICK) {
      p.y = h;
      const vn2 = v.dot(_n);
      if (vn2 < 0) v.addScaledVector(_n, -vn2);
      this._updateGroundPose(dt);
    } else {
      this._takeoff();
    }
  }

  _integrate(dt) {
    this.pos.addScaledVector(this.vel, dt);
  }

  _wheelie(dt, inp, vf) {
    let want = 0;
    if (inp.wheelie && vf > 1.5) {
      this.wheelieT += dt;
      // balance point, with a little hunting around it
      want = 0.52 + this.throttle * 0.1 + Math.sin(this.wheelieT * 2.3) * 0.035 + Math.sin(this.wheelieT * 5.1) * 0.015;
    } else this.wheelieT = 0;
    const w = this.wheelie;
    if (want > w) this.wheelie = Math.min(want, w + dt * (0.9 + this.throttle * 1.4) * (1.2 - w));
    else this.wheelie = Math.max(want, w - dt * (this.brake ? 4.5 : 2.4));
  }

  // Pose from where the wheels actually sit: the line between the two
  // contact patches sets pitch, a pair of side samples sets roll. Short
  // smoothing stands in for the tyres and suspension soaking up chatter.
  _updateGroundPose(dt, instant = false) {
    const tr = this.track;
    const p = this.pos;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const hf0 = tr.groundAt(p.x + fx * this.hwb, p.z + fz * this.hwb);
    const hr0 = tr.groundAt(p.x - fx * this.hwb, p.z - fz * this.hwb);
    // a wheel hanging over a lip or gap isn't supported: it can't drop much
    // below the line through the other wheel and the centre
    let hf = hf0;
    let hr = hr0;
    const df = hf0 - p.y;
    const dr = hr0 - p.y;
    if (df + dr < -0.08) {
      // convex beyond a gentle crest: the lower side is the one in the air
      if (df < dr) hf = p.y - dr - 0.08;
      else hr = p.y - df - 0.08;
    }
    const hR = tr.groundAt(p.x - fz * 0.45, p.z + fx * 0.45);
    const hL = tr.groundAt(p.x + fz * 0.45, p.z - fx * 0.45);
    const pitchG = Math.atan2(hr - hf, this.wb);
    const rollG = Math.atan2(hL - hR, 0.9) * 0.6;
    const rate = (pitchG - this.groundPitchPrev) / Math.max(dt, 1e-3);
    this.groundPitchRate += (clamp(rate, -6, 6) - this.groundPitchRate) * Math.min(1, dt * 12);
    this.groundPitchPrev = pitchG;
    const k = instant ? 1 : 1 - Math.exp(-dt * 22);
    this.pitch += wrap(pitchG - this.pitch) * k;
    this.roll += (rollG + this.lean - this.roll) * (instant ? 1 : 1 - Math.exp(-dt * 16));
    // contact heights for the sprung chassis
    this.hf0 = hf0;
    this.hr0 = hr0;
    this.hfS = hf;
    this.hrS = hr;
    this.pitchG = pitchG;
    this._applyQuat();
  }

  _applyQuat() {
    _e.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.quat.setFromEuler(_e);
  }

  _takeoff() {
    this.grounded = false;
    // off the lip in a wheelie: leave nose-high
    this.pitch -= this.wheelie * 0.8;
    this._applyQuat();
    this.wheelie = 0;
    this.wheelieT = 0;
    // the chassis leaves from wherever the springs had it
    this.chOff = clamp(this.drawY - this.pos.y, -0.4, 0.8);
    this.chPOff = clamp(wrap(this.drawP - this.pitch), -0.6, 0.6);
    this.airTime = 0;
    this.pitchRate = clamp(this.groundPitchRate * 0.3, -1.5, 1.5);
    this.yawRate = 0;
    this.trick = { pitch: 0, yaw: 0, maxRoll: 0, superman: 0, startZ: this.pos.z, takeoffSpeed: this.vel.length() };
    this.events.push({ type: 'takeoff' });
  }

  _air(dt, inp) {
    const v = this.vel;
    v.y -= G * dt;
    const sp = v.length();
    if (sp > 0.01) v.multiplyScalar(Math.max(0, sp - 0.0035 * sp * sp * dt) / sp);
    this.airTime += dt;

    // pitch: W = nose down (forward), S = nose up (back)
    // air controls fade in after takeoff, so a short skip off a bump
    // never turns steering into a spin or throttle into a nose dive
    const ctl = smoothstep(0.1, 0.3, this.airTime);
    const pin = inp.pitch * ctl;
    if (pin) this.pitchRate += pin * this.spec.flip * dt;
    else {
      // assist: settle the bike parallel to whatever is underneath it
      const tr = this.track;
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const ahead = clamp(Math.hypot(v.x, v.z) * 0.18, 0, 3);
      const px = this.pos.x + fx * ahead;
      const pz = this.pos.z + fz * ahead;
      const hf = tr.groundAt(px + fx * 1.5, pz + fz * 1.5);
      const hb = tr.groundAt(px - fx * 1.5, pz - fz * 1.5);
      const target = Math.atan2(hb - hf, 3);
      const err = wrap(target - this.pitch);
      // critically damped: settle onto the nearest landable angle
      if (Math.abs(err) < 1.5) this.pitchRate += (err * 3.5 - this.pitchRate) * Math.min(1, dt * 7);
      else this.pitchRate *= 1 - Math.min(1, dt * 0.6);
    }
    this.pitchRate = clamp(this.pitchRate, -5.8, 5.8);
    // spin
    if (inp.steer && ctl > 0) this.yawRate += -inp.steer * this.spec.spin * dt * ctl;
    else {
      const velYaw = Math.atan2(v.x, v.z);
      const err = wrap(velYaw - this.yaw);
      if (Math.abs(err) < 1.5) this.yawRate += (err * 3.5 - this.yawRate) * Math.min(1, dt * 7);
      else this.yawRate *= 1 - Math.min(1, dt * 0.6);
    }
    this.yawRate = clamp(this.yawRate, -6.5, 6.5);
    // whip (Q/E): the rider kicks the bike out sideways underneath them;
    // the bike's heading and line through the air don't change
    this.whip += (inp.whip - this.whip) * Math.min(1, dt * (inp.whip ? 6 : 7.5));
    this.roll *= 1 - Math.min(1, dt * 5);
    this.lean *= 1 - Math.min(1, dt * 3);
    this.superman += ((inp.hop ? 1 : 0) - this.superman) * Math.min(1, dt * 6);

    this.pitch += this.pitchRate * dt;
    this.yaw += this.yawRate * dt;
    const t = this.trick;
    t.pitch += this.pitchRate * dt;
    t.yaw += this.yawRate * dt;
    t.maxRoll = Math.max(t.maxRoll, Math.abs(this.whip));
    if (this.superman > 0.8) t.superman += dt;
    this.steer *= 1 - Math.min(1, dt * 4);
    this._applyQuat();

    this._integrate(dt);
    const tr = this.track;
    const p = this.pos;
    const h = tr.groundAt(p.x, p.z);
    // land as soon as either tyre (or the bash plate) meets the dirt, not
    // just when the bike's centre does, so a pitched landing can't sink in
    _fw.set(0, 0, this.hwb).applyQuaternion(this.quat);
    const fy = p.y + this.chOff + _fw.y;
    const ry = p.y + this.chOff - _fw.y;
    // just after takeoff the ramp face can still be under the bike (the
    // launch was detected a hair early): keep riding up it, don't "land"
    if (p.y <= h && this.vel.y > 0.5 && this.airTime < 0.2) {
      const hs = Math.hypot(this.vel.x, this.vel.z);
      if (hs > 1) {
        const ux = this.vel.x / hs;
        const uz = this.vel.z / hs;
        const slope = (tr.groundAt(p.x + ux * 0.3, p.z + uz * 0.3) - h) / 0.3;
        this.vel.y = Math.max(this.vel.y, slope * hs);
      }
      p.y = h;
      return;
    }
    const penF = tr.groundAt(p.x + _fw.x, p.z + _fw.z) - fy;
    const penR = tr.groundAt(p.x - _fw.x, p.z - _fw.z) - ry;
    if (p.y <= h || ((penF >= 0 || penR >= 0) && this.vel.y < 0.5)) {
      this._land(h);
      return;
    }
    // the rider's head and body hit the dirt before the tyres (upside down
    // in a flip, or nosed in): that's a crash, not a pass through the ground
    if (this.airTime > 0.12) {
      for (const [x, y, z, why] of BODY) {
        _b.set(x, y, z).applyQuaternion(this.quat);
        const wy = p.y + this.chOff + _b.y;
        if (wy < tr.groundAt(p.x + _b.x, p.z + _b.z) + 0.14) {
          p.y = Math.max(p.y, h + 0.3);
          this.bail(why);
          return;
        }
      }
    }
    // still rising but a tyre clipped the lip (pulling back too early):
    // the tyre pushes off the dirt and stops the bike rotating into it
    const pen = Math.max(penF, penR);
    if (pen > 0) {
      p.y += Math.min(pen, 0.3);
      if (penR > 0 && this.pitchRate < 0) this.pitchRate *= 0.3;
      if (penF > 0 && this.pitchRate > 0) this.pitchRate *= 0.3;
    }
  }

  _land(h) {
    const tr = this.track;
    const p = this.pos;
    const v = this.vel;
    tr.normalAt(p.x, p.z, _n);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    const tilt = Math.acos(clamp(_up.dot(_n), -1, 1));
    _fw.set(0, 0, 1).applyQuaternion(this.quat);
    const horiz = Math.hypot(v.x, v.z);
    const velYaw = Math.atan2(v.x, v.z);
    const bikeYaw = Math.atan2(_fw.x, _fw.z);
    const yawErr = horiz > 3 ? Math.abs(wrap(bikeYaw - velYaw)) : 0;
    const vn = v.dot(_n);
    // the drawn chassis is absolute, so snapping the physics centre down
    // (a tyre touched first) doesn't move what's on screen
    p.y = h;
    const t = this.trick;
    const air = this.airTime;
    const feetOff = this.superman > 0.45;
    this.superman = 0;
    const crossed = Math.abs(this.whip);

    let reason = null;
    if (tilt > 0.95) reason = 'Over-rotated';
    else if (yawErr > 1.25) reason = 'Landed sideways';
    else if (vn < -18.5) reason = 'Flat landing';
    else if (feetOff) reason = 'Feet off on landing';
    else if (crossed > 0.62) reason = 'Still crossed up';
    if (reason) {
      this.bail(reason);
      return;
    }
    // clean (or sketchy) landing
    const sketch = clamp((tilt - 0.35) / 0.6, 0, 1) * 0.6 + clamp((yawErr - 0.3) / 0.9, 0, 1) * 0.7 + clamp((crossed - 0.2) / 0.42, 0, 1) * 0.5;
    v.addScaledVector(_n, -vn);
    const sp = v.length();
    this.yaw = bikeYaw;
    _f.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    _f.addScaledVector(_n, -_f.dot(_n)).normalize();
    // redirect most of the speed along the new heading
    const keep = 1 - 0.45 * sketch - clamp((-vn - 9) / 30, 0, 0.25);
    const dir = v.clone().normalize().lerp(_f, 0.55).normalize();
    v.copy(dir.multiplyScalar(sp * keep));
    this.grounded = true;
    this.pitchRate = 0;
    this.yawRate = 0;
    this.yawRateG = 0;
    const impact = clamp(-vn / 10, 0, 1);
    // legs and tyres take some of the hit; the springs get the rest
    this.chVy = Math.max(this.chVy * 0.45, -3.2);
    this.chPv *= 0.5;
    this.lean = 0;
    this._updateGroundPose(1 / 120);
    this.yTPrev = (this.hfS + this.hrS) / 2;
    this.yTv = 0;
    this.events.push({ type: 'land', air, trick: t, sketch, impact });
  }

  // sinking through the foam: heavy drag, the bike keeps whatever angle it
  // went in at, and once it has stopped the game lifts it out (event 'foamOut')
  _foam(dt, pit) {
    const v = this.vel;
    const p = this.pos;
    if (this.foamT === 0) {
      this.events.push({ type: 'foam', trick: this.trick, air: this.airTime, speed: v.length() });
      this.foamPit = pit;
      this.whip = 0;
      this.superman = 0;
    }
    this.foamT += dt;
    this.grounded = false;
    const k = Math.exp(-dt * 3.4);
    v.x *= k;
    v.z *= k;
    v.y = v.y * Math.exp(-dt * 5) - 4 * dt;
    p.addScaledVector(v, dt);
    const tr = this.track;
    const floor = tr.heightAt(p.x, p.z) + 0.45;
    if (p.y < floor) {
      p.y = floor;
      v.y = Math.max(0, v.y);
    }
    // the timber walls keep you in
    const f = this.foamPit;
    if (f) p.z = clamp(p.z, f.z0 + 0.6, f.z0 + f.len - 0.6);
    this.pitchRate *= Math.exp(-dt * 5);
    this.yawRate *= Math.exp(-dt * 5);
    this.pitch += this.pitchRate * dt;
    this.yaw += this.yawRate * dt;
    this._applyQuat();
    if (this.foamT > 1.1 && v.length() < 1.2 && !this.foamDone) {
      this.foamDone = true;
      this.events.push({ type: 'foamOut', exitZ: f ? f.exitZ : p.z + 6 });
    }
  }

  _wall(sp) {
    if (sp > 6.5) {
      this.bail('Hit the ramp');
      return;
    }
    this.vel.multiplyScalar(-0.2);
    this.pos.addScaledVector(this.vel, 0.05);
  }

  _collide() {
    const p = this.pos;
    // check both wheels and the middle
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    for (const o of [0.7, 0, -0.7]) {
      const x = p.x + fx * o;
      const z = p.z + fz * o;
      const hit = this.track.hitTest(x, z, 0.32, p.y);
      if (!hit) continue;
      const { c, d } = hit;
      const nx = (x - c.x) / (d || 1);
      const nz = (z - c.z) / (d || 1);
      const into = -(this.vel.x * nx + this.vel.z * nz);
      if (into > 5.5) {
        // bounce the bodies back off the obstacle
        const vn = this.vel.x * nx + this.vel.z * nz;
        this.vel.x -= 1.35 * vn * nx;
        this.vel.z -= 1.35 * vn * nz;
        this.vel.multiplyScalar(0.7);
        this.bail(c.h > 3 ? 'Hit a tree' : 'Hit a rock');
        return;
      }
      const push = c.r + 0.32 - d;
      p.x += nx * push;
      p.z += nz * push;
      if (into > 0) {
        this.vel.x += nx * into * 1.2;
        this.vel.z += nz * into * 1.2;
      }
    }
    // keep riders inside the valley
    if (Math.abs(this.track.trailDist(p.x, p.z)) > 300 || p.z < -150 || p.z > this.track.length + 250) this.bail('Out of bounds');
  }

  bail(reason) {
    if (this.bailed) return;
    this.bailed = true;
    this.grounded = false;
    this.events.push({ type: 'bail', reason, vel: this.vel.clone(), pos: this.pos.clone(), quat: this.quat.clone() });
  }

  // stats for the rider animation & network
  anim() {
    return {
      steer: this.steer,
      compF: this.compF,
      compR: this.compR,
      throttle: this.throttle,
      brake: this.brake,
      preload: this.preload,
      superman: this.superman,
      airborne: !this.grounded,
      pitchRate: this.pitchRate,
      speed: this.speed,
      whip: this.whip,
      wheelie: this.wheelie,
    };
  }
}
