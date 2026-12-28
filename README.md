# ChemFlow Studio + ASURA 2.0

![ChemFlow Studio flowsheet editor with a 7-unit sample plant](docs/assets/chemflow-editor.webp)

Open-source, zero-dependency **chemical process simulation engine** built with Node.js (ESM) — featuring rigorous thermodynamics, unit operations, dynamic simulation, heat/water integration, economics, safety & compliance, interoperability, AI-assisted workflows, and an interactive web dashboard.

> **Version:** `14.0.0` · **License:** MIT · **Runtime:** Node.js 20+ (Node.js 22 recommended, built-ins only — zero external npm dependencies) · **Tests:** 226/226 passing

**Case study:** [How I built and verified ChemFlow Studio](https://harshdeep-singh-portfolio-3kr3fa.freebuff.site/chemflow) · **Portfolio:** [harshdeep-singh-portfolio-3kr3fa.freebuff.site](https://harshdeep-singh-portfolio-3kr3fa.freebuff.site/) · **Live website:** [chemflow-studio-live-gx086o.freebuff.site](https://chemflow-studio-live-gx086o.freebuff.site/) · **Live simulator (browser):** [Open the simulator](https://chemflow-studio-live-gx086o.freebuff.site/simulator.html) · **Windows installer:** [v14.0.0 release](https://github.com/harshdeepsingh84396-blip/chemflow-/releases/tag/v14.0.0)

---

## ✨ Key Features

- **Thermodynamics & Property Packages (`183` components)**
  - Equations of state: Peng-Robinson, Soave-RK, NRTL-RK, Wong-Sandler mixing rules
  - Activity coefficient models: NRTL, UNIFAC, Wilson, UNIQUAC
  - Advanced models: IAPWS-IF97 steam tables, PC-SAFT, Pitzer electrolytes, petroleum assays, cryogenic `Psat`, Rachford-Rice flash
- **Unit Operations & Rigorous Distillation**
  - Core & specialty units: Heater, Cooler, Pump, Compressor, Valve, Heat Exchanger, Mixer, Reactor, Separator, Evaporator, Centrifuge, Spray Dryer, Crusher
  - Rigorous MESH distillation, rate-based distillation, McCabe-Thiele & shortcut methods, equipment sizing (Fair flooding, LMTD, NPSH, ASME wall thickness)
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

## ✅ Validation

Every run of `npm test` checks the engine against published reference data and conservation laws:

- **226 automated tests pass** — unit tests, property-based tests, NIST/DIPPR validation, ASURA 2.0 domain and interop tests, and bottleneck regression tests.
- **Mass and energy balance closure:** relative error below `1e-6` on flowsheet solves.
- **NIST/DIPPR property checks** (from `tests/validation-nist.test.mjs`):

| Property | Condition | ChemFlow | Reference | Deviation |
|---|---|---|---|---|
| Water vapor pressure | 300 K | 3523.72 Pa | 3528.9 Pa | 0.15% |
| Water vapor pressure (normal boiling point) | 373.15 K | 101336 Pa | 101325 Pa | 0.01% |
| Nitrogen ideal-gas Cp | 300 K | 29.12 J/mol/K | 29.12 J/mol/K | 0.02% |
| Carbon dioxide ideal-gas Cp | 300 K | 37.22 J/mol/K | 37.11 J/mol/K | 0.29% |
| Methane ideal-gas Cp | 300 K | 35.71 J/mol/K | 35.69 J/mol/K | 0.06% |
| Water latent heat of vaporization | 373.15 K | 2257.0 kJ/kg | 2256.5 kJ/kg | 0.02% |
| Nitrogen vapor pressure | 77.36 K | 101002 Pa | 101325 Pa | 0.32% |
| Methane vapor pressure | 111.66 K | 100443 Pa | 101325 Pa | 0.87% |

The test suite also checks property trends (for example, vapor pressure rises with temperature and latent heat falls toward the critical point).

---

## 🛠️ Full Installation Guide

### Prerequisites

- **[Node.js](https://nodejs.org/)** `20+` (recommended: **Node.js 22 LTS**)
- **[Git](https://git-scm.com/)**
- *(Optional)* **[Docker](https://www.docker.com/)** if you prefer running in a container

Verify your installation:

```bash
node -v    # should print v20.x or higher (v22.x recommended)
git --version
```

---

### Option 1: Install from GitHub (Windows / macOS / Linux)

**Step 1 — Clone the repository**

```bash
git clone https://github.com/harshdeepsingh84396-blip/chemflow-.git
cd chemflow-
```

**Step 2 — Verify dependencies**

No `npm install` is required! ChemFlow Studio + ASURA 2.0 uses **Node.js built-in modules only** (zero external npm dependencies).

**Step 3 — Run the test suite (optional check)**

```bash
npm test
```

**Step 4 — Run the CLI demo**

```bash
npm run demo
```

**Step 5 — Start the web server & dashboard**

```bash
npm start
```

Wait until you see the server listening message, then open your browser to:

- **Main Dashboard:** `http://127.0.0.1:3000` (or the port shown in your terminal, e.g. `8080`)
- **Flowsheet Editor:** `http://127.0.0.1:3000/flowsheet_editor.html`
- **Workbench:** `http://127.0.0.1:3000/workbench.html`
- **3D Viewer:** `http://127.0.0.1:3000/viewer3d.html`
- **API Health Check:** `http://127.0.0.1:3000/api/health`

To stop the server, press `Ctrl + C` in the terminal.

---

### Option 2: Quick Start on Windows

If you cloned the repository on Windows, you can simply double-click:

```text
ChemFlow_QuickStart.bat
```

This checks Node.js, starts the server, and helps launch the local dashboard automatically.

Or download the standalone Windows installer (no Node.js install required) from the [v14.0.0 GitHub Release](https://github.com/harshdeepsingh84396-blip/chemflow-/releases/tag/v14.0.0): `ChemFlow-ASURA2-Setup.exe`.

---

### Option 3: Run with Docker

```bash
# Build the container image
docker build -t chemflow-asura2 .

# Run the server (exposes port 8080)
docker run -p 8080:8080 chemflow-asura2
```

Then open `http://127.0.0.1:8080`.

---

### Option 4: (Optional) Connect an AI Gateway

ChemFlow works **100% offline** using built-in rule-based fallbacks. If you also want live LLM assistance, set these environment variables before running `npm start`:

```powershell
# PowerShell (Windows)
$env:AI_GATEWAY_URL = "http://127.0.0.1:24180"
$env:AI_MODEL = "deepseek-v4.1-flash-free"
npm start
```

```bash
# Bash (macOS / Linux)
export AI_GATEWAY_URL="http://127.0.0.1:24180"
export AI_MODEL="deepseek-v4.1-flash-free"
npm start
```

---

## 🧪 Available Commands

```bash
npm start                  # Start HTTP server & web dashboard
npm run demo               # Run CLI demo plant + HEN/WEN + optimization
npm test                   # Run the full test suite (226 tests)
npm run test:baseline      # Core ChemFlow tests
npm run test:property      # Property-based tests
npm run test:validation    # NIST validation tests
npm run test:asura2        # 10 ASURA 2.0 domains & interop tests
npm run test:bottlenecks   # Bottleneck resolution & enhancement tests
npm run test:hardening     # Hardening checks
```

---

## 📁 Project Structure

```text
chemflow-/
├── server.mjs                # Zero-dependency HTTP server & REST API
├── cli.mjs                   # CLI demo runner
├── package.json              # ESM config (v14.0.0, zero external deps)
├── ChemFlow_QuickStart.bat   # Windows one-click launcher
├── Dockerfile                # Container build
├── cloudrun.yaml             # Cloud Run deployment config
├── public/
│   ├── dashboard.html        # Executive KPI dashboard
│   ├── flowsheet_editor.html # Interactive flowsheet editor
│   ├── workbench.html        # Multi-domain workbench
│   ├── viewer3d.html         # 3D plant viewer
│   ├── index.html            # Classic single-page dashboard
│   └── theme.css             # Shared styling
├── src/
│   ├── index.mjs             # Public API barrel export
│   ├── thermo.mjs            # 183-component DB, EOS, flash
│   ├── thermo/               # Advanced thermo, IAPWS-IF97, petroleum assays
│   ├── units.mjs             # Unit operation models
│   ├── dynamics/             # RK4 flowsheet, pressure-flow, relief/blowdown
│   ├── sizing/               # Equipment sizing & column hydraulics
│   ├── economics.mjs         # NPV, IRR, MACRS, TAC, CO₂e costing
│   ├── hen.mjs               # Pinch analysis, HEN & water network
│   ├── optimize.mjs          # Optimization & Pareto front
│   ├── safety/ & compliance/ # HAZOP/SIL, API 521 / REACH
│   ├── import/ & interop/    # DWSIM, HYSYS, CAPE-OPEN
│   ├── plugins/              # Modular thermo, units, economics, server routes
│   ├── sdk/                  # Embeddable JS SDK, Python & Excel bridges
│   └── domains/              # 10 ASURA 2.0 engineering domains
├── tests/                    # Unit, property, NIST, interop & smoke tests
├── docs/                     # API spec, user guide, tutorials, FAQ, screenshot
└── .github/workflows/ci.yml  # CI: npm test on Linux + Windows, Node 20 + 22, lint
```

---

## 🔌 Main API Endpoints

| Domain | Endpoints |
|---|---|
| **System** | `GET /api/health`, `GET /api/plant`, `GET/POST /api/cases` |
| **Thermodynamics** | `/api/thermo/components`, `/api/thermo/activity`, `/api/thermo/advanced`, `/api/thermo/assay` |
| **Simulation & Sizing** | `/api/solve/flowsheet`, `/api/distillation/mesh`, `/api/size`, `/api/size/:equipment` |
| **Dynamics & Control** | `/api/dynamics/transient`, `/api/dynamics/flowsheet`, `/api/dynamics/pressure-flow`, `/api/control`, `/api/step-response` |
| **Integration & Optimization** | `/api/hen`, `/api/water`, `/api/optimize`, `/api/pareto`, `/api/uq` |
| **Economics & Sustainability** | `/api/economics`, `/api/real-options`, `/api/lca`, `/api/circular`, `/api/safety` |
| **Interop** | `/api/import/dwsim`, `/api/export/dwsim`, `/api/import/hysys`, `/api/export/hysys`, `/api/cape-open/*` |
| **AI Assistant** | `/api/ai/status`, `/api/ai/chat`, `/api/ai/suggest`, `/api/ai/build`, `/api/ai/optimize`, `/api/ai/acceptance` |
| **ASURA 2.0 Domains** | `/api/asura2/domains`, `/api/asura2/convert`, `/api/asura2/flowsheet`, `/api/asura2/benchmarks` |

---

## ❓ Troubleshooting

- **Port already in use:** Set a custom port with `$env:PORT = 3001; npm start` (PowerShell) or `PORT=3001 npm start` (macOS/Linux).
- **Module syntax errors:** Make sure you are running **Node.js 20+** (`node -v`). This project uses ES modules (`"type": "module"`).
- **AI endpoints return `local-rules`:** Expected when no AI gateway is running locally — the simulation engine still works offline.

---

## License

Licensed under the MIT License.
