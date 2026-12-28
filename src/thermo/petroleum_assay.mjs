/**
 * ASURA 2.0 / ChemFlow Studio — Petroleum Assay Characterization & Pseudo-Components
 * Implements API/SG conversions, API Technical Data Book Procedure 3A1.1 (ASTM D86 <-> TBP),
 * Edmister-Okamoto TBP -> EFV conversion, Watson characterization factor (Kw),
 * Riazi-Daubert critical/MW property correlations, Kesler-Lee (1976) acentric factor,
 * and monotonic pseudo-component assay slicing.
 *
 * Pure `**` exponentiation throughout (zero bitwise `^`). Zero external dependencies.
 * @license MIT
 */

/**
 * API Technical Data Book Procedure 3A1.1 (Riazi-Daubert 1986) constants:
 * TBP_K = a * (D86_K ** b)
 * Valid for temperatures in Kelvin across 0, 10, 30, 50, 70, 90, 95, 100 vol%.
 */
const API_3A1_1_TABLE = [
  { volPct: 0, a: 0.9177, b: 1.0019 },
  { volPct: 10, a: 0.5564, b: 1.0900 },
  { volPct: 30, a: 0.7617, b: 1.0425 },
  { volPct: 50, a: 0.9013, b: 1.0176 },
  { volPct: 70, a: 0.8821, b: 1.0226 },
  { volPct: 90, a: 0.9552, b: 1.0110 },
  { volPct: 95, a: 0.8177, b: 1.0355 },
  { volPct: 100, a: 0.8177, b: 1.0355 },
];

/**
 * Convert API gravity to specific gravity (60°F / 60°F).
 * @param {number} api - API gravity (degrees API, must be > -131.5)
 * @returns {number} Specific gravity
 */
export function apiToSG(api) {
  if (!Number.isFinite(api) || api <= -131.5) {
    throw new RangeError(`Invalid API gravity: ${api}. Must be > -131.5.`);
  }
  return 141.5 / (api + 131.5);
}

/**
 * Convert specific gravity (60°F / 60°F) to API gravity.
 * @param {number} sg - Specific gravity (must be > 0)
 * @returns {number} API gravity (degrees API)
 */
export function sgToAPI(sg) {
  if (!Number.isFinite(sg) || sg <= 0) {
    throw new RangeError(`Invalid specific gravity: ${sg}. Must be > 0.`);
  }
  return 141.5 / sg - 131.5;
}

/**
 * Interpolate API 3A1.1 (a, b) parameters for any volPct in [0, 100].
 * @param {number} volPct
 * @returns {{ a: number, b: number }}
 */
function getApi3A11Constants(volPct) {
  const clamped = Math.max(0, Math.min(100, volPct));
  for (let i = 0; i < API_3A1_1_TABLE.length; i += 1) {
    if (API_3A1_1_TABLE[i].volPct === clamped) {
      return { a: API_3A1_1_TABLE[i].a, b: API_3A1_1_TABLE[i].b };
    }
    if (i < API_3A1_1_TABLE.length - 1) {
      const lo = API_3A1_1_TABLE[i];
      const hi = API_3A1_1_TABLE[i + 1];
      if (clamped > lo.volPct && clamped < hi.volPct) {
        const frac = (clamped - lo.volPct) / (hi.volPct - lo.volPct);
        return {
          a: lo.a + frac * (hi.a - lo.a),
          b: lo.b + frac * (hi.b - lo.b),
        };
      }
    }
  }
  const last = API_3A1_1_TABLE[API_3A1_1_TABLE.length - 1];
  return { a: last.a, b: last.b };
}

function extractTempK(pt, primaryKeys, celsiusKeys) {
  for (const k of primaryKeys) {
    if (typeof pt[k] === 'number' && Number.isFinite(pt[k])) return pt[k];
  }
  for (const k of celsiusKeys) {
    if (typeof pt[k] === 'number' && Number.isFinite(pt[k])) return pt[k] + 273.15;
  }
  throw new TypeError(`Distillation point missing valid temperature: ${JSON.stringify(pt)}`);
}

