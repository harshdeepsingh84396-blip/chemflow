import * as hx from './src/plugins/units/hx_network.mjs';
console.log('ESM import successful');
console.log('streamDuty:', typeof hx.streamDuty);
console.log('buildStreamData:', typeof hx.buildStreamData);
console.log('temperatureIntervals:', typeof hx.temperatureIntervals);
console.log('findPinch:', typeof hx.findPinch);
console.log('utilityTargeting:', typeof hx.utilityTargeting);
console.log('pinchSynthesis:', typeof hx.pinchSynthesis);
console.log('HXStream:', typeof hx.HXStream);

// Test pinchSynthesis
const streams = [{id:'H1', type:'hot', T_supply:500, T_target:300, CP:2.0}];
try {
  const result = hx.pinchSynthesis(streams);
  console.log('pinchSynthesis result keys:', Object.keys(result));
  console.log('pinchSynthesis area estimate:', result.area_estimate);
} catch(e) {
  console.log('pinchSynthesis ERROR:', e.message);
}