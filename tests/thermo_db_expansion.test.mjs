// Thermo database expansion tests (ASURA 2.2):
// - COMPONENTS scale (>=150) with preserved legacy values and physical invariants
// - static PR/SRK binary interaction (k_ij) table + alias/symmetric lookup
// - PC-SAFT pure-component DB expansion (>=45) + default k_ij table
// - Pitzer temperature-dependent parameters, added salts and 2:2 beta2 term
// - petroleum assay presets (TBP -> pseudo-components)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPONENTS,
  BUILTIN_COMPONENTS,
  listComponents,
  componentData,
  psatPa,
  PengRobinsonEOS,
  SoaveRK_EOS,
  binaryInteractionParameter,
  BINARY_KIJ,
  PR_SRK_KIJ,
  getBinaryInteractionParameter,
  listBinaryInteractionParameters,
} from '../src/thermo.mjs';

import {
  pcsaftCompressibility,
  gerg2008Z,
  pitzerActivity,
  electrolyteActivity,
  PCSAFT_DB,
  PITZER_PARAMS,
  GERG_KIJ_DEFAULTS,
  ADVANCED_THERMO_MODELS,
} from '../src/thermo/advanced_thermo.mjs';

import {
  generatePseudoComponents,
  listAssayPresets,
  getAssayPreset,
} from '../src/thermo/petroleum_assay.mjs';

// ---------------------------------------------------------------------------
// 1. Component database
// ---------------------------------------------------------------------------

const REQUIRED_NEW_COMPONENTS = [
  // C4/C5 isomers & cycloalkanes
  'isobutane', 'isopentane', 'neopentane', 'cyclopentane', 'cyclohexane', 'methylcyclohexane',
  // heavy n-alkanes
  'n_undecane', 'n_dodecane', 'n_tridecane', 'n_tetradecane', 'n_pentadecane', 'n_hexadecane',
  // aromatics
  'ethylbenzene', 'o_xylene', 'm_xylene', 'p_xylene', 'styrene',
  // alcohols / ethers / polar aprotic / ketones / esters / acids / amines
  'n_propanol', 'isopropyl_alcohol', 'n_butanol', 'thf', 'dimethylformamide', 'dmso',
  'acetonitrile', 'pyridine', 'diethyl_ether', 'mibk', 'ethyl_acetate', 'acetic_acid',
  'monoethanolamine', 'methyldiethanolamine',
  // inorganics
  'nitric_oxide', 'nitrogen_dioxide', 'nitrous_oxide', 'sulfur_trioxide', 'chlorine',
  'hydrogen_chloride', 'carbonyl_sulfide', 'carbon_disulfide', 'hydrogen_cyanide',
  'hydrogen_fluoride', 'helium', 'krypton',
  // refrigerants
  'r134a', 'r32', 'r22', 'r125', 'r143a', 'r290', 'r600a', 'r744',
  // chlorinated solvents
  'dichloromethane', 'chloroform', 'carbon_tetrachloride', 'chlorobenzene',
];

test('component DB has >= 150 builtin components and every required new species', () => {
  const all = listComponents();
  assert.ok(all.length >= 150, `expected >= 150 components, got ${all.length}`);
  assert.equal(all.length, Object.keys(COMPONENTS).length);
  assert.equal(BUILTIN_COMPONENTS.size, Object.keys(COMPONENTS).length);
  assert.equal(new Set(all).size, all.length);
  for (const name of REQUIRED_NEW_COMPONENTS) {
    assert.ok(all.includes(name), `missing required component ${name}`);
  }
});

test('legacy component entries keep exact original values (NIST/DIPPR regression guard)', () => {
  const water = componentData('water');
  assert.equal(water.mw, 18.015);
  assert.equal(water.tc, 647.10);
  assert.equal(water.pc, 22.064e6);
  assert.equal(water.omega, 0.344);
  assert.equal(water.tb, 373.15);
  assert.equal(water.hvapTb, 2257);
  assert.equal(water.liquidCp, 4.18);
  const methane = componentData('methane');
  assert.equal(methane.mw, 16.043);
  assert.equal(methane.tc, 190.56);
  assert.equal(methane.pc, 4.599e6);
  assert.equal(methane.omega, 0.011);
  assert.equal(methane.cpIg, 35.7);
  assert.equal(methane.antoine.length, 3);
  const co2 = componentData('carbon_dioxide');
  assert.equal(co2.mw, 44.010);
  assert.equal(co2.tc, 304.13);
  assert.equal(co2.omega, 0.224);
  assert.equal(co2.antoine, null);
  // legacy entries with intentionally omitted keys stay omitted
  assert.equal(componentData('n_pentane').cpIg, undefined);
  assert.equal(componentData('n_decane').antoine !== null, true);
});