/**
 * Enforce non-decreasing temperatures across sorted distillation points.
 * @param {number[]} temps
 * @returns {number[]}
 */
function enforceMonotonic(temps) {
  const out = temps.slice();
  for (let i = 1; i < out.length; i += 1) {
    if (out[i] < out[i - 1]) {
      out[i] = out[i - 1];
    }
  }
  return out;
}

/**
 * Piecewise-linear interpolation of (volPct, temp_K) at target volPct.
 * @param {Array<{ volPct: number, temp_K: number }>} sortedPts
 * @param {number} targetVolPct
 * @returns {number}
 */
function interpolateCurve(sortedPts, targetVolPct) {
  if (targetVolPct <= sortedPts[0].volPct) return sortedPts[0].temp_K;
  const last = sortedPts[sortedPts.length - 1];
  if (targetVolPct >= last.volPct) return last.temp_K;
  for (let i = 0; i < sortedPts.length - 1; i += 1) {
    const p0 = sortedPts[i];
    const p1 = sortedPts[i + 1];
    if (targetVolPct >= p0.volPct && targetVolPct <= p1.volPct) {
      const span = p1.volPct - p0.volPct;
      if (span <= 0) return p0.temp_K;
      const frac = (targetVolPct - p0.volPct) / span;
      return p0.temp_K + frac * (p1.temp_K - p0.temp_K);
    }
  }
  return last.temp_K;
}

/**
 * Convert ASTM D86 distillation curve to True Boiling Point (TBP) curve
 * using API Technical Data Book Procedure 3A1.1 (Riazi-Daubert: TBP = a * D86**b).
 * @param {Array<{ volPct: number, temp_K?: number, temp_C?: number, d86_K?: number, d86_C?: number }>} points
 * @returns {Array<{ volPct: number, d86_K: number, d86_C: number, tbp_K: number, tbp_C: number }>}
 */
export function astmD86ToTBP(points) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new TypeError('astmD86ToTBP requires a non-empty array of distillation points.');
  }
  const sorted = points
    .map((pt) => ({
      volPct: pt.volPct,
      d86_K: extractTempK(pt, ['d86_K', 'temp_K', 'T_K'], ['d86_C', 'temp_C', 'T_C']),
    }))
    .sort((a, b) => a.volPct - b.volPct);

  const rawTbp = sorted.map((pt) => {
    if (pt.d86_K <= 0) throw new RangeError(`D86 temperature must be > 0 K (got ${pt.d86_K})`);
    const { a, b } = getApi3A11Constants(pt.volPct);
    return a * (pt.d86_K ** b);
  });
  const monoTbp = enforceMonotonic(rawTbp);

  return sorted.map((pt, idx) => ({
    volPct: pt.volPct,
    d86_K: pt.d86_K,
    d86_C: pt.d86_K - 273.15,
    tbp_K: monoTbp[idx],
    tbp_C: monoTbp[idx] - 273.15,
  }));
}

/**
 * Exact inverse conversion from TBP curve to ASTM D86 curve
 * using API Technical Data Book Procedure 3A1.1: D86 = (TBP / a) ** (1 / b).
 * @param {Array<{ volPct: number, tbp_K?: number, temp_K?: number, tbp_C?: number, temp_C?: number }>} points
 * @returns {Array<{ volPct: number, tbp_K: number, tbp_C: number, d86_K: number, d86_C: number }>}
 */
