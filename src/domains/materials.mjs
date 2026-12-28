/**
 * @license MIT
 * Copyright (c) 2026 ASURA 2.0 / ChemFlow Contributors
 * ASURA 2.0 — Domain 15: Materials Manufacturing (pure ESM, zero deps, pure **).
 */

const FARADAY_C_MOL = 96485.33212;
const REF_NIST = 'NIST Chemistry WebBook / CRC Handbook 104th ed.';
const REF_JANAF = 'NIST Chemistry WebBook (JANAF)';
const REF_ATHAS = 'ATHAS Polymer Data Bank / Polymer Handbook 4th ed.';

const m = (name, formula, category, mw, rho, Tm, Tb, cp_J_molK, cp_J_kgK, cpLiquid_J_kgK, Hf0, Hfus, Hfus_kJ_kg, ref) => ({
  name, formula, category, mw, rho, Tm, Tb, cp_J_molK, cp_J_kgK, cpLiquid_J_kgK, Hf0, Hfus, Hfus_kJ_kg, ref
});

// Verified NIST / CRC / ASM / ATHAS material database (mw: g/mol, rho: kg/m3, Tm/Tb: K, cp: J/(mol*K)|J/(kg*K), Hf0/Hfus: kJ/mol, Hfus_kJ_kg: kJ/kg)
export const MATERIALS_COMPONENTS = Object.freeze({
  Fe: m('Iron', 'Fe', 'metal', 55.845, 7874, 1811, 3134, 25.10, 449.46, 824.0, 0.0, 13.81, 247.29, REF_NIST),
  Al: m('Aluminum', 'Al', 'metal', 26.9815, 2700, 933.47, 2743, 24.20, 896.91, 1177.0, 0.0, 10.71, 396.94, REF_NIST),
  Cu: m('Copper', 'Cu', 'metal', 63.546, 8960, 1357.77, 2835, 24.44, 384.60, 494.0, 0.0, 13.26, 208.67, REF_NIST),
  Ni: m('Nickel', 'Ni', 'metal', 58.6934, 8908, 1728, 3003, 26.07, 444.17, 734.0, 0.0, 17.48, 297.82, REF_NIST),
  Ti: m('Titanium', 'Ti', 'metal', 47.867, 4506, 1941, 3560, 25.06, 523.53, 700.0, 0.0, 14.15, 295.61, REF_NIST),
  Si: m('Silicon', 'Si', 'metalloid', 28.085, 2329, 1687, 3538, 19.79, 704.65, 968.0, 0.0, 50.21, 1787.79, REF_NIST),
  C: m('Carbon (graphite)', 'C', 'nonmetal', 12.011, 2267, 3915, null, 8.517, 709.10, null, 0.0, null, null, 'NIST Chemistry WebBook (JANAF) / CRC Handbook 104th ed.'),
  CO: m('Carbon monoxide', 'CO', 'gas', 28.010, 1.145, 68.15, 81.65, 29.14, 1040.34, null, -110.53, 0.836, 29.85, REF_JANAF),
  CO2: m('Carbon dioxide', 'CO2', 'gas', 44.010, 1.799, 216.58, 194.65, 37.13, 843.67, null, -393.51, 9.02, 204.95, REF_JANAF),
  CaO: m('Calcium oxide (lime)', 'CaO', 'oxide', 56.077, 3340, 2886, 3123, 42.05, 749.86, 1120.0, -634.92, 59.0, 1052.12, REF_JANAF),
  SiO2: m('Silicon dioxide (alpha-quartz)', 'SiO2', 'oxide', 60.084, 2648, 1996, 3223, 44.59, 742.13, 1420.0, -910.70, 9.58, 159.44, REF_JANAF),
  Al2O3: m('Aluminum oxide (alpha-alumina)', 'Al2O3', 'oxide', 101.961, 3987, 2327, 3250, 79.04, 775.20, 1420.0, -1675.70, 111.0, 1088.65, REF_JANAF),
  Fe2O3: m('Iron(III) oxide (hematite)', 'Fe2O3', 'oxide', 159.688, 5240, 1838, null, 103.85, 650.33, null, -824.20, null, null, REF_JANAF),
  MgO: m('Magnesium oxide (periclase)', 'MgO', 'oxide', 40.304, 3580, 3105, 3873, 37.15, 921.74, 1660.0, -601.60, 77.0, 1910.48, REF_JANAF),
  ethylene: m('Ethylene', 'C2H4', 'monomer', 28.054, 1.147, 104.0, 169.42, 42.90, 1529.19, 2390.0, 52.40, 3.35, 119.41, 'NIST Chemistry WebBook'),
  propylene: m('Propylene', 'C3H6', 'monomer', 42.081, 1.740, 87.90, 225.46, 64.30, 1528.01, 2150.0, 20.00, 3.00, 71.29, 'NIST Chemistry WebBook'),
  polyethylene: m('Polyethylene (HDPE)', '(C2H4)n', 'polymer', 28.054, 955, 408, null, 51.90, 1850.0, 2500.0, -54.0, 8.20, 292.29, REF_ATHAS),
  polypropylene: m('Polypropylene (isotactic)', '(C3H6)n', 'polymer', 42.081, 905, 438, null, 80.80, 1920.0, 2600.0, -78.0, 8.70, 206.74, REF_ATHAS),
  PVC: m('Polyvinyl chloride', '(C2H3Cl)n', 'polymer', 62.498, 1380, 473, null, 59.37, 950.0, 1350.0, -94.0, 2.75, 44.00, REF_ATHAS),
  PET: m('Polyethylene terephthalate', '(C10H8O4)n', 'polymer', 192.170, 1380, 528, null, 224.84, 1170.0, 1900.0, -672.0, 26.90, 139.98, REF_ATHAS),
  steel_1018: m('AISI 1018 Carbon Steel', 'Fe-0.18C-0.75Mn', 'alloy', 55.55, 7870, 1788, null, 27.00, 486.0, 780.0, null, 13.72, 247.00, 'ASM Metals Handbook Vol. 1 / AISI 1018'),
  ss_316L: m('AISI 316L Stainless Steel', 'Fe-17Cr-12Ni-2.5Mo', 'alloy', 56.10, 8000, 1673, null, 28.05, 500.0, 790.0, null, 14.59, 260.00, 'ASM Metals Handbook Vol. 1 / AISI 316L')
});

