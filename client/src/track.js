// Deterministic downhill course generated from a 32-bit seed.
// World axes: +Z is downhill along the course, +Y up. The trail centreline is
// x = trailX(z); every height query is analytic so physics and rendering agree.
import { Simplex, mulberry32, clamp, smoothstep } from './noise.js';
import { mapOf } from './maps.js';

const TAU = Math.PI * 2;

export const KICKER = { L: 4.5, W: 2.6, H: 1.4 }; // must match blender/env.py


const BASE_LEN = { table: 30, double: 34, rollers: 36, drop: 36, kicker: 20 };
// C2-smooth 0..1 step, so bends ease in without a kink in the banking
const smoother = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

export class Track {
  constructor(seed) {
    this.seed = seed >>> 0;
    const rnd = (this.rnd = mulberry32(this.seed ^ 0x5bd1e995));
    this.n = new Simplex(this.seed);
    this.n2 = new Simplex(this.seed ^ 0x9e3779b9);
    const map = (this.map = mapOf(this.seed));
    const T = map.track;
    this.name = Track.nameFor(this.seed);
    rnd();
    rnd();
    this.number = String(this.seed % 10000).padStart(4, '0');
    this.length = Math.round(T.length[0] + rnd() * (T.length[1] - T.length[0]));
    this.grade = T.grade[0] + rnd() * (T.grade[1] - T.grade[0]);

    const L = (this.layout = map.layout || null);
    // the bike park's line is a straight fall line with hand-placed bends
    this.bends = L ? L.bends : null;
    const tw = T.twist;
    this.cx = [
      { a: (38 + rnd() * 22) * Math.min(tw, 1.1), f: TAU / (560 + rnd() * 260), p: rnd() * TAU },
      { a: (11 + rnd() * 9) * tw, f: TAU / (200 + rnd() * 90), p: rnd() * TAU },
      { a: (2.5 + rnd() * 3) * tw, f: TAU / (85 + rnd() * 40), p: rnd() * TAU },
    ];
    this.cy = [
      { a: 9 + rnd() * 6, f: TAU / (480 + rnd() * 240), p: rnd() * TAU },
      { a: 2.5 + rnd() * 2.5, f: TAU / (150 + rnd() * 70), p: rnd() * TAU },
    ];

    this.startZ = 0;
    this.checkpoints = L ? L.checkpoints : [0.26, 0.51, 0.76].map((f) => Math.round(this.length * f));
    if (L) this.cy = [{ a: 2.2, f: TAU / 420, p: 0.6 }];
    this.finishZ = this.length;
    this.gates = [
      { z: 6, kind: 'start' },
      ...this.checkpoints.map((z, i) => ({ z, kind: 'cp', index: i + 1 })),
      { z: this.finishZ, kind: 'finish' },
    ];

    this._buildFeatures();
    this._buildProps();
  }

  // name and map without building the whole course (menus, votes)
  static nameFor(seed) {
    const rnd = mulberry32((seed >>> 0) ^ 0x5bd1e995);
    const { adj, noun } = mapOf(seed).names;
    return `${adj[Math.floor(rnd() * adj.length)]} ${noun[Math.floor(rnd() * noun.length)]}`;
  }

  // ------------------------------------------------------------ centreline
  trailX(z) {
    if (this.bends) {
      let x = 0;
      for (const b of this.bends) x += b.dx * smoother(b.z0, b.z1, z);
      return x;
    }
    let x = 0;
    for (const c of this.cx) x += c.a * Math.sin(c.f * z + c.p);
    // ease the line straight around the start so the start hut sits square
    return x * smoothstep(-40, 60, z);
  }

  trailDX(z) {
    const e = 0.5;
    return (this.trailX(z + e) - this.trailX(z - e)) / (2 * e);
  }

  trailDDX(z) {
    const e = 2;
    return (this.trailX(z + e) - 2 * this.trailX(z) + this.trailX(z - e)) / (e * e);
  }

  baseY(z) {
    let y = -this.grade * z;
    for (const c of this.cy) y += c.a * Math.sin(c.f * z + c.p);
    return y;
  }

  halfWidth(z) {
    if (this.layout) return this.map.track.width + 0.3 * this.n.noise(z * 0.012, 3.7);
    return this.map.track.width + 0.8 * this.n.noise(z * 0.012, 3.7);
  }

