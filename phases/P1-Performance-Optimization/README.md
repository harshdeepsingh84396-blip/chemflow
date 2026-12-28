# P1: Performance Optimization

**Focus:** 2x faster calculations, optimized Antoine/Psat, caching, adaptive DAE solver

**Files to create:**
- `src/plugins/optimize/dae.mjs` - Adaptive-timestep DAE solver
- `src/plugins/optimize/performance_benchmarks.mjs` - Benchmark suite
- `src/plugins/optimize/cache.mjs` - Calculation caching mechanism

**Key Changes:**
- Optimize Antoine equation and Psat calculations
- Implement calculation caching for repeated operations
- Profile and optimize critical code paths
- Adaptive-timestep DAE solver