const MATERIAL_ALIASES = Object.freeze({
  iron: 'Fe', aluminum: 'Al', aluminium: 'Al', copper: 'Cu', nickel: 'Ni', titanium: 'Ti',
  silicon: 'Si', carbon: 'C', graphite: 'C', carbonmonoxide: 'CO', carbondioxide: 'CO2',
  lime: 'CaO', calciumoxide: 'CaO', silica: 'SiO2', silicondioxide: 'SiO2', quartz: 'SiO2',
  alumina: 'Al2O3', aluminumoxide: 'Al2O3', hematite: 'Fe2O3', ironoxide: 'Fe2O3',
  magnesia: 'MgO', magnesiumoxide: 'MgO', pe: 'polyethylene', hdpe: 'polyethylene',
  pp: 'polypropylene', polyvinylchloride: 'PVC', polyethyleneterephthalate: 'PET',
  aisi1018: 'steel_1018', aisi316l: 'ss_316L', stainless316l: 'ss_316L'
});

const normalizeKey = (str) => String(str ?? '').trim().toLowerCase().replace(/[\s\-_]+/g, '');

const NORMALIZED_INDEX = (() => {
  const map = new Map();
  for (const [key, comp] of Object.entries(MATERIALS_COMPONENTS)) {
    map.set(normalizeKey(key), key);
    map.set(normalizeKey(comp.name), key);
  }
  for (const [alias, target] of Object.entries(MATERIAL_ALIASES)) {
    if (!map.has(alias)) map.set(alias, target);
  }
  return map;
})();

function assertPositive(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite positive number (got ${value}).`);
  }
}

function assertNonNegative(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number (got ${value}).`);
  }
}

function assertFraction(value, label, allowZero = false, allowOne = false) {
  if (
    typeof value !== 'number' || !Number.isFinite(value) ||
    (allowZero ? value < 0 : value <= 0) || (allowOne ? value > 1 : value >= 1)
  ) {
    throw new RangeError(`${label} must be in ${allowZero ? '[' : '('}0, 1${allowOne ? ']' : ')'} (got ${value}).`);
  }
}

// 1. Case-insensitive material lookup with normalized spaces, hyphens, and underscores.
export function getMaterialComponent(name) {
  const norm = normalizeKey(name);
  const resolvedKey = NORMALIZED_INDEX.get(norm) ?? null;

  if (!resolvedKey) {
    return {
      found: false, query: name, key: null, component: null,
      availableKeys: Object.keys(MATERIALS_COMPONENTS),
      equationTrail: [`lookup("${name}") -> normalized("${norm}") -> not found`]
    };
  }

  const component = MATERIALS_COMPONENTS[resolvedKey];
  return {
    found: true, query: name, key: resolvedKey, component, ...component,
    equationTrail: [
      `lookup("${name}") -> normalized("${norm}") -> key "${resolvedKey}"`,
      `${component.name} (${component.formula}): MW = ${component.mw} g/mol, rho = ${component.rho} kg/m3, ref: ${component.ref}`
    ]
  };
}

