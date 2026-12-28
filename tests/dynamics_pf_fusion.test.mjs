// Fused dynamic flowsheet + pressure-flow network / controller tests (node:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createDynamicFlowsheet,
  stepDynamicFlowsheet,
  runFlowsheetTransient,
} from '../src/dynamics/dynamic_flowsheet.mjs';
import {
  simulatePressureFlowNetwork,
  runPressureFlowTransient,
  createPressureFlowStepper,
  PRESSURE_FLOW_DEFAULTS,
} from '../src/dynamics/pressure_flow.mjs';

function acyclicUnits() {
  return [
    { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 90, pressure: 2 } },
    { id: 'R-1', type: 'cstr', properties: { flowRate: 10, temp: 120, pressure: 4 } },
    { id: 'P-1', type: 'product', properties: { flowRate: 10, temp: 120, pressure: 2 } },
  ];
}
const acyclicConns = [
  { id: 'S-1', from: 'F-1', to: 'HX-1' },
  { id: 'S-2', from: 'HX-1', to: 'R-1' },
  { id: 'S-3', from: 'R-1', to: 'P-1' },
];

function recycleUnits() {
  return [
    { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'M-1', type: 'mixer', properties: { flowRate: 10, temp: 40, pressure: 2 } },
    { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 95, pressure: 2 } },
    { id: 'R-1', type: 'cstr', properties: { flowRate: 10, temp: 125, pressure: 4 } },
  ];
}
const recycleConns = [
  { id: 'S-1', from: 'F-1', to: 'M-1' },
  { id: 'S-2', from: 'M-1', to: 'HX-1' },
  { id: 'S-3', from: 'HX-1', to: 'R-1' },
  { id: 'S-4', from: 'R-1', to: 'M-1' },
];

test('backward compatibility: default options unchanged and no pressureFlow field', () => {
  const res = runFlowsheetTransient(acyclicUnits(), acyclicConns, { dt: 1, tFinal: 60 });
  assert.equal(res.pressureFlow, undefined);
  // Exact pre-fusion baseline for this acyclic unit set (lagged forward RK4 path).
  assert.equal(res.units['R-1'].conversion.at(-1), 0.8527);
  assert.equal(res.recycles.sccCount, 0);
  assert.equal(res.steps, 60);
  assert.equal(res.times.length, 61);
});

test('backward compatibility: recycle SCC converges and lagged path works', () => {
  const coupled = runFlowsheetTransient(recycleUnits(), recycleConns, { dt: 1, tFinal: 20 });
  assert.equal(coupled.pressureFlow, undefined);
  assert.equal(coupled.recycles.sccCount, 1);
  assert.equal(coupled.recycles.converged, true);
  assert.ok(coupled.recycles.finalResidual < 1e-8, `finalResidual ${coupled.recycles.finalResidual}`);

  const lagged = runFlowsheetTransient(recycleUnits(), recycleConns, { dt: 1, tFinal: 20, recycleCoupling: false });
  assert.equal(lagged.recycles.coupled, false);
  assert.equal(lagged.recycles.iterationsPerStep.length, 0);

  const rev = runFlowsheetTransient([...recycleUnits()].reverse(), recycleConns, { dt: 1, tFinal: 20 });
  assert.deepEqual(rev.units['R-1'].T_C, coupled.units['R-1'].T_C);
  assert.deepEqual(rev.units['R-1'].conversion, coupled.units['R-1'].conversion);
  assert.deepEqual(rev.units['R-1'].flowRate, coupled.units['R-1'].flowRate);
});

test('standalone runPressureFlowTransient matches simulatePressureFlowNetwork exactly and valve flows vary in time', () => {
  const a = runPressureFlowTransient({ tFinal: 30, dt: 0.5 });
  const b = simulatePressureFlowNetwork({ tFinal: 30, dt: 0.5 });
  assert.deepEqual(a, b);
  assert.equal(a.times.length, 61);
  for (const k of ['times', 'nodePressures_Pa', 'valveFlows_kg_s', 'valveOpenings', 'stable', 'stats', 'massBalance']) {
    assert.deepEqual(a[k], b[k]);
  }
  // Regression (D1): valve flow series must vary as controllers move the valves.
  const fcv = a.valveFlows_kg_s['FCV-1'];
  assert.ok(new Set(fcv).size > 10, `FCV-1 flow series should vary, got ${new Set(fcv).size} distinct values`);
  assert.ok(fcv.at(-1) > fcv[0] * 2, `FCV-1 flow should rise as valve opens: ${fcv[0]} -> ${fcv.at(-1)}`);
  // options overrides config
  const c = runPressureFlowTransient({ tFinal: 30, dt: 0.5 }, { tFinal: 10 });
  assert.equal(c.tFinal, 10);
  assert.equal(c.times.length, 21);
});

