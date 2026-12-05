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
load('data/uk-airstrips.js'); load('data/uk-aerodromes.js'); load('data/uk-windsocks.js'); load('js/aerodromes.js'); load('data/uk-chart-data.js'); load('data/uk-runways.js'); load('js/airfield-layout.js');
const AE = ctx.window.AerodromeLayout, LAY = ctx.window.UK_AERODROMES, SOCK = ctx.window.UK_WINDSOCKS;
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
test('radio (v69): an OpenStreetMap strip with no frequency gets SafetyCom blind calls: no invented frequency of its own, no reply, "Check with airfield" note', () => {
  const a = X.apt.find(r => /^Abergavenny/.test(r[1]));
  const dep = { lat: a[2], lon: a[3], name: a[1], short: 'Abergavenny', icao: '', src: 'OpenStreetMap' };
  const arr = { lat: 51.8361, lon: -2.1622, name: 'Gloucestershire', short: 'Gloucestershire', icao: '' };
  const r = { wps: [dep, arr], alt: 2000, legAlts: [] };
  const An = C.analyse(r, [], {});
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], depUnit: null, arrUnit: null, arrCircuitUnit: null });
  const d = calls.filter(c => c.zone === 'dep');
  assert.ok(d.length === 2 && d.every(c => c.sc && c.f === '135.480' && c.unit === 'Abergavenny Airstrip Traffic' && c.ut === 'SC'));
  assert.ok(d.every(c => c.x.length === 1 && c.x[0][0] === 'me'), 'blind: only the pilot speaks');
  assert.match(d[0].x[0][1], /^Abergavenny Airstrip Traffic, G-XXXX, taxiing for runway \[designator: Check with airfield\], Abergavenny Airstrip\.$/);
  assert.match(d[1].x[0][1], /^Abergavenny Airstrip Traffic, G-XXXX, lining up for departure runway \[designator: Check with airfield\], Abergavenny Airstrip\.$/);
  assert.ok(/Unless the airfield publishes its own frequency: Check with airfield\./.test(d[0].note));
  assert.ok(/no ground station/i.test(d[0].why) && /nobody replies/.test(d[0].note));
  assert.ok(!/OpenStreetMap lists 135/.test(d.map(c => c.note || '').join(' ')));
});
test('radio (v69): Hamilton Farm (OpenStreetMap states 135.480) uses SafetyCom and says so; a strip whose OSM entry states another frequency stays Check with airfield', () => {
  const h = X.apt.find(r => r[8].f);
  assert.equal(h[8].f, '135.480');
  assert.deepEqual(JSON.parse(JSON.stringify(C.airfieldHint({ lat: h[2], lon: h[3], osmF: h[8].f }, []))), { cs: null, f: h[8].f, src: 'OpenStreetMap' });
  const mk = (f) => { const dep = { lat: h[2], lon: h[3], name: h[1], short: h[1], icao: '', src: 'OpenStreetMap', osmF: f };
    const r = { wps: [dep, { lat: h[2] + 0.3, lon: h[3], name: 'North', short: 'North', icao: '' }], alt: 2000, legAlts: [] };
    return C.radioSequence(r, C.analyse(r, [], {}), { groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], depUnit: null }); };
  const sc = mk('135.480').find(c => c.zone === 'dep' && c.sc);
  assert.ok(sc && sc.f === '135.480' && /OpenStreetMap lists 135\.480 \(SAFETYCOM\)/.test(sc.note));
  const other = mk('123.450').find(c => c.zone === 'dep' && c.unknownSvc);
  assert.ok(other && other.f === null && /OpenStreetMap lists 123\.450 for this airfield; it is not in the UK AIP, so that is only a hint/.test(other.note));
  assert.ok(!mk('123.450').some(c => c.sc), 'a strip with its own frequency is never switched to SafetyCom');
});

