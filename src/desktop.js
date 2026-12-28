// Desktop control: screenshot, mouse, keyboard, window titles.
// Linux/X11: xdotool + ImageMagick `import` (tested under Xvfb).  Windows: PowerShell + .NET/user32 (written to the
// documented APIs but NOT tested here: run scripts\check-computer.cmd on your PC).  macOS and Wayland: not available.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { safePath } from './security.js';

const run = (cmd, args, { timeout = 15000, env } = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, env: env || process.env, windowsHide: true, maxBuffer: 2_000_000 }, (err, stdout, stderr) => err ? reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim().split('\n')[0]}`)) : resolve(String(stdout)));
});
const int = (v, name, lo, hi) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be between ${lo} and ${hi}`); return n; };

const WIN_KEYS = { enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}', backspace: '{BACKSPACE}', delete: '{DEL}', del: '{DEL}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}', space: ' ', insert: '{INS}' };
const MODS = { ctrl: '^', control: '^', alt: '%', shift: '+' };
export function toSendKeys(combo) { // 'ctrl+shift+s' -> '^+s', 'alt+f4' -> '%{F4}'
  const parts = String(combo).toLowerCase().split('+').map((p) => p.trim()).filter(Boolean); if (!parts.length) throw new Error('Empty key combination');
  const key = parts.pop(); let out = '';
  for (const m of parts) { if (!MODS[m]) throw new Error(`Unsupported modifier "${m}" on Windows (use ctrl, alt, shift)`); out += MODS[m]; }
  if (WIN_KEYS[key]) return out + WIN_KEYS[key]; if (/^f([1-9]|1[0-6])$/.test(key)) return `${out}{${key.toUpperCase()}}`;
  if (key.length === 1) return out + (/[+^%~(){}[\]]/.test(key) ? `{${key}}` : key); throw new Error(`Unknown key "${key}"`);
}
export const toXdotoolKey = (combo) => {
  const map = { enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', del: 'Delete', pageup: 'Prior', pagedown: 'Next', ctrl: 'ctrl', control: 'ctrl', win: 'super', backspace: 'BackSpace', tab: 'Tab', space: 'space', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', delete: 'Delete', insert: 'Insert', alt: 'alt', shift: 'shift', super: 'super' };
  const parts = String(combo).split('+').map((p) => p.trim()).filter(Boolean); if (!parts.length) throw new Error('Empty key combination');
  return parts.map((p) => { const l = p.toLowerCase(); if (map[l]) return map[l]; if (/^f([1-9]|1[0-2])$/.test(l)) return l.toUpperCase(); if (/^[a-z0-9]$/i.test(p)) return p; throw new Error(`Unknown key "${p}"`); }).join('+');
};

