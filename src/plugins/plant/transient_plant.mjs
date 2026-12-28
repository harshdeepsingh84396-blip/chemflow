// ChemFlow Studio v9 - transient plant micro-plugin
// Transient plant simulation
// Time-dependent material balances

export class TransientPlant {
  constructor(options = {}) {
    this.units = options.units || []; // array of unit operation instances
    this.time_constant = options.time_constant || 10.0; // system time constant (s)
    this.gain = options.gain || 1.0; // system gain
    this.final_time = options.final_time || 60.0; // simulation end time (s)
    this.initial_time = options.initial_time || 0.0; // start time (s)
    this.input_step_magnitude = options.input_step_magnitude || 1.0; // step size
    this.results = {};
  }

  /**
   * Simulate plant response to step input
   * Uses first-order approximation for each unit cascaded
   *
   * @param {number} step_time - Time of step application (s)
   * @returns {Promise<Object>} Transient plant results
   */
  async simulate(step_time = 10) {
    const T_final = this.final_time;
    const T_start = this.initial_time;
    const dt = 0.5; // output spacing
    const n_units = this.units.length || 3; // default: 3 cascaded units

    // Generate step response for overall plant
    // Cascaded first-order: overall response is nth-order
    // For n=1: simple first-order
    // For n>1: approximated response

    const time_points = [];
    let t = T_start;

    // Track output (e.g., outlet composition, temperature, flow)
    const output_data = [];

    while (t <= T_final) {
      // Step input applied at step_time
      const u = t >= step_time ? this.input_step_magnitude : 0;

      // Cascaded first-order approximation
      // Overall transfer function: (K/(τs+1))^n
      // Approximate time response
      let y = 0;
      if (t >= step_time) {
        // Simplified: use effective time constant
        const effective_tau = this.time_constant / n_units; // averaging
        y = this.gain * this.input_step_magnitude * (1 - Math.exp(-(t - step_time) / effective_tau));
      }

      output_data.push({
        time: t,
        output: y,
        step_active: t >= step_time
      });

      t += dt;
    }

    // Calculate key metrics
    const y_final = output_data[output_data.length - 1].output;
    const y_initial = output_data[0].output;
    const rise_time = this._calculateRiseTime(output_data);
    const settling_time = this._calculateSettlingTime(output_data);

    this.results = {
      units_count: n_units,
      time_constant_per_unit: this.time_constant,
      total_time_constant: this.time_constant / n_units,
      input_step_magnitude: this.input_step_magnitude,
      step_time: step_time,
      final_time: T_final,
      initial_output: y_initial,
      final_output: y_final,
      total_output_change: y_final - y_initial,
      rise_time_s: rise_time,
      settling_time_s: settling_time,
      convergence: 'calculated'
    };

    return this.results;
  }

  /**
   * Calculate rise time (10% to 90% of final value)
   * @param {Array} data - output_data array
   * @returns {number} rise time in seconds
   */
  _calculateRiseTime(data) {
    if (data.length < 2) return 0;

    const y_initial = data[0].output;
    const y_final = data[data.length - 1].output;

    if (y_final <= y_initial) return 0;

    const target_10 = y_initial + 0.1 * (y_final - y_initial);
    const target_90 = y_initial + 0.9 * (y_final - y_initial);

    // Find times at 10% and 90%
    let t_10 = 0, t_90 = 0;
    let found_10 = false, found_90 = false;

    for (let i = 0; i < data.length; i++) {
      if (!found_10 && data[i].output >= target_10) {
        t_10 = data[i].time;
        found_10 = true;
      }
      if (!found_90 && data[i].output >= target_90) {
        t_90 = data[i].time;
        found_90 = true;
      }
      if (found_10 && found_90) break;
    }

    return t_90 - t_10;
  }

  /**
   * Calculate settling time (within 2% of final value)
   * @param {Array} data - output_data array
   * @returns {number} settling time in seconds
   */
  _calculateSettlingTime(data) {
    if (data.length < 2) return 0;

    const y_final = data[data.length - 1].output;
    const threshold = y_final * 0.98; // 2% criterion

    // Find first time output stays within 2% of final
    for (let i = data.length - 1; i >= 0; i--) {
      if (data[i].output <= threshold) {
        return data[i].time;
      }
    }

    return data[data.length - 1].time;
  }

  /**
   * Get transient plant summary
   * @returns {Object} Summary
   */
  getSummary() {
    if (!this.results) return { note: 'Run simulate() first' };

    const { rise_time_s, settling_time_s, final_output, total_output_change } = this.results;

    return {
      process_type: 'Transient Plant Simulation',
      units_count: this.results.units_count,
      time_constant: this.time_constant,
      step_time: this.results.step_time,
      input_magnitude: this.input_step_magnitude,
      rise_time_s: rise_time_s.toFixed(2),
      settling_time_s: settling_time_s.toFixed(2),
      initial_output: this.results.initial_output.toFixed(4),
      final_output: final_output.toFixed(4),
      total_change: total_output_change.toFixed(4),
      convergence: this.results.convergence
    };
  }
}

// Convenience function for quick plant simulation
/**
 * Simulate cascaded first-order plant response
 * @param {number} n_units - Number of cascaded units
 * @param {number} time_const - Time constant per unit (s)
 * @param {number} gain - System gain
 * @param {number} T_final - Final time (s)
 * @param {number} step_time - Step application time (s)
 * @param {number} step_magnitude - Step size
 * @returns {Promise<Object>} Simulation results
 */
export async function simulatePlant(n_units = 3, time_const = 10, gain = 1, T_final = 60, step_time = 10, step_magnitude = 1) {
  const plant = new TransientPlant({
    units: [],
    time_constant: time_const,
    gain: gain,
    final_time: T_final,
    initial_time: 0,
    input_step_magnitude: step_magnitude
  });

  return await plant.simulate(step_time);
}
