// Aerodrome layouts (taxiways, aprons, boundary, buildings) drawn when you zoom in (data/uk-aerodromes.js + js/aerodromes.js).
// Run: node tests/aerodromes.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {}, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
const load = f => vm.runInContext(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), ctx);
load('data/uk-aerodromes.js'); load('data/uk-windsocks.js'); load('data/uk-airstrips.js'); load('data/uk-runways.js'); load('js/airfield-layout.js'); load('js/aerodromes.js');
const AE = ctx.window.AerodromeLayout, AL = ctx.window.AirfieldLayout, D = ctx.window.UK_AERODROMES, W = ctx.window.UK_WINDSOCKS;
const chart = (() => { const s = fs.readFileSync(new URL('../data/uk-chart-data.js', import.meta.url), 'utf8'); return JSON.parse(s.slice(s.indexOf('{'), s.trimEnd().replace(/;$/, '').lastIndexOf('}') + 1)); })();
const allApt = chart.apt.concat(ctx.window.UK_AIRSTRIPS.apt);   /* v68: the OpenStreetMap-only strips are chart aerodromes too */
const apt = icao => chart.apt.find(a => a[0] === icao);
const same = (x, y) => assert.equal(JSON.stringify(x), JSON.stringify(y));
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };

test('data file: marked OpenStreetMap, not official; compact enough for offline use', () => {
  assert.match(D.meta.source, /OpenStreetMap/); assert.match(D.meta.source, /Not official: Check with airfield/); assert.match(D.meta.source, /ODbL/);
  const n = fs.statSync(new URL('../data/uk-aerodromes.js', import.meta.url)).size;
  assert.ok(n < 700 * 1024, 'size ' + n);
  assert.ok(Object.keys(D.ad).length >= 500, 'sites with a layout ' + Object.keys(D.ad).length);
});
test('every entry belongs to a chart aerodrome, and its origin is that aerodrome (within 1 m)', () => {
  const keyed = new Map(allApt.map(a => [AL.key(a), a]));
  for (const [k, e] of Object.entries(D.ad)) {
    const a = keyed.get(k); assert.ok(a, 'unknown aerodrome ' + k);
    assert.ok(AL.distM([e.o[0] / 1e5, e.o[1] / 1e5], [a[2], a[3]]) < 1.2, k);
  }
});
test('the key is the same as the runway key (ICAO code, or name and position)', () => {
  for (const a of allApt) assert.equal(AE.key(a), AL.key(a));
  assert.equal(new Set(allApt.map(a => AE.key(a))).size, allApt.length, 'keys are unique across the chart and the strips');
});
test('decode: delta-encoded integers back to degrees', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(AE.coords([10, 20, 5, -5, 0, 1], [5100000, -80000]))), [[51.0001, -0.7998], [51.00015, -0.79985], [51.00015, -0.79984]]);
});
test('Shoreham (EGKA): taxiways with letters, aprons, hangars, boundary and holding positions all inside the aerodrome', () => {
  const d = AE.layout(apt('EGKA'));
  assert.ok(d.t.length >= 20 && d.a.length >= 1 && d.h.length >= 3 && d.b.length === 1 && d.p.length >= 10);
  const refs = new Set(d.t.map(t => t.ref).filter(Boolean));
  for (const r of ['A', 'B', 'C', 'J', 'L']) assert.ok(refs.has(r), 'taxiway ' + r);
  const a = apt('EGKA');
  d.t.forEach(t => t.p.forEach(p => assert.ok(AL.distM(p, [a[2], a[3]]) < 3500)));
  /* the runway drawn from the UK AIP lies inside the OpenStreetMap boundary box, i.e. the two layers line up */
  const ext = AL.extent(a);
  assert.ok(d.bbox[0][0] < ext[0][0] + 0.002 && d.bbox[1][0] > ext[1][0] - 0.002 && d.bbox[0][1] < ext[0][1] + 0.002 && d.bbox[1][1] > ext[1][1] - 0.002);
});
test('surface classes: paved, grass and not mapped; never a class we do not draw', () => {
  const all = Object.values(D.ad).flatMap(e => e.t || []);
  assert.ok(all.length > 3000);
  for (const t of all) assert.ok(['p', 'g', 'u'].includes(t[1]), t[1]);
  assert.ok(all.some(t => t[1] === 'p') && all.some(t => t[1] === 'g') && all.some(t => t[1] === 'u'));
  for (const t of all) assert.ok(t[0].length <= 4 && t[3].length >= 4);
});
test('aerodromes with nothing mapped nearby return null (so only the runways are drawn)', () => {
  assert.equal(AE.layout(['XXXX', 'Nowhere', 55, -3, 'small', 0, 0, 0]), null);
  assert.equal(AE.hasLayout(['XXXX', 'Nowhere', 55, -3, 'small', 0, 0, 0]), false);
});
test('Booker (EGTB): OpenStreetMap has only a little mapped; we show just that (nothing invented)', () => {
  const d = AE.layout(apt('EGTB'));
  assert.ok(d.t.length <= 4 && d.h.length >= 5);
  assert.ok(d.t.every(t => t.p.length >= 2));
});
test('taxiway width in pixels: true width, 15 m when not mapped, never thinner than 3 px (2.5 on Satellite)', () => {
  assert.equal(AE.widthPx({ w: 23 }, 2, 'caa'), 11.5);
  assert.equal(AE.widthPx({ w: 0 }, 3, 'caa'), 5);
  assert.equal(AE.widthPx({ w: 0 }, 30, 'caa'), 3);
  assert.equal(AE.widthPx({ w: 0 }, 30, 'sat'), 2.5);
});
test('along(): a point part-way along a line, with its bearing', () => {
  const r = AE.along([[51, 0], [51, 0.01], [51.01, 0.01]], 0.25);
  assert.ok(Math.abs(r.ll[0] - 51) < 1e-9 && r.ll[1] > 0 && r.ll[1] < 0.01); assert.ok(Math.abs(r.brg - 90) < 0.01);
  const e = AE.along([[51, 0], [51.01, 0]], 0.5); assert.ok(Math.abs(e.ll[0] - 51.005) < 1e-6); assert.ok(Math.abs(e.brg) < 0.01 || Math.abs(e.brg - 360) < 0.01);
});
test('intersects: layout bounding box against the visible area', () => {
  const bb = [[51, 0], [51.01, 0.02]];
  assert.ok(AE.intersects(bb, { s: 50.9, w: -0.1, n: 51.005, e: 0.01 }));
  assert.ok(!AE.intersects(bb, { s: 51.02, w: 0, n: 51.03, e: 0.01 }));
  assert.ok(!AE.intersects(null, { s: 0, w: 0, n: 1, e: 1 }));
});
test('same zoom as the runways; labels only closer in', () => {
  assert.equal(AE.ZOOM, AL.RWZ); assert.ok(AE.LABEL_ZOOM > AE.ZOOM);
});
test('palettes: Satellite is semi-opaque so the photograph shows through; chart tabs are solid', () => {
  assert.ok(AE.palette('sat').taxiOp < 0.8 && AE.palette('sat').apronOp < 0.5);
  assert.equal(AE.palette('caa').taxiOp, 1); assert.equal(AE.palette('simple'), AE.palette('sim'));
});
test('pxSeg: screen distance from a point to a runway line', () => {
  assert.equal(AE.pxSeg({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  assert.equal(AE.pxSeg({ x: 14, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
});
test('key swatches exist for every drawn kind and are plain SVG', () => {
  for (const k of ['taxi', 'grass', 'unk', 'apron', 'hangar', 'term', 'boundary', 'label']) for (const t of ['caa', 'sat']) { const s = AE.keySvg(t, k); assert.match(s, /^<svg[\s\S]*<\/svg>$/); assert.ok(s.length > 80, k); }
});
test('the chart code loads the data lazily, draws under the runways, and says "not official / Check with airfield"', () => {
  const ui = fs.readFileSync(new URL('../js/route-chart-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /data\/uk-aerodromes\.js/); assert.match(ui, /getPane\('rc-ad'\)\.style\.zIndex = 382/); assert.match(ui, /getPane\('rc-rw'\)\.style\.zIndex = 383/);
  assert.match(ui, /OpenStreetMap, not official \/ Check with airfield/);
  /* v59: the licence text (ODbL) moved to Help & terms; the per-item tag stays on the chart */
  assert.match(fs.readFileSync(new URL('../js/help-terms.js', import.meta.url), 'utf8'), /OpenStreetMap contributors, ODbL/);
  assert.match(ui, /if \(rwz\) drawAero/);
  assert.match(ui, /data\/uk-windsocks\.js/);
  assert.match(ui, /WS_ZOOM/);
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /\.\/js\/aerodromes\.js/); assert.match(sw, /\.\/data\/uk-aerodromes\.js/);
  assert.match(sw, /\.\/data\/uk-windsocks\.js/);
  assert.match(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /js\/aerodromes\.js/);
});
test('version in all three places', () => {
  const v = 'v94-20261213-airfield-tiles-logbook-fit', rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.ok(rd('sw.js').includes("CACHE_VERSION = CACHE_PREFIX + '" + v + "'")); assert.ok(rd('js/app.js').includes('<b>' + v + '</b>')); assert.ok(rd('js/pwa.js').includes('sw.js?v=' + v));
});

test('windsocks: OpenStreetMap nodes only, marked not official, compact', () => {
  assert.match(W.meta.source, /OpenStreetMap/); assert.match(W.meta.source, /Not official: Check with airfield/);
  assert.match(W.meta.source, /Precise point positions only/);
  const n = Object.values(W.ad).reduce((a, w) => a + w.length, 0);
  assert.ok(Object.keys(W.ad).length >= 80 && n >= 100);
  assert.ok(n >= 205);
  const bytes = fs.statSync(new URL('../data/uk-windsocks.js', import.meta.url)).size;
  assert.ok(bytes < 40 * 1024, 'size ' + bytes);
});
test('every windsock belongs to a chart aerodrome and is a precise lat, lon, OpenStreetMap id', () => {
  const keyed = new Map(allApt.map(a => [AL.key(a), a]));
  for (const [k, ws] of Object.entries(W.ad)) {
    assert.ok(keyed.has(k), 'unknown ' + k);
    for (const w of ws) {
      assert.equal(w.length, 3);
      assert.ok(w[0] >= 49 && w[0] <= 61 && w[1] >= -9 && w[1] <= 3);
      assert.ok(Number.isInteger(w[2]) && w[2] > 0);
    }
  }
});
test('Booker has the one sock confirmed on the photograph (north-east of 24); the unconfirmed southern one is left out', () => {
  const ws = AE.windsocks(apt('EGTB'));
  assert.equal(ws.length, 1);
  assert.equal(ws[0][2], 7389445955);
  assert.ok(Math.abs(ws[0][0] - 51.613984) < 1e-6 && Math.abs(ws[0][1] + 0.804323) < 1e-6);
});
test('Shoreham has the one sock confirmed near runway 20; the mapper-noted relocation and the unconfirmed west-side node are left out', () => {
  const ws = AE.windsocks(apt('EGKA'));
  assert.equal(ws.length, 1);
  assert.equal(ws[0][2], 14192351251);
  assert.ok(!ws.some(w => w[2] === 13438060418));
});
test('Popham has the three socks confirmed on the photograph; the farm strip to the north is not shown as Popham', () => {
  const ids = AE.windsocks(apt('EGHP')).map(w => w[2]).sort((a, b) => a - b);
  same(ids, [2478280450, 9578971874, 9578971875]);
});
test('Southampton and Denham have no windsock in the data: their positions are not known for certain, so none is drawn', () => {
  same(AE.windsocks(apt('EGHI')), []);
  same(AE.windsocks(apt('EGLD')), []);
  assert.equal(W.ad.EGHI, undefined);
  assert.equal(W.ad.EGLD, undefined);
});
test('a missing aerodrome returns an empty list, never a guessed position', () => {
  same(AE.windsocks(['XXXX', 'Nowhere', 55, -3, 'small', 0, 0, 0]), []);
});
test('windsocks share the taxiway-letter zoom; the sock SVG is a fixed orange sock, not a wind indicator', () => {
  assert.equal(AE.WS_ZOOM, AE.LABEL_ZOOM);
  const svg = AE.sockSvg(AE.palette('caa'), 5, 12, 1);
  assert.match(svg, /scale\(1\)/);
  assert.match(svg, /#e85d04|#ff6a00/);
  const key = AE.keySvg('caa', 'windsock');
  assert.match(key, /^<svg[\s\S]*<\/svg>$/);
  assert.match(fs.readFileSync(new URL('../js/route-chart-ui.js', import.meta.url), 'utf8'), /does not show the wind/);
});

console.log(`\n${pass} passed`);
