// ============================================================
// ChemFlow Studio — Tests for column hydraulics, relief/blowdown,
// HYSYS import & CAPE-OPEN status routes, and dashboard exposure.
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  sizeSieveTrayColumn,
  eckertPackedHydraulics,
  sizePackedColumn,
  sizeColumnHydraulics,
  getPacking,
  fairFloodingCsb,
  PACKING_DB,
} from '../src/sizing/column_hydraulics.mjs';
import { sizeEquipment } from '../src/sizing/equipment_sizing.mjs';
import {
  sizePressureRelief,
  sizeFireCaseRelief,
  orificeMassFlux,
  simulateVesselBlowdown,
  waterSteamBlowdownState,
} from '../src/dynamics/relief_blowdown.mjs';
import { getRoutes as reliefGetRoutes, postRoutes as reliefPostRoutes } from '../src/plugins/server/routes_relief_blowdown.mjs';
import { exportToHysysXml, getHysysCapabilities } from '../src/import/hysys_xml.mjs';
import { ChemFlow, asura2 } from '../src/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Column hydraulics
// ---------------------------------------------------------------------------

test('sieve-tray hydraulics: Fair flooding, diameter, pressure drop and checks are physical', () => {
  const r = sizeSieveTrayColumn({
    vaporFlow_kg_s: 5, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780,
    nStages: 15, traySpacing_m: 0.6, floodingFactor: 0.8,
  });
  assert.equal(r.equipment, 'sieve_tray_column');
  assert.ok(r.diameter_m > 0.5 && r.diameter_m < 3, `diameter ${r.diameter_m}`);
  assert.ok(Math.abs(r.floodingFraction - 0.8) < 0.02, `floodingFraction ${r.floodingFraction}`);
  assert.ok(r.floodingVelocity_m_s > r.operatingVelocity_m_s);
  assert.ok(r.trayPressureDrop_Pa > 0 && r.totalPressureDrop_kPa > 0);
  assert.ok(r.downcomerBackup_mm > 0 && r.downcomerBackupLimit_mm === 300);
  assert.equal(typeof r.downcomerOK, 'boolean');
  assert.equal(typeof r.weepingOK, 'boolean');
  assert.ok(r.entrainmentFraction > 0 && r.entrainmentFraction < 0.5);
  assert.ok(r.installedCost_USD > r.bareCost_USD);
  assert.ok(r.height_m > 10);

  // Higher vapor flow requires a larger diameter
  const bigger = sizeSieveTrayColumn({ vaporFlow_kg_s: 10, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780 });
  assert.ok(bigger.diameter_m > r.diameter_m, 'diameter should increase with vapor flow');

  // Fixed diameter rating increases flooding fraction
  const rated = sizeSieveTrayColumn({ vaporFlow_kg_s: 5, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780, diameter_m: 1.5 });
  assert.equal(rated.diameter_m, 1.5);
  assert.ok(rated.floodingFraction < r.floodingFraction, 'larger fixed diameter lowers flooding fraction');
});

test('Fair flooding Csb decreases with flow parameter and increases with tray spacing', () => {
  const low = fairFloodingCsb({ Flv: 0.05, traySpacing_m: 0.6 });
  const high = fairFloodingCsb({ Flv: 0.5, traySpacing_m: 0.6 });
  assert.ok(low > high, 'higher liquid load lowers capacity parameter');
  const wide = fairFloodingCsb({ Flv: 0.05, traySpacing_m: 0.9 });
  assert.ok(wide > low, 'wider tray spacing raises capacity parameter');
});

