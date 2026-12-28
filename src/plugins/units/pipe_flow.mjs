// ChemFlow Studio - Pipe Flow Design
// Darcy–Colebrook equation, Reynolds number, pump/compressor power calculations
// Single-phase liquid and gas flow in circular pipes

import { psatPa, componentData, gasCpJ, PengRobinsonEOS, normalizeComposition, R_GAS } from '../../thermo.mjs';

// ------------------------------------------------------------
// Flow properties: Reynolds number, friction factor
// ------------------------------------------------------------

/**
 * Dynamic viscosity of a pure component [Pa·s] (liquid) at given T.
 * Uses simple Sutherland-like approximation or lookup.
 * For production: use NIST correlations or Lee–Gonzales.
 * @param {string} component - component name
 * @param {number} T - Temperature [K]
 * @returns {number} dynamic viscosity [Pa·s]
 */
function liquidViscosity(component, T) {
  const data = componentData(component);
  // Simplified: use typical liquid viscosity ranges
  // In production: correlate with T, P, component properties
  const typical = {
    water: 0.001,      // 1 cP at 300K
    methanol: 0.00055, // 0.55 cP
    ethanol: 0.0011,   // 1.1 cP
    acetone: 0.00032,  // 0.32 cP
    benzene: 0.00065,  // 0.65 cP
    toluene: 0.00059,  // 0.59 cP
  };
  if (typical[component]) return typical[component];
  // Default: assume water-like
  return 0.001;
}

/**
 * Reynolds number for pipe flow.
 * Re = ρ * v * D / μ
 * @param {number} rho - density [kg/m³]
 * @param {number} v - velocity [m/s]
 * @param {number} D - pipe inner diameter [m]
 * @param {number} mu - dynamic viscosity [Pa·s]
 * @returns {number} Reynolds number (dimensionless)
 */
function reynoldsNumber(rho, v, D, mu) {
  return rho * v * D / mu;
}

/**
 * Darcy friction factor using Colebrook equation (implicit).
 * 1/sqrt(f) = -2*log10( ε/(3.7*D) + 6.9/Re )
 * Solved via fixed-point iteration.
 * @param {number} Re - Reynolds number
 * @param {number} D - pipe diameter [m]
 * @param {number} roughness - pipe absolute roughness [m] (typically 0.000001-0.001 m)
 * @returns {number} Darcy friction factor f (dimensionless)
 */
function darcyFrictionFactor(Re, D, roughness = 1e-6) {
  // Colebrook equation (1939)
  // Initial guess using Swamee-Apten approximation
  let f;
  if (Re < 2000) {
    // Laminar: f = 64/Re
    f = 64 / Re;
  } else {
    // Turbulent: iterate Colebrook
    // Swamee-Apten initial guess (valid for 1e-6 < ε/D < 1e-2, 1e3 < Re < 1e8)
    const K = roughness / (3.7 * D);
    const B = 6.9 / Re;
    // Solve 1/sqrt(f) = -2*log10(K + B/sqrt(f)) iteratively
    f = 0.01; // initial guess
    for (let i = 0; i < 50; i++) {
      const f_new = 1 / Math.pow(2 * Math.log10(K + B / Math.sqrt(f)), 2);
      if (Math.abs(f_new - f) < 1e-12) break;
      f = f_new;
    }
  }
  return f;
}

// ------------------------------------------------------------
// Pressure drop calculation
// ------------------------------------------------------------

/**
 * Pressure drop for single-phase pipe flow using Darcy-Weisbach.
 * ΔP = f * (L/D) * (ρ * v² / 2)
 * @param {number} f - Darcy friction factor
 * @param {number} L - pipe length [m]
 * @param {number} D - pipe inner diameter [m]
 * @param {number} rho - density [kg/m³]
 * @param {number} v - average velocity [m/s]
 * @returns {number} pressure drop [Pa]
 */
function pressureDrop(f, L, D, rho, v) {
  return f * (L / D) * (rho * v * v) / 2;
}

/**
 * Mass flow rate given velocity and diameter.
 * m_dot = ρ * v * π * D² / 4
 * @param {number} rho - density [kg/m³]
 * @param {number} v - velocity [m/s]
 * @param {number} D - pipe inner diameter [m]
 * @returns {number} mass flow rate [kg/s]
 */
