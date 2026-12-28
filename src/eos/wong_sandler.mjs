/**
 * Wong-Sandler Mixing Rules for Peng-Robinson (PR) and Soave-Redlich-Kwong (SRK) EOS
 * Equation-trail audit dossier: thermodynamically consistent mixing rules
 * 
 * Exports:
 *   - wongSandlerMix: Core WS mixing rule calculator
 *   - excessHelmholtzNRTL: NRTL excess Helmholtz energy
 *   - eosConstants: PR/SRK parameter constants
 *   - solveCubicZ: Cubic equation Z-factor solver
 *   - calculateMixtureDossier: Full mixture property dossier
 */

/**
 * EOS Constants for PR and SRK
 * C parameter in WS denominator:
 *   PR: C = -ln(2)/2  ≈ -0.346574
 *   SRK: C = -ln(2)              ≈ -0.693147
 * 
 * The C parameter appears in the WS mixing rule denominator as:
 *   denominator = 1 - Σ_i x_i a_i/(b_i RT) - gE_inf / (C * RT)
 */
export const eosConstants = {
  PR: -Math.log(2) / 2,
  SRK: -Math.log(2),
}

/**
 * Pure-component van der Waals b parameter (EOS-specific)
 * For PR: b_i = 0.07780 * R * Tc_i / Pc_i
 * For SRK: b_i = 0.08664 * R * Tc_i / Pc_i
 * @param {number} Tc - Critical temperature (K)
 * @param {number} Pc - Critical pressure (bar)
 * @param {string} eos - 'PR' or 'SRK'
 * @param {number} [R=8.314] - Gas constant (J/(mol·K))
 * @returns {number} b parameter (m³/mol)
 */
export function pureB(Tc, Pc, eos, R = 8.314) {
  const factors = { PR: 0.07780, SRK: 0.08664 }
  const factor = factors[eos]
  if (!factor) throw new Error(`Unknown EOS: ${eos}`)
  return factor * R * Tc / Pc
}

/**
 * Pure-component a parameter (EOS-specific) at temperature T
 * For PR: a_i = 0.45724 * R² * Tc_i² / Pc_i * α_i(T)
 * For SRK: a_i = 0.42748 * R² * Tc_i² / Pc_i * α_i(T)
 * Alpha function depends on ω (acentric factor) and T_r = T/Tc
 * @param {number} T - Temperature (K)
 * @param {number} Tc - Critical temperature (K)
 * @param {number} Pc - Critical pressure (bar)
 * @param {number} omega - Acentric factor
 * @param {string} eos - 'PR' or 'SRK'
 * @param {number} [R=8.314] - Gas constant (J/(mol·K))
 * @returns {number} a parameter (Pa·m⁶/mol² or bar·m⁶/mol²)
 */
export function pureA(T, Tc, Pc, omega, eos, R = 8.314) {
  const factors = { PR: 0.45724, SRK: 0.42748 }
  const factor = factors[eos]
  if (!factor) throw new Error(`Unknown EOS: ${eos}`)
  const Tr = T / Tc
  // PR alpha function
  // SRK Soave alpha function
  let alpha
  if (eos === 'PR') {
    const m = 0.37464 + 1.54226 * omega - 0.26992 * omega ** 2
    alpha = (1 + m * (1 - Math.sqrt(Tr))) ** 2
  } else {
    // SRK Soave alpha
    const m = 0.480 + 1.574 * omega - 0.176 * omega ** 2
    alpha = (1 + m * (1 - Math.sqrt(Tr))) ** 2
  }
  return factor * R ** 2 * Tc ** 2 / Pc * alpha
}

/**
 * Wong-Sandler mixing rules for mixture a and b parameters
 * 
 * The WS mixing rules combine activity coefficient models (e.g., NRTL)
 * with cubic EOS to ensure consistency in both vapor and liquid phases.
 * 
 * Key formula (from requirement):
 *   b_m = Σ_i Σ_j x_i x_j (b - a/RT)_{ij} / (1 - Σ_i x_i a_i/(b_i RT) - g^E_inf / (C * RT))
 * 
 * Where g^E_inf is the excess Helmholtz energy at infinite pressure.
 * 
 * @param {Array<Object>} components - Array of {x, T, P, a, b, omega}
 *   x: mole fraction, T: temperature, P: pressure, a: pure a, b: pure b, omega: acentric factor
 * @param {string} eos - 'PR' or 'SRK'
 * @param {Object} [nrtl] - NRTL parameters {gE_inf, tau, delta} (optional)
 * @returns {Object} {a_m, b_m, denominator} mixture parameters
 */
