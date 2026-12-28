/**
 * @license MIT
 * Copyright (c) 2026 ChemFlow / ASURA 2.0 Contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * ASURA 2.0 Mixed-Domain Flowsheet Convergence & Recycle Solver (Pure ESM, zero deps).
 * Tarjan SCC, per-SCC hierarchical decomposition, minimum feedback tear selection,
 * bounded Wegstein, scaled Good Broyden, Type-II Anderson Acceleration (DIIS),
 * damped direct substitution, auto fallback, global balances, and multi-domain benchmarks.
 */

import { componentData, mixtureCpKjPerKgK, latentHeatKjPerKg, psatPa, rachfordRice } from '../thermo.mjs';
import { simulateElectrolyzer } from '../units_ops/specialty_units.mjs';

const T_REF_K = 298.15;
const FARADAY_C_PER_MOL = 96485.332123310018;

const vecAdd = (a, b, s = 1) => a.map((v, i) => v + s * b[i]);
const vecSub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((acc, v, i) => acc + v * b[i], 0);
const norm = (a) => Math.sqrt(dot(a, a));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mixVec = (x, g, alpha) => x.map((xi, i) => (1 - alpha) * xi + alpha * g[i]);

function normComp(massMap, total) {
  const out = {};
  if (total <= 0) return out;
  for (const [c, m] of Object.entries(massMap)) if (m > 0) out[c] = m / total;
  return out;
}

// Normalize a stream object to the canonical ASURA 2.0 schema.
function normalizeStream(raw = {}) {
  const T_K = Number.isFinite(raw.T_K) && raw.T_K > 0 ? raw.T_K : T_REF_K;
  const P_Pa = Number.isFinite(raw.P_Pa) && raw.P_Pa > 0 ? raw.P_Pa : 101325;
  const m_dot_kg_s = Number.isFinite(raw.m_dot_kg_s) && raw.m_dot_kg_s >= 0 ? raw.m_dot_kg_s : 0;
  const tds_mg_L = Number.isFinite(raw.tds_mg_L) && raw.tds_mg_L >= 0 ? raw.tds_mg_L : 0;
  const phase = typeof raw.phase === 'string' && raw.phase.length > 0 ? raw.phase : 'liquid';

  const comp = {};
  let sum = 0;
  if (raw.comp && typeof raw.comp === 'object') {
    for (const [k, v] of Object.entries(raw.comp)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) { comp[k] = v; sum += v; }
    }
  }
  if (sum > 0) for (const k of Object.keys(comp)) comp[k] /= sum;
  const enthalpy_kW = Number.isFinite(raw.enthalpy_kW)
    ? raw.enthalpy_kW
    : computeStreamEnthalpyKw({ T_K, m_dot_kg_s, comp, phase });
  return { T_K, P_Pa, m_dot_kg_s, comp, phase, enthalpy_kW, tds_mg_L };
}

// Estimate stream enthalpy [kW] relative to liquid at T_REF_K = 298.15 K.
function computeStreamEnthalpyKw({ m_dot_kg_s: m = 0, T_K: T = T_REF_K, comp = {}, phase }) {
  if (m <= 0) return 0;
  const keys = Object.keys(comp);
  if (keys.length === 0) return m * 4.18 * (T - T_REF_K);

  const molComp = {};
  let totalMol = 0, allKnown = true;
  for (const c of keys) {
    try {
      const n = comp[c] / componentData(c).mw;
      molComp[c] = n;
      totalMol += n;
    } catch { allKnown = false; break; }
  }

  let cp = 2.5;
  if (allKnown && totalMol > 0) {
    for (const c of keys) molComp[c] /= totalMol;
    const cpCalc = mixtureCpKjPerKgK(molComp, 0.5 * (T + T_REF_K), phase === 'vapor' ? 'gas' : 'liquid');
    if (Number.isFinite(cpCalc) && cpCalc > 0) cp = cpCalc;
  }
  let hSpec = cp * (T - T_REF_K);
  if (phase === 'vapor' && allKnown) {
    for (const c of keys) hSpec += comp[c] * latentHeatKjPerKg(c, Math.min(T, componentData(c).tc * 0.99));
  }
  return m * hSpec;
}

// Find Strongly Connected Components via Tarjan's algorithm in topological order (source -> sink).
function findSCCs(nodes, edges) {
  const nodeIds = nodes.map((n) => n.id);
  const adj = new Map(nodeIds.map((id) => [id, []]));
  const selfLoops = new Set();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e.to);
    if (e.from === e.to) selfLoops.add(e.from);
  }

  let index = 0;
  const indices = new Map(), lowlink = new Map(), onStack = new Set(), stack = [], rawSccs = [];
  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) { strongConnect(w); lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w))); }
      else if (onStack.has(w)) lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
    }
    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== v);
      rawSccs.push(scc);
    }
  }

  for (const id of nodeIds) if (!indices.has(id)) strongConnect(id);
  const sccs = rawSccs.reverse();
  const nodeToScc = new Map();
  sccs.forEach((scc, idx) => scc.forEach((id) => nodeToScc.set(id, idx)));
  const cyclicSccs = sccs.filter((scc) => scc.length > 1 || (scc.length === 1 && selfLoops.has(scc[0])));
  return { sccs, cyclicSccs, selfLoops, nodeToScc, condensationOrder: sccs.map((_, idx) => idx) };
}

function buildSubgraphAdj(nodeIds, edges, excludedEdgeIds) {
  const nodeSet = new Set(nodeIds);
  const adj = new Map(nodeIds.map((id) => [id, []]));
  const inDeg = new Map(nodeIds.map((id) => [id, 0]));
  for (const e of edges) {
    if (excludedEdgeIds.has(e.id) || !nodeSet.has(e.from) || !nodeSet.has(e.to)) continue;
    adj.get(e.from).push(e);
    inDeg.set(e.to, inDeg.get(e.to) + 1);
  }
  return { adj, inDeg };
}

function topologicalSortSubset(nodeIds, edges, excludedEdgeIds) {
  const { adj, inDeg } = buildSubgraphAdj(nodeIds, edges, excludedEdgeIds);
  const queue = nodeIds.filter((id) => inDeg.get(id) === 0);
  const order = [];
  while (queue.length > 0) {
    const u = queue.shift();
    order.push(u);
    for (const e of adj.get(u)) {
      const deg = inDeg.get(e.to) - 1;
      inDeg.set(e.to, deg);
      if (deg === 0) queue.push(e.to);
    }
  }
  return order.length === nodeIds.length ? order : null;
}

function findCycleEdges(nodeIds, edges, excludedEdgeIds) {
  const { adj } = buildSubgraphAdj(nodeIds, edges, excludedEdgeIds);
  const state = new Map(), parentEdge = new Map(); // 0=unvisited, 1=visiting, 2=done
  for (const start of nodeIds) {
    if (state.get(start) === 2) continue;
    const stack = [{ node: start, iterIdx: 0 }];
    state.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const outEdges = adj.get(top.node) || [];
      if (top.iterIdx >= outEdges.length) { state.set(top.node, 2); stack.pop(); continue; }
      const edge = outEdges[top.iterIdx++];
      const nxt = edge.to;
      if (nxt === top.node) return [edge];
      const st = state.get(nxt) || 0;
      if (st === 1) {
        const cycle = [edge];
        let cur = top.node;
        while (cur !== nxt && parentEdge.has(cur)) { const pe = parentEdge.get(cur); cycle.push(pe); cur = pe.from; }
        return cycle.reverse();
      }
      if (st === 0) { parentEdge.set(nxt, edge); state.set(nxt, 1); stack.push({ node: nxt, iterIdx: 0 }); }
    }
  }
  return null;
}

// Select minimum feedback tear edges for cyclic SCCs and compute cycle-broken evaluation order.
function selectTearStreams(nodes, edges) {
  const sccResult = findSCCs(nodes, edges);
  const tearEdgeIds = new Set(edges.filter((e) => e.isTear === true).map((e) => e.id));

  for (const scc of sccResult.sccs) {
    const sccSet = new Set(scc);
    const sccEdges = edges.filter((e) => sccSet.has(e.from) && sccSet.has(e.to));
    if (sccEdges.length === 0) continue;
    for (const e of sccEdges) if (e.from === e.to) tearEdgeIds.add(e.id);

    let cycle;
    while ((cycle = findCycleEdges(scc, sccEdges, tearEdgeIds)) !== null) {
      const inDeg = new Map(scc.map((id) => [id, 0])), outDeg = new Map(scc.map((id) => [id, 0]));
      for (const e of sccEdges) {
        if (tearEdgeIds.has(e.id)) continue;
        outDeg.set(e.from, outDeg.get(e.from) + 1);
        inDeg.set(e.to, inDeg.get(e.to) + 1);
      }
      let bestEdge = cycle[cycle.length - 1], bestScore = -Infinity;
      for (const e of cycle) {
        const score = (e.initialGuess ? 1000 : 0) + outDeg.get(e.from) + inDeg.get(e.to);
        if (score > bestScore) { bestScore = score; bestEdge = e; }
      }
      tearEdgeIds.add(bestEdge.id);
    }
  }

  const evaluationOrder = [];
  for (const scc of sccResult.sccs) {
    const isCyclic = scc.length > 1 || sccResult.selfLoops.has(scc[0]);
    evaluationOrder.push(...(!isCyclic ? scc : topologicalSortSubset(scc, edges, tearEdgeIds) || scc));
  }
  return { tearEdges: edges.filter((e) => tearEdgeIds.has(e.id)), tearEdgeIds, evaluationOrder, sccResult };
}

