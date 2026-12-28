// ============================================================
// ChemFlow Studio v10 - Thermodynamics Foundation (Enhanced)
// Self-contained, dependency-free property package.
// Components: critical properties, acentric factors, ideal-gas Cp,
// liquid Cp, latent heat, Antoine vapor pressure, Lee-Kesler fallback.
// EOS: Peng-Robinson with cubic root solver and fugacity coefficients.
// ============================================================

const R_GAS = 8.314462618; // J/(mol K)

// ------------------------------------------------------------
// Component database
// mw kg/kmol | tc K | pc Pa | omega | cpIg J/mol/K (fallback)
// tb K | hvapTb kJ/kg | liquidCp kJ/(kg K) | antoine [A,B,C] (T in degC, P in mmHg)
// ------------------------------------------------------------
const COMPONENTS = {
  water:             { mw: 18.015, tc: 647.10,  pc: 22.064e6, omega: 0.344, cpIg: 33.6,  tb: 373.15, hvapTb: 2257, liquidCp: 4.18,  antoine: [8.07131, 1730.63, 233.426] },
  methane:           { mw: 16.043, tc: 190.56,  pc: 4.599e6,  omega: 0.011, cpIg: 35.7,  tb: 111.66, hvapTb: 510,  liquidCp: 3.48,  antoine: [6.69561, 405.42, 267.66] },
  ethane:            { mw: 30.070, tc: 305.32,  pc: 4.872e6,  omega: 0.099, cpIg: 52.5,  tb: 184.55, hvapTb: 489,  liquidCp: 2.44,  antoine: [6.80266, 656.40, 256.40] },
  propane:           { mw: 44.097, tc: 369.83,  pc: 4.248e6,  omega: 0.152, cpIg: 73.6,  tb: 231.02, hvapTb: 425,  liquidCp: 2.50,  antoine: [6.82973, 813.20, 248.00] },
  n_butane:          { mw: 58.120, tc: 425.12,  pc: 3.796e6,  omega: 0.200, cpIg: 97.0,  tb: 272.65, hvapTb: 385,  liquidCp: 2.40,  antoine: [6.80896, 935.86, 238.73] },
  n_pentane:         { mw: 72.150, tc: 469.70,  pc: 3.370e6,  omega: 0.252, tb: 309.20, hvapTb: 357,  liquidCp: 2.30,  antoine: [6.87632, 1075.818, 233.00] },
  n_hexane:          { mw: 86.180, tc: 507.60,  pc: 3.025e6,  omega: 0.301, cpIg: 143.0, tb: 341.90, hvapTb: 335,  liquidCp: 2.26,  antoine: [6.87776, 1171.53, 224.366] },
  ethylene:          { mw: 28.054, tc: 282.34,  pc: 5.041e6,  omega: 0.087, cpIg: 42.9,  tb: 169.42, hvapTb: 482,  liquidCp: 2.18,  antoine: null },
  propylene:         { mw: 42.080, tc: 364.90,  pc: 4.600e6,  omega: 0.142, cpIg: 63.9,  tb: 225.45, hvapTb: 439,  liquidCp: 2.36,  antoine: null },
  benzene:           { mw: 78.110, tc: 562.05,  pc: 4.895e6,  omega: 0.210, cpIg: 82.4,  tb: 353.25, hvapTb: 394,  liquidCp: 1.74,  antoine: [6.90565, 1211.033, 220.79] },
  toluene:           { mw: 92.140, tc: 591.75,  pc: 4.108e6,  omega: 0.264, cpIg: 103.7, tb: 383.75, hvapTb: 360,  liquidCp: 1.70,  antoine: [6.95464, 1344.80, 219.48] },
  methanol:          { mw: 32.040, tc: 512.60,  pc: 8.097e6,  omega: 0.565, cpIg: 44.1,  tb: 337.85, hvapTb: 1101, liquidCp: 2.53,  antoine: [8.08097, 1582.271, 239.726] },
  ethanol:           { mw: 46.070, tc: 514.00,  pc: 6.148e6,  omega: 0.644, cpIg: 65.6,  tb: 351.44, hvapTb: 846,  liquidCp: 2.44,  antoine: [8.20417, 1642.89, 230.30] },
  acetone:           { mw: 58.080, tc: 508.10,  pc: 4.700e6,  omega: 0.307, cpIg: 75.0,  tb: 329.20, hvapTb: 501,  liquidCp: 2.15,  antoine: [7.02447, 1161.00, 224.00] },
  acetic_acid:       { mw: 60.050, tc: 592.00,  pc: 5.790e6,  omega: 0.467, cpIg: 63.4,  tb: 391.00, hvapTb: 402,  liquidCp: 2.05,  antoine: null },
  nitrogen:          { mw: 28.013, tc: 126.20,  pc: 3.400e6,  omega: 0.037, cpIg: 29.1,  tb: 77.36,  hvapTb: 199,  liquidCp: 2.04,  antoine: [6.49594, 255.821, 266.55] },
  oxygen:            { mw: 31.999, tc: 154.58,  pc: 5.043e6,  omega: 0.022, cpIg: 29.4,  tb: 90.19,  hvapTb: 213,  liquidCp: 1.70,  antoine: [6.83753, 340.25, 240.60] },
  carbon_dioxide:    { mw: 44.010, tc: 304.13,  pc: 7.377e6,  omega: 0.224, cpIg: 37.1,  tb: 194.70, hvapTb: 574,  liquidCp: 2.10,  antoine: null },
  hydrogen:          { mw: 2.016,  tc: 33.19,   pc: 1.313e6,  omega: -0.216, cpIg: 28.8, tb: 20.27,  hvapTb: 446,  liquidCp: 9.70,  antoine: null },
  ammonia:           { mw: 17.031, tc: 405.40,  pc: 11.333e6, omega: 0.256, cpIg: 35.1,  tb: 239.82, hvapTb: 1371, liquidCp: 4.70,  antoine: null },
  // --- v11 additions: refrigerants, cryogens, aromatics, solvents ---
  helium:            { mw: 4.003,  tc: 5.19,    pc: 227400,   omega: -0.385, cpIg: 20.8, tb: 4.22,   hvapTb: 20.5, liquidCp: 4.80,  antoine: null },
  neon:              { mw: 20.180, tc: 44.40,   pc: 2.756e6,  omega: -0.038, cpIg: 20.8, tb: 27.10,  hvapTb: 105,  liquidCp: 1.76,  antoine: null },
  argon:             { mw: 39.948, tc: 150.87,  pc: 4.898e6,  omega: -0.002, cpIg: 20.8, tb: 87.30,  hvapTb: 161,  liquidCp: 1.08,  antoine: [6.41437, 252.11, 227.66] },
  isobutane:         { mw: 58.120, tc: 407.80,  pc: 3.640e6,  omega: 0.176,  cpIg: 97.0, tb: 261.40, hvapTb: 366,  liquidCp: 2.38,  antoine: [6.69857, 841.47, 240.58] },
  isopentane:        { mw: 72.150, tc: 460.40,  pc: 3.382e6,  omega: 0.228,  cpIg: 121.0, tb: 300.90, hvapTb: 342, liquidCp: 2.28,  antoine: [6.84666, 1018.43, 236.68] },
  n_heptane:         { mw: 100.21, tc: 540.20,  pc: 2.740e6,  omega: 0.349,  cpIg: 165.0, tb: 371.60, hvapTb: 316, liquidCp: 2.24,  antoine: [6.89386, 1264.37, 216.64] },
  n_octane:          { mw: 114.23, tc: 568.70,  pc: 2.490e6,  omega: 0.396,  cpIg: 187.0, tb: 398.80, hvapTb: 303, liquidCp: 2.23,  antoine: [6.91455, 1355.13, 209.50] },
  cyclohexane:       { mw: 84.16,  tc: 553.60,  pc: 4.075e6,  omega: 0.211,  cpIg: 107.0, tb: 353.90, hvapTb: 358, liquidCp: 1.75,  antoine: [6.84136, 1201.53, 222.65] },
  ethylbenzene:      { mw: 106.17, tc: 617.20,  pc: 3.600e6,  omega: 0.299,  cpIg: 120.0, tb: 383.80, hvapTb: 336, liquidCp: 1.73,  antoine: [6.95719, 1421.91, 213.21] },
  styrene:           { mw: 104.15, tc: 647.00,  pc: 4.010e6,  omega: 0.297,  cpIg: 122.0, tb: 418.30, hvapTb: 360, liquidCp: 1.72,  antoine: [6.95000, 1420.00, 210.00] },
  phenol:            { mw: 94.11,  tc: 694.00,  pc: 6.130e6,  omega: 0.439,  cpIg: 104.0, tb: 455.00, hvapTb: 910, liquidCp: 1.43,  antoine: [6.92618, 1395.40, 170.00] },
  aniline:           { mw: 93.13,  tc: 699.00,  pc: 5.310e6,  omega: 0.383,  cpIg: 105.0, tb: 457.40, hvapTb: 480, liquidCp: 2.07,  antoine: [6.91415, 1391.91, 150.52] },
  acetophenone:      { mw: 120.15, tc: 701.00,  pc: 4.210e6,  omega: 0.422,  cpIg: 115.0, tb: 486.50, hvapTb: 350, liquidCp: 1.70,  antoine: [6.94964, 1600.50, 168.00] },
  dichloromethane:   { mw: 84.93,  tc: 510.00,  pc: 6.200e6,  omega: 0.193,  cpIg: 51.0,  tb: 396.50, hvapTb: 329, liquidCp: 1.15,  antoine: [6.96746, 1181.70, 224.41] },
  chloroform:        { mw: 119.38, tc: 536.40,  pc: 5.470e6,  omega: 0.216,  cpIg: 65.0,  tb: 334.30, hvapTb: 247, liquidCp: 0.96,  antoine: [6.90668, 1163.03, 227.44] },
  ethyl_acetate:     { mw: 88.11,  tc: 523.30,  pc: 3.830e6,  omega: 0.363,  cpIg: 100.0, tb: 350.30, hvapTb: 366, liquidCp: 1.92,  antoine: [7.00166, 1225.70, 218.45] },
  methyl_acetate:    { mw: 74.08,  tc: 506.60,  pc: 4.700e6,  omega: 0.325,  cpIg: 86.0,  tb: 330.30, hvapTb: 397, liquidCp: 1.95,  antoine: [7.06905, 1190.00, 226.00] },
  thf:               { mw: 72.11,  tc: 540.20,  pc: 5.190e6,  omega: 0.289,  cpIg: 82.0,  tb: 339.10, hvapTb: 420, liquidCp: 1.94,  antoine: [6.99466, 1202.94, 223.23] },
  acetonitrile:      { mw: 41.05,  tc: 545.50,  pc: 4.830e6,  omega: 0.338,  cpIg: 65.0,  tb: 354.80, hvapTb: 704, liquidCp: 1.57,  antoine: [7.10618, 1301.67, 229.00] },
  hydrogen_sulfide:  { mw: 34.08,  tc: 373.20,  pc: 8.963e6,  omega: 0.096,  cpIg: 34.0,  tb: 213.50, hvapTb: 552, liquidCp: 1.00,  antoine: [6.83640, 746.00, 255.00] },
  formic_acid:       { mw: 46.03,  tc: 588.00,  pc: 5.810e6,  omega: 0.333,  cpIg: 56.0,  tb: 377.90, hvapTb: 766, liquidCp: 2.00,  antoine: [6.94470, 1289.00, 218.00] },
  dimethylformamide: { mw: 73.09,  tc: 649.00,  pc: 4.400e6,  omega: 0.367,  cpIg: 93.0,  tb: 425.90, hvapTb: 475, liquidCp: 1.76,  antoine: [7.05713, 1511.60, 210.20] },
  // --- ASURA 2.0 expanded industrial components (hydrocarbons, solvents, acid gases) ---
  n_nonane:          { mw: 128.26, tc: 594.60,  pc: 2.290e6,  omega: 0.444,  cpIg: 211.7, tb: 423.97, hvapTb: 295, liquidCp: 2.22,  antoine: [6.93513, 1428.81, 201.62] },
  n_decane:          { mw: 142.29, tc: 617.70,  pc: 2.110e6,  omega: 0.492,  cpIg: 234.5, tb: 447.30, hvapTb: 276, liquidCp: 2.21,  antoine: [6.95367, 1501.27, 194.48] },
  o_xylene:          { mw: 106.17, tc: 630.30,  pc: 3.732e6,  omega: 0.312,  cpIg: 133.3, tb: 417.58, hvapTb: 347, liquidCp: 1.72,  antoine: [6.99891, 1474.68, 213.69] },
  m_xylene:          { mw: 106.17, tc: 617.00,  pc: 3.541e6,  omega: 0.326,  cpIg: 127.6, tb: 412.27, hvapTb: 343, liquidCp: 1.71,  antoine: [7.00908, 1462.27, 215.11] },
  p_xylene:          { mw: 106.17, tc: 616.20,  pc: 3.511e6,  omega: 0.322,  cpIg: 126.9, tb: 411.51, hvapTb: 340, liquidCp: 1.70,  antoine: [6.99052, 1453.43, 215.31] },
  naphthalene:       { mw: 128.17, tc: 748.40,  pc: 4.051e6,  omega: 0.302,  cpIg: 132.5, tb: 491.14, hvapTb: 338, liquidCp: 1.68,  antoine: [7.01065, 1733.71, 201.86] },
  dmso:              { mw: 78.13,  tc: 729.00,  pc: 5.650e6,  omega: 0.281,  cpIg: 89.0,  tb: 462.15, hvapTb: 550, liquidCp: 1.96,  antoine: [7.11859, 1635.20, 200.50] },
  nmp:               { mw: 99.13,  tc: 724.00,  pc: 4.520e6,  omega: 0.357,  cpIg: 112.0, tb: 475.15, hvapTb: 445, liquidCp: 1.78,  antoine: [7.08120, 1678.00, 198.00] },
  glycerol:          { mw: 92.09,  tc: 850.00,  pc: 7.500e6,  omega: 0.513,  cpIg: 118.0, tb: 563.15, hvapTb: 662, liquidCp: 2.40,  antoine: null },
  carbon_monoxide:   { mw: 28.01,  tc: 132.92,  pc: 3.499e6,  omega: 0.048,  cpIg: 29.1,  tb: 81.65,  hvapTb: 215, liquidCp: 2.15,  antoine: [6.69422, 291.74, 267.99] },
  sulfur_dioxide:    { mw: 64.06,  tc: 430.80,  pc: 7.884e6,  omega: 0.256,  cpIg: 39.9,  tb: 263.13, hvapTb: 389, liquidCp: 1.36,  antoine: [7.28228, 999.90, 237.19] },
  hydrogen_chloride: { mw: 36.46,  tc: 324.65,  pc: 8.310e6,  omega: 0.132,  cpIg: 29.1,  tb: 188.15, hvapTb: 443, liquidCp: 1.60,  antoine: [7.17000, 745.80, 258.88] },
  methyl_mercaptan:  { mw: 48.11,  tc: 470.00,  pc: 7.230e6,  omega: 0.153,  cpIg: 50.2,  tb: 279.11, hvapTb: 511, liquidCp: 1.85,  antoine: [7.03163, 1015.55, 238.71] },
  diethyl_ether:     { mw: 74.12,  tc: 466.70,  pc: 3.640e6,  omega: 0.281,  cpIg: 112.5, tb: 307.58, hvapTb: 357, liquidCp: 2.32,  antoine: [6.92032, 1064.07, 228.80] },
  isopropyl_alcohol: { mw: 60.10,  tc: 508.30,  pc: 4.762e6,  omega: 0.665,  cpIg: 89.3,  tb: 355.41, hvapTb: 663, liquidCp: 2.57,  antoine: [8.11778, 1580.92, 219.61] },
  n_butanol:         { mw: 74.12,  tc: 563.05,  pc: 4.423e6,  omega: 0.594,  cpIg: 110.0, tb: 390.88, hvapTb: 584, liquidCp: 2.39,  antoine: [7.47680, 1362.39, 178.77] },
  ethylene_glycol:   { mw: 62.07,  tc: 719.70,  pc: 7.700e6,  omega: 0.487,  cpIg: 97.0,  tb: 470.45, hvapTb: 800, liquidCp: 2.38,  antoine: [8.09080, 2088.90, 203.45] },
  furfural:          { mw: 96.09,  tc: 670.15,  pc: 5.500e6,  omega: 0.367,  cpIg: 102.0, tb: 434.85, hvapTb: 451, liquidCp: 1.74,  antoine: [6.57590, 1198.70, 162.80] },
  pyridine:          { mw: 79.10,  tc: 620.00,  pc: 5.630e6,  omega: 0.243,  cpIg: 78.1,  tb: 388.41, hvapTb: 444, liquidCp: 1.66,  antoine: [7.04115, 1373.80, 214.98] },
  // --- ASURA 2.1 component-database scale expansion: refrigerants, amines, solvents, glycols, heavy n-alkanes, sulfur/other gases, noble gases ---
  r134a:             { mw: 102.03, tc: 374.21, pc: 4.059e6, omega: 0.327,  cpIg: 90.0,  tb: 247.08, hvapTb: 217,  liquidCp: 1.43,  antoine: null },
  r32:               { mw: 52.024, tc: 351.26, pc: 5.782e6, omega: 0.277,  cpIg: 58.0,  tb: 221.50, hvapTb: 390,  liquidCp: 1.90,  antoine: null },
  r125:              { mw: 120.02, tc: 339.17, pc: 3.618e6, omega: 0.305,  cpIg: 95.0,  tb: 225.06, hvapTb: 165,  liquidCp: 1.27,  antoine: null },
  r143a:             { mw: 84.04,  tc: 346.04, pc: 3.761e6, omega: 0.261,  cpIg: 78.0,  tb: 225.91, hvapTb: 248,  liquidCp: 1.60,  antoine: null },
  r1234yf:           { mw: 114.04, tc: 367.85, pc: 3.382e6, omega: 0.276,  cpIg: 92.0,  tb: 243.70, hvapTb: 180,  liquidCp: 1.35,  antoine: null },
  r1234ze:           { mw: 114.04, tc: 382.51, pc: 3.634e6, omega: 0.313,  cpIg: 90.0,  tb: 254.18, hvapTb: 195,  liquidCp: 1.40,  antoine: null },
  monoethanolamine:  { mw: 61.08,  tc: 665.0,  pc: 6.81e6,  omega: 0.921,  cpIg: 92.0,  tb: 443.65, hvapTb: 823,  liquidCp: 2.78,  antoine: [8.22363, 2139.80, 230.0] },
  diethanolamine:    { mw: 105.14, tc: 737.0,  pc: 3.20e6,  omega: 1.035,  cpIg: 160.0, tb: 541.0,  hvapTb: 570,  liquidCp: 3.00,  antoine: null },
  methyldiethanolamine: { mw: 119.16, tc: 720.0, pc: 2.70e6, omega: 1.10, cpIg: 185.0, tb: 520.0, hvapTb: 520, liquidCp: 2.70, antoine: [8.58849, 2721.70, 230.0] },
  sulfolane:         { mw: 120.17, tc: 850.0,  pc: 5.00e6,  omega: 0.45,  cpIg: 155.0, tb: 560.5,  hvapTb: 430,  liquidCp: 1.63,  antoine: null },
  propylene_carbonate: { mw: 102.09, tc: 778.0, pc: 6.00e6, omega: 0.60,  cpIg: 140.0, tb: 515.0,  hvapTb: 430,  liquidCp: 1.87,  antoine: null },
  methyl_ethyl_ketone: { mw: 72.11, tc: 535.5, pc: 4.15e6, omega: 0.32, cpIg: 95.0, tb: 352.79, hvapTb: 358,  liquidCp: 2.14,  antoine: null },
  mtbe:              { mw: 88.15,  tc: 497.1,  pc: 3.43e6,  omega: 0.27,  cpIg: 130.0, tb: 328.40, hvapTb: 328,  liquidCp: 2.24,  antoine: null },
  diethylene_glycol: { mw: 106.12, tc: 744.6,  pc: 4.60e6,  omega: 0.72,  cpIg: 140.0, tb: 518.20, hvapTb: 700,  liquidCp: 2.31,  antoine: null },
  triethylene_glycol: { mw: 150.17, tc: 787.0, pc: 3.90e6,  omega: 0.90,  cpIg: 185.0, tb: 560.00, hvapTb: 520,  liquidCp: 2.14,  antoine: null },
  propylene_glycol:  { mw: 76.09,  tc: 626.0,  pc: 6.00e6,  omega: 0.62,  cpIg: 122.0, tb: 460.5,  hvapTb: 712,  liquidCp: 2.50,  antoine: [8.45009, 2324.34, 230.0] },
  n_propanol:        { mw: 60.10,  tc: 536.8,  pc: 5.17e6,  omega: 0.62,  cpIg: 103.0, tb: 370.30, hvapTb: 676,  liquidCp: 2.56,  antoine: null },
  isobutanol:        { mw: 74.12,  tc: 563.0,  pc: 4.43e6,  omega: 0.59,  cpIg: 109.0, tb: 381.10, hvapTb: 578,  liquidCp: 2.48,  antoine: null },
  tert_butanol:      { mw: 74.12,  tc: 506.2,  pc: 3.97e6,  omega: 0.61,  cpIg: 112.0, tb: 355.50, hvapTb: 630,  liquidCp: 2.70,  antoine: null },
  sec_butanol:       { mw: 74.12,  tc: 536.0,  pc: 4.23e6,  omega: 0.58,  cpIg: 112.0, tb: 372.50, hvapTb: 593,  liquidCp: 2.65,  antoine: null },
  n_undecane:        { mw: 156.31, tc: 638.8,  pc: 1.98e6,  omega: 0.53,  cpIg: 257.0, tb: 469.10, hvapTb: 262,  liquidCp: 2.20,  antoine: null },
  n_dodecane:        { mw: 170.34, tc: 658.1,  pc: 1.82e6,  omega: 0.579, cpIg: 280.0, tb: 489.50, hvapTb: 245,  liquidCp: 2.20,  antoine: null },
  n_tridecane:       { mw: 184.37, tc: 675.0,  pc: 1.68e6,  omega: 0.619, cpIg: 304.0, tb: 508.60, hvapTb: 231,  liquidCp: 2.19,  antoine: null },
  n_tetradecane:     { mw: 198.39, tc: 693.0,  pc: 1.57e6,  omega: 0.644, cpIg: 327.0, tb: 526.70, hvapTb: 220,  liquidCp: 2.19,  antoine: null },
  n_pentadecane:     { mw: 212.42, tc: 708.0,  pc: 1.48e6,  omega: 0.697, cpIg: 350.0, tb: 543.80, hvapTb: 211,  liquidCp: 2.18,  antoine: null },
  n_hexadecane:      { mw: 226.44, tc: 723.0,  pc: 1.41e6,  omega: 0.742, cpIg: 374.0, tb: 560.00, hvapTb: 203,  liquidCp: 2.18,  antoine: null },
  cyclopentane:      { mw: 70.13,  tc: 511.7,  pc: 4.51e6,  omega: 0.195, cpIg: 90.0,  tb: 322.40, hvapTb: 393,  liquidCp: 2.05,  antoine: null },
  methylcyclohexane: { mw: 98.19,  tc: 572.2,  pc: 3.47e6,  omega: 0.235, cpIg: 135.0, tb: 374.00, hvapTb: 320,  liquidCp: 1.82,  antoine: null },
  cumene:            { mw: 120.19, tc: 631.0,  pc: 3.21e6,  omega: 0.326, cpIg: 150.0, tb: 425.60, hvapTb: 315,  liquidCp: 1.87,  antoine: null },
  biphenyl:          { mw: 154.21, tc: 789.0,  pc: 3.85e6,  omega: 0.365, cpIg: 184.0, tb: 529.20, hvapTb: 363,  liquidCp: 1.90,  antoine: null },
  acetylene:         { mw: 26.038, tc: 308.3,  pc: 6.14e6,  omega: 0.184, cpIg: 44.0,  tb: 189.30, hvapTb: 720,  liquidCp: 2.00,  antoine: null },
  carbonyl_sulfide:  { mw: 60.075, tc: 378.8,  pc: 6.34e6,  omega: 0.097, cpIg: 41.5,  tb: 223.50, hvapTb: 362,  liquidCp: 1.40,  antoine: null },
  carbon_disulfide:  { mw: 76.14,  tc: 552.0,  pc: 7.90e6,  omega: 0.109, cpIg: 45.4,  tb: 319.40, hvapTb: 351,  liquidCp: 1.00,  antoine: null },
  dimethyl_sulfide:  { mw: 62.13,  tc: 503.0,  pc: 5.54e6,  omega: 0.19,  cpIg: 72.0,  tb: 310.80, hvapTb: 450,  liquidCp: 2.00,  antoine: null },
  thiophene:         { mw: 84.14,  tc: 579.0,  pc: 5.70e6,  omega: 0.20,  cpIg: 87.5,  tb: 357.30, hvapTb: 362,  liquidCp: 1.62,  antoine: null },
  nitrous_oxide:     { mw: 44.013, tc: 309.52, pc: 7.245e6, omega: 0.162, cpIg: 38.7,  tb: 184.67, hvapTb: 374,  liquidCp: 2.00,  antoine: null },
  nitric_oxide:      { mw: 30.006, tc: 180.0,  pc: 6.48e6,  omega: 0.583, cpIg: 29.9,  tb: 121.40, hvapTb: 460,  liquidCp: 2.00,  antoine: null },
  hydrogen_cyanide:  { mw: 27.03,  tc: 456.7,  pc: 5.39e6,  omega: 0.41,  cpIg: 35.0,  tb: 298.80, hvapTb: 933,  liquidCp: 2.60,  antoine: null },
  hydrogen_fluoride: { mw: 20.006, tc: 461.0,  pc: 6.48e6,  omega: 0.38,  cpIg: 29.1,  tb: 292.70, hvapTb: 1450, liquidCp: 2.40,  antoine: null },
  methylamine:       { mw: 31.06,  tc: 430.1,  pc: 7.40e6,  omega: 0.29,  cpIg: 49.0,  tb: 266.85, hvapTb: 1370, liquidCp: 2.60,  antoine: null },
  ethylamine:        { mw: 45.08,  tc: 456.0,  pc: 5.65e6,  omega: 0.283, cpIg: 67.0,  tb: 289.60, hvapTb: 1150, liquidCp: 2.70,  antoine: null },
  ethylene_oxide:    { mw: 44.05,  tc: 468.9,  pc: 7.19e6,  omega: 0.362, cpIg: 48.0,  tb: 283.5,  hvapTb: 580,  liquidCp: 2.40,  antoine: [6.87163, 959.19, 230.0] },
  propylene_oxide:   { mw: 58.08,  tc: 482.2,  pc: 4.92e6,  omega: 0.44,  cpIg: 72.0,  tb: 307.4,  hvapTb: 500,  liquidCp: 2.30,  antoine: [7.12265, 1120.91, 230.0] },
  krypton:           { mw: 83.798, tc: 209.45, pc: 5.525e6, omega: -0.0009, cpIg: 20.8, tb: 119.93, hvapTb: 108,  liquidCp: 1.05,  antoine: null },
  xenon:             { mw: 131.29, tc: 289.70, pc: 5.842e6, omega: 0.00363, cpIg: 20.8, tb: 165.05, hvapTb: 96,  liquidCp: 0.96,  antoine: null },
  // --- ASURA 2.2 component-database expansion (106 -> 183 species) ---
  // NOTE: All values below are literature-typical DIPPR/NIST-style engineering
  // approximations compiled for process simulation screening (critical constants,
  // acentric factor, normal boiling point, latent heat at Tb, liquid Cp and
  // low-pressure ideal-gas Cp). They are not a certified custody-transfer or
  // safety datasheet source; use antoine: null unless an explicit calibrated
  // Antoine fit is supplied (Lee-Kesler generalized vapor pressure is used).
  // Omitted cpIg on a few legacy entries is intentional (left unchanged); every
  // new entry carries the full numeric property set.
  //
  // C4/C5 isomers and olefins / diolefins
  neopentane:        { mw: 72.150, tc: 433.80, pc: 3.196e6, omega: 0.196, cpIg: 120.0, tb: 282.65, hvapTb: 321, liquidCp: 2.39, antoine: null },
  isobutene:         { mw: 56.108, tc: 418.10, pc: 4.010e6, omega: 0.143, cpIg: 89.0,  tb: 266.25, hvapTb: 400, liquidCp: 2.38, antoine: null },
  '1_butene':        { mw: 56.108, tc: 419.50, pc: 4.020e6, omega: 0.191, cpIg: 87.0,  tb: 266.90, hvapTb: 394, liquidCp: 2.36, antoine: null },
  cis_2_butene:      { mw: 56.108, tc: 435.80, pc: 4.230e6, omega: 0.202, cpIg: 88.0,  tb: 276.90, hvapTb: 390, liquidCp: 2.33, antoine: null },
  trans_2_butene:    { mw: 56.108, tc: 428.60, pc: 4.100e6, omega: 0.210, cpIg: 87.0,  tb: 274.00, hvapTb: 391, liquidCp: 2.32, antoine: null },
  '1_3_butadiene':   { mw: 54.092, tc: 425.00, pc: 4.330e6, omega: 0.195, cpIg: 79.0,  tb: 268.60, hvapTb: 422, liquidCp: 2.30, antoine: null },
  isoprene:          { mw: 68.119, tc: 484.00, pc: 3.800e6, omega: 0.206, cpIg: 102.0, tb: 307.20, hvapTb: 357, liquidCp: 2.20, antoine: null },
  '1_hexene':        { mw: 84.162, tc: 504.00, pc: 3.210e6, omega: 0.285, cpIg: 123.0, tb: 336.50, hvapTb: 340, liquidCp: 2.20, antoine: null },
  '1_octene':        { mw: 112.216, tc: 567.00, pc: 2.620e6, omega: 0.394, cpIg: 165.0, tb: 394.40, hvapTb: 305, liquidCp: 2.15, antoine: null },
  cyclopropane:      { mw: 42.081, tc: 397.90, pc: 5.580e6, omega: 0.124, cpIg: 56.0,  tb: 240.30, hvapTb: 425, liquidCp: 2.10, antoine: null },
  ethylcyclohexane:  { mw: 112.216, tc: 609.00, pc: 3.050e6, omega: 0.310, cpIg: 165.0, tb: 404.80, hvapTb: 300, liquidCp: 1.80, antoine: null },
  alpha_methylstyrene: { mw: 118.18, tc: 654.00, pc: 3.420e6, omega: 0.320, cpIg: 136.0, tb: 438.60, hvapTb: 330, liquidCp: 1.80, antoine: null },
  decalin:           { mw: 138.25, tc: 688.00, pc: 3.100e6, omega: 0.300, cpIg: 195.0, tb: 468.90, hvapTb: 295, liquidCp: 1.75, antoine: null },
  tetralin:          { mw: 132.20, tc: 700.00, pc: 3.550e6, omega: 0.346, cpIg: 172.0, tb: 480.80, hvapTb: 310, liquidCp: 1.73, antoine: null },
  '1_methylnaphthalene': { mw: 142.20, tc: 772.00, pc: 3.600e6, omega: 0.310, cpIg: 168.0, tb: 517.70, hvapTb: 300, liquidCp: 1.75, antoine: null },
  methylacetylene:   { mw: 40.064, tc: 402.40, pc: 5.630e6, omega: 0.215, cpIg: 60.0,  tb: 249.95, hvapTb: 519, liquidCp: 2.25, antoine: null },
  // Oxygenates: ketones, esters, acids, anhydrides, lactones, carbonates, ethers
  mibk:              { mw: 100.16, tc: 571.00, pc: 3.270e6, omega: 0.360, cpIg: 145.0, tb: 389.60, hvapTb: 321, liquidCp: 2.00, antoine: null },
  methyl_formate:    { mw: 60.052, tc: 487.20, pc: 5.990e6, omega: 0.255, cpIg: 71.0,  tb: 304.90, hvapTb: 486, liquidCp: 2.30, antoine: null },
  ethyl_formate:     { mw: 74.079, tc: 519.00, pc: 5.230e6, omega: 0.281, cpIg: 92.0,  tb: 327.50, hvapTb: 410, liquidCp: 2.15, antoine: null },
  propyl_acetate:    { mw: 102.132, tc: 549.00, pc: 3.330e6, omega: 0.355, cpIg: 138.0, tb: 374.70, hvapTb: 335, liquidCp: 2.00, antoine: null },
  butyl_acetate:     { mw: 116.158, tc: 575.00, pc: 3.090e6, omega: 0.405, cpIg: 160.0, tb: 399.30, hvapTb: 310, liquidCp: 1.95, antoine: null },
  vinyl_acetate:     { mw: 86.089, tc: 526.00, pc: 4.320e6, omega: 0.340, cpIg: 100.0, tb: 345.70, hvapTb: 350, liquidCp: 1.95, antoine: null },
  methyl_methacrylate: { mw: 100.117, tc: 563.00, pc: 3.680e6, omega: 0.333, cpIg: 132.0, tb: 374.00, hvapTb: 330, liquidCp: 1.95, antoine: null },
  propionic_acid:    { mw: 74.079, tc: 612.00, pc: 5.370e6, omega: 0.440, cpIg: 85.0,  tb: 414.50, hvapTb: 490, liquidCp: 2.10, antoine: null },
  butyric_acid:      { mw: 88.106, tc: 628.00, pc: 4.820e6, omega: 0.480, cpIg: 110.0, tb: 436.80, hvapTb: 490, liquidCp: 2.00, antoine: null },
  acrylic_acid:      { mw: 72.063, tc: 615.00, pc: 5.660e6, omega: 0.440, cpIg: 82.0,  tb: 414.00, hvapTb: 560, liquidCp: 2.10, antoine: null },
  benzoic_acid:      { mw: 122.123, tc: 751.00, pc: 4.500e6, omega: 0.560, cpIg: 140.0, tb: 522.00, hvapTb: 440, liquidCp: 1.60, antoine: null },
  acetic_anhydride:  { mw: 102.089, tc: 577.00, pc: 3.950e6, omega: 0.440, cpIg: 118.0, tb: 412.00, hvapTb: 380, liquidCp: 1.80, antoine: null },
  cyclohexanone:     { mw: 98.145, tc: 629.00, pc: 3.850e6, omega: 0.380, cpIg: 130.0, tb: 428.80, hvapTb: 345, liquidCp: 1.95, antoine: null },
  cyclopentanone:    { mw: 84.118, tc: 588.00, pc: 4.500e6, omega: 0.360, cpIg: 108.0, tb: 403.60, hvapTb: 365, liquidCp: 1.95, antoine: null },
  dmac:              { mw: 87.122, tc: 658.00, pc: 4.200e6, omega: 0.400, cpIg: 108.0, tb: 438.20, hvapTb: 400, liquidCp: 1.90, antoine: null },
  ethylene_carbonate: { mw: 88.062, tc: 806.00, pc: 6.200e6, omega: 0.550, cpIg: 100.0, tb: 521.00, hvapTb: 500, liquidCp: 1.96, antoine: null },
  '1_4_dioxane':     { mw: 88.106, tc: 587.00, pc: 5.210e6, omega: 0.290, cpIg: 113.0, tb: 374.30, hvapTb: 370, liquidCp: 1.80, antoine: null },
  furan:             { mw: 68.074, tc: 490.00, pc: 5.500e6, omega: 0.200, cpIg: 70.0,  tb: 304.60, hvapTb: 390, liquidCp: 1.70, antoine: null },
  // Amines / alkanolamines
  morpholine:        { mw: 87.122, tc: 621.00, pc: 4.700e6, omega: 0.420, cpIg: 110.0, tb: 401.40, hvapTb: 415, liquidCp: 2.10, antoine: null },
  piperidine:        { mw: 85.150, tc: 594.00, pc: 4.500e6, omega: 0.320, cpIg: 115.0, tb: 379.40, hvapTb: 390, liquidCp: 2.15, antoine: null },
  ethylenediamine:   { mw: 60.100, tc: 593.00, pc: 6.500e6, omega: 0.500, cpIg: 92.0,  tb: 390.40, hvapTb: 630, liquidCp: 2.40, antoine: null },
  diethylamine:      { mw: 73.139, tc: 496.60, pc: 3.630e6, omega: 0.300, cpIg: 115.0, tb: 328.80, hvapTb: 380, liquidCp: 2.35, antoine: null },
  triethylamine:     { mw: 101.193, tc: 535.00, pc: 3.030e6, omega: 0.320, cpIg: 168.0, tb: 362.30, hvapTb: 340, liquidCp: 2.20, antoine: null },
  n_butylamine:      { mw: 73.139, tc: 531.00, pc: 4.240e6, omega: 0.380, cpIg: 112.0, tb: 350.30, hvapTb: 420, liquidCp: 2.35, antoine: null },
  diethylenetriamine: { mw: 103.17, tc: 680.00, pc: 3.800e6, omega: 0.700, cpIg: 160.0, tb: 480.50, hvapTb: 520, liquidCp: 2.50, antoine: null },
  diisopropanolamine: { mw: 133.19, tc: 720.00, pc: 2.900e6, omega: 1.000, cpIg: 200.0, tb: 521.00, hvapTb: 470, liquidCp: 2.60, antoine: null },
  // Ethers and specialty solvents
  diisopropyl_ether: { mw: 102.178, tc: 500.00, pc: 2.880e6, omega: 0.330, cpIg: 155.0, tb: 341.60, hvapTb: 320, liquidCp: 2.25, antoine: null },
  etbe:              { mw: 102.178, tc: 507.00, pc: 2.850e6, omega: 0.310, cpIg: 155.0, tb: 345.90, hvapTb: 310, liquidCp: 2.20, antoine: null },
  dme:               { mw: 46.069, tc: 400.40, pc: 5.370e6, omega: 0.197, cpIg: 65.0,  tb: 248.30, hvapTb: 465, liquidCp: 2.50, antoine: null },
  nitromethane:      { mw: 61.040, tc: 588.00, pc: 6.300e6, omega: 0.420, cpIg: 64.0,  tb: 374.40, hvapTb: 560, liquidCp: 1.90, antoine: null },
  nitrobenzene:      { mw: 123.111, tc: 719.00, pc: 4.400e6, omega: 0.440, cpIg: 128.0, tb: 484.00, hvapTb: 330, liquidCp: 1.60, antoine: null },
  dimethyl_carbonate: { mw: 90.078, tc: 557.00, pc: 4.900e6, omega: 0.350, cpIg: 100.0, tb: 363.30, hvapTb: 370, liquidCp: 1.85, antoine: null },
  bromine:           { mw: 159.808, tc: 588.00, pc: 10.30e6, omega: 0.090, cpIg: 36.0,  tb: 332.00, hvapTb: 193, liquidCp: 0.55, antoine: null },
  // Inorganic gases / industrial intermediates
  nitrogen_dioxide:  { mw: 46.006, tc: 431.35, pc: 10.13e6, omega: 0.300, cpIg: 47.0,  tb: 294.30, hvapTb: 413, liquidCp: 1.50, antoine: null },
  sulfur_trioxide:   { mw: 80.063, tc: 491.00, pc: 8.200e6, omega: 0.290, cpIg: 55.0,  tb: 317.80, hvapTb: 500, liquidCp: 1.40, antoine: null },
  chlorine:          { mw: 70.906, tc: 416.90, pc: 7.990e6, omega: 0.069, cpIg: 33.9,  tb: 239.10, hvapTb: 288, liquidCp: 0.96, antoine: null },
  ozone:             { mw: 47.998, tc: 261.00, pc: 5.570e6, omega: 0.220, cpIg: 39.0,  tb: 161.30, hvapTb: 316, liquidCp: 1.60, antoine: null },
  phosgene:          { mw: 98.916, tc: 455.00, pc: 5.670e6, omega: 0.240, cpIg: 57.0,  tb: 281.30, hvapTb: 280, liquidCp: 1.20, antoine: null },
  boron_trifluoride: { mw: 67.806, tc: 260.90, pc: 4.980e6, omega: 0.350, cpIg: 50.0,  tb: 172.60, hvapTb: 380, liquidCp: 1.50, antoine: null },
  silane:            { mw: 32.117, tc: 269.70, pc: 4.840e6, omega: 0.110, cpIg: 42.0,  tb: 161.40, hvapTb: 420, liquidCp: 2.20, antoine: null },
  hydrogen_bromide:  { mw: 80.912, tc: 363.00, pc: 8.550e6, omega: 0.130, cpIg: 29.2,  tb: 206.50, hvapTb: 440, liquidCp: 1.10, antoine: null },
  hydrogen_iodide:   { mw: 127.912, tc: 424.00, pc: 8.310e6, omega: 0.060, cpIg: 29.2,  tb: 237.60, hvapTb: 260, liquidCp: 0.90, antoine: null },
  sulfur_hexafluoride: { mw: 146.055, tc: 318.70, pc: 3.760e6, omega: 0.210, cpIg: 97.0, tb: 223.60, hvapTb: 160, liquidCp: 1.10, antoine: null },
  fluorine:          { mw: 37.997, tc: 144.40, pc: 5.220e6, omega: 0.090, cpIg: 31.3,  tb: 85.00,  hvapTb: 180, liquidCp: 1.65, antoine: null },
  hydrazine:         { mw: 32.045, tc: 653.00, pc: 14.70e6, omega: 0.520, cpIg: 52.0,  tb: 386.70, hvapTb: 1200, liquidCp: 3.10, antoine: null },
  // Refrigerants (R-number keys; R290/R600a/R744 are refrigerant aliases of propane/isobutane/CO2)
  r22:               { mw: 86.468, tc: 369.30, pc: 4.990e6, omega: 0.221, cpIg: 51.0,  tb: 232.40, hvapTb: 233, liquidCp: 1.20, antoine: null },
  r290:              { mw: 44.097, tc: 369.83, pc: 4.248e6, omega: 0.152, cpIg: 73.6,  tb: 231.02, hvapTb: 425, liquidCp: 2.50, antoine: null },
  r600a:             { mw: 58.120, tc: 407.80, pc: 3.640e6, omega: 0.176, cpIg: 97.0,  tb: 261.40, hvapTb: 366, liquidCp: 2.38, antoine: null },
  r744:              { mw: 44.010, tc: 304.13, pc: 7.377e6, omega: 0.224, cpIg: 37.1,  tb: 194.70, hvapTb: 574, liquidCp: 2.10, antoine: null },
  r152a:             { mw: 66.051, tc: 386.40, pc: 4.517e6, omega: 0.275, cpIg: 67.0,  tb: 249.10, hvapTb: 325, liquidCp: 1.53, antoine: null },
  r23:               { mw: 70.014, tc: 299.30, pc: 4.832e6, omega: 0.263, cpIg: 49.0,  tb: 191.10, hvapTb: 220, liquidCp: 1.30, antoine: null },
  r116:              { mw: 138.012, tc: 293.00, pc: 3.050e6, omega: 0.286, cpIg: 105.0, tb: 194.90, hvapTb: 105, liquidCp: 1.05, antoine: null },
  r245fa:            { mw: 134.05, tc: 427.00, pc: 3.650e6, omega: 0.375, cpIg: 125.0, tb: 288.30, hvapTb: 196, liquidCp: 1.30, antoine: null },
  r236fa:            { mw: 152.04, tc: 398.10, pc: 3.200e6, omega: 0.380, cpIg: 130.0, tb: 272.70, hvapTb: 140, liquidCp: 1.20, antoine: null },
  r218:              { mw: 188.02, tc: 345.00, pc: 2.680e6, omega: 0.330, cpIg: 160.0, tb: 236.30, hvapTb: 104, liquidCp: 1.05, antoine: null },
  // Chlorinated solvents
  carbon_tetrachloride: { mw: 153.82, tc: 556.40, pc: 4.560e6, omega: 0.247, cpIg: 83.0, tb: 349.80, hvapTb: 194, liquidCp: 0.87, antoine: null },
  chlorobenzene:     { mw: 112.56, tc: 632.40, pc: 4.520e6, omega: 0.249, cpIg: 103.0, tb: 404.90, hvapTb: 325, liquidCp: 1.30, antoine: null },
  '1_2_dichloroethane': { mw: 98.96, tc: 561.00, pc: 5.320e6, omega: 0.280, cpIg: 79.0, tb: 356.60, hvapTb: 320, liquidCp: 1.30, antoine: null },
  '1_1_1_trichloroethane': { mw: 133.40, tc: 545.00, pc: 4.300e6, omega: 0.240, cpIg: 90.0, tb: 347.20, hvapTb: 248, liquidCp: 1.05, antoine: null },
  trichloroethylene: { mw: 131.39, tc: 571.00, pc: 5.020e6, omega: 0.257, cpIg: 80.0,  tb: 360.30, hvapTb: 240, liquidCp: 0.95, antoine: null },
  tetrachloroethylene: { mw: 165.83, tc: 620.00, pc: 4.530e6, omega: 0.243, cpIg: 97.0, tb: 394.40, hvapTb: 210, liquidCp: 0.90, antoine: null },
};

