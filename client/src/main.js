import './style.css';
import * as THREE from 'three';
import { Track } from './track.js';
import { buildTerrain, buildBackdrop, buildTape } from './terrain.js';
import { loadAssets, buildProps, buildStructures, wind, setPropQuality, loadBike, tintEnv, parkFx } from './assets.js';
import { TIERS, guessTier } from './quality.js';
import { BikeView, KITS } from './bikeview.js';
import { BIKES, bikeById } from './bikes.js';
import { BikePhysics } from './physics.js';
import { ChaseCam, CAM_MODES } from './camera.js';
import { buildSky, followSun, setLook, HAZE } from './sky.js';
import { MAPS, mapOf, mapById, seedFor } from './maps.js';
import { Dust, ContactShadow } from './fx.js';
import { EngineAudio } from './audio.js';
import { Input } from './input.js';
import { Net } from './net.js';
import { encodeState } from './wire.js';
import { BUILD } from './build.js';
import { Tags } from './tags.js';
import { RaceUI } from './raceui.js';
import { Score } from './score.js';
import { UI, fmtTime } from './ui.js';

// ------------------------------------------------------------------ setup
const ui = new UI();
const params = new URLSearchParams(location.search);
const ROOM_ASKED = (params.get('room') || 'public').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'public';
// race rooms are joined by ticket from a challenge, never from a link
const ROOM = ROOM_ASKED.startsWith('race-') ? 'public' : ROOM_ASKED;

