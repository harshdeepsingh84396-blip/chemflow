// ============================================================
// ChemFlow Studio - Dynamic Flowsheet Orchestrator
// Couples topological unit evaluation with RK4 ODE integration
// for thermal holdup and CSTR reaction transients across a flowsheet.
//
// Recycle-aware mode: cyclic strongly-connected components are solved
// implicitly each step (fixed point on the next-step state vector using
// direct substitution / Wegstein / Anderson acceleration). Acyclic
// flowsheets keep the original lagged forward pass bit-for-bit.
//
// Pressure-flow network + PI(D) controller coupling (opt-in, additive):
//   options.pressureFlow      pressure-flow config object (validated with
//                             validatePressureFlowConfig; see pressure_flow.mjs).
//                             When coupled, the flowsheet dt/tFinal drive the
//                             network; pressureFlow.tFinal and pressureFlow.dt
//                             are ignored (flagged in summary.timing).
//   options.couplePressureFlow boolean, default false. Coupling is OR:
//                             couplePressureFlow:true OR presence of
//                             options.pressureFlow enables it; an explicit
//                             couplePressureFlow:false does NOT disable when
//                             pressureFlow is supplied. Omit pressureFlow
//                             (and leave couplePressureFlow unset/false) for
//                             the exact pre-fusion behavior.
//   options.pressureFlowMap   { units: { [unitId]: {
//       pressureNode: 'V-1',        // network node -> unit pressure (Pa/1e5 bar)
//                                   //   and thermal setpoint lift
//       flowValve: 'FCV-1',         // valve mass flow -> unit flowRate
//                                   //   (authoritative: not overwritten by
//                                   //   upstream mixing; flows propagate to
//                                   //   downstream units)
//       flowScale: 1,               // multiplier on |flow_kg_s| (default 1)
//       pressureGain_C_per_bar: 2,  // C setpoint lift per bar above initial node
//                                   //   pressure (default 2.0)
//       boundaryNode: 'V-2',        // optional: pin this network node to the
//                                   //   unit's pressure (bar*1e5) as boundary
//     } } }
//   A unit whose properties.pressureNode names a network node also acts as a
//   pressure boundary for that node (unit state.pressure, bar -> Pa).
//   Each flowsheet step advances the SAME explicit-Euler/sub-step stepper used
//   by simulatePressureFlowNetwork by exactly the flowsheet dt (no second
//   integrator), then applies the mapping BEFORE unit integration. Mapped
//   pressure adds st.pressureTShift_C to the CSTR/HX thermal setpoint.
//   When coupling is off the return value is unchanged; when on the result
//   gains `result.pressureFlow = { times, nodes, valves, controllers, summary }`
//   where nodes[id] = [{ t, P_Pa, P_bar }], valves[id] = [{ t, flow_kg_s,
//   opening }], controllers[valveId] = [{ t, pv_Pa, setpoint_Pa, error_Pa,
//   opening, integral }]. This is a fixed-step explicit-Euler co-simulation,
//   not a monolithic DAE solve.
// ============================================================

import { rk4Step, arrheniusRate } from './reactor_transient.mjs';
import { findSCCs, andersonStep, wegsteinStep } from '../solver/flowsheet_solver.mjs';
import { createPressureFlowStepper } from './pressure_flow.mjs';

/**
 * Topologically sort units for forward pass (ignores back-edges/recycles).
 */
function topoOrder(units, connections) {
  const ids = units.map((u) => u.id);
  const idSet = new Set(ids);
  const adj = new Map(ids.map((id) => [id, []]));
  const inDeg = new Map(ids.map((id) => [id, 0]));
  for (const c of connections || []) {
    if (!idSet.has(c.from) || !idSet.has(c.to) || c.from === c.to) continue;
    adj.get(c.from).push(c.to);
    inDeg.set(c.to, inDeg.get(c.to) + 1);
  }
  const q = ids.filter((id) => inDeg.get(id) === 0);
  const order = [];
  const seen = new Set();
  while (q.length > 0) {
    const u = q.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    order.push(u);
    for (const v of adj.get(u)) {
      const d = inDeg.get(v) - 1;
      inDeg.set(v, d);
      if (d <= 0 && !seen.has(v)) q.push(v);
    }
  }
  for (const id of ids) if (!seen.has(id)) order.push(id);
  return order;
}

/**
 * Canonical unit ordering: deterministic and independent of input array order.
 * Feed units first (by id), then the remaining units by id. Topo order is
 * computed independently of array order because Kahn's queue is seeded from
 * the sorted id list.
 */
function canonicalOrder(units, connections) {
  const base = topoOrder(units, connections);
  // Stable canonicalization: topoOrder depends on input ids ordering only among
  // concurrently-ready nodes; sort each level deterministically by id.
  const ids = new Set(units.map((u) => u.id));
  const adj = new Map(units.map((u) => [u.id, []]));
  const inDeg = new Map(units.map((u) => [u.id, 0]));
  for (const c of connections || []) {
    if (!ids.has(c.from) || !ids.has(c.to) || c.from === c.to) continue;
    adj.get(c.from).push(c.to);
    inDeg.set(c.to, inDeg.get(c.to) + 1);
  }
  const ready = [...ids].filter((id) => inDeg.get(id) === 0).sort();
  const order = [];
  const seen = new Set();
  while (ready.length > 0) {
    ready.sort();
    const u = ready.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    order.push(u);
    for (const v of adj.get(u)) {
      const d = inDeg.get(v) - 1;
      inDeg.set(v, d);
      if (d <= 0 && !seen.has(v)) ready.push(v);
    }
  }
  // Any remaining nodes are in cycles: append in sorted-id order.
  for (const id of [...ids].sort()) if (!seen.has(id)) order.push(id);
  return order.length === base.length ? order : base;
}