const BUILTIN_COMPONENTS = new Set(Object.keys(COMPONENTS));
const MAX_CUSTOM_COMPONENTS = 200;

function isSafeComponentKey(name) {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    name !== '__proto__' &&
    name !== 'constructor' &&
    name !== 'prototype'
  );
}

/**
 * Register a custom or pseudo-component in the thermodynamic database.
 * @param {string} name
 * @param {Object} props - { mw, tc, pc, tb, omega, cpIg?, liquidCp?, hvapTb?, antoine? }
 * @param {Object} [options={}] - { overwrite?: boolean }
 * @returns {Object} stored component record
 */
function registerComponent(name, props, options = {}) {
  if (!isSafeComponentKey(name)) {
    throw new TypeError('Component name must be a non-empty valid string');
  }
  const key = name.trim();
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new TypeError(`Invalid component name "${key}"`);
  }
  if (!props || typeof props !== 'object') {
    throw new TypeError('Component properties must be an object');
  }

  const mw = props.mw;
  const tc = props.tc;
  const pc = props.pc;
  const tb = props.tb;
  const omega = props.omega;

  if (!Number.isFinite(mw) || mw <= 0) throw new RangeError(`Invalid mw for "${key}": ${mw}`);
  if (!Number.isFinite(tc) || tc <= 0) throw new RangeError(`Invalid tc for "${key}": ${tc}`);
  if (!Number.isFinite(pc) || pc <= 0) throw new RangeError(`Invalid pc for "${key}": ${pc}`);
  if (!Number.isFinite(tb) || tb <= 0) throw new RangeError(`Invalid tb for "${key}": ${tb}`);
  if (!Number.isFinite(omega)) throw new RangeError(`Invalid omega for "${key}": ${omega}`);

  const isBuiltin = BUILTIN_COMPONENTS.has(key);
  const exists = Object.prototype.hasOwnProperty.call(COMPONENTS, key);

  if (isBuiltin && options.overwrite !== true) {
    throw new Error(`Cannot overwrite built-in component "${key}" unless options.overwrite === true`);
  }
  if (!isBuiltin && exists && options.overwrite === false) {
    throw new Error(`Component "${key}" is already registered and options.overwrite === false`);
  }
  if (!exists) {
    const customCount = Object.keys(COMPONENTS).length - BUILTIN_COMPONENTS.size;
    if (customCount >= MAX_CUSTOM_COMPONENTS) {
      throw new RangeError(`Custom component cap (${MAX_CUSTOM_COMPONENTS}) exceeded`);
    }
  }

  const cpIg = Number.isFinite(props.cpIg) && props.cpIg > 0
    ? props.cpIg
    : Number(Math.max(25, 1.8 * mw).toFixed(2));
  const liquidCp = Number.isFinite(props.liquidCp) && props.liquidCp > 0
    ? props.liquidCp
    : 2.1;
  const hvapTb = Number.isFinite(props.hvapTb) && props.hvapTb > 0
    ? props.hvapTb
    : Number(Math.max(50, (88 * tb) / mw).toFixed(2));
  const antoine = Array.isArray(props.antoine) &&
    props.antoine.length === 3 &&
    props.antoine.every((v) => Number.isFinite(v))
    ? [...props.antoine]
    : null;

  const record = { mw, tc, pc, omega, cpIg, tb, hvapTb, liquidCp, antoine };
  COMPONENTS[key] = record;
  return record;
}

