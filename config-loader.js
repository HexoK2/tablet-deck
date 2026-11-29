// Lecture de la configuration : config.json (commun à tous les PC)
// + config.local.json (propre à ce PC, facultatif)

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const CONFIG_PATH = path.join(ROOT, 'config.json');
const LOCAL_PATH = path.join(ROOT, 'config.local.json');
const EXAMPLE_PATH = path.join(ROOT, 'config.exemple.json');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function expandEnv(str) {
  return String(str).replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
}

function loadLocal() {
  if (!fs.existsSync(LOCAL_PATH)) return {};
  try {
    return readJson(LOCAL_PATH);
  } catch (err) {
    throw new Error('config.local.json : ' + err.message);
  }
}

// Ce que config.local.json peut changer :
//   "port": 4545
//   "projects": { "MonSite": { "path": "D:\\Projets\\MonSite" }, "MonJeu": { "hidden": true } }
//   "ajouts": [ { "name": "MonJeu", "path": "C:\\...\\MonJeu", "run": "npm start", "tests": [...] } ]
function loadConfig() {
  // Premier lancement : config.json (personnel, hors git) est créé depuis l'exemple
  if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(EXAMPLE_PATH)) fs.copyFileSync(EXAMPLE_PATH, CONFIG_PATH);
  const cfg = readJson(CONFIG_PATH);
  if (!Array.isArray(cfg.buttons)) cfg.buttons = [];
  if (!Array.isArray(cfg.projects)) cfg.projects = [];
  const local = loadLocal();
  if (local.port) cfg.port = local.port;
  if (local.testPort) cfg.testPort = local.testPort;
  if (local.relais !== undefined) cfg.relais = local.relais;
  const over = local.projects || {};
  cfg.projects = cfg.projects
    .map((p) => {
      const o = over[p.name] || {};
      const merged = { ...p };
      if (o.path) merged.path = o.path;
      if (o.run) merged.run = o.run;
      merged.hidden = !!o.hidden;
      return merged;
    })
    .filter((p) => !p.hidden);
  // Projets ajoutés sur ce PC seulement : ils reçoivent les tâches du modèle
  const modele = cfg.modele || {};
  for (const a of local.ajouts || []) {
    if (!a || !a.name || !a.path) continue;
    cfg.projects.push({
      tasks: modele.tasks || [], cowork: modele.cowork || [], tests: [],
      ...a, local: true,
    });
  }
  // {projet} = nom du projet, dans les tâches et idées Cowork
  for (const p of cfg.projects) {
    const fill = (list) => (list || []).map((t) => ({ ...t, text: String(t.text || '').split('{projet}').join(p.name) }));
    p.tasks = fill(p.tasks);
    p.cowork = fill(p.cowork);
  }
  for (const p of cfg.projects) {
    const dir = expandEnv(p.path || '');
    p.found = !!dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  }
  return cfg;
}

module.exports = { ROOT, CONFIG_PATH, LOCAL_PATH, loadConfig, expandEnv, readJson };
