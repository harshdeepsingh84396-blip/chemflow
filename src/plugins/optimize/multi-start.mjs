// ChemFlow Studio v9 - Multi-start micro-plugin
// Random-start global search using multiple optimizations

export async function optimizeMultiStart(fn, lo, hi, iterations, numStarts = 10, options = {}) {
  // Run multiple optimizations from random starting points
  // Return best result across all starts
  
  const tolerance = options.tolerance || 1e-8;
  let best = { value: -Infinity };
  
  for (let i = 0; i < numStarts; i++) {
    // Random start in [lo, hi]
    const randomStart = {
      x: lo + Math.random() * (hi - lo),
      y: lo + Math.random() * (hi - lo)
    };
    
    const result = nelderMead(fn, [randomStart.x, randomStart.y], {
      maxIter: iterations,
      tolerance
    });
    
    if (result.value > best.value) {
      best = result;
    }
  }
  
  return best;
}
