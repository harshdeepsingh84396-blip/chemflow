/**
 * @license MIT
 * Copyright (c) 2026 ChemFlow / ASURA 2.0 Contributors
 *
 * Windows COM CAPE-OPEN Bridge (Pure Node.js ESM, zero dependencies)
 *
 * Bridges ChemFlow's in-process CAPE-OPEN layer (src/interop/cape_open.mjs)
 * to real third-party COM CAPE-OPEN components (as used by HYSYS / DWSIM)
 * through Windows PowerShell 5.1 COM automation (IDispatch / InvokeMember).
 *
 * What this module actually does:
 *  - Availability: isWindowsComAvailable(), probeComCapeOpen(), getComCapabilities()
 *  - Registry discovery: listRegisteredCapeOpenCom() enumerates HKLM/HKCU Software\Classes
 *    ProgIDs matching cape-open / capeopen / dwsim.capeopen
 *  - Session wrapper: persistent powershell.exe child + JSON-line protocol
 *    ({ id, method, params } -> { id, ok, result | error }), request timeout + close()
 *  - Best-effort IDispatch calls by member name: identify, GetCompoundList,
 *    GetCompoundConstant, GetTDependentProperty, CalcSinglePhaseProp/CalcProp,
 *    CalcTwoPhaseProp, CalcEquilibrium, material GetProp/SetProp, unit
 *    GetPorts/GetParameters/Validate/Calculate/ProduceReport
 *  - Mapping into ChemFlow material / JSON-RPC CAPE-OPEN result shapes
 *  - Async registry adapter + registerComPackageInRegistry()
 *  - Injectable options.runner for deterministic tests without any real DLL
 *
 * Honest caveats: CAPE-OPEN COM layouts vary across v1.1/v1.2 and vendors. Members
 * are invoked BY NAME on the IDispatch object from
 * Activator.CreateInstance(Type.GetTypeFromProgID(progId)); no custom vtable
 * marshalling, by-ref arrays or connection points are implemented. Failures are
 * surfaced as ComCapeOpenError. Only standard COM registration lookups and object
 * creation are used.
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CapeThermoMaterialObject,
  CapeOpenRegistry,
  CAPE_OPEN_JSONRPC_ERRORS,
  CAPE_OPEN_SPEC_VERSION,
  CAPE_OPEN_RPC_METHODS,
} from './cape_open.mjs';

export const COM_BRIDGE_VERSION = '1.0.0';
export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
export const DEFAULT_DETECT_TIMEOUT_MS = 6000;
export const DEFAULT_PROBE_TIMEOUT_MS = 4000;
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 8000;
export const CAPE_OPEN_COM_INTERNAL_ERROR = -32603;

export const DWSIM_CAPEOPEN_PROGID_HINTS = Object.freeze([
  'DWSIM.CAPEOPEN',
  'DWSIM.CAPEOPEN.Thermo',
  'DWSIM.CAPEOPEN.UnitOperation',
  'DWSIM.CAPEOPEN.PropertyPackage',
]);

export const COM_SESSION_METHODS = Object.freeze([
  'ping', 'identify', 'getCompounds', 'getCompoundConstant', 'getTDependentProperty',
  'calcSinglePhaseProp', 'calcTwoPhaseProp', 'calcEquilibrium', 'materialGetProp',
  'materialSetProp', 'unitGetPorts', 'unitGetParameters', 'unitValidate',
  'unitCalculate', 'unitProduceReport', 'invoke', 'close',
]);

export class ComCapeOpenError extends Error {
  constructor(message, options = {}) {
    super(String(message || 'COM CAPE-OPEN error'));
    this.name = 'ComCapeOpenError';
    this.code = options.code || 'COM_ERROR';
    this.method = options.method;
    this.progId = options.progId;
    if (options.details !== undefined) this.details = options.details;
    if (options.cause !== undefined) this.cause = options.cause;
  }
}

// ----------------------------------------------------------------------------
// Internal helpers
// ----------------------------------------------------------------------------

function psQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

function numOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sameSet(a, b) {
  const sa = new Set(a || []);
  const sb = new Set(b || []);
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

function normalizeRunnerResponse(resp, expectedId, context = {}) {
  let parsed = resp;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch (err) {
      throw new ComCapeOpenError(`Invalid JSON response from COM runner: ${err.message}`, {
        code: 'INVALID_JSON_RESPONSE', method: context.method, progId: context.progId, cause: err,
      });
    }
  }
  if (parsed === null || parsed === undefined || typeof parsed !== 'object') {
    throw new ComCapeOpenError('Empty or non-object response from COM runner', {
      code: 'EMPTY_RESPONSE', method: context.method, progId: context.progId,
    });
  }
  if (parsed.id !== undefined && parsed.id !== null && expectedId !== undefined && parsed.id !== expectedId) {
    throw new ComCapeOpenError(`Mismatched response id ${parsed.id} (expected ${expectedId})`, {
      code: 'ID_MISMATCH', method: context.method, progId: context.progId,
    });
  }
  if (parsed.ok === false || parsed.error) {
    const msg = typeof parsed.error === 'string'
      ? parsed.error
      : (parsed.error?.message || 'COM runner reported an error');
    throw new ComCapeOpenError(msg, {
      code: parsed.error?.code || 'COM_RUNTIME_ERROR',
      method: parsed.error?.method || context.method,
      progId: context.progId,
      details: parsed.error && typeof parsed.error === 'object' ? parsed.error : undefined,
    });
  }
  return parsed.result !== undefined ? parsed.result : parsed;
}

function normalizeProps(props, name = 'props') {
  if (typeof props === 'string' && props.trim()) return [props.trim()];
  if (Array.isArray(props) && props.length > 0 && props.every((p) => typeof p === 'string' && p.trim())) {
    return props.map((p) => p.trim());
  }
  throw new ComCapeOpenError(`"${name}" must be a non-empty string or string[]`, { code: 'INVALID_PARAMS' });
}

function cleanCompounds(value) {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.trim())) {
    return value.map((v) => v.trim());
  }
  throw new ComCapeOpenError('Expected a non-empty string or string[]', { code: 'INVALID_PARAMS' });
}

function toNumberMap(value) {
  const out = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) {
      const n = Number(v);
      out[k] = Number.isFinite(n) ? n : v;
    }
  }
  return out;
}

function toCompMap(value, compounds) {
  if (value === null || value === undefined) return {};
  if (Array.isArray(value)) {
    const out = {};
    if (Array.isArray(compounds) && compounds.length === value.length) {
      compounds.forEach((c, i) => { out[c] = Number(value[i]); });
    } else {
      value.forEach((v, i) => { out[String(i)] = Number(v); });
    }
    return out;
  }
  return typeof value === 'object' ? toNumberMap(value) : {};
}

function testWindowsComSync(options = {}) {
  if (typeof options.runner === 'function') return { available: true };
  if (process.platform !== 'win32' && !options.force) return { available: false };
  try {
    execFileSync(options.powershellPath || 'powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()',
    ], {
      timeout: Math.max(500, numOr(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS)),
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { available: true };
  } catch {
    return { available: false };
  }
}

// ----------------------------------------------------------------------------
// 1. Platform / availability / probe
// ----------------------------------------------------------------------------

/** True only on win32. */
export function isWindowsComAvailable() {
  return process.platform === 'win32';
}

/** Probe PowerShell presence with a short timeout. Never throws. */
export async function probePowerShell(options = {}) {
  if (typeof options.runner === 'function') {
    return { powershellAvailable: true, powershellVersion: 'mock', error: null };
  }
  if (process.platform !== 'win32' && !options.force) {
    return { powershellAvailable: false, powershellVersion: null, error: 'Not running on Windows' };
  }
  const timeoutMs = Math.max(500, numOr(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS));
  const psPath = options.powershellPath || 'powershell.exe';
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    let child;
    try {
      child = spawn(psPath, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({ powershellAvailable: false, powershellVersion: null, error: err?.message || String(err) });
      return;
    }
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({ powershellAvailable: false, powershellVersion: null, error: `PowerShell probe timed out after ${timeoutMs} ms` });
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += String(d); });
    child.on('error', (err) => finish({ powershellAvailable: false, powershellVersion: null, error: err?.message || String(err) }));
    child.on('close', (code) => {
      const v = out.trim();
      if (code === 0 && v) finish({ powershellAvailable: true, powershellVersion: v, error: null });
      else finish({ powershellAvailable: false, powershellVersion: null, error: `PowerShell exited with code ${code}` });
    });
  });
}

