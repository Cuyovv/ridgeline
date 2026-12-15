import * as THREE from 'three';
import { clamp } from './noise.js';

const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export const CAM_MODES = ['Chase', 'Far chase', 'Helmet'];

export class ChaseCam {
  constructor(camera, track) {
    this.cam = camera;
    this.track = track;
    this.mode = 0;
    this.yaw = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.shake = 0;
    this.t = 0;
    this._d = new THREE.Vector3();
    this._l = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }

  snap(phys) {
    this.yaw = phys.yaw;
    this.update(1, phys, null, true);
  }

  kick(amount) {
    this.shake = Math.min(1, this.shake + amount);
  }

  update(dt, phys, view, instant = false) {
    this.t += dt;
    const v = phys.vel;
    const sp = Math.hypot(v.x, v.z);
    const p = phys.renderPos;
    const cam = this.cam;
    const target = sp > 2.5 ? Math.atan2(v.x, v.z) : phys.yaw;
    this.yaw = instant ? target : lerpAngle(this.yaw, target, 1 - Math.exp(-dt * (phys.grounded ? 3.2 : 1.6)));

    if (phys.bailed && view?.tumble) {
      // hold the shot and follow the tumble
      const r = view.tumble.rider.obj.position;
      this.pos.y += (Math.max(this.pos.y, r.y + 2.2) - this.pos.y) * Math.min(1, dt * 2);
      const back = this._d.subVectors(this.pos, r);
      const dist = Math.hypot(back.x, back.z);
      if (dist < 4.5 && dist > 1e-3) {
        this.pos.x = r.x + (back.x / dist) * 4.5;
        this.pos.z = r.z + (back.z / dist) * 4.5;
      }
      this.look.lerp(this._l.copy(r), 1 - Math.exp(-dt * 6));
      cam.position.copy(this.pos);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.look);
      return;
    }
    if (this.mode === 2 && view && !phys.bailed) {
      const head = view.parts.Head;
      head.updateWorldMatrix(true, false);
      this._d.set(0, 0.17, 0.12).applyMatrix4(head.matrixWorld);
      cam.position.copy(this._d);
      this._q.setFromRotationMatrix(view.root.matrixWorld);
      this._l.set(0, -0.12, 1).applyQuaternion(this._q).add(cam.position);
      cam.up.set(0, 1, 0).applyQuaternion(this._q).lerp(new THREE.Vector3(0, 1, 0), 0.6);
      cam.lookAt(this._l);
      cam.fov += (78 - cam.fov) * Math.min(1, dt * 4);
      cam.updateProjectionMatrix();
      return;
    }
    cam.up.set(0, 1, 0);
    const far = this.mode === 1;
    const dist = (far ? 8.5 : 4.3) + clamp(sp - 8, 0, 20) * 0.05;
    const height = far ? 3.4 : 1.75;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const d = this._d.set(p.x - fx * dist, p.y + height, p.z - fz * dist);
    const gh = this.track.groundAt(d.x, d.z) + 0.7;
    if (d.y < gh) d.y = gh;
    if (instant) this.pos.copy(d);
    else {
      const k = 1 - Math.exp(-dt * 9);
      this.pos.x += (d.x - this.pos.x) * k;
      this.pos.z += (d.z - this.pos.z) * k;
      this.pos.y += (d.y - this.pos.y) * (1 - Math.exp(-dt * (phys.grounded ? 6 : 3.5)));
      // ease up over rises instead of snapping; only a hard floor prevents clipping
      if (this.pos.y < gh) this.pos.y += (gh - this.pos.y) * (1 - Math.exp(-dt * 14));
      if (this.pos.y < gh - 0.45) this.pos.y = gh - 0.45;
    }
    const l = this._l.set(p.x + fx * 2.2, p.y + 0.95, p.z + fz * 2.2);
    if (instant) this.look.copy(l);
    else this.look.lerp(l, 1 - Math.exp(-dt * 12));
    cam.position.copy(this.pos);
    // shake: landing hits (decaying) + a gentle low-frequency rumble at
    // speed. Kept well under the frame rate so it never reads as jitter.
    this.shake *= Math.exp(-dt * 5);
    const rumble = phys.grounded ? clamp((sp - 12) / 25, 0, 1) * 0.006 : 0;
    const t = this.t;
    const hit = this.shake * 0.1;
    cam.position.x += (Math.sin(t * 23) * 0.6 + Math.sin(t * 9.7 + 2) * 0.4) * hit + Math.sin(t * 7.3) * rumble;
    cam.position.y += (Math.sin(t * 27 + 1) * 0.6 + Math.sin(t * 11.3) * 0.4) * hit + Math.sin(t * 8.9 + 1) * rumble;
    cam.lookAt(this.look);
    const fov = 62 + clamp(sp - 10, 0, 26) * 0.45;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();
  }
}