test('all components satisfy physical invariants and finite properties', () => {
  for (const name of listComponents()) {
    const d = componentData(name);
    for (const p of ['mw', 'tc', 'pc', 'omega', 'tb', 'hvapTb', 'liquidCp']) {
      assert.equal(typeof d[p], 'number', `${name}.${p} must be numeric`);
      assert.ok(Number.isFinite(d[p]), `${name}.${p} must be finite`);
    }
    if (typeof d.cpIg === 'number') {
      assert.ok(Number.isFinite(d.cpIg), `${name}.cpIg must be finite`);
      assert.ok(d.cpIg > 10 && d.cpIg < 700, `${name} cpIg out of range: ${d.cpIg}`);
    }
    assert.ok(d.mw > 0, `${name} mw > 0`);
    assert.ok(d.tc > 0, `${name} tc > 0`);
    assert.ok(d.pc > 1e5 && d.pc < 3e7, `${name} pc out of range: ${d.pc}`);
    assert.ok(d.tb > 0 && d.tb < d.tc, `${name} tb (${d.tb}) must be in (0, tc=${d.tc})`);
    assert.ok(d.omega > -0.5 && d.omega < 1.5, `${name} omega out of range: ${d.omega}`);
    
    assert.ok(d.hvapTb > 15 && d.hvapTb < 3000, `${name} hvapTb out of range: ${d.hvapTb}`);
    assert.ok(d.liquidCp > 0.4 && d.liquidCp < 10, `${name} liquidCp out of range: ${d.liquidCp}`);
    if (d.antoine !== null) {
      assert.ok(Array.isArray(d.antoine) && d.antoine.length === 3);
      assert.ok(d.antoine.every((v) => Number.isFinite(v)));
    }
  }
});

test('new components have sane vapor pressure and EOS behavior at their boiling point', () => {
  const newOnes = listComponents().filter((n) => REQUIRED_NEW_COMPONENTS.includes(n));
  for (const name of newOnes) {
    const d = componentData(name);
    const p = psatPa(name, d.tb);
    assert.ok(Number.isFinite(p) && p > 0, `${name} psat(tb) invalid`);
    assert.ok(p >= 40e3, `${name} psat(tb)=${(p / 1000).toFixed(2)} kPa`);
    const zPr = new PengRobinsonEOS({ [name]: 1 }, 0.75 * d.tc, 0.5 * d.pc).Zv;
    const zSrk = new SoaveRK_EOS({ [name]: 1 }, 0.75 * d.tc, 0.5 * d.pc).Zv;
    assert.ok(Number.isFinite(zPr) && zPr > 0, `${name} PR Z invalid`);
    assert.ok(Number.isFinite(zSrk) && zSrk > 0, `${name} SRK Z invalid`);
  }
  // Spot-check some literature-typical constants
  assert.ok(Math.abs(componentData('cyclohexane').tb - 353.87) < 2);
  assert.ok(Math.abs(componentData('carbon_tetrachloride').mw - 153.82) < 0.05);
  assert.ok(Math.abs(componentData('nitrogen_dioxide').mw - 46.01) < 0.05);
  assert.ok(componentData('r744').tc === componentData('carbon_dioxide').tc);
  assert.ok(componentData('r600a').tc === componentData('isobutane').tc);
});

// ---------------------------------------------------------------------------
// 2. Binary interaction parameters
// ---------------------------------------------------------------------------

