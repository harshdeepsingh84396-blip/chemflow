/**
 * Automatic EOS Selector (PR / SRK / NRTL-RK / Wong-Sandler / CPA)
 * + Material & Energy Balance Closure Verifier
 * 
 * Exports:
 *   - selectBestEOS
 *   - cpaAssociationTerm
 *   - verifyMaterialBalance
 *   - verifyEnergyBalance
 *   - solveRecycleLoop
 */

export function selectBestEOS(systemParams) {
  /**
   * Auto-selects the best equation-of-state for a given system.
   * 
   * Criteria:
   *   - Polarity: non-polar → PR/SRK, polar/HA → NRTL-RK/CPA, ionic → WS
   *   - Hydrogen bonding: explicit check for HA donors/acceptors
   *   - Electrolytes: → Wong-Sandler mixing rule
   *   - Pressure/temperature: high-P → WS/CPA for accuracy
   * 
   * Returns {eosName, justification, equationTrail}
   */

  const { compounds, T, P, hasElectrolytes, hasHydrogenBonding, useCPA } = systemParams;

  let eosName, justification, equationTrail;

  // Check for electrolytes first (most restrictive)
  if (hasElectrolytes || compounds.some(c => c.isIonic)) {
    eosName = 'Wong-Sandler PR (WS-PR)';
    justification = 'Electrolyte system detected; WS-PR handles ionic interactions via excess Gibbs energy coupling.';
    equationTrail = [
      'Step 1: Electrolyte check → WS-PR selected',
      'Step 2: Apply WS mixing rule: G^E/RT = x_i ln φ_i^res + ...',
      'Step 3: Combine PR with NRTL/UNIQUAC excess term',
      `Step 4: At T=${T} K, P=${P} Pa, WS-PR captures ionic strength effects`
    ];
  }
  // Check for hydrogen bonding / polar compounds
  else if (hasHydrogenBonding || compounds.some(c => c.hasHydrogenBonding)) {
    // Check for CPA suitability
    if (useCPA || compounds.some(c => c.appropriateForCPA)) {
      eosName = 'CPA (Cubic-Plus-Association)';
      justification = 'Polar with hydrogen bonding; CPA combines PR EOS with association term for HA.';
      equationTrail = [
        'Step 1: Hydrogen bonding detected',
        'Step 2: CPA selected over PR/SRK due to association term',
        `Step 3: CPA association term: Δa^assoc = Σ x_i Σ Σ Δg_ij^assoc g_ij`,
        `Step 4: At T=${T} K, P=${P} Pa, CPA captures HA accurately`
      ];
    } else {
      eosName = 'NRTL-RK';
      justification = 'Polar/HA system; NRTL-RK combines RK EOS with NRTL excess Gibbs energy.';
      equationTrail = [
        'Step 1: Polar/HA detected, no CPA flag',
        'Step 2: NRTL-RK selected: RK + NRTL excess term',
        `Step 3: At T=${T} K, P=${P} Pa, NRTL-RK captures activity coefficients`,
        'Step 4: Binary NRTL parameters required for each pair'
      ];
    }
  }
  // Non-polar hydrocarbon systems
  else {
    // High-pressure favor SRK over PR for some cases
    if (P > 10e6) {
      eosName = 'SRK (Soave-Redlich-Kwong)';
      justification = 'High-pressure hydrocarbon system; SRK typically more accurate than PR at high P.';
      equationTrail = [
        'Step 1: Non-polar hydrocarbon system',
        `Step 2: P=${P/1e6} MPa > 10 MPa threshold`,
        'Step 3: SRK selected over PR for high-pressure accuracy',
        'Step 4: α-function: α(T) = [1 + m(1 - sqrt(T_r))]^2'
      ];
    } else {
      eosName = 'PR (Peng-Robinson)';
      justification = 'Standard non-polar hydrocarbon system at moderate conditions.';
      equationTrail = [
        'Step 1: Non-polar hydrocarbon, moderate P and T',
        `Step 2: P=${P/1e6} MPa ≤ 10 MPa, T=${T} K`,
        'Step 3: PR selected as default for hydrocarbons',
        'Step 4: PR α-function with ω-dependent m parameter'
      ];
    }
  }

  return { eosName, justification, equationTrail };
}

export function cpaAssociationTerm(compound, T, moleFraction) {
  /**
   * Compute the CPA association term for a component.
   * 
   * CPA association term (Wertheim theory, 1st order):
   *   Δa^assoc / RT = Σ_i Σ_A Σ_B x_i Δg_A^B g_A^B
   * 
   * Where Δg_A^B = κ_A^B g_0(ε_AB/k, σ_AB) exp(ε_AB/kT) - 1
   */

  const { epsilon_AB, sigma_AB, kappa_A_B } = compound.associationParameters;

  // Compute characteristic function g_0 (Carnahan-Starling type)
  const volume = moleFraction.reduce((sum, x) => sum + x * sigma_AB**3, 0);
  const g_0 = 1 / (1 - volume);  // Simplified

  // Compute Δg_A^B
  const Delta_g = kappa_A_B * g_0 * Math.exp(epsilon_AB / T) - 1;

  // Association term contribution
  const delta_a_assoc = Delta_g * g_0;

  return delta_a_assoc;
}

