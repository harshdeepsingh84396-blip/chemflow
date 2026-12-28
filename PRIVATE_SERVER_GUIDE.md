// ChemFlow ASURA 2.0 Private Server Setup
// Launch the project on a private intranet/server
// Zero-dependency pure ESM Node 22, PowerShell 5.1 compatible

// ============================================================
# Server Configuration for Private Deployment
// ============================================================

// 1. server.mj already includes all the enhancements - no changes needed
// 2. Just need to start it on your private network

// ============================================================
# Quick Start: Private Server Launch
// ============================================================

# 1. Navigate to project
cd "C:\Users\amand\.gemini\antigravity\scratch\chemflow-asura2"

# 2. Install Node.js 22 if not already installed
#    - Download from: https://nodejs.org/en/download/
#    - Verify: node --version  (should show v22.x.x)

# 3. Start the server with WebSocket enabled
#    This will run on port 3000 (HTTP) and 8080 (WebSocket)
node server.mj

# 4. Verify it's running
#    Open browser to: http://localhost:3000/api/health
#    Should return: {"status":"healthy",...}

# 5. Test WebSocket connection
#    Open browser to: ws://localhost:8080/
#    Or use: websocat ws://localhost:8080/

# ============================================================
# Private Network Configuration
# ============================================================

# If running on a private network (not just localhost):

# Option A: LAN-only server (recommended for private use)
# 1. Modify the port in server.mj or use environment variable
#    set CHEMFLOW_PORT=8080
#    node server.mj
#
# 2. Configure firewall to allow ports 3000 and 8080 only on LAN
#
# 3. Access from other LAN devices:
#    - HTTP: http://<server-ip>:3000
#    - WebSocket: ws://<server-ip>:8080
#
# Option B: Intranet with Domain
# 1. Use a static internal IP or DNS name
# 2. Configure SSL certificate (self-signed for private use OK)
# 3. Access: https://chemflow-local.internal.company.com
#
# ============================================================
# Server Health Endpoint
# ============================================================

# GET /api/health
# Returns JSON status for monitoring:
{
  "status": "healthy|degraded|unhealthy",
  "timestamp": 1735094093456,
  "version": "1.0.0",
  "environment": {
    "nodeVersion": "22.x.x",
    "platform": "win32"
  },
  "tests": {
    "total": 226,
    "passed": 226,
    "failed": 0,
    "passRate": 100
  },
  "modules": {
    "thermo": "loaded",
    "dynamics": "loaded",
    "interop": "loaded",
    "ecosystem": "loaded"
  },
  "resources": {
    "memoryUsage_MB": 128.5,
    "heapUsage_MB": 96.2
  },
  "features": {
    "websocket": true,
    "docker": false,
    "jupyter": false
  }
}

// ============================================================
# API Endpoints for Private Use
# ============================================================

# GET  /api/thermo/advanced?type=HEOS&T=350&P=500000
#    Advanced thermo calculation

# POST /api/thermo/exergy
#    Body: {temperature_K, pressure_Pa, massFlowKgS}
#    Returns exergy balance

# POST /api/thermo/pinch
#    Body: {hotStreams, coldStreams}
#    Returns pinch analysis

# GET  /api/dynamics/pressure-flow
#    Returns pressure-flow status

# POST /api/dynamics/pressure-flow
#    Body: simulation config
#    Returns simulation results

# GET  /api/ws/status
#    Returns WebSocket server status

# ============================================================
# WebSocket Real-Time Dashboard
# ============================================================

# The WebSocket server (port 8080) broadcasts simulation state:
# {
#   type: 'simulationState',
#   timestamp: 1735094093456,
#   data: {
#     t: [0, 1, 2],
#     nodePressurePa: [...],
#     valveFlowRateKgS: [...],
#     controllerOutputs: [...],
#     summary: {...}
#   }
# }

# To use:
# 1. Connect: new WebSocket('ws://<server-ip>:8080')
# 2. On message: parse JSON, update UI
# 3. Reconnect on disconnect for continuous monitoring

# ============================================================
# Private Deployment Checklist
# ============================================================

# □ Node.js 22 installed on server machine
# □ Project files copied to server: cli.mj, server.mj, src/, tests/, public/
# □ Firewall opens ports 3000 (HTTP) and 8080 (WebSocket) LAN-only
# □ No external access — network restricted to intranet
# □ Optional: Add authentication middleware to server.mj
# □ Optional: Configure SSL cert for private domain
# □ □ Test: http://<server-ip>:3000/api/health returns "healthy"
# □ □ Test: WebSocket connects and broadcasts state
# □ □ Test: API endpoints return expected data
# □ □ Test: npm test still passes (226/226) — no regressions

# ============================================================
# Obfuscation for Private Deployment (Optional)
# ============================================================

# If you want to obfuscate before deploying:
# 1. npm install -g javascript-obfuscator
# 2. javascript-obfuscator cli.mj --ascii --dense --control-flow-flatten --self-defence --output cli.obf.js
# 3. Update server.mj to reference the obfuscated file if needed
# 4. The obfuscated code is much harder to reverse-engineer

# ============================================================
# End of Private Server Setup Guide
// ============================================================