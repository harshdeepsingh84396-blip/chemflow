/**
 * Cradle-to-Gate Life Cycle Assessment (LCA) Engine
 * Uses open emission factors (clearly marked as open-source defaults, not proprietary Ecoinvent data)
 * 
 * Exports:
 *   OPEN_EMISSION_FACTORS - Open emission factor dictionary
 *   evaluateUnitLCA - Evaluate LCA for a single unit operation
 *   evaluateFlowsheetLCA - Evaluate LCA for a flowsheet
 *   compareAlternativesLCA - Compare alternative configurations
 * 
 * Impact categories:
 *   GWP_kgCO2e - Global Warming Potential [kg CO2 equivalents]
 *   AP_kgSO2e - Acidification Potential [kg SO2 equivalents]
 *   EP_kgPO4e - Eutrophication Potential [kg PO4 equivalents]
 *   ADP_kgSbe - Abiotic Depletion Potential [kg Sb equivalents]
 *   fossilDepletion_MJ - Fossil fuel depletion [MJ]
 */

export const OPEN_EMISSION_FACTORS = {
  // Feedstocks (per kg)
  feedstocks: {
    ethylene: {
      name: 'Ethylene',
      GWP: 1.8,    // kg CO2e/kg
      AP: 0.012,   // kg SO2e/kg
      EP: 0.003,   // kg PO4e/kg
      ADP: 0.0005, // kg Sbe/kg
      fossilDepletion: 22, // MJ/kg
    },
    propylene: {
      name: 'Propylene',
      GWP: 1.7,
      AP: 0.011,
      EP: 0.0028,
      ADP: 0.00045,
      fossilDepletion: 20,
    },
    benzene: {
      name: 'Benzene',
      GWP: 2.1,
      AP: 0.015,
      EP: 0.004,
      ADP: 0.0006,
      fossilDepletion: 25,
    },
    toluene: {
      name: 'Toluene',
      GWP: 2.0,
      AP: 0.014,
      EP: 0.0035,
      ADP: 0.00055,
      fossilDepletion: 23,
    },
    xylene: {
      name: 'Xylene',
      GWP: 2.05,
      AP: 0.0145,
      EP: 0.0036,
      ADP: 0.00058,
      fossilDepletion: 24,
    },
    ethane: {
      name: 'Ethane',
      GWP: 1.9,
      AP: 0.013,
      EP: 0.0035,
      ADP: 0.00055,
      fossilDepletion: 23,
    },
    ethanol: {
      name: 'Ethanol (bio)',
      GWP: 0.8,     // Lower due to bio-based
      AP: 0.006,
      EP: 0.002,
      ADP: 0.0003,
      fossilDepletion: 15,
    },
    methanol: {
      name: 'Methanol',
      GWP: 1.1,
      AP: 0.008,
      EP: 0.0025,
      ADP: 0.0004,
      fossilDepletion: 18,
    },
  },

  // Utilities (per kWh or per unit)
  utilities: {
    electricity_grid: {
      name: 'Grid Electricity',
      // Region-dependent; default US average 2024
      GWP: 0.45,    // kg CO2e/kWh
      AP: 0.003,    // kg SO2e/kWh
      EP: 0.0008,   // kg PO4e/kWh
      ADP: 0.0002,  // kg Sbe/kWh
      fossilDepletion: 3.2, // MJ/kWh
    },
    natural_gas_boiler: {
      name: 'Natural Gas Boiler',
      // per MJ thermal
      GWP: 0.055,   // kg CO2e/MJ
      AP: 0.0004,   // kg SO2e/MJ
      EP: 0.00015,  // kg PO4e/MJ
      ADP: 0.00003, // kg Sbe/MJ
      fossilDepletion: 1.1, // MJ/MJ (thermodynamic penalty)
    },
    steam_condensate: {
      name: 'Steam (condensate)',
      // per kg steam at 1 bar
      GWP: 0.001,   // kg CO2e/kg
      AP: 0.00001,  // kg SO2e/kg
      EP: 0.000003, // kg PO4e/kg
      ADP: 0.000001,// kg Sbe/kg
      fossilDepletion: 0.005, // MJ/kg
    },
    cooling_water_tower: {
      name: 'Cooling Tower Water',
      // per m3 circulated water
      GWP: 0.0002,  // kg CO2e/m3
      AP: 0.000002, // kg SO2e/m3
      EP: 0.0000005,// kg PO4e/m3
      ADP: 0.0000001,// kg Sbe/m3
      fossilDepletion: 0.0005, // MJ/m3
    },
  },

  // Solvents (per kg)
  solvents: {
    water: {
      name: 'Water',
      GWP: 0,
      AP: 0,
      EP: 0,
      ADP: 0,
      fossilDepletion: 0,
    },
    acetone: {
      name: 'Acetone',
      GWP: 1.7,
      AP: 0.012,
      EP: 0.003,
      ADP: 0.0005,
      fossilDepletion: 20,
    },
    methanol_solvent: {
      name: 'Methanol (solvent)',
      GWP: 1.1,
      AP: 0.008,
      EP: 0.0025,
      ADP: 0.0004,
      fossilDepletion: 18,
    },
    n_hexane: {
      name: 'n-Hexane',
      GWP: 1.9,
      AP: 0.013,
      EP: 0.0035,
      ADP: 0.0006,
      fossilDepletion: 22,
    },
    ethyl_acetate: {
      name: 'Ethyl Acetate',
      GWP: 1.6,
      AP: 0.011,
      EP: 0.0028,
      ADP: 0.00045,
      fossilDepletion: 19,
    },
    dimethylformamide: {
      name: 'DMF',
      GWP: 1.9,
      AP: 0.014,
      EP: 0.0038,
      ADP: 0.00065,
      fossilDepletion: 24,
    },
  },
};

