// ============================================================
// ChemFlow Studio v7–v14 + ASURA 2.0 — Web Dashboard & API Server
// Zero dependencies (Node built-in http + fs only).
// Serves:
//   GET  /                    -> public/index.html
//   GET  /viewer3d.html       -> public/viewer3d.html
//   GET  /flowsheet_editor.html -> public/flowsheet_editor.html
//   GET  /dashboard.html      -> public/dashboard.html
//   GET  /pyodide_bridge.js   -> public/pyodide_bridge.js
//   GET  /api/health          -> service health & version
//   GET  /api/plant           -> demo plant units + costing + footprint
//   GET  /api/hen             -> HEN pinch analysis (?deltaTmin=10&carbonPrice=80)
//   GET  /api/water           -> water network minimization
//   GET  /api/economics       -> dynamic NPV/IRR/payback (?discountRate=0.1&taxRate=0.21)
//   GET  /api/optimize        -> optimal deltaT_min & Pareto curve
//   GET  /api/pareto          -> Pareto trade-off curve (?steps=26&co2Weight=5)
//   GET  /api/asura2/domains  -> all 10 ASURA 2.0 domains metadata
//   GET  /api/asura2/benchmarks -> live executable benchmark suite results
//   GET  /api/asura2/convert  -> DomainConverter (?category=temperature&value=25&from=C&to=F)
//   GET  /api/asura2/flowsheet -> mixed-domain recycle plant solve (?method=auto)
//   GET  /api/ai/status       -> AI gateway availability + active model
//   POST /api/ai/suggest      -> AI flowsheet review (rules fallback if gateway offline)
//   POST /api/ai/optimize     -> AI operating-point optimization
//   POST /api/ai/chat         -> AI Q&A with canvas actions
//   POST /api/ai/build        -> AI builds a flowsheet from a prompt (units + connections)
//   POST /api/import/dwsim    -> parse uploaded .dwxmz or .xml DWSIM file
//   POST /api/import/dwsim/flowsheet -> parse DWSIM file into editor-style flowsheet
//   GET  /api/thermo/advanced -> advanced thermo models (?model=overview|pcsaft|gerg_2008|electrolyte|pitzer|...)
//   POST /api/thermo/advanced -> advanced thermo model payload (full JSON body)
//   GET  /api/thermo/advanced/models -> model registry with assumptions
//   GET  /api/dynamics/pressure-flow -> pressure-flow network transient (?tFinal=&dt=)
//   POST /api/dynamics/pressure-flow -> pressure-flow network transient (JSON overrides)
//   POST /api/export/dwsim    -> export flowsheet to DWSIM XML or .dwxmz (?format=xml|dwxmz)
//   GET  /api/dwsim/capabilities -> DWSIM interop capabilities
//   GET  /api/dwsim/models    -> thermo model mapping table
//   POST /api/dynamics/flowsheet -> dynamic flowsheet transient with recycle coupling options
// ============================================================

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  buildDemoPlant,
  evaluateDemoPlant,
  runPinchAnalysisFromUnits,
  calculateFreshwaterMinimization,
  runCombinedAnalysis,
  calculateFootprintFromUnits,
  optimizeDeltaTmin,
  optimizeMultiobjective,
  EconomicEvaluator,
  ASURA2_DOMAINS,
  DomainConverter,
  runExecutableBenchmarks,
  asura2,
} from './src/index.mjs';
import { calculatePFDavg, calculateSILFromPFD, generateHAZOPWorksheet, runLOPAAnalysis } from './src/safety/hazop_sil.mjs';
import { api521FireCaseHeatInput, api521ThermalExpansion, api521FlareStackSizing, screenREACHSubstances } from './src/compliance/api521_reach.mjs';
import { evaluateFlowsheetLCA } from './src/lca/lca_engine.mjs';
import { computeMaterialCircularityIndicator, computeWaterRecycleRatio, computeWasteToResourceYield, evaluateProcessCircularity } from './src/circular/circular_economy.mjs';
import { valueExpansionOption, valueAbandonmentOption, compareStaticVsFlexibleNPV } from './src/finance/real_options.mjs';
import { PIDController, zieglerNicholsTune, imcTune, simulateClosedLoop } from './src/control/controllers.mjs';
import { runMonteCarlo } from './src/uq/monte_carlo.mjs';
import { activityCoeff } from './src/plugins/thermo/activity.mjs';
import { solveCSTRTransient, solvePFRTransient } from './src/dynamics/reactor_transient.mjs';
import { runFlowsheetTransient } from './src/dynamics/dynamic_flowsheet.mjs';
import { sizeEquipment } from './src/sizing/equipment_sizing.mjs';

import {
  listComponents,
  registerPseudoComponents,
  normalizeComposition,
  componentData,
  mixtureCpKjPerKgK,
  latentHeatKjPerKg,
  rachfordRice,
} from './src/thermo.mjs';
import { generatePseudoComponents, apiToSG, sgToAPI } from './src/thermo/petroleum_assay.mjs';
import { solveFlowsheet } from './src/solver/flowsheet_solver.mjs';
import {
  CAPE_OPEN_JSONRPC_ERRORS,
  CapeUnitOperation,
  defaultCapeOpenRegistry,
  createCapeOpenManifest,
  handleCapeOpenRpc,
} from './src/interop/cape_open.mjs';
import thermoAdvRoutes from './src/plugins/server/routes_thermo_adv.mjs';
import pressureFlowRoutes from './src/plugins/server/routes_dynamics_pf.mjs';
import reliefBlowdownRoutes from './src/plugins/server/routes_relief_blowdown.mjs';
import econTciRoutes from './src/plugins/server/routes_econ_tci.mjs';
import {
  exportToHysysXml,
  importHysysXml,
  hysysToFlowsheet,
  getHysysCapabilities,
} from './src/import/hysys_xml.mjs';
import {
  isWindowsComAvailable,
  probePowerShell,
  probeComCapeOpen,
  getComCapabilities,
  listRegisteredCapeOpenCom,
} from './src/interop/cape_open_com.mjs';
import {
  getUpdateStatus,
  checkForUpdates,
  applyUpdate,
  rollbackUpdate,
  resolveDefaultAppDir,
} from './src/updater.mjs';
import {
  flowsheetToDwsim,
  dwsimToFlowsheet,
  verifyDwsimRoundTrip,
  getDwsimCapabilities,
  mapThermoModelToDwsim,
  mapDwsimThermoToChemflow,
} from './src/interop/dwsim_bridge.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const MAX_CASES = 100;

class HttpError extends Error {
  constructor(statusCode, message, details = undefined) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Wrap a plugin GET route map so validation errors become HTTP 400 responses
 * instead of 500 internal errors.
 */
function wrapPluginGetRoutes(routeMap) {
  const wrapped = {};
  for (const [path, handler] of Object.entries(routeMap || {})) {
    wrapped[path] = async (url) => {
      try {
        return await handler(url);
      } catch (err) {
        throw new HttpError(400, err?.message || String(err));
      }
    };
  }
  return wrapped;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function numberParam(url, name, fallback) {
  const v = url.searchParams.get(name);
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function strictNumberParam(url, name, fallback, { min = -Infinity, max = Infinity, integer = false, clampToRange = false } = {}) {
  const v = url.searchParams.get(name);
  if (v == null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) {
    throw new HttpError(400, `Invalid numeric query parameter "${name}": ${v}`);
  }
  if (integer && !Number.isInteger(n)) {
    throw new HttpError(400, `Query parameter "${name}" must be an integer: ${v}`);
  }
  if (clampToRange) {
    if (n <= 0 && min > 0) {
      throw new HttpError(400, `Query parameter "${name}" must be > 0 (got ${v})`);
    }
    return clamp(integer ? Math.round(n) : n, min, max);
  }
  if (n < min || n > max) {
    throw new HttpError(400, `Query parameter "${name}" out of range [${min}, ${max}]: ${v}`);
  }
  return n;
}

function plantPayload() {
  const full = evaluateDemoPlant();
  return {
    units: full.units.map((u) => ({
      name: u.name,
      type: u.type,
      solved: u.solved,
      T: u.state.T,
      P: u.state.P,
      m_dot: u.state.m_dot,
      phase: u.state.phase,
      duty: u.results.duty || 0,
      power: u.results.power || 0,
    })),
    costs: full.costs,
    installedCAPEX: full.installedCAPEX,
    footprint: full.footprint,
  };
}

function economicsPayload(url) {
  const discountRate = clamp(numberParam(url, 'discountRate', 0.1), 0.005, 0.5);
  const taxRate = clamp(numberParam(url, 'taxRate', 0.21), 0, 0.6);
  const carbonPrice = clamp(numberParam(url, 'carbonPrice', 80), 0, 1000);

  const { units } = buildDemoPlant();
  const full = evaluateDemoPlant();
  const econ = new EconomicEvaluator({ projectLife: 15, discountRate, taxRate });
  econ.addYearlyCAPEX('Installed equipment', full.installedCAPEX, 0);
  econ.addYearlyCAPEX('Contingency', full.installedCAPEX * 0.15, 0);
  const foot = calculateFootprintFromUnits(units, { carbonPrice });
  for (let y = 1; y <= 15; y++) {
    econ.addYearlyOPEX('Utilities', 400000, y);
    econ.addYearlyOPEX('Labor and maintenance', 180000, y);
    econ.addYearlyOPEX('Carbon cost', foot.co2eCostPerYear || 0, y);
    econ.addYearlyRevenue('Product sales', 1100000, y);
  }
  const dynamic = econ.calculateDynamicNPV();
  return {
    params: { discountRate, taxRate, carbonPrice, projectLife: 15 },
    installedCAPEX: full.installedCAPEX,
    npv: dynamic.npv,
    irr: dynamic.irr,
    paybackYear: dynamic.paybackYear,
    cashFlows: dynamic.cashFlows,
    depreciation: econ.getDepreciationSchedule('MACRS'),
  };
}

function henPayload(url) {
  const deltaTmin = clamp(numberParam(url, 'deltaTmin', 10), 1, 80);
  const carbonPrice = clamp(numberParam(url, 'carbonPrice', 80), 0, 1000);
  const { units } = buildDemoPlant();
  const pinch = runPinchAnalysisFromUnits(units, deltaTmin, { carbonPrice });
  const combined = runCombinedAnalysis(units, deltaTmin, { carbonPrice });
  return { deltaTmin, carbonPrice, pinch, combined };
}

function optimizePayload() {
  const { units } = buildDemoPlant();
  const best = optimizeDeltaTmin(units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, carbonPrice: 80 });
  const pareto = optimizeMultiobjective(units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, steps: 26, co2Weight: 5 });
  return { best, pareto };
}

function convertPayload(url) {
  const category = (url.searchParams.get('category') || 'temperature').toLowerCase();
  const value = numberParam(url, 'value', 25);
  const from = url.searchParams.get('from') || 'C';
  const to = url.searchParams.get('to') || 'F';
  const fnMap = {
    temperature: 'convertTemperature',
    energy: 'convertEnergy',
    power: 'convertPower',
    pressure: 'convertPressure',
    flow: 'convertFlow',
    mass: 'convertMass',
    volume: 'convertVolume',
    area: 'convertArea',
  };
  const fnName = fnMap[category];
  if (!fnName || typeof DomainConverter[fnName] !== 'function') {
    throw new HttpError(400, `Unsupported conversion category: ${category}`);
  }
  const result = DomainConverter[fnName](value, from, to);
  return { category, value, from, to, result };
}

function flowsheetPayload(url) {
  const method = url.searchParams.get('method') || 'auto';
  if (!['auto', 'direct', 'wegstein', 'broyden', 'anderson'].includes(method)) {
    throw new HttpError(400, `Unsupported tear acceleration method "${method}"`);
  }
  const plant = asura2.flowsheetSolver.buildMixedDomainPlant();
  const res = asura2.flowsheetSolver.solveFlowsheet(plant, { method, tolerance: 1e-8, maxIterations: 200 });
  return {
    name: plant.name || 'ASURA 2.0 Mixed-Domain Recycle Plant',
    converged: res.converged,
    activeMethod: res.activeMethod,
    methodsTried: res.methodsTried,
    iterations: res.iterations,
    tearStreams: res.tearEdges,
    evaluationOrder: res.evaluationOrder,
    balances: {
      totalMassIn_kg_s: res.totalMassIn_kg_s,
      totalMassOut_kg_s: res.totalMassOut_kg_s,
      massBalanceError_kg_s: res.massBalanceError_kg_s,
      relativeMassError: res.relativeMassError,
      energyBalance: res.energyBalance,
    },
    convergenceHistory: res.convergenceHistory,
    nodes: plant.nodes.map((n) => ({ id: n.id, type: n.type, domain: n.domain })),
    edges: plant.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, fromPort: e.fromPort, toPort: e.toPort, isTear: !!e.isTear })),
    streams: res.edges,
  };
}

