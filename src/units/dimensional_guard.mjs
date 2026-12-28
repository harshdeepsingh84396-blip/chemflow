// Dimensional Guard - Automated Consistency & Unit Guard for ESM JavaScript
// Covers SI & US Customary units with cross-dimension validation
// Supports temperatures below absolute zero rejection

export class DimensionMismatchError extends Error {
  constructor(message, received, expected) {
    super(message || "Dimension mismatch error");
    this.name = "DimensionMismatchError";
    this.received = received;
    this.expected = expected;
    this.message = message || "Dimension mismatch error";
  }
}

// ============================================================
// Unit Registry: all supported units with their dimensions
// and conversion factors to SI base units
// ============================================================

const UNIT_REGISTRY = {
  // --- Length ---
  length: {
    m: { factor: 1, dimension: "length" },
    cm: { factor: 0.01, dimension: "length" },
    mm: { factor: 0.001, dimension: "length" },
    km: { factor: 1000, dimension: "length" },
    in: { factor: 0.0254, dimension: "length" },
    ft: { factor: 0.3048, dimension: "length" },
    yd: { factor: 0.9144, dimension: "length" },
    mi: { factor: 1609.344, dimension: "length" },
  },

  // --- Mass ---
  mass: {
    kg: { factor: 1, dimension: "mass" },
    g: { factor: 0.001, dimension: "mass" },
    mg: { factor: 1e-6, dimension: "mass" },
    lb: { factor: 0.45359237, dimension: "mass" },
    ton: { factor: 907.18474, dimension: "mass" }, // metric ton
    st: { factor: 6.35029318, dimension: "mass" }, // stone
  },

  // --- Temperature ---
  temperature: {
    K: { factor: 1, dimension: "temperature", zero: 0 },
    C: { factor: 1, dimension: "temperature", zero: 273.15, offset: true },
    F: { factor: 5 / 9, dimension: "temperature", zero: 459.67, offset: true },
    R: { factor: 1, dimension: "temperature", zero: 491.67, offset: true },
  },

  // --- Pressure ---
  pressure: {
    Pa: { factor: 1, dimension: "pressure" },
    kPa: { factor: 1000, dimension: "pressure" },
    MPa: { factor: 1e6, dimension: "pressure" },
    bar: { factor: 1e5, dimension: "pressure" },
    atm: { factor: 101325, dimension: "pressure" },
    psi: { factor: 6894.76, dimension: "pressure" },
    psia: { factor: 6894.76, dimension: "pressure" }, // absolute pressure (same as psi)
    mmHg: { factor: 133.322, dimension: "pressure" },
  },

  // --- Energy ---
  energy: {
    J: { factor: 1, dimension: "energy" },
    kJ: { factor: 1000, dimension: "energy" },
    MJ: { factor: 1e6, dimension: "energy" },
    cal: { factor: 4.184, dimension: "energy" }, // thermochemical calorie
    kcal: { factor: 4184, dimension: "energy" }, // kilocalorie
    BTU: { factor: 1055.056, dimension: "energy" }, // IT BTU
    kWh: { factor: 3.6e6, dimension: "energy" },
  },

  // --- Power ---
  power: {
    W: { factor: 1, dimension: "power" },
    kW: { factor: 1000, dimension: "power" },
    MW: { factor: 1e6, dimension: "power" },
    hp: { factor: 745.6998715822702, dimension: "power" }, // mechanical horsepower
    BTUh: { factor: 0.29307107, dimension: "power" }, // BTU per hour
  },

  // --- Volume ---
  volume: {
    m3: { factor: 1, dimension: "volume" },
    L: { factor: 0.001, dimension: "volume" },
    mL: { factor: 1e-6, dimension: "volume" },
    ft3: { factor: 0.028316846592, dimension: "volume" },
    gal: { factor: 0.003785411784, dimension: "volume" }, // US liquid gallon
    qt: { factor: 0.000946352946, dimension: "volume" }, // US liquid quart
  },

  // --- Mass Flow ---
  flow_mass: {
    kg_s: { factor: 1, dimension: "mass_flow" },
    kg_h: { factor: 1 / 3600, dimension: "mass_flow" },
    lb_s: { factor: 0.45359237, dimension: "mass_flow" }, // kg/s equivalent
    lb_h: { factor: 0.45359237 / 3600, dimension: "mass_flow" },
  },

  // --- Volume Flow ---
  flow_vol: {
    m3_s: { factor: 1, dimension: "volume_flow" },
    m3_h: { factor: 1 / 3600, dimension: "volume_flow" },
    L_min: { factor: 0.001 / 60, dimension: "volume_flow" }, // L/s -> factor, /60 for min
    gpm: { factor: 0.003785411784 / 60, dimension: "volume_flow" }, // US gal per min
    cfm: { factor: 0.028316846592 / 3600, dimension: "volume_flow" }, // ft3 per min
  },

  // --- Viscosity ---
  viscosity: {
    Pa_s: { factor: 1, dimension: "viscosity" }, // Pascal-seconds
    cP: { factor: 0.001, dimension: "viscosity" }, // centipoise = mPa.s
    mPa_s: { factor: 0.001, dimension: "viscosity" }, // milliPascal-seconds
  },
};

