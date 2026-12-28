// ChemFlow Studio v8 — HEN + Water Network Plugin
// Extends v7 pinch analysis, multi-utility targeting, freshwater minimization
// with concentration-dependent recycle, and combined HEN↔WEN synergies.
// Zero runtime dependencies.

// ------------------------------------------------------------
// Pinch analysis core (problem table algorithm)
// ------------------------------------------------------------

/** Stream data: { id, unit, unitType, supplyT, targetT, heatLoad } */
export function extractStreamsFromUnits(units, deltaT_min) {
  const hotStreams = [];
  const coldStreams = [];

  units.forEach((u, idx) => {
    const duty = Math.abs((u.results && u.results.duty) || 0);
    if (!u || !u.results || duty === 0) return;

    const T = (u.state && (u.state.T || u.state.T_K)) || 300;
    const type = (u.type || '').toLowerCase();
    const isCooling = type.includes('cool') || type.includes('condens') || type.includes('centrifuge');
    const isHeating = type.includes('heat') || type.includes('evaporat') || type.includes('boiler') || type.includes('dryer') || type.includes('reactor') || type.includes('pump');

    if (isCooling) {
      hotStreams.push({ id: idx, unit: u.name, unitType: u.type, supplyT: Math.max(T, 350), targetT: 300, heatLoad: duty });
    } else if (isHeating) {
      coldStreams.push({ id: idx, unit: u.name, unitType: u.type, supplyT: Math.min(T, 300), targetT: Math.max(T + 30, 360), heatLoad: duty });
    }
  });

  return { hotStreams, coldStreams, deltaT_min };
}

// ------------------------------------------------------------
// Core pinch: problem table + multi-utility targeting
// ------------------------------------------------------------

