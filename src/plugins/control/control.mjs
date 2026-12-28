// ChemFlow Studio v10 - P4: Dynamic & Control
// PID tuning, MPC framework, stability margins

/**
 * PID Controller Tuning methods
 * Implements Ziegler-Nichols, Cohen-Coon, and IMC tuning rules
 */

export class PID_Controller {
  constructor(kp, ki, kd, setpoint = 0) {
    this.kp = kp; // Proportional gain
    this.ki = ki; // Integral gain
    this.kd = kd; // Derivative gain
    this.setpoint = setpoint;
    this.last_error = 0;
    this.integral = 0;
    this.previous_error = 0;
    this.output_min = -100;
    this.output_max = 100;
  }

  /**
   * Set output limits
   * @param {number} min - Minimum output
   * @param {number} max - Maximum output
   */
  set_output_limits(min, max) {
    this.output_min = min;
    this.output_max = max;
  }

  /**
   * Update PID controller
   * @param {number} process_variable - Current process variable
   * @param {number} dt - Time step (seconds)
   * @returns {number} - Controller output
   */
  update(process_variable, dt) {
    const error = this.setpoint - process_variable;
    
    // Proportional term
    const p_term = this.kp * error;
    
    // Integral term (with anti-windup)
    this.integral += this.ki * error * dt;
    // Anti-windup: limit integral term
    this.integral = Math.max(this.output_min, Math.min(this.output_max, this.integral));
    const i_term = this.integral;
    
    // Derivative term (with filter to reduce noise sensitivity)
    const derivative = (error - this.previous_error) / dt;
    const filtered_derivative = derivative * 0.1 / (0.1 + dt); // Simple low-pass filter
    const d_term = this.kd * filtered_derivative;
    
    // Total output
    const output = p_term + i_term + d_term;
    
    // Clamp output
    const clamped_output = Math.max(this.output_min, Math.min(this.output_max, output));
    
    // Store error history for next update
    this.previous_error = error;
    this.last_error = error;
    
    return clamped_output;
  }

  /**
   * Set setpoint
   * @param {number} setpoint - New setpoint value
   */
  set_setpoint(setpoint) {
    this.setpoint = setpoint;
    this.integral = 0; // Reset integral on setpoint change
    this.previous_error = this.setpoint - (this.last_error > 0 ? this.last_error : this.setpoint);
  }
}

/**
 * Ziegler-Nichols PID tuning rules
 * Based on ultimate gain (Ku) and ultimate period (Pu)
 * 
 * @param {number} ku - Ultimate gain (from sustained oscillations)
 * @param {number} pu - Ultimate period (seconds)
 * @param {string} controller_type - 'P', 'PI', or 'PID'
 * @returns {Object} - PID parameters {kp, ki, kd}
 */
export function ziegler_nichols_tuning(ku, pu, controller_type = 'PID') {
  let kp, ki, kd;
  
  switch (controller_type) {
    case 'P':
      kp = ku / 2;
      ki = 0;
      kd = 0;
      break;
    case 'PI':
      kp = 0.45 * ku;
      ki = (0.54 * ku) / pu;
      kd = 0;
      break;
    case 'PID':
    default:
      kp = 0.6 * ku;
      ki = (2 * kp) / pu;
      kd = (0.075 * ku * pu) / 2;
      break;
  }
  
  return {
    kp,
    ki,
    kd,
    controller_type,
    tuning_method: 'Ziegler-Nichols',
    ultimate_gain: ku,
    ultimate_period: pu
  };
}

/**
 * Cohen-Coon PID tuning rules
 * More aggressive than Ziegler-Nichols for first-order systems
 * 
 * @param {number} k - Process gain
 * @param {number} T - Process time constant (seconds)
 * @param {number} L - Process dead time (seconds)
 * @param {string} controller_type - 'P', 'PI', or 'PID'
 * @returns {Object} - PID parameters {kp, ki, kd}
 */
