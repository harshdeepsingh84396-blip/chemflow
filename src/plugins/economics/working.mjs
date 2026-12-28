// ChemFlow Studio v9 - Working Capital micro-plugin
// Working capital and salvage value management

export function setWorkingCapital(wc) {
  // Set working capital as fraction of CAPEX (default 0.1 = 10%)
  return wc || 0.1;
}

export function setSalvageValue(sv) {
  // Set salvage value as fraction of CAPEX (default 0.1 = 10%)
  return sv || 0.1;
}
