/**
 * @license MIT
 * Copyright (c) 2026 ChemFlow / ASURA 2.0 Contributors
 *
 * CAPE-OPEN v1.1 / v1.2 Interoperability Layer (Pure Node.js ESM, zero dependencies)
 *
 * Implements:
 * - CapeIdentification (ICapeIdentification)
 * - CapeThermoMaterialObject (ICapeThermoMaterialObject)
 * - CapeThermoPropertyPackage (PR, SRK, NRTL-RK, UNIFAC, ideal; TP, PH, BubblePoint, DewPoint)
 * - CapeUnitPort & CapeUnitOperation (heater, cooler, pump, mixer, flash, cstr, distillation, compressor, valve)
 * - CapeOpenRegistry (deterministic CLSIDs, JSON + XML manifest, JSON-RPC 2.0 handler, HTTP plugin bridge)
 */

import { createHash } from 'node:crypto';
import {
  R_GAS,
  COMPONENTS,
  listComponents,
  componentData,
  normalizeComposition,
  gasCpJ,
  componentCpKjPerKg,
  mixtureCpKjPerKgK,
  mixtureMw,
  psatPa,
  latentHeatKjPerKg,
  PengRobinsonEOS,
  SoaveRK_EOS,
  NRTL_RK_EOS,
} from '../thermo.mjs';
import { computeNRTLGamma } from '../plugins/thermo/nrtl.mjs';
import { unifacActivityCoefficients, UNIFAC_COMPONENT_GROUPS } from '../plugins/thermo/unifac.mjs';
import {
  computeKValues,
  liquidEnthalpyKjPerMol,
  vaporEnthalpyKjPerMol,
  rigorousBubblePoint,
  rigorousDewPoint,
  rigorousPTFlash,
  rigorousPHFlash,
  solveRigorousMESH,
} from '../plugins/units/rigorous_mesh.mjs';
import { isentropicCompression, multistageCompression } from '../plugins/units/compressor.mjs';
import { sizeLiquidCv, sizeGasCv } from '../plugins/units/valve_sizing.mjs';

export const CAPE_OPEN_SPEC_VERSION = '1.1/1.2';
export const SUPPORTED_THERMO_MODELS = Object.freeze(['PR', 'SRK', 'NRTL-RK', 'UNIFAC', 'ideal']);
export const SUPPORTED_UNIT_TYPES = Object.freeze([
  'heater',
  'cooler',
  'pump',
  'mixer',
  'flash',
  'cstr',
  'distillation',
  'compressor',
  'valve',
]);

export const CAPE_OPEN_RPC_METHODS = Object.freeze([
  'cape.manifest',
  'ICapeIdentification.GetComponentName',
  'ICapeIdentification.GetComponentDescription',
  'ICapeThermo.GetCompoundList',
  'ICapeThermo.GetCompoundConstant',
  'ICapeThermo.GetTDependentProperty',
  'ICapeThermo.CalcSinglePhaseProp',
  'ICapeThermo.CalcTwoPhaseProp',
  'ICapeThermo.CalcEquilibrium',
  'ICapeUnit.GetPorts',
  'ICapeUnit.GetParameters',
  'ICapeUnit.Validate',
  'ICapeUnit.Calculate',
  'ICapeUnit.ProduceReport',
]);

export const CAPE_OPEN_JSONRPC_ERRORS = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
});

const T_REF_K = 298.15;
const P_REF_PA = 101325;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampK = (v, fallback) => (Number.isFinite(v) && v > 0 ? clamp(v, 1e-12, 1e12) : Math.max(1e-12, fallback));

class CapeRpcError extends Error {
  constructor(code, message, data = undefined) {
    super(message);
    this.name = 'CapeRpcError';
    this.code = code;
    this.data = data;
  }
}

/**
 * Generate a deterministic UUID/CLSID from a stable seed string using SHA-256.
 * @param {string} seed
 * @returns {string} Canonical UUID formatted as xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 */