/** Probe PowerShell + COM automation availability. Never throws. */
export async function probeComCapeOpen(options = {}) {
  const platform = 'win32';
  if (typeof options.runner === 'function') {
    return { platform, powershellAvailable: true, comAvailable: true, objects: [], error: null, mocked: true };
  }
  if (process.platform !== platform) {
    return {
      platform,
      powershellAvailable: false,
      comAvailable: false,
      objects: [],
      error: `COM CAPE-OPEN requires Windows (current platform: ${process.platform})`,
    };
  }
  const ps = await probePowerShell(options);
  if (!ps.powershellAvailable) {
    return { platform, powershellAvailable: false, comAvailable: false, objects: [], error: ps.error };
  }
  const discovery = await listRegisteredCapeOpenCom({
    powershellPath: options.powershellPath,
    timeoutMs: Math.max(500, numOr(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS)),
  });
  let comAvailable = true;
  try {
    execFileSync(options.powershellPath || 'powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command', '[void][Type]::GetTypeFromProgID("Scriptlet.TypeLib")',
    ], { timeout: Math.max(500, numOr(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS)), windowsHide: true, stdio: 'ignore' });
  } catch {
    comAvailable = false;
  }
  return {
    platform,
    powershellAvailable: true,
    comAvailable,
    objects: discovery.objects || [],
    error: discovery.error || null,
  };
}

/** Cached capability summary. Never throws. */
let _capabilityCache = null;
export async function getComCapabilities(options = {}) {
  if (options.refresh !== true && !options.runner && _capabilityCache) return { ..._capabilityCache, objects: [..._capabilityCache.objects] };
  const discovered = await probeComCapeOpen(options);
  const caps = {
    platform: discovered.platform,
    powershellAvailable: discovered.powershellAvailable,
    comAvailable: discovered.comAvailable,
    objects: discovered.objects || [],
    bridgeVersion: COM_BRIDGE_VERSION,
    specVersion: CAPE_OPEN_SPEC_VERSION,
    supportedInterfaces: ['ICapeIdentification', 'ICapeThermoCompounds', 'ICapeThermoPropertyRoutine', 'ICapeThermoEquilibriumRoutine', 'ICapeUnit'],
    dispatch: 'Late-bound IDispatch via PowerShell 5.1 InvokeMember (COM binder)',
    notes: [
      'Interface members are invoked by name; exact interface support varies by vendor/DLL.',
      'Real COM automation runs in a persistent PowerShell child process; COM calls are synchronous.',
      'ChemFlow JSON-RPC methods are exposed through async adapter handleCapeOpenRpc().',
    ],
    ...(discovered.error ? { error: discovered.error } : {}),
  };
  if (!options.runner) _capabilityCache = { ...caps };
  return caps;
}

// ----------------------------------------------------------------------------
// 2. Registry discovery (HKLM / HKCU Software\Classes)
// ----------------------------------------------------------------------------

function buildDiscoveryScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$pattern = 'CAPE-?OPEN|DWSIM\\.CAPEOPEN'",
    "$roots = @(",
    "  @{ Path = 'HKLM:\\Software\\Classes'; Root = 'HKLM' },",
    "  @{ Path = 'HKCU:\\Software\\Classes'; Root = 'HKCU' }",
    ")",
    "$seen = @{}",
    "$out = New-Object System.Collections.ArrayList",
    "foreach ($r in $roots) {",
    "  if (-not (Test-Path $r.Path)) { continue }",
    "  try {",
    "    $keys = Get-ChildItem -Path $r.Path -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match $pattern }",
    "  } catch { continue }",
    "  foreach ($k in $keys) {",
    "    $progId = $k.PSChildName",
    "    if ($seen.ContainsKey($progId)) { continue }",
    "    $seen[$progId] = $true",
    "    $clsid = $null; $name = $progId; $kind = 'unknown'",
    "    $clsidKey = Join-Path $k.PSPath 'CLSID'",
    "    if (Test-Path $clsidKey) { try { $clsid = (Get-ItemProperty -Path $clsidKey -ErrorAction SilentlyContinue).'(default)' } catch {} }",
    "    $friendlyKey = Join-Path $k.PSPath ''",
    "    $friendly = $null; try { $friendly = (Get-ItemProperty -Path $friendlyKey -ErrorAction SilentlyContinue).'(default)' } catch {}",
    "    if ($friendly) { $name = [string]$friendly }",
    "    $low = ($progId + ' ' + $name).ToLowerInvariant()",
    "    if ($low -match 'property|thermo|pp|package') { $kind = 'thermo' }",
    "    elseif ($low -match 'unit|op|column|reactor|heater|flash|separator|mixer|pump|compressor|valve') { $kind = 'unit' }",
    "    [void]$out.Add([pscustomobject]@{ progId = $progId; name = $name; kind = $kind; clsid = $clsid; hive = $r.Root })",
    "  }",
    "}",
    "if ($out.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($out) -Compress -Depth 4 }",
  ].join('\n');
}

/** Pure parser for discovery script stdout; exported for tests. */
export function parseRegistryDiscoveryOutput(stdout) {
  const text = String(stdout ?? '').trim();
  if (!text) return [];
  // PowerShell may print warnings before JSON; take from first '[' or '{'
  let jsonText = text;
  const arrIdx = text.indexOf('[');
  const objIdx = text.indexOf('{');
  let start = -1;
  if (arrIdx >= 0 && objIdx >= 0) start = Math.min(arrIdx, objIdx);
  else start = Math.max(arrIdx, objIdx);
  if (start > 0) jsonText = text.slice(start);
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new ComCapeOpenError(`Failed to parse COM registry discovery JSON: ${err.message}`, { code: 'DISCOVERY_PARSE_ERROR' });
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .filter((r) => r && typeof r === 'object' && typeof r.progId === 'string' && r.progId.trim())
    .map((r) => ({
      progId: String(r.progId).trim(),
      name: String(r.name || r.progId).trim(),
      kind: String(r.kind || 'unknown').toLowerCase(),
      ...(r.clsid ? { clsid: String(r.clsid).trim() } : {}),
      ...(r.hive ? { hive: String(r.hive) } : {}),
    }));
}

/** Enumerate registered CAPE-OPEN COM ProgIDs. Never throws; returns empty on non-Windows/no-match. */
export async function listRegisteredCapeOpenCom(options = {}) {
  expectPlatform: {
    if (typeof options.runner === 'function') break expectPlatform;
    if (process.platform !== 'win32' && !options.force) {
      return { available: false, objects: [], error: `COM discovery requires Windows (current platform: ${process.platform})` };
    }
  }
  const script = buildDiscoveryScript();
  const timeoutMs = Math.max(500, numOr(options.timeoutMs, DEFAULT_DISCOVERY_TIMEOUT_MS));
  const psPath = options.powershellPath || 'powershell.exe';

  let stdout = '';
  let failure = null;
  try {
    if (typeof options.runner === 'function') {
      stdout = await options.runner({ method: 'discover', params: {}, script, timeoutMs });
    } else {
      stdout = await new Promise((resolve, reject) => {
        let settled = false;
        let out = '';
        let errOut = '';
        const child = spawn(psPath, ['-NoProfile', '-NonInteractive', '-Command', script], {
          windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        });
        const finish = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
        const timer = setTimeout(() => {
          try { child.kill(); } catch { /* ignore */ }
          finish(reject, new Error(`COM registry discovery timed out after ${timeoutMs} ms`));
        }, timeoutMs);
        child.stdout.on('data', (d) => { out += String(d); });
        child.stderr.on('data', (d) => { errOut += String(d); });
        child.on('error', (e) => finish(reject, e));
        child.on('close', (code) => {
          if (code === 0) finish(resolve, out);
          else finish(reject, new Error(errOut.trim() || `Discovery PowerShell exited with code ${code}`));
        });
      });
    }
  } catch (err) {
    failure = err?.message || String(err);
  }
  if (failure) return { available: true, objects: [], error: failure };
  try {
    const objects = parseRegistryDiscoveryOutput(stdout);
    return { available: true, objects, error: null };
  } catch (err) {
    return { available: true, objects: [], error: err?.message || String(err) };
  }
}

