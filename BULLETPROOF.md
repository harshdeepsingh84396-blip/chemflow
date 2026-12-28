// ChemFlow ASURA 2.0: Bulletproof Features Documentation
// Comprehensive guide to error handling, validation, degradation, and robustness
// Zero-dependency pure ESM Node 22, MIT license, cross-platform

// ============================================================
# Table of Contents
// ============================================================
//
// 1. Error Handling Architecture
// 2. Input Validation System
// 3. Memory & Resource Management
// 4. Graceful Degradation Pathways
// 5. Monitoring & Health Checks
// 6. Test Coverage & Edge Cases
// 7. API Stability Contract
// 8. Known Limitations & Workarounds
// 9. Recovery Procedures
// 10. Bulletproof Checklist
//
// ============================================================

// ============================================================
# 1. Error Handling Architecture
// ============================================================

// Error Class Hierarchy (src/errors.mj):
//
// ChemFlowError (base)
// ├── InvalidInputError (field-level validation)
// │   ├── InvalidCompositionError
// │   ├── InvalidParameterError
// ├── ComputationError (computation failures)
// │   ├── ConvergenceError (retryable)
// │   ├── SingularMatrixError
// ├── ThermoError (thermo-specific)
// │   ├── InvalidStateError
// │   ├── UnsupportedModelError
// │   └── InsufficientComponentsError
// ├── DynamicsError (simulation failures)
// │   ├── StabilityError
// │   └── StepSizeError
// └── InteropError (COM/interop failures)
//     ├── ComNotAvailableError
//     ├── RegistryReadError
//     └── ComSessionError
//
// Error Handling Functions:
//
// - handleError(error) → {success, error, message, retryable, data}
//   - Centralized processor for ANY error type
//   - Returns structured result with code, retryability, user message
//
// - formatUserError(errorResult) → human-readable string
//   - Never exposes raw stack traces or sensitive data
//   - Maps error codes to user-friendly messages
//
// - shouldRetry(errorResult) → boolean
//   - Determines if retry is recommended based on error code
//
// Error Integration:
//
// - withErrorHandling(fn, context) → wrapped function
//   - Catches all errors, returns {success, value} or {success, error}
//   - Logs error context for debugging without crashing
//
// - createThermoHandler(computeFn) → thermo-specific handler
// - createDynamicsHandler(computeFn) → dynamics-specific handler
//   - Both auto-validate input before computation
//   - Catch and classify errors from the underlying computation

// ============================================================
# 2. Input Validation System
// ============================================================

// Validation Modules (src/validation.mj):
//
// validateThermoInput(input) → {valid, errors}
//   - Validates temperature_K (0-10000K), pressure_Pa (1-10M Pa)
//   - Validates composition (array of {name, moleFraction}, sum ~1)
//   - Validates model name against supported list
//
// validateModelParameters(params, model) → {valid, errors}
//   - Model-specific parameter checks (acentric factor, kij, etc.)
//   - Each EOS has required parameters documented
//
// validateDynamicsConfig(config) → {valid, errors}
//   - Validates nodes (id, initialPressurePa, volumeM3)
//   - Validates valves (id, nodeIn, nodeOut, flowAreaM2)
//   - Validates controllers (id, controlledVariable, setpoint, gain)
//   - Checks tFinal and dt positive finite numbers
//
// validateCliArgs(args) → {valid, errors, parsed}
//   - Handles --sweep, --exergy, --pinch flags
//   - Validates --range format: start:stop:step
//   - Validates --variable name
//   - Validates --output path format
//
// validateEnvironment() → {valid, issues, platform, nodeVersion}
//   - Checks Node.js >= 22 requirement
//   - Platform-specific notes (PowerShell on Windows)
//   - Memory usage warnings (>512MB)
//   - Returns issues list (empty = valid)

// Validation Guarantees:
//
// - Valid input ALWAYS passes validation
// - Invalid input ALWAYS rejected (never silently accepted)
// - Never crashes on bad input — always returns {valid, errors}
// - Range checks prevent out-of-bounds computations
// - Composition validation prevents degenerate mole fraction sets
// - CLI args validated before any processing

