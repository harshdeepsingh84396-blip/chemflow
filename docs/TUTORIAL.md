# ChemFlow Studio — Tutorial & Teaching Guide

A hands-on walkthrough of ChemFlow's core capabilities, designed for students,
trainees, and engineers evaluating the platform.

---

## 1. Your First Simulation: Vapor Pressure

The simplest entry point is thermodynamics. ChemFlow ships 42 pure components
with DIPPR/Antoine-style vapor pressure correlations, including full cryogenic
support (nitrogen, oxygen, argon, neon, helium, hydrogen, LNG species).

```js
import { psatPaCryogenic, latentHeatKjPerKg, gasCpJ } from './src/thermo.mjs';

// Saturation pressure of water at 300 K → ~3529 Pa (NIST: 3528.9 Pa)
psatPaCryogenic('water', 300);

// Latent heat at the normal boiling point → ~2257 kJ/kg (DIPPR: 2256.5)
latentHeatKjPerKg('water', 373.15);

// Ideal-gas heat capacity of N2 at 300 K → ~29.12 J/mol/K (DIPPR fit)
gasCpJ('nitrogen', 300);
```

Every published benchmark lives in `tests/validation-nist.test.mjs` — run it
whenever you change a correlation:

```
node --test tests/validation-nist.test.mjs
```

---

## 2. Choosing an Equation of State

ChemFlow provides several EOS options; pick by fluid type and condition:

| EOS | Class | Best for |
|-----|-------|----------|
| Peng–Robinson | `PengRobinsonEOS` | Vapor–liquid equilibria, hydrocarbons, near-critical |
| Soave–Redlich–Kwong | `SoaveRK_EOS` | General VLE, lighter gases |
| NRTL + Redlich–Kwong | `NRTL_RK_EOS` | Non-ideal liquid mixtures (alcohols, water–hydrocarbon) |
| Activity models | `WilsonActivity`, `UNIQUACActivity` | Liquid-phase non-ideality without an EOS |

Rule of thumb: **non-ideal liquid mixture → NRTL; hydrocarbon VLE → PR;
cryogenic supercritical → PR with low-T parameters.**

```js
import { selectEOS, PengRobinsonEOS } from './src/thermo.mjs';
const z = selectEOS('PR');           // pick by name
const pr = new PengRobinsonEOS();
// pr.solve(T, P, composition) → Z factor, densities, fugacities
```

---

## 3. Working with Mixtures: Rachford–Rice

Flash calculations use the Rachford–Rice equation for K-value iteration:

```js
import { rachfordRice } from './src/thermo.mjs';
// Solve for vapor fraction given z (feed), K (K-values)
```

Binary interaction parameters (`binaryInteractionParameter(i, j)`) are
temperature-aware for the NRTL–RK combination, so separation calculations
track how non-ideality shifts with T.

---

## 4. Cryogenic Engineering

Low-temperature support is a first-class feature (a differentiator vs. many
open-source tools):

- Vapor pressure correlations valid down to ~70 K (N2, O2, Ar)
- Joule–Thomson coefficient: `jouleThomsonKPerPa(T, P, composition)`
- Inversion curve: `inversionTemperatureK(P)` — where JT cooling flips to
  heating, critical for compressor/cooler design

```js
import { jouleThomsonKPerPa, inversionTemperatureK } from './src/thermo.mjs';
// Is the gas cooling or heating across this valve?
const muJT = jouleThomsonKPerPa(T, P, comp);
// muJT > 0 → cooling (desired for refrigeration)
```

---

## 5. Adding a New Component

1. Open `src/thermo.mjs`
2. Add a row to the component table with: molecular weight, Antoine/DIPPR
   coefficients (A, B, C), critical properties (Tc, Pc, ω), and normal boiling
   point
3. Extend the component-count assertion in `tests/chemflow.test.mjs`
4. Run all three suites:

