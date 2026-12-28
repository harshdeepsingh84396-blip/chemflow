// ChemFlow Studio - v12 enhancement tests
// Heat exchanger (LMTD/NTU), shortcut distillation, valve sizing,
// reactor design, compressor

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- Heat exchanger ----------

test('HX: LMTD counter-current known case', async () => {
  const { lmtd } = await import('../src/plugins/units/heat_exchanger.mjs');
  // Thi=150, Tho=100, Tci=30, Tco=70 → dT1=80, dT2=70
  const L = lmtd(150, 100, 30, 70);
  const expected = (80 - 70) / Math.log(80 / 70);
  assert.ok(Math.abs(L - expected) < 1e-9, `LMTD ${L} vs ${expected}`);
  assert.ok(L > 70 && L < 80, 'LMTD must lie between the two end differences');
});

test('HX: LMTD rejects temperature cross', async () => {
  const { lmtd } = await import('../src/plugins/units/heat_exchanger.mjs');
  assert.throws(() => lmtd(100, 80, 90, 95), /Temperature cross/);
});

test('HX: sizing returns plausible area', async () => {
  const { sizeHeatExchanger } = await import('../src/plugins/units/heat_exchanger.mjs');
  const r = sizeHeatExchanger({
    duty_W: 500000, U_W_m2K: 500,
    Thi: 150, Tho: 100, Tci: 30, Tco: 70
  });
  // A = Q/(U*F*LMTD), F=1 counter-current
  const L = (80 - 70) / Math.log(80 / 70);
  const expected = 500000 / (500 * L);
  assert.ok(Math.abs(r.area_m2 - expected) < 0.01, `area ${r.area_m2} vs ${expected}`);
  assert.equal(r.F, 1);
});

test('HX: NTU required positive and finite', async () => {
  const { ntuRequired } = await import('../src/plugins/units/heat_exchanger.mjs');
  const r = ntuRequired(1000, 800, 0.75);
  assert.ok(r.NTU > 0 && isFinite(r.NTU));
  assert.ok(r.C_r > 0 && r.C_r < 1);
});

test('HX: NTU outlets conserve energy', async () => {
  const { ntuOutlets } = await import('../src/plugins/units/heat_exchanger.mjs');
  const r = ntuOutlets(1000, 800, 400, 300, 0.6);
  const Q_h = 1000 * (400 - r.Tho);
  const Q_c = 800 * (r.Tco - 300);
  assert.ok(Math.abs(Q_h - Q_c) < 1e-9, 'energy balance violated');
  assert.ok(Math.abs(Q_h - r.Q) < 1e-9, 'Q mismatch');
});

// ---------- Shortcut distillation ----------

test('distillation: Fenske N_min for benzene-toluene', async () => {
  const { fenske } = await import('../src/plugins/units/distillation_shortcut.mjs');
  // xD: 0.95/0.05, xB: 0.05/0.95, alpha=2.4
  const N = fenske({
    xD: { benzene: 0.95, toluene: 0.05 },
    xB: { benzene: 0.05, toluene: 0.95 },
    alpha_avg: 2.4
  });
  // ln((0.95/0.05)*(0.95/0.05))/ln(2.4) = ln(361)/ln(2.4) ≈ 6.73
  assert.ok(N > 6 && N < 7.5, `N_min ${N} should be ≈6.7`);
});

test('distillation: Underwood R_min for binary sat-liquid feed', async () => {
  const { underwood } = await import('../src/plugins/units/distillation_shortcut.mjs');
  // benzene alpha=2.4, toluene alpha=1.0, z=0.5/0.5, xD=0.95/0.05, q=1
  const { R_min, theta } = underwood([
    { alpha: 2.4, z: 0.5, xD: 0.95 },
    { alpha: 1.0, z: 0.5, xD: 0.05 }
  ], 1);
  // theta in (1.0, 2.4); R_min must be physically sensible (0.5 - 5 for this split)
  assert.ok(theta > 1.0 && theta < 2.4, `theta ${theta} outside key alphas`);
  assert.ok(R_min > 0.3 && R_min < 3, `R_min ${R_min} unreasonable for 95% split`);
});