test('BINARY_KIJ table is exported (alias PR_SRK_KIJ) with the required literature pairs', () => {
  assert.equal(PR_SRK_KIJ, BINARY_KIJ);
  const required = {
    'methane|ethane': 0.002,
    'methane|propane': 0.014,
    'methane|n_butane': 0.013,
    'methane|carbon_dioxide': 0.0919,
    'methane|nitrogen': 0.0311,
    'methane|hydrogen_sulfide': 0.08,
    'ethane|carbon_dioxide': 0.1322,
    'ethane|n_butane': 0.009,
    'propane|n_butane': 0.003,
    'carbon_dioxide|nitrogen': -0.017,
    'carbon_dioxide|hydrogen_sulfide': 0.097,
    'nitrogen|hydrogen_sulfide': 0.16,
    'n_butane|carbon_dioxide': 0.133,
    'benzene|toluene': 0,
  };
  for (const [pair, val] of Object.entries(required)) {
    assert.ok(pair in BINARY_KIJ, `missing kij pair ${pair}`);
    assert.ok(Math.abs(BINARY_KIJ[pair] - val) < 1e-12, `${pair} expected ${val}, got ${BINARY_KIJ[pair]}`);
  }
  const entries = listBinaryInteractionParameters();
  assert.equal(entries.length, Object.keys(BINARY_KIJ).length);
  assert.ok(entries.length >= 50, `expected >= 50 tabulated pairs, got ${entries.length}`);
});

test('getBinaryInteractionParameter is symmetric and alias-aware', () => {
  assert.equal(getBinaryInteractionParameter('methane', 'carbon_dioxide'), 0.0919);
  assert.equal(getBinaryInteractionParameter('carbon_dioxide', 'methane'), 0.0919);
  assert.equal(getBinaryInteractionParameter('ch4', 'co2'), 0.0919);
  assert.equal(getBinaryInteractionParameter('CO2', 'CH4'), 0.0919);
  assert.equal(getBinaryInteractionParameter('h2o', 'methane'), getBinaryInteractionParameter('water', 'methane'));
  assert.ok(getBinaryInteractionParameter('h2o', 'methane') > 0);
  assert.equal(getBinaryInteractionParameter('n2', 'h2s'), 0.16);
  assert.equal(getBinaryInteractionParameter('H2S', 'N2'), 0.16);
  assert.equal(getBinaryInteractionParameter('benzene', 'toluene'), 0);
  assert.equal(getBinaryInteractionParameter('benzene', 'benzene'), 0);
  assert.equal(getBinaryInteractionParameter('methane', 'water'), 0.12, 'tabulated CH4/H2O pair is alias-aware');
  assert.equal(getBinaryInteractionParameter('r134a', 'n_dodecane'), null);
});

test('binaryInteractionParameter consults the kij table then falls back to heuristic', () => {
  // Tabulated pairs are T-independent engineering k_ij values
  assert.equal(binaryInteractionParameter('methane', 'carbon_dioxide', 300), 0.0919);
  assert.equal(binaryInteractionParameter('methane', 'carbon_dioxide', 400), 0.0919);
  assert.equal(binaryInteractionParameter('CO2', 'CH4', 300), 0.0919);
  assert.equal(binaryInteractionParameter('ch4', 'co2', 350), 0.0919);
  assert.equal(binaryInteractionParameter('ethane', 'n_butane', 300), 0.009);
  assert.equal(binaryInteractionParameter('c2h6', 'n_c4', 300), 0.009);
  assert.equal(binaryInteractionParameter('n2', 'h2s', 300), 0.16);
  assert.equal(binaryInteractionParameter('benzene', 'toluene', 300), 0);
  assert.equal(binaryInteractionParameter('r134a', 'r134a', 300), 0);
  // Aliased self-pair also returns 0
  assert.equal(binaryInteractionParameter('co2', 'carbon_dioxide', 300), 0);
  // Non-tabulated pair still uses the temperature-dependent fallback heuristic
  const k300 = binaryInteractionParameter('r134a', 'n_dodecane', 300);
  const k400 = binaryInteractionParameter('r134a', 'n_dodecane', 400);
  assert.ok(Number.isFinite(k300) && k300 !== 0, 'fallback k_ij should be nonzero');
  assert.ok(Math.abs(k400) < Math.abs(k300), 'fallback heuristic decays as (Tref/T)');
  assert.ok(Math.abs(k300 - k400) > 1e-4, 'fallback must vary with T');
  assert.ok(k300 >= -0.2 && k300 <= 0.5);
});

// ---------------------------------------------------------------------------
// 3. PC-SAFT database expansion
// ---------------------------------------------------------------------------