  // wall-ride bends: 0..1 strength and which side (+1 = +v) the wall is on
  wallAt(z) {
    if (!this.bends) return null;
    for (const b of this.bends) {
      if (!b.wall || z < b.z0 - 2 || z > b.z1 + 2) continue;
      const dx = this.trailDX(z);
      const k = this.trailDDX(z) / Math.pow(1 + dx * dx, 1.5);
      const e = clamp(Math.abs(k) * 70, 0, 1);
      if (e < 0.01) return null;
      return { e: e * e * (3 - 2 * e), side: k < 0 ? 1 : -1 };
    }
    return null;
  }

  // the wall's height above the plain trail at lateral offset v: a concave
  // berm that steepens towards the top lip, like a quarter pipe
  wallH(z, v, w = this.wallAt(z)) {
    if (!w) return 0;
    const hw = this.halfWidth(z);
    const u = Math.min(v * w.side, hw + 1.6);
    const a = 0.12 * w.e;
    const t = Math.max(0, u + 2);
    return a * (t * t - 4);
  }

  // inside the foam pit's footprint (null elsewhere)
  foamAt(x, z) {
    for (const f of this.pits) {
      const s = z - f.z0;
      if (s < 0 || s > f.len) continue;
      if (Math.abs(this.trailDist(x, z)) > this.halfWidth(z) + 1) continue;
      return f;
    }
    return null;
  }

  bendRadius(z) {
    const dx = this.trailDX(z);
    return Math.pow(1 + dx * dx, 1.5) / Math.max(1e-6, Math.abs(this.trailDDX(z)));
  }

  bank(z) {
    if (this.layout && this.wallAt(z)) return 0;
    const dx = this.trailDX(z);
    const k = this.trailDDX(z) / Math.pow(1 + dx * dx, 1.5);
    return clamp(-k * 60, -0.3, 0.3);
  }

  // ------------------------------------------------------------ features
  _buildFeatures() {
    if (this.layout) return this._placeFeatures();
    const rnd = this.rnd;
    const f = [];
    const nearGate = (a, b) => this.gates.some((g) => g.z > a - 25 && g.z < b + 25);
    let z = 95;
    const types = Object.entries(this.map.track.feats);
    const [gap0, gap1] = this.map.track.gap;
    const tot = types.reduce((s, t) => s + t[1], 0);
    const LEN = BASE_LEN;
    while (z < this.length - 90) {
      let r = rnd() * tot;
      let type = types[0][0];
      for (const [t, w] of types) {
        if ((r -= w) <= 0) {
          type = t;
          break;
        }
      }
      // wooden kickers want a straight run-in
      // tightest bend radius over the run-in and landing
      const radius = Math.min(...[-12, -6, 0, 6, 12, 18, 24].map((d) => this.bendRadius(z + d)));
      if (type === 'kicker' && radius < 70) type = 'double';
      // jumps on a tight bend throw you into the trees: make them rollers
      if (type !== 'rollers' && radius < 40) type = 'rollers';
      const len = LEN[type];
      if (nearGate(z, z + len)) {
        z += 30;
        continue;
      }
      f.push({ type, z0: z, len, h: type === 'table' ? 1.8 + rnd() * 0.7 : type === 'drop' ? 2.2 + rnd() * 0.8 : 1.6 + rnd() * 0.5 });
      z += len + gap0 + rnd() * (gap1 - gap0);
    }
    this.features = f;
    this.pits = [];
    this._buildRamps();
  }

  // the bike park: every feature placed by hand (maps.js)
  _placeFeatures() {
    this.features = this.layout.features.map((d) => {
      const k = d.k || 1;
      const len = d.type === 'foam' ? d.len : (BASE_LEN[d.type] || 20) * k;
      return { ...d, k, len, h: d.h ?? 1.6 };
    });
    this.pits = this.features
      .filter((f) => f.type === 'foam')
      .map((f) => ({ z0: f.z0, len: f.len, depth: f.depth, exitZ: f.z0 + f.len + 4 }));
    this._buildRamps();
  }

