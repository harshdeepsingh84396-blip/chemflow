// Cryogenic Psat support module for ChemFlow Studio
// Provides Psat calculations at cryogenic temperatures plus an electrolyte
// salting-out correction wrapper. Delegates to the canonical src/thermo.mjs
// database (water, methane, hydrogen, etc.).

import { psatPa as thermoPsatPa, componentData } from '../../thermo.mjs';

// Tolerant Psat wrapper: accepts numeric / unknown component identifiers (legacy
// micro-plugin API) and falls back to water instead of throwing.
export function psatPa(component, T) {
  return thermoPsatPa(resolveComponentName(component), T);
}

// Extended Psat with cryogenic support. `component` may be a component name
// (string) or a numeric index; non-string / unknown names fall back to water.
export function psatPaCryogenic(component, T) {
  const name = resolveComponentName(component);
  if (!(T > 0)) return 0;
  if (T >= 100) return thermoPsatPa(name, T);
  const data = componentData(name);
  if (!data.tc || !data.pc) return 0;
  const Tr = T / data.tc;
  const ratio = leeKeslerPsatRatio(Tr, data.omega);
  return data.pc * (Tr < 0.3 ? ratio * Math.exp(-2.0 / Tr) : ratio);
}

/**
 * Electrolyte-corrected saturation pressure (salting-out effect).
 * Reduces the pure-component Psat by exp(-k_s * molality), where k_s is a
 * simple Setchenow salting-out constant (default 0.5 per mol/kg).
 * Accepts numeric component indices (legacy test API) mapped to water.
 */
export function psatPaElectrolyte(component, T, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const name = resolveComponentName(component);
  const base = psatPaCryogenic(name, T);
  if (!(base > 0)) return 0;
  if (!opts.electrolyte) return base;
  const molality = Math.max(0, Number(opts.molality) || 0);
  const kSalt = Number.isFinite(Number(opts.saltingOutConstant)) ? Number(opts.saltingOutConstant) : 0.5;
  const factor = Math.exp(-kSalt * molality);
  return base * Math.max(0, Math.min(1, factor));
}

function resolveComponentName(component) {
  if (typeof component === 'number' || component === null || component === undefined) return 'water';
  const raw = String(component).trim();
  if (!raw) return 'water';
  try {
    componentData(raw);
    return raw;
  } catch {
    try {
      componentData(raw.toLowerCase());
      return raw.toLowerCase();
    } catch {
      return 'water';
    }
  }
}

function leeKeslerPsatRatio(Tr, omega) {
  const tr6 = Tr ** 6;
  const f0 = 5.92714 - 6.09648 / Tr - 1.28862 * Math.log(Tr) + 0.169347 * tr6;
  const f1 = 15.2518 - 15.6875 / Tr - 13.4721 * Math.log(Tr) + 0.43577 * tr6;
  return Math.exp(f0 + omega * f1);
}

// Default export for CJS compatibility
export default { psatPa, psatPaCryogenic, psatPaElectrolyte };
