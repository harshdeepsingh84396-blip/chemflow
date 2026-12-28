// ChemFlow Studio - Psychrometrics (moist air properties)
// Humidity ratio, dew point, enthalpy, wet bulb, saturation properties

const P_ATM = 101325; // Pa

/**
 * Saturation vapor pressure of water over liquid (Tetens approximation).
 * Psat = 610.78 * exp(17.2694 * T / (T + 238.3))  [Pa], T in °C (valid -40..50°C)
 */
export function saturationPressurePa(T_C) {
  if (T_C <= -40 || T_C >= 50) {
    // August-Roche-Magnus extended range fallback
    return 610.94 * Math.exp((17.625 * T_C) / (T_C + 243.04));
  }
  return 610.78 * Math.exp((17.2694 * T_C) / (T_C + 238.3));
}

/**
 * Inverse of saturation pressure: dew point temperature from vapor pressure.
 * Td = 238.3 * ln(Pw/610.78) / (17.2694 - ln(Pw/610.78))  [°C]
 */
export function dewPointC(Pw_Pa) {
  if (!(Pw_Pa > 0)) throw new Error('Pw_Pa must be > 0');
  const ln = Math.log(Pw_Pa / 610.78);
  return (238.3 * ln) / (17.2694 - ln);
}

/**
 * Humidity ratio (kg water / kg dry air).
 *   W = 0.62198 * Pw / (P - Pw)
 * @param {number} Pw_Pa - vapor partial pressure
 * @param {number} [P_Pa=P_ATM] - total pressure
 */
export function humidityRatio(Pw_Pa, P_Pa = P_ATM) {
  if (!(Pw_Pa > 0)) throw new Error('Pw_Pa must be > 0');
  if (Pw_Pa >= P_Pa) throw new Error('Pw must be < total pressure (air saturated beyond limits)');
  return 0.62198 * Pw_Pa / (P_Pa - Pw_Pa);
}

/**
 * Relative humidity (0-1) from dry-bulb temperature and humidity ratio.
 *   phi = Pw / Psat(T)   with Pw = W*P / (0.62198 + W)
 */
export function relativeHumidity(T_C, W, P_Pa = P_ATM) {
  const Pw = (W * P_Pa) / (0.62198 + W);
  const Psat = saturationPressurePa(T_C);
  return Math.min(1, Math.max(0, Pw / Psat));
}

/**
 * Moist-air enthalpy (kJ/kg dry air).
 *   h = 1.006*T + W*(2501 + 1.86*T)
 */
export function enthalpy_kJ_kg(T_C, W) {
  return 1.006 * T_C + W * (2501 + 1.86 * T_C);
}

/**
 * Full psychrometric state from dry-bulb T and relative humidity (0-1).
 * @returns {{T_C, RH, Pw_Pa, W, Td_C, h_kJ_kg, Psat_Pa}}
 */
export function psychroState(T_C, RH, P_Pa = P_ATM) {
  if (RH <= 0 || RH > 1) throw new Error('RH must be in (0, 1]');
  const Psat = saturationPressurePa(T_C);
  const Pw = RH * Psat;
  const W = humidityRatio(Pw, P_Pa);
  return {
    T_C,
    RH,
    Pw_Pa: Math.round(Pw * 10) / 10,
    W: Math.round(W * 1e5) / 1e5,
    Td_C: Math.round(dewPointC(Pw) * 10) / 10,
    h_kJ_kg: Math.round(enthalpy_kJ_kg(T_C, W) * 10) / 10,
    Psat_Pa: Math.round(Psat * 10) / 10
  };
}

/**
 * Wet-bulb temperature by adiabatic-saturation energy balance:
 *   h(T, W) + (W_sat(Tw) - W) * Cw * Tw = h(Tw, W_sat(Tw))
 * where Cw = 4.186 kJ/(kg·K). Solved by bisection over [-20, T_C].
 */
