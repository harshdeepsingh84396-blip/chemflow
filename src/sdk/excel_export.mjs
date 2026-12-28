// ChemFlow Studio / ASURA 2.0 — Zero-dependency Excel export helpers
// MIT License. Pure ESM, Node built-ins only.
//
//   toCsv(rows, options)              RFC 4180 CSV (CRLF line endings)
//   toSpreadsheetXml(sheets)          Excel 2003 SpreadsheetML XML
//   toXlsxBuffer(sheets)              Real minimal .xlsx (multi-entry stored ZIP)
//   buildTransientWorkbook(result)    Sheets[] from runFlowsheetTransient() output
//   buildThermoSheet(result)          Sheet object from runAdvancedThermo() output
//
// `sheets` = [{ name, rows }] or [{ name, columns, rows }].
// `rows` may be arrays of values, or plain objects (keys / columns become headers).

// ---------------------------------------------------------------------------
// Shared value helpers
// ---------------------------------------------------------------------------

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Escape text for XML element content / attribute values. */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Excel column letters for a 0-based column index (0 -> A, 26 -> AA). */
export function columnLetter(index) {
  let n = Math.floor(Number(index));
  if (!Number.isFinite(n) || n < 0) throw new Error(`columnLetter: invalid index ${index}`);
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Sanitize an Excel worksheet name (<=31 chars, no []:*?/\, non-empty, unique). */
export function sanitizeSheetName(name, used = new Set()) {
  let base = String(name ?? '').replace(/[\[\]:*?\/\\]/g, '_').replace(/[\u0000-\u001F]/g, ' ').trim();
  if (!base) base = 'Sheet';
  base = base.slice(0, 31);
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${n++}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
}

function normalizeColumn(col, index) {
  if (col && typeof col === 'object') {
    const key = col.key ?? col.id ?? col.name ?? col.field ?? index;
    const label = col.label ?? col.title ?? col.header ?? key;
    return { key, label: String(label) };
  }
  return { key: col, label: String(col) };
}

/**
 * Normalize one sheet definition into a tabular matrix.
 * Returns { name, header: string[]|null, rows: unknown[][] }.
 */
function normalizeSheet(sheet, index, usedNames) {
  let def;
  if (Array.isArray(sheet)) def = { rows: sheet };
  else if (isPlainObject(sheet)) def = sheet;
  else throw new Error(`Invalid sheet at index ${index}: expected { name, rows }`);

  const name = sanitizeSheetName(def.name ?? `Sheet${index + 1}`, usedNames);
  const rowsIn = Array.isArray(def.rows) ? def.rows : [];
  const hasColumns = Array.isArray(def.columns) && def.columns.length > 0;
  const columns = hasColumns ? def.columns.map((c, i) => normalizeColumn(c, i)) : null;

  const objectRows = rowsIn.some((r) => isPlainObject(r));
  const allArrays = rowsIn.length > 0 && rowsIn.every((r) => Array.isArray(r));

  if (columns) {
    const rows = rowsIn.map((row) => {
      if (Array.isArray(row)) return columns.map((_, i) => row[i]);
      if (isPlainObject(row)) return columns.map((c) => row[c.key]);
      return columns.map((_, i) => (i === 0 ? row : undefined));
    });
    return { name, header: columns.map((c) => c.label), rows };
  }

  if (allArrays) {
    return { name, header: null, rows: rowsIn.map((r) => r.slice()) };
  }

  if (objectRows) {
    const keys = [];
    const seen = new Set();
    for (const row of rowsIn) {
      if (!isPlainObject(row)) continue;
      for (const k of Object.keys(row)) {
        if (!seen.has(k)) { seen.add(k); keys.push(k); }
      }
    }
    const rows = rowsIn.map((row) => {
      if (isPlainObject(row)) return keys.map((k) => row[k]);
      if (Array.isArray(row)) return row;
      return keys.map((_, i) => (i === 0 ? row : undefined));
    });
    return { name, header: keys, rows };
  }

  // Primitive rows -> single-cell rows
  return { name, header: null, rows: rowsIn.map((r) => [r]) };
}

function normalizeSheets(sheets) {
  const list = Array.isArray(sheets) ? sheets : [sheets];
  if (list.length === 0) throw new Error('At least one sheet is required');
  const used = new Set();
  return list.map((s, i) => normalizeSheet(s, i, used));
}

function toNumberOrNull(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return Object.is(v, -0) ? 0 : v;
  }
  if (typeof v === 'bigint') return Number(v);
  return null;
}

