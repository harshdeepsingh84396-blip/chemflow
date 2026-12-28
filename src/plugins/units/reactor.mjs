// ChemFlow Studio - Reactor Design (CSTR & PFR sizing)
// Ideal isothermal reactor sizing for power-law kinetics

/**
 * Arrhenius rate constant.
 * @param {number} A - pre-exponential factor (units depend on reaction order)
 * @param {number} Ea_J_mol - activation energy (J/mol)
 * @param {number} T_K - temperature (K)
 * @param {number} [R=8.314462618] - gas constant J/(mol·K)
 * @returns {number} k
 */
export function arrhenius(A, Ea_J_mol, T_K, R = 8.314462618) {
  if (!(T_K > 0)) throw new Error('T_K must be > 0');
  if (!(A > 0)) throw new Error('A must be > 0');
  return A * Math.exp(-Ea_J_mol / (R * T_K));
}

/**
 * CSTR volume for conversion X of a power-law rate:
 *   -r_A = k * C_A0^n * (1 - X)^n   (n = reaction order, isothermal, liquid/slug flow)
 *   V = F_A0 * X / (-r_A at exit)
 *   with F_A0 = C_A0 * v0  →  V = v0 * X / (k * C_A0^(n-1) * (1 - X)^n)
 * @returns {number} V (m³)
 */
export function cstrVolume({ v0_m3_s, C_A0_mol_m3, X, k, n = 1 }) {
  if (X <= 0 || X >= 1) throw new Error('X must be in (0, 1)');
  if (!(k > 0)) throw new Error('k must be > 0');
  const r_exit = k * Math.pow(C_A0_mol_m3, n) * Math.pow(1 - X, n);
  const F_A0 = C_A0_mol_m3 * v0_m3_s;
  return (F_A0 * X) / r_exit;
}

/**
 * PFR volume for conversion X of a power-law rate:
 *   V = v0 * C_A0^(1-n) / k * integral_0^X dX/(1-X)^n
 *   n = 1:  V = (v0/k) * ln(1/(1-X))          ... for n=1 with C_A0^0
 *   n != 1: V = (v0/(k*(n-1)*C_A0^(n-1))) * (1 - (1-X)^(1-n)) ... wait —
 * Actually for n-th order (n≠1): integral = [1 - (1-X)^(1-n)] / ((n-1) * C_A0^(n-1)) ... 
 * computed directly with adaptive Simpson for generality (handles n=1 and n≠1 uniformly).
 * @returns {number} V (m³)
 */
export function pfrVolume({ v0_m3_s, C_A0_mol_m3, X, k, n = 1 }) {
  if (X <= 0 || X >= 1) throw new Error('X must be in (0, 1)');
  if (!(k > 0)) throw new Error('k must be > 0');

  const integrand = (x) => {
    const C_A = C_A0_mol_m3 * (1 - x);
    return 1 / (k * Math.pow(C_A, n));
  };

  // Adaptive Simpson
  const integrate = (a, b, eps = 1e-8) => {
    const simpson = (lo, hi) => ((hi - lo) / 6) * (integrand(lo) + 4 * integrand((lo + hi) / 2) + integrand(hi));
    const rec = (lo, hi, whole, tol, depth) => {
      const mid = (lo + hi) / 2;
      const left = simpson(lo, mid);
      const right = simpson(mid, hi);
      if (depth > 30 || Math.abs(left + right - whole) <= tol) return left + right + (left + right - whole) / 15;
      return rec(lo, mid, left, tol / 2, depth + 1) + rec(mid, hi, right, tol / 2, depth + 1);
    };
    const whole = simpson(a, b);
    return rec(a, b, whole, eps, 0);
  };

  const integral = integrate(0, X);
  const F_A0 = C_A0_mol_m3 * v0_m3_s;
  return F_A0 * integral;
}

/**
 * Compare reactor types: returns both volumes and the PFR/CSTR volume ratio
 * (PFR is always <= CSTR for positive-order kinetics at same X).
 */
export function sizeReactors(params) {
  const V_cstr = cstrVolume(params);
  const V_pfr = pfrVolume(params);
  return {
    V_cstr_m3: V_cstr,
    V_pfr_m3: V_pfr,
    PFR_over_CSTR: V_pfr / V_cstr,
    advantage: V_pfr < V_cstr ? 'PFR smaller for given conversion' : 'equal',
    conversion: params.X,
    order: params.n
  };
}

export default { arrhenius, cstrVolume, pfrVolume, sizeReactors };
