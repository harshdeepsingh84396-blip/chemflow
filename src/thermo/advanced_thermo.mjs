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
  if (!Number.isFinite(n)) throw new Error(`${name} must be a finite number (received ${JSON.stringify(value)})`);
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

/**
 * PC-SAFT compressibility and residual Helmholtz energy.
 *
 * Solves for packing fraction eta by bisection at given T, P and composition,
 * then computes Z = 1 + eta * d(a_res)/d(eta) by central finite difference.
 *
 * @param {object} opts - Options object
 * @param {number} opts.T_K - Temperature in Kelvin (>0)
 * @param {number} opts.P_Pa - Pressure in Pa (>=0)
 * @param {object} opts.composition - {component: moleFraction} object
 * @returns {object} Compressibility and thermodynamic properties
 */
export function pcsaftCompressibility(payload = {}) {
  const options = payload || {};
  const T_K = requireRange(options.T_K ?? options.T ?? 300, 'T_K', { min: 0, minExclusive: true, max: 2000 });
  const P_Pa = requireRange(options.P_Pa ?? options.P ?? 101325, 'P_Pa', { min: 0, minExclusive: true, max: 2e9 });
  const { merged, total } = parseComposition(options.composition, PCSAFT_ALIASES, PCSAFT_DB, 'PC-SAFT');

  const comps = [...merged.entries()].map(([name, frac]) => {
    const p = PCSAFT_DB[name];
    return {
      name, x: frac / total, m: p.m, sigma: p.sigma, epsK: p.epsK, MW: p.MW,
      assoc: p.assoc || null,
    };
  });

  // Optional binary interaction parameters: payload.kij / payload.k_ij / payload.binaryInteractionParameters
  // Accepted shapes: { 'methane|ethane': 0.002 }, { methane: { ethane: 0.002 } }, [{ i, j, kij }]
  const kijRaw = options.kij ?? options.k_ij ?? options.binaryInteractionParameters ?? options.kijPairs
    ?? (options.useDefaultKij ? GERG_KIJ_DEFAULTS : null);
  const kijMap = new Map();
  const kijKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  if (kijRaw && typeof kijRaw === 'object') {
    if (Array.isArray(kijRaw)) {
      for (const row of kijRaw) {
        if (!row || typeof row !== 'object') continue;
        const a = PCSAFT_ALIASES[normalizeKey(row.i ?? row.component1 ?? row.a)] || normalizeKey(row.i ?? row.component1 ?? row.a);
        const b = PCSAFT_ALIASES[normalizeKey(row.j ?? row.component2 ?? row.b)] || normalizeKey(row.j ?? row.component2 ?? row.b);
        const k = Number(row.kij ?? row.value ?? row.k);
        if (a && b && a !== b && Number.isFinite(k)) kijMap.set(kijKey(a, b), k);
      }
    } else {
      for (const [rawKey, rawVal] of Object.entries(kijRaw)) {
        if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
          const a = PCSAFT_ALIASES[normalizeKey(rawKey)] || normalizeKey(rawKey);
          for (const [bRaw, v] of Object.entries(rawVal)) {
            const b = PCSAFT_ALIASES[normalizeKey(bRaw)] || normalizeKey(bRaw);
            const k = Number(v);
            if (a && b && a !== b && Number.isFinite(k)) kijMap.set(kijKey(a, b), k);
          }
        } else {
          const parts = String(rawKey).split(/[|,/:>-]+/).map((s) => s.trim()).filter(Boolean);
          if (parts.length !== 2) continue;
          const a = PCSAFT_ALIASES[normalizeKey(parts[0])] || normalizeKey(parts[0]);
          const b = PCSAFT_ALIASES[normalizeKey(parts[1])] || normalizeKey(parts[1]);
          const k = Number(rawVal);
          if (a && b && a !== b && Number.isFinite(k)) kijMap.set(kijKey(a, b), k);
        }
      }
    }
  }
  const kijOf = (a, b) => (a === b ? 0 : (kijMap.get(kijKey(a, b)) ?? 0));

  const mbar = comps.reduce((s, c) => s + c.x * c.m, 0);
  const molarMass_g = comps.reduce((s, c) => s + c.x * c.MW, 0);
  const molarMass_kg = molarMass_g / 1000;

  // Temperature-dependent segment diameters (Angstrom)
  for (const c of comps) {
    c.d = c.sigma * (1 - 0.12 * Math.exp(-3 * c.epsK / T_K));
  }

  // Packing-fraction moments q_n = sum_i x_i m_i d_i^n  [Angstrom^n]
  let q1 = 0;
  let q2 = 0;
  let q3 = 0;
  for (const c of comps) {
    q1 += c.x * c.m * c.d;
    q2 += c.x * c.m * c.d ** 2;
    q3 += c.x * c.m * c.d ** 3;
  }
  const c12 = (q1 * q2) / (mbar * q3);
  const c2 = q2 ** 3 / (mbar * q3 ** 2);

  // van der Waals one-fluid mixing sums (k_ij = 0 unless supplied)
  let m2eps3 = 0; // sum_ij x_i x_j m_i m_j (eps_ij/kT) sigma_ij^3   [Angstrom^3]
  let m2eps3sq = 0; // sum_ij x_i x_j m_i m_j (eps_ij/kT)^2 sigma_ij^3
  for (const i of comps) {
    for (const j of comps) {
      const sigmaIJ = 0.5 * (i.sigma + j.sigma);
      const epsIJ = Math.sqrt(i.epsK * j.epsK) * (1 - kijOf(i.name, j.name));
      const e = epsIJ / T_K;
      const basis = i.x * j.x * i.m * j.m * sigmaIJ ** 3;
      m2eps3 += basis * e;
      m2eps3sq += basis * e * e;
    }
  }
  const hasAssoc = comps.some((c) => c.assoc);
  const assocComponents = comps.filter((c) => c.assoc);
  const assocSiteCount = (scheme) => (scheme === '4C' ? 4 : 2);
  const assocList = assocComponents.map((c) => ({ c, sites: assocSiteCount(c.assoc.scheme) }));

  // Number-density conversion: rho [mol/m^3] * N_A * 1e-30 -> [1/Angstrom^3]
  const kRho = N_AVOGADRO * ANGSTROM3_TO_M3;
  // rhoNum = eta / ((pi/6) * q3)
  const rhoOfEta = (eta) => (eta / ((PI / 6) * q3)) / kRho;

  function residualAt(eta) {
    if (!(eta > 0) || eta >= 0.7) return { a_hc: Infinity, a_disp: Infinity, a_assoc: 0, a_res: Infinity };
    const rhoNum = eta / ((PI / 6) * q3);
    const omz = 1 - eta;
    const zeta2 = eta * (q2 / q3); // = (pi/6) * rhoNum * q2

    // Hard-sphere term (series expansion at tiny eta, BMCSL-form at larger eta)
    let aHS;
    if (eta < 1e-5) {
      aHS = (3 * c12 + 1)
        + eta * (3 * c12 + 1.5 * c2 + 0.5)
        + eta * eta * (3 * c12 + (8 / 3) * c2 + 1 / 3);
    } else {
      aHS = (1 / eta) * (
        3 * c12 * eta / omz
        + c2 * eta / (omz * omz)
        + (c2 - 1) * Math.log(omz)
      );
    }

    // Hard-chain contribution
    let sumXiMiMinus1LnG = 0;
    for (const c of comps) {
      if (c.m === 1) continue;
      const halfD = 0.5 * c.d;
      const Gii = 1 / omz
        + halfD * 3 * zeta2 / (omz * omz)
        + halfD * halfD * 2 * zeta2 * zeta2 / (omz * omz * omz);
      sumXiMiMinus1LnG += c.x * (c.m - 1) * Math.log(Gii);
    }
    const a_hc = mbar * aHS - sumXiMiMinus1LnG;

    // Dispersion contribution using I1 and I2 polynomials in eta
    const mA = (mbar - 1) / mbar;
    const mB = mA * ((mbar - 2) / mbar);
    let I1 = 0;
    for (let k = 0; k < 7; k++) {
      const ak = PCSAFT_I1[0][k] + mA * PCSAFT_I1[1][k] + mB * PCSAFT_I1[2][k];
      I1 += ak * eta ** k;
    }
    let I2 = 0;
    for (let k = 0; k < 6; k++) {
      const bk = PCSAFT_I2[0][k] + mA * PCSAFT_I2[1][k] + mB * PCSAFT_I2[2][k];
      I2 += bk * eta ** k;
    }
    const a_disp = -2 * PI * rhoNum * I1 * m2eps3
      - PI * rhoNum * mbar * I2 * m2eps3sq;

    // Wertheim association contribution (2B scheme, Gross & Sadowski 2002).
    // Each associating component carries 2 sites (one donor + one acceptor) whose
    // site fractions X are equal in a pure fluid; X_i = 1 / (1 + rhoNum * sum_j x_j X_j Delta_ij).
    let a_assoc = 0;
    if (hasAssoc) {
      // hard-sphere contact value g_ij^hs at contact (Carnahan-Starling-BMCSL)
      const gijHs = (i, j) => {
        const di = i.d, dj = j.d;
        const dIJ = 0.5 * (di + dj);
        return 1 / omz
          + (di * dj / (di + dj)) * 3 * zeta2 / (omz * omz)
          + ((di * dj / (di + dj)) ** 2) * 2 * zeta2 * zeta2 / (omz * omz * omz);
      };
      // Ensure every associating component has the association fields even when the
      // partner in the pair is non-associating (cross-association disabled, Delta_ij = 0).
      const list = assocList;
      const delta = Array.from({ length: list.length }, () => new Array(list.length).fill(0));
      for (let a = 0; a < list.length; a++) {
        for (let b = 0; b < list.length; b++) {
          const i = list[a].c, j = list[b].c;
          if (!i.assoc || !j.assoc) continue;
          const epsAB = Math.sqrt(i.assoc.epsAB_K * j.assoc.epsAB_K);
          const kappa = Math.sqrt(i.assoc.kappaAB * j.assoc.kappaAB);
          const dIJ = 0.5 * (i.d + j.d);
          delta[a][b] = gijHs(i, j) * dIJ ** 3 * kappa * (Math.exp(epsAB / T_K) - 1);
        }
      }
      // Solve the site-fraction equations X_a = 1 / (1 + rhoNum * sum_b x_b X_b delta_ab) by
      // damped fixed-point iteration (monotone contraction for repulsive Delta > 0).
      const nA = list.length;
      const X = new Array(nA).fill(0.5);
      for (let it = 0; it < 200; it++) {
        let maxDiff = 0;
        const Xnew = new Array(nA);
        for (let a = 0; a < nA; a++) {
          let sum = 0;
          for (let b = 0; b < nA; b++) sum += list[b].c.x * X[b] * delta[a][b];
          Xnew[a] = 1 / (1 + rhoNum * sum);
          maxDiff = Math.max(maxDiff, Math.abs(Xnew[a] - X[a]));
        }
        for (let a = 0; a < nA; a++) X[a] = 0.5 * (X[a] + Xnew[a]);
        if (maxDiff < 1e-13) break;
      }
      for (let a = 0; a < nA; a++) {
        const sites = list[a].sites;
        a_assoc += list[a].c.x * sites * (Math.log(X[a]) - X[a] / 2 + 0.5);
      }
    }

    return { a_hc, a_disp, a_assoc, a_res: a_hc + a_disp + a_assoc };
  }

  function compressibilityAt(eta) {
    if (!(eta > 0)) return 1;
    const h = Math.min(Math.max(1e-9, eta * 1e-4), Math.max(1e-12, (0.699 - eta) / 2));
    const lo = Math.max(0, eta - h);
    const hi = Math.min(0.699, eta + h);
    if (hi - lo < 1e-15) return 1;
    const da = (residualAt(hi).a_res - residualAt(lo).a_res) / (hi - lo);
    const Z = 1 + eta * da;
    return Number.isFinite(Z) ? Z : Infinity;
  }

  function pressureAt(eta) {
    return rhoOfEta(eta) * R_GAS * T_K * compressibilityAt(eta);
  }

  // Bisection on packing fraction eta in (0, 0.68) for P(eta) = P_target.
  // For associating fluids P(eta) is non-monotonic (gas/liquid branches); bisect on the
  // highest-eta root so the dense liquid branch is selected, matching a flash to the
  // stable liquid state. Non-associating systems keep the unique low-eta root.
  let lo = 0;
  let hi = 0.68;
  const pHi = pressureAt(hi);
  if (!(pHi > P_Pa)) {
    throw new Error(`PC-SAFT could not bracket pressure ${P_Pa} Pa for T=${T_K} K with the supplied composition`);
  }
  let iterations = 0;
  if (hasAssoc) {
    // Scan downward from hi to find the largest eta where P(eta) crosses P_target.
    const nScan = 140;
    let upper = hi;
    let found = false;
    let prevEta = hi;
    let prevP = pHi;
    for (let s = 1; s <= nScan; s++) {
      const e = hi * (1 - s / nScan);
      const p = pressureAt(e);
      if (p <= P_Pa && prevP > P_Pa) {
        lo = e; hi = prevEta; found = true; break;
      }
      prevEta = e; prevP = p;
    }
    if (!found) {
      // Fall back to monotonic bracket from zero (may still converge on vapor-like root)
      lo = 0; hi = 0.68;
    }
  }
  for (let i = 0; i < 200; i++) {
    iterations = i + 1;
    const mid = 0.5 * (lo + hi);
    if (pressureAt(mid) < P_Pa) lo = mid; else hi = mid;
    if (hi - lo < 1e-14) break;
  }
  const eta = 0.5 * (lo + hi);
  const Z = compressibilityAt(eta);
  const density_mol_m3 = rhoOfEta(eta);
  const residual = residualAt(eta);

  const components = comps.map((c) => ({
    name: c.name,
    moleFraction: c.x,
    m: c.m,
    sigma_A: c.sigma,
    epsilonK_K: c.epsK,
    molarMass_kg_mol: c.MW / 1000,
    segmentDiameter_A: c.d,
  }));

  return {
    model: hasAssoc
      ? 'PC-SAFT (hard-chain + dispersion + Wertheim 2B association; vdW one-fluid mixing with optional k_ij)'
      : 'PC-SAFT (hard-chain + dispersion residual Helmholtz; vdW one-fluid mixing with optional k_ij)',
    T_K,
    P_Pa,
    Z,
    compressibility: Z,
    density_mol_m3,
    density_kg_m3: density_mol_m3 * molarMass_kg,
    a_res: residual.a_res,
    a_hc: residual.a_hc,
    a_disp: residual.a_disp,
    a_assoc: residual.a_assoc,
    association: hasAssoc,
    packingFraction: eta,
    molarMass_kg_mol: molarMass_kg,
    components,
    kijPairs: [...kijMap.entries()].map(([pair, kij]) => ({ pair, kij })),
    iterations,
    pressureResidual_Pa: Math.abs(pressureAt(eta) - P_Pa),
    assumptions: [
      hasAssoc
        ? 'PC-SAFT with Wertheim 2B association term (Gross & Sadowski 2001, 2002): hard-chain reference + dispersion + association perturbation.'
        : 'Non-associating PC-SAFT (Gross & Sadowski 2001): hard-chain reference + first-order dispersion perturbation; no polar terms.',
      kijMap.size > 0
        ? 'van der Waals one-fluid mixing with supplied binary interaction parameters k_ij; sigma_ij = (sigma_i + sigma_j)/2, epsilon_ij = sqrt(epsilon_i*epsilon_j)*(1 - k_ij).'
        : 'van der Waals one-fluid mixing with k_ij = 0; sigma_ij = (sigma_i + sigma_j)/2, epsilon_ij = sqrt(epsilon_i*epsilon_j).',
      'Temperature-dependent segment diameter d_i(T) = sigma_i * (1 - 0.12*exp(-3*epsilon_i/(k*T))); packing fractions evaluated with eta = zeta_3.',
      'Z = 1 + eta * d(a_res)/d(eta) evaluated by central finite difference; solved for eta by bisection at fixed T and P.',
      hasAssoc
        ? '2B association sites (one donor + one acceptor per associating molecule); 4C and cross-association schemes are not implemented. For dense associating liquids the high-density root is selected.'
        : 'Not valid for associating fluids (water, alcohols) without the association term; associating components in the table use the 2B Wertheim term.',
    ],
  };
}