function toDisplayString(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    try { return JSON.stringify(v); } catch { return String(v); }
  }
  return String(v);
}

// ---------------------------------------------------------------------------
// CSV (RFC 4180)
// ---------------------------------------------------------------------------

/**
 * Convert rows to RFC 4180 CSV text.
 * @param {Array<Array|Object>} rows
 * @param {{ columns?: Array<string|Object>, header?: boolean, delimiter?: string, eol?: string, bom?: boolean, quoteAll?: boolean }} [options]
 * @returns {string}
 */
export function toCsv(rows, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const delimiter = opts.delimiter ?? ',';
  const eol = opts.eol ?? '\r\n';
  const quote = '"';
  const list = Array.isArray(rows) ? rows : [];
  const isObj = (r) => isPlainObject(r);

  let columns = null;
  if (Array.isArray(opts.columns) && opts.columns.length > 0) {
    columns = opts.columns.map((c, i) => normalizeColumn(c, i));
  } else if (list.some(isObj)) {
    const keys = [];
    const seen = new Set();
    for (const row of list) {
      if (!isObj(row)) continue;
      for (const k of Object.keys(row)) {
        if (!seen.has(k)) { seen.add(k); keys.push(k); }
      }
    }
    columns = keys.map((k) => ({ key: k, label: k }));
  }

  const includeHeader = opts.header !== undefined
    ? Boolean(opts.header)
    : Boolean(columns && list.some(isObj));

  const field = (value) => {
    if (value === null || value === undefined) return '';
    let s;
    if (typeof value === 'number') s = Number.isFinite(value) ? (Object.is(value, -0) ? '0' : String(value)) : '';
    else if (typeof value === 'boolean') s = value ? 'TRUE' : 'FALSE';
    else if (value instanceof Date) s = value.toISOString();
    else if (typeof value === 'object') {
      try { s = JSON.stringify(value); } catch { s = String(value); }
    } else s = String(value);
    const needsQuote = opts.quoteAll
      || s.includes(quote) || s.includes(delimiter) || s.includes('\n') || s.includes('\r')
      || /^[ \t]|[ \t]$/.test(s);
    return needsQuote ? `${quote}${s.replace(/"/g, '""')}${quote}` : s;
  };

  const lines = [];
  if (columns) {
    if (includeHeader) lines.push(columns.map((c) => field(c.label)).join(delimiter));
    for (const row of list) {
      if (Array.isArray(row)) lines.push(columns.map((_, i) => field(row[i])).join(delimiter));
      else if (isObj(row)) lines.push(columns.map((c) => field(row[c.key])).join(delimiter));
      else lines.push(field(row));
    }
  } else {
    if (opts.header === true && Array.isArray(opts.headerRow)) lines.push(opts.headerRow.map(field).join(delimiter));
    for (const row of list) {
      if (Array.isArray(row)) lines.push(row.map(field).join(delimiter));
      else lines.push(field(row));
    }
  }
  const body = lines.length ? lines.join(eol) + eol : '';
  return opts.bom ? '\uFEFF' + body : body;
}

// ---------------------------------------------------------------------------
// Excel 2003 SpreadsheetML XML
// ---------------------------------------------------------------------------

/**
 * Build Excel 2003 SpreadsheetML XML (Workbook/Worksheet/Table/Row/Cell).
 * @param {Array|Object} sheets - [{ name, rows }] or [{ name, columns, rows }]
 * @returns {string}
 */
