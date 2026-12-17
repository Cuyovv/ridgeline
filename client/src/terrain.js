import * as THREE from 'three';
import { smoothstep, clamp, mulberry32 } from './noise.js';
import { addSheen } from './matte.js';

// lateral column offsets (relative to the trail line): dense near the trail
function columns() {
  const pos = [0];
  let u = 0;
  const bands = [
    [10, 0.6],
    [40, 2.2],
    [140, 6],
    [420, 18],
    [900, 60],
  ];
  for (const [end, step] of bands) {
    while (u + step <= end + 1e-6) {
      u += step;
      pos.push(u);
    }
  }
  return [...pos.slice(1).reverse().map((v) => -v), ...pos];
}

const C = (hex) => new THREE.Color(hex);
// ground palette for a map (see maps.js)
function palette(look) {
  const P = {};
  for (const k of ['grassA', 'grassB', 'grassDry', 'forest', 'dirt', 'dirtDark', 'dirtLight', 'rock', 'rockDark', 'snow']) P[k] = C(look[k]);
  P.edge = look.edge ? C(look.edge) : null;
  P.strata = look.strata ? look.strata.map(C) : null;
  P.snowLine = look.snowLine;
  return P;
}

export function detailTexture() {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rnd = mulberry32(99);
  // tileable value noise at two scales + speckle
  const grid = (n) => {
    const g = [];
    for (let i = 0; i < n * n; i++) g.push(rnd());
    return (x, y) => {
      const xi = Math.floor(x) % n;
      const yi = Math.floor(y) % n;
      const xf = x - Math.floor(x);
      const yf = y - Math.floor(y);
      const s = (t) => t * t * (3 - 2 * t);
      const a = g[yi * n + xi];
      const b = g[yi * n + ((xi + 1) % n)];
      const c = g[((yi + 1) % n) * n + xi];
      const d = g[((yi + 1) % n) * n + ((xi + 1) % n)];
      return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
    };
  };
  const g1 = grid(8);
  const g2 = grid(32);
  const g3 = grid(64);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0.55 * g1((x / size) * 8, (y / size) * 8) + 0.3 * g2((x / size) * 32, (y / size) * 32) + 0.15 * g3((x / size) * 64, (y / size) * 64);
      if (rnd() < 0.035) v -= 0.35 * rnd();
      if (rnd() < 0.02) v += 0.25;
      const c = clamp(0.72 + v * 0.36, 0, 1) * 255;
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = c;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function buildTerrain(track, scene) {
  const cols = columns();
  const nc = cols.length;
  const z0 = -260;
  const z1 = track.length + 320;
  const dz = 1.0;
  const nr = Math.ceil((z1 - z0) / dz) + 1;

  const P = new Float32Array(nr * nc * 3);
  for (let r = 0; r < nr; r++) {
    const z = z0 + r * dz;
    const tx = track.trailX(z);
    for (let c = 0; c < nc; c++) {
      const x = tx + cols[c];
      const i = (r * nc + c) * 3;
      P[i] = x;
      P[i + 1] = track.heightAt(x, z);
      P[i + 2] = z;
    }
  }
  // normals from grid neighbours (continuous across chunks)
  const N = new Float32Array(nr * nc * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const n = new THREE.Vector3();
  const at = (r, c, v) => {
    r = clamp(r, 0, nr - 1);
    c = clamp(c, 0, nc - 1);
    const i = (r * nc + c) * 3;
    return v.set(P[i], P[i + 1], P[i + 2]);
  };
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      at(r, c + 1, a).sub(at(r, c - 1, t1));
      at(r + 1, c, b).sub(at(r - 1, c, t2));
      n.crossVectors(b, a).normalize();
      if (n.y < 0) n.negate();
      const i = (r * nc + c) * 3;
      N[i] = n.x;
      N[i + 1] = n.y;
      N[i + 2] = n.z;
    }
  }
  // vertex colours
  const COL = new Float32Array(nr * nc * 3);
  const col = new THREE.Color();
  const tmp = new THREE.Color();
  const nz = track.n;
  const PAL = palette(track.map.look);
  for (let r = 0; r < nr; r++) {
    const z = z0 + r * dz;
    const hw = track.halfWidth(z);
    const dxl = Math.hypot(1, track.trailDX(z));
    for (let c = 0; c < nc; c++) {
      const i = (r * nc + c) * 3;
      const x = P[i];
      const y = P[i + 1];
      const v = cols[c] / dxl;
      const av = Math.abs(v);
      const slopeY = N[i + 1];
      // meadow / forest floor
      const forest = smoothstep(-0.3, 0.35, nz.fbm(x * 0.0075 + 40, z * 0.0075, 3));
      const m1 = nz.noise(x * 0.03, z * 0.03) * 0.5 + 0.5;
      col.copy(PAL.grassA).lerp(PAL.grassB, m1);
      col.lerp(PAL.grassDry, smoothstep(0.2, 0.8, nz.noise(x * 0.008 + 9, z * 0.008)) * 0.55);
      col.lerp(PAL.forest, forest * 0.7 * smoothstep(hw + 2, hw + 12, av));
      // trail dirt: ruts darker, loose berms lighter
      const dirt = 1 - smoothstep(hw - 0.4, hw + 1.6 + nz.noise(x * 0.4, z * 0.4) * 0.8, av);
      if (dirt > 0) {
        tmp.copy(PAL.dirt);
        const rut = Math.exp(-(((av - 0.55) / 0.28) ** 2));
        tmp.lerp(PAL.dirtDark, rut * 0.65);
        tmp.lerp(PAL.dirtLight, smoothstep(hw * 0.6, hw, av) * 0.5);
        col.lerp(tmp, dirt);
      }
      // churned slush where the snow meets the dirt
      if (PAL.edge) col.lerp(PAL.edge, Math.exp(-(((av - hw - 1.2) / 1.4) ** 2)) * 0.8);
      // rock on steep ground, snow up high on far peaks
      const steep = smoothstep(0.84, 0.66, slopeY);
      if (PAL.strata) {
        // layered sandstone: colour bands follow height, wobbling a little
        const band = (y * 0.55 + nz.noise(x * 0.01, z * 0.01) * 3) % PAL.strata.length;
        const bi = Math.floor((band + PAL.strata.length) % PAL.strata.length);
        tmp.copy(PAL.strata[bi]).lerp(PAL.strata[(bi + 1) % PAL.strata.length], band - Math.floor(band));
      } else tmp.copy(PAL.rock).lerp(PAL.rockDark, nz.noise(x * 0.05, z * 0.05) * 0.5 + 0.5);
      col.lerp(tmp, steep * (1 - dirt * 0.7));
      const height = y - track.baseY(z);
      col.lerp(PAL.snow, smoothstep(PAL.snowLine[0], PAL.snowLine[1], height) * smoothstep(0.55, 0.8, slopeY));
      // subtle per-vertex jitter breaks banding
      const j = 0.94 + 0.12 * (nz.noise(x * 0.9, z * 0.9) * 0.5 + 0.5);
      COL[i] = col.r * j;
      COL[i + 1] = col.g * j;
      COL[i + 2] = col.b * j;
    }
  }

  const tex = detailTexture();
  // matte dirt and grass: Lambert matches PBR at this roughness, for less GPU
  const mat = addSheen(new THREE.MeshLambertMaterial({ vertexColors: true, map: tex }));

  const group = new THREE.Group();
  group.name = 'terrain';
  const chunkRows = 120;
  for (let r0 = 0; r0 < nr - 1; r0 += chunkRows) {
    const r1 = Math.min(nr - 1, r0 + chunkRows);
    const rows = r1 - r0 + 1;
    const pos = new Float32Array(rows * nc * 3);
    const nor = new Float32Array(rows * nc * 3);
    const cl = new Float32Array(rows * nc * 3);
    const uv = new Float32Array(rows * nc * 2);
    pos.set(P.subarray(r0 * nc * 3, (r1 + 1) * nc * 3));
    nor.set(N.subarray(r0 * nc * 3, (r1 + 1) * nc * 3));
    cl.set(COL.subarray(r0 * nc * 3, (r1 + 1) * nc * 3));
    for (let k = 0; k < rows * nc; k++) {
      uv[k * 2] = pos[k * 3] * 0.22;
      uv[k * 2 + 1] = pos[k * 3 + 2] * 0.22;
    }
    // distance LODs share the vertices and skip rows; the first and last
    // rows are always kept so neighbouring chunks meet without cracks
    const lods = [1, 4, 8].map((step) => {
      const rowList = [];
      for (let r = 0; r < rows - 1; r += step) rowList.push(r);
      rowList.push(rows - 1);
      const idx = new Uint32Array((rowList.length - 1) * (nc - 1) * 6);
      let q = 0;
      for (let k = 0; k < rowList.length - 1; k++) {
        const ra = rowList[k];
        const rb = rowList[k + 1];
        for (let c = 0; c < nc - 1; c++) {
          const i0 = ra * nc + c;
          const i1 = i0 + 1;
          const i2 = rb * nc + c;
          const i3 = i2 + 1;
          idx[q++] = i0; idx[q++] = i2; idx[q++] = i1;
          idx[q++] = i1; idx[q++] = i2; idx[q++] = i3;
        }
      }
      return idx;
    });
    // one index buffer holding every LOD; a chunk switches by draw range
    const all = new Uint32Array(lods.reduce((n, l) => n + l.length, 0));
    const ranges = [];
    let off = 0;
    for (const l of lods) {
      all.set(l, off);
      ranges.push([off, l.length]);
      off += l.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(all, 1));
    g.setDrawRange(...ranges[0]);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.userData.ranges = ranges;
    m.userData.lod = 0;
    // the chunk is long and thin: measure distance to its centre line
    m.userData.z0 = pos[2];
    m.userData.z1 = pos[(rows * nc - 1) * 3 + 2];
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  // pick each chunk's LOD from its distance along the course
  group.userData.range = 1;
  group.userData.update = (camPos) => {
    const rs = group.userData.range;
    for (const m of group.children) {
      const u = m.userData;
      const dz = Math.max(0, u.z0 - camPos.z, camPos.z - u.z1);
      const lod = dz < 140 * rs ? 0 : dz < 420 * rs ? 1 : 2;
      if (lod !== u.lod) {
        u.lod = lod;
        m.geometry.setDrawRange(...u.ranges[lod]);
      }
    }
  };
  scene.add(group);
  return group;
}

// Far mountain ring: fog-tinted silhouettes so the horizon is never empty.
export function buildBackdrop(track, scene) {
  const look = track.map.look;
  const cx = track.trailX(track.length / 2);
  const cz = track.length / 2;
  const cy = track.baseY(track.length / 2);
  const segs = 220;
  const rings = 7;
  const R0 = 1500;
  const R1 = 2600;
  const pos = [];
  const colr = [];
  const haze = new THREE.Color(look.haze);
  const deep = new THREE.Color(look.far);
  const snow = new THREE.Color(look.farSnow);
  const n = track.n2;
  const c = new THREE.Color();
  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1);
    const rad = R0 + (R1 - R0) * t;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = cx + Math.cos(a) * rad * 1.0;
      const z = cz + Math.sin(a) * rad * 1.15;
      const ridge = n.ridge(Math.cos(a) * 3 + 50, Math.sin(a) * 3 + r * 0.25, 4);
      let h = -40 + Math.sin(Math.PI * t) * (180 + ridge * 520) + (t > 0.8 ? -200 * (t - 0.8) : 0);
      if (r === 0) h = -60;
      pos.push(x, cy + h, z);
      const snowAmt = smoothstep(look.farSnowLine, look.farSnowLine + 140, h);
      c.copy(deep).lerp(haze, 0.35 + 0.4 * t).lerp(snow, snowAmt * 0.85);
      colr.push(c.r, c.g, c.b);
    }
  }
  const idx = [];
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = r * (segs + 1) + s;
      const i1 = i0 + 1;
      const i2 = i0 + segs + 1;
      const i3 = i2 + 1;
      idx.push(i0, i1, i2, i1, i3, i2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(
    g,
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }),
  );
  m.name = 'backdrop';
  m.renderOrder = -1;
  scene.add(m);
  return m;
}

// Course tape between consecutive stakes on each side.
export function buildTape(track, scene) {
  const verts = [];
  const bySide = { '-1': [], 1: [] };
  for (const s of track.stakes) bySide[s.side].push(s);
  for (const side of [-1, 1]) {
    const list = bySide[side];
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i];
      const b = list[i + 1];
      if (b.run - a.run !== 1) continue;
      const steps = 6;
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps;
        const t1 = (k + 1) / steps;
        const p = (t) => {
          const sag = Math.sin(Math.PI * t) * 0.12;
          return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + 0.95 - sag, a.z + (b.z - a.z) * t];
        };
        const p0 = p(t0);
        const p1 = p(t1);
        const h = 0.05;
        verts.push(...p0, p1[0], p1[1], p1[2], p0[0], p0[1] + h, p0[2]);
        verts.push(p1[0], p1[1], p1[2], p1[0], p1[1] + h, p1[2], p0[0], p0[1] + h, p0[2]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#E5531A', roughness: 0.7, side: THREE.DoubleSide }));
  m.name = 'tape';
  scene.add(m);
  return m;
}
