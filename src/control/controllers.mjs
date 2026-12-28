/**
 * Process Control & Stability Analysis Module (ESM, zero dependencies).
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fopdtStep = (prev, target, dt, tau) => {
  const alpha = 1 - Math.exp(-dt / Math.max(tau, 0.001));
  return prev + alpha * (target - prev);
};
const round2 = (v) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------------
 * PID Controller with anti-windup and derivative-on-measurement
 * ------------------------------------------------------------------ */

export class PIDController {
  constructor(options = {}) {
    this.Kp = options.Kp ?? 1.0;
    this.Ki = options.Ki ?? 0.0;
    this.Kd = options.Kd ?? 0.0;
    this.setpoint = options.setpoint ?? 0;
    this.outputMin = options.outputMin ?? -Infinity;
    this.outputMax = options.outputMax ?? Infinity;
    this.derivativeOnMeasure = options.derivativeOnMeasure !== false;
    this.tau = options.tau ?? 0.0;
    this.reset();
  }

  reset() {
    this.integral = 0;
    this.previousMeasurement = 0;
    this.previousError = 0;
    this.output = 0;
    this.lastTime = null;
  }

  compute(measurement, time) {
    const now = time !== undefined ? time : (this.lastTime !== null ? this.lastTime + 1 : 0);
    const dt = this.lastTime !== null ? Math.max(now - this.lastTime, 0.001) : 1;
    const error = this.setpoint - measurement;

    this.integral = clamp(this.integral + this.Ki * error * dt, this.outputMin, this.outputMax);

    const delta = this.derivativeOnMeasure
      ? measurement - this.previousMeasurement
      : error - this.previousError;
    if (this.derivativeOnMeasure) this.previousMeasurement = measurement;
    else this.previousError = error;

    const rawD = -(this.Kd * delta) / dt;
    const dTerm = this.tau > 0 ? rawD / (1 + this.tau / dt) : rawD;

    this.output = clamp(this.Kp * error + this.integral + dTerm, this.outputMin, this.outputMax);
    this.lastTime = now;
    return this.output;
  }

  setSetpoint(setpoint) {
    this.setpoint = setpoint;
    this.reset();
  }

  setOutputLimits(min, max) {
    this.outputMin = min;
    this.outputMax = max;
    this.integral = clamp(this.integral, min, max);
  }
}

/* ------------------------------------------------------------------
 * Smith Predictor - Compensates for process dead time
 * ------------------------------------------------------------------ */

export class SmithPredictor {
  constructor(options = {}) {
    this.Kp_process = options.processGain || 1.0;
    this.Tp = options.processTimeConstant || 1.0;
    this.theta = options.deadTime || 0.0;
    this.outputMin = options.outputMin ?? -Infinity;
    this.outputMax = options.outputMax ?? Infinity;
    this.controller = new PIDController({
      Kp: options.controllerKp || 1.0,
      Ki: options.controllerKi || 0.0,
      Kd: options.controllerKd || 0.0,
      outputMin: this.outputMin,
      outputMax: this.outputMax,
      derivativeOnMeasure: true,
    });
    this.reset();
  }

  reset() {
    this.internalMeasurement = 0;
    this.previousInternal = 0;
    this.lastTime = null;
    this.stepResponse = { time: [], measurement: [], control: [] };
  }

  update(setpoint, measurement, time) {
    const now = time !== undefined ? time : (this.lastTime !== null ? this.lastTime + 1 : 0);
    const dt = this.lastTime !== null ? Math.max(now - this.lastTime, 0.001) : 1;
    const control = this.controller.compute(measurement, now);

    this.internalMeasurement = fopdtStep(this.internalMeasurement, this.Kp_process * control, dt, this.Tp);
    this.stepResponse.time.push(now || 0);
    this.stepResponse.measurement.push(this.internalMeasurement);
    this.stepResponse.control.push(control);
    this.lastTime = now;
    return this.internalMeasurement;
  }

  getStepResponse() {
    return { ...this.stepResponse };
  }
}

/* ------------------------------------------------------------------
 * Cascade Controller - Dual-loop control structure
 * ------------------------------------------------------------------ */

