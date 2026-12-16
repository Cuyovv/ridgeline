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
const EXT = 0.35; // how far (in travels) a wheel may hang below its rest position
const K_Y = 400; // ~3.2 Hz heave
const C_Y = 30;
const K_P = 300; // ~2.8 Hz pitch
const C_P = 27; // m/s^2 of upward kick the suspension can soak up
const TAU = Math.PI * 2;

const _n = new THREE.Vector3();
const _f = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _up = new THREE.Vector3();
const _fw = new THREE.Vector3();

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
    this.yawRateG = 0;
    this._updateGroundPose(1, true);
    // sprung chassis, starting at rest on the wheels
    this.chY = (this.hfS + this.hrS) / 2;
    this.chVy = 0;
    this.chP = this.pitch;
    this.chPv = 0;
    this.chOff = 0;
    this.chPOff = 0;
    this._chassis(0);
    this.prevChY = this.chY;
    this.prevChQuat.copy(this.chQuat);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.interpolate(1);
  }

  // blend the last two fixed steps for this display frame
  interpolate(alpha) {
    this.renderPos.lerpVectors(this.prevPos, this.pos, alpha);
    this.renderPos.y = this.prevChY + (this.chY - this.prevChY) * alpha;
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
    this.prevChY = this.chY;
    this.prevChQuat.copy(this.chQuat);
    if (this.bailed) return;
    this.throttle += ((inp.throttle ? 1 : 0) - this.throttle) * Math.min(1, dt * 8);
    this.brake = inp.brake ? 1 : 0;
    if (this.grounded) this._ground(dt, inp);
    else this._air(dt, inp);
    this.speed = this.vel.length();
    this._collide();
    if (!this.bailed) this._chassis(dt);
  }

  // The drawn bike: a chassis on spring/damper suspension over the two
  // contact patches. Wheels stay on the dirt through fork and swingarm
  // travel; bump stops keep tyres from ever going under. In the air it
  // follows the physics pose exactly (tricks), easing out any offset.
  _chassis(dt) {
    const p = this.pos;
    if (this.grounded) {
      const yT = (this.hfS + this.hrS) / 2 - this.preload * 0.6 * TRAVEL;
      this.chVy += (K_Y * (yT - this.chY) - C_Y * this.chVy) * dt;
      this.chY += this.chVy * dt;
      this.chPv += (K_P * wrap(this.pitchG - this.chP) - C_P * this.chPv) * dt;
      this.chP += this.chPv * dt;
      // ground right under each tyre (a pitched bike's wheels sit closer in)
      const tr = this.track;
      const fx = Math.sin(this.yaw) * Math.cos(this.chP) * this.hwb;
      const fz = Math.cos(this.yaw) * Math.cos(this.chP) * this.hwb;
      const s = Math.sin(this.chP) * this.hwb;
      let cF = (tr.groundAt(p.x + fx, p.z + fz) - (this.chY - s)) / TRAVEL;
      let cR = (tr.groundAt(p.x - fx, p.z - fz) - (this.chY + s)) / TRAVEL;
      const over = Math.max(cF, cR) - 1;
      if (over > 0) {
        // bottomed out: the wheel pushes the whole chassis up
        this.chY += over * TRAVEL;
        if (this.chVy < 0) this.chVy = 0;
        cF -= over;
        cR -= over;
      }
      this.compF = clamp(cF, -EXT, 1);
      this.compR = clamp(cR, -EXT, 1);
    } else {
      const k = Math.exp(-dt * 9);
      this.chOff *= k;
      this.chPOff *= k;
      this.chY = p.y + this.chOff;
      this.chVy = this.vel.y;
      this.chP = this.pitch + this.chPOff;
      this.chPv = this.pitchRate;
      this.compF += (-EXT - this.compF) * Math.min(1, dt * 10);
      this.compR += (-EXT - this.compR) * Math.min(1, dt * 10);
      // still brushing the ground (just off a lip, or about to land): the
      // wheels stay on top of it, and the chassis rides up if they bottom out
      const tr = this.track;
      const fx = Math.sin(this.yaw) * Math.cos(this.chP) * this.hwb;
      const fz = Math.cos(this.yaw) * Math.cos(this.chP) * this.hwb;
      const s = Math.sin(this.chP) * this.hwb;
      const needF = (tr.groundAt(p.x + fx, p.z + fz) - (this.chY - s)) / TRAVEL;
      const needR = (tr.groundAt(p.x - fx, p.z - fz) - (this.chY + s)) / TRAVEL;
      const over = Math.max(needF, needR) - 1;
      if (over > 0) {
        this.chOff += over * TRAVEL;
        this.chY += over * TRAVEL;
      }
      this.compF = Math.min(1, Math.max(this.compF, needF - Math.max(0, over)));
      this.compR = Math.min(1, Math.max(this.compR, needR - Math.max(0, over)));
    }
    _e.set(this.chP, this.yaw, this.roll, 'YXZ');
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

    // steering: bar angle shrinks with speed; yaw rate from bicycle model
    const target = inp.steer * (0.6 / (1 + Math.abs(vf) * 0.11));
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
    // the chassis leaves from wherever the springs had it
    this.chOff = clamp(this.chY - this.pos.y, -0.4, 0.6);
    this.chPOff = clamp(wrap(this.chP - this.pitch), -0.5, 0.5);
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
    // whip / table (Q/E)
    const rollT = inp.whip * 0.95;
    this.roll += (rollT - this.roll) * Math.min(1, dt * 5);
    this.lean *= 1 - Math.min(1, dt * 3);
    this.superman += ((inp.hop ? 1 : 0) - this.superman) * Math.min(1, dt * 6);

    this.pitch += this.pitchRate * dt;
    this.yaw += this.yawRate * dt;
    const t = this.trick;
    t.pitch += this.pitchRate * dt;
    t.yaw += this.yawRate * dt;
    t.maxRoll = Math.max(t.maxRoll, Math.abs(this.roll));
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

    let reason = null;
    if (tilt > 0.95) reason = 'Over-rotated';
    else if (yawErr > 1.25) reason = 'Landed sideways';
    else if (vn < -18.5) reason = 'Flat landing';
    else if (feetOff) reason = 'Feet off on landing';
    if (reason) {
      this.bail(reason);
      return;
    }
    // clean (or sketchy) landing
    const sketch = clamp((tilt - 0.35) / 0.6, 0, 1) * 0.6 + clamp((yawErr - 0.3) / 0.9, 0, 1) * 0.7;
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
    this.events.push({ type: 'land', air, trick: t, sketch, impact });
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
    };
  }
}