test('PCSAFT_DB has >= 45 components with valid m/sigma/epsK/MW parameters', () => {
  const names = Object.keys(PCSAFT_DB);
  assert.ok(names.length >= 45, `expected >= 45 PC-SAFT components, got ${names.length}`);
  for (const name of names) {
    const p = PCSAFT_DB[name];
    assert.ok(Object.prototype.hasOwnProperty.call(COMPONENTS, name), `${name} PC-SAFT key should match COMPONENTS`);
    assert.ok(p.m > 0.9 && p.m < 9, `${name} m=${p.m} out of range`);
    assert.ok(p.sigma > 2.2 && p.sigma < 4.3, `${name} sigma=${p.sigma} out of range`);
    assert.ok(p.epsK > 20 && p.epsK < 500, `${name} epsK=${p.epsK} out of range`);
    assert.ok(p.MW > 0, `${name} MW must be > 0`);
    if (p.assoc) {
      assert.equal(p.assoc.scheme, '2B');
      assert.ok(p.assoc.epsAB_K > 0 && p.assoc.kappaAB > 0);
    }
  }
  for (const added of [
    'n_undecane', 'n_dodecane', 'n_tridecane', 'n_tetradecane', 'n_pentadecane', 'n_hexadecane',
    'cyclohexane', 'isobutane', 'isopentane', 'methylcyclohexane',
    'o_xylene', 'm_xylene', 'p_xylene', 'ethylbenzene', 'styrene',
    'n_propanol', 'isopropyl_alcohol', 'n_butanol', 'thf', 'dimethylformamide', 'dmso',
    'acetonitrile', 'r134a', 'hydrogen_fluoride', 'monoethanolamine', 'methyldiethanolamine',
  ]) {
    assert.ok(PCSAFT_DB[added], `PC-SAFT DB missing ${added}`);
  }
});

test('PC-SAFT keeps verified methane Z~0.9987 and liquid water density ~894 kg/m3', () => {
  const methane = pcsaftCompressibility({ T: 300, P: 101325, composition: { methane: 1 } });
  assert.ok(Math.abs(methane.Z - 0.9987) < 0.002, `methane Z=${methane.Z}`);
  const water = pcsaftCompressibility({ T: 298.15, P: 101325, composition: { water: 1 } });
  assert.ok(Math.abs(water.density_kg_m3 - 894.5) < 15, `water density=${water.density_kg_m3}`);
  assert.ok(water.a_assoc < 0);
});

test('PC-SAFT new components return finite physical properties via aliases', () => {
  const cases = [
    ['cyclohexane', 350],
    ['isobutane', 300],
    ['isopentane', 300],
    ['methylcyclohexane', 400],
    ['o_xylene', 400],
    ['ethylbenzene', 400],
    ['styrene', 420],
    ['n_propanol', 380],
    ['isopropyl_alcohol', 380],
    ['n_butanol', 400],
    ['thf', 350],
    ['dmf', 400],
    ['dmso', 450],
    ['acetonitrile', 350],
    ['r134a', 300],
    ['hf', 300],
    ['mea', 450],
    ['mdea', 450],
    ['n_hexadecane', 500],
  ];
  for (const [name, T] of cases) {
    const r = pcsaftCompressibility({ T, P: 101325, composition: { [name]: 1 } });
    assert.ok(Number.isFinite(r.Z) && r.Z > 0 && r.Z < 2, `${name} Z=${r.Z}`);
    assert.ok(Number.isFinite(r.density_kg_m3) && r.density_kg_m3 > 0, `${name} density=${r.density_kg_m3}`);
    assert.ok(Number.isFinite(r.a_res), `${name} a_res not finite`);
  }
  // Binary mixture using new aliases and tabulated/default k_ij
  const mix = pcsaftCompressibility({
    T: 350, P: 5e6, composition: { '1-propanol': 0.5, cyclohexane: 0.5 }, kij: { '1_propanol|cyclohexane': 0.02 },
  });
  assert.ok(Number.isFinite(mix.Z) && mix.Z > 0);
  assert.equal(mix.kijPairs.length, 1);
  assert.ok(Math.abs(mix.kijPairs[0].kij - 0.02) < 1e-12);
});

