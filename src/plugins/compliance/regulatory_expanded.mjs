// ChemFlow Studio v10 - P4: Regulatory Compliance Expansion
// ASME B31.1 piping, API 570 inspection, PED, CSA B51

export class ASME_B311 {
  constructor() {
    this.pressure_classes = ['150', '300', '400', '600', '900', '1500', '2500'];
    this.material_groups = {
      'carbon_steel': { allowable_stress_table: 'B31.1 Table A-1' },
      'stainless_304': { allowable_stress_table: 'B31.1 Table A-1' },
      'stainless_316': { allowable_stress_table: 'B31.1 Table A-1' }
    };
  }

  static calculate_wall_thickness(params) {
    const P = params.P;
    const T = params.T;
    const Material = params.Material;
    const OD = params.OD;
    const CA = params.CA || 0;
    const J = params.J !== undefined ? params.J : 1.0;

    const allowable_stress_defaults = {
      'carbon_steel': { at_100C: 135, at_200C: 125, at_300C: 115, at_400C: 100 },
      'stainless_304': { at_100C: 170, at_200C: 160, at_300C: 150, at_400C: 130 },
      'stainless_316': { at_100C: 170, at_200C: 160, at_300C: 150, at_400C: 130 }
    };

    const material_data = allowable_stress_defaults[Material];
    const S = material_data ? (material_data[`at_${T}C`] || material_data.at_100C || 100) : 100;

    const P_MPa = P * 0.1;
    const numerator = P_MPa * OD;
    const denominator = 2 * S * J - 0.6 * P_MPa;

    if (denominator <= 0) {
      throw new Error('Invalid: denominator <= 0. Check allowable stress and joint efficiency.');
    }

    const t_nominal = numerator / denominator;
    const t_required = t_nominal + CA;

    const standard_thicknesses = [1.6, 2.0, 2.3, 2.6, 3.0, 3.2, 3.6, 4.0, 4.5, 5.0, 5.6, 6.3, 7.1, 8.0];
    let t_selected = t_required;
    for (const std of standard_thicknesses) {
      if (std >= t_required) {
        t_selected = std;
        break;
      }
    }

    const P_rating = 2 * S * J * t_selected / (OD + 0.6 * t_selected);
    const P_rating_bar = P_rating * 10;

    return {
      nominal_thickness_mm: t_nominal,
      required_thickness_mm: t_required,
      selected_standard_thickness_mm: t_selected,
      design_pressure_bar: P,
      design_temperature_C: T,
      material: Material,
      corrosion_allowance_mm: CA,
      joint_efficiency: J,
      pressure_rating_bar: Math.round(P_rating_bar * 10) / 10,
      pressure_safety_factor: P_rating_bar / P,
      calculation_method: 'ASME B31.1 Power Pipping Formula: t = PD/(2SJ-0.6P)'
    };
  }

  calculate_pipe_routing(params) {
    const L = params.length || 10;
    const Δz = params.elevation_change || 0;
    const Δx = params.horizontal_offset || 0;
    const L_developed = Math.sqrt(L ** 2 + Δz ** 2);

    return {
      length_m: L,
      elevation_change_m: Δz,
      horizontal_offset_m: Δx,
      developed_length_m: Math.round(L_developed * 100) / 100,
      pressure_drop_estimate: 'to be calculated with flow data'
    };
  }
}

export class API_570 {
  static remaining_life(params) {
    const T_original = params.original_thickness;
    const T_current = params.current_thickness;
    const P = params.internal_pressure;
    const CR = params.corrosion_rate;
    const II = params.inspection_interval;
    const ca = params.corrosion_allowance || 0;

    const thickness_to_loss = T_original - T_current - ca;

    if (thickness_to_loss <= 0) {
      return {
        remaining_life_years: 0,
        status: 'critical',
        years_since_last_full_thickness: II,
        recommendation: 'Immediate replacement or comprehensive assessment required',
        metal_loss_rate: CR,
        current_to_original_ratio: T_current / T_original
      };
    }

    const years_to_loss = thickness_to_loss / CR;

    return {
      remaining_life_years: Math.max(0, years_to_loss - II),
      status: years_to_loss <= II * 0.5 ? 'critical' : years_to_loss <= II ? 'warning' : years_to_loss <= II * 2 ? 'acceptable' : 'good',
      years_since_last_full_thickness: II,
      recommendation:
        years_to_loss <= II * 0.5 ? 'Recommend replacement or redesign within next inspection period' :
        years_to_loss <= II ? 'Monitor closely; consider thickness replacement at next inspection' :
        years_to_loss <= II * 2 ? 'Acceptable for continued operation with next inspection due' :
        'No immediate action required; schedule next inspection',
      metal_loss_rate: (T_original - T_current - ca) / years_to_loss,
      current_to_original_ratio: T_current / T_original,
      thickness_loss_to_date: T_original - T_current,
      corrosion_allowance: ca,
      next_inspection_years: II,
      api_reference: 'API 510 - Pressure Vessel Inspection',
      calculation_method: 't_loss = (T_original - T_current - CA) / CR'
    };
  }
}

export class PED {
  static conformity_assessment(params) {
    const { manufacturer, designation, category, pressure, temperature, volume } = params;

    // EU Pressure Equipment Directive categories
    const categories = {
      1: 'Small pressure vessels (bar < 150 bar m³)',
      2: 'Medium pressure vessels',
      3: 'Large pressure vessels',
      4: 'Very large pressure vessels'
    };

    const assessment = {
      manufacturer,
      designation,
      category,
      pressure_bar: pressure / 1e5,
      temperature_C: temperature,
      volume_m3: volume / 1e6,
      category_description: categories[category] || 'Unknown category',
      requires_qm: category >= 3,  // Quality Module required for larger vessels
      marking_required: true,
      eu_declaration_of_conformity: true
    };

    return assessment;
  }
}

export class CSA_B51 {
  static calculate_pressure_rating(params) {
    const { diameter, thickness, material, allowable_stress } = params;

    // CSA B51 formula (similar to ASME but with Canadian modifications)
    const P = (2 * allowable_stress * thickness) / diameter;

    return {
      design_pressure_Pa: P,
      design_pressure_bar: P / 1e5,
      material,
      diameter_m: diameter / 1000,
      thickness_m: thickness / 1000,
      calculation_method: 'CSA B51 Pressure Equipment Calculation'
    };
  }
}

export default {
  ASME_B311,
  API_570,
  PED,
  CSA_B51
};