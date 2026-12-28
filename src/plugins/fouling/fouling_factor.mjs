// ChemFlow Studio v10 - P5: Fouling Factor micro-plugin
// Fouling/de-rating calculations for heat exchangers and process equipment

export class FoulingFactor {
  /**
   * Calculate fouling resistance based on service history
   * Uses American Institute of Chemical Engineers (AIChE) guidelines
   * 
   * @param {Object} params - Fouling parameters
   * @param {string} params.service_type - Service description (e.g., 'sea_water', 'boiling_brine', 'combustion_gases')
   * @param {number} params.operating_time - Operating time since last cleaning (months)
   * @param {number} params.base_resistance - Initial fouling resistance (m2·K/kW, default 0)
   * @param {number} params.temperature - Operating temperature (°C)
   * @param {number} [params.flow_rate] - Fluid flow rate (m3/s, optional)
   * @returns {Object} - Fouling factor results
   */
  static calculate_fouling_resistance(params) {
    const service_type = params.service_type || 'general';
    const operating_time = params.operating_time || 0; // months
    const base_resistance = params.base_resistance || 0; // m2·K/kW
    const temperature = params.temperature || 100; // °C
    const flow_rate = params.flow_rate || null;

    // AIChE/EU guideline fouling factors by service type (initial values in m2·K/kW)
    const initial_fouling_factors = {
      'sea_water': 0.0002,
      'boiling_brine': 0.0005,
      'combustion_gases': 0.0008,
      'refrigeration_water': 0.0003,
      'oil': 0.0003,
      'steam': 0.0001,
      'general': 0.0002
    };

    const initial_Rf = initial_fouling_factors[service_type] || initial_fouling_factors.general;

    // Time-dependent fouling growth (simplified exponential approach to steady state)
    // Rf(t) = Rf_ss * (1 - exp(-t/τ))
    // Where τ is time constant (typically 3-6 months for many services)
    // And Rf_ss is steady-state fouling resistance
    
    const time_constant = 4; // months (typical)
    const steady_state_factor = 1.0; // Most services reach ~63% of steady state in τ months
    
    // Fouling resistance at time t
    const Rf_time_dependent = initial_Rf * steady_state_factor * (1 - Math.exp(-operating_time / time_constant));
    
    // Additional temperature acceleration factor (Arrhenius-type)
    // Rate doubles for every 10°C increase (rule of thumb)
    const temp_factor = Math.pow(2, (temperature - 20) / 10);
    
    // Final fouling resistance
    const Rf_final = Rf_time_dependent * temp_factor;

    // Fouling factor as heat transfer coefficient reduction
    // Original U_clean, fouled U_fouled = 1/(1/U_clean + Rf)
    // Performance ratio = U_fouled / U_clean = 1/(1 + U_clean * Rf)
    
    // Typical overall heat transfer coefficients (kW/m2·K)
    const typical_U_values = {
      'sea_water': 1.5,
      'oil': 0.5,
      'combustion_gases': 2.0,
      'steam': 3.0,
      'general': 1.0
    };
    
    const U_typical = typical_U_values[service_type] || typical_U_values.general;
    const performance_ratio = 1 / (1 + U_typical * Rf_final);

    // Cleaning recommendation time
    const steady_state_time = time_constant * 3; // ~90% of steady state
    let cleaning_recommendation;
    
    if (operating_time > steady_state_time) {
      cleaning_recommendation = 'Consider chemical cleaning or mechanical brushing';
    } else if (operating_time > time_constant * 2) {
      cleaning_recommendation = 'Monitor fouling; cleaning may be beneficial';
    } else {
      cleaning_recommendation = 'Fouling within normal range; continue monitoring';
    }

    // Cleaning schedule prediction
    const months_to_steady = steady_state_time;
    const performance_at_steady = 1 / (1 + U_typical * Rf_final * 1); // At steady state

    return {
      service_type,
      operating_time_months: operating_time,
      initial_fouling_resistance_m2K_kW: initial_Rf,
      fouling_resistance_time_dependent_m2K_kW: Rf_time_dependent,
      temperature_acceleration_factor: temp_factor,
      final_fouling_resistance_m2K_kW: Rf_final,
      typical_U_clean_kW_m2K: U_typical,
      performance_ratio_fouled_to_clean: performance_ratio,
      performance_loss_percent: (1 - performance_ratio) * 100,
      cleaning_recommendation,
      months_to_steady_state: Math.round(steady_state_time),
      next_cleaning_suggestion_months: Math.round(operating_time + time_constant), // Clean when approaching steady state
      fouling_mechanism_notes: this._fouling_mechanism_notes(service_type, temperature)
    };
  }

