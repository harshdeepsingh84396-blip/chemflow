// ChemFlow Studio - Control Valve Sizing (ISA/IEC 60534)
// Liquid and gas Cv calculations with choked-flow handling

/**
 * Liquid valve sizing coefficient Cv (US units: gpm, psi, SG).
 *   Cv = Q * sqrt(SG / dP)      [Q in gpm, dP in psi, SG = rho/rho_water]
 * @param {Object} p
 * @param {number} p.flow_gpm    - volumetric flow (US gpm)
 * @param {number} p.deltaP_psi  - pressure drop across valve (psi)
 * @param {number} p.sg          - specific gravity (default 1.0)
 * @param {number} [p.viscosity_cP] - viscosity (cP); > 100 cP triggers Reynolds correction note
 * @returns {{Cv, choked, regime}}
 */
export function sizeLiquidCv({ flow_gpm, deltaP_psi, sg = 1.0, viscosity_cP = 1 }) {
  if (!(flow_gpm > 0)) throw new Error('flow_gpm must be > 0');
  if (!(deltaP_psi > 0)) throw new Error('deltaP_psi must be > 0');
  if (!(sg > 0)) throw new Error('sg must be > 0');

  const Cv = flow_gpm * Math.sqrt(sg / deltaP_psi);
  return {
    Cv: Math.ceil(Cv * 100) / 100,
    choked: false,
    regime: viscosity_cP > 100 ? 'high_viscosity_reynolds_correction_recommended' : 'turbulent',
    formula: 'Cv = Q*sqrt(SG/dP)'
  };
}

/**
 * Gas/steam valve sizing (ISA 75.01, compressible flow).
 * Subcritical:  Cv = W / (16.1 * P1 * Y) * sqrt(T1 * Z / (M * dP/P1 ... ))
 * Uses the standard mass-flow form:
 *   Cv = qm / (Kv_factor * P1 * Y) * sqrt(T1 * Z / (M))   with imperial constants
 * We implement the widely used form:
 *   Cv = Q_std / (16.1 * P1 * Y) * sqrt( (G * T_std) / (T1 * Z) ) ... simplified below.
 *
 * Choked flow when P2/P1 <= 0.53 (k=1.4 ratio, ~P_crit).
 *
 * @param {Object} p
 * @param {number} p.massFlow_kg_s  - mass flow rate
 * @param {number} p.P1_barA        - inlet pressure (bar absolute)
 * @param {number} p.P2_barA        - outlet pressure (bar absolute)
 * @param {number} p.T1_K           - inlet temperature (K)
 * @param {number} p.molarMass_kg_kmol - molecular weight (kg/kmol, e.g. 18.015 for steam, 28.97 air)
 * @param {number} [p.k]            - ratio of specific heats (default 1.4)
 * @param {number} [p.Z]            - compressibility factor (default 1.0)
 * @returns {{Cv, choked, pressureRatio, criticalRatio, Y}}
 */
