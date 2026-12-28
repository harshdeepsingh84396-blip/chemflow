/**
 * ASURA 2.0 / ChemFlow Studio — Self-Healing Numerical Solver
 * Automatic instability detection (NaN, Infinity, zero derivative, divergence)
 * with fallback ladder: Newton-Raphson -> Damped Newton -> Secant -> Brent/Bisection.
 * Pure `**` exponentiation throughout (zero bitwise `^`).
 * @license MIT
 */

export const SOLVER_STRATEGIES = [
  'newton_raphson',
  'damped_newton',
  'secant',
  'bisection',
];

function numericalDeriv(f, x) {
  const h = Math.max(1e-7, Math.abs(x) * 1e-6);
  return (f(x + h) - f(x - h)) / (2 * h);
}

function tryNewton(f, df, x0, tol, maxIter, damped = false) {
  let x = x0;
  for (let i = 0; i < maxIter; i++) {
    const fx = f(x);
    if (!Number.isFinite(fx)) return { ok: false, reason: `Non-finite f(x) at iter ${i}` };
    if (Math.abs(fx) <= tol) return { ok: true, root: x, residual: fx, iterations: i + 1 };
    const dfx = df ? df(x) : numericalDeriv(f, x);
    if (!Number.isFinite(dfx) || Math.abs(dfx) < 1e-14) {
      return { ok: false, reason: `Near-zero/non-finite derivative (${dfx}) at iter ${i}` };
    }
    let step = fx / dfx;
    if (!Number.isFinite(step)) return { ok: false, reason: `Non-finite step at iter ${i}` };
    if (damped) {
      let alpha = 1.0;
      let accepted = false;
      while (alpha >= 1 / 256) {
        const xn = x - alpha * step;
        const fn = f(xn);
        if (Number.isFinite(fn) && Math.abs(fn) < Math.abs(fx)) {
          x = xn;
          accepted = true;
          break;
        }
        alpha *= 0.5;
      }
      if (!accepted) return { ok: false, reason: `Backtracking line search stalled at iter ${i}` };
    } else {
      x -= step;
    }
    if (!Number.isFinite(x) || Math.abs(x) > 1e12) {
      return { ok: false, reason: `Diverged x=${x} at iter ${i}` };
    }
  }
  return { ok: false, reason: `Max iterations (${maxIter}) reached` };
}

function trySecant(f, x0, x1, tol, maxIter) {
  let a = x0;
  let b = x1;
  let fa = f(a);
  let fb = f(b);
  for (let i = 0; i < maxIter; i++) {
    if (!Number.isFinite(fa) || !Number.isFinite(fb)) {
      return { ok: false, reason: `Non-finite value at iter ${i}` };
    }
    if (Math.abs(fb) <= tol) return { ok: true, root: b, residual: fb, iterations: i + 1 };
    const denom = fb - fa;
    if (Math.abs(denom) < 1e-15) return { ok: false, reason: `Flat secant slope at iter ${i}` };
    const c = b - fb * (b - a) / denom;
    if (!Number.isFinite(c) || Math.abs(c) > 1e12) {
      return { ok: false, reason: `Secant diverged c=${c} at iter ${i}` };
    }
    a = b; fa = fb; b = c; fb = f(b);
  }
  return { ok: false, reason: `Max iterations (${maxIter}) reached` };
}

function findBracket(f, center, span = 1.0) {
  const f0 = f(center);
  if (Number.isFinite(f0) && f0 === 0) return [center, center];
  for (let k = 0; k < 20; k++) {
    const r = span * 2 ** k;
    const lo = center - r;
    const hi = center + r;
    const flo = f(lo);
    const fhi = f(hi);
    if (Number.isFinite(flo) && Number.isFinite(f0) && flo * f0 <= 0) return [lo, center];
    if (Number.isFinite(fhi) && Number.isFinite(f0) && f0 * fhi <= 0) return [center, hi];
    if (Number.isFinite(flo) && Number.isFinite(fhi) && flo * fhi <= 0) return [lo, hi];
  }
  return null;
}

function tryBisection(f, lo, hi, tol, maxIter) {
  let a = lo;
  let b = hi;
  let fa = f(a);
  let fb = f(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) {
    return { ok: false, reason: 'Invalid bracket (endpoints do not change sign)' };
  }
  for (let i = 0; i < maxIter; i++) {
    const mid = 0.5 * (a + b);
    const fm = f(mid);
    if (!Number.isFinite(fm)) return { ok: false, reason: `Non-finite f(mid) at iter ${i}` };
    if (Math.abs(fm) <= tol || Math.abs(b - a) <= tol) {
      return { ok: true, root: mid, residual: fm, iterations: i + 1 };
    }
    if (fa * fm <= 0) { b = mid; fb = fm; } else { a = mid; fa = fm; }
  }
  const mid = 0.5 * (a + b);
  return { ok: true, root: mid, residual: f(mid), iterations: maxIter };
}