// ============================================================
// AI layer: local agy-byom gateway (Gemini-compatible) + offline rules fallback
// ============================================================
const AI_GATEWAY_URL = (process.env.AI_GATEWAY_URL || process.env.GOOGLE_GEMINI_BASE_URL || 'http://127.0.0.1:24180').replace(/\/+$/, '');
const AI_MODEL = process.env.AI_MODEL || 'deepseek-v4.1-flash-free';
const AI_TIMEOUT_MS = Math.max(5000, Number(process.env.AI_TIMEOUT_MS || 60000));
const AI_TYPES = new Set(['feed', 'product', 'mixer', 'hx', 'cstr', 'distillation', 'electrolyzer', 'fuel-cell', 'pem-electrolyzer', 'mesh-column', 'materials-reactor', 'water-treatment', 'corrosion-monitor']);

function parseAIJson(text) {
  let t = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch { /* try substring */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* ignore */ }
  }
  throw new Error('AI response was not valid JSON');
}

async function callAI({ system, prompt, maxTokens = 1400, temperature = 0.2, json = true }) {
  const url = `${AI_GATEWAY_URL}/v1beta/models/${encodeURIComponent(AI_MODEL)}:generateContent`;
  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`AI gateway unreachable at ${AI_GATEWAY_URL}: ${err.name === 'TimeoutError' ? 'timeout' : err.message}`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`AI gateway HTTP ${res.status}: ${text.slice(0, 240)}`);
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('AI gateway returned non-JSON response'); }
  const out = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!out) throw new Error('AI returned an empty response');
  return json ? parseAIJson(out) : out;
}

function sanitizeFlowsheet(input) {
  const units = Array.isArray(input?.units)
    ? input.units.filter((u) => u && u.id).slice(0, 80).map((u) => ({
        id: String(u.id).slice(0, 48),
        type: AI_TYPES.has(String(u.type)) ? String(u.type) : String(u.type || 'feed').slice(0, 32),
        properties: {
          flowMode: u.properties?.flowMode === 'molar' ? 'molar' : 'mass',
          flowRate: Number(u.properties?.flowRate) || 0,
          temp: Number(u.properties?.temp) || 0,
          pressure: Number(u.properties?.pressure) || 0,
        },
      }))
    : [];
  const ids = new Set(units.map((u) => u.id));
  const connections = Array.isArray(input?.connections)
    ? input.connections
        .filter((c) => c && ids.has(c.from) && ids.has(c.to) && c.from !== c.to)
        .slice(0, 120)
        .map((c, i) => ({ id: String(c.id || `S-${i + 1}`).slice(0, 48), from: String(c.from), to: String(c.to) }))
    : [];
  return { units, connections };
}

function sanitizeApply(action, flowsheet) {
  if (!action || typeof action !== 'object') return null;
  const ids = new Set(flowsheet.units.map((u) => u.id));
  const connIds = new Set(flowsheet.connections.map((c) => c.id));
  if (action.kind === 'set_property' && ids.has(String(action.unit))) {
    const key = String(action.key || '');
    if (key === 'flowMode') return ['mass', 'molar'].includes(action.value) ? { kind: 'set_property', unit: String(action.unit), key, value: action.value } : null;
    if (['flowRate', 'temp', 'pressure'].includes(key)) {
      const v = Number(action.value);
      return Number.isFinite(v) ? { kind: 'set_property', unit: String(action.unit), key, value: v } : null;
    }
    return null;
  }
  if (action.kind === 'connect' && ids.has(String(action.from)) && ids.has(String(action.to)) && action.from !== action.to) {
    return { kind: 'connect', from: String(action.from), to: String(action.to) };
  }
  if (action.kind === 'delete_connection' && connIds.has(String(action.id))) {
    return { kind: 'delete_connection', id: String(action.id) };
  }
  if (action.kind === 'delete_unit' && ids.has(String(action.id))) {
    return { kind: 'delete_unit', id: String(action.id) };
  }
  if (action.kind === 'add_unit' && AI_TYPES.has(String(action.type))) {
    const props = action.properties && typeof action.properties === 'object' ? action.properties : {};
    return {
      kind: 'add_unit',
      type: String(action.type),
      ...(action.id ? { id: String(action.id).slice(0, 48) } : {}),
      properties: {
        flowMode: props.flowMode === 'molar' ? 'molar' : 'mass',
        flowRate: Number(props.flowRate) || 10,
        temp: Number(props.temp) || 25,
        pressure: Number(props.pressure) || 1,
      },
    };
  }
  return null;
}

function sanitizeSuggestions(raw, flowsheet) {
  const list = Array.isArray(raw?.suggestions) ? raw.suggestions : [];
  return list.slice(0, 8).map((s, i) => ({
    id: String(s?.id || `AI-${String(i + 1).padStart(2, '0')}`).slice(0, 24),
    title: String(s?.title || 'Suggestion').slice(0, 120),
    severity: ['low', 'medium', 'high'].includes(s?.severity) ? s.severity : 'medium',
    rationale: String(s?.rationale || '').slice(0, 600),
    action: String(s?.action || '').slice(0, 320),
    target: String(s?.target || 'plant').slice(0, 80),
    apply: sanitizeApply(s?.apply, flowsheet),
  }));
}

function localSuggest(flowsheet) {
  const { units, connections } = flowsheet;
  const suggestions = [];
  const push = (s) => suggestions.push({ id: `L-${String(suggestions.length + 1).padStart(2, '0')}`, ...s });
  if (!units.length) {
    return { summary: 'Canvas is empty. Add a Feed, core units and a Product to begin.', suggestions: [] };
  }
  const inDeg = new Map(units.map((u) => [u.id, 0]));
  const outDeg = new Map(units.map((u) => [u.id, 0]));
  connections.forEach((c) => {
    outDeg.set(c.from, (outDeg.get(c.from) || 0) + 1);
    inDeg.set(c.to, (inDeg.get(c.to) || 0) + 1);
  });
  units.forEach((u) => {
    const isEnd = u.type === 'feed' || u.type === 'product';
    if (!isEnd && (inDeg.get(u.id) || 0) === 0) {
      push({ title: `${u.id} has no inlet stream`, severity: 'high', rationale: `${u.id} (${u.type}) is not connected from any upstream unit, so mass cannot reach it.`, action: `Connect an upstream unit to ${u.id}.`, target: u.id, apply: null });
    }
    if (!isEnd && (outDeg.get(u.id) || 0) === 0) {
      push({ title: `${u.id} has no outlet stream`, severity: 'high', rationale: `${u.id} (${u.type}) has no downstream consumer; its outlet is unaccounted for.`, action: `Add a Product unit or connect ${u.id} to a downstream unit.`, target: u.id, apply: null });
    }
  });
  if (!units.some((u) => u.type === 'product')) {
    push({ title: 'No product stream defined', severity: 'high', rationale: 'A flowsheet without a Product unit cannot close the mass balance or report recovery.', action: 'Add a Product unit and connect the final separation outlet to it.', target: 'plant', apply: null });
  }
  if (units.filter((u) => u.type === 'feed').length > 1 && !units.some((u) => u.type === 'mixer')) {
    push({ title: 'Multiple feeds without a mixer', severity: 'medium', rationale: 'Several feed streams enter the plant but no Mixer consolidates them before processing.', action: 'Add a Mixer and connect all feeds to it.', target: 'plant', apply: null });
  }
  const dist = units.find((u) => u.type === 'distillation');
  const reactorUpstream = units.find((u) => ['mixer', 'cstr', 'hx'].includes(u.type));
  if (dist && reactorUpstream) {
    const hasRecycle = connections.some((c) => c.from === dist.id && c.to === reactorUpstream.id);
    if (!hasRecycle && !connections.some((c) => c.from === dist.id && ['mixer', 'cstr', 'hx'].includes(units.find((u) => u.id === c.to)?.type))) {
      push({ title: 'No recycle from distillation overhead', severity: 'medium', rationale: `${dist.id} overhead typically still contains unreacted material; recycling it back to ${reactorUpstream.id} improves yield and cuts raw-material cost.`, action: `Add a recycle stream from ${dist.id} back to ${reactorUpstream.id}.`, target: dist.id, apply: { kind: 'connect', from: dist.id, to: reactorUpstream.id } });
    }
  }
  units.forEach((u) => {
    const t = u.properties.temp;
    const p = u.properties.pressure;
    if (t > 450) push({ title: `${u.id} temperature is very high`, severity: 'medium', rationale: `Outlet temperature ${t} °C exceeds typical equipment limits and may require high-alloy materials.`, action: 'Review heat integration or reduce operating temperature.', target: u.id, apply: null });
    if (p > 60) push({ title: `${u.id} pressure exceeds typical piping class`, severity: 'medium', rationale: `Pressure ${p} bar is above common 40–50 bar ANSI classes; CAPEX will increase.`, action: 'Check whether operating pressure can be reduced.', target: u.id, apply: null });
  });
  if (!units.some((u) => ['hx', 'heater', 'condenser', 'heat-exchanger'].includes(u.type))) {
    push({ title: 'No heat exchange equipment', severity: 'low', rationale: 'No heat exchanger is present; heating/cooling duties may be unaccounted for.', action: 'Add a Heat Exchanger where thermal duty is required.', target: 'plant', apply: null });
  }
  const summary = suggestions.length
    ? `Rule-based review found ${suggestions.length} item(s) to check across ${units.length} units and ${connections.length} streams.`
    : `No obvious structural issues found across ${units.length} units and ${connections.length} streams.`;
  return { summary, suggestions: suggestions.slice(0, 8) };
}

async function aiSuggestPayload(body) {
  const flowsheet = sanitizeFlowsheet(body?.flowsheet || body);
  const fallback = localSuggest(flowsheet);
  const system = [
    'You are ChemFlow AI, a senior chemical process engineer.',
    'Analyze the given flowsheet (units with type/properties and connections) for process feasibility, safety, energy efficiency and control gaps.',
    'Return ONLY valid JSON in this exact shape:',
    '{"summary": string, "suggestions": [{"id": "S-01", "title": string, "severity": "low"|"medium"|"high", "rationale": string, "action": string, "target": string, "apply": null | {"kind":"set_property","unit":"<existing id>","key":"flowRate"|"temp"|"pressure"|"flowMode","value": number|string} | {"kind":"connect","from":"<existing id>","to":"<existing id>"} | {"kind":"delete_connection","id":"<existing stream id>"} | {"kind":"add_unit","type":"feed|product|mixer|hx|cstr|distillation|electrolyzer|fuel-cell|pem-electrolyzer|mesh-column|materials-reactor|water-treatment|corrosion-monitor","properties":{"flowRate":number,"temp":number,"pressure":number}} | {"kind":"delete_unit","id":"<existing id>"}}]}',
    'Rules: use ONLY existing unit and stream ids from the flowsheet; give 3 to 6 concise, specific suggestions; include a non-null apply object only when the change is concrete and safe to execute automatically (never invent a new unit id unless adding a new unit).',
  ].join(' ');
  try {
    const result = await callAI({
      system,
      prompt: `Flowsheet JSON:\n${JSON.stringify(flowsheet)}\n\nReturn the JSON analysis now.`,
      maxTokens: 1600,
    });
    const suggestions = sanitizeSuggestions(result, flowsheet);
    return { source: 'ai', model: AI_MODEL, summary: String(result?.summary || 'Analysis complete.').slice(0, 700), suggestions };
  } catch (err) {
    return { source: 'local-rules', model: 'rule-based fallback', summary: fallback.summary, suggestions: fallback.suggestions, warning: err.message };
  }
}

