// ChemFlow Studio v10 - P9: Documentation & Usability
// Tutorials, API auto-ref, knowledge base

// Tutorial examples for all new capabilities
export const tutorial_examples = {
  version: '10.1.0',

  thermodynamic: [
    {
      title: 'EOS Selection and Calculation',
      description: 'Select and use different Equations of State',
      code: `
import { select_eos, list_components, psat } from '../src/plugins/thermo/eos_options.mjs';

// List available components
const components = list_components();
console.log('Available components:', components.slice(0, 5));

// Select an EOS model
const eos = select_eos('soave_r_k');
console.log('Selected EOS:', eos.name);

// Calculate Psat for water
const p = psat('water', 373.15);
console.log(`Psat water at 373.15K: ${p} Pa`);
// Expected: ~101325 Pa
      `,
      expected_output: 'Psat water at 373.15K: 101325 Pa'
    },
    {
      title: 'Expanded Component Database',
      description: 'Use the 50+ component property database',
      code: `
import { get_component_properties, list_components } from '../src/plugins/thermo/eos_options.mjs';

// Get properties for methane
const methane = get_component_properties('methane');
console.log('Methane critical properties:');
console.log(`  Tc: ${methane.Tc} K`);
console.log(`  Pc: ${methane.Pc.toExponential()} Pa`);
console.log(`  acentric_factor: ${methane.accentric_factor}`);
console.log(`  molar_mass: ${methane.molar_mass} g/mol`);

// List all components
const all_comps = list_components();
console.log(`Total components: ${all_comps.length}`);

// Get properties for water
const water = get_component_properties('water');
console.log('Water critical properties:');
console.log(`  Tc: ${water.Tc} K`);
console.log(`  Pc: ${water.Pc.toExponential()} Pa`);
      `,
      expected_output: 'Methane critical properties shown\nTotal components: 50+'
    }
  ],

  unit_operations: [
    {
      title: 'Crystallizer Evaporator',
      description: 'Simulate a crystallizer evaporator',
      code: `
import { EvaporatorCrystal } from '../src/plugins/units/unit_operations_expanded.mjs';

// Create a crystallizer evaporator
const feed = { water: 80, solid: 20 };  // 80% water, 20% solids
const crystallizer = new EvaporatorCrystal({
  feed_rate: 100,        // 100 kg/s total feed
  solid_content: 0.2,    // 20% solids in feed
  final_moisture: 0.01,  // 1% final moisture in product
  heating_steam_rate: 5  // 5 kg steam per kg water evaporated
});

// Initialize with feed conditions
crystallizer.initialize(feed, 350, 1.5e5);  // 350 K, 15 bar

// Run simulation
const result = crystallizer.solve(1.0);  // 1 second time step
console.log('Crystallizer Results:');
console.log(`  Status: ${result.status}`);
console.log(`  Water evaporated: ${result.water_evaporated.toFixed(2)} kg`);
console.log(`  Solid output: ${result.solid_output.toFixed(2)} kg`);
console.log(`  Steam required: ${result.steam_required.toFixed(2)} kg`);
console.log(`  Heat duty: ${result.heat_duty_kW.toFixed(2)} kW`);
console.log(`  Converged: ${result.convergence}`);
// Expected: Status success, water evaporated ~80 kg, steam ~400 kg
      `,
      expected_output: 'Status: success\nWater evaporated: ~80.00 kg\nSolid output: ~25.00 kg\nSteam required: ~400.00 kg\nHeat duty: ~94.44 kW\nConverged: converged'
    }
  ],

  economic: [
    {
      title: 'Stochastic NPV Analysis',
      description: 'Monte Carlo NPV with stochastic processes',
      code: `
import { StochasticProcess, RealOptions, DepreciationMethods, MultiCurrency } from 
  '../src/plugins/economics/economic_enhancement.mjs';

// Create stochastic process
const sp = new StochasticProcess();

// Generate GBM path for costs
const cost_path = sp.geometric_brownian_motion(1000000, 0.03, 0.15, 10, 252, 1/252);
console.log('Cost path (first 5 years):');
cost_path.slice(0, 5).forEach((c, i) => console.log(`  Year ${i}: $${c.toLocaleString()}`));

// Monte Carlo NPV analysis
const npv_result = sp.monte_carlo_npv(
  1000000,  // initial investment
  () => 200000,  // fixed annual revenue (simplified)
  { mu_cost: 0.03, sigma_cost: 0.15, mu_revenue: 0.05, sigma_revenue: 0.20 },
  1000,  // 1000 Monte Carlo paths
  10,    // 10 year project life
  0.1    // 10% discount rate
);

console.log('Monte Carlo NPV Results:');
console.log(`  Mean NPV: $${npv_result.mean_npv.toLocaleString()}`);
console.log(`  Std Dev NPV: $${npv_result.std_npv.toLocaleString()}`);
console.log(`  IRR: ${npv_result.mean_irr.toFixed(2)}%`);
console.log(`  90% Confidence Interval: [$${npv_result.npv_5th.toLocaleString()}, $${npv_result.npv_95th.toLocaleString()}]`);
console.log(`  Probability of positive NPV: ${((npv_result.npv_5th > 0) ? 'yes' : 'no')}`);
// Expected: Mean NPV, IRR, confidence interval
      `,
      expected_output: 'Mean NPV: $X,XXX,XXX\nStd Dev NPV: $X,XXX,XXX\nIRR: X.XX%\nConfidence interval'
    }
  ],

  control: [
    {
      title: 'Adaptive PID Control',
      description: 'Self-tuning PID controller',
      code: `
import { AdaptivePID } from '../src/plugins/control/control_expanded.mjs';

// Create adaptive PID controller
const pid = new AdaptivePID(2.0, 0.5, 0.1, 100, {
  adaptation_enabled: true,
  adaptation_rate: 0.01,
  error_history_length: 50
});

// Simulate control loop with disturbances
const setpoint = 100;
const iterations = 30;
console.log('Adaptive PID Control Simulation:');
for (let i = 0; i < iterations; i++) {
  // Add random disturbance to process variable
  const pv = setpoint + (Math.random() - 0.5) * 20;  // ±10 K disturbance
  const output = pid.update(pv, 1.0);  // 1 second time step;
  
  // Adapt gains every 10 iterations
  if (i % 10 === 0 && i > 0) {
    pid.adapt_gains(setpoint);
    console.log(`Iteration ${i}: adapted gains Kp=${pid.get_tuning().Kp.toFixed(3)}, Ki=${pid.get_tuning().Ki.toFixed(3)}, Kd=${pid.get_tuning().Kd.toFixed(3)}`);
  }
}
console.log('Final tuning parameters:');
console.log(pid.get_tuning());
// Expected: PID adapts gains to maintain setpoint despite disturbances
      `,
      expected_output: 'Iteration 10: adapted gains...\nIteration 20: adapted gains...\nIteration 30: adapted gains...\nFinal tuning parameters: Kp=X.XXX, Ki=X.XXX, Kd=X.XXX'
    }
  ]
};

// Default export
export default tutorial_examples;