/**
 * Register petroleum assay pseudo-components (output of generatePseudoComponents or array of cuts).
 * Converts antoineApprox { A, B, C } (bar, K) to ChemFlow antoine [A_mmHg, B, C_degC] (mmHg, degC).
 * @param {Object|Array} assayOrCuts
 * @param {Object} [options={}] - { prefix?: string, overwrite?: boolean }
 * @returns {string[]} registered component names
 */
function registerPseudoComponents(assayOrCuts, options = {}) {
  const cuts = Array.isArray(assayOrCuts) ? assayOrCuts : assayOrCuts?.pseudoComponents;
  if (!Array.isArray(cuts)) {
    throw new TypeError('registerPseudoComponents expects an assay result or pseudoComponents array');
  }
  if (cuts.length < 1 || cuts.length > 50) {
    throw new RangeError(`Pseudo-component cut count must be in [1, 50] (got ${cuts.length})`);
  }

  const prefix = typeof options.prefix === 'string' ? options.prefix : '';
  const overwrite = options.overwrite ?? true;
  const registered = [];

  for (const pc of cuts) {
    if (!pc || typeof pc !== 'object') {
      throw new TypeError('Each pseudo-component cut must be an object');
    }
    const name = `${prefix}${pc.name || ''}`;
    const mw = pc.mw;
    const tc = pc.tc ?? pc.Tc_K;
    const propPc = pc.pc ?? pc.Pc_Pa;
    const tb = pc.tb ?? pc.Tb_K;
    const omega = pc.omega;

    let antoine = null;
    if (
      pc.antoineApprox &&
      Number.isFinite(pc.antoineApprox.A) &&
      Number.isFinite(pc.antoineApprox.B) &&
      Number.isFinite(pc.antoineApprox.C)
    ) {
      antoine = [
        pc.antoineApprox.A + Math.log10(750.061683),
        pc.antoineApprox.B,
        pc.antoineApprox.C + 273.15,
      ];
    } else if (Array.isArray(pc.antoine)) {
      antoine = pc.antoine;
    }

    registerComponent(
      name,
      {
        mw,
        tc,
        pc: propPc,
        tb,
        omega,
        cpIg: pc.cpIg,
        liquidCp: pc.liquidCp,
        hvapTb: pc.hvapTb,
        antoine,
      },
      { overwrite }
    );
    registered.push(name.trim());
  }

  return registered;
}

