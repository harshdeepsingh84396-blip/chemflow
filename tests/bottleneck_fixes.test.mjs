// Focused verification of bottleneck fixes & new functionality
// node:test + node:assert/strict, spawns node server.mjs on a free port

import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';

import {
  pcsaftCompressibility,
  naturalGasZ,
  gerg2008Z,
  electrolyteActivity,
  pitzerActivity,
  waterSteamIAPWS,
  ADVANCED_THERMO_MODELS,
  runAdvancedThermo,
} from '../src/thermo/advanced_thermo.mjs';
import {
  parseCompositionFromString,
  parseUrlSearchParams,
} from '../src/plugins/server/routes_thermo_adv.mjs';
import { runFlowsheetTransient } from '../src/dynamics/dynamic_flowsheet.mjs';
import * as dwsimBridge from '../src/interop/dwsim_bridge.mjs';

const ROOT = process.cwd();

// ============================================================================
// Live server helper (one spawn, shared across subtests)
// ============================================================================

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return await r.json();
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health${lastErr ? `: ${lastErr.message}` : ''}`);
}

async function startServer(t) {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderrBuf = '';
  child.stderr.on('data', (chunk) => { stderrBuf += chunk.toString(); });
  t.after(() => { if (!child.killed) child.kill(); });
  await waitForHealth(baseUrl).catch((err) => {
    throw new Error(`${err.message}\nserver stderr:\n${stderrBuf}`);
  });
  return { baseUrl, child };
}

// ============================================================================
// T1-T5: PC-SAFT & natural gas model fidelity
// ============================================================================

test('T1: PC-SAFT Z matches methane at 300K/1atm (~0.9987)', () => {
  const p = pcsaftCompressibility({ T: 300, P: 101325, composition: { methane: 1 } });
  assert.ok(Math.abs(p.Z - 0.9987) < 0.002, `PC-SAFT Z for methane: got ${p.Z}, expected ~0.9987`);
});

test('T2: PC-SAFT kij effect raises Z at 5MPa and populates kijPairs', () => {
  const p0 = pcsaftCompressibility({ T: 300, P: 5e6, composition: { methane: 0.8, ethane: 0.2 } });
  const pk = pcsaftCompressibility({ T: 300, P: 5e6, composition: { methane: 0.8, ethane: 0.2 }, kij: { 'methane|ethane': 0.05 } });
  assert.ok(pk.Z > p0.Z, `kij should increase Z: without=${p0.Z.toFixed(6)}, with=${pk.Z.toFixed(6)}`);
  assert.ok(Array.isArray(pk.kijPairs) && pk.kijPairs.length > 0, 'kijPairs should be populated');
  assert.ok(Math.abs(pk.kijPairs[0].kij - 0.05) < 1e-12, `kijPairs kij should be 0.05, got ${pk.kijPairs[0].kij}`);
});

test('T3: PC-SAFT association term for water is finite and negative (Wertheim 2B)', () => {
  const p = pcsaftCompressibility({ T: 298.15, P: 101325, composition: { water: 1 } });
  assert.ok(typeof p.a_assoc === 'number' && Number.isFinite(p.a_assoc), `water a_assoc should be finite number, got ${p.a_assoc}`);
  assert.ok(p.a_assoc < 0, `water a_assoc should be negative, got ${p.a_assoc}`);
  assert.ok(p.density_kg_m3 > 500, `liquid water density should be > 500 kg/m3, got ${p.density_kg_m3}`);
});

test('T4: Expanded NATGAS DB supports benzene/ethanol/methanol/ammonia', () => {
  for (const c of ['benzene', 'ethanol', 'methanol', 'ammonia']) {
    const r = naturalGasZ({ T_K: 350, P_Pa: 101325, composition: { [c]: 1 } });
    assert.ok(Number.isFinite(r.Z) && r.Z > 0 && r.Z < 1.5, `naturalGasZ for ${c}: Z=${r.Z} should be finite and physical`);
  }
});

test('T5: Expanded PC-SAFT DB supports benzene/ethanol/methanol/acetone', () => {
  for (const c of ['benzene', 'ethanol', 'methanol', 'acetone']) {
    const r = pcsaftCompressibility({ T_K: 300, P_Pa: 101325, composition: { [c]: 1 } });
    assert.ok(Number.isFinite(r.Z) && r.Z > 0 && r.Z < 1, `PC-SAFT for ${c}: Z=${r.Z} should be finite and 0<Z<1`);
    assert.ok(r.density_kg_m3 > 100, `PC-SAFT for ${c}: density=${r.density_kg_m3} should be liquid-like (>100 kg/m3)`);
  }
});

// ============================================================================
// T6-T10: Electrolyte / Pitzer assertions
// ============================================================================

test('T6: Pitzer NaCl 1m gives gammaMean≈0.655, phi≈0.936, aw<1', () => {
  const e = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  const gm = e.gammaMean.Na_Cl;
  assert.ok(Math.abs(gm - 0.6549) < 0.01, `NaCl gammaMean should be ~0.655, got ${gm}`);
  assert.ok(Math.abs(e.osmoticCoefficient - 0.9356) < 0.01, `NaCl phi should be ~0.936, got ${e.osmoticCoefficient}`);
  assert.ok(e.waterActivity < 1 && e.waterActivity > 0.9, `waterActivity should be ~0.967, got ${e.waterActivity}`);
  assert.ok(e.model.includes('Pitzer'), `default model should be Pitzer, got ${e.model}`);
});

test('T7: CaCl2 1m gives gammaMean≈0.50 and phi≈1.047', () => {
  const e = electrolyteActivity({ T_K: 298.15, ions: { Ca: 1, Cl: 2 } });
  const gm = e.gammaMean.Ca_Cl;
  assert.ok(Math.abs(gm - 0.4999) < 0.02, `CaCl2 gammaMean should be ~0.50, got ${gm}`);
  assert.ok(Math.abs(e.osmoticCoefficient - 1.0467) < 0.02, `CaCl2 phi should be ~1.047, got ${e.osmoticCoefficient}`);
});

test('T8: Debye-Hückel mode works and differs from Pitzer', () => {
  const e = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 }, model: 'debye_huckel' });
  assert.ok(e.model.startsWith('Debye-Hückel'), `expected DH model, got ${e.model}`);
  assert.ok(typeof e.A_DH === 'number' && typeof e.B_DH === 'number', 'A_DH and B_DH should be numbers');
  assert.ok(Math.abs(e.gammaMean.Na_Cl - 0.6222) < 0.01, `DH NaCl gammaMean should be ~0.622, got ${e.gammaMean.Na_Cl}`);
});

test('T9: Ion aliases expose symbol and full name (sodium/chloride)', () => {
  const e = electrolyteActivity({ T_K: 298.15, ions: { sodium: 1, chloride: 1 } });
  assert.ok(e.gamma.Na !== undefined, 'gamma.Na should exist');
  assert.ok(e.gamma.sodium !== undefined, 'gamma.sodium should exist');
  assert.ok(e.gamma.Cl !== undefined, 'gamma.Cl should exist');
  assert.ok(e.gamma.chloride !== undefined, 'gamma.chloride should exist');
  assert.ok(e.gammaMean.Na_Cl !== undefined, 'gammaMean.Na_Cl should exist');
});

test('T10: A_DH is temperature-dependent and unknown ion throws', () => {
  const cold = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  const hot = electrolyteActivity({ T_K: 373.15, ions: { Na: 1, Cl: 1 } });
  assert.ok(hot.A_DH > cold.A_DH, `A_DH should rise with T: 298K=${cold.A_DH}, 373K=${hot.A_DH}`);
  assert.throws(() => electrolyteActivity({ T_K: 298.15, ions: { unknownIon: 1 } }), /unknown ion/i);
});

test('T10b: pitzerActivity explicit export matches electrolyteActivity default', () => {
  const a = pitzerActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  const b = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  assert.deepEqual(a.gammaMean, b.gammaMean);
  assert.equal(a.osmoticCoefficient, b.osmoticCoefficient);
});

// ============================================================================
// T11-T12: GERG-2008-style surrogate assertions
// ============================================================================

test('T11: gerg2008Z returns finite Z with isSurrogate=true', () => {
  const p = gerg2008Z({ T: 300, P: 5e6, composition: { methane: 0.9, ethane: 0.05, propane: 0.03, nitrogen: 0.02 } });
  assert.ok(Number.isFinite(p.Z) && p.Z > 0 && p.Z < 1, `gerg2008Z Z should be 0<Z<1, got ${p.Z}`);
  assert.equal(p.isSurrogate, true);
  assert.ok(Array.isArray(p.assumptions) && p.assumptions.length > 0, 'assumptions should be present');
});

test('T12: GERG fallback for hydrogen mixture', () => {
  const p = gerg2008Z({ T: 300, P: 1e5, composition: { hydrogen: 0.8, methane: 0.2 } });
  assert.ok(Number.isFinite(p.Z) && p.Z > 0, `gerg2008Z with H2 fallback Z should be > 0, got ${p.Z}`);
  assert.equal(p.isSurrogate, true);
  assert.ok(Array.isArray(p.warnings) && p.warnings.length > 0, 'fallback should include warnings');
});

// ============================================================================
// T13-T14: IAPWS assertions
// ============================================================================

test('T13: IAPWS exposes temperature_K, pressure_Pa, density_kg_m3 aliases', () => {
  const i = waterSteamIAPWS({ T_K: 373.15, P_Pa: 101325 });
  assert.equal(i.temperature_K, 373.15);
  assert.equal(i.pressure_Pa, 101325);
  assert.ok(typeof i.density_kg_m3 === 'number' && i.density_kg_m3 > 0, 'density_kg_m3 should be positive number');
  assert.ok(i.density_kg_m3 < 1000, `373.15K/1atm water density should be < 1000 (vapor), got ${i.density_kg_m3}`);
  assert.ok(Math.abs(i.density_kg_m3 - 0.5976) < 0.05, `IAPWS vapor density should be ~0.5976, got ${i.density_kg_m3}`);
});

test('T14: IAPWS liquid density at 300K/1atm ~991.66 kg/m3', () => {
  const i = waterSteamIAPWS({ T_K: 300, P_Pa: 101325 });
  assert.ok(Math.abs(i.density_kg_m3 - 991.66) < 0.1, `300K water density should be ~991.66, got ${i.density_kg_m3}`);
  assert.equal(i.region, 1);
});

// ============================================================================
// T15-T16: ADVANCED_THERMO_MODELS registry & overview
// ============================================================================

test('T15: Every ADVANCED_THERMO_MODELS entry has non-empty assumptions and unique ids', () => {
  const ids = new Set();
  for (const entry of ADVANCED_THERMO_MODELS) {
    assert.ok(entry.id, 'entry.id required');
    assert.ok(!ids.has(entry.id), `duplicate model id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(Array.isArray(entry.assumptions) && entry.assumptions.length > 0,
      `ADVANCED_THERMO_MODELS[${entry.id}] should have non-empty assumptions`);
  }
  for (const id of ['pcsaft', 'naturalgas', 'gerg_2008', 'pitzer', 'electrolyte', 'sle', 'hydrate', 'iapws']) {
    assert.ok(ids.has(id), `ADVANCED_THERMO_MODELS should include "${id}"`);
  }
});