  _buildRamps() {
    const f = this.features;
    // wooden kickers get a ramp object; heightfield stays flat under them
    this.ramps = f
      .filter((x) => x.type === 'kicker')
      .map((x) => {
        const z0 = x.z0;
        const px = this.trailX(z0);
        const dx = this.trailDX(z0);
        const inv = 1 / Math.hypot(dx, 1);
        const fx = dx * inv;
        const fz = inv;
        const y0 = this.trailHeight(px, z0);
        const y1 = this.trailHeight(px + fx * KICKER.L, z0 + fz * KICKER.L);
        return { x: px, y: y0 - 0.04, z: z0, fx, fz, slope: (y1 - y0) / KICKER.L, yaw: Math.atan2(fx, fz) };
      });
  }

  featureH(z) {
    let h = 0;
    for (const f of this.features) {
      if (z < f.z0 || z > f.z0 + f.len) continue;
      // k stretches a feature lengthwise: same shape, longer gap
      const s = (z - f.z0) / (f.k || 1);
      switch (f.type) {
        case 'table':
          if (s < 8) h += f.h * (s / 8) ** 2;
          else if (s < 17) h += f.h;
          else h += f.h * (0.5 + 0.5 * Math.cos((Math.PI * (s - 17)) / 13));
          break;
        case 'double':
          if (s < 7) h += f.h * (s / 7) ** 2;
          else if (s < 16) h += -0.3 * Math.sin((Math.PI * (s - 7)) / 9);
          else if (s < 19.5) h += f.h * smoothstep(16, 19.5, s);
          else h += f.h * (0.5 + 0.5 * Math.cos((Math.PI * (s - 19.5)) / 14.5));
          break;
        case 'rollers':
          h += 0.75 * (0.5 - 0.5 * Math.cos((TAU * s) / 9)) * smoothstep(0, 4, s) * smoothstep(36, 32, s);
          break;
        case 'drop':
          if (s < 32) h += f.h * smoothstep(0, 32, s);
          else h += f.h * (1 - smoothstep(32, 34.5, s));
          break;
      }
    }
    return h;
  }

  // true just before and over a built jump's lip: those should launch the
  // bike, whereas everywhere else the suspension absorbs small kicks
  isLip(z) {
    for (const f of this.features) {
      const lip = f.type === 'table' ? 8 : f.type === 'double' ? 7 : f.type === 'drop' ? 32 : -1;
      if (lip < 0) continue;
      const s = z - f.z0 - lip * (f.k || 1);
      if (s > -3 && s < 2) return true;
    }
    return false;
  }

  // height of the groomed trail surface (no blend), used for ramps
  trailHeight(x, z) {
    const dx = this.trailDX(z);
    const v = (x - this.trailX(z)) / Math.hypot(1, dx);
    return this.baseY(z) + this.featureH(z) + this.bank(z) * v - 0.12 + this.n.noise(z * 0.07, 7.3) * 0.22;
  }

  // ------------------------------------------------------------ height field
  heightAt(x, z) {
    const tx = this.trailX(z);
    const dx = this.trailDX(z);
    const u = x - tx;
    const v = u / Math.hypot(1, dx);
    const au = Math.abs(u);
    const base = this.baseY(z);
    const n = this.n;
    const n2 = this.n2;

    let terrain = base;
    terrain += (0.0024 * au * au) / (1 + au / 240);
    terrain += n.fbm(x * 0.0035, z * 0.0035, 4) * 30 * smoothstep(18, 170, au);
    terrain += n2.ridge(x * 0.0019 + 11, z * 0.0019, 3) * 80 * smoothstep(140, 420, au);
    terrain += n.fbm(x * 0.013 + 31, z * 0.013, 3) * 3.2 * smoothstep(5, 35, au);
    terrain += n2.noise(x * 0.16, z * 0.16) * 0.16 + n.noise(x * 0.05 + 5, z * 0.05) * 0.55;

    let hw = this.halfWidth(z);
    const av = Math.abs(v);
    // a wall ride's lip stands out past the trail edge on its side
    const wall = this.layout ? this.wallAt(z) : null;
    if (wall && v * wall.side > 0) hw += 1.8 * wall.e;
    if (av > hw + 6) return terrain;
    // groomed trail: features, berms, ruts
    let trail = base + this.featureH(z) + this.bank(z) * v - 0.12 + n.noise(z * 0.07, 7.3) * 0.22;
    if (wall) trail += this.wallH(z, v, wall);
    trail -= 0.07 * (Math.exp(-(((v - 0.55) / 0.2) ** 2)) + Math.exp(-(((v + 0.55) / 0.2) ** 2)));
    trail += n2.noise(x * 0.35, z * 0.35) * 0.035;
    for (const f of this.pits) {
      const s = z - f.z0;
      if (s < -0.5 || s > f.len + 0.5) continue;
      // boxed pit with near-vertical timber walls
      const m = smoothstep(-0.3, 0.3, s) * smoothstep(f.len + 0.3, f.len - 0.3, s) * (1 - smoothstep(hw + 0.7, hw + 1.1, av));
      trail -= f.depth * m;
    }
    const w = 1 - smoothstep(hw, hw + 6, av);
    return terrain + (trail - terrain) * w;
  }