// Shomate ideal-gas Cp ranges: Cp = A + B t + C t^2 + D t^3 + E / t^2 [J/mol/K], t = T/1000
const SHOMATE = {
  nitrogen: [
    { tmin: 100, tmax: 500,  c: [28.98641, 1.853978, -9.647459, 16.63537, 0.000117] },
    { tmin: 500, tmax: 2000, c: [19.50583, 19.88705, -8.598535, 1.369784, 0.527601] },
  ],
  oxygen: [
    { tmin: 100, tmax: 700,  c: [31.32234, -20.23531, 57.86644, -36.50624, -0.007374] },
    { tmin: 700, tmax: 2000, c: [30.03235, 8.772972, -3.988133, 0.788313, -0.741599] },
  ],
  hydrogen: [
    { tmin: 298, tmax: 1000, c: [33.066178, -11.363417, 11.432816, -2.772874, -0.158558] },
    { tmin: 1000, tmax: 2500, c: [18.563083, 12.257357, -2.859786, 0.268238, 1.977990] },
  ],
  carbon_dioxide: [
    { tmin: 298, tmax: 1200, c: [24.99735, 55.18696, -33.69137, 7.948387, -0.136638] },
  ],
  water: [
    { tmin: 298, tmax: 1700, c: [30.09200, 6.832514, 6.793435, -2.534480, 0.082139] },
  ],
  methane: [
    { tmin: 298, tmax: 1300, c: [-0.703029, 108.4773, -42.52157, 5.862788, 0.678565] },
  ],
  carbon_monoxide: [
    { tmin: 298, tmax: 1300, c: [25.56759, 6.096130, 4.054656, -2.671301, 0.131021] },
  ],
  ethane: [
    { tmin: 298, tmax: 1200, c: [4.291424, 125.5420, -74.68855, 17.30219, 0.577572] },
  ],
  ethylene: [
    { tmin: 298, tmax: 1200, c: [-6.38788, 184.4019, -112.9718, 28.49593, 0.315540] },
  ],
  ammonia: [
    { tmin: 298, tmax: 1400, c: [19.99563, 49.77119, -15.37599, 1.921168, 0.189174] },
  ],
};

