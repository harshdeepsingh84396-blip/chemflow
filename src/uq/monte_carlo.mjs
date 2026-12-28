/**
 * Built-In Uncertainty Quantification (Monte Carlo, Confidence Intervals & Sensitivity Analysis)
 * Module: src/uq/monte_carlo.mjs
 */

/**
 * Creates a reproducible pseudo-random number generator (Mulberry32 PRNG).
 * @param {number} [seed=12345] - Seed value.
 * @returns {function(): number} Function returning random float in (0, 1).
 */
export function createSeededRNG(seed = 12345) {
  let s = (typeof seed === 'number' ? seed : 12345) >>> 0;
  return function rng() {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    let val = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    if (val <= 0) val = 1e-15;
    if (val >= 1) val = 1 - 1e-15;
    return val;
  };
}

/**
 * Samples a random number from a specified distribution configuration.
 * Supports: 'normal', 'uniform', 'triangular', 'lognormal'.
 * @param {object|number} config - Distribution specification or constant number.
 * @param {function} [rng] - Random number generator returning float in (0, 1).
 * @returns {number} Sampled value.
 */
export function sampleDistribution(config, rng) {
  if (typeof config === 'number') {
    return config;
  }
  if (!config || typeof config !== 'object') {
    return 0;
  }

  const prng = typeof rng === 'function' ? rng : createSeededRNG();
  const type = (config.type || 'uniform').toLowerCase();

  if (type === 'normal' || type === 'gaussian') {
    const mean = config.mean ?? config.mu ?? 0;
    const stdDev = config.stdDev ?? config.sd ?? config.sigma ?? 1;

    const u1 = prng();
    const u2 = prng();
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z0 * stdDev;
  }

  if (type === 'uniform') {
    const min = config.min ?? config.a ?? 0;
    const max = config.max ?? config.b ?? 1;
    return min + (max - min) * prng();
  }

  if (type === 'triangular') {
    const min = config.min ?? config.a ?? 0;
    const max = config.max ?? config.b ?? 1;
    const mode = config.mode ?? config.c ?? (min + max) / 2;

    const u = prng();
    const fc = (max === min) ? 0.5 : (mode - min) / (max - min);

    if (u < fc) {
      return min + Math.sqrt(Math.max(0, u * (max - min) * (mode - min)));
    } else {
      return max - Math.sqrt(Math.max(0, (1 - u) * (max - min) * (max - mode)));
    }
  }

  if (type === 'lognormal') {
    let mu, sigma;

    if (config.mu !== undefined || config.location !== undefined) {
      mu = config.mu ?? config.location;
      sigma = config.sigma ?? config.scale ?? config.stdDev ?? 1;
    } else if (config.mean !== undefined) {
      const m = config.mean;
      const v = (config.stdDev ?? config.sd ?? 1) ** 2;
      mu = Math.log((m ** 2) / Math.sqrt(v + m ** 2));
      sigma = Math.sqrt(Math.log(1 + v / (m ** 2)));
    } else {
      mu = 0;
      sigma = 1;
    }

    const u1 = prng();
    const u2 = prng();
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return Math.exp(mu + z0 * sigma);
  }

  // Default fallback to uniform distribution
  const min = config.min ?? 0;
  const max = config.max ?? 1;
  return min + (max - min) * prng();
}

/**
 * Computes 1-based fractional ranks for array elements, handling ties with average ranks.
 * @param {Array<number>} arr
 * @returns {Float64Array} Ranks.
 */
function getRanks(arr) {
  const n = arr.length;
  const indexed = new Array(n);
  for (let i = 0; i < n; i++) {
    indexed[i] = { val: arr[i], idx: i };
  }
  indexed.sort((a, b) => a.val - b.val);

  const ranks = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n - 1 && indexed[j + 1].val === indexed[i].val) {
      j++;
    }
    const averageRank = (i + j + 2) / 2;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].idx] = averageRank;
    }
    i = j + 1;
  }
  return ranks;
}

/**
 * Pearson correlation coefficient between two numeric arrays.
 */
function pearsonCorrelation(x, y) {
  const n = x.length;
  if (n === 0) return 0;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0, denomX = 0, denomY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denomX += dx ** 2;
    denomY += dy ** 2;
  }
  const denom = Math.sqrt(denomX * denomY);
  return denom === 0 ? 0 : num / denom;
}

/**
 * Spearman rank correlation coefficient between two numeric arrays.
 */
function spearmanCorrelation(x, y) {
  const rx = getRanks(x);
  const ry = getRanks(y);
  return pearsonCorrelation(rx, ry);
}

/**
 * Computes histogram bins for an array of values.
 */
