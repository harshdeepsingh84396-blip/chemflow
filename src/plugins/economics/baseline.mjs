// ChemFlow Studio v9 - EconomicEvaluator baseline micro-plugin
// v8-compatible baseline economic evaluation

export class EconomicEvaluator {
  constructor(options = {}) {
    this.projectLife = options.projectLife || 20; // years
    this.discountRate = options.discountRate || 0.1; // 10%
    this.taxRate = options.taxRate || 0.21;
    this.inflationRate = options.inflationRate || 0.0;
    this.workingCapital = options.workingCapital || 0.1; // 10% of CAPEX
    this.salvageValue = options.salvageValue || 0.1; // 10% of CAPEX
    this.years = [];
    this.capitalExpenditure = 0;
    this.operatingExpenditure = [];
    this.revenue = [];
  }
  
  addYearlyCAPEX(year, amount) {
    if (!this.years[year]) this.years[year] = {};
    this.years[year].CAPEX = amount;
    this.capitalExpenditure += amount;
  }
  
  addYearlyOPEX(year, amount) {
    if (!this.years[year]) this.years[year] = {};
    this.years[year].OPEX = amount;
    if (!this.operatingExpenditure[year]) this.operatingExpenditure[year] = 0;
    this.operatingExpenditure[year] += amount;
  }
  
  addYearlyRevenue(year, amount) {
    if (!this.years[year]) this.years[year] = {};
    this.years[year].Revenue = amount;
    if (!this.revenue[year]) this.revenue[year] = 0;
    this.revenue[year] += amount;
  }
  
  calculateDynamicNPV() {
    // Dynamic NPV calculation with inflation adjustment
    let npv = 0;
    for (let year = 0; year < this.projectLife; year++) {
      const cashFlow = (this.revenue[year] || 0) - (this.operatingExpenditure[year] || 0);
      const inflationFactor = Math.pow(1 + this.inflationRate, year);
      const realCashFlow = cashFlow / inflationFactor;
      npv += realCashFlow / Math.pow(1 + this.discountRate, year);
    }
    // Subtract working capital and add salvage value
    npv -= this.capitalExpenditure * this.workingCapital;
    npv += (this.capitalExpenditure * this.salvageValue) / Math.pow(1 + this.discountRate, this.projectLife - 1);
    return npv;
  }
  
  calculateIRR() {
    // Simple IRR calculation - find discount rate where NPV = 0
    // Uses bisection method
    let lo = 0, hi = 1;
    let fLo = this.calculateDynamicNPV() - (this.capitalExpenditure * this.workingCapital);
    let fHi = this.calculateDynamicNPV() * Math.pow(1 + hi, this.projectLife);
    
    for (let i = 0; i < 100; i++) {
      const mid = (lo + hi) / 2;
      const npvMid = this._npvAtRate(mid);
      if (Math.abs(npvMid) < 1e-6) return mid;
      if (npvMid * fLo > 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }
  
  _npvAtRate(rate) {
    let npv = 0;
    for (let year = 0; year < this.projectLife; year++) {
      const cashFlow = (this.revenue[year] || 0) - (this.operatingExpenditure[year] || 0);
      npv += cashFlow / Math.pow(1 + rate, year);
    }
    npv -= this.capitalExpenditure * this.workingCapital;
    npv += (this.capitalExpenditure * this.salvageValue) / Math.pow(1 + rate, this.projectLife - 1);
    return npv;
  }
  
  getCashFlowSummary() {
    return {
      years: Array.from({length: this.projectLife + 1}, (_, i) => i),
      initialInvestment: this.capitalExpenditure,
      totalOPEX: this.operatingExpenditure.reduce((a, b) => a + (b || 0), 0),
      totalRevenue: this.revenue.reduce((a, b) => a + (b || 0), 0),
      npv: this.calculateDynamicNPV(),
      irr: this.calculateIRR(),
      paybackYear: this._calculatePaybackYear()
    };
  }
  
  _calculatePaybackYear() {
    let cumulative = 0;
    for (let year = 0; year < this.projectLife; year++) {
      const cashFlow = (this.revenue[year] || 0) - (this.operatingExpenditure[year] || 0);
      cumulative += cashFlow;
      if (cumulative >= this.capitalExpenditure) return year;
    }
    return this.projectLife; // never pays back
  }
}
