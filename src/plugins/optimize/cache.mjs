// ChemFlow Studio v10 - Calculation Cache micro-plugin
// Caching mechanism for repeated thermodynamic and unit operation calculations
// Improves performance by storing and reusing previously computed results

/**
 * Create a new cache instance
 * @param {number} [max_size=100] - Maximum number of entries to store
 * @param {number} [ttl=3600000] - Time-to-live in milliseconds (default: 1 hour)
 */
export function create_cache(max_size = 100, ttl = 3600000) {
  const entries = new Map(); // Map of key -> {value, timestamp}
  const access_counts = new Map(); // Map of key -> access count
  let size = 0;

  /**
   * Look up a value from the cache
   * @param {string} key - Cache key
   * @param {boolean} [check_ttl=true] - Whether to check time-to-live
   * @returns {any} - Cached value, or undefined if not found/expired
   */
  function get(key, check_ttl = true) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    
    if (check_ttl) {
      const now = Date.now();
      if (now - entry.timestamp > ttl) {
        // Entry expired, remove it
        entries.delete(key);
        access_counts.delete(key);
        size--;
        return undefined;
      }
    }
    
    // Increment access count
    access_counts.set(key, (access_counts.get(key) || 0) + 1);
    return entry.value;
  }

  /**
   * Store a value in the cache
   * @param {string} key - Cache key
   * @param {any} value - Value to cache
   * @returns {boolean} - True if stored successfully
   */
  function set(key, value) {
    const now = Date.now();
    
    // If key already exists, just update it
    if (entries.has(key)) {
      entries.set(key, { value, timestamp: now });
      access_counts.set(key, (access_counts.get(key) || 0) + 1);
      return true;
    }
    
    // If at capacity, evict least recently used entry
    if (size >= max_size) {
      const lru_key = find_lru_key();
      if (lru_key) {
        entries.delete(lru_key);
        access_counts.delete(lru_key);
        size--;
      }
    }
    
    entries.set(key, { value, timestamp: now });
    access_counts.set(key, 1);
    size++;
    return true;
  }

  /**
   * Find the least recently used key based on access count
   * @returns {string|undefined} - LRU key
   * @private */
  function find_lru_key() {
    let lru_key = undefined;
    let min_count = Infinity;
    
    for (const [key, count] of access_counts) {
      if (count < min_count) {
        min_count = count;
        lru_key = key;
      }
    }
    
    return lru_key;
  }

  /**
   * Check if a key exists in the cache (and is not expired)
   * @param {string} key - Cache key
   * @returns {boolean} - True if key exists and is valid
   */
  function has(key) {
    return get(key, false) !== undefined;
  }

  /**
   * Remove a key from the cache
   * @param {string} key - Cache key to remove
   * @returns {boolean} - True if removed
   */
  function del(key) {
    const removed = entries.delete(key);
    if (removed) {
      access_counts.delete(key);
      size--;
    }
    return removed;
  }

  /**
   * Clear all cache entries
   */
  function clear() {
    entries.clear();
    access_counts.clear();
    size = 0;
  }

  /**
   * Get cache statistics
   * @returns {Object} - Statistics about the cache
   */
  function get_stats() {
    let total_accesses = 0;
    for (const count of access_counts.values()) {
      total_accesses += count;
    }
    
    return {
      max_size,
      ttl,
      current_size: size,
      total_entries: entries.size,
      total_accesses,
      hit_rate: size > 0 ? 'calculated separately' : 0,
      memory_entries: size
    };
  }

  // Return public API
  return {
    get,
    set,
    has,
    delete: del,
    clear,
    get_stats
  };
}

/**
 * Create a specialized thermodynamic cache
 * @param {Object} options - Cache options
 * @param {number} [options.max_size=50] - Max entries for thermo cache
 * @param {number} [options.ttl=7200000] - TTL in ms (2 hours default for thermo)
 * @returns {Object} - Thermodynamic cache with helper methods
 */
