// Gap-closure tests: component database scale expansion (45 new species).
// Verifies every added component is complete, physically plausible, and that
// vapor pressure at the normal boiling point is consistent with 1 atm.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPONENTS,
  BUILTIN_COMPONENTS,
  listComponents,
  componentData,
  psatPa,
  gasCpJ,
  componentCpKjPerKg,
  mixtureCpKjPerKgK,
  mixtureMw,
  latentHeatKjPerKg,
  PengRobinsonEOS,
  SoaveRK_EOS,
  normalizeComposition,
  binaryInteractionParameter,
  registerComponent,
} from '../src/thermo.mjs';

const NEW_COMPONENTS = [
  // Refrigerants
  'r134a', 'r32', 'r125', 'r143a', 'r1234yf', 'r1234ze',
  // Amines / solvents
  'monoethanolamine', 'diethanolamine', 'methyldiethanolamine', 'sulfolane',
  'propylene_carbonate', 'methyl_ethyl_ketone', 'mtbe',
  // Glycols / alcohols
  'diethylene_glycol', 'triethylene_glycol', 'propylene_glycol',
  'n_propanol', 'isobutanol', 'tert_butanol', 'sec_butanol',
  // Hydrocarbons
  'n_undecane', 'n_dodecane', 'n_tridecane', 'n_tetradecane', 'n_pentadecane', 'n_hexadecane',
  'cyclopentane', 'methylcyclohexane', 'cumene', 'biphenyl', 'acetylene',
  // Sulfur / other gases
  'carbonyl_sulfide', 'carbon_disulfide', 'dimethyl_sulfide', 'thiophene',
  'nitrous_oxide', 'nitric_oxide', 'hydrogen_cyanide', 'hydrogen_fluoride',
  'methylamine', 'ethylamine', 'ethylene_oxide', 'propylene_oxide',
  // Noble gases
  'krypton', 'xenon',
];

const NUMERIC_PROPS = ['mw', 'tc', 'pc', 'omega', 'cpIg', 'tb', 'hvapTb', 'liquidCp'];

test('component database has at least 101 components', () => {
  const all = listComponents();
  assert.ok(Array.isArray(all));
  assert.ok(all.length >= 101, `expected >= 101 components, got ${all.length}`);
  assert.equal(new Set(all).size, all.length, 'component names must be unique');
  // every builtin is registered and listable
  assert.equal(BUILTIN_COMPONENTS.size, Object.keys(COMPONENTS).length);
  for (const name of NEW_COMPONENTS) assert.ok(all.includes(name), `missing new component ${name}`);
});

test('all 45 new components resolve with finite, physically plausible properties', () => {
  assert.equal(NEW_COMPONENTS.length, 45);
  assert.equal(new Set(NEW_COMPONENTS).size, 45);
  for (const name of NEW_COMPONENTS) {
    const d = componentData(name);
    for (const p of NUMERIC_PROPS) {
      assert.equal(typeof d[p], 'number', `${name}.${p} must be a number`);
      assert.ok(Number.isFinite(d[p]), `${name}.${p} must be finite`);
    }
    assert.ok(d.mw > 0, `${name} mw must be > 0`);
    assert.ok(d.tc > d.tb, `${name} tc (${d.tc}) must exceed tb (${d.tb})`);
    assert.ok(d.tb > 0, `${name} tb must be > 0`);
    assert.ok(d.pc > 1e5 && d.pc < 3e7, `${name} pc out of plausible range: ${d.pc}`);
    assert.ok(d.cpIg > 10 && d.cpIg < 700, `${name} cpIg out of plausible range: ${d.cpIg}`);
    assert.ok(d.hvapTb > 20 && d.hvapTb < 3000, `${name} hvapTb out of plausible range: ${d.hvapTb}`);
    assert.ok(d.liquidCp > 0.5 && d.liquidCp < 6, `${name} liquidCp out of plausible range: ${d.liquidCp}`);
    assert.ok(d.omega > -0.5 && d.omega < 1.5, `${name} omega out of plausible range: ${d.omega}`);
    if (d.antoine !== null) {
      assert.ok(Array.isArray(d.antoine) && d.antoine.length === 3, `${name} antoine must be [A,B,C] or null`);
      assert.ok(d.antoine.every((v) => Number.isFinite(v)), `${name} antoine entries must be finite`);
    }
  }
});