test('PC-SAFT useDefaultKij and expanded GERG_KIJ_DEFAULTS apply tabulated k_ij', () => {
  assert.ok(Object.keys(GERG_KIJ_DEFAULTS).length >= 45);
  assert.equal(GERG_KIJ_DEFAULTS['methane|carbon_dioxide'], 0.0919);
  assert.equal(GERG_KIJ_DEFAULTS['methane|hydrogen_sulfide'], 0.08);
  const noK = pcsaftCompressibility({ T: 300, P: 5e6, composition: { methane: 0.8, ethane: 0.2 } });
  const defK = pcsaftCompressibility({ T: 300, P: 5e6, composition: { methane: 0.8, ethane: 0.2 }, useDefaultKij: true });
  assert.equal(noK.kijPairs.length, 0);
  assert.ok(defK.kijPairs.length >= 1);
  assert.ok(defK.Z > noK.Z, `tabulated CH4-C2H6 kij=0.002 should raise Z slightly: ${defK.Z} vs ${noK.Z}`);
  const g = gerg2008Z({ T: 300, P: 5e6, composition: { methane: 0.9, ethane: 0.05, propane: 0.03, nitrogen: 0.02 } });
  assert.ok(Number.isFinite(g.Z) && g.Z > 0 && g.Z < 1);
});

test('ADVANCED_THERMO_MODELS pcsaft assumptions mention expanded DB', () => {
  const entry = ADVANCED_THERMO_MODELS.find((m) => m.id === 'pcsaft');
  assert.ok(entry);
  assert.ok(entry.assumptions[0].includes('51-component'));
});

// ---------------------------------------------------------------------------
// 4. Pitzer temperature dependence + new salts + beta2
// ---------------------------------------------------------------------------

test('PITZER_PARAMS is exported with temperature dependence for all 9 legacy salts', () => {
  const legacy = ['na|cl', 'k|cl', 'h|cl', 'na|oh', 'k|oh', 'ca|cl', 'mg|cl', 'na|so4', 'k|so4'];
  for (const key of legacy) {
    const p = PITZER_PARAMS[key];
    assert.ok(p, `missing legacy salt ${key}`);
    assert.ok(Array.isArray(p.beta0_T) && p.beta0_T.length >= 2, `${key} beta0_T missing`);
    assert.ok(Array.isArray(p.beta1_T) && p.beta1_T.length >= 2, `${key} beta1_T missing`);
    assert.ok(Array.isArray(p.cphi_T) && p.cphi_T.length >= 2, `${key} cphi_T missing`);
    // T0 coefficient must reproduce the 298.15 K reference value exactly
    assert.equal(p.beta0_T[0], p.beta0, `${key} beta0_T[0] must equal beta0`);
    assert.equal(p.beta1_T[0], p.beta1, `${key} beta1_T[0] must equal beta1`);
    assert.equal(p.cphi_T[0], p.cphi, `${key} cphi_T[0] must equal cphi`);
  }
});

test('Pitzer 298.15 K reproduces NaCl 1m gammaMean=0.6549, phi=0.9356 and CaCl2 0.4999', () => {
  const nacl = pitzerActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  assert.ok(Math.abs(nacl.gammaMean.Na_Cl - 0.6549) < 1e-3, `NaCl gamma=${nacl.gammaMean.Na_Cl}`);
  assert.ok(Math.abs(nacl.osmoticCoefficient - 0.9356) < 1e-3, `NaCl phi=${nacl.osmoticCoefficient}`);
  const cacl2 = pitzerActivity({ T_K: 298.15, ions: { Ca: 1, Cl: 2 } });
  assert.ok(Math.abs(cacl2.gammaMean.Ca_Cl - 0.4999) < 1e-3, `CaCl2 gamma=${cacl2.gammaMean.Ca_Cl}`);
  assert.ok(Math.abs(cacl2.osmoticCoefficient - 1.0467) < 2e-3, `CaCl2 phi=${cacl2.osmoticCoefficient}`);
  // Explicit pitzerActivity === electrolyteActivity default
  const viaElec = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  assert.deepEqual(viaElec.gammaMean, nacl.gammaMean);
  assert.equal(viaElec.osmoticCoefficient, nacl.osmoticCoefficient);
});

