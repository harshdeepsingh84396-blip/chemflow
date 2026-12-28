#!/usr/bin/env node
// ChemFlow Studio v7+ / ASURA 2.0 CLI
//   node cli.mjs                  -> classic demo plant report (unchanged)
//   node cli.mjs --help           -> usage for all subcommands
// All subcommands accept --json for machine-readable stdout (no other stdout output).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url));
const BOOL_FLAGS = new Set(['json', 'help', 'demo', 'version']);
const VALUE_FLAGS = new Set([
  'payload', 'system', 'plant', 'method', 'options', 'format', 'out',
  'model', 'stages', 'reflux', 'feed-stage', 'max-iter',
]);

const HELP = `ChemFlow Studio / ASURA 2.0 CLI

Usage:
  node cli.mjs                                   Run the built-in demo plant (default)
  node cli.mjs --help | -h                       Show this help
  node cli.mjs --version                         Print package version
  node cli.mjs list-models [--json]
  node cli.mjs thermo <model> [--payload '<json>'] [--json]
  node cli.mjs mesh [--system ethanol_water|benzene_toluene|methanol_water] [--model <id>]
                    [--stages N] [--feed-stage N] [--reflux R] [--max-iter N] [--json]
  node cli.mjs solve-flow [file.json] [--plant mixed|heavy] [--method auto|direct|wegstein|broyden|anderson] [--json]
  node cli.mjs dynamics <file.json> [--options '<json>'] [--json]
  node cli.mjs export-dwsim <file.json> [--format xml|dwxmz] [--out path] [--json]
  node cli.mjs export-hysys <file.json> [--out path] [--json]
  node cli.mjs python-sdk [--out path] [--json]

Flags:
  --json     Machine-readable JSON on stdout only (errors as {"error":{"code","message"}})
  --out      Output file path for export / python-sdk commands
  --help     Show help

Subcommand notes:
  thermo models: pcsaft, naturalgas, gerg_2008, electrolyte, pitzer, sle, hydrate, iapws, overview
  solve-flow without a file uses the built-in --plant preset ("mixed" by default)
  dynamics file JSON: {"units":[...],"connections":[...],"options":{...}}
  export-dwsim without --out prints XML (xml format) or writes <name>.dwxmz in the cwd
  exit codes: 0 success, 1 error or unknown usage
`;

function parseArgv(argv) {
  const positionals = [];
  const flags = {};
  const errors = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '-h') { flags.help = true; continue; }
    if (typeof token !== 'string' || !token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    let name = token.slice(2);
    let value;
    const eq = name.indexOf('=');
    if (eq >= 0) { value = name.slice(eq + 1); name = name.slice(0, eq); }
    if (BOOL_FLAGS.has(name)) {
      if (value !== undefined) { errors.push(`Flag --${name} does not take a value`); continue; }
      flags[name] = true;
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      if (value === undefined) {
        if (i + 1 >= argv.length) { errors.push(`Flag --${name} requires a value`); continue; }
        value = argv[++i];
      }
      flags[name] = value;
      continue;
    }
    errors.push(`Unknown flag: --${name}`);
  }
  return { positionals, flags, errors };
}

function readJsonFile(filePath, label = 'file') {
  const resolved = path.resolve(filePath);
  let text;
  try {
    text = fs.readFileSync(resolved, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read ${label} "${filePath}": ${err.message}`);
  }
  try {
    return { resolved, data: JSON.parse(text) };
  } catch (err) {
    throw new Error(`Invalid JSON in ${label} "${filePath}": ${err.message}`);
  }
}

function unwrapFlowsheet(data, label) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${label}: expected a JSON object`);
  }
  if (Array.isArray(data.nodes) && Array.isArray(data.edges)) return data;
  if (data.flowsheet && Array.isArray(data.flowsheet.nodes) && Array.isArray(data.flowsheet.edges)) return data.flowsheet;
  if (Array.isArray(data.plant) && Array.isArray(data.edges)) return data;
  throw new Error(`${label}: expected a flowsheet with "nodes" and "edges" arrays (or {"flowsheet": {...}})`);
}