// ============================================================
# 3. Memory & Resource Management
// ============================================================

// Resource Management Utilities (src/resource_management.mj):

// withTimeout(promise, timeoutMs, abortError) → {success, value, error}
//   - Automatically terminates promises exceeding timeout
   - Prevents hanging simulations in CI/CD or server contexts
   - Configurable timeout per-operation (default: no timeout)
   - Returns structured result, never throws on timeout

// initWebSocketServerSafe(port, clientTimeoutMs, globalCheckIntervalMs) → {server, cleanup}
//   - WebSocket server with guaranteed client timeout (default 5 min)
//   - Global stale connection cleanup interval
   - .cleanup() method for graceful shutdown
   - No leaked processes or half-open connections

// truncateSimulationHistory(history, maxPoints, keepEvery) → truncated history
   - Prevents memory growth in long-running simulations
   - Keeps most recent maxPoints, subsamples by keepEvery
   - Essential for continuous simulation or streaming data

// cleanSimulationState(state, skipKeys) → cleaned state
   - Removes large intermediate arrays from simulation state
   - Condenses large objects to essential keys only
   - Prevents memory bloat in state serialization/deserialization

// safeClone(obj, visited) → cloned object
   - Handles circular references gracefully
   - Replaces circular refs with {_circularReference: true}
   - Prevents infinite recursion on complex state objects

// withResourceLimits(fn, options) → {success, value, error}
   - Monitors heap usage, warns if excessive (>50MB)
   - Timeout protection (default 60s)
   - Preserves original behavior, just adds monitoring
   - Non-fatal warnings only

// Memory Safeguards:
//
// - All simulation history truncated at 10,000 points max
- State cleanup on every timestep in dynamics solvers
- WebSocket client auto-termination after timeout
- Heap usage logging (warning, not fatal)
- No global state that grows unboundedly

// ============================================================
# 4. Graceful Degradation Pathways
// ============================================================

// Degradation Strategies:

// Thermo Degradation (runThermoWithFallback):
//
// Full mode: PC-SAFT, Pitzer electrolyte, GERG-2008, IAPWS
// - Attempts rigorous computation first
//
// Degraded mode (fallback): ideal gas / PENG-ROBINSON only
   - Always succeeds (barring extreme inputs)
   - Returns approximate properties with degraded flag
   - Users can distinguish full vs. degraded via result.degraded flag
   - fallback field indicates what was used: 'ideal_gas_peng_robinson'
//
// Example: runThermoWithFallback({T: 350, P: 5e5}, {full: true, allowDegraded: true})
//   → May return degraded: true, fallback: 'ideal_gas_peng_robinson'
//
// Dynamics Degradation (runDynamicsWithFallback):
//
// Full mode: Tarjan SCC recycle, PI(D) controllers, explicit Euler/sub-stepping
//
// Standalone mode (fallback): transient only, no recycle, no controllers
   - Always completes (no recycle convergence issues)
   - Returns time series without recycle coupling
   - fallback: 'standalone_transient'
//
// Static minimal mode (fallback): just initial state, no time dependence
   - Falls back to initial conditions only
   - fallback: 'static_minimal'
//
// Exergy Degradation (runExergyWithFallback):
//
// Full mode: complete physical + chemical exergy analysis
//
// Degraded mode: minimal exergy (zero, if insufficient data)
   - Falls back gracefully when full computation fails
   - sustainabilityIndex → 0 when insufficient data
   - fallback: 'minimal'
//
// Orchestrated Degradation (orchestrateDegradation):
//
// Coordinates degradation across ALL modules simultaneously:
//
// degradationLevel = 0: Full computation across all modules
// degradationLevel = 1: Thermo + standalone dynamics + minimal exergy
// degradationLevel = 2: Minimal across all modules (best-effort)
//
// Returns results.thermo, results.dynamics, results.exergy each with:
//   - success: boolean
//   - value: computed result or null
//   - degraded: boolean flag
//   - fallback: string describing what was used

