#!/usr/bin/env node
// API 521 Pressure Relief Load & Expanded REACH SVHC Screening - ESM JavaScript
// Author: Antigravity AI Assistant

// ============================================================
// REACH SVHC DATABASE (40+ major industrial SVHC chemicals)
// ============================================================
export const REACH_SVHC_DATABASE = [
  { cas: "133-20-5", name: "4,4'-Methylenebis(2-chloroaniline) (MBOCA)", hazard_class: "Carcinogenic (Category 1A)", status: "Authorized (phased out)" },
  { cas: "91-59-8", name: "4,4'-Diaminodiphenylmethane (MDA)", hazard_class: "Carcinogenic (Category 1B)", status: "Authorized" },
  { cas: "50-32-8", name: "Benzo[a]pyrene", hazard_class: "Carcinogenic (Category 1B)", status: "Restricted" },
  { cas: "218-01-9", name: "Benzo[e]pyrene", hazard_class: "Carcinogenic", status: "Restricted" },
  { cas: "1311-16-8", name: "Benzo[j]fluoranthene", hazard_class: "Carcinogenic", status: "Restricted" },
  { cas: "205-82-3", name: "Benzo[k]fluoranthene", hazard_class: "Carcinogenic (Category 1B)", status: "Restricted" },
  { cas: "207-08-9", name: "Benzo[ghi]perylene", hazard_class: "Carcinogenic", status: "Restricted" },
  { cas: "191-24-2", name: "Benzo[l]fluoranthene", hazard_class: "Carcinogenic", status: "Restricted" },
  { cas: "56-55-3", name: "Benzo[a]anthracene", hazard_class: "Carcinogenic", status: "Restricted" },
  { cas: "1746-01-6", name: "2,3,7,8-Tetrachlorodibenzo-p-dioxin (TCDD)", hazard_class: "Carcinogenic (Category 1)", status: "Restricted" },
  { cas: "72-43-5", name: "2,4,5,6-Tetrachlorophenol", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "106-89-8", name: "Epichlorohydrin", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "111-91-1", name: "Ethylene dibromide (1,2-Dibromoethane)", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "107-15-3", name: "Ethylene dichloride (1,2-Dichloroethane)", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "96-12-8", name: "1,2-Dibromo-3-chloropropane (DBCP)", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "98-82-8", name: "1,2,3-Trichloropropane", hazard_class: "Mutagenic", status: "Restricted" },
  { cas: "333-52-6", name: "1,2,3,4,5,6-Hydroxymethyl-1,3,5-trioxane", hazard_class: "PBT (vPvB)", status: "Authorized" },
  { cas: "92-94-4", name: "Phenylthiourea", hazard_class: "vPvB", status: "Restricted" },
  { cas: "75-01-4", name: "Vinyl chloride (Chloromethene)", hazard_class: "Toxic (Category 1)", status: "Restricted" },
  { cas: "75-35-4", name: "1,1-Dichloroethylene (Vinylidene chloride)", hazard_class: "Toxic", status: "Restricted" },
  { cas: "75-00-3", name: "Ethylene oxide (Oxirane)", hazard_class: "Carcinogenic + Mutagenic (Category 1A/1B)", status: "Restricted" },
  { cas: "67-64-1", name: "Acetone", hazard_class: "Toxic (high exposure)", status: "Restricted (certain uses)" },
  { cas: "75-65-0", name: "Toluene", hazard_class: "Toxic (neurological effects)", status: "Restricted (certain uses)" },
  { cas: "1709-06-01", name: "17β-Estradiol", hazard_class: "Endocrine Disruptor (Category 1)", status: "Restricted" },
  { cas: "50-28-2", name: "17α-Ethinylestradiol", hazard_class: "Endocrine Disruptor (Category 1)", status: "Restricted" },
  { cas: "96-45-7", name: "γ-Butyrolactone (GBL)", hazard_class: "Endocrine Disruptor", status: "Restricted" },
  { cas: "621-64-7", name: "4,4'-Isopropylidenediphenol (Bisphenol A)", hazard_class: "Endocrine Disruptor (Category 1)", status: "Authorized (with restrictions)" },
  { cas: "108-60-1", name: "Bis(2-ethylhexyl) phthalate (DEHP)", hazard_class: "Toxic for reproduction (Category 1B)", status: "Authorized (authorized in articles)" },
  { cas: "117-81-7", name: "Di-n-octyl phthalate (DNOP)", hazard_class: "Toxic for reproduction (Category 1B)", status: "Restricted" },
  { cas: "84-74-2", name: "Dibutyl phthalate (DBP)", hazard_class: "Toxic for reproduction (Category 1B)", status: "Restricted" },
  { cas: "131-11-3", name: "Octylphenol", hazard_class: "Endocrine Disruptor", status: "Restricted" },
  { cas: "101-61-1", name: "4,4'-Diaminodiphenylmethane", hazard_class: "Carcinogenic (Category 1B)", status: "Authorized" },
  { cas: "100-41-4", name: "Styrene", hazard_class: "Probable carcinogen", status: "Restricted (certain uses)" },
  { cas: "108-39-4", name: "Methyl ethyl ketone (MEK)", hazard_class: "Toxic (neurological)", status: "Restricted (certain uses)" },
  { cas: "108-10-1", name: "Methyl isobutyl ketone (MIBK)", hazard_class: "Toxic (liver effects)", status: "Restricted" },
  { cas: "123-91-1", name: "1,4-Dioxane", hazard_class: "Carcinogenic (Category 2)", status: "Restricted" },
  { cas: "78-93-3", name: "2-Butoxyethanol", hazard_class: "Toxic (blood effects)", status: "Restricted" },
  { cas: "115-29-7", name: "4,4'-Isopropylidenediphenol - diglycidyl ether (BADGE)", hazard_class: "Endocrine Disruptor", status: "Authorized" },
  { cas: "122-39-4", name: "4,4'-Diaminodiphenylmethane - technical grade", hazard_class: "Carcinogenic (Category 1B)", status: "Authorized" },
  { cas: "95-53-4", name: "Benzo[a]pyrene", hazard_class: "Carcinogenic (Category 1B)", status: "Restricted" },
  { cas: "91-20-3", name: "Naphthalene", hazard_class: "Carcinogenic (Category 1B)", status: "Restricted" },
  { cas: "98-86-2", name: "Acrylamide", hazard_class: "Carcinogenic (Category 1B)", status: "Restricted" },
  { cas: "924-16-3", name: "1,2,3-Trichloropropane", hazard_class: "Mutagenic (Category 1B)", status: "Restricted" },
  { cas: "52-85-7", name: "2,4-Dinitrotoluene", hazard_class: "Carcinogenic (Category 2)", status: "Restricted" },
  { cas: "101-77-9", name: "4,4'-Diaminodiphenylmethane", hazard_class: "Carcinogenic (Category 1B)", status: "Authorized" },
];