  rampHeight(x, z) {
    let best = -Infinity;
    for (const r of this.ramps) {
      if (Math.abs(z - r.z) > 8) continue;
      const lx = x - r.x;
      const lz = z - r.z;
      const s = lx * r.fx + lz * r.fz;
      const t = lx * r.fz - lz * r.fx;
      if (s < 0 || s > KICKER.L || Math.abs(t) > KICKER.W / 2) continue;
      const k = s / KICKER.L;
      best = Math.max(best, r.y + s * r.slope + KICKER.H * k * k);
    }
    return best;
  }

  groundAt(x, z) {
    const h = this.heightAt(x, z);
    if (!this.ramps.length) return h;
    const r = this.rampHeight(x, z);
    return r > h ? r : h;
  }

  normalAt(x, z, out) {
    // one-sided differences, keeping the gentler side, so ramp lips and
    // other steps don't produce a near-vertical normal
    const e = 0.3;
    const h0 = this.groundAt(x, z);
    const ax = this.groundAt(x + e, z) - h0;
    const bx = h0 - this.groundAt(x - e, z);
    const az = this.groundAt(x, z + e) - h0;
    const bz = h0 - this.groundAt(x, z - e);
    // a crest or a ramp's corner (steep down on both sides) reads as level
    const pick = (a, b) => (a * b < 0 && Math.abs(a) > e * 1.5 && Math.abs(b) > e * 1.5 ? (a + b) / 2 : Math.abs(a) < Math.abs(b) ? a : b);
    const gx = pick(ax, bx);
    const gz = pick(az, bz);
    const nx = -gx;
    const ny = e;
    const nz = -gz;
    const l = Math.hypot(nx, ny, nz);
    out.set(nx / l, ny / l, nz / l);
    return out;
  }

  // lateral distance from the trail centreline (perpendicular approx.)
  trailDist(x, z) {
    return (x - this.trailX(z)) / Math.hypot(1, this.trailDX(z));
  }

  // 0 = groomed dirt, 1 = grass/forest floor
  surfaceAt(x, z) {
    const v = this.trailDist(x, z);
    let hw = this.halfWidth(z);
    const wall = this.layout ? this.wallAt(z) : null;
    if (wall && v * wall.side > 0) hw += 1.8 * wall.e;
    return smoothstep(hw + 0.3, hw + 2.5, Math.abs(v));
  }

  trailPoint(z) {
    const x = this.trailX(z);
    const dx = this.trailDX(z);
    return { x, z, y: this.groundAt(x, z), yaw: Math.atan2(dx, 1) };
  }

