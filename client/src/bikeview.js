// Visual bike + rider for one player: kit colours, number plates, suspension,
// steering, wheel spin and a two-bone IK rider. Also runs the bail tumble.
import * as THREE from 'three';
import { clamp } from './noise.js';
import { kitMaterial } from './assets.js';
import { bikeById } from './bikes.js';

export const KITS = [
  { name: 'Signal', a: '#E5531A', b: '#1E2023' },
  { name: 'Fjord', a: '#1F6F8B', b: '#F2EFE7' },
  { name: 'Moss', a: '#3B7A4A', b: '#F2EFE7' },
  { name: 'Mustard', a: '#D9A91E', b: '#1E2023' },
  { name: 'Brick', a: '#A8322C', b: '#F2EFE7' },
  { name: 'Sand', a: '#BFA67A', b: '#1E2023' },
  { name: 'Chalk', a: '#E9E4D8', b: '#C2362B' },
  { name: 'Coal', a: '#2B2D31', b: '#E5531A' },
];

const STEER_AXIS = new THREE.Vector3(0, Math.cos((27 * Math.PI) / 180), -Math.sin((27 * Math.PI) / 180));
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const _we = new THREE.Euler(0, 0, 0, 'YXZ');
const _wv = new THREE.Vector3();
const _wq = new THREE.Quaternion();
// a whip pivots the bike about the bars; the rider only follows a little
const WHIP_PIVOT = new THREE.Vector3(0, 0.95, 0.3);
const RIDER_PIVOT = new THREE.Vector3(0, 1.1, -0.15);
// points kept out of the dirt while a crashed bike tumbles
const _tp = new THREE.Vector3();

function numberTexture(num, { bg = '#F2EFE7', fg = '#16171A', w = 256, h = 256, transparent = false, stroke = null } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  if (!transparent) {
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
  }
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `800 ${Math.round(h * 0.62)}px "Archivo Variable", "Archivo", sans-serif`;
  c.fontStretch = 'condensed';
  if (stroke) {
    c.lineWidth = h * 0.05;
    c.strokeStyle = stroke;
    c.strokeText(String(num), w / 2, h * 0.54);
  }
  c.fillStyle = fg;
  c.fillText(String(num), w / 2, h * 0.54);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.flipY = false; // glTF UV convention
  return t;
}

