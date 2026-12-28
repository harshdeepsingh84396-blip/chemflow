// ============================================================
// ChemFlow Studio v7–v14 + ASURA 2.0 — Public API Barrel
// Re-exports all core v7/v8 modules synchronously for 100% compatibility
// with cli.mjs, server.mjs, and all 155 baseline tests, plus v9 micro-plugins,
// all 10 ASURA 2.0 domains, rigorous MESH distillation/flash, petroleum assays,
// mixed-domain recycle solver, and DWSIM .dwxmz/.xml interoperability.
// ============================================================

export * from './thermo.mjs';
export * from './units.mjs';
export * from './economics.mjs';
export * from './hen.mjs';
export * from './optimize.mjs';
export * from './plant.mjs';

import * as thermo from './thermo.mjs';
import * as units from './units.mjs';
import * as economics from './economics.mjs';
import * as hen from './hen.mjs';
import * as optimize from './optimize.mjs';
import * as plant from './plant.mjs';
import * as asura2 from './asura2_index.mjs';
import {
  ASURA2_DOMAINS,
  DomainConverter,
  BENCHMARKS,
  VALIDATION_RESULTS,
  ASURA2_CONFIG,
  runExecutableBenchmarks,
} from './domains/index.mjs';

const capeOpen = asura2.capeOpen;

// Surface the advanced-thermo, coupled-dynamics and DWSIM-bridge namespaces on
// the public ChemFlow barrel (also reachable via ChemFlow.asura2.*).
export {
  asura2,
  capeOpen,
  ASURA2_DOMAINS,
  DomainConverter,
  BENCHMARKS,
  VALIDATION_RESULTS,
  ASURA2_CONFIG,
  runExecutableBenchmarks,
};

// v9 micro-plugin lazy loaders (only for modules present in src/plugins/)
export const v9 = {
  thermo: {
    psat: () => import('./plugins/thermo/psat.mjs'),
    nrtl: () => import('./plugins/thermo/nrtl.mjs'),
    unifac: () => import('./plugins/thermo/unifac.mjs'),
    activity: () => import('./plugins/thermo/activity.mjs'),
  },
  units: {
    valve: () => import('./plugins/units/valve.mjs'),
    pump: () => import('./plugins/units/pump.mjs'),
    base: () => import('./plugins/units/base.mjs'),
    distillation: () => import('./plugins/units/distillation.mjs'),
    rigorousMesh: () => import('./plugins/units/rigorous_mesh.mjs'),
    rateBasedDistillation: () => import('./plugins/units/rate_based_distillation.mjs'),
  },
  economics: {
    baseline: () => import('./plugins/economics/baseline.mjs'),
    montecarlo: () => import('./plugins/economics/montecarlo.mjs'),
    inflation: () => import('./plugins/economics/inflation.mjs'),
    working: () => import('./plugins/economics/working.mjs'),
  },
  hen: {
    pinch: () => import('./plugins/hen/pinch.mjs'),
    recycle: () => import('./plugins/hen/recycle.mjs'),
    forbid: () => import('./plugins/hen/forbid.mjs'),
    combined: () => import('./plugins/hen/combined.mjs'),
    water: () => import('./plugins/hen/water.mjs'),
  },
  optimize: {
    minimize: () => import('./plugins/optimize/minimize.mjs'),
    maximize: () => import('./plugins/optimize/maximize.mjs'),
    nelder: () => import('./plugins/optimize/nelder.mjs'),
    multiStart: () => import('./plugins/optimize/multi-start.mjs'),
    de: () => import('./plugins/optimize/de.mjs'),
    pareto: () => import('./plugins/optimize/pareto.mjs'),
  },
  server: {
    api: () => import('./plugins/server/api.mjs'),
    auth: () => import('./plugins/server/auth.mjs'),
    batch: () => import('./plugins/server/batch.mjs'),
  },
};

export const ChemFlow = {
  ...thermo,
  ...units,
  ...economics,
  ...hen,
  ...optimize,
  ...plant,
  v9,
  asura2,
  domains: asura2.domains,
  ASURA2_DOMAINS,
  DomainConverter,
  BENCHMARKS,
  VALIDATION_RESULTS,
  ASURA2_CONFIG,
  runExecutableBenchmarks,
  rigorousMESH: asura2.rigorousMESH,
  petroleumAssay: asura2.petroleumAssay,
  verifiedData: asura2.verifiedData,
  flowsheetSolver: asura2.flowsheetSolver,
  dwsimXml: asura2.dwsimXml,
  capeOpen: asura2.capeOpen,
  dwsimBridge: asura2.dwsimBridge,
  advancedThermo: asura2.advancedThermo,
  dynamicFlowsheet: asura2.dynamicFlowsheet,
  pressureFlow: asura2.pressureFlow,
  reliefBlowdown: asura2.reliefBlowdown,
  columnHydraulics: asura2.columnHydraulics,
  hysysXml: asura2.hysysXml,
  capeOpenCom: asura2.capeOpenCom,
  // FluentAPI entry point: return a runnable model given params
  instance: function(params = {}) {
    const allowed = [
      'thermo', 'units', 'economics', 'hen', 'optimize', 'plant',
      'materials', 'failure_analysis', 'mesh', 'flowsheet', 'assay', 'dwsim',
    ];
    const type = (params.type || 'thermo').toLowerCase();
    if (!allowed.includes(type)) {
      throw new Error(`ChemFlow.instance() type must be one of: ${allowed.join(', ')}. Got: ${type}`);
    }
    return {
      type,
      params,
      run: function() {
        switch (type) {
          case 'plant':
            return plant.evaluateDemoPlant();
          case 'flowsheet':
            return asura2.flowsheetSolver.solveFlowsheet(
              params.flowsheet || asura2.flowsheetSolver.buildMixedDomainPlant(),
              params.options || {},
            );
          case 'mesh':
            return asura2.rigorousMESH.solveRigorousMESH(params.options || params);
          case 'assay':
            return asura2.petroleumAssay.generatePseudoComponents(params.assay || params, params.nCuts || 8);
          case 'dwsim':
            return asura2.dwsimXml.importDWSIM(params.input, params.extHint);
          case 'materials':
            return asura2.materials.calculateSmeltingHeatBalance(params.options || params);
          case 'failure_analysis':
            return asura2.failureAnalysis.calculateCorrosionRate(params.options || params);
          default:
            return { status: 'ready', type, params };
        }
      },
      serialize: function() {
        return JSON.stringify({ type, params });
      },
    };
  },
};

export default ChemFlow;
