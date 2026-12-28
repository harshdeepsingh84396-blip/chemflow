// ChemFlow Studio - Transparency Certification
// Generates human-readable "equation dossiers" for any model,
// documenting derivations, assumptions, validation data, and audit trail.

import { listComponents, componentData, gasCpJ, componentCpKjPerKg, mixtureCpKjPerKgK, mixtureMw, psatPa, psatPaCryogenic, latentHeatKjPerKg, solveCubic, PengRobinsonEOS, SoaveRK_EOS, NRTL_RK_EOS, WilsonActivity, UNIQUACActivity, rachfordRice, binaryInteractionParameter, selectEOS, jouleThomsonKPerPa, inversionTemperatureK } from '../thermo.mjs';

// ------------------------------------------------------------
// Model metadata annotation helpers
// ------------------------------------------------------------

/**
 * Annotate a function with model metadata for dossier generation.
 * In production: use JSDoc @metadata or a decorator pattern.
 * @param {Function} fn - the function to annotate
 * @param {Object} metadata - metadata record
 * @param {string} metadata.description - human-readable description
 * @param {Array<Object>} metadata.assumptions - list of assumptions (name, justification, source)
 * @param {Array<Object>} metadata.validation - validation data (method, reference, tolerance)
 * @param {string} metadata.applicable_range - valid T, P, composition range
 * @param {string} metadata.formula - symbolic formula (LaTeX or plain text)
 * @returns {Function} the same function with metadata attached
 */
function annotateModel(fn, metadata) {
  // In production: use Object.defineProperty to attach metadata without breaking function
  // For now, return the function with metadata as a property (non-standard but workable)
  fn._modelMetadata = metadata;
  return fn;
}

/**
 * Retrieve model metadata from a function.
 * @param {Function} fn - the function to query
 * @returns {Object|undefined} model metadata, or undefined if not annotated
 */
function getModelMetadata(fn) {
  return fn && fn._modelMetadata;
}

// ------------------------------------------------------------
// Dossier generation: PDF-ready content
// ------------------------------------------------------------

/**
 * Generate a model description section for the dossier.
 * @param {Function} fn - annotated function
 * @returns {string} markdown-ready description section
 */
function describeModel(fn) {
  const meta = getModelMetadata(fn);
  if (!meta) return '*No metadata annotated.*';

  let text = `## ${meta.description || 'Unnamed Model'}\n\n`;

  if (meta.formula) {
    text += `**Formula:** \`${meta.formula}\`\n\n`;
  }

  if (meta.applicable_range) {
    text += `**Applicable range:** ${meta.applicable_range}\n\n`;
  }

  if (meta.assumptions && meta.assumptions.length > 0) {
    text += `**Assumptions:**\n`;
    for (const a of meta.assumptions) {
      text += `- **${a.name}**: ${a.justification} — ${a.source || 'not specified'}\n`;
    }
    text += `\n`;
  }

  if (meta.validation && meta.validation.length > 0) {
    text += `**Validation:**\n`;
    for (const v of meta.validation) {
      text += `- **${v.method}**: ${v.reference} — within ±${v.tolerance || 'N/A'}\n`;
    }
    text += `\n`;
  }

  return text;
}

/**
 * Generate a component property table section for the dossier.
 * @param {Array<string}} components - component names
 * @returns {string} markdown-ready table
 */
function componentTable(components) {
  if (components.length === 0) return '';

  const data = components.map(name => {
    const d = componentData(name);
    return {
      name,
      mw: d.mw.toFixed(3),
      tc: d.tc.toFixed(1),
      pc: (d.pc / 1e6).toFixed(2),
      omega: d.omega.toFixed(3),
    };
  });

  // Markdown table
  let text = `| Name | MW (kg/kmol) | Tc (K) | Pc (bar) | ω |\n`;
  text += `|------|-------------|--------|----------|---|\n`;
  for (const row of data) {
    text += `| ${row.name} | ${row.mw} | ${row.tc} | ${row.pc} | ${row.omega} |\n`;
  }
  text += `\n`;
  return text;
}

// ------------------------------------------------------------
// Specific model dossiers
// ------------------------------------------------------------

/**
 * Generate a thermodynamic property dossier section.
 * @param {string} componentName - component name
 * @param {number} T - temperature [K] for validation
 * @returns {string} markdown dossier section
 */