// Tear-stream vectorization helpers
function collectComponents(flowsheet, tearEdges) {
  const compSet = new Set();
  const add = (s) => { if (s && s.comp) for (const k of Object.keys(s.comp)) compSet.add(k); };
  if (flowsheet.feeds) for (const s of Object.values(flowsheet.feeds)) add(s);
  for (const e of tearEdges) add(e.initialGuess);
  if (compSet.size === 0) compSet.add('water');
  return Array.from(compSet).sort();
}

function packTearVector(edgeStreams, tearEdges, components) {
  const vec = [];
  for (const e of tearEdges) {
    const s = normalizeStream(edgeStreams.get(e.id) || e.initialGuess || {});
    vec.push(s.T_K, s.P_Pa, s.tds_mg_L);
    for (const c of components) vec.push(s.m_dot_kg_s * (s.comp[c] || 0));
  }
  return vec;
}

function unpackTearVector(vec, tearEdges, components) {
  const stride = 3 + components.length, map = new Map();
  for (let idx = 0; idx < tearEdges.length; idx++) {
    const off = idx * stride, compMass = {};
    let mTotal = 0;
    for (let j = 0; j < components.length; j++) {
      const mc = Math.max(0, vec[off + 3 + j]);
      if (mc > 0) { compMass[components[j]] = mc; mTotal += mc; }
    }
    map.set(tearEdges[idx].id, normalizeStream({
      T_K: Math.max(50, vec[off]), P_Pa: Math.max(100, vec[off + 1]), tds_mg_L: Math.max(0, vec[off + 2]),
      m_dot_kg_s: mTotal, comp: normComp(compMass, mTotal), phase: (tearEdges[idx].initialGuess || {}).phase || 'liquid',
    }));
  }
  return map;
}

function clampTearVector(vec, tearEdges, components) {
  const stride = 3 + components.length, out = vec.slice();
  for (let idx = 0; idx < tearEdges.length; idx++) {
    const off = idx * stride;
    out[off] = clamp(out[off], 50, 3000);
    out[off + 1] = clamp(out[off + 1], 100, 1e8);
    out[off + 2] = Math.max(0, out[off + 2]);
    for (let j = 0; j < components.length; j++) out[off + 3 + j] = Math.max(0, out[off + 3 + j]);
  }
  return out;
}

function computeVectorScales(tearEdges, components) {
  const stride = 3 + components.length;
  const scales = new Array(tearEdges.length * stride).fill(1.0);
  for (let idx = 0; idx < tearEdges.length; idx++) {
    const off = idx * stride;
    const s = normalizeStream(tearEdges[idx].initialGuess || {});
    scales[off] = Math.max(s.T_K, 300);
    scales[off + 1] = Math.max(s.P_Pa, 1e5);
    scales[off + 2] = Math.max(s.tds_mg_L, 100);
    const mFloor = Math.max(0.01 * Math.max(s.m_dot_kg_s, 1.0), 1e-3);
    for (let j = 0; j < components.length; j++) {
      const mc = s.m_dot_kg_s * (s.comp[components[j]] || 0);
      scales[off + 3 + j] = Math.max(mc, mFloor);
    }
  }
  return scales;
}

function computeRelativeResidual(x, g, scales) {
  let maxRel = 0, sumSq = 0;
  for (let i = 0; i < x.length; i++) {
    const diff = g[i] - x[i];
    if (!Number.isFinite(diff)) return { relativeResidual: Infinity, l2Residual: Infinity };
    const rel = Math.abs(diff) / Math.max(Math.abs(x[i]), Math.abs(g[i]), scales ? scales[i] : 1e-6, 1e-12);
    if (rel > maxRel) maxRel = rel;
    sumSq += rel * rel;
  }
  return { relativeResidual: maxRel, l2Residual: Math.sqrt(sumSq / Math.max(x.length, 1)) };
}

// Component-wise bounded Wegstein acceleration step: q_i = clamp(s_i / (s_i - 1), [qMin, qMax]).
function wegsteinStep(x, g, xPrev = null, gPrev = null, options = {}) {
  const qMin = options.qMin ?? -5, qMax = options.qMax ?? 0, alpha = options.alpha ?? 0.7;
  const xNext = new Array(x.length), q = new Array(x.length);
  let fellBackCount = 0;

  for (let i = 0; i < x.length; i++) {
    const fallback = (1 - alpha) * x[i] + alpha * g[i];
    const dx = xPrev && gPrev ? x[i] - xPrev[i] : 0;
    const s = xPrev && gPrev && Math.abs(dx) >= 1e-14 ? (g[i] - gPrev[i]) / dx : NaN;
    if (!Number.isFinite(s) || Math.abs(s - 1) < 1e-12) {
      q[i] = 1 - alpha; xNext[i] = fallback; fellBackCount++; continue;
    }
    const qi = clamp(s / (s - 1), qMin, qMax);
    const cand = qi * x[i] + (1 - qi) * g[i];
    q[i] = qi;
    if (Number.isFinite(cand)) xNext[i] = cand;
    else { xNext[i] = fallback; fellBackCount++; }
  }
  return { xNext, q, fellBackCount };
}

// Good Broyden quasi-Newton step with Sherman-Morrison inverse-Jacobian update for f(x) = g(x) - x = 0.
function broydenStep(x, f, state = {}, options = {}) {
  const n = x.length, minDenom = options.minDenom ?? 1e-16, damping = options.damping ?? 1.0;
  if (f.some((v) => !Number.isFinite(v))) return { xNext: x.slice(), state, stepNorm: 0, stagnant: false, nanDetected: true };

  const scales = Array.isArray(options.scales) && options.scales.length === n
    ? options.scales.map((s) => (Number.isFinite(s) && s > 0 ? s : 1.0))
    : null;
  const xs = scales ? x.map((v, i) => v / scales[i]) : x.slice();
  const fs = scales ? f.map((v, i) => v / scales[i]) : f.slice();

  if (!state.H || state.H.length !== n) {
    state.H = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? -1 : 0)));
    state.xPrev = null; state.fPrev = null; state.stagnationCount = 0;
  }

  if (state.xPrev && state.fPrev) {
    const dx = vecSub(xs, state.xPrev), df = vecSub(fs, state.fPrev);
    const Hdf = state.H.map((row) => dot(row, df));
    const dxTH = Array.from({ length: n }, (_, j) => state.H.reduce((s, row, i) => s + dx[i] * row[j], 0));
    const denom = dot(dx, Hdf);
    if (Number.isFinite(denom) && Math.abs(denom) > minDenom) {
      for (let i = 0; i < n; i++) {
        const u = dx[i] - Hdf[i];
        for (let j = 0; j < n; j++) state.H[i][j] += (u * dxTH[j]) / denom;
      }
    }
  }

  const stepScaled = state.H.map((row) => -damping * dot(row, fs));
  if (stepScaled.some((v) => !Number.isFinite(v))) return { xNext: x.slice(), state, stepNorm: 0, stagnant: false, nanDetected: true };
  const step = scales ? stepScaled.map((v, i) => v * scales[i]) : stepScaled;
  const stepNorm = norm(step);
  const stepNormScaled = norm(stepScaled);
  const stagnant = stepNormScaled < 1e-15 && fs.some((v) => Math.abs(v) > 1e-6);
  if (stagnant) state.stagnationCount = (state.stagnationCount || 0) + 1;
  state.xPrev = xs; state.fPrev = fs;

  return { xNext: vecAdd(x, step), state, stepNorm, stagnant: stagnant && state.stagnationCount >= 3, nanDetected: false };
}

function solveLinearSystem(A, b) {
  const k = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let p = 0; p < k; p++) {
    let pivotRow = p;
    let pivotVal = Math.abs(M[p][p]);
    for (let r = p + 1; r < k; r++) {
      const av = Math.abs(M[r][p]);
      if (av > pivotVal) { pivotVal = av; pivotRow = r; }
    }
    if (!Number.isFinite(pivotVal) || pivotVal < 1e-18) return null;
    if (pivotRow !== p) { const tmp = M[p]; M[p] = M[pivotRow]; M[pivotRow] = tmp; }
    const diag = M[p][p];
    for (let r = p + 1; r < k; r++) {
      const factor = M[r][p] / diag;
      if (!Number.isFinite(factor)) return null;
      M[r][p] = 0;
      for (let c = p + 1; c <= k; c++) M[r][c] -= factor * M[p][c];
    }
  }
  const sol = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let s = M[i][k];
    for (let j = i + 1; j < k; j++) s -= M[i][j] * sol[j];
    const v = s / M[i][i];
    if (!Number.isFinite(v)) return null;
    sol[i] = v;
  }
  return sol;
}

