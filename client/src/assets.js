import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KICKER } from './track.js';
import { addSheen } from './matte.js';
import { bikeById } from './bikes.js';
import { BUILD } from './build.js';

const VCOL = new Set(['Bark', 'BarkDead', 'BirchBark', 'Needles', 'Leaves', 'Rock', 'GrassBlade', 'Wood', 'Sandstone', 'Foam']);
export const wind = { value: 0 };

const loader = new GLTFLoader();

// Bikes load on demand: only the one you ride (and the ones other riders
// bring) are downloaded. Each is ~1.3 MB.
export async function loadAssets(onProgress, bikeIds = []) {
  const files = ['rider', 'env'];
  const out = { bikes: {}, pending: new Map() };
  let done = 0;
  const total = files.length + bikeIds.length;
  await Promise.all([
    ...files.map(async (f) => {
      const g = await loader.loadAsync(`/models/${f}.glb?v=${BUILD}`);
      out[f] = g.scene;
      onProgress?.(++done / total);
    }),
    ...bikeIds.map(async (id) => {
      await loadBike(out, id);
      onProgress?.(++done / total);
    }),
  ]);
  // Matte surfaces (bark, needles, grass, rock, wood) get the cheaper
  // Lambert shading: at roughness ~0.9 the PBR specular term is almost
  // invisible, and these fill most of the screen.
  const matte = new Map();
  out.env.traverse((o) => {
    if (!o.isMesh) return;
    let m = o.material;
    if (!matte.has(m)) {
      let r = m;
      if (m.isMeshStandardMaterial && m.roughness >= 0.8 && m.metalness < 0.05 && !m.map && !m.transparent) {
        r = new THREE.MeshLambertMaterial({ color: m.color, side: m.side, vertexColors: m.vertexColors, name: m.name });
        r.emissive.copy(m.emissive);
        r.userData.sheen = true;
      }
      matte.set(m, r);
    }
    o.material = m = matte.get(m);
    if (!VCOL.has(m.name)) m.vertexColors = false;
    if ((m.name === 'GrassBlade' || m.name === 'Needles' || m.name === 'Leaves') && !m.onBeforeCompile.wind) addWind(m, m.name === 'GrassBlade' ? 0.09 : 0.0016);
    if (m.userData.sheen === true) {
      addSheen(m);
      m.userData.sheen = 'done';
    }
  });
  prepRigid(out.rider);
  return out;
}

function prepRigid(root) {
  if (!location.search.includes('nomerge')) mergeRigid(root);
  root.traverse((o) => {
    if (o.isMesh) {
      // bolts, decals and small trim don't show up in a 2k shadow map
      o.geometry.computeBoundingSphere();
      o.castShadow = o.geometry.boundingSphere.radius > 0.09;
      o.receiveShadow = true;
    }
  });
}

// resolves to the bike's scene once it is in assets.bikes
export function loadBike(assets, id) {
  if (assets.bikes[id]) return Promise.resolve(assets.bikes[id]);
  if (!assets.pending.has(id)) {
    const spec = bikeById(id);
    const p = loader.loadAsync(`/models/${spec.file}.glb?v=${BUILD}`).then((g) => {
      prepRigid(g.scene);
      assets.bikes[spec.id] = g.scene;
      assets.pending.delete(id);
      return g.scene;
    });
    p.catch(() => assets.pending.delete(id));
    assets.pending.set(id, p);
  }
  return assets.pending.get(id);
}

// Each map tints a few shared materials (red sandstone, frosty grass...).
// Only one map is on screen at a time, so the shared materials are recoloured
// in place rather than duplicated.
export function tintEnv(env, tint = {}) {
  const seen = new Set();
  env.traverse((o) => {
    const m = o.material;
    if (!m || seen.has(m)) return;
    seen.add(m);
    if (!m.userData.baseColor) m.userData.baseColor = m.color.clone();
    m.color.copy(m.userData.baseColor);
    if (tint[m.name]) m.color.multiply(new THREE.Color(tint[m.name]));
  });
}

// ---------------------------------------------------------------- batching
// The bike and rider are built from many flat-coloured materials. Inside each
// rigid part, every untextured primitive is merged into one mesh: its colour,
// roughness and metalness move into vertex attributes, and kit-coloured
// pieces keep a slot index so the rider's kit can still be changed live.
// Same look, roughly a quarter of the draw calls.
const DECALS = new Set(['Plate', 'JerseyNumber']); // get their number texture later
const KIT_SLOT = { PlasticAccent: 1, Jersey: 1, Helmet: 1, PantsAccent: 1, Strap: 1, JerseyAccent: 2, HelmetAccent: 2 };