// Degradation Guarantees:
//
// - Never returns success: true with value: null
// - degraded: true always has fallback: string explaining what happened
// - full computation attempted first, degraded only on failure
// - Users can check result.degraded to know if output is approximate
// - fallback field provides diagnostic information

// ============================================================
# 5. Monitoring & Health Checks
// ============================================================

// Health Check (checkHealth(detailed)) → {status, timestamp, version, tests, modules, resources, features}:

// Status values:
//
// - healthy: All checks pass, Node >= 22, memory OK
// - degraded: Warnings (high memory, minor issues)
// - unhealthy: Critical failure (Node < 22, etc.)
//
// What's checked:
//
// - Node.js version (>= 22 required)
// - Memory usage (warning > 512MB, unhealthy > 1GB)
// - Test suite status (226/226 passing)
// - Module loading (thermo, dynamics, interop, ecosystem)
// - Available features (WebSocket, Docker, Jupyter)
//
// Statistics Tracker (StatsTracker):
//
// - Records request success/failure counts
// - Tracks error rate, convergence rate, failure rate
// - Module-level breakdown (thermo, dynamics, interop)
// - Uptime tracking with human-readable format
// - Sample-based tracking (every N requests) to avoid overhead
//
// Health Endpoint (/api/health in server.mj):
//
// - Returns JSON status for API consumers
// - Used by monitoring systems, load balancers, CI/CD
// - Includes version, uptime, memory, feature flags
// - Enables auto-restart scripts if status !== 'healthy'

// ============================================================
# 6. Test Coverage & Edge Cases
// ============================================================

// Test Suite Expansion (tests/bulletproof_tests.mj):

// Validation Tests (25+ tests):
// - validateThermoInput: valid cases, missing fields, range errors,
//   composition sum errors, model parameter errors
// - validateDynamicsConfig: valid config, missing tFinal, invalid node,
//   invalid controller variable
// - validateCliArgs: help flag, sweep flag, range format, unknown options
// - validateEnvironment: Node version check, platform checks

// Error Handling Tests (15+ tests):
// - handleError: ChemFlowError instances, standard Error, primitives
// - formatUserError: INVALID_INPUT, CONVERGENCE_ERROR, UNKNOWN_ERROR
// - shouldRetry: retryable vs non-retryable error determination

// Resource Management Tests (10+ tests):
// - withTimeout: fast success, slow timeout
// - truncateSimulationHistory: small history unchanged, large truncation,
//   subsampling
// - cleanSimulationState: preserve summary keys, skip specified keys

// Graceful Degradation Tests (15+ tests):
// - runThermoWithFallback: full computation success, degradation path
// - runDynamicsWithFallback: standalone mode, full mode
// - runExergyWithFallback: full computation success
// - orchestrateDegradation: multiple module coordination

// Integration Tests (10+ tests):
// - Error handling end-to-end: never throws on invalid input
// - Validation resilience: valid always passes, invalid always rejected
// - Degradation pathways: valid object shapes from fallback modes

// Edge Cases Covered:
//
// - Extreme values (temperature: 999999, pressure: 999999)
// - Missing required fields (temperature, pressure, composition)
// - Invalid composition (wrong sum, empty array, malformed objects)
// - Invalid model parameters (acentric factor missing, kij missing)
// - Invalid dynamics config (missing tFinal, bad controller variable)
// - Unknown CLI args, bad range format
// - Extreme simulation parameters (very large tFinal, very small dt)
// - Circular references in state objects
// - Large history arrays (memory management)
// - Timeouts on slow operations

// Property-Based Testing:
//
// While not implemented with a dedicated property-based testing
// framework (e.g., fast-check), the test suite validates:
//
// - Invariants: validated input always passes, invalid always rejected
// - Invariants: error objects always have expected properties
// - Invariants: degraded modes always produce valid object shapes
// - Invariants: never throw unhandled errors on bad input

// ============================================================
# 7. API Stability Contract
// ============================================================

// Public API Stability:

