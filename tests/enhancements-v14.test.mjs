// ChemFlow Studio - v14 enhancement tests
// Equipment cost estimation, ODE solvers, McCabe-Thiele

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- Equipment cost (Turton CAPCOST) ----------

test('cost: vertical vessel 10 m³ purchased cost from published constants', async () => {
  const { purchasedCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  // log10(Cp) = 3.4974 + 0.4485*1 + 0.1074*1 = 4.0533 → Cp = 11305
  const Cp = purchasedCost('vertical_vessel', 10);
  assert.ok(Math.abs(Cp - 11305) / 11305 < 0.01, `Cp=${Cp} expected ≈11305`);
});

test('cost: floating-head HX 100 m² purchased cost', async () => {
  const { purchasedCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  // log10(Cp) = 4.8306 - 0.8509*2 + 0.3187*4 = 4.4036 → Cp ≈ 25327
  const Cp = purchasedCost('heat_exchanger_float_head', 100);
  assert.ok(Math.abs(Cp - 25327) / 25327 < 0.01, `Cp=${Cp} expected ≈25327`);
});

test('cost: bare module factor for carbon steel ambient vessel = 4.07', async () => {
  const { bareModuleCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  const r = bareModuleCost(10000, 'vertical_vessel', { F_M: 1, F_P: 1 });
  // F_BM = 2.25 + 1.82*1*1 = 4.07
  assert.ok(Math.abs(r.F_BM - 4.07) < 1e-9, `F_BM=${r.F_BM}`);
  assert.equal(r.C_BM, 40700);
});

test('cost: material and pressure factors increase installed cost', async () => {
  const { bareModuleCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  const base = bareModuleCost(10000, 'vertical_vessel');
  const ss = bareModuleCost(10000, 'vertical_vessel', { F_M: 2.5 });
  const hp = bareModuleCost(10000, 'vertical_vessel', { F_M: 1, F_P: 2 });
  assert.ok(ss.C_BM > base.C_BM, 'stainless must cost more than CS');
  assert.ok(hp.C_BM > base.C_BM, 'higher pressure must cost more');
});

test('cost: CEPCI escalation doubles when index doubles', async () => {
  const { estimateEquipmentCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  const a = estimateEquipmentCost({ type: 'vertical_vessel', capacity: 50, CEPCI_now: 397 });
  const b = estimateEquipmentCost({ type: 'vertical_vessel', capacity: 50, CEPCI_now: 794 });
  assert.equal(a.escalation_factor, 1);
  assert.ok(Math.abs(b.escalation_factor - 2) < 1e-9);
  assert.ok(Math.abs(b.C_BM_now - 2 * a.C_BM_now) <= 1, 'doubling index doubles cost');
});

test('cost: bigger equipment costs more (economies of scale: sublinear)', async () => {
  const { purchasedCost } = await import('../src/plugins/economics/equipment_cost.mjs');
  const small = purchasedCost('vertical_vessel', 5);
  const large = purchasedCost('vertical_vessel', 100);
  assert.ok(large > small, 'monotonic in capacity');
  // economies of scale: 20× volume → < 20× cost
  assert.ok(large / small < 20, 'exponent b < 1 (sublinear scaling)');
});

test('cost: Lang factor totals a fluid plant', async () => {
  const { langFactorTotal } = await import('../src/plugins/economics/equipment_cost.mjs');
  const r = langFactorTotal([100000, 50000, 50000], 4.0);
  assert.equal(r.sum_purchased, 200000);
  assert.equal(r.total_plant_cost, 800000);
  assert.throws(() => langFactorTotal([100000], 10), /3-6/);
});

// ---------- ODE solvers ----------

test('ode: RK4 solves dy/dt=-y accurately (vs exp)', async () => {
  const { rk4 } = await import('../src/plugins/optimize/ode_solver.mjs');
  const traj = rk4((t, y) => -y, 1, 0, 2, 100);
  const yEnd = traj[traj.length - 1].y;
  assert.ok(Math.abs(yEnd - Math.exp(-2)) < 1e-6, `y(2)=${yEnd} vs ${Math.exp(-2)}`);
});

test('ode: RK4 beats Euler at same step count', async () => {
  const { rk4, euler } = await import('../src/plugins/optimize/ode_solver.mjs');
  const f = (t, y) => -y;
  const exact = Math.exp(-1);
  const errRK = Math.abs(rk4(f, 1, 0, 1, 20)[20].y - exact);
  const errEu = Math.abs(euler(f, 1, 0, 1, 20)[20].y - exact);
  assert.ok(errRK < errEu, `RK4 err ${errRK} should be < Euler err ${errEu}`);
  assert.ok(errRK < 1e-5, `RK4 err ${errRK} too large`);
});

test('ode: harmonic oscillator conserves energy', async () => {
  const { rk4 } = await import('../src/plugins/optimize/ode_solver.mjs');
  // y'' = -y → state [y, v], E = y² + v²
  const traj = rk4((t, s) => [s[1], -s[0]], [1, 0], 0, 10 * Math.PI, 4000);
  const [y, v] = traj[traj.length - 1].y;
  const E = y * y + v * v;
  assert.ok(Math.abs(E - 1) < 1e-3, `energy drifted to ${E}`);
});

test('ode: adaptive solver meets tolerance with fewer/equal steps', async () => {
  const { rk4Adaptive } = await import('../src/plugins/optimize/ode_solver.mjs');
  const r = rk4Adaptive((t, y) => -y, 1, 0, 2, { tol: 1e-9 });
  const yEnd = r.y[r.y.length - 1];
  assert.ok(Math.abs(yEnd - Math.exp(-2)) < 1e-7, `y=${yEnd}`);
  assert.ok(r.accepted > 0 && r.rejected >= 0);
  assert.ok(r.accepted + r.rejected <= 100000);
  // should take far fewer than 100000 steps
  assert.ok(r.steps < 5000, `steps=${r.steps} — adaptive should be efficient`);
});

test('ode: dynamic CSTR stays physical (positive concentrations)', async () => {
  const { rk4, dynamicCSTR } = await import('../src/plugins/optimize/ode_solver.mjs');
  const f = dynamicCSTR({});
  const traj = rk4(f, [1.0, 340], 0, 5, 500);
  for (const { y } of traj) {
    assert.ok(y[0] > 0 && y[0] < 10, `CA=${y[0]} out of bounds`);
    assert.ok(isFinite(y[1]) && y[1] > 250 && y[1] < 500, `T=${y[1]} out of bounds`);
  }
});

test('ode: solveIVP dispatches methods', async () => {
  const { solveIVP } = await import('../src/plugins/optimize/ode_solver.mjs');
  const f = (t, y) => -y;
  for (const method of ['euler', 'rk4', 'adaptive']) {
    const r = solveIVP(f, 1, 0, 1, { method, n: 100 });
    assert.equal(r.method, method);
    assert.ok(r.traj.length > 1);
  }
  assert.throws(() => solveIVP(f, 1, 0, 1, { method: 'bogus' }), /unknown method/);
});

// ---------- McCabe-Thiele ----------

test('MT: equilibrium curve exact for alpha=2.4', async () => {
  const { equilibriumY, equilibriumX } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const y = equilibriumY(0.5, 2.4);
  assert.ok(Math.abs(y - 1.2 / 1.7) < 1e-12, `y=${y}`);
  // round trip
  const x = equilibriumX(y, 2.4);
  assert.ok(Math.abs(x - 0.5) < 1e-12, `x=${x}`);
});

test('MT: R_min matches Underwood for benzene-toluene', async () => {
  const { operatingLines } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const { underwood } = await import('../src/plugins/units/distillation_shortcut.mjs');
  const mt = operatingLines({ xD: 0.95, xB: 0.05, zF: 0.5, q: 1, R: 2, alpha: 2.4 });
  const uw = underwood([
    { alpha: 2.4, z: 0.5, xD: 0.95 },
    { alpha: 1.0, z: 0.5, xD: 0.05 }
  ], 1);
  // Both should give R_min ≈ 1.186 (two independent methods must agree)
  assert.ok(Math.abs(mt.R_min - uw.R_min) < 0.02,
    `MT R_min=${mt.R_min} vs Underwood R_min=${uw.R_min}`);
});

test('MT: stage stepping reaches bottoms and is feasible', async () => {
  const { stepOffStages } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const r = stepOffStages({ xD: 0.95, xB: 0.05, alpha: 2.4, R: 2, q: 1, zF: 0.5 });
  assert.ok(r.feasible, `should reach xB: ${r.note}`);
  assert.ok(r.stages >= 5 && r.stages <= 30, `stages=${r.stages} not physical`);
  assert.ok(r.feed_stage >= 1 && r.feed_stage <= r.stages, `feed_stage=${r.feed_stage}`);
  // operating line values must be below equilibrium for stepping to progress
  assert.ok(r.R_over_Rmin > 1, 'R must exceed R_min');
});

test('MT: higher reflux gives fewer stages', async () => {
  const { stepOffStages } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const low = stepOffStages({ xD: 0.95, xB: 0.05, alpha: 2.4, R: 1.5, q: 1, zF: 0.5 });
  const high = stepOffStages({ xD: 0.95, xB: 0.05, alpha: 2.4, R: 4, q: 1, zF: 0.5 });
  assert.ok(high.stages < low.stages, `R=4 (${high.stages}) should need fewer than R=1.5 (${low.stages})`);
});

test('MT: feed quality for subcooled liquid > 1', async () => {
  const { feedQuality } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const q = feedQuality({ T_feed_C: 25, T_boil_C: 80, dH_vap_kJ_kg: 900, Cp_kJ_kgK: 4.186 });
  // q = 1 + 4.186*55/900 = 1.256
  assert.ok(Math.abs(q - 1.256) < 0.005, `q=${q}`);
  assert.equal(feedQuality({ state: 'saturated_vapor' }), 0);
  assert.equal(feedQuality({ state: 'saturated_liquid' }), 1);
});

test('MT: plotData generates all curves', async () => {
  const { plotData } = await import('../src/plugins/units/mccabe_thiele.mjs');
  const p = plotData({ xD: 0.95, xB: 0.05, zF: 0.5, q: 0.6, R: 2, alpha: 2.4, n_points: 50 });
  assert.equal(p.equilibrium.length, 51);
  assert.equal(p.rectifying.length, 51);
  assert.equal(p.stripping.length, 51);
  assert.equal(p.qline.length, 51); // q≠1 → q-line present
  assert.ok(p.meta.R_min > 0);
  // equilibrium at x=0.5 equals operating values are finite
  assert.ok(isFinite(p.equilibrium[25][1]));
});

console.log('v14 enhancement test suite loaded');
