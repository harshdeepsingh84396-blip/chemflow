// ChemFlow Studio - Heat Exchanger Design (LMTD & NTU methods)
// 1-2 shell & tube, TEMA standard sizing

/**
 * Log-mean temperature difference for counter-current flow.
 * When the two temperature differences are nearly equal, falls back to
 * the arithmetic mean to avoid 0/0.
 */
export function lmtd(Thi, Tho, Tci, Tco) {
  const dT1 = Thi - Tco;   // hot in - cold out
  const dT2 = Tho - Tci;   // hot out - cold in
  if (dT1 <= 0 || dT2 <= 0) {
    throw new Error(`Temperature cross: dT1=${dT1.toFixed(2)}, dT2=${dT2.toFixed(2)} — check stream temperatures`);
  }
  if (Math.abs(dT1 - dT2) < 1e-9) return (dT1 + dT2) / 2;
  return (dT1 - dT2) / Math.log(dT1 / dT2);
}

/**
 * LMTD correction factor F for a 1-2 shell-and-tube exchanger
 * (1 shell pass, 2 tube passes).
 *   R = (Thi - Tho) / (Tco - Tci)   (capacity ratio)
 *   P = (Tco - Tci) / (Thi - Tci)   (temperature effectiveness)
 * Returns 1.0 for pure counter-current (F is undefined / >1 guards).
 */
export function correctionFactor_1_2(Thi, Tho, Tci, Tco) {
  const R = (Thi - Tho) / (Tco - Tci);
  const P = (Tco - Tci) / (Thi - Tci);
  if (P <= 0 || P >= 1 || R <= 0) return 1.0;

  const S = Math.sqrt(R * R + 1);
  if (Math.abs(R - 1) < 1e-9) {
    // R = 1 special case
    const num = Math.SQRT2 * (P - 1);
    const den = Math.log((2 - P * (1 + S)) / (2 - P * (1 - S)));
    return den === 0 ? 1 : Math.max(0.1, Math.min(1, num / den));
  }
  const num = S * Math.log((1 - P) / (1 - R * P));
  const den = (R - 1) * Math.log((2 - P * (R + 1 - S)) / (2 - P * (R + 1 + S)));
  if (den === 0) return 1.0;
  const F = num / den;
  if (!isFinite(F) || F <= 0) {
    throw new Error(`Temperature cross in 1-2 exchanger (R=${R.toFixed(2)}, P=${P.toFixed(2)}) — F undefined; use multiple shells`);
  }
  return Math.min(F, 1.0);
}

/**
 * Size a heat exchanger from duty: A = Q / (U * F * LMTD).
 * @param {Object} p
 * @param {number} p.duty_W        - Heat duty (W)
 * @param {number} p.U_W_m2K       - Overall heat transfer coefficient (W/m²·K), typical 200-1500
 * @param {number} p.Thi, p.Tho, p.Tci, p.Tco - stream temperatures (°C or K)
 * @param {string} [p.flow]        - 'counter' (default) or 'parallel'
 * @returns {{area_m2, lmtd_K, F, U, duty_W, n_shells_hint}}
 */
export function sizeHeatExchanger({ duty_W, U_W_m2K, Thi, Tho, Tci, Tco, flow = 'counter' }) {
  if (!(duty_W > 0)) throw new Error('duty_W must be > 0');
  if (!(U_W_m2K > 0)) throw new Error('U must be > 0');

  const dT1 = flow === 'parallel' ? Thi - Tci : Thi - Tco;
  const dT2 = flow === 'parallel' ? Tho - Tco : Tho - Tci;
  let LMTD;
  if (dT1 <= 0 || dT2 <= 0) throw new Error('Temperature cross — no feasible exchanger for these streams');
  LMTD = Math.abs(dT1 - dT2) < 1e-9 ? (dT1 + dT2) / 2 : (dT1 - dT2) / Math.log(dT1 / dT2);

  const F = flow === 'parallel' ? correctionFactor_1_2(Thi, Tho, Tci, Tco) : 1.0;
  const area = duty_W / (U_W_m2K * F * LMTD);

  return {
    area_m2: Math.round(area * 100) / 100,
    lmtd_K: Math.round(LMTD * 100) / 100,
    F: Math.round(F * 1000) / 1000,
    U: U_W_m2K,
    duty_W,
    flow,
    // Rough shell count hint: F < 0.8 suggests more shells in series
    n_shells_hint: F >= 0.8 ? 1 : F >= 0.75 ? 2 : F >= 0.7 ? 4 : 6
  };
}

/**
 * ε-NTU method for counter-current exchangers.
 * @param {number} C_h, C_c - hot/cold capacity rates (W/K)
 * @param {number} effectiveness - target effectiveness (0-1)
 * @returns {{NTU, C_r, C_min, C_max}}
 */
export function ntuRequired(C_h, C_c, effectiveness) {
  const C_min = Math.min(C_h, C_c);
  const C_max = Math.max(C_h, C_c);
  const C_r = C_min / C_max;
  if (effectiveness <= 0 || effectiveness >= 1) throw new Error('effectiveness must be in (0,1)');
  let NTU;
  if (C_r < 1e-9) {
    NTU = -Math.log(1 - effectiveness);
  } else {
    NTU = (1 / (C_r - 1)) * Math.log((effectiveness - 1) / (effectiveness * C_r - 1));
  }
  if (!isFinite(NTU) || NTU <= 0) throw new Error('Unreachable effectiveness for this C_r (max = C_r/(1+C_r) style limit)');
  return { NTU: Math.round(NTU * 1000) / 1000, C_r, C_min, C_max };
}

/**
 * Outlet temperatures from ε-NTU (counter-current).
 */
export function ntuOutlets(C_h, C_c, Thi, Tci, effectiveness) {
  const C_min = Math.min(C_h, C_c);
  const Q_max = C_min * (Thi - Tci);
  const Q = effectiveness * Q_max;
  return {
    Q,
    Tho: Thi - Q / C_h,
    Tco: Tci + Q / C_c,
    effectiveness
  };
}

export default { lmtd, correctionFactor_1_2, sizeHeatExchanger, ntuRequired, ntuOutlets };