/* ---- v68: buildings, boundaries, aprons, taxiways and windsocks for the strips ---- */
const strip = n => X.apt.find(r => r[1] === n);
test('v68: hundreds of strips now have a layout (boundary, taxiways, aprons, buildings) from OpenStreetMap', () => {
  const have = X.apt.filter(r => AE.hasLayout(r));
  assert.ok(have.length >= 190, 'strips with a layout ' + have.length);
  const sum = k => have.reduce((n, r) => n + (LAY.ad[AL.key(r)][k] || []).length, 0);
  assert.ok(sum('t') >= 100 && sum('a') >= 30 && sum('b') >= 60 && sum('h') >= 150, JSON.stringify(['t', 'a', 'b', 'h'].map(sum)));
});
test('v68: Spence, a strip with an outline, taxiways and buildings, draws them all close to the strip', () => {
  const r = strip('Spence'), d = AE.layout(r);
  assert.ok(d.b.length >= 1 && d.t.length >= 5 && d.h.length >= 5);
  const km = p => Math.hypot((p[0] - r[2]) * 111.32, (p[1] - r[3]) * 111.32 * Math.cos(r[2] * Math.PI / 180));
  d.t.forEach(t => t.p.forEach(p => assert.ok(km(p) < 1.5, 'taxiway ' + km(p))));
  d.h.forEach(h => h.forEach(p => assert.ok(km(p) < 1.5, 'building ' + km(p))));
});
test('v68: a strip beside a big airport takes nothing of the airport (Vallance Byways next to Gatwick)', () => {
  const v = strip('Vallance Byways'), g = U.apt.find(a => a[0] === 'EGKK'), d = AE.layout(v);
  assert.ok(AE.layout(g).t.length > 100, 'Gatwick keeps its taxiways');
  assert.ok(d.t.length <= 5 && d.t.length >= 1);
  d.t.forEach(t => t.p.forEach(p => assert.ok(Math.hypot((p[0] - v[2]) * 111.32, (p[1] - v[3]) * 111.32 * 0.62) < 1.0, 'only the strip\'s own taxiways')));
});
test('v68: no houses: every building drawn for a strip is a hangar, a farm / industrial building or inside its mapped outline', () => {
  /* the rule itself is tested in tests/py/test_uk_osm_airstrips_layout.py; here the data: Cliffe (houses beside the runway end) shows none */
  const c = strip('Cliffe'); assert.ok(!c || !AE.layout(c) || (AE.layout(c).h || []).length === 0);
  const g = strip('Garforth'); assert.ok(!g || !AE.layout(g) || (AE.layout(g).h || []).length < 10, 'no polytunnel / caravan rows');
});
test('v68: windsocks on strips: only five, each checked on the photograph; the rest left out', () => {
  const on = X.apt.filter(r => (SOCK.ad[AL.key(r)] || []).length);
  assert.equal(on.length, 5, on.map(r => r[1]).join(', '));
  const ids = on.flatMap(r => SOCK.ad[AL.key(r)].map(w => w[2]));
  assert.equal(JSON.stringify(ids.sort((a, b) => a - b)), '[1868670045,7839665549,9945399558,11048472065,12886649085]');
  assert.match(fs.readFileSync(new URL('../server/uk_osm_windsocks.py', import.meta.url), 'utf8'), /V68_EXCLUDED/);
});
test('v68: the original aerodromes keep their windsocks (Booker, Shoreham, Popham)', () => {
  assert.equal(AE.windsocks(U.apt.find(a => a[0] === 'EGTB')).length, 1);
  assert.equal(AE.windsocks(U.apt.find(a => a[0] === 'EGKA')).length, 1);
  assert.equal(AE.windsocks(U.apt.find(a => a[0] === 'EGHP')).length, 3);
});
test('v68: Help & terms describes what is drawn for strips and what is left out', () => {
  const h = rd('js/help-terms.js');
  assert.match(h, /aprons, taxiways, hangars and other airfield buildings/); assert.match(h, /plain building=yes/); assert.match(h, /checked on the satellite photograph/);
});

console.log(`\n${pass} passed`);
