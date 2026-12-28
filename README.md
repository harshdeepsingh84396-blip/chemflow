# ChemFlow Studio + ASURA 2.0

Open-source, zero-dependency **chemical process simulation engine** built with Node.js (ESM) — featuring rigorous thermodynamics, unit operations, dynamic simulation, heat/water integration, economics, safety & compliance, interoperability, AI-assisted workflows, and an interactive web dashboard.

> **Version:** `14.0.0` · **License:** MIT · **Runtime:** Node.js 18+ (built-ins only, zero external npm dependencies)

---

## ✨ Key Features

- **Thermodynamics & Property Packages (`183` components)**
  - Equations of state: Peng-Robinson, Soave-RK, NRTL-RK, Wong-Sandler mixing rules
  - Activity coefficient models: NRTL, UNIFAC, Wilson, UNIQUAC
  - Advanced models: IAPWS-IF97 steam tables, PC-SAFT, Pitzer electrolytes, petroleum assays, cryogenic `Psat`, Rachford-Rice flash
- **Unit Operations & Rigorous Distillation**
  - Core & specialty units: Heater, Cooler, Pump, Compressor, Valve, Heat Exchanger, Mixer, Reactor, Separator, Evaporator, Centrifuge, Spray Dryer, Crusher
  - Rigorous MESH distillation, rate-based distillation, McCabe-Thiele & shortcut methods, equipment sizing (`Fair` flooding, LMTD, NPSH, ASME wall thickness)
- **Dynamic Simulation & Control**
  - RK4 transient flowsheet solver, pressure-flow dynamics, reactor transients, relief/blowdown dynamics, PID controllers & step-response analysis
- **Process Integration & Optimization**
  - Pinch analysis & multi-utility HEN targeting, Grand Composite Curve, water network (WEN), carbon/energy footprint
  - Nelder-Mead, differential evolution, golden-section search, multi-objective Pareto (TAC vs. CO₂e), Monte Carlo uncertainty quantification
- **Economics, Safety & Sustainability**
  - Year-by-year CAPEX/OPEX, TCI/Lang costing, straight-line/MACRS depreciation, NPV, IRR, payback, sensitivity & real options
  - API 521/REACH compliance, HAZOP/SIL, LCA, circular economy
- **Interoperability**
  - DWSIM XML/DWXMZ import/export & bridge, HYSYS XML import/export, CAPE-OPEN manifest/RPC/COM support
- **AI-Assisted Engineering (with offline fallback)**
  - `/api/ai/chat`, `/api/ai/suggest`, `/api/ai/build`, `/api/ai/optimize`
  - Acceptance tracking & preference modeling (`/api/ai/acceptance`, `/api/ai/acceptance/preferences`)
  - Automatically falls back to deterministic local rules when no AI gateway is running
- **Web UI, CLI & SDK**
  - `public/dashboard.html` — live KPI dashboard
  - `public/flowsheet_editor.html` — interactive flowsheet canvas with dynamic mode & equipment sizing
  - `public/workbench.html` — engineering workbench
  - `public/viewer3d.html` — 3D viewer

---

## 🚀 Quick Start
# Run the demo plant, HEN/WEN, and optimization in CLI
npm run demo

# Start the HTTP server and web dashboard
npm start
# Open http://127.0.0.1:3000

# Run the test suite
npm test
```

### Other Test Scripts

```bash
npm run test:baseline      # Core ChemFlow tests
npm run test:property      # Property-based tests
npm run test:validation    # NIST validation tests
npm run test:asura2        # 10 ASURA 2.0 domains & interop tests
npm run test:bottlenecks   # Bottleneck resolution & enhancement tests
npm run test:hardening     # Hardening checks 
