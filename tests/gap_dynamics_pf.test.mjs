// Pressure-flow dynamic network + controller-in-the-loop gap tests (node:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  valveMassFlow,
  simulatePressureFlowNetwork,
  PRESSURE_FLOW_DEFAULTS,
} from '../src/dynamics/pressure_flow.mjs';
import routesDefault, { getRoutes, postRoutes, queryOverrides } from '../src/plugins/server/routes_dynamics_pf.mjs';

test('valveMassFlow: zero opening yields zero flow', () => {
  const r = valveMassFlow({ opening: 0 });
  assert.equal(r.flow_kg_s, 0);
  assert.equal(r.flow_m3_h, 0);
  assert.equal(r.opening, 0);
  assert.equal(r.clamped, false);
});

test('valveMassFlow: ISA/IEC 60534 units and reference value', () => {
  // Cv=10, dP=3 bar, SG=1 (water 1000 kg/m3), opening=1
  // Q = 10 * 0.865 * sqrt(3) = 14.982... m3/h = 4.1618... kg/s
  const r = valveMassFlow({ Cv: 10, P_up_Pa: 5e5, P_down_Pa: 2e5, density_kg_m3: 1000, opening: 1 });
  assert.ok(Math.abs(r.dP_Pa - 3e5) < 1e-9);
  assert.ok(Math.abs(r.SG - 1) < 1e-12);
  const qExpected = 10 * 0.865 * Math.sqrt(3);
  assert.ok(Math.abs(r.flow_m3_h - qExpected) < 1e-9, `flow_m3_h ${r.flow_m3_h} vs ${qExpected}`);
  assert.ok(Math.abs(r.flow_kg_s - (qExpected / 3600) * 1000) < 1e-9);
  assert.equal(r.clamped, false);
});

test('valveMassFlow: monotonic in dP and proportional to opening', () => {
  const a = valveMassFlow({ P_up_Pa: 3e5, P_down_Pa: 2e5, opening: 0.4 });
  const b = valveMassFlow({ P_up_Pa: 5e5, P_down_Pa: 2e5, opening: 0.4 });
  const c = valveMassFlow({ P_up_Pa: 5e5, P_down_Pa: 2e5, opening: 0.8 });
  assert.ok(b.flow_kg_s > a.flow_kg_s, 'higher dP must increase flow');
  assert.ok(c.flow_kg_s > b.flow_kg_s, 'higher opening must increase flow');
  assert.ok(Math.abs(c.flow_kg_s - 2 * b.flow_kg_s) < 1e-12, 'flow linear in opening');
});

test('valveMassFlow: negative dP clamps to zero and clamps opening to [0,1]', () => {
  const neg = valveMassFlow({ P_up_Pa: 2e5, P_down_Pa: 5e5 });
  assert.equal(neg.flow_kg_s, 0);
  assert.equal(neg.dP_Pa, 0);
  assert.equal(neg.clamped, true);
  const over = valveMassFlow({ opening: 1.5 });
  assert.equal(over.opening, 1);
  assert.equal(over.clamped, true);
  const under = valveMassFlow({ opening: -0.5 });
  assert.equal(under.opening, 0);
  assert.equal(under.flow_kg_s, 0);
  assert.equal(under.clamped, true);
});

test('default network settles near 3e5 Pa with valid arrays and no NaN', () => {
  const r = simulatePressureFlowNetwork({});
  const expectedLen = Math.floor(60 / 0.5) + 1;
  assert.equal(r.times.length, expectedLen);
  assert.equal(r.nodePressures_Pa['V-1'].length, expectedLen);
  assert.equal(r.valveFlows_kg_s['FCV-1'].length, expectedLen);
  assert.equal(r.valveOpenings['FCV-1'].length, expectedLen);
  assert.equal(r.times[0], 0);
  assert.ok(Math.abs(r.times[r.times.length - 1] - 60) < 1e-9);

  const finalP = r.final.nodes['V-1'].P_Pa;
  assert.ok(Math.abs(finalP - 3e5) / 3e5 < 0.03, `final P ${finalP} should be within 3% of 3e5`);
  assert.ok(r.controllers[0].finalPV_Pa === finalP);
  assert.ok(Math.abs(r.controllers[0].error_Pa) / 3e5 < 0.03);

  assert.equal(r.massBalance.error_pct < 2, true, `mass balance error ${r.massBalance.error_pct}%`);
  assert.ok(r.stable);
  assert.equal(r.stats.settled, true);
  assert.equal(r.stats.steps, 120);

  for (const id of Object.keys(r.valveOpenings)) {
    for (const o of r.valveOpenings[id]) {
      assert.ok(Number.isFinite(o) && o >= 0 && o <= 1, `opening ${o} out of [0,1]`);
    }
    for (const f of r.valveFlows_kg_s[id]) assert.ok(Number.isFinite(f));
  }
  for (const id of Object.keys(r.nodePressures_Pa)) {
    for (const p of r.nodePressures_Pa[id]) assert.ok(Number.isFinite(p) && p > 0);
  }
  assert.ok(r.stats.maxPressure_Pa >= 3.9e5 && r.stats.minPressure_Pa > 0);
});