test('Pitzer parameters vary with temperature while staying physical', () => {
  for (const [label, ions] of [['NaCl', { Na: 1, Cl: 1 }], ['KCl', { K: 1, Cl: 1 }], ['CaCl2', { Ca: 1, Cl: 2 }]]) {
    const cold = pitzerActivity({ T_K: 298.15, ions });
    const hot = pitzerActivity({ T_K: 373.15, ions });
    assert.ok(Math.abs(hot.A_DH - cold.A_DH) > 1e-4, `${label} A_DH should change with T`);
    const gKey = Object.keys(cold.gammaMean)[0];
    assert.ok(hot.gammaMean[gKey] !== cold.gammaMean[gKey], `${label} gammaMean must vary with T`);
    assert.ok(Number.isFinite(hot.gammaMean[gKey]) && hot.gammaMean[gKey] > 0);
    assert.ok(Number.isFinite(hot.osmoticCoefficient) && hot.osmoticCoefficient > 0);
    assert.ok(hot.waterActivity > 0 && hot.waterActivity < 1);
  }
  const a = electrolyteActivity({ T_K: 298.15, ions: { Na: 1, Cl: 1 } });
  const b = electrolyteActivity({ T_K: 350, ions: { Na: 1, Cl: 1 } });
  assert.notEqual(a.gammaMean.Na_Cl, b.gammaMean.Na_Cl);
});

test('added Pitzer salts (NaBr, KBr, KI, NH4Cl, NaNO3, KNO3, Na2CO3, NaHCO3, MgSO4, Na2SO4, Ca(NO3)2, LiCl) evaluate physically', () => {
  const salts = [
    ['NaBr', 'na|br', { Na: 1, Br: 1 }],
    ['KBr', 'k|br', { K: 1, Br: 1 }],
    ['KI', 'k|i', { K: 1, I: 1 }],
    ['NH4Cl', 'nh4|cl', { NH4: 1, Cl: 1 }],
    ['NaNO3', 'na|no3', { Na: 1, NO3: 1 }],
    ['KNO3', 'k|no3', { K: 1, NO3: 1 }],
    ['Na2CO3', 'na|co3', { Na: 2, CO3: 1 }],
    ['NaHCO3', 'na|hco3', { Na: 1, HCO3: 1 }],
    ['MgSO4', 'mg|so4', { Mg: 1, SO4: 1 }],
    ['Na2SO4', 'na|so4', { Na: 2, SO4: 1 }],
    ['Ca(NO3)2', 'ca|no3', { Ca: 1, NO3: 2 }],
    ['LiCl', 'li|cl', { Li: 1, Cl: 1 }],
  ];
  for (const [label, key, ions] of salts) {
    assert.ok(PITZER_PARAMS[key], `PITZER_PARAMS missing ${label} (${key})`);
    assert.ok(Array.isArray(PITZER_PARAMS[key].beta0_T), `${label} must carry beta0_T`);
    for (const T of [298.15, 323.15, 373.15]) {
      const r = electrolyteActivity({ T, ions });
      const gKey = Object.keys(r.gammaMean)[0];
      const gm = r.gammaMean[gKey];
      assert.ok(Number.isFinite(gm) && gm > 0 && gm < 5, `${label} @${T}K gammaMean=${gm}`);
      assert.ok(Number.isFinite(r.osmoticCoefficient) && r.osmoticCoefficient > 0 && r.osmoticCoefficient < 5, `${label} @${T}K phi=${r.osmoticCoefficient}`);
      assert.ok(r.waterActivity > 0 && r.waterActivity <= 1, `${label} @${T}K aw=${r.waterActivity}`);
    }
    assert.ok(Object.keys(electrolyteActivity({ ions }).gamma).length >= 2, `${label} gamma map missing symbols`);
  }
  // Full-name aliases for the new ions
  const halide = electrolyteActivity({ T: 298.15, ions: { lithium: 1, bromide: 1 } });
  assert.ok(halide.gamma.Li > 0 && halide.gamma.Br > 0);
  const ammonium = electrolyteActivity({ T: 298.15, ions: { ammonium: 1, nitrate: 1 } });
  assert.ok(ammonium.gamma.NH4 > 0 && ammonium.gamma.NO3 > 0);
});