export function kitMaterial(side = THREE.FrontSide) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side, roughness: 1, metalness: 0 });
  mat.name = 'Merged';
  const kitA = { value: new THREE.Color('#E5531A') };
  const kitB = { value: new THREE.Color('#16171A') };
  mat.userData.kit = { kitA, kitB };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.kitA = kitA;
    sh.uniforms.kitB = kitB;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 pbr;\nattribute float slot;\nuniform vec3 kitA;\nuniform vec3 kitB;\nvarying vec2 vPbr;',
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vColor.rgb = slot < 0.5 ? vColor.rgb : (slot < 1.5 ? kitA : kitB);
        vPbr = pbr;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;');
  };
  mat.customProgramCacheKey = () => 'merged-pbr';
  return mat;
}

function mergeRigid(root) {
  const groups = [];
  root.traverse((node) => {
    const meshes = node.children.filter(
      (c) =>
        c.isMesh &&
        c.children.length === 0 &&
        !c.material.map &&
        !DECALS.has(c.material.name) &&
        !c.material.transparent &&
        c.material.emissive?.getHex() === 0 &&
        c.geometry.attributes.normal,
    );
    if (meshes.length > 1) groups.push([node, meshes]);
  });
  for (const [node, meshes] of groups) {
    for (const side of [THREE.FrontSide, THREE.DoubleSide]) {
      const list = meshes.filter((m) => m.material.side === side);
      if (list.length < 2) continue;
      let n = 0;
      for (const m of list) n += m.geometry.attributes.position.count;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      const col = new Float32Array(n * 3);
      const pbr = new Float32Array(n * 2);
      const slot = new Float32Array(n);
      const idx = [];
      const v = new THREE.Vector3();
      let o = 0;
      for (const m of list) {
        m.updateMatrix();
        const nm = new THREE.Matrix3().getNormalMatrix(m.matrix);
        const g = m.geometry;
        const P = g.attributes.position;
        const N = g.attributes.normal;
        const C = g.attributes.color;
        const mat = m.material;
        const sl = KIT_SLOT[mat.name] || 0;
        for (let i = 0; i < P.count; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(m.matrix).toArray(pos, (o + i) * 3);
          v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nor, (o + i) * 3);
          const c = mat.color;
          const vc = mat.vertexColors && C ? [C.getX(i), C.getY(i), C.getZ(i)] : [1, 1, 1];
          col[(o + i) * 3] = c.r * vc[0];
          col[(o + i) * 3 + 1] = c.g * vc[1];
          col[(o + i) * 3 + 2] = c.b * vc[2];
          pbr[(o + i) * 2] = mat.roughness;
          pbr[(o + i) * 2 + 1] = mat.metalness;
          slot[o + i] = sl;
        }
        if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + o);
        else for (let i = 0; i < P.count; i++) idx.push(i + o);
        o += P.count;
        m.removeFromParent();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('pbr', new THREE.BufferAttribute(pbr, 2));
      g.setAttribute('slot', new THREE.BufferAttribute(slot, 1));
      g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      const merged = new THREE.Mesh(g, kitMaterial(side));
      merged.name = `${node.name}_merged`;
      merged.userData.merged = true;
      node.add(merged);
    }
  }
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
  mat.onBeforeCompile.wind = true;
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
// sandstone spires are tall enough to need the tree draw distance
const KIND = (t) =>
  t.startsWith('Pine') || t.startsWith('Birch') || t === 'Juniper' || t.startsWith('Hoodoo')
    ? 'tree'
    : t.startsWith('Rock')
      ? 'rock'
      : t === 'Log' || t === 'Stump'
        ? 'log'
        : t.startsWith('Grass')
          ? 'grass'
          : t === 'Fern' || t === 'Sage'
            ? 'fern'
            : 'stake';
