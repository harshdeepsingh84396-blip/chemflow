/**
 * ChemFlow Studio / ASURA 2.0 — DWSIM Interoperability Bridge (zero-dependency ESM)
 *
 * High-level bridge on top of `src/import/dwsim_xml.mjs`:
 *   - flowsheetToDwsim(flowsheet, { format: 'xml' | 'dwxmz' })
 *   - dwsimToFlowsheet(parsed)
 *   - verifyDwsimRoundTrip(flowsheet)
 *   - mapThermoModelToDwsim / mapDwsimThermoToChemflow / THERMO_MODEL_MAP
 *   - getDwsimCapabilities()
 *
 * Also reports CAPE-OPEN <-> DWSIM property package correspondence so a
 * ChemFlow CAPE-OPEN model name can be translated to a DWSIM property package
 * name and back (JSON-RPC CAPE-OPEN bridge stays in src/interop/cape_open.mjs).
 *
 * @license MIT
 */

import {
  exportToDWSIMXml,
  parseDWSIMXml,
  createStoredZipBuffer,
  extractFirstXmlFromZip,
  importDWSIM,
  canonicalizeCompoundName,
} from '../import/dwsim_xml.mjs';

/** Canonical ChemFlow model id -> DWSIM property package display name. */
export const THERMO_MODEL_MAP = Object.freeze({
  PR: 'Peng-Robinson (PR)',
  SRK: 'Soave-Redlich-Kwong (SRK)',
  'NRTL-RK': 'NRTL',
  UNIQUAC: 'UNIQUAC',
  'IAPWS-IF97': 'Steam Tables (IAPWS-IF97)',
  ideal: "Raoult's Law",
});

/** DWSIM property package name -> ChemFlow model id. */
export const DWSIM_TO_CHEMFLOW_MODEL = Object.freeze({
  'Peng-Robinson (PR)': 'PR',
  'Soave-Redlich-Kwong (SRK)': 'SRK',
  'NRTL': 'NRTL-RK',
  'UNIQUAC': 'UNIQUAC',
  'Steam Tables (IAPWS-IF97)': 'IAPWS-IF97',
  "Raoult's Law": 'ideal',
  'Raoult': 'ideal',
  'Ideal': 'ideal',
});

/** CAPE-OPEN supported model -> DWSIM property package name. */
export const CAPE_OPEN_TO_DWSIM_MODEL = Object.freeze({
  PR: 'Peng-Robinson (PR)',
  SRK: 'Soave-Redlich-Kwong (SRK)',
  'NRTL-RK': 'NRTL',
  UNIFAC: 'UNIFAC',
  ideal: "Raoult's Law",
});

/** ChemFlow editor unit type -> DWSIM object type (for bridge metadata). */
export const UNIT_TYPE_TO_DWSIM = Object.freeze({
  distillation: 'DistillationColumn',
  flash: 'Flash',
  heater: 'Heater',
  cooler: 'Cooler',
  pump: 'Pump',
  compressor: 'Compressor',
  heat_exchanger: 'HeatExchanger',
  valve: 'Valve',
  mixer: 'Mixer',
  splitter: 'Splitter',
  reactor_conversion: 'RCT_Conversion',
  cstr: 'RCT_CSTR',
  pfr: 'RCT_PFR',
  pipe_flow: 'Pipe',
});

/** DWSIM object type (normalized) -> ChemFlow unit type. */
export const DWSIM_TO_UNIT_TYPE = Object.freeze({
  distillationcolumn: 'distillation',
  shortcutcolumn: 'distillation',
  flash: 'flash',
  vessel: 'flash',
  separator: 'flash',
  heater: 'heater',
  cooler: 'cooler',
  pump: 'pump',
  compressor: 'compressor',
  expander: 'compressor',
  heatexchanger: 'heat_exchanger',
  valve: 'valve',
  mixer: 'mixer',
  splitter: 'splitter',
  rct_conversion: 'reactor_conversion',
  rct_cstr: 'cstr',
  rct_pfr: 'pfr',
  pipe: 'pipe_flow',
  pipesegment: 'pipe_flow',
});

/**
 * Map a ChemFlow / CAPE-OPEN thermodynamic model id to a DWSIM property
 * package name. Unknown names are returned unchanged.
 */
