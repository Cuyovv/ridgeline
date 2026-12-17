import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.45, 0.62, 0.64).normalize();
export const HAZE = new THREE.Color('#C9CFC9');

export function buildSky(scene) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sunDir: { value: SUN_DIR },
      zenith: { value: new THREE.Color('#4C78A8') },
      mid: { value: new THREE.Color('#8FB0C8') },
      horizon: { value: HAZE.clone() },
      ground: { value: new THREE.Color('#8E9286') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sunDir, zenith, mid, horizon, ground;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, h));
        col = mix(col, zenith, smoothstep(0.15, 0.75, h));
        col = mix(col, ground, smoothstep(0.0, -0.08, h));
        float s = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.86, 0.62) * (pow(s, 6.0) * 0.18 + pow(s, 60.0) * 0.45);
        col += vec3(1.0, 0.95, 0.85) * smoothstep(0.9993, 0.9997, s) * 2.0;
        // faint high cloud bands
        float band = sin(d.x * 9.0 + d.z * 4.0) * sin(d.z * 7.0 - d.x * 3.0);
        col = mix(col, vec3(0.93, 0.94, 0.95), smoothstep(0.55, 0.95, band) * smoothstep(0.08, 0.3, h) * 0.25);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -2;
  scene.add(sky);

  const sun = new THREE.DirectionalLight('#FFF0DA', 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const S = 70;
  Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 1, far: 400 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  const hemi = new THREE.HemisphereLight('#B8CCE0', '#5E5540', 1.15);
  scene.add(hemi);
  scene.fog = new THREE.Fog(HAZE.clone(), 120, 900);
  return { sky, sun, hemi, uniforms: mat.uniforms };
}

// light, sky and fog for a map (see maps.js)
export function setLook(parts, look, scene) {
  const u = parts.uniforms;
  u.zenith.value.set(look.zenith);
  u.mid.value.set(look.mid);
  u.horizon.value.set(look.haze);
  u.ground.value.set(look.skyGround);
  SUN_DIR.set(...look.sunDir).normalize();
  parts.sun.color.set(look.sun);
  parts.sun.intensity = look.sunI;
  parts.hemi.color.set(look.hemiSky);
  parts.hemi.groundColor.set(look.hemiGround);
  parts.hemi.intensity = look.hemiI;
  scene.background.set(look.haze);
  scene.fog.color.set(look.haze);
  scene.fog.near = look.fogNear;
}

export function followSun(sun, target) {
  // texel-snapped so shadows don't shimmer as the camera moves
  const step = (sun.shadow.camera.right * 2) / sun.shadow.mapSize.x;
  const tx = Math.round(target.x / step) * step;
  const tz = Math.round(target.z / step) * step;
  sun.target.position.set(tx, target.y, tz);
  sun.position.set(tx, target.y, tz).addScaledVector(SUN_DIR, 200);
}
