/**
 * ASURA 2.0 / ChemFlow Studio — Unified Module Index
 * Single ESM entry point re-exporting all 18 Wave 1–3 engineering modules,
 * all 10 ASURA 2.0 engineering domains, rigorous MESH distillation/flash,
 * verified NIST/DIPPR domain data, petroleum assay characterization,
 * mixed-domain recycle flowsheet solver, and DWSIM .dwxmz/.xml interop.
 * @license MIT
 */

export * as wongSandler from './eos/wong_sandler.mjs';
export * as autoEOS from './eos/auto_eos_selector.mjs';
export * as iapwsIF97 from './thermo/iapws_if97.mjs';
export * as controllers from './control/controllers.mjs';
export * as dynamics from './dynamics/reactor_transient.mjs';
export * as api521Reach from './compliance/api521_reach.mjs';
export * as sdk from './sdk/embed.mjs';
export * as dimensionalGuard from './units/dimensional_guard.mjs';
export * as pinchWEN from './integration/pinch_wen.mjs';
export * as lcaEngine from './lca/lca_engine.mjs';
export * as monteCarlo from './uq/monte_carlo.mjs';
export * as specialtyUnits from './units_ops/specialty_units.mjs';
export * as selfCalibrate from './calibration/self_calibrate.mjs';
export * as realOptions from './finance/real_options.mjs';
export * as circularEconomy from './circular/circular_economy.mjs';
export * as bioOptimizer from './optimization/bio_optimizer.mjs';
export * as hazopSIL from './safety/hazop_sil.mjs';
export * as selfHealingSolver from './numerics/self_healing_solver.mjs';

// Unified ASURA 2.0 domains, rigorous MESH, assays, recycle solver, DWSIM & CAPE-OPEN interop
export * as domains from './domains/index.mjs';
export * as materials from './domains/materials.mjs';
export * as failureAnalysis from './domains/failure_analysis.mjs';
export * as rigorousMESH from './plugins/units/rigorous_mesh.mjs';
export * as petroleumAssay from './thermo/petroleum_assay.mjs';
export * as verifiedData from './thermo/verified_domain_data.mjs';
export * as flowsheetSolver from './solver/flowsheet_solver.mjs';
export * as dwsimXml from './import/dwsim_xml.mjs';
export * as capeOpen from './interop/cape_open.mjs';
export * as advancedThermo from './thermo/advanced_thermo.mjs';
export * as dynamicFlowsheet from './dynamics/dynamic_flowsheet.mjs';
export * as pressureFlow from './dynamics/pressure_flow.mjs';
export * as reliefBlowdown from './dynamics/relief_blowdown.mjs';
export * as columnHydraulics from './sizing/column_hydraulics.mjs';
export * as hysysXml from './import/hysys_xml.mjs';
export * as capeOpenCom from './interop/cape_open_com.mjs';
export * as dwsimBridge from './interop/dwsim_bridge.mjs';
