// Windows COM CAPE-OPEN bridge tests (node --test)
// Covers: availability/probe, registry discovery parser, JSON-line protocol with
// injected mock runner (thermo + unit ops + error paths + timeout), close/no-leak,
// registry integration, mapping helpers, and a real-PowerShell/COM smoke test that
// skips gracefully when no CAPE-OPEN COM object is registered on this machine.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CapeOpenRegistry,
  CapeThermoMaterialObject,
  CAPE_OPEN_RPC_METHODS,
  CAPE_OPEN_JSONRPC_ERRORS,
  SUPPORTED_THERMO_MODELS,
  SUPPORTED_UNIT_TYPES,
} from '../src/interop/cape_open.mjs';
import {
  COM_BRIDGE_VERSION,
  COM_SESSION_METHODS,
  DWSIM_CAPEOPEN_PROGID_HINTS,
  CAPE_OPEN_COM_INTERNAL_ERROR,
  ComCapeOpenError,
  isWindowsComAvailable,
  probePowerShell,
  probeComCapeOpen,
  getComCapabilities,
  listRegisteredCapeOpenCom,
  parseRegistryDiscoveryOutput,
  buildComSessionScript,
  ComCapeOpenSession,
  createComCapeOpenSession,
  createComThermoPackage,
  createComUnitOperation,
  mapComThermoResultToMaterial,
  mapComUnitResult,
  mapComResultToRpcShape,
  createComCapeOpenRegistryAdapter,
  registerComPackageInRegistry,
} from '../src/interop/cape_open_com.mjs';

const isWin = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 1. Availability / probe
// ---------------------------------------------------------------------------

test('COM bridge: platform flags and exports are coherent', () => {
  assert.equal(isWindowsComAvailable(), process.platform === 'win32');
  assert.equal(typeof COM_BRIDGE_VERSION, 'string');
  assert.ok(COM_SESSION_METHODS.includes('ping'));
  assert.ok(COM_SESSION_METHODS.includes('calcSinglePhaseProp'));
  assert.ok(DWSIM_CAPEOPEN_PROGID_HINTS.length >= 1);
  // existing cape_open.mjs contracts must be untouched
  assert.equal(CAPE_OPEN_RPC_METHODS.length, 14);
  assert.equal(SUPPORTED_THERMO_MODELS.length, 5);
  assert.equal(SUPPORTED_UNIT_TYPES.length, 9);
});

test('COM bridge: probeComCapeOpen/getComCapabilities never throw and accept mock runner', async () => {
  const probe = await probeComCapeOpen({ runner: () => '[]' });
  assert.equal(probe.platform, 'win32');
  assert.equal(probe.powershellAvailable, true);
  assert.equal(probe.comAvailable, true);
  assert.ok(Array.isArray(probe.objects));

  const caps = await getComCapabilities({ runner: () => '[]' });
  assert.equal(caps.platform, 'win32');
  assert.equal(typeof caps.powershellAvailable, 'boolean');
  assert.equal(typeof caps.comAvailable, 'boolean');
  assert.ok(Array.isArray(caps.objects));
  assert.ok(Array.isArray(caps.supportedInterfaces));
  assert.ok(caps.supportedInterfaces.includes('ICapeThermoCompounds'));
});

test('COM bridge: probePowerShell never throws (even with bogus powershell path)', async () => {
  const res = await probePowerShell({ powershellPath: 'definitely-not-a-real-powershell-xyz.exe', probeTimeoutMs: 500 });
  assert.equal(res.powershellAvailable, false);
  assert.equal(typeof res.error, 'string');
});

// ---------------------------------------------------------------------------
// 2. Registry discovery / parser
// ---------------------------------------------------------------------------

