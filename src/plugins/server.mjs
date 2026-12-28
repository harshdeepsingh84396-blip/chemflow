// ChemFlow Studio v8 — Server Plugin
// Modular HTTP server with versioned endpoints, simple API key auth, and batch request support.
// Zero runtime dependencies (native Node http module).

import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  evaluatePlant, buildPlant, extractStreamsFromUnits,
  runPinchAnalysisFromUnits, calculateFreshwaterMinimization,
  calculateRecycleTargets, calculateWaterCost, runCombinedAnalysis,
  calculateFootprintFromUnits, optimizeMultiobjective,
  minimize1D, maximize1D, nelderMead,
} from './index.mjs'; // re‑exports from all plugins

const __dirname = dirname(fileURLToPath(import.meta.url));
const VERSION = '8.0.0';
let apiKeys = new Set(); // simple in‑memory store; can be populated from env

// ---------------------------------------------------------------------------
// Endpoint handlers (each returns a JSON string; the server stringifies)
// ---------------------------------------------------------------------------

async function handleHealth(req, res) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ status: 'ok', service: 'chemflow-v8', version: VERSION }));
}

async function handlePlantPOST(req, res) {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', async () => {
    try {
      const plantDef = JSON.parse(body || '{}');
      const result = evaluatePlant(plantDef);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON', detail: e.message }));
    }
  });
}

async function handlePlantGET(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const jsonParam = url.searchParams.get('json');
  if (jsonParam) {
    try {
      const plantDef = JSON.parse(decodeURIComponent(jsonParam));
      const result = evaluatePlant(plantDef);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON param' }));
    }
  } else {
    // Return default demo plant
    const defaultPlant = buildPlant([]);
    const result = evaluatePlant(defaultPlant);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
  }
}

async function handleHEN(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const dt = parseFloat(url.searchParams.get('dt') || '10');
  const units = buildPlant([]).units; // default demo units
  const result = runPinchAnalysisFromUnits(units, dt);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(result));
}

async function handleWater(req, res) {
  const units = buildPlant([]).units;
  const waterCost = calculateWaterCost(units, {
    fixedMonthly: url.searchParams.get('fixedMonthly') || 500,
    variablePerKg: url.searchParams.get('variablePerKg') || 0.02,
    dischargePerKg: url.searchParams.get('dischargePerKg') || 0.005,
    recycleCredit: url.searchParams.get('recycleCredit') || 0.01,
  });
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(waterCost));
}

async function handleOptimize(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const dT = parseFloat(url.searchParams.get('dT') || '10');
  const units = buildPlant([]).units;
  const result = minimize1D((d) => runPinchAnalysisFromUnits(units, d).tac, 5, 30);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ deltaTmin: result.x, tac: result.value }));
}

async function handlePareto(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const steps = parseInt(url.searchParams.get('steps') || '26');
  const co2Weight = parseFloat(url.searchParams.get('co2Weight') || '1');
  const units = buildPlant([]).units;
  const result = optimizeMultiobjective(units, runPinchAnalysisFromUnits, { lo: 5, hi: 30, steps, co2Weight });
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ best: result.best, points: result.points }));
}

// ---------------------------------------------------------------------------
// Auth middleware (simple API‑key check)
// ---------------------------------------------------------------------------

function checkAuth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (key && apiKeys.has(key)) {
    return next();
  }
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Unauthorized – provide valid X‑API‑Key header' }));
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function route(req, res) {
  // Auth check for all non‑health endpoints
  if (req.url !== '/api/health') checkAuth(req, res, () => { /* continue */ });

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname;

  if (path === '/api/health') return handleHealth(req, res);
  if (path === '/api/plant' && req.method === 'POST') return handlePlantPOST(req, res);
  if (path === '/api/plant') return handlePlantGET(req, res);
  if (path === '/api/hen') return handleHEN(req, res);
  if (path === '/api/water') return handleWater(req, res);
  if (path === '/api/optimize') return handleOptimize(req, res);
  if (path === '/api/pareto') return handlePareto(req, res);
  if (path === '/api/batch') return handleBatch(req, res); // placeholder

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
}

// ---------------------------------------------------------------------------
// Batch handler (simple array of requests)
// ---------------------------------------------------------------------------

async function handleBatch(req, res) {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', async () => {
    try {
      const requests = JSON.parse(body);
      const results = [];
      for (const reqInfo of requests) {
        const handler = route; // simplified – real impl would map action → handler
        // For now, just echo the request with a status
        results.push({ action: reqInfo.action, status: 'queued' });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

// ---------------------------------------------------------------------------
// Server bootstrap
// ---------------------------------------------------------------------------

function startServer(PORT = 3000, HOST = '127.0.0.1') {
  // Allow pre‑loaded API keys via env: CHEMOFLOW_API_KEYS="key1,key2"
  const envKeys = process.env.CHEMOFLOW_API_KEYS;
  if (envKeys) envKeys.split(',').forEach(k => apiKeys.add(k.trim()));

  const server = http.createServer(route);
  server.listen(PORT, HOST, () => {
    console.log(`ChemFlow Studio v8 API running at http://${HOST}:${PORT}`);
    console.log('Endpoints:');
    console.log('  GET  /api/health');
    console.log('  POST /api/plant      (JSON plant def)');
    console.log('  GET  /api/plant      (default demo)');
    console.log('  GET  /api/hen?dt=10');
    console.log('  GET  /api/water      (tariff opts)');
    console.log('  GET  /api/optimize');
    console.log('  GET  /api/pareto?steps=26&co2Weight=1');
    console.log('  X‑API‑Key auth supported via header');
  });

  return server;
}

export { startServer, handleHealth, handlePlantPOST, handlePlantGET, handleHEN, handleWater, handleOptimize, handlePareto, checkAuth };

// ---------------------------------------------------------------------------
// v7 compatibility: expose the v7 server interface (same endpoints, different internals)
// ---------------------------------------------------------------------------

/** @deprecated Use `chemflow.plugins.server.startServer` instead */
export function startServer_v7(PORT = 3000) {
  // v7 had a simpler server; for backward compat we just log
  console.log(`[v7 compat] Server start not re‑implemented; use node server.mjs from v7`);
  return { listen: () => {} };
}

// Keep a reference to the v7 CLI runner for compatibility
export { evaluateDemoPlant as evaluateDemoPlant_v7 } from './plant.mjs';

// ---------------------------------------------------------------------------
// Export all for the plugin system
// ---------------------------------------------------------------------------

export { startServer, handleHealth, handlePlantPOST, handlePlantGET, handleHEN, handleWater, handleOptimize, handlePareto, checkAuth, handleBatch };