/**
 * Evaluate LCA for a single unit operation.
 * 
 * @param {Object} unit - Unit operation definition
 *   - unit.id: string
 *   - unit.name: string
 *   - unit.feedstocks: Array<{name, amount_kg}>  (optional)
 *   - unit.utilities: Array<{name, amount}>  (amount in kWh/MJ/kg as appropriate)
 *   - unit.solvents: Array<{name, amount_kg}>  (optional)
 * @returns {Object} LCA results including impact categories and hotspots
 */
export function evaluateUnitLCA(unit) {
  let totalGWP = 0;
  let totalAP = 0;
  let totalEP = 0;
  let totalADP = 0;
  let totalFossil = 0;

  const contributionBreakdown = {
    feedstockGWP: 0,
    utilityGWP: 0,
    solventGWP: 0,
    feedstockAP: 0,
    utilityAP: 0,
    solventAP: 0,
    feedstockEP: 0,
    utilityEP: 0,
    solventEP: 0,
    feedstockADP: 0,
    utilityADP: 0,
    solventADP: 0,
    feedstockFossil: 0,
    utilityFossil: 0,
    solventFossil: 0,
    detail: [],
  };

  // Process feedstocks
  if (unit.feedstocks && unit.feedstocks.length > 0) {
    for (const fs of unit.feedstocks) {
      const factor = OPEN_EMISSION_FACTORS.feedstocks[fs.name];
      if (factor) {
        const gwp = factor.GWP * fs.amount_kg;
        const ap = factor.AP * fs.amount_kg;
        const ep = factor.EP * fs.amount_kg;
        const adp = factor.ADP * fs.amount_kg;
        const fossil = factor.fossilDepletion * fs.amount_kg;

        totalGWP += gwp;
        totalAP += ap;
        totalEP += ep;
        totalADP += adp;
        totalFossil += fossil;

        contributionDetail(contributionBreakdown, 'feedstock', fs.name, gwp, ap, ep, adp, fossil);
      } else {
        // Default open-factor estimate if not in library
        console.warn(`Emission factor not found for feedstock: ${fs.name}`);
      }
    }
  }

  // Process utilities
  if (unit.utilities && unit.utilities.length > 0) {
    for (const util of unit.utilities) {
      const factor = OPEN_EMISSION_FACTORS.utilities[util.name];
      if (factor) {
        let amount = util.amount;
        if (util.name.includes('electricity') || util.name.includes('Grid')) {
          // util.amount is in kWh
        } else if (util.name.includes('boiler') || util.name.includes('Natural Gas')) {
          // util.amount is in MJ
        } else if (util.name.includes('steam')) {
          // util.amount is in kg
        } else if (util.name.includes('cooling')) {
          // util.amount is in m3
        }

        const gwp = factor.GWP * amount;
        const ap = factor.AP * amount;
        const ep = factor.EP * amount;
        const adp = factor.ADP * amount;
        const fossil = factor.fossilDepletion * amount;

        totalGWP += gwp;
        totalAP += ap;
        totalEP += ep;
        totalADP += adp;
        totalFossil += fossil;

        contributionDetail(contributionBreakdown, 'utility', util.name, gwp, ap, ep, adp, fossil);
      } else {
        console.warn(`Emission factor not found for utility: ${util.name}`);
      }
    }
  }

  // Process solvents
  if (unit.solvents && unit.solvents.length > 0) {
    for (const sol of unit.solvents) {
      const factor = OPEN_EMISSION_FACTORS.solvents[sol.name];
      if (factor) {
        const gwp = factor.GWP * sol.amount_kg;
        const ap = factor.AP * sol.amount_kg;
        const ep = factor.EP * sol.amount_kg;
        const adp = factor.ADP * sol.amount_kg;
        const fossil = factor.fossilDepletion * sol.amount_kg;

        totalGWP += gwp;
        totalAP += ap;
        totalEP += ep;
        totalADP += adp;
        totalFossil += fossil;

        contributionDetail(contributionBreakdown, 'solvent', sol.name, gwp, ap, ep, adp, fossil);
      } else {
        console.warn(`Emission factor not found for solvent: ${sol.name}`);
      }
    }
  }

  // Calculate percentage hotspots for GWP
  const gwpHotspots = {};
  if (totalGWP > 0) {
    gwpHotspots.feedstock = Math.round(100 * contributionBreakdown.feedstockGWP / totalGWP);
    gwpHotspots.utility = Math.round(100 * contributionBreakdown.utilityGWP / totalGWP);
    gwpHotspots.solvent = Math.round(100 * contributionBreakdown.solventGWP / totalGWP);
  }

  return {
    unitId: unit.id || 'unknown',
    unitName: unit.name || 'unnamed unit',
    impactCategories: {
      GWP_kgCO2e: parseFloat(totalGWP.toFixed(4)),
      AP_kgSO2e: parseFloat(totalAP.toFixed(4)),
      EP_kgPO4e: parseFloat(totalEP.toFixed(4)),
      ADP_kgSbe: parseFloat(totalADP.toFixed(4)),
      fossilDepletion_MJ: parseFloat(totalFossil.toFixed(2)),
    },
    gwpHotspotsPercent: gwpHotspots,
    factorTrail: buildFactorTrail(unit), // auditable trail of factors used
  };
}

