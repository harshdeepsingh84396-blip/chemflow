// ============================================================
// ChemFlow Studio - Pressure-Flow Dynamic Network + Controller-in-the-Loop
//
// Liquid control valve model : ISA/IEC 60534-style incompressible sizing
//     Q [m3/h] = opening * Cv * 0.865 * sqrt(dP_bar / SG),  SG = rho / 1000
//     m_dot [kg/s] = Q / 3600 * rho
//
// Ideal-gas vessel / valve network (compressible valve approximation)
//     n_i = P_i * V_i / (R * T)                (moles, ideal gas)
//     dn_i/dt = sum(m_in)/MW_i - sum(m_out)/MW_i
//     rho_up = P_up * MW_up / (R * T)          (ideal-gas upstream density)
//     m_dot = sign * opening * Cv * K_G * sqrt(rho_up * |dP|)   [kg/s]
//       K_G = 3.0e-5  effective compressible conductance coefficient
//       (combines discharge coefficient / flow area / unit conversion for
//        Cv, rho[kg/m3], dP[Pa]; high pressure side is always upstream).
//     Flow reverses automatically if P_to > P_from.
//
// Controllers: PI(D) on node pressure, error = setpoint - PV,
//     u = opening0 + sign * (Kp*e + I + Kd*de/dt_smooth),  sign = reverse ? -1 : +1
//     clamp [openingMin, openingMax], conditional-integration anti-windup.
//     Supply pressure controller (PV low -> open feed valve): reverse = false.
//     Vent / back-pressure controller (PV high -> open vent valve): reverse = true.
// Integrated with explicit Euler + optional sub-stepping (maxSubstep_s).
// ============================================================

