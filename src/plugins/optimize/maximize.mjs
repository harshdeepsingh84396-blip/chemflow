// ChemFlow Studio v9 - Maximize micro-plugin
// Golden-section 1D search for maximum

export function maximize1D(fn, lo, hi, iterations = 100) {
  // Golden-section search to maximize fn in [lo, hi]
  const phi = (1 + Math.sqrt(5)) / 2; // 1.618...
  const invPhi = 2 - phi; // 0.618...
  
  let a = lo;
  let b = hi;
  let x = b - invPhi * (b - a);
  let y = a + invPhi * (b - a);
  let fx = fn(x);
  let fy = fn(y);
  
  for (let i = 0; i < iterations; i++) {
    if (fx > fy) {
      b = y;
      y = x;
      fx = fy;
      x = b - invPhi * (b - a);
      fy = fn(x);
    } else {
      a = x;
      x = y;
      fy = fx;
      y = a + invPhi * (b - a);
      fx = fn(y);
    }
  }
  
  const result = {};
  result.x = (b + a) / 2;
  result.value = fn(result.x);
  return result;
}