// Type-II Anderson Acceleration (DIIS mixing) for x = g(x), O(m * n + m^3) per step.
function andersonStep(x, g, state = {}, options = {}) {
  const n = x.length;
  const m = Math.max(0, Math.floor(options.andersonDepth ?? 8));
  const beta = options.alpha ?? 1.0;
  const fallbackAlpha = options.fallbackAlpha ?? options.alpha ?? 0.7;
  const reg = options.reg ?? 1e-10;

  if (x.some((v) => !Number.isFinite(v)) || g.some((v) => !Number.isFinite(v))) {
    return { xNext: x.slice(), state, stepNorm: 0, fallbackUsed: true, nanDetected: true };
  }

  const scales = Array.isArray(options.scales) && options.scales.length === n
    ? options.scales.map((s) => (Number.isFinite(s) && s > 0 ? s : 1.0))
    : null;
  const xs = scales ? x.map((v, i) => v / scales[i]) : x.slice();
  const fs = scales ? g.map((gi, i) => (gi - x[i]) / scales[i]) : vecSub(g, x);

  if (!state.dX || state.n !== n) {
    state.n = n;
    state.dX = [];
    state.dF = [];
    state.xPrev = null;
    state.fPrev = null;
  }

  if (state.xPrev && state.fPrev && m > 0) {
    state.dX.push(vecSub(xs, state.xPrev));
    state.dF.push(vecSub(fs, state.fPrev));
    while (state.dX.length > m) {
      state.dX.shift();
      state.dF.shift();
    }
  }

  state.xPrev = xs.slice();
  state.fPrev = fs.slice();

  const k = state.dX.length;
  if (k === 0) {
    const xNext = mixVec(x, g, beta);
    return { xNext, state, stepNorm: norm(vecSub(xNext, x)), fallbackUsed: false, nanDetected: false };
  }

  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const rhs = new Array(k).fill(0);
  for (let i = 0; i < k; i++) {
    rhs[i] = dot(state.dF[i], fs);
    for (let j = i; j < k; j++) {
      const val = dot(state.dF[i], state.dF[j]) + (i === j ? reg : 0);
      A[i][j] = val;
      A[j][i] = val;
    }
  }

  const gamma = solveLinearSystem(A, rhs);
  if (!gamma) {
    const fb = mixVec(x, g, fallbackAlpha);
    return { xNext: fb, state, stepNorm: norm(vecSub(fb, x)), fallbackUsed: true, nanDetected: false };
  }

  const xScaledNext = xs.slice();
  for (let i = 0; i < n; i++) {
    let upd = beta * fs[i];
    for (let j = 0; j < k; j++) {
      upd -= gamma[j] * (state.dX[j][i] + beta * state.dF[j][i]);
    }
    xScaledNext[i] += upd;
  }

  const xNext = scales ? xScaledNext.map((v, i) => v * scales[i]) : xScaledNext;
  if (xNext.some((v) => !Number.isFinite(v))) {
    const fb = mixVec(x, g, fallbackAlpha);
    return { xNext: fb, state, stepNorm: norm(vecSub(fb, x)), fallbackUsed: true, nanDetected: false };
  }
  return { xNext, state, stepNorm: norm(vecSub(xNext, x)), fallbackUsed: false, nanDetected: false };
}

// Evaluate flowsheet graph once in evaluationOrder using tearStreamMap for tear edges.
function evaluateGraphPass(flowsheet, evaluationOrder, tearEdgeIds, tearStreamMap) {
  const nodeMap = new Map(flowsheet.nodes.map((n) => [n.id, n]));
  const incoming = new Map(flowsheet.nodes.map((n) => [n.id, []]));
  const outgoing = new Map(flowsheet.nodes.map((n) => [n.id, []]));
  const edgeStreams = new Map();

  for (const e of flowsheet.edges) {
    if (incoming.has(e.to)) incoming.get(e.to).push(e);
    if (outgoing.has(e.from)) outgoing.get(e.from).push(e);
    if (tearEdgeIds.has(e.id)) edgeStreams.set(e.id, normalizeStream(tearStreamMap.get(e.id) || e.initialGuess || {}));
    else if (flowsheet.feeds && flowsheet.feeds[e.id]) edgeStreams.set(e.id, normalizeStream(flowsheet.feeds[e.id]));
  }

  const nodeResults = new Map(), computedTearOutputs = new Map();
  const feedEntries = flowsheet.feeds ? Object.entries(flowsheet.feeds) : [];
  for (const nodeId of evaluationOrder) {
    const node = nodeMap.get(nodeId), inputs = {};
    for (const e of incoming.get(nodeId)) if (edgeStreams.has(e.id)) inputs[e.toPort] = edgeStreams.get(e.id);
    for (const [k, s] of feedEntries) {
      if (k.startsWith(`${nodeId}:`) || k.startsWith(`${nodeId}.`)) inputs[k.slice(nodeId.length + 1)] = normalizeStream(s);
    }

    const res = node.solve(inputs, node.state || {}), outlets = {};
    if (res && res.outlets) for (const [port, s] of Object.entries(res.outlets)) outlets[port] = normalizeStream(s);
    nodeResults.set(nodeId, {
      id: node.id, type: node.type, domain: node.domain, outlets,
      duty_kW: Number.isFinite(res?.duty_kW) ? res.duty_kW : 0,
      power_kW: Number.isFinite(res?.power_kW) ? res.power_kW : 0,
      meta: res?.meta || {},
    });
    for (const e of outgoing.get(nodeId)) {
      const outStream = outlets[e.fromPort];
      if (outStream) (tearEdgeIds.has(e.id) ? computedTearOutputs : edgeStreams).set(e.id, outStream);
    }
  }

  const finalEdgeStreams = new Map(edgeStreams);
  for (const [eid, s] of computedTearOutputs.entries()) finalEdgeStreams.set(eid, s);
  return { nodeResults, edgeStreams: finalEdgeStreams, computedTearOutputs };
}

// Verify global mass, component, and energy balances across external feeds and unconnected outlets.
function verifyGlobalBalances(flowsheet, nodeResults) {
  const connectedOut = new Set(flowsheet.edges.map((e) => `${e.from}:${e.fromPort}`));
  const connectedIn = new Set(flowsheet.edges.map((e) => `${e.to}:${e.toPort}`));
  const nodeIds = new Set(flowsheet.nodes.map((n) => n.id));
  let totalMassIn_kg_s = 0, totalMassOut_kg_s = 0, enthalpyIn_kW = 0, enthalpyOut_kW = 0, totalDuty_kW = 0, totalPower_kW = 0;
  const compIn = {}, compOut = {};

  const accum = (stream, targetComp, isOut) => {
    const s = normalizeStream(stream);
    if (isOut) { totalMassOut_kg_s += s.m_dot_kg_s; enthalpyOut_kW += s.enthalpy_kW; }
    else { totalMassIn_kg_s += s.m_dot_kg_s; enthalpyIn_kW += s.enthalpy_kW; }
    for (const [c, frac] of Object.entries(s.comp)) targetComp[c] = (targetComp[c] || 0) + s.m_dot_kg_s * frac;
  };

  if (flowsheet.feeds) {
    for (const [key, rawStream] of Object.entries(flowsheet.feeds)) {
      const sep = key.indexOf(':') !== -1 ? key.indexOf(':') : key.indexOf('.');
      const isNodePort = sep !== -1 && nodeIds.has(key.slice(0, sep));
      if (!isNodePort || !connectedIn.has(`${key.slice(0, sep)}:${key.slice(sep + 1)}`)) accum(rawStream, compIn, false);
    }
  }
  for (const res of nodeResults.values()) {
    totalDuty_kW += res.duty_kW || 0; totalPower_kW += res.power_kW || 0;
    for (const [port, s] of Object.entries(res.outlets)) if (!connectedOut.has(`${res.id}:${port}`)) accum(s, compOut, true);
  }

  const massBalanceError_kg_s = Math.abs(totalMassOut_kg_s - totalMassIn_kg_s);
  const componentBalance = {};
  for (const c of Array.from(new Set([...Object.keys(compIn), ...Object.keys(compOut)])).sort()) {
    const mIn = compIn[c] || 0, mOut = compOut[c] || 0, err = Math.abs(mOut - mIn);
    componentBalance[c] = { in_kg_s: mIn, out_kg_s: mOut, error_kg_s: err, relativeError: err / Math.max(mIn, mOut, 1e-12) };
  }
  const energyBalanceError_kW = Math.abs(enthalpyOut_kW - (enthalpyIn_kW + totalDuty_kW + totalPower_kW));
  const energyScale = Math.max(Math.abs(enthalpyIn_kW) + Math.abs(totalDuty_kW) + Math.abs(totalPower_kW), 1e-6);
  return {
    totalMassIn_kg_s, totalMassOut_kg_s, massBalanceError_kg_s,
    relativeMassError: massBalanceError_kg_s / Math.max(totalMassIn_kg_s, 1e-12), componentBalance,
    energyBalance: { enthalpyIn_kW, enthalpyOut_kW, totalDuty_kW, totalPower_kW, energyBalanceError_kW, relativeEnergyError: energyBalanceError_kW / energyScale },
  };
}

const TEAR_METHODS = new Set(['direct', 'wegstein', 'broyden', 'anderson']);