const R_GAS = 8.314462618; // J/(mol*K)
const DEFAULT_MW = 0.029; // kg/mol
export const GAS_FLOW_FACTOR = 3.0e-5; // (kg/s) / (Cv_count * sqrt(kg/m3 * Pa))

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function finiteNumber(v, name, { min = -Infinity, max = Infinity, minExclusive = false } = {}) {
  const n = typeof v === 'number' ? v : Number(v);
  if (v === null || v === '' || v === undefined || !Number.isFinite(n)) {
    throw new Error(`Invalid ${name}: expected a finite number, got ${JSON.stringify(v)}`);
  }
  if (minExclusive ? n <= min : n < min) {
    throw new Error(`Invalid ${name}=${n}: must be ${minExclusive ? '>' : '>='} ${min}`);
  }
  if (n > max) throw new Error(`Invalid ${name}=${n}: must be <= ${max}`);
  return n;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function deepClone(obj) {
  if (Array.isArray(obj)) return obj.map(deepClone);
  if (isPlainObject(obj)) {
    const out = {};
    for (const k of Object.keys(obj)) out[k] = deepClone(obj[k]);
    return out;
  }
  return obj;
}

/**
 * Deep-cloneable default pressure-flow network configuration.
 * Default plant: constant-pressure supply (6 bar) -> feed valve FCV-1 -> 2 m3 vessel V-1
 * (initially 4 bar) -> vent valve PCV-1 (fixed 50% opening) -> sink (1 bar).
 * FCV-1 is PI-controlled on V-1 pressure with a 3 bar setpoint. At 3 bar the
 * feed valve has enough capacity to supply the vent flow, so the loop settles
 * at ~3e5 Pa while the vessel bleeds down from 4e5 Pa.
 */
export const PRESSURE_FLOW_DEFAULTS = deepClone({
  tFinal: 60,
  dt: 0.5,
  maxSubstep_s: 0.25,
  supplyPressure_Pa: 6e5,
  sinkPressure_Pa: 1e5,
  T_K: 300,
  MW_kg_mol: DEFAULT_MW,
  nodes: [
    { id: 'V-1', volume_m3: 2, P0_Pa: 4e5, MW_kg_mol: DEFAULT_MW },
  ],
  valves: [
    { id: 'FCV-1', from: 'SUPPLY', to: 'V-1', Cv: 12, opening: 0.5 },
    { id: 'PCV-1', from: 'V-1', to: 'SINK', Cv: 20, opening: 0.5 },
  ],
  controllers: [
    {
      valve: 'FCV-1',
      pvNode: 'V-1',
      setpoint_Pa: 3e5,
      Kp: 4e-6, // opening per Pa
      Ki: 6e-8, // opening per Pa-second
      Kd: 0,
      opening0: 0.5,
      openingMin: 0,
      openingMax: 1,
      reverse: false,
    },
  ],
});

/**
 * Liquid control-valve mass flow (ISA/IEC 60534 incompressible form).
 * Q[m3/h] = opening * Cv * 0.865 * sqrt(dP_bar / SG),  SG = density / 1000.
 * Negative dP is clamped to zero (no reverse flow), opening clamped to [0,1].
 *
 * @param {Object} [p={}]
 * @returns {{flow_kg_s:number, flow_m3_h:number, dP_Pa:number, SG:number, opening:number, clamped:boolean}}
 */
export function valveMassFlow({
  Cv = 10,
  P_up_Pa = 5e5,
  P_down_Pa = 2e5,
  density_kg_m3 = 1000,
  opening = 1,
} = {}) {
  const cv = finiteNumber(Cv, 'Cv', { min: 0 });
  const pUp = finiteNumber(P_up_Pa, 'P_up_Pa', { min: 0 });
  const pDown = finiteNumber(P_down_Pa, 'P_down_Pa', { min: 0 });
  const density = finiteNumber(density_kg_m3, 'density_kg_m3', { min: 0, minExclusive: true });
  const openRaw = finiteNumber(opening, 'opening', { min: -Infinity });

  let clamped = false;
  const open = clamp(openRaw, 0, 1);
  if (open !== openRaw) clamped = true;

  let dP_Pa = pUp - pDown;
  if (dP_Pa < 0) {
    dP_Pa = 0;
    clamped = true;
  }
  const dP_bar = dP_Pa / 1e5;
  const SG = density / 1000;
  const flow_m3_h = open * cv * 0.865 * Math.sqrt(dP_bar > 0 ? dP_bar / SG : 0);
  const flow_kg_s = (flow_m3_h / 3600) * density;

  return { flow_kg_s, flow_m3_h, dP_Pa, SG, opening: open, clamped };
}

/**
 * Validate and normalize a pressure-flow network configuration.
 * Throws clear Error on invalid numbers / references (server maps to HTTP 400).
 */
export function validatePressureFlowConfig(rawInput) {
  let input = rawInput;
  if (input == null) input = {};
  if (!isPlainObject(input)) {
    throw new Error('pressure-flow config must be a plain object');
  }
  const cfg = {};
  cfg.tFinal = finiteNumber(input.tFinal ?? PRESSURE_FLOW_DEFAULTS.tFinal, 'tFinal', { min: 0, minExclusive: true, max: 1e6 });
  cfg.dt = finiteNumber(input.dt ?? PRESSURE_FLOW_DEFAULTS.dt, 'dt', { min: 0, minExclusive: true, max: 1e5 });
  if (cfg.dt > cfg.tFinal) {
    throw new Error(`Invalid dt=${cfg.dt}: dt must be <= tFinal=${cfg.tFinal}`);
  }
  cfg.maxSubstep_s = finiteNumber(input.maxSubstep_s ?? PRESSURE_FLOW_DEFAULTS.maxSubstep_s, 'maxSubstep_s', { min: 0, minExclusive: true, max: 1e5 });
  cfg.supplyPressure_Pa = finiteNumber(input.supplyPressure_Pa ?? PRESSURE_FLOW_DEFAULTS.supplyPressure_Pa, 'supplyPressure_Pa', { min: 0, minExclusive: true });
  cfg.sinkPressure_Pa = finiteNumber(input.sinkPressure_Pa ?? PRESSURE_FLOW_DEFAULTS.sinkPressure_Pa, 'sinkPressure_Pa', { min: 0 });
  cfg.T_K = finiteNumber(input.T_K ?? PRESSURE_FLOW_DEFAULTS.T_K, 'T_K', { min: 0, minExclusive: true, max: 5000 });
  cfg.MW_kg_mol = finiteNumber(input.MW_kg_mol ?? PRESSURE_FLOW_DEFAULTS.MW_kg_mol, 'MW_kg_mol', { min: 0, minExclusive: true });

  const rawNodes = input.nodes ?? PRESSURE_FLOW_DEFAULTS.nodes;
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    throw new Error('nodes must be a non-empty array');
  }
  const reserved = new Set(['SUPPLY', 'SINK']);
  const nodeIds = new Set();
  cfg.nodes = rawNodes.map((n, i) => {
    if (!isPlainObject(n)) throw new Error(`nodes[${i}] must be an object`);
    const id = typeof n.id === 'string' ? n.id.trim() : '';
    if (!id) throw new Error(`nodes[${i}].id must be a non-empty string`);
    if (reserved.has(id)) throw new Error(`nodes[${i}].id "${id}" is reserved for a boundary node`);
    if (nodeIds.has(id)) throw new Error(`Duplicate node id "${id}"`);
    nodeIds.add(id);
    return {
      id,
      volume_m3: finiteNumber(n.volume_m3 ?? 1, `nodes[${i}].volume_m3`, { min: 0, minExclusive: true }),
      P0_Pa: finiteNumber(n.P0_Pa ?? 3e5, `nodes[${i}].P0_Pa`, { min: 0, minExclusive: true }),
      MW_kg_mol: finiteNumber(n.MW_kg_mol ?? cfg.MW_kg_mol, `nodes[${i}].MW_kg_mol`, { min: 0, minExclusive: true }),
    };
  });

  const rawValves = input.valves ?? PRESSURE_FLOW_DEFAULTS.valves;
  if (!Array.isArray(rawValves)) throw new Error('valves must be an array');
  const valveIds = new Set();
  const nodeExists = (id) => nodeIds.has(id) || reserved.has(id);
  cfg.valves = rawValves.map((v, i) => {
    if (!isPlainObject(v)) throw new Error(`valves[${i}] must be an object`);
    const id = typeof v.id === 'string' ? v.id.trim() : '';
    if (!id) throw new Error(`valves[${i}].id must be a non-empty string`);
    if (valveIds.has(id)) throw new Error(`Duplicate valve id "${id}"`);
    valveIds.add(id);
    const from = typeof v.from === 'string' ? v.from.trim() : '';
    const to = typeof v.to === 'string' ? v.to.trim() : '';
    if (!nodeExists(from)) throw new Error(`valves[${i}] (${id}).from references unknown node "${from}"`);
    if (!nodeExists(to)) throw new Error(`valves[${i}] (${id}).to references unknown node "${to}"`);
    if (from === to) throw new Error(`valves[${i}] (${id}): from and to must differ`);
    const opening = finiteNumber(v.opening ?? 1, `valves[${i}].opening`, { min: 0, max: 1 });
    return {
      id,
      from,
      to,
      Cv: finiteNumber(v.Cv ?? 10, `valves[${i}].Cv`, { min: 0, minExclusive: true }),
      opening,
    };
  });

  const rawControllers = input.controllers ?? PRESSURE_FLOW_DEFAULTS.controllers;
  if (!Array.isArray(rawControllers)) throw new Error('controllers must be an array');
  const controlledValves = new Set();
  cfg.controllers = rawControllers.map((c, i) => {
    if (!isPlainObject(c)) throw new Error(`controllers[${i}] must be an object`);
    const valve = typeof c.valve === 'string' ? c.valve.trim() : '';
    const pvNode = typeof c.pvNode === 'string' ? c.pvNode.trim() : '';
    if (!valveIds.has(valve)) throw new Error(`controllers[${i}].valve references unknown valve "${valve}"`);
    if (!nodeIds.has(pvNode)) throw new Error(`controllers[${i}].pvNode references unknown interior node "${pvNode}"`);
    if (controlledValves.has(valve)) throw new Error(`Multiple controllers target valve "${valve}"`);
    controlledValves.add(valve);
    const openingMin = finiteNumber(c.openingMin ?? 0, `controllers[${i}].openingMin`, { min: 0, max: 1 });
    const openingMax = finiteNumber(c.openingMax ?? 1, `controllers[${i}].openingMax`, { min: 0, max: 1 });
    if (openingMin > openingMax) {
      throw new Error(`controllers[${i}]: openingMin (${openingMin}) must be <= openingMax (${openingMax})`);
    }
    const opening0 = finiteNumber(c.opening0 ?? 0.5, `controllers[${i}].opening0`, { min: 0, max: 1 });
    return {
      valve,
      pvNode,
      setpoint_Pa: finiteNumber(c.setpoint_Pa, `controllers[${i}].setpoint_Pa`, { min: 0, minExclusive: true }),
      Kp: finiteNumber(c.Kp ?? 0, `controllers[${i}].Kp`, { min: 0 }),
      Ki: finiteNumber(c.Ki ?? 0, `controllers[${i}].Ki`, { min: 0 }),
      Kd: finiteNumber(c.Kd ?? 0, `controllers[${i}].Kd`, { min: 0 }),
      opening0,
      openingMin,
      openingMax,
      reverse: Boolean(c.reverse),
    };
  });

  return cfg;
}