/**
 * Self-healing scalar root finder f(x) = 0 with automatic strategy fallback.
 */
export function solveRootSelfHealing(f, opts = {}) {
  const {
    x0 = 0,
    x1 = x0 === 0 ? 1 : x0 * 1.1,
    df = null,
    bracket = null,
    tol = 1e-9,
    maxIter = 100,
  } = opts;
  const attemptTrail = [];
  const recommendations = [];

  // 1. Newton-Raphson
  const r1 = tryNewton(f, df, x0, tol, Math.min(maxIter, 40), false);
  attemptTrail.push({ strategy: 'newton_raphson', ...r1 });
  if (r1.ok) return { ...r1, strategyUsed: 'newton_raphson', healed: false, attemptTrail, recommendations };
  recommendations.push('Newton-Raphson failed; switched automatically to Damped Newton.');

  // 2. Damped Newton (backtracking line search)
  const r2 = tryNewton(f, df, x0, tol, Math.min(maxIter, 60), true);
  attemptTrail.push({ strategy: 'damped_newton', ...r2 });
  if (r2.ok) return { ...r2, strategyUsed: 'damped_newton', healed: true, attemptTrail, recommendations };
  recommendations.push('Damped Newton failed; switched automatically to Secant.');

  // 3. Secant
  const r3 = trySecant(f, x0, x1, tol, Math.min(maxIter, 80));
  attemptTrail.push({ strategy: 'secant', ...r3 });
  if (r3.ok) return { ...r3, strategyUsed: 'secant', healed: true, attemptTrail, recommendations };
  recommendations.push('Secant failed; switched automatically to bracketed Bisection.');

  // 4. Bracketed Bisection
  const br = bracket ?? findBracket(f, x0);
  if (!br) {
    attemptTrail.push({ strategy: 'bisection', ok: false, reason: 'Could not auto-bracket sign change' });
    return { ok: false, strategyUsed: null, healed: false, attemptTrail, recommendations };
  }
  const r4 = tryBisection(f, br[0], br[1], tol, Math.max(maxIter, 120));
  attemptTrail.push({ strategy: 'bisection', bracket: br, ...r4 });
  return { ...r4, strategyUsed: r4.ok ? 'bisection' : null, healed: r4.ok, attemptTrail, recommendations };
}

/**
 * Rough infinity-norm condition number estimate for a square matrix A.
 */
export function diagnoseConditionNumber(A) {
  const n = A.length;
  let maxRowSum = 0;
  let minDiag = Infinity;
  let maxDiag = 0;
  for (let i = 0; i < n; i++) {
    let rs = 0;
    for (let j = 0; j < n; j++) rs += Math.abs(A[i][j]);
    if (rs > maxRowSum) maxRowSum = rs;
    const d = Math.abs(A[i][i]);
    if (d < minDiag) minDiag = d;
    if (d > maxDiag) maxDiag = d;
  }
  const ratio = minDiag > 0 ? maxRowSum / minDiag : Infinity;
  return {
    matrixSize: n,
    normInf: maxRowSum,
    minDiag,
    maxDiag,
    estimatedCond: ratio,
    illConditioned: !Number.isFinite(ratio) || ratio > 1e8,
  };
}

function gaussianElimination(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-14) return null;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) sum -= M[i][j] * x[j];
    x[i] = sum / M[i][i];
  }
  return x;
}

/**
 * Linear solver A*x = b with partial pivoting and automatic Tikhonov regularization fallback.
 */
export function solveLinearSafe(A, b, opts = {}) {
  const lambda = opts.lambda ?? 1e-6;
  const diag = diagnoseConditionNumber(A);
  const exact = gaussianElimination(A, b);
  if (exact && exact.every(Number.isFinite)) {
    return { ok: true, x: exact, method: 'gaussian_partial_pivot', healed: false, diagnostics: diag };
  }
  // Tikhonov normal-equations fallback: (A^T A + lambda I) x = A^T b
  const n = A.length;
  const ATA = Array.from({ length: n }, () => new Array(n).fill(0));
  const ATb = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++) ATA[i][j] += A[k][i] * A[k][j];
    }
    ATA[i][i] += lambda;
    for (let k = 0; k < n; k++) ATb[i] += A[k][i] * b[k];
  }
  const reg = gaussianElimination(ATA, ATb);
  return {
    ok: Boolean(reg && reg.every(Number.isFinite)),
    x: reg,
    method: 'tikhonov_damped',
    lambda,
    healed: true,
    diagnostics: diag,
  };
}
