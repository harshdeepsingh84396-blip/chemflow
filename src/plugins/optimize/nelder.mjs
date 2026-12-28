// ChemFlow Studio v9 - Nelder-Mead micro-plugin
// Nelder-Mead simplex optimizer

export function nelderMead(fn, x0, options = {}) {
  // Nelder-Mead simplex optimization
  // x0: initial point (array [x, y] for 2D)
  // options: { maxIter, tolerance }
  
  const maxIter = options.maxIter || 1000;
  const tolerance = options.tolerance || 1e-8;
  
  // For 2D optimization
  if (Array.isArray(x0) && x0.length >= 2) {
    const n = 2; // dimension
    const alpha = 1.0; // reflection
    const gamma = 2.0; // expansion
    const rho = -0.5; // contraction
    const sigma = 0.5; // shrink
    
    // Initialize simplex
    const simplex = [];
    simplex.push([...x0]);
    
    for (let i = 0; i < n; i++) {
      const point = [...x0];
      point[i] += tolerance * (1 + Math.abs(x0[i]));
      simplex.push(point);
    }
    
    let iteration = 0;
    while (iteration < maxIter) {
      // Sort simplex by function value
      simplex.sort((p1, p2) => fn(p1) - fn(p2));
      
      const best = simplex[0];
      const worst = simplex[n];
      const secondWorst = simplex[n - 1];
      
      // Compute centroid of all points except worst
      const centroid = simplex.slice(0, n).reduce((sum, p) => {
        return sum.map((val, idx) => val + p[idx]);
      }, Array(n).fill(0)).map(val => val / n);
      
      // Reflection
      const reflected = centroid.map((c, i) => c + alpha * (c - worst[i]));
      const fReflected = fn(reflected);
      
      if (fReflected < fn(best) && fReflected > fn(secondWorst)) {
        // Accept reflection
        simplex[n] = reflected;
      } else if (fReflected < fn(best)) {
        // Expansion
        const expanded = centroid.map((c, i) => c + gamma * (reflected[i] - c[i]));
        const fExpanded = fn(expanded);
        if (fExpanded < fReflected) {
          simplex[n] = expanded;
        } else {
          simplex[n] = reflected;
        }
      } else {
        // Contraction
        const contracted = centroid.map((c, i) => c + rho * (worst[i] - c[i]));
        const fContracted = fn(contracted);
        
        if (fContracted < fn(worst)) {
          simplex[n] = contracted;
        } else {
          // Shrink
          for (let j = 0; j <= n; j++) {
            simplex[j] = best.map((val, idx) => val + sigma * (simplex[j][idx] - best[idx]));
          }
        }
      }
      
      iteration++;
    }
    
    // Return best found
    simplex.sort((p1, p2) => fn(p1) - fn(p2));
    return { x: simplex[0], value: fn(simplex[0]) };
  }
  
  return { x: x0, value: fn(x0) };
}