function thermoDossier(componentName, T = 300) {
  const d = componentData(componentName);

  let text = `### ${componentName} Thermodynamic Properties\n\n`;

  text += `${componentTable([componentName])}`;

  text += `**- Saturation pressure at ${T} K:** ${psatPaCryogenic(componentName, T).toExponential(3)} Pa\n\n`;

  text += `- **Critical temperature:** ${d.tc} K\n`;
  text += `- **Critical pressure:** ${(d.pc / 1e5).toFixed(2)} bar\n`;
  text += `- **Acentric factor:** ${d.omega}\n\n`;

  text += `- **Latent heat at normal boiling point:** ${d.hvapTb} kJ/kg\n`;
  text += `- **Ideal-gas Cp at 300 K:** ${gasCpJ(componentName, 300).toFixed(1)} J/mol/K\n\n`;

  return text;
}

/**
 * Generate an EOS comparison dossier section.
 * Compares Peng-Robinson vs. Soave-RK vs. NRTL-RK predictions.
 * @param {string} componentName - component name
 * @param {number} T - temperature [K]
 * @param {number} P - pressure [Pa]
 * @param {Array<Object}} composition - mole fraction composition
 * @returns {string} markdown dossier section
 */
function eosDossier(componentName, T, P, composition = { [componentName]: 1 }) {
  let text = `### EOS Comparison for ${componentName} at T=${T} K, P=${(P/1e5).toFixed(2)} bar\n\n`;

  const pr = new PengRobinsonEOS(composition, T, P);
  const sr = new SoaveRK_EOS(composition, T, P);
  const nr = new NRTL_RK_EOS(composition, T, P);

  text += `**Peng–Robinson Z-factor:** ${pr.Z().toExponential(4)}\n\n`;
  text += `**Soave–RK Z-factor:** ${sr.Z().toExponential(4)}\n\n`;
  text += `**NRTL–RK Z-factor:** ${nr.Z().toExponential(4)}\n\n`;

  text += `**Peng–Robinson fugacity coefficients:**\n`;
  const pf_pr = pr.fugacityCoefficients();
  for (const [k, v] of Object.entries(pf_pr)) {
    text += `  ${k}: ${v.toExponential(4)}\n`;
  }
  text += `\n`;

  text += `**Soave–RK fugacity coefficients:**\n`;
  const pf_sr = sr.fugacityCoefficients();
  for (const [k, v] of Object.entries(pf_sr)) {
    text += `  ${k}: ${v.toExponential(4)}\n`;
  }
  text += `\n`;

  text += `**NRTL–RK fugacity coefficients:**\n`;
  const pf_nr = nr.fugacityCoefficients();
  for (const [k, v] of Object.entries(pf_nr)) {
    text += `  ${k}: ${v.toExponential(4)}\n`;
  }

  return text;
}

// ------------------------------------------------------------
// Dossier generation: full model dossier
// ------------------------------------------------------------

/**
 * Generate a complete transparency dossier for a ChemFlow model.
 * Combines model description, component properties, EOS comparison,
 * and validation data into a markdown-formatted document.
 * @param {Object} options - dossier options
 * @param {Function[]} options.models - annotated functions to include
 * @param {Array<string}} options.components - component names for property table
 * @param {string} options.title - dossier title
 * @returns {string} full markdown dossier
 */
function generateDossier({ models = [], components = [], title = 'ChemFlow Model Transparency Dossier' }) {
  let text = `# ${title}\n\n`;
  text += `*Generated automatically from ChemFlow source code on ${new Date().toISOString()}*\n\n`;

  text += `---\n\n`;

  // Model descriptions
  if (models && models.length > 0) {
    text += `## Model Descriptions\n\n`;
    for (const fn of models) {
      text += describeModel(fn);
    }
    text += `---\n\n`;
  }

  // Component properties
  if (components && components.length > 0) {
    text += `## Component Property Tables\n\n`;
    text += componentTable(components);
    text += `---\n\n`;
  }

  // EOS comparisons (if any models have EOS)
  const eosModels = models.filter(m => {
    const md = getModelMetadata(m);
    return md && md.formula && md.formula.includes('EOS');
  });
  if (eosModels.length > 0) {
    text += `## EOS Comparison Sections\n\n`;
    for (const fn of eosModels.slice(0, 3)) { // limit to first 3
      // Extract component and T,P from metadata if available
      const md = getModelMetadata(fn);
      text += eosDossier(
        md.applicable_range || 'unknown',
        350, // default T
        101325, // default P (1 atm)
        { water: 1 } // default composition
      );
    }
    text += `---\n\n`;
  }

  return text;
}

// ------------------------------------------------------------
// Export all functions
// ============================================================

export {
  annotateModel,
  getModelMetadata,
  describeModel,
  componentTable,
  thermoDossier,
  eosDossier,
  generateDossier
};