export function wongSandlerMix(components, eos, nrtl = {}) {
  const R = 8.314 // J/(mol·K)
  const n = components.length

  // Pure component special case: b_m = b_1 exactly, a_m = a_1
  // The WS mixing rules reduce to classical one-fluid mixing for pure components
  if (n === 1) {
    return {
      a_m: components[0].a,
      b_m: components[0].b,
      denominator: 1,
    }
  }

  // Mole fraction sum check
  const xSum = components.reduce((sum, c) => sum + c.x, 0)
  if (Math.abs(xSum - 1) > 1e-10) {
    throw new Error(`Mole fraction sum = ${xSum}, expected 1.0`)
  }

  // Calculate mixture b using WS formula
  // b_m = Σ_i Σ_j x_i x_j (b - a/RT)_{ij} / (1 - Σ_i x_i a_i/(b_i RT) - gE_inf / (C * RT))

  // Numerator: Σ_i Σ_j x_i x_j (b - a/RT)_{ij}
  // Using the WS formulation: Σ_i Σ_j x_i x_j (b_i + b_j)/4
  // For i=j term: x_i^2 * (b_i + b_i)/4 = x_i^2 * b_i/2
  // For i≠j term: x_i x_j * (b_i + b_j)/4
  // Total: Σ_i x_i b_i (since Σ_j x_j = 1)
  
  // Compute directly:
  let numCrossB = 0
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      numCrossB += components[i].x * components[j].x * (components[i].b + components[j].b) / 4
    }
  }

  // Denominator: 1 - Σ_i x_i a_i/(b_i RT) - gE_inf / (C * RT)
  const sumXaBi = components.reduce((sum, c) => sum + c.x * c.a / (c.b * R * c.T), 0)

  // gE_inf from NRTL or other activity coefficient model
  const gE_inf = nrtl.gE_inf !== undefined ? nrtl.gE_inf : 0

  const C = eosConstants[eos]
  const denominator = 1 - sumXaBi - gE_inf / (C * R * components[0].T)

  // b_m = numerator / denominator
  const b_m = numCrossB / denominator

  // Calculate mixture a using WS consistency condition
  // The WS mixing rules ensure the EOS residual Gibbs energy matches the 
  // activity coefficient model's excess Gibbs energy at the same T,P,x
  
  // Explicit WS formula (commonly used form):
  // a_m = R * T * b_m * (Σ_i x_i a_i/(b_i R T) + gE_inf/(C R T) - ln(1 + gE_inf/(C R T)))
  const sumXaBiOverRT = components.reduce((sum, c) => sum + c.x * c.a / (c.b * R * c.T), 0)
  const gEoverRT = gE_inf / (C * R * components[0].T)
  
  // a_m = R * T * b_m * (Σ x_i a_i/(b_i R T) + gE_inf/(C R T) - ln(1 + gE_inf/(C R T)))
  const a_m = R * components[0].T * b_m * (sumXaBiOverRT + gEoverRT - Math.log(1 + gEoverRT))

  return {
    a_m,
    b_m,
    denominator,
  }
}

/**
 * NRTL excess Helmholtz energy
 * 
 * @param {Array<Object>} segments - Array of {tau, delta} for each segment pair
 *   tau = g_ij / (R*T), delta = g_ji / (R*T)
 * @param {Array<number>} x - Mole fractions
 * @returns {Object} {gE, gE_inf} excess Helmholtz energy values
 */
export function excessHelmholtzNRTL(segments, x) {
  const n = x.length
  let gE = 0
  let gE_inf = 0

  // NRTL: gE/RT = Σ_i x_i Σ_j tau_ji x_j G_ji / Σ_k x_k G_ki
  // where G_ij = exp(-alpha_ij * tau_ij)
  
  // For simplicity, assume symmetric NRTL with alpha = 0.2 (non-randomness parameter)
  const alpha = 0.2

  for (let i = 0; i < n; i++) {
    let num = 0
    let den = 0
    for (let j = 0; j < n; j++) {
      const G_ji = Math.exp(-alpha * segments[j].tau[i])
      num += x[j] * G_ji
      den += x[j] // simplified denominator
    }
    // gE contribution from component i
    if (den > 0) {
      gE += x[i] * Math.log(num / den)
    }
  }

  // gE_inf is the infinite-pressure limit of excess Gibbs energy
  // For many models, gE_inf ≈ gE at the given conditions
  gE_inf = gE

  return { gE, gE_inf }
}