export function deterministicClsid(seed) {
  const hex = createHash('sha256').update(`chemflow:cape-open:${String(seed)}`).digest('hex');
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `5${hex.slice(13, 16)}`; // UUID v5 version nibble
  const variantNibble = ['8', '9', 'a', 'b'][parseInt(hex[16], 16) % 4];
  const p4 = `${variantNibble}${hex.slice(17, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeModelName(model = 'PR') {
  const raw = String(model || 'PR').trim();
  const up = raw.toUpperCase();
  if (up === 'PR' || up === 'PENG-ROBINSON' || up === 'PENG_ROBINSON') return 'PR';
  if (up === 'SRK' || up === 'SOAVE-RK' || up === 'SOAVE_RK') return 'SRK';
  if (up === 'NRTL-RK' || up === 'NRTL_RK' || up === 'NRTL') return 'NRTL-RK';
  if (up === 'UNIFAC') return 'UNIFAC';
  if (up === 'IDEAL' || up === 'RAOULT') return 'ideal';
  throw new CapeRpcError(
    CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
    `Unknown thermo package "${model}". Supported: ${SUPPORTED_THERMO_MODELS.join(', ')}`
  );
}

function normalizeUnitType(unitType) {
  const raw = String(unitType || '').trim().toLowerCase();
  if (SUPPORTED_UNIT_TYPES.includes(raw)) return raw;
  throw new CapeRpcError(
    CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
    `Unknown unitType "${unitType}". Supported: ${SUPPORTED_UNIT_TYPES.join(', ')}`
  );
}

function toStringArray(val, fieldName) {
  if (typeof val === 'string' && val.trim().length > 0) return [val.trim()];
  if (Array.isArray(val) && val.length > 0 && val.every((v) => typeof v === 'string' && v.trim().length > 0)) {
    return val.map((v) => v.trim());
  }
  throw new CapeRpcError(
    CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
    `Invalid or missing "${fieldName}": expected a non-empty string or string[]`
  );
}

function validateKnownCompounds(compIds) {
  for (const c of compIds) {
    try {
      componentData(c);
    } catch {
      throw new CapeRpcError(
        CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
        `Unknown compound "${c}"`
      );
    }
  }
}

function poyntingFactor(comp, T_K, P_Pa, pSat) {
  const d = componentData(comp);
  const Zc = Math.max(0.20, 0.29056 - 0.08775 * d.omega);
  const Tr = clamp(T_K / d.tc, 0.2, 0.99);
  const vL = ((Zc * R_GAS * d.tc) / d.pc) * (Zc ** ((1 - Tr) ** (2 / 7)));
  return Math.exp(clamp((vL * (P_Pa - pSat)) / (R_GAS * T_K), -5, 5));
}

function rackettMolarVolume(comp, T_K) {
  const d = componentData(comp);
  const Zc = Math.max(0.20, 0.29056 - 0.08775 * d.omega);
  const Tr = clamp(T_K / d.tc, 0.2, 0.98);
  return ((Zc * R_GAS * d.tc) / d.pc) * (Zc ** ((1 - Tr) ** (2 / 7)));
}

function srkFugacityCoeffs(eos, Z) {
  const out = {};
  const logTerm = Math.log(1 + eos.B / Math.max(Z, 1e-12));
  const aOverB = eos.A / Math.max(eos.B, 1e-12);
  for (const i of eos.components) {
    let sumAj = 0;
    for (const j of eos.components) sumAj += eos.composition[j] * Math.sqrt(eos.ai[i] * eos.ai[j]);
    const biOverB = eos.bi[i] / eos.b;
    const lnPhi =
      biOverB * (Z - 1) -
      Math.log(Math.max(Z - eos.B, 1e-12)) -
      aOverB * (2 * (sumAj / eos.a) - biOverB) * logTerm;
    out[i] = Math.exp(clamp(lnPhi, -30, 30));
  }
  return out;
}

function vaporFugacityPR(comps, yNorm, T_K, P_Pa) {
  try {
    const eosV = new PengRobinsonEOS(yNorm, T_K, P_Pa);
    return eosV.fugacityCoefficients(eosV.Zv);
  } catch {
    return Object.fromEntries(comps.map((c) => [c, 1.0]));
  }
}

function computeUnifacKValues(comps, xNorm, yNorm, T_K, P_Pa, customGroups = null) {
  let gamma;
  try {
    gamma = unifacActivityCoefficients(xNorm, T_K, customGroups).gamma;
  } catch (err) {
    throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, err.message);
  }
  const phiV = vaporFugacityPR(comps, yNorm, T_K, P_Pa);
  const K = {};
  for (const c of comps) {
    const psat = psatPa(c, T_K);
    const pv = Number.isFinite(phiV[c]) && phiV[c] > 0.05 ? phiV[c] : 1.0;
    K[c] = clampK((gamma[c] * psat * poyntingFactor(c, T_K, P_Pa, psat)) / (pv * P_Pa), psat / P_Pa);
  }
  return K;
}

function normVec(components, obj) {
  const out = {};
  let s = 0;
  for (const c of components) {
    const v = Math.max(0, Number.isFinite(obj?.[c]) ? obj[c] : 0);
    out[c] = v;
    s += v;
  }
  const scale = s > 0 ? 1 / s : 1 / Math.max(1, components.length);
  for (const c of components) out[c] = s > 0 ? out[c] * scale : scale;
  return out;
}

function solveRachfordRiceLocal(comps, z, K) {
  const g = (beta) => comps.reduce((s, c) => s + (z[c] * (K[c] - 1)) / (1 + beta * (K[c] - 1)), 0);
  if (g(0) <= 0) return { beta: 0, phase: 'liquid' };
  if (g(1) >= 0) return { beta: 1, phase: 'vapor' };
  let lo = 0;
  let hi = 1;
  let mid = 0.5;
  for (let i = 0; i < 80; i++) {
    mid = 0.5 * (lo + hi);
    const gm = g(mid);
    if (Math.abs(gm) < 1e-12 || hi - lo < 1e-12) break;
    if (gm > 0) lo = mid;
    else hi = mid;
  }
  return { beta: mid, phase: 'two-phase' };
}

function solveBracketedRoot({ lo, hi, evalFn, tol = 1e-6, maxIter = 80, expand = false, tolWidth = 1e-7 }) {
  let rLo = evalFn(lo);
  let rHi = evalFn(hi);
  if (expand) {
    for (let e = 0; e < 12 && rLo.f > 0; e++) {
      lo = Math.max(30, lo - 40);
      rLo = evalFn(lo);
    }
    for (let e = 0; e < 12 && rHi.f < 0; e++) {
      hi = Math.min(1500, hi + 50);
      rHi = evalFn(hi);
    }
  }
  let x = 0.5 * (lo + hi);
  let best = evalFn(x);
  let iter = 0;
  let converged = false;
  for (iter = 1; iter <= maxIter; iter++) {
    if (Math.abs(best.f) < tol || Math.abs(hi - lo) < tolWidth) {
      converged = true;
      break;
    }
    let next = 0.5 * (lo + hi);
    if (Math.abs(rHi.f - rLo.f) > 1e-12) {
      const tSec = lo - (rLo.f * (hi - lo)) / (rHi.f - rLo.f);
      if (tSec > lo + 0.05 * (hi - lo) && tSec < hi - 0.05 * (hi - lo)) next = tSec;
    }
    x = next;
    best = evalFn(x);
    if (best.f < 0) {
      lo = x;
      rLo = best;
    } else {
      hi = x;
      rHi = best;
    }
  }
  return { x, best, iterations: iter, converged };
}

function unifacPTFlash({ components, z, T_K, P_Pa, customGroups = null, maxIter = 80, tol = 1e-8 }) {
  const comps = components?.length ? components : Object.keys(z);
  const zNorm = normVec(comps, z);
  let K = computeUnifacKValues(comps, zNorm, zNorm, T_K, P_Pa, customGroups);
  let x = { ...zNorm };
  let y = { ...zNorm };
  let V = 0;
  let phase = 'liquid';
  let maxResidual = Infinity;
  let converged = false;
  let iter = 0;

  for (iter = 1; iter <= maxIter; iter++) {
    const Knew = computeUnifacKValues(comps, x, y, T_K, P_Pa, customGroups);
    const rr = solveRachfordRiceLocal(comps, zNorm, Knew);
    V = rr.beta;
    phase = rr.phase;
    const xNew = {};
    const yNew = {};
    for (const c of comps) {
      if (phase === 'liquid') {
        xNew[c] = zNorm[c];
        yNew[c] = Knew[c] * zNorm[c];
      } else if (phase === 'vapor') {
        yNew[c] = zNorm[c];
        xNew[c] = zNorm[c] / Math.max(Knew[c], 1e-12);
      } else {
        xNew[c] = zNorm[c] / (1 + V * (Knew[c] - 1));
        yNew[c] = Knew[c] * xNew[c];
      }
    }
    const xNext = normVec(comps, xNew);
    const yNext = normVec(comps, yNew);
    maxResidual = 0;
    for (const c of comps) {
      const rK = Math.abs(Math.log(Math.max(Knew[c], 1e-12) / Math.max(K[c], 1e-12)));
      maxResidual = Math.max(maxResidual, rK, Math.abs(xNext[c] - x[c]), Math.abs(yNext[c] - y[c]));
    }
    K = Knew;
    x = xNext;
    y = yNext;
    if (maxResidual < tol) {
      converged = true;
      break;
    }
  }
  return { phase, V, L: 1 - V, x, y, K, T_K, P_Pa, iterations: iter, converged, maxResidual, model: 'UNIFAC' };
}

function unifacSaturationPoint({ isBubble, components, fixed, P_Pa, customGroups = null, T_guess = null, maxIter = 80, tol = 1e-7 }) {
  const comps = components?.length ? components : Object.keys(fixed);
  const fNorm = normVec(comps, fixed);
  const pFactor = clamp(P_Pa / P_REF_PA, 0.01, 100) ** 0.08;
  const T0 = T_guess && Number.isFinite(T_guess)
    ? T_guess
    : clamp(comps.reduce((s, c) => s + (fNorm[c] || 0) * componentData(c).tb * pFactor, 0), 50, 1200);
  const other = { ...fNorm };

  const evalFn = (T) => {
    let K = {};
    let sum = 1;
    for (let k = 0; k < 4; k++) {
      K = computeUnifacKValues(comps, isBubble ? fNorm : other, isBubble ? other : fNorm, T, P_Pa, customGroups);
      sum = 0;
      const upd = {};
      for (const c of comps) {
        upd[c] = isBubble ? K[c] * fNorm[c] : fNorm[c] / Math.max(K[c], 1e-12);
        sum += upd[c];
      }
      if (sum > 0) for (const c of comps) other[c] = upd[c] / sum;
      if (Math.abs(sum - 1) < 1e-9) break;
    }
    return { f: isBubble ? sum - 1 : 1 - sum, K, sum };
  };

  const { x: T_K, best, iterations, converged } = solveBracketedRoot({
    lo: Math.max(50, T0 - 40),
    hi: Math.min(1200, T0 + 40),
    evalFn,
    tol,
    maxIter,
    expand: true,
  });
  const otherFinal = {};
  for (const c of comps) {
    otherFinal[c] = (isBubble ? best.K[c] * fNorm[c] : fNorm[c] / Math.max(best.K[c], 1e-12)) / (best.sum || 1);
  }
  return isBubble
    ? { T_K, x: fNorm, y: otherFinal, K: best.K, sumKX: best.sum, iterations, converged, model: 'UNIFAC' }
    : { T_K, x: otherFinal, y: fNorm, K: best.K, sumYK: best.sum, iterations, converged, model: 'UNIFAC' };
}

function unifacPHFlash({ components, z, H_target_kJ_mol, P_Pa, customGroups = null, T_lo = 150, T_hi = 700, tol = 1e-5, maxIter = 80 }) {
  const comps = components?.length ? components : Object.keys(z);
  const zNorm = normVec(comps, z);
  const evalFn = (T) => {
    const flash = unifacPTFlash({ components: comps, z: zNorm, T_K: T, P_Pa, customGroups });
    const H = flash.L * liquidEnthalpyKjPerMol(comps, flash.x, T) + flash.V * vaporEnthalpyKjPerMol(comps, flash.y, T);
    return { f: H - H_target_kJ_mol, H, flash };
  };
  const { best, iterations, converged } = solveBracketedRoot({ lo: T_lo, hi: T_hi, evalFn, tol, maxIter, tolWidth: 1e-6 });
  return { ...best.flash, H_kJ_mol: best.H, H_target_kJ_mol, H_error_kJ_mol: best.f, iterations, converged };
}

// ============================================================================
// 1. CapeIdentification (ICapeIdentification)
// ============================================================================

export class CapeIdentification {
  constructor(options = {}) {
    const name = typeof options.name === 'string' && options.name.trim()
      ? options.name.trim()
      : 'ChemFlow.CapeComponent';
    this.name = name;
    this.description = typeof options.description === 'string'
      ? options.description
      : `${name} CAPE-OPEN Component`;
    this.version = typeof options.version === 'string' ? options.version : '1.1';
    this.componentVersion = typeof options.componentVersion === 'string' ? options.componentVersion : '1.0.0';
    this.clsid = typeof options.clsid === 'string' && options.clsid.trim()
      ? options.clsid.trim()
      : deterministicClsid(`${name}:${this.version}`);
  }

  GetComponentName() {
    return this.name;
  }

  GetComponentDescription() {
    return this.description;
  }

  SetComponentName(name) {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Component name must be a non-empty string');
    }
    this.name = name.trim();
    return this.name;
  }

  SetComponentDescription(description) {
    if (typeof description !== 'string') {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Component description must be a string');
    }
    this.description = description;
    return this.description;
  }

  toJSON() {
    return {
      name: this.name,
      description: this.description,
      version: this.version,
      clsid: this.clsid,
      componentVersion: this.componentVersion,
    };
  }
}

// ============================================================================
// 2. CapeThermoMaterialObject (ICapeThermoMaterialObject)
// ============================================================================

export class CapeThermoMaterialObject {
  constructor(state = {}) {
    if (state instanceof CapeThermoMaterialObject) {
      const snap = state.toJSON();
      this.T_K = snap.T_K;
      this.P_Pa = snap.P_Pa;
      this.compounds = [...snap.compounds];
      this.moleFractions = { ...snap.moleFractions };
      this.totalMolFlow_mol_s = snap.totalMolFlow_mol_s;
      this.phases = JSON.parse(JSON.stringify(snap.phases));
      return;
    }

    const rawT = state.T_K ?? state.temperature;
    const rawP = state.P_Pa ?? state.pressure;
    this.T_K = Number.isFinite(Number(rawT)) && Number(rawT) > 0 ? Number(rawT) : T_REF_K;
    this.P_Pa = Number.isFinite(Number(rawP)) && Number(rawP) > 0 ? Number(rawP) : P_REF_PA;

    const rawComp = state.moleFractions ?? state.composition ?? state.comp ?? {};
    const compInput = {};
    let hasPositive = false;
    if (rawComp && typeof rawComp === 'object' && !Array.isArray(rawComp)) {
      for (const [k, v] of Object.entries(rawComp)) {
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0) {
          throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid mole fraction for "${k}": ${v}`);
        }
        compInput[k] = num;
        if (num > 0) hasPositive = true;
      }
    }

    if (Array.isArray(state.compounds) && state.compounds.length > 0) {
      this.compounds = state.compounds.map((c) => String(c));
    } else {
      this.compounds = Object.keys(compInput);
    }

    if (this.compounds.length > 0) {
      validateKnownCompounds(this.compounds);
      if (hasPositive) {
        const norm = normalizeComposition(
          Object.fromEntries(this.compounds.map((c) => [c, compInput[c] ?? 0]))
        );
        this.moleFractions = norm;
      } else if (Array.isArray(state.moleFractions) && state.moleFractions.length === this.compounds.length) {
        const map = {};
        this.compounds.forEach((c, idx) => { map[c] = Number(state.moleFractions[idx]) || 0; });
        this.moleFractions = normalizeComposition(map);
      } else {
        this.moleFractions = Object.fromEntries(this.compounds.map((c) => [c, 0]));
      }
    } else {
      this.moleFractions = {};
    }

    const rawMolFlow = state.totalMolFlow_mol_s ?? state.m_dot_mol_s ?? state.totalFlow;
    if (rawMolFlow !== undefined && rawMolFlow !== null) {
      const f = Number(rawMolFlow);
      if (!Number.isFinite(f) || f < 0) {
        throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid molar flow: ${rawMolFlow}`);
      }
      this.totalMolFlow_mol_s = f;
    } else if (state.m_dot_kg_s !== undefined && state.m_dot_kg_s !== null && this.compounds.length > 0 && hasPositive) {
      const m = Number(state.m_dot_kg_s);
      if (!Number.isFinite(m) || m < 0) {
        throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid mass flow: ${state.m_dot_kg_s}`);
      }
      const mw = mixtureMw(this.moleFractions);
      this.totalMolFlow_mol_s = (m * 1000) / Math.max(mw, 1e-6);
    } else {
      this.totalMolFlow_mol_s = this.compounds.length > 0 ? 1.0 : 0.0;
    }

    this.phases = state.phases && typeof state.phases === 'object'
      ? JSON.parse(JSON.stringify(state.phases))
      : {
          overall: {
            T_K: this.T_K,
            P_Pa: this.P_Pa,
            moleFractions: { ...this.moleFractions },
            molFlow_mol_s: this.totalMolFlow_mol_s,
          },
          vaporFraction: 0,
        };
  }

  static from(input) {
    return input instanceof CapeThermoMaterialObject ? input : new CapeThermoMaterialObject(input || {});
  }

  GetListOfCompounds() {
    return [...this.compounds];
  }

  GetOverallComposition() {
    return { ...this.moleFractions };
  }

  _activeMoleFractions(phase = 'overall') {
    const ph = String(phase || 'overall').toLowerCase();
    if (ph === 'overall') return this.moleFractions;
    if (this.phases?.[ph]?.moleFractions) return this.phases[ph].moleFractions;
    return this.moleFractions;
  }

  GetProp(property, phase = 'overall', compIds = null, basis = 'mole') {
    const prop = String(property || '').trim().toLowerCase();
    const ph = String(phase || 'overall').toLowerCase();
    const ids = Array.isArray(compIds) && compIds.length > 0 ? compIds : this.compounds;
    const xMap = this._activeMoleFractions(ph);

    switch (prop) {
      case 'temperature':
      case 't':
      case 't_k':
        return this.phases?.[ph]?.T_K ?? this.T_K;
      case 'pressure':
      case 'p':
      case 'p_pa':
        return this.phases?.[ph]?.P_Pa ?? this.P_Pa;
      case 'totalflow':
      case 'totalmolflow':
      case 'totalmolflow_mol_s':
      case 'flow': {
        const molFlow = ph === 'overall'
          ? this.totalMolFlow_mol_s
          : (this.phases?.[ph]?.molFlow_mol_s ?? this.totalMolFlow_mol_s);
        if (String(basis || 'mole').toLowerCase() === 'mass') {
          const mw = Object.keys(xMap).length > 0 ? mixtureMw(xMap) : 18.015;
          return (molFlow * mw) / 1000;
        }
        return molFlow;
      }
      case 'massflow':
      case 'm_dot_kg_s': {
        const molFlow = ph === 'overall'
          ? this.totalMolFlow_mol_s
          : (this.phases?.[ph]?.molFlow_mol_s ?? this.totalMolFlow_mol_s);
        const mw = Object.keys(xMap).length > 0 ? mixtureMw(xMap) : 18.015;
        return (molFlow * mw) / 1000;
      }
      case 'fraction':
      case 'molefraction':
      case 'molefractions':
      case 'composition': {
        if (String(basis || 'mole').toLowerCase() === 'map') return { ...xMap };
        return ids.map((c) => xMap[c] ?? 0);
      }
      case 'phasefraction':
      case 'vaporfraction': {
        if (ph === 'vapor' || ph === 'gas') return this.phases?.vaporFraction ?? 0;
        if (ph === 'liquid') return 1 - (this.phases?.vaporFraction ?? 0);
        return this.phases?.vaporFraction ?? 0;
      }
      case 'molecularweight':
      case 'mw':
        return Object.keys(xMap).length > 0 ? mixtureMw(xMap) : 0;
      case 'enthalpy':
      case 'enthalpy_kj_mol': {
        if (Object.keys(xMap).length === 0) return 0;
        if (ph === 'vapor' || ph === 'gas') return vaporEnthalpyKjPerMol(ids, xMap, this.T_K);
        if (ph === 'liquid') return liquidEnthalpyKjPerMol(ids, xMap, this.T_K);
        const vf = this.phases?.vaporFraction ?? 0;
        const xL = this.phases?.liquid?.moleFractions ?? xMap;
        const yV = this.phases?.vapor?.moleFractions ?? xMap;
        return (1 - vf) * liquidEnthalpyKjPerMol(ids, xL, this.T_K) + vf * vaporEnthalpyKjPerMol(ids, yV, this.T_K);
      }
      case 'phases':
        return JSON.parse(JSON.stringify(this.phases));
      default:
        throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Unsupported material property "${property}"`);
    }
  }

  SetProp(property, phaseOrValue, compIds = null, basis = 'mole', values = null) {
    const prop = String(property || '').trim().toLowerCase();
    // Support both (prop, val) and CAPE-OPEN (prop, phase, compIds, basis, values)
    const isShortForm = compIds === null && values === null && (
      typeof phaseOrValue === 'number' ||
      Array.isArray(phaseOrValue) ||
      (phaseOrValue && typeof phaseOrValue === 'object')
    );
    const phase = isShortForm ? 'overall' : String(phaseOrValue || 'overall').toLowerCase();
    const val = isShortForm ? phaseOrValue : values;

    switch (prop) {
      case 'temperature':
      case 't':
      case 't_k': {
        const T = Array.isArray(val) ? Number(val[0]) : Number(val);
        if (!Number.isFinite(T) || T <= 0) {
          throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid temperature: ${val}`);
        }
        this.T_K = T;
        if (!this.phases[phase]) this.phases[phase] = {};
        this.phases[phase].T_K = T;
        return T;
      }
      case 'pressure':
      case 'p':
      case 'p_pa': {
        const P = Array.isArray(val) ? Number(val[0]) : Number(val);
        if (!Number.isFinite(P) || P <= 0) {
          throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid pressure: ${val}`);
        }
        this.P_Pa = P;
        if (!this.phases[phase]) this.phases[phase] = {};
        this.phases[phase].P_Pa = P;
        return P;
      }
      case 'totalflow':
      case 'totalmolflow':
      case 'totalmolflow_mol_s':
      case 'flow': {
        const f = Array.isArray(val) ? Number(val[0]) : Number(val);
        if (!Number.isFinite(f) || f < 0) {
          throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid total molar flow: ${val}`);
        }
        if (phase === 'overall') this.totalMolFlow_mol_s = f;
        if (!this.phases[phase]) this.phases[phase] = {};
        this.phases[phase].molFlow_mol_s = f;
        return f;
      }
      case 'fraction':
      case 'molefraction':
      case 'molefractions':
      case 'composition': {
        let compObj = {};
        if (Array.isArray(val)) {
          const ids = Array.isArray(compIds) && compIds.length > 0 ? compIds : this.compounds;
          if (ids.length !== val.length) {
            throw new CapeRpcError(
              CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
              'Composition array length must match compound list length'
            );
          }
          ids.forEach((c, idx) => { compObj[c] = Number(val[idx]); });
        } else if (val && typeof val === 'object') {
          compObj = { ...val };
        } else {
          throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Composition value must be an object or array');
        }
        const keys = Object.keys(compObj);
        validateKnownCompounds(keys);
        const normalized = normalizeComposition(compObj);
        if (phase === 'overall') {
          this.compounds = Object.keys(normalized);
          this.moleFractions = normalized;
        }
        if (!this.phases[phase]) this.phases[phase] = {};
        this.phases[phase].moleFractions = { ...normalized };
        return normalized;
      }
      default:
        throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Unsupported material property "${property}"`);
    }
  }

  toJSON() {
    const mw = this.compounds.length > 0 && Object.values(this.moleFractions).some((v) => v > 0)
      ? mixtureMw(this.moleFractions)
      : 0;
    return {
      T_K: this.T_K,
      P_Pa: this.P_Pa,
      compounds: [...this.compounds],
      moleFractions: { ...this.moleFractions },
      totalMolFlow_mol_s: this.totalMolFlow_mol_s,
      massFlow_kg_s: (this.totalMolFlow_mol_s * mw) / 1000,
      phases: JSON.parse(JSON.stringify(this.phases)),
    };
  }
}

// ============================================================================
// 3. CapeThermoPropertyPackage (ICapeThermoCompounds / PropertyRoutine / Equilibrium)
// ============================================================================

const CONSTANT_PROP_MAP = {
  molecularweight: (d) => d.mw,
  mw: (d) => d.mw,
  criticaltemperature: (d) => d.tc,
  tc: (d) => d.tc,
  criticalpressure: (d) => d.pc,
  pc: (d) => d.pc,
  acentricfactor: (d) => d.omega,
  omega: (d) => d.omega,
  normalboilingpoint: (d) => d.tb,
  tb: (d) => d.tb,
  heatofvaporizationattb: (d) => d.hvapTb,
  hvaptb: (d) => d.hvapTb,
  liquidheatcapacity: (d) => d.liquidCp,
  liquidcp: (d) => d.liquidCp,
  idealgasheatcapacity: (d) => d.cpIg,
  cpig: (d) => d.cpIg,
};

export class CapeThermoPropertyPackage extends CapeIdentification {
  constructor(options = {}) {
    const model = normalizeModelName(options.model || 'PR');
    super({
      name: options.name || `ChemFlow.${model}`,
      description: options.description || `ChemFlow CAPE-OPEN v1.1/1.2 Thermo Property Package (${model})`,
      version: options.version || '1.1',
      componentVersion: options.componentVersion || '1.0.0',
      clsid: options.clsid || deterministicClsid(`thermo:${model}`),
    });
    this.model = model;
    this.customCompounds = Array.isArray(options.compounds) ? [...options.compounds] : null;
    if (this.customCompounds) validateKnownCompounds(this.customCompounds);
    this.customNRTLParams = options.customNRTLParams || null;
    this.customUNIFACGroups = options.customUNIFACGroups || null;
    this.ions = options.ions || null;
  }

  GetCompoundList() {
    if (this.customCompounds) return [...this.customCompounds];
    return listComponents();
  }

  GetCompoundConstant(props, compIds) {
    const propList = toStringArray(props, 'props');
    const ids = toStringArray(compIds, 'compIds');
    validateKnownCompounds(ids);

    const out = {};
    for (const p of propList) {
      const fn = CONSTANT_PROP_MAP[p.toLowerCase()];
      if (!fn) {
        throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Unknown constant property "${p}"`);
      }
      const perComp = {};
      for (const c of ids) perComp[c] = fn(componentData(c));
      out[p] = perComp;
    }
    return out;
  }

  GetTDependentProperty(props, T_K, compIds) {
    const propList = toStringArray(props, 'props');
    const T = Number(T_K);
    if (!Number.isFinite(T) || T <= 0) {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid temperature T_K: ${T_K}`);
    }
    const ids = toStringArray(compIds, 'compIds');
    validateKnownCompounds(ids);

    const out = {};
    for (const p of propList) {
      const key = p.toLowerCase();
      const perComp = {};
      for (const c of ids) {
        const d = componentData(c);
        switch (key) {
          case 'vaporpressure':
          case 'psat':
          case 'psatpa':
            perComp[c] = psatPa(c, T);
            break;
          case 'heatofvaporization':
          case 'enthalpyofvaporization':
          case 'latentheat':
          case 'hvap':
            perComp[c] = (latentHeatKjPerKg(c, T) * d.mw) / 1000; // kJ/mol
            break;
          case 'heatofvaporizationmass':
          case 'hvap_kj_kg':
            perComp[c] = latentHeatKjPerKg(c, T); // kJ/kg
            break;
          case 'idealgasheatcapacity':
          case 'gascp':
          case 'cpig':
            perComp[c] = gasCpJ(c, T); // J/(mol K)
            break;
          case 'liquidheatcapacity':
          case 'liquidcp':
            perComp[c] = componentCpKjPerKg(c, T, 'liquid') * d.mw; // J/(mol K)
            break;
          case 'liquiddensity':
          case 'molarliquiddensity': {
            const vL = rackettMolarVolume(c, T);
            perComp[c] = key === 'liquiddensity' ? (d.mw / 1000) / vL : 1 / vL;
            break;
          }
          default:
            throw new CapeRpcError(
              CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
              `Unknown T-dependent property "${p}"`
            );
        }
      }
      out[p] = perComp;
    }
    return out;
  }

  _extractMaterial(material) {
    const mat = CapeThermoMaterialObject.from(material);
    if (mat.compounds.length === 0) {
      throw new CapeRpcError(
        CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
        'Material object has no compounds/composition'
      );
    }
    validateKnownCompounds(mat.compounds);
    const comp = normalizeComposition(mat.moleFractions);
    return { mat, comps: Object.keys(comp), comp, T_K: mat.T_K, P_Pa: mat.P_Pa };
  }

  _calcCompressibilityAndPhi(comps, comp, T_K, P_Pa, phase) {
    const isVap = phase === 'vapor' || phase === 'gas';
    if (this.model === 'PR') {
      const eos = new PengRobinsonEOS(comp, T_K, P_Pa);
      const Z = isVap ? eos.Zv : eos.Zl;
      return { Z, phi: eos.fugacityCoefficients(Z) };
    }
    if (this.model === 'SRK') {
      const eos = new SoaveRK_EOS(comp, T_K, P_Pa);
      const Z = isVap ? eos.Zv : eos.Zl;
      return { Z, phi: srkFugacityCoeffs(eos, Z) };
    }
    if (this.model === 'NRTL-RK') {
      const eos = new NRTL_RK_EOS(comp, T_K, P_Pa);
      const Z = isVap ? eos.Zv : eos.Zl;
      return { Z, phi: eos.fugacityCoefficients(Z) };
    }
    if (isVap) {
      return { Z: 1.0, phi: Object.fromEntries(comps.map((c) => [c, 1.0])) };
    }
    // Ideal / UNIFAC liquid phase
    let vMix = 0;
    for (const c of comps) vMix += comp[c] * rackettMolarVolume(c, T_K);
    const Z = (P_Pa * vMix) / (R_GAS * T_K);
    const gamma = this.model === 'UNIFAC'
      ? unifacActivityCoefficients(comp, T_K, this.customUNIFACGroups).gamma
      : Object.fromEntries(comps.map((c) => [c, 1.0]));
    const phi = {};
    for (const c of comps) {
      phi[c] = (gamma[c] * psatPa(c, T_K)) / Math.max(P_Pa, 1);
    }
    return { Z, phi };
  }

  CalcSinglePhaseProp(props, phase, material) {
    const propList = toStringArray(props, 'props');
    const ph = String(phase || 'liquid').trim().toLowerCase();
    if (!['liquid', 'vapor', 'gas', 'overall'].includes(ph)) {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid phase "${phase}"`);
    }
    const effectivePhase = ph === 'overall' ? 'liquid' : ph;
    const isVap = effectivePhase === 'vapor' || effectivePhase === 'gas';
    const { comps, comp, T_K, P_Pa } = this._extractMaterial(material);
    const mw = mixtureMw(comp);

    let eosCache = null;
    const getEos = () => {
      if (!eosCache) eosCache = this._calcCompressibilityAndPhi(comps, comp, T_K, P_Pa, effectivePhase);
      return eosCache;
    };

    const out = {};
    for (const p of propList) {
      const key = p.toLowerCase();
      switch (key) {
        case 'enthalpy':
        case 'enthalpy_kj_mol':
          out[p] = isVap ? vaporEnthalpyKjPerMol(comps, comp, T_K) : liquidEnthalpyKjPerMol(comps, comp, T_K);
          break;
        case 'enthalpy_j_mol':
        case 'enthalpyf':
          out[p] = 1000 * (isVap ? vaporEnthalpyKjPerMol(comps, comp, T_K) : liquidEnthalpyKjPerMol(comps, comp, T_K));
          break;
        case 'heatcapacity':
        case 'cp':
          out[p] = (mixtureCpKjPerKgK(comp, T_K, isVap ? 'gas' : 'liquid') * mw) / 1000; // kJ/(mol K)
          break;
        case 'molecularweight':
        case 'mw':
          out[p] = mw;
          break;
        case 'compressibilityfactor':
        case 'z':
          out[p] = getEos().Z;
          break;
        case 'fugacitycoefficient':
        case 'phi':
          out[p] = getEos().phi;
          break;
        case 'fugacity': {
          const { phi } = getEos();
          const fug = {};
          for (const c of comps) fug[c] = phi[c] * comp[c] * P_Pa;
          out[p] = fug;
          break;
        }
        case 'activitycoefficient':
        case 'gamma': {
          if (this.model === 'NRTL-RK') {
            out[p] = computeNRTLGamma(comps, comp, T_K, this.customNRTLParams);
          } else if (this.model === 'UNIFAC') {
            try {
              out[p] = unifacActivityCoefficients(comp, T_K, this.customUNIFACGroups).gamma;
            } catch (err) {
              throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, err.message);
            }
          } else {
            out[p] = Object.fromEntries(comps.map((c) => [c, 1.0]));
          }
          break;
        }
        case 'density':
        case 'molardensity': {
          if (isVap) {
            const { Z } = getEos();
            const rhoMol = P_Pa / Math.max(Z * R_GAS * T_K, 1e-12);
            out[p] = key === 'density' ? (rhoMol * mw) / 1000 : rhoMol;
          } else {
            let vMix = 0;
            for (const c of comps) vMix += comp[c] * rackettMolarVolume(c, T_K);
            const rhoMol = 1 / Math.max(vMix, 1e-12);
            out[p] = key === 'density' ? (rhoMol * mw) / 1000 : rhoMol;
          }
          break;
        }
        case 'volume':
        case 'molarvolume': {
          if (isVap) {
            const { Z } = getEos();
            out[p] = (Z * R_GAS * T_K) / Math.max(P_Pa, 1);
          } else {
            let vMix = 0;
            for (const c of comps) vMix += comp[c] * rackettMolarVolume(c, T_K);
            out[p] = vMix;
          }
          break;
        }
        case 'entropy': {
          const cpMol = (mixtureCpKjPerKgK(comp, T_K, isVap ? 'gas' : 'liquid') * mw) / 1000;
          let sMix = cpMol * Math.log(Math.max(T_K, 1) / T_REF_K);
          if (isVap) {
            sMix -= (R_GAS / 1000) * Math.log(Math.max(P_Pa, 1) / P_REF_PA);
            for (const c of comps) {
              const d = componentData(c);
              sMix += comp[c] * ((latentHeatKjPerKg(c, Math.min(d.tb, d.tc * 0.99)) * d.mw) / 1000) / Math.max(d.tb, 1);
            }
          }
          for (const c of comps) {
            if (comp[c] > 0) sMix -= (R_GAS / 1000) * comp[c] * Math.log(comp[c]);
          }
          out[p] = sMix; // kJ/(mol K)
          break;
        }
        default:
          throw new CapeRpcError(
            CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
            `Unknown single-phase property "${p}"`
          );
      }
    }
    return out;
  }

  CalcTwoPhaseProp(props, material) {
    const propList = toStringArray(props, 'props');
    const { mat, comps, comp, T_K, P_Pa } = this._extractMaterial(material);
    const x = mat.phases?.liquid?.moleFractions ? normVec(comps, mat.phases.liquid.moleFractions) : comp;
    const y = mat.phases?.vapor?.moleFractions ? normVec(comps, mat.phases.vapor.moleFractions) : comp;

    const getK = () => (this.model === 'UNIFAC'
      ? computeUnifacKValues(comps, x, y, T_K, P_Pa, this.customUNIFACGroups)
      : computeKValues({ components: comps, x, y, T_K, P_Pa, model: this.model, ions: this.ions }));

    const out = {};
    for (const p of propList) {
      const key = p.toLowerCase();
      switch (key) {
        case 'kvalue':
        case 'kvalues':
        case 'k_values':
        case 'equilibriumconstant':
          out[p] = getK();
          break;
        case 'vaporfraction':
        case 'phasefraction': {
          const K = getK();
          out[p] = solveRachfordRiceLocal(comps, comp, K).beta;
          break;
        }
        case 'surfacetension': {
          // Brock-Bird / reduced-temperature estimate [N/m]
          let sigma = 0;
          for (const c of comps) {
            const d = componentData(c);
            const Tr = clamp(T_K / d.tc, 0.1, 0.999);
            const pcBar = d.pc / 1e5;
            const s_i = 0.001 * (pcBar ** (2 / 3)) * (d.tc ** (1 / 3)) * 0.132 * ((1 - Tr) ** 1.222);
            sigma += comp[c] * s_i;
          }
          out[p] = sigma;
          break;
        }
        default:
          throw new CapeRpcError(
            CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
            `Unknown two-phase property "${p}"`
          );
      }
    }
    return out;
  }

  CalcEquilibrium(flashType, specs = {}, material) {
    const rawType = String(flashType || 'TP').trim().toUpperCase();
    const { mat, comps, comp, T_K: matT, P_Pa: matP } = this._extractMaterial(material);
    const P_Pa = Number.isFinite(Number(specs?.P_Pa ?? specs?.pressure)) && Number(specs?.P_Pa ?? specs?.pressure) > 0
      ? Number(specs.P_Pa ?? specs.pressure)
      : matP;
    const T_K = Number.isFinite(Number(specs?.T_K ?? specs?.temperature)) && Number(specs?.T_K ?? specs?.temperature) > 0
      ? Number(specs.T_K ?? specs.temperature)
      : matT;

    let res;
    let canonicalType;

    if (rawType === 'TP' || rawType === 'PT') {
      canonicalType = 'TP';
      res = this.model === 'UNIFAC'
        ? unifacPTFlash({ components: comps, z: comp, T_K, P_Pa, customGroups: this.customUNIFACGroups })
        : rigorousPTFlash({ components: comps, z: comp, T_K, P_Pa, model: this.model, ions: this.ions });
    } else if (rawType === 'PH' || rawType === 'HP') {
      canonicalType = 'PH';
      const H_target = Number(specs?.H_target_kJ_mol ?? specs?.H_kJ_mol ?? specs?.enthalpy_kJ_mol);
      if (!Number.isFinite(H_target)) {
        throw new CapeRpcError(
          CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
          'PH flash requires finite specs.H_target_kJ_mol (or H_kJ_mol)'
        );
      }
      res = this.model === 'UNIFAC'
        ? unifacPHFlash({ components: comps, z: comp, H_target_kJ_mol: H_target, P_Pa, customGroups: this.customUNIFACGroups })
        : rigorousPHFlash({ components: comps, z: comp, H_target_kJ_mol: H_target, P_Pa, model: this.model, ions: this.ions });
    } else if (rawType === 'BUBBLEPOINT' || rawType === 'BUBBLE' || rawType === 'TVF0') {
      canonicalType = 'BubblePoint';
      const bp = this.model === 'UNIFAC'
        ? unifacSaturationPoint({ isBubble: true, components: comps, fixed: comp, P_Pa, customGroups: this.customUNIFACGroups })
        : rigorousBubblePoint({ components: comps, x: comp, P_Pa, model: this.model, ions: this.ions });
      res = {
        phase: 'liquid',
        V: 0,
        L: 1,
        x: bp.x,
        y: bp.y,
        K: bp.K,
        T_K: bp.T_K,
        P_Pa,
        iterations: bp.iterations,
        converged: bp.converged,
        model: this.model,
      };
    } else if (rawType === 'DEWPOINT' || rawType === 'DEW' || rawType === 'TVF1') {
      canonicalType = 'DewPoint';
      const dp = this.model === 'UNIFAC'
        ? unifacSaturationPoint({ isBubble: false, components: comps, fixed: comp, P_Pa, customGroups: this.customUNIFACGroups })
        : rigorousDewPoint({ components: comps, y: comp, P_Pa, model: this.model, ions: this.ions });
      res = {
        phase: 'vapor',
        V: 1,
        L: 0,
        x: dp.x,
        y: dp.y,
        K: dp.K,
        T_K: dp.T_K,
        P_Pa,
        iterations: dp.iterations,
        converged: dp.converged,
        model: this.model,
      };
    } else {
      throw new CapeRpcError(
        CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
        `Unsupported flashType "${flashType}". Supported: TP, PH, BubblePoint, DewPoint`
      );
    }

    if (material instanceof CapeThermoMaterialObject) {
      mat.T_K = res.T_K;
      mat.P_Pa = P_Pa;
      mat.phases = {
        overall: {
          T_K: res.T_K,
          P_Pa,
          moleFractions: { ...comp },
          molFlow_mol_s: mat.totalMolFlow_mol_s,
        },
        liquid: {
          T_K: res.T_K,
          P_Pa,
          moleFractions: { ...res.x },
          molFlow_mol_s: mat.totalMolFlow_mol_s * res.L,
        },
        vapor: {
          T_K: res.T_K,
          P_Pa,
          moleFractions: { ...res.y },
          molFlow_mol_s: mat.totalMolFlow_mol_s * res.V,
        },
        vaporFraction: res.V,
      };
    }

    return {
      flashType: canonicalType,
      model: this.model,
      converged: Boolean(res.converged),
      iterations: res.iterations,
      T_K: res.T_K,
      P_Pa,
      phase: res.phase,
      vaporFraction: res.V,
      liquidFraction: res.L,
      x: { ...res.x },
      y: { ...res.y },
      K: { ...res.K },
      ...(res.H_kJ_mol !== undefined ? { H_kJ_mol: res.H_kJ_mol, H_error_kJ_mol: res.H_error_kJ_mol } : {}),
    };
  }
}

