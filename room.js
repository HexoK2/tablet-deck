// Rooms : ce Deck se connecte au relais (Internet) et sert d'intermédiaire avec la tablette.
// Règle de sécurité : rien de ce qui vient du relais ne déclenche d'action sur ce PC.
// Les messages reçus sont seulement relayés à la tablette pour être affichés.

const crypto = require('crypto');
const WebSocket = require('ws');
const { createCapture, rankWindows } = require('./capture');

function mountRoom(app, { broadcast, loadConfig, log, encodePs, psText, prefix }) {
  const capture = createCapture({ encodePs, psText, prefix });
  let ws = null;
  // État miroir de la room, pour la tablette (et pour une page rechargée)
  let st = null; // { status, code, key, you, host, name, members, strokes, sharing, shareTitle, chat, frame, locked }
  let share = null; // { hwnd, title, timer, lastHash, warned }

  const pub = () => st && {
    status: st.status, code: st.code, key: st.host ? st.key : undefined, you: st.you, host: st.host,
    members: st.members, sharing: st.sharing, shareTitle: st.shareTitle, chat: st.chat.slice(-50),
    strokes: st.strokes, locked: st.locked, mySharing: !!share,
  };
  const emit = (msg) => broadcast({ type: 'room', msg });
  const toRelay = (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  function relayUrl() {
    const cfg = loadConfig();
    const u = String(cfg.relais || '').trim();
    if (!/^wss?:\/\//.test(u)) throw new Error('Aucun relais configuré : ajoute "relais": "wss://…" dans config.json ou config.local.json (voir le README).');
    return u;
  }

  function stopShare(tell = true) {
    if (!share) return;
    clearTimeout(share.timer);
    share = null;
    if (tell) toRelay({ t: 'share', on: false });
    if (st) { st.sharing = false; st.shareTitle = ''; }
    emit({ t: 'myshare', on: false });
  }

  function reset(reason) {
    stopShare(false);
    if (ws) { try { ws.close(); } catch {} }
    ws = null;
    if (st && reason) emit({ t: 'closed', reason });
    st = null;
  }

  function applyStroke(m) {
    let s = st.strokes.find((x) => x.id === m.id);
    if (!s) { s = { id: m.id, by: m.by, color: m.color, size: m.size, erase: m.erase, pts: [] }; st.strokes.push(s); }
    s.pts.push(...m.pts);
  }

  function onRelay(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string' || !st) return;
    switch (m.t) {
      case 'welcome':
        Object.assign(st, { status: 'connecte', code: m.code, key: m.key || st.key, you: m.you, host: !!m.host, members: m.members || [], strokes: m.strokes || [], sharing: !!m.sharing, shareTitle: m.shareTitle || '' });
        log(`Room ${m.code} : ${m.host ? 'créée' : 'rejointe'}`);
        emit({ t: 'state', state: pub() });
        st.frame = m.frame || null;
        if (m.frame) emit({ t: 'frame', ...m.frame });
        if (st.waiter) { st.waiter.resolve(); st.waiter = null; }
        return;
      case 'error':
        if (st.waiter) { st.waiter.reject(new Error(m.message)); st.waiter = null; return; }
        emit({ t: 'error', message: String(m.message || '') });
        return;
      case 'members': st.members = m.members || []; break;
      case 'stroke': applyStroke(m); break;
      case 'undo': st.strokes = st.strokes.filter((x) => x.id !== m.id); break;
      case 'clear': st.strokes = []; break;
      case 'chat': st.chat.push({ from: m.from, id: m.id, text: m.text, at: m.at }); if (st.chat.length > 200) st.chat.shift(); break;
      case 'sharing': st.sharing = !!m.on; st.shareTitle = m.title || ''; if (!m.on) st.frame = null; break;
      case 'locked': st.locked = !!m.on; break;
      case 'frame': st.frame = { data: m.data, w: m.w, h: m.h }; break;
      case 'closed': { const r = m.reason || 'Room fermée.'; log('Room : ' + r); reset(r); return; }
      default: return;
    }
    emit(m);
  }

  function connect(hello, name) {
    reset();
    const url = relayUrl();
    st = { status: 'connexion', name, members: [], strokes: [], chat: [], sharing: false, locked: false, host: hello.t === 'create' };
    return new Promise((resolve, reject) => {
      st.waiter = { resolve, reject };
      const sock = new WebSocket(url, { handshakeTimeout: 60000, maxPayload: 2 * 1024 * 1024 });
      ws = sock;
      const fail = (msg) => { if (st && st.waiter) { st.waiter.reject(new Error(msg)); st.waiter = null; } };
      sock.on('open', () => sock.send(JSON.stringify({ ...hello, name })));
      sock.on('message', (d) => onRelay(d.toString()));
      sock.on('error', (e) => fail('Relais injoignable : ' + e.message));
      sock.on('close', () => {
        if (ws !== sock) return;
        fail('Le relais a fermé la connexion.');
        if (st && st.status === 'connecte') { log('Room : connexion au relais perdue'); reset('Connexion au relais perdue.'); }
        else reset();
      });
    }).then(() => pub(), (err) => { reset(); throw err; });
  }

  const ok = (res, data) => res.json({ ok: true, ...data });
  const ko = (res, err) => res.json({ ok: false, message: err.message || String(err) });
  const cleanName = (n) => String(n || '').trim().slice(0, 24) || require('os').hostname();

  app.get('/api/room', (req, res) => {
    let configured = true;
    try { relayUrl(); } catch { configured = false; }
    ok(res, { room: pub(), configured });
  });

  app.get('/api/room/frame', (req, res) => ok(res, { frame: (st && st.sharing && st.frame) || null }));

  app.post('/api/room/create', async (req, res) => {
    try { ok(res, { room: await connect({ t: 'create' }, cleanName(req.body.name)) }); } catch (e) { ko(res, e); }
  });

  app.post('/api/room/join', async (req, res) => {
    const code = String(req.body.code || '').trim().toUpperCase();
    const key = String(req.body.key || '').trim().toUpperCase();
    if (!code || !key) return ko(res, new Error('Il faut le code de la room et sa clé.'));
    try { ok(res, { room: await connect({ t: 'join', code, key }, cleanName(req.body.name)) }); } catch (e) { ko(res, e); }
  });

  app.post('/api/room/leave', (req, res) => {
    toRelay({ t: 'leave' });
    reset();
    emit({ t: 'state', state: null });
    ok(res, {});
  });

  // Ce que la tablette peut envoyer à la room (liste fermée)
  app.post('/api/room/send', (req, res) => {
    if (!st || st.status !== 'connecte') return ko(res, new Error('Pas de room ouverte.'));
    const m = req.body || {};
    const allowed = { stroke: 1, undo: 1, chat: 1, clear: 1, lock: 1, kick: 1 };
    if (!allowed[m.t]) return ko(res, new Error('Message refusé.'));
    if ((m.t === 'clear' || m.t === 'lock' || m.t === 'kick') && !st.host) return ko(res, new Error('Réservé à l’host.'));
    toRelay(m);
    // on garde notre propre trait / action dans le miroir
    if (m.t === 'stroke') applyStroke({ ...m, by: st.you });
    if (m.t === 'undo') st.strokes = st.strokes.filter((x) => x.id !== m.id);
    if (m.t === 'clear') st.strokes = [];
    if (m.t === 'lock') st.locked = !!m.on;
    if (m.t === 'chat') { /* revient par le relais à tout le monde */ }
    ok(res, {});
  });

  app.get('/api/room/windows', async (req, res) => {
    try { ok(res, { windows: rankWindows(await capture.listWindows()).slice(0, 30) }); } catch (e) { ko(res, e); }
  });

  // Partage : l'host choisit UNE fenêtre ; seule celle-ci est envoyée, environ une image par seconde.
  app.post('/api/room/share', async (req, res) => {
    if (!st || !st.host || st.status !== 'connecte') return ko(res, new Error('Seul l’host d’une room peut partager.'));
    if (!req.body.on) { stopShare(); return ok(res, {}); }
    const hwnd = String(req.body.hwnd || '');
    const title = String(req.body.title || '').slice(0, 80);
    try {
      const first = await capture.capture(hwnd);
      if (!first.ok) throw new Error(first.reason === 'reduite' ? 'Cette fenêtre est réduite : ouvre-la puis réessaie.' : 'Fenêtre introuvable.');
      stopShare(false);
      share = { hwnd, title, lastHash: '', warned: false };
      st.sharing = true; st.shareTitle = title;
      toRelay({ t: 'share', on: true, title });
      emit({ t: 'myshare', on: true, title });
      log(`Room : partage de « ${title} »`);
      const loop = async () => {
        if (!share || share.hwnd !== hwnd) return;
        const t0 = Date.now();
        try {
          const f = await capture.capture(hwnd);
          if (!share) return;
          if (f.ok) {
            share.warned = false;
            const hash = crypto.createHash('md5').update(f.data).digest('hex');
            if (hash !== share.lastHash) { share.lastHash = hash; toRelay({ t: 'frame', data: f.data, w: f.w, h: f.h }); }
          } else if (f.reason === 'fermee') {
            emit({ t: 'error', message: 'La fenêtre partagée a été fermée : partage arrêté.' });
            return stopShare();
          } else if (!share.warned) {
            share.warned = true;
            emit({ t: 'error', message: 'Fenêtre partagée réduite : les invités voient la dernière image.' });
          }
        } catch (e) { /* une image ratée n'arrête pas le partage */ }
        if (share) share.timer = setTimeout(loop, Math.max(150, 1000 - (Date.now() - t0)));
      };
      loop();
      ok(res, {});
    } catch (e) { ko(res, e); }
  });

  return { stop: () => { reset(); capture.stop(); } };
}

module.exports = { mountRoom };
