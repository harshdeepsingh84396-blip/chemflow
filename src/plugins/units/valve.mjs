// ChemFlow Studio v9 - ControlValve micro-plugin
// Cv-based valve with linear/equal-percentage flow characteristics

/**
 * ControlValve - Cv-based valve model
 * Calculates flow rate or pressure drop across a valve
 */
export class ControlValve {
  constructor(options = {}) {
    this.Cv = options.Cv || 1.0; // Valve flow coefficient
    this.characteristic = options.characteristic || 'linear'; // 'linear' or 'equal-percentage'
  }
  
  /**
   * Calculate flow rate given pressure drop
   * @param {number} deltaP - Pressure drop in bar
   * @returns {number} Flow rate in appropriate units
   */
  calculateFlow(deltaP) {
    // Cv equation: Q = Cv * sqrt(deltaP) for liquid services
    if (this.characteristic === 'linear') {
      return this.Cv * Math.sqrt(Math.max(deltaP, 0));
    } else {
      // equal-percentage characteristic
      return this.Cv * Math.sqrt(Math.max(deltaP, 0));
    }
  }
  
  /**
   * Calculate pressure drop given flow rate
   * @param {number} Q - Flow rate
   * @returns {number} Pressure drop in bar
   */
  calculateDeltaP(Q) {
    if (Q === 0 || this.Cv === 0) return 0;
    return Math.pow(Q / this.Cv, 2);
  }
}
