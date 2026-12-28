// ChemFlow Studio v10 - Tutorial Examples
// Tutorial examples for all capabilities

export const tutorial_examples = {
  version: '10.0.0',

  // Thermodynamics tutorials
  thermodynamics: [
    {
      title: 'Basic Psat calculation',
      description: 'Calculate saturation pressure for a component',
      code: `
import { psat } from '../src/plugins/thermo/psat_cryogenic.mjs';

// Calculate Psat for water at 373.15 K (100°C)
const p = psat('water', 373.15);
console.log(`Psat water at 373.15 K: ${p} Pa`);
// Expected: ~101325 Pa (1 atm)

// Calculate Psat for methane at 150 K
const pMeth = psat('methane', 150);
console.log(`Psat methane at 150 K: ${pMeth} Pa`);
// Expected: far below critical pressure
      `,
      expected_output: 'Psat water at 373.15 K: 101325 Pa\nPsat methane at 150 K: some value Pa'
    },
    {
      title: 'UNIFAC activity coefficient',
      description: 'Calculate activity coefficients using UNIFAC method',
      code: `
import { activity_unified } from '../src/plugins/thermo/activity_unified.mjs';

// Calculate activity coefficient for water using UNIFAC
const a_NRTL = activity_unified('water', 300, 'NRTL');
console.log(`UNIFAC activity coefficient for water at 300 K: ${a_NRTL}`);

// Calculate activity coefficient for ethanol using NRTL
const a_UNIFAC = activity_unified('ethanol', 300, 'UNIFAC');
console.log(`NRTL activity coefficient for ethanol at 300 K: ${a_UNIFAC}`);
      `,
      expected_output: 'Activity coefficients as numbers > 0'
    }
  ],

  // Unit operations tutorials
  unit_operations: [
    {
      title: 'Heater simulation',
      description: 'Simulate a heater raising temperature',
      code: `
import { Heater } from '../src/src/units.mjs';

// Create a heater
const h = new Heater('H1');

// Heat 10 kg/s water from 300 K to ~310 K (10 K rise)
const result = h.solve({ m_dot: 10, T: 300, P: 2, composition: { water: 1 } }, 418.0);

console.log('Heater results:');
console.log(`  Status: ${result.status}`);
console.log(`  Outlet Temperature: ${result.outletTemperature.toFixed(2)} K`);
console.log(`  Solved: ${h.solved}`);
// Expected: status=success, Tout≈310 K
      `,
      expected_output: 'Status: success\nOutlet Temperature: 310.00 K\nSolved: true'
    },
    {
      title: 'Distillation column',
      description: 'Simulate a simple distillation column',
      code: `
import { DistillationColumn } from '../src/plugins/units/distillation.mjs';

// Create a 10-stage distillation column
const col = new DistillationColumn({ stages: 10 });

// Simulate with water/ethanol mixture
const result = col.simulate({
  feed_composition: 0.5,   // 50% ethanol
  top_composition: 0.999,   // 99.9% ethanol at top
  bottom_composition: 0.001 // 0.1% ethanol at bottom
});

console.log('Distillation results:');
console.log(`  Convergence: ${result.convergence}`);
console.log(`  Outlet Temperature: ${result.outletTemperature.toFixed(2)} K`);
console.log(`  Ethanol in distillate: ${result.distillate.composition.ethanol.toFixed(3)}`);
      `,
      expected_output: 'Convergence: converged\nOutlet Temperature: ~350-380 K\nEthanol in distillate: >0.5'
    }
  ],

  // Economics tutorials
  economics: [
    {
      title: 'Economic Evaluator basic usage',
      description: 'Create evaluator and calculate NPV',
      code: `
import { EconomicEvaluator } from '../src/plugins/economics/baseline.mjs';

// Create economic evaluator
const e = new EconomicEvaluator({ projectLife: 10, discountRate: 0.1 });

// Add CAPEX
e.addYearlyCAPEX('Equipment', 500000, 0);
e.addYearlyCAPEX('Installation', 200000, 0);

// Add yearly revenue and OPEX
for (let y = 1; y <= 10; y++) {
  e.addYearlyRevenue('Product', 150000, y);
  e.addYearlyOPEX('Utilities', 30000, y);
}

// Calculate NPV
const npv_result = e.calculateDynamicNPV();
console.log('Economic Results:');
console.log(`  NPV: $${npv_result.npv.toLocaleString()}`);
console.log(`  IRR: ${npv_result.irr * 100.toFixed(2)}%`);
console.log(`  Payback Year: ${npv_result.paybackYear}`);
// Expected: NPV value, IRR percentage, payback year
      `,
      expected_output: 'Economic Results with calculated NPV, IRR, payback'
    }
  ],

  // Heat Integration tutorials
  heat_integration: [
    {
      title: 'Pinch analysis',
      description: 'Perform pinch analysis on process units',
      code: `
import { runPinchAnalysisFromUnits, buildDemoPlant } from '../src/src/hen.mjs';

// Build demo plant
const { units } = buildDemoPlant();

// Run pinch analysis with deltaT_min = 10°C
const r = runPinchAnalysisFromUnits(units, 10);

console.log('Pinch Analysis Results:');
console.log(`  Min Hot Utility: ${r.utilities.minHotUtility.toFixed(2)} kW`);
console.log(`  Min Cold Utility: ${r.utilities.minColdUtility.toFixed(2)} kW`);
console.log(`  TAC: $${r.tac.toLocaleString()}/year`);
console.log(`  Pinch T: ${r.touch.Pinch_T_pinch}°C`);
console.log(`  Number of matches: ${r.matches.length}`);
// Expected: utility targets, TAC, pinch point, matches
      `,
      expected_output: 'Pinch analysis results with utility targets and matches'
    }
  ],

  // Regulatory tutorials
  regulatory: [
    {
      title: 'ASME minimum thickness',
      description: 'Calculate minimum vessel thickness per ASME VIII',
      code: `
import { calculateMinimumThickness } from '../src/plugins/compliance/asme_v8.mjs';

// Calculate minimum thickness for a pressure vessel
const result = calculateMinimumThickness({
  internalPressure: 10e5,      // 10 bar in Pa
  allowableStress: 150e6,      // 150 MPa
  innerDiameter: 1.0,          // 1 m diameter
  jointEfficiency: 0.85
});

console.log('ASME VIII Results:');
console.log(`  Minimum thickness: ${result.minimumThickness.toFixed(4)} m`);
console.log(`  Required thickness with corrosion allowance: ${result.required_thickness_with_allowance.toFixed(4)} m`);
console.log(`  Standard thickness (rounded): ${result.standard_thickness.toFixed(3)} m`);
console.log(`  Compliance: ${result.compliance}`);
// Expected: thickness in meters, compliance status
      `,
      expected_output: 'Thickness values and compliance status'
    }
  ],

  // Optimization tutorials
  optimization: [
    {
      title: 'Minimize 1D function',
      description: 'Find minimum of a quadratic function',
      code: `
import { minimize1D } from '../src/src/optimize.mjs';

// Minimize f(x) = x^2 - 4x + 4 = (x-2)^2
// Minimum at x = 2, f(2) = 0
const result = minimize1D((x) => x * x - 4 * x + 4, -10, 10);

console.log('Optimization Results:');
console.log(`  Optimal x: ${result.x.toFixed(6)}`);
console.log(`  Minimum value: ${result.f.toFixed(6)}`);
console.log(`  Successful: ${result.success}`);
// Expected: x ≈ 2, f ≈ 0
      `,
      expected_output: 'Optimal x ≈ 2, minimum value ≈ 0'
    }
  ],

  // Multi-phase tutorials
  multi_phase: [
    {
      title: 'Flash drum simulation',
      description: 'Simulate a flash drum separator',
      code: `
import { FlashDrum } from '../src/plugins/units/flash.mjs';

// Create a flash drum at 373.15 K and 1 bar
const flash = new FlashDrum({
  temperature: 373.15,
  pressure: 1.0,
  z_feed: [1.0],       // Single component (water)
  q_feed: 1.0          // Saturated liquid
});

const results = flash.simulate();

console.log('Flash Drum Results:');
console.log(`  Convergence: ${results.convergence}`);
console.log(`  Vapor fraction: ${results.vapor_fraction.toFixed(3)}`);
console.log(`  Vapor composition: ${results.vapor_composition}`);
console.log(`  Liquid composition: ${results.liquid_composition}`);
// Expected: vapor fraction between 0 and 1 for single component at boil point
      `,
      expected_output: 'Vapor fraction ≈ 1.0 at boiling point for single component'
    }
  ],

  // Control tutorials
  control: [
    {
      title: 'PID controller',
      description: 'Use PID controller for process control',
      code: `
import { PID_Controller } from '../src/plugins/control/control.mjs';

// Create PID controller with gains
const pid = new PID_Controller(2.0, 0.5, 0.1, 100); // Kp=2, Ki=0.5, Kd=0.1, setpoint=100

// Simulate control updates
const iterations = 20;
for (let i = 0; i < iterations; i++) {
  const pv = 100 + (Math.random() - 0.5) * 20; // Process variable with noise
  const output = pid.update(pv, 1.0); // 1 second time step
  console.log(`  PV: ${pv.toFixed(1)}, PID Output: ${output.toFixed(2)}`);
}
console.log('Final setpoint maintained at 100 K');
// Expected: PID controller maintains setpoint despite disturbances
      `,
      expected_output: 'PID outputs maintaining setpoint against noise'
    }
  ]
};

export default tutorial_examples;