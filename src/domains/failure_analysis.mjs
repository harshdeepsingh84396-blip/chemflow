/**
 * @license MIT
 * Copyright (c) 2026 ChemFlow / ASURA 2.0
 * ASURA 2.0 Domain 20: Failure Analysis (pure ESM, zero deps, pure **).
 */

const fm = (name, rho_g_cm3, EW, composition, Sy_MPa, lmpC, lmpIntercept, lmpSlope, PREN, ref) => ({
  name, rho_g_cm3, EW, composition, Sy_MPa, lmpC, lmpIntercept, lmpSlope, PREN, ref
});

// Verified alloy degradation database (ASTM G102/G46/G31, API 530, ASM Vol. 13A/13B, NACE MR0175).
export const FAILURE_MATERIALS = {
  carbon_steel: fm('Carbon Steel (A516 Gr70)', 7.85, 27.92, { Cr: 0.0, Mo: 0.0, N: 0.0, Ni: 0.0, Cu: 0.0 }, 260, 20.0, 20500, -2450, null, 'ASTM A516 / ASTM G102 / API 530'),
  ss_304: fm('Stainless Steel 304 (UNS S30400)', 7.90, 25.12, { Cr: 18.5, Mo: 0.0, N: 0.05, Ni: 9.0, Cu: 0.0 }, 205, 18.0, 24800, -2650, 19.3, 'ASTM A240 / ASTM G102 / API 530'),
  ss_316L: fm('Stainless Steel 316L (UNS S31603)', 7.98, 25.50, { Cr: 17.0, Mo: 2.2, N: 0.05, Ni: 12.0, Cu: 0.0 }, 170, 18.0, 25600, -2750, 25.06, 'ASTM A240 / ASTM G102 / API 530'),
  duplex_2205: fm('Duplex Stainless Steel 2205 (UNS S32205)', 7.80, 25.15, { Cr: 22.0, Mo: 3.1, N: 0.17, Ni: 5.5, Cu: 0.0 }, 450, 19.0, 24200, -2600, 34.95, 'ASTM A240 / NACE MR0175 / ASM Vol. 13B'),
  hastelloy_c276: fm('Hastelloy C-276 (UNS N10276)', 8.89, 27.09, { Cr: 15.5, Mo: 16.0, N: 0.0, Ni: 57.0, Cu: 0.0 }, 355, 20.0, 29800, -3100, 68.3, 'ASTM B575 / ASTM G102 / Haynes C-276'),
  monel_400: fm('Monel 400 (UNS N04400)', 8.80, 30.25, { Cr: 0.0, Mo: 0.0, N: 0.0, Ni: 66.5, Cu: 31.5 }, 240, 20.0, 25200, -2800, null, 'ASTM B127 / ASTM G102 / ASM Vol. 13B'),
  titanium_gr2: fm('Titanium Grade 2 (UNS R50400)', 4.51, 11.97, { Cr: 0.0, Mo: 0.0, N: 0.0, Ni: 0.0, Cu: 0.0 }, 275, 20.0, 23500, -2600, null, 'ASTM B265 / ASTM G102 / ASM Vol. 13B'),
  cu_ni_90_10: fm('Cu-Ni 90/10 (UNS C70600)', 8.94, 31.28, { Cr: 0.0, Mo: 0.0, N: 0.0, Ni: 10.0, Cu: 88.5 }, 105, 20.0, 19500, -2400, null, 'ASTM B171 / ASTM G102 / ASM Vol. 13B'),
  inconel_625: fm('Inconel 625 (UNS N06625)', 8.44, 26.95, { Cr: 21.5, Mo: 9.0, N: 0.0, Ni: 61.0, Cu: 0.0 }, 415, 20.0, 30800, -3150, 51.2, 'ASTM B443 / ASTM G102 / ASM Vol. 13B')
};

// Case-insensitive lookup for a material in FAILURE_MATERIALS.
export function getFailureMaterial(name) {
  if (!name || typeof name !== 'string') return null;
  const trimmed = name.trim().toLowerCase();
  const norm = trimmed.replace(/[\s-]+/g, '_');
  if (FAILURE_MATERIALS[norm]) return { key: norm, ...FAILURE_MATERIALS[norm] };
  for (const [key, mat] of Object.entries(FAILURE_MATERIALS)) {
    if (key.toLowerCase() === norm || mat.name.toLowerCase().includes(trimmed)) {
      return { key, ...mat };
    }
  }
  return null;
}

function requireMaterial(material) {
  const mat = getFailureMaterial(material);
  if (!mat) throw new Error(`Unknown material: "${material}"`);
  return mat;
}