// ----------------------------------------------------------------------------
// 3. PowerShell session script (persistent child, JSON lines)
// ----------------------------------------------------------------------------

function buildSessionPreamble(progId, options = {}) {
  const kind = String(options.kind || 'auto').toLowerCase();
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
    `$script:ProgId = ${psQuote(progId)}`,
    `$script:Kind = ${psQuote(kind)}`,
    "$script:Obj = $null",
    "$script:Material = $null",
    "$script:Compounds = $null",
    "function Send-Line([hashtable]$obj) {",
    "  $text = $obj | ConvertTo-Json -Compress -Depth 12",
    "  [Console]::Out.WriteLine($text)",
    "  [Console]::Out.Flush()",
    "}",
    "function Get-Obj {",
    "  if ($null -eq $script:Obj) { throw \"No active COM object for '$($script:ProgId)'\" }",
    "  return $script:Obj",
    "}",
    "function Get-Compounds {",
    "  if ($null -ne $script:Compounds) { return @($script:Compounds) }",
    "  $o = Get-Obj",
    "  $names = @('GetCompoundList','Compounds','CompoundList','GetCompounds','ComponentList')",
    "  foreach ($n in $names) {",
    "    try {",
    "      $res = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, $null, $null, $null, $null)",
    "      if ($null -ne $res) { $script:Compounds = @($res | ForEach-Object { [string]$_ }); return @($script:Compounds) }",
    "    } catch {}",
    "  }",
    "  throw 'COM object exposes no compound list member (tried GetCompoundList/Compounds/CompoundList/GetCompounds/ComponentList)'",
    "}",
    "function Get-Material {",
    "  if ($null -eq $script:Material) { throw 'No active material object; call createMaterial first' }",
    "  return $script:Material",
    "}",
  ].join('\n');
}

/**
 * Build the PowerShell script executed by the persistent child.
 * Exported for tests to assert script shape without spawning.
 */
