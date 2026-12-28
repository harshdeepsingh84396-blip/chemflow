// ============================================================
// ChemFlow Studio - NRTL Activity Coefficient Model
// Non-Random Two-Liquid (Renon & Prausnitz, 1968)
// ============================================================

import { componentData } from '../../thermo.mjs';

/**
 * Literature NRTL binary interaction parameters (Gmehling DECHEMA / Aspen defaults).
 * tau_ij = a_ij + b_ij / T_K, G_ij = exp(-alpha * tau_ij)
 */
export const NRTL_BINARY_PARAMS = {
  'ethanol|water': { a12: 0.0, b12: -40.37, a21: 0.0, b21: 681.39, alpha: 0.30 },
  'methanol|water': { a12: 0.0, b12: -253.88, a21: 0.0, b21: 845.21, alpha: 0.30 },
  'acetone|water': { a12: 0.0544, b12: 419.97, a21: 6.3981, b21: -1808.99, alpha: 0.30 },
  'acetic_acid|water': { a12: -1.976, b12: 609.89, a21: 3.329, b21: -723.89, alpha: 0.30 },
  'benzene|toluene': { a12: 0.0, b12: 0.0, a21: 0.0, b21: 0.0, alpha: 0.30 },
  'chloroform|acetone': { a12: 0.0, b12: -326.0, a21: 0.0, b21: 112.0, alpha: 0.30 },
  'ethanol|benzene': { a12: 0.0, b12: 189.0, a21: 0.0, b21: 615.0, alpha: 0.30 },
  'methanol|benzene': { a12: 0.0, b12: 472.0, a21: 0.0, b21: 697.0, alpha: 0.30 },
  'acetone|methanol': { a12: 0.0, b12: 103.5, a21: 0.0, b21: 109.2, alpha: 0.30 },
  'ethyl_acetate|water': { a12: 0.0, b12: 455.0, a21: 0.0, b21: 1120.0, alpha: 0.25 },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Look up or estimate binary NRTL parameters for a pair (c1, c2) at T_K.
 */
export function getNRTLPair(c1, c2, T_K, customParams = null) {
  if (c1 === c2) return { tau12: 0, tau21: 0, alpha: 0.3 };
  const T = Math.max(100, Number(T_K) || 298.15);
  const sources = customParams ? [customParams, NRTL_BINARY_PARAMS] : [NRTL_BINARY_PARAMS];
  for (const db of sources) {
    const fwd = db[`${c1}|${c2}`];
    if (fwd) {
      return {
        tau12: (fwd.a12 || 0) + (fwd.b12 || 0) / T,
        tau21: (fwd.a21 || 0) + (fwd.b21 || 0) / T,
        alpha: fwd.alpha ?? 0.3,
      };
    }
    const rev = db[`${c2}|${c1}`];
    if (rev) {
      return {
        tau12: (rev.a21 || 0) + (rev.b21 || 0) / T,
        tau21: (rev.a12 || 0) + (rev.b12 || 0) / T,
        alpha: rev.alpha ?? 0.3,
      };
    }
  }
  // Fallback estimation from acentric factor difference
  let w1 = 0.2, w2 = 0.2;
  try { w1 = componentData(c1).omega; } catch { /* ignore */ }
  try { w2 = componentData(c2).omega; } catch { /* ignore */ }
  const delta = 0.25 * (w1 - w2);
  return { tau12: delta, tau21: -delta * 0.5, alpha: 0.3 };
}

/**
 * Compute multicomponent NRTL activity coefficients gamma_i.
 * @param {string[]} components - Ordered list of component names
 * @param {Object} x - Mole fraction map { comp: x_i }
 * @param {number} T_K - Temperature [K]
 * @param {Object} [customParams] - Optional custom binary parameter map
 * @returns {Object} Map of { comp: gamma_i }
 */
export function computeNRTLGamma(components, x, T_K, customParams = null) {
  const n = components.length;
  if (n === 0) return {};
  const tau = Array.from({ length: n }, () => new Float64Array(n));
  const G = Array.from({ length: n }, () => new Float64Array(n));

  for (let i = 0; i < n; i++) {
    G[i][i] = 1.0;
    for (let j = i + 1; j < n; j++) {
      const p = getNRTLPair(components[i], components[j], T_K, customParams);
      tau[i][j] = p.tau12;
      tau[j][i] = p.tau21;
      G[i][j] = Math.exp(-p.alpha * p.tau12);
      G[j][i] = Math.exp(-p.alpha * p.tau21);
    }
  }

  const xArr = components.map((c) => Math.max(0, Number(x[c]) || 0));
  const xSum = xArr.reduce((s, v) => s + v, 0) || 1;
  for (let i = 0; i < n; i++) xArr[i] /= xSum;

  const S = new Float64Array(n);
  const C = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let sj = 0;
    let cj = 0;
    for (let k = 0; k < n; k++) {
      const xG = xArr[k] * G[k][j];
      sj += xG;
      cj += xG * tau[k][j];
    }
    S[j] = sj > 1e-30 ? sj : 1e-30;
    C[j] = cj;
  }

  const gamma = {};
  for (let i = 0; i < n; i++) {
    let term2 = 0;
    for (let j = 0; j < n; j++) term2 += (xArr[j] * G[i][j] / S[j]) * (tau[i][j] - C[j] / S[j]);
    gamma[components[i]] = Math.exp(clamp(C[i] / S[i] + term2, -10, 10));
  }
  return gamma;
}

