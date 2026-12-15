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
    if (m.name === 'GrassBlade' || m.name === 'Needles' || m.name === 'Leaves') addWind(m, m.name === 'GrassBlade' ? 0.09 : 0.025);
  });
  for (const k of ['bike', 'rider']) {
    out[k].traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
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

// Instanced props, chunked along the course so off-screen chunks are culled.
export function buildProps(track, env, scene, opts = {}) {
  const group = new THREE.Group();
  group.name = 'props';
  const CH = 240;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const sets = [
    [track.trees, true],
    [track.rocks, true],
    [track.logs, true],
    [track.grass, false],
    [track.ferns, false],
    [track.stakes, true],
  ];
  const buckets = new Map();
  for (const [list, shadow] of sets) {
    for (const it of list) {
      const u = it.x - track.trailX(it.z);
      const lat = u < -45 ? 0 : u > 45 ? 2 : 1;
      const key = `${it.type}|${Math.floor(it.z / CH)}|${lat}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { type: it.type, items: [], shadow }));
      b.items.push(it);
    }
  }
  for (const b of buckets.values()) {
    const parts = proto(env, b.type);
    for (const part of parts) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, b.items.length);
      b.items.forEach((it, i) => {
        q.setFromAxisAngle(up, it.r);
        const sc = it.s;
        s.set(sc, sc * (b.type.startsWith('Pine') ? 0.9 + ((i * 7919) % 100) / 450 : 1), sc);
        p.set(it.x, it.y - (b.type.startsWith('Rock') ? 0.1 * sc : 0.02), it.z);
        m4.compose(p, q, s);
        im.setMatrixAt(i, m4);
      });
      im.castShadow = b.shadow && !opts.noShadows;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      group.add(im);
    }
  }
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
