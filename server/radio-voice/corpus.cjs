const C = require('/workspace/full-nppl-insider-pages/js/route-chart-core.js');
global.window = global; require('/workspace/full-nppl-insider-pages/data/uk-chart-data.js'); require('/workspace/full-nppl-insider-pages/data/uk-runways.js'); require('/workspace/full-nppl-insider-pages/data/uk-circuits.js');
const U = global.UK_CHART;
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
const places = U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] }));
const ap = U.apt.map(p => ({ lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0] }));
const maxNm = +(process.argv[2] || 50), alts = (process.argv[3] || '2000').split(',').map(Number);
const lines = new Map(); let runs = 0;
function run(wps, alt) {
  const r = { wps, alt, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  const An = C.analyse(r, U.asp, { svcFor });
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor, places, runways: global.UK_RUNWAYS.ad, circuits: global.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'), arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad) });
  runs++;
  for (const c of calls) {
    if (c.warn) { const k = 'warn\t' + c.title; lines.set(k, (lines.get(k) || 0) + 1); continue; }
    for (const e of (c.x || [])) { const k = (e[0] === 'atc' ? 'atc' : 'me') + '\t' + e[1]; lines.set(k, (lines.get(k) || 0) + 1); }
  }
}
const sel = ap.filter(a => U.ad[a.icao] || ['EGHP'].includes(a.icao));
const other = ap.filter(a => !sel.includes(a));
console.error('airfields', sel.length, 'of', ap.length);
for (const a of sel) for (const b of sel) { if (a === b) continue; if (C.distNm(a, b) > maxNm) continue; for (const alt of alts) run([a, b], alt); }
/* every other airfield to and from its 4 nearest AIP airfields */
for (const o of other) { sel.map(b => [C.distNm(o, b), b]).sort((x, y) => x[0] - y[0]).slice(0, 4).forEach(([d, b]) => { run([o, b], 2000); run([b, o], 2000); }); }
console.error('runs', runs, 'lines', lines.size);
require('fs').writeFileSync('lines.json', JSON.stringify([...lines.keys()]));