test('T16: runAdvancedThermo overview has all 8 model samples', () => {
  const ov = runAdvancedThermo('overview');
  for (const id of ['pcsaft', 'naturalgas', 'gerg_2008', 'electrolyte', 'pitzer', 'sle', 'hydrate', 'iapws']) {
    assert.ok(ov.samples[id] !== undefined, `overview.samples[${id}] should exist`);
  }
  assert.throws(() => runAdvancedThermo('does_not_exist'), /unknown model/i);
  assert.equal(runAdvancedThermo('gerg', { T: 300, P: 1e5, composition: { methane: 1 } }).isSurrogate, true);
});

// ============================================================================
// T17-T19: routes_thermo_adv parsing helpers
// ============================================================================

test('T17: parseUrlSearchParams returns overview by default and parses query aliases', () => {
  const def = parseUrlSearchParams(new URL('http://x/api/thermo/advanced'));
  assert.equal(def.model, 'overview');
  const parsed = parseUrlSearchParams(new URL('http://x/api/thermo/advanced?model=pcsaft&T_K=300&P_Pa=101325&composition=methane:0.9,ethane:0.1&kij=methane|ethane:0.05'));
  assert.equal(parsed.model, 'pcsaft');
  assert.equal(parsed.payload.T, 300);
  assert.equal(parsed.payload.P, 101325);
  assert.equal(parsed.payload.composition.methane, 0.9);
  assert.equal(parsed.payload.kij['methane|ethane'], 0.05);
});