test('COM bridge: parseRegistryDiscoveryOutput handles arrays, single object, noise and invalid input', () => {
  const arr = parseRegistryDiscoveryOutput(JSON.stringify([
    { progId: 'DWSIM.CAPEOPEN.Thermo', name: 'DWSIM CAPE-OPEN Thermo', kind: 'thermo', clsid: '{ABC}', hive: 'HKLM' },
    { progId: 'Vendor.CapeOpen.Unit', name: 'Vendor Unit', kind: 'unit', clsid: '' },
  ]));
  assert.equal(arr.length, 2);
  assert.equal(arr[0].progId, 'DWSIM.CAPEOPEN.Thermo');
  assert.equal(arr[0].kind, 'thermo');
  assert.equal(arr[0].clsid, '{ABC}');
  assert.equal(arr[1].kind, 'unit');
  assert.equal('clsid' in arr[1], false);

  const single = parseRegistryDiscoveryOutput('{"progId":"Foo.CapeOpen","name":"Foo","kind":"unknown"}');
  assert.equal(single.length, 1);
  assert.equal(single[0].progId, 'Foo.CapeOpen');

  const noisy = parseRegistryDiscoveryOutput('WARNING: something\n[{"progId":"Bar.CAPE-OPEN","name":"Bar","kind":"unit"}]');
  assert.equal(noisy.length, 1);
  assert.equal(noisy[0].progId, 'Bar.CAPE-OPEN');

  assert.deepEqual(parseRegistryDiscoveryOutput(''), []);
  assert.deepEqual(parseRegistryDiscoveryOutput('[]'), []);
  assert.throws(() => parseRegistryDiscoveryOutput('not json'), /Failed to parse/);
});

test('COM bridge: listRegisteredCapeOpenCom uses injected runner and is graceful on errors/empty', async () => {
  let captured = null;
  const res = await listRegisteredCapeOpenCom({
    runner: async (req) => {
      captured = req;
      return JSON.stringify([{ progId: 'DWSIM.CAPEOPEN.Thermo', name: 'DWSIM Thermo', kind: 'thermo', clsid: '{1234}' }]);
    },
  });
  assert.equal(captured.method, 'discover');
  assert.ok(captured.script.includes('Software\\Classes'));
  assert.equal(res.available, true);
  assert.equal(res.objects.length, 1);
  assert.equal(res.objects[0].progId, 'DWSIM.CAPEOPEN.Thermo');
  assert.equal(res.error, null);

  const empty = await listRegisteredCapeOpenCom({ runner: async () => '[]' });
  assert.equal(empty.available, true);
  assert.deepEqual(empty.objects, []);
  assert.equal(empty.error, null);

  const failing = await listRegisteredCapeOpenCom({ runner: async () => { throw new Error('registry denied'); } });
  assert.equal(failing.available, true);
  assert.deepEqual(failing.objects, []);
  assert.match(failing.error, /registry denied/);

  const badJson = await listRegisteredCapeOpenCom({ runner: async () => 'garbage' });
  assert.deepEqual(badJson.objects, []);
  assert.match(badJson.error, /Failed to parse/);
});

// ---------------------------------------------------------------------------
// 3. JSON-line protocol via injected mock runner
// ---------------------------------------------------------------------------

function makeMockThermoRunner(options = {}) {
  const calls = [];
  const compounds = ['water', 'ethanol'];
  const runner = async (req) => {
    calls.push(req);
    const { id, method, params } = req;
    const ok = (result) => ({ id, ok: true, result });
    const fail = (message, code = 'COM_RUNTIME_ERROR') => ({ id, ok: false, error: { code, message, method } });
    switch (method) {
      case 'ping':
        return ok({ pong: true, pid: 4242, progId: options.progId || 'Mock.CapeOpen.Thermo' });
      case 'identify':
        return ok({ componentName: 'Mock COM Thermo', componentDescription: 'Injected mock package' });
      case 'getCompounds':
        return ok({ compounds });
      case 'getCompoundConstant':
        return ok({ values: Object.fromEntries(params.props.map((p) => [p, { water: 18.015, ethanol: 46.068 }])) });
      case 'getTDependentProperty':
        if (!(Number(params.T_K) > 0)) return fail('Invalid temperature', 'COM_RUNTIME_ERROR');
        return ok({ values: Object.fromEntries(params.props.map((p) => [p, { water: 101325, ethanol: 58000 }])) });
      case 'calcSinglePhaseProp':
        return ok({
          values: {
            enthalpy: -285.83,
            density: { water: 997, ethanol: 789 },
          },
          phase: params.phase,
        });
      case 'materialSetProp':
        return ok({ set: true });
      case 'materialGetProp':
        if (params.property === 'Temperature') return ok({ property: params.property, value: 350.0 });
        if (params.property === 'Pressure') return ok({ property: params.property, value: 101325 });
        return fail(`Material object exposed no getter for property '${params.property}'`);
      case 'calcEquilibrium':
        if (params.flashType === 'PT') {
          return ok({ flashType: 'PT', converged: true, vaporFraction: 0.4, T_K: 350, P_Pa: 101325, x: { water: 0.7, ethanol: 0.3 }, y: { water: 0.3, ethanol: 0.7 }, K: { water: 0.6, ethanol: 2.1 } });
        }
        return fail(`Unsupported flashType '${params.flashType}'`);
      case 'unitGetPorts':
        return ok({ ports: [{ name: 'in', direction: 'inlet' }, { name: 'out', direction: 'outlet' }] });
      case 'unitGetParameters':
        return ok({ parameters: [{ key: 'targetTemp_K', value: 360 }] });
      case 'unitValidate':
        return ok({ valid: true, value: true });
      case 'unitCalculate':
        return ok({ calculated: true, value: null });
      case 'unitProduceReport':
        return ok({ report: 'Mock COM unit converged' });
      case 'invoke':
        return ok({ value: `invoked:${params.member}` });
      default:
        return fail(`Unknown COM session method '${method}'`, 'UNKNOWN_METHOD');
    }
  };
  return { runner, calls };
}

