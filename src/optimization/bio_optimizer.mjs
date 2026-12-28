// Bio-Inspired & Derivative-Free Process Optimizer (PSO + Genetic Algorithm)
// ESM JavaScript with seeded PRNG for 100% reproducible optimization

/**
 * Seeded Pseudorandom Number Generator (Xorshift64*) for reproducibility
 */
class SeededPRNG {
  constructor(seed = 1) {
    // State: 4 x 32-bit integers
    this.s0 = seed & 0xffffffff
    this.s1 = (seed * 1664525 + 1013904223) & 0xffffffff
    this.s2 = (seed * 1664525 + 1013904223) & 0xffffffff
    this.s3 = (seed * 1664525 + 1013904223) & 0xffffffff
  }

  /**
   * Generate next uniform random in [0, 1)
   */
  next() {
    return (this.nextInt() >>> 0) / 0x100000000
  }

  /**
   * Generate next uniform random integer in [0, 2^32)
   */
  nextInt() {
    // Xorshift64* algorithm
    const s1 = this.s1
    const s0 = this.s0
    this.s0 = (s0 & 0xffffffff) ^ ((s0 << 24) ^ (s1 ^ (s1 >>> 6) ^ (s0 << 16)))
    this.s1 = (this.s0 & 0xffffffff) ^ ((this.s1 & 0xffffffff) ^ ((this.s1 << 14) & 0xffffffff))
    this.s2 = (this.s1 & 0xffffffff) ^ ((this.s2 & 0xffffffff) ^ ((this.s2 << 27) & 0xffffffff))
    this.s3 = (this.s2 & 0xffffffff) ^ ((this.s3 & 0xffffffff) ^ ((this.s3 << 30) & 0xffffffff))
    return (this.s3 & 0xffffffff) | 0
  }

  /**
   * Generate random float in [min, max)
   */
  nextFloat(min = 0, max = 1) {
    return min + (max - min) * this.next()
  }

  /**
   * Generate random element from array
   */
  choose(arr) {
    return arr[Math.floor(this.next() * arr.length)]
  }
}

/**
 * Particle Swarm Optimization (PSO)
 * @param {Function} objective - Objective to minimize
 * @param {number[]} bounds - Array of [min, max] pairs per dimension
 * @param {object} opts - Options: popSize, iters, c1, c2, w, seed
 * @returns {object} - Best solution found
 */
function particleSwarmOptimize(objective, bounds, opts = {}) {
  const dimension = bounds.length
  const popSize = opts.popSize ?? 50
  const iters = opts.iters ?? 200
  const c1 = opts.c1 ?? 2.0 // cognitive constant
  const c2 = opts.c2 ?? 2.0 // social constant
  const w = opts.w ?? 0.729 // inertia weight

  // Initialize PRNG with seed for reproducibility
  const prng = new SeededPRNG(opts.seed ?? 42)

  // Initialize particle swarm
  let particles = []
  let velocities = []

  for (let i = 0; i < popSize; i++) {
    const position = bounds.map(([min, max]) => prng.nextFloat(min, max))
    const velocity = bounds.map(() => prng.nextFloat(-1, 1))
    particles.push(position)
    velocities.push(velocity)
  }

  // Evaluate initial positions
  let pBestPositions = [...particles]
  let pBestScores = particles.map(pos => objective(pos))
  let gBestIndex = pBestScores.indexOf(Math.min(...pBestScores))
  let gBestPosition = [...pBestPositions[gBestIndex]]
  let gBestScore = pBestScores[gBestIndex]

  // PSO main loop
  for (let iter = 0; iter < iters; iter++) {
    for (let i = 0; i < popSize; i++) {
      // Clip velocity and position to bounds
      for (let d = 0; d < dimension; d++) {
        // Velocity clamping
        const vMax = Math.abs(bounds[d][1] - bounds[d][0]) * 0.5
        velocities[i][d] = Math.max(-vMax, Math.min(vMax, velocities[i][d]))

        // Update position
        velocities[i][d] =
          w * velocities[i][d] +
          c1 * prng.next() * (pBestPositions[i][d] - particles[i][d]) +
          c2 * prng.next() * (gBestPosition[d] - particles[i][d])

        particles[i][d] += velocities[i][d]

        // Box bound handling
        if (particles[i][d] < bounds[d][0]) particles[i][d] = bounds[d][0]
        if (particles[i][d] > bounds[d][1]) particles[i][d] = bounds[d][1]
      }

      // Evaluate new position
      const score = objective(particles[i])

      // Update personal best
      if (score < pBestScores[i]) {
        pBestPositions[i] = [...particles[i]]
        pBestScores[i] = score
      }

      // Update global best
      if (score < gBestScore) {
        gBestPosition = [...particles[i]]
        gBestScore = score
        gBestIndex = i
      }
    }
  }

  return {
    best: gBestPosition,
    bestScore: gBestScore,
    iterations: iters,
    method: 'PSO'
  }
}