function runTearMethod(methodName, flowsheet, tearInfo, components, x0, scales, options) {
  if (!TEAR_METHODS.has(methodName)) throw new Error(`Unknown tear acceleration method "${methodName}"`);
  const { tearEdges, tearEdgeIds, evaluationOrder } = tearInfo;
  const maxIter = options.maxIterations ?? 100, tol = options.tolerance ?? 1e-8, alpha = options.alpha ?? 0.7;
  let x = x0.slice(), xPrev = null, gPrev = null, lastPass = null, finalResidual = Infinity;
  const broydenState = {}, andersonState = {}, history = [];
  const evalG = (vec) => {
    const pass = evaluateGraphPass(flowsheet, evaluationOrder, tearEdgeIds, unpackTearVector(vec, tearEdges, components));
    return { g: packTearVector(pass.computedTearOutputs, tearEdges, components), pass };
  };

  for (let iter = 1; iter <= maxIter; iter++) {
    const { g, pass } = evalG(x);
    lastPass = pass;
    const { relativeResidual, l2Residual } = computeRelativeResidual(x, g, scales);
    finalResidual = relativeResidual;
    history.push({ iteration: iter, residualNorm: l2Residual, relativeResidual, method: methodName });

    if (!Number.isFinite(relativeResidual)) return { converged: false, reason: 'nan', history, lastPass, finalResidual };
    if (relativeResidual < tol) return { converged: true, reason: 'converged', history, lastPass, finalResidual };
    if (iter > 3 && relativeResidual > 1e6) return { converged: false, reason: 'diverged', history, lastPass, finalResidual };

    let xCandidate;
    if (methodName === 'direct') {
      xCandidate = mixVec(x, g, alpha);
    } else if (methodName === 'wegstein') {
      xCandidate = wegsteinStep(x, g, xPrev, gPrev, { qMin: options.qMin ?? -5, qMax: options.qMax ?? 0, alpha }).xNext;
    } else {
      if (methodName === 'broyden') {
        const b = broydenStep(x, vecSub(g, x), broydenState, { damping: options.broydenDamping ?? 1.0, scales });
        if (b.nanDetected || b.stagnant) return { converged: false, reason: b.nanDetected ? 'nan' : 'stagnant', history, lastPass, finalResidual };
        xCandidate = b.xNext;
      } else {
        const a = andersonStep(x, g, andersonState, {
          andersonDepth: options.andersonDepth ?? 8,
          alpha: options.andersonAlpha ?? options.alpha ?? 1.0,
          fallbackAlpha: alpha,
          scales,
        });
        if (a.nanDetected) return { converged: false, reason: 'nan', history, lastPass, finalResidual };
        xCandidate = a.xNext;
      }
      const clampedCand = clampTearVector(xCandidate, tearEdges, components);
      const probeRes = computeRelativeResidual(clampedCand, evalG(clampedCand).g, scales).relativeResidual;
      if (!Number.isFinite(probeRes) || probeRes > Math.max(relativeResidual * 2.5, 10)) {
        const diff = vecSub(clampedCand, x);
        const improved = [0.5, 0.25, 0.1]
          .map((lam) => clampTearVector(vecAdd(x, diff, lam), tearEdges, components))
          .find((cand) => {
            const dRes = computeRelativeResidual(cand, evalG(cand).g, scales).relativeResidual;
            return Number.isFinite(dRes) && dRes < relativeResidual;
          });
        xCandidate = improved || mixVec(x, g, alpha);
      }
    }

    xPrev = x; gPrev = g;
    x = clampTearVector(xCandidate, tearEdges, components);
  }
  return { converged: false, reason: 'max_iterations', history, lastPass, finalResidual };
}

// Solve a mixed-domain sequential-modular flowsheet with per-SCC hierarchical tear decomposition and global balances.
function solveFlowsheet(flowsheet, options = {}) {
  const requestedMethod = options.method ?? 'auto';
  const tearInfo = selectTearStreams(flowsheet.nodes, flowsheet.edges);
  const { tearEdges, tearEdgeIds, evaluationOrder, sccResult } = tearInfo;

  if (options.hierarchical !== false) {
    const nodeMap = new Map(flowsheet.nodes.map((n) => [n.id, n]));
    const outgoingEdges = new Map(flowsheet.nodes.map((n) => [n.id, []]));
    const incomingEdges = new Map(flowsheet.nodes.map((n) => [n.id, []]));
    const globalNodeResults = new Map();
    const globalEdgeStreams = new Map();
    for (const e of flowsheet.edges) {
      if (outgoingEdges.has(e.from)) outgoingEdges.get(e.from).push(e);
      if (incomingEdges.has(e.to)) incomingEdges.get(e.to).push(e);
      if (flowsheet.feeds && flowsheet.feeds[e.id]) globalEdgeStreams.set(e.id, normalizeStream(flowsheet.feeds[e.id]));
    }

    const feedEntries = flowsheet.feeds ? Object.entries(flowsheet.feeds) : [];
    const sccResults = [];
    const allHistory = [];
    const methodsTried = [];
    const seenMethods = new Set();

    for (let sccIndex = 0; sccIndex < sccResult.sccs.length; sccIndex++) {
      const scc = sccResult.sccs[sccIndex];
      const sccNodeSet = new Set(scc);
      const isCyclic = scc.length > 1 || sccResult.selfLoops.has(scc[0]);
      const sccNodes = scc.map((id) => nodeMap.get(id));
      const sccEdges = flowsheet.edges.filter((e) => sccNodeSet.has(e.from) && sccNodeSet.has(e.to));
      const sccEdgeIds = new Set(sccEdges.map((e) => e.id));

      const subgraphFeeds = {};
      for (const [k, s] of feedEntries) {
        const sep = k.indexOf(':') !== -1 ? k.indexOf(':') : k.indexOf('.');
        if (sep !== -1 && sccNodeSet.has(k.slice(0, sep))) subgraphFeeds[k] = s;
        else if (sccEdgeIds.has(k)) subgraphFeeds[k] = s;
      }
      for (const nid of scc) {
        for (const e of incomingEdges.get(nid) || []) {
          if (!sccNodeSet.has(e.from) && globalEdgeStreams.has(e.id)) {
            subgraphFeeds[`${e.to}:${e.toPort}`] = globalEdgeStreams.get(e.id);
          }
        }
      }

      const subgraph = { nodes: sccNodes, edges: sccEdges, feeds: subgraphFeeds };

      if (!isCyclic) {
        const pass = evaluateGraphPass(subgraph, scc, new Set(), new Map());
        for (const [nid, res] of pass.nodeResults.entries()) globalNodeResults.set(nid, res);
        for (const [eid, s] of pass.edgeStreams.entries()) globalEdgeStreams.set(eid, s);
        for (const nid of scc) {
          const nres = globalNodeResults.get(nid);
          for (const e of outgoingEdges.get(nid) || []) {
            const outStream = nres?.outlets?.[e.fromPort];
            if (outStream) globalEdgeStreams.set(e.id, outStream);
          }
        }
        continue;
      }

      const sccTearEdges = sccEdges.filter((e) => tearEdgeIds.has(e.id));
      const sccTearEdgeIds = new Set(sccTearEdges.map((e) => e.id));
      const sccEvalOrder = scc.length === 1 ? scc : (topologicalSortSubset(scc, sccEdges, sccTearEdgeIds) || scc);
      const sccComponents = collectComponents(subgraph, sccTearEdges);
      const sccInitialMap = new Map(sccTearEdges.map((e) => [e.id, normalizeStream(e.initialGuess || { T_K: T_REF_K, P_Pa: 101325, m_dot_kg_s: 0.1 })]));
      const x0 = packTearVector(sccInitialMap, sccTearEdges, sccComponents);
      const scales = computeVectorScales(sccTearEdges, sccComponents);
      const methodOrder = requestedMethod === 'auto'
        ? (x0.length > 60 ? ['anderson', 'broyden', 'wegstein', 'direct'] : ['broyden', 'anderson', 'wegstein', 'direct'])
        : [requestedMethod];

      const sccMethodsTried = [];
      let sccTotalIters = 0;
      let bestResult = null, sccActiveMethod = methodOrder[0];
      for (const m of methodOrder) {
        sccMethodsTried.push(m);
        if (!seenMethods.has(m)) { seenMethods.add(m); methodsTried.push(m); }
        const res = runTearMethod(m, subgraph, { tearEdges: sccTearEdges, tearEdgeIds: sccTearEdgeIds, evaluationOrder: sccEvalOrder }, sccComponents, x0, scales, options);
        sccTotalIters += res.history.length;
        for (const h of res.history) allHistory.push({ ...h, sccIndex });
        if (!bestResult || res.converged || (Number.isFinite(res.finalResidual) && (!Number.isFinite(bestResult.finalResidual) || res.finalResidual < bestResult.finalResidual))) {
          bestResult = res;
          sccActiveMethod = m;
        }
        if (res.converged) break;
      }

      sccResults.push({
        sccIndex,
        nodes: scc.slice(),
        tearEdges: sccTearEdges.map((e) => e.id),
        converged: bestResult.converged,
        activeMethod: sccActiveMethod,
        methodsTried: sccMethodsTried,
        iterations: bestResult.history.length,
        totalIterations: sccTotalIters,
        finalResidual: bestResult.finalResidual,
      });

      for (const [nid, res] of bestResult.lastPass.nodeResults.entries()) globalNodeResults.set(nid, res);
      for (const [eid, s] of bestResult.lastPass.edgeStreams.entries()) globalEdgeStreams.set(eid, s);
      for (const nid of scc) {
        const nres = globalNodeResults.get(nid);
        for (const e of outgoingEdges.get(nid) || []) {
          const outStream = nres?.outlets?.[e.fromPort];
          if (outStream) globalEdgeStreams.set(e.id, outStream);
        }
      }
    }

    if (sccResults.length === 0) {
      return {
        converged: true, activeMethod: 'acyclic', methodsTried: ['acyclic'], iterations: 1, totalIterations: 1, finalResidual: 0,
        tearEdges: [], evaluationOrder, sccs: sccResult.sccs, cyclicSccs: sccResult.cyclicSccs, sccResults: [],
        convergenceHistory: [{ iteration: 1, residualNorm: 0, relativeResidual: 0, method: 'acyclic' }],
        nodeResults: Object.fromEntries(globalNodeResults.entries()), edges: Object.fromEntries(globalEdgeStreams.entries()),
        ...verifyGlobalBalances(flowsheet, globalNodeResults),
      };
    }

    const uniformMethodSet = new Set(sccResults.map((r) => r.activeMethod));
    const activeMethod = uniformMethodSet.size === 1
      ? sccResults[0].activeMethod
      : (requestedMethod !== 'auto' ? requestedMethod : 'hierarchical');

    return {
      converged: sccResults.every((r) => r.converged),
      activeMethod,
      methodsTried,
      iterations: sccResults.reduce((acc, r) => acc + r.iterations, 0),
      totalIterations: sccResults.reduce((acc, r) => acc + r.totalIterations, 0),
      finalResidual: Math.max(0, ...sccResults.map((r) => r.finalResidual)),
      tearEdges: tearEdges.map((e) => e.id),
      evaluationOrder,
      sccs: sccResult.sccs,
      cyclicSccs: sccResult.cyclicSccs,
      sccResults,
      convergenceHistory: allHistory,
      nodeResults: Object.fromEntries(globalNodeResults.entries()),
      edges: Object.fromEntries(globalEdgeStreams.entries()),
      ...verifyGlobalBalances(flowsheet, globalNodeResults),
    };
  }

  if (tearEdges.length === 0) {
    const pass = evaluateGraphPass(flowsheet, evaluationOrder, tearEdgeIds, new Map());
    return {
      converged: true, activeMethod: 'acyclic', methodsTried: ['acyclic'], iterations: 1, totalIterations: 1, finalResidual: 0,
      tearEdges: [], evaluationOrder, sccs: sccResult.sccs, cyclicSccs: sccResult.cyclicSccs, sccResults: [],
      convergenceHistory: [{ iteration: 1, residualNorm: 0, relativeResidual: 0, method: 'acyclic' }],
      nodeResults: Object.fromEntries(pass.nodeResults.entries()), edges: Object.fromEntries(pass.edgeStreams.entries()),
      ...verifyGlobalBalances(flowsheet, pass.nodeResults),
    };
  }

  const components = collectComponents(flowsheet, tearEdges);
  const initialMap = new Map(tearEdges.map((e) => [e.id, normalizeStream(e.initialGuess || { T_K: T_REF_K, P_Pa: 101325, m_dot_kg_s: 0.1 })]));
  const x0 = packTearVector(initialMap, tearEdges, components);
  const scales = computeVectorScales(tearEdges, components);
  const methodOrder = requestedMethod === 'auto'
    ? (x0.length > 60 ? ['anderson', 'broyden', 'wegstein', 'direct'] : ['broyden', 'anderson', 'wegstein', 'direct'])
    : [requestedMethod];

  const methodsTried = [], allHistory = [];
  let bestResult = null, activeMethod = methodOrder[0];
  for (const m of methodOrder) {
    methodsTried.push(m);
    const res = runTearMethod(m, flowsheet, tearInfo, components, x0, scales, options);
    allHistory.push(...res.history);
    if (!bestResult || res.converged || (Number.isFinite(res.finalResidual) && (!Number.isFinite(bestResult.finalResidual) || res.finalResidual < bestResult.finalResidual))) {
      bestResult = res; activeMethod = m;
    }
    if (res.converged) break;
  }

  return {
    converged: bestResult.converged, activeMethod, methodsTried,
    iterations: bestResult.history.length, totalIterations: allHistory.length,
    finalResidual: bestResult.finalResidual, tearEdges: tearEdges.map((e) => e.id),
    evaluationOrder, sccs: sccResult.sccs, cyclicSccs: sccResult.cyclicSccs, sccResults: [], convergenceHistory: allHistory,
    nodeResults: Object.fromEntries(bestResult.lastPass.nodeResults.entries()),
    edges: Object.fromEntries(bestResult.lastPass.edgeStreams.entries()),
    ...verifyGlobalBalances(flowsheet, bestResult.lastPass.nodeResults),
  };
}

