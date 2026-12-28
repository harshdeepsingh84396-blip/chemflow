// ChemFlow Studio v9 - extractor micro-plugin
// Liquid-liquid extraction model
// Nt stage method with distribution coefficients

export class LiquidLiquidExtractor {
  constructor(options = {}) {
    this.stages = options.stages || 5; // number of equilibrium stages
    this.feed_flow = options.feed_flow || 1.0; // molar flow rate
    this.raffinate_inlet = options.raffinate_inlet || { component: 'A', flow: 1.0, concentration: 0.3 }; // solute A in organic
    this.extractant_inlet = options.extractant_inlet || { component: 'S', flow: 0.5, concentration: 1.0 }; // pure solvent S
    this.distribution_coefficient = options.distribution_coefficient || 
      // Default: Kd = y/x or for liquid-liquid: C_organic / C_aqueous
      3.0; // solute favors organic phase
    this.target_recovery = options.target_recovery || 0.95; // fraction of solute extracted
    this.results = {};
  }

  /**
   * Calculate equilibrium using distribution coefficient
   * For liquid-liquid extraction: Kd = C_organic / C_aqueous
   * @param {number} C_aqueous - Solute concentration in aqueous phase (mol/m³ or mol/L)
   * @returns {number} Solute concentration in organic phase
   */
  calculateEquilibrium(C_aqueous) {
    return this.distribution_coefficient * C_aqueous;
  }

  /**
   * Perform N-stage extraction simulation
   * @returns {Promise<Object>} Extraction column results
   */
  async simulate() {
    const n_stages = this.stages;
    const Kd = this.distribution_coefficient;
    const F = this.feed_flow; // total feed flow
    const z_F = this.raffinate_inlet.concentration; // feed solute concentration
    const R_in = this.raffinate_inlet.flow; // raffinate (organic) flow entering
    const S_in = this.extractant_inlet.flow; // extractant (fresh solvent) flow
    const target = this.target_recovery;

    // Material balances for N-stage countercurrent extraction
    // Stage n (bottom, raffinate exit): raffinate composition
    // Stage 1 (top, extract exit): extract composition

    // Operating line equation for countercurrent extraction:
    // y_n = (L_{n+1}/V_n) * x_n - (L_{n+1}/V_n) * x_{n+1} + y_1
    // But for liquid-liquid, use mass fractions

    // Simplified Kremser equation for extraction
    // Fraction extracted E = (Kd * (L/V)) / (1 + Kd * (L/V)) * (1 - (1/(1+Kd*L/V))^N)
    // Where N = number of stages, L/V = flow ratio

    const flow_ratio = S_in / R_in; // extractant/raffinate flow ratio

    // Kremser equation for fraction extracted
    const numerator = Kd * flow_ratio;
    const denominator = 1 + Kd * flow_ratio;

    if (denominator === 0) {
      this.results = {
        stages: n_stages,
        feed_flow: F,
        distribution_coefficient: Kd,
        flow_ratio: flow_ratio,
        target_recovery: target,
        extracted_fraction: 0,
        raffinate_outlet_concentration: z_F,
        extract_outlet_concentration: 0,
        stages_analyzed: n_stages,
        convergence: 'error'
      };
      return this.results;
    }

    const kremser_term = Math.pow(1 / denominator, n_stages);
    const extracted_fraction = numerator / denominator * (1 - kremser_term);

    // Raffinate outlet concentration
    const raffinate_out = z_F * (1 - extracted_fraction);

    // Extract outlet concentration (solute leaving with solvent)
    const extract_out = z_F * extracted_fraction * (R_in / S_in);

    this.results = {
      stages: n_stages,
      feed_flow: F,
      distribution_coefficient: Kd,
      flow_ratio: flow_ratio,
      target_recovery: target,
      extracted_fraction: extracted_fraction,
      raffinate_outlet_concentration: raffinate_out,
      extract_outlet_concentration: extract_out,
      stages_analyzed: n_stages,
      convergence: 'kremser_equation'
    };

    return this.results;
  }

  /**
   * Get extraction summary
   * @returns {Object} Summary of extraction operation
   */
  getSummary() {
    if (!this.results) return { note: 'Run simulate() first' };

    const { extracted_fraction, raffinate_outlet_concentration, extract_outlet_concentration,
      distribution_coefficient, flow_ratio, stages } = this.results;

    return {
      process_type: 'Liquid-Liquid Extraction',
      stages,
      distribution_coefficient,
      extractant_to_raffinate_flow_ratio: flow_ratio,
      target_recovery_pct: (this.target_recovery * 100).toFixed(1),
      actual_extraction_pct: (extracted_fraction * 100).toFixed(1),
      raffinate_outlet_concentration,
      extract_outlet_concentration,
      efficiency_note: ` ${extracted_fraction > this.target_recovery ? 'Target met' : 'Target not met'}`
    };
  }
}
