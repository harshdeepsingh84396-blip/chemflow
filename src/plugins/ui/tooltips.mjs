// ChemFlow Studio v10 - UI Tooltips micro-plugin
// Tooltip system for all features with accessible markup

/**
 * Tooltip configuration and positioning
 * Provides accessible tooltips for form elements, buttons, and interactive components
 */

export class Tooltip {
  constructor(options = {}) {
    this.tooltips = new Map(); // Map of element -> tooltip content
    this.default_timeout = options.default_timeout || 3000;
    this.hide_timeout = options.hide_timeout || 500;
    this.animation_duration = options.animation_duration || 200;
    this.enabled = options.enabled !== false; // Default: enabled
  }

  /**
   * Add a tooltip to an element
   * @param {string|HTMLElement} element - CSS selector or DOM element
   * @param {string} content - Tooltip text content
   * @param {Object} [options] - Tooltip options
   * @param {string} [options.position='top'] - Position: 'top', 'bottom', 'left', 'right'
   * @param {number} [options.timeout] - Auto-hide timeout in ms (0 = no auto-hide)
   * @param {boolean} [options.enable_for_mobile=true] - Enable on mobile devices
   * @param {string} [options.accessibility_role='tooltip'] - ARIA role
   */
  add(element, content, options = {}) {
    const element_node = typeof element === 'string' 
      ? document.querySelector(element) 
      : element;
    
    if (!element_node) {
      console.warn(`Tooltip element not found: ${element}`);
      return null;
    }

    // Remove existing tooltip on this element if any
    this.remove(element_node);

    // Create tooltip markup
    const tooltip = document.createElement('div');
    tooltip.className = 'chemflow-tooltip';
    tooltip.setAttribute('role', options.accessibility_role || 'tooltip');
    tooltip.setAttribute('aria-live', 'polite');
    tooltip.textContent = content;

    // Set position preference
    const position = options.position || 'top';
    tooltip.classList.add(`tooltip-${position}`);

    // Store timeout option
    if (options.timeout !== undefined) {
      tooltip.dataset.timeout = options.timeout;
    }

    // Insert after element
    element_node.parentNode.insertBefore(tooltip, element_node.nextSibling);

    // Position tooltip initially
    this._position_tooltip(tooltip, position);

    // Store reference
    this.tooltips.set(element_node, { tooltip, content, position, element });

    // Add event listeners for show/hide
    this._add_event_listeners(element_node, tooltip);

    return tooltip;
  }

  /**
   * Remove tooltip from an element
   * @param {string|HTMLElement} element - CSS selector or DOM element
   * @returns {boolean} - True if removed
   */
  remove(element) {
    const element_node = typeof element === 'string'
      ? document.querySelector(element)
      : element;

    if (!element_node) return false;

    const tooltip_info = this.tooltips.get(element_node);
    if (tooltip_info) {
      const tooltip = tooltip_info.tooltip;
      if (tooltip && tooltip.parentNode) {
        tooltip.parentNode.removeChild(tooltip);
      }
      this.tooltips.delete(element_node);
      return true;
    }
    return false;
  }

  /**
   * Update tooltip content
   * @param {string|HTMLElement} element - Element
   * @param {string} new_content - New tooltip text
   */
  update(element, new_content) {
    const element_node = typeof element === 'string'
      ? document.querySelector(element)
      : element;

    if (!element_node) return;
    
    const tooltip_info = this.tooltips.get(element_node);
    if (tooltip_info && tooltip_info.tooltip) {
      tooltip_info.tooltip.textContent = new_content;
    }
  }

