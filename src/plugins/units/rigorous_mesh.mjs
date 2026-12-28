// ============================================================
// ChemFlow Studio - Rigorous Multicomponent Distillation & Flash (MESH)
// MIT License - Zero external dependencies.
//
// K-values (PR, SRK, NRTL-RK, eNRTL, ideal), Bubble/Dew/PT/PH Flash,
// Thomas Tridiagonal Solver, Wang-Henke Coupled MESH Distillation.
// ============================================================

import {
  R_GAS,
  componentData,
  componentCpKjPerKg,
  psatPa,
  latentHeatKjPerKg,
  PengRobinsonEOS,
  SoaveRK_EOS,
  NRTL_RK_EOS,
} from '../../thermo.mjs';
import { computeNRTLGamma } from '../thermo/nrtl.mjs';

const T_REF_K = 298.15;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampK = (v, fallback) => Number.isFinite(v) && v > 0 ? clamp(v, 1e-12, 1e12) : Math.max(1e-12, fallback);

function normVec(components, obj) {
  const out = {};
  let s = 0;
  for (const c of components) {
    const v = Math.max(0, Number.isFinite(obj[c]) ? obj[c] : 0);
    out[c] = v;
    s += v;
  }
  const scale = s > 0 ? 1 / s : 1 / components.length;
  for (const c of components) out[c] = s > 0 ? out[c] * scale : scale;
  return out;
}

function poyntingFactor(comp, T_K, P_Pa, pSat) {
  const d = componentData(comp);
  const Zc = Math.max(0.20, 0.29056 - 0.08775 * d.omega);
  const Tr = clamp(T_K / d.tc, 0.2, 0.99);
  const vL = ((Zc * R_GAS * d.tc) / d.pc) * (Zc ** ((1 - Tr) ** (2 / 7)));
  return Math.exp(clamp((vL * (P_Pa - pSat)) / (R_GAS * T_K), -5, 5));
}

/** Electrolyte-NRTL water activity adjustment and salt ionic strength. */
export function computeElectrolyteWaterActivity(T_K, ions) {
  if (!ions || typeof ions !== 'object' || Object.keys(ions).length === 0) {
    return { I_x: 0, I_m: 0, A_phi: 0, x_w_ion: 1, gamma_w_pdh: 1, gamma_w_sr: 1, activityWater: 1, waterFactor: 1 };
  }
  const nWater = 1.0 / 0.01801528;
  let sumMolality = 0;
  let I_m = 0;
  for (const spec of Object.values(ions)) {
    const m = Math.max(0, Number(spec.molality) || 0);
    const z = Number(spec.charge) || 0;
    sumMolality += m;
    I_m += 0.5 * m * z * z;
  }
  const totalMoles = nWater + sumMolality;
  const x_w_ion = nWater / totalMoles;
  const I_x = I_m / totalMoles;
  const A_phi = Math.max(0.2, 0.3915 + 0.00093 * (T_K - 298.15));
  const gamma_w_pdh = Math.exp((2 * A_phi * (I_x ** 1.5)) / (1 + 14.9 * Math.sqrt(Math.max(0, I_x))));
  const xIon = 1 - x_w_ion;
  const gamma_w_sr = Math.exp(clamp((-0.025 - 0.0012 * I_m) * (xIon * xIon) * 100, -2.0, 0.5));
  const activityWater = clamp(x_w_ion * gamma_w_pdh * gamma_w_sr, 1e-6, 1.0);
  return { I_x, I_m, A_phi, x_w_ion, gamma_w_pdh, gamma_w_sr, activityWater, waterFactor: activityWater };
}

// ============================================================
// 1. Rigorous K-Value Engine
// ============================================================

