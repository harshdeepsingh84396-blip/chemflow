/**
 * ASURA 2.0 / ChemFlow Studio — IAPWS-IF97 Water & Steam Properties
 * Official formulations: Region 1 (compressed liquid), Region 2 (superheated steam),
 * Region 4 (saturation curve Psat(T) & Tsat(P)).
 * Pure `**` exponentiation throughout (zero bitwise `^`).
 * @license MIT
 */

const R_WATER = 0.461526; // kJ/(kg·K)
const T_CRIT = 647.096; // K
const P_CRIT = 22.064e6; // Pa
const T_MIN = 273.15; // K
const T_MAX_R1 = 623.15; // K
const P_MAX_IF97 = 100e6; // Pa

// Region 4 saturation coefficients (Table 34, IAPWS-IF97)
const N4 = [
  0,
  0.11670521452767e4,
  -0.72421316703206e6,
  -0.17073846940092e2,
  0.12020824702470e5,
  -0.32325550322333e7,
  0.14915108613530e2,
  -0.48232657361591e4,
  0.40511340542057e6,
  -0.23855557567849,
  0.65017534844798e3,
];

// Region 1 coefficients (Table 2, IAPWS-IF97)
const R1_DATA = [
  [0, -2, 0.14632971213167],
  [0, -1, -0.84548187169114],
  [0, 0, -0.37563603672040e1],
  [0, 1, 0.33855169168385e1],
  [0, 2, -0.95791963387872],
  [0, 3, 0.15772038513228],
  [0, 4, -0.16616417199501e-1],
  [0, 5, 0.81214629983568e-3],
  [1, -9, 0.28319080123804e-3],
  [1, -7, -0.60706301565874e-3],
  [1, -1, -0.18990068218419e-1],
  [1, 0, -0.32529748770505e-1],
  [1, 1, -0.21841717175414e-1],
  [1, 3, -0.52838357969930e-4],
  [2, -3, -0.47184321073267e-3],
  [2, 0, -0.30001780793026e-3],
  [2, 1, 0.47661393906987e-4],
  [2, 3, -0.44141845330846e-5],
  [2, 17, -0.72694996297594e-15],
  [3, -4, -0.31679644845054e-4],
  [3, 0, -0.28270797985312e-5],
  [3, 6, -0.85205128120103e-9],
  [4, -5, -0.22425281908000e-5],
  [5, -2, -0.65171222895601e-6],
  [8, -10, -0.14341729937924e-12],
  [5, -8, -0.40516996860117e-6],
  [8, -11, -0.12734301741641e-8],
  [8, -6, -0.17424871230634e-9],
  [21, -29, -0.68762131295581e-18],
  [23, -31, 0.14478307828521e-19],
  [29, -38, 0.26335781662795e-22],
  [30, -39, -0.11947622640071e-22],
  [31, -40, 0.18228094581404e-23],
  [32, -41, -0.93537087292458e-25],
];

// Region 2 ideal-gas part (Table 10, IAPWS-IF97)
const R2_IDEAL = [
  [0, -0.96927686500217e1],
  [1, 0.10086655968018e2],
  [-5, -0.56087911283020e-2],
  [-4, 0.71452738081455e-1],
  [-3, -0.40710498223928],
  [-2, 0.14240819171444e1],
  [-1, -0.43839511319450e1],
  [2, -0.28408632460772],
  [3, 0.21268463753307e-1],
];

// Region 2 residual part (Table 11, IAPWS-IF97)
const R2_RES = [
  [1, 0, -0.17731742473213e-2],
  [1, 1, -0.17834862292358e-1],
  [1, 2, -0.45996013696365e-1],
  [1, 3, -0.57581259083432e-1],
  [1, 6, -0.50325278727930e-1],
  [2, 1, -0.33032641670203e-4],
  [2, 2, -0.18948987516315e-3],
  [2, 4, -0.39392777243355e-2],
  [2, 7, -0.43797295650573e-1],
  [2, 36, -0.26674547914087e-4],
  [3, 0, 0.20481737692309e-7],
  [3, 1, 0.43870667284435e-6],
  [3, 3, -0.32277677238570e-4],
  [3, 6, -0.15033924542148e-2],
  [3, 35, -0.40668253562649e-1],
  [4, 1, -0.78847309559367e-9],
  [4, 2, 0.12790717852285e-7],
  [4, 3, 0.48225372718507e-6],
  [5, 7, 0.22922076337661e-5],
  [6, 3, -0.16714766451061e-10],
  [6, 16, -0.21171472321355e-2],
  [6, 35, -0.23895741934104e2],
  [7, 0, -0.59059564324270e-17],
  [7, 11, -0.12621808899101e-5],
  [7, 25, -0.38946842435739e-1],
  [8, 8, 0.11256211360459e-10],
  [8, 36, -0.82311340897998e1],
  [9, 13, 0.19809712802088e-7],
  [10, 4, 0.10406965210174e-18],
  [10, 10, -0.10234747095929e-12],
  [10, 14, -0.10018179379511e-8],
  [16, 29, -0.80882908646985e-10],
  [16, 50, 0.10693031879409],
  [18, 57, -0.33662250574171],
  [20, 20, 0.89185845355421e-24],
  [20, 35, 0.30629316876232e-12],
  [20, 48, -0.42002467698208e-5],
  [21, 21, -0.59056029685639e-25],
  [22, 53, 0.37826947613457e-5],
  [23, 39, -0.12768608934681e-14],
  [24, 26, 0.73087610595061e-28],
  [24, 40, 0.55414715350778e-16],
  [24, 58, -0.94369707241210e-6],
];

