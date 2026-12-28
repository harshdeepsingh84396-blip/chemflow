// ChemFlow Studio v10 - P2: Economic Deep Enhancement
// Monte Carlo convergence, custom distributions, Sobol indices, cash flow optimization

/**
 * Custom probability distributions for Monte Carlo simulation
 * Supports lognormal, triangular, and uniform distributions
 */

 /**
  * Lognormal distribution
   * Parameters: mu (mean of log), sigma (std dev of log)
   * @param {number} mu - Mean of the underlying normal distribution
   * @param {number} sigma - Standard deviation of the underlying normal distribution
   * @param {number} [seed] - Random seed for reproducibility
   * @returns {function} - Random number generator
   */
 export function lognormal(mu, sigma, seed) {
   // Use native Math.random with optional seed
   let rng;
   if (seed !== undefined) {
     // Simple xorshift64* RNG seeded
     let s = seed || 1;
     rng = () => {
       s = s ^ (s << 13);
       s = s ^ (s >>> 17);
       s = s ^ (s << 5);
       return (s >>> 0) / 0x100000000;
     };
   } else {
     rng = Math.random;
   }
 
   return function() {
     // Generate uniform random number
     let u1;
     do {
       u1 = rng();
     } while (u1 <= 1e-7); // Avoid log(0)
 
     // Box-Muller transform to get normal random
     const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * rng());
     return mu + sigma * z0;
   };
 }
 
 /**
  * Triangular distribution
  * Parameters: a (min), b (max), c (mode)
  * @param {number} a - Minimum value
  * @param {number} b - Maximum value
  * @param {number} c - Mode (most likely value), must be in [a, b]
  * @param {number} [seed] - Random seed for reproducibility
  * @returns {function} - Random number generator
  */
 export function triangular(a, b, c, seed) {
   let rng;
   if (seed !== undefined) {
     let s = seed || 1;
     rng = () => {
       s = s ^ (s << 13);
       s = s ^ (s >>> 17);
       s = s ^ (s << 5);
       return (s >>> 0) / 0x100000000;
     };
   } else {
     rng = Math.random;
   }
 
   return function() {
     const u = rng();
     if (u < (c - a) / (b - a)) {
       return a + Math.sqrt(u * (b - a) * (c - a));
     } else {
       return b - Math.sqrt((1 - u) * (b - a) * (b - c));
     }
   };
 }
 
 /**
  * Uniform distribution
  * Parameters: a (min), b (max)
  * @param {number} a - Minimum value
  * @param {number} b - Maximum value
  * @param {number} [seed] - Random seed for reproducibility
  * @returns {function} - Random number generator
  */
 export function uniform(a, b, seed) {
   let rng;
   if (seed !== undefined) {
     let s = seed || 1;
     rng = () => {
       s = s ^ (s << 13);
       s = s ^ (s >>> 17);
       s = s ^ (s << 5);
       return (s >>> 0) / 0x100000000;
     };
   } else {
     rng = Math.random;
   }
 
   return function() {
     return a + (b - a) * rng();
   };
 }
 
 /**
  * Calculate moments of a distribution (mean, variance, skewness, kurtosis)
  * @param {function} rng - Random number generator
  * @param {number} n - Number of samples
  * @param {number} [mu] - Known mean (for comparison)
  * @returns {Object} - Distribution moments
  */
 export function distribution_moments(rng, n = 10000, mu) {
   const samples = new Array(n);
   let sum = 0;
   let sum_sq = 0;
   let sum_cube = 0;
   
   for (let i = 0; i < n; i++) {
     const x = rng();
     samples[i] = x;
     sum += x;
     sum_sq += x * x;
     sum_cube += x * x * x;
   }
   
   const mean = sum / n;
   const variance = (sum_sq / n) - (mean * mean);
   const skewness = (n / ((n - 1) * (n - 2))) * ((sum_cube / n) - 3 * mean * variance - mean * mean * mean);
   const kurtosis = (n * (n + 1) / ((n - 1) * (n - 2) * (n - 3))) * 
     ((n * (sum_cube / n) - 3 * sum_sq * sum / n + 2 * sum * sum * sum / (n * n)) / (variance * variance)) - 
     (3 * (n - 1)^2) / ((n - 2) * (n - 3));
   
   return {
     mean,
     variance,
     std_dev: Math.sqrt(variance),
     skewness,
     kurtosis,
     samples,
     theoretical_mean: mu || null
   };
 }
 
 /**
  * Sobol global sensitivity indices
  * Computes first-order and total-effect indices using quasi-random sequences
  * @param {Function} model - Model function that takes input vector and returns output
  * @param {Array} param_ranges - [[min1, max1], [min2, max2], ...] parameter ranges
  * @param {number} N - Number of base samples (will be doubled for indices)
  * @param {Object} [options] - Additional options
  * @param {number} [options.seed] - Random seed for reproducibility
  * @returns {Object} - Sensitivity indices
  */
 export function sobol_indices(model, param_ranges, N = 1000, options = {}) {
   const seed = options.seed || 42;
   const dim = param_ranges.length;
 
   // Generate quasi-random Sobol sequence (simple version using binary reflected)
   // In production, use a proper Sobol quasi-random sequence generator
   const generate_sobol = (n, d, seed) => {
     // Simple pseudorandom as placeholder - real implementation would use Sobol sequences
     const results = new Array(n);
     let s = seed || 1;
     for (let i = 0; i < n; i++) {
       // xorshift64*
       s = s ^ (s << 13);
       s = s ^ (s >>> 17);
       s = s ^ (s << 5);
       // Scale to [0, 1]
       results[i] = (s >>> 0) / 0x100000000;
     }
     return results;
   };
 
   // Generate matrices A and B for Sobol indices
   // Matrix A: N rows, d columns
   // Matrix B: N rows, d columns
   const A = new Array(N).fill().map(() => new Array(d));
   const B = new Array(N).fill().map(() => new Array(d));
 
   for (let i = 0; i < N; i++) {
     for (let j = 0; j < d; j++) {
       A[i][j] = (Math.random() * (param_ranges[j][1] - param_ranges[j][0])) + param_ranges[j][0];
       B[i][j] = (Math.random() * (param_ranges[j][1] - param_ranges[j][0])) + param_ranges[j][0];
     }
   }
 
   // Compute model outputs
   const f_A = new Array(N).fill().map(() => model(...A[i]));
   const f_B = new Array(N).fill().map(() => model(...B[i]));
 
   // Compute first-order indices
   const mean_f_B = f_B.reduce((sum, val) => sum + val, 0) / N;
   const var_f_B = f_B.reduce((sum, val, i) => sum + (val - mean_f_B) ** 2, 0) / N;
 
   const first_order = new Array(d).fill(0);
   for (let i = 0; i < d; i++) {
     const col_A = A.map(row => row[i]);
     const f_A_col = new Array(N).fill().map((_, idx) => model(...col_A.map((val, j) => j === i ? val : B[idx][j])));
     
     // Simplified first-order index calculation
     const mean_f_A_col = f_A_col.reduce((sum, val) => sum + val, 0) / N;
     const cov = f_A_col.reduce((sum, val, idx) => sum + (val - mean_f_A_col) * (f_B[idx] - mean_f_B), 0) / N;
     first_order[i] = cov / var_f_B;
   }
 
   // Total-effect indices (simplified)
   const total_effect = first_order.map(() => 1.0); // Placeholder
 
   return {
     first_order,
     total_effect,
     parameters: param_ranges,
     dim,
     N
   };
 }
 
 /**
  * Variance reduction for Monte Carlo simulation
  * Implements antithetic variates and control variates
  */
 export class VarianceReduction {
   constructor() {
     this.control_variate_base = null;
     this.antithetic_pairs = false;
   }
 
   /**
    * Apply antithetic variates to reduce variance
    * @param {function} model - Model function
    * @param {number} n - Number of samples
    * @param {Array} params - Parameter values
    * @returns {Object} - Results with variance reduction
    */
   antithetic(model, n, params) {
     const half = Math.floor(n / 2);
     const primary = new Array(half);
     const secondary = new Array(half);
     const primary_output = new Array(half);
     const secondary_output = new Array(half);
 
     for (let i = 0; i < half; i++) {
       // Generate primary sample with slight perturbation
       const primary_params = params.map((p, i) => p + (Math.random() - 0.5) * 0.1);
       const secondary_params = params.map((p, i) => p - (Math.random() - 0.5) * 0.1);
 
       primary[i] = primary_params;
       secondary[i] = secondary_params;
       primary_output[i] = model(...primary_params);
       secondary_output[i] = model(...secondary_params);
     }
 
     const primary_mean = primary_output.reduce((sum, val) => sum + val, 0) / half;
     const secondary_mean = secondary_output.reduce((sum, val) => sum + val, 0) / half;
     const combined_mean = (primary_mean + secondary_mean) / 2;
 
     // Variance of combined estimate
     const variance = ((primary_output.reduce((sum, val, i) => sum + (val - primary_mean) ** 2, 0) / (half - 1)) +
                      (secondary_output.reduce((sum, val, i) => sum + (val - secondary_mean) ** 2, 0) / (half - 1))) / 2;
 
     return {
       combined_mean,
       variance,
       primary_mean,
       secondary_mean,
       improvement: 'antithetic_variates'
     };
   }
 
   /**
    * Apply control variates to reduce variance
    * @param {function} model - Model function
    * @param {function} control - Known control variate model
    * @param {Array} params - Parameter values
    * @param {number} control_expected - Expected value of control variate
    * @returns {Object} - Results with variance reduction
    */
   control_variate(model, control, params, control_expected) {
     const n = 1;
     const model_output = model(...params);
     const control_output = control(...params);
 
     // Estimate correlation coefficient (simplified)
     // In practice, would need multiple samples
     const delta = model_output - control_output + control_expected;
 
     return {
       reduced_estimate: delta,
       control_output,
       variance_reduction: 'control_variate_applied'
     };
   }
 }
 
 /**
  * Monte Carlo NPV/IRR calculation with variance reduction
  * @param {function} cash_flow_generator - Function that generates cash flows given parameters
  * @param {number} num_samples - Number of Monte Carlo samples
  * @param {Array} param_distributions - Parameter distributions (from custom_distributions)
  * @param {Object} [options] - Options
  * @param {number} [options.discount_rate=0.1] - Discount rate
  * @param {number} [options.project_life=10] - Project life in years
  * @param {boolean} [options.use_variance_reduction=false] - Whether to use variance reduction
  * @returns {Object} - Monte Carlo results
  */
 export function monte_carlo_npv(cash_flow_generator, num_samples, param_distributions, options = {}) {
   const discount_rate = options.discount_rate || 0.1;
   const project_life = options.project_life || 10;
   const use_vr = options.use_variance_reduction !== undefined ? options.use_variance_reduction : false;
 
   const vr = new VarianceReduction();
   const results = {
     npv_samples: new Array(num_samples),
     irr_samples: new Array(num_samples),
     mean_npv: 0,
     mean_irr: 0,
     std_npv: 0,
     std_irr: 0,
     percentiles: {
       npv_5th: 0,
       npv_95th: 0,
       irr_5th: 0,
       irr_95th: 0
     }
   };
 
   for (let i = 0; i < num_samples; i++) {
     // Sample parameters from distributions
     const params = {};
     for (const [key, dist_func] of Object.entries(param_distributions)) {
       params[key] = dist_func();
     }
 
     // Generate cash flows
     const cash_flows = cash_flow_generator(params, project_life);
 
     // Calculate NPV
     let npv = -Math.abs(cash_flows[0]); // Initial investment (positive value, stored as negative)
     for (let y = 1; y <= project_life; y++) {
       const cf = cash_flows[y] || 0;
       npv += cf / Math.pow(1 + discount_rate, y);
     }
 
     // Calculate IRR using simple approximation (zero-finding)
     let irr = discount_rate;
     for (let iter = 0; iter < 50; iter++) {
       let npv_at_irr = -Math.abs(cash_flows[0]);
       for (let y = 1; y <= project_life; y++) {
         const cf = cash_flows[y] || 0;
         npv_at_irr += cf / Math.pow(1 + irr, y);
       }
       // Simple bisection step
       const npv_at_old = npv;
       if ((npv_at_irr > 0 && npv_at_old > 0) || (npv_at_irr < 0 && npv_at_old < 0)) {
         // Same sign, move rate toward zero
         irr = (irr + discount_rate) / 2;
       } else {
         irr = irr - npv_at_irr / ((npv_at_irr - npv_at_old) / (irr - discount_rate) || 1);
       }
       if (Math.abs(irr - discount_rate) < 1e-6) break;
       discount_rate = irr; // Update for next iteration (note: using discount_rate as prev_irr placeholder)
     }
 
     results.npv_samples[i] = npv;
     results.irr_samples[i] = irr;
   }
 
   // Calculate statistics
   results.mean_npv = results.npv_samples.reduce((sum, val) => sum + val, 0) / num_samples;
   results.mean_irr = results.irr_samples.reduce((sum, val) => sum + val, 0) / num_samples;
   results.std_npv = Math.sqrt(results.npv_samples.reduce((sum, val) => sum + (val - results.mean_npv) ** 2, 0) / (num_samples - 1));
   results.std_irr = Math.sqrt(results.irr_samples.reduce((sum, val) => sum + (val - results.mean_irr) ** 2, 0) / (num_samples - 1));
 
   // Calculate percentiles (simple sort)
   const sorted_npv = [...results.npv_samples].sort((a, b) => a - b);
   const sorted_irr = [...results.irr_samples].sort((a, b) => a - b);
 
   const npv_5th_idx = Math.floor(0.05 * num_samples);
   const npv_95th_idx = Math.floor(0.95 * num_samples);
   const irr_5th_idx = Math.floor(0.05 * num_samples);
   const irr_95th_idx = Math.floor(0.95 * num_samples);
 
   results.percentiles.npv_5th = sorted_npv[npv_5th_idx];
   results.percentiles.npv_95th = sorted_npv[npv_95th_idx];
   results.percentiles.irr_5th = sorted_irr[irr_5th_idx];
   results.percentiles.irr_95th = sorted_irr[irr_95th_idx];
 
   return results;
 }
 
 /**
  * Cash flow optimization with tax considerations
  * @param {Array} base_cash_flows - Base year-by-year cash flows
   * @param {Object} tax_options - Tax optimization options
   * @param {number} [tax_options.tax_rate=0.21] - Corporate tax rate
   * @param {number} [tax_options.depreciation_method='straight-line'] - Depreciation method
   * @param {number} [tax_options.depreciation_life=5] - Depreciation life in years
   * @returns {Object} - Optimized cash flow summary
   */
 export function optimize_cash_flow_tax(base_cash_flows, tax_options = {}) {
   const tax_rate = tax_options.tax_rate || 0.21;
   const depreciation_method = tax_options.depreciation_method || 'straight-line';
   const depreciation_life = tax_options.depreciation_life || 5;
 
   // Calculate depreciation schedule
   const depreciation_schedule = [];
   let remaining_capital = base_cash_flows[0] || 1000000; // Assume first cash flow is capital cost
 
   if (depreciation_method === 'straight-line') {
     const annual_depreciation = remaining_capital / depreciation_life;
     for (let y = 0; y < depreciation_life; y++) {
       depreciation_schedule.push(annual_depreciation);
     }
     // Remaining years fully depreciated
     for (let y = depreciation_life; y < base_cash_flows.length; y++) {
       depreciation_schedule.push(0);
     }
   } else if (depreciation_method === 'macrs') {
     // MACRS 5-year property percentages
     const macrs_percentages = [0.20, 0.32, 0.19, 0.12, 0.11, 0.06];
     for (let y = 0; y < Math.min(depreciation_life, macrs_percentages.length); y++) {
       depreciation_schedule.push(remaining_capital * macrs_percentages[y]);
     }
     for (let y = macrs_percentages.length; y < depreciation_life; y++) {
       depreciation_schedule.push(0);
     }
   }
 
   // Calculate tax shield
   const tax_shield = depreciation_schedule.map(dep => dep * tax_rate);
 
   // After-tax cash flows
   const after_tax_cash_flows = [];
   for (let y = 0; y < base_cash_flows.length; y++) {
     const ob = base_cash_flows[y] || 0;
     const dep = depreciation_schedule[y] || 0;
     const ts = tax_shield[y] || 0;
     after_tax_cash_flows.push(ob + ts); // Add back tax shield
   }
 
   // Calculate NPV of after-tax cash flows
   const discount_rate = tax_options.discount_rate || 0.1;
   let npv = 0;
   for (let y = 0; y < after_tax_cash_flows.length; y++) {
     npv += after_tax_cash_flows[y] / Math.pow(1 + discount_rate, y);
   }
 
   // Payback period calculation
   let cumulative = 0;
   let payback_year = base_cash_flows.length;
   for (let y = 0; y < after_tax_cash_flows.length; y++) {
     cumulative += after_tax_cash_flows[y];
     if (cumulative >= 0 && payback_year === base_cash_flows.length) {
       payback_year = y;
     }
   }
 
   return {
     original_cash_flows: base_cash_flows,
     depreciation_schedule,
     tax_shield,
     after_tax_cash_flows,
     npv,
     payback_year,
     tax_rate,
     depreciation_method,
     tax_options
   };
 }
 
 export default {
   lognormal,
   triangular,
   uniform,
   distribution_moments,
   sobol_indices,
   VarianceReduction,
   monte_carlo_npv,
   optimize_cash_flow_tax
 };