export function toSpreadsheetXml(sheets) {
  const normalized = normalizeSheets(sheets);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    ' <Styles>',
    '  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Bottom"/></Style>',
    '  <Style ss:ID="sHeader"><Font ss:Bold="1"/></Style>',
    ' </Styles>',
  ];
  for (const sheet of normalized) {
    lines.push(` <Worksheet ss:Name="${escapeXml(sheet.name)}">`);
    lines.push('  <Table>');
    const pushRow = (values, styleId) => {
      lines.push('   <Row>');
      for (const value of values) {
        const style = styleId ? ` ss:StyleID="${styleId}"` : '';
        if (value === null || value === undefined || value === '') {
          lines.push(`    <Cell${style}/>`);
          continue;
        }
        const num = toNumberOrNull(value);
        if (num !== null) {
          lines.push(`    <Cell${style}><Data ss:Type="Number">${num}</Data></Cell>`);
        } else {
          const text = escapeXml(toDisplayString(value));
          const preserve = /^\s|\s$/.test(text) || text.includes('\n') ? ' xml:space="preserve"' : '';
          lines.push(`    <Cell${style}><Data ss:Type="String">${preserve ? `<span${preserve}>` : ''}${text}${preserve ? '</span>' : ''}</Data></Cell>`);
        }
      }
      lines.push('   </Row>');
    };
    if (sheet.header) pushRow(sheet.header, 'sHeader');
    for (const row of sheet.rows) pushRow(row, null);
    lines.push('  </Table>');
    lines.push(' </Worksheet>');
  }
  lines.push('</Workbook>');
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Minimal real .xlsx writer (stored ZIP, Office Open XML)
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

/** Standard IEEE 802.3 CRC-32. */
export function crc32(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let crc = 0xffffffff;
  for (let i = 0; i < b.length; i++) crc = CRC32_TABLE[(crc ^ b[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a genuine multi-entry stored (compression method 0) ZIP archive.
 * Deterministic: fixed 1980-01-01 timestamps, UTF-8 filenames.
 * @param {Array<{ name: string, data: Buffer|Uint8Array|string }>} entries
 * @returns {Buffer}
 */
export function createStoredZipArchive(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('createStoredZipArchive requires a non-empty entries array');
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const DOS_TIME = 0x0000; // 00:00:00
  const DOS_DATE = 0x0021; // 1980-01-01

  for (const entry of entries) {
    const name = String(entry.name ?? '').replace(/\\/g, '/');
    if (!name) throw new Error('createStoredZipArchive: entry name is required');
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data)
      ? entry.data
      : entry.data instanceof Uint8Array
        ? Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
        : Buffer.from(String(entry.data ?? ''), 'utf8');
    const checksum = crc32(dataBuf);
    const size = dataBuf.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);       // version needed to extract
    lfh.writeUInt16LE(0x0800, 6);   // UTF-8 filename flag
    lfh.writeUInt16LE(0, 8);        // method 0 = stored
    lfh.writeUInt16LE(DOS_TIME, 10);
    lfh.writeUInt16LE(DOS_DATE, 12);
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(size, 18);
    lfh.writeUInt32LE(size, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localChunks.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);       // version made by
    cdh.writeUInt16LE(20, 6);       // version needed
    cdh.writeUInt16LE(0x0800, 8);   // UTF-8 flag
    cdh.writeUInt16LE(0, 10);       // method stored
    cdh.writeUInt16LE(DOS_TIME, 12);
    cdh.writeUInt16LE(DOS_DATE, 14);
    cdh.writeUInt32LE(checksum, 16);
    cdh.writeUInt32LE(size, 20);
    cdh.writeUInt32LE(size, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);       // extra length
    cdh.writeUInt16LE(0, 32);       // comment length
    cdh.writeUInt16LE(0, 34);       // disk number start
    cdh.writeUInt16LE(0, 36);       // internal attrs
    cdh.writeUInt32LE(0, 38);       // external attrs
    cdh.writeUInt32LE(offset, 42);  // local header offset
    centralChunks.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + dataBuf.length;
  }

  const central = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);                  // disk number
  eocd.writeUInt16LE(0, 6);                  // central dir start disk
  eocd.writeUInt16LE(entries.length, 8);     // entries on this disk
  eocd.writeUInt16LE(entries.length, 10);    // total entries
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);                 // comment length
  return Buffer.concat([...localChunks, central, eocd]);
}