// ------------------------------------------------------------
// Lookup / normalization helpers
// ------------------------------------------------------------

/**
 * List all available component names (sorted).
 * @returns {string[]}
 */
function listComponents() {
  return Object.keys(COMPONENTS).sort();
}

/**
 * Fetch component property data, throwing if unknown.
 * @param {string} component
 * @returns {Object} component property record
 */
function componentData(component) {
  const d = COMPONENTS[component];
  if (!d) {
    throw new Error(
      `Unknown component "${component}". Available: ${Object.keys(COMPONENTS).join(', ')}`
    );
  }
  return d;
}

/**
 * Normalize a composition object to mole fractions summing to 1.
 * Accepts {component: amount} where amounts are relative moles or fractions.
 * @param {Object} composition
 * @returns {Object} normalized composition
 */
function normalizeComposition(composition) {
  if (!composition || typeof composition !== 'object') {
    throw new Error('composition must be an object of {component: amount}');
  }
  const out = {};
  let sum = 0;
  for (const [name, x] of Object.entries(composition)) {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) {
      throw new Error(`invalid amount for "${name}": ${x}`);
    }
    out[name] = x;
    sum += x;
  }
  if (sum <= 0) throw new Error('composition sum must be > 0');
  for (const name of Object.keys(out)) out[name] /= sum;
  return out;
}

// Ideal gas molar heat capacity [J/mol/K]
function gasCpJ(component, T = 300) {
  const data = componentData(component);
  const ranges = SHOMATE[component];
  if (ranges) {
    const t = T / 1000;
    for (const r of ranges) {
      if (T >= r.tmin && T <= r.tmax) {
        const c = r.c;
        return c[0] + c[1] * t + c[2] * t * t + c[3] * t * t * t + c[4] / (t * t);
      }
    }
    // Clamp to nearest range end
    const r = T < ranges[0].tmin ? ranges[0] : ranges[ranges.length - 1];
    const tc = Math.min(Math.max(T, r.tmin), r.tmax) / 1000;
    const c = r.c;
    return c[0] + c[1] * tc + c[2] * tc * tc + c[3] * tc * tc * tc + c[4] / (tc * tc);
  }
  return data.cpIg;
}

// Mass heat capacity of a pure component [kJ/(kg K)]
// phase: 'gas' | 'liquid' (default: liquid when T < normal boiling point else gas)
function componentCpKjPerKg(component, T = 300, phase = null) {
  const data = componentData(component);
  const ph = phase || (T < data.tb ? 'liquid' : 'gas');
  if (ph === 'gas') return gasCpJ(component, T) / data.mw; // J/mol/K -> kJ/kg/K
  if (data.liquidCp) return data.liquidCp;
  return data.cpIg / data.mw; // kJ/kg/K fallback
}

// Mixture mass heat capacity [kJ/(kg K)]
function mixtureCpKjPerKgK(composition, T = 300, phase = null) {
  const comp = normalizeComposition(composition);
  let mass = 0, heatCap = 0;
  for (const [name, x] of Object.entries(comp)) {
    const mw = componentData(name).mw;
    const m = x * mw;
    mass += m;
    heatCap += m * componentCpKjPerKg(name, T, phase);
  }
  return mass > 0 ? heatCap / mass : 2.0;
}

// Mixture molar mass [kg/kmol]
function mixtureMw(composition) {
  const comp = normalizeComposition(composition);
  let mw = 0;
  for (const [name, x] of Object.entries(comp)) mw += x * componentData(name).mw;
  return mw;
}

function leeKeslerPsatRatio(Tr, omega) {
  const tr6 = Tr ** 6;
  const f0 = 5.92714 - 6.09648 / Tr - 1.28862 * Math.log(Tr) + 0.169347 * tr6;
  const f1 = 15.2518 - 15.6875 / Tr - 13.4721 * Math.log(Tr) + 0.43577 * tr6;
  return Math.exp(f0 + omega * f1);
}

// Saturation pressure [Pa] (Antoine if available, else Lee-Kesler generalized)
function psatPa(component, T) {
  const data = componentData(component);
  if (T <= 0) return 0;
  if (T >= data.tc) return data.pc;
  if (data.antoine) {
    const [A, B, C] = data.antoine;
    const denom = (T - 273.15) + C;
    if (denom > 1) {
      const Pa = (10 ** (A - B / denom)) * 133.322;
      if (Pa > 0 && Pa < data.pc * 5) return Math.min(Pa, data.pc);
    }
  }
  return data.pc * leeKeslerPsatRatio(T / data.tc, data.omega);
}

// Extended psat with cryogenic support
function psatPaCryogenic(component, T) {
  if (T >= 100) return psatPa(component, T);
  const data = componentData(component);
  if (!data.tc || !data.pc || T <= 0) return 0;
  const Tr = T / data.tc;
  const ratio = leeKeslerPsatRatio(Tr, data.omega);
  return data.pc * (Tr < 0.3 ? ratio * Math.exp(-2.0 / Tr) : ratio);
}