// 2. Ironmaking blast furnace material & energy balance (Fe2O3 + 3 CO -> 2 Fe + 3 CO2).
export function calculateBlastFurnaceBalance({
  ironOreFe2O3_kg_s,
  orePurity = 0.90,
  cokeCarbonFraction = 0.88,
  cokeRate_kg_per_tFe = 480,
  fluxCaO_kg_per_tFe = 220,
  temperature_K = 1800,
  blastTemp_K = 1473
}) {
  assertPositive(ironOreFe2O3_kg_s, 'ironOreFe2O3_kg_s');
  assertFraction(orePurity, 'orePurity', false, true);
  assertFraction(cokeCarbonFraction, 'cokeCarbonFraction', false, true);
  assertPositive(cokeRate_kg_per_tFe, 'cokeRate_kg_per_tFe');
  assertNonNegative(fluxCaO_kg_per_tFe, 'fluxCaO_kg_per_tFe');
  assertPositive(temperature_K, 'temperature_K');
  assertPositive(blastTemp_K, 'blastTemp_K');

  const MW_Fe2O3 = MATERIALS_COMPONENTS.Fe2O3.mw;
  const MW_Fe = MATERIALS_COMPONENTS.Fe.mw;
  const MW_C = MATERIALS_COMPONENTS.C.mw;
  const MW_CO = MATERIALS_COMPONENTS.CO.mw;
  const MW_CO2 = MATERIALS_COMPONENTS.CO2.mw;
  const MW_O = 15.9994;
  const MW_N2 = 28.0134;

  // Ore and Fe reduction
  const pureFe2O3_kg_s = ironOreFe2O3_kg_s * orePurity;
  const gangue_kg_s = ironOreFe2O3_kg_s * (1 - orePurity);
  const n_Fe2O3_mol_s = (pureFe2O3_kg_s * 1000) / MW_Fe2O3;
  const pureFe_kg_s = (2 * n_Fe2O3_mol_s * MW_Fe) / 1000;
  const n_O_ore_mol_s = 3 * n_Fe2O3_mol_s;

  // Coke, dissolved hot-metal carbon (4 wt% C in pig iron), and flux
  const tFe_per_s = pureFe_kg_s / 1000;
  const coke_kg_s = tFe_per_s * cokeRate_kg_per_tFe;
  const carbonInCoke_kg_s = coke_kg_s * cokeCarbonFraction;
  const cokeAsh_kg_s = coke_kg_s * (1 - cokeCarbonFraction);
  const flux_kg_s = tFe_per_s * fluxCaO_kg_per_tFe;

  const pigIronCarbonFrac = 0.04;
  const pigIron_kg_s = pureFe_kg_s / (1 - pigIronCarbonFrac);
  const dissolvedC_kg_s = pigIron_kg_s * pigIronCarbonFrac;
  const n_C_gas_mol_s = ((carbonInCoke_kg_s - dissolvedC_kg_s) * 1000) / MW_C;
  const slag_kg_s = gangue_kg_s + cokeAsh_kg_s + flux_kg_s;

  // Top gas CO / CO2 split: target CO utilization eta_CO = 0.48, bounded by O balance
  let eta_CO = 0.48;
  let n_CO2_mol_s = eta_CO * n_C_gas_mol_s;
  let n_CO_mol_s = n_C_gas_mol_s - n_CO2_mol_s;
  let n_O_gas_mol_s = n_CO_mol_s + 2 * n_CO2_mol_s;

  if (n_C_gas_mol_s > 0 && n_O_gas_mol_s < n_O_ore_mol_s) {
    eta_CO = Math.min(1.0, (n_O_ore_mol_s - n_C_gas_mol_s) / n_C_gas_mol_s);
    n_CO2_mol_s = Math.max(0, eta_CO * n_C_gas_mol_s);
    n_CO_mol_s = Math.max(0, n_C_gas_mol_s - n_CO2_mol_s);
    n_O_gas_mol_s = n_CO_mol_s + 2 * n_CO2_mol_s;
  }

  const n_O_blast_mol_s = Math.max(0, n_O_gas_mol_s - n_O_ore_mol_s);
  const n_O2_blast_mol_s = 0.5 * n_O_blast_mol_s;
  const blastO2_kg_s = (n_O2_blast_mol_s * 2 * MW_O) / 1000;
  const blastN2_kg_s = (n_O2_blast_mol_s * (0.79 / 0.21) * MW_N2) / 1000;
  const blastAir_kg_s = blastO2_kg_s + blastN2_kg_s;

  const topGasCO_kg_s = (n_CO_mol_s * MW_CO) / 1000;
  const topGasCO2_kg_s = (n_CO2_mol_s * MW_CO2) / 1000;
  const topGasN2_kg_s = blastN2_kg_s;
  const topGasTotal_kg_s = topGasCO_kg_s + topGasCO2_kg_s + topGasN2_kg_s;

  // Elemental balances (kg/s)
  const feError_kg_s = 0;
  const cOut_kg_s = dissolvedC_kg_s + ((n_CO_mol_s + n_CO2_mol_s) * MW_C) / 1000;
  const cError_kg_s = Math.abs(carbonInCoke_kg_s - cOut_kg_s);
  const oIn_kg_s = ((n_O_ore_mol_s + n_O_blast_mol_s) * MW_O) / 1000;
  const oOut_kg_s = (n_O_gas_mol_s * MW_O) / 1000;
  const oError_kg_s = Math.abs(oIn_kg_s - oOut_kg_s);
  const totalMassIn_kg_s = ironOreFe2O3_kg_s + coke_kg_s + flux_kg_s + blastAir_kg_s;
  const totalMassOut_kg_s = pigIron_kg_s + slag_kg_s + topGasTotal_kg_s;
  const massError_kg_s = Math.abs(totalMassIn_kg_s - totalMassOut_kg_s);

  const tol = 1e-4 * Math.max(1, totalMassIn_kg_s);
  const closed = n_C_gas_mol_s > 0 && oError_kg_s <= tol && cError_kg_s <= tol && feError_kg_s <= tol && massError_kg_s <= tol;

  // Energy requirement estimate (kW)
  const dH_reduction_kW = n_Fe2O3_mol_s * 824.2;
  const dH_gasCombustion_kW = n_CO_mol_s * (-110.53) + n_CO2_mol_s * (-393.51);
  const q_hotMetal_kW = pigIron_kg_s * (0.486 * Math.max(0, 1420 - 298.15) + 247 + 0.78 * Math.max(0, temperature_K - 1420));
  const q_slag_kW = slag_kg_s * (0.90 * (temperature_K - 298.15) + 350);
  const q_blastPreheat_kW = blastAir_kg_s * 1.05 * Math.max(0, blastTemp_K - 298.15);
  const netEnergyRequirement_kW = dH_reduction_kW + dH_gasCombustion_kW + q_hotMetal_kW + q_slag_kW - q_blastPreheat_kW;

  return {
    inputs: { ironOreFe2O3_kg_s, orePurity, cokeCarbonFraction, cokeRate_kg_per_tFe, fluxCaO_kg_per_tFe, temperature_K, blastTemp_K },
    production: { pureFe_kg_s, pigIron_kg_s, pigIronCarbonFraction: pigIronCarbonFrac, slag_kg_s, coke_kg_s, flux_kg_s, blastAir_kg_s },
    topGas: { CO_kg_s: topGasCO_kg_s, CO2_kg_s: topGasCO2_kg_s, N2_kg_s: topGasN2_kg_s, total_kg_s: topGasTotal_kg_s, CO_mol_s: n_CO_mol_s, CO2_mol_s: n_CO2_mol_s, CO_utilization: eta_CO },
    energy: {
      reductionEndotherm_kW: dH_reduction_kW, carbonOxidationExotherm_kW: dH_gasCombustion_kW,
      hotMetalEnthalpy_kW: q_hotMetal_kW, slagEnthalpy_kW: q_slag_kW, blastPreheatCredit_kW: q_blastPreheat_kW,
      netEnergyRequirement_kW, specificEnergy_GJ_per_tFe: (netEnergyRequirement_kW / 1e6) / tFe_per_s
    },
    balances: {
      Fe: { in_kg_s: pureFe_kg_s, out_kg_s: pureFe_kg_s, error_kg_s: feError_kg_s },
      C: { in_kg_s: carbonInCoke_kg_s, out_kg_s: cOut_kg_s, error_kg_s: cError_kg_s },
      O: { in_kg_s: oIn_kg_s, out_kg_s: oOut_kg_s, error_kg_s: oError_kg_s },
      totalMass: { in_kg_s: totalMassIn_kg_s, out_kg_s: totalMassOut_kg_s, error_kg_s: massError_kg_s },
      closed
    },
    equationTrail: [
      'Fe2O3 + 3 CO -> 2 Fe + 3 CO2 (overall with C + 0.5 O2 -> CO & C + CO2 -> 2 CO)',
      `n(Fe2O3) = ${n_Fe2O3_mol_s.toFixed(4)} mol/s -> Fe = ${pureFe_kg_s.toFixed(4)} kg/s, Pig Iron (4% C) = ${pigIron_kg_s.toFixed(4)} kg/s`,
      `Slag = gangue (${gangue_kg_s.toFixed(4)}) + ash (${cokeAsh_kg_s.toFixed(4)}) + flux (${flux_kg_s.toFixed(4)}) = ${slag_kg_s.toFixed(4)} kg/s`,
      `Top gas: CO = ${topGasCO_kg_s.toFixed(4)} kg/s, CO2 = ${topGasCO2_kg_s.toFixed(4)} kg/s, N2 = ${topGasN2_kg_s.toFixed(4)} kg/s`,
      `Elemental closure (Fe/C/O/Total errors): ${feError_kg_s.toExponential(2)} / ${cError_kg_s.toExponential(2)} / ${oError_kg_s.toExponential(2)} / ${massError_kg_s.toExponential(2)} kg/s (closed=${closed})`
    ]
  };
}