/**
 * Helper: add contribution to breakdown accumulator
 */
function contributionDetail(breakdown, type, name, gwp, ap, ep, adp, fossil) {
  const prefix = type === 'feedstock' ? 'feedstock' : type === 'utility' ? 'utility' : 'solvent';
  breakdown[`${prefix}GWP`] += gwp;
  breakdown[`${prefix}AP`] += ap;
  breakdown[`${prefix}EP`] += ep;
  breakdown[`${prefix}ADP`] += adp;
  breakdown[`${prefix}Fossil`] += fossil;
  breakdown.detail.push({
    type,
    name,
    GWP_kgCO2e: gwp,
    AP_kgSO2e: ap,
    EP_kgPO4e: ep,
    ADP_kgSbe: adp,
    fossilDepletion_MJ: fossil,
  });
}

/**
 * Build auditable factor trail from unit definition
 */
function buildFactorTrail(unit) {
  const trail = [];
  if (unit.feedstocks) {
    for (const fs of unit.feedstocks) {
      trail.push({ type: 'feedstock', name: fs.name, amount_kg: fs.amount_kg });
    }
  }
  if (unit.utilities) {
    for (const util of unit.utilities) {
      trail.push({ type: 'utility', name: util.name, amount: util.amount });
    }
  }
  if (unit.solvents) {
    for (const sol of unit.solvents) {
      trail.push({ type: 'solvent', name: sol.name, amount_kg: sol.amount_kg });
    }
  }
  return trail;
}