export function tbpToASTMD86(points) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new TypeError('tbpToASTMD86 requires a non-empty array of TBP points.');
  }
  const sorted = points
    .map((pt) => ({
      volPct: pt.volPct,
      tbp_K: extractTempK(pt, ['tbp_K', 'temp_K', 'T_K'], ['tbp_C', 'temp_C', 'T_C']),
    }))
    .sort((a, b) => a.volPct - b.volPct);

  const rawD86 = sorted.map((pt) => {
    if (pt.tbp_K <= 0) throw new RangeError(`TBP temperature must be > 0 K (got ${pt.tbp_K})`);
    const { a, b } = getApi3A11Constants(pt.volPct);
    return (pt.tbp_K / a) ** (1 / b);
  });
  const monoD86 = enforceMonotonic(rawD86);

  return sorted.map((pt, idx) => ({
    volPct: pt.volPct,
    tbp_K: pt.tbp_K,
    tbp_C: pt.tbp_K - 273.15,
    d86_K: monoD86[idx],
    d86_C: monoD86[idx] - 273.15,
  }));
}

/**
 * Convert True Boiling Point (TBP) curve to Equilibrium Flash Vaporization (EFV) curve
 * via Edmister-Okamoto / API correlation.
 * @param {Array<{ volPct: number, tbp_K?: number, temp_K?: number, tbp_C?: number, temp_C?: number }>} points
 * @returns {Array<{ volPct: number, tbp_K: number, tbp_C: number, efv_K: number, efv_C: number }>}
 */
export function tbpToEFV(points) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new TypeError('tbpToEFV requires a non-empty array of TBP points.');
  }
  const sorted = points
    .map((pt) => ({
      volPct: pt.volPct,
      temp_K: extractTempK(pt, ['tbp_K', 'temp_K', 'T_K'], ['tbp_C', 'temp_C', 'T_C']),
    }))
    .sort((a, b) => a.volPct - b.volPct);

  const tbp10 = interpolateCurve(sorted, 10);
  const tbp50 = interpolateCurve(sorted, 50);
  const tbp70 = interpolateCurve(sorted, 70);
  const slopeTbp = (tbp70 - tbp10) / 60; // K / vol%

  // Edmister-Okamoto slope ratio and 50% pivot depression
  const slopeRatio = slopeTbp > 0 ? 0.48 / (1 + 0.06 * slopeTbp) : 1.0;
  const efv50 = tbp50 - 0.05 * Math.max(0, tbp70 - tbp10);

  return sorted.map((pt) => {
    const efv_K = slopeTbp > 0 ? efv50 + slopeRatio * (pt.temp_K - tbp50) : pt.temp_K;
    return {
      volPct: pt.volPct,
      tbp_K: pt.temp_K,
      tbp_C: pt.temp_K - 273.15,
      efv_K,
      efv_C: efv_K - 273.15,
    };
  });
}

/**
 * Compute Watson characterization factor: Kw = (1.8 * Tb_K)**(1/3) / sg.
 * @param {number} Tb_K - Mean average boiling point in Kelvin
 * @param {number} sg - Specific gravity (60°F / 60°F)
 * @returns {number} Watson K factor
 */
export function watsonK(Tb_K, sg) {
  if (!Number.isFinite(Tb_K) || Tb_K <= 0) {
    throw new RangeError(`Invalid Tb_K: ${Tb_K}. Must be > 0.`);
  }
  if (!Number.isFinite(sg) || sg <= 0) {
    throw new RangeError(`Invalid sg: ${sg}. Must be > 0.`);
  }
  return ((1.8 * Tb_K) ** (1 / 3)) / sg;
}

/**
 * Predict petroleum fraction properties from normal boiling point (Tb_K) and specific gravity (sg):
 * - MW (Riazi-Daubert 1987)
 * - Tc_K, Pc_bar (Kesler-Lee 1976)
 * - Vc_cm3_mol (Riazi-Daubert 1987), Zc
 * - omega (Kesler-Lee 1976 for Tbr <= 0.8 and Tbr > 0.8)
 * - boilingPointCheck diagnostic
 *
 * @param {number} Tb_K - Normal boiling point in Kelvin
 * @param {number} sg - Specific gravity (60°F / 60°F)
 * @returns {{
 *   Tb_K: number,
 *   sg: number,
 *   kw: number,
 *   mw: number,
 *   Tc_K: number,
 *   Pc_bar: number,
 *   Vc_cm3_mol: number,
 *   Zc: number,
 *   omega: number,
 *   boilingPointCheck: { Tb_K: number, Tbr: number, Pbr: number, regime: string, valid: boolean }
 * }}
 */
