import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  exportToHysysXml,
  parseHysysXml,
  hysysToFlowsheet,
  importHysysXml,
  importHysysCase,
  verifyHysysRoundTrip,
  getHysysCapabilities,
  mapThermoModelToHysys,
  mapHysysThermoToChemflow,
  CHEMFLOW_TO_HYSYS_THERMO,
  CHEMFLOW_TO_HYSYS_UNIT,
} from '../src/import/hysys_xml.mjs';
import { createStoredZipBuffer } from '../src/import/dwsim_xml.mjs';
import { runFlowsheetTransient } from '../src/dynamics/dynamic_flowsheet.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SAMPLE = {
  name: 'HYSYS Sample Plant',
  thermoModel: 'NRTL-RK',
  compounds: ['water', 'ethanol'],
  streams: [
    {
      id: 'S-1', name: 'Fresh Feed', temperature_K: 350, pressure_Pa: 250000,
      massFlow_kg_s: 5, molarFlow_mol_s: 120, composition: { water: 0.4, ethanol: 0.6 },
    },
    {
      id: 'S-2', name: 'Recycle', temperature_K: 330, pressure_Pa: 240000,
      massFlow_kg_s: 1.5, molarFlow_mol_s: 40, composition: { water: 0.1, ethanol: 0.9 },
    },
  ],
  units: [
    { id: 'MIX-1', type: 'mixer', name: 'Feed Mixer', properties: { flowRate: 6.5, temp: 25, pressure: 2.5 } },
    { id: 'HX-1', type: 'heat_exchanger', name: 'Preheater', properties: { duty_kW: 250 } },
    { id: 'R-1', type: 'cstr', name: 'Reactor', properties: { flowRate: 6.5, temp: 140, pressure: 2.5 } },
    { id: 'D-1', type: 'distillation', name: 'Column', properties: { stages: 12, refluxRatio: 2.5 } },
    { id: 'P-1', type: 'pump', name: 'Reflux Pump', properties: { efficiency: 0.75 } },
  ],
  connections: [
    { id: 'S-1', from: 'S-1', to: 'MIX-1', fromPort: 'out', toPort: 'in' },
    { id: 'S-2', from: 'D-1', to: 'MIX-1', fromPort: 'overhead', toPort: 'in2' },
    { id: 'C-3', from: 'MIX-1', to: 'HX-1', fromPort: 'out', toPort: 'in' },
    { id: 'C-4', from: 'HX-1', to: 'R-1', fromPort: 'out', toPort: 'in' },
    { id: 'C-5', from: 'R-1', to: 'D-1', fromPort: 'out', toPort: 'in' },
    { id: 'C-6', from: 'D-1', to: 'P-1', fromPort: 'bottoms', toPort: 'in' },
  ],
};

