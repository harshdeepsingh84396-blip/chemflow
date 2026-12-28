// ChemFlow Studio - Shortcut Distillation Design
// Fenske (N_min), Underwood (R_min), Gilliland/Molokanov (N vs R)

/**
 * Fenske equation: minimum theoretical stages at total reflux.
 * @param {Object} p
 * @param {Object} p.xD - distillate mole fractions {lightKey, heavyKey, ...}
 * @param {Object} p.xB - bottoms mole fractions (same keys)
 * @param {number} p.alpha_avg - average relative volatility (light/heavy)
 * @returns {number} N_min (theoretical stages, excluding reboiler by convention note)
 */
export function fenske({ xD, xB, alpha_avg }) {
  const lk = Object.keys(xD)[0]; // light key = first entry
  const hk = Object.keys(xB)[1] || Object.keys(xD)[1];
  const ratioD = xD[lk] / (xD[hk] ?? 1 - xD[lk]);
  const ratioB = (xB[hk] ?? 1 - xB[lk]) / xB[lk];
  if (!(alpha_avg > 1)) throw new Error('alpha_avg must be > 1');
  const N = Math.log(ratioD * ratioB) / Math.log(alpha_avg);
  return Math.ceil(N * 100) / 100;
}

/**
 * Underwood equations: minimum reflux R_min for a saturated liquid feed.
 * First root: sum(alpha_i * z_i / (alpha_i - theta)) = 1 - q
 * R_min + 1 = sum(alpha_i * xD_i / (alpha_i - theta))
 * @param {Array<{alpha:number, z:number, xD:number}>} components - alpha relative to heavy key
 * @param {number} q - feed quality (1 = saturated liquid)
 * @returns {{R_min, theta}}
 */
export function underwood(components, q = 1) {
  const alphas = components.map(c => c.alpha).sort((a, b) => a - b);

  // Solve for theta between the two key alphas (bisection)
  const eq = (theta) =>
    components.reduce((s, c) => s + (c.alpha * c.z) / (c.alpha - theta), 0) - (1 - q);

  let lo = alphas[0] + 1e-6;
  let hi = alphas[alphas.length - 1] - 1e-6;
  // theta lies between adjacent alphas; find bracket where sign changes
  let bracket = null;
  for (let i = 0; i < alphas.length - 1; i++) {
    const a = alphas[i] + 1e-6, b = alphas[i + 1] - 1e-6;
    if (eq(a) * eq(b) < 0) { bracket = [a, b]; break; }
  }
  if (!bracket) throw new Error('Could not bracket Underwood root between relative volatilities');
  [lo, hi] = bracket;

  let theta = 0;
  for (let i = 0; i < 200; i++) {
    theta = (lo + hi) / 2;
    if (eq(lo) * eq(theta) <= 0) hi = theta; else lo = theta;
  }
  theta = (lo + hi) / 2;

  const R_min = components.reduce((s, c) => s + (c.alpha * c.xD) / (c.alpha - theta), 0) - 1;
  return { R_min: Math.max(0, R_min), theta };
}

/**
 * Gilliland correlation (Molokanov analytical fit):
 *   Y = (N - N_min)/(N + 1),  X = (R - R_min)/(R + 1)
 *   Y = 1 - exp[((1 + 54.4X)(X - 1)) / ((11 + 117.2X) * sqrt(X))]
 * @returns {number} N — actual theoretical stages (incl. reboiler)
 */
export function gilliland({ N_min, R, R_min }) {
  if (!(R > R_min)) throw new Error(`R (${R}) must exceed R_min (${R_min})`);
  const X = (R - R_min) / (R + 1);
  if (X <= 0) return Infinity;
  const Y = 1 - Math.exp(((1 + 54.4 * X) * (X - 1)) / ((11 + 117.2 * X) * Math.sqrt(X)));
  // Y = (N - N_min)/(N + 1)  →  N = (Y + N_min) / (1 - Y)
  const N = (Y + N_min) / (1 - Y);
  return Math.ceil(N * 100) / 100;
}

/**
 * Full shortcut column design in one call.
 * @param {Object} p
 * @param {Array} p.components - [{name, alpha, z, xD, xB}] alpha relative to heavy key
 * @param {number} p.q - feed quality
 * @param {number} p.R - operating reflux ratio (commonly 1.2-1.5 × R_min)
 * @returns {{N_min, R_min, theta, N, stages_above_min, reflux_ratio_multiple}}
 */
export function shortcutColumn({ components, q = 1, R }) {
  const { N_min } = fenske({
    xD: { [components[0].name]: components[0].xD, [components[1].name]: components[1].xD },
    xB: { [components[0].name]: components[0].xB, [components[1].name]: components[1].xB },
    alpha_avg: components[0].alpha / components[1].alpha
  });
  const { R_min, theta } = underwood(components, q);
  if (!(R > R_min)) throw new Error(`R=${R} must exceed R_min=${R_min.toFixed(3)}`);
  const N = gilliland({ N_min, R, R_min });
  return {
    N_min,
    R_min: Math.round(R_min * 1000) / 1000,
    theta: Math.round(theta * 1000) / 1000,
    N,
    stages_above_min: Math.round((N - N_min) * 100) / 100,
    reflux_ratio_multiple: Math.round((R / R_min) * 100) / 100
  };
}

/**
 * Kirkbride feed-stage location ratio (approximate):
 * N_R/N_S = [(z_HK/z_LK)(xB_LK/xD_HK)(xB_HK/xD_LK)]^0.206 * (B/D)^1.44 ... simplified
 * Returns feed stage as fraction of stages from top.
 */
export function feedStageFraction({ z_LK, z_HK, xD_LK, xD_HK, xB_LK, xB_HK, B_over_D }) {
  const ratio = Math.pow(
    (z_HK / z_LK) * (xB_LK / xD_HK) * (xB_HK / xD_LK),
    0.206
  ) * Math.pow(B_over_D, 1.44);
  // N_R / N_S = ratio  →  fraction rectifying = ratio / (1 + ratio)
  return ratio / (1 + ratio);
}

export default { fenske, underwood, gilliland, shortcutColumn, feedStageFraction };