// Corrosion rate, remaining life, and API 570 inspection interval (electrochemical ASTM G102 or weight-loss ASTM G31).
export function calculateCorrosionRate({
  mode = 'electrochemical',
  material = 'carbon_steel',
  i_corr_uA_cm2 = 10,
  weightLoss_g = 0.5,
  area_cm2 = 20,
  time_hours = 720,
  currentThickness_mm = 10,
  retirementThickness_mm = 4,
  corrosionAllowance_mm = 3
} = {}) {
  const mat = requireMaterial(material);
  let CR_mm_yr = 0;
  let equationTrail = '';

  if (mode === 'electrochemical') {
    if (i_corr_uA_cm2 < 0) throw new Error('i_corr_uA_cm2 must be non-negative');
    CR_mm_yr = (0.00327 * i_corr_uA_cm2 * mat.EW) / mat.rho_g_cm3;
    equationTrail = `ASTM G102: CR = 0.00327 * ${i_corr_uA_cm2} * ${mat.EW} / ${mat.rho_g_cm3} = ${CR_mm_yr.toFixed(4)} mm/yr`;
  } else if (mode === 'weight_loss') {
    if (weightLoss_g < 0 || area_cm2 <= 0 || time_hours <= 0) {
      throw new Error('weightLoss_g >= 0, area_cm2 > 0, and time_hours > 0 are required');
    }
    const W_mg = weightLoss_g * 1000;
    CR_mm_yr = (87.6 * W_mg) / (mat.rho_g_cm3 * area_cm2 * time_hours);
    equationTrail = `ASTM G31: CR = 87.6 * ${W_mg} / (${mat.rho_g_cm3} * ${area_cm2} * ${time_hours}) = ${CR_mm_yr.toFixed(4)} mm/yr`;
  } else {
    throw new Error(`Unsupported mode: "${mode}". Use 'electrochemical' or 'weight_loss'.`);
  }

  const remainingMetal_mm = Math.max(0, currentThickness_mm - retirementThickness_mm);
  const remainingLife_yr = CR_mm_yr > 1e-12 ? remainingMetal_mm / CR_mm_yr : Infinity;
  const api570Interval_yr = Number.isFinite(remainingLife_yr) ? Math.min(0.5 * remainingLife_yr, 10) : 10;

  let severity = 'negligible';
  if (CR_mm_yr >= 1.25) severity = 'extreme';
  else if (CR_mm_yr >= 0.5) severity = 'severe';
  else if (CR_mm_yr >= 0.13) severity = 'moderate';
  else if (CR_mm_yr >= 0.025) severity = 'low';

  return {
    material: mat.key, materialName: mat.name, mode,
    CR_mm_yr, CR_mpy: CR_mm_yr * 39.3701,
    remainingMetal_mm, remainingLife_yr, api570Interval_yr, severity,
    allowanceExceeded: remainingMetal_mm < corrosionAllowance_mm,
    status: severity === 'extreme' || severity === 'severe' ? 'ACTION_REQUIRED' : 'ACCEPTABLE',
    equationTrail
  };
}

// ASTM G46 pitting factor and PREN (Pitting Resistance Equivalent Number).
export function calculatePittingFactor({
  material = 'ss_316L',
  maxPitDepth_mm = 1.2,
  avgPenetration_mm = 0.3,
  Cr_pct,
  Mo_pct,
  N_pct
} = {}) {
  const mat = requireMaterial(material);
  if (maxPitDepth_mm < 0 || avgPenetration_mm <= 0) {
    throw new Error('maxPitDepth_mm must be >= 0 and avgPenetration_mm must be > 0');
  }

  const pittingFactor = maxPitDepth_mm / avgPenetration_mm;
  const Cr = Cr_pct ?? mat.composition.Cr ?? 0;
  const Mo = Mo_pct ?? mat.composition.Mo ?? 0;
  const N = N_pct ?? mat.composition.N ?? 0;
  const PREN = Cr + 3.3 * Mo + 16 * N;

  let prenClass = 'low_resistance';
  if (PREN >= 40) prenClass = 'excellent_seawater';
  else if (PREN >= 32) prenClass = 'good_seawater';
  else if (PREN >= 24) prenClass = 'moderate_brackish';

  let pittingSeverity = 'uniform_dominant';
  if (pittingFactor >= 5) pittingSeverity = 'severe_localized_pitting';
  else if (pittingFactor >= 2) pittingSeverity = 'moderate_pitting';

  return {
    material: mat.key, maxPitDepth_mm, avgPenetration_mm,
    pittingFactor, pittingSeverity, PREN, prenClass,
    equationTrail: `ASTM G46: PF = ${maxPitDepth_mm} / ${avgPenetration_mm} = ${pittingFactor.toFixed(2)}; PREN = ${Cr} + 3.3*${Mo} + 16*${N} = ${PREN.toFixed(2)}`
  };
}

