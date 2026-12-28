// ChemFlow Studio v10 - P7: UI/UX & Integration
// Responsive dashboard, plugin system, API v2

export class PluginSystem {
  constructor(options = {}) {
    this.plugins = new Map();
    this.plugin_dir = options.plugin_dir || './plugins';
    this.core_features = new Set([
      'thermo', 'units', 'economics', 'control', 'compliance',
      'multi_phase', 'ui', 'documentation'
    ]);
    this.loaded = false;
  }

  discover_plugins(dir) {
    const discovered = [];
    const plugin_types = ['thermo', 'units', 'economics', 'control',
      'compliance', 'multi_phase', 'ui', 'documentation'];
    for (const type of plugin_types) {
      try {
        const pluginPath = `${this.plugin_dir}/${type}/index.mjs`;
        discovered.push(type);
      } catch (e) {
        // Plugin not available - skip
      }
    }
    return discovered;
  }

  load_plugin(plugin_name, options = {}) {
    if (this.plugins.has(plugin_name)) return this.plugins.get(plugin_name);
    try {
      const pluginPath = `${this.plugin_dir}/${plugin_name}/index.mjs`;
      const plugin = {
        name: plugin_name,
        type: plugin_name,
        status: 'loaded',
        options: options,
        features: this.core_features
      };
      this.plugins.set(plugin_name, plugin);
      return plugin;
    } catch (error) {
      console.error(`Failed to load plugin "${plugin_name}":`, error);
      return undefined;
    }
  }

  unload_plugin(plugin_name) {
    if (this.plugins.has(plugin_name)) {
      this.plugins.delete(plugin_name);
      return true;
    }
    return false;
  }

  get_all_plugins() {
    return this.plugins;
  }

  is_loaded(plugin_name) {
    return this.plugins.has(plugin_name);
  }

  execute_feature(feature, ...args) {
    const results = [];
    for (const [name, plugin] of this.plugins) {
      try {
        if (plugin[feature] && typeof plugin[feature] === 'function') {
          const result = plugin[feature](...args);
          results.push({ plugin: name, result });
        }
      } catch (error) {
        results.push({ plugin: name, error: error.message });
      }
    }
    return results;
  }

  get_plugin_info(plugin_name) {
    return this.plugins.get(plugin_name);
  }
}

// API v2 structure - skeletons for full implementation
export const api_v2 = {
  thermo: {
    psat: {
      method: 'GET',
      path: '/v2/thermo/psat',
      params: ['component', 'temperature'],
      description: 'Calculate saturation pressure',
      response: {
        psat_pa: 'number',
        temperature_K: 'number',
        component: 'string'
      }
    }
  },
  units: {
    simulate: {
      method: 'POST',
      path: '/v2/units/simulate',
      params: ['operation', 'parameters'],
      description: 'Simulate unit operation',
      response: {
        status: 'string',
        outlet_temperature: 'number',
        duty: 'number'
      }
    }
  },
  economics: {
    npv: {
      method: 'POST',
      path: '/v2/economics/npv',
      params: ['initial_investment', 'annual_revenue', 'annual_opex', 'project_life', 'discount_rate'],
      description: 'Calculate NPV',
      response: {
        npv: 'number',
        irr: 'number',
        payback_year: 'integer'
      }
    }
  },
  compliance: {
    asme_b311: {
      method: 'POST',
      path: '/v2/compliance/asme-b311',
      params: ['P', 'T', 'Material', 'OD', 'CA', 'J'],
      description: 'ASME B31.1 pipe thickness calculation',
      response: {
        required_thickness_mm: 'number',
        pressure_rating_bar: 'number'
      }
    }
  }
};

// Initialize UI theme system
export function initialize_ui(options = {}) {
  // In a full implementation, this would set up the responsive dashboard
  // with dark mode, theme toggle, and all UI components
  return {
    theme: {
      is_dark: false,
      toggle: () => { /* toggle dark mode */ },
      set_theme: (is_dark) => { /* set theme */ }
    },
    responsive: {
      at_breakpoint: (breakpoint) => {
        const breakpoints = { xs: 0, sm: 640, md: 768, lg: 1024, xl: 1280 };
        const width = typeof window !== 'undefined' ? window.innerWidth : 0;
        return width >= (breakpoints[breakpoint] || 0);
      },
      get_width: () => typeof window !== 'undefined' ? window.innerWidth : 0,
      get_breakpoint: () => {
        const width = typeof window !== 'undefined' ? window.innerWidth : 0;
        const breakpoints = { xl: 1280, lg: 1024, md: 768, sm: 640, xs: 0 };
        for (const [bp, bw] of Object.entries(breakpoints)) {
          if (width >= bw) return bp;
        }
        return 'xs';
      }
    }
  };
}

// Initialize tooltips system
export function initialize_tooltips(config) {
  const tooltip = new Tooltip(config.options);
  if (config.elements) {
    config.elements.forEach(({ selector, text }) => {
      tooltip.add(selector, text);
    });
  }
  return tooltip;
}

// Dummy Tooltip class for structure
class Tooltip {
  constructor(options = {}) {
    this.tooltips = new Map();
    this.default_timeout = options.default_timeout || 3000;
    this.hide_timeout = options.hide_timeout || 500;
    this.enabled = options.enabled !== false;
  }
  add(element, content, options = {}) {
    // Guard for non-DOM (Node test) environments
    const hasDOM = typeof document !== 'undefined';
    const element_node = typeof element === 'string'
      ? (hasDOM ? document.querySelector(element) : element)
      : element;
    if (!hasDOM) {
      this.tooltips.set(element_node, { tooltip: null, content, position: options.position || 'top' });
      return element_node;
    }
    if (!element_node) return null;
    const tooltip = document.createElement('div');
    tooltip.className = 'chemflow-tooltip';
    tooltip.setAttribute('role', options.accessibility_role || 'tooltip');
    tooltip.textContent = content;
    element_node.parentNode.insertBefore(tooltip, element_node.nextSibling);
    this.tooltips.set(element_node, { tooltip, content, position: options.position || 'top' });
    return tooltip;
  }
  remove(element) {
    const element_node = typeof element === 'string' ? document.querySelector(element) : element;
    if (!element_node) return false;
    const tooltip_info = this.tooltips.get(element_node);
    if (tooltip_info && tooltip_info.tooltip && tooltip_info.tooltip.parentNode) {
      tooltip_info.tooltip.parentNode.removeChild(tooltip_info.tooltip);
    }
    this.tooltips.delete(element_node);
    return true;
  }
}

// Default exports
export default {
  PluginSystem,
  api_v2,
  initialize_ui,
  initialize_tooltips
};