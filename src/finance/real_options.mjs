/**
 * Real Options Valuation for Process Design Flexibility
 * ESM JavaScript module with pure ** exponentiation
 */

// Accurate normal CDF approximation using error function complement
// Based on Abramowitz & Stegun approximation for erfc
function _normCDF(x) {
  // Using the standard approximation for the standard normal CDF
  // Phi(x) = 0.5 * erfc(-x / sqrt(2)) = 1 - 0.5 * erfc(x / sqrt(2))
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const prob = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - prob : prob;
}

// Black-Scholes Call Option Price
// C = S * N(d1) - K * e^(-rT) * N(d2)
export function blackScholesCall(S, K, T, r, sigma) {
  if (T <= 0) return Math.max(S - K, 0);
  if (sigma <= 0) return Math.max(S - K, 0);
  const d1 = (Math.log(S / K) + (r + 0.25 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
  const d2 = d1 - sigma * Math.sqrt(T);
  return S * _normCDF(d1) - K * Math.exp(-r * T) * _normCDF(d2);
}

// Black-Scholes Put Option Price
// P = K * e^(-rT) * N(-d2) - S * N(-d1)
export function blackScholesPut(S, K, T, r, sigma) {
  if (T <= 0) return Math.max(K - S, 0);
  if (sigma <= 0) return Math.max(K - S, 0);
  const d1 = (Math.log(S / K) + (r + 0.25 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
  const d2 = d1 - sigma * Math.sqrt(T);
  return K * Math.exp(-r * T) * _normCDF(-d2) - S * _normCDF(-d1);
}

// Cox-Ross-Rubinstein Binomial Option Tree
// Steps: n, European/American, Call/Put
function _binomialTree(S, K, T, r, sigma, n, isCall, isAmerican) {
  const dt = T / n;
  const u = Math.exp(sigma * Math.sqrt(dt));
  const d = 1 / u; // d = 1/u ensures no-arbitrage
  const p = (Math.exp(r * dt) - d) / (u - d);
  const disc = Math.exp(-r * dt);

  // Asset prices at maturity
  const prices = new Array(n + 1);
  const values = new Array(n + 1);

  for (let i = 0; i <= n; i++) {
    prices[i] = S * Math.pow(u, n - i) * Math.pow(d, i);
  }

  // Terminal option values
  for (let i = 0; i <= n; i++) {
    values[i] = isCall ? Math.max(prices[i] - K, 0) : Math.max(K - prices[i], 0);
  }

  // Backward induction
  for (let j = n - 1; j >= 0; j--) {
    for (let i = 0; i <= j; i++) {
      const expected = disc * (p * values[i] + (1 - p) * values[i + 1]);
      if (isAmerican) {
        const earlyExercise = isCall ? Math.max(prices[i] - K, 0) : Math.max(K - prices[i], 0);
        values[i] = Math.max(expected, earlyExercise);
      } else {
        values[i] = expected;
      }
    }
  }

  return values[0];
}

// Binomial Option Tree - European/American, Call/Put
export function binomialOptionTree(S, K, T, r, sigma, n = 100, isAmerican = false, isCall = true) {
  return _binomialTree(S, K, T, r, sigma, n, isCall, isAmerican);
}

// Value of Expansion Option (Real Option to Expand Capacity)
export function valueExpansionOption(S, K, T, r, sigma, capacityFactor = 1.0) {
  // Expansion option value: call option on future capacity
  // S = current capacity, K = expansion cost, sigma = capacity volatility
  const call = blackScholesCall(S, K, T, r, sigma);
  // Adjust for capacity factor - expansion adds proportional value
  return call * capacityFactor;
}

// Value of Abandonment Option (Real Option to Abandon/Exit)
export function valueAbandonmentOption(S, K, T, r, sigma, salvageValue = 0) {
  // Abandonment option: put option with salvage value
  // S = current value, K = abandonment cost/threshold
  const put = blackScholesPut(S, K, T, r, sigma);
  // Add salvage value recovery
  return put + salvageValue;
}

// Compare Static NPV vs Flexible NPV with Real Options
export function compareStaticVsFlexibleNPV(baseNPV, expansionValue, abandonmentValue, expansionCost = 0, abandonmentCost = 0) {
  const staticNPV = baseNPV;
  const flexibleNPV = baseNPV + expansionValue + abandonmentValue - expansionCost - abandonmentCost;

  let recommendation = "static";
  if (flexibleNPV > staticNPV) {
    recommendation = "flexible";
  }

  return {
    staticNPV,
    flexibleNPV,
    expansionValue,
    abandonmentValue,
    netOptionValue: expansionValue + abandonmentValue,
    optionCosts: expansionCost + abandonmentCost,
    recommendation,
    advantage: flexibleNPV - staticNPV
  };
}

// Quick self-test (only when executed directly)
if (process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/real_options.mjs')) {
  const S = 100;      // Current price
  const K = 100;      // Strike
  const T = 1;        // 1 year
  const r = 0.05;     // 5% risk-free
  const sigma = 0.2;  // 20% volatility

  const call = blackScholesCall(S, K, T, r, sigma);
  const put = blackScholesPut(S, K, T, r, sigma);
  const parityDiff = call - put - (S - K * Math.exp(-r * T));
  const expansion = valueExpansionOption(S, K, T, r, sigma);
  const abandonment = valueAbandonmentOption(S, K, T, r, sigma);
  const comparison = compareStaticVsFlexibleNPV(50, expansion, abandonment);

  console.log("=== Real Options Valuation Self-Test ===");
  console.log(`Black-Scholes Call: ${call.toFixed(4)}`);
  console.log(`Black-Scholes Put: ${put.toFixed(4)}`);
  console.log(`Put-Call Parity C - P - (S - K*e^(-rT)): ${parityDiff.toFixed(8)}`);
  console.log(`|Parity Diff| < 0.01: ${Math.abs(parityDiff) < 0.01}`);
  console.log(`Expansion Option Value: ${expansion.toFixed(4)}`);
  console.log(`Abandonment Option Value: ${abandonment.toFixed(4)}`);
  console.log(`\n=== Static vs Flexible NPV Comparison ===`);
  console.log(`Static NPV: ${comparison.staticNPV}`);
  console.log(`Flexible NPV: ${comparison.flexibleNPV.toFixed(4)}`);
  console.log(`Recommendation: ${comparison.recommendation}`);
  console.log(`NPV Advantage: ${comparison.advantage.toFixed(4)}`);
}

export default {
  blackScholesCall,
  blackScholesPut,
  binomialOptionTree,
  valueExpansionOption,
  valueAbandonmentOption,
  compareStaticVsFlexibleNPV
};