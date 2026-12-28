// ChemFlow Studio v9 - Recycle micro-plugin
// Concentration-dependent freshwater minimization

export function calculateFreshwaterMinimization(units) {
  // Count units that produce wastewater (dryer, evaporator, boiler, condenser)
  // Target 40% of evaporation as recycle (backward compatible)
  // Apply concentrationFactor tracking for TDS
  
  // Default implementation from roadmap: counts dryer/evaporator/boiler/condenser
  const wastewaterUnits = ['DryerSpray', 'Evaporator', 'Boiler', 'Condenser'];
  let totalEvaporation = 0;
  
  for (const unit of units) {
    if (wastewaterUnits.includes(unit.type)) {
      // Simplified: assume each unit has evaporation tracking
      if (unit.waterEvaporated) {
        totalEvaporation += unit.waterEvaporated;
      }
    }
  }
  
  // Target 40% recycle (backward compatible default)
  const targetRecycle = totalEvaporation * 0.4;
  
  return {
    totalFreshWater: totalEvaporation * 0.6, // 60% fresh water
    targetRecycleTonne: targetRecycle,
    concentrationFactor: units.length > 0 ? units[0].concentrationFactor || 1 : 1
  };
}
