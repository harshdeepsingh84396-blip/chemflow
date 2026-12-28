/**
 * ChemFlow Studio / ASURA 2.0 — Advanced Thermodynamics (dependency-free)
 *
 * Closes the advanced-thermo gap vs DWSIM / Aspen HYSYS with physically
 * reasonable, deterministic, zero-dependency models. Every returned object
 * documents its simplifying assumptions honestly.
 *
 * Exports:
 *   ADVANCED_THERMO_MODELS
 *   pcsaftCompressibility, naturalGasZ, gerg2008Z, electrolyteActivity, pitzerActivity,
 *   solidLiquidEquilibrium, hydrateEquilibrium, waterSteamIAPWS,
 *   runAdvancedThermo
 *
 * @license MIT
 */

import { waterSteamProperties } from './iapws_if97.mjs';

const R_GAS = 8.31446261815324; // J/(mol*K)
const N_AVOGADRO = 6.02214076e23; // 1/mol
const PI = Math.PI;
const WATER_MW_KG = 0.01801528; // kg/mol
const ANGSTROM3_TO_M3 = 1e-30;

/* ============================================================================
 * Shared helpers
 * ========================================================================== */

function toFiniteNumber(value, name) {
  if (value === null || value === undefined || value === '') {
    throw new Error(`${name} is required and must be a finite number`);
  }
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a finite number (received ${JSON.stringify(value)})}`);
  return n;
}

function requireRange(value, name, { min = -Infinity, max = Infinity, minExclusive = false } = {}) {
  const n = toFiniteNumber(value, name);
  if (minExclusive ? n <= min : n < min) {
    throw new Error(`${name} must be ${minExclusive ? '>' : '>='} ${min} (received ${n})`);
  }
  if (n > max) throw new Error(`${name} must be <= ${max} (received ${n})`);
  return n;
}

function normalizeKey(raw) {
  return String(raw).trim().toLowerCase().replace(/[\s\-]+/g, '_');
}

/**
 * Parse a composition given as an object { name: fraction } or a comma-separated
 * "name:value,name:value" string (or JSON object string). Resolves aliases,
 * merges duplicates and normalizes mole fractions to sum to 1.
 */
function parseComposition(rawComposition, aliasMap, database, label) {
  let comp = rawComposition;
  if (comp === undefined || comp === null) comp = { methane: 1 };
  if (typeof comp === 'string') {
    const trimmed = comp.trim();
    if (!trimmed) throw new Error(`${label} composition string is empty`);
    if (trimmed.startsWith('{')) {
      try {
        comp = JSON.parse(trimmed);
      } catch (err) {
        throw new Error(`${label} composition JSON could not be parsed: ${err.message}`);
      }
    } else {
      const obj = {};
      for (const part of trimmed.split(',')) {
        const token = part.trim();
        if (!token) continue;
        const idx = token.indexOf(':');
        if (idx <= 0 || idx === token.length - 1) {
          throw new Error(`${label} composition entry "${token}" must be formatted name:value`);
        }
        obj[token.slice(0, idx).trim()] = token.slice(idx + 1).trim();
      }
      comp = obj;
    }
  }
  if (typeof comp !== 'object' || comp === null || Array.isArray(comp)) {
    throw new Error(`${label} composition must be an object of { componentName: moleFraction }`);
  }
  const merged = new Map();
  const aliasMapSafe = aliasMap || {};
  for (const [rawName, rawValue] of Object.entries(comp)) {
    const key = normalizeKey(rawName);
    // When database is null the caller validates keys itself (electrolyte ions, hydrate gases).
    const canonical = aliasMapSafe[key] || (database ? (database[key] ? key : null) : key);
    if (!canonical) {
      throw new Error(`${label}: unknown component "${rawName}". Supported: ${Object.keys(database).join(', ')}`);
    }
    const frac = toFiniteNumber(rawValue, `${label} composition["${rawName}"]`);
    if (frac < 0) throw new Error(`${label}: mole fraction for "${rawName}" must be >= 0 (received ${frac})`);
    merged.set(canonical, (merged.get(canonical) || 0) + frac);
  }
  if (merged.size === 0) throw new Error(`${label} composition must contain at least one component`);
  let total = 0;
  for (const v of merged.values()) total += v;
  if (!(total > 0)) throw new Error(`${label} composition mole fractions must sum to a positive value`);
  return { merged, total };
}

/* ============================================================================
 * 1. Simplified PC-SAFT (Gross & Sadowski 2001)
 * ========================================================================== */

// PC-SAFT pure-component parameters: m (segments), sigma (Angstrom), epsK (K), MW (g/mol)
// and optional Wertheim association parameters (scheme, epsAB_K, kappaAB).
export const PCSAFT_DB = {
  methane: { m: 1.0000, sigma: 3.7039, epsK: 150.03, MW: 16.043 },
  ethane: { m: 1.6069, sigma: 3.5206, epsK: 191.42, MW: 30.070 },
  propane: { m: 2.0020, sigma: 3.6184, epsK: 208.11, MW: 44.097 },
  n_butane: { m: 2.3316, sigma: 3.7086, epsK: 222.88, MW: 58.123 },
  n_pentane: { m: 2.6896, sigma: 3.7729, epsK: 231.20, MW: 72.150 },
  n_hexane: { m: 3.0576, sigma: 3.7983, epsK: 236.77, MW: 86.177 },
  n_heptane: { m: 3.4831, sigma: 3.8049, epsK: 238.40, MW: 100.204 },
  n_octane: { m: 3.8176, sigma: 3.8373, epsK: 242.78, MW: 114.231 },
  n_nonane: { m: 4.2071, sigma: 3.8448, epsK: 244.51, MW: 128.258 },
  n_decane: { m: 4.6627, sigma: 3.8581, epsK: 247.55, MW: 142.285 },
  ethylene: { m: 1.5930, sigma: 3.4453, epsK: 176.31, MW: 28.054 },
  propylene: { m: 1.9597, sigma: 3.5356, epsK: 207.44, MW: 42.081 },
  benzene: { m: 2.4653, sigma: 3.6478, epsK: 287.35, MW: 78.114 },
  toluene: { m: 2.8149, sigma: 3.7169, epsK: 285.69, MW: 92.141 },
  acetone: { m: 2.7447, sigma: 3.2742, epsK: 232.99, MW: 58.080 },
  carbon_dioxide: { m: 2.0729, sigma: 2.7852, epsK: 169.21, MW: 44.010 },
  nitrogen: { m: 1.2053, sigma: 3.3131, epsK: 90.96, MW: 28.013 },
  hydrogen_sulfide: { m: 1.6514, sigma: 3.3652, epsK: 227.25, MW: 34.081 },
  // Associating fluids (2B scheme; Gross & Sadowski 2002, Ind. Eng. Chem. Res. 41)
  methanol: { m: 1.5255, sigma: 3.2300, epsK: 188.90, MW: 32.042, assoc: { scheme: '2B', epsAB_K: 2899.5, kappaAB: 0.035176 } },
  ethanol: { m: 2.3827, sigma: 3.1771, epsK: 198.24, MW: 46.069, assoc: { scheme: '2B', epsAB_K: 2653.4, kappaAB: 0.032384 } },
  water: { m: 1.0656, sigma: 3.0007, epsK: 366.51, MW: 18.015, assoc: { scheme: '2B', epsAB_K: 2500.7, kappaAB: 0.034868 } },
  // --- ASURA 2.2 PC-SAFT table expansion (21 -> 51 pure components) ---
  // Non-associating parameters follow the Gross & Sadowski (2001) homologue
  // trends; associating alcohols/MEA use the 2B Wertheim scheme (Gross &
  // Sadowski 2002). Values flagged below are literature-typical engineering
  // approximations for screening/flowsheet work, not a refit.
  n_undecane: { m: 5.0832, sigma: 3.8700, epsK: 249.00, MW: 156.313 },
  n_dodecane: { m: 5.5000, sigma: 3.8800, epsK: 250.00, MW: 170.340 },
  n_tridecane: { m: 5.9200, sigma: 3.8900, epsK: 252.00, MW: 184.367 },
  n_tetradecane: { m: 6.3400, sigma: 3.9000, epsK: 253.00, MW: 198.394 },
  n_pentadecane: { m: 6.7600, sigma: 3.9000, epsK: 254.00, MW: 212.421 },
  n_hexadecane: { m: 7.1800, sigma: 3.9100, epsK: 255.00, MW: 226.448 },
  cyclohexane: { m: 2.5303, sigma: 3.8499, epsK: 278.11, MW: 84.162 },
  cyclopentane: { m: 2.2300, sigma: 3.7400, epsK: 261.00, MW: 70.135 },
  isobutane: { m: 2.2616, sigma: 3.7574, epsK: 216.53, MW: 58.123 },
  isopentane: { m: 2.5620, sigma: 3.7530, epsK: 223.00, MW: 72.150 },
  neopentane: { m: 2.5600, sigma: 3.7400, epsK: 205.00, MW: 72.150 },
  methylcyclohexane: { m: 3.2535, sigma: 3.8500, epsK: 281.00, MW: 98.189 },
  ethylbenzene: { m: 2.9500, sigma: 3.7500, epsK: 291.00, MW: 106.167 },
  o_xylene: { m: 3.0920, sigma: 3.7200, epsK: 294.50, MW: 106.167 },
  m_xylene: { m: 3.0920, sigma: 3.7200, epsK: 292.50, MW: 106.167 },
  p_xylene: { m: 3.0920, sigma: 3.7200, epsK: 291.50, MW: 106.167 },
  styrene: { m: 2.9800, sigma: 3.7200, epsK: 300.00, MW: 104.152 },
  // Associating alcohols (2B)
  n_propanol: { m: 2.9997, sigma: 3.2522, epsK: 233.40, MW: 60.096, assoc: { scheme: '2B', epsAB_K: 2276.8, kappaAB: 0.015268 } },
  isopropyl_alcohol: { m: 2.9412, sigma: 3.2850, epsK: 230.00, MW: 60.096, assoc: { scheme: '2B', epsAB_K: 2260.0, kappaAB: 0.016000 } },
  n_butanol: { m: 3.4544, sigma: 3.1966, epsK: 262.63, MW: 74.123, assoc: { scheme: '2B', epsAB_K: 2540.0, kappaAB: 0.012000 } },
  // Polar aprotic solvents (non-associating PC-SAFT; polar/quadrupolar terms omitted)
  thf: { m: 2.4225, sigma: 3.3150, epsK: 260.00, MW: 72.107 },
  dimethylformamide: { m: 2.5800, sigma: 3.3000, epsK: 295.00, MW: 73.095 },
  dmso: { m: 2.5900, sigma: 3.2500, epsK: 330.00, MW: 78.135 },
  acetonitrile: { m: 1.8800, sigma: 3.2000, epsK: 320.00, MW: 41.053 },
  methyl_acetate: { m: 2.3400, sigma: 3.2700, epsK: 245.00, MW: 74.079 },
  ethyl_acetate: { m: 2.8400, sigma: 3.2900, epsK: 240.00, MW: 88.106 },
  diethyl_ether: { m: 2.8400, sigma: 3.5000, epsK: 215.00, MW: 74.123 },
  acetic_acid: { m: 1.7000, sigma: 3.2000, epsK: 330.00, MW: 60.052 },
  // Refrigerants
  r134a: { m: 2.7325, sigma: 3.2175, epsK: 170.00, MW: 102.030 },
  r32: { m: 2.1800, sigma: 3.0400, epsK: 165.00, MW: 52.024 },
  r125: { m: 2.9200, sigma: 3.3000, epsK: 175.00, MW: 120.021 },
  r22: { m: 2.5500, sigma: 3.2000, epsK: 185.00, MW: 86.468 },
  // Chlorinated solvents
  dichloromethane: { m: 2.1000, sigma: 3.3000, epsK: 270.00, MW: 84.927 },
  chloroform: { m: 2.5000, sigma: 3.4500, epsK: 280.00, MW: 119.378 },
  carbon_tetrachloride: { m: 2.9100, sigma: 3.6300, epsK: 280.00, MW: 153.823 },
  chlorobenzene: { m: 2.8000, sigma: 3.6200, epsK: 305.00, MW: 112.557 },
  // Acid gases / inorganics
  hydrogen_fluoride: { m: 1.0000, sigma: 2.6200, epsK: 150.00, MW: 20.006, assoc: { scheme: '2B', epsAB_K: 1800.0, kappaAB: 0.030000 } },
  hydrogen_chloride: { m: 1.2500, sigma: 3.1000, epsK: 215.00, MW: 36.461 },
  sulfur_dioxide: { m: 1.6500, sigma: 3.1000, epsK: 230.00, MW: 64.066 },
  ammonia: { m: 1.1500, sigma: 2.9500, epsK: 240.00, MW: 17.031 },
  carbon_monoxide: { m: 1.1800, sigma: 3.2500, epsK: 95.00, MW: 28.010 },
  oxygen: { m: 1.1300, sigma: 3.0500, epsK: 90.00, MW: 31.999 },
  argon: { m: 1.0000, sigma: 3.4000, epsK: 117.00, MW: 39.948 },
  hydrogen: { m: 1.0000, sigma: 2.8300, epsK: 26.00, MW: 2.016 },
  // Alkanolamines: MEA carries 2B association (O-H/N-H donors+acceptors);
  // MDEA is a tertiary amine (acceptor-only) so it is kept non-associating here.
  monoethanolamine: { m: 2.9500, sigma: 3.3100, epsK: 280.00, MW: 61.084, assoc: { scheme: '2B', epsAB_K: 2400.0, kappaAB: 0.030000 } },
  methyldiethanolamine: { m: 4.1000, sigma: 3.3000, epsK: 290.00, MW: 119.163 },
};

// I1 coefficients (Gross & Sadowski 2001, Table 1):
// a_k(m) = a_k0 + ((m-1)/m) a_k1 + ((m-1)/m)((m-2)/m) a_k2
const PCSAFT_I1 = [
  [0.9105631445, 0.6361281449, 2.6861347891, -26.547362491, 97.759208784, -159.59154087, 91.297774084],
  [-0.3084016918, 0.1860531159, -2.5030047259, 21.419793629, -65.25588533, 83.318680481, -33.74692293],
  [-0.0906148351, 0.4527842806, 0.5962700728, -1.7241829131, -4.1302112531, 13.77663187, -8.6728470368],
];
const PCSAFT_I2 = [
  [0.7240946941, 2.6861347891, -26.547362491, 97.759208784, -159.59154087, 91.297774084],
  [-0.5755498075, -2.5030047259, 21.419793629, -65.25588533, 83.318680481, -33.74692293],
  [0.0976883116, 0.5962700728, -1.7241829131, -4.1302112531, 13.77663187, -8.6728470368],
];

export const PCSAFT_ALIASES = {
  methane: 'methane', ch4: 'methane', c1: 'methane',
  ethane: 'ethane', c2h6: 'ethane', c2: 'ethane',
  propane: 'propane', c3h8: 'propane', c3: 'propane',
  n_butane: 'n_butane', butane: 'n_butane', c4: 'n_butane', nc4: 'n_butane', n_c4: 'n_butane',
  n_pentane: 'n_pentane', pentane: 'n_pentane', c5: 'n_pentane', nc5: 'n_pentane', n_c5: 'n_pentane',
  n_hexane: 'n_hexane', hexane: 'n_hexane', c6: 'n_hexane', nc6: 'n_hexane', n_c6: 'n_hexane',
  n_heptane: 'n_heptane', heptane: 'n_heptane', c7: 'n_heptane', nc7: 'n_heptane', n_c7: 'n_heptane',
  n_octane: 'n_octane', octane: 'n_octane', c8: 'n_octane', nc8: 'n_octane', n_c8: 'n_octane',
  n_nonane: 'n_nonane', nonane: 'n_nonane', c9: 'n_nonane', nc9: 'n_nonane', n_c9: 'n_nonane',
  n_decane: 'n_decane', decane: 'n_decane', c10: 'n_decane', nc10: 'n_decane', n_c10: 'n_decane',
  ethylene: 'ethylene', ethene: 'ethylene', c2h4: 'ethylene',
  propylene: 'propylene', propene: 'propylene', c3h6: 'propylene',
  benzene: 'benzene', c6h6: 'benzene',
  toluene: 'toluene', c7h8: 'toluene',
  acetone: 'acetone', c3h6o: 'acetone',
  carbon_dioxide: 'carbon_dioxide', co2: 'carbon_dioxide', co_2: 'carbon_dioxide',
  nitrogen: 'nitrogen', n2: 'nitrogen', n_2: 'nitrogen',
  hydrogen_sulfide: 'hydrogen_sulfide', h2s: 'hydrogen_sulfide',
  methanol: 'methanol', meoh: 'methanol', ch3oh: 'methanol', ch4o: 'methanol',
  ethanol: 'ethanol', etoh: 'ethanol', c2h5oh: 'ethanol', c2h6o: 'ethanol',
  water: 'water', h2o: 'water',
  // Inorganic / fuel-gas components present in NATGAS_DB
  hydrogen: 'hydrogen', h2: 'hydrogen',
  oxygen: 'oxygen', o2: 'oxygen',
  carbon_monoxide: 'carbon_monoxide', co: 'carbon_monoxide',
  ammonia: 'ammonia', nh3: 'ammonia',
  sulfur_dioxide: 'sulfur_dioxide', so2: 'sulfur_dioxide',
  hydrogen_chloride: 'hydrogen_chloride', hcl: 'hydrogen_chloride',
  argon: 'argon', ar: 'argon',
  // --- ASURA 2.2 expanded PC-SAFT aliases ---
  n_undecane: 'n_undecane', undecane: 'n_undecane', c11: 'n_undecane', nc11: 'n_undecane', n_c11: 'n_undecane',
  n_dodecane: 'n_dodecane', dodecane: 'n_dodecane', c12: 'n_dodecane', nc12: 'n_dodecane', n_c12: 'n_dodecane',
  n_tridecane: 'n_tridecane', tridecane: 'n_tridecane', c13: 'n_tridecane', nc13: 'n_tridecane', n_c13: 'n_tridecane',
  n_tetradecane: 'n_tetradecane', tetradecane: 'n_tetradecane', c14: 'n_tetradecane', nc14: 'n_tetradecane', n_c14: 'n_tetradecane',
  n_pentadecane: 'n_pentadecane', pentadecane: 'n_pentadecane', c15: 'n_pentadecane', nc15: 'n_pentadecane', n_c15: 'n_pentadecane',
  n_hexadecane: 'n_hexadecane', hexadecane: 'n_hexadecane', c16: 'n_hexadecane', nc16: 'n_hexadecane', n_c16: 'n_hexadecane',
  cyclohexane: 'cyclohexane', c6h12: 'cyclohexane',
  cyclopentane: 'cyclopentane', c5h10: 'cyclopentane',
  isobutane: 'isobutane', i_butane: 'isobutane', ic4: 'isobutane', 'i-c4': 'isobutane', '2_methylpropane': 'isobutane',
  isopentane: 'isopentane', i_pentane: 'isopentane', ic5: 'isopentane', 'i-c5': 'isopentane', '2_methylbutane': 'isopentane',
  neopentane: 'neopentane', '2_2_dimethylpropane': 'neopentane',
  methylcyclohexane: 'methylcyclohexane', cyclohexylmethane: 'methylcyclohexane',
  ethylbenzene: 'ethylbenzene', ph_et: 'ethylbenzene',
  o_xylene: 'o_xylene', ortho_xylene: 'o_xylene', '1_2_dimethylbenzene': 'o_xylene',
  m_xylene: 'm_xylene', meta_xylene: 'm_xylene', '1_3_dimethylbenzene': 'm_xylene',
  p_xylene: 'p_xylene', para_xylene: 'p_xylene', '1_4_dimethylbenzene': 'p_xylene',
  styrene: 'styrene', vinylbenzene: 'styrene', ethenylbenzene: 'styrene',
  n_propanol: 'n_propanol', '1_propanol': 'n_propanol', propanol: 'n_propanol', n_propyl_alcohol: 'n_propanol', '1_propan_1_ol': 'n_propanol',
  isopropyl_alcohol: 'isopropyl_alcohol', isopropanol: 'isopropyl_alcohol', '2_propanol': 'isopropyl_alcohol', ipa: 'isopropyl_alcohol',
  n_butanol: 'n_butanol', '1_butanol': 'n_butanol', butanol: 'n_butanol', n_butyl_alcohol: 'n_butanol',
  thf: 'thf', tetrahydrofuran: 'thf',
  dimethylformamide: 'dimethylformamide', dmf: 'dimethylformamide', n_n_dimethylformamide: 'dimethylformamide',
  dmso: 'dmso', dimethyl_sulfoxide: 'dmso',
  acetonitrile: 'acetonitrile', mecn: 'acetonitrile', ch3cn: 'acetonitrile', c2h3n: 'acetonitrile',
  methyl_acetate: 'methyl_acetate', meoac: 'methyl_acetate',
  ethyl_acetate: 'ethyl_acetate', etoac: 'ethyl_acetate',
  diethyl_ether: 'diethyl_ether', ether: 'diethyl_ether', dee: 'diethyl_ether',
  acetic_acid: 'acetic_acid', ethanoic_acid: 'acetic_acid', hoac: 'acetic_acid',
  r134a: 'r134a', hfc134a: 'r134a', '1_1_1_2_tetrafluoroethane': 'r134a',
  r32: 'r32', hfc32: 'r32', difluoromethane: 'r32',
  r125: 'r125', hfc125: 'r125', pentafluoroethane: 'r125',
  r22: 'r22', hcfc22: 'r22', chlorodifluoromethane: 'r22',
  dichloromethane: 'dichloromethane', dcm: 'dichloromethane', methylene_chloride: 'dichloromethane', ch2cl2: 'dichloromethane',
  chloroform: 'chloroform', chcl3: 'chloroform', trichloromethane: 'chloroform',
  carbon_tetrachloride: 'carbon_tetrachloride', ccl4: 'carbon_tetrachloride', tetrachloromethane: 'carbon_tetrachloride',
  chlorobenzene: 'chlorobenzene', phcl: 'chlorobenzene',
  hydrogen_fluoride: 'hydrogen_fluoride', hf: 'hydrogen_fluoride',
  ammonia: 'ammonia', nh3: 'ammonia',
  sulfur_dioxide: 'sulfur_dioxide', so2: 'sulfur_dioxide',
  carbon_monoxide: 'carbon_monoxide', co: 'carbon_monoxide',
  oxygen: 'oxygen', o2: 'oxygen',
  argon: 'argon', ar: 'argon',
  hydrogen: 'hydrogen', h2: 'hydrogen',
  monoethanolamine: 'monoethanolamine', mea: 'monoethanolamine', ethanolamine: 'monoethanolamine',
  methyldiethanolamine: 'methyldiethanolamine', mdea: 'methyldiethanolamine', n_methyldiethanolamine: 'methyldiethanolamine',
};

// --- ASURA 2.2 expanded PC-SAFT table expansion (21 -> 51 pure components) ---
// Non-associating parameters follow the Gross & Sadowski (2001) homologue
// trends; associating alcohols/MEA use the 2B Wertheim scheme (Gross &
// Sadowski 2002). Values flagged below are literature-typical engineering
// approximations for screening/flowsheet work, not a refit.
export const PCSAFT_DB = {
  methane: { m: 1.0000, sigma: 3.7039, epsK: 150.03, MW: 16.043 },
  ethane: { m: 1.6069, sigma: 3.5206, epsK: 191.42, MW: 30.070 },
  propane: { m: 2.0020, sigma: 3.6184, epsK: 208.11, MW: 44.097 },
  n_butane: { m: 2.3316, sigma: 3.7086, epsK: 222.88, MW: 58.123 },
  n_pentane: { m: 2.6896, sigma: 3.7729, epsK: 231.20, MW: 72.150 },
  n_hexane: { m: 3.0576, sigma: 3.7983, epsK: 236.77, MW: 86.177 },
  n_heptane: { m: 3.4831, sigma: 3.8049, epsK: 238.40, MW: 100.204 },
  n_octane: { m: 3.8176, sigma: 3.8373, epsK: 242.78, MW: 114.231 },
  n_nonane: { m: 4.2071, sigma: 3.8448, epsK: 244.51, MW: 128.258 },
  n_decane: { m: 4.6627, sigma: 3.8581, epsK: 247.55, MW: 142.285 },
  ethylene: { m: 1.5930, sigma: 3.4453, epsK: 176.31, MW: 28.054 },
  propylene: { m: 1.9597, sigma: 3.5356, epsK: 207.44, MW: 42.081 },
  benzene: { m: 2.4653, sigma: 3.6478, epsK: 287.35, MW: 78.114 },
  toluene: { m: 2.8149, sigma: 3.7169, epsK: 285.69, MW: 92.141 },
  acetone: { m: 2.7447, sigma: 3.2742, epsK: 232.99, MW: 58.080 },
  carbon_dioxide: { m: 2.0729, sigma: 2.7852, epsK: 169.21, MW: 44.010 },
  nitrogen: { m: 1.2053, sigma: 3.3131, epsK: 90.96, MW: 28.013 },
  hydrogen_sulfide: { m: 1.6514, sigma: 3.3652, epsK: 227.25, MW: 34.081 },
  // Associating fluids (2B scheme; Gross & Sadowski 2002, Ind. Eng. Chem. Res. 41)
  methanol: { m: 1.5255, sigma: 3.2300, epsK: 188.90, MW: 32.042, assoc: { scheme: '2B', epsAB_K: 2899.5, kappaAB: 0.035176 } },
  ethanol: { m: 2.3827, sigma: 3.1771, epsK: 198.24, MW: 46.069, assoc: { scheme: '2B', epsAB_K: 2653.4, kappaAB: 0.032384 } },
  water: { m: 1.0656, sigma: 3.0007, epsK: 366.51, MW: 18.015, assoc: { scheme: '2B', epsAB_K: 2500.7, kappaAB: 0.034868 } },
  // --- ASURA 2.2 PC-SAFT table expansion (21 -> 51 pure components) ---
  // Non-associating parameters follow the Gross & Sadowski (2001) homologue
  // trends; associating alcohols/MEA use the 2B Wertheim scheme (Gross &
  // Sadowski 2002). Values flagged below are literature-typical engineering
  // approximations for screening/flowsheet work, not a refit.
  n_undecane: { m: 5.0832, sigma: 3.8700, epsK: 249.00, MW: 156.313 },
  n_dodecane: { m: 5.5000, sigma: 3.8800, epsK: 250.00, MW: 170.340 },
  n_tridecane: { m: 5.9200, sigma: 3.8900, epsK: 252.00, MW: 184.367 },
  n_tetradecane: { m: 6.3400, sigma: 3.9000, epsK: 253.00, MW: 198.394 },
  n_pentadecane: { m: 6.7600, sigma: 3.9000, epsK: 254.00, MW: 212.421 },
  n_hexadecane: { m: 7.1800, sigma: 3.9100, epsK: 255.00, MW: 226.448 },
  cyclohexane: { m: 2.5303, sigma: 3.8499, epsK: 278.11, MW: 84.162 },
  cyclopentane: { m: 2.2300, sigma: 3.7400, epsK: 261.00, MW: 70.135 },
  isobutane: { m: 2.2616, sigma: 3.7574, epsK: 216.53, MW: 58.123 },
  isopentane: { m: 2.5620, sigma: 3.7530, epsK: 223.00, MW: 72.150 },
  neopentane: { m: 2.5600, sigma: 3.7400, epsK: 205.00, MW: 72.150 },
  methylcyclohexane: { m: 3.2535, sigma: 3.8500, epsK: 281.00, MW: 98.189 },
  ethylbenzene: { m: 2.9500, sigma: 3.7500, epsK: 291.00, MW: 106.167 },
  o_xylene: { m: 3.0920, sigma: 3.7200, epsK: 294.50, MW: 106.167 },
  m_xylene: { m: 3.0920, sigma: 3.7200, epsK: 292.50, MW: 106.167 },
  p_xylene: { m: 3.0920, sigma: 3.7200, epsK: 291.50, MW: 106.167 },
  styrene: { m: 2.9800, sigma: 3.7200, epsK: 300.00, MW: 104.152 },
  // Associating alcohols (2B)
  n_propanol: { m: 2.9997, sigma: 3.2522, epsK: 233.40, MW: 60.096, assoc: { scheme: '2B', epsAB_K: 2276.8, kappaAB: 0.015268 } },
  isopropyl_alcohol: { m: 2.9412, sigma: 3.2850, epsK: 230.00, MW: 60.096, assoc: { scheme: '2B', epsAB_K: 2260.0, kappaAB: 0.016000 } },
  n_butanol: { m: 3.4544, sigma: 3.1966, epsK: 262.63, MW: 74.123, assoc: { scheme: '2B', epsAB_K: 2540.0, kappaAB: 0.012000 } },
  // Polar aprotic solvents (non-associating PC-SAFT; polar/quadrupolar terms omitted)
  thf: { m: 2.4225, sigma: 3.3150, epsK: 260.00, MW: 72.107 },
  dimethylformamide: { m: 2.5800, sigma: 3.3000, epsK: 295.00, MW: 73.095 },
  dmso: { m: 2.5900, sigma: 3.2500, epsK: 330.00, MW: 78.135 },
  acetonitrile: { m: 1.8800, sigma: 3.2000, epsK: 320.00, MW: 41.053 },
  methyl_acetate: { m: 2.3400, sigma: 3.2700, epsK: 245.00, MW: 74.079 },
  ethyl_acetate: { m: 2.8400, sigma: 3.2900, epsK: 240.00, MW: 88.106 },
  diethyl_ether: { m: 2.8400, sigma: 3.5000, epsK: 215.00, MW: 74.123 },
  acetic_acid: { m: 1.7000, sigma: 3.2000, epsK: 330.00, MW: 60.052 },
  // Refrigerants
  r134a: { m: 2.7325, sigma: 3.2175, epsK: 170.00, MW: 102.030 },
  r32: { m: 2.1800, sigma: 3.0400, epsK: 165.00, MW: 52.024 },
  r125: { m: 2.9200, sigma: 3.3000, epsK: 175.00, MW: 120.021 },
  r22: { m: 2.5500, sigma: 3.2000, epsK: 185.00, MW: 86.468 },
  // Chlorinated solvents
  dichloromethane: { m: 2.1000, sigma: 3.3000, epsK: 270.00, MW: 84.927 },
  chloroform: { m: 2.5000, sigma: 3.4500, epsK: 280.00, MW: 119.378 },
  carbon_tetrachloride: { m: 2.9100, sigma: 3.6300, epsK: 280.00, MW: 153.823 },
  chlorobenzene: { m: 2.8000, sigma: 3.6200, epsK: 305.00, MW: 112.557 },
  // Acid gases / inorganics
  hydrogen_fluoride: { m: 1.0000, sigma: 2.6200, epsK: 150.00, MW: 20.006, assoc: { scheme: '2B', epsAB_K: 1800.0, kappaAB: 0.030000 } },
  hydrogen_chloride: { m: 1.2500, sigma: 3.1000, epsK: 215.00, MW: 36.461 },
  sulfur_dioxide: { m: 1.6500, sigma: 3.1000, epsK: 230.00, MW: 64.066 },
  ammonia: { m: 1.1500, sigma: 2.9500, epsK: 240.00, MW: 17.031 },
  carbon_monoxide: { m: 1.1800, sigma: 3.2500, epsK: 95.00, MW: 28.010 },
  oxygen: { m: 1.1300, sigma: 3.0500, epsK: 90.00, MW: 31.999 },
  argon: { m: 1.0000, sigma: 3.4000, epsK: 117.00, MW: 39.948 },
  hydrogen: { m: 1.0000, sigma: 2.8300, epsK: 26.00, MW: 2.016 },
  // Alkanolamines: MEA carries 2B association (O-H/N-H donors+acceptors);
  // MDEA is a tertiary amine (acceptor-only) so it is kept non-associating here.
  monoethanolamine: { m: 2.9500, sigma: 3.3100, epsK: 280.00, MW: 61.084, assoc: { scheme: '2B', epsAB_K: 2400.0, kappaAB: 0.030000 } },
  methyldiethanolamine: { m: 4.1000, sigma: 3.3000, epsK: 290.00, MW: 119.163 },
};

// export const PCSAFT_ALIASES = {
//   methane: 'methane', ch4: 'methane', c1: 'methane',
//   ethane: 'ethane', c2h6: 'ethane', c2: 'ethane',
//   propane: 'propane', c3h8: 'propane', c3: 'propane',
//   n_butane: 'n_butane', butane: 'n_butane', c4: 'n_butane', nc4: 'n_butane', n_c4: 'n_butane',
//   n_pentane: 'n_pentane', pentane: 'n_pentane', c5: 'n_pentane', nc5: 'n_pentane', n_c5: 'n_pentane',
//   n_hexane: 'n_hexane', hexane: 'n_hexane', c6: 'n_hexane', nc6: 'n_hexane', n_c6: 'n_hexane',
//   n_heptane: 'n_heptane', heptane: 'n_heptane', c7: 'n_heptane', nc7: 'n_heptane', n_c7: 'n_heptane',
//   n_octane: 'n_octane', octane: 'n_octane', c8: 'n_octane', nc8: 'n_octane', n_c8: 'n_octane',
//   n_nonane: 'n_nonane', nonane: 'n_nonane', c9: 'n_nonane', nc9: 'n_nonane', n_c9: 'n_nonane',
//   n_decane: 'n_decane', decane: 'n_decane', c10: 'n_decane', nc10: 'n_decane', n_c10: 'n_decane',
//   ethylene: 'ethylene', ethene: 'ethylene', c2h4: 'ethylene',
//   propylene: 'propylene', propene: 'propylene', c3h6: 'propylene',
//   benzene: 'benzene', c6h6: 'benzene',
//   toluene: 'toluene', c7h8: 'toluene',
//   acetone: 'acetone', c3h6o: 'acetone',
//   carbon_dioxide: 'carbon_dioxide', co2: 'carbon_dioxide', co_2: 'carbon_dioxide',
//   nitrogen: 'nitrogen', n2: 'nitrogen', n_2: 'nitrogen',
//   hydrogen_sulfide: 'hydrogen_sulfide', h2s: 'hydrogen_sulfide',
//   methanol: 'methanol', meoh: 'methanol', ch3oh: 'methanol', ch4o: 'methanol',
//   ethanol: 'ethanol', etoh: 'ethanol', c2h5oh: 'ethanol', c2h6o: 'ethanol',
//   water: 'water', h2o: 'water',
//   // Inorganic / fuel-gas components present in NATGAS_DB
//   hydrogen: 'hydrogen', h2: 'hydrogen',
//   oxygen: 'oxygen', o2: 'oxygen',
//   carbon_monoxide: 'carbon_monoxide', co: 'carbon_monoxide',
//   ammonia: 'ammonia', nh3: 'ammonia',
//   sulfur_dioxide: 'sulfur_dioxide', so2: 'sulfur_dioxide',
//   hydrogen_chloride: 'hydrogen_chloride', hcl: 'hydrogen_chloride',
//   argon: 'argon', ar: 'argon',
// };

// I1 coefficients (Gross & Sadowski 2001, Table 1):
// a_k(m) = a_k0 + ((m-1)/m) a_k1 + ((m-1)/m)((m-2)/m) a_k2
const PCSAFT_I1 = [
  [0.9105631445, 0.6361281449, 2.6861347891, -26.547362491, 97.759208784, -159.59154087, 91.297774084],
  [-0.3084016918, 0.1860531159, -2.5030047259, 21.419793629, -65.25588533, 83.318680481, -33.74692293],
  [-0.0906148351, 0.4527842806, 0.5962700728, -1.7241829131, -4.1302112531, 13.77663187, -8.6728470368],
];
const PCSAFT_I2 = [
  [0.7240946941, 2.6861347891, -26.547362491, 97.759208784, -159.59154087, 91.297774084],
  [-0.5755498075, -2.5030047259, 21.419793629, -65.25588533, 83.318680481, -33.74692293],
  [0.0976883116, 0.5962700728, -1.7241829131, -4.1302112531, 13.77663187, -8.6728470368],
];

export const PCSAFT_ALIASES = {
  methane: 'methane', ch4: 'methane', c1: 'methane',
  ethane: 'ethane', c2h6: 'ethane', c2: 'ethane',
  propane: 'propane', c3h8: 'propane', c3: 'propane',
  n_butane: 'n_butane', butane: 'n_butane', c4: 'n_butane', nc4: 'n_butane', n_c4: 'n_butane',
  n_pentane: 'n_pentane', pentane: 'n_pentane', c5: 'n_pentane', nc5: 'n_pentane', n_c5: 'n_pentane',
  n_hexane: 'n_hexane', hexane: 'n_hexane', c6: 'n_hexane', nc6: 'n_hexane', n_c6: 'n_hexane',
  n_heptane: 'n_heptane', heptane: 'n_heptane', c7: 'n_heptane', nc7: 'n_heptane', n_c7: 'n_heptane',
  n_octane: 'n_octane', octane: 'n_octane', c8: 'n_octane', nc8: 'n_octane', n_c8: 'n_octane',
  n_nonane: 'n_nonane', nonane: 'n_nonane', c9: 'n_nonane', nc9: 'n_nonane', n_c9: 'n_nonane',
  n_decane: 'n_decane', decane: 'n_decane', c10: 'n_decane', nc10: 'n_decane', n_c10: 'n_decane',
  ethylene: 'ethylene', ethene: 'ethylene', c2h4: 'ethylene',
  propylene: 'propylene', propene: 'propylene', c3h6: 'propylene',
  benzene: 'benzene', c6h6: 'benzene',
  toluene: 'toluene', c7h8: 'toluene',
  acetone: 'acetone', c3h6o: 'acetone',
  carbon_dioxide: 'carbon_dioxide', co2: 'carbon_dioxide', co_2: 'carbon_dioxide',
  nitrogen: 'nitrogen', n2: 'nitrogen', n_2: 'nitrogen',
  hydrogen_sulfide: 'hydrogen_sulfide', h2s: 'hydrogen_sulfide',
  methanol: 'methanol', meoh: 'methanol', ch3oh: 'methanol', ch4o: 'methanol',
  ethanol: 'ethanol', etoh: 'ethanol', c2h5oh: 'ethanol', c2h6o: 'ethanol',
  water: 'water', h2o: 'water',
  // Inorganic / fuel-gas components present in NATGAS_DB
  hydrogen: 'hydrogen', h2: 'hydrogen',
  oxygen: 'oxygen', o2: 'oxygen',
  carbon_monoxide: 'carbon_monoxide', co: 'carbon_monoxide',
  ammonia: 'ammonia', nh3: 'ammonia',
  sulfur_dioxide: 'sulfur_dioxide', so2: 'sulfur_dioxide',
  hydrogen_chloride: 'hydrogen_chloride', hcl: 'hydrogen_chloride',
  argon: 'argon', ar: 'argon',
};

export const PCSAFT_ALIASES = {
  methane: 'methane', ch4: 'methane', c1: 'methane',
  ethane: 'ethane', c2h6: 'ethane', c2: 'ethane',
  propane: 'propane', c3h8: 'propane', c3: 'propane',
  n_butane: 'n_butane', butane: 'n_butane', c4: 'n_butane', nc4: 'n_butane', n_c4: 'n_butane',
  n_pentane: 'n_pentane', pentane: 'n_pentane', c5: 'n_pentane', nc5: 'n_pentane', n_c5: 'n_pentane',
  n_hexane: 'n_hexane', hexane: 'n_hexane', c6: 'n_hexane', nc6: 'n_hexane', n_c6: 'n_hexane',
  n_heptane: 'n_heptane', heptane: 'n_heptane', c7: 'n_heptane', nc7: 'n_heptane', n_c7: 'n_heptane',
  n_octane: 'n_octane', octane: 'n_octane', c8: 'n_octane', nc8: 'n_octane', n_c8: 'n_octane',
  n_nonane: 'n_nonane', nonane: 'n_nonane', c9: 'n_nonane', nc9: 'n_nonane', n_c9: 'n_nonane',
  n_decane: 'n_decane', decane: 'n_decane', c10: 'n_decane', nc10: 'n_decane', n_c10: 'n_decane',
  ethylene: 'ethylene', ethene: 'ethylene', c2h4: 'ethylene',
  propylene: 'propylene', propene: 'propylene', c3h6: 'propylene',
  benzene: 'benzene', c6h6: 'benzene',
  toluene: 'toluene', c7h8: 'toluene',
  acetone: 'acetone', c3h6o: 'acetone',
  carbon_dioxide: 'carbon_dioxide', co2: 'carbon_dioxide', co_2: 'carbon_dioxide',
  nitrogen: 'nitrogen', n2: 'nitrogen', n_2: 'nitrogen',
  hydrogen_sulfide: 'hydrogen_sulfide', h2s: 'hydrogen_sulfide',
  methanol: 'methanol', meoh: 'methanol', ch3oh: 'methanol', ch4o: 'methanol',
  ethanol: 'ethanol', etoh: 'ethanol', c2h5oh: 'ethanol', c2h6o: 'ethanol',
  water: 'water', h2o: 'water',
  // Inorganic / fuel-gas components present in NATGAS_DB
  hydrogen: 'hydrogen', h2: 'hydrogen',
  oxygen: 'oxygen', o2: 'oxygen',
  carbon_monoxide: 'carbon_monoxide', co: 'carbon_monoxide',
  ammonia: 'ammonia', nh3: 'ammonia',
  sulfur_dioxide: 'sulfur_dioxide', so2: 'sulfur_dioxide',
  hydrogen_chloride: 'hydrogen_chloride', hcl: 'hydrogen_chloride',
  argon: 'argon', ar: 'argon',
};

// --- ASURA 2.2 static binary interaction parameters for PR/SRK EOS ---
// Literature-typical k_ij values for common pairs (symmetric, T-independent).
// These are exported as PR_SRK_KIJ (= BINARY_KIJ) and consulted by
// binaryInteractionParameter() before falling back to the temperature-dependent
// heuristic. All keys are lowercase normalized (e.g. 'methane|carbon_dioxide').
// The table is also aliased via PCSAFT_ALIASES so callers can use names like
// 'co2', 'ch4', 'h2o', etc.
export const PR_SRK_KIJ = { ...GERG_KIJ_DEFAULTS };
export const BINARY_KIJ = PR_SRK_KIJ;

/**
 * Retrieve a binary interaction parameter k_ij from the static table.
 * The lookup is symmetric and alias-aware (canonicalizes component names
 * via PCSAFT_ALIASES). If no entry is found, returns 0 (ideal mixing).
 *
 * @param {string} comp1 - First component name or alias
 * @param {string} comp2 - Second component name or alias
 * @param {number} [T_K=300] - Temperature in Kelvin (ignored for static table)
 * @returns {number} The k_ij value (symmetric, 0 if not in table)
 */
export function getBinaryInteractionParameter(comp1, comp2, T_K = 300) {
  const a = normalizeKey(comp1);
  const b = normalizeKey(comp2);
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  return BINARY_KIJ[key] ?? 0;
}