/**
 * Find cyclic strongly-connected components among units with canonical
 * ordering so results do not depend on the input order of units/connections.
 */
function analyzeRecycles(units, connections) {
  const ids = units.map((u) => u.id).sort();
  const idSet = new Set(ids);
  const edges = [];
  let edgeIdx = 0;
  for (const c of connections || []) {
    if (!idSet.has(c.from) || !idSet.has(c.to)) continue;
    if (c.from === c.to) {
      edges.push({ id: `e${edgeIdx++}`, from: c.from, to: c.to });
    } else {
      // Normalize direction ordering for deterministic edge ids? Keep as-is but
      // edge ids don't affect SCC detection.
      edges.push({ id: `e${edgeIdx++}`, from: c.from, to: c.to });
    }
  }
  const sccInfo = findSCCs(ids.map((id) => ({ id })), edges);
  const cyclic = sccInfo.cyclicSccs
    .map((scc) => [...scc].sort())
    .filter((scc) => scc.length > 0);
  // Deterministic canonical order of cyclic SCCs: by smallest member id.
  cyclic.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const unitToScc = new Map();
  cyclic.forEach((scc, idx) => {
    for (const id of scc) unitToScc.set(id, idx);
  });
  return { cyclicSccs: cyclic, unitToScc, sccInfo, edges };
}

/**
 * Normalize options.pressureFlowMap into Map<unitId, mapping>.
 * Supported entries: unitId -> { pressureNode?, flowValve?, flowScale?,
 * pressureGain_C_per_bar?, boundaryNode? } (see module header). Unknown units,
 * nodes, valves or controller valves throw clear errors.
 */
function normalizePressureFlowMap(rawMap, unitMap, pfCfg) {
  const out = new Map();
  if (rawMap == null) return out;
  if (typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    throw new Error('options.pressureFlowMap must be an object');
  }
  const unitsMap = rawMap.units && typeof rawMap.units === 'object' ? rawMap.units : rawMap;
  const nodeIds = new Set(pfCfg.nodes.map((n) => n.id));
  const valveIds = new Set(pfCfg.valves.map((v) => v.id));
  for (const [uid, m] of Object.entries(unitsMap)) {
    if (uid === 'units') continue;
    if (!unitMap.has(uid)) {
      throw new Error(`options.pressureFlowMap references unknown unit "${uid}"`);
    }
    if (!m || typeof m !== 'object') {
      throw new Error(`options.pressureFlowMap.units["${uid}"] must be an object`);
    }
    const pressureNode = m.pressureNode != null ? String(m.pressureNode) : null;
    const flowValve = m.flowValve != null ? String(m.flowValve) : null;
    const boundaryNode = m.boundaryNode != null ? String(m.boundaryNode) : null;
    if (pressureNode && !nodeIds.has(pressureNode)) {
      throw new Error(`options.pressureFlowMap.units["${uid}"].pressureNode references unknown node "${pressureNode}"`);
    }
    if (boundaryNode && !nodeIds.has(boundaryNode)) {
      throw new Error(`options.pressureFlowMap.units["${uid}"].boundaryNode references unknown node "${boundaryNode}"`);
    }
    if (flowValve && !valveIds.has(flowValve)) {
      throw new Error(`options.pressureFlowMap.units["${uid}"].flowValve references unknown valve "${flowValve}"`);
    }
    const flowScale = Number.isFinite(Number(m.flowScale)) ? Number(m.flowScale) : 1;
    const pressureGain = Number.isFinite(Number(m.pressureGain_C_per_bar)) ? Number(m.pressureGain_C_per_bar) : 2.0;
    out.set(uid, {
      pressureNode,
      flowValve,
      boundaryNode,
      flowScale,
      pressureGain_C_per_bar: pressureGain,
      _P0_bar: null,
    });
  }
  return out;
}

/**
 * Create a dynamic flowsheet state object from editor-style units and connections.
 * @param {Array} units - Flowsheet units [{ id, type, properties: { flowRate, temp, pressure } }]
 * @param {Array} connections - [{ id, from, to }]
 * @param {Object} [options={}] - { dt: 1, residenceTime_s: 15, A: 1e6, Ea: 45000, deltaH_R: -35000,
 *   pressureFlow?: object, couplePressureFlow?: boolean, pressureFlowMap?: object }
 */
