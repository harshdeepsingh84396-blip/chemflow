import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LANG_FACTORS,
  langFactorBreakdown,
  estimateEquipmentList,
  operatingCost,
  projectProfitability,
  buildTCIReport,
} from '../src/economics/tci.mjs';
import { CEPCI_BASE } from '../src/plugins/economics/equipment_cost.mjs';
import routesDefault, { getRoutes, postRoutes } from '../src/plugins/server/routes_econ_tci.mjs';

const close = (a, b, rel = 0.01, abs = 0.02) => {
  assert.ok(Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b)), `expected ${a} ~= ${b}`);
};

test('LANG_FACTORS values and published fluid breakdown sums to 4.74', () => {
  assert.deepEqual(LANG_FACTORS, { solid: 3.10, solid_fluid: 3.63, fluid: 4.74 });
  const lb = langFactorBreakdown(100000, { langFactor: 4.74 });
  const fracSum = Object.values(lb.fractions).reduce((s, v) => s + v, 0);
  close(fracSum, 4.74, 0, 1e-9);
  assert.equal(lb.fractions.equipment, 1.0);
  assert.ok(Math.abs(lb.breakdown.piping - 86000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.instrumentation - 36000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.electrical - 21000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.civil - 36000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.engineering - 76000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.construction - 68000) < 0.01);
  assert.ok(Math.abs(lb.breakdown.contingency - 51000) < 0.01);
  assert.ok(Math.abs(lb.fixedCapitalInvestment_USD - 474000) < 0.01);
  assert.ok(Math.abs(lb.directCost_USD + lb.indirectCost_USD - lb.fixedCapitalInvestment_USD) < 0.01);
  // TCI = FCI + WC, WC = 15% of FCI.
  assert.ok(Math.abs(lb.workingCapital_USD - 0.15 * lb.fixedCapitalInvestment_USD) < 0.01);
  assert.ok(Math.abs(lb.totalCapitalInvestment_USD - (lb.fixedCapitalInvestment_USD + lb.workingCapital_USD)) < 0.01);
});

test('langFactorBreakdown scales arbitrary langFactor and sums exactly', () => {
  for (const lf of [1, 2.5, 3.1, 3.63, 5.5, 8]) {
    const lb = langFactorBreakdown(250000, { langFactor: lf, workingCapitalPct: 0.2 });
    const fracSum = Object.values(lb.fractions).reduce((s, v) => s + v, 0);
    assert.ok(Math.abs(fracSum - lf) < 1e-9, `fractions sum ${fracSum} != ${lf}`);
    assert.ok(Math.abs(lb.fixedCapitalInvestment_USD - 250000 * lf) < 0.02);
    assert.ok(Math.abs(lb.totalCapitalInvestment_USD - (lb.fixedCapitalInvestment_USD + lb.workingCapital_USD)) < 0.02);
    const compSum = Object.values(lb.breakdown).reduce((s, v) => s + v, 0);
    assert.ok(Math.abs(compSum - lb.fixedCapitalInvestment_USD) < 0.05);
  }
  const lb1 = langFactorBreakdown(1000, { langFactor: 1 });
  assert.equal(lb1.fractions.piping, 0);
  assert.equal(lb1.fixedCapitalInvestment_USD, 1000);
});

test('estimateEquipmentList uses correlations and escalates with CEPCI', () => {
  const items = [
    { name: 'V-1', type: 'vertical_vessel', capacity: 80 },
    { name: 'E-1', type: 'heat_exchanger_float_head', capacity: 250 },
  ];
  const base = estimateEquipmentList(items, { CEPCI_now: CEPCI_BASE });
  assert.equal(base.lineItems.length, 2);
  for (const li of base.lineItems) {
    assert.ok(li.Cp0_USD > 0);
    assert.ok(li.C_BM_USD > li.Cp0_USD);
    assert.ok(li.C_BM_now_USD > 0);
    assert.ok(li.size_unit);
    assert.ok(li.F_BM > 1);
  }
  assert.equal(base.purchasedEquipment_USD, base.lineItems.reduce((s, l) => s + l.Cp0_USD, 0));
  const doubled = estimateEquipmentList(items, { CEPCI_now: CEPCI_BASE * 2 });
  close(doubled.purchasedEquipment_USD, base.purchasedEquipment_USD * 2, 0.01);
  close(doubled.bareModuleUSD ?? doubled.bareModule_USD, base.bareModule_USD * 2, 0.01);
  close(doubled.lineItems[0].C_BM_now_USD, base.lineItems[0].C_BM_now_USD * 2, 0.01);

  // Material / pressure factors raise bare-module cost.
  const alloy = estimateEquipmentList([{ name: 'E-2', type: 'heat_exchanger_utube', capacity: 400, F_M: 2.5, F_P: 1.5 }]);
  assert.ok(alloy.lineItems[0].F_BM > 1.63 + 1.66);
});