/**
 * Stateful pressure-flow network integrator.
 * Used by both simulatePressureFlowNetwork and the coupled dynamic flowsheet so
 * there is a single explicit-Euler + sub-step implementation (no drift between
 * standalone and coupled runs).
 *
 * The stepper is initialized such that its t=0 state and flows are identical to
 * the first recorded sample of simulatePressureFlowNetwork. Each advance(dt)
 * calls the PI(D) controllers at hSub = dt / nSub, recomputes valve flows and
 * integrates vessel moles explicitly. Optional `boundaryPressures` maps an
 * interior node id to a prescribed pressure in Pa (e.g. driven by a flowsheet
 * unit pressure boundary); pinned nodes conserve mass via an equivalent
 * boundary injection recorded in netInMoles.
 */
export function createPressureFlowStepper(config = {}) {
  const cfg = validatePressureFlowConfig(config);
  const { T_K, supplyPressure_Pa, sinkPressure_Pa, MW_kg_mol, maxSubstep_s } = cfg;

  const nodeIndex = new Map(cfg.nodes.map((n, i) => [n.id, i]));
  const nNodes = cfg.nodes.length;
  const initialMolesArr = cfg.nodes.map((n) => (n.P0_Pa * n.volume_m3) / (R_GAS * T_K));
  const moles = initialMolesArr.slice();
  const pressures = cfg.nodes.map((n) => n.P0_Pa);

  const valveState = cfg.valves.map((v) => ({ ...v }));
  const valveIndex = new Map(valveState.map((v, i) => [v.id, i]));

  const ctrlState = cfg.controllers.map((c) => ({
    ...c,
    integral: 0,
    prevPV: pressures[nodeIndex.get(c.pvNode)],
    opening: c.opening0,
  }));

  const isBoundary = (id) => id === 'SUPPLY' || id === 'SINK';
  const nodeMW = (id) => (isBoundary(id) ? MW_kg_mol : cfg.nodes[nodeIndex.get(id)].MW_kg_mol);

  function nodePressure(id, boundary = {}) {
    if (id === 'SUPPLY') return supplyPressure_Pa;
    if (id === 'SINK') return sinkPressure_Pa;
    if (Object.prototype.hasOwnProperty.call(boundary, id) && Number.isFinite(Number(boundary[id]))) {
      return Number(boundary[id]);
    }
    return pressures[nodeIndex.get(id)];
  }

  function computeValveFlows(boundary = {}) {
    const flows = new Array(valveState.length);
    for (let k = 0; k < valveState.length; k++) {
      const v = valveState[k];
      const pFrom = nodePressure(v.from, boundary);
      const pTo = nodePressure(v.to, boundary);
      const forward = pFrom >= pTo;
      const pUp = forward ? pFrom : pTo;
      const pDown = forward ? pTo : pFrom;
      const dP = pUp - pDown;
      if (!(dP > 0) || v.opening <= 0 || v.Cv <= 0) {
        flows[k] = 0;
        continue;
      }
      const mwUp = nodeMW(forward ? v.from : v.to);
      const rhoUp = (pUp * mwUp) / (R_GAS * T_K);
      let m = v.opening * v.Cv * GAS_FLOW_FACTOR * Math.sqrt(Math.max(0, rhoUp * dP));
      if (!Number.isFinite(m)) m = 0;
      flows[k] = forward ? m : -m;
    }
    return flows;
  }

  // Update controllers using current pressures; h is the control interval (0 = initial evaluation).
  function updateControllers(h) {
    for (const c of ctrlState) {
      const pv = pressures[nodeIndex.get(c.pvNode)];
      const e = c.setpoint_Pa - pv;
      const dPV = h > 0 ? (pv - c.prevPV) / h : 0;
      const sign = c.reverse ? -1 : 1;
      const base = c.Kp * e - c.Kd * dPV;
      const dI = c.Ki * e * h;
      let integralNew = c.integral + dI;
      const uCand = c.opening0 + sign * (base + integralNew);
      // Conditional integration anti-windup: do not integrate further into saturation.
      if ((uCand > c.openingMax && sign * dI > 0) || (uCand < c.openingMin && sign * dI < 0)) {
        integralNew = c.integral;
      }
      const uRaw = c.opening0 + sign * (base + integralNew);
      if (!Number.isFinite(uRaw)) {
        c.opening = clamp(c.opening, c.openingMin, c.openingMax);
        continue;
      }
      c.integral = Number.isFinite(integralNew) ? integralNew : c.integral;
      c.opening = clamp(uRaw, c.openingMin, c.openingMax);
      c.prevPV = pv;
      const valve = valveState[valveIndex.get(c.valve)];
      if (valve) valve.opening = c.opening;
    }
  }

  updateControllers(0);
  const flows = computeValveFlows();
  const stepperFlows = flows;

  const stepper = {
    cfg,
    nodeIndex,
    valveIndex,
    valveState,
    ctrlState,
    initialMolesArr,
    moles,
    pressures,
    flows,
    netInMoles: 0,
    finiteOk: true,
    stepsDone: 0,
    time: 0,
    computeValveFlows,
    updateControllers,
    isBoundary,
    /**
     * Advance by exactly `dt` seconds using nSub explicit sub-steps.
     * @param {number} dt
     * @param {{boundaryPressures?: Object<string, number>}} [opts]
     */
    advance(dt, opts = {}) {
      const stepDt = finiteNumber(dt, 'dt', { min: 0, minExclusive: true });
      const boundary = opts.boundaryPressures || {};
      const nSub = Math.max(1, Math.ceil(stepDt / maxSubstep_s - 1e-12));
      const hSub = stepDt / nSub;
      for (let sub = 0; sub < nSub; sub++) {
        updateControllers(hSub);
        const nextFlows = computeValveFlows(boundary);
        // Mutate the exposed array in place so stepper.flows / snapshots never go stale.
        for (let k = 0; k < stepperFlows.length; k++) stepperFlows[k] = nextFlows[k];

        const dn = new Array(nNodes).fill(0);
        for (let k = 0; k < valveState.length; k++) {
          const v = valveState[k];
          const m = stepperFlows[k];
          if (m === 0) continue;
          if (!isBoundary(v.from)) {
            const i = nodeIndex.get(v.from);
            const mw = cfg.nodes[i].MW_kg_mol;
            dn[i] -= (m / mw) * hSub;
            if (isBoundary(v.to)) stepper.netInMoles -= (m / mw) * hSub;
          }
          if (!isBoundary(v.to)) {
            const j = nodeIndex.get(v.to);
            const mw = cfg.nodes[j].MW_kg_mol;
            dn[j] += (m / mw) * hSub;
            if (isBoundary(v.from)) stepper.netInMoles += (m / mw) * hSub;
          }
        }

        for (let i = 0; i < nNodes; i++) {
          const nodeId = cfg.nodes[i].id;
          const hasPin = Object.prototype.hasOwnProperty.call(boundary, nodeId)
            && Number.isFinite(Number(boundary[nodeId]))
            && Number(boundary[nodeId]) > 0;
          let nNext = moles[i] + dn[i];
          if (hasPin) {
            // Prescribed-pressure boundary node: pin moles to P*V/(R*T) and
            // record the implied mole exchange in netInMoles.
            const pinnedP = Number(boundary[nodeId]);
            const pinnedN = (pinnedP * cfg.nodes[i].volume_m3) / (R_GAS * T_K);
            stepper.netInMoles += pinnedN - nNext;
            nNext = pinnedN;
          } else if (!Number.isFinite(nNext) || nNext <= 0) {
            stepper.finiteOk = false;
            nNext = Math.max(1e-12, Number.isFinite(nNext) ? nNext : 1e-12);
          }
          moles[i] = nNext;
          pressures[i] = (moles[i] * R_GAS * T_K) / cfg.nodes[i].volume_m3;
          if (!Number.isFinite(pressures[i]) || pressures[i] <= 0) {
            stepper.finiteOk = false;
            pressures[i] = 1e-9;
          }
        }
        if (!Number.isFinite(stepper.netInMoles)) {
          stepper.finiteOk = false;
          stepper.netInMoles = 0;
        }
      }
      stepper.time += stepDt;
      stepper.stepsDone += 1;
      return { substeps: nSub, hSub };
    },
    /** Immutable snapshot of the current network state. */
    snapshot() {
      const pressures_Pa = {};
      for (let i = 0; i < nNodes; i++) pressures_Pa[cfg.nodes[i].id] = pressures[i];
      const valveFlows_kg_s = {};
      const valveOpenings = {};
      for (let k = 0; k < valveState.length; k++) {
        valveFlows_kg_s[valveState[k].id] = flows[k];
        valveOpenings[valveState[k].id] = valveState[k].opening;
      }
      const controllers = ctrlState.map((c) => {
        const pv = pressures[nodeIndex.get(c.pvNode)];
        return {
          valve: c.valve,
          pvNode: c.pvNode,
          setpoint_Pa: c.setpoint_Pa,
          pv_Pa: pv,
          error_Pa: c.setpoint_Pa - pv,
          opening: c.opening,
          integral: c.integral,
        };
      });
      return { t: stepper.time, pressures_Pa, valveFlows_kg_s, valveOpenings, controllers };
    },
  };

  return stepper;
}

