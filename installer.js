// Installation de Tablet Deck sur ce PC (lancé par « Installer sur ce PC.bat »)
//  1. retrouve le dossier de chaque projet, sinon le demande, et l'écrit dans config.local.json
//  2. branche Claude Code sur Tablet Deck dans chaque projet (alertes + onglet Suivi)
//  3. vérifie Claude Code et curl, puis affiche l'adresse à taper sur la tablette
// Option --alertes : ne fait que l'étape 2.

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execSync } = require('child_process');
const { CONFIG_PATH, LOCAL_PATH, readJson, expandEnv, loadConfig } = require('./config-loader');
loadConfig(); // crée config.json depuis l'exemple si besoin

const C = { r: '\x1b[0m', b: '\x1b[1m', g: '\x1b[32m', y: '\x1b[33m', d: '\x1b[2m' };
const ok = (m) => console.log(`  ${C.g}OK${C.r}  ${m}`);
const warn = (m) => console.log(`  ${C.y}!!${C.r}  ${m}`);
const isDir = (d) => { try { return !!d && fs.statSync(d).isDirectory(); } catch { return false; } };

const cfg = readJson(CONFIG_PATH);
const local = fs.existsSync(LOCAL_PATH) ? readJson(LOCAL_PATH) : {};
local.projects = local.projects || {};
const port = Number(local.port || cfg.port || 4545);
const onlyHooks = process.argv.includes('--alertes');

// Une seule lecture du clavier pour toutes les questions
const lines = [];
const waiting = [];
let inputClosed = false;
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on('close', () => { inputClosed = true; while (waiting.length) waiting.shift()(''); });
function ask(question) {
  process.stdout.write(question);
  const clean = (a) => String(a).trim().replace(/^"|"$/g, '');
  if (lines.length) return Promise.resolve(clean(lines.shift()));
  if (inputClosed) return Promise.resolve('');
  return new Promise((res) => waiting.push((l) => res(clean(l))));
}

// Endroits où un projet se trouve souvent
function guess(folderName) {
  const home = os.homedir();
  const roots = [
    path.join(home, 'Documents'), path.join(home, 'OneDrive', 'Documents'), path.join(home, 'Desktop'),
    path.join(home, 'OneDrive', 'Desktop'), path.join(home, 'Bureau'), home,
    path.join(home, 'source', 'repos'), path.join(home, 'Projects'), path.join(home, 'Projets'),
    'D:\\', 'D:\\Documents', 'D:\\Projets', 'E:\\',
  ];
  return roots.map((r) => path.join(r, folderName)).find(isDir) || null;
}


// Devine comment lancer et tester un projet d'après ses fichiers
function detect(dir) {
  const out = { tests: [] };
  const pkgFile = path.join(dir, 'package.json');
  if (fs.existsSync(pkgFile)) {
    try {
      const scripts = readJson(pkgFile).scripts || {};
      if (scripts.dev) out.run = 'npm run dev';
      else if (scripts.start) out.run = 'npm start';
      if (scripts.test && !/no test specified/.test(scripts.test)) out.tests.push({ label: 'Tests', desc: 'Lance npm test.', run: 'npm test' });
    } catch {}
    out.desc = 'Projet Node';
  } else if (isDir(path.join(dir, 'ProjectSettings')) && isDir(path.join(dir, 'Assets'))) {
    out.desc = 'Projet Unity';
  } else if (fs.existsSync(path.join(dir, 'index.html'))) {
    out.run = 'python -m http.server 3000';
    out.desc = 'Site web';
  } else if (fs.existsSync(path.join(dir, 'pyproject.toml')) || fs.existsSync(path.join(dir, 'requirements.txt'))) {
    out.desc = 'Projet Python';
    if (isDir(path.join(dir, 'tests'))) out.tests.push({ label: 'Tests', desc: 'Lance pytest.', run: 'python -m pytest' });
  }
  return out;
}

