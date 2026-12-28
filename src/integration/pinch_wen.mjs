#!/usr/bin/env node
/* pinch_wen.mjs - HEN Pinch Analysis & WEN Water Network Minimization
 *
 * Esports (named exports):
 *   computePinchAnalysis(streamData, ΔT_min?)       → {pinchTemp, QH_min, QC_min, merged}
 *   buildGrandCompositeCurve(streamData, ΔT_min?)   → {intervals, gccPoints, pinchTemp, QH_min, QC_min}
 *   estimateMinimumHENUnits(streamData, ΔT_min?)    → {minUnits, mer}
 *   computeWaterNetworkTarget(operData)             → {fwMin, pinchConc, reuseTarget}
 *
 * Uses pure ** exponentiation (never ^).
 */

/* ---------- Problem Table Algorithm (PTA) ---------- */
function problemTableAlgorithm(streamData, deltaTmin = 10) {
  /* streamData: array of {name, hot: [{tempSupply, tempTarget}], cold: [{tempSupply, tempTarget}]} */
  // Shift temperatures for ΔT_min: hot shifted down, cold shifted up
  const events = [];

  for (const str of streamData) {
    // Hot streams: supply > target, shifted down by ΔT_min/2
    for (const hs of str.hot) {
      const ts = hs.tempSupply - deltaTmin / 2;
      const tt = hs.tempTarget - deltaTmin / 2;
      events.push({ pos: ts, type: 'hot_out' });
      events.push({ pos: tt, type: 'hot_in' });
    }
    // Cold streams: target > supply, shifted up by ΔT_min/2
    for (const cs of str.cold) {
      const ts = cs.tempSupply + deltaTmin / 2;
      const tt = cs.tempTarget + deltaTmin / 2;
      events.push({ pos: tt, type: 'cold_out' });
      events.push({ pos: ts, type: 'cold_in' });
    }
  }

  // Collect unique temperature interval boundaries (shifted), sorted descending
  const temps = [...new Set(events.map(e => e.pos))].sort((a, b) => b - a);

  // Build intervals and compute net heat flow (cumulative)
  let netHeat = 0;
  const cumulative = [0]; // cumulative heat at each interval start (highest temp)

  for (let i = 0; i < temps.length - 1; i++) {
    const tHigh = temps[i];
    const tLow = temps[i + 1];
    const thickness = tHigh - tLow;

    // Count active streams in this interval
    let hotActive = 0, coldActive = 0;
    for (const str of streamData) {
      for (const hs of str.hot) {
        const hsShiftedSupply = hs.tempSupply - deltaTmin / 2;
        const hsShiftedTarget = hs.tempTarget - deltaTmin / 2;
        if (hsShiftedTarget <= tHigh && hsShiftedSupply >= tLow) {
          hotActive++;
        }
      }
      for (const cs of str.cold) {
        const csShiftedSupply = cs.tempSupply + deltaTmin / 2;
        const csShiftedTarget = cs.tempTarget + deltaTmin / 2;
        if (csShiftedSupply >= tHigh && csShiftedTarget <= tLow) {
          coldActive++;
        }
      }
    }

    netHeat += (hotActive - coldActive) * thickness;
    cumulative.push(netHeat);
  }

  // Find pinch: the most negative cumulative value (heat deficit)
  let minCumulative = 0;
  let pinchIndex = 0;
  for (let i = 0; i < cumulative.length; i++) {
    if (cumulative[i] < minCumulative) {
      minCumulative = cumulative[i];
      pinchIndex = i;
    }
  }

  const pinchTemp = temps[pinchIndex];
  const QH_min = Math.max(0, -minCumulative); // external heating required
  const QC_min = Math.max(0, netHeat + minCumulative); // external cooling required

  // MER (Minimum External Reagents) target
  const mer = QH_min > 0 || QC_min > 0 ? 'utilities required' : 'no external utilities';

  return {
    pinchTemp,
    QH_min,
    QC_min,
    merged: cumulative,
    intervals: temps.map((t, i) => ({
      tempHigh: t,
      tempLow: temps[i + 1] || t,
      netHeatFlow: cumulative[i],
    })),
  };
}

