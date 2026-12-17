// Ridgeline game server: static hosting for the built client + WebSocket rooms.
// One process, one port (Render provides PORT).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { SNAP, encodeState, validRecord } from '../client/src/wire.js';
import { MAPS, mapOf, seedFor } from '../client/src/maps.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 8080;
const TICK_HZ = 20;
const MAX_PER_ROOM = 16;
const CHAT_KEEP = 30;

// which build of the client this server ships (see vite.config.js): pages
// running an older one are told a new version is out
let BUILD = null;
readFile(join(DIST, 'build.json'), 'utf8')
  .then((t) => (BUILD = JSON.parse(t).build ?? null))
  .catch(() => {});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

// ------------------------------------------------------------------ http
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('ok');
  }
  if (url.pathname === '/version') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ build: BUILD, online: onlineCount() }));
  }
  if (url.pathname === '/api/rooms') {
    const list = [...rooms.values()].map((r) => ({ id: r.id, players: r.players.size, seed: r.seed }));
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(list));
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  let file = join(DIST, path);
  if (!file.startsWith(DIST)) {
    res.writeHead(403);
    return res.end();
  }
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(DIST, 'index.html'); // SPA fallback
  }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
    if (file.includes(`${join('dist', 'assets')}`) || ext === '.glb' || ext === '.woff2') {
      headers['cache-control'] = 'public, max-age=604800';
    } else if (ext === '.html') headers['cache-control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not built yet. Run `npm run build`.');
  }
});

// ------------------------------------------------------------------ rooms
const rooms = new Map();
let nextId = 1;

function newSeed() {
  return (Math.random() * 0xffffffff) >>> 0;
}

function getRoom(id) {
  let r = rooms.get(id);
  if (!r) {
    r = { id, seed: newSeed(), players: new Map(), pending: 0, boards: new Map(), votes: new Set(), voteTimer: null, chat: [] };
    rooms.set(id, r);
  }
  return r;
}

// The public hill is split into rooms of up to 16 (public, public-2, ...):
// a new rider goes into the first one with space. They all share one chat.
const isPublic = (room) => room.public;
const publicChat = [];
function publicRoom() {
  for (let n = 1; ; n++) {
    const r = getRoom(n === 1 ? 'public' : `public-${n}`);
    r.public = true;
    if (r.players.size + r.pending < MAX_PER_ROOM) return r;
  }
}

function sendChat(room, msg) {
  const log = isPublic(room) ? publicChat : room.chat;
  log.push(msg);
  if (log.length > CHAT_KEEP) log.shift();
  const data = JSON.stringify(msg);
  for (const r of isPublic(room) ? [...rooms.values()].filter(isPublic) : [room]) {
    for (const p of r.players.values()) if (p.ws.readyState === 1) p.ws.send(data);
  }
}


function board(room) {
  return room.boards.get(room.seed) || [];
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
  }
}

function publicPlayer(p) {
  return { id: p.id, name: p.name, color: p.color, number: p.number, bike: p.bike };
}

