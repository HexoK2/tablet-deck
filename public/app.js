/* Tablet Deck : frontend (JS pur, sans build) */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const store = {
    get(k, def) { try { const v = localStorage.getItem('td.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem('td.' + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  };

  const vibrate = (ms = 15) => { try { navigator.vibrate && navigator.vibrate(ms); } catch { /* */ } };

  async function api(url, body) {
    const opts = body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
    const res = await fetch(url, opts);
    let data;
    try { data = await res.json(); } catch { data = { ok: false, message: `Réponse invalide (HTTP ${res.status})` }; }
    return data;
  }

  // ---------------------------------------------------------------------------
  // Toast & journal
  // ---------------------------------------------------------------------------
  const toastEl = $('#toast');
  let toastTimer;
  function toast(msg, kind = 'ok', ms = 1800) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.className = 'toast ' + kind), ms);
  }

  const logEl = $('#log');
  function log(msg, kind = 'info', output) {
    const t = new Date().toLocaleTimeString('fr-FR');
    const line = document.createElement('div');
    line.innerHTML = `<span class="time">${t}</span> <span class="${kind}"></span>`;
    line.lastElementChild.textContent = msg;
    if (output) {
      const out = document.createElement('div');
      out.className = 'out';
      out.textContent = output;
      line.appendChild(out);
    }
    logEl.appendChild(line);
    while (logEl.children.length > 200) logEl.firstChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
  }
  $('#clearLog').addEventListener('click', () => (logEl.innerHTML = ''));

  // ---------------------------------------------------------------------------
  // Onglets
  // ---------------------------------------------------------------------------
  function showTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
    store.set('tab', name);
    if (name === 'board') requestAnimationFrame(board.resize);
    if (name === 'screen' && $('#shot').hidden) refreshShot();
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => { vibrate(8); showTab(t.dataset.tab); }));

  // Plein écran
  $('#fsBtn').addEventListener('click', () => {
    const d = document;
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else {
      const el = d.documentElement;
      const fn = el.requestFullscreen || el.webkitRequestFullscreen;
      if (fn) fn.call(el).catch?.(() => toast('Plein écran refusé par le navigateur', 'err'));
    }
  });

  // Indicateur de connexion
  const connEl = $('#conn'), connText = $('#connText');
  async function ping() {
    let up = false;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const r = await fetch('/api/ping', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      up = r.ok;
    } catch { /* PC injoignable */ }
    connEl.className = 'led-dot ' + (up ? 'on' : 'off');
    connText.textContent = up ? 'PC connecté' : 'PC injoignable';
  }
  setInterval(ping, 5000);
  ping();

  // ---------------------------------------------------------------------------
  // Zone 1 : Deck
  // ---------------------------------------------------------------------------
  const grid = $('#grid');
  let config = null;

  async function loadConfig(showToast) {
    try {
      const data = await api('/api/config');
      if (!data.ok) throw new Error(data.message);
      config = data;
      renderDeck();
      initTest();
      if (showToast) toast('config.json relu');
    } catch (err) {
      grid.innerHTML = `<div class="empty">config.json n'a pas pu être lu : ${escapeHtml(err.message)}<br>Corrige le fichier sur le PC, puis touche Recharger.</div>`;
      log('Config : ' + err.message, 'err');
      initTest();
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Projet actif : mémorisé par son nom sur la tablette
  let activeProject = 0;
  function pickProject(i) {
    activeProject = i;
    const p = config.projects[i];
    store.set('project', p ? p.name : null);
    $$('#projects .project').forEach((el, k) => {
      el.classList.toggle('active', k === i);
      el.setAttribute('aria-checked', k === i ? 'true' : 'false');
    });
    renderProjectActions();
    renderTasks();
    renderTests();
  }

  // Tâches : pour Claude Code (travail dans le projet) ou pour Cowork (brainstorming)
  let taskMode = store.get('taskMode', 'code');
  $$('.mode-switch button').forEach((btn) => btn.addEventListener('click', () => {
    vibrate(8); taskMode = btn.dataset.mode; store.set('taskMode', taskMode); renderTasks(); renderControls();
  }));
  function renderTasks() {
    const box = $('#tasks');
    box.innerHTML = '';
    const p = (config.projects || [])[activeProject];
    const cowork = taskMode === 'cowork';
    $$('.mode-switch button').forEach((btn) => { const on = btn.dataset.mode === taskMode; btn.classList.toggle('active', on); btn.setAttribute('aria-checked', on); });
    $('#tasksTitle').textContent = !p ? 'Tâches' : cowork ? `Brainstorming sur ${p.name}` : `Tâches pour ${p.name}`;
    const list = p ? (cowork ? p.cowork : p.tasks) || [] : [];
    if (!list.length) {
      box.innerHTML = `<p class="empty-small">Rien ici pour ce projet. Ajoute-en dans config.json (champ "${cowork ? 'cowork' : 'tasks'}" du projet).</p>`;
      return;
    }
    let lastGroup = null;
    list.forEach((t, index) => {
      // un titre et un trait à chaque nouveau groupe (un groupe = un skill)
      if (t.group && t.group !== lastGroup) {
        const sep = document.createElement('div');
        sep.className = 'task-group' + (lastGroup === null ? ' first' : '');
        sep.textContent = t.group;
        box.appendChild(sep);
      }
      lastGroup = t.group || '';
      const b = { ...t, type: 'clipboard', color: cowork ? '#6fa8dc' : '#c9a2e0' };
      box.appendChild(makeKey(b, { task: true }, (el) => trigger(el, b, index, cowork ? 'cowork' : 'task')));
    });
  }


  function renderProjects() {
    const box = $('#projects');
    box.innerHTML = '';
    const list = config.projects || [];
    if (!list.length) {
      box.innerHTML = '<p class="empty-small">Aucun projet sur ce PC. Les touches du Deck marchent quand même.</p>';
      $('#projectActions').innerHTML = '';
      return;
    }
    const saved = store.get('project', null);
    const found = list.findIndex((p) => p.name === saved);
    list.forEach((p, i) => {
      const el = document.createElement('button');
      el.className = 'project';
      el.setAttribute('role', 'radio');
      el.innerHTML = `<span class="pname">${escapeHtml(p.name)}</span>${p.found === false ? '<span class="pfolder">Dossier absent sur ce PC</span>' : p.desc ? `<span class="pfolder">${escapeHtml(p.desc)}</span>` : ''}`;
      if (p.found === false) el.classList.add('missing');
      el.addEventListener('click', () => { vibrate(10); pickProject(i); });
      box.appendChild(el);
    });
    pickProject(found >= 0 ? found : 0);
  }

  function renderProjectActions() {
    const box = $('#projectActions');
    box.innerHTML = '';
    const p = (config.projects || [])[activeProject];
    if (!p) return;
    (config.projectActions || []).forEach((b, index) => {
      const unavailable = b.needsRun && !p.run;
      const desc = unavailable ? 'Pas de commande de lancement pour ce projet.' : b.needsRun ? `${b.desc || 'Démarre le projet.'} (${p.run})` : b.desc;
      box.appendChild(makeKey({ ...b, desc }, { compact: true, unavailable }, (el) => trigger(el, b, index, 'project')));
    });
  }

  function makeKey(b, opts, onPress) {
    const el = document.createElement('button');
    const legend = b.icon || '';
    el.className = 'key' + (opts.compact ? ' compact' : '') + (opts.task ? ' task' : '') + (b.wide ? ' wide' : '') + (b.accent ? ' accent' : '') +
      ([...legend].length > 6 ? ' long' : '') + (opts.unavailable ? ' unavailable' : '');
    el.title = b.preview || '';
    if (b.color) el.style.setProperty('--led', b.color);
    if (b.accent && b.color) el.style.setProperty('--cap-accent', b.color);
    const hint = b.desc ? '' : opts.sub || '';
    el.innerHTML = `
      <span class="led"></span>
      ${legend && !opts.compact && !opts.task ? `<span class="legend">${escapeHtml(legend)}</span>` : ''}
      <span class="foot">
        <span class="name">${escapeHtml(b.label || 'Sans nom')}</span>
        ${b.desc ? `<span class="desc">${escapeHtml(b.desc)}</span>` : ''}
        <span class="hint">${escapeHtml(hint)}</span>
      </span>`;
    el.dataset.hint = hint;
    el.addEventListener('pointerdown', () => el.classList.add('down'));
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, () => el.classList.remove('down')));
    el.addEventListener('click', () => onPress(el));
    // appui long : affiche l'explication (utile quand l'écran est trop petit pour l'afficher sur la touche)
    if (b.desc) el.addEventListener('contextmenu', (e) => { e.preventDefault(); vibrate(15); toast(b.label + ' : ' + b.desc, 'ok', 4000); });
    return el;
  }

  function renderDeck() {
    renderProjects();
    renderControls();
  }
  // Les touches du bas changent selon le mode : Claude Code ou Cowork
  function renderControls() {
    grid.innerHTML = '';
    const shown = config.buttons.map((b, index) => ({ b, index })).filter(({ b }) => !b.modes || b.modes.includes(taskMode));
    if (!shown.length) {
      grid.innerHTML = '<div class="empty">Aucune touche pour ce mode. Ajoute des boutons dans config.json.</div>';
      return;
    }
    grid.dataset.mode = taskMode;
    shown.forEach(({ b, index }) => {
      grid.appendChild(makeKey(b, { sub: b.sub || b.preview || '' }, (el) => trigger(el, b, index, 'main')));
    });
  }


  // Retour visuel sur la touche elle-même : le contour et la ligne du bas changent un instant
  function feedback(el, ok, text) {
    const hint = el.querySelector('.hint');
    el.classList.remove('lit-ok', 'lit-err');
    el.classList.add(ok ? 'lit-ok' : 'lit-err');
    hint.textContent = text;
    hint.className = 'hint ' + (ok ? 'done' : 'fail');
    clearTimeout(el._fb);
    el._fb = setTimeout(() => {
      el.classList.remove('lit-ok', 'lit-err');
      hint.textContent = el.dataset.hint;
      hint.className = 'hint';
    }, ok ? 1400 : 2600);
  }

  const DONE_TEXT = { clipboard: 'Copié !', keystroke: 'Envoyé', command: 'Terminé' };

  async function trigger(el, b, index, group) {
    if (el.classList.contains('busy')) return;
    if (b.confirm && !window.confirm(`Lancer « ${b.label} » ?`)) return;
    vibrate(20);
    el.classList.add('busy');
    const type = b.type || 'command';
    const proj = (config.projects || [])[activeProject];
    if (type === 'command') log(`> ${b.label}${proj ? ' dans ' + proj.name : ''}`, 'info');
    try {
      const r = await api('/api/action', { index, label: b.label, group, project: proj ? activeProject : null, mode: taskMode });
      el.classList.remove('busy');
      if (r.ok) {
        const text = type === 'clipboard' ? (r.message || 'Copié !') : b.newWindow ? 'Lancé' : DONE_TEXT[type] || 'OK';
        feedback(el, true, text);
        if (group === 'cowork') toast('Collé dans l\'appli Claude. Complète ta demande (onglet Dicter si tu veux parler), puis appuie sur Valider.', 'ok', 4200);
        else if (group === 'task' || (type === 'clipboard' && b.paste)) toast('Collé dans Claude Code. Relis, puis appuie sur Valider pour l\'envoyer.', 'ok', 3200);
        else if (type === 'clipboard') toast('Texte copié dans le presse-papiers');
        log(r.message || b.label, 'ok', type === 'command' ? r.output : undefined);
        if (type === 'command' && !b.newWindow) showOutput(b.label, r.output);
      } else {
        vibrate([40, 60, 40]);
        feedback(el, false, 'Échec');
        toast(r.message || 'L\'action a échoué', 'err', 3200);
        log(r.message || 'Erreur', 'err', r.output);
        if (/recharge/i.test(r.message || '')) loadConfig();
      }
    } catch (err) {
      el.classList.remove('busy');
      vibrate([40, 60, 40]);
      feedback(el, false, 'PC injoignable');
      toast('Le PC ne répond pas. Vérifie que start.bat tourne toujours.', 'err', 3500);
      log('PC injoignable : ' + err.message, 'err');
    }
  }


  // ---------------------------------------------------------------------------
  // Zone 2 : Tableau blanc
  // ---------------------------------------------------------------------------
  const board = (() => {
    const wrap = $('#canvasWrap');
    const canvas = $('#board');
    const ctx = canvas.getContext('2d');
    const DPR = Math.min(window.devicePixelRatio || 1, 2);
    const BG = '#1c1b19'; // fond du PNG exporté

    let color = '#f8fafc';
    let size = 5;
    let erasing = false;
    let drawing = null; // { id, pts: [], pen }
    const undoStack = [];
    const UNDO_MAX = 12;

    // Mode room : le tableau devient une liste de traits partagés.
    // Coordonnées divisées par la largeur du tableau, pour que tout le monde voie la même chose.
    let shared = null; // { me, strokes: [] } quand on est dans une room
    let cur = null;    // trait en cours, en mode room
    let pending = [];  // points pas encore envoyés
    let sendTimer = null;
    const unit = () => wrap.clientWidth || 1;
    const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

    function flush(done) {
      clearTimeout(sendTimer); sendTimer = null;
      if (!cur || (!pending.length && !done)) return;
      const msg = { t: 'stroke', id: cur.id, color: cur.color, size: cur.size, erase: cur.erase, pts: pending, done: !!done };
      pending = [];
      api('/api/room/send', msg).catch(() => {});
    }
    function queuePoint(pt) {
      const W = unit();
      const v = [+(pt.x / W).toFixed(4), +(pt.y / W).toFixed(4), +(widthFor(pt) / W).toFixed(4)];
      cur.pts.push(...v);
      pending.push(...v);
      if (!sendTimer) sendTimer = setTimeout(() => flush(false), 60);
    }

    // Dessine un trait partagé à partir du point n° from
    function drawShared(st, from = 0) {
      const W = unit(), p = st.pts;
      if (p.length < 3) return;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
      ctx.strokeStyle = st.color; ctx.fillStyle = st.color;
      const start = Math.max(0, from - 3);
      if (start === 0 && p.length === 3) {
        ctx.beginPath(); ctx.arc(p[0] * W, p[1] * W, (p[2] * W) / 2, 0, Math.PI * 2); ctx.fill();
        return;
      }
      for (let i = Math.max(3, start + 3); i < p.length; i += 3) {
        ctx.lineWidth = p[i + 2] * W;
        ctx.beginPath();
        ctx.moveTo(p[i - 3] * W, p[i - 2] * W);
        ctx.lineTo(p[i] * W, p[i + 1] * W);
        ctx.stroke();
      }
    }
    function redrawShared() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (shared) shared.strokes.forEach((st) => drawShared(st, 0));
    }

    // Le canvas ne rétrécit jamais : en tournant la tablette, rien n'est perdu.
    function resize() {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      if (!w || !h) return;
      const needW = Math.ceil(Math.max(w, canvas.width / DPR));
      const needH = Math.ceil(Math.max(h, canvas.height / DPR));
      if (needW * DPR === canvas.width && needH * DPR === canvas.height) return;
      let old = null;
      if (canvas.width && canvas.height) {
        old = document.createElement('canvas');
        old.width = canvas.width; old.height = canvas.height;
        old.getContext('2d').drawImage(canvas, 0, 0);
      }
      canvas.width = needW * DPR;
      canvas.height = needH * DPR;
      canvas.style.width = needW + 'px';
      canvas.style.height = needH + 'px';
      if (old) ctx.drawImage(old, 0, 0);
      undoStack.length = 0; // les instantanés n'ont plus la bonne taille
      if (shared) redrawShared();
    }

    function pos(e) {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure };
    }

    function widthFor(pt) {
      const base = erasing ? size * 4 : size;
      if (drawing && drawing.pen && pt.p > 0) return base * (0.35 + pt.p * 1.3);
      return base;
    }

    function setupStroke() {
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
    }

    function snapshot() {
      try {
        undoStack.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (undoStack.length > UNDO_MAX) undoStack.shift();
      } catch { /* mémoire insuffisante : pas d'annulation pour ce trait */ }
    }

    function start(id, pt, pen) {
      if (drawing) return; // un seul doigt dessine à la fois
      if (!shared) snapshot();
      drawing = { id, pts: [pt], pen, lastMid: pt };
      if (shared) {
        cur = { id: newId(), by: shared.me, color, size: size / unit(), erase: erasing, pts: [] };
        shared.strokes.push(cur);
        pending = [];
        queuePoint(pt);
      }
      setupStroke();
      // point initial (tap simple = un point)
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, widthFor(pt) / 2, 0, Math.PI * 2);
      ctx.fill();
    }

    function move(id, pt) {
      if (!drawing || drawing.id !== id) return;
      const pts = drawing.pts;
      const prev = pts[pts.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.8) return;
      pts.push(pt);
      if (shared && cur) queuePoint(pt);
      const mid = { x: (prev.x + pt.x) / 2, y: (prev.y + pt.y) / 2 };
      setupStroke();
      ctx.lineWidth = widthFor(pt);
      ctx.beginPath();
      ctx.moveTo(drawing.lastMid.x, drawing.lastMid.y);
      ctx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y);
      ctx.stroke();
      drawing.lastMid = mid;
    }

    function end(id) {
      if (!drawing || drawing.id !== id) return;
      const pts = drawing.pts;
      const last = pts[pts.length - 1];
      if (pts.length > 1) {
        setupStroke();
        ctx.lineWidth = widthFor(last);
        ctx.beginPath();
        ctx.moveTo(drawing.lastMid.x, drawing.lastMid.y);
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
      drawing = null;
      if (shared && cur) { flush(true); cur = null; }
    }

    if (window.PointerEvent) {
      canvas.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button > 0) return;
        e.preventDefault();
        try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
        start(e.pointerId, pos(e), e.pointerType === 'pen');
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!drawing || drawing.id !== e.pointerId) return;
        e.preventDefault();
        const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        (events.length ? events : [e]).forEach((ev) => move(e.pointerId, pos(ev)));
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) =>
        canvas.addEventListener(t, (e) => end(e.pointerId))
      );
    } else {
      // Repli pour vieux navigateurs : Touch Events + souris
      canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const t = e.changedTouches[0];
        start('t' + t.identifier, pos(t), false);
      }, { passive: false });
      canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) move('t' + t.identifier, pos(t));
      }, { passive: false });
      ['touchend', 'touchcancel'].forEach((type) =>
        canvas.addEventListener(type, (e) => { for (const t of e.changedTouches) end('t' + t.identifier); })
      );
      canvas.addEventListener('mousedown', (e) => start('m', pos(e), false));
      window.addEventListener('mousemove', (e) => move('m', pos(e)));
      window.addEventListener('mouseup', () => end('m'));
    }

    // Outils
    $$('#colors .swatch').forEach((s) => s.addEventListener('click', () => {
      color = s.dataset.color;
      erasing = false;
      $$('#colors .swatch').forEach((x) => x.classList.toggle('active', x === s));
      $('#eraser').classList.remove('active');
      vibrate(8);
    }));
    $('#eraser').addEventListener('click', () => {
      erasing = !erasing;
      $('#eraser').classList.toggle('active', erasing);
      $$('#colors .swatch').forEach((x) => x.classList.toggle('active', !erasing && x.dataset.color === color));
      vibrate(8);
    });
    $$('#sizes .size').forEach((s) => s.addEventListener('click', () => {
      size = Number(s.dataset.size);
      $$('#sizes .size').forEach((x) => x.classList.toggle('active', x === s));
      vibrate(8);
    }));
    $('#undo').addEventListener('click', () => {
      if (shared) {
        const i = shared.strokes.map((x) => x.by).lastIndexOf(shared.me);
        if (i < 0) return toast('Rien à annuler', 'err', 1000);
        const [st] = shared.strokes.splice(i, 1);
        api('/api/room/send', { t: 'undo', id: st.id }).catch(() => {});
        redrawShared(); vibrate(8);
        return;
      }
      const img = undoStack.pop();
      if (!img) return toast('Rien à annuler', 'err', 1000);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.putImageData(img, 0, 0);
      vibrate(8);
    });
    $('#clearBoard').addEventListener('click', async () => {
      if (shared) {
        if (!shared.host) return toast('Seul l’host peut effacer le tableau commun', 'err', 2200);
        const r = await api('/api/room/send', { t: 'clear' });
        if (!r.ok) return toast(r.message, 'err', 2500);
        shared.strokes = []; redrawShared(); vibrate(15);
        return toast('Tableau commun effacé', 'ok', 1500);
      }
      snapshot();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      vibrate(15);
      toast('Tableau effacé. Annuler le récupère.', 'ok', 1600);
    });

    // Export : zone visible, sur fond sombre opaque (lisible une fois collé dans Claude Code)
    function exportPng() {
      const w = Math.round(wrap.clientWidth * DPR), h = Math.round(wrap.clientHeight * DPR);
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      const o = out.getContext('2d');
      o.fillStyle = BG;
      o.fillRect(0, 0, w, h);
      o.drawImage(canvas, 0, 0, w, h, 0, 0, w, h);
      return out.toDataURL('image/png');
    }

    $('#saveBoard').addEventListener('click', async () => {
      const btn = $('#saveBoard');
      if (btn.disabled) return;
      btn.disabled = true;
      vibrate(20);
      try {
        const r = await api('/api/sketch', { image: exportPng() });
        if (!r.ok) throw new Error(r.message);
        toast((r.copied ? 'Chemin copié : ' : 'Enregistré, chemin non copié : ') + r.path, r.copied ? 'ok' : 'err', 3500);
        log(`Croquis : ${r.path}${r.copied ? ' (chemin copié)' : ''}`, r.copied ? 'ok' : 'err', r.output);
      } catch (err) {
        toast(err.message, 'err', 3000);
        log('Croquis : ' + err.message, 'err');
      } finally {
        btn.disabled = false;
      }
    });

    window.addEventListener('resize', () => requestAnimationFrame(resize));

    // Entrée / sortie de room, et traits reçus des autres
    function setShared(state) {
      if (state) {
        shared = { me: state.you, host: state.host, strokes: (state.strokes || []).map((x) => ({ ...x, pts: x.pts.slice() })) };
        undoStack.length = 0;
        resize(); redrawShared();
      } else if (shared) {
        shared = null; cur = null; pending = [];
      }
    }
    function remote(m) {
      if (!shared) return;
      if (m.t === 'stroke') {
        let st = shared.strokes.find((x) => x.id === m.id);
        if (!st) { st = { id: m.id, by: m.by, color: m.color, size: m.size, erase: m.erase, pts: [] }; shared.strokes.push(st); }
        const from = st.pts.length;
        st.pts.push(...m.pts);
        drawShared(st, from);
      } else if (m.t === 'undo') {
        shared.strokes = shared.strokes.filter((x) => x.id !== m.id); redrawShared();
      } else if (m.t === 'clear') {
        shared.strokes = []; redrawShared();
      }
    }
    return { resize, setShared, remote };
  })();

  // ---------------------------------------------------------------------------
  // Room : tableau commun, discussion et partage de fenêtre avec d'autres Decks
  // ---------------------------------------------------------------------------
  const room = (() => {
    let st = null;          // état renvoyé par le serveur
    let side = 'people';
    let unread = 0;
    let watching = false;
    let mySharing = false;

    const dlg = $('#roomDialog'), shareDlg = $('#shareDialog');
    $('#roomName').value = store.get('roomName', '');

    function render() {
      const on = !!(st && st.status === 'connecte');
      $('#roomOff').hidden = on;
      $('#roomOn').hidden = !on;
      if (!on) { $('#roomSide').hidden = true; showScreen(false); return; }
      $('#roomCode').textContent = st.code;
      $('#roomKey').hidden = !st.host;
      if (st.host) $('#roomKeyText').textContent = st.key;
      $('#roomCount').textContent = st.members.length;
      $('#roomShare').hidden = !st.host;
      $('#roomShare').textContent = mySharing ? 'Arrêter le partage' : 'Partager Claude';
      $('#roomShare').classList.toggle('sharing', mySharing);
      $('#roomWatch').hidden = st.host || !st.sharing;
      $('#roomUnread').hidden = !unread;
      $('#roomUnread').textContent = unread;
      if (!st.sharing && watching) showScreen(false);
      renderPeople();
    }

    function renderPeople() {
      const box = $('#roomPeopleList');
      box.innerHTML = '';
      st.members.forEach((m) => {
        const row = document.createElement('div');
        row.className = 'person';
        row.innerHTML = `<span>${escapeHtml(m.name)}${m.id === st.you ? ' (toi)' : ''}</span><em>${m.host ? 'host' : ''}</em>`;
        if (st.host && !m.host) {
          const b = document.createElement('button');
          b.className = 'small-key'; b.textContent = 'Retirer';
          b.addEventListener('click', () => api('/api/room/send', { t: 'kick', id: m.id }));
          row.appendChild(b);
        }
        box.appendChild(row);
      });
      if (st.host) {
        const lock = document.createElement('button');
        lock.className = 'small-key lock';
        lock.textContent = st.locked ? 'Rouvrir aux nouveaux' : 'Fermer aux nouveaux';
        lock.addEventListener('click', async () => {
          const r = await api('/api/room/send', { t: 'lock', on: !st.locked });
          if (r.ok) { st.locked = !st.locked; renderPeople(); toast(st.locked ? 'Plus personne ne peut entrer' : 'La room est de nouveau ouverte', 'ok'); }
        });
        box.appendChild(lock);
      }
    }

    function addMsg(m) {
      const box = $('#roomMsgs');
      const el = document.createElement('p');
      el.className = 'msg' + (st && m.id === st.you ? ' mine' : '');
      el.innerHTML = `<b>${escapeHtml(m.from)}</b> ${escapeHtml(m.text)}`;
      box.appendChild(el);
      box.scrollTop = box.scrollHeight;
    }

    function openSide(which) {
      side = which;
      $('#roomSide').hidden = false;
      $('#roomPeopleList').hidden = which !== 'people';
      $('#roomChat').hidden = which !== 'chat';
      $$('#roomSide [data-side]').forEach((b) => b.classList.toggle('active', b.dataset.side === which));
      if (which === 'chat') { unread = 0; render(); setTimeout(() => $('#roomSayText').focus(), 50); }
    }

    function showScreen(on) {
      watching = on;
      $('#roomScreen').hidden = !on;
      $('.board-block').classList.toggle('watching', on);
      $('#roomWatch').classList.toggle('active', on);
    }

    function enter(state) {
      st = state;
      mySharing = !!state.mySharing;
      unread = 0;
      $('#roomMsgs').innerHTML = '';
      (state.chat || []).forEach(addMsg);
      board.setShared(state);
      if (state.sharing) $('#roomScreenTitle').textContent = state.shareTitle ? `Écran de l’host : ${state.shareTitle}` : 'Écran de l’host';
      if (state.sharing && !state.host) api('/api/room/frame').then((r) => { if (r.ok && r.frame) { $('#roomFrame').src = 'data:image/jpeg;base64,' + r.frame.data; $('#roomWait').hidden = true; } }).catch(() => {});
      render();
    }
    function exit(reason) {
      if (st) board.setShared(null);
      st = null; mySharing = false;
      $('#roomFrame').removeAttribute('src');
      render();
      if (reason) toast(reason, 'err', 3500);
    }

    // Fenêtres de dialogue
    let mode = 'join';
    function openDialog(m) {
      mode = m;
      $('#roomDialogTitle').textContent = m === 'create' ? 'Créer une room' : 'Rejoindre une room';
      $('#roomJoinFields').hidden = m === 'create';
      $('#roomGo').textContent = m === 'create' ? 'Créer' : 'Rejoindre';
      $('#roomDialogNote').textContent = m === 'create'
        ? 'Tu recevras un code et une clé à donner aux personnes que tu invites. Le tableau perso est remplacé par le tableau commun : enregistre-le avant si tu veux le garder.'
        : 'Demande le code et la clé à l’host. Ton tableau perso est remplacé par le tableau commun.';
      dlg.hidden = false;
      setTimeout(() => (m === 'create' || !$('#roomName').value ? $('#roomName') : $('#roomCodeIn')).focus(), 50);
    }
    $('#roomCreate').addEventListener('click', () => openDialog('create'));
    $('#roomJoin').addEventListener('click', () => openDialog('join'));
    $('#roomCancel').addEventListener('click', () => (dlg.hidden = true));
    $('#roomForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#roomGo');
      if (btn.disabled) return;
      const name = $('#roomName').value.trim();
      store.set('roomName', name);
      btn.disabled = true; btn.textContent = 'Connexion…';
      try {
        const r = mode === 'create'
          ? await api('/api/room/create', { name })
          : await api('/api/room/join', { name, code: $('#roomCodeIn').value, key: $('#roomKeyIn').value });
        if (!r.ok) throw new Error(r.message);
        dlg.hidden = true;
        enter(r.room);
        toast(r.room.host ? 'Room créée : donne le code et la clé aux invités' : 'Tu es dans la room ' + r.room.code, 'ok', 3000);
      } catch (err) {
        toast(err.message, 'err', 4500);
      } finally {
        btn.disabled = false; btn.textContent = mode === 'create' ? 'Créer' : 'Rejoindre';
      }
    });

    $('#roomKey').addEventListener('click', async () => {
      const text = `Room Tablet Deck : code ${st.code}, clé ${st.key}`;
      try { await navigator.clipboard.writeText(text); toast('Code et clé copiés', 'ok'); }
      catch { toast(text, 'ok', 6000); }
    });
    $('#roomPeople').addEventListener('click', () => openSide('people'));
    $('#roomChatBtn').addEventListener('click', () => openSide('chat'));
    $$('#roomSide [data-side]').forEach((b) => b.addEventListener('click', () => openSide(b.dataset.side)));
    $('#roomSideClose').addEventListener('click', () => ($('#roomSide').hidden = true));
    $('#roomSay').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#roomSayText');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      const r = await api('/api/room/send', { t: 'chat', text });
      if (!r.ok) toast(r.message, 'err');
    });
    $('#roomLeave').addEventListener('click', async () => {
      if (st && st.host && !confirmLeave()) return;
      await api('/api/room/leave', {});
      exit();
      toast('Tu as quitté la room', 'ok');
    });
    let leaveArmed = 0;
    function confirmLeave() {
      if (Date.now() - leaveArmed < 3000) return true;
      leaveArmed = Date.now();
      toast('Tu es l’host : la room fermera pour tout le monde. Touche encore Quitter pour confirmer.', 'err', 3000);
      return false;
    }

    // Partage de fenêtre (host)
    $('#roomShare').addEventListener('click', async () => {
      if (mySharing) {
        await api('/api/room/share', { on: false });
        mySharing = false; render();
        return toast('Partage arrêté', 'ok');
      }
      const list = $('#shareList');
      list.innerHTML = '<p class="note">Recherche des fenêtres…</p>';
      shareDlg.hidden = false;
      const r = await api('/api/room/windows');
      if (!r.ok) { list.innerHTML = `<p class="note">${escapeHtml(r.message)}</p>`; return; }
      list.innerHTML = '';
      r.windows.forEach((w) => {
        const b = document.createElement('button');
        b.className = 'share-win' + (w.likely ? ' likely' : '');
        b.innerHTML = `<b>${escapeHtml(w.title)}</b><span>${escapeHtml(w.proc)}${w.likely ? ' (sans doute Claude)' : ''}</span>`;
        b.addEventListener('click', async () => {
          shareDlg.hidden = true;
          const s2 = await api('/api/room/share', { on: true, hwnd: w.hwnd, title: w.title });
          if (!s2.ok) return toast(s2.message, 'err', 4000);
          mySharing = true; render();
          toast('Les invités voient maintenant cette fenêtre', 'ok', 2500);
        });
        list.appendChild(b);
      });
    });
    $('#shareCancel').addEventListener('click', () => (shareDlg.hidden = true));
    $('#roomWatch').addEventListener('click', () => showScreen(!watching));
    $('#roomScreenClose').addEventListener('click', () => showScreen(false));

    // Événements du serveur
    function onEvent(m) {
      if (m.t === 'state') { if (m.state) enter(m.state); else exit(); return; }
      if (m.t === 'closed') return exit(m.reason);
      if (m.t === 'error') return toast(m.message, 'err', 4000);
      if (!st) { refresh(); return; } // arrivé avant la réponse de connexion : on relit l'état
      switch (m.t) {
        case 'members': {
          const before = st.members.length;
          st.members = m.members;
          if (m.members.length > before) toast(`${m.members[m.members.length - 1].name} a rejoint la room`, 'ok');
          break;
        }
        case 'stroke': case 'undo': case 'clear': board.remote(m); return;
        case 'chat':
          addMsg(m);
          if (m.id !== st.you && ($('#roomSide').hidden || side !== 'chat')) { unread++; toast(`${m.from} : ${m.text}`, 'ok', 3000); }
          break;
        case 'sharing':
          st.sharing = m.on;
          if (m.on) { $('#roomScreenTitle').textContent = m.title ? `Écran de l’host : ${m.title}` : 'Écran de l’host'; $('#roomWait').hidden = false; toast('L’host partage sa fenêtre Claude : touche « Écran de l’host »', 'ok', 3500); }
          else { $('#roomFrame').removeAttribute('src'); toast('L’host a arrêté le partage', 'ok'); }
          break;
        case 'frame':
          $('#roomFrame').src = 'data:image/jpeg;base64,' + m.data;
          $('#roomWait').hidden = true;
          return;
        case 'myshare': mySharing = m.on; break;
        case 'locked': st.locked = m.on; break;
      }
      render();
    }

    let refreshTimer = null;
    function refresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        api('/api/room').then((r) => { if (r && r.ok && r.room && r.room.status === 'connecte') enter(r.room); }).catch(() => {});
      }, 400);
    }
    refresh();
    return { onEvent };
  })();

  // ---------------------------------------------------------------------------
  // Zone 3 : Lanceur de test
  // ---------------------------------------------------------------------------
  const hostIn = $('#testHost'), portIn = $('#testPort'), pathIn = $('#testPath');
  const viewer = $('#viewer'), frame = $('#frame');
  let testInited = false;

  function testUrl() {
    const host = (hostIn.value.trim() || location.hostname).replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const port = String(portIn.value || '').trim();
    let p = pathIn.value.trim();
    if (p && !p.startsWith('/')) p = '/' + p;
    return `http://${host}${port ? ':' + port : ''}${p || '/'}`;
  }

  function refreshPreview() {
    $('#urlPreview').textContent = testUrl();
    $$('#quickPorts button').forEach((b) => b.classList.toggle('active', b.dataset.port === portIn.value));
    // l'adresse n'est mémorisée que si tu l'as changée (si l'IP du PC change, la valeur par défaut suit)
    const host = hostIn.value.trim() === location.hostname ? '' : hostIn.value.trim();
    store.set('test', { host, port: portIn.value, path: pathIn.value });
  }

  function initTest() {
    if (testInited) return;
    testInited = true;
    const saved = store.get('test', null);
    hostIn.value = (saved && saved.host) || location.hostname;
    portIn.value = (saved && saved.port) || (config && config.testPort) || 3000;
    pathIn.value = (saved && saved.path) || '';
    const qp = $('#quickPorts');
    [3000, 5173, 8080, 4200, 8000].forEach((port) => {
      const b = document.createElement('button');
      b.className = 'small-key';
      b.dataset.port = String(port);
      b.textContent = ':' + port;
      b.addEventListener('click', () => { portIn.value = port; refreshPreview(); vibrate(8); });
      qp.appendChild(b);
    });
    [hostIn, portIn, pathIn].forEach((i) => i.addEventListener('input', refreshPreview));
    refreshPreview();
  }

  function openViewer() {
    const url = testUrl();
    frame.src = url;
    viewer.hidden = false;
    log('Test : ' + url, 'info');
    const el = document.documentElement;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fn && !document.fullscreenElement) { try { fn.call(el).catch?.(() => {}); } catch { /* */ } }
  }

  function closeViewer() {
    viewer.hidden = true;
    frame.src = 'about:blank';
    showTab('deck');
  }

  $('#openFull').addEventListener('click', () => { vibrate(15); openViewer(); });
  $('#openTab').addEventListener('click', () => { vibrate(15); window.open(testUrl(), '_blank'); });
  function reloadFrame() { const src = frame.src; frame.src = 'about:blank'; setTimeout(() => (frame.src = src), 50); }
  $('#frameReload').addEventListener('click', () => { vibrate(10); reloadFrame(); });
  // Auto : l'appli se recharge dès que Claude modifie un fichier
  let frameAuto = store.get('frameAuto', true), reloadTimer = null;
  const paintAuto = () => ($('#frameAuto .led-dot').className = 'led-dot' + (frameAuto ? ' on' : ''));
  paintAuto();
  $('#frameAuto').addEventListener('click', () => { vibrate(10); frameAuto = !frameAuto; store.set('frameAuto', frameAuto); paintAuto(); toast(frameAuto ? 'L\'appli se recharge quand Claude modifie un fichier' : 'Rechargement auto coupé'); });
  function onFileChanged() {
    if (!frameAuto || viewer.hidden) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { reloadFrame(); toast('Rechargé après une modification de Claude', 'ok', 1400); }, 900);
  }

  // Bouton flottant déplaçable : glisser pour le bouger, toucher pour revenir au deck
  (() => {
    const fab = $('#fab');
    const back = $('#backBtn');
    let drag = null;
    back.addEventListener('pointerdown', (e) => {
      const r = fab.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false, id: e.pointerId };
      try { back.setPointerCapture(e.pointerId); } catch { /* */ }
    });
    back.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 10) return;
      drag.moved = true;
      const maxL = window.innerWidth - fab.offsetWidth, maxT = window.innerHeight - fab.offsetHeight;
      fab.style.left = Math.max(0, Math.min(maxL, drag.left + dx)) + 'px';
      fab.style.top = Math.max(0, Math.min(maxT, drag.top + dy)) + 'px';
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    });
    back.addEventListener('pointerup', () => {
      if (drag && !drag.moved) { vibrate(15); closeViewer(); }
      drag = null;
    });
    back.addEventListener('pointercancel', () => (drag = null));
  })();




  // ---------------------------------------------------------------------------
  // Suivi : ce que fait Claude (crochets de Claude Code) et tests en direct
  // ---------------------------------------------------------------------------
  const feed = $('#feed');
  const feedItems = new Map();
  const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function colorLines(text) {
    return escapeHtml(text).split('\n').map((l) => {
      const c = /^\s*(✓|ok\b|PASS)/i.test(l) ? 'ok' : /^\s*(✗|FAIL|Error|npm ERR)/.test(l) ? 'err' : /^\s*⚠/.test(l) ? 'warn' : '';
      return c ? `<span class="${c}">${l}</span>` : l;
    }).join('\n');
  }
  function diffHtml(diff) {
    return diff.map((d) => {
      const del = d.old ? d.old.split('\n').map((l) => `<span class="del">- ${escapeHtml(l)}</span>`).join('\n') : '';
      const add = d.new ? d.new.split('\n').map((l) => `<span class="add">+ ${escapeHtml(l)}</span>`).join('\n') : '';
      return `<pre class="diff">${[del, add].filter(Boolean).join('\n')}</pre>`;
    }).join('');
  }
  function addActivity(it) {
    const empty = feed.querySelector('.feed-empty');
    if (empty) empty.remove();
    if (it.replaces && feedItems.has(it.replaces)) { feedItems.get(it.replaces).remove(); feedItems.delete(it.replaces); }
    const el = document.createElement('button');
    const state = it.running ? 'run' : it.failed ? 'fail' : it.kind === 'status' ? (it.ask ? 'ask' : 'good') : it.kind === 'edit' ? 'edit' : 'good';
    el.className = 'act s-' + state;
    let sub = '', body = '';
    if (it.kind === 'cmd') {
      sub = it.command.split('\n')[0];
      body = `<pre class="cmd">${escapeHtml(it.command)}</pre>` + (it.running ? '<p class="act-wait">En cours…</p>' : `<pre class="out">${colorLines(it.output || '(aucune sortie)')}</pre>`);
    } else if (it.kind === 'edit') {
      const n = (it.diff || []).reduce((a, d) => a + (d.new ? d.new.split('\n').length : 0), 0);
      const m = (it.diff || []).reduce((a, d) => a + (d.old ? d.old.split('\n').length : 0), 0);
      sub = `<span class="add">+${n}</span> <span class="del">-${m}</span>`;
      body = diffHtml(it.diff || []);
    }
    el.innerHTML = `<span class="act-led"></span>
      <span class="act-main"><span class="act-title">${escapeHtml(it.title)}</span>
      <span class="act-sub">${it.kind === 'edit' ? sub : escapeHtml(sub)}</span></span>
      <span class="act-meta">${escapeHtml(it.where || '')}<br>${hhmm(it.time)}</span>
      ${body ? `<span class="act-body">${body}</span>` : ''}`;
    if (body) el.addEventListener('click', () => { el.classList.toggle('open'); vibrate(6); });
    feed.prepend(el);
    feedItems.set(it.id, el);
    while (feed.children.length > 150) feed.lastChild.remove();
  }
  $('#feedClear').addEventListener('click', () => { feed.innerHTML = ''; feedItems.clear(); });

  // --- Tests ---
  const runOut = $('#runOut'), caps = $('#captures');
  let runId = null, onlyFails = store.get('onlyFails', false), counts = { ok: 0, err: 0 };
  const paintFails = () => { $('#onlyFails .led-dot').className = 'led-dot' + (onlyFails ? ' on' : ''); runOut.classList.toggle('only-fails', onlyFails); };
  paintFails();
  $('#onlyFails').addEventListener('click', () => { onlyFails = !onlyFails; store.set('onlyFails', onlyFails); paintFails(); });

  function renderTests() {
    const box = $('#testButtons');
    const p = (config.projects || [])[activeProject];
    $('#runTitle').textContent = p ? 'Tests de ' + p.name : 'Tests du projet';
    box.innerHTML = '';
    if (!p || !(p.tests || []).length) {
      box.innerHTML = '<p class="empty-small">Pas de test pour ce projet. Ajoute une liste "tests" dans config.json.</p>';
      return;
    }
    p.tests.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'small-key run-btn';
      b.textContent = t.label;
      b.title = t.desc || t.run;
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); toast(t.label + ' : ' + (t.desc || t.run), 'ok', 4000); });
      b.addEventListener('click', async () => {
        vibrate(15);
        try {
          const r = await api('/api/tests/run', { project: activeProject, index: i });
          if (!r.ok) throw new Error(r.message);
        } catch (err) { toast(err.message || 'Échec', 'err', 3000); }
      });
      box.appendChild(b);
    });
  }
  function paintCounts(done, code, ms) {
    const parts = [];
    if (counts.ok) parts.push(`<span class="ok">${counts.ok} réussis</span>`);
    if (counts.err) parts.push(`<span class="err">${counts.err} en échec</span>`);
    if (done) parts.push(code === 0 ? `<span class="ok">terminé en ${(ms / 1000).toFixed(1)} s</span>` : `<span class="err">échec (code ${code})</span>`);
    else parts.push('<span class="running">en cours</span>');
    $('#runCounts').innerHTML = parts.join('');
  }
  function onTestEvent(m) {
    if (m.type === 'test-start') {
      runId = m.runId; counts = { ok: 0, err: 0 };
      runOut.innerHTML = `<div class="run-cmd">${escapeHtml(m.where)} : ${escapeHtml(m.command)}</div>`;
      caps.innerHTML = ''; caps.hidden = !m.captures;
      $('#testStop').disabled = false;
      $$('.run-btn').forEach((b) => (b.disabled = true));
      paintCounts(false);
      if (!$('#tab-suivi').classList.contains('active')) toast('Test lancé : ' + m.label + '. Résultat dans Suivi.', 'ok', 2500);
      return;
    }
    if (m.runId !== runId) return;
    if (m.type === 'test-out') {
      const stick = runOut.scrollTop + runOut.clientHeight >= runOut.scrollHeight - 30;
      const frag = document.createDocumentFragment();
      m.text.replace(/\n$/, '').split('\n').forEach((l) => {
        const d = document.createElement('div');
        d.textContent = l || ' ';
        if (/^\s*[✓✗]\s+\d+\s/.test(l)) d.className = 'sum ' + (l.includes('✗') ? 'err' : 'ok'); // ligne de bilan
        else if (/^\s*✓/.test(l)) { d.className = 'ok pass'; counts.ok++; }
        else if (/^\s*✗/.test(l)) { d.className = 'err'; counts.err++; }
        else if (/^\s*⚠/.test(l)) d.className = 'warn';
        else if (/^\s{2,}/.test(l)) d.className = 'detail';
        frag.appendChild(d);
      });
      runOut.appendChild(frag);
      if (stick) runOut.scrollTop = runOut.scrollHeight;
      paintCounts(false);
    } else if (m.type === 'test-capture') {
      caps.hidden = false;
      const im = new Image(); im.src = m.url; im.alt = m.name; im.loading = 'lazy';
      im.addEventListener('click', () => openLightbox(m.url));
      caps.appendChild(im);
      caps.scrollLeft = caps.scrollWidth;
    } else if (m.type === 'test-end') {
      $('#testStop').disabled = true;
      $$('.run-btn').forEach((b) => (b.disabled = false));
      paintCounts(true, m.code, m.ms);
      runOut.scrollTop = runOut.scrollHeight;
      vibrate(m.code === 0 ? 60 : [100, 60, 100]);
      chime(m.code === 0 ? 'done' : 'ask');
      if (!$('#tab-suivi').classList.contains('active')) toast(m.code === 0 ? 'Tests terminés sans erreur' : 'Des tests ont échoué. Voir Suivi.', m.code === 0 ? 'ok' : 'err', 3500);
    }
  }
  $('#testStop').addEventListener('click', () => { vibrate(15); api('/api/tests/stop', {}).catch(() => {}); });

  // Résultat d'une commande (git status...) dans une fenêtre : le journal est caché sur petit écran
  const outBox = $('#outBox');
  function showOutput(title, text) {
    $('#outTitle').textContent = title;
    $('#outText').textContent = (text || '').trim() || '(aucune sortie)';
    outBox.hidden = false;
  }
  $('#outClose').addEventListener('click', () => (outBox.hidden = true));
  outBox.addEventListener('click', (e) => { if (e.target === outBox) outBox.hidden = true; });

  const lightbox = $('#lightbox');
  function openLightbox(url) { lightbox.querySelector('img').src = url; lightbox.hidden = false; }
  lightbox.addEventListener('click', () => (lightbox.hidden = true));

  // ---------------------------------------------------------------------------
  // Rester allumé : une minuscule vidéo muette en boucle empêche la mise en veille
  // (l'API officielle Wake Lock exige https, ce qu'on n'a pas sur le réseau local)
  // ---------------------------------------------------------------------------
  const awakeBtn = $('#awakeBtn'), awakeVideo = $('#awakeVideo');
  let awake = false;
  async function setAwake(on) {
    awake = on;
    try {
      if (on) await awakeVideo.play(); else awakeVideo.pause();
    } catch { awake = false; toast('Le navigateur refuse de garder l\'écran allumé', 'err', 3000); }
    awakeBtn.querySelector('.led-dot').className = 'led-dot' + (awake ? ' on' : '');
    store.set('awake', awake);
  }
  awakeBtn.addEventListener('click', () => { vibrate(10); setAwake(!awake); });
  // le navigateur coupe la vidéo quand on change d'appli : on la relance au retour
  document.addEventListener('visibilitychange', () => { if (!document.hidden && awake) awakeVideo.play().catch(() => {}); });

  // Son des alertes : un navigateur n'autorise le son qu'après un premier toucher
  let audio = null;
  document.addEventListener('pointerdown', () => {
    if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* pas de son */ } }
    if (audio && audio.state === 'suspended') audio.resume();
    if (store.get('awake', false) && !awake) setAwake(true);
  }, { capture: true });
  function chime(kind) {
    if (!audio) return;
    const notes = kind === 'ask' ? [660, 880, 660] : [523, 784];
    notes.forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      const t = audio.currentTime + i * 0.16;
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.16);
    });
  }

  // ---------------------------------------------------------------------------
  // Alertes de Claude Code (fini / attend une réponse)
  // ---------------------------------------------------------------------------
  const alertEl = $('#alert');
  function showAlert(a) {
    $('#alertTitle').textContent = a.title;
    $('#alertWhere').textContent = [a.where, a.detail && a.kind === 'ask' && a.detail !== a.title ? a.detail : ''].filter(Boolean).join(' : ');
    alertEl.className = 'alert ' + a.kind;
    alertEl.hidden = false;
    chime(a.kind);
    vibrate(a.kind === 'ask' ? [120, 80, 120] : 120);
    log(`${a.title}${a.where ? ' (' + a.where + ')' : ''}`, a.kind === 'ask' ? 'err' : 'ok');
  }
  $('#alertClose').addEventListener('click', () => (alertEl.hidden = true));
  $('#alertScreen').addEventListener('click', () => { alertEl.hidden = true; showTab('screen'); refreshShot(); });
  if (window.EventSource) {
    const es = new EventSource('/api/events');
    es.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'room') room.onEvent(m.msg);
      else if (m.type === 'activity') addActivity(m.item);
      else if (m.type === 'file-changed') onFileChanged();
      else if (m.type && m.type.startsWith('test-')) onTestEvent(m);
      else showAlert(m);
    };
    // au retour de connexion : on récupère ce qui s'est passé entre temps
    es.onopen = () => api('/api/activity').then((r) => { if (r && r.ok) { feed.innerHTML = ''; feedItems.clear(); r.items.forEach(addActivity); } }).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Dicter : texte et photo pour Claude Code
  // ---------------------------------------------------------------------------
  const dictee = $('#dictee');
  dictee.value = store.get('dictee', '');
  dictee.addEventListener('input', () => store.set('dictee', dictee.value));

  async function sendText(enter, btn) {
    const text = dictee.value.trim();
    if (!text) { toast('Écris ou dicte d\'abord ta demande', 'err', 2000); dictee.focus(); return; }
    btn.disabled = true; vibrate(20);
    try {
      const r = await api('/api/send', { text, enter });
      if (!r.ok) throw new Error(r.message);
      toast(enter ? 'Envoyé à Claude Code' : 'Collé. Appuie sur Valider pour l\'envoyer.');
      log((enter ? 'Envoyé : ' : 'Collé : ') + text.slice(0, 80), 'ok');
      if (enter) { dictee.value = ''; store.set('dictee', ''); }
    } catch (err) {
      toast(err.message || 'Échec', 'err', 3000); log('Dictée : ' + err.message, 'err');
    } finally { btn.disabled = false; }
  }
  $('#sendEnter').addEventListener('click', (e) => sendText(true, e.currentTarget));
  $('#sendPaste').addEventListener('click', (e) => sendText(false, e.currentTarget));
  $('#sendClear').addEventListener('click', () => { dictee.value = ''; store.set('dictee', ''); dictee.focus(); });

  let photoData = null;
  // La photo est réduite sur la tablette (1600 px max) : envoi rapide, lisible par Claude
  function loadPhoto(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      photoData = c.toDataURL('image/jpeg', 0.85);
      URL.revokeObjectURL(url);
      $('#photoPreview').innerHTML = '';
      const prev = new Image(); prev.src = photoData; prev.alt = 'Photo à envoyer';
      $('#photoPreview').appendChild(prev);
      $('#photoSend').disabled = false;
    };
    img.onerror = () => toast('Image illisible', 'err');
    img.src = url;
  }
  ['#photoCam', '#photoPick'].forEach((id) => $(id).addEventListener('change', (e) => { loadPhoto(e.target.files[0]); e.target.value = ''; }));
  $('#photoSend').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!photoData) return;
    btn.disabled = true; vibrate(20);
    try {
      const r = await api('/api/photo', { image: photoData, text: dictee.value.trim(), enter: false });
      if (!r.ok) throw new Error(r.message);
      toast('Photo collée dans Claude Code. Appuie sur Valider pour l\'envoyer.', 'ok', 3200);
      log('Photo : ' + r.path, 'ok');
      photoData = null;
      $('#photoPreview').innerHTML = '<span>Photo envoyée</span>';
      dictee.value = ''; store.set('dictee', '');
    } catch (err) {
      toast(err.message || 'Échec', 'err', 3000); log('Photo : ' + err.message, 'err');
      btn.disabled = false;
    }
  });

  // ---------------------------------------------------------------------------
  // Écran du PC
  // ---------------------------------------------------------------------------
  const shot = $('#shot');
  let shotTimer = null, shotAll = false, shotLoading = false;
  async function refreshShot() {
    if (shotLoading) return;
    shotLoading = true;
    try {
      const res = await fetch('/api/screen' + (shotAll ? '?all=1' : ''), { cache: 'no-store' });
      if (!res.ok) {
        let msg = res.status === 404
          ? 'Le serveur du PC tourne encore sur l\'ancienne version. Ferme la fenêtre de start.bat, relance-le, puis touche Actualiser.'
          : 'Capture impossible (erreur ' + res.status + ')';
        try { msg = (await res.json()).message || msg; } catch { /* */ }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const old = shot.src;
      shot.src = URL.createObjectURL(blob);
      if (old && old.startsWith('blob:')) URL.revokeObjectURL(old);
      shot.hidden = false;
      $('#shotEmpty').hidden = true;
    } catch (err) {
      $('#shotEmpty').hidden = false;
      $('#shotEmpty').textContent = err.message;
      setAuto(false);
    } finally { shotLoading = false; }
  }
  function setAuto(on) {
    clearInterval(shotTimer); shotTimer = null;
    if (on) { refreshShot(); shotTimer = setInterval(() => { if (!document.hidden && $('#tab-screen').classList.contains('active')) refreshShot(); }, 3000); }
    $('#shotAuto .led-dot').className = 'led-dot' + (on ? ' on' : '');
  }
  $('#shotNow').addEventListener('click', () => { vibrate(10); refreshShot(); });
  $('#shotAuto').addEventListener('click', () => { vibrate(10); setAuto(!shotTimer); });
  $('#shotZoom').addEventListener('click', (e) => { $('#shotWrap').classList.toggle('zoomed'); e.currentTarget.classList.toggle('active'); });
  $('#shotAll').addEventListener('click', (e) => { shotAll = !shotAll; e.currentTarget.classList.toggle('active', shotAll); refreshShot(); });
  $$('.rk').forEach((b) => b.addEventListener('click', async () => {
    vibrate(15);
    try {
      const r = await api('/api/keys', { keys: b.dataset.keys });
      if (!r.ok) throw new Error(r.message);
      toast('Touche ' + b.textContent + ' envoyée', 'ok', 1000);
      setTimeout(refreshShot, 700); // montre le résultat
    } catch (err) { toast(err.message, 'err', 2500); }
  }));

  // ---------------------------------------------------------------------------
  // Démarrage
  // ---------------------------------------------------------------------------
  loadConfig();
  showTab(store.get('tab', 'deck'));
  log('Connecté à ' + location.host, 'info');
})();