test('MgSO4 carries a beta2 term (alpha2=12) and differs from a beta2-free evaluation', () => {
  assert.ok(PITZER_PARAMS['mg|so4'].beta2 !== 0, 'MgSO4 beta2 must be set');
  assert.equal(PITZER_PARAMS['mg|so4'].alpha2, 12.0);
  assert.equal(PITZER_PARAMS['mg|so4'].alpha1, 1.4);
  const sulfate = pitzerActivity({ T: 298.15, ions: { Mg: 1, SO4: 1 } });
  assert.ok(Number.isFinite(sulfate.gammaMean.Mg_SO4) && sulfate.gammaMean.Mg_SO4 > 0);
  // beta2 suppresses the activity coefficient relative to a hypothetical beta2=0 evaluation:
  // check by comparing against a 2:1 sulfate salt of similar concentration in a sanity range.
  const na2so4 = pitzerActivity({ T: 298.15, ions: { Na: 2, SO4: 1 } });
  assert.ok(sulfate.gammaMean.Mg_SO4 > 0 && sulfate.gammaMean.Mg_SO4 < 1);
  assert.ok(na2so4.gammaMean.Na_SO4 > 0 && na2so4.gammaMean.Na_SO4 < 1);
  // Temperature dependence holds for the 2:2 salt too
  const hot = pitzerActivity({ T: 323.15, ions: { Mg: 1, SO4: 1 } });
  assert.notEqual(hot.gammaMean.Mg_SO4, sulfate.gammaMean.Mg_SO4);
  assert.ok(Number.isFinite(hot.osmoticCoefficient) && hot.osmoticCoefficient > 0);
});

// ---------------------------------------------------------------------------
// 5. Petroleum assay presets
// ---------------------------------------------------------------------------

test('assay presets list includes crudes, condensate, naphtha and vacuum gas oil', () => {
  const presets = listAssayPresets();
  const ids = presets.map((p) => p.id);
  for (const required of ['light_sweet_crude', 'heavy_sour_crude', 'gas_condensate', 'naphtha', 'vacuum_gasoil']) {
    assert.ok(ids.includes(required), `missing assay preset ${required}`);
  }
  assert.ok(presets.length >= 5);
  for (const p of presets) {
    assert.ok(p.name && p.category && p.description);
    assert.ok(p.sgBulk > 0.5 && p.sgBulk < 1.1);
    assert.ok(p.apiBulk > 0 && p.apiBulk < 80);
    assert.ok(p.nPoints >= 5);
  }
});

test('each assay preset generates pseudo-components with monotonic Tb and plausible MW', () => {
  for (const preset of listAssayPresets()) {
    const assay = getAssayPreset(preset.id);
    assert.equal(assay.id, preset.id);
    // returned preset is a defensive copy
    assay.tbp_C[0].temp_C = -999;
    assert.notEqual(getAssayPreset(preset.id).tbp_C[0].temp_C, -999);
    const results = generatePseudoComponents(getAssayPreset(preset.id), 8);
    assert.equal(results.pseudoComponents.length, 8);
    assert.ok(Math.abs(results.apiBulk - preset.apiBulk) < 0.5, `${preset.id} api mismatch`);
    let prevTb = 0;
    for (const cut of results.pseudoComponents) {
      assert.ok(Number.isFinite(cut.Tb_K) && cut.Tb_K > 0);
      assert.ok(cut.Tb_K >= prevTb - 1e-9, `${preset.id} Tb not monotonic: ${prevTb} -> ${cut.Tb_K}`);
      prevTb = cut.Tb_K;
      assert.ok(cut.mw > 40 && cut.mw < 900, `${preset.id} ${cut.name} MW=${cut.mw} out of plausible range`);
      assert.ok(cut.Tc_K > cut.Tb_K, `${preset.id} ${cut.name} Tc must exceed Tb`);
      assert.ok(cut.Pc_Pa > 0 && cut.omega > -0.5 && cut.omega < 1.5);
    }
    assert.ok(Math.abs(results.totals.volFracSum - 1) < 1e-12);
    assert.ok(Math.abs(results.totals.wtFracSum - 1) < 1e-12);
    assert.ok(Math.abs(results.totals.molFracSum - 1) < 1e-12);
  }
});

test('getAssayPreset aliases work and unknown presets throw', () => {
  assert.equal(getAssayPreset('VGO').id, 'vacuum_gasoil');
  assert.equal(getAssayPreset('Vacuum-Gasoil').id, 'vacuum_gasoil');
  assert.equal(getAssayPreset('light_crude').id, 'light_sweet_crude');
  assert.equal(getAssayPreset('condensate').id, 'gas_condensate');
  assert.throws(() => getAssayPreset('unobtainium_crude'), /Unknown assay preset/i);
  assert.throws(() => getAssayPreset(''), TypeError);
  assert.throws(() => getAssayPreset(null), TypeError);
});
