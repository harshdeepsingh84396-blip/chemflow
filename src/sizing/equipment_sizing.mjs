// ============================================================
// ChemFlow Studio - Engineering Equipment Sizing & Rating
// Fair flooding correlation for columns, LMTD for heat exchangers,
// hydraulic/NPSH for pumps, and L/D sizing for pressure vessels.
// ============================================================

import { isentropicCompression, multistageCompression } from '../plugins/units/compressor.mjs';
import { reynoldsNumber, darcyFrictionFactor, pressureDrop } from '../plugins/units/pipe_flow.mjs';
import { sizeLiquidCv, sizeGasCv, selectValveCv } from '../plugins/units/valve_sizing.mjs';
import { sizeSieveTrayColumn, eckertPackedHydraulics, sizeColumnHydraulics } from './column_hydraulics.mjs';

const G = 9.80665;

/**
 * Size a distillation / absorption column using Fair's flooding correlation.
 */
export function sizeDistillationColumn(params = {}) {
  const vaporFlow_kg_s = Math.max(0.01, Number(params.vaporFlow_kg_s ?? params.flowRate) || 5.0);
  const rhoV = Math.max(0.1, Number(params.vaporDensity_kg_m3) || 2.2);
  const rhoL = Math.max(100, Number(params.liquidDensity_kg_m3) || 780);
  const liquidFlow_kg_s = Math.max(0.01, Number(params.liquidFlow_kg_s) || vaporFlow_kg_s * 0.8);
  const traySpacing_m = Math.max(0.3, Math.min(1.0, Number(params.traySpacing_m) || 0.6));
  const nStages = Math.max(2, Math.round(Number(params.nStages) || 15));
  const floodingFactor = Math.max(0.5, Math.min(0.9, Number(params.floodingFactor) || 0.8));

  // Flow parameter F_lv = (L/V) * sqrt(rhoV / rhoL)
  const Flv = Math.max(0.01, Math.min(2.0, (liquidFlow_kg_s / vaporFlow_kg_s) * Math.sqrt(rhoV / rhoL)));
  // Souders-Brown capacity parameter C_sb (Fair correlation approximation for 0.6 m spacing)
  const Csb = Math.max(0.02, 0.11 * Math.exp(-0.42 * Math.log(Flv + 0.15)) * (traySpacing_m / 0.6) ** 0.5);
  const uFlood_m_s = Csb * Math.sqrt((rhoL - rhoV) / rhoV);
  const uOp_m_s = floodingFactor * uFlood_m_s;

  const volFlow_m3_s = vaporFlow_kg_s / rhoV;
  const activeArea_m2 = volFlow_m3_s / uOp_m_s;
  const totalArea_m2 = activeArea_m2 / 0.88; // 12% downcomer allowance
  const diameter_m = Math.sqrt((4 * totalArea_m2) / Math.PI);
  const height_m = nStages * traySpacing_m + 3.0; // +3 m sump/disengagement

  const shellMassFactor = diameter_m * height_m;
  const bareCost_USD = Math.round(28000 * Math.pow(Math.max(1, shellMassFactor / 10), 0.72));

  return {
    equipment: 'distillation_column',
    diameter_m: Number(diameter_m.toFixed(3)),
    height_m: Number(height_m.toFixed(2)),
    nStages,
    traySpacing_m,
    floodingVelocity_m_s: Number(uFlood_m_s.toFixed(3)),
    operatingVelocity_m_s: Number(uOp_m_s.toFixed(3)),
    crossSectionArea_m2: Number(totalArea_m2.toFixed(3)),
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.4),
  };
}

/**
 * Size a shell-and-tube heat exchanger using Q = U * A * LMTD.
 */
export function sizeHeatExchanger(params = {}) {
  const duty_kW = Math.max(1, Math.abs(Number(params.duty_kW ?? params.duty) || 500));
  const lmtd_C = Math.max(2, Number(params.deltaT_lm_C ?? params.lmtd) || 25);
  const U_W_m2K = Math.max(50, Number(params.U_W_m2K) || 650);
  const fT = Math.max(0.7, Math.min(1.0, Number(params.correctionFactor) || 0.9));

  const area_m2 = (duty_kW * 1000) / (U_W_m2K * lmtd_C * fT);
  // Standard 19.05 mm OD, 4.88 m long tubes
  const tubeArea = Math.PI * 0.01905 * 4.88;
  const tubeCount = Math.max(8, Math.ceil(area_m2 / tubeArea));
  const shellDiameter_m = Number((0.03 * Math.sqrt(tubeCount) * 1.35).toFixed(3));
  const bareCost_USD = Math.round(14000 * Math.pow(Math.max(1, area_m2 / 20), 0.65));

  return {
    equipment: 'heat_exchanger',
    area_m2: Number(area_m2.toFixed(2)),
    duty_kW: Number(duty_kW.toFixed(2)),
    lmtd_C: Number(lmtd_C.toFixed(2)),
    U_W_m2K,
    tubeCount,
    shellDiameter_m,
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.2),
  };
}

