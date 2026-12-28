/**
 * DWSIM .dwxmz / .xml Importer & Exporter for ChemFlow
 * Zero-dependency pure-Node ESM implementation.
 * License: MIT
 */

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// IEEE CRC-32 & Pure-Node ZIP (extract + stored writer)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

/** Compute standard IEEE 802.3 CRC-32 of a Buffer/Uint8Array. */
export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const toBuf = (input) => Buffer.isBuffer(input)
  ? input
  : Buffer.from(input.buffer, input.byteOffset, input.byteLength);

/** Write [offset, size, value] tuples into a new little-endian Buffer. */
function buildHeader(size, fields) {
  const b = Buffer.alloc(size);
  for (const [offset, width, val] of fields) {
    if (width === 4) b.writeUInt32LE(val, offset);
    else b.writeUInt16LE(val, offset);
  }
  return b;
}

/** Create a genuine stored (method 0) ZIP archive buffer in-memory. */
export function createStoredZipBuffer(filename, contentUtf8) {
  const nameBuf = Buffer.from(filename, 'utf8');
  const dataBuf = Buffer.from(contentUtf8, 'utf8');
  const checksum = crc32(dataBuf);
  const len = dataBuf.length;
  const nLen = nameBuf.length;

  const lfh = buildHeader(30 + nLen, [
    [0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x0800], [14, 4, checksum],
    [18, 4, len], [22, 4, len], [26, 2, nLen],
  ]);
  nameBuf.copy(lfh, 30);

  const cdh = buildHeader(46 + nLen, [
    [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x0800],
    [16, 4, checksum], [20, 4, len], [24, 4, len], [28, 2, nLen],
  ]);
  nameBuf.copy(cdh, 46);

  const eocd = buildHeader(22, [
    [0, 4, 0x06054b50], [8, 2, 1], [10, 2, 1],
    [12, 4, cdh.length], [16, 4, lfh.length + len],
  ]);

  return Buffer.concat([lfh, dataBuf, cdh, eocd]);
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  let fallback = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) !== 0x06054b50) continue;
    if (i + 22 + buf.readUInt16LE(i + 20) === buf.length) return i;
    if (fallback === -1) fallback = i;
  }
  return fallback;
}

function readZipEntryUtf8(buf, entry) {
  const lfh = entry.localHeaderOffset;
  if ((entry.flags & 0x01) !== 0) throw new Error(`Encrypted ZIP entry is not supported: ${entry.fileName}`);
  if (lfh + 30 > buf.length || buf.readUInt32LE(lfh) !== 0x04034b50) {
    throw new Error(`Corrupted ZIP archive: invalid Local File Header for ${entry.fileName}.`);
  }
  if ((buf.readUInt16LE(lfh + 6) & 0x01) !== 0) {
    throw new Error(`Encrypted ZIP entry is not supported: ${entry.fileName}`);
  }
  const dataStart = lfh + 30 + buf.readUInt16LE(lfh + 26) + buf.readUInt16LE(lfh + 28);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Corrupted ZIP archive: compressed payload for ${entry.fileName} is truncated.`);
  }
  const payload = buf.subarray(dataStart, dataEnd);
  const raw = entry.method === 0 ? payload : entry.method === 8 ? zlib.inflateRawSync(payload) : null;
  if (!raw) throw new Error(`Unsupported ZIP compression method (${entry.method}) for ${entry.fileName}.`);
  const text = raw.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Extract the primary XML simulation document from a DWSIM .dwxmz ZIP archive (stored or deflate). */
export function extractFirstXmlFromZip(inputBuffer) {
  if (!inputBuffer || typeof inputBuffer.length !== 'number') {
    throw new Error('Invalid ZIP input: expected a Buffer or Uint8Array.');
  }
  const buf = toBuf(inputBuffer);
  if (buf.length < 22) {
    throw new Error('Invalid ZIP archive: buffer is too small to contain an End of Central Directory record.');
  }
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset === -1) {
    throw new Error('Corrupted or invalid ZIP archive: End of Central Directory signature (0x06054b50) not found.');
  }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || totalEntries === 0xffff) {
    throw new Error('ZIP64 archives are not supported.');
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error('Corrupted ZIP archive: Central Directory extends past end of buffer.');
  }

  const candidates = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= cdOffset + cdSize; idx++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Corrupted ZIP archive: invalid Central Directory header signature at offset ${cursor}.`);
    }
    const nameLen = buf.readUInt16LE(cursor + 28);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > buf.length) {
      throw new Error('Corrupted ZIP archive: Central Directory entry name exceeds buffer bounds.');
    }
    const fileName = buf.toString('utf8', cursor + 46, nameEnd);
    if (/\.(xml|dwxm)$/i.test(fileName)) {
      candidates.push({
        fileName,
        flags: buf.readUInt16LE(cursor + 8),
        method: buf.readUInt16LE(cursor + 10),
        compressedSize: buf.readUInt32LE(cursor + 20),
        localHeaderOffset: buf.readUInt32LE(cursor + 42),
      });
    }
    cursor = nameEnd + buf.readUInt16LE(cursor + 30) + buf.readUInt16LE(cursor + 32);
  }

  if (candidates.length === 0) {
    throw new Error('No .xml or .dwxm simulation entry found inside ZIP archive.');
  }
  let fallbackXml = null;
  for (const entry of candidates) {
    const xml = readZipEntryUtf8(buf, entry);
    if (xml.includes('DWSIM_Simulation_Data')) return xml;
    if (fallbackXml === null) fallbackXml = xml;
  }
  return fallbackXml;
}