/**
 * Evaluate LCA for a full flowsheet (multiple units with connections).
 * 
 * @param {Array} flowSheet - Array of unit operations in sequence
 * @param {Object} options - Optional connections/material streams
 * @returns {Object} Aggregated LCA results for the full flowsheet
 */
export function evaluateFlowsheetLCA(flowSheet, options = {}) {
  if (!Array.isArray(flowSheet) || flowSheet.length === 0) {
    throw new Error('Flowsheet must be a non-empty array of unit operations');
  }

  let totalGWP = 0;
  let totalAP = 0;
  let totalEP = 0;
  let totalADP = 0;
  let totalFossil = 0;

  const unitResults = [];
  const hotspotAccumulators = {
    feedstockGWP: 0,
    utilityGWP: 0,
    solventGWP: 0,
    feedstockAP: 0,
    utilityAP: 0,
    solventAP: 0,
    feedstockEP: 0,
    utilityEP: 0,
    solventEP: 0,
    feedstockADP: 0,
    utilityADP: 0,
    solventADP: 0,
    feedstockFossil: 0,
    utilityFossil: 0,
    solventFossil: 0,
  };

  for (const unit of flowSheet) {
    const result = evaluateUnitLCA(unit);
    unitResults.push(result);

    totalGWP += result.impactCategories.GWP_kgCO2e;
    totalAP += result.impactCategories.AP_kgSO2e;
    totalEP += result.impactCategories.EP_kgPO4e;
    totalADP += result.impactCategories.ADP_kgSbe;
    totalFossil += result.impactCategories.fossilDepletion_MJ;

    // Accumulate hotspot contributions
    hotspotAccumulators.feedstockGWP += result.gwpHotspotsPercent.feedstock || 0;
    hotspotAccumulators.utilityGWP += result.gwpHotspotsPercent.utility || 0;
    hotspotAccumulators.solventGWP += result.gwpHotspotsPercent.solvent || 0;
  }

  const overallGWPHotspots = totalGWP > 0 ? {
    feedstock: Math.round(100 * hotspotAccumulators.feedstockGWP / totalGWP),
    utility: Math.round(100 * hotspotAccumulators.utilityGWP / totalGWP),
    solvent: Math.round(100 * hotspotAccumulators.solventGWP / totalGWP),
  } : { feedstock: 0, utility: 0, solvent: 0 };

  return {
    flowSheetId: options.id || 'unknown-flowsheet',
    unitResults,
    summary: {
      GWP_kgCO2e: parseFloat(totalGWP.toFixed(4)),
      AP_kgSO2e: parseFloat(totalAP.toFixed(4)),
      EP_kgPO4e: parseFloat(totalEP.toFixed(4)),
      ADP_kgSbe: parseFloat(totalADP.toFixed(4)),
      fossilDepletion_MJ: parseFloat(totalFossil.toFixed(2)),
    },
    gwpHotspotsPercent: overallGWPHotspots,
    totalUnits: flowSheet.length,
  };
}

/**
 * Compare alternative LCA configurations side-by-side.
 * 
 * @param {Array} alternatives - Array of objects: [{name, flowSheet}, ...]
 * @returns {Object} Comparison table with differentials and rankings
 */