export function verifyMaterialBalance(streams, components, tolerance = 1e-6) {
  /**
   * Verify material balance closure across all streams.
   * 
   * Reports per-stream and per-component closure error, and overall pass/fail.
   * 
   * Material balance: Σ F_i * z_i - Σ D_i * x_D,i - Σ B_i * x_B,i - Σ S_i * x_S,i = 0
   */

  const results = {
    overallError: 0,
    perStream: [],
    perComponent: {},
    pass: true
  };

  let totalError = 0;

  // For each stream
  for (const stream of streams) {
    const streamError = [];

    // For each component
    for (let k = 0; k < components.length; k++) {
      const comp = components[k];
      const z = stream.z ? stream.z[k] : 0;  // feed composition
      const d = stream.d ? stream.d[k] : 0;  // distillate
      const b = stream.b ? stream.b[k] : 0;  // bottoms
      const s = stream.s ? stream.s[k] : 0;  // side stream

      // Get flow rates
      const F = stream.F || 1;  // total feed flow
      const D = stream.D || 0;
      const B = stream.B || 0;
      const S = stream.S || 0;

      // Material balance error for this component
      const error = F * z - D * d - B * b - S * s;

      streamError.push(Math.abs(error));
      totalError += Math.abs(error);

      // Accumulate per-component
      if (!results.perComponent[comp]) {
        results.perComponent[comp] = 0;
      }
      results.perComponent[comp] += Math.abs(error);
    }

    results.perStream.push({
      streamId: stream.id || 'unknown',
      maxComponentError: streamError.length > 0 ? Math.max(...streamError) : 0,
      totalStreamError: streamError.reduce((a, b) => a + b, 0)
    });
  }

  results.overallError = totalError / (streams.length * components.length);
  results.pass = results.overallError < tolerance;

  return results;
}

export function verifyEnergyBalance(streams, components, tolerance = 1e-6) {
  /**
   * Verify energy balance closure across all streams.
   * 
   * Reports per-stream and per-component closure error, and overall pass/fail.
   * 
   * Energy balance: Σ F * H_F - Σ D * H_D - Σ B * H_B - Σ S * H_S = 0
   */

  const results = {
    overallError: 0,
    perStream: [],
    perComponent: {},
    pass: true
  };

  let totalError = 0;

  // For each stream
  for (const stream of streams) {
    const streamError = [];

    // For each component
    for (let k = 0; k < components.length; k++) {
      const comp = components[k];
      const z = stream.z ? stream.z[k] : 0;  // feed composition
      const d = stream.d ? stream.d[k] : 0;  // distillate
      const b = stream.b ? stream.b[k] : 0;  // bottoms
      const s = stream.s ? stream.s[k] : 0;  // side stream

      // Get flow rates and enthalpies
      const F = stream.F || 1;
      const D = stream.D || 0;
      const B = stream.B || 0;
      const S = stream.S || 0;

      // Get enthalpies (kJ/mol or kJ/kg - assumed consistent)
      const H_F = stream.H_F ? stream.H_F[k] : 0;
      const H_D = stream.H_D ? stream.H_D[k] : 0;
      const H_B = stream.H_B ? stream.H_B[k] : 0;
      const H_S = stream.H_S ? stream.H_S[k] : 0;

      // Energy balance error for this component
      const error = F * H_F - D * H_D - B * H_B - S * H_S;

      streamError.push(Math.abs(error));
      totalError += Math.abs(error);

      // Accumulate per-component
      if (!results.perComponent[comp]) {
        results.perComponent[comp] = 0;
      }
      results.perComponent[comp] += Math.abs(error);
    }

    results.perStream.push({
      streamId: stream.id || 'unknown',
      maxComponentError: streamError.length > 0 ? Math.max(...streamError) : 0,
      totalStreamError: streamError.reduce((a, b) => a + b, 0)
    });
  }

  results.overallError = totalError / (streams.length * components.length);
  results.pass = results.overallError < tolerance;

  return results;
}

export function solveRecycleLoop(f, x0, method = 'direct', maxIter = 100, tol = 1e-8, wegsteinGamma = 1.0) {
  /**
   * Solve a recycle loop with direct substitution or Wegstein acceleration.
   * 
   * Method 'direct': x_{k+1} = f(x_k)
   * Method 'wegstein': Wegstein acceleration with mixing parameter γ
   * 
   * Returns {x, history, converged, iterations}
   */

  let x = [...x0];
  const history = [JSON.parse(JSON.stringify(x))];
  let converged = false;
  let iterationCount = 0;

  for (let k = 0; k < maxIter; k++) {
    // Apply function
    const x_new = f(x);

    // Check convergence
    const residual = Math.max(...x_new.map((val, i) => Math.abs(val - x[i])));
    history.push(JSON.parse(JSON.stringify(x_new)));

    if (residual < tol) {
      converged = true;
      x = x_new;
      iterationCount = k + 1;
      break;
    }

    // Wegstein acceleration
    if (method === 'wegstein' && k > 0) {
      // Wegstein mixing: x_{k+1} = (1-γ) * x_k + γ * x_{k+1}^{new}
      // with γ from the most recent columns (simplified)
      const gamma = wegsteinGamma;
      for (let i = 0; i < x.length; i++) {
        x[i] = (1 - gamma) * x[i] + gamma * x_new[i];
      }
    } else {
      x = x_new;
    }
    iterationCount = k + 1;
  }

  return {
    x,
    history,
    converged,
    iterations: iterationCount
  };
}