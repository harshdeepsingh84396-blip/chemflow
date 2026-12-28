// ============================================================
// ChemFlow Studio v7 - Dynamic Economic Evaluator
// v6-compatible API: addCAPEX/addOPEX/addRevenue/calculateNPV/...
// v7 additions: addYearlyCAPEX, addYearlyOPEX, addYearlyRevenue,
//   calculateDynamicNPV, getCashFlowSummary, getDepreciationSchedule,
//   setTaxRate, calculateTaxShield, IRR, payback, sensitivity, report.
// ============================================================

export class EconomicEvaluator {
  constructor(options = {}) {
    this.projectLife = options.projectLife ?? 20;
    this.discountRate = options.discountRate ?? 0.10;
    this.currency = options.currency || '$';
    this.investmentYear = options.investmentYear ?? 0;
    this.taxRate = options.taxRate ?? 0;
    this.workingCapital = options.workingCapital ?? 0;
    this.salvageValue = options.salvageValue ?? 0;
    this.annualRevenues = [];
    this.annualOPEX = [];
    this.annualCAPEX = [];
    this.scenario = options.scenario || { optimistic: 1.25, base: 1.0, pessimistic: 0.70 };
  }

  // v7 explicit year-by-year methods
  addYearlyCAPEX(component, amount, year = this.investmentYear) { this.addCAPEX(component, amount, year); }
  addYearlyOPEX(component, annualAmount, year = this.investmentYear) { this.addOPEX(component, annualAmount, year); }
  addYearlyRevenue(component, annualAmount, year = this.investmentYear) { this.addRevenue(component, annualAmount, year); }

  // v6 core API (kept compatible)
  addCAPEX(component, amount, year = this.investmentYear) {
    if (!this.annualCAPEX[year]) this.annualCAPEX[year] = {};
    this.annualCAPEX[year][component] = amount;
  }
  addOPEX(component, annualAmount, year = this.investmentYear) {
    const yr = year !== undefined ? year : this.investmentYear;
    if (!this.annualOPEX[yr]) this.annualOPEX[yr] = {};
    this.annualOPEX[yr][component] = annualAmount;
  }
  addRevenue(component, annualAmount, year = this.investmentYear) {
    const yr = year !== undefined ? year : this.investmentYear;
    if (!this.annualRevenues[yr]) this.annualRevenues[yr] = {};
    this.annualRevenues[yr][component] = annualAmount;
  }
  getTotalCAPEX() {
    let total = 0;
    for (const y in this.annualCAPEX) for (const v of Object.values(this.annualCAPEX[y])) total += v;
    return total;
  }
  getAnnualOPEX(year) {
    const yr = year ?? this.investmentYear;
    let t = 0; for (const v of Object.values(this.annualOPEX[yr] || {})) t += v; return t;
  }
  getAnnualRevenue(year) {
    const yr = year ?? this.investmentYear;
    let t = 0; for (const v of Object.values(this.annualRevenues[yr] || {})) t += v; return t;
  }

  // v6 calculateNPV: year-0 CAPEX, observed years for OPEX/Revenue
  calculateNPV() {
    let npv = 0;
    for (let y = 0; y <= this.projectLife; y++) {
      const rev = this.getAnnualRevenue(y);
      const opex = this.getAnnualOPEX(y);
      const capex = y === 0 ? this.getTotalCAPEX() : 0;
      npv += (rev - opex - capex) * Math.pow(1 + this.discountRate, -y);
    }
    return { npv: Math.round(npv * 100) / 100, discountRate: this.discountRate, projectLife: this.projectLife, currency: this.currency };
  }

  setTaxRate(rate) { this.taxRate = rate; return this; }

  getDepreciationSchedule(method = 'straight-line') {
    const capex = this.getTotalCAPEX();
    const life = Math.max(1, this.projectLife);
    const schedule = new Array(life).fill(0);
    if (capex <= 0) return schedule.map((v, i) => ({ year: i + 1, depreciation: 0 }));
    if (method === 'macrs' || method === 'MACRS') {
      // 5-year MACRS for general equipment; falls back to straight-line remainder
      const rates = [0.20, 0.32, 0.192, 0.1152, 0.1152, 0.0576];
      if (life <= rates.length) {
        const norm = rates.slice(0, life).reduce((a, b) => a + b, 0);
        return rates.slice(0, life).map((r, i) => ({ year: i + 1, depreciation: (capex * r) / norm }));
      }
      for (let i = 0; i < rates.length; i++) schedule[i] = capex * rates[i];
      const rest = life - rates.length;
      const remaining = capex - schedule.slice(0, rates.length).reduce((a, b) => a + b, 0);
      for (let i = rates.length; i < life; i++) schedule[i] = remaining / rest;
      return schedule.map((v, i) => ({ year: i + 1, depreciation: v }));
    }
    const annual = capex / life;
    return schedule.map((_, i) => ({ year: i + 1, depreciation: annual }));
  }

  calculateTaxShield() {
    if (!this.taxRate) return 0;
    const dep = this.getDepreciationSchedule('straight-line').reduce((s, r) => s + r.depreciation, 0);
    return Math.round(dep * this.taxRate * 100) / 100;
  }