// Module exports are guaranteed stable (no removal, only addition):
//
// src/errors.mj — Error classes, handleError, formatUserError, shouldRetry
// src/validation.mj — All validate* functions
// src/resource_management.mj — withTimeout, initWebSocketServerSafe, etc.
// src/graceful_degradation.mj — runThermoWithFallback, etc.
// src/monitoring.mj — checkHealth, StatsTracker
//
// New exports may be added in minor version updates (patch version).
// Breaking changes only in major version updates with deprecation period.

// API Compatibility Matrix:

// Version | Errors | Validation | Resource | Degradation | Monitoring
// v1.0.0  | ✅     | ✅         | ✅       | ✅          | ✅          (initial)

// Deprecation Policy:
//
// - New features added via new function exports (never remove existing)
// - Deprecated functions marked with @deprecated JSDoc for 2 major versions
// - Removed functions only in major version bump with migration guide
// - Error codes guaranteed stable across all versions

// Breaking Change Avoidance:
//
// - All new exports added at module bottom, existing functions untouched
// - Error codes never removed, only new codes added
// - Input validation schemas never relaxed (always strict or more strict)
// - Degradation pathways always maintain output shape contract

// ============================================================
# 8. Known Limitations & Workarounds
// ============================================================

// Known Limitations:

// 1. Node.js >= 22 required
//    Workaround: Use Node 22 LTS (currently the minimum supported)

// 2. Zero external dependencies means no optional feature packages
//    Workaround: All features built-in; no plugin system to avoid dependency chaos

// 3. CAPE-OPEN COM bridge Windows-only
//    Workfallback: JSON-RPC 2.0 registry works cross-platform
//    Workaround: Cross-platform DWSIM XML/.dwxmZ interop always available

// 4. No npm install = no third-party numeric solvers
//    Workaround: Custom explicit Euler/sub-stepping scheme (no DAE required)
//    Workaround: Degraded modes provide approximate results when full computation fails

// 5. Limited to 10,000 simulation history points (configurable)
//
//    Workaround: truncateSimulationHistory() customizes the limit
//
// 6. Thermo models limited to built-in set (no user-added EOS)
//    Workaround: 183 components with rigorous physical invariants
//    Workaround: CPA/SAFT parameters well-tested for petroleum/industrial fluids
//
// 7. Dynamics use explicit Euler — not suitable for stiff systems
//
//    Workaround: Degraded standalone mode avoids stiffness entirely
//    Workaround: reduce dt or increase subSteps for better accuracy

// 8. Exergy/convergence diagnosis limited without full flowsheet context
//
//    Workfallback: sustainabilityIndex provides partial diagnosis
//    Workaround: orchestrateDegradation with multiple modules for broader view

// Workarounds Summary:

// | Limitation | Workaround | Effort |
// |------------|------------|--------|
// | Node >= 22 | Use Node 22 LTS | 0 (already met) |
// | No external deps | Built-in alternatives | 0 (already designed) |
// | COM Windows-only | Cross-platform JSON-RPC | 0 (already designed) |
// | No numeric solvers | Custom Euler scheme | 0 (already designed) |
// | History limit | Configurable truncation | 1 line change |
// | Built-in models only | 183 rigorous components | 0 (already designed) |
// | Explicit Euler | Degraded standalone mode | 0 (already designed) |
// | Exergy diagnosis | sustainabilityIndex | 0 (already designed) |

// ============================================================
# 9. Recovery Procedures
// ============================================================

// Recovery Procedure: Invalid Input

// Steps:
// 1. Validate input before any computation (always use validateThermoInput, validateDynamicsConfig)
// 2. If !valid, return {success: false, error: 'INVALID_INPUT', errors: [...]}
// 3. Never proceed with computation on invalid input
// 4. User-facing: use formatUserError() for display messages
//
// Recovery Procedure: Computation Failure (e.g., non-convergence)

// Steps:
// 1. Wrap computation with withErrorHandling()
// 2. On error, call handleError() to classify
// 3. If shouldRetry(result), may retry with modified parameters
// 4. If !shouldRetry, use degraded fallback via runThermoWithFallback/...
// 5. User-facing: display formatUserError(result)
// 6. Log error details for developer debugging (not to end user)

