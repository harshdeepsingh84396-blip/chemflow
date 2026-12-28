// ChemFlow Studio v9 - Differential Evolution micro-population-based global optimizer

export function differentialEvolution(fn, bounds, popSize = 50, generations = 100, F = 0.8, CR = 0.9) {
  // Differential Evolution optimization algorithm
  // fn: objective function to minimize
  // bounds: [[min1, max1], [min2, max2], ...]
  // F: mutation factor (0.5-1.0)
  // CR: crossover probability (0-1)
  
  const dim = bounds.length;
  
  // Initialize population
  const population = [];
  for (let i = 0; i < popSize; i++) {
    const individual = bounds.map(([min, max]) => {
      return min + Math.random() * (max - min);
    });
    population.push(individual);
  }
  
  let bestFitness = Infinity;
  let bestIndividual = null;
  
  for (let gen = 0; gen < generations; gen++) {
    for (let i = 0; i < popSize; i++) {
      // Mutation: pick 3 distinct random individuals
      let candidates = [];
      while (candidates.length < 3) {
        const idx = Math.floor(Math.random() * popSize);
        if (idx !== i && !candidates.includes(idx)) candidates.push(idx);
      }
      const a = candidates[0];
      const b = candidates[1];
      const c = candidates[2];
      
      // Mutant vector
      const mutant = population[a].map((_, j) => population[c][j] + F * (population[b][j] - population[a][j]));
      
      // Crossover
      const trial = mutant.map((_, j) => Math.random() < CR ? mutant[j] : population[i][j]);
      
      // Boundary check
      const feasible = trial.map((val, j) => Math.max(bounds[j][0], Math.min(bounds[j][1], val)));
      
      // Selection
      const fitnessCurrent = fn(population[i]);
      const fitnessTrial = fn(feasible);
      
      if (fitnessTrial < fitnessCurrent) {
        population[i] = feasible;
        if (fitnessTrial < bestFitness) {
          bestFitness = fitnessTrial;
          bestIndividual = [...feasible];
        }
      }
    }
  }
  
  return {
    x: bestIndividual,
    value: bestFitness
  };
}
