// ChemFlow Studio - ODE Solvers for Dynamic Process Simulation
// RK4 fixed-step, Euler, adaptive step-doubling RK4, system wrapper

/**
 * Derivative function type: f(t, y) -> dy/dt (number for scalar, array for system)
 */

/** Explicit Euler (1st order) — for teaching/baseline comparison. */
export function euler(f, y0, t0, t1, n) {
  if (!(n >= 1)) throw new Error('n must be >= 1');
  const h = (t1 - t0) / n;
  let t = t0;
  let y = Array.isArray(y0) ? [...y0] : y0;
  const traj = [{ t, y: Array.isArray(y) ? [...y] : y }];
  for (let i = 0; i < n; i++) {
    const dy = f(t, y);
    if (Array.isArray(y)) y = y.map((v, j) => v + h * dy[j]);
    else y = y + h * dy;
    t += h;
    traj.push({ t, y: Array.isArray(y) ? [...y] : y });
  }
  return traj;
}

/** Classical Runge–Kutta 4th order (fixed step). */
export function rk4(f, y0, t0, t1, n) {
  if (!(n >= 1)) throw new Error('n must be >= 1');
  const h = (t1 - t0) / n;
  let t = t0;
  let y = Array.isArray(y0) ? [...y0] : y0;
  const isVec = Array.isArray(y);
  const traj = [{ t, y: isVec ? [...y] : y }];

  const add = (a, b, s) => (isVec ? a.map((v, i) => v + s * b[i]) : a + s * b);

  for (let i = 0; i < n; i++) {
    const k1 = f(t, y);
    const k2 = f(t + h / 2, add(y, k1, h / 2));
    const k3 = f(t + h / 2, add(y, k2, h / 2));
    const k4 = f(t + h, add(y, k3, h));
    if (isVec) {
      y = y.map((v, j) => v + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    } else {
      y = y + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    }
    t += h;
    traj.push({ t, y: isVec ? [...y] : y });
  }
  return traj;
}

/**
 * Adaptive RK4 via step doubling (Richardson extrapolation).
 * Takes a step h with RK4 twice (two half-steps vs one full step);
 * local error ≈ (y_half2 - y_full)/15. Accepts if error < tol.
 * @returns {{t: number[], y: number[][], steps, accepted, rejected}}
 */
export function rk4Adaptive(f, y0, t0, t1, { tol = 1e-8, h_init = null, h_min = 1e-12, h_max = null, max_steps = 100000 } = {}) {
  const isVec = Array.isArray(y0);
  const norm = (v) => (isVec ? Math.sqrt(v.reduce((s, x) => s + x * x, 0)) : Math.abs(v));
  const sub = (a, b) => (isVec ? a.map((v, i) => v - b[i]) : a - b);
  const scl = (a, s) => (isVec ? a.map(v => v * s) : a * s);

  const stepRK4 = (y, t, h) => {
    const k1 = f(t, y);
    const k2 = f(t + h / 2, scl(isVec ? y.map((v, i) => v + (h / 2) * k1[i]) : y + (h / 2) * k1, 1));
    // simpler: reuse rk4 math inline
    const y2 = isVec ? y.map((v, i) => v + (h / 2) * k1[i]) : y + (h / 2) * k1;
    const k2b = f(t + h / 2, y2);
    const y3 = isVec ? y.map((v, i) => v + (h / 2) * k2b[i]) : y + (h / 2) * k2b;
    const k3 = f(t + h / 2, y3);
    const y4 = isVec ? y.map((v, i) => v + h * k3[i]) : y + h * k3;
    const k4 = f(t + h, y4);
    if (isVec) return y.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2b[i] + 2 * k3[i] + k4[i]));
    return y + (h / 6) * (k1 + 2 * k2b + 2 * k3 + k4);
  };

  let t = t0;
  let y = isVec ? [...y0] : y0;
  let h = h_init ?? (t1 - t0) / 100;
  const hMax = h_max ?? (t1 - t0);
  let accepted = 0, rejected = 0;

  const T = [t], Y = [isVec ? [...y] : y];

  while (t < t1 - 1e-15) {
    if (accepted + rejected > max_steps) throw new Error('max_steps exceeded — try larger tol');
    if (t + h > t1) h = t1 - t;

    const yFull = stepRK4(y, t, h);
    const yHalf1 = stepRK4(y, t, h / 2);
    const yHalf2 = stepRK4(yHalf1, t + h / 2, h / 2);
    const err = norm(scl(sub(yHalf2, yFull), 1 / 15)); // Richardson error estimate

    const errNorm = err / (tol || 1e-12);
    if (errNorm <= 1 || h <= h_min * 1.0001) {
      // accept (prefer extrapolated value: yHalf2 + (yHalf2-yFull)/15)
      y = isVec
        ? yHalf2.map((v, i) => v + (v - yFull[i]) / 15)
        : yHalf2 + (yHalf2 - yFull) / 15;
      t += h;
      accepted++;
      T.push(t);
      Y.push(isVec ? [...y] : y);
    } else {
      rejected++;
    }
    // step size controller: error ~ h^5 → h_new = h * err^(-1/5) * safety
    const factor = errNorm === 0 ? 4 : Math.max(0.2, Math.min(4, 0.9 * Math.pow(errNorm, -0.2)));
    h = Math.min(hMax, Math.max(h_min, h * factor));
  }

  return { t: T, y: Y, steps: accepted + rejected, accepted, rejected };
}

/**
 * Convenience wrapper: solve dy/dt = f(t, y) over [t0, t1].
 * @param {function} f
 * @param {number|number[]} y0
 * @param {Object} opts - {method: 'rk4'|'euler'|'adaptive', n, tol}
 */
export function solveIVP(f, y0, t0, t1, opts = {}) {
  const method = opts.method ?? 'rk4';
  if (method === 'euler') return { method, traj: euler(f, y0, t0, t1, opts.n ?? 1000) };
  if (method === 'rk4') return { method, traj: rk4(f, y0, t0, t1, opts.n ?? 1000) };
  if (method === 'adaptive') {
    const r = rk4Adaptive(f, y0, t0, t1, opts);
    return { method, traj: r.t.map((t, i) => ({ t, y: r.y[i] })), stats: { steps: r.steps, accepted: r.accepted, rejected: r.rejected } };
  }
  throw new Error(`unknown method '${method}'`);
}

/**
 * Dynamic CSTR (exothermic A→B) state equations — canonical test problem.
 * dCA/dt = (CA0 - CA)/tau - k(T)*CA
 * dT/dt  = (T0 - T)/tau + (-dH)*k(T)*CA/(rho*Cp) - U(T - Tc)/(tau*rho*Cp)
 * Returns f(t, [CA, T]) for use with the solvers.
 */
export function dynamicCSTR({ CA0 = 5, T0 = 350, tau = 0.5, k0 = 7.2e10, Ea_over_R = 8750, dH = -5e4, rho = 1000, Cp = 4.18e3, U = 0.4, Tc = 300, V = 1 } = {}) {
  const k = (T) => k0 * Math.exp(-Ea_over_R / T);
  return (t, state) => {
    const [CA, T] = state;
    const r = k(T) * CA;
    const dCA = (CA0 - CA) / tau - r;
    const dT = (T0 - T) / tau + (-dH) * r / (rho * Cp) - (U * (T - Tc)) / (tau * rho * Cp);
    return [dCA, dT];
  };
}

export default { euler, rk4, rk4Adaptive, solveIVP, dynamicCSTR };
