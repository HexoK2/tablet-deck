// Relais des rooms Tablet Deck
// Il ne fait que transmettre : tableau blanc, discussion, présence et images de la fenêtre
// partagée par l'host. Rien n'est écrit sur disque ; une room disparaît quand l'host part.
// Aucun message ne peut déclencher d'action sur un PC : les Decks n'affichent que ce qu'ils reçoivent.

const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const LIMITS = {
  rooms: 200,
  members: 16,
  strokes: 4000,
  ptsPerStroke: 4000,
  frameBytes: 900 * 1024,
  chat: 500,
  name: 24,
  roomHours: 12,
  joinTriesPerMinute: 10,
};

const rooms = new Map(); // code -> room
const tries = new Map(); // ip -> [timestamps]

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sans 0/O, 1/I/L
function randomString(n, chars = CODE_CHARS) {
  const bytes = crypto.randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += chars[bytes[i] % chars.length];
  return s;
}
function sameKey(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, LIMITS.name) || 'Invité';
const isColor = (c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function broadcast(room, msg, except) {
  const data = JSON.stringify(msg);
  for (const m of room.members.values()) if (m.ws !== except && m.ws.readyState === 1) m.ws.send(data);
}
function memberList(room) {
  return [...room.members.values()].map((m) => ({ id: m.id, name: m.name, host: m.id === room.hostId }));
}
function closeRoom(room, reason) {
  broadcast(room, { t: 'closed', reason });
  for (const m of room.members.values()) { m.ws.room = null; try { m.ws.close(1000); } catch {} }
  rooms.delete(room.code);
}

function tooManyTries(ip) {
  const now = Date.now();
  const list = (tries.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  tries.set(ip, list);
  return list.length > LIMITS.joinTriesPerMinute;
}

function joinRoom(ws, room, name) {
  const id = randomString(8);
  ws.room = room;
  ws.memberId = id;
  room.members.set(id, { id, name: cleanName(name), ws });
  return id;
}

function handleHello(ws, msg, ip) {
  if (msg.t === 'create') {
    if (rooms.size >= LIMITS.rooms) return send(ws, { t: 'error', message: 'Le relais est plein, réessaie plus tard.' });
    let code;
    do code = randomString(6); while (rooms.has(code));
    const room = { code, key: randomString(12), hostId: null, members: new Map(), strokes: [], sharing: false, shareTitle: '', lastFrame: null, created: Date.now(), locked: false };
    rooms.set(code, room);
    room.hostId = joinRoom(ws, room, msg.name);
    send(ws, { t: 'welcome', code, key: room.key, you: room.hostId, host: true, members: memberList(room), strokes: [], sharing: false });
    return;
  }
  if (msg.t === 'join') {
    if (tooManyTries(ip)) return send(ws, { t: 'error', message: 'Trop d’essais. Attends une minute.' });
    const room = rooms.get(String(msg.code || '').toUpperCase().trim());
    if (!room || !sameKey(room.key, String(msg.key || '').toUpperCase().trim())) return send(ws, { t: 'error', message: 'Code ou clé incorrect.' });
    if (room.locked) return send(ws, { t: 'error', message: 'L’host a fermé la room aux nouveaux.' });
    if (room.members.size >= LIMITS.members) return send(ws, { t: 'error', message: 'La room est pleine.' });
    const id = joinRoom(ws, room, msg.name);
    send(ws, { t: 'welcome', code: room.code, you: id, host: false, members: memberList(room), strokes: room.strokes, sharing: room.sharing, shareTitle: room.shareTitle, frame: room.sharing ? room.lastFrame : null });
    broadcast(room, { t: 'members', members: memberList(room) }, ws);
    return;
  }
  send(ws, { t: 'error', message: 'Message inattendu.' });
}

function handleRoom(ws, msg) {
  const room = ws.room;
  const me = ws.memberId;
  const isHost = me === room.hostId;
  switch (msg.t) {
    case 'stroke': {
      // Un trait arrive par morceaux : { id, color, size, erase, pts:[x,y,w,...], done }
      const id = String(msg.id || '').slice(0, 24);
      if (!id || !Array.isArray(msg.pts) || !msg.pts.every(isNum)) return;
      let s = room.strokes.find((x) => x.id === id);
      if (!s) {
        if (room.strokes.length >= LIMITS.strokes) return send(ws, { t: 'error', message: 'Le tableau est plein : l’host peut l’effacer.' });
        if (!isColor(msg.color) || !isNum(msg.size)) return;
        s = { id, by: me, color: msg.color, size: Math.min(Math.max(msg.size, 0.0005), 0.1), erase: !!msg.erase, pts: [] };
        room.strokes.push(s);
      } else if (s.by !== me) return;
      if (s.pts.length + msg.pts.length > LIMITS.ptsPerStroke * 3) return;
      s.pts.push(...msg.pts);
      broadcast(room, { t: 'stroke', id, by: me, color: s.color, size: s.size, erase: s.erase, pts: msg.pts, done: !!msg.done }, ws);
      return;
    }
    case 'undo': {
      const i = room.strokes.findIndex((x) => x.id === msg.id && x.by === me);
      if (i < 0) return;
      room.strokes.splice(i, 1);
      broadcast(room, { t: 'undo', id: msg.id }, ws);
      return;
    }
    case 'clear':
      if (!isHost) return;
      room.strokes = [];
      broadcast(room, { t: 'clear' }, ws);
      return;
    case 'chat': {
      const text = String(msg.text || '').trim().slice(0, LIMITS.chat);
      if (!text) return;
      const m = room.members.get(me);
      broadcast(room, { t: 'chat', from: m.name, id: me, text, at: Date.now() });
      return;
    }
    case 'share':
      if (!isHost) return;
      room.sharing = !!msg.on;
      room.shareTitle = room.sharing ? String(msg.title || '').slice(0, 80) : '';
      if (!room.sharing) room.lastFrame = null;
      broadcast(room, { t: 'sharing', on: room.sharing, title: room.shareTitle }, ws);
      return;
    case 'frame': {
      if (!isHost || !room.sharing) return;
      const data = String(msg.data || '');
      if (data.length > LIMITS.frameBytes || !/^[A-Za-z0-9+/=]+$/.test(data)) return;
      room.lastFrame = { data, w: msg.w | 0, h: msg.h | 0 };
      broadcast(room, { t: 'frame', ...room.lastFrame }, ws);
      return;
    }
    case 'lock':
      if (!isHost) return;
      room.locked = !!msg.on;
      broadcast(room, { t: 'locked', on: room.locked });
      return;
    case 'kick': {
      if (!isHost || msg.id === me) return;
      const m = room.members.get(msg.id);
      if (!m) return;
      send(m.ws, { t: 'closed', reason: 'L’host t’a retiré de la room.' });
      try { m.ws.close(1000); } catch {}
      return;
    }
    case 'leave':
      try { ws.close(1000); } catch {}
      return;
  }
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  ws.room = null;
  room.members.delete(ws.memberId);
  if (ws.memberId === room.hostId) return closeRoom(room, 'L’host a fermé la room.');
  broadcast(room, { t: 'members', members: memberList(room) });
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Relais Tablet Deck en ligne. Rooms ouvertes : ${rooms.size}\n`);
});
const wss = new WebSocketServer({ server, maxPayload: LIMITS.frameBytes + 64 * 1024 });

wss.on('connection', (ws, req) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  ws.alive = true;
  ws.budget = 120; // messages autorisés par seconde (recharge ci-dessous)
  ws.on('pong', () => (ws.alive = true));
  ws.on('message', (raw) => {
    if (--ws.budget < 0) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (!ws.room) return handleHello(ws, msg, ip);
    handleRoom(ws, msg);
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    ws.budget = 120;
  }
}, 1000);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    try { ws.ping(); } catch {}
  }
  const now = Date.now();
  for (const room of rooms.values()) if (now - room.created > LIMITS.roomHours * 3600e3) closeRoom(room, 'La room a expiré.');
  for (const [ip, list] of tries) if (!list.some((t) => now - t < 60000)) tries.delete(ip);
}, 30000);

server.listen(PORT, () => console.log(`Relais Tablet Deck sur le port ${PORT}`));