const clean = (s, n) =>
  String(s ?? '')
    .replace(/[^\p{L}\p{N} _.\-!?'’,:()#&+]/gu, '')
    .trim()
    .slice(0, n);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// A vote for a new track can name one (a map picked in the menu); the most
// recent proposal is the one the room rides if the vote passes.
function startVote(room, p, proposal) {
  if (proposal !== undefined) room.proposal = proposal;
  room.votes.add(p.id);
  const need = Math.floor(room.players.size / 2) + 1;
  broadcast(room, { t: 'vote', votes: room.votes.size, need, by: p.name, seed: room.proposal });
  if (room.votes.size >= need) {
    clearTimeout(room.voteTimer);
    room.votes.clear();
    room.seed = room.proposal ?? newSeed();
    room.proposal = undefined;
    broadcast(room, { t: 'seed', seed: room.seed, board: board(room) });
    return;
  }
  clearTimeout(room.voteTimer);
  room.voteTimer = setTimeout(() => {
    room.votes.clear();
    room.proposal = undefined;
    broadcast(room, { t: 'vote', votes: 0, need, expired: true });
  }, 30000);
}

// ------------------------------------------------------------------ races
// Tab shows everyone online; clicking a rider challenges them on a map. If
// they accept with a vote for a different map, a coin decides. Both are sent
// to a private race room with a one-time ticket each; when both are in, a
// countdown, then the first finish the server receives wins. Wins and losses
// are kept per name (in memory, like the leaderboards).
const players = new Map(); // id -> joined player, across every room
const stats = new Map(); // name -> { w, l }
const challenges = new Map();
let nextChallenge = 1;
const statOf = (name) => stats.get(name) || { w: 0, l: 0 };
const isMap = (id) => typeof id === 'string' && MAPS.some((m) => m.id === id);
const COUNTDOWN = 4000;
// in a race that hasn't finished yet
const racing = (p) => ['waiting', 'countdown', 'running'].includes(p.room.race?.state);

function who() {
  const list = [];
  for (const p of players.values()) {
    const r = p.room;
    const st = statOf(p.name);
    list.push({
      ...publicPlayer(p),
      map: mapOf(r.seed).id,
      where: racing(p) ? 'race' : r.race ? 'raced' : r.public ? 'public' : 'private',
      w: st.w,
      l: st.l,
    });
  }
  list.sort((a, b) => b.w - a.w || a.l - b.l || a.name.localeCompare(b.name));
  return list.slice(0, 200);
}

function endChallenge(c, why) {
  clearTimeout(c.timer);
  if (!challenges.delete(c.id)) return;
  const from = players.get(c.from);
  const to = players.get(c.to);
  if (from) send(from.ws, { t: 'challengeEnd', id: c.id, why, name: to?.name ?? c.toName, mine: true });
  if (to) send(to.ws, { t: 'challengeEnd', id: c.id, why, name: from?.name ?? c.fromName, mine: false });
}

function dropChallengesOf(id) {
  for (const c of [...challenges.values()]) if (c.from === id || c.to === id) endChallenge(c, 'gone');
}

function startRace(a, b, map, votes) {
  const id = `race-${Math.random().toString(36).slice(2, 10)}`;
  const room = getRoom(id);
  room.seed = seedFor(map);
  const slot = (p) => ({ ticket: Math.random().toString(36).slice(2, 12), name: p.name, pid: null, done: null, gone: null });
  room.race = { state: 'waiting', map, slots: [slot(a), slot(b)], startAt: 0, winner: null };
  room.race.timer = setTimeout(() => {
    if (room.race.state === 'waiting') endRace(room, 'noshow');
  }, 25000);
  for (const [p, i] of [[a, 0], [b, 1]]) {
    send(p.ws, { t: 'race', room: id, ticket: room.race.slots[i].ticket, seed: room.seed, map, votes, vs: room.race.slots[1 - i].name });
  }
}

function raceJoined(room) {
  const R = room.race;
  if (R.state !== 'waiting' || !R.slots.every((s) => s.pid)) return;
  clearTimeout(R.timer);
  R.state = 'countdown';
  broadcast(room, { t: 'raceCountdown', ms: COUNTDOWN });
  R.timer = setTimeout(() => {
    R.state = 'running';
    R.startAt = Date.now();
    broadcast(room, { t: 'raceGo' });
    // nobody finishing in 15 minutes calls it off
    R.timer = setTimeout(() => R.state === 'running' && endRace(room, 'timeout'), 15 * 60 * 1000);
  }, COUNTDOWN);
}

function raceWon(room, winner, forfeit) {
  const R = room.race;
  const loser = R.slots.find((s) => s !== winner);
  R.state = 'done';
  R.winner = winner;
  clearTimeout(R.timer);
  const w = statOf(winner.name);
  const l = statOf(loser.name);
  stats.set(winner.name, { w: w.w + 1, l: w.l });
  stats.set(loser.name, { w: l.w, l: l.l + 1 });
  broadcast(room, { t: 'raceResult', winner: winner.name, loser: loser.name, wt: winner.ticket, time: winner.done?.time ?? null, forfeit: !!forfeit });
}

function endRace(room, why) {
  const R = room.race;
  if (!R || R.state === 'done' || R.state === 'void') return;
  clearTimeout(R.timer);
  R.state = 'void';
  broadcast(room, { t: 'raceEnd', why });
}

function raceFinish(room, p, time) {
  const R = room.race;
  const slot = R.slots.find((s) => s.pid === p.id);
  if (!slot || slot.done) return;
  if (R.state === 'running') {
    if ((Date.now() - R.startAt) / 1000 < 15) return; // can't be a real run
    slot.done = { time };
    raceWon(room, slot, false);
  } else if (R.state === 'done') {
    slot.done = { time };
    broadcast(room, { t: 'raceTime', name: slot.name, time });
  }
}

// a racer dropped: back within a few seconds and the race goes on,
// otherwise the other rider takes it
function raceLeft(room, p) {
  const R = room.race;
  const slot = R.slots.find((s) => s.pid === p.id);
  if (!slot) return;
  slot.pid = null;
  if (R.state !== 'countdown' && R.state !== 'running') return;
  clearTimeout(slot.gone);
  slot.gone = setTimeout(() => {
    if (slot.pid || (R.state !== 'countdown' && R.state !== 'running')) return;
    const other = R.slots.find((s) => s !== slot);
    if (other.pid) raceWon(room, other, true);
    else endRace(room, 'void');
  }, 8000);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const roomId = clean(url.searchParams.get('room') || 'public', 24).toLowerCase() || 'public';
  // "public-N" can't be asked for directly: those are overflow rooms
  if (roomId.startsWith('race-')) {
    // race rooms take only their two racers, by ticket
    const r = rooms.get(roomId);
    const ticket = url.searchParams.get('ticket');
    const slot = r?.race?.slots.find((s) => s.ticket === ticket);
    if (!slot || slot.pid || r.race.state === 'void' || r.race.state === 'done') {
      send(ws, { t: 'raceEnd', why: 'gone' });
      return ws.close();
    }
  }
  const room = roomId === 'public' || /^public-\d+$/.test(roomId) ? publicRoom() : getRoom(roomId);
  if (room.players.size + room.pending >= MAX_PER_ROOM) {
    send(ws, { t: 'full' });
    return ws.close();
  }
  const p = {
    id: nextId++,
    ws,
    name: 'Rider',
    color: 0,
    number: 0,
    bike: 'ridge',
    rec: null,
    joined: false,
    pending: true,
    msgCount: 0,
    lastChat: 0,
    lastChallenge: 0,
    room,
    ticket: url.searchParams.get('ticket'),
  };
  room.pending++;
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw, isBinary) => {
    if (++p.msgCount > 80) return; // per-second flood guard (reset in tick)
    if (isBinary) {
      // rider state, already packed (see client/src/wire.js): keep a copy
      // with our id stamped in, to bundle into the next snapshot
      if (!p.joined || !validRecord(raw)) return;
      const rec = Buffer.from(raw);
      rec.writeUInt16LE(p.id & 0xffff, 0);
      p.rec = rec;
      p.dirty = true;
      return;
    }
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    switch (m.t) {
      case 'hello': {
        p.name = clean(m.name, 16) || 'Rider';
        p.color = Math.max(0, Math.min(7, m.color | 0));
        p.number = Math.max(0, Math.min(999, m.number | 0));
        p.bike = typeof m.bike === 'string' && /^[a-z]{1,12}$/.test(m.bike) ? m.bike : 'ridge';
        if (!p.joined) {
          p.joined = true;
          if (p.pending) room.pending--;
          p.pending = false;
          room.players.set(p.id, p);
          players.set(p.id, p);
          const slot = room.race?.slots.find((s) => s.ticket === p.ticket && !s.pid);
          if (slot) {
            slot.pid = p.id;
            clearTimeout(slot.gone);
          }
          send(ws, {
            t: 'welcome',
            id: p.id,
            room: room.id,
            seed: room.seed,
            players: [...room.players.values()].filter((o) => o.id !== p.id).map(publicPlayer),
            board: board(room),
            build: BUILD,
            online: onlineCount(),
            public: !!room.public,
            chat: isPublic(room) ? publicChat : room.chat,
            race: room.race ? { state: room.race.state, map: room.race.map, vs: room.race.slots.find((s) => s.ticket !== p.ticket)?.name } : null,
          });
          if (room.race) raceJoined(room);
          broadcast(room, { t: 'join', player: publicPlayer(p) }, p.id);
        } else {
          broadcast(room, { t: 'update', player: publicPlayer(p) }, p.id);
        }
        break;
      }
      case 's': {
        // older clients still send JSON state: pack it the same way
        if (!p.joined || !Array.isArray(m.p) || !Array.isArray(m.q) || m.p.length !== 3 || m.q.length !== 4) return;
        if (![...m.p, ...m.q].every(isNum)) return;
        const a = Array.isArray(m.a) ? m.a.slice(0, 12).map((v) => (isNum(v) ? v : 0)) : [];
        const r = Array.isArray(m.r) && m.r.length === 7 && m.r.every(isNum) ? m.r : null;
        const rec = Buffer.from(encodeState(m.p, m.q, a, r, isNum(m.ts) ? m.ts : 0));
        if (!validRecord(rec)) return;
        rec.writeUInt16LE(p.id & 0xffff, 0);
        p.rec = rec;
        p.dirty = true;
        break;
      }
      case 'finish': {
        if (!p.joined || !isNum(m.time) || m.time < 20 || m.time > 3600 || m.seed !== room.seed) return;
        const list = room.boards.get(room.seed) || [];
        const prev = list.find((e) => e.name === p.name);
        if (!prev || m.time < prev.time) {
          if (prev) list.splice(list.indexOf(prev), 1);
          list.push({ name: p.name, time: Math.round(m.time * 1000) / 1000, color: p.color, number: p.number, bike: p.bike, rep: m.rep | 0 });
          list.sort((a, b) => a.time - b.time);
          list.length = Math.min(list.length, 20);
          room.boards.set(room.seed, list);
        }
        broadcast(room, { t: 'board', board: board(room), finish: { name: p.name, time: m.time } });
        if (room.race) raceFinish(room, p, m.time);
        break;
      }
      case 'who':
        if (p.joined) send(ws, { t: 'who', list: who() });
        break;
      case 'challenge': {
        const now = Date.now();
        if (!p.joined || now - p.lastChallenge < 2000) return;
        p.lastChallenge = now;
        const to = players.get(m.to | 0);
        if (!isMap(m.map)) return;
        if (!to || to === p) return send(ws, { t: 'challengeEnd', why: 'gone', mine: true });
        if (racing(to) || racing(p)) {
          return send(ws, { t: 'challengeEnd', why: 'busy', name: to.name, mine: true });
        }
        // one open challenge each way at a time
        for (const c of [...challenges.values()]) if (c.from === p.id || (c.from === to.id && c.to === p.id)) endChallenge(c, 'replaced');
        const c = { id: nextChallenge++, from: p.id, to: to.id, fromName: p.name, toName: to.name, map: m.map };
        c.timer = setTimeout(() => endChallenge(c, 'expired'), 30000);
        challenges.set(c.id, c);
        const st = statOf(p.name);
        send(to.ws, { t: 'challenged', id: c.id, from: publicPlayer(p), map: c.map, w: st.w, l: st.l, ms: 30000 });
        send(ws, { t: 'challengeSent', id: c.id, name: to.name, map: c.map, ms: 30000 });
        break;
      }
      case 'answer': {
        const c = challenges.get(m.id | 0);
        if (!c || c.to !== p.id) return;
        if (!m.accept) return endChallenge(c, 'declined');
        const from = players.get(c.from);
        if (!from || racing(from) || racing(p)) return endChallenge(c, 'busy');
        clearTimeout(c.timer);
        challenges.delete(c.id);
        const votes = [c.map, isMap(m.map) ? m.map : c.map];
        startRace(from, p, votes[Math.random() < 0.5 ? 0 : 1], votes);
        break;
      }
      case 'chat': {
        const now = Date.now();
        if (!p.joined || now - p.lastChat < 800) return;
        p.lastChat = now;
        const text = String(m.text ?? '')
          .replace(/[\u0000-\u001f\u007f]/g, '')
          .slice(0, 140)
          .trim();
        if (text) sendChat(room, { t: 'chat', id: p.id, name: p.name, color: p.color, text });
        break;
      }
      case 'event': {
        // short-lived announcements (big trick, bail) that others see in their feed
        if (!p.joined) return;
        const text = clean(m.text, 60);
        if (text) broadcast(room, { t: 'event', id: p.id, name: p.name, text }, p.id);
        break;
      }
      case 'reroll':
        if (p.joined && !room.race) startVote(room, p, Number.isInteger(m.seed) && m.seed >= 0 && m.seed <= 0xffffffff ? m.seed : undefined);
        break;
    }
  });

  ws.on('close', () => {
    if (p.pending) room.pending--;
    p.pending = false;
    players.delete(p.id);
    dropChallengesOf(p.id);
    if (room.race) raceLeft(room, p);
    if (room.players.delete(p.id)) broadcast(room, { t: 'leave', id: p.id });
    room.votes.delete(p.id);
    if (room.players.size === 0 && room.id !== 'public') {
      setTimeout(() => {
        if (room.players.size === 0 && !room.pending && rooms.get(room.id) === room) rooms.delete(room.id);
      }, 10 * 60 * 1000);
    }
  });
});