export function createDynamicFlowsheet(units = [], connections = [], options = {}) {
  const dt = Math.max(0.05, Number(options.dt) || 1.0);
  const order = canonicalOrder(units, connections);
  const unitMap = new Map(units.map((u) => [u.id, u]));
  const incoming = new Map(units.map((u) => [u.id, []]));
  for (const c of connections || []) {
    if (incoming.has(c.to) && unitMap.has(c.from)) {
      incoming.get(c.to).push(c.from);
    }
  }
  // Deduplicate and sort incoming sources for deterministic order-independent sums.
  for (const [id, ups] of incoming.entries()) {
    incoming.set(id, [...new Set(ups)].sort());
  }

  const states = new Map();
  for (const u of [...units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const tempC = Number(u.properties?.temp);
    const flow = Math.max(0.01, Number(u.properties?.flowRate) || 10);
    const pres = Math.max(0.1, Number(u.properties?.pressure) || 1);
    const T_K = (Number.isFinite(tempC) ? tempC : 25) + 273.15;
    states.set(u.id, {
      id: u.id,
      type: u.type,
      T_K,
      T_set_K: T_K,
      CA: u.type === 'feed' ? 1.0 : 0.5,
      flowRate: flow,
      pressure: pres,
      tau_s: Math.max(2, Number(options.residenceTime_s) || (u.type === 'cstr' || u.type === 'materials-reactor' ? 20 : 8)),
    });
  }

  const recycleInfo = analyzeRecycles(units, connections);
  const recycleCoupling = options.recycleCoupling !== false && options.recycleCoupling !== 'false' && recycleInfo.cyclicSccs.length > 0;

  // ---- Optional pressure-flow network + controller coupling ----
  const couplingRequested = options.couplePressureFlow === true || options.couplePressureFlow === 'true'
    || (options.pressureFlow !== undefined && options.pressureFlow !== null && options.pressureFlow !== false);
  let pressureFlow = null;
  if (couplingRequested) {
    let stepper;
    try {
      const pfConfig = options.pressureFlow === undefined || options.pressureFlow === null
        ? {} : options.pressureFlow;
      stepper = createPressureFlowStepper(pfConfig);
    } catch (err) {
      throw new Error(`createDynamicFlowsheet: invalid options.pressureFlow config: ${err.message}`);
    }
    const map = normalizePressureFlowMap(options.pressureFlowMap, unitMap, stepper.cfg);
    for (const [uid, m] of map.entries()) {
      if (m.pressureNode) {
        m._P0_bar = stepper.pressures[stepper.nodeIndex.get(m.pressureNode)] / 1e5;
      }
      // Baseline flow for mapped units so trajectories start from a defined state.
      if (m.flowValve) {
        const vIdx = stepper.valveIndex.get(m.flowValve);
        const st = states.get(uid);
        if (st && vIdx !== undefined) {
          st.flowRate = Math.max(0, Math.abs(stepper.flows[vIdx]) * m.flowScale);
          st.flowMapped = true;
        }
      }
    }
    pressureFlow = {
      enabled: true,
      cfg: stepper.cfg,
      stepper,
      map,
      samples: [stepper.snapshot()],
      dt: dt,
      mapInfo: [...map.entries()].map(([unitId, m]) => ({
        unitId,
        pressureNode: m.pressureNode || null,
        flowValve: m.flowValve || null,
        flowScale: m.flowScale,
        pressureGain_C_per_bar: m.pressureGain_C_per_bar,
        boundaryNode: m.boundaryNode || null,
      })),
    };
  }

  return {
    units,
    connections,
    pressureFlow,
    order,
    incoming,
    states,
    dt,
    A: Number(options.A) || 5e5,
    Ea: Number(options.Ea) || 45000,
    deltaH_R: Number.isFinite(Number(options.deltaH_R)) ? Number(options.deltaH_R) : -35000,
    kCp: Number(options.kCp) || 4000,
    disturbances: Array.isArray(options.disturbances) ? options.disturbances : [],
    appliedDisturbances: new Set(),
    recycleCoupling,
    recycleMethod: ['auto', 'anderson', 'wegstein', 'direct'].includes(String(options.recycleMethod || 'anderson').toLowerCase())
      ? String(options.recycleMethod || 'anderson').toLowerCase() : 'anderson',
    recycleTolerance: Math.max(1e-12, Number(options.recycleTolerance) || 1e-9),
    maxRecycleIterations: Math.max(1, Math.min(200, Math.round(Number(options.maxRecycleIterations) || 40))),
    recycleInfo,
    recycleStats: {
      sccCount: recycleInfo.cyclicSccs.length,
      tearEdges: [],
      iterationsPerStep: [],
      maxResidualPerStep: [],
      finalResidual: 0,
      converged: true,
      coupled: recycleCoupling,
    },
    _recycleAndersonState: new Map(),
  };
}

function applyDisturbancesAtStep(dyn, states, t) {
  const disturbances = dyn.disturbances || [];
  if (!dyn.appliedDisturbances) dyn.appliedDisturbances = new Set();
  for (let idx = 0; idx < disturbances.length; idx++) {
    if (dyn.appliedDisturbances.has(idx)) continue;
    const d = disturbances[idx];
    if (!d || typeof d !== 'object') {
      dyn.appliedDisturbances.add(idx);
      continue;
    }
    const atTime = Number(d.atTime_s);
    if (!Number.isFinite(atTime) || t < atTime) continue;

    const st = states.get(d.unitId);
    if (st) {
      if (d.temp_C !== undefined && d.temp_C !== null && Number.isFinite(Number(d.temp_C))) {
        const nextT = Math.max(200, Math.min(2000, Number(d.temp_C) + 273.15));
        st.T_set_K = nextT;
        if (st.type === 'feed') st.T_K = nextT;
      } else if (d.deltaTemp_C !== undefined && d.deltaTemp_C !== null && Number.isFinite(Number(d.deltaTemp_C))) {
        const delta = Number(d.deltaTemp_C);
        st.T_set_K = Math.max(200, Math.min(2000, st.T_set_K + delta));
        if (st.type === 'feed') st.T_K = Math.max(200, Math.min(2000, st.T_K + delta));
      }

      if (d.flowRate !== undefined && d.flowRate !== null && Number.isFinite(Number(d.flowRate))) {
        st.flowRate = Math.max(0.01, Number(d.flowRate));
      } else if (d.deltaFlow_kg_s !== undefined && d.deltaFlow_kg_s !== null && Number.isFinite(Number(d.deltaFlow_kg_s))) {
        st.flowRate = Math.max(0.01, st.flowRate + Number(d.deltaFlow_kg_s));
      }
    }
    dyn.appliedDisturbances.add(idx);
  }
}

/**
 * Compute the next state for a single unit given the previous-step states
 * (for the step update) and a lookup for the upstream states used in mixing.
 * For acyclic units upstream == prevStates; for cyclic SCC units upstream is
 * either the in-progress next-state vector (Gauss-Seidel) or prevStates.
 */
function computeUnitNext(dyn, id, prevStates, upstreamStates, t) {
  const st = dyn.states.get(id);
  const ups = dyn.incoming.get(id) || [];
  const { dt, A, Ea, deltaH_R, kCp } = dyn;
  let T_in_K = st.T_set_K;
  let CA_in = 1.0;
  let flowIn = st.flowRate;

  if (ups.length > 0 && st.type !== 'feed') {
    let sumF = 0, sumFT = 0, sumFCA = 0;
    for (const upId of ups) {
      const uSt = upstreamStates.get(upId);
      if (!uSt) continue;
      sumF += uSt.flowRate;
      sumFT += uSt.flowRate * uSt.T_K;
      sumFCA += uSt.flowRate * uSt.CA;
    }
    if (sumF > 0) {
      T_in_K = sumFT / sumF;
      CA_in = sumFCA / sumF;
      // A mapped valve-flow unit keeps the valve flow authoritative; downstream
      // units without a flowValve inherit the mixed upstream flow as before.
      if (!st.flowMapped) flowIn = sumF;
    }
  }

  if (st.type === 'feed') {
    return { ...st };
  }

  const isReactor = st.type === 'cstr' || st.type === 'materials-reactor';
  const isThermalUnit = st.type === 'hx' || st.type === 'distillation' || st.type === 'mesh-column';
  const tau = st.tau_s;
  const old = prevStates.get(id) || st;
  // Coupled pressure-flow lift (C) applied as an additive offset to the thermal setpoint.
  const pShift = Number.isFinite(st.pressureTShift_C) ? st.pressureTShift_C : 0;
  const effSetK = Math.max(200, Math.min(2000, st.T_set_K + pShift));

  if (isReactor) {
    const y0 = [old.CA, old.T_K];
    const dydt = (_t, y) => {
      const CA = Math.max(0, y[0]);
      const T = Math.max(200, Math.min(2000, y[1]));
      const k = arrheniusRate(A, Ea, T);
      const dCA = (CA_in - CA) / tau - k * CA;
      // Jacket / setpoint thermal relaxation + reaction heat
      const Q_rxn = (-deltaH_R / kCp) * k * CA;
      const dT = (T_in_K - T) / tau + Q_rxn + 0.35 * (effSetK - T) / tau;
      return [dCA, dT];
    };
    const y1 = rk4Step(y0, t, dt, dydt);
    const nextCA = Math.max(0, Math.min(CA_in, y1[0]));
    const nextT = Math.max(200, Math.min(2000, y1[1]));
    return { ...st, CA: nextCA, T_K: nextT, flowRate: flowIn };
  }

  // Thermal holdup + optional duty toward unit setpoint for HX / columns
  const targetT = isThermalUnit ? effSetK : T_in_K;
  const y0 = [old.T_K];
  const dydt = (_t, y) => [(targetT - y[0]) / tau];
  const y1 = rk4Step(y0, t, dt, dydt);
  const nextT = Math.max(200, Math.min(2000, y1[0]));
  return { ...st, T_K: nextT, CA: CA_in, flowRate: flowIn };
}

function stepAcyclicUnit(dyn, id, prevStates, t) {
  const st = dyn.states.get(id);
  const next = computeUnitNext(dyn, id, prevStates, prevStates, t);
  if (st.type === 'feed') return { next, change: 0 };
  return {
    next,
    change: Math.max(Math.abs(next.T_K - st.T_K), Math.abs(next.CA - st.CA)),
  };
}

/**
 * Implicitly solve the next states for a cyclic SCC by fixed-point iteration
 * on the coupled state vector (the recycle stream is evaluated at the new
 * time level rather than the previous snapshot). `upstream` supplies states
 * for units outside the SCC (previous or already-updated next states).
 */
function solveCyclicScc(dyn, scc, prevStates, upstream, t) {
  const tol = dyn.recycleTolerance;
  const maxIter = dyn.maxRecycleIterations;
  const method = dyn.recycleMethod;
  const n = scc.length;
  const dim = 2 * n;
  const pack = (stateMap) => {
    const vec = new Array(dim);
    for (let i = 0; i < n; i++) {
      const s = stateMap.get(scc[i]);
      vec[2 * i] = s.T_K;
      vec[2 * i + 1] = s.CA;
    }
    return vec;
  };
  const unpack = (vec) => {
    const map = new Map();
    for (let i = 0; i < n; i++) {
      const base = { ...prevStates.get(scc[i]) };
      map.set(scc[i], { ...base, T_K: vec[2 * i], CA: vec[2 * i + 1] });
    }
    return map;
  };

  let x = pack(prevStates);
  const scales = new Array(dim);
  for (let i = 0; i < n; i++) {
    scales[2 * i] = Math.max(Math.abs(x[2 * i]), 300);
    scales[2 * i + 1] = 1.0;
  }

  const evalG = (xVec) => {
    const sccStates = unpack(xVec);
    const fullUpstream = new Map(upstream);
    for (const id of scc) fullUpstream.set(id, sccStates.get(id));
    // Gauss-Seidel sweep inside the SCC in canonical order.
    for (const id of scc) {
      const next = computeUnitNext(dyn, id, prevStates, fullUpstream, t);
      sccStates.set(id, next);
      fullUpstream.set(id, next);
    }
    return pack(sccStates);
  };

  // Anderson history is reset each step for stability.
  const andersonState = {};
  let xPrev = null;
  let gPrev = null;
  let g = evalG(x);
  let residual = maxRel(x, g, scales);
  let iterations = 0;
  let converged = residual < tol;

  while (!converged && iterations < maxIter) {
    iterations++;
    let candidate;
    if (method === 'direct' || iterations === 1) {
      const damping = method === 'direct' ? 0.5 : 0.6;
      candidate = x.map((xi, i) => (1 - damping) * xi + damping * g[i]);
    } else if (method === 'wegstein') {
      candidate = wegsteinStep(x, g, xPrev, gPrev, { qMin: -5, qMax: 0, alpha: 0.5 }).xNext;
      if (!candidate.every(Number.isFinite)) candidate = x.map((xi, i) => 0.5 * xi + 0.5 * g[i]);
    } else {
      const a = andersonStep(x, g, andersonState, { andersonDepth: 6, alpha: 0.6, fallbackAlpha: 0.5, scales });
      candidate = a.xNext;
      if (a.nanDetected || !candidate.every(Number.isFinite)) {
        candidate = x.map((xi, i) => 0.5 * xi + 0.5 * g[i]);
      }
    }
    for (let i = 0; i < n; i++) {
      candidate[2 * i] = Math.max(200, Math.min(2000, candidate[2 * i]));
      candidate[2 * i + 1] = Math.max(0, Math.min(1.0, candidate[2 * i + 1]));
    }
    xPrev = x;
    gPrev = g;
    x = candidate;
    g = evalG(x);
    const newResidual = maxRel(x, g, scales);
    if (!Number.isFinite(newResidual) || newResidual > residual * 1.5) {
      const damped = x.map((xi, i) => 0.7 * xPrev[i] + 0.3 * g[i]);
      const gD = evalG(damped);
      const rD = maxRel(damped, gD, scales);
      if (Number.isFinite(rD) && rD < newResidual) {
        x = damped;
        g = gD;
        residual = rD;
      } else {
        x = g.slice();
        g = evalG(x);
        residual = maxRel(x, g, scales);
      }
    } else {
      residual = newResidual;
    }
    converged = residual < tol;
    if (!x.every(Number.isFinite)) {
      x = xPrev;
      g = gPrev;
      residual = Infinity;
      break;
    }
  }

  const finalStates = new Map();
  for (let i = 0; i < n; i++) {
    finalStates.set(scc[i], {
      T_K: Math.max(200, Math.min(2000, g[2 * i])),
      CA: Math.max(0, Math.min(1.0, g[2 * i + 1])),
    });
  }
  return { finalStates, iterations, residual, converged };
}

function maxRel(x, g, scales) {
  let m = 0;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(g[i] - x[i]) / Math.max(Math.abs(x[i]), Math.abs(g[i]), scales[i], 1e-12);
    if (!Number.isFinite(d)) return Infinity;
    if (d > m) m = d;
  }
  return m;
}

