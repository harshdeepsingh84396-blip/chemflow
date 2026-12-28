// ChemFlow Studio - Heat Exchanger Network (HX Network) Compiler
// Stream cross-match, utility targeting, pinch analysis, and network synthesis
// Builds on stageEnthalpy and rigorousColumn for thermal integration

import { mixtureCpKjPerKgK, componentCpKjPerKg } from '../thermo.mjs';

// ------------------------------------------------------------
// Stream model: temperature/enthalpy data from a unit operation
// ------------------------------------------------------------


/**
 * HX Process stream: hot or cold stream with supply/target temperatures,
 * heat capacity flow rate, and optional phase change.
 * @typedef {Object} HXStream
 * @property {string} id - stream identifier
 * @property {string} type - 'hot' | 'cold'
 * @property {number} T_supply - supply temperature [K]
 * @property {number} T_target - target temperature [K] (T_target < T_supply for hot, > for cold)
 * @property {number} CP - heat capacity flow rate [kW/K] = m_dot * Cp_mass
 * @property {number} Q_duty - total heat duty if known [kW] (optional)
 * @property {boolean} phase_change - true if condensation/vaporization involved
 */

/**
 * Calculate sensible heat duty for a stream.
 * Q = CP * (T_supply - T_target) for hot streams
 * Q = CP * (T_target - T_supply) for cold streams
 * @param {HXStream} stream - stream definition
 * @returns {number} sensible heat duty [kW]
 */
function streamDuty(stream) {
  const CP = stream.CP || 0;
  const T_s = stream.T_supply;
  const T_t = stream.T_target;
  if (stream.type === 'hot') {
    return CP * (T_s - T_t);
  } else {
    return CP * (T_t - T_s);
  }
}

// ------------------------------------------------------------
// Pinch Analysis: Grand Composite Curve data
// ------------------------------------------------------------


/**
 * Build stream data for pinch analysis.
 * Separates streams into hot and cold, computes duties.
 * @param {Array<HXStream>} streams - all process streams
 * @returns {Object} { hot_streams, cold_streams, duties }
 */
function buildStreamData(streams) {
  const hot_streams = [];
  const cold_streams = [];

  for (const stream of streams) {
    if (stream.type === 'hot') {
      hot_streams.push({
        id: stream.id,
        T_supply: stream.T_supply,
        T_target: stream.T_target,
        CP: stream.CP,
        Q_duty: streamDuty(stream),
      });
    } else if (stream.type === 'cold') {
      cold_streams.push({
        id: stream.id,
        T_supply: stream.T_supply,
        T_target: stream.T_target,
        CP: stream.CP,
        Q_duty: streamDuty(stream),
      });
    }
  }

  return { hot_streams, cold_streams };
}

// ------------------------------------------------------------
// Pinch Point Detection
// ------------------------------------------------------------


/**
 * Find the pinch point temperature from intervals.
 * Pinch = temperature where hotComposite - coldComposite deficit is minimum.
 * @param {Array<{T_from, T_to, hot_present, cold_present}>} intervals - from temperatureIntervals()
 * @returns {Object} { pinch_T, hot_deficit, cold_deficit }
 */
function findPinch(intervals) {
  let min_deficit = Infinity;
  let pinch_T = null;

  for (const interval of intervals) {
    const deficit = interval.hot_present - interval.cold_present;
    if (deficit < min_deficit) {
      min_deficit = deficit;
      pinch_T = (interval.T_from + interval.T_to) / 2;
    }
  }

  return {
    pinch_T,
    hot_deficit: min_deficit, // kW — minimum hot utility needed
    cold_deficit: -Math.max(0, -min_deficit), // kW — minimum cold utility needed
  };
}

// ---------------------------------------------------------//
// Utility targeting at the pinch
// ------------------------------------------------------------


/**
 * Calculate minimum external heating (hot utility) and cooling (cold utility)
 * required by the stream network, given approach temperatures.
 * @param {Array<HXStream>} streams - process streams
 * @param {number} approach - approach temperature difference ΔT_min [K]
 * @returns {Object} { Q_hot_min, Q_cold_min, pinch_T }
 */