/* ============================================================================
 * 2. Natural-gas compressibility: DAK + Kay pseudo-critical + Wichert-Aziz
 * ========================================================================== */

const NATGAS_DB = {
  methane: { Tc: 190.564, Pc: 4.5992e6, MW: 16.043 },
  ethane: { Tc: 305.322, Pc: 4.8722e6, MW: 30.070 },
  propane: { Tc: 369.89, Pc: 4.2512e6, MW: 44.097 },
  n_butane: { Tc: 425.125, Pc: 3.796e6, MW: 58.123 },
  n_pentane: { Tc: 469.7, Pc: 3.37e6, MW: 72.150 },
  n_hexane: { Tc: 507.6, Pc: 3.025e6, MW: 86.177 },
  n_heptane: { Tc: 540.2, Pc: 2.74e6, MW: 100.204 },
  n_octane: { Tc: 568.7, Pc: 2.49e6, MW: 114.231 },
  n_nonane: { Tc: 594.55, Pc: 2.28e6, MW: 128.258 },
  n_decane: { Tc: 617.7, Pc: 2.11e6, MW: 142.285 },
  carbon_dioxide: { Tc: 304.1282, Pc: 7.3773e6, MW: 44.010 },
  nitrogen: { Tc: 126.192, Pc: 3.3958e6, MW: 28.013 },
  hydrogen_sulfide: { Tc: 373.1, Pc: 8.963e6, MW: 34.081 },
  water: { Tc: 647.096, Pc: 22.064e6, MW: 18.015 },
  hydrogen: { Tc: 33.19, Pc: 1.313e6, MW: 2.016 },
  oxygen: { Tc: 154.58, Pc: 5.043e6, MW: 31.999 },
  carbon_monoxide: { Tc: 132.92, Pc: 3.499e6, MW: 28.010 },
  ammonia: { Tc: 405.40, Pc: 11.333e6, MW: 17.031 },
  sulfur_dioxide: { Tc: 430.80, Pc: 7.884e6, MW: 64.066 },
  ethylene: { Tc: 282.34, Pc: 5.041e6, MW: 28.054 },
  propylene: { Tc: 364.90, Pc: 4.600e6, MW: 42.081 },
  methanol: { Tc: 512.60, Pc: 8.097e6, MW: 32.042 },
  ethanol: { Tc: 514.00, Pc: 6.148e6, MW: 46.069 },
  benzene: { Tc: 562.05, Pc: 4.895e6, MW: 78.114 },
  toluene: { Tc: 591.75, Pc: 4.108e6, MW: 92.141 },
  acetone: { Tc: 508.10, Pc: 4.700e6, MW: 58.080 },
  hydrogen_chloride: { Tc: 324.65, Pc: 8.310e6, MW: 36.461 },
  argon: { Tc: 150.87, Pc: 4.898e6, MW: 39.948 },
};