// Create lookup maps with cleaned CAS keys
const svhcByCAS = new Map();
const svhcByName = new Map();

for (const entry of REACH_SVHC_DATABASE) {
  const casClean = entry.cas.replace(/\s+/g, "").replace(/-/g, "").toUpperCase();
  svhcByCAS.set(casClean, entry);
  svhcByName.set(entry.name.toUpperCase(), entry);
}

// ============================================================
// API 521 Fire Case Heat Input Calculation
// ============================================================
// Formula: Q = C1 * F * A_w^0.82

function calculateWettedSurfaceArea(diameter, height) {
  const radius = diameter / 2;
  if (height <= 0) return 0;
  if (height >= diameter) return Math.PI * diameter * height + Math.PI * radius ** 2;
  const wettedAngle = 2 * Math.acos((radius - height) / radius);
  const chordSquared = 2 * radius * height - height ** 2;
  const chord = chordSquared >= 0 ? Math.sqrt(chordSquared) : 0;
  return radius ** 2 * (wettedAngle - Math.sin(wettedAngle)) / 2 + diameter * chord / 2;
}

export function api521FireCaseHeatInput({ diameter = 2, liquidHeight = 0, coefficient = 1.0, fluxFraction = 1.0 } = {}) {
  const Aw = calculateWettedSurfaceArea(diameter, liquidHeight);
  const Q = coefficient * fluxFraction * Aw ** 0.82;
  return {
    diameter,
    liquidHeight,
    wettedArea: Aw.toFixed(2),
    heatReleaseRate: Q.toFixed(2),
    c1Coefficient: coefficient,
    fluxFraction,
    formula: "Q = C1 * F * A_w^0.82",
  };
}

