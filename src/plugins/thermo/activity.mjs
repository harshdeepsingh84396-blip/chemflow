// ============================================================
// ChemFlow Studio - Unified Activity Coefficient API
// Supports NRTL, UNIFAC, Wilson, and UNIQUAC
// ============================================================

import { nrtlActivityCoefficients } from './nrtl.mjs';
import { unifacActivityCoefficients } from './unifac.mjs';
import { WilsonActivity, UNIQUACActivity, normalizeComposition } from '../../thermo.mjs';

/**
 * Calculate activity coefficients using the specified thermodynamic model.
 * @param {Object} comp - Mole fraction map { component: x_i }
 * @param {number} [T=298.15] - Temperature [K]
 * @param {string} [method='NRTL'] - 'NRTL' | 'UNIFAC' | 'WILSON' | 'UNIQUAC'
 * @param {Object} [options={}] - Optional model-specific parameters
 * @returns {Promise<{ model: string, T_K: number, composition: Object, gamma: Object, ln_gamma: Object }>}
 */
export async function activityCoeff(comp, T = 298.15, method = 'NRTL', options = {}) {
  if (!comp || typeof comp !== 'object' || Object.keys(comp).length === 0) {
    return { gamma: 1.0, ln_gamma: 0.0 };
  }
  const m = String(method || 'NRTL').toUpperCase();
  const T_K = Number.isFinite(Number(T)) && Number(T) > 0 ? Number(T) : 298.15;

  if (m === 'NRTL') {
    return nrtlActivityCoefficients(comp, T_K, options?.params || null);
  }
  if (m === 'UNIFAC') {
    return unifacActivityCoefficients(comp, T_K, options?.groups || null);
  }
  if (m === 'WILSON' || m === 'UNIQUAC') {
    const allKeys = Object.keys(comp);
    const positiveComp = {};
    for (const k of allKeys) {
      const val = Number(comp[k]);
      if (!Number.isFinite(val) || val < 0) {
        throw new Error(`Invalid mole fraction for "${k}": ${comp[k]}`);
      }
      if (val > 0) positiveComp[k] = val;
    }
    const gamma = {};
    const ln_gamma = {};
    if (Object.keys(positiveComp).length > 0) {
      const positiveNorm = normalizeComposition(positiveComp);
      const posKeys = Object.keys(positiveNorm);
      const arr = m === 'WILSON'
        ? WilsonActivity(positiveNorm, T_K)
        : UNIQUACActivity(positiveNorm, T_K);
      for (let i = 0; i < posKeys.length; i++) {
        const k = posKeys[i];
        const g = Number.isFinite(arr[i]) && arr[i] > 0 ? arr[i] : 1.0;
        gamma[k] = g;
        ln_gamma[k] = Math.log(Math.max(g, 1e-12));
      }
    }
    for (const k of allKeys) {
      if (!Object.prototype.hasOwnProperty.call(gamma, k)) {
        gamma[k] = 1.0;
        ln_gamma[k] = 0.0;
      }
    }
    return { model: m, T_K, composition: comp, gamma, ln_gamma };
  }
  throw new Error(`Unsupported activity model "${method}". Use NRTL, UNIFAC, WILSON, or UNIQUAC.`);
}