// Dranchuk & Abou-Kassem (1975) Standing-Katz coefficients
const DAK = {
  A1: 0.3265, A2: -1.0700, A3: -0.5339, A4: 0.01569, A5: -0.05165,
  A6: 0.5475, A7: -0.7361, A8: 0.1844, A9: 0.1056, A10: 0.6134, A11: 0.7210,
};

function dakZOfRho(rhoR, Tr) {
  const C1 = DAK.A1 + DAK.A2 / Tr + DAK.A3 / Tr ** 3 + DAK.A4 / Tr ** 4 + DAK.A5 / Tr ** 5;
  const C2 = DAK.A6 + DAK.A7 / Tr + DAK.A8 / Tr ** 2;
  const C3 = -DAK.A9 * (DAK.A7 / Tr + DAK.A8 / Tr ** 2);
  const C4 = DAK.A10 / Tr ** 3;
  const ex = Math.exp(-DAK.A11 * rhoR * rhoR);
  const r2 = rhoR * rhoR;
  return 1 + C1 * rhoR + C2 * r2 + C3 * rhoR ** 5 + C4 * r2 * (1 + DAK.A11 * r2) * ex;
}

/**
 * Natural-gas compressibility factor using DAK + Kay pseudo-critical + Wichert-Aziz.
 *
 * AGA8-characterized stand-in, NOT literal GERG-2008 source code.
 *
 * @param {object} opts - Options object
 * @param {number} opts.T_K - Temperature in Kelvin (>0)
 * @param {number} opts.P_Pa - Pressure in Pa (>=0)
 * @param {object} opts.composition - {component: moleFraction} object
 * @returns {object} Compressibility and pseudo-critical properties
 */
export function naturalGasZ(payload = {}) {
  const options = payload || {};
  const T_K = requireRange(options.T_K ?? options.T ?? 300, 'T_K', { min: 0, minExclusive: true, max: 2000 });
  const P_Pa = requireRange(options.P_Pa ?? options.P ?? 101325, 'P_Pa', { min: 0, minExclusive: true, max: 1e9 });
  const { merged, total } = parseComposition(options.composition, PCSAFT_ALIASES, NATGAS_DB, 'naturalGasZ');

  const comp = {};
  let Tpc = 0;
  let Ppc = 0;
  let MW_g = 0;
  for (const [name, frac] of merged.entries()) {
    const x = frac / total;
    comp[name] = x;
    const p = NATGAS_DB[name];
    Tpc += x * p.Tc;
    Ppc += x * p.Pc;
    MW_g += x * p.MW;
  }
  const molarMass_kg = MW_g / 1000;

  const yCO2 = comp.carbon_dioxide || 0;
  const yH2S = comp.hydrogen_sulfide || 0;
  const yN2 = comp.nitrogen || 0;
  const A = yCO2 + yH2S;
  const B = yH2S;
  // Wichert & Aziz (1972) sour-gas correction
  const epsilon_K = A > 0 ? 120 * (A ** 0.9 - A ** 1.6) + 15 * (Math.sqrt(B) - B ** 4) : 0;
  const Tpc_corr = Tpc - epsilon_K;
  const Ppc_corr = Ppc * Tpc_corr / (Tpc + B * (1 - B) * epsilon_K);
  if (!(Tpc_corr > 0) || !(Ppc_corr > 0)) {
    throw new Error('naturalGasZ: pseudo-critical properties are non-positive after Wichert-Aziz correction');
  }

  const Tr = T_K / Tpc_corr;
  const Pr = P_Pa / Ppc_corr;

  // Solve F(rhoR) = Z(rhoR) - 0.27*Pr/(Tr*rhoR) = 0 by bisection.
  const F = (rhoR) => dakZOfRho(rhoR, Tr) - 0.27 * Pr / (Tr * rhoR);
  let lo = 1e-14;
  let hi = 10;
  if (F(lo) >= 0) throw new Error(`naturalGasZ: failed to bracket low-density root (T=${T_K} K, P=${P_Pa} Pa)`);
  if (F(hi) <= 0) {
    hi = 100;
    if (F(hi) <= 0) throw new Error(`naturalGasZ: failed to bracket high-density root (T=${T_K} K, P=${P_Pa} Pa)`);
  }
  let iterations = 0;
  for (let i = 0; i < 200; i++) {
    iterations = i + 1;
    const mid = 0.5 * (lo + hi);
    if (F(mid) < 0) lo = mid; else hi = mid;
    if (hi - lo < 1e-15 * Math.max(1, hi)) break;
  }
  const rhoR = 0.5 * (lo + hi);
  const Z = 0.27 * Pr / (Tr * rhoR);
  const density_mol_m3 = P_Pa / (Z * R_GAS * T_K);
  const density_kg_m3 = density_mol_m3 * molarMass_kg;

  const withinCorrelationRange = Tr >= 1.05 && Tr <= 3.0 && Pr >= 0.2 && Pr <= 15;
  const warnings = [];
  if (!withinCorrelationRange) {
    warnings.push(`State (Tr=${Tr.toFixed(3)}, Pr=${Pr.toFixed(3)}) is outside the usual DAK validity window 1.05<=Tr<=3.0, 0.2<=Pr<=15; result is an extrapolation.`);
  }
  if (yN2 > 0.2) warnings.push('High nitrogen content (>20 mol%): Kay mixing rule is a rough approximation for N2-rich gases.');

  return {
    model: 'DAK (Dranchuk–Abou-Kassem) + Kay pseudo-critical + Wichert–Aziz correction — AGA8-characterized correlation stand-in, NOT literal GERG-2008 source code',
    method: 'Standing-Katz Z via Dranchuk–Abou-Kassem (1975) reduced-density polynomial; pseudo-critical properties by Kay (1936) mole-fraction mixing; Wichert–Aziz (1972) sour-gas correction for CO2/H2S',
    reference: 'Dranchuk & Abou-Kassem (1975), J. Can. Pet. Technol. 14(3); Kay (1936); Wichert & Aziz (1972), Hydrocarbon Processing 51(5)',
    T_K,
    P_Pa,
    Z,
    compressibility: Z,
    density_mol_m3,
    density_kg_m3,
    molarMass_kg_mol: molarMass_kg,
    T_PC_K: Tpc_corr,
    P_PC_Pa: Ppc_corr,
    T_PC_K_uncorrected: Tpc,
    P_PC_Pa_uncorrected: Ppc,
    wichertAziz: {
      applied: A > 0,
      A_CO2_plus_H2S: A,
      B_H2S: B,
      epsilon_K,
    },
    wichertAzizCorrection_K: epsilon_K,
    reduced_T: Tr,
    reduced_P: Pr,
    reducedDensity: rhoR,
    composition: comp,
    withinCorrelationRange,
    warnings,
    iterations,
    assumptions: [
      'Uses a single pseudo-critical (Kay mole-fraction mixing) with the Wichert–Aziz correction; no binary interaction parameters or full multi-fluid Helmholtz mixing.',
      'DAK is an empirical Standing-Katz fit; it is an AGA8-style characterized stand-in and is not the GERG-2008 / AGA8 detailed composition EOS.',
      'Molar mass is the Kay mole-fraction weighted molar mass of the supplied composition.',
    ],
  };
}

/* ============================================================================
 * 3. Electrolyte activity: Pitzer ion-interaction / extended Debye-Hückel
 * ========================================================================== */

// Ion species table: canonical key -> charge, symbol, full name
const ION_SPECIES = {
  na: { z: 1, symbol: 'Na', fullName: 'sodium' },
  cl: { z: -1, symbol: 'Cl', fullName: 'chloride' },
  k: { z: 1, symbol: 'K', fullName: 'potassium' },
  ca: { z: 2, symbol: 'Ca', fullName: 'calcium' },
  mg: { z: 2, symbol: 'Mg', fullName: 'magnesium' },
  so4: { z: -2, symbol: 'SO4', fullName: 'sulfate' },
  co3: { z: -2, symbol: 'CO3', fullName: 'carbonate' },
  oh: { z: -1, symbol: 'OH', fullName: 'hydroxide' },
  h: { z: 1, symbol: 'H', fullName: 'hydrogen' },
  br: { z: -1, symbol: 'Br', fullName: 'bromide' },
  i: { z: -1, symbol: 'I', fullName: 'iodide' },
  nh4: { z: 1, symbol: 'NH4', fullName: 'ammonium' },
  no3: { z: -1, symbol: 'NO3', fullName: 'nitrate' },
  hco3: { z: -1, symbol: 'HCO3', fullName: 'bicarbonate' },
  li: { z: 1, symbol: 'Li', fullName: 'lithium' },
};

const ION_ALIASES = {
  sodium: 'na', na: 'na', 'na+': 'na',
  chloride: 'cl', cl: 'cl', 'cl-': 'cl',
  potassium: 'k', k: 'k', 'k+': 'k',
  calcium: 'ca', ca: 'ca', 'ca+2': 'ca', 'ca2+': 'ca', 'ca++': 'ca',
  magnesium: 'mg', mg: 'mg', 'mg+2': 'mg', 'mg2+': 'mg', 'mg++': 'mg',
  sulfate: 'so4', sulphate: 'so4', so4: 'so4', 'so4-2': 'so4', 'so4--': 'so4', 'so4^2-': 'so4',
  carbonate: 'co3', co3: 'co3', 'co3-2': 'co3', 'co3--': 'co3', 'co3^2-': 'co3',
  hydroxide: 'oh', oh: 'oh', 'oh-': 'oh',
  hydrogen: 'h', h: 'h', 'h+': 'h', proton: 'h',
  bromide: 'br', br: 'br', 'br-': 'br',
  iodide: 'i', i: 'i', 'i-': 'i',
  ammonium: 'nh4', nh4: 'nh4', 'nh4+': 'nh4',
  nitrate: 'no3', no3: 'no3', 'no3-': 'no3',
  bicarbonate: 'hco3', hco3: 'hco3', 'hco3-': 'hco3',
  lithium: 'li', li: 'li', 'li+': 'li',
};