function computeHistogram(arr, numBins = 20) {
  if (!arr || arr.length === 0) {
    return { bins: [], counts: [], binWidth: 0, min: 0, max: 0 };
  }
  let min = arr[0];
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] < min) min = arr[i];
    if (arr[i] > max) max = arr[i];
  }

  if (min === max) {
    return {
      bins: [{ min, max, mid: min }],
      counts: [arr.length],
      binWidth: 0,
      min,
      max
    };
  }

  const binWidth = (max - min) / numBins;
  const counts = new Array(numBins).fill(0);
  const bins = [];

  for (let i = 0; i < numBins; i++) {
    const bMin = min + i * binWidth;
    const bMax = min + (i + 1) * binWidth;
    bins.push({ min: bMin, max: bMax, mid: (bMin + bMax) / 2 });
  }

  for (let i = 0; i < arr.length; i++) {
    let idx = Math.floor((arr[i] - min) / binWidth);
    if (idx >= numBins) idx = numBins - 1;
    if (idx < 0) idx = 0;
    counts[idx]++;
  }

  return { bins, counts, binWidth, min, max };
}

/**
 * Calculates percentiles with linear interpolation.
 */
function computePercentile(sortedArr, p) {
  if (!sortedArr || sortedArr.length === 0) return 0;
  if (sortedArr.length === 1) return sortedArr[0];
  if (p <= 0) return sortedArr[0];
  if (p >= 100) return sortedArr[sortedArr.length - 1];

  const index = (p / 100) * (sortedArr.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return sortedArr[lower] + weight * (sortedArr[upper] - sortedArr[lower]);
}

/**
 * Calculates summary statistics for an array of numbers.
 */
function computeStats(arr, numBins = 20, percentiles = [5, 50, 95, 99]) {
  const n = arr.length;
  if (n === 0) return null;

  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i];
  const meanVal = sum / n;

  let sqDiffSum = 0;
  for (let i = 0; i < n; i++) sqDiffSum += (arr[i] - meanVal) ** 2;
  const stdDevVal = n > 1 ? Math.sqrt(sqDiffSum / (n - 1)) : 0;

  const sorted = Array.from(arr).sort((a, b) => a - b);
  const medianVal = computePercentile(sorted, 50);

  const pctMap = {};
  for (const p of percentiles) {
    pctMap[p] = computePercentile(sorted, p);
  }

  const hist = computeHistogram(arr, numBins);

  return {
    mean: meanVal,
    stdDev: stdDevVal,
    median: medianVal,
    min: sorted[0],
    max: sorted[n - 1],
    variance: stdDevVal ** 2,
    confidenceIntervals: {
      P5: pctMap[5] ?? computePercentile(sorted, 5),
      P50: medianVal,
      P95: pctMap[95] ?? computePercentile(sorted, 95),
      P99: pctMap[99] ?? computePercentile(sorted, 99)
    },
    percentiles: pctMap,
    histogram: hist
  };
}

/**
 * Sensitivity Analysis computing standardized rank/tornado sensitivity indices.
 * @param {Record<string, Array<number>>} inputs - Object mapping parameter names to sampled input arrays.
 * @param {Array<number>|Record<string, Array<number>>} outputs - Output sample array or object mapping output names to arrays.
 * @returns {object} Tornado ranking and correlation details.
 */
export function sensitivityAnalysis(inputs, outputs) {
  if (!inputs || typeof inputs !== 'object') {
    throw new Error('inputs must be an object mapping parameter names to arrays of numbers');
  }

  if (outputs && typeof outputs === 'object' && !Array.isArray(outputs) && !(outputs instanceof Float64Array)) {
    const multiResult = {};
    for (const [outKey, outArr] of Object.entries(outputs)) {
      multiResult[outKey] = sensitivityAnalysis(inputs, outArr);
    }
    return multiResult;
  }

  const outputArray = outputs;
  if (!outputArray || outputArray.length === 0) {
    return { ranking: [], correlations: {}, details: [] };
  }

  const paramNames = Object.keys(inputs);
  const details = [];
  const correlations = {};

  for (const name of paramNames) {
    const inputArr = inputs[name];
    if (!inputArr || inputArr.length !== outputArray.length) continue;

    const rPearson = pearsonCorrelation(inputArr, outputArray);
    const rSpearman = spearmanCorrelation(inputArr, outputArray);
    const importance = Math.abs(rSpearman);

    correlations[name] = rSpearman;

    details.push({
      parameter: name,
      spearman: rSpearman,
      pearson: rPearson,
      standardizedRegression: rPearson,
      importance,
      direction: rSpearman >= 0 ? '+' : '-'
    });
  }

  details.sort((a, b) => b.importance - a.importance);

  const ranking = details.map((d, idx) => ({
    rank: idx + 1,
    ...d
  }));

  return {
    ranking,
    correlations,
    details: ranking
  };
}

/**
 * Computes probability of meeting a specification target or threshold.
 * @param {Array<number>} outputSamples - Output sample values.
 * @param {object|function|number} spec - Spec predicate function, numeric threshold, or config { min, max, target, tol, op, threshold }.
 * @returns {object} Probability, percentage, pass/fail counts.
 */
