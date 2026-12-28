/**
 * Circular Economy Metrics Engine (ESM JavaScript)
 * Implements Ellen MacArthur Foundation-style metrics for circularity assessment.
 * 
 * Exports:
 *   - computeMaterialCircularityIndicator(MCI)        in [0, 1]
 *   - computeWaterRecycleRatio(wrr)                   
 *   - computeWasteToResourceYield(wrty)               
 *   - evaluateProcessCircularity(full assessment)     
 * 
 * Pure `**` exponentiation. NEVER `^`.
 */

// --- Material Circularity Indicator (MCI) ---
// MCI = 1 - (virgin_material_fraction * (1 - reused_content_fraction))
// where virgin_material_fraction = virgin / (virgin + recycled + reused)
// and reused_content_fraction = reused / (virgin + recycled + reused)

// Water Recycle Ratio (WRR) = recycled_water / total_water_input
// Freshwater savings % = (1 - WRR) * 100 (if WRR > 0)

// Waste-to-Resource Conversion Efficiency (WRTE)
//   = (material_recovered / total_waste_generated) * 100 (%)

// Carbon-per-kg-product intensity (CI) = total_CO2e / product_output_kg
// Circular carbon intensity = CI * (1 - MCI)  [lower is better]

/**
 * Compute the Material Circularity Indicator (MCI) per Ellen MacArthur Foundation.
 * 
 * @param {object} params - Material flow parameters
 * @param {number} params.virgin_kg - Virgin material used (kg)
 * @param {number} params.recycled_kg - Recycled material used (kg)
 * @param {number} params.reused_kg - Reused material used (kg)
 * @returns {{mci: number, virgin_fraction: number, reused_fraction: number, equationTrail: string}}
 */
function computeMaterialCircularityIndicator({ virgin_kg, recycled_kg, reused_kg }) {
  const total = virgin_kg + recycled_kg + reused_kg;
  if (total === 0) {
    return { mci: 0, virgin_fraction: 0, reused_fraction: 0, equationTrail: "total=0 → MCI=0" };
  }
  const virgin_fraction = virgin_kg / total;
  const reused_fraction = reused_kg / total;

  // MCI = 1 - virgin_fraction * (1 - reused_fraction)
  const mci = 1 - virgin_fraction * (1 - reused_fraction);

  const equationTrail = `MCI = 1 - (vir/tot) × (1 - reu/tot) = 1 - (${virgin_fraction.toFixed(4)} × (1 - ${reused_fraction.toFixed(4)})) = ${mci.toFixed(4)}`;

  return { mci, virgin_fraction, reused_fraction, equationTrail };
}

/**
 * Compute Water Recycle Ratio (WRR) and freshwater savings %.
 * 
 * @param {object} params - Water flow parameters
 * @param {number} params.total_water_l - Total water input (L)
 * @param {number} params.recycled_water_l - Recycled/reused water (L)
 * @returns {{wrr: number, freshwater_savings_pct: number, equationTrail: string}}
 */
function computeWaterRecycleRatio({ total_water_l, recycled_water_l }) {
  if (total_water_l === 0) {
    return { wrr: 0, freshwater_savings_pct: 0, equationTrail: "total_water=0 → WRR=0" };
  }
  const wrr = recycled_water_l / total_water_l;
  const freshwater_savings_pct = wrr > 0 ? (1 - wrr) * 100 : 0;

  const equationTrail = `WRR = rec/tot = ${recycled_water_l}/${total_water_l} = ${wrr.toFixed(4)}; Freshwater savings = (1 - WRR) × 100 = ${freshwater_savings_pct.toFixed(2)}%`;

  return { wrr, freshwater_savings_pct, equationTrail };
}

/**
 * Compute Waste-to-Resource Conversion Efficiency (WRTE).
 * 
 * @param {object} params - Waste and recovery parameters
 * @param {number} params.material_recovered_kg - Recovered material (kg)
 * @param {number} params.total_waste_kg - Total waste generated (kg)
 * @returns {{wrte: number, equationTrail: string}}
 */
function computeWasteToResourceYield({ material_recovered_kg, total_waste_kg }) {
  if (total_waste_kg === 0) {
    return { wrte: 0, equationTrail: "total_waste=0 → WRTE=0" };
  }
  const wrte = (material_recovered_kg / total_waste_kg) * 100;

  const equationTrail = `WRTE = (rec/waste) × 100 = (${material_recovered_kg}/${total_waste_kg}) × 100 = ${wrte.toFixed(2)}%`;

  return { wrte, equationTrail };
}

/**
 * Evaluate overall process circularity returning a structured assessment.
 * 
 * @param {object} params - Full process assessment
 * @param {number} params.mci - Material Circularity Indicator [0,1] from computeMaterialCircularityIndicator
 * @param {number} params.wrr - Water Recycle Ratio from computeWaterRecycleRatio
 * @param {number} params.wrte - Waste-to-Resource Efficiency % from computeWasteToResourceYield
 * @param {number} params.ci_carbon - Carbon intensity (CO2e/kg product)
 * @param {number} [params.product_output_kg] - Product output mass for context
 * @returns {{metrics: object, score_0_100: number, rating: string, recommendations: string[], equationTrail: string}}
 */