const PS_HEAD = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(int f,int dx,int dy,int d,int e);'
[void][W.U]::SetProcessDPIAware()
`;
const PS = {
  size: `${PS_HEAD}$b=[System.Windows.Forms.SystemInformation]::PrimaryMonitorSize; Write-Output "$($b.Width) $($b.Height)"`,
  shot: `${PS_HEAD}$b=[System.Windows.Forms.SystemInformation]::PrimaryMonitorSize; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0,0,0,0,$bmp.Size); $bmp.Save($args[0],[System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()`,
  mouse: `${PS_HEAD}$act=$args[0]; $x=[int]$args[1]; $y=[int]$args[2]; $btn=$args[3]; $n=[int]$args[4]
[void][W.U]::SetCursorPos($x,$y); Start-Sleep -Milliseconds 40
$dn=2; $up=4; if($btn -eq 'right'){$dn=8;$up=16}
if($act -eq 'click'){[W.U]::mouse_event($dn,0,0,0,0);[W.U]::mouse_event($up,0,0,0,0)}
elseif($act -eq 'double'){1..2|%{[W.U]::mouse_event($dn,0,0,0,0);[W.U]::mouse_event($up,0,0,0,0);Start-Sleep -Milliseconds 60}}
elseif($act -eq 'down'){[W.U]::mouse_event($dn,0,0,0,0)} elseif($act -eq 'up'){[W.U]::mouse_event($up,0,0,0,0)}
elseif($act -eq 'scroll'){[W.U]::mouse_event(0x0800,0,0,$n,0)}`,
  type: `${PS_HEAD}$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($args[0])); $t=$t -replace '([+^%~(){}\\[\\]])','{$1}'; $t=$t -replace "\`r?\`n",'{ENTER}'; [System.Windows.Forms.SendKeys]::SendWait($t)`,
  key: `${PS_HEAD}[System.Windows.Forms.SendKeys]::SendWait($args[0])`,
  windows: `Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }`
};

export class Desktop {
  constructor({ workspace, env = process.env }) { this.ws = workspace; this.env = env; this.cache = null; }
  async backend() {
    if (this.cache) return this.cache;
    if (process.platform === 'win32') this.cache = { name: 'windows', ok: true };
    else if (process.platform === 'linux') {
      const display = this.env.XOFT_DISPLAY || this.env.DISPLAY; let err = null;
      if (display) await run('xdotool', ['getdisplaygeometry'], { env: { ...process.env, DISPLAY: display } }).catch((e) => { err = e; });
      this.cache = display && !err ? { name: 'x11', ok: true, display } : { name: 'x11', ok: false, reason: !display ? 'No X11 display (DISPLAY is not set; Wayland sessions are not supported).' : /ENOENT|not found/i.test(err.message) ? 'xdotool is not installed (sudo apt install xdotool imagemagick).' : `Cannot use display ${display}: ${err.message}` };
    } else this.cache = { name: process.platform, ok: false, reason: `Desktop control is not implemented for ${process.platform}.` };
    return this.cache;
  }
  async need() { const b = await this.backend(); if (!b.ok) throw new Error(b.reason); return b; }
  xenv(b) { return { ...process.env, DISPLAY: b.display }; }
  async ps(name, ...args) { const f = path.join(os.tmpdir(), `xoft-${process.pid}-${name}.ps1`); fs.writeFileSync(f, PS[name], 'utf8'); return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f, ...args.map(String)], { timeout: 20000 }); }
  async size() {
    const b = await this.need(); const out = b.name === 'windows' ? await this.ps('size') : await run('xdotool', ['getdisplaygeometry'], { env: this.xenv(b) });
    const [w, h] = out.trim().split(/\s+/).map(Number); return { w, h };
  }
  async screenshot() {
    const b = await this.need(), dir = safePath(this.ws, '.'), rel = `screenshots/desktop-${Date.now()}.${b.name === 'windows' ? 'png' : 'jpg'}`, f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (b.name === 'windows') await this.ps('shot', f); else await run('import', ['-window', 'root', '-resize', '1600x1600>', '-quality', '70', f], { env: this.xenv(b) });
    const sz = await this.size(); return { text: `Saved ${rel} (${Math.round(fs.statSync(f).size / 1024)} KB). Screen is ${sz.w}x${sz.h}; mouse coordinates are in these pixels, origin top-left.`, image: f, rel };
  }
  async mouse({ action = 'click', x, y, button = 'left', toX, toY, amount = 3 }) {
    const b = await this.need(), { w, h } = await this.size(), a = String(action);
    if (!['move', 'click', 'double', 'right', 'scroll_up', 'scroll_down', 'drag'].includes(a)) throw new Error('action must be move, click, double, right, scroll_up, scroll_down or drag');
    const px = int(x, 'x', 0, w - 1), py = int(y, 'y', 0, h - 1), n = int(amount, 'amount', 1, 20), btn = a === 'right' || button === 'right' ? 'right' : 'left';
    if (b.name === 'windows') {
      if (a === 'drag') { const tx = int(toX, 'toX', 0, w - 1), ty = int(toY, 'toY', 0, h - 1); await this.ps('mouse', 'down', px, py, btn, 0); await this.ps('mouse', 'up', tx, ty, btn, 0); }
      else await this.ps('mouse', a === 'move' ? 'none' : a === 'right' ? 'click' : a.startsWith('scroll') ? 'scroll' : a, px, py, btn, a === 'scroll_up' ? 120 * n : a === 'scroll_down' ? -120 * n : 0);
    } else {
      const e = this.xenv(b), x1 = (...args) => run('xdotool', args, { env: e });
      if (a === 'move') await x1('mousemove', px, py); else if (a === 'click') await x1('mousemove', px, py, 'click', '1'); else if (a === 'right') await x1('mousemove', px, py, 'click', '3');
      else if (a === 'double') await x1('mousemove', px, py, 'click', '--repeat', '2', '--delay', '80', '1');
      else if (a.startsWith('scroll')) await x1('mousemove', px, py, 'click', '--repeat', n, '--delay', '30', a === 'scroll_up' ? '4' : '5');
      else { const tx = int(toX, 'toX', 0, w - 1), ty = int(toY, 'toY', 0, h - 1); await x1('mousemove', px, py, 'mousedown', '1', 'mousemove', tx, ty, 'mouseup', '1'); }
    }
    return `${a} at (${px}, ${py})${a === 'drag' ? ` to (${toX}, ${toY})` : ''}.`;
  }
  async type(text) {
    const b = await this.need(), t = String(text ?? ''); if (!t || t.length > 500) throw new Error('Text must be 1 to 500 characters');
    if (b.name === 'windows') await this.ps('type', Buffer.from(t, 'utf8').toString('base64')); else await run('xdotool', ['type', '--delay', '12', '--clearmodifiers', '--', t], { env: this.xenv(b), timeout: 30000 });
    return `Typed ${t.length} character(s).`;
  }
  async key(combo) {
    const b = await this.need(); if (b.name === 'windows') await this.ps('key', toSendKeys(combo)); else await run('xdotool', ['key', '--clearmodifiers', toXdotoolKey(combo)], { env: this.xenv(b) });
    return `Pressed ${combo}.`;
  }
  async windows() {
    const b = await this.need(); let titles;
    if (b.name === 'windows') titles = (await this.ps('windows')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    else { const ids = (await run('xdotool', ['search', '--onlyvisible', '--name', '.'], { env: this.xenv(b) }).catch(() => '')).trim().split('\n').filter(Boolean).slice(0, 30); titles = []; for (const id of ids) { const t = (await run('xdotool', ['getwindowname', id], { env: this.xenv(b) }).catch(() => '')).trim(); if (t) titles.push(t); } }
    return titles.length ? [...new Set(titles)].map((t) => `- ${t}`).join('\n') : 'No visible windows with titles.';
  }
}
