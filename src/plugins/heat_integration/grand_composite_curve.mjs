// ChemFlow Studio v10 - P5: Grand Composite Curve micro-plugin
// Heat integration analysis - Grand Composite Curve (GCC)
// Used for targeting energy savings in process heat exchangers

/**
 * Grand Composite Curve data and analysis
 * Represents the cumulative enthalpy vs. temperature profile
 * across all heat exchanger units in a process
 */

export class GrandCompositeCurve {
  constructor(options = {}) {
    this.unit_streams = []; // Array of heat stream objects
    this.min_temp_approach = options.min_temp_approach || 10; // Minimum approach temperature (C)
    this.include_utility = options.include_utility !== undefined ? options.include_utility : true;
  }

  /**
   * Add a heat stream to the GCC analysis
   * @param {Object} stream - Heat stream parameters
   * @param {string} stream.id - Stream identifier
   * @param {number} stream.temp_hot_in - Hot inlet temperature (°C)
   * @param {number} stream.temp_hot_out - Hot outlet temperature (°C)
   * @param {number} stream.Q_dot - Heat duty (kW)
   * @param {string} stream.direction - 'hot' or 'cold'
   * @param {number} [stream.temperature_profile] - Optional temperature profile points
   */
  add_hot_stream(stream) {
    if (stream.direction !== 'hot') {
      console.warn('Stream direction is not "hot", but adding to hot streams list');
    }
    this.unit_streams.push({
      ...stream,
      stream_type: 'hot'
    });
  }

  /**
   * Add a cold stream to the GCC analysis
   * @param {Object} stream - Heat stream parameters
   * @param {string} stream.id - Stream identifier
   * @param {number} stream.temp_cold_in - Cold inlet temperature (°C)
   * @param {number} stream.temp_cold_out - Cold outlet temperature (°C)
   * @param {number} stream.Q_dot - Heat duty (kW)
   * @param {string} stream.direction - 'hot' or 'cold'
   */
  add_cold_stream(stream) {
    if (stream.direction !== 'cold') {
      console.warn('Stream direction is not "cold", but adding to cold streams list');
    }
    this.unit_streams.push({
      ...stream,
      stream_type: 'cold'
    });
  }

  /**
   * Build the Grand Composite Curve
   * Analyzes all streams and constructs the GCC temperature-enthalpy profile
   * @returns {Object} - GCC analysis results
   */
  build() {
    if (this.unit_streams.length === 0) {
      return { error: 'No streams added to GCC analysis' };
    }

    // Separate hot and cold streams
    const hot_streams = this.unit_streams.filter(s => s.stream_type === 'hot');
    const cold_streams = this.unit_streams.filter(s => s.stream_type === 'cold');

    if (hot_streams.length === 0 || cold_streams.length === 0) {
      return { error: 'Both hot and cold streams required for GCC analysis' };
    }

    // Determine temperature range
    const all_temps = [];
    hot_streams.forEach(s => {
      all_temps.push(s.temp_hot_in, s.temp_hot_out);
    });
    cold_streams.forEach(s => {
      all_temps.push(s.temp_cold_in, s.temp_cold_out);
    });

    const T_hot_max = Math.max(...all_temps);
    const T_cold_min = Math.min(...all_temps);
    const T_hot_min = Math.min(...hot_streams.map(s => s.temp_hot_out));
    const T_cold_max = Math.max(...cold_streams.map(s => s.temp_cold_in));

    // Create temperature intervals (pinch points)
    const interval_temps = [...new Set(all_temps)]
      .sort((a, b) => b - a) // Sort descending
      .filter((temp, idx, arr) => idx === 0 || Math.abs(temp - arr[idx-1]) > this.min_temp_approach);

    // Calculate heat flow in each interval
    const intervals = [];
    let cumulative_heat = 0;

    for (let i = 0; i < interval_temps.length - 1; i++) {
      const T_top = interval_temps[i];
      const T_bottom = interval_temps[i + 1];
      const delta_T = T_top - T_bottom;

      // Calculate net heat duty in this interval
      let net_heat = 0;

      // Hot streams giving up heat
      hot_streams.forEach(stream => {
        if (stream.temp_hot_in >= T_top && stream.temp_hot_out <= T_bottom) {
          // Entirely within this interval
          net_heat -= stream.Q_dot / Math.max(interval_temps.length, 1);
        } else if (stream.temp_hot_in > T_top && stream.temp_hot_out < T_bottom) {
          // Partial overlap - proportional share
          const hot_range = stream.temp_hot_in - stream.temp_hot_out;
          const interval_range = delta_T;
          const fraction = Math.min(interval_range / hot_range, 1);
          net_heat -= stream.Q_dot * fraction / Math.max(interval_temps.length, 1);
        }
      });

      // Cold streams requiring heat
      cold_streams.forEach(stream => {
        if (stream.temp_cold_in >= T_top && stream.temp_cold_out <= T_bottom) {
          // Entirely within this interval
          net_heat += stream.Q_dot / Math.max(interval_temps.length, 1);
        } else if (stream.temp_cold_in > T_top && stream.temp_cold_out < T_bottom) {
          // Partial overlap
          const cold_range = stream.temp_cold_in - stream.temp_cold_out;
          const interval_range = delta_T;
          const fraction = Math.min(interval_range / cold_range, 1);
          net_heat += stream.Q_dot * fraction / Math.max(interval_temps.length, 1);
        }
      });

      cumulative_heat += net_heat;

      intervals.push({
        temperature_interval: [T_bottom, T_top],
        delta_T,
        net_heat_duty_kW: net_heat,
        cumulative_heat_kW: cumulative_heat,
        interval_index: i + 1
      });
    }

    // Identify pinch point (where cumulative heat is minimum)
    let min_cumulative = 0;
    let pinch_temp = null;
    
    // Check all cumulative heat values
    const all_cumulative = intervals.map(i => i.cumulative_heat_kW);
    min_cumulative = Math.min(...all_cumulative);
    
    // Find the interval where minimum occurs
    const min_idx = all_cumulative.indexOf(min_cumulative);
    if (min_idx >= 0 && min_idx < intervals.length) {
      pinch_temp = (intervals[min_idx].temperature_interval[0] + intervals[min_idx].temperature_interval[1]) / 2;
    }

    // Calculate external heating and cooling requirements
    const external_heating = Math.max(0, -min_cumulative); // Heat needed from utilities
    const external_cooling = Math.max(0, cumulative_heat); // Heat rejected to utilities

    return {
      intervals,
      temperature_range: {
        hot_max: T_hot_max,
        hot_min: T_hot_min,
        cold_max: T_cold_max,
        cold_min: T_cold_min
      },
      pinch_point: {
        temperature_C: pinch_temp || (T_hot_min + T_cold_max) / 2,
        cumulative_heat_at_pinchor: min_cumulative,
        external_heating_required_kW: external_heating,
        external_cooling_required_kW: external_cooling,
        heating_utility: external_heating > 0 ? 'required' : 'not_required',
        cooling_utility: external_cooling > 0 ? 'required' : 'not_required',
        target_utils: {
          hot_utility_target_kW: external_heating,
          cold_utility_target_kW: external_cooling
        }
      }
    };
  }

