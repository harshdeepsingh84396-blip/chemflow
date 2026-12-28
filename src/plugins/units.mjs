// ChemFlow Studio v8 — Units Plugin
// Extends v7 UnitOperation base + core units + new: ControlValve, Pump (with NPSH).
// Zero runtime dependencies; all calculations are deterministic.

import { UnitOperation } from './base.mjs'; // will be defined by the framework

// ---------------------------------------------------------------------------
// Control Valve
// ---------------------------------------------------------------------------

/** Flow coefficient Cv (US gallons/min at ΔP=1 psi). */
export class ControlValve {
  constructor(name, options = {}) {
    this.name = name;
    this.type = 'control_valve';
    this.Cv = options.Cv || 1; // flow coefficient
    this.style = options.style || 'linear'; // 'linear' or 'equal_percentage'
    this.dP = 0; // computed ΔP
    this.dP_set = 0; // user‑set ΔP if known
  }

  /** Solve given upstream conditions and downstream demand flow. */
  solve(upstream, demandFlow) {
    const { P_up, T_up, m_dot, comp } = upstream || {};
    const ΔP = this.dP_set || this._estimateΔP(m_dot);
    this.dP = ΔP;

    // Cv = Q / sqrt(ΔP) where Q = m_dot * specific_gravity / SG_water
    // For liquids near water: Q ≈ m_dot (kg/s) * 60 / 8.34 (to gal/min)
    const Q = (m_dot || 1) * 60 / 8.34; // gal/min approx
    const ΔP_calc = Math.pow(Q / Math.max(this.Cv, 1e-6), 2); // psi

    const P_down = Math.max(P_up - ΔP_calc, 0.1); // prevent vacuum
    const out = {
      T: T_up || 300,
      P: P_down,
      m_dot: demandFlow || m_dot || 0,
      composition: comp || { water: 1 },
      phase: 'liquid',
    };

    this.dP = ΔP_calc;
    return {
      status: 'success',
      dP: this.dP,
      P_downstream: P_down,
      flow: out.m_dot,
      outlet: out,
    };
  }

  _estimateΔP(m_dot) {
    // Very rough empirical: ΔP ~ (m_dot / Cv)^2 psi
    return Math.pow((m_dot || 1) / Math.max(this.Cv, 1e-6), 2);
  }
}

// ---------------------------------------------------------------------------
// Pump (with NPSH)
// ---------------------------------------------------------------------------

export class Pump {
  constructor(name, options = {}) {
    this.name = name;
    this.type = 'pump';
    this.motorEff = options.motorEff || 0.85;
    this.mechEff = options.mechEff || 0.95;
    this.solidsHandling = options.solidsHandling || false;
    this.NPSHr = options.NPSHr || 2; // required NPSH in meters of liquid column
    this.speed = options.speed || 1450; // RPM
    this.diameter = options.diameter || 0.1; // m
  }

  /** Solve given suction conditions and discharge demand. */
  solve(suction, dischargeFlow) {
    const { P_suc, T_suc, m_dot, comp, N_s, H_s } = suction || {};
    const ρ = 1000; // density approx water kg/m³
    const g = 9.81; // m/s²

    // Ideal hydraulic power: ρ·g·Q·H
    const Q = (m_dot || 1) / ρ; // m³/s
    const H_d = (dischargeFlow || 0) / (ρ * g) || 10; // meter head estimate

    // Shaft power = ρ·g·Q·H / (η_motor·η_mech)
    const shaftPower = ρ * g * Q * H_d / (this.motorEff * this.mechEff); // Watts

    // NPSHa = (P_suc/ρg) + (V²/2g) + z - h_v (simplified)
    const V = Q / (Math.PI * Math.pow(this.diameter / 2, 2)); // m/s if diameter given
    const NPSHa = (P_suc / (ρ * g)) + (Math.pow(V, 2) / (2 * g)) + (N_s || 0); // m

    const dP = ρ * g * H_d; // Pa
    const P_dis = P_suc + dP;

    const out = {
      T: T_suc || 300,
      P: P_dis,
      m_dot: dischargeFlow || m_dot || 0,
      composition: comp || { water: 1 },
      phase: 'liquid',
      shaftPower: Math.round(shaftPower * 100) / 100, // kW
      NPSHa: Math.round(NPSHa * 100) / 100, // m
    };

    return {
      status: 'success',
      shaftPower: out.shaftPower,
      NPSHa: out.NPSHa,
      flow: out.m_dot,
      outlet: out,
    };
  }
}

// ---------------------------------------------------------------------------
// Base UnitOperation (minimal; v7 already has this)
// ---------------------------------------------------------------------------

export class UnitOperation {
  constructor(name, options = {}) {
    this.name = name || `U${Math.random().toString(36).substr(2, 8)}`;
    this.type = options.type || 'unit_operation';
    this.results = {};
    this.solved = false;
  }
  solve() { return { status: 'not_implemented' }; }
  setOutlet(out) { this.outlet = out; }
}

// ---------------------------------------------------------------------------
// Export all for the plugin system
// ---------------------------------------------------------------------------

export { ControlValve, Pump, UnitOperation };

// ---------------------------------------------------------------------------
// v7 compatibility shim exports (keep existing code working)
// ---------------------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.units.ControlValve` instead */
export const ControlValve_v7 = ControlValve;

/** @deprecated Use `chemflow.plugins.units.Pump` instead */
export const Pump_v7 = Pump;

/** @deprecated Use `chemflow.plugins.units.UnitOperation` instead */
export const UnitOperation_v7 = UnitOperation;