test('COM bridge: thermo package session (mock runner) exercises the JSON-line request/result mapping', async () => {
  const { runner, calls } = makeMockThermoRunner();
  const session = await createComThermoPackage('Mock.CapeOpen.Thermo', { runner, timeoutMs: 500 });
  assert.equal(session.isMock, true);
  assert.equal(session.isAlive, true);

  assert.equal(session.kind, 'thermo');
  const ping = await session.ping();
  assert.equal(ping.pong, true);
  assert.equal(ping.pid, 4242);

  const ident = await session.identify();
  assert.equal(ident.componentName, 'Mock COM Thermo');

  const list = await session.getComponentList();
  assert.deepEqual(list, ['water', 'ethanol']);

  const consts = await session.getCompoundConstant(['mw'], ['water', 'ethanol']);
  assert.equal(consts.mw.water, 18.015);

  const tdep = await session.getTDependentProperty('psat', 350, ['water', 'ethanol']);
  assert.equal(tdep.psat.water, 101325);

  await assert.rejects(() => session.getTDependentProperty('psat', -1, ['water']), /Invalid temperature/);

  const single = await session.calcSinglePhaseProp(['enthalpy', 'density'], 'liquid', {
    T_K: 350, P_Pa: 101325, moleFractions: { water: 0.5, ethanol: 0.5 },
  });
  assert.equal(single.enthalpy, -285.83);
  assert.equal(single.density.ethanol, 789);
  const lastCalc = calls.find((c) => c.method === 'calcSinglePhaseProp');
  assert.equal(lastCalc.params.phase, 'liquid');
  assert.equal(lastCalc.params.material.T_K, 350);

  await session.materialSetProps({ T_K: 350, P_Pa: 101325, moleFractions: { water: 0.5, ethanol: 0.5 } });
  assert.equal(await session.materialGetProp('Temperature'), 350.0);
  assert.equal(await session.materialGetProp('Pressure'), 101325);
  await assert.rejects(() => session.materialGetProp('NoSuchProp'), /no getter/);

  const eq = await session.calcEquilibrium('PT', { T_K: 350, P_Pa: 101325 }, { moleFractions: { water: 0.5, ethanol: 0.5 } });
  assert.equal(eq.converged, true);
  assert.equal(eq.vaporFraction, 0.4);
  await assert.rejects(() => session.calcEquilibrium('XY', {}, {}), /Unsupported flashType/);

  assert.equal(await session.invoke('SomeMember', [1, 2]), 'invoked:SomeMember');

  // every request carried a unique numeric id and the injected payload shape
  assert.ok(calls.every((c) => typeof c.id === 'number' && typeof c.method === 'string' && c.params));
  assert.equal(new Set(calls.map((c) => c.id)).size, calls.length);

  const closed = await session.close();
  assert.equal(closed.closed, true);
  assert.equal(session.isAlive, false);
  await assert.rejects(() => session.ping(), (err) => err instanceof ComCapeOpenError && err.code === 'SESSION_CLOSED');
  // closing twice is safe
  assert.equal((await session.close()).closed, true);
});

