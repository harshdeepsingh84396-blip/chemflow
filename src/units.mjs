// ============================================================
// ChemFlow Studio v7 - Unit Operations Library
// All units share: constructor(name, options), solve(...), state, results.
// Core v6 units re-implemented cleanly + 5 new v7 units:
//   Evaporator, Centrifuge, DryerSpray, MixerPlanetary, Crusher
// ============================================================

import {
  R_GAS, normalizeComposition, componentData, mixtureMw, gasCpJ,
  componentCpKjPerKg, mixtureCpKjPerKgK, psatPa, latentHeatKjPerKg,
  PengRobinsonEOS, rachfordRice,
} from './thermo.mjs';

let nextUnitId = 1;

export class UnitOperation {
  constructor(name, options = {}) {
    this.id = options.id != null ? options.id : nextUnitId++;
    this.name = name || `Unit-${this.id}`;
    this.type = options.type || 'unit_operation';
    this.solved = false;
    this.state = { T: 300, T_K: 300, P: 1.01325, m_dot: 0, composition: {} };
    this.results = { duty: 0, power: 0 };
    this.inputs = {};
    this.outputs = {};
  }
}

// Helper: apply stream outlet to unit state
function setOutlet(unit, s) {
  unit.state.T = s.T;
  unit.state.T_K = s.T;
  unit.state.P = s.P;
  unit.state.m_dot = s.m_dot || 0;
  unit.state.composition = s.composition || {};
  unit.state.phase = s.phase || 'liquid';
}

// ============================================================
// Core v6-compatible units
// ============================================================
export class Heater extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'heater' }); this.duty = options.duty || 0; }
  solve(feedOrDuty, maybeDuty) {
    let flow, comp, Tin, Pin, duty;
    if (typeof feedOrDuty === 'number') {
      duty = feedOrDuty; flow = 1; comp = { water: 1 }; Tin = 300; Pin = 1.01325;
    } else {
      const feed = feedOrDuty;
      flow = feed.m_dot; comp = normalizeComposition(feed.composition); Tin = feed.T;
      Pin = feed.P; duty = maybeDuty != null ? maybeDuty : this.duty;
    }
    const cp = mixtureCpKjPerKgK(comp, Tin, 'liquid'); // kJ/(kg K)
    const Tout = Tin + duty / Math.max(flow * cp, 1e-9);
    const out = { T: Tout, P: Pin, m_dot: flow, composition: comp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty, Tout };
    this.solved = true;
    return { status: 'success', duty, outletTemperature: Tout, outlet: out };
  }
}

export class Cooler extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'cooler' }); this.duty = options.duty || 0; }
  solve(feed, duty = null) {
    const flow = feed ? feed.m_dot : 1;
    const comp = feed ? normalizeComposition(feed.composition) : { water: 1 };
    const Tin = feed ? feed.T : 350;
    const Pin = feed ? feed.P : 1.01325;
    const d = duty != null ? duty : this.duty;
    const cp = mixtureCpKjPerKgK(comp, Tin, 'liquid');
    const Tout = Math.max(250, Tin - Math.abs(d) / Math.max(flow * cp, 1e-9));
    const out = { T: Tout, P: Pin, m_dot: flow, composition: comp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty: -Math.abs(d), Tout };
    this.solved = true;
    return { status: 'success', duty: -Math.abs(d), outletTemperature: Tout, outlet: out };
  }
}

export class Pump extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'pump' }); this.efficiency = options.efficiency || 0.75; }
  solve(massFlowOrFeed, pressureRise = null) {
    let flow, comp, Pin, dP, Tin;
    if (typeof massFlowOrFeed === 'number') {
      flow = massFlowOrFeed; dP = (pressureRise || 1) * 1e5; comp = { water: 1 }; Tin = 300; Pin = 1.01325;
    } else {
      const feed = massFlowOrFeed;
      flow = feed.m_dot; comp = normalizeComposition(feed.composition);
      Tin = feed.T; Pin = feed.P; dP = (pressureRise || 1) * 1e5;
    }
    const rho = 1000; // kg/m3
    const hydraulicPower = flow * dP / rho / 1000; // kW
    const shaftPower = hydraulicPower / this.efficiency;
    const Tout = Tin + (shaftPower * (1 - this.efficiency)) / Math.max(flow * mixtureCpKjPerKgK(comp, Tin), 1e-9);
    const out = { T: Tout, P: Pin + dP / 1e5, m_dot: flow, composition: comp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty: shaftPower, power: shaftPower, pressureRise: dP / 1e5, efficiency: this.efficiency };
    this.solved = true;
    return { status: 'success', duty: shaftPower, power: shaftPower, outlet: out };
  }
}