function evaluateProcessCircularity({ mci, wrr, wrte, ci_carbon, product_output_kg }) {
  // Weighted circularity score (0-100)
  // Weights: MCI 50%, WRR 30%, WRTE 20%
  const score_0_100 = (mci * 50 + (wrr * 0.3 * 100) + (wrte * 0.2)).toFixed(2);

  // Rating thresholds
  let rating;
  if (score_0_100 >= 80) rating = "A (Highly circular)";
  else if (score_0_100 >= 60) rating = "B (Circular)";
  else if (score_0_100 >= 40) rating = "C (Partially circular)";
  else if (score_0_100 >= 20) rating = "D (Linear-dominant)";
  else rating = "F (Linear)";

  // Compute derived metrics
  const freshwater_savings = computeWaterRecycleRatio({ total_water_l: 1000, recycled_water_l: wrr * 1000 }).freshwater_savings_pct;
  // For simplicity, use wrr directly for the savings calc; in production use actual values

  // Carbon-per-kg adjusted by circularity
  const circular_carbon_intensity = ci_carbon * (1 - mci).toFixed(4);

  // Build equation trail
  const equationTrail = `Circularity score = MCI(${mci})×50 + WRR(${wrr})×30 + WRTE(${wrte})×20 = ${score_0_100}`;

  // Generate recommendations based on scores
  const recommendations = [];
  if (mci < 0.5) recommendations.push("Increase recycled and reused feedstock to boost Material Circularity Indicator.");
  if (wrr < 0.3) recommendations.push("Improve water recycling infrastructure to raise Water Recycle Ratio.");
  if (wrte < 30) recommendations.push("Optimize waste recovery processes to exceed 30% Waste-to-Resource Conversion Efficiency.");
  if (Number(score_0_100) < 60) recommendations.push("Overall circularity below target; review material, water, and waste streams holistically.");

  const metrics = {
    mci: mci.toFixed(4),
    wrr: wrr.toFixed(4),
    wrte: wrte.toFixed(2),
    freshwater_savings_pct: freshwater_savings.toFixed(2),
    ci_carbon: ci_carbon.toFixed(4),
    circular_carbon_intensity,
    score_0_100: Number(score_0_100),
  };

  return {
    metrics,
    score_0_100: Number(score_0_100),
    rating,
    recommendations,
    equationTrail,
  };
}

// --- Self-test: linear vs circular plant design ---
if (process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/circular_economy.mjs')) {
  // Linear design: 100% virgin, no recycling, no water reuse, all waste landfilled
  const linear = evaluateProcessCircularity({
    mci: computeMaterialCircularityIndicator({ virgin_kg: 100, recycled_kg: 0, reused_kg: 0 }).mci,
    wrr: computeWaterRecycleRatio({ total_water_l: 1000, recycled_water_l: 0 }).wrr,
    wrte: computeWasteToResourceYield({ material_recovered_kg: 0, total_waste_kg: 50 }).wrte,
    ci_carbon: 2.5, // kg CO2e per kg product
    product_output_kg: 10,
  });

  // Circular design: 40% virgin, 30% recycled, 20% reused, 50% water recycled, 40% waste recovered
  const circular = evaluateProcessCircularity({
    mci: computeMaterialCircularityIndicator({ virgin_kg: 40, recycled_kg: 30, reused_kg: 20 }).mci,
    wrr: computeWaterRecycleRatio({ total_water_l: 1000, recycled_water_l: 500 }).wrr,
    wrte: computeWasteToResourceYield({ material_recovered_kg: 20, total_waste_kg: 50 }).wrte,
    ci_carbon: 2.5,
    product_output_kg: 10,
  });

  console.log("=== Linear Design (Baseline) ===");
  console.log(`MCI: ${linear.metrics.mci}`);
  console.log(`WRR: ${linear.metrics.wrr}`);
  console.log(`WRTE: ${linear.metrics.wrte}%`);
  console.log(`Freshwater savings: ${linear.metrics.freshwater_savings_pct}%`);
  console.log(`Carbon intensity: ${linear.metrics.ci_carbon} kg CO2e/kg`);
  console.log(`Circular carbon intensity: ${linear.metrics.circular_carbon_intensity} kg CO2e/kg`);
  console.log(`Circularity score: ${linear.score_0_100}`);
  console.log(`Rating: ${linear.rating}`);
  console.log(`Recommendations: ${linear.recommendations.join(" | ")}`);
  console.log(`Equation: ${linear.equationTrail}`);
  console.log("");

  console.log("=== Circular Design (Improved) ===");
  console.log(`MCI: ${circular.metrics.mci}`);
  console.log(`WRR: ${circular.metrics.wrr}`);
  console.log(`WRTE: ${circular.metrics.wrte}%`);
  console.log(`Freshwater savings: ${circular.metrics.freshwater_savings_pct}%`);
  console.log(`Carbon intensity: ${circular.metrics.ci_carbon} kg CO2e/kg`);
  console.log(`Circular carbon intensity: ${circular.metrics.circular_carbon_intensity} kg CO2e/kg`);
  console.log(`Circularity score: ${circular.score_0_100}`);
  console.log(`Rating: ${circular.rating}`);
  console.log(`Recommendations: ${circular.recommendations.join(" | ")}`);
  console.log(`Equation: ${circular.equationTrail}`);
  console.log("");

  console.log("=== Summary ===");
  console.log(`Linear score: ${linear.score_0_100} (${linear.rating})`);
  console.log(`Circular score: ${circular.score_0_100} (${circular.rating})`);
  console.log(`Improvement: +${((circular.score_0_100 - linear.score_0_100) / linear.score_0_100 * 100).toFixed(1)}%`);
  console.log(`Carbon intensity reduced from ${linear.metrics.circular_carbon_intensity} to ${circular.metrics.circular_carbon_intensity} kg CO2e/kg (${((1 - circular.metrics.circular_carbon_intensity / linear.metrics.circular_carbon_intensity) * 100).toFixed(1)}% reduction)`);
}

export {
  computeMaterialCircularityIndicator,
  computeWaterRecycleRatio,
  computeWasteToResourceYield,
  evaluateProcessCircularity,
};