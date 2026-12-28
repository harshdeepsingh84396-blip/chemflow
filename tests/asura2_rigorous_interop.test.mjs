// Executable ASURA 2.0 Rigorous Simulation, Assay, Recycle Solver,
// DWSIM XML/DWXMZ Interop, SDK, and UI Sanity Test Suite (node --test)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

import {
  solveTridiagonal,
  computeKValues,
  rigorousBubblePoint,
  rigorousPTFlash,
  rigorousPHFlash,
  solveRigorousMESH,
} from '../src/plugins/units/rigorous_mesh.mjs';
import { DistillationColumn } from '../src/plugins/units/distillation.mjs';
import { RateBasedDistillationColumn } from '../src/plugins/units/rate_based_distillation.mjs';
import {
  apiToSG,
  sgToAPI,
  astmD86ToTBP,
  tbpToASTMD86,
  tbpToEFV,
  watsonK,
  riaziDaubertProps,
  generatePseudoComponents,
} from '../src/thermo/petroleum_assay.mjs';
import {
  findSCCs,
  selectTearStreams,
  solveFlowsheet,
  buildMixedDomainPlant,
} from '../src/solver/flowsheet_solver.mjs';
import {
  createStoredZipBuffer,
  extractFirstXmlFromZip,
  parseDWSIMXml,
  importDWSIM,
  exportToDWSIMXml,
} from '../src/import/dwsim_xml.mjs';
import ChemFlow from '../src/index.mjs';
import * as asura2 from '../src/asura2_index.mjs';
import { ChemFlowSDK, SDK_VERSION, SDK_LICENSE } from '../src/sdk/index.mjs';

test('MESH: Thomas tridiagonal solver solves exact linear system', () => {
  const x = solveTridiagonal([0, -1, -1, -1], [2, 2, 2, 2], [-1, -1, -1, 0], [1, 0, 0, 1]);
  assert.equal(x.length, 4);
  for (const val of x) {
    assert.ok(Math.abs(val - 1) < 1e-12, `expected 1, got ${val}`);
  }
});

test('MESH: Benzene/Toluene rigorous column converges with PR and SRK', () => {
  for (const thermoModel of ['PR', 'SRK']) {
    const res = solveRigorousMESH({
      components: ['benzene', 'toluene'],
      feed: { m_dot_mol_s: 100, z: { benzene: 0.5, toluene: 0.5 }, T_K: 365, q: 1.0 },
      nStages: 15,
      feedStage: 7,
      refluxRatio: 2.5,
      distillateRate: 50,
      pressure_Pa: 101325,
      thermoModel,
    });
    assert.equal(res.converged, true, `${thermoModel} failed to converge`);
    assert.ok(res.distillate.composition.benzene > 0.95);
    assert.ok(res.bottoms.composition.benzene < 0.05);
    assert.ok(res.duties.condenser_kW < 0 && res.duties.reboiler_kW > 0);
    assert.ok(res.residuals.relativeEnergyError < 0.01);
    assert.ok(res.distillate.T_K < res.bottoms.T_K);
  }
});

test('MESH: Ethanol/Water NRTL-RK captures azeotrope whereas ideal misses it', () => {
  const bpNrtl = rigorousBubblePoint({
    components: ['ethanol', 'water'],
    x: { ethanol: 0.894, water: 0.106 },
    P_Pa: 101325,
    model: 'NRTL-RK',
  });
  const bpIdeal = rigorousBubblePoint({
    components: ['ethanol', 'water'],
    x: { ethanol: 0.894, water: 0.106 },
    P_Pa: 101325,
    model: 'ideal',
  });
  assert.ok(Math.abs(bpNrtl.y.ethanol - 0.894) < 0.02, `NRTL-RK y_eth=${bpNrtl.y.ethanol}`);
  assert.ok(bpIdeal.y.ethanol > 0.93, `Ideal y_eth=${bpIdeal.y.ethanol}`);
  assert.ok(bpNrtl.T_K < bpIdeal.T_K);
});

