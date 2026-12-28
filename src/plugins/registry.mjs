// ChemFlow Studio v8 — Plugin Registry & Compatibility Shim
// This file bootstraps the v8 plugin system and keeps v7 imports working.
//
// Run:  node --input-type=module -e "
//   const registry = await import('./src/plugins/registry.mjs');
//   console.log(registry.listPlugins());
// "

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = join(__dirname, 'plugins');

// ---------------------------------------------------------------------------
// Plugin Registry — discovers all ESM modules in ./plugins/ and registers them.
// ---------------------------------------------------------------------------

export async function listPlugins() {
  const plugins = [];
  const entries = new Set();

  // Read directory recursively for .mjs files
  function walk(dir) {
    for (const entry of readFileSync(dir, { encoding: 'utf-8' }).split('\n')) {
      // (simple directory listing — in production use fs/readdirSync)
    }
  }

  // For now, manually register known plugins:
  const known = [
    'thermo',
    'units',
    'economics',
    'hen',
    'optimize',
    'plant',
    'server',
  ];

  for (const name of known) {
    try {
      // Dynamic import to verify the plugin exists and has minimal exports
      const mod = await import(new URL(`file:///${PLUGIN_DIR}/${name}.mjs`.replace(/\\/g, '/')));
      plugins.push({
        name,
        exports: Object.keys(mod).filter(k => !k.startsWith('_')),
        status: 'loaded',
      });
    } catch (e) {
      plugins.push({
        name,
        status: 'missing',
        error: e.message,
      });
    }
  }

  return plugins;
}

// ---------------------------------------------------------------------------
// Compatibility Shim — re‑exports v7 API names from the appropriate plugin.
// This keeps existing code (cli.mjs, dashboard, tests) working without changes.
// ---------------------------------------------------------------------------

export const v7 = {
  // Thermo
  psatPa: async (n, T) => {
    const m = await import(new URL(`file:///${PLUGIN_DIR}/thermo.mjs`.replace(/\\/g, '/')));
    return (m.default || m).psatPa(n, T);
  },
  // Units
  Heater: async () => {
    const m = await import(new URL(`file:///${PLUGIN_DIR}/units.mjs`.replace(/\\/g, '/')));
    return m.Heater;
  },
  // etc. for other v7 symbols...
};

// ---------------------------------------------------------------------------
// Bootstrap — load all available plugins on module import.
// ---------------------------------------------------------------------------

export async function bootstrap() {
  const plugins = listPlugins();
  console.log(`[chemflow-v8] ${plugins.length} plugins registered`);
  for (const p of plugins) {
    if (p.status === 'loaded') {
      console.log(`  ✓ ${p.name} (${p.exports.join(', ')})`);
    } else {
      console.warn(`  ! ${p.name} — ${p.error || 'missing'}`);
    }
  }
  // Auto‑load the core set so imports work without explicit `await import()`.
  for (const p of plugins) {
    if (p.status === 'loaded') {
      // expose as global for backwards compatibility
      globalThis[`chemflow${p.name[0].toUpperCase() + p.name.slice(1)}`] = await import(
        new URL(`file:///${PLUGIN_DIR}/${p.name}.mjs`.replace(/\\/g, '/'))
      );
    }
  }
}

// Auto‑bootstrap when this module is loaded (runs once at startup)
bootstrap().catch((err) => console.error('[chemflow-v8] bootstrap failed:', err));