export class HeatExchanger extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'heat_exchanger' }); this.UA = options.UA || 1.0; this.area = options.area || 10; }
  solve(processIn, utilityIn) {
    const pFlow = processIn ? processIn.m_dot : 1;
    const pComp = processIn ? normalizeComposition(processIn.composition) : { water: 1 };
    const pTin = processIn ? processIn.T : 350;
    const uFlow = utilityIn ? utilityIn.m_dot : 2;
    const uComp = utilityIn ? normalizeComposition(utilityIn.composition) : { water: 1 };
    const uTin = utilityIn ? utilityIn.T : 300;
    const hot = pTin >= uTin ? { flow: pFlow, comp: pComp, T: pTin } : { flow: uFlow, comp: uComp, T: uTin };
    const cold = pTin >= uTin ? { flow: uFlow, comp: uComp, T: uTin } : { flow: pFlow, comp: pComp, T: pTin };
    const cpHot = mixtureCpKjPerKgK(hot.comp, hot.T);
    const cpCold = mixtureCpKjPerKgK(cold.comp, cold.T);
    const Cmin = Math.min(hot.flow * cpHot, cold.flow * cpCold);
    const Cmax = Math.max(hot.flow * cpHot, cold.flow * cpCold);
    const Cr = Cmin / Cmax;
    const NTU = (this.UA * this.area) / Math.max(Cmin, 1e-9);
    const eff = Cr < 0.999 ? (1 - Math.exp(-NTU * (1 - Cr))) / (1 - Cr * Math.exp(-NTU * (1 - Cr))) : NTU / (1 + NTU);
    const Q = eff * Cmin * (hot.T - cold.T); // kW (since kJ/(kg K) * kg/s * K = kW)
    const pTout = pTin + (pTin >= uTin ? -Q : Q) / Math.max(pFlow * (pTin >= uTin ? cpHot : cpCold), 1e-9);
    const uTout = uTin + (pTin >= uTin ? Q : -Q) / Math.max(uFlow * (pTin >= uTin ? cpCold : cpHot), 1e-9);
    const out = { T: pTout, P: processIn ? processIn.P : 2, m_dot: pFlow, composition: pComp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty: Q, outletTemperature: pTout, utilityOutletTemperature: uTout, effectiveness: eff };
    this.solved = true;
    return { status: 'success', duty: Q, outletTemperature: pTout, outlet: out };
  }
}

export class Mixer extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'mixer' }); }
  solve(streamsOrFeed, feed2 = null, feed3 = null) {
    const feeds = Array.isArray(streamsOrFeed) ? streamsOrFeed : [streamsOrFeed, feed2, feed3].filter(Boolean);
    let mass = 0, energy = 0, cpSum = 0, compMass = {};
    for (const f of feeds) {
      if (!f) continue;
      const comp = normalizeComposition(f.composition);
      const cp = mixtureCpKjPerKgK(comp, f.T || 300);
      mass += f.m_dot || 0;
      cpSum += (f.m_dot || 0) * cp;
      energy += (f.m_dot || 0) * cp * (f.T || 300);
      for (const [k, x] of Object.entries(comp)) compMass[k] = (compMass[k] || 0) + x * (f.m_dot || 0);
    }
    const composition = normalizeComposition(compMass);
    const Tout = cpSum > 0 ? energy / cpSum : 300;
    const out = { T: Tout, P: feeds[0] ? feeds[0].P : 1.01325, m_dot: mass, composition, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty: 0, power: 0, outletTemperature: Tout };
    this.solved = true;
    return { status: 'success', outletTemperature: Tout, outlet: out };
  }
}