/** Exact SRK fugacity coefficients (works around PR formula inside SoaveRK_EOS). */
function srkFugacityCoeffs(eos, Z) {
  const out = {};
  const logTerm = Math.log(1 + eos.B / Math.max(Z, 1e-12));
  const aOverB = eos.A / Math.max(eos.B, 1e-12);
  for (const i of eos.components) {
    let sumAj = 0;
    for (const j of eos.components) sumAj += eos.composition[j] * Math.sqrt(eos.ai[i] * eos.ai[j]);
    const biOverB = eos.bi[i] / eos.b;
    const lnPhi = biOverB * (Z - 1) - Math.log(Math.max(Z - eos.B, 1e-12))
      - aOverB * (2 * (sumAj / eos.a) - biOverB) * logTerm;
    out[i] = Math.exp(clamp(lnPhi, -30, 30));
  }
  return out;
}

function vaporFugacityPR(comps, yNorm, T, P, tryNrtlFallback) {
  try {
    const eosV = new PengRobinsonEOS(yNorm, T, P);
    return eosV.fugacityCoefficients(eosV.Zv);
  } catch {
    if (tryNrtlFallback) {
      try {
        const eos = new NRTL_RK_EOS(yNorm, T, P);
        return eos.fugacityCoefficients(eos.Zv);
      } catch { /* fall through to ideal vapor */ }
    }
    return Object.fromEntries(comps.map((c) => [c, 1.0]));
  }
}

function kIdeal(comps, T, P) {
  const K = {};
  for (const c of comps) K[c] = Math.max(1e-12, psatPa(c, T) / P);
  return K;
}

function kCubicEOS(comps, xNorm, yNorm, T, P, isSRK) {
  const EOSClass = isSRK ? SoaveRK_EOS : PengRobinsonEOS;
  const eosL = new EOSClass(xNorm, T, P);
  const eosV = new EOSClass(yNorm, T, P);
  const getPhi = (eos, Z) => (isSRK ? srkFugacityCoeffs(eos, Z) : eos.fugacityCoefficients(Z));
  const twoRoots = (eos) => eos.roots.length >= 2 && Math.abs(eos.Zv - eos.Zl) > 1e-4;
  const K = {};

  if (twoRoots(eosL)) {
    const phiL = getPhi(eosL, eosL.Zl);
    const phiV = getPhi(eosV, twoRoots(eosV) ? eosV.Zv : eosV.roots[eosV.roots.length - 1]);
    for (const c of comps) K[c] = clampK(phiL[c] / Math.max(phiV[c], 1e-30), psatPa(c, T) / P);
    return K;
  }

  const phiV = getPhi(eosV, eosV.Zv);
  for (const c of comps) {
    const psat = psatPa(c, T);
    const pSatEff = Math.min(psat, componentData(c).pc * 0.999);
    let phiSat = 1.0;
    try {
      const eosPure = new EOSClass({ [c]: 1.0 }, T, Math.max(1, pSatEff));
      phiSat = getPhi(eosPure, eosPure.Zv)[c] || 1.0;
    } catch { phiSat = 1.0; }
    K[c] = clampK((psat * phiSat * poyntingFactor(c, T, P, pSatEff)) / (Math.max(phiV[c], 1e-6) * P), psat / P);
  }
  return K;
}

function kActivity(comps, xNorm, yNorm, T, P, ions, useEnrtl) {
  const gamma = computeNRTLGamma(comps, xNorm, T);
  const phiV = vaporFugacityPR(comps, yNorm, T, P, !useEnrtl);
  const elec = useEnrtl ? computeElectrolyteWaterActivity(T, ions) : null;
  const hasIons = useEnrtl && ions && Object.keys(ions).length > 0;
  const saltOut = hasIons ? Math.exp(0.18 * elec.I_m) : 1.0;
  const K = {};
  for (const c of comps) {
    const psat = psatPa(c, T);
    const pv = Number.isFinite(phiV[c]) && phiV[c] > 0.05 ? phiV[c] : 1.0;
    const ionFactor = useEnrtl ? (c === 'water' ? elec.waterFactor : saltOut) : 1.0;
    K[c] = clampK((gamma[c] * ionFactor * psat * poyntingFactor(c, T, P, psat)) / (pv * P), psat / P);
  }
  return K;
}