export function riaziDaubertProps(Tb_K, sg) {
  const kw = watsonK(Tb_K, sg);
  const Tb_R = 1.8 * Tb_K;

  // Riazi-Daubert (1987) molecular weight correlation
  const mw =
    42.965 *
    Math.exp(2.097e-4 * Tb_K - 7.78712 * sg + 2.08476e-3 * Tb_K * sg) *
    (Tb_K ** 1.26007) *
    (sg ** 4.98308);

  // Kesler-Lee (1976) critical temperature (Rankine -> Kelvin)
  const Tc_R =
    341.7 +
    811 * sg +
    (0.4244 + 0.1174 * sg) * Tb_R +
    ((0.4669 - 3.2623 * sg) * 1e5) / Tb_R;
  const Tc_K = Tc_R / 1.8;

  // Kesler-Lee (1976) critical pressure (psia -> bar)
  const lnPcPsia =
    8.3634 -
    0.0566 / sg -
    (0.24244 + 2.2898 / sg + 0.11857 / (sg ** 2)) * 1e-3 * Tb_R +
    (1.4685 + 3.648 / sg + 0.47227 / (sg ** 2)) * 1e-7 * (Tb_R ** 2) -
    (0.42019 + 1.6977 / (sg ** 2)) * 1e-10 * (Tb_R ** 3);
  const Pc_bar = Math.exp(lnPcPsia) * 0.0689475729;

  // Riazi-Daubert (1987) critical molar volume (cm3/mol)
  const Vc_cm3_mol = 1.7842e-4 * (Tb_K ** 2.3829) * (sg ** -1.683);

  // Critical compressibility factor Zc = Pc * Vc / (R * Tc)
  const Zc = (Pc_bar * 1e5 * Vc_cm3_mol * 1e-6) / (8.314462618 * Tc_K);

  // Kesler-Lee (1976) acentric factor
  const Tbr = Tb_K / Tc_K;
  const Pbr = 1.01325 / Pc_bar;
  let omega;
  let regime;
  if (Tbr <= 0.8) {
    regime = 'kesler_lee_subcritical';
    const num =
      Math.log(Pbr) -
      5.92714 +
      6.09648 / Tbr +
      1.28862 * Math.log(Tbr) -
      0.169347 * (Tbr ** 6);
    const den =
      15.2518 -
      15.6875 / Tbr -
      13.4721 * Math.log(Tbr) +
      0.43577 * (Tbr ** 6);
    omega = num / den;
  } else {
    regime = 'kesler_lee_near_critical';
    omega =
      -7.904 +
      0.1352 * kw -
      0.007465 * (kw ** 2) +
      8.359 * Tbr +
      (1.408 - 0.01063 * kw) / Tbr;
  }

  return {
    Tb_K,
    sg,
    kw,
    mw,
    Tc_K,
    Pc_bar,
    Vc_cm3_mol,
    Zc,
    omega,
    boilingPointCheck: {
      Tb_K,
      Tbr,
      Pbr,
      regime,
      valid: Tbr > 0 && Tbr < 1 && Pc_bar > 1.01325,
    },
  };
}

/**
 * Estimate Antoine constants { A, B, C } for log10(P_bar) = A - B / (T_K + C)
 * anchored at normal boiling point (Tb_K, 1.01325 bar) and critical point (Tc_K, Pc_bar).
 * @param {number} Tb_K
 * @param {number} Tc_K
 * @param {number} Pc_bar
 * @returns {{ A: number, B: number, C: number }}
 */
