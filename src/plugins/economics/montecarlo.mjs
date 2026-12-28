// ChemFlow Studio v9 - Monte Carlo micro-plugin
// NPV/IRR distribution with xorshift64* RNG

/**
 * Xorshift64* random number generator
 * Seeded for reproducible Monte Carlo simulations
 */
class Xorshift64 {
  constructor(seed = 123456789) {
    this.x = seed || 123456789;
  }
  
  next() {
    // Xorshift64* algorithm
    const result = this.x * 2862933555777941757 + 1;
    this.x = this.x ^ (this.x >> 30) & 0x0ffffffff | 0;
    return (result >>> 0) / 0x100000000; // [0, 1)
  }
}

/**
 * Calculate Monte Carlo distribution of NPV/IRR
 * @param {number} numSamples - Number of Monte Carlo samples
 * @param {Function} computeNPV - Function that takes a random seed and returns NPV
 * @param {number} [seed] - Optional base seed for reproducibility
 * @returns {Promise<Object>} { mean, std, percentiles, samples }
 */
export async function calculateMonteCarlo(numSamples, computeNPV, seed) {
  const rng = new Xorshift64(seed);
  const results = [];
  
  for (let i = 0; i < numSamples; i++) {
    const r = rng.next();
    const npv = computeNPV(r);
    results.push(npv);
  }
  
  // Calculate statistics
  const mean = results.reduce((a, b) => a + b, 0) / numSamples;
  const variance = results.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / (numSamples - 1);
  const std = Math.sqrt(variance);
  
  // Percentiles
  const sorted = [...results].sort((a, b) => a - b);
  const p25 = sorted[Math.floor(0.25 * numSamples)];
  const p50 = sorted[Math.floor(0.50 * numSamples)];
  const p975 = sorted[Math.floor(0.975 * numSamples)];
  
  return {
    mean,
    std,
    percentiles: { p25, p50, p975 },
    samples: results,
    min: Math.min(...results),
    max: Math.max(...results)
  };
}
