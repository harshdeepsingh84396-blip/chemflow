// ChemFlow Studio v10 - P5: Flow Assurance micro-plugin
// Hydraulic flow assurance for pipeline and transport systems

export class FlowAssuranceModel {
  /**
   * Calculate pressure drop in horizontal pipeline
   * Darcy-Weisbach equation with appropriate friction factor
   * 
   * @param {Object} params - Pipeline parameters
   * @param {number} params.length - Pipeline length (m)
   * @param {number} params.diameter - Inner diameter (m)
   * @param {number} params.flow_rate - Volumetric flow rate (m3/s)
   * @param {number} params.viscosity - Fluid viscosity (Pa·s)
   * @param {number} params.density - Fluid density (kg/m3)
   * @param {number} [params.roughness] - Pipe inner roughness (m, default 0.000045 for steel)
   * @returns {Object} - Pressure drop results
   */
  static calculate_pressure_drop(params) {
    const L = params.length || 100;
    const D = params.diameter || 0.1;
    const Q = params.flow_rate || 1.0;
    const mu = params.viscosity || 1e-3;
    const rho = params.density || 1000;
    const epsilon = params.roughness || 4.5e-5; // Steel pipe default

    // Cross-sectional area
    const A = Math.PI * D * D / 4;

    // Velocity
    const v = Q / A;

    // Reynolds number
    const Re = rho * v * D / mu;

    // Friction factor using Colebrook equation (implicit, solve iteratively)
    // 1/sqrt(f) = -2*log10(epsilon/D/3.7 + 5.74/Re^0.9)
    
    let f; // Friction factor
    
    // Swamee-Jain explicit approximation (valid for 10^-6 < epsilon/D < 10^-2 and Re < 10^8)
    const epsilon_over_D = epsilon / D;
    
    if (epsilon_over_D > 0 && epsilon_over_D < 1e-2 && Re > 0 && Re < 1e8) {
      // Swamee-Jain
      f = 0.25 / Math.pow(Math.log10(epsilon_over_D / 3.7 + 5.74 / Math.pow(Re, 0.9)), 2);
    } else {
      // Iterative Colebrook
      f = 0.3164 / Math.pow(Re, 0.25); // Blasius for smooth pipes, Re < 1e5
      
      // One iteration of Colebrook
      for (let i = 0; i < 5; i++) {
        const new_f = 1 / Math.pow(-2 * Math.log10(epsilon_over_D / 3.7 + 2.51 / (Re * Math.sqrt(f))), 2);
        f = (f + new_f) / 2; // Average
      }
    }

    // Darcy-Weisbach pressure drop
    const delta_P = f * (L / D) * (0.5 * rho * v * v);

    // Pressure loss as percentage of typical operating pressure
    const pressure_loss_percent = (delta_P / 101325) * 100; // Assuming ~1 bar reference

    // Wall shear stress
    const wall_tau = 0.5 * f * rho * v * v;

    // Mach number (for compressible flow check)
    const speed_of_sound = Math.sqrt(1.4 * 287 * (273.15 + 20)); // Approximate air at 20°C
    const velocity_magnitude = Math.abs(v);
    const mach_number = velocity_magnitude / speed_of_sound;

    return {
      pressure_drop_Pa: delta_P,
      pressure_drop_bar: delta_P / 1e5,
      pressure_loss_percent,
      wall_shear_stress_Pa: wall_tau,
      velocity_m_s: v,
      reynolds_number: Re,
      friction_factor: f,
      mach_number,
      flow_regime: this._flow_regime(Re, epsilon_over_D),
      wall_thickness_estimate_m: Math.abs(delta_P) / (2 * rho * v * v) * D / 1000 // Rough estimate
    };
  }

  /**
   * Determine flow regime
   * @param {number} Re - Reynolds number
   * @param {number} epsilon_D - Roughness ratio
   * @returns {string} - Flow regime description
   * @private */
  static _flow_regime(Re, epsilon_D) {
    if (Re < 2300) {
      return 'laminar';
    } else if (Re < 4000) {
      return 'transition';
    } else {
      // Turbulent
      if (epsilon_D > 0.01) {
        return 'fully_turbulent';
      } else if (epsilon_D > 0.001) {
        return 'transitionally_turbulent';
      } else {
        return 'smooth_turbulent';
      }
    }
  }