// ============================================================
// NEW v7 UNIT 1: Evaporator - steam heated, MSZW model
// ============================================================
export class Evaporator extends UnitOperation {
  constructor(name, options = {}) {
    super(name, { ...options, type: 'evaporator' });
    this.heatTransferArea = options.heatTransferArea || 50; // m2
    this.steamPressure = options.steamPressure || 2.0; // bar
    this.steamTemperature = options.steamTemperature || 393.15; // K
    this.feedTemperature = options.feedTemperature || 300; // K
    this.approachTemp = options.approachTemp || 5; // K
    this.steamRate = options.steamRate || 5; // kg/s
    this.U = options.U || 1.5; // kW/(m2 K)
    this.duty = options.duty || 0;
  }
  solve(feedTemp = null, steamRate = null, feedRate = null, composition = null) {
    const T_feed = feedTemp !== null ? feedTemp : this.feedTemperature;
    const steam = steamRate !== null ? steamRate : this.steamRate;
    const feed = feedRate !== null ? feedRate : 10; // kg/s
    const comp = normalizeComposition(composition || { water: 0.7, ethanol: 0.3 });
    const waterFraction = comp.water != null ? comp.water : 0.3; // non-water assumed solids/solutes
    const Tsat = (this.steamPressure || 2.0) > 0 ? 120 + 12 * Math.log(this.steamPressure / 2) : 100;
    const latentSteam = latentHeatKjPerKg('water', Math.min(647, 273.15 + Tsat)); // kJ/kg
    const heatAvailable = steam * latentSteam; // kW
    const latentWater = latentHeatKjPerKg('water', 100 + 273.15);
    // energy required to heat feed to boiling + evaporate a fraction
    const Cp_feed = mixtureCpKjPerKgK(comp, T_feed, 'liquid');
    const sensible = feed * Cp_feed * Math.max(0, (Tsat + 273.15) - T_feed);
    const availableForEvap = Math.max(0, heatAvailable - sensible);
    const maxEvap = feed * waterFraction * 0.9;
    const actualEvaporation = Math.min(maxEvap, availableForEvap / latentWater);
    const actualHeatUsed = actualEvaporation * latentWater;
    const excessHeat = Math.max(0, heatAvailable - actualHeatUsed);
    const T_out = T_feed + excessHeat / Math.max(feed * Cp_feed, 1e-9);
    let outComp = { ...comp };
    if (outComp.water != null) outComp.water = Math.max(0, outComp.water - actualEvaporation / Math.max(feed, 1e-9));
    outComp = normalizeComposition(outComp);
    const out = { T: T_out, P: this.steamPressure, m_dot: feed - actualEvaporation, composition: outComp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = {
      duty: actualHeatUsed,
      steamConsumed: steam,
      waterEvaporated: actualEvaporation,
      steamRate: steam,
      heatTransferArea: this.heatTransferArea,
      approachTemp: this.approachTemp,
      UA: this.heatTransferArea * this.U,
    };
    this.solved = true;
    return {
      status: 'success',
      steamConsumed: steam,
      waterEvaporated: actualEvaporation,
      duty: Math.round(actualHeatUsed * 100) / 100,
      outletTemperature: T_out,
      outlet: out,
    };
  }
}

// ============================================================
// NEW v7 UNIT 2: Centrifuge - solid/liquid separation + wash cycle
// ============================================================
export class Centrifuge extends UnitOperation {
  constructor(name, options = {}) {
    super(name, { ...options, type: 'centrifuge' });
    this.drumDiameter = options.drumDiameter || 1.0; // m
    this.drumLength = options.drumLength || 1.5; // m
    this.rotationalSpeed = options.rotationalSpeed || 3000; // RPM
    this.cakeMoisture = options.cakeMoisture || 0.25; // kg liquid / kg dry solid
    this.washCycle = options.washCycle != null ? options.washCycle : false;
    this.washTime = options.washTime || 0; // min
    this.solidsFraction = options.solidsFraction || 0.3;
  }
  solve(feed, washCycles = 1, washFlowRate = null) {
    const F = typeof feed === 'number' ? feed : (feed && feed.m_dot) || 0; // kg/s
    const comp = typeof feed === 'number' ? { water: 1 } : normalizeComposition((feed && feed.composition) || { water: 1 });
    const Tin = typeof feed === 'number' ? 300 : (feed && feed.T) || 300;
    const solids = F * this.solidsFraction;
    const cakeSolid = solids;
    const cakeMoistureMass = cakeSolid * this.cakeMoisture * (this.concentrationFactor || 1);
    const cakeMass = cakeSolid + cakeMoistureMass;
    const filtrateMass = Math.max(0, F - cakeMass);
    // washing
    let totalWash = 0;
    if (this.washCycle && washCycles > 0) {
      totalWash = (washFlowRate != null ? washFlowRate : F * 0.1) * washCycles;
    }
    const finalCakeMass = cakeMass + totalWash * 0.0; // wash water leaves with filtrate
    const omega = (this.rotationalSpeed * 2 * Math.PI) / 60;
    const rho = 1000;
    const deltaP = (rho * omega * omega * Math.pow(this.drumDiameter / 2, 2)) / 2 / 1e5; // bar
    const out = {
      T: Tin,
      P: 1.01325 + deltaP,
      m_dot: filtrateMass + totalWash,
      composition: comp,
      phase: 'liquid',
    };
    setOutlet(this, out);
    this.results = {
      duty: 0,
      power: 0,
      cakeMass,
      filtrateRate: filtrateMass + totalWash,
      washWaterTotal: totalWash,
      pressureDrop: deltaP,
      cakeMoisture: this.cakeMoisture,
      washCycle: this.washCycle,
    };
    this.solved = true;
    return {
      status: 'success',
      filtrateRate: Math.round((filtrateMass + totalWash) * 100) / 100,
      cakeMass: Math.round(cakeMass * 100) / 100,
      pressureDrop: Math.round(deltaP * 100) / 100,
      washWaterTotal: Math.round(totalWash * 100) / 100,
      outlet: out,
    };
  }
}

// ============================================================
// NEW v7 UNIT 3: Spray Dryer - direct/indirect heat transfer
// ============================================================
export class DryerSpray extends UnitOperation {
  constructor(name, options = {}) {
    super(name, { ...options, type: 'dryer_spray' });
    this.airFlowRate = options.airFlowRate || 20; // m3/s
    this.airTempIn = options.airTempIn || 450; // K
    this.airTempOut = options.airTempOut || 350; // K
    this.feedRate = options.feedRate || 5; // kg/s wet solid
    this.initialMoisture = options.initialMoisture || 0.2; // kg water / kg dry solid
    this.finalMoisture = options.finalMoisture || 0.005;
    this.solidsCp = options.solidsCp || 1.0; // kJ/(kg K)
  }
  solve(feedRate = null, inletMoisture = null, finalMoisture = null) {
    const F = feedRate !== null ? feedRate : this.feedRate;
    const Xin = inletMoisture !== null ? inletMoisture : this.initialMoisture;
    const Xout = finalMoisture !== null ? finalMoisture : this.finalMoisture;
    const MA = F / (1 + Xin); // dry solid kg/s
    const waterEvap = MA * (Xin - Xout);
    const latent = latentHeatKjPerKg('water', 350);
    const Q_sensible = MA * this.solidsCp * 20;
    const Q_required = waterEvap * latent + Q_sensible;
    const mAir = this.airFlowRate * 1.2; // kg/s
    const Q_available = mAir * componentCpKjPerKg('nitrogen', (this.airTempIn + this.airTempOut) / 2, 'gas') * (this.airTempIn - this.airTempOut);
    const Q_actual = Math.min(Q_required, Q_available);
    const heatUtilization = Q_required > 0 ? Q_actual / Q_required : 0;
    const Tout = 350;
    const outComp = normalizeComposition({ water: Math.max(0, Xout / (1 + Xout)), solids: 1 - Math.max(0, Xout / (1 + Xout)) });
    const out = { T: Tout, P: 1.01325, m_dot: MA * (1 + Xout), composition: outComp, phase: 'solid' };
    setOutlet(this, out);
    this.results = {
      duty: Q_actual,
      power: Q_actual,
      waterEvaporated: waterEvap,
      initialMoisture: Xin,
      finalMoisture: Xout,
      heatUtilization,
      airInletTemp: this.airTempIn,
      airOutletTemp: this.airTempOut,
      drySolidRate: MA,
    };
    this.solved = true;
    return {
      status: 'success',
      duty: Math.round(Q_actual * 100) / 100,
      power: Math.round(Q_actual * 100) / 100,
      waterEvaporated: Math.round(waterEvap * 100) / 100,
      heatUtilization: Math.round(heatUtilization * 1000) / 1000,
      outletTemperature: Tout,
      outlet: out,
    };
  }
}

// ============================================================
// NEW v7 UNIT 4: Planetary Mixer - high shear mixing
// ============================================================
export class MixerPlanetary extends UnitOperation {
  constructor(name, options = {}) {
    super(name, { ...options, type: 'mixer_planetary' });
    this.tankDiameter = options.tankDiameter || 2; // m
    this.tankHeight = options.tankHeight || 2; // m
    this.impellerDiameter = options.impellerDiameter || 0.4; // m
    this.speed = options.speed || 60; // RPM
    this.density = options.density || 1000; // kg/m3
    this.viscosity = options.viscosity || 1e-3; // Pa.s
    this.powerNumber = options.powerNumber || 2.4;
  }
  solve() {
    const Di = this.impellerDiameter;
    const N = (this.speed * 2 * Math.PI) / 60; // rad/s
    const Re = (this.density * N * Di * Di) / this.viscosity;
    const powerW = this.powerNumber * this.density * Math.pow(N, 3) * Math.pow(Di, 5);
    const powerKW = powerW / 1000;
    const Nq = 0.35;
    const flowRate = Nq * N * Math.pow(Di, 3); // m3/s
    const regime = Re > 10000 ? 'turbulent' : Re > 100 ? 'transition' : 'laminar';
    const shearRate = 15 * N;
    const out = {
      T: 300, P: 1.01325, m_dot: this.density * flowRate,
      composition: { water: 1 }, phase: 'liquid',
    };
    setOutlet(this, out);
    this.state.powerKW = powerKW;
    this.results = {
      duty: 0,
      power: powerKW,
      powerNumber: this.powerNumber,
      reynoldsNumber: Re,
      flowRate,
      impingementRegime: regime,
      shearRate,
    };
    this.solved = true;
    return {
      status: 'success',
      power: Math.round(powerKW * 100) / 100,
      reynoldsNumber: Math.round(Re * 100) / 100,
      flowRate: Math.round(flowRate * 1000) / 1000,
      regime,
      shearRate: Math.round(shearRate * 100) / 100,
    };
  }
}

// ============================================================
// NEW v7 UNIT 5: Crusher - Bond's law comminution
// ============================================================
export class Crusher extends UnitOperation {
  constructor(name, options = {}) {
    super(name, { ...options, type: 'crusher' });
    this.feedSize = options.feedSize || 50; // mm
    this.productSize = options.productSize || 10; // mm
    this.feedRate = options.feedRate || 1; // ton/h
    this.hardness = options.hardness || 1.0;
    this.wiBase = options.wiBase || 13; // kWh/ton
  }
  solve(feedSize = null, productSize = null, feedRate = null, hardness = null) {
    const F = feedSize !== null ? feedSize : this.feedSize;
    const P = productSize !== null ? productSize : this.productSize;
    const rate = feedRate !== null ? feedRate : this.feedRate;
    const H = hardness !== null ? hardness : this.hardness;
    const Wi = this.wiBase * H;
    const specificEnergy = Wi * (1 / Math.sqrt(P) - 1 / Math.sqrt(F)); // kWh/ton
    const specificEnergyKJkg = (specificEnergy * 3600) / 1000;
    const powerKW = specificEnergyKJkg * ((rate * 1000) / 3600);
    const reductionRatio = F / P;
    const out = {
      T: 300, P: 1.01325, m_dot: rate,
      composition: { solids: 1 }, phase: 'solid',
    };
    setOutlet(this, out);
    this.state.powerKW = powerKW;
    this.results = {
      duty: powerKW,
      power: powerKW,
      specificEnergy: specificEnergyKJkg,
      powerPerTon: specificEnergy,
      feedSize: F,
      productSize: P,
      reductionRatio,
    };
    this.solved = true;
    return {
      status: 'success',
      specificEnergy: Math.round(specificEnergyKJkg * 100) / 100,
      power: Math.round(powerKW * 100) / 100,
      reductionRatio: Math.round(reductionRatio * 100) / 100,
      feedSize: F,
      productSize: P,
      energySpecific: Math.round(specificEnergyKJkg * 100) / 100,
    };
  }
}

// ============================================================
// Additional useful units (v7 convenience)
// ============================================================
export class Reactor extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'reactor' }); this.heatOfReaction = options.heatOfReaction || -50000; /* kJ/kmol */ }
  solve(feed, conversion = 0.8) {
    const flow = feed ? feed.m_dot : 1;
    const comp = feed ? normalizeComposition(feed.composition) : { methane: 1 };
    const mw = mixtureMw(comp);
    const kmolPerS = flow / mw;
    const duty = (-this.heatOfReaction / 1000) * kmolPerS * conversion; // kJ/kmol -> MW-ish; keep kW scale
    const Tout = (feed ? feed.T : 300) + duty / Math.max(flow * mixtureCpKjPerKgK(comp), 1e-9);
    const out = { T: Tout, P: feed ? feed.P : 2, m_dot: flow, composition: comp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty, conversion, outletTemperature: Tout };
    this.solved = true;
    return { status: 'success', duty, outletTemperature: Tout, outlet: out };
  }
}

