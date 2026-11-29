// Tablet Deck : compagnon tactile local pour tablette Android
// Backend Node.js/Express. Lancement : node server.js (ou double-clic sur start.bat)

const express = require('express');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const CONFIG_PATH = path.join(ROOT, 'config.json');
const SKETCH_DIR = path.join(ROOT, 'sketches');
const PHOTO_DIR = path.join(ROOT, 'photos');
const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const { loadConfig, expandEnv } = require('./config-loader');

function getProject(cfg, index) {
  const list = Array.isArray(cfg.projects) ? cfg.projects : [];
  return Number.isInteger(index) && list[index] ? list[index] : null;
}

// Dossier d'exécution : cwd du bouton, sinon projet actif, sinon projectDir, sinon dossier perso
function resolveCwd(button, cfg, project) {
  const raw = button.cwd || (project && project.path) || cfg.projectDir || os.homedir();
  const candidate = expandEnv(raw);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    return { cwd: candidate, warning: null };
  }
  return {
    cwd: os.homedir(),
    warning: `Dossier introuvable : ${candidate}. Commande lancée dans ${os.homedir()}`,
  };
}

// ---------------------------------------------------------------------------
// PowerShell
// ---------------------------------------------------------------------------

// Encode une chaîne pour PowerShell sans aucun problème d'échappement
// (guillemets, accents, retours à la ligne...) : on passe par du base64 UTF-8.
function psText(s) {
  const b64 = Buffer.from(String(s), 'utf8').toString('base64');
  return `([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')))`;
}

