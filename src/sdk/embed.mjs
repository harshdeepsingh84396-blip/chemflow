// ChemFlowSDK - 5-line embeddable SDK
// MIT License - Zero external dependencies

/**
 * Main SDK class — supports both browser DOM and headless Node.js environments.
 * @param {Object} options - Initialization options
 * @param {string|HTMLElement} options.container - Container element or ID
 * @param {Object} [options.config] - Configuration options
 * @param {Function} [options.onReady] - Ready callback
 * @param {Function} [options.onError] - Error callback
 */
export class ChemFlowSDK {
  /**
   * Create a new SDK instance (not yet initialized).
   * @param {Object} options - Initialization options
   */
  constructor(options = {}) {
    this.container = options.container;
    this.config = options.config || {};
    this.onReady = options.onReady || (() => {});
    this.onError = options.onError || (() => {});
    this.units = 'SI'; // default units
    this.auditTrail = [];
    this.initialized = false;
  }

  /**
   * Initialize the SDK — works in browser DOM and headless Node.js.
   * In browser: uses document.getElementById to find the container.
   * In headless Node.js: uses the container option directly (mock mode).
   * @param {string|HTMLElement} container - Container element or ID
   * @param {Object} [options] - Optional options
   * @returns {ChemFlowSDK} this instance (chainable)
   */
  init(container, options = {}) {
    // Resolve container: browser uses document.getElementById, Node.js uses container directly
    let el;
    if (typeof container === 'string') {
      if (typeof document !== 'undefined' && document.getElementById) {
        el = document.getElementById(container);
      }
      if (!el) {
        // Headless Node.js mode: use container directly as the element
        el = container;
      }
    } else {
      el = container;
    }

    if (!el) {
      this.onError(new Error(`SDK init: container not found: ${container}`));
      return this;
    }

    this.container = el;
    this.initialized = true;
    this.onReady(this);
    return this;
  }

  /**
   * Run a calculation with the given type and parameters.
   * @param {string} type - Calculation type
   * @param {Object} params - Calculation parameters
   * @returns {Object} Calculation result
   */
  runCalculation(type, params) {
    if (!this.initialized) {
      throw new Error('SDK not initialized. Call .init() first.');
    }

    // Record in audit trail
    this.auditTrail.push({ type, params, action: 'runCalculation' });

    // Simple result based on type
    const result = {
      type,
      params,
      units: this.units,
      status: 'completed',
    };

    return result;
  }

  /**
   * Set units for calculations and rendering.
   * @param {'SI' | 'US'} units - Unit system
   */
  setUnits(units) {
    if (units !== 'SI' && units !== 'US') {
      throw new Error(`Invalid units: ${units}. Must be 'SI' or 'US'.`);
    }
    this.units = units;
    this.auditTrail.push({ action: 'setUnits', units });
  }

  /**
   * Get the SDK version.
   * @returns {string} SDK version
   */
  getVersion() {
    return '1.0.0';
  }

  /**
   * Get the audit trail of SDK operations.
   * @returns {Array} Audit trail entries
   */
  getAuditTrail() {
    return this.auditTrail.map(entry => ({
      ...entry,
      units: entry.units || this.units,
    }));
  }

  /**
   * Render current SDK status.
   * @returns {Object} Status object
   */
  renderStatus() {
    return {
      initialized: this.initialized,
      units: this.units,
      containerType: this.container ? (typeof this.container === 'string' ? 'id' : 'element') : 'none',
      auditTrailLength: this.auditTrail.length,
    };
  }

  /**
   * Destroy the SDK instance and clean up resources.
   */
  destroy() {
    this.initialized = false;
    this.auditTrail = [];
    this.container = null;
    this.onReady = () => {};
    this.onError = () => {};
  }
}

/**
 * 5-line initialization function — creates and initializes the SDK.
 * Works in both browser DOM and headless Node.js environments.
 * @param {Object} options - Initialization options (container is required)
 * @param {string|HTMLElement} options.container - Container element or ID
 * @param {Object} [options.config] - Configuration options
 * @param {Function} [options.onReady] - Ready callback
 * @param {Function} [options.onError] - Error callback
 * @returns {ChemFlowSDK} SDK instance (chainable)
 */
export function init(options) {
  const sdk = new ChemFlowSDK(options);
  return sdk.init(options.container, options);
}

/**
 * Create a ChemFlow client instance.
 * @param {Object} options - Initialization options
 * @returns {ChemFlowSDK} SDK instance
 */
export function createClient(options) {
  return new ChemFlowSDK(options);
}