async function aiOptimizePayload(body) {
  const flowsheet = sanitizeFlowsheet(body?.flowsheet || body);
  const system = [
    'You are ChemFlow AI, a senior process optimization engineer.',
    'Propose a safe, concrete operating-point improvement for the flowsheet: adjust flow rates, temperatures or pressures on EXISTING units only.',
    'Return ONLY valid JSON: {"summary": string, "changes": [{"unit": "<existing id>", "key": "temp"|"pressure"|"flowRate", "value": number, "reason": string}], "expectedBenefits": [string]}',
    'Keep changes realistic (no more than ~25% departure from the current values unless clearly unsafe), target 2 to 6 changes, and reference only existing unit ids.',
  ].join(' ');
  try {
    const result = await callAI({
      system,
      prompt: `Flowsheet JSON:\n${JSON.stringify(flowsheet)}\n\nReturn the JSON optimization plan now.`,
      maxTokens: 1100,
    });
    const ids = new Set(flowsheet.units.map((u) => u.id));
    const changes = (Array.isArray(result?.changes) ? result.changes : [])
      .filter((c) => c && ids.has(String(c.unit)) && ['temp', 'pressure', 'flowRate'].includes(String(c.key)) && Number.isFinite(Number(c.value)))
      .slice(0, 8)
      .map((c) => ({ unit: String(c.unit), key: String(c.key), value: Number(c.value), reason: String(c.reason || '').slice(0, 240) }));
    const benefits = (Array.isArray(result?.expectedBenefits) ? result.expectedBenefits : []).slice(0, 6).map((b) => String(b).slice(0, 220));
    return { source: 'ai', model: AI_MODEL, summary: String(result?.summary || 'Optimization plan ready.').slice(0, 700), changes, expectedBenefits: benefits };
  } catch (err) {
    return { source: 'local-rules', model: 'rule-based fallback', summary: `Optimization requires the AI gateway (${err.message}). Try AI Suggest for rule-based checks.`, changes: [], expectedBenefits: [], warning: err.message };
  }
}