// 3. Hall-Heroult aluminum smelting cell performance & mass/energy balance (Al2O3 + 1.5 C -> 2 Al + 1.5 CO2).
export function calculateHallHeroultCell({
  current_A,
  cellVoltage_V = 4.2,
  currentEfficiency = 0.94,
  bathTemp_K = 1233,
  operatingHours = 24,
  nCells = 1
}) {
  assertPositive(current_A, 'current_A');
  assertPositive(cellVoltage_V, 'cellVoltage_V');
  assertFraction(currentEfficiency, 'currentEfficiency', false, true);
  assertPositive(bathTemp_K, 'bathTemp_K');
  assertPositive(operatingHours, 'operatingHours');
  assertPositive(nCells, 'nCells');

  const MW_Al = MATERIALS_COMPONENTS.Al.mw;
  const MW_C = MATERIALS_COMPONENTS.C.mw;
  const MW_CO2 = MATERIALS_COMPONENTS.CO2.mw;
  const MW_Al2O3 = MATERIALS_COMPONENTS.Al2O3.mw;
  const z = 3;

  const totalCharge_C = current_A * operatingHours * 3600 * nCells;
  const n_Al_mol = currentEfficiency * (totalCharge_C / (z * FARADAY_C_MOL));
  const aluminum_kg = (n_Al_mol * MW_Al) / 1000;

  const alumina_kg = (0.5 * n_Al_mol * MW_Al2O3) / 1000;
  const anodeCarbonStoich_kg = (0.75 * n_Al_mol * MW_C) / 1000;
  const anodeCarbon_kg = anodeCarbonStoich_kg * 1.10;
  const co2Stoich_kg = (0.75 * n_Al_mol * MW_CO2) / 1000;
  const co2Total_kg = anodeCarbon_kg * (MW_CO2 / MW_C);

  const power_kW = (nCells * current_A * cellVoltage_V) / 1000;
  const totalEnergy_kWh = power_kW * operatingHours;
  const specificEnergy_kWh_per_kgAl = totalEnergy_kWh / aluminum_kg;

  const E_rev_V = 1.18;
  const E_thermoneutral_V = 2.18;
  const thermalEfficiency = (E_thermoneutral_V * currentEfficiency) / cellVoltage_V;

  const stoichIn_kg = alumina_kg + anodeCarbonStoich_kg;
  const stoichOut_kg = aluminum_kg + co2Stoich_kg;
  const stoichError_kg = Math.abs(stoichIn_kg - stoichOut_kg);

  return {
    inputs: { current_A, cellVoltage_V, currentEfficiency, bathTemp_K, operatingHours, nCells },
    production: {
      aluminum_kg, aluminaConsumed_kg: alumina_kg, anodeCarbonStoich_kg, anodeCarbon_kg,
      co2Stoichiometric_kg: co2Stoich_kg, co2Emissions_kg: co2Total_kg
    },
    electrical: {
      power_kW, totalEnergy_kWh, specificEnergy_kWh_per_kgAl,
      reversibleVoltage_V: E_rev_V, thermoneutralVoltage_V: E_thermoneutral_V,
      voltageEfficiency: E_rev_V / cellVoltage_V, thermalEfficiency,
      heatLoss_kW: power_kW * (1 - thermalEfficiency)
    },
    balances: {
      stoichiometricMassIn_kg: stoichIn_kg, stoichiometricMassOut_kg: stoichOut_kg,
      error_kg: stoichError_kg, closed: stoichError_kg <= 1e-4 * Math.max(1, stoichIn_kg)
    },
    equationTrail: [
      'Al2O3 + 1.5 C -> 2 Al + 1.5 CO2 (z = 3 e- per Al)',
      `m(Al) = ${nCells} * ${currentEfficiency} * (${current_A} A * ${operatingHours} h * 3600 / (3 * ${FARADAY_C_MOL})) * ${MW_Al}e-3 = ${aluminum_kg.toFixed(3)} kg`,
      `Anode C (stoich + 10% excess) = ${anodeCarbonStoich_kg.toFixed(3)} * 1.10 = ${anodeCarbon_kg.toFixed(3)} kg`,
      `CO2 emissions = ${co2Total_kg.toFixed(3)} kg (stoichiometric: ${co2Stoich_kg.toFixed(3)} kg)`,
      `Power = ${power_kW.toFixed(2)} kW, Specific energy = ${specificEnergy_kWh_per_kgAl.toFixed(3)} kWh/kg Al, Thermal eff = ${(thermalEfficiency * 100).toFixed(2)}% (vs 2.18 V)`
    ]
  };
}