// Kern-Seaton asymptotic fouling resistance and optimal cleaning cycle heuristic.
export function calculateFoulingResistance({
  Rf_inf_m2K_W = 0.0004,
  tau_days = 60,
  time_days = 30,
  U_clean_W_m2K = 800,
  cleaningCost = 5000,
  energyPenaltyPerDayAtInf = 250
} = {}) {
  if (tau_days <= 0 || U_clean_W_m2K <= 0 || time_days < 0) {
    throw new Error('tau_days > 0, U_clean_W_m2K > 0, and time_days >= 0 are required');
  }

  const Rf_t = Rf_inf_m2K_W * (1 - Math.exp(-time_days / tau_days));
  const U_fouled_W_m2K = 1 / (1 / U_clean_W_m2K + Rf_t);
  const effectivenessLoss_pct = ((U_clean_W_m2K - U_fouled_W_m2K) / U_clean_W_m2K) * 100;
  const optimalCleaningCycle_days = energyPenaltyPerDayAtInf > 0
    ? Math.sqrt((2 * cleaningCost * tau_days) / energyPenaltyPerDayAtInf)
    : Infinity;

  return {
    Rf_t_m2K_W: Rf_t, U_clean_W_m2K, U_fouled_W_m2K, effectivenessLoss_pct,
    optimalCleaningCycle_days,
    cleaningRecommended: Number.isFinite(optimalCleaningCycle_days) && time_days >= optimalCleaningCycle_days,
    equationTrail: `Kern-Seaton: Rf(${time_days}d) = ${Rf_inf_m2K_W} * (1 - exp(-${time_days}/${tau_days})) = ${Rf_t.toExponential(4)} m2*K/W; U_fouled = ${U_fouled_W_m2K.toFixed(2)} W/(m2*K)`
  };
}

// Larson-Miller creep-rupture life estimation: LMP = T_K * (C + log10(t_r_hr)).
export function calculateCreepLifeLarsonMiller({
  stress_MPa = 100,
  temperature_K = 873.15,
  material = 'ss_316L',
  lmpOverride = null,
  operatingHours = 0
} = {}) {
  const mat = requireMaterial(material);
  if (stress_MPa <= 0 || temperature_K <= 0 || operatingHours < 0) {
    throw new Error('stress_MPa > 0, temperature_K > 0, and operatingHours >= 0 are required');
  }

  const C = mat.lmpC;
  const LMP = lmpOverride ?? mat.lmpIntercept + mat.lmpSlope * Math.log10(stress_MPa);
  const log10_tr = LMP / temperature_K - C;
  const ruptureLife_hr = 10 ** log10_tr;
  const ruptureLife_yr = ruptureLife_hr / 8760;
  const lifeFractionUsed = ruptureLife_hr > 0 ? operatingHours / ruptureLife_hr : Infinity;

  return {
    material: mat.key, stress_MPa, temperature_K, lmpC: C, LMP,
    ruptureLife_hr, ruptureLife_yr, lifeFractionUsed,
    remainingLife_yr: Math.max(0, (ruptureLife_hr - operatingHours) / 8760),
    status: lifeFractionUsed >= 1 ? 'RUPTURE_EXCEEDED' : lifeFractionUsed >= 0.8 ? 'HIGH_CREEP_DAMAGE' : 'ACCEPTABLE',
    equationTrail: `Larson-Miller: LMP = ${LMP.toFixed(1)}, log10(t_r) = ${LMP.toFixed(1)}/${temperature_K} - ${C} = ${log10_tr.toFixed(3)}, t_r = ${ruptureLife_hr.toExponential(3)} hr`
  };
}

// Basquin S-N fatigue life and optional Miner's rule cumulative damage: N_f = (sigma_a / A_coef)**(1 / b_exp).
export function calculateFatigueSN({
  stressAmplitude_MPa = 150,
  A_coef = 1000,
  b_exp = -0.10,
  cyclesApplied = 0,
  blocks = null
} = {}) {
  if (stressAmplitude_MPa <= 0 || A_coef <= 0 || b_exp >= 0) {
    throw new Error('stressAmplitude_MPa > 0, A_coef > 0, and b_exp < 0 are required');
  }

  const cyclesToFailure = (stressAmplitude_MPa / A_coef) ** (1 / b_exp);
  let damageFraction = cyclesApplied / cyclesToFailure;

  if (Array.isArray(blocks) && blocks.length > 0) {
    damageFraction = blocks.reduce((acc, blk) => {
      if (blk.stressAmplitude_MPa <= 0 || blk.cycles < 0) return acc;
      return acc + blk.cycles / ((blk.stressAmplitude_MPa / A_coef) ** (1 / b_exp));
    }, 0);
  }

  const failed = damageFraction >= 1.0;
  return {
    stressAmplitude_MPa, cyclesToFailure, damageFraction,
    remainingFraction: Math.max(0, 1 - damageFraction), failed,
    status: failed ? 'FATIGUE_FAILURE' : damageFraction >= 0.8 ? 'HIGH_DAMAGE' : 'ACCEPTABLE',
    equationTrail: `Basquin S-N: N_f = (${stressAmplitude_MPa} / ${A_coef.toExponential(2)})**(1/${b_exp}) = ${cyclesToFailure.toExponential(3)} cycles; Miner D = ${damageFraction.toFixed(4)}`
  };
}

