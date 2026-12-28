// ChemFlow Studio v10 - API Specification
// OpenAPI 3.0 specification for ChemFlow Studio v10 REST API

import swaggerJsdoc from 'swagger-jsdoc';

const options = {
  apis: ['./docs/api_spec.md'], // File containing Swagger annotations
  swaggerDefinition: {
    openapi: '3.0.0',
    info: {
      title: 'ChemFlow Studio v10 API',
      version: '10.0.0',
      description: 'REST API for ChemFlow Studio v10 process simulation platform',
      contact: {
        name: 'ChemFlow Studio Team',
        email: 'support@chemflow.studio'
      },
      license: {
        name: 'MIT',
        url: 'https://opensource.org/licenses/MIT'
      }
    },
    servers: [
      {
        url: 'http://127.0.0.1:3000',
        description: 'Local development server'
      },
      {
        url: 'https://api.chemflow.studio',
        description: 'Production API endpoint'
      }
    ],
    components: {
      securitySchemes: {
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key'
        }
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Error message' },
            code: { type: 'integer', description: 'Error code' },
            path: { type: 'string', description: 'Request path where error occurred' }
          },
          required: ['error', 'code']
        },
        SuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', description: 'Whether the operation was successful' },
            data: { type: 'object', description: 'Response data' }
          }
        }
      }
    },
    security: [{ apiKeyAuth: [] }]
  }
};

export default options;

/**
 * OpenAPI 3.0 Path Items
 * Defines all API endpoints for ChemFlow Studio v10
 */

// Health check endpoint
export const health_check = {
  get: {
    tags: ['System'],
    summary: 'Check API health status',
    responses: {
      '200': {
        description: 'API is running',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['ok', 'error'], default: 'ok' }),
                timestamp: { type: 'string', format: 'date-time' }),
                version: { type: 'string', description: 'ChemFlow Studio version' }
              }
            }
          }
        }
      }
    }
  }
};

// Thermodynamics endpoint
export const thermodynamics_endpoint = {
  get: {
    tags: ['Thermodynamics'],
    summary: 'Calculate saturation pressure and thermodynamic properties',
    parameters: [
      {
        name: 'component',
        in: 'query',
        required: true,
        schema: { type: 'string' },
        description: 'Component name (e.g., water, benzene, methane)'
      },
      {
        name: 'temperature',
        in: 'query',
        required: true,
        schema: { type: 'number' },
        description: 'Temperature in Kelvin'
      }
    ],
    responses: {
      '200': {
        description: 'Thermodynamic calculation results',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                psat_pa: { type: 'number', description: 'Saturation pressure in Pa' }),
                temperature_K: { type: 'number', description: 'Input temperature in K' }),
                component: { type: 'string' }
              },
              required: ['psat_pa', 'temperature_K', 'component']
            }
          }
        },
      '400': {
        description: 'Invalid input parameters',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' }
          }
        }
      }
    }
  }
};