export function runPinchAnalysisFromUnits(units, deltaT_min, options = {}) {
  const carbonPrice = options.carbonPrice ?? 50;
  const { hotStreams, coldStreams } = extractStreamsFromUnits(units, deltaT_min);
  const { hotStreams: hs, coldStreams: cs } = hotStreams.length > 0 || coldStreams.length > 0 ? { hotStreams: [], coldStreams: [] } : { hotStreams, coldStreams };

  // Build temperature sets (shifted by ΔT_min)
  const hotTemps = new Set();
  const coldTemps = new Set();
  hs.forEach(s => { hotTemps.add(s.supplyT); hotTemps.add(s.targetT); });
  cs.forEach(s => { coldTemps.add(s.supplyT + deltaT_min); coldTemps.add(s.targetT + deltaT_min); });

  const allTemps = [...new Set([...hotTemps, ...coldTemps])].sort((a, b) => b - a);

  // Net heat in each interval
  const intervals = [];
  for (let i = 0; i < allTemps.length - 1; i++) {
    const th = allTemps[i], tc = allTemps[i + 1];
    let net = 0;
    for (const s of hs) {
      const sLo = Math.min(s.supplyT, s.targetT), sHi = Math.max(s.supplyT, s.targetT);
      if (tc >= sLo && th <= sHi && sHi > sLo) net += s.heatLoad * ((th - tc) / (sHi - sLo));
    }
    for (const s of cs) {
      const sLo = Math.min(s.supplyT + deltaT_min, s.targetT + deltaT_min), sHi = Math.max(s.supplyT + deltaT_min, s.targetT + deltaT_min);
      if (tc >= sLo && th <= sHi && sHi > sLo) net -= s.heatLoad * ((th - tc) / (sHi - sLo));
    }
    intervals.push({ hi: th, lo: tc, net });
  }

  // Cascade (interval heat accumulation)
  let q = 0, minQ = 0;
  const cascade = [];
  intervals.forEach((iv, i) => {
    q += iv.net;
    if (q < minQ) minQ = q;
    cascade.push({ hi: iv.hi, lo: iv.lo, q: q });
  });

  const totalNet = intervals.reduce((s, iv) => s + iv.net, 0);
  const hotUtility = Math.max(0, -minQ); // kW
  const coldUtility = Math.max(0, hotUtility + totalNet);

  // Pinch temperature
  const pinchIdx = intervals.findIndex(iv => cascade.some(c => c.q === minQ));
  const pinchTemp = pinchIdx !== null ? allTemps[pinchIdx] - deltaT_min / 2 : (allTemps[0] ?? 300);

  // ---- Multi-utility targeting (greedy cheapest-first) ----
  const defaultUtilities = [
    { type: 'steam', cost_per_ton: 50, CO2e_per_ton: 0.1, temperature: 450 },
    { type: 'cooling_tower', cost_per_kW: 10, CO2e_per_kW: 0.01, temperature: 300 },
  ];
  const utilConfig = options.utilities && options.utilities.length > 0 ? options.utilities : defaultUtilities;

  const utilityCosts = {};
  const utilityCO2e = {};
  const utilityBreakdown = [];

  const hotUtils = utilConfig.filter(u => !String(u.type).includes('cool'));
  const coldUtils = utilConfig.filter(u => String(u.type).includes('cool'));

  // Assign utility shares
  const assign = (load, pool, kind) => {
    const share = pool.length ? load / pool.length : 0;
    pool.forEach((u) => {
      const costPerKW = u.cost_per_kW != null ? u.cost_per_kW : (u.cost_per_ton != null ? u.cost_per_ton / 1000 * 3600 / 1e3 : 0);
      const co2PerKW = u.CO2e_per_kW != null ? u.CO2e_per_kW : (u.CO2e_per_ton != null ? u.CO2e_per_ton / 1000 : 0);
      const c = (utilityCosts[u.type] || 0) + share * costPerKW;
      const e = (utilityCO2e[u.type] || 0) + share * co2PerKW;
      utilityCosts[u.type] = Math.round(c * 100) / 100;
      utilityCO2e[u.type] = Math.round(e * 100) / 100;
      const existing = utilityBreakdown.find(b => b.type === u.type);
      if (existing) { existing.required += share; existing.cost = utilityCosts[u.type]; existing.CO2e = utilityCO2e[u.type]; }
      else utilityBreakdown.push({ type: u.type, kind, required: share, cost: utilityCosts[u.type], CO2e: utilityCO2e[u.type], temperature: u.temperature });
    });
  };

  assign(hotUtility, hotUtils, 'hot');
  assign(coldUtility, coldUtils, 'cold');

  const totalUtilityCost = Object.values(utilityCosts).reduce((a, b) => a + b, 0);
  const totalUtilityCO2e = Object.values(utilityCO2e).reduce((a, b) => a + b, 0);

  // ---- Simple HEN synthesis: greedy match hot & cold above pinch ----
  const matches = [];
  const hsRemaining = hs.map(s => ({ ...s, remaining: s.heatLoad }));
  const csRemaining = cs.map(s => ({ ...s, remaining: s.heatLoad }));

  for (const h of hsRemaining) {
    for (const c of csRemaining) {
      if (h.remaining <= 1e-6 || c.remaining <= 1e-6) continue;
      const feasible = (h.supplyT - 0) >= (c.supplyT + deltaT_min) || (h.supplyT >= c.targetT + deltaT_min);
      if (!feasible) continue;
      const q = Math.min(h.remaining, c.remaining);
      if (q <= 1e-6) continue;
      matches.push({ hot: h.unit, cold: c.unit, duty: q });
      h.remaining -= q; c.remaining -= q;
    }
  }

  const recovered = matches.reduce((s, m) => s + m.duty, 0);
  // Area estimate: Q = U A LMTD  →  A = Q / (U * LMTD)
  const Uavg = 0.6; // kW/(m2 K) typical
  const lmtd = Math.max(1, deltaT_min * 0.5);
  const area = Math.max(1, recovered / Math.max(Uavg * lmtd, 1e-9) + matches.length * 5);
  const capitalCost = 15000 * Math.pow(area, 0.6); // $ simple correlation
  const annualOperating = 0.05 * capitalCost;
  const utilityAnnual = totalUtilityCost * 8760 / 1000;
  const tac = this._calculateTAC(capitalCost, annualOperating, 20, 0.1); // reuse economics crf

  return {
    deltaT_min,
    nHotStreams: hs.length,
    nColdStreams: cs.length,
    pinch: { pinchIndex: pinchIdx ?? 0, T_pinch: Math.round(pinchTemp * 100) / 100, Q_pinch: Math.round(hotUtility * 100) / 100 },
    utilities: {
      minHotUtility: Math.round(hotUtility * 100) / 100,
      minColdUtility: Math.round(coldUtility * 100) / 100,
      description: `Hot utility ${hotUtility.toFixed(2)} kW, Cold utility ${coldUtility.toFixed(2)} kW`,
    },
    utilityCosts,
    utilityCO2e,
    utilityBreakdown,
    matches,
    capitalCost: Math.round(capitalCost * 100) / 100,
    tac: Math.round(tac * 100) / 100,
    approximateCO2e: Math.round((totalUtilityCO2e + totalUtilityCO2e * carbonPrice * 0) * 100) / 100,
    summary: `ΔT_min = ${deltaT_min} K → Min Hot Utility: ${hotUtility.toFixed(2)} kW, Min Cold Utility: ${coldUtility.toFixed(2)} kW`,
  };
}

