# ChemFlow Studio v7 — API reference

## Public API (ESM – import from `src/index.mjs`)

All modules are pure Node.js built‑ins, zero runtime dependencies.

---

### `src/thermo.mjs`

| Symbol | Description | v6 compat |
|---|---|---|
| `PengRobinsonEOS` | Cubic EOS: `new PengRobinsonEOS(comp, T, P)` | — |
| `psatPa(n, T)` | Saturation pressure (Antoine + Lee‑Kesler fallback) | — |
| `latentHeatKjPerKg(n, T)` | Watson latent heat model | — |
| `mixtureMw(comp)` | Mixture molecular weight | — |
| `mixtureCpKjPerKgK(comp, T)` | Shomate Cp / K | — |
| `componentCpKjPerKg(n, T)` | Cp per kg of component | — |
| `gasCpJ(n, T)` | Ideal‑gas Cp (J/mol/K) | — |
| `listComponents()` | Return array of 20 component names | — |
| `solveCubic(a,b,c)` | Return real roots array | — |
| `rachfordRice(comp, T, P)` | Flash criterion: `{beta, x, y}` | — |

---

### `src/units.mjs`

| Symbol | Type | Description | v6 compat |
|---|---|---|---|
| `UnitOperation` | class | Base: `solve()`, `setOutlet()`, `results`, `solved`, `state` | — |
| `Heater` | class | `solve(feed, Q)` → raises T | `Heater` |
| `Cooler` | class | `solve(feed, Q)` → lowers T | `Cooler` |
| `Pump` | class | `solve(flow, dP, eff)` → shaft power | `Pump` |
| `HeatExchanger` | class | `solve(hot, cold)` → Q, outlet T | `HeatExchanger` |
| `Mixer` | class | `solve(feeds...)` → outlet T, composition | `Mixer` |
| `Reactor` | class | `solve(feed, conversion, ΔH)` → duty | `Reactor` |
| `DistillationColumn` | class | `solve(feed)` → Tb, distillate, bottoms | `DistillationColumn` |
| `Boiler` | class | `solve()` → steam duty | `Boiler` |
| `Condenser` | class | `solve(feed)` → cooling duty | `Condenser` |
| **v7 new** `Evaporator` | class | steam‑heated, MSZW model | — |
| **v7 new** `Centrifuge` | class | cake + filtrate + wash | — |
| **v7 new** `DryerSpray` | class | mass balance, heat utilization | — |
| **v7 new** `MixerPlanetary` | class | power ∼ Np·ρ·N³·D⁵, Re regime | — |
| **v7 new** `Crusher` | class | Bond energy, reduction ratio | — |

Helper symbols (import from `units.mjs` directly):
- `molecularWeightFromComposition(comp)` → MW of mixture
- `specificHeatCp(γ, MW)` → Cp per kg for gas

---

### `src/economics.mjs`

| Symbol | Description | v6 compat |
|---|---|---|
| `EconomicEvaluator` | class | **Full API** |
| **v6 API** (`addCAPEX`/`addOPEX`/`addRevenue`/`calculateNPV`) | year‑0‑CAPEX, observed OPEX/Revenue, single‑year discounting | ✓ |
| **v7 API** (`addYearlyCAPEX`/`addYearlyOPEX`/`addYearlyRevenue`) | year‑by‑year, projectLife, discountRate | ✓ |
| `calculateDynamicNPV()` | `{npv, paybackYear, projectLife, discountRate, taxRate, breakdown}` | — |
| `calculateIRR(guess)` | IRR as decimal (e.g. 0.18) | — |
| `calculatePayback()` | year when cumulative CF ≥ 0, or `null` | — |
| `setTaxRate(rate)` | sets corporate tax fraction | — |
| `getDepreciationSchedule(method)` | `'straight-line'` or `'macrs'` → array `{year, depreciation}` | ✓ |
| `calculateTaxShield()` | `depreciation × taxRate` total | — |
| `getCashFlowSummary()` | array per year: `{year, revenue, opex, capex, depreciation, tax, cashFlow, discountedCashFlow}` | — |
| `runDCFScenarioAnalysis()` | `{optimistic, base, pessimistic, weighted}` | — |
| `sensitivityAnalysis(tolerance)` | `{baseNPV, tolerance, npvUp, npvDown, swing}` | — |
| `generateReport()` | full report object | — |
| `calculateTAC(capitalCost, annualOperatingCost, projectLife, discountRate)` | `{crf, annualizedCapital, annualOperatingCost, tac}` | — |
| `calculateCO2eCost(co2eTonnes, carbonPricePerTonne)` | `{co2eTonnes, carbonPricePerTonne, cost, currency}` | — |

---

### `src/hen.mjs`