  getCashFlowSummary() {
    const summary = [];
    for (let y = 0; y <= this.projectLife; y++) {
      const revenue = this.getAnnualRevenue(y);
      const opex = this.getAnnualOPEX(y);
      const capex = this.annualCAPEX[y] ? Object.values(this.annualCAPEX[y]).reduce((a, b) => a + b, 0) : 0;
      const dep = y > 0 ? (this.getDepreciationSchedule('straight-line')[y - 1]?.depreciation || 0) : 0;
      const ebit = revenue - opex - dep;
      const tax = this.taxRate > 0 ? Math.max(0, ebit) * this.taxRate : 0;
      const cashFlow = revenue - opex - capex - tax + this.workingCapital * (y === 0 ? 1 : 0) - this.salvageValue * (y === this.projectLife ? 1 : 0);
      summary.push({
        year: y, revenue, opex, capex, depreciation: dep, tax, cashFlow,
        discountedCashFlow: cashFlow * Math.pow(1 + this.discountRate, -y),
      });
    }
    return summary;
  }

  calculateDynamicNPV() {
    const cashFlows = this.getCashFlowSummary();
    const npv = cashFlows.reduce((s, r) => s + r.discountedCashFlow, 0);
    let cum = 0, payback = null;
    for (const r of cashFlows) { cum += r.cashFlow; if (payback === null && cum >= 0 && r.year > 0) payback = r.year; }
    return {
      npv: Math.round(npv * 100) / 100,
      currency: this.currency,
      projectLife: this.projectLife,
      discountRate: this.discountRate,
      paybackYear: payback,
      taxRate: this.taxRate,
      workingCapital: this.workingCapital,
      salvageValue: this.salvageValue,
      breakdown: cashFlows,
    };
  }

  calculateIRR(guess = 0.1) {
    const cf = this.getCashFlowSummary().map((r) => r.cashFlow);
    const f = (r) => cf.reduce((s, v, t) => s + v / Math.pow(1 + r, t), 0);
    let lo = -0.99, hi = 5;
    if (f(lo) * f(hi) > 0) return null;
    for (let i = 0; i < 100; i++) {
      const mid = 0.5 * (lo + hi);
      if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid;
    }
    return Math.round(0.5 * (lo + hi) * 1e6) / 1e6;
  }

  calculatePayback() {
    let cum = 0;
    for (const r of this.getCashFlowSummary()) {
      cum += r.cashFlow;
      if (cum >= 0 && r.year > 0) return r.year;
    }
    return null;
  }

  sensitivityAnalysis(tolerance = 0.1) {
    const base = this.calculateDynamicNPV().npv;
    const shift = (fn, delta) => { const saved = this[fn].bind(this); return delta; };
    const perturb = (factor) => {
      const oldRev = this.annualRevenues.map((o) => ({ ...o }));
      const oldOpex = this.annualOPEX.map((o) => ({ ...o }));
      const oldCapex = this.annualCAPEX.map((o) => ({ ...o }));
      const scale = (arr, f) => arr.map((o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v * f])));
      this.annualRevenues = scale(oldRev, factor);
      this.annualOPEX = scale(oldOpex, 2 - factor); // inverse sensitivity
      const npv = this.calculateDynamicNPV().npv;
      this.annualRevenues = oldRev; this.annualOPEX = oldOpex; this.annualCAPEX = oldCapex;
      return npv;
    };
    const up = perturb(1 + tolerance);
    const down = perturb(1 - tolerance);
    return { baseNPV: base, tolerance, npvUp: up, npvDown: down, swing: Math.abs(up - down) };
  }

  runDCFScenarioAnalysis() {
    const base = this.calculateDynamicNPV().npv;
    const { optimistic = this.scenario.optimistic, base: baseFactor = this.scenario.base, pessimistic = this.scenario.pessimistic } = this.scenario;
    return {
      optimistic: Math.round(base * optimistic * 100) / 100,
      base: Math.round(base * baseFactor * 100) / 100,
      pessimistic: Math.round(base * pessimistic * 100) / 100,
      weighted: Math.round((base * optimistic * 0.2 + base * 0.6 + base * pessimistic * 0.2) * 100) / 100,
    };
  }

  generateReport() {
    const dyn = this.calculateDynamicNPV();
    return {
      npv: dyn.npv,
      currency: this.currency,
      totalCAPEX: this.getTotalCAPEX(),
      workingCapital: this.workingCapital,
      salvageValue: this.salvageValue,
      irr: this.calculateIRR(),
      payback: this.calculatePayback(),
      projectLife: this.projectLife,
      discountRate: this.discountRate,
      dynamic: dyn,
    };
  }
}

export function calculateTAC(capitalCost, annualOperatingCost, projectLife = 20, discountRate = 0.1) {
  const crf = (discountRate * Math.pow(1 + discountRate, projectLife)) / (Math.pow(1 + discountRate, projectLife) - 1);
  const tac = capitalCost * crf + annualOperatingCost;
  return { crf, annualizedCapital: Math.round(capitalCost * crf * 100) / 100, annualOperatingCost, tac: Math.round(tac * 100) / 100 };
}

export function calculateCO2eCost(co2eTonnes, carbonPricePerTonne = 50) {
  return {
    co2eTonnes: Math.round(co2eTonnes * 100) / 100,
    carbonPricePerTonne,
    cost: Math.round(co2eTonnes * carbonPricePerTonne * 100) / 100,
    currency: '$',
  };
}