/* ---------- Named Export: computePinchAnalysis ---------- */
export function computePinchAnalysis(streamData, deltaTmin = 10) {
  return problemTableAlgorithm(streamData, deltaTmin);
}

/* ---------- Named Export: buildGrandCompositeCurve ---------- */
export function buildGrandCompositeCurve(streamData, deltaTmin = 10) {
  const pta = problemTableAlgorithm(streamData, deltaTmin);
  const { intervals, merged, pinchTemp, QH_min, QC_min } = pta;

  // GCC: plot cumulative vs. temperature
  const gccPoints = [];
  for (let i = 0; i < intervals.length; i++) {
    const interval = intervals[i];
    gccPoints.push({
      temperature: interval.tempHigh,
      cumulativeHeat: merged[i],
    });
    gccPoints.push({
      temperature: interval.tempLow,
      cumulativeHeat: merged[i + 1] !== undefined ? merged[i + 1] : merged[i],
    });
  }

  // Sort by temperature descending for GCC plot
  gccPoints.sort((a, b) => b.temperature - a.temperature);

  return {
    intervals,
    gccPoints,
    pinchTemp,
    QH_min,
    QC_min,
  };
}

/* ---------- Named Export: estimateMinimumHENUnits ---------- */
export function estimateMinimumHENUnits(streamData, deltaTmin = 10) {
  const pta = problemTableAlgorithm(streamData, deltaTmin);
  const { QH_min, QC_min, pinchTemp, intervals } = pta;

  // Minimum number of units approximation
  // Number of independent heat loops ≈ number of distinct temperature intervals
  const independentLoops = intervals.length - 1;
  const minUnits = Math.max(1, independentLoops);

  // MER target details
  const mer = {
    QH_min,
    QC_min,
    pinchTemp,
    description:
      QH_min === 0 && QC_min === 0
        ? 'No external utilities required - full heat recovery (MER achieved)'
        : `External heating: ${QH_min} kW, External cooling: ${QC_min} kW`,
  };

  return { minUnits, mer };
}

/* ---------- Named Export: computeWaterNetworkTarget ---------- */
export function computeWaterNetworkTarget(operData) {
  /* operData: {
    operations: [
      { name, contaminantIn, contaminantOut, maxIn, minOut, flowRate? }
    ],
    waterSources: [{ name, contaminant, flowRate, costPerM3 }],
    wastewaterTreatment: { costPerM3, removalEfficiency },
  } */
  const { operations, waterSources = [], wastewaterTreatment } = operData;

  if (!operations || operations.length === 0) {
    return { fwMin: 0, pinchConc: 0, reuseTarget: {} };
  }

  // Step 1: Determine limiting contaminant and target flow rates for each operation
  const contaminantData = [];

  for (const op of operations) {
    const { contaminantIn, contaminantOut, maxIn, minOut, flowRate = 1 } = op;
    const removalRequired = contaminantIn - contaminantOut;

    // Limiting factor: max inlet vs min outlet
    const limitingConc = Math.max(maxIn || 0, minOut || 0);

    contaminantData.push({
      name: op.name,
      contaminantIn,
      contaminantOut,
      removalRequired,
      flowRate,
      limitingConc,
    });
  }

  // Step 2: Build limiting water profile vs. concentration
  // Pinch concentration: the most restrictive (lowest) limiting concentration
  const pinchConc =
    contaminantData.reduce((min, cd) => Math.min(min, cd.limitingConc), Infinity) || 0;

  // Step 3: Minimum freshwater flowrate
  // At pinch, freshwater needed to dilute streams to acceptable concentration
  let totalFreshwater = 0;
  for (const cd of contaminantData) {
    // Freshwater mass balance: to reduce from limitingConc to pinchConc
    if (cd.limitingConc > pinchConc && cd.limitingConc > 0) {
      // fw = flowRate * (limitingConc - pinchConc) / pinchConc
      const fwNeeded = (cd.flowRate * (cd.limitingConc - pinchConc)) / Math.max(pinchConc, 1);
      totalFreshwater += fwNeeded;
    }
  }

  // Step 4: Reuse/recycle target
  const reuseTarget = {};
  for (const cd of contaminantData) {
    reuseTarget[cd.name] = {
      reusePossible: cd.limitingConc <= pinchConc * 1.5,
      concentrationRatio: cd.limitingConc / Math.max(pinchConc, 1),
      removalRequired: cd.removalRequired,
    };
  }

  return {
    fwMin: Math.round(totalFreshwater * 100) / 100, // 2 decimal places
    pinchConc: Math.round(pinchConc * 100) / 100,
    reuseTarget,
  };
}

