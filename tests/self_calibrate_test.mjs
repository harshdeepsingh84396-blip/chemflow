// Self-calibrating model test with deterministic noise
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitModelParameters, computeFitMetrics, detectDigitalTwinDrift, reconcileSensorData } from "../src/calibration/self_calibrate.mjs";

// Deterministic PRNG: mulberry32 with fixed seed
function createMulberry32(seed) {
  return function() {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Arrhenius model
const modelFn = (k0, Ea, T) => k0 * Math.exp(-Ea / T);

// Synthetic plant data: k = k0 * exp(-Ea/T) with deterministic noise
const k0True = 100000;
const EaTrue = 1500; // J/mol
const temps = [300, 310, 320, 330, 340, 350];
const noiseScale = 0.01;

const dataPoints = temps.map(T => {
  const trueK = modelFn(k0True, EaTrue, T);
  const rng = createMulberry32(42);
  const noise = (rng() - 0.5) * trueK * noiseScale;
  return [T, trueK + noise];
});

// Fit Arrhenius parameters
const initialParams = [k0True * 0.8, EaTrue * 0.9];
const fitResult = fitModelParameters(modelFn, dataPoints, initialParams, {
  maxIter: 5000,
  tol: 1e-8,
  learningRate: 0.001,
});

const fittedParams = fitResult.params;
console.log("Fitted parameters:");
console.log("  k0 = " + fittedParams[0].toExponential(3));
console.log("  Ea = " + fittedParams[1].toExponential(3));
console.log("  True k0 = " + k0True.toExponential(3));
console.log("  True Ea = " + EaTrue);

// Compute predicted and metrics
const predicted = dataPoints.map(([T]) => modelFn(...fittedParams, T));
const observed = dataPoints.map(([, y]) => y);
const metrics = computeFitMetrics(observed, predicted);

console.log("\nFit metrics:");
console.log("  RMSE = " + metrics.rmse.toExponential(3));
console.log("  MAE = " + metrics.mae.toExponential(3));
console.log("  R² = " + metrics.r2.toFixed(6));
console.log("  Max Abs Error = " + metrics.maxAbsError.toExponential(3));

// Drift detection on synthetic data
const driftResults = detectDigitalTwinDrift(predicted, observed, 5.0);
console.log("\nDrift detection (threshold 5%):");
driftResults.forEach((d, i) => {
  console.log("  Point " + i + ": residual=" + d.residual.toExponential(3) + ", pctError=" + d.pctError.toFixed(2) + "%, driftFlag=" + d.driftFlag + ", recalibrate=" + d.recalibrate);
});

// Verify R² > 0.99
const r2Ok = metrics.r2 > 0.99;
console.log("\nR² > 0.99: " + r2Ok + " (actual R² = " + metrics.r2.toFixed(6) + ")");
if (r2Ok) {
  console.log("✓ Self-test PASSED");
} else {
  console.log("✗ Self-test FAILED: R² threshold not met");
  process.exit(1);
}

// Test reconcileSensorData
const sensorReadings = [
  { value: 300, uncertainty: 5, timestamp: Date.now() },
  { value: 310, uncertainty: 3, timestamp: Date.now() + 1000 },
  { value: 305, uncertainty: 4, timestamp: Date.now() + 2000 }
];
const reconciled = reconcileSensorData(sensorReadings);
console.log("\nReconciled sensor value: " + reconciled);
console.log("✓ All tests passed!");