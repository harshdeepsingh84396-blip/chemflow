// Debug hx_network exports
delete require.cache;
try {
  const m = require('./src/plugins/units/hx_network.mjs');
  console.log('Module loaded successfully');
  console.log('streamDuty:', typeof m.streamDuty);
  console.log('buildStreamData:', typeof m.buildStreamData);
  console.log('temperatureIntervals:', typeof m.temperatureIntervals);
  console.log('findPinch:', typeof m.findPinch);
  console.log('utilityTargeting:', typeof m.utilityTargeting);
  console.log('pinchSynthesis:', typeof m.pinchSynthesis);
  console.log('HXStream:', typeof m.HXStream);
  process.exit(0);
} catch (e) {
  console.log('Error:', e.message);
  process.exit(1);
}