const K_MODEL_MAP = {
  IDEAL: (ctx) => kIdeal(ctx.comps, ctx.T, ctx.P),
  PR: (ctx) => kCubicEOS(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, false),
  SRK: (ctx) => kCubicEOS(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, true),
  'NRTL-RK': (ctx) => kActivity(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, null, false),
  NRTL_RK: (ctx) => kActivity(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, null, false),
  NRTL: (ctx) => kActivity(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, null, false),
  ENRTL: (ctx) => kActivity(ctx.comps, ctx.x, ctx.y, ctx.T, ctx.P, ctx.ions, true),
};

/** Compute vapor-liquid equilibrium K-values (K_i = y_i / x_i). */
export function computeKValues({ components, x, y, T_K, P_Pa, model = 'PR', ions = null }) {
  const comps = components?.length ? components : Object.keys(x || {});
  const xNorm = normVec(comps, x || {});
  const yNorm = normVec(comps, y || xNorm);
  const fn = K_MODEL_MAP[String(model || 'PR').toUpperCase()];
  if (!fn) throw new Error(`Unknown thermodynamic model "${model}". Use PR, SRK, NRTL-RK, eNRTL, or ideal.`);
  return fn({ comps, x: xNorm, y: yNorm, T: clamp(T_K, 10, 2000), P: Math.max(1, P_Pa), ions });
}

// ============================================================
// Enthalpy Helpers (kJ/mol relative to liquid at 298.15 K)
// ============================================================

function mixtureEnthalpy(components, frac, T_K, isVapor) {
  let h = 0;
  for (const c of components) {
    const zi = frac[c] || 0;
    if (zi <= 0) continue;
    const d = componentData(c);
    const cpL = componentCpKjPerKg(c, T_K, 'liquid');
    const hvap = isVapor ? latentHeatKjPerKg(c, Math.min(T_K, d.tc * 0.99)) : 0;
    h += zi * (d.mw / 1000) * (cpL * (T_K - T_REF_K) + hvap);
  }
  return h;
}

export const liquidEnthalpyKjPerMol = (components, x, T_K) => mixtureEnthalpy(components, x, T_K, false);
export const vaporEnthalpyKjPerMol = (components, y, T_K) => mixtureEnthalpy(components, y, T_K, true);

function stageEnthalpies(components, x, y, T) {
  const N = T.length;
  const hL = new Float64Array(N);
  const hV = new Float64Array(N);
  for (let j = 0; j < N; j++) {
    hL[j] = liquidEnthalpyKjPerMol(components, x[j], T[j]);
    hV[j] = vaporEnthalpyKjPerMol(components, y[j], T[j]);
  }
  return { hL, hV };
}

// ============================================================
// 2. Rigorous Bubble Point, Dew Point, PT Flash, PH Flash
// ============================================================

function estimateTb(components, comp, P_Pa) {
  const pFactor = clamp(P_Pa / 101325, 0.01, 100) ** 0.08;
  const t = components.reduce((s, c) => s + (comp[c] || 0) * componentData(c).tb * pFactor, 0);
  return clamp(t, 50, 1200);
}

/** Shared bracketed bisection with safeguarded secant acceleration. */
function solveBracketedRoot({ lo, hi, evalFn, tol, maxIter, expand = false, tolWidth = 1e-7 }) {
  let rLo = evalFn(lo);
  let rHi = evalFn(hi);
  if (expand) {
    for (let e = 0; e < 12 && rLo.f > 0; e++) { lo = Math.max(30, lo - 40); rLo = evalFn(lo); }
    for (let e = 0; e < 12 && rHi.f < 0; e++) { hi = Math.min(1500, hi + 50); rHi = evalFn(hi); }
  }
  let x = 0.5 * (lo + hi);
  let best = evalFn(x);
  let iter = 0;
  let converged = false;
  for (iter = 1; iter <= maxIter; iter++) {
    if (Math.abs(best.f) < tol || Math.abs(hi - lo) < tolWidth) { converged = true; break; }
    let next = 0.5 * (lo + hi);
    if (Math.abs(rHi.f - rLo.f) > 1e-12) {
      const tSec = lo - rLo.f * (hi - lo) / (rHi.f - rLo.f);
      if (tSec > lo + 0.05 * (hi - lo) && tSec < hi - 0.05 * (hi - lo)) next = tSec;
    }
    x = next;
    best = evalFn(x);
    if (best.f < 0) { lo = x; rLo = best; } else { hi = x; rHi = best; }
  }
  return { x, best, iterations: iter, converged };
}