  /**
   * Get summary statistics from GCC analysis
   * @returns {Object} - Summary
   */
  get_summary() {
    const result = this.build();
    if (result.error) return { error: result.error };

    const intervals = result.intervals;
    const pinch = result.pinch_point;

    const total_heating = intervals
      .filter(i => i.net_heat_duty_kW > 0)
      .reduce((sum, i) => sum + i.net_heat_duty_kW, 0);

    const total_cooling = intervals
      .filter(i => i.net_heat_duty_kW < 0)
      .reduce((sum, i) => sum + Math.abs(i.net_heat_duty_kW), 0);

    const total_external_heating = pinch.external_heating_required_kW;
    const total_external_cooling = pinch.external_cooling_required_kW;

    return {
      total_streams: this.unit_streams.length,
      hot_streams: this.unit_streams.filter(s => s.stream_type === 'hot').length,
      cold_streams: this.unit_streams.filter(s => s.stream_type === 'cold').length,
      temperature_range_C: {
        max: result.temperature_range.hot_max,
        min: result.temperature_range.cold_min
      },
      pinch_point: {
        temperature_C: pinch.temperature_C,
        heating_duty_kW: total_external_heating,
        cooling_duty_kW: total_external_cooling
      },
      energy_savings_potential: {
        minimum_heating_kW: total_external_heating,
        minimum_cooling_kW: total_external_cooling,
        targets_met: total_external_heating > 0 || total_external_cooling > 0 ? 'partial' : 'not_calculated'
      },
      intervals_analyzed: intervals.length
    };
  }
}

/**
 * Convenience function for GCC analysis
 * @param {Array} streams - Array of stream objects
 * @param {Object} [options] - Analysis options
 * @param {number} [options.min_temp_approach=10] - Minimum approach temperature
 * @param {boolean} [options.include_utility=true] - Include utility targets
 * @returns {Object} - GCC analysis results
 */
export function analyze_grand_composite(streams, options = {}) {
  const gcc = new GrandCompositeCurve(options);

  streams.forEach(stream => {
    if (stream.direction === 'hot' || stream.direction === undefined) {
      gcc.add_hot_stream(stream);
    }
    if (stream.direction === 'cold') {
      gcc.add_cold_stream(stream);
    }
  });

  return gcc.get_summary();
}

/**
 * Example: Typical refinery distillation service
 * @returns {Object} - Example streams for GCC analysis
 */
export function refinery_distillation_service() {
  return [
    // Hot streams (heat rejection)
    {
      id: 'reboiler_outlet',
      temp_hot_in: 250,
      temp_hot_out: 150,
      Q_dot: 5000, // kW
      direction: 'hot'
    },
    {
      id: 'product_cooler',
      temp_hot_in: 120,
      temp_hot_out: 60,
      Q_dot: 3000,
      direction: 'hot'
    },
    // Cold streams (heat addition)
    {
      id: 'feed_preheater',
      temp_cold_in: 30,
      temp_cold_out: 120,
      Q_dot: 4000,
      direction: 'cold'
    },
    {
      id: 'condensate_heater',
      temp_cold_in: 40,
      temp_cold_out: 150,
      Q_dot: 3500,
      direction: 'cold'
    }
  ];
}

export default {
  GrandCompositeCurve,
  analyze_grand_composite,
  refinery_distillation_service
};