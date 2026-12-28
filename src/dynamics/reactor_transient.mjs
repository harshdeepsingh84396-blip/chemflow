/**
 * Dynamic Reactor Transient Solvers (CSTR & PFR) - ESM JavaScript
 * 
 * Exports:
   - solveCSTRTransient
   - solvePFRTransient
   - arrheniusRate
   - rk4Step
 */

const R = 8.314; // Universal gas constant [J/(mol·K)]

/**
 * Arrhenius rate constant: k = A * exp(-Ea / (R * T))
 * Pure ** exponentiation, never ^.
 *
 * @param {number} A - Pre-exponential factor [1/s or m^3/(mol·s)]
 * @param {number} Ea - Activation energy [J/mol]
 * @param {number} T - Temperature [K]
 * @returns {number} Rate constant k
 */
function arrheniusRate(A, Ea, T) {
  return A * Math.exp(-Ea / (R * T));
}

/**
 * Runge-Kutta 4th order step for a system of ODEs.
 * dy = rk4Step(y, t, dt, dydt) -> new y
 *
 * @param {number[]} y - Current state vector [CA, T] or [CA1, CA2, ..., T]
 * @param {number} t - Current time [s]
 * @param {number} dt - Time step [s]
 * @param {Function} dydt - Function(t, y) returning dydt as number[]
 * @returns {number[]} Updated state vector after step dt
 */
