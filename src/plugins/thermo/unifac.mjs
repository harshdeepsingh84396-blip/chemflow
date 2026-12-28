// ============================================================
// ChemFlow Studio - UNIFAC Group-Contribution Activity Model
// (Fredenslund, Jones, Prausnitz, 1975; Hansen et al., 1991)
// ============================================================

/**
 * UNIFAC subgroup structural parameters (R_k, Q_k) and main group IDs.
 */
export const UNIFAC_SUBGROUPS = {
  CH3:   { main: 1,  R: 0.9011, Q: 0.848 },
  CH2:   { main: 1,  R: 0.6744, Q: 0.540 },
  CH:    { main: 1,  R: 0.4469, Q: 0.228 },
  ACH:   { main: 3,  R: 0.5313, Q: 0.400 },
  ACCH3: { main: 4,  R: 1.2663, Q: 0.968 },
  ACCH2: { main: 4,  R: 1.0396, Q: 0.660 },
  OH:    { main: 5,  R: 1.0000, Q: 1.200 },
  CH3OH: { main: 6,  R: 1.4311, Q: 1.432 },
  H2O:   { main: 7,  R: 0.9200, Q: 1.400 },
  CH3CO: { main: 9,  R: 1.6724, Q: 1.488 },
  CH3COO:{ main: 11, R: 1.9031, Q: 1.728 },
  COOH:  { main: 20, R: 1.3013, Q: 1.224 },
  CHCl3: { main: 22, R: 2.8700, Q: 2.410 },
};

/**
 * Main-group interaction parameters a_mn [K] (Hansen et al. 1991 / DECHEMA).
 * Key format: `${m}|${n}` -> a_mn (Psi_mn = exp(-a_mn / T_K))
 */
export const UNIFAC_INTERACTIONS = {
  '1|3': 61.13,   '3|1': -11.12,
  '1|4': 76.50,   '4|1': -69.70,
  '1|5': 986.5,   '5|1': 156.4,
  '1|6': 697.2,   '6|1': 16.51,
  '1|7': 1318.0,  '7|1': 300.0,
  '1|9': 476.4,   '9|1': 26.76,
  '1|11': 232.1,  '11|1': 114.8,
  '1|20': 663.5,  '20|1': 315.3,
  '1|22': 24.90,  '22|1': 36.70,
  '3|4': 167.0,   '4|3': -146.8,
  '3|5': 636.1,   '5|3': 89.60,
  '3|6': 637.35,  '6|3': -50.00,
  '3|7': 903.8,   '7|3': 362.3,
  '5|6': -137.1,  '6|5': 249.1,
  '5|7': 353.5,   '7|5': -229.1,
  '5|9': 84.00,   '9|5': 164.5,
  '6|7': -181.0,  '7|6': 289.6,
  '7|9': -195.4,  '9|7': 472.5,
  '7|11': 72.87,  '11|7': -235.7,
  '7|20': -14.09, '20|7': -66.17,
  '9|22': -354.6, '22|9': 116.3,
};

/**
 * Default subgroup decomposition for standard ChemFlow components.
 */
export const UNIFAC_COMPONENT_GROUPS = {
  water:         { H2O: 1 },
  methanol:      { CH3OH: 1 },
  ethanol:       { CH3: 1, CH2: 1, OH: 1 },
  acetone:       { CH3: 1, CH3CO: 1 },
  acetic_acid:   { CH3: 1, COOH: 1 },
  benzene:       { ACH: 6 },
  toluene:       { ACH: 5, ACCH3: 1 },
  n_pentane:     { CH3: 2, CH2: 3 },
  n_hexane:      { CH3: 2, CH2: 4 },
  n_heptane:     { CH3: 2, CH2: 5 },
  n_octane:      { CH3: 2, CH2: 6 },
  cyclohexane:   { CH2: 6 },
  ethylbenzene:  { ACH: 5, ACCH2: 1, CH3: 1 },
  ethyl_acetate: { CH3: 1, CH2: 1, CH3COO: 1 },
  methyl_acetate:{ CH3: 1, CH3COO: 1 },
  chloroform:    { CHCl3: 1 },
};

function interactionPsi(m, n, T_K) {
  if (m === n) return 1.0;
  const a = UNIFAC_INTERACTIONS[`${m}|${n}`] ?? 0;
  return Math.exp(-a / Math.max(100, T_K));
}

/**
 * Compute UNIFAC activity coefficients for a multicomponent mixture.
 * @param {Object} composition - Mole fractions { comp: x_i }
 * @param {number} [T_K=298.15] - Temperature [K]
 * @param {Object} [customGroups=null] - Optional override { comp: { subgroup: count } }
 * @returns {{ model: string, T_K: number, composition: Object, gamma: Object, ln_gamma: Object }}
 */
