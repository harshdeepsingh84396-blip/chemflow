// ============================================================
// ChemFlow Studio — Plugin: Unit Operations Index/Meta
// Zero external dependencies; Node.js built-in only.
// Provides unit operation type definitions and metadata.
// ============================================================

// Unit operation types available in ChemFlow Studio
export const UNIT_OPERATION_TYPES = [
  'heater',
  'cooler',
  'pump',
  'mixer',
  'evaporator',
  'condenser',
  'boiler',
  'distillation_column',
  'crystallizer',
  'dryer',
  'mixer_planetary',
  'centrifuge',
  'crusher',
  'reactor',
  'heat_exchanger',
  'rate_based_distillation',
  'mccabe_thiele',
  'multiphase',
  'pipe_flow',
  'valve',
  'valve_sizing',
];

// Unit operation category definitions
export const UNIT_CATEGORIES = {
  thermal: ['heater', 'cooler', 'boiler', 'evaporator', 'condenser'],
  separation: ['distillation_column', 'crystallizer', 'dryer', 'centrifuge', 'mccabe_thiele'],
  flow: ['pump', 'pipe_flow', 'valve', 'valve_sizing'],
  mixing: ['mixer', 'mixer_planetary'],
  reactor: ['reactor'],
  custom: ['heat_exchanger', 'rate_based_distillation', 'multiphase'],
};

// Unit operation default parameters
export const UNIT_DEFAULTS = {
  heater: { inlet_temp_K: 300, outlet_temp_K: 350, heat_duty_kW: 1000 },
  cooler: { inlet_temp_K: 350, outlet_temp_K: 300, cooling_duty_kW: 1000 },
  pump: { flow_rate_m3_s: 0.001, head_m: 50, efficiency: 0.8 },
  mixer: { flow_rate_m3_s: 0.001, power_number: 0.5, impeller_diam_m: 0.1 },
  reactor: { volume_m3: 1, residence_time_s: 3600, inlet_temp_K: 350 },
  distillation_column: { n_stages: 15, reflux_ratio: 2.0, feed_stage: 8 },
  heat_exchanger: { area_m2: 50, U_kW_m2K: 500, approach_temp_K: 10 },
};

// Export named exports matching common import patterns
export { UNIT_OPERATION_TYPES, UNIT_CATEGORIES, UNIT_DEFAULTS };