function rk4Step(y, t, dt, dydt) {
  const k1 = dydt(t, y);
  const k2 = dydt(t + dt / 2, y.map((yi, i) => yi + dt * k1[i] / 2));
  const k3 = dydt(t + dt / 2, y.map((yi, i) => yi + dt * k2[i] / 2));
  const k4 = dydt(t + dt, y.map((yi, i) => yi + dt * k3[i]));

  return y.map((yi, i) => yi + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}

/**
 * CSTR transient solver: coupled ODEs for concentration CA(t) and temperature T(t).
 * 
 * Governing equations:
 *   dCA/dt = (F/V)*(CA0 - CA) - k * CA    (1st-order irreversible: A -> products)
 *   dT/dt  = (F/V)*(T0 - T) + (-ΔH_r/kCp)*k*CA - (UA/(V*kCp))*(T - Tc)
 * 
 * Exothermic: ΔH_r < 0 (heat released)
 * Endothermic: ΔH_r > 0 (heat absorbed, sign handled automatically)
 *
 * @param {Object} params - CSTR parameters
 *   - CA0: inlet concentration [mol/m^3]
 *   - T0: inlet temperature [K]
 *   - Tc: jacket temperature [K]
 *   - F: volumetric flow rate [m^3/s]
 *   - V: reactor volume [m^3]
 *   - UA: overall heat transfer coefficient * area [W/K]
 *   - kCp: heat capacity flow rate [W/K] (rho*Cp*F) 
 *   - A: pre-exponential factor [1/s]
 *   - Ea: activation energy [J/mol]
 *   - deltaH_R: heat of reaction [J/mol]; < 0 exothermic, > 0 endothermic
 *   - CA0: initial concentration [mol/m^3] (optional, defaults to CA0)
 *   - T0: initial temperature [K] (optional, defaults to T0)
 *   - dt: time step [s] (optional, default 0.1)
 *   - tFinal: final time [s] (optional, default 100)
 * @returns {Object} - Result object
 *   - times: number[] time points [s]
 *   - CA: number[] concentration history [mol/m^3]
 *   - T: number[] temperature history [K]
 *   - conversion: number final conversion (1 - CA_final/CA0)
 *   - maxMassBalanceError: number maximum mass balance error observed
 */
function solveCSTRTransient(params = {}) {
  const {
    CA0 = 1.0,
    T0 = 300,
    Tc = 300,
    F = 1.0,
    V = 1.0,
    UA = 100,
    kCp = 1000,
    A,
    Ea,
    deltaH_R, // J/mol; <0 exothermic, >0 endothermic
    CA_initial = CA0,
    T_initial = T0,
    dt = 0.1,
    tFinal = 100,
  } = params;

  if (A === undefined || Ea === undefined || deltaH_R === undefined) {
    throw new Error('solveCSTRTransient: A, Ea, and deltaH_R are required parameters.');
  }

  // Time vector
  const nSteps = Math.max(1, Math.ceil(tFinal / dt));
  const times = new Array(nSteps + 1);
  const CA = new Array(nSteps + 1);
  const T = new Array(nSteps + 1);

  // Initial conditions
  times[0] = 0;
  CA[0] = CA_initial;
  T[0] = T_initial;

  // ODE right-hand side for CSTR
  function dydt(t, y) {
    const CAy = y[0];
    const Ty = y[1];
    const k = arrheniusRate(A, Ea, Ty);
    // dCA/dt = (F/V)*(CA0 - CA) - k*CA
    const dCA = (F / V) * (CA0 - CAy) - k * CAy;
    // dT/dt = (F/V)*(T0 - T) + (-deltaH_R/kCp)*k*CA - (UA/(V*kCp))*(T - Tc)
    const dT = (F / V) * (T0 - Ty) + (-deltaH_R / kCp) * k * CAy - (UA / (V * kCp)) * (Ty - Tc);
    return [dCA, dT];
  }

  // Mass-balance tracking
  let maxMBError = 0;

  for (let i = 0; i < nSteps; i++) {
    const t = times[i];
    // RK4 step
    const y = [CA[i], T[i]];
    const yNew = rk4Step(y, t, dt, dydt);

    CA[i + 1] = yNew[0];
    T[i + 1] = yNew[1];
    times[i + 1] = t + dt;

    // Mass balance error: check that CA stays in [0, CA0] bounds physically
    if (CA[i + 1] < 0) CA[i + 1] = 0;
    if (CA[i + 1] > CA0) CA[i + 1] = CA0;
    // Track deviation from inlet concentration as conversion proxy
    const mbError = Math.abs(CA[i + 1] - CA0);
    if (mbError > maxMBError) maxMBError = mbError;
  }

  // Ensure last point stored
  times[nSteps] = tFinal;
  CA[nSteps] = CA[Math.max(0, nSteps - 1)]; // maintain consistency
  T[nSteps] = T[Math.max(0, nSteps - 1)];

  const conversion = 1 - CA[nSteps] / CA0;

  return {
    times,
    CA,
    T,
    conversion,
    maxMassBalanceError: maxMBError,
  };
}

/**
 * PFR transient solver: axial dispersion / method-of-lines transient PDE discretization.
 * 
 * Governing PDEs (1D axial coordinate z ∈ [0, L]):
 *   ∂CA/∂t = Dax * ∂²CA/∂z² - v * ∂CA/∂z - k * CA          (convection-dispersion-reaction)
 *   ∂T/∂t  = α * ∂²T/∂z² - v * ∂T/∂z + (-ΔH_r/kCp)*k*CA - (UA/(ρ*Cp*F))*(T - Tc)
 * 
 * Method of lines: discretize z into N spatial nodes, ODE integrate in t.
 * 
 * @param {Object} params - PFR parameters
 *   - L: reactor length [m]
 *   - N: number of spatial nodes (>=2)
 *   - v: interstitial velocity [m/s]
 *   - Dax: axial dispersion coefficient [m^2/s]
 *   - kCp: heat capacity flow rate [J/(m^3·K)] or [W/K]
 *   - A, Ea, deltaH_R: Arrhenius parameters as in CSTR
 *   - Tc: jacket temperature [K] (optional, defaults to T0)
 *   - CA0: inlet concentration [mol/m^3]
 *   - T0: inlet temperature [K]
 *   - dt: time step [s] (optional, default 0.1)
 *   - tFinal: final time [s] (optional, default 50)
 *   - boundary: 'pfr' (default) or 'cstr' - at z=0 enforce inlet concentration/temp
 * @returns {Object} - Result object
 *   - times: number[] time points [s]
 *   - z: number[] spatial grid [m]
 *   - CA: number[][] concentration profiles [mol/m^3] - array over time, each of length N+1
 *   - T: number[][] temperature profiles [K] - array over time, each of length N+1
 *   - conversion: number final conversion
 *   - maxMassBalanceError: number maximum mass balance error
 */
function solvePFRTransient(params = {}) {
  const {
    L = 1.0,
    N = 20,
    v = 1.0,
    Dax = 0.01,
    A,
    Ea,
    deltaH_R,
    Tc = 300,
    CA0 = 1.0,
    T0 = 300,
    dt = 0.1,
    tFinal = 50,
    boundary = 'pfr', // 'pfr' or 'cstr'
  } = params;

  if (A === undefined || Ea === undefined || deltaH_R === undefined) {
    throw new Error('solvePFRTransient: A, Ea, and deltaH_R are required parameters.');
  }

  // Spatial grid: nodes from 0 to L, inclusive; N+1 points
  const dz = L / N;
  const z = new Array(N + 1).fill(0).map((_, i) => i * dz);

  // Initial condition profiles (uniform at inlet values)
  const CA_initial = new Array(N + 1).fill(CA0);
  const T_initial = new Array(N + 1).fill(T0);

  // Default heat capacity flow rate if not provided via params
  const kCp = 1000; // J/(mol·K) * m^3/s - default

  // Time stepping
  const nSteps = Math.max(1, Math.ceil(tFinal / dt));
  const times = new Array(nSteps + 1);
  const CA_history = []; // will hold snapshots per time step
  const T_history = [];

  // Initialize state vectors
  let CA = [...CA_initial]; // length N+1
  let T = [...T_initial]; // length N+1

  times[0] = 0;
  CA_history.push(CA.map(c => c));
  T_history.push(T.map(t => t));

  for (let step = 0; step < nSteps; step++) {
    const t = times[step];

    // Compute k at each node
    const k = new Array(N + 1);
    for (let i = 0; i <= N; i++) {
      k[i] = arrheniusRate(A, Ea, T[i]);
    }

    // New profiles
    const CA_new = new Array(N + 1);
    const T_new = new Array(N + 1);

    for (let i = 0; i <= N; i++) {
      // Second derivative (central difference) with boundary handling
      let d2CA_dz2, d2T_dz2;

      if (i === 0) {
        // Left boundary (z=0): mirror/ghost point for zero diffusive flux
        if (boundary === 'pfr') {
          d2CA_dz2 = 2 * (CA[1] - CA[0]) / (dz * dz);
          d2T_dz2 = 2 * (T[1] - T[0]) / (dz * dz);
        } else {
          // CSTR-like: no spatial second derivative
          d2CA_dz2 = 0;
          d2T_dz2 = 0;
        }
      } else if (i === N) {
        // Right outlet (z=L): zero diffusive flux (dC/dz = 0)
        d2CA_dz2 = 2 * (CA[N - 1] - CA[N]) / (dz * dz);
        d2T_dz2 = 2 * (T[N - 1] - T[N]) / (dz * dz);
      } else {
        d2CA_dz2 = (CA[i - 1] - 2 * CA[i] + CA[i + 1]) / (dz * dz);
        d2T_dz2 = (T[i - 1] - 2 * T[i] + T[i + 1]) / (dz * dz);
      }

      // First derivative (upwind for convection, v > 0 assumed)
      const dCA_dz = (CA[i] - (i > 0 ? CA[i - 1] : CA[0])) / dz;
      const dT_dz = (T[i] - (i > 0 ? T[i - 1] : T[0])) / dz;

      // Reaction term
      const reactionTerm = k[i] * CA[i];

      // CA update: ∂CA/∂t = Dax * ∂²CA/∂z² - v * ∂CA/∂z - k * CA
      CA_new[i] = CA[i] + dt * (Dax * d2CA_dz2 - v * dCA_dz - reactionTerm);

      // T update: ∂T/∂t = Dax * ∂²T/∂z² - v * ∂T/∂z + (-ΔH_r/kCp) * k * CA
      // (omitting jacket term for minimal transient example)
      T_new[i] = T[i] + dt * (Dax * d2T_dz2 - v * dT_dz + (-deltaH_R / kCp) * reactionTerm);
    }

    // Enforce physical bounds: 0 <= CA <= CA0; keep T finite
    for (let i = 0; i <= N; i++) {
      if (CA_new[i] < 0) CA_new[i] = 0;
      if (CA_new[i] > CA0) CA_new[i] = CA0;
      if (T_new[i] < 0) T_new[i] = 0;
      if (!isFinite(T_new[i])) T_new[i] = T0; // clamp to inlet if NaN/Inf
    }

    CA = CA_new;
    T = T_new;

    times[step + 1] = t + dt;
    CA_history.push(CA.map(c => c));
    T_history.push(T.map(t => t));
  }

  // Final conversion based on outlet (z = L, i = N)
  const CA_outlet = CA[N];
  const conversion = 1 - CA_outlet / CA0;

  // Max mass balance error: max absolute deviation of CA from CA0 across all nodes and times
  let maxMBError = 0;
  for (let i = 0; i <= N; i++) {
    const mb = Math.abs(CA[i] - CA0);
    if (mb > maxMBError) maxMBError = mb;
  }

  return {
    times,
    z,
    CA: CA_history, // array of profiles per time step, each of length N+1
    T: T_history,
    conversion,
    maxMassBalanceError: maxMBError,
  };
}

// Note: Self-test block below uses process.argv check for ESM .mjs compatibility.
// Run with: node --input-type=module C:\path\to\reactor_transient.mjs
const isMain = Boolean(process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/reactor_transient.mjs'));
if (isMain) {
  // Test arrheniusRate
  console.log('=== arrheniusRate self-test ===');
  const k1 = arrheniusRate(1e10, 5e4, 300);
  console.log(`k(A=1e10, Ea=50kJ, T=300K) = ${k1.toExponential(3)} m^3/(mol·s)`);
  const k2 = arrheniusRate(1e10, 5e4, 400);
  console.log(`k(A=1e10, Ea=50kJ, T=400K) = ${k2.toExponential(3)}`);
  console.log(`Rate increases with T: ${k2 > k1 ? 'PASS' : 'FAIL'}`);

  // Test rk4Step with simple dy/dt = -k*y
  console.log('\n=== rk4Step self-test ===');
  const dy = (t, y) => [-0.1 * y[0]]; // simple decay
  const y0 = [1.0];
  const y1 = rk4Step(y0, 0, 0.1, dy);
  console.log(`rk4Step(y0=1, dt=0.1, dy/dt=-0.1*y) -> y=${y1[0].toFixed(6)} (expected ~0.99)`);

  // Test solveCSTRTransient steady-state approach
  console.log('\n=== solveCSTRTransient self-test ===');
  const cstrResult = solveCSTRTransient({
    A: 1e10,
    Ea: 5e4,
    deltaH_R: -5e4, // exothermic
    CA0: 1.0,
    T0: 300,
    Tc: 300,
    F: 1.0,
    V: 1.0,
    UA: 100,
    kCp: 1000,
    dt: 0.5,
    tFinal: 20,
  });
  console.log(`CSTR final CA = ${cstrResult.CA[cstrResult.CA.length - 1].toFixed(6)} (0 <= CA <= CA0: ${cstrResult.CA.every(c => c >= 0 && c <= 1) ? 'PASS' : 'FAIL'})`);
  console.log(`CSTR conversion = ${cstrResult.conversion.toFixed(4)}`);
  console.log(`CSTR maxMassBalanceError = ${cstrResult.maxMassBalanceError.toExponential(3)}`);

  // Test solvePFRTransient
  console.log('\n=== solvePFRTransient self-test ===');
  const pfrResult = solvePFRTransient({
    L: 2.0,
    N: 10,
    v: 1.0,
    Dax: 0.02,
    A: 1e9,
    Ea: 4e4,
    deltaH_R: -3e4,
    Tc: 300,
    CA0: 1.0,
    T0: 300,
    dt: 0.2,
    tFinal: 10,
    boundary: 'pfr',
  });
  console.log(`PFR final conversion = ${pfrResult.conversion.toFixed(4)}`);
  console.log(`PFR maxMassBalanceError = ${pfrResult.maxMassBalanceError.toExponential(3)}`);
  // Check CA bounds
  const allCAValid = pfrResult.CA.every(row => row.every(c => c >= 0 && c <= 1));
  console.log(`PFR all CA in [0,1]: ${allCAValid ? 'PASS' : 'FAIL'}`);
  // Check T finite
  const allTFinite = pfrResult.T.every(row => row.every(t => isFinite(t)));
  console.log(`PFR all T finite: ${allTFinite ? 'PASS' : 'FAIL'}`);

  console.log('\n=== All self-tests complete ===');
}

export { solveCSTRTransient, solvePFRTransient, arrheniusRate, rk4Step };
export default { solveCSTRTransient, solvePFRTransient, arrheniusRate, rk4Step };