// ============================================================================
// 4. CapeUnitPort & CapeUnitOperation (ICapeUnit / ICapeUnitPort)
// ============================================================================

export class CapeUnitPort {
  constructor(options = {}) {
    this.name = String(options.name || 'port');
    const dir = String(options.direction || 'inlet').toLowerCase();
    this.direction = dir === 'in' || dir === 'inlet' ? 'inlet' : 'outlet';
    this.portType = String(options.portType || 'material').toLowerCase();
    this.description = String(options.description || `${this.direction} ${this.portType} port`);
    this.connectedObject = options.connectedObject ? CapeThermoMaterialObject.from(options.connectedObject) : null;
  }

  Connect(materialObject) {
    this.connectedObject = materialObject ? CapeThermoMaterialObject.from(materialObject) : null;
    return this.connectedObject;
  }

  Disconnect() {
    this.connectedObject = null;
  }

  GetPortDirection() {
    return this.direction;
  }

  GetPortType() {
    return this.portType;
  }

  GetConnectedObject() {
    return this.connectedObject;
  }

  toJSON() {
    return {
      name: this.name,
      direction: this.direction,
      portType: this.portType,
      description: this.description,
      connected: Boolean(this.connectedObject),
    };
  }
}

const UNIT_DEFAULT_CONFIGS = {
  heater: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: { targetTemp_K: null, duty_kW: null, pressureDrop_Pa: 0, thermoModel: 'PR' },
  },
  cooler: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: { targetTemp_K: null, duty_kW: null, pressureDrop_Pa: 0, thermoModel: 'PR' },
  },
  pump: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: { outletPressure_Pa: null, pressureRise_Pa: 200000, efficiency: 0.75 },
  },
  mixer: {
    inlets: ['in_1', 'in_2'],
    outlets: ['out'],
    parameters: { outletPressure_Pa: null, thermoModel: 'PR' },
  },
  flash: {
    inlets: ['in'],
    outlets: ['vapor', 'liquid'],
    parameters: { T_K: null, P_Pa: null, thermoModel: 'PR' },
  },
  cstr: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: {
      T_K: null,
      volume_m3: 2.0,
      residenceTime_s: 60,
      conversion: null,
      reactant: null,
      product: null,
      A: 1e6,
      Ea_J_mol: 55000,
      heatOfReaction_kJ_mol: -50,
      adiabatic: false,
    },
  },
  distillation: {
    inlets: ['in'],
    outlets: ['distillate', 'bottoms'],
    parameters: {
      nStages: 12,
      feedStage: 6,
      refluxRatio: 2.0,
      distillateFraction: 0.5,
      distillateRate_mol_s: null,
      pressure_Pa: null,
      thermoModel: 'PR',
    },
  },
  compressor: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: { outletPressure_Pa: null, pressureRatio: 3.0, efficiency: 0.75, k: null, stages: 1 },
  },
  valve: {
    inlets: ['in'],
    outlets: ['out'],
    parameters: { outletPressure_Pa: null, pressureDrop_Pa: 100000, Cv: null, characteristic: 'linear', thermoModel: 'PR' },
  },
};