export function probabilityOfSpec(outputSamples, spec) {
  if (!outputSamples || outputSamples.length === 0) {
    return { probability: 0, percentage: 0, count: 0, totalSamples: 0, passCount: 0, failCount: 0 };
  }

  const total = outputSamples.length;
  let passCount = 0;

  if (typeof spec === 'function') {
    for (let i = 0; i < total; i++) {
      if (spec(outputSamples[i])) passCount++;
    }
  } else if (typeof spec === 'object' && spec !== null) {
    const { min, max, target, tol, op, threshold } = spec;

    for (let i = 0; i < total; i++) {
      const val = outputSamples[i];
      let pass = true;

      if (min !== undefined && val < min) pass = false;
      if (max !== undefined && val > max) pass = false;

      if (target !== undefined && tol !== undefined) {
        if (Math.abs(val - target) > tol) pass = false;
      }

      if (op !== undefined && threshold !== undefined) {
        switch (op) {
          case '>=': if (!(val >= threshold)) pass = false; break;
          case '>': if (!(val > threshold)) pass = false; break;
          case '<=': if (!(val <= threshold)) pass = false; break;
          case '<': if (!(val < threshold)) pass = false; break;
          case '==': if (!(val === threshold)) pass = false; break;
          case '!=': if (!(val !== threshold)) pass = false; break;
        }
      }

      if (pass) passCount++;
    }
  } else if (typeof spec === 'number') {
    for (let i = 0; i < total; i++) {
      if (outputSamples[i] >= spec) passCount++;
    }
  }

  const prob = passCount / total;
  return {
    probability: prob,
    percentage: prob * 100,
    count: passCount,
    totalSamples: total,
    passCount,
    failCount: total - passCount
  };
}

/**
 * Runs a Monte Carlo simulation.
 * @param {function|object} modelFn - Model simulation function (params => result) or options object.
 * @param {object} [paramDistributions] - Parameter distributions mapping.
 * @param {object} [options] - Options (samples, seed, numBins, percentiles).
 * @returns {object} Simulation results, statistics, confidence intervals, histogram, and sensitivity analysis.
 */
export function runMonteCarlo(modelFn, paramDistributions, options = {}) {
  if (typeof modelFn === 'object' && modelFn !== null && !paramDistributions) {
    const opts = modelFn;
    modelFn = opts.modelFn;
    paramDistributions = opts.paramDistributions;
    options = opts;
  }

  if (typeof modelFn !== 'function') {
    throw new Error('modelFn must be a function');
  }

  const samplesCount = options.samples ?? options.N ?? options.numSamples ?? 1000;
  const seed = options.seed ?? 42;
  const numBins = options.numBins ?? 20;
  const percentiles = options.percentiles ?? [5, 50, 95, 99];

  const rng = createSeededRNG(seed);
  const paramKeys = Object.keys(paramDistributions || {});

  const inputs = {};
  for (const k of paramKeys) {
    inputs[k] = new Float64Array(samplesCount);
  }

  const rawOutputs = [];

  for (let i = 0; i < samplesCount; i++) {
    const params = {};
    for (const k of paramKeys) {
      const val = sampleDistribution(paramDistributions[k], rng);
      params[k] = val;
      inputs[k][i] = val;
    }

    const res = modelFn(params);
    rawOutputs.push(res);
  }

  const outputs = {};
  if (rawOutputs.length > 0 && typeof rawOutputs[0] === 'object' && rawOutputs[0] !== null) {
    const outKeys = Object.keys(rawOutputs[0]);
    for (const k of outKeys) {
      outputs[k] = new Float64Array(samplesCount);
      for (let i = 0; i < samplesCount; i++) {
        outputs[k][i] = Number(rawOutputs[i][k]) || 0;
      }
    }
  } else {
    outputs.result = new Float64Array(samplesCount);
    for (let i = 0; i < samplesCount; i++) {
      outputs.result[i] = Number(rawOutputs[i]) || 0;
    }
  }

  const inputsObject = {};
  for (const k of paramKeys) {
    inputsObject[k] = Array.from(inputs[k]);
  }

  const outputsObject = {};
  const stats = {};
  const sensitivity = {};

  for (const [outKey, outArr] of Object.entries(outputs)) {
    const arr = Array.from(outArr);
    outputsObject[outKey] = arr;
    const st = computeStats(arr, numBins, percentiles);
    const sens = sensitivityAnalysis(inputsObject, arr);
    st.sensitivity = sens;
    stats[outKey] = st;
    sensitivity[outKey] = sens;
  }

  const primaryKey = outputs.result ? 'result' : Object.keys(outputs)[0];
  const primaryStats = stats[primaryKey];

  return {
    samples: samplesCount,
    seed,
    inputs: inputsObject,
    outputs: outputsObject,
    stats,
    summary: primaryStats,
    sensitivity: sensitivity[primaryKey] || sensitivity
  };
}