// 4. Polymerization kinetics & reactor duty (step-growth Carothers/Flory-Schulz and chain-growth radical).
export function calculatePolymerKinetics({
  mode = 'step_growth',
  conversion = 0.98,
  monomerMW_g_mol = 28.054,
  kp = 1000,
  kt = 1e8,
  monomerConc_mol_L = 5.0,
  initiatorConc_mol_L = 0.01,
  kd = 1e-5,
  f_eff = 0.6,
  deltaH_poly_kJ_mol = -93.0,
  monomerFlow_mol_s = 1.0,
  residenceTime_s = 3600
} = {}) {
  const normalizedMode = String(mode).trim().toLowerCase();
  if (normalizedMode !== 'step_growth' && normalizedMode !== 'chain_growth') {
    throw new RangeError(`mode must be 'step_growth' or 'chain_growth' (got "${mode}").`);
  }

  assertFraction(conversion, 'conversion', false, false);
  assertPositive(monomerMW_g_mol, 'monomerMW_g_mol');
  assertPositive(monomerFlow_mol_s, 'monomerFlow_mol_s');
  assertPositive(residenceTime_s, 'residenceTime_s');

  let Xn, Xw, PDI;
  let kinetics = null;
  const trail = [];

  if (normalizedMode === 'step_growth') {
    Xn = 1 / (1 - conversion);
    Xw = (1 + conversion) / (1 - conversion);
    PDI = Xw / Xn;
    trail.push(
      `Step-growth Carothers: Xn = 1 / (1 - ${conversion}) = ${Xn.toFixed(2)}`,
      `Flory-Schulz: Xw = (1 + ${conversion}) / (1 - ${conversion}) = ${Xw.toFixed(2)}, PDI = Xw / Xn = ${PDI.toFixed(4)}`
    );
  } else {
    assertPositive(kp, 'kp');
    assertPositive(kt, 'kt');
    assertPositive(monomerConc_mol_L, 'monomerConc_mol_L');
    assertPositive(initiatorConc_mol_L, 'initiatorConc_mol_L');
    assertPositive(kd, 'kd');
    assertFraction(f_eff, 'f_eff', false, true);

    const Ri_mol_L_s = 2 * f_eff * kd * initiatorConc_mol_L;
    const radicalConc_mol_L = (Ri_mol_L_s / (2 * kt)) ** 0.5;
    const Rp_mol_L_s = kp * monomerConc_mol_L * radicalConc_mol_L;
    const kineticChainLength = Rp_mol_L_s / Ri_mol_L_s;

    Xn = kineticChainLength;
    PDI = 2.0;
    Xw = Xn * PDI;

    kinetics = {
      Ri_mol_L_s, radicalConc_mol_L, Rp_mol_L_s, kineticChainLength,
      batchConversionEstimate: 1 - Math.exp(-kp * radicalConc_mol_L * residenceTime_s)
    };
    trail.push(
      `Chain-growth steady-state: Ri = 2 * ${f_eff} * ${kd} * ${initiatorConc_mol_L} = ${Ri_mol_L_s.toExponential(3)} mol/(L*s)`,
      `[M*] = (Ri / (2 * kt))**0.5 = ${radicalConc_mol_L.toExponential(3)} mol/L, Rp = ${Rp_mol_L_s.toExponential(3)} mol/(L*s)`,
      `Kinetic chain length nu = Rp / Ri = ${kineticChainLength.toFixed(2)}, Xn = ${Xn.toFixed(2)}, Xw = ${Xw.toFixed(2)}`
    );
  }

  const Mn_g_mol = Xn * monomerMW_g_mol;
  const Mw_g_mol = Xw * monomerMW_g_mol;
  const monomerIn_kg_s = (monomerFlow_mol_s * monomerMW_g_mol) / 1000;
  const monomerReacted_mol_s = monomerFlow_mol_s * conversion;
  const polymerOut_kg_s = (monomerReacted_mol_s * monomerMW_g_mol) / 1000;
  const unreactedMonomerOut_kg_s = ((monomerFlow_mol_s - monomerReacted_mol_s) * monomerMW_g_mol) / 1000;
  const massOut_kg_s = polymerOut_kg_s + unreactedMonomerOut_kg_s;
  const massError_kg_s = Math.abs(monomerIn_kg_s - massOut_kg_s);
  const reactionHeat_kW = monomerReacted_mol_s * deltaH_poly_kJ_mol;
  const heatRemovalDuty_kW = Math.abs(reactionHeat_kW);

  trail.push(
    `Mn = ${Mn_g_mol.toFixed(1)} g/mol, Mw = ${Mw_g_mol.toFixed(1)} g/mol`,
    `Heat removal duty = |${monomerReacted_mol_s.toFixed(4)} mol/s * ${deltaH_poly_kJ_mol} kJ/mol| = ${heatRemovalDuty_kW.toFixed(3)} kW`
  );

  return {
    mode: normalizedMode,
    conversion,
    chainLengths: { Xn, Xw, PDI },
    molecularWeights: { Mn_g_mol, Mw_g_mol },
    kinetics,
    reactor: { monomerIn_kg_s, polymerOut_kg_s, unreactedMonomerOut_kg_s, reactionHeat_kW, heatRemovalDuty_kW },
    balances: {
      massIn_kg_s: monomerIn_kg_s, massOut_kg_s, error_kg_s: massError_kg_s,
      closed: massError_kg_s <= 1e-9 * Math.max(1, monomerIn_kg_s)
    },
    equationTrail: trail
  };
}