export function buildComSessionScript(progId, options = {}) {
  const body = String.raw`
function Invoke-Safe([scriptblock]$block, [string]$method) {
  try { & $block }
  catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    throw (New-Object System.Exception ("[{0}] {1}" -f $method, $e.Message))
  }
}

function Read-Arg($argsArr, [int]$idx, $default) {
  if ($null -ne $argsArr -and $argsArr.Length -gt $idx) { return $argsArr[$idx] }
  return $default
}

function Ensure-Instance {
  if ($null -ne $script:Obj) { return $script:Obj }
  $t = [Type]::GetTypeFromProgID($script:ProgId)
  if ($null -eq $t) { throw "ProgID '$($script:ProgId)' is not registered (Type.GetTypeFromProgID returned null)" }
  $script:Obj = [Activator]::CreateInstance($t)
  if ($null -eq $script:Obj) { throw "Activator.CreateInstance failed for '$($script:ProgId)'" }
  return $script:Obj
}

function Set-ComProp($obj, [string]$name, $value) {
  $obj.GetType().InvokeMember($name, 'SetProperty', $null, $obj, @($value), $null, $null, $null) | Out-Null
}

function Try-SetComProp($obj, [string[]]$names, $value) {
  foreach ($n in $names) {
    try { Set-ComProp $obj $n $value; return $true } catch {}
  }
  return $false
}

function Try-GetComProp($obj, [string[]]$names) {
  foreach ($n in $names) {
    try {
      $v = $obj.GetType().InvokeMember($n, 'GetProperty', $null, $obj, $null, $null, $null, $null)
      if ($null -ne $v) { return $v }
    } catch {}
  }
  return $null
}

function Init-Material {
  $o = Ensure-Instance
  $mat = $null
  foreach ($mn in @('GetMaterial','Material','CreateMaterial','CreateMaterialObject','GetMaterialObject')) {
    try {
      $v = $o.GetType().InvokeMember($mn, 'InvokeMethod', $null, $o, $null, $null, $null, $null)
      if ($null -ne $v) { $mat = $v; break }
    } catch {}
  }
  if ($null -eq $mat) { $mat = $o }  # thermo package itself may expose ICapeThermoMaterialObject
  return $mat
}

function Apply-MaterialParams($mat, $matParams) {
  if ($null -eq $matParams) { return }
  if ($null -ne $matParams.T_K) {
    [void](Try-SetComProp $mat @('Temperature','Temperature_K','T') ([double]$matParams.T_K))
  }
  if ($null -ne $matParams.P_Pa) {
    [void](Try-SetComProp $mat @('Pressure','Pressure_Pa','P') ([double]$matParams.P_Pa))
  }
  if ($null -ne $matParams.composition) {
    $comps = @(Get-Compounds)
    $arr = @()
    $vals = $matParams.composition
    if ($vals -is [System.Array] -or $vals -is [System.Collections.IEnumerable] -and -not ($vals -is [string])) {
      $arr = @($vals | ForEach-Object { [double]$_ })
    } else {
      foreach ($c in $comps) { $arr += [double]$vals.$c }
    }
    [void](Try-SetComProp $mat @('Composition','MoleFractions','OverallComposition') $arr)
  }
  if ($null -ne $matParams.moleFractions) {
    $comps = @(Get-Compounds)
    $arr = @()
    foreach ($c in $comps) { $arr += [double]$matParams.moleFractions.$c }
    [void](Try-SetComProp $mat @('Composition','MoleFractions','OverallComposition') $arr)
  }
  if ($null -ne $matParams.totalMolFlow_mol_s) {
    [void](Try-SetComProp $mat @('TotalFlow','MolarFlow','TotalMolFlow') ([double]$matParams.totalMolFlow_mol_s))
  }
}

function Handle-Request($req) {
  $id = $req.id
  $method = [string]$req.method
  $p = $req.params
  $result = $null
  try {
    switch ($method) {
      'ping' {
        $result = @{ pong = $true; pid = $PID; progId = $script:ProgId }
      }
      'close' {
        $script:Obj = $null; $script:Material = $null; $script:Compounds = $null
        [GC]::Collect(); [GC]::WaitForPendingFinalizers()
        $result = @{ closed = $true }
      }
      'identify' {
        $o = Ensure-Instance
        $name = Try-GetComProp $o @('ComponentName','Name','GetComponentName')
        $desc = Try-GetComProp $o @('ComponentDescription','Description','GetComponentDescription')
        $result = @{ componentName = [string]$name; componentDescription = [string]$desc }
      }
      'getCompounds' {
        $result = @{ compounds = @(Get-Compounds) }
      }
      'getCompoundConstant' {
        $o = Ensure-Instance
        $csts = @(Get-Compounds)
        $props = @($p.props); $ids = @($p.compIds)
        $out = @{}
        foreach ($pr in $props) {
          $vals = $null
          foreach ($n in @('GetCompoundConstant','GetConstant')) {
            try {
              $vals = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($pr, $ids), $null, $null, $null)
              if ($null -ne $vals) { break }
            } catch {}
          }
          $map = @{}
          if ($null -ne $vals) {
            if ($vals -is [System.Array] -or $vals -is [System.Collections.IEnumerable] -and -not ($vals -is [string])) {
              $i = 0; foreach ($v in $vals) { if ($i -lt $ids.Length) { $map[[string]$ids[$i]] = [double]$v }; $i++ }
            } else {
              foreach ($cid in $ids) { try { $map[[string]$cid] = [double]$vals.$cid } catch {} }
            }
          }
          $out[[string]$pr] = $map
        }
        $result = @{ values = $out }
      }
      'getTDependentProperty' {
        $o = Ensure-Instance
        $csts = @(Get-Compounds)
        $props = @($p.props); $ids = @($p.compIds); $T = [double]$p.T_K
        $out = @{}
        foreach ($pr in $props) {
          $vals = $null
          foreach ($n in @('GetTDependentProperty','GetTemperatureDependentProperty','CalcProp')) {
            try {
              $vals = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($pr, $T, $ids), $null, $null, $null)
              if ($null -ne $vals) { break }
            } catch {}
          }
          $map = @{}
          if ($null -ne $vals) {
            if ($vals -is [System.Array] -or $vals -is [System.Collections.IEnumerable] -and -not ($vals -is [string])) {
              $i = 0; foreach ($v in $vals) { if ($i -lt $ids.Length) { $map[[string]$ids[$i]] = [double]$v }; $i++ }
            } else {
              foreach ($cid in $ids) { try { $map[[string]$cid] = [double]$vals.$cid } catch {} }
            }
          }
          $out[[string]$pr] = $map
        }
        $result = @{ values = $out }
      }
      'calcSinglePhaseProp' {
        $o = Ensure-Instance
        $mat = $script:Material
        if ($null -eq $mat) {
          if ($null -ne $p.material) { $mat = Init-Material; $script:Material = $mat }
          else { throw 'No active material: call createMaterial with params.material first' }
        }
        if ($null -ne $p.material) { Apply-MaterialParams $mat $p.material }
        $props = @($p.props); $phase = [string]$p.phase
        $first = $props[0]
        $out = @{}
        # Best-effort: try ICapeThermoPropertyRoutine.CalcProp or similar; membership by name
        foreach ($pr in $props) {
          $val = $null
          foreach ($n in @('CalcProp','CalcSinglePhaseProp','GetProp')) {
            try {
              $val = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($pr, $phase), $null, $null, $null)
              if ($null -ne $val) { break }
            } catch {}
            try {
              $val = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($pr), $null, $null, $null)
              if ($null -ne $val) { break }
            } catch {}
          }
          if ($null -eq $val) {
            try {
              $val = $mat.GetType().InvokeMember('GetProp', 'InvokeMethod', $null, $mat, @($pr, $phase), $null, $null, $null)
            } catch {}
          }
          if ($null -eq $val) { throw "COM object exposed none of CalcProp/CalcSinglePhaseProp for '$pr' in phase '$phase'" }
          $out[[string]$pr] = $val
        }
        $result = @{ values = $out; phase = $phase }
      }
      'calcTwoPhaseProp' {
        $o = Ensure-Instance
        $mat = $script:Material; if ($null -eq $mat) { throw 'No active material: call materialSetProp first' }
        $props = @($p.props)
        $out = @{}
        foreach ($pr in $props) {
          $val = $null
          foreach ($n in @('CalcTwoPhaseProp','CalcProp','GetTwoPhaseProp')) {
            try {
              $val = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($pr), $null, $null, $null)
              if ($null -ne $val) { break }
            } catch {}
          }
          if ($null -eq $val) {
            try { $val = $mat.GetType().InvokeMember('GetTwoPhaseProp', 'InvokeMethod', $null, $mat, @($pr), $null, $null, $null) } catch {}
          }
          if ($null -eq $val) { throw "COM object exposed no two-phase property routine for '$pr'" }
          $out[[string]$pr] = $val
        }
        $result = @{ values = $out }
      }
      'calcEquilibrium' {
        $o = Ensure-Instance
        $mat = $script:Material; if ($null -eq $mat) { throw 'No active material: call materialSetProp first' }
        $flash = [string]$p.flashType
        $specs = $p.specs
        $done = $false; $val = $null
        foreach ($n in @('CalcEquilibrium','Equilibrium','Flash')) {
          try {
            $val = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, @($flash), $null, $null, $null)
            if ($null -ne $val) { $done = $true; break }
          } catch {}
        }
        if (-not $done) {
          try {
            $val = $mat.GetType().InvokeMember('CalcEquilibrium', 'InvokeMethod', $null, $mat, @($flash), $null, $null, $null)
            $done = ($null -ne $val)
          } catch {}
        }
        if (-not $done) { throw "COM object exposed no CalcEquilibrium/Equilibrium/Flash member for '$flash'" }
        $result = @{ flashType = $flash; value = $val }
      }
      'materialGetProp' {
        $mat = $script:Material
        if ($null -eq $mat) { throw 'No active material: call createMaterial first' }
        $propName = [string]$p.property
        $val = $null; $ok = $false
        foreach ($n in @('GetProp','GetProperty')) {
          try {
            $val = $mat.GetType().InvokeMember($n, 'InvokeMethod', $null, $mat, @($propName), $null, $null, $null)
            $ok = $true; break
          } catch {}
        }
        if (-not $ok) {
          $val = Try-GetComProp $mat @($propName, ($propName + '_K'), ($propName + '_Pa'))
          if ($null -ne $val) { $ok = $true }
        }
        if (-not $ok) { throw "Material object exposed no getter for property '$propName'" }
        $result = @{ property = $propName; value = $val }
      }
      'materialSetProp' {
        $mat = $script:Material
        if ($null -eq $mat) {
          $mat = Init-Material
          $script:Material = $mat
        }
        if ($null -ne $p.material) { Apply-MaterialParams $mat $p.material }
        if ($null -ne $p.property) {
          $propName = [string]$p.property
          $val = $p.value
          $ok = $false
          foreach ($n in @('SetProp','SetProperty')) {
            try {
              [void]$mat.GetType().InvokeMember($n, 'InvokeMethod', $null, $mat, @($propName, $val), $null, $null, $null)
              $ok = $true; break
            } catch {}
          }
          if (-not $ok) { $ok = (Try-SetComProp $mat @($propName) $val) }
          if (-not $ok) { throw "Material object exposed no setter for property '$propName'" }
        }
        $result = @{ set = $true }
      }
      'unitGetPorts' {
        $o = Ensure-Instance
        $ports = $null
        foreach ($n in @('GetPorts','Ports')) {
          try {
            $ports = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, $null, $null, $null, $null)
            if ($null -ne $ports) { break }
          } catch {}
        }
        if ($null -eq $ports) {
          try { $ports = $o.GetType().InvokeMember('Ports', 'GetProperty', $null, $o, $null, $null, $null, $null) } catch {}
        }
        if ($null -eq $ports) { throw 'COM object exposed no GetPorts/Ports member' }
        $portsArr = @()
        foreach ($pt in @($ports)) {
          $pname = [string](Try-GetComProp $pt @('Name','PortName'))
          $pdir = [string](Try-GetComProp $pt @('Direction','PortDirection','Type'))
          $portsArr += @{ name = $pname; direction = $pdir }
        }
        $result = @{ ports = $portsArr }
      }
      'unitGetParameters' {
        $o = Ensure-Instance
        $params = $null
        foreach ($n in @('GetParameters','Parameters','InputParameters')) {
          try {
            $params = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, $null, $null, $null, $null)
            if ($null -ne $params) { break }
          } catch {}
        }
        if ($null -eq $params) { throw 'COM object exposed no GetParameters/Parameters member' }
        $paramsArr = @()
        foreach ($pp in @($params)) {
          $paramsArr += @{ key = [string](Try-GetComProp $pp @('Name','Key')); value = (Try-GetComProp $pp @('Value')) }
        }
        $result = @{ parameters = $paramsArr }
      }
      'unitValidate' {
        $o = Ensure-Instance
        $val = $null
        try { $val = $o.GetType().InvokeMember('Validate', 'InvokeMethod', $null, $o, $null, $null, $null, $null) } catch {}
        $result = @{ valid = ($val -ne $false); value = $val }
      }
      'unitCalculate' {
        $o = Ensure-Instance
        $done = $false; $val = $null
        foreach ($n in @('Calculate','Calc','Solve')) {
          try {
            $val = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, $null, $null, $null, $null)
            $done = $true; break
          } catch {}
        }
        if (-not $done) { throw 'COM unit exposed no Calculate/Calc/Solve member' }
        $result = @{ calculated = $true; value = $val }
      }
      'unitProduceReport' {
        $o = Ensure-Instance
        $report = $null
        foreach ($n in @('ProduceReport','Report','GetReport')) {
          try {
            $report = $o.GetType().InvokeMember($n, 'InvokeMethod', $null, $o, $null, $null, $null, $null)
            if ($null -ne $report) { break }
          } catch {}
        }
        if ($null -eq $report) { throw 'COM unit exposed no ProduceReport/Report member' }
        $result = @{ report = [string]$report }
      }
      'invoke' {
        $o = Ensure-Instance
        $member = [string]$p.member
        $mode = [string]$p.mode
        if (-not $mode) { $mode = 'InvokeMethod' }
        $args = $null
        if ($p.args) { $args = @($p.args) }
        $val = $null
        switch ($mode) {
          'GetProperty' { $val = $o.GetType().InvokeMember($member, 'GetProperty', $null, $o, $null, $null, $null, $null) }
          'SetProperty' { $val = $o.GetType().InvokeMember($member, 'SetProperty', $null, $o, $args, $null, $null, $null) }
          default { $val = $o.GetType().InvokeMember($member, 'InvokeMethod', $null, $o, $args, $null, $null, $null) }
        }
        $result = @{ value = $val }
      }
      default {
        throw "Unknown COM session method '$method'"
      }
    }
    Send-Line @{ id = $id; ok = $true; result = $result }
  } catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    Send-Line @{ id = $id; ok = $false; error = @{ code = 'COM_RUNTIME_ERROR'; message = $e.Message; method = $method } }
  }
}
function Handle-Line([string]$line) {
  $line = $line.Trim()
  if (-not $line) { return }
  try {
    $req = $line | ConvertFrom-Json
  } catch {
    Send-Line @{ id = $null; ok = $false; error = @{ code = 'PARSE_ERROR'; message = 'Invalid JSON request line' } }
    return
  }
  Handle-Request $req
}
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim() -eq '') { continue }
  Handle-Line $line
}
`;
  return `${buildSessionPreamble(progId, options)}\n${body}`;
}

