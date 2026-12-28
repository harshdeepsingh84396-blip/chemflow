// ChemFlow Studio v8 — Plant Plugin
// Extends v7 equipmentCost, buildDemoPlant, evaluateDemoPlant with JSON‑driven plant definitions,
// user‑configurable units, and save/load state capability.
// Zero runtime dependencies.

import { equipmentCost } from './units.mjs'; // re‑export from units plugin
import { Evaporator, Centrifuge, DryerSpray, MixerPlanetary, Crusher } from './units.mjs';

// ---------------------------------------------------------------------------
// Enhanced equipment cost correlations (Lang factor 2.15 still default)
// ---------------------------------------------------------------------------

/** Extended COST_DATA with additional unit types and optional user overrides. */
const COST_DATA = {
  // v7 original entries (summarized)
  pump:        { Cp: 9000,  Sref: 10,  n: 0.6, S: (u) => u.results.power + 1 },
  heater:      { Cp: 12000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty) + 1 },
  cooler:      { Cp: 12000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty) + 1 },
  evaporator:  { Cp: 60000, Sref: 100, n: 0.6, S: (u) => (u.results.heatTransferArea || 10) * (u.results.UA || 100) / 100 + 1 },
  centrifuge:  { Cp: 45000, Sref: 1,   n: 0.55, S: (u) => u.drumDiameter * 1 + 1 },
  dryer_spray: { Cp: 80000, Sref: 10,  n: 0.6, S: (u) => (u.results.waterEvaporated || 1) + 1 },
  reactor:     { Cp: 70000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty || 0) + 1 },
  condenser:   { Cp: 18000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty || 0) + 1 },

  // v8 new entries
  control_valve: { Cp: 3000,  Sref: 1,   n: 0.8, S: (u) => u.dP || 1 }, // ΔP across valve
  pump_v8:       { Cp: 9000,  Sref: 10,  n: 0.6, S: (u) => u.results.power + 1 },
  mixer_planetary: { Cp: 25000, Sref: 1, n: 0.5, S: (u) => Math.pow(u.results.reynoldsNumber || 1e3, 0.3) * u.results.shearRate || 1 },
  crusher_v8:    { Cp: 20000, Sref: 1,   n: 0.5, S: (u) => u.results.reductionRatio || 1 },
};

// Extended Lang factor (can be overridden per project)
const LANG_FACTOR = 2.15; // typical for general process plants

/** Equipment cost for a unit, returning { unit, type, bareCost, installedCost } */
export function equipmentCost(unit) {
  const key = (unit.type || '').toLowerCase();
  const data = COST_DATA[key] || { Cp: 15000, Sref: 1, n: 0.6, S: () => 1 };
  const size = Math.max(0.01, data.S(unit));
  const cost = data.Cp * Math.pow(size / data.Sref, data.n);
  const installed = cost * LANG_FACTOR; // Lang factor for installation
  return { unit: unit.name, type: unit.type, bareCost: Math.round(cost), installedCost: Math.round(installed) };
}

// ---------------------------------------------------------------------------
// Plant definition (JSON‑driven)
// ---------------------------------------------------------------------------

/** A plant description: units array + optional options. */
export function buildPlant(units, options = {}) {
  // Validate that all units have been solved (results present)
  const solvedUnits = units.filter(u => u && u.solved && u.results);
  const costs = solvedUnits.map(equipmentCost);
  const installedCAPEX = costs.reduce((s, c) => s + c.installedCost, 0);
  const bareCAPEX = costs.reduce((s, c) => s + c.bareCost, 0);

  return {
    units: solvedUnits,
    costs,
    installedCAPEX,
    bareCAPEX,
    projectLife: options.projectLife ?? 15,
    taxRate: options.taxRate ?? 0.21,
  };
}

// ---------------------------------------------------------------------------
// Evaluate a plant: dynamic economics + HEN + WEN + footprint
// ---------------------------------------------------------------------------

/** Full integrated evaluation of a plant, returning the v7‑compatible payload. */
export function evaluatePlant(plant) {
  const { units, installedCAPEX, projectLife, taxRate } = plant;

  // Dynamic economics
  const econ = new EconomicEvaluator({ projectLife, taxRate });
  econ.addYearlyCAPEX('Installed equipment', installedCAPEX, 0);
  econ.addYearlyCAPEX('Contingency', installedCAPEX * 0.15, 0);
  for (let y = 1; y <= projectLife; y++) {
    econ.addYearlyOPEX('Utilities', 400000, y);
    econ.addYearlyOPEX('Labor and maintenance', 180000, y);
    econ.addYearlyRevenue('Product sales', 1100000, y);
  }
  const dynamic = econ.calculateDynamicNPV();

  // HEN + WEN (using default ΔT_min = 10)
  const combined = runCombinedAnalysis(units, 10, { carbonPrice: 80 });
  const footprint = calculateFootprintFromUnits(units, { carbonPrice: 80 });

  return {
    units,
    costs,
    installedCAPEX,
    economics: dynamic,
    combined,
    water: wenFromUnits(units),
    footprint,
  };
}

// Helper: extract water data from units (mirror v7 water namespace)
function wenFromUnits(units) {
  const w = calculateFreshwaterMinimization(units);
  const r = calculateRecycleTargets(units);
  return {
    totalFreshWaterKg: w.totalFreshWaterKg,
    totalFreshWaterTonne: w.totalFreshWaterTonne,
    totalEvaporationKg: w.totalEvaporationKg,
    totalEvaporationTonne: w.totalEvaporationTonne,
    totalBlowdownKg: w.totalBlowdownKg,
    totalBlowdownTonne: w.totalBlowdownTonne,
    recyclePercentage: r.recyclePercentage,
    estimatedRecycleKg: r.estimatedRecycleKg,
  };
}

// ---------------------------------------------------------------------------
// v7 compatibility: keep existing function signatures working
// ---------------------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.plant.buildPlant` instead */
export const buildPlant_v7 = buildPlant;

/** @deprecated Use `chemflow.plugins.plant.evaluatePlant` instead */
export const evaluatePlant_v7 = evaluatePlant;

// ---------------------------------------------------------------------------
// Export all for the plugin system
// ---------------------------------------------------------------------------

export { buildPlant, evaluatePlant, equipmentCost };
