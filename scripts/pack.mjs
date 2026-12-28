// ============================================================
// ChemFlow Studio + ASURA 2.0 — Standalone App Packer & Windows Installer
// Zero-dependency pure ESM (Node 22 built-ins + Windows csc.exe + iexpress.exe).
//
// Produces in dist/:
//   1. dist/app/chemflow.ico         — multi-size ChemFlow ASURA 2.0 application icon
//   2. dist/app/chemflow.pak         — zlib + AES-256-GCM encrypted bundle of all code & UI data
//   3. dist/app/chemflow-boot.mjs    — in-memory decrypted ESM & asset loader (zero source files on disk)
//   4. dist/app/node.exe             — bundled Node 22 runtime (no Node install needed on target PC)
//   5. dist/app/ChemFlow.exe         — native Windows GUI launcher with embedded icon (app-window mode, no console)
//   6. dist/app/updater.mjs          — time-to-time updater CLI (--check / --apply / --rollback)
//   7. dist/app/update-manifest.json — version + SHA-256 manifest for update server
//   8. dist/app/install.bat & uninstall.bat — installs to %LOCALAPPDATA%\ChemFlow-ASURA2 + shortcuts with icon
//   9. dist/ChemFlow-ASURA2-Setup.exe — Windows self-extracting installer via iexpress.exe
//  10. dist/chemflow_setup.iss       — Inno Setup script (optional alternative)
// ============================================================

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = join(ROOT, 'dist');
const APP_DIR = join(DIST, 'app');

const INCLUDE_ROOT_FILES = ['server.mjs', 'cli.mjs', 'package.json'];
const INCLUDE_DIRS = ['src', 'public'];
const SKIP_EXTS = new Set(['.bak', '.old', '.fixed', '.new', '.log']);

