// ChemFlow Studio v10 - Migration Guide
// v9 → v10 migration guide and v8 compatibility information

export const migration_guide = {
  version: '10.0.0',
  target_from: 'v9 (or v8)',
  target_to: 'v10',

  // Philosophy
  philosophy: {
    description: 'ChemFlow Studio v10 is designed to be fully additive - no breaking changes.',
    key_principles: [
      'v8 API names remain functional through the compatibility shim',
      'v9 micro-plugin architecture continues unchanged',
      'All existing tests (77/77) should pass without modification',
      'New modules are added alongside existing ones, never replacing them'
    ]
  },

  // From v9 to v10
  from_v9: {
    header: 'Migrating from ChemFlow Studio v9 to v10',

    // What changes (if any)
    changes: {
      import_paths: {
        description: 'Import paths remain the same. All v9 micro-plugin barrel exports continue to work.',
        example: 'import { psat } from \'../src/plugins/thermo/psat_cryogenic.mjs\'; // Still works'
      },
      test_suite: {
        description: 'The existing 77/77 test suite should pass unchanged. New tests have been added (141 total).',
        run_command: 'node --test tests/chemflow.test.mjs'
      },
      new_modules: {
        description: 'New micro-plugin modules have been added in src/plugins/. These are opt-in.',
        new_modules: [
          'Thermo: psat_cryogenic, nrtl_extended, unifac_full, activity_unified',
          'Units: distillation, flash, absorber, extractor, compressor, multiphase, pump_slurry',
          'Economics: baseline, montecarlo, inflation, working, marR_analysis, scenario_manager, sensitivity_automated, cash_flow_detailed, inflation_advanced, payback_detailed',
          'HEN: pinch, recycle, forbid, combined, water',
          'Optimize: minimize, maximize, nelder, multi-start, de, pareto, dae, step_response, stability_analysis',
          'Plant: builder, evaluator, transient_plant',
          'Server: api, auth, batch',
          'UI: chart, editor, theme',
          'Risk: uc, contours',
          'Compliance: asme_v8, api_510, equipment_sizing_bid, pids_symbolic, capex_astm_d6391, turnkey_costing',
          'Multi-phase: ub5_pbm, wilson_m_activity, uniquac_4param, compressor_multi, absorber_enhanced'
        ]
      }
    },

    // What stays the same
    compatibility: {
      v8_api: 'All v8 API names remain functional through the compatibility shim',
      module_loading: 'v9 micro-plugin model continues into v10',
      test_suite: '77/77 baseline tests preserved and passing',
      cli: 'CLI interface unchanged (ChemFlow_QuickStart.bat menu system)',
      dashboard: 'Dashboard at http://127.0.0.1:3000 still operational'
    },

    // Migration steps
    steps: [
      '1. Run existing test suite to confirm no regressions: node --test tests/chemflow.test.mjs',
      '2. Explore new modules in src/plugins/ directory',
      '3. Try new features: rate-based distillation, regulatory calculations, Monte Carlo economics',
      '4. No code changes needed for existing functionality',
      '5. Review new capabilities in P1-P8 phases',
      '6. Update CI/CD pipeline if using GitHub Actions'
    ]
  },

  // From v8 to v10
  from_v8: {
    header: 'Migrating from ChemFlow Studio v8 to v10',

    notes: 'v9 micro-plugin architecture continues into v10. v8 modules should work unchanged due to compatibility shim.',

    compatibility: {
      v8_to_v9_to_10: 'v8 → v9 → v10 is a continuous micro-plugin refactor. No direct v8 → v10 migration needed.',
      shim_function: 'The compatibility shim in src/index.mjs ensures v8 API names work unchanged',
      module_exports: 'v9 barrel exports continue into v10',
      test_suite_preservation: '77/77 baseline tests carry forward to v10'
    },

    migration_steps: [
      '1. Update to v9-first approach (recommended, as v9 is now v10 foundation)',
      '2. Utilize new micro-plugin barrel exports (same import paths)',
      '3. Benefit from expanded test coverage (77 → 141 tests)',
      '4. Leverage performance improvements from P1',
      '5. Try new regulatory and economic features from P3-P2',
      '6. No direct migration code required for v8 users'
    ]
  },

  // Common migration scenarios
  scenarios: {
    scenario_1: {
      title: 'Existing v9 user adding new features',
      description: 'User has working v9 setup with 77 tests passing. Wants to use new v10 features.',
      steps: [
        '1. Install/or verify v9 is working',
        '2. Add new micro-plugin imports as needed',
        '3. Run test suite: node --test tests/chemflow.test.mjs',
        '4. Try new features (e.g., import { simulate_rate_based_distillation } from \'../src/plugins/units/rate_based_distillation.mjs\';)',
        '5. No breaking changes expected'
      ]
    },

    scenario_2: {
      title: 'v8 user evaluating v10',
      description: 'User on v8 wants to understand migration path to v10.',
      steps: [
        '1. Note that v8 → v9 → v10 is continuous (no breaking changes)',
        '2. Import paths unchanged - same micro-plugin architecture',
        '3. Run existing tests to confirm baseline preservation',
        '4. New modules available alongside v8 functionality',
        '5. Consider upgrading: import paths, new features, 141 tests'
      ]
    }
  }
};

export default migration_guide;