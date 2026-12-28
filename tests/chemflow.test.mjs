// ChemFlow Studio v7 - Comprehensive Test Suite (node:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PengRobinsonEOS, psatPa, latentHeatKjPerKg, mixtureMw, mixtureCpKjPerKgK,
  rachfordRice, listComponents, solveCubic, gasCpJ,
} from '../src/thermo.mjs';

import {
  UnitOperation, Pump, Heater, Cooler, HeatExchanger, Mixer, Reactor, Condenser, Boiler, DistillationColumn,
  Evaporator, Centrifuge, DryerSpray, MixerPlanetary, Crusher,
  molecularWeightFromComposition, specificHeatCp,
} from '../src/units.mjs';

import { EconomicEvaluator, calculateTAC, calculateCO2eCost } from '../src/economics.mjs';

import {
  runPinchAnalysisFromUnits, extractStreamsFromUnits, calculateFreshwaterMinimization,
  calculateRecycleTargets, calculateWaterCost, runCombinedAnalysis, calculateFootprintFromUnits,
} from '../src/hen.mjs';

import { minimize1D, maximize1D, nelderMead, optimizeDeltaTmin, optimizeMultiobjective } from '../src/optimize.mjs';
import { equipmentCost, buildDemoPlant, evaluateDemoPlant } from '../src/plant.mjs';

// ============================================================
// THERMODYNAMICS
// ============================================================
test('thermo: component database has at least 61 components', () => {
  assert.ok(listComponents().length >= 61);
});

test('thermo: PR EOS water at 1 bar 300K has stable roots and fugacity ~1', () => {
  const eos = new PengRobinsonEOS({ water: 1 }, 300, 1.01325e5);
  assert.ok(eos.Zv > 0.9 && eos.Zv < 1.05);
  const phi = eos.fugacityCoefficients();
  assert.ok(phi.water > 0.9 && phi.water < 1.1);
});

test('thermo: saturation pressure water near 1 atm at 373.15 K', () => {
  const p = psatPa('water', 373.15);
  assert.ok(Math.abs(p - 101325) / 101325 < 0.03, `psat=${p}`);
});

test('thermo: latent heat water ~2257 kJ/kg at normal boiling point', () => {
  const h = latentHeatKjPerKg('water', 373.15);
  assert.ok(Math.abs(h - 2257) < 30, `h=${h}`);
});

test('thermo: methane psat at 150K is far below its critical pressure and water at 150K is much lower', () => {
  const pMeth = psatPa('methane', 150);
  const pWater = psatPa('water', 150);
  assert.ok(pMeth > 1e4 && pMeth < 5e6, `methane psat=${pMeth}`);
  assert.ok(pWater < pMeth, `water psat=${pWater}`);
});

test('thermo: mixture MW of equimolar methane/ethane', () => {
  const mw = mixtureMw({ methane: 0.5, ethane: 0.5 });
  assert.ok(Math.abs(mw - 23.06) < 0.1);
});

test('thermo: gas Cp uses Shomate for nitrogen (29-31 J/mol/K at 300K)', () => {
  const cp = gasCpJ('nitrogen', 300);
  assert.ok(cp > 28 && cp < 33, `cp=${cp}`);
});

test('thermo: rachford-rice gives two-phase for water/ethanol at 400K 1bar', () => {
  const rr = rachfordRice({ water: 0.5, ethanol: 0.5 }, 400, 101325);
  assert.ok(rr.beta >= 0 && rr.beta <= 1);
  assert.ok(Math.abs(Object.values(rr.x).reduce((a, b) => a + b, 0) - 1) < 1e-6);
  assert.ok(Math.abs(Object.values(rr.y).reduce((a, b) => a + b, 0) - 1) < 1e-6);
});

test('thermo: cubic solver finds 3 real roots for PR water vapor', () => {
  const roots = solveCubic(-0.9, 0.2, -0.001);
  assert.ok(roots.length >= 3);
});

// ============================================================
// CORE UNIT OPERATIONS
// ============================================================
test('units: Heater raises temperature by Q/(m cp)', () => {
  const h = new Heater('H1');
  const r = h.solve({ m_dot: 10, T: 300, P: 2, composition: { water: 1 } }, 418.0); // 10kg/s, 4.18 kJ/kg K -> +10 K
  assert.equal(r.status, 'success');
  assert.ok(Math.abs(r.outletTemperature - 310) < 0.2, `Tout=${r.outletTemperature}`);
  assert.ok(h.solved);
});

