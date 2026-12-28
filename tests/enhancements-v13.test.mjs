// ChemFlow Studio - v13 enhancement tests
// API 520 relief sizing, psychrometrics, sensitivity analysis

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- Relief sizing (API 520) ----------

test('relief: gas coefficient C for k=1.4 is 356', async () => {
  const { gasCoefficientC } = await import('../src/plugins/safety/relief_sizing.mjs');
  const C = gasCoefficientC(1.4);
  assert.ok(Math.abs(C - 356) < 1, `C(1.4)=${C} should be ≈356 (API 520 table)`);
  const C_low = gasCoefficientC(1.0);
  assert.ok(Math.abs(C_low - 315) <= 1, `C(1.0)=${C_low} should be ≈315 (conservative default)`);
});

test('relief: liquid PRV area for 100 gpm water @ 10 psi', async () => {
  const { sizeReliefLiquid } = await import('../src/plugins/safety/relief_sizing.mjs');
  const r = sizeReliefLiquid({ Q_gpm: 100, G: 1.0, dP_psi: 10 });
  // A = 100/(38*0.65)*sqrt(1/10) = 1.2802 in²
  assert.ok(Math.abs(r.A_in2 - 1.2802) < 0.01, `A=${r.A_in2} expected ≈1.2802`);
  assert.ok(r.diameter_in > 1.0 && r.diameter_in < 1.4, `d=${r.diameter_in} in`);
});

test('relief: vapor PRV area for air relief', async () => {
  const { sizeReliefVapor } = await import('../src/plugins/safety/relief_sizing.mjs');
  const r = sizeReliefVapor({
    W_lb_hr: 1000, T_R: 560, P1_psia: 150, M_lb_mol: 28.97, k: 1.4
  });
  // A = 1000/(356*0.975*150)*sqrt(560/28.97) = 0.0843 in²
  assert.ok(Math.abs(r.A_in2 - 0.0843) < 0.001, `A=${r.A_in2} expected ≈0.0843`);
  assert.equal(r.C && Math.round(r.C), 356);
});

test('relief: higher pressure reduces required area', async () => {
  const { sizeReliefVapor } = await import('../src/plugins/safety/relief_sizing.mjs');
  const mk = (P) => sizeReliefVapor({ W_lb_hr: 5000, T_R: 600, P1_psia: P, M_lb_mol: 18.015, k: 1.3 });
  assert.ok(mk(200).A_in2 < mk(100).A_in2, 'area must shrink with higher relieving pressure');
});

test('relief: selectOrifice rounds up to API designation', async () => {
  const { selectOrifice } = await import('../src/plugins/safety/relief_sizing.mjs');
  assert.equal(selectOrifice(0.05).designation, 'D');
  assert.equal(selectOrifice(0.5).designation, 'G');
  assert.throws(() => selectOrifice(3.0), /exceeds largest/);
});

// ---------- Psychrometrics ----------

test('psychro: saturation pressure at 30°C ≈ 4246 Pa (NIST)', async () => {
  const { saturationPressurePa } = await import('../src/plugins/units/psychrometrics.mjs');
  const Ps = saturationPressurePa(30);
  const err = Math.abs(Ps - 4246) / 4246;
  assert.ok(err < 0.02, `Psat(30)=${Ps.toFixed(0)} Pa vs NIST 4246 (${(err * 100).toFixed(2)}%)`);
});

test('psychro: dew point round-trip', async () => {
  const { saturationPressurePa, dewPointC } = await import('../src/plugins/units/psychrometrics.mjs');
  for (const T of [10, 20, 35]) {
    const Td = dewPointC(saturationPressurePa(T));
    assert.ok(Math.abs(Td - T) < 0.1, `round trip ${T} → ${Td}`);
  }
});

test('psychro: state at 30°C/50%RH matches hand calc', async () => {
  const { psychroState } = await import('../src/plugins/units/psychrometrics.mjs');
  const s = psychroState(30, 0.5);
  // W = 0.62198*2106/(101325-2106) = 0.01320; h ≈ 63.9; Td ≈ 18.4
  assert.ok(Math.abs(s.W - 0.01320) < 0.001, `W=${s.W}`);
  assert.ok(Math.abs(s.h_kJ_kg - 63.9) < 2, `h=${s.h_kJ_kg}`);
  assert.ok(s.Td_C > 17.5 && s.Td_C < 19.5, `Td=${s.Td_C}`);
});

test('psychro: wet bulb between dew point and dry bulb', async () => {
  const { psychroState, wetBulbC } = await import('../src/plugins/units/psychrometrics.mjs');
  const s = psychroState(30, 0.5);
  const Tw = wetBulbC(30, s.W);
  assert.ok(Tw > s.Td_C && Tw < 30, `Tw=${Tw} must be in (${s.Td_C}, 30)`);
});