export class CapeUnitOperation extends CapeIdentification {
  constructor(unitTypeOrOptions, maybeOptions = {}) {
    const opts = typeof unitTypeOrOptions === 'string'
      ? { ...maybeOptions, unitType: unitTypeOrOptions }
      : { ...(unitTypeOrOptions || {}) };
    const unitType = normalizeUnitType(opts.unitType);
    const cfg = UNIT_DEFAULT_CONFIGS[unitType];

    super({
      name: opts.name || `ChemFlow.Unit.${unitType}`,
      description: opts.description || `ChemFlow CAPE-OPEN Unit Operation (${unitType})`,
      version: opts.version || '1.1',
      componentVersion: opts.componentVersion || '1.0.0',
      clsid: opts.clsid || deterministicClsid(`unit:${unitType}`),
    });

    this.unitType = unitType;
    this.parameters = { ...cfg.parameters, ...(opts.parameters || {}) };
    this.ports = [
      ...cfg.inlets.map((name) => new CapeUnitPort({ name, direction: 'inlet' })),
      ...cfg.outlets.map((name) => new CapeUnitPort({ name, direction: 'outlet' })),
    ];
    this.lastResult = null;
    this.lastReport = `Unit ${this.name} (${this.unitType}) has not been solved yet.`;
  }