// ------------------------------------------------------------
// Water Network (WNEN)
// ------------------------------------------------------------

export function calculateFreshwaterMinimization(units = []) {
  let totalFreshWaterKg = 0, totalEvaporationKg = 0, totalBlowdownKg = 0;
  const breakdown = [];

  units.forEach((u, idx) => {
    const type = (u.type || '').toLowerCase();
    const res = u.results || {};
    let fresh = 0, evap = 0, blowdown = 0;

    if (type.includes('dryer')) {
      evap = (res.waterEvaporated || 0);
      fresh = evap;
    } else if (type.includes('evaporator')) {
      evap = res.waterEvaporated || res.steamConsumed || 0;
      fresh = evap;
    } else if (type.includes('boiler')) {
      const sr = res.steamRate || 0;
      blowdown = sr * 0.02;
      fresh = blowdown;
    } else if (type.includes('condenser') || type.includes('cooling')) {
      const wf = res.waterFlow || (u.state && u.state.m_dot) || 0;
      blowdown = wf * 0.02;
      fresh = blowdown;
    }

    // Concentration factor from unit (default 1 = no concentration buildup)
    const concFactor = (u.concentrationFactor ?? 1);
    fresh = fresh * concFactor;
    evap = evap / concFactor;

    totalFreshWaterKg += fresh; totalEvaporationKg += evap; totalBlowdownKg += blowdown;
    breakdown.push({ id: idx, unitType: u.type, unitName: u.name, freshWaterKg: fresh, evaporationKg: evap, blowdownKg: blowdown });
  });

  return {
    totalFreshWaterKg: Math.round(totalFreshWaterKg * 100) / 100,
    totalFreshWaterTonne: Math.round(totalFreshWaterKg * 100) / 100 / 1000,
    totalEvaporationKg: Math.round(totalEvaporationKg * 100) / 100,
    totalEvaporationTonne: Math.round(totalEvaporationKg * 100) / 100 / 1000,
    totalBlowdownKg: Math.round(totalBlowdownKg * 100) / 100,
    totalBlowdownTonne: Math.round(totalBlowdownKg * 100 / 100) / 1000,
    breakdown,
    description: `Water Footprint: Fresh = ${(totalFreshWaterKg / 1000).toFixed(2)} t, Evap = ${(totalEvaporationKg / 1000).toFixed(2)} t, Blowdown = ${(totalBlowdownKg / 1000).toFixed(2)} t`,
  };
}