// Latent heat of vaporization [kJ/kg] via Watson correlation
function latentHeatKjPerKg(component, T) {
  const data = componentData(component);
  if (T >= data.tc) return 0;
  const Tr = T / data.tc;
  const Trb = data.tb / data.tc;
  if (Trb >= 1) return 0;
  const ratio = (1 - Tr) / (1 - Trb);
  return data.hvapTb * Math.pow(Math.max(ratio, 0), 0.38);
}

// Solve cubic z^3 + a z^2 + b z + c = 0, returns real roots
function solveCubic(a, b, c) {
  const p = b - (a * a) / 3;
  const q = (2 * a * a * a) / 27 - (a * b) / 3 + c;
  const D = (q * q) / 4 + (p * p * p) / 27;
  const roots = [];
  if (D > 1e-14) {
    const sq = Math.sqrt(D);
    const u = Math.cbrt(-q / 2 + sq);
    const v = Math.cbrt(-q / 2 - sq);
    roots.push(u + v - a / 3);
  } else if (D < -1e-14) {
    const r = 2 * Math.sqrt(-p / 3);
    let arg = (3 * q) / (2 * p) * Math.sqrt(-3 / p);
    arg = Math.max(-1, Math.min(1, arg));
    const phi = Math.acos(arg);
    for (let k = 0; k < 3; k++) roots.push(r * Math.cos((phi + 2 * Math.PI * k) / 3) - a / 3);
  } else {
    const u = Math.cbrt(-q / 2);
    roots.push(2 * u - a / 3, -u - a / 3);
  }
  return roots.sort((x, y) => x - y);
}

// ============================================================
// Cubic-EOS binary interaction parameter resolution
// ============================================================

/**
 * Resolve k_ij values for a cubic EOS mixture.
 *
 * Resolution order for a pair (a, b):
 *   1. Explicit options.kij / k_ij / binaryInteractionParameters override
 *      (object keyed by 'a|b', nested { a: { b: v } }, or array of
 *      { i, j, kij } / [i, j, kij, ...]).
 *   2. Built-in BINARY_KIJ databank (symmetric, alias-aware) unless
 *      options.useDatabankKij === false.
 *   3. Optional acentric-factor heuristic when options.useHeuristicKij === true.
 *   4. Otherwise 0 (classical van der Waals one-fluid mixing).
 */
function resolveCubicKij(components, T, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const custom = new Map();
  const raw = opts.kij ?? opts.k_ij ?? opts.binaryInteractionParameters;
  const put = (aRaw, bRaw, val) => {
    const a = normalizeKijName(aRaw);
    const b = normalizeKijName(bRaw);
    const n = typeof val === 'number' ? val : Number(val);
    if (!a || !b || a === b || !Number.isFinite(n)) return;
    custom.set(kijPairKey(a, b), n);
  };
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (Array.isArray(row) && row.length >= 3) put(row[0], row[1], row[2]);
      else if (row && typeof row === 'object') {
        put(row.i ?? row.component1 ?? row.a ?? row[0], row.j ?? row.component2 ?? row.b ?? row[1], row.kij ?? row.value ?? row.k);
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [key, val] of Object.entries(raw)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        for (const [k2, v2] of Object.entries(val)) put(key, k2, v2);
      } else if (Array.isArray(val) && val.length >= 2) {
        put(key, val[0], val[1]);
      } else {
        const parts = key.split(/[|,/]/);
        if (parts.length === 2) put(parts[0], parts[1], val);
      }
    }
  }
  const useDb = opts.useDatabankKij !== false;
  const useHeuristic = opts.useHeuristicKij === true;
  const get = (a, b) => {
    if (a === b) return 0;
    const key = kijPairKey(a, b);
    if (custom.has(key)) return custom.get(key);
    if (useDb) {
      const tab = getBinaryInteractionParameter(a, b);
      if (tab !== null) return tab;
    }
    if (useHeuristic) return binaryInteractionParameter(a, b, T);
    return 0;
  };
  return { get, custom };
}

// ============================================================
// Peng-Robinson EOS
// ============================================================
class PengRobinsonEOS {
  constructor(composition, T, P, options = {}) {
    this.composition = normalizeComposition(composition);
    this.T = T; // K
    this.P = P; // Pa
    this.components = Object.keys(this.composition);
    this.mixingRule = 'vdW one-fluid with binary interaction parameters k_ij';

    this.ai = {};
    this.bi = {};
    for (const name of this.components) {
      const d = componentData(name);
      const kappa = 0.37464 + 1.54226 * d.omega - 0.26992 * d.omega * d.omega;
      const alpha = Math.pow(1 + kappa * (1 - Math.sqrt(T / d.tc)), 2);
      this.ai[name] = 0.45724 * R_GAS * R_GAS * d.tc * d.tc / d.pc * alpha;
      this.bi[name] = 0.07780 * R_GAS * d.tc / d.pc;
    }

    const kijRes = resolveCubicKij(this.components, T, options);
    this.kij = {};
    this.aij = {};
    for (const i of this.components) {
      this.kij[i] = {};
      this.aij[i] = {};
      for (const j of this.components) {
        const k = kijRes.get(i, j);
        this.kij[i][j] = k;
        this.aij[i][j] = Math.sqrt(this.ai[i] * this.ai[j]) * (1 - k);
      }
    }

    let aMix = 0, bMix = 0;
    for (const i of this.components) {
      const xi = this.composition[i];
      bMix += xi * this.bi[i];
      for (const j of this.components) {
        const xj = this.composition[j];
        aMix += xi * xj * this.aij[i][j];
      }
    }
    this.a = aMix;
    this.b = bMix;
    this.A = (this.a * P) / (R_GAS * R_GAS * T * T);
    this.B = (this.b * P) / (R_GAS * T);

    // Z^3 - (1-B) Z^2 + (A - 3B^2 - 2B) Z - (AB - B^2 - B^3) = 0
    const c2 = -(1 - this.B);
    const c1 = this.A - 3 * this.B * this.B - 2 * this.B;
    const c0 = -(this.A * this.B - this.B * this.B - this.B * this.B * this.B);
    const raw = solveCubic(c2, c1, c0).filter((z) => z > this.B && Number.isFinite(z));
    this.roots = raw.length ? raw : [Math.max(this.B + 1e-6, 1 - this.B)];
    this.Zv = Math.max(...this.roots);
    this.Zl = Math.min(...this.roots);
  }

  Z(phase = 'vapor') {
    return phase === 'liquid' ? this.Zl : this.Zv;
  }

  // Fugacity coefficients phi_i at given Z (vapor by default), with k_ij mixing
  fugacityCoefficients(Z = this.Zv) {
    const out = {};
    const A = this.A, B = this.B;
    const sqrt2 = Math.SQRT2;
    const logTerm = Math.log((Z + (1 + sqrt2) * B) / (Z + (1 - sqrt2) * B));
    for (const i of this.components) {
      let sumAj = 0;
      for (const j of this.components) {
        sumAj += this.composition[j] * this.aij[i][j];
      }
      const biOverB = this.bi[i] / this.b;
      const aTerm = sumAj / this.a;
      const lnPhi = biOverB * (Z - 1) - Math.log(Z - B) -
        (A / (2 * sqrt2 * B)) * (2 * aTerm - biOverB) * logTerm;
      out[i] = Math.exp(lnPhi);
    }
    return out;
  }
}

// Soave-RK EOS (classical SRK fugacity expression with k_ij mixing)
class SoaveRK_EOS {
  constructor(composition, T, P, options = {}) {
    this.composition = normalizeComposition(composition);
    this.T = T; // K
    this.P = P; // Pa
    this.components = Object.keys(this.composition);
    this.mixingRule = 'vdW one-fluid with binary interaction parameters k_ij';

    this.ai = {};
    this.bi = {};
    for (const name of this.components) {
      const d = componentData(name);
      const kappa = 0.480 + 1.574 * d.omega - 0.176 * d.omega * d.omega;
      const alpha = Math.pow(1 + kappa * (1 - Math.sqrt(T / d.tc)), 2);
      this.ai[name] = 0.42748 * R_GAS * R_GAS * d.tc * d.tc / d.pc * alpha;
      this.bi[name] = 0.08664 * R_GAS * d.tc / d.pc;
    }

    const kijRes = resolveCubicKij(this.components, T, options);
    this.kij = {};
    this.aij = {};
    for (const i of this.components) {
      this.kij[i] = {};
      this.aij[i] = {};
      for (const j of this.components) {
        const k = kijRes.get(i, j);
        this.kij[i][j] = k;
        this.aij[i][j] = Math.sqrt(this.ai[i] * this.ai[j]) * (1 - k);
      }
    }

    let aMix = 0, bMix = 0;
    for (const i of this.components) {
      const xi = this.composition[i];
      bMix += xi * this.bi[i];
      for (const j of this.components) {
        const xj = this.composition[j];
        aMix += xi * xj * this.aij[i][j];
      }
    }
    this.a = aMix;
    this.b = bMix;
    this.A = (this.a * P) / (R_GAS * R_GAS * T * T);
    this.B = (this.b * P) / (R_GAS * T);

    // Z^3 - Z^2 + (A - B - B^2) Z - A*B = 0
    const c2 = -1;
    const c1 = this.A - this.B - this.B * this.B;
    const c0 = -this.A * this.B;
    const raw = solveCubic(c2, c1, c0).filter((z) => z > 0 && Number.isFinite(z));
    this.roots = raw.length ? raw : [1];
    this.Zv = Math.max(...this.roots);
    this.Zl = Math.min(...this.roots);
  }

  Z(phase = 'vapor') {
    return phase === 'liquid' ? this.Zl : this.Zv;
  }

  // SRK fugacity coefficients: ln(phi_i) uses ln(1 + B/Z) and (A/B), not PR constants
  fugacityCoefficients(Z = this.Zv) {
    const out = {};
    const A = this.A, B = this.B;
    const logTerm = Math.log(1 + B / Z);
    for (const i of this.components) {
      let sumAj = 0;
      for (const j of this.components) {
        sumAj += this.composition[j] * this.aij[i][j];
      }
      const biOverB = this.bi[i] / this.b;
      const aTerm = sumAj / this.a;
      const lnPhi = biOverB * (Z - 1) - Math.log(Z - B) -
        (A / B) * (2 * aTerm - biOverB) * logTerm;
      out[i] = Math.exp(lnPhi);
    }
    return out;
  }
}

/**
 * NRTL-RK EOS (NRTL combined with Peng-Robinson)
 * Combines NRTL activity coefficients with Peng-Robinson EOS for fugacity calculations
 */
