// Ridgeline game server: static hosting for the built client + WebSocket rooms.
// One process, one port (Render provides PORT).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 8080;
const TICK_HZ = 20;
const MAX_PER_ROOM = 16;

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
    }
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
    r = { id, seed: newSeed(), players: new Map(), boards: new Map(), votes: new Set(), voteTimer: null };
    rooms.set(id, r);
  }
  return r;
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

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const roomId = clean(url.searchParams.get('room') || 'public', 24).toLowerCase() || 'public';
  const room = getRoom(roomId);
  if (room.players.size >= MAX_PER_ROOM) {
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
    state: null,
    joined: false,
    msgCount: 0,
    lastChat: 0,
  };
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    if (++p.msgCount > 80) return; // per-second flood guard (reset in tick)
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
          room.players.set(p.id, p);
          send(ws, {
            t: 'welcome',
            id: p.id,
            room: room.id,
            seed: room.seed,
            players: [...room.players.values()].filter((o) => o.id !== p.id).map(publicPlayer),
            board: board(room),
          });
          broadcast(room, { t: 'join', player: publicPlayer(p) }, p.id);
        } else {
          broadcast(room, { t: 'update', player: publicPlayer(p) }, p.id);
        }
        break;
      }
      case 's': {
        // rider state: position, quaternion, and small animation params
        if (!p.joined || !Array.isArray(m.p) || !Array.isArray(m.q) || m.p.length !== 3 || m.q.length !== 4) return;
        if (![...m.p, ...m.q].every(isNum)) return;
        p.state = {
          p: m.p.map((v) => Math.round(v * 100) / 100),
          q: m.q.map((v) => Math.round(v * 1000) / 1000),
          a: Array.isArray(m.a) ? m.a.slice(0, 10).map((v) => (isNum(v) ? Math.round(v * 100) / 100 : 0)) : [],
          r: Array.isArray(m.r) && m.r.length === 7 && m.r.every(isNum) ? m.r.map((v) => Math.round(v * 100) / 100) : null,
          z: isNum(m.z) ? m.z : 0,
          ts: isNum(m.ts) ? Math.round(m.ts) : 0, // sender's clock, for smooth playback
        };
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
        break;
      }
      case 'chat': {
        const now = Date.now();
        if (!p.joined || now - p.lastChat < 800) return;
        p.lastChat = now;
        const text = String(m.text ?? '').slice(0, 140).trim();
        if (text) broadcast(room, { t: 'chat', id: p.id, name: p.name, color: p.color, text });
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
        if (p.joined) startVote(room, p, Number.isInteger(m.seed) && m.seed >= 0 && m.seed <= 0xffffffff ? m.seed : undefined);
        break;
    }
  });

  ws.on('close', () => {
    if (room.players.delete(p.id)) broadcast(room, { t: 'leave', id: p.id });
    room.votes.delete(p.id);
    if (room.players.size === 0 && room.id !== 'public') {
      setTimeout(() => {
        if (room.players.size === 0) rooms.delete(room.id);
      }, 10 * 60 * 1000);
    }
  });
});

// snapshot fan-out
let tickCount = 0;
setInterval(() => {
  tickCount++;
  for (const room of rooms.values()) {
    const snap = [];
    for (const p of room.players.values()) {
      p.msgCount = tickCount % TICK_HZ === 0 ? 0 : p.msgCount;
      if (p.state && p.dirty) {
        snap.push([p.id, p.state.p, p.state.q, p.state.a, p.state.r, p.state.z, p.state.ts]);
        p.dirty = false;
      }
    }
    if (snap.length) broadcast(room, { t: 'snap', s: snap });
  }
}, 1000 / TICK_HZ);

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