test('T18: parseCompositionFromString works with comma and JSON formats', () => {
  const a = parseCompositionFromString('methane:0.9,ethane:0.1');
  assert.deepEqual(a, { methane: 0.9, ethane: 0.1 });
  const b = parseCompositionFromString('{"methane":0.9,"ethane":0.1}');
  assert.deepEqual(b, { methane: 0.9, ethane: 0.1 });
  assert.equal(parseCompositionFromString(undefined), undefined);
});

test('T19: parseCompositionFromString rejects malformed entries', () => {
  assert.throws(() => parseCompositionFromString('methane'), /name:value/);
  assert.throws(() => parseCompositionFromString('methane:abc'), /finite number/);
  assert.equal(parseCompositionFromString('   '), undefined);
  assert.deepEqual(parseCompositionFromString('{}'), {});
  assert.throws(() => parseCompositionFromString('{"a": '), /invalid/i);
});

// ============================================================================
// T20-T23: Dynamics recycle coupling
// ============================================================================

const recycleUnits = () => [
  { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
  { id: 'M-1', type: 'mixer', properties: { flowRate: 10, temp: 40, pressure: 2 } },
  { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 95, pressure: 2 } },
  { id: 'R-1', type: 'cstr', properties: { flowRate: 10, temp: 125, pressure: 4 } },
];
const recycleConns = [
  { id: 'S-1', from: 'F-1', to: 'M-1' },
  { id: 'S-2', from: 'M-1', to: 'HX-1' },
  { id: 'S-3', from: 'HX-1', to: 'R-1' },
  { id: 'S-4', from: 'R-1', to: 'M-1' },
];

