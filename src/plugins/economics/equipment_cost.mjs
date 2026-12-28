// ChemFlow Studio - Equipment Capital Cost Estimation (Guthrie/Turton CAPCOST)
// Purchased cost correlations + bare module factors + CEPCI escalation
//
// Sources: Turton et al., "Analysis, Synthesis, and Design of Chemical
// Processes", Appendix A, Tables A.1 & A.4 (constants verified against
// published tables).

/**
 * Published cost correlation constants (base: carbon steel, ambient pressure,
 * CEPCI ≈ 397 base year). Cp0 in US$.
 * log10(Cp0) = K1 + K2*log10(S) + K3*(log10(S))^2
 * F_BM = B1 + B2 * F_M * F_P
 */
export const COST_CORRELATIONS = {
  vertical_vessel: {
    label: 'Vertical process vessel / tower',
    K: [3.4974, 0.4485, 0.1074],
    B: [2.25, 1.82],
    unit: 'm³ (volume)',
    range: [0.3, 520]
  },
  heat_exchanger_float_head: {
    label: 'Shell & tube heat exchanger (floating head)',
    K: [4.8306, -0.8509, 0.3187],
    B: [1.63, 1.66],
    unit: 'm² (area)',
    range: [10, 1000]
  },
  heat_exchanger_fixed: {
    label: 'Shell & tube heat exchanger (fixed tube sheet)',
    K: [4.3247, -0.3030, 0.1634],
    B: [1.63, 1.66],
    unit: 'm² (area)',
    range: [10, 1000]
  },
  heat_exchanger_utube: {
    label: 'Shell & tube heat exchanger (U-tube)',
    K: [4.1884, -0.2503, 0.1974],
    B: [1.63, 1.66],
    unit: 'm² (area)',
    range: [10, 1000]
  },
  heat_exchanger_double_pipe: {
    label: 'Double-pipe heat exchanger',
    K: [4.3247, -0.3030, 0.1634], // fixed-tube-sheet form used as proxy
    B: [1.74, 1.55],
    unit: 'm² (area)',
    range: [1, 300]
  }
};

export const CEPCI_BASE = 397; // base year index of the correlations

/**
 * Base purchased equipment cost (carbon steel, ambient pressure).
 * @param {string} type - key of COST_CORRELATIONS
 * @param {number} S - capacity (see .unit)
 * @returns {number} Cp0 in US$ (base CEPCI)
 */
export function purchasedCost(type, S) {
  const c = COST_CORRELATIONS[type];
  if (!c) throw new Error(`unknown equipment type '${type}' (have: ${Object.keys(COST_CORRELATIONS).join(', ')})`);
  if (!(S > 0)) throw new Error('capacity must be > 0');
  const [lo, hi] = c.range;
  if (S < lo || S > hi) {
    console.warn(`[cost] ${type}: capacity ${S} ${c.unit} outside validated range ${lo}-${hi} — extrapolation unreliable`);
  }
  const logS = Math.log10(S);
  const logCp = c.K[0] + c.K[1] * logS + c.K[2] * logS * logS;
  return Math.pow(10, logCp);
}

/**
 * Bare module (installed) cost: C_BM = Cp0 * (B1 + B2 * F_M * F_P)
 * @param {number} Cp0 - purchased cost (US$, base CEPCI)
 * @param {string} type - equipment key (supplies B1, B2)
 * @param {Object} [opts]
 * @param {number} [opts.F_M=1] - material factor (1 = carbon steel)
 * @param {number} [opts.F_P=1] - pressure factor (from Turton pressure charts)
 * @returns {{C_BM, F_BM, F_M, F_P}}
 */
export function bareModuleCost(Cp0, type, { F_M = 1, F_P = 1 } = {}) {
  const c = COST_CORRELATIONS[type];
  if (!c) throw new Error(`unknown equipment type '${type}'`);
  if (!(F_M >= 1)) throw new Error('F_M must be >= 1');
  if (!(F_P >= 1)) throw new Error('F_P must be >= 1');
  const F_BM = c.B[0] + c.B[1] * F_M * F_P;
  return { C_BM: Cp0 * F_BM, F_BM: Math.round(F_BM * 1000) / 1000, F_M, F_P };
}

/**
 * Full estimate with CEPCI escalation to present dollars.
 * cost_now = cost_base * (CEPCI_now / CEPCI_BASE)
 * @param {Object} p
 * @param {string} p.type
 * @param {number} p.capacity - size parameter (m³ or m² per type)
 * @param {number} [p.F_M=1], [p.F_P=1]
 * @param {number} [p.CEPCI_now=397] - current index (no escalation if base)
 * @returns {{type, capacity, Cp0, F_BM, C_BM, CEPCI_now, C_BM_now, label}}
 */
export function estimateEquipmentCost({ type, capacity, F_M = 1, F_P = 1, CEPCI_now = CEPCI_BASE }) {
  if (!(CEPCI_now > 0)) throw new Error('CEPCI_now must be > 0');
  const c = COST_CORRELATIONS[type];
  if (!c) throw new Error(`unknown equipment type '${type}'`);
  const Cp0 = purchasedCost(type, capacity);
  const bm = bareModuleCost(Cp0, type, { F_M, F_P });
  const escalation = CEPCI_now / CEPCI_BASE;
  return {
    type,
    label: c.label,
    capacity,
    size_unit: c.unit,
    Cp0: Math.round(Cp0),
    F_BM: bm.F_BM,
    C_BM: Math.round(bm.C_BM),
    CEPCI_now,
    escalation_factor: Math.round(escalation * 1000) / 1000,
    C_BM_now: Math.round(bm.C_BM * escalation),
    currency: 'USD'
  };
}

/**
 * Total plant cost estimate via Lang factor for a fluid-process plant.
 * C_total ≈ f_lang * sum(C_purchased), f ≈ 3 (tank farm) .. 6 (complex);
 * 4.0 is the classic Lang value for fluid processing plants.
 */
export function langFactorTotal(purchasedCosts, f_lang = 4.0) {
  if (!Array.isArray(purchasedCosts) || purchasedCosts.length === 0) throw new Error('purchasedCosts must be a non-empty array');
  if (!(f_lang >= 3 && f_lang <= 6)) throw new Error('Lang factor should be 3-6 (4.0 typical for fluid plants)');
  const sum = purchasedCosts.reduce((s, c) => {
    if (!(c > 0)) throw new Error('each purchased cost must be > 0');
    return s + c;
  }, 0);
  return {
    sum_purchased: Math.round(sum),
    f_lang,
    total_plant_cost: Math.round(sum * f_lang),
    note: 'Lang factor covers all installation, piping, instrumentation, indirects'
  };
}

export default { COST_CORRELATIONS, CEPCI_BASE, purchasedCost, bareModuleCost, estimateEquipmentCost, langFactorTotal };