test('distillation: Gilliland recovers N_min as R → large', async () => {
  const { gilliland } = await import('../src/plugins/units/distillation_shortcut.mjs');
  const N = gilliland({ N_min: 7, R_min: 1.2, R: 50 });
  // At huge reflux, N approaches N_min
  assert.ok(N >= 7 && N < 8, `N=${N} should approach N_min=7`);
});

test('distillation: gilliland rejects R <= R_min', async () => {
  const { gilliland } = await import('../src/plugins/units/distillation_shortcut.mjs');
  assert.throws(() => gilliland({ N_min: 7, R_min: 1.2, R: 1.0 }), /must exceed/);
});

test('distillation: feed stage fraction in (0,1)', async () => {
  const { feedStageFraction } = await import('../src/plugins/units/distillation_shortcut.mjs');
  const f = feedStageFraction({
    z_LK: 0.4, z_HK: 0.1, xD_LK: 0.95, xD_HK: 0.05,
    xB_LK: 0.05, xB_HK: 0.95, B_over_D: 1.0
  });
  assert.ok(f > 0 && f < 1, `fraction ${f}`);
});

// ---------- Valve sizing ----------

test('valve: liquid Cv for water 100 gpm @ 10 psi', async () => {
  const { sizeLiquidCv } = await import('../src/plugins/units/valve_sizing.mjs');
  const r = sizeLiquidCv({ flow_gpm: 100, deltaP_psi: 10, sg: 1.0 });
  // Cv = 100*sqrt(1/10) = 31.62 → ceil to 31.63
  assert.ok(r.Cv >= 31.62 && r.Cv < 31.7, `Cv ${r.Cv}`);
});

test('valve: liquid Cv scales with sqrt(1/dP)', async () => {
  const { sizeLiquidCv } = await import('../src/plugins/units/valve_sizing.mjs');
  const a = sizeLiquidCv({ flow_gpm: 100, deltaP_psi: 10 });
  const b = sizeLiquidCv({ flow_gpm: 100, deltaP_psi: 40 });
  assert.ok(Math.abs(b.Cv - a.Cv / 2) < 0.05, 'Cv should halve when dP quadruples');
});

test('valve: gas sizing detects choked flow', async () => {
  const { sizeGasCv } = await import('../src/plugins/units/valve_sizing.mjs');
  const choked = sizeGasCv({
    massFlow_kg_s: 5, P1_barA: 10, P2_barA: 1.5,
    T1_K: 300, molarMass_kg_kmol: 28.97
  });
  // 1.5/10 = 0.15 < 0.528 critical → choked
  assert.ok(choked.choked, 'should be choked at ratio 0.15');
  assert.ok(choked.Cv > 0 && isFinite(choked.Cv));

  const sub = sizeGasCv({
    massFlow_kg_s: 5, P1_barA: 10, P2_barA: 7,
    T1_K: 300, molarMass_kg_kmol: 28.97
  });
  assert.ok(!sub.choked, 'ratio 0.7 should be subcritical');
  assert.ok(sub.Cv > 0);
});

test('valve: selectValveCv rounds up to standard size', async () => {
  const { selectValveCv } = await import('../src/plugins/units/valve_sizing.mjs');
  const r = selectValveCv(30);
  assert.ok(r.selectedCv >= 30, 'selected must cover required');
  assert.ok([38, 55].includes(r.selectedCv), `got ${r.selectedCv}`);
});

// ---------- Reactor ----------

