// ============================================================
// ChemFlow Studio — Plugin: Valve (ISA flow law)
// ============================================================

// ISA square-root flow law for control valves
// Flow coefficient Cv calculation
export function valveFlowCoefficientQ(flowRate_m3_s, dp_Pa, specificGravity) {
  // Q = Cv * sqrt(dp * SG) * 0.06309 (SI units conversion)
  // Cv = Q / (0.06309 * sqrt(dp * SG))
  if (dp_Pa <= 0 || specificGravity <= 0) {
    throw new Error('dp and specificGravity must be positive');
  }
  const Cv = flowRate_m3_s / (0.06309 * Math.sqrt(dp_Pa * specificGravity));
  return Cv;
}

// Pressure drop given flow and Cv
export function valvePressureDropQ(flowRate_m3_s, Cv, specificGravity) {
  // dp = (Q / (Cv * 0.06309))^2 / SG
  if (Cv <= 0) {
    throw new Error('Cv must be positive');
  }
  const dp_Pa = Math.pow(flowRate_m3_s / (Cv * 0.06309), 2) / specificGravity * 6894.76;
  return dp_Pa;
}

// Export named exports matching common import patterns
export { valveFlowCoefficientQ, valvePressureDropQ };