function estimateAntoineApprox(Tb_K, Tc_K, Pc_bar) {
  const C = -0.15 * Tb_K;
  const logPnbp = Math.log10(1.01325);
  const logPc = Math.log10(Pc_bar);
  const invTb = 1 / (Tb_K + C);
  const invTc = 1 / (Tc_K + C);
  const B = (logPc - logPnbp) / (invTb - invTc);
  const A = logPnbp + B * invTb;
  return { A, B, C };
}

/**
 * Normalize an array of non-negative fractions so their sum is strictly 1.0.
 * @param {number[]} values
 * @returns {number[]}
 */
function normalizeStrict(values) {
  const sum = values.reduce((acc, v) => acc + v, 0);
  const norm = values.map((v) => v / sum);
  const residual = 1.0 - norm.reduce((acc, v) => acc + v, 0);
  if (residual !== 0) {
    let maxIdx = 0;
    for (let i = 1; i < norm.length; i += 1) {
      if (norm[i] > norm[maxIdx]) maxIdx = i;
    }
    norm[maxIdx] += residual;
  }
  return norm;
}

/**
 * Generate nCuts petroleum pseudo-components (PC-1 .. PC-N) from an assay.
 * @param {{
 *   name?: string,
 *   sgBulk?: number,
 *   apiBulk?: number,
 *   d86_C?: Array<{ volPct: number, temp_C: number }>,
 *   d86_K?: Array<{ volPct: number, temp_K: number }>,
 *   tbp_K?: Array<{ volPct: number, temp_K?: number, tbp_K?: number }>,
 *   tbp_C?: Array<{ volPct: number, temp_C?: number, tbp_C?: number }>
 * }} assay
 * @param {number} [nCuts=8]
 * @returns {{
 *   name: string,
 *   nCuts: number,
 *   sgBulk: number,
 *   apiBulk: number,
 *   tbpCurve: Array<{ volPct: number, temp_K: number }>,
 *   pseudoComponents: Array<Object>,
 *   totals: { volFracSum: number, wtFracSum: number, molFracSum: number }
 * }}
 */