// two-bone IK: returns the middle joint position
const _d = new THREE.Vector3();
const _pp = new THREE.Vector3();
function solve2(a, t, l1, l2, pole, out) {
  _d.subVectors(t, a);
  let dist = _d.length();
  const max = l1 + l2 - 1e-3;
  dist = clamp(dist, Math.abs(l1 - l2) + 1e-3, max);
  _d.normalize();
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _pp.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  out.copy(a).addScaledVector(_d, x).addScaledVector(_pp, h);
  return dist >= max - 1e-3;
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
// orient a segment whose geometry hangs along local -Y from `from` toward `to`
function aim(obj, from, to, pole) {
  _y.subVectors(from, to).normalize();
  _z.copy(pole).addScaledVector(_y, -pole.dot(_y)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  obj.position.copy(from);
  obj.quaternion.setFromRotationMatrix(_m);
}

export class BikeView {
  constructor(assets, { kit = 0, number = 27, bike = 'ridge' } = {}) {
    // fall back to a loaded bike while the wanted one downloads
    const spec = bikeById(assets.bikes[bike] ? bike : Object.keys(assets.bikes)[0]);
    this.spec = spec;
    this.bikeId = spec.id;
    this.root = new THREE.Group(); // world transform = physics pose
    this.body = new THREE.Group(); // suspension offset inside root
    this.root.add(this.body);
    this.bike = assets.bikes[spec.id].clone(true);
    this.body.add(this.bike);
    this.rider = new THREE.Group();
    this.body.add(this.rider);

    const get = (n) => this.bike.getObjectByName(n);
    this.steerNode = get('Steer');
    this.forkLower = get('ForkLower');
    this.frontWheel = get('FrontWheel');
    this.swingarm = get('Swingarm');
    this.rearWheel = get('RearWheel');
    this.gripL = get('GripL');
    this.gripR = get('GripR');
    this.forkRest = this.forkLower.position.clone();
    this.bike.updateMatrixWorld(true);
    const local = (o) => this.bike.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
    this.pegL = local(get('PegL'));
    this.pegR = local(get('PegR'));
    // the rider sits relative to the seat; the reference bike's seat is at y 0.99, z -0.2
    this.seat = local(get('SeatPt'));
    this.armLen = Math.abs(this.rearWheel.position.z); // horizontal reach: travel / reach = angle

    // rider: flatten the jointed parts into the rider group
    const src = assets.rider.clone(true);
    this.parts = {};
    this.rest = {};
    for (const name of ['Pelvis', 'Torso', 'Head', 'UpperArmL', 'UpperArmR', 'ForearmL', 'ForearmR', 'ThighL', 'ThighR', 'ShinL', 'ShinR', 'FootL', 'FootR']) {
      const o = src.getObjectByName(name);
      this.rest[name] = o.position.clone();
      o.removeFromParent();
      this.rider.add(o);
      this.parts[name] = o;
    }
    const R = this.rest;
    this.len = {
      upper: R.UpperArmL.distanceTo(R.ForearmL),
      fore: 0.3,
      thigh: R.ThighL.distanceTo(R.ShinL),
      shin: R.ShinL.distanceTo(R.FootL),
    };
    this.off = {
      shoulderL: R.UpperArmL.clone().sub(R.Torso),
      shoulderR: R.UpperArmR.clone().sub(R.Torso),
      neck: R.Head.clone().sub(R.Torso),
      hipL: R.ThighL.clone().sub(R.Pelvis),
      hipR: R.ThighR.clone().sub(R.Pelvis),
      waist: R.Torso.clone().sub(R.Pelvis),
    };

    this.setKit(kit, number);
    this.spinF = 0;
    this.spinR = 0;
    this.pose = { fore: 0, crouch: 0, side: 0, lean: 0.55 };
    this.tumble = null;
    this._tmp = {
      pelvis: new THREE.Vector3(),
      torso: new THREE.Vector3(),
      torsoQ: new THREE.Quaternion(),
      pelvisQ: new THREE.Quaternion(),
      v: new THREE.Vector3(),
      w: new THREE.Vector3(),
      mid: new THREE.Vector3(),
      grip: new THREE.Vector3(),
      ank: new THREE.Vector3(),
      q: new THREE.Quaternion(),
      q2: new THREE.Quaternion(),
    };
  }

  setKit(kit, number) {
    const k = KITS[kit % KITS.length];
    this.kit = kit;
    this.number = number;
    const recolor = (obj) =>
      obj.traverse((o) => {
        if (!o.isMesh) return;
        if (o.userData.merged) {
          // batched parts: kit colours are shader inputs, one material per bike
          if (!o.userData.ownMat) {
            o.material = kitMaterial(o.material.side);
            o.userData.ownMat = true;
          }
          o.material.userData.kit.kitA.value.set(k.a);
          o.material.userData.kit.kitB.value.set(k.b);
          return;
        }
        const n = o.material.name;
        const map = {
          PlasticAccent: k.a,
          Jersey: k.a,
          Helmet: k.a,
          PantsAccent: k.a,
          Strap: k.a,
          JerseyAccent: k.b,
          HelmetAccent: k.b,
        };
        if (map[n]) {
          o.material = o.material.clone();
          o.material.name = n;
          o.material.color.set(map[n]);
        } else if (n === 'Plate') {
          o.material = o.material.clone();
          o.material.name = n;
          o.material.color.set('#ffffff');
          o.material.map = numberTexture(number, { bg: '#F2EFE7', fg: '#16171A' });
          // decal on the side panel: always win the depth test against it
          o.material.polygonOffset = true;
          o.material.polygonOffsetFactor = -2;
          o.material.polygonOffsetUnits = -2;
        } else if (n === 'JerseyNumber') {
          o.material = o.material.clone();
          o.material.name = n;
          o.material.color.set('#ffffff');
          o.material.transparent = true;
          o.material.map = numberTexture(number, { transparent: true, fg: k.b, w: 256, h: 256 });
          o.material.polygonOffset = true;
          o.material.polygonOffsetFactor = -2;
        }
      });
    recolor(this.bike);
    recolor(this.rider);
  }

  // a: {steer, compF, compR, throttle, brake, preload, superman, airborne, pitchRate, speed}
  update(dt, a) {
    if (this.tumble) return this._updateTumble(dt);
    const T = this._tmp;
    // wheels + suspension
    const r = a.speed * dt;
    this.spinF += r / this.spec.wheels[0];
    this.spinR += r / this.spec.wheels[1];
    this.frontWheel.rotation.x = this.spinF;
    this.rearWheel.rotation.x = this.spinR;
    this.steerNode.quaternion.setFromAxisAngle(STEER_AXIS, -a.steer * 1.4);
    // suspension travel comes from the physics' sprung chassis: the wheels
    // track the dirt, negative values hang the wheel out (air, dips)
    const cf = (clamp(a.compF, -0.7, 1) * 0.15) / 0.89; // along the raked fork
    const cr = clamp(a.compR, -0.7, 1) * 0.15;
    this.forkLower.position.copy(this.forkRest).addScaledVector(STEER_AXIS, cf);
    this.swingarm.rotation.x = cr / this.armLen;
    this.body.position.y = 0;
    // whip: the bike lays over and its back end swings out, pivoting about
    // the bars; the rider's hips and shoulders only follow a little
    const w = clamp(a.whip || 0, -1, 1);
    this._pivot(this.bike, WHIP_PIVOT, -w * 0.55, w * 1.05);
    this._pivot(this.rider, RIDER_PIVOT, -w * 0.12, w * 0.22);

    // rider body targets (bike-local space)
    const P = this.pose;
    const k = Math.min(1, dt * 7);
    const foreT = (a.airborne ? clamp(-a.pitchRate * 0.025, -0.12, 0.1) : a.throttle * 0.06 - a.brake * 0.13) - (a.wheelie || 0) * 0.22;
    P.fore += (foreT - P.fore) * k;
    const crouchT = Math.max(a.preload * 0.22, Math.max(0, a.compF + a.compR) * 0.12) + (a.airborne ? 0.04 : 0);
    P.crouch += (crouchT - P.crouch) * Math.min(1, dt * 12);
    P.side += (-a.steer * 0.12 - P.side) * k;
    const sup = clamp(a.superman || 0, 0, 1);

    const pel = T.pelvis.set(P.side, this.seat.y + 0.14 - P.crouch + sup * 0.18, this.seat.z + 0.09 + P.fore - sup * 0.22);
    const lean = 0.5 + a.throttle * 0.12 + P.crouch * 0.8 + sup * 0.75;
    T.pelvisQ.setFromAxisAngle(X, lean * 0.55);
    T.torsoQ.setFromAxisAngle(X, lean);
    T.q.setFromAxisAngle(Z, P.side * 1.2);
    T.torsoQ.premultiply(T.q);
    this.parts.Pelvis.position.copy(pel);
    this.parts.Pelvis.quaternion.copy(T.pelvisQ);
    const torsoPos = T.torso.copy(this.off.waist).applyQuaternion(T.pelvisQ).add(pel);
    this.parts.Torso.position.copy(torsoPos);
    this.parts.Torso.quaternion.copy(T.torsoQ);
    // head looks down the trail
    const neck = T.w.copy(this.off.neck).applyQuaternion(T.torsoQ).add(torsoPos);
    this.parts.Head.position.copy(neck);
    this.parts.Head.quaternion.setFromAxisAngle(X, lean * 0.25);

    // arms -> grips (the rider group can be rotated off the bike by a whip,
    // so targets are taken into the rider's space)
    this.body.updateMatrixWorld(true);
    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1;
      const sh = T.w.copy(side === 'L' ? this.off.shoulderL : this.off.shoulderR).applyQuaternion(T.torsoQ).add(torsoPos);
      const g = (side === 'L' ? this.gripL : this.gripR).getWorldPosition(T.grip);
      this.rider.worldToLocal(g);
      const pole = T.v.set(s * 1.0, -0.35, -0.5);
      solve2(sh, g, this.len.upper, this.len.fore, pole, T.mid);
      aim(this.parts['UpperArm' + side], sh, T.mid, T.q2.identity() && T.v.set(0, 0, 1));
      aim(this.parts['Forearm' + side], T.mid, g, T.v.set(0, 0.4, 1));
      // legs -> pegs (or flung back for the superman)
      const hip = T.w.copy(side === 'L' ? this.off.hipL : this.off.hipR).applyQuaternion(T.pelvisQ).add(pel);
      const peg = side === 'L' ? this.pegL : this.pegR;
      const ank = T.ank.set(peg.x, peg.y + 0.085, peg.z - 0.1);
      if (w) {
        this.bike.localToWorld(ank);
        this.rider.worldToLocal(ank);
      }
      if (sup > 0) ank.lerp(T.v.set(s * 0.24, 1.05 + sup * 0.1, -1.0), sup);
      const kneePole = T.v.set(s * 0.3, 0.1, 1);
      solve2(hip, ank, this.len.thigh, this.len.shin, kneePole, T.mid);
      // actual ankle (target may be out of reach)
      const shinDir = T.grip.subVectors(ank, T.mid).normalize();
      const realAnk = T.ank.copy(T.mid).addScaledVector(shinDir, this.len.shin);
      aim(this.parts['Thigh' + side], hip, T.mid, T.v.set(0, 0, 1));
      aim(this.parts['Shin' + side], T.mid, realAnk, T.v.set(0, 0, 1));
      const foot = this.parts['Foot' + side];
      foot.position.copy(realAnk);
      foot.quaternion.setFromAxisAngle(X, sup * -1.0);
    }
  }

  // rotate obj (yaw, then roll) about a point given in its parent's space
  _pivot(obj, pivot, yaw, roll) {
    if (!yaw && !roll && !obj.userData.pivoted) return;
    obj.userData.pivoted = !!(yaw || roll);
    _we.set(0, yaw, roll);
    obj.quaternion.setFromEuler(_we);
    obj.position.copy(pivot).sub(_wv.copy(pivot).applyQuaternion(obj.quaternion));
  }

  // ---------------------------------------------------------------- bails
  // move the rider's parts into a free-floating world-space group
  detachRider(scene) {
    if (this.detached) return this.detached;
    this._pivot(this.bike, WHIP_PIVOT, 0, 0);
    this.root.updateMatrixWorld(true);
    const g = new THREE.Group();
    g.position.setFromMatrixPosition(this.rider.matrixWorld);
    g.quaternion.setFromRotationMatrix(this.rider.matrixWorld);
    scene.add(g);
    g.add(...Object.values(this.parts));
    this.detached = g;
    return g;
  }

  attachRider() {
    if (!this.detached) return;
    this.rider.add(...Object.values(this.parts));
    this.detached.removeFromParent();
    this.detached = null;
    for (const [n, p] of Object.entries(this.rest)) {
      this.parts[n].position.copy(p);
      this.parts[n].rotation.set(0, 0, 0);
    }
  }

  // remote bails: rider transform comes from the network, limbs flail locally
  remoteTumble(r, scene, dt) {
    const g = this.detachRider(scene);
    g.position.set(r[0], r[1], r[2]);
    g.quaternion.set(r[3], r[4], r[5], r[6]);
    this._flail = (this._flail || 0) + dt;
    const tt = this._flail * 9;
    for (const [name, ph] of [['UpperArmL', 0], ['UpperArmR', 2], ['ThighL', 1], ['ThighR', 3]]) {
      this.parts[name].rotation.x += Math.sin(tt + ph) * 2 * dt;
    }
  }

  startTumble(vel, scene) {
    // detach the rider into world space and throw both bodies
    const riderWorld = this.detachRider(scene);
    const rnd = () => Math.random() * 2 - 1;
    const v = vel.clone();
    this.tumble = {
      t: 0,
      scene,
      rider: {
        obj: riderWorld,
        v: v.clone().multiplyScalar(0.85).add(new THREE.Vector3(0, 3.5, 0)),
        w: new THREE.Vector3(rnd() * 6 + 4, rnd() * 4, rnd() * 6),
      },
      bike: {
        obj: this.root,
        v: v.clone().multiplyScalar(0.7).add(new THREE.Vector3(0, 2, 0)),
        w: new THREE.Vector3(rnd() * 5, rnd() * 6, rnd() * 7),
      },
      flail: Math.random() * 10,
    };
  }

  _updateTumble(dt) {
    const T = this.tumble;
    T.t += dt;
    for (const b of [T.rider, T.bike]) {
      b.v.y -= 10.5 * dt;
      b.obj.position.addScaledVector(b.v, dt);
      // every limb (or both wheels, bars and seat) stays above the dirt
      const pen = this._tumblePen(b === T.rider);
      if (pen > 0) {
        b.obj.position.y += pen;
        if (b.v.y < 0) b.v.y *= -0.32;
        b.v.x *= 0.9;
        b.v.z *= 0.9;
        b.w.multiplyScalar(0.88);
      }
      const ang = b.w.length();
      if (ang > 1e-4) {
        const q = new THREE.Quaternion().setFromAxisAngle(b.w.clone().normalize(), ang * dt);
        b.obj.quaternion.premultiply(q);
      }
    }
    // limbs flail while airborne, then go limp
    const f = Math.max(0, 1 - T.t / 1.6);
    const tt = T.t * 9 + T.flail;
    for (const [name, ph] of [['UpperArmL', 0], ['UpperArmR', 2], ['ThighL', 1], ['ThighR', 3], ['ForearmL', 4], ['ForearmR', 5], ['ShinL', 1.5], ['ShinR', 4.5]]) {
      const o = this.parts[name];
      o.rotation.x += Math.sin(tt + ph) * 3 * f * dt;
      o.rotation.z += Math.cos(tt * 0.7 + ph) * 2 * f * dt;
    }
  }

  // how far the lowest point of a tumbling body is into the ground
  _tumblePen(rider) {
    const ground = this.ground || (() => 0);
    let pen = -Infinity;
    const test = (obj, x, y, z, r) => {
      _tp.set(x, y, z);
      obj.localToWorld(_tp);
      pen = Math.max(pen, ground(_tp.x, _tp.z) + r - _tp.y);
    };
    if (rider) {
      this.detached.updateMatrixWorld(true);
      for (const [n, o] of Object.entries(this.parts)) {
        test(o, 0, 0, 0, n === 'Head' ? 0.14 : 0.08);
        if (n === 'Head') test(o, 0, 0.24, 0, 0.12);
      }
    } else {
      this.root.updateMatrixWorld(true);
      const rf = this.spec.wheels[0];
      const rr = this.spec.wheels[1];
      for (const [o, r] of [[this.frontWheel, rf], [this.rearWheel, rr]]) {
        // test a ring of points round the tyre
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          test(o, 0, Math.cos(a) * r, Math.sin(a) * r, 0.02);
        }
      }
      test(this.gripL, 0, 0, 0, 0.05);
      test(this.gripR, 0, 0, 0, 0.05);
      test(this.bike, 0, this.seat.y, this.seat.z, 0.06);
    }
    return pen;
  }

  endTumble() {
    this.attachRider();
    this.tumble = null;
  }

  // the tumbling rider's world transform (for the network)
  tumbleRider() {
    return this.tumble?.rider.obj;
  }

  dispose() {
    this.endTumble();
    this.attachRider();
    this.root.removeFromParent();
  }
}