const store = {
  get: (k, d) => {
    try {
      const v = localStorage.getItem(`rl:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(`rl:${k}`, JSON.stringify(v));
    } catch {}
  },
};

// graphics tier: 'auto' (measured) or a fixed index into TIERS
const gfx = { mode: store.get('gfx', 'auto'), tier: 3, gpu: '' };
{
  const g = guessTier();
  gfx.gpu = g.gpu;
  gfx.tier = gfx.mode === 'auto' ? store.get('gfxAuto', g.tier) : gfx.mode;
  gfx.tier = Math.max(0, Math.min(TIERS.length - 1, gfx.tier | 0));
}

const canvas = document.getElementById('gl');
// MSAA is fixed when the context is made, so it follows the tier at load
const renderer = new THREE.WebGLRenderer({ canvas, antialias: TIERS[gfx.tier].msaa, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = HAZE.clone();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 5000);
const skyParts = buildSky(scene);
const { sun } = skyParts;
const dust = new Dust(scene);
dust.setViewport(innerHeight);
const audio = new EngineAudio();
const input = new Input();

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  dust.setViewport(innerHeight);
});


const me = {
  name: store.get('name', `Rider ${Math.floor(Math.random() * 90 + 10)}`),
  number: store.get('num', Math.floor(Math.random() * 98 + 2)),
  kit: store.get('kit', Math.floor(Math.random() * KITS.length)),
  bike: bikeById(store.get('bike', 'ridge')).id,
};

// Resolution follows the frame rate: on slower GPUs the render scale eases
// down (never below 80% of the screen's CSS pixels) instead of stuttering,
// and creeps back up when there's headroom. The level found is remembered.
const res = {
  max: Math.min(devicePixelRatio, TIERS[gfx.tier].resMax),
  min: Math.min(devicePixelRatio, 1) * TIERS[gfx.tier].resMin,
  slow: 0, // consecutive slow windows at the lowest scale
  scale: 0,
  t: 0,
  frames: 0,
  ms: 0,
  good: 0,
  ceiling: Infinity,
  ceilingT: 0,
};
res.scale = Math.max(res.min, Math.min(res.max, store.get('res', res.max)));
renderer.setPixelRatio(res.scale);
// F toggles a small frame-rate readout (frame rate, worst frame, render scale)
const fps = { el: document.createElement('div'), t: 0, n: 0, worst: 0 };
fps.el.className = 'fps';
fps.el.hidden = !store.get('fps', false);
document.body.append(fps.el);
function updateFps(rawDt) {
  fps.t += rawDt;
  fps.n++;
  fps.worst = Math.max(fps.worst, rawDt);
  if (fps.t < 0.5) return;
  if (!fps.el.hidden) {
    fps.el.textContent = `${Math.round(fps.n / fps.t)} fps · worst ${Math.round(fps.worst * 1000)} ms · ${Math.round(res.scale * 100)}% res · ${TIERS[gfx.tier].name}`;
  }
  fps.t = fps.n = fps.worst = 0;
}

function adaptResolution(rawDt, active) {
  if (!active || rawDt > 0.25) return; // tab switches and loading hitches don't count
  res.frames++;
  res.ms += rawDt * 1000;
  res.t += rawDt;
  if (res.ceilingT > 0 && (res.ceilingT -= rawDt) <= 0) res.ceiling = Infinity;
  if (res.t < 1.2) return;
  const avg = res.ms / res.frames;
  res.t = res.ms = res.frames = 0;
  let next = res.scale;
  if (avg > 19.5) {
    // already at this tier's lowest scale: in Auto, drop a graphics tier
    if (res.scale <= res.min + 0.01 && gfx.mode === 'auto' && gfx.tier > 0) {
      if (++res.slow >= 2) {
        res.slow = 0;
        applyTier(gfx.tier - 1);
        store.set('gfxAuto', gfx.tier);
      }
      return;
    }
    next = Math.max(res.min, res.scale * (avg > 28 ? 0.82 : 0.9));
    res.ceiling = res.scale;
    res.ceilingT = 30;
    res.good = 0;
  } else if (avg < 17.4 && (res.slow = 0, ++res.good >= 5)) {
    next = Math.min(res.max, res.scale * 1.08, res.ceiling * 0.999);
    res.good = 0;
  }
  if (Math.abs(next - res.scale) > 0.01) {
    res.scale = next;
    renderer.setPixelRatio(next);
    store.set('res', Math.round(next * 100) / 100);
  }
}

// Apply a graphics tier live (MSAA alone waits for the next page load).
const contactShadows = new Map(); // view -> ContactShadow, used without shadow maps
function applyTier(t) {
  gfx.tier = Math.max(0, Math.min(TIERS.length - 1, t));
  const T = TIERS[gfx.tier];
  res.max = Math.min(devicePixelRatio, T.resMax);
  res.min = Math.min(devicePixelRatio, 1) * T.resMin;
  res.ceiling = Infinity;
  const scale = Math.max(res.min, Math.min(res.max, res.scale));
  if (scale !== res.scale) {
    res.scale = scale;
    renderer.setPixelRatio(scale);
  }
  if (renderer.shadowMap.enabled !== T.shadows) {
    renderer.shadowMap.enabled = T.shadows;
    scene.traverse((o) => {
      if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true;
    });
  }
  sun.castShadow = T.shadows;
  if (sun.shadow.mapSize.x !== T.shadowSize) {
    sun.shadow.mapSize.set(T.shadowSize, T.shadowSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  const S = T.shadowBox;
  Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S });
  sun.shadow.camera.updateProjectionMatrix();
  scene.fog.far = T.fog;
  setPropQuality({ range: T.range, grass: T.grass, fog: T.fog, shadowNear: S - 6, shadows: T.shadows });
  if (world[0]) world[0].userData.range = T.range;
  if (ui.el.gfxName) ui.el.gfxName.textContent = gfx.mode === 'auto' ? `Auto · ${T.name}` : T.name;
}

// ------------------------------------------------------------------ state
let assets;
let track;
let world = [];
let phys;
let view;
let cam;
let mode = 'loading';
let seed = null;
const score = new Score((ev, d) => onScore(ev, d));
const run = { started: false, t: 0, next: 0, splits: [], bails: 0, finished: false, finishT: 0 };
let bailTimer = 0;
let lastBailReason = '';
let board = [];
const remotes = new Map();
let sendAcc = 0;
let soundOn = store.get('sound', true);
const style = { drift: 0, flat: 0, wheelie: 0, wall: 0 };

// ------------------------------------------------------------------ net
const net = new Net(ROOM, {
  welcome(m) {
    board = m.board || [];
    for (const p of m.players) addRemote(p);
    ui.setBoard(board, me.name);
    refreshRiders();
    netLabel();
    ui.chatHistory(m.chat || [], m.public);
    ui.el.menuChatIn.disabled = false;
    ui.el.menuChatIn.placeholder = 'Say something, Enter to send';
    ui.setOnline(m.online);
    checkBuild(m.build);
    if (m.seed !== seed) setSeed(m.seed);
    if (race && m.race) raceWelcome(m.race);
  },
  who(m) {
    raceUI.setBoard(m.list, net.id, (rider, map) => net.send({ t: 'challenge', to: rider.id, map }));
  },
  challenged(m) {
    audio.blip();
    raceUI.showChallenge(m, (accept, map) => net.send({ t: 'answer', id: m.id, accept, map }));
  },
  challengeSent(m) {
    raceUI.toast(`Challenge sent to <b>${esc(m.name)}</b> · ${esc(mapById(m.map).name)} · waiting for an answer`, 6000);
  },
  challengeEnd(m) {
    if (!m.mine) {
      raceUI.hideChallenge(m.id);
      if (m.why === 'gone') raceUI.toast(`<b>${esc(m.name)}</b> withdrew the challenge`);
      return;
    }
    const why = { declined: 'declined', expired: "didn't answer", busy: 'is in a race right now', gone: 'left' }[m.why];
    if (why) raceUI.toast(`<b>${esc(m.name || 'They')}</b> ${why}`);
  },
  race(m) {
    enterRace(m);
  },
  raceCountdown(m) {
    if (!race) return;
    race.state = 'countdown';
    raceHold();
    raceUI.hideToast();
    raceUI.countdown(m.ms);
  },
  raceGo() {
    if (!race) return;
    race.state = 'running';
    raceLock = false;
    raceUI.go();
    audio.blip();
  },
  raceResult(m) {
    if (!race) return;
    race.state = 'done';
    race.result = m;
    race.won = m.wt === race.ticket;
    raceLock = false;
    raceUI.hideCount();
    if (run.finished || mode !== 'ride' || m.forfeit) showRaceResult();
    else raceUI.toast(`<b>${esc(m.winner)}</b> won · ${fmtTime(m.time, 3)} · finish your run`, 5000);
  },
  raceTime(m) {
    if (!race?.result) return;
    race.oppTime = m.time;
    if (!raceUI.panel.hidden) showRaceResult();
  },
  raceEnd(m) {
    const why = { noshow: 'Your opponent never showed up', timeout: 'Nobody finished in time', void: 'Race called off', gone: 'That race is over' }[m.why] || 'Race over';
    raceUI.toast(why, 4500);
    leaveRace();
  },
  online(m) {
    ui.setOnline(m.n);
  },
  join(m) {
    addRemote(m.player);
    refreshRiders();
    if (mode === 'ride') ui.feed(`<b>${esc(m.player.name)}</b> dropped in`);
  },
  update(m) {
    const r = remotes.get(m.player.id);
    if (!r) return;
    const kitChanged = r.info.color !== m.player.color || r.info.number !== m.player.number;
    const bikeChanged = r.info.bike !== m.player.bike;
    r.info = m.player;
    if (bikeChanged) swapRemoteBike(m.player.id);
    else if (kitChanged) r.view.setKit(m.player.color, m.player.number);
    refreshRiders();
  },
  leave(m) {
    const r = remotes.get(m.id);
    if (r) {
      dropView(r.view);
      remotes.delete(m.id);
      refreshRiders();
    }
  },
  snap(m) {
    const now = performance.now();
    for (const [id, p, q, a, r, z, ts] of m.s) {
      const rem = remotes.get(id);
      if (!rem) continue;
      // Place each state on the sender's own clock: packets arrive bunched
      // and uneven, but they were recorded at a steady rate. The offset is
      // the quickest delivery seen, relaxed slowly in case latency grows.
      let t = now;
      if (ts) {
        const last = rem.buf[rem.buf.length - 1];
        if (last && last.ts >= ts) continue; // duplicate or out of order
        const off = now - ts;
        rem.off = rem.off === undefined ? off : Math.min(off, rem.off + 0.4);
        t = ts + rem.off;
      }
      rem.buf.push({ t, ts, p, q, a, r, z });
      if (rem.buf.length > 30) rem.buf.shift();
    }
  },
  board(m) {
    board = m.board;
    ui.setBoard(board, me.name);
    if (m.finish && m.finish.name !== me.name && mode !== 'menu') ui.feed(`<b>${esc(m.finish.name)}</b> finished · ${fmtTime(m.finish.time)}`);
  },
  chat(m) {
    if (m.id === net.id) return; // already shown when sent
    ui.chat(m.name, m.color, m.text);
  },
  event(m) {
    if (mode === 'ride') ui.feed(`<b>${esc(m.name)}</b> ${esc(m.text)}`);
  },
  vote(m) {
    if (m.expired) return ui.feed('New-track vote expired');
    const what = m.seed != null ? `${mapOf(m.seed).name} · ${Track.nameFor(m.seed)}` : 'a new track';
    ui.feed(`<b>${esc(m.by)}</b> wants ${what} · ${m.votes}/${m.need}`);
    ui.el.roomLabel.textContent = `New-track vote ${m.votes}/${m.need}`;
  },
  seed(m) {
    board = m.board || [];
    ui.setBoard(board, me.name);
    setSeed(m.seed);
    ui.banner(`${track.map.name}<small>${esc(track.name)} · No. ${track.number}</small>`, 2600);
  },
  full() {
    ui.setNet(false, 'Room is full (16). Try another room.');
  },
  status(online) {
    netLabel();
    if (!online) ui.setOnline(null);
    ui.el.menuChatIn.disabled = !online;
    ui.el.menuChatIn.placeholder = online ? 'Say something, Enter to send' : 'Offline · chat needs the server';
    if (!online) for (const id of [...remotes.keys()]) net.h.leave({ id });
  },
});

// ------------------------------------------------------------------ chat + updates
function sendChat(text) {
  text = text.trim();
  if (!text || !net.online) return;
  net.send({ t: 'chat', text });
  ui.chat(me.name, me.kit, text);
}

// The riding chat bar: while it has focus the keys type instead of ride (the
// bike rolls on); clicking it works too, and clicking away hands control back.
ui.el.chatIn.addEventListener('focus', () => {
  ui.el.hChat.classList.add('open');
  input.enabled = false;
  ui.el.chatIn.placeholder = net.online ? 'Say something · Enter to send · Esc to ride' : 'Offline · chat needs the server';
});
ui.el.chatIn.addEventListener('blur', () => {
  ui.el.hChat.classList.remove('open');
  ui.el.chatIn.placeholder = 'Enter to chat';
  if (mode === 'ride') input.enabled = true;
});

ui.el.menuChatIn.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  sendChat(ui.el.menuChatIn.value);
  ui.el.menuChatIn.value = '';
});

// A page left open across a deploy reconnects to the new server, which says
// which build it ships: if that isn't this page's, offer a refresh. Pages
// without a connection ask now and then.
function checkBuild(build) {
  if (!build || BUILD === 'dev' || build === BUILD) return;
  ui.showUpdate(() => location.reload());
}
setInterval(() => {
  if (net.online || document.hidden) return;
  fetch('/version', { cache: 'no-store' })
    .then((r) => r.json())
    .then((v) => checkBuild(v.build))
    .catch(() => {});
}, 5 * 60 * 1000);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function netLabel() {
  const n = remotes.size + 1;
  if (race) ui.setNet(net.online, `Race vs ${race.vs} · ${mapById(race.map).name}`);
  else if (net.online) ui.setNet(true, `${ROOM === 'public' ? 'Public room' : `Room ${ROOM}`} · ${n} rider${n > 1 ? 's' : ''}`);
  else ui.setNet(false, 'Offline · riding solo');
  ui.el.btnInvite.textContent = ROOM === 'public' ? 'Private room' : 'Copy invite';
  ui.el.mastRoom.textContent = ROOM === 'public' ? 'Open practice' : `Room ${ROOM}`;
}

function refreshRiders() {
  const list = [{ ...me, color: me.kit, me: true }, ...[...remotes.values()].map((r) => r.info)];
  ui.setRiders(list);
  netLabel();
}

function makeView(info) {
  const v = new BikeView(assets, { kit: info.color, number: info.number, bike: info.bike });
  v.ground = (x, z) => track?.groundAt(x, z) ?? 0;
  scene.add(v.root);
  return v;
}

function dropView(v) {
  contactShadows.get(v)?.dispose();
  contactShadows.delete(v);
  v.dispose();
}

function addRemote(info) {
  if (remotes.has(info.id) || !assets) return;
  const v = makeView(info);
  v.root.visible = false;
  remotes.set(info.id, { info, view: v, buf: [], z: 0 });
  if (v.bikeId !== bikeById(info.bike).id) swapRemoteBike(info.id);
}

// a rider brought a bike we haven't downloaded yet, or switched bikes
async function swapRemoteBike(id) {
  const want = bikeById(remotes.get(id)?.info.bike).id;
  await loadBike(assets, want).catch(() => null);
  const r = remotes.get(id);
  if (!r || bikeById(r.info.bike).id !== want || r.view.bikeId === want || r.view.tumble) return;
  const vis = r.view.root.visible;
  dropView(r.view);
  r.view = makeView(r.info);
  r.view.root.visible = vis;
}

async function setMyBike(id) {
  const spec = bikeById(id);
  me.bike = spec.id;
  store.set('bike', spec.id);
  ui.bikeBusy(true);
  await loadBike(assets, spec.id).catch(() => null);
  ui.bikeBusy(false);
  if (!assets.bikes[spec.id]) {
    // download failed: stay on the bike we have
    me.bike = view.bikeId;
    store.set('bike', me.bike);
    ui.pickBike(me.bike);
    return;
  }
  if (me.bike !== spec.id) return;
  if (view.tumble) view.endTumble();
  dropView(view);
  view = makeView({ color: me.kit, number: me.number, bike: me.bike });
  phys?.setBike(spec);
  audio.setVoice(spec.sound);
  sayHello();
  refreshRiders();
}

function sayHello() {
  net.setHello(me.name, me.kit, me.number, me.bike);
}

// ------------------------------------------------------------------ world
function setSeed(s) {
  seed = s >>> 0;
  for (const o of world) {
    o.removeFromParent();
    o.traverse?.((c) => {
      if (c.isMesh && c.parent?.name === 'terrain') c.geometry.dispose();
      if (c.isInstancedMesh) c.dispose();
    });
  }
  track = new Track(seed);
  const look = track.map.look;
  setLook(skyParts, look, scene);
  tintEnv(assets.env, look.tint);
  dust.setColors(look.dust, look.spray);
  world = [
    buildTerrain(track, scene),
    buildBackdrop(track, scene),
    buildTape(track, scene),
    buildProps(track, assets.env, scene),
    buildStructures(track, assets.env, scene),
  ];
  world[0].userData.range = TIERS[gfx.tier].range;
  phys = new BikePhysics(track, bikeById(view?.bikeId || me.bike));
  cam = new ChaseCam(camera, track);
  for (const r of remotes.values()) r.view.ground = (x, z) => track.groundAt(x, z);
  if (view) view.ground = (x, z) => track.groundAt(x, z);
  ui.setTrack(track);
  restartRun();
  if (mode === 'ride' || mode === 'paused' || mode === 'finished') {
    mode = 'ride';
    ui.show('hud');
  }
}

function restartRun() {
  if (view?.tumble) view.endTumble();
  phys.reset(2);
  Object.assign(run, { started: false, t: 0, next: 0, splits: [], bails: 0, finished: false, finishT: 0 });
  score.reset();
  bailTimer = 0;
  ui.hideBail();
  ui.setCp('Start');
  ui.split(null);
  ui.el.hChain.hidden = true;
  cam?.snap(phys);
}

function respawn() {
  let z = Math.max(2, Math.min(track.finishZ - 5, phys.pos.z - 4));
  // never drop riders back onto a jump face or a drop lip
  for (const f of track.features) if (z > f.z0 - 6 && z < f.z0 + f.len) z = Math.max(2, f.z0 - 14);
  if (view.tumble) view.endTumble();
  phys.reset(z);
  bailTimer = 0;
  ui.hideBail();
  cam.snap(phys);
}

function bestFor(s) {
  return store.get(`best:${s}`, null);
}

// ------------------------------------------------------------------ scoring / events
function onScore(ev, d) {
  if (ev === 'add') ui.chain(score, 'add');
  else if (ev === 'bank') {
    ui.chain(score, 'bank');
    if (d.banked >= 1500) net.send({ t: 'event', text: `banked a ${d.banked.toLocaleString('en-US')} rep line` });
  } else if (ev === 'lost') ui.chain(score, 'lost');
}

function handleEvents() {
  for (const e of phys.events) {
    if (e.type === 'land') {
      const tricks = score.land(e);
      // little skips over bumps shouldn't rattle the camera
      const hop = e.air < 0.3;
      cam.kick(e.impact * (hop ? 0.25 : 0.9));
      if (!hop || e.impact > 0.3) audio.thud(0.4 + e.impact);
      if (e.impact > 0.25) dust.burst(phys.pos, 14 + Math.round(e.impact * 20), 2 + e.impact * 3);
      const big = tricks.find(([n, p]) => p >= 650);
      if (big) net.send({ t: 'event', text: `landed a ${big[0].toLowerCase()}` });
    } else if (e.type === 'bail') {
      run.bails++;
      lastBailReason = e.reason;
      score.bail();
      view.startTumble(e.vel, scene);
      dust.burst(e.pos, 30, 3.5);
      cam.kick(1);
      audio.thud(1.3);
      ui.showBail(e.reason);
      bailTimer = 2.4;
    } else if (e.type === 'hop') {
      audio.thud(0.2);
    } else if (e.type === 'foam') {
      // tricks into the pit still count; there's just nothing to crash on
      score.land({ trick: e.trick, air: e.air, sketch: 0.2 });
      parkFx.splash(phys.pos, e.speed);
      audio.thud(0.25);
      cam.kick(0.3);
    } else if (e.type === 'foamOut') {
      // lifted out onto the run-out, rolling
      phys.reset(e.exitZ);
      phys.vel.set(Math.sin(phys.yaw), 0, Math.cos(phys.yaw)).multiplyScalar(6);
      cam.snap(phys);
    }
  }
  phys.events.length = 0;
}

function styleBonuses(dt) {
  if (phys.bailed) return;
  const sp = phys.speed;
  if (sp > 11 && track.nearest(phys.pos.x, phys.pos.z) < 0.75) score.addCooled('near', 1.2, 'Close call', 90);
  if (phys.grounded && phys.slip > 0.45 && sp > 8) style.drift += dt;
  else if (style.drift > 0) {
    if (style.drift > 0.7) score.add('Drift', Math.round(60 + style.drift * 90));
    style.drift = 0;
  }
  if (phys.grounded && phys.wheelie > 0.3) style.wheelie += dt;
  else if (style.wheelie > 0) {
    if (style.wheelie > 1.2) score.add(`Wheelie ${style.wheelie.toFixed(1)}s`, Math.round(40 + style.wheelie * 55));
    style.wheelie = 0;
  }
  // riding high on a bike park wall
  if (track.layout && phys.grounded && sp > 7) {
    const w = track.wallAt(phys.pos.z);
    if (w && track.wallH(phys.pos.z, track.trailDist(phys.pos.x, phys.pos.z), w) > 1.1) style.wall += dt;
    else if (style.wall > 0) {
      if (style.wall > 0.6) score.add('Wall ride', Math.round(80 + style.wall * 110));
      style.wall = 0;
    }
  }
  if (sp > 22) style.flat += dt;
  else style.flat = 0;
  if (style.flat > 2.5) {
    score.addCooled('flat', 12, 'Flat out', 120);
    style.flat = 0;
  }
}

function checkGates() {
  const z = phys.pos.z;
  const startZ = track.gates[0].z;
  if (!run.started && z > startZ) {
    run.started = true;
    run.t = 0;
    audio.blip();
  }
  if (!run.started || run.finished) return;
  const gates = track.gates.slice(1);
  const g = gates[run.next];
  if (!g || z < g.z) return;
  run.splits.push(run.t);
  const best = bestFor(seed);
  const bSplit = best?.splits?.[run.next];
  const delta = bSplit != null ? run.t - bSplit : null;
  ui.split(delta);
  audio.blip();
  run.next++;
  if (g.kind === 'finish') {
    run.finished = true;
    run.finishT = 0;
    const d = delta == null ? '' : `<span class="${delta <= 0 ? 'fast' : 'slow'}"> ${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)}</span>`;
    ui.banner(`Finish<small>${fmtTime(run.t, 3)}${d}</small>`, 2400);
    ui.setCp('Finish');
  } else {
    const d = delta == null ? '' : `<span class="${delta <= 0 ? 'fast' : 'slow'}"> ${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)}</span>`;
    ui.banner(`Gate ${g.index}<small>${fmtTime(run.t)}${d}</small>`);
    ui.setCp(`Gate ${g.index} / ${track.checkpoints.length}`);
  }
}

function finishRun() {
  // bank any open chain so the rep counts
  if (score.chain.length) {
    score.timer = 0;
    score.update(0, true);
  }
  const time = run.t;
  const prev = bestFor(seed);
  const bestTime = prev?.time;
  if (!prev || time < prev.time) store.set(`best:${seed}`, { time, splits: run.splits });
  net.send({ t: 'finish', time, seed, rep: score.total });
  if (race) {
    race.myTime = time;
    if (race.result) showRaceResult();
    else {
      raceUI.showPanel({ kicker: `Race · ${mapById(race.map).name}`, title: 'Finished', sub: `You <b>${fmtTime(time, 3)}</b> · checking the result…` });
      mode = 'finished';
      input.enabled = false;
    }
    return;
  }
  const sorted = [...board.filter((e) => e.name !== me.name || e.time < time), { name: me.name, time }].sort((a, b) => a.time - b.time);
  const pos = sorted.findIndex((e) => e.name === me.name && e.time === Math.min(time, bestTime ?? Infinity)) + 1;
  ui.showFinish({ time, prevBest: bestTime ?? null, splits: run.splits, bestSplits: prev?.splits, rep: score.total, pos, bails: run.bails });
  mode = 'finished';
  ui.show('hud finish');
  input.enabled = false;
  document.getElementById('btnAgain').focus();
}

// ------------------------------------------------------------------ remotes
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
function updateRemotes(dt) {
  const renderT = performance.now() - 110;
  for (const r of remotes.values()) {
    const b = r.buf;
    if (!b.length) continue;
    while (b.length > 2 && b[1].t <= renderT) b.shift();
    const a = b[0];
    const c = b[1] || b[0];
    const k = c.t === a.t ? 1 : Math.max(0, Math.min(1, (renderT - a.t) / (c.t - a.t)));
    const v = r.view;
    v.root.visible = true;
    v.root.position.set(a.p[0] + (c.p[0] - a.p[0]) * k, a.p[1] + (c.p[1] - a.p[1]) * k, a.p[2] + (c.p[2] - a.p[2]) * k);
    _q1.fromArray(a.q);
    _q2.fromArray(c.q);
    v.root.quaternion.slerpQuaternions(_q1, _q2, k);
    r.z = a.z + (c.z - a.z) * k;
    const an = (i) => (a.a[i] ?? 0) + ((c.a[i] ?? 0) - (a.a[i] ?? 0)) * k;
    const rr = c.r || a.r;
    if (rr) {
      v.remoteTumble(rr, scene, dt);
    } else {
      if (v.detached) v.attachRider();
      v.update(dt, {
        steer: an(0), compF: an(1), compR: an(2), throttle: an(3), brake: an(4), preload: an(5),
        superman: an(6), airborne: an(7) > 0.5, pitchRate: an(8), speed: an(9), whip: an(10), wheelie: an(11),
      });
    }
  }
}

function sendState(dt) {
  sendAcc += dt;
  if (sendAcc < 1 / 20 || !net.online) return;
  sendAcc = Math.min(sendAcc - 1 / 20, 1 / 20);
  const root = view.root;
  const a = phys.anim();
  const tr = view.tumbleRider();
  net.sendBin(
    encodeState(
      root.position.toArray(),
      root.quaternion.toArray(),
      [a.steer, a.compF, a.compR, a.throttle, a.brake, a.preload, a.superman, a.airborne ? 1 : 0, a.pitchRate, a.speed, a.whip, a.wheelie],
      tr ? [...tr.position.toArray(), ...tr.quaternion.toArray()] : null,
      performance.now(),
    ),
  );
}

// a new line on a map: solo it loads straight away, in a room it's a vote
function proposeTrack(mapId) {
  const s = seedFor(mapId);
  if (net.online) net.send({ t: 'reroll', seed: s });
  else {
    setSeed(s);
    store.set('offlineSeed', seed);
  }
}

// ------------------------------------------------------------------ menu wiring
function setupMenu() {
  const { inName, inNum, btnRide, btnReroll, btnInvite } = ui.el;
  inName.value = me.name;
  inNum.value = String(me.number);
  inName.addEventListener('change', () => {
    me.name = inName.value.trim().slice(0, 16) || 'Rider';
    inName.value = me.name;
    store.set('name', me.name);
    sayHello();
    refreshRiders();
  });
  inNum.addEventListener('input', () => (inNum.value = inNum.value.replace(/\D/g, '').slice(0, 3)));
  inNum.addEventListener('change', () => {
    me.number = Math.max(0, Math.min(999, parseInt(inNum.value, 10) || 0));
    inNum.value = String(me.number);
    store.set('num', me.number);
    view.setKit(me.kit, me.number);
    sayHello();
  });
  ui.setupBikes(BIKES, me.bike, (id) => setMyBike(id));
  ui.setupKits(me.kit, (k) => {
    me.kit = k;
    store.set('kit', k);
    view.setKit(me.kit, me.number);
    sayHello();
    refreshRiders();
  });
  btnRide.addEventListener('click', startRiding);
  btnReroll.addEventListener('click', () => proposeTrack(track.map.id));
  ui.setupMaps(MAPS, (id) => proposeTrack(id));
  btnInvite.addEventListener('click', async () => {
    if (ROOM === 'public') {
      const id = Math.random().toString(36).slice(2, 7);
      location.search = `?room=${id}`;
      return;
    }
    const url = `${location.origin}${location.pathname}?room=${ROOM}`;
    try {
      await navigator.clipboard.writeText(url);
      btnInvite.textContent = 'Link copied';
    } catch {
      prompt('Share this link', url);
    }
    setTimeout(netLabel, 1800);
  });
  document.querySelectorAll('#pause [data-act]').forEach((b) => b.addEventListener('click', () => pauseAction(b.dataset.act)));
  ui.el.btnAgain.addEventListener('click', () => {
    restartRun();
    resume();
  });
  ui.el.btnFinMenu.addEventListener('click', toMenu);
  ui.el.camName.textContent = CAM_MODES[0];
  ui.el.soundName.textContent = soundOn ? 'On' : 'Off';
}

function startRiding() {
  me.name = ui.el.inName.value.trim().slice(0, 16) || 'Rider';
  store.set('name', me.name);
  sayHello();
  audio.start();
  audio.setVoice(bikeById(me.bike).sound);
  audio.setEnabled(soundOn);
  restartRun();
  resume();
}

function resume() {
  mode = 'ride';
  input.enabled = true;
  ui.show('hud');
  ui.el.chatIn.blur();
}

function toMenu() {
  if (race) return leaveRace();
  mode = 'menu';
  ui.show('menu');
  restartRun();
  audio.setEnabled(false);
}

function pauseAction(act) {
  switch (act) {
    case 'resume':
      resume();
      break;
    case 'reset':
      resume();
      respawn();
      break;
    case 'restart':
      restartRun();
      resume();
      break;
    case 'camera':
      cam.mode = (cam.mode + 1) % CAM_MODES.length;
      ui.el.camName.textContent = CAM_MODES[cam.mode];
      break;
    case 'sound':
      soundOn = !soundOn;
      store.set('sound', soundOn);
      audio.setEnabled(soundOn);
      ui.el.soundName.textContent = soundOn ? 'On' : 'Off';
      break;
    case 'graphics': {
      // Auto -> High -> Medium -> Low -> Very low -> Auto
      if (gfx.mode === 'auto') gfx.mode = TIERS.length - 1;
      else if (gfx.mode === 0) gfx.mode = 'auto';
      else gfx.mode -= 1;
      store.set('gfx', gfx.mode);
      applyTier(gfx.mode === 'auto' ? store.get('gfxAuto', guessTier().tier) : gfx.mode);
      break;
    }
    case 'menu':
      toMenu();
      break;
  }
}

addEventListener('keydown', (e) => {
  const chat = ui.el.chatIn;
  if (e.target === chat) {
    // Enter sends (or just closes when empty), Esc goes back to riding
    if (e.key === 'Enter') {
      e.preventDefault();
      sendChat(chat.value);
      chat.value = '';
      chat.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      chat.blur();
    }
    return;
  }
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'Tab') {
    e.preventDefault();
    toggleBoard();
    return;
  }
  if (raceUI.isOpen && e.code === 'Escape') {
    toggleBoard();
    return;
  }
  if (e.code === 'KeyF') {
    fps.el.hidden = !fps.el.hidden;
    store.set('fps', !fps.el.hidden);
  }
  if (mode === 'ride') {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      mode = 'paused';
      ui.show('hud pause');
      input.enabled = false;
    } else if (e.code === 'KeyR' && !phys.bailed) respawn();
    else if (e.code === 'KeyT') restartRun();
    else if (e.code === 'KeyC') pauseAction('camera');
    else if (e.code === 'KeyM') pauseAction('sound');
    else if (e.code === 'KeyG') pauseAction('graphics');
    else if (e.code === 'Enter') {
      e.preventDefault();
      ui.el.chatIn.focus();
    }
  } else if (mode === 'paused') {
    if (e.code === 'Escape' || e.code === 'KeyP') resume();
    else if (e.code === 'KeyR') pauseAction('reset');
    else if (e.code === 'KeyT') pauseAction('restart');
    else if (e.code === 'KeyC') pauseAction('camera');
    else if (e.code === 'KeyG') pauseAction('graphics');
    else if (e.code === 'KeyM') pauseAction('sound');
  } else if (mode === 'menu' && e.code === 'Enter' && !ui.el.btnRide.disabled) startRiding();
  else if (mode === 'finished' && e.code === 'Enter') {
    restartRun();
    resume();
  }
});

// ------------------------------------------------------------------ loop
const clock = new THREE.Timer();
let menuT = 0;
const STEP = 1 / 120;
let acc = 0;

function frame() {
  requestAnimationFrame(frame);
  clock.update();
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.1);
  adaptResolution(rawDt, mode === 'ride' || mode === 'menu');
  updateFps(rawDt);
  wind.value += dt;
  if (!track) return renderer.render(scene, camera);

  const riding = mode === 'ride' || mode === 'finished';
  const inp = input.read();
  if (mode === 'ride' && input.padHit('start')) pauseAction('camera');

  if (riding) {
    acc += dt;
    let steps = 0;
    while (acc >= STEP && steps++ < 12) {
      acc -= STEP;
      if (raceLock) continue; // held at the start gate: frozen until GO
      const controls = mode === 'ride' && !run.finished && !raceLock ? inp : { throttle: false, brake: run.finished || raceLock, steer: 0, pitch: 0, whip: 0, hop: false };
      phys.step(STEP, controls);
    }
    acc = Math.min(acc, STEP);
    handleEvents();
    if (run.started && !run.finished) run.t += dt;
    checkGates();
    if (run.finished && mode === 'ride') {
      run.finishT += dt;
      if (run.finishT > 1.6) finishRun();
    }
    if (bailTimer > 0) {
      bailTimer -= dt;
      if (bailTimer <= 0) respawn();
    }
    if (mode === 'ride' && input.padHit('y') && !phys.bailed) respawn();
    styleBonuses(dt);
    score.update(dt, phys.grounded);
    ui.chainTimer(score);
  }

  // local bike visual
  phys.interpolate(riding ? acc / STEP : 1);
  if (!view.tumble) {
    view.root.position.copy(phys.renderPos);
    view.root.quaternion.copy(phys.renderQuat);
    view.update(dt, phys.anim());
  } else view.update(dt);

  updateRemotes(dt);

  if (mode === 'menu') {
    // slow crane shot around the start line
    menuT += dt;
    const p = phys.pos;
    const a = menuT * 0.06 + 2.2;
    camera.position.set(p.x + Math.sin(a) * 7.5, p.y + 2.1 + Math.sin(menuT * 0.2) * 0.4, p.z + Math.cos(a) * 7.5);
    camera.lookAt(p.x - 1.6, p.y + 0.6, p.z + 2);
    camera.fov = 48;
    camera.updateProjectionMatrix();
  } else cam.update(dt, phys, view);

  camera.updateMatrixWorld();
  updateTags();
  world[3]?.userData.update(camera, phys.pos);
  world[0]?.userData.update(camera.position);
  dust.trail(riding ? dt : 0, phys);
  dust.update(dt);
  parkFx.update(dt);
  followSun(sun, phys.pos);
  // soft contact shadows stand in when shadow maps are off
  const blobs = !TIERS[gfx.tier].shadows;
  if (blobs || contactShadows.size) {
    for (const v of [view, ...[...remotes.values()].map((r) => r.view)]) {
      let cs = contactShadows.get(v);
      if (!cs) contactShadows.set(v, (cs = new ContactShadow(scene)));
      cs.update(v.root, track, blobs && !v.tumble);
    }
  }
  audio.update(dt, phys, mode === 'ride');

  if (riding || mode === 'paused') {
    ui.hud(run.t, phys.bailed ? 0 : phys.speed * 3.6, score.total);
    const riders = [...remotes.values()].map((r) => ({ z: r.z, color: KITS[r.info.color % KITS.length].a }));
    riders.push({ z: phys.pos.z, color: KITS[me.kit].a, me: true });
    ui.updateProfile(phys.pos.z, riders);
    sendState(dt);
  } else if (mode === 'menu') sendState(dt);

  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ races
// Tab: everyone online. Click a rider, pick a map: a challenge. Accepting
// moves both riders to a private race room (see server/index.js).
const raceUI = new RaceUI(MAPS);
let race = null; // { room, ticket, vs, map, state, result, won, oppTime, myTime }
let raceLock = false; // held at the start until GO
let whoTimer = null;

function toggleBoard() {
  if (raceUI.isOpen) {
    raceUI.close();
    clearInterval(whoTimer);
    return;
  }
  raceUI.open();
  if (!net.online) return raceUI.setBoard([], null, null);
  net.send({ t: 'who' });
  clearInterval(whoTimer);
  whoTimer = setInterval(() => (raceUI.isOpen && net.online ? net.send({ t: 'who' }) : clearInterval(whoTimer)), 2000);
}

function enterRace(m) {
  race = { room: m.room, ticket: m.ticket, vs: m.vs, map: m.map, state: 'joining' };
  raceUI.close();
  raceUI.hidePanel();
  raceUI.hideChallenge();
  const coin = m.votes[0] !== m.votes[1] ? ` · coin flip: ${esc(mapById(m.votes[0]).name)} or ${esc(mapById(m.votes[1]).name)}` : '';
  raceUI.toast(`Race vs <b>${esc(m.vs)}</b> on ${esc(mapById(m.map).name)}${coin}`, 5000);
  net.switchRoom(m.room, `ticket=${m.ticket}`);
}

// joined the race room (also after a reconnect)
function raceWelcome(r) {
  race.state = r.state;
  if (mode !== 'ride') startRiding();
  if (r.state === 'waiting' || r.state === 'countdown') {
    raceHold();
    if (r.state === 'waiting') raceUI.toast(`Waiting for <b>${esc(race.vs)}</b> to reach the start`, 25000);
  }
  netLabel();
}

// everyone back to the start gate, brakes on
function raceHold() {
  raceUI.hidePanel();
  if (mode !== 'ride') {
    mode = 'ride';
    ui.show('hud');
  }
  input.enabled = true;
  restartRun();
  raceLock = true;
}

function showRaceResult() {
  const R = race.result;
  const map = mapById(race.map).name;
  const mine = race.won ? R.time : race.myTime;
  const theirs = race.won ? race.oppTime : R.time;
  const t = (x) => (x == null ? 'still riding' : fmtTime(x, 3));
  const sub = R.forfeit
    ? race.won
      ? `<b>${esc(race.vs)}</b> left the race.`
      : 'You left the race.'
    : `You <b>${t(mine)}</b> · ${esc(race.vs)} <b>${t(theirs)}</b>`;
  raceUI.showPanel({
    kicker: `Race · ${map}`,
    title: race.won ? 'You win' : `${race.vs} wins`,
    sub,
    tone: race.won ? 'win' : 'lose',
    buttons: [
      { label: 'Rematch', primary: true, onClick: rematch },
      { label: 'Back to the hill', onClick: leaveRace },
    ],
  });
  mode = 'finished';
  input.enabled = false;
}

function rematch() {
  const opp = [...remotes.keys()][0];
  if (opp == null) return raceUI.toast(`<b>${esc(race.vs)}</b> has left`);
  net.send({ t: 'challenge', to: opp, map: race.map });
}

function leaveRace() {
  if (!race) return;
  race = null;
  raceLock = false;
  raceUI.hidePanel();
  raceUI.hideCount();
  net.switchRoom(ROOM);
  toMenu();
}

// ------------------------------------------------------------------ name tags
const tags = new Tags(document.body);
const tagList = [];
function updateTags() {
  tagList.length = 0;
  if (mode !== 'loading') {
    for (const [id, r] of remotes) {
      const v = r.view;
      const obj = v.detached || v.root;
      if (!v.detached && !v.root.visible) continue;
      tagList.push({ id, name: r.info.name, number: r.info.number, color: KITS[r.info.color % KITS.length].a, badge: r.badge, obj, lift: v.detached ? 1.2 : 2.05 });
    }
  }
  tags.update(camera, tagList, (x, z) => track?.groundAt(x, z) ?? -Infinity, innerWidth, innerHeight);
}

// ------------------------------------------------------------------ boot
async function boot() {
  ui.loading(0.05, 'Unloading the van');
  const msgs = ['Unloading the van', 'Bleeding the brakes', 'Checking tyre pressures', 'Walking the course'];
  assets = await loadAssets((p) => ui.loading(0.1 + p * 0.6, msgs[Math.min(3, Math.floor(p * 4))]), [me.bike]);
  view = makeView({ color: me.kit, number: me.number, bike: me.bike });
  setupMenu();
  ui.loading(0.75, 'Walking the course');

  // join the room; fall back to an offline line if the server doesn't answer
  net.connect();
  sayHello();
  const welcomed = await new Promise((res) => {
    const t0 = performance.now();
    const iv = setInterval(() => {
      if (seed != null) {
        clearInterval(iv);
        res(true);
      } else if (performance.now() - t0 > 3500) {
        clearInterval(iv);
        res(false);
      }
    }, 50);
  });
  if (!welcomed) {
    const s = params.get('seed') ? Number(params.get('seed')) : store.get('offlineSeed', (Math.random() * 0xffffffff) >>> 0);
    store.set('offlineSeed', s);
    setSeed(s);
    netLabel();
  }
  view.ground = (x, z) => track.groundAt(x, z);
  for (const r of remotes.values()) r.view.ground = view.ground;
  applyTier(gfx.tier);
  ui.loading(1, 'Ready');
  ui.setBoard(board, me.name);
  refreshRiders();
  mode = 'menu';
  ui.show('menu');
  ui.el.btnRide.disabled = false;
  if (params.has('debug')) {
    window.__rl = { renderer, scene, wind, gfx, applyTier, res, phys: () => phys, track: () => track, view: () => view, camera, cam: () => cam, run, score, remotes, setMode: (m) => (mode = m), mode: () => mode, race: () => race };
  }
  frame();
}

boot().catch((err) => {
  console.error(err);
  ui.loading(1, `Something broke: ${err.message}`);
});
