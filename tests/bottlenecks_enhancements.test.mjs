import test from 'node:test';
import assert from 'node:assert/strict';

import { nrtlActivityCoefficients } from '../src/plugins/thermo/nrtl.mjs';
import { unifacActivityCoefficients } from '../src/plugins/thermo/unifac.mjs';
import { activityCoeff } from '../src/plugins/thermo/activity.mjs';
import { runFlowsheetTransient } from '../src/dynamics/dynamic_flowsheet.mjs';
import { sizeDistillationColumn, sizeHeatExchanger, sizePump, sizeVessel, sizeEquipment } from '../src/sizing/equipment_sizing.mjs';
import { componentData, psatPa, listComponents } from '../src/thermo.mjs';

test('Phase 1: NRTL captures ethanol-water non-ideality and benzene-toluene near-ideality', () => {
  const ew = nrtlActivityCoefficients({ ethanol: 0.2, water: 0.8 }, 351.15);
  assert.equal(ew.model, 'NRTL');
  assert.ok(ew.gamma.ethanol > 1.5, `Expected gamma_ethanol > 1.5, got ${ew.gamma.ethanol}`);
  assert.ok(ew.gamma.water > 1.0, `Expected gamma_water > 1.0, got ${ew.gamma.water}`);
  assert.ok(Number.isFinite(ew.ln_gamma.ethanol));

  const bt = nrtlActivityCoefficients({ benzene: 0.5, toluene: 0.5 }, 360);
  assert.ok(Math.abs(bt.gamma.benzene - 1.0) < 0.05, `Expected benzene/toluene near-ideal, got ${bt.gamma.benzene}`);
});

test('Phase 1: UNIFAC group-contribution computes finite positive activity coefficients', async () => {
  const res = unifacActivityCoefficients({ ethanol: 0.3, water: 0.7 }, 340);
  assert.equal(res.model, 'UNIFAC');
  assert.ok(res.gamma.ethanol > 1.2, `Expected UNIFAC gamma_ethanol > 1.2, got ${res.gamma.ethanol}`);
  assert.ok(res.gamma.water > 1.0 && Number.isFinite(res.gamma.water));

  const unified = await activityCoeff({ acetone: 0.4, water: 0.6 }, 320, 'UNIFAC');
  assert.equal(unified.model, 'UNIFAC');
  assert.ok(unified.gamma.acetone > 1.0);
});

test('Phase 2: Dynamic flowsheet transient RK4 integrates thermal holdup & CSTR conversion', () => {
  const units = [
    { id: 'F-101', type: 'feed', properties: { flowRate: 10, temp: 25, pressure: 2 } },
    { id: 'HX-101', type: 'hx', properties: { flowRate: 10, temp: 90, pressure: 2 } },
    { id: 'R-101', type: 'cstr', properties: { flowRate: 10, temp: 120, pressure: 4 } },
    { id: 'P-101', type: 'product', properties: { flowRate: 10, temp: 120, pressure: 2 } },
  ];
  const connections = [
    { id: 'S-1', from: 'F-101', to: 'HX-101' },
    { id: 'S-2', from: 'HX-101', to: 'R-101' },
    { id: 'S-3', from: 'R-101', to: 'P-101' },
  ];
  const res = runFlowsheetTransient(units, connections, { dt: 1, tFinal: 40 });
  assert.equal(res.steps, 40);
  assert.equal(res.times.length, 41);
  assert.ok(res.units['R-101'].T_C.length === 41);
  const finalConv = res.units['R-101'].conversion.at(-1);
  assert.ok(finalConv >= 0 && finalConv <= 1, `Conversion out of [0,1]: ${finalConv}`);
  assert.ok(res.units['P-101'].flowRate.at(-1) > 0);
});

test('Phase 4: Expanded component database contains industrial hydrocarbons & solvents', () => {
  const comps = listComponents();
  assert.ok(comps.length >= 55, `Expected >= 55 components, got ${comps.length}`);
  for (const name of ['n_decane', 'o_xylene', 'dmso', 'isopropyl_alcohol', 'pyridine', 'sulfur_dioxide']) {
    const d = componentData(name);
    assert.ok(d.mw > 10 && d.tc > 100 && d.pc > 1e5, `Invalid properties for ${name}`);
    const p = psatPa(name, d.tb);
    assert.ok(p > 50000 && p < 200000, `Expected psat near 1 atm at Tb for ${name}, got ${p}`);
  }
});

test('Phase 5: Equipment sizing correlations return valid dimensions & CAPEX', () => {
  const col = sizeDistillationColumn({ vaporFlow_kg_s: 6, nStages: 20 });
  assert.ok(col.diameter_m > 0.3 && col.height_m > 10 && col.installedCost_USD > col.bareCost_USD);

  const hx = sizeHeatExchanger({ duty_kW: 800, deltaT_lm_C: 25 });
  assert.ok(hx.area_m2 > 10 && hx.tubeCount >= 8 && hx.installedCost_USD > 0);

  const pump = sizePump({ flowRate_kg_s: 12, deltaP_bar: 4 });
  assert.ok(pump.shaftPower_kW > pump.hydraulicPower_kW && pump.head_m > 10);

  const vessel = sizeVessel({ flowRate_kg_s: 10, residenceTime_s: 300, pressure_bar: 5 });
  assert.ok(vessel.volume_m3 > 1 && vessel.wallThickness_mm >= 6);

  assert.equal(sizeEquipment('distillation', { flowRate: 5 }).equipment, 'distillation_column');
  assert.equal(sizeEquipment('hx', { duty_kW: 400 }).equipment, 'heat_exchanger');
});