// ============================================================
// Helper: normalize unit key to dimension group
// ============================================================

function getDimensionUnitKey(unitKey) {
  for (const [dim, units] of Object.entries(UNIT_REGISTRY)) {
    if (units[unitKey]) return dim;
  }
  return null;
}

// ============================================================
// parseQuantity: "10 m" or "10.5 kg/s" -> {value, unit}
// ============================================================

export function parseQuantity(input) {
  if (typeof input === "number") return { value: input, unit: null };

  const str = String(input).trim();
  const match = str.match(/^(-?\d*\.?\d+)\s*([a-zA-Z_]+)$/);
  if (!match) {
    throw new Error(`Invalid quantity format: "${str}". Expected "number unit" (e.g., "10 m").`);
  }
  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  return { value, unit };
}

// ============================================================
// convertUnit: convert between any two units in the same dimension
// ============================================================

export function convertUnit(value, fromUnit, toUnit) {
  const fromKey = getDimensionUnitKey(fromUnit);
  const toKey = getDimensionUnitKey(toUnit);

  if (fromKey === null || toKey === null) {
    throw new Error(`Unknown unit: "${fromUnit}" or "${toUnit}".`);
  }

  const fromDim = UNIT_REGISTRY[fromKey][fromUnit].dimension;
  const toDim = UNIT_REGISTRY[toKey][toUnit].dimension;

  if (fromDim !== toDim) {
    throw new DimensionMismatchError(
      `Cannot convert "${fromUnit}" (${fromDim}) to "${toUnit}" (${toDim})`,
      fromDim,
      toDim
    );
  }

  // Handle temperature conversion specially (offset-based scales)
  if (fromKey === "temperature" || toKey === "temperature") {
    return convertTemperature(value, fromUnit, toUnit);
  }

  // Standard conversion: value * (from_factor / to_factor)
  const fromFactor = UNIT_REGISTRY[fromKey][fromUnit].factor;
  const toFactor = UNIT_REGISTRY[toKey][toUnit].factor;
  return value * (fromFactor / toFactor);
}

// ============================================================
// convertTemperature: handle K, C, F, R with offset awareness
// ============================================================

function convertTemperature(value, fromUnit, toUnit) {
  const tempDef = UNIT_REGISTRY.temperature;
  const fromHasZero = fromUnit in tempDef && tempDef[fromUnit].zero !== undefined;
  const toHasZero = toUnit in tempDef && tempDef[toUnit].zero !== undefined;
  const fromOffset = UNIT_REGISTRY.temperature[fromUnit]?.offset !== undefined;
  const toOffset = UNIT_REGISTRY.temperature[toUnit]?.offset !== undefined;

  // Convert to Kelvin first
  let kelvin;
  if (fromUnit === "K") {
    kelvin = value;
  } else if (fromUnit === "C") {
    if (fromOffset && value < -273.15) {
      throw new Error(`Temperature below absolute zero: ${value}°C`);
    }
    kelvin = value + 273.15;
  } else if (fromUnit === "F") {
    if (fromOffset && value < -459.67) {
      throw new Error(`Temperature below absolute zero: ${value}°F`);
    }
    kelvin = (value + 459.67) * 5 / 9;
  } else if (fromUnit === "R") {
    if (value < 0) {
      throw new Error(`Temperature below absolute zero: ${value}°R`);
    }
    kelvin = value * 5 / 9;
  } else {
    throw new Error(`Unknown temperature unit: "${fromUnit}".`);
  }

  // Convert from Kelvin to target unit
  if (toUnit === "K") {
    return kelvin;
  } else if (toUnit === "C") {
    return kelvin - 273.15;
  } else if (toUnit === "F") {
    return kelvin * 9 / 5 - 459.67;
  } else if (toUnit === "R") {
    return kelvin * 9 / 5;
  } else {
    throw new Error(`Unknown temperature unit: "${toUnit}".`);
  }
}