test('packed-column hydraulics: Eckert flooding, pressure drop, HETP and packing database', () => {
  assert.ok(Object.keys(PACKING_DB).length >= 8);
  const pack = getPacking('pall_ring_38');
  assert.equal(pack.family, 'random');
  assert.throws(() => getPacking('unobtainium_packing'), /Unknown packing/);

  const r = eckertPackedHydraulics({
    vaporFlow_kg_s: 5, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780,
    packing: 'pall_ring_38', floodingFactor: 0.7, nStages: 15,
  });
  assert.equal(r.equipment, 'packed_column');
  assert.equal(r.packing, 'Pall Ring 38 mm');
  assert.ok(r.diameter_m > 0.5 && r.diameter_m < 5, `diameter ${r.diameter_m}`);
  assert.ok(Math.abs(r.floodingFraction - 0.7) < 0.02, `floodingFraction ${r.floodingFraction}`);
  assert.ok(r.floodingVelocity_m_s > r.operatingVelocity_m_s);
  assert.ok(r.pressureDrop_Pa_per_m > 0 && r.totalPressureDrop_kPa > 0);
  assert.ok(r.HETP_m > 0 && r.nTheoreticalStages > 0);
  assert.ok(r.liquidHoldup_m3 > 0 && r.liquidHoldupFraction > 0);
  assert.ok(r.installedCost_USD > r.bareCost_USD);

  // Structured packing has lower HETP than random packing
  const structured = eckertPackedHydraulics({
    vaporFlow_kg_s: 5, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780,
    packing: 'mellapak_250y', nStages: 15,
  });
  assert.ok(structured.HETP_m < r.HETP_m);
  assert.ok(structured.diameter_m > 0, 'structured packing diameter positive');

  // Higher vapor flow increases diameter and pressure drop
  const higher = eckertPackedHydraulics({
    vaporFlow_kg_s: 10, liquidFlow_kg_s: 4, vaporDensity_kg_m3: 2.2, liquidDensity_kg_m3: 780,
    packing: 'pall_ring_38', nStages: 15,
  });
  assert.ok(higher.diameter_m > r.diameter_m);
  assert.ok(higher.pressureDrop_Pa_per_m > r.pressureDrop_Pa_per_m);

  assert.equal(sizePackedColumn({ vaporFlow_kg_s: 5 }).equipment, 'packed_column');
  assert.equal(sizeColumnHydraulics({ internals: 'packed' }).equipment, 'packed_column');
  assert.equal(sizeColumnHydraulics({ internals: 'tray' }).equipment, 'sieve_tray_column');
});

test('sizeEquipment dispatches tray/packed columns without breaking legacy distillation dispatch', () => {
  assert.equal(sizeEquipment('distillation', { flowRate: 5 }).equipment, 'distillation_column');
  assert.equal(sizeEquipment('column', { flowRate: 5 }).equipment, 'distillation_column');
  assert.equal(sizeEquipment('packed_column', { vaporFlow_kg_s: 5 }).equipment, 'packed_column');
  assert.equal(sizeEquipment('sieve_tray', { vaporFlow_kg_s: 5 }).equipment, 'sieve_tray_column');
  assert.equal(sizeEquipment('column', { vaporFlow_kg_s: 5, internals: 'packed' }).equipment, 'packed_column');
  assert.equal(sizeEquipment('column', { vaporFlow_kg_s: 5, internals: 'tray' }).equipment, 'sieve_tray_column');
});

// ---------------------------------------------------------------------------
// Relief sizing and blowdown
// ---------------------------------------------------------------------------

test('API 520 vapor relief sizing selects a standard orifice and matches hand calculation', () => {
  const r = sizePressureRelief({
    service: 'vapor', massFlow_kg_s: 2, T_K: 350, P1_Pa: 2e6, P2_Pa: 101325,
    MW_kg_kmol: 28.97, k: 1.4, Z: 0.95,
  });
  assert.equal(r.service, 'vapor');
  assert.ok(r.requiredArea_in2 > 0.1 && r.requiredArea_in2 < 2);
  assert.ok(r.selectedOrifice && ['D', 'E', 'F', 'G', 'H', 'J', 'K'].includes(r.selectedOrifice.designation));
  assert.ok(r.selectedOrifice.A_in2 >= r.requiredArea_in2);
  assert.ok(r.selectedOrifice.utilization > 0 && r.selectedOrifice.utilization <= 1);
  // Hand check: A = W/(C*Kd*P1*Kb*Kc)*sqrt(T*Z/M)
  const W_lb_hr = 2 / 0.45359237 * 3600;
  const T_R = 350 * 1.8;
  const P1_psia = 2e6 / 6894.757293168;
  const C = 520 * Math.sqrt(1.4 * Math.pow(2 / 2.4, 2.4 / 0.4));
  const A_hand = (W_lb_hr / (C * 0.975 * P1_psia)) * Math.sqrt((T_R * 0.95) / 28.97);
  assert.ok(Math.abs(r.requiredArea_in2 - A_hand) < 0.002, `expected ~${A_hand}, got ${r.requiredArea_in2}`);
  assert.ok(r.gasCoefficientC > 350 && r.gasCoefficientC < 360);
});