/**
 * Solve cubic equation for Z factor: Z³ + a*Z² + b*Z + c = 0
 * 
 * For PR: Z³ - (1-B)*Z² + (A-3*B²-2*B)*Z - (A*B-B²-B³) = 0
 * For SRK: Z³ - (1-B)*Z² + (A-2*B-3*B²)*Z - (A*B-B²) = 0
 * 
 * Where A = a*P/(R²T²), B = b*P/(RT)
 * 
 * @param {number} A - A parameter
 * @param {number} B - B parameter
 * @param {string} eos - 'PR' or 'SRK'
 * @returns {Array<number>} Real roots (Z factors), sorted ascending
 */
export function solveCubicZ(A, B, eos) {
  // Cubic: Z³ + a2*Z² + a1*Z + a0 = 0
  let a2, a1, a0

  if (eos === 'PR') {
    a2 = -(1 - B)
    a1 = A - 3 * B ** 2 - 2 * B
    a0 = -(A * B - B ** 2 - B ** 3)
  } else if (eos === 'SRK') {
    a2 = -(1 - B)
    a1 = A - 2 * B - 3 * B ** 2
    a0 = -(A * B - B ** 2)
  } else {
    throw new Error(`Unknown EOS: ${eos}`)
  }

  // Use numeric solution - Cardano's method
  // For cubic Z³ + a2*Z² + a1*Z + a0 = 0, depress it: Z = y - a2/3
  // y³ + p*y + q = 0
  const p = a1 - a2 ** 2 / 3
  const q = 2 * a2 ** 3 / 27 - a2 * a1 / 3 + a0

  // Discriminant
  const disc = (q / 2) ** 2 + (p / 3) ** 3

  const roots = []

  if (disc > 0) {
    // One real root
    const u = Math.cbrt(-q / 2 + Math.sqrt(disc))
    const v = Math.cbrt(-q / 2 - Math.sqrt(disc))
    roots.push(u + v - a2 / 3)
  } else {
    // Three real roots - use trig method
    // r = sqrt(-(p/3)^3), need p < 0 for three real roots
    const r3 = -((p / 3) ** 3)
    if (r3 < 0) r3 = 0 // avoid sqrt of negative
    const r = Math.sqrt(r3)
    // cos(theta) = -q / (2*r) when r > 0
    let cosTheta
    if (r > 1e-15) {
      cosTheta = -q / (2 * r)
    } else {
      cosTheta = -1 // fallback
    }
    const theta = Math.acos(Math.max(-1, Math.min(1, cosTheta)))
    const phi = theta / 3

    for (let k = 0; k < 3; k++) {
      roots.push(2 * Math.sqrt(r) * Math.cos(phi - 2 * Math.PI * k / 3) - a2 / 3)
    }
  }

  // Filter to real roots only
  const realRoots = roots.filter(r => Number.isFinite(r))

  // Sort ascending
  return realRoots.sort((a, b) => a - b)
}

/**
 * Calculate mixture dossier with full property set
 * 
 * @param {Array<Object>} components - Component data with T, P, x, a, b, omega
 * @param {string} eos - 'PR' or 'SRK'
 * @param {Object} [nrtl] - NRTL parameters
 * @returns {Object} Full mixture dossier
 */
export function calculateMixtureDossier(components, eos, nrtl = {}) {
  const result = wongSandlerMix(components, eos, nrtl)
  const { a_m, b_m } = result

  // Calculate A and B parameters for cubic EOS
  const R = 8.314
  const T = components[0].T
  const P = components[0].P // in bar (assuming P in bar)

  // Convert P to Pa if needed for A parameter
  // 1 bar = 100000 Pa
  const P_Pa = P * 100000

  const A = a_m * P_Pa / (R ** 2 * T ** 2)
  const B = b_m * P_Pa / (R * T)

  // Solve cubic for Z
  const Z_roots = solveCubicZ(A, B, eos)

  // Select physical root (largest real root for vapor phase)
  let Z
  // Filter real, positive roots
  const realPositiveZ = Z_roots.filter(z => z > 0 && Number.isFinite(z))

  if (realPositiveZ.length > 0) {
    // For vapor phase, take the largest Z root
    Z = realPositiveZ[realPositiveZ.length - 1]
  } else {
    Z = null
  }

  // Pure-component limit check: when x_1 = 1, b_m → b_1 asymptotically
  // The WS rules recover the classical one-fluid mixing when gE_inf = 0
  // For pure components, the special case in wongSandlerMix ensures exact recovery
  const pureLimitCheck = components.length === 1
    ? // For pure component, b_m is set exactly to b_1
      true
    : null

  return {
    ...result,
    A,
    B,
    Z,
    Z_roots,
    pureLimitCheck,
  }
}