test('createPressureFlowStepper reproduces standalone series sample-for-sample', () => {
  const st = createPressureFlowStepper({ tFinal: 20, dt: 0.5 });
  const ref = simulatePressureFlowNetwork({ tFinal: 20, dt: 0.5 });
  assert.equal(st.pressures[0], ref.nodePressures_Pa['V-1'][0]);
  assert.equal(st.flows[0], ref.valveFlows_kg_s['FCV-1'][0]);
  for (let s = 1; s <= 40; s++) {
    st.advance(0.5);
    assert.ok(Math.abs(st.pressures[0] - ref.nodePressures_Pa['V-1'][s]) < 1e-12);
    assert.ok(Math.abs(st.flows[0] - ref.valveFlows_kg_s['FCV-1'][s]) < 1e-9);
  }
});

test('coupled network: default 6 bar -> FCV-1 -> V-1 settles near 3 bar setpoint', () => {
  const res = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 0.5,
    tFinal: 60,
    pressureFlow: { tFinal: 60, dt: 0.5 },
    couplePressureFlow: true,
  });
  const pf = res.pressureFlow;
  assert.ok(pf);
  assert.equal(pf.enabled, true);
  assert.equal(pf.times.length, 121);
  assert.equal(pf.nodes['V-1'].length, 121);
  assert.equal(pf.valves['FCV-1'].length, 121);
  assert.equal(pf.controllers['FCV-1'].length, 121);
  assert.ok(Math.abs(pf.times.at(-1) - 60) < 1e-9);

  const finalP = pf.nodes['V-1'].at(-1).P_Pa;
  assert.ok(Math.abs(finalP - 3e5) / 3e5 < 0.03, `final P ${finalP} should be within 3% of 3e5`);
  const ctrl = pf.controllers['FCV-1'].at(-1);
  assert.ok(Math.abs(ctrl.error_Pa) / 3e5 < 0.03, `controller error ${ctrl.error_Pa}`);
  assert.ok(Math.abs(ctrl.pv_Pa - finalP) < 1e-9);
  assert.equal(pf.summary.settled, true);
  assert.equal(pf.summary.coupled, true);
  assert.equal(pf.summary.steps, 120);
  assert.ok(pf.summary.stable === true);
  for (const v of pf.valves['FCV-1']) {
    assert.ok(Number.isFinite(v.flow_kg_s) && Number.isFinite(v.opening));
    assert.ok(v.opening >= 0 && v.opening <= 1);
  }
  // Flat network arrays mirror the standalone shape.
  assert.equal(pf.nodePressures_Pa['V-1'].length, 121);
  assert.equal(pf.valveFlows_kg_s['FCV-1'].length, 121);
  // supply/sink were never touched; defaults intact
  assert.deepEqual(Object.keys(pf.nodes).sort(), ['V-1']);
  assert.equal(JSON.stringify(PRESSURE_FLOW_DEFAULTS.controllers[0].setpoint_Pa), '300000');
});