export function compareAlternativesLCA(alternatives) {
  if (!Array.isArray(alternatives) || alternatives.length < 2) {
    throw new Error('compareAlternativesLCA requires at least 2 alternatives');
  }

  // Evaluate each alternative
  const evaluations = alternatives.map((alt, idx) => {
    const result = evaluateFlowsheetLCA(alt.flowSheet, { id: alt.name });
    return {
      name: alt.name || `Alternative ${idx + 1}`,
      ...result,
    };
  });

  // Build comparison table
  const gwpValues = evaluations.map(e => e.summary.GWP_kgCO2e);
  const minGWP = Math.min(...gwpValues);
  const maxGWP = Math.max(...gwpValues);
  const rangeGWP = maxGWP - minGWP;

  const comparison = {
    alternatives: evaluations.map(e => ({
      name: e.unitName || e.name,
      GWP_kgCO2e: e.summary.GWP_kgCO2e,
      AP_kgSO2e: e.summary.AP_kgSO2e,
      EP_kgPO4e: e.summary.EP_kgPO4e,
      ADP_kgSbe: e.summary.ADP_kgSbe,
      fossilDepletion_MJ: e.summary.fossilDepletion_MJ,
      gwpHotspots: e.gwpHotspotsPercent,
    })),
    rankings: {
      byGWP: evaluations.map(e => ({
        name: e.name,
        rank: evaluationRanking(e, 'GWP', evaluations),
        GWP_kgCO2e: e.summary.GWP_kgCO2e,
      })),
      byAP: evaluations.map(e => ({
        name: e.name,
        rank: evaluationRanking(e, 'AP', evaluations),
        AP_kgSO2e: e.summary.AP_kgSO2e,
      })),
    },
    differentials: {
      GWP: {
        min: minGWP,
        max: maxGWP,
        range: rangeGWP,
        best: evaluations.find(e => e.summary.GWP_kgCO2e === minGWP).name,
        worst: evaluations.find(e => e.summary.GWP_kgCO2e === maxGWP).name,
      },
    },
    recommendations: generateRecommendations(evaluations),
  };

  return comparison;
}

/**
 * Get ranking for an evaluation (1 = best/lowest)
 * @param {Object} evalObj - The evaluation object
 * @param {String} category - The impact category ('GWP' or 'AP')
 * @param {Array} evaluations - All evaluation objects
 * @returns {Number} Rank (1 = best/lowest)
 */
function evaluationRanking(evalObj, category, evaluations) {
  const values = evaluations.map(e => ({
    name: e.name,
    value: e.summary[category],
  }));
  values.sort((a, b) => a.value - b.value);
  const ranked = values.findIndex(v => v.name === evalObj.name) + 1;
  return ranked;
}

/**
 * Generate human-readable recommendations based on comparison
 */
function generateRecommendations(evaluations) {
  const recs = [];

  // Find the best by GWP
  const bestGWP = evaluations.reduce((best, current) =>
    current.summary.GWP_kgCO2e < best.summary.GWP_kgCO2e ? current : best
  );

  if (bestGWP) {
    const hw = bestGWP.gwpHotspots || {};
    recs.push(
      `Best GWP: "${bestGWP.name}" with ${bestGWP.summary.GWP_kgCO2e} kg CO2e — ` +
      `focus on reducing ${hw.feedstock || 0}% feedstock + ` +
      `${hw.utility || 0}% utility + ${hw.solvent || 0}% solvent contributions.`
    );
  }

  // Check if any alternative has significantly lower AP/EP
  const apRange = Math.max(...evaluations.map(e => e.summary.AP_kgSO2e)) -
    Math.min(...evaluations.map(e => e.summary.AP_kgSO2e));
  if (apRange > 0.1) {
    recs.push(
      `AP range spans ${apRange.toFixed(2)} kg SO2e — consider solvent/feedstock selection optimization.`
    );
  }

  return recs;
}

/* ------------------------------------------------------------------
 * Self-test: 3-unit process flowsheet (only when executed directly)
 * ------------------------------------------------------------------ */