// Coupled 3-domain plant: M-101 (Mixer) -> FL-101 (Flash) -> WT-101 (Water Treatment) -> EL-101 (PEM) + recycle.
function buildMixedDomainPlant() {
  const nodes = [
    {
      id: 'M-101', type: 'mixer', domain: 'petroleum',
      solve(inputs) {
        const streams = Object.values(inputs).filter((s) => s && s.m_dot_kg_s > 0);
        if (streams.length === 0) return { outlets: { out: normalizeStream({}) }, duty_kW: 0, power_kW: 0 };
        let mTotal = 0, hTotal = 0, tdsMass = 0, pMin = Infinity;
        const compMass = {};
        for (const s of streams) {
          mTotal += s.m_dot_kg_s; hTotal += s.enthalpy_kW; tdsMass += s.m_dot_kg_s * (s.tds_mg_L || 0);
          if (s.P_Pa < pMin) pMin = s.P_Pa;
          for (const [c, f] of Object.entries(s.comp)) compMass[c] = (compMass[c] || 0) + s.m_dot_kg_s * f;
        }
        const comp = normComp(compMass, mTotal);
        const cpMix = Math.max(computeStreamEnthalpyKw({ T_K: T_REF_K + 1, m_dot_kg_s: mTotal, comp, phase: 'liquid' }) / mTotal, 1.5);
        return {
          outlets: { out: normalizeStream({ T_K: Math.max(250, T_REF_K + hTotal / (mTotal * cpMix)), P_Pa: pMin, m_dot_kg_s: mTotal, comp, phase: 'liquid', enthalpy_kW: hTotal, tds_mg_L: tdsMass / mTotal }) },
          duty_kW: 0, power_kW: 0, meta: { streamCount: streams.length },
        };
      },
    },
    {
      id: 'FL-101', type: 'flash_separator', domain: 'petroleum',
      solve(inputs) {
        const feed = normalizeStream(inputs.in), T_flash = 365.0, P_flash = 150000;
        if (feed.m_dot_kg_s <= 0) {
          const empty = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: 0 });
          return { outlets: { vapor: empty, liquid: empty }, duty_kW: 0, power_kW: 0 };
        }
        const zMol = {}, mwMap = {};
        let nTotal = 0;
        for (const [c, w] of Object.entries(feed.comp)) {
          mwMap[c] = componentData(c).mw;
          zMol[c] = (feed.m_dot_kg_s * w) / mwMap[c];
          nTotal += zMol[c];
        }
        for (const c of Object.keys(zMol)) zMol[c] /= nTotal;
        const rr = rachfordRice(zMol, T_flash, P_flash), vMass = {}, lMass = {};
        let mV = 0, mL = 0;
        for (const c of Object.keys(zMol)) {
          vMass[c] = rr.beta * nTotal * rr.y[c] * mwMap[c];
          lMass[c] = (1 - rr.beta) * nTotal * rr.x[c] * mwMap[c];
          mV += vMass[c]; mL += lMass[c];
        }
        const vapor = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: mV, comp: normComp(vMass, mV), phase: 'vapor', tds_mg_L: 0 });
        const liquid = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: mL, comp: normComp(lMass, mL), phase: 'liquid', tds_mg_L: mL > 0 ? (feed.tds_mg_L * feed.m_dot_kg_s) / mL : 0 });
        return { outlets: { vapor, liquid }, duty_kW: vapor.enthalpy_kW + liquid.enthalpy_kW - feed.enthalpy_kW, power_kW: 0, meta: { betaMolar: rr.beta, K: rr.K, psatWater_Pa: psatPa('water', T_flash) } };
      },
    },
    {
      id: 'WT-101', type: 'water_treatment', domain: 'environmental',
      solve(inputs) {
        const feed = normalizeStream(inputs.in);
        const blowdownFrac = 0.15, electrolyzerSplit = 0.40, tdsRejection = 0.98, hcRejection = 0.99, T_treat = 310.0;
        if (feed.m_dot_kg_s <= 0) {
          const empty = normalizeStream({ T_K: T_treat, P_Pa: feed.P_Pa, m_dot_kg_s: 0 });
          return { outlets: { blowdown: empty, to_electrolyzer: empty, recycle: empty }, duty_kW: 0, power_kW: 0 };
        }
        const permCompMass = {}, blowCompMass = {};
        let mPerm = 0, mBlow = 0;
        for (const [c, w] of Object.entries(feed.comp)) {
          const mInC = feed.m_dot_kg_s * w;
          const mcPerm = mInC * (c === 'water' ? 1 - blowdownFrac : (1 - blowdownFrac) * (1 - hcRejection));
          permCompMass[c] = mcPerm; blowCompMass[c] = mInC - mcPerm;
          mPerm += mcPerm; mBlow += mInC - mcPerm;
        }
        const permComp = normComp(permCompMass, mPerm), tdsPerm = mPerm > 0 ? feed.tds_mg_L * (1 - tdsRejection) : 0;
        const tdsBlow = mBlow > 0 ? Math.max(0, feed.m_dot_kg_s * feed.tds_mg_L - mPerm * tdsPerm) / mBlow : 0;
        const blowdown = normalizeStream({ T_K: T_treat, P_Pa: feed.P_Pa, m_dot_kg_s: mBlow, comp: normComp(blowCompMass, mBlow), phase: 'liquid', tds_mg_L: tdsBlow });
        const to_electrolyzer = normalizeStream({ T_K: T_treat, P_Pa: feed.P_Pa, m_dot_kg_s: mPerm * electrolyzerSplit, comp: { ...permComp }, phase: 'liquid', tds_mg_L: tdsPerm });
        const recycle = normalizeStream({ T_K: T_treat, P_Pa: feed.P_Pa, m_dot_kg_s: mPerm * (1 - electrolyzerSplit), comp: { ...permComp }, phase: 'liquid', tds_mg_L: tdsPerm });
        const power_kW = 2.5 * feed.m_dot_kg_s;
        return {
          outlets: { blowdown, to_electrolyzer, recycle }, power_kW,
          duty_kW: blowdown.enthalpy_kW + to_electrolyzer.enthalpy_kW + recycle.enthalpy_kW - feed.enthalpy_kW - power_kW,
          meta: { mPermTarget: feed.m_dot_kg_s * (1 - blowdownFrac), tdsPerm_mg_L: tdsPerm, tdsBlow_mg_L: tdsBlow },
        };
      },
    },
    {
      id: 'EL-101', type: 'pem_electrolyzer', domain: 'renewable',
      solve(inputs) {
        const feed = normalizeStream(inputs.in), mWater = feed.m_dot_kg_s * (feed.comp.water || 0), mOther = Math.max(0, feed.m_dot_kg_s - mWater);
        if (mWater <= 1e-12) {
          const empty = normalizeStream({ T_K: feed.T_K, P_Pa: feed.P_Pa, m_dot_kg_s: 0 });
          return { outlets: { h2_product: empty, o2_product: empty, purge: feed }, duty_kW: 0, power_kW: 0 };
        }
        const nWaterMolPerS = (mWater * 1000) / 18.016;
        const elecRes = simulateElectrolyzer({
          current: 2 * FARADAY_C_PER_MOL * nWaterMolPerS, area: 1000, pressure: feed.P_Pa,
          temperature: Math.max(300, feed.T_K), humidified: true, h2TargetMoles: nWaterMolPerS, o2TargetMoles: 0.5 * nWaterMolPerS,
        });
        const h2_product = normalizeStream({ T_K: feed.T_K, P_Pa: feed.P_Pa, m_dot_kg_s: (elecRes.outputs.h2ProducedMoles * 2.016) / 1000, comp: { hydrogen: 1 }, phase: 'vapor', tds_mg_L: 0 });
        const o2_product = normalizeStream({ T_K: feed.T_K, P_Pa: feed.P_Pa, m_dot_kg_s: (elecRes.outputs.o2ProducedMoles * 32.0) / 1000, comp: { oxygen: 1 }, phase: 'vapor', tds_mg_L: 0 });
        const purgeMass = {};
        if (mOther > 0) for (const [c, w] of Object.entries(feed.comp)) if (c !== 'water') purgeMass[c] = feed.m_dot_kg_s * w;
        const purge = normalizeStream({ T_K: feed.T_K, P_Pa: feed.P_Pa, m_dot_kg_s: mOther, comp: normComp(purgeMass, mOther), phase: 'liquid', tds_mg_L: mOther > 0 ? (feed.tds_mg_L * feed.m_dot_kg_s) / mOther : 0 });
        const power_kW = elecRes.outputs.powerInput / 1000;
        return {
          outlets: { h2_product, o2_product, purge }, power_kW,
          duty_kW: h2_product.enthalpy_kW + o2_product.enthalpy_kW + purge.enthalpy_kW - feed.enthalpy_kW - power_kW,
          meta: { cellVoltage_V: elecRes.outputs.cellVoltage, hhVEfficiency: elecRes.outputs.hhVEfficiency, coolingDuty_kW: elecRes.outputs.coolingDuty / 1000 },
        };
      },
    },
  ];

  const edges = [
    { id: 'E1_mix_to_flash', from: 'M-101', fromPort: 'out', to: 'FL-101', toPort: 'in' },
    { id: 'E2_flash_to_wt', from: 'FL-101', fromPort: 'liquid', to: 'WT-101', toPort: 'in' },
    { id: 'E3_wt_to_elec', from: 'WT-101', fromPort: 'to_electrolyzer', to: 'EL-101', toPort: 'in' },
    {
      id: 'E4_wt_recycle', from: 'WT-101', fromPort: 'recycle', to: 'M-101', toPort: 'recycle_water',
      initialGuess: { T_K: 310.0, P_Pa: 150000, m_dot_kg_s: 3.0, comp: { water: 0.999, toluene: 0.001 }, phase: 'liquid', tds_mg_L: 30 },
    },
  ];
  const feeds = {
    'M-101:feed_fresh': { T_K: 310.0, P_Pa: 200000, m_dot_kg_s: 10.0, comp: { water: 0.70, n_hexane: 0.20, toluene: 0.10 }, phase: 'liquid', tds_mg_L: 1500 },
  };
  return { nodes, edges, feeds };
}

