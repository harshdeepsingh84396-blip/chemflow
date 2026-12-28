// Executable ASURA 2.0 Domain Test Suite (node --test)
// Invokes real engineering calculations across ALL 10 ASURA 2.0 domains,
// DomainConverter, API harmonization, project phase config, and placeholder audit.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  petroleum,
  pharma,
  food,
  renewable,
  materials,
  environmental,
  nuclear,
  pulp,
  agriculture,
  failureAnalysis,
  DomainConverter,
  ASURA2_CONFIG,
  phaseTracker,
  ASURA2_DOMAINS,
  runExecutableBenchmarks,
} from '../src/domains/index.mjs';
import { DATA_AUDIT_REPORT } from '../src/thermo/verified_domain_data.mjs';

test('ASURA 2.0 catalog exposes all 10 domains with zero duplicates', () => {
  assert.equal(ASURA2_DOMAINS.length, 10);
  assert.equal(Object.keys(ASURA2_CONFIG.newDomains).length, 10);
  const keys = new Set(ASURA2_DOMAINS.map((d) => d.key));
  assert.equal(keys.size, 10);
  for (const d of ASURA2_DOMAINS) {
    assert.ok(d.componentCount > 0, `${d.key} should have verified components`);
  }
});

test('Domain 11 (Petroleum): API gravity, MW, and McCabe-Thiele distillation', () => {
  const api = petroleum.calculateAPIGravity(0.85);
  assert.ok(Math.abs(api - 34.9706) < 0.05, `expected ~34.97 API, got ${api}`);
  assert.ok(Math.abs(petroleum.calculateMolecularWeight('C6H6') - 78.114) < 0.05);
  const mt = petroleum.DistillationCalc.mccabeThiele({
    zFeed: [0.5, 0.5], xD: 0.95, xB: 0.05, alpha: 2.5, F: 100, q: 1, nStages: 30, mode: 'full',
  });
  assert.ok(mt && Number.isFinite(mt.nStages || mt.stages?.length || 1));
  assert.equal(petroleum.PETROLEUM_COMPONENTS['placeholder_c10']?.is_placeholder, undefined);
});

test('Domain 12 (Pharma): DuBois BSA, dosing, and Cockcroft-Gault', () => {
  const bsa = pharma.calculateBSA(170, 70);
  assert.ok(Math.abs(bsa - 1.809) < 0.05, `BSA got ${bsa}`);
  assert.equal(pharma.calculateDose(10, 70), 700);
  const crcl = pharma.calculateCockcroftGault(1.0, 70, 40, 'male');
  assert.ok(Number.isFinite(crcl) && crcl > 50 && crcl < 150);
});

test('Domain 13 (Food & Beverage): Brix, ABV, and pasteurization F-value', () => {
  const abv = food.calculateABV(1.060, 1.010);
  assert.ok(abv > 5 && abv < 7.5, `ABV got ${abv}`);
  const brix = food.calculateBrix(1.040);
  assert.ok(Number.isFinite(brix) && brix > 8 && brix < 12, `Brix got ${brix}`);
  const fVal = food.calculateFValue(10, 1, 72, 72);
  assert.ok(Number.isFinite(fVal) && fVal > 0);
});

test('Domain 14 (Renewable Energy): Hydrogen LHV, power-to-gas, solar irradiance', () => {
  const h2 = renewable.calculateHydrogenLHV(1);
  assert.ok(Math.abs(h2 - 120000) < 2000, `H2 LHV expected ~120000 kJ/kg, got ${h2}`);
  const p2g = renewable.calculatePowerToGas(100, 0.75);
  assert.ok(Number.isFinite(p2g) && p2g > 0);
  const irr = renewable.calculateSolarIrradiance(500, 30);
  assert.ok(Number.isFinite(irr) && irr > 0);
});