/**
 * Size a centrifugal pump: hydraulic power, shaft power, and NPSH_A.
 */
export function sizePump(params = {}) {
  const flow_kg_s = Math.max(0.05, Number(params.flowRate_kg_s ?? params.flowRate) || 10);
  const rho = Math.max(200, Number(params.density_kg_m3) || 950);
  const deltaP_bar = Math.max(0.1, Number(params.deltaP_bar) || 3.0);
  const eff = Math.max(0.3, Math.min(0.92, Number(params.efficiency) || 0.75));
  const suctionP_bar = Math.max(0.2, Number(params.suctionPressure_bar) || 1.5);
  const vaporP_bar = Math.max(0.01, Number(params.vaporPressure_bar) || 0.15);

  const volFlow_m3_s = flow_kg_s / rho;
  const deltaP_Pa = deltaP_bar * 1e5;
  const head_m = deltaP_Pa / (rho * G);
  const hydraulicPower_kW = (volFlow_m3_s * deltaP_Pa) / 1000;
  const shaftPower_kW = hydraulicPower_kW / eff;
  const npshAvailable_m = ((suctionP_bar - vaporP_bar) * 1e5) / (rho * G);
  const bareCost_USD = Math.round(9000 * Math.pow(Math.max(0.5, shaftPower_kW / 10), 0.58));

  return {
    equipment: 'pump',
    volFlow_m3_h: Number((volFlow_m3_s * 3600).toFixed(2)),
    head_m: Number(head_m.toFixed(2)),
    hydraulicPower_kW: Number(hydraulicPower_kW.toFixed(3)),
    shaftPower_kW: Number(shaftPower_kW.toFixed(3)),
    efficiency: eff,
    npshAvailable_m: Number(npshAvailable_m.toFixed(2)),
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.15),
  };
}

/**
 * Size a pressure vessel / CSTR / separator by residence time and L/D ratio.
 */
export function sizeVessel(params = {}) {
  const flow_kg_s = Math.max(0.05, Number(params.flowRate_kg_s ?? params.flowRate) || 10);
  const rho = Math.max(200, Number(params.density_kg_m3) || 850);
  const residenceTime_s = Math.max(10, Number(params.residenceTime_s) || 300);
  const ld = Math.max(1.5, Math.min(6.0, Number(params.L_D_ratio) || 3.0));
  const pressure_bar = Math.max(1.0, Number(params.pressure_bar ?? params.pressure) || 4.0);

  const volLiquid_m3 = (flow_kg_s / rho) * residenceTime_s;
  const volTotal_m3 = volLiquid_m3 / 0.75; // 25% vapor disengagement
  const diameter_m = Math.cbrt((4 * volTotal_m3) / (Math.PI * ld));
  const length_m = diameter_m * ld;
  // ASME Sec VIII Div 1 thin-wall thickness estimate (S = 138 MPa, E = 0.85, 3mm CA)
  const P_MPa = pressure_bar * 0.1;
  const wallThickness_mm = Math.max(6.0, (P_MPa * (diameter_m * 1000 / 2)) / (138 * 0.85 - 0.6 * P_MPa) + 3.0);
  const bareCost_USD = Math.round(22000 * Math.pow(Math.max(1, volTotal_m3 / 5), 0.62) * (1 + 0.04 * (pressure_bar - 1)));

  return {
    equipment: 'vessel',
    volume_m3: Number(volTotal_m3.toFixed(2)),
    diameter_m: Number(diameter_m.toFixed(3)),
    length_m: Number(length_m.toFixed(2)),
    L_D_ratio: ld,
    wallThickness_mm: Number(wallThickness_mm.toFixed(1)),
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.3),
  };
}

/**
 * Size a centrifugal/reciprocating compressor (single or multistage with intercooling).
 */