function sheetXml(sheet) {
  const parts = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  ];
  const rowCount = (sheet.header ? 1 : 0) + sheet.rows.length;
  let maxCols = sheet.header ? sheet.header.length : 0;
  for (const row of sheet.rows) maxCols = Math.max(maxCols, row.length);
  if (rowCount > 0 && maxCols > 0) {
    parts.push(`<dimension ref="A1:${columnLetter(maxCols - 1)}${rowCount}"/>`);
  }
  parts.push('<sheetData>');
  let r = 1;
  const pushRow = (values, styleId) => {
    const cells = [];
    for (let c = 0; c < values.length; c++) {
      const value = values[c];
      if (value === null || value === undefined || value === '') continue;
      const ref = `${columnLetter(c)}${r}`;
      const style = styleId ? ` s="${styleId}"` : '';
      const num = toNumberOrNull(value);
      if (num !== null) {
        cells.push(`<c r="${ref}"${style}><v>${num}</v></c>`);
      } else if (typeof value === 'boolean') {
        cells.push(`<c r="${ref}" t="b"${style}><v>${value ? 1 : 0}</v></c>`);
      } else {
        const text = escapeXml(toDisplayString(value));
        cells.push(`<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${text}</t></is></c>`);
      }
    }
    parts.push(`<row r="${r}">${cells.join('')}</row>`);
    r++;
  };
  if (sheet.header) pushRow(sheet.header, 1);
  for (const row of sheet.rows) pushRow(row, 0);
  parts.push('</sheetData></worksheet>');
  return parts.join('');
}

const CONTENT_TYPES_PREFIX = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';

const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
  + '</Relationships>';

const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>';

/**
 * Build a genuine minimal .xlsx workbook buffer (stored ZIP with valid CRC32).
 * All string cells are written as inlineStr (no sharedStrings table needed).
 * @param {Array|Object} sheets - [{ name, rows }] or [{ name, columns, rows }]
 * @returns {Buffer}
 */
export function toXlsxBuffer(sheets) {
  const normalized = normalizeSheets(sheets);
  const entries = [];
  const overrides = [];
  const sheetTags = [];
  const relTags = [];
  normalized.forEach((sheet, i) => {
    const n = i + 1;
    entries.push({ name: `xl/worksheets/sheet${n}.xml`, data: sheetXml(sheet) });
    overrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    sheetTags.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    relTags.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
  });
  const styleRid = `rId${normalized.length + 1}`;
  relTags.push(`<Relationship Id="${styleRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);
  const contentTypes = CONTENT_TYPES_PREFIX + overrides.join('') + '</Types>';
  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheets>${sheetTags.join('')}</sheets></workbook>`;
  const workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + relTags.join('')
    + '</Relationships>';
  entries.unshift(
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: STYLES_XML },
  );
  return createStoredZipArchive(entries);
}

// ---------------------------------------------------------------------------
// Simulation-result flattening helpers
// ---------------------------------------------------------------------------

function isPrimitiveLeaf(v) {
  return v === null || v === undefined || typeof v !== 'object' || v instanceof Date;
}

/**
 * Flatten a nested result object into [propertyPath, value] rows.
 * @param {unknown} value
 * @param {string} [prefix]
 * @param {Array<[string, unknown]>} [out]
 * @returns {Array<[string, unknown]>}
 */
