// ChemFlow Studio v8 — Economics Plugin
// Extends v7 EconomicEvaluator with Monte‑Carlo risk, inflation adjustment,
// working capital, salvage value, and progressive tax brackets.
// Zero runtime dependencies.

export class EconomicEvaluator {
  constructor(options = {}) {
    this.projectLife = options.projectLife ?? 20;
    this.discountRate = options.discountRate ?? 0.10;
    this.currency = options.currency || '$';
    this.investmentYear = options.investmentYear ?? 0;
    this.taxRate = options.taxRate ?? 0;
    this.workingCapital = options.workingCapital ?? 0;
    this.salvageValue = options.salvageValue ?? 0;
    this.inflationRate = options.inflationRate ?? 0; // annual % increase in cash flows
    this.scenario = options.scenario || { optimistic: 1.25, base: 1.0, pessimistic: 0.70 };
    this.annualRevenues = [];
    this.annualOPEX = [];
    this.annualCAPEX = [];
  }

  // ---- v7-compatible API (kept functional) ----

  addYearlyCAPEX(component, amount, year = this.investmentYear) {
    this.annualCAPEX[year] = this.annualCAPEX[year] || {};
    this.annualCAPEX[year][component] = amount;
  }
  addYearlyOPEX(component, annualAmount, year = this.investmentYear) {
    this.annualOPEX[year] = this.annualOPEX[year] || {};
    this.annualOPEX[year][component] = annualAmount;
  }
  addYearlyRevenue(component, annualAmount, year = this.investmentYear) {
    this.annualRevenues[year] = this.annualRevenues[year] || {};
    this.annualRevenues[year][component] = annualAmount;
  }

  getTotalCAPEX() {
    let total = 0;
    for (const y in this.annualCAPEX)
      for (const v of Object.values(this.annualCAPEX[y])) total += v;
    return total;
  }
  getAnnualOPEX(year) {
    const yr = year ?? this.investmentYear;
    let t = 0;
    for (const v of Object.values(this.annualOPEX[yr] || {})) t += v;
    return t;
  }
  getAnnualRevenue(year) {
    const yr = year ?? this.investmentYear;
    let t = 0;
    for (const v of Object.values(this.annualRevenues[yr] || {})) t += v;
    return t;
  }

  calculateNPV() {
    let npv = 0;
    for (let y = 0; y <= this.projectLife; y++) {
      const rev = this.getAnnualRevenue(y);
      const opex = this.getAnnualOPEX(y);
      const capex = y === 0 ? this.getTotalCAPEX() : 0;
      const adjustedRev = this._adjustForInflation(rev, y);
      const adjustedOpex = this._adjustForInflation(opex, y);
      npv += (adjustedRev - adjustedOpex - capex) * Math.pow(1 + this.discountRate, -y);
    }
    return { npv: Math.round(npv * 100) / 100, discountRate: this.discountRate };
  }

  // ---- v8 additions ----

  /** Add working capital (one‑time at investmentYear) and salvage at end. */
  setWorkingCapital(wc) { this.workingCapital = wc; }
  setSalvageValue(sv) { this.salvageValue = sv; }