export function cohen_coon_tuning(k, T, L, controller_type = 'PID') {
  let kp, ki, kd;
  
  const F = L / T; // Ratio of dead time to time constant
  
  switch (controller_type) {
    case 'P':
      kp = (1 / k) * (1 / F + 0.333 * F) / (1 + 1.2 * F);
      ki = 0;
      kd = 0;
      break;
    case 'PI':
      kp = (1 / k) * (4 / (1 + 1.2 * F) + 0.27 / F) / 3; // Simplified
      ki = kp / (T * (1 + 2 * F)) * (4 / (1 + 1.2 * F) - 2 / F); // Simplified
      kd = 0;
      break;
    case 'PID':
    default:
      kp = (1 / k) * (32 / (13 * (1 + 1.76 * F) + 3 * F / (1 + F))) / 3; // Simplified Cohen-Coon
      ki = kp / (T * (1 + 2 * F)) * (1.33 / (1 + 1.2 * F) - 0.27 / F); // Simplified
      kd = kp * T / 2 * (0.67 / (1 + 1.2 * F) - 0.33 / (1 + F)); // Simplified
      break;
  }
  
  return {
    kp: Number(kp.toFixed(6)),
    ki: Number(ki.toFixed(6)),
    kd: Number(kd.toFixed(6)),
    controller_type,
    tuning_method: 'Cohen-Coon',
    process_gain: k,
    time_constant: T,
    dead_time: L,
    f_ratio: F
  };
}

/**
 * IMC (Internal Model Control) PID tuning
 * Provides robust tuning with explicit robustness trade-off
 * 
 * @param {number} k - Process gain
 * @param {number} T - Process time constant (seconds)
 * @param {number} L - Process dead time (seconds)
 * @param {number} lambda - Closed-loop time constant (tuning parameter, L < lambda < T)
 * @param {string} controller_type - 'P', 'PI', or 'PID'
 * @returns {Object} - PID parameters {kp, ki, kd}
 */
export function imc_tuning(k, T, L, lambda = null, controller_type = 'PID') {
  // Set lambda if not provided (typically 2-3*L for good robustness)
  const lambda_val = lambda !== undefined ? lambda : 3 * L;
  
  let kp, ki, kd;
  
  if (controller_type === 'P') {
    kp = (2 * lambda_val + L) / (k * T);
    ki = 0;
    kd = 0;
  } else if (controller_type === 'PI') {
    kp = (2 * lambda_val + L) / (k * T);
    ki = kp / lambda_val;
  } else { // PID
    kp = (2 * lambda_val + L) / (k * T);
    ki = kp / lambda_val;
    kd = kp * L / 2;
  }
  
  return {
    kp: Number(kp.toFixed(6)),
    ki: Number(ki.toFixed(6)),
    kd: Number(kd.toFixed(6)),
    controller_type,
    tuning_method: 'IMC',
    process_gain: k,
    time_constant: T,
    dead_time: L,
    closed_loop_time_constant: lambda_val
  };
}

/**
 * Model Predictive Control (MPC) Prototype
 * Simple discrete-time MPC for process control
 */

export class MPC_Controller {
  constructor(prediction_horizon, control_horizon, process_model, cost_function = null) {
    this.N = prediction_horizon; // Number of prediction steps
    self.M = control_horizon; // Number of control moves
    this.process_model = process_model; // Function: (u, x, dt) -> x_next
    this.cost_function = cost_function || this.default_cost_function;
    this.last_control_move = 0;
    this.constraints = {
      u_min: -100,
      u_max: 100,
      du_min: -50,
      du_max: 50
    };
  }