export class DistillationColumn extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'distillation_column' }); this.stages = options.stages || 10; this.refluxRatio = options.refluxRatio || 1.5; this.pressure = options.pressure || 1.01325; }
  solve(feed) {
    const comp = feed ? normalizeComposition(feed.composition) : { water: 0.5, ethanol: 0.5 };
    const flow = feed ? feed.m_dot : 1;
    const P_Pa = this.pressure * 1e5; // bar -> Pa (psatPa returns Pa)
    // Bubble point by bisection on sum x_i psat_i(T)/P = 1
    const f = (T) => Object.entries(comp).reduce((s, [n, x]) => s + x * psatPa(n, T) / P_Pa, 0) - 1;
    let lo = 150, hi = 550;
    for (let it = 0; it < 60; it++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) < 0) lo = mid; else hi = mid;
    }
    const Tb = 0.5 * (lo + hi);
    // Relative volatility and simple split (light key to distillate 95%, heavy 5%)
    const names = Object.keys(comp);
    const sorted = names.slice().sort((a, b) => psatPa(a, Tb) - psatPa(b, Tb));
    const light = sorted[sorted.length - 1];
    const split = (n) => (n === light ? 0.95 : 0.05);
    let distMass = 0, botMass = 0;
    const dComp = {}, bComp = {};
    for (const n of names) {
      const mw = componentData(n).mw;
      const mIn = flow * comp[n];
      const mD = mIn * split(n);
      const mB = mIn - mD;
      distMass += mD; botMass += mB;
      dComp[n] = (dComp[n] || 0) + mD / mw;
      bComp[n] = (bComp[n] || 0) + mB / mw;
    }
    const tops = normalizeComposition(dComp);
    const bottoms = normalizeComposition(bComp);
    const out = { T: Tb, P: this.pressure, m_dot: flow, composition: bottoms, phase: 'liquid' };
    setOutlet(this, out);
    const duty = Math.abs(flow * mixtureCpKjPerKgK(comp, Tb) * 20) + flow * latentHeatKjPerKg('water', Tb) * 0.3;
    this.results = {
      duty, outletTemperature: Tb,
      distillate: { m_dot: distMass, composition: tops },
      bottoms: { m_dot: botMass, composition: bottoms },
    };
    this.solved = true;
    return { status: 'success', outletTemperature: Tb, distillate: this.results.distillate, bottoms: this.results.bottoms, outlet: out };
  }
}