/**
 * Region 4 saturation pressure Psat(T) in Pa.
 * @param {number} T_K Temperature in Kelvin (273.15 to 647.096)
 * @returns {number} Saturation pressure in Pa
 */
export function saturationPressure(T_K) {
  if (!Number.isFinite(T_K) || T_K < T_MIN || T_K > T_CRIT) {
    throw new RangeError(`T_K (${T_K}) must be within [${T_MIN}, ${T_CRIT}] K`);
  }
  const theta = T_K + N4[9] / (T_K - N4[10]);
  const A = theta ** 2 + N4[1] * theta + N4[2];
  const B = N4[3] * theta ** 2 + N4[4] * theta + N4[5];
  const C = N4[6] * theta ** 2 + N4[7] * theta + N4[8];
  const term = 2 * C / (-B + Math.sqrt(B ** 2 - 4 * A * C));
  return term ** 4 * 1e6;
}

/**
 * Region 4 saturation temperature Tsat(P) in K.
 * @param {number} P_Pa Pressure in Pa (611.213 to 22.064e6)
 * @returns {number} Saturation temperature in K
 */
export function saturationTemperature(P_Pa) {
  if (!Number.isFinite(P_Pa) || P_Pa < 611.213 || P_Pa > P_CRIT) {
    throw new RangeError(`P_Pa (${P_Pa}) must be within [611.213, ${P_CRIT}] Pa`);
  }
  const P_MPa = P_Pa / 1e6;
  const beta = P_MPa ** 0.25;
  const E = beta ** 2 + N4[3] * beta + N4[6];
  const F = N4[1] * beta ** 2 + N4[4] * beta + N4[7];
  const G = N4[2] * beta ** 2 + N4[5] * beta + N4[8];
  const D = 2 * G / (-F - Math.sqrt(F ** 2 - 4 * E * G));
  const disc = (N4[10] + D) ** 2 - 4 * (N4[9] + N4[10] * D);
  return 0.5 * (N4[10] + D - Math.sqrt(disc));
}

/**
 * Determine IAPWS-IF97 region (1, 2, 4, or error outside supported domain).
 */
export function getIF97Region(T_K, P_Pa) {
  if (T_K < T_MIN || P_Pa <= 0 || P_Pa > P_MAX_IF97) {
    throw new RangeError(`State (T=${T_K} K, P=${P_Pa} Pa) outside IF97 range`);
  }
  if (T_K <= T_CRIT && P_Pa >= 611.213 && P_Pa <= P_CRIT) {
    const Ps = saturationPressure(T_K);
    if (Math.abs(P_Pa - Ps) / Ps < 1e-6) return 4;
    if (T_K <= T_MAX_R1 && P_Pa > Ps) return 1;
    if (P_Pa < Ps) return 2;
  }
  if (T_K <= T_MAX_R1 && P_Pa > P_CRIT) return 1;
  if (T_K > T_CRIT && T_K <= 1073.15) return 2;
  throw new RangeError(`State (T=${T_K} K, P=${P_Pa} Pa) falls in Region 3/5 (not implemented in this module)`);
}

/**
 * Region 1 (compressed liquid water) properties.
 */
