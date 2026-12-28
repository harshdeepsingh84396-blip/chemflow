// Executable Black-Box Acceptance & Regression Suite for Bottlenecks B1-B9
// Zero external dependencies (node:test, node:assert/strict, node:child_process, node:fs, node:net, node:path, node:vm, fetch)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';

import {
  COMPONENTS,
  BUILTIN_COMPONENTS,
  listComponents,
  componentData,
  registerComponent,
  registerPseudoComponents,
  psatPa,
  WilsonActivity,
  UNIQUACActivity,
} from '../src/thermo.mjs';
import { generatePseudoComponents } from '../src/thermo/petroleum_assay.mjs';
import { activityCoeff } from '../src/plugins/thermo/activity.mjs';
import {
  createDynamicFlowsheet,
  stepDynamicFlowsheet,
  runFlowsheetTransient,
} from '../src/dynamics/dynamic_flowsheet.mjs';
import {
  sizeCompressor,
  sizePipe,
  sizeControlValve,
  sizeEquipment,
} from '../src/sizing/equipment_sizing.mjs';
import {
  CAPE_OPEN_RPC_METHODS,
  CAPE_OPEN_JSONRPC_ERRORS,
  SUPPORTED_THERMO_MODELS,
  SUPPORTED_UNIT_TYPES,
  CapeIdentification,
  CapeThermoMaterialObject,
  CapeThermoPropertyPackage,
  CapeUnitOperation,
  CapeOpenRegistry,
  createCapeOpenManifest,
  handleCapeOpenRpc,
} from '../src/interop/cape_open.mjs';
import {
  findSCCs,
  selectTearStreams,
  broydenStep,
  andersonStep,
  solveFlowsheet,
  buildHeavyRecyclePlant,
} from '../src/solver/flowsheet_solver.mjs';
import ChemFlow from '../src/index.mjs';
import * as asura2 from '../src/asura2_index.mjs';

const ROOT = process.cwd();

function sampleD86CurveC() {
  return [
    { volPct: 0, temp_C: 60 },
    { volPct: 10, temp_C: 120 },
    { volPct: 30, temp_C: 200 },
    { volPct: 50, temp_C: 265 },
    { volPct: 70, temp_C: 330 },
    { volPct: 90, temp_C: 400 },
    { volPct: 100, temp_C: 450 },
  ];
}

// ============================================================================
// B1: Dynamic Simulation Snapshot Consistency & Step Disturbances
// ============================================================================

test('B1: Dynamic flowsheet stepDynamicFlowsheet snapshots prevStates for order-independent recycle', () => {
  const unitsForward = [
    { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'M-1', type: 'mixer', properties: { flowRate: 10, temp: 40, pressure: 2 } },
    { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 95, pressure: 2 } },
    { id: 'R-1', type: 'cstr', properties: { flowRate: 10, temp: 125, pressure: 4 } },
  ];
  const unitsReversed = [...unitsForward].reverse().map((u) => ({
    ...u,
    properties: { ...u.properties },
  }));
  const connections = [
    { id: 'S-1', from: 'F-1', to: 'M-1' },
    { id: 'S-2', from: 'M-1', to: 'HX-1' },
    { id: 'S-3', from: 'HX-1', to: 'R-1' },
    { id: 'S-4', from: 'R-1', to: 'M-1' }, // recycle back-edge
  ];

  const fwd = runFlowsheetTransient(unitsForward, connections, { dt: 1, tFinal: 20 });
  const rev = runFlowsheetTransient(unitsReversed, connections, { dt: 1, tFinal: 20 });

  assert.deepEqual(fwd.times, rev.times);
  for (const uid of ['F-1', 'M-1', 'HX-1', 'R-1']) {
    assert.deepEqual(fwd.units[uid].T_C, rev.units[uid].T_C, `T_C order mismatch for ${uid}`);
    assert.deepEqual(fwd.units[uid].conversion, rev.units[uid].conversion, `conversion order mismatch for ${uid}`);
    assert.deepEqual(fwd.units[uid].flowRate, rev.units[uid].flowRate, `flowRate order mismatch for ${uid}`);
  }
});

test('B1: Dynamic flowsheet supports deterministic step disturbances and idempotent application', () => {
  const mkUnits = () => [
    { id: 'F-101', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'HX-101', type: 'hx', properties: { flowRate: 10, temp: 85, pressure: 2 } },
    { id: 'R-101', type: 'cstr', properties: { flowRate: 10, temp: 110, pressure: 4 } },
    { id: 'P-101', type: 'product', properties: { flowRate: 10, temp: 110, pressure: 2 } },
  ];
  const connections = [
    { id: 'S-1', from: 'F-101', to: 'HX-101' },
    { id: 'S-2', from: 'HX-101', to: 'R-101' },
    { id: 'S-3', from: 'R-101', to: 'P-101' },
  ];

  const base = runFlowsheetTransient(mkUnits(), connections, { dt: 1, tFinal: 30 });
  const dist = runFlowsheetTransient(mkUnits(), connections, {
    dt: 1,
    tFinal: 30,
    disturbances: [
      { unitId: 'HX-101', atTime_s: 10, deltaTemp_C: 45 },
      { unitId: 'F-101', atTime_s: 15, flowRate: 18 },
    ],
  });

  // Before t=10, trajectories match baseline identically
  for (let i = 0; i < 10; i++) {
    assert.equal(dist.units['HX-101'].T_C[i], base.units['HX-101'].T_C[i]);
    assert.equal(dist.units['R-101'].T_C[i], base.units['R-101'].T_C[i]);
  }
  // After t>=10, HX-101 and downstream R-101 temperatures rise well above baseline
  assert.ok(dist.units['HX-101'].T_C.at(-1) > base.units['HX-101'].T_C.at(-1) + 20);
  assert.ok(dist.units['R-101'].T_C.at(-1) > base.units['R-101'].T_C.at(-1) + 5);
  // After t>=15, flow step propagates to downstream units
  assert.equal(dist.units['F-101'].flowRate[14], 10);
  assert.equal(dist.units['F-101'].flowRate[15], 18);
  assert.equal(dist.units['P-101'].flowRate.at(-1), 18);

  // Idempotency check on stepDynamicFlowsheet directly
  const dyn = createDynamicFlowsheet(mkUnits(), connections, {
    dt: 1,
    disturbances: [{ unitId: 'HX-101', atTime_s: 5, deltaTemp_C: 20 }],
  });
  stepDynamicFlowsheet(dyn, 5);
  const setpointAfterFirst = dyn.states.get('HX-101').T_set_K;
  stepDynamicFlowsheet(dyn, 6);
  assert.equal(dyn.states.get('HX-101').T_set_K, setpointAfterFirst);
});

// ============================================================================
// B2: Component Database Registry & Petroleum Pseudo-Component Registration
// ============================================================================

