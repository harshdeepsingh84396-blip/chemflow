# ChemFlow Studio ASURA 2.0 — Advanced Thermo Fidelity Analysis

## Executive Summary

This report analyzes the advanced thermodynamics models in ChemFlow Studio ASURA 2.0, identifies gaps vs. HYSIM/DWSIM fidelity, and proposes incremental improvements while maintaining the zero-dependency constraint.

---

## 1. Advanced Thermo Models + Documented Assumptions

### 1.1 PC-SAFT (`pcsaftCompressibility`)
**Model:** Simplified non-associating PC-SAFT (Gross & Sadowski 2001)

**Documented Assumptions:**
- Non-associating PC-SAFT: hard-chain reference + first-order dispersion perturbation; no association or polar terms
- van der Waals one-fluid mixing with k_ij = 0; sigma_ij = (sigma_i + sigma_j)/2, epsilon_ij = sqrt(epsilon_i*epsilon_j)
- Temperature-dependent segment diameter d_i(T) = sigma_i * (1 - 0.12*exp(-3*epsilon_i/(k*T))); packing fractions evaluated with eta = zeta_3
- Z = 1 + eta * d(a_res)/d(eta) evaluated by central finite difference; solved for eta by bisection at fixed T and P
- **Not valid for associating fluids (water, alcohols) without an association term**; water is included in the table only for completeness

### 1.2 Natural Gas Compressibility (`naturalGasZ`)
**Model:** DAK (Dranchuk–Abou-Kassem) + Kay pseudo-critical + Wichert-Aziz

**Documented Assumptions:**
- Uses a single pseudo-critical (Kay mole-fraction mixing) with the Wichert–Aziz correction; no binary interaction parameters or full multi-fluid Helmholtz mixing
- DAK is an empirical Standing-Katz fit; it is an AGA8-style characterized stand-in and is not the GERG-2008 / AGA8 detailed composition EOS
- Molar mass is the Kay mole-fraction weighted molar mass of the supplied composition
- **Validity warning:** State (Tr, Pr) outside usual DAK validity window (1.05<=Tr<=3.0, 0.2<=Pr<=15) results in extrapolation

### 1.3 Electrolyte Activity (`electrolyteActivity`)
**Model:** Debye-Hückel (extended) stand-in

**Documented Assumptions:**
- Simple extended Debye-Hückel equation with ion-size parameter a = 4.5 Å for monovalent ions
- **Temperature effects on A_DH and B_DH are not corrected** (fixed at 25°C values)
- **Pitzer binary interaction parameters are not included**; this is a limiting-law approximation
- Valid for dilute to moderate concentrations (I < ~0.5 mol/kg)
- Assumes a single 1:1 electrolyte system; multi-ion mixtures may have errors

### 1.4 Solid-Liquid Equilibrium (`solidLiquidEquilibrium`)
**Model:** van t Hoff freezing-point depression

**Documented Assumptions:**
- Solvent is water with Kf = 1.86 K*kg/mol unless otherwise specified
- Mole fraction x_solute is assumed to be the liquid-phase mole fraction of solute
- For concentrated solutions (x_solute > 0.3), activity corrections beyond DH limiting law may be needed
- The molality approximation m ≈ x_solute / (1 - x_solute) / M_water is valid for dilute solutions
- van't Hoff factor i is assumed to be 1 (non-electrolyte solute). For electrolytes, multiply by i

### 1.5 Gas-Hydrate Dissociation (`hydrateEquilibrium`)
**Model:** Katz-style simplified correlation

**Documented Assumptions:**
- Simplified empirical correlation based on observed hydrate data for CH4/C2H6/C3H8/CO2/H2S mixtures
- Base hydrate temperature of 278.15 K at 5 MPa reference condition (methane-dominated gas)
- **Component shift factors are approximate:** C2H6 +8 K, C3H8 +12 K, CO2 +15 K, H2S +5 K
- **Not a rigorous thermodynamic model** (e.g., van der Waals-Platteeuw, vdW2, or CSMGem)
- For design decisions, validate against experimental data or rigorous simulators (DWSIM, HYSYS)

