import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compareSemver,
  sha256Buffer,
  validatePakBuffer,
  verifyPak,
  getInstalledVersion,
  getUpdateStatus,
  checkForUpdates,
  applyUpdate,
  rollbackUpdate,
} from '../src/updater.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');

function makeFakePak(tagText) {
  const header = Buffer.from('CFPAK100', 'ascii');
  const ivAndTag = Buffer.alloc(28, 0xaa);
  const body = Buffer.from(tagText, 'utf8');
  return Buffer.concat([header, ivAndTag, body]);
}

test('compareSemver handles standard, v-prefixed, and pre-release versions', () => {
  assert.equal(compareSemver('14.1.0', '14.0.0'), 1);
  assert.equal(compareSemver('14.0.0', '14.1.0'), -1);
  assert.equal(compareSemver('v14.0.1', '14.0.1'), 0);
  assert.equal(compareSemver('15.0.0-beta.1', '14.9.9'), 1);
});

test('validatePakBuffer and verifyPak enforce CFPAK100 header and SHA-256', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chemflow-upd-val-'));
  try {
    const valid = makeFakePak('payload-v1');
    assert.equal(validatePakBuffer(valid), true);
    assert.throws(() => validatePakBuffer(Buffer.from('<html>404 Not Found error page padding bytes</html>')), /header/i);
    assert.throws(() => validatePakBuffer(Buffer.from('CFPAK100short')), /at least/i);

    const pakPath = join(dir, 'test.pak');
    writeFileSync(pakPath, valid);
    const sha = sha256Buffer(valid);
    const res = verifyPak(pakPath, sha);
    assert.equal(res.valid, true);
    assert.equal(res.sha256, sha);
    assert.throws(() => verifyPak(pakPath, '0'.repeat(64)), /SHA-256 mismatch/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkForUpdates, applyUpdate, and rollbackUpdate preserve state and backup cleanly', async () => {
  const appDir = mkdtempSync(join(tmpdir(), 'chemflow-upd-app-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'chemflow-upd-repo-'));
  try {
    const v1Pak = makeFakePak('chemflow-v14.0.0');
    const v1Sha = sha256Buffer(v1Pak);
    writeFileSync(join(appDir, 'chemflow.pak'), v1Pak);
    writeFileSync(join(appDir, 'update-state.json'), JSON.stringify({
      version: '14.0.0',
      channel: 'stable',
      sha256: v1Sha,
      updatedAt: '2026-12-25T00:00:00.000Z',
    }));

    const v2Pak = makeFakePak('chemflow-v14.1.0');
    const v2Sha = sha256Buffer(v2Pak);
    const v2PakPath = join(repoDir, 'chemflow-14.1.0.pak');
    const manifestPath = join(repoDir, 'update-manifest.json');
    writeFileSync(v2PakPath, v2Pak);
    writeFileSync(manifestPath, JSON.stringify({
      version: '14.1.0',
      channel: 'stable',
      releasedAt: '2026-12-26T00:00:00.000Z',
      pakUrl: './chemflow-14.1.0.pak',
      sha256: v2Sha,
      notes: 'Refined updater',
    }));

    const check = await checkForUpdates(manifestPath, appDir);
    assert.equal(check.currentVersion, '14.0.0');
    assert.equal(check.latestVersion, '14.1.0');
    assert.equal(check.updateAvailable, true);

    const applied = await applyUpdate({ manifestSource: manifestPath, appDir });
    assert.equal(applied.updated, true);
    assert.equal(applied.version, '14.1.0');
    assert.equal(applied.previousVersion, '14.0.0');
    assert.equal(readFileSync(join(appDir, 'chemflow.pak')).equals(v2Pak), true);
    assert.equal(readFileSync(join(appDir, 'chemflow.pak.bak')).equals(v1Pak), true);
    assert.equal(existsSync(join(appDir, 'chemflow.pak.staging')), false);

    // Re-running without force reports already_up_to_date
    const second = await applyUpdate({ manifestSource: manifestPath, appDir });
    assert.equal(second.updated, false);
    assert.equal(second.reason, 'already_up_to_date');

    // Force reinstall works
    const forced = await applyUpdate({ manifestSource: manifestPath, force: true, appDir });
    assert.equal(forced.updated, true);

    // Rollback restores both chemflow.pak and update-state.json version
    const rb = rollbackUpdate(appDir);
    assert.equal(rb.rolledBack, true);
    assert.equal(rb.restoredVersion, '14.0.0');
    assert.equal(rb.restoredSha256, v1Sha);
    assert.equal(readFileSync(join(appDir, 'chemflow.pak')).equals(v1Pak), true);
    assert.equal(getInstalledVersion(appDir).version, '14.0.0');
    assert.equal(getUpdateStatus(appDir).hasBackup, true);
  } finally {
    rmSync(appDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('applyUpdate rejects bad SHA-256 or non-CFPAK100 payload without touching installed .pak', async () => {
  const appDir = mkdtempSync(join(tmpdir(), 'chemflow-upd-bad-'));
  try {
    const v1Pak = makeFakePak('good-bundle');
    writeFileSync(join(appDir, 'chemflow.pak'), v1Pak);
    writeFileSync(join(appDir, 'update-state.json'), JSON.stringify({ version: '14.0.0' }));

    const badMagicFile = join(appDir, 'bad-magic.pak');
    writeFileSync(badMagicFile, Buffer.from('NOT_A_PAK_FILE_LONG_ENOUGH_0123456789abcdef'));
    await assert.rejects(() => applyUpdate({ pakFile: badMagicFile, appDir }), /header/i);

    const goodV2File = join(appDir, 'v2.pak');
    writeFileSync(goodV2File, makeFakePak('v2-bundle'));
    await assert.rejects(
      () => applyUpdate({ pakFile: goodV2File, expectedSha256: 'f'.repeat(64), appDir }),
      /SHA-256 mismatch/i,
    );

    assert.equal(readFileSync(join(appDir, 'chemflow.pak')).equals(v1Pak), true);
    assert.equal(existsSync(join(appDir, 'chemflow.pak.staging')), false);
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});

test('updater.mjs CLI --status --json and --check --json work directly', () => {
  const appDir = mkdtempSync(join(tmpdir(), 'chemflow-upd-cli-'));
  try {
    const pak = makeFakePak('cli-bundle');
    const sha = sha256Buffer(pak);
    writeFileSync(join(appDir, 'chemflow.pak'), pak);
    writeFileSync(join(appDir, 'update-state.json'), JSON.stringify({ version: '14.0.0', sha256: sha }));
    writeFileSync(join(appDir, 'update-manifest.json'), JSON.stringify({
      version: '14.2.0',
      pakUrl: './chemflow.pak',
      sha256: sha,
      notes: 'CLI test release',
    }));

    const outStatus = execFileSync(process.execPath, [
      join(ROOT, 'src', 'updater.mjs'), '--status', '--json', '--app-dir', appDir,
    ], { encoding: 'utf8' });
    const parsedStatus = JSON.parse(outStatus);
    assert.equal(parsedStatus.version, '14.0.0');
    assert.equal(parsedStatus.packed, true);

    const outCheck = execFileSync(process.execPath, [
      join(ROOT, 'src', 'updater.mjs'), '--check', '--json', '--app-dir', appDir,
    ], { encoding: 'utf8' });
    const parsedCheck = JSON.parse(outCheck);
    assert.equal(parsedCheck.updateAvailable, true);
    assert.equal(parsedCheck.latestVersion, '14.2.0');
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});