export function mapThermoModelToDwsim(model) {
  if (!model) return THERMO_MODEL_MAP.PR;
  const key = String(model).trim();
  if (THERMO_MODEL_MAP[key]) return THERMO_MODEL_MAP[key];
  const up = key.toUpperCase();
  if (up === 'PR' || up === 'PENG-ROBINSON' || up === 'PENG_ROBINSON') return THERMO_MODEL_MAP.PR;
  if (up === 'SRK' || up === 'SOAVE-RK' || up === 'SOAVE_RK' || up === 'SOAVE-REDLICH-KWONG') return THERMO_MODEL_MAP.SRK;
  if (up === 'NRTL-RK' || up === 'NRTL_RK' || up === 'NRTL') return THERMO_MODEL_MAP['NRTL-RK'];
  if (up === 'UNIFAC') return 'UNIFAC';
  if (up === 'IDEAL' || up === 'RAOULT') return THERMO_MODEL_MAP.ideal;
  if (up === 'IAPWS-IF97' || up === 'IAPWS_IF97' || up === 'STEAM') return THERMO_MODEL_MAP['IAPWS-IF97'];
  return key;
}

/** Map a DWSIM / CAPE-OPEN property package name to a ChemFlow model id. */
export function mapDwsimThermoToChemflow(rawName) {
  if (!rawName) return 'PR';
  const direct = DWSIM_TO_CHEMFLOW_MODEL[rawName];
  if (direct) return direct;
  const s = String(rawName).toLowerCase();
  if (s.includes('peng') || /\bpr\b/.test(s)) return 'PR';
  if (s.includes('soave') || /\bsrk\b/.test(s)) return 'SRK';
  if (s.includes('nrtl')) return 'NRTL-RK';
  if (s.includes('uniquac')) return 'UNIQUAC';
  if (s.includes('unifac')) return 'UNIFAC';
  if (s.includes('steam') || s.includes('iapws')) return 'IAPWS-IF97';
  if (s.includes('raoult') || s.includes('ideal')) return 'ideal';
  return String(rawName).trim();
}

/**
 * Normalize an editor-style flowsheet ({ units: [{id, type, properties}],
 * connections: [{from,to}] }) or a simulation-style flowsheet ({ nodes, edges,
 * feeds, streams }) into the simulation-style shape accepted by
 * exportToDWSIMXml.
 */
function toDwsimFlowsheetShape(flowsheet) {
  if (!flowsheet || typeof flowsheet !== 'object') {
    throw new Error('flowsheetToDwsim requires a flowsheet object');
  }
  if (Array.isArray(flowsheet.units) && flowsheet.units.some((u) => u && u.properties)) {
    const units = flowsheet.units.map((u) => {
      const p = u.properties || {};
      const params = {};
      if (p.stages !== undefined) params.stages = Number(p.stages);
      if (p.refluxRatio !== undefined) params.refluxRatio = Number(p.refluxRatio);
      if (p.duty_kW !== undefined) params.duty_kW = Number(p.duty_kW);
      if (p.pressure !== undefined) params.pressure_Pa = Number(p.pressure) * 1e5;
      if (p.temperature_K !== undefined) params.temperature_K = Number(p.temperature_K);
      return { id: u.id, name: u.name || u.id, type: u.type, params, x: u.x, y: u.y };
    });
    const compoundSet = new Set();
    for (const s of flowsheet.streams || flowsheet.feeds || []) {
      if (s && s.composition) for (const c of Object.keys(s.composition)) compoundSet.add(canonicalizeCompoundName(c));
    }
    for (const c of flowsheet.compounds || []) {
      if (typeof c === 'string') compoundSet.add(canonicalizeCompoundName(c));
    }
    return {
      name: flowsheet.name || 'ChemFlow Export',
      description: flowsheet.description || '',
      thermoModel: flowsheet.thermoModel || flowsheet.primaryThermoModel || 'PR',
      compounds: [...compoundSet],
      streams: (flowsheet.streams || flowsheet.feeds || []).map((s) => ({
        id: s.id || s.name,
        name: s.name || s.id,
        temperature_K: s.temperature_K ?? s.T_K ?? 298.15,
        pressure_Pa: s.pressure_Pa ?? s.P_Pa ?? 101325,
        massFlow_kg_s: s.massFlow_kg_s ?? s.massFlow_kgS ?? 0,
        molarFlow_mol_s: s.molarFlow_mol_s ?? 0,
        composition: s.composition || {},
        x: s.x,
        y: s.y,
      })),
      units,
      connections: flowsheet.connections || flowsheet.edges || [],
    };
  }
  if (flowsheet.chemflowFlowsheet) {
    const cf = flowsheet.chemflowFlowsheet;
    return {
      ...flowsheet,
      name: flowsheet.metadata?.name || flowsheet.name || 'ChemFlow Export',
      description: flowsheet.metadata?.description || flowsheet.description || '',
      thermoModel: flowsheet.primaryThermoModel || cf.thermoModel || 'PR',
      compounds: flowsheet.compounds || cf.compounds || [],
      streams: flowsheet.streams || cf.feeds || [],
      units: flowsheet.units || cf.nodes || [],
      connections: flowsheet.connections || cf.edges || [],
    };
  }
  return flowsheet;
}