/**
 * Advance the fused pressure-flow stepper by one flowsheet dt, record a sample,
 * and push mapped node pressures / valve flows into flowsheet unit state.
 * Boundary pressures come from units that designate properties.pressureNode
 * and/or explicit pressureFlowMap boundaryNode overrides (bar -> Pa).
 */
function applyCoupledPressureFlow(dyn, prevStates) {
  const pf = dyn.pressureFlow;
  if (!pf || !pf.enabled) return;
  const stepper = pf.stepper;

  const boundaryPressures = {};
  // 1) Explicit boundaryNode entries in the map.
  for (const [uid, m] of pf.map.entries()) {
    if (!m.boundaryNode) continue;
    const st = prevStates.get(uid) || dyn.states.get(uid);
    if (st && Number.isFinite(st.pressure) && st.pressure > 0) {
      boundaryPressures[m.boundaryNode] = st.pressure * 1e5;
    }
  }
  // 2) Units declared as pressure boundaries via properties.pressureNode.
  for (const u of dyn.units) {
    const nodeId = u?.properties?.pressureNode;
    if (!nodeId || !stepper.nodeIndex.has(nodeId)) continue;
    const st = prevStates.get(u.id) || dyn.states.get(u.id);
    if (st && Number.isFinite(st.pressure) && st.pressure > 0) {
      boundaryPressures[nodeId] = st.pressure * 1e5;
    }
  }

  stepper.advance(pf.dt, { boundaryPressures });
  pf.samples.push(stepper.snapshot());

  // Push mapped network -> unit state.
  for (const [uid, m] of pf.map.entries()) {
    const st = dyn.states.get(uid);
    if (!st) continue;
    const ps = prevStates.get(uid);
    if (m.pressureNode) {
      const pPa = stepper.pressures[stepper.nodeIndex.get(m.pressureNode)];
      if (Number.isFinite(pPa) && pPa > 0) {
        const pBar = pPa / 1e5;
        st.pressure = Math.max(0.1, Number(pBar.toFixed(6)));
        if (ps) ps.pressure = st.pressure;
        const baseBar = m._P0_bar != null ? m._P0_bar : pBar;
        const isReactor = st.type === 'cstr' || st.type === 'materials-reactor';
        const isThermal = st.type === 'hx' || st.type === 'distillation' || st.type === 'mesh-column';
        st.pressureTShift_C = (isReactor || isThermal) ? m.pressureGain_C_per_bar * (pBar - baseBar) : 0;
      }
    }
    if (m.flowValve) {
      const vIdx = stepper.valveIndex.get(m.flowValve);
      if (vIdx !== undefined) {
        // Authoritative mapped flow: keep 0 as a valid value (no floor clamp).
        const nextFlow = Math.max(0, Math.abs(stepper.flows[vIdx]) * m.flowScale);
        st.flowRate = nextFlow;
        st.flowMapped = true;
        if (ps) ps.flowRate = nextFlow;
      }
    }
  }
}