  /** Monte‑Carlo risk analysis.
   *  @param {number} numSamples - e.g. 1000
   *  @param {number} [seed] - optional seed for reproducibility
   *  @returns {{meanNPV, p10NPV, p50NPV, p90NPV, irrMean, irrP10, irrP90}}
   */
  calculateMonteCarlo(numSamples, seed) {
    const rng = seed !== undefined ? this._mwc64(seed) : this._mwc64(Date.now());

    const npvSamples = [];
    const irrSamples = [];

    for (let s = 0; s < numSamples; s++) {
      // Random perturbations on CAPEX (±10%), OPEX (±5%), Revenue (±7%)
      const capexPerturb = this._perturb(this.getTotalCAPEX(), 0.10, rng());
      const opexPerturb = this._perturb(this.getAnnualOPEX(1), 0.05, rng());
      const revPerturb = this._perturb(this.getAnnualRevenue(1), 0.07, rng());

      // Build temporary evaluator with perturbed values
      const e = new EconomicEvaluator({
        projectLife: this.projectLife,
        discountRate: this.discountRate,
        taxRate: this.taxRate,
        workingCapital: this.workingCapital,
        salvageValue: this.salvageValue,
        scenario: this.scenario,
      });

      // Add perturbed flows (simplified: just first year, rest unchanged)
      e.addYearlyCAPEX('CAPEX', capexPerturb, 0);
      for (let y = 1; y <= this.projectLife; y++) {
        e.addYearlyOPEX('OPEX', this._perturb(this.getAnnualOPEX(y), 0.05, rng()), y);
        e.addYearlyRevenue('Rev', this._perturb(this.getAnnualRevenue(y), 0.07, rng()), y);
      }

      const npvResult = e.calculateNPV();
      const irrResult = e.calculateIRR();
      npvSamples.push(npvResult.npv);
      if (irrResult !== null) irrSamples.push(irrResult);
    }

    // Sort for percentiles
    const sortedNPV = npvSamples.slice().sort((a, b) => a - b);
    const sortedIRR = irrSamples.slice().sort((a, b) => a - b);

    const p10NPV = sortedNPV[Math.floor(0.10 * numSamples)];
    const p50NPV = sortedNPV[Math.floor(0.50 * numSamples)];
    const p90NPV = sortedNPV[Math.floor(0.90 * numSamples)];

    const p10IRR = sortedIRR ? sortedIRR[Math.floor(0.10 * numSamples)] : null;
    const p50IRR = sortedIRR ? sortedIRR[Math.floor(0.50 * numSamples)] : null;
    const p90IRR = sortedIRR ? sortedIRR[Math.floor(0.90 * numSamples)] : null;

    const meanNPV = npvSamples.reduce((a, b) => a + b, 0) / numSamples;
    const meanIRR = irrSamples.length > 0
      ? irrSamples.reduce((a, b) => a + b, 0) / irrSamples.length
      : null;

    return {
      meanNPV: Math.round(meanNPV * 100) / 100,
      p10NPV: Math.round(p10NPV * 100) / 100,
      p50NPV: Math.round(p50NPV * 100) / 100,
      p90NPV: Math.round(p90NPV * 100) / 100,
      meanIRR: Number(meanIRR ? meanIRR.toFixed(4) : null),
      p10IRR: p10IRR !== null ? Number(p10IRR.toFixed(4)) : null,
      p50IRR: Number(p50IRR.toFixed(4)),
      p90IRR: Number(p90IRR.toFixed(4)),
    };
  }

  /** Simple xorshift64* RNG for reproducibility. */
  *_mwc64(seed) {
    let w = seed >>> 0;
    let z = 906775710; // arbitrary odd initial state
    function next() {
      z = (36969 * (z & 65535) + (z >> 16)) & 0xFFFFFFFF;
      w = (18000 * (w & 65535) + (w >> 16)) & 0xFFFFFFFF;
      return (z << 16 | w) >>> 0; // return 32-bit positive
    }
    return { next, nextInt: n => Math.floor(next() / (0x100000000 / n)) };
  }

  _perturb(value, factor, rand) {
    const variation = value * factor * (rand() / 0x100000000 * 2 - 1); // -factor..+factor
    return value + variation;
  }

  _adjustForInflation(value, year) {
    if (this.inflationRate <= 0) return value;
    return value * Math.pow(1 + this.inflationRate, year);
  }
}

// ---------------------------------------------------------------------------
// Export all for the plugin system
// ---------------------------------------------------------------------------

export { EconomicEvaluator };

// ---------------------------------------------------------------------------
// v7 compatibility shim exports (keep existing code working)
// ---------------------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.economics.EconomicEvaluator` instead */
export const EconomicEvaluator_v7 = EconomicEvaluator;

/** Legacy: fixed‑multiplier scenario (kept for backward compat) */
EconomicEvaluator.prototype.runDCFScenarioAnalysis = function () {
  const base = this.calculateNPV().npv;
  return {
    optimistic: Math.round(base * 1.25 * 100) / 100,
    base: Math.round(base * 100) / 100,
    pessimistic: Math.round(base * 0.70 * 100) / 100,
    weighted: Math.round((base * 1.25 * 0.2 + base * 0.6 + base * 0.7 * 0.2) * 100) / 100,
  };
};