async function addProjects(found) {
  local.ajouts = (local.ajouts || []).filter((a) => a && a.path && isDir(a.path));
  for (const a of local.ajouts) { ok(`${a.name} : ${a.path}`); found.push({ name: a.name, dir: a.path }); }
  for (;;) {
    const a = await ask(`  ${C.y}+${C.r}   Ajouter un projet de ce PC ? Colle le chemin de son dossier (Entrée pour continuer) :\n      `);
    if (!a) break;
    if (!isDir(a)) { warn(`Ce dossier n'existe pas : ${a}`); continue; }
    if (found.some((f) => path.resolve(f.dir).toLowerCase() === path.resolve(a).toLowerCase())) { warn('Ce projet est déjà dans la liste.'); continue; }
    const name = path.win32.basename(a.replace(/[\\/]+$/, ''));
    const d = detect(a);
    const entry = { name, desc: d.desc || '', path: a };
    if (d.run) entry.run = d.run;
    if (d.tests.length) entry.tests = d.tests;
    local.ajouts.push(entry);
    found.push({ name, dir: a });
    ok(`${name} ajouté${d.desc ? ` (${d.desc}${d.run ? `, lancé avec « ${d.run} »` : ''})` : ''}`);
  }
  return found;
}

async function findProjects() {
  console.log(`\n${C.b}Projets${C.r}`);
  const found = [];
  // Aucun projet présent sur ce PC : on installe sans projets, sans rien demander
  const anyHere = (cfg.projects || []).some((p) => {
    const o = local.projects[p.name] || {};
    const dir = expandEnv(o.path || p.path || '');
    return isDir(dir) || !!guess(path.win32.basename(dir));
  });
  if (!anyHere) {
    for (const p of cfg.projects || []) local.projects[p.name] = { ...(local.projects[p.name] || {}), hidden: true };
    console.log(`  ${C.d}--  Aucun projet de config.json sur ce PC (${(cfg.projects || []).map((p) => p.name).join(', ')}) : je les masque ici.${C.r}`);
    return found;
  }
  for (const p of cfg.projects || []) {
    const o = local.projects[p.name] || {};
    if (o.hidden) {
      const back = guess(path.win32.basename(expandEnv(o.path || p.path || '')));
      if (!back) { console.log(`  ${C.d}--  ${p.name} : pas sur ce PC${C.r}`); continue; }
      delete o.hidden; local.projects[p.name] = o;
    }
    let dir = expandEnv(o.path || p.path || '');
    if (!isDir(dir)) {
      const g = guess(path.win32.basename(dir));
      if (g) {
        dir = g;
        local.projects[p.name] = { ...o, path: g };
      } else {
        const a = await ask(`  ${C.y}??${C.r}  ${p.name} introuvable. Colle le chemin de son dossier (Entrée pour le masquer sur ce PC) :\n      `);
        if (a && isDir(a)) {
          dir = a;
          local.projects[p.name] = { ...o, path: a };
        } else {
          if (a) warn(`Ce dossier n'existe pas : ${a}`);
          local.projects[p.name] = { ...o, hidden: true };
          warn(`${p.name} masqué sur ce PC. Pour le remettre : retire "hidden" dans config.local.json.`);
          continue;
        }
      }
    }
    ok(`${p.name} : ${dir}`);
    found.push({ name: p.name, dir });
  }
  return found;
}

function hooksFor(portNum) {
  const cmd = `curl.exe -s -m 2 -X POST http://127.0.0.1:${portNum}/api/notify -H "Content-Type: application/json" --data-binary @-`;
  const h = [{ type: 'command', command: cmd }];
  return {
    Stop: [{ hooks: h }],
    Notification: [{ matcher: '', hooks: h }],
    PreToolUse: [{ matcher: 'Bash', hooks: h }],
    PostToolUse: [{ matcher: 'Bash|Edit|MultiEdit|Write', hooks: h }],
  };
}