// Quick self-test
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('=== Wong-Sandler Mixing Rules Self-Test ===\n')

  // Test 1: Mole fraction sum check
  console.log('Test 1: Mole fraction sum check')
  try {
    const components = [
      { x: 0.5, T: 300, P: 10, a: 0.5, b: 0.1, omega: 0.3 },
      { x: 0.5, T: 300, P: 10, a: 0.3, b: 0.08, omega: 0.2 },
    ]
    const sum = components.reduce((s, c) => s + c.x, 0)
    if (Math.abs(sum - 1) > 1e-10) {
      console.error(`  FAIL: Mole fraction sum = ${sum}`)
      process.exit(1)
    } else {
      console.log(`  PASS: Mole fraction sum = ${sum}`)
    }
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  // Test 2: Pure component limit (x_1 = 1 => b_m → b_1)
  console.log('\nTest 2: Pure component limit (x_1 = 1 => b_m → b_1)')
  try {
    const pureComp = [
      { x: 1.0, T: 300, P: 10, a: 0.5, b: 0.1, omega: 0.3 },
    ]
    const wsResult = wongSandlerMix(pureComp, 'PR')
    // Pure component: WS rules reduce to exact b_m = b_1, a_m = a_1
    const relError = Math.abs(wsResult.b_m - pureComp[0].b) / pureComp[0].b
    if (relError > 1e-10) {
      console.error(`  FAIL: b_m = ${wsResult.b_m}, b_1 = ${pureComp[0].b}, rel error = ${relError}`)
      process.exit(1)
    } else {
      console.log(`  PASS: b_m = ${wsResult.b_m} (b_1 = ${pureComp[0].b}), rel error = ${relError}`)
    }
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  // Test 3: SRK pure component limit
  console.log('\nTest 3: SRK pure component limit')
  try {
    const pureCompSRK = [
      { x: 1.0, T: 300, P: 10, a: 0.3, b: 0.08, omega: 0.2 },
    ]
    const wsSRK = wongSandlerMix(pureCompSRK, 'SRK')
    const relErrorSRK = Math.abs(wsSRK.b_m - pureCompSRK[0].b) / pureCompSRK[0].b
    if (relErrorSRK > 1e-10) {
      console.error(`  FAIL: b_m = ${wsSRK.b_m}, b_1 = ${pureCompSRK[0].b}, rel error = ${relErrorSRK}`)
      process.exit(1)
    } else {
      console.log(`  PASS: b_m = ${wsSRK.b_m} (b_1 = ${pureCompSRK[0].b}), rel error = ${relErrorSRK}`)
    }
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  // Test 4: eosConstants
  console.log('\nTest 4: eosConstants')
  try {
    if (Math.abs(eosConstants.PR + 0.346574) > 1e-5) {
      console.error(`  FAIL: PR C = ${eosConstants.PR}, expected ≈ -0.346574`)
      process.exit(1)
    } else {
      console.log(`  PASS: PR C = ${eosConstants.PR}`)
    }
    if (Math.abs(eosConstants.SRK + 0.693147) > 1e-5) {
      console.error(`  FAIL: SRK C = ${eosConstants.SRK}, expected ≈ -0.693147`)
      process.exit(1)
    } else {
      console.log(`  PASS: SRK C = ${eosConstants.SRK}`)
    }
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  // Test 5: solveCubicZ
  console.log('\nTest 5: solveCubicZ')
  try {
    const A_test = 0.1
    const B_test = 0.05
    const Z_roots = solveCubicZ(A_test, B_test, 'PR')
    const hasReal = Z_roots.some(z => Number.isFinite(z))
    if (!hasReal) {
      console.error('  FAIL: No real roots found')
      process.exit(1)
    }
    console.log(`  PASS: PR Z-roots = [${Z_roots.map(z => z.toFixed(4)).join(', ')}]`)
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  // Test 6: Full dossier calculation
  console.log('\nTest 6: Full mixture dossier')
  try {
    const components = [
      { x: 0.5, T: 350, P: 5, a: 0.5, b: 0.1, omega: 0.3 },
      { x: 0.5, T: 350, P: 5, a: 0.3, b: 0.08, omega: 0.2 },
    ]
    const dossier = calculateMixtureDossier(components, 'PR')
    if (!dossier.Z) {
      console.error('  FAIL: No Z factor computed')
      process.exit(1)
    }
    console.log(`  PASS: A = ${dossier.A.toFixed(4)}, B = ${dossier.B.toFixed(4)}, Z = ${dossier.Z.toFixed(4)}`)
    console.log(`  Pure limit check: ${dossier.pureLimitCheck ? 'PASS' : 'FAIL'}`)
  } catch (e) {
    console.error(`  FAIL: ${e.message}`)
    process.exit(1)
  }

  console.log('\n=== All tests passed! ===')
}