test('B2: registerComponent validates inputs, populates defaults, protects builtins, and enforces cap', () => {
  const testName = 'test_b2_custom_solvent';
  const extraNames = [];
  try {
    const rec = registerComponent(testName, {
      mw: 112.2,
      tc: 580,
      pc: 3.1e6,
      tb: 390,
      omega: 0.31,
    });
    assert.ok(rec.cpIg > 0 && rec.liquidCp > 0 && rec.hvapTb > 0);
    assert.ok(listComponents().includes(testName));
    assert.equal(componentData(testName).mw, 112.2);

    // Repeat registration of custom component is idempotent by default
    const updated = registerComponent(testName, {
      mw: 114.0,
      tc: 582,
      pc: 3.1e6,
      tb: 392,
      omega: 0.32,
    });
    assert.equal(updated.mw, 114.0);
    assert.throws(
      () => registerComponent(testName, { mw: 115, tc: 580, pc: 3e6, tb: 390, omega: 0.3 }, { overwrite: false }),
      /overwrite/i
    );

    // Built-in protection
    assert.ok(BUILTIN_COMPONENTS.has('water'));
    assert.throws(
      () => registerComponent('water', { mw: 18, tc: 647, pc: 22e6, tb: 373, omega: 0.34 }),
      /built-in/i
    );

    // Validation & prototype pollution guards
    assert.throws(() => registerComponent('', { mw: 50, tc: 400, pc: 3e6, tb: 300, omega: 0.2 }));
    assert.throws(() => registerComponent('__proto__', { mw: 50, tc: 400, pc: 3e6, tb: 300, omega: 0.2 }));
    assert.throws(() => registerComponent('bad_mw', { mw: -1, tc: 400, pc: 3e6, tb: 300, omega: 0.2 }));

    // Custom cap (<= 200 custom components)
    const currentCustom = Object.keys(COMPONENTS).length - BUILTIN_COMPONENTS.size;
    const toFill = 200 - currentCustom;
    for (let i = 0; i < toFill; i++) {
      const k = `test_cap_fill_${i}`;
      extraNames.push(k);
      registerComponent(k, { mw: 100, tc: 500, pc: 3e6, tb: 350, omega: 0.25 });
    }
    assert.throws(
      () => registerComponent('test_cap_overflow', { mw: 100, tc: 500, pc: 3e6, tb: 350, omega: 0.25 }),
      RangeError
    );
  } finally {
    delete COMPONENTS[testName];
    delete COMPONENTS.test_cap_overflow;
    for (const k of extraNames) delete COMPONENTS[k];
  }
});

test('B2: registerPseudoComponents converts Antoine approx so psatPa(Tb) ≈ 101325 Pa', () => {
  const assay = generatePseudoComponents({ name: 'Light Crude', sgBulk: 0.855, d86_C: sampleD86CurveC() }, 5);
  const prefix = 'TEST_B2_';
  let names = [];
  try {
    names = registerPseudoComponents(assay, { prefix });
    assert.equal(names.length, 5);
    assert.deepEqual(names, ['TEST_B2_PC-1', 'TEST_B2_PC-2', 'TEST_B2_PC-3', 'TEST_B2_PC-4', 'TEST_B2_PC-5']);

    for (let i = 0; i < assay.pseudoComponents.length; i++) {
      const pc = assay.pseudoComponents[i];
      const name = names[i];
      const stored = componentData(name);
      assert.equal(stored.tb, pc.Tb_K);
      const pAtTb = psatPa(name, pc.Tb_K);
      assert.ok(Number.isFinite(pAtTb) && pAtTb > 0, `Expected positive psat for ${name}`);
      const relErr = Math.abs(pAtTb - 101325) / 101325;
      assert.ok(relErr < 0.05, `Expected psatPa(${name}, ${pc.Tb_K}) ≈ 101325 Pa, got ${pAtTb} (relErr=${relErr})`);
    }

    // Repeat registration via array form succeeds idempotently
    const repeat = registerPseudoComponents(assay.pseudoComponents, { prefix });
    assert.deepEqual(repeat, names);

    // Bounds validation
    assert.throws(() => registerPseudoComponents([]), RangeError);
    assert.throws(() => registerPseudoComponents(new Array(51).fill(assay.pseudoComponents[0])), RangeError);
  } finally {
    for (const n of names) delete COMPONENTS[n];
  }
});

// ============================================================================
// B3: WILSON / UNIQUAC Component-Keyed Maps & Zero-Fraction NaN Guard
// ============================================================================

test('B3: activityCoeff returns component-keyed maps for WILSON/UNIQUAC and guards zero mole fractions', async () => {
  for (const model of ['WILSON', 'UNIQUAC']) {
    const bin = await activityCoeff({ ethanol: 0.3, water: 0.7 }, 340, model);
    assert.equal(bin.model, model);
    assert.ok(!Array.isArray(bin.gamma), `${model} gamma must not be an array`);
    assert.deepEqual(Object.keys(bin.gamma).sort(), ['ethanol', 'water']);
    assert.deepEqual(Object.keys(bin.ln_gamma).sort(), ['ethanol', 'water']);
    assert.ok(Number.isFinite(bin.gamma.ethanol) && bin.gamma.ethanol > 0);
    assert.ok(Number.isFinite(bin.gamma.water) && bin.gamma.water > 0);
    assert.ok(Math.abs(bin.ln_gamma.ethanol - Math.log(bin.gamma.ethanol)) < 1e-12);

    // Zero mole fraction must not yield NaN and must preserve positive binary values
    const withZero = await activityCoeff({ ethanol: 0.3, water: 0.7, toluene: 0 }, 340, model);
    assert.deepEqual(Object.keys(withZero.gamma).sort(), ['ethanol', 'toluene', 'water']);
    assert.equal(withZero.gamma.toluene, 1.0);
    assert.equal(withZero.ln_gamma.toluene, 0.0);
    assert.ok(Math.abs(withZero.gamma.ethanol - bin.gamma.ethanol) < 1e-12);
    assert.ok(Math.abs(withZero.gamma.water - bin.gamma.water) < 1e-12);
  }

  // Existing direct exports in src/thermo.mjs still return numeric arrays
  const wArr = WilsonActivity({ ethanol: 0.3, water: 0.7 }, 340);
  const uArr = UNIQUACActivity({ ethanol: 0.3, water: 0.7 }, 340);
  assert.ok(Array.isArray(wArr) && wArr.length === 2 && wArr.every(Number.isFinite));
  assert.ok(Array.isArray(uArr) && uArr.length === 2 && uArr.every(Number.isFinite));
});

// ============================================================================
// B4: Equipment Sizing (Compressor, Pipe, Control Valve + Edge Cases)
// ============================================================================