test('psatPa(name, tb) lands in 60-160 kPa for every new component', () => {
  for (const name of NEW_COMPONENTS) {
    const d = componentData(name);
    const p = psatPa(name, d.tb);
    assert.ok(Number.isFinite(p), `${name} psat must be finite`);
    assert.ok(
      p >= 60e3 && p <= 160e3,
      `${name} psatPa(tb=${d.tb}K) = ${(p / 1000).toFixed(2)} kPa, outside 60-160 kPa`
    );
  }
});

test('non-null antoine entries reproduce 1 atm at tb within 5%', () => {
  const withAntoine = NEW_COMPONENTS.filter((n) => componentData(n).antoine !== null);
  assert.ok(withAntoine.length >= 5, 'expected calibrated antoine entries for the five low-Tr species');
  for (const name of withAntoine) {
    const d = componentData(name);
    const p = psatPa(name, d.tb);
    assert.ok(Math.abs(p - 101325) / 101325 < 0.05, `${name} antoine psat@tb = ${p.toFixed(1)} Pa`);
    // Antoine must remain monotonic and bounded between tb and tc
    const pMid = psatPa(name, 0.5 * (d.tb + d.tc));
    assert.ok(pMid > p && pMid <= d.pc, `${name} psat must rise monotonically with T`);
    assert.equal(psatPa(name, d.tc), d.pc);
  }
});

test('Lee-Kesler fallback (antoine: null) is sane near tb for new components', () => {
  const lk = NEW_COMPONENTS.filter((n) => componentData(n).antoine === null);
  assert.equal(lk.length, 40);
  for (const name of lk) {
    const d = componentData(name);
    const p = psatPa(name, d.tb);
    assert.ok(p >= 60e3 && p <= 160e3, `${name} Lee-Kesler psat@tb out of range: ${p}`);
    // latent heat finite and positive below tb, zero above tc
    const h = latentHeatKjPerKg(name, 0.8 * d.tb);
    assert.ok(Number.isFinite(h) && h > 0, `${name} latent heat invalid`);
    assert.equal(latentHeatKjPerKg(name, d.tc), 0);
  }
});

test('new components work with shared property exports', () => {
  const comp = { r134a: 0.5, monoethanolamine: 0.2, n_dodecane: 0.3 };
  const norm = normalizeComposition(comp);
  assert.ok(Math.abs(Object.values(norm).reduce((a, b) => a + b, 0) - 1) < 1e-12);
  const cpLiq = mixtureCpKjPerKgK(comp, 300, 'liquid');
  const cpGas = mixtureCpKjPerKgK(comp, 420, 'gas');
  assert.ok(Number.isFinite(cpLiq) && cpLiq > 1 && cpLiq < 4, `liquid mixture Cp out of range: ${cpLiq}`);
  assert.ok(Number.isFinite(cpGas) && cpGas > 0.5 && cpGas < 3, `gas mixture Cp out of range: ${cpGas}`);
  assert.ok(Number.isFinite(mixtureMw(comp)) && mixtureMw(comp) > 80);
  assert.ok(gasCpJ('r134a', 300) > 40 && gasCpJ('krypton', 300) === 20.8);
  assert.ok(componentCpKjPerKg('monoethanolamine', 300, 'liquid') === 2.78);
  assert.ok(binaryInteractionParameter('r134a', 'n_dodecane', 300) !== 0);
  // EOS solvers accept the new species without producing NaN
  for (const name of ['r134a', 'r1234yf', 'n_hexadecane', 'xenon', 'sulfolane']) {
    const d = componentData(name);
    const z = new PengRobinsonEOS({ [name]: 1 }, 0.7 * d.tc, 0.5 * d.pc).Zv;
    const zs = new SoaveRK_EOS({ [name]: 1 }, 0.7 * d.tc, 0.5 * d.pc).Zv;
    assert.ok(Number.isFinite(z) && z > 0, `${name} PR Zv invalid`);
    assert.ok(Number.isFinite(zs) && zs > 0, `${name} SRK Zv invalid`);
  }
});

test('registerComponent still validates and is not affected by builtin expansion', () => {
  const rec = registerComponent('gap_test_pseudo', { mw: 50, tc: 500, pc: 4e6, tb: 300, omega: 0.2 });
  assert.equal(rec.mw, 50);
  assert.throws(() => registerComponent('gap_test_pseudo', { mw: -1, tc: 500, pc: 4e6, tb: 300, omega: 0.2 }), RangeError);
  assert.throws(() => registerComponent('r134a', { mw: 102, tc: 374, pc: 4e6, tb: 247, omega: 0.3 }), /Cannot overwrite built-in/);
});