test('mapping node pressure/valve flow into CSTR/hx changes trajectories vs uncoupled', () => {
  const base = runFlowsheetTransient(acyclicUnits(), acyclicConns, { dt: 0.5, tFinal: 30 });
  const fused = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 0.5,
    tFinal: 30,
    pressureFlow: { tFinal: 30, dt: 0.5 },
    pressureFlowMap: {
      units: {
        'R-1': { pressureNode: 'V-1', flowValve: 'FCV-1', pressureGain_C_per_bar: 5 },
        'HX-1': { pressureNode: 'V-1', flowValve: 'FCV-1' },
      },
    },
  });
  assert.ok(fused.pressureFlow);
  assert.equal(fused.pressureFlow.mapping.length, 2);
  assert.equal(fused.pressureFlow.times.length, 61);

  // Trajectories must diverge from the uncoupled baseline.
  const baseT = base.units['R-1'].T_C;
  const fusedT = fused.units['R-1'].T_C;
  const diffT = Math.max(...fusedT.map((v, i) => Math.abs(v - baseT[i])));
  assert.ok(diffT > 0.5, `expected mapped pressure/flow to alter R-1 T_C, max diff=${diffT}`);
  const baseF = base.units['HX-1'].flowRate;
  const fusedF = fused.units['HX-1'].flowRate;
  assert.ok(fusedF.some((v, i) => Math.abs(v - baseF[i]) > 1e-6), 'mapped valve flow should change HX-1 flowRate');
  // Flow follows the valve mass flow (positive, finite).
  for (const f of fused.units['R-1'].flowRate) assert.ok(Number.isFinite(f) && f >= 0);
  // Regression (D2): mapped flow is authoritative and tracks the time-varying
  // FCV-1 flow for many samples (not just the first), and propagates downstream.
  const fcv = fused.pressureFlow.valveFlows_kg_s['FCV-1'];
  assert.ok(new Set(fcv).size > 10, `FCV-1 flow should vary, got ${new Set(fcv).size} values`);
  for (let i = 0; i < fused.units['R-1'].flowRate.length; i++) {
    // Series values are rounded to 3 decimals by runFlowsheetTransient.
    assert.ok(Math.abs(fused.units['R-1'].flowRate[i] - fcv[i]) < 1e-3,
      `R-1 flowRate[${i}]=${fused.units['R-1'].flowRate[i]} should equal FCV-1 flow ${fcv[i]}`);
  }
  // Downstream P-1 inherits the mapped flow (10x flowScale for R-1 propagates).
  const tail = fused.units['R-1'].flowRate.at(-1);
  assert.ok(tail > fused.units['R-1'].flowRate[0] * 2, 'mapped flowRate should rise as FCV-1 opens');
  assert.ok(Math.abs(fused.units['P-1'].flowRate.at(-1) - tail) < 1e-6,
    `P-1 should inherit R-1 mapped flow: ${fused.units['P-1'].flowRate.at(-1)} vs ${tail}`);
  // flowScale multiplies the valve mass flow.
  const scaled = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 0.5, tFinal: 10,
    pressureFlow: { tFinal: 10, dt: 0.5 },
    pressureFlowMap: { units: { 'R-1': { flowValve: 'FCV-1', flowScale: 3 } } },
  });
  for (let i = 0; i < scaled.units['R-1'].flowRate.length; i++) {
    assert.ok(Math.abs(scaled.units['R-1'].flowRate[i] - 3 * scaled.pressureFlow.valveFlows_kg_s['FCV-1'][i]) < 1e-3);
  }
  // Still deterministic across repeated runs.
  const fused2 = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 0.5,
    tFinal: 30,
    pressureFlow: { tFinal: 30, dt: 0.5 },
    pressureFlowMap: {
      units: {
        'R-1': { pressureNode: 'V-1', flowValve: 'FCV-1', pressureGain_C_per_bar: 5 },
        'HX-1': { pressureNode: 'V-1', flowValve: 'FCV-1' },
      },
    },
  });
  assert.deepEqual(fused2.units['R-1'].T_C, fused.units['R-1'].T_C);
  assert.deepEqual(fused2.pressureFlow.nodePressures_Pa['V-1'], fused.pressureFlow.nodePressures_Pa['V-1']);
});

test('unit with properties.pressureNode acts as a pressure boundary for the network', () => {
  const units = acyclicUnits().map((u) => (u.id === 'R-1' ? { ...u, properties: { ...u.properties, pressureNode: 'V-1' } } : u));
  const base = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 0.5, tFinal: 10, pressureFlow: { tFinal: 10, dt: 0.5 },
  });
  const pinned = runFlowsheetTransient(units, acyclicConns, {
    dt: 0.5, tFinal: 10, pressureFlow: { tFinal: 10, dt: 0.5 },
  });
  // V-1 pinned at R-1's 4 bar (initial unit pressure) while the plain network falls from 4 bar.
  assert.ok(Math.abs(pinned.pressureFlow.nodes['V-1'].at(-1).P_Pa - 4e5) < 1e-6);
  assert.ok(base.pressureFlow.nodes['V-1'].at(-1).P_Pa < 3.9e5);
});

