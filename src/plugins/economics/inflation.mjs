// ChemFlow Studio v9 - Inflation micro-plugin
// Constant-dollar vs. current-dollar analysis

export function setInflationRate(rate) {
  // Set the inflation rate for economic analysis
  // Default is 0 (no inflation)
  return rate;
}

function _adjustForInflation(value, year) {
  // Adjust a value for inflation
  // value in current dollars, returns value in base-year dollars
  if (year === 0) return value;
  return value / Math.pow(1 + setInflationRate(0.02), year);
}