// live ranges, scaled by the graphics tier (see quality.js)
const quality = { range: 1, grass: 115, fog: 900, shadowNear: 64, shadows: true };
const live = {};
function rebuildRanges() {
  for (const [k, r] of Object.entries(RANGES)) {
    live[k] = r.map((d) => d * quality.range);
    if (k === 'grass' || k === 'fern') live[k] = [quality.grass];
    // the last tree band reaches into the fog so the forest never pops out
    if (k === 'tree') live[k][live[k].length - 1] = quality.fog * 0.97;
  }
}
rebuildRanges();
export function setPropQuality(q) {
  Object.assign(quality, q);
  rebuildRanges();
}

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
        p.set(it.x, it.y - (type.startsWith('Rock') || type.startsWith('Hoodoo') ? 0.1 * sc : 0.02), it.z);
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
      const near = quality.shadows && focus ? Math.max(0, Math.hypot(focus.x - c.center.x, focus.z - c.center.z) - c.radius) < quality.shadowNear : false;
      const vis = near || frustum.intersectsSphere(sphere);
      for (let k = 0; k < 6; k++) {
        let lod = -1;
        if (vis) {
          const r = live[KINDS[k]];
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
  parkFx.update = () => {};
  parkFx.splash = () => {};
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
  if (track.layout) buildPark(track, env, group);
  scene.add(group);
  return group;
}

// ------------------------------------------------------------ bike park
const FOAM_COLS = [['#2F6DB5', 4], ['#E8C431', 3], ['#C9452F', 2], ['#DEDCD2', 2], ['#E5531A', 1.5], ['#3E9A5C', 1]];
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3();
const _fw = new THREE.Vector3();
const _rt = new THREE.Vector3();

function instanced(env, name, list, shadows) {
  const out = [];
  for (const part of proto(env, name)) {
    const im = new THREE.InstancedMesh(part.geometry, part.material, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = shadows;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    out.push(im);
  }
  return out;
}

// foam blocks that bounce when a rider lands among them (see parkFx)
export const parkFx = {
  cubes: null,
  update() {},
  splash() {},
};

function buildPark(track, env, group) {
  let seed = 77;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  // -------- foam pits: timber-walled boxes filled with tinted blocks
  for (const pit of track.pits) {
    const zc = pit.z0 + pit.len / 2;
    const dx = track.trailDX(zc);
    const k = Math.hypot(1, dx);
    const hw = track.halfWidth(zc) + 1.15;
    const rim = (z) => track.heightAt(track.trailX(z) + (hw + 0.6) * k, z);
    const rimY = Math.max(rim(pit.z0 - 1), track.heightAt(track.trailX(pit.z0 - 1), pit.z0 - 1));
    const boards = [];
    const put = (x, y, z, yaw) => {
      _q.setFromEuler(_e.set(0, yaw, 0));
      boards.push(new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s));
    };
    // sides: one 2 m bay at a time, cap flush with the ground outside
    for (let z = pit.z0 - 0.45 + 1; z < pit.z0 + pit.len + 0.45; z += 2) {
      const tx = track.trailX(z);
      for (const sd of [-1, 1]) {
        const x = tx + sd * hw * k;
        put(x, track.heightAt(x + sd * 0.8, z) - 0.28, z, -sd * Math.PI / 2);
      }
    }
    // ends: across the line
    for (const [z, yaw] of [[pit.z0 - 0.45, 0], [pit.z0 + pit.len + 0.45, Math.PI]]) {
      const tx = track.trailX(z);
      const out = yaw ? 0.8 : -0.8;
      for (let u = -hw + 1; u < hw; u += 2) put(tx + u * k, track.heightAt(tx + u * k, z + out) - 0.28, z, yaw);
    }
    for (const im of instanced(env, 'PitBoard', boards, true)) group.add(im);

    // the fill: a packed top layer and a looser one under it
    const cubes = [];
    for (const [layer, gap, dy] of [[0, 0.5, 0.42], [1, 0.62, 0.9]]) {
      for (let s = 0.35; s < pit.len - 0.25; s += gap) {
        const z = pit.z0 + s;
        const tx = track.trailX(z);
        for (let u = -hw + 0.3; u < hw - 0.25; u += gap) {
          const x = tx + (u + (rnd() - 0.5) * gap * 0.5) * k;
          const zz = z + (rnd() - 0.5) * gap * 0.5;
          // heaped a little in the middle, as if raked
          const heap = 0.12 * Math.cos((u / hw) * 1.4) * Math.sin((s / pit.len) * Math.PI);
          const y = rimY - dy - rnd() * 0.28 + heap - layer * 0.1;
          cubes.push({ x, y, z: zz, rx: (rnd() - 0.5) * 1.4, ry: rnd() * Math.PI * 2, rz: (rnd() - 0.5) * 1.4, s: 0.85 + rnd() * 0.35, vy: 0, dy: 0, spin: 0 });
        }
      }
    }
    const tot = FOAM_COLS.reduce((a, c) => a + c[1], 0);
    const col = new THREE.Color();
    const mats = cubes.map((c) => {
      _q.setFromEuler(_e.set(c.rx, c.ry, c.rz));
      return new THREE.Matrix4().compose(_p.set(c.x, c.y, c.z), _q, _s.set(c.s, c.s, c.s));
    });
    _s.set(1, 1, 1);
    const ims = instanced(env, 'FoamCube', mats, false);
    for (const im of ims) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < cubes.length; i++) {
        let r = rnd() * tot;
        let hex = FOAM_COLS[0][0];
        for (const [h, w] of FOAM_COLS) if ((r -= w) <= 0) { hex = h; break; }
        im.setColorAt(i, col.set(hex));
      }
      group.add(im);
    }
    setupFoamFx(cubes, ims);
  }

  // -------- wall rides: decked in timber boards laid along the line
  const planks = [];
  for (const b of track.bends) {
    if (!b.wall) continue;
    let row = 0;
    // 1.2 m boards (the model's 2.4 m, halved) hug the curve; rows staggered
    for (let z0 = b.z0; z0 < b.z1; z0 += 1.2) {
      for (let u = 1.0; u < 6.2; u += 0.2) {
        row++;
        const z = z0 + (row % 2) * 0.6;
        const w = track.wallAt(z);
        if (!w || w.e < 0.3) continue;
        const hw = track.halfWidth(z) + 1.8 * w.e;
        if (u > hw - 0.1) continue;
        const dx = track.trailDX(z);
        const k = Math.hypot(1, dx);
        const x = track.trailX(z) + w.side * u * k;
        // central differences: the wall is smooth, and the board should
        // follow its curve rather than the gentler-side rule physics uses
        const h = (xx, zz) => track.heightAt(xx, zz);
        _up.set(h(x - 0.15, z) - h(x + 0.15, z), 0.3, h(x, z - 0.15) - h(x, z + 0.15)).normalize();
        _fw.set(dx, 0, 1).normalize();
        _fw.addScaledVector(_up, -_fw.dot(_up)).normalize();
        _rt.crossVectors(_up, _fw);
        _m.makeBasis(_rt, _up, _fw);
        _q.setFromRotationMatrix(_m);
        planks.push(new THREE.Matrix4().compose(_p.set(x, track.heightAt(x, z) + 0.04, z), _q, _s.set(1, 1, 0.5)));
      }
    }
  }
  _s.set(1, 1, 1);
  if (planks.length) for (const im of instanced(env, 'WallPlank', planks, false)) group.add(im);
}