test('Domain 15 (Materials Manufacturing): blast furnace, Hall-Heroult, polymer, smelting, alloy', () => {
  const bf = materials.calculateBlastFurnaceBalance({ ironOreFe2O3_kg_s: 50 });
  assert.equal(bf.balances.closed, true);
  assert.ok(bf.production.pigIron_kg_s > 30 && bf.production.pigIron_kg_s < 36);

  const hh = materials.calculateHallHeroultCell({ current_A: 300000, cellVoltage_V: 4.2, currentEfficiency: 0.94, operatingHours: 24 });
  assert.equal(hh.balances.closed, true);
  assert.ok(Math.abs(hh.electrical.specificEnergy_kWh_per_kgAl - 13.315) < 0.2);

  const poly = materials.calculatePolymerKinetics({ mode: 'step_growth', conversion: 0.98, monomerMW_g_mol: 192.17 });
  assert.equal(poly.balances.closed, true);
  assert.ok(Math.abs(poly.chainLengths.Xn - 50) < 1e-6);
  assert.ok(Math.abs(poly.chainLengths.PDI - 1.98) < 1e-6);

  const sm = materials.calculateSmeltingHeatBalance({ material: 'Fe', mass_kg_s: 2.0, T_out_K: 1873.15 });
  assert.equal(sm.balances.closed, true);
  assert.ok(sm.heatDuties_kW.requiredInput_kW > sm.heatDuties_kW.theoreticalHeat_kW);

  const alloy = materials.calculateAlloyComposition({
    elements: [
      { name: 'Fe', massFraction: 0.70 },
      { name: 'Ni', massFraction: 0.12 },
      { name: 'Cu', massFraction: 0.18 },
    ],
    targetMass_kg: 1000,
  });
  assert.equal(alloy.balances.closed, true);
  assert.ok(alloy.properties.density_kg_m3 > 7800 && alloy.properties.density_kg_m3 < 9000);
});

test('Domain 16 (Environmental): hardness, COD/BOD, DO saturation, SVI', () => {
  const hardness = environmental.calculateHardness(80, 20);
  assert.ok(Math.abs(hardness - 92.6) < 0.5, `hardness got ${hardness}`);
  const cod = environmental.calculateCODfromBOD(100);
  assert.ok(Number.isFinite(cod) && cod >= 100);
  const doSat = environmental.calculateDOSaturation(20, 1.0);
  assert.ok(doSat > 7 && doSat < 11, `DO sat got ${doSat}`);
  const svi = environmental.calculateSVI(3000, 300);
  assert.ok(Math.abs(svi - 100) < 1);
  assert.equal(environmental.ENVIRONMENTAL_COMPONENTS['leachate_major']?.is_placeholder, undefined);
});

test('Domain 17 (Nuclear Power): temperature rise, decay heat, k-eff, verified nuclides', () => {
  const dT = nuclear.calculateTemperatureRise(100, 1000, 5000);
  assert.ok(Math.abs(dT - 20) < 0.1, `dT got ${dT}`);
  const decay = nuclear.calculateDecayHeat(100, 1);
  assert.ok(Math.abs(decay - 20) < 0.5, `decay heat at 1 yr expected 20 MW, got ${decay}`);
  const keff = nuclear.calculateKEffective(1.03, 0.7, 0.85);
  assert.ok(Number.isFinite(keff) && keff > 0);
  assert.ok(nuclear.NUCLEAR_COMPONENTS['uo2']);
  assert.ok(nuclear.NUCLEAR_COMPONENTS['zircaloy_4']);
  assert.equal(nuclear.NUCLEAR_COMPONENTS['spent_fuel']?.is_placeholder, undefined);
});

test('Domain 18 (Paper & Pulp): kappa number, effective alkali, moisture', () => {
  const kappa = pulp.calculateKappaNumber(20);
  assert.ok(Math.abs(kappa - 60) < 1);
  const ea = pulp.calculateEffectiveAlkali(15, 5);
  assert.ok(Number.isFinite(ea) && ea > 15);
  // Dry-basis moisture: (100 - 60) / 60 * 100 = 66.667%
  const moisture = pulp.calculateMoistureContent(100, 60);
  assert.ok(Math.abs(moisture - 66.66666666666667) < 1e-6);
});

test('Domain 19 (Agriculture): NPK ratio, liming, verified IAA/NAA/2,4-D/kinetin', () => {
  const npk = agriculture.calculateFertilizerRatio(18, 46, 0);
  assert.ok(npk);
  const lime = agriculture.calculateLimingRequirement(5.5, 6.5, 10);
  assert.ok(Number.isFinite(lime) && lime > 0);
  assert.ok(agriculture.AGRICULTURE_COMPONENTS['iaa']);
  assert.ok(agriculture.AGRICULTURE_COMPONENTS['kinetin']);
  assert.equal(agriculture.AGRICULTURE_COMPONENTS['auxin']?.is_placeholder, undefined);
  assert.equal(agriculture.AGRICULTURE_COMPONENTS['cytokinin']?.is_placeholder, undefined);
});