/**
 * Advance the dynamic flowsheet by one RK4 time step `dt`.
 */
export function stepDynamicFlowsheet(dyn, t = 0, options = {}) {
  const { order, incoming, states, dt } = dyn;
  // Allow per-call disturbances override (runFlowsheetTransient passes options).
  if (options && Array.isArray(options.disturbances) && options.disturbances !== dyn.disturbances) {
    dyn.disturbances = options.disturbances;
  }
  const disturbances = dyn.disturbances || [];

  // Apply disturbances deterministically (idempotent per disturbance index).
  applyDisturbancesAtStep(dyn, states, t);

  // Snapshot t-step states so incoming streams (including recycle back-edges) are order-independent
  const prevStates = new Map();
  for (const [uid, st] of states.entries()) {
    prevStates.set(uid, { ...st });
  }

  // Optional: advance fused pressure-flow network & map to unit state before integrating.
  applyCoupledPressureFlow(dyn, prevStates);

  let maxChange = 0;
  const recycleStats = dyn.recycleStats;
  const cyclicSccs = dyn.recycleInfo ? dyn.recycleInfo.cyclicSccs : [];
  const unitToScc = dyn.recycleInfo ? dyn.recycleInfo.unitToScc : new Map();
  const coupled = dyn.recycleCoupling && cyclicSccs.length > 0;

  if (!coupled) {
    // Original lagged forward pass: exact backward-compatible behavior.
    for (const id of order) {
      const st = states.get(id);
      if (st.type === 'feed') continue;
      const res = stepAcyclicUnit(dyn, id, prevStates, t);
      maxChange = Math.max(maxChange, res.change);
      st.CA = res.next.CA;
      st.T_K = res.next.T_K;
      st.flowRate = res.next.flowRate;
    }
    return maxChange;
  }

  // Coupled mode: process cyclic SCCs first (each solved implicitly with the
  // upstream states available so far), then the remaining units in canonical
  // topological order reading the already-updated states of upstream units.
  const sccState = new Map(); // unitId -> next state (for units already advanced)
  let stepIters = 0;
  let stepResidual = 0;
  let allConverged = true;
  const done = new Set();

  for (const scc of cyclicSccs) {
    const upstream = new Map(prevStates);
    for (const uid of done) upstream.set(uid, { ...states.get(uid) });
    const solved = solveCyclicScc(dyn, scc, prevStates, upstream, t);
    stepIters += solved.iterations;
    stepResidual = Math.max(stepResidual, solved.residual);
    allConverged = allConverged && solved.converged;
    for (const id of scc) {
      const st = states.get(id);
      const ns = solved.finalStates.get(id);
      maxChange = Math.max(maxChange, Math.abs(ns.T_K - st.T_K), Math.abs(ns.CA - st.CA));
      st.T_K = ns.T_K;
      st.CA = ns.CA;
      // Flow rate: mixed sum of upstream flows at the new time level.
      const flowUpstream = new Map(upstream);
      for (const uid of scc) {
        const fs = solved.finalStates.get(uid);
        if (fs) flowUpstream.set(uid, { ...states.get(uid), ...fs });
      }
      const next = computeUnitNext(dyn, id, prevStates, flowUpstream, t);
      st.flowRate = next.flowRate;
      sccState.set(id, { ...st });
      done.add(id);
    }
  }

  for (const id of order) {
    if (done.has(id)) continue;
    const st = states.get(id);
    if (st.type === 'feed') continue;
    const upstream = new Map(prevStates);
    for (const uid of done) upstream.set(uid, states.get(uid));
    const next = computeUnitNext(dyn, id, prevStates, upstream, t);
    maxChange = Math.max(maxChange, Math.abs(next.T_K - st.T_K), Math.abs(next.CA - st.CA));
    st.T_K = next.T_K;
    st.CA = next.CA;
    st.flowRate = next.flowRate;
    sccState.set(id, { ...st });
    done.add(id);
  }

  // Record per-step recycle diagnostics
  if (recycleStats) {
    recycleStats.iterationsPerStep.push(stepIters);
    recycleStats.maxResidualPerStep.push(stepResidual);
    recycleStats.finalResidual = Math.max(recycleStats.finalResidual, stepResidual);
    recycleStats.converged = recycleStats.converged && allConverged;
    if (recycleStats.tearEdges.length === 0) {
      recycleStats.tearEdges = cyclicSccs.flatMap((scc) => {
        const set = new Set(scc);
        return (dyn.connections || [])
          .filter((c) => set.has(c.from) && set.has(c.to))
          .map((c) => c.id || `${c.from}->${c.to}`);
      });
    }
  }

  return maxChange;
}

