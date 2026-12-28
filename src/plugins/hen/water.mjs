// ChemFlow Studio v9 - Water micro-plugin
// CO2e + energy + water footprint from units

export function calculateFootprintFromUnits(units, options) {
  // Calculate CO2e, energy, and water footprint from units
  // Track concentrationFactor for TDS
  
  let totalCO2e = 0;
  let totalEnergy = 0;
  let totalWater = 0;
  let concentrationFactor = 1;
  
  for (const unit of units) {
    // Accumulate footprints
    if (unit.co2e) totalCO2e += unit.co2e;
    if (unit.energy) totalEnergy += unit.energy;
    if (unit.water) totalWater += unit.water;
    
    // Track concentrationFactor
    if (unit.concentrationFactor) concentrationFactor = unit.concentrationFactor;
  }
  
  // Apply concentrationFactor for TDS tracking
  totalWater *= concentrationFactor;
  
  return {
    co2e: totalCO2e,
    energy: totalEnergy,
    water: totalWater,
    concentrationFactor
  };
}