// 5. Smelting & melting furnace heat balance (solid sensible + latent fusion + liquid superheat + reaction heat).
export function calculateSmeltingHeatBalance({
  material = 'Fe',
  mass_kg_s = 1.0,
  T_in_K = 298.15,
  T_melt_K,
  T_out_K = 1873.15,
  cpSolid_kJ_kgK,
  cpLiquid_kJ_kgK,
  Hfus_kJ_kg,
  furnaceEfficiency = 0.65,
  reactionHeat_kW = 0
} = {}) {
  assertPositive(mass_kg_s, 'mass_kg_s');
  assertPositive(T_in_K, 'T_in_K');
  assertPositive(T_out_K, 'T_out_K');
  assertFraction(furnaceEfficiency, 'furnaceEfficiency', false, true);
  if (typeof reactionHeat_kW !== 'number' || !Number.isFinite(reactionHeat_kW)) {
    throw new RangeError(`reactionHeat_kW must be a finite number (got ${reactionHeat_kW}).`);
  }

  const lookup = getMaterialComponent(material);
  const comp = lookup.found ? lookup.component : null;
  const effTm = T_melt_K ?? comp?.Tm;
  const effCpSolid = cpSolid_kJ_kgK ?? (comp ? comp.cp_J_kgK / 1000 : undefined);
  const effCpLiquid = cpLiquid_kJ_kgK ?? (comp?.cpLiquid_J_kgK != null ? comp.cpLiquid_J_kgK / 1000 : effCpSolid);
  const effHfus = Hfus_kJ_kg ?? comp?.Hfus_kJ_kg ?? 0;

  assertPositive(effTm, 'T_melt_K');
  assertPositive(effCpSolid, 'cpSolid_kJ_kgK');
  assertPositive(effCpLiquid, 'cpLiquid_kJ_kgK');
  assertNonNegative(effHfus, 'Hfus_kJ_kg');

  const melted = T_out_K > effTm;
  const sensibleSolid_kW = mass_kg_s * effCpSolid * Math.max(0, (melted ? effTm : T_out_K) - T_in_K);
  const latentFusion_kW = melted ? mass_kg_s * effHfus : 0;
  const superheatLiquid_kW = melted ? mass_kg_s * effCpLiquid * Math.max(0, T_out_K - effTm) : 0;

  const theoreticalHeat_kW = sensibleSolid_kW + latentFusion_kW + superheatLiquid_kW + reactionHeat_kW;
  const requiredInput_kW = theoreticalHeat_kW / furnaceEfficiency;
  const thermalLoss_kW = requiredInput_kW - theoreticalHeat_kW;
  const balanceError_kW = Math.abs(requiredInput_kW - (theoreticalHeat_kW + thermalLoss_kW));

  return {
    material: lookup.found ? lookup.key : material,
    melted,
    parameters: {
      mass_kg_s, T_in_K, T_melt_K: effTm, T_out_K,
      cpSolid_kJ_kgK: effCpSolid, cpLiquid_kJ_kgK: effCpLiquid, Hfus_kJ_kg: effHfus,
      furnaceEfficiency, reactionHeat_kW
    },
    heatDuties_kW: {
      sensibleSolid_kW, latentFusion_kW, superheatLiquid_kW,
      reactionHeat_kW, theoreticalHeat_kW, requiredInput_kW, thermalLoss_kW
    },
    specificEnergy_kJ_kg: theoreticalHeat_kW / mass_kg_s,
    balances: {
      energyIn_kW: requiredInput_kW, energyOut_kW: theoreticalHeat_kW + thermalLoss_kW,
      error_kW: balanceError_kW, closed: balanceError_kW <= 1e-9 * Math.max(1, Math.abs(requiredInput_kW))
    },
    equationTrail: [
      `Q_solid = ${mass_kg_s} * ${effCpSolid.toFixed(4)} * (${(melted ? effTm : T_out_K).toFixed(2)} - ${T_in_K}) = ${sensibleSolid_kW.toFixed(3)} kW`,
      `Q_fus = ${melted ? `${mass_kg_s} * ${effHfus.toFixed(2)} = ${latentFusion_kW.toFixed(3)} kW` : '0 kW (below Tm)'}`,
      `Q_liquid = ${melted ? `${mass_kg_s} * ${effCpLiquid.toFixed(4)} * (${T_out_K} - ${effTm}) = ${superheatLiquid_kW.toFixed(3)} kW` : '0 kW'}`,
      `Q_total = ${theoreticalHeat_kW.toFixed(3)} kW -> Input = Q_total / ${furnaceEfficiency} = ${requiredInput_kW.toFixed(3)} kW (loss = ${thermalLoss_kW.toFixed(3)} kW)`
    ]
  };
}