test('T20: recycle case has sccCount=1, coupled=true, converged=true, finalResidual<1e-8', () => {
  const a = runFlowsheetTransient(recycleUnits(), recycleConns, { dt: 1, tFinal: 20 });
  assert.equal(a.recycles.sccCount, 1);
  assert.equal(a.recycles.coupled, true);
  assert.equal(a.recycles.converged, true);
  assert.ok(a.recycles.finalResidual < 1e-8, `finalResidual should be < 1e-8, got ${a.recycles.finalResidual}`);
  assert.equal(a.recycles.iterationsPerStep.length, a.steps);
  assert.equal(a.times.length, a.steps + 1);
  assert.deepEqual(a.recycles.sccs[0], ['HX-1', 'M-1', 'R-1']);
  assert.ok(a.recycles.tearEdges.length >= 1, 'tearEdges should be populated');
});

test('T21: forward/reversed recycle unit order gives deep-equal results', () => {
  const unitsRev = recycleUnits().reverse().map((u) => ({ ...u, properties: { ...u.properties } }));
  const a = runFlowsheetTransient(recycleUnits(), recycleConns, { dt: 1, tFinal: 20 });
  const b = runFlowsheetTransient(unitsRev, recycleConns, { dt: 1, tFinal: 20 });
  assert.deepEqual(a.units['F-1'].T_C, b.units['F-1'].T_C, 'T_C should be order-independent');
  assert.deepEqual(a.units['R-1'].conversion, b.units['R-1'].conversion, 'conversion should be order-independent');
  assert.deepEqual(a.units['R-1'].flowRate, b.units['R-1'].flowRate, 'flowRate should be order-independent');
  assert.deepEqual(a.times, b.times);
});