test('MESH: eNRTL captures aqueous NaCl boiling-point elevation', () => {
  const pure = rigorousBubblePoint({ components: ['water'], x: { water: 1 }, P_Pa: 101325, model: 'eNRTL' });
  const brine1m = rigorousBubblePoint({
    components: ['water'],
    x: { water: 1 },
    P_Pa: 101325,
    model: 'eNRTL',
    ions: { 'Na+': { molality: 1.0, charge: 1 }, 'Cl-': { molality: 1.0, charge: -1 } },
  });
  const brine4m = rigorousBubblePoint({
    components: ['water'],
    x: { water: 1 },
    P_Pa: 101325,
    model: 'eNRTL',
    ions: { 'Na+': { molality: 4.0, charge: 1 }, 'Cl-': { molality: 4.0, charge: -1 } },
  });
  assert.ok(brine1m.T_K - pure.T_K > 0.7 && brine1m.T_K - pure.T_K < 1.5);
  assert.ok(brine4m.T_K - pure.T_K > 3.5 && brine4m.T_K - pure.T_K < 6.5);
});

test('MESH: PT flash, PH flash, DistillationColumn, and RateBasedDistillationColumn', async () => {
  const pt = rigorousPTFlash({
    components: ['benzene', 'toluene'],
    z: { benzene: 0.5, toluene: 0.5 },
    T_K: 368,
    P_Pa: 101325,
    model: 'PR',
  });
  assert.equal(pt.converged, true);
  assert.ok(pt.V > 0.1 && pt.V < 0.9);
  assert.ok(pt.y.benzene > pt.x.benzene);

  const ph = rigorousPHFlash({
    components: ['benzene', 'toluene'],
    z: { benzene: 0.5, toluene: 0.5 },
    H_target_kJ_mol: 25,
    P_Pa: 101325,
    model: 'PR',
  });
  assert.equal(ph.converged, true);
  assert.ok(Math.abs(ph.H_error_kJ_mol) < 1e-4);

  const col = new DistillationColumn({ stages: 14, refluxRatio: 2.0, feed_z: { benzene: 0.5, toluene: 0.5 } });
  const colRes = await col.simulate();
  assert.equal(colRes.convergence, 'converged');

  const rb = new RateBasedDistillationColumn({
    stages: 12,
    reflux_ratio: 2.0,
    feed: { z: { benzene: 0.5, toluene: 0.5 }, q: 1.0, m_dot: 100 },
    components: ['benzene', 'toluene'],
    key_component: 'benzene',
    thermoModel: 'PR',
  });
  const rbRes = rb.simulate(80, 1e-4);
  assert.equal(rbRes.converged, true);
});

test('Petroleum Assay: API/SG, D86<->TBP round-trip, Watson K, pseudo-components sum to 1.0', () => {
  assert.ok(Math.abs(apiToSG(sgToAPI(0.85)) - 0.85) < 1e-12);
  assert.ok(Math.abs(sgToAPI(0.85) - 34.9706) < 0.01);

  const d86 = [
    { volPct: 0, temp_K: 333.15 },
    { volPct: 10, temp_K: 393.15 },
    { volPct: 30, temp_K: 473.15 },
    { volPct: 50, temp_K: 538.15 },
    { volPct: 70, temp_K: 603.15 },
    { volPct: 90, temp_K: 673.15 },
    { volPct: 100, temp_K: 723.15 },
  ];
  const tbp = astmD86ToTBP(d86);
  const back = tbpToASTMD86(tbp);
  for (let i = 0; i < d86.length; i++) {
    assert.ok(Math.abs(back[i].d86_K - d86[i].temp_K) < 1e-6);
  }
  const efv = tbpToEFV(tbp);
  assert.equal(efv.length, tbp.length);

  const kw = watsonK(541.8, 0.855);
  assert.ok(kw > 11 && kw < 13);

  const props = riaziDaubertProps(541.8, 0.855);
  assert.ok(props.mw > 150 && props.mw < 260);
  assert.ok(props.Tc_K > 650 && props.Pc_bar > 10 && props.omega > 0.2);

  const cuts = generatePseudoComponents({
    name: 'Light Crude',
    sgBulk: 0.855,
    d86_C: d86.map((p) => ({ volPct: p.volPct, temp_C: p.temp_K - 273.15 })),
  }, 8);
  assert.equal(cuts.pseudoComponents.length, 8);
  const sum = (k) => cuts.pseudoComponents.reduce((a, c) => a + c[k], 0);
  assert.ok(Math.abs(sum('volFrac') - 1.0) < 1e-9);
  assert.ok(Math.abs(sum('wtFrac') - 1.0) < 1e-9);
  assert.ok(Math.abs(sum('molFrac') - 1.0) < 1e-9);
});

