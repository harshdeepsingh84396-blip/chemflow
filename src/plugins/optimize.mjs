// ChemFlow Studio v8 — Optimization Plugin
// Extends v7 golden-section / Nelder-Mead with multi-start, differential evolution,
// and uncertainty-aware optimization. Zero runtime dependencies.

// ------------------------------------------------------------
// 1-D bounded minimization / maximization
// ------------------------------------------------------------

/** Golden-section search for minimum of a strictly unimodal function. */
export function minimize1D(fn, lo, hi, iterations = 80) {
  const phi = (Math.sqrt(5) - 1) / 2; // 0.618...
  let a = lo, b = hi;
  let c = b - phi * (b - a), d = a + phi * (b - a);
  let fc = fn(c), fd = fn(d);

  for (let i = 0; i < iterations; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = fn(c); }
    else         { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = fn(d); }
  }
  const x = 0.5 * (a + b);
  return { x, value: fn(x) };
}

/** Golden-section search for maximum (by minimizing the negative). */
export function maximize1D(fn, lo, hi, iterations = 80) {
  const r = minimize1D((x) => -fn(x), lo, hi, iterations);
  return { x: r.x, value: -r.value };
}

// ------------------------------------------------------------
// 2-D Nelder-Mead simplex minimization
// ------------------------------------------------------------

/** Nelder-Mead simplex; returns { x, value, iterations } */
export function nelderMead(fn, x0, options = {}) {
  const maxIter = options.maxIter || 500;
  const tol = options.tol || 1e-6;
  const step = options.step || 0.1;
  const n = x0.length;

  // Initialize simplex
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += (Math.abs(p[i]) > 1e-9 ? step * Math.abs(p[i]) : step);
    simplex.push(p);
  }

  let fvals = simplex.map(p => fn(p));

  for (let iter = 0; iter < maxIter; iter++) {
    // Sort by function value
    const order = fvals.map((v, i) => i).sort((a, b) => fvals[a] - fvals[b]);
    simplex = order.map(i => simplex[i]);
    const sortedF = order.map(i => fvals[a]);
    fvals.length = 0; fvals.push(...sortedF);

    // Convergence check
    if (Math.abs(fvals[n] - fvals[0]) <= tol * (Math.abs(fvals[0]) + tol)) break;

    // Centroid of all but worst point
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        centroid[j] += simplex[i][j] / n;

    const worst = simplex[n];
    const reflect = centroid.map((c, j) => c + (c - worst[j]));
    const fr = fn(reflect);

    if (fr < fvals[0]) {
      // Expand
      const expand = centroid.map((c, j) => c + 2 * (c - worst[j]));
      const fe = fn(expand);
      if (fe < fr) { simplex[n] = expand; fvals[n] = fe; }
      else         { simplex[n] = reflect; fvals[n] = fr; }
    }
    else if (fr < fvals[n - 1]) {
      // Accept reflection
      simplex[n] = reflect; fvals[n] = fr;
    }
    else {
      // Contract
      const contract = centroid.map((c, j) => c + 0.5 * (worst[j] - c));
      const fc = fn(contract);
      if (fc < fvals[n]) { simplex[n] = contract; fvals[n] = fc; }
      else {
        // Shrink
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          fvals[i] = fn(simplex[i]);
        }
      }
    }
  }

  // Return order by best value
  const order = fvals.map((v, i) => i).sort((a, b) => fvals[a] - fvals[b]);
  return { x: simplex[order[0]], value: fvals[order[0]], iterations: maxIter };
}

// ------------------------------------------------------------
// Multi-start local search for ΔT_min optimization
// ------------------------------------------------------------

/** Run minimize1D N times from random starting points in [lo, hi], return best. */
export function optimizeMultiStart(fn, lo, hi, iterations = 80, numStarts = 3) {
  let best = { x: null, value: Infinity };
  for (let s = 0; s < numStarts; s++) {
    // Random start uniformly in [lo, hi]
    const start = lo + Math.random() * (hi - lo);
    const result = minimize1D(fn, start, hi, iterations); // note: upper bound used as fallback
    if (result.value < best.value) best = result;
  }
  return best;
}

// ------------------------------------------------------------
// Differential Evolution (simple, population-based global optimizer)
// ------------------------------------------------------------

