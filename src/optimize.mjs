// ============================================================
// ChemFlow Studio v7 - Optimization Engine
// Real numerical optimizers: golden-section / ternary search for
// 1-D, Nelder-Mead simplex for multi-D, Pareto scan for multi-objective
// (TAC vs CO2e vs water), and deltaTmin optimizer for HEN.
// ============================================================

// 1-D bounded minimization via golden section
export function minimize1D(fn, lo, hi, iterations = 80) {
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo, b = hi;
  let c = b - phi * (b - a), d = a + phi * (b - a);
  let fc = fn(c), fd = fn(d);
  for (let i = 0; i < iterations; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = fn(c); }
    else { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = fn(d); }
  }
  const x = 0.5 * (a + b);
  return { x, value: fn(x) };
}

// 1-D maximization
export function maximize1D(fn, lo, hi, iterations = 80) {
  const r = minimize1D((x) => -fn(x), lo, hi, iterations);
  return { x: r.x, value: -r.value };
}

// Nelder-Mead simplex minimization (multi-D)
export function nelderMead(fn, x0, options = {}) {
  const maxIter = options.maxIter || 500;
  const tol = options.tol || 1e-6;
  const step = options.step || 0.1;
  const n = x0.length;
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += (Math.abs(p[i]) > 1e-9 ? step * Math.abs(p[i]) : step);
    simplex.push(p);
  }
  const fvals = simplex.map((p) => fn(p));
  for (let iter = 0; iter < maxIter; iter++) {
    const order = fvals.map((v, i) => i).sort((a, b) => fvals[a] - fvals[b]);
    simplex = order.map((i) => simplex[i]);
    const sortedF = order.map((i) => fvals[i]);
    fvals.length = 0; fvals.push(...sortedF);
    if (Math.abs(fvals[n] - fvals[0]) <= tol * (Math.abs(fvals[0]) + tol)) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    const worst = simplex[n];
    const reflect = centroid.map((c, j) => c + (c - worst[j]));
    const fr = fn(reflect);
    if (fr < fvals[0]) {
      const expand = centroid.map((c, j) => c + 2 * (c - worst[j]));
      const fe = fn(expand);
      if (fe < fr) { simplex[n] = expand; fvals[n] = fe; } else { simplex[n] = reflect; fvals[n] = fr; }
    } else if (fr < fvals[n - 1]) {
      simplex[n] = reflect; fvals[n] = fr;
    } else {
      const contract = centroid.map((c, j) => c + 0.5 * (worst[j] - c));
      const fc = fn(contract);
      if (fc < fvals[n]) { simplex[n] = contract; fvals[n] = fc; }
      else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          fvals[i] = fn(simplex[i]);
        }
      }
    }
  }
  const order = fvals.map((v, i) => i).sort((a, b) => fvals[a] - fvals[b]);
  return { x: simplex[order[0]], value: fvals[order[0]], iterations: maxIter };
}

// HEN deltaTmin optimizer using pinch TAC from the HEN module
export function optimizeDeltaTmin(units, runPinch, lo = 5, hi = 30) {
  const r = minimize1D((dT) => runPinch(units, dT).tac, lo, hi);
  return { deltaTmin: Math.round(r.x * 100) / 100, tac: Math.round(r.value * 100) / 100 };
}

// Multi-objective Pareto scan: weight w on TAC, (1-w) on CO2e normalized
export function optimizeMultiobjective(units, runPinch, options = {}) {
  const lo = options.lo ?? 5, hi = options.hi ?? 30;
  const steps = options.steps || 26;
  const points = [];
  for (let i = 0; i < steps; i++) {
    const dT = lo + ((hi - lo) * i) / (steps - 1);
    const r = runPinch(units, dT);
    points.push({ deltaTmin: dT, tac: r.tac, co2e: r.approximateCO2e, objective: r.tac + (options.co2Weight ?? 1) * r.approximateCO2e * 100 });
  }
  const best = points.reduce((a, b) => (b.objective < a.objective ? b : a));
  return { best, points };
}