  /**
   * Default cost function: minimize squared error + control effort
   * @param {number} setpoint - Target setpoint
   * @param {Array} predicted - Predicted process variables
   * @param {Array} controls - Candidate control moves
   * @returns {number} - Cost value
   */
  default_cost_function(setpoint, predicted, controls) {
    let cost = 0;
    
    // Setpoint tracking error
    for (let i = 0; i < predicted.length; i++) {
      cost += Math.pow(setpoint - predicted[i], 2);
    }
    
    // Control effort (penalize large changes)
    for (let i = 0; i < controls.length; i++) {
      cost += 0.1 * Math.pow(controls[i], 2);
    }
    
    // Control move rate penalty (penalize large changes from previous)
    if (controls.length > 1) {
      for (let i = 1; i < controls.length; i++) {
        cost += 0.01 * Math.pow(controls[i] - controls[i-1], 2);
      }
    }
    
    return cost;
  }

  /**
   * Compute optimal control moves
   * @param {number} current_pv - Current process variable
   * @param {number} setpoint - Target setpoint
   * @param {number} dt - Time step (seconds)
   * @returns {Array} - Optimal control moves [u0, u1, ...]
   */
  compute_control(current_pv, setpoint, dt) {
    // Simple open-loop optimization (would use QP solver in production)
    const controls = new Array(this.M);
    const delta_u = (this.constraints.u_max - this.constraints.u_min) / this.M;
    
    // Generate candidate control moves
    for (let i = 0; i < this.M; i++) {
      controls[i] = this.constraints.u_min + i * delta_u;
    }
    
    // Simulate process model for each candidate and evaluate cost
    let best_cost = Infinity;
    let best_controls = controls.slice();
    
    // Grid search for best control moves (simplified - would use proper optimizer)
    const search_points = 10;
    
    for (let sweep = 0; sweep < search_points; sweep++) {
      const trial_controls = new Array(this.M);
      
      // Perturb the control moves
      for (let i = 0; i < this.M; i++) {
        const perturbation = (Math.random() - 0.5) * 20; // Random perturbation ±10
        trial_controls[i] = Math.max(this.constraints.u_min, Math.min(this.constraints.u_max, controls[i] + perturbation));
      }
      
      // Simulate process response
      let predicted_pv = current_pv;
      const predicted = [predicted_pv];
      
      for (let i = 0; i < this.N; i++) {
        // Apply first control move and simulate
        const u = trial_controls[0] || 0;
        predicted_pv = this.process_model(u, predicted_pv, dt);
        predicted.push(predicted_pv);
      }
      
      // Evaluate cost
      const cost = this.cost_function(setpoint, predicted, trial_controls);
      
      if (cost < best_cost) {
        best_cost = cost;
        best_controls = trial_controls.slice();
      }
    }
    
    // Return only the first control move (first step)
    const first_move = Math.max(this.constraints.u_min, Math.min(this.constraints.u_max, best_controls[0]));
    this.last_control_move = first_move;
    
    return {
      first_control_move: first_move,
      all_moves: best_controls,
      predicted_trajectory: predicted,
      cost: best_cost,
      success: true
    };
  }

  /**
   * Set constraints for control moves
   * @param {Object} constraints - Control constraints
   * @param {number} [u_min=-100] - Minimum control move
   * @param {number} [u_max=100] - Maximum control move
   * @param {number} [du_min=-50] - Minimum change in control move
   * @param {number} [du_max=50] - Maximum change in control move
   */
  set_constraints({ u_min, u_max, du_min, du_max } = {}) {
    this.constraints.u_min = u_min !== undefined ? u_min : this.constraints.u_min;
    this.constraints.u_max = u_max !== undefined ? u_max : this.constraints.u_max;
    this.constraints.du_min = du_min !== undefined ? du_min : this.constraints.du_min;
    this.constraints.du_max = du_max !== undefined ? du_max : this.constraints.du_max;
  }
}

/**
 * Stability analysis and margin calculation
 * Calculates gain margin, phase margin, and stability indices
 */

