// Name tags over other riders: plain HTML positioned each frame, so the
// text stays sharp. They shrink and fade with distance and hide when the
// rider is behind a hill.
import * as THREE from 'three';

const _p = new THREE.Vector3();
const _c = new THREE.Vector3();
const FAR = 160;

export class Tags {
  constructor(parent) {
    this.root = document.createElement('div');
    this.root.className = 'ntags';
    parent.appendChild(this.root);
    this.els = new Map();
  }

  // riders: [{ id, name, number, color, badge, obj, ground }]
  update(camera, riders, groundAt, w, h) {
    const seen = new Set();
    camera.getWorldPosition(_c);
    for (const r of riders) {
      seen.add(r.id);
      let t = this.els.get(r.id);
      if (!t) {
        const el = document.createElement('div');
        el.className = 'ntag';
        el.innerHTML = '<i></i><b></b><span></span>';
        this.root.appendChild(el);
        this.els.set(r.id, (t = { el, key: '', shown: false, x: 0, y: 0, s: 0, o: 0 }));
      }
      const key = `${r.name}|${r.number}|${r.color}|${r.badge || ''}`;
      if (key !== t.key) {
        t.key = key;
        t.el.children[0].style.background = r.color;
        t.el.children[1].textContent = r.name;
        t.el.children[2].textContent = r.badge || `#${r.number}`;
        t.el.classList.toggle('badge', !!r.badge);
      }
      _p.copy(r.obj.position);
      _p.y += r.lift ?? 2.05;
      const d = _p.distanceTo(_c);
      let show = r.obj.visible !== false && d < FAR;
      if (show) {
        // a hill between camera and rider hides the tag
        for (let k = 1; k < 6 && show; k++) {
          const f = k / 6;
          const x = _c.x + (_p.x - _c.x) * f;
          const y = _c.y + (_p.y - _c.y) * f;
          const z = _c.z + (_p.z - _c.z) * f;
          if (groundAt(x, z) > y + 0.3) show = false;
        }
      }
      if (show) {
        _p.project(camera);
        if (_p.z > 1 || Math.abs(_p.x) > 1.2 || Math.abs(_p.y) > 1.2) show = false;
      }
      if (show !== t.shown) {
        t.shown = show;
        t.el.style.display = show ? '' : 'none';
      }
      if (!show) continue;
      const x = Math.round((_p.x * 0.5 + 0.5) * w);
      const y = Math.round((-_p.y * 0.5 + 0.5) * h);
      const s = Math.max(0.62, Math.min(1, 14 / Math.max(1, d)));
      const o = Math.min(1, (FAR - d) / 40);
      if (x !== t.x || y !== t.y || Math.abs(s - t.s) > 0.01) {
        t.x = x;
        t.y = y;
        t.s = s;
        t.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${s.toFixed(2)})`;
      }
      if (Math.abs(o - t.o) > 0.02) {
        t.o = o;
        t.el.style.opacity = o.toFixed(2);
      }
    }
    for (const [id, t] of this.els) {
      if (seen.has(id)) continue;
      t.el.remove();
      this.els.delete(id);
    }
  }

  clear() {
    for (const t of this.els.values()) t.el.remove();
    this.els.clear();
  }
}
