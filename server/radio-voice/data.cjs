/* Loads the app's data the way the browser does: chart data, AIP runways, circuits, and the OpenStreetMap-only strips merged into UK_CHART.apt (as route-chart-ui.js mergeAirstrips does). */
const R = '/workspace/full-nppl-insider-pages/data/';
global.window = global;
require(R + 'uk-chart-data.js'); require(R + 'uk-runways.js'); require(R + 'uk-circuits.js');
try { require(R + 'uk-airstrips.js'); (global.UK_AIRSTRIPS.apt || []).forEach(r => global.UK_CHART.apt.push(r)); Object.keys(global.UK_AIRSTRIPS.rw || {}).forEach(k => { if (!global.UK_RUNWAYS.ad[k]) global.UK_RUNWAYS.ad[k] = global.UK_AIRSTRIPS.rw[k]; }); } catch (e) { console.error('no airstrips:', e.message); }
/* the flags the app puts on a waypoint taken from an OpenStreetMap-only strip (route-chart-ui.js), which switch on the SafetyCom calls */
const osmFlags = p => p[8] && p[8].s === 'osm' ? Object.assign({ src: 'OpenStreetMap' }, p[8].f ? { osmF: p[8].f } : {}) : {};
module.exports = { U: global.UK_CHART, osmFlags };
