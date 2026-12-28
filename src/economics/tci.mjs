// ChemFlow Studio - Total Capital Investment (TCI), Lang factor, operating cost
// and project profitability (NPV / IRR / payback / ROI).
//
// Reuses the Guthrie / Turton CAPCOST correlations in
// ../plugins/economics/equipment_cost.mjs (zero dependencies, Node ESM).
//
// References:
//  - Lang, H.J. (1948), Chem. Eng. 55(6), 112 - Lang factor breakdown.
//  - Turton et al., "Analysis, Synthesis, and Design of Chemical Processes",
//    Appendix A (Cp0, F_BM, CEPCI base 397) and Ch. 10 (COM / profitability).
//  - Sinnott, "Coulson & Richardson's Chemical Engineering Design", Ch. 6-9.

import { estimateEquipmentCost, CEPCI_BASE } from '../plugins/economics/equipment_cost.mjs';

/** Lang factors (total fixed capital / purchased equipment) by plant type. */
export const LANG_FACTORS = { solid: 3.10, solid_fluid: 3.63, fluid: 4.74 };

// Published-style Lang component fractions for a fluid-processing plant
// (relative to purchased equipment cost = 1.0). Sum = 4.74 exactly.
const LANG_FLUID_BASE = {
  equipment: 1.0,
  piping: 0.86,
  instrumentation: 0.36,
  electrical: 0.21,
  civil: 0.36,
  engineering: 0.76,
  construction: 0.68,
  contingency: 0.51,
};

export const LANG_COMPONENT_KEYS = Object.keys(LANG_FLUID_BASE);
const DIRECT_KEYS = ['equipment', 'piping', 'instrumentation', 'electrical', 'civil'];
const INDIRECT_KEYS = ['engineering', 'construction', 'contingency'];