export function flattenResultRows(value, prefix = '', out = []) {
  if (isPrimitiveLeaf(value)) {
    out.push([prefix, value === null || value === undefined ? '' : (value instanceof Date ? value.toISOString() : value)]);
    return out;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) { out.push([prefix, '']); return out; }
    value.forEach((item, i) => {
      const key = `${prefix}[${i}]`;
      if (isPrimitiveLeaf(item)) out.push([key, item === null || item === undefined ? '' : (item instanceof Date ? item.toISOString() : item)]);
      else flattenResultRows(item, key, out);
    });
    return out;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) { out.push([prefix, '']); return out; }
  for (const [k, v] of entries) flattenResultRows(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

/**
 * Convert a runFlowsheetTransient() result ({ times, units: { id: { T_C, conversion, flowRate } } })
 * into sheets for toXlsxBuffer() / toSpreadsheetXml(). Includes a Summary sheet and
 * one time-series sheet per unit.
 * @param {Object} result
 * @returns {Array<{ name: string, columns: Array, rows: Array }>}
 */
export function buildTransientWorkbook(result) {
  if (!isPlainObject(result)) throw new Error('buildTransientWorkbook requires a transient result object');
  const summary = [];
  for (const key of ['dt', 'tFinal', 'steps', 'steadyStateReached', 'finalMaxDelta']) {
    if (result[key] !== undefined) summary.push([key, result[key]]);
  }
  const times = Array.isArray(result.times) ? result.times : null;

  const units = [];
  if (Array.isArray(result.units)) {
    for (const u of result.units) {
      if (isPlainObject(u) && u.id !== undefined) units.push([String(u.id), u]);
    }
  } else if (isPlainObject(result.units)) {
    for (const [id, u] of Object.entries(result.units)) units.push([id, isPlainObject(u) ? u : {}]);
  }
  summary.push(['unitCount', units.length]);
  if (isPlainObject(result.recycles)) {
    const rc = result.recycles;
    if (rc.coupled !== undefined) summary.push(['recycles.coupled', Boolean(rc.coupled)]);
    if (rc.sccCount !== undefined) summary.push(['recycles.sccCount', rc.sccCount]);
    if (Array.isArray(rc.tearEdges)) summary.push(['recycles.tearEdges', rc.tearEdges.join(', ')]);
  }

  const sheets = [{ name: 'Summary', columns: ['Metric', 'Value'], rows: summary }];
  const used = new Set(['summary']);
  for (const [id, series] of units) {
    const time = times || (Array.isArray(series.time) ? series.time : null);
    const seriesKeys = Object.keys(series).filter((k) => {
      if (k === 'id' || k === 'type' || k === 'time') return false;
      const v = series[k];
      return Array.isArray(v) && v.every(isPrimitiveLeaf);
    });
    const columns = [...(time ? ['time_s'] : []), ...seriesKeys];
    let n = time ? time.length : 0;
    for (const k of seriesKeys) n = Math.max(n, series[k].length);
    const rows = [];
    for (let i = 0; i < n; i++) {
      const row = [];
      if (time) row.push(time[i] ?? '');
      for (const k of seriesKeys) row.push(series[k][i] ?? '');
      rows.push(row);
    }
    sheets.push({ name: sanitizeSheetName(`unit_${id}`, used), columns, rows });
  }
  return sheets;
}

/**
 * Convert a runAdvancedThermo() result (including the 'overview' result with
 * samples) into a single { name, columns, rows } sheet of Property/Value pairs.
 * @param {Object} result
 * @param {{ name?: string }} [options]
 * @returns {{ name: string, columns: Array, rows: Array }}
 */
export function buildThermoSheet(result, options = {}) {
  if (!isPlainObject(result)) throw new Error('buildThermoSheet requires a thermodynamic result object');
  const name = (isPlainObject(options) && options.name) || 'Thermo';
  const rows = [];
  if (isPlainObject(result.samples)) {
    for (const [sampleKey, sampleVal] of Object.entries(result.samples)) {
      flattenResultRows(sampleVal, sampleKey, rows);
    }
  } else {
    flattenResultRows(result, '', rows);
  }
  return { name, columns: ['Property', 'Value'], rows };
}

export default {
  escapeXml,
  columnLetter,
  sanitizeSheetName,
  toCsv,
  toSpreadsheetXml,
  toXlsxBuffer,
  crc32,
  createStoredZipArchive,
  flattenResultRows,
  buildTransientWorkbook,
  buildThermoSheet,
};