  /**
   * Position tooltip relative to its element
   * @param {HTMLElement} tooltip - Tooltip div element
   * @param {string} position - Position preference
   * @private */
  _position_tooltip(tooltip, position) {
    const element = tooltip.previousElementSibling;
    if (!element) return;

    const rect = element.getBoundingClientRect();
    const tooltip_rect = tooltip.getBoundingClientRect();
    const viewport_width = window.innerWidth || document.documentElement.clientWidth;
    const viewport_height = window.innerHeight || document.documentElement.clientHeight;

    let left, top;

    const arrow_width = 10;
    const arrow_height = 8;

    switch (position) {
      case 'top':
        // Tooltip above element
        left = rect.left + (rect.width - tooltip_rect.width) / 2;
        // Prevent going off-screen left
        if (left < 0) left = 0;
        if (left + tooltip_rect.width > viewport_width) {
          left = viewport_width - tooltip_rect.width;
        }
        top = rect.top - tooltip_rect.height - 8; // 8px above element
        // Prevent going off-screen top
        if (top < 0) {
          // Switch to bottom
          this._position_tooltip(tooltip, 'bottom');
          return;
        }
        // Add arrow below
        tooltip.innerHTML = `<div class="tooltip-arrow tooltip-arrow-bottom"></div>${tooltip.textContent}`;
        break;

      case 'bottom':
        // Tooltip below element
        left = rect.left + (rect.width - tooltip_rect.width) / 2;
        if (left < 0) left = 0;
        if (left + tooltip_rect.width > viewport_width) {
          left = viewport_width - tooltip_rect.width;
        }
        top = rect.bottom + 8; // 8px below element
        if (top + tooltip_rect.height > viewport_height) {
          // Switch to top
          this._position_tooltip(tooltip, 'top');
          return;
        }
        // Add arrow above
        tooltip.innerHTML = `<div class="tooltip-arrow tooltip-arrow-top"></div>${tooltip.textContent}`;
        break;

      case 'left':
        // Tooltip to left of element
        left = rect.left - tooltip_rect.width - 8;
        if (left < 0) left = 0; // Can't go off-screen
        // Center vertically
        top = rect.top + (rect.height - tooltip_rect.height) / 2;
        if (top < 0) top = 0;
        if (top + tooltip_rect.height > viewport_height) {
          top = viewport_height - tooltip_rect.height;
        }
        // Add arrow to right
        tooltip.innerHTML = `${tooltip.textContent}<div class="tooltip-arrow tooltip-arrow-right"></div>`;
        break;

      case 'right':
        // Tooltip to right of element
        left = rect.left + rect.width + 8;
        if (left + tooltip_rect.width > viewport_width) {
          left = rect.left - tooltip_rect.width - 8; // To the left instead
          if (left < 0) left = 0;
          // Swap to left position
          this._position_tooltip(tooltip, 'left');
          return;
        }
        // Center vertically
        top = rect.top + (rect.height - tooltip_rect.height) / 2;
        if (top < 0) top = 0;
        if (top + tooltip_rect.height > viewport_height) {
          top = viewport_height - tooltip_rect.height;
        }
        // Add arrow to left
        tooltip.innerHTML = `<div class="tooltip-arrow tooltip-arrow-left"></div>${tooltip.textContent}`;
        break;
    }

    // Apply position
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  /**
   * Add show/hide event listeners
   * @param {HTMLElement} element - The trigger element
   * @param {HTMLElement} tooltip - The tooltip element
   * @private */
  _add_event_listeners(element, tooltip) {
    if (!this.enabled) return;

    let timeout_id = null;

    const show = () => {
      tooltip.style.opacity = '1';
      tooltip.style.pointerEvents = 'auto';
      clearTimeout(timeout_id);
    };

    const hide = () => {
      timeout_id = setTimeout(() => {
        tooltip.style.opacity = '0';
        tooltip.style.pointerEvents = 'none';
      }, this.hide_timeout);
    };

    const enter = () => {
      if (!this.enabled) return;
      clearTimeout(timeout_id);
      show();
    };

    const leave = () => {
      if (!this.enabled) return;
      hide();
    };

    // Mouse events for desktop
    element.addEventListener('mouseenter', enter);
    element.addEventListener('mouseleave', leave);

    // Touch events for mobile (show on tap/hold)
    if ('ontouchstart' in window) {
      let touch_timeout = null;
      
      element.addEventListener('touchstart', () => {
        touch_timeout = setTimeout(() => {
          show();
        }, 500); // 500ms hold to show tooltip
      });

      element.addEventListener('touchend', () => {
        clearTimeout(touch_timeout);
        // Hide after short delay if still over element
        const leave_timeout = setTimeout(hide, 1000);
      });
    }

    // Keyboard accessibility - show on focus
    element.addEventListener('focus', enter);
    element.addEventListener('blur', () => {
      const leave_timeout = setTimeout(hide, 100);
    });

    // Handle timeout cleanup
    const set_timeout = (fn, delay) => {
      clearTimeout(timeout_id);
      timeout_id = setTimeout(fn, delay);
    };
  }

  /**
   * Add tooltips to multiple elements at once
   * @param {Array} elements - Array of {element, content, options} objects
   * @returns {Array} - Created tooltip elements
   */
  add_many(elements) {
    return elements.map(({element, content, options}) => this.add(element, content, options));
  }

  /**
   * Enable/disable all tooltips
   * @param {boolean} state - True to enable
   */
  set_enabled(state) {
    this.enabled = state;
  }

  /**
   * Get all tooltip info
   * @returns {Map} - Map of element -> tooltip info
   */
  get_all() {
    return this.tooltips;
  }
}

/**
 * Convenience function for creating tooltips
 * @param {string|HTMLElement} element - Element selector or DOM element
 * @param {string} content - Tooltip text
 * @param {Object} [options] - Options
 * @returns {HTMLElement} - Created tooltip element
 */
function create_tooltip(element, content, options) {
  const tooltip = new Tooltip(options).add(element, content, options);
  return tooltip ? tooltip : null;
}

/**
 * Initialize tooltips for a set of elements
 * Commonly used elements: buttons, form inputs, help icons
 * @param {Object} config - Configuration object
 * @param {Array} config.elements - Array of {selector, text} objects
 * @param {Object} [config.options] - Default options for all tooltips
 * @returns {Tooltip} - Tooltip instance
 */
export function initialize_tooltips(config) {
  const tooltip = new Tooltip(config.options);
  
  if (config.elements) {
    config.elements.forEach(({selector, text}) => {
      tooltip.add(selector, text);
    });
  }
  
  return tooltip;
}

export default {
  Tooltip,
  create_tooltip,
  initialize_tooltips
};