/**
 * High-level NRTL activity coefficient calculation returning gamma and ln_gamma.
 * @param {Object} composition - Mole fraction map { comp: x_i }
 * @param {number} [T_K=298.15] - Temperature [K]
 * @param {Object} [customParams=null] - Optional binary interaction parameters
 * @returns {{ model: string, T_K: number, composition: Object, gamma: Object, ln_gamma: Object }}
 */
export function nrtlActivityCoefficients(composition, T_K = 298.15, customParams = null) {
  const comps = Object.keys(composition || {}).filter((k) => Number(composition[k]) >= 0);
  if (comps.length === 0) {
    throw new Error('nrtlActivityCoefficients: composition must contain at least one component');
  }
  const T = Number.isFinite(Number(T_K)) && Number(T_K) > 0 ? Number(T_K) : 298.15;
  const gamma = computeNRTLGamma(comps, composition, T, customParams);
  const ln_gamma = {};
  for (const c of comps) ln_gamma[c] = Math.log(gamma[c]);
  return { model: 'NRTL', T_K: T, composition, gamma, ln_gamma };
}

/**
 * Backward-compatible v9 micro-plugin wrapper.
 *
 * Two calling conventions are supported:
 *  - map composition: gamma_NRTL({ ethanol: 0.4, water: 0.6 }, T_K, system)
 *  - legacy binary fixture: gamma_NRTL({ x1, x2, T, tau12, tau21, alpha12 })
 *    where tau_ij = energy_ij / (R*T) is treated as a temperature-dependent
 *    interaction parameter scaled from the 298.15 K reference.
 */
export async function gamma_NRTL(comp, T = 298.15, system = null) {
  if (!comp || typeof comp !== 'object' || Object.keys(comp).length === 0) {
    return { gamma: 1.0, ln_gamma: 0.0 };
  }
  const isLegacyBinary = comp.x1 !== undefined && comp.x2 !== undefined
    && (comp.tau12 !== undefined || comp.tau21 !== undefined);
  if (isLegacyBinary) {
    const Tref = 298.15;
    const T_K = Number.isFinite(Number(comp.T)) && Number(comp.T) > 0 ? Number(comp.T) : Number(T);
    const tau12 = ((Number(comp.tau12) || 0) * Tref) / T_K;
    const tau21 = ((Number(comp.tau21) || 0) * Tref) / T_K;
    const alpha = comp.alpha12 !== undefined ? Number(comp.alpha12) : 0.3;
    const x1 = Math.max(0, Number(comp.x1) || 0);
    const x2 = Math.max(0, Number(comp.x2) || 0);
    const sum = x1 + x2 > 0 ? x1 + x2 : 1;
    const x = [x1 / sum, x2 / sum];
    const tau = [[0, tau12], [tau21, 0]];
    const G = [[1, Math.exp(-alpha * tau12)], [Math.exp(-alpha * tau21), 1]];
    const S = [0, 0];
    const C = [0, 0];
    for (let j = 0; j < 2; j++) {
      for (let k = 0; k < 2; k++) {
        S[j] += x[k] * G[k][j];
        C[j] += x[k] * G[k][j] * tau[k][j];
      }
    }
    const gamma = {};
    const ln_gamma = {};
    for (let i = 0; i < 2; i++) {
      let term2 = 0;
      for (let j = 0; j < 2; j++) term2 += (x[j] * G[i][j] / S[j]) * (tau[i][j] - C[j] / S[j]);
      ln_gamma[`x${i + 1}`] = clamp(C[i] / S[i] + term2, -10, 10);
      gamma[`x${i + 1}`] = Math.exp(ln_gamma[`x${i + 1}`]);
    }
    return { model: 'NRTL', T_K, gamma, ln_gamma };
  }
  return nrtlActivityCoefficients(comp, T, system);
}