export class StabilityAnalyzer {
  /**
   * Calculate gain and phase margin from frequency response data
   * @param {Array<Object>} freq_data - Array of {frequency, gain, phase} objects
   * @returns {Object} - Stability margins
   */
  calculate_margins(freq_data) {
    // Find gain crossover frequency (where gain = 0 dB = 1)
    let gain_crossover_idx = -1;
    let phase_crossover_idx = -1;
    
    for (let i = 0; i < freq_data.length; i++) {
      const entry = freq_data[i];
      
      // Gain crossover: |G(jω)| = 1 (0 dB)
      if (entry.gain >= 0.95 && entry.gain <= 1.05 && gain_crossover_idx < 0) {
        gain_crossover_idx = i;
      }
      
      // Phase crossover: ∠G(jω) = -180°
      if (Math.abs(entry.phase + Math.PI) < 0.1 && phase_crossover_idx < 0) { // -180° ± ~5.7°
        phase_crossover_idx = i;
      }
    }
    
    let gain_margin_db = 0;
    let phase_margin_deg = 0;
    let gain_crossover_freq = 0;
    let phase_crossover_freq = 0;
    let stable = true;
    
    // Calculate phase margin
    if (gain_crossover_idx >= 0) {
      gain_crossover_freq = freq_data[gain_crossover_idx].frequency;
      const phase_at_gc = freq_data[gain_crossover_idx].phase;
      phase_margin_deg = (180 + phase_at_gc * (180 / Math.PI)) % 360;
      if (phase_margin_deg > 180) phase_margin_deg -= 360;
    }
    
    // Calculate gain margin
    if (phase_crossover_idx >= 0) {
      phase_crossover_freq = freq_data[phase_crossover_idx].frequency;
      const gain_at_pc = freq_data[phase_crossover_idx].gain;
      gain_margin_db = 1 / gain_at_pc; // Inverse of gain at phase crossover
      if (gain_at_pc >= 1) {
        gain_margin_db = 1; // Negative or zero gain margin
        stable = false;
      }
    }
    
    // Determine stability
    // System is stable if both margins are positive
    const positive_phase_margin = phase_margin_deg > 0;
    const positive_gain_margin = gain_margin_db > 1; // > 1 means > 0 dB
    
    stable = positive_phase_margin && positive_gain_margin;
    
    return {
      gain_margin_db: Number(gain_margin_db.toFixed(2)),
      gain_margin_ratio: Number((1 / Math.max(gain_at_pc || 1, 1e-10)).toFixed(3)),
      phase_margin_deg: Number(phase_margin_deg.toFixed(2)),
      phase_margin_rad: Number((phase_margin_deg * Math.PI / 180).toFixed(6)),
      gain_crossover_freq: Number(gain_crossover_freq.toFixed(3)),
      phase_crossover_freq: Number(phase_crossover_freq.toFixed(3)),
      stable: stable,
      stability_rating: stable ? 'stable' : 'potentially unstable'
    };
  }