// 18-unit, 12-component, 3-SCC, 6-tear industrial hydrocarbon VLE-flash / Arrhenius reactor / pump / heat-recovery plant.
function buildHeavyRecyclePlant() {
  const R_J = 8.314462618;

  const mixInputs = (inputs, phaseHint = 'liquid') => {
    const streams = Object.values(inputs).filter((s) => s && s.m_dot_kg_s > 0);
    if (streams.length === 0) return normalizeStream({ phase: phaseHint });
    let mTotal = 0, hTotal = 0, tdsMass = 0, pMin = Infinity;
    const compMass = {};
    for (const s of streams) {
      mTotal += s.m_dot_kg_s;
      hTotal += s.enthalpy_kW;
      tdsMass += s.m_dot_kg_s * (s.tds_mg_L || 0);
      if (s.P_Pa < pMin) pMin = s.P_Pa;
      for (const [c, f] of Object.entries(s.comp)) compMass[c] = (compMass[c] || 0) + s.m_dot_kg_s * f;
    }
    const comp = normComp(compMass, mTotal);
    const cpMix = Math.max(computeStreamEnthalpyKw({ T_K: T_REF_K + 1, m_dot_kg_s: mTotal, comp, phase: phaseHint }) / mTotal, 1.5);
    return normalizeStream({
      T_K: clamp(T_REF_K + hTotal / (mTotal * cpMix), 220, 1200),
      P_Pa: pMin,
      m_dot_kg_s: mTotal,
      comp,
      phase: phaseHint,
      enthalpy_kW: hTotal,
      tds_mg_L: tdsMass / mTotal,
    });
  };

  const makeMixerNode = (id, domain = 'petroleum', phaseHint = 'liquid') => ({
    id, type: 'mixer', domain,
    solve(inputs) {
      return { outlets: { out: mixInputs(inputs, phaseHint) }, duty_kW: 0, power_kW: 0 };
    },
  });

  const makePumpSplitNode = (id, domain, P_out_Pa, eta, splits, isGas = false) => ({
    id, type: isGas ? 'compressor' : 'pump', domain,
    solve(inputs) {
      const feed = normalizeStream(inputs.in);
      const P_out = Math.max(feed.P_Pa, P_out_Pa);
      if (feed.m_dot_kg_s <= 0) {
        const outlets = {};
        for (const [port] of splits) outlets[port] = normalizeStream({ T_K: feed.T_K, P_Pa: P_out, m_dot_kg_s: 0 });
        return { outlets, duty_kW: 0, power_kW: 0 };
      }
      const rho = isGas ? Math.max(1.0, (feed.P_Pa * 0.030) / (R_J * feed.T_K)) : 750.0;
      const dP = Math.max(0, P_out - feed.P_Pa);
      const power_kW = (feed.m_dot_kg_s / rho) * dP / (1000 * eta);
      const dT = Math.min(80, power_kW / Math.max(feed.m_dot_kg_s * 2.2, 1e-3));
      const T_out = feed.T_K + (isGas ? 0.8 * dT : 0.3 * dT);
      const outlets = {};
      let hOutTotal = 0;
      for (const [port, frac, pOverride] of splits) {
        const s = normalizeStream({
          T_K: T_out, P_Pa: pOverride ?? P_out, m_dot_kg_s: feed.m_dot_kg_s * frac,
          comp: { ...feed.comp }, phase: isGas ? 'vapor' : feed.phase, tds_mg_L: feed.tds_mg_L,
        });
        outlets[port] = s;
        hOutTotal += s.enthalpy_kW;
      }
      return { outlets, power_kW, duty_kW: hOutTotal - feed.enthalpy_kW - power_kW };
    },
  });

  const makeFlashNode = (id, domain, T_flash, P_flash) => ({
    id, type: 'flash_separator', domain,
    solve(inputs) {
      const feed = normalizeStream(inputs.in);
      if (feed.m_dot_kg_s <= 0) {
        const empty = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: 0 });
        return { outlets: { vapor: empty, liquid: empty }, duty_kW: 0, power_kW: 0 };
      }
      const zMol = {}, mwMap = {};
      let nTotal = 0;
      for (const [c, w] of Object.entries(feed.comp)) {
        mwMap[c] = componentData(c).mw;
        zMol[c] = (feed.m_dot_kg_s * w) / mwMap[c];
        nTotal += zMol[c];
      }
      for (const c of Object.keys(zMol)) zMol[c] /= nTotal;
      const rr = rachfordRice(zMol, T_flash, P_flash);
      const vMass = {}, lMass = {};
      let mV = 0, mL = 0;
      for (const c of Object.keys(zMol)) {
        vMass[c] = rr.beta * nTotal * rr.y[c] * mwMap[c];
        lMass[c] = (1 - rr.beta) * nTotal * rr.x[c] * mwMap[c];
        mV += vMass[c]; mL += lMass[c];
      }
      const vapor = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: mV, comp: normComp(vMass, mV), phase: 'vapor', tds_mg_L: 0 });
      const liquid = normalizeStream({ T_K: T_flash, P_Pa: P_flash, m_dot_kg_s: mL, comp: normComp(lMass, mL), phase: 'liquid', tds_mg_L: mL > 0 ? (feed.tds_mg_L * feed.m_dot_kg_s) / mL : 0 });
      return {
        outlets: { vapor, liquid },
        duty_kW: vapor.enthalpy_kW + liquid.enthalpy_kW - feed.enthalpy_kW,
        power_kW: 0,
        meta: { betaMolar: rr.beta },
      };
    },
  });

  const makeHeaterNode = (id, domain, T_target, blend, dP_Pa, phaseOut = 'liquid') => ({
    id, type: 'heat_exchanger', domain,
    solve(inputs) {
      const mixed = mixInputs(inputs, phaseOut);
      if (mixed.m_dot_kg_s <= 0) return { outlets: { out: mixed }, duty_kW: 0, power_kW: 0 };
      const T_out = blend * T_target + (1 - blend) * mixed.T_K;
      const P_out = Math.max(50000, mixed.P_Pa - dP_Pa);
      const out = normalizeStream({ T_K: T_out, P_Pa: P_out, m_dot_kg_s: mixed.m_dot_kg_s, comp: { ...mixed.comp }, phase: phaseOut, tds_mg_L: mixed.tds_mg_L });
      return { outlets: { out }, duty_kW: out.enthalpy_kW - mixed.enthalpy_kW, power_kW: 0 };
    },
  });

  const nodes = [
    // Acyclic Upstream (2 units)
    makeMixerNode('U01_FEED_MIX', 'petroleum', 'liquid'),
    makePumpSplitNode('U02_FEED_PUMP', 'petroleum', 2.5e6, 0.78, [['out', 1.0]]),

    // SCC 1: Hydrodealkylation & Hydrocracking Loop (6 units, 2 tears)
    makeMixerNode('U03_RX1_MIX', 'petroleum', 'liquid'),
    makeHeaterNode('U04_RX1_PREHEAT', 'petroleum', 620.0, 0.85, 5e4, 'vapor'),
    {
      id: 'U05_REACTOR_1', type: 'cstr', domain: 'petroleum',
      solve(inputs) {
        const feed = normalizeStream(inputs.in);
        if (feed.m_dot_kg_s <= 0) return { outlets: { out: feed }, duty_kW: 0, power_kW: 0 };
        const T_rx = clamp(feed.T_K + 20, 350, 760);
        const P_out = Math.max(1e5, feed.P_Pa - 5e4);
        const mass = {};
        for (const [c, w] of Object.entries(feed.comp)) mass[c] = feed.m_dot_kg_s * w;
        const mw = (c) => componentData(c).mw;

        // Rxn 1a: toluene + hydrogen -> benzene + methane (Arrhenius)
        const k1 = 2.5e4 * Math.exp(-58000 / (R_J * T_rx));
        const x1 = Math.min(0.85, (k1 * 4.0) / (1 + k1 * 4.0));
        const nTol = (mass.toluene || 0) / mw('toluene');
        const nH2 = (mass.hydrogen || 0) / mw('hydrogen');
        const nReact1 = Math.min(nTol, nH2 * 0.5) * x1;
        if (nReact1 > 0) {
          const mTolC = nReact1 * mw('toluene'), mH2C = nReact1 * mw('hydrogen');
          const mReactTotal = mTolC + mH2C;
          const benzFrac = mw('benzene') / (mw('benzene') + mw('methane'));
          mass.toluene = Math.max(0, (mass.toluene || 0) - mTolC);
          mass.hydrogen = Math.max(0, (mass.hydrogen || 0) - mH2C);
          mass.benzene = (mass.benzene || 0) + mReactTotal * benzFrac;
          mass.methane = (mass.methane || 0) + mReactTotal * (1 - benzFrac);
        }

        // Rxn 1b: n_heptane + hydrogen -> propane + n_butane (Arrhenius)
        const k2 = 1.2e4 * Math.exp(-62000 / (R_J * T_rx));
        const x2 = Math.min(0.80, (k2 * 4.0) / (1 + k2 * 4.0));
        const nHep = (mass.n_heptane || 0) / mw('n_heptane');
        const nH2Rem = (mass.hydrogen || 0) / mw('hydrogen');
        const nReact2 = Math.min(nHep, nH2Rem * 0.5) * x2;
        if (nReact2 > 0) {
          const mHepC = nReact2 * mw('n_heptane'), mH2C = nReact2 * mw('hydrogen');
          const mReactTotal = mHepC + mH2C;
          const propFrac = mw('propane') / (mw('propane') + mw('n_butane'));
          mass.n_heptane = Math.max(0, (mass.n_heptane || 0) - mHepC);
          mass.hydrogen = Math.max(0, (mass.hydrogen || 0) - mH2C);
          mass.propane = (mass.propane || 0) + mReactTotal * propFrac;
          mass.n_butane = (mass.n_butane || 0) + mReactTotal * (1 - propFrac);
        }

        const out = normalizeStream({ T_K: T_rx, P_Pa: P_out, m_dot_kg_s: feed.m_dot_kg_s, comp: normComp(mass, feed.m_dot_kg_s), phase: 'vapor', tds_mg_L: feed.tds_mg_L });
        return { outlets: { out }, duty_kW: out.enthalpy_kW - feed.enthalpy_kW, power_kW: 0, meta: { x1, x2 } };
      },
    },
    makeFlashNode('U06_HP_FLASH', 'petroleum', 405.0, 1.2e6),
    makePumpSplitNode('U07_LIQ_SPLIT', 'petroleum', 2.55e6, 0.78, [['out_fwd', 0.82, 2.2e6], ['recycle_liq', 0.18, 2.55e6]], false),
    makePumpSplitNode('U08_GAS_COMP', 'petroleum', 2.55e6, 0.76, [['purge_gas', 0.25, 2.2e6], ['recycle_gas', 0.75, 2.55e6]], true),

    // SCC 2: Aromatics Disproportionation & Dehydrocyclization Loop (5 units, 2 tears)
    makeMixerNode('U09_AROM_MIX', 'petroleum', 'liquid'),
    makeHeaterNode('U10_REHEAT', 'petroleum', 590.0, 0.85, 3e4, 'liquid'),
    {
      id: 'U11_REACTOR_2', type: 'cstr', domain: 'petroleum',
      solve(inputs) {
        const feed = normalizeStream(inputs.in);
        if (feed.m_dot_kg_s <= 0) return { outlets: { out: feed }, duty_kW: 0, power_kW: 0 };
        const T_rx = clamp(feed.T_K + 15, 350, 720);
        const P_out = Math.max(1e5, feed.P_Pa - 4e4);
        const mass = {};
        for (const [c, w] of Object.entries(feed.comp)) mass[c] = feed.m_dot_kg_s * w;
        const mw = (c) => componentData(c).mw;

        // Rxn 2a: 2 toluene -> benzene + o_xylene (Arrhenius)
        const k3 = 8.0e3 * Math.exp(-55000 / (R_J * T_rx));
        const x3 = Math.min(0.70, (k3 * 5.0) / (1 + k3 * 5.0));
        const nTol = (mass.toluene || 0) / mw('toluene');
        const nReact3 = (nTol / 2) * x3;
        if (nReact3 > 0) {
          const mTolC = 2 * nReact3 * mw('toluene');
          const benzFrac = mw('benzene') / (mw('benzene') + mw('o_xylene'));
          mass.toluene = Math.max(0, (mass.toluene || 0) - mTolC);
          mass.benzene = (mass.benzene || 0) + mTolC * benzFrac;
          mass.o_xylene = (mass.o_xylene || 0) + mTolC * (1 - benzFrac);
        }

        // Rxn 2b: n_hexane -> benzene + 4 hydrogen (Arrhenius)
        const k4 = 4.0e3 * Math.exp(-60000 / (R_J * T_rx));
        const x4 = Math.min(0.65, (k4 * 5.0) / (1 + k4 * 5.0));
        const nHex = (mass.n_hexane || 0) / mw('n_hexane');
        const nReact4 = nHex * x4;
        if (nReact4 > 0) {
          const mHexC = nReact4 * mw('n_hexane');
          const benzFrac = mw('benzene') / (mw('benzene') + 4 * mw('hydrogen'));
          mass.n_hexane = Math.max(0, (mass.n_hexane || 0) - mHexC);
          mass.benzene = (mass.benzene || 0) + mHexC * benzFrac;
          mass.hydrogen = (mass.hydrogen || 0) + mHexC * (1 - benzFrac);
        }

        const out = normalizeStream({ T_K: T_rx, P_Pa: P_out, m_dot_kg_s: feed.m_dot_kg_s, comp: normComp(mass, feed.m_dot_kg_s), phase: 'liquid', tds_mg_L: feed.tds_mg_L });
        return { outlets: { out }, duty_kW: out.enthalpy_kW - feed.enthalpy_kW, power_kW: 0, meta: { x3, x4 } };
      },
    },
    makeFlashNode('U12_MP_FLASH', 'petroleum', 345.0, 5.0e5),
    makePumpSplitNode('U13_HEAVY_PUMP', 'petroleum', 2.3e6, 0.78, [['out_fwd', 0.70, 3.5e5], ['recycle_arom', 0.20, 2.3e6], ['recycle_mid', 0.10, 2.3e6]], false),

    // SCC 3: Quench & Product Recovery Loop (4 units, 2 tears)
    makeMixerNode('U14_COOL_MIX', 'environmental', 'liquid'),
    makeHeaterNode('U15_QUENCH_COOLER', 'environmental', 335.0, 0.85, 2e4, 'liquid'),
    makeFlashNode('U16_LP_FLASH', 'petroleum', 335.0, 1.4e5),
    makePumpSplitNode('U17_QUENCH_PUMP', 'environmental', 4.0e5, 0.76, [['out_fwd', 0.75, 1.4e5], ['recycle_a', 0.15, 4.0e5], ['recycle_b', 0.10, 4.0e5]], false),

    // Acyclic Downstream (1 unit)
    {
      id: 'U18_PRODUCT_SEP', type: 'flash_separator', domain: 'petroleum',
      solve(inputs) {
        const mixed = mixInputs(inputs, 'liquid');
        if (mixed.m_dot_kg_s <= 0) {
          const empty = normalizeStream({ T_K: 320.0, P_Pa: 1.2e5, m_dot_kg_s: 0 });
          return { outlets: { light_product: empty, heavy_product: empty }, duty_kW: 0, power_kW: 0 };
        }
        const zMol = {}, mwMap = {};
        let nTotal = 0;
        for (const [c, w] of Object.entries(mixed.comp)) {
          mwMap[c] = componentData(c).mw;
          zMol[c] = (mixed.m_dot_kg_s * w) / mwMap[c];
          nTotal += zMol[c];
        }
        for (const c of Object.keys(zMol)) zMol[c] /= nTotal;
        const rr = rachfordRice(zMol, 320.0, 1.2e5);
        const vMass = {}, lMass = {};
        let mV = 0, mL = 0;
        for (const c of Object.keys(zMol)) {
          vMass[c] = rr.beta * nTotal * rr.y[c] * mwMap[c];
          lMass[c] = (1 - rr.beta) * nTotal * rr.x[c] * mwMap[c];
          mV += vMass[c]; mL += lMass[c];
        }
        const light_product = normalizeStream({ T_K: 320.0, P_Pa: 1.2e5, m_dot_kg_s: mV, comp: normComp(vMass, mV), phase: 'vapor', tds_mg_L: 0 });
        const heavy_product = normalizeStream({ T_K: 320.0, P_Pa: 1.2e5, m_dot_kg_s: mL, comp: normComp(lMass, mL), phase: 'liquid', tds_mg_L: mL > 0 ? (mixed.tds_mg_L * mixed.m_dot_kg_s) / mL : 0 });
        return { outlets: { light_product, heavy_product }, duty_kW: light_product.enthalpy_kW + heavy_product.enthalpy_kW - mixed.enthalpy_kW, power_kW: 0 };
      },
    },
  ];

  const edges = [
    { id: 'E01_u1_u2', from: 'U01_FEED_MIX', fromPort: 'out', to: 'U02_FEED_PUMP', toPort: 'in' },
    { id: 'E02_u2_u3', from: 'U02_FEED_PUMP', fromPort: 'out', to: 'U03_RX1_MIX', toPort: 'in_fresh' },
    { id: 'E03_u3_u4', from: 'U03_RX1_MIX', fromPort: 'out', to: 'U04_RX1_PREHEAT', toPort: 'in' },
    { id: 'E04_u4_u5', from: 'U04_RX1_PREHEAT', fromPort: 'out', to: 'U05_REACTOR_1', toPort: 'in' },
    { id: 'E05_u5_u6', from: 'U05_REACTOR_1', fromPort: 'out', to: 'U06_HP_FLASH', toPort: 'in' },
    { id: 'E06_u6_u7', from: 'U06_HP_FLASH', fromPort: 'liquid', to: 'U07_LIQ_SPLIT', toPort: 'in' },
    { id: 'E07_u6_u8', from: 'U06_HP_FLASH', fromPort: 'vapor', to: 'U08_GAS_COMP', toPort: 'in' },
    {
      id: 'E08_tear_liq1', from: 'U07_LIQ_SPLIT', fromPort: 'recycle_liq', to: 'U03_RX1_MIX', toPort: 'in_liq_rec',
      initialGuess: { T_K: 356.0, P_Pa: 2.55e6, m_dot_kg_s: 1.5, comp: { toluene: 0.35, benzene: 0.35, n_hexane: 0.15, o_xylene: 0.10, water: 0.05 }, phase: 'liquid', tds_mg_L: 200 },
    },
    {
      id: 'E09_tear_gas1', from: 'U08_GAS_COMP', fromPort: 'recycle_gas', to: 'U03_RX1_MIX', toPort: 'in_gas_rec',
      initialGuess: { T_K: 360.0, P_Pa: 2.55e6, m_dot_kg_s: 1.2, comp: { hydrogen: 0.35, methane: 0.35, ethane: 0.15, propane: 0.10, n_butane: 0.05 }, phase: 'vapor', tds_mg_L: 0 },
    },

    { id: 'E10_u7_u9', from: 'U07_LIQ_SPLIT', fromPort: 'out_fwd', to: 'U09_AROM_MIX', toPort: 'in_feed' },
    { id: 'E11_u9_u10', from: 'U09_AROM_MIX', fromPort: 'out', to: 'U10_REHEAT', toPort: 'in' },
    { id: 'E12_u10_u11', from: 'U10_REHEAT', fromPort: 'out', to: 'U11_REACTOR_2', toPort: 'in' },
    { id: 'E13_u11_u12', from: 'U11_REACTOR_2', fromPort: 'out', to: 'U12_MP_FLASH', toPort: 'in' },
    { id: 'E14_u12_u13', from: 'U12_MP_FLASH', fromPort: 'liquid', to: 'U13_HEAVY_PUMP', toPort: 'in' },
    {
      id: 'E15_tear_arom2', from: 'U13_HEAVY_PUMP', fromPort: 'recycle_arom', to: 'U09_AROM_MIX', toPort: 'in_rec_arom',
      initialGuess: { T_K: 377.0, P_Pa: 2.3e6, m_dot_kg_s: 1.2, comp: { benzene: 0.35, toluene: 0.30, o_xylene: 0.25, n_heptane: 0.10 }, phase: 'liquid', tds_mg_L: 150 },
    },
    {
      id: 'E16_tear_mid2', from: 'U13_HEAVY_PUMP', fromPort: 'recycle_mid', to: 'U10_REHEAT', toPort: 'in_rec',
      initialGuess: { T_K: 377.0, P_Pa: 2.3e6, m_dot_kg_s: 0.6, comp: { benzene: 0.35, toluene: 0.30, o_xylene: 0.25, n_heptane: 0.10 }, phase: 'liquid', tds_mg_L: 150 },
    },

    { id: 'E17_u12_u14', from: 'U12_MP_FLASH', fromPort: 'vapor', to: 'U14_COOL_MIX', toPort: 'in_vap' },
    { id: 'E18_u13_u14', from: 'U13_HEAVY_PUMP', fromPort: 'out_fwd', to: 'U14_COOL_MIX', toPort: 'in_liq' },
    { id: 'E19_u14_u15', from: 'U14_COOL_MIX', fromPort: 'out', to: 'U15_QUENCH_COOLER', toPort: 'in' },
    { id: 'E20_u15_u16', from: 'U15_QUENCH_COOLER', fromPort: 'out', to: 'U16_LP_FLASH', toPort: 'in' },
    { id: 'E21_u16_u17', from: 'U16_LP_FLASH', fromPort: 'liquid', to: 'U17_QUENCH_PUMP', toPort: 'in' },
    {
      id: 'E22_tear_qa3', from: 'U17_QUENCH_PUMP', fromPort: 'recycle_a', to: 'U14_COOL_MIX', toPort: 'in_rec_a',
      initialGuess: { T_K: 336.0, P_Pa: 4.0e5, m_dot_kg_s: 0.8, comp: { water: 0.30, benzene: 0.30, toluene: 0.20, o_xylene: 0.20 }, phase: 'liquid', tds_mg_L: 100 },
    },
    {
      id: 'E23_tear_qb3', from: 'U17_QUENCH_PUMP', fromPort: 'recycle_b', to: 'U15_QUENCH_COOLER', toPort: 'in_rec_b',
      initialGuess: { T_K: 336.0, P_Pa: 4.0e5, m_dot_kg_s: 0.5, comp: { water: 0.30, benzene: 0.30, toluene: 0.20, o_xylene: 0.20 }, phase: 'liquid', tds_mg_L: 100 },
    },

    { id: 'E24_u16_u18', from: 'U16_LP_FLASH', fromPort: 'vapor', to: 'U18_PRODUCT_SEP', toPort: 'in_vap' },
    { id: 'E25_u17_u18', from: 'U17_QUENCH_PUMP', fromPort: 'out_fwd', to: 'U18_PRODUCT_SEP', toPort: 'in_liq' },
  ];

  const feeds = {
    'U01_FEED_MIX:hc_feed': {
      T_K: 330.0, P_Pa: 5.0e5, m_dot_kg_s: 8.0, phase: 'liquid', tds_mg_L: 250,
      comp: {
        methane: 0.02, ethane: 0.03, propane: 0.05, n_butane: 0.07,
        n_hexane: 0.14, n_heptane: 0.16, n_octane: 0.08,
        benzene: 0.10, toluene: 0.22, o_xylene: 0.08, water: 0.05,
      },
    },
    'U01_FEED_MIX:h2_makeup': {
      T_K: 310.0, P_Pa: 2.5e6, m_dot_kg_s: 0.6, phase: 'vapor', tds_mg_L: 0,
      comp: { hydrogen: 0.95, methane: 0.05 },
    },
    'U14_COOL_MIX:quench_water': {
      T_K: 305.0, P_Pa: 3.5e5, m_dot_kg_s: 1.4, phase: 'liquid', tds_mg_L: 50,
      comp: { water: 1.0 },
    },
  };

  return { nodes, edges, feeds };
}

export { findSCCs, selectTearStreams, wegsteinStep, broydenStep, andersonStep, solveFlowsheet, buildMixedDomainPlant, buildHeavyRecyclePlant };
export default { findSCCs, selectTearStreams, wegsteinStep, broydenStep, andersonStep, solveFlowsheet, buildMixedDomainPlant, buildHeavyRecyclePlant };