test('COM bridge: unit operation session (mock runner) maps ports, parameters, validate, calculate, report', async () => {
  const { runner } = makeMockThermoRunner({ progId: 'Mock.CapeOpen.Unit' });
  const unit = await createComUnitOperation('Mock.CapeOpen.Unit', { runner, timeoutMs: 500 });
  assert.equal(unit.kind, 'unit');

  const ports = await unit.unitGetPorts();
  assert.equal(ports.length, 2);
  assert.equal(ports[0].name, 'in');

  const params = await unit.unitGetParameters();
  assert.equal(params[0].key, 'targetTemp_K');

  const val = await unit.unitValidate();
  assert.equal(val.valid, true);

  const calc = await unit.unitCalculate();
  assert.equal(calc.calculated, true);

  assert.equal(await unit.unitProduceReport(), 'Mock COM unit converged');

  await unit.close();
});

test('COM bridge: error paths — ok:false, malformed line, mismatched id, unknown method, bare pass-through', async () => {
  const s1 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', {
    runner: async (req) => ({ id: req.id, ok: false, error: { code: 'COM_RUNTIME_ERROR', message: 'COM member missing' } }),
  });
  await assert.rejects(() => s1.getComponentList(), (err) => err instanceof ComCapeOpenError && /COM member missing/.test(err.message));

  const s2 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', { runner: async () => 'not-json' });
  await assert.rejects(() => s2.getComponentList(), (err) => err.code === 'INVALID_JSON_RESPONSE');

  const s3 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', { runner: async () => ({ id: 9999, ok: true, result: {} }) });
  await assert.rejects(() => s3.getComponentList(), (err) => err.code === 'ID_MISMATCH');

  const s4 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', { runner: async () => null });
  await assert.rejects(() => s4.getComponentList(), (err) => err.code === 'EMPTY_RESPONSE');

  const s5 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', {
    runner: async (req) => ({ id: req.id, ok: true, result: { compounds: ['water'] } }),
  });
  // string response accepted as JSON
  const s6 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', {
    runner: async (req) => JSON.stringify({ id: req.id, ok: true, result: { compounds: ['water'] } }),
  });
  assert.deepEqual(await s6.getComponentList(), ['water']);
  // runner throwing raw Error is wrapped
  const s7 = new ComCapeOpenSession('Mock.CapeOpen.Thermo', { runner: async () => { throw new Error('pipe broke'); } });
  await assert.rejects(() => s7.getComponentList(), (err) => err instanceof ComCapeOpenError && /pipe broke/.test(err.message));

  // invalid local params are rejected before touching the runner
  await assert.rejects(() => s5.getCompoundConstant([], ['water']), (err) => err.code === 'INVALID_PARAMS');
  await assert.rejects(() => s5.getCompoundConstant('mw', []), (err) => err.code === 'INVALID_PARAMS');
  await assert.rejects(() => s5.materialGetProp(''), (err) => err.code === 'INVALID_PARAMS');
  assert.throws(() => new ComCapeOpenSession(''), (err) => err.code === 'INVALID_PARAMS');
});

test('COM bridge: request timeout fires and rejects with REQUEST_TIMEOUT', async () => {
  let released;
  const gate = new Promise((r) => { released = r; });
  const session = new ComCapeOpenSession('Mock.CapeOpen.Hang', {
    runner: async () => { await gate; return { id: 1, ok: true, result: {} }; },
    timeoutMs: 80,
  });
  const t0 = Date.now();
  await assert.rejects(() => session.ping(), (err) => err instanceof ComCapeOpenError && err.code === 'REQUEST_TIMEOUT' && err.method === 'ping');
  assert.ok(Date.now() - t0 < 2000);
  await session.close();
  released();
});

// ---------------------------------------------------------------------------
// 4. Mapping helpers + RPC shapes + registry integration
// ---------------------------------------------------------------------------

