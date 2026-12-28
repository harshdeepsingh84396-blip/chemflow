/**
 * Self-Calibrating Models & Digital Twin Drift Monitor
 * ESM JavaScript implementation
 */

// --- Nonlinear least squares fitting using coordinate descent ---
export function fitModelParameters(modelFn, dataPoints, initialParams, opts = {}) {
  const { maxIter = 1000, tol = 1e-6, learningRate = 0.001 } = opts;

  let params = [...initialParams];
  let bestError = Infinity;
  let iterCount = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    iterCount = iter;
    let totalGradSq = 0;
    let maxChange = 0;

    // Compute gradient approximation across all data points
    for (const dp of dataPoints) {
      const [x, y] = dp;
      const predicted = modelFn(...params, x);
      const error = predicted - y;

      // Coordinate-descent: perturb each param and estimate gradient
      for (let i = 0; i < params.length; i++) {
        const paramsPerturbed = [...params];
        paramsPerturbed[i] += learningRate;
        const predictedPerturbed = modelFn(...paramsPerturbed, x);
        const errorPerturbed = predictedPerturbed - y;
        const grad = (errorPerturbed - error) / learningRate;
        totalGradSq += grad * grad;

        const change = Math.abs(grad * learningRate);
        if (change > maxChange) maxChange = change;
      }
    }

    // Update parameters in the direction that reduces error
    const stepSize = learningRate / dataPoints.length;
    for (let i = 0; i < params.length; i++) {
      let gradSum = 0;
      for (const dp of dataPoints) {
        const [x, y] = dp;
        const predicted = modelFn(...params, x);
        const error = predicted - y;
        const paramsPerturbed = [...params];
        paramsPerturbed[i] += learningRate;
        const predictedPerturbed = modelFn(...paramsPerturbed, x);
        const errorPerturbed = predictedPerturbed - y;
        const grad = (errorPerturbed - error) / learningRate;
        gradSum += 2 * error * grad;
      }
      params[i] -= stepSize * gradSum;
    }

    // Compute current error (sum of squared residuals)
    let currentError = 0;
    for (const dp of dataPoints) {
      const [x, y] = dp;
      const predicted = modelFn(...params, x);
      currentError += (predicted - y) ** 2;
    }

    // Stop if error hasn't improved significantly
    if (currentError >= bestError - tol) {
      break;
    }
    bestError = currentError;

    // Stop if maximum parameter change is below tolerance
    if (maxChange < tol) break;
  }

  return { params, iterations: iterCount + 1, finalError: bestError };
}

// --- Fit quality metrics ---
export function computeFitMetrics(observed, predicted) {
  const n = observed.length;
  if (n === 0) return { rmse: 0, mae: 0, r2: 0, maxAbsError: 0 };

  let sumSqErr = 0;
  let sumSqTot = 0;
  let meanObserved = 0;
  let maxAbsErr = 0;

  for (let i = 0; i < n; i++) {
    const err = observed[i] - predicted[i];
    sumSqErr += err ** 2;
    maxAbsErr = Math.max(maxAbsErr, Math.abs(err));
    meanObserved += observed[i];
  }

  meanObserved /= n;
  for (let i = 0; i < n; i++) {
    sumSqTot += (observed[i] - meanObserved) ** 2;
  }

  const rmse = Math.sqrt(sumSqErr / n);
  // Actually compute MAE properly
  let sumAbsErr = 0;
  for (let i = 0; i < n; i++) {
    sumAbsErr += Math.abs(observed[i] - predicted[i]);
  }
  const maeVal = sumAbsErr / n;
  const r2 = sumSqTot > 0 ? 1 - sumSqErr / sumSqTot : 1;

  return { rmse, mae: maeVal, r2, maxAbsError: maxAbsErr };
}

// --- Digital twin drift detection ---
export function detectDigitalTwinDrift(predicted, measured, thresholdPct = 5.0) {
  const n = predicted.length;
  const results = [];

  for (let i = 0; i < n; i++) {
    const residual = Math.abs(measured[i] - predicted[i]);
    const pctError = (residual / Math.abs(measured[i] || 1)) * 100;
    const driftFlag = pctError > thresholdPct;
    const recalibrate = driftFlag ? "recommended" : "not-needed";
    results.push({
      residual,
      pctError,
      driftFlag,
      recalibrate,
    });
  }

  return results;
}

// --- Sensor data reconciliation (simple weighted average) ---
export function reconcileSensorData(sensorReadings) {
  // sensorReadings: [{ value, uncertainty, timestamp }]
  let totalWeight = 0;
  let weightedSum = 0;

  for (const reading of sensorReadings) {
    const weight = 1 / (reading.uncertainty ** 2 || 1);
    totalWeight += weight;
    weightedSum += reading.value * weight;
  }

  return totalWeight > 0 ? weightedSum / totalWeight : null;
}