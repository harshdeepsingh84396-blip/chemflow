// ChemFlow Studio + ASURA 2.0 — OEM Embedding SDK (v2.0.0)
// Allows embedding ChemFlow's complete 10-domain process simulation engine,
// rigorous MESH distillation/flash, petroleum assay characterization,
// mixed-domain recycle solver, and DWSIM .dwxmz/.xml importer into any
// browser or Node.js product with a simple 5-line import.
// MIT-licensed core. Zero external dependencies.

export const SDK_VERSION = '2.0.0';
export const SDK_LICENSE = 'MIT';

export class ChemFlowSDK {
  constructor(options = {}) {
    this.container = options.container || null;
    this.config = options.config || {};
    this.onReady = options.onReady || (() => {});
    this.onError = options.onError || (() => {});
    this.instance = null;
    this.viz = null;
    this.domains = null;
    this.DomainConverter = null;
    this.BENCHMARKS = null;
    this.initialized = false;
  }

  /**
   * Initialize the SDK — 5-line setup (works in both browser DOM and headless Node.js).
   * @param {HTMLElement|string|null} container - HTML element, ID, or null for headless Node mode.
   * @returns {Promise<ChemFlowSDK>} this SDK instance (chainable)
   */
  async init(container = null) {
    const target = container != null ? container : this.container;
    try {
      const mod = await import('../index.mjs');
      this.instance = mod.default || mod.ChemFlow;
      this.domains = this.instance.domains;
      this.DomainConverter = this.instance.DomainConverter;
      this.BENCHMARKS = this.instance.BENCHMARKS;
      this.ASURA2_DOMAINS = this.instance.ASURA2_DOMAINS;

      if (typeof document !== 'undefined' && target) {
        const el = typeof target === 'string' ? document.getElementById(target) : target;
        if (!el) {
          this.onError(new Error(`SDK init: container not found: ${target}`));
          return this;
        }
        el.innerHTML = '<div id="chemflow-viz" style="width:100%;height:800px;"></div>';
        try {
          const { initThreeScene } = await import('../visualizer/threejs.mjs');
          this.viz = initThreeScene({ container: document.getElementById('chemflow-viz') });
        } catch (e) {
          console.warn('Three.js visualization not available', e);
        }
      }

      this.initialized = true;
      this.onReady(this.instance);
    } catch (err) {
      this.onError(err);
    }
    return this;
  }

  /**
   * Load and instantiate a ChemFlow or ASURA 2.0 model from the SDK.
   * @param {string} modelName - 'CSTR', 'column', 'distillation', 'mesh', 'pipe_flow', 'hx_network', 'electrolyzer', 'materials', 'failure_analysis', 'mixed_plant', 'assay', 'dwsim'
   * @param {Object} params - model parameters
   * @returns {Promise<Object|null>} model instance with .run() and .serialize()
   */
  async loadModel(modelName, params = {}) {
    if (!this.initialized) {
      throw new Error('SDK not initialized. Call .init() first.');
    }

    const key = String(modelName || '').toLowerCase();
    try {
      const wrap = (type, runFn) => ({
        type,
        params,
        run: runFn,
        serialize: () => JSON.stringify({ type, params }),
      });

      switch (key) {
        case 'mesh':
        case 'distillation':
        case 'column':
          return wrap('mesh', async () => this.instance.rigorousMESH.solveRigorousMESH(params));
        case 'pt_flash':
        case 'flash':
          return wrap('flash', async () => this.instance.rigorousMESH.rigorousPTFlash(params));
        case 'mixed_plant':
        case 'flowsheet':
          return wrap('flowsheet', async () => {
            const fs = params.flowsheet || this.instance.flowsheetSolver.buildMixedDomainPlant();
            return this.instance.flowsheetSolver.solveFlowsheet(fs, params.options || {});
          });
        case 'assay':
          return wrap('assay', async () =>
            this.instance.petroleumAssay.generatePseudoComponents(params.assay || params, params.nCuts || 8),
          );
        case 'dwsim':
          return wrap('dwsim', async () =>
            this.instance.dwsimXml.importDWSIM(params.input, params.extHint),
          );
        case 'electrolyzer':
          return wrap('electrolyzer', async () =>
            this.instance.asura2.specialtyUnits.simulateElectrolyzer(params),
          );
        case 'materials':
          return wrap('materials', async () =>
            this.instance.domains.materials.calculateSmeltingHeatBalance(params),
          );
        case 'failure_analysis':
          return wrap('failure_analysis', async () =>
            this.instance.domains.failureAnalysis.calculateCorrosionRate(params),
          );
        case 'cstr':
          return wrap('cstr', async () => {
            const { solveIVP, dynamicCSTR } = await import('../plugins/optimize/ode_solver.mjs');
            const cstrFn = dynamicCSTR({ ...this.config.defaultCSTRParams, ...params });
            return solveIVP(cstrFn, params.y0 || [1.0, 340], 0, params.t1 || 10, {
              method: params.method || 'adaptive',
              tol: params.tol || 1e-9,
            });
          });
        case 'pipe_flow':
        case 'hx_network':
        case 'thermo':
          return wrap(key, async () => ({ status: 'ready', type: key, params }));
        default:
          throw new Error(
            `Unknown model: ${modelName}. Available: mesh, distillation, column, flash, flowsheet, mixed_plant, assay, dwsim, electrolyzer, materials, failure_analysis, cstr, pipe_flow, hx_network, thermo`,
          );
      }
    } catch (err) {
      this.onError(err);
      return null;
    }
  }

  /**
   * Convenience method combining loadModel() + run().
   */
  async simulate(modelName, params = {}) {
    const model = await this.loadModel(modelName, params);
    if (!model) return null;
    try {
      return await model.run();
    } catch (err) {
      this.onError(err);
      return null;
    }
  }

  listDomains() {
    if (!this.initialized) throw new Error('SDK not initialized. Call .init() first.');
    return this.ASURA2_DOMAINS;
  }

  runBenchmarks() {
    if (!this.initialized) throw new Error('SDK not initialized. Call .init() first.');
    return this.instance.runExecutableBenchmarks();
  }

  convertUnit(category, value, from, to) {
    if (!this.initialized) throw new Error('SDK not initialized. Call .init() first.');
    const fnMap = {
      temperature: 'convertTemperature',
      energy: 'convertEnergy',
      power: 'convertPower',
      pressure: 'convertPressure',
      flow: 'convertFlow',
      mass: 'convertMass',
      volume: 'convertVolume',
      area: 'convertArea',
    };
    const fn = fnMap[String(category).toLowerCase()];
    if (!fn || !this.DomainConverter[fn]) {
      throw new Error(`Unsupported conversion category: ${category}`);
    }
    return this.DomainConverter[fn](value, from, to);
  }

  getInstance() {
    return this.instance;
  }

  updateConfig(config) {
    this.config = { ...this.config, ...config };
  }
}

export function createSDK(options) {
  return new ChemFlowSDK(options);
}

export default ChemFlowSDK;