test('COM bridge: mapping helpers produce Cape-OPEN-compatible material/unit/RPC shapes', () => {
  const mat = mapComThermoResultToMaterial({
    T_K: 360, P_Pa: 202650, composition: { water: 0.6, ethanol: 0.4 }, totalMolFlow_mol_s: 2.5,
  }, { compounds: ['water', 'ethanol'] });
  assert.equal(mat.T_K, 360);
  assert.equal(mat.P_Pa, 202650);
  assert.deepEqual(mat.compounds, ['water', 'ethanol']);
  assert.equal(mat.totalMolFlow_mol_s, 2.5);
  // accepted by CapeThermoMaterialObject constructor without error
  const real = new CapeThermoMaterialObject(mat);
  assert.equal(real.T_K, 360);
  assert.equal(real.GetListOfCompounds().length, 2);

  const realViaOption = mapComThermoResultToMaterial({ T_K: 300, P_Pa: 101325, moleFractions: { water: 1 } }, { materialObject: true });
  assert.ok(realViaOption instanceof CapeThermoMaterialObject);

  // unknown third-party compound names do not crash the snapshot mapping
  const alien = mapComThermoResultToMaterial({ T_K: 300, P_Pa: 101325, composition: { 'NotInChemflowDB-1': 1 } }, { materialObject: true });
  assert.equal(typeof alien.T_K, 'number');

  const unit = mapComUnitResult({
    valid: true, converged: true, duty_kW: 12.5,
    outlets: { out: { T_K: 375, P_Pa: 101325, composition: { water: 1 }, compounds: ['water'] } },
    report: 'ok',
  }, { unitType: 'heater' });
  assert.equal(unit.valid, true);
  assert.equal(unit.duty_kW, 12.5);
  assert.equal(unit.outlets.out.T_K, 375);

  assert.deepEqual(mapComResultToRpcShape('ICapeIdentification.GetComponentName', { result: 1, componentName: 'X' }), { name: 'X', clsid: null });
  assert.deepEqual(mapComResultToRpcShape('ICapeThermo.GetCompoundList', { compounds: ['a'] }), { package: 'COM', compounds: ['a'] });
  const eqShape = mapComResultToRpcShape('ICapeThermo.CalcEquilibrium', { flashType: 'TP', vaporFraction: 0.5, T_K: 300, P_Pa: 1 });
  assert.equal(eqShape.flashFraction, undefined);
  assert.equal(eqShape.vaporFraction, 0.5);
  assert.equal(mapComResultToRpcShape('ICapeUnit.ProduceReport', { report: 'r' }).report, 'r');
});

test('COM bridge: registerComPackageInRegistry exposes async RPC adapter without breaking sync registry', async () => {
  const reg = new CapeOpenRegistry();
  const { runner, calls } = makeMockThermoRunner();
  const adapter = registerComPackageInRegistry(reg, 'Mock.CapeOpen.Thermo', {
    id: 'mock-thermo', kind: 'thermo', name: 'Mock COM Thermo', runner, timeoutMs: 500,
  });

  assert.equal(reg.comPackages instanceof Map, true);
  assert.equal(reg.listComPackages().length, 1);
  assert.equal(reg.listComPackages()[0].progId, 'Mock.CapeOpen.Thermo');
  assert.equal(adapter.entry.id, 'mock-thermo');

  // existing synchronous registry behavior is unchanged
  const syncResp = reg.handleCapeOpenRpc({ jsonrpc: '2.0', id: 1, method: 'ICapeThermo.GetCompoundList', params: { package: 'PR' } });
  assert.equal(syncResp.result.package, 'PR');
  assert.ok(Array.isArray(syncResp.result.compounds));
  assert.equal(CAPE_OPEN_RPC_METHODS.length, 14);

  // COM-routed calls
  const list = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 2, method: 'ICapeThermo.GetCompoundList', params: { comPackage: 'mock-thermo' } });
  assert.equal(list.error, undefined);
  assert.deepEqual(list.result.compounds, ['water', 'ethanol']);

  const name = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 3, method: 'ICapeIdentification.GetComponentName', params: { id: 'mock-thermo' } });
  assert.equal(name.result.name, 'Mock COM Thermo');

  const cs = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 4, method: 'ICapeThermo.GetCompoundConstant', params: { comPackage: 'mock-thermo', props: ['mw'] } });
  assert.equal(cs.result.values.mw.water, 18.015);

  const calc = await adapter.handleCapeOpenRpc({
    jsonrpc: '2.0', id: 5, method: 'ICapeThermo.CalcSinglePhaseProp',
    params: { comPackage: 'mock-thermo', props: ['enthalpy'], phase: 'liquid', material: { T_K: 350, P_Pa: 101325, moleFractions: { water: 0.5, ethanol: 0.5 } } },
  });
  assert.equal(calc.result.values.enthalpy, -285.83);
  assert.equal(calc.result.material.T_K, 350);

  // non-COM calls still work through adapter (delegated)
  const pr = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 6, method: 'ICapeThermo.GetCompoundList', params: { package: 'SRK' } });
  assert.equal(pr.result.package, 'SRK');

  // error mapping
  const unknown = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 7, method: 'nope', params: {} });
  assert.equal(unknown.error.code, CAPE_OPEN_JSONRPC_ERRORS.METHOD_NOT_FOUND);
  const badParams = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 8, method: 'ICapeThermo.GetCompoundList', params: [] });
  assert.equal(badParams.error.code, CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS);
  const parseErr = await adapter.handleCapeOpenRpc('{not json');
  assert.equal(parseErr.error.code, CAPE_OPEN_JSONRPC_ERRORS.PARSE_ERROR);
  const badReq = await adapter.handleCapeOpenRpc({ jsonrpc: '1.0', id: 9, method: 'x' });
  assert.equal(badReq.error.code, CAPE_OPEN_JSONRPC_ERRORS.INVALID_REQUEST);
  const missingPkg = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 10, method: 'ICapeThermo.GetCompoundList', params: { useCom: true } });
  assert.equal(missingPkg.error.code, CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS);

  assert.ok(calls.length > 0);
  const closed = await adapter.closeAll();
  assert.equal(closed.length, 1);
  assert.equal(closed[0].closed, true);

  const caps = await adapter.listComCapabilities();
  assert.equal(caps.packages.length, 1);

  const sessionDirect = await adapter.getSession('Direct.CapeOpen.ProgId');
  assert.ok(sessionDirect instanceof ComCapeOpenSession);
  await adapter.closeAll();
});