function solveSaturationPoint({ isBubble, components, fixed, P_Pa, model = 'PR', ions = null, T_guess = null, maxIter = 80, tol = 1e-7 }) {
  const comps = components?.length ? components : Object.keys(fixed);
  const fNorm = normVec(comps, fixed);
  const T0 = T_guess && Number.isFinite(T_guess) ? T_guess : estimateTb(comps, fNorm, P_Pa);
  const other = { ...fNorm };

  const evalFn = (T) => {
    let K = {};
    let sum = 1;
    for (let k = 0; k < 4; k++) {
      K = computeKValues({ components: comps, x: isBubble ? fNorm : other, y: isBubble ? other : fNorm, T_K: T, P_Pa, model, ions });
      sum = 0;
      const upd = {};
      for (const c of comps) {
        upd[c] = isBubble ? K[c] * fNorm[c] : fNorm[c] / Math.max(K[c], 1e-12);
        sum += upd[c];
      }
      if (sum > 0) for (const c of comps) other[c] = upd[c] / sum;
      if (Math.abs(sum - 1) < 1e-9) break;
    }
    return { f: isBubble ? sum - 1 : 1 - sum, K, sum };
  };

  const { x: T_K, best, iterations, converged } = solveBracketedRoot({
    lo: Math.max(50, T0 - 40), hi: Math.min(1200, T0 + 40), evalFn, tol, maxIter, expand: true,
  });
  const otherFinal = {};
  for (const c of comps) {
    otherFinal[c] = (isBubble ? best.K[c] * fNorm[c] : fNorm[c] / Math.max(best.K[c], 1e-12)) / (best.sum || 1);
  }
  return isBubble
    ? { T_K, x: fNorm, y: otherFinal, K: best.K, sumKX: best.sum, iterations, converged, model }
    : { T_K, x: otherFinal, y: fNorm, K: best.K, sumYK: best.sum, iterations, converged, model };
}

/** Rigorous bubble-point temperature: sum(K_i * x_i) = 1. */
export const rigorousBubblePoint = ({ x, ...rest }) => solveSaturationPoint({ isBubble: true, fixed: x, ...rest });

/** Rigorous dew-point temperature: sum(y_i / K_i) = 1. */
export const rigorousDewPoint = ({ y, ...rest }) => solveSaturationPoint({ isBubble: false, fixed: y, ...rest });

function solveRachfordRiceK(components, z, K) {
  const g = (beta) => components.reduce((s, c) => s + (z[c] * (K[c] - 1)) / (1 + beta * (K[c] - 1)), 0);
  if (g(0) <= 0) return { beta: 0, phase: 'liquid' };
  if (g(1) >= 0) return { beta: 1, phase: 'vapor' };
  let lo = 0;
  let hi = 1;
  let mid = 0.5;
  for (let i = 0; i < 80; i++) {
    mid = 0.5 * (lo + hi);
    const gm = g(mid);
    if (Math.abs(gm) < 1e-12 || hi - lo < 1e-12) break;
    if (gm > 0) lo = mid; else hi = mid;
  }
  return { beta: mid, phase: 'two-phase' };
}