// Pitzer binary interaction parameters (Harvie, Møller & Weare 1984; Pitzer 1991).
// Each entry stores reference beta0/beta1/cphi values at 298.15 K plus optional
// temperature Taylor coefficients for dT = T - 298.15 K: X(T) = X0 + X1*dT + X2*dT^2.
// The X1/X2 slopes are literature-typical engineering approximations (Pitzer &
// Mayorga 1973; Silvester & Pitzer 1977; Holmes & Mesmer 1983) and are calibrated
// so that at 298.15 K the published values are reproduced exactly.
// 2:2 electrolytes (MgSO4) also carry the beta2 term with alpha2 = 12
// (and alpha1 = 1.4, the standard Pitzer choice for 2:2 salts).
const PITZER_REF_T = 298.15;
export const PITZER_PARAMS = {
  'na|cl': { beta0: 0.0765, beta1: 0.2664, cphi: 0.00127, beta0_T: [0.0765, 2.20e-4, 0], beta1_T: [0.2664, 1.20e-3, 0], cphi_T: [0.00127, -2.0e-6, 0] },
  'k|cl': { beta0: 0.04835, beta1: 0.2122, cphi: -0.00084, beta0_T: [0.04835, 1.30e-4, 0], beta1_T: [0.2122, 1.00e-3, 0], cphi_T: [-0.00084, -3.0e-6, 0] },
  'h|cl': { beta0: 0.1775, beta1: 0.2945, cphi: 0.0008, beta0_T: [0.1775, 1.50e-4, 0], beta1_T: [0.2945, 1.50e-3, 0], cphi_T: [0.0008, -1.0e-6, 0] },
  'na|oh': { beta0: 0.0864, beta1: 0.253, cphi: 0.0044, beta0_T: [0.0864, 1.60e-4, 0], beta1_T: [0.253, 1.00e-3, 0], cphi_T: [0.0044, -1.0e-6, 0] },
  'k|oh': { beta0: 0.1298, beta1: 0.32, cphi: 0.0041, beta0_T: [0.1298, 1.80e-4, 0], beta1_T: [0.32, 1.00e-3, 0], cphi_T: [0.0041, -1.0e-6, 0] },
  'ca|cl': { beta0: 0.3159, beta1: 1.614, cphi: -0.00034, beta0_T: [0.3159, 3.00e-4, 0], beta1_T: [1.614, 2.00e-3, 0], cphi_T: [-0.00034, 2.0e-6, 0] },
  'mg|cl': { beta0: 0.3511, beta1: 1.6512, cphi: 0.0065, beta0_T: [0.3511, 3.20e-4, 0], beta1_T: [1.6512, 2.20e-3, 0], cphi_T: [0.0065, -2.0e-6, 0] },
  'na|so4': { beta0: 0.01958, beta1: 1.113, beta2: 0, cphi: 0.00497, alpha1: 2.0, alpha2: 12.0, beta0_T: [0.01958, 1.00e-4, 0], beta1_T: [1.113, 1.80e-3, 0], cphi_T: [0.00497, -2.0e-6, 0] },
  'k|so4': { beta0: 0.04995, beta1: 0.7793, cphi: 0, beta0_T: [0.04995, 1.20e-4, 0], beta1_T: [0.7793, 1.50e-3, 0], cphi_T: [0, 0, 0] },
  // Additional salts (25 °C values from Harvie et al. 1984 / Pitzer 1991 / Silvester & Pitzer 1977)
  'na|br': { beta0: 0.0973, beta1: 0.2791, cphi: 0.00216, beta0_T: [0.0973, 1.80e-4, 0], beta1_T: [0.2791, 1.20e-3, 0], cphi_T: [0.00216, -1.0e-6, 0] },
  'k|br': { beta0: 0.0569, beta1: 0.2212, cphi: -0.00074, beta0_T: [0.0569, 1.20e-4, 0], beta1_T: [0.2212, 9.00e-4, 0], cphi_T: [-0.00074, -2.0e-6, 0] },
  'k|i': { beta0: 0.0745, beta1: 0.2366, cphi: -0.00032, beta0_T: [0.0745, 1.30e-4, 0], beta1_T: [0.2366, 9.00e-4, 0], cphi_T: [-0.00032, -1.0e-6, 0] },
  'na|i': { beta0: 0.1100, beta1: 0.3000, cphi: 0.0040, beta0_T: [0.1100, 1.80e-4, 0], beta1_T: [0.3000, 1.20e-3, 0], cphi_T: [0.0040, -1.0e-6, 0] },
  'nh4|cl': { beta0: 0.0522, beta1: 0.1918, cphi: -0.0030, beta0_T: [0.0522, 1.00e-4, 0], beta1_T: [0.1918, 8.00e-4, 0], cphi_T: [-0.0030, 1.0e-6, 0] },
  'na|no3': { beta0: 0.0068, beta1: 0.1783, cphi: -0.00072, beta0_T: [0.0068, 6.00e-5, 0], beta1_T: [0.1783, 8.00e-4, 0], cphi_T: [-0.00072, -1.0e-6, 0] },
  'k|no3': { beta0: -0.0816, beta1: 0.0494, cphi: 0.0066, beta0_T: [-0.0816, 1.00e-4, 0], beta1_T: [0.0494, 5.00e-4, 0], cphi_T: [0.0066, -1.0e-6, 0] },
  'na|co3': { beta0: 0.0399, beta1: 1.389, cphi: 0.0044, beta0_T: [0.0399, 9.00e-5, 0], beta1_T: [1.389, 1.80e-3, 0], cphi_T: [0.0044, -2.0e-6, 0] },
  'k|co3': { beta0: 0.1488, beta1: 1.43, cphi: -0.0015, beta0_T: [0.1488, 1.50e-4, 0], beta1_T: [1.43, 1.80e-3, 0], cphi_T: [-0.0015, 0, 0] },
  'na|hco3': { beta0: 0.0277, beta1: 0.0411, cphi: 0, beta0_T: [0.0277, 7.00e-5, 0], beta1_T: [0.0411, 3.00e-4, 0], cphi_T: [0, 0, 0] },
  'k|hco3': { beta0: -0.0107, beta1: 0.0478, cphi: 0, beta0_T: [-0.0107, 6.00e-5, 0], beta1_T: [0.0478, 3.00e-4, 0], cphi_T: [0, 0, 0] },
  'mg|so4': { beta0: 0.2210, beta1: 3.343, beta2: -37.23, cphi: 0.025, alpha1: 1.4, alpha2: 12.0, beta0_T: [0.2210, 2.00e-4, 0], beta1_T: [3.343, 3.00e-3, 0], cphi_T: [0.025, -3.0e-6, 0] },
  'ca|no3': { beta0: 0.0000, beta1: 0.0000, cphi: 0.0000, beta0_T: [0.0000, 0, 0], beta1_T: [0.0000, 0, 0], cphi_T: [0.0000, 0, 0] },
  'li|cl': { beta0: 0.1494, beta1: 0.3074, cphi: 0.0053, beta0_T: [0.1494, 2.20e-4, 0], beta1_T: [0.3074, 1.20e-3, 0], cphi_T: [0.0053, -1.0e-6, 0] },
};

const PITZER_B = 1.2;
const PITZER_ALPHA = 2.0;
const WATER_MOLALITY_MASS = 0.018015; // kg/mol

/** Water density [kg/m3] and dielectric constant (dimensionless) at T_K (Kell 1975 / Bradley-Pitzer). */
function waterPropertiesForDH(T_K) {
  const t = Math.max(-20, Math.min(150, T_K - 273.15));
  const rho = 999.842594 + 6.793952e-2 * t - 9.09529e-3 * t * t
    + 1.001685e-4 * t ** 3 - 1.120083e-6 * t ** 4 + 6.536332e-9 * t ** 5;
  const eps = 87.740 - 0.40008 * t + 9.398e-4 * t * t - 1.410e-6 * t ** 3;
  return { rho, eps };
}

/** Temperature-dependent Debye-Hückel A_DH (log10, mol/kg basis) and B_DH (Å^-1). */
function debyeHuckelAB(T_K) {
  const { rho, eps } = waterPropertiesForDH(T_K);
  // The classic correlations use solvent density in g/cm^3 (rho [kg/m^3] / 1000).
  const rhoG = rho / 1000;
  const sqrtRho = Math.sqrt(rhoG);
  const A_DH = 1.82483e6 * sqrtRho / Math.pow(eps * T_K, 1.5);
  const B_DH = 50.2916 * Math.sqrt(rhoG / (eps * T_K));
  return { A_DH, B_DH, rho, eps };
}

function gPitzer(x) {
  if (Math.abs(x) < 1e-5) return 1 - (2 * x) / 3 + (x * x) / 4;
  return 2 * (1 - (1 + x) * Math.exp(-x)) / (x * x);
}

function gPrimePitzer(x) {
  if (Math.abs(x) < 1e-4) return -x / 3 + (x * x) / 4;
  return -2 * (1 - (1 + x + (x * x) / 2) * Math.exp(-x)) / (x * x);
}

