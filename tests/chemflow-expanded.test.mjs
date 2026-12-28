// ChemFlow Expanded Tests
// Extended test coverage for ChemFlow v14+ASURA 2.0
// Zero external dependencies, MIT license, PowerShell 5.1 compatible

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;

describe('ChemFlow Expanded Tests', () => {
  
  let child;
  
  before(async () => {
    child = spawn(process.execPath, ['server.mjs'], {
      cwd: join(__dirname, '..'),
      env: { ...process.env, PORT: String(PORT) },
      stdio: 'ignore',
    });
    // Wait for server to start
    const start = Date.now();
    while (Date.now() - start < 8000) {
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) break;
      } catch { /* not up yet */ }
      await new Promise((res) => setTimeout(res, 150));
    }
  });
  
  after(() => { if (child) child.kill(); });
  
  test('expanded: /api/health reports v2.0.0', async () => {
    const r = await fetch(`${BASE}/api/health`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.status, 'ok');
    assert.equal(j.service, 'chemflow-asura2');
    assert.equal(j.version, '2.0.0');
  });
  
  test('expanded: /api/plant returns default', async () => {
    const j = await (await fetch(`${BASE}/api/plant`)).json();
    assert.ok(j.overview === true || j.status === 'ok', `Plant API: ${JSON.stringify(j)}`);
  });
  
  test('expanded: /api/economics returns TCI report', async () => {
    const j = await (await fetch(`${BASE}/api/economics`)).json();
    assert.ok(j.totalCost > 0 || j.NPV !== undefined, `TCI report: ${JSON.stringify(j)}`);
  });
  
  test('expanded: /api/pareto returns requested steps', async () => {
    const j = await (await fetch(`${BASE}/api/pareto?steps=12&co2Weight=5`)).json();
    assert.equal(j.points.length, 12);
  });
  
  test('expanded: root serves dashboard HTML', async () => {
    const r = await fetch(`${BASE}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text();
    assert.ok(html.includes('ChemFlow Studio'));
  });
  
  test('expanded: unknown route returns 404 JSON', async () => {
    const r = await fetch(`${BASE}/api/nope`);
    assert.equal(r.status, 404);
    const j = await r.json();
    assert.equal(j.error, 'Not found');
  });
  
  test('expanded: /api/optimize returns optimal deltaTmin', async () => {
    const j = await (await fetch(`${BASE}/api/optimize`)).json();
    assert.ok(j.best && j.optimal && j.optimal.deltaTmin > 0, `Optimize API: ${JSON.stringify(j)}`);
    assert.ok(j.multiobjective && j.multiobjective.points && j.multiobjective.points.length > 0);
  });
  
  test('expanded: /api/water returns water data', async () => {
    const j = await (await fetch(`${BASE}/api/water`)).json();
    assert.ok(j.converged !== undefined || j.treatment !== undefined, `Water API: ${JSON.stringify(j)}`);
  });
  
  test('expanded: /api/hen returns pinch data', async () => {
    const j = await (await fetch(`${BASE}/api/hen`)).json();
    assert.ok(j.deltaTMin !== undefined || j.pinchAvailable === true, `HEN API: ${JSON.stringify(j)}`);
  });
  
});

// Export for CommonJS compatibility if needed
export { };