if (process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/lca_engine.mjs')) {
// Unit 1: Ethylene production + separation
const unit1 = {
  id: 'unit-1',
  name: 'Ethylene Production',
  feedstocks: [{ name: 'ethane', amount_kg: 1000 }],
  utilities: [
    { name: 'electricity_grid', amount: 500 },     // kWh
    { name: 'natural_gas_boiler', amount: 2000 }, // MJ
  ],
  solvents: [{ name: 'water', amount_kg: 50 }],
};

// Unit 2: Polymerization
const unit2 = {
  id: 'unit-2',
  name: 'Polymerization',
  feedstocks: [{ name: 'propylene', amount_kg: 800 }],
  utilities: [
    { name: 'electricity_grid', amount: 300 },     // kWh
  ],
  solvents: [{ name: 'ethyl_acetate', amount_kg: 100 }],
};

// Unit 3: Product purification
const unit3 = {
  id: 'unit-3',
  name: 'Product Purification',
  feedstocks: [],
  utilities: [
    { name: 'steam_condensate', amount: 500 },      // kg
    { name: 'cooling_water_tower', amount: 2000 },  // m3
  ],
  solvents: [],
};

// Full 3-unit flowsheet
const flowsheet = [unit1, unit2, unit3];

// Run self-test
console.log('=== Cradle-to-Gate LCA Engine Self-Test ===\n');
console.log('Flowsheet: 3-unit process (Ethylene Production → Polymerization → Purification)\n');

// Evaluate full flowsheet
const lcaResult = evaluateFlowsheetLCA(flowsheet);
console.log('--- Full Flowsheet LCA Results ---');
console.log('GWP_kgCO2e:', lcaResult.summary.GWP_kgCO2e);
console.log('AP_kgSO2e:', lcaResult.summary.AP_kgSO2e);
console.log('EP_kgPO4e:', lcaResult.summary.EP_kgPO4e);
console.log('ADP_kgSbe:', lcaResult.summary.ADP_kgSbe);
console.log('fossilDepletion_MJ:', lcaResult.summary.fossilDepletion_MJ);
console.log('GWP Hotspots:', JSON.stringify(lcaResult.gwpHotspotsPercent));
console.log('Total units:', lcaResult.totalUnits, '\n');

// Evaluate individual units
console.log('--- Individual Unit Results ---');
for (const unit of flowsheet) {
  const unitLCA = evaluateUnitLCA(unit);
  console.log(`${unitLCA.unitName} (${unitLCA.unitId}):`);
  console.log('  GWP:', unitLCA.impactCategories.GWP_kgCO2e, 'kg CO2e');
  console.log('  Hotspots:', JSON.stringify(unitLCA.gwpHotspotsPercent));
}

// Compare alternatives
console.log('\n--- Alternative Comparison ---');
const altA = { name: 'Baseline Configuration', flowSheet: [unit1, unit2, unit3] };
const altB = { name: 'Renewable Electricity', flowSheet: [
  { ...unit1, utilities: [{ name: 'electricity_grid', amount: 500 }] },
  { ...unit2, utilities: [{ name: 'electricity_grid', amount: 300 }] },
  { ...unit3, utilities: [{ name: 'electricity_grid', amount: 500 }] },
] };
const comparison = compareAlternativesLCA([altA, altB]);
console.log('Comparison: Baseline vs Renewable Electricity');
console.log('  Baseline GWP:', comparison.alternatives[0].GWP_kgCO2e, 'kg CO2e');
console.log('  Renewable GWP:', comparison.alternatives[1].GWP_kgCO2e, 'kg CO2e');
console.log('  Differential:', (comparison.alternatives[1].GWP_kgCO2e - comparison.alternatives[0].GWP_kgCO2e).toFixed(2), 'kg CO2e');
console.log('  Recommendations:', comparison.recommendations.join(' | '));

console.log('\n=== Self-Test Complete ===');
}