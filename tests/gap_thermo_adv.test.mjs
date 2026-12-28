import { test, assert } from 'node:test';
import { pcsaftCompressibility, naturalGasZ, electrolyteActivity, solidLiquidEquilibrium, hydrateEquilibrium, waterSteamIAPWS, ADVANCED_THERMO_MODELS, runAdvancedThermo } from '../src/thermo/advanced_thermo.mjs';

// Helper: round to reasonable precision
function approxEq(a, b, rel = 1e-4) {
  return Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b));
}

const TOL = {
  Z_nearIdeal: 1e-3,    // Z near ideal at low P → should be ~1
  Z_at_10MPa: 0.1,      // significant departure
  hydrate_T_width: 25,  // hydrate T width 270-295 K
};