// ---------------------------------------------------------------------------
// Zero-dependency XML Parser & Emitter Helpers
// ---------------------------------------------------------------------------

const XML_ENTITY_MAP = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const XML_ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => XML_ENTITY_MAP[name]);
}

const escapeXml = (str) => String(str ?? '').replace(/[&<>"']/g, (ch) => XML_ESCAPE_MAP[ch]);
const xmlTag = (name, val, indent = '      ') => `${indent}<${name}>${escapeXml(val)}</${name}>`;

function extractBlocks(xml, tagName) {
  const blocks = [];
  const openRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, 'g');
  const tokenRe = new RegExp(`<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<${tagName}(?:\\s[^>]*)?\\/?>|<\\/${tagName}\\s*>`, 'g');

  for (let pos = 0; pos < xml.length;) {
    openRe.lastIndex = pos;
    const match = openRe.exec(xml);
    if (!match) break;

    const fullOpen = match[0];
    const startIdx = match.index;
    const attrStr = fullOpen.slice(tagName.length + 1, -1).trim();
    if (fullOpen.endsWith('/>')) {
      blocks.push({ attrs: attrStr.slice(0, -1).trim(), inner: '', full: fullOpen });
      pos = startIdx + fullOpen.length;
      continue;
    }

    let depth = 1;
    let endIdx = -1;
    let closeLen = 0;
    tokenRe.lastIndex = startIdx + fullOpen.length;
    for (let tok; (tok = tokenRe.exec(xml)) !== null;) {
      const t = tok[0];
      if (t.startsWith('<![CDATA[')) continue;
      if (t.startsWith(`</${tagName}`)) {
        if (--depth === 0) { endIdx = tok.index; closeLen = t.length; break; }
      } else if (!t.endsWith('/>')) {
        depth++;
      }
    }
    if (endIdx === -1) { pos = startIdx + fullOpen.length; continue; }

    blocks.push({ attrs: attrStr, inner: xml.slice(startIdx + fullOpen.length, endIdx), full: xml.slice(startIdx, endIdx + closeLen) });
    pos = endIdx + closeLen;
  }
  return blocks;
}

const firstInner = (xml, tagName, fallback = xml) => {
  const b = extractBlocks(xml, tagName);
  return b.length > 0 ? b[0].inner : fallback;
};

function getAttr(attrStr, attrName) {
  if (!attrStr) return undefined;
  const m = attrStr.match(new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? decodeXmlEntities(m[1] !== undefined ? m[1] : m[2]) : undefined;
}

function getTagText(xml, tagNames) {
  for (const name of Array.isArray(tagNames) ? tagNames : [tagNames]) {
    const blocks = extractBlocks(xml, name);
    if (blocks.length > 0) {
      const text = decodeXmlEntities(blocks[0].inner.trim()).trim();
      if (text) return text;
    }
  }
  return undefined;
}

function getTagNumber(xml, tagNames, fallback = undefined) {
  const txt = getTagText(xml, tagNames);
  if (txt === undefined || txt === '') return fallback;
  const num = Number(txt);
  return Number.isFinite(num) ? num : fallback;
}

// ---------------------------------------------------------------------------
// Canonical Mappings & Field Schemas (shared by Parser & Exporter)
// ---------------------------------------------------------------------------

const COMPOUND_MAP = {
  'carbon dioxide': 'carbon_dioxide', 'co2': 'carbon_dioxide',
  'n-butane': 'n_butane', 'butane': 'n_butane',
  'isobutane': 'isobutane', 'i-butane': 'isobutane',
  'water': 'water', 'h2o': 'water',
  'ethanol': 'ethanol', 'methanol': 'methanol',
  'benzene': 'benzene', 'toluene': 'toluene',
  'methane': 'methane', 'ethane': 'ethane', 'propane': 'propane',
  'n-pentane': 'n_pentane', 'pentane': 'n_pentane',
  'n-hexane': 'n_hexane', 'hexane': 'n_hexane',
  'acetone': 'acetone', 'nitrogen': 'nitrogen', 'oxygen': 'oxygen',
  'hydrogen': 'hydrogen', 'ammonia': 'ammonia',
  'carbon monoxide': 'carbon_monoxide', 'hydrogen sulfide': 'hydrogen_sulfide',
};

const THERMO_RULES = [
  [['peng-robinson', '(pr)'], 'PR', ['pr']],
  [['soave-redlich-kwong', '(srk)'], 'SRK', ['srk']],
  [['nrtl'], 'NRTL-RK'],
  [['uniquac'], 'UNIQUAC'],
  [['steam', 'iapws'], 'IAPWS-IF97'],
  [['raoult', 'ideal'], 'ideal'],
];

const UNIT_TYPE_MAP = {
  distillationcolumn: 'distillation', shortcutcolumn: 'distillation',
  flash: 'flash', vessel: 'flash', separator: 'flash',
  heater: 'heater', cooler: 'cooler', pump: 'pump',
  compressor: 'compressor', expander: 'compressor',
  heatexchanger: 'heat_exchanger', valve: 'valve',
  mixer: 'mixer', splitter: 'splitter',
  rct_conversion: 'reactor_conversion', rct_cstr: 'cstr', rct_pfr: 'pfr',
  pipe: 'pipe_flow', pipesegment: 'pipe_flow',
};

const COMPOUND_FIELDS = [
  ['molarWeight', ['Molar_Weight', 'MolarWeight'], 'Molar_Weight'],
  ['criticalTemperature_K', ['Critical_Temperature', 'CriticalTemperature'], 'Critical_Temperature'],
  ['criticalPressure_Pa', ['Critical_Pressure', 'CriticalPressure'], 'Critical_Pressure'],
  ['acentricFactor', ['Acentric_Factor', 'AcentricFactor'], 'Acentric_Factor'],
];

const UNIT_PARAMS = [
  ['stages', ['NumberOfStages', 'Stages'], 'NumberOfStages'],
  ['refluxRatio', ['RefluxRatio'], 'RefluxRatio'],
  ['duty_kW', ['HeatDuty', 'Duty', 'Duty_kW'], 'HeatDuty'],
  ['pressure_Pa', ['OutletPressure', 'Pressure', 'P'], 'OutletPressure'],
  ['temperature_K', ['OutletTemperature', 'Temperature', 'T'], 'OutletTemperature'],
  ['efficiency', ['Efficiency', 'AdiabaticEfficiency'], 'Efficiency'],
];

const REVERSE_THERMO_MAP = {
  PR: 'Peng-Robinson (PR)',
  SRK: 'Soave-Redlich-Kwong (SRK)',
  'NRTL-RK': 'NRTL',
  UNIQUAC: 'UNIQUAC',
  'IAPWS-IF97': 'Steam Tables (IAPWS-IF97)',
  ideal: "Raoult's Law",
};

const REVERSE_UNIT_MAP = {
  distillation: 'DistillationColumn', flash: 'Flash', heater: 'Heater',
  cooler: 'Cooler', pump: 'Pump', compressor: 'Compressor',
  heat_exchanger: 'HeatExchanger', valve: 'Valve', mixer: 'Mixer',
  splitter: 'Splitter', reactor_conversion: 'RCT_Conversion',
  cstr: 'RCT_CSTR', pfr: 'RCT_PFR', pipe_flow: 'Pipe',
};

export function canonicalizeCompoundName(name) {
  if (!name) return '';
  const key = String(name).trim().toLowerCase();
  return COMPOUND_MAP[key] || key
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function mapPropertyPackage(rawName) {
  if (!rawName) return 'PR';
  const s = String(rawName).toLowerCase();
  for (const [substrings, target, exact = []] of THERMO_RULES) {
    if (exact.includes(s) || substrings.some((k) => s.includes(k))) return target;
  }
  return rawName.trim();
}

function mapUnitType(rawType) {
  if (!rawType) return { mapped: null, isStream: false };
  const normalized = String(rawType).replace(/^.*\./, '').trim();
  const key = normalized.toLowerCase();
  if (key === 'materialstream') return { mapped: 'material_stream', isStream: true };
  if (UNIT_TYPE_MAP[key]) return { mapped: UNIT_TYPE_MAP[key], isStream: false };
  const partial = Object.entries(UNIT_TYPE_MAP).find(([k]) => key.includes(k));
  return partial ? { mapped: partial[1], isStream: false } : { mapped: null, isStream: false, rawName: normalized };
}

// ---------------------------------------------------------------------------
// DWSIM XML Parser
// ---------------------------------------------------------------------------

function parseGraphAndConnections(rootXml) {
  const positionsById = new Map();
  const connections = [];
  const seenEdges = new Set();

  const addEdge = (from, to, fromPort, toPort) => {
    if (!from || !to) return;
    const key = `${from}->${to}:${fromPort}->${toPort}`;
    if (!seenEdges.has(key)) { seenEdges.add(key); connections.push({ from, to, fromPort, toPort }); }
  };

  for (const gb of extractBlocks(firstInner(rootXml, 'GraphicObjects'), 'GraphicObject')) {
    const objName = getTagText(gb.inner, ['Name', 'Tag', 'ComponentName']) || getAttr(gb.attrs, 'name') || '';
    const tag = getTagText(gb.inner, ['Tag']) || objName;
    const pos = { x: getTagNumber(gb.inner, ['X'], 0), y: getTagNumber(gb.inner, ['Y'], 0), tag };
    if (objName) positionsById.set(objName, pos);
    if (tag) positionsById.set(tag, pos);

    for (const ob of extractBlocks(gb.inner, 'OutputConnectors')) {
      extractBlocks(ob.inner, 'Connector').forEach((c, idx) => {
        const to = getTagText(c.inner, ['AttachedTo', 'Target', 'To']) || getAttr(c.attrs, 'AttachedTo');
        addEdge(objName, to, getTagText(c.inner, ['ConnectorName', 'Port']) || `out_${idx}`,
          getTagText(c.inner, ['AttachedToConnectorIndex', 'TargetPort']) || 'in_0');
      });
    }
    for (const ib of extractBlocks(gb.inner, 'InputConnectors')) {
      extractBlocks(ib.inner, 'Connector').forEach((c, idx) => {
        const from = getTagText(c.inner, ['AttachedFrom', 'Source', 'From']) || getAttr(c.attrs, 'AttachedFrom');
        addEdge(from, objName, getTagText(c.inner, ['AttachedFromConnectorIndex', 'SourcePort']) || 'out_0',
          getTagText(c.inner, ['ConnectorName', 'Port']) || `in_${idx}`);
      });
    }
  }

  for (const cb of extractBlocks(rootXml, 'Connection')) {
    addEdge(
      getTagText(cb.inner, ['From', 'Source']) || getAttr(cb.attrs, 'from'),
      getTagText(cb.inner, ['To', 'Target']) || getAttr(cb.attrs, 'to'),
      getTagText(cb.inner, ['FromPort']) || getAttr(cb.attrs, 'fromPort') || 'out_0',
      getTagText(cb.inner, ['ToPort']) || getAttr(cb.attrs, 'toPort') || 'in_0',
    );
  }
  return { positionsById, connections };
}

/** Parse a DWSIM XML simulation string into ChemFlow's structured representation. */
export function parseDWSIMXml(xmlString) {
  if (typeof xmlString !== 'string' || !xmlString.trim()) {
    throw new Error('Invalid DWSIM XML input: expected a non-empty XML string.');
  }
  const rootBlocks = extractBlocks(xmlString, 'DWSIM_Simulation_Data');
  const rootXml = rootBlocks.length > 0 ? rootBlocks[0].inner : xmlString;
  const rootAttrs = rootBlocks.length > 0 ? rootBlocks[0].attrs : '';

  const settingsXml = firstInner(rootXml, 'Settings');
  const metadata = {
    version: getTagText(settingsXml, ['Version', 'DWSIM_Version']) || getAttr(rootAttrs, 'version') || 'unknown',
    name: getTagText(settingsXml, ['SimulationName', 'Name', 'Title']) || 'Untitled DWSIM Simulation',
    description: getTagText(settingsXml, ['SimulationComments', 'Description', 'Comments']) || '',
  };

  const compounds = [];
  const seenCompounds = new Set();
  for (const cb of extractBlocks(firstInner(rootXml, 'Compounds', ''), 'Compound')) {
    const rawName = getTagText(cb.inner, ['Name', 'ComponentName']) || getAttr(cb.attrs, 'name') || '';
    if (!rawName) continue;
    const name = canonicalizeCompoundName(rawName);
    if (seenCompounds.has(name)) continue;
    seenCompounds.add(name);
    const rec = { name, originalName: rawName, casNumber: getTagText(cb.inner, ['CAS_Number', 'CASNumber']) || '' };
    for (const [key, tags] of COMPOUND_FIELDS) rec[key] = getTagNumber(cb.inner, tags, null);
    compounds.push(rec);
  }

  const propertyPackages = extractBlocks(firstInner(rootXml, 'PropertyPackages'), 'PropertyPackage')
    .map((pb) => {
      const rawName = getTagText(pb.inner, ['ComponentName', 'Name', 'Type']) || getAttr(pb.attrs, 'type') || '';
      if (!rawName) return null;
      return { id: getTagText(pb.inner, ['ComponentName', 'ID']) || rawName, name: rawName, chemflowModel: mapPropertyPackage(rawName) };
    })
    .filter(Boolean);
  const primaryThermoModel = propertyPackages[0]?.chemflowModel || 'PR';

  const { positionsById, connections } = parseGraphAndConnections(rootXml);
  const streams = [];
  const units = [];
  const warnings = [];
  const unmappedFeatures = [];

  for (const sb of extractBlocks(firstInner(rootXml, 'SimulationObjects'), 'SimulationObject')) {
    const rawType = getTagText(sb.inner, ['Type', 'ObjectType']) || getAttr(sb.attrs, 'type') || '';
    const id = getTagText(sb.inner, ['ComponentName', 'Name', 'ID']) || getAttr(sb.attrs, 'id') || '';
    const pos = positionsById.get(id);
    const name = getTagText(sb.inner, ['Tag', 'ComponentDescription', 'Name']) || pos?.tag || id;
    const { mapped, isStream, rawName } = mapUnitType(rawType);
    const xy = { x: pos?.x ?? 0, y: pos?.y ?? 0 };

    if (isStream) {
      const composition = {};
      for (const scb of extractBlocks(sb.inner, 'Compound')) {
        const cn = getTagText(scb.inner, ['Name', 'ComponentName']) || getAttr(scb.attrs, 'name');
        const mf = getTagNumber(scb.inner, ['MoleFraction', 'MolarFraction'], null);
        if (cn && mf !== null) composition[canonicalizeCompoundName(cn)] = mf;
      }
      streams.push({
        id: id || name, name,
        temperature_K: getTagNumber(sb.inner, ['Temperature', 'T'], 298.15),
        pressure_Pa: getTagNumber(sb.inner, ['Pressure', 'P'], 101325),
        massFlow_kg_s: getTagNumber(sb.inner, ['MassFlow', 'W'], 0),
        molarFlow_mol_s: getTagNumber(sb.inner, ['MolarFlow', 'M'], 0),
        composition, ...xy,
      });
    } else if (mapped) {
      const unit = { id: id || name, name, type: mapped, dwsimType: rawType, ...xy };
      for (const [key, tags] of UNIT_PARAMS) {
        const v = getTagNumber(sb.inner, tags, null);
        if (v !== null) unit[key] = v;
      }
      units.push(unit);
    } else {
      const feat = rawName || rawType || id || 'UnknownObject';
      unmappedFeatures.push(feat);
      warnings.push(`Unmapped DWSIM object type "${feat}" (id: ${id || 'unknown'})`);
    }
  }

  const chemflowFlowsheet = {
    thermoModel: primaryThermoModel,
    compounds: compounds.map((c) => c.name),
    nodes: units.map(({ id, type, name, x, y, ...rest }) => {
      const params = {};
      for (const [k] of UNIT_PARAMS) if (rest[k] !== undefined) params[k] = rest[k];
      return { id, type, name, x, y, params };
    }),
    edges: connections.map((c, idx) => ({ id: `edge_${idx + 1}`, ...c })),
    feeds: streams.map(({ x: _x, y: _y, ...s }) => s),
  };

  return {
    format: 'dwsim-xml', metadata, compounds, propertyPackages, primaryThermoModel,
    streams, units, connections, warnings, unmappedFeatures, chemflowFlowsheet,
  };
}

// ---------------------------------------------------------------------------
// Unified DWSIM Importer
// ---------------------------------------------------------------------------

const LEGACY_METHODS = { '.dwg': 'importDWG', '.inp': 'importINP', '.xtes': 'importXTES' };

function dispatchLegacy(content, ext) {
  const method = LEGACY_METHODS[ext];
  if (!method) throw new Error(`Unsupported DWSIM file format: ${ext}`);
  return require('./dwism.mj')[method](content);
}

/** Import DWSIM simulation from a file path, Buffer/Uint8Array, or raw string. */
export async function importDWSIM(input, extHint) {
  let ext = extHint ? extHint.toLowerCase() : '';
  if (ext && !ext.startsWith('.')) ext = `.${ext}`;

  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    const buf = toBuf(input);
    if (!ext) {
      const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      if (isZip) ext = '.dwxmz';
      else if (buf.toString('utf8', 0, Math.min(buf.length, 64)).trimStart().startsWith('<')) ext = '.xml';
    }
    if (ext === '.dwxmz') return parseDWSIMXml(extractFirstXmlFromZip(buf));
    if (ext === '.xml' || ext === '.dwxm') return parseDWSIMXml(buf.toString('utf8'));
    return dispatchLegacy(buf.toString('utf8'), ext || '.dwg');
  }

  if (typeof input === 'string') {
    const trimmed = input.trimStart();
    if (trimmed.startsWith('<')) return parseDWSIMXml(input);
    if (!trimmed.startsWith('{') && !trimmed.includes('\n') && fs.existsSync(input)) {
      const fileExt = ext || path.extname(input).toLowerCase();
      if (fileExt === '.dwxmz') return parseDWSIMXml(extractFirstXmlFromZip(fs.readFileSync(input)));
      const text = fs.readFileSync(input, 'utf8');
      return (fileExt === '.xml' || fileExt === '.dwxm') ? parseDWSIMXml(text) : dispatchLegacy(text, fileExt);
    }
    return (ext === '.xml' || ext === '.dwxm') ? parseDWSIMXml(input) : dispatchLegacy(input, ext || '.dwg');
  }

  throw new Error('Unsupported input type for importDWSIM: expected file path, Buffer/Uint8Array, or XML/text string.');
}

// ---------------------------------------------------------------------------
// DWSIM XML Exporter (Round-trip interop)
// ---------------------------------------------------------------------------

/** Export a ChemFlow flowsheet (or parsed DWSIM result) to valid <DWSIM_Simulation_Data> XML. */
export function exportToDWSIMXml(flowsheet) {
  if (!flowsheet || typeof flowsheet !== 'object') {
    throw new Error('exportToDWSIMXml requires a flowsheet object.');
  }
  const cf = flowsheet.chemflowFlowsheet || flowsheet;
  const meta = flowsheet.metadata || {};
  const version = meta.version || '8.6.0';
  const simName = meta.name || flowsheet.name || 'ChemFlow Export';
  const simDesc = meta.description || flowsheet.description || '';
  const thermoKey = flowsheet.primaryThermoModel || cf.thermoModel || 'PR';
  const ppName = REVERSE_THERMO_MAP[thermoKey] || thermoKey;

  const compoundList = (flowsheet.compounds || cf.compounds || []).map((c) =>
    typeof c === 'string' ? { name: c } : { ...c, name: c.originalName || c.name });
  const streams = flowsheet.streams || cf.feeds || [];
  const units = flowsheet.units || cf.nodes || [];
  const connections = flowsheet.connections || cf.edges || [];

  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<DWSIM_Simulation_Data version="${escapeXml(version)}">`,
    '  <Settings>',
    xmlTag('Version', version, '    '),
    xmlTag('SimulationName', simName, '    '),
    xmlTag('SimulationComments', simDesc, '    '),
    '  </Settings>',
    '  <Compounds>',
  ];

  for (const c of compoundList) {
    lines.push('    <Compound>', xmlTag('Name', c.name));
    if (c.casNumber) lines.push(xmlTag('CAS_Number', c.casNumber));
    for (const [key, , xmlName] of COMPOUND_FIELDS) {
      if (c[key] !== undefined && c[key] !== '' && c[key] !== null) lines.push(xmlTag(xmlName, c[key]));
    }
    lines.push('    </Compound>');
  }
  lines.push(
    '  </Compounds>',
    '  <PropertyPackages>',
    '    <PropertyPackage>',
    xmlTag('ComponentName', ppName),
    xmlTag('Name', ppName),
    '    </PropertyPackage>',
    '  </PropertyPackages>',
    '  <SimulationObjects>',
  );

  for (const s of streams) {
    const sid = s.id || s.name;
    lines.push(
      '    <SimulationObject>',
      '      <Type>DWSIM.Thermodynamics.Streams.MaterialStream</Type>',
      xmlTag('ComponentName', sid),
      xmlTag('Tag', s.name || sid),
      xmlTag('Temperature', s.temperature_K ?? 298.15),
      xmlTag('Pressure', s.pressure_Pa ?? 101325),
      xmlTag('MassFlow', s.massFlow_kg_s ?? 0),
      xmlTag('MolarFlow', s.molarFlow_mol_s ?? 0),
    );
    if (s.composition && typeof s.composition === 'object') {
      lines.push('      <Compounds>');
      for (const [comp, frac] of Object.entries(s.composition)) {
        lines.push('        <Compound>', xmlTag('Name', comp, '          '), xmlTag('MoleFraction', frac, '          '), '        </Compound>');
      }
      lines.push('      </Compounds>');
    }
    lines.push('    </SimulationObject>');
  }

  for (const u of units) {
    const uid = u.id || u.name;
    const p = u.params || u;
    lines.push(
      '    <SimulationObject>',
      xmlTag('Type', u.dwsimType || REVERSE_UNIT_MAP[u.type] || u.type),
      xmlTag('ComponentName', uid),
      xmlTag('Tag', u.name || uid),
    );
    for (const [key, , xmlName] of UNIT_PARAMS) {
      if (p[key] !== undefined) lines.push(xmlTag(xmlName, p[key]));
    }
    lines.push('    </SimulationObject>');
  }

  lines.push('  </SimulationObjects>', '  <GraphicObjects>');
  for (const obj of [...streams, ...units]) {
    const id = obj.id || obj.name;
    const outConns = connections.filter((c) => c.from === id);
    lines.push(
      '    <GraphicObject>',
      xmlTag('Name', id),
      xmlTag('Tag', obj.name || id),
      xmlTag('X', obj.x ?? 0),
      xmlTag('Y', obj.y ?? 0),
    );
    if (outConns.length > 0) {
      lines.push('      <OutputConnectors>');
      for (const c of outConns) {
        lines.push(
          '        <Connector>',
          xmlTag('ConnectorName', c.fromPort || 'out_0', '          '),
          xmlTag('AttachedTo', c.to, '          '),
          xmlTag('AttachedToConnectorIndex', c.toPort || 'in_0', '          '),
          '        </Connector>',
        );
      }
      lines.push('      </OutputConnectors>');
    }
    lines.push('    </GraphicObject>');
  }
  lines.push('  </GraphicObjects>', '</DWSIM_Simulation_Data>');
  return lines.join('\n');
}
