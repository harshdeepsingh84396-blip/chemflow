delete require.cache;
try {
  const m = require('./src/plugins/units/hx_network.mjs');
  console.log('All property names:', Object.getOwnPropertyNames(m));
  console.log('streamDuty:', typeof m.streamDuty);
  console.log('buildStreamData:', typeof m.buildStreamData);
  console.log('temperatureIntervals:', typeof m.temperatureIntervals);
  console.log('findPinch:', typeof m.findPinch);
  console.log('utilityTargeting:', typeof m.utilityTargeting);
  console.log('pinchSynthesis:', typeof m.pinchSynthesis);
  console.log('HXStream:', typeof m.HXStream);
} catch(e) {
  console.log('ERR', e.message);
}