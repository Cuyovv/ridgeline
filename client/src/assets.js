import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KICKER } from './track.js';

const VCOL = new Set(['Bark', 'BarkDead', 'BirchBark', 'Needles', 'Leaves', 'Rock', 'GrassBlade', 'Wood']);
export const wind = { value: 0 };

export async function loadAssets(onProgress) {
  const loader = new GLTFLoader();
  const files = ['bike', 'rider', 'env'];
  const out = {};
  let done = 0;
  await Promise.all(
    files.map(async (f) => {
      const g = await loader.loadAsync(`/models/${f}.glb`);
      out[f] = g.scene;
      onProgress?.(++done / files.length);
    }),
  );
  out.env.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!VCOL.has(m.name)) m.vertexColors = false;
    if (m.name === 'GrassBlade' || m.name === 'Needles' || m.name === 'Leaves') addWind(m, m.name === 'GrassBlade' ? 0.09 : 0.0016);
  });
  for (const k of ['bike', 'rider']) {
    out[k].traverse((o) => {
      if (o.isMesh) {
        // bolts, decals and small trim don't show up in a 2k shadow map
        o.geometry.computeBoundingSphere();
        o.castShadow = o.geometry.boundingSphere.radius > 0.09;
        o.receiveShadow = true;
      }
    });
  }
  return out;
}

