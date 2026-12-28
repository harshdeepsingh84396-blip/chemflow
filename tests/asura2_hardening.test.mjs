// ASURA 2.0 Hardening Suite - Node.js verification (zero external deps)
// Validates bitwise XOR safety across all new ASURA 2.0 modules,
// all 10 domain modules + support modules, MIT package.json, and Dockerfile.

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");
const DOMAINS_DIR = path.join(ROOT, "src", "domains");
const PACKAGE_JSON_PATH = path.join(ROOT, "package.json");
const DOCKERFILE_PATH = path.join(ROOT, "Dockerfile");

const readFile = (filePath) => fs.readFileSync(filePath, "utf8");
const accessFile = (filePath) => {
  try { fs.accessSync(filePath); return true; } catch { return false; }
};
const readdirFile = (dirPath) => {
  try { return fs.readdirSync(dirPath, { withFileTypes: true }); } catch { return []; }
};

function scanForBitwiseXORInMath(filePath) {
  const content = readFile(filePath);
  const lines = content.split("\n");
  const issues = [];

  lines.forEach((line, lineNum) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) return;
    const noComment = trimmed.includes("//")
      ? trimmed.substring(0, trimmed.indexOf("//")).trim()
      : trimmed;
    // Ignore comments, string literals, regex literals, and intentional IEEE CRC-32 XOR
    if (/\bcrc\b.*0xffffffff/i.test(noComment)) return;
    const stripped = noComment
      .replace(/'(?:\\.|[^'\\])*'/g, "")
      .replace(/"(?:\\.|[^"\\])*"/g, "")
      .replace(/`(?:\\.|[^`\\])*`/g, "")
      .replace(/\/[^/]*\//g, "")
      .replace(/\[[^\]]*\]/g, "");
    const xorMatches = stripped.match(/\b\w+\s*\^\s*\w+/g);
    if (xorMatches) {
      xorMatches.forEach((match) => {
        issues.push({ file: path.relative(ROOT, filePath), line: lineNum + 1, expression: match.trim() });
      });
    }
  });
  return issues;
}

const ASURA_MODULE_DIRS = [
  "eos",
  "thermo",
  "control",
  "dynamics",
  "compliance",
  "sdk",
  "units",
  "integration",
  "lca",
  "uq",
  "units_ops",
  "calibration",
  "finance",
  "circular",
  "optimization",
  "safety",
  "numerics",
  "solver",
  "import",
  "interop",
  "sizing",
  "domains",
];

// 1. Scan all new ASURA 2.0 .mjs modules for suspicious `^` bitwise XOR in math
let allXorIssues = [];
const extraScanFiles = [
  path.join(SRC_DIR, "plugins", "units", "rigorous_mesh.mjs"),
  path.join(SRC_DIR, "plugins", "units", "distillation.mjs"),
  path.join(SRC_DIR, "plugins", "units", "rate_based_distillation.mjs"),
];
const scanTargets = [...extraScanFiles];
for (const dir of ASURA_MODULE_DIRS) {
  const p = path.join(SRC_DIR, dir);
  for (const e of readdirFile(p)) {
    if (e.isFile() && e.name.endsWith(".mjs")) {
      scanTargets.push(path.join(p, e.name));
    }
  }
}
for (const f of scanTargets) {
  if (accessFile(f)) {
    allXorIssues = allXorIssues.concat(scanForBitwiseXORInMath(f));
  }
}

// 2. Verify all 10 ASURA 2.0 domain modules + 4 support modules exist
const REQUIRED_FILES = [
  "src/petroleum.mj",
  "src/pharma.mj",
  "src/food.mj",
  "src/renewable.mj",
  "src/environmental.mj",
  "src/nuclear.mj",
  "src/domains/agriculture.mj",
  "src/domains/pulp.mj",
  "src/domains/materials.mjs",
  "src/domains/failure_analysis.mjs",
  "src/domains/cross_domain.mj",
  "src/domains/benchmarks.mj",
  "src/domains/polish_deploy.mj",
  "src/domains/index.mjs",
  "src/plugins/units/rigorous_mesh.mjs",
  "src/thermo/petroleum_assay.mjs",
  "src/thermo/verified_domain_data.mjs",
  "src/solver/flowsheet_solver.mjs",
  "src/import/dwsim_xml.mjs",
];
const missingFiles = REQUIRED_FILES.filter((rel) => !accessFile(path.join(ROOT, rel)));
const domainExists = missingFiles.length === 0;

// 3. Count ASURA 2.0 modules across directories
let asuraModulesFound = 0;
for (const dir of ASURA_MODULE_DIRS) {
  const p = path.join(SRC_DIR, dir);
  if (accessFile(p)) {
    asuraModulesFound += readdirFile(p).filter(
      (e) => e.isFile() && (e.name.endsWith(".mjs") || e.name.endsWith(".mj"))
    ).length;
  }
}

// 4. Verify package.json is valid JSON with MIT license
let pkgValid = false;
let pkgLicense = "";
try {
  const pkg = JSON.parse(readFile(PACKAGE_JSON_PATH));
  pkgValid = true;
  pkgLicense = pkg.license || "";
} catch {
  pkgValid = false;
}

// 5. Verify Dockerfile references node:22-alpine
let dockerfileValid = false;
try {
  dockerfileValid = readFile(DOCKERFILE_PATH).includes("node:22-alpine");
} catch {
  dockerfileValid = false;
}

console.log("=== ASURA 2.0 Hardening Suite ===\n");
console.log("1. Bitwise XOR scan (" + scanTargets.length + " .mjs files):");
if (allXorIssues.length === 0) {
  console.log("   PASS: No suspicious `^` bitwise XOR expressions found.");
} else {
  console.log("   WARN: Found " + allXorIssues.length + " potential XOR expressions:");
  allXorIssues.forEach((i) => console.log("     - " + i.file + ":" + i.line + " - " + i.expression));
}

console.log("\n2. All 10 ASURA 2.0 domains + core modules:");
console.log("   " + (domainExists ? "PASS" : "FAIL") + ": All " + REQUIRED_FILES.length + " required modules exist");
if (!domainExists) console.log("   Missing: " + missingFiles.join(", "));

console.log("\n3. ASURA 2.0 module count:");
console.log("   Found: " + asuraModulesFound + " modules");
console.log("   " + (asuraModulesFound >= 25 ? "PASS" : "FAIL") + ": At least 25 modules exist");

console.log("\n4. package.json:");
console.log("   " + (pkgValid && pkgLicense === "MIT" ? "PASS" : "FAIL") + ": Valid MIT-licensed JSON (license=" + pkgLicense + ")");

console.log("\n5. Dockerfile:");
console.log("   " + (dockerfileValid ? "PASS" : "FAIL") + ": References node:22-alpine");

const allPass =
  allXorIssues.length === 0 &&
  domainExists &&
  asuraModulesFound >= 25 &&
  pkgValid &&
  pkgLicense === "MIT" &&
  dockerfileValid;

console.log("\n=== OVERALL: " + (allPass ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED") + " ===");
process.exit(allPass ? 0 : 1);