// ----------------------------------------------------------------------------
// 4. Session wrapper
// ----------------------------------------------------------------------------

export class ComCapeOpenSession {
  constructor(progId, options = {}) {
    if (typeof progId !== 'string' || !progId.trim()) {
      throw new ComCapeOpenError('progId must be a non-empty string', { code: 'INVALID_PARAMS' });
    }
    this.progId = progId.trim();
    this.kind = String(options.kind || 'auto').toLowerCase();
    this.timeoutMs = Math.max(100, numOr(options.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS));
    this.autoCreate = options.autoCreate !== false;
    this.powershellPath = options.powershellPath || 'powershell.exe';
    this._runner = typeof options.runner === 'function' ? options.runner : null;
    this._script = options.script || buildComSessionScript(this.progId, { kind: this.kind });
    this._child = null;
    this._scriptPath = null;
    this._buffer = '';
    this._nextId = 1;
    this._pending = new Map();
    this._closed = false;
    this._ready = null;
    this._stderr = '';
    this._lastError = null;
    this._createdAt = Date.now();
    this._closedAt = null;

    if (!this._runner) {
      this._startProcess();
    }
  }

  /** True if backed by a mock runner. */
  get isMock() {
    return Boolean(this._runner);
  }

  /** True if the real PowerShell child is currently alive. */
  get isAlive() {
    if (this._runner) return !this._closed;
    return Boolean(this._child && this._child.exitCode === null && !this._child.killed);
  }

  get pid() {
    return this._child ? this._child.pid : null;
  }

  get stderr() {
    return this._stderr;
  }