function addWind(mat, amp) {
  const flat = mat.name === 'GrassBlade';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind;
    // ground cover uses up-facing normals; don't flip them on back faces
    if (flat) {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
      );
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
        #else
          vec3 ip = vec3(0.0);
        #endif
        float sway = sin(uWind * 1.9 + ip.x * 0.21 + ip.z * 0.17) + 0.5 * sin(uWind * 3.3 + ip.z * 0.4);
        float hgt = max(position.y, 0.0);
        transformed.x += sway * ${amp.toFixed(3)} * hgt * hgt;
        transformed.z += sway * ${(amp * 0.6).toFixed(3)} * hgt * hgt;`,
      );
  };
  mat.customProgramCacheKey = () => `wind${amp}`;
}

// Flatten a named prop into [{geometry, material}] in the prop's local space.
const protoCache = new Map();
export function proto(env, name) {
  if (protoCache.has(name)) return protoCache.get(name);
  const node = env.getObjectByName(name);
  if (!node) throw new Error(`missing prop ${name}`);
  node.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const parts = [];
  node.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (o.material.name === 'GrassBlade') {
      // tufts light like the ground they stand on
      const n = g.attributes.normal;
      for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    }
    g.computeBoundingSphere();
    parts.push({ geometry: g, material: o.material });
  });
  protoCache.set(name, parts);
  return parts;
}

// Instanced props with distance LODs. The course is split into grid cells;
// each frame the cells in view pick a detail level and their (pre-sorted)
// instance matrices are copied into one InstancedMesh per type/part/LOD.
// That keeps draw calls low and only near, full-detail props cast shadows.
const CELL = 32;
// [lod0 range, lod1 range, ...], last entry is the draw distance
const RANGES = {
  tree: [60, 220, 480, 900],
  rock: [55, 380],
  log: [55, 320],
  grass: [115],
  fern: [115],
  stake: [300],
};
const KIND = (t) =>
  t.startsWith('Pine') || t === 'Birch' ? 'tree' : t.startsWith('Rock') ? 'rock' : t === 'Log' || t === 'Stump' ? 'log' : t.startsWith('Grass') ? 'grass' : t === 'Fern' ? 'fern' : 'stake';
const SHADOW_NEAR = 64; // the sun's shadow box is +-70 m around the rider

export function buildProps(track, env, scene) {
  const group = new THREE.Group();
  group.name = 'props';
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const all = [...track.trees, ...track.rocks, ...track.logs, ...track.grass, ...track.ferns, ...track.stakes];

  // cells
  let minX = Infinity;
  let minZ = Infinity;
  for (const it of all) {
    minX = Math.min(minX, it.x);
    minZ = Math.min(minZ, it.z);
  }
  const cellKey = (x, z) => `${Math.floor((x - minX) / CELL)},${Math.floor((z - minZ) / CELL)}`;
  const cellMap = new Map();
  const byType = new Map();
  for (const it of all) {
    const k = cellKey(it.x, it.z);
    let c = cellMap.get(k);
    if (!c) cellMap.set(k, (c = { center: new THREE.Vector3(), radius: 0, items: new Map(), n: 0, lo: Infinity, hi: -Infinity }));
    c.center.x += it.x;
    c.center.z += it.z;
    c.n++;
    c.lo = Math.min(c.lo, it.y);
    c.hi = Math.max(c.hi, it.y + 18 * it.s);
    if (!c.items.has(it.type)) c.items.set(it.type, []);
    c.items.get(it.type).push(it);
    byType.set(it.type, (byType.get(it.type) || 0) + 1);
  }
  const cells = [...cellMap.values()];
  for (const c of cells) {
    c.center.x /= c.n;
    c.center.z /= c.n;
    c.center.y = (c.lo + c.hi) / 2;
    let r = 0;
    for (const list of c.items.values()) for (const it of list) r = Math.max(r, Math.hypot(it.x - c.center.x, it.z - c.center.z) + 3 * it.s);
    c.radius = Math.hypot(r, (c.hi - c.lo) / 2);
  }

  // per type: matrices sorted by cell, plus each cell's [start, count]
  const types = [];
  for (const [type, total] of byType) {
    const kind = KIND(type);
    const mats = new Float32Array(total * 16);
    const ranges = new Map();
    let n = 0;
    cells.forEach((c, ci) => {
      const list = c.items.get(type);
      if (!list) return;
      ranges.set(ci, [n, list.length]);
      list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.r);
        const sc = it.s;
        s.set(sc, sc * (type.startsWith('Pine') ? 0.9 + (((n + i) * 7919) % 100) / 450 : 1), sc);
        p.set(it.x, it.y - (type.startsWith('Rock') ? 0.1 * sc : 0.02), it.z);
        m4.compose(p, q, s).toArray(mats, (n + i) * 16);
      });
      n += list.length;
    });
    const lods = [];
    for (let l = 0; l < RANGES[kind].length; l++) {
      const name = l === 0 ? type : `${type}_LOD${l}`;
      if (!env.getObjectByName(name)) break;
      const meshes = proto(env, name).map((part) => {
        const im = new THREE.InstancedMesh(part.geometry, part.material, total);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false; // culled per cell below
        im.castShadow = l === 0 && kind !== 'grass' && kind !== 'fern';
        im.receiveShadow = true;
        im.matrixAutoUpdate = false;
        group.add(im);
        return im;
      });
      lods.push(meshes);
    }
    types.push({ type, kind, mats, ranges, lods });
  }

  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const lastSig = new Map();
  // which LOD each cell uses this frame, per type kind (-1 = hidden)
  const pick = new Int8Array(cells.length * 6);
  const KINDS = ['tree', 'rock', 'log', 'grass', 'fern', 'stake'];

  function update(camera, focus) {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    const cp = camera.position;
    for (let ci = 0; ci < cells.length; ci++) {
      const c = cells[ci];
      sphere.center.copy(c.center);
      sphere.radius = c.radius + 4;
      const d = Math.max(0, cp.distanceTo(c.center) - c.radius);
      const near = focus ? Math.max(0, Math.hypot(focus.x - c.center.x, focus.z - c.center.z) - c.radius) < SHADOW_NEAR : false;
      const vis = near || frustum.intersectsSphere(sphere);
      for (let k = 0; k < 6; k++) {
        let lod = -1;
        if (vis) {
          const r = RANGES[KINDS[k]];
          for (let l = 0; l < r.length; l++) {
            if (d < r[l]) {
              lod = l;
              break;
            }
          }
          if (near && lod > 0 && KINDS[k] !== 'grass' && KINDS[k] !== 'fern') lod = 0; // shadow casters
        }
        pick[ci * 6 + k] = lod;
      }
    }
    for (const t of types) {
      const k = KINDS.indexOf(t.kind);
      const nL = t.lods.length;
      // build each LOD's instance list from the cells that chose it
      let sig = 7;
      for (const ci of t.ranges.keys()) {
        const lod = pick[ci * 6 + k];
        if (lod >= 0) sig = Math.imul(sig ^ (ci * 4 + Math.min(lod, nL - 1) + 1), 2654435761) >>> 0;
      }
      if (lastSig.get(t.type) === sig) continue;
      lastSig.set(t.type, sig);
      const fill = new Array(nL).fill(0);
      for (const [ci, [start, count]] of t.ranges) {
        let lod = pick[ci * 6 + k];
        if (lod < 0) continue;
        if (lod >= nL) lod = nL - 1;
        const src = t.mats.subarray(start * 16, (start + count) * 16);
        for (const im of t.lods[lod]) im.instanceMatrix.array.set(src, fill[lod] * 16);
        fill[lod] += count;
      }
      for (let l = 0; l < nL; l++) {
        for (const im of t.lods[l]) {
          im.count = fill[l];
          im.visible = fill[l] > 0;
          im.instanceMatrix.clearUpdateRanges();
          im.instanceMatrix.addUpdateRange(0, fill[l] * 16);
          im.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  group.userData.update = update;
  scene.add(group);
  return group;
}

export function bannerTexture(top, bottom, accent = '#E5531A') {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#EFEAE0';
  c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#16171A';
  c.fillRect(0, 0, 150, 128);
  c.fillStyle = accent;
  c.fillRect(150, 0, 14, 128);
  c.fillStyle = '#EFEAE0';
  c.font = '700 64px "Archivo Variable", "Archivo", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(bottom, 75, 68);
  c.fillStyle = '#16171A';
  c.textAlign = 'left';
  c.font = '800 italic 84px "Archivo Variable", "Archivo", sans-serif';
  c.fillText(top, 196, 70);
  c.fillStyle = '#16171A';
  for (let x = cv.width - 170; x < cv.width - 20; x += 30) {
    for (let y = 18; y < 110; y += 30) {
      if (((x + y) / 30) % 2 < 1) c.fillRect(x, y, 15, 15);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false; // glTF UV convention
  return t;
}

export function buildStructures(track, env, scene) {
  const group = new THREE.Group();
  group.name = 'structures';
  const gateNode = env.getObjectByName('Gate');
  for (const g of track.gates) {
    const gate = gateNode.clone(true);
    const x = track.trailX(g.z);
    const yaw = Math.atan2(track.trailDX(g.z), 1);
    gate.position.set(x, track.heightAt(x, g.z) - 0.1, g.z);
    gate.rotation.set(0, yaw, 0);
    const label = g.kind === 'start' ? ['START', 'GO'] : g.kind === 'finish' ? ['FINISH', 'END'] : [`CHECKPOINT`, `0${g.index}`];
    gate.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        if (o.material.name === 'Banner') {
          o.material = o.material.clone();
          o.material.map = bannerTexture(label[0], label[1], g.kind === 'finish' ? '#2F7D4F' : '#E5531A');
          o.material.color.set('#ffffff');
        }
      }
    });
    group.add(gate);
  }
  const kick = env.getObjectByName('Kicker');
  for (const r of track.ramps) {
    const k = kick.clone(true);
    k.position.set(r.x, r.y, r.z);
    k.rotation.set(-Math.atan(r.slope), r.yaw, 0, 'YXZ');
    k.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    group.add(k);
  }
  const hut = env.getObjectByName('StartHut').clone(true);
  const hz = -8.4;
  const hx = track.trailX(hz);
  hut.position.set(hx, track.heightAt(hx, hz) - 0.15, hz);
  hut.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  group.add(hut);
  scene.add(group);
  return group;
}

export { KICKER };