### 1.6 IAPWS-IF97 (`waterSteamIAPWS`)
**Model:** IAPWS Industrial Formulation 1997

- Delegates to the existing `waterSteamProperties` from `src/thermo/iapws_if97.mjs`
- This is a wrapper around an established formulation (not a simplified approximation)

### 1.7 Model Registry (`ADVANCED_THERMO_MODELS`)
- pcsaft: stable
- naturalgas: stable  
- electrolyte: stable
- sle: stable
- hydrate: experimental
- iapws: stable

---

## 2. Current Component Database

From `src/thermo.mjs`, the COMPONENTS object contains **126+ components** (note: the system message referenced "106 components"; the actual file has been expanded):

**Component Sections:**
- **Core hydrocarbons & inorganics:** water, methane, ethane, propane, n-butane through n-decane, CO2, N2, H2S, etc. (~36 components)
- **ASURA 2.0 industrial expansion:** refrigerants, cryogens, aromatics, solvents, amines (~40 additional)
- **ASURA 2.1 scale expansion:** further refrigerants, additional amines, glycols, heavy n-alkanes (C7-C36), noble gases, sulfur gases (~48 additional)

**Notable absences** from the advanced thermo model databases (PC-SAFT DB has 14 components; NATGAS DB has 13 components) relative to the full COMPONENTS database.

**Key capability:** `registerComponent()` and `registerPseudoComponents()` allow adding custom components up to a MAX_CUSTOM_COMPONENTS limit of 200.

---

## 3. Plugin File Status (git: AD = Added but Deleted in working tree)

The following files are **missing** from `src/plugins/thermo/`:

| File | Status |
|------|--------|
| `psat.mjs` | **Missing** (AD) |
| `nrtl.mjs` | **Missing** (AD) |
| `unifac.mjs` | **Missing** (AD) |
| `activity.mjs` | Present (1889 bytes) |

The `src/plugins/thermo/` directory contains only `activity.mjs`. The three requested plugin files (`psat.mjs`, `nrtl.mjs`, `unifac.mjs`) have been added to git but are deleted from the working tree.

**Impact:** These plugins likely contained:
- `psat.mjs`: Saturation pressure calculations (Antoine/Lee-Kesler)
- `nrtl.mjs`: NRTL activity model
- `unifac.mjs`: UNIFAC group-contribution activity model

Their absence limits activity-coefficient-based calculations (e.g., NRTL, UNIQUAC, UNIFAC) that would improve liquid-phase non-ideality modeling.

---

## 4. Specific Suggestions for Incremental Fidelity Improvements

### 4.1 PC-SAFT Enhancements
- **Add association term:** Implement first-order association (Wertheim) for water/alcohols — would bring it close to SAFT-type models used in HYSYS
- **Add polar term:** Include dipole moment contributions for polar compounds
- **Binary interaction parameters (k_ij):** Allow user-specified k_ij mixing rules instead of default k_ij = 0
- **Expand component database:** Populate PCSAFT_DB from the full COMPONENTS database automatically

### 4.2 Natural Gas / DAK Enhancements
- **Add binary interaction parameters:** Support k_ij for DAK mixing rules
- **GERG-2008 pathway:** Implement a multi-fluid approach using the full component database
- **Expand pseudo-critical mixing:** Support Wong-Zwilling or Patel-Teja mixing rules instead of simple Kay mixing

### 4.3 Electrolyte Activity Enhancements
- **Implement Pitzer parameters:** Add optional Pitzer binary interaction parameters (β(0), β(1), Cφ) for concentrated solutions
- **Temperature correction:** Implement temperature-dependent A_DH and B_DH using standard formulas
- **Multi-ion support:** Allow mixed electrolyte systems (e.g., NaCl + CaSO4) with proper charge balance

