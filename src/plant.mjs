// ============================================================
// ChemFlow Studio v7 - Demo Process Plant + Equipment Costing
// A realistic 5-unit process (feed pump -> heater -> evaporator ->
// condenser -> spray dryer) with costing, economics, HEN/WEN and
// optimization wired together. Also used by the CLI, tests and server.
// ============================================================

import {
  Evaporator, Centrifuge, DryerSpray, MixerPlanetary, Crusher,
  Pump, Heater, Cooler, Reactor, Condenser, Boiler,
} from './units.mjs';
import { EconomicEvaluator } from './economics.mjs';
import { runCombinedAnalysis, calculateFreshwaterMinimization, calculateFootprintFromUnits } from './hen.mjs';

// Equipment purchase cost via simple power-law correlation (Turton-style): C = Cp * (S/Sref)^n
const COST_DATA = {
  pump:        { Cp: 9000,  Sref: 10,  n: 0.6, S: (u) => u.results.power + 1 },
  heater:      { Cp: 12000, Sref: 100, n: 0.6, S: (u) => u.results.duty + 1 },
  cooler:      { Cp: 12000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty) + 1 },
  evaporator:  { Cp: 60000, Sref: 100, n: 0.6, S: (u) => (u.results.heatTransferArea || 10) * (u.results.UA || 100) / 100 + 1 },
  centrifuge:  { Cp: 45000, Sref: 1,   n: 0.55, S: (u) => u.drumDiameter * 1 + 1 },
  dryer_spray: { Cp: 80000, Sref: 10,  n: 0.6, S: (u) => (u.results.waterEvaporated || 1) + 1 },
  reactor:     { Cp: 70000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty || 0) + 1 },
  condenser:   { Cp: 18000, Sref: 100, n: 0.6, S: (u) => Math.abs(u.results.duty || 0) + 1 },
  boiler:      { Cp: 40000, Sref: 1,   n: 0.6, S: (u) => (u.results.steamRate || 1) + 1 },
};

export function equipmentCost(unit) {
  const key = (unit.type || '').toLowerCase();
  const data = COST_DATA[key] || { Cp: 15000, Sref: 1, n: 0.6, S: () => 1 };
  const size = Math.max(0.01, data.S(unit));
  const cost = data.Cp * Math.pow(size / data.Sref, data.n);
  const installed = cost * 2.15; // Lang factor for installation
  return { unit: unit.name, type: unit.type, bareCost: Math.round(cost), installedCost: Math.round(installed) };
}

export function buildDemoPlant() {
  const units = [];

  const pump = new Pump('P-101', { efficiency: 0.75 });
  const pumpOut = pump.solve({ m_dot: 10, T: 298.15, P: 1.0, composition: { water: 0.7, ethanol: 0.3 } }, 3.0);
  units.push(pump);

  const heater = new Heater('H-101');
  heater.solve({ m_dot: 10, T: pumpOut.outlet.T, P: pumpOut.outlet.P, composition: { water: 0.7, ethanol: 0.3 } }, 600);
  units.push(heater);

  const evap = new Evaporator('EV-101', { steamRate: 5, heatTransferArea: 50 });
  evap.solve(heater.state.T, 5, 10, { water: 0.7, ethanol: 0.3 });
  units.push(evap);

  const condenser = new Condenser('C-101', { waterFlow: 50 });
  condenser.solve({ m_dot: evap.results.waterEvaporated || 2, T: 390, P: 2.0, composition: { water: 1 } });
  units.push(condenser);

  const dryer = new DryerSpray('DR-101', { feedRate: 5, initialMoisture: 0.2, finalMoisture: 0.005 });
  dryer.solve();
  units.push(dryer);

  // Extra v7 units (solved) so all 5 new units are exercised
  const centrifuge = new Centrifuge('CF-101', { cakeMoisture: 0.25, washCycle: true });
  centrifuge.solve({ m_dot: 8, T: 300, P: 1.0, composition: { water: 0.7, solids: 0.3 } }, 1, 0.8);
  units.push(centrifuge);

  const mixer = new MixerPlanetary('MX-101', { speed: 60 });
  mixer.solve();
  units.push(mixer);

  const crusher = new Crusher('CR-101', { feedSize: 50, productSize: 10, feedRate: 1 });
  crusher.solve();
  units.push(crusher);

  return { units };
}

export function evaluateDemoPlant() {
  const { units } = buildDemoPlant();

  // Equipment costing and total installed capital
  const costs = units.map(equipmentCost);
  const installedCAPEX = costs.reduce((s, c) => s + c.installedCost, 0);

  // Dynamic economics (values in currency units)
  const econ = new EconomicEvaluator({ projectLife: 15, discountRate: 0.1, taxRate: 0.21 });
  econ.addYearlyCAPEX('Installed equipment', installedCAPEX, 0);
  econ.addYearlyCAPEX('Contingency', installedCAPEX * 0.15, 0);
  for (let y = 1; y <= 15; y++) {
    econ.addYearlyOPEX('Utilities', 400000, y);
    econ.addYearlyOPEX('Labor and maintenance', 180000, y);
    econ.addYearlyRevenue('Product sales', 1100000, y);
  }
  const dynamic = econ.calculateDynamicNPV();

  // HEN + Water network
  const combined = runCombinedAnalysis(units, 10, { carbonPrice: 80 });
  const water = calculateFreshwaterMinimization(units);
  const footprint = calculateFootprintFromUnits(units, { carbonPrice: 80 });

  return {
    units,
    costs,
    installedCAPEX,
    economics: dynamic,
    combined,
    water,
    footprint,
  };
}