// Unit operations simulation endpoint
export const units_simulate_endpoint = {
  post: {
    tags: ['Unit Operations'],
    summary: 'Simulate a unit operation',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['operation', 'parameters'],
            properties: {
              operation: {
                type: 'string',
                enum: ['heater', 'pump', 'mixer', 'distillation', 'flash', 'absorber', 'extractor', 'compressor'],
                description: 'Type of unit operation to simulate'
              },
              parameters: {
                type: 'object',
                description: 'Unit-specific parameters'
              }
            }
          }
        }
      },
      responses: {
        '200': {
          description: 'Simulation results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  status: { type: 'string', enum: ['success', 'failed'], description: 'Operation status' }),
                  outlet_temperature: { type: 'number', description: 'Outlet temperature in K' }),
                  duty: { type: 'number', description: 'Energy duty in kW' }),
                  conversion: { type: 'number', minimum: 0, maximum: 1, description: 'Fractional conversion (0-1)' }),
                  outlet_composition: {
                    type: 'object',
                    description: 'Outlet composition as mole fractions'
                  }
                },
                required: ['status']
              }
            }
          }
        },
        '400': {
          description: 'Invalid operation or parameters',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// Economics endpoint
export const economics_npv_endpoint = {
  post: {
    tags: ['Economics'],
    summary: 'Calculate Net Present Value and economic metrics',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['initial_investment', 'annual_revenue', 'annual_opex', 'project_life', 'discount_rate'],
            properties: {
              initial_investment: { type: 'number', description: 'Capital cost at year 0' }),
              annual_revenue: { type: 'number', description: 'Annual revenue in $' },
              annual_opex: { type: 'number', description: 'Annual operating expense in $' },
              project_life: { type: 'integer', minimum: 1, description: 'Project life in years' }),
              discount_rate: { type: 'number', minimum: 0, maximum: 1, description: 'Discount rate (e.g., 0.1 for 10%)' }
            }
          }
        }
      },
      responses: {
        '200': {
          description: 'Economic calculation results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  npv: { type: 'number', description: 'Net Present Value in $' }),
                  irr: { type: 'number', minimum: 0, maximum: 1, description: 'Internal Rate of Return' }),
                  payback_year: { type: 'integer', description: 'Payback year (1-indexed)' }),
                  roi: { type: 'number', minimum: 0, maximum: 1, description: 'Return on Investment' }),
                  npv_with_inflation: {
                    type: 'array',
                    items: { type: 'number' },
                    description: 'NPV distribution with inflation adjustment'
                  }
                },
                required: ['npv', 'irr', 'payback_year']
              }
            }
          }
        },
        '400': {
          description: 'Invalid economic parameters',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// Heat Exchanger Network endpoint
export const hen_analysis_endpoint = {
  post: {
    tags: ['HEN - Heat Integration'],
    summary: 'Perform HEN pinch analysis',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['units', 'deltaT_min'],
            properties: {
              units: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['type', 'hot_cold', 'supply_temp', 'target_temp', 'heat_duty'],
                  properties: {
                    type: { type: 'string', enum: ['heater', 'cooler', 'heat_exchanger', 'utility'] }),
                    hot_cold: { type: 'string', enum: ['hot', 'cold'], description: 'Stream type' }),
                    supply_temp: { type: 'number', description: 'Supplying temperature in °C' }),
                    target_temp: { type: 'number', description: 'Target temperature in °C' }),
                    heat_duty: { type: 'number', description: 'Heat duty in kW' }
                  }
                }
              }
            }
          }
        }
      },
      responses: {
        '200': {
          description: 'HEN analysis results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  pinch_temperature: { type: 'number', description: 'Pinch temperature in °C' }),
                  min_hot_utility: { type: 'number', description: 'Minimum hot utility in kW' }),
                  min_cold_utility: { type: 'number', description: 'Minimum cold utility in kW' }),
                  tac: { type: 'number', description: 'Total Annual Cost in $/year' }),
                  matches: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        hot_stream: { type: 'string' },
                        cold_stream: { type: 'string' },
                        heat_transfer: { type: 'number' },
                        approach_temp: { type: 'number' }
                      }
                    },
                    description: 'Heat exchanger matches'
                  }
                },
                required: ['pinch_temperature', 'min_hot_utility', 'min_cold_utility', 'tac', 'matches']
              }
            }
          }
        },
        '400': {
          description: 'Invalid unit specifications',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// Water Network endpoint
export const wen_analysis_endpoint = {
  post: {
    tags: ['WEN - Water Network'],
    summary: 'Perform water network analysis',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['units'],
            properties: {
              units: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['type', 'water_usage'],
                  properties: {
                    type: { type: 'string', description: 'Unit type (evaporator, boiler, condenser, dryer)' }),
                    water_usage: {
                      type: 'object',
                      properties: {
                        fresh_water_kg_h: { type: 'number' },
                        evaporation_kg_h: { type: 'number' },
                        concentration_tds: { type: 'number' }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      responses: {
        '200': {
          description: 'WEN analysis results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  total_fresh_water_kg_h: { type: 'number' },
                  total_evaporation_kg_h: { type: 'number' },
                  recycle_percentage: { type: 'number', minimum: 0, maximum: 100 },
                  freshwater_savings_percentage: { type: 'number', minimum: 0, maximum: 100 },
                  breakdown: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        unit_type: { type: 'string' },
                        fresh_water_kg_h: { type: 'number' },
                        evaporation_kg_h: { type: 'number' }
                      }
                    },
                    description: 'Per-unit water breakdown'
                  }
                },
                required: ['total_fresh_water_kg_h', 'total_evaporation_kg_h', 'recycle_percentage']
              }
            }
          }
        },
        '400': {
          description: 'Invalid unit specifications',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// Regulatory compliance endpoint
export const regulatory_compliance_endpoint = {
  post: {
    tags: ['Regulatory Compliance'],
    summary: 'ASME/API compliance calculations',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            oneOf: [
              {
                title: 'ASME VIII Thickness Calculation',
                properties: {
                  internal_pressure: { type: 'number', description: 'Internal design pressure in Pa' }),
                  allowable_stress: { type: 'number', description: 'Allowable stress in Pa' }),
                  inner_diameter: { type: 'number', description: 'Inner diameter in m' }),
                  joint_efficiency: { type: 'number', minimum: 0, maximum: 1, description: 'Joint efficiency factor' }),
                  corrosion_allowance: { type: 'number', minimum: 0, description: 'Corrosion allowance in m' )
                }
              },
              required: ['internal_pressure', 'allowable_stress', 'inner_diameter', 'joint_efficiency']
            },
            {
              title: 'API 510 Remaining Life',
              properties: {
                original_thickness: { type: 'number', description: 'Original minimum thickness in m' }),
                current_thickness: { type: 'number', description: 'Current measured thickness in m' }),
                internal_pressure: { type: 'number', description: 'Internal pressure in Pa' }),
                corrosion_rate: { type: 'number', description: 'Annual corrosion rate in m/year' }),
                inspection_interval: { type: 'integer', description: 'Inspection interval in years' )
              },
              required: ['original_thickness', 'current_thickness', 'internal_pressure', 'corrosion_rate', 'inspection_interval']
            }
          ]
        }
      },
      responses: {
        '200': {
          description: 'Regulatory compliance results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  compliance_status: { type: 'string', description: 'ASME/API compliance status' }),
                  minimum_thickness: { type: 'number', description: 'Required minimum thickness in m' }),
                  remaining_life_years: { type: 'number', description: 'Remaining life in years (API 510)' }),
                  recommendations: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Compliance recommendations'
                  )
                },
                required: ['compliance_status', 'minimum_thickness']
              }
            }
          }
        },
        '400': {
          description: 'Invalid compliance calculation parameters',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// Batch simulation endpoint
export const batch_simulation_endpoint = {
  post: {
    tags: ['Batch Processing'],
    summary: 'Run batch simulation with multiple parameter sets',
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['simulation_sets'],
            properties: {
              simulation_sets: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['operation', 'parameters'],
                  properties: {
                    operation: { type: 'string', description: 'Unit operation type' }),
                    parameters: {
                      type: 'object',
                      description: 'Operation-specific parameters'
                    }
                  }
                }
              }
            }
          }
        }
      },
      responses: {
        '200': {
          description: 'Batch simulation results',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  results: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        operation: { type: 'string' },
                        status: { type: 'string' },
                        output: { type: 'object' }
                      }
                    },
                    description: 'Individual simulation results'
                  }),
                  summary: {
                    type: 'object',
                    description: 'Aggregated summary of all simulations'
                  }
                }
              }
            }
          }
        },
        '400': {
          description: 'Invalid batch simulation request',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ErrorResponse' }
            }
          }
        }
      }
    }
  }
};

// API Documentation and examples
export const api_docs = {
  openapi: '3.0.0',
  info: {
    title: 'ChemFlow Studio v10 API Documentation',
    version: '10.0.0',
    description: 'Complete API specification for ChemFlow Studio v10 process simulation platform'
  },
  paths: {
    '/health': health_check,
    '/api/thermo': thermodynamics_endpoint,
    '/api/units/simulate': units_simulate_endpoint,
    '/api/economics/npv': economics_npv_endpoint,
    '/api/hen/analysis': hen_analysis_endpoint,
    '/api/wen/analysis': wen_analysis_endpoint,
    '/api/regulatory/compliance': regulatory_compliance_endpoint,
    '/api/batch/simulation': batch_simulation_endpoint
  }
};

export default api_docs;