// ChemFlow Studio v10 - UI Theme micro-plugin
// Dark mode toggle + responsive layout with system preference detection

export class UI_Theme {
  constructor(options = {}) {
    this.prefers_dark = options.prefers_dark || this._detect_prefers_dark();
    this.custom_dark = options.custom_dark; // User override: true/false/null for system default
    this.theme_toggle_element = null;
    this.root_element = document.documentElement;
    
    // Apply initial theme
    this.apply_theme();
    
    // Listen for system preference changes
    this._setup_system_listener();
  }

  /**
   * Detect user's preferred color scheme
   * @returns {boolean} - True if dark mode is preferred
   * @private */
  _detect_prefers_dark() {
    if (!window.matchMedia) return false;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    return mq.matches;
  }

  /**
   * Set up system preference change listener
   * @private */
  _setup_system_listener() {
    if (!window.matchMedia) return;
    
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    
    const handler = (e) => {
      // Only override if user hasn't set a custom preference
      if (this.custom_dark === null) {
        this.prefers_dark = e.matches;
        this.apply_theme();
      }
    };
    
    // Use the deprecated addListener for broader compatibility, 
    // but also keep onchange for newer browsers
    if (mq.addListener) {
      mq.addListener(handler);
    }
    if (mq.onchange) {
      mq.onchange = handler;
    }
  }

  /**
   * Apply the current theme to the DOM
   */
  apply_theme() {
    // Determine effective theme
    const is_dark = this.custom_dark !== false && (this.custom_dark === true || this.prefers_dark);
    const theme_class = is_dark ? 'dark' : 'light';
    
    // Set on root element
    this.root_element.className = theme_class;
    
    // Store in localStorage for persistence
    try {
      localStorage.setItem('chemflow_theme', is_dark ? 'dark' : 'light');
    } catch (e) {
      // localStorage may be disabled or quotas exceeded
    }
    
    // Dispatch event for other components to react
    const event = new CustomEvent('theme-change', {
      detail: { theme: is_dark ? 'dark' : 'light', prefers_system: this.prefers_dark },
      bubbles: true
    });
    window.dispatchEvent(event);
  }

  /**
   * Set theme explicitly (overrides system preference)
   * @param {boolean} is_dark - True for dark mode, false for light mode
   */
  set_theme(is_dark) {
    this.custom_dark = is_dark;
    this.prefers_dark = false; // Disable system following when custom set
    this.apply_theme();
  }

  /**
   * Toggle between dark and light mode
   */
  toggle_theme() {
    const next_dark = !this.root_element.classList.contains('dark');
    this.set_theme(next_dark);
  }

  /**
   * Create theme toggle button HTML
   * @param {Object} [options] - Button options
   * @param {string} [options.text_on='Light'] - Text for light mode
   * @param {string} [options.text_off='Dark'] - Text for dark mode
   * @returns {HTMLButtonElement} - Created button
   */
  create_toggle_button(options = {}) {
    const text_on = options.text_on || 'Light';
    const text_off = options.text_off || 'Dark';
    
    const button = document.createElement('button');
    button.className = 'chemflow-theme-toggle';
    button.setAttribute('aria-label', 'Toggle dark mode');
    button.innerHTML = this._get_toggle_icon_text();
    
    button.addEventListener('click', () => {
      this.toggle_theme();
    });
    
    return button;
  }

  /**
   * Get toggle button text based on current theme
   * @returns {string} - Inner HTML content
   * @private */
  _get_toggle_icon_text() {
    const is_dark = this.root_element.classList.contains('dark');
    return is_dark ? text_on : text_off;
  }
}

/**
 * Create responsive layout helpers
 * Provides utility functions for responsive design
 */

export const Responsive = {
  /**
   * Check if current viewport matches a breakpoint
   * @param {string} breakpoint - 'xs', 'sm', 'md', 'lg', 'xl'
   * @returns {boolean} - True if matching
   */
  at_breakpoint(breakpoint) {
    const breakpoints = {
      xs: 0,
      sm: 640,
      md: 768,
      lg: 1024,
      xl: 1280
    };
    
    const width = window.innerWidth || document.documentElement.clientWidth;
    return width >= (breakpoints[breakpoint] || 0);
  },

  /**
   * Get current viewport width
   * @returns {number} - Width in pixels
   */
  get_width() {
    return window.innerWidth || document.documentElement.clientWidth;
  },

  /**
   * Get current breakpoint name
   * @returns {string} - Breakpoint name
   */
  get_breakpoint() {
    const width = this.get_width();
    const breakpoints = { xl: 1280, lg: 1024, md: 768, sm: 640, xs: 0 };
    
    for (const [bp, bw] of Object.entries(breakpoints)) {
      if (width >= bw) return bp;
    }
    return 'xs';
  },

  /**
   * Create responsive CSS grid template
   * @param {Array} columns - Number of columns per breakpoint, e.g., [1, 2, 3, 4, 6]
   * @returns {string} - CSS grid template string
   */
  grid_template(columns = [1, 2, 3, 4, 6]) {
    return `repeat(auto-fit, minmax(min(100vw, 1200px), 1fr))`;
  },

  /**
   * Debounce a function - limited to one call per timeout
   * @param {Function} func - Function to debounce
   * @param {number} wait - Wait time in milliseconds
   * @returns {Function} - Debounced function
   */
  debounce(func, wait) {
    let timeout;
    return function(...args) {
      clearTimeout(timeout);
      timeout = setTimeout(() => func.apply(this, args), wait);
    };
  }
};

/**
 * Initialize user interface components
 * Sets up theme, responsive behavior, and basic UI interactions
 * @param {Object} [options] - Initialization options
 * @param {boolean} [options.dark_mode=false] - Initial dark mode setting
 * @returns {Object} - Initialized UI components
 */
export function initialize_ui(options = {}) {
  const theme = new UI_Theme({ prefers_dark: !options.dark_mode, custom_dark: null });
  
  // Create and append theme toggle to header if exists
  const header = document.querySelector('.chemflow-header') || document.body;
  const toggle_btn = theme.create_toggle_button();
  
  // Insert at beginning of body or header
  if (header.children.length > 0) {
    header.prepend(toggle_btn);
  } else {
    document.body.insertBefore(toggle_btn, document.body.firstChild);
  }
  
  // Handle resize for responsive updates
  const handle_resize = Responsive.debounce(() => {
    // Could trigger layout recalculation here
  }, 250);
  
  window.addEventListener('resize', handle_resize);
  
  return {
    theme,
    responsive: Responsive,
    toggle_btn
  };
}

export default {
  UI_Theme,
  Responsive,
  initialize_ui
};