export function generatePseudoComponents(assay, nCuts = 8) {
  if (!assay || typeof assay !== 'object') {
    throw new TypeError('generatePseudoComponents requires an assay object.');
  }
  if (!Number.isInteger(nCuts) || nCuts < 1) {
    throw new RangeError(`nCuts must be a positive integer (got ${nCuts}).`);
  }

  let sgBulk;
  if (typeof assay.sgBulk === 'number' && Number.isFinite(assay.sgBulk)) {
    sgBulk = assay.sgBulk;
  } else if (typeof assay.apiBulk === 'number' && Number.isFinite(assay.apiBulk)) {
    sgBulk = apiToSG(assay.apiBulk);
  } else {
    throw new TypeError('Assay must provide either sgBulk or apiBulk.');
  }
  const apiBulk = sgToAPI(sgBulk);

  let rawTbpPts;
  if (Array.isArray(assay.tbp_K) && assay.tbp_K.length > 0) {
    rawTbpPts = assay.tbp_K.map((p) => ({
      volPct: p.volPct,
      temp_K: extractTempK(p, ['tbp_K', 'temp_K', 'T_K'], ['tbp_C', 'temp_C', 'T_C']),
    }));
  } else if (Array.isArray(assay.tbp_C) && assay.tbp_C.length > 0) {
    rawTbpPts = assay.tbp_C.map((p) => ({
      volPct: p.volPct,
      temp_K: extractTempK(p, ['tbp_K', 'temp_K', 'T_K'], ['tbp_C', 'temp_C', 'T_C']),
    }));
  } else if (Array.isArray(assay.d86_C) && assay.d86_C.length > 0) {
    rawTbpPts = astmD86ToTBP(assay.d86_C).map((p) => ({ volPct: p.volPct, temp_K: p.tbp_K }));
  } else if (Array.isArray(assay.d86_K) && assay.d86_K.length > 0) {
    rawTbpPts = astmD86ToTBP(assay.d86_K).map((p) => ({ volPct: p.volPct, temp_K: p.tbp_K }));
  } else {
    throw new TypeError('Assay must provide d86_C, d86_K, tbp_K, or tbp_C curve points.');
  }

  rawTbpPts.sort((a, b) => a.volPct - b.volPct);
  const monoTemps = enforceMonotonic(rawTbpPts.map((p) => p.temp_K));
  const tbpCurve = rawTbpPts.map((p, i) => ({ volPct: p.volPct, temp_K: monoTemps[i] }));

  // Build cut midpoints and unscaled SG using constant Watson Kw assumption
  const cutWidth = 100 / nCuts;
  const volFracsRaw = new Array(nCuts).fill(1 / nCuts);
  const cutTb = [];
  const unscaledSg = [];

  for (let i = 0; i < nCuts; i += 1) {
    const midVolPct = (i + 0.5) * cutWidth;
    const Tb_K = interpolateCurve(tbpCurve, midVolPct);
    cutTb.push(Tb_K);
    unscaledSg.push((1.8 * Tb_K) ** (1 / 3));
  }

  // Scale cut SGs so volume-weighted SG matches sgBulk
  const avgUnscaledSg = unscaledSg.reduce((acc, s, i) => acc + volFracsRaw[i] * s, 0);
  const sgScale = sgBulk / avgUnscaledSg;

  const cutProps = [];
  const wtRaw = [];
  const molRaw = [];

  for (let i = 0; i < nCuts; i += 1) {
    const Tb_K = cutTb[i];
    const sg = unscaledSg[i] * sgScale;
    const props = riaziDaubertProps(Tb_K, sg);
    const api = sgToAPI(sg);
    const Pc_Pa = props.Pc_bar * 1e5;
    const antoineApprox = estimateAntoineApprox(Tb_K, props.Tc_K, props.Pc_bar);

    cutProps.push({
      name: `PC-${i + 1}`,
      volStart: i * cutWidth,
      volEnd: (i + 1) * cutWidth,
      Tb_K,
      sg,
      api,
      kw: props.kw,
      mw: props.mw,
      Tc_K: props.Tc_K,
      Pc_Pa,
      omega: props.omega,
      antoineApprox,
    });

    const w = volFracsRaw[i] * sg;
    wtRaw.push(w);
    molRaw.push(w / props.mw);
  }

  const volFracs = normalizeStrict(volFracsRaw);
  const wtFracs = normalizeStrict(wtRaw);
  const molFracs = normalizeStrict(molRaw);

  const pseudoComponents = cutProps.map((pc, i) => ({
    name: pc.name,
    volFrac: volFracs[i],
    wtFrac: wtFracs[i],
    molFrac: molFracs[i],
    Tb_K: pc.Tb_K,
    sg: pc.sg,
    api: pc.api,
    kw: pc.kw,
    mw: pc.mw,
    Tc_K: pc.Tc_K,
    Pc_Pa: pc.Pc_Pa,
    omega: pc.omega,
    antoineApprox: pc.antoineApprox,
  }));

  const volFracSum = pseudoComponents.reduce((acc, c) => acc + c.volFrac, 0);
  const wtFracSum = pseudoComponents.reduce((acc, c) => acc + c.wtFrac, 0);
  const molFracSum = pseudoComponents.reduce((acc, c) => acc + c.molFrac, 0);

  return {
    name: assay.name || 'Unnamed Crude Assay',
    nCuts,
    sgBulk,
    apiBulk,
    tbpCurve,
    pseudoComponents,
    totals: {
      volFracSum,
      wtFracSum,
      molFracSum,
    },
  };
}

