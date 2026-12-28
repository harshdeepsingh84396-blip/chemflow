delete require.cache;
try {
  const {GrandCompositeCurve, refinery_distillation_service, analyze_grand_composite} = require('./src/plugins/heat_integration/grand_composite_curve.mjs');
  console.log('GCC loaded OK, intervals:', analyze_grand_composite(refinery_distillation_service()).intervals_analyzed);
} catch(e) {
  console.log('ERR', e.message);
}