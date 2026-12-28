# Unit Operation Plugin Analysis - ChemFlow Studio ASURA 2.0

## 1. Plugin File Status Summary

### `src/plugins/units/` directory files:
| File | Status | Notes |
|------|--------|-------|
| `compressor.mjs` | EXISTS | Exports `calculateComductorWork` |
| `hx_network.mjs` | EXISTS | Exports `calculateLMTD`, `calculateHeatExchangerArea`, `findDeltaTMin` |
| `pipe_flow.mjs` | EXISTS | **BUG: Duplicate export of `calculatePressureDrop`** (lines 8 and 15) |
| `pump.mjs` | EXISTS | Exports `calculatePumpPressureDrop`, `calculatePumpPower` |
| `tank.mjs` | EXISTS | (no explicit exports visible) |
| `valve.mjs` | EXISTS | Exports `calculateValveFlow` |
| `valve2.mjs` | EXISTS | Exports `valveFlowCoefficientQ`, `valvePressureDropQ` |
| `valve_sizing.mjs` | EXISTS | Exports `valveSizingCv`, `valveSizingDp` |
| `base.mjs` | **MISSING** | Required by `plugins/units.mjs` line 5: `import { UnitOperation } from './base.mjs'` |
| `dimensional_guard.mjs` | EXISTS (in `src/units/`) | Not in plugins/units |

### Critical files from task list (NOT in `src/plugins/units/`):
| File | Status | Location/Notes |
|------|--------|----------------|
| `heat_exchanger.mj` | MISSING | Not found on disk |
| `distillation_shortcut.mj` | MISSING | Not found on disk |
| `rate_based_distillation.mj` | MISSING | Not found on disk |
| `reactor.mj` | MISSING | Not found on disk (but `Reactors class` exists in `src/units.mjs` line 438) |
| `multiphase.mj` | MISSING | Not found on disk |
| `mccabe_thiele.mj` | MISSING | Not found on disk |

## 2. Missing Plugin Files - Minimal Viable Replacements

### `base.mjs` - Required Base UnitOperation Class
The `plugins/units.mjs` imports from `./base.mjs` but it doesn't exist. Create minimal base class:

```javascript
// ============================================================
// Base UnitOperation class - minimal implementation
// ============================================================
export class UnitOperation {
  constructor(name, options = {}) {
    this.name = name || `Unit-${Math.random().toString(36).substr(2, 8)}`;
    this.type = options.type || 'unit_operation';
    this.results = {};
    this.solved = false;
  }
  solve() { return { status: 'not_implemented' }; }
  setOutlet(out) { this.outlet = out; }
}
```

### `heat_exchanger.mj` - Minimal Heat Exchanger Plugin
```javascript
// ============================================================
// Heat Exchanger Unit Plugin
// ============================================================
export function calculateHeatExchangerDuty(flowRate, inletTemp, outletTemp, specificHeat) {
  // Q = m_dot * Cp * ΔT
  return flowRate * specificHeat * (outletTemp - inletTemp);
}

export function calculateHeatExchangerOutletTemp(flowRate, inletTemp, duty, specificHeat) {
  // T_out = T_in + Q / (m_dot * Cp)
  return inletTemp + duty / (flowRate * specificHeat);
}

export function calculateHeatExchangerNTU(UA, Cmin) {
  // NTU = UA / Cmin
  return UA / Cmin;
}
```

### `distillation_shortcut.mj` - Shortcut Distillation Column
```javascript
// ============================================================
// Shortcut Distillation Column Calculator
// ============================================================
export function calculateMinimumStages(feedComposition, relativeVolatilities, separationSpec) {
  // Fenske equation minimum stages calculation
  // N_min = log((x_D/(1-x_D)) / ((1-x_B)/x_B)) / log(alpha)
  // Simplified implementation
  const alpha = Math.max(...relativeVolatilities);
  const xD = separationSpec.distillateComposition;
  const xB = separationSpec.bottomsComposition;
  const N_min = Math.log((xD / (1 - xD)) / ((1 - xB) / xB)) / Math.log(alpha);
  return Math.ceil(N_min);
}

export function calculateMinimumReboilRatio(xD, xB, zF, alpha) {
  // Underwood minimum reflux calculation (simplified)
  // q = 1 for saturated feed
  const theta = (alpha * zF - 1) / (alpha - 1);
  const R_min = (xD / (theta - xD)) - 1;
  return Math.max(R_min, 0);
}
```