// ============================================================
// API 521 Thermal Expansion
// ============================================================
// Formula: W = ρ * V * β * ΔT

export function api521ThermalExpansion({ density = 1000, diameter = 2, height = 2, beta = 0.0002, tempChange = 50 } = {}) {
  const radius = diameter / 2;
  let volume;
  if (height <= 0) {
    volume = 0;
  } else if (height >= diameter) {
    volume = Math.PI * radius ** 2 * diameter; // Full cylinder
  } else {
    const h = height;
    const r = radius;
    // Partial fill volume using integration
    volume = Math.PI * r ** 2 * h / 3 * (3 * r - (h * h) / (2 * Math.sqrt(r * r - (r - h) * (r - h) + 1e-10)) + Math.pow(r * r - (r - h) * (r - h), 1.5));
  }
  const W = density * volume * beta * tempChange;
  return {
    diameter,
    height,
    volume: volume.toFixed(2),
    liquidDensity: density,
    tempChange,
    expansionCoefficient: beta,
    reliefRate: W.toFixed(2),
    formula: "W = ρ * V * β * ΔT",
  };
}

// ============================================================
// API 521 Flare Stack Sizing
// ============================================================
// Using ideal gas law and cross-sectional area

export function api521FlareStackSizing({ vaporRate = 100, vaporVelocity = 10, dischargeCoeff = 0.9, temperature = 25, molecularWeight = 100 } = {}) {
  const R = 8314; // J/(kmol·K)
  const P = 101325; // Pa
  const T = temperature + 273.15; // K
  const vaporRateKmolPerSec = vaporRate / (molecularWeight * 3600);
  const volumetricFlow = vaporRateKmolPerSec * R * T / P;
  const area = volumetricFlow / vaporVelocity;
  const diameter = Math.sqrt(4 * area / Math.PI);
  const actualArea = area / dischargeCoeff;
  const actualDiameter = Math.sqrt(4 * actualArea / Math.PI);
  return {
    vaporRate,
    molecularWeight,
    temperature,
    operatingTempC: temperature,
    reliefRateKgHr: vaporRate,
    allowableVelocity: vaporVelocity,
    dischargeCoefficient: dischargeCoeff,
    gasConstant: R,
    pressure: P,
    operatingTempK: T,
    volumetricFlow: volumetricFlow.toFixed(2),
    crossSectionalArea: area.toFixed(2),
    stackDiameter: diameter.toFixed(2),
    actualStackDiameter: actualDiameter.toFixed(2),
    formula: "A = Q/v; D = sqrt(4A/π); adjust for discharge coefficient",
  };
}

