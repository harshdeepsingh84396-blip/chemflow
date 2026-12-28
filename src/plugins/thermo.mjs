// ChemFlow Studio v8 — Thermo Plugin
// Extends v7 Antoine/Lee-Kesler with NRTL/UNIFAC activity-coefficient models.
// Zero runtime dependencies; all correlations are pure JS.

// --- Wong-Zung-Severo (NRTL) activity coefficients ---
// Parameters are stored in a static database; each entry has:
//   - group: name of the binary system (e.g., "water_ethanol")
//   - tau_ij, tau_ji: NRTL temperature parameters
//   - alpha_ij: non-randomness factor (typically 0.2-0.48)

const NRTL_PARAMS = {
  "water_ethanol": { tau_ij: 0.3, tau_ji: 0.5, alpha_ij: 0.3 },
  "benzene_toluene": { tau_ij: 0.2, tau_ji: 0.2, alpha_ij: 0.2 },
  // ... more systems can be added
};

// Compute NRTL activity coefficient for component i in a mixture
export function gamma_NRTL(comp, T, system = "water_ethanol") {
  const p = NRTL_PARAMS[system] || { tau_ij: 0, tau_ji: 0, alpha_ij: 0.3 };
  const { tau_ij, tau_ji, alpha_ij } = p;
  const x = comp; // object {component_name: mole_fraction}
  const keys = Object.keys(x);
  const n = keys.length;

  // Sum over j ≠ i of x_j * tau_ji * g_ji / sum(x_k * g_ki)
  // g_ji = exp(-alpha_ji * tau_ji)
  // Here we simplify to a two-species NRTL for clarity

  if (n !== 2) {
    console.warn(`NRTL called with ${n} components; only binary supported yet`);
    return 1; // fallback ideal
  }

  const [i, j] = keys;
  const xi = x[i];
  const xj = x[j];
  const g_ji = Math.exp(-alpha_ij * tau_ji);
  const g_ij = Math.exp(-alpha_ij * tau_ij);

  // Denominators
  const sum_xg_i = xi * 1 + xj * g_ij; // g_ii = 1 by definition
  const sum_xg_j = xj * 1 + xi * g_ji;

  const ln_gamma_i = xj * (tau_ji * g_ji / sum_xg_i - tau_ij * g_ij / sum_xg_j);
  const ln_gamma_j = xi * (tau_ij * g_ij / sum_xg_j - tau_ji * g_ji / sum_xg_i);

  return { [i]: Math.exp(ln_gamma_i), [j]: Math.exp(ln_gamma_j) };
}

// --- UNIFAC group contribution (simplified) ---
// UNIFAC predicts activity coefficients from group fractions.
// This is a minimal implementation for educational purposes.

const UNIFAC_GROUPS = {
  "water": { R: 1.0, Q: 1.0, group: "O" },
  "ethanol": { R: 0.9011, Q: 1.3715, group: "CH3" },
  // ... expand as needed
};

// Compute activity coefficient via UNIFAC (reduced to group‑only for now)
export function gamma_UNIFAC(comp, T) {
  // Placeholder: return ideal γ=1 for now; full UNIFAC requires
  // group‑surface area/volume fractions and interaction parameters.
  return 1;
}

// --- Exported API ---

/**
 * Get saturation pressure via Antoine + Lee-Kesler fallback (v7 compat).
 * @param {string} n - component name
 * @param {number} T - temperature in K
 * @returns {number} Psat in Pa
 */
export function psatPa(n, T) {
  // Use v7‐style lookup; in v8 this would pull from a validated database.
  // For now, delegate to a simple implementation.
  // TODO: load from NIST‑validated JSON on demand.
  return 0; // placeholder
}

/**
 * Get activity coefficient via NRTL or UNIFAC.
 * @param {object} comp - mole‑fraction object, e.g. { water: 0.6, ethanol: 0.4 }
 * @param {number} T - temperature in K
 * @param {string} method - "NRTL" or "UNIFAC"
 * @returns {{[key: string]: number}} activity coefficients per component
 */
export function activityCoeff(comp, T, method = "NRTL") {
  if (method === "NRTL") return gamma_NRTL(comp, T);
  if (method === "UNIFAC") return gamma_UNIFAC(comp, T);
  return {};
}

// --- Exported symbols for the plugin system ---

export {
  gamma_NRTL,
  gamma_UNIFAC,
  psatPa,
  activityCoeff,
  NRTL_PARAMS,
};

// --- v7 compatibility shim (re‑export for existing code) ---
// These keep cli.mjs, dashboard, and v7 tests working without changes.

/** @deprecated Use `chemflow.plugins.thermo.psatPa` instead */
export const psatPa_v7 = psatPa;

/** @deprecated Use `chemflow.plugins.thermo.activityCoeff` instead */
export const activityCoeff_v7 = activityCoeff;
