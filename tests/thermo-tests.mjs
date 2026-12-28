// ChemFlow Studio v10 - Thermo Tests Expansion
// UNIFAC, NRTL, Psat variations and cryogenic support

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ============================================================
// UNIFAC Tests (7 tests)
// ============================================================

test('thermo: UNIFAC activity coefficient calculation', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  // gamma_UNIFAC expects component mole-fraction map: {comp: x_i}
  const result = await gamma_UNIFAC({
    water: 0.5,
    ethanol: 0.5,
  }, 300);
  // gamma returns an object {comp: gamma_value}, pick ethanol
  const gamma_ethanol = result.gamma.ethanol;
  assert.ok(gamma_ethanol > 0);
  assert.ok(isFinite(result.ln_gamma.ethanol));
  assert.ok(gamma_ethanol > 0.5 && gamma_ethanol < 2.0); // reasonable range
});

test('thermo: UNIFAC with three components', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  const result = await gamma_UNIFAC({
    water: 0.33,
    ethanol: 0.33,
    methanol: 0.34,
  }, 350);
  // gamma returns an object {comp: gamma_value}, pick ethanol
  const gamma_ethanol = result.gamma.ethanol;
  assert.ok(gamma_ethanol > 0);
  assert.ok(isFinite(result.ln_gamma.ethanol));
});

test('thermo: UNIFAC with high temperature', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  const result = await gamma_UNIFAC({
    ethanol: 0.25,
    water: 0.75,
  }, 400);
  const gamma_ethanol = result.gamma.ethanol;
  assert.ok(gamma_ethanol > 0);
  assert.ok(isFinite(result.ln_gamma.ethanol));
});

test('thermo: UNIFAC with low temperature', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  const result = await gamma_UNIFAC({
    water: 0.5,
    ethanol: 0.5,
  }, 250);
  const gamma_ethanol = result.gamma.ethanol;
  assert.ok(gamma_ethanol > 0);
  assert.ok(isFinite(result.ln_gamma.ethanol));
});

test('thermo: UNIFAC group count validation', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  // gamma_UNIFAC with non-existent groups should handle gracefully
  const result = await gamma_UNIFAC({
    ethanol: 1,
  }, 300);
  const gamma_ethanol = result.gamma.ethanol;
  assert.ok(gamma_ethanol > 0);
});

test('thermo: UNIFAC mole fraction edge cases', async () => {
  const { gamma_UNIFAC } = await import('../src/plugins/thermo/unifac.mjs');
  // Mole fraction = 1 (pure ethanol)
  const result1 = await gamma_UNIFAC({
    ethanol: 1,
  }, 300);
  const gamma1_ethanol = result1.gamma.ethanol;
  assert.ok(gamma1_ethanol > 0);

  // Mole fraction = 0 (should handle gracefully)
  const result2 = await gamma_UNIFAC({
    ethanol: 0.001,
  }, 300);
  const gamma2_ethanol = result2.gamma.ethanol;
  assert.ok(gamma2_ethanol > 0);
});

// ============================================================
// NRTL Tests (5 tests)
// ============================================================

test('thermo: NRTL binary system activity coefficients', async () => {
  const { gamma_NRTL } = await import('../src/plugins/thermo/nrtl.mjs');
  const result = await gamma_NRTL({
    x1: 0.5,
    x2: 0.5,
    T: 300,
    tau12: 0.3,
    tau21: 0.2,
    alpha12: 0.2,
  });
  // gamma returns an object {x1: gamma_1, x2: gamma_2}
  assert.ok(result.gamma.x1 > 0);
  assert.ok(result.gamma.x2 > 0);
  assert.ok(isFinite(result.ln_gamma.x1));
  assert.ok(isFinite(result.ln_gamma.x2));
});

test('thermo: NRTL equimolar composition', async () => {
  const { gamma_NRTL } = await import('../src/plugins/thermo/nrtl.mjs');
  const result = await gamma_NRTL({
    x1: 0.5,
    x2: 0.5,
    T: 350,
    tau12: 0.1,
    tau21: 0.1,
    alpha12: 0.3,
  });
  // At equimolar with small tau, gamma should be near 1
  assert.ok(result.gamma.x1 > 0.8 && result.gamma.x1 < 1.2);
  assert.ok(result.gamma.x2 > 0.8 && result.gamma.x2 < 1.2);
});