function setupFoamFx(cubes, ims) {
  const live = new Set();
  parkFx.cubes = cubes;
  parkFx.splash = (pos, speed) => {
    const r = 1.6 + Math.min(speed, 20) * 0.06;
    cubes.forEach((c, i) => {
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      if (d > r) return;
      const f = 1 - d / r;
      c.vy = Math.max(c.vy, (1.5 + speed * 0.22) * f * (0.6 + Math.random() * 0.6));
      c.spin = (Math.random() - 0.5) * 9 * f;
      live.add(i);
    });
  };
  parkFx.update = (dt) => {
    if (!live.size) return;
    for (const i of live) {
      const c = cubes[i];
      c.vy -= 9.8 * dt;
      c.dy += c.vy * dt;
      c.rx += c.spin * dt;
      if (c.dy < 0) {
        // back in the pile, with a soft bounce or two
        c.dy = 0;
        c.vy = Math.abs(c.vy) > 0.8 ? -c.vy * 0.25 : 0;
        c.spin *= 0.4;
        if (!c.vy) live.delete(i);
      }
      _q.setFromEuler(_e.set(c.rx, c.ry, c.rz));
      _m.compose(_p.set(c.x, c.y + c.dy, c.z), _q, _s.set(c.s, c.s, c.s));
      for (const im of ims) im.setMatrixAt(i, _m);
    }
    _s.set(1, 1, 1);
    for (const im of ims) im.instanceMatrix.needsUpdate = true;
  };
}

export { KICKER };