export class CascadeController {
  constructor(options = {}) {
    this.inner = new PIDController({
      Kp: options.innerKp || 5.0,
      Ki: options.innerKi || 0.5,
      Kd: options.innerKd || 0.0,
      derivativeOnMeasure: true,
      outputMin: options.outputMin ?? -100,
      outputMax: options.outputMax ?? 100,
    });
    this.outer = new PIDController({
      Kp: options.outerKp || 1.0,
      Ki: options.outerKi || 0.1,
      Kd: options.outerKd || 0.0,
      derivativeOnMeasure: true,
      outputMin: options.outerOutputMin ?? -100,
      outputMax: options.outerOutputMax ?? 100,
    });
    this.innerProcessGain = options.innerProcessGain || 1.0;
    this.innerProcessTimeConstant = options.innerProcessTimeConstant || 1.0;
    this.innerDeadTime = options.innerDeadTime || 0.0;
    this.outerProcessGain = options.outerProcessGain || 1.0;
    this.outerProcessTimeConstant = options.outerProcessTimeConstant || 1.0;
    this.outerDeadTime = options.outerDeadTime || 0.0;
    this._simulationDt = options.dt ?? 1;
    this.reset();
  }

  reset() {
    this.inner.reset();
    this.outer.reset();
    this.stepResponse = { time: [], innerPV: [], outerPV: [], innerSetpoint: [], control: [] };
    this.lastTime = null;
  }

  step(outerSetpoint, innerMeasurement, time) {
    const now = time !== undefined ? time : this.stepResponse.time.length;
    const outerOutput = this.outer.compute(outerSetpoint, innerMeasurement);
    this.stepResponse.innerSetpoint.push({ time: now, value: outerOutput });
    const innerOutput = this.inner.compute(outerOutput, innerMeasurement);
    const innerPV = this._simulateInnerProcess(innerOutput, now);
    const outerPV = this._simulateOuterProcess(innerPV, outerOutput, now);

    this.stepResponse.time.push(now);
    this.stepResponse.innerPV.push(innerPV);
    this.stepResponse.outerPV.push(outerPV);
    this.lastTime = now;
    return { outerOutput, innerOutput };
  }

  _simulateInnerProcess(controlSignal) {
    if (this.stepResponse.innerPV.length === 0) this.stepResponse.innerPV.push(0);
    const prev = this.stepResponse.innerPV[this.stepResponse.innerPV.length - 1];
    return fopdtStep(prev, controlSignal * this.innerProcessGain, this._simulationDt, this.innerProcessTimeConstant);
  }

  _simulateOuterProcess(_innerPV, outerControl) {
    if (this.stepResponse.outerPV.length === 0) this.stepResponse.outerPV.push(0);
    const prev = this.stepResponse.outerPV[this.stepResponse.outerPV.length - 1];
    return fopdtStep(prev, outerControl * this.outerProcessGain, this._simulationDt, this.outerProcessTimeConstant);
  }

  getStepResponse() {
    return {
      time: this.stepResponse.time,
      innerPV: this.stepResponse.innerPV,
      outerPV: this.stepResponse.outerPV,
      innerSetpoint: this.stepResponse.innerSetpoint.map((s) => s.value),
    };
  }
}

/* ------------------------------------------------------------------
 * Ratio Controller - Maintains ratio between two controlled variables
 * ------------------------------------------------------------------ */

export class RatioController {
  constructor(options = {}) {
    this.primarySetpoint = options.primarySetpoint ?? 100;
    this.ratio = options.ratio ?? 1.0;
    this.secondaryMeasurement = 0;
    this._simulationDt = options.dt ?? 1;
    this.primary = new PIDController({
      Kp: options.primaryKp ?? 2.0,
      Ki: options.primaryKi ?? 0.1,
      Kd: options.primaryKd ?? 0.0,
      derivativeOnMeasure: true,
      outputMin: options.outputMin ?? -50,
      outputMax: options.outputMax ?? 50,
    });
    this.secondary = new PIDController({
      Kp: options.secondaryKp ?? 5.0,
      Ki: options.secondaryKi ?? 0.5,
      Kd: options.secondaryKd ?? 0.0,
      derivativeOnMeasure: true,
      outputMin: options.secondaryOutputMin ?? -50,
      outputMax: options.outputMax ?? 50,
    });
    this.secondaryProcessGain = options.secondaryProcessGain || 1.0;
    this.secondaryProcessTimeConstant = options.secondaryProcessTimeConstant || 1.0;
    this.secondaryDeadTime = options.secondaryDeadTime || 0.0;
    this.reset();
  }