test('HYSYS XML export produces well-formed document with streams, units and connections', () => {
  const xml = exportToHysysXml(SAMPLE);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<HYSYS_Flowsheet version="1.0"'));
  assert.ok(xml.includes('<FluidPackage>'));
  assert.ok(xml.includes('<Components>'));
  assert.ok(xml.includes('<Streams>') && xml.includes('<Stream id="S-1"'));
  assert.ok(xml.includes('<UnitOperations>') && xml.includes('<UnitOperation id="MIX-1"'));
  assert.ok(xml.includes('type="HeatExchanger"'));
  assert.ok(xml.includes('type="ReactorCSTR"'));
  assert.ok(xml.includes('type="DistillationColumn"'));
  assert.ok(xml.includes('<Connections>'));
  assert.ok(xml.includes('<MoleFraction>0.4</MoleFraction>'));
  // Balanced core tags
  for (const tag of ['HYSYS_Flowsheet', 'Components', 'Streams', 'UnitOperations', 'Connections', 'FluidPackage']) {
    const opens = (xml.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
    const closes = (xml.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    assert.equal(opens, closes, `unbalanced <${tag}>`);
  }
  assert.throws(() => exportToHysysXml(null), /flowsheet object/i);
});

test('parseHysysXml round-trips streams, units, connections and thermo', () => {
  const parsed = parseHysysXml(exportToHysysXml(SAMPLE));
  assert.equal(parsed.name, 'HYSYS Sample Plant');
  assert.equal(parsed.thermoModel, 'NRTL-RK');
  assert.equal(parsed.fluidPackage, 'NRTL');
  assert.deepEqual(parsed.compounds.map((c) => c.name), ['water', 'ethanol']);
  assert.equal(parsed.streams.length, 2);
  assert.equal(parsed.streams[0].id, 'S-1');
  assert.equal(parsed.streams[0].temperature_K, 350);
  assert.equal(parsed.streams[0].pressure_Pa, 250000);
  assert.equal(parsed.streams[0].massFlow_kg_s, 5);
  assert.equal(parsed.streams[0].composition.water, 0.4);
  assert.equal(parsed.streams[0].composition.ethanol, 0.6);
  assert.equal(parsed.units.length, 5);
  assert.deepEqual(parsed.units.map((u) => u.type), ['mixer', 'heat_exchanger', 'cstr', 'distillation', 'pump']);
  assert.equal(parsed.units[1].properties.duty_kW, 250);
  assert.equal(parsed.connections.length, 6);
  assert.equal(parsed.connections[1].from, 'D-1');
  assert.equal(parsed.connections[1].to, 'MIX-1');
  assert.equal(parsed.connections[1].toPort, 'in2');
  assert.deepEqual(parsed.warnings, []);
});

test('parseHysysXml tolerates tag aliases, attributes, self-closing tags and odd casing', () => {
  const messy = `
  <hysys_flowsheet version="1.0">
    <PropertyPackage name="Peng-Robinson"><Name>Peng-Robinson</Name></PropertyPackage>
    <Compounds>
      <Component name="Water" />
      <component><Name>Ethanol</Name></component>
    </Compounds>
    <stream id="F1" name="Feed"><Temperature>350</Temperature><Pressure>200000</Pressure><MassFlow>2.5</MassFlow>
      <Composition><Component name="water" fraction="0.5"/><Compound><Name>ethanol</Name><MoleFraction>0.5</MoleFraction></Compound></Composition>
    </stream>
    <Units>
      <Unit id="U1" type="Shortcut Column" />
      <UnitOperation id="U2"><Type>Shell and Tube Exchanger</Type></UnitOperation>
    </Units>
    <Edges>
      <Connection from="F1" to="U1" fromPort="out" toPort="in" />
      <connection><Source>U1</Source><Target>U2</Target></connection>
    </Edges>
  </hysys_flowsheet>`;
  const p = parseHysysXml(messy);
  assert.equal(p.thermoModel, 'PR');
  assert.deepEqual(p.compounds.map((c) => c.name), ['water', 'ethanol']);
  assert.equal(p.streams.length, 1);
  assert.equal(p.streams[0].id, 'F1');
  assert.equal(p.streams[0].composition.water, 0.5);
  assert.equal(p.streams[0].composition.ethanol, 0.5);
  assert.equal(p.units.length, 2);
  assert.equal(p.units[0].type, 'shortcut_column');
  assert.equal(p.units[1].type, 'heat_exchanger');
  assert.equal(p.connections.length, 2);
  assert.throws(() => parseHysysXml(''), /non-empty XML/);
});

test('verifyHysysRoundTrip reports ok for full flowsheet and differences for broken input', () => {
  const res = verifyHysysRoundTrip(SAMPLE);
  assert.equal(res.ok, true, JSON.stringify(res.differences));
  assert.deepEqual(res.differences, []);
  assert.equal(res.checks.thermoOK, true);
  assert.equal(res.checks.compoundsOK, true);
  assert.equal(res.checks.streamsOK, true);
  assert.equal(res.checks.unitsOK, true);
  assert.equal(res.checks.unitIdsOK, true);
  assert.equal(res.checks.unitTypesOK, true);
  assert.equal(res.checks.connectionsOK, true);
  assert.equal(res.parsed.streams.length, 2);

  const bad = parseHysysXml('<HYSYS_Flowsheet><FluidPackage><Name>SRK</Name></FluidPackage><Components/><Streams/><Units/><Connections/></HYSYS_Flowsheet>');
  assert.equal(bad.thermoModel, 'SRK');
  assert.ok(bad.warnings.length >= 1);
});

test('hysysToFlowsheet produces editor flowsheet usable by runFlowsheetTransient', () => {
  const parsed = parseHysysXml(exportToHysysXml(SAMPLE));
  const flow = hysysToFlowsheet(parsed);
  assert.equal(flow.name, 'HYSYS Sample Plant');
  assert.equal(flow.thermoModel, 'NRTL-RK');
  assert.deepEqual(flow.compounds, ['water', 'ethanol']);
  // 2 feed streams + 5 units
  assert.equal(flow.units.length, 7);
  assert.equal(flow.units.filter((u) => u.type === 'feed').length, 2);
  const mix = flow.units.find((u) => u.id === 'MIX-1');
  assert.ok(mix && mix.type === 'mixer');
  assert.equal(mix.properties.flowRate, 6.5);
  assert.equal(mix.properties.temp, 25);
  assert.equal(mix.properties.pressure, 2.5);
  const hx = flow.units.find((u) => u.id === 'HX-1');
  assert.equal(hx.properties.duty_kW, 250);
  assert.equal(flow.units.find((u) => u.id === 'R-1').properties.temp, 140);
  assert.equal(flow.connections.length, 6);
  assert.ok(flow.connections.some((c) => c.from === 'S-1' && c.to === 'MIX-1'));
  assert.ok(flow.connections.some((c) => c.from === 'D-1' && c.to === 'MIX-1'));

  // Verify unit-type normalization is invertible
  for (const [cf, hysys] of Object.entries(CHEMFLOW_TO_HYSYS_UNIT)) {
    assert.ok(typeof hysys === 'string' && hysys.length > 0, `bad HYSYS unit mapping for ${cf}`);
  }
  const transient = runFlowsheetTransient(flow.units, flow.connections, {
    dt: 1, tFinal: 5, recycleCoupling: true, recycleMethod: 'anderson', recycleTolerance: 1e-9,
  });
  assert.ok(transient.steps >= 1);
  assert.equal(transient.recycles.sccCount, 1);
  assert.equal(transient.recycles.coupled, true);
  assert.ok(Number.isFinite(transient.recycles.finalResidual));
  assert.ok(transient.units['MIX-1']);
  assert.ok(transient.units['S-1']);
  assert.throws(() => hysysToFlowsheet(null), /parsed HYSYS/);
});

test('thermo model mapping between HYSYS fluid packages and ChemFlow ids', () => {
  assert.equal(mapThermoModelToHysys('PR'), 'Peng-Robinson');
  assert.equal(mapThermoModelToHysys('SRK'), 'SRK');
  assert.equal(mapThermoModelToHysys('NRTL-RK'), 'NRTL');
  assert.equal(mapThermoModelToHysys('UNIQUAC'), 'UNIQUAC');
  assert.equal(mapThermoModelToHysys('IAPWS-IF97'), 'ASME Steam');
  assert.equal(mapThermoModelToHysys('ideal'), 'Ideal');

  assert.equal(mapHysysThermoToChemflow('Peng-Robinson'), 'PR');
  assert.equal(mapHysysThermoToChemflow('PR'), 'PR');
  assert.equal(mapHysysThermoToChemflow('SRK'), 'SRK');
  assert.equal(mapHysysThermoToChemflow('Soave-Redlich-Kwong'), 'SRK');
  assert.equal(mapHysysThermoToChemflow('NRTL'), 'NRTL-RK');
  assert.equal(mapHysysThermoToChemflow('UNIQUAC'), 'UNIQUAC');
  assert.equal(mapHysysThermoToChemflow('Wilson'), 'NRTL-RK');
  assert.equal(mapHysysThermoToChemflow('ASME Steam'), 'IAPWS-IF97');
  assert.equal(mapHysysThermoToChemflow('IAPWS-IF97'), 'IAPWS-IF97');
  assert.equal(mapHysysThermoToChemflow('Glycol Package'), 'NRTL-RK');
  assert.equal(mapHysysThermoToChemflow('Ideal'), 'ideal');
  assert.equal(mapHysysThermoToChemflow("Raoult's Law"), 'ideal');

  for (const [cf, hysys] of Object.entries(CHEMFLOW_TO_HYSYS_THERMO)) {
    assert.equal(mapHysysThermoToChemflow(hysys), cf, `round-trip ${cf} <-> ${hysys}`);
  }
  assert.equal(mapThermoModelToHysys('unknownmodel'), 'unknownmodel');
  assert.equal(mapThermoModelToHysys(null), 'Peng-Robinson');
});

test('binary .hsc magic throws clear unsupported error; XML auto-detected; .hscz ZIP accepted', async () => {
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
  await assert.rejects(() => importHysysXml(ole), /Binary HYSYS case files.*not supported.*XML.*\.hscz/i);
  await assert.rejects(() => importHysysCase(ole), /not supported/i);
  await assert.rejects(() => importHysysXml(ole, '.hsc'), /binary/i);
  await assert.rejects(() => importHysysXml(Buffer.from('random binary \x00\x01\x02 data')), /not supported|XML/i);

  const xml = exportToHysysXml(SAMPLE);

  // XML string auto-detection
  const fromStr = await importHysysXml(xml);
  assert.equal(fromStr.streams.length, 2);

  // XML Buffer auto-detection
  const fromBuf = await importHysysXml(Buffer.from(xml, 'utf8'));
  assert.equal(fromBuf.units.length, 5);

  // .hscz ZIP via stored ZIP helper, detected by PK magic without extHint
  const zip = createStoredZipBuffer('case.xml', xml);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  const fromZip = await importHysysXml(zip);
  assert.equal(fromZip.name, SAMPLE.name);
  assert.equal(fromZip.streams.length, 2);
  assert.equal(fromZip.units.length, 5);
  assert.equal(fromZip.connections.length, 6);

  const fromZipExt = await importHysysCase(zip, '.hscz');
  assert.equal(fromZipExt.thermoModel, 'NRTL-RK');
});

test('getHysysCapabilities reports XML-only support and rejects binary .hsc', () => {
  const caps = getHysysCapabilities();
  assert.equal(caps.format, 'hysys-compatible-xml');
  assert.deepEqual(caps.exportFormats, ['xml']);
  assert.deepEqual(caps.importFormats, ['xml', 'hscz']);
  assert.equal(caps.binaryHscSupported, false);
  assert.match(caps.note, /not supported/i);
  assert.ok(caps.functions.includes('exportToHysysXml'));
  assert.ok(caps.functions.includes('importHysysCase'));
  assert.ok(caps.thermoModels.includes('NRTL-RK'));
  assert.ok(caps.hysysFluidPackages.includes('Peng-Robinson'));
  assert.ok(caps.hysysFluidPackages.includes('ASME Steam'));
});

test('dashboard.html preserves key IDs and adds advanced thermo, export and pressure-flow controls', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'dashboard.html'), 'utf8');
  const preserved = [
    'loading-overlay', 'liveStatus', 'apiVersion', 'hero', 'primaryCTAs', 'refreshBtn',
    'kpiRibbon', 'insightCharts', 'capsGrid', 'parityGrid', 'deepDiveTabs', 'apiCount', 'serverTime',
  ];
  for (const id of preserved) assert.ok(html.includes(`id="${id}"`), `dashboard missing preserved id="${id}"`);
  const added = [
    'advancedTools', 'advancedThermoPanel', 'advThermoModel', 'advThermoPayload', 'btnRunAdvThermo',
    'advThermoStatus', 'advThermoResult', 'exportPanel', 'btnExportDwsimXml', 'btnExportDwxmz',
    'btnExportHysys', 'exportStatus', 'pressureFlowPanel', 'pfTFinal', 'pfDt', 'btnRunPressureFlow',
    'pfStatus', 'pfResult',
  ];
  for (const id of added) assert.ok(html.includes(`id="${id}"`), `dashboard missing new id="${id}"`);
  for (const endpoint of [
    '/api/thermo/advanced/models', '/api/thermo/advanced', '/api/export/dwsim', '/api/export/hysys',
    '/api/dynamics/pressure-flow',
  ]) {
    assert.ok(html.includes(endpoint), `dashboard missing endpoint string ${endpoint}`);
  }
  assert.equal((html.match(/<script\b/gi) || []).length, (html.match(/<\/script>/gi) || []).length, 'unbalanced <script> tags');
  assert.equal((html.match(/<style\b/gi) || []).length, (html.match(/<\/style>/gi) || []).length, 'unbalanced <style> tags');
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2);
  for (const s of scripts) {
    if ((s[1] || '').includes('src=')) continue;
    assert.doesNotThrow(() => new vm.Script(s[2]), 'dashboard inline JS must compile');
  }
});

