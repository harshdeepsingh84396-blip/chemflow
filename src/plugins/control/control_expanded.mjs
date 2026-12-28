// ChemFlow Studio v10 - P5: Dynamic & Control
// Adaptive PID, cascade control, ratio control, Smith predictor

export class AdaptivePID {
  constructor(kp, ki, kd, setpoint, options = {}) {
    this.kp = kp;
    this.ki = ki;
    this.kd = kd;
    this.setpoint = setpoint;
    this.last_error = 0;
    this.integral = 0;
    this.previous_error = 0;
    this.last_derivative = 0;
    this.error_history = [];
    this.error_history_length = 50;
    this.adaptation_rate = 0.01;
    this.output_min = options.output_min !== undefined ? options.output_min : -100;
    this.output_max = options.output_max !== undefined ? options.output_max : 100;
    this.adaptation_enabled = options.adaptation_enabled !== false;
    this.Kp_target = options.Kp_target || this.kp;
    this.Ki_target = options.Ki_target || this.ki;
    this.Kd_target = options.Kd_target || this.kd;
    this.adaptation_rate = options.adaptation_rate || 0.01;
    this.error_history_length = options.error_history_length || 50;
    this.error_history = [];
  }

  update(pv, dt) {
    const error = this.setpoint - pv;
    const p_term = this.kp * error;
    this.integral += this.ki * error * dt;
    this.integral = Math.max(this.output_min, Math.min(this.output_max, this.integral));
    const i_term = this.ki * this.integral;
    const derivative = (error - this.previous_error) / dt;
    const filtered_derivative = (derivative + 4 * this.last_derivative) / 5;
    const d_term = this.kd * filtered_derivative;
    const output = p_term + i_term + d_term;
    const clamped_output = Math.max(this.output_min, Math.min(this.output_max, output));
    this.error_history.push(error);
    if (this.error_history.length > this.error_history_length) this.error_history.shift();
    this.last_derivative = filtered_derivative;
    this.previous_error = error;
    return clamped_output;
  }

  adapt_gains(target_error = 0) {
    if (this.error_history.length < 10) return;
    const recent_errors = this.error_history.slice(-10);
    const error_std = Math.sqrt(
      recent_errors.reduce((sum, e) => sum + (e - this.setpoint) ** 2, 0) / 10
    );
    const error_change = recent_errors[recent_errors.length - 1] - recent_errors[0];
    if (Math.abs(error_change) > error_std * 0.5) {
      if (error_change > 0) {
        this.kp = this.kp * (1 + this.adaptation_rate);
        this.ki = this.ki * (1 + this.adaptation_rate * 0.5);
        this.kd = this.kd * (1 + this.adaptation_rate * 0.8);
      } else {
        this.kp = this.kp * (1 - this.adaptation_rate * 0.5);
        this.ki = this.ki * (1 - this.adaptation_rate * 0.3);
        this.kd = this.kd * (1 - this.adaptation_rate * 0.2);
      }
      this.kp = Math.max(0.1, Math.min(100, this.kp));
      this.ki = Math.max(0.01, Math.min(50, this.ki));
      this.kd = Math.max(0.01, Math.min(20, this.kd));
    }
  }

  set_setpoint(new_setpoint) {
    this.setpoint = new_setpoint;
    this.integral = 0;
    this.previous_error = this.setpoint - (this.last_error > 0 ? this.last_error : this.setpoint);
  }

  get_tuning() {
    return {
      Kp: Number(this.kp.toFixed(4)),
      Ki: Number(this.ki.toFixed(4)),
      Kd: Number(this.kd.toFixed(4)),
      setpoint: this.setpoint,
      adaptation_enabled: this.adaptation_enabled,
      error_history_length: this.error_history_length
    };
  }
}

export class CascadeControl {
  constructor(primary_controller, secondary_controller) {
    this.primary = primary_controller;
    this.secondary = secondary_controller;
    this.connected = false;
  }

  connect() {
    this.connected = true;
  }

  control_cycle(pv_primary, setpoint_primary, pv_secondary) {
    if (!this.connected) this.connect();
    const primary_output = this.primary.update(pv_primary, this.primary.setpoint);
    this.secondary.set_setpoint(primary_output);
    const secondary_output = this.secondary.update(pv_secondary, this.secondary.setpoint);
    return {
      primary_output,
      secondary_output,
      secondary_setpoint: primary_output,
      primary_setpoint: this.primary.setpoint,
      connected: this.connected
    };
  }

  set_setpoints(primary_setpoint, secondary_setpoint_override) {
    this.primary.set_setpoint(primary_setpoint);
    if (secondary_setpoint_override !== undefined) {
      this.secondary.set_setpoint(secondary_setpoint_override);
    }
  }

  get_status() {
    return {
      connected: this.connected,
      primary_gains: this.primary.get_tuning(),
      secondary_gains: this.secondary.get_tuning(),
      primary_setpoint: this.primary.setpoint,
      secondary_setpoint: this.secondary.setpoint
    };
  }
}

export class RatioControl {
  constructor(primary_controller, secondary_controller, setpoint_ratio = 1.0) {
    this.primary = primary_controller;
    this.secondary = secondary_controller;
    this.setpoint_ratio = setpoint_ratio;
    this.connected = false;
  }

  connect() {
    this.connected = true;
  }

  control_cycle(pv_primary, pv_secondary) {
    if (!this.connected) this.connect();
    // Ratio control: secondary flow = ratio * primary flow
    // or secondary PV = ratio * primary PV
    const ratio_output = this.primary.update(pv_primary, this.primary.setpoint) * this.setpoint_ratio;
    this.secondary.set_setpoint(ratio_output);
    const secondary_output = this.secondary.update(pv_secondary, this.secondary.setpoint);
    return {
      ratio_output,
      secondary_output,
      secondary_setpoint: ratio_output,
      primary_setpoint: this.primary.setpoint,
      connected: this.connected
    };
  }

  set_setpoints(primary_setpoint, secondary_setpoint_override) {
    this.primary.set_setpoint(primary_setpoint);
    if (secondary_setpoint_override !== undefined) {
      this.secondary.set_setpoint(secondary_setpoint_override);
    }
  }

  get_status() {
    return {
      connected: this.connected,
      primary_gains: this.primary.get_tuning(),
      secondary_gains: this.secondary.get_tuning(),
      setpoint_ratio: this.setpoint_ratio,
      primary_setpoint: this.primary.setpoint,
      secondary_setpoint: this.secondary.setpoint
    };
  }
}

export class SmithPredictor {
  constructor(process_model, dead_time, prediction_horizon = 10) {
    this.process_model = process_model;
    this.dead_time = dead_time;
    this.prediction_horizon = prediction_horizon;
    this.current_pv = 0;
    this.model_state = 0;
  }

  update(pv_measurement, control_output, dt) {
    // Store measurement for dead time buffer
    this.current_pv = pv_measurement;

    // Predict process output without dead time delay
    // Simple prediction: advance model state
    const predicted_pv = this.process_model(control_output, this.model_state, dt);

    // Compensate for dead time by using last measurement
    const compensated_pv = this.current_pv;  // In practice, would use delay line

    return {
      predicted_pv,
      compensated_pv,
      control_output: control_output
    };
  }

  set_dead_time(new_dead_time) {
    this.dead_time = new_dead_time;
  }

  get_model_state() {
    return { current_pv: this.current_pv, model_state: this.model_state };
  }
}

export default {
  AdaptivePID,
  CascadeControl,
  RatioControl,
  SmithPredictor
};