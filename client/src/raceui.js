// Tab leaderboard, challenge pop-ups, race countdown and result panel.
// Plain DOM; main.js wires it to the network.
import { KITS } from './bikeview.js';
import { bikeById } from './bikes.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const el = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstChild;
};

export class RaceUI {
  constructor(maps) {
    this.maps = maps;
    this.mapName = (id) => maps.find((m) => m.id === id)?.name ?? id;

    this.lb = el(`
      <div class="lb" hidden>
        <div class="lb-card">
          <header class="lb-head">
            <h2>Riders</h2>
            <span class="mono lb-count"></span>
            <span class="mono lb-hint">Click a rider to challenge them · <kbd>Tab</kbd> to close</span>
          </header>
          <div class="lb-scroll">
            <table class="lb-table mono">
              <thead><tr><th>#</th><th>Rider</th><th>Bike</th><th>Where</th><th class="r">W–L</th></tr></thead>
              <tbody></tbody>
            </table>
          </div>
          <div class="lb-pick" hidden>
            <div class="mono">Challenge <b class="lb-pick-name"></b> to a race on</div>
            <div class="lb-maps"></div>
            <button class="lb-cancel mono" type="button">Cancel</button>
          </div>
        </div>
      </div>`);
    this.chal = el(`
      <div class="chal" hidden>
        <div class="chal-top"><i class="sw"></i><span><b class="chal-name"></b> challenges you to a race</span></div>
        <div class="mono chal-sub"></div>
        <div class="mono chal-vote">Your map vote <small>(if it differs, a coin decides)</small></div>
        <div class="chal-maps"></div>
        <div class="chal-btns"><button class="chal-yes" type="button">Accept</button><button class="chal-no mono" type="button">Decline</button></div>
        <i class="chal-timer"><i></i></i>
      </div>`);
    this.toastEl = el(`<div class="toast mono" hidden></div>`);
    this.countEl = el(`<div class="race-count" hidden></div>`);
    this.panel = el(`
      <div class="race-panel" hidden>
        <div class="mono race-panel-kicker"></div>
        <h2 class="race-panel-title"></h2>
        <div class="mono race-panel-sub"></div>
        <div class="race-panel-btns"></div>
      </div>`);
    for (const e of [this.lb, this.chal, this.toastEl, this.countEl, this.panel]) document.body.appendChild(e);

    this.lb.addEventListener('mousedown', (e) => {
      if (e.target === this.lb) this.close();
    });
    this.lb.querySelector('.lb-cancel').onclick = () => this._pick(null);
    this.lb.querySelector('tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr || tr.classList.contains('me') || tr.classList.contains('busy')) return;
      this._pick(this.list.find((r) => String(r.id) === tr.dataset.id));
    });
    this.list = [];
    this.myId = null;
  }

  // ------------------------------------------------------------ leaderboard
  get isOpen() {
    return !this.lb.hidden;
  }

  open() {
    this.lb.hidden = false;
    this._pick(null);
  }

  close() {
    this.lb.hidden = true;
  }

  // onChallenge(rider, mapId)
  setBoard(list, myId, onChallenge) {
    this.list = list;
    this.myId = myId;
    this.onChallenge = onChallenge;
    this.lb.querySelector('.lb-count').textContent = `${list.length} online`;
    const where = (r) =>
      r.where === 'race' ? '<span class="lb-racing">Racing</span>' : `${esc(this.mapName(r.map))} · ${r.where === 'public' ? 'public' : r.where === 'raced' ? 'race room' : 'private'}`;
    const html = list.length
      ? list
          .map(
            (r, i) =>
              `<tr data-id="${r.id}" class="${r.id === myId ? 'me' : r.where === 'race' ? 'busy' : ''}">` +
              `<td class="pos">${String(i + 1).padStart(2, '0')}</td>` +
              `<td><i class="sw" style="background:${KITS[r.color % KITS.length].a}"></i>${esc(r.name)} <span class="n">#${r.number}</span>${r.id === myId ? ' <span class="n">(you)</span>' : ''}</td>` +
              `<td>${esc(bikeById(r.bike).name)}</td><td>${where(r)}</td><td class="r"><b>${r.w}</b>–${r.l}</td></tr>`,
          )
          .join('')
      : `<tr><td colspan="5" class="empty">${myId == null ? 'Offline · races need the server.' : 'Nobody online.'}</td></tr>`;
    // only touch the table when something changed, so rows stay put under the mouse
    if (html !== this.html && !this.picking) {
      this.html = html;
      this.lb.querySelector('tbody').innerHTML = html;
    }
  }

  _pick(rider) {
    const pick = this.lb.querySelector('.lb-pick');
    this.picking = rider;
    pick.hidden = !rider;
    if (!rider) return;
    pick.querySelector('.lb-pick-name').textContent = rider.name;
    const box = pick.querySelector('.lb-maps');
    box.innerHTML = '';
    for (const m of this.maps) {
      const b = el(`<button type="button" class="mono">${esc(m.name)}</button>`);
      b.onclick = () => {
        this.onChallenge?.(rider, m.id);
        this._pick(null);
        this.close();
      };
      box.appendChild(b);
    }
  }

  // ------------------------------------------------------------ incoming
  // onAnswer(accept, mapId)
  showChallenge(c, onAnswer) {
    this.chalId = c.id;
    const ch = this.chal;
    ch.querySelector('.sw').style.background = KITS[c.from.color % KITS.length].a;
    ch.querySelector('.chal-name').textContent = c.from.name;
    ch.querySelector('.chal-sub').innerHTML = `on <b>${esc(this.mapName(c.map))}</b> · ${esc(bikeById(c.from.bike).name)} · record ${c.w}–${c.l}`;
    let vote = c.map;
    const box = ch.querySelector('.chal-maps');
    box.innerHTML = '';
    for (const m of this.maps) {
      const b = el(`<button type="button" class="mono">${esc(m.name)}</button>`);
      b.setAttribute('aria-pressed', String(m.id === vote));
      b.onclick = () => {
        vote = m.id;
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      };
      box.appendChild(b);
    }
    const done = (accept) => {
      this.hideChallenge(c.id);
      onAnswer(accept, vote);
    };
    ch.querySelector('.chal-yes').onclick = () => done(true);
    ch.querySelector('.chal-no').onclick = () => done(false);
    const bar = ch.querySelector('.chal-timer i');
    bar.style.transition = 'none';
    bar.style.width = '100%';
    ch.hidden = false;
    requestAnimationFrame(() => {
      bar.style.transition = `width ${c.ms / 1000}s linear`;
      bar.style.width = '0%';
    });
  }

  hideChallenge(id) {
    if (id == null || id === this.chalId) this.chal.hidden = true;
  }

  // ------------------------------------------------------------ messages
  hideToast() {
    clearTimeout(this.toastTimer);
    this.toastEl.hidden = true;
  }

  toast(html, ms = 3500) {
    const t = this.toastEl;
    t.innerHTML = html;
    t.hidden = false;
    t.classList.remove('in');
    void t.offsetWidth;
    t.classList.add('in');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  // big 3-2-1 in the middle of the screen; go() shows GO
  countdown(ms) {
    clearInterval(this.countTimer);
    const end = performance.now() + ms;
    const tick = () => {
      const left = Math.ceil((end - performance.now()) / 1000);
      if (left <= 0) return clearInterval(this.countTimer);
      this._count(String(Math.min(3, left)), left > 3 ? 'ready' : '');
    };
    tick();
    this.countTimer = setInterval(tick, 100);
  }

  go() {
    clearInterval(this.countTimer);
    this._count('Go', 'go');
    setTimeout(() => (this.countEl.hidden = true), 900);
  }

  _count(text, cls) {
    const c = this.countEl;
    if (c.textContent === text && !c.hidden) return;
    c.textContent = text;
    c.className = `race-count ${cls}`;
    c.hidden = false;
    void c.offsetWidth;
    c.classList.add('pop');
  }

  hideCount() {
    clearInterval(this.countTimer);
    this.countEl.hidden = true;
  }

  // ------------------------------------------------------------ race panel
  // buttons: [{ label, onClick, primary }]
  showPanel({ kicker, title, sub, buttons = [], tone = '' }) {
    const p = this.panel;
    p.className = `race-panel ${tone}`;
    p.querySelector('.race-panel-kicker').textContent = kicker || '';
    p.querySelector('.race-panel-title').textContent = title;
    p.querySelector('.race-panel-sub').innerHTML = sub || '';
    const box = p.querySelector('.race-panel-btns');
    box.innerHTML = '';
    for (const b of buttons) {
      const x = el(`<button type="button" class="${b.primary ? 'primary' : 'mono'}">${esc(b.label)}</button>`);
      x.onclick = b.onClick;
      box.appendChild(x);
    }
    p.hidden = false;
  }

  hidePanel() {
    this.panel.hidden = true;
  }
}
