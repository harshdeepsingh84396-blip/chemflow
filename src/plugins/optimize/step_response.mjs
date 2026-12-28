// ChemFlow Studio v9 - step response micro-plugin
// Step response tool for dynamic simulation
// User-specified variable vs. time plotting

export class StepResponse {
  /**
   * Generate step response data for a first-order system
   * τ * dy/dt + y = K * u(t)
   * Where τ = time constant, K = gain, u = step input
   *
   * @param {number} tau - Time constant (seconds)
   * @param {number} K - Gain (output ratio)
   * @param {number} step_time - Time of step application (seconds)
   * @param {number} final_value - Final steady-state value (default: K * step_magnitude)
   * @param {number} time_final - Simulation end time (seconds)
   * @param {number} dt - Time step (seconds)
   * @returns {Array<Object>} Time-series data [{time, output}]
   */
  static generateFirstOrder(tau, K, step_time = 0, final_value = K, time_final = 30, dt = 0.1) {
    const points = [];
    let t = 0;

    while (t <= time_final) {
      // First-order step response: y(t) = K * (1 - e^(-t/τ)) for t >= step_time
      const effective_time = Math.max(0, t - step_time);
      const y = final_value * (1 - Math.exp(-effective_time / tau));

      points.push({ time: t, output: y });

      t += dt;
    }

    return points;
  }

  /**
   * Generate step response for integrating system
   * 1/(τs) * Y(s) = K/s * U(s)  =>  y(t) = K * u * t / τ  (ramp)
   *
   * @param {number} tau - Time constant (seconds)
   * @param {number} K - Gain
   * @param {number} step_time - Time of step application
   * @param {number} time_final - Simulation end time
   * @param {number} dt - Time step
   * @returns {Array<Object>} Time-series data
   */
  static generateIntegrating(tau, K, step_time = 0, time_final = 30, dt = 0.1) {
    const points = [];
    let t = 0;

    while (t <= time_final) {
      // Integrating system step response
      const effective_time = Math.max(0, t - step_time);
      const y = K * effective_time / tau;

      points.push({ time: t, output: y });

      t += dt;
    }

    return points;
  }

  /**
   * Generate step response for second-order system
   * ζ * ω_n² / (s² + 2ζω_ns + ω_n²) 
   * ω_n = natural frequency, ζ = damping ratio
   *
   * @param {number} wn - Natural frequency (rad/s)
   * @param {number} zeta - Damping ratio (0 < ζ < 1 underdamped)
   * @param {number} step_time - Time of step application
   * @param {number} time_final - Simulation end time
   * @param {number} dt - Time step
   * @returns {Array<Object>} Time-series data with overshoot info
   */
  static generateSecondOrder(wn, zeta, step_time = 0, time_final = 20, dt = 0.05) {
    const points = [];
    let t = 0;

    // Peak time, settling time calculations
    const peak_time = Math.PI / (wn * Math.sqrt(1 - zeta ** 2));
    const settling_time = 4 / (zeta * wn); // 2% criterion

    while (t <= time_final) {
      const effective_time = Math.max(0, t - step_time);

      // Underdamped second-order step response
      if (zeta < 1 && zeta > 0) {
        const omega_d = wn * Math.sqrt(1 - zeta ** 2);
        const y = 1 - Math.exp(-zeta * wn * effective_time) /
          Math.cos(omega_d * effective_time +
            Math.acos(zeta)); // simplified overshoot formula

        points.push({ time: t, output: y });
      } else {
        // Overdamped or critically damped (simplified)
        const y = 1 - Math.exp(-wn * effective_time);
        points.push({ time: t, output: y });
      }

      t += dt;
    }

    // Calculate peak info
    const max_output = Math.max(...points.map(p => p.output));
    const overshoot = max_output > 1 ? ((max_output - 1) / 1) * 100 : 0;

    return {
      data: points,
      peak_time: peak_time,
      settling_time: settling_time,
      overshoot_pct: overshoot.toFixed(1),
      damping_ratio: zeta,
      natural_frequency: wn
    };
  }
}