/**
 * Export a ChemFlow flowsheet to DWSIM XML or a genuine .dwxmz ZIP archive.
 * @param {object} flowsheet
 * @param {{ format?: 'xml'|'dwxmz', name?: string, fileName?: string }} [options]
 * @returns {{ format: string, xml?: string, buffer?: Buffer, fileName: string, contentType: string, bytes: number }}
 */
export function flowsheetToDwsim(flowsheet, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const format = String(opts.format || 'xml').trim().toLowerCase();
  const shape = toDwsimFlowsheetShape(flowsheet);
  const xml = exportToDWSIMXml(shape);
  if (format === 'xml') {
    return {
      format: 'xml',
      xml,
      fileName: opts.fileName || `${slugify(shape.name || 'chemflow_export')}.xml`,
      contentType: 'application/xml; charset=utf-8',
      bytes: Buffer.byteLength(xml, 'utf8'),
    };
  }
  if (format === 'dwxmz' || format === 'zip') {
    const buffer = createStoredZipBuffer('simulation.xml', xml);
    return {
      format: 'dwxmz',
      xml,
      buffer,
      fileName: opts.fileName || `${slugify(shape.name || 'chemflow_export')}.dwxmz`,
      contentType: 'application/octet-stream',
      bytes: buffer.length,
    };
  }
  throw new Error(`Unsupported DWSIM export format "${format}"; use xml or dwxmz`);
}

/**
 * Convert a parsed DWSIM document into an editor-style dynamic flowsheet
 * ({ units: [{ id, type, properties }], connections: [{ id, from, to }] })
 * so it can be fed directly to runFlowsheetTransient or the UI editor.
 */
export function dwsimToFlowsheet(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('dwsimToFlowsheet requires a parsed DWSIM object');
  }
  const cf = parsed.chemflowFlowsheet || parsed;
  const feedStreams = parsed.streams || cf.feeds || [];
  const streamById = new Map(feedStreams.map((s) => [s.id, s]));
  const units = [];
  const connections = [];

  // Material streams become feed units carrying T/P/flow/composition.
  for (const s of feedStreams) {
    units.push({
      id: s.id,
      type: 'feed',
      name: s.name || s.id,
      properties: {
        flowRate: Number(s.massFlow_kg_s) || 1,
        temp: Number.isFinite(Number(s.temperature_K)) ? Number(s.temperature_K) - 273.15 : 25,
        pressure: Number.isFinite(Number(s.pressure_Pa)) ? Number(s.pressure_Pa) / 1e5 : 1,
        composition: s.composition || {},
      },
    });
  }

  for (const u of parsed.units || cf.nodes || []) {
    const params = u.params || u;
    const properties = { flowRate: 10, temp: 25, pressure: 1 };
    if (Number.isFinite(Number(params.temperature_K))) properties.temp = Number(params.temperature_K) - 273.15;
    else if (Number.isFinite(Number(params.temperature_C))) properties.temp = Number(params.temperature_C);
    if (Number.isFinite(Number(params.pressure_Pa))) properties.pressure = Number(params.pressure_Pa) / 1e5;
    for (const [k, v] of Object.entries(u)) {
      if (['id', 'type', 'name', 'params', 'dwsimType', 'x', 'y'].includes(k)) continue;
      properties[k] = v;
    }
    for (const [k, v] of Object.entries(params)) {
      if (['temperature_K', 'temperature_C', 'pressure_Pa'].includes(k)) continue;
      properties[k] = v;
    }
    units.push({ id: u.id, type: u.type, name: u.name || u.id, properties });
  }

  let idx = 0;
  for (const c of parsed.connections || cf.edges || []) {
    connections.push({
      id: c.id || `conn_${++idx}`,
      from: c.from,
      to: c.to,
      fromPort: c.fromPort,
      toPort: c.toPort,
    });
  }

  return {
    name: parsed.metadata?.name || 'DWSIM Import',
    thermoModel: parsed.primaryThermoModel || cf.thermoModel || 'PR',
    compounds: (parsed.compounds || []).map((c) => (typeof c === 'string' ? c : c.name)),
    units,
    connections,
  };
}