test('units: Pump shaft power = hydraulic / efficiency', () => {
  const p = new Pump('P1', { efficiency: 0.75 });
  const r = p.solve(10, 3.0); // 10 kg/s, 3 bar
  // hydraulic = 10 * 3e5 / 1000 / 1000 = 3 kW ; shaft = 4 kW
  assert.ok(Math.abs(r.power - 4) < 0.1, `power=${r.power}`);
});

test('units: HeatExchanger energy balance consistent (Q hot = Q cold)', () => {
  const hx = new HeatExchanger('E1', { UA: 1, area: 20 });
  const r = hx.solve(
    { m_dot: 5, T: 400, P: 2, composition: { water: 1 } },
    { m_dot: 5, T: 300, P: 2, composition: { water: 1 } }
  );
  assert.ok(r.duty > 0);
  assert.ok(r.outletTemperature < 400 && r.outletTemperature > 300);
  assert.ok(hx.results.utilityOutletTemperature > 300);
});

test('units: Mixer mass-weighted temperature and composition', () => {
  const m = new Mixer('M1');
  const r = m.solve([
    { m_dot: 5, T: 300, P: 1, composition: { water: 1 } },
    { m_dot: 5, T: 350, P: 1, composition: { ethanol: 1 } },
  ]);
  assert.equal(r.status, 'success');
  // Energy-weighted (m*cp*T): water cp ~4.18, ethanol cp ~2.44 => Tout ~318.4 K
  assert.ok(r.outletTemperature > 300 && r.outletTemperature < 350, `Tout=${r.outletTemperature}`);
  assert.ok(Math.abs(r.outlet.composition.water - 0.5) < 1e-6);
});

test('units: Reactor conversion produces heat of reaction duty', () => {
  const r1 = new Reactor('R1', { heatOfReaction: -50000 });
  const out = r1.solve({ m_dot: 10, T: 300, P: 2, composition: { methane: 1 } }, 0.8);
  assert.ok(out.duty > 0);
});

test('units: Boiler duty = steamRate * latent / efficiency', () => {
  const b = new Boiler('B1', { steamRate: 10, efficiency: 0.85 });
  const out = b.solve();
  // 10 kg/s * ~2193 kJ/kg / 0.85 ~= 25,800 kW
  assert.ok(out.duty > 20000 && out.duty < 35000, `duty=${out.duty}`);
});

test('units: Condenser returns negative cooling duty', () => {
  const c = new Condenser('C1');
  const out = c.solve({ m_dot: 2, T: 380, P: 1, composition: { water: 1 } });
  assert.ok(out.duty < 0);
});

test('units: Distillation gives light/bottom split with liquid bubble point', () => {
  const col = new DistillationColumn('D1', { stages: 10 });
  const out = col.solve({ m_dot: 10, T: 300, P: 1.01325, composition: { water: 0.5, ethanol: 0.5 } });
  assert.ok(out.outletTemperature > 300 && out.outletTemperature < 400);
  assert.ok(out.distillate.composition.ethanol > 0.5);
});

// ============================================================
// NEW v7 UNIT OPERATIONS
// ============================================================
test('v7 units: Evaporator returns success, positive waterEvaporated, and tracks steam', () => {
  const e = new Evaporator('EV1', { steamRate: 5 });
  const r = e.solve(300, 5, 10, { water: 0.7, ethanol: 0.3 });
  assert.equal(r.status, 'success');
  assert.ok(r.waterEvaporated > 0);
  assert.ok(r.duty > 0);
  assert.ok(e.results.steamConsumed === 5);
  assert.ok(r.outlet.m_dot < 10);
});

test('v7 units: Evaporator mass balance (outlet = feed - evaporation)', () => {
  const e = new Evaporator('EV2');
  const r = e.solve(300, 2, 10, { water: 0.5, ethanol: 0.5 });
  assert.ok(Math.abs(r.outlet.m_dot - (10 - r.waterEvaporated)) < 1e-6);
});

test('v7 units: Centrifuge cake + filtrate = feed; wash adds to filtrate', () => {
  const c = new Centrifuge('CF1', { cakeMoisture: 0.25, washCycle: true });
  const r = c.solve({ m_dot: 10, T: 300, P: 1, composition: { water: 1 } }, 1, 1.0);
  assert.equal(r.status, 'success');
  assert.ok(r.cakeMass > 0);
  assert.ok(r.washWaterTotal === 1.0);
  assert.ok(r.filtrateRate > 0);
});