function encodePs(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

const PS_PREFIX =
  "$ProgressPreference='SilentlyContinue';" +
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;' +
  '$OutputEncoding=[System.Text.Encoding]::UTF8;';

function runPowerShell(script, { cwd = os.homedir(), timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    const exe = IS_WIN ? 'powershell.exe' : 'pwsh';
    let out = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(
        exe,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(PS_PREFIX + script)],
        { cwd, windowsHide: true }
      );
    } catch (err) {
      return resolve({ code: -1, output: `Impossible de lancer PowerShell : ${err.message}`, timedOut });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      if (IS_WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.stderr.on('data', (d) => (out += d.toString('utf8')));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `Impossible de lancer PowerShell (${exe}) : ${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output: out.replace(/\r\n/g, '\n').trimEnd(), timedOut });
    });
  });
}

function setClipboard(text) {
  return runPowerShell(`Set-Clipboard -Value ${psText(text)}`, { timeoutMs: 10000 });
}

// ---------------------------------------------------------------------------
// Touches clavier (WScript.Shell SendKeys)
// ---------------------------------------------------------------------------

const SPECIAL_KEYS = {
  ENTER: '{ENTER}', ENTREE: '{ENTER}', RETURN: '{ENTER}',
  ESC: '{ESC}', ESCAPE: '{ESC}', ECHAP: '{ESC}',
  TAB: '{TAB}', SPACE: ' ', ESPACE: ' ',
  BACKSPACE: '{BACKSPACE}', BKSP: '{BACKSPACE}',
  DEL: '{DELETE}', DELETE: '{DELETE}', SUPPR: '{DELETE}', INSERT: '{INSERT}', INS: '{INSERT}',
  UP: '{UP}', DOWN: '{DOWN}', LEFT: '{LEFT}', RIGHT: '{RIGHT}',
  HAUT: '{UP}', BAS: '{DOWN}', GAUCHE: '{LEFT}', DROITE: '{RIGHT}',
  HOME: '{HOME}', END: '{END}', PGUP: '{PGUP}', PAGEUP: '{PGUP}', PGDN: '{PGDN}', PAGEDOWN: '{PGDN}',
};
const MODIFIERS = { CTRL: '^', CONTROL: '^', CTL: '^', ALT: '%', SHIFT: '+', MAJ: '+' };

// "CTRL+C" -> "^c" ; "1 ENTER" -> "1{ENTER}" ; "SHIFT+TAB" -> "+{TAB}"
function toSendKeys(combo) {
  return String(combo)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((chord) => {
      const parts =
        chord === '+' ? ['+'] : chord.endsWith('++') ? [...chord.slice(0, -2).split('+'), '+'] : chord.split('+');
      const key = parts.pop();
      let mods = '';
      for (const p of parts) {
        const m = MODIFIERS[p.toUpperCase()];
        if (!m) throw new Error(`Modificateur inconnu : "${p}"`);
        mods += m;
      }
      const up = key.toUpperCase();
      let k;
      if (SPECIAL_KEYS[up] !== undefined) k = SPECIAL_KEYS[up];
      else if (/^F([1-9]|1[0-6])$/.test(up)) k = `{${up}}`;
      else if (key.length === 1) k = /[+^%~(){}[\]]/.test(key) ? `{${key}}` : key.toLowerCase();
      else throw new Error(`Touche inconnue : "${key}"`);
      return mods + k;
    })
    .join('');
}

// Met l'appli Claude (Cowork) au premier plan, même réduite. Écarte le terminal de Claude Code.
// Met l'appli Claude (Cowork) au premier plan, même réduite ou cachée dans la barre des tâches.
// Le petit programme C# est compilé une seule fois puis gardé dans le dossier temporaire.
const FENETRES_CS = "using System;\nusing System.Text;\nusing System.Diagnostics;\nusing System.Runtime.InteropServices;\npublic class TabletDeckFenetres {\n  delegate bool EnumProc(IntPtr h, IntPtr l);\n  [DllImport(\"user32.dll\")] static extern bool EnumWindows(EnumProc cb, IntPtr l);\n  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);\n  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);\n  [DllImport(\"user32.dll\")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);\n  [DllImport(\"user32.dll\")] static extern IntPtr GetWindow(IntPtr h, uint cmd);\n  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr h);\n  [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr h);\n  [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int c);\n  [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h);\n  [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();\n  [DllImport(\"user32.dll\")] static extern bool AttachThreadInput(uint a, uint b, bool attach);\n  [DllImport(\"kernel32.dll\")] static extern uint GetCurrentThreadId();\n\n  // Fen\u00eatre principale de l'appli Claude : processus dont le nom contient \"claude\",\n  // fen\u00eatre Electron avec un titre. Les terminaux (Claude Code) sont \u00e9cart\u00e9s.\n  public static IntPtr Trouver(out string vues) {\n    IntPtr best = IntPtr.Zero; int bestScore = -1; StringBuilder log = new StringBuilder();\n    EnumWindows(delegate (IntPtr h, IntPtr l) {\n      if (GetWindow(h, 4) != IntPtr.Zero) return true;\n      uint pid; GetWindowThreadProcessId(h, out pid);\n      string nom;\n      try { nom = Process.GetProcessById((int)pid).ProcessName; } catch { return true; }\n      if (nom.IndexOf(\"claude\", StringComparison.OrdinalIgnoreCase) < 0) return true;\n      StringBuilder t = new StringBuilder(256); GetWindowText(h, t, 256);\n      StringBuilder c = new StringBuilder(256); GetClassName(h, c, 256);\n      string titre = t.ToString(), classe = c.ToString();\n      if (titre.Length == 0 || classe == \"ConsoleWindowClass\" || classe.StartsWith(\"CASCADIA\")) return true;\n      log.Append(nom + \" : \" + titre + \" ; \");\n      int score = (IsWindowVisible(h) ? 2 : 0) + (classe.StartsWith(\"Chrome_WidgetWin\") ? 2 : 0) + (titre.StartsWith(\"Claude\") ? 1 : 0);\n      if (score > bestScore) { bestScore = score; best = h; }\n      return true;\n    }, IntPtr.Zero);\n    vues = log.ToString();\n    return best;\n  }\n\n  public static void Activer(IntPtr h) {\n    if (!IsWindowVisible(h) || IsIconic(h)) ShowWindow(h, 9);\n    uint pidAvant;\n    uint avant = GetWindowThreadProcessId(GetForegroundWindow(), out pidAvant);\n    uint moi = GetCurrentThreadId();\n    if (avant != moi) AttachThreadInput(moi, avant, true);\n    SetForegroundWindow(h);\n    if (avant != moi) AttachThreadInput(moi, avant, false);\n  }\n}\n";
const FOCUS_CLAUDE_APP = `
$dll = Join-Path $env:TEMP 'tabletdeck-fenetres-v2.dll'
if (-not (Test-Path $dll)) { Add-Type -TypeDefinition ${psText(FENETRES_CS)} -OutputAssembly $dll }
Add-Type -Path $dll
$vues = ''
$h = [TabletDeckFenetres]::Trouver([ref]$vues)
if ($h -eq [IntPtr]::Zero) {
  $procs = (Get-Process | Where-Object { $_.ProcessName -match 'claude' } | ForEach-Object { $_.ProcessName } | Sort-Object -Unique) -join ', '
  Write-Output ('APPLI_CLAUDE_FERMEE|' + $procs)
  exit 3
}
[TabletDeckFenetres]::Activer($h)
Start-Sleep -Milliseconds 350
`;
function claudeIntrouvable(output, copied) {
  const procs = (String(output).split('APPLI_CLAUDE_FERMEE|')[1] || '').split('\n')[0].trim();
  log(`ERR [cowork] fenêtre de l'appli Claude introuvable. Processus vus : ${procs || 'aucun'}`);
  return 'Je ne trouve pas la fenêtre de l’appli Claude sur le PC' + (procs ? ` (processus vus : ${procs})` : '') + '.' + (copied ? ' Le texte est copié : colle-le toi-même.' : '');
}
function sendKeys(sendKeysString, focusTitle) {
  let script = '$w = New-Object -ComObject WScript.Shell;';
  if (focusTitle === '@claude-app') script += FOCUS_CLAUDE_APP;
  else if (focusTitle) script += `$null = $w.AppActivate(${psText(focusTitle)}); Start-Sleep -Milliseconds 200;`;
  script += `$w.SendKeys(${psText(sendKeysString)})`;
  return runPowerShell(script, { timeoutMs: 10000 });
}

// Colle un texte dans la fenêtre active (Claude Code), et appuie sur Entrée si demandé
async function pasteText(text, enter) {
  const c = await setClipboard(text);
  if (c.code !== 0) return { ok: false, message: 'Échec de la copie', output: c.output };
  await new Promise((r) => setTimeout(r, 120));
  const v = await sendKeys('^v');
  if (v.code !== 0) return { ok: false, message: 'Copié, mais le collage a échoué', output: v.output };
  if (enter) {
    await new Promise((r) => setTimeout(r, 350)); // laisse le terminal finir le collage
    const e = await sendKeys('{ENTER}');
    if (e.code !== 0) return { ok: false, message: 'Collé, mais Entrée a échoué', output: e.output };
  }
  return { ok: true, message: enter ? 'Envoyé à Claude Code' : 'Collé dans Claude Code' };
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function saveDataUrl(dataUrl, dir, prefix) {
  const m = /^data:image\/(png|jpeg);base64,/.exec(dataUrl || '');
  if (!m) throw new Error('Image manquante ou invalide');
  fs.mkdirSync(dir, { recursive: true });
  const ext = m[1] === 'png' ? 'png' : 'jpg';
  let file = path.join(dir, `${prefix}_${stamp()}.${ext}`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${prefix}_${stamp()}_${i}.${ext}`);
  fs.writeFileSync(file, Buffer.from(dataUrl.slice(m[0].length), 'base64'));
  return file;
}

// Capture de l'écran du PC en JPEG (écran principal, ou tous les écrans)
const SHOT_FILE = path.join(os.tmpdir(), 'tabletdeck-ecran.jpg');
let shotInFlight = null;
function captureScreen(all) {
  if (shotInFlight) return shotInFlight;
  const area = all ? '[System.Windows.Forms.SystemInformation]::VirtualScreen' : '[System.Windows.Forms.Screen]::PrimaryScreen.Bounds';
  const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  try {
    Add-Type -Namespace TabletDeck -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
    $null = [TabletDeck.Dpi]::SetProcessDPIAware()
  } catch { }
  $b = ${area}
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
  $s = [Math]::Min(1.0, 1920.0 / $b.Width)
  $w = [int]($b.Width * $s); $h = [int]($b.Height * $s)
  $out = New-Object System.Drawing.Bitmap -ArgumentList $bmp, $w, $h
  $out.Save(${psText(SHOT_FILE)}, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $g.Dispose(); $bmp.Dispose(); $out.Dispose()
  exit 0
} catch {
  Write-Output ("ERREUR : " + $_.Exception.Message)
  exit 1
}
`;
  shotInFlight = runPowerShell(script, { timeoutMs: 15000 }).finally(() => (shotInFlight = null));
  return shotInFlight;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function runAction(button, cfg, project) {
  switch (button.type) {
    case 'keystroke': {
      const sk = toSendKeys(button.keys || '');
      const r = await sendKeys(sk, button.focus);
      if (r.output && r.output.includes('APPLI_CLAUDE_FERMEE')) return { ok: false, message: claudeIntrouvable(r.output, false) };
      if (r.code !== 0) return { ok: false, message: 'Échec de l’envoi des touches', output: r.output };
      return { ok: true, message: `Touches envoyées : ${button.keys}` };
    }

    case 'clipboard': {
      const text = String(button.text ?? '').split('{projet}').join(project ? project.name : 'le projet ouvert');
      const r = await setClipboard(text);
      if (r.code !== 0) return { ok: false, message: 'Échec de la copie', output: r.output };
      if (button.paste) {
        await new Promise((res) => setTimeout(res, 120));
        const p = await sendKeys('^v', button.focus);
        if (p.output && p.output.includes('APPLI_CLAUDE_FERMEE')) return { ok: false, message: claudeIntrouvable(p.output, true) };
        if (p.code !== 0) return { ok: false, message: 'Copié, mais le collage a échoué', output: p.output };
        if (button.enter) {
          await new Promise((res) => setTimeout(res, 350));
          const e = await sendKeys('{ENTER}');
          if (e.code !== 0) return { ok: false, message: 'Collé, mais Entrée a échoué', output: e.output };
          return { ok: true, message: 'Envoyé' };
        }
        return { ok: true, message: 'Copié et collé !' };
      }
      return { ok: true, message: 'Copié !' };
    }

    case 'command': {
      let command = button.command;
      if (command && command.includes('{run}')) {
        if (!project || !project.run) {
          return { ok: false, message: `Aucune commande de lancement pour ${project ? project.name : 'ce projet'} : ajoute un champ "run" dans config.json` };
        }
        command = command.replace(/\{run\}/g, project.run);
      }
      if (!command) return { ok: false, message: 'Aucune commande définie pour ce bouton' };
      button = { ...button, command };
      const { cwd, warning } = resolveCwd(button, cfg, project);

      if (button.newWindow) {
        const title = String(button.label || 'Tablet Deck').replace(/'/g, "''");
        const inner = `$Host.UI.RawUI.WindowTitle='${title}'; Set-Location -LiteralPath ${psText(cwd)}; ` + button.command;
        const script =
          `Start-Process powershell -WorkingDirectory ${psText(cwd)} ` +
          `-ArgumentList '-NoExit','-ExecutionPolicy','Bypass','-EncodedCommand','${encodePs(inner)}'`;
        const r = await runPowerShell(script, { cwd, timeoutMs: 15000 });
        if (r.code !== 0) return { ok: false, message: 'Impossible d’ouvrir la fenêtre', output: r.output };
        return {
          ok: true,
          message: `Lancé dans une nouvelle fenêtre : ${button.command}`,
          output: [warning, `Dossier : ${cwd}`].filter(Boolean).join('\n'),
        };
      }

      const timeoutMs = Math.max(1, Number(button.timeout) || 60) * 1000;
      const r = await runPowerShell(button.command, { cwd, timeoutMs });
      const output = [warning, r.output || '(aucune sortie)'].filter(Boolean).join('\n');
      if (r.timedOut) return { ok: false, message: `Arrêté après ${timeoutMs / 1000} s (timeout)`, output };
      return {
        ok: r.code === 0,
        message: r.code === 0 ? `Terminé : ${button.command}` : `Code de sortie ${r.code} : ${button.command}`,
        output: output.length > 8000 ? output.slice(0, 8000) + '\n… (sortie tronquée)' : output,
      };
    }

    default:
      return { ok: false, message: `Type d’action inconnu : "${button.type}"` };
  }
}

// ---------------------------------------------------------------------------
// Réseau : trouver l'IP locale à afficher
// ---------------------------------------------------------------------------

function getLanAddresses() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = /virtualbox|vbox|vmware|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|hamachi|npcap|bluetooth|radmin/i.test(name);
      let score = virtual ? 0 : 10;
      if (/wi-?fi|wlan|wireless|sans fil/i.test(name)) score += 5;
      if (/ethernet/i.test(name) && !virtual) score += 3;
      if (a.address.startsWith('192.168.56.')) score -= 8; // réseau privé hôte VirtualBox
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) score += 2;
      list.push({ name, address: a.address, score, virtual });
    }
  }
  return list.sort((x, y) => y.score - x.score);
}

// ---------------------------------------------------------------------------
// Serveur HTTP
// ---------------------------------------------------------------------------

let startupCfg;
try {
  startupCfg = loadConfig();
} catch (err) {
  console.error('\n[ERREUR] La configuration est invalide :\n  ' + err.message);
  console.error('Astuce : vérifie les virgules, les guillemets et les antislashs doublés (\\\\).\n');
  process.exit(1);
}
const PORT = Number(process.env.PORT) || Number(startupCfg.port) || 4545;

const app = express();
app.use(express.json({ limit: '30mb' }));
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.static(path.join(ROOT, 'public')));

app.get('/api/ping', (req, res) => res.json({ ok: true, t: Date.now() }));

app.get('/api/config', (req, res) => {
  try {
    const cfg = loadConfig();
    res.json({
      ok: true,
      buttons: cfg.buttons.map(({ command, text, ...rest }) => ({
        ...rest,
        // on renvoie un aperçu pour l'affichage, l'exécution reste côté serveur
        preview: rest.type === 'command' ? command : rest.type === 'clipboard' ? String(text || '').slice(0, 140) : rest.keys,
      })),
      projects: (cfg.projects || []).map((p) => ({
        name: p.name,
        desc: p.desc || '',
        folder: path.win32.basename(expandEnv(p.path || '')),
        found: p.found,
        run: p.run || null,
        tasks: (p.tasks || []).map((t) => ({ label: t.label, desc: t.desc || '', preview: String(t.text || '').slice(0, 140) })),
        tests: (p.tests || []).map((t) => ({ label: t.label, desc: t.desc || '', run: t.run })),
        cowork: (p.cowork || []).map((t) => ({ label: t.label, desc: t.desc || '', group: t.group || '', preview: String(t.text || '').slice(0, 140) })),
      })),
      projectActions: (cfg.projectActions || []).map(({ command, ...rest }) => ({ ...rest, needsRun: String(command || '').includes('{run}') })),
      testPort: cfg.testPort || 3000,
      hostname: os.hostname(),
      addresses: getLanAddresses().map((a) => a.address),
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: 'config.json invalide : ' + err.message });
  }
});

app.post('/api/action', async (req, res) => {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    return res.status(500).json({ ok: false, message: 'config.json invalide : ' + err.message });
  }
  const { index, label, project: projectIndex, group, mode } = req.body || {};
  const project = getProject(cfg, projectIndex);
  const list =
    group === 'project' ? cfg.projectActions || [] :
    group === 'task' ? ((project && project.tasks) || []).map((t) => ({ ...t, type: 'clipboard', paste: true })) :
    group === 'cowork' ? ((project && project.cowork) || []).map((t) => ({ ...t, type: 'clipboard', paste: true, focus: '@claude-app' })) :
    cfg.buttons;
  const button = list[index];
  if (!button || button.label !== label) {
    return res.status(409).json({ ok: false, message: 'La configuration a changé : recharge la page.' });
  }
  const t0 = Date.now();
  try {
    // en mode Cowork, les touches vont à l'appli Claude, qu'on met au premier plan
    const target = mode === 'cowork' && group === 'main' && !button.focus && button.type !== 'command' ? { ...button, focus: '@claude-app' } : button;
    const result = await runAction({ type: 'command', ...target }, cfg, project);
    const where = project ? ` (${project.name})` : '';
    log(`${result.ok ? 'OK ' : 'ERR'} [${button.type || 'command'}] ${button.label}${where} : ${result.message} (${Date.now() - t0} ms)`);
    res.json(result);
  } catch (err) {
    log(`ERR [${button.type}] ${button.label} : ${err.message}`);
    res.json({ ok: false, message: err.message });
  }
});