  GetPorts() {
    return this.ports.map((p) => p.toJSON());
  }

  GetPort(name) {
    return this.ports.find((p) => p.name === name) || null;
  }

  GetParameters() {
    return { ...this.parameters };
  }

  SetParameter(key, value) {
    this.parameters[key] = value;
  }

  _resolveInlets(inletsInput) {
    const resolved = {};
    if (inletsInput && typeof inletsInput === 'object') {
      for (const [portName, state] of Object.entries(inletsInput)) {
        if (!state) continue;
        const mat = CapeThermoMaterialObject.from(state);
        resolved[portName] = mat;
        const port = this.GetPort(portName);
        if (port && port.direction === 'inlet') port.Connect(mat);
      }
      return resolved;
    }
    for (const p of this.ports) {
      if (p.direction === 'inlet' && p.connectedObject) {
        resolved[p.name] = p.connectedObject;
      }
    }
    return resolved;
  }

  Validate(input = null) {
    const errors = [];
    const warnings = [];
    const inlets = input?.inlets !== undefined ? this._resolveInlets(input.inlets) : this._resolveInlets(null);
    const params = { ...this.parameters, ...(input?.parameters || {}) };

    const inletEntries = Object.entries(inlets);
    if (inletEntries.length === 0) {
      errors.push('At least one non-empty inlet stream is required');
    } else {
      let anyPositiveFlow = false;
      for (const [pName, mat] of inletEntries) {
        if (!(mat.totalMolFlow_mol_s > 0)) {
          errors.push(`Inlet "${pName}" must have totalMolFlow_mol_s > 0`);
        } else {
          anyPositiveFlow = true;
        }
        if (mat.compounds.length === 0) {
          errors.push(`Inlet "${pName}" must specify at least one compound`);
        } else {
          const sum = Object.values(mat.moleFractions).reduce((s, v) => s + (Number(v) || 0), 0);
          if (!(sum > 0)) errors.push(`Inlet "${pName}" must have positive composition sum`);
        }
        if (!(mat.T_K > 0) || !(mat.P_Pa > 0)) {
          errors.push(`Inlet "${pName}" must have positive T_K and P_Pa`);
        }
      }
      if (!anyPositiveFlow && errors.length === 0) {
        errors.push('Total inlet molar flow must be > 0');
      }
    }

    if (this.unitType === 'mixer' && inletEntries.length === 1) {
      warnings.push('Mixer received only 1 inlet stream; passing stream through');
    }
    if ((this.unitType === 'pump' || this.unitType === 'compressor') && params.efficiency != null) {
      const eta = Number(params.efficiency);
      if (!Number.isFinite(eta) || eta <= 0 || eta > 1) {
        errors.push('Efficiency must be in (0, 1]');
      }
    }
    if (this.unitType === 'distillation') {
      const nStages = Number(params.nStages ?? 12);
      const reflux = Number(params.refluxRatio ?? 2.0);
      if (!Number.isFinite(nStages) || nStages < 3) errors.push('Distillation nStages must be >= 3');
      if (!Number.isFinite(reflux) || reflux <= 0) errors.push('Distillation refluxRatio must be > 0');
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  _updateOutletPorts(outlets) {
    for (const [portName, mat] of Object.entries(outlets)) {
      const port = this.GetPort(portName);
      if (port && port.direction === 'outlet') {
        port.Connect(mat);
      }
    }
  }

  Calculate(input = {}) {
    let inlets;
    try {
      inlets = this._resolveInlets(input?.inlets);
    } catch (err) {
      const report = `Validation failed for ${this.unitType}: ${err.message}`;
      this.lastReport = report;
      return {
        valid: false,
        converged: false,
        unitType: this.unitType,
        outlets: {},
        duty_kW: 0,
        power_kW: 0,
        report,
        errors: [err.message],
      };
    }

    const params = { ...this.parameters, ...(input?.parameters || {}) };
    const validation = this.Validate({ inlets, parameters: params });
    if (!validation.valid) {
      const report = `Validation failed for ${this.unitType}: ${validation.errors.join('; ')}`;
      this.lastReport = report;
      return {
        valid: false,
        converged: false,
        unitType: this.unitType,
        outlets: {},
        duty_kW: 0,
        power_kW: 0,
        report,
        errors: validation.errors,
      };
    }

    const firstInlet = inlets.in || inlets.in_1 || Object.values(inlets)[0];
    const T_in = firstInlet.T_K;
    const P_in = firstInlet.P_Pa;
    const n_in = firstInlet.totalMolFlow_mol_s;
    const z_in = normalizeComposition(firstInlet.moleFractions);
    const comps_in = Object.keys(z_in);
    const mw_in = mixtureMw(z_in);
    const m_in = (n_in * mw_in) / 1000; // kg/s

    let outlets = {};
    let duty_kW = 0;
    let power_kW = 0;
    let converged = true;
    let detailNote = '';

    const pkgModel = params.thermoModel ? normalizeModelName(params.thermoModel) : 'PR';

    switch (this.unitType) {
      case 'heater':
      case 'cooler': {
        const isHeater = this.unitType === 'heater';
        const dP = Math.max(0, Number(params.pressureDrop_Pa) || 0);
        const P_out = Math.max(1000, P_in - dP);
        const flashIn = rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_in, P_Pa: P_in, model: pkgModel });
        const hIn = flashIn.L * liquidEnthalpyKjPerMol(comps_in, flashIn.x, T_in) +
          flashIn.V * vaporEnthalpyKjPerMol(comps_in, flashIn.y, T_in);

        let T_out;
        let flashOut;
        if (params.targetTemp_K !== null && params.targetTemp_K !== undefined && Number.isFinite(Number(params.targetTemp_K))) {
          T_out = Math.max(10, Number(params.targetTemp_K));
          flashOut = rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_out, P_Pa: P_out, model: pkgModel });
          const hOut = flashOut.L * liquidEnthalpyKjPerMol(comps_in, flashOut.x, T_out) +
            flashOut.V * vaporEnthalpyKjPerMol(comps_in, flashOut.y, T_out);
          duty_kW = n_in * (hOut - hIn);
        } else if (params.duty_kW !== null && params.duty_kW !== undefined && Number.isFinite(Number(params.duty_kW))) {
          const qSpec = isHeater ? Number(params.duty_kW) : -Math.abs(Number(params.duty_kW));
          duty_kW = qSpec;
          const hTarget = hIn + qSpec / Math.max(n_in, 1e-12);
          flashOut = rigorousPHFlash({
            components: comps_in,
            z: z_in,
            H_target_kJ_mol: hTarget,
            P_Pa: P_out,
            model: pkgModel,
            T_lo: 100,
            T_hi: 900,
          });
          T_out = flashOut.T_K;
          converged = flashOut.converged;
        } else {
          T_out = isHeater ? T_in + 20 : Math.max(250, T_in - 20);
          flashOut = rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_out, P_Pa: P_out, model: pkgModel });
          const hOut = flashOut.L * liquidEnthalpyKjPerMol(comps_in, flashOut.x, T_out) +
            flashOut.V * vaporEnthalpyKjPerMol(comps_in, flashOut.y, T_out);
          duty_kW = n_in * (hOut - hIn);
        }

        const outMat = new CapeThermoMaterialObject({
          T_K: T_out,
          P_Pa: P_out,
          compounds: comps_in,
          moleFractions: z_in,
          totalMolFlow_mol_s: n_in,
          phases: {
            overall: { T_K: T_out, P_Pa: P_out, moleFractions: z_in, molFlow_mol_s: n_in },
            liquid: { T_K: T_out, P_Pa: P_out, moleFractions: flashOut.x, molFlow_mol_s: n_in * flashOut.L },
            vapor: { T_K: T_out, P_Pa: P_out, moleFractions: flashOut.y, molFlow_mol_s: n_in * flashOut.V },
            vaporFraction: flashOut.V,
          },
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        detailNote = `T_in=${T_in.toFixed(2)} K -> T_out=${T_out.toFixed(2)} K, VF=${flashOut.V.toFixed(3)}`;
        break;
      }

      case 'pump': {
        const eta = clamp(Number(params.efficiency) || 0.75, 0.05, 1.0);
        const P_out = Number.isFinite(Number(params.outletPressure_Pa)) && Number(params.outletPressure_Pa) > 0
          ? Number(params.outletPressure_Pa)
          : P_in + Math.max(0, Number(params.pressureRise_Pa) || 200000);
        const dP = Math.max(0, P_out - P_in);
        let vMix = 0;
        for (const c of comps_in) vMix += z_in[c] * rackettMolarVolume(c, T_in);
        const rho = (mw_in / 1000) / Math.max(vMix, 1e-12);
        const qVol = m_in / Math.max(rho, 1);
        const hydPower_kW = (qVol * dP) / 1000;
        power_kW = hydPower_kW / eta;
        const cpL = mixtureCpKjPerKgK(z_in, T_in, 'liquid');
        const T_out = T_in + (power_kW * (1 - eta)) / Math.max(m_in * cpL, 1e-9);
        const outMat = new CapeThermoMaterialObject({
          T_K: T_out,
          P_Pa: P_out,
          compounds: comps_in,
          moleFractions: z_in,
          totalMolFlow_mol_s: n_in,
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        detailNote = `dP=${(dP / 1e5).toFixed(2)} bar, eta=${eta}, rho=${rho.toFixed(1)} kg/m3`;
        break;
      }

      case 'compressor': {
        const eta = clamp(Number(params.efficiency) || 0.75, 0.05, 1.0);
        const ratioSpec = Math.max(1.01, Number(params.pressureRatio) || 3.0);
        const P_out = Number.isFinite(Number(params.outletPressure_Pa)) && Number(params.outletPressure_Pa) > P_in
          ? Number(params.outletPressure_Pa)
          : P_in * ratioSpec;
        let cpMol = 0;
        for (const c of comps_in) cpMol += z_in[c] * gasCpJ(c, T_in);
        const kGas = Number.isFinite(Number(params.k)) && Number(params.k) > 1.01
          ? Number(params.k)
          : clamp(cpMol / Math.max(cpMol - R_GAS, 1.0), 1.05, 1.67);
        const stages = Math.max(1, Math.floor(Number(params.stages) || 1));

        let T_out = T_in;
        if (P_out > P_in) {
          if (stages > 1) {
            const ms = multistageCompression({
              P1_barA: P_in / 1e5,
              P2_barA: P_out / 1e5,
              T1_K: T_in,
              k: kGas,
              eta_is: eta,
              massFlow_kg_s: m_in,
            });
            power_kW = ms.total_power_kW;
            const stageRatio = ms.ratio_per_stage;
            const t2s = T_in * (stageRatio ** ((kGas - 1) / kGas));
            T_out = T_in + (t2s - T_in) / eta;
            detailNote = `stages=${ms.n_stages}, ratio/stage=${stageRatio}`;
          } else {
            const sc = isentropicCompression({
              P1_barA: P_in / 1e5,
              P2_barA: P_out / 1e5,
              T1_K: T_in,
              k: kGas,
              eta_is: eta,
              massFlow_kg_s: m_in,
            });
            power_kW = sc.power_actual_kW;
            T_out = sc.T2_actual_K;
            detailNote = `PR=${sc.pressureRatio}, T2_s=${sc.T2_isentropic_K} K`;
          }
        }
        const outMat = new CapeThermoMaterialObject({
          T_K: T_out,
          P_Pa: P_out,
          compounds: comps_in,
          moleFractions: z_in,
          totalMolFlow_mol_s: n_in,
          phases: {
            overall: { T_K: T_out, P_Pa: P_out, moleFractions: z_in, molFlow_mol_s: n_in },
            vapor: { T_K: T_out, P_Pa: P_out, moleFractions: z_in, molFlow_mol_s: n_in },
            vaporFraction: 1,
          },
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        break;
      }

      case 'valve': {
        const P_out = Number.isFinite(Number(params.outletPressure_Pa)) && Number(params.outletPressure_Pa) > 0
          ? Number(params.outletPressure_Pa)
          : Math.max(1000, P_in - Math.max(0, Number(params.pressureDrop_Pa) || 100000));
        const flashIn = rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_in, P_Pa: P_in, model: pkgModel });
        const hIn = flashIn.L * liquidEnthalpyKjPerMol(comps_in, flashIn.x, T_in) +
          flashIn.V * vaporEnthalpyKjPerMol(comps_in, flashIn.y, T_in);
        const flashOut = rigorousPHFlash({
          components: comps_in,
          z: z_in,
          H_target_kJ_mol: hIn,
          P_Pa: P_out,
          model: pkgModel,
          T_lo: Math.max(50, T_in - 120),
          T_hi: T_in + 80,
        });
        converged = flashOut.converged;

        let cvNote = '';
        if (P_in > P_out) {
          if (flashIn.V > 0.5) {
            const gRes = sizeGasCv({
              massFlow_kg_s: m_in,
              P1_barA: P_in / 1e5,
              P2_barA: P_out / 1e5,
              T1_K: T_in,
              molarMass_kg_kmol: mw_in,
            });
            cvNote = `gas Cv=${gRes.Cv}${gRes.choked ? ' (choked)' : ''}`;
          } else {
            const flowGpm = (m_in / 1000) * 15850.323;
            const dPsi = Math.max(0.1, (P_in - P_out) / 6894.757);
            const lRes = sizeLiquidCv({ flow_gpm: flowGpm, deltaP_psi: dPsi, sg: 1.0 });
            cvNote = `liquid Cv=${lRes.Cv}`;
          }
        }

        const outMat = new CapeThermoMaterialObject({
          T_K: flashOut.T_K,
          P_Pa: P_out,
          compounds: comps_in,
          moleFractions: z_in,
          totalMolFlow_mol_s: n_in,
          phases: {
            overall: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: z_in, molFlow_mol_s: n_in },
            liquid: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: flashOut.x, molFlow_mol_s: n_in * flashOut.L },
            vapor: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: flashOut.y, molFlow_mol_s: n_in * flashOut.V },
            vaporFraction: flashOut.V,
          },
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        detailNote = `isenthalpic P_out=${(P_out / 1e5).toFixed(2)} bar, T_out=${flashOut.T_K.toFixed(2)} K${cvNote ? `, ${cvNote}` : ''}`;
        break;
      }

      case 'mixer': {
        const inletList = Object.values(inlets);
        const compMoles = {};
        let totalMoles = 0;
        let totalEnthalpy = 0;
        let minP = Infinity;
        let minT = Infinity;
        let maxT = -Infinity;

        for (const mat of inletList) {
          const zM = normalizeComposition(mat.moleFractions);
          const cM = Object.keys(zM);
          const fl = rigorousPTFlash({ components: cM, z: zM, T_K: mat.T_K, P_Pa: mat.P_Pa, model: pkgModel });
          const hM = fl.L * liquidEnthalpyKjPerMol(cM, fl.x, mat.T_K) + fl.V * vaporEnthalpyKjPerMol(cM, fl.y, mat.T_K);
          totalMoles += mat.totalMolFlow_mol_s;
          totalEnthalpy += mat.totalMolFlow_mol_s * hM;
          minP = Math.min(minP, mat.P_Pa);
          minT = Math.min(minT, mat.T_K);
          maxT = Math.max(maxT, mat.T_K);
          for (const c of cM) {
            compMoles[c] = (compMoles[c] || 0) + mat.totalMolFlow_mol_s * zM[c];
          }
        }

        const zMix = normalizeComposition(compMoles);
        const cMix = Object.keys(zMix);
        const P_out = Number.isFinite(Number(params.outletPressure_Pa)) && Number(params.outletPressure_Pa) > 0
          ? Number(params.outletPressure_Pa)
          : minP;
        const hTarget = totalEnthalpy / Math.max(totalMoles, 1e-12);
        const flashOut = rigorousPHFlash({
          components: cMix,
          z: zMix,
          H_target_kJ_mol: hTarget,
          P_Pa: P_out,
          model: pkgModel,
          T_lo: Math.max(50, minT - 40),
          T_hi: maxT + 40,
        });
        converged = flashOut.converged;

        const outMat = new CapeThermoMaterialObject({
          T_K: flashOut.T_K,
          P_Pa: P_out,
          compounds: cMix,
          moleFractions: zMix,
          totalMolFlow_mol_s: totalMoles,
          phases: {
            overall: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: zMix, molFlow_mol_s: totalMoles },
            liquid: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: flashOut.x, molFlow_mol_s: totalMoles * flashOut.L },
            vapor: { T_K: flashOut.T_K, P_Pa: P_out, moleFractions: flashOut.y, molFlow_mol_s: totalMoles * flashOut.V },
            vaporFraction: flashOut.V,
          },
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        detailNote = `${inletList.length} inlets mixed -> ${totalMoles.toFixed(3)} mol/s at ${flashOut.T_K.toFixed(2)} K`;
        break;
      }

      case 'flash': {
        const T_flash = Number.isFinite(Number(params.T_K)) && Number(params.T_K) > 0 ? Number(params.T_K) : T_in;
        const P_flash = Number.isFinite(Number(params.P_Pa)) && Number(params.P_Pa) > 0 ? Number(params.P_Pa) : P_in;

        const flashIn = pkgModel === 'UNIFAC'
          ? unifacPTFlash({ components: comps_in, z: z_in, T_K: T_in, P_Pa: P_in, customGroups: params.customUNIFACGroups })
          : rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_in, P_Pa: P_in, model: pkgModel });
        const hIn = flashIn.L * liquidEnthalpyKjPerMol(comps_in, flashIn.x, T_in) +
          flashIn.V * vaporEnthalpyKjPerMol(comps_in, flashIn.y, T_in);

        const flashOut = pkgModel === 'UNIFAC'
          ? unifacPTFlash({ components: comps_in, z: z_in, T_K: T_flash, P_Pa: P_flash, customGroups: params.customUNIFACGroups })
          : rigorousPTFlash({ components: comps_in, z: z_in, T_K: T_flash, P_Pa: P_flash, model: pkgModel });
        converged = flashOut.converged;

        const hOut = flashOut.L * liquidEnthalpyKjPerMol(comps_in, flashOut.x, T_flash) +
          flashOut.V * vaporEnthalpyKjPerMol(comps_in, flashOut.y, T_flash);
        duty_kW = n_in * (hOut - hIn);

        const vapMat = new CapeThermoMaterialObject({
          T_K: T_flash,
          P_Pa: P_flash,
          compounds: comps_in,
          moleFractions: flashOut.y,
          totalMolFlow_mol_s: n_in * flashOut.V,
          phases: {
            overall: { T_K: T_flash, P_Pa: P_flash, moleFractions: flashOut.y, molFlow_mol_s: n_in * flashOut.V },
            vapor: { T_K: T_flash, P_Pa: P_flash, moleFractions: flashOut.y, molFlow_mol_s: n_in * flashOut.V },
            vaporFraction: 1,
          },
        });
        const liqMat = new CapeThermoMaterialObject({
          T_K: T_flash,
          P_Pa: P_flash,
          compounds: comps_in,
          moleFractions: flashOut.x,
          totalMolFlow_mol_s: n_in * flashOut.L,
          phases: {
            overall: { T_K: T_flash, P_Pa: P_flash, moleFractions: flashOut.x, molFlow_mol_s: n_in * flashOut.L },
            liquid: { T_K: T_flash, P_Pa: P_flash, moleFractions: flashOut.x, molFlow_mol_s: n_in * flashOut.L },
            vaporFraction: 0,
          },
        });
        outlets = { vapor: vapMat.toJSON(), liquid: liqMat.toJSON() };
        this._updateOutletPorts({ vapor: vapMat, liquid: liqMat });
        detailNote = `T=${T_flash.toFixed(2)} K, P=${(P_flash / 1e5).toFixed(2)} bar, V/F=${flashOut.V.toFixed(4)}`;
        break;
      }

      case 'cstr': {
        const T_rxn = Number.isFinite(Number(params.T_K)) && Number(params.T_K) > 0 ? Number(params.T_K) : T_in;
        const reactant = params.reactant && z_in[params.reactant] > 0
          ? params.reactant
          : comps_in.reduce((best, c) => (z_in[c] > (z_in[best] || 0) ? c : best), comps_in[0]);
        let product = params.product && COMPONENTS[params.product]
          ? params.product
          : comps_in.find((c) => c !== reactant);
        if (!product) {
          product = reactant === 'water' ? 'hydrogen' : 'water';
        }

        let X;
        if (params.conversion !== null && params.conversion !== undefined && Number.isFinite(Number(params.conversion))) {
          X = clamp(Number(params.conversion), 0, 1);
        } else {
          const A = Math.max(0, Number(params.A) || 1e6);
          const Ea = Math.max(0, Number(params.Ea_J_mol) || 55000);
          const tau = Math.max(0.1, Number(params.residenceTime_s) || 60);
          const kRate = A * Math.exp(-Ea / (R_GAS * T_rxn));
          const Da = kRate * tau;
          X = Da / (1 + Da);
        }

        const mwReact = componentData(reactant).mw;
        const mwProd = componentData(product).mw;
        const nReactIn = n_in * z_in[reactant];
        const nReacted = nReactIn * X;
        const massReacted = (nReacted * mwReact) / 1000; // kg/s
        const nProdFormed = (massReacted * 1000) / mwProd; // exact mass conservation

        const outMoles = {};
        for (const c of comps_in) outMoles[c] = n_in * z_in[c];
        outMoles[reactant] = Math.max(0, (outMoles[reactant] || 0) - nReacted);
        outMoles[product] = (outMoles[product] || 0) + nProdFormed;

        const n_out = Object.values(outMoles).reduce((s, v) => s + v, 0);
        const z_out = normalizeComposition(outMoles);
        const comps_out = Object.keys(z_out);

        const deltaH_kJ_mol = Number.isFinite(Number(params.heatOfReaction_kJ_mol))
          ? Number(params.heatOfReaction_kJ_mol)
          : -50;
        const cpAvg = mixtureCpKjPerKgK(z_out, T_rxn, 'liquid');
        let T_out = T_rxn;
        if (params.adiabatic === true) {
          T_out = Math.max(150, T_in + (-nReacted * deltaH_kJ_mol) / Math.max(m_in * cpAvg, 1e-9));
          duty_kW = 0;
        } else {
          const qSensible = m_in * cpAvg * (T_out - T_in);
          duty_kW = qSensible + nReacted * deltaH_kJ_mol;
        }

        const outMat = new CapeThermoMaterialObject({
          T_K: T_out,
          P_Pa: P_in,
          compounds: comps_out,
          moleFractions: z_out,
          totalMolFlow_mol_s: n_out,
        });
        outlets = { out: outMat.toJSON() };
        this._updateOutletPorts({ out: outMat });
        detailNote = `${reactant} -> ${product}, X=${(X * 100).toFixed(1)}%, T_out=${T_out.toFixed(2)} K`;
        break;
      }

      case 'distillation': {
        const nStages = Math.max(3, Math.floor(Number(params.nStages) || 12));
        const feedStage = clamp(Math.floor(Number(params.feedStage) || Math.floor(nStages / 2)), 1, nStages - 2);
        const refluxRatio = Math.max(0.1, Number(params.refluxRatio) || 2.0);
        const P_col = Number.isFinite(Number(params.pressure_Pa)) && Number(params.pressure_Pa) > 0
          ? Number(params.pressure_Pa)
          : P_in;
        const distRate = Number.isFinite(Number(params.distillateRate_mol_s)) && Number(params.distillateRate_mol_s) > 0
          ? clamp(Number(params.distillateRate_mol_s), 1e-4 * n_in, 0.999 * n_in)
          : n_in * clamp(Number(params.distillateFraction) || 0.5, 0.05, 0.95);

        const activeComps = comps_in.filter((c) => z_in[c] > 0);
        if (activeComps.length < 2) {
          // Single-component split fallback
          const c0 = activeComps[0] || comps_in[0];
          const Tb = componentData(c0).tb;
          const distMat = new CapeThermoMaterialObject({
            T_K: Tb, P_Pa: P_col, compounds: [c0], moleFractions: { [c0]: 1 }, totalMolFlow_mol_s: distRate,
          });
          const botMat = new CapeThermoMaterialObject({
            T_K: Tb, P_Pa: P_col, compounds: [c0], moleFractions: { [c0]: 1 }, totalMolFlow_mol_s: n_in - distRate,
          });
          duty_kW = (distRate * (1 + refluxRatio) * latentHeatKjPerKg(c0, Tb) * componentData(c0).mw) / 1000;
          outlets = { distillate: distMat.toJSON(), bottoms: botMat.toJSON() };
          this._updateOutletPorts({ distillate: distMat, bottoms: botMat });
          detailNote = `single-component split D=${distRate.toFixed(3)} mol/s`;
          break;
        }

        const meshModel = pkgModel === 'UNIFAC' ? 'NRTL-RK' : pkgModel;
        const mesh = solveRigorousMESH({
          components: activeComps,
          feed: { m_dot_mol_s: n_in, z: z_in, T_K: T_in, q: Number.isFinite(Number(params.q)) ? Number(params.q) : 1.0 },
          nStages,
          feedStage,
          refluxRatio,
          distillateRate: distRate,
          pressure_Pa: P_col,
          thermoModel: meshModel,
        });
        converged = mesh.converged;
        duty_kW = mesh.duties.reboiler_kW;

        const distMat = new CapeThermoMaterialObject({
          T_K: mesh.distillate.T_K,
          P_Pa: P_col,
          compounds: activeComps,
          moleFractions: mesh.distillate.composition,
          totalMolFlow_mol_s: mesh.distillate.flow_mol_s,
        });
        const botMat = new CapeThermoMaterialObject({
          T_K: mesh.bottoms.T_K,
          P_Pa: P_col,
          compounds: activeComps,
          moleFractions: mesh.bottoms.composition,
          totalMolFlow_mol_s: mesh.bottoms.flow_mol_s,
        });
        outlets = { distillate: distMat.toJSON(), bottoms: botMat.toJSON() };
        this._updateOutletPorts({ distillate: distMat, bottoms: botMat });
        detailNote = `MESH(${meshModel}) N=${nStages}, R=${refluxRatio}, Qc=${mesh.duties.condenser_kW.toFixed(2)} kW, Qr=${mesh.duties.reboiler_kW.toFixed(2)} kW`;
        break;
      }
    }

    const report = `[CAPE-OPEN ${this.unitType}] ${this.name}: converged=${converged}, duty=${duty_kW.toFixed(3)} kW, power=${power_kW.toFixed(3)} kW (${detailNote})`;
    this.lastReport = report;
    this.lastResult = {
      valid: true,
      converged,
      unitType: this.unitType,
      outlets,
      duty_kW,
      power_kW,
      report,
    };
    return this.lastResult;
  }

  ProduceReport() {
    return this.lastReport;
  }
}