class NRTL_RK_EOS {
  constructor(composition, T, P) {
    this.composition = normalizeComposition(composition);
    this.T = T; // K
    this.P = P; // Pa
    this.components = Object.keys(this.composition);

    // NRTL binary interaction parameters (τ_ij, α_ij)
    // Simplified: α_ij = 0.2 (typical value), τ_ij from acentric factors
    this.tau = {};
    this.alpha = {};

    for (const name of this.components) {
      this.tau[name] = {};
      this.alpha[name] = {};
      for (const other of this.components) {
        if (name === other) {
          this.tau[name][other] = 0;
          this.alpha[name][other] = 0.2;
        } else {
          const ci = componentData(name);
          const cj = componentData(other);
          // τ_ij = A + B·ω + C·ω² (simplified)
          this.tau[name][other] = 0.2 + 0.1 * (ci.omega - cj.omega);
          this.alpha[name][other] = 0.2;
        }
      }
    }

    // Peng-Robinson EOS parameters
    this.ai = {};
    this.bi = {};
    for (const name of this.components) {
      const d = componentData(name);
      const kappa = 0.37464 + 1.54226 * d.omega - 0.26992 * d.omega * d.omega;
      const alpha_pure = Math.pow(1 + kappa * (1 - Math.sqrt(T / d.tc)), 2);
      this.ai[name] = 0.45724 * 8.314462618 * 8.314462618 * d.tc * d.tc / d.pc * alpha_pure;
      this.bi[name] = 0.07780 * 8.314462618 * d.tc / d.pc;
    }

    // Mixing rules
    let aMix = 0, bMix = 0;
    for (const i of this.components) {
      const xi = this.composition[i];
      bMix += xi * this.bi[i];
      for (const j of this.components) {
        const xj = this.composition[j];
        aMix += xi * xj * Math.sqrt(this.ai[i] * this.ai[j]);
        // NTLF correction term
        const Gij = Math.exp(-this.tau[i][j] * 8.314462618 / T);
        const Gji = Math.exp(-this.tau[j][i] * 8.314462618 / T);
        const thetaJ = this.bi[j] / bMix;
        const thetaI = this.bi[i] / bMix;
        aMix += xi * xj * Math.sqrt(this.ai[i] * this.ai[j]) * (this.alpha[i][j] * Gij * xj * thetaJ / (xj * Gij + xi * (1 - this.alpha[i][j] * Gji)));
      }
    }
    this.a = aMix;
    this.b = bMix;
    this.A = (this.a * P) / (8.314462618 * 8.314462618 * T * T);
    this.B = (this.b * P) / (8.314462618 * T);

    // Solve cubic: Z^3 - (1-B)Z^2 + (A-3B^2-2B)Z - (AB-B^2-B^3) = 0
    const c2 = -(1 - this.B);
    const c1 = this.A - 3 * this.B * this.B - 2 * this.B;
    const c0 = -(this.A * this.B - this.B * this.B - this.B * this.B * this.B);
    const raw = solveCubic(c2, c1, c0).filter((z) => z > this.B && Number.isFinite(z));
    this.roots = raw.length ? raw : [Math.max(this.B + 1e-6, 1 - this.B)];
    this.Zv = Math.max(...this.roots);
    this.Zl = Math.min(...this.roots);
  }

  Z(phase = 'vapor') {
    return phase === 'liquid' ? this.Zl : this.Zv;
  }

  fugacityCoefficients(Z = this.Zv) {
    const out = {};
    const A = this.A, B = this.B;
    const sqrt2 = Math.SQRT2;
    const logTerm = Math.log((Z + (1 + sqrt2) * B) / (Z + (1 - sqrt2) * B));

    // NRTL activity coefficients
    const Gamma = {};
    const G = {};
    const X = {};

    // Compute NRTL Gij and Gamma
    for (const i of this.components) {
      Gamma[i] = 1;
      G[i] = {};
      X[i] = this.composition[i];
      for (const j of this.components) {
        if (i === j) {
          G[i][j] = 1;
        } else {
          G[i][j] = Math.exp(-this.tau[i][j] * 8.314462618 / this.T);
        }
      }
    }

    // Compute Gamma_i for each component (NRTL residual ln-gamma)
    for (const i of this.components) {
      // term1 = sum_j x_j * tau_ji * G_ji / sum_k x_k G_ki
      const denomI = this.components.reduce((s, k) => s + X[k] * G[k][i], 0);
      let term1 = 0;
      for (const j of this.components) {
        term1 += X[j] * this.tau[j][i] * G[j][i] / (denomI || 1);
      }
      // term2 = sum_j [ x_j G_ij / sum_k x_k G_kj ] * [ tau_ij - sum_m x_m tau_mj G_mj / sum_k x_k G_kj ]
      let term2 = 0;
      for (const j of this.components) {
        const denomJ = this.components.reduce((s, k) => s + X[k] * G[k][j], 0) || 1;
        let numM = 0;
        for (const m of this.components) numM += X[m] * this.tau[m][j] * G[m][j];
        term2 += (X[j] * G[i][j] / denomJ) * (this.tau[i][j] - numM / denomJ);
      }
      Gamma[i] = Math.exp(term1 + term2);
    }

    for (const i of this.components) {
      const xi = this.composition[i];
      let sumAj = 0;
      for (const j of this.components) {
        sumAj += this.composition[j] * Math.sqrt(this.ai[i] * this.ai[j]);
      }
      const biOverB = this.bi[i] / this.b;
      const aTerm = sumAj / this.a;
      const lnPhi = biOverB * (Z - 1) - Math.log(Z - B) -
        (A / (2 * sqrt2 * B)) * (2 * aTerm - biOverB) * logTerm;
      out[i] = Math.exp(lnPhi) * Gamma[i];
    }
    return out;
  }
}

// Wilson activity model
function WilsonActivity(composition, T) {
  const comp = normalizeComposition(composition);
  const n = Object.keys(comp).length;
  const x = Object.values(comp);
  
  // Wilson parameters (binary interaction energies)
  const Lambda = {};
  
  // Initialize Lambda matrix
  for (let i = 0; i < n; i++) {
    Lambda[i] = {};
    for (let j = 0; j < n; j++) {
      if (i === j) {
        Lambda[i][j] = 1;
      } else {
        const ci = componentData(Object.keys(comp)[i]);
        const cj = componentData(Object.keys(comp)[j]);
        const delta = Math.abs(ci.omega - cj.omega) * 100;
        Lambda[i][j] = Math.exp(-delta / (0.008314 * T));
      }
    }
  }
  
  // Calculate activity coefficients
  const gamma = new Array(n);
  
  for (let i = 0; i < n; i++) {
    let g1 = 0, g2 = 0;
    for (let j = 0; j < n; j++) {
      g1 += x[j] * Lambda[j][i];
      g2 += x[j] / Lambda[i][j];
    }
    gamma[i] = (g1 / g2) * Math.exp(-Math.log(g1 / g2) * (1 - g1 / g2));
  }
  
  return gamma;
}

// UNIQUAC activity model (combinatorial + residual)
function UNIQUACActivity(composition, T) {
  const comp = normalizeComposition(composition);
  const n = Object.keys(comp).length;
  const x = Object.values(comp);
  
  // UNIQUAC parameters: r (volume) and q (surface area)
  const R = {};
  const Q = {};
  
  for (let i = 0; i < n; i++) {
    const ci = componentData(Object.keys(comp)[i]);
    R[i] = ci.mw / 18.015;
    Q[i] = ci.mw / 18.015;
  }
  
  // Combinatorial part
  const Phi = {};
  const Theta = {};
  
  let sumR = x.reduce((s, xi, i) => s + xi * R[i], 0);
  let sumQ = x.reduce((s, xi, i) => s + xi * Q[i], 0);
  
  for (let i = 0; i < n; i++) {
    Phi[i] = x[i] * R[i] / sumR;
    Theta[i] = x[i] * Q[i] / sumQ;
  }
  
  // Combinatorial activity coefficient
  const ln_gamma_comb = new Array(n);
  for (let i = 0; i < n; i++) {
    const ln_ri = Math.log(R[i] / sumR * x.reduce((s, xi, j) => s + xi * R[j] / sumR, 0));
    const ln_qit = Math.log(Theta[i] / x[i] / (x.reduce((s, xi, j) => s + xi * Q[j] / sumQ, 0)));
    ln_gamma_comb[i] = 1 - R[i] - Q[i] + Math.log(Phi[i] / x[i]) + 10 * Q[i] * (1 - Math.log(Theta[i] + 10 * x[i] / Phi[i]));
  }
  
  // Total activity coefficient (combinatorial only, residual simplified)
  return ln_gamma_comb.map(val => Math.exp(val));
}

// Rachford-Rice vapor fraction for a flash at T, P using K = psat/P (Raoult)
function rachfordRice(composition, T, P) {
  const comp = normalizeComposition(composition);
  const K = {};
  for (const name of Object.keys(comp)) K[name] = psatPa(name, T) / P;
  const names = Object.keys(comp);
  const g = (beta) => names.reduce((s, n) => s + comp[n] * (K[n] - 1) / (1 + beta * (K[n] - 1)), 0);
  const g0 = g(0), g1 = g(1);
  if (g0 <= 0) return { beta: 0, K, x: { ...comp }, y: { ...comp } };
  if (g1 >= 0) return { beta: 1, K, x: { ...comp }, y: { ...comp } };
  let lo = 0, hi = 1;
  for (let it = 0; it < 80; it++) {
    const mid = 0.5 * (lo + hi);
    if (g(mid) > 0) lo = mid; else hi = mid;
  }
  const beta = 0.5 * (lo + hi);
  const x = {}, y = {};
  for (const n of names) {
    x[n] = comp[n] / (1 + beta * (K[n] - 1));
    y[n] = K[n] * x[n];
  }
  return { beta, K, x, y };
}

// ============================================================
// Joule-Thomson coefficient and inversion curve
// ============================================================

/**
 * Joule-Thomson coefficient mu_JT = (1/Cp) * [T*(dV/dT)_P - V] [K/Pa]
 * Uses Peng-Robinson residual volume numerically; ideal-gas part is zero.
 * @param {string} component
 * @param {number} T - Temperature [K]
 * @param {number} P - Pressure [Pa]
 * @returns {number} mu_JT in K/Pa
 */
function jouleThomsonKPerPa(component, T, P) {
  const dT = Math.max(0.5, 1e-3 * T);
  const zHi = new PengRobinsonEOS({ [component]: 1 }, T + dT, P).Zv;
  const zLo = new PengRobinsonEOS({ [component]: 1 }, T - dT, P).Zv;
  const z   = new PengRobinsonEOS({ [component]: 1 }, T, P).Zv;
  const vHi = zHi * R_GAS * (T + dT) / P;
  const vLo = zLo * R_GAS * (T - dT) / P;
  const v   = z   * R_GAS * T / P;
  const dVdT = (vHi - vLo) / (2 * dT);
  // Residual Cp approximation: Cp_real ~ Cp_ig - R + small correction ignored
  const Cp = Math.max(gasCpJ(component, T) - R_GAS, 1.0);
  return (T * dVdT - v) / Cp;
}

/**
 * Inversion temperature: T where mu_JT = 0 at pressure P.
 * Scans from 1.01*Tb to 0.99*tc, then bisects on the sign change.
 * @param {string} component
 * @param {number} P - Pressure [Pa]
 * @returns {number|null} inversion temperature [K] or null if none found
 */
function inversionTemperatureK(component, P) {
  const data = componentData(component);
  const tStart = Math.max(1.01 * data.tb, 5);
  const tEnd = 0.99 * data.tc;
  if (tEnd <= tStart) return null;
  const N = 60;
  let prevT = tStart;
  let prevMu = jouleThomsonKPerPa(component, prevT, P);
  for (let i = 1; i <= N; i++) {
    const T = tStart + ((tEnd - tStart) * i) / N;
    const mu = jouleThomsonKPerPa(component, T, P);
    if (prevMu === 0) return prevT;
    if (prevMu * mu < 0) {
      // Bisect between prevT and T
      let lo = prevT, hi = T;
      for (let k = 0; k < 50; k++) {
        const mid = 0.5 * (lo + hi);
        const mMid = jouleThomsonKPerPa(component, mid, P);
        if (mMid === 0) return mid;
        if (mMid * prevMu < 0) hi = mid; else { lo = mid; prevMu = mMid; }
      }
      return 0.5 * (lo + hi);
    }
    prevT = T; prevMu = mu;
  }
  return null;
}

// ============================================================
// Binary interaction parameter (k_ij) table for PR / SRK EOS
// ============================================================