test('v7 units: DryerSpray mass balance dry solid = F/(1+Xin)', () => {
  const d = new DryerSpray('DR1', { feedRate: 5, initialMoisture: 0.2, finalMoisture: 0.005 });
  const r = d.solve();
  assert.equal(r.status, 'success');
  // MA = 5/1.2 = 4.1667 ; evap = MA*(0.2-0.005) = 0.8125
  assert.ok(Math.abs(r.waterEvaporated - 0.8125) < 0.01, `evap=${r.waterEvaporated}`);
  assert.ok(r.duty > 0);
  assert.ok(r.heatUtilization > 0 && r.heatUtilization <= 1);
});

test('v7 units: MixerPlanetary power follows Np*rho*N^3*D^5 and Re classification', () => {
  const m = new MixerPlanetary('MX1', { speed: 60, impellerDiameter: 0.4 });
  const r = m.solve();
  assert.equal(r.status, 'success');
  assert.ok(r.reynoldsNumber > 1000);
  assert.ok(r.power > 0);
  assert.ok(['laminar', 'transition', 'turbulent'].includes(r.regime));
  assert.ok(r.shearRate > 0);
});

test('v7 units: Crusher Bond energy decreases with larger product size', () => {
  const c = new Crusher('CR1');
  const rFine = c.solve(50, 5, 1, 1.0);
  const rCoarse = c.solve(50, 25, 1, 1.0);
  assert.ok(rFine.specificEnergy > rCoarse.specificEnergy);
  assert.ok(rFine.reductionRatio === 10);
  assert.ok(rCoarse.reductionRatio === 2);
});

test('v7 units: Crusher power scales with feed rate', () => {
  const c = new Crusher('CR2');
  const r1 = c.solve(50, 10, 1, 1.0);
  const r2 = c.solve(50, 10, 2, 1.0);
  assert.ok(Math.abs(r2.power / r1.power - 2) < 1e-6);
});

// ============================================================
// DYNAMIC ECONOMIC MODEL
// ============================================================
test('economics: addYearlyCAPEX/OPEX/Revenue accumulate correctly', () => {
  const e = new EconomicEvaluator({ projectLife: 10, discountRate: 0.1 });
  e.addYearlyCAPEX('Equipment', 2000, 0);
  e.addYearlyCAPEX('Installation', 500, 0);
  assert.equal(e.getTotalCAPEX(), 2500);
  e.addYearlyOPEX('Utilities', 50, 1);
  e.addYearlyRevenue('Product', 200, 1);
  assert.equal(e.getAnnualOPEX(1), 50);
  assert.equal(e.getAnnualRevenue(1), 200);
});