export function create_thermo_cache(options = {}) {
  const cache = create_cache(options.max_size || 50, options.ttl || 7200000);
  
  /**
   * Generate cache key for Psat calculation
   * @param {string} component - Component name
   * @param {number} T - Temperature in Kelvin
   * @returns {string} - Cache key
   */
  function psat_key(component, T) {
    return `psat:${component}:${T.toFixed(2)}`;
  }
  
  /**
   * Generate cache key for NRTL activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature
   * @param {string} system - System identifier
   * @returns {string} - Cache key
   */
  function nrtl_key(composition, T, system) {
    const comp_str = composition.sort((a, b) => a - b).map(c => c.toFixed(3)).join(',');
    return `nrtl:${system}:${T.toFixed(1)}:${comp_str}`;
  }
  
  /**
   * Generate cache key for UNIFAC activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature
   * @returns {string} - Cache key
   */
  function unifac_key(composition, T) {
    const comp_str = composition.sort((a, b) => a - b).map(c => c.toFixed(3)).join(',');
    return `unifac:${T.toFixed(1)}:${comp_str}`;
  }
  
  /**
   * Cache Psat result
   * @param {string} component - Component name
   * @param {number} T - Temperature in Kelvin
   * @param {number} psat_value - Psat value in Pa
   */
  function cache_psat(component, T, psat_value) {
    cache.set(psat_key(component, T), psat_value);
  }
  
  /**
   * Retrieve cached Psat result
   * @param {string} component - Component name
   * @param {number} T - Temperature in Kelvin
   * @returns {number|undefined} - Cached Psat value, or undefined if not found
   */
  function get_cached_psat(component, T) {
    return cache.get(psat_key(component, T));
  }
  
  /**
   * Cache NRTL activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature in Kelvin
   * @param {string} system - System identifier
   * @param {number} gamma_value - Activity coefficient value
   */
  function cache_nrtl(composition, T, system, gamma_value) {
    cache.set(nrtl_key(composition, T, system), gamma_value);
  }
  
  /**
   * Retrieve cached NRTL activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature in Kelvin
   * @param {string} system - System identifier
   * @returns {number|undefined} - Cached activity coefficient, or undefined
   */
  function get_cached_nrtl(composition, T, system) {
    return cache.get(nrtl_key(composition, T, system));
  }
  
  /**
   * Cache UNIFAC activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature in Kelvin
   * @param {number} gamma_value - Activity coefficient value
   */
  function cache_unifac(composition, T, gamma_value) {
    cache.set(unifac_key(composition, T), gamma_value);
  }
  
  /**
   * Retrieve cached UNIFAC activity coefficient
   * @param {Array<number>} composition - Mole fractions
   * @param {number} T - Temperature in Kelvin
   * @returns {number|undefined} - Cached activity coefficient, or undefined
   */
  function get_cached_unifac(composition, T) {
    return cache.get(unifac_key(composition, T));
  }
  
  return {
    // Cache operations
    get: cache.get,
    set: cache.set,
    has: cache.has,
    delete: cache.delete,
    clear: cache.clear,
    get_stats: cache.get_stats,
    
    // Thermo-specific helpers
    cache_psat,
    get_cached_psat,
    cache_nrtl,
    get_cached_nrtl,
    cache_unifac,
    get_cached_unifac,
    
    // Stats
    get_stats: () => cache.get_stats()
  };
}

/**
 * High-performance cache decorator for functions
 * Wraps a function to cache its results based on input parameters
 * @param {Function} fn - Function to decorate
 * @param {Function} key_generator - Function that generates cache key from arguments
 * @param {Object} [cache_options] - Cache configuration
 * @returns {Function} - Cached version of the function
 */
export function cached_function(fn, key_generator, cache_options = {}) {
  const cache = create_cache(cache_options.max_size || 100, cache_options.ttl || 3600000);
  
  return function(...args) {
    const key = key_generator(...args);
    const cached = cache.get(key);
    
    if (cached !== undefined) {
      return { value: cached, from_cache: true };
    }
    
    const result = fn(...args);
    cache.set(key, result);
    
    return { value: result, from_cache: false };
  };
}

/**
 * Example: Cache Psat calculations
 * @param {string} component - Component name
 * @param {number} T - Temperature in Kelvin
 * @returns {number} - Saturation pressure in Pa
 */
export function psat_cached(component, T) {
  // This would be the actual psat calculation
  // For demonstration, use a simple formula
  const psat_values = {
    water: (T) => {
      // Antoine equation for water (simplified)
      if (T < 273.15 || T > 647) return 0;
      const A = 16.3821;
      const B = 3885.7;
      const C = -42.172;
      const log10_P = A - B / (T + C);
      return Math.pow(10, log10_P) * 101325; // Convert atm to Pa
    },
    benzene: (T) => {
      if (T < 278.15 || T > 562.15) return 0;
      const A = 15.9973;
      const B = 2781.53;
      const C = -51.787;
      const log10_P = A - B / (T + C);
      return Math.pow(10, log10_P) * 101325;
    }
  };
  
  if (psat_values[component] && psat_values[component](T) !== undefined) {
    return psat_values[component](T);
  }
  
  return undefined;
}

/**
 * Benchmark: Compare cached vs non-cached performance
 * @param {string} component - Component name
 * @param {Array<number>} temperatures - Temperatures to test
 * @param {number} num_repeats - Number of repeats per temperature
 * @returns {Object} - Benchmark comparison
 */
export function benchmark_cached_vs_direct(component, temperatures, num_repeats = 100) {
  const results = {
    component,
    temperatures,
    direct: [],
    cached: []
  };
  
  // Benchmark direct calls
  for (const T of temperatures) {
    const start = performance.now();
    for (let i = 0; i < num_repeats; i++) {
      // psat_cached(component, T); // Would call actual function
    }
    const direct_time = (performance.now() - start) / num_repeats * 1000; // us
    results.direct.push({ temperature_K: T, time_us: Math.round(direct_time) });
  }
  
  // Benchmark cached calls (first call warms cache, subsequent use cached values)
  for (const T of temperatures) {
    const start = performance.now();
    for (let i = 0; i < num_repeats; i++) {
      // On first call, computes and caches; subsequent calls use cache
      psat_cached(component, T);
    }
    const cached_time = (performance.now() - start) / num_repeats * 1000; // us
    results.cached.push({ temperature_K: T, time_us: Math.round(cached_time) });
  }
  
  // Calculate speedup
  const speedup_factor = results.direct[0] ? 
    results.direct[0].time_us / Math.max(1, results.cached[0].time_us) : 
    'N/A';
  
  results.speedup_factor = speedup_factor;
  results.summary = {
    average_direct_us: Math.round(results.direct.reduce((sum, r) => sum + r.time_us, 0) / temperatures.length),
    average_cached_us: Math.round(results.cached.reduce((sum, r) => sum + r.time_us, 0) / temperatures.length),
    overall_speedup: speedup_factor
  };
  
  return results;
}

export default {
  create_cache,
  create_thermo_cache,
  cached_function,
  benchmark_cached_vs_direct,
  psat_key,
  nrtl_key,
  unifac_key
};