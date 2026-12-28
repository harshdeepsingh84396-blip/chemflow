import * as hx from './src/plugins/units/hx_network.mjs';
const streams = [{id:'H1', type:'hot', T_supply:500, T_target:300, CP:2.0}];
const result = hx.pinchSynthesis(streams);
console.log('pinchSynthesis result:', JSON.stringify(result, null, 2));
console.log('Matches count:', result.matches ? result.matches.length : 0);