// ----------------------------------------------------------------------------
// Named assay presets (TBP curves in vol% vs deg C, bulk SG at 60 F)
// ----------------------------------------------------------------------------
// Literature-typical petroleum assay packages compiled from public crude/oil
// distillation ranges (API Technical Data Book; typical refinery feedstocks).
// These are engineering approximations for screening, flowsheet setup and
// pseudo-component generation, not a certified assay of any specific cargo.
// Each preset provides tbp_C: [{ volPct, temp_C }] and sgBulk (or apiBulk).

const ASSAY_PRESETS = {
  light_sweet_crude: {
    name: 'Light Sweet Crude',
    category: 'crude',
    description: 'Low-sulfur light crude (API ~38, SG ~0.835); naphtha + middle distillate rich.',
    apiBulk: 38.0,
    sgBulk: 0.8350,
    tbp_C: [
      { volPct: 0, temp_C: 30 },
      { volPct: 10, temp_C: 95 },
      { volPct: 30, temp_C: 185 },
      { volPct: 50, temp_C: 275 },
      { volPct: 70, temp_C: 380 },
      { volPct: 90, temp_C: 500 },
      { volPct: 100, temp_C: 620 },
    ],
  },
  heavy_sour_crude: {
    name: 'Heavy Sour Crude',
    category: 'crude',
    description: 'High-sulfur heavy crude (API ~20, SG ~0.934); vacuum residue rich.',
    apiBulk: 20.0,
    sgBulk: 0.9340,
    tbp_C: [
      { volPct: 0, temp_C: 80 },
      { volPct: 10, temp_C: 200 },
      { volPct: 30, temp_C: 330 },
      { volPct: 50, temp_C: 430 },
      { volPct: 70, temp_C: 530 },
      { volPct: 90, temp_C: 650 },
      { volPct: 100, temp_C: 750 },
    ],
  },
  gas_condensate: {
    name: 'Gas Condensate',
    category: 'condensate',
    description: 'Lease condensate / NGL-rich light ends (API ~55, SG ~0.755); low heavy tail.',
    apiBulk: 55.0,
    sgBulk: 0.7587,
    tbp_C: [
      { volPct: 0, temp_C: -20 },
      { volPct: 10, temp_C: 40 },
      { volPct: 30, temp_C: 95 },
      { volPct: 50, temp_C: 150 },
      { volPct: 70, temp_C: 220 },
      { volPct: 90, temp_C: 320 },
      { volPct: 100, temp_C: 420 },
    ],
  },
  naphtha: {
    name: 'Naphtha',
    category: 'fraction',
    description: 'Straight-run naphtha (API ~62, SG ~0.725); reformer / cracker feed range.',
    apiBulk: 62.0,
    sgBulk: 0.7313,
    tbp_C: [
      { volPct: 0, temp_C: 35 },
      { volPct: 10, temp_C: 60 },
      { volPct: 30, temp_C: 85 },
      { volPct: 50, temp_C: 110 },
      { volPct: 70, temp_C: 135 },
      { volPct: 90, temp_C: 165 },
      { volPct: 100, temp_C: 190 },
    ],
  },
  vacuum_gasoil: {
    name: 'Vacuum Gas Oil',
    category: 'fraction',
    description: 'VGO / HVGO vacuum distillate (API ~22, SG ~0.920); FCC / hydrocracker feed.',
    apiBulk: 22.0,
    sgBulk: 0.9220,
    tbp_C: [
      { volPct: 0, temp_C: 280 },
      { volPct: 10, temp_C: 340 },
      { volPct: 30, temp_C: 400 },
      { volPct: 50, temp_C: 460 },
      { volPct: 70, temp_C: 510 },
      { volPct: 90, temp_C: 560 },
      { volPct: 100, temp_C: 600 },
    ],
  },
  light_naphtha: {
    name: 'Light Naphtha',
    category: 'fraction',
    description: 'Light straight-run naphtha / pentanes-hexanes cut (API ~72, SG ~0.69).',
    apiBulk: 72.0,
    sgBulk: 0.6953,
    tbp_C: [
      { volPct: 0, temp_C: 20 },
      { volPct: 10, temp_C: 38 },
      { volPct: 30, temp_C: 55 },
      { volPct: 50, temp_C: 68 },
      { volPct: 70, temp_C: 82 },
      { volPct: 90, temp_C: 100 },
      { volPct: 100, temp_C: 115 },
    ],
  },
  diesel: {
    name: 'Diesel / Gas Oil',
    category: 'fraction',
    description: 'Middle distillate diesel fraction (API ~34, SG ~0.855).',
    apiBulk: 34.0,
    sgBulk: 0.8550,
    tbp_C: [
      { volPct: 0, temp_C: 180 },
      { volPct: 10, temp_C: 215 },
      { volPct: 30, temp_C: 250 },
      { volPct: 50, temp_C: 280 },
      { volPct: 70, temp_C: 315 },
      { volPct: 90, temp_C: 350 },
      { volPct: 100, temp_C: 375 },
    ],
  },
};