test('T22: recycleCoupling:false gives lagged path (coupled:false, no iterations)', () => {
  const a = runFlowsheetTransient(recycleUnits(), recycleConns, { dt: 1, tFinal: 20, recycleCoupling: false });
  assert.equal(a.recycles.coupled, false);
  assert.equal(a.recycles.iterationsPerStep.length, 0);
});

test('T23: acyclic flowsheet has coupled:false, sccCount=0', () => {
  const units = recycleUnits().slice(0, 3);
  const conns = recycleConns.slice(0, 2);
  const a = runFlowsheetTransient(units, conns, { dt: 1, tFinal: 5 });
  assert.equal(a.recycles.coupled, false);
  assert.equal(a.recycles.sccCount, 0);
  assert.deepEqual(a.recycles.sccs, []);
});

test('T24: disturbances are deterministic & idempotent', () => {
  const mkUnits = () => [
    { id: 'F-101', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'HX-101', type: 'hx', properties: { flowRate: 10, temp: 85, pressure: 2 } },
    { id: 'R-101', type: 'cstr', properties: { flowRate: 10, temp: 110, pressure: 4 } },
    { id: 'P-101', type: 'product', properties: { flowRate: 10, temp: 110, pressure: 2 } },
  ];
  const conns = [
    { id: 'S-1', from: 'F-101', to: 'HX-101' },
    { id: 'S-2', from: 'HX-101', to: 'R-101' },
    { id: 'S-3', from: 'R-101', to: 'P-101' },
  ];
  const base = runFlowsheetTransient(mkUnits(), conns, { dt: 1, tFinal: 30 });
  const opts = {
    dt: 1, tFinal: 30,
    disturbances: [
      { unitId: 'HX-101', atTime_s: 10, deltaTemp_C: 45 },
      { unitId: 'F-101', atTime_s: 15, flowRate: 18 },
    ],
  };
  const dist = runFlowsheetTransient(mkUnits(), conns, opts);
  const dist2 = runFlowsheetTransient(mkUnits(), conns, opts);
  for (let i = 0; i < 10; i++) {
    assert.equal(dist.units['HX-101'].T_C[i], base.units['HX-101'].T_C[i]);
    assert.equal(dist.units['R-101'].T_C[i], base.units['R-101'].T_C[i]);
  }
  assert.ok(dist.units['HX-101'].T_C.at(-1) > base.units['HX-101'].T_C.at(-1) + 20, 'HX temp should rise');
  assert.ok(dist.units['R-101'].T_C.at(-1) > base.units['R-101'].T_C.at(-1) + 5, 'R temp should rise');
  assert.deepEqual(dist.units['R-101'].T_C, dist2.units['R-101'].T_C, 'repeated run should be deterministic');
});

// ============================================================================
// T25-T27: DWSIM bridge (in-process)
// ============================================================================

const sampleFlowsheet = () => ({
  name: 'Demo Plant',
  thermoModel: 'NRTL-RK',
  compounds: ['methane', 'ethane'],
  streams: [{ id: 'S-1', name: 'Feed', temperature_K: 320, pressure_Pa: 2e5, massFlow_kg_s: 1.5, composition: { methane: 0.9, ethane: 0.1 } }],
  units: [
    { id: 'HX-1', type: 'heat_exchanger', properties: { temp: 85, pressure: 2 } },
    { id: 'V-1', type: 'flash', properties: { temp: 40, pressure: 1 } },
  ],
  connections: [{ id: 'c1', from: 'S-1', to: 'HX-1' }, { id: 'c2', from: 'HX-1', to: 'V-1' }],
});

