// ============================================================
// ChemFlow Studio — Plugin: Tank Unit
// Zero external dependencies; Node.js built-in only.
// Provides basic tank holdup and level calculations.
// ============================================================

// Calculate tank volume based on level
export function calculateTankVolume(diameter_m, height_m, liquidLevel_m) {
  // Cylindrical tank volume: V = pi * (D/2)^2 * h
  const radius_m = diameter_m / 2;
  const volume_m3 = Math.PI * radius_m**2 * liquidLevel_m;
  return volume_m3;
}

// Calculate tank surface area
export function calculateTankArea(diameter_m, height_m, liquidLevel_m) {
  const radius_m = diameter_m / 2;
  const area_m2 = Math.PI * diameter_m * liquidLevel_m;  // lateral area only
  return area_m2;
}

// Export named exports matching common import patterns
export { calculateTankVolume, calculateTankArea };