export class Boiler extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'boiler' }); this.steamRate = options.steamRate || 10; this.pressure = options.pressure || 2.0; this.efficiency = options.efficiency || 0.85; }
  solve() {
    const hfg = latentHeatKjPerKg('water', Math.min(647, 273.15 + 120));
    const duty = this.steamRate * hfg / this.efficiency;
    const out = { T: 393.15, P: this.pressure, m_dot: this.steamRate, composition: { water: 1 }, phase: 'gas' };
    setOutlet(this, out);
    this.results = { duty, steamRate: this.steamRate, pressure: this.pressure, efficiency: this.efficiency };
    this.solved = true;
    return { status: 'success', duty, outlet: out };
  }
}

export class Condenser extends UnitOperation {
  constructor(name, options = {}) { super(name, { ...options, type: 'condenser' }); this.waterFlow = options.waterFlow || 50; }
  solve(feed) {
    const flow = feed ? feed.m_dot : 1;
    const comp = feed ? normalizeComposition(feed.composition) : { water: 1 };
    const duty = flow * latentHeatKjPerKg('water', 373.15) * 0.5;
    const out = { T: 320, P: 1.01325, m_dot: flow, composition: comp, phase: 'liquid' };
    setOutlet(this, out);
    this.results = { duty: -duty, waterFlow: this.waterFlow };
    this.solved = true;
    return { status: 'success', duty: -duty, outlet: out };
  }
}

// ============================================================
// Backward-compatible export list (names match v6 docs)
// ============================================================
export function molecularWeightFromComposition(composition) { return mixtureMw(composition); }
export function specificHeatCp(kRatio, molecularWeightKgPerKmol) {
  const Cp_kJ_per_mol = (kRatio * R_GAS) / (kRatio - 1);
  return Math.round((Cp_kJ_per_mol / molecularWeightKgPerKmol) * 1000) / 1000;
}

export {
  Evaporator as IndustryEvaporator,
  Centrifuge as IndustryCentrifuge,
  DryerSpray as IndustryDryerSpray,
  MixerPlanetary as IndustryMixerPlanetary,
  Crusher as IndustryCrusher,
};