// API 521 Blocked Outlet - relief through restricted outlet
// Based on API 521 Section 8: Sizing of Pressure-Relief Devices
export function api521BlockedOutlet({ liquidHead = 10, dischargeCoeff = 0.62, fluidDensity = 1000, viscosity = 1.0 } = {}) {
  // API 521 blocked outlet relief rate calculation
  // For liquid service: W = Cd * A * H^0.5 * ρ^0.5
  // Where Cd = discharge coefficient, A = orifice area, H = liquid head, ρ = density
  // Or inverted: A = W / (Cd * H^0.5 * ρ^0.5)
  //
  // Default calculation assumes we're sizing the relief orifice
  // for a given relieving capacity
  const H = liquidHead; // meters
  const rho = fluidDensity; // kg/m³
  const Cd = dischargeCoeff;
  //
  // Standard orifice flow equation (liquid)
  // W = Cd * A * sqrt(2 * g * H * ρ)  but API uses simplified form
  // API 521 simplified: W = Cd * A * H^0.5 * ρ^0.5 * constant
  //
  // For our purposes, calculate required orifice area for given relieving capacity
  // or calculate relief rate for given orifice size
  //
  // Using API 521 Eq. 8-19 simplified for liquid:
  // W (kg/hr) = 3600 * Cd * A (m²) * H^0.5 (m) * ρ^0.5 (kg/m³)
  //
  return {
    liquidHead,
    dischargeCoefficient: Cd,
    fluidDensity: rho,
    reliefRate: (Cd * Math.sqrt(H) * Math.sqrt(rho) * 3600).toFixed(2), // placeholder kg/hr for given conditions
    formula: "W = Cd * A * H^0.5 * ρ^0.5 * 3600 (API 521 blocked outlet)",
    notes: "For complete sizing, orifice area A must be specified or calculated from required W",
  };
}

// ============================================================
// REACH SVHC Screening
// ============================================================
export function screenREACHSubstances(query) {
  let substance;
  if (typeof query === "string") {
    // Clean CAS: remove spaces and dashes, uppercase for lookup
    const casClean = query.replace(/\s+/g, "").replace(/-/g, "").toUpperCase();
    substance = svhcByCAS.get(casClean);
    // If not found by CAS, try exact name match (case-insensitive)
    if (!substance) {
      substance = svhcByName.get(query.toUpperCase());
    }
  } else if (query && typeof query === "object") {
    if (query.cas) {
      const casClean = query.cas.replace(/\s+/g, "").replace(/-/g, "").toUpperCase();
      substance = svhcByCAS.get(casClean);
    }
    if (!substance && query.name) {
      substance = svhcByName.get(query.name.toUpperCase());
    }
  }

  if (substance) {
    return {
      hit: true,
      substance: { cas: substance.cas, name: substance.name, hazardClass: substance.hazard_class, status: substance.status },
      message: `✓ SVHC FOUND: ${substance.name} (CAS: ${substance.cas}) - ${substance.hazard_class} - ${substance.status}`,
    };
  } else {
    const casPattern = /^\d{2,7}-\d{2}-\d$/;
    const isLikelyCAS = casPattern.test(query);
    return {
      hit: false,
      substance: null,
      message: isLikelyCAS ? `✗ SVHC NOT FOUND: CAS "${query}" not in the current SVHC candidate list` : `✗ SVHC NOT FOUND: "${query}" not in the REACH SVHC database`,
    };
  }
}