test('COM bridge: registry adapter maps non-COM runtime errors to JSON-RPC internal error', async () => {
  const reg = new CapeOpenRegistry();
  const adapter = createComCapeOpenRegistryAdapter(reg, { runner: makeMockThermoRunner().runner, timeoutMs: 500 });
  reg.registerComPackage({ id: 'u1', progId: 'Mock.CapeOpen.Unit', kind: 'unit' });
  const ports = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 1, method: 'ICapeUnit.GetPorts', params: { comPackage: 'u1' } });
  assert.equal(ports.result.ports.length, 2);
  const rep = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 2, method: 'ICapeUnit.ProduceReport', params: { comPackage: 'u1' } });
  assert.equal(rep.result.report, 'Mock COM unit converged');
  const calc = await adapter.handleCapeOpenRpc({ jsonrpc: '2.0', id: 3, method: 'ICapeUnit.Calculate', params: { comPackage: 'u1' } });
  assert.equal(calc.result.valid, true);

  const badProg = createComCapeOpenRegistryAdapter(reg, {
    runner: async (req) => ({ id: req.id, ok: false, error: { message: 'boom', code: 'COM_RUNTIME_ERROR' } }),
  });
  reg.registerComPackage({ id: 'bad', progId: 'Bad.CapeOpen', kind: 'thermo' });
  const resp = await badProg.handleCapeOpenRpc({ jsonrpc: '2.0', id: 4, method: 'ICapeThermo.GetCompoundList', params: { comPackage: 'bad' } });
  assert.equal(resp.error.code, CAPE_OPEN_COM_INTERNAL_ERROR);
  assert.equal(resp.error.data.progId, 'Bad.CapeOpen');
  assert.match(resp.error.message, /boom/);
  await badProg.closeAll();
  await adapter.closeAll();
});

// ---------------------------------------------------------------------------
// 5. Script shape
// ---------------------------------------------------------------------------

test('COM bridge: buildComSessionScript embeds ProgID and best-effort member names', () => {
  const script = buildComSessionScript("O'Brien.CapeOpen.Thermo", { kind: 'thermo' });
  assert.match(script, /O''Brien\.CapeOpen\.Thermo/);
  assert.match(script, /Type\.GetTypeFromProgID/);
  assert.match(script, /CreateInstance/);
  assert.match(script, /InvokeMember/);
  assert.match(script, /GetCompoundList/);
  assert.match(script, /CalcProp/);
  assert.match(script, /GetProp/);
  assert.match(script, /ProduceReport/);
  assert.match(script, /ready/);
  assert.match(script, /ReadLine/);
});