/**
 * List the names / metadata of built-in petroleum assay presets.
 * @returns {Array<{ id: string, name: string, category: string, description: string, sgBulk: number, apiBulk: number, nPoints: number }>}
 */
export function listAssayPresets() {
  return Object.entries(ASSAY_PRESETS).map(([id, preset]) => ({
    id,
    name: preset.name,
    category: preset.category,
    description: preset.description,
    sgBulk: preset.sgBulk,
    apiBulk: preset.apiBulk,
    nPoints: preset.tbp_C.length,
  }));
}

/**
 * Fetch a named assay preset. Returns a deep copy so callers cannot mutate the
 * shared preset definition. Accepts alias keys such as 'vacuum_gasoil' or 'Vacuum Gasoil'.
 * Throws a clear Error for unknown names.
 * @param {string} id
 * @returns {{ id: string, name: string, category: string, description: string, apiBulk: number, sgBulk: number, tbp_C: Array<{volPct:number,temp_C:number}>, tbp_K: Array<{volPct:number,temp_K:number}>, d86_C: Array<{volPct:number,temp_C:number}> }}
 */
export function getAssayPreset(id) {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError('getAssayPreset requires a non-empty preset id.');
  }
  const raw = id.trim().toLowerCase().replace(/[\s\-]+/g, '_');
  const aliases = {
    light_crude: 'light_sweet_crude',
    sweet_light_crude: 'light_sweet_crude',
    heavy_crude: 'heavy_sour_crude',
    sour_heavy_crude: 'heavy_sour_crude',
    condensate: 'gas_condensate',
    vgo: 'vacuum_gasoil',
    vacuum_gas_oil: 'vacuum_gasoil',
    gasoil: 'diesel',
    gas_oil: 'diesel',
  };
  const key = ASSAY_PRESETS[raw] ? raw : aliases[raw];
  if (!key || !ASSAY_PRESETS[key]) {
    throw new Error(`Unknown assay preset "${id}". Available: ${Object.keys(ASSAY_PRESETS).join(', ')}`);
  }
  const p = ASSAY_PRESETS[key];
  const tbp_C = p.tbp_C.map((pt) => ({ volPct: pt.volPct, temp_C: pt.temp_C }));
  const tbp_K = p.tbp_C.map((pt) => ({ volPct: pt.volPct, temp_K: pt.temp_C + 273.15 }));
  const d86_C = p.tbp_C.map((pt) => ({ volPct: pt.volPct, temp_C: pt.temp_C }));
  return {
    id: key,
    name: p.name,
    category: p.category,
    description: p.description,
    apiBulk: p.apiBulk,
    sgBulk: p.sgBulk,
    tbp_C,
    tbp_K,
    d86_C,
  };
}

export default {
  apiToSG,
  sgToAPI,
  astmD86ToTBP,
  tbpToASTMD86,
  tbpToEFV,
  watsonK,
  riaziDaubertProps,
  generatePseudoComponents,
  listAssayPresets,
  getAssayPreset,
};
