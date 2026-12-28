// ChemFlow Studio - Pressure Relief Device Sizing (API 520 Part I)
// Liquid and gas/vapor PRV/rupture-disk orifice areas

/**
 * Gas expansion coefficient C for API 520 vapor sizing.
 *   C = 520 * sqrt( k * (2/(k+1))^((k+1)/(k-1)) )
 * k=1.4 (air) → ~356; conservative default k=1.00 → 315.
 */
export function gasCoefficientC(k) {
  if (!(k > 0)) throw new Error('k must be > 0');
  if (k <= 1.0001) return 315; // conservative default per API 520
  const term = Math.pow(2 / (k + 1), (k + 1) / (k - 1));
  return 520 * Math.sqrt(k * term);
}

/**
 * Liquid PRV effective orifice area (API 520):
 *   A = Q / (38 * Kd * Kw * Kv * Kc) * sqrt(G / dP)
 * @param {Object} p
 * @param {number} p.Q_gpm    - volumetric flow at relieving conditions (US gpm)
 * @param {number} p.G        - specific gravity (liquid/water @ 60F)
 * @param {number} p.dP_psi   - differential pressure P1 - P2 (psi)
 * @param {number} [p.Kd=0.65] - discharge coefficient (liquid PRV)
 * @param {number} [p.Kw=1.0]  - back-pressure correction
 * @param {number} [p.Kv=1.0]  - viscosity correction
 * @param {number} [p.Kc=1.0]  - combination correction (0.9 w/ rupture disk)
 * @returns {{A_in2, A_mm2, diameter_in, diameter_mm}}
 */
export function sizeReliefLiquid({ Q_gpm, G, dP_psi, Kd = 0.65, Kw = 1.0, Kv = 1.0, Kc = 1.0 }) {
  if (!(Q_gpm > 0)) throw new Error('Q_gpm must be > 0');
  if (!(G > 0)) throw new Error('G must be > 0');
  if (!(dP_psi > 0)) throw new Error('dP_psi must be > 0');
  if (!(Kd > 0 && Kd <= 1) || !(Kw > 0) || !(Kv > 0) || !(Kc > 0)) throw new Error('K factors must be in (0, 1]');

  const A = (Q_gpm / (38 * Kd * Kw * Kv * Kc)) * Math.sqrt(G / dP_psi);
  return {
    A_in2: Math.round(A * 1e4) / 1e4,
    A_mm2: Math.round(A * 645.16 * 10) / 10,
    diameter_in: Math.round(Math.sqrt(4 * A / Math.PI) * 1000) / 1000,
    diameter_mm: Math.round(Math.sqrt(4 * A / Math.PI) * 25.4 * 10) / 10,
    service: 'liquid'
  };
}

/**
 * Gas/vapor PRV effective orifice area (API 520, choked/critical flow):
 *   A = W / (C * Kd * P1 * Kb * Kc) * sqrt(T * Z / M)
 * @param {Object} p
 * @param {number} p.W_lb_hr  - mass relief rate (lb/hr)
 * @param {number} p.T_R      - relieving temperature (Rankine = F + 460)
 * @param {number} p.P1_psia  - upstream relieving pressure (psia = set + overpressure + atm)
 * @param {number} p.M_lb_mol - molecular weight (lb/lbmol)
 * @param {number} p.k        - Cp/Cv
 * @param {number} [p.Z=1.0]  - compressibility
 * @param {number} [p.Kd=0.975] - discharge coefficient (gas PRV)
 * @param {number} [p.Kb=1.0] - back-pressure correction
 * @param {number} [p.Kc=1.0] - combination correction
 * @returns {{A_in2, A_mm2, C, diameter_in, diameter_mm}}
 */
export function sizeReliefVapor({ W_lb_hr, T_R, P1_psia, M_lb_mol, k, Z = 1.0, Kb = 1.0, Kc = 1.0, Kd = 0.975 }) {
  if (!(W_lb_hr > 0)) throw new Error('W_lb_hr must be > 0');
  if (!(T_R > 0)) throw new Error('T_R must be > 0');
  if (!(P1_psia > 0)) throw new Error('P1_psia must be > 0');
  if (!(M_lb_mol > 0)) throw new Error('M_lb_mol must be > 0');
  if (!(Kb > 0) || !(Kc > 0) || !(Kd > 0 && Kd <= 1)) throw new Error('K factors must be in (0, 1]');

  const C = gasCoefficientC(k);
  const A = (W_lb_hr / (C * Kd * P1_psia * Kb * Kc)) * Math.sqrt((T_R * Z) / M_lb_mol);

  return {
    A_in2: Math.round(A * 1e4) / 1e4,
    A_mm2: Math.round(A * 645.16 * 10) / 10,
    diameter_in: Math.round(Math.sqrt(4 * A / Math.PI) * 1000) / 1000,
    diameter_mm: Math.round(Math.sqrt(4 * A / Math.PI) * 25.4 * 10) / 10,
    C: Math.round(C * 10) / 10,
    service: 'vapor',
    choked_assumed: true
  };
}

/**
 * Select next standard API orifice designation (D, E, F, G, H, J, K)
 * by effective area (in²): D=0.110, E=0.196, F=0.307, G=0.503, H=0.785,
 * J=1.287, K=1.838 (in², rounded).
 */
const API_ORIFICES = [
  { designation: 'D', A_in2: 0.110 },
  { designation: 'E', A_in2: 0.196 },
  { designation: 'F', A_in2: 0.307 },
  { designation: 'G', A_in2: 0.503 },
  { designation: 'H', A_in2: 0.785 },
  { designation: 'J', A_in2: 1.287 },
  { designation: 'K', A_in2: 1.838 }
];
export function selectOrifice(requiredA_in2) {
  const found = API_ORIFICES.find(o => o.A_in2 >= requiredA_in2);
  if (!found) throw new Error(`Required area ${requiredA_in2} in² exceeds largest standard orifice (K, 1.838 in²)`);
  return { designation: found.designation, A_in2: found.A_in2, utilization: Math.round((requiredA_in2 / found.A_in2) * 100) / 100 };
}

export default { gasCoefficientC, sizeReliefLiquid, sizeReliefVapor, selectOrifice };