// ---------------------------------------------------------------------------
// 6. Real process/COM smoke tests — skip gracefully when unavailable
// ---------------------------------------------------------------------------

test('COM bridge: real PowerShell session process starts, pings, reports errors for unregistered ProgID, and closes with no leak', async (t) => {
  if (!isWin) { t.skip('COM bridge requires Windows'); return; }
  const ps = await probePowerShell({ probeTimeoutMs: 4000 });
  if (!ps.powershellAvailable) { t.skip(`PowerShell unavailable: ${ps.error}`); return; }

  const bogus = 'ChemFlow.NoSuch.CapeOpen.Test';
  let session = null;
  try {
    session = await createComThermoPackage(bogus, { timeoutMs: 6000, startupTimeoutMs: 8000 });
    assert.equal(session.isMock, false);
    assert.ok(session.pid > 0);
    const ping = await session.ping();
    assert.equal(ping.pong, true);
    assert.equal(ping.pid, session.pid);

    // The session starts fine; COM activation for an unregistered ProgID must fail cleanly.
    try {
      await session.identify();
      assert.fail('Expected identify() to throw');
    } catch (err) {
      if (!(err instanceof ComCapeOpenError && /not registered|CreateInstance|COM|object/i.test(err.message))) {
        throw err;
      }
    }
  } finally {
    if (session) {
      const pid = session.pid;
      const closed = await session.close();
      assert.equal(closed.closed, true);
      if (pid) {
        await sleep(150);
        let alive = true;
        try { process.kill(pid, 0); } catch { alive = false; }
        assert.equal(alive, false, `PowerShell child ${pid} leaked after close()`);
      }
    }
  }
});

test('COM bridge: real registry discovery (listRegisteredCapeOpenCom) returns structured result and never throws', async (t) => {
  if (!isWin) { t.skip('Windows COM registry discovery requires win32'); return; }
  const ps = await probePowerShell({ probeTimeoutMs: 4000 });
  if (!ps.powershellAvailable) { t.skip(`PowerShell unavailable: ${ps.error}`); return; }
  const res = await listRegisteredCapeOpenCom({ timeoutMs: 8000 });
  assert.equal(typeof res.available, 'boolean');
  assert.ok(Array.isArray(res.objects));
  if (res.error) {
    // machine without registry access still must degrade gracefully
    assert.equal(res.objects.length, 0);
    return;
  }
  for (const obj of res.objects) {
    assert.equal(typeof obj.progId, 'string');
    assert.equal(typeof obj.name, 'string');
    assert.ok(['thermo', 'unit', 'unknown'].includes(obj.kind));
  }
});

test('COM bridge: real DWSIM/CAPE-OPEN COM smoke test (skips when nothing is registered)', async (t) => {
  if (!isWin) { t.skip('Windows COM CAPE-OPEN requires win32'); return; }
  const ps = await probePowerShell({ probeTimeoutMs: 4000 });
  if (!ps.powershellAvailable) { t.skip(`PowerShell unavailable: ${ps.error}`); return; }

  const discovered = await listRegisteredCapeOpenCom({ timeoutMs: 8000 });
  const objects = discovered.objects || [];
  if (objects.length === 0) {
    t.skip('No CAPE-OPEN COM objects registered under HKLM/HKCU Software\\Classes on this machine');
    return;
  }

  const target = objects.find((o) => /dwsim/i.test(o.progId)) || objects[0];
  let session = null;
  try {
    session = await createComCapeOpenSession(target.progId, { timeoutMs: 8000, startupTimeoutMs: 8000 });
    const ping = await session.ping();
    assert.equal(ping.pong, true);

    // Best-effort identification/compound list: a real third-party object may fail
    // individual member calls, but the bridge must surface a structured result or ComCapeOpenError.
    try {
      const info = await session.identify();
      assert.equal(typeof info, 'object');
    } catch (err) {
      assert.ok(err instanceof ComCapeOpenError);
    }
    try {
      const compounds = await session.getComponentList();
      assert.ok(Array.isArray(compounds));
    } catch (err) {
      assert.ok(err instanceof ComCapeOpenError);
    }
  } finally {
    if (session) await session.close();
  }
});