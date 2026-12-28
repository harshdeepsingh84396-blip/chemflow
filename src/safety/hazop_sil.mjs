/**
 * Process Safety: Structured HAZOP Generator & IEC 61508 SIL / LOPA Calculator
 * ESM JavaScript module
 * 
 * Exports:
 *   generateHAZOPWorksheet
 *   calculateSILFromPFD
 *   calculatePFDavg
 *   runLOPAAnalysis
 *   HAZOP_GUIDE_WORDS
 */

export const HAZOP_GUIDE_WORDS = [
  "NO",
  "MORE",
  "LESS",
  "AS WELL AS",
  "PART OF",
  "REVERSE",
  "OTHER THAN",
];

export const PROCESS_PARAMETERS = [
  "FLOW",
  "PRESSURE",
  "TEMPERATURE",
  "LEVEL",
  "COMPOSITION",
];

/**
 * calculatePFDavg - Calculate average PFD for voting architectures
 * Architectures: 1oo1, 1oo2, 2oo2, 2oo3
 * Pure exponentiation (NEVER ^)
 * 
 * @param {number} PFD_d - Single component PFD demand
 * @param {string} arch - Architecture type ('1oo1', '1oo2', '2oo2', '2oo3')
 * @returns {number} Average PFD
 */
export function calculatePFDavg(PFD_d, arch) {
  // Pure exponentiation using ** operator
  const p = PFD_d;
  
  switch (arch) {
    case "1oo1":
      // 1 out of 1: PFD_avg = PFD_d
      return p;
    case "1oo2":
      // 1 out of 2: PFD_avg = PFD_d^2 / (2 - PFD_d)
      return (p ** 2) / (2 - p);
    case "2oo2":
      // 2 out of 2: PFD_avg = PFD_d^2 / (2 - PFD_d)^2
      return (p ** 2) / ((2 - p) ** 2);
    case "2oo3":
      // 2 out of 3: PFD_avg = (3 * PFD_d^2 - 2 * PFD_d^3) / (3 - 3*PFD_d + PFD_d^2)
      // Using binomial formulation
      return (3 * p ** 2 - 2 * p ** 3) / (3 - 3 * p + p ** 2);
    default:
      throw new Error(`Unknown architecture: ${arch}. Supported: 1oo1, 1oo2, 2oo2, 2oo3`);
  }
}

/**
 * calculateSILFromPFD - Map average PFD to SIL level per IEC 61508 low-demand bands
 * 
 * SIL 4: PFDavg < 10^-4
 * SIL 3: 10^-4 ≤ PFDavg < 10^-3
 * SIL 2: 10^-3 ≤ PFDavg < 10^-2
 * SIL 1: 10^-2 ≤ PFDavg < 10^-1
 * 
 * @param {number} pfdAvg - Average PFD value
 * @returns {{sil: number, pfdAvg: number}} SIL level and the PFD used
 */
export function calculateSILFromPFD(pfdAvg) {
  if (pfdAvg < 0 || pfdAvg > 1) {
    throw new Error(`Invalid PFDavg: ${pfdAvg}. Must be in (0, 1].`);
  }
  
  if (pfdAvg < 1e-4) {
    return { sil: 4, pfdAvg };
  } else if (pfdAvg < 1e-3) {
    return { sil: 3, pfdAvg };
  } else if (pfdAvg < 1e-2) {
    return { sil: 2, pfdAvg };
  } else {
    return { sil: 1, pfdAvg };
  }
}

/**
 * generateHAZOPWorksheet - Generate a HAZOP worksheet applying guide words to process parameters
 * 
 * @param {Object} options
 * @param {string[]} options.parameters - Process parameters (default: FLOW, PRESSURE, TEMPERATURE, LEVEL, COMPOSITION)
 * @param {string[]} options.guideWords - Guide words (default: HAZOP_GUIDE_WORDS)
 * @returns {Array<Object>} HAZOP study nodes
 */
export function generateHAZOPWorksheet({ parameters = PROCESS_PARAMETERS, guideWords = HAZOP_GUIDE_WORDS } = {}) {
  const rows = [];
  
  for (const param of parameters) {
    for (const gw of guideWords) {
      // Apply guide word to parameter
      const description = `Apply guide word "${gw}" to parameter "${param}"`;
      rows.push({
        parameter: param,
        guideWord: gw,
        deviation: `${gw} ${param}`,
        studyNode: `${param} - ${gw}`,
      });
    }
  }
  
  return rows;
}

/**
 * runLOPAAnalysis - Run a Layer of Protection Analysis (LOPA)
 * 
 * Evaluates initiating event frequency × IPL PFDs vs tolerable risk target
 * and required RRF/SIL
 * 
 * @param {Object} params
 * @param {number} params.initiatingEventFrequency - Initiating event frequency (per year)
 * @param {number[]} params.ipfPFD - Array of IPL Probability of Failure on Demand
 * @param {number} [params.tolerableRiskTarget] - Target risk (default 1e-6 per year)
 * @returns {Object} LOPA results
 */
export function runLOPAAnalysis({ initiatingEventFrequency, ipfPFD, tolerableRiskTarget = 1e-6 } = {}) {
  if (initiatingEventFrequency <= 0) {
    throw new Error("Initiating event frequency must be > 0");
  }
  
  if (!Array.isArray(ipfPFD) || ipfPFD.length === 0) {
    throw new Error("IPL PFD array must have at least one element");
  }
  
  // Calculate total PFD as product of all IPL PFDs (series system)
  let totalPFD = 1;
  for (let i = 0; i < ipfPFD.length; i++) {
    totalPFD *= ipfPFD[i];
  }
  
  const mitigatedRisk = initiatingEventFrequency * totalPFD;
  const riskReductionRequired = tolerableRiskTarget / initiatingEventFrequency;
  
  // Calculate required overall RRF
  const requiredRRF = initiatingEventFrequency / tolerableRiskTarget;
  
  // Calculate actual RRF from IPLs
  const actualRRF = 1 / totalPFD;
  
  // Gap analysis
  const rrfGap = requiredRRF / actualRRF;
  
  // Determine SIL requirement from the weakest IPL
  const silResults = ipfPFD.map(pfd => calculateSILFromPFD(pfd));
  const minSIL = Math.min(...silResults.map(r => r.sil));
  
  // Calculate required PFDavg for target risk
  const requiredPFDavg = tolerableRiskTarget / initiatingEventFrequency;
  
  return {
    initiatingEventFrequency,
    ipfPFD,
    totalPFD,
    mitigatedRisk,
    tolerableRiskTarget,
    requiredRRF,
    actualRRF,
    rrfGap,
    minSIL,
    requiredPFDavg,
    riskReductionRequired,
    analysis: {
      status: mitigatedRisk <= tolerableRiskTarget ? "ALARED" : "NOT ALARED",
      note: mitigatedRisk <= tolerableRiskTarget
        ? "Risk within tolerable limit"
        : `Risk exceeds target. Required RRF: ${requiredRRF.toExponential(2)}, Actual RRF: ${actualRRF.toExponential(2)}. Gap: ${rrfGap.toFixed(2)}x`,
    },
  };
}