// snapshot fan-out
let tickCount = 0;
setInterval(() => {
  tickCount++;
  for (const room of rooms.values()) {
    const recs = [];
    for (const p of room.players.values()) {
      p.msgCount = tickCount % TICK_HZ === 0 ? 0 : p.msgCount;
      if (p.rec && p.dirty) {
        recs.push(p.rec);
        p.dirty = false;
      }
    }
    if (!recs.length) continue;
    // one binary packet per room; each rider gets everyone else's records
    for (const to of room.players.values()) {
      if (to.ws.readyState !== 1) continue;
      const list = recs.filter((r) => r !== to.rec);
      if (!list.length) continue;
      const out = Buffer.allocUnsafe(2 + list.reduce((n, r) => n + r.length, 0));
      out[0] = SNAP;
      out[1] = list.length;
      let o = 2;
      for (const r of list) {
        r.copy(out, o);
        o += r.length;
      }
      to.ws.send(out, { binary: true });
    }
  }
}, 1000 / TICK_HZ);

// riders online across the whole server, pushed to everyone when it changes
function onlineCount() {
  let n = 0;
  for (const r of rooms.values()) n += r.players.size;
  return n;
}
let lastOnline = -1;
setInterval(() => {
  const n = onlineCount();
  if (n === lastOnline) return;
  lastOnline = n;
  const data = JSON.stringify({ t: 'online', n });
  for (const r of rooms.values()) for (const p of r.players.values()) if (p.ws.readyState === 1) p.ws.send(data);
}, 3000);

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, () => console.log(`ridgeline listening on :${PORT}`));