  // ------------------------------------------------------------ props
  _buildProps() {
    const rnd = mulberry32(this.seed ^ 0x1234567);
    const n = this.n;
    const P = this.map.props;
    const treeTot = P.trees.reduce((a, t) => a + t[1], 0);
    const pickTree = (t) => {
      t *= treeTot;
      for (const [type, w] of P.trees) if ((t -= w) <= 0) return type;
      return P.trees[0][0];
    };
    const trees = [];
    const rocks = [];
    const grass = [];
    const ferns = [];
    const logs = [];
    const stakes = [];
    this.colliders = new Map();

    const startClear = (x, z) => z > -30 && z < 22 && Math.abs(x - this.trailX(z)) < 12;
    const gateClear = (x, z) => this.gates.some((g) => Math.abs(z - g.z) < 5 && Math.abs(x - this.trailX(g.z)) < 9);
    const rampClear = (x, z) => this.ramps.some((r) => Math.hypot(x - r.x, z - r.z - 2) < 9);

    const step = 5.2;
    for (let z = -120; z < this.length + 160; z += step) {
      const tx = this.trailX(z);
      for (let u = -270; u <= 270; u += step) {
        const x = tx + u + (rnd() - 0.5) * step * 0.9;
        const zz = z + (rnd() - 0.5) * step * 0.9;
        const v = Math.abs(this.trailDist(x, zz));
        const hw = this.halfWidth(zz);
        // extra run-off on the outside of tight bends
        const bend = this.bank(zz);
        const outside = Math.sign(this.trailDist(x, zz)) === Math.sign(bend) ? Math.abs(bend) / 0.3 : 0;
        // the park is cleared well back from the line so the features show
        const wl = this.layout ? (this.wallAt(zz) ? 12 : 7) : 0;
        if (v < hw + 2.2 + outside * 6 + wl || startClear(x, zz) || gateClear(x, zz) || rampClear(x, zz)) continue;
        const forest = smoothstep(-0.3, 0.35, n.fbm(x * 0.0075 + 40, zz * 0.0075, 3));
        let p = (0.06 + 0.5 * forest) * P.forest;
        if (v < hw + 9) p *= 0.55;
        p *= 1 - 0.55 * smoothstep(150, 270, Math.abs(u));
        const roll = rnd();
        const rockP = 0.035 * P.rocks;
        if (P.tall && v > hw + 14 && rnd() < P.tallRate) {
          // sandstone spires stand clear of the line
          const type = P.tall[Math.floor(rnd() * P.tall.length)];
          const s = 0.7 + rnd() * 0.7;
          const y = this.heightAt(x, zz);
          rocks.push({ type, x, y, z: zz, s, r: rnd() * TAU });
          this._addCollider(x, zz, 1.5 * s, y, 12 * s);
        } else if (roll < p) {
          const type = pickTree(rnd());
          const juniper = type === 'Juniper';
          const s = juniper ? 1.1 + rnd() * 0.7 : 0.75 + rnd() * 0.55;
          const y = this.heightAt(x, zz);
          trees.push({ type, x, y, z: zz, s, r: rnd() * TAU });
          this._addCollider(x, zz, (type.startsWith('Birch') ? 0.16 : juniper ? 0.25 : 0.3) * s + 0.08, y);
        } else if (roll < p + rockP) {
          const type = ['RockA', 'RockB', 'RockC'][Math.floor(rnd() * 3)];
          let s = 0.4 + rnd() * rnd() * 2.6;
          // boulders you can hit stay a body-length clear of the line
          if (s > 0.7 && v < hw + 3 + 0.85 * s) s = 0.4 + (s - 0.4) * 0.25;
          const y = this.heightAt(x, zz);
          rocks.push({ type, x, y, z: zz, s, r: rnd() * TAU });
          if (s > 0.7) this._addCollider(x, zz, 0.85 * s, y, 1.1 * s);
        } else if (P.logs && roll < p + rockP + 0.01 && v > hw + 6) {
          const y = this.heightAt(x, zz);
          if (rnd() < 0.5) {
            logs.push({ type: 'Log', x, y: y - 0.1, z: zz, s: 0.8 + rnd() * 0.4, r: rnd() * TAU });
          } else {
            logs.push({ type: 'Stump', x, y: y - 0.05, z: zz, s: 0.8 + rnd() * 0.5, r: rnd() * TAU });
            this._addCollider(x, zz, 0.4, y, 0.6);
          }
        }
      }
    }
    // grass + ferns, dense along the trail edges, sparse further out
    for (let z = -40; z < this.length + 60; z += 1.1) {
      const tx = this.trailX(z);
      const hw = this.halfWidth(z);
      for (let k = 0; k < 7; k++) {
        if (rnd() > P.grass + (P.bush ? P.bushRate : 0)) continue;
        const side = rnd() < 0.5 ? -1 : 1;
        const off = hw + 0.2 + Math.pow(rnd(), 1.6) * 34;
        const x = tx + side * off * Math.hypot(1, this.trailDX(z));
        const zz = z + (rnd() - 0.5);
        if (startClear(x, zz) && Math.abs(x - tx) < 8) continue;
        if (this.layout) {
          // nothing grows through the wall-ride boards or the foam
          const w = this.wallAt(zz);
          if (w && side === w.side && off < hw + 1.8 * w.e + 1.8) continue;
          if (this.foamAt(x, zz) || this.pits.some((f) => zz > f.z0 - 1.5 && zz < f.z0 + f.len + 1.5 && off < hw + 2.2)) continue;
        }
        const y = this.heightAt(x, zz);
        const item = { x, y, z: zz, s: 0.7 + rnd() * 0.8, r: rnd() * TAU };
        if (P.bush && rnd() < P.bushRate / (P.grass + P.bushRate) && off > hw + 3) ferns.push({ type: P.bush, ...item });
        else grass.push({ type: rnd() < 0.35 ? 'GrassDry' : 'Grass', ...item });
      }
      // occasional trail-side rock
      if (rnd() < 0.05 * P.rocks) {
        const side = rnd() < 0.5 ? -1 : 1;
        const x = tx + side * (hw + 1.0 + rnd() * 3);
        rocks.push({ type: ['RockA', 'RockB', 'RockC'][Math.floor(rnd() * 3)], x, y: this.heightAt(x, z), z, s: 0.25 + rnd() * 0.35, r: rnd() * TAU });
      }
    }
    // course stakes + tape: both sides through corners and around features
    for (let z = 14; z < this.length - 4; z += 11) {
      const corner = Math.abs(this.bank(z)) > 0.08;
      const nearFeature = this.features.some((f) => z > f.z0 - 15 && z < f.z0 + f.len + 10);
      if (!(corner || nearFeature) || this.gates.some((g) => Math.abs(g.z - z) < 8)) continue;
      const hw = this.halfWidth(z);
      for (const side of [-1, 1]) {
        const x = this.trailX(z) + side * (hw + 1.4) * Math.hypot(1, this.trailDX(z));
        stakes.push({ type: 'Stake', x, y: this.heightAt(x, z), z, s: 1, r: rnd() * 0.3, side, run: Math.floor(z / 11) });
      }
    }
    // gate posts
    for (const g of this.gates) {
      const x = this.trailX(g.z);
      const dx = this.trailDX(g.z);
      const inv = 1 / Math.hypot(1, dx);
      for (const s of [-1, 1]) {
        this._addCollider(x + s * 5 * inv, g.z - s * 5 * dx * inv, 0.28, this.heightAt(x, g.z), 4.6);
      }
    }
    Object.assign(this, { trees, rocks, grass, ferns, logs, stakes });
  }