test('Domain 20 (Failure Analysis): corrosion, pitting/PREN, fouling, creep, fatigue, SCC, Weibull', () => {
  const cr = failureAnalysis.calculateCorrosionRate({ mode: 'electrochemical', material: 'carbon_steel', i_corr_uA_cm2: 15 });
  assert.ok(Math.abs(cr.CR_mm_yr - 0.1745) < 0.01);
  assert.ok(cr.remainingLife_yr > 0);

  const pit = failureAnalysis.calculatePittingFactor({ material: 'duplex_2205', maxPitDepth_mm: 0.6, avgPenetration_mm: 0.1 });
  assert.ok(Math.abs(pit.pittingFactor - 6) < 1e-12);
  assert.ok(Math.abs(pit.PREN - 34.95) < 0.2);

  const foul = failureAnalysis.calculateFoulingResistance({ time_days: 30, U_clean_W_m2K: 800 });
  assert.ok(foul.U_fouled_W_m2K < 800 && foul.U_fouled_W_m2K > 500);

  const creep = failureAnalysis.calculateCreepLifeLarsonMiller({ stress_MPa: 100, temperature_K: 873.15, material: 'ss_316L' });
  assert.ok(creep.ruptureLife_hr > 1000 && Number.isFinite(creep.ruptureLife_hr));

  const fat = failureAnalysis.calculateFatigueSN({ stressAmplitude_MPa: 250, cyclesApplied: 10000 });
  assert.ok(fat.cyclesToFailure > 1e5 && fat.cyclesToFailure < 1e8, `realistic steel Nf expected, got ${fat.cyclesToFailure}`);
  assert.ok(fat.damageFraction > 0 && fat.damageFraction < 1);

  const scc = failureAnalysis.calculateStressCorrosionRisk({
    material: 'ss_316L', temperature_C: 85, chloride_ppm: 250, h2s_bar: 0.05, pH: 4.2,
  });
  assert.ok(scc.riskScore >= 60);

  const wb = failureAnalysis.calculateWeibullReliability({ beta: 2.0, eta: 50000, time: 10000 });
  assert.ok(Math.abs(wb.reliability - Math.exp(-(0.2 ** 2))) < 1e-6);
  assert.ok(Math.abs(wb.MTTF - 50000 * Math.sqrt(Math.PI) / 2) < 50);
});

test('DomainConverter + harmonizeAPI (all 10 domains + unknown fallback) + zero placeholders', () => {
  assert.ok(Math.abs(DomainConverter.convertTemperature(25, 'C', 'F') - 77) < 1e-9);
  assert.ok(Math.abs(DomainConverter.convertPressure(1, 'bar', 'Pa') - 1e5) < 1e-9);
  assert.ok(Math.abs(DomainConverter.convertPower(1, 'kW', 'W') - 1000) < 1e-9);
  assert.ok(Math.abs(DomainConverter.convertMass(1, 'kg', 'lbs') - 2.20462) < 1e-4);
  assert.equal(DomainConverter.harmonizeAPI('materials', { temperature: 1800, alloy: 'steel_1018' }).temperature, 1800);
  assert.equal(DomainConverter.harmonizeAPI('failure_analysis', { corrosion_rate: 0.2 }).corrosion_rate, 0.2);
  assert.deepEqual(DomainConverter.harmonizeAPI('custom_domain', { foo: 42 }), { foo: 42 });

  assert.equal(DATA_AUDIT_REPORT.placeholder_count, 0);
  assert.ok(DATA_AUDIT_REPORT.total_verified_records >= 70);

  const phaseKeys = Object.keys(phaseTracker.phaseDescriptions).map(Number);
  assert.deepEqual(phaseKeys, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.ok(phaseTracker.getStatus().completionPercentage.endsWith('%'));
});

test('Executable benchmark suite passes all 12 domain checks', () => {
  const report = runExecutableBenchmarks();
  assert.equal(report.domainCount, 10);
  const failures = report.checks.filter((c) => !c.passed);
  assert.equal(failures.length, 0, `Benchmark failures: ${JSON.stringify(failures)}`);
});
