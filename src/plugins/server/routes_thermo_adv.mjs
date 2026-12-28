/**
 * src/plugins/server/routes_thermo_adv.mjs
 *
 * Server-side advanced thermodynamics routes.
 *
 * Contract (merged by server.mjs):
 *   GET  /api/thermo/advanced?model=&T=&P=&composition=&ions=&...
 *   POST /api/thermo/advanced  (JSON body { model, T_K, P_Pa, composition, ions, kij, ... })
 *
 * - GET accepts T/P aliases (also T_K/P_Pa) and parses composition/ions strings
 *   ("methane:0.9,ethane:0.1" or JSON) into objects.
 * - POST forwards the entire JSON body as the model payload (all model-specific
 *   fields such as ions, kij, solvent, x_solute, gamma, model options pass through).
 * - Invalid input throws plain Error with a clear message (server maps to HTTP 400).
 *
 * @license MIT
 */

import {
  pcsaftCompressibility,
  naturalGasZ,
  gerg2008Z,
  electrolyteActivity,
  pitzerActivity,
  solidLiquidEquilibrium,
  hydrateEquilibrium,
  waterSteamIAPWS,
  runAdvancedThermo,
  ADVANCED_THERMO_MODELS,
} from '../../thermo/advanced_thermo.mjs';

const NUMERIC_KEYS = ['T', 'P', 'T_K', 'P_Pa', 'kij', 'x_solute', 'gamma', 'molality'];
const PAYLOAD_PASSTHROUGH_KEYS = [
  'composition', 'ions', 'solvent', 'x_solute', 'gamma', 'kij', 'k_ij', 'binaryInteractionParameters',
  'model', 'activityModel', 'T_K', 'P_Pa', 'T', 'P', 'moleFraction', 'molality', 'electrolyte',
];

/**
 * Parse a composition / ions string that may come from URL search params:
 *   JSON object: {"methane":0.9,"ethane":0.05}
 *   comma-separated: methane:0.9,ethane:0.05
 */
export function parseCompositionFromString(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('JSON composition must be an object { name: value }');
      }
      return parsed;
    } catch (err) {
      throw new Error(`composition JSON is invalid: ${err.message}`);
    }
  }
  const obj = {};
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const idx = token.indexOf(':');
    if (idx <= 0 || idx === token.length - 1) {
      throw new Error(`composition entry "${token}" must be formatted name:value`);
    }
    const name = token.slice(0, idx).trim();
    const value = Number(token.slice(idx + 1).trim());
    if (!Number.isFinite(value)) {
      throw new Error(`composition value for "${name}" must be a finite number`);
    }
    obj[name] = value;
  }
  if (Object.keys(obj).length === 0) throw new Error('composition string is empty');
  return obj;
}

function parseNumericParam(searchParams, key) {
  if (!searchParams.has(key)) return undefined;
  const raw = searchParams.get(key);
  if (raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${key} must be a finite number (received "${raw}")`);
  return n;
}

/** Build a model payload from URL query parameters (keeps all model-specific fields). */
export function parseUrlSearchParams(url) {
  if (!url || typeof url.searchParams?.get !== 'function') {
    throw new Error('parseUrlSearchParams requires a URL object with searchParams');
  }
  const sp = url.searchParams;
  const model = sp.get('model') || 'overview';
  const payload = { model };
  for (const key of NUMERIC_KEYS) {
    if (key === 'kij') continue;
    const n = parseNumericParam(sp, key);
    if (n !== undefined) payload[key] = n;
  }
  if (payload.T_K !== undefined && payload.T === undefined) payload.T = payload.T_K;
  if (payload.P_Pa !== undefined && payload.P === undefined) payload.P = payload.P_Pa;
  if (sp.has('composition')) {
    payload.composition = parseCompositionFromString(sp.get('composition'));
  }
  if (sp.has('ions')) {
    payload.ions = parseCompositionFromString(sp.get('ions'));
  }
  if (sp.has('kij')) {
    const parsedKij = parseCompositionFromString(sp.get('kij'));
    if (parsedKij) payload.kij = parsedKij;
  }
  for (const key of ['solvent']) {
    if (sp.has(key)) payload[key] = sp.get(key);
  }
  for (const key of ['x_solute', 'gamma', 'molality']) {
    const n = parseNumericParam(sp, key);
    if (n !== undefined) payload[key] = n;
  }
  if (sp.has('activityModel')) payload.activityModel = sp.get('activityModel');
  if (sp.has('electrolyte')) payload.electrolyte = sp.get('electrolyte') === 'true' || sp.get('electrolyte') === '1';
  return { model, payload };
}

export const getRoutes = {
  '/api/thermo/advanced': (url) => {
    const { model, payload } = parseUrlSearchParams(url);
    try {
      if (model === 'overview') return runAdvancedThermo('overview', payload);
      return runAdvancedThermo(model, payload);
    } catch (err) {
      throw new Error(`advanced thermo GET /api/thermo/advanced: ${err.message}`, { cause: err });
    }
  },
  '/api/thermo/advanced/models': () => ({ count: ADVANCED_THERMO_MODELS.length, models: ADVANCED_THERMO_MODELS }),
};

export const postRoutes = {
  '/api/thermo/advanced': async (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('Request body must be a JSON object for POST /api/thermo/advanced');
    }
    const model = String(body.model || 'overview').trim();
    const payload = {};
    for (const key of PAYLOAD_PASSTHROUGH_KEYS) {
      if (body[key] !== undefined) payload[key] = body[key];
    }
    // Forward any additional model-specific fields (e.g. kijPairs, association options).
    for (const [k, v] of Object.entries(body)) {
      if (k === 'model' || payload[k] !== undefined) continue;
      payload[k] = v;
    }
    if (payload.composition !== undefined && typeof payload.composition === 'string') {
      payload.composition = parseCompositionFromString(payload.composition);
    }
    if (payload.ions !== undefined && typeof payload.ions === 'string') {
      payload.ions = parseCompositionFromString(payload.ions);
    }
    try {
      return runAdvancedThermo(model, payload);
    } catch (err) {
      throw new Error(`advanced thermo POST /api/thermo/advanced: ${err.message}`, { cause: err });
    }
  },
};

// Exported model functions retained for callers that imported them historically.
export {
  pcsaftCompressibility,
  naturalGasZ,
  gerg2008Z,
  electrolyteActivity,
  pitzerActivity,
  solidLiquidEquilibrium,
  hydrateEquilibrium,
  waterSteamIAPWS,
  runAdvancedThermo,
  ADVANCED_THERMO_MODELS,
};

export default { getRoutes, postRoutes };
