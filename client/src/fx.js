// Soft dust / roost particles from a single pooled THREE.Points.
import * as THREE from 'three';

const MAX = 900;

export class Dust {
  constructor(scene) {
    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.max = new Float32Array(MAX);
    this.size = new Float32Array(MAX);
    this.col = new Float32Array(MAX * 3);
    this.alpha = new Float32Array(MAX);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha; attribute vec3 color;
        varying float vA; varying vec3 vC;
        uniform float scale;
        void main() {
          vA = alpha; vC = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vC;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = dot(c, c) * 4.0;
          float a = (1.0 - d) * vA;
          if (a <= 0.003) discard;
          gl_FragColor = vec4(vC, a * a);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.acc = 0;
  }

  setViewport(h) {
    this.points.material.uniforms.scale.value = h * 0.9;
  }

  emit(x, y, z, vx, vy, vz, size, life, r, g, b) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.max[i] = life;
    this.size[i] = size;
    this.col[i * 3] = r;
    this.col[i * 3 + 1] = g;
    this.col[i * 3 + 2] = b;
  }

  // dust off the dirt, spray off the verge (snow on Frostline)
  setColors(dust, spray) {
    this.dust = dust;
    this.spray = spray;
  }

  // continuous roost behind the rear wheel
  trail(dt, phys) {
    if (!phys.grounded || phys.bailed) return;
    const sp = phys.speed;
    const rate = Math.max(0, sp - 3) * 4 + phys.slip * 60 + phys.throttle * 8 * (sp > 1 ? 1 : 0);
    this.acc += rate * dt;
    const fx = Math.sin(phys.yaw);
    const fz = Math.cos(phys.yaw);
    const grass = phys.surface;
    while (this.acc > 1) {
      this.acc -= 1;
      const j = () => Math.random() - 0.5;
      const x = phys.pos.x - fx * 0.85 + j() * 0.3;
      const z = phys.pos.z - fz * 0.85 + j() * 0.3;
      const k = 0.5 + Math.random() * 0.3;
      const c = grass > 0.5 ? this.spray || [0.42, 0.42, 0.3] : this.dust || [0.62, 0.5, 0.38];
      this.emit(x, phys.pos.y + 0.12, z, phys.vel.x * 0.25 + j() * 2, 0.6 + Math.random() * 1.4, phys.vel.z * 0.25 + j() * 2,
        0.5 + Math.random() * 0.6, 0.9 + Math.random() * 0.9, c[0] * k * 1.6, c[1] * k * 1.6, c[2] * k * 1.6);
    }
  }

  burst(p, n, power, spread = 1) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = power * (0.4 + Math.random());
      const k = (0.85 + Math.random() * 0.25) * 1.5;
      const c = this.dust || [0.62, 0.5, 0.38];
      this.emit(p.x, p.y + 0.15, p.z, Math.cos(a) * s * spread, Math.random() * power * 0.7, Math.sin(a) * s * spread,
        0.7 + Math.random() * 0.9, 1.2 + Math.random(), c[0] * k, c[1] * k, c[2] * k);
    }
  }

  update(dt) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const t = 1 - this.life[i] / this.max[i];
      this.vel[i * 3 + 1] += (0.35 - this.vel[i * 3 + 1] * 0.6) * dt;
      const drag = Math.exp(-dt * 1.8);
      this.vel[i * 3] *= drag;
      this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += dt * 1.3;
      this.alpha[i] = Math.min(1, t * 6) * (1 - t) * 0.5;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}

// Soft contact shadow under a bike, used when real shadow maps are off
// (lowest graphics tier). Fades and spreads with height above the ground.
let blobTex = null;
function blobTexture() {
  if (blobTex) return blobTex;
  // soft radial falloff, built as raw pixels
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const d = Math.hypot((x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5) * 2;
      const a = Math.max(0, 1 - d * d) ** 1.8 * 0.85;
      // alphaMap is read from the green channel
      const v = Math.round(a * 255);
      const i = (y * N + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  blobTex = new THREE.DataTexture(data, N, N);
  blobTex.magFilter = THREE.LinearFilter;
  blobTex.minFilter = THREE.LinearMipmapLinearFilter;
  blobTex.generateMipmaps = true;
  blobTex.needsUpdate = true;
  return blobTex;
}

const _up = new THREE.Vector3(0, 1, 0);
const _nrm = new THREE.Vector3();
export class ContactShadow {
  constructor(scene) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      alphaMap: blobTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat);
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(root, track, enabled) {
    const m = this.mesh;
    m.visible = enabled && root.visible;
    if (!m.visible) return;
    const p = root.position;
    const h = track.groundAt(p.x, p.z);
    const above = Math.max(0, p.y - h);
    m.position.set(p.x, h + 0.04, p.z);
    track.normalAt(p.x, p.z, _nrm);
    m.quaternion.setFromUnitVectors(_up, _nrm);
    // long axis along the bike
    const yaw = Math.atan2(2 * (root.quaternion.w * root.quaternion.y + root.quaternion.x * root.quaternion.z), 1 - 2 * (root.quaternion.y ** 2 + root.quaternion.x ** 2));
    m.rotateY(yaw);
    const spread = 1 + above * 0.25;
    m.scale.set(1.25 * spread, 1, 2.5 * spread);
    m.material.opacity = Math.max(0, 1 - above / 5);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