// Texte dicté sur la tablette -> collé dans Claude Code
app.post('/api/send', async (req, res) => {
  const text = String((req.body && req.body.text) || '').trim();
  if (!text) return res.status(400).json({ ok: false, message: 'Le texte est vide' });
  const r = await pasteText(text, !!req.body.enter);
  log(`${r.ok ? 'OK ' : 'ERR'} [dictée] ${text.slice(0, 60)}${text.length > 60 ? '…' : ''}`);
  res.json(r);
});

// Photo prise sur la tablette -> enregistrée sur le PC, chemin collé dans Claude Code avec le texte
app.post('/api/photo', async (req, res) => {
  try {
    const file = saveDataUrl(req.body && req.body.image, PHOTO_DIR, 'photo');
    const text = String((req.body && req.body.text) || '').trim();
    const message = text ? `${text} (image : ${file})` : `Regarde cette image : ${file}`;
    const r = await pasteText(message, !!req.body.enter);
    log(`${r.ok ? 'OK ' : 'ERR'} [photo] ${file}`);
    res.json({ ...r, path: file });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

// Touches envoyées depuis la vue de l'écran (1, 2, 3, Entrée, Échap...)
app.post('/api/keys', async (req, res) => {
  try {
    const sk = toSendKeys(String((req.body && req.body.keys) || ''));
    const r = await sendKeys(sk);
    res.json(r.code === 0 ? { ok: true, message: 'Envoyé' } : { ok: false, message: 'Échec de l’envoi', output: r.output });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

// Capture de l'écran du PC
app.get('/api/screen', async (req, res) => {
  if (!IS_WIN) return res.status(501).json({ ok: false, message: 'La capture d’écran ne marche que sous Windows' });
  try { fs.unlinkSync(SHOT_FILE); } catch { /* pas d'ancienne capture */ }
  const r = await captureScreen(req.query.all === '1');
  if (r.code !== 0 || !fs.existsSync(SHOT_FILE)) {
    const detail = (r.output || '').split('\n').filter(Boolean).slice(-3).join(' ') || (r.timedOut ? 'trop long, abandon après 15 s' : 'aucun détail');
    log(`ERR [écran] ${detail}`);
    return res.status(500).json({ ok: false, message: 'Capture impossible : ' + detail });
  }
  res.set('Content-Type', 'image/jpeg');
  res.send(fs.readFileSync(SHOT_FILE));
});

// ---------------------------------------------------------------------------
// Alertes : Claude Code prévient la tablette (hooks Stop et Notification)
// ---------------------------------------------------------------------------
const listeners = new Set();
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  listeners.add(res);
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(keepAlive); listeners.delete(res); });
});

function projectForCwd(cwd) {
  if (!cwd) return null;
  let cfg;
  try { cfg = loadConfig(); } catch { return null; }
  const norm = (p) => path.win32.normalize(expandEnv(p)).toLowerCase().replace(/[\\/]+$/, '');
  const c = norm(cwd);
  return (cfg.projects || []).find((p) => { const pp = norm(p.path || ''); return c === pp || c.startsWith(pp + '\\'); }) || null;
}

// Ce que fait Claude, gardé en mémoire pour la tablette qui se connecte en cours de route
const activity = [];
function broadcast(obj) {
  const data = `data: ${JSON.stringify(obj)}\n\n`;
  for (const l of listeners) l.write(data);
}
function pushActivity(item) {
  item.id = item.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  item.time = Date.now();
  activity.push(item);
  if (activity.length > 150) activity.shift();
  broadcast({ type: 'activity', item });
  return item;
}
const cut = (t, n) => { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n) + '\n[… ' + (t.length - n) + ' caractères de plus]' : t; };
const relPath = (file, cwd) => {
  const f = String(file || '');
  if (cwd && f.toLowerCase().startsWith(String(cwd).toLowerCase())) return f.slice(String(cwd).length).replace(/^[\\/]+/, '');
  return path.win32.basename(f);
};
const toolUse = new Map(); // tool_use_id -> activité "en cours"

app.get('/api/activity', (req, res) => res.json({ ok: true, items: activity }));

app.post('/api/notify', (req, res) => {
  const b = req.body || {};
  const event = b.hook_event_name || 'Stop';
  const project = projectForCwd(b.cwd);
  const where = project ? project.name : b.cwd ? path.win32.basename(b.cwd) : '';
  res.status(204).end(); // rien sur la sortie du crochet : Claude Code ne doit rien recevoir

  if (event === 'PreToolUse' || event === 'PostToolUse') {
    const tool = b.tool_name || '';
    const input = b.tool_input || {};
    const key = b.tool_use_id || (tool + JSON.stringify(input).slice(0, 200));
    if (tool === 'Bash') {
      if (event === 'PreToolUse') {
        toolUse.set(key, pushActivity({ kind: 'cmd', where, title: input.description || 'Commande', command: cut(input.command, 2000), running: true }));
      } else {
        const r = b.tool_response || {};
        const output = cut([r.stdout, r.stderr].filter(Boolean).join('\n'), 20000);
        const prev = toolUse.get(key);
        toolUse.delete(key);
        const failed = !!r.interrupted || /(^|\n)\s*(✗|FAIL|Error:|npm ERR!)/.test(output);
        pushActivity({ kind: 'cmd', where, title: input.description || 'Commande', command: cut(input.command, 2000), output, failed, replaces: prev ? prev.id : null });
      }
    } else if (event === 'PostToolUse' && /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) {
      const file = input.file_path || input.notebook_path || '';
      let diff = [];
      if (tool === 'Edit') diff = [{ old: cut(input.old_string, 6000), new: cut(input.new_string, 6000) }];
      else if (tool === 'MultiEdit') diff = (input.edits || []).slice(0, 20).map((e) => ({ old: cut(e.old_string, 3000), new: cut(e.new_string, 3000) }));
      else if (tool === 'Write') diff = [{ old: '', new: cut(input.content, 8000) }];
      pushActivity({ kind: 'edit', where, title: (tool === 'Write' ? 'Écrit ' : 'Modifie ') + relPath(file, b.cwd), file, diff });
      broadcast({ type: 'file-changed', file, where });
    }
    return;
  }

  let title, kind;
  if (event === 'Notification') {
    const msg = String(b.message || '');
    kind = 'ask';
    if (/permission/i.test(msg)) title = 'Claude demande ta permission';
    else if (/waiting for your input/i.test(msg)) title = 'Claude attend ta réponse';
    else title = msg || 'Claude Code a besoin de toi';
  } else if (event === 'Test') {
    title = 'Test : les alertes marchent'; kind = 'done';
  } else {
    title = 'Claude a fini'; kind = 'done';
  }
  const alert = { type: 'alert', kind, title, where, detail: event === 'Notification' ? String(b.message || '') : '', time: Date.now() };
  broadcast(alert);
  pushActivity({ kind: 'status', where, title, ask: kind === 'ask' });
  log(`--> [alerte] ${title}${where ? ' (' + where + ')' : ''}`);
});

// ---------------------------------------------------------------------------
// Tests lancés depuis la tablette, sortie envoyée ligne par ligne
// ---------------------------------------------------------------------------
const CAPTURE_DIR = path.join(ROOT, 'captures');
app.use('/captures', express.static(CAPTURE_DIR));
let testRun = null;

function stopTest() {
  if (!testRun) return;
  const { child } = testRun;
  if (IS_WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGKILL');
}

app.post('/api/tests/run', (req, res) => {
  if (testRun) return res.status(409).json({ ok: false, message: 'Un test tourne déjà. Arrête-le d’abord.' });
  let cfg;
  try { cfg = loadConfig(); } catch (err) { return res.status(500).json({ ok: false, message: err.message }); }
  const project = getProject(cfg, req.body.project);
  const t = project && (project.tests || [])[req.body.index];
  if (!t) return res.status(404).json({ ok: false, message: 'Test introuvable. Recharge la page.' });
  const { cwd } = resolveCwd({}, cfg, project);
  const runId = Date.now().toString(36);
  let capDir = null, capUrl = null;
  let command = String(t.run);
  if (command.includes('{captures}')) {
    const folder = project.name.replace(/[^a-zA-Z0-9-]+/g, '_') + '_' + stamp();
    capDir = path.join(CAPTURE_DIR, folder);
    capUrl = '/captures/' + encodeURIComponent(folder) + '/';
    fs.mkdirSync(capDir, { recursive: true });
    command = command.split('{captures}').join('"' + capDir + '"');
  }
  const exe = IS_WIN ? 'powershell.exe' : 'pwsh';
  let child;
  try {
    child = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(PS_PREFIX + "$env:FORCE_COLOR='0';" + command)], { cwd, windowsHide: true });
  } catch (err) {
    return res.status(500).json({ ok: false, message: 'Impossible de lancer PowerShell : ' + err.message });
  }
  const started = Date.now();
  testRun = { child, runId };
  broadcast({ type: 'test-start', runId, label: t.label, where: project.name, command: t.run, captures: !!capDir });
  log(`--> [test] ${t.label} (${project.name})`);

  // envoi groupé des lignes toutes les 150 ms
  let pending = '', partial = '';
  const flush = () => { if (pending) { broadcast({ type: 'test-out', runId, text: pending }); pending = ''; } };
  const flusher = setInterval(flush, 150);
  const onData = (d) => {
    partial += d.toString('utf8').replace(/\r\n/g, '\n').replace(/\x1b\[[0-9;]*m/g, '');
    const i = partial.lastIndexOf('\n');
    if (i >= 0) { pending += partial.slice(0, i + 1); partial = partial.slice(i + 1); }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  // captures qui apparaissent pendant le test
  const seen = new Set();
  const scan = () => {
    if (!capDir) return;
    let files = [];
    try { files = fs.readdirSync(capDir).filter((f) => /\.png$/i.test(f)).sort(); } catch { return; }
    for (const f of files) if (!seen.has(f)) { seen.add(f); broadcast({ type: 'test-capture', runId, url: capUrl + encodeURIComponent(f), name: f }); }
  };
  const scanner = capDir ? setInterval(scan, 700) : null;

  const finish = (code, errMsg) => {
    if (!testRun || testRun.runId !== runId) return;
    clearInterval(flusher); if (scanner) clearInterval(scanner);
    if (partial) { pending += partial + '\n'; partial = ''; }
    if (errMsg) pending += errMsg + '\n';
    flush(); scan();
    testRun = null;
    broadcast({ type: 'test-end', runId, code, ms: Date.now() - started });
    log(`${code === 0 ? 'OK ' : 'ERR'} [test] ${t.label} (code ${code})`);
  };
  child.on('error', (err) => finish(-1, 'Impossible de lancer : ' + err.message));
  child.on('close', (code) => finish(code ?? -1));
  res.json({ ok: true, runId });
});

app.post('/api/tests/stop', (req, res) => {
  if (!testRun) return res.json({ ok: true, message: 'Aucun test en cours' });
  stopTest();
  res.json({ ok: true, message: 'Arrêt demandé' });
});

app.post('/api/sketch', async (req, res) => {
  const data = req.body && req.body.image;
  const prefix = 'data:image/png;base64,';
  if (typeof data !== 'string' || !data.startsWith(prefix)) {
    return res.status(400).json({ ok: false, message: 'Image PNG manquante ou invalide' });
  }
  try {
    fs.mkdirSync(SKETCH_DIR, { recursive: true });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    let file = path.join(SKETCH_DIR, `sketch_${stamp}.png`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(SKETCH_DIR, `sketch_${stamp}_${i}.png`);
    fs.writeFileSync(file, Buffer.from(data.slice(prefix.length), 'base64'));

    const clip = await setClipboard(file);
    log(`OK  [sketch] ${file}${clip.code === 0 ? ' (chemin copié)' : ' (copie du chemin échouée)'}`);
    res.json({
      ok: true,
      path: file,
      copied: clip.code === 0,
      message: clip.code === 0 ? 'Sauvegardé, chemin copié !' : 'Sauvegardé, mais la copie du chemin a échoué',
      output: clip.code === 0 ? undefined : clip.output,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: 'Erreur de sauvegarde : ' + err.message });
  }
});

function log(msg) {
  const t = new Date().toLocaleTimeString('fr-FR');
  console.log(`  ${t}  ${msg}`);
}

// Rooms : tableau commun et partage de fenêtre avec d'autres Decks (voir room.js)
const { mountRoom } = require('./room');
mountRoom(app, { broadcast, loadConfig, log, encodePs, psText, prefix: PS_PREFIX });

const server = app.listen(PORT, '0.0.0.0', () => {
  const addrs = getLanAddresses();
  const main = addrs[0];
  const C = { reset: '\x1b[0m', bold: '\x1b[1m', green: '\x1b[32m', cyan: '\x1b[36m', dim: '\x1b[2m', yellow: '\x1b[33m' };
  console.log('');
  console.log(`${C.bold}  ╔══════════════════════════════════════════════════════╗${C.reset}`);
  console.log(`${C.bold}  ║              Tablet Deck : serveur lancé             ║${C.reset}`);
  console.log(`${C.bold}  ╚══════════════════════════════════════════════════════╝${C.reset}`);
  console.log('');
  if (main) {
    console.log(`  Ouvre cette adresse sur ta tablette :`);
    console.log('');
    console.log(`      ${C.bold}${C.green}http://${main.address}:${PORT}${C.reset}   ${C.dim}(${main.name})${C.reset}`);
    console.log('');
    const others = addrs.slice(1);
    if (others.length) {
      console.log(`  ${C.dim}Si ça ne marche pas, essaie :${C.reset}`);
      for (const a of others) console.log(`  ${C.dim}   http://${a.address}:${PORT}   (${a.name})${C.reset}`);
      console.log('');
    }
  const absents = (startupCfg.projects || []).filter((p) => !p.found);
  if (absents.length) {
    console.log(`${C.yellow}  Projets introuvables sur ce PC : ${absents.map((p) => p.name).join(', ')}${C.reset}`);
    console.log(`${C.dim}  Indique leur dossier dans config.local.json (ou relance « Installer sur ce PC.bat »).${C.reset}`);
    console.log('');
  }
  } else {
    console.log(`${C.yellow}  Aucune adresse réseau trouvée : le PC est-il connecté au Wi-Fi / à la box ?${C.reset}`);
  }
  console.log(`  Sur ce PC : ${C.cyan}http://localhost:${PORT}${C.reset}`);
  console.log(`  ${C.dim}Config : ${CONFIG_PATH}${C.reset}`);
  console.log(`  ${C.dim}Croquis : ${SKETCH_DIR}${C.reset}`);
  console.log(`  ${C.dim}Ferme cette fenêtre (ou Ctrl+C) pour arrêter le serveur.${C.reset}`);
  console.log('');
  console.log('  Journal :');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[ERREUR] Le port ${PORT} est déjà utilisé. Le serveur tourne peut-être déjà dans une autre fenêtre.`);
  } else {
    console.error('\n[ERREUR] ' + err.message);
  }
  process.exit(1);
});

module.exports = { toSendKeys };
