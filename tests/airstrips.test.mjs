// v66: farm strips, microlight and gliding sites that only OpenStreetMap maps (data/uk-airstrips.js, built by
// server/uk_osm_airstrips.py), added to the route chart, its search and the radio sim. Run: node tests/airstrips.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../js/route-chart-core.js');
const ctx = { window: {}, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const load = f => vm.runInContext(rd(f), ctx);
load('data/uk-airstrips.js'); load('data/uk-chart-data.js'); load('data/uk-runways.js'); load('js/airfield-layout.js');
const X = ctx.window.UK_AIRSTRIPS, U = ctx.window.UK_CHART, AL = ctx.window.AirfieldLayout;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const dKm = (a, b) => Math.hypot((a[2] - b[2]) * 111.32, (a[3] - b[3]) * 111.32 * Math.cos(a[2] * Math.PI / 180));

test('Abergavenny is on the chart, from OpenStreetMap, with only what OpenStreetMap gives', () => {
  const a = X.apt.find(r => /^Abergavenny/.test(r[1]));
  assert.ok(a, 'Abergavenny missing');
  assert.equal(a[1], 'Abergavenny Airstrip');
  assert.ok(Math.abs(a[2] - 51.79453) < 1e-4 && Math.abs(a[3] - -2.9938) < 1e-4);
  assert.equal(a[0], ''); assert.equal(a[4], 'strip'); assert.equal(a[6], 0, 'no elevation tagged: 0 = not given');
  assert.equal(a[8].s, 'osm'); assert.equal(a[8].id, 'n6183506015');
  assert.ok(!('f' in a[8]), 'no frequency in OpenStreetMap: none invented');
  assert.equal(JSON.stringify(a[8].rw), '["15/33"]');
  const rw = X.rw[AL.key(a)]; assert.ok(rw && rw.s === 'osm' && rw.r[0][0] === '15/33' && rw.r[0][5] === 'grass');
});
test('labelled not official, PPR likely, Check with airfield; licence named', () => {
  assert.equal(X.meta.label, 'openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield');
  assert.match(X.meta.source, /OpenStreetMap contributors, ODbL/);
  assert.match(rd('data/uk-airstrips.js').slice(0, 400), /NOT FOR NAVIGATION/);
});
test('hundreds of sites, all named, inside the UK, none within 1 km of an aerodrome already on the chart', () => {
  assert.ok(X.apt.length >= 400, 'count ' + X.apt.length);
  for (const r of X.apt) {
    assert.ok(r[1] && r[1].trim().length > 1, 'unnamed');
    assert.ok(r[2] > 49.85 && r[2] < 60.9 && r[3] > -8.3 && r[3] < 1.9, r[1]);
    for (const a of U.apt) assert.ok(dKm(r, a) > 1.0, r[1] + ' duplicates ' + a[1]);
  }
  const ids = new Set(X.apt.map(r => r[8].id)); assert.equal(ids.size, X.apt.length);
});
test('no field is invented: rows hold only the source fields, types only strip / ul / glider', () => {
  const okKeys = new Set(['s', 'id', 'f', 'sf', 'rw']);
  for (const r of X.apt) {
    assert.equal(r.length, 9); assert.equal(r[7], 0);
    assert.ok(['strip', 'ul', 'glider'].includes(r[4]), r[4]);
    Object.keys(r[8]).forEach(k => assert.ok(okKeys.has(k), k));
    if (r[8].f) assert.match(r[8].f, /^1[1-3]\d\.\d{3}$/);
    if (r[5] != null) assert.ok(X.rw[AL.key(r)], r[1] + ' has a bearing but no runway line');
    if (X.rw[AL.key(r)]) X.rw[AL.key(r)].r.forEach(w => assert.match(w[0], /^\d{1,2}[LRCG]?\/\d{1,2}[LRCG]?$|^\d{1,2}$/, 'runway drawn only with an OSM designator: ' + r[1]));
  }
  assert.ok(X.apt.filter(r => r[6] === 0).length > X.apt.length / 2, 'most strips have no elevation tagged, and none is made up');
});
test('runway keys do not clash with the existing runway data', () => {
  Object.keys(X.rw).forEach(k => assert.ok(!(k in ctx.window.UK_RUNWAYS.ad), k));
});
test('size stays sensible (lazy-loaded with the chart)', () => {
  const n = fs.statSync(new URL('../data/uk-airstrips.js', import.meta.url)).size;
  assert.ok(n < 160 * 1024, 'size ' + n);
  const ui = rd('js/route-chart-ui.js');
  assert.match(ui, /loadScript\('data\/uk-airstrips\.js'/); assert.match(ui, /function mergeAirstrips/);
  assert.match(rd('sw.js'), /\.\/data\/uk-airstrips\.js/);
  assert.ok(!/uk-airstrips/.test(rd('index.html')), 'not loaded on start-up');
});
test('map, search and route list: distinct dashed symbol, later zoom, OpenStreetMap source and the label', () => {
  const ui = rd('js/route-chart-ui.js');
  assert.match(ui, /stroke-dasharray="2\.2 1\.6"/);
  assert.match(ui, /if \(osm && z < \(minimal \? 9\.5 : 9\)\) return;/);
  assert.match(ui, /src: osm \? 'OpenStreetMap' : 'openAIP'/);
  assert.match(ui, /p\.src === 'OpenStreetMap' \? '<small class="rc-chk">' \+ esc\(OSM_AD_NOTE\)/);
  assert.match(ui, /const OSM_AD_NOTE = 'openAIP \/ OpenStreetMap, not official, PPR \(prior permission required\) likely, Check with airfield'/);
  assert.match(ui, /Dashed ring, S:/); assert.match(ui, /Dashed ring, M:/); assert.match(ui, /\$\{apKey\}/);
});
test('Help & terms names the source, the licence and the rules', () => {
  const h = rd('js/help-terms.js');
  assert.match(h, /aeroway=airstrip/); assert.match(h, /dashed ring/); assert.match(h, /PPR \(prior permission required\) likely, Check with airfield/);
  assert.match(h, /Nothing is taken from commercial or club strip guides/);
  assert.ok(!/Pooleys|LAA strip guide|Flyer Club/i.test(rd('data/uk-airstrips.js')));
});
test('radio: an OpenStreetMap strip with no frequency gets "Check with airfield" and no invented frequency', () => {
  const a = X.apt.find(r => /^Abergavenny/.test(r[1]));
  const dep = { lat: a[2], lon: a[3], name: a[1], short: 'Abergavenny', icao: '', src: 'OpenStreetMap' };
  const arr = { lat: 51.8361, lon: -2.1622, name: 'Gloucestershire', short: 'Gloucestershire', icao: '' };
  const r = { wps: [dep, arr], alt: 2000, legAlts: [] };
  const An = C.analyse(r, [], {});
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], depUnit: null, arrUnit: null, arrCircuitUnit: null });
  const d = calls.filter(c => c.zone === 'dep');
  assert.ok(d.length && /Check with airfield/.test(d.map(c => c.title + ' ' + (c.note || '')).join(' ')));
  assert.ok(!d.some(c => c.f));
  assert.ok(!/OpenStreetMap lists/.test(d.map(c => c.note || '').join(' ')));
});
test('radio: a frequency only as a hint, and only where OpenStreetMap states it (SAFETYCOM 135.480)', () => {
  const h = X.apt.find(r => r[8].f);
  assert.ok(h, 'expected at least one strip with a tagged frequency');
  assert.deepEqual(JSON.parse(JSON.stringify(C.airfieldHint({ lat: h[2], lon: h[3], osmF: h[8].f }, []))), { cs: null, f: h[8].f, src: 'OpenStreetMap' });
  const dep = { lat: h[2], lon: h[3], name: h[1], short: h[1], icao: '', src: 'OpenStreetMap', osmF: h[8].f };
  const r = { wps: [dep, { lat: h[2] + 0.3, lon: h[3], name: 'North', short: 'North', icao: '' }], alt: 2000, legAlts: [] };
  const calls = C.radioSequence(r, C.analyse(r, [], {}), { groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], depUnit: null });
  const first = calls.find(c => c.zone === 'dep' && c.unknownSvc);
  assert.match(first.note, new RegExp('OpenStreetMap lists ' + h[8].f.replace('.', '\\.') + '.*only a hint'));
  assert.equal(first.f, null, 'never used as the unit frequency');
});

console.log(`\n${pass} passed`);