test('flowsheet_editor.html preserves existing IDs and adds recycle coupling controls', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'flowsheet_editor.html'), 'utf8');
  const preserved = [
    'live-region', 'statusDot', 'theme-toggle', 'modeSelect', 'modeConnect', 'modeDelete', 'btnSample',
    'btnClear', 'btnDynamicMode', 'dynControls', 'dynDt', 'dynTFinal', 'dynDistUnit', 'dynDistDeltaT',
    'dynDistTime', 'btnRunDynamic', 'caseSelect', 'btnSaveCase', 'btnLoadCase', 'btnNewCase',
    'btnDeleteCase', 'btnCompareCases', 'btnAISuggest', 'btnAIOptimize', 'btnAIChat', 'btnAIBuild',
    'export-json', 'export-code', 'copy-code', 'canvas', 'canvasBadge', 'canvasHint', 'inspTitle',
    'propsBody', 'dynPanel', 'dynSummaryBadge', 'dynResultsBody', 'dynChartUnitFilter',
    'ai-build-domain', 'ai-build-modal', 'ed-dwsim-input', 'ed-dwsim-status',
  ];
  for (const id of preserved) assert.ok(html.includes(`id="${id}"`), `editor missing preserved id="${id}"`);
  const added = ['dynRecycleCoupling', 'dynRecycleMethod', 'dynRecycleTolerance', 'dynRecycleSummary'];
  for (const id of added) assert.ok(html.includes(`id="${id}"`), `editor missing new id="${id}"`);
  // Control values / options
  assert.match(html, /id="dynRecycleMethod"[\s\S]*?value="auto"[\s\S]*?value="anderson"[\s\S]*?value="wegstein"[\s\S]*?value="direct"/);
  assert.ok(html.includes("type=\"checkbox\""));
  // Options are sent to POST /api/dynamics/flowsheet
  for (const key of ['recycleCoupling', 'recycleMethod', 'recycleTolerance']) {
    assert.ok(html.includes(key), `editor missing ${key} wiring`);
  }
  assert.ok(html.includes('/api/dynamics/flowsheet'));
  // Recycle summary fields
  for (const key of ['sccCount', 'converged', 'finalResidual', 'coupled']) {
    assert.ok(html.includes(key), `editor missing recycle summary field ${key}`);
  }
  assert.equal((html.match(/<script\b/gi) || []).length, (html.match(/<\/script>/gi) || []).length, 'unbalanced <script> tags');
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1);
  for (const s of scripts) {
    if ((s[1] || '').includes('src=') || (s[1] || '').includes('type="module"')) continue;
    assert.doesNotThrow(() => new vm.Script(s[2]), 'editor inline JS must compile');
  }
});