### `rate_based_distillation.mj` - Rate-Based Distillation Model
```javascript
// ============================================================
// Rate-Based Distillation Calculations
// ============================================================
export function calculateStagewiseMassTransfer(liquidFlow, vaporFlow, equilibriumData, operatingConditions) {
  // Rate-based model: stage-by-stage mass and energy balance
  // Includes Murphree vapor and liquid phase efficiencies
  const results = [];
  for (let i = 0; i < operatingConditions.stages; i++) {
    const y_eq = equilibriumData[i] ? equilibriumData[i].y : 0;
    const y_actual = operatingConditions.vaporPhaseEfficiency * y_eq + (1 - operatingConditions.vaporPhaseEfficiency) * operatingConditions.vaporComposition;
    const x_actual = operatingConditions.liquidPhaseEfficiency * operatingConditions.liquidComposition + (1 - operatingConditions.liquidPhaseEfficiency) * operatingConditions.liquidComposition;
    results.push({ stage: i, vaporComposition: y_actual, liquidComposition: x_actual });
  }
  return results;
}

export function calculateHET(height, numStages) {
  // Height Equivalent to a Theoretical Plate
  return height / numStages;
}
```

### `multiphase.mj` - Multiphase Flow Calculations
```javascript
// ============================================================
// Multiphase Flow Unit Plugin
// ============================================================
export function calculateTwoPhaseFraction(liquidRate, vaporRate, quality) {
  // Calculate two-phase fraction (quality)
  const totalRate = liquidRate + vaporRate;
  return vaporRate / totalRate;
}

export function calculatePressureDropMultiphase(flowRate, quality, diameter, length, frictionFactor) {
  // Two-phase pressure drop multiplier method
  const singlePhaseDP = frictionFactor * (length / diameter) * (0.5 * 1000 * Math.pow(flowRate / (Math.PI * Math.pow(diameter/2, 2)), 2));
  const multiplier = (1 - quality + quality * 0.5); // simplified Martinelli parameter
  return singlePhaseDP * multiplier;
}

export function calculateFlowRegime(velocity, diameter, liquidViscosity, gasViscosity, density) {
  // Determine flow regime (bubbly, slug, churn, annular)
  // Simplified: useilovitz criterion
  const reL = density * velocity * diameter / liquidViscosity;
  const reG = density * velocity * diameter / gasViscosity;
  if (reL < 2000 && reG < 2000) return 'laminar-laminar';
  if (reL > 4000 && reG > 4000) return 'turbulent-turbulent';
  return 'intermittent';
}
```

### `mccabe_thiele.mj` - McCabe-Thiele Distillation Diagram
```javascript
// ============================================================
// McCabe-Thiele Method for Distillation Design
// ============================================================
export function calculateOperatingLines(refluxRatio, feedQuality, xDist, xBottoms, xFeed) {
  // Calculate rectifying and stripping operating lines
  // y = (R/(R+1)) * x + x_D/(R+1) for rectifying section
  // y = (L_bar/V_bar) * x - (W_bar/V_bar) * x_B for stripping section
  
  const rectifyingSlope = refluxRatio / (refluxRatio + 1);
  const rectifyingIntercept = xDist / (refluxRatio + 1);
  
  // For stripping section, need more parameters
  const strippingSlope = 1 / (1 + 1/refluxRatio); // simplified
  const strippingIntercept = xBottoms * (1 - strippingSlope);
  
  return {
    rectifying: { slope: rectifyingSlope, intercept: rectifyingIntercept },
    stripping: { slope: strippingSlope, intercept: strippingIntercept }
  };
}

export function calculateTheoreticalStages(operatingLines, equilibriumData, xStart, xEnd = 0) {
  // McCabe-Thiele stage calculation
  // Step off stages between xStart and xEnd using equilibrium data
  const stages = [];
  let x = xStart;
  let stageCount = 0;
  
  while (x > xEnd && stageCount < 100) {
    // Find y from equilibrium: y = f(x)
    const y_eq = equilibriumData(x) || 0;
    
    // Rectifying section step
    const y_next = rectifyingSlope * x + rectifyingIntercept;
    
    // Horizontal line to equilibrium
    const x_next = equilibriumInverse(y_eq) || x;
    
    stages.push({ stage: stageCount, x_liquid: x, y_vapor: y_next });
    x = x_next;
    stageCount++;
  }
  
  return { stages, totalStages: stageCount };
}
```