function utilityTargeting(streams, approach = 10) {
  const intervals = temperatureIntervals(streams, approach);
  const pinch = findPinch(intervals);
  return {
    Q_hot_min: Math.max(0, pinch.hot_deficit), // kW
    Q_cold_min: Math.max(0, pinch.cold_deficit), // kW
    pinch_T: pinch.pinch_T, // K
  };
}

// ---------------------------------------------------------//
// HX Network Synthesis: Matches hot and cold streams
// -----------------------------------------------------------


/**
 * Simple pinch-point HX network synthesis.
 * Matches hot and cold streams starting from the pinch temperature,
 * targeting minimum external utilities.
 * @param {Array<HXStream>} streams - process streams
 * @param {number} approach - approach temperature difference ΔT_min [K] (default 10 K)
 * @param {number} U - overall heat transfer coefficient kW/m2K (default 0.5)
 * @returns {Object} { Q_hot_min, Q_cold_min, pinch_T, matches, note }
 */
function estimateAreaM2(Q_kW, U_kW_m2K, h, c, approach) {
  if (!(Q_kW > 0) || !(U_kW_m2K > 0)) return 0;
  // Terminal temperature differences for counter-current match
  const dT_hot = h.T_supply - c.T_target;
  const dT_cold = h.T_target - c.T_supply;
  let LMTD = null;
  if (dT_hot > 0 && dT_cold > 0) {
    LMTD = Math.abs(dT_hot - dT_cold) < 1e-9
      ? dT_hot
      : (dT_hot - dT_cold) / Math.log(dT_hot / dT_cold);
  }
  if (!(LMTD > 0) || !Number.isFinite(LMTD)) LMTD = approach; // fallback approach ΔT
  if (!(LMTD > 0) || !Number.isFinite(LMTD)) return 0;
  return Math.round((Q_kW / (U_kW_m2K * LMTD)) * 100) / 100;
}

function pinchSynthesis(streams, approach = 10, U = 0.5) {
  if (typeof U !== 'number') U = 0.5;
  if (!(U > 0)) throw new Error('U (overall heat transfer coefficient, kW/m2K) must be > 0');
  const { Q_hot_min, Q_cold_min, pinch_T } = utilityTargeting(streams, approach);
  const matches = [];

  // Simple targeting: match hot and cold streams by CP ratios
  // In production: use problem table algorithm, pinch design method
  const hot = [...streams.filter(s => s.type === 'hot')];
  const cold = [...streams.filter(s => s.type === 'cold')];

  // Sort by supply temperature descending
  hot.sort((a, b) => b.T_supply - a.T_supply);
  cold.sort((a, b) => a.T_supply - b.T_supply);

  // Match each hot stream with cold streams
  for (const h of hot) {
    let remaining_Q = h.CP * (h.T_supply - Math.max(pinch_T, h.T_target + approach));
    if (remaining_Q <= 0) continue;

    for (const c of cold) {
      if (c.Q_duty <= 0) continue;

      // Maximum possible match duty limited by approach and CP ratios
      const max_possible = Math.min(
        h.CP * (h.T_supply - c.T_supply - approach), // hot side capability
        c.CP * (c.T_target - h.T_target - approach), // cold side capability
        remaining_Q,
        c.Q_duty
      );

      if (max_possible > 0) {
        const duty_kW = Math.round(max_possible * 100) / 100;
        const area_m2 = estimateAreaM2(duty_kW, U, h, c, approach);
        matches.push({
          hot_stream: h.id,
          cold_stream: c.id,
          duty: duty_kW,
          area_estimate: area_m2,
          U_kW_m2K: U,
        });

        // Reduce remaining duties
        h.CP -= max_possible / (h.T_supply - h.T_target); // approximate CP adjustment
        c.Q_duty -= max_possible;
        remaining_Q -= max_possible;
      }
    }
  }

  return {
    Q_hot_min,
    Q_cold_min,
    pinch_T,
    matches,
    note: 'Pinch-point synthesis — for production, use systematic problem table algorithm + pinch design method',
  };
}

// ============================================================
// Export all functions
// ============================================================

export {
  streamDuty,
  buildStreamData,
  temperatureIntervals,
  findPinch,
  utilityTargeting,
  pinchSynthesis
};