test('custom setpoint changes final pressure direction', () => {
  const base = simulatePressureFlowNetwork({});
  const lowCtrl = PRESSURE_FLOW_DEFAULTS.controllers.map((c) => ({ ...c, setpoint_Pa: 2.5e5 }));
  const highCtrl = PRESSURE_FLOW_DEFAULTS.controllers.map((c) => ({ ...c, setpoint_Pa: 3.5e5 }));
  const low = simulatePressureFlowNetwork({ controllers: lowCtrl, tFinal: 90 });
  const high = simulatePressureFlowNetwork({ controllers: highCtrl, tFinal: 90 });
  const pBase = base.final.nodes['V-1'].P_Pa;
  const pLow = low.final.nodes['V-1'].P_Pa;
  const pHigh = high.final.nodes['V-1'].P_Pa;
  assert.ok(pLow < pBase, `lower setpoint should lower final P: ${pLow} vs ${pBase}`);
  assert.ok(pHigh > pBase, `higher setpoint should raise final P: ${pHigh} vs ${pBase}`);
  assert.ok(Math.abs(pLow - 2.5e5) / 2.5e5 < 0.05, `low setpoint final P ${pLow}`);
  assert.ok(Math.abs(pHigh - 3.5e5) / 3.5e5 < 0.05, `high setpoint final P ${pHigh}`);
});

test('PRESSURE_FLOW_DEFAULTS is deep-cloneable and not mutated by simulation', () => {
  const snapshot = JSON.stringify(PRESSURE_FLOW_DEFAULTS);
  const clone = JSON.parse(JSON.stringify(PRESSURE_FLOW_DEFAULTS));
  assert.notEqual(clone, PRESSURE_FLOW_DEFAULTS);
  simulatePressureFlowNetwork({});
  assert.equal(JSON.stringify(PRESSURE_FLOW_DEFAULTS), snapshot);
});

test('bad configs throw clear errors', () => {
  const badCases = [
    { dt: 0 },
    { dt: -1 },
    { tFinal: 0 },
    { tFinal: 10, dt: 20 },
    { tFinal: 'abc' },
    { supplyPressure_Pa: 0 },
    { T_K: -5 },
    { nodes: [] },
    { nodes: [{ id: 'SUPPLY', volume_m3: 1, P0_Pa: 3e5 }] },
    { valves: [{ id: 'X', from: 'SUPPLY', to: 'NOPE', Cv: 10 }] },
    { valves: [{ id: 'X', from: 'SUPPLY', to: 'SUPPLY', Cv: 10 }] },
    { nodes: [{ id: 'V-1', volume_m3: 0, P0_Pa: 3e5 }] },
    { controllers: [{ valve: 'NOPE', pvNode: 'V-1', setpoint_Pa: 3e5 }] },
    { controllers: [{ valve: 'FCV-1', pvNode: 'V-1', setpoint_Pa: 3e5, openingMin: 0.8, openingMax: 0.2 }] },
    'not-an-object',
  ];
  for (const bad of badCases) {
    assert.throws(() => simulatePressureFlowNetwork(bad), /./, `expected throw for ${JSON.stringify(bad)}`);
  }
});

test('route plugin contract: getRoutes, postRoutes, default export, query overrides', async () => {
  assert.equal(typeof getRoutes['/api/dynamics/pressure-flow'], 'function');
  assert.equal(typeof postRoutes['/api/dynamics/pressure-flow'], 'function');
  assert.equal(routesDefault.getRoutes, getRoutes);
  assert.equal(routesDefault.postRoutes, postRoutes);

  const url = new URL('http://localhost/api/dynamics/pressure-flow?tFinal=30&dt=0.5&setpoint_Pa=320000');
  const ov = queryOverrides(url);
  assert.equal(ov.tFinal, 30);
  assert.equal(ov.dt, 0.5);
  assert.equal(ov.controllers[0].setpoint_Pa, 320000);

  const res = getRoutes['/api/dynamics/pressure-flow'](url);
  assert.equal(res.times.length, Math.floor(30 / 0.5) + 1);
  assert.equal(res.controllers[0].setpoint_Pa, 320000);
  assert.ok(Math.abs(res.final.nodes['V-1'].P_Pa - 3.2e5) / 3.2e5 < 0.05);

  const posted = await postRoutes['/api/dynamics/pressure-flow']({ tFinal: 10, dt: 1 });
  assert.equal(posted.times.length, 11);
  const postedDefault = await postRoutes['/api/dynamics/pressure-flow'](undefined);
  assert.equal(postedDefault.times.length, 121);

  assert.throws(() => queryOverrides(new URL('http://localhost/x?tFinal=abc')), /tFinal/);
  assert.throws(() => getRoutes['/api/dynamics/pressure-flow'](new URL('http://localhost/x?dt=0')), /dt/);
  await assert.rejects(() => postRoutes['/api/dynamics/pressure-flow']({ dt: -2 }), /dt/);
});
