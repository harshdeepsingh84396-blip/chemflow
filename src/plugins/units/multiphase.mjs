// ChemFlow Studio v9 - multiphase micro-plugin
// Two-phase flow pressure drop and flow regime map

export class TwoPhaseFlow {
  /**
   * Calculate two-phase pressure drop using Lockhart-Martinelli correlation
   * @param {number} G - Total mass flux (kg/m²s)
   * @param {number} L - Liquid mass flow rate (kg/s)
   * @param {number} V - Vapor mass flow rate (kg/s)
   * @param {number} D - Tube diameter (m)
   * @param {number} G_tot - Total mass flux (default: G)
   * @returns {Object} Pressure drop results
   */
  static pressureDropLockhartMartinelli(G, L, V, D, G_tot = G) {
    // Properties
    const mu_l = 0.001; // liquid viscosity Pa·s (water default)
    const mu_v = 0.00001; // vapor viscosity Pa·s
    const rho_l = 1000; // liquid density kg/m³ (water default)
    const rho_v = 5; // vapor density kg/m³

    // Mass fluxes
    const G_l = L / (Math.PI * D ** 2 / 4); // liquid mass flux
    const G_v = V / (Math.PI * D ** 2 / 4); // vapor mass flux

    // Phase quality (void fraction related)
    const x = V / (L + V); // vapor quality
    const x_bar = Math.pow(x, 0.8); // modified quality

    // Single-phase pressure drops
    const dp_l_single = (2 * mu_l * G_l * L) / (rho_l * D); // simplified
    const dp_v_single = (2 * mu_v * G_v * V) / (rho_v * D); // simplified

    // Lockhart-Martinelli parameter X
    const X = Math.pow(dp_l_single / dp_v_single, 0.5);

    // Two-phase multiplier for liquid phase
    const phi_l_sq = 1 + 2 * X + X ** 2; // simplified Churchill

    // Two-phase multiplier for vapor phase
    const phi_v_sq = 1 + 2 / X + 1 / X ** 2; // simplified Churchill

    // Two-phase pressure drops
    const dp_l_two_phase = dp_l_single * phi_l_sq;
    const dp_v_two_phase = dp_v_single * phi_v_sq;
    const dp_total = (dp_l_two_phase + dp_v_two_phase) / 2; // average

    // Flow regime determination
    let flow_regime = 'unknown';
    if (X > 1000) flow_regime = 'bubble';
    else if (X > 10) flow_regime = 'plug';
    else if (X > 1) flow_regime = 'slug';
    else if (X > 0.1) flow_regime = 'transition';
    else flow_regime = 'annular';

    return {
      vapor_quality: x,
      lockhart_martinelli_parameter: X,
      liquid_pressure_drop_Pa: dp_l_two_phase,
      vapor_pressure_drop_Pa: dp_v_two_phase,
      total_pressure_drop_Pa: dp_total,
      flow_regime,
      recommended_correlation:
        X > 1000 ? 'Chisholm' :
          X > 10 ? 'Hewitt-Zuber' :
            X > 1 ? ' Premature flooding model' : 'Gronner-Nilsson'
    };
  }

  /**
   * Determine flow regime based on parameters
   * @param {number} mass_flux - Total mass flux (kg/m²s)
   * @param {number} quality - Vapor quality
   * @param {number} diameter - Tube diameter (m)
   * @returns {string} Flow regime name
   */
  static flowRegimeMap(mass_flux, quality, diameter) {
    // Reynolds numbers
    const mu_l = 0.001;
    const rho_l = 1000;
    const mu_v = 0.00001;
    const rho_v = 5;

    const Re_l = mass_flux * diameter * x * rho_l / mu_l; // simplified
    const Re_v = mass_flux * diameter * (1 - quality) * rho_v / mu_v; // simplified

    // Mandhane et al. flow pattern map (simplified)
    if (quality < 0.05 && Re_l > 2000) return 'bubble';
    if (quality > 0.95 && Re_v > 2000) return 'annular';
    if (quality > 0.8 && quality < 0.95) return 'slug';
    if (quality < 0.1 && Re_l < 1000) return 'bubble';
    if (quality > 0.5) return 'plug';
    return 'transition';
  }
}