  /**
   * Calculate hydrate formation risk
   * Based on temperature, pressure, and gas composition
   * 
   * @param {Object} params - Hydrate conditions
   * @param {number} params.temperature - Temperature (°C)
   * @param {number} params.pressure - Pressure (bar)
   * @param {Array} params.gas_composition - Mole fractions of gases (e.g., [0.9, 0.1] for 90% methane)
   * @returns {Object} - Hydrate risk assessment
   */
  static hydrate_risk(params) {
    const T = params.temperature;
    const P = params.pressure;
    const gas_comp = params.gas_composition || [1.0]; // Default single component

    // Simplified hydrate prediction
    // Methane hydrate typically forms below ~50°C at relevant pressures
    // More rigorous would use Sloan or Holder empirical methods
    
    const methane_number = gas_comp[0] || 1.0;
    
    // Empirical hydrate formation curve for methane
    // T_hydrate = a + b*P + c*P^2 (simplified)
    const a = 15.0;
    const b = 0.05;
    const c = -0.0001;
    
    const T_hydrate = a + b * P + c * P * P; // Temperature in °C at given pressure in bar
    
    const risk_of_formation = T < T_hydrate ? 'high' : 'low';
    
    // Inhibition temperature margin
    const temp_margin = T_hydrate - T; // Positive means safe
    
    // Recommended inhibition (simplified)
    let recommendation;
    if (risk_of_formation === 'high' && temp_margin < 5) {
      recommendation = 'Methanol injection or thermal insulation recommended';
    } else if (risk_of_formation === 'high') {
      recommendation = 'Monitor; consider inhibitor treatment';
    } else {
      recommendation = 'No hydrate risk detected at current conditions';
    }

    return {
      temperature_C: T,
      pressure_bar: P / 1e5,
      hydrate_formation_temperature_C: T_hydrate,
      risk_level: risk_of_formation,
      temperature_margin_C: temp_margin,
      recommendation,
      gas_composition: gas_comp,
      methane_percentage: methane_number * 100
    };
  }

  /**
   * Calculate water dew point in gas stream
   * @param {Object} params - Gas/water conditions
   * @param {number} params.gas_temperature - Gas temperature (°C)
   * @param {number} params.gas_pressure - Gas pressure (Pa)
   * @param {number} params.water_content - Water content (kg water / m3 gas)
   * @param {number} params.co2_percentage - CO2 percentage (affects dew point)
   * @returns {Object} - Dew point assessment
   */
  static water_dew_point(params) {
    const T_gas = params.gas_temperature;
    const P_gas = params.gas_pressure;
    const W = params.water_content || 0.01;
    const CO2 = params.co2_percentage || 0;

    // Simplified Wagner equation for water vapor pressure
    // The Peng-Robinson or modified Aspen approach would be more accurate
    
    // Reference: Buck (1996) for water vapor pressure approximation
    // ln(P_sat) = A - B/(T+C) form
    
    // At reference: P_sat at 0°C = 611 Pa, at 100°C = 101325 Pa
    
    // Simplified calculation
    const T_K = T_gas + 273.15;
    const P_sat_ref = 611.2; // Pa at 0°C
    
    // Antoine-like approximation for water
    const A = 23.1964;
    const B = 3868.69;
    const C = -46.139;
    
    const log10_P_sat = A - B / (T_K + C);
    const P_sat = Math.pow(10, log10_P_sat);
    
    // Partial pressure of water vapor
    const P_water_vapor = (W * P_gas / (273.15 * 0.0224)) / 55.51; // Simplified mole fraction approach
    
    // Dew point: when P_water_vapor = P_sat(T_dew)
    // Solve for T_dew approximately
    const T_dew_approx = (B / (A - Math.log10(P_water_vapor))) - C - 273.15;
    
    const dew_point_exceeded = T_gas <= T_dew_approx;
    
    return {
      gas_temperature_C: T_gas,
      gas_pressure_bar: P_gas / 1e5,
      water_content_kg_m3: W,
      co2_percentage: CO2,
      dew_point_C: Math.max(T_dew_approx, -50), // Clamp to reasonable range
      dew_point_exceeded: dew_point_exceeded,
      free_water_present: dew_point_exceeded,
      recommendation: dew_point_exceeded 
        ? 'Water separation recommended; check coalescer performance'
        : 'No free water condensation at current conditions'
    };
  }
}

export default {
  FlowAssuranceModel
};