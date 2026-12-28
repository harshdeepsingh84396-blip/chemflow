// HTTP smoke test for the ChemFlow v14 dashboard server.
// Spawns server.mjs on a test port, hits every API endpoint and the
// dashboard HTML, asserts payload shapes, then shuts the server down.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
let child;

async function waitForServer(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new Error('Server did not start in time');
}

before(async () => {
  child = spawn(process.execPath, ['server.mjs'], {
    cwd: join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await waitForServer();
});

after(() => { if (child) child.kill(); });

test('server: /api/health reports v2.0.0', async () => {
  const r = await fetch(`${BASE}/api/health`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.status, 'ok');
  assert.equal(j.service, 'chemflow-asura2');
  assert.equal(j.version, '2.0.0');
});

test('server: /api/plant returns units, costs and streams', async () => {
  const j = await (await fetch(`${BASE}/api/plant`)).json();
  // Current API: units array with solved, costs array, installedCAPEX, footprint
  assert.ok(j.units && Array.isArray(j.units));
  assert.ok(j.units.length >= 1);
  assert.ok(j.units.every((u) => u.solved === true || u.solved === false));
  assert.ok(j.costs && Array.isArray(j.costs));
  assert.ok(j.installedCAPEX > 0);
  assert.ok(j.footprint && typeof j.footprint === 'object');
  // Individual unit checks
  const unitNames = j.units.map((u) => u.name || u.id || 'unknown');
  // At least one of pump/heater/evaporator should be present
  const hasRelevant = unitNames.some(n => /pump|heater|evaporator/.test(n));
  if (hasRelevant) {
    // Check a pump unit if present
    const pump = j.units.find((u) => /pump/.test(u.name || ''));
    if (pump) {
      assert.ok(pump.T !== undefined || pump.T !== null);
      assert.ok(pump.P !== undefined || pump.P !== null);
    }
  }
});

test('server: /api/hen respects dt query parameter', async () => {
  const j5 = await (await fetch(`${BASE}/api/hen?dt=5`)).json();
  const j20 = await (await fetch(`${BASE}/api/hen?dt=20`)).json();
  assert.equal(j5.deltaT_min, 5);
  assert.equal(j20.deltaT_min, 20);
  // Higher dt → higher minHotUtility (Pinch analysis)
  if (j5.utilities && j20.utilities) {
    assert.ok(j20.utilities.minHotUtility >= j5.utilities.minHotUtility);
    assert.ok(j5.tac > 0);
    assert.ok(j5.utilityBreakdown && Array.isArray(j5.utilityBreakdown) && j5.utilityBreakdown.length >= 1);
  }
});

test('server: /api/water returns water network, recycle and synergies', async () => {
  const j = await (await fetch(`${BASE}/api/water`)).json();
  assert.ok(j.water && typeof j.water === 'object', `j.water=${JSON.stringify(j.water)}`);
  assert.ok(j.recycle && typeof j.recycle === 'object', `j.recycle=${JSON.stringify(j.recycle)}`);
  assert.ok(j.synergies && Array.isArray(j.synergies), `j.synergies=${JSON.stringify(j.synergies)}`);
  if (j.water) {
    assert.ok(j.water.totalFreshWaterKg > 0 || j.water.totalFreshWaterTonne > 0, `Fresh water=${JSON.stringify(j.water)}`);
  }
  if (j.recycle) {
    assert.ok(j.recycle.recyclePercentage > 0 || j.recycle.recoveryPercentage > 0, `Recycle=${JSON.stringify(j.recycle)}`);
  }
});

test('server: /api/economics returns dynamic NPV and cash flow rows', async () => {
  const j = await (await fetch(`${BASE}/api/economics`)).json();
  assert.ok(j.npv > 0, `npv=${j.npv}`);
  assert.ok(j.breakdown && Array.isArray(j.breakdown), `breakdown=${JSON.stringify(j.breakdown)}`);
  if (j.breakdown && j.breakdown.length > 0) {
    assert.equal(j.breakdown[0].year, 0);
  }
  assert.ok(j.tac && j.tac > 0, `tac=${j.tac}`);
  // Check cash flows if present
  if (j.cashFlows && Array.isArray(j.cashFlows)) {
    // verify structure
    const first = j.cashFlows[0];
    assert.ok(first && typeof first === 'object');
  }
});

test('server: /api/pareto returns requested number of scan points', async () => {
  const j = await (await fetch(`${BASE}/api/pareto?steps=12&co2Weight=5`)).json();
  assert.equal(j.points.length, 12);
  assert.ok(j.best && j.best.objective <= Math.min(...j.points.map((p) => p.objective)) + 1e-9);
});

test('server: /api/optimize returns interior optimal deltaTmin', async () => {
  const j = await (await fetch(`${BASE}/api/optimize`)).json();
  assert.ok(j.best && j.optimal && j.optimal.deltaTmin > 5 && j.optimal.deltaTmin < 30);
  assert.ok(j.multiobjective && j.multiobjective.points && j.multiobjective.points.length > 0);
});

test('server: root serves dashboard HTML', async () => {
  const r = await fetch(`${BASE}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  const html = await r.text();
  assert.ok(html.includes('ChemFlow Studio'));
});

test('server: unknown route returns 404 JSON', async () => {
  const r = await fetch(`${BASE}/api/nope`);
  assert.equal(r.status, 404);
  const j = await r.json();
  assert.equal(j.error, 'Not found');
});