// ============================================================
// checkCompatibility: verify two quantities have compatible dimensions
// ============================================================

export function checkCompatibility(quantity1, quantity2) {
  const { unit: u1 } = parseQuantity(quantity1);
  const { unit: u2 } = parseQuantity(quantity2);

  const dim1 = getDimensionUnitKey(u1);
  const dim2 = getDimensionUnitKey(u2);

  if (dim1 === null || dim2 === null) {
    throw new Error(`Unknown unit in compatibility check: "${u1}" or "${u2}".`);
  }

  if (dim1 !== dim2) {
    throw new DimensionMismatchError(
      `Incompatible dimensions: "${u1}" (${dim1}) vs "${u2}" (${dim2})`,
      dim1,
      dim2
    );
  }

  return true; // compatible
}

// ============================================================
// assertDimension: verify a quantity has expected dimension
// ============================================================

export function assertDimension(quantity, expectedDimension) {
  const { unit } = parseQuantity(quantity);
  const dim = getDimensionUnitKey(unit);

  if (dim === null) {
    throw new Error(`Unknown unit: "${unit}".`);
  }

  if (UNIT_REGISTRY[dim][unit].dimension !== expectedDimension) {
    throw new DimensionMismatchError(
      `Expected dimension "${expectedDimension}", got "${UNIT_REGISTRY[dim][unit].dimension}" from unit "${unit}"`,
      UNIT_REGISTRY[dim][unit].dimension,
      expectedDimension
    );
  }

  return true;
}

// ============================================================
// toSI: convert any value+unit to SI base value
// ============================================================

export function toSI(value, unit) {
  const { value: val, unit: u } = parseQuantity(value);
  // Handle string input like "10 m"
  if (typeof value === "string") {
    const parsed = parseQuantity(value);
    const dk = getDimensionUnitKey(parsed.unit);
    return parsed.value * (UNIT_REGISTRY[dk]?.[parsed.unit]?.factor || 1);
  }

  const dimKey = getDimensionUnitKey(u);
  if (dimKey === null) {
    throw new Error(`Unknown unit: "${u}".`);
  }

  if (dimKey === "temperature") {
    // Return Kelvin value (SI base for temperature)
    let kelvin;
    if (u === "K") kelvin = val;
    else if (u === "C") kelvin = val + 273.15;
    else if (u === "F") kelvin = (val + 459.67) * 5 / 9;
    else if (u === "R") kelvin = val * 5 / 9;
    else throw new Error(`Unknown temperature unit: "${u}".`);
    return kelvin;
  }

  const factor = UNIT_REGISTRY[dimKey][u].factor;
  return val * factor;
}

// ============================================================
// fromSI: convert SI base value to any target unit
// ============================================================

export function fromSI(siValue, targetUnit) {
  const dimKey = getDimensionUnitKey(targetUnit);
  if (dimKey === null) {
    throw new Error(`Unknown unit: "${targetUnit}".`);
  }

  if (dimKey === "temperature") {
    // siValue is in Kelvin, convert to target
    let result;
    if (targetUnit === "K") result = siValue;
    else if (targetUnit === "C") result = siValue - 273.15;
    else if (targetUnit === "F") result = siValue * 9 / 5 - 459.67;
    else if (targetUnit === "R") result = siValue * 9 / 5;
    else throw new Error(`Unknown temperature unit: "${targetUnit}".`);
    return result;
  }

  const factor = UNIT_REGISTRY[dimKey][targetUnit].factor;
  return siValue / factor; // reverse of toSI
}

// ============================================================
// Export the shared registry for introspection
// ============================================================

export { UNIT_REGISTRY };