// Static table of literature-typical Peng-Robinson / Soave-RK binary interaction
// parameters k_ij for common process pairs. Values are engineering approximations
// compiled from standard open references (Knapp et al. 1982; Aspen/DWSIM databanks;
// published CH4/CO2/N2/H2S gas-processing k_ij tables) and are intended for
// screening / flowsheet simulation rather than custody-transfer or detailed design.
// Key format: 'canonical_a|canonical_b' with canonical names matching COMPONENTS.
// Lookup is symmetric and alias-aware (see getBinaryInteractionParameter).
const BINARY_KIJ = {
  // Natural gas / light hydrocarbon pairs
  'methane|ethane': 0.002,
  'methane|propane': 0.014,
  'methane|n_butane': 0.013,
  'methane|isobutane': 0.024,
  'methane|n_pentane': 0.017,
  'methane|n_hexane': 0.032,
  'methane|ethylene': 0.020,
  'methane|propylene': 0.030,
  'ethane|propane': 0.002,
  'ethane|n_butane': 0.009,
  'ethane|isobutane': 0.011,
  'ethane|n_pentane': 0.010,
  'ethane|ethylene': 0.010,
  'propane|n_butane': 0.003,
  'propane|isobutane': 0.005,
  'propane|n_pentane': 0.005,
  'n_butane|n_pentane': 0.003,
  'n_butane|n_hexane': 0.005,
  'n_pentane|n_hexane': 0.004,
  // Acid gas / nitrogen / hydrogen pairs
  'methane|carbon_dioxide': 0.0919,
  'methane|nitrogen': 0.0311,
  'methane|hydrogen_sulfide': 0.080,
  'methane|hydrogen': 0.020,
  'methane|ammonia': 0.110,
  'ethane|carbon_dioxide': 0.1322,
  'ethane|nitrogen': 0.0515,
  'ethane|hydrogen_sulfide': 0.076,
  'propane|carbon_dioxide': 0.1348,
  'propane|nitrogen': 0.085,
  'propane|hydrogen_sulfide': 0.088,
  'n_butane|carbon_dioxide': 0.133,
  'n_butane|nitrogen': 0.090,
  'n_butane|hydrogen_sulfide': 0.060,
  'carbon_dioxide|nitrogen': -0.017,
  'carbon_dioxide|hydrogen_sulfide': 0.097,
  'carbon_dioxide|water': 0.120,
  'carbon_dioxide|methanol': 0.030,
  'methane|water': 0.120,
  'nitrogen|hydrogen_sulfide': 0.160,
  'nitrogen|hydrogen': 0.010,
  'hydrogen_sulfide|water': 0.050,
  'hydrogen|carbon_dioxide': 0.010,
  'hydrogen|hydrogen_sulfide': 0.040,
  // Aromatics, water, alcohols and common solvents
  'benzene|toluene': 0.000,
  'benzene|ethylbenzene': 0.000,
  'benzene|n_hexane': 0.020,
  'benzene|cyclohexane': 0.010,
  'benzene|water': 0.450,
  'benzene|methanol': 0.150,
  'benzene|ethanol': 0.120,
  'toluene|water': 0.450,
  'toluene|methanol': 0.140,
  'toluene|ethanol': 0.110,
  'water|methanol': 0.060,
  'water|ethanol': 0.050,
  'water|ammonia': -0.050,
  'methanol|ethanol': 0.000,
  'ethanol|acetic_acid': 0.020,
  'acetone|chloroform': -0.040,
  'acetone|water': 0.100,
  'acetone|methanol': 0.020,
  'ethylene_glycol|water': 0.020,
  // Refrigerant / light-gas pairs
  'r134a|r32': 0.010,
  'r134a|r125': 0.000,
  'r32|r125': 0.000,
  'r22|r32': 0.008,
  'r134a|propane': 0.020,
  'r134a|n_butane': 0.020,
  'propane|isobutane': 0.000,
  'propane|n_butane': 0.003,
};

// Aliases accepted by the k_ij lookup (normalized lowercase, spaces/hyphens -> underscore)
const PR_SRK_KIJ = BINARY_KIJ;
const KIJ_ALIASES = {
  water: 'water', h2o: 'water', dihydrogen_monoxide: 'water',
  co2: 'carbon_dioxide', carbon_dioxide: 'carbon_dioxide', carbon_dioxide_icc: 'carbon_dioxide',
  n2: 'nitrogen', nitrogen: 'nitrogen',
  h2s: 'hydrogen_sulfide', hydrogen_sulfide: 'hydrogen_sulfide',
  h2: 'hydrogen', hydrogen: 'hydrogen',
  nh3: 'ammonia', ammonia: 'ammonia',
  ch4: 'methane', methane: 'methane', c1: 'methane',
  c2h6: 'ethane', ethane: 'ethane', c2: 'ethane',
  c3h8: 'propane', propane: 'propane', c3: 'propane',
  c2h4: 'ethylene', ethylene: 'ethylene', ethene: 'ethylene',
  c3h6: 'propylene', propylene: 'propylene', propene: 'propylene',
  n_butane: 'n_butane', butane: 'n_butane', nc4: 'n_butane', n_c4: 'n_butane', c4: 'n_butane', 'n-c4': 'n_butane',
  isobutane: 'isobutane', i_butane: 'isobutane', ic4: 'isobutane', 'i-c4': 'isobutane',
  n_pentane: 'n_pentane', pentane: 'n_pentane', nc5: 'n_pentane', n_c5: 'n_pentane', c5: 'n_pentane',
  n_hexane: 'n_hexane', hexane: 'n_hexane', nc6: 'n_hexane', n_c6: 'n_hexane', c6: 'n_hexane',
  methanol: 'methanol', meoh: 'methanol', ch3oh: 'methanol',
  ethanol: 'ethanol', etoh: 'ethanol', c2h5oh: 'ethanol',
  acetic_acid: 'acetic_acid', ethanoic_acid: 'acetic_acid',
  acetone: 'acetone', propanone: 'acetone',
  chloroform: 'chloroform', chcl3: 'chloroform',
  benzene: 'benzene', c6h6: 'benzene',
  toluene: 'toluene', c7h8: 'toluene',
  ethylbenzene: 'ethylbenzene',
  cyclohexane: 'cyclohexane',
  ethylene_glycol: 'ethylene_glycol', meg: 'ethylene_glycol',
  ammonia_water: 'ammonia',
};

function normalizeKijName(name) {
  const raw = String(name ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
  return KIJ_ALIASES[raw] || raw;
}

function kijPairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Precompute a symmetric lookup map including reversed keys.
const BINARY_KIJ_LOOKUP = new Map();
for (const [key, value] of Object.entries(BINARY_KIJ)) {
  const [a, b] = key.split('|').map(normalizeKijName);
  if (!a || !b || a === b) continue;
  BINARY_KIJ_LOOKUP.set(kijPairKey(a, b), value);
}

/**
 * Look up a literature-typical PR/SRK binary interaction parameter from the
 * static BINARY_KIJ table. Symmetric and alias-aware (h2o/water, co2/carbon_dioxide,
 * n2/nitrogen, h2s/hydrogen_sulfide, h2/hydrogen, ch4, c2h6, c3h8, ...).
 * @param {string} i
 * @param {string} j
 * @returns {number|null} k_ij or null if the pair is not tabulated
 */
function getBinaryInteractionParameter(i, j) {
  const a = normalizeKijName(i);
  const b = normalizeKijName(j);
  if (!a || !b) return null;
  if (a === b) return 0;
  const hit = BINARY_KIJ_LOOKUP.get(kijPairKey(a, b));
  return hit === undefined ? null : hit;
}

/**
 * List all tabulated binary interaction pairs (alias-free canonical order).
 * @returns {Array<{ i: string, j: string, kij: number, pair: string }>}
 */
function listBinaryInteractionParameters() {
  return Object.entries(BINARY_KIJ).map(([pair, kij]) => {
    const [i, j] = pair.split('|');
    return { i, j, kij, pair };
  });
}

// ============================================================
// Temperature-dependent binary interaction parameters
// ============================================================

/**
 * Binary interaction parameter k_ij.
 *
 * Resolution order:
 *  1. i === j -> 0.
 *  2. Static literature table BINARY_KIJ (alias-aware, symmetric) -> tabulated
 *     value, treated as temperature-independent engineering k_ij (the supplied T/n
 *     are accepted for API compatibility; tabulated pairs return the same k_ij).
 *  3. Fallback heuristic: k_ij(T) = k_ij_ref * (T_ref/T)^n, where
 *     k_ij_ref = 1 - sqrt(w_i*w_j) scaled (Pitzer-style) clipped to [-0.2, 0.5],
 *     T_ref = 298.15 K, n = 1 (default) for moderate polarity differences.
 * @param {string} i - component name
 * @param {string} j - component name
 * @param {number} T - Temperature [K]
 * @param {number} n - temperature exponent (default 1)
 * @returns {number} k_ij at temperature T
 */
function binaryInteractionParameter(i, j, T, n = 1) {
  if (i === j) return 0;
  const tabulated = getBinaryInteractionParameter(i, j);
  if (tabulated !== null) return tabulated;
  const a = normalizeKijName(i);
  const b = normalizeKijName(j);
  if (a === b) return 0;
  const di = componentData(i);
  const dj = componentData(j);
  // Pitzer-style reference value from acentric factors
  let kRef = 1 - Math.sqrt(Math.max(di.omega, -0.35) * Math.max(dj.omega, -0.35));
  // Scale down: most k_ij are 0.0-0.2
  kRef = (kRef - 0.6) * 0.5;
  kRef = Math.min(0.5, Math.max(-0.2, kRef));
  const Tref = 298.15;
  return kRef * Math.pow(Tref / Math.max(T, 1), n);
}

// ============================================================
// Multi-EOS selector
// ============================================================

/**
 * Select and initialize EOS model
 * @param {string} modelName - Model name: 'peng_robinson', 'soave_rk', 'nrtl_rk', 'wilson', 'uniquac'
 * @param {Object} composition - Component composition
 * @param {number} T - Temperature in K
 * @param {number} P - Pressure in Pa
 * @returns {Object} - EOS instance with Z and fugacityCoefficients methods
 */
const EOS_MODELS = {
  peng_robinson: (comp, T, P, options) => new PengRobinsonEOS(comp, T, P, options),
  soave_rk: (comp, T, P, options) => new SoaveRK_EOS(comp, T, P, options),
  nrtl_rk: (comp, T, P) => new NRTL_RK_EOS(comp, T, P),
  wilson: (comp, T) => WilsonActivity(comp, T),
  uniquac: (comp, T) => UNIQUACActivity(comp, T),
};

/**
 * Select and initialize an EOS/activity model.
 * @param {string} modelName - 'peng_robinson' | 'soave_rk' | 'nrtl_rk' | 'wilson' | 'uniquac'
 * @param {Object} composition
 * @param {number} T - K
 * @param {number} P - Pa
 * @param {Object} [options] - cubic EOS options ({ kij, useDatabankKij, useHeuristicKij })
 */
function selectEOS(modelName, composition, T, P, options = {}) {
  const factory = EOS_MODELS[modelName];
  if (!factory) throw new Error(`EOS model "${modelName}" not implemented`);
  return factory(composition, T, P, options);
}

// ============================================================
// Export all functions
// ============================================================

export {
  R_GAS,
  COMPONENTS,
  BUILTIN_COMPONENTS,
  listComponents,
  registerComponent,
  registerPseudoComponents,
  normalizeComposition,
  componentData,
  gasCpJ,
  componentCpKjPerKg,
  mixtureCpKjPerKgK,
  mixtureMw,
  psatPa,
  psatPaCryogenic,
  latentHeatKjPerKg,
  solveCubic,
  PengRobinsonEOS,
  SoaveRK_EOS,
  WilsonActivity,
  UNIQUACActivity,
  selectEOS,
  rachfordRice,
  NRTL_RK_EOS,
  jouleThomsonKPerPa,
  inversionTemperatureK,
  BINARY_KIJ,
  PR_SRK_KIJ,
  getBinaryInteractionParameter,
  listBinaryInteractionParameters,
  binaryInteractionParameter
};