/** Rigorous PT Flash using successive substitution on K-values + Rachford-Rice. */
export function rigorousPTFlash({ components, z, T_K, P_Pa, model = 'PR', ions = null, maxIter = 80, tol = 1e-8 }) {
  const comps = components?.length ? components : Object.keys(z);
  const zNorm = normVec(comps, z);
  let K = computeKValues({ components: comps, x: zNorm, y: zNorm, T_K, P_Pa, model: 'ideal', ions });
  let x = { ...zNorm };
  let y = { ...zNorm };
  let V = 0;
  let phase = 'liquid';
  let maxResidual = Infinity;
  let converged = false;
  let iter = 0;

  for (iter = 1; iter <= maxIter; iter++) {
    const Knew = computeKValues({ components: comps, x, y, T_K, P_Pa, model, ions });
    const rr = solveRachfordRiceK(comps, zNorm, Knew);
    V = rr.beta;
    phase = rr.phase;
    const xNew = {};
    const yNew = {};

    for (const c of comps) {
      if (phase === 'liquid') { xNew[c] = zNorm[c]; yNew[c] = Knew[c] * zNorm[c]; }
      else if (phase === 'vapor') { yNew[c] = zNorm[c]; xNew[c] = zNorm[c] / Math.max(Knew[c], 1e-12); }
      else { xNew[c] = zNorm[c] / (1 + V * (Knew[c] - 1)); yNew[c] = Knew[c] * xNew[c]; }
    }
    const xNext = normVec(comps, xNew);
    const yNext = normVec(comps, yNew);
    maxResidual = 0;
    for (const c of comps) {
      const rK = Math.abs(Math.log(Math.max(Knew[c], 1e-12) / Math.max(K[c], 1e-12)));
      maxResidual = Math.max(maxResidual, rK, Math.abs(xNext[c] - x[c]), Math.abs(yNext[c] - y[c]));
    }
    K = Knew;
    x = xNext;
    y = yNext;
    if (maxResidual < tol) { converged = true; break; }
  }
  return { phase, V, L: 1 - V, x, y, K, T_K, P_Pa, iterations: iter, converged, maxResidual, model };
}

/** Rigorous PH Flash: find T such that mixture enthalpy equals H_target_kJ_mol at P_Pa. */
export function rigorousPHFlash({
  components, z, H_target_kJ_mol, P_Pa, model = 'PR', ions = null, T_lo = 150, T_hi = 700, tol = 1e-5, maxIter = 80,
}) {
  const comps = components?.length ? components : Object.keys(z);
  const zNorm = normVec(comps, z);
  const evalFn = (T) => {
    const flash = rigorousPTFlash({ components: comps, z: zNorm, T_K: T, P_Pa, model, ions });
    const H = flash.L * liquidEnthalpyKjPerMol(comps, flash.x, T) + flash.V * vaporEnthalpyKjPerMol(comps, flash.y, T);
    return { f: H - H_target_kJ_mol, H, flash };
  };
  const { best, iterations, converged } = solveBracketedRoot({ lo: T_lo, hi: T_hi, evalFn, tol, maxIter, tolWidth: 1e-6 });
  return { ...best.flash, H_kJ_mol: best.H, H_target_kJ_mol, H_error_kJ_mol: best.f, iterations, converged };
}

// ============================================================
// 3. Thomas Algorithm Tridiagonal Matrix Solver
// ============================================================

const safeDenom = (v) => Math.abs(v) > 1e-30 ? v : (v < 0 ? -1e-30 : 1e-30);

/** Solve tridiagonal system a[j]*x[j-1] + b[j]*x[j] + c[j]*x[j+1] = d[j]. */
export function solveTridiagonal(a, b, c, d) {
  const n = b.length;
  if (n === 0) return [];
  if (n === 1) return [d[0] / safeDenom(b[0])];
  const cp = new Float64Array(n);
  const dp = new Float64Array(n);
  const x = new Array(n);
  let denom = safeDenom(b[0]);
  cp[0] = c[0] / denom;
  dp[0] = d[0] / denom;
  for (let j = 1; j < n; j++) {
    denom = safeDenom(b[j] - a[j] * cp[j - 1]);
    cp[j] = j < n - 1 ? c[j] / denom : 0;
    dp[j] = (d[j] - a[j] * dp[j - 1]) / denom;
  }
  x[n - 1] = dp[n - 1];
  for (let j = n - 2; j >= 0; j--) x[j] = dp[j] - cp[j] * x[j + 1];
  return x;
}

export const thomasTridiagonal = solveTridiagonal;

// ============================================================
// 4. Coupled MESH Distillation Solver (Wang-Henke Bubble Point)
// ============================================================