  reset() {
    this.primary.reset();
    this.secondary.reset();
    this.stepResponse = { time: [], primaryPV: [], secondaryPV: [], primarySetpoint: [], ratioError: [], control: [] };
  }

  step(secondaryMeasurement, time) {
    const now = time !== undefined ? time : this.stepResponse.time.length;
    this.secondaryMeasurement = secondaryMeasurement;

    const desiredPrimary = this.primarySetpoint * (secondaryMeasurement / this.ratio);
    const primaryOutput = this.primary.compute(desiredPrimary, secondaryMeasurement);
    const secondaryOutput = this.secondary.compute(secondaryMeasurement, secondaryMeasurement);
    const secondaryPV = this._simulateSecondaryProcess(secondaryOutput);
    const primaryPV = this._simulatePrimaryProcess(primaryOutput, secondaryPV);

    this.stepResponse.time.push(now);
    this.stepResponse.primaryPV.push(primaryPV);
    this.stepResponse.secondaryPV.push(secondaryPV);
    this.stepResponse.primarySetpoint.push({ time: now, value: desiredPrimary });
    this.stepResponse.ratioError.push({ desired: desiredPrimary, actual: primaryPV, error: Math.abs(desiredPrimary - primaryPV) });
    this.stepResponse.control.push({ primary: primaryOutput, secondary: secondaryOutput });
    this.lastTime = now;
    return { primaryOutput, secondaryOutput };
  }

  _simulateSecondaryProcess(controlSignal) {
    if (this.stepResponse.secondaryPV.length === 0) this.stepResponse.secondaryPV.push(0);
    const prev = this.stepResponse.secondaryPV[this.stepResponse.secondaryPV.length - 1];
    return fopdtStep(prev, controlSignal * this.secondaryProcessGain, this._simulationDt, this.secondaryProcessTimeConstant);
  }

  _simulatePrimaryProcess(primaryControl, secondaryPV) {
    if (this.stepResponse.primaryPV.length === 0) this.stepResponse.primaryPV.push(0);
    const prev = this.stepResponse.primaryPV[this.stepResponse.primaryPV.length - 1];
    const alpha = 1 - Math.exp(-this._simulationDt / 1.0);
    return prev + alpha * (primaryControl - prev + 0.1 * (secondaryPV - prev));
  }

  getStepResponse() {
    return {
      time: this.stepResponse.time,
      primaryPV: this.stepResponse.primaryPV,
      secondaryPV: this.stepResponse.secondaryPV,
      primarySetpoint: this.stepResponse.primarySetpoint.map((s) => s.value),
      ratioError: this.stepResponse.ratioError,
      control: this.stepResponse.control,
    };
  }
}

/* ------------------------------------------------------------------
 * Tuning Rules
 * ------------------------------------------------------------------ */

const ZN_RULES = {
  P: (Ku) => ({ Kp: 0.5 * Ku, Ki: 0, Kd: 0 }),
  PI: (Ku, Pu) => { const Kp = 0.45 * Ku; return { Kp, Ki: (Kp * 1.2) / Pu, Kd: 0 }; },
  PID: (Ku, Pu) => { const Kp = 0.6 * Ku; return { Kp, Ki: (2 * Kp) / Pu, Kd: (Kp * Pu) / 8 }; },
};

export function zieglerNicholsTune(options = {}) {
  const Ku = options.criticalGain || 2.0;
  const Pu = options.criticalPeriod || 10.0;
  const rule = ZN_RULES[options.method] || ZN_RULES.PID;
  return rule(Ku, Pu);
}

export function imcTune(options = {}) {
  const Kp_process = options.processGain || 1.0;
  const Tp = options.processTimeConstant || 1.0;
  const theta = options.processDeadTime || 0.1;
  const tau = options.tuningTime || 4 * theta;
  const Kc = Tp / (Kp_process * (theta + tau));
  const Ti = theta + tau;
  const Td = (theta * tau) / Ti;
  return { Kp: Kc, Ki: Kc / Ti, Kd: Kc * Td };
}