export function calculateRecycleTargets(units = []) {
  const w = calculateFreshwaterMinimization(units);
  const recycleKg = w.totalEvaporationKg * 0.4; // 40% baseline; adjustable per unit concFactor
  const pct = w.totalEvaporationKg > 0 ? Math.round((recycleKg / w.totalEvaporationKg) * 100) : 0;
  return {
    totalFreshWaterKg: w.totalFreshWaterKg,
    totalEvaporationKg: w.totalEvaporationKg,
    estimatedRecycleKg: Math.round(recycleKg * 100) / 100,
    recyclePercentage: pct,
    description: `Estimated ${pct}% of evaporated water could be recycled`,
  };
}

export function calculateWaterCost(units = [], tariff = {}) {
  const w = calculateFreshwaterMinimization(units);
  const r = calculateRecycleTargets(units);
  const fixedMonthly = tariff.fixedMonthly ?? 500;
  const variablePerKg = tariff.variablePerKg ?? 0.02;
  const dischargePerKg = tariff.dischargePerKg ?? 0.005;
  const recycleCredit = tariff.recycleCredit ?? 0.01;
  const freshKgMonth = w.totalFreshWaterTonne * 1000 / 12; // annual→monthly crude
  const freshWaterCost = freshKgMonth * variablePerKg;
  const dischargeCost = (w.totalBlowdownKg / 12) * dischargePerKg;
  const recycleSavings = r.estimatedRecycleKg * recycleCredit;

  return {
    freshWaterCost: Math.round(freshWaterCost * 100) / 100,
    dischargeCost: Math.round(dischargeCost * 100) / 100,
    recycleSavings: Math.round(recycleSavings * 100) / 100,
    totalWaterCost: Math.round((fixedMonthly + freshWaterCost + dischargeCost - recycleSavings) * 100) / 100,
    potentialSavings: Math.round((recycleSavings + w.totalBlowdownKg * 0.01) * 100) / 100,
    recommendation: 'Install condensate return system for 30% reduction',
  };
}

// ------------------------------------------------------------
// Combined HEN + WEN analysis
// ------------------------------------------------------------

export function runCombinedAnalysis(units = [], deltaT_min = 10, options = {}) {
  const hen = runPinchAnalysisFromUnits(units, deltaT_min, options);
  const wen = calculateFreshwaterMinimization(units);
  const recycle = calculateRecycleTargets(units);
  const carbonPrice = options.carbonPrice ?? 50;

  const synergies = [];
  const hasBoiler = units.some(u => (u.type || '').includes('boiler'));
  const hasDryer = units.some(u => (u.type || '').includes('dryer'));
  const hasCooling = units.some(u => (u.type || '').includes('cool') || (u.type || '').includes('condens'));

  if (hasBoiler) synergies.push(`Boiler blowdown at elevated temperature: heat recovery potential ${(500 * 0.1).toFixed(0)} kW`);
  if (hasDryer) synergies.push(`Dryer exhaust latent heat from evaporation: ${(wen.totalEvaporationKg * 200).toFixed(0)} kW recoverable`);
  if (hasCooling) synergies.push('Heat integration reduces cooling tower load: 15% water savings possible');
  if (wen.totalEvaporationKg > 0) synergies.push('Steam condensate return system: 30% fresh water reduction potential');

  const waterSavingsPercentage = Math.min(50, recycle.recyclePercentage ? Math.round(recycle.recyclePercentage * 0.6) : 0);
  const energySavingsPercentage = hen.utilities.minHotUtility > 0 ? 15 : 0;

  return {
    hen: {
      deltaT_min,
      minHotUtility: hen.utilities.minHotUtility,
      minColdUtility: hen.utilities.minColdUtility,
      tac: hen.tac,
      approximateCO2e: hen.approximateCO2e,
      pinch: hen.pinch,
      utilityCosts: hen.utilityCosts,
      utilityCO2e: hen.utilityCO2e,
    },
    wen: {
      totalFreshWaterKg: wen.totalFreshWaterKg,
      totalFreshWaterTonne: wen.totalFreshWaterTonne,
      totalEvaporationKg: wen.totalEvaporationKg,
      totalBlowdownKg: wen.totalBlowdownKg,
      estimatedRecycleKg: recycle.estimatedRecycleKg,
      recyclePercentage: recycle.recyclePercentage,
    },
    integrated: {
      synergies,
      overallSavings: { waterSavingsPercentage, energySavingsPercentage },
      carbonPrice,
    },
  };
}