/**
 * Genetic Algorithm (GA) Optimizer
 * @param {Function} objective - Objective to minimize
 * @param {number[]} bounds - Array of [min, max] pairs per dimension
 * @param {object} opts - Options: popSize, generations, mutationRate, eliteSize, seed
 * @returns {object} - Best solution found
 */
function geneticAlgorithmOptimize(objective, bounds, opts = {}) {
  const dimension = bounds.length
  const popSize = opts.popSize ?? 100
  const generations = opts.generations ?? 100
  const mutationRate = opts.mutationRate ?? 0.1
  const eliteSize = opts.eliteSize ?? Math.floor(popSize / 10)
  const prng = new SeededPRNG(opts.seed ?? 123)

  // Initialize population uniformly within bounds
  let population = []
  for (let i = 0; i < popSize; i++) {
    const individual = bounds.map(([min, max]) => prng.nextFloat(min, max))
    population.push(individual)
  }

  // Helper: tournament selection
  function tournamentSelect(candidates = 3) {
    const pool = population.sort(() => prng.next() - 0.5).slice(0, candidates)
    return pool[0]
  }

  // Helper: blend crossover (BLX-alpha)
  function crossover(parentA, parentB, alpha = 0.5) {
    const child = []
    for (let d = 0; d < dimension; d++) {
      const lo = Math.min(parentA[d], parentB[d])
      const hi = Math.max(parentA[d], parentB[d])
      const range = hi - lo
      const a = lo - alpha * range
      const b = hi + alpha * range
      child[d] = prng.nextFloat(a, b)
    }
    return child
  }

  // Helper: Gaussian mutation
  function mutate(individual) {
    return individual.map((gene, d) => {
      if (prng.next() < mutationRate) {
        const width = bounds[d][1] - bounds[d][0]
        const perturbation = prng.nextFloat(-width * 0.5, width * 0.5)
        return Math.max(bounds[d][0], Math.min(bounds[d][1], gene + perturbation))
      }
      return gene
    })
  }

  // Main evolution loop
  let bestIndividual = [...population[0]]
  let bestScore = objective([...population[0]])

  for (let gen = 0; gen < generations; gen++) {
    // Evaluate population
    const scores = population.map(ind => objective(ind))

    // Track best
    for (let i = 0; i < popSize; i++) {
      if (scores[i] < bestScore) {
        bestScore = scores[i]
        bestIndividual = [...population[i]]
      }
    }

    // Create next generation
    const nextGen = []

    // Elitism: preserve best individuals
    const sortedIndices = population
      .map((ind, i) => ({ ind, score: scores[i] }))
      .sort((a, b) => a.score - b.score)
    for (let i = 0; i < eliteSize; i++) {
      nextGen.push([...sortedIndices[i].ind])
    }

    // Generate rest via crossover and mutation
    while (nextGen.length < popSize) {
      const parentA = tournamentSelect()
      const parentB = tournamentSelect()
      const child = crossover(parentA, parentB)
      nextGen.push(mutate(child))
    }

    population = nextGen
  }

  return {
    best: bestIndividual,
    bestScore: bestScore,
    generations: generations,
    method: 'GA'
  }
}

