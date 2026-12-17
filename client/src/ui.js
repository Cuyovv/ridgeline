import { KITS } from './bikeview.js';
import { bikeBars, bikeById } from './bikes.js';
import { smoothstep } from './noise.js';

const $ = (id) => document.getElementById(id);
export const fmtTime = (t, dec = 2) => {
  if (!Number.isFinite(t)) return '—';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(dec).padStart(dec + 3, '0')}`;
};
const fmtDelta = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------------------------------------------------------------- topo map
export function drawTopo(canvas, track) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const z0 = -70;
  const z1 = track.length + 70;
  const zr = z1 - z0;
  let xmin = Infinity;
  let xmax = -Infinity;
  for (let z = 0; z <= track.length; z += 10) {
    xmin = Math.min(xmin, track.trailX(z));
    xmax = Math.max(xmax, track.trailX(z));
  }
  const xc = (xmin + xmax) / 2;
  const xr = (zr * H) / W;
  const toPx = (x, z) => [((z - z0) / zr) * W, H / 2 - ((x - xc) / xr) * H];

  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(0, 0, W, H);

  // height grid
  const gw = 190;
  const gh = Math.round((gw * H) / W);
  const hs = new Float32Array((gw + 1) * (gh + 1));
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j <= gh; j++) {
    for (let i = 0; i <= gw; i++) {
      const z = z0 + (i / gw) * zr;
      const x = xc + (0.5 - j / gh) * xr;
      const h = track.heightAt(x, z);
      hs[j * (gw + 1) + i] = h;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  const cw = W / gw;
  const ch = H / gh;

  // forest stipple
  ctx.fillStyle = 'rgba(78, 96, 52, 0.42)';
  const n = track.n;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 9000; k++) {
    const px = rnd() * W;
    const py = rnd() * H;
    const z = z0 + (px / W) * zr;
    const x = xc + (0.5 - py / H) * xr;
    const d = Math.abs(track.trailDist(x, z));
    const f = smoothstep(-0.3, 0.35, n.fbm(x * 0.0075 + 40, z * 0.0075, 3));
    if (d > 8 && rnd() < f * 0.9 * smoothstep(300, 150, d)) {
      ctx.beginPath();
      ctx.arc(px, py, 0.9 + rnd() * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // contours (marching squares, 10 m interval, every 5th bold)
  const step = 10;
  const first = Math.ceil(lo / step) * step;
  const segs = new Map();
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const a = hs[j * (gw + 1) + i];
      const b = hs[j * (gw + 1) + i + 1];
      const c = hs[(j + 1) * (gw + 1) + i + 1];
      const d = hs[(j + 1) * (gw + 1) + i];
      const mn = Math.min(a, b, c, d);
      const mx = Math.max(a, b, c, d);
      for (let lv = Math.max(first, Math.ceil(mn / step) * step); lv <= mx; lv += step) {
        const pts = [];
        const edge = (h1, h2, x1, y1, x2, y2) => {
          if ((h1 < lv) !== (h2 < lv)) {
            const t = (lv - h1) / (h2 - h1);
            pts.push([(x1 + (x2 - x1) * t) * cw, (y1 + (y2 - y1) * t) * ch]);
          }
        };
        edge(a, b, i, j, i + 1, j);
        edge(b, c, i + 1, j, i + 1, j + 1);
        edge(c, d, i + 1, j + 1, i, j + 1);
        edge(d, a, i, j + 1, i, j);
        if (pts.length >= 2) {
          const key = Math.round(lv / step) % 5 === 0 ? 'b' : 'n';
          if (!segs.has(key)) segs.set(key, []);
          segs.get(key).push(pts[0], pts[1]);
          if (pts.length === 4) segs.get(key).push(pts[2], pts[3]);
        }
      }
    }
  }
  for (const [key, list] of segs) {
    ctx.strokeStyle = key === 'b' ? 'rgba(122, 86, 52, 0.78)' : 'rgba(140, 104, 70, 0.42)';
    ctx.lineWidth = key === 'b' ? 1.25 : 0.7;
    ctx.beginPath();
    for (let k = 0; k < list.length; k += 2) {
      ctx.moveTo(list[k][0], list[k][1]);
      ctx.lineTo(list[k + 1][0], list[k + 1][1]);
    }
    ctx.stroke();
  }

  // course line
  const line = [];
  for (let z = 0; z <= track.length; z += 4) line.push(toPx(track.trailX(z), z));
  ctx.lineJoin = ctx.lineCap = 'round';
  const path = () => {
    ctx.beginPath();
    line.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  };
  path();
  ctx.strokeStyle = '#16171a';
  ctx.lineWidth = 6;
  ctx.stroke();
  path();
  ctx.strokeStyle = '#e5531a';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // features
  ctx.fillStyle = '#16171a';
  for (const f of track.features) {
    const z = f.z0 + Math.min(f.len, 10) * 0.6;
    const [px, py] = toPx(track.trailX(z), z);
    const ang = Math.atan2(-track.trailDX(z), 1);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.translate(0, -10);
    ctx.beginPath();
    ctx.moveTo(-4, 3);
    ctx.lineTo(4, 3);
    ctx.lineTo(0, -4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // gates
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const g of track.gates) {
    const [px, py] = toPx(track.trailX(g.z), g.z);
    if (g.kind === 'cp') {
      ctx.beginPath();
      ctx.arc(px, py, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#efe9dc';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#16171a';
      ctx.stroke();
      ctx.fillStyle = '#16171a';
      ctx.fillText(String(g.index), px, py + 0.5);
    } else if (g.kind === 'finish') {
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) {
          ctx.fillStyle = (a + b) % 2 ? '#efe9dc' : '#16171a';
          ctx.fillRect(px - 9 + a * 6, py - 9 + b * 6, 6, 6);
        }
      }
      ctx.strokeStyle = '#16171a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px - 9, py - 9, 18, 18);
    } else {
      ctx.fillStyle = '#16171a';
      ctx.fillRect(px - 9, py - 9, 18, 18);
      ctx.fillStyle = '#efe9dc';
      ctx.fillText('S', px, py + 0.5);
    }
  }
  // scale bar + elevation note
  const s500 = (500 / zr) * W;
  ctx.fillStyle = '#16171a';
  ctx.fillRect(14, H - 18, s500, 3);
  ctx.fillRect(14, H - 22, 1.5, 7);
  ctx.fillRect(14 + s500 / 2, H - 21, 1.5, 5);
  ctx.fillRect(14 + s500 - 1.5, H - 22, 1.5, 7);
  ctx.textAlign = 'left';
  ctx.font = '500 10px "IBM Plex Mono", monospace';
  ctx.fillText('500 m', 18 + s500, H - 16);
  ctx.textAlign = 'right';
  ctx.fillText('downhill →', W - 12, H - 16);
}

// ---------------------------------------------------------------- UI facade
export class UI {
  constructor() {
    this.el = {};
    for (const id of ['loading', 'loadBar', 'loadMsg', 'menu', 'hud', 'pause', 'finish', 'trackName', 'trackNo', 'stLen', 'stDrop', 'stFeat', 'stGates',
      'topo', 'maps', 'inName', 'inNum', 'kits', 'kitName', 'bikes', 'bikeKind', 'bikeBlurb', 'bikeBars', 'btnRide', 'netDot', 'roomLabel', 'btnReroll', 'btnInvite', 'boardList', 'riderList', 'onlineCount',
      'hTime', 'hSplit', 'hCp', 'hProfile', 'hRep', 'hSpeed', 'hTicks', 'hChain', 'hChainPts', 'hMult', 'hTricks', 'hChainBar', 'hFeed', 'hChat', 'chatIn',
      'bail', 'bailReason', 'banner', 'pauseTrack', 'camName', 'soundName', 'gfxName', 'fTrack', 'fTime', 'fNote', 'fSplits', 'fRep', 'fPos', 'fBails', 'btnAgain', 'btnFinMenu', 'mastRoom',
      'onlineAll', 'onlineLabel', 'menuChat', 'menuChatIn', 'chatScope', 'update', 'btnUpdate', 'btnUpdateX']) {
      this.el[id] = $(id);
    }
    const t = this.el.hTicks;
    for (let i = 0; i < 26; i++) t.appendChild(document.createElement('i'));
    this.ticks = [...t.children];
    this.lastSpeed = -1;
    this.kit = 0;
  }

  loading(p, msg) {
    this.el.loadBar.style.width = `${Math.round(p * 100)}%`;
    if (msg) this.el.loadMsg.textContent = msg;
  }

  show(name) {
    for (const s of ['loading', 'menu', 'hud', 'pause', 'finish']) this.el[s].hidden = true;
    for (const s of name.split(' ')) this.el[s].hidden = false;
  }

  setupBikes(list, current, onPick) {
    this.bikeList = list;
    const box = this.el.bikes;
    box.innerHTML = '';
    for (const b of list) {
      const btn = document.createElement('button');
      btn.setAttribute('role', 'radio');
      btn.dataset.id = b.id;
      const ev = b.sound.startsWith('ev');
      btn.innerHTML = `<b>${b.name}</b><small${ev ? ' class="ev"' : ''}>${ev ? 'Electric' : b.sound === '2t' ? '2-stroke' : '4-stroke'}</small>`;
      btn.title = `${b.name} · ${b.kind}`;
      btn.onclick = () => {
        if (b.id === this.bikeId) return;
        this.pickBike(b.id);
        onPick(b.id);
      };
      box.appendChild(btn);
    }
    this.pickBike(current);
  }

  pickBike(id) {
    const b = this.bikeList.find((x) => x.id === id) || this.bikeList[0];
    this.bikeId = b.id;
    for (const c of this.el.bikes.children) c.setAttribute('aria-checked', String(c.dataset.id === b.id));
    this.el.bikeKind.textContent = b.kind;
    this.el.bikeBlurb.textContent = b.blurb;
    this.el.bikeBars.innerHTML = bikeBars(b)
      .map(([k, n]) => `<dt>${k}</dt><dd>${'<i class="on"></i>'.repeat(n)}${'<i></i>'.repeat(5 - n)}</dd>`)
      .join('');
  }

  bikeBusy(on) {
    this.el.bikes.classList.toggle('busy', on);
  }

  setupKits(kit, onPick) {
    this.kit = kit;
    const box = this.el.kits;
    box.innerHTML = '';
    KITS.forEach((k, i) => {
      const b = document.createElement('button');
      b.style.setProperty('--a', k.a);
      b.style.setProperty('--b', k.b);
      b.title = k.name;
      b.setAttribute('aria-label', `${k.name} kit`);
      b.setAttribute('aria-pressed', String(i === kit));
      b.onclick = () => {
        [...box.children].forEach((c, j) => c.setAttribute('aria-pressed', String(j === i)));
        this.el.kitName.textContent = k.name;
        onPick(i);
      };
      box.appendChild(b);
    });
    this.el.kitName.textContent = KITS[kit].name;
  }

  setupMaps(list, onPick) {
    const box = this.el.maps;
    box.innerHTML = '';
    for (const m of list) {
      const b = document.createElement('button');
      b.dataset.id = m.id;
      b.textContent = m.name;
      b.title = m.blurb;
      b.onclick = () => onPick(m.id);
      box.appendChild(b);
    }
  }

  setTrack(track) {
    for (const b of this.el.maps.children) b.setAttribute('aria-current', String(b.dataset.id === track.map.id));
    this.el.maps.dataset.map = track.map.id;
    // the bike park has one hand-built layout: no other line to roll
    this.el.btnReroll.hidden = !!track.map.fixed;
    this.el.trackName.textContent = track.name;
    this.el.trackNo.textContent = track.number;
    this.el.stLen.innerHTML = `${(track.length / 1000).toFixed(2)}<small>km</small>`;
    this.el.stDrop.innerHTML = `${Math.round(track.drop)}<small>m</small>`;
    this.el.stFeat.textContent = String(track.features.length);
    this.el.stGates.innerHTML = `${track.checkpoints.length}<small>+ fin</small>`;
    this.el.pauseTrack.textContent = `${track.map.name} · ${track.name}`;
    this.el.fTrack.textContent = track.name;
    drawTopo(this.el.topo, track);
    this.buildProfile(track);
  }

  buildProfile(track) {
    const svg = this.el.hProfile;
    const N = 160;
    const ys = [];
    for (let i = 0; i <= N; i++) {
      const z = (i / N) * track.length;
      ys.push(track.groundAt(track.trailX(z), z));
    }
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const py = (y) => 6 + (1 - (y - lo) / (hi - lo || 1)) * 50;
    this.profileY = (z) => {
      const f = Math.max(0, Math.min(1, z / track.length)) * N;
      const i = Math.min(N - 1, Math.floor(f));
      return py(ys[i] + (ys[i + 1] - ys[i]) * (f - i));
    };
    this.profileLen = track.length;
    const pts = ys.map((y, i) => `${(i / N) * 1000},${py(y).toFixed(1)}`);
    this.profilePts = pts;
    const gates = track.gates
      .filter((g) => g.kind !== 'start')
      .map((g) => `<line class="gate" x1="${(g.z / track.length) * 1000}" x2="${(g.z / track.length) * 1000}" y1="0" y2="64"/>`)
      .join('');
    svg.innerHTML = `<path class="ground" d="M0,64 L${pts.join(' L')} L1000,64 Z"/>${gates}<polyline class="line" points="${pts.join(' ')}"/><polyline class="done" id="profDone" points=""/><g id="profRiders"></g>`;
    this.profDone = svg.querySelector('#profDone');
    this.profRiders = svg.querySelector('#profRiders');
  }

  updateProfile(myZ, riders) {
    if (!this.profilePts) return;
    const f = Math.max(0, Math.min(1, myZ / this.profileLen));
    const n = Math.max(1, Math.round(f * (this.profilePts.length - 1)));
    this.profDone.setAttribute('points', this.profilePts.slice(0, n + 1).join(' '));
    let html = '';
    for (const r of riders) {
      const x = (Math.max(0, Math.min(1, r.z / this.profileLen)) * 1000).toFixed(1);
      const y = this.profileY(r.z).toFixed(1);
      if (r.me) html += `<path d="M${x},${y - 3} l-6,-12 h12 z" fill="${r.color}" stroke="#16171a" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
      else html += `<rect x="${x - 4}" y="${y - 12}" width="8" height="8" fill="${r.color}" stroke="#16171a" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    }
    this.profRiders.innerHTML = html;
  }

  setNet(online, label) {
    this.el.netDot.className = `dot ${online ? 'on' : 'off'}`;
    this.el.roomLabel.textContent = label;
  }

  setBoard(board, myName) {
    const ol = this.el.boardList;
    if (!board?.length) {
      ol.innerHTML = '<li class="empty">No times yet. Set the first one.</li>';
      return;
    }
    ol.innerHTML = board
      .slice(0, 10)
      .map(
        (e, i) =>
          `<li${e.name === myName ? ' class="me"' : ''}><span class="pos">${String(i + 1).padStart(2, '0')}</span><i class="sw" style="background:${KITS[e.color % KITS.length].a}"></i><span>${esc(e.name)}${e.bike ? ` <span class="bk">${bikeById(e.bike).name}</span>` : ''}</span><span class="t">${fmtTime(e.time)}</span></li>`,
      )
      .join('');
  }

  setRiders(list) {
    this.el.onlineCount.textContent = String(list.length);
    this.el.riderList.innerHTML = list.length
      ? list
          .map((p) => `<li><i class="sw" style="background:${KITS[p.color % KITS.length].a}"></i><span>${esc(p.name)}${p.me ? ' <span class="n">(you)</span>' : ''}</span><span class="n">${bikeById(p.bike).name} · #${p.number}</span></li>`)
          .join('')
      : '<li class="empty">Just you so far.</li>';
  }

  // ---------------------------------------------------------- HUD
  hud(time, speedKmh, rep) {
    this.el.hTime.textContent = fmtTime(time);
    const s = Math.round(speedKmh);
    if (s !== this.lastSpeed) {
      this.lastSpeed = s;
      this.el.hSpeed.textContent = String(s);
      const on = Math.round((Math.min(110, s) / 110) * this.ticks.length);
      this.ticks.forEach((t, i) => (t.className = i < on ? (i > this.ticks.length * 0.78 ? 'hot' : 'on') : ''));
    }
    this.el.hRep.textContent = rep.toLocaleString('en-US');
  }

  setCp(text) {
    this.el.hCp.textContent = text;
  }

  split(delta) {
    const el = this.el.hSplit;
    if (delta == null) {
      el.className = 'split mono';
      return;
    }
    el.textContent = `${fmtDelta(delta)} vs best`;
    el.className = `split mono show ${delta <= 0 ? 'fast' : 'slow'}`;
    clearTimeout(this._st);
    this._st = setTimeout(() => (el.className = `split mono ${delta <= 0 ? 'fast' : 'slow'}`), 4000);
  }

  banner(html, ms = 1800) {
    const b = this.el.banner;
    b.innerHTML = html;
    b.classList.add('show');
    clearTimeout(this._bt);
    this._bt = setTimeout(() => b.classList.remove('show'), ms);
  }

  chain(score, state) {
    const box = this.el.hChain;
    if (state === 'bank' || state === 'lost') {
      box.classList.add(state === 'bank' ? 'banked' : 'lost');
      clearTimeout(this._ct);
      this._ct = setTimeout(() => {
        box.hidden = true;
        box.classList.remove('banked', 'lost');
      }, 1100);
      return;
    }
    if (!score.chain.length) return;
    clearTimeout(this._ct);
    box.classList.remove('banked', 'lost');
    box.hidden = false;
    this.el.hChainPts.textContent = Math.round(score.chainPts).toLocaleString('en-US');
    this.el.hMult.textContent = `×${score.mult}`;
    this.el.hTricks.innerHTML = score.chain
      .slice(-5)
      .map((c) => `<li>${esc(c.name)}<small>+${c.pts}</small></li>`)
      .join('');
  }

  chainTimer(score) {
    if (score.chain.length) this.el.hChainBar.style.width = `${Math.max(0, score.timer / 4.5) * 100}%`;
  }

  feed(html) {
    const li = document.createElement('li');
    li.innerHTML = html;
    this.el.hFeed.prepend(li);
    while (this.el.hFeed.children.length > 5) this.el.hFeed.lastChild.remove();
    setTimeout(() => li.remove(), 6200);
  }

  chat(name, color, text, { hud = true } = {}) {
    const html = `<b style="color:${KITS[color % KITS.length].a}">${esc(name)}</b> ${esc(text)}`;
    if (hud) {
      // stays on screen while riding; older lines dim instead of vanishing
      const li = document.createElement('li');
      li.innerHTML = html;
      if (hud === 'old') li.className = 'old';
      else setTimeout(() => li.classList.add('old'), 30000);
      this.el.hChat.appendChild(li);
      while (this.el.hChat.children.length > 6) this.el.hChat.firstChild.remove();
    }
    // the menu keeps a scrollable log; follow it unless scrolled back
    const log = this.el.menuChat;
    log.querySelector('.sys')?.remove();
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    const li = document.createElement('li');
    li.innerHTML = html;
    log.appendChild(li);
    while (log.children.length > 60) log.firstChild.remove();
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  // earlier messages, shown in the menu log when joining
  chatHistory(list, isPublic) {
    const log = this.el.menuChat;
    log.innerHTML = '';
    this.el.hChat.innerHTML = '';
    list.forEach((m, i) => this.chat(m.name, m.color, m.text, { hud: i >= list.length - 4 ? 'old' : false }));
    if (!list.length) log.innerHTML = `<li class="sys">Nobody's said anything yet${isPublic ? '' : ' in this room'}.</li>`;
    this.el.chatScope.textContent = isPublic ? 'everyone on the hill' : 'this room';
    log.scrollTop = log.scrollHeight;
  }

  setOnline(n) {
    this.el.onlineAll.textContent = n == null ? '—' : n.toLocaleString('en-US');
    this.el.onlineLabel.textContent = n === 1 ? 'rider online' : 'riders online';
  }

  showUpdate(onRefresh) {
    const u = this.el.update;
    if (!u.hidden || this.updateDismissed) return;
    u.hidden = false;
    this.el.btnUpdate.onclick = onRefresh;
    this.el.btnUpdateX.onclick = () => {
      u.hidden = true;
      this.updateDismissed = true;
    };
  }

  showBail(reason) {
    this.el.bailReason.textContent = reason;
    this.el.bail.hidden = false;
  }

  hideBail() {
    this.el.bail.hidden = true;
  }

  showFinish({ time, best, prevBest, splits, bestSplits, rep, pos, bails }) {
    this.el.fTime.textContent = fmtTime(time, 3);
    const note = this.el.fNote;
    if (prevBest == null) {
      note.textContent = 'First clean run on this line';
      note.className = 'mono note best';
    } else if (time < prevBest) {
      note.textContent = `New personal best · ${fmtDelta(time - prevBest)}`;
      note.className = 'mono note best';
    } else {
      note.textContent = `Personal best ${fmtTime(prevBest)} · ${fmtDelta(time - prevBest)}`;
      note.className = 'mono note';
    }
    const rows = splits.map((s, i) => {
      const b = bestSplits?.[i];
      const d = b != null ? s - b : null;
      const label = i === splits.length - 1 ? 'Finish' : `Gate ${i + 1}`;
      return `<tr><td>${label}</td><td>${fmtTime(s)}</td><td class="${d == null ? '' : d <= 0 ? 'fast' : 'slow'}">${d == null ? '' : fmtDelta(d)}</td></tr>`;
    });
    this.el.fSplits.innerHTML = rows.join('');
    this.el.fRep.textContent = rep.toLocaleString('en-US');
    this.el.fPos.textContent = pos ? `P${pos}` : '—';
    this.el.fBails.textContent = String(bails);
    void best;
  }
}