async function aiChatPayload(body) {
  const flowsheet = sanitizeFlowsheet(body?.flowsheet || body);
  const message = String(body?.message || '').slice(0, 900).trim();
  if (!message) throw new Error('Message is required');
  const history = Array.isArray(body?.history)
    ? body.history.slice(-8).map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.content || '').slice(0, 600)}`).join('\n')
    : '';
  const system = [
    'You are ChemFlow AI, an expert chemical process engineering assistant embedded in a flowsheet editor.',
    'Answer concisely and practically. You may propose canvas actions using the same apply schema as AI suggestions.',
    'Return ONLY valid JSON: {"reply": string, "actions": [{"kind":"set_property","unit":"<existing id>","key":"flowRate"|"temp"|"pressure"|"flowMode","value":number|string} | {"kind":"connect","from":"<existing id>","to":"<existing id>"} | {"kind":"delete_connection","id":"<existing id>"} | {"kind":"add_unit","type":"feed|product|mixer|hx|cstr|distillation|electrolyzer|fuel-cell|pem-electrolyzer|mesh-column|materials-reactor|water-treatment|corrosion-monitor","properties":{"flowRate":number,"temp":number,"pressure":number}}]}',
    'Only include actions when the user explicitly asks to change the flowsheet or a change is clearly beneficial; otherwise return an empty actions array. Use only existing ids.',
  ].join(' ');
  try {
    const result = await callAI({
      system,
      prompt: `${history ? `Conversation so far:\n${history}\n\n` : ''}Current flowsheet JSON:\n${JSON.stringify(flowsheet)}\n\nUser: ${message}`,
      maxTokens: 900,
    });
    const actions = (Array.isArray(result?.actions) ? result.actions : []).map((a) => sanitizeApply(a, flowsheet)).filter(Boolean).slice(0, 6);
    return { source: 'ai', model: AI_MODEL, reply: String(result?.reply || '').slice(0, 2000), actions };
  } catch (err) {
    const fb = localSuggest(flowsheet);
    return {
      source: 'local-rules', model: 'rule-based fallback',
      reply: `AI gateway unavailable (${err.message}). Offline review: ${fb.summary}`,
      actions: [], warning: err.message,
    };
  }
}

async function aiBuildPayload(body) {
  const message = String(body?.message || '').slice(0, 900).trim();
  if (!message) throw new Error('Message is required');
  const domain = String(body?.domain || 'general').slice(0, 48).trim();
  const domainHint = domain && domain !== 'general'
    ? `Target industry domain: ${domain}. Prefer domain-appropriate unit types (e.g. petroleum->distillation/mesh-column/hx, renewable->electrolyzer/pem-electrolyzer/fuel-cell, environmental->water-treatment, materials->materials-reactor/corrosion-monitor) and realistic operating conditions.`
    : '';
  const system = [
    'You are ChemFlow AI, a senior chemical process engineer.',
    'Build a complete chemical flowsheet from the user request.',
    domainHint,
    'Return ONLY valid JSON: {"summary": string, "units": [{"id": string, "type": "feed"|"product"|"mixer"|"hx"|"cstr"|"distillation"|"electrolyzer"|"fuel-cell"|"pem-electrolyzer"|"mesh-column"|"materials-reactor"|"water-treatment"|"corrosion-monitor", "properties": {"flowMode": "mass"|"molar", "flowRate": number, "temp": number, "pressure": number}}], "connections": [{"id": string, "from": string, "to": string}]}',
    'Rules: include at least one feed and one product; make sure every non-feed unit has an inlet and every non-product unit has an outlet; use sensible default properties (flowRate kg/s, temp degC, pressure bar); keep unit ids short alphanumeric like F-101, M-101.',
  ].filter(Boolean).join(' ');
  try {
    const result = await callAI({
      system,
      prompt: 'User request: ' + message + '\n\nReturn the JSON flowsheet now.',
      maxTokens: 1400,
    });
    const units = Array.isArray(result?.units) ? result.units : [];
    const connections = Array.isArray(result?.connections) ? result.connections : [];
    return { source: 'ai', model: AI_MODEL, domain, summary: String(result?.summary || 'Flowsheet built.').slice(0, 700), units, connections };
  } catch (err) {
    return { source: 'local-rules', model: 'rule-based fallback', domain, summary: 'AI gateway unavailable (' + err.message + '). Could not build flowsheet.', units: [], connections: [], warning: err.message };
  }
}

async function aiStatusPayload() {
  let available = false;
  let detail = '';
  try {
    const r = await fetch(`${AI_GATEWAY_URL}/studio`, { signal: AbortSignal.timeout(2500) });
    available = r.status < 500;
    detail = `HTTP ${r.status}`;
  } catch (err) {
    detail = err.name === 'TimeoutError' ? 'timeout' : String(err.message || err);
  }
  return { available, gateway: AI_GATEWAY_URL, model: AI_MODEL, detail, provider: 'agy-byom local gateway (Gemini-compatible)' };
}

// ============================================================
// AI ACCEPTANCE TRACKING WITH PREFERENCE MODELING
// ============================================================
// Tracks user acceptance/rejection of AI recommendations to auto-tune
// recommendation confidence over time. All data stored in memory and
// persisted to localStorage. No external dependencies.
//
// API: POST /api/ai/acceptance  { panel, recId, accepted, recType }
// Utility: getAcceptanceRate(panel) -> float 0-1
// Utility: getPreferenceRate(panel, recType) -> float 0-1 per recommendation type
// ============================================================
const acceptanceStore = {
  data: [],
  // Track which recommendation type each decision belongs to
  recordDecision(panel, recId, accepted, recType) {
    this.data.push({ 
      timestamp: Date.now(), 
      panel, 
      recId, 
      accepted, 
      recType: recType || 'unknown' 
    });
    if (this.data.length > 200) this.data.shift();
    this.updateConfidence();
  },
  // Per-type acceptance rates with auto-tuned confidence
  typeRates: {},  // { panel: { recType: { acceptedCount, rejectedCount, rate, confidence } } }
  
  updateConfidence() {
    const panels = [...new Set(this.data.map(d => d.panel))];
    this.typeRates = {};
    
    for (const panel of panels) {
      this.typeRates[panel] = {};
      const panelData = this.data.filter(d => d.panel === panel);
      
      // Get all unique recTypes for this panel
      const recTypes = [...new Set(panelData.map(d => d.recType))];
      
      for (const recType of recTypes) {
        const typeData = panelData.filter(d => d.recType === recType);
        const acceptedCount = typeData.filter(d => d.accepted).length;
        const rejectedCount = typeData.length - acceptedCount;
        const rate = typeData.length > 0 ? acceptedCount / typeData.length : 0;
        
        // Auto-tune confidence: if frequently rejected, lower confidence
        // Base confidence starts at 0.5, adjust based on acceptance rate
        let confidence = 0.5; // neutral starting point
        if (rate > 0.7) confidence = 1.0;  // high acceptance -> full confidence
        else if (rate < 0.3) confidence = 0.2;  // low acceptance -> reduced confidence
        else confidence = 0.5 + (rate - 0.3) * 1.5;  // gradual adjustment
        
        this.typeRates[panel][recType] = {
          acceptedCount,
          rejectedCount,
          rate: rate.toFixed(3),
          confidence: confidence.toFixed(3)
        };
      }
    }
    
    // Persist to localStorage
    try {
      const allRates = {};
      for (const panel of panels) {
        allRates[panel] = this.typeRates[panel];
      }
      localStorage.setItem('ai_acceptance_prefs', JSON.stringify(allRates));
    } catch (e) {
      // localStorage not available in this environment, skip persistence
    }
  },
  
  getConfidence(panel, recType) {
    if (this.typeRates[panel] && this.typeRates[panel][recType]) {
      return parseFloat(this.typeRates[panel][recType].confidence);
    }
    // Fallback to overall confidence
    const panelData = this.data.filter(d => d.panel === panel);
    return panelData.length > 0
      ? panelData.filter(d => d.accepted).length / panelData.length
      : 0;
  },
  
  getPreferenceRate(panel, recType) {
    if (this.typeRates[panel] && this.typeRates[panel][recType]) {
      return parseFloat(this.typeRates[panel][recType].rate);
    }
    return 0;
  }
};

// Record AI recommendation acceptance via API
app.post('/api/ai/acceptance', express.json(), (req, res) => {
  try {
    const { panel, recId, accepted, recType } = req.body;
    if (panel == null || recId == null || accepted == null) {
      return res.status(400).json({ error: 'panel, recId, and accepted are required' });
    }
    acceptanceStore.recordDecision(String(panel), Number(recId), Boolean(accepted), String(recType || 'unknown'));
    res.json({
      success: true,
      confidence: acceptanceStore.getConfidence(String(panel), String(recType || 'unknown')),
      totalDecisions: acceptanceStore.data.length,
      preferenceRate: acceptanceStore.getPreferenceRate(String(panel), String(recType || 'unknown'))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get acceptance preferences per panel and recType
app.get('/api/ai/acceptance/preferences', (req, res) => {
  try {
    const panel = req.query.panel ? String(req.query.panel) : null;
    const recType = req.query.recType ? String(req.query.recType) : null;
    
    if (panel) {
      const preferenceRate = acceptanceStore.getPreferenceRate(panel, recType || 'unknown');
      const confidence = acceptanceStore.getConfidence(panel, recType || 'unknown');
      res.json({ 
        success: true, 
        panel, 
        recType: recType || 'unknown', 
        preferenceRate, 
        confidence 
      });
    } else {
      // Return all panels' preferences
      const allPrefs = {};
      const panels = [...new Set(acceptanceStore.data.map(d => d.panel))];
      for (const p of panels) {
        allPrefs[p] = {
          preferenceRate: acceptanceStore.getPreferenceRate(p, 'unknown'),
          confidence: acceptanceStore.getConfidence(p, 'unknown')
        };
      }
      res.json({ success: true, preferences: allPrefs });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Helper for client-side: get stored acceptance rate for a panel

// Helper for client-side: get stored acceptance rate for a panel
function getAcceptanceRate(panel) {
  try {
    const stored = JSON.parse(localStorage.getItem('ai_acceptance_rates') || '{}');
    return stored[String(panel)] || 0;
  } catch (e) {
    return 0;
  }
}

const staticFiles = {
  '/': { file: 'workbench.html', type: 'text/html; charset=utf-8' },
  '/workbench.html': { file: 'workbench.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/viewer3d.html': { file: 'viewer3d.html', type: 'text/html; charset=utf-8' },
  '/flowsheet_editor.html': { file: 'flowsheet_editor.html', type: 'text/html; charset=utf-8' },
  '/dashboard.html': { file: 'dashboard.html', type: 'text/html; charset=utf-8' },
  '/pyodide_bridge.js': { file: 'pyodide_bridge.js', type: 'application/javascript; charset=utf-8' },
  '/theme.css': { file: 'theme.css', type: 'text/css; charset=utf-8' },
};

const routes = {
  '/api/health': () => ({
    status: 'ok',
    service: 'chemflow-asura2',
    version: '2.0.0',
    coreVersion: '14.0.0',
    domains: ASURA2_DOMAINS.length,
    time: new Date().toISOString(),
  }),
  '/api/plant': () => plantPayload(),
  '/api/hen': (url) => henPayload(url),
  '/api/water': () => calculateFreshwaterMinimization(buildDemoPlant().units),
  '/api/economics': (url) => economicsPayload(url),
  '/api/optimize': () => optimizePayload(),
  '/api/pareto': (url) => {
    const { units } = buildDemoPlant();
    const steps = clamp(Math.round(numberParam(url, 'steps', 26)), 5, 120);
    const co2Weight = Math.max(0, numberParam(url, 'co2Weight', 5));
    return optimizeMultiobjective(units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, steps, co2Weight });
  },
  '/api/asura2/domains': () => ({ count: ASURA2_DOMAINS.length, domains: ASURA2_DOMAINS }),
  '/api/asura2/benchmarks': () => runExecutableBenchmarks(),
  '/api/asura2/convert': (url) => convertPayload(url),
  '/api/asura2/flowsheet': (url) => flowsheetPayload(url),
  '/api/ai/status': () => aiStatusPayload(),
  '/api/safety': () => {
    const pfdAvg = calculatePFDavg(0.01, '1oo2');
    const sil = calculateSILFromPFD(pfdAvg);
    const hazop = generateHAZOPWorksheet({ parameters: ['Temperature', 'Pressure', 'Flow'], guideWords: ['HIGH', 'LOW', 'NO'] });
    const lopa = runLOPAAnalysis({ initiatingEventFrequency: 0.1, ipfPFD: [pfdAvg], tolerableRiskTarget: 1e-5 });
    const fire = api521FireCaseHeatInput({ diameter: 2.5, liquidHeight: 1.5, coefficient: 1.0, fluxFraction: 0.85 });
    const thermal = api521ThermalExpansion({ density: 850, diameter: 2, height: 2, beta: 0.0005, tempChange: 30 });
    const flare = api521FlareStackSizing({ vaporRate: 500, vaporVelocity: 8, dischargeCoeff: 0.85, temperature: 50, molecularWeight: 80 });
    const reach = screenREACHSubstances('50-32-8');
    return { pfdAvg, sil, lopa, hazopRows: hazop.length, hazopSample: hazop.slice(0, 6), api521: { fire, thermal, flare }, reach };
  },
  '/api/lca': () => {
    const flowsheet = [
      { id: 'P-101', name: 'Feed Pump', feedstocks: [], utilities: [{ name: 'electricity_grid', amount: 35 }], solvents: [] },
      { id: 'H-101', name: 'Preheater', feedstocks: [{ name: 'ethane', amount_kg: 120 }], utilities: [{ name: 'natural_gas_boiler', amount: 1800 }], solvents: [] },
      { id: 'EV-101', name: 'Evaporator', feedstocks: [], utilities: [{ name: 'steam_condensate', amount: 420 }], solvents: [{ name: 'water', amount_kg: 80 }] },
      { id: 'C-101', name: 'Condenser', feedstocks: [], utilities: [{ name: 'cooling_water_tower', amount: 1500 }], solvents: [] },
    ];
    return evaluateFlowsheetLCA(flowsheet);
  },
  '/api/circular': () => {
    const mci = computeMaterialCircularityIndicator({ virgin_kg: 40, recycled_kg: 30, reused_kg: 20 });
    const wrr = computeWaterRecycleRatio({ total_water_l: 1000, recycled_water_l: 520 });
    const wrte = computeWasteToResourceYield({ material_recovered_kg: 22, total_waste_kg: 50 });
    return evaluateProcessCircularity({ mci: mci.mci, wrr: wrr.wrr, wrte: wrte.wrte, ci_carbon: 2.5, product_output_kg: 100 });
  },
  '/api/real-options': (url) => {
    const baseNPV = numberParam(url, 'baseNPV', 2307550);
    const vol = clamp(numberParam(url, 'sigma', 0.25), 0.05, 1.0);
    const expansion = valueExpansionOption(2300000, 1800000, 3, 0.05, vol);
    const abandonment = valueAbandonmentOption(2300000, 1400000, 3, 0.05, vol);
    return { expansion, abandonment, sigma: vol, comparison: compareStaticVsFlexibleNPV(baseNPV, expansion, abandonment) };
  },
  '/api/control': () => {
    const zn = zieglerNicholsTune({ criticalGain: 2.4, criticalPeriod: 12, method: 'PID' });
    const imc = imcTune({ processGain: 1.0, processTimeConstant: 5.0, processDeadTime: 1.0 });
    const sim = simulateClosedLoop({
      controller: new PIDController({ Kp: imc.Kp, Ki: imc.Ki, Kd: imc.Kd, outputMin: -10, outputMax: 10 }),
      setpoint: 1.0, simulationTime: 40, dt: 0.5, initialPV: 0,
    });
    return { zieglerNichols: zn, imc, stepResponse: sim };
  },
  '/api/uq': () => {
    const res = runMonteCarlo(
      (p) => (p.revenue - p.opex) * (1 - p.tax) * p.factor - p.capex,
      {
        revenue: { dist: 'normal', mean: 1100000, std: 90000 },
        opex: { dist: 'normal', mean: 580000, std: 40000 },
        tax: { dist: 'uniform', min: 0.19, max: 0.23 },
        factor: { dist: 'normal', mean: 7.6, std: 0.25 },
        capex: { dist: 'normal', mean: 795128, std: 50000 },
      },
      { samples: 400, seed: 42 }
    );
    return {
      nSamples: res.nSamples ?? 400,
      mean: res.mean,
      std: res.std,
      p5: res.p5 ?? res.percentiles?.p5,
      p50: res.p50 ?? res.median ?? res.percentiles?.p50,
      p95: res.p95 ?? res.percentiles?.p95,
      min: res.min,
      max: res.max,
      sensitivity: res.sensitivity || null,
      rawKeys: Object.keys(res),
    };
  },
  '/api/thermo/components': () => {
    const components = listComponents();
    return { count: components.length, components };
  },
  '/api/thermo/assay': (url) => {
    const nCuts = strictNumberParam(url, 'nCuts', 8, { min: 1, max: 50, integer: true, clampToRange: false });
    const rawApi = url.searchParams.get('apiBulk');
    let apiBulk = 38.5;
    if (rawApi !== null && rawApi !== '') {
      const parsedApi = Number(rawApi);
      if (!Number.isFinite(parsedApi) || parsedApi <= -131.5 || parsedApi > 150) {
        throw new HttpError(400, `Invalid apiBulk "${rawApi}": must be finite and in (-131.5, 150]`);
      }
      apiBulk = parsedApi;
    }
    return generatePseudoComponents({
      name: 'Default Light Crude D86 Assay',
      apiBulk,
      d86_C: [
        { volPct: 0, temp_C: 38 },
        { volPct: 10, temp_C: 92 },
        { volPct: 30, temp_C: 165 },
        { volPct: 50, temp_C: 245 },
        { volPct: 70, temp_C: 332 },
        { volPct: 90, temp_C: 428 },
        { volPct: 100, temp_C: 495 },
      ],
    }, nCuts);
  },
  '/api/thermo/activity': async (url) => {
    const model = (url.searchParams.get('model') || 'NRTL').toUpperCase();
    const T_K = clamp(numberParam(url, 'T', 350), 150, 1200);
    const compStr = url.searchParams.get('comp') || 'ethanol:0.5,water:0.5';
    const comp = {};
    for (const pair of compStr.split(',')) {
      const [k, v] = pair.split(':');
      if (k && v !== undefined && v !== '') {
        const num = Number(v);
        if (!Number.isFinite(num) || num < 0) {
          throw new HttpError(400, `Invalid mole fraction for "${k.trim()}": ${v}`);
        }
        comp[k.trim()] = num;
      }
    }
    if (Object.keys(comp).length === 0 || Object.values(comp).reduce((s, v) => s + v, 0) <= 0) {
      throw new HttpError(400, 'Composition must contain positive mole fractions');
    }
    try {
      return await activityCoeff(comp, T_K, model);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  },
  '/api/distillation/mesh': (url) => {
    const model = url.searchParams.get('model') || 'NRTL-RK';
    if (!VALID_MESH_MODELS.has(String(model).toUpperCase())) {
      throw new HttpError(400, `Unknown thermodynamic model "${model}". Use PR, SRK, NRTL-RK, eNRTL, or ideal.`);
    }
    const nStages = strictNumberParam(url, 'stages', 12, { min: 4, max: 40, integer: false, clampToRange: true });
    const nStagesInt = clamp(Math.round(nStages), 4, 40);
    const refluxRatio = strictNumberParam(url, 'reflux', 2.5, { min: 0.3, max: 20, clampToRange: true });
    const rawFeedStage = strictNumberParam(url, 'feedStage', Math.floor(nStagesInt / 2), { min: 1, max: nStagesInt - 2, clampToRange: true });
    const feedStage = clamp(Math.round(rawFeedStage), 1, nStagesInt - 2);
    const pressure_Pa = strictNumberParam(url, 'pressure', 101325, { min: 10000, max: 5e6, clampToRange: true });
    const maxIter = strictNumberParam(url, 'maxIter', 120, { min: 10, max: 200, clampToRange: true });
    const sys = (url.searchParams.get('system') || 'ethanol_water').toLowerCase();
    const feedComp = sys === 'benzene_toluene'
      ? { benzene: 0.5, toluene: 0.5 }
      : { ethanol: 0.4, water: 0.6 };
    try {
      return asura2.rigorousMESH.solveRigorousMESH({
        thermoModel: model,
        nStages: nStagesInt,
        feedStage,
        refluxRatio,
        pressure_Pa,
        maxIter: clamp(Math.round(maxIter), 10, 200),
        feed: {
          m_dot_mol_s: 10,
          z: feedComp,
          T_K: sys === 'benzene_toluene' ? 365 : 355,
          q: 1.0,
        },
        distillateRate: 4.5,
      });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  },
  '/api/cases': () => ({
    count: caseStore.size,
    cases: Array.from(caseStore.values()),
  }),
  // Mounted route plugins: advanced thermodynamics & pressure-flow dynamics.
  // Wrapped so validation errors become HTTP 400 responses.
  ...wrapPluginGetRoutes(thermoAdvRoutes.getRoutes),
  ...wrapPluginGetRoutes(pressureFlowRoutes.getRoutes),
  ...wrapPluginGetRoutes(reliefBlowdownRoutes.getRoutes),
  ...wrapPluginGetRoutes(econTciRoutes.getRoutes),
  '/api/step-response': () => {
    const imc = imcTune({ processGain: 1.0, processTimeConstant: 5.0, processDeadTime: 1.0 });
    const sim = simulateClosedLoop({
      controller: new PIDController({ Kp: imc.Kp, Ki: imc.Ki, Kd: imc.Kd, outputMin: -10, outputMax: 10 }),
      setpoint: 1.0, simulationTime: 40, dt: 0.5, initialPV: 0,
    });
    const times = Array.isArray(sim.timeHistory) ? sim.timeHistory : [];
    const pv = Array.isArray(sim.pvHistory) ? sim.pvHistory : [];
    return {
      type: 'IMC-PID Closed-Loop Step Response',
      setpoint: sim.setpoint ?? 1.0,
      data: times.map((t, i) => ({ time: t, output: pv[i] ?? 0 })),
      metrics: {
        overshootPercent: sim.overshootPercent,
        settlingTime: sim.settlingTime,
        riseTime: sim.riseTime,
        IAE: sim.IAE,
        ISE: sim.ISE,
        steadyStateError: sim.steadyStateError,
        stabilityFlag: sim.stabilityFlag,
      },
    };
  },
  '/api/dwsim/capabilities': () => getDwsimCapabilities(),
  '/api/hysys/capabilities': () => getHysysCapabilities(),
  '/api/cape-open/com/status': async (url) => {
    const refresh = url?.searchParams?.get('refresh') === 'true';
    const base = {
      inProcessCapeOpen: true,
      inProcessRpcEndpoint: '/api/cape-open/rpc',
      manifestEndpoint: '/api/cape-open/manifest',
      comBridgeModule: 'src/interop/cape_open_com.mjs',
      platform: process.platform,
      windowsComAvailable: isWindowsComAvailable(),
    };
    try {
      const caps = await getComCapabilities({ refresh });
      return {
        ...base,
        ...caps,
        status: caps.comAvailable ? 'available' : 'unavailable',
        inProcessCapeOpen: true,
        inProcessRpcEndpoint: '/api/cape-open/rpc',
        manifestEndpoint: '/api/cape-open/manifest',
        comBridgeModule: 'src/interop/cape_open_com.mjs',
        windowsComAvailable: isWindowsComAvailable(),
      };
    } catch (err) {
      return {
        ...base,
        status: 'unavailable',
        powershellAvailable: false,
        comAvailable: false,
        objects: [],
        error: String((err && err.message) || err),
        notes: ['COM CAPE-OPEN status probe failed; in-process CAPE-OPEN JSON-RPC remains available.'],
      };
    }
  },
  '/api/dwsim/models': () => ({
    thermoModels: {
      PR: mapThermoModelToDwsim('PR'),
      SRK: mapThermoModelToDwsim('SRK'),
      'NRTL-RK': mapThermoModelToDwsim('NRTL-RK'),
      UNIQUAC: mapThermoModelToDwsim('UNIQUAC'),
      'IAPWS-IF97': mapThermoModelToDwsim('IAPWS-IF97'),
      ideal: mapThermoModelToDwsim('ideal'),
    },
    mapping: mapDwsimThermoToChemflow('Peng-Robinson (PR)'),
  }),
  '/api/update/status': () => getUpdateStatus(resolveDefaultAppDir()),
  '/api/update/check': async (url) => {
    const appDir = resolveDefaultAppDir();
    const status = getUpdateStatus(appDir);
    const manifestSource = url.searchParams.get('manifest') || status.defaultManifestSource;
    if (!manifestSource) {
      return {
        currentVersion: status.version,
        latestVersion: status.version,
        updateAvailable: false,
        notes: 'No remote or local update manifest configured yet.',
        manifestSource: null,
      };
    }
    try {
      return await checkForUpdates(manifestSource, appDir);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  },
};

/**
 * POST route plugins mounted onto the server: path -> handler(body, url).
 * Errors thrown by plugins are mapped to HTTP 400.
 */
const pluginPostRoutes = {
  ...thermoAdvRoutes.postRoutes,
  ...pressureFlowRoutes.postRoutes,
  ...reliefBlowdownRoutes.postRoutes,
  ...econTciRoutes.postRoutes,
};

// ============================================================
// B2/B5/B6/B7 Helpers: Case Store, Flowsheet Hydration, Assay & MESH
// ============================================================
const caseStore = new Map();

function seedSampleCase() {
  const sample = {
    name: 'Sample Plant',
    savedAt: '2026-01-01T00:00:00.000Z',
    units: [
      { id: 'F-101', type: 'feed', x: 60, y: 90, properties: { flowMode: 'mass', flowRate: 12.5, temp: 25, pressure: 2.0 } },
      { id: 'M-101', type: 'mixer', x: 235, y: 90, properties: { flowMode: 'mass', flowRate: 12.5, temp: 38, pressure: 2.2 } },
      { id: 'HX-101', type: 'hx', x: 235, y: 220, properties: { flowMode: 'mass', flowRate: 12.5, temp: 85, pressure: 2.0 } },
      { id: 'R-101', type: 'cstr', x: 430, y: 150, properties: { flowMode: 'mass', flowRate: 12.5, temp: 120, pressure: 4.0 } },
      { id: 'D-101', type: 'distillation', x: 625, y: 90, properties: { flowMode: 'mass', flowRate: 12.5, temp: 96, pressure: 2.6 } },
      { id: 'P-101', type: 'product', x: 820, y: 90, properties: { flowMode: 'mass', flowRate: 7.4, temp: 40, pressure: 2.4 } },
      { id: 'P-102', type: 'product', x: 820, y: 260, properties: { flowMode: 'mass', flowRate: 5.1, temp: 118, pressure: 2.4 } },
    ],
    connections: [
      { id: 'S-1', from: 'F-101', to: 'M-101' },
      { id: 'S-2', from: 'M-101', to: 'HX-101' },
      { id: 'S-3', from: 'HX-101', to: 'R-101' },
      { id: 'S-4', from: 'R-101', to: 'D-101' },
      { id: 'S-5', from: 'D-101', to: 'P-101' },
      { id: 'S-6', from: 'D-101', to: 'P-102' },
    ],
  };
  caseStore.set(sample.name, sample);
}
seedSampleCase();

function sanitizeCaseName(raw) {
  if (typeof raw !== 'string') throw new HttpError(400, 'Case name must be a non-empty string');
  const trimmed = raw.trim();
  if (!trimmed) throw new HttpError(400, 'Case name must not be empty');
  if (trimmed.length > 64) throw new HttpError(400, 'Case name must be <= 64 characters');
  return trimmed;
}

const VALID_MESH_MODELS = new Set(['IDEAL', 'PR', 'SRK', 'NRTL-RK', 'NRTL_RK', 'NRTL', 'ENRTL']);
const VALID_SOLVER_METHODS = new Set(['auto', 'direct', 'wegstein', 'broyden', 'anderson']);

function sanitizeMeshPayload(body) {
  if (!isPlainObject(body)) throw new HttpError(400, 'MESH distillation payload must be a JSON object');
  const model = String(body.thermoModel ?? body.model ?? 'PR');
  if (!VALID_MESH_MODELS.has(model.toUpperCase())) {
    throw new HttpError(400, `Unknown thermodynamic model "${model}". Use PR, SRK, NRTL-RK, eNRTL, or ideal.`);
  }
  const rawStages = body.nStages ?? body.stages ?? 15;
  if (!Number.isFinite(Number(rawStages)) || Number(rawStages) < 1) {
    throw new HttpError(400, `Invalid nStages/stages: ${rawStages}`);
  }
  const nStages = clamp(Math.round(Number(rawStages)), 3, 60);

  const rawReflux = body.refluxRatio ?? body.reflux ?? 2.5;
  if (!Number.isFinite(Number(rawReflux)) || Number(rawReflux) <= 0) {
    throw new HttpError(400, `Invalid refluxRatio/reflux: ${rawReflux}`);
  }
  const refluxRatio = clamp(Number(rawReflux), 0.1, 50);

  const rawMaxIter = body.maxIter ?? 120;
  if (!Number.isFinite(Number(rawMaxIter)) || Number(rawMaxIter) < 1) {
    throw new HttpError(400, `Invalid maxIter: ${rawMaxIter}`);
  }
  const maxIter = clamp(Math.round(Number(rawMaxIter)), 5, 200);

  const rawPressure = body.pressure_Pa ?? body.pressure ?? 101325;
  if (!Number.isFinite(Number(rawPressure)) || Number(rawPressure) <= 0) {
    throw new HttpError(400, `Invalid pressure_Pa: ${rawPressure}`);
  }
  const pressure_Pa = clamp(Number(rawPressure), 1000, 1e7);

  const rawFeedStage = body.feedStage ?? Math.floor(nStages / 2);
  if (!Number.isFinite(Number(rawFeedStage))) {
    throw new HttpError(400, `Invalid feedStage: ${rawFeedStage}`);
  }
  const feedStage = clamp(Math.round(Number(rawFeedStage)), 1, nStages - 2);

  const rawFeedObj = isPlainObject(body.feed) ? body.feed : null;
  const rawFeedRate = rawFeedObj?.m_dot_mol_s ?? body.feedRate_mol_s ?? body.feedRate ?? 100;
  if (!Number.isFinite(Number(rawFeedRate)) || Number(rawFeedRate) <= 0) {
    throw new HttpError(400, `Invalid feed molar flow rate: ${rawFeedRate}`);
  }
  const feedRate = Number(rawFeedRate);

  const rawComp = rawFeedObj?.z ?? body.feedComposition ?? body.z;
  if (!isPlainObject(rawComp) || Object.keys(rawComp).length === 0) {
    throw new HttpError(400, 'Non-empty feed composition (feed.z or feedComposition) is required');
  }
  let zNorm;
  try {
    zNorm = normalizeComposition(rawComp);
    for (const c of Object.keys(zNorm)) componentData(c);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const rawT = rawFeedObj?.T_K ?? body.feedTemp_K ?? 365;
  if (!Number.isFinite(Number(rawT)) || Number(rawT) <= 0) {
    throw new HttpError(400, `Invalid feed temperature T_K: ${rawT}`);
  }
  const rawQ = rawFeedObj?.q ?? body.q ?? 1.0;
  if (!Number.isFinite(Number(rawQ))) {
    throw new HttpError(400, `Invalid feed thermal quality q: ${rawQ}`);
  }

  const rawDist = body.distillateRate ?? body.distillateRate_mol_s;
  let distillateRate = null;
  if (rawDist !== undefined && rawDist !== null) {
    const d = Number(rawDist);
    if (!Number.isFinite(d) || d <= 0 || d >= feedRate) {
      throw new HttpError(400, `Invalid distillateRate "${rawDist}": must be in (0, ${feedRate})`);
    }
    distillateRate = d;
  }

  return {
    ...(Array.isArray(body.components) && body.components.length ? { components: body.components } : {}),
    thermoModel: model,
    nStages,
    feedStage,
    refluxRatio,
    pressure_Pa,
    maxIter,
    condenserType: body.condenserType || 'total',
    feed: {
      m_dot_mol_s: feedRate,
      z: zNorm,
      T_K: Number(rawT),
      q: Number(rawQ),
    },
    distillateRate,
    ...(Number.isFinite(Number(body.tol)) && Number(body.tol) > 0 ? { tol: Number(body.tol) } : {}),
  };
}

function estimateFlowsheetStreamEnthalpy(stream) {
  const m = stream.m_dot_kg_s || 0;
  if (m <= 0) return 0;
  const T = stream.T_K || 298.15;
  const phase = stream.phase === 'vapor' ? 'vapor' : 'liquid';
  const comp = stream.comp || {};
  const keys = Object.keys(comp);
  if (keys.length === 0) return m * 4.18 * (T - 298.15);
  const molComp = {};
  let totalMol = 0;
  let allKnown = true;
  for (const c of keys) {
    try {
      const n = comp[c] / componentData(c).mw;
      molComp[c] = n;
      totalMol += n;
    } catch {
      allKnown = false;
      break;
    }
  }
  let cp = 2.5;
  if (allKnown && totalMol > 0) {
    for (const c of keys) molComp[c] /= totalMol;
    const cpCalc = mixtureCpKjPerKgK(molComp, 0.5 * (T + 298.15), phase === 'vapor' ? 'gas' : 'liquid');
    if (Number.isFinite(cpCalc) && cpCalc > 0) cp = cpCalc;
  }
  let hSpec = cp * (T - 298.15);
  if (phase === 'vapor' && allKnown) {
    for (const c of keys) hSpec += comp[c] * latentHeatKjPerKg(c, Math.min(T, componentData(c).tc * 0.99));
  }
  return m * hSpec;
}

function normalizeMassComp(massMap, total) {
  const out = {};
  if (total <= 0) return out;
  for (const [c, m] of Object.entries(massMap)) {
    if (m > 0) out[c] = m / total;
  }
  return out;
}

function buildStream(T_K, P_Pa, m_dot_kg_s, comp, phase = 'liquid') {
  const cleanComp = {};
  let sum = 0;
  for (const [k, v] of Object.entries(comp || {})) {
    if (Number.isFinite(v) && v > 0) { cleanComp[k] = v; sum += v; }
  }
  if (sum > 0) for (const k of Object.keys(cleanComp)) cleanComp[k] /= sum;
  const s = { T_K, P_Pa, m_dot_kg_s, comp: cleanComp, phase };
  s.enthalpy_kW = estimateFlowsheetStreamEnthalpy(s);
  return s;
}

function mixFlowsheetInputs(inputs, phaseHint = 'liquid') {
  const streams = Object.values(inputs || {}).filter((s) => s && s.m_dot_kg_s > 0);
  if (streams.length === 0) return buildStream(298.15, 101325, 0, {}, phaseHint);
  let mTotal = 0;
  let hTotal = 0;
  let pMin = Infinity;
  let tSum = 0;
  const compMass = {};
  for (const s of streams) {
    mTotal += s.m_dot_kg_s;
    hTotal += Number.isFinite(s.enthalpy_kW) ? s.enthalpy_kW : estimateFlowsheetStreamEnthalpy(s);
    tSum += s.m_dot_kg_s * (s.T_K || 298.15);
    if (s.P_Pa < pMin) pMin = s.P_Pa;
    for (const [c, f] of Object.entries(s.comp || {})) {
      compMass[c] = (compMass[c] || 0) + s.m_dot_kg_s * f;
    }
  }
  const comp = normalizeMassComp(compMass, mTotal);
  const T_mix = clamp(tSum / Math.max(mTotal, 1e-12), 100, 2000);
  const s = buildStream(T_mix, Number.isFinite(pMin) ? pMin : 101325, mTotal, comp, phaseHint);
  s.enthalpy_kW = hTotal;
  return s;
}

function createHydratedUnitSolver(unit, outPorts) {
  const unitType = String(unit.type || 'mixer').toLowerCase();
  const props = isPlainObject(unit.properties) ? unit.properties : {};
  const hasTemp = props.temp !== undefined && props.temp !== null && Number.isFinite(Number(props.temp));
  const unitT_K = hasTemp ? clamp(Number(props.temp) + 273.15, 50, 2000) : 298.15;
  const unitP_Pa = Math.max(1000, (Number.isFinite(Number(props.pressure)) ? Number(props.pressure) : 1) * 100000);
  const ports = outPorts.length > 0 ? outPorts : ['out'];

  const splitEqual = (stream) => {
    if (ports.length <= 1) return { [ports[0]]: stream };
    const frac = 1 / ports.length;
    const outlets = {};
    for (const p of ports) {
      outlets[p] = buildStream(stream.T_K, stream.P_Pa, stream.m_dot_kg_s * frac, { ...stream.comp }, stream.phase);
    }
    return outlets;
  };

  return (inputs) => {
    if (unitType === 'feed') {
      const feedIn = inputs.feed ? inputs.feed : mixFlowsheetInputs(inputs, 'liquid');
      const outlets = splitEqual(feedIn);
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, duty_kW: hOut - (feedIn.enthalpy_kW || 0), power_kW: 0 };
    }

    const mixed = mixFlowsheetInputs(inputs, 'liquid');
    if (mixed.m_dot_kg_s <= 0) {
      const empty = buildStream(unitT_K, unitP_Pa, 0, {}, 'liquid');
      const outlets = {};
      for (const p of ports) outlets[p] = { ...empty, comp: {} };
      return { outlets, duty_kW: 0, power_kW: 0 };
    }

    if (unitType === 'product' || unitType === 'mixer' || unitType === 'splitter' || unitType === 'corrosion-monitor') {
      const outlets = splitEqual(mixed);
      return { outlets, duty_kW: 0, power_kW: 0 };
    }

    if (unitType === 'pump' || unitType === 'compressor') {
      const isGas = unitType === 'compressor';
      const P_out = Math.max(mixed.P_Pa, unitP_Pa);
      const dP = Math.max(0, P_out - mixed.P_Pa);
      const rho = isGas ? Math.max(1.0, (mixed.P_Pa * 0.03) / (8.314462618 * mixed.T_K)) : 850;
      const eta = 0.75;
      const power_kW = ((mixed.m_dot_kg_s / rho) * dP) / (1000 * eta);
      const dT = Math.min(80, power_kW / Math.max(mixed.m_dot_kg_s * 2.2, 1e-3));
      const T_out = mixed.T_K + (isGas ? 0.8 * dT : 0.3 * dT);
      const out = buildStream(T_out, P_out, mixed.m_dot_kg_s, { ...mixed.comp }, isGas ? 'vapor' : mixed.phase);
      const outlets = splitEqual(out);
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, power_kW, duty_kW: hOut - mixed.enthalpy_kW - power_kW };
    }

    if (unitType === 'hx' || unitType === 'heater' || unitType === 'cooler' || unitType === 'heat-exchanger') {
      const T_out = hasTemp ? unitT_K : mixed.T_K;
      const P_out = props.pressure !== undefined ? unitP_Pa : mixed.P_Pa;
      const out = buildStream(T_out, P_out, mixed.m_dot_kg_s, { ...mixed.comp }, mixed.phase);
      const outlets = splitEqual(out);
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0 };
    }

    if (unitType === 'flash' || unitType === 'flash_separator') {
      const zMol = {};
      const mwMap = {};
      let nTotal = 0;
      for (const [c, w] of Object.entries(mixed.comp)) {
        mwMap[c] = componentData(c).mw;
        zMol[c] = (mixed.m_dot_kg_s * w) / mwMap[c];
        nTotal += zMol[c];
      }
      if (nTotal <= 0) {
        const outlets = splitEqual(mixed);
        return { outlets, duty_kW: 0, power_kW: 0 };
      }
      for (const c of Object.keys(zMol)) zMol[c] /= nTotal;
      const rr = rachfordRice(zMol, unitT_K, unitP_Pa);
      const vMass = {};
      const lMass = {};
      let mV = 0;
      let mL = 0;
      for (const c of Object.keys(zMol)) {
        vMass[c] = rr.beta * nTotal * rr.y[c] * mwMap[c];
        lMass[c] = (1 - rr.beta) * nTotal * rr.x[c] * mwMap[c];
        mV += vMass[c];
        mL += lMass[c];
      }
      const vap = buildStream(unitT_K, unitP_Pa, mV, normalizeMassComp(vMass, mV), 'vapor');
      const liq = buildStream(unitT_K, unitP_Pa, mL, normalizeMassComp(lMass, mL), 'liquid');
      let outlets;
      if (ports.length === 1) {
        outlets = { [ports[0]]: buildStream(unitT_K, unitP_Pa, mixed.m_dot_kg_s, { ...mixed.comp }, rr.beta > 0.5 ? 'vapor' : 'liquid') };
      } else if (ports.length === 2) {
        outlets = { [ports[0]]: vap, [ports[1]]: liq };
      } else {
        outlets = { [ports[0]]: vap };
        const liqFrac = 1 / (ports.length - 1);
        for (let i = 1; i < ports.length; i++) {
          outlets[ports[i]] = buildStream(unitT_K, unitP_Pa, mL * liqFrac, { ...liq.comp }, 'liquid');
        }
      }
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0, meta: { betaMolar: rr.beta } };
    }

    if (unitType === 'distillation' || unitType === 'mesh-column') {
      if (ports.length === 1) {
        const out = buildStream(unitT_K, unitP_Pa, mixed.m_dot_kg_s, { ...mixed.comp }, 'liquid');
        return { outlets: { [ports[0]]: out }, duty_kW: out.enthalpy_kW - mixed.enthalpy_kW, power_kW: 0 };
      }
      if (ports.length === 2) {
        const comps = Object.keys(mixed.comp);
        const sortedByTb = comps.slice().sort((a, b) => componentData(a).tb - componentData(b).tb);
        const lightCut = Math.max(1, Math.ceil(sortedByTb.length / 2));
        const lightSet = new Set(sortedByTb.slice(0, lightCut));
        const distMass = {};
        const botMass = {};
        let mDist = 0;
        let mBot = 0;
        for (const c of comps) {
          const mC = mixed.m_dot_kg_s * mixed.comp[c];
          const frac = comps.length === 1 ? 0.5 : (lightSet.has(c) ? 0.75 : 0.25);
          distMass[c] = mC * frac;
          botMass[c] = mC * (1 - frac);
          mDist += distMass[c];
          mBot += botMass[c];
        }
        const dist = buildStream(Math.max(250, unitT_K - 12), unitP_Pa, mDist, normalizeMassComp(distMass, mDist), 'liquid');
        const bot = buildStream(unitT_K + 15, unitP_Pa, mBot, normalizeMassComp(botMass, mBot), 'liquid');
        const outlets = { [ports[0]]: dist, [ports[1]]: bot };
        const hOut = dist.enthalpy_kW + bot.enthalpy_kW;
        return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0 };
      }
      const out = buildStream(unitT_K, unitP_Pa, mixed.m_dot_kg_s, { ...mixed.comp }, 'liquid');
      const outlets = splitEqual(out);
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0 };
    }

    if (unitType === 'cstr' || unitType === 'reactor' || unitType === 'materials-reactor') {
      const comps = Object.keys(mixed.comp);
      const reactant = comps.reduce((best, c) => ((mixed.comp[c] || 0) > (mixed.comp[best] || 0) ? c : best), comps[0]);
      const product = comps.find((c) => c !== reactant) || (reactant === 'water' ? 'hydrogen' : 'water');
      const kRate = 1.5e4 * Math.exp(-50000 / (8.314462618 * unitT_K));
      const conv = Math.min(0.85, (kRate * 30) / (1 + kRate * 30));
      const mass = {};
      for (const c of comps) mass[c] = mixed.m_dot_kg_s * mixed.comp[c];
      const reacted = (mass[reactant] || 0) * conv;
      mass[reactant] = Math.max(0, (mass[reactant] || 0) - reacted);
      mass[product] = (mass[product] || 0) + reacted;
      const out = buildStream(unitT_K, unitP_Pa, mixed.m_dot_kg_s, normalizeMassComp(mass, mixed.m_dot_kg_s), 'liquid');
      const outlets = splitEqual(out);
      const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
      return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0, meta: { conversion: conv, reactant, product } };
    }

    // electrolyzer, pem-electrolyzer, water-treatment, fuel-cell, and general units: conserve mass & energy
    const out = buildStream(unitT_K, unitP_Pa, mixed.m_dot_kg_s, { ...mixed.comp }, mixed.phase);
    const outlets = splitEqual(out);
    const hOut = Object.values(outlets).reduce((s, st) => s + st.enthalpy_kW, 0);
    return { outlets, duty_kW: hOut - mixed.enthalpy_kW, power_kW: 0 };
  };
}

function hydrateEditorFlowsheet(units, connections) {
  if (!Array.isArray(units) || units.length === 0) {
    throw new HttpError(400, 'Flowsheet must provide a non-empty units array');
  }
  const unitMap = new Map();
  for (const u of units) {
    if (!isPlainObject(u) || typeof u.id !== 'string' || !u.id.trim()) {
      throw new HttpError(400, 'Every unit must be an object with a non-empty string id');
    }
    if (unitMap.has(u.id)) {
      throw new HttpError(400, `Duplicate unit id "${u.id}"`);
    }
    unitMap.set(u.id, u);
  }

  const conns = Array.isArray(connections) ? connections : [];
  const inCount = new Map(units.map((u) => [u.id, 0]));
  const outPortsMap = new Map(units.map((u) => [u.id, []]));
  const edges = [];

  for (let i = 0; i < conns.length; i++) {
    const c = conns[i];
    if (!isPlainObject(c) || !unitMap.has(c.from) || !unitMap.has(c.to)) {
      throw new HttpError(400, `Connection at index ${i} references unknown unit(s): ${c?.from} -> ${c?.to}`);
    }
    const outIdx = outPortsMap.get(c.from).length;
    const fromPort = c.fromPort || `out_${outIdx}`;
    outPortsMap.get(c.from).push(fromPort);

    const inIdx = inCount.get(c.to);
    inCount.set(c.to, inIdx + 1);
    const toPort = c.toPort || `in_${inIdx}`;

    edges.push({
      id: String(c.id || `S-${i + 1}`),
      from: c.from,
      fromPort,
      to: c.to,
      toPort,
      ...(c.initialGuess ? { initialGuess: c.initialGuess } : {}),
      ...(c.isTear !== undefined ? { isTear: Boolean(c.isTear) } : {}),
    });
  }

  const defaultComp = { water: 0.5, ethanol: 0.3, toluene: 0.2 };
  const feeds = {};
  const nodes = units.map((u) => {
    const props = isPlainObject(u.properties) ? u.properties : {};
    const outPorts = outPortsMap.get(u.id);
    if (String(u.type || '').toLowerCase() === 'feed') {
      const T_K = (Number.isFinite(Number(props.temp)) ? Number(props.temp) : 25) + 273.15;
      const P_Pa = Math.max(1000, (Number.isFinite(Number(props.pressure)) ? Number(props.pressure) : 1) * 100000);
      const m_dot_kg_s = Math.max(0, Number.isFinite(Number(props.flowRate)) ? Number(props.flowRate) : 10);
      let comp = defaultComp;
      if (isPlainObject(props.composition) && Object.keys(props.composition).length > 0) {
        try {
          comp = normalizeComposition(props.composition);
          for (const k of Object.keys(comp)) componentData(k);
        } catch (err) {
          throw new HttpError(400, `Invalid feed composition on "${u.id}": ${err.message}`);
        }
      }
      feeds[`${u.id}:feed`] = { T_K, P_Pa, m_dot_kg_s, comp, phase: 'liquid' };
    }
    return {
      id: u.id,
      type: String(u.type || 'mixer'),
      domain: u.domain || 'chemical',
      state: u.state || {},
      solve: createHydratedUnitSolver(u, outPorts),
    };
  });

  return { nodes, edges, feeds };
}

function readBodyBuffer(req, maxBytes = MAX_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, `Upload exceeds limit of ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname;
  const send = (status, body, contentType = 'application/json; charset=utf-8') => {
    res.writeHead(status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  };

  try {
    if (req.method === 'DELETE') {
      if (path.startsWith('/api/cases/')) {
        const rawSlug = path.slice('/api/cases/'.length);
        let decoded;
        try {
          decoded = decodeURIComponent(rawSlug);
        } catch {
          throw new HttpError(400, 'Malformed case name URI encoding');
        }
        const name = sanitizeCaseName(decoded);
        if (!caseStore.has(name)) {
          throw new HttpError(404, `Case "${name}" not found`);
        }
        caseStore.delete(name);
        return send(200, JSON.stringify({ ok: true, deleted: name }));
      }
      return send(404, JSON.stringify({ error: 'Not found', path }));
    }

    if (req.method === 'POST') {
      // Plugin POST routes (advanced thermo, pressure-flow dynamics). Bodies may be
      // empty for GET-like simulations, so read text and tolerate empty input.
      if (pluginPostRoutes[path]) {
        let pluginBody;
        if (path === '/api/dynamics/pressure-flow') {
          const buf = await readBodyBuffer(req);
          const text = buf.toString('utf8').trim();
          if (!text) {
            pluginBody = {};
          } else {
            try { pluginBody = JSON.parse(text); } catch { throw new HttpError(400, 'Request body must be valid JSON'); }
          }
        } else {
          pluginBody = await readJsonBody(req);
        }
        if (path === '/api/thermo/advanced' && !isPlainObject(pluginBody)) {
          throw new HttpError(400, 'Request body must be a JSON object');
        }
        try {
          const result = await pluginPostRoutes[path](pluginBody, url);
          return send(200, JSON.stringify(result));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/export/dwsim') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'DWSIM export payload must be a JSON object');
        const fmt = (url.searchParams.get('format') || body.format || 'xml').toLowerCase();
        if (fmt !== 'xml' && fmt !== 'dwxmz') {
          throw new HttpError(400, `Unsupported DWSIM export format "${fmt}"; use xml or dwxmz`);
        }
        const flowsheet = isPlainObject(body.flowsheet) ? body.flowsheet : body;
        const units = flowsheet.units || flowsheet.nodes;
        if (!Array.isArray(units) || units.length === 0) {
          throw new HttpError(400, 'DWSIM export requires a flowsheet with at least one unit');
        }
        let exported;
        try {
          exported = flowsheetToDwsim(flowsheet, {
            format: fmt,
            fileName: url.searchParams.get('filename') || undefined,
          });
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        if (url.searchParams.get('verify') === 'true' || body.verify === true) {
          return send(200, JSON.stringify({ ...verifyDwsimRoundTrip(flowsheet), format: exported.format, fileName: exported.fileName }));
        }
        const payloadBytes = exported.format === 'dwxmz' ? exported.buffer : exported.xml;
        return send(200, payloadBytes, exported.contentType);
      }
      if (path === '/api/export/hysys') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'HYSYS export payload must be a JSON object');
        const flowsheet = isPlainObject(body.flowsheet) ? body.flowsheet : body;
        const units = flowsheet.units || flowsheet.nodes;
        if (!Array.isArray(units) || units.length === 0) {
          throw new HttpError(400, 'HYSYS export requires a flowsheet with at least one unit');
        }
        let xml;
        try {
          xml = exportToHysysXml(flowsheet);
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        const safeName = String(flowsheet.name || 'chemflow_hysys')
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'chemflow_hysys';
        res.writeHead(200, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeName}_hysys.xml"`,
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(xml);
      }
      if (path === '/api/update/apply') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Update payload must be a JSON object');
        const appDir = resolveDefaultAppDir();
        const status = getUpdateStatus(appDir);
        const manifestSource = typeof body.manifestSource === 'string' && body.manifestSource.trim()
          ? body.manifestSource.trim()
          : (typeof body.pakFile === 'string' && body.pakFile.trim() ? null : status.defaultManifestSource);
        try {
          const result = await applyUpdate({
            manifestSource,
            pakFile: typeof body.pakFile === 'string' && body.pakFile.trim() ? body.pakFile.trim() : undefined,
            expectedSha256: typeof body.expectedSha256 === 'string' ? body.expectedSha256.trim() : undefined,
            newVersion: typeof body.newVersion === 'string' ? body.newVersion.trim() : undefined,
            force: body.force === true,
            appDir,
          });
          return send(200, JSON.stringify(result));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/update/rollback') {
        try {
          const result = rollbackUpdate(resolveDefaultAppDir());
          return send(200, JSON.stringify(result));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/import/hysys/flowsheet') {
        const body = await readBodyBuffer(req);
        if (!body.length) throw new HttpError(400, 'Empty upload body');
        const filename = url.searchParams.get('filename') || '';
        const extHint = filename.includes('.') ? filename.substring(filename.lastIndexOf('.')).toLowerCase() : undefined;
        try {
          const parsed = await importHysysXml(body, extHint);
          return send(200, JSON.stringify({ parsed, flowsheet: hysysToFlowsheet(parsed) }));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/import/hysys') {
        const body = await readBodyBuffer(req);
        if (!body.length) throw new HttpError(400, 'Empty upload body');
        const filename = url.searchParams.get('filename') || '';
        const extHint = filename.includes('.') ? filename.substring(filename.lastIndexOf('.')).toLowerCase() : undefined;
        try {
          const parsed = await importHysysXml(body, extHint);
          return send(200, JSON.stringify(parsed));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/import/dwsim/flowsheet') {
        const body = await readBodyBuffer(req);
        if (!body.length) throw new HttpError(400, 'Empty upload body');
        const filename = url.searchParams.get('filename') || '';
        const extHint = filename.includes('.') ? filename.substring(filename.lastIndexOf('.')).toLowerCase() : undefined;
        const parsed = await asura2.dwsimXml.importDWSIM(body, extHint);
        return send(200, JSON.stringify({ parsed, flowsheet: dwsimToFlowsheet(parsed) }));
      }
      if (path === '/api/import/dwsim') {
        const body = await readBodyBuffer(req);
        if (!body.length) {
          return send(400, JSON.stringify({ error: 'Empty upload body' }));
        }
        const filename = url.searchParams.get('filename') || '';
        const extHint = filename.includes('.') ? filename.substring(filename.lastIndexOf('.')).toLowerCase() : undefined;
        const parsed = await asura2.dwsimXml.importDWSIM(body, extHint);
        return send(200, JSON.stringify(parsed));
      }
      if (path === '/api/thermo/activity') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');
        const comp = body.composition ?? body.comp ?? { ethanol: 0.5, water: 0.5 };
        if (!isPlainObject(comp) || Object.keys(comp).length === 0) {
          throw new HttpError(400, 'Composition must be a non-empty object');
        }
        let sumComp = 0;
        for (const [k, v] of Object.entries(comp)) {
          const num = Number(v);
          if (!Number.isFinite(num) || num < 0) {
            throw new HttpError(400, `Invalid mole fraction for "${k}": ${v}`);
          }
          sumComp += num;
        }
        if (sumComp <= 0) {
          throw new HttpError(400, 'Composition sum must be > 0');
        }
        const rawT = body.T_K ?? body.T;
        if (rawT !== undefined && rawT !== null && (!Number.isFinite(Number(rawT)) || Number(rawT) <= 0)) {
          throw new HttpError(400, `Invalid temperature T_K: ${rawT}`);
        }
        const T_K = clamp(rawT !== undefined && rawT !== null ? Number(rawT) : 350, 150, 1200);
        const model = String(body.model || 'NRTL').toUpperCase();
        try {
          const result = await activityCoeff(comp, T_K, model, body);
          return send(200, JSON.stringify(result));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/thermo/assay') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Assay payload must be a JSON object');
        const rawCuts = body.nCuts ?? 8;
        const nCuts = Number(rawCuts);
        if (!Number.isInteger(nCuts) || nCuts < 1 || nCuts > 50) {
          throw new HttpError(400, `nCuts must be an integer between 1 and 50 (got ${rawCuts})`);
        }
        if (body.sgBulk !== undefined && (!Number.isFinite(Number(body.sgBulk)) || Number(body.sgBulk) <= 0)) {
          throw new HttpError(400, `Invalid sgBulk: ${body.sgBulk}`);
        }
        if (body.apiBulk !== undefined && (!Number.isFinite(Number(body.apiBulk)) || Number(body.apiBulk) <= -131.5)) {
          throw new HttpError(400, `Invalid apiBulk: ${body.apiBulk}`);
        }
        if (body.sgBulk === undefined && body.apiBulk === undefined) {
          throw new HttpError(400, 'Assay must provide either sgBulk or apiBulk');
        }
        const curveKey = ['d86_C', 'd86_K', 'tbp_K', 'tbp_C'].find((k) => Array.isArray(body[k]) && body[k].length > 0);
        if (!curveKey) {
          throw new HttpError(400, 'Assay must provide non-empty d86_C, d86_K, tbp_K, or tbp_C curve points');
        }
        const isCelsius = curveKey.endsWith('_C');
        for (let i = 0; i < body[curveKey].length; i++) {
          const pt = body[curveKey][i];
          if (!isPlainObject(pt) || !Number.isFinite(Number(pt.volPct)) || Number(pt.volPct) < 0 || Number(pt.volPct) > 100) {
            throw new HttpError(400, `Invalid volPct at ${curveKey}[${i}]`);
          }
          const tVal = pt.temp_K ?? pt.d86_K ?? pt.tbp_K ?? pt.T_K ?? pt.temp_C ?? pt.d86_C ?? pt.tbp_C ?? pt.T_C;
          if (!Number.isFinite(Number(tVal)) || (isCelsius ? Number(tVal) <= -273.15 : Number(tVal) <= 0)) {
            throw new HttpError(400, `Invalid temperature at ${curveKey}[${i}]`);
          }
        }
        let assayResult;
        try {
          assayResult = generatePseudoComponents(body, nCuts);
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        let registered = [];
        if (body.register === true) {
          if (body.prefix !== undefined && typeof body.prefix !== 'string') {
            throw new HttpError(400, 'prefix must be a string');
          }
          try {
            registered = registerPseudoComponents(assayResult, {
              prefix: body.prefix || '',
              overwrite: body.overwrite ?? true,
            });
          } catch (err) {
            throw new HttpError(400, err.message);
          }
        }
        return send(200, JSON.stringify({ ...assayResult, registered }));
      }
      if (path === '/api/distillation/mesh') {
        const body = await readJsonBody(req);
        const meshOpts = sanitizeMeshPayload(body);
        try {
          const result = asura2.rigorousMESH.solveRigorousMESH(meshOpts);
          return send(200, JSON.stringify(result));
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/dynamics/transient') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');
        const mode = String(body.reactorType || body.mode || 'cstr').toLowerCase();
        const defaults = { A: 5e5, Ea: 45000, deltaH_R: -35000, CA0: 1.0, T0: 320, Tc: 300, F: 1.0, V: 1.0, UA: 100, kCp: 1000, dt: 0.5, tFinal: 40 };
        const params = { ...defaults, ...body };
        const result = mode === 'pfr'
          ? solvePFRTransient({ L: 2.0, N: 10, v: 1.0, Dax: 0.02, ...params })
          : solveCSTRTransient(params);
        return send(200, JSON.stringify({ reactorType: mode, ...result }));
      }
      if (path === '/api/dynamics/flowsheet') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Dynamics flowsheet payload must be a JSON object');
        const fs = isPlainObject(body.flowsheet) ? body.flowsheet : body;
        const units = fs.units;
        const connections = fs.connections || [];
        if (!Array.isArray(units) || units.length === 0) {
          throw new HttpError(400, 'At least one unit is required in units array');
        }
        const rawOpts = body.options;
        if (rawOpts !== undefined && !isPlainObject(rawOpts)) {
          throw new HttpError(400, 'options must be a JSON object');
        }
        const mergedOpts = {};
        for (const k of ['dt', 'tFinal', 'residenceTime_s', 'disturbances', 'A', 'Ea', 'deltaH_R', 'kCp', 'recycleCoupling', 'recycleMethod', 'recycleTolerance', 'maxRecycleIterations']) {
          if (body[k] !== undefined) mergedOpts[k] = body[k];
        }
        if (rawOpts) {
          for (const [k, v] of Object.entries(rawOpts)) {
            if (v !== undefined) mergedOpts[k] = v;
          }
        }
        if (mergedOpts.dt !== undefined && (!Number.isFinite(Number(mergedOpts.dt)) || Number(mergedOpts.dt) <= 0)) {
          throw new HttpError(400, `Invalid dt: ${mergedOpts.dt}`);
        }
        if (mergedOpts.tFinal !== undefined && (!Number.isFinite(Number(mergedOpts.tFinal)) || Number(mergedOpts.tFinal) <= 0)) {
          throw new HttpError(400, `Invalid tFinal: ${mergedOpts.tFinal}`);
        }
        if (mergedOpts.disturbances !== undefined && !Array.isArray(mergedOpts.disturbances)) {
          throw new HttpError(400, 'disturbances must be an array');
        }
        if (mergedOpts.recycleMethod !== undefined && !['auto', 'anderson', 'wegstein', 'direct'].includes(String(mergedOpts.recycleMethod))) {
          throw new HttpError(400, `Invalid recycleMethod "${mergedOpts.recycleMethod}"; use auto, anderson, wegstein, or direct`);
        }
        if (mergedOpts.recycleTolerance !== undefined && (!Number.isFinite(Number(mergedOpts.recycleTolerance)) || Number(mergedOpts.recycleTolerance) <= 0)) {
          throw new HttpError(400, `Invalid recycleTolerance: ${mergedOpts.recycleTolerance}`);
        }
        if (mergedOpts.maxRecycleIterations !== undefined && (!Number.isInteger(Number(mergedOpts.maxRecycleIterations)) || Number(mergedOpts.maxRecycleIterations) < 1 || Number(mergedOpts.maxRecycleIterations) > 200)) {
          throw new HttpError(400, `maxRecycleIterations must be an integer in 1..200 (got ${mergedOpts.maxRecycleIterations})`);
        }
        if (mergedOpts.recycleCoupling !== undefined && typeof mergedOpts.recycleCoupling !== 'boolean') {
          throw new HttpError(400, `recycleCoupling must be a boolean (got ${JSON.stringify(mergedOpts.recycleCoupling)})`);
        }
        const result = runFlowsheetTransient(units, connections, mergedOpts);
        return send(200, JSON.stringify(result));
      }
      if (path === '/api/solve/flowsheet') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Flowsheet solve payload must be a JSON object');
        if (body.options !== undefined && !isPlainObject(body.options)) {
          throw new HttpError(400, 'options must be a JSON object');
        }
        const opts = isPlainObject(body.options) ? body.options : {};
        if (opts.method !== undefined && !VALID_SOLVER_METHODS.has(String(opts.method))) {
          throw new HttpError(400, `Unknown tear acceleration method "${opts.method}". Supported: auto, direct, wegstein, broyden, anderson`);
        }
        let flowsheet;
        if (Array.isArray(body.nodes) && body.nodes.length > 0) {
          const edges = Array.isArray(body.edges) ? body.edges : [];
          const outPortsMap = new Map(body.nodes.map((n) => [n.id, []]));
          for (const e of edges) {
            if (outPortsMap.has(e.from)) outPortsMap.get(e.from).push(e.fromPort || 'out');
          }
          const nodes = body.nodes.map((n) => {
            if (typeof n.solve === 'function') return n;
            return {
              ...n,
              solve: createHydratedUnitSolver(n, outPortsMap.get(n.id) || ['out']),
            };
          });
          flowsheet = { nodes, edges, feeds: isPlainObject(body.feeds) ? body.feeds : {} };
        } else {
          const fs = isPlainObject(body.flowsheet) ? body.flowsheet : body;
          flowsheet = hydrateEditorFlowsheet(fs.units, fs.connections);
        }
        let res;
        try {
          res = solveFlowsheet(flowsheet, { tolerance: 1e-8, maxIterations: 200, ...opts });
        } catch (err) {
          if (err instanceof HttpError) throw err;
          throw new HttpError(400, err.message);
        }
        return send(200, JSON.stringify({
          converged: res.converged,
          activeMethod: res.activeMethod,
          methodsTried: res.methodsTried,
          iterations: res.iterations,
          totalIterations: res.totalIterations,
          finalResidual: res.finalResidual,
          tearStreams: res.tearEdges,
          evaluationOrder: res.evaluationOrder,
          balances: {
            totalMassIn_kg_s: res.totalMassIn_kg_s,
            totalMassOut_kg_s: res.totalMassOut_kg_s,
            massBalanceError_kg_s: res.massBalanceError_kg_s,
            relativeMassError: res.relativeMassError,
            componentBalance: res.componentBalance,
            energyBalance: res.energyBalance,
          },
          nodeResults: res.nodeResults,
          edges: res.edges,
          convergenceHistory: res.convergenceHistory,
        }));
      }
      if (path === '/api/cases') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Case payload must be a JSON object');
        const name = sanitizeCaseName(body.name);
        const fs = isPlainObject(body.flowsheet) ? body.flowsheet : body;
        if (!Array.isArray(fs.units)) {
          throw new HttpError(400, 'Case payload must include a units array');
        }
        const connections = fs.connections === undefined ? [] : fs.connections;
        if (!Array.isArray(connections)) {
          throw new HttpError(400, 'Case connections must be an array');
        }
        if (!caseStore.has(name) && caseStore.size >= MAX_CASES) {
          throw new HttpError(400, `Case store limit (${MAX_CASES}) reached; delete an existing case first`);
        }
        const record = {
          name,
          savedAt: new Date().toISOString(),
          units: fs.units.slice(0, 200),
          connections: connections.slice(0, 400),
        };
        caseStore.set(name, record);
        return send(200, JSON.stringify({ ok: true, case: record }));
      }
      if (path === '/api/cape-open/rpc') {
        const rawBuf = await readBodyBuffer(req, 2 * 1024 * 1024);
        const rawText = rawBuf.toString('utf8');
        const rpcRes = handleCapeOpenRpc(rawText);
        return send(200, JSON.stringify(rpcRes));
      }
      if (path === '/api/cape-open/thermo') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'CAPE-OPEN thermo payload must be a JSON object');
        const op = String(body.operation || '').trim().toLowerCase();
        if (!op) throw new HttpError(400, 'Missing required field "operation"');
        let pkg;
        try {
          pkg = defaultCapeOpenRegistry.getThermoPackage(body.package || body.model || 'PR');
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        if (body.T_K !== undefined && (!Number.isFinite(Number(body.T_K)) || Number(body.T_K) <= 0)) {
          throw new HttpError(400, `Invalid T_K: ${body.T_K}`);
        }
        if (body.P_Pa !== undefined && (!Number.isFinite(Number(body.P_Pa)) || Number(body.P_Pa) <= 0)) {
          throw new HttpError(400, `Invalid P_Pa: ${body.P_Pa}`);
        }
        const material = body.material || {
          T_K: body.T_K ?? body.temperature,
          P_Pa: body.P_Pa ?? body.pressure,
          moleFractions: body.moleFractions ?? body.composition,
          compounds: body.compounds,
          phases: body.phases,
        };
        try {
          let result;
          switch (op) {
            case 'compound_list':
              result = { package: pkg.model, compounds: pkg.GetCompoundList() };
              break;
            case 'constant':
              result = pkg.GetCompoundConstant(body.props, body.compIds || body.compounds);
              break;
            case 't_dependent':
              result = pkg.GetTDependentProperty(body.props, body.T_K ?? body.temperature, body.compIds || body.compounds);
              break;
            case 'single_phase':
              result = pkg.CalcSinglePhaseProp(body.props, body.phase || 'liquid', material);
              break;
            case 'two_phase':
              result = pkg.CalcTwoPhaseProp(body.props, material);
              break;
            case 'equilibrium': {
              const specs = body.specs || {
                T_K: body.T_K ?? body.temperature,
                P_Pa: body.P_Pa ?? body.pressure,
                H_target_kJ_mol: body.H_target_kJ_mol ?? body.H_kJ_mol,
              };
              result = pkg.CalcEquilibrium(body.flashType || 'TP', specs, material);
              break;
            }
            default:
              throw new HttpError(
                400,
                `Unknown CAPE-OPEN thermo operation "${body.operation}". Supported: compound_list, constant, t_dependent, single_phase, two_phase, equilibrium`
              );
          }
          return send(200, JSON.stringify(result));
        } catch (err) {
          if (err instanceof HttpError) throw err;
          throw new HttpError(400, err.message);
        }
      }
      if (path === '/api/cape-open/unit') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'CAPE-OPEN unit payload must be a JSON object');
        if (typeof body.unitType !== 'string' || !body.unitType.trim()) {
          throw new HttpError(400, 'Missing required field "unitType"');
        }
        if (!isPlainObject(body.inlets) || Object.keys(body.inlets).length === 0) {
          throw new HttpError(400, 'Missing required non-empty "inlets" object');
        }
        let unit;
        let result;
        try {
          unit = new CapeUnitOperation(body.unitType, isPlainObject(body.options) ? body.options : {});
          result = unit.Calculate({
            inlets: body.inlets,
            parameters: isPlainObject(body.parameters) ? body.parameters : undefined,
          });
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        if (!result.valid) {
          throw new HttpError(400, (result.errors || []).join('; ') || result.report || 'Unit validation failed', { errors: result.errors });
        }
        return send(200, JSON.stringify({
          valid: result.valid,
          converged: result.converged,
          unitType: result.unitType,
          outlets: result.outlets,
          duty_kW: result.duty_kW,
          power_kW: result.power_kW,
          report: result.report,
        }));
      }
      if (path === '/api/size' || path.startsWith('/api/size/')) {
        const body = await readJsonBody(req);
        if (!isPlainObject(body)) throw new HttpError(400, 'Sizing payload must be a JSON object');
        let equip = body.equipment || body.type || 'vessel';
        if (path.startsWith('/api/size/')) {
          try {
            equip = decodeURIComponent(path.slice('/api/size/'.length)) || equip;
          } catch {
            throw new HttpError(400, 'Malformed equipment type in URL');
          }
        }
        const result = sizeEquipment(equip, body);
        return send(200, JSON.stringify(result));
      }
      if (path === '/api/ai/suggest' || path === '/api/ai/optimize' || path === '/api/ai/chat' || path === '/api/ai/build') {
        const body = await readJsonBody(req);
        if (path === '/api/ai/chat' && !String(body?.message || '').trim()) {
          return send(400, JSON.stringify({ error: 'Message is required' }));
        }
        const result = path === '/api/ai/suggest' ? await aiSuggestPayload(body)
          : path === '/api/ai/optimize' ? await aiOptimizePayload(body)
          : path === '/api/ai/build' ? await aiBuildPayload(body)
          : await aiChatPayload(body);
        return send(200, JSON.stringify(result));
      }
      return send(404, JSON.stringify({ error: 'Not found', path }));
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(405, JSON.stringify({ error: 'Method not allowed' }));
    }

    if (path === '/api/cape-open/manifest') {
      const fmt = (url.searchParams.get('format') || 'json').toLowerCase();
      if (fmt === 'xml') {
        return send(200, createCapeOpenManifest('xml'), 'application/xml; charset=utf-8');
      }
      if (fmt === 'json') {
        return send(200, JSON.stringify(createCapeOpenManifest('json')));
      }
      throw new HttpError(400, `Unsupported manifest format "${fmt}"; use json or xml`);
    }

    const staticEntry = staticFiles[path];
    if (staticEntry) {
      const content = readFileSync(join(__dirname, 'public', staticEntry.file), 'utf8');
      return send(200, content, staticEntry.type);
    }

    const handler = routes[path];
    if (!handler) return send(404, JSON.stringify({ error: 'Not found', path }));
    const data = await handler(url);
    return send(200, JSON.stringify(data));
  } catch (err) {
    if (err instanceof HttpError || Number.isInteger(err?.statusCode)) {
      const status = err.statusCode || 400;
      return send(status, JSON.stringify({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      }));
    }
    console.error(`[chemflow-asura2] ${req.method} ${path} failed:`, err);
    return send(500, JSON.stringify({ error: 'Internal server error', message: String((err && err.message) || err) }));
  }
});

server.listen(PORT, HOST, () => {
  console.log('='.repeat(60));
  console.log('ChemFlow Studio + ASURA 2.0 - Dashboard & API server');
  console.log(`Listening on http://${HOST}:${PORT}`);
  console.log('UI:  /  /viewer3d.html  /flowsheet_editor.html  /dashboard.html');
  console.log('API: /api/health /api/plant /api/hen /api/water /api/economics /api/optimize /api/pareto');
  console.log('     /api/asura2/domains /api/asura2/benchmarks /api/asura2/convert /api/asura2/flowsheet POST /api/import/dwsim');
  console.log('     /api/thermo/advanced /api/thermo/advanced/models /api/dynamics/pressure-flow /api/dynamics/flowsheet');
  console.log('     /api/dwsim/capabilities /api/dwsim/models POST /api/export/dwsim POST /api/import/dwsim/flowsheet');
  console.log(`     POST /api/ai/suggest /api/ai/optimize /api/ai/chat  (model: ${AI_MODEL} @ ${AI_GATEWAY_URL})`);
  console.log('='.repeat(60));
});
