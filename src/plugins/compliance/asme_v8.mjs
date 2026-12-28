// ChemFlow Studio - ASME Boiler & Pressure Vessel Code Section VIII Division 1
// UG-27 (c)(1) circumferential stress & UG-32 longitudinal stress

/**
 * Calculate minimum required wall thickness for a cylindrical shell
 * under internal pressure (ASME VIII Div 1, UG-27).
 *
 * Circumferential (hoop) stress governs for long cylinders:
 *   t = P * R / (S * E - 0.6 * P)     [UG-27(c)(1)]
 * which is algebraically equivalent to:
 *   t = P * D / (2 * S * E - 1.2 * P)
 *
 * @param {Object} params
 * @param {number} params.internalPressure - Design gauge pressure (same pressure units as allowableStress, e.g. MPa)
 * @param {number} params.allowableStress  - Allowable stress S at design temperature (e.g. MPa)
 * @param {number} params.innerDiameter    - Internal diameter D (same length units as output thickness, e.g. m)
 * @param {number} params.jointEfficiency  - Weld joint efficiency E (0 < E <= 1), default 1.0
 * @param {number} [params.corrosionAllowance] - Extra thickness for corrosion (output length units), default 0
 * @returns {{minimumThickness: number, method: string, governingStress: string}}
 */
export function calculateMinimumThickness({
  internalPressure: P,
  allowableStress: S,
  innerDiameter: D,
  jointEfficiency: E = 1.0,
  corrosionAllowance: CA = 0
} = {}) {
  if (!(P > 0)) throw new Error('internalPressure must be > 0');
  if (!(S > 0)) throw new Error('allowableStress must be > 0');
  if (!(D > 0)) throw new Error('innerDiameter must be > 0');
  if (!(E > 0 && E <= 1)) throw new Error('jointEfficiency must be in (0, 1]');

  const denominator = 2 * S * E - 1.2 * P;
  if (denominator <= 0) {
    throw new Error('Invalid: 2*S*E - 1.2*P <= 0. Pressure too high for allowable stress.');
  }

  const t = (P * D) / denominator;
  const tMin = t + CA;

  return {
    minimumThickness: tMin,
    pressureTerm: P,
    method: 'ASME VIII Div 1 UG-27(c)(1): t = P*D / (2*S*E - 1.2*P)',
    governingStress: 'circumferential (hoop)',
    jointEfficiency: E,
    corrosionAllowance: CA
  };
}

export default { calculateMinimumThickness };
