// ============================================================
// ChemFlow Studio - Server plugin: relief sizing & blowdown dynamics
// Contract: default export { getRoutes, postRoutes };
//   GET  /api/safety/relief-sizing?service=&massFlow_kg_s=&T_K=&P1_Pa=&P2_Pa=&MW_kg_kmol=&k=&Z=
//   POST /api/safety/relief-sizing  (JSON body)
//   GET  /api/safety/fire-relief?diameter_m=&liquidHeight_m=&latentHeat_J_kg=
//   POST /api/safety/fire-relief
//   GET  /api/dynamics/blowdown?V_m3=&P0_Pa=&T0_K=&orificeArea_m2=&tFinal_s=&dt_s=&P_final_Pa=&Q_fire_W=
//   POST /api/dynamics/blowdown
// Thrown Errors are mapped to HTTP 400 by server.mjs.
// ============================================================

import {
  sizePressureRelief,
  sizeFireCaseRelief,
  simulateVesselBlowdown,
  waterSteamBlowdownState,
} from '../../dynamics/relief_blowdown.mjs';

const RELIEF_NUMERIC_KEYS = [
  'massFlow_kg_s', 'W_lb_hr', 'volFlow_m3_s', 'Q_gpm', 'T_K', 'T_R', 'P1_Pa', 'P1_psia',
  'P2_Pa', 'P2_psia', 'MW_kg_kmol', 'k', 'Z', 'density_kg_m3', 'sg', 'Kd', 'Kb', 'Kc',
  'Kw', 'Kv', 'latentHeat_J_kg', 'liquidFraction', 'vaporMassFraction', 'quality', 'dP_psi',
];

const FIRE_NUMERIC_KEYS = [
  'diameter_m', 'diameter', 'liquidHeight_m', 'liquidHeight', 'coefficient', 'fluxFraction',
  'latentHeat_J_kg', 'sensibleHeatFraction',
];

const BLOWDOWN_NUMERIC_KEYS = [
  'V_m3', 'volume_m3', 'P0_Pa', 'P0', 'T0_K', 'T0', 'MW_kg_kmol', 'MW', 'k', 'gamma', 'Z',
  'orificeArea_m2', 'area_m2', 'Cd', 'P_back_Pa', 'backPressure_Pa', 'P_final_Pa', 'P_final',
  'tFinal_s', 'tFinal', 'dt_s', 'dt', 'Q_fire_W', 'fireHeat_W', 'nSamples',
];

function parseNumericParams(url, keys) {
  const out = {};
  if (!url || typeof url.searchParams?.get !== 'function') return out;
  for (const key of keys) {
    const raw = url.searchParams.get(key);
    if (raw == null || raw === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      throw new Error(`Invalid query parameter ${key}="${raw}": expected a finite number`);
    }
    out[key] = n;
  }
  const service = url.searchParams.get('service') || url.searchParams.get('phase');
  if (service) out.service = service;
  return out;
}

export function reliefQueryOverrides(url) {
  return parseNumericParams(url, RELIEF_NUMERIC_KEYS);
}

export function fireReliefQueryOverrides(url) {
  return parseNumericParams(url, FIRE_NUMERIC_KEYS);
}

export function blowdownQueryOverrides(url) {
  return parseNumericParams(url, BLOWDOWN_NUMERIC_KEYS);
}

export const getRoutes = {
  '/api/safety/relief-sizing': (url) => sizePressureRelief(reliefQueryOverrides(url)),
  '/api/safety/fire-relief': (url) => sizeFireCaseRelief(fireReliefQueryOverrides(url)),
  '/api/dynamics/blowdown': (url) => simulateVesselBlowdown(blowdownQueryOverrides(url)),
  '/api/thermo/steam-blowdown': (url) => {
    const q = parseNumericParams(url, ['P_Pa', 'T_K']);
    return waterSteamBlowdownState(q);
  },
};

export const postRoutes = {
  '/api/safety/relief-sizing': async (body) => sizePressureRelief(body || {}),
  '/api/safety/fire-relief': async (body) => sizeFireCaseRelief(body || {}),
  '/api/dynamics/blowdown': async (body) => simulateVesselBlowdown(body || {}),
  '/api/thermo/steam-blowdown': async (body) => waterSteamBlowdownState(body || {}),
};

export default { getRoutes, postRoutes, reliefQueryOverrides, fireReliefQueryOverrides, blowdownQueryOverrides };