  _startProcess() {
    if (process.platform !== 'win32' && !this.powershellPath) {
      this._lastError = new ComCapeOpenError('COM CAPE-OPEN session requires Windows', { code: 'UNSUPPORTED_PLATFORM', progId: this.progId });
      throw this._lastError;
    }
    let child;
    try {
      // Script is written to a temp file and executed with -File; stdin stays free
      // for the JSON-line protocol.
      this._scriptPath = path.join(os.tmpdir(), `chemflow-com-session-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.ps1`);
      fs.writeFileSync(this._scriptPath, `\uFEFF${this._script}`, 'utf8');
      child = spawn(this.powershellPath, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this._scriptPath], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      this._lastError = new ComCapeOpenError(`Failed to spawn ${this.powershellPath}: ${err.message}`, {
        code: 'SPAWN_FAILED', progId: this.progId, cause: err,
      });
      throw this._lastError;
    }
    this._child = child;
    let resolveReady, rejectReady;
    this._ready = new Promise((res, rej) => { resolveReady = res; rejectReady = rej; });
    // avoid unhandled rejection when nobody awaits _ready before close
    this._ready.catch(() => {});

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { this._stderr += d; });

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try { msg = JSON.parse(trimmed); } catch {
        resolveReady?.({ ready: true, raw: trimmed });
        return;
      }
      if (msg.ready === true && msg.id === undefined) { resolveReady?.({ ready: true, pid: child.pid }); return; }
      if (msg.id !== undefined && msg.id !== null) {
        const entry = this._pending.get(msg.id);
        if (entry) {
          this._pending.delete(msg.id);
          clearTimeout(entry.timer);
          const timeout = entry.timer;
          if (msg.ok === true || (msg.ok === undefined && msg.error === undefined)) entry.resolve(msg.result);
          else {
            const errMsg = typeof msg.error === 'string'
              ? msg.error
              : (msg.error?.message || 'COM runner reported an error');
            entry.reject(new ComCapeOpenError(errMsg, {
              code: (msg.error && typeof msg.error === 'object' && msg.error.code) || 'COM_RUNTIME_ERROR',
              method: (msg.error && typeof msg.error === 'object' && msg.error.method) || entry.method,
              progId: this.progId,
              details: msg.error && typeof msg.error === 'object' ? msg.error : undefined,
            }));
          }
        }
        return;
      }
      resolveReady?.({ ready: true, raw: msg });
    };

    child.stdout.on('data', (chunk) => {
      this._buffer += chunk;
      let idx;
      while ((idx = this._buffer.indexOf('\n')) >= 0) {
        const line = this._buffer.slice(0, idx).replace(/\r$/, '');
        this._buffer = this._buffer.slice(idx + 1);
        handleLine(line);
      }
    });

    child.on('error', (err) => {
      this._lastError = new ComCapeOpenError(`PowerShell process error: ${err.message}`, {
        code: 'PROCESS_ERROR', progId: this.progId, cause: err,
      });
      rejectReady?.(this._lastError);
      this._rejectAllPending(this._lastError);
      this._closed = true;
      this._closedAt = Date.now();
    });

    child.on('exit', (code, signal) => {
      this._closed = true;
      this._closedAt = Date.now();
      const err = new ComCapeOpenError(
        `PowerShell COM session exited (code=${code}, signal=${signal})${this._stderr ? `: ${this._stderr.trim().slice(0, 500)}` : ''}`,
        { code: 'PROCESS_EXITED', progId: this.progId }
      );
      this._lastError = err;
      rejectReady?.(err);
      this._rejectAllPending(err);
      this._child = null;
      this._cleanupScriptFile();
    });

    try {
      // Script delivered via temp file (-File); stdin is reserved for JSON-line requests.
    } catch (err) {
      this._lastError = new ComCapeOpenError(`Failed to start session: ${err.message}`, {
        code: 'STDIN_WRITE_FAILED', progId: this.progId, cause: err,
      });
    }
  }

  _cleanupScriptFile() {
    if (this._scriptPath) {
      try { fs.unlinkSync(this._scriptPath); } catch { /* ignore */ }
      this._scriptPath = null;
    }
  }

  _rejectAllPending(err) {
    for (const [, entry] of this._pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this._pending.clear();
  }

  /** Send one JSON-line request; returns the mapped result or throws ComCapeOpenError. */
  async request(method, params = {}, options = {}) {
    if (this._closed) {
      throw new ComCapeOpenError(`COM session for "${this.progId}" is closed`, {
        code: 'SESSION_CLOSED', method, progId: this.progId,
      });
    }
    const id = options.id !== undefined ? options.id : this._nextId++;
    const timeoutMs = Math.max(50, numOr(options.timeoutMs, this.timeoutMs));
    const payload = { id, method, params: params ?? {} };

    if (this._runner) {
      let timer;
      try {
        const resp = await Promise.race([
          Promise.resolve().then(() => this._runner(payload, { timeoutMs, progId: this.progId })),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new ComCapeOpenError(
              `COM request "${method}" timed out after ${timeoutMs} ms (mock runner)`,
              { code: 'REQUEST_TIMEOUT', method, progId: this.progId }
            )), timeoutMs);
          }),
        ]);
        clearTimeout(timer);
        return normalizeRunnerResponse(resp, id, { method, progId: this.progId });
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof ComCapeOpenError) throw err;
        throw new ComCapeOpenError(err?.message || String(err), {
          code: 'RUNNER_ERROR', method, progId: this.progId, cause: err,
        });
      }
    }

    // Real child process path
    if (!this._child || this._child.exitCode !== null) {
      throw this._lastError || new ComCapeOpenError(`COM session for "${this.progId}" is not running`, {
        code: 'PROCESS_NOT_RUNNING', method, progId: this.progId,
      });
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, method, timer: null };
      entry.timer = setTimeout(() => {
        if (this._pending.has(id)) {
          this._pending.delete(id);
          reject(new ComCapeOpenError(
            `COM request "${method}" timed out after ${timeoutMs} ms`,
            { code: 'REQUEST_TIMEOUT', method, progId: this.progId }
          ));
        }
      }, timeoutMs);
      this._pending.set(id, entry);
      try {
        this._child.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        clearTimeout(entry.timer);
        this._pending.delete(id);
        reject(new ComCapeOpenError(`Failed to write COM request: ${err.message}`, {
          code: 'STDIN_WRITE_FAILED', method, progId: this.progId, cause: err,
        }));
      }
    });
  }

  // ---- high-level CAPE-OPEN helper calls ----

  async ping() {
    return this.request('ping');
  }

  async identify() {
    return this.request('identify');
  }

  async getComponentList() {
    const res = await this.request('getCompounds');
    return Array.isArray(res?.compounds) ? res.compounds : [];
  }

  async getCompoundConstant(props, compIds) {
    const p = normalizeProps(props, 'props');
    const ids = cleanCompounds(compIds);
    const res = await this.request('getCompoundConstant', { props: p, compIds: ids });
    return res?.values || {};
  }

  async getTDependentProperty(props, T_K, compIds) {
    const p = normalizeProps(props, 'props');
    const ids = cleanCompounds(compIds);
    const T = Number(T_K);
    if (!Number.isFinite(T) || T <= 0) throw new ComCapeOpenError(`Invalid temperature T_K: ${T_K}`, { code: 'INVALID_PARAMS' });
    const res = await this.request('getTDependentProperty', { props: p, T_K: T, compIds: ids });
    return res?.values || {};
  }

  async calcSinglePhaseProp(props, phase, material) {
    const p = normalizeProps(props, 'props');
    const ph = String(phase || 'liquid').trim().toLowerCase();
    const matParams = material && typeof material === 'object' ? material : {};
    const res = await this.request('calcSinglePhaseProp', { props: p, phase: ph, material: matParams });
    return res?.values || {};
  }

  async calcTwoPhaseProp(props, material) {
    const p = normalizeProps(props, 'props');
    const res = await this.request('calcTwoPhaseProp', { props: p, material: material && typeof material === 'object' ? material : {} });
    return res?.values || {};
  }

  async calcEquilibrium(flashType, specs = {}, material = {}) {
    const ft = String(flashType || 'TP').trim();
    const res = await this.request('calcEquilibrium', { flashType: ft, specs, material });
    return res;
  }

  async materialSetProps(material = {}) {
    return this.request('materialSetProp', { material });
  }

  async materialGetProp(property) {
    const prop = String(property || '').trim();
    if (!prop) throw new ComCapeOpenError('property name is required', { code: 'INVALID_PARAMS' });
    const res = await this.request('materialGetProp', { property: prop });
    return res?.value;
  }

  async unitGetPorts() {
    const res = await this.request('unitGetPorts', {});
    return Array.isArray(res?.ports) ? res.ports : [];
  }

  async unitGetParameters() {
    const res = await this.request('unitGetParameters', {});
    return Array.isArray(res?.parameters) ? res.parameters : [];
  }

  async unitValidate() {
    return this.request('unitValidate', {});
  }

  async unitCalculate() {
    return this.request('unitCalculate', {});
  }

  async unitProduceReport() {
    const res = await this.request('unitProduceReport', {});
    return res?.report ?? '';
  }

  /** Raw IDispatch helper: mode = InvokeMethod | GetProperty | SetProperty. */
  async invoke(member, args = [], mode = 'InvokeMethod') {
    const res = await this.request('invoke', { member: String(member), args: Array.isArray(args) ? args : [args], mode });
    return res?.value;
  }

  /** Gracefully terminate child process and reject pending requests. Safe to call multiple times. */
  async close(options = {}) {
    if (this._closed && !this._child) return { closed: true, alreadyClosed: true };
    this._closed = true;
    this._closedAt = Date.now();
    const err = new ComCapeOpenError(`COM session for "${this.progId}" was closed`, {
      code: 'SESSION_CLOSED', progId: this.progId,
    });
    this._rejectAllPending(err);

    const child = this._child;
    if (!child || child.exitCode !== null) {
      this._child = null;
      this._cleanupScriptFile();
      return { closed: true };
    }
    const waitMs = Math.max(50, numOr(options.timeoutMs, 1500));
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this._child = null;
        this._cleanupScriptFile();
        resolve({ closed: true, pid: child.pid });
      };
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { try { child.kill(); } catch { /* ignore */ } }
        // give OS a brief moment then resolve regardless
        setTimeout(finish, 100);
      }, waitMs);
      child.once('close', () => finish());
      try {
        // send a close command so COM refs are released before EOF
        if (child.stdin && child.stdin.writable) {
          child.stdin.write(`${JSON.stringify({ id: 0, method: 'close', params: {} })}\n`);
          child.stdin.end();
        } else {
          child.kill();
        }
      } catch {
        try { child.kill(); } catch { /* ignore */ }
      }
    });
  }
}

/** Create a COM CAPE-OPEN session (thermo package or unit operation auto-detected). */
export async function createComCapeOpenSession(progId, options = {}) {
  const session = new ComCapeOpenSession(progId, options);
  if (options.autoPing !== false && !session.isMock) {
    // ensure PowerShell actually came up; reject early with informative error
    try {
      await Promise.race([
        session.ping(),
        new Promise((_, rej) => setTimeout(() => rej(new ComCapeOpenError('COM session startup timed out', { code: 'STARTUP_TIMEOUT', progId })), Math.max(500, options.startupTimeoutMs || 8000))),
      ]);
    } catch (err) {
      await session.close();
      throw err instanceof ComCapeOpenError ? err : new ComCapeOpenError(err?.message || String(err), { code: 'STARTUP_FAILED', progId });
    }
  }
  return session;
}

export async function createComThermoPackage(progId, options = {}) {
  return createComCapeOpenSession(progId, { ...options, kind: 'thermo' });
}

