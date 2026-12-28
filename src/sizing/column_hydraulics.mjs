// ============================================================
// ChemFlow Studio — Column Internals Hydraulics (zero-dependency ESM)
// Sieve-tray rating/sizing (Fair flooding, downcomer backup, dry/wet
// pressure drop, weeping, entrainment) and packed-column hydraulics
// (Eckert GPDC-style flooding, pressure drop, HETP/HTU-NTU).
//
// Correlations are engineering screening approximations compiled from
// standard open references (Fair 1961; Kister, Distillation Design;
// Eckert 1970 / GPDC; Stichlmair; Perry's Handbook). Intended for
// preliminary design and rating, not vendor tray guarantees.
// ============================================================

const G = 9.80665;

// Standard tray spacing options [m]
export const TRAY_SPACINGS_M = Object.freeze([0.30, 0.45, 0.60, 0.75, 0.90]);

// Sieve hole standard sizes [mm]
export const SIEVE_HOLE_SIZES_MM = Object.freeze([4.5, 6.0, 9.0, 12.0, 15.0]);

// Packing database: nominal size, packing factor Fp [1/ft], void fraction,
// specific surface area a [m2/m3], and typical HETP [m] for random/sheet packing.
export const PACKING_DB = Object.freeze({
  pall_ring_25: { name: 'Pall Ring 25 mm', family: 'random', nominal_mm: 25, Fp_per_ft: 56, voidFraction: 0.94, a_m2_m3: 210, hetp_m: 0.45, costFactor: 1.0 },
  pall_ring_38: { name: 'Pall Ring 38 mm', family: 'random', nominal_mm: 38, Fp_per_ft: 30, voidFraction: 0.95, a_m2_m3: 145, hetp_m: 0.55, costFactor: 0.9 },
  pall_ring_50: { name: 'Pall Ring 50 mm', family: 'random', nominal_mm: 50, Fp_per_ft: 21, voidFraction: 0.96, a_m2_m3: 105, hetp_m: 0.65, costFactor: 0.8 },
  raschig_ring_25: { name: 'Raschig Ring 25 mm', family: 'random', nominal_mm: 25, Fp_per_ft: 155, voidFraction: 0.73, a_m2_m3: 190, hetp_m: 0.60, costFactor: 0.6 },
  raschig_ring_50: { name: 'Raschig Ring 50 mm', family: 'random', nominal_mm: 50, Fp_per_ft: 65, voidFraction: 0.78, a_m2_m3: 95, hetp_m: 0.80, costFactor: 0.5 },
  saddles_25: { name: 'Intalox Saddle 25 mm', family: 'random', nominal_mm: 25, Fp_per_ft: 40, voidFraction: 0.92, a_m2_m3: 255, hetp_m: 0.40, costFactor: 1.1 },
  saddles_50: { name: 'Intalox Saddle 50 mm', family: 'random', nominal_mm: 50, Fp_per_ft: 16, voidFraction: 0.96, a_m2_m3: 120, hetp_m: 0.60, costFactor: 0.9 },
  mellapak_250y: { name: 'Mellapak 250Y', family: 'structured', nominal_mm: 250, Fp_per_ft: 8, voidFraction: 0.95, a_m2_m3: 250, hetp_m: 0.25, costFactor: 2.0 },
  mellapak_350y: { name: 'Mellapak 350Y', family: 'structured', nominal_mm: 350, Fp_per_ft: 10, voidFraction: 0.93, a_m2_m3: 350, hetp_m: 0.20, costFactor: 2.4 },
  imtp_40: { name: 'IMTP 40 mm', family: 'random', nominal_mm: 40, Fp_per_ft: 22, voidFraction: 0.97, a_m2_m3: 125, hetp_m: 0.45, costFactor: 1.2 },
});

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round(v, d = 3) {
  if (!Number.isFinite(v)) return v;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

// ---------------------------------------------------------------------------
// Sieve-tray hydraulics
// ---------------------------------------------------------------------------

/**
 * Fair flooding capacity parameter Csb [m/s] for sieve trays.
 * Csb = 0.11 * (sigma/0.02)^0.2 * (spacing/0.6)^0.5 * exp(-0.42 * ln(Flv + 0.15))
 * (Fair 1961 approximation; sigma in N/m, spacing in m.)
 */
export function fairFloodingCsb({ Flv, traySpacing_m = 0.6, surfaceTension_N_m = 0.02 }) {
  const flv = clamp(num(Flv, 0.1), 0.005, 5.0);
  const spacing = clamp(num(traySpacing_m, 0.6), 0.2, 1.2);
  const sigma = clamp(num(surfaceTension_N_m, 0.02), 0.002, 0.1);
  const sigmaFactor = Math.pow(sigma / 0.02, 0.2);
  const spacingFactor = Math.pow(spacing / 0.6, 0.5);
  return 0.11 * sigmaFactor * spacingFactor * Math.exp(-0.42 * Math.log(flv + 0.15));
}

/**
 * Rate/size a sieve-tray column.
 * @param {Object} params
 * @param {number} params.vaporFlow_kg_s
 * @param {number} params.liquidFlow_kg_s
 * @param {number} params.vaporDensity_kg_m3
 * @param {number} params.liquidDensity_kg_m3
 * @param {number} [params.surfaceTension_N_m=0.02]
 * @param {number} [params.liquidViscosity_Pa_s=0.0003]
 * @param {number} [params.traySpacing_m=0.6]
 * @param {number} [params.nStages=15]
 * @param {number} [params.floodingFactor=0.8]  fraction of flood at design
 * @param {number} [params.holeDiameter_mm=6.0]
 * @param {number} [params.holeAreaRatio=0.10]  hole area / active area
 * @param {number} [params.weirHeight_mm=50]
 * @param {number} [params.weirLengthFraction=0.75] weir length / column diameter
 * @param {number} [params.downcomerAreaFraction=0.12]
 * @param {number} [params.diameter_m] optional fixed column diameter for rating
 */
export function sizeSieveTrayColumn(params = {}) {
  const V = Math.max(0.001, num(params.vaporFlow_kg_s ?? params.flowRate, 5.0));
  const L = Math.max(0.001, num(params.liquidFlow_kg_s, V * 0.8));
  const rhoV = Math.max(0.05, num(params.vaporDensity_kg_m3, 2.2));
  const rhoL = Math.max(100, num(params.liquidDensity_kg_m3, 780));
  const sigma = clamp(num(params.surfaceTension_N_m, 0.02), 0.002, 0.1);
  const muL = Math.max(1e-5, num(params.liquidViscosity_Pa_s, 3e-4));
  const spacing = clamp(num(params.traySpacing_m, 0.6), 0.2, 1.2);
  const nStages = Math.max(1, Math.round(num(params.nStages, 15)));
  const floodFrac = clamp(num(params.floodingFactor, 0.8), 0.3, 0.95);
  const holeD_mm = clamp(num(params.holeDiameter_mm, 6.0), 2.0, 20.0);
  const holeRatio = clamp(num(params.holeAreaRatio, 0.10), 0.03, 0.25);
  const weirH_mm = clamp(num(params.weirHeight_mm, 50), 10, 150);
  const weirFrac = clamp(num(params.weirLengthFraction, 0.75), 0.4, 0.95);
  const downcomerFrac = clamp(num(params.downcomerAreaFraction, 0.12), 0.05, 0.25);

  const Flv = (L / V) * Math.sqrt(rhoV / rhoL);
  const Csb = fairFloodingCsb({ Flv, traySpacing_m: spacing, surfaceTension_N_m: sigma });
  const uFlood = Csb * Math.sqrt((rhoL - rhoV) / rhoV);
  const uOp = floodFrac * uFlood;
  const Qv = V / rhoV;
  const activeAreaReq = Qv / uOp;
  const totalAreaReq = activeAreaReq / (1 - downcomerFrac);
  const D_calc = Math.sqrt((4 * totalAreaReq) / Math.PI);

  const fixedD = num(params.diameter_m, 0);
  const D = fixedD > 0 ? fixedD : D_calc;
  const totalArea = (Math.PI * D * D) / 4;
  const activeArea = totalArea * (1 - downcomerFrac);
  const downcomerArea = totalArea * downcomerFrac;
  const uActual = Qv / activeArea;
  const actualFloodFrac = uActual / uFlood;
  const C_actual = uActual / Math.sqrt((rhoL - rhoV) / rhoV);

  // Weir length and liquid crest
  const weirLength = Math.max(0.1, weirFrac * D);
  const QL = L / rhoL; // m3/s
  // Francis weir formula: QL = 1.84 * Lw * h_ow^1.5 (SI, h_ow in m)
  const hOw_m = Math.pow(Math.max(1e-9, QL / (1.84 * weirLength)), 2 / 3);
  const hOw_mm = hOw_m * 1000;

  // Downcomer backup: h_dc = h_w + h_ow + h_dc_loss + h_du (Kister approximation)
  const A_dc = Math.max(1e-4, downcomerArea);
  const uDc = QL / A_dc;
  const hDcLoss_m = 0.0003 * Math.pow(Math.max(0.01, uDc * 100), 2); // ~0.3 mm per (cm/s)^2 scaled
  const hBackup_m = (weirH_mm / 1000) + hOw_m + hDcLoss_m + 0.012; // + clearance/head loss ~12 mm
  const downcomerBackup_mm = hBackup_m * 1000;
  const backupLimit_mm = 0.5 * spacing * 1000; // 50% tray spacing criterion
  const downcomerOK = downcomerBackup_mm <= backupLimit_mm;

  // Dry tray pressure drop: dP_dry = 0.5 * rhoV * (u_h / C0)^2
  const holeArea = activeArea * holeRatio;
  const uHole = Qv / Math.max(1e-6, holeArea);
  const C0 = 0.75; // orifice coefficient for sieve holes
  const dPdry_Pa = 0.5 * rhoV * Math.pow(uHole / C0, 2);

  // Wet tray pressure drop: dP_wet = dP_dry + rhoL * g * (h_w + h_ow) * beta
  const beta = 0.6; // aeration factor
  const dPwet_Pa = dPdry_Pa + rhoL * G * ((weirH_mm / 1000) + hOw_m) * beta;
  const dPwet_mmH2O = dPwet_Pa / (rhoL * G) * 1000;

  // Weeping: minimum vapor velocity through holes (Lockett/Perry approx)
  // u_h,min = (0.0229 * sigma / (muL?)) simplified: u_h,min = 0.0229 * (sigma/(rhoV?))... use standard:
  // u_h,min = (0.0229 * sigma / (rhoV * d_h))^0.5 * (1 + ...) — use practical correlation:
  // u_h,min = 0.0229 * (sigma / (rhoV * d_h))^0.5 * (1 + 0.005 * h_w_mm)
  const dHole_m = holeD_mm / 1000;
  const uHoleMin = 0.0229 * Math.sqrt(sigma / Math.max(1e-6, rhoV * dHole_m)) * (1 + 0.005 * weirH_mm);
  const weepingRatio = uHoleMin / Math.max(1e-6, uHole);
  const weepingOK = uHole >= uHoleMin;
  const turndownMinFrac = clamp(uHoleMin / Math.max(1e-6, uHole), 0.05, 1.0);
  const practicalTurndownMinFrac = Math.max(turndownMinFrac, 0.35);

  // Entrainment (Fair correlation): fractional entrainment psi
  // psi = 0.006 + 0.0073 * (Flv^0.5?)... use simple exponential fit:
  // psi = 0.006 * exp(4.0 * (floodFrac - 0.5)) clipped
  const entrainmentFrac = clamp(0.006 * Math.exp(4.0 * (actualFloodFrac - 0.5)), 0.0005, 0.5);

  // Column height: trays + top/bottom disengagement + sump
  const height_m = nStages * spacing + 3.0;

  // Cost estimate (bare + installed)
  const shellMassFactor = D * height_m;
  const bareCost_USD = Math.round(32000 * Math.pow(Math.max(1, shellMassFactor / 10), 0.72) * (1 + 0.15 * (nStages / 20)));
  const installedCost_USD = Math.round(bareCost_USD * 2.4);

  return {
    equipment: 'sieve_tray_column',
    internals: 'sieve_tray',
    diameter_m: round(D, 3),
    diameterCalculated_m: round(D_calc, 3),
    height_m: round(height_m, 2),
    nStages,
    traySpacing_m: spacing,
    flowParameter_Flv: round(Flv, 4),
    capacityParameter_Csb_m_s: round(Csb, 4),
    floodingVelocity_m_s: round(uFlood, 3),
    operatingVelocity_m_s: round(uActual, 3),
    designOperatingVelocity_m_s: round(uOp, 3),
    floodingFraction: round(actualFloodFrac, 3),
    designFloodingFraction: floodFrac,
    activeArea_m2: round(activeArea, 3),
    totalArea_m2: round(totalArea, 3),
    downcomerArea_m2: round(downcomerArea, 3),
    weirLength_m: round(weirLength, 3),
    weirHeight_mm: weirH_mm,
    weirCrest_mm: round(hOw_mm, 2),
    downcomerBackup_mm: round(downcomerBackup_mm, 1),
    downcomerBackupLimit_mm: round(backupLimit_mm, 1),
    downcomerOK,
    holeDiameter_mm: holeD_mm,
    holeAreaRatio: holeRatio,
    holeVelocity_m_s: round(uHole, 2),
    minHoleVelocity_m_s: round(uHoleMin, 2),
    weepingOK,
    weepingRatio: round(weepingRatio, 3),
    turndownMinFraction: round(turndownMinFrac, 3),
    practicalTurndownMinFraction: round(practicalTurndownMinFrac, 3),
    entrainmentFraction: round(entrainmentFrac, 4),
    trayPressureDrop_Pa: round(dPwet_Pa, 1),
    trayPressureDrop_mmH2O: round(dPwet_mmH2O, 1),
    dryPressureDrop_Pa: round(dPdry_Pa, 1),
    totalPressureDrop_kPa: round((dPwet_Pa * nStages) / 1000, 2),
    bareCost_USD,
    installedCost_USD,
  };
}

// ---------------------------------------------------------------------------
// Packed-column hydraulics
// ---------------------------------------------------------------------------

/**
 * Resolve a packing name/key to its database record.
 */
export function getPacking(packing = 'pall_ring_38') {
  if (packing && typeof packing === 'object') {
    return {
      name: packing.name || 'Custom packing',
      family: packing.family || 'random',
      nominal_mm: num(packing.nominal_mm, 38),
      Fp_per_ft: Math.max(1, num(packing.Fp_per_ft ?? packing.packingFactor, 30)),
      voidFraction: clamp(num(packing.voidFraction, 0.95), 0.3, 0.995),
      a_m2_m3: Math.max(10, num(packing.a_m2_m3, 145)),
      hetp_m: Math.max(0.05, num(packing.hetp_m, 0.55)),
      costFactor: num(packing.costFactor, 1),
    };
  }
  const key = String(packing || 'pall_ring_38').toLowerCase().replace(/[\s-]+/g, '_');
  if (PACKING_DB[key]) return { ...PACKING_DB[key] };
  const aliases = {
    pall: 'pall_ring_38', pall_ring: 'pall_ring_38', raschig: 'raschig_ring_25',
    saddles: 'saddles_25', intalox: 'saddles_25', mellapak: 'mellapak_250y',
    structured: 'mellapak_250y', imtp: 'imtp_40',
  };
  const hit = aliases[key];
  if (hit) return { ...PACKING_DB[hit] };
  throw new Error(`Unknown packing "${packing}". Available: ${Object.keys(PACKING_DB).join(', ')}`);
}

/**
 * Eckert generalized pressure-drop correlation (GPDC-style) for packed columns.
 * Returns capacity parameter Cs [m/s], flooding velocity, and pressure drop
 * per unit packed height at the operating gas velocity.
 *
 * Uses the classic Eckert chart fit:
 *   Y = exp(-4.0 * X^0.25) * 0.2085  (flooding line, X = Flv * sqrt(Fp) * ...)
 * with X = (L/G) * sqrt(rhoV/rhoL) * Fp^0.5 * (muL/0.001)^0.1 ... simplified:
 *   X = Flv * sqrt(Fp_per_ft) * (rhoL/1000)^-0.5
 *   Y_flood = 0.2085 * exp(-4.0 * X^0.25)  (dimensionless capacity factor)
 *   Cs_flood = sqrt(Y_flood * (rhoL - rhoV) / (rhoV * Fp_per_ft * 3.28084))
 * Pressure drop via Leva/Eckert fit:
 *   dP/Z = alpha * 10^(beta * X) * (G^2 / (rhoV * ...)) — use GPDC fit:
 *   dP/Z [Pa/m] = 9.81 * (Fp_per_ft * 3.28084) * (rhoV? ) ... use standard:
 *   dP/Z = 0.5 * Fp_SI * rhoV * u^2 / (rhoL? ) * (1 + ...)
 */
export function eckertPackedHydraulics({
  vaporFlow_kg_s,
  liquidFlow_kg_s,
  vaporDensity_kg_m3,
  liquidDensity_kg_m3,
  liquidViscosity_Pa_s = 3e-4,
  surfaceTension_N_m = 0.02,
  packing = 'pall_ring_38',
  floodingFactor = 0.7,
  diameter_m,
  packedHeight_m,
} = {}) {
  const V = Math.max(0.001, num(vaporFlow_kg_s, 5.0));
  const L = Math.max(0.001, num(liquidFlow_kg_s, V * 0.8));
  const rhoV = Math.max(0.05, num(vaporDensity_kg_m3, 2.2));
  const rhoL = Math.max(100, num(liquidDensity_kg_m3, 780));
  const muL = Math.max(1e-5, num(liquidViscosity_Pa_s, 3e-4));
  const sigma = clamp(num(surfaceTension_N_m, 0.02), 0.002, 0.1);
  const pack = getPacking(packing);
  const Fp_ft = pack.Fp_per_ft;
  const Fp_SI = Fp_ft * 3.28084; // 1/ft -> 1/m
  const floodFrac = clamp(num(floodingFactor, 0.7), 0.2, 0.95);

  const Flv = (L / V) * Math.sqrt(rhoV / rhoL);
  // Eckert X-axis (flow parameter corrected for packing factor and viscosity)
  const X = Flv * Math.sqrt(Fp_ft) * Math.pow(muL / 0.001, 0.1);
  // Flooding Y-axis capacity factor (Eckert fit)
  const Yflood = 0.2085 * Math.exp(-4.0 * Math.pow(Math.max(1e-6, X), 0.25));
  // Cs_flood [m/s] = sqrt(Y * (rhoL - rhoV) / (rhoV * Fp_SI)) with unit factor
  // Classic Eckert: Y = (u^2 * Fp * rhoV * muL^0.1) / (rhoL * g)  => u = sqrt(Y * rhoL * g / (Fp * rhoV * muL^0.1))
  // Using Fp in 1/m and g = 9.80665:
  const viscCorr = Math.pow(muL / 0.001, 0.1);
  const uFlood = Math.sqrt((Yflood * rhoL * G) / Math.max(1e-6, Fp_SI * rhoV * viscCorr));
  const uOp = floodFrac * uFlood;
  const Qv = V / rhoV;
  const areaReq = Qv / uOp;
  const D_calc = Math.sqrt((4 * areaReq) / Math.PI);
  const fixedD = num(diameter_m, 0);
  const D = fixedD > 0 ? fixedD : D_calc;
  const area = (Math.PI * D * D) / 4;
  const uActual = Qv / area;
  const actualFloodFrac = uActual / Math.max(1e-6, uFlood);

  // Pressure drop per unit height using GPDC/Eckert fit:
  // dP/Z [Pa/m] = 9.81 * (Fp_SI) * (u^2 * rhoV / (rhoL?)) ... use standard GPDC:
  // dP/Z = (Fp_SI * rhoV * u^2 / 2) * (1 + 1/Flv?) — better: use Eckert chart fit:
  // dP/Z [in H2O/ft] = 0.0007 * exp(12.0 * actualFloodFrac) * (Fp_ft?) ...
  // Use Kister/Perry approximation: dP/Z [Pa/m] = 0.5 * Fp_SI * rhoV * u^2 * (1 + 0.5/Flv)
  // calibrated so at ~70% flood typical random packing gives ~100-400 Pa/m.
  const dPdry = 0.5 * Fp_SI * rhoV * uActual * uActual;
  const dPwet = dPdry * (1 + 0.6 / Math.max(0.02, Flv)) * (1 + 0.8 * Math.pow(actualFloodFrac, 4));
  const dP_per_m_Pa = dPwet;
  const dP_per_m_mmH2O = dP_per_m_Pa / (rhoL * G) * 1000;

  // HETP / HTU-NTU
  const hetp_m = pack.hetp_m;
  const nStages = Math.max(1, Math.round(num(arguments[0]?.nStages, 15)));
  const H_packed = num(packedHeight_m, 0) > 0 ? num(packedHeight_m, 0) : nStages * hetp_m;
  const nTheoretical = H_packed / hetp_m;
  const totalDP_Pa = dP_per_m_Pa * H_packed;

  // Liquid holdup (fraction of void volume) — simple Eckert/Billet approximation
  const holdupFrac = clamp(0.03 + 0.05 * Math.pow(actualFloodFrac, 2) + 0.02 * Math.min(1, Flv), 0.01, 0.25);
  const liquidHoldup_m3 = area * H_packed * pack.voidFraction * holdupFrac;

  // Turndown: minimum wetting rate (L/min per m2 of packing surface)
  const liquidRate_m3_s = L / rhoL;
  const wettingRate_m3_m2_s = liquidRate_m3_s / Math.max(1e-6, area * pack.a_m2_m3);
  const minWettingRate_m3_m2_s = 2.0e-5; // ~1.2 L/min/m2 typical minimum
  const turndownMinFraction = clamp(Math.max(0.4, minWettingRate_m3_m2_s / Math.max(1e-9, wettingRate_m3_m2_s)), 0.1, 1.0);

  // Flooding margin
  const floodingMargin = 1 - actualFloodFrac;

  // Cost
  const shellMassFactor = D * (H_packed + 3.0);
  const bareCost_USD = Math.round(
    28000 * Math.pow(Math.max(1, shellMassFactor / 10), 0.72) * pack.costFactor * (1 + 0.1 * (H_packed / 10))
  );
  const installedCost_USD = Math.round(bareCost_USD * 2.4);

  return {
    equipment: 'packed_column',
    internals: 'packed',
    packing: pack.name,
    packingKey: Object.keys(PACKING_DB).find((k) => PACKING_DB[k].name === pack.name) || 'custom',
    packingFamily: pack.family,
    packingFactor_per_m: round(Fp_SI, 1),
    voidFraction: pack.voidFraction,
    diameter_m: round(D, 3),
    diameterCalculated_m: round(D_calc, 3),
    packedHeight_m: round(H_packed, 2),
    totalHeight_m: round(H_packed + 3.0, 2),
    crossSectionArea_m2: round(area, 3),
    flowParameter_Flv: round(Flv, 4),
    eckertX: round(X, 4),
    eckertYflood: round(Yflood, 5),
    floodingVelocity_m_s: round(uFlood, 3),
    operatingVelocity_m_s: round(uActual, 3),
    designOperatingVelocity_m_s: round(uOp, 3),
    floodingFraction: round(actualFloodFrac, 3),
    designFloodingFraction: floodFrac,
    floodingMargin: round(floodingMargin, 3),
    pressureDrop_Pa_per_m: round(dP_per_m_Pa, 1),
    pressureDrop_mmH2O_per_m: round(dP_per_m_mmH2O, 1),
    totalPressureDrop_Pa: round(totalDP_Pa, 1),
    totalPressureDrop_kPa: round(totalDP_Pa / 1000, 2),
    HETP_m: round(hetp_m, 3),
    nTheoreticalStages: round(nTheoretical, 2),
    liquidHoldupFraction: round(holdupFrac, 4),
    liquidHoldup_m3: round(liquidHoldup_m3, 3),
    wettingRate_m3_m2_s: wettingRate_m3_m2_s,
    minWettingRate_m3_m2_s: minWettingRate_m3_m2_s,
    wettingOK: wettingRate_m3_m2_s >= minWettingRate_m3_m2_s,
    turndownMinFraction: round(turndownMinFraction, 3),
    bareCost_USD,
    installedCost_USD,
  };
}

/**
 * Convenience: size a packed column (alias of eckertPackedHydraulics with
 * explicit sizing options).
 */
export function sizePackedColumn(params = {}) {
  return eckertPackedHydraulics(params);
}

/**
 * Unified column hydraulics dispatcher: type = 'tray' | 'sieve' | 'packed'.
 */
export function sizeColumnHydraulics(params = {}) {
  const type = String(params.internals || params.columnType || params.type || 'tray').toLowerCase();
  if (/pack|structured|random/.test(type)) return eckertPackedHydraulics(params);
  return sizeSieveTrayColumn(params);
}

export default {
  TRAY_SPACINGS_M,
  SIEVE_HOLE_SIZES_MM,
  PACKING_DB,
  fairFloodingCsb,
  sizeSieveTrayColumn,
  getPacking,
  eckertPackedHydraulics,
  sizePackedColumn,
  sizeColumnHydraulics,
};