function buildPressureFlowResult(dyn) {
  const pf = dyn.pressureFlow;
  if (!pf || !pf.enabled) return null;
  const samples = pf.samples;
  const cfg = pf.cfg;
  const times = samples.map((s) => Number(s.t.toFixed(6)));
  const nodes = {};
  for (const n of cfg.nodes) {
    nodes[n.id] = samples.map((s) => ({
      t: Number(s.t.toFixed(6)),
      P_Pa: s.pressures_Pa[n.id],
      P_bar: Number((s.pressures_Pa[n.id] / 1e5).toFixed(6)),
    }));
  }
  const valves = {};
  for (const v of cfg.valves) {
    valves[v.id] = samples.map((s) => ({
      t: Number(s.t.toFixed(6)),
      flow_kg_s: s.valveFlows_kg_s[v.id],
      opening: s.valveOpenings[v.id],
    }));
  }
  const controllers = {};
  for (const c of cfg.controllers) {
    const cIdx = cfg.controllers.indexOf(c);
    controllers[c.valve] = samples.map((s) => {
      const cs = s.controllers[cIdx];
      return {
        t: Number(s.t.toFixed(6)),
        pv_Pa: cs.pv_Pa,
        setpoint_Pa: cs.setpoint_Pa,
        error_Pa: cs.error_Pa,
        opening: cs.opening,
        integral: cs.integral,
      };
    });
  }
  const last = samples[samples.length - 1];
  const stepper = pf.stepper;
  const initialMoles = stepper.initialMolesArr.reduce((a, b) => a + b, 0);
  const finalMoles = stepper.moles.reduce((a, b) => a + b, 0);
  const netInMoles = stepper.netInMoles;
  const initialPressures = {};
  for (const n of cfg.nodes) initialPressures[n.id] = n.P0_Pa;
  const finalNodes = {};
  for (const n of cfg.nodes) finalNodes[n.id] = { P_Pa: last.pressures_Pa[n.id] };
  const finalValves = {};
  for (const v of cfg.valves) {
    finalValves[v.id] = { flow_kg_s: last.valveFlows_kg_s[v.id], opening: last.valveOpenings[v.id] };
  }
  const lastControllers = last.controllers.map((c) => ({
    valve: c.valve,
    pvNode: c.pvNode,
    setpoint_Pa: c.setpoint_Pa,
    finalPV_Pa: c.pv_Pa,
    error_Pa: c.error_Pa,
    finalOpening: c.opening,
  }));
  // Equivalent steady-state margin over the final 10% of samples (mirrors
  // simulatePressureFlowNetwork stats.settled).
  let pressureStdLast10Pct = 0;
  const tailMeans = [];
  for (const n of cfg.nodes) {
    const arr = nodes[n.id].map((s) => s.P_Pa);
    const k = Math.max(1, Math.ceil(arr.length * 0.1));
    const tail = arr.slice(arr.length - k);
    const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
    const variance = tail.reduce((a, b) => a + (b - mean) ** 2, 0) / tail.length;
    pressureStdLast10Pct = Math.max(pressureStdLast10Pct, Math.sqrt(Math.max(0, variance)));
    tailMeans.push(mean);
  }
  const refMean = Math.max(...tailMeans.map((m) => Math.abs(m)), 1e-9);
  const settled = pressureStdLast10Pct <= Math.max(0.005 * refMean, 10);
  const error_pct = (Math.abs(finalMoles - initialMoles - netInMoles) / Math.max(initialMoles, 1e-30)) * 100;
  return {
    enabled: true,
    times,
    nodes,
    valves,
    controllers,
    mapping: pf.mapInfo,
    // Flat fields mirroring the simulatePressureFlowNetwork result shape.
    nodePressures_Pa: Object.fromEntries(cfg.nodes.map((n) => [n.id, nodes[n.id].map((s) => s.P_Pa)])),
    valveFlows_kg_s: Object.fromEntries(cfg.valves.map((v) => [v.id, valves[v.id].map((s) => s.flow_kg_s)])),
    valveOpenings: Object.fromEntries(cfg.valves.map((v) => [v.id, valves[v.id].map((s) => s.opening)])),
    final: { nodes: finalNodes, valves: finalValves },
    controllerSummary: lastControllers,
    massBalance: { initialMoles, finalMoles, netInMoles, error_pct },
    summary: {
      coupled: true,
      dt: pf.dt,
      steps: samples.length - 1,
      timing: {
        flowsheetDt: pf.dt,
        flowsheetTFinal: Number((samples[samples.length - 1].t).toFixed(6)),
        pressureFlowConfigDt: cfg.dt,
        pressureFlowConfigTFinal: cfg.tFinal,
        note: 'Coupled mode advances the pressure-flow network with the flowsheet dt/tFinal; pressureFlow.dt and pressureFlow.tFinal are ignored.',
      },
      maxSubstep_s: cfg.maxSubstep_s,
      substepsPerStep: Math.max(1, Math.ceil(pf.dt / cfg.maxSubstep_s - 1e-12)),
      initialPressures_Pa: initialPressures,
      finalNodes,
      finalValves,
      controllers: lastControllers,
      massBalance: { initialMoles, finalMoles, netInMoles, error_pct },
      pressureStdLast10Pct,
      settled,
      stable: stepper.finiteOk && Number.isFinite(error_pct) && error_pct < 2 && times.length === samples.length,
      mapping: pf.mapInfo,
    },
  };
}