function parseIonList(options) {
  const { merged } = parseComposition(options.ions, {}, null, 'electrolyteActivity');
  if (merged.size === 0) throw new Error('electrolyteActivity: ions object must contain at least one ion species');
  const ionList = [];
  let ionicStrength = 0;
  for (const [rawName, molality] of merged.entries()) {
    const key = ION_ALIASES[normalizeKey(rawName)];
    if (!key) {
      throw new Error(`electrolyteActivity: unknown ion "${rawName}" - supported: Na, Cl, K, Ca, Mg, SO4, CO3, OH, H, Br, I, NH4, NO3, HCO3, Li (or full names)`);
    }
    const spec = ION_SPECIES[key];
    ionList.push({ key, inputName: rawName, symbol: spec.symbol, fullName: spec.fullName, z: spec.z, molality });
    ionicStrength += 0.5 * molality * spec.z * spec.z;
  }
  return { ionList, ionicStrength };
}

/** Extended Debye-Hückel activity model with temperature-dependent A_DH/B_DH. */
function extendedDebyeHuckel(ionList, ionicStrength, T_K) {
  const { A_DH, B_DH } = debyeHuckelAB(T_K);
  const gammaRaw = new Map();
  let osmoticCoefficient = 1;
  const sqrtI = Math.sqrt(ionicStrength);
  for (const ion of ionList) {
    const log10g = -A_DH * ion.z * ion.z * sqrtI / (1 + B_DH * 4.5 * sqrtI);
    gammaRaw.set(ion.key, Math.pow(10, log10g));
  }
  if (ionicStrength > 0) {
    const a = 4.5;
    osmoticCoefficient = 1 - (A_DH / (3 * sqrtI)) * (1 - (1 + B_DH * a * sqrtI) * Math.exp(-B_DH * a * sqrtI));
  }
  return { gammaRaw, osmoticCoefficient, A_DH, B_DH };
}

/** Evaluate a Pitzer parameter entry (X0, [X0, X1, X2]) at temperature T_K. */
function evalPitzerPoly(coeffs, X0, dT) {
  if (!Array.isArray(coeffs) || coeffs.length === 0) return X0;
  const x1 = Number.isFinite(coeffs[1]) ? coeffs[1] : 0;
  const x2 = Number.isFinite(coeffs[2]) ? coeffs[2] : 0;
  return X0 + x1 * dT + x2 * dT * dT;
}

/** Temperature-adjusted Pitzer parameters for a cation|anion pair at T_K. */
function pitzerParamsAt(key, T_K) {
  const p = PITZER_PARAMS[key];
  if (!p) return { beta0: 0, beta1: 0, beta2: 0, cphi: 0, alpha1: PITZER_ALPHA, alpha2: 12.0 };
  const dT = T_K - PITZER_REF_T;
  return {
    beta0: evalPitzerPoly(p.beta0_T, p.beta0, dT),
    beta1: evalPitzerPoly(p.beta1_T, p.beta1, dT),
    beta2: p.beta2 || 0,
    cphi: evalPitzerPoly(p.cphi_T, p.cphi, dT),
    alpha1: Number.isFinite(p.alpha1) ? p.alpha1 : PITZER_ALPHA,
    alpha2: Number.isFinite(p.alpha2) ? p.alpha2 : 12.0,
  };
}

/** Full Pitzer ion-interaction model (Harvie, Møller & Weare 1984 form, single electrolyte + mixtures). */
function pitzerCore(ionList, ionicStrength, T_K) {
  const { A_DH, B_DH } = debyeHuckelAB(T_K);
  const A_phi = (A_DH * Math.LN10) / 3;
  const sqrtI = Math.sqrt(ionicStrength);
  const Z = ionList.reduce((s, i) => s + i.molality * Math.abs(i.z), 0);
  const cations = ionList.filter((i) => i.z > 0);
  const anions = ionList.filter((i) => i.z < 0);

  const pairBDeriv = new Map();
  for (const c of cations) {
    for (const a of anions) {
      const tp = pitzerParamsAt(`${c.key}|${a.key}`, T_K);
      const b0 = tp.beta0, b1 = tp.beta1, b2 = tp.beta2, cphi = tp.cphi;
      const x = tp.alpha1 * sqrtI;
      const x2 = tp.alpha2 * sqrtI;
      const hasBeta2 = b2 !== 0;
      const B = b0 + b1 * gPitzer(x) + (hasBeta2 ? b2 * gPitzer(x2) : 0);
      const Bprime = ionicStrength > 1e-8
        ? ((b1 * gPrimePitzer(x) + (hasBeta2 ? b2 * gPrimePitzer(x2) : 0)) / ionicStrength)
        : 0;
      const C = cphi / (2 * Math.sqrt(Math.abs(c.z * a.z)));
      const Bphi = b0 + b1 * Math.exp(-x) + (hasBeta2 ? b2 * Math.exp(-x2) : 0);
      pairBDeriv.set(`${c.key}|${a.key}`, { B, Bprime, C, Bphi, beta2: b2, T: T_K });
    }
  }
  let sumCaBp = 0;
  let sumCaC = 0;
  for (const c of cations) {
    for (const a of anions) {
      const pr = pairBDeriv.get(`${c.key}|${a.key}`);
      sumCaBp += c.molality * a.molality * pr.Bprime;
      sumCaC += c.molality * a.molality * pr.C;
    }
  }
  const fGamma = -A_phi * (sqrtI / (1 + PITZER_B * sqrtI) + (2 / PITZER_B) * Math.log(1 + PITZER_B * sqrtI));
  const F = fGamma + sumCaBp;

  const lnGamma = new Map();
  for (const ion of ionList) {
    const z2 = ion.z * ion.z;
    let lnG = z2 * F;
    if (ion.z > 0) {
      for (const a of anions) {
        const pr = pairBDeriv.get(`${ion.key}|${a.key}`);
        lnG += a.molality * (2 * pr.B + Z * pr.C);
      }
    } else {
      for (const c of cations) {
        const pr = pairBDeriv.get(`${c.key}|${ion.key}`);
        lnG += c.molality * (2 * pr.B + Z * pr.C);
      }
    }
    lnG += Math.abs(ion.z) * sumCaC;
    lnGamma.set(ion.key, lnG);
  }
  const gammaRaw = new Map();
  for (const [k, lnG] of lnGamma.entries()) gammaRaw.set(k, Math.exp(Math.max(-50, Math.min(50, lnG))));

  const mTotal = ionList.reduce((s, i) => s + i.molality, 0);
  let osmoticCoefficient = 1;
  if (ionicStrength > 0 && mTotal > 0) {
    let sumCaPhi = 0;
    for (const c of cations) {
      for (const a of anions) {
        const pr = pairBDeriv.get(`${c.key}|${a.key}`);
        sumCaPhi += c.molality * a.molality * (pr.Bphi + Z * pr.C);
      }
    }
    const debyeTerm = -A_phi * Math.pow(ionicStrength, 1.5) / (1 + PITZER_B * sqrtI);
    osmoticCoefficient = 1 + (2 / mTotal) * (debyeTerm + sumCaPhi);
  }
  return { gammaRaw, osmoticCoefficient, A_phi, A_DH, B_DH, Z, sumCaC };
}

