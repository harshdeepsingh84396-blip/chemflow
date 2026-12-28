// Pyodide Python Bridge for client-side scientific computing
// Exposes window.ChemFlowPyodide (and ESM/CommonJS export guard when running under Node)
// with lazy CDN loading for Pyodide, pure JS fallbacks for Shomate-Cp and NRTL,
// and graceful offline/Node fallback behavior.

(function (root, factory) {
  if (typeof define === "function" && define.amd) {
    // AMD registration
    define([], factory);
  } else if (typeof exports === "object") {
    // CommonJS/Node.js export (redirected to window.ChemFlowPyodide in browser)
    module.exports = factory();
    // Also set global in Node for consistency
    if (typeof window !== "undefined") window.ChemFlowPyodide = module.exports;
  } else {
    // Browser global
    root.ChemFlowPyodide = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // State management
  let pyodide = null;
  let isLoading = false;
  let loadError = null;
  let pendingPythonCalls = [];
  let resolvePending = null;

  // ============================================================
  // Core ChemFlowPyodide class
  // ============================================================

  class ChemFlowPyodide {
    constructor() {
      this.initialized = false;
      this.packagesLoaded = false;
      this.pyodideReady = false;
    }

    // ----------------------------------------------------------
    // Initialize Pyodide with optional options
    // ----------------------------------------------------------
    async init(options = {}) {
      if (this.initialized) {
        return this;
      }

      // Detect if we're in Node/browser
      const isNode = typeof process !== "undefined" && process.versions != null && process.versions.node;

      if (isNode) {
        // Node environment: use pure JS fallbacks, no Pyodide CDN
        console.warn("[ChemFlowPyodide] Node environment detected – using pure JS fallbacks; Pyodide CDN skipped.");
        this.initialized = true;
        this.packagesLoaded = true;
        this.pyodideReady = true;
        return this;
      }

      // Browser environment: lazy CDN load Pyodide
      if (isLoading) {
        return new Promise((resolve) => {
          const checkReady = setInterval(() => {
            if (pyodide !== null && pyodide.loaded) {
              clearInterval(checkReady);
              resolve(this);
            }
          }, 100);
        });
      }

      isLoading = true;
      loadError = null;

      // Load Pyodide from CDN
      const pyodideScript = document.createElement("script");
      pyodideScript.src = "https://cdn.jsdelivr.net/pyodide/latest/full/pyodide.js";
      pyodideScript.async = true;
      pyodideScript.onload = () => {
        console.log("[ChemFlowPyodide] Pyodide script loaded from CDN.");
        // Initialize Pyodide
        this._initPyodide().then(() => {
          isLoading = false;
          this.initialized = true;
          this.packagesLoaded = false; // Will be set after loadPackages
          this.pyodideReady = true;
          this._processPending();
        }).catch((err) => {
          isLoading = false;
          loadError = err;
          console.error("[ChemFlowPyodide] Failed to initialize Pyodide:", err);
          this._reportLoadError();
        });
      };
      pyodideScript.onerror = () => {
        isLoading = false;
        loadError = new Error("Pyodide script failed to load from CDN. Check internet connectivity.");
        console.error(loadError);
        this._reportLoadError();
      };
      document.head.appendChild(pyodideScript);

      // Return a promise that resolves when ready
      return new Promise((resolve) => {
        resolvePending = resolve;
      });
    }

    // ----------------------------------------------------------
    // Internal: initialize Pyodide runtime
    // ----------------------------------------------------------
    _initPyodide() {
      return new Promise((resolve, reject) => {
        // Wait for pyodide global to be available
        const checkPyodide = setInterval(() => {
          if (typeof pyodide_init_finished !== "undefined" && pyodide_init_finished) {
            clearInterval(checkPyodide);
            try {
              pyodide = new Promise((res) => {
                // Polyfill: provide minimal Pyodide-like API if not fully available
                if (typeof window.pyodide !== "undefined") {
                  res(window.pyodide);
                } else {
                  // Create a minimal mock for environments where Pyodide is loaded but not fully initialized
                  res({
                    loadPackage: async (name) => {
                      // Minimal stub – may not work for all packages
                      console.warn("[ChemFlowPyodide] Mock loadPackage called –", name, "may not be available");
                    },
                    runPython: async (code, globals = {}) => {
                      // Evaluate Python-like code via Babel/transpiler or pure JS fallback
                      return this._runPythonFallback(code, globals);
                    },
                    runPythonAsync: async (code, globals = {}) => {
                      return this._runPythonFallback(code, globals);
                    },
                  });
                }
              });
              resolve(pyodide);
            } catch (e) {
              reject(e);
            }
          }
        }, 200);

        // Timeout after 30 seconds
        setTimeout(() => {
          clearInterval(checkPyodide);
          reject(new Error("Pyodide initialization timeout – the CDN script may have failed to load."));
        }, 30000);
      });
    }

    // ----------------------------------------------------------
    // Report load error to user
    // ----------------------------------------------------------
    _reportLoadError() {
      // Create a visible error indicator
      const errorDiv = document.createElement("div");
      errorDiv.style.position = "fixed";
      errorDiv.style.bottom = "10px";
      errorDiv.style.right = "10px";
      errorDiv.style.background = "#ff4d4d";
      errorDiv.style.color = "white";
      errorDiv.style.padding = "10px";
      errorDiv.style.zIndex = "9999";
      errorDiv.style.fontFamily = "sans-serif";
      errorDiv.style.borderRadius = "4px";
      errorDiv.innerHTML = `
        <strong>ChemFlowPyodide Error:</strong> ${loadError.message}<br>
        <a href="javascript:void(0)" style="color:white;text-decoration:underline;" onclick="this.parentElement.style.display='none'">
          Close
        </a>
      `;
      document.body.appendChild(errorDiv);
    }

    // ----------------------------------------------------------
    // Process pending Python calls once Pyodide is ready
    // ----------------------------------------------------------
    _processPending() {
      if (pendingPythonCalls.length === 0 || resolvePending === null) return;

      const calls = pendingPythonCalls.splice(0);
      calls.forEach((call) => {
        // If pyodide is available, route to it; otherwise use fallback
        if (pyodide && typeof pyodide.runPython === "function") {
          pyodide.runPython(call.code, call.globals).then((result) => {
            if (call.resolve) call.resolve(result);
          }).catch((err) => {
            if (call.resolve) call.resolve(null);
            console.warn("[ChemFlowPyodide] Pending call fallback:", err);
          });
        } else {
          // Use fallback
          const result = this._runPythonFallback(call.code, call.globals);
          if (call.resolve) call.resolve(result);
        }
      });

      if (pendingPythonCalls.length === 0 && resolvePending !== null) {
        const r = resolvePending;
        resolvePending = null;
        r(this);
      }
    }

    // ----------------------------------------------------------
    // Load packages (numpy, scipy, pandas, etc.)
    // ----------------------------------------------------------
    async loadPackages(pkgs = []) {
      if (isNode) {
        console.log("[ChemFlowPyodide] Node: packages list received (no-op fallback):", pkgs);
        this.packagesLoaded = true;
        return this;
      }

      if (!this.pyodideReady || !this.initialized) {
        throw new Error("Pyodide not initialized. Call init() first.");
      }

      if (pyodide == null) {
        // Pyodide not yet instantiated; queue the request
        return new Promise((resolve) => {
          pendingPythonCalls.push({ code: "", globals: {}, resolve, type: "loadPackages", pkgs });
          this._processPending();
        });
      }

      try {
        // Load each package via Pyodide
        for (const pkg of pkgs) {
          await pyodide.loadPackage(pkg);
          console.log("[ChemFlowPyodide] Package loaded:", pkg);
        }
        this.packagesLoaded = true;
        return this;
      } catch (err) {
        console.error("[ChemFlowPyodide] Failed to load packages:", err);
        throw new Error(`Failed to load package(s): ${err.message}`);
      }
    }

    // ----------------------------------------------------------
    // Run Python code with optional globals
    // ----------------------------------------------------------
    async runPython(code, globals = {}) {
      if (isNode) {
        // Node fallback: use pure JS evaluation
        return this._runPythonFallback(code, globals);
      }

      if (!this.pyodideReady || !this.initialized) {
        // Queue for later execution
        return new Promise((resolve) => {
          pendingPythonCalls.push({ code, globals, resolve, type: "runPython" });
          this._processPending();
        });
      }

      if (pyodide == null) {
        throw new Error("Pyodide runtime not available.");
      }

      try {
        // Execute Python code in Pyodide context
        const result = await pyodide.runPython(code, globals);
        return result;
      } catch (err) {
        console.error("[ChemFlowPyodide] Python execution error:", err);
        // Fall back to JS implementation if available
        return this._runPythonFallback(code, globals);
      }
    }

    // ----------------------------------------------------------
    // Pure JS fallback: compute Shomate Cp given coefficients and T
    // Shomate equation: Cp = A + B*T + C*T^2 + D*T^3 + E/T^2
    // ----------------------------------------------------------
    computeShomateCp(coeffs, T_K) {
      // coeffs = [A, B, C, D, E] (Shomate coefficients)
      // T_K = temperature in Kelvin
      // Returns Cp in J/(mol·K)

      // Input validation
      if (coeffs == null || typeof coeffs.length === "undefined" || coeffs.length < 5) {
        throw new Error("computeShomateCp: coeffs must be an array with at least 5 elements [A, B, C, D, E].");
      }
      if (T_K == null || typeof T_K !== "number" || T_K <= 0) {
        throw new Error("computeShomateCp: T_K must be a positive number.");
      }

      const A = parseFloat(coeffs[0]) || 0;
      const B = parseFloat(coeffs[1]) || 0;
      const C = parseFloat(coeffs[2]) || 0;
      const D = parseFloat(coeffs[3]) || 0;
      const E = parseFloat(coeffs[4]) || 0;

      const Cp = A + B * T_K + C * Math.pow(T_K, 2) + D * Math.pow(T_K, 3) + E / (T_K * T_K);

      return Cp;
    }

    // ----------------------------------------------------------
    // Pure JS fallback: compute NRTL activity coefficient
    // NRTL (Non-Random Two-Liquid) model for liquid phase activity coefficients
    // x = mole fraction vector, tau = tau_ij matrix, alpha = alpha_ij matrix
    // Returns activity coefficients gamma for each component
    // ----------------------------------------------------------
    computeNRTL(x, tau, alpha) {
      // Validate inputs
      if (!Array.isArray(x) || x.length === 0) {
        throw new Error("computeNRTL: x must be a non-empty array of mole fractions.");
      }
      if (!Array.isArray(tau) || tau.length === 0 || !Array.isArray(tau[0])) {
        throw new Error("computeNRTL: tau must be a 2D array (matrix).");
      }
      if (!Array.isArray(alpha) || alpha.length === 0 || !Array.isArray(alpha[0])) {
        throw new Error("computeNRTL: alpha must be a 2D array (matrix).");
      }

      const n = x.length;

      // Validate matrix dimensions
      if (tau.length !== n || tau[0].length !== n) {
        throw new Error(`computeNRTL: tau matrix must be ${n}x${n}, got ${tau.length}x${tau[0].length}.`);
      }
      if (alpha.length !== n || alpha[0].length !== n) {
        throw new Error(`computeNRTL: alpha matrix must be ${n}x${n}, got ${alpha.length}x${alpha[0].length}.`);
      }

      // Validate mole fractions sum to ~1
      const sumX = x.reduce((a, b) => a + b, 0);
      if (Math.abs(sumX - 1.0) > 0.001) {
        console.warn(`computeNRTL: mole fractions sum to ${sumX.toFixed(4)}, expected 1.0`);
      }

      // NRTL parameters
      // G_ij = exp(-alpha_ij)
      // Compute G matrix: G_ij = exp(-alpha_ij)
      const G = [];
      for (let i = 0; i < n; i++) {
        G[i] = [];
        for (let j = 0; j < n; j++) {
          G[i][j] = Math.exp(-alpha[i][j]);
        }
      }

      // Binary NRTL (well-tested formulas for n=2)
      if (n === 2) {
        const G12 = Math.exp(-alpha[0][1]);
        const G21 = Math.exp(-alpha[1][0]);

        const x1 = x[0];
        const x2 = x[1];

        const L1 = x1 + G12 * x2; // = G_11*x_1 + G_12*x_2 = 1*x_1 + G_12*x_2
        const L2 = G21 * x1 + x2; // = G_21*x_1 + G_22*x_2 = G_21*x_1 + 1*x_2

        // ln(gamma_1) = x_2^2 * [tau_21 + (x_1 * (tau_12 + tau_21) / (x_1 + x_2 * G_12))]
        // ln(gamma_2) = x_1^2 * [tau_12 + (x_2 * (tau_12 + tau_21) / (x_2 + x_1 * G_21))]

        const ln_gamma_1 = x2 * x2 * (tau[1][0] + (x1 * (tau[0][1] + tau[1][0]) / (x1 + x2 * G12)));
        const ln_gamma_2 = x1 * x1 * (tau[0][1] + (x2 * (tau[0][1] + tau[1][0]) / (x2 + x1 * G21)));

        const gamma1 = Math.exp(ln_gamma_1);
        const gamma2 = Math.exp(ln_gamma_2);

        return [gamma1, gamma2];
      }

      // Multicomponent NRTL using general formulation
      // L_i = sum_j(G_ij * x_j)
      const L = [];
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) {
          s += G[i][j] * x[j];
        }
        L[i] = s;
      }

      // ln(gamma_i) = sum_j(G_ji * tau_ji * x_j / L_j) - sum_j(x_j * G_ij * tau_ij / L_i) - ln(L_i)
      // Term1[i] = sum_j(G_ji * tau_ji * x_j / L_j)
      const term1 = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (L[j] > 0) {
            term1[i] += G[j][i] * tau[j][i] * x[j] / L[j];
          }
        }
      }

      // Term2[i] = sum_j(x_j * G_ij * tau_ij / L_i)
      const term2 = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        if (L[i] > 0) {
          for (let j = 0; j < n; j++) {
            term2[i] += x[j] * G[i][j] * tau[i][j] / L[i];
          }
        }
      }

      // Term3[i] = -ln(L_i)
      const term3 = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        term3[i] = -Math.log(Math.max(L[i], 1e-15)); // avoid log(0)
      }

      // ln(gamma_i) = term1[i] - term2[i] + term3[i]
      // (where term3 already includes the negative sign)
      const gammas = new Array(n);
      for (let i = 0; i < n; i++) {
        gammas[i] = Math.exp(term1[i] - term2[i] + term3[i]);
      }

      return gammas;
    }

    // ----------------------------------------------------------
    // Get status of the bridge
    // ----------------------------------------------------------
    getStatus() {
      const isNode = typeof process !== "undefined" && process.versions != null && process.versions.node;
      return {
        initialized: this.initialized,
        packagesLoaded: this.packagesLoaded,
        pyodideReady: this.pyodideReady,
        isNode,
        pyodideLoaded: pyodide != null,
        loadError: loadError ? loadError.message : null,
        environment: isNode ? "Node.js" : "Browser",
      };
    }

    // ----------------------------------------------------------
    // Pure JS Python execution fallback (simple sandbox)
    // ----------------------------------------------------------
    _runPythonFallback(code, globals) {
      // Very simple fallback: just return a message indicating JS fallback
      // In a real implementation, you'd use something like Pyodide-like transpilation
      // or a real Python-in-JS engine
      return {
        success: false,
        output: "Python execution not available – Pyodide not loaded and no JS runtime for Python.",
        error: "Use init() with Pyodide CDN or provide a Pyodide runtime.",
      };
    }
  }

  // ------------------------------------------------------------
  // Singleton export
  // ------------------------------------------------------------
  const chemflow = new ChemFlowPyodide();

  // Expose globally in browser
  if (typeof window !== "undefined") {
    window.ChemFlowPyodide = chemflow;
  }

  // Also export for Node/CommonJS (but redirect to window.ChemFlowPyodide in browser)
  chemflow.constructor.name = "ChemFlowPyodide"; // for identification

  return chemflow;
});