// Engineering screening for Chloride SCC (Cl-SCC) and Sulfide Stress Cracking (SSC, NACE MR0175 / ISO 15156).
export function calculateStressCorrosionRisk({
  material = 'ss_316L',
  temperature_C = 80,
  chloride_ppm = 100,
  h2s_bar = 0,
  pH = 7.0,
  tensileStressRatio = 0.6
} = {}) {
  const mat = requireMaterial(material);
  let score = 0;
  const mechanisms = [];
  const recommendations = [];

  const isAusteniticSS = mat.key === 'ss_304' || mat.key === 'ss_316L';
  const isNiOrTi = mat.key === 'hastelloy_c276' || mat.key === 'inconel_625' || mat.key === 'titanium_gr2';

  if (isAusteniticSS && temperature_C >= 60 && chloride_ppm >= 10) {
    score += Math.min(35, (temperature_C - 50) * 0.6) + Math.min(25, Math.log10(chloride_ppm) * 8);
    mechanisms.push('Chloride SCC (Cl-SCC)');
    recommendations.push('Consider upgrading to Duplex 2205 or Ni-alloy (C-276 / 625), or reduce T < 60 C.');
  } else if (mat.key === 'duplex_2205' && temperature_C >= 120 && chloride_ppm >= 1000) {
    score += 20;
    mechanisms.push('High-temperature Chloride SCC (Duplex)');
  }

  if (h2s_bar > 0.003) {
    let sscScore = 15 + (pH < 4.5 ? 25 : pH < 6.0 ? 12 : 0) + (h2s_bar > 0.1 ? 15 : 0);
    if (isNiOrTi) sscScore *= 0.3;
    score += sscScore;
    mechanisms.push('Sulfide Stress Cracking (SSC)');
    recommendations.push('Verify NACE MR0175 / ISO 15156 hardness limits (<= 22 HRC for carbon steel) and PWHT.');
  }

  if (tensileStressRatio > 0.5) score += Math.min(20, (tensileStressRatio - 0.5) * 35);

  const riskScore = Math.min(100, Math.max(0, Math.round(score)));
  let riskLevel = 'low';
  if (riskScore >= 75) riskLevel = 'critical';
  else if (riskScore >= 50) riskLevel = 'high';
  else if (riskScore >= 25) riskLevel = 'moderate';

  if (recommendations.length === 0) {
    recommendations.push('Maintain current operating envelope and periodic NDE inspection.');
  }

  return {
    material: mat.key, riskScore, riskLevel, mechanisms, recommendations,
    equationTrail: `SCC/SSC Screening: T=${temperature_C}C, Cl-=${chloride_ppm}ppm, H2S=${h2s_bar}bar, pH=${pH}, stressRatio=${tensileStressRatio} -> score=${riskScore}/100 (${riskLevel})`
  };
}

// Lanczos approximation for Gamma(z), z > 0.
function gammaLanczos(z) {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaLanczos(1 - z));
  const zm1 = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i += 1) x += p[i] / (zm1 + i);
  const t = zm1 + g + 0.5;
  return Math.sqrt(2 * Math.PI) * (t ** (zm1 + 0.5)) * Math.exp(-t) * x;
}

// 2-parameter Weibull reliability analysis: R(t) = exp(-(t/eta)**beta).
export function calculateWeibullReliability({ beta = 2.0, eta = 50000, time = 10000 } = {}) {
  if (beta <= 0 || eta <= 0 || time < 0) {
    throw new Error('beta > 0, eta > 0, and time >= 0 are required');
  }

  const ratio = time / eta;
  const reliability = Math.exp(-(ratio ** beta));
  const MTTF = eta * gammaLanczos(1 + 1 / beta);
  const B10 = eta * ((-Math.log(0.9)) ** (1 / beta));

  let regime = 'wear_out';
  if (beta < 0.95) regime = 'infant_mortality';
  else if (beta <= 1.05) regime = 'random';

  return {
    beta, eta, time, reliability,
    failureProbability: 1 - reliability,
    hazardRate: time === 0 && beta < 1 ? Infinity : (beta / eta) * (ratio ** (beta - 1)),
    MTTF, B10, regime,
    equationTrail: `Weibull: R(${time}) = exp(-(${time}/${eta})**${beta}) = ${reliability.toFixed(6)}; MTTF = ${MTTF.toFixed(1)}; B10 = ${B10.toFixed(1)}`
  };
}