```
node --test tests/chemflow.test.mjs
node --test tests/property_based_tests.mjs
node --test tests/validation-nist.test.mjs

The property suite verifies positivity, monotonicity, and range sanity for
*every* component automatically — no per-component test writing needed.

---

## 6. Test Philosophy (how to trust the numbers)

ChemFlow uses three test layers:

1. **Baseline unit tests** (`chemflow.test.mjs`, 55 tests) — API contracts,
   edge cases, export integrity.
2. **Property-based tests** (`property_based_tests.mjs`, 34 tests) — invariants
   that must hold for *all* inputs: Psat > 0, activity coefficients in (0, 10),
   ASME thickness positive, PID stability, NPV finiteness, valid enum returns.
3. **Reference-data validation** (`validation-nist.test.mjs`, 10 tests) — NIST
   and DIPPR literature values within 2–3% tolerance.

If you add a feature, ask: *what property should always be true?* That becomes
test #2 material; *what literature value does it reproduce?* → test #3.

---

## 7. Positioning vs. Aspen Plus

| Dimension | ChemFlow | Aspen Plus |
|-----------|----------|------------|
| License/cost | Free, open, scriptable | Commercial, five-figure annual |
| Startup | Milliseconds, no license server | Minutes, license checks |
| Property library | 42 components, transparent correlations | 3000+ components, private databanks |
| Unit models | Core set (flash, columns, HX, pumps…) | Hundreds, rigorous internals |
| Auditability | Every equation visible in source | Largely closed |
| Best for | Teaching, research, rapid prototyping, embedded/OEM | Full-plant design, licensed production |

**Strategy:** ChemFlow owns niches where transparency, cost, and embeddability
beat raw library breadth — education, reproducible research, CI-embedded
surrogate models, and rapid scoping before committing to an Aspen license.

---

## 8. Running the Full Test Matrix

```powershell
node --test tests/chemflow.test.mjs              # 55 baseline
node --test tests/property_based_tests.mjs       # 34 property
node --test tests/validation-nist.test.mjs       # 10 NIST/DIPPR
node --test tests/enhancements-v12.test.mjs      # 21 v12 (HX, FUG, valves, reactors, compressors)
node --test tests/enhancements-v13.test.mjs      # 16 v13 (safety, psychrometrics, sensitivity)
node --test tests/enhancements-v14.test.mjs      # 19 v14 (cost, ODE, MT design)
```

Or simply `npm test` (runs all six).

CI (`.github/workflows/ci.yml`) runs all six on Ubuntu + Windows ×
Node 18/20/22, plus a syntax check over every source module.

---

## 9. v12 Engineering Modules

Four new first-class design modules (see `src/plugins/units/`):

| Module | Key functions | Standards / method |
|--------|--------------|--------------------|
| `heat_exchanger.mjs` | `lmtd`, `correctionFactor_1_2`, `sizeHeatExchanger`, `ntuRequired` | LMTD + 1-2 shell F-factor, ε-NTU |
| `distillation_shortcut.mjs` | `fenske`, `underwood`, `gilliland`, `shortcutColumn` | Fenske–Underwood–Gilliland (Molokanov fit) |
| `valve_sizing.mjs` | `sizeLiquidCv`, `sizeGasCv`, `selectValveCv` | ISA 75.01 liquid/gas Cv, choked-flow detection |
| `reactor.mjs` | `cstrVolume`, `pfrVolume`, `arrhenius` | Isothermal CSTR/PFR power-law sizing |
| `compressor.mjs` (added) | `isentropicCompression`, `multistageCompression` | Isentropic head/power, equal-ratio staging |

Example — size a condenser:

```js
import { sizeHeatExchanger } from './src/plugins/units/heat_exchanger.mjs';
sizeHeatExchanger({
  duty_W: 500_000, U_W_m2K: 500,
  Thi: 150, Tho: 100, Tci: 30, Tco: 70
}); // → { area_m2: ..., lmtd_K: ..., F: 1, n_shells_hint: 1 }
```

Example — size a CSTR vs PFR:

```js
import { sizeReactors } from './src/plugins/units/reactor.mjs';
sizeReactors({ v0_m3_s: 1, C_A0_mol_m3: 50, X: 0.8, k: 0.1, n: 1 });
// → { V_cstr_m3, V_pfr_m3, PFR_over_CSTR } (PFR always smaller, positive order)
```

---

## 10. v13 Safety, Utilities & Analysis Modules

| Module | Key functions | Standard / method |
|--------|--------------|--------------------|
| `safety/relief_sizing.mjs` | `sizeReliefLiquid`, `sizeReliefVapor`, `gasCoefficientC`, `selectOrifice` | API 520 Part I; C=356 @ k=1.4, 315 conservative; API D–K orifice designations |
| `units/psychrometrics.mjs` | `psychroState`, `wetBulbC`, `mixStreams`, `coolingTowerDuty` | Tetens saturation, adiabatic-saturation wet bulb, stream mixing, tower approach/range |
| `optimize/sensitivity.mjs` | `oneAtATime`, `factorial`, `responseSurface`, `morrisScreening` | Aspen-style OAT tornado, 2^k factorial, least-squares response surface (R²), Morris μ* screening |

Example — size a relief valve:

```js
import { sizeReliefVapor, selectOrifice } from './src/plugins/safety/relief_sizing.mjs';
const a = sizeReliefVapor({ W_lb_hr: 1000, T_R: 560, P1_psia: 150, M_lb_mol: 28.97, k: 1.4 });
selectOrifice(a.A_in2); // → { designation: 'D', ... }
```

Example — rank input influence before committing to a full DOE:

```js
import { oneAtATime } from './src/plugins/optimize/sensitivity.mjs';
oneAtATime({ model: (x) => ..., base: {...}, ranges: { T: [300, 400], P: [1, 10] } });
// → tornado sorted by max |Δ%|
```

---

## 11. v14 Equipment Costing, ODE Dynamics, Distillation Design

| Module | Key functions | Standards / method |
|--------|--------------|--------------------|
| `src/plugins/economics/equipment_cost.mjs` | `purchasedCost`, `bareModuleCost`, `estimateEquipmentCost`, `langFactorTotal` | Turton CAPCOST (log₁₀ Cp correlations), CEPCI escalation (base 397), Lang factor plant total (f ∈ 3–6) |
| `src/plugins/optimize/ode_solver.mjs` | `euler`, `rk4`, `rk4Adaptive`, `solveIVP`, `dynamicCSTR` | Euler / RK4 / adaptive Richardson error control; physical-bounds CSTR test problem |
| `src/plugins/units/mccabe_thiele.mjs` | `equilibriumY/X`, `operatingLines`, `stepOffStages`, `feedQuality`, `plotData` | Binary distillation graphical design (McCabe–Thiele), equilibrium constant α, R_min vs Underwood cross-check, graphical plot data |

### Equipment cost hand checks (verified against Turton *Analysis, Synthesis and Design of Chemical Processes* 2nd ed.)
| Equipment | Capacity | Published log₁₀(Cp) formula | Expected Cp |
|-----------|----------|-----------------------------|-------------|
| Vertical vessel | 10 m³ | 3.4974 + 0.4485·1 + 0.1074·1 = 4.0533 | ≈ 11,305 |
| Floating-head HX | 100 m² | 4.8306 − 0.8509·2 + 0.3187·4 = 4.4036 | ≈ 25,327 |
| Carbon-steel ambient vessel | — | F_BM = 2.25 + 1.82·1·1 = 4.07 | C_BM = 4070 |

### ODE solver benchmarks
- RK4 vs exp: err < 1e-6 at t=2; RK4 beats Euler at same step count
- Harmonic oscillator: energy drift < 1e-3 over 10π with 4000 steps
- Adaptive solver: meets tol 1e-9 with < 5000 steps; RK4 < Euler < 1e-5
- CSTR: concentrations stay positive (CA ∈ [0,1], T ∈ [250,500]) over 5 time units

### McCabe–Thiele cross-method validation
- MT R_min (1.186) matches Underwood's equation for benzene–toluene (α=2.4, x_D=0.95, x_F=0.5, q=1) — two independent methods agree within 0.02

### Test matrix: `tests/enhancements-v14.test.mjs` — 19 tests
| Area | Tests |
|------|-------|
| Equipment cost | published-Cp vessel/HX, F_BM=4.07, material/pressure factors, CEPCI doubling, economies-of-scale, Lang-factor bounds |
| ODE solvers | RK4 vs exp, RK4<Euler, harmonic energy, adaptive tol+steps, CSTR physical, solveIVP dispatch |
| McCabe-Thiele | equilibrium+round-trip, R_min≡Underwood, feasible stages (5–30), stages monotone vs R, feed quality q=1.256, plotData curve counts |

Orchestration: full 6-suite regression 155/155; package 14.0.0; CI has 6 test steps (added v14).