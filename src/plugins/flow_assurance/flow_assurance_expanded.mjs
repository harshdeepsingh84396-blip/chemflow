// ChemFlow Studio v10 - P6: Multi-Phase & Flow Assurance
// Tray efficiency models, column hydraulics, hydrate prediction, asphaltene precipitation

export class TrayEfficiency {
  constructor() {
    this.efficiency_models = {
      'scheibel': this.scheibel_efficiency,
      'grantham': this.grantham_efficiency,
      'leidste': this.leidste_efficiency,
      'wilkins': this.wilkins_efficiency,
      'cheremisinoff': this.cheremisinoff_efficiency
    };
  }

  scheibel_efficiency(params) {
    const C = 0.5;
    const L = params.tray_length || 2.0;
    const V = params.vapor_velocity || 2.0;
    const G = params.weir_height || 0.15;
    const efficiency = 1 - Math.exp(-C * L * Math.sqrt(V) / Math.sqrt(G));
    return Math.max(0.55, Math.min(0.95, efficiency));
  }

  grantham_efficiency(params) {
    const V = params.vapor_velocity || 2.0;
    const G = params.weir_height || 0.15;
    const flow_ratio = params.flow_ratio || 1.0;
    const efficiency = 0.85 - 0.05 * Math.log10(V) + 0.1 * flow_ratio;
    return Math.max(0.6, Math.min(0.98, efficiency));
  }

  leidste_efficiency(params) {
    const V = params.vapor_velocity || 2.0;
    const G = params.weir_height || 0.15;
    const V_flood = params.flood_velocity || 3.0;
    if (V >= V_flood) return 0.55;
    const efficiency = 0.85 * (1 - V / V_flood);
    return Math.max(0.55, Math.min(0.98, efficiency));
  }

  wilkins_efficiency(params) {
    const V = params.vapor_velocity || 2.0;
    const G = params.weir_height || 0.15;
    const V_ref = 2.0;
    const G_ref = 0.15;
    const efficiency = 0.8 + 0.15 * Math.pow(V / V_ref, 0.5) * Math.pow(G / G_ref, 0.3);
    return Math.max(0.8, Math.min(0.98, efficiency));
  }

  cheremisinoff_efficiency(params) {
    const V = params.vapor_velocity || 2.0;
    const G = params.weir_height || 0.15;
    const entrainment = params.entrainment !== undefined ? params.entrainment : 0.1;
    const efficiency = 0.85 - 0.1 * entrainment * (V / 2.0);
    return Math.max(0.55, Math.min(0.98, efficiency));
  }

  get_efficiency(tray_type, params) {
    tray_type = tray_type.toLowerCase();
    switch (tray_type) {
      case 'sieve': return this.leidste_efficiency(params);
      case 'valve':
        if (params.entrainment !== undefined) return this.cheremisinoff_efficiency(params);
        return this.wilkins_efficiency(params);
      case 'bubble_cap': return this.scheibel_efficiency(params);
      default: return this.grantham_efficiency(params);
    }
  }
}

export class ColumnHydraulics {
  static calculate_pressure_drop(params) {
    const L = params.length || 100;
    const D = params.diameter || 0.1;
    const Q = params.flow_rate || 1.0;
    const mu = params.viscosity || 1e-3;
    const rho = params.density || 1000;
    const epsilon = params.roughness || 4.5e-5;

    const A = Math.PI * D * D / 4;
    const v = Q / A;
    const Re = rho * v * D / mu;
    const epsilon_over_D = epsilon / D;

    let f;
    if (epsilon_over_D > 0 && epsilon_over_D < 1e-2 && Re > 0 && Re < 1e8) {
      f = 0.25 / Math.pow(Math.log10(epsilon_over_D / 3.7 + 5.74 / Math.pow(Re, 0.9)), 2);
    } else {
      f = 0.3164 / Math.pow(Re, 0.25);
      for (let i = 0; i < 5; i++) {
        const new_f = 1 / Math.pow(-2 * Math.log10(epsilon_over_D / 3.7 + 2.51 / (Re * Math.sqrt(f))), 2);
        f = (f + new_f) / 2;
      }
    }

    const delta_P = f * (L / D) * (0.5 * rho * v * v);
    const pressure_loss_percent = (delta_P / 1e5) * 100;
    const wall_tau = 0.5 * f * rho * v * v;
    const speed_of_sound = Math.sqrt(1.4 * 287 * (273.15 + 20));
    const mach_number = Math.abs(v) / speed_of_sound;

    function _flow_regime(Re, epsilon_D) {
      if (Re < 2300) return 'laminar';
      else if (Re < 4000) return 'transition';
      else {
        if (epsilon_D > 0.01) return 'fully_turbulent';
        else if (epsilon_D > 0.001) return 'transitionally_turbulent';
        else return 'smooth_turbulent';
      }
    }

    return {
      pressure_drop_Pa: delta_P,
      pressure_drop_bar: delta_P / 1e5,
      pressure_loss_percent,
      wall_shear_stress_Pa: wall_tau,
      velocity_m_s: v,
      reynolds_number: Re,
      friction_factor: f,
      mach_number,
      flow_regime: _flow_regime(Re, epsilon_over_D)
    };
  }
}

export class FlowAssuranceHydrate {
  static hydrate_risk(params) {
    const T = params.temperature;
    const P = params.pressure;
    const gas_comp = params.gas_composition || [1.0];
    const methane_number = gas_comp[0] || 1.0;

    const a = 15.0;
    const b = 0.05;
    const c = -0.0001;
    const T_hydrate = a + b * P + c * P * P;

    const risk_of_formation = T < T_hydrate ? 'high' : 'low';
    const temp_margin = T_hydrate - T;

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
}

export class FlowAssuranceAsphaltene {
  static precipitation_prediction(params) {
    const { T, P, oil_composition, pressure_history } = params;
    // Simplified asphaltene prediction using MnOAsis model concept
    // In practice, would use correlated empirical models

    const T_ref = 25; // reference temperature in C
    const P_ref = 101.325; // reference pressure in kPa

    // Basic check: asphaltene precipitation typically increases with decreasing T and increasing P
    const temp_sensitivity = T < T_ref ? 'high' : 'moderate';
    const pressure_sensitivity = P > 100 ? 'high' : 'moderate';

    const risk_level = temp_sensitivity === 'high' && pressure_sensitivity === 'high' ? 'critical' : 'low';

    let recommendation;
    if (risk_level === 'critical') {
      recommendation = 'Asphaltene inhibition recommended; consider chemical treatment or operational envelope adjustments';
    } else if (risk_level === 'low') {
      recommendation = 'Monitor; no immediate action required';
    } else {
      recommendation = 'Monitor performance; consider preventive measures';
    }

    return {
      temperature_C: T,
      pressure_kPa: P,
      risk_level,
      temp_sensitivity,
      pressure_sensitivity,
      recommendation,
      note: 'Simplified prediction; laboratory validation recommended for design decisions'
    };
  }
}

export default {
  TrayEfficiency,
  ColumnHydraulics,
  FlowAssuranceHydrate,
  FlowAssuranceAsphaltene
};