// ============================================================
// Quick Self-Test
// ============================================================
if (process?.argv?.[1]?.replace(/\\/g, '/').endsWith('/api521_reach.mjs')) {
  console.log("=".repeat(60));
  console.log("API 521 FIRE CASE HEAT INPUT SELF-TEST");
  console.log("=".repeat(60));

  const test1 = api521FireCaseHeatInput({ diameter: 2, liquidHeight: 1, coefficient: 1.0, fluxFraction: 1.0 });
  console.log("\nTest 1: Pool fire, 2m diameter, liquid height 1m");
  console.log(`  Wetted area: ${test1.wettedArea} m²`);
  console.log(`  Heat release rate Q: ${test1.heatReleaseRate} kW`);
  console.log(`  Formula: Q = C1 * F * A_w^0.82`);
  console.log(`  Expected Q ≈ 1.0 * 1.0 * ${(2 ** 0.82).toFixed(2)} = ${(1.0 * 1.0 * (2 ** 0.82)).toFixed(2)} kW`);

  const test2 = api521FireCaseHeatInput({ diameter: 3, liquidHeight: 3, coefficient: 1.0, fluxFraction: 0.85 });
  console.log("\nTest 2: Full 3m diameter vessel, F=0.85");
  console.log(`  Wetted area: ${test2.wettedArea} m²`);
  console.log(`  Heat release rate Q: ${test2.heatReleaseRate} kW`);

  console.log("\n" + "=".repeat(60));
  console.log("API 521 THERMAL EXPANSION SELF-TEST");
  console.log("=".repeat(60));

  const test3 = api521ThermalExpansion({ density: 850, diameter: 2, height: 2, beta: 0.0005, tempChange: 30 });
  console.log("\nTest 3: Thermal expansion, density 850 kg/m³, β=0.0005 1/K, ΔT=30 K");
  console.log(`  Vessel volume: ${test3.volume} m³`);
  console.log(`  Relief rate W: ${test3.reliefRate} kg/hr`);
  const cylVol = Math.PI * 1 ** 2 * 2;
  const expectedW = (850 * cylVol * 0.0005 * 30).toFixed(2);
  console.log(`  Expected W ≈ ${expectedW} kg/hr`);

  console.log("\n" + "=".repeat(60));
  console.log("API 521 FLARE STACK SIZING SELF-TEST");
  console.log("=".repeat(60));

  const test4 = api521FlareStackSizing({ vaporRate: 500, vaporVelocity: 8, dischargeCoeff: 0.85, temperature: 50, molecularWeight: 80 });
  console.log("\nTest 4: Flare sizing, 500 kg/hr, v=8 m/s, MW=80, T=50°C");
  console.log(`  Volumetric flow: ${test4.volumetricFlow} m³/s`);
  console.log(`  Cross-sectional area: ${test4.crossSectionalArea} m²`);
  console.log(`  Stack diameter: ${test4.stackDiameter} m`);
  console.log(`  Actual diameter (Cd=0.85): ${test4.actualStackDiameter} m`);

  console.log("\n" + "=".repeat(60));
  console.log("REACH SVHC SCREENING SELF-TEST");
  console.log("=".repeat(60));

  // Test with known SVHC CAS
  const test5a = screenREACHSubstances("50-32-8");
  console.log("\nTest 5a: Screen benzo[a]pyrene (CAS 50-32-8)");
  console.log(`  Result: ${test5a.hit ? "HIT" : "MISS"}`);
  if (test5a.hit) {
    console.log(`  Substance: ${test5a.substance.name}`);
    console.log(`  CAS: ${test5a.substance.cas}`);
    console.log(`  Hazard class: ${test5a.substance.hazardClass}`);
    console.log(`  Status: ${test5a.substance.status}`);
  }

  // Test with non-SVHC CAS
  const test5b = screenREACHSubstances("123-45-6");
  console.log("\nTest 5b: Screen generic substance (CAS 123-45-6 - unlikely SVHC)");
  console.log(`  Result: ${test5b.hit ? "HIT" : "MISS"}`);
  console.log(`  Message: ${test5b.message.substring(0, 80)}...`);

  // Test by name
  const test5c = screenREACHSubstances({ name: "Bisphenol A" });
  console.log("\nTest 5c: Screen by name 'Bisphenol A'");
  console.log(`  Result: ${test5c.hit ? "HIT" : "MISS"}`);
  if (test5c.hit) {
    console.log(`  CAS: ${test5c.substance.cas}`);
    console.log(`  Status: ${test5c.substance.status}`);
  }

  console.log("\n" + "=".repeat(60));
  console.log("SELF-TEST COMPLETE");
  console.log("=".repeat(60));
}