function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}
function round6(x) {
  return Math.round((x + Number.EPSILON) * 1e6) / 1e6;
}
function requireFinitePositive(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) {
    throw new Error(`${name} must be a finite number > 0 (got ${value})`);
  }
}
function requireFiniteNonNegative(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite number >= 0 (got ${value})`);
  }
}

/**
 * Lang factor capital cost breakdown.
 *
 * Total fixed capital investment (FCI) = langFactor * purchasedEquipment_USD.
 * Component fractions are the published fluid-plant Lang breakdown, scaled
 * linearly in the non-equipment portion so that they sum EXACTLY to
 * `langFactor` for any langFactor in [1, 8]:
 *   fraction_i = base_i * (langFactor - 1) / (4.74 - 1)   for i != equipment
 *   fraction_equipment = 1
 * At langFactor = 4.74 this reproduces the published fractions exactly.
 *
 * Working capital = workingCapitalPct * FCI (default 15% of fixed capital).
 * Total capital investment (TCI) = FCI + working capital.
 *
 * @param {number} purchasedEquipment_USD
 * @param {Object} [options]
 * @param {number} [options.langFactor=4.74]
 * @param {number} [options.workingCapitalPct=0.15]
 */
export function langFactorBreakdown(purchasedEquipment_USD, options = {}) {
  const { langFactor = LANG_FACTORS.fluid, workingCapitalPct = 0.15 } = options || {};
  requireFinitePositive(purchasedEquipment_USD, 'purchasedEquipment_USD');
  if (typeof langFactor !== 'number' || !Number.isFinite(langFactor) || langFactor < 1 || langFactor > 8) {
    throw new Error(`langFactor must be a finite number in [1, 8] (got ${langFactor})`);
  }
  requireFiniteNonNegative(workingCapitalPct, 'workingCapitalPct');

  // Fractions (exact sum = langFactor).
  const fractions = { equipment: 1.0 };
  const scale = (langFactor - 1) / (LANG_FACTORS.fluid - 1);
  for (const key of LANG_COMPONENT_KEYS) {
    if (key === 'equipment') continue;
    fractions[key] = round6(LANG_FLUID_BASE[key] * scale);
  }
  // Absorb any rounding residual into contingency so the sum is exact.
  const otherSum = LANG_COMPONENT_KEYS
    .filter((k) => k !== 'equipment' && k !== 'contingency')
    .reduce((s, k) => s + fractions[k], 0);
  fractions.contingency = round6(langFactor - 1 - otherSum);

  const fixedCapitalInvestment_USD = round2(purchasedEquipment_USD * langFactor);
  const breakdown = {};
  let allocated = 0;
  for (const key of LANG_COMPONENT_KEYS) {
    if (key === 'contingency') continue;
    const value = round2(fractions[key] * purchasedEquipment_USD);
    breakdown[key] = value;
    allocated += value;
  }
  // Contingency is the budget residual so components sum exactly to FCI.
  breakdown.contingency = round2(fixedCapitalInvestment_USD - allocated);

  const directCost_USD = round2(DIRECT_KEYS.reduce((s, k) => s + breakdown[k], 0));
  const indirectCost_USD = round2(fixedCapitalInvestment_USD - directCost_USD);
  const workingCapital_USD = round2(fixedCapitalInvestment_USD * workingCapitalPct);
  const totalCapitalInvestment_USD = round2(fixedCapitalInvestment_USD + workingCapital_USD);

  return {
    langFactor,
    purchasedEquipment_USD: round2(purchasedEquipment_USD),
    breakdown,
    fractions,
    directCost_USD,
    indirectCost_USD,
    fixedCapitalInvestment_USD,
    workingCapital_USD,
    totalCapitalInvestment_USD,
    workingCapitalBasis: `workingCapital = ${workingCapitalPct} * fixedCapitalInvestment_USD`,
    workingCapitalPct,
  };
}

/**
 * Estimate purchased + bare-module costs for a list of equipment items using
 * the Guthrie/Turton correlations, escalated from CEPCI_BASE (397) to
 * CEPCI_now.
 *
 * @param {Array<{name?:string,type:string,capacity:number,F_M?:number,F_P?:number}>} items
 * @param {Object} [options]
 * @param {number} [options.CEPCI_now=397]
 */
export function estimateEquipmentList(items, { CEPCI_now = CEPCI_BASE } = {}) {
  if (typeof CEPCI_now !== 'number' || !Number.isFinite(CEPCI_now) || !(CEPCI_now > 0)) {
    throw new Error(`CEPCI_now must be a finite number > 0 (got ${CEPCI_now})`);
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('items must be a non-empty array of { name, type, capacity }');
  }
  const escalation = CEPCI_now / CEPCI_BASE;
  const lineItems = items.map((item, i) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`items[${i}] must be an object with type and capacity`);
    }
    const { name = `Equipment-${i + 1}`, type, capacity, F_M = 1, F_P = 1 } = item;
    if (typeof type !== 'string' || !type) {
      throw new Error(`items[${i}].type is required (unknown equipment type '${type}')`);
    }
    const est = estimateEquipmentCost({ type, capacity, F_M, F_P, CEPCI_now });
    const Cp0_now = Math.round(est.Cp0 * escalation);
    return {
      name: String(name),
      type: est.type,
      label: est.label,
      capacity: est.capacity,
      size_unit: est.size_unit,
      Cp0_USD: est.Cp0,
      Cp0_now_USD: Cp0_now,
      C_BM_USD: est.C_BM,
      C_BM_now_USD: est.C_BM_now,
      F_BM: est.F_BM,
      F_M,
      F_P,
    };
  });
  const purchasedEquipment_USD = lineItems.reduce((s, li) => s + li.Cp0_now_USD, 0);
  const bareModule_USD = lineItems.reduce((s, li) => s + li.C_BM_now_USD, 0);
  return {
    lineItems,
    purchasedEquipment_USD,
    bareModule_USD,
    CEPCI_now,
    CEPCI_base: CEPCI_BASE,
    escalation_factor: Math.round(escalation * 1000) / 1000,
  };
}

/**
 * Annual operating cost breakdown (Turton-style COM components).
 *
 *   operatingLabor       = operators * wage_USD_yr
 *   supervision          = 0.25 * operatingLabor
 *   maintenance          = maintenancePct * FCI
 *   operatingSupplies    = suppliesPct * maintenance
 *   laboratory           = labPct * operatingLabor
 *   insuranceAndTaxes    = insuranceTaxPct * FCI
 *   plantOverhead        = overheadPct * (operatingLabor + supervision + maintenance)
 *   totalOperatingCost   = sum of all above + utilities + raw materials
 *   cashOperatingCost    = totalOperatingCost (depreciation/tax/financing are
 *                          handled separately in projectProfitability)
 *   fixedCost            = operatingLabor + supervision + maintenance +
 *                          operatingSupplies + laboratory + insuranceAndTaxes +
 *                          plantOverhead
 *   variableCost         = utilities + raw materials
 */
export function operatingCost({
  fixedCapitalInvestment_USD = 0,
  purchasedEquipment_USD = 0,
  utilities_USD_yr = 0,
  rawMaterials_USD_yr = 0,
  operators = 5,
  wage_USD_yr = 65000,
  maintenancePct = 0.03,
  insuranceTaxPct = 0.015,
  overheadPct = 0.60,
  labPct = 0.15,
  suppliesPct = 0.01,
} = {}) {
  requireFiniteNonNegative(fixedCapitalInvestment_USD, 'fixedCapitalInvestment_USD');
  requireFiniteNonNegative(purchasedEquipment_USD, 'purchasedEquipment_USD');
  requireFiniteNonNegative(utilities_USD_yr, 'utilities_USD_yr');
  requireFiniteNonNegative(rawMaterials_USD_yr, 'rawMaterials_USD_yr');
  requireFiniteNonNegative(operators, 'operators');
  requireFiniteNonNegative(wage_USD_yr, 'wage_USD_yr');
  requireFiniteNonNegative(maintenancePct, 'maintenancePct');
  requireFiniteNonNegative(insuranceTaxPct, 'insuranceTaxPct');
  requireFiniteNonNegative(overheadPct, 'overheadPct');
  requireFiniteNonNegative(labPct, 'labPct');
  requireFiniteNonNegative(suppliesPct, 'suppliesPct');

  const FCI = fixedCapitalInvestment_USD;
  const operatingLabor = round2(operators * wage_USD_yr);
  const supervision = round2(0.25 * operatingLabor);
  const maintenance = round2(maintenancePct * FCI);
  const operatingSupplies = round2(suppliesPct * maintenance);
  const laboratory = round2(labPct * operatingLabor);
  const insuranceAndTaxes = round2(insuranceTaxPct * FCI);
  const plantOverhead = round2(overheadPct * (operatingLabor + supervision + maintenance));

  const fixedCost_USD_yr = round2(
    operatingLabor + supervision + maintenance + operatingSupplies +
    laboratory + insuranceAndTaxes + plantOverhead
  );
  const variableCost_USD_yr = round2(utilities_USD_yr + rawMaterials_USD_yr);
  const totalOperatingCost_USD_yr = round2(fixedCost_USD_yr + variableCost_USD_yr);

  return {
    operatingLabor,
    supervision,
    maintenance,
    operatingSupplies,
    laboratory,
    insuranceAndTaxes,
    plantOverhead,
    utilities: round2(utilities_USD_yr),
    rawMaterials: round2(rawMaterials_USD_yr),
    totalOperatingCost_USD_yr,
    // No depreciation is included in this breakdown, so cash OPEX equals total OPEX.
    cashOperatingCost_USD_yr: totalOperatingCost_USD_yr,
    fixedCost_USD_yr,
    variableCost_USD_yr,
  };
}

function npvAtRate(rate, cashFlows) {
  let sum = 0;
  for (let i = 0; i < cashFlows.length; i++) {
    sum += cashFlows[i] / Math.pow(1 + rate, i);
  }
  return sum;
}

const IRR_GRID = (() => {
  const grid = [-0.9999, -0.99, -0.95, -0.9, -0.8, -0.7, -0.6, -0.5, -0.4, -0.3, -0.25, -0.2, -0.15, -0.1, -0.05, 0];
  for (let r = 0.005; r < 0.1001; r += 0.005) grid.push(Math.round(r * 1000) / 1000);
  for (let r = 0.12; r <= 1.0001; r += 0.02) grid.push(Math.round(r * 1000) / 1000);
  for (let r = 1.1; r <= 5.0001; r += 0.1) grid.push(Math.round(r * 1000) / 1000);
  for (let r = 5.5; r <= 20.0001; r += 0.5) grid.push(Math.round(r * 1000) / 1000);
  for (let r = 25; r <= 100.0001; r += 5) grid.push(r);
  return grid;
})();

/**
 * Robust IRR via bracketing scan on a rate grid followed by bisection.
 * Returns null when no sign change exists (or cash flows never change sign).
 * @param {number[]} cashFlows - index 0 is year 0 (typically -TCI)
 * @returns {number|null}
 */
export function solveIRR(cashFlows) {
  if (!Array.isArray(cashFlows) || cashFlows.length < 2) return null;
  const hasPos = cashFlows.some((cf) => cf > 0);
  const hasNeg = cashFlows.some((cf) => cf < 0);
  if (!hasPos || !hasNeg) return null;

  let prevRate = IRR_GRID[0];
  let prevVal = npvAtRate(prevRate, cashFlows);
  for (let i = 1; i < IRR_GRID.length; i++) {
    const rate = IRR_GRID[i];
    const val = npvAtRate(rate, cashFlows);
    if (prevVal === 0) return prevRate;
    if (val === 0) return rate;
    if ((prevVal > 0 && val < 0) || (prevVal < 0 && val > 0)) {
      let lo = prevRate;
      let hi = rate;
      let fLo = prevVal;
      for (let it = 0; it < 200; it++) {
        const mid = 0.5 * (lo + hi);
        const fMid = npvAtRate(mid, cashFlows);
        if (fMid === 0 || hi - lo < 1e-12) return mid;
        if ((fLo > 0 && fMid > 0) || (fLo < 0 && fMid < 0)) {
          lo = mid;
          fLo = fMid;
        } else {
          hi = mid;
        }
      }
      return 0.5 * (lo + hi);
    }
    prevRate = rate;
    prevVal = val;
  }
  return null;
}

/**
 * Project profitability: straight-line depreciation, year-0 = -TCI, years
 * 1..life with tax on positive taxable income and salvage recovered in the
 * final year.
 *
 * - depreciable base = TCI - salvage, depreciated straight-line over
 *   depreciation_years (capped at project life)
 * - taxableIncome = revenue - operatingCost - depreciation
 * - tax = max(0, taxableIncome) * taxRate (no credit for losses)
 * - netCashFlow = revenue - operatingCost - tax (+ salvage in final year)
 * - NPV at discountRate; IRR via solveIRR; payback (undiscounted) and
 *   discounted payback are linearly interpolated within the crossing year
 * - ROI = mean annual net cash flow (years 1..life) / TCI * 100
 */
export function projectProfitability({
  totalCapitalInvestment_USD,
  annualRevenue_USD,
  annualOperatingCost_USD,
  projectLife_years = 20,
  discountRate = 0.10,
  taxRate = 0.21,
  depreciation_years = 7,
  salvage_USD = 0,
} = {}) {
  requireFinitePositive(totalCapitalInvestment_USD, 'totalCapitalInvestment_USD');
  requireFiniteNonNegative(annualRevenue_USD, 'annualRevenue_USD');
  requireFiniteNonNegative(annualOperatingCost_USD, 'annualOperatingCost_USD');
  if (!Number.isFinite(projectLife_years) || projectLife_years < 1 || !Number.isInteger(projectLife_years)) {
    throw new Error(`projectLife_years must be an integer >= 1 (got ${projectLife_years})`);
  }
  if (typeof discountRate !== 'number' || !Number.isFinite(discountRate) || discountRate <= -1) {
    throw new Error(`discountRate must be a finite number > -1 (got ${discountRate})`);
  }
  if (typeof taxRate !== 'number' || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    throw new Error(`taxRate must be a finite number in [0, 1] (got ${taxRate})`);
  }
  if (!Number.isFinite(depreciation_years) || depreciation_years <= 0) {
    throw new Error(`depreciation_years must be > 0 (got ${depreciation_years})`);
  }
  requireFiniteNonNegative(salvage_USD, 'salvage_USD');
  if (salvage_USD > totalCapitalInvestment_USD) {
    throw new Error('salvage_USD must be <= totalCapitalInvestment_USD');
  }

  const TCI = totalCapitalInvestment_USD;
  const life = projectLife_years;
  const annualDepreciation = (TCI - salvage_USD) / depreciation_years;

  const cashFlows = [];
  // Year 0: capital outlay.
  cashFlows.push({
    year: 0,
    revenue: 0,
    operatingCost: 0,
    depreciation: 0,
    taxableIncome: 0,
    tax: 0,
    netCashFlow: round2(-TCI),
    discounted: round2(-TCI),
    cumulativeDiscounted: round2(-TCI),
    cumulativeNetCashFlow: round2(-TCI),
  });

  let cumulativeDiscounted = -TCI;
  let cumulativeNet = -TCI;
  let payback_years = null;
  let discountedPayback_years = null;
  let prevCumNet = -TCI;
  let prevCumDisc = -TCI;

  for (let year = 1; year <= life; year++) {
    const depreciation = year <= depreciation_years ? annualDepreciation : 0;
    const taxableIncome = annualRevenue_USD - annualOperatingCost_USD - depreciation;
    const tax = Math.max(0, taxableIncome) * taxRate;
    const salvage = year === life ? salvage_USD : 0;
    const netCashFlow = annualRevenue_USD - annualOperatingCost_USD - tax + salvage;
    const discounted = netCashFlow / Math.pow(1 + discountRate, year);
    cumulativeNet += netCashFlow;
    cumulativeDiscounted += discounted;

    if (payback_years === null && cumulativeNet >= 0) {
      payback_years = year === 0 ? 0 : (year - 1) + (-prevCumNet) / netCashFlow;
    }
    if (discountedPayback_years === null && cumulativeDiscounted >= 0) {
      discountedPayback_years = year === 0 ? 0 : (year - 1) + (-prevCumDisc) / discounted;
    }
    prevCumNet = cumulativeNet;
    prevCumDisc = cumulativeDiscounted;

    cashFlows.push({
      year,
      revenue: round2(annualRevenue_USD),
      operatingCost: round2(annualOperatingCost_USD),
      depreciation: round2(depreciation),
      taxableIncome: round2(taxableIncome),
      tax: round2(tax),
      netCashFlow: round2(netCashFlow),
      discounted: round2(discounted),
      cumulativeDiscounted: round2(cumulativeDiscounted),
      cumulativeNetCashFlow: round2(cumulativeNet),
    });
  }

  const undiscountedSeries = [-TCI, ...cashFlows.slice(1).map((cf) => cf.netCashFlow)];
  const discountedSeries = cashFlows.map((cf) => cf.discounted);
  const NPV_USD = discountedSeries.reduce((s, v) => s + v, 0);
  const irr = solveIRR(undiscountedSeries);
  const annualCashFlow_USD = cashFlows.slice(1).reduce((s, cf) => s + cf.netCashFlow, 0) / life;
  const roi_pct = (annualCashFlow_USD / TCI) * 100;

  return {
    NPV_USD: round2(NPV_USD),
    irr,
    payback_years: payback_years === null ? null : Math.round(payback_years * 1000) / 1000,
    discountedPayback_years: discountedPayback_years === null ? null : Math.round(discountedPayback_years * 1000) / 1000,
    roi_pct: Math.round(roi_pct * 1000) / 1000,
    annualCashFlow_USD: round2(annualCashFlow_USD),
    annualDepreciation_USD: round2(annualDepreciation),
    cashFlows,
    assumptions: {
      depreciation: 'straight-line on (TCI - salvage) over depreciation_years',
      tax: 'taxRate applied to max(0, revenue - operatingCost - depreciation); no loss carry-forward credit',
      salvage: 'recovered in final project year',
      discountRate,
      taxRate,
      projectLife_years: life,
      depreciation_years,
      salvage_USD,
    },
  };
}

export const DEFAULT_TCI_INPUTS = Object.freeze({
  CEPCI_now: CEPCI_BASE,
  langFactor: LANG_FACTORS.fluid,
  workingCapitalPct: 0.15,
  equipment: [
    { name: 'Feed surge vessel', type: 'vertical_vessel', capacity: 80 },
    { name: 'Reactor effluent cooler', type: 'heat_exchanger_float_head', capacity: 250 },
    { name: 'Distillation reboiler', type: 'heat_exchanger_utube', capacity: 400 },
    { name: 'Product rundown vessel', type: 'vertical_vessel', capacity: 40 },
  ],
  annualRevenue_USD: 1800000,
  rawMaterials_USD_yr: 350000,
  utilities_USD_yr: 140000,
  operators: 5,
  wage_USD_yr: 65000,
  maintenancePct: 0.03,
  insuranceTaxPct: 0.015,
  overheadPct: 0.60,
  labPct: 0.15,
  suppliesPct: 0.01,
  projectLife_years: 20,
  discountRate: 0.10,
  taxRate: 0.21,
  depreciationYears: 7,
  salvage_USD: 0,
});

/**
 * Build a full TCI + operating cost + profitability report.
 * Any omitted input falls back to DEFAULT_TCI_INPUTS, so buildTCIReport({})
 * returns a complete, valid, profitable reference case.
 */
export function buildTCIReport(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('buildTCIReport input must be an object');
  }
  // Merge defined keys only (explicit undefined falls back to defaults).
  const merged = { ...DEFAULT_TCI_INPUTS };
  for (const key of Object.keys(input)) {
    if (input[key] !== undefined) merged[key] = input[key];
  }
  if (!Array.isArray(merged.equipment)) {
    throw new Error('equipment must be an array of { name, type, capacity }');
  }

  const equipment = estimateEquipmentList(merged.equipment, { CEPCI_now: merged.CEPCI_now });
  const capital = langFactorBreakdown(equipment.purchasedEquipment_USD, {
    langFactor: merged.langFactor,
    workingCapitalPct: merged.workingCapitalPct,
  });

  const operating = operatingCost({
    fixedCapitalInvestment_USD: capital.fixedCapitalInvestment_USD,
    purchasedEquipment_USD: capital.purchasedEquipment_USD,
    utilities_USD_yr: merged.utilities_USD_yr,
    rawMaterials_USD_yr: merged.rawMaterials_USD_yr,
    operators: merged.operators,
    wage_USD_yr: merged.wage_USD_yr,
    maintenancePct: merged.maintenancePct,
    insuranceTaxPct: merged.insuranceTaxPct,
    overheadPct: merged.overheadPct,
    labPct: merged.labPct,
    suppliesPct: merged.suppliesPct,
  });

  const profitability = projectProfitability({
    totalCapitalInvestment_USD: capital.totalCapitalInvestment_USD,
    annualRevenue_USD: merged.annualRevenue_USD,
    annualOperatingCost_USD: operating.totalOperatingCost_USD_yr,
    projectLife_years: merged.projectLife_years,
    discountRate: merged.discountRate,
    taxRate: merged.taxRate,
    depreciation_years: merged.depreciationYears,
    salvage_USD: merged.salvage_USD,
  });

  const inputs = {
    equipment: merged.equipment.map((it) => ({
      name: it.name,
      type: it.type,
      capacity: it.capacity,
      F_M: it.F_M ?? 1,
      F_P: it.F_P ?? 1,
    })),
    CEPCI_now: merged.CEPCI_now,
    langFactor: merged.langFactor,
    workingCapitalPct: merged.workingCapitalPct,
    annualRevenue_USD: merged.annualRevenue_USD,
    rawMaterials_USD_yr: merged.rawMaterials_USD_yr,
    utilities_USD_yr: merged.utilities_USD_yr,
    operators: merged.operators,
    wage_USD_yr: merged.wage_USD_yr,
    maintenancePct: merged.maintenancePct,
    insuranceTaxPct: merged.insuranceTaxPct,
    overheadPct: merged.overheadPct,
    labPct: merged.labPct,
    suppliesPct: merged.suppliesPct,
    projectLife_years: merged.projectLife_years,
    discountRate: merged.discountRate,
    taxRate: merged.taxRate,
    depreciationYears: merged.depreciationYears,
    salvage_USD: merged.salvage_USD,
  };

  const summary = {
    purchasedEquipment_USD: capital.purchasedEquipment_USD,
    fixedCapitalInvestment_USD: capital.fixedCapitalInvestment_USD,
    totalCapitalInvestment_USD: capital.totalCapitalInvestment_USD,
    langFactor: capital.langFactor,
    annualOperatingCost_USD_yr: operating.totalOperatingCost_USD_yr,
    annualRevenue_USD: merged.annualRevenue_USD,
    NPV_USD: profitability.NPV_USD,
    irr: profitability.irr,
    payback_years: profitability.payback_years,
    roi_pct: profitability.roi_pct,
  };

  const notes = [
    `Equipment purchased and bare-module costs use Guthrie/Turton CAPCOST correlations (base CEPCI ${CEPCI_BASE}, carbon steel, ambient pressure) escalated to CEPCI ${merged.CEPCI_now} (factor ${equipment.escalation_factor}).`,
    `Lang factor ${capital.langFactor} applied to purchased equipment cost ${capital.purchasedEquipment_USD} USD; component fractions are the published fluid-plant breakdown (equipment=1.00, piping=0.86, instrumentation=0.36, electrical=0.21, civil=0.36, engineering=0.76, construction=0.68, contingency=0.51, summing to 4.74), scaled proportionally in the non-equipment portion for non-default Lang factors.`,
    `Fixed capital investment (FCI) = ${capital.fixedCapitalInvestment_USD} USD = direct ${capital.directCost_USD} USD + indirect ${capital.indirectCost_USD} USD.`,
    `Working capital = ${capital.workingCapitalPct * 100}% of FCI = ${capital.workingCapital_USD} USD; total capital investment (TCI) = FCI + working capital = ${capital.totalCapitalInvestment_USD} USD.`,
    'Operating cost: operating labor = operators * wage; supervision = 25% of operating labor; maintenance = maintenancePct * FCI; operating supplies = suppliesPct * maintenance; laboratory = labPct * operating labor; insurance and taxes = insuranceTaxPct * FCI; plant overhead = overheadPct * (operating labor + supervision + maintenance); cash operating cost equals total operating cost (no depreciation/tax/financing included).',
    'Profitability: year 0 cash flow = -TCI; straight-line depreciation on (TCI - salvage) over depreciationYears; tax = taxRate * max(0, revenue - operating cost - depreciation); salvage recovered in the final year; NPV discounted at discountRate; IRR by robust grid-bracketed bisection (null if no sign change); ROI = average annual net cash flow / TCI.',
    'Lang factor, CEPCI, Guthrie correlations and straight-line tax assumptions are screening-grade (AACE Class 4-5, typically +/- 30-50%); they do not replace vendor quotes or detailed factorial estimates.',
  ];

  return { inputs, equipment, capital, operating, profitability, summary, notes };
}

export default {
  LANG_FACTORS,
  langFactorBreakdown,
  estimateEquipmentList,
  operatingCost,
  projectProfitability,
  solveIRR,
  buildTCIReport,
  DEFAULT_TCI_INPUTS,
};