// ---------------------------------------------------------------------------
// Classic demo (default, no arguments)
// ---------------------------------------------------------------------------

async function runDemo() {
  const { evaluateDemoPlant, runPinchAnalysisFromUnits, optimizeDeltaTmin, optimizeMultiobjective } = await import('./src/index.mjs');
  const r = evaluateDemoPlant();

  const out = [];
  out.push('='.repeat(64));
  out.push('ChemFlow Studio v7 - Demo Plant Results');
  out.push('='.repeat(64));
  out.push(`Units simulated: ${r.units.length} (${r.units.map((u) => u.type).join(', ')})`);
  out.push(`Installed CAPEX: $${r.installedCAPEX.toLocaleString('en-US')}`);
  out.push(`Dynamic NPV (15y, 10%, 21% tax): $${r.economics.npv.toLocaleString('en-US', { maximumFractionDigits: 2 })}  payback year: ${r.economics.paybackYear}`);
  out.push(`HEN Pinch ΔTmin=10K: hot utility ${r.combined.hen.minHotUtility} kW, cold utility ${r.combined.hen.minColdUtility} kW, TAC $${r.combined.hen.tac}`);
  out.push(`HEN CO2e: ${r.combined.hen.approximateCO2e} kg/hr | utility costs: ${JSON.stringify(r.combined.hen.utilityCosts)}`);
  out.push(`Water: fresh ${r.water.totalFreshWaterTonne} t | evap ${r.water.totalEvaporationTonne} t | recycle ${r.combined.wen.recyclePercentage}%`);
  out.push(`Synergies: ${r.combined.integrated.synergies.length} identified`);
  r.combined.integrated.synergies.forEach((s) => out.push(`  - ${s}`));

  const opt = optimizeDeltaTmin(r.units, runPinchAnalysisFromUnits, 5, 30);
  out.push(`Optimal ΔTmin: ${opt.deltaTmin} K (TAC $${opt.tac})`);
  const mo = optimizeMultiobjective(r.units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, co2Weight: 5 });
  out.push(`Multi-objective best ΔTmin: ${mo.best.deltaTmin} K (TAC $${mo.best.tac}, CO2e ${mo.best.co2e})`);
  out.push('='.repeat(64));
  process.stdout.write(out.join('\n') + '\n');
}

// ---------------------------------------------------------------------------
// Subcommands
// ---------------------------------------------------------------------------

const MESH_PRESETS = {
  ethanol_water: {
    description: 'Ethanol/water column, 12 stages, ideal VLE (Raoult) — converges reliably',
    options: {
      feed: { m_dot_mol_s: 100, z: { ethanol: 0.4, water: 0.6 }, T_K: 350, q: 1 },
      nStages: 12, feedStage: 6, refluxRatio: 2.0, thermoModel: 'ideal',
    },
  },
  benzene_toluene: {
    description: 'Benzene/toluene column, 10 stages, Peng-Robinson',
    options: {
      feed: { m_dot_mol_s: 100, z: { benzene: 0.5, toluene: 0.5 }, T_K: 365, q: 1 },
      nStages: 10, feedStage: 5, refluxRatio: 2.0, thermoModel: 'PR',
    },
  },
  methanol_water: {
    description: 'Methanol/water column, 12 stages, NRTL',
    options: {
      feed: { m_dot_mol_s: 100, z: { methanol: 0.4, water: 0.6 }, T_K: 345, q: 1 },
      nStages: 12, feedStage: 6, refluxRatio: 2.5, thermoModel: 'NRTL',
    },
  },
};