/**
 * Quadratic penalty function for inequality constraints
 * @param {Function} objective - Original objective function
 * @param {number[][]} bounds - Decision variable bounds [[min, max], ...]
 * @param {Function} constraints - Constraint function: (x) => { violation: number }
 *   where violation > 0 means constraint is violated
 * @returns {Function} - Penalized objective function
 */
function penaltyObjective(objective, bounds, constraints) {
  // Handle opts pattern where constraints may be in an options object
  let constraintFn = constraints
  if (constraints && typeof constraints === 'object' && constraints.violation) {
    constraintFn = constraints.violation
  }

  return function penalizedObjective(x) {
    const baseScore = objective(x)

    // If no constraints, return base score
    if (!constraintFn) return baseScore

    // Compute constraint violations
    let totalViolation = 0
    // Handle both array and single constraint forms
    const constraintList = Array.isArray(constraintFn) ? constraintFn : [constraintFn]

    for (const constraint of constraintList) {
      const result = constraint(x)
      if (result && typeof result.violation !== 'undefined') {
        totalViolation += result.violation
      } else if (typeof result === 'number') {
        // Assume positive = violation
        if (result > 0) totalViolation += result
      }
    }

    // Quadratic penalty: P(x) = f(x) + ρ * Σ(violation_i)^2
    const rho = 10.0 // Penalty coefficient
    return baseScore + rho * totalViolation ** 2
  }
}

/**
 * Run What-If scenarios: batch evaluate 1000+ parameter scenarios
 * @param {Function} objective - Objective function to evaluate
 * @param {number[][]} bounds - Decision variable bounds
 * @param {number} nScenarios - Number of scenarios to evaluate (default 1000)
 * @param {object} opts - Additional options: seed, constraint function
 * @returns {object} - Summary stats and sensitive parameters
 */
function runWhatIfScenarios(objective, bounds, nScenarios = 1000, opts = {}) {
  const prng = new SeededPRNG(opts.seed ?? 42)
  const constraints = opts.constraints

  // Generate random scenarios within bounds
  const results = []
  for (let i = 0; i < nScenarios; i++) {
    const scenario = bounds.map(([min, max]) => prng.nextFloat(min, max))
    const penaltyObj = penaltyObjective(objective, bounds, constraints)
    const score = penaltyObj(scenario)
    results.push({
      scenario,
      score
    })
  }

  // Compute statistics
  const scores = results.map(r => r.score)
  const scoreArray = [...scores].sort((a, b) => a - b)

  const worst = scoreArray[scoreArray.length - 1]
  const best = scoreArray[0]
  const mean =
    scores.reduce((sum, s) => sum + s, 0) / scores.length

  // Compute sensitivity: variance of scores when perturbing each parameter
  const nVars = bounds.length
  const baseScores = results.map(r => r.score)

  // Simple sensitivity: compute range of scores when varying one parameter
  const sensitivity = []
  for (let d = 0; d < nVars; d++) {
    let minPerturbed = Infinity
    let maxPerturbed = -Infinity

    for (const r of results) {
      const perturbed = [...r.scenario]
      const range = bounds[d][1] - bounds[d][0]
      perturbed[d] = bounds[d][0] + range * 0.25 // 25% point
      const penaltyObj = penaltyObjective(objective, bounds, constraints)
      const p = penaltyObj(perturbed)
      minPerturbed = Math.min(minPerturbed, p)
      maxPerturbed = Math.max(maxPerturbed, p)
    }

    sensitivity.push({
      variable: d,
      range: bounds[d][1] - bounds[d][0],
      scoreRange: maxPerturbed - minPerturbed,
      minPerturbed,
      maxPerturbed
    })
  }

  // Sort by sensitivity (descending)
  sensitivity.sort((a, b) => b.scoreRange - a.scoreRange)

  return {
    nScenarios,
    best: { score: best, scenario: results.find(r => r.score === best).scenario },
    worst: { score: worst, scenario: results.find(r => r.score === worst).scenario },
    mean,
    sensitivity,
    methods: ['PSO', 'GA', 'Penalty Objective']
  }
}

// Export all functions for ESM
export { particleSwarmOptimize, geneticAlgorithmOptimize, penaltyObjective, runWhatIfScenarios }
