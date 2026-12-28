// ChemFlow Studio - NIST/DIPPR validation benchmark tests
// Compares ChemFlow predictions against published reference data
// Tolerance: 2-3% where noted (property methods are correlations, not exact)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  psatPaCryogenic,
  latentHeatKjPerKg,
  gasCpJ
} from '../src/thermo.mjs';

// --- Vapor pressure (Antoine/DIPPR-style correlations) ---

test('NIST: water psat at 300 K ≈ 3529 Pa (ref: 3528.9 Pa, NIST Chemistry WebBook)', () => {
  const p = psatPaCryogenic('water', 300);
  const ref = 3528.9;
  const err = Math.abs(p - ref) / ref;
  assert.ok(err < 0.03, `water psat 300K: got ${p.toFixed(1)} Pa vs ref ${ref} Pa (${(err * 100).toFixed(2)}%)`);
});

test('NIST: water psat at 373.15 K = 101325 Pa (normal boiling point)', () => {
  const p = psatPaCryogenic('water', 373.15);
  const err = Math.abs(p - 101325) / 101325;
  assert.ok(err < 0.02, `water NBP: got ${p.toFixed(0)} Pa (${(err * 100).toFixed(2)}%)`);
});

test('NIST: nitrogen psat at 77.36 K ≈ 101325 Pa (normal boiling point, cryogenic)', () => {
  const p = psatPaCryogenic('nitrogen', 77.36);
  const err = Math.abs(p - 101325) / 101325;
  assert.ok(err < 0.05, `nitrogen NBP: got ${p.toFixed(0)} Pa (${(err * 100).toFixed(2)}%)`);
});

test('NIST: methane psat at its boiling point ≈ 101325 Pa (cryogenic)', () => {
  const tb = 111.66; // K, NIST normal boiling point of methane
  const p = psatPaCryogenic('methane', tb);
  const err = Math.abs(p - 101325) / 101325;
  assert.ok(err < 0.05, `methane NBP: got ${p.toFixed(0)} Pa (${(err * 100).toFixed(2)}%)`);
});

// --- Ideal-gas heat capacities (DIPPR gas-phase fits at 300 K) ---

test('DIPPR: nitrogen Cp at 300 K ≈ 29.12 J/mol/K (ref: 29.12)', () => {
  const cp = gasCpJ('nitrogen', 300);
  const ref = 29.12;
  const err = Math.abs(cp - ref) / ref;
  assert.ok(err < 0.02, `N2 Cp 300K: got ${cp.toFixed(2)} vs ref ${ref} (${(err * 100).toFixed(2)}%)`);
});

test('DIPPR: CO2 Cp at 300 K ≈ 37.11 J/mol/K (ref: 37.11)', () => {
  const cp = gasCpJ('carbon_dioxide', 300);
  const ref = 37.11;
  const err = Math.abs(cp - ref) / ref;
  assert.ok(err < 0.03, `CO2 Cp 300K: got ${cp.toFixed(2)} vs ref ${ref} (${(err * 100).toFixed(2)}%)`);
});

test('DIPPR: methane Cp at 300 K ≈ 35.69 J/mol/K (ref: 35.69)', () => {
  const cp = gasCpJ('methane', 300);
  const ref = 35.69;
  const err = Math.abs(cp - ref) / ref;
  assert.ok(err < 0.03, `CH4 Cp 300K: got ${cp.toFixed(2)} vs ref ${ref} (${(err * 100).toFixed(2)}%)`);
});

// --- Latent heat of vaporization ---

test('DIPPR: water latent heat at 373.15 K ≈ 2257 kJ/kg (ref: 2256.5)', () => {
  const h = latentHeatKjPerKg('water', 373.15);
  const ref = 2256.5;
  const err = Math.abs(h - ref) / ref;
  assert.ok(err < 0.03, `water dHvap: got ${h.toFixed(1)} vs ref ${ref} (${(err * 100).toFixed(2)}%)`);
});

// --- Property-trend sanity (monotonicity, matching NIST trends) ---

test('NIST trend: water psat increases monotonically 300→370 K', () => {
  let prev = 0;
  for (let T = 300; T <= 370; T += 10) {
    const p = psatPaCryogenic('water', T);
    assert.ok(p > prev, `psat should rise with T: ${T}K gave ${p}, prev ${prev}`);
    prev = p;
  }
});

test('NIST trend: latent heat decreases toward the critical point', () => {
  const h1 = latentHeatKjPerKg('water', 350);
  const h2 = latentHeatKjPerKg('water', 400);
  assert.ok(h1 > h2, `dHvap should decrease with T: 350K=${h1}, 400K=${h2}`);
});

console.log('NIST/DIPPR validation suite loaded');