// 6. Alloy composition formulation & rule-of-mixtures properties.
export function calculateAlloyComposition({ elements = [], targetMass_kg = 1000 } = {}) {
  if (!Array.isArray(elements) || elements.length === 0) {
    throw new RangeError('elements must be a non-empty array.');
  }
  assertPositive(targetMass_kg, 'targetMass_kg');

  const resolved = elements.map((el, idx) => {
    if (!el || typeof el !== 'object') throw new TypeError(`elements[${idx}] must be an object.`);
    const lookup = getMaterialComponent(el.name);
    const comp = lookup.found ? lookup.component : null;

    const rawWeight = el.massFraction ?? el.mass_kg;
    assertNonNegative(rawWeight, `elements[${idx}] (${el.name}) weight`);

    const rho = el.rho ?? comp?.rho;
    const Tm = el.Tm ?? comp?.Tm;
    const cp_J_kgK = el.cp_J_kgK ?? comp?.cp_J_kgK;
    const mw = el.mw ?? comp?.mw;

    assertPositive(rho, `${el.name}.rho`);
    assertPositive(Tm, `${el.name}.Tm`);
    assertPositive(cp_J_kgK, `${el.name}.cp_J_kgK`);
    assertPositive(mw, `${el.name}.mw`);

    return { key: lookup.found ? lookup.key : el.name, rawWeight, rho, Tm, cp_J_kgK, mw };
  });

  const weightSum = resolved.reduce((acc, el) => acc + el.rawWeight, 0);
  if (weightSum <= 0) throw new RangeError('Sum of element mass fractions or masses must be positive.');

  const normalized = resolved.map((el) => {
    const w = el.rawWeight / weightSum;
    return {
      element: el.key, massFraction: w, mass_kg: w * targetMass_kg,
      rho_kg_m3: el.rho, Tm_K: el.Tm, cp_J_kgK: el.cp_J_kgK, mw_g_mol: el.mw
    };
  });

  const mixtureDensity_kg_m3 = 1 / normalized.reduce((acc, el) => acc + el.massFraction / el.rho_kg_m3, 0);
  const weightedMeltingPoint_K = normalized.reduce((acc, el) => acc + el.massFraction * el.Tm_K, 0);
  const mixtureCp_J_kgK = normalized.reduce((acc, el) => acc + el.massFraction * el.cp_J_kgK, 0);
  const effectiveMW_g_mol = 1 / normalized.reduce((acc, el) => acc + el.massFraction / el.mw_g_mol, 0);

  const totalMassOut_kg = normalized.reduce((acc, el) => acc + el.mass_kg, 0);
  const massError_kg = Math.abs(targetMass_kg - totalMassOut_kg);
  const fractionError = Math.abs(1.0 - normalized.reduce((acc, el) => acc + el.massFraction, 0));

  return {
    targetMass_kg,
    inputWeightSum: weightSum,
    wasPreNormalized: Math.abs(weightSum - 1.0) <= 1e-4,
    elements: normalized,
    properties: {
      density_kg_m3: mixtureDensity_kg_m3,
      volume_m3: targetMass_kg / mixtureDensity_kg_m3,
      weightedMeltingPoint_K,
      cp_J_kgK: mixtureCp_J_kgK,
      effectiveMW_g_mol
    },
    balances: {
      targetMass_kg, summedMass_kg: totalMassOut_kg, error_kg: massError_kg,
      closed: massError_kg <= 1e-9 * Math.max(1, targetMass_kg) && fractionError <= 1e-9
    },
    equationTrail: [
      `Normalized ${normalized.length} elements (input sum = ${weightSum.toFixed(6)}) to targetMass = ${targetMass_kg} kg`,
      `rho_mix = 1 / sum(w_i / rho_i) = ${mixtureDensity_kg_m3.toFixed(2)} kg/m3`,
      `Tm_avg = sum(w_i * Tm_i) = ${weightedMeltingPoint_K.toFixed(2)} K, Cp_mix = ${mixtureCp_J_kgK.toFixed(2)} J/(kg*K)`
    ]
  };
}