export async function createComUnitOperation(progId, options = {}) {
  return createComCapeOpenSession(progId, { ...options, kind: 'unit' });
}

// ----------------------------------------------------------------------------
// 5. Mapping helpers
// ----------------------------------------------------------------------------

/**
 * Map raw COM thermo results ({ pressure?, temperature?, enthalpy?, density?, composition?, ... })
 * into a CapeThermoMaterialObject-compatible plain object (and optionally a real instance).
 * Unknown compounds fall back to being stored as a plain snapshot when materialObject is not used.
 */
export function mapComThermoResultToMaterial(result = {}, options = {}) {
  const compounds = Array.isArray(options.compounds)
    ? options.compounds
    : (Array.isArray(result.compounds) ? result.compounds : Object.keys(result.composition || result.moleFractions || {}));
  const composition = result.composition || result.moleFractions || result.z || {};
  const state = {
    T_K: numOr(result.T_K ?? result.temperature, options.T_K ?? 298.15),
    P_Pa: numOr(result.P_Pa ?? result.pressure, options.P_Pa ?? 101325),
    compounds,
    moleFractions: composition,
    totalMolFlow_mol_s: numOr(result.totalMolFlow_mol_s ?? result.totalFlow, 1),
  };
  if (options.materialObject !== true) {
    return {
      T_K: state.T_K,
      P_Pa: state.P_Pa,
      compounds: [...compounds],
      moleFractions: { ...composition },
      totalMolFlow_mol_s: state.totalMolFlow_mol_s,
    };
  }
  try {
    return new CapeThermoMaterialObject(state);
  } catch {
    // Unknown compound names (e.g. from third-party COM package): still return snapshot
    return {
      T_K: state.T_K,
      P_Pa: state.P_Pa,
      compounds: [...compounds],
      moleFractions: { ...composition },
      totalMolFlow_mol_s: state.totalMolFlow_mol_s,
    };
  }
}

/** Map raw COM unit output into a Calc-result-like shape compatible with CapeUnitOperation.Calculate returns. */
export function mapComUnitResult(result = {}, options = {}) {
  const unitType = options.unitType || result.unitType || 'comUnit';
  const outletsIn = result.outlets || result.products || {};
  const outlets = {};
  for (const [port, state] of Object.entries(outletsIn)) {
    outlets[port] = mapComThermoResultToMaterial(state, { compounds: state.compounds });
  }
  return {
    valid: result.valid !== false,
    converged: result.converged !== false,
    unitType,
    outlets,
    duty_kW: numOr(result.duty_kW ?? result.duty, 0),
    power_kW: numOr(result.power_kW ?? result.power, 0),
    report: result.report || (result.valid === false ? 'COM unit validation failed' : 'COM unit calculated'),
    errors: Array.isArray(result.errors) ? result.errors : [],
  };
}

/**
 * Convert COM session outputs into JSON-RPC CAPE-OPEN response objects (result only,
 * caller wraps in { jsonrpc: '2.0', id, result }).
 */
export function mapComResultToRpcShape(method, result, material = null) {
  switch (method) {
    case 'ICapeIdentification.GetComponentName':
      return { name: result.componentName ?? result.name ?? '', clsid: result.clsid || null };
    case 'ICapeIdentification.GetComponentDescription':
      return { description: result.componentDescription ?? result.description ?? '', clsid: result.clsid || null };
    case 'ICapeThermo.GetCompoundList':
      return { package: result.package || 'COM', compounds: Array.isArray(result.compounds) ? result.compounds : [] };
    case 'ICapeThermo.GetCompoundConstant':
    case 'ICapeThermo.GetTDependentProperty':
    case 'ICapeThermo.CalcSinglePhaseProp':
    case 'ICapeThermo.CalcTwoPhaseProp': {
      const values = result.values || result;
      if (material) {
        return { values, material: mapComThermoResultToMaterial(material, { materialObject: false }) };
      }
      return { values };
    }
    case 'ICapeThermo.CalcEquilibrium':
      return {
        flashType: result.flashType || 'TP',
        converged: result.converged !== false,
        vaporFraction: numOr(result.vaporFraction, 0),
        T_K: numOr(result.T_K, 298.15),
        P_Pa: numOr(result.P_Pa, 101325),
        ...(result.x ? { x: result.x } : {}),
        ...(result.y ? { y: result.y } : {}),
        ...(result.K ? { K: result.K } : {}),
      };
    case 'ICapeUnit.GetPorts':
      return { unitType: result.unitType || 'com', ports: Array.isArray(result.ports) ? result.ports : [] };
    case 'ICapeUnit.GetParameters':
      return { unitType: result.unitType || 'com', parameters: result.parameters || {} };
    case 'ICapeUnit.Validate':
      return { valid: result.valid !== false, errors: result.errors || [], warnings: result.warnings || [] };
    case 'ICapeUnit.Calculate':
      return mapComUnitResult(result, { unitType: result.unitType || 'com' });
    case 'ICapeUnit.ProduceReport':
      return { unitType: result.unitType || 'com', report: String(result.report ?? '') };
    default:
      return result;
  }
}

// ----------------------------------------------------------------------------
// 6. Registry integration (async adapter; preserves CapeOpenRegistry behavior)
// ----------------------------------------------------------------------------

/** Ensure a CapeOpenRegistry has the additive COM slots. */
function ensureComSlots(registry) {
  if (!registry || typeof registry !== 'object') {
    throw new ComCapeOpenError('A CapeOpenRegistry instance is required', { code: 'INVALID_PARAMS' });
  }
  if (!(registry.comPackages instanceof Map)) registry.comPackages = new Map();
  if (!(registry.comUnits instanceof Map)) registry.comUnits = new Map();
  if (typeof registry.registerComPackage !== 'function') {
    registry.registerComPackage = function registerComPackage(entry) {
      if (!entry || typeof entry !== 'object' || !entry.progId) {
        throw new ComCapeOpenError('COM package entry requires { id?, progId }', { code: 'INVALID_PARAMS' });
      }
      const id = String(entry.id || entry.progId);
      const record = {
        id,
        progId: String(entry.progId),
        name: String(entry.name || id),
        kind: String(entry.kind || 'thermo'),
        description: String(entry.description || `COM CAPE-OPEN package ${id} (${entry.progId})`),
        version: String(entry.version || '1.0.0'),
        clsid: entry.clsid || null,
        metadata: entry.metadata || {},
        registeredAt: new Date().toISOString(),
      };
      this.comPackages.set(id, record);
      return { ...record };
    };
  }
  if (typeof registry.unregisterComPackage !== 'function') {
    registry.unregisterComPackage = function unregisterComPackage(id) {
      return this.comPackages.delete(String(id || '').trim());
    };
  }
  if (typeof registry.listComPackages !== 'function') {
    registry.listComPackages = function listComPackages() {
      return Array.from(this.comPackages.values()).map((r) => ({ ...r }));
    };
  }
}

/**
 * Adapter exposing the same call shapes as CapeOpenRegistry's JSON-RPC handler,
 * but async because COM calls cross the PowerShell child boundary.
 */
