// ============================================================
// ChemFlow Studio + ASURA 2.0 — Time-to-Time Self-Updater
// Zero-dependency pure ESM (Node 22 built-ins only).
// Supports:
//   - Remote manifest check (HTTP/HTTPS, file://, or local JSON path)
//   - Local/USB .pak bundle update
//   - CFPAK100 header + SHA-256 integrity verification
//   - Atomic staging with cleanup + automatic backup (.pak.bak) & rollback
//   - Direct CLI usage (--status / --check / --apply / --rollback / --verify)
// ============================================================

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PAK_MAGIC = 'CFPAK100';
const MIN_PAK_BYTES = 37; // 8-byte magic + 12-byte IV + 16-byte GCM tag + >=1 byte payload

/**
 * Resolve the application directory containing chemflow.pak / update-state.json.
 * Handles running from either <appDir>/updater.mjs or <repo>/src/updater.mjs.
 */
export function resolveDefaultAppDir() {
  if (process.env.CHEMFLOW_APP_DIR) return resolve(process.env.CHEMFLOW_APP_DIR);
  if (existsSync(join(__dirname, 'chemflow.pak')) || existsSync(join(__dirname, 'update-state.json'))) {
    return __dirname;
  }
  return resolve(__dirname, '..');
}

/**
 * Compare two semver strings (a > b => 1, a < b => -1, a === b => 0).
 */
export function compareSemver(a = '0.0.0', b = '0.0.0') {
  const parse = (v) => {
    const core = String(v).trim().replace(/^v/i, '').split('-')[0];
    return core.split('.').map((n) => parseInt(n, 10) || 0);
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * Compute SHA-256 hex digest of a Buffer or file path.
 */
export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

/**
 * Validate that a buffer is a well-formed ChemFlow .pak bundle.
 */
export function validatePakBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < MIN_PAK_BYTES) {
    throw new Error(`Invalid ChemFlow package: expected at least ${MIN_PAK_BYTES} bytes`);
  }
  const magic = buf.subarray(0, 8).toString('ascii');
  if (magic !== PAK_MAGIC) {
    throw new Error(`Invalid ChemFlow package header "${magic}" (expected ${PAK_MAGIC})`);
  }
  return true;
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Read current installed version from update-state.json or package.json.
 */
export function getInstalledVersion(appDir = resolveDefaultAppDir()) {
  const state = readJsonSafe(join(appDir, 'update-state.json'));
  if (state && state.version) {
    return {
      version: String(state.version),
      channel: state.channel || 'stable',
      sha256: state.sha256 || null,
      updatedAt: state.updatedAt || null,
      previousVersion: state.previousVersion || null,
      previousSha256: state.previousSha256 || null,
      manifestSource: state.manifestSource || null,
    };
  }
  const pkg = readJsonSafe(join(appDir, 'package.json'));
  if (pkg && pkg.version) {
    return {
      version: String(pkg.version),
      channel: 'stable',
      sha256: null,
      updatedAt: null,
      previousVersion: null,
      previousSha256: null,
      manifestSource: null,
    };
  }
  return {
    version: '14.0.0',
    channel: 'stable',
    sha256: null,
    updatedAt: null,
    previousVersion: null,
    previousSha256: null,
    manifestSource: null,
  };
}

/**
 * Return full update status for diagnostics, CLI, and UI.
 */
export function getUpdateStatus(appDir = resolveDefaultAppDir()) {
  const installed = getInstalledVersion(appDir);
  const pakPath = join(appDir, 'chemflow.pak');
  const backupPath = join(appDir, 'chemflow.pak.bak');
  const defaultManifestPath = join(appDir, 'update-manifest.json');
  const defaultManifest = readJsonSafe(defaultManifestPath);

  return {
    ...installed,
    appDir,
    packed: existsSync(pakPath),
    hasBackup: existsSync(backupPath),
    defaultManifestSource:
      process.env.CHEMFLOW_UPDATE_URL ||
      installed.manifestSource ||
      (existsSync(defaultManifestPath) ? defaultManifestPath : null),
    manifestVersion: defaultManifest?.version || null,
  };
}

/**
 * Resolve and fetch an update manifest from HTTP(S), file:// URL, or local JSON file path.
 */
export async function fetchUpdateManifest(source) {
  if (!source) {
    throw new Error('Update manifest source URL or file path is required');
  }
  let manifest;
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      throw new Error(`Manifest fetch failed: HTTP ${res.status} ${res.statusText}`);
    }
    manifest = await res.json();
  } else {
    const localPath = source.startsWith('file://') ? fileURLToPath(source) : resolve(source);
    if (!existsSync(localPath)) {
      throw new Error(`Manifest file not found: ${localPath}`);
    }
    manifest = JSON.parse(readFileSync(localPath, 'utf8'));
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid update manifest: expected a JSON object');
  }
  if (!manifest.version || typeof manifest.version !== 'string') {
    throw new Error('Invalid update manifest: missing "version" string');
  }
  return manifest;
}