export function sizeCompressor(params = {}) {
  const massFlow_kg_s = Math.max(0.01, Number(params.massFlow_kg_s ?? params.flowRate_kg_s ?? params.flowRate) || 5.0);
  const rawTK = Number(params.suctionTemp_K ?? params.T1_K);
  const rawTC = Number(params.suctionTemp_C ?? params.temp);
  const suctionTemp_K = Math.max(
    50,
    Number.isFinite(rawTK) && rawTK > 0
      ? rawTK
      : (Number.isFinite(rawTC) ? rawTC + 273.15 : 300)
  );
  const P1_barA = Math.max(0.2, Number(params.suctionPressure_bar ?? params.P1_barA ?? params.pressure) || 1.0);
  const P2_barA = Math.max(P1_barA * 1.1, Number(params.dischargePressure_bar ?? params.P2_barA) || P1_barA * 3.0);
  const k = Math.max(1.05, Math.min(1.67, Number(params.k ?? params.gamma) || 1.4));
  const eta_is = Math.max(0.3, Math.min(0.95, Number(params.eta_is ?? params.efficiency) || 0.75));
  const max_ratio_per_stage = Math.max(1.5, Math.min(6.0, Number(params.maxRatioPerStage ?? params.max_ratio_per_stage) || 4.0));

  const multi = multistageCompression({
    P1_barA,
    P2_barA,
    T1_K: suctionTemp_K,
    k,
    eta_is,
    massFlow_kg_s,
    max_ratio_per_stage,
  });
  const stageInfo = isentropicCompression({
    P1_barA,
    P2_barA: P1_barA * multi.ratio_per_stage,
    T1_K: suctionTemp_K,
    k,
    eta_is,
    massFlow_kg_s,
  });

  const shaftPower_kW = multi.total_power_kW;
  const isentropicPower_kW = Number((shaftPower_kW * eta_is).toFixed(2));
  const pressureRatio = Number((P2_barA / P1_barA).toFixed(3));
  const bareCost_USD = Math.round(
    32000 * Math.pow(Math.max(1, shaftPower_kW / 50), 0.68) * (1 + 0.15 * (multi.n_stages - 1))
  );

  return {
    equipment: 'compressor',
    stages: multi.n_stages,
    pressureRatio,
    ratioPerStage: multi.ratio_per_stage,
    suctionTemp_K: Number(suctionTemp_K.toFixed(2)),
    dischargeTemp_C: stageInfo.T2_actual_C,
    isentropicPower_kW,
    shaftPower_kW,
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.35),
  };
}

/**
 * Size a single-phase process pipe using Darcy-Weisbach and Colebrook friction factor.
 */
export function sizePipe(params = {}) {
  const flow_kg_s = Math.max(0.01, Number(params.flowRate_kg_s ?? params.flowRate) || 10.0);
  const density = Math.max(0.2, Number(params.density_kg_m3 ?? params.density) || 850.0);
  const length_m = Math.max(1, Number(params.length_m ?? params.length) || 50.0);
  const targetVelocity_m_s = Math.max(
    0.2,
    Number(params.targetVelocity_m_s ?? params.velocity_m_s) || (density < 50 ? 15.0 : 2.0)
  );
  const viscosity = Math.max(1e-6, Number(params.viscosity_Pa_s ?? params.viscosity) || (density < 50 ? 1.8e-5 : 1e-3));
  const roughness = Math.max(1e-7, Number(params.roughness_m ?? params.roughness) || 4.5e-5);

  const volFlow_m3_s = flow_kg_s / density;
  const computedD = Math.sqrt((4 * volFlow_m3_s) / (Math.PI * targetVelocity_m_s));
  const innerDiameter_m = Math.max(0.01, Number(params.innerDiameter_m ?? params.diameter_m) || computedD);
  const nominalDiameter_in = Number((innerDiameter_m / 0.0254).toFixed(2));
  const velocity_m_s = volFlow_m3_s / ((Math.PI * innerDiameter_m * innerDiameter_m) / 4);

  const Re = reynoldsNumber(density, velocity_m_s, innerDiameter_m, viscosity);
  const safeRoughness = Math.min(roughness, 0.1 * innerDiameter_m);
  const f = darcyFrictionFactor(Re, innerDiameter_m, safeRoughness);
  const dp_Pa = pressureDrop(f, length_m, innerDiameter_m, density, velocity_m_s);
  const pressureDrop_bar = dp_Pa / 1e5;

  const bareCost_USD = Math.round(180 * length_m * Math.pow(Math.max(0.5, nominalDiameter_in / 4), 1.15));

  return {
    equipment: 'pipe',
    innerDiameter_m: Number(innerDiameter_m.toFixed(4)),
    nominalDiameter_in,
    velocity_m_s: Number(velocity_m_s.toFixed(3)),
    reynoldsNumber: Math.round(Re),
    frictionFactor: Number(f.toFixed(5)),
    pressureDrop_bar: Number(pressureDrop_bar.toFixed(4)),
    length_m: Number(length_m.toFixed(2)),
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 2.1),
  };
}

/**
 * Size a liquid or gas control valve (ISA/IEC 60534) with standard trim selection.
 */
