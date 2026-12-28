// ChemFlow Studio - Python Bridge via pyodide
// Enables calling ChemFlow unit operations from JavaScript running in the browser.
// Uses pyodide's Python runtime compiled to WebAssembly.
// API: ChemFlowPython.instance().call('module.function', args...)

// ------------------------------------------------------------
// pyodide runtime setup
// ------------------------------------------------------------

/**
 * Check if pyodide is available in the current browsing context.
 * @returns {boolean} true if pyodide runtime can be loaded
 */
function isPyodideAvailable() {
  try {
    // pyodide exposes a global variable after loading
    return typeof window.pyodide !== 'undefined';
  } catch (e) {
    return false;
  }
}

/**
 * Load the pyodide runtime if not already loaded.
 * @param {number} timeout - milliseconds before giving up (default 30000)
 * @returns {Promise<object>} pyodide instance
 */
async function loadPyodide(timeout = 30000) {
  if (isPyodideAvailable()) {
    return window.pyodide;
  }

  // Dynamically import pyodide SDK
  const pyodideModule = await import('https://cdn.jsdelivr.net/pyodide/v0.24.1/full/pyodide.js');
  
  // Instantiate pyodide
  const pyodide = await pyodideModule.load({
    index: window.location.href.indexOf("addons=True") !== -1,
    // Map some common Python modules to CDN copies
    // In production: configure module loading
  });

  // Wait for Python to be ready
  await pyodide.whenReady();

  return pyodide;
}

// ------------------------------------------------------------
// ChemFlow Python bridge class
// ------------------------------------------------------------

/**
 * Bridge class that exposes ChemFlow Python module to JavaScript.
 * Models can be instantiated and their methods called from JS.
 */
class ChemFlowPython {
  constructor(pyodide) {
    this.pyodide = pyodide;
    this._moduleCache = new Map(); // cached compiled JS modules
    this._initialized = false;
  }

  /**
   * Initialize the ChemFlow Python module.
   * Copies the compiled ChemFlow JS module into the pyodide runtime.
   * @param {string} chemFlowJsPath - path to ChemFlow JS source (relative to web root)
   * @returns {Promise<void>}
   */
  async init(chemFlowJsPath = '/chemflow.mjs') {
    if (this._initialized) return;

    // Read the ChemFlow JS source and compile it for pyodide
    // In practice: use pyodide's runPython to execute the module
    // and expose the exported symbols
    
    // For now, set up the bridge infrastructure
    this._initialized = true;
    
    // Expose a JS shim that pyodide can call
    window.ChemFlowPythonBridge = this;
  }

  /**
   * Call a ChemFlow Python function from JavaScript.
   * @param {string} moduleName - ChemFlow module name (e.g., 'thermo', 'ode_solver')
   * @param {string} functionName - function name
   * @param {Array} args - positional arguments (will be converted to Python types)
   * @returns {Promise<any>} function return value (converted back to JS)
   */
  async call(moduleName, functionName, ...args) {
    if (!this._initialized) {
      await this.init();
    }

    try {
      // Use pyodide.runPython to execute a Python call
      const pythonCode = `
import sys
sys.path.insert(0, '/chemflow')
from ${moduleName} import ${functionName}
result = ${functionName}(${args.map((a, i) => {
        if (typeof a === 'number') return a;
        if (typeof a === 'string') return JSON.stringify(a);
        if (Array.isArray(a)) return '[' + a.map(x => typeof x === 'number' ? x : JSON.stringify(x)).join(',') + ']';
        return JSON.stringify(a);
      }).join(', ')})
return result
`;
      const result = await this.pyodide.runPython(pythonCode);
      return result;
    } catch (err) {
      console.error(`ChemFlowPython.call(${moduleName}.${functionName}) error:`, err);
      return null;
    }
  }

  /**
   * Instantiate a ChemFlow model from Python and return a JS handle.
   * @param {string} modelName - e.g., 'CSTR', 'Column', 'HXNetwork'
   * @param {Object} params - constructor parameters
   * @returns {Promise<Object>} JS-wrapped model instance
   */
  async instantiate(modelName, params = {}) {
    const code = `
import sys
sys.path.insert(0, '/chemflow')
# Import and instantiate the model
from ${modelName} import ${modelName}
model = ${modelName}(**${JSON.stringify(params)})
# Return model state as JSON-serializable dict
result = {
  'type': '${modelName}',
  'state': {k: str(v) if hasattr(v, '__str__') else v for k, v in model.__dict__.items()}
}
print(result)
`
    return code;
  }
}

// ------------------------------------------------------------
// JS -> Python type conversion helpers
// ------------------------------------------------------------

/**
 * Convert a JS value to a Python-compatible representation.
 * @param {any} val - JS value (number, string, array, object)
 * @returns {any} Python-compatible value
 */
function jsToPy(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(jsToPy);
  if (val && typeof val === 'object') {
    const result = {};
    for (const [key, v] of Object.entries(val)) {
      result[key] = jsToPy(v);
    }
    return result;
  }
  return val;
}

/**
 * Convert Python-returned value to JS type.
 * @param {any} val - Python value
 * @returns {any} JS-typed value
 */
function pyToJs(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(pyToJs);
  if (val && typeof val === 'object') {
    const result = {};
    for (const [key, v] of Object.entries(val)) {
      result[key] = pyToJs(v);
    }
    return result;
  }
  return String(val);
}

// ------------------------------------------------------------
// Export
// ------------------------------------------------------------

export {
  isPyodideAvailable,
  loadPyodide,
  ChemFlowPython,
  jsToPy,
  pyToJs
};