export function sizeGasCv({ massFlow_kg_s, P1_barA, P2_barA, T1_K, molarMass_kg_kmol, k = 1.4, Z = 1.0 }) {
  if (!(massFlow_kg_s > 0)) throw new Error('massFlow_kg_s must be > 0');
  if (!(P1_barA > 0)) throw new Error('P1_barA must be > 0');
  if (!(P2_barA > 0)) throw new Error('P2_barA must be > 0');
  if (P2_barA >= P1_barA) throw new Error('P2 must be < P1 (flow direction)');

  const r = P2_barA / P1_barA;
  // Critical pressure ratio for isentropic flow
  const r_crit = Math.pow(2 / (k + 1), k / (k - 1));
  const choked = r <= r_crit;
  const r_eff = choked ? r_crit : r;

  // Expansion factor Y (ISA): Y = 1 - r/(3*Fr) * ... approximate form valid to r_crit
  // Y = sqrt( (k/(k-1)) * (r_eff^(2/k) - r_eff^((k+1)/k)) / (1 - r_eff) )  — exact isentropic form
  const Y = Math.sqrt(
    ((k / (k - 1)) *
      (Math.pow(r_eff, 2 / k) - Math.pow(r_eff, (k + 1) / k))) /
      (1 - r_eff)
  );

  // Cv from mass flow (ISA 75.01 form, SI intermediate then converted):
  // qm = Cv * Y * P1_barA * sqrt(MW * 1e3 ... ) — use constant derived from:
  //   qm [kg/s] = 0.0249 * Cv * P1[barA] * Y * sqrt(MW / (T1 * Z))   (k=1.4 family, approx)
  // More general: qm = Cv * P1_Pa * Y * sqrt( MW_kg_kmol / (R * T1 * Z) ) / 3600 * K
  // We use the exact isentropic orifice-mass relation with Cv = Q_ref water coefficient:
  const R_universal = 8314.462618; // J/(kmol·K)
  // Sonic-equivalent area: Cv [US gpm] relates to flow area via water calibration:
  //   Cv = 1.0006 * A_ft2 ... (1 Cv ≈ 1.0063e-4 m² effective area, water @ 1 psi, 60F)
  const area_m2_per_Cv = 1.0063e-4;

  // Isentropic mass flow through effective area:
  //   qm = Cd * A * P1 * sqrt( (k/(R_specific*T1)) * (r_eff^(2/k)) * (1 - r_eff^((k-1)/k)) / (1 - r_eff) ... )
  // Simplified standard form: qm = A * P1 * sqrt( M/(Z*R*T1) ) * sqrt( k/(k-1) * (r^(2/k) - r^((k+1)/k)) )
  const R_specific = R_universal / molarMass_kg_kmol; // J/(kg·K)
  const massFlux =
    P1_barA * 1e5 *
    Math.sqrt(molarMass_kg_kmol * 1000 / (Z * R_universal * T1_K)) * // kg/(m²·s) with P1 factor
    Math.sqrt((k / (k - 1)) * (Math.pow(r_eff, 2 / k) - Math.pow(r_eff, (k + 1) / k)));
  // note: sqrt(MW_kg/mol/(Z*R*T)) — MW in kg/mol = molarMass/1000:
  const massFlux2 =
    (P1_barA * 1e5) *
    Math.sqrt((molarMass_kg_kmol / 1000) / (Z * R_universal * T1_K)) *
    Math.sqrt((k / (k - 1)) * (Math.pow(r_eff, 2 / k) - Math.pow(r_eff, (k + 1) / k)));

  const areaRequired = massFlow_kg_s / massFlux2; // m²
  const Cv = areaRequired / area_m2_per_Cv;

  return {
    Cv: Math.ceil(Cv * 100) / 100,
    choked,
    pressureRatio: Math.round(r * 1000) / 1000,
    criticalRatio: Math.round(r_crit * 1000) / 1000,
    Y: Math.round(Y * 1000) / 1000,
    formula: choked
      ? 'ISA 75.01 choked: qm = A*P1*sqrt(M/(ZRT))*sqrt(k/(k-1)*(rc^(2/k)-rc^((k+1)/k)))'
      : 'ISA 75.01 subcritical (isentropic expansion)'
  };
}

/**
 * Select a standard Cv rating >= required (ANSI class trim sizes).
 */
const STANDARD_CV = [0.1, 0.25, 0.5, 1, 2, 3.5, 6, 11, 16, 25, 38, 55, 80, 110, 160, 230, 320, 450, 620, 900, 1250, 1750, 2500];
export function selectValveCv(requiredCv) {
  const found = STANDARD_CV.find(s => s >= requiredCv);
  if (!found) throw new Error(`Required Cv ${requiredCv} exceeds standard range (${STANDARD_CV[STANDARD_CV.length - 1]})`);
  return { selectedCv: found, utilization: Math.round((requiredCv / found) * 100) / 100 };
}

export default { sizeLiquidCv, sizeGasCv, selectValveCv };