function massFlowRate(rho, v, D) {
  const area = Math.PI * D * D / 4;
  return rho * v * area;
}

/**
 * Volumetric flow rate.
 * Q = v * π * D² / 4
 * @param {number} v - velocity [m/s]
 * @param {number} D - pipe inner diameter [m]
 * @returns {number} volumetric flow rate [m³/s]
 */
function volumetricFlowRate(v, D) {
  const area = Math.PI * D * D / 4;
  return v * area;
}

// ------------------------------------------------------------
// Pump Power Calculation
// ------------------------------------------------------------

/**
 * Pump hydraulic power.
 * P_hydraulic = ΔP * Q  (pressure drop * volumetric flow)
 * @param {number} deltaP - pressure drop [Pa]
 * @param {number} Q - volumetric flow rate [m³/s]
 * @returns {number} hydraulic power [W]
 */
function pumpHydraulicPower(deltaP, Q) {
  return deltaP * Q;  // W = Pa * m³/s
}

/**
 * Pump shaft power given efficiency.
 * P_shaft = P_hydraulic / (motor_efficiency * pump_efficiency)
 * @param {number} deltaP - pressure drop [Pa]
 * @param {number} Q - volumetric flow rate [m³/s]
 * @param {number} pump_efficiency - pump efficiency (0-1, default 0.7)
 * @param {number} motor_efficiency - motor/efficiency (0-1, default 0.9)
 * @returns {number} shaft power [W]
 */
function pumpShaftPower(deltaP, Q, pump_efficiency = 0.7, motor_efficiency = 0.9) {
  return pumpHydraulicPower(deltaP, Q) / (pump_efficiency * motor_efficiency);
}

// ------------------------------------------------------------
// Compressor Power for Ideal Gas
// ------------------------------------------------------------

/**
 * Isentropic compressor power for ideal gas.
 * W_isentropic = n/(n-1) * P1*V1 * [(P2/P1)^((n-1)/n) - 1]
 * For isothermal: W_isothermal = P1*V1 * ln(P2/P1)
 * Assumes steady, steady-flow, no heat loss (isentropic)
 *
 * @param {number} P1 - inlet pressure [Pa]
 * @param {number} P2 - outlet pressure [Pa]
 * @param {number} V1 - inlet volumetric flow [m³/s]
 * @param {number} n - polytropic index (1.4 for adiabatic gas, 1 for isothermal)
 * @returns {number} compressor power [W]
 */
function compressorPowerIsentropic(P1, P2, V1, n = 1.4) {
  if (P2 <= P1) return 0;
  return (n / (n - 1)) * P1 * V1 * Math.pow(P2 / P1, (n - 1) / n) - P1 * V1;
}

/**
 * Actual compressor power given isentropic efficiency.
 * W_actual = W_isentropic / η_isentropic
 * @param {number} P1 - inlet pressure [Pa]
 * @param {number} P2 - outlet pressure [Pa]
 * @param {number} V1 - inlet volumetric flow [m³/s]
 * @param {number} eta_isen - isentropic efficiency (0-1, default 0.75)
 * @param {number} n - polytropic index (default 1.4)
 * @returns {number} actual compressor power [W]
 */
function compressorPowerActual(P1, P2, V1, eta_isen = 0.75, n = 1.4) {
  const w_isen = compressorPowerIsentropic(P1, P2, V1, n);
  return w_isen / eta_isen;
}

// ------------------------------------------------------------
// Two-phase (gas-liquid) flow note
// ------------------------------------------------------------

// For two-phase (gas-liquid) flow, additional correlations are needed:
// - Lockhart-Martinelli, separated flow, homogeneous flow model
// - Pressure drop multipliers φ_L, φ_G
// - Void fraction calculations
// These are noted for future extension but out of scope for v1.

// ============================================================
// Export all functions
// ============================================================

export {
  liquidViscosity,
  reynoldsNumber,
  darcyFrictionFactor,
  pressureDrop,
  massFlowRate,
  volumetricFlowRate,
  pumpHydraulicPower,
  pumpShaftPower,
  compressorPowerIsentropic,
  compressorPowerActual
};