  _addCollider(x, z, r, y, h = 14) {
    const key = `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
    let cell = this.colliders.get(key);
    if (!cell) this.colliders.set(key, (cell = []));
    cell.push({ x, z, r, y, h });
  }

  // nearest collider overlapping a circle; returns {c, d} or null
  hitTest(x, z, rad, y = -Infinity) {
    const cx = Math.floor(x / 10);
    const cz = Math.floor(z / 10);
    let best = null;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const cell = this.colliders.get(`${cx + i},${cz + j}`);
        if (!cell) continue;
        for (const c of cell) {
          if (y > c.y + c.h) continue;
          const d = Math.hypot(x - c.x, z - c.z);
          if (d < c.r + rad && (!best || d - c.r < best.d - best.c.r)) best = { c, d };
        }
      }
    }
    return best;
  }

  // closest collider distance (for near-miss bonuses)
  nearest(x, z) {
    const cx = Math.floor(x / 10);
    const cz = Math.floor(z / 10);
    let best = Infinity;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const cell = this.colliders.get(`${cx + i},${cz + j}`);
        if (!cell) continue;
        for (const c of cell) best = Math.min(best, Math.hypot(x - c.x, z - c.z) - c.r);
      }
    }
    return best;
  }

  // progress 0..1 along the course
  progress(z) {
    return clamp(z / this.length, 0, 1);
  }

  get drop() {
    return this.groundAt(this.trailX(0), 0) - this.groundAt(this.trailX(this.length), this.length);
  }
}