test('invalid inputs throw clear errors', () => {
  assert.throws(() => estimateEquipmentList([]), /non-empty/);
  assert.throws(() => estimateEquipmentList(null), /non-empty/);
  assert.throws(() => estimateEquipmentList([{ name: 'X', type: 'flux_capacitor', capacity: 10 }]), /unknown equipment type/);
  assert.throws(() => estimateEquipmentList([{ name: 'X', type: 'vertical_vessel', capacity: 0 }]), /capacity/);
  assert.throws(() => estimateEquipmentList([{ type: 'vertical_vessel', capacity: 10 }], { CEPCI_now: -5 }), /CEPCI_now/);

  assert.throws(() => langFactorBreakdown(0), /purchasedEquipment_USD/);
  assert.throws(() => langFactorBreakdown(-100), /purchasedEquipment_USD/);
  assert.throws(() => langFactorBreakdown(1000, { langFactor: 0.5 }), /langFactor/);
  assert.throws(() => langFactorBreakdown(1000, { langFactor: 9 }), /langFactor/);
  assert.throws(() => langFactorBreakdown(NaN), /purchasedEquipment_USD/);

  assert.throws(() => projectProfitability({ totalCapitalInvestment_USD: 0, annualRevenue_USD: 1, annualOperatingCost_USD: 0 }), /totalCapitalInvestment_USD/);
  assert.throws(() => projectProfitability({ totalCapitalInvestment_USD: 1000, annualRevenue_USD: 100, annualOperatingCost_USD: 0, taxRate: 2 }), /taxRate/);
  assert.throws(() => projectProfitability({ totalCapitalInvestment_USD: 1000, annualRevenue_USD: 100, annualOperatingCost_USD: 0, projectLife_years: 0 }), /projectLife_years/);
  assert.throws(() => projectProfitability({ totalCapitalInvestment_USD: 1000, annualRevenue_USD: 100, annualOperatingCost_USD: 0, discountRate: -1 }), /discountRate/);
  assert.throws(() => buildTCIReport({ equipment: 'nope' }), /equipment/);
});

test('operatingCost breakdown is internally consistent and guards zero capital', () => {
  const oc = operatingCost({
    fixedCapitalInvestment_USD: 1000000,
    purchasedEquipment_USD: 200000,
    utilities_USD_yr: 100000,
    rawMaterials_USD_yr: 300000,
    operators: 4,
    wage_USD_yr: 60000,
  });
  assert.equal(oc.operatingLabor, 240000);
  assert.equal(oc.supervision, 60000);
  assert.equal(oc.maintenance, 30000);
  assert.ok(Math.abs(oc.operatingSupplies - 300) < 0.01);
  assert.equal(oc.laboratory, 36000);
  assert.equal(oc.insuranceAndTaxes, 15000);
  assert.ok(Math.abs(oc.plantOverhead - 0.6 * (240000 + 60000 + 30000)) < 0.01);
  const sum = oc.operatingLabor + oc.supervision + oc.maintenance + oc.operatingSupplies +
    oc.laboratory + oc.insuranceAndTaxes + oc.plantOverhead + 100000 + 300000;
  assert.ok(Math.abs(oc.totalOperatingCost_USD_yr - sum) < 0.05);
  assert.equal(oc.cashOperatingCost_USD_yr, oc.totalOperatingCost_USD_yr);
  assert.ok(Math.abs(oc.fixedCost_USD_yr + oc.variableCost_USD_yr - oc.totalOperatingCost_USD_yr) < 0.05);

  const zero = operatingCost({ fixedCapitalInvestment_USD: 0, purchasedEquipment_USD: 0, utilities_USD_yr: 0, rawMaterials_USD_yr: 0, operators: 0 });
  assert.equal(zero.maintenance, 0);
  assert.equal(zero.insuranceAndTaxes, 0);
  assert.equal(zero.totalOperatingCost_USD_yr, 0);
});