test('coupled recycle SCC still converges with pressure-flow enabled', () => {
  const res = runFlowsheetTransient(recycleUnits(), recycleConns, {
    dt: 0.5,
    tFinal: 20,
    pressureFlow: { tFinal: 20, dt: 0.5 },
    pressureFlowMap: { units: { 'R-1': { pressureNode: 'V-1', flowValve: 'FCV-1' } } },
  });
  assert.equal(res.recycles.sccCount, 1);
  assert.equal(res.recycles.coupled, true);
  assert.equal(res.recycles.converged, true);
  assert.ok(res.recycles.finalResidual < 1e-8, `finalResidual ${res.recycles.finalResidual}`);
  assert.ok(res.pressureFlow);
  assert.equal(res.pressureFlow.times.length, res.steps + 1);

  // Order independence is preserved under coupling.
  const rev = runFlowsheetTransient([...recycleUnits()].reverse(), recycleConns, {
    dt: 0.5,
    tFinal: 20,
    pressureFlow: { tFinal: 20, dt: 0.5 },
    pressureFlowMap: { units: { 'R-1': { pressureNode: 'V-1', flowValve: 'FCV-1' } } },
  });
  assert.deepEqual(rev.units['R-1'].T_C, res.units['R-1'].T_C);
  assert.deepEqual(rev.pressureFlow.nodePressures_Pa['V-1'], res.pressureFlow.nodePressures_Pa['V-1']);
});

test('invalid pressureFlow config or mapping throws clear error', () => {
  const badConfigs = [
    { dt: 0 },
    { tFinal: 10, dt: 20 },
    { nodes: [] },
    { valves: [{ id: 'X', from: 'SUPPLY', to: 'NOPE', Cv: 10 }] },
    { controllers: [{ valve: 'NOPE', pvNode: 'V-1', setpoint_Pa: 3e5 }] },
    { supplyPressure_Pa: -1 },
    'not-an-object',
  ];
  for (const bad of badConfigs) {
    assert.throws(
      () => createDynamicFlowsheet(acyclicUnits(), acyclicConns, { dt: 1, pressureFlow: bad }),
      /invalid options\.pressureFlow config/,
      `expected clear error for ${JSON.stringify(bad)}`
    );
    assert.throws(() => runFlowsheetTransient(acyclicUnits(), acyclicConns, { dt: 1, tFinal: 5, pressureFlow: bad }), /pressureFlow/);
  }
  assert.throws(
    () => createDynamicFlowsheet(acyclicUnits(), acyclicConns, { dt: 1, pressureFlow: {}, pressureFlowMap: { units: { 'NOPE': { pressureNode: 'V-1' } } } }),
    /unknown unit "NOPE"/
  );
  assert.throws(
    () => createDynamicFlowsheet(acyclicUnits(), acyclicConns, { dt: 1, pressureFlow: {}, pressureFlowMap: { units: { 'R-1': { pressureNode: 'NOPE' } } } }),
    /unknown node "NOPE"/
  );
  assert.throws(
    () => createDynamicFlowsheet(acyclicUnits(), acyclicConns, { dt: 1, pressureFlow: {}, pressureFlowMap: { units: { 'R-1': { flowValve: 'NOPE' } } } }),
    /unknown valve "NOPE"/
  );
  // couplePressureFlow:false does not disable when pressureFlow is present (OR semantics).
  const off = runFlowsheetTransient(acyclicUnits(), acyclicConns, { dt: 1, tFinal: 5, couplePressureFlow: false });
  assert.equal(off.pressureFlow, undefined);
  const both = runFlowsheetTransient(acyclicUnits(), acyclicConns, {
    dt: 1, tFinal: 5, couplePressureFlow: false, pressureFlow: { tFinal: 5, dt: 1 },
  });
  assert.ok(both.pressureFlow, 'presence of pressureFlow enables coupling (documented OR semantics)');
  // Coupled mode uses flowsheet dt/tFinal, flagged in summary.timing.
  assert.equal(both.pressureFlow.summary.timing.flowsheetDt, 1);
  assert.equal(both.pressureFlow.summary.timing.flowsheetTFinal, 5);
  assert.match(both.pressureFlow.summary.timing.note, /ignored/);
});

test('stepDynamicFlowsheet advances the fused stepper exactly once per step', () => {
  const dyn = createDynamicFlowsheet(acyclicUnits(), acyclicConns, {
    dt: 0.5,
    pressureFlow: { tFinal: 10, dt: 0.5 },
  });
  assert.equal(dyn.pressureFlow.samples.length, 1);
  stepDynamicFlowsheet(dyn, 0.5);
  assert.equal(dyn.pressureFlow.samples.length, 2);
  assert.ok(Math.abs(dyn.pressureFlow.samples[1].t - 0.5) < 1e-12);
  stepDynamicFlowsheet(dyn, 1.0);
  assert.equal(dyn.pressureFlow.samples.length, 3);
  assert.ok(Math.abs(dyn.pressureFlow.samples[2].t - 1.0) < 1e-12);
});
