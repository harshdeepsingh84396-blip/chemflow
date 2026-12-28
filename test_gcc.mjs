import {GrandCompositeCurve, refinery_distillation_service, analyze_grand_composite} from './src/plugins/heat_integration/grand_composite_curve.mjs';
const streams = refinery_distillation_service();
const result = analyze_grand_composite(streams);
console.log('GCC loaded OK, intervals:', result.intervals_analyzed);