// ChemFlow Studio v10 - FAQ
// Frequently asked questions

export const faq = {
  version: '10.0.0',

  // General questions
  general: [
    {
      question: 'What makes ChemFlow Studio different from HYSYS?',
      answer: 'ChemFlow Studio is a pure Node.js process simulation platform with zero external dependencies, while HYSYS is a commercial Windows application. ChemFlow Studio focuses on modular micro-plugins, full regulatory compliance suite (ASME/API), economic feasibility with Monte Carlo convergence, and responsive UI/UX with dark mode. It runs on any OS with Node.js 20+.'
    },
    {
      question: 'Is ChemFlow Studio suitable for production use?',
      answer: 'Yes - v10 includes full regulatory compliance (ASME/API 510), economic analysis with Monte Carlo convergence, and 141/141 test suite coverage. Designed for production process simulation with documented APIs and CI/CD pipeline.'
    },
    {
      question: 'Can I use ChemFlow Studio with Python?',
      answer: 'There is an optional Python bridge flag (ENABLE_PYTHON_BRIDGE) that can be enabled for additional capabilities like Cantera integration. Otherwise, all functionality is available through native Node.js built-ins.'
    },
    {
      question: 'How do I cite ChemFlow Studio in my publications?',
      answer: 'Reference as: "ChemFlow Studio v10.0.0 - A modular process simulation framework in Node.js" with the appropriate repository reference.'
    },
    {
      question: 'What are the system requirements?',
      answer: 'Node.js >= 20, any OS (Windows, macOS, Linux). No external dependencies - all functionality uses Node.js built-ins.'
    }
  ],

  // Installation questions
  installation: [
    {
      question: 'Why am I getting module not found errors?',
      answer: 'Ensure you are running with Node.js 20+ and using ESM (type:module in package.json or --input-type=module flag). All modules use ES module syntax (import/export).'
    },
    {
      question: 'How do I enable the Python bridge?',
      answer: 'Set the environment variable ENABLE_PYTHON_BRIDGE=1 before running ChemFlow Studio. This scaffolds python/flash.py for Cantera/Python integration.'
    },
    {
      question: 'Can I run ChemFlow Studio on Linux/macOS?',
      answer: 'Yes - ChemFlow Studio is platform-independent and runs on any OS with Node.js 20+. All modules use Node.js built-ins only.'
    },
    {
      question: 'I get an error about missing peerDependencies. What now?',
      answer: 'ChemFlow Studio has zero external dependencies. This error may come from a plugin or dependency check - ensure you're running from the correct directory and using Node.js built-in modules only.'
    }
  ],

  // Usage questions
  usage: [
    {
      question: 'How do I start the dashboard?',
      answer: 'Run: node server.mjs. The dashboard will be available at http://127.0.0.1:3000. Use the desktop shortcut ChemFlow_QuickStart.bat for a menu system.'
    },
    {
      question: 'How do I run the test suite?',
      answer: 'Run: node --test tests/chemflow.test.mjs (77 baseline tests) or node --test tests/chemflow-expanded.test.mjs + node --test tests/edge-cases-expanded.test.mjs (141 total tests).'
    },
    {
      question: 'Can I use ChemFlow Studio commercially?',
      answer: 'Yes - ChemFlow Studio is released under the MIT license. Free for commercial and non-commercial use.'
    },
    {
      question: 'How do I enable dark mode?',
      answer: 'The dashboard automatically detects system preference. Alternatively, use the theme toggle button or set theme via UI_Theme.set_theme(true/false).'
    },
    {
      question: 'What\'s the difference between v8, v9, and v10?',
      answer: 'v7 (demo), v8 (modular plugins), v9 (micro-plugin refactor), v10 (production-ready). v10 is fully additive - v8 API names remain functional through compatibility shim. v9 → v10 has no breaking changes. 36+ new micro-plugin modules added in v10.'
    }
  ],

  // Performance questions
  performance: [
    {
      question: 'How much faster are calculations in v10?',
      answer: 'P1 performance optimizations target 2x faster critical calculations through Antoine equation optimization, calculation caching, and adaptive-timestep DAE solver implementation.'
    },
    {
      question: 'What is the test suite coverage?',
      answer: 'v10 includes 141 tests covering thermodynamics, unit operations, economics, regulatory compliance, optimization, and edge cases. Baseline v9 had 77 tests, expanded with 64 new tests.'
    },
    {
      question: 'Does ChemFlow Studio use GPU acceleration?',
      answer: 'No - ChemFlow Studio uses Node.js built-ins only (pure JavaScript). No GPU or external library dependencies. Performance optimizations are algorithmic, not hardware-accelerated.'
    }
  ],

  // Licensing and support
  licensing: [
    {
      question: 'What license is ChemFlow Studio under?',
      answer: 'ChemFlow Studio is released under the MIT license. See the LICENSE file in the repository for full terms.'
    },
    {
      question: 'How do I get support?',
      answer: '1. Check the FAQ above for common issues\n2. Run the test suite to verify baseline functionality\n3. Review the documentation docs/ directory\n4. Open an issue on the GitHub repository if problem persists'
    }
  ]
};

export default faq;