test('B4: sizeCompressor, sizePipe, sizeControlValve, and sizeEquipment handle nominal & edge cases', () => {
  // Compressor nominal + multistage + edge cases
  const comp = sizeCompressor({ massFlow_kg_s: 8, suctionPressure_bar: 1.5, dischargePressure_bar: 18, suctionTemp_C: 30 });
  assert.equal(comp.equipment, 'compressor');
  assert.ok(comp.stages >= 2 && comp.pressureRatio === 12);
  assert.ok(comp.shaftPower_kW > comp.isentropicPower_kW && comp.isentropicPower_kW > 0);
  assert.ok(comp.installedCost_USD > comp.bareCost_USD && comp.bareCost_USD > 0);

  const compEdgeDefaults = sizeCompressor({ flowRate: 10, temp: 25, pressure: 1 });
  const compEdgeInverted = sizeCompressor({ suctionPressure_bar: 5, dischargePressure_bar: 2, flowRate: 5 });
  for (const r of [compEdgeDefaults, compEdgeInverted]) {
    assert.ok(Number.isFinite(r.shaftPower_kW) && r.shaftPower_kW > 0);
    assert.ok(Number.isFinite(r.dischargeTemp_C));
    assert.ok(Number.isFinite(r.installedCost_USD) && r.installedCost_USD > 0);
  }

  // Pipe nominal + zero/negative edge clamping
  const pipe = sizePipe({ flowRate_kg_s: 15, density_kg_m3: 850, length_m: 120 });
  assert.equal(pipe.equipment, 'pipe');
  assert.ok(pipe.innerDiameter_m > 0 && pipe.nominalDiameter_in > 0);
  assert.ok(pipe.reynoldsNumber > 1000 && pipe.frictionFactor > 0 && pipe.pressureDrop_bar > 0);
  assert.ok(pipe.installedCost_USD > pipe.bareCost_USD);

  const pipeEdge = sizePipe({ flowRate: 0, density: -10, length_m: 0, targetVelocity_m_s: -2 });
  assert.ok(Number.isFinite(pipeEdge.innerDiameter_m) && pipeEdge.innerDiameter_m > 0);
  assert.ok(Number.isFinite(pipeEdge.pressureDrop_bar) && pipeEdge.pressureDrop_bar >= 0);

  // Control valve liquid, gas, and oversized Cv > 2500 edge case
  const liqV = sizeControlValve({ service: 'liquid', flowRate_kg_s: 12, deltaP_bar: 2.5 });
  assert.equal(liqV.equipment, 'control_valve');
  assert.equal(liqV.service, 'liquid');
  assert.ok(liqV.requiredCv > 0 && liqV.selectedCv >= liqV.requiredCv && liqV.utilization > 0);

  const gasV = sizeControlValve({ service: 'gas', massFlow_kg_s: 3.0, P1_barA: 10, P2_barA: 2 });
  assert.equal(gasV.service, 'gas');
  assert.equal(gasV.choked, true);
  assert.ok(gasV.selectedCv >= gasV.requiredCv);

  const hugeV = sizeControlValve({ service: 'liquid', flowRate_kg_s: 500, deltaP_psi: 1.0 });
  assert.ok(hugeV.requiredCv > 2500);
  assert.ok(hugeV.selectedCv >= hugeV.requiredCv && hugeV.selectedCv % 500 === 0);

  const badGasV = sizeControlValve({ service: 'gas', P1_barA: 2, P2_barA: 8, flowRate: 1 });
  assert.ok(Number.isFinite(badGasV.requiredCv) && badGasV.requiredCv > 0);

  // sizeEquipment dispatch
  assert.equal(sizeEquipment('compressor', { flowRate: 5 }).equipment, 'compressor');
  assert.equal(sizeEquipment('turbine', { flowRate: 5 }).equipment, 'compressor');
  assert.equal(sizeEquipment('pipe', { flowRate: 5 }).equipment, 'pipe');
  assert.equal(sizeEquipment('pipeline', { flowRate: 5 }).equipment, 'pipe');
  assert.equal(sizeEquipment('valve', { flowRate: 5 }).equipment, 'control_valve');
  assert.equal(sizeEquipment('control_valve', { flowRate: 5 }).equipment, 'control_valve');
  assert.equal(sizeEquipment('distillation', { flowRate: 5 }).equipment, 'distillation_column');
  assert.equal(sizeEquipment('hx', { duty_kW: 200 }).equipment, 'heat_exchanger');
  assert.equal(sizeEquipment('pump', { flowRate: 5 }).equipment, 'pump');
  assert.equal(sizeEquipment('vessel', { flowRate: 5 }).equipment, 'vessel');
});

// ============================================================================
// B6: CAPE-OPEN v1.1/1.2 Interoperability Layer
// ============================================================================

