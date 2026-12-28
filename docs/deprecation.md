# ChemFlow Studio v7 — Deprecation guide

## Legacy: `scratch/chemflow-studio-v6/`

The folder `scratch/chemflow-studio-v6/` contains the original v6 implementation that
was never fully executable (markdown pasted into `.mjs` files, duplicate exports,
undefined `self`, truncated classes). It **cannot** be run as‑is.

## Current: `scratch/chemflow-v7/`

All active development lives in `scratch/chemflow-v7/`. This directory is the
**executable reference implementation** and keeps v6‑compatible API names so existing
scripts can migrate with minimal changes.

### Migration checklist (v6 → v7)

| v6 symbol | v7 equivalent | Changes needed |
|---|---|---|
| `property_packages.mjs` / `property_packages_industry.mjs` | `src/thermo.mjs` | Import from `src/thermo.mjs` instead |
| `unit_operations_v6.mjs` / `unit_operations_v3.mjs` | `src/units.mjs` | All core + 5 new units; same constructor signatures |
| `economic_evaluator_v6.mjs` | `src/economics.mjs` | Same `addCAPEX/addOPEX/addRevenue/calculateNPV` API + new year‑by‑year methods |
| `heat_exchanger_network_v6.mjs` | `src/hen.mjs` | `runPinchAnalysisFromUnits`, `extractStreamsFromUnits` unchanged |
| `web_interface_v6.html` | `public/index.html` | New dashboard; server at `node server.mjs` |
| `cli.mjs` (v6) | `cli.mjs` (v7) | Same `evaluateDemoPlant()` call; output format updated |
| `chemflow-v7-integration-tests.mjs` (old artifact) | `chemflow-v7-integration-tests.mjs` (new) | Now imports real code from `scratch/chemflow-v7/src/index.mjs` |

### How to migrate a v6 script

```powershell
# Before (broken):
import { psatPa } from './property_packages.mjs';

# After (working):
import { psatPa } from './src/thermo.mjs';

# Before (broken):
const h = new Heater('H1');
const r = h.solve({m_dot:10, T:300, P:2, composition:{water:1}}, 418.0);

# After (working – identical call):
const h = new Heater('H1');
const r = h.solve({m_dot:10, T:300, P:2, composition:{water:1}}, 418.0);
```

## Recommendation

- Stop using `scratch/chemflow-studio-v6/`. All new work goes to `scratch/chemflow-v7/`.
- If you have existing v6 scripts, update the import paths as shown above; the API is
  deliberately identical for the core symbols (`Heater`, `Pump`, `EconomicEvaluator`,
  `runPinchAnalysisFromUnits`, etc.).
- The old v6 scratch files will be **archived** in a future release; no further fixes
  will be applied there.