// Ajoute nos hooks sans toucher aux réglages personnels déjà présents
function installHooks(projects) {
  console.log(`\n${C.b}Alertes de Claude Code${C.r}`);
  for (const { name, dir } of projects) {
    const claudeDir = path.join(dir, '.claude');
    const file = path.join(claudeDir, 'settings.local.json');
    let settings = {};
    if (fs.existsSync(file)) {
      try { settings = readJson(file); } catch { warn(`${name} : ${file} est illisible, je n'y touche pas.`); continue; }
    }
    settings.hooks = settings.hooks || {};
    for (const [event, entries] of Object.entries(hooksFor(port))) {
      const kept = (settings.hooks[event] || [])
        .map((e) => ({ ...e, hooks: (e.hooks || []).filter((x) => !String(x.command || '').includes('/api/notify')) }))
        .filter((e) => e.hooks.length);
      settings.hooks[event] = [...kept, ...entries];
    }
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    ok(`${name} : branché sur Tablet Deck (port ${port})`);
  }
}

function has(cmd) {
  try { execSync(`where ${cmd}`, { stdio: 'ignore' }); return true; } catch { return false; }
}

function checks() {
  console.log(`\n${C.b}Vérifications${C.r}`);
  const home = os.homedir();
  const cli = has('claude') || [
    path.join(home, '.local', 'bin', 'claude.exe'),
    path.join(process.env.APPDATA || '', 'npm', 'claude.cmd'),
  ].some((f) => fs.existsSync(f));
  let running = false;
  try { running = /claude/i.test(execSync('tasklist /fo csv /nh', { encoding: 'utf8' })); } catch {}
  if (cli) ok('Claude Code est installé');
  else if (running) warn("Claude Code tourne, mais la commande « claude » n'est pas trouvée : les alertes marcheront, le bouton « Claude Code » du Deck peut-être pas.");
  else warn("Claude Code introuvable : installe-le, sinon le bouton « Claude Code » et les alertes ne marcheront pas.");
  has('curl.exe') ? ok('curl est présent (alertes)') : warn('curl.exe introuvable : les alertes de Claude Code ne marcheront pas.');
  warn("Vérifie que l'appli Claude (bureau) est installée et connectée : le mode Cowork du Deck colle dedans.");
}

function addresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')
        && !/virtualbox|vbox|vmware|vethernet|hyper-v|wsl|docker/i.test(name)) out.push(a.address);
    }
  }
  return out;
}

(async () => {
  try {
    const projects = await findProjects();
    if (!onlyHooks) await addProjects(projects);
    else for (const a of local.ajouts || []) if (a && isDir(a.path)) projects.push({ name: a.name, dir: a.path });
    if (!onlyHooks) {
      local._aide = local._aide || [
        "Réglages propres à ce PC. config.json garde les boutons communs à tous tes PC.",
        'projects : { "Nom du projet": { "path": "dossier sur ce PC" } } ou { "hidden": true } pour le masquer.',
        'ajouts : projets présents seulement sur ce PC. Ils reçoivent les tâches du « modele » de config.json. Pour en ajouter, relance « Installer sur ce PC.bat ».',
        'port : à changer seulement si 4545 est déjà pris sur ce PC (relance ensuite « Installer sur ce PC.bat »).',
      ];
      fs.writeFileSync(LOCAL_PATH, JSON.stringify(local, null, 2) + '\n');
    }
    installHooks(projects);
    if (!onlyHooks) {
      checks();
      console.log(`\n${C.b}Sur la tablette${C.r} (même Wi-Fi que ce PC), ouvre :`);
      for (const a of addresses()) console.log(`      ${C.g}${C.b}http://${a}:${port}${C.r}`);
    }
    console.log(`\n  Relance Claude Code dans chaque projet pour que les alertes soient prises en compte.\n`);
    rl.close();
  } catch (err) {
    console.error(`\n[ERREUR] ${err.message}\n`);
    process.exit(1);
  }
  process.exit(0);
})();