/**
 * Simulate ideal-gas vessel pressure dynamics with valves and PI(D) controllers in the loop.
 * @param {Object} [config={}] overrides of PRESSURE_FLOW_DEFAULTS fields.
 * @returns {Object} time series, final state, controller summary, mass balance and stats.
 */
export function simulatePressureFlowNetwork(config = {}) {
  const st = createPressureFlowStepper(config);
  const cfg = st.cfg;
  const { tFinal, dt } = cfg;
  const nNodes = cfg.nodes.length;
  const nodeIndex = st.nodeIndex;
  const valveState = st.valveState;

  const times = [0];
  const nodePressures_Pa = {};
  const valveFlows_kg_s = {};
  const valveOpenings = {};
  for (const n of cfg.nodes) nodePressures_Pa[n.id] = [n.P0_Pa];
  for (const v of valveState) {
    valveFlows_kg_s[v.id] = [st.flows[valveState.indexOf(v)]];
    valveOpenings[v.id] = [v.opening];
  }

  const nSteps = Math.floor(tFinal / dt + 1e-9);
  const nSub = Math.max(1, Math.ceil(dt / cfg.maxSubstep_s - 1e-12));

  const recordAt = (t) => {
    times.push(t);
    for (let i = 0; i < nNodes; i++) nodePressures_Pa[cfg.nodes[i].id].push(st.pressures[i]);
    for (let k = 0; k < valveState.length; k++) {
      valveFlows_kg_s[valveState[k].id].push(st.flows[k]);
      valveOpenings[valveState[k].id].push(valveState[k].opening);
    }
  };

  let stepsDone = 0;
  let aborted = false;
  for (let s = 1; s <= nSteps; s++) {
    const tStep = s * dt;
    st.advance(dt);
    stepsDone = s;
    recordAt(tStep);
    if (!st.finiteOk) {
      aborted = true;
      break;
    }
  }

  // Pad time series with the last valid state if the run aborted early.
  const totalPoints = nSteps + 1;
  if (aborted) {
    while (times.length < totalPoints) {
      times.push(times[times.length - 1] + dt);
      for (const n of cfg.nodes) {
        const arr = nodePressures_Pa[n.id];
        arr.push(arr[arr.length - 1]);
      }
      for (const v of valveState) {
        const fa = valveFlows_kg_s[v.id];
        fa.push(fa[fa.length - 1]);
        const oa = valveOpenings[v.id];
        oa.push(oa[oa.length - 1]);
      }
    }
  }

  const initialMoles = st.initialMolesArr.reduce((a, b) => a + b, 0);
  const finalMoles = st.moles.reduce((a, b) => a + b, 0);
  const netInMoles = st.netInMoles;
  const massBalanceAbsErr = Math.abs(finalMoles - initialMoles - netInMoles);
  const error_pct = (massBalanceAbsErr / Math.max(initialMoles, 1e-30)) * 100;

  // Stats
  let maxPressure_Pa = -Infinity;
  let minPressure_Pa = Infinity;
  let pressureStdLast10Pct = 0;
  const last10 = [];
  for (const n of cfg.nodes) {
    const arr = nodePressures_Pa[n.id];
    for (const p of arr) {
      if (p > maxPressure_Pa) maxPressure_Pa = p;
      if (p < minPressure_Pa) minPressure_Pa = p;
    }
    const k = Math.max(1, Math.ceil(arr.length * 0.1));
    const tail = arr.slice(arr.length - k);
    const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
    const variance = tail.reduce((a, b) => a + (b - mean) ** 2, 0) / tail.length;
    const std = Math.sqrt(Math.max(0, variance));
    if (std > pressureStdLast10Pct) pressureStdLast10Pct = std;
    last10.push({ mean });
  }
  const refMean = Math.max(...last10.map((x) => Math.abs(x.mean)), 1e-9);
  const settled = Number.isFinite(pressureStdLast10Pct) && pressureStdLast10Pct <= Math.max(0.005 * refMean, 10);
  const stable = st.finiteOk && Number.isFinite(error_pct) && error_pct < 2 && times.length === totalPoints;

  const finalNodes = {};
  for (let i = 0; i < nNodes; i++) {
    finalNodes[cfg.nodes[i].id] = { P_Pa: st.pressures[i] };
  }
  const finalValves = {};
  for (let k = 0; k < valveState.length; k++) {
    const v = valveState[k];
    finalValves[v.id] = { flow_kg_s: st.flows[k], opening: v.opening };
  }

  const controllers = st.ctrlState.map((c) => {
    const pv = st.pressures[nodeIndex.get(c.pvNode)];
    return {
      valve: c.valve,
      pvNode: c.pvNode,
      setpoint_Pa: c.setpoint_Pa,
      finalPV_Pa: pv,
      error_Pa: c.setpoint_Pa - pv,
      finalOpening: c.opening,
    };
  });

  return {
    tFinal,
    dt,
    times,
    nodePressures_Pa,
    valveFlows_kg_s,
    valveOpenings,
    final: { nodes: finalNodes, valves: finalValves },
    controllers,
    massBalance: { initialMoles, finalMoles, netInMoles, error_pct },
    stable,
    stats: {
      steps: stepsDone,
      substepsPerStep: nSub,
      maxPressure_Pa,
      minPressure_Pa,
      settled,
      pressureStdLast10Pct,
    },
  };
}

/**
 * Standalone transient runner for the pressure-flow network.
 * Delegates to the same explicit-Euler/substep stepper as simulatePressureFlowNetwork
 * and returns the identical network result shape (times, nodePressures_Pa,
 * valveFlows_kg_s, valveOpenings, final, controllers, massBalance, stable, stats).
 *
 * @param {Object} [config={}] pressure-flow config (validated with validatePressureFlowConfig)
 * @param {Object} [options={}] optional overrides { tFinal, dt, maxSubstep_s, ...configOverrides }
 * @returns {Object} network result compatible with simulatePressureFlowNetwork
 */
export function runPressureFlowTransient(config = {}, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const merged = { ...(config && typeof config === 'object' ? config : {}), ...opts };
  return simulatePressureFlowNetwork(merged);
}

export default {
  valveMassFlow,
  simulatePressureFlowNetwork,
  runPressureFlowTransient,
  createPressureFlowStepper,
  PRESSURE_FLOW_DEFAULTS,
  validatePressureFlowConfig,
};