test('projectProfitability: year 0, NPV sign, IRR, payback, tax/salvage', () => {
  const p = projectProfitability({
    totalCapitalInvestment_USD: 1000000,
    annualRevenue_USD: 900000,
    annualOperatingCost_USD: 400000,
    projectLife_years: 10,
    discountRate: 0.10,
    taxRate: 0.21,
    depreciation_years: 5,
    salvage_USD: 100000,
  });
  assert.equal(p.cashFlows.length, 11);
  assert.equal(p.cashFlows[0].year, 0);
  assert.equal(p.cashFlows[0].netCashFlow, -1000000);
  assert.equal(p.cashFlows[0].cumulativeDiscounted, -1000000);
  // Depreciation = (1000000 - 100000) / 5 = 180000 for years 1..5, 0 afterwards.
  assert.equal(p.cashFlows[1].depreciation, 180000);
  assert.equal(p.cashFlows[5].depreciation, 180000);
  assert.equal(p.cashFlows[6].depreciation, 0);
  // Year 1 tax = 0.21 * (900000 - 400000 - 180000) = 67200.
  assert.equal(p.cashFlows[1].tax, 67200);
  assert.equal(p.cashFlows[1].netCashFlow, 900000 - 400000 - 67200);
  // Year 10 includes salvage.
  assert.equal(p.cashFlows[10].netCashFlow, 900000 - 400000 - 0.21 * 500000 + 100000);
  // NPV matches independent sum.
  let npv = -1000000;
  for (let y = 1; y <= 10; y++) npv += p.cashFlows[y].netCashFlow / Math.pow(1.1, y);
  close(p.NPV_USD, npv, 0, 0.02);
  // IRR solves NPV = 0.
  let irrNpv = -1000000;
  for (let y = 1; y <= 10; y++) irrNpv += p.cashFlows[y].netCashFlow / Math.pow(1 + p.irr, y);
  assert.ok(Math.abs(irrNpv) < 1e-3, `NPV at IRR should be ~0, got ${irrNpv}`);
  assert.ok(p.irr > 0 && p.irr < 1);
  assert.ok(p.payback_years > 0 && p.payback_years < 10);
  assert.ok(p.discountedPayback_years > p.payback_years);
  assert.ok(p.roi_pct > 0);
  // NPV positive <-> IRR > discount rate.
  assert.ok(p.NPV_USD > 0);
  // Loss-making project: negative NPV, IRR null or below discount rate.
  const bad = projectProfitability({
    totalCapitalInvestment_USD: 1000000,
    annualRevenue_USD: 200000,
    annualOperatingCost_USD: 400000,
    projectLife_years: 10,
    discountRate: 0.10,
    taxRate: 0.21,
    depreciation_years: 7,
  });
  assert.ok(bad.NPV_USD < 0);
  assert.equal(bad.payback_years, null);
  assert.equal(bad.discountedPayback_years, null);
  assert.equal(bad.irr, null);
});

test('default report is finite, profitable and consistent', () => {
  const r = buildTCIReport({});
  // Capital structure.
  assert.ok(r.equipment.lineItems.length === 4);
  assert.ok(r.summary.purchasedEquipment_USD > 0);
  assert.equal(r.summary.langFactor, 4.74);
  const fracSum = Object.values(r.capital.fractions).reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(fracSum - r.capital.langFactor) < 1e-9);
  assert.ok(Math.abs(r.capital.totalCapitalInvestment_USD - (r.capital.fixedCapitalInvestment_USD + r.capital.workingCapital_USD)) < 0.02);
  assert.ok(Math.abs(r.summary.fixedCapitalInvestment_USD - r.summary.purchasedEquipment_USD * 4.74) < 0.05);
  assert.ok(r.capital.totalCapitalInvestment_USD > r.capital.fixedCapitalInvestment_USD);

  // Summary mirrors sub-reports and every number is finite.
  assert.equal(r.summary.totalCapitalInvestment_USD, r.capital.totalCapitalInvestment_USD);
  assert.equal(r.summary.annualOperatingCost_USD_yr, r.operating.totalOperatingCost_USD_yr);
  assert.equal(r.summary.annualRevenue_USD, 1800000);
  assert.equal(r.summary.NPV_USD, r.profitability.NPV_USD);
  assert.equal(r.summary.irr, r.profitability.irr);
  assert.equal(r.summary.payback_years, r.profitability.payback_years);
  const stack = [r.summary, r.capital, r.operating];
  for (const obj of stack) {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'number') assert.ok(Number.isFinite(v), `${k} should be finite, got ${v}`);
    }
  }
  assert.ok(Number.isFinite(r.summary.roi_pct));

  // Default case is profitable: IRR in (0,1), NPV positive, discounted NPV > 0.
  assert.ok(r.summary.irr > 0 && r.summary.irr < 1, `default IRR ${r.summary.irr} not in (0,1)`);
  assert.ok(r.summary.NPV_USD > 0);
  assert.ok(r.summary.payback_years > 0 && r.summary.payback_years < 20);
  const last = r.profitability.cashFlows[r.profitability.cashFlows.length - 1];
  close(last.cumulativeDiscounted, r.summary.NPV_USD, 0, 0.05);
  assert.ok(r.profitability.cashFlows.length === 21);
  assert.ok(Array.isArray(r.notes) && r.notes.length >= 4);
  assert.ok(r.inputs && typeof r.inputs === 'object');
});