test('API 520 liquid and two-phase relief sizing produce positive areas and governing leg', () => {
  const liq = sizePressureRelief({
    service: 'liquid', volFlow_m3_s: 0.02, density_kg_m3: 850, P1_Pa: 1.5e6, P2_Pa: 101325,
  });
  assert.equal(liq.service, 'liquid');
  assert.ok(liq.requiredArea_in2 > 0);
  assert.ok(liq.selectedOrifice);

  const tp = sizePressureRelief({
    service: 'two_phase', massFlow_kg_s: 2, T_K: 350, P1_Pa: 2e6, P2_Pa: 101325,
    MW_kg_kmol: 28.97, k: 1.4, Z: 0.95, density_kg_m3: 850, vaporMassFraction: 0.5,
  });
  assert.equal(tp.service, 'two_phase');
  assert.ok(tp.vaporLeg && tp.liquidLeg);
  assert.ok(tp.requiredArea_in2 >= Math.max(tp.vaporLeg.A_in2, tp.liquidLeg.A_in2) - 1e-6);
  assert.ok(['vapor', 'liquid'].includes(tp.governing));

  assert.throws(() => sizePressureRelief({ service: 'vapor', massFlow_kg_s: 0, T_K: 350, P1_Pa: 2e6 }), /positive/);
  assert.throws(() => sizePressureRelief({ service: 'vapor', massFlow_kg_s: 2, T_K: 350, P1_Pa: 0 }), /pressure/i);
});

test('API 521 fire-case relief load scales with wetted area and latent heat', () => {
  const r = sizeFireCaseRelief({ diameter_m: 2, liquidHeight_m: 1, latentHeat_J_kg: 350000 });
  assert.ok(r.wettedArea_m2 > 0 && r.heatInput_kW > 0);
  assert.ok(r.reliefRate_kg_s > 0);
  assert.ok(Math.abs(r.reliefRate_kg_s * 350000 - r.heatInput_kW * 1000) < 1);
  const bigger = sizeFireCaseRelief({ diameter_m: 3, liquidHeight_m: 2, latentHeat_J_kg: 350000 });
  assert.ok(bigger.reliefRate_kg_s > r.reliefRate_kg_s);
  const highLatent = sizeFireCaseRelief({ diameter_m: 2, liquidHeight_m: 1, latentHeat_J_kg: 700000 });
  assert.ok(highLatent.reliefRate_kg_s < r.reliefRate_kg_s);
});

test('orifice mass flux transitions from choked to unchoked and scales with pressure', () => {
  const choked = orificeMassFlux({ P_Pa: 2e6, T_K: 350, MW_kg_kmol: 28.97, k: 1.4, Z: 1, P_back_Pa: 101325, Cd: 0.8 });
  assert.equal(choked.choked, true);
  assert.ok(choked.flux_kg_m2_s > 0);
  const unchoked = orificeMassFlux({ P_Pa: 2e6, T_K: 350, MW_kg_kmol: 28.97, k: 1.4, Z: 1, P_back_Pa: 1.8e6, Cd: 0.8 });
  assert.equal(unchoked.choked, false);
  assert.ok(unchoked.flux_kg_m2_s < choked.flux_kg_m2_s);
  const higher = orificeMassFlux({ P_Pa: 4e6, T_K: 350, MW_kg_kmol: 28.97, k: 1.4, Z: 1, P_back_Pa: 101325, Cd: 0.8 });
  assert.ok(higher.flux_kg_m2_s > choked.flux_kg_m2_s);
});