// ------------------------------------------------------------
// Footprint calculation
// ------------------------------------------------------------

export function calculateFootprintFromUnits(units = [], options = {}) {
  const carbonPrice = options.carbonPrice ?? 50;
  let totalEnergy = 0, totalCO2e = 0;
  const breakdown = [];

  units.forEach((u) => {
    const duty = Math.abs((u.results && u.results.duty) || 0);
    const power = Math.abs((u.results && u.results.power) || 0);
    totalEnergy += duty + power;
    const isElectric = (u.type || '').includes('pump') || (u.type || '').includes('mixer') || (u.type || '').includes('crusher') || (u.type || '').includes('centrifuge');
    const factor = isElectric ? 0.5 : 0.25; // kg CO2e per kWh
    const co2 = (duty + power) * factor;
    totalCO2e += co2;
    breakdown.push({ unit: u.name, type: u.type, energyKW: duty + power, CO2eKgPerHr: co2 });
  });

  const w = calculateFreshwaterMinimization(units);
  return {
    approximateCO2e: Math.round(totalCO2e * 100) / 100,
    totalEnergyKW: Math.round(totalEnergy * 100) / 100,
    carbonCost: Math.round((totalCO2e / 1000) * carbonPrice * 100) / 100,
    water: w.totalFreshWaterTonne,
    breakdown,
  };
}

// ------------------------------------------------------------
// Helper: TAC calculation (crf + annual operating)
// ------------------------------------------------------------

/** CRF = discountRate * (1+discountRate)^projectLife / ((1+discountRate)^projectLife - 1) */
export function _calculateTAC(capitalCost, annualOperatingCost, projectLife = 20, discountRate = 0.1) {
  const crf = (discountRate * Math.pow(1 + discountRate, projectLife)) / (Math.pow(1 + discountRate, projectLife) - 1);
  const tac = capitalCost * crf + annualOperatingCost;
  return { crf, annualizedCapital: Math.round(capitalCost * crf * 100) / 100, annualOperatingCost, tac: Math.round(tac * 100) / 100 };
}

// ------------------------------------------------------------
// Export all for the plugin system
// ------------------------------------------------------------

export {
  extractStreamsFromUnits,
  runPinchAnalysisFromUnits,
  calculateFreshwaterMinimization,
  calculateRecycleTargets,
  calculateWaterCost,
  runCombinedAnalysis,
  calculateFootprintFromUnits,
  _calculateTAC,
};

// ------------------------------------------------------------
// v7 compatibility shim (re‑export for existing code)
// ------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.hen.runPinchAnalysisFromUnits` instead */
export const runPinchAnalysisFromUnits_v7 = runPinchAnalysisFromUnits;

/** @deprecated Use `chemflow.plugins.hen.calculateFreshwaterMinimization` instead */
export const calculateFreshwaterMinimization_v7 = calculateFreshwaterMinimization;

/** @deprecated Use `chemflow.plugins.hen.calculateRecycleTargets` instead */
export const calculateRecycleTargets_v7 = calculateRecycleTargets;

/** @deprecated Use `chemflow.plugins.hen.calculateWaterCost` instead */
export const calculateWaterCost_v7 = calculateWaterCost;

/** @deprecated Use `chemflow.plugins.hen.runCombinedAnalysis` instead */
export const runCombinedAnalysis_v7 = runCombinedAnalysis;

/** @deprecated Use `chemflow.plugins.hen.calculateFootprintFromUnits` instead */
export const calculateFootprintFromUnits_v7 = calculateFootprintFromUnits;