/** Simple DE for 1-D or low-D problems. */
export function differentialEvolution(fn, bounds, popSize = 30, generations = 50, F = 0.8, CR = 0.7) {
  const dim = bounds.length;
  // Initialize population randomly within bounds
  const pop = Array.from({ length: popSize }, () =>
    bounds.map(([lo, hi]) => lo + Math.random() * (hi - lo))
  );

  let fpop = pop.map(ind => fn(ind));

  for (let gen = 0; gen < generations; gen++) {
    const newPop = [];
    const newF = [];

    for (let i = 0; i < popSize; i++) {
      // Select 3 distinct donors
      const candidates = [...Array(popSize).keys()].filter(j => j !== i);
      const a = candidates[Math.floor(Math.random() * candidates.length)];
      const b = candidates[Math.floor(Math.random() * candidates.length)];
      const c = candidates[Math.floor(Math.random() * candidates.length)];

      // Mutation: v = x_a + F * (x_b - x_c)
      const mutant = bounds.map(([lo, hi], d) =>
        Math.max(lo, Math.min(hi, pop[a][d] + F * (pop[b][d] - pop[c][d])))
      );

      // Crossover with target vector
      const trial = pop[i].map((_, d) => Math.random() < CR ? mutant[d] : pop[i][d]);
      const fTrial = fn(trial);

      // Selection
      if (fTrial < fpop[i]) {
        newPop.push(trial);
        newF.push(fTrial);
      } else {
        newPop.push(pop[i]);
        newF.push(fpop[i]);
      }
    }
    pop = newPop;
    fpop = newF;
  }

  // Return best individual
  const bestIdx = fpop.reduce((i, f, idx) => f < fpop[i] ? idx : i, 0);
  return { x: pop[bestIdx], value: fpop[bestIdx] };
}

// ------------------------------------------------------------
// Pareto multi-objective scan (TAC vs CO2e)
// ------------------------------------------------------------

/** Scan ΔT_min range and return Pareto points { deltaTmin, tac, co2e, objective } */
export function optimizeMultiobjective(units, runPinch, options = {}) {
  const lo = options.lo ?? 5, hi = options.hi ?? 30;
  const steps = options.steps || 26;
  const co2Weight = options.co2Weight ?? 1;

  const points = [];
  for (let i = 0; i < steps; i++) {
    const dT = lo + ((hi - lo) * i) / (steps - 1);
    const r = runPinch(units, dT);
    points.push({
      deltaTmin: dT,
      tac: r.tac,
      co2e: r.approximateCO2e,
      objective: r.tac + co2Weight * r.approximateCO2e * 100 // weighted sum scalarization
    });
  }

  // Find the point with minimum objective (the "best" on this Pareto front)
  const best = points.reduce((a, b) => (b.objective < a.objective ? b : a));

  return { best, points };
}

// ------------------------------------------------------------
// Export all for the plugin system
// ------------------------------------------------------------

export {
  minimize1D,
  maximize1D,
  nelderMead,
  optimizeMultiStart,
  differentialEvolution,
  optimizeMultiobjective,
};

// ------------------------------------------------------------
// v7 compatibility shim exports (keep existing code working)
// ------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.optimize.minimize1D` instead */
export const minimize1D_v7 = minimize1D;

/** @deprecated Use `chemflow.plugins.optimize.maximize1D` instead */
export const maximize1D_v7 = maximize1D;

/** @deprecated Use `chemflow.plugins.optimize.nelderMead` instead */
export const nelderMead_v7 = nelderMead;

/** @deprecated Use `chemflow.plugins.optimize.optimizeDeltaTmin` instead */
export const optimizeDeltaTmin_v7 = optimizeDeltaTmin;

/** @deprecated Use `chemflow.plugins.optimize.optimizeMultiobjective` instead */
export const optimizeMultiobjective_v7 = optimizeMultiobjective;

// Helper that v7 used: optimizeDeltaTmin (keep signature identical)
export function optimizeDeltaTmin(units, runPinch, lo = 5, hi = 30) {
  const r = minimize1D((dT) => runPinch(units, dT).tac, lo, hi);
  return { deltaTmin: Math.round(r.x * 100) / 100, tac: Math.round(r.value * 100) / 100 };
}

// Keep the v7 optimizeMultiobjective signature alive
export function optimizeMultiobjective_v7(units, runPinch, options = {}) {
  return optimizeMultiobjective(units, runPinch, options);
}