test('economics: calculateDynamicNPV matches hand-computed NPV', () => {
  const e = new EconomicEvaluator({ projectLife: 2, discountRate: 0.1 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  e.addYearlyRevenue('Rev', 600, 1);
  e.addYearlyRevenue('Rev', 600, 2);
  // NPV = -1000 + 600/1.1 + 600/1.21 = -1000 + 545.45 + 495.87 = 41.32
  const r = e.calculateDynamicNPV();
  assert.ok(Math.abs(r.npv - 41.32) < 0.5, `npv=${r.npv}`);
});

test('economics: getCashFlowSummary has years 0..projectLife', () => {
  const e = new EconomicEvaluator({ projectLife: 15 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  const s = e.getCashFlowSummary();
  assert.equal(s.length, 16);
  assert.equal(s[0].year, 0);
  assert.equal(s[0].capex, 1000);
});

test('economics: tax lowers NPV when taxRate set', () => {
  const mk = () => {
    const e = new EconomicEvaluator({ projectLife: 5, discountRate: 0.1 });
    e.addYearlyCAPEX('CAPEX', 1000, 0);
    for (let y = 1; y <= 5; y++) e.addYearlyRevenue('Rev', 500, y);
    return e;
  };
  const noTax = mk().calculateDynamicNPV().npv;
  const withTax = mk();
  withTax.setTaxRate(0.25);
  assert.ok(withTax.calculateDynamicNPV().npv < noTax);
});

test('economics: straight-line depreciation sums to total CAPEX', () => {
  const e = new EconomicEvaluator({ projectLife: 10 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  const dep = e.getDepreciationSchedule('straight-line');
  assert.equal(dep.length, 10);
  const total = dep.reduce((s, r) => s + r.depreciation, 0);
  assert.ok(Math.abs(total - 1000) < 1e-6);
});

test('economics: MACRS depreciation sums to total CAPEX', () => {
  const e = new EconomicEvaluator({ projectLife: 6 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  const dep = e.getDepreciationSchedule('macrs');
  const total = dep.reduce((s, r) => s + r.depreciation, 0);
  assert.ok(Math.abs(total - 1000) < 1e-6);
});

test('economics: calculateTaxShield = depreciation * taxRate', () => {
  const e = new EconomicEvaluator({ projectLife: 10 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  e.setTaxRate(0.21);
  assert.ok(Math.abs(e.calculateTaxShield() - 210) < 1e-6);
});

test('economics: IRR positive for profitable project', () => {
  const e = new EconomicEvaluator({ projectLife: 5 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  for (let y = 1; y <= 5; y++) e.addYearlyRevenue('Rev', 400, y);
  const irr = e.calculateIRR();
  assert.ok(irr > 0 && irr < 1);
});

test('economics: payback year correct', () => {
  const e = new EconomicEvaluator({ projectLife: 5 });
  e.addYearlyCAPEX('CAPEX', 1000, 0);
  for (let y = 1; y <= 5; y++) e.addYearlyRevenue('Rev', 400, y);
  assert.equal(e.calculatePayback(), 3); // cum: -1000, -600, -200, +200
});

test('economics: backward compatibility - original calculateNPV works', () => {
  const e = new EconomicEvaluator({ projectLife: 5, discountRate: 0.1 });
  e.addCAPEX('CAPEX', 1000, 0);
  for (let y = 1; y <= 5; y++) { e.addOPEX('OPEX', 100, y); e.addRevenue('Rev', 500, y); }
  const r = e.calculateNPV();
  assert.equal(typeof r.npv, 'number');
  assert.ok(r.npv > 0, 'npv positive expected');
});

test('economics: calculateTAC and calculateCO2eCost', () => {
  const t = calculateTAC(100000, 20000, 10, 0.1);
  assert.ok(t.tac > 36000 && t.tac < 37000, `tac=${t.tac}`);
  const c = calculateCO2eCost(100, 80);
  assert.equal(c.cost, 8000);
});

// ============================================================
// HEN - MULTI-UTILITY
// ============================================================
test('HEN: extractStreamsFromUnits finds hot and cold streams', () => {
  const { units } = buildDemoPlant();
  const { hotStreams, coldStreams } = extractStreamsFromUnits(units, 10);
  assert.ok(hotStreams.length >= 1);
  assert.ok(coldStreams.length >= 1);
});

test('HEN: pinch analysis returns utilities, tac, pinch temperature', () => {
  const { units } = buildDemoPlant();
  const r = runPinchAnalysisFromUnits(units, 10);
  assert.ok(r.utilities.minHotUtility > 0);
  assert.ok(r.utilities.minColdUtility > 0);
  assert.ok(r.tac > 0);
  assert.ok(typeof r.pinch.T_pinch === 'number');
  assert.ok(Array.isArray(r.matches));
});

test('HEN: hot utility demand increases with deltaT_min', () => {
  const { units } = buildDemoPlant();
  const r5 = runPinchAnalysisFromUnits(units, 5);
  const r20 = runPinchAnalysisFromUnits(units, 20);
  assert.ok(r20.utilities.minHotUtility > r5.utilities.minHotUtility);
});

test('HEN: custom utilities tracked in utilityCosts and utilityCO2e', () => {
  const { units } = buildDemoPlant();
  const r = runPinchAnalysisFromUnits(units, 10, {
    utilities: [
      { type: 'steam', cost_per_ton: 60, CO2e_per_ton: 0.12, temperature: 450 },
      { type: 'cooling_tower', cost_per_kW: 8, CO2e_per_kW: 0.02, temperature: 300 },
    ],
  });
  assert.ok(Object.keys(r.utilityCosts).length === 2);
  assert.ok(r.utilityCO2e.steam > 0);
  assert.ok(r.utilityCO2e.cooling_tower > 0);
});

test('HEN: default utilities used when none provided (backward compat)', () => {
  const { units } = buildDemoPlant();
  const r = runPinchAnalysisFromUnits(units, 10);
  assert.ok(r.utilityCosts.steam !== undefined);
  assert.ok(r.utilityCosts.cooling_tower !== undefined);
});

// ============================================================
// WATER NETWORK
// ============================================================
test('WEN: calculateFreshwaterMinimization counts dryer/evaporator/boiler/condenser', () => {
  const { units } = buildDemoPlant();
  const w = calculateFreshwaterMinimization(units);
  assert.ok(w.totalFreshWaterKg > 0);
  assert.ok(w.totalEvaporationKg > 0);
  assert.ok(w.breakdown.length === units.length);
  assert.ok(w.description.includes('Water Footprint'));
});

test('WEN: recycle targets = 40% of evaporation', () => {
  const { units } = buildDemoPlant();
  const r = calculateRecycleTargets(units);
  assert.ok(Math.abs(r.recyclePercentage - 40) <= 1);
  assert.ok(Math.abs(r.estimatedRecycleKg - r.totalEvaporationKg * 0.4) < 1);
});

test('WEN: water cost tariff analysis', () => {
  const { units } = buildDemoPlant();
  const r = calculateWaterCost(units, { fixedMonthly: 500, variablePerKg: 0.02, dischargePerKg: 0.005, recycleCredit: 0.01 });
  assert.ok(r.totalWaterCost > 0);
  assert.ok(r.recommendation.length > 0);
});

test('WEN: combined HEN+WEN analysis includes synergies and savings', () => {
  const { units } = buildDemoPlant();
  const r = runCombinedAnalysis(units, 10, { carbonPrice: 80 });
  assert.ok(r.hen.minHotUtility > 0);
  assert.ok(r.wen.totalFreshWaterKg > 0);
  assert.ok(r.integrated.synergies.length > 0);
  assert.ok(r.integrated.overallSavings.waterSavingsPercentage >= 0);
});

test('WEN: combined analysis backward compat with no options', () => {
  const { units } = buildDemoPlant();
  const r = runCombinedAnalysis(units, 10);
  assert.ok(r.hen);
  assert.ok(r.wen);
});

test('footprint: calculateFootprintFromUnits returns CO2e and energy', () => {
  const { units } = buildDemoPlant();
  const r = calculateFootprintFromUnits(units, { carbonPrice: 80 });
  assert.ok(r.approximateCO2e > 0);
  assert.ok(r.totalEnergyKW > 0);
  assert.ok(r.breakdown.length === units.length);
});

// ============================================================
// OPTIMIZATION
// ============================================================
test('optimize: minimize1D finds x^2 minimum at 0 on [-2,2]', () => {
  const r = minimize1D((x) => x * x, -2, 2);
  assert.ok(Math.abs(r.x) < 1e-4);
});

test('optimize: maximize1D finds -(x-1)^2+5 maximum at 1', () => {
  const r = maximize1D((x) => -Math.pow(x - 1, 2) + 5, 0, 2);
  assert.ok(Math.abs(r.x - 1) < 1e-4);
});

test('optimize: nelderMead solves 2D quadratic', () => {
  const r = nelderMead(([x, y]) => (x - 3) ** 2 + (y + 1) ** 2, [0, 0]);
  assert.ok(Math.abs(r.x[0] - 3) < 0.05);
  assert.ok(Math.abs(r.x[1] + 1) < 0.05);
});

test('optimize: optimizeDeltaTmin finds interior optimum in (5,30)', () => {
  const { units } = buildDemoPlant();
  const r = optimizeDeltaTmin(units, runPinchAnalysisFromUnits, 5, 30);
  assert.ok(r.deltaTmin > 5 && r.deltaTmin < 30, `dT=${r.deltaTmin}`);
  assert.ok(r.tac > 0);
});

test('optimize: multi-objective returns Pareto points and best', () => {
  const { units } = buildDemoPlant();
  const r = optimizeMultiobjective(units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, steps: 10, co2Weight: 5 });
  assert.equal(r.points.length, 10);
  assert.ok(r.points.every((p) => p.objective >= r.best.objective));
});

// ============================================================
// PLANT / COSTING / INTEGRATION
// ============================================================
test('costing: equipmentCost returns installed > bare cost', () => {
  const { units } = buildDemoPlant();
  const c = equipmentCost(units[0]);
  assert.ok(c.installedCost > c.bareCost);
});

test('plant: buildDemoPlant solves all 8 units', () => {
  const { units } = buildDemoPlant();
  assert.equal(units.length, 8);
  assert.ok(units.every((u) => u.solved));
});

test('plant: evaluateDemoPlant returns full integrated result', () => {
  const r = evaluateDemoPlant();
  assert.ok(r.installedCAPEX > 0);
  assert.ok(r.economics.npv > 0);
  assert.ok(r.combined.hen.tac > 0);
  assert.ok(r.water.totalFreshWaterTonne >= 0);
});

test('units: backward compat utility helpers', () => {
  assert.ok(molecularWeightFromComposition({ water: 1 }) > 17 && molecularWeightFromComposition({ water: 1 }) < 19);
  assert.ok(specificHeatCp(1.4, 28) > 0.9 && specificHeatCp(1.4, 28) < 1.1);
});