async function cmdListModels(flags, emit) {
  const { ADVANCED_THERMO_MODELS } = await import('./src/thermo/advanced_thermo.mjs');
  if (flags.json) {
    emit({ models: ADVANCED_THERMO_MODELS, count: ADVANCED_THERMO_MODELS.length });
    return 0;
  }
  const lines = [`Advanced thermodynamics models (${ADVANCED_THERMO_MODELS.length}):`];
  for (const m of ADVANCED_THERMO_MODELS) {
    lines.push(`  ${String(m.id).padEnd(12)} ${String(m.name).padEnd(30)} [${m.status || 'stable'}]`);
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

async function cmdThermo(positionals, flags, emit) {
  const model = positionals[0];
  if (!model) throw new Error('thermo: missing <model> argument (run list-models to see ids)');
  let payload = {};
  if (flags.payload !== undefined) {
    try {
      payload = JSON.parse(flags.payload);
    } catch (err) {
      throw new Error(`thermo: --payload is not valid JSON: ${err.message}`);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('thermo: --payload must be a JSON object');
    }
  }
  const { runAdvancedThermo } = await import('./src/thermo/advanced_thermo.mjs');
  const result = runAdvancedThermo(model, payload);
  if (flags.json) {
    emit({ model, result });
    return 0;
  }
  process.stdout.write(`${JSON.stringify({ model, result }, null, 2)}\n`);
  return 0;
}

async function cmdMesh(flags, emit) {
  const systemName = String(flags.system || 'ethanol_water').trim().toLowerCase();
  const preset = MESH_PRESETS[systemName];
  if (!preset) {
    throw new Error(`mesh: unknown --system "${flags.system}". Available: ${Object.keys(MESH_PRESETS).join(', ')}`);
  }
  const options = {
    ...preset.options,
    feed: { ...preset.options.feed, z: { ...preset.options.feed.z } },
  };
  if (flags.model !== undefined) options.thermoModel = String(flags.model);
  const numFlag = (name, key) => {
    if (flags[name] === undefined) return;
    const n = Number(flags[name]);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`mesh: --${name} must be a positive number`);
    options[key] = n;
  };
  numFlag('stages', 'nStages');
  numFlag('feed-stage', 'feedStage');
  numFlag('max-iter', 'maxIter');
  numFlag('reflux', 'refluxRatio');
  const { solveRigorousMESH } = await import('./src/plugins/units/rigorous_mesh.mjs');
  const result = solveRigorousMESH(options);
  if (flags.json) {
    emit({ system: systemName, result });
    return 0;
  }
  const comps = Object.keys(result.distillate.composition);
  const lines = [
    `Rigorous MESH distillation — system: ${systemName} (${result.thermoModel})`,
    `Stages: ${result.nStages} | feed stage: ${result.feedStage} | reflux: ${result.refluxRatio} | converged: ${result.converged} (${result.iterations} iterations)`,
    `Distillate: ${result.distillate.flow_mol_s.toFixed(3)} mol/s at ${result.distillate.T_K.toFixed(2)} K`,
    `  ${comps.map((c) => `${c}=${result.distillate.composition[c].toFixed(4)}`).join(', ')}`,
    `Bottoms:    ${result.bottoms.flow_mol_s.toFixed(3)} mol/s at ${result.bottoms.T_K.toFixed(2)} K`,
    `  ${comps.map((c) => `${c}=${result.bottoms.composition[c].toFixed(4)}`).join(', ')}`,
    `Duties: condenser ${result.duties.condenser_kW.toFixed(2)} kW, reboiler ${result.duties.reboiler_kW.toFixed(2)} kW`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

async function cmdSolveFlow(positionals, flags, emit) {
  const { solveFlowsheet, buildMixedDomainPlant, buildHeavyRecyclePlant } = await import('./src/solver/flowsheet_solver.mjs');
  let flowsheet;
  let source;
  if (positionals[0]) {
    const { resolved, data } = readJsonFile(positionals[0], 'flowsheet');
    flowsheet = unwrapFlowsheet(data, 'solve-flow');
    source = resolved;
  } else {
    const plant = String(flags.plant || 'mixed').trim().toLowerCase();
    if (plant === 'mixed' || plant === 'mixed_plant') flowsheet = buildMixedDomainPlant();
    else if (plant === 'heavy' || plant === 'heavy_recycle') flowsheet = buildHeavyRecyclePlant();
    else throw new Error(`solve-flow: unknown --plant "${flags.plant}"; use mixed or heavy`);
    source = `plant:${plant}`;
  }
  const method = flags.method !== undefined ? String(flags.method) : 'auto';
  const result = solveFlowsheet(flowsheet, { method });
  if (flags.json) {
    emit({ source, method: result.activeMethod, result });
    return 0;
  }
  const lines = [
    `Flowsheet solved — source: ${source}`,
    `Converged: ${result.converged} | method: ${result.activeMethod} | iterations: ${result.totalIterations} | final residual: ${result.finalResidual}`,
    `Mass in: ${result.totalMassIn_kg_s} kg/s | out: ${result.totalMassOut_kg_s} kg/s | balance error: ${result.massBalanceError_kg_s} kg/s`,
    `Nodes solved: ${Object.keys(result.nodeResults || {}).length} | tear edges: ${(result.tearEdges || []).join(', ') || 'none'}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

async function cmdDynamics(positionals, flags, emit) {
  const file = positionals[0];
  if (!file) throw new Error('dynamics: missing <file.json> argument');
  const { resolved, data } = readJsonFile(file, 'dynamics input');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('dynamics: input JSON must be an object');
  let units = data.units;
  let connections = data.connections;
  const options = {};
  if (data.options && typeof data.options === 'object') Object.assign(options, data.options);
  if (data.flowsheet && typeof data.flowsheet === 'object') {
    units = data.flowsheet.units;
    connections = data.flowsheet.connections;
  }
  if (!Array.isArray(units) || units.length === 0) throw new Error('dynamics: input must contain a non-empty "units" array');
  if (connections !== undefined && !Array.isArray(connections)) throw new Error('dynamics: "connections" must be an array');
  if (flags.options !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(flags.options);
    } catch (err) {
      throw new Error(`dynamics: --options is not valid JSON: ${err.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('dynamics: --options must be a JSON object');
    Object.assign(options, parsed);
  }
  const { runFlowsheetTransient } = await import('./src/dynamics/dynamic_flowsheet.mjs');
  const result = runFlowsheetTransient(units, connections || [], options);
  if (flags.json) {
    emit({ source: resolved, result });
    return 0;
  }
  const unitIds = Object.keys(result.units || {});
  const lines = [
    `Transient simulation — source: ${resolved}`,
    `Steps: ${result.steps} | dt: ${result.dt} | tFinal: ${result.tFinal} | steady state: ${result.steadyStateReached} (max delta ${result.finalMaxDelta})`,
    `Units (${unitIds.length}): ${unitIds.join(', ')}`,
    `Times: [${result.times.join(', ')}]`,
  ];
  for (const id of unitIds) {
    const s = result.units[id];
    lines.push(`  ${id} (${s.type}): T_C=[${s.T_C.join(', ')}] conversion=[${s.conversion.join(', ')}]`);
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

async function cmdExportDwsim(positionals, flags, emit) {
  const file = positionals[0];
  if (!file) throw new Error('export-dwsim: missing <file.json> argument');
  const { data } = readJsonFile(file, 'flowsheet');
  const flowsheet = unwrapFlowsheet(data, 'export-dwsim');
  const format = String(flags.format || 'xml').trim().toLowerCase();
  if (!['xml', 'dwxmz', 'zip'].includes(format)) {
    throw new Error(`export-dwsim: unsupported --format "${flags.format}"; use xml or dwxmz`);
  }
  const { flowsheetToDwsim } = await import('./src/interop/dwsim_bridge.mjs');
  const exported = flowsheetToDwsim(flowsheet, { format });
  const meta = {
    format: exported.format,
    fileName: exported.fileName,
    contentType: exported.contentType,
    bytes: exported.bytes,
  };

  if (flags.out !== undefined) {
    const outPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (exported.format === 'xml') fs.writeFileSync(outPath, exported.xml, 'utf8');
    else fs.writeFileSync(outPath, exported.buffer);
    if (flags.json) {
      emit({ ...meta, out: outPath, written: true });
    } else {
      process.stdout.write(`Exported ${exported.format.toUpperCase()} (${exported.bytes} bytes) -> ${outPath}\n`);
    }
    return 0;
  }

  if (flags.json) {
    if (exported.format === 'xml') emit({ ...meta, encoding: 'utf8', xml: exported.xml });
    else emit({ ...meta, encoding: 'base64', base64: exported.buffer.toString('base64') });
    return 0;
  }
  if (exported.format === 'xml') {
    process.stdout.write(exported.xml.endsWith('\n') ? exported.xml : exported.xml + '\n');
    return 0;
  }
  const outPath = path.resolve(process.cwd(), exported.fileName);
  fs.writeFileSync(outPath, exported.buffer);
  process.stdout.write(`Exported DWXMZ (${exported.bytes} bytes) -> ${outPath}\n`);
  return 0;
}

async function cmdExportHysys(positionals, flags, emit) {
  const file = positionals[0];
  if (!file) throw new Error('export-hysys: missing <file.json> argument');
  const { data } = readJsonFile(file, 'flowsheet');
  const flowsheet = unwrapFlowsheet(data, 'export-hysys');
  const modulePath = path.join(REPO_ROOT, 'src', 'import', 'hysys_xml.mjs');
  if (!fs.existsSync(modulePath)) {
    const reason = 'HYSYS export skipped: src/import/hysys_xml.mjs is not present in this build';
    if (flags.json) {
      emit({ skipped: true, reason });
      return 1;
    }
    process.stderr.write(`${reason}\n`);
    return 1;
  }
  const mod = await import('./src/import/hysys_xml.mjs');
  const fnNames = ['flowsheetToHysys', 'exportToHysysXml', 'exportHysysXml', 'toHysysXml', 'exportHysys', 'exportHYSYSXml'];
  let fn = fnNames.map((n) => mod[n]).find((f) => typeof f === 'function');
  if (!fn) {
    const key = Object.keys(mod).find((k) => /export|to/i.test(k) && /hysys/i.test(k) && typeof mod[k] === 'function');
    if (key) fn = mod[key];
  }
  if (!fn) throw new Error('export-hysys: src/import/hysys_xml.mjs does not export a recognised HYSYS export function');
  const exported = await fn(flowsheet);
  const xml = typeof exported === 'string' ? exported : (exported && (exported.xml || exported.hysysXml || exported.content));
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('export-hysys: exporter did not return XML text');
  if (flags.out !== undefined) {
    const outPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, xml, 'utf8');
    if (flags.json) emit({ format: 'hysys-xml', bytes: Buffer.byteLength(xml, 'utf8'), out: outPath, written: true });
    else process.stdout.write(`Exported HYSYS XML (${Buffer.byteLength(xml, 'utf8')} bytes) -> ${outPath}\n`);
    return 0;
  }
  if (flags.json) emit({ format: 'hysys-xml', bytes: Buffer.byteLength(xml, 'utf8'), encoding: 'utf8', xml });
  else process.stdout.write(xml.endsWith('\n') ? xml : xml + '\n');
  return 0;
}

async function cmdPythonSdk(flags, emit) {
  const { getPythonSdkSource, PYTHON_SDK_FILENAME } = await import('./src/sdk/python_bridge.mjs');
  const source = getPythonSdkSource();
  const bytes = Buffer.byteLength(source, 'utf8');
  if (flags.out !== undefined) {
    const outPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, source, 'utf8');
    if (flags.json) emit({ filename: PYTHON_SDK_FILENAME, bytes, out: outPath, written: true });
    else process.stdout.write(`Wrote ${PYTHON_SDK_FILENAME} (${bytes} bytes) -> ${outPath}\n`);
    return 0;
  }
  if (flags.json) emit({ filename: PYTHON_SDK_FILENAME, bytes, source });
  else process.stdout.write(source);
  return 0;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(argv) {
  const { positionals, flags, errors } = parseArgv(argv);
  const jsonMode = Boolean(flags.json);
  const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

  if (flags.version) {
    let version = 'unknown';
    try {
      version = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version || version;
    } catch { /* ignore */ }
    if (jsonMode) emit({ version });
    else process.stdout.write(`chemflow-asura2 ${version}\n`);
    return 0;
  }

  if (flags.help) {
    if (jsonMode) emit({ help: HELP });
    else process.stdout.write(HELP);
    return 0;
  }

  if (errors.length > 0) {
    const message = errors.join('; ');
    if (jsonMode) emit({ error: { code: 'BAD_USAGE', message } });
    else {
      process.stderr.write(`Error: ${message}\n\n${HELP}`);
    }
    return 1;
  }

  const command = positionals[0];

  if (!command) {
    await runDemo();
    return 0;
  }

  if (command === 'demo') {
    if (positionals.length > 1) throw new Error(`demo: unexpected argument "${positionals[1]}"`);
    await runDemo();
    return 0;
  }

  const subPositionals = positionals.slice(1);
  switch (command) {
    case 'list-models':
      if (subPositionals.length > 0) throw new Error(`list-models: unexpected argument "${subPositionals[0]}"`);
      return await cmdListModels(flags, emit);
    case 'thermo':
      return await cmdThermo(subPositionals, flags, emit);
    case 'mesh':
      if (subPositionals.length > 0) throw new Error(`mesh: unexpected argument "${subPositionals[0]}"`);
      return await cmdMesh(flags, emit);
    case 'solve-flow':
      if (subPositionals.length > 1) throw new Error(`solve-flow: unexpected argument "${subPositionals[1]}"`);
      return await cmdSolveFlow(subPositionals, flags, emit);
    case 'dynamics':
      if (subPositionals.length > 1) throw new Error(`dynamics: unexpected argument "${subPositionals[1]}"`);
      return await cmdDynamics(subPositionals, flags, emit);
    case 'export-dwsim':
      if (subPositionals.length > 1) throw new Error(`export-dwsim: unexpected argument "${subPositionals[1]}"`);
      return await cmdExportDwsim(subPositionals, flags, emit);
    case 'export-hysys':
      if (subPositionals.length > 1) throw new Error(`export-hysys: unexpected argument "${subPositionals[1]}"`);
      return await cmdExportHysys(subPositionals, flags, emit);
    case 'python-sdk':
      if (subPositionals.length > 0) throw new Error(`python-sdk: unexpected argument "${subPositionals[0]}"`);
      return await cmdPythonSdk(flags, emit);
    default:
      if (jsonMode) emit({ error: { code: 'UNKNOWN_COMMAND', message: `Unknown command "${command}". Use --help.` } });
      else process.stderr.write(`Error: Unknown command "${command}". Use --help.\n\n${HELP}`);
      return 1;
  }
}

let exitCode = 0;
try {
  exitCode = await main(process.argv.slice(2));
} catch (err) {
  exitCode = 1;
  const message = err && err.message ? err.message : String(err);
  const argv = process.argv.slice(2);
  const jsonMode = argv.includes('--json') || argv.some((a) => a.startsWith('--json='));
  if (jsonMode) process.stdout.write(`${JSON.stringify({ error: { code: 'COMMAND_FAILED', message } })}\n`);
  else process.stderr.write(`Error: ${message}\n`);
}
process.exitCode = exitCode;