// ============================================================================
// 5. CapeOpenRegistry (Manifest JSON/XML, JSON-RPC 2.0, External HTTP Plugins)
// ============================================================================

export class CapeOpenRegistry extends CapeIdentification {
  constructor(options = {}) {
    super({
      name: options.name || 'ChemFlow.ASURA2.CapeOpenRegistry',
      description: options.description || 'ChemFlow Studio (ASURA 2.0) CAPE-OPEN v1.1/1.2 Property & Unit Operation Provider',
      version: options.version || '1.1',
      componentVersion: options.componentVersion || '14.0.0',
      clsid: options.clsid || deterministicClsid('registry:chemflow-asura2'),
    });

    this.thermoPackages = new Map();
    this.unitOperations = new Map();
    this.externalPlugins = new Map();

    for (const model of SUPPORTED_THERMO_MODELS) {
      const pkg = new CapeThermoPropertyPackage({ model });
      this.thermoPackages.set(model, pkg);
    }
    for (const unitType of SUPPORTED_UNIT_TYPES) {
      const unit = new CapeUnitOperation(unitType);
      this.unitOperations.set(unitType, unit);
    }
  }

  getThermoPackage(model = 'PR') {
    const norm = normalizeModelName(model);
    if (!this.thermoPackages.has(norm)) {
      this.thermoPackages.set(norm, new CapeThermoPropertyPackage({ model: norm }));
    }
    return this.thermoPackages.get(norm);
  }

