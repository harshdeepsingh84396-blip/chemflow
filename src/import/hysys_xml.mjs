/**
 * Aspen HYSYS-compatible XML import/export for ChemFlow (zero-dependency ESM).
 *
 * NOTE: This is a *HYSYS-compatible XML* interchange format. It is NOT the
 * proprietary binary Aspen HYSYS case format (.hsc / OLE compound document)
 * and cannot read or write binary .hsc files. For ZIP-wrapped XML cases
 * (.hscz) we reuse the pure-Node stored/deflate ZIP reader from dwsim_xml.
 *
 * @license MIT
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalizeCompoundName,
  createStoredZipBuffer,
  extractFirstXmlFromZip,
} from './dwsim_xml.mjs';

// ---------------------------------------------------------------------------
// XML helpers (tolerant: case-insensitive tags, whitespace, attributes, CDATA)
// ---------------------------------------------------------------------------

const XML_ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escapeXml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => XML_ESCAPE_MAP[ch]);
const tag = (name, val, indent = '  ') => `${indent}<${name}>${escapeXml(val)}</${name}>`;

const ENTITY_MAP = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, n) => ENTITY_MAP[n]);
}

/**
 * Extract all top-level blocks of a tag. Matching is case-insensitive and
 * tolerates attributes, self-closing tags, CDATA and comments.
 */
function extractBlocks(xml, tagName) {
  const blocks = [];
  const openRe = new RegExp(`<${tagName}(?=[\\s/>])[^>]*>`, 'gi');
  const tokenRe = new RegExp(
    `<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<${tagName}(?=[\\s/>])[^>]*?(?:\\/>|>)|<\\/${tagName}\\s*>`,
    'gi',
  );
  let pos = 0;
  while (pos < xml.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(xml);
    if (!m) break;
    const fullOpen = m[0];
    const startIdx = m.index;
    const attrs = fullOpen.slice(tagName.length + 1, -1).replace(/\/$/, '').trim();
    if (/\/\s*>$/.test(fullOpen)) {
      blocks.push({ attrs, inner: '', full: fullOpen });
      pos = startIdx + fullOpen.length;
      continue;
    }
    let depth = 1;
    let endIdx = -1;
    let closeLen = 0;
    tokenRe.lastIndex = startIdx + fullOpen.length;
    let tok;
    while ((tok = tokenRe.exec(xml)) !== null) {
      const t = tok[0];
      if (t.startsWith('<![CDATA[')) continue;
      if (/^<\//.test(t)) {
        depth--;
        if (depth === 0) { endIdx = tok.index; closeLen = t.length; break; }
      } else if (!/\/\s*>$/.test(t)) {
        depth++;
      }
    }
    if (endIdx === -1) { pos = startIdx + fullOpen.length; continue; }
    blocks.push({
      attrs,
      inner: xml.slice(startIdx + fullOpen.length, endIdx),
      full: xml.slice(startIdx, endIdx + closeLen),
    });
    pos = endIdx + closeLen;
  }
  return blocks;
}

function getAttr(attrStr, name) {
  if (!attrStr) return undefined;
  const m = attrStr.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? decodeEntities(m[1] !== undefined ? m[1] : m[2]) : undefined;
}

function firstInner(xml, names, fallback = '') {
  for (const name of Array.isArray(names) ? names : [names]) {
    const b = extractBlocks(xml, name);
    if (b.length > 0) return b[0].inner;
  }
  return fallback;
}

function firstAttrs(xml, names) {
  for (const name of Array.isArray(names) ? names : [names]) {
    const b = extractBlocks(xml, name);
    if (b.length > 0) return b[0].attrs;
  }
  return '';
}

function getText(xml, names) {
  for (const name of Array.isArray(names) ? names : [names]) {
    const b = extractBlocks(xml, name);
    if (b.length > 0) {
      const txt = decodeEntities(b[0].inner.replace(/<[^>]+>/g, ' ')).trim();
      if (txt) return txt;
    }
  }
  return undefined;
}

