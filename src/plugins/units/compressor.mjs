// ChemFlow Studio v9 - compressor multi-stage micro-plugin
// Multi-stage compression with intercooling

export class MultiStageCompressor {
  constructor(options = {}) {
    this.stages = options.stages || 3; // number of compression stages
    this.inlet_pressure = options.inlet_pressure || 1.0; // bar
    this.inlet_temperature = options.inlet_temperature || 300; // K
    this.target_discharge = options.target_discharge || 10.0; // bar
    this. polytropic_efficiency = options.polytropic_efficiency || 0.85; // per stage
    this.intercooler_effectiveness = options.intercooler_effectiveness || 0.9; // 0-1
    this.results = {};
  }

  /**
   * Calculate multi-stage compression with intercooling
   * @returns {Promise<Object>} Compression results
   */
  async simulate() {
    const n_stages = this.stages;
    const P1 = this.inlet_pressure; // bar, suction to first stage
    const T1 = this.inlet_temperature; // K, inlet temperature
    const P_target = this.target_discharge; // bar, total discharge
    const n = this.polytropic_efficiency;
    const mu = this.intercooler_effectiveness;

    // Total pressure ratio
    const overall_pr = P_target / P1;

    // Equal pressure ratio per stage (for optimal staging)
    const stage_pr = Math.pow(overall_pr, 1 / n_stages);

    // Calculate discharge temperatures and work per stage
    const stage_results = [];
    let T_current = T1;
    let P_current = P1;
    let total_work = 0;

    for (let stage = 1; stage <= n_stages; stage++) {
      // Polytropic compression: T2/T1 = (P2/P1)^((n-1)/n)
      const exponent = (n - 1) / n;
      const T_discharge = T_current * Math.pow(stage_pr, exponent);

      // Isentropic work per unit mass: w_s = Cp * T1 * ((P2/P1)^((γ-1)/γ) - 1)
      // Polytropic work: w = Cp * T1 * (n/(n-1)) * ((P2/P1)^((n-1)/n) - 1)
      // For air: Cp ≈ 1.005 kJ/kg·K, γ ≈ 1.4

      // Approximate polytropic work (kJ per kg)
      const Cp = 1.005; // kJ/kg·K for air
      const w_stage = Cp * T_current * (n / (n - 1)) * (Math.pow(stage_pr, exponent) - 1);

      // Intercooling: cool back to inlet temperature (or to intermediate target)
      // Intercooler effectiveness: how much of the temperature rise is removed
      const temp_rise = T_discharge - T_current;
      const T_after_intercooler = T_current + mu * temp_rise; // if mu=1, full cooling; if mu=0, no cooling

      // Efficiency adjustment: actual work = polytropic work / efficiency factor
      // The polytropic efficiency already accounts for this, but we'll track it

      stage_results.push({
        stage,
        inlet_pressure_bar: P_current,
        inlet_temperature_K: T_current,
        discharge_pressure_bar: P_current * stage_pr,
        discharge_temperature_K: T_discharge,
        polytropic_work_kj_per_kg: w_stage,
        intercooler_outlet_temperature_K: T_after_intercooler,
        pressure_ratio_stage: stage_pr
      });

      total_work += w_stage;

      // Update for next stage
      T_current = T_after_intercooler;
      P_current = P_current * stage_pr;
    }

    this.results = {
      stages: n_stages,
      inlet_pressure_bar: this.inlet_pressure,
      inlet_temperature_K: this.inlet_temperature,
      target_discharge_bar: this.target_discharge,
      overall_pressure_ratio: overall_pr,
      stage_pressure_ratios: stage_results.map(s => s.pressure_ratio_stage),
      stage_results: stage_results,
      total_polytropic_work_kj_per_kg: total_work,
      polytropic_efficiency: this.polytropic_efficiency,
      intercooler_effectiveness: this.intercooler_effectiveness,
      convergence: 'calculated'
    };

    return this.results;
  }

  /**
   * Get compression summary
   * @returns {Object} Summary of compression operation
   */
  getSummary() {
    if (!this.results) return { note: 'Run simulate() first' };

    const { stage_results, total_polytropic_work } = this.results;

    return {
      process_type: 'Multi-Stage Compression with Intercooling',
      stages: this.stages,
      inlet_pressure_bar: this.inlet_pressure,
      inlet_temperature_K: this.inlet_temperature,
      target_discharge_bar: this.target_discharge,
      total_work_kj_per_kg: total_polytropic_work.toFixed(2),
      polytropic_efficiency: this.polytropic_efficiency,
      intercooler_effectiveness: this.intercooler_effectiveness,
      stage_details: stage_results.map(s => ({
        stage: s.stage,
        pressure_ratio: s.pressure_ratio_stage,
        temp_rise: (s.discharge_temperature_K - s.inlet_temperature_K).toFixed(1)
      })),
      overall_note: `Total work: ${total_polytropic_work.toFixed(2)} kJ/kg across ${this.stages} stages`
    };
  }
}