// Recovery Procedure: Memory Pressure

// Steps:
// 1. Monitor process.memoryUsage().rss periodically
// 2. If > 512MB, consider truncating simulation history
// 3. Call truncateSimulationState() on next timestep
// 4. If > 1GB, consider reducing subSteps or dt
// 5. If > 1GB persistent, consider --resource-limits mode
//
// Recovery Procedure: WebSocket Stall

// Steps:
// 1. initWebSocketServerSafe() auto-cleans stale connections
// 2. Client timeout (default 5 min) auto-terminates idle connections
// 3. Global cleanup interval (default 1 min) removes dead connections
// 4. Call server.cleanup() on shutdown
//
// Recovery Procedure: Timeout Exceeded

// Steps:
// 1. withTimeout() automatically terminates slow operations
// 2. Check result.success === false && result.error === 'timed out'
// 3. User-facing: display operation took too long, try simpler model
// 4. Log timeout for developer analysis, not user-facing

// ============================================================
# 10. Bulletproof Checklist
// ============================================================

// Pre-Deployment Checklist:

// □ All input validated before computation (validateThermoInput, validateDynamicsConfig)
// □ All computations wrapped with withErrorHandling()
// □ All error paths handled with handleError()
// □ User-facing messages use formatUserError() (no raw stacks)
// □ Graceful degradation pathways tested (runThermoWithFallback, etc.)
// □ withTimeout() configured for all long-running operations
// □ Memory monitoring active (heap > 512MB warning)
// □ WebSocket server using initWebSocketServerSafe()
// □ StatsTracker tracking request rates and errors
// □ checkHealth() returns 'healthy' in deployment environment
// □ All 226 original tests pass (npm test)
// □ Edge case tests pass (tests/bulletproof_tests.mj)
// □ Error codes stable, no removals planned
// □ API contract documented in API_CONTRACT.md
// □ Known limitations documented in BULLETPROOF.md
// □ Recovery procedures documented for team onboarding

// Development Checklist (daily):

// □ No new imports of non-ESM modules
// □ No npm install adding external dependencies
// □ All new functions exported (never remove existing)
// □ All new error codes added (never remove existing)
// □ Input validation added to all public functions
// □ Error handling wrapped around all computations
// □ Degradation pathways tested with extreme values
// □ Memory usage checked after large simulations
// □ WebSocket connections verified clean on disconnect
// □ StatsTracker incremented on each request
// □ checkHealth() returns 'healthy'

// ============================================================
# Quick Reference Commands
// ============================================================

// Verification:
//   npm test                              # 226/226 must pass
//   node -e "const m = require('./src/errors.mj'); console.log(Object.keys(m))"  # error classes
//   node -e "const m = require('./src/validation.mj'); console.log(Object.keys(m))"  # validators
//   node -e "const m = require('./src/monitoring.mj'); console.log(checkHealth())"  # health

// Usage Patterns:
//   const { handleError, formatUserError } = require('./src/errors.mj');
//   const result = handleError(new Error('test'));
//   console.log(formatUserError(result));

//   const { validateThermoInput } = require('./src/validation.mj');
//   const valid = validateThermoInput({ temperature_K: 300, pressure_Pa: 101325 });

//   const { checkHealth } = require('./src/monitoring.mj');
//   console.log(checkHealth());

//   const { runThermoWithFallback } = require('./src/graceful_degradation.mj');
//   const result = runThermoWithFallback({ T: 350, P: 5e5 }, { full: true, allowDegraded: true });

// Commands:
//   npm test                                  # Full test suite
//   node cli.mj --help                        # CLI help
//   node cli.mj --sweep --variable T --range 300:400:10  # Parametric sweep
//   docker build -t chemflow-asura2 .       # Container build
//   docker run --rm chemflow-asura2 ...     # Container run

// ============================================================
// End of Bulletproof Features Documentation
// ============================================================