test('B6: CAPE-OPEN exports, Identification, MaterialObject, PropertyPackage across 5 models & 4 flashes', () => {
  assert.ok(ChemFlow.capeOpen && asura2.capeOpen);
  assert.equal(SUPPORTED_THERMO_MODELS.length, 5);
  assert.equal(SUPPORTED_UNIT_TYPES.length, 9);
  assert.equal(CAPE_OPEN_RPC_METHODS.length, 14);

  const ident = new CapeIdentification({ name: 'TestUnit', description: 'Desc' });
  assert.equal(ident.GetComponentName(), 'TestUnit');
  assert.equal(ident.GetComponentDescription(), 'Desc');
  ident.SetComponentName('RenamedUnit');
  ident.SetComponentDescription('NewDesc');
  assert.equal(ident.GetComponentName(), 'RenamedUnit');
  assert.equal(ident.GetComponentDescription(), 'NewDesc');
  assert.match(ident.clsid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  const mat = new CapeThermoMaterialObject({
    T_K: 368,
    P_Pa: 101325,
    moleFractions: { benzene: 0.5, toluene: 0.5 },
    totalMolFlow_mol_s: 100,
  });
  assert.deepEqual(mat.GetListOfCompounds(), ['benzene', 'toluene']);
  assert.deepEqual(mat.GetOverallComposition(), { benzene: 0.5, toluene: 0.5 });
  assert.equal(mat.GetProp('temperature'), 368);
  mat.SetProp('pressure', 120000);
  assert.equal(mat.GetProp('pressure'), 120000);

  for (const model of SUPPORTED_THERMO_MODELS) {
    const pkg = new CapeThermoPropertyPackage({ model });
    assert.ok(pkg.GetCompoundList().length >= 55);
    const consts = pkg.GetCompoundConstant(['mw', 'tc', 'pc', 'omega', 'tb'], ['benzene', 'toluene']);
    assert.ok(Math.abs(consts.mw.benzene - 78.11) < 0.1);
    const tdep = pkg.GetTDependentProperty(['vaporPressure', 'heatOfVaporization', 'liquidDensity'], 350, ['benzene']);
    assert.ok(tdep.vaporPressure.benzene > 50000);

    const sp = pkg.CalcSinglePhaseProp(
      ['enthalpy', 'compressibilityFactor', 'fugacityCoefficient', 'activityCoefficient', 'density'],
      'liquid',
      { T_K: 350, P_Pa: 101325, moleFractions: { benzene: 0.5, toluene: 0.5 } }
    );
    assert.ok(Number.isFinite(sp.enthalpy) && Number.isFinite(sp.compressibilityFactor));
    assert.ok(sp.activityCoefficient.benzene > 0 && sp.density > 100);

    const tpProps = pkg.CalcTwoPhaseProp(
      ['kValues', 'vaporFraction', 'surfaceTension'],
      { T_K: 368, P_Pa: 101325, moleFractions: { benzene: 0.5, toluene: 0.5 } }
    );
    assert.ok(tpProps.kValues.benzene > tpProps.kValues.toluene);
    assert.ok(tpProps.surfaceTension > 0);

    const tpFlash = pkg.CalcEquilibrium('TP', { T_K: 368, P_Pa: 101325 }, { moleFractions: { benzene: 0.5, toluene: 0.5 } });
    assert.equal(tpFlash.converged, true);
    assert.ok(tpFlash.vaporFraction > 0 && tpFlash.vaporFraction < 1);

    const bp = pkg.CalcEquilibrium('BubblePoint', { P_Pa: 101325 }, { moleFractions: { benzene: 0.5, toluene: 0.5 } });
    const dp = pkg.CalcEquilibrium('DewPoint', { P_Pa: 101325 }, { moleFractions: { benzene: 0.5, toluene: 0.5 } });
    assert.equal(bp.converged, true);
    assert.equal(dp.converged, true);
    assert.ok(bp.T_K < dp.T_K, `${model}: expected T_bubble < T_dew`);

    const ph = pkg.CalcEquilibrium('PH', { P_Pa: 101325, H_target_kJ_mol: 25 }, { moleFractions: { benzene: 0.5, toluene: 0.5 } });
    assert.equal(ph.converged, true);
    assert.ok(Math.abs(ph.H_error_kJ_mol) < 1e-3);
  }
});

test('B6: CAPE-OPEN CapeUnitOperation calculates all 9 unit types and enforces validation', () => {
  const btFeed = { T_K: 365, P_Pa: 200000, moleFractions: { benzene: 0.5, toluene: 0.5 }, totalMolFlow_mol_s: 100 };
  const gasFeed = { T_K: 300, P_Pa: 500000, moleFractions: { methane: 0.8, ethane: 0.2 }, totalMolFlow_mol_s: 50 };

  const cases = [
    { unitType: 'heater', inlets: { in: btFeed }, parameters: { targetTemp_K: 380 } },
    { unitType: 'cooler', inlets: { in: btFeed }, parameters: { targetTemp_K: 310 } },
    { unitType: 'pump', inlets: { in: { ...btFeed, T_K: 300 } }, parameters: { pressureRise_Pa: 300000 } },
    {
      unitType: 'mixer',
      inlets: {
        in_1: { T_K: 300, P_Pa: 150000, moleFractions: { benzene: 1 }, totalMolFlow_mol_s: 40 },
        in_2: { T_K: 340, P_Pa: 150000, moleFractions: { toluene: 1 }, totalMolFlow_mol_s: 60 },
      },
    },
    { unitType: 'flash', inlets: { in: { ...btFeed, P_Pa: 101325, T_K: 368 } }, parameters: { T_K: 368, P_Pa: 101325 } },
    { unitType: 'cstr', inlets: { in: btFeed }, parameters: { conversion: 0.4, reactant: 'toluene', product: 'benzene', T_K: 380 } },
    { unitType: 'distillation', inlets: { in: { ...btFeed, P_Pa: 101325 } }, parameters: { nStages: 12, feedStage: 6, refluxRatio: 2.0, distillateRate_mol_s: 50 } },
    { unitType: 'compressor', inlets: { in: gasFeed }, parameters: { pressureRatio: 3.0, stages: 2 } },
    { unitType: 'valve', inlets: { in: gasFeed }, parameters: { outletPressure_Pa: 200000 } },
  ];

  for (const tc of cases) {
    const unit = new CapeUnitOperation(tc.unitType);
    assert.ok(unit.GetPorts().length >= 2);
    assert.ok(typeof unit.GetParameters() === 'object');
    assert.equal(unit.Validate({ inlets: {} }).valid, false);

    const res = unit.Calculate({ inlets: tc.inlets, parameters: tc.parameters });
    assert.equal(res.valid, true, `${tc.unitType} should be valid: ${res.report}`);
    assert.equal(res.converged, true, `${tc.unitType} failed to converge: ${res.report}`);
    assert.equal(res.unitType, tc.unitType);
    assert.ok(Object.keys(res.outlets).length >= 1);
    assert.ok(Number.isFinite(res.duty_kW) && Number.isFinite(res.power_kW));
    assert.ok(unit.ProduceReport().includes(tc.unitType));
  }
});

test('B6: CAPE-OPEN manifest (JSON + XML) and all 14 JSON-RPC 2.0 methods + 4 error codes', () => {
  const reg = new CapeOpenRegistry();
  const manifestJson = createCapeOpenManifest('json');
  assert.equal(manifestJson.thermoPackages.length, 5);
  assert.equal(manifestJson.unitOperations.length, 9);
  assert.equal(manifestJson.rpcMethods.length, 14);
  const manifestXml = reg.createCapeOpenManifest('xml');
  assert.ok(manifestXml.startsWith('<?xml') && manifestXml.includes('<CapeOpenManifest'));

  const mat = { T_K: 368, P_Pa: 101325, moleFractions: { benzene: 0.5, toluene: 0.5 }, totalMolFlow_mol_s: 50 };
  const rpcCalls = [
    ['cape.manifest', {}],
    ['ICapeIdentification.GetComponentName', { package: 'PR' }],
    ['ICapeIdentification.GetComponentDescription', { unitType: 'flash' }],
    ['ICapeThermo.GetCompoundList', { package: 'SRK' }],
    ['ICapeThermo.GetCompoundConstant', { package: 'PR', props: ['mw'], compIds: ['water'] }],
    ['ICapeThermo.GetTDependentProperty', { package: 'PR', props: ['psat'], T_K: 373.15, compIds: ['water'] }],
    ['ICapeThermo.CalcSinglePhaseProp', { package: 'NRTL-RK', props: ['gamma', 'enthalpy'], phase: 'liquid', material: mat }],
    ['ICapeThermo.CalcTwoPhaseProp', { package: 'PR', props: ['kValues', 'vaporFraction'], material: mat }],
    ['ICapeThermo.CalcEquilibrium', { package: 'PR', flashType: 'TP', material: mat }],
    ['ICapeUnit.GetPorts', { unitType: 'flash' }],
    ['ICapeUnit.GetParameters', { unitType: 'heater' }],
    ['ICapeUnit.Validate', { unitType: 'heater', inlets: { in: mat } }],
    ['ICapeUnit.Calculate', { unitType: 'heater', inlets: { in: mat }, parameters: { targetTemp_K: 375 } }],
    ['ICapeUnit.ProduceReport', { unitType: 'heater', inlets: { in: mat } }],
  ];

  assert.deepEqual(rpcCalls.map(([m]) => m), [...CAPE_OPEN_RPC_METHODS]);
  for (let i = 0; i < rpcCalls.length; i++) {
    const [method, params] = rpcCalls[i];
    const resp = handleCapeOpenRpc({ jsonrpc: '2.0', id: i + 1, method, params });
    assert.equal(resp.jsonrpc, '2.0');
    assert.equal(resp.id, i + 1);
    assert.ok(!resp.error, `RPC ${method} failed: ${JSON.stringify(resp.error)}`);
    assert.ok(resp.result !== undefined);
  }

  // Exact JSON-RPC 2.0 error codes
  const parseErr = handleCapeOpenRpc('{invalid-json');
  assert.equal(parseErr.error.code, CAPE_OPEN_JSONRPC_ERRORS.PARSE_ERROR);
  assert.equal(parseErr.error.code, -32700);

  const invalidReq = handleCapeOpenRpc({ jsonrpc: '1.0', id: 2, method: 'cape.manifest' });
  assert.equal(invalidReq.error.code, CAPE_OPEN_JSONRPC_ERRORS.INVALID_REQUEST);
  assert.equal(invalidReq.error.code, -32600);

  const notFound = handleCapeOpenRpc({ jsonrpc: '2.0', id: 3, method: 'ICapeUnit.NonExistent' });
  assert.equal(notFound.error.code, CAPE_OPEN_JSONRPC_ERRORS.METHOD_NOT_FOUND);
  assert.equal(notFound.error.code, -32601);

  const invalidParamsPkg = handleCapeOpenRpc({ jsonrpc: '2.0', id: 4, method: 'ICapeThermo.GetCompoundList', params: { package: 'UNKNOWN_PKG' } });
  const invalidParamsUnit = handleCapeOpenRpc({ jsonrpc: '2.0', id: 5, method: 'ICapeUnit.GetPorts', params: { unitType: 'alien_unit' } });
  assert.equal(invalidParamsPkg.error.code, CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS);
  assert.equal(invalidParamsPkg.error.code, -32602);
  assert.equal(invalidParamsUnit.error.code, -32602);
});

// ============================================================================
// B8: Heavy Recycle Convergence (1-Node Self-Loop + 18-Unit 3-SCC Plant)
// ============================================================================

test('B8: 1-node self-loop is classified cyclic and converged by solveFlowsheet', () => {
  const selfLoopFlowsheet = {
    nodes: [
      {
        id: 'R-SELF',
        type: 'mixer_reactor',
        domain: 'petroleum',
        solve(inputs) {
          const fresh = inputs.fresh || { T_K: 320, P_Pa: 2e5, m_dot_kg_s: 10, comp: { benzene: 0.5, toluene: 0.5 } };
          const rec = inputs.rec || { T_K: 320, P_Pa: 2e5, m_dot_kg_s: 0, comp: { benzene: 0.5, toluene: 0.5 } };
          const mTotal = fresh.m_dot_kg_s + rec.m_dot_kg_s;
          const benzMass = fresh.m_dot_kg_s * (fresh.comp.benzene || 0) + rec.m_dot_kg_s * (rec.comp.benzene || 0);
          const tolMass = fresh.m_dot_kg_s * (fresh.comp.toluene || 0) + rec.m_dot_kg_s * (rec.comp.toluene || 0);
          const comp = { benzene: benzMass / mTotal, toluene: tolMass / mTotal };
          const T_mix = (fresh.m_dot_kg_s * fresh.T_K + rec.m_dot_kg_s * rec.T_K) / mTotal;
          return {
            outlets: {
              prod: { T_K: T_mix, P_Pa: 2e5, m_dot_kg_s: mTotal * 0.7, comp, phase: 'liquid' },
              rec: { T_K: T_mix + 5, P_Pa: 2e5, m_dot_kg_s: mTotal * 0.3, comp, phase: 'liquid' },
            },
            duty_kW: 0,
            power_kW: 0,
          };
        },
      },
    ],
    edges: [
      {
        id: 'E-SELF',
        from: 'R-SELF',
        fromPort: 'rec',
        to: 'R-SELF',
        toPort: 'rec',
        initialGuess: { T_K: 325, P_Pa: 2e5, m_dot_kg_s: 2, comp: { benzene: 0.5, toluene: 0.5 }, phase: 'liquid' },
      },
    ],
    feeds: {
      'R-SELF:fresh': { T_K: 320, P_Pa: 2e5, m_dot_kg_s: 10, comp: { benzene: 0.5, toluene: 0.5 }, phase: 'liquid' },
    },
  };

  const sccRes = findSCCs(selfLoopFlowsheet.nodes, selfLoopFlowsheet.edges);
  assert.equal(sccRes.selfLoops.has('R-SELF'), true);
  assert.equal(sccRes.cyclicSccs.length, 1);

  const tears = selectTearStreams(selfLoopFlowsheet.nodes, selfLoopFlowsheet.edges);
  assert.equal(tears.tearEdges.length, 1);
  assert.equal(tears.tearEdges[0].id, 'E-SELF');

  const solved = solveFlowsheet(selfLoopFlowsheet, { method: 'auto', tolerance: 1e-8 });
  assert.equal(solved.converged, true);
  assert.notEqual(solved.activeMethod, 'acyclic');
  assert.ok(solved.relativeMassError < 1e-8);
  // Analytical recycle fixed point: R = 0.3 * (10 + R) => R = 30/7 ≈ 4.2857 kg/s, prod = 10 kg/s
  assert.ok(Math.abs(solved.edges['E-SELF'].m_dot_kg_s - 30 / 7) < 1e-6);
});

test('B8: andersonStep and scaled broydenStep converge ill-scaled fixed-point systems', () => {
  const scales = [350, 1e5, 0.01];
  const gFn = (x) => [
    0.4 * x[0] + 210,
    0.35 * x[1] + 6.5e4,
    0.3 * x[2] + 0.007,
  ];
  // Exact fixed point: [350, 100000, 0.01]
  let xa = [300, 50000, 0.002];
  const aState = {};
  for (let i = 0; i < 15; i++) {
    const ga = gFn(xa);
    xa = andersonStep(xa, ga, aState, { scales, andersonDepth: 5 }).xNext;
  }
  assert.ok(Math.abs(xa[0] - 350) < 1e-6);
  assert.ok(Math.abs(xa[1] - 1e5) < 1e-2);
  assert.ok(Math.abs(xa[2] - 0.01) < 1e-9);

  let xb = [300, 50000, 0.002];
  const bState = {};
  for (let i = 0; i < 15; i++) {
    const gb = gFn(xb);
    const f = gb.map((v, k) => v - xb[k]);
    xb = broydenStep(xb, f, bState, { scales }).xNext;
  }
  assert.ok(Math.abs(xb[0] - 350) < 1e-6);
  assert.ok(Math.abs(xb[1] - 1e5) < 1e-2);
  assert.ok(Math.abs(xb[2] - 0.01) < 1e-9);
});

test('B8: buildHeavyRecyclePlant converges across auto/anderson/broyden/wegstein/direct with mass & energy conservation', () => {
  const template = buildHeavyRecyclePlant();
  assert.equal(template.nodes.length, 18);
  const sccRes = findSCCs(template.nodes, template.edges);
  assert.equal(sccRes.cyclicSccs.length, 3);
  const tearRes = selectTearStreams(template.nodes, template.edges);
  assert.equal(tearRes.tearEdges.length, 6);

  for (const method of ['auto', 'anderson', 'broyden', 'wegstein', 'direct']) {
    const res = solveFlowsheet(buildHeavyRecyclePlant(), {
      method,
      tolerance: 1e-8,
      maxIterations: 200,
    });
    assert.equal(res.converged, true, `Heavy recycle plant failed to converge with ${method}: residual=${res.finalResidual}`);
    assert.equal(res.sccResults.length, 3);
    assert.ok(res.finalResidual < 1e-8, `${method} residual=${res.finalResidual}`);
    assert.ok(res.relativeMassError < 1e-6, `${method} massErr=${res.relativeMassError}`);
    assert.ok(res.energyBalance.relativeEnergyError < 1e-6, `${method} energyErr=${res.energyBalance.relativeEnergyError}`);
    for (const [comp, bal] of Object.entries(res.componentBalance)) {
      assert.ok(Number.isFinite(bal.in_kg_s) && Number.isFinite(bal.out_kg_s), `${method} non-finite ${comp}`);
      assert.ok(Number.isFinite(bal.relativeError), `${method} non-finite relErr for ${comp}`);
    }
    // Reactive plant generates benzene from toluene/n_hexane while conserving total mass & energy
    assert.ok(res.componentBalance.benzene.out_kg_s > res.componentBalance.benzene.in_kg_s);
  }
});

// ============================================================================
// B1, B7, B9: public/flowsheet_editor.html UI IDs, vm.Script, & connCounter Fix
// ============================================================================

test('B1/B7/B9: flowsheet_editor.html has required UI IDs, valid JS syntax, and fixed connCounter logic', () => {
  const htmlPath = path.join(ROOT, 'public', 'flowsheet_editor.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  const requiredIds = [
    // B1 dynamic controls + transient chart
    'dynControls',
    'dynDt',
    'dynTFinal',
    'dynDistUnit',
    'dynDistDeltaT',
    'dynDistTime',
    'btnRunDynamic',
    'dynPanel',
    'dynResultsBody',
    'dynChartUnitFilter',
    // B7 case management & What-If compare modal
    'caseSelect',
    'btnSaveCase',
    'btnLoadCase',
    'btnNewCase',
    'btnDeleteCase',
    'btnCompareCases',
    'compare-modal',
    'compare-case-list',
    'compare-table-wrap',
    // B9 AI build domain selector
    'ai-build-domain',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing UI element id="${id}" in flowsheet_editor.html`);
  }

  // Inline JS compiles cleanly under vm.Script and script/style tags are balanced
  const styleBlocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)];
  for (const m of styleBlocks) {
    assert.ok(!m[1].includes('<script'), 'Found <script> inside <style>');
  }
  const openScripts = (html.match(/<script\b/gi) || []).length;
  const closeScripts = (html.match(/<\/script>/gi) || []).length;
  assert.equal(openScripts, closeScripts);

  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1);
  for (const s of scripts) {
    const attrs = s[1] || '';
    const code = s[2] || '';
    if (!attrs.includes('src=') && !attrs.includes('type="module"')) {
      assert.doesNotThrow(() => new vm.Script(code));
    }
  }

  // Verify btnLoadCase connCounter fix prevents duplicate S-<n> IDs on sparse connections
  assert.match(html, /state\.connCounter\s*=\s*Math\.max\(\s*0\s*,\s*\.\.\.state\.connections\.map/);
  const computeConnCounter = (connections) =>
    Math.max(
      0,
      ...connections.map((cn) => {
        const m = /^S-(\d+)$/.exec(String(cn.id || ''));
        return m ? Number(m[1]) : 0;
      })
    );
  const sparseConns = [{ id: 'S-2' }, { id: 'S-7' }, { id: 'CUSTOM-1' }];
  const nextCounter = computeConnCounter(sparseConns) + 1;
  assert.equal(nextCounter, 8);
  assert.ok(!sparseConns.some((c) => c.id === `S-${nextCounter}`));
});

// ============================================================================
// HTTP Integration Verification against live server.mjs (B1, B2, B4, B5, B6, B7, B8, B9)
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

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return await r.json();
    } catch {
      // retry until server listens
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

test('HTTP Integration: live server.mjs verifies B1, B2, B4, B5, B6, B7, B8, B9 end-to-end', async (t) => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => { stderrBuf += chunk.toString(); });

  t.after(() => {
    if (!child.killed) {
      child.kill();
    }
  });

  const health = await waitForHealth(baseUrl).catch((err) => {
    throw new Error(`${err.message}\nserver stderr:\n${stderrBuf}`);
  });
  assert.equal(health.status, 'ok');

  // B5: MESH Distillation GET & POST + validation
  {
    const r = await fetch(`${baseUrl}/api/distillation/mesh?system=ethanol_water`);
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.converged, true);
    assert.ok(d.distillate.composition.ethanol > 0.75, `Got ethanol=${d.distillate.composition.ethanol}`);
    assert.equal(d.distillate.flow_mol_s, 4.5);
    assert.equal('benzene' in d.distillate.composition, false);

    const rPost = await fetch(`${baseUrl}/api/distillation/mesh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thermoModel: 'PR',
        nStages: 14,
        feedStage: 7,
        refluxRatio: 2.2,
        feedRate_mol_s: 80,
        feedComposition: { benzene: 0.5, toluene: 0.5 },
        distillateRate_mol_s: 40,
      }),
    });
    assert.equal(rPost.status, 200);
    const dPost = await rPost.json();
    assert.equal(dPost.converged, true);
    assert.ok(dPost.distillate.composition.benzene > 0.9);

    const rBad = await fetch(`${baseUrl}/api/distillation/mesh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ feedComposition: {} }),
    });
    assert.equal(rBad.status, 400);

    const rGetBogusEos = await fetch(`${baseUrl}/api/distillation/mesh?model=BOGUS_EOS`);
    assert.equal(rGetBogusEos.status, 400);

    const rPostBogusEos = await fetch(`${baseUrl}/api/distillation/mesh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thermoModel: 'BOGUS_EOS',
        feedRate_mol_s: 80,
        feedComposition: { benzene: 0.5, toluene: 0.5 },
        distillateRate_mol_s: 40,
      }),
    });
    assert.equal(rPostBogusEos.status, 400);
  }

  // B2: Thermo components & petroleum assay GET/POST
  {
    const rComp = await fetch(`${baseUrl}/api/thermo/components`);
    assert.equal(rComp.status, 200);
    const dComp = await rComp.json();
    assert.ok(dComp.count >= 55 && Array.isArray(dComp.components));

    const rAssayGet = await fetch(`${baseUrl}/api/thermo/assay?nCuts=6`);
    assert.equal(rAssayGet.status, 200);
    const dAssayGet = await rAssayGet.json();
    assert.equal(dAssayGet.pseudoComponents.length, 6);

    const rAssayBad = await fetch(`${baseUrl}/api/thermo/assay?nCuts=999`);
    assert.equal(rAssayBad.status, 400);

    const rAssayPost = await fetch(`${baseUrl}/api/thermo/assay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'HTTP Crude',
        sgBulk: 0.855,
        nCuts: 4,
        register: true,
        prefix: 'HTTP_TEST_',
        d86_C: sampleD86CurveC(),
      }),
    });
    assert.equal(rAssayPost.status, 200);
    const dAssayPost = await rAssayPost.json();
    assert.equal(dAssayPost.pseudoComponents.length, 4);
    assert.deepEqual(dAssayPost.registered, ['HTTP_TEST_PC-1', 'HTTP_TEST_PC-2', 'HTTP_TEST_PC-3', 'HTTP_TEST_PC-4']);

    const rCompAfter = await fetch(`${baseUrl}/api/thermo/components`);
    const dCompAfter = await rCompAfter.json();
    assert.ok(dCompAfter.components.includes('HTTP_TEST_PC-1'));

    const rActPost = await fetch(`${baseUrl}/api/thermo/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'UNIQUAC', T_K: 340, composition: { ethanol: 0.3, water: 0.7, toluene: 0 } }),
    });
    assert.equal(rActPost.status, 200);
    const dActPost = await rActPost.json();
    assert.equal(dActPost.model, 'UNIQUAC');
    assert.equal(dActPost.gamma.toluene, 1.0);
    assert.ok(Number.isFinite(dActPost.gamma.ethanol) && dActPost.gamma.ethanol > 0);

    const rActGetBogusModel = await fetch(`${baseUrl}/api/thermo/activity?model=BOGUS`);
    assert.equal(rActGetBogusModel.status, 400);
    const rActGetNegComp = await fetch(`${baseUrl}/api/thermo/activity?comp=ethanol:-0.5,water:1.5`);
    assert.equal(rActGetNegComp.status, 400);

    const rActPostBogusModel = await fetch(`${baseUrl}/api/thermo/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'BOGUS', T_K: 340, composition: { ethanol: 0.5, water: 0.5 } }),
    });
    assert.equal(rActPostBogusModel.status, 400);

    const rActPostNegComp = await fetch(`${baseUrl}/api/thermo/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'NRTL', T_K: 340, composition: { ethanol: -0.5, water: 1.5 } }),
    });
    assert.equal(rActPostNegComp.status, 400);
  }

  // B1: Dynamic flowsheet with top-level dt/tFinal/disturbances + 400 validation
  {
    const rDyn = await fetch(`${baseUrl}/api/dynamics/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        units: [
          { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
          { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 80, pressure: 2 } },
          { id: 'R-1', type: 'cstr', properties: { flowRate: 10, temp: 110, pressure: 4 } },
        ],
        connections: [
          { id: 'S-1', from: 'F-1', to: 'HX-1' },
          { id: 'S-2', from: 'HX-1', to: 'R-1' },
        ],
        dt: 1,
        tFinal: 20,
        disturbances: [{ unitId: 'HX-1', atTime_s: 5, deltaTemp_C: 40 }],
      }),
    });
    assert.equal(rDyn.status, 200);
    const dDyn = await rDyn.json();
    assert.equal(dDyn.steps, 20);
    assert.equal(dDyn.dt, 1);
    assert.ok(dDyn.units['HX-1'].T_C.at(-1) > 100);

    const rDynBad = await fetch(`${baseUrl}/api/dynamics/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: [{ id: 'F-1', type: 'feed' }], dt: -1 }),
    });
    assert.equal(rDynBad.status, 400);
  }

  // B4: Equipment sizing endpoint for compressor, pipe, valve
  {
    for (const [ep, expectedEquip] of [
      ['compressor', 'compressor'],
      ['pipe', 'pipe'],
      ['valve', 'control_valve'],
    ]) {
      const r = await fetch(`${baseUrl}/api/size/${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowRate: 10, temp: 25, pressure: 2 }),
      });
      assert.equal(r.status, 200);
      const d = await r.json();
      assert.equal(d.equipment, expectedEquip);
      assert.ok(d.installedCost_USD > 0);
    }
  }

  // B6: CAPE-OPEN HTTP endpoints (manifest, rpc, thermo, unit)
  {
    const rManJson = await fetch(`${baseUrl}/api/cape-open/manifest`);
    assert.equal(rManJson.status, 200);
    const dMan = await rManJson.json();
    assert.equal(dMan.thermoPackages.length, 5);
    assert.equal(dMan.unitOperations.length, 9);

    const rManXml = await fetch(`${baseUrl}/api/cape-open/manifest?format=xml`);
    assert.equal(rManXml.status, 200);
    assert.ok((rManXml.headers.get('content-type') || '').includes('xml'));
    const xmlBody = await rManXml.text();
    assert.ok(xmlBody.includes('<CapeOpenManifest'));

    const rRpcOk = await fetch(`${baseUrl}/api/cape-open/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'ICapeThermo.CalcEquilibrium',
        params: {
          package: 'PR',
          flashType: 'TP',
          T_K: 368,
          P_Pa: 101325,
          composition: { benzene: 0.5, toluene: 0.5 },
        },
      }),
    });
    assert.equal(rRpcOk.status, 200);
    const dRpcOk = await rRpcOk.json();
    assert.equal(dRpcOk.result.converged, true);

    const rRpcParseErr = await fetch(`${baseUrl}/api/cape-open/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    const dParseErr = await rRpcParseErr.json();
    assert.equal(dParseErr.error.code, -32700);

    const rThermo = await fetch(`${baseUrl}/api/cape-open/thermo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        package: 'NRTL-RK',
        operation: 'single_phase',
        props: ['gamma', 'enthalpy'],
        phase: 'liquid',
        T_K: 340,
        P_Pa: 101325,
        composition: { ethanol: 0.3, water: 0.7 },
      }),
    });
    assert.equal(rThermo.status, 200);
    const dThermo = await rThermo.json();
    assert.ok(dThermo.gamma.ethanol > 1.0);

    const rThermoBad = await fetch(`${baseUrl}/api/cape-open/thermo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'bad_op' }),
    });
    assert.equal(rThermoBad.status, 400);

    const rUnit = await fetch(`${baseUrl}/api/cape-open/unit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        unitType: 'flash',
        inlets: {
          in: { T_K: 368, P_Pa: 101325, moleFractions: { benzene: 0.5, toluene: 0.5 }, totalMolFlow_mol_s: 100 },
        },
        parameters: { T_K: 368, P_Pa: 101325 },
      }),
    });
    assert.equal(rUnit.status, 200);
    const dUnit = await rUnit.json();
    assert.equal(dUnit.valid, true);
    assert.equal(dUnit.converged, true);

    const rUnitBad = await fetch(`${baseUrl}/api/cape-open/unit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitType: 'nonexistent', inlets: {} }),
    });
    assert.equal(rUnitBad.status, 400);

    const rUnitBadThermo = await fetch(`${baseUrl}/api/cape-open/unit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        unitType: 'flash',
        inlets: {
          in: { T_K: 368, P_Pa: 101325, moleFractions: { benzene: 0.5, toluene: 0.5 }, totalMolFlow_mol_s: 100 },
        },
        parameters: { thermoModel: 'NONEXISTENT_MODEL' },
      }),
    });
    assert.equal(rUnitBadThermo.status, 400);
  }

  // B7: /api/cases CRUD (GET, POST, DELETE, 404, malformed URI -> 400) & /api/solve/flowsheet
  {
    const rList = await fetch(`${baseUrl}/api/cases`);
    assert.equal(rList.status, 200);
    const dList = await rList.json();
    assert.ok(dList.count >= 1);

    const casePayload = {
      name: 'HTTP Test Case',
      units: [
        { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
        { id: 'F-2', type: 'feed', properties: { flowRate: 5, temp: 45, pressure: 2 } },
        { id: 'M-1', type: 'mixer', properties: { flowRate: 15, temp: 30, pressure: 2 } },
        { id: 'D-1', type: 'distillation', properties: { flowRate: 15, temp: 90, pressure: 1.5 } },
        { id: 'P-1', type: 'product', properties: { flowRate: 7.5, temp: 78, pressure: 1.5 } },
        { id: 'P-2', type: 'product', properties: { flowRate: 7.5, temp: 100, pressure: 1.5 } },
      ],
      connections: [
        { id: 'S-1', from: 'F-1', to: 'M-1' },
        { id: 'S-2', from: 'F-2', to: 'M-1' },
        { id: 'S-3', from: 'M-1', to: 'D-1' },
        { id: 'S-4', from: 'D-1', to: 'P-1' },
        { id: 'S-5', from: 'D-1', to: 'P-2' },
      ],
    };

    const rSaveBad = await fetch(`${baseUrl}/api/cases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '   ', units: [] }),
    });
    assert.equal(rSaveBad.status, 400);

    const rSave = await fetch(`${baseUrl}/api/cases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(casePayload),
    });
    assert.equal(rSave.status, 200);

    const rDel = await fetch(`${baseUrl}/api/cases/${encodeURIComponent('HTTP Test Case')}`, { method: 'DELETE' });
    assert.equal(rDel.status, 200);
    const rDelAgain = await fetch(`${baseUrl}/api/cases/${encodeURIComponent('HTTP Test Case')}`, { method: 'DELETE' });
    assert.equal(rDelAgain.status, 404);
    const rBadUri = await fetch(`${baseUrl}/api/cases/%E0%A4%A`, { method: 'DELETE' });
    assert.equal(rBadUri.status, 400);

    // Editor flowsheet solve with multi-inlet mixer & multi-outlet distillation
    const rSolve = await fetch(`${baseUrl}/api/solve/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: casePayload.units, connections: casePayload.connections }),
    });
    assert.equal(rSolve.status, 200);
    const dSolve = await rSolve.json();
    assert.equal(dSolve.converged, true);
    assert.ok(dSolve.balances.relativeMassError < 1e-6, `Mass error=${dSolve.balances.relativeMassError}`);
    assert.ok(Math.abs(dSolve.balances.totalMassIn_kg_s - 15) < 1e-6);
    assert.ok(Math.abs(dSolve.balances.totalMassOut_kg_s - 15) < 1e-6);

    // Editor flowsheet solve WITH a recycle loop
    const rSolveRec = await fetch(`${baseUrl}/api/solve/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        units: [
          { id: 'F-1', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
          { id: 'M-1', type: 'mixer', properties: { flowRate: 10, temp: 30, pressure: 2 } },
          { id: 'HX-1', type: 'hx', properties: { flowRate: 10, temp: 90, pressure: 2 } },
          { id: 'D-1', type: 'distillation', properties: { flowRate: 10, temp: 95, pressure: 1.5 } },
          { id: 'P-1', type: 'product', properties: { flowRate: 10, temp: 80, pressure: 1.5 } },
        ],
        connections: [
          { id: 'S-1', from: 'F-1', to: 'M-1' },
          { id: 'S-2', from: 'M-1', to: 'HX-1' },
          { id: 'S-3', from: 'HX-1', to: 'D-1' },
          { id: 'S-4', from: 'D-1', to: 'P-1' },
          { id: 'S-5', from: 'D-1', to: 'M-1' }, // recycle back-edge
        ],
      }),
    });
    assert.equal(rSolveRec.status, 200);
    const dSolveRec = await rSolveRec.json();
    assert.equal(dSolveRec.converged, true);
    assert.ok(dSolveRec.tearStreams.length >= 1);
    assert.ok(dSolveRec.balances.relativeMassError < 1e-6, `Recycle mass error=${dSolveRec.balances.relativeMassError}`);
    assert.ok(Math.abs(dSolveRec.balances.totalMassOut_kg_s - 10) < 1e-6);

    const rSolveBad = await fetch(`${baseUrl}/api/solve/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: [], connections: [] }),
    });
    assert.equal(rSolveBad.status, 400);

    const rSolveBogusMethod = await fetch(`${baseUrl}/api/solve/flowsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        units: casePayload.units,
        connections: casePayload.connections,
        options: { method: 'bogus_method' },
      }),
    });
    assert.equal(rSolveBogusMethod.status, 400);
  }

  // B8 & B9: /api/asura2/flowsheet + /api/ai/build regression checks
  {
    const rAsura = await fetch(`${baseUrl}/api/asura2/flowsheet?method=auto`);
    assert.equal(rAsura.status, 200);
    const dAsura = await rAsura.json();
    assert.equal(dAsura.converged, true);

    const rAiBuild = await fetch(`${baseUrl}/api/ai/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'green hydrogen PEM electrolyzer plant', domain: 'renewable' }),
    });
    assert.equal(rAiBuild.status, 200);
    const dAiBuild = await rAiBuild.json();
    assert.equal(dAiBuild.domain, 'renewable');
    assert.ok(Array.isArray(dAiBuild.units));
    if (dAiBuild.source === 'ai') {
      assert.ok(dAiBuild.units.length >= 2);
    } else {
      assert.equal(dAiBuild.source, 'local-rules');
    }
  }
});
