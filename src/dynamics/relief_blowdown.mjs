// ============================================================
// ChemFlow Studio — Pressure Relief Sizing & Vessel Blowdown Dynamics
// Zero-dependency ESM.
//
// Covers:
//  - API 520 Part I gas/vapor and liquid PSV sizing (wraps relief_sizing.mjs)
//    plus two-phase homogeneous-equilibrium-style screening.
//  - API 521 fire-case heat input (wraps api521_reach.mjs) and vessel
//    depressurization / blowdown ODE integration with choked/unchoked
//    relief flow, optional fire heat input, and mass/energy accounting.
//
// Engineering screening correlations only; not a substitute for a
// licensed relief-valve vendor calculation or detailed dynamic simulation.
// ============================================================

import {
  gasCoefficientC,
  sizeReliefLiquid,
  sizeReliefVapor,
  selectOrifice,
} from '../plugins/safety/relief_sizing.mjs';
import { api521FireCaseHeatInput } from '../compliance/api521_reach.mjs';
import { waterSteamProperties, saturationTemperature } from '../thermo/iapws_if97.mjs';

const R_UNIVERSAL = 8.314462618; // J/(mol K)
const PSI_TO_PA = 6894.757293168;
const IN2_TO_M2 = 0.00064516;
const LB_TO_KG = 0.45359237;
const BTU_HR_TO_W = 0.29307107;
const RANKINE_OFFSET = 459.67;
const KELVIN_OFFSET = 273.15;

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round(v, d = 3) {
  if (!Number.isFinite(v)) return v;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

// ---------------------------------------------------------------------------
// API 520 / 521 relief sizing
// ---------------------------------------------------------------------------

/**
 * Size a pressure-relief valve for gas/vapor, liquid, or two-phase service.
 * Accepts SI or US customary inputs and returns required area, selected API
 * orifice designation, and capacity checks.
 *
 * @param {Object} params
 * @param {'vapor'|'gas'|'liquid'|'two_phase'} [params.service='vapor']
 * @param {number} [params.massFlow_kg_s] relieving mass flow (SI)
 * @param {number} [params.W_lb_hr] relieving mass flow (US)
 * @param {number} [params.volFlow_m3_s] liquid volumetric flow (SI)
 * @param {number} [params.Q_gpm] liquid volumetric flow (US gpm)
 * @param {number} [params.T_K] relieving temperature (K)
 * @param {number} [params.T_R] relieving temperature (Rankine)
 * @param {number} [params.P1_Pa] upstream relieving pressure (Pa abs)
 * @param {number} [params.P1_psia] upstream relieving pressure (psia)
 * @param {number} [params.P2_Pa] downstream back pressure (Pa abs)
 * @param {number} [params.P2_psia] downstream back pressure (psia)
 * @param {number} [params.MW_kg_kmol] molecular weight (kg/kmol = g/mol)
 * @param {number} [params.k=1.4] ideal-gas heat capacity ratio
 * @param {number} [params.Z=1.0] compressibility factor
 * @param {number} [params.density_kg_m3] liquid density
 * @param {number} [params.sg] liquid specific gravity (water=1)
 * @param {number} [params.Kd] discharge coefficient
 * @param {number} [params.Kb=1.0] back-pressure correction
 * @param {number} [params.Kc=1.0] combination correction
 * @param {number} [params.Kw=1.0] liquid back-pressure correction
 * @param {number} [params.Kv=1.0] liquid viscosity correction
 * @param {number} [params.latentHeat_J_kg] latent heat for two-phase screening
 * @param {number} [params.liquidFraction=0.5] vapor mass fraction for two-phase
 */
export function sizePressureRelief(params = {}) {
  const rawService = String(params.service ?? params.phase ?? 'vapor').toLowerCase();
  const isLiquid = /liquid/.test(rawService);
  const isTwoPhase = /two.?phase|flashing|mixture/.test(rawService);
  const service = isTwoPhase ? 'two_phase' : (isLiquid ? 'liquid' : 'vapor');

  const P1_Pa = num(params.P1_Pa, num(params.P1_psia, 0) * PSI_TO_PA);
  const P2_Pa = num(params.P2_Pa, num(params.P2_psia, 0) * PSI_TO_PA);
  const P1_psia = P1_Pa > 0 ? P1_Pa / PSI_TO_PA : num(params.P1_psia, 0);
  const P2_psia = P2_Pa > 0 ? P2_Pa / PSI_TO_PA : num(params.P2_psia, 0);
  const T_K = num(params.T_K, num(params.T_R, 0) > 0 ? num(params.T_R, 0) / 1.8 : 0);
  const T_R = T_K > 0 ? T_K * 1.8 : num(params.T_R, 0);
  const MW = Math.max(1, num(params.MW_kg_kmol ?? params.MW ?? params.mw, 28.97));
  const k = clamp(num(params.k ?? params.gamma, 1.4), 1.01, 1.67);
  const Z = clamp(num(params.Z, 1.0), 0.1, 2.0);
  const Kd = num(params.Kd, service === 'liquid' ? 0.65 : 0.975);
  const Kb = clamp(num(params.Kb, 1.0), 0.05, 1.0);
  const Kc = clamp(num(params.Kc, 1.0), 0.05, 1.0);
  const Kw = clamp(num(params.Kw, 1.0), 0.05, 1.0);
  const Kv = clamp(num(params.Kv, 1.0), 0.05, 1.0);

  if (!(P1_psia > 0)) throw new Error('Relief sizing requires positive upstream relieving pressure P1_Pa or P1_psia');
  if (service !== 'liquid' && !(T_R > 0)) throw new Error('Relief sizing requires positive relieving temperature T_K or T_R');

  const W_lb_hr = num(params.W_lb_hr, num(params.massFlow_kg_s, 0) / LB_TO_KG * 3600);
  const Q_gpm = num(params.Q_gpm, num(params.volFlow_m3_s, 0) * 15850.32314);
  const rhoL = Math.max(100, num(params.density_kg_m3, num(params.sg, 1) * 999.0));
  const G = Math.max(0.05, num(params.sg, rhoL / 999.0));

  let areaRes;
  let basis;
  if (service === 'liquid') {
    if (!(Q_gpm > 0)) throw new Error('Liquid relief sizing requires positive Q_gpm or volFlow_m3_s');
    const dP_psi = Math.max(1e-3, num(params.dP_psi, P1_psia - P2_psia > 0 ? P1_psia - P2_psia : P1_psia * 0.1));
    areaRes = sizeReliefLiquid({ Q_gpm, G, dP_psi, Kd, Kw, Kv, Kc });
    basis = { method: 'API 520 liquid', Q_gpm: round(Q_gpm, 3), dP_psi: round(dP_psi, 3), G: round(G, 4) };
  } else if (service === 'two_phase') {
    // Homogeneous equilibrium screening: size vapor and liquid legs separately
    // using the vapor mass fraction and take the larger required area.
    const x = clamp(num(params.vaporMassFraction ?? params.quality, 1 - num(params.liquidFraction, 0.5)), 0.01, 0.99);
    const Wv_lb_hr = Math.max(1e-6, W_lb_hr * x);
    const Wl_lb_hr = Math.max(1e-6, W_lb_hr * (1 - x));
    if (!(W_lb_hr > 0)) throw new Error('Two-phase relief sizing requires positive mass flow');
    const vaporRes = sizeReliefVapor({ W_lb_hr: Wv_lb_hr, T_R, P1_psia, M_lb_mol: MW, k, Z, Kb, Kc, Kd });
    const Ql_gpm = (Wl_lb_hr / 3600) / (rhoL / LB_TO_KG) * 15850.32314;
    const dP_psi = Math.max(1e-3, P1_psia - P2_psia > 0 ? P1_psia - P2_psia : P1_psia * 0.1);
    const liquidRes = sizeReliefLiquid({ Q_gpm: Math.max(1e-6, Ql_gpm), G, dP_psi, Kd: 0.65, Kw, Kv, Kc });
    const governing = vaporRes.A_in2 >= liquidRes.A_in2 ? 'vapor' : 'liquid';
    areaRes = {
      A_in2: Math.max(vaporRes.A_in2, liquidRes.A_in2),
      A_mm2: Math.max(vaporRes.A_mm2, liquidRes.A_mm2),
      diameter_in: Math.max(vaporRes.diameter_in, liquidRes.diameter_in),
      diameter_mm: Math.max(vaporRes.diameter_mm, liquidRes.diameter_mm),
      C: vaporRes.C,
      service: 'two_phase',
      choked_assumed: true,
      vaporLeg: vaporRes,
      liquidLeg: liquidRes,
      governing,
    };
    basis = {
      method: 'API 520 two-phase homogeneous screening (max of vapor/liquid legs)',
      vaporMassFraction: round(x, 4),
      W_lb_hr: round(W_lb_hr, 2),
      governing,
    };
  } else {
    if (!(W_lb_hr > 0)) throw new Error('Vapor relief sizing requires positive W_lb_hr or massFlow_kg_s');
    areaRes = sizeReliefVapor({ W_lb_hr, T_R, P1_psia, M_lb_mol: MW, k, Z, Kb, Kc, Kd });
    basis = { method: 'API 520 vapor (choked)', W_lb_hr: round(W_lb_hr, 2), T_R: round(T_R, 2), P1_psia: round(P1_psia, 3), k, Z, MW };
  }

  let selected = null;
  let selectionError = null;
  try {
    selected = selectOrifice(areaRes.A_in2);
  } catch (err) {
    selectionError = err.message;
  }

  return {
    service,
    requiredArea_in2: areaRes.A_in2,
    requiredArea_mm2: areaRes.A_mm2,
    requiredDiameter_in: areaRes.diameter_in,
    requiredDiameter_mm: areaRes.diameter_mm,
    selectedOrifice: selected,
    selectionError,
    basis,
    ...(areaRes.C !== undefined ? { gasCoefficientC: areaRes.C } : {}),
    ...(areaRes.vaporLeg ? { vaporLeg: areaRes.vaporLeg, liquidLeg: areaRes.liquidLeg, governing: areaRes.governing } : {}),
    assumptions: [
      'API 520 Part I orifice equations with standard discharge coefficients (Kd=0.975 vapor, 0.65 liquid).',
      'Vapor sizing assumes critical (choked) flow; back-pressure correction Kb defaults to 1.0.',
      'Two-phase uses homogeneous max(vapor-leg, liquid-leg) screening, not a full HEM/omega method.',
    ],
  };
}

/**
 * API 521 fire-case relief load screening for a vessel.
 * Wraps api521FireCaseHeatInput and converts heat input to vapor relief rate.
 *
 * @param {Object} params
 * @param {number} [params.diameter_m=2]
 * @param {number} [params.liquidHeight_m=1]
 * @param {number} [params.coefficient=1.0] API 521 C1 environment factor
 * @param {number} [params.fluxFraction=1.0] drainage/insulation factor F
 * @param {number} [params.latentHeat_J_kg=350000] latent heat at relieving pressure
 * @param {number} [params.sensibleHeatFraction=0] fraction of heat going to sensible heating
 */
export function sizeFireCaseRelief(params = {}) {
  const diameter = Math.max(0.1, num(params.diameter_m ?? params.diameter, 2));
  const liquidHeight = Math.max(0, num(params.liquidHeight_m ?? params.liquidHeight, 1));
  const coefficient = Math.max(0.01, num(params.coefficient, 1.0));
  const fluxFraction = clamp(num(params.fluxFraction, 1.0), 0.01, 1.0);
  const latentHeat = Math.max(1000, num(params.latentHeat_J_kg, 350000));
  const sensibleFrac = clamp(num(params.sensibleHeatFraction, 0), 0, 0.95);

  const fire = api521FireCaseHeatInput({ diameter, liquidHeight, coefficient, fluxFraction });
  const Q_kW = Number(fire.heatReleaseRate);
  const vaporizingHeat_W = Q_kW * 1000 * (1 - sensibleFrac);
  const reliefRate_kg_s = vaporizingHeat_W / latentHeat;
  const reliefRate_kg_hr = reliefRate_kg_s * 3600;

  return {
    diameter_m: diameter,
    liquidHeight_m: liquidHeight,
    wettedArea_m2: Number(fire.wettedArea),
    heatInput_kW: round(Q_kW, 2),
    latentHeat_J_kg: latentHeat,
    sensibleHeatFraction: sensibleFrac,
    reliefRate_kg_s: round(reliefRate_kg_s, 4),
    reliefRate_kg_hr: round(reliefRate_kg_hr, 2),
    formula: 'Q = C1 * F * Aw^0.82 (kW); W = Q*(1-f_sensible)/latentHeat',
    note: 'API 521 fire heat input screening; confirm wetted area, drainage and insulation credits for design.',
  };
}

// ---------------------------------------------------------------------------
// Vessel blowdown / depressurization dynamics
// ---------------------------------------------------------------------------

/**
 * Choked/unchoked ideal-gas mass flux through an orifice (kg/(m2 s)).
 * Uses compressible isentropic nozzle relations with discharge coefficient Cd.
 */
export function orificeMassFlux({ P_Pa, T_K, MW_kg_kmol = 28.97, k = 1.4, Z = 1.0, P_back_Pa = 101325, Cd = 0.8 }) {
  const P = Math.max(1, P_Pa);
  const Pb = Math.max(0, P_back_Pa);
  const T = Math.max(20, T_K);
  const M = Math.max(1, MW_kg_kmol) / 1000; // kg/mol
  const kk = clamp(k, 1.01, 1.67);
  const zz = clamp(Z, 0.2, 2.0);
  const rho = (P * M) / (zz * R_UNIVERSAL * T);
  const pr = Pb / P;
  const crit = Math.pow(2 / (kk + 1), kk / (kk - 1));
  let flux;
  let choked;
  if (pr <= crit) {
    choked = true;
    flux = P * Math.sqrt((kk * M) / (zz * R_UNIVERSAL * T)) * Math.pow(2 / (kk + 1), (kk + 1) / (2 * (kk - 1)));
  } else {
    choked = false;
    const term = Math.pow(pr, 2 / kk) - Math.pow(pr, (kk + 1) / kk);
    flux = P * Math.sqrt((2 * kk * M) / (zz * R_UNIVERSAL * T * (kk - 1)) * Math.max(0, term));
  }
  return { flux_kg_m2_s: Cd * flux, choked, rho_kg_m3: rho, criticalPressureRatio: crit };
}

/**
 * Integrate vessel blowdown (depressurization) dynamics with optional fire heat
 * input and relief-valve/orifice discharge.
 *
 * Model: adiabatic ideal-gas vessel with constant volume V and constant
 * discharge area A (orifice). Optional constant fire heat input Q_fire [W].
 * State: mass m [kg], temperature T [K]. Pressure P = m * R_specific * T / V.
 * Energy balance: d(m cv T)/dt = Q_fire - mdot_out * cp * T
 *   => dT/dt = (Q_fire - mdot_out * R_specific * T) / (m * cv)
 *   => dm/dt = -mdot_out
 * where mdot_out = Cd * A * flux(P, T) (choked/unchoked).
 *
 * @param {Object} params
 * @param {number} [params.V_m3=10] vessel volume
 * @param {number} [params.P0_Pa=2e6] initial pressure (abs)
 * @param {number} [params.T0_K=350] initial temperature
 * @param {number} [params.MW_kg_kmol=28.97] gas molecular weight
 * @param {number} [params.k=1.4] Cp/Cv
 * @param {number} [params.Z=1.0] compressibility
 * @param {number} [params.orificeArea_m2=1e-4] relief/orifice area
 * @param {number} [params.Cd=0.8] discharge coefficient
 * @param {number} [params.P_back_Pa=101325] back pressure
 * @param {number} [params.P_final_Pa=101325] target final pressure (stop time)
 * @param {number} [params.tFinal_s=600] maximum integration time
 * @param {number} [params.dt_s=0.5] integration time step
 * @param {number} [params.Q_fire_W=0] constant fire heat input
 * @param {number} [params.nSamples=200] max time-series samples returned
 */
export function simulateVesselBlowdown(params = {}) {
  const V = Math.max(1e-4, num(params.V_m3 ?? params.volume_m3, 10));
  const P0 = Math.max(1000, num(params.P0_Pa ?? params.P0, 2e6));
  const T0 = Math.max(50, num(params.T0_K ?? params.T0, 350));
  const MW = Math.max(1, num(params.MW_kg_kmol ?? params.MW, 28.97));
  const k = clamp(num(params.k ?? params.gamma, 1.4), 1.01, 1.67);
  const Z = clamp(num(params.Z, 1.0), 0.2, 2.0);
  const A = Math.max(1e-8, num(params.orificeArea_m2 ?? params.area_m2, 1e-4));
  const Cd = clamp(num(params.Cd, 0.8), 0.05, 1.0);
  const Pback = Math.max(0, num(params.P_back_Pa ?? params.backPressure_Pa, 101325));
  const Pfinal = Math.max(1000, num(params.P_final_Pa ?? params.P_final, Pback));
  const tFinal = Math.max(0.1, num(params.tFinal_s ?? params.tFinal, 600));
  const dt = clamp(num(params.dt_s ?? params.dt, 0.5), 0.01, 10);
  const Qfire = Math.max(0, num(params.Q_fire_W ?? params.fireHeat_W, 0));
  const nSamples = Math.max(2, Math.round(num(params.nSamples, 200)));

  const M = MW / 1000;
  const R_spec = R_UNIVERSAL / M; // J/(kg K)
  const cv = R_spec / (k - 1);
  const cp = cv + R_spec;

  let m = (P0 * V) / (Z * R_spec * T0);
  let T = T0;
  let t = 0;
  const m0 = m;
  const P = () => (m * R_spec * T) / V;

  const times = [0];
  const pressures = [P0];
  const temperatures = [T0];
  const masses = [m];
  const massRates = [0];
  const heatInputs = [Qfire];
  const energyCumulative = [0];

  let reliefEnergy_J = 0;
  let fireEnergy_J = 0;
  let steps = 0;
  let stoppedAtTarget = false;
  const maxSteps = Math.ceil(tFinal / dt) + 2;

  const deriv = (mm, TT) => {
    const PP = (mm * R_spec * TT) / V;
    const fluxRes = orificeMassFlux({ P_Pa: PP, T_K: TT, MW_kg_kmol: MW, k, Z, P_back_Pa: Pback, Cd });
    const mdot = fluxRes.flux_kg_m2_s * A;
    const dm = -mdot;
    const dT = (Qfire - mdot * R_spec * TT) / Math.max(1e-9, mm * cv);
    return { dm, dT, mdot, P: PP, choked: fluxRes.choked };
  };

  while (t < tFinal - 1e-12 && steps < maxSteps) {
    const Pnow = P();
    if (Pnow <= Pfinal) { stoppedAtTarget = true; break; }
    const h = Math.min(dt, tFinal - t);
    // RK4 on (m, T)
    const k1 = deriv(m, T);
    const k2 = deriv(Math.max(1e-9, m + 0.5 * h * k1.dm), Math.max(20, T + 0.5 * h * k1.dT));
    const k3 = deriv(Math.max(1e-9, m + 0.5 * h * k2.dm), Math.max(20, T + 0.5 * h * k2.dT));
    const k4 = deriv(Math.max(1e-9, m + h * k3.dm), Math.max(20, T + h * k3.dT));
    const dm = (h / 6) * (k1.dm + 2 * k2.dm + 2 * k3.dm + k4.dm);
    const dT = (h / 6) * (k1.dT + 2 * k2.dT + 2 * k3.dT + k4.dT);
    const mNew = Math.max(1e-9, m + dm);
    const TNew = Math.max(20, T + dT);
    // Energy accounting: enthalpy out = integral mdot*cp*T dt; fire in = Qfire*h
    const mdotAvg = Math.max(0, -(mNew - m) / h);
    const Tavg = 0.5 * (T + TNew);
    reliefEnergy_J += mdotAvg * cp * Tavg * h;
    fireEnergy_J += Qfire * h;
    m = mNew;
    T = TNew;
    t += h;
    steps += 1;
    const Pn = P();
    times.push(t);
    pressures.push(Pn);
    temperatures.push(T);
    masses.push(m);
    massRates.push(mdotAvg);
    heatInputs.push(Qfire);
    energyCumulative.push(reliefEnergy_J);
    if (Pn <= Pfinal) { stoppedAtTarget = true; break; }
  }

  // Downsample time series if too long
  const stride = Math.max(1, Math.ceil(times.length / nSamples));
  const series = [];
  for (let i = 0; i < times.length; i += stride) {
    series.push({
      t_s: round(times[i], 3),
      P_Pa: round(pressures[i], 1),
      T_K: round(temperatures[i], 2),
      mass_kg: round(masses[i], 4),
      reliefRate_kg_s: round(massRates[i], 5),
      heatInput_W: round(heatInputs[i], 1),
    });
  }
  if (series[series.length - 1].t_s !== round(times[times.length - 1], 3)) {
    const i = times.length - 1;
    series.push({
      t_s: round(times[i], 3),
      P_Pa: round(pressures[i], 1),
      T_K: round(temperatures[i], 2),
      mass_kg: round(masses[i], 4),
      reliefRate_kg_s: round(massRates[i], 5),
      heatInput_W: round(heatInputs[i], 1),
    });
  }

  const Pf = P();
  const finalFlux = orificeMassFlux({ P_Pa: Pf, T_K: T, MW_kg_kmol: MW, k, Z, P_back_Pa: Pback, Cd });
  // Energy closure: initial internal energy + fire in - enthalpy out = final internal energy
  const U0 = m0 * cv * T0;
  const Uf = m * cv * T;
  const closureResidual_J = U0 + fireEnergy_J - reliefEnergy_J - Uf;

  return {
    model: 'adiabatic_ideal_gas_vessel_blowdown_RK4',
    inputs: { V_m3: V, P0_Pa: P0, T0_K: T0, MW_kg_kmol: MW, k, Z, orificeArea_m2: A, Cd, P_back_Pa: Pback, P_final_Pa: Pfinal, tFinal_s: tFinal, dt_s: dt, Q_fire_W: Qfire },
    initial: { mass_kg: round(m0, 4), pressure_Pa: P0, temperature_K: T0 },
    final: {
      time_s: round(t, 3),
      pressure_Pa: round(Pf, 1),
      pressure_bar: round(Pf / 1e5, 4),
      temperature_K: round(T, 2),
      mass_kg: round(m, 4),
      massFractionRemaining: round(m / m0, 5),
      reliefRate_kg_s: round(finalFlux.flux_kg_m2_s * A, 5),
      choked: finalFlux.choked,
    },
    blowdownTime_s: round(t, 3),
    reachedTargetPressure: stoppedAtTarget,
    targetPressure_Pa: Pfinal,
    massRemoved_kg: round(m0 - m, 4),
    massRemovedFraction: round(1 - m / m0, 5),
    reliefEnergy_MJ: round(reliefEnergy_J / 1e6, 4),
    fireEnergy_MJ: round(fireEnergy_J / 1e6, 4),
    energyClosureResidual_J: round(closureResidual_J, 2),
    energyClosureRelative: round(Math.abs(closureResidual_J) / Math.max(1, U0), 6),
    steps,
    times: series.map((s) => s.t_s),
    pressures_Pa: series.map((s) => s.P_Pa),
    temperatures_K: series.map((s) => s.T_K),
    masses_kg: series.map((s) => s.mass_kg),
    reliefRates_kg_s: series.map((s) => s.reliefRate_kg_s),
    series,
    assumptions: [
      'Ideal-gas vessel with constant volume and constant Cp/Cv; no phase change or vessel heat capacity.',
      'Orifice discharge uses compressible isentropic nozzle relations with choked/unchoked transition.',
      'Fire heat input is constant over the blowdown; API 521 fire-case sizing is provided separately.',
    ],
  };
}

/**
 * Steam/water blowdown helper using IAPWS-IF97 saturated properties.
 * Computes saturated vapor/liquid properties and an isenthalpic flash estimate
 * for a water-filled vessel at initial pressure.
 */
export function waterSteamBlowdownState({ P_Pa, T_K } = {}) {
  const P = Math.max(611.213, Math.min(22.064e6, num(P_Pa, 1e6)));
  const Tsat = saturationTemperature(P);
  const T = num(T_K, Tsat);
  const liq = waterSteamProperties(T, P, { preferPhase: 'liquid' });
  const vap = waterSteamProperties(T, P, { preferPhase: 'vapor' });
  return {
    pressure_Pa: P,
    saturationTemperature_K: round(Tsat, 3),
    liquid: { density_kg_m3: round(liq.rho_kg_m3, 2), enthalpy_kJ_kg: round(liq.h_kJ_kg, 2), cp_kJ_kgK: round(liq.cp_kJ_kgK, 3) },
    vapor: { density_kg_m3: round(vap.rho_kg_m3, 3), enthalpy_kJ_kg: round(vap.h_kJ_kg, 2), cp_kJ_kgK: round(vap.cp_kJ_kgK, 3) },
    latentHeat_kJ_kg: round(vap.h_kJ_kg - liq.h_kJ_kg, 2),
  };
}

export default {
  sizePressureRelief,
  sizeFireCaseRelief,
  orificeMassFlux,
  simulateVesselBlowdown,
  waterSteamBlowdownState,
  gasCoefficientC,
  sizeReliefLiquid,
  sizeReliefVapor,
  selectOrifice,
};