test('vessel blowdown ODE: pressure/temperature/mass decline, target stop, and energy closure', () => {
  const b = simulateVesselBlowdown({
    V_m3: 10, P0_Pa: 2e6, T0_K: 350, MW_kg_kmol: 28.97, k: 1.4, Z: 1,
    orificeArea_m2: 5e-4, Cd: 0.8, P_back_Pa: 101325, P_final_Pa: 101325, tFinal_s: 600, dt_s: 0.5,
  });
  assert.equal(b.reachedTargetPressure, true);
  assert.ok(b.blowdownTime_s > 0 && b.blowdownTime_s < 600);
  assert.ok(b.final.pressure_Pa <= 101325 + 1);
  assert.ok(b.final.temperature_K < 350, 'adiabatic blowdown cools the vessel');
  assert.ok(b.final.mass_kg < b.initial.mass_kg);
  assert.ok(b.massRemovedFraction > 0.5);
  assert.ok(b.energyClosureRelative < 1e-3, `energy closure ${b.energyClosureRelative}`);
  assert.ok(b.series.length >= 2);
  assert.ok(b.series[0].P_Pa > b.series[b.series.length - 1].P_Pa);
  assert.ok(b.series[0].mass_kg > b.series[b.series.length - 1].mass_kg);

  // Larger orifice blows down faster
  const fast = simulateVesselBlowdown({ V_m3: 10, P0_Pa: 2e6, T0_K: 350, orificeArea_m2: 1e-3, tFinal_s: 600, P_final_Pa: 101325 });
  assert.ok(fast.blowdownTime_s < b.blowdownTime_s);

  // Fire heat input slows pressure decay / raises final temperature
  const fired = simulateVesselBlowdown({
    V_m3: 10, P0_Pa: 2e6, T0_K: 350, orificeArea_m2: 5e-4, tFinal_s: 600, P_final_Pa: 101325, Q_fire_W: 5e5,
  });
  assert.ok(fired.final.temperature_K > b.final.temperature_K, 'fire heat raises blowdown temperature');
  assert.ok(fired.fireEnergy_MJ > 0);
});

test('water/steam blowdown state uses IAPWS-IF97 saturation properties', () => {
  const s = waterSteamBlowdownState({ P_Pa: 1e6 });
  assert.ok(Math.abs(s.saturationTemperature_K - 453.03) < 0.5);
  assert.ok(s.liquid.density_kg_m3 > 500 && s.vapor.density_kg_m3 < 20);
  assert.ok(s.latentHeat_kJ_kg > 1500 && s.latentHeat_kJ_kg < 2500);
  assert.ok(s.vapor.enthalpy_kJ_kg > s.liquid.enthalpy_kJ_kg);
});

test('relief/blowdown plugin routes expose GET and POST handlers with validation', async () => {
  assert.ok(reliefGetRoutes['/api/safety/relief-sizing']);
  assert.ok(reliefGetRoutes['/api/safety/fire-relief']);
  assert.ok(reliefGetRoutes['/api/dynamics/blowdown']);
  assert.ok(reliefPostRoutes['/api/safety/relief-sizing']);
  assert.ok(reliefPostRoutes['/api/dynamics/blowdown']);

  const url = new URL('http://localhost/api/safety/relief-sizing?service=vapor&massFlow_kg_s=2&T_K=350&P1_Pa=2000000&P2_Pa=101325&MW_kg_kmol=28.97&k=1.4&Z=0.95');
  const sized = reliefGetRoutes['/api/safety/relief-sizing'](url);
  assert.ok(sized.requiredArea_in2 > 0);
  const posted = await reliefPostRoutes['/api/dynamics/blowdown']({ V_m3: 10, P0_Pa: 2e6, T0_K: 350, orificeArea_m2: 5e-4, tFinal_s: 600, P_final_Pa: 101325 });
  assert.ok(posted.reachedTargetPressure);
  assert.throws(() => reliefGetRoutes['/api/safety/relief-sizing'](new URL('http://localhost/api/safety/relief-sizing?massFlow_kg_s=abc')), /Invalid query parameter/);
});

