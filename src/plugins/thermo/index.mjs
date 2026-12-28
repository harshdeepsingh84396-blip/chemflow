// Thermodynamics module exports for ChemFlow Studio
// This is the index file that maps import paths to plugin modules

// Export core thermodynamics functions
export { 
  R_GAS, 
  COMPONENTS, 
  BUILTIN_COMPONENTS,
  listComponents,
  registerComponent,
  registerPseudoComponents,
  normalizeComposition,
  componentData,
  gasCpJ,
  componentCpKjPerKg,
  mixtureCpKjPerKgK,
  mixtureMw,
  psatPa,
  psatPaCryogenic,
  latentHeatKjPerKg,
  solveCubic,
  PengRobinsonEOS,
  SoaveRK_EOS,
  WilsonActivity,
  UNIQUACActivity,
  selectEOS,
  rachfordRice,
  NRTL_RK_EOS,
  jouleThomsonKPerPa,
  inversionTemperatureK,
  binaryInteractionParameter
} from './thermo.mjs';

// Export NRTL plugin functions
export { nrtlActivityCoefficients } from './plugins/thermo/nrtl.mjs';
export { activityCoeff } from './plugins/thermo/activity.mjs';

// Export UNIFAC plugin functions
export { gamma_UNIFAC } from './plugins/thermo/unifac.mjs';

// Export Psat cryogenic module
export { psatPaCryogenic as psatPaCryogenic } from './plugins/thermo/psat_cryogenic.mjs';

// Export EOS selector
export { selectEOS } from './thermo.mjs';