/**
 * Isentropic single-stage compression calculations.
 * @param {Object} p
 * @param {number} p.P1_barA - suction pressure (bar absolute)
 * @param {number} p.P2_barA - discharge pressure (bar absolute)
 * @param {number} p.T1_K - suction temperature (K)
 * @param {number} [p.k=1.4] - Cp/Cv
 * @param {number} [p.eta_is=0.75] - isentropic efficiency (0-1]
 * @param {number} p.massFlow_kg_s - mass flow (kg/s)
 * @returns {Object} heads, discharge temperatures, power
 */
export function isentropicCompression({ P1_barA, P2_barA, T1_K, k = 1.4, eta_is = 0.75, massFlow_kg_s }) {
  if (!(P1_barA > 0) || !(P2_barA > 0)) throw new Error('pressures must be > 0');
  if (P2_barA <= P1_barA) throw new Error('P2 must exceed P1 (compression)');
  if (!(eta_is > 0 && eta_is <= 1)) throw new Error('eta_is must be in (0, 1]');
  if (!(T1_K > 0)) throw new Error('T1_K must be > 0');

  const ratio = P2_barA / P1_barA;
  const R_air = 287.05; // J/(kg·K)

  const T2s = T1_K * Math.pow(ratio, (k - 1) / k);
  const T2_actual = T1_K + (T2s - T1_K) / eta_is;

  // Isentropic head: Hs = (k/(k-1)) * R * T1 * (ratio^((k-1)/k) - 1)  [J/kg]
  const H_s = (k / (k - 1)) * R_air * T1_K * (Math.pow(ratio, (k - 1) / k) - 1);
  const H_actual = H_s / eta_is;

  const power_is = massFlow_kg_s * H_s;       // W
  const power_actual = power_is / eta_is;     // W
  const v1 = (R_air * T1_K) / (P1_barA * 1e5);

  return {
    pressureRatio: Math.round(ratio * 1000) / 1000,
    T2_isentropic_K: Math.round(T2s * 10) / 10,
    T2_actual_K: Math.round(T2_actual * 10) / 10,
    T2_actual_C: Math.round((T2_actual - 273.15) * 10) / 10,
    head_isentropic_m: Math.round((H_s / 9.81) * 10) / 10,
    head_isentropic_J_kg: Math.round(H_s * 10) / 10,
    head_actual_J_kg: Math.round(H_actual * 10) / 10,
    power_isentropic_kW: Math.round((power_is / 1000) * 100) / 100,
    power_actual_kW: Math.round((power_actual / 1000) * 100) / 100,
    suction_specific_volume_m3_kg: Math.round(v1 * 1000) / 1000
  };
}

/**
 * Optimal multistage compression with intercooling to suction temperature.
 * Equal pressure ratio per stage (minimum work): ratio = (P2/P1)^(1/N).
 * N chosen so per-stage ratio <= max_ratio_per_stage.
 */
export function multistageCompression({ P1_barA, P2_barA, T1_K, k = 1.4, eta_is = 0.75, massFlow_kg_s, max_ratio_per_stage = 4 }) {
  const totalRatio = P2_barA / P1_barA;
  if (totalRatio <= 1) throw new Error('P2 must exceed P1');
  let n_stages = Math.max(1, Math.ceil(Math.log(totalRatio) / Math.log(max_ratio_per_stage)));
  const ratio_per_stage = Math.pow(totalRatio, 1 / n_stages);

  const stage_power_kW = [];
  let P_in = P1_barA;
  for (let i = 0; i < n_stages; i++) {
    const stage = isentropicCompression({
      P1_barA: P_in,
      P2_barA: P_in * ratio_per_stage,
      T1_K, k, eta_is, massFlow_kg_s
    });
    stage_power_kW.push(stage.power_actual_kW);
    P_in *= ratio_per_stage; // intercooled back to T1
  }
  const total = stage_power_kW.reduce((a, b) => a + b, 0);

  return {
    n_stages,
    ratio_per_stage: Math.round(ratio_per_stage * 1000) / 1000,
    stage_power_kW: stage_power_kW.map(p => Math.round(p * 100) / 100),
    total_power_kW: Math.round(total * 100) / 100,
    note: 'Equal-ratio staging with intercooling to suction temperature (minimum work)'
  };
}
