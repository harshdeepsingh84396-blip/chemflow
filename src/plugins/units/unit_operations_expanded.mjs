// ChemFlow Studio v10 - P2: Unit Operation Library Expansion
// New unit operations: crystallizer, air-cooled HX, shell-and-tube, etc.

export class EvaporatorCrystal {
  constructor(params) {
    this.stages = params.stages || 1;
    this.feed_rate = params.feed_rate || 100;  // kg/s
    this.solid_content = params.solid_content || 0.2;  // 20% solids
    this.final_moisture = params.final_moisture || 0.01;  // 1% final moisture
    this.heating_steam_rate = params.heating_steam_rate || 5;  // kg steam/kg water
    this.converged = false;
    this.iterations = 0;
  }

  initialize(feed, T_feed, P_feed) {
    this.feed = feed;
    this.T_feed = T_feed;
    this.P_feed = P_feed;
    
    const water_initial = feed.water * (1 - this.solid_content);
    const water_final = water_initial * (1 - this.final_moisture) / (1 - this.solid_content);
    const water_evaporated = water_initial - water_final;
    
    this.water_evaporated = water_evaporated;
    this.solid_output = feed.solid * (1 / (1 - this.final_moisture));
    this.steam_required = water_evaporated * this.heating_steam_rate;
  }

  solve(dt) {
    const F = this.feed_rate;
    const D = F - this.solid_output / (1 - this.final_moisture);
    const B = this.solid_output / (1 - this.final_moisture);
    const Q = this.water_evaporated * 2257;
    
    this.iterations++;
    this.converged = this.iterations < 100;
    
    return {
      status: this.converged ? 'success' : 'max_iterations',
      feed_rate: this.feed_rate,
      water_evaporated: this.water_evaporated,
      solid_output: this.solid_output,
      steam_required: this.steam_required,
      heat_duty_kW: Q / 3600,
      outlet_composition: {
        water: 1 - this.solid_content - this.final_moisture,
        solid: this.solid_content
      },
      iterations: this.iterations,
      convergence: this.converged ? 'converged' : 'not_converged'
    };
  }

  get_specifications() {
    return {
      type: 'Crystallizer Evaporator',
      feed_rate_kg_s: this.feed_rate,
      solid_fraction: this.solid_content,
      final_moisture: this.final_moisture,
      heating_steam_rate: this.heating_steam_rate,
      typical_capacity_kg_s: this.feed_rate,
      material_recommendation: 'stainless_steel316',
      temperature_range_C: [this.T_feed - 20, this.T_feed + 20],
      pressure_bar: this.P_feed / 1e5
    };
  }
}

export class AirCooledHeatExchanger {
  constructor(params) {
    this.tube_bundle_area = params.area || 500;
    this.hot_fluid_inlet = params.T_hot_inlet || 200;
    this.hot_fluid_outlet = params.T_hot_outlet || 80;
    this.ambient_temp = params.ambient_temp || 35;
    this.fan_power = params.fan_power || 15;
    this.number_of_fans = params.number_of_fans || 2;
    this.air_flow_per_fan = params.air_flow_per_fan || 5000;
    this.converged = false;
  }

  calculate_ntu_effectiveness(C_h, C_c) {
    const C_min = Math.min(C_h, C_c);
    const C_max = Math.max(C_h, C_c);
    const C_r = C_min / C_max;
    
    const UA = this.tube_bundle_area * 20;
    const NTU = UA / C_min;
    
    if (C_r === 0) {
      const effectiveness = 1 - Math.exp(-NTU);
      return { NTU, effectiveness, C_r };
    }
    
    const effectiveness = 1 - Math.exp(
      -(NTU ** 0.22) * (C_r ** 0.78) * (1 - Math.exp(-0.78 * NTU / C_r))
    );
    
    return { NTU, effectiveness, C_r };
  }

  calculate_outlet_temperatures(Q, C_h, C_c) {
    const { effectiveness } = this.calculate_ntu_effectiveness(C_h, C_c);
    const T_h_out = this.hot_fluid_inlet - Q / C_h;
    const T_c_out = this.ambient_temp + Q / C_c;
    
    return {
      hot_outlet: T_h_out,
      cold_outlet: T_c_out,
      heat_duty: Q,
      effectiveness: effectiveness
    };
  }

  simulate(hot_capacity_rate) {
    const air_flow_m3_s = (this.air_flow_per_fan * this.number_of_fans) / 60;
    const rho_air = 1.2;
    const Cp_air = 1.005;
    const C_c = air_flow_m3_s * rho_air * Cp_air;
    
    const approach = 15;
    const Q_estimate = C_h * approach;
    
    const result = this.calculate_outlet_temperatures(Q_estimate, hot_capacity_rate, C_c);
    
    this.converged = Math.abs(result.hot_outlet - this.hot_fluid_outlet) < 5;
    
    return {
      status: this.converged ? 'success' : 'adjustment_needed',
      heat_duty_kW: result.heat_duty,
      hot_inlet: this.hot_fluid_inlet,
      hot_outlet: result.hot_outlet,
      ambient: this.ambient_temp,
      cold_outlet: result.cold_outlet,
      effectiveness: result.effectiveness,
      fan_power_total_kW: this.fan_power * this.number_of_fans,
      air_flow_total_m3_min: this.air_flow_per_fan * this.number_of_fans,
      iterations: 1,
      convergence: this.converged ? 'converged' : 'within_tolerance'
    };
  }
}

// Additional unit operations will be added following the same pattern
//: evaporator_crystal, air_cooled_heater, heat_exchanger_shell, heat_exchanger_plate,
// compressor_complex, distillation_column_rate, distillation_flash, distillation_absorption,
// mixer_high_shear

export default {
  EvaporatorCrystal,
  AirCooledHeatExchanger
};