function solveStageMaterialBalances(components, N, F, z, L, V, K, D, B, isPartial) {
  const xSolved = Array.from({ length: N }, () => ({}));
  for (const c of components) {
    const a = new Float64Array(N);
    const b = new Float64Array(N);
    const cc = new Float64Array(N);
    const d = new Float64Array(N);

    b[0] = isPartial ? -(L[0] + D * K[0][c]) : -(L[0] + D);
    cc[0] = V[1] * K[1][c];
    for (let j = 1; j < N - 1; j++) {
      a[j] = L[j - 1];
      b[j] = -(L[j] + V[j] * K[j][c]);
      cc[j] = V[j + 1] * K[j + 1][c];
      d[j] = -F[j] * z[c];
    }
    a[N - 1] = L[N - 2];
    b[N - 1] = -(B + V[N - 1] * K[N - 1][c]);
    d[N - 1] = -F[N - 1] * z[c];

    const xc = solveTridiagonal(a, b, cc, d);
    for (let j = 0; j < N; j++) xSolved[j][c] = Math.max(0, Number.isFinite(xc[j]) ? xc[j] : 0);
  }
  return xSolved;
}

function updateStageFlows(L, V, F, hL, hV, hD, hF, Q_c, D, R, B, F_total, dampingFlow) {
  let cumF = 0;
  for (let j = 1; j < L.length - 1; j++) {
    cumF += F[j];
    const vNew = (D * (hD - hL[j]) - Q_c - cumF * (hF - hL[j])) / Math.max(1.0, hV[j + 1] - hL[j]);
    if (Number.isFinite(vNew)) {
      V[j + 1] = V[j + 1] + dampingFlow * (clamp(vNew, 0.05 * D, 10.0 * F_total) - V[j + 1]);
      L[j] = Math.max(0.05 * D, V[j + 1] - D + cumF);
    }
  }
  L[0] = R * D;
  V[1] = L[0] + D;
  L[L.length - 1] = B;
}

function buildStagesAndResiduals({ components, N, F, z, L, V, x, y, K, T, D, B, F_total, hF, hD, hB, Q_c, Q_r, distComp, botComp, maxDeltaT, maxDeltaX }) {
  let maxComponentMassError = 0;
  for (const c of components) {
    maxComponentMassError = Math.max(maxComponentMassError, Math.abs(F_total * z[c] - (D * distComp[c] + B * botComp[c])));
  }
  const energyBalanceError_kW = (F_total * hF + Q_r + Q_c) - (D * hD + B * hB);
  const energyScale = Math.max(1.0, Math.abs(Q_r) + Math.abs(Q_c) + Math.abs(F_total * hF));
  let maxSumXError = 0;
  let maxSumYError = 0;
  const stages = [];

  for (let j = 0; j < N; j++) {
    const sumX = components.reduce((s, c) => s + x[j][c], 0);
    const sumY = components.reduce((s, c) => s + y[j][c], 0);
    maxSumXError = Math.max(maxSumXError, Math.abs(sumX - 1));
    maxSumYError = Math.max(maxSumYError, Math.abs(sumY - 1));

    let massResidual = 0;
    for (const c of components) {
      const inM = F[j] * z[c] + (j > 0 ? L[j - 1] * x[j - 1][c] : 0) + (j < N - 1 ? V[j + 1] * y[j + 1][c] : 0);
      const outM = (j === 0 ? L[0] * x[0][c] + D * distComp[c]
        : j === N - 1 ? B * x[N - 1][c] + V[N - 1] * y[N - 1][c]
          : L[j] * x[j][c] + V[j] * y[j][c]);
      massResidual = Math.max(massResidual, Math.abs(inM - outM));
    }
    stages.push({ stage: j, T_K: T[j], L: L[j], V: V[j], x: { ...x[j] }, y: { ...y[j] }, K: { ...K[j] }, sumX, sumY, massResidual });
  }

  return {
    stages,
    residuals: {
      maxComponentMassError,
      maxTotalMassError: Math.abs(F_total - (D + B)),
      maxSumXError,
      maxSumYError,
      energyBalanceError_kW,
      relativeEnergyError: Math.abs(energyBalanceError_kW) / energyScale,
      maxDeltaT,
      maxDeltaX,
    },
  };
}

