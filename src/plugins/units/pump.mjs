// ChemFlow Studio v9 - Pump micro-plugin
// Pump model with NPSHa/NPSHr, shaft power, and cavitation check

export class Pump {
  constructor(options = {}) {
    this.flow = options.flow || 1.0; // m³/s
    this.head = options.head || 50.0; // meters
    this.efficiency = options.efficiency || 0.8; // pump efficiency
    this.npshr = options.npshr || 2.0; // NPSH required in meters
  }
  
  /**
   * Calculate shaft power in kW
   * @returns {number} Shaft power in kW
   */
  shaftPower() {
    // P = ρ * g * Q * H / η
    const rho = 1000; // kg/m³ (water density)
    const g = 9.81; // m/s²
    return rho * g * this.flow * this.head / this.efficiency / 1000; // kW
  }
  
  /**
   * Calculate NPSHa (Net Positive Suction Head Available)
   * @param {number} staticHead - Static head in meters
   * @param {number} vaporPressure - Vapor pressure in kPa
   * @returns {number} NPSHa in meters
   */
  calculateNPSHa(staticHead, vaporPressure) {
    // NPSHa = H_static + (Patm - P_vapor) / (ρg) - h_friction
    const rho = 1000;
    const Patm = 101.325; // atmospheric pressure in kPa
    return staticHead + (Patm - vaporPressure) * 10 / (rho * 9.81);
  }
  
  /**
   * Check for cavitation
   * @param {number} NPSHa - Available NPSH in meters
   * @returns {boolean} True if cavitation risk
   */
  checkCavitation(NPSHa) {
    return NPSHa < this.npshr;
  }
}
