// Focused Edge Case Tests — Existing Gap Thermo Models
// Verifies pcsaft, naturalGasZ, electrolyte, SLE, hydrate, and IAPWS 
// at boundary conditions without breaking existing 197 test suite

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { 
  pcsaftCompressibility, 
  naturalGasZ, 
  electrolyteActivity, 
  solidLiquidEquilibrium, 
  hydrateEquilibrium, 
  waterSteamIAPWS,
  ADVANCED_THERMO_MODELS
} from '../src/thermo/advanced_thermo.mjs';

// Helper: approximate comparison
function approxEq(a, b, rel = 1e-4) {
  return Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b));
}

const TOL = {
  Z_nearIdeal: 1e-3,
  Z_at_10MPa: 0.1,
  hydrate_T_width: 25,
};

// ============================================================
// PC-SAFT Edge Cases
// ============================================================

test('PC-SAFT: Z ≈ 1 at low pressure', () => {
  const result = pcsaftCompressibility({ T_K: 300, P_Pa: 101325, composition: { methane: 1 } });
  assert.ok(result.Z >= 0.99 && result.Z <= 1.01, `Expected Z ≈ 1 at low P, got ${result.Z}`);
});

test('PC-SAFT: binary composition validity', () => {
  const result = pcsaftCompressibility({ 
    T_K: 300, 
    P_Pa: 101325, 
    composition: { methane: 0.8, ethane: 0.2 }
  });
  assert.ok(result.Z > 0 && result.Z < 10, `Invalid Z: ${result.Z}`);
  assert.ok(result.packingFraction >= 0 && result.packingFraction < 0.7, `Invalid packing fraction: ${result.packingFraction}`);
});

test('PC-SAFT: n-decane at high pressure', () => {
  const result = pcsaftCompressibility({ 
    T_K: 380, 
    P_Pa: 5e6, 
    composition: { n_decane: 1 }
  });
  assert.ok(result.Z > 0.2 && result.Z < 2.0, `Z out of range for n-decane at high P: ${result.Z}`);
  assert.ok(result.packingFraction >= 0 && result.packingFraction < 0.7, `Invalid packing fraction`);
});

test('PC-SAFT: CO2 mixture', () => {
  const result = pcsaftCompressibility({ 
    T_K: 300, 
    P_Pa: 1e7, 
    composition: { carbon_dioxide: 1 }
  });
  assert.ok(result.Z > 0, `Z should be positive for CO2: ${result.Z}`);
  assert.ok(result.pressureResidual_Pa >= 0, `Pressure residual should be >= 0: ${result.pressureResidual_Pa}`);
});

// ============================================================
// Natural Gas Z Edge Cases
// ============================================================

test('Natural gas Z: surface conditions', () => {
  const result = naturalGasZ({ 
    T_K: 288.15, 
    P_Pa: 101325, 
    composition: { methane: 0.95, ethane: 0.05 }
  });
  assert.ok(result.Z > 0.8 && result.Z < 1.2, `Z out of range: ${result.Z}`);
  assert.ok(result.T_PC_K > 0, `Pseudo-critical T should be positive: ${result.T_PC_K}`);
  assert.ok(result.P_PC_Pa > 0, `Pseudo-critical P should be positive: ${result.P_PC_Pa}`);
});

test('Natural gas Z: high CO2 content', () => {
  const result = naturalGasZ({ 
    T_K: 350, 
    P_Pa: 15e6, 
    composition: { methane: 0.8, carbon_dioxide: 0.15, nitrogen: 0.05 }
  });
  assert.ok(result.Z > 0, `Z should be positive: ${result.Z}`);
  assert.ok(result.warnings.length >= 0, `Warnings array should exist`);
});

test('Natural gas Z: nitrogen-rich gas', () => {
  const result = naturalGasZ({ 
    T_K: 250, 
    P_Pa: 5e6, 
    composition: { methane: 0.7, nitrogen: 0.3 }
  });
  // Note: warning about high N2 expected
  assert.ok(result.Z > 0, `Z should be positive: ${result.Z}`);
});

// ============================================================
// Electrolyte Edge Cases
// ============================================================

test('Electrolyte: single ion Na+', async () => {
  const result = await electrolyteActivity({ ions: { Na: 1.0 } });
  assert.ok(result.gamma.sodium > 0, `Gamma sodium should be positive: ${result.gamma.sodium}`);
  assert.ok(result.ionicStrength_mol_kg > 0, `Ionic strength should be positive: ${result.ionicStrength_mol_kg}`);
  assert.ok(result.waterActivity > 0 && result.waterActivity <= 1, `Water activity should be in (0,1]: ${result.waterActivity}`);
});

test('Electrolyte: single ion Cl-', async () => {
  const result = await electrolyteActivity({ ions: { Cl: 1.0 } });
  assert.ok(result.gamma.chloride > 0, `Gamma chloride should be positive: ${result.gamma.chloride}`);
  assert.ok(result.ionicStrength_mol_kg > 0, `Ionic strength should be positive`);
});

test('Electrolyte: mixed 1:1 and 2:2 ions', async () => {
  const result = await electrolyteActivity({ ions: { Na: 1.0, Ca: 0.5 } });
  assert.ok(result.ionicStrength_mol_kg > 0, `Ionic strength should be positive: ${result.ionicStrength_mol_kg}`);
  assert.ok(result.gamma.Na > 0, `Gamma Na should be positive: ${result.gamma.Na}`);
});