### 4.4 Solid-Liquid Equilibrium Enhancements
- **Activity coefficient support:** Integrate NRTL/UNIQUAC activity coefficients for concentrated solutions
- **Pure-solvent Kf database:** Allow user-specified Kf values for solvents beyond water
- **Electrolyte SLE:** Add van't Hoff factor and activity corrections for electrolyte solutes

### 4.5 Hydrate Equilibrium Enhancements
- **Validate shift factors:** Replace approximate shift factors with fitted correlations from literature
- **Add inhibitor modeling:** Implement methanol/glycol suppression correlations
- **Multi-pressure support:** Allow calculation at multiple pressures, not just the reference 5 MPa

### 4.6 Missing Plugin Recovery
Recover the deleted plugin files:
- **`psat.mjs`**: Re-implement saturation pressure calculations using Antoine equation + Lee-Kesler fallback (already partially in `thermo.mjs` `psatPa()` function)
- **`nrtl.mjs`**: Implement NRTL activity coefficient model (partially available as `NRTL_RK_EOS` class in `thermo.mjs`)
- **`unifac.mjs`**: Implement UNIFAC group-contribution activity model (would require group database)

### 4.7 Priority Roadmap
| Priority | Improvement | Effort | Impact |
|----------|-------------|--------|--------|
| High | Add k_ij mixing rules to PC-SAFT | Low | Medium |
| High | Implement temperature-corrected DH parameters | Low | Medium |
| Medium | Recover `psat.mjs` for standalone psat calculations | Low | High |
| Medium | Add Pitzer parameters to electrolyte model | Medium | High |
| Low | Implement full association term in PC-SAFT | High | High |
| Low | UNIFAC model implementation | High | Medium |

---

## 5. Key Gaps vs. HYSYS/DWSIM

| Feature | ChemFlow (Current) | HYSYS/DWSIM |
|---------|-------------------|-------------|
| **Component database** | 126+ components (basic properties) | 1000+ components with full thermo packages |
| **EOS options** | PC-SAFT (non-assoc only), DAK, PR, NRTL-RK | 20+ EOS packages (SRK, PR, VdW, SAFT-VR, CPA, etc.) |
| **Association/polarity** | Not in PC-SAFT; limited DH | Full CPA/SAFT-VR for associating fluids |
| **Activity models** | DH limiting law only | NRTL, UNIQUAC, UNIFAC, Margules, Wilson, Pitzer |
| **Hydrate modeling** | Katz-style empirical | van der Waals-Platteeuw, CSMGem, Vost-Gubin |
| **Electrolytes** | DH only | Pitzer, Bromley, Specific Ion Interaction Theory (SIT) |
| **Solid-liquid** | Freezing-point depression only | Full phase equilibrium with melting point, eutectics |
| **Multi-fluid mixing** | k_ij = 0 default | User-specified binary interaction parameters |

---

## 6. Conclusion

The advanced thermo models in ChemFlow Studio ASURA 2.0 provide a **zero-dependency, self-contained foundation** that is useful for educational, screening, and rapid-prototype purposes. However, the simplified assumptions documented in each model create significant gaps vs. commercial simulators.

**Recommended incremental path:**
1. **Recover missing plugins** (`psat.mjs`, `nrtl.mjs`, `unifac.mjs`) — highest immediate impact
2. **Add k_ij mixing rules** to PC-SAFT and DAK models
3. **Implement Pitzer parameters** for electrolyte activity
4. **Add association term** to PC-SAFT for water/alcohol systems
5. **Expand activity model support** (UNIQUAC already partially in `thermo.mjs`; add UNIFAC)

Each improvement can be implemented independently without external dependencies, maintaining the project's core philosophy of self-contained thermodynamics.

---
*Report generated from analysis of: `src/thermo/advanced_thermo.mjs`, `src/thermo.mjs`, `tests/gap_thermo_adv.test.mjs`*
*Component count based on COMPONENTS object in `src/thermo.mjs` (126+ entries)*
*Plugin files status: `src/plugins/thermo/` directory audit*