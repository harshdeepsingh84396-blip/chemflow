// ChemFlow Studio - Sensitivity & Design of Experiments (Aspen-style)
// One-at-a-time (OAT), factorial designs, tornado ranking, response surface

/**
 * One-at-a-time sensitivity sweep around a base case.
 * @param {Object} p
 * @param {function} p.model - (inputs) => output (number)
 * @param {Object} p.base - base-case inputs {var: value}
 * @param {Object} p.ranges - {var: [low, high]} low/high values
 * @param {number} [p.n_steps=5] - points per variable (incl. endpoints)
 * @returns {{results, tornado}}
 *   results[var] = [{input, output, delta_pct}]
 *   tornado sorted by max |delta_pct| desc
 */
export function oneAtATime({ model, base, ranges, n_steps = 5 }) {
  if (typeof model !== 'function') throw new Error('model must be a function');
  if (n_steps < 3) throw new Error('n_steps must be >= 3');

  const baseOut = model(base);
  if (!isFinite(baseOut)) throw new Error(`model(base) not finite: ${baseOut}`);

  const results = {};
  const tornado = [];

  for (const [v, [lo, hi]] of Object.entries(ranges)) {
    if (!(hi > lo)) throw new Error(`range for ${v}: high must exceed low`);
    const sweep = [];
    for (let i = 0; i < n_steps; i++) {
      const x = lo + ((hi - lo) * i) / (n_steps - 1);
      const inputs = { ...base, [v]: x };
      const y = model(inputs);
      sweep.push({
        input: Math.round(x * 1e6) / 1e6,
        output: Math.round(y * 1e6) / 1e6,
        delta_pct: baseOut !== 0 ? Math.round(((y - baseOut) / Math.abs(baseOut)) * 1e4) / 100 : null
      });
    }
    const deltas = sweep.map(s => Math.abs(s.delta_pct ?? 0));
    const maxDelta = Math.max(...deltas);
    results[v] = sweep;
    tornado.push({
      variable: v,
      max_abs_delta_pct: maxDelta,
      direction: sweep[sweep.length - 1].output >= sweep[0].output ? 'increasing' : 'decreasing',
      low: lo,
      high: hi
    });
  }

  tornado.sort((a, b) => b.max_abs_delta_pct - a.max_abs_delta_pct);
  return { base_output: baseOut, results, tornado };
}

/**
 * Full 2-level factorial design (2^k runs).
 * @param {Object} p
 * @param {function} p.model
 * @param {Object} p.base - base inputs
 * @param {Object} p.ranges - {var: [low, high]}
 * @returns {{runs, mainEffects, interactions}}
 *   mainEffects[var] = mean(y at high) - mean(y at low)
 */
export function factorial({ model, base, ranges }) {
  if (typeof model !== 'function') throw new Error('model must be a function');
  const vars = Object.keys(ranges);
  const k = vars.length;
  if (k < 1 || k > 8) throw new Error('factorial supports 1-8 factors (256 runs max)');
  const n = Math.pow(2, k);

  const runs = [];
  for (let i = 0; i < n; i++) {
    const inputs = { ...base };
    const levels = {};
    vars.forEach((v, j) => {
      const level = (i >> j) & 1; // 0 = low, 1 = high
      levels[v] = level;
      inputs[v] = ranges[v][level];
    });
    runs.push({ run: i + 1, levels, output: model(inputs) });
  }

  // Main effects: mean(high) - mean(low)
  const mainEffects = {};
  vars.forEach(v => {
    const hi = runs.filter(r => r.levels[v] === 1).map(r => r.output);
    const lo = runs.filter(r => r.levels[v] === 0).map(r => r.output);
    const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
    mainEffects[v] = Math.round((mean(hi) - mean(lo)) * 1e6) / 1e6;
  });

  // Two-factor interactions: effect of A flips with B
  const interactions = {};
  if (k >= 2) {
    for (let a = 0; a < k; a++) {
      for (let b = a + 1; b < k; b++) {
        const va = vars[a], vb = vars[b];
        // interaction = 0.5 * [(y++ + y--) - (+- + -+)] / ... standard contrast
        let sum = 0, count = 0;
        for (const r of runs) {
          const s = r.levels[va] === r.levels[vb] ? 1 : -1;
          sum += s * r.output;
          count++;
        }
        interactions[`${va}×${vb}`] = Math.round((sum / (count / 4)) * 1e6) / 1e6;
      }
    }
  }

  return { n_runs: n, runs, mainEffects, interactions };
}