export function createComCapeOpenRegistryAdapter(registry, options = {}) {
  const reg = registry || new CapeOpenRegistry();
  ensureComSlots(reg);
  const sessionOptions = options.sessionOptions || options;
  const cache = options.sessionCache || new Map();

  async function getSession(progId) {
    if (cache.has(progId)) {
      const s = cache.get(progId);
      if (s && !s._closed) return s;
      cache.delete(progId);
    }
    const session = await createComCapeOpenSession(progId, sessionOptions);
    cache.set(progId, session);
    return session;
  }

  function resolveCom(id) {
    const key = String(id || '').trim();
    if (reg.comPackages?.has(key)) return reg.comPackages.get(key);
    for (const rec of reg.comPackages?.values() || []) {
      if (rec.progId === key || rec.name === key || (rec.clsid && rec.clsid === key)) return rec;
    }
    return null;
  }

  async function handleCapeOpenRpc(request) {
    let req = request;
    if (typeof request === 'string') {
      try { req = JSON.parse(request); } catch {
        return { jsonrpc: '2.0', id: null, error: { code: CAPE_OPEN_JSONRPC_ERRORS.PARSE_ERROR, message: 'Parse error: invalid JSON' } };
      }
    }
    if (!req || typeof req !== 'object' || Array.isArray(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string' || !req.method.trim()) {
      return {
        jsonrpc: '2.0',
        id: req && typeof req === 'object' && !Array.isArray(req) && req.id !== undefined ? req.id : null,
        error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_REQUEST, message: 'Invalid Request' },
      };
    }
    const id = req.id !== undefined ? req.id : null;
    const method = req.method.trim();
    const params = req.params ?? {};
    if (!CAPE_OPEN_RPC_METHODS.includes(method)) {
      return { jsonrpc: '2.0', id, error: { code: CAPE_OPEN_JSONRPC_ERRORS.METHOD_NOT_FOUND, message: `Method not found: ${method}` } };
    }
    if (params !== null && (typeof params !== 'object' || Array.isArray(params))) {
      return { jsonrpc: '2.0', id, error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, message: 'Invalid params: expected object' } };
    }
    const comId = params.progId || params.package || params.comPackage || params.id;
    // Route to COM only when explicitly referencing a registered COM package/progId
    const isComRequest = params.useCom === true || (comId && resolveCom(comId));
    const comRecord = isComRequest ? resolveCom(comId) : null;
    if (!isComRequest) {
      return reg.handleCapeOpenRpc(req);
    }
    if (!comRecord && !params.progId) {
      return { jsonrpc: '2.0', id, error: { code: CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS, message: `Unknown COM CAPE-OPEN package "${comId}"` } };
    }
    const progId = comRecord ? comRecord.progId : String(params.progId).trim();
    try {
      const session = await getSession(progId);
      let result;
      switch (method) {
        case 'cape.manifest': {
          const m = reg.createCapeOpenManifest(params.format === 'xml' ? 'xml' : 'json');
          const comList = reg.listComPackages();
          if (params.format === 'xml') { result = { format: 'xml', xml: m }; break; }
          result = { ...m, comPackages: comList };
          break;
        }
        case 'ICapeIdentification.GetComponentName': {
          const r = await session.identify();
          result = mapComResultToRpcShape(method, r);
          break;
        }
        case 'ICapeIdentification.GetComponentDescription': {
          const r = await session.identify();
          result = mapComResultToRpcShape(method, r);
          break;
        }
        case 'ICapeThermo.GetCompoundList': {
          const compounds = await session.getComponentList();
          result = mapComResultToRpcShape(method, { package: progId, compounds });
          break;
        }
        case 'ICapeThermo.GetCompoundConstant': {
          const compounds = await session.getComponentList();
          const values = await session.getCompoundConstant(params.props, params.compIds || params.compounds || compounds);
          result = mapComResultToRpcShape(method, { values });
          break;
        }
        case 'ICapeThermo.GetTDependentProperty': {
          const compounds = await session.getComponentList();
          const values = await session.getTDependentProperty(params.props, params.T_K ?? params.temperature, params.compIds || params.compounds || compounds);
          result = mapComResultToRpcShape(method, { values });
          break;
        }
        case 'ICapeThermo.CalcSinglePhaseProp': {
          const material = params.material || {
            T_K: params.T_K ?? params.temperature, P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition, compounds: params.compounds,
          };
          const values = await session.calcSinglePhaseProp(params.props, params.phase || 'liquid', material);
          result = mapComResultToRpcShape(method, { values }, material);
          break;
        }
        case 'ICapeThermo.CalcTwoPhaseProp': {
          const material = params.material || {
            T_K: params.T_K ?? params.temperature, P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition, compounds: params.compounds,
          };
          const values = await session.calcTwoPhaseProp(params.props, material);
          result = mapComResultToRpcShape(method, { values }, material);
          break;
        }
        case 'ICapeThermo.CalcEquilibrium': {
          const material = params.material || {
            T_K: params.T_K ?? params.temperature, P_Pa: params.P_Pa ?? params.pressure,
            moleFractions: params.moleFractions ?? params.composition, compounds: params.compounds,
          };
          const r = await session.calcEquilibrium(params.flashType || 'TP', params.specs || {}, material);
          result = mapComResultToRpcShape(method, r);
          break;
        }
        case 'ICapeUnit.GetPorts': {
          const ports = await session.unitGetPorts();
          result = mapComResultToRpcShape(method, { unitType: progId, ports });
          break;
        }
        case 'ICapeUnit.GetParameters': {
          const list = await session.unitGetParameters();
          const parameters = Array.isArray(list) ? Object.fromEntries(list.map((p) => [p.key, p.value])) : (list || {});
          result = mapComResultToRpcShape(method, { unitType: progId, parameters });
          break;
        }
        case 'ICapeUnit.Validate': {
          const v = await session.unitValidate();
          result = mapComResultToRpcShape(method, { valid: v?.valid !== false, errors: [], warnings: [] });
          break;
        }
        case 'ICapeUnit.Calculate': {
          const c = await session.unitCalculate();
          result = mapComResultToRpcShape(method, { unitType: progId, calculated: true, ...(c && typeof c === 'object' ? c : {}) });
          break;
        }
        case 'ICapeUnit.ProduceReport': {
          const report = await session.unitProduceReport();
          result = mapComResultToRpcShape(method, { unitType: progId, report });
          break;
        }
      }
      return { jsonrpc: '2.0', id, result };
    } catch (err) {
      const code = err instanceof ComCapeOpenError && err.code === 'INVALID_PARAMS'
        ? CAPE_OPEN_JSONRPC_ERRORS.INVALID_PARAMS
        : CAPE_OPEN_COM_INTERNAL_ERROR;
      return {
        jsonrpc: '2.0',
        id,
        error: { code, message: err?.message || 'COM CAPE-OPEN error', data: { progId, comError: err?.code || 'COM_ERROR' } },
      };
    }
  }

  async function listComCapabilities() {
    return {
      packages: reg.listComPackages(),
      sessions: Array.from(cache.keys()),
      objects: options.objects || [],
    };
  }

  async function closeAll() {
    const results = [];
    for (const [progId, session] of cache.entries()) {
      try { results.push({ progId, ...(await session.close()) }); } catch (err) { results.push({ progId, error: err?.message || String(err) }); }
      cache.delete(progId);
    }
    return results;
  }

  return {
    registry: reg,
    handleCapeOpenRpc,
    listComCapabilities,
    closeAll,
    getSession,
    listComPackages: () => reg.listComPackages(),
    createComCapeOpenManifest: (format = 'json', manifestParams = {}) => handleCapeOpenRpc({ jsonrpc: '2.0', id: Date.now(), method: 'cape.manifest', params: { format, ...manifestParams } }),
  };
}

/**
 * Register a COM CAPE-OPEN package/unit into an existing CapeOpenRegistry.
 * Returns the adapter exposing async handleCapeOpenRpc with all 14 CAPE-OPEN methods.
 * Does not mutate existing sync registry JSON-RPC behavior or manifest arrays.
 */
export function registerComPackageInRegistry(registry, progId, options = {}) {
  const target = registry || new CapeOpenRegistry();
  ensureComSlots(target);
  const entry = target.registerComPackage({
    id: options.id || progId,
    progId,
    name: options.name,
    kind: options.kind || 'thermo',
    description: options.description,
    version: options.version,
    clsid: options.clsid,
    metadata: options.metadata || {},
  });
  const baseAdapter = createComCapeOpenRegistryAdapter(target, options);
  baseAdapter.entry = entry;
  return baseAdapter;
}

export default {
  COM_BRIDGE_VERSION,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_DETECT_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  CAPE_OPEN_COM_INTERNAL_ERROR,
  DWSIM_CAPEOPEN_PROGID_HINTS,
  COM_SESSION_METHODS,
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
};