test('Flowsheet Solver: Tarjan SCC, tear detection, and mixed-domain recycle convergence', () => {
  const plant = buildMixedDomainPlant();
  const sccRes = findSCCs(plant.nodes, plant.edges);
  assert.ok(sccRes.cyclicSccs.some((s) => s.length >= 2), 'recycle SCC expected');
  const tears = selectTearStreams(plant.nodes, plant.edges);
  assert.ok(tears.tearEdges.length >= 1, 'at least one tear edge required');

  for (const method of ['wegstein', 'broyden', 'direct', 'auto']) {
    const res = solveFlowsheet(buildMixedDomainPlant(), { method, tolerance: 1e-8, maxIterations: 200 });
    assert.equal(res.converged, true, `${method} failed to converge`);
    assert.ok(res.relativeMassError < 1e-6, `${method} mass err=${res.relativeMassError}`);
    assert.ok(res.energyBalance.relativeEnergyError < 1e-6, `${method} energy err=${res.energyBalance.relativeEnergyError}`);
  }
});

test('DWSIM Interop: XML export/parse round-trip and .dwxmz binary ZIP extraction', async () => {
  const sampleFlowsheet = {
    name: 'BT & Water Test',
    thermoModel: 'PR',
    compounds: ['Benzene', 'Toluene', 'Water'],
    streams: [
      { id: 'S-1', name: 'Feed', temperature_K: 360, pressure_Pa: 101325, massFlow_kg_s: 10, composition: { benzene: 0.5, toluene: 0.5 } },
    ],
    units: [
      { id: 'C-1', name: 'Main Column', type: 'distillation', stages: 15, refluxRatio: 2.5, pressure_Pa: 101325 },
      { id: 'H-1', name: 'Preheater', type: 'heater', duty_kW: 250 },
    ],
    connections: [{ from: 'S-1', to: 'H-1', fromPort: 'out', toPort: 'in' }],
  };
  const xml = exportToDWSIMXml(sampleFlowsheet);
  const parsed = parseDWSIMXml(xml);
  assert.equal(parsed.primaryThermoModel, 'PR');
  assert.equal(parsed.compounds.length, 3);
  assert.ok(parsed.units.length >= 2);
  assert.ok(parsed.chemflowFlowsheet.nodes.length >= 2);

  const zipBuf = createStoredZipBuffer('simulation.xml', xml);
  const xmlOut = extractFirstXmlFromZip(zipBuf);
  assert.ok(xmlOut.includes('DWSIM_Simulation_Data'));
  const imported = await importDWSIM(zipBuf);
  assert.equal(imported.primaryThermoModel, 'PR');
  assert.throws(() => extractFirstXmlFromZip(Buffer.from('not-a-zip')));
});

test('Unified barrel, ASURA 2.0 index, and headless ChemFlowSDK integration', async () => {
  assert.equal(SDK_VERSION, '2.0.0');
  assert.equal(SDK_LICENSE, 'MIT');
  assert.equal(ChemFlow.ASURA2_DOMAINS.length, 10);
  assert.ok(asura2.domains && asura2.rigorousMESH && asura2.flowsheetSolver && asura2.dwsimXml);

  const sdk = new ChemFlowSDK();
  await sdk.init(null);
  assert.equal(sdk.initialized, true);
  assert.equal(sdk.listDomains().length, 10);
  assert.ok(Math.abs(sdk.convertUnit('temperature', 100, 'C', 'F') - 212) < 1e-9);
  const sim = await sdk.simulate('mixed_plant', {});
  assert.equal(sim.converged, true);
  const bench = sdk.runBenchmarks();
  assert.equal(bench.failed, 0);
});

test('UI HTML sanity: viewer3d.html and flowsheet_editor.html parse cleanly', () => {
  const root = process.cwd();
  for (const file of ['public/viewer3d.html', 'public/flowsheet_editor.html']) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const styleBlocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)];
    for (const m of styleBlocks) {
      assert.ok(!m[1].includes('<script'), `${file} has <script> inside <style>`);
    }
    const openScripts = (html.match(/<script\b/gi) || []).length;
    const closeScripts = (html.match(/<\/script>/gi) || []).length;
    assert.equal(openScripts, closeScripts, `${file} unbalanced <script> tags`);

    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const s of scripts) {
      const attrs = s[1] || '';
      const code = s[2] || '';
      if (attrs.includes('importmap')) {
        assert.doesNotThrow(() => JSON.parse(code), `${file} invalid importmap JSON`);
      } else if (!attrs.includes('src=') && !attrs.includes('type="module"')) {
        assert.doesNotThrow(() => new vm.Script(code), `${file} invalid inline JS`);
      }
    }
  }
});