test('CEPCI escalation scales costs and worsens/improves NPV consistently', () => {
  const rBase = buildTCIReport({});
  const rHigh = buildTCIReport({ CEPCI_now: CEPCI_BASE * 2 });
  close(rHigh.summary.purchasedEquipment_USD, rBase.summary.purchasedEquipment_USD * 2, 0.01);
  close(rHigh.capital.fixedCapitalInvestment_USD, rBase.capital.fixedCapitalInvestment_USD * 2, 0.01);
  close(rHigh.capital.totalCapitalInvestment_USD, rBase.capital.totalCapitalInvestment_USD * 2, 0.01);
  assert.ok(rHigh.operating.totalOperatingCost_USD_yr > rBase.operating.totalOperatingCost_USD_yr);
  assert.ok(rHigh.summary.NPV_USD < rBase.summary.NPV_USD);
  // Revenue and raw-material/utility costs are unchanged.
  assert.equal(rHigh.summary.annualRevenue_USD, rBase.summary.annualRevenue_USD);
});

test('report respects overrides: langFactor, discountRate, taxRate, equipment, revenue', () => {
  const r = buildTCIReport({
    langFactor: LANG_FACTORS.solid,
    discountRate: 0.2,
    taxRate: 0.3,
    annualRevenue_USD: 900000,
    rawMaterials_USD_yr: 100000,
    utilities_USD_yr: 50000,
    operators: 2,
  });
  assert.equal(r.summary.langFactor, 3.1);
  assert.ok(Math.abs(r.summary.fixedCapitalInvestment_USD - r.summary.purchasedEquipment_USD * 3.1) < 0.05);
  assert.equal(r.operating.operatingLabor, 130000);
  assert.equal(r.inputs.discountRate, 0.2);
  assert.equal(r.inputs.taxRate, 0.3);
  assert.equal(r.profitability.cashFlows[1].tax > 0, true);
  // Higher discount rate gives lower NPV than a 10% rate for the same cash flows.
  const rLow = buildTCIReport({ ...r.inputs, discountRate: 0.10 });
  assert.ok(r.profitability.NPV_USD < rLow.profitability.NPV_USD);
});

test('routes expose GET/POST contract for /api/economics/tci', async () => {
  assert.equal(typeof getRoutes['/api/economics/tci'], 'function');
  assert.equal(typeof postRoutes['/api/economics/tci'], 'function');
  assert.equal(routesDefault.getRoutes, getRoutes);
  assert.equal(routesDefault.postRoutes, postRoutes);

  const url = new URL('http://localhost/api/economics/tci?CEPCI_now=600&langFactor=3.63&discountRate=0.15&taxRate=0.25');
  const rGet = getRoutes['/api/economics/tci'](url);
  assert.equal(rGet.inputs.CEPCI_now, 600);
  assert.equal(rGet.inputs.langFactor, 3.63);
  assert.equal(rGet.inputs.discountRate, 0.15);
  assert.equal(rGet.inputs.taxRate, 0.25);
  assert.ok(Number.isFinite(rGet.summary.NPV_USD));

  const rBare = getRoutes['/api/economics/tci'](new URL('http://localhost/api/economics/tci'));
  assert.equal(rBare.summary.langFactor, 4.74);

  const rPost = await postRoutes['/api/economics/tci']({ langFactor: 3.1, annualRevenue_USD: 2000000 });
  assert.equal(rPost.summary.langFactor, 3.1);
  assert.equal(rPost.summary.annualRevenue_USD, 2000000);
  const rPostEmpty = await postRoutes['/api/economics/tci'](undefined);
  assert.ok(Number.isFinite(rPostEmpty.summary.NPV_USD));

  assert.throws(() => getRoutes['/api/economics/tci'](new URL('http://localhost/api/economics/tci?langFactor=abc')), /langFactor/);
  assert.throws(() => getRoutes['/api/economics/tci'](new URL('http://localhost/api/economics/tci?langFactor=20')), /langFactor/);
  await assert.rejects(async () => postRoutes['/api/economics/tci']({ equipment: [] }), /non-empty/);
});