function getNumber(xml, names, fallback = undefined) {
  const raw = getText(xml, names);
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Thermo & Unit type mappings
// ---------------------------------------------------------------------------

/** ChemFlow model id -> HYSYS-compatible fluid package name. */
export const CHEMFLOW_TO_HYSYS_THERMO = Object.freeze({
  PR: 'Peng-Robinson',
  SRK: 'SRK',
  'NRTL-RK': 'NRTL',
  UNIQUAC: 'UNIQUAC',
  'IAPWS-IF97': 'ASME Steam',
  ideal: 'Ideal',
});

/** HYSYS fluid package names (normalized) -> ChemFlow model id. */
export const HYSYS_TO_CHEMFLOW_THERMO = Object.freeze({
  'peng-robinson': 'PR',
  'peng robinson': 'PR',
  'pengrobinson': 'PR',
  'pr': 'PR',
  'prsv': 'PR',
  'srk': 'SRK',
  'soave-redlich-kwong': 'SRK',
  'soave redlich kwong': 'SRK',
  'nrtl': 'NRTL-RK',
  'nrtl-rk': 'NRTL-RK',
  'uniquac': 'UNIQUAC',
  'wilson': 'NRTL-RK',
  'asme steam': 'IAPWS-IF97',
  'asme-steam': 'IAPWS-IF97',
  'iapws': 'IAPWS-IF97',
  'iapws-if97': 'IAPWS-IF97',
  'iapws-95': 'IAPWS-IF97',
  'steam': 'IAPWS-IF97',
  'glycol package': 'NRTL-RK',
  'ideal': 'ideal',
  'raoult': 'ideal',
  "raoult's law": 'ideal',
  'antoine': 'ideal',
});

/** ChemFlow unit type -> HYSYS-compatible unit operation type. */
export const CHEMFLOW_TO_HYSYS_UNIT = Object.freeze({
  feed: 'Feed',
  product: 'Product',
  mixer: 'Mixer',
  splitter: 'Tee',
  tee: 'Tee',
  separator: 'Separator',
  flash: 'Separator',
  heater: 'Heater',
  cooler: 'Cooler',
  heat_exchanger: 'HeatExchanger',
  hx: 'HeatExchanger',
  pump: 'Pump',
  compressor: 'Compressor',
  expander: 'Expander',
  valve: 'Valve',
  distillation: 'DistillationColumn',
  shortcut_column: 'ShortcutColumn',
  shortcut_column: 'ShortcutColumn',
  mesh_column: 'DistillationColumn',
  cstr: 'ReactorCSTR',
  pfr: 'ReactorPFR',
  reactor_conversion: 'ReactorConversion',
  reactor: 'ReactorConversion',
  materials_reactor: 'ReactorConversion',
  pipe: 'Pipe',
  pipe_flow: 'Pipe',
  electrolyzer: 'Electrolyzer',
  'pem-electrolyzer': 'Electrolyzer',
  'fuel-cell': 'FuelCell',
  'water-treatment': 'WaterTreatment',
  'corrosion-monitor': 'CorrosionMonitor',
});

/** HYSYS-compatible unit type (normalized) -> ChemFlow unit type. */
export const HYSYS_TO_CHEMFLOW_UNIT = Object.freeze({
  feed: 'feed',
  product: 'product',
  mixer: 'mixer',
  tee: 'splitter',
  splitter: 'splitter',
  separator: 'separator',
  flash: 'flash',
  heater: 'heater',
  cooler: 'cooler',
  heat_exchanger: 'heat_exchanger',
  'heat exchanger': 'heat_exchanger',
  heatexchanger: 'heat_exchanger',
  hx: 'heat_exchanger',
  pump: 'pump',
  compressor: 'compressor',
  expander: 'expander',
  valve: 'valve',
  distillationcolumn: 'distillation',
  distillation: 'distillation',
  'distillation column': 'distillation',
  shortcutcolumn: 'shortcut_column',
  'shortcut column': 'shortcut_column',
  reactorcstr: 'cstr',
  cstr: 'cstr',
  reactorcst: 'cstr',
  reactorpfr: 'pfr',
  pfr: 'pfr',
  reactorconversion: 'reactor_conversion',
  conversionreactor: 'reactor_conversion',
  reactor: 'reactor_conversion',
  pipe: 'pipe',
  pipestream: 'pipe',
  electrolyzer: 'electrolyzer',
  fuelcell: 'fuel-cell',
  watertreatment: 'water-treatment',
  corrosionmonitor: 'corrosion-monitor',
});

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Map ChemFlow model id to HYSYS fluid package name (unknown -> as-is). */
export function mapThermoModelToHysys(model) {
  if (!model) return CHEMFLOW_TO_HYSYS_THERMO.PR;
  const key = String(model).trim();
  if (CHEMFLOW_TO_HYSYS_THERMO[key]) return CHEMFLOW_TO_HYSYS_THERMO[key];
  const up = key.toUpperCase().replace(/_/g, '-');
  for (const [cf, hysys] of Object.entries(CHEMFLOW_TO_HYSYS_THERMO)) {
    if (cf.toUpperCase() === up) return hysys;
  }
  if (/peng/.test(up)) return 'Peng-Robinson';
  if (/soave|SRK/.test(up)) return 'SRK';
  if (/NRTL|WILSON/.test(up)) return 'NRTL';
  if (/UNIQUAC/.test(up)) return 'UNIQUAC';
  if (/IAPWS|STEAM/.test(up)) return 'ASME Steam';
  if (/IDEAL|RAOULT/.test(up)) return 'Ideal';
  return key;
}

/** Map HYSYS fluid package name to ChemFlow model id. */
export function mapHysysThermoToChemflow(rawName) {
  if (!rawName) return 'PR';
  const n = norm(rawName);
  if (HYSYS_TO_CHEMFLOW_THERMO[n]) return HYSYS_TO_CHEMFLOW_THERMO[n];
  if (n.includes('peng') || /\bpr\b/.test(n)) return 'PR';
  if (n.includes('srk') || n.includes('soave')) return 'SRK';
  if (n.includes('nrtl')) return 'NRTL-RK';
  if (n.includes('uniquac')) return 'UNIQUAC';
  if (n.includes('wilson')) return 'NRTL-RK';
  if (n.includes('steam') || n.includes('iapws') || n.includes('asme')) return 'IAPWS-IF97';
  if (n.includes('glycol')) return 'NRTL-RK';
  if (n.includes('ideal') || n.includes('raoult')) return 'ideal';
  return String(rawName).trim();
}

function mapUnitToHysys(type) {
  if (!type) return 'Unit';
  const raw = String(type).trim();
  const key = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (CHEMFLOW_TO_HYSYS_UNIT[raw]) return CHEMFLOW_TO_HYSYS_UNIT[raw];
  if (CHEMFLOW_TO_HYSYS_UNIT[key]) return CHEMFLOW_TO_HYSYS_UNIT[key];
  const lower = raw.toLowerCase();
  if (HYSYS_TO_CHEMFLOW_UNIT[lower]) return CHEMFLOW_TO_HYSYS_UNIT[HYSYS_TO_CHEMFLOW_UNIT[lower]] || raw;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function mapHysysUnitToChemflow(rawType) {
  if (!rawType) return null;
  const lower = norm(rawType);
  if (HYSYS_TO_CHEMFLOW_UNIT[lower]) return HYSYS_TO_CHEMFLOW_UNIT[lower];
  const compact = lower.replace(/[\s_-]+/g, '');
  if (HYSYS_TO_CHEMFLOW_UNIT[compact]) return HYSYS_TO_CHEMFLOW_UNIT[compact];
  for (const [k, v] of Object.entries(HYSYS_TO_CHEMFLOW_UNIT)) {
    const kc = k.replace(/[\s_-]+/g, '');
    if (compact === kc || compact.includes(kc)) return v;
  }
  if (compact.includes('exchanger')) return 'heat_exchanger';
  return lower.replace(/[\s-]+/g, '_');
}

// ---------------------------------------------------------------------------
// Flowsheet normalization (accept editor / simulation / bridge shapes)
// ---------------------------------------------------------------------------

function normalizeFlowsheet(flowsheet) {
  if (!flowsheet || typeof flowsheet !== 'object') {
    throw new Error('exportToHysysXml requires a flowsheet object.');
  }
  const cf = flowsheet.chemflowFlowsheet || {};
  const units = flowsheet.units || cf.nodes || flowsheet.nodes || [];
  const connections = flowsheet.connections || cf.edges || flowsheet.edges || [];
  const streams = flowsheet.streams || flowsheet.feeds || cf.feeds || [];
  const rawCompounds = flowsheet.compounds || cf.compounds || [];

  const compoundNames = [];
  const seen = new Set();
  const pushCompound = (name) => {
    const raw = String(name || '').trim();
    if (!raw) return;
    const canonical = canonicalizeCompoundName(raw);
    if (!canonical || seen.has(canonical)) return;
    seen.add(canonical);
    compoundNames.push({ name: canonical, originalName: raw });
  };
  for (const c of rawCompounds) pushCompound(typeof c === 'string' ? c : c?.name || c?.originalName);
  for (const s of streams) {
    if (s && s.composition && typeof s.composition === 'object') {
      for (const c of Object.keys(s.composition)) pushCompound(c);
    }
  }

  const normStreams = streams.map((s, idx) => {
    const id = s.id || s.name || `S-${idx + 1}`;
    const comp = {};
    if (s.composition && typeof s.composition === 'object') {
      for (const [k, v] of Object.entries(s.composition)) {
        const n = Number(v);
        if (Number.isFinite(n)) comp[canonicalizeCompoundName(k)] = n;
      }
    }
    const massFlow = s.massFlow_kg_s ?? s.massFlow_kgS ?? s.massFlow ?? s.flowRate ?? 0;
    const molarFlow = s.molarFlow_mol_s ?? s.molarFlow ?? 0;
    const pressurePa = s.pressure_Pa ?? s.P_Pa ?? (s.pressure !== undefined ? Number(s.pressure) * 1e5 : 101325);
    const tempK = s.temperature_K ?? s.T_K ?? (s.temp_C !== undefined ? Number(s.temp_C) + 273.15 : 298.15);
    return {
      id,
      name: s.name || id,
      temperature_K: Number.isFinite(Number(tempK)) ? Number(tempK) : 298.15,
      pressure_Pa: Number.isFinite(Number(pressurePa)) ? Number(pressurePa) : 101325,
      massFlow_kg_s: Number.isFinite(Number(massFlow)) ? Number(massFlow) : 0,
      molarFlow_mol_s: Number.isFinite(Number(molarFlow)) ? Number(molarFlow) : 0,
      composition: comp,
      x: s.x,
      y: s.y,
    };
  });

  const normUnits = units.map((u, idx) => {
    const id = u.id || u.name || `U-${idx + 1}`;
    const props = u.properties || u.params || u;
    const params = {};
    for (const [k, v] of Object.entries(props || {})) {
      if (['id', 'type', 'name', 'properties', 'params', 'x', 'y', 'hysysType'].includes(k)) continue;
      if (v === undefined || v === null || typeof v === 'object') continue;
      params[k] = v;
    }
    return {
      id,
      name: u.name || id,
      type: u.type || 'unit',
      hysysType: u.hysysType || mapUnitToHysys(u.type),
      params,
      x: u.x,
      y: u.y,
    };
  });

  const normConnections = connections.map((c, idx) => ({
    id: c.id || `conn_${idx + 1}`,
    from: c.from,
    to: c.to,
    fromPort: c.fromPort || 'out',
    toPort: c.toPort || 'in',
  })).filter((c) => c.from && c.to);

  return {
    name: flowsheet.name || flowsheet.metadata?.name || flowsheet.metadata?.title || 'ChemFlow Export',
    fluidPackage: flowsheet.fluidPackage || flowsheet.propertyPackage || flowsheet.metadata?.fluidPackage || null,
    thermoModel: flowsheet.thermoModel || flowsheet.primaryThermoModel || 'PR',
    compounds: compoundNames,
    streams: normStreams,
    units: normUnits,
    connections: normConnections,
  };
}

// ---------------------------------------------------------------------------
// Exporter
// ---------------------------------------------------------------------------

/**
 * Export a ChemFlow flowsheet to HYSYS-compatible XML.
 * @param {object} flowsheet
 * @returns {string} XML text
 */
export function exportToHysysXml(flowsheet) {
  const fs = normalizeFlowsheet(flowsheet);
  const fluidPackage = fs.fluidPackage || mapThermoModelToHysys(fs.thermoModel);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<HYSYS_Flowsheet version="1.0" format="ChemFlow-HYSYS-compatible-XML">',
    `  <Name>${escapeXml(fs.name)}</Name>`,
    '  <FluidPackage>',
    tag('Name', fluidPackage, '    '),
    tag('ThermoModel', fs.thermoModel, '    '),
    '  </FluidPackage>',
    '  <Components>',
  ];
  for (const c of fs.compounds) {
    lines.push('    <Component>', tag('Name', c.name, '      '), tag('OriginalName', c.originalName, '      '), '    </Component>');
  }
  lines.push('  </Components>', '  <Streams>');
  for (const s of fs.streams) {
    lines.push(
      `    <Stream id="${escapeXml(s.id)}" name="${escapeXml(s.name)}">`,
      tag('Temperature_K', s.temperature_K, '      '),
      tag('Pressure_Pa', s.pressure_Pa, '      '),
      tag('MassFlow_kg_s', s.massFlow_kg_s, '      '),
      tag('MolarFlow_mol_s', s.molarFlow_mol_s, '      '),
      '      <Composition>',
    );
    for (const [comp, frac] of Object.entries(s.composition)) {
      lines.push('        <Component>', tag('Name', comp, '          '), tag('MoleFraction', frac, '          '), '        </Component>');
    }
    lines.push('      </Composition>', '    </Stream>');
  }
  lines.push('  </Streams>', '  <UnitOperations>');
  for (const u of fs.units) {
    lines.push(
      `    <UnitOperation id="${escapeXml(u.id)}" name="${escapeXml(u.name)}" type="${escapeXml(u.hysysType)}">`,
      tag('Type', u.hysysType, '      '),
      tag('ChemFlowType', u.type, '      '),
    );
    for (const [k, v] of Object.entries(u.params)) {
      lines.push(tag('Parameter', v, '      ').replace('<Parameter>', `<Parameter name="${escapeXml(k)}">`));
    }
    lines.push('    </UnitOperation>');
  }
  lines.push('  </UnitOperations>', '  <Connections>');
  for (const c of fs.connections) {
    lines.push(
      `    <Connection id="${escapeXml(c.id)}" from="${escapeXml(c.from)}" to="${escapeXml(c.to)}" fromPort="${escapeXml(c.fromPort)}" toPort="${escapeXml(c.toPort)}">`,
      tag('From', c.from, '      '),
      tag('To', c.to, '      '),
      tag('FromPort', c.fromPort, '      '),
      tag('ToPort', c.toPort, '      '),
      '    </Connection>',
    );
  }
  lines.push('  </Connections>', '</HYSYS_Flowsheet>');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/**
 * Parse HYSYS-compatible XML into a structured object. Tolerant of tag aliases
 * (Components/Compounds, Streams/Stream, UnitOperations/Units,
 * FluidPackage/PropertyPackage), case, whitespace, attributes and self-closing tags.
 */
export function parseHysysXml(xml) {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error('Invalid HYSYS XML input: expected a non-empty XML string.');
  }
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const rootBlocks = extractBlocks(text, 'HYSYS_Flowsheet');
  const rootXml = rootBlocks.length > 0 ? rootBlocks[0].inner : text;
  const rootAttrs = rootBlocks.length > 0 ? rootBlocks[0].attrs : '';
  const warnings = [];

  const name2 = getText(rootXml, ['Name', 'CaseName', 'Title'])
    || getText(text, ['HYSYS_Flowsheet'])
    || getAttr(rootAttrs, 'name')
    || 'Untitled HYSYS Flowsheet';

  // Fluid package / thermo
  const fpXml = firstInner(rootXml, ['FluidPackage', 'PropertyPackage', 'FluidPackages']);
  const fpNodeXml = extractBlocks(fpXml, 'FluidPackage')[0]?.inner
    || extractBlocks(fpXml, 'PropertyPackage')[0]?.inner
    || fpXml;
  const fpName = getText(fpNodeXml, ['Name', 'FluidPackageName', 'PackageName', 'Type'])
    || getAttr(firstAttrs(rootXml, ['FluidPackage', 'PropertyPackage']), 'name')
    || getText(rootXml, ['FluidPackageName'])
    || '';
  const explicitModel = getText(fpNodeXml, ['ThermoModel', 'ChemFlowModel', 'Model']);
  const thermoModel = explicitModel || mapHysysThermoToChemflow(fpName || 'Peng-Robinson');
  const fluidPackage = fpName || mapThermoModelToHysys(thermoModel);

  // Compounds
  const compsXml = firstInner(rootXml, ['Components', 'Compounds']);
  const compounds = [];
  const seen = new Set();
  for (const cb of extractBlocks(compsXml, 'Component').concat(extractBlocks(compsXml, 'Compound'))) {
    const raw = getText(cb.inner, ['Name', 'ComponentName', 'Formula']) || getAttr(cb.attrs, 'name') || '';
    if (!raw) continue;
    const cname = canonicalizeCompoundName(raw);
    if (seen.has(cname)) continue;
    seen.add(cname);
    compounds.push({ name: cname, originalName: getText(cb.inner, ['OriginalName', 'Alias']) || raw });
  }

  // Streams (aliases: Streams wrapper or individual Stream tags)
  const streamsXml = firstInner(rootXml, ['Streams', 'MaterialStreams']);
  const streamBlocks = streamsXml ? extractBlocks(streamsXml, 'Stream') : extractBlocks(rootXml, 'Stream');
  const streams = [];
  for (const sb of streamBlocks) {
    const id = getAttr(sb.attrs, 'id') || getText(sb.inner, ['ID', 'StreamID', 'Name']) || getAttr(sb.attrs, 'name') || `S-${streams.length + 1}`;
    const sname = getAttr(sb.attrs, 'name') || getText(sb.inner, ['Name', 'Tag', 'StreamName']) || id;
    const composition = {};
    const compXml = firstInner(sb.inner, ['Composition', 'Components'], sb.inner);
    for (const cb of extractBlocks(compXml, 'Component').concat(extractBlocks(compXml, 'Compound'))) {
      const cn = getText(cb.inner, ['Name', 'ComponentName']) || getAttr(cb.attrs, 'name');
      const mf = getNumber(cb.inner, ['MoleFraction', 'MolarFraction', 'Fraction'], getAttr(cb.attrs, 'fraction') !== undefined ? Number(getAttr(cb.attrs, 'fraction')) : null);
      if (cn && mf !== null && mf !== undefined) composition[canonicalizeCompoundName(cn)] = mf;
    }
    streams.push({
      id,
      name: sname,
      temperature_K: getNumber(sb.inner, ['Temperature_K', 'TemperatureK', 'Temperature', 'T'], 298.15),
      pressure_Pa: getNumber(sb.inner, ['Pressure_Pa', 'PressurePa', 'Pressure', 'P'], 101325),
      massFlow_kg_s: getNumber(sb.inner, ['MassFlow_kg_s', 'MassFlow', 'MassFlow_kg_s'], 0),
      molarFlow_mol_s: getNumber(sb.inner, ['MolarFlow_mol_s', 'MolarFlow', 'MolarFlowMol_s'], 0),
      composition,
    });
  }

  // Units (aliases: UnitOperations/Units/Operations)
  const unitsBlocks = extractBlocks(rootXml, 'UnitOperations');
  const unitNodes = [];
  for (const ub of unitsBlocks) unitNodes.push(...extractBlocks(ub.inner, 'UnitOperation'));
  for (const ub of extractBlocks(rootXml, 'Units')) unitNodes.push(...extractBlocks(ub.inner, 'Unit').concat(extractBlocks(ub.inner, 'UnitOperation')));
  const units = [];
  for (const ub of unitNodes) {
    const id = getAttr(ub.attrs, 'id') || getText(ub.inner, ['ID', 'UnitID', 'Name']) || `U-${units.length + 1}`;
    const name = getAttr(ub.attrs, 'name') || getText(ub.inner, ['Name', 'Tag']) || id;
    const rawType = getAttr(ub.attrs, 'type') || getText(ub.inner, ['Type', 'UnitType', 'OperationType']) || 'Unit';
    const cfRaw = getText(ub.inner, ['ChemFlowType']);
    const cfType = cfRaw ? mapHysysUnitToChemflow(cfRaw) : mapHysysUnitToChemflow(rawType);
    const mapped = mapHysysUnitToChemflow(rawType);
    const type = cfRaw ? cfType : (mapped || cfType);
    const properties = {};
    for (const pb of extractBlocks(ub.inner, 'Parameter')) {
      const pname = getAttr(pb.attrs, 'name') || getText(pb.inner, ['Name']);
      const pval = decodeEntities(pb.inner.trim());
      if (!pname || pval === '') continue;
      const num = Number(pval);
      properties[pname] = Number.isFinite(num) && pval.trim() !== '' ? num : pval;
    }
    units.push({
      id, name, type,
      hysysType: rawType,
      properties,
      params: { ...properties },
    });
  }

  // Connections
  const connsXml = firstInner(rootXml, ['Connections', 'Edges']);
  const connBlocks = connsXml ? extractBlocks(connsXml, 'Connection') : extractBlocks(rootXml, 'Connection');
  const connections = [];
  let cIdx = 0;
  for (const cb of connBlocks) {
    const from = getAttr(cb.attrs, 'from') || getText(cb.inner, ['From', 'Source']);
    const to = getAttr(cb.attrs, 'to') || getText(cb.inner, ['To', 'Target']);
    if (!from || !to) continue;
    connections.push({
      id: getAttr(cb.attrs, 'id') || getText(cb.inner, ['ID', 'Name']) || `conn_${++cIdx}`,
      from,
      to,
      fromPort: getAttr(cb.attrs, 'fromPort') || getText(cb.inner, ['FromPort', 'SourcePort']) || 'out',
      toPort: getAttr(cb.attrs, 'toPort') || getText(cb.inner, ['ToPort', 'TargetPort']) || 'in',
    });
  }

  if (!compounds.length && !streams.length && !units.length) {
    warnings.push('No streams, units or compounds were found in the HYSYS XML document.');
  }
  for (const u of units) {
    if (u.type === 'unknown' || !u.type) warnings.push(`Unit ${u.id} has unrecognized type "${u.hysysType}"`);
  }

  return {
    name: name2,
    fluidPackage,
    thermoModel,
    compounds,
    streams,
    units,
    connections,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Conversion to editor flowsheet
// ---------------------------------------------------------------------------

/** Convert parsed HYSYS-compatible XML into an editor-style flowsheet. */
export function hysysToFlowsheet(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('hysysToFlowsheet requires a parsed HYSYS object.');
  }
  const units = [];
  const usedIds = new Set();
  const uniqueId = (base) => {
    let id = String(base || 'S-1');
    let n = 1;
    while (usedIds.has(id)) { id = `${base}-${++n}`; }
    usedIds.add(id);
    return id;
  };

  for (const s of parsed.streams || []) {
    const id = uniqueId(s.id || s.name || 'S-1');
    units.push({
      id,
      type: 'feed',
      name: s.name || id,
      properties: {
        flowMode: 'mass',
        flowRate: Number.isFinite(Number(s.massFlow_kg_s)) && Number(s.massFlow_kg_s) !== 0 ? Number(s.massFlow_kg_s) : 1,
        temp: Number.isFinite(Number(s.temperature_K)) ? Number(s.temperature_K) - 273.15 : 25,
        pressure: Number.isFinite(Number(s.pressure_Pa)) ? Number(s.pressure_Pa) / 1e5 : 1,
        composition: s.composition || {},
      },
    });
  }

  for (const u of parsed.units || []) {
    const id = uniqueId(u.id || u.name || 'U-1');
    const p = u.properties || u.params || {};
    const properties = {};
    for (const [k, v] of Object.entries(p)) {
      if (k === 'temperature_K' && v !== undefined) { properties.temp = Number(v) - 273.15; continue; }
      if (k === 'pressure_Pa' && v !== undefined) { properties.pressure = Number(v) / 1e5; continue; }
      if (k === 'temperature_C' && v !== undefined) { properties.temp = Number(v); continue; }
      if (k === 'pressure_bar' && v !== undefined) { properties.pressure = Number(v); continue; }
      properties[k] = v;
    }
    if (properties.flowRate === undefined) properties.flowMode = properties.flowMode || 'mass';
    if (properties.flowRate === undefined) properties.flowRate = 10;
    if (properties.temp === undefined) properties.temp = 25;
    if (properties.pressure === undefined) properties.pressure = 1;
    units.push({ id, type: u.type || 'unit', name: u.name || id, properties });
  }

  const connections = (parsed.connections || []).map((c, idx) => ({
    id: c.id || `conn_${idx + 1}`,
    from: c.from,
    to: c.to,
    fromPort: c.fromPort || 'out',
    toPort: c.toPort || 'in',
  }));

  return {
    name: parsed.name || 'HYSYS Import',
    thermoModel: parsed.thermoModel || mapHysysThermoToChemflow(parsed.fluidPackage),
    compounds: (parsed.compounds || []).map((c) => (typeof c === 'string' ? canonicalizeCompoundName(c) : c.name)),
    units,
    connections,
  };
}

// ---------------------------------------------------------------------------
// Unified importer
// ---------------------------------------------------------------------------

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isOleMagic = (buf) => buf.length >= 8 && OLE_MAGIC.every((b, i) => buf[i] === b);
const isZipMagic = (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
const looksBinary = (buf) => {
  const n = Math.min(buf.length, 512);
  let ctrl = 0;
  for (let i = 0; i < n; i++) if (buf[i] === 0) { ctrl++; }
  return ctrl > 0 || (buf.length > 0 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c); // ELF (LibreOffice .hsc)
};

function binaryHscError(ext) {
  return new Error(
    `Binary HYSYS case files${ext ? ` (${ext})` : ''} are not supported. ` +
    'ChemFlow only reads HYSYS-compatible XML. Export your case from Aspen HYSYS as XML, ' +
    'or save as .hscz (ZIP-wrapped XML) and import that instead.'
  );
}

/**
 * Import a HYSYS-compatible XML case from XML string, Buffer/Uint8Array, or file path.
 * - XML auto-detected by leading '<'
 * - .hscz (ZIP) auto-detected by 'PK' magic and unzipped with extractFirstXmlFromZip
 * - binary .hsc (OLE magic D0 CF 11 E0 A1 B1 1A E1) throws a clear unsupported error
 */
export async function importHysysXml(input, extHint) {
  let ext = extHint ? String(extHint).toLowerCase() : '';
  if (ext && !ext.startsWith('.')) ext = `.${ext}`;

  let buf = null;
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  } else if (typeof input === 'string') {
    const trimmed = input.trimStart();
    if (trimmed.startsWith('<')) return parseHysysXml(input);
    const looksPath = ext === '.hsc' || ext === '.hscz' || ext === '.xml' || ext === '.hscx' || fs.existsSync(input);
    if (looksPath) {
      const fileExt = ext || path.extname(input).toLowerCase();
      if (fileExt === '.hsc') throw binaryHscError('.hsc');
      return importHysysXml(fs.readFileSync(input), fileExt);
    }
    if (trimmed.includes('\n')) return parseHysysXml(input);
    throw new Error('importHysysXml: input string is neither XML nor an existing file path.');
  } else {
    throw new Error('Unsupported input type for importHysysXml: expected XML string, Buffer/Uint8Array, or file path.');
  }

  if (!buf || buf.length === 0) throw new Error('Empty HYSYS input.');

  if (isOleMagic(buf)) {
    throw binaryHscError(ext || '.hsc');
  }
  if (ext === '.hsc') {
    throw binaryHscError('.hsc');
  }
  if (ext === '.xml' || ext === '.hscx' || ext === '.hysysxml') {
    return parseHysysXml(buf.toString('utf8'));
  }
  if (isZipMagic(buf) || ext === '.hscz' || ext === '.zip') {
    const xml = extractFirstXmlFromZip(buf);
    return parseHysysXml(xml);
  }
  // XML text in a buffer
  const head = buf.toString('utf8', 0, Math.min(buf.length, 64)).trimStart();
  if (head.startsWith('<')) return parseHysysXml(buf.toString('utf8'));
  if (looksBinary(buf)) throw binaryHscError(ext || '.hsc');
  // Try UTF-8 text as a last resort
  const text = buf.toString('utf8');
  if (text.includes('<') && text.includes('>')) return parseHysysXml(text);
  throw binaryHscError(ext);
}

/** Alias matching the task brief wording. */
export const importHysysCase = importHysysXml;

// ---------------------------------------------------------------------------
// Round-trip verification
// ---------------------------------------------------------------------------

export function verifyHysysRoundTrip(flowsheet) {
  const xml = exportToHysysXml(flowsheet);
  const parsed = parseHysysXml(xml);
  const original = normalizeFlowsheet(flowsheet);
  const differences = [];
  const check = (name, cond, detail) => {
    if (!cond) differences.push({ check: name, detail });
    return cond;
  };

  const origChem = mapHysysThermoToChemflow(mapThermoModelToHysys(original.thermoModel));
  const roundChem = mapHysysThermoToChemflow(parsed.fluidPackage);
  const thermoOK = check('thermo',
    origChem === roundChem || parsed.thermoModel === origChem,
    `expected ${origChem} (${mapThermoModelToHysys(original.thermoModel)}), got ${roundChem} (${parsed.fluidPackage})`);

  const compoundsOK = check('compounds',
    parsed.compounds.length === original.compounds.length,
    `expected ${original.compounds.length}, got ${parsed.compounds.length}`);

  const streamsOK = check('streams',
    parsed.streams.length === original.streams.length,
    `expected ${original.streams.length}, got ${parsed.streams.length}`);

  const unitsOK = check('units',
    parsed.units.length === original.units.length,
    `expected ${original.units.length}, got ${parsed.units.length}`);
  const unitIdsOK = check('unitIds',
    original.units.every((u, i) => parsed.units[i] && parsed.units[i].id === u.id),
    'unit ids differ after round-trip');
  const unitTypesOK = check('unitTypes',
    original.units.every((u, i) => parsed.units[i] && parsed.units[i].type === mapHysysUnitToChemflow(u.type)),
    'unit types differ after round-trip');

  const connectionsOK = check('connections',
    parsed.connections.length === original.connections.length
      && original.connections.every((c, i) => parsed.connections[i]
        && parsed.connections[i].from === c.from && parsed.connections[i].to === c.to),
    `expected ${original.connections.length}, got ${parsed.connections.length}`);

  const checks = { thermoOK, compoundsOK, streamsOK, unitsOK, unitIdsOK, unitTypesOK, connectionsOK };
  return { ok: Object.values(checks).every(Boolean), xml, parsed, checks, differences };
}

/** Capability summary for API endpoints / UI. */
export function getHysysCapabilities() {
  return {
    format: 'hysys-compatible-xml',
    note: 'HYSYS-compatible XML interchange only. Binary .hsc (OLE compound file) is not supported; export XML from HYSYS or save as .hscz.',
    exportFormats: ['xml'],
    importFormats: ['xml', 'hscz'],
    unsupportedFormats: ['hsc (binary OLE)'],
    binaryHscSupported: false,
    thermoModels: Object.keys(CHEMFLOW_TO_HYSYS_THERMO),
    hysysFluidPackages: [...new Set(Object.values(CHEMFLOW_TO_HYSYS_THERMO))],
    unitTypes: { ...CHEMFLOW_TO_HYSYS_UNIT },
    functions: [
      'exportToHysysXml', 'parseHysysXml', 'hysysToFlowsheet', 'importHysysXml', 'importHysysCase',
      'verifyHysysRoundTrip', 'getHysysCapabilities', 'mapThermoModelToHysys', 'mapHysysThermoToChemflow',
    ],
  };
}

export { createStoredZipBuffer };

export default {
  CHEMFLOW_TO_HYSYS_THERMO,
  HYSYS_TO_CHEMFLOW_THERMO,
  CHEMFLOW_TO_HYSYS_UNIT,
  HYSYS_TO_CHEMFLOW_UNIT,
  mapThermoModelToHysys,
  mapHysysThermoToChemflow,
  exportToHysysXml,
  parseHysysXml,
  hysysToFlowsheet,
  importHysysXml,
  importHysysCase,
  verifyHysysRoundTrip,
  getHysysCapabilities,
};