/* ------------------------------------------------------------------
 * Closed-Loop Simulation with Stability Metrics
 * ------------------------------------------------------------------ */

export function simulateClosedLoop(options = {}) {
  const { controller, setpoint = 1.0, simulationTime = 100, dt = 1, initialPV = 0 } = options;
  const pvHistory = [];
  const controlHistory = [];
  const timeHistory = [];

  if (controller instanceof SmithPredictor) {
    controller.reset();
    let pv = initialPV;
    for (let t = 0; t <= simulationTime; t += dt) {
      timeHistory.push(t);
      controlHistory.push(controller.controller.compute(pv, t));
      pv = controller.update(setpoint, pv, t);
      pvHistory.push(pv);
    }
  } else if (controller instanceof CascadeController) {
    controller.reset();
    let pv = initialPV;
    for (let t = 0; t <= simulationTime; t += dt) {
      timeHistory.push(t);
      const res = controller.step(setpoint, pv, t);
      controlHistory.push(res.innerOutput);
      pv = res.outerPV;
      pvHistory.push(pv);
    }
  } else if (controller instanceof RatioController) {
    controller.reset();
    let secondaryPV = initialPV;
    for (let t = 0; t <= simulationTime; t += dt) {
      timeHistory.push(t);
      const res = controller.step(secondaryPV, t);
      controlHistory.push(res.secondaryOutput);
      secondaryPV = res.secondaryPV;
      pvHistory.push(res.primaryPV);
    }
  } else {
    controller.setSetpoint(setpoint);
    let pv = initialPV;
    for (let t = 0; t <= simulationTime; t += dt) {
      timeHistory.push(t);
      const control = controller.compute(pv, t);
      controlHistory.push(control);
      pv += (dt / 5.0) * (control - pv);
      pvHistory.push(pv);
    }
  }

  return {
    ...computeStabilityMetrics(timeHistory, pvHistory, setpoint, initialPV),
    timeHistory,
    pvHistory,
    controlHistory,
    setpoint,
  };
}

function computeStabilityMetrics(time, pv, setpoint, initialPV) {
  const steadySlice = pv.slice(Math.max(1, Math.floor(pv.length * 0.9)));
  const ssValue = steadySlice.reduce((a, b) => a + b, 0) / steadySlice.length;
  const steadyStateError = setpoint - ssValue;
  const finalValue = ssValue !== 0 ? ssValue : setpoint;
  const span = Math.abs(finalValue - initialPV);

  let settlingTime = time[time.length - 1];
  for (let i = 0; i < pv.length; i++) {
    if (Math.abs(pv[i] - finalValue) <= 0.05 * span) { settlingTime = time[i]; break; }
  }

  const maxPV = Math.max(...pv);
  const overshoot = setpoint > initialPV
    ? ((maxPV - setpoint) / (setpoint - initialPV)) * 100
    : setpoint < initialPV ? ((setpoint - maxPV) / (initialPV - setpoint)) * 100 : 0;

  const riseIdx10 = pv.findIndex((p) => p >= initialPV + 0.1 * (finalValue - initialPV));
  const riseIdx90 = pv.findIndex((p) => p >= initialPV + 0.9 * (finalValue - initialPV));
  const riseTime = riseIdx90 >= 0 && riseIdx10 >= 0 ? time[riseIdx90] - time[riseIdx10] : time[time.length - 1];

  let iae = 0;
  let ise = 0;
  for (let i = 1; i < pv.length; i++) {
    const dt = time[i] - time[i - 1];
    const err = setpoint - pv[i];
    iae += Math.abs(err) * dt;
    ise += (err ** 2) * dt;
  }

  const stabilityFlag = !Number.isFinite(settlingTime) || settlingTime <= 0 ? 'unstable'
    : overshoot >= 100 ? 'marginally stable'
      : overshoot < 5 ? 'highly stable' : 'stable';

  return {
    overshootPercent: round2(overshoot),
    settlingTime,
    riseTime,
    IAE: round2(iae),
    ISE: round2(ise),
    steadyStateError: Math.round(steadyStateError * 1000) / 1000,
    stabilityFlag,
  };
}