/**
 * Check if a newer version is available.
 */
export async function checkForUpdates(manifestSource, appDir = resolveDefaultAppDir()) {
  const current = getInstalledVersion(appDir);
  const manifest = await fetchUpdateManifest(manifestSource);
  const updateAvailable = compareSemver(manifest.version, current.version) > 0;
  return {
    currentVersion: current.version,
    latestVersion: manifest.version,
    channel: manifest.channel || current.channel || 'stable',
    updateAvailable,
    releasedAt: manifest.releasedAt || null,
    notes: manifest.notes || '',
    pakUrl: manifest.pakUrl || null,
    sha256: manifest.sha256 || null,
    sizeBytes: manifest.sizeBytes || null,
    manifestSource,
  };
}

async function readPakSourceBytes(pakUrl, manifestSource) {
  if (/^https?:\/\//i.test(pakUrl)) {
    const res = await fetch(pakUrl, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (pakUrl.startsWith('file://')) {
    return readFileSync(fileURLToPath(pakUrl));
  }
  if (/^https?:\/\//i.test(manifestSource)) {
    const resolvedUrl = new URL(pakUrl, manifestSource).href;
    const res = await fetch(resolvedUrl, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`);
    return Buffer.from(await res.arrayBuffer());
  }
  const baseDir = dirname(manifestSource.startsWith('file://') ? fileURLToPath(manifestSource) : resolve(manifestSource));
  const localPak = resolve(baseDir, pakUrl);
  if (!existsSync(localPak)) {
    throw new Error(`Package file not found: ${localPak}`);
  }
  return readFileSync(localPak);
}

/**
 * Verify a .pak file's CFPAK100 header and optional SHA-256 checksum.
 */
export function verifyPak(pakPath, expectedSha256 = null) {
  const abs = resolve(pakPath);
  if (!existsSync(abs)) {
    throw new Error(`Package file not found: ${abs}`);
  }
  const buf = readFileSync(abs);
  validatePakBuffer(buf);
  const actualSha = sha256Buffer(buf);
  if (expectedSha256 && actualSha.toLowerCase() !== String(expectedSha256).toLowerCase()) {
    throw new Error(`SHA-256 mismatch! Expected ${expectedSha256}, got ${actualSha}`);
  }
  return {
    valid: true,
    path: abs,
    sizeBytes: buf.length,
    sha256: actualSha,
  };
}

/**
 * Apply an update from a manifest (remote URL or local file) or a direct .pak file,
 * with CFPAK100 header check, SHA-256 verification, atomic staging, and .pak.bak backup.
 */
export async function applyUpdate({
  manifestSource,
  pakFile,
  expectedSha256,
  newVersion,
  force = false,
  appDir = resolveDefaultAppDir(),
} = {}) {
  const targetPak = join(appDir, 'chemflow.pak');
  const backupPak = join(appDir, 'chemflow.pak.bak');
  const stagingPak = join(appDir, 'chemflow.pak.staging');
  const current = getInstalledVersion(appDir);

  let pakBytes;
  let targetVersion = newVersion || null;
  let sha = expectedSha256 || null;
  let channel = current.channel || 'stable';

  if (manifestSource) {
    const manifest = await fetchUpdateManifest(manifestSource);
    if (!force && !pakFile && compareSemver(manifest.version, current.version) <= 0) {
      return {
        updated: false,
        reason: 'already_up_to_date',
        currentVersion: current.version,
        latestVersion: manifest.version,
      };
    }
    targetVersion = targetVersion || manifest.version;
    channel = manifest.channel || channel;
    sha = manifest.sha256 || sha;
    if (!pakFile) {
      if (!manifest.pakUrl) throw new Error('Manifest missing pakUrl');
      pakBytes = await readPakSourceBytes(manifest.pakUrl, manifestSource);
    }
  }

  if (pakFile) {
    const absPak = resolve(pakFile);
    if (!existsSync(absPak)) {
      throw new Error(`Package file not found: ${absPak}`);
    }
    pakBytes = readFileSync(absPak);
  }

  if (!pakBytes) {
    throw new Error('Provide either manifestSource or pakFile');
  }

  validatePakBuffer(pakBytes);
  const actualSha = sha256Buffer(pakBytes);
  if (sha && actualSha.toLowerCase() !== String(sha).toLowerCase()) {
    throw new Error(`SHA-256 mismatch! Expected ${sha}, got ${actualSha}`);
  }

  const nextVersion = targetVersion || current.version;
  const sameVersion = nextVersion === current.version;

  mkdirSync(appDir, { recursive: true });
  try {
    writeFileSync(stagingPak, pakBytes);
    if (existsSync(targetPak) && !(sameVersion && existsSync(backupPak))) {
      copyFileSync(targetPak, backupPak);
    }
    renameSync(stagingPak, targetPak);
  } catch (err) {
    try { rmSync(stagingPak, { force: true }); } catch { /* ignore */ }
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
      throw new Error('Cannot replace chemflow.pak because it is locked by a running ChemFlow process. Close ChemFlow and retry.');
    }
    throw err;
  } finally {
    try { if (existsSync(stagingPak)) rmSync(stagingPak, { force: true }); } catch { /* ignore */ }
  }

  const state = {
    version: nextVersion,
    channel,
    sha256: actualSha,
    updatedAt: new Date().toISOString(),
    previousVersion: sameVersion ? (current.previousVersion || current.version) : current.version,
    previousSha256: sameVersion
      ? (current.previousSha256 || current.sha256 || null)
      : (current.sha256 || (existsSync(backupPak) ? sha256File(backupPak) : null)),
    previousBackup: existsSync(backupPak),
    manifestSource: manifestSource || current.manifestSource || null,
  };
  writeFileSync(join(appDir, 'update-state.json'), JSON.stringify(state, null, 2));

  return { updated: true, ...state };
}

/**
 * Rollback to chemflow.pak.bak and restore previous version metadata in update-state.json.
 */
export function rollbackUpdate(appDir = resolveDefaultAppDir()) {
  const targetPak = join(appDir, 'chemflow.pak');
  const backupPak = join(appDir, 'chemflow.pak.bak');
  if (!existsSync(backupPak)) {
    throw new Error('No backup bundle (chemflow.pak.bak) found to roll back to');
  }
  const backupBuf = readFileSync(backupPak);
  validatePakBuffer(backupBuf);
  try {
    copyFileSync(backupPak, targetPak);
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
      throw new Error('Cannot restore chemflow.pak because it is locked by a running ChemFlow process. Close ChemFlow and retry.');
    }
    throw err;
  }

  const current = getInstalledVersion(appDir);
  const restoredSha = sha256Buffer(backupBuf);
  const restoredVersion = current.previousVersion || current.version;
  const nextState = {
    version: restoredVersion,
    channel: current.channel || 'stable',
    sha256: restoredSha,
    updatedAt: new Date().toISOString(),
    rolledBackFrom: current.version,
    previousVersion: null,
    previousSha256: null,
    previousBackup: true,
    manifestSource: current.manifestSource || null,
  };
  writeFileSync(join(appDir, 'update-state.json'), JSON.stringify(nextState, null, 2));

  return {
    rolledBack: true,
    restoredVersion,
    restoredSha256: restoredSha,
  };
}

function getArgValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return null;
  return args[idx + 1];
}

function printHumanResult(kind, data) {
  if (kind === 'status') {
    console.log(`ChemFlow Studio v${data.version} (${data.channel})`);
    console.log(`App directory : ${data.appDir}`);
    console.log(`Packed bundle : ${data.packed ? 'yes' : 'no'} | Backup available: ${data.hasBackup ? 'yes' : 'no'}`);
    console.log(`Last updated  : ${data.updatedAt || 'initial install'}`);
    if (data.defaultManifestSource) console.log(`Manifest      : ${data.defaultManifestSource}`);
    return;
  }
  if (kind === 'check') {
    console.log(`Installed : v${data.currentVersion}`);
    console.log(`Latest    : v${data.latestVersion}`);
    console.log(`Status    : ${data.updateAvailable ? 'Update available' : 'Up to date'}`);
    if (data.notes) console.log(`Notes     : ${data.notes}`);
    return;
  }
  if (kind === 'apply') {
    if (!data.updated) {
      console.log(`Already up to date (v${data.currentVersion}). Use --force to reinstall.`);
    } else {
      console.log(`Updated ChemFlow to v${data.version} (SHA-256 verified: ${data.sha256.slice(0, 12)}...)`);
    }
    return;
  }
  if (kind === 'rollback') {
    console.log(`Rolled back to v${data.restoredVersion} (SHA-256: ${data.restoredSha256.slice(0, 12)}...)`);
    return;
  }
  if (kind === 'verify') {
    console.log(`Verified ${data.path} (${data.sizeBytes} bytes, SHA-256: ${data.sha256})`);
  }
}

async function runCli(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node updater.mjs [--status | --check | --apply | --rollback | --verify] [options]');
    console.log('Options:');
    console.log('  --manifest <url|path>   Manifest URL or JSON file path');
    console.log('  --pak <file>            Direct local .pak file for offline/USB update');
    console.log('  --sha256 <hex>          Expected SHA-256 checksum');
    console.log('  --version <semver>      Version label when applying a direct --pak file');
    console.log('  --force                 Apply even if version is <= current version');
    console.log('  --app-dir <dir>         Override target application directory');
    console.log('  --json                  Print machine-readable JSON output');
    return;
  }

  const jsonMode = args.includes('--json');
  const appDir = getArgValue(args, '--app-dir') ? resolve(getArgValue(args, '--app-dir')) : resolveDefaultAppDir();
  const status = getUpdateStatus(appDir);
  const manifestSrc = getArgValue(args, '--manifest') || status.defaultManifestSource || join(appDir, 'update-manifest.json');
  const pakFile = getArgValue(args, '--pak');
  const expectedSha256 = getArgValue(args, '--sha256');
  const newVersion = getArgValue(args, '--version');
  const force = args.includes('--force');

  const emit = (kind, data) => {
    if (jsonMode) console.log(JSON.stringify(data, null, 2));
    else printHumanResult(kind, data);
  };

  if (args.includes('--status')) {
    emit('status', status);
    return;
  }
  if (args.includes('--verify')) {
    const target = pakFile || join(appDir, 'chemflow.pak');
    emit('verify', verifyPak(target, expectedSha256));
    return;
  }
  if (args.includes('--rollback')) {
    emit('rollback', rollbackUpdate(appDir));
    return;
  }
  if (args.includes('--check')) {
    emit('check', await checkForUpdates(manifestSrc, appDir));
    return;
  }
  if (args.includes('--apply')) {
    emit('apply', await applyUpdate({
      manifestSource: pakFile ? null : manifestSrc,
      pakFile,
      expectedSha256,
      newVersion,
      force,
      appDir,
    }));
    return;
  }

  emit('status', status);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(__filename);
if (isMain) {
  runCli(process.argv.slice(2)).catch((err) => {
    if (process.argv.includes('--json')) {
      console.error(JSON.stringify({ error: err.message }));
    } else {
      console.error('Update error:', err.message);
    }
    process.exit(1);
  });
}