| Symbol | Description |
|---|---|
| `extractStreamsFromUnits(units, deltaT_min)` | `{hotStreams, coldStreams}` from unit results |
| `runPinchAnalysisFromUnits(units, deltaT_min, options?)` | Full pinch: `{deltaT_min, pinch, utilities, utilityCosts, utilityCO2e, utilityBreakdown, matches, capitalCost, tac, approximateCO2e, summary, cascade}` |
| `calculateFreshwaterMinimization(units)` | `{totalFreshWaterKg, totalFreshWaterTonne, totalEvaporationKg, totalEvaporationTonne, totalBlowdownKg, totalBlowdownTonne, breakdown, description}` |
| `calculateRecycleTargets(units)` | `{totalFreshWaterKg, totalEvaporationKg, estimatedRecycleKg, recyclePercentage, description}` |
| `calculateWaterCost(units, tariff?)` | `{freshWaterCost, dischargeCost, recycleSavings, totalWaterCost, potentialSavings, recommendation}` |
| `runCombinedAnalysis(units, deltaT_min, options?)` | `{hen, wen, integrated: {synergies, overallSavings: {waterSavingsPercentage, energySavingsPercentage}, carbonPrice}}` |
| `calculateFootprintFromUnits(units, options?)` | `{approximateCO2e, totalEnergyKW, carbonCost, water, breakdown}` |

---

### `src/optimize.mjs`

| Symbol | Description |
|---|---|
| `minimize1D(fn, lo, hi, iterations?)` | `{x, value}` golden‑section minimum |
| `maximize1D(fn, lo, hi, iterations?)` | `{x, value}` golden‑section maximum |
| `nelderMead(fn, x0, options?)` | `{x, value, iterations}` multi‑D simplex |
| `optimizeDeltaTmin(units, runPinch, lo, hi)` | `{deltaTmin, tac}` interior optimum |
| `optimizeMultiobjective(units, runPinch, options?)` | `{best, points}` Pareto scan (deltaTmin, tac, co2e, objective) |

---

### `src/plant.mjs`

| Symbol | Description |
|---|---|
| `equipmentCost(unit)` | `{unit, type, bareCost, installedCost}` Lang‑factor 2.15 |
| `buildDemoPlant()` | `{units: UnitOperation[], gettingReady: true}` (8 solved units) |
| `evaluateDemoPlant()` | Full integrated result: `{units, costs, installedCAPEX, economics, combined, water, footprint}` |

---

### `server.mjs` API endpoints

| Endpoint | Params | Returns |
|---|---|---|
| `GET /api/health` | — | `{status, version}` |
| `GET /api/plant` | — | demo plant payload (see `evaluateDemoPlant`) |
| `GET /api/hen?dt=10` | `dt` (K, 1‑80) | pinch analysis result |
| `GET /api/water` | — | water + recycle + tariff + synergies |
| `GET /api/economics` | — | dynamic NPV, cash‑flow summary, TAC, carbon cost |
| `GET /api/optimize` | — | optimal ΔTmin + multi‑objective scan |
| `GET /api/pareto?steps=26&co2Weight=5` | `steps`, `co2Weight` | Pareto points + best |
| `GET /` | — | dashboard HTML at `http://127.0.0.1:3000` |

---

### `cli.mjs` output summary

```
Units simulated: 8 (pump, heater, evaporator, condenser, dryer_spray, centrifuge, mixer_planetary, crusher)
Installed CAPEX: $795,128
Dynamic NPV (15y, 10%, 21% tax): $2,307,549.95  payback year: 3
HEN Pinch ΔTmin=10K: hot utility 7653.78 kW, cold utility 845.77 kW, TAC $282,158.43
Optimal ΔTmin: 13.11 K (TAC $276,552.88)
Multi‑objective best ΔTmin: 13 K (TAC $276,557.54, CO₂e 11.79 kg/h)
Water: fresh 0.00556 t | evap 0.00456 t | recycle 40%
Synergies: 3 identified
```

---

### v6‑compatible API summary

| v6 name | v7 location | Notes |
|---|---|---|
| `calculateNPV()` | `EconomicEvaluator.calculateNPV()` | year‑0 CAPEX, observed OPEX/Revenue |
| `runPinchAnalysisFromUnits(units, dt)` | `hen.mjs` | same signature |
| `extractStreamsFromUnits(units, dt)` | `hen.mjs` | same signature |
| `calculateFootprintFromUnits(units, opts?)` | `hen.mjs` | same signature |
| `UnitOperation` | `units.mjs` | base class, all units inherit |
| `Heater`, `Pump`, `Mixer`, etc. | `units.mjs` | same constructor API |
| `calculateTAC(...)` | `economics.mjs` | same formula |
| `calculateCO2eCost(...)` | `economics.mjs` | same formula |

---

## Quick start

```powershell
cd "C:\Users\amand\.gemini\antigravity\brain\4fe30e5d-8b78-4785-8d6a-c8808fcad675\scratch\chemflow-v7"
node --test tests/chemflow.test.mjs     # 55/55
node --test tests/server-smoke.mjs      # 9/9
node cli.mjs                            # demo plant
node server.mjs                         # dashboard → http://127.0.0.1:3000
```