  getUnitOperation(unitType, options = {}) {
    const norm = normalizeUnitType(unitType);
    if (!options || Object.keys(options).length === 0) {
      return this.unitOperations.get(norm);
    }
    return new CapeUnitOperation(norm, options);
  }

  registerExternalPlugin(plugin = {}) {
    const id = typeof plugin.id === 'string' && plugin.id.trim() ? plugin.id.trim() : '';
    const name = typeof plugin.name === 'string' && plugin.name.trim() ? plugin.name.trim() : id;
    const url = typeof plugin.url === 'string' ? plugin.url.trim() : '';
    if (!id) throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'External plugin id is required');
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Invalid plugin URL: "${url}"`);
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Plugin URL must use http: or https:');
    }

    const record = {
      id,
      name,
      url: parsedUrl.toString(),
      type: String(plugin.type || 'unit').toLowerCase(),
      description: String(plugin.description || `External CAPE-OPEN HTTP plugin (${name})`),
      clsid: plugin.clsid || deterministicClsid(`external:${id}:${parsedUrl.toString()}`),
      headers: plugin.headers && typeof plugin.headers === 'object' ? { ...plugin.headers } : {},
      registeredAt: new Date().toISOString(),
    };
    this.externalPlugins.set(id, record);
    return { ...record };
  }

  unregisterExternalPlugin(id) {
    return this.externalPlugins.delete(String(id || '').trim());
  }

  listExternalPlugins() {
    return Array.from(this.externalPlugins.values()).map((p) => ({ ...p }));
  }

  async invokeExternalPlugin(id, method, params = {}, options = {}) {
    const plugin = this.externalPlugins.get(String(id || '').trim());
    if (!plugin) {
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Unknown external plugin "${id}"`);
    }
    const timeoutMs = Math.max(100, Number(options.timeoutMs) || 5000);
    const payload = {
      jsonrpc: '2.0',
      id: options.id ?? Date.now(),
      method: String(method || 'ICapeUnit.Calculate'),
      params: params ?? {},
    };
    const res = await fetch(plugin.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...plugin.headers,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`External CAPE-OPEN plugin "${plugin.id}" responded with HTTP ${res.status}`);
    }
    return res.json();
  }

  _manifestToXml(manifest) {
    const thermoXml = manifest.thermoPackages
      .map(
        (t) =>
          `    <ThermoPropertyPackage id="${escapeXml(t.id)}" clsid="${escapeXml(t.clsid)}" model="${escapeXml(t.model)}">\n` +
          `      <Name>${escapeXml(t.name)}</Name>\n` +
          `      <Description>${escapeXml(t.description)}</Description>\n` +
          `      <SupportedFlashes>${t.supportedFlashes.map((f) => `<Flash>${escapeXml(f)}</Flash>`).join('')}</SupportedFlashes>\n` +
          `    </ThermoPropertyPackage>`
      )
      .join('\n');

    const unitXml = manifest.unitOperations
      .map(
        (u) =>
          `    <UnitOperation id="${escapeXml(u.id)}" clsid="${escapeXml(u.clsid)}" unitType="${escapeXml(u.unitType)}">\n` +
          `      <Name>${escapeXml(u.name)}</Name>\n` +
          `      <Description>${escapeXml(u.description)}</Description>\n` +
          `      <Ports>${u.ports.map((p) => `<Port name="${escapeXml(p.name)}" direction="${escapeXml(p.direction)}" type="${escapeXml(p.portType)}"/>`).join('')}</Ports>\n` +
          `    </UnitOperation>`
      )
      .join('\n');

    const pluginXml = manifest.externalPlugins
      .map(
        (p) =>
          `    <ExternalPlugin id="${escapeXml(p.id)}" clsid="${escapeXml(p.clsid)}" type="${escapeXml(p.type)}" url="${escapeXml(p.url)}">\n` +
          `      <Name>${escapeXml(p.name)}</Name>\n` +
          `    </ExternalPlugin>`
      )
      .join('\n');

    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<CapeOpenManifest specVersion="${escapeXml(manifest.specVersion)}" clsid="${escapeXml(manifest.provider.clsid)}">\n` +
      `  <Provider>\n` +
      `    <Name>${escapeXml(manifest.provider.name)}</Name>\n` +
      `    <Description>${escapeXml(manifest.provider.description)}</Description>\n` +
      `    <Version>${escapeXml(manifest.provider.componentVersion)}</Version>\n` +
      `  </Provider>\n` +
      `  <ThermoPropertyPackages>\n${thermoXml}\n  </ThermoPropertyPackages>\n` +
      `  <UnitOperations>\n${unitXml}\n  </UnitOperations>\n` +
      `  <ExternalPlugins>\n${pluginXml}\n  </ExternalPlugins>\n` +
      `  <RpcMethods>\n${manifest.rpcMethods.map((m) => `    <Method>${escapeXml(m)}</Method>`).join('\n')}\n  </RpcMethods>\n` +
      `</CapeOpenManifest>`
    );
  }

  createCapeOpenManifest(formatOrOptions = 'json') {
    const format = typeof formatOrOptions === 'string'
      ? formatOrOptions.toLowerCase()
      : String(formatOrOptions?.format || 'json').toLowerCase();

    const thermoPackages = Array.from(this.thermoPackages.entries()).map(([id, pkg]) => ({
      id,
      model: pkg.model,
      clsid: pkg.clsid,
      name: pkg.GetComponentName(),
      description: pkg.GetComponentDescription(),
      version: pkg.version,
      supportedInterfaces: [
        'ICapeIdentification',
        'ICapeThermoCompounds',
        'ICapeThermoPropertyRoutine',
        'ICapeThermoEquilibriumRoutine',
      ],
      supportedFlashes: ['TP', 'PH', 'BubblePoint', 'DewPoint'],
    }));

    const unitOperations = Array.from(this.unitOperations.entries()).map(([id, unit]) => ({
      id,
      unitType: unit.unitType,
      clsid: unit.clsid,
      name: unit.GetComponentName(),
      description: unit.GetComponentDescription(),
      version: unit.version,
      ports: unit.GetPorts(),
      parameters: unit.GetParameters(),
      supportedInterfaces: ['ICapeIdentification', 'ICapeUnit', 'ICapeUnitReport'],
    }));

    const manifest = {
      schema: 'CAPE-OPEN-1.1/1.2',
      specVersion: CAPE_OPEN_SPEC_VERSION,
      provider: this.toJSON(),
      thermoPackages,
      unitOperations,
      externalPlugins: this.listExternalPlugins(),
      rpcMethods: [...CAPE_OPEN_RPC_METHODS],
    };
    const xml = this._manifestToXml(manifest);

    if (format === 'xml') return xml;
    return { ...manifest, xml };
  }

  _resolveIdentificationTarget(params = {}) {
    if (params?.package || params?.model) {
      return this.getThermoPackage(params.package || params.model);
    }
    if (params?.unitType) {
      return this.getUnitOperation(params.unitType);
    }
    if (params?.id) {
      const idStr = String(params.id).trim();
      for (const pkg of this.thermoPackages.values()) {
        if (pkg.model.toLowerCase() === idStr.toLowerCase() || pkg.clsid === idStr || pkg.name === idStr) return pkg;
      }
      for (const unit of this.unitOperations.values()) {
        if (unit.unitType === idStr.toLowerCase() || unit.clsid === idStr || unit.name === idStr) return unit;
      }
      throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, `Unknown component id "${idStr}"`);
    }
    return this;
  }

  handleCapeOpenRpc(request) {
    let req = request;
    if (typeof request === 'string') {
      try {
        req = JSON.parse(request);
      } catch {
        return {
          jsonrpc: '2.0',
          id: null,
          error: { code: CAPE_OPEN_JSONRPC_ERRORS.PARSE_ERROR, message: 'Parse error: invalid JSON' },
        };
      }
    }

    if (
      !req ||
      typeof req !== 'object' ||
      Array.isArray(req) ||
      req.jsonrpc !== '2.0' ||
      typeof req.method !== 'string' ||
      req.method.trim().length === 0
    ) {
      return {
        jsonrpc: '2.0',
        id: req && typeof req === 'object' && !Array.isArray(req) && req.id !== undefined ? req.id : null,
        error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_REQUEST, message: 'Invalid Request' },
      };
    }

    const id = req.id !== undefined ? req.id : null;
    const method = req.method.trim();
    const params = req.params ?? {};

    if (!CAPE_OPEN_RPC_METHODS.includes(method)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: CAPE_OPEN_JSONRPC_ERRORS.METHOD_NOT_FOUND, message: `Method not found: ${method}` },
      };
    }

    if (params !== undefined && (typeof params !== 'object' || Array.isArray(params))) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, message: 'Invalid params: expected object' },
      };
    }

    try {
      let result;
      switch (method) {
        case 'cape.manifest': {
          const fmt = params?.format === 'xml' ? 'xml' : 'json';
          const m = this.createCapeOpenManifest(fmt);
          result = fmt === 'xml' ? { format: 'xml', xml: m } : m;
          break;
        }
        case 'ICapeIdentification.GetComponentName': {
          const target = this._resolveIdentificationTarget(params);
          result = { name: target.GetComponentName(), clsid: target.clsid };
          break;
        }
        case 'ICapeIdentification.GetComponentDescription': {
          const target = this._resolveIdentificationTarget(params);
          result = { description: target.GetComponentDescription(), clsid: target.clsid };
          break;
        }
        case 'ICapeThermo.GetCompoundList': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          result = { package: pkg.model, compounds: pkg.GetCompoundList() };
          break;
        }
        case 'ICapeThermo.GetCompoundConstant': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          result = pkg.GetCompoundConstant(params.props, params.compIds || params.compounds);
          break;
        }
        case 'ICapeThermo.GetTDependentProperty': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          result = pkg.GetTDependentProperty(params.props, params.T_K ?? params.temperature, params.compIds || params.compounds);
          break;
        }
        case 'ICapeThermo.CalcSinglePhaseProp': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          const material = params.material || {
            T_K: params.T_K ?? params.temperature,
            P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition,
            compounds: params.compounds,
          };
          result = pkg.CalcSinglePhaseProp(params.props, params.phase || 'liquid', material);
          break;
        }
        case 'ICapeThermo.CalcTwoPhaseProp': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          const material = params.material || {
            T_K: params.T_K ?? params.temperature,
            P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition,
            compounds: params.compounds,
            phases: params.phases,
          };
          result = pkg.CalcTwoPhaseProp(params.props, material);
          break;
        }
        case 'ICapeThermo.CalcEquilibrium': {
          const pkg = this.getThermoPackage(params.package || params.model || 'PR');
          const material = params.material || {
            T_K: params.T_K ?? params.temperature,
            P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition,
            compounds: params.compounds,
          };
          const specs = params.specs || {
            T_K: params.T_K ?? params.temperature,
            P_Pa: params.P_Pa ?? params.pressure,
            H_target_kJ_mol: params.H_target_kJ_mol ?? params.H_kJ_mol,
          };
          result = pkg.CalcEquilibrium(params.flashType || 'TP', specs, material);
          break;
        }
        case 'ICapeUnit.GetPorts': {
          if (!params.unitType) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "unitType"');
          }
          const unit = this.getUnitOperation(params.unitType);
          result = { unitType: unit.unitType, ports: unit.GetPorts() };
          break;
        }
        case 'ICapeUnit.GetParameters': {
          if (!params.unitType) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "unitType"');
          }
          const unit = this.getUnitOperation(params.unitType);
          result = { unitType: unit.unitType, parameters: unit.GetParameters() };
          break;
        }
        case 'ICapeUnit.Validate': {
          if (!params.unitType) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "unitType"');
          }
          const unit = this.getUnitOperation(params.unitType, params.options);
          result = unit.Validate({ inlets: params.inlets, parameters: params.parameters });
          break;
        }
        case 'ICapeUnit.Calculate': {
          if (!params.unitType) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "unitType"');
          }
          if (!params.inlets || typeof params.inlets !== 'object' || Object.keys(params.inlets).length === 0) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "inlets"');
          }
          const unit = new CapeUnitOperation(params.unitType, params.options || {});
          const calc = unit.Calculate({ inlets: params.inlets, parameters: params.parameters });
          if (!calc.valid) {
            throw new CapeRpcError(
              CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS,
              `Unit validation failed: ${(calc.errors || []).join('; ') || calc.report}`
            );
          }
          result = calc;
          break;
        }
        case 'ICapeUnit.ProduceReport': {
          if (!params.unitType) {
            throw new CapeRpcError(CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, 'Missing required parameter "unitType"');
          }
          const unit = this.getUnitOperation(params.unitType);
          if (params.inlets) {
            const tempUnit = new CapeUnitOperation(params.unitType, params.options || {});
            tempUnit.Calculate({ inlets: params.inlets, parameters: params.parameters });
            result = { unitType: tempUnit.unitType, report: tempUnit.ProduceReport() };
          } else {
            result = { unitType: unit.unitType, report: unit.ProduceReport() };
          }
          break;
        }
      }

      return { jsonrpc: '2.0', id, result };
    } catch (err) {
      if (err instanceof CapeRpcError) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: err.code, message: err.message, ...(err.data !== undefined ? { data: err.data } : {}) },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, message: err?.message || 'Invalid params' },
      };
    }
  }
}

export const defaultCapeOpenRegistry = new CapeOpenRegistry();

export function createCapeOpenManifest(formatOrOptions = 'json') {
  return defaultCapeOpenRegistry.createCapeOpenManifest(formatOrOptions);
}

export function handleCapeOpenRpc(request) {
  return defaultCapeOpenRegistry.handleCapeOpenRpc(request);
}

export default {
  CAPE_OPEN_SPEC_VERSION,
  SUPPORTED_THERMO_MODELS,
  SUPPORTED_UNIT_TYPES,
  CAPE_OPEN_RPC_METHODS,
  CAPE_OPEN_JSONRPC_ERRORS,
  deterministicClsid,
  CapeIdentification,
  CapeThermoMaterialObject,
  CapeThermoPropertyPackage,
  CapeUnitPort,
  CapeUnitOperation,
  CapeOpenRegistry,
  defaultCapeOpenRegistry,
  createCapeOpenManifest,
  handleCapeOpenRpc,
};