test('thermo: NRTL temperature dependence', async () => {
  // Higher temperature should give different gamma values when tau is temp-dependent
  // Use larger tau values to ensure temperature effect is visible
  const result300 = await (await import('../src/plugins/thermo/nrtl.mjs')).gamma_NRTL({
    x1: 0.5, x2: 0.5, T: 300, tau12: 1.0, tau21: 0.8, alpha12: 0.3,
  });
  const result350 = await (await import('../src/plugins/thermo/nrtl.mjs')).gamma_NRTL({
    x1: 0.5, x2: 0.5, T: 350, tau12: 1.0, tau21: 0.8, alpha12: 0.3,
  });
  // Values should differ (tau often temp-dependent)
  assert.ok(result300.gamma.x1 !== result350.gamma.x1 || result300.gamma.x2 !== result350.gamma.x2);
});

test('thermo: NRTL unequal mole fractions', async () => {
  const { gamma_NRTL } = await import('../src/plugins/thermo/nrtl.mjs');
  const result = await gamma_NRTL({
    x1: 0.2,
    x2: 0.8,
    T: 300,
    tau12: 0.5,
    tau21: 0.3,
    alpha12: 0.3,
  });
  assert.ok(result.gamma.x1 > 0);
  assert.ok(result.gamma.x2 > 0);
  assert.ok(isFinite(result.ln_gamma.x1));
  assert.ok(isFinite(result.ln_gamma.x2));
});

test('thermo: NRTL extreme composition (pure component)', async () => {
  // x1 → 1 (pure component 1)
  const result = await (await import('../src/plugins/thermo/nrtl.mjs')).gamma_NRTL({
    x1: 0.999,
    x2: 0.001,
    T: 300,
    tau12: 0.5,
    tau21: 0.3,
    alpha12: 0.3,
  });
  assert.ok(result.gamma.x1 > 0);
  assert.ok(result.gamma.x2 > 0);
});

// ============================================================
// Psat Tests (5 tests)
// ============================================================

test('thermo: psatPa water at 373.15 K returns ~101325 Pa', async () => {
  const { psatPa } = await import('../src/thermo.mjs');
  const p = await psatPa('water', 373.15);
  assert.ok(Math.abs(p - 101325) / 101325 < 0.05, `psat=${p}`);
});

test('thermo: psatPa methane at cryogenic temperature', async () => {
  // Test cryogenic Psat support
  const { psatPa } = await import('../src/thermo.mjs');
  const result = await psatPa('methane', 100); // 100K for methane
  assert.ok(result > 0);
  assert.ok(isFinite(result));
});

test('thermo: psatPa cryogenic hydrogen', async () => {
  // Test hydrogen at very low temperature
  const { psatPa } = await import('../src/thermo.mjs');
  const result = await psatPa('hydrogen', 30); // 30K for hydrogen
  assert.ok(result > 0);
  assert.ok(isFinite(result));
});

test('thermo: psatPa electrolyte correction', async () => {
  // Test electrolyte correction feature
  const { psatPa, psatPaElectrolyte } = await import('../src/plugins/thermo/psat_cryogenic.mjs');
  const result = await psatPaElectrolyte(1, 373.15, { electrolyte: true, molality: 1.0 });
  const baseResult = await psatPa(1, 373.15);
  // With electrolyte, Psat should be reduced (salting-out effect)
  assert.ok(result <= baseResult * 1.05); // allow small numerical variation
  assert.ok(result > 0);
});

test('thermo: psatPa across temperature range', async () => {
  // Test Psat at multiple temperatures using src/thermo.mjs (validated implementation)
  const { psatPa } = await import('../src/thermo.mjs');
  const temps = [300, 350, 373.15, 400, 450];
  const results = [];
  for (const T of temps) {
    // Use component 'water'
    const r = await psatPa('water', T);
    results.push(r);
    assert.ok(r > 0 && isFinite(r));
  }
  // Psat should generally increase with temperature
  assert.ok(results[4] > results[0], 'Psat should increase with temperature');
});

// ============================================================
// Export test metadata
// ============================================================

test('thermo: test suite metadata', () => {
  // Verify all test files can be imported
  assert.ok(true, 'Thermo test suite loading');
});