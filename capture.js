// Capture d'UNE fenêtre précise (jamais tout l'écran), pour le partage en room.
// Un seul PowerShell reste ouvert et répond ligne par ligne : bien plus rapide
// que d'en relancer un à chaque image.

const { spawn } = require('child_process');

const CAPTURE_CS = String.raw`
using System;
using System.Text;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public class TabletDeckCapture {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  static bool dpi = false;
  static void Dpi() { if (!dpi) { try { SetProcessDPIAware(); } catch {} dpi = true; } }

  // Fenêtres visibles : "hwnd\tprocessus\ttitre" par ligne
  public static string Lister() {
    Dpi();
    StringBuilder sb = new StringBuilder();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4);
      if (cloaked != 0) return true;
      StringBuilder t = new StringBuilder(300); GetWindowText(h, t, 300);
      string titre = t.ToString().Replace("\t", " ").Replace("\n", " ");
      if (titre.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      string nom = "";
      try { nom = Process.GetProcessById((int)pid).ProcessName; } catch {}
      sb.Append(h.ToInt64()).Append('\t').Append(nom).Append('\t').Append(titre).Append('\n');
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }

  public static string Capturer(long hv, int maxW, long quality) {
    Dpi();
    IntPtr h = new IntPtr(hv);
    if (!IsWindow(h)) return "ERR|fermee";
    if (IsIconic(h)) return "ERR|reduite";
    RECT r; GetWindowRect(h, out r);
    int w = r.R - r.L, hh = r.B - r.T;
    if (w < 10 || hh < 10) return "ERR|vide";
    using (Bitmap bmp = new Bitmap(w, hh, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        PrintWindow(h, hdc, 2);
        g.ReleaseHdc(hdc);
      }
      int ow = w, oh = hh;
      if (w > maxW) { ow = maxW; oh = (int)((long)hh * maxW / w); }
      using (Bitmap outB = new Bitmap(ow, oh, PixelFormat.Format24bppRgb)) {
        using (Graphics g2 = Graphics.FromImage(outB)) {
          g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          g2.DrawImage(bmp, 0, 0, ow, oh);
        }
        ImageCodecInfo jpeg = null;
        foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
        EncoderParameters ep = new EncoderParameters(1);
        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
        using (MemoryStream ms = new MemoryStream()) {
          outB.Save(ms, jpeg, ep);
          return "OK|" + ow + "|" + oh + "|" + Convert.ToBase64String(ms.ToArray());
        }
      }
    }
  }
}
`;

const WORKER_PS = (psText) => `
$ErrorActionPreference = 'Stop'
$dll = Join-Path $env:TEMP 'tabletdeck-capture-v1.dll'
if (-not (Test-Path $dll)) { Add-Type -TypeDefinition ${psText(CAPTURE_CS)} -ReferencedAssemblies System.Drawing -OutputAssembly $dll }
Add-Type -Path $dll
[Console]::Out.WriteLine('PRET')
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null) { break }
  try {
    if ($l -eq 'LISTE') {
      $txt = [TabletDeckCapture]::Lister()
      [Console]::Out.WriteLine('OK|' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($txt)))
    } else {
      [Console]::Out.WriteLine([TabletDeckCapture]::Capturer([long]$l, 1280, 55))
    }
  } catch {
    [Console]::Out.WriteLine('ERR|' + ($_.Exception.Message -replace '[\\r\\n|]', ' '))
  }
}
`;

function createCapture({ encodePs, psText, prefix }) {
  let child = null;
  let buffer = '';
  let ready = null;
  const waiting = [];

  function stop() {
    if (child) { try { child.kill(); } catch {} }
    child = null;
    ready = null;
    buffer = '';
    while (waiting.length) waiting.shift().reject(new Error('Capture arrêtée'));
  }

  function start() {
    if (ready) return ready;
    if (process.platform !== 'win32') return (ready = Promise.reject(new Error('Le partage de fenêtre ne marche que sous Windows.')));
    ready = new Promise((resolve, reject) => {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(prefix + WORKER_PS(psText))], { windowsHide: true });
      const timer = setTimeout(() => { reject(new Error('PowerShell ne répond pas')); stop(); }, 30000);
      let started = false;
      child.stdout.on('data', (d) => {
        buffer += d.toString('utf8');
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, i).replace(/\r$/, '');
          buffer = buffer.slice(i + 1);
          if (!started) {
            if (line === 'PRET') { started = true; clearTimeout(timer); resolve(); }
            continue;
          }
          const w = waiting.shift();
          if (w) { clearTimeout(w.timer); w.resolve(line); }
        }
      });
      let errText = '';
      child.stderr.on('data', (d) => (errText += d.toString('utf8')));
      child.on('error', (e) => { clearTimeout(timer); reject(e); stop(); });
      child.on('close', () => {
        clearTimeout(timer);
        if (!started) reject(new Error('La capture n’a pas pu démarrer. ' + errText.trim().slice(0, 300)));
        child = null; ready = null;
        while (waiting.length) waiting.shift().reject(new Error('Capture arrêtée'));
      });
    });
    return ready;
  }

  async function ask(line) {
    await start();
    return new Promise((resolve, reject) => {
      const w = { resolve, reject, timer: setTimeout(() => { reject(new Error('Capture trop lente')); stop(); }, 8000) };
      waiting.push(w);
      child.stdin.write(line + '\n');
    });
  }

  async function listWindows() {
    const r = await ask('LISTE');
    if (!r.startsWith('OK|')) throw new Error(r.slice(4) || 'Liste impossible');
    const text = Buffer.from(r.slice(3), 'base64').toString('utf8');
    return text.split('\n').filter(Boolean).map((l) => {
      const [hwnd, proc, ...t] = l.split('\t');
      return { hwnd, proc, title: t.join('\t') };
    });
  }

  async function capture(hwnd) {
    if (!/^\d+$/.test(String(hwnd))) throw new Error('Fenêtre invalide');
    const r = await ask(String(hwnd));
    if (r.startsWith('ERR|')) return { ok: false, reason: r.slice(4) };
    const [, w, h, data] = r.split('|');
    return { ok: true, w: Number(w), h: Number(h), data };
  }

  return { listWindows, capture, stop };
}

// La fenêtre la plus probablement « Claude Code » d'abord
function rankWindows(list) {
  const term = /^(WindowsTerminal|OpenConsole|conhost|powershell|pwsh|cmd|Code|wezterm-gui|alacritty)$/i;
  const score = (w) =>
    (/claude/i.test(w.title) || /^[✳✻✢·*]/.test(w.title) ? 4 : 0) +
    (term.test(w.proc) ? 2 : 0) +
    (/claude/i.test(w.proc) ? 1 : 0);
  return list
    .filter((w) => !/^(TextInputHost|ApplicationFrameHost|SystemSettings|ShellExperienceHost)$/i.test(w.proc) && w.title !== 'Program Manager')
    .map((w) => ({ ...w, likely: score(w) >= 4 || /claude/i.test(w.proc) }))
    .sort((a, b) => score(b) - score(a));
}

module.exports = { createCapture, rankWindows };