/* ---------- Self-Test (only when executed directly) ---------- */
if (process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/pinch_wen.mjs')) {
  console.log('=== Pinch Analysis Self-Test (4-stream textbook problem) ===');

  // Classic 4-stream problem (from Seider & Seader textbook)
  // Hot streams: H1 (180→100), H2 (150→60)
  // Cold streams: C1 (30→150), C2 (50→130)
  const fourStreamData = [
    {
      name: 'H1',
      hot: [{ tempSupply: 180, tempTarget: 100 }],
      cold: [],
    },
    {
      name: 'H2',
      hot: [{ tempSupply: 150, tempTarget: 60 }],
      cold: [],
    },
    {
      name: 'C1',
      hot: [],
      cold: [{ tempSupply: 30, tempTarget: 150 }],
    },
    {
      name: 'C2',
      hot: [],
      cold: [{ tempSupply: 50, tempTarget: 130 }],
    },
  ];

  const ptaResult = problemTableAlgorithm(fourStreamData);
  console.log(`Pinch Temperature: ${ptaResult.pinchTemp}°C`);
  console.log(`QH_min (external heating): ${ptaResult.QH_min} MW`);
  console.log(`QC_min (external cooling): ${ptaResult.QC_min} MW`);
  console.log(`MER status: ${ptaResult.mer}`);
  console.log(`Number of intervals: ${ptaResult.intervals.length}`);
  console.log();

  // Build GCC
  const gccResult = buildGrandCompositeCurve(fourStreamData);
  console.log('Grand Composite Curve points (temp, cumulativeHeat) - first 10:');
  gccResult.gccPoints.slice(0, 10).forEach(p => {
    console.log(`  T=${p.temperature.toFixed(1)}°C, Q=${p.cumulativeHeat.toFixed(2)} MW`);
  });
  console.log('...');

  console.log('\n=== Water Network Minimization Self-Test (3-operation problem) ===');

  const waterOperData = {
    operations: [
      {
        name: 'O1',
        contaminantIn: 500,
        contaminantOut: 50,
        maxIn: 100,
        minOut: 20,
        flowRate: 10,
      },
      {
        name: 'O2',
        contaminantIn: 300,
        contaminantOut: 30,
        maxIn: 80,
        minOut: 10,
        flowRate: 8,
      },
      {
        name: 'O3',
        contaminantIn: 200,
        contaminantOut: 20,
        maxIn: 60,
        minOut: 5,
        flowRate: 12,
      },
    ],
    waterSources: [
      { name: 'Source A', contaminant: 0, flowRate: 50, costPerM3: 2 },
      { name: 'Source B', contaminant: 0, flowRate: 30, costPerM3: 1 },
    ],
    wastewaterTreatment: { costPerM3: 5, removalEfficiency: 0.95 },
  };

  const waterResult = computeWaterNetworkTarget(waterOperData);
  console.log(`Minimum freshwater flowrate: ${waterResult.fwMin} m³/hr`);
  console.log(`Pinch concentration: ${waterResult.pinchConc} mg/L`);
  console.log(`Reuse/recycle target:`);
  Object.entries(waterResult.reuseTarget).forEach(([opName, info]) => {
    console.log(`  ${opName}: reusePossible=${info.reusePossible}, concRatio=${info.concentrationRatio.toFixed(2)}`);
  });

  // Verify exports
  console.log('\n=== Exports Verification ===');
  // Since we are in direct execution, test the exported functions exist
  console.log(`✓ computePinchAnalysis: ${typeof computePinchAnalysis}`);
  console.log(`✓ buildGrandCompositeCurve: ${typeof buildGrandCompositeCurve}`);
  console.log(`✓ estimateMinimumHENUnits: ${typeof estimateMinimumHENUnits}`);
  console.log(`✓ computeWaterNetworkTarget: ${typeof computeWaterNetworkTarget}`);
}