  /**
   * Get fouling mechanism notes for a given service type
   * @param {string} service_type - Service description
   * @param {number} temperature - Operating temperature (°C)
   * @returns {string} - Mechanism description
   * @private */
  static _fouling_mechanism_notes(service_type, temperature) {
    const notes = {
      'sea_water': 'Crystallization, biological growth, scaling. Temperature accelerates biological growth.',
      'boiling_brine': 'Salt crystallization, precipitation. Higher T increases scaling rate.',
      'combustion_gases': 'Carbon deposition, sulfur compounds. Higher T increases coking rate.',
      'refrigeration_water': 'Microbial growth, scaling. Lower T reduces biological but increases scaling.',
      'oil': 'Asphaltene precipitation, wax deposition. Higher T may reduce wax but increase asphaltenes.',
      'steam': 'Silica scaling, corrosion products. Temperature has complex effect.',
      'general': 'Mixed fouling mechanisms. Temperature accelerates most mechanisms.'
    };

    return notes[service_type] || notes.general;
  }

  /**
   * Calculate heat exchanger performance degradation due to fouling
   * @param {Object} params - HX performance parameters
   @param {number} params.U_clean - Clean overall heat transfer coefficient (kW/m2·K)
   * @param {number} params.A - Heat transfer area (m2)
   * @param {number} params.LMTD - Log mean temperature difference (K)
   * @param {Object} [fouling] - Fouling factors from calculate_fouling_resistance
   * @param {number} [fouling.Rf_final] - Final fouling resistance (m2·K/kW)
   * @returns {Object} - Performance degradation analysis
   */
  static performance_degradation(params, fouling) {
    const U_clean = params.U_clean || 1.0; // kW/m2·K
    const A = params.A || 100; // m2
    const LMTD = params.LMTD || 20; // K
    
    const Rf = fouling?.Rf_final || 0.0002; // Default fouling resistance

    // Clean heat duty
    const Q_clean = U_clean * A * LMTD;

    // Fouled overall heat transfer coefficient
    // 1/U_fouled = 1/U_clean + Rf
    const U_fouled = 1 / (1 / U_clean + Rf);

    // Fouled heat duty
    const Q_fouled = U_fouled * A * LMTD;

    // Performance degradation
    const degradation = (Q_clean - Q_fouled) / Q_clean * 100; // percent
    const capacity_loss = Q_clean - Q_fouled; // kW

    // Equivalent area loss (same U, what area would give Q_fouled)
    const A_equivalent = Q_fouled / (U_clean * LMTD);
    const area_loss_percent = (A - A_equivalent) / A * 100;

    // Required cleaning to restore performance
    const U_target = U_clean * 0.95; // Target 95% of clean performance
    const Rf_target = 1 / U_target - 1 / U_clean; // Max allowable fouling resistance
    const time_to_target = Rf_target > 0 ? 
      -4 * Math.log(1 - Rf_target / (0.0002 * Math.pow(2, (params.temperature || 100 - 20) / 10))) : 
      999;

    return {
      heat_duty_clean_kW: Q_clean,
      heat_duty_fouled_kW: Q_fouled,
      degradation_percent: degradation,
      capacity_loss_kW: capacity_loss,
      U_clean_kW_m2K: U_clean,
      U_fouled_kW_m2K: U_fouled,
      fouling_resistance_m2K_kW: Rf,
      area_loss_percent: area_loss_percent,
      equivalent_area_m2: Math.round(A_equivalent * 100) / 100,
      time_to_95_percent_performance_months: Math.round(Math.max(0, time_to_target)),
      recommendation: degradation > 10 ? 'Immediate cleaning recommended' : 
                      degradation > 5 ? 'Monitor and plan cleaning within 3 months' : 
                      'Fouling within acceptable limits; continue normal operation'
    };
  }
}

export default {
  FoulingFactor
};