export function unifacActivityCoefficients(composition, T_K = 298.15, customGroups = null) {
  const comps = Object.keys(composition || {}).filter((k) => Number(composition[k]) >= 0);
  if (comps.length === 0) {
    throw new Error('unifacActivityCoefficients: composition must contain at least one component');
  }
  const T = Number.isFinite(Number(T_K)) && Number(T_K) > 0 ? Number(T_K) : 298.15;
  const z = 10; // coordination number

  const xRaw = comps.map((c) => Math.max(0, Number(composition[c]) || 0));
  const xSum = xRaw.reduce((s, v) => s + v, 0) || 1;
  const x = xRaw.map((v) => v / xSum);

  // Resolve groups per component
  const compGroups = comps.map((c) => {
    const g = (customGroups && customGroups[c]) || UNIFAC_COMPONENT_GROUPS[c];
    if (!g) throw new Error(`UNIFAC groups not defined for component "${c}"`);
    return g;
  });

  // Collect all active subgroups
  const subList = Array.from(new Set(compGroups.flatMap((g) => Object.keys(g))));
  const r = comps.map((_, i) =>
    Object.entries(compGroups[i]).reduce((s, [sg, nu]) => s + nu * UNIFAC_SUBGROUPS[sg].R, 0));
  const q = comps.map((_, i) =>
    Object.entries(compGroups[i]).reduce((s, [sg, nu]) => s + nu * UNIFAC_SUBGROUPS[sg].Q, 0));

  // Combinatorial part
  const sumXR = comps.reduce((s, _, i) => s + x[i] * r[i], 0) || 1;
  const sumXQ = comps.reduce((s, _, i) => s + x[i] * q[i], 0) || 1;
  const lnGammaC = comps.map((_, i) => {
    const phi = r[i] / sumXR;
    const theta = q[i] / sumXQ;
    const l = (z / 2) * (r[i] - q[i]) - (r[i] - 1);
    const sumXL = comps.reduce((s, __, j) => s + x[j] * ((z / 2) * (r[j] - q[j]) - (r[j] - 1)), 0);
    return Math.log(Math.max(phi, 1e-12)) + (z / 2) * q[i] * Math.log(Math.max(theta / Math.max(phi, 1e-12), 1e-12)) + l - phi * sumXL;
  });

  // Helper to compute ln(Gamma_k) for a given subgroup mole-fraction distribution X_k
  const calcLnGammaSubgroup = (X) => {
    const Theta = {};
    let sumXQ_sg = 0;
    for (const sg of subList) sumXQ_sg += X[sg] * UNIFAC_SUBGROUPS[sg].Q;
    sumXQ_sg = sumXQ_sg || 1;
    for (const sg of subList) Theta[sg] = (X[sg] * UNIFAC_SUBGROUPS[sg].Q) / sumXQ_sg;

    const S = {};
    for (const k of subList) {
      let sk = 0;
      const mk = UNIFAC_SUBGROUPS[k].main;
      for (const m of subList) {
        sk += Theta[m] * interactionPsi(UNIFAC_SUBGROUPS[m].main, mk, T);
      }
      S[k] = Math.max(sk, 1e-30);
    }

    const lnG = {};
    for (const k of subList) {
      const mk = UNIFAC_SUBGROUPS[k].main;
      let sumTerm = 0;
      for (const m of subList) {
        const mm = UNIFAC_SUBGROUPS[m].main;
        sumTerm += (Theta[m] * interactionPsi(mk, mm, T)) / S[m];
      }
      lnG[k] = UNIFAC_SUBGROUPS[k].Q * (1 - Math.log(S[k]) - sumTerm);
    }
    return lnG;
  };

  // Mixture subgroup mole fractions
  const Xmix = {};
  let totalGroupsMix = 0;
  for (const sg of subList) Xmix[sg] = 0;
  comps.forEach((_, i) => {
    for (const [sg, nu] of Object.entries(compGroups[i])) {
      Xmix[sg] += x[i] * nu;
      totalGroupsMix += x[i] * nu;
    }
  });
  for (const sg of subList) Xmix[sg] /= (totalGroupsMix || 1);
  const lnGammaMix = calcLnGammaSubgroup(Xmix);

  // Pure-component subgroup reference + residual part
  const lnGammaR = comps.map((_, i) => {
    const Xpure = {};
    let totalPure = 0;
    for (const sg of subList) Xpure[sg] = 0;
    for (const [sg, nu] of Object.entries(compGroups[i])) {
      Xpure[sg] = nu;
      totalPure += nu;
    }
    for (const sg of subList) Xpure[sg] /= (totalPure || 1);
    const lnGammaPure = calcLnGammaSubgroup(Xpure);

    let res = 0;
    for (const [sg, nu] of Object.entries(compGroups[i])) {
      res += nu * (lnGammaMix[sg] - lnGammaPure[sg]);
    }
    return res;
  });

  const gamma = {};
  const ln_gamma = {};
  comps.forEach((c, i) => {
    const lng = Math.max(-10, Math.min(10, lnGammaC[i] + lnGammaR[i]));
    ln_gamma[c] = lng;
    gamma[c] = Math.exp(lng);
  });

  return { model: 'UNIFAC', T_K: T, composition, gamma, ln_gamma };
}

/**
 * Backward-compatible v9 micro-plugin wrapper.
 */
export async function gamma_UNIFAC(comp, T = 298.15, customGroups = null) {
  if (!comp || typeof comp !== 'object' || Object.keys(comp).length === 0) {
    return { gamma: 1.0, ln_gamma: 0.0 };
  }
  return unifacActivityCoefficients(comp, T, customGroups);
}