test('T25: DWSIM bridge verifyDwsimRoundTrip reports ok=true', () => {
  const rt = dwsimBridge.verifyDwsimRoundTrip(sampleFlowsheet());
  assert.equal(rt.ok, true, `round-trip differences: ${JSON.stringify(rt.differences)}`);
  assert.deepEqual(rt.checks, { thermoOK: true, compoundsOK: true, unitsOK: true, streamsOK: true, zipOK: true });
  assert.ok(rt.xml.includes('DWSIM_Simulation_Data'));
});

test('T26: DWSIM bridge .dwxmz ZIP round-trips into editor flowsheet', async () => {
  const z = dwsimBridge.flowsheetToDwsim(sampleFlowsheet(), { format: 'dwxmz' });
  assert.ok(z.bytes > 0 && Buffer.isBuffer(z.buffer), 'dwxmz should return a buffer');
  assert.equal(z.contentType, 'application/octet-stream');
  const imp = await dwsimBridge.importDwsimToFlowsheet(z.buffer, '.dwxmz');
  assert.equal(imp.flowsheet.thermoModel, 'NRTL-RK');
  assert.ok(imp.flowsheet.units.some((u) => u.id === 'HX-1' && u.type === 'heat_exchanger'), 'HX-1 unit should round-trip');
  assert.ok(imp.flowsheet.connections.length >= 1, 'connections should round-trip');
});

test('T27: DWSIM/CAPE-OPEN thermo model mapping helpers', () => {
  assert.equal(dwsimBridge.mapThermoModelToDwsim('PR'), 'Peng-Robinson (PR)');
  assert.equal(dwsimBridge.mapThermoModelToDwsim('NRTL-RK'), 'NRTL');
  assert.equal(dwsimBridge.mapDwsimThermoToChemflow('Peng-Robinson (PR)'), 'PR');
  assert.equal(dwsimBridge.mapDwsimThermoToChemflow('NRTL'), 'NRTL-RK');
  assert.equal(dwsimBridge.CAPE_OPEN_TO_DWSIM_MODEL['NRTL-RK'], 'NRTL');
  assert.throws(() => dwsimBridge.flowsheetToDwsim(sampleFlowsheet(), { format: 'bogus' }), /Unsupported DWSIM export format/);
  const caps = dwsimBridge.getDwsimCapabilities();
  assert.deepEqual(caps.exportFormats, ['xml', 'dwxmz']);
  assert.ok(caps.capeOpenBridge.modelsMapped.includes('NRTL-RK'));
});

// ============================================================================
// T28-T38: HTTP integration against a single live server
// ============================================================================