/**
 * Linear response surface fit (first-order) via least squares:
 *   y ≈ b0 + sum(bi * xi), xi = coded (-1..1)
 * Returns coefficients and R².
 */
export function responseSurface({ runs, vars }) {
  const n = runs.length;
  const p = vars.length + 1;
  if (n < p) throw new Error(`need >= ${p} runs for ${vars.length} factors`);

  // Build coded design matrix
  const X = runs.map(r => [1, ...vars.map(v => r.levels[v] === 1 ? 1 : -1)]);
  const y = runs.map(r => r.output);

  // Normal equations via Gaussian elimination: (X'X)b = X'y
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array(p).fill(0);
  for (let i = 0; i < p; i++) {
    for (let j = 0; j < p; j++) {
      for (let r = 0; r < n; r++) XtX[i][j] += X[r][i] * X[r][j];
    }
    for (let r = 0; r < n; r++) Xty[i] += X[r][i] * y[r];
  }

  // Gaussian elimination with partial pivoting
  const A = XtX.map((row, i) => [...row, Xty[i]]);
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-12) throw new Error('singular design (collinear factors?)');
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let cc = c; cc <= p; cc++) A[r][cc] -= f * A[c][cc];
    }
  }
  const beta = A.map((row, i) => row[p] / row[i]);

  // R²
  const yBar = y.reduce((s, v) => s + v, 0) / n;
  let ssTot = 0, ssRes = 0;
  for (let r = 0; r < n; r++) {
    ssTot += (y[r] - yBar) ** 2;
    let yHat = 0;
    for (let j = 0; j < p; j++) yHat += beta[j] * X[r][j];
    ssRes += (y[r] - yHat) ** 2;
  }
  const R2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;

  const coefficients = { intercept: Math.round(beta[0] * 1e6) / 1e6 };
  vars.forEach((v, i) => { coefficients[v] = Math.round(beta[i + 1] * 1e6) / 1e6; });

  return { coefficients, R2: Math.round(R2 * 1e6) / 1e6, coded_units: true };
}

/**
 * Morris-style elementary effects screening for cheap global sensitivity
 * when the number of factors is large (k factors, r trajectories).
 */
export function morrisScreening({ model, base, ranges, trajectories = 10, seed = 42 }) {
  if (typeof model !== 'function') throw new Error('model must be a function');
  const vars = Object.keys(ranges);
  const k = vars.length;
  const delta = 0.5; // step in coded space
  let s = seed;
  const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };

  const elementaryEffects = Object.fromEntries(vars.map(v => [v, []]));

  for (let t = 0; t < trajectories; t++) {
    // random binary starting point
    const x = {};
    vars.forEach(v => { x[v] = rand() < 0.5 ? 0 : 1; });
    const scaled = (levels) => {
      const out = {};
      for (const v of vars) {
        const [lo, hi] = ranges[v];
        out[v] = lo + levels[v] * (hi - lo);
      }
      return out;
    };
    let yPrev = model(scaled(x));
    // walk through each factor once, in random order
    const order = [...vars].sort(() => rand() - 0.5);
    for (const v of order) {
      const xPrev = { ...x };
      x[v] = x[v] === 0 ? 1 : 0; // flip level
      const yNow = model(scaled(x));
      const step = (ranges[v][1] - ranges[v][0]) * delta;
      // convert coded flip (0→1 spans full range) to elementary effect
      elementaryEffects[v].push((yNow - yPrev) / ((x[v] - xPrev[v]) * (ranges[v][1] - ranges[v][0]) || 1));
      yPrev = yNow;
    }
  }

  const screening = vars.map(v => {
    const ee = elementaryEffects[v];
    const mean = ee.reduce((s2, e) => s2 + e, 0) / ee.length;
    const sd = Math.sqrt(ee.reduce((s2, e) => s2 + (e - mean) ** 2, 0) / ee.length);
    return {
      variable: v,
      mu_star: Math.round(Math.abs(mean) * 1e6) / 1e6,   // |mean| — magnitude
      sigma: Math.round(sd * 1e6) / 1e6,                 // non-linearity/interactions
      mu: Math.round(mean * 1e6) / 1e6
    };
  });
  screening.sort((a, b) => b.mu_star - a.mu_star);

  return { screening, trajectories, note: 'mu_star ranks influence; sigma/mu_star > ~0.3 suggests non-linearity or interactions' };
}

export default { oneAtATime, factorial, responseSurface, morrisScreening };