test('psychro: mixing two identical streams returns same state', async () => {
  const { mixStreams, psychroState } = await import('../src/plugins/units/psychrometrics.mjs');
  const s = psychroState(30, 0.5);
  const m = mixStreams(
    { T_C: 30, W: s.W, m_dry_kg_s: 2 },
    { T_C: 30, W: s.W, m_dry_kg_s: 3 }
  );
  assert.ok(Math.abs(m.T_mix_C - 30) < 0.2, `T_mix=${m.T_mix_C}`);
  assert.ok(Math.abs(m.W_mix - s.W) < 1e-4, `W_mix=${m.W_mix}`);
});

test('psychro: cooling tower duty from water delta-T', async () => {
  const { coolingTowerDuty } = await import('../src/plugins/units/psychrometrics.mjs');
  const r = coolingTowerDuty({ m_water_kg_s: 10, T_in_C: 40, T_out_C: 30, T_wb_C: 25 });
  // Q = 10 * 4.186 * 10 = 418.6 kW
  assert.ok(Math.abs(r.duty_kW - 418.6) < 0.1, `duty=${r.duty_kW}`);
  assert.ok(r.air_water_ratio > 1, 'air flow must exceed water flow (cooling towers run ~1-2)');
  assert.equal(r.range_C, 10);
  assert.equal(r.approach_C, 5);
});

// ---------- Sensitivity analysis ----------

test('sensitivity: OAT tornado ranks variables', async () => {
  const { oneAtATime } = await import('../src/plugins/optimize/sensitivity.mjs');
  const r = oneAtATime({
    model: (x) => 2 * x.x1 + 3 * x.x2,
    base: { x1: 5, x2: 5 },
    ranges: { x1: [0, 10], x2: [0, 10] }
  });
  assert.equal(r.base_output, 25);
  // x2 has larger coefficient → top of tornado
  assert.equal(r.tornado[0].variable, 'x2');
  assert.ok(Math.abs(r.tornado[0].max_abs_delta_pct - 60) < 0.1, `x2 delta=${r.tornado[0].max_abs_delta_pct}`);
  assert.equal(r.results.x1.length, 5);
});

test('sensitivity: 2-level factorial main effects exact for linear model', async () => {
  const { factorial } = await import('../src/plugins/optimize/sensitivity.mjs');
  // y = 1 + 2*a_c + 5*b_c  (coded ±1)
  const r = factorial({
    model: (x) => 1 + 2 * (2 * x.a - 1) + 5 * (2 * x.b - 1),
    base: { a: 0.5, b: 0.5 },
    ranges: { a: [0, 1], b: [0, 1] }
  });
  assert.equal(r.n_runs, 4);
  // main effect = 2*(high-low) in coded units → a: 4, b: 10
  assert.ok(Math.abs(r.mainEffects.a - 4) < 1e-6, `a=${r.mainEffects.a}`);
  assert.ok(Math.abs(r.mainEffects.b - 10) < 1e-6, `b=${r.mainEffects.b}`);
  // linear model → no interaction
  assert.ok(Math.abs(r.interactions['a×b']) < 1e-6, `int=${r.interactions['a×b']}`);
});

test('sensitivity: response surface recovers linear coefficients, R²=1', async () => {
  const { factorial, responseSurface } = await import('../src/plugins/optimize/sensitivity.mjs');
  const r = factorial({
    model: (x) => 1 + 2 * (2 * x.a - 1) + 5 * (2 * x.b - 1),
    base: { a: 0.5, b: 0.5 },
    ranges: { a: [0, 1], b: [0, 1] }
  });
  const fit = responseSurface({ runs: r.runs, vars: ['a', 'b'] });
  assert.ok(Math.abs(fit.coefficients.intercept - 1) < 1e-6);
  assert.ok(Math.abs(fit.coefficients.a - 2) < 1e-6, `b_a=${fit.coefficients.a}`);
  assert.ok(Math.abs(fit.coefficients.b - 5) < 1e-6, `b_b=${fit.coefficients.b}`);
  assert.ok(fit.R2 > 0.999, `R2=${fit.R2}`);
});

test('sensitivity: factorial rejects too many factors', async () => {
  const { factorial } = await import('../src/plugins/optimize/sensitivity.mjs');
  const ranges = {};
  for (let i = 0; i < 9; i++) ranges[`f${i}`] = [0, 1];
  assert.throws(() => factorial({ model: () => 1, base: {}, ranges }), /1-8 factors/);
});

test('sensitivity: Morris screening ranks dominant factor', async () => {
  const { morrisScreening } = await import('../src/plugins/optimize/sensitivity.mjs');
  const r = morrisScreening({
    model: (x) => 10 * x.x1 + x.x2 + 0.1 * x.x3,
    base: { x1: 0, x2: 0, x3: 0 },
    ranges: { x1: [0, 1], x2: [0, 1], x3: [0, 1] },
    trajectories: 20
  });
  assert.equal(r.screening[0].variable, 'x1');
  assert.ok(Math.abs(r.screening[0].mu_star - 10) < 0.01, `mu_star x1=${r.screening[0].mu_star}`);
  assert.ok(Math.abs(r.screening[1].mu_star - 1) < 0.01, `mu_star x2=${r.screening[1].mu_star}`);
});

console.log('v13 enhancement test suite loaded');