/** Solve rigorous multicomponent distillation using coupled MESH equations. */
export function solveRigorousMESH(options = {}) {
  const {
    feed = { m_dot_mol_s: 100, z: { benzene: 0.5, toluene: 0.5 }, T_K: 365, q: 1.0 },
    nStages = 15,
    feedStage = Math.floor(nStages / 2),
    refluxRatio = 2.5,
    distillateRate = null,
    pressure_Pa = 101325,
    condenserType = 'total',
    thermoModel = 'PR',
    ions = null,
    maxIter = 120,
    tol = 1e-5,
  } = options;

  const zRaw = feed.z || { benzene: 0.5, toluene: 0.5 };
  const components = options.components?.length ? options.components : Object.keys(zRaw);
  const z = normVec(components, zRaw);
  const F_total = Math.max(1e-6, Number(feed.m_dot_mol_s) || 100);
  const q = Number.isFinite(feed.q) ? feed.q : 1.0;
  const N = Math.max(3, Math.floor(nStages));
  const fStage = clamp(Math.floor(feedStage), 1, N - 2);
  const R = Math.max(0.05, Number(refluxRatio) || 1.5);
  const D = clamp(distillateRate !== null && Number.isFinite(distillateRate) ? distillateRate : 0.5 * F_total, 1e-4 * F_total, 0.9999 * F_total);
  const B = F_total - D;
  const isPartial = String(condenserType).toLowerCase() === 'partial';

  const F = new Float64Array(N);
  F[fStage] = F_total;

  const feedBub = rigorousBubblePoint({ components, x: z, P_Pa: pressure_Pa, model: thermoModel, ions });
  const feedDew = rigorousDewPoint({ components, y: z, P_Pa: pressure_Pa, model: thermoModel, ions });
  const hF = q * liquidEnthalpyKjPerMol(components, z, feedBub.T_K) + (1 - q) * vaporEnthalpyKjPerMol(components, z, feedDew.T_K);

  const L = new Float64Array(N);
  const V = new Float64Array(N);
  const L_rect = R * D;
  const V_rect = (R + 1) * D;
  const L_strip = L_rect + q * F_total;
  const V_strip = V_rect - (1 - q) * F_total;
  L[0] = L_rect;
  V[0] = isPartial ? D : 0;
  for (let j = 1; j < N - 1; j++) {
    L[j] = j < fStage ? L_rect : L_strip;
    V[j] = j <= fStage ? V_rect : V_strip;
  }
  L[N - 1] = B;
  V[N - 1] = Math.max(0.05 * D, V_strip);

  const T_top = Math.min(feedBub.T_K, feedDew.T_K) - 8;
  const T_bot = Math.max(feedBub.T_K, feedDew.T_K) + 12;
  const T = Float64Array.from({ length: N }, (_, j) => T_top + (T_bot - T_top) * (j / (N - 1)));
  let x = Array.from({ length: N }, () => ({ ...z }));
  let y = Array.from({ length: N }, () => ({ ...z }));
  let K = Array.from({ length: N }, (_, j) =>
    computeKValues({ components, x: x[j], y: y[j], T_K: T[j], P_Pa: pressure_Pa, model: thermoModel, ions }));

  const isNonIdeal = String(thermoModel).toUpperCase().includes('NRTL');
  const dampingT = isNonIdeal ? 0.55 : 0.70;
  const dampingX = isNonIdeal ? 0.65 : 1.0;
  let Q_c = 0;
  let Q_r = 0;
  let converged = false;
  let iter = 0;
  let maxDeltaT = Infinity;
  let maxDeltaX = Infinity;

  for (let it = 1; it <= maxIter; it++) {
    iter = it;
    for (let j = 0; j < N; j++) {
      K[j] = computeKValues({ components, x: x[j], y: y[j], T_K: T[j], P_Pa: pressure_Pa, model: thermoModel, ions });
    }
    const xSolved = solveStageMaterialBalances(components, N, F, z, L, V, K, D, B, isPartial);

    maxDeltaX = 0;
    for (let j = 0; j < N; j++) {
      const xn = normVec(components, xSolved[j]);
      const xD = {};
      for (const c of components) {
        maxDeltaX = Math.max(maxDeltaX, Math.abs(xn[c] - x[j][c]));
        xD[c] = x[j][c] + dampingX * (xn[c] - x[j][c]);
      }
      x[j] = normVec(components, xD);
    }

    maxDeltaT = 0;
    for (let j = 0; j < N; j++) {
      const bp = rigorousBubblePoint({ components, x: x[j], P_Pa: pressure_Pa, model: thermoModel, ions, T_guess: T[j], maxIter: 40, tol: 1e-6 });
      maxDeltaT = Math.max(maxDeltaT, Math.abs(bp.T_K - T[j]));
      T[j] += dampingT * (bp.T_K - T[j]);
      y[j] = normVec(components, bp.y);
      K[j] = bp.K;
    }

    const { hL, hV } = stageEnthalpies(components, x, y, T);
    const hD = isPartial ? hV[0] : hL[0];
    Q_c = L[0] * hL[0] + D * hD - V[1] * hV[1];
    if (it > 1 && (maxDeltaT > 0.05 || maxDeltaX > 1e-3)) {
      updateStageFlows(L, V, F, hL, hV, hD, hF, Q_c, D, R, B, F_total, 0.45);
    }
    Q_r = B * hL[N - 1] + V[N - 1] * hV[N - 1] - L[N - 2] * hL[N - 2] - F[N - 1] * hF;
    if (it >= 3 && maxDeltaT < tol * 200 && maxDeltaX < tol * 10) { converged = true; break; }
  }

  for (let j = 0; j < N; j++) {
    K[j] = computeKValues({ components, x: x[j], y: y[j], T_K: T[j], P_Pa: pressure_Pa, model: thermoModel, ions });
    const yRaw = {};
    for (const c of components) yRaw[c] = K[j][c] * x[j][c];
    y[j] = normVec(components, yRaw);
  }
  const { hL, hV } = stageEnthalpies(components, x, y, T);
  const hD = isPartial ? hV[0] : hL[0];
  const hB = hL[N - 1];
  Q_c = L[0] * hL[0] + D * hD - V[1] * hV[1];
  Q_r = B * hB + V[N - 1] * hV[N - 1] - L[N - 2] * hL[N - 2] - F[N - 1] * hF;

  const distComp = isPartial ? { ...y[0] } : { ...x[0] };
  const botComp = { ...x[N - 1] };
  const { stages, residuals } = buildStagesAndResiduals({
    components, N, F, z, L, V, x, y, K, T, D, B, F_total, hF, hD, hB, Q_c, Q_r, distComp, botComp, maxDeltaT, maxDeltaX,
  });

  return {
    converged, iterations: iter, thermoModel,
    condenserType: isPartial ? 'partial' : 'total',
    nStages: N, feedStage: fStage, refluxRatio: R,
    distillate: { flow_mol_s: D, composition: distComp, T_K: T[0] },
    bottoms: { flow_mol_s: B, composition: botComp, T_K: T[N - 1] },
    duties: { condenser_kW: Q_c, reboiler_kW: Q_r },
    stages, residuals,
    equationTrail: [
      'M: A_j * x_{j-1,i} + B_j * x_{j,i} + C_j * x_{j+1,i} = -F_j * z_i (Thomas tridiagonal solver)',
      `E: y_{j,i} = K_{j,i}(T_j, x_j, y_j) * x_{j,i} [${thermoModel}]`,
      'S: sum_i x_{j,i} = 1, sum_i K_{j,i} * x_{j,i} = 1 (bubble-point T update)',
      'H: F*h_F + Q_r + Q_c = D*h_D + B*h_B (coupled stage enthalpy balance)',
    ],
  };
}

export default {
  computeKValues, computeElectrolyteWaterActivity,
  liquidEnthalpyKjPerMol, vaporEnthalpyKjPerMol,
  rigorousBubblePoint, rigorousDewPoint,
  rigorousPTFlash, rigorousPHFlash,
  solveTridiagonal, thomasTridiagonal, solveRigorousMESH,
};
