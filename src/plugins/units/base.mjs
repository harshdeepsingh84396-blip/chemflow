// ChemFlow Studio v9 - UnitOperation micro-plugin
// Minimal base class for all unit operations

export class UnitOperation {
  constructor(options = {}) {
    this.type = options.type || 'UnitOperation';
    this.label = options.label || 'Unnamed unit';
    this.status = 'idle'; // idle, running, stopped
  }
  
  /**
   * Initialize the unit operation
   */
  async initialize() {
    this.status = 'idle';
  }
  
  /**
   * Run one timestep of the unit operation
   * @param {Object} feed - Input stream data
   * @returns {Object} Output stream data
   */
  async operate(feed) {
    throw new Error('operate() must be implemented by subclass');
  }
  
  /**
   * Get mass/energy balance
   * @returns {Object} Balance data
   */
  getBalance() {
    return { inlet: 0, outlet: 0, accumulation: 0 };
  }
}