test('reactor: first-order CSTR analytic check', async () => {
  const { cstrVolume } = await import('../src/plugins/units/reactor.mjs');
  // V = v0*X/(k*(1-X)) for n=1, C_A0^0=1... with C_A0 power n=1:
  // V = v0*C_A0*X / (k*C_A0*(1-X)) = v0*X/(k*(1-X))
  const V = cstrVolume({ v0_m3_s: 1, C_A0_mol_m3: 100, X: 0.9, k: 0.5, n: 1 });
  const expected = (1 * 0.9) / (0.5 * 0.1); // = 18
  assert.ok(Math.abs(V - expected) < 1e-9, `V=${V} expected ${expected}`);
});

test('reactor: first-order PFR analytic check', async () => {
  const { pfrVolume } = await import('../src/plugins/units/reactor.mjs');
  // V = (v0/k)*ln(1/(1-X)) for n=1
  const V = pfrVolume({ v0_m3_s: 1, C_A0_mol_m3: 100, X: 0.9, k: 0.5, n: 1 });
  const expected = (1 / 0.5) * Math.log(1 / 0.1); // = 2*ln(10) ≈ 4.605
  assert.ok(Math.abs(V - expected) < 0.01, `V=${V} expected ${expected}`);
});

test('reactor: PFR always smaller than CSTR for positive order', async () => {
  const { sizeReactors } = await import('../src/plugins/units/reactor.mjs');
  for (const n of [0.5, 1, 2]) {
    const r = sizeReactors({ v0_m3_s: 1, C_A0_mol_m3: 50, X: 0.8, k: 0.1, n });
    assert.ok(r.V_pfr_m3 < r.V_cstr_m3, `n=${n}: PFR ${r.V_pfr_m3} should be < CSTR ${r.V_cstr_m3}`);
  }
});

test('reactor: Arrhenius k increases with T', async () => {
  const { arrhenius } = await import('../src/plugins/units/reactor.mjs');
  const k1 = arrhenius(1e10, 50000, 300);
  const k2 = arrhenius(1e10, 50000, 350);
  assert.ok(k2 > k1 * 5, 'k should grow substantially with T (Ea=50kJ)');
});

// ---------- Compressor ----------

test('compressor: isentropic T2 for 4:1 air compression', async () => {
  const { isentropicCompression } = await import('../src/plugins/units/compressor.mjs');
  const r = isentropicCompression({
    P1_barA: 1, P2_barA: 4, T1_K: 300, k: 1.4, eta_is: 1.0, massFlow_kg_s: 1
  });
  // T2s = 300 * 4^0.2857 ≈ 445.8 K
  assert.ok(Math.abs(r.T2_isentropic_K - 445.8) < 1, `T2s=${r.T2_isentropic_K}`);
  assert.ok(r.head_isentropic_J_kg > 0);
  assert.ok(r.power_actual_kW > 0);
});

test('compressor: inefficiency raises discharge T and power', async () => {
  const { isentropicCompression } = await import('../src/plugins/units/compressor.mjs');
  const p1 = isentropicCompression({ P1_barA: 1, P2_barA: 4, T1_K: 300, eta_is: 1.0, massFlow_kg_s: 1 });
  const p2 = isentropicCompression({ P1_barA: 1, P2_barA: 4, T1_K: 300, eta_is: 0.7, massFlow_kg_s: 1 });
  assert.ok(p2.T2_actual_K > p1.T2_isentropic_K, 'actual T2 higher when inefficient');
  assert.ok(p2.power_actual_kW > p1.power_actual_kW, 'more power when inefficient');
});

test('compressor: multistage equal ratios', async () => {
  const { multistageCompression } = await import('../src/plugins/units/compressor.mjs');
  const r = multistageCompression({
    P1_barA: 1, P2_barA: 16, T1_K: 300, eta_is: 0.75,
    massFlow_kg_s: 2, max_ratio_per_stage: 4
  });
  assert.equal(r.n_stages, 2);
  assert.ok(Math.abs(r.ratio_per_stage - 4) < 0.01, `ratio ${r.ratio_per_stage}`);
  assert.equal(r.stage_power_kW.length, 2);
  assert.ok(r.total_power_kW > 0);
});

console.log('v12 enhancement test suite loaded');