function collectFiles(dir, base = ROOT, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectFiles(full, base, out);
    } else {
      const ext = entry.slice(entry.lastIndexOf('.')).toLowerCase();
      if (SKIP_EXTS.has(ext)) continue;
      out.push(relative(base, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

// ============================================================
// Pure Node.js Multi-Size PNG-in-ICO Generator (ChemFlow Icon)
// ============================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderChemFlowPng(size) {
  const rgba = Buffer.alloc(size * size * 4, 0);
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.44;

  const setPx = (x, y, red, green, blue, alpha) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    rgba[idx] = red;
    rgba[idx + 1] = green;
    rgba[idx + 2] = blue;
    rgba[idx + 3] = alpha;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      // Rounded square badge background
      const bx = Math.abs(dx) - (r - size * 0.12);
      const by = Math.abs(dy) - (r - size * 0.12);
      const sd = Math.hypot(Math.max(bx, 0), Math.max(by, 0)) + Math.min(Math.max(bx, by), 0) - size * 0.12;
      if (sd <= 0.5) {
        const t = (x + y) / (2 * size);
        const bgR = Math.round(12 + t * 14);
        const bgG = Math.round(32 + t * 48);
        const bgB = Math.round(64 + t * 62);
        const aa = sd > -0.5 ? Math.round((0.5 - sd) * 255) : 255;
        setPx(x, y, bgR, bgG, bgB, aa);

        // Glowing border ring
        if (sd > -size * 0.045) {
          setPx(x, y, 56, 189, 248, aa);
        }

        // Flask / molecular hexagon motif in center
        const nx = dx / size;
        const ny = dy / size;
        const hexDist = Math.max(Math.abs(nx) * 0.866 + Math.abs(ny) * 0.5, Math.abs(ny));
        if (hexDist < 0.25 && hexDist > 0.19) {
          setPx(x, y, 56, 224, 200, 255);
        }
        // Central core node & 3 orbital nodes
        const nodes = [
          [0, 0, 0.075, [255, 255, 255]],
          [0, -0.22, 0.048, [56, 189, 248]],
          [-0.19, 0.11, 0.048, [52, 211, 153]],
          [0.19, 0.11, 0.048, [56, 189, 248]],
        ];
        for (const [ox, oy, nr, col] of nodes) {
          if (Math.hypot(nx - ox, ny - oy) <= nr) {
            setPx(x, y, col[0], col[1], col[2], 255);
          }
        }
      }
    }
  }

  const rawRows = [];
  for (let y = 0; y < size; y++) {
    rawRows.push(Buffer.from([0])); // filter byte 0
    rawRows.push(rgba.subarray(y * size * 4, (y + 1) * size * 4));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = deflateSync(Buffer.concat(rawRows), { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildChemFlowIco() {
  const sizes = [16, 32, 48, 256];
  const images = sizes.map((s) => ({ size: s, png: renderChemFlowPng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(img.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += img.png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

function buildBootLoader(keyHex) {
  return `// ChemFlow ASURA 2.0 Protected Runtime Loader
import { createDecipheriv } from 'node:crypto';
import fs from 'node:fs';
import Module, { register, syncBuiltinESMExports } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const __dir = dirname(fileURLToPath(import.meta.url));
const PAK_PATH = join(__dir, 'chemflow.pak');
const K = Buffer.from('${keyHex}', 'hex');

function loadPak() {
  const raw = fs.readFileSync(PAK_PATH);
  if (raw.subarray(0, 8).toString('ascii') !== 'CFPAK100') {
    throw new Error('Invalid or corrupted ChemFlow package');
  }
  const iv = raw.subarray(8, 20);
  const tag = raw.subarray(20, 36);
  const enc = raw.subarray(36);
  const dec = createDecipheriv('aes-256-gcm', K, iv);
  dec.setAuthTag(tag);
  const plain = inflateSync(Buffer.concat([dec.update(enc), dec.final()]));
  const parsed = JSON.parse(plain.toString('utf8'));
  const map = new Map();
  for (const [k, b64] of Object.entries(parsed.files)) {
    map.set(k, Buffer.from(b64, 'base64'));
  }
  return { version: parsed.version, files: map };
}

const { version, files } = loadPak();
const VIRTUAL_ROOT = __dir;

function toRel(p) {
  const s = typeof p === 'string' ? p : (p instanceof URL ? fileURLToPath(p) : String(p));
  const abs = resolve(s);
  const prefix = resolve(VIRTUAL_ROOT);
  if (abs === prefix) return '';
  if (abs.toLowerCase().startsWith((prefix + '\\\\').toLowerCase()) || abs.toLowerCase().startsWith((prefix + '/').toLowerCase())) {
    return abs.slice(prefix.length + 1).replace(/\\\\/g, '/');
  }
  return null;
}

const origReadFileSync = fs.readFileSync.bind(fs);
const origExistsSync = fs.existsSync.bind(fs);

fs.readFileSync = function (p, opts) {
  const rel = toRel(p);
  if (rel && files.has(rel)) {
    const buf = files.get(rel);
    if (typeof opts === 'string') return buf.toString(opts);
    if (opts && typeof opts === 'object' && opts.encoding) return buf.toString(opts.encoding);
    return Buffer.from(buf);
  }
  return origReadFileSync(p, opts);
};

fs.existsSync = function (p) {
  const rel = toRel(p);
  if (rel && files.has(rel)) return true;
  return origExistsSync(p);
};
syncBuiltinESMExports();

const origResolveFilename = Module._resolveFilename;
const origCjsLoad = Module._load;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (parent && parent.filename && toRel(parent.filename) !== null && (request.startsWith('./') || request.startsWith('../'))) {
    const resolved = resolve(dirname(parent.filename), request);
    const rel = toRel(resolved);
    if (rel && files.has(rel)) return resolved;
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};
Module._load = function (request, parent, isMain) {
  let filename;
  try {
    filename = Module._resolveFilename(request, parent, isMain);
  } catch (e) {
    return origCjsLoad.call(this, request, parent, isMain);
  }
  const rel = toRel(filename);
  if (rel && files.has(rel)) {
    if (Module._cache[filename]) return Module._cache[filename].exports;
    const mod = new Module(filename, parent);
    mod.filename = filename;
    mod.paths = Module._nodeModulePaths(dirname(filename));
    Module._cache[filename] = mod;
    mod._compile(files.get(rel).toString('utf8'), filename);
    mod.loaded = true;
    return mod.exports;
  }
  return origCjsLoad.call(this, request, parent, isMain);
};

const hookSource = [
  'const files = new Map();',
  'let baseUrl = "";',
  'export function initialize(data) {',
  '  baseUrl = data.baseUrl.endsWith("/") ? data.baseUrl : data.baseUrl + "/";',
  '  for (const [k, v] of Object.entries(data.files)) files.set(k, v);',
  '}',
  'export async function resolve(specifier, context, nextResolve) {',
  '  if (specifier.startsWith(baseUrl)) {',
  '    const rel = decodeURIComponent(specifier.slice(baseUrl.length));',
  '    if (files.has(rel)) return { url: specifier, shortCircuit: true };',
  '  }',
  '  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL && context.parentURL.startsWith(baseUrl)) {',
  '    const target = new URL(specifier, context.parentURL);',
  '    if (target.href.startsWith(baseUrl)) {',
  '      const rel = decodeURIComponent(target.href.slice(baseUrl.length));',
  '      if (files.has(rel)) return { url: target.href, shortCircuit: true };',
  '    }',
  '  }',
  '  return nextResolve(specifier, context);',
  '}',
  'export async function load(url, context, nextLoad) {',
  '  if (url.startsWith(baseUrl)) {',
  '    const rel = decodeURIComponent(url.slice(baseUrl.length));',
  '    if (files.has(rel)) {',
  '      if (rel.endsWith(".json")) return { format: "json", shortCircuit: true, source: files.get(rel) };',
  '      return { format: "module", shortCircuit: true, source: files.get(rel) };',
  '    }',
  '  }',
  '  return nextLoad(url, context);',
  '}',
].join('\\n');

const serializedFiles = {};
for (const [k, buf] of files.entries()) {
  if (k.endsWith('.mjs') || k.endsWith('.js') || k.endsWith('.json') || k.endsWith('.mj')) {
    serializedFiles[k] = buf.toString('utf8');
  }
}

register('data:text/javascript;base64,' + Buffer.from(hookSource).toString('base64'), {
  parentURL: import.meta.url,
  data: { files: serializedFiles, baseUrl: pathToFileURL(VIRTUAL_ROOT).href },
});

const entry = process.argv.includes('--cli') ? 'cli.mjs' : 'server.mjs';
if (process.env.CHEMFLOW_CHECK_BOOT === '1') {
  console.log(JSON.stringify({ ok: true, version, packedFiles: files.size, entry }));
  process.exit(0);
}
await import(pathToFileURL(join(VIRTUAL_ROOT, entry)).href);
`;
}

function getOrCreatePakKey() {
  const envKey = process.env.CHEMFLOW_PAK_KEY;
  if (envKey && /^[0-9a-fA-F]{64}$/.test(envKey)) {
    return Buffer.from(envKey, 'hex');
  }
  const keyFile = join(__dirname, '.pak-key');
  if (existsSync(keyFile) && !process.argv.includes('--rotate-key')) {
    const hex = readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const fresh = randomBytes(32);
  writeFileSync(keyFile, fresh.toString('hex') + '\n', 'utf8');
  return fresh;
}

function buildNativeLauncherCs() {
  return `using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

namespace ChemFlowApp {
  static class Program {
    static int FindAvailablePort(int preferred) {
      try {
        var l = new TcpListener(IPAddress.Loopback, preferred);
        l.Start();
        l.Stop();
        return preferred;
      } catch {
        var l2 = new TcpListener(IPAddress.Loopback, 0);
        l2.Start();
        int p = ((IPEndPoint)l2.LocalEndpoint).Port;
        l2.Stop();
        return p;
      }
    }

    static bool WaitForHealth(int port, int timeoutMs) {
      var sw = Stopwatch.StartNew();
      while (sw.ElapsedMilliseconds < timeoutMs) {
        try {
          var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
          req.Timeout = 800;
          using (var resp = (HttpWebResponse)req.GetResponse()) {
            if ((int)resp.StatusCode == 200) return true;
          }
        } catch { }
        Thread.Sleep(200);
      }
      return false;
    }

    static string FindAppShell() {
      string[] candidates = new string[] {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google\\\\Chrome\\\\Application\\\\chrome.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google\\\\Chrome\\\\Application\\\\chrome.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google\\\\Chrome\\\\Application\\\\chrome.exe")
      };
      foreach (var c in candidates) {
        if (File.Exists(c)) return c;
      }
      return null;
    }

    [STAThread]
    static void Main() {
      string appDir = AppDomain.CurrentDomain.BaseDirectory;
      string nodeExe = Path.Combine(appDir, "node.exe");
      if (!File.Exists(nodeExe)) nodeExe = "node";
      string boot = Path.Combine(appDir, "chemflow-boot.mjs");
      if (!File.Exists(boot)) {
        MessageBox.Show("Missing chemflow-boot.mjs in " + appDir, "ChemFlow ASURA 2.0", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return;
      }

      int port = FindAvailablePort(8080);
      var srvPsi = new ProcessStartInfo();
      srvPsi.FileName = nodeExe;
      srvPsi.Arguments = "\\"" + boot + "\\"";
      srvPsi.WorkingDirectory = appDir;
      srvPsi.UseShellExecute = false;
      srvPsi.CreateNoWindow = true;
      srvPsi.EnvironmentVariables["HOST"] = "127.0.0.1";
      srvPsi.EnvironmentVariables["PORT"] = port.ToString();

      Process srv = null;
      try {
        srv = Process.Start(srvPsi);
        if (!WaitForHealth(port, 12000)) {
          MessageBox.Show("ChemFlow engine failed to start on port " + port, "ChemFlow ASURA 2.0", MessageBoxButtons.OK, MessageBoxIcon.Error);
          return;
        }

        string url = "http://127.0.0.1:" + port + "/workbench.html";
        string shell = FindAppShell();
        if (shell != null) {
          string profileDir = Path.Combine(appDir, "app-profile");
          Directory.CreateDirectory(profileDir);
          var uiPsi = new ProcessStartInfo();
          uiPsi.FileName = shell;
          uiPsi.Arguments = "--app=\\"" + url + "\\" --user-data-dir=\\"" + profileDir + "\\" --no-first-run --no-default-browser-check --window-size=1440,900";
          uiPsi.UseShellExecute = false;
          var uiProc = Process.Start(uiPsi);
          if (uiProc != null) uiProc.WaitForExit();
        } else {
          Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
          if (srv != null) srv.WaitForExit();
        }
      } finally {
        try {
          if (srv != null && !srv.HasExited) srv.Kill();
        } catch { }
      }
    }
  }
}
`;
}

function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version || '14.0.0';

  if (existsSync(APP_DIR)) rmSync(APP_DIR, { recursive: true, force: true });
  mkdirSync(APP_DIR, { recursive: true });

  // 1. Generate custom ChemFlow .ico icon
  const icoPath = join(APP_DIR, 'chemflow.ico');
  writeFileSync(icoPath, buildChemFlowIco());

  // 2. Collect & encrypt all runtime code + UI data into chemflow.pak
  const relFiles = [...INCLUDE_ROOT_FILES.filter((f) => existsSync(join(ROOT, f)))];
  for (const dir of INCLUDE_DIRS) {
    const full = join(ROOT, dir);
    if (existsSync(full)) collectFiles(full, ROOT, relFiles);
  }

  const fileMap = {};
  for (const rel of relFiles) {
    fileMap[rel] = readFileSync(join(ROOT, rel)).toString('base64');
  }

  const payload = deflateSync(Buffer.from(JSON.stringify({ version, packedAt: new Date().toISOString(), files: fileMap }), 'utf8'), { level: 9 });
  const key = getOrCreatePakKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  const pakBuffer = Buffer.concat([Buffer.from('CFPAK100', 'ascii'), iv, tag, encrypted]);

  const pakPath = join(APP_DIR, 'chemflow.pak');
  writeFileSync(pakPath, pakBuffer);
  const pakSha = createHash('sha256').update(pakBuffer).digest('hex');

  writeFileSync(join(APP_DIR, 'chemflow-boot.mjs'), buildBootLoader(key.toString('hex')));
  copyFileSync(join(ROOT, 'src', 'updater.mjs'), join(APP_DIR, 'updater.mjs'));
  writeFileSync(join(APP_DIR, 'update-state.json'), JSON.stringify({ version, channel: 'stable', sha256: pakSha, updatedAt: new Date().toISOString(), previousBackup: false }, null, 2));
  writeFileSync(join(APP_DIR, 'update-manifest.json'), JSON.stringify({
    version,
    channel: 'stable',
    releasedAt: new Date().toISOString(),
    pakUrl: './chemflow.pak',
    sha256: pakSha,
    sizeBytes: pakBuffer.length,
    notes: 'ChemFlow Studio + ASURA 2.0 packed standalone release',
  }, null, 2));

  // 3. Bundle Node 22 runtime (node.exe) so target PC doesn't need Node installed
  const bundledNodePath = join(APP_DIR, 'node.exe');
  copyFileSync(process.execPath, bundledNodePath);

  // 4. Compile native Windows GUI launcher ChemFlow.exe with embedded icon
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  const launcherCs = join(DIST, 'ChemFlowLauncher.cs');
  const launcherExe = join(APP_DIR, 'ChemFlow.exe');
  writeFileSync(launcherCs, buildNativeLauncherCs(), 'utf8');
  execFileSync(csc, [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    `/win32icon:${icoPath}`,
    '/r:System.Windows.Forms.dll',
    `/out:${launcherExe}`,
    launcherCs,
  ], { stdio: 'inherit' });

  // 5. Update & install scripts (shortcuts with chemflow.ico)
  writeFileSync(join(APP_DIR, 'ChemFlow-Update.bat'), `@echo off
setlocal
cd /d "%~dp0"
echo ============================================================
echo   ChemFlow Studio + ASURA 2.0 — Updater
echo ============================================================
"%~dp0node.exe" "%~dp0updater.mjs" --status
echo.
"%~dp0node.exe" "%~dp0updater.mjs" --check
echo.
echo [A] Apply update  [R] Rollback to backup  [C] Custom manifest  [Q] Quit
set /p CHOICE="Choose an option (A/R/C/Q): "
if /i "%CHOICE%"=="A" (
  taskkill /f /im ChemFlow.exe >nul 2>&1
  "%~dp0node.exe" "%~dp0updater.mjs" --apply
) else if /i "%CHOICE%"=="R" (
  taskkill /f /im ChemFlow.exe >nul 2>&1
  "%~dp0node.exe" "%~dp0updater.mjs" --rollback
) else if /i "%CHOICE%"=="C" (
  set /p MANIFEST_SRC="Enter manifest URL or path: "
  if not "%MANIFEST_SRC%"=="" (
    taskkill /f /im ChemFlow.exe >nul 2>&1
    "%~dp0node.exe" "%~dp0updater.mjs" --apply --manifest "%MANIFEST_SRC%"
  )
)
echo.
pause
`);

  writeFileSync(join(APP_DIR, 'uninstall.bat'), `@echo off
setlocal
set "TARGET=%LOCALAPPDATA%\\ChemFlow-ASURA2"
taskkill /f /im ChemFlow.exe >nul 2>&1
powershell -NoProfile -Command "Remove-Item ([Environment]::GetFolderPath('Desktop') + '\\ChemFlow ASURA 2.0.lnk') -ErrorAction SilentlyContinue; Remove-Item ([Environment]::GetFolderPath('Desktop') + '\\ChemFlow Update.lnk') -ErrorAction SilentlyContinue; Remove-Item ([Environment]::GetFolderPath('Programs') + '\\ChemFlow ASURA 2.0') -Recurse -Force -ErrorAction SilentlyContinue"
echo Uninstalled shortcuts. Removing "%TARGET%" ...
start "" cmd /c "timeout /t 2 >nul & rmdir /s /q "%TARGET%""
`);

  writeFileSync(join(APP_DIR, 'install.bat'), `@echo off
setlocal
set "TARGET=%LOCALAPPDATA%\\ChemFlow-ASURA2"
echo Installing ChemFlow Studio + ASURA 2.0 to "%TARGET%" ...
taskkill /f /im ChemFlow.exe >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"
copy /Y "%~dp0ChemFlow.exe" "%TARGET%\\" >nul
copy /Y "%~dp0chemflow.ico" "%TARGET%\\" >nul
copy /Y "%~dp0node.exe" "%TARGET%\\" >nul
copy /Y "%~dp0chemflow.pak" "%TARGET%\\" >nul
copy /Y "%~dp0chemflow-boot.mjs" "%TARGET%\\" >nul
copy /Y "%~dp0updater.mjs" "%TARGET%\\" >nul
copy /Y "%~dp0update-state.json" "%TARGET%\\" >nul
copy /Y "%~dp0update-manifest.json" "%TARGET%\\" >nul
copy /Y "%~dp0ChemFlow-Update.bat" "%TARGET%\\" >nul
copy /Y "%~dp0uninstall.bat" "%TARGET%\\" >nul

powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $ico = '%TARGET%\\chemflow.ico'; $sm = Join-Path ([Environment]::GetFolderPath('Programs')) 'ChemFlow ASURA 2.0'; New-Item -ItemType Directory -Force -Path $sm | Out-Null; $s1 = $ws.CreateShortcut(([Environment]::GetFolderPath('Desktop')) + '\\ChemFlow ASURA 2.0.lnk'); $s1.TargetPath = '%TARGET%\\ChemFlow.exe'; $s1.WorkingDirectory = '%TARGET%'; $s1.IconLocation = $ico; $s1.Save(); $s2 = $ws.CreateShortcut($sm + '\\ChemFlow ASURA 2.0.lnk'); $s2.TargetPath = '%TARGET%\\ChemFlow.exe'; $s2.WorkingDirectory = '%TARGET%'; $s2.IconLocation = $ico; $s2.Save(); $u1 = $ws.CreateShortcut(([Environment]::GetFolderPath('Desktop')) + '\\ChemFlow Update.lnk'); $u1.TargetPath = '%TARGET%\\ChemFlow-Update.bat'; $u1.WorkingDirectory = '%TARGET%'; $u1.IconLocation = $ico; $u1.Save(); $un = $ws.CreateShortcut($sm + '\\Uninstall ChemFlow.lnk'); $un.TargetPath = '%TARGET%\\uninstall.bat'; $un.WorkingDirectory = '%TARGET%'; $un.Save()"

echo.
echo Installation complete! Launching ChemFlow ASURA 2.0 ...
start "" "%TARGET%\\ChemFlow.exe"
`);

  // 6. Build native Windows GUI Self-Extracting Installer (.exe) with embedded icon & payload.zip
  const setupExe = join(DIST, 'ChemFlow-ASURA2-Setup.exe');
  const payloadZip = join(DIST, 'ChemFlowPayload.zip');
  if (existsSync(payloadZip)) rmSync(payloadZip, { force: true });
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${APP_DIR}\\*' -DestinationPath '${payloadZip}' -CompressionLevel Optimal -Force`,
  ], { stdio: 'inherit' });

  const installerCs = join(DIST, 'ChemFlowInstaller.cs');
  writeFileSync(installerCs, `using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

namespace ChemFlowInstaller {
  static class Program {
    [STAThread]
    static void Main(string[] args) {
      bool silent = args.Length > 0 && (args[0] == "/S" || args[0] == "/silent");
      string target = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ChemFlow-ASURA2");
      if (!silent) {
        var r = MessageBox.Show(
          "Install ChemFlow Studio + ASURA 2.0 v${version} as a standalone desktop application?\\n\\nInstall location: " + target,
          "ChemFlow Studio + ASURA 2.0 Installer",
          MessageBoxButtons.YesNo,
          MessageBoxIcon.Question
        );
        if (r != DialogResult.Yes) return;
      }

      try {
        foreach (var proc in Process.GetProcessesByName("ChemFlow")) {
          try { proc.Kill(); proc.WaitForExit(2000); } catch { }
        }
        Directory.CreateDirectory(target);
        string tmpZip = Path.Combine(Path.GetTempPath(), "ChemFlowPayload_" + Guid.NewGuid().ToString("N") + ".zip");
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("ChemFlowPayload.zip"))
        using (var fs = File.Create(tmpZip)) {
          s.CopyTo(fs);
        }
        using (var archive = ZipFile.OpenRead(tmpZip)) {
          foreach (var entry in archive.Entries) {
            if (string.IsNullOrEmpty(entry.Name)) continue;
            string dest = Path.Combine(target, entry.FullName);
            Directory.CreateDirectory(Path.GetDirectoryName(dest));
            entry.ExtractToFile(dest, true);
          }
        }
        try { File.Delete(tmpZip); } catch { }

        string psCmd = "$ws = New-Object -ComObject WScript.Shell; " +
          "$ico = '" + target.Replace("'", "''") + "\\\\chemflow.ico'; " +
          "$sm = Join-Path ([Environment]::GetFolderPath('Programs')) 'ChemFlow ASURA 2.0'; " +
          "New-Item -ItemType Directory -Force -Path $sm | Out-Null; " +
          "$s1 = $ws.CreateShortcut(([Environment]::GetFolderPath('Desktop')) + '\\\\ChemFlow ASURA 2.0.lnk'); " +
          "$s1.TargetPath = '" + target.Replace("'", "''") + "\\\\ChemFlow.exe'; $s1.WorkingDirectory = '" + target.Replace("'", "''") + "'; $s1.IconLocation = $ico; $s1.Save(); " +
          "$s2 = $ws.CreateShortcut($sm + '\\\\ChemFlow ASURA 2.0.lnk'); " +
          "$s2.TargetPath = '" + target.Replace("'", "''") + "\\\\ChemFlow.exe'; $s2.WorkingDirectory = '" + target.Replace("'", "''") + "'; $s2.IconLocation = $ico; $s2.Save(); " +
          "$u1 = $ws.CreateShortcut(([Environment]::GetFolderPath('Desktop')) + '\\\\ChemFlow Update.lnk'); " +
          "$u1.TargetPath = '" + target.Replace("'", "''") + "\\\\ChemFlow-Update.bat'; $u1.WorkingDirectory = '" + target.Replace("'", "''") + "'; $u1.IconLocation = $ico; $u1.Save(); " +
          "$un = $ws.CreateShortcut($sm + '\\\\Uninstall ChemFlow.lnk'); " +
          "$un.TargetPath = '" + target.Replace("'", "''") + "\\\\uninstall.bat'; $un.WorkingDirectory = '" + target.Replace("'", "''") + "'; $un.Save()";

        var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -Command \\"" + psCmd.Replace("\\"", "\\\\\\"") + "\\"");
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        var p = Process.Start(psi);
        if (p != null) p.WaitForExit();

        if (!silent) {
          var launch = MessageBox.Show(
            "ChemFlow Studio + ASURA 2.0 has been installed!\\nDesktop & Start Menu shortcuts were created.\\n\\nLaunch ChemFlow ASURA 2.0 now?",
            "Installation Complete",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Information
          );
          if (launch == DialogResult.Yes) {
            Process.Start(new ProcessStartInfo(Path.Combine(target, "ChemFlow.exe")) { WorkingDirectory = target });
          }
        }
      } catch (Exception ex) {
        if (!silent) MessageBox.Show("Installation failed: " + ex.Message, "ChemFlow Installer Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Environment.ExitCode = 1;
      }
    }
  }
}
`, 'utf8');

  if (existsSync(setupExe)) rmSync(setupExe, { force: true });
  execFileSync(csc, [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    `/win32icon:${icoPath}`,
    `/resource:${payloadZip},ChemFlowPayload.zip`,
    '/r:System.Windows.Forms.dll',
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    `/out:${setupExe}`,
    installerCs,
  ], { stdio: 'inherit' });
  const installerBuilt = existsSync(setupExe);

  writeFileSync(join(DIST, 'chemflow_setup.iss'), `; Inno Setup Script for ChemFlow Studio + ASURA 2.0
[Setup]
AppName=ChemFlow Studio + ASURA 2.0
AppVersion=${version}
DefaultDirName={localappdata}\\ChemFlow-ASURA2
DefaultGroupName=ChemFlow ASURA 2.0
SetupIconFile=app\\chemflow.ico
UninstallDisplayIcon={app}\\ChemFlow.exe
OutputBaseFilename=ChemFlow-ASURA2-InnoSetup
Compression=lzma2
SolidCompression=yes

[Files]
Source: "app\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{group}\\ChemFlow ASURA 2.0"; Filename: "{app}\\ChemFlow.exe"; IconFilename: "{app}\\chemflow.ico"
Name: "{group}\\ChemFlow Update"; Filename: "{app}\\ChemFlow-Update.bat"; IconFilename: "{app}\\chemflow.ico"
Name: "{autodesktop}\\ChemFlow ASURA 2.0"; Filename: "{app}\\ChemFlow.exe"; IconFilename: "{app}\\chemflow.ico"
`);

  console.log(JSON.stringify({
    packed: true,
    version,
    fileCount: relFiles.length,
    pakSizeBytes: pakBuffer.length,
    pakSha256: pakSha,
    launcherExeBuilt: existsSync(launcherExe),
    iconBuilt: existsSync(icoPath),
    installerBuilt,
    installerPath: installerBuilt ? setupExe : null,
    installerSizeBytes: installerBuilt ? statSync(setupExe).size : 0,
  }, null, 2));
}

main();
