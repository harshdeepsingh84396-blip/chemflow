// ============================================================
// ChemFlow Studio - Server plugin: pressure-flow dynamic network routes
// Contract: default export { getRoutes, postRoutes };
//   GET  /api/dynamics/pressure-flow?tFinal=&dt=&setpoint_Pa=
//   POST /api/dynamics/pressure-flow  (JSON body overrides)
// Thrown Errors are mapped to HTTP 400 by server.mjs.
// ============================================================

import {
  simulatePressureFlowNetwork,
  PRESSURE_FLOW_DEFAULTS,
} from '../../dynamics/pressure_flow.mjs';

const QUERY_NUMERIC_KEYS = ['tFinal', 'dt', 'maxSubstep_s', 'supplyPressure_Pa', 'sinkPressure_Pa', 'T_K', 'MW_kg_mol'];

function parseQueryNumber(url, key) {
  const raw = url.searchParams.get(key);
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid query parameter ${key}="${raw}": expected a finite number`);
  }
  return n;
}

/**
 * Translate GET query parameters into a pressure-flow config override object.
 * Supported: tFinal, dt, setpoint_Pa (applied to all controllers), plus optional
 * supplyPressure_Pa, sinkPressure_Pa, T_K, MW_kg_mol, maxSubstep_s.
 */
export function queryOverrides(url) {
  if (!url || typeof url.searchParams?.get !== 'function') {
    throw new Error('queryOverrides requires a URL object with searchParams');
  }
  const overrides = {};
  for (const key of QUERY_NUMERIC_KEYS) {
    const n = parseQueryNumber(url, key);
    if (n !== undefined) overrides[key] = n;
  }
  const setpoint = parseQueryNumber(url, 'setpoint_Pa');
  if (setpoint !== undefined) {
    const baseControllers = PRESSURE_FLOW_DEFAULTS.controllers || [];
    overrides.controllers = baseControllers.map((c) => ({ ...c, setpoint_Pa: setpoint }));
  }
  return overrides;
}

export const getRoutes = {
  '/api/dynamics/pressure-flow': (url) => simulatePressureFlowNetwork(queryOverrides(url)),
};

export const postRoutes = {
  '/api/dynamics/pressure-flow': async (body) => simulatePressureFlowNetwork(body || {}),
};

export default { getRoutes, postRoutes };
