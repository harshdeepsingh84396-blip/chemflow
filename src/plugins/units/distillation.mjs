// ChemFlow Studio - distillation plugin (MIT License)
// Multicomponent distillation column delegating to the rigorous MESH solver
// while keeping the DistillationColumn class API backward compatible.

import { solveRigorousMESH } from './rigorous_mesh.mjs';

export class DistillationColumn {
  constructor(options = {}) {
    this.stages = options.stages || 10; // total stages including condenser & reboiler
    this.feed_stage = options.feed_stage || Math.floor(this.stages / 2);
    this.reflux_ratio = options.reflux_ratio || 1.5;
    this.q_feed = options.q_feed !== undefined ? options.q_feed : 1.0; // 1 = saturated liquid
    this.top_pressure = options.top_pressure || 1.01325; // bar
    this.bottom_pressure = options.bottom_pressure || this.top_pressure; // bar
    this.top_composition = options.top_composition || 0.95; // mole fraction light key (legacy field)
    this.bottom_composition = options.bottom_composition || 0.05;
    this.feed_composition = options.feed_composition !== undefined ? options.feed_composition : 0.5;
    this.feed_temperature = options.feed_temperature || 365; // K

    // Rigorous MESH options
    this.components = options.components || ['benzene', 'toluene'];
    this.thermoModel = options.thermoModel || 'PR';
    this.condenserType = options.condenserType || 'total';
    this.feed_flow_mol_s = options.feed_flow_mol_s || 100;
    this.distillateRate = options.distillateRate !== undefined
      ? options.distillateRate
      : 0.5 * this.feed_flow_mol_s;
    this.ions = options.ions || null;

    if (options.feed_z && typeof options.feed_z === 'object') {
      this.feed_z = { ...options.feed_z };
      this.components = options.components || Object.keys(this.feed_z);
    } else if (this.components.length === 2) {
      const lk = this.components[0];
      const hk = this.components[1];
      const zLk = Math.max(0, Math.min(1, Number(this.feed_composition)));
      this.feed_z = { [lk]: zLk, [hk]: 1 - zLk };
    } else {
      const eq = 1 / this.components.length;
      this.feed_z = {};
      for (const c of this.components) this.feed_z[c] = eq;
    }

    this.results = {};
  }

  /**
   * Perform complete rigorous MESH distillation column simulation.
   * @returns {Promise<Object>} Simulation results
   */
  async simulate() {
    const pressure_Pa = this.top_pressure * 1e5;
    const mesh = solveRigorousMESH({
      components: this.components,
      feed: {
        m_dot_mol_s: this.feed_flow_mol_s,
        z: this.feed_z,
        T_K: this.feed_temperature,
        q: this.q_feed,
      },
      nStages: this.stages,
      feedStage: this.feed_stage,
      refluxRatio: this.reflux_ratio,
      distillateRate: this.distillateRate,
      pressure_Pa,
      condenserType: this.condenserType,
      thermoModel: this.thermoModel,
      ions: this.ions,
    });

    const lightKey = this.components[0];
    const compositions_top = mesh.stages.map((s) => s.y[lightKey] || 0);
    const compositions_bottom = mesh.stages.map((s) => s.x[lightKey] || 0);
    const topComp = mesh.distillate.composition[lightKey] || 0;
    const botComp = mesh.bottoms.composition[lightKey] || 0;

    this.results = {
      // Backward-compatible legacy fields
      stages: this.stages,
      reflux_ratio: this.reflux_ratio,
      top_composition: topComp,
      bottom_composition: botComp,
      feed_composition: this.feed_z[lightKey] !== undefined ? this.feed_z[lightKey] : this.feed_composition,
      top_pressure: this.top_pressure,
      bottom_pressure: this.bottom_pressure,
      compositions_top,
      compositions_bottom,
      convergence: mesh.converged ? 'converged' : 'max_iterations',
      stages_analyzed: this.stages,

      // Full rigorous MESH results
      converged: mesh.converged,
      iterations: mesh.iterations,
      thermoModel: mesh.thermoModel,
      condenserType: mesh.condenserType,
      feedStage: mesh.feedStage,
      distillate: mesh.distillate,
      bottoms: mesh.bottoms,
      duties: mesh.duties,
      stage_profiles: mesh.stages,
      residuals: mesh.residuals,
      equationTrail: mesh.equationTrail,
    };

    return this.results;
  }

  /**
   * Get summary of key design parameters
   * @returns {Object} Summary
   */
  getSummary() {
    if (!this.results || Object.keys(this.results).length === 0) {
      return { note: 'Run simulate() first' };
    }

    return {
      column_type: 'rigorous MESH (Wang-Henke)',
      thermo_model: this.results.thermoModel || this.thermoModel,
      convergence: this.results.convergence,
      iterations: this.results.iterations,
      total_stages: this.stages,
      feed_stage: this.feed_stage,
      reflux_ratio: this.reflux_ratio,
      top_product_composition: this.results.top_composition,
      bottom_product_composition: this.results.bottom_composition,
      distillate_composition_map: this.results.distillate ? this.results.distillate.composition : null,
      bottoms_composition_map: this.results.bottoms ? this.results.bottoms.composition : null,
      condenser_duty_kW: this.results.duties ? this.results.duties.condenser_kW : null,
      reboiler_duty_kW: this.results.duties ? this.results.duties.reboiler_kW : null,
      feed_composition: this.feed_composition,
      top_pressure_bar: this.top_pressure,
      bottom_pressure_bar: this.bottom_pressure,
      separation_task: `Light key (${this.components[0]}): ${this.results.top_composition.toFixed(4)} mole fraction in distillate, ${this.results.bottom_composition.toFixed(4)} mole fraction in bottoms`,
    };
  }
}