/**
 * Export a flowsheet to DWSIM XML, re-import it and compare key fields.
 * Returns { ok, xml, parsed, checks, differences } — never throws for simple
 * round-trip differences; throws only if export/parse itself fails.
 */
export function verifyDwsimRoundTrip(flowsheet) {
  const exported = flowsheetToDwsim(flowsheet, { format: 'xml' });
  const parsed = parseDWSIMXml(exported.xml);
  const original = toDwsimFlowsheetShape(flowsheet);
  const differences = [];
  const check = (name, cond, detail) => {
    if (!cond) differences.push({ check: name, detail });
    return cond;
  };
  const thermoOK = check('thermoModel',
    mapDwsimThermoToChemflow(parsed.primaryThermoModel) === mapDwsimThermoToChemflow(original.thermoModel || 'PR'),
    `expected ${original.thermoModel}, got ${parsed.primaryThermoModel}`);
  const compoundsOK = check('compounds',
    parsed.compounds.length >= (original.compounds || []).length,
    `expected ${(original.compounds || []).length}, got ${parsed.compounds.length}`);
  const unitsOK = check('units',
    parsed.units.length === (original.units || []).length,
    `expected ${(original.units || []).length}, got ${parsed.units.length}`);
  const streamsOK = check('streams',
    parsed.streams.length === (original.streams || []).length,
    `expected ${(original.streams || []).length}, got ${parsed.streams.length}`);
  const zip = createStoredZipBuffer('simulation.xml', exported.xml);
  const unzipped = extractFirstXmlFromZip(zip);
  const zipOK = check('dwxmzZip', unzipped === exported.xml, 'ZIP-stored XML differs from exported XML');
  return {
    ok: thermoOK && compoundsOK && unitsOK && streamsOK && zipOK,
    xml: exported.xml,
    parsed,
    checks: { thermoOK, compoundsOK, unitsOK, streamsOK, zipOK },
    differences,
  };
}

/**
 * Async convenience import: accepts a Buffer (.dwxmz/.xml), XML string or
 * parsed object and returns { parsed, flowsheet } with an editor-ready flowsheet.
 */
export async function importDwsimToFlowsheet(input, extHint) {
  const parsed = input && typeof input === 'object' && !Buffer.isBuffer(input) && !(input instanceof Uint8Array) && input.chemflowFlowsheet
    ? input
    : await importDWSIM(input, extHint);
  return { parsed, flowsheet: dwsimToFlowsheet(parsed) };
}

/** Capability summary used by API metadata endpoints. */
export function getDwsimCapabilities() {
  return {
    exportFormats: ['xml', 'dwxmz'],
    importFormats: ['xml', 'dwxmz'],
    thermoModels: Object.keys(THERMO_MODEL_MAP),
    capeOpenBridge: {
      modelsMapped: Object.keys(CAPE_OPEN_TO_DWSIM_MODEL),
      note: 'CAPE-OPEN property-package names map to DWSIM property package names; CAPE-OPEN RPC remains JSON-RPC 2.0 (see /api/cape-open/rpc).',
    },
  };
}

function slugify(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'chemflow_export';
}

export default {
  THERMO_MODEL_MAP,
  DWSIM_TO_CHEMFLOW_MODEL,
  CAPE_OPEN_TO_DWSIM_MODEL,
  UNIT_TYPE_TO_DWSIM,
  DWSIM_TO_UNIT_TYPE,
  mapThermoModelToDwsim,
  mapDwsimThermoToChemflow,
  flowsheetToDwsim,
  dwsimToFlowsheet,
  verifyDwsimRoundTrip,
  importDwsimToFlowsheet,
  getDwsimCapabilities,
};