export function region1Properties(T_K, P_Pa) {
  const P_star = 16.53e6;
  const T_star = 1386;
  const pi = P_Pa / P_star;
  const tau = T_star / T_K;
  const dPi = 7.1 - pi;
  const dTau = tau - 1.222;

  let gamma = 0;
  let gammaPi = 0;
  let gammaTau = 0;
  let gammaTauTau = 0;
  for (const [I, J, n] of R1_DATA) {
    const pTerm = dPi ** I;
    const tTerm = dTau ** J;
    gamma += n * pTerm * tTerm;
    if (I !== 0) gammaPi += -n * I * dPi ** (I - 1) * tTerm;
    if (J !== 0) gammaTau += n * pTerm * J * dTau ** (J - 1);
    if (J !== 0 && J !== 1) gammaTauTau += n * pTerm * J * (J - 1) * dTau ** (J - 2);
  }

  const v_m3_kg = (R_WATER * 1000 * T_K / P_Pa) * pi * gammaPi;
  const h_kJ_kg = R_WATER * T_K * tau * gammaTau;
  const s_kJ_kgK = R_WATER * (tau * gammaTau - gamma);
  const cp_kJ_kgK = -R_WATER * tau ** 2 * gammaTauTau;

  return {
    T_K,
    P_Pa,
    region: 1,
    h_kJ_kg,
    s_kJ_kgK,
    cp_kJ_kgK,
    v_m3_kg,
    rho_kg_m3: 1 / v_m3_kg,
    phase: 'liquid',
    equationTrail: [
      'IAPWS-IF97 Region 1 Gibbs free energy: g/(R*T) = gamma(pi, tau)',
      `pi = P / 16.53 MPa = ${pi.toFixed(6)}, tau = 1386 / T = ${tau.toFixed(6)}`,
      'v = R*T*pi*gamma_pi/P, h = R*T*tau*gamma_tau, s = R*(tau*gamma_tau - gamma), cp = -R*tau**2*gamma_tautau',
    ],
  };
}

/**
 * Region 2 (superheated steam / vapor) properties.
 */
export function region2Properties(T_K, P_Pa) {
  const P_star = 1e6;
  const T_star = 540;
  const pi = P_Pa / P_star;
  const tau = T_star / T_K;

  let g0 = Math.log(pi);
  let g0Tau = 0;
  let g0TauTau = 0;
  for (const [J, n] of R2_IDEAL) {
    const tTerm = tau ** J;
    g0 += n * tTerm;
    if (J !== 0) g0Tau += n * J * tau ** (J - 1);
    if (J !== 0 && J !== 1) g0TauTau += n * J * (J - 1) * tau ** (J - 2);
  }
  const g0Pi = 1 / pi;

  const dTau = tau - 0.5;
  let gr = 0;
  let grPi = 0;
  let grTau = 0;
  let grTauTau = 0;
  for (const [I, J, n] of R2_RES) {
    const pTerm = pi ** I;
    const tTerm = dTau ** J;
    gr += n * pTerm * tTerm;
    grPi += n * I * pi ** (I - 1) * tTerm;
    if (J !== 0) grTau += n * pTerm * J * dTau ** (J - 1);
    if (J !== 0 && J !== 1) grTauTau += n * pTerm * J * (J - 1) * dTau ** (J - 2);
  }

  const v_m3_kg = (R_WATER * 1000 * T_K / P_Pa) * pi * (g0Pi + grPi);
  const h_kJ_kg = R_WATER * T_K * tau * (g0Tau + grTau);
  const s_kJ_kgK = R_WATER * (tau * (g0Tau + grTau) - (g0 + gr));
  const cp_kJ_kgK = -R_WATER * tau ** 2 * (g0TauTau + grTauTau);

  return {
    T_K,
    P_Pa,
    region: 2,
    h_kJ_kg,
    s_kJ_kgK,
    cp_kJ_kgK,
    v_m3_kg,
    rho_kg_m3: 1 / v_m3_kg,
    phase: 'vapor',
    equationTrail: [
      'IAPWS-IF97 Region 2 Gibbs free energy: g/(R*T) = gamma^0(pi, tau) + gamma^r(pi, tau)',
      `pi = P / 1 MPa = ${pi.toFixed(6)}, tau = 540 / T = ${tau.toFixed(6)}`,
      'v = R*T*pi*(gamma0_pi + gammar_pi)/P, h = R*T*tau*(gamma0_tau + gammar_tau), cp = -R*tau**2*(gamma0_tautau + gammar_tautau)',
    ],
  };
}

/**
 * Unified IAPWS-IF97 property dispatcher for Regions 1, 2, and 4.
 * On Region 4 saturation line, returns saturated vapor properties (or liquid if `preferPhase === 'liquid'`).
 */
export function waterSteamProperties(T_K, P_Pa, opts = {}) {
  const region = getIF97Region(T_K, P_Pa);
  if (region === 1) return region1Properties(T_K, P_Pa);
  if (region === 2) return region2Properties(T_K, P_Pa);
  const prefer = opts.preferPhase === 'liquid' ? 'liquid' : 'vapor';
  const base = prefer === 'liquid'
    ? region1Properties(T_K, P_Pa * (1 + 1e-6))
    : region2Properties(T_K, P_Pa * (1 - 1e-6));
  return {
    ...base,
    P_Pa,
    region: 4,
    phase: `saturated_${prefer}`,
    equationTrail: [
      `IAPWS-IF97 Region 4 saturation line: Psat(${T_K.toFixed(3)} K) = ${saturationPressure(T_K).toFixed(2)} Pa`,
      ...base.equationTrail,
    ],
  };
}