/**
 * Run a full transient simulation on a flowsheet from t=0 to tFinal.
 * @param {Array} units
 * @param {Array} connections
 * @param {Object} [options={}] - { tFinal: 60, dt: 1, pressureFlow?, couplePressureFlow?, pressureFlowMap?, ... }
 */
export function runFlowsheetTransient(units = [], connections = [], options = {}) {
  if (!Array.isArray(units) || units.length === 0) {
    throw new Error('runFlowsheetTransient: at least one unit is required');
  }
  const dt = Math.max(0.05, Number(options.dt) || 1.0);
  const tFinal = Math.max(dt, Math.min(600, Number(options.tFinal) || 60));
  const nSteps = Math.ceil(tFinal / dt);

  // Reproducible runs: never mutate the caller's option object when reading it.
  const dyn = createDynamicFlowsheet(units, connections, { ...options, dt });
  const times = [0];
  const series = {};
  for (const u of [...units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const st = dyn.states.get(u.id);
    series[u.id] = {
      type: u.type,
      T_C: [Number((st.T_K - 273.15).toFixed(2))],
      conversion: [Number((1 - st.CA).toFixed(4))],
      flowRate: [Number(st.flowRate.toFixed(3))],
    };
  }

  let lastMaxChange = 0;
  for (let s = 1; s <= nSteps; s++) {
    const t = Number((s * dt).toFixed(4));
    lastMaxChange = stepDynamicFlowsheet(dyn, t, options);
    times.push(t);
    for (const uid of Object.keys(series)) {
      const st = dyn.states.get(uid);
      series[uid].T_C.push(Number((st.T_K - 273.15).toFixed(2)));
      series[uid].conversion.push(Number((1 - st.CA).toFixed(4)));
      series[uid].flowRate.push(Number(st.flowRate.toFixed(3)));
    }
  }

  const result = {
    dt,
    tFinal,
    steps: nSteps,
    steadyStateReached: lastMaxChange < 1e-3,
    finalMaxDelta: Number(lastMaxChange.toExponential(3)),
    times,
    units: series,
    recycles: {
      coupled: Boolean(dyn.recycleCoupling),
      sccCount: dyn.recycleInfo ? dyn.recycleInfo.cyclicSccs.length : 0,
      sccs: dyn.recycleInfo ? dyn.recycleInfo.cyclicSccs : [],
      tearEdges: dyn.recycleStats ? dyn.recycleStats.tearEdges : [],
      method: dyn.recycleMethod,
      tolerance: dyn.recycleTolerance,
      iterationsPerStep: dyn.recycleStats ? dyn.recycleStats.iterationsPerStep : [],
      maxResidualPerStep: dyn.recycleStats ? dyn.recycleStats.maxResidualPerStep : [],
      finalResidual: dyn.recycleStats ? dyn.recycleStats.finalResidual : 0,
      converged: dyn.recycleStats ? dyn.recycleStats.converged : true,
    },
  };
  if (dyn.pressureFlow && dyn.pressureFlow.enabled) {
    result.pressureFlow = buildPressureFlowResult(dyn);
  }
  return result;
}