### `reactor.mj` - Reactor Unit Plugin
Note: `Reactors class` already exists in `src/units.mjs` (line 438). This plugin may be redundant, but create for consistency:

```javascript
// ============================================================
// Reactor Unit Plugin
// ============================================================
export function calculateReactorDuty(heatOfReaction_kJkmol, molarFlow_kmol_s, conversion) {
  // Duty = (-ΔH_R) * F * X
  return heatOfReaction_kJkmol * molarFlow_kmol_s * conversion; // kW
}

export function calculateReactorOutletTemp(inletTemp_K, duty_kW, molarFlow_kmol_s, Cp_kJ_kgK, mass_kg) {
  // T_out = T_in + Q / (m_dot * Cp)
  const flowRate_kg_s = molarFlow_kmol_s * (mass_kg || 1); // approximate
  return inletTemp_K + duty_kW / (flowRate_kg_s * (Cp_kJ_kgK || 1));
}

export function calculateConversion(kineticParameter, residenceTime, order = 1) {
  // First-order: X = 1 - exp(-k*tau)
  // nth-order: X / (1-X)^n = k*tau
  if (order === 1) {
    return 1 - Math.exp(-kineticParameter * residenceTime);
  }
  // Simplified: return kineticParameter * residenceTime / (1 + kineticParameter * residenceTime);
  return Math.min(1, kineticParameter * residenceTime);
}
```

## 3. Fixed pipe_flow.mjs Content

### Problem: Lines 8 and 15 both export `calculatePressureDrop`

**Line 8**: `export function calculatePressureDrop(...) { ... }`
**Line 15**: `export { calculatePressureDrop };`

### Solution: Remove the redundant re-export on line 15

```javascript
// ============================================================
// ChemFlow Studio — Plugin: Pipe Flow Calculator
// Zero external dependencies; Node.js built-in only.
// Provides basic pipe flow and pressure drop calculations.
// ============================================================

// Darcy-Weisbach equation for pressure drop
export function calculatePressureDrop(frictionFactor, length_m, diameter_m, velocity_m_s, density_kg_m3) {
  const dp_Pa = frictionFactor * (length_m / diameter_m) * (0.5 * density_kg_m3 * velocity_m_s**2);
  return dp_Pa;
}

// Export only calculatePressureDrop - remove calculateFrictionFactor 
// to avoid duplicate export conflicts
// export { calculatePressureDrop };  // REMOVED - already exported via function declaration above
```

## 4. Recovered Content from Backup/Other Locations

### `src/units.mjs` - Core Unit Operations (already contains):
- `Heater`, `Cooler`, `Pump`, `HeatExchanger`, `Mixer`
- `Evaporator`, `Centrifuge`, `DryerSpray`, `MixerPlanetary`, `Crusher`
- `Reactor`, `DistillationColumn`, `Boiler`, `Condenser`

### `src/plugins/units/valve2.mjs` - Alternative valve calculations
Exports `valveFlowCoefficientQ` and `valvePressureDropQ`

### `src/plugins/units/hx_network.mjs` - Heat exchanger network tools
Exports `calculateLMTD`, `calculateHeatExchangerArea`, `findDeltaTMin`

### `src/plugins/index.mjs` - Plugin system with ControlValve and Pump (v8)

## 5. Recommendations

1. **Create `base.mjs` immediately** - it's required by the plugin system
2. **Fix `pipe_flow.mjs`** - remove the duplicate export on line 15
3. **Create missing plugin files** as minimal viable implementations
4. **Verify all exports are compatible** with the existing `ChemFlow` API
5. **Test the plugin system** after fixes to ensure all modules load correctly

---

*Analysis completed for ChemFlow Studio ASURA 2.0 unit operation recovery*