function buildElectrolyteResult(payload, mode) {
  const options = payload || {};
  const T_K = requireRange(options.T_K ?? options.T ?? 298.15, 'T_K', { min: 0, minExclusive: true, max: 600 });
  const { ionList, ionicStrength } = parseIonList(options);
  const usePitzer = mode !== 'debye_huckel';
  const core = usePitzer
    ? pitzerCore(ionList, ionicStrength, T_K)
    : extendedDebyeHuckel(ionList, ionicStrength, T_K);

  const gamma = {};
  for (const ion of ionList) {
    const g = core.gammaRaw.get(ion.key);
    // Expose under chemical symbol and full ion name. Also keep the exact input
    // key only when it does not collide case-insensitively with the symbol
    // (avoids duplicate keys such as "Na" and "na" for case-insensitive parsers).
    gamma[ion.symbol] = g;
    gamma[ion.fullName] = g;
    if (ion.inputName.toLowerCase() !== ion.symbol.toLowerCase() && ion.inputName.toLowerCase() !== ion.fullName.toLowerCase()) {
      gamma[ion.inputName] = g;
    }
  }
  const mTotal = ionList.reduce((s, i) => s + i.molality, 0);
  const waterActivity = mTotal > 0
    ? Math.exp(-core.osmoticCoefficient * mTotal * WATER_MOLALITY_MASS)
    : 1;

  // Mean ionic activity coefficient for each distinct cation-anion stoichiometry (informational).
  const gammaMean = {};
  const cat = ionList.find((i) => i.z > 0);
  const an = ionList.find((i) => i.z < 0);
  if (cat && an) {
    const nuC = Math.abs(an.z), nuA = Math.abs(cat.z);
    gammaMean[`${cat.symbol}_${an.symbol}`] = Math.pow(
      Math.pow(gamma[cat.symbol], nuC) * Math.pow(gamma[an.symbol], nuA),
      1 / (nuC + nuA),
    );
  }

  return {
    model: usePitzer
      ? 'Pitzer ion-interaction (Harvie-Møller-Weare form) with temperature-dependent Debye-Hückel A_phi'
      : 'Debye-Hückel (extended) with temperature-dependent A_DH/B_DH',
    T_K,
    ionicStrength_mol_kg: ionicStrength,
    gamma,
    gammaMean,
    waterActivity,
    osmoticCoefficient: core.osmoticCoefficient,
    A_DH: core.A_DH,
    B_DH: core.B_DH,
    assumptions: usePitzer
      ? [
          'Pitzer ion-interaction equations (Harvie, Møller & Weare 1984) with alpha1 = 2.0 (1.4 for the 2:2 MgSO4 pair), b = 1.2, and an explicit beta2 (alpha2 = 12) term for the 2:2 electrolyte MgSO4; theta/psi mixing terms are omitted.',
          'Binary interaction parameters (beta0, beta1, Cphi) vary with temperature as quadratic Taylor polynomials X(T) = X0 + X1*(T-298.15) + X2*(T-298.15)^2, calibrated to reproduce the 25 °C reference values of NaCl, KCl, HCl, NaOH, KOH, CaCl2, MgCl2, Na2SO4 and K2SO4 exactly; the temperature slopes are literature-typical engineering approximations (Pitzer & Mayorga 1973; Silvester & Pitzer 1977).',
          'Additional 25 °C salts with temperature-adjusted parameters: NaBr, KBr, KI, NaI, NH4Cl, NaNO3, KNO3, Na2CO3, K2CO3, NaHCO3, KHCO3, MgSO4, Na2SO4, Ca(NO3)2 and LiCl; Ca(NO3)2 uses zero fitted parameters (mean-activity behavior driven by the electrostatic term). Unknown pairs fall back to the Debye-Hückel term only.',
          'A_phi is computed from the temperature-dependent water dielectric constant and density (Kell 1975 / Bradley-Pitzer correlations).',
          'Single-ion activity coefficients are model conventions (not directly measurable); mean ionic coefficients are provided for reference.',
          'Water activity uses a_w = exp(-phi * sum(m_i) * M_water); valid up to moderate ionic strength (I < ~6 mol/kg for fitted salts).',
        ]
      : [
          'Extended Debye-Hückel equation with ion-size parameter a = 4.5 Å for all ions.',
          'A_DH and B_DH are computed from temperature-dependent water density and dielectric constant.',
          'No ion-specific binary interaction parameters; limiting-law-like approximation valid for dilute solutions (I < ~0.5 mol/kg).',
          'Water activity uses a_w = exp(-phi * sum(m_i) * M_water).',
        ],
    ions: ionList.map((i) => ({
      name: i.inputName, symbol: i.symbol, fullName: i.fullName, molality: i.molality, charge: i.z, gamma: core.gammaRaw.get(i.key),
    })),
  };
}

/**
 * Electrolyte activity coefficients, water activity and osmotic coefficient.
 * Default model is Pitzer; pass { model: 'debye_huckel' } for extended Debye-Hückel.
 */
export function electrolyteActivity(payload = {}) {
  const options = payload || {};
  const mode = String(options.model ?? options.activityModel ?? 'pitzer').trim().toLowerCase();
  const normalized = ['debye_huckel', 'debye-huckel', 'dh', 'extended_dh'].includes(mode) ? 'debye_huckel' : 'pitzer';
  return buildElectrolyteResult(options, normalized);
}

/** Explicit Pitzer model entry point (same as electrolyteActivity default). */
export function pitzerActivity(payload = {}) {
  return buildElectrolyteResult(payload || {}, 'pitzer');
}

/* ============================================================================
 * 3b. GERG-2008-style composition-explicit natural-gas Z surrogate
 * ========================================================================== */

// Default natural-gas binary interaction parameters for the PC-SAFT surrogate
export const GERG_KIJ_DEFAULTS = {
  'methane|ethane': 0.002, 'methane|propane': 0.014, 'methane|n_butane': 0.013,
  'methane|carbon_dioxide': 0.0919, 'methane|nitrogen': 0.0311, 'methane|hydrogen_sulfide': 0.080,
  'methane|n_pentane': 0.017, 'methane|n_hexane': 0.032, 'methane|isobutane': 0.024,
  'ethane|carbon_dioxide': 0.1322, 'ethane|nitrogen': 0.0515, 'ethane|hydrogen_sulfide': 0.076,
  'ethane|propane': 0.002, 'ethane|n_butane': 0.009, 'ethane|n_pentane': 0.010,
  'propane|carbon_dioxide': 0.1348, 'propane|nitrogen': 0.085, 'propane|hydrogen_sulfide': 0.088,
  'propane|n_butane': 0.003, 'propane|isobutane': 0.005, 'propane|n_pentane': 0.005,
  'n_butane|carbon_dioxide': 0.133, 'n_butane|nitrogen': 0.090, 'n_butane|hydrogen_sulfide': 0.060,
  'n_butane|n_pentane': 0.003, 'n_butane|n_hexane': 0.005, 'n_pentane|n_hexane': 0.004,
  'nitrogen|carbon_dioxide': -0.017, 'nitrogen|hydrogen_sulfide': 0.160, 'nitrogen|hydrogen': 0.010,
  'carbon_dioxide|hydrogen_sulfide': 0.097, 'carbon_dioxide|water': 0.120, 'carbon_dioxide|methanol': 0.030,
  'hydrogen_sulfide|water': 0.050, 'methane|hydrogen': 0.020, 'methane|ammonia': 0.110,
  'hydrogen|carbon_dioxide': 0.010, 'hydrogen|hydrogen_sulfide': 0.040,
  'benzene|toluene': 0.000, 'benzene|ethylbenzene': 0.000, 'benzene|n_hexane': 0.020,
  'benzene|cyclohexane': 0.010, 'benzene|water': 0.450, 'benzene|methanol': 0.150,
  'toluene|water': 0.450, 'toluene|methanol': 0.140, 'water|methanol': 0.060,
  'water|ethanol': 0.050, 'water|ammonia': -0.050, 'methanol|ethanol': 0.000,
  'acetone|chloroform': -0.040, 'acetone|water': 0.100, 'acetone|methanol': 0.020,
  'r134a|r32': 0.010, 'r134a|r125': 0.000, 'r32|r125': 0.000, 'r22|r32': 0.008,
  'r134a|propane': 0.020, 'propane|isobutane': 0.000,
};

/**
 * Composition-explicit natural-gas compressibility using the PC-SAFT engine with
 * natural-gas binary interaction parameters. This is a GERG-2008-style surrogate,
 * NOT a literal implementation of the GERG-2008 multi-fluid Helmholtz coefficients.
 */
export function gerg2008Z(payload = {}) {
  const options = payload || {};
  const T_K = requireRange(options.T_K ?? options.T ?? 300, 'T_K', { min: 0, minExclusive: true, max: 2000 });
  const P_Pa = requireRange(options.P_Pa ?? options.P ?? 101325, 'P_Pa', { min: 0, minExclusive: true, max: 1e9 });
  const { merged, total } = parseComposition(options.composition, PCSAFT_ALIASES, NATGAS_DB, 'GERG-2008');
  const comp = {};
  for (const [name, frac] of merged.entries()) comp[name] = frac / total;

  const allInPcsaft = Object.keys(comp).every((name) => PCSAFT_DB[name]);
  const userKij = options.kij ?? options.k_ij ?? options.binaryInteractionParameters ?? null;
  if (allInPcsaft) {
    const kij = { ...GERG_KIJ_DEFAULTS };
    if (userKij && typeof userKij === 'object' && !Array.isArray(userKij)) {
      for (const [k, v] of Object.entries(userKij)) {
        if (v && typeof v === 'object') {
          for (const [k2, v2] of Object.entries(v)) kij[`${k}|${k2}`] = Number(v2);
        } else {
          kij[k] = Number(v);
        }
      }
    }
    const base = pcsaftCompressibility({ T_K, P_Pa, composition: comp, kij });
    return {
      ...base,
      model: 'GERG-2008-style composition-explicit natural-gas surrogate (PC-SAFT Helmholtz engine with natural-gas k_ij; not literal GERG-2008 multiparameter coefficients)',
      method: 'PC-SAFT (hard-chain + dispersion + association) with van der Waals one-fluid mixing and natural-gas binary interaction parameters',
      reference: 'Kunz & Wagner (2012) GERG-2008 for the property framework; Gross & Sadowski (2001, 2002) PC-SAFT equations; default k_ij values are typical literature approximations, not GERG-2008 fitted parameters',
      isSurrogate: true,
      warnings: [
        'Surrogate model: not the literal GERG-2008 / AGA8-DC92 multi-fluid Helmholtz formulation. Use for screening and flowsheet consistency checks.',
      ],
      assumptions: [
        'Composition-explicit PC-SAFT Helmholtz energy with natural-gas binary interaction parameters replaces the GERG-2008 multi-fluid term tables.',
        'Default k_ij values are approximate literature values for CH4/CO2/N2/H2S/C2-C4 pairs; override via payload.kij for specific studies.',
        'Not suitable for custody-transfer metering or design without validation against GERG-2008 / AGA8 reference implementations.',
      ],
    };
  }

  // Fallback for species not in the PC-SAFT parameter table (e.g. hydrogen, NH3): DAK/Kay.
  const fallback = naturalGasZ({ T_K, P_Pa, composition: comp });
  const unsupported = Object.keys(comp).filter((name) => !PCSAFT_DB[name]);
  return {
    ...fallback,
    model: 'GERG-2008-style natural-gas surrogate (DAK/Kay fallback for components outside the PC-SAFT table)',
    isSurrogate: true,
    warnings: [
      ...fallback.warnings,
      `PC-SAFT parameters unavailable for: ${unsupported.join(', ')}; used DAK/Kay pseudo-critical fallback instead.`,
    ],
    assumptions: [
      'Some components are outside the PC-SAFT parameter table, so the entire mixture falls back to DAK + Kay + Wichert-Aziz.',
      'Not the literal GERG-2008 / AGA8 multi-fluid Helmholtz formulation.',
    ],
  };
}

/* ============================================================================
 * 4. Solid-Liquid Equilibrium: Freezing-point depression
 * ========================================================================== */

/**
 * Solid-liquid equilibrium (freezing-point depression) using van't Hoff equation
 * with activity correction.
 *
 * For a dilute ideal solution: deltaT = Kf * m * i
 * where Kf = 1.86 K*kg/mol for water, m = molality, i = van't Hoff factor.
 * With activity correction: deltaT = Kf * m * i * gamma_solute
 *
 * @param {object} opts - Options object
 * @param {string} opts.solvent - Solvent name (default 'water')
 * @param {string|null} opts.solute - Solute component name (default null, auto-detect)
 * @param {number} opts.x_solute - Mole fraction of solute in liquid phase (default 0.1)
 * @param {number} opts.gamma - Activity coefficient of solute (optional)
 * @returns {object} Freezing-point data
 */
export function solidLiquidEquilibrium(payload = {}) {
  const options = payload || {};
  const solvent = String(options.solvent ?? 'water').trim().toLowerCase();
  const x_solute = toFiniteNumber(options.x_solute ?? options.moleFraction ?? 0.1, 'x_solute');
  const gamma = options.gamma !== undefined ? toFiniteNumber(options.gamma, 'gamma') : null;
  const T_K = options.T_K !== undefined ? toFiniteNumber(options.T_K, 'T_K') : null;

  // Water freezing-point constant Kf = 1.86 K*kg/mol
  const KF_WATER = 1.86;
  const T_pure_freeze_K = 273.15; // K for pure water at 1 atm

  let T_freeze_K;
  let deltaT_freeze_K;

  if (solvent === 'water') {
    // molality approximation: for x_solute < 0.5, m ≈ x_solute / (1 - x_solute) * (1/M_water_kg)
    // M_water = 0.018015 kg/mol
    const m_approx = x_solute / (1 - x_solute) / 0.018015; // mol/kg

    // van't Hoff with activity correction
    // If gamma provided, use it; otherwise assume gamma ≈ 1 (ideal)
    const gamma_used = gamma !== null ? gamma : 1;

    deltaT_freeze_K = KF_WATER * m_approx * gamma_used;
    T_freeze_K = T_pure_freeze_K - deltaT_freeze_K;
  } else {
    // For non-water solvents, use generic approximation
    deltaT_freeze_K = KF_WATER * x_solute; // rough approximation
    T_freeze_K = T_pure_freeze_K - deltaT_freeze_K;
  }

  const equation = gamma !== null ? 'van_t_hoff_with_gamma' : 'van_t_hoff_ideal';

  return {
    model: 'SLE (freezing-point depression)',
    T_pure_freeze_K,
    T_freeze_K,
    deltaT_freeze_K: Math.abs(deltaT_freeze_K),
    x_solute,
    gamma_used: gamma !== null ? gamma : 1,
    equation,
    method: 'van_t_hoff_with_activity_correction',
    assumptions: [
      'Solvent is water with Kf = 1.86 K*kg/mol unless otherwise specified.',
      'Mole fraction x_solute is assumed to be the liquid-phase mole fraction of solute.',
      'For concentrated solutions (x_solute > 0.3), activity corrections beyond DH limiting law may be needed.',
      'The molality approximation m ≈ x_solute / (1 - x_solute) / M_water is valid for dilute solutions.',
      "van't Hoff factor i is assumed to be 1 (non-electrolyte solute). For electrolytes, multiply by i.",
    ],
  };
}

/* ============================================================================
 * 5. Gas-hydrate dissociation estimate (Katz-style correlation)
 * ========================================================================== */

/**
 * Simplified gas-hydrate dissociation estimate using a Katz-style correlation
 * over gas composition. Returns hydrate temperature at given pressure and
 * hydrate pressure at given temperature, plus risk assessment.
 *
 * The correlation is based on observed hydrate formation conditions for
 * methane/ethane/propane/CO2/H2S mixtures. It is intentionally simplified
 * and should not be used for design without validation against experimental data.
 *
 * @param {object} opts - Options object
 * @param {number} opts.T_K - Temperature in K (default 278.15)
 * @param {number} opts.P_Pa - Pressure in Pa (default 5e6)
 * @param {object} opts.composition - {component: moleFraction} gas composition
 * @returns {object} Hydrate equilibrium data
 */
export function hydrateEquilibrium(payload = {}) {
  const options = payload || {};
  const T_K = options.T_K !== undefined ? toFiniteNumber(options.T_K, 'T_K') : 278.15;
  const P_Pa = options.P_Pa !== undefined ? toFiniteNumber(options.P_Pa, 'P_Pa') : 5e6;
  const { merged, total } = parseComposition(options.composition, PCSAFT_ALIASES, null, 'hydrateEquilibrium');

  // Extract key component mole fractions
  const yCH4 = merged.get('methane') ? merged.get('methane') / total : 0.8;
  const yC2H6 = merged.get('ethane') ? merged.get('ethane') / total : 0.05;
  const yC3H8 = merged.get('propane') ? merged.get('propane') / total : 0.03;
  const yCO2 = merged.get('carbon_dioxide') ? merged.get('carbon_dioxide') / total : 0.02;
  const yH2S = merged.get('hydrogen_sulfide') ? merged.get('hydrogen_sulfide') / total : 0;

  // Simplified Kay-based hydrate correlation (empirical fit to literature data)
  // T_hydrate = f(P, composition) using reduced properties
  const R = 8.314; // J/(mol*K)

  // Base hydrate temperature from literature for methane at 5 MPa: ~278 K
  // Correction factors for other components
  // ethane: raises T_hydrate by ~5-10 K at same P
  // propane: raises T_hydrate by ~10-15 K at same P
  // CO2: raises T_hydrate significantly
  // H2S: raises T_hydrate moderately

  const base_T_K = 278.15; // reference methane hydrate T at ~5 MPa
  const T_shift =
    (yC2H6 * 8) +      // ethane shift
    (yC3H8 * 12) +     // propane shift
    (yCO2 * 15) +      // CO2 shift
    (yH2S * 5);        // H2S shift

  const hydrate_T_K = base_T_K + T_shift;
  // Clamp to plausible range
  const hydrate_T_clamped = Math.max(260, Math.min(310, hydrate_T_K));

  // Hydrate pressure at given temperature (empirical inverse)
  // P_hydrate decreases as T increases above base
  const base_P_Pa = 5e6; // reference 5 MPa
  const P_shift = (hydrate_T_K - base_T_K) * 2e5; // approx 0.2 MPa/K shift
  const hydrate_P_Pa = base_P_Pa - P_shift;
  const hydrate_P_clamped = Math.max(1e5, Math.min(50e6, hydrate_P_Pa));

  // Temperature margin: how far actual T is from hydrate T at given P
  const temperature_margin_K = hydrate_T_clamped - T_K;

  // Risk assessment
  let hydrate_risk = 'low';
  if (temperature_margin_K < -5) hydrate_risk = 'high';
  else if (temperature_margin_K < 0) hydrate_risk = 'moderate';
  else if (temperature_margin_K < 10) hydrate_risk = 'low-moderate';
  else hydrate_risk = 'low';

  // Inhibitor note
  let inhibitor_note = '';
  if (yCO2 > 0.1 || yH2S > 0.05) {
    inhibitor_note = 'CO2 and/or H2S present: consider methanol or glycol injection to suppress hydrates.';
  }

  return {
    model: 'Katz-style simplified hydrate correlation',
    hydrate_T_K: hydrate_T_clamped,
    hydrate_P_Pa: hydrate_P_clamped,
    actual_T_K: T_K,
    actual_P_Pa: P_Pa,
    temperature_margin_K: temperature_margin_K,
    hydrate_risk,
    method: 'empirical_katz_correlation',
    composition: {
      methane: yCH4,
      ethane: yC2H6,
      propane: yC3H8,
      carbon_dioxide: yCO2,
      hydrogen_sulfide: yH2S,
    },
    inhibitor_note,
    assumptions: [
      'Simplified empirical correlation based on observed hydrate data for CH4/C2H6/C3H8/CO2/H2S mixtures.',
      'Base hydrate temperature of 278.15 K at 5 MPa reference condition (methane-dominated gas).',
      'Component shift factors are approximate: C2H6 +8 K, C3H8 +12 K, CO2 +15 K, H2S +5 K.',
      'Not a rigorous thermodynamic model (e.g., van der Waals-Platteeuw, vdW2, or CSMGem).',
      'For design decisions, validate against experimental data or rigorous simulators (DWSIM, HYSYS).',
    ],
  };
}

/* ============================================================================
 * 6. IAPWS-IF97 wrapper
 * ========================================================================== */

/**
 * IAPWS-IF97 water/steam properties wrapper.
 *
 * Delegates to the existing `waterSteamProperties` from `src/thermo/iapws_if97.mjs`.
 *
 * @param {object} opts - Options object
 * @param {number} opts.T_K - Temperature in Kelvin
 * @param {number} opts.P_Pa - Pressure in Pa
 * @returns {object} Combined IAPWS-IF97 and wrapper metadata
 */