  /**
   * Calculate stability margins from transfer function coefficients
   * For a discrete-time transfer function H(z) = b[0] + b[1]z^-1 + ... / a[0] + a[1]z^-1 + ...
   * @param {Array<number>} numerator - Transfer function numerator coefficients
   * @param {Array<number>} denominator - Transfer function denominator coefficients
   * @returns {Object} - Stability margins and indices
   */
  calculate_from_tf(numerator, denominator) {
    // Convert discrete-time TF to continuous-time using bilinear transform
    // s = 2/dt * (z-1)/(z+1)
    // Then analyze using Nyquist or Bode
    
    // For now, use Jury's stability test for discrete systems
    const n = denominator.length - 1; // Degree of denominator
    
    if (n === 1) {
      // First-order system: a[0] + a[1]z^-1
      // Stable if |a[1]/a[0]| < 1
      const a0 = denominator[0];
      const a1 = denominator[1];
      const stable = Math.abs(a1 / a0) < 1;
      
      return {
        stable,
        system_order: 1,
        pole: -a0 / a1,
        discrete_stable: stable,
        margin_analysis: 'First-order system analysis'
      };
    }
    
    if (n === 2) {
      // Second-order system: Use Jury stability criterion
      const a0 = denominator[0];
      const a1 = denominator[1];
      const a2 = denominator[2];
      
      // Jury stability array
      const F00 = a2;
      const F01 = a1 - a0 * a2 / a0; // Simplified
      
      // Check Jury conditions (simplified)
      const stable = Math.abs(a0 / a2) < 1 && Math.abs(a1 / a2) < 1 + a0 / a2;
      
      // Calculate damping ratio and natural frequency (from characteristic equation)
      // a2*z^2 + a1*z + a1 = 0 -> roots determine stability
      
      const discriminant = a1 * a1 - 4 * a2 * a0;
      let pole1, pole2;
      
      if (discriminant >= 0) {
        pole1 = (-a1 + Math.sqrt(discriminant)) / (2 * a2);
        pole2 = (-a1 - Math.sqrt(discriminant)) / (2 * a2);
      } else {
        // Complex conjugate poles
        const real_part = -a1 / (2 * a2);
        const imag_part = Math.sqrt(Math.abs(discriminant)) / (2 * a2);
        pole1 = { real: real_part, imag: imag_part };
        pole2 = { real: real_part, imag: -imag_part };
      }
      
      const all_poles_inner_stable = 
        (typeof pole1 === 'number' ? Math.abs(pole1) < 1 : Math.abs(pole1.real) < 1 && Math.abs(pole1.imag) < 1) &&
        (typeof pole2 === 'number' ? Math.abs(pole2) < 1 : Math.abs(pole2.real) < 1 && Math.abs(pole2.imag) < 1);
      
      return {
        stable: all_poles_inner_stable,
        system_order: 2,
        pole1: typeof pole1 === 'number' ? pole1 : `${pole1.real} + j${pole1.imag}`,
        pole2: typeof pole2 === 'number' ? pole2 : `${pole2.real} + j${pole2.imag}`,
        discrete_stable: all_poles_inner_stable,
        margin_analysis: 'Jury stability test (second-order)'
      };
    }
    
    // Higher order - reduced order approximation
    return {
      stable: false,
      system_order: n,
      margin_analysis: 'Higher order - reduced analysis',
      note: 'Full stability analysis requires Nyquist or root-locus methods'
    };
  }
}

/**
 * Convenience function for PID tuning
 * @param {Object} options - Tuning options
 * @param {string} [options.method='Ziegler-Nichols'] - Tuning method
 * @param {number} [options.ku] - Ultimate gain
 * @param {number} [options.pu] - Ultimate period
 * @param {number} [options.k] - Process gain
 * @param {number} [options.T] - Time constant
 * @param {number} [options.L] - Dead time
 * @param {number} [options.lambda] - IMC lambda
 * @returns {Object} - PID parameters
 */
export function tune_pid(options = {}) {
  const method = options.method || 'Ziegler-Nichols';
  
  if (method === 'Ziegler-Nichols' && options.ku && options.pu) {
    return ziegler_nichols_tuning(options.ku, options.pu, options.controller_type || 'PID');
  } else if (method === 'Cohen-Coon' && options.k && options.T && options.L) {
    return cohen_coon_tuning(options.k, options.T, options.L, options.controller_type || 'PID');
  } else if (method === 'IMC' && options.k && options.T && options.L) {
    return imc_tuning(options.k, options.T, options.L, options.lambda, options.controller_type || 'PID');
  }
  
  throw new Error(`Cannot apply ${method} tuning: missing required parameters`);
}

export default {
  PID_Controller,
  ziegler_nichols_tuning,
  cohen_coon_tuning,
  imc_tuning,
  MPC_Controller,
  StabilityAnalyzer,
  tune_pid
};