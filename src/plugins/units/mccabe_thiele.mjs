// ChemFlow Studio - McCabe-Thiele Graphical Distillation Design
// Ideal binary system with constant relative volatility

/**
 * Vapor-liquid equilibrium: y = alpha*x / (1 + (alpha-1)*x)
 */
export function equilibriumY(x, alpha) {
  if (x < 0 || x > 1) throw new Error('x must be in [0, 1]');
  if (!(alpha > 0)) throw new Error('alpha must be > 0');
  return (alpha * x) / (1 + (alpha - 1) * x);
}

/** Inverse: x = y / (alpha - (alpha-1)*y) */
export function equilibriumX(y, alpha) {
  if (y < 0 || y > 1) throw new Error('y must be in [0, 1]');
  return y / (alpha - (alpha - 1) * y);
}

/**
 * Operating lines for a saturated-liquid (or q) feed.
 * Rectifying: y = (R/(R+1)) x + xD/(R+1)
 * q-line:     y = q/(q-1) x - zF/(q-1)   (vertical x = zF when q = 1)
 * Stripping:  slope L'/V' through (xB, xB), where
 *   F/D = (zF - xB)/(xD - xB), L' = R*D + q*F, V' = (R+1)D - (1-q)F
 * @returns {{R, q_line, rect, strip, slope_rect, slope_strip, x_q, y_q, R_min}}
 */
export function operatingLines({ xD, xB, zF, q, R, alpha }) {
  for (const [name, v] of Object.entries({ xD, xB, zF })) {
    if (v < 0 || v > 1) throw new Error(`${name} must be in [0,1]`);
  }
  if (!(xD > zF && zF > xB)) throw new Error('require xD > zF > xB');
  if (!(q >= 0)) throw new Error('q must be >= 0');
  if (!(R > 0)) throw new Error('R must be > 0');

  const F_over_D = (zF - xB) / (xD - xB);
  const slope_rect = R / (R + 1);
  const Lprime = R + q * F_over_D;           // per unit D
  const Vprime = (R + 1) - (1 - q) * F_over_D;
  if (!(Vprime > 0)) throw new Error('V\' <= 0: infeasible reflux for this q');
  const slope_strip = Lprime / Vprime;

  // q-line ∩ equilibrium (x_q, y_q): for q=1, x_q = zF
  let x_q, y_q;
  if (Math.abs(q - 1) < 1e-9) {
    x_q = zF;
    y_q = equilibriumY(zF, alpha);
  } else {
    // solve q/(q-1) x - zF/(q-1) = alpha x/(1+(alpha-1)x)
    // quadratic: A x^2 + B x + C = 0
    const m = q / (q - 1);
    const b = -zF / (q - 1);
    const A = m * (alpha - 1) - alpha;
    const B = m + b * (alpha - 1) - alpha * b;
    const C = b;
    const disc = B * B - 4 * A * C;
    if (disc < 0) throw new Error('q-line does not intersect equilibrium');
    const r1 = (-B + Math.sqrt(disc)) / (2 * A);
    const r2 = (-B - Math.sqrt(disc)) / (2 * A);
    x_q = [r1, r2].find(r => r > xB && r < xD) ?? r1;
    y_q = equilibriumY(x_q, alpha);
  }

  // Minimum reflux from q-line/equilibrium intersection
  const R_min = (xD - y_q) / (y_q - x_q);
  if (!(R_min > 0)) throw new Error('R_min non-positive — check feed composition');

  return {
    R, q, R_min: Math.round(R_min * 1000) / 1000,
    slope_rect: Math.round(slope_rect * 1000) / 1000,
    slope_strip: Math.round(slope_strip * 1000) / 1000,
    x_q: Math.round(x_q * 1e4) / 1e4,
    y_q: Math.round(y_q * 1e4) / 1e4,
    F_over_D: Math.round(F_over_D * 1000) / 1000,
    rect: (x) => slope_rect * x + xD / (R + 1),
    strip: (x) => slope_strip * (x - xB) + xB,
    qline: (x) => (Math.abs(q - 1) < 1e-9 ? null : (q / (q - 1)) * x - zF / (q - 1))
  };
}