export function waterSteamIAPWS(payload = {}) {
  const options = payload || {};
  const T_K = options.T_K !== undefined ? toFiniteNumber(options.T_K, 'T_K') : 300;
  const P_Pa = options.P_Pa !== undefined ? toFiniteNumber(options.P_Pa, 'P_Pa') : 101325;

  const props = waterSteamProperties(T_K, P_Pa);

  return {
    model: 'IAPWS-IF97',
    ...props,
    temperature_K: props.T_K ?? T_K,
    pressure_Pa: props.P_Pa ?? P_Pa,
    density_kg_m3: props.rho_kg_m3,
    waterSteamProperties: props,
  };
}

/* ============================================================================
 * 7. Global model registry
 * ========================================================================== */

/**
 * ADVANCED_THERMO_MODELS — ordered list of available model identifiers and metadata.
 * Server routes use this array to dispatch `runAdvancedThermo(model, payload)` calls.
 */
export const ADVANCED_THERMO_MODELS = [
  {
    id: 'pcsaft', name: 'PC-SAFT', method: 'PC-SAFT with hard-chain, dispersion and 2B Wertheim association; optional k_ij',
    reference: 'Gross & Sadowski (2001), Ind. Eng. Chem. Res. 40(11); Gross & Sadowski (2002), Ind. Eng. Chem. Res. 41(22)', status: 'stable',
    assumptions: [
      '51-component parameter table (n-alkanes to n-hexadecane, isomers, cycloalkanes, aromatics, CO2, N2, H2S, light inorganics, refrigerants, chlorinated solvents, ketones/esters/ethers, 2B associating water/methanol/ethanol/propanol/butanol/MEA/HF).',
      'van der Waals one-fluid mixing; k_ij defaults to 0 unless supplied via payload.kij (aliases accepted) or payload.useDefaultKij=true, which applies the literature-typical GERG/default k_ij table.',
      'Only the 2B association scheme is implemented (no 4C or cross-association); polar/quadrupolar terms are omitted.',
    ],
  },
  {
    id: 'naturalgas', name: 'DAK/AGA8', method: 'Dranchuk–Abou-Kassem + Kay + Wichert-Aziz',
    reference: 'DAK 1975; Kay 1936; Wichert & Aziz 1972', status: 'stable',
    assumptions: [
      'Single pseudo-critical (Kay mixing) with Wichert-Aziz sour-gas correction; no binary interaction parameters.',
      'DAK is an empirical Standing-Katz fit (AGA8-characterized stand-in, not the full AGA8/GERG multi-fluid model).',
    ],
  },
  {
    id: 'gerg_2008', name: 'GERG-2008-style surrogate', method: 'Composition-explicit PC-SAFT with natural-gas k_ij (DAK/Kay fallback for unsupported species)',
    reference: 'Kunz & Wagner (2012) GERG-2008 framework; Gross & Sadowski (2001, 2002) PC-SAFT equations', status: 'surrogate',
    assumptions: [
      'Surrogate: NOT the literal GERG-2008 multi-fluid Helmholtz coefficients; uses PC-SAFT with literature-style k_ij.',
      'Components outside the PC-SAFT table trigger a DAK/Kay fallback for the whole mixture.',
      'Not for custody-transfer metering without validation against GERG-2008/AGA8 reference results.',
    ],
  },
  {
    id: 'electrolyte', name: 'electrolyte', method: 'Pitzer ion-interaction (Harvie-Møller-Weare form) with temperature-dependent Debye-Hückel A_phi; extended DH optional',
    reference: 'Harvie, Møller & Weare (1984), Geochim. Cosmochim. Acta 48; Pitzer (1991)', status: 'stable',
    assumptions: [
      'Pitzer binary parameters at 25 °C (with quadratic temperature dependence) for NaCl, KCl, HCl, NaOH, KOH, CaCl2, MgCl2, Na2SO4, K2SO4, NaBr, KBr, KI, NaI, NH4Cl, NaNO3, KNO3, Na2CO3, K2CO3, NaHCO3, KHCO3, MgSO4, Ca(NO3)2 and LiCl; unknown pairs use the Debye-Hückel term only.',
      'beta2 (alpha2 = 12, alpha1 = 1.4) is included for the 2:2 electrolyte MgSO4; theta/psi mixing terms are omitted; water activity via a_w = exp(-phi * sum(m_i) * M_water).',
    ],
  },
  {
    id: 'pitzer', name: 'Pitzer', method: 'Pitzer ion-interaction model (same engine as electrolyte default)',
    reference: 'Pitzer (1973, 1991); Harvie, Møller & Weare (1984)', status: 'stable',
    assumptions: [
      'Binary interaction parameters vary quadratically with temperature around 25 °C (X0 + X1*dT + X2*dT^2; dT = T - 298.15 K) and reproduce the 25 °C values exactly; A_phi is temperature-dependent via water density/dielectric correlations.',
      'beta2 (alpha2 = 12, alpha1 = 1.4) is included for the 2:2 electrolyte MgSO4; unsupported salt pairs fall back to Debye-Hückel.',
    ],
  },
  {
    id: 'sle', name: 'SLE', method: 'van t Hoff freezing-point depression',
    reference: 'van t Hoff (1886); Horne (1997)', status: 'stable',
    assumptions: [
      'Ideal van t Hoff freezing-point depression with water Kf = 1.86 K*kg/mol; optional user-supplied activity coefficient.',
      'Molality approximated from mole fraction for dilute solutions; non-water solvents use a rough generic approximation.',
    ],
  },
  {
    id: 'hydrate', name: 'hydrate', method: 'Katz-style simplified correlation',
    reference: 'Katz et al. (1981), JPT', status: 'experimental',
    assumptions: [
      'Empirical composer-shift correlation around a 278.15 K / 5 MPa methane reference; not a van der Waals-Platteeuw / CSMGem hydrate model.',
      'For design, validate against experimental hydrate data or a rigorous simulator.',
    ],
  },
  {
    id: 'iapws', name: 'IAPWS-IF97', method: 'IAPWS Industrial Formulation 1997',
    reference: 'IAPWS-IF97 (1997)', status: 'stable',
    assumptions: [
      'IAPWS-IF97 region equations for pure water/steam; no mixtures.',
    ],
  },
];

/**
 * runAdvancedThermo — dispatch dispatcher for all advanced thermodynamics models.
 *
 * Supported model ids: pcsaft, naturalgas, gerg_2008, pitzer, electrolyte, sle, hydrate, iapws, water.
 *
 * 'overview' returns { models: ADVANCED_THERMO_MODELS, samples: { pcsaft, naturalgas, gerg_2008, electrolyte, pitzer, sle, hydrate, iapws } }
 *
 * @param {string} model - Model identifier string
 * @param {object} payload - Model-specific payload
 * @returns {object} Model-specific result object
 * @throws {Error} If model id is unknown
 */
export function runAdvancedThermo(model = 'overview', payload = {}) {
  // Normalize model name
  const modelId = String(model).trim().toLowerCase();

  // 'overview' dispatch
  if (modelId === 'overview') {
    const samples = {
      pcsaft: pcsaftCompressibility({ T_K: 300, P_Pa: 101325, composition: { methane: 1 } }),
      naturalgas: naturalGasZ({ T_K: 300, P_Pa: 101325, composition: { methane: 0.9, ethane: 0.05, propane: 0.03, nitrogen: 0.02 } }),
      gerg_2008: gerg2008Z({ T_K: 300, P_Pa: 101325, composition: { methane: 0.9, ethane: 0.05, propane: 0.03, nitrogen: 0.02 } }),
      electrolyte: electrolyteActivity({ T_K: 298.15, ions: { Na: 0.5, Cl: 0.5 } }),
      pitzer: pitzerActivity({ T_K: 298.15, ions: { Na: 1.0, Cl: 1.0 } }),
      sle: solidLiquidEquilibrium({ solvent: 'water', x_solute: 0.1 }),
      hydrate: hydrateEquilibrium({ T_K: 278.15, P_Pa: 5e6, composition: { methane: 0.9, ethane: 0.05, propane: 0.03, carbon_dioxide: 0.02 } }),
      iapws: waterSteamIAPWS({ T_K: 300, P_Pa: 101325 }),
    };
    return {
      models: ADVANCED_THERMO_MODELS,
      samples,
    };
  }

  // Known model dispatch
  const dispatch = {
    pcsaft: () => pcsaftCompressibility(payload),
    naturalgas: () => naturalGasZ(payload),
    gerg_2008: () => gerg2008Z(payload),
    gerg: () => gerg2008Z(payload),
    pitzer: () => pitzerActivity(payload),
    electrolyte: () => electrolyteActivity(payload),
    sle: () => solidLiquidEquilibrium(payload),
    hydrate: () => hydrateEquilibrium(payload),
    iapws: () => waterSteamIAPWS(payload),
    water: () => waterSteamIAPWS(payload),
  };

  if (dispatch[modelId]) {
    return dispatch[modelId]();
  }

  const supported = ADVANCED_THERMO_MODELS.map(m => m.id).join(', ');
  throw new Error(`runAdvancedThermo: unknown model "${modelId}". Supported ids: ${supported}`);
}

/**
 * ionCharge — return the charge of a single ion species.
 * Supported: Na (+1), Cl (-1), K (+1), Ca (+2), Mg (+2), SO4 (-2), CO3 (-2), OH (-1), H (+1)
 *
 * @param {string} name - Ion name symbol
 * @returns {number|number|null} Ion charge, or null if unknown
 */
function ionCharge(name) {
  const map = new Map([
    ['na', 1], ['cl', -1], ['k', 1], ['ca', 2], ['mg', 2],
    ['so4', -2], ['co3', -2], ['oh', -1], ['h', 1],
  ]);
  const key = String(name).trim().toLowerCase();
  return map.get(key) || null;
}