// ---------------------------------------------------------------------------
// HYSYS import & CAPE-OPEN status + barrels + dashboard
// ---------------------------------------------------------------------------

test('barrels expose new hydraulics, relief, HYSYS XML and CAPE-OPEN COM namespaces', () => {
  assert.equal(typeof asura2.columnHydraulics.sizeSieveTrayColumn, 'function');
  assert.equal(typeof asura2.reliefBlowdown.simulateVesselBlowdown, 'function');
  assert.equal(typeof asura2.hysysXml.importHysysXml, 'function');
  assert.equal(typeof asura2.capeOpenCom.getComCapabilities, 'function');
  assert.equal(typeof ChemFlow.columnHydraulics.eckertPackedHydraulics, 'function');
  assert.equal(typeof ChemFlow.reliefBlowdown.sizePressureRelief, 'function');
  assert.equal(typeof ChemFlow.hysysXml.exportToHysysXml, 'function');
  assert.equal(typeof ChemFlow.capeOpenCom.isWindowsComAvailable, 'function');
});

test('HYSYS capabilities and dashboard expose new tools and endpoints', () => {
  const caps = getHysysCapabilities();
  assert.equal(caps.binaryHscSupported, false);
  assert.ok(caps.importFormats.includes('hscz'));

  const html = fs.readFileSync(path.join(ROOT, 'public', 'dashboard.html'), 'utf8');
  for (const id of [
    'columnHydraulicsPanel', 'chInternals', 'chPacking', 'chVaporFlow', 'chLiquidFlow', 'chStages',
    'btnRunColumnHydraulics', 'chStatus', 'chResult',
    'reliefBlowdownPanel', 'rbP0', 'rbT0', 'rbArea', 'rbTFinal', 'btnRunBlowdown', 'btnRunReliefSizing',
    'rbStatus', 'rbResult',
    'hysysImportPanel', 'hysysFileInput', 'btnImportHysys', 'btnCheckCapeOpenCom', 'hysysStatus',
    'hysysResult', 'capeOpenStatus',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `dashboard missing id="${id}"`);
  }
  for (const endpoint of ['/api/size/', '/api/dynamics/blowdown', '/api/safety/relief-sizing', '/api/import/hysys/flowsheet', '/api/cape-open/com/status']) {
    assert.ok(html.includes(endpoint), `dashboard missing endpoint ${endpoint}`);
  }
  assert.equal((html.match(/<script\b/gi) || []).length, (html.match(/<\/script>/gi) || []).length);
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const s of scripts) {
    if ((s[1] || '').includes('src=')) continue;
    assert.doesNotThrow(() => new vm.Script(s[2]), 'dashboard inline JS must compile');
  }
});

test('HYSYS export XML is accepted by importHysysXml round-trip', async () => {
  const { importHysysXml } = await import('../src/import/hysys_xml.mjs');
  const flow = {
    name: 'Route Test', thermoModel: 'PR', compounds: ['methane', 'ethane'],
    streams: [{ id: 'S-1', name: 'Feed', temperature_K: 300, pressure_Pa: 2e6, massFlow_kg_s: 1, composition: { methane: 0.9, ethane: 0.1 } }],
    units: [{ id: 'HX-1', type: 'heat_exchanger', name: 'Heater', properties: { duty_kW: 100 } }],
    connections: [{ id: 'C-1', from: 'S-1', to: 'HX-1', fromPort: 'out', toPort: 'in' }],
  };
  const xml = exportToHysysXml(flow);
  const parsed = await importHysysXml(Buffer.from(xml, 'utf8'));
  assert.equal(parsed.name, 'Route Test');
  assert.equal(parsed.streams.length, 1);
  assert.equal(parsed.units.length, 1);
});