/**
 * Step off theoretical stages from top (xD) down to xB.
 * Alternates: horizontal to equilibrium curve, vertical to operating line.
 * Feed stage = first stage whose equilibrium x <= x_q (crossing of q-line).
 * @returns {{stages, feed_stage, x_stages, feasible, note}}
 */
export function stepOffStages({ xD, xB, alpha, R, q = 1, zF, max_stages = 200, tol = 1e-6 }) {
  const op = operatingLines({ xD, xB, zF, q, R, alpha });
  const x_stages = [];
  let x = xD;
  let feed_stage = null;
  let stage = 0;

  while (x > xB + tol && stage < max_stages) {
    stage++;
    // horizontal to equilibrium: y = x_current (from operating line point)
    const y = x;
    const x_eq = equilibriumX(y, alpha);   // step left onto equilibrium curve
    x_stages.push(Math.round(x_eq * 1e4) / 1e4);
    if (feed_stage === null && x_eq <= op.x_q) feed_stage = stage;
    // vertical down onto the operating line
    const onRect = op.rect(x_eq);
    const onStrip = op.strip(x_eq);
    // choose operating line by position: rectifying above feed, stripping below
    const y_next = x_eq <= op.x_q ? onStrip : onRect;
    if (x_eq <= xB + tol) { x = x_eq; break; } // stepped past bottoms: done
    if (y_next <= xB) break; // operating line dropped below xB
    x = y_next;
    x = y_next;
  }

  const feasible = x <= xB + 1e-4;
  return {
    stages: x_stages.length,
    feed_stage: feed_stage ?? Math.max(1, Math.ceil(x_stages.length / 2)),
    x_stages,
    R_min: op.R_min,
    R_over_Rmin: Math.round((R / op.R_min) * 100) / 100,
    feasible,
    note: feasible
      ? `total reflux stages ≈ ${x_stages.length}; feed near stage ${feed_stage}`
      : 'did not reach xB — increase R or stages'
  };
}

/**
 * Feed condition from thermal state: q = (h_feed_liq - h_feed_vap)... practical forms:
 * q = 1 saturated liquid, 0 saturated vapor, >1 subcooled, <1 superheated.
 * Given temperatures: q = 1 + Cp*(T_bp - T_feed)/dH_vap  (subcooled liquid)
 */
export function feedQuality({ T_feed_C, T_boil_C, dH_vap_kJ_kg, Cp_kJ_kgK, state = null }) {
  if (state === 'saturated_liquid') return 1;
  if (state === 'saturated_vapor') return 0;
  if (!(dH_vap_kJ_kg > 0)) throw new Error('dH_vap must be > 0');
  const q = 1 + (Cp_kJ_kgK * (T_boil_C - T_feed_C)) / dH_vap_kJ_kg;
  return Math.round(q * 1000) / 1000;
}

/**
 * Generate (x, y) points for plotting equilibrium, operating lines, q-line.
 */
export function plotData({ xD, xB, zF, q, R, alpha, n_points = 50 }) {
  const op = operatingLines({ xD, xB, zF, q, R, alpha });
  const eq = [], rect = [], strip = [], qline = [];
  for (let i = 0; i <= n_points; i++) {
    const x = i / n_points;
    eq.push([x, equilibriumY(x, alpha)]);
    rect.push([x, op.rect(x)]);
    strip.push([x, op.strip(x)]);
    if (op.qline && Math.abs(q - 1) > 1e-9) qline.push([x, op.qline(x)]);
  }
  return { equilibrium: eq, rectifying: rect, stripping: strip, qline, meta: { R: op.R, R_min: op.R_min, x_q: op.x_q, y_q: op.y_q } };
}

export default { equilibriumY, equilibriumX, operatingLines, stepOffStages, feedQuality, plotData };