export function wetBulbC(T_C, W, P_Pa = P_ATM) {
  const Cw = 4.186;
  const satW = (Tw) => humidityRatio(saturationPressurePa(Tw), P_Pa);
  const balance = (Tw) => {
    const Ws = satW(Tw);
    return enthalpy_kJ_kg(T_C, W) + Math.max(0, Ws - W) * Cw * Tw - enthalpy_kJ_kg(Tw, Ws);
  };
  let lo = -20, hi = T_C;
  if (balance(lo) < 0) return Math.round(lo * 10) / 10; // below range
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (balance(mid) > 0) lo = mid; else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 10) / 10;
}

/**
 * Mixing of two moist-air streams (conservation of dry air + water + energy).
 * @param {Object} a, b - {T_C, W, h?} streams with mass flow of DRY AIR kg_s
 * @returns {{T_mix_C, W_mix, m_dry_kg_s, h_mix_kJ_kg}}
 */
export function mixStreams(a, b) {
  const m = a.m_dry_kg_s + b.m_dry_kg_s;
  if (!(m > 0)) throw new Error('total dry-air flow must be > 0');
  const W_mix = (a.m_dry_kg_s * a.W + b.m_dry_kg_s * b.W) / m;
  const h_a = a.h_kJ_kg ?? enthalpy_kJ_kg(a.T_C, a.W);
  const h_b = b.h_kJ_kg ?? enthalpy_kJ_kg(b.T_C, b.W);
  const h_mix = (a.m_dry_kg_s * h_a + b.m_dry_kg_s * h_b) / m;
  // Invert h = 1.006*T + W*(2501 + 1.86*T) for T
  const T_mix = (h_mix - W_mix * 2501) / (1.006 + 1.86 * W_mix);
  return {
    T_mix_C: Math.round(T_mix * 10) / 10,
    W_mix: Math.round(W_mix * 1e5) / 1e5,
    m_dry_kg_s: Math.round(m * 1e4) / 1e4,
    h_mix_kJ_kg: Math.round(h_mix * 10) / 10
  };
}

/**
 * Cooling tower fill performance: enthalpy approach & range.
 * Outlet leaving-air saturation assumption: air leaves at (T_range) wet bulb + approach.
 * Returns required air-water flow ratio for given duty.
 *   Q_duty = m_w * Cp * (T_in - T_out)
 *   m_air needed from enthalpy driving force: Q = m_air * (h_out - h_in)
 */
export function coolingTowerDuty({ m_water_kg_s, T_in_C, T_out_C, T_wb_C, RH_in = 0.7 }) {
  if (T_in_C <= T_out_C) throw new Error('T_in must exceed T_out');
  const Cp = 4.186;
  const Q = m_water_kg_s * Cp * (T_in_C - T_out_C); // kW

  const inState = psychroState(T_wb_C, RH_in);
  const h_in = inState.h_kJ_kg;
  // Air leaves saturated at water outlet temperature (idealized)
  const h_out = enthalpy_kJ_kg(T_out_C, humidityRatio(saturationPressurePa(T_out_C)));

  const m_air = Q / Math.max(0.1, h_out - h_in); // kg/s dry air
  const approach_C = Math.round((T_out_C - T_wb_C) * 10) / 10;
  const range_C = Math.round((T_in_C - T_out_C) * 10) / 10;

  return {
    duty_kW: Math.round(Q * 10) / 10,
    m_air_kg_s: Math.round(m_air * 100) / 100,
    air_water_ratio: Math.round((m_air / m_water_kg_s) * 1000) / 1000,
    approach_C,
    range_C,
    note: 'Idealized: leaving air saturated at water outlet temp'
  };
}

export default {
  saturationPressurePa, dewPointC, humidityRatio, relativeHumidity,
  enthalpy_kJ_kg, psychroState, wetBulbC, mixStreams, coolingTowerDuty
};