test('HTTP Integration: new endpoints & 400 error mapping', async (t) => {
  const { baseUrl } = await startServer(t);

  // GET /api/thermo/advanced?model=overview
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced?model=overview`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Array.isArray(d.models) && d.models.length === 8);
    assert.ok(d.samples && d.samples.pcsaft && d.samples.gerg_2008 && d.samples.pitzer);
  }

  // GET electrolyte with ions string
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced?model=electrolyte&ions=Na:1,Cl:1&T=298.15`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Math.abs(d.gammaMean.Na_Cl - 0.6549) < 0.01, `gammaMean should be ~0.655, got ${d.gammaMean.Na_Cl}`);
  }

  // GET pcsaft with kij string
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced?model=pcsaft&T=300&P=101325&composition=methane:0.9,ethane:0.1&kij=methane|ethane:0.05`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(d.kijPairs.some((p) => p.kij === 0.05), 'kijPairs should contain kij=0.05');
  }

  // GET invalid component -> 400
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced?model=pcsaft&T=300&P=101325&composition=bogus:1`);
    assert.equal(r.status, 400, `invalid component should be 400, got ${r.status}`);
  }

  // GET unknown model -> 400
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced?model=nope`);
    assert.equal(r.status, 400, `unknown model should be 400, got ${r.status}`);
  }

  // POST /api/thermo/advanced forwards full payload
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'pcsaft', T_K: 300, P_Pa: 101325,
        composition: { methane: 0.9, ethane: 0.1 },
        kij: { 'methane|ethane': 0.05 },
      }),
    });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Number.isFinite(d.Z) && d.Z > 0.9 && d.Z < 1.0, `POST pcsaft Z=${d.Z}`);
    assert.ok(d.kijPairs.length > 0);
  }

  // POST invalid body -> 400
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'pcsaft', T_K: 300, P_Pa: 101325, composition: { bogus: 1 } }),
    });
    assert.equal(r.status, 400, `invalid POST composition should be 400, got ${r.status}`);
  }

  // GET /api/thermo/advanced/models
  {
    const r = await fetch(`${baseUrl}/api/thermo/advanced/models`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.count, 8);
  }

  // GET /api/dynamics/pressure-flow valid
  {
    const r = await fetch(`${baseUrl}/api/dynamics/pressure-flow?tFinal=20&dt=1`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(Array.isArray(d.times) && d.times.length > 1, 'pressure-flow should return time series');
  }

  // GET /api/dynamics/pressure-flow?dt=0 -> 400
  {
    const r = await fetch(`${baseUrl}/api/dynamics/pressure-flow?dt=0`);
    assert.equal(r.status, 400, `dt=0 should be 400, got ${r.status}`);
  }

  // POST /api/dynamics/pressure-flow
  {
    const r = await fetch(`${baseUrl}/api/dynamics/pressure-flow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tFinal: 10, dt: 1 }),
    });
    assert.equal(r.status, 200);
  }

  // GET /api/dwsim/capabilities & /api/dwsim/models
  {
    const r = await fetch(`${baseUrl}/api/dwsim/capabilities`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.deepEqual(d.exportFormats, ['xml', 'dwxmz']);
    const r2 = await fetch(`${baseUrl}/api/dwsim/models`);
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.thermoModels.PR, 'Peng-Robinson (PR)');
  }

  // POST /api/export/dwsim?format=xml
  let exportedXml = '';
  {
    const r = await fetch(`${baseUrl}/api/export/dwsim?format=xml`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sampleFlowsheet()),
    });
    assert.equal(r.status, 200);
    assert.ok(r.headers.get('content-type').includes('application/xml'));
    exportedXml = await r.text();
    assert.ok(exportedXml.includes('DWSIM_Simulation_Data'));
  }

  // POST /api/export/dwsim?format=dwxmz
  let exportedZip;
  {
    const r = await fetch(`${baseUrl}/api/export/dwsim?format=dwxmz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sampleFlowsheet()),
    });
    assert.equal(r.status, 200);
    exportedZip = Buffer.from(await r.arrayBuffer());
    assert.ok(exportedZip.readUInt32LE(0) === 0x04034b50, 'dwxmz response should be a ZIP (local file header signature)');
  }

  // POST /api/export/dwsim?format=bogus -> 400
  {
    const r = await fetch(`${baseUrl}/api/export/dwsim?format=bogus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sampleFlowsheet()),
    });
    assert.equal(r.status, 400);
  }

  // POST /api/import/dwsim/flowsheet with the exported zip
  {
    const r = await fetch(`${baseUrl}/api/import/dwsim/flowsheet?filename=plant.dwxmz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: exportedZip,
    });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.ok(d.flowsheet.units.some((u) => u.id === 'HX-1' && u.type === 'heat_exchanger'));
    assert.equal(d.flowsheet.thermoModel, 'NRTL-RK');
  }

  // POST /api/dynamics/flowsheet with recycle options
  {
    const r = await fetch(`${baseUrl}/api/dynamics/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: recycleUnits(), connections: recycleConns, dt: 1, tFinal: 10, recycleMethod: 'anderson' }),
    });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.recycles.coupled, true);
    assert.equal(d.recycles.converged, true);
    assert.equal(d.recycles.sccCount, 1);
  }

  // POST /api/dynamics/flowsheet invalid recycleMethod -> 400
  {
    const r = await fetch(`${baseUrl}/api/dynamics/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: recycleUnits(), connections: recycleConns, dt: 1, tFinal: 5, recycleMethod: 'bogus' }),
    });
    assert.equal(r.status, 400);
  }
});