export function sizeControlValve(params = {}) {
  const rawSvc = String(params.service ?? params.phase ?? 'liquid').toLowerCase();
  const isGas = /gas|vapor|vapour|steam/.test(rawSvc);
  const service = isGas ? 'gas' : 'liquid';

  let cvRes;
  if (isGas) {
    const massFlow_kg_s = Math.max(0.005, Number(params.massFlow_kg_s ?? params.flowRate_kg_s ?? params.flowRate) || 2.0);
    const P1_barA = Math.max(0.2, Number(params.P1_barA ?? params.inletPressure_bar ?? params.pressure) || 5.0);
    const rawP2 = Number(params.P2_barA ?? params.outletPressure_bar);
    const P2_barA = Math.min(
      P1_barA * 0.95,
      Math.max(0.05, Number.isFinite(rawP2) && rawP2 > 0 ? rawP2 : P1_barA * 0.6)
    );
    const rawTK = Number(params.T1_K);
    const rawTC = Number(params.temp);
    const T1_K = Math.max(
      50,
      Number.isFinite(rawTK) && rawTK > 0
        ? rawTK
        : (Number.isFinite(rawTC) ? rawTC + 273.15 : 300)
    );
    const molarMass_kg_kmol = Math.max(2, Number(params.molarMass_kg_kmol ?? params.mw) || 28.97);
    const k = Math.max(1.05, Math.min(1.67, Number(params.k) || 1.4));
    const Z = Math.max(0.2, Math.min(2.0, Number(params.Z) || 1.0));
    cvRes = sizeGasCv({ massFlow_kg_s, P1_barA, P2_barA, T1_K, molarMass_kg_kmol, k, Z });
  } else {
    const rho = Math.max(200, Number(params.density_kg_m3 ?? params.density) || 1000);
    const sg = Math.max(0.2, Number(params.sg) || rho / 1000);
    const rawGpm = Number(params.flow_gpm);
    const flow_kg_s = Math.max(0.01, Number(params.flowRate_kg_s ?? params.flowRate) || 10.0);
    const flow_gpm = Number.isFinite(rawGpm) && rawGpm > 0
      ? rawGpm
      : (flow_kg_s / rho) * 15850.32314;

    let rawDpPsi = Number(params.deltaP_psi);
    if (!Number.isFinite(rawDpPsi) || rawDpPsi <= 0) {
      const dpBar = Number(params.deltaP_bar);
      if (Number.isFinite(dpBar) && dpBar > 0) {
        rawDpPsi = dpBar * 14.50377;
      } else {
        const p1 = Number(params.P1_barA ?? params.inletPressure_bar ?? params.pressure);
        const p2 = Number(params.P2_barA ?? params.outletPressure_bar);
        if (Number.isFinite(p1) && Number.isFinite(p2) && p1 > p2) {
          rawDpPsi = (p1 - p2) * 14.50377;
        } else {
          rawDpPsi = 15.0;
        }
      }
    }
    const deltaP_psi = Math.max(1.0, rawDpPsi);
    const viscosity_cP = Math.max(0.1, Number(params.viscosity_cP) || 1.0);
    cvRes = sizeLiquidCv({ flow_gpm, deltaP_psi, sg, viscosity_cP });
  }

  const requiredCv = cvRes.Cv;
  let selectedCv;
  let utilization;
  if (requiredCv <= 2500) {
    ({ selectedCv, utilization } = selectValveCv(requiredCv));
  } else {
    selectedCv = Math.ceil(requiredCv / 500) * 500;
    utilization = Math.round((requiredCv / selectedCv) * 100) / 100;
  }

  const bareCost_USD = Math.round(2800 * Math.pow(Math.max(1, selectedCv / 25), 0.55));

  return {
    equipment: 'control_valve',
    service,
    requiredCv,
    selectedCv,
    utilization,
    choked: Boolean(cvRes.choked),
    bareCost_USD,
    installedCost_USD: Math.round(bareCost_USD * 1.9),
  };
}

/**
 * Dispatch equipment sizing by type.
 */
export function sizeEquipment(equipmentType, params = {}) {
  const t = String(equipmentType || '').toLowerCase();
  // Explicit column internals hydraulics (tray / packed) before generic column dispatch
  if (/packed|packing|structured_pack|random_pack/.test(t)) return eckertPackedHydraulics(params);
  if (/tray|sieve|hydraulic/.test(t)) return sizeSieveTrayColumn(params);
  if (/dist|column|mesh|absorber|tower/.test(t)) {
    const internals = String(params.internals || params.columnType || '').toLowerCase();
    if (/pack|structured|random/.test(internals)) return eckertPackedHydraulics(params);
    if (/tray|sieve/.test(internals)) return sizeSieveTrayColumn(params);
    return sizeDistillationColumn(params);
  }
  if (/hx|heat|exch|condens|reboil/.test(t)) return sizeHeatExchanger(params);
  if (/pump/.test(t)) return sizePump(params);
  if (/comp|turb|blow/.test(t)) return sizeCompressor(params);
  if (/pipe|line/.test(t)) return sizePipe(params);
  if (/valve|cv/.test(t)) return sizeControlValve(params);
  return sizeVessel(params);
}

export { sizeSieveTrayColumn, eckertPackedHydraulics, sizeColumnHydraulics };