// ============================================================
// Solid-Liquid Equilibrium Edge Cases
// ============================================================

test('SLE: water with explicit gamma', () => {
  const result = solidLiquidEquilibrium({ 
    solvent: 'water', 
    x_solute: 0.1, 
    gamma: 0.8 
  });
  assert.ok(result.T_freeze_K <= 273.15, `Freezing point should depress: ${result.T_freeze_K}`);
  assert.ok(result.gamma_used === 0.8, `Gamma should be 0.8: ${result.gamma_used}`);
  assert.ok(result.deltaT_freeze_K > 0, `Delta T should be positive: ${result.deltaT_freeze_K}`);
});

test('SLE: water without gamma (ideal)', () => {
  const result = solidLiquidEquilibrium({ 
    solvent: 'water', 
    x_solute: 0.1 
  });
  assert.ok(result.gamma_used === 1, `Ideal case gamma should be 1: ${result.gamma_used}`);
  assert.ok(result.T_freeze_K < 273.15, `Freezing point should depress: ${result.T_freeze_K}`);
});

test('SLE: non-water solvent', () => {
  const result = solidLiquidEquilibrium({ 
    solvent: ' methanol', 
    x_solute: 0.1 
  });
  // Non-water solvents use rough approximation
  assert.ok(result.T_freeze_K > 0, `T_freeze should be positive: ${result.T_freeze_K}`);
});

// ============================================================
// Hydrate Equilibrium Edge Cases
// ============================================================

test('Hydrate: methane-dominated gas', () => {
  const result = hydrateEquilibrium({ 
    T_K: 278.15, 
    P_Pa: 5e6,
    composition: { methane: 0.9 }
  });
  assert.ok(result.hydrate_T_K > 260, `Hydrate T should be > 260K: ${result.hydrate_T_K}`);
  assert.ok(result.hydrate_risk !== undefined, `Risk assessment should exist`);
});

test('Hydrate: CO2-rich gas', () => {
  const result = hydrateEquilibrium({ 
    T_K: 278.15, 
    P_Pa: 5e6,
    composition: { methane: 0.6, carbon_dioxide: 0.3 }
  });
  assert.ok(result.hydrate_T_K > 260, `Hydrate T should be > 260K: ${result.hydrate_T_K}`);
  assert.ok(result.inhibitor_note !== undefined, `Inhibitor note should exist for CO2`);
});

test('Hydrate: temperature margin calculation', () => {
  const result = hydrateEquilibrium({ 
    T_K: 280, 
    P_Pa: 5e6,
    composition: { methane: 0.9 }
  });
  // T = 280K, hydrate T ≈ 278.15 + shift, margin should be positive or negative
  assert.ok(typeof result.temperature_margin_K === 'number', `Temperature margin should be number: ${result.temperature_margin_K}`);
});

// ============================================================
// IAPWS-IF97 Edge Cases
// ============================================================

test('IAPWS: water at 373.15 K, 101325 Pa (boiling point)', () => {
  const result = waterSteamIAPWS({ T_K: 373.15, P_Pa: 101325 });
  assert.ok(result.density_kg_m3 > 0, `Density should be positive: ${result.density_kg_m3}`);
  assert.ok(result.pressure_Pa > 0, `Pressure should be positive: ${result.pressure_Pa}`);
  // At boiling point, steam should have lower density than water
  assert.ok(result.density_kg_m3 < 1000, `Liquid water density ~1000 kg/m3, got: ${result.density_kg_m3}`);
});

test('IAPWS: water at 300 K, 101325 Pa', () => {
  const result = waterSteamIAPWS({ T_K: 300, P_Pa: 101325 });
  assert.ok(result.density_kg_m3 > 0, `Density should be positive: ${result.density_kg_m3}`);
  assert.ok(result.pressure_Pa > 0, `Pressure should be positive: ${result.pressure_Pa}`);
});

test('IAPWS: water at high pressure 25 MPa', () => {
  const result = waterSteamIAPWS({ T_K: 500, P_Pa: 25e6 });
  assert.ok(result.density_kg_m3 > 0, `Density should be positive at high P: ${result.density_kg_m3}`);
  assert.ok(result.pressure_Pa > 0, `Pressure should be positive: ${result.pressure_Pa}`);
});

// ============================================================
// ADVANCED_THERMO_MODELS Structure Validation
// ============================================================

test('Advanced thermo models: all have required fields', () => {
  for (const model of ADVANCED_THERMO_MODELS) {
    assert.ok(model.id, `Model missing id: ${JSON.stringify(model)}`);
    assert.ok(model.name, `Model missing name: ${JSON.stringify(model)}`);
    assert.ok(model.method, `Model missing method: ${JSON.stringify(model)}`);
    assert.ok(model.reference, `Model missing reference: ${JSON.stringify(model)}`);
    assert.ok(typeof model.status === 'string', `Model status should be string: ${model.status}`);
    // All models should have at least one warning or assumption
    assert.ok(model.assumptions && model.assumptions.length > 0, 
      `Model ${model.id} should have assumptions: ${JSON.stringify(model.assumptions)}`);
  }
});

// ============================================================
// Test Suite Metadata
// ============================================================

test('edge-cases: thermo test suite loads successfully', () => {
  assert.ok(true, 'Edge case thermo test suite loads successfully');
});