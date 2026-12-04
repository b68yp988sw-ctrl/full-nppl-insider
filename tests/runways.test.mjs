// Runway layouts drawn when you zoom in on the route chart (data/uk-runways.js + js/airfield-layout.js).
// Run: node tests/runways.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {}, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../data/uk-runways.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('../js/airfield-layout.js', import.meta.url), 'utf8'), ctx);
const A = ctx.window.AirfieldLayout, R = ctx.window.UK_RUNWAYS;
const chart = (() => { const s = fs.readFileSync(new URL('../data/uk-chart-data.js', import.meta.url), 'utf8'); return JSON.parse(s.slice(s.indexOf('{'), s.trimEnd().replace(/;$/, '').lastIndexOf('}') + 1)); })();
const apt = icao => chart.apt.find(a => a[0] === icao);
const dms = (d, m, s) => d + m / 60 + s / 3600;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const same = (x, y) => assert.equal(JSON.stringify(x), JSON.stringify(y));
const rw = (icao, des) => A.runways(apt(icao)).find(r => r.des.join('/') === des);

test('Wycombe Air Park (Booker): UK AIP 06/24 asphalt 730 x 23 m and 06G/24G grass 631 x 23 m, nothing else', () => {
  const rs = A.runways(apt('EGTB'));
  same(rs.map(r => r.des.join('/')), ['06/24', '06G/24G']);
  const r = rs[0];
  assert.equal(r.src, 'aip'); assert.equal(r.len, 730); assert.equal(r.wid, 23); assert.equal(r.surf, 'Asphalt'); assert.equal(r.cls, 'paved');
  assert.equal(rs[1].cls, 'grass');
  /* AD 2.12 threshold 06: 513636.82N 0004846.37W; 24: 513647.75N 0004812.74W (no displaced thresholds) */
  assert.ok(A.distM(r.ends[0], [dms(51, 36, 36.82), -dms(0, 48, 46.37)]) < 1);
  assert.ok(A.distM(r.ends[1], [dms(51, 36, 47.75), -dms(0, 48, 12.74)]) < 1);
  assert.ok(Math.abs(A.distM(r.ends[0], r.ends[1]) - 730) < 3);
});
test('symbol bar follows the main AIP runway (062 degrees true at Booker), not openAIP\'s old 17/35', () => {
  assert.equal(A.mainBearing(apt('EGTB')), 62);
  assert.notEqual(apt('EGTB')[5] % 180, 62);
});
test('Shoreham: 4 runways; 02/20 drawn to its AIP length 1,031 m using the AD 2.13 runway before each threshold', () => {
  const rs = A.runways(apt('EGKA'));
  same(rs.map(r => r.des.join('/')), ['02/20', '02G/20G', '06/24', '13/31']);
  assert.ok(Math.abs(A.distM(...rw('EGKA', '02/20').ends) - 1031) < 15);
  assert.ok(Math.abs(A.distM(...rw('EGKA', '13/31').ends) - 536) < 15);
  assert.ok(Math.abs(A.distM(...rw('EGKA', '06/24').ends) - 548) < 5);  /* displaced thresholds 59 m and 84 m (AD 2.12 remarks) */
});
test('Denham: displaced thresholds (36 m and 89 m) put the runway ends where the 775 m runway really ends', () => {
  const r = rw('EGLD', '06/24');
  assert.ok(Math.abs(A.distM(...r.ends) - 775) < 3);
  assert.ok(A.distM(r.thr[0], r.ends[0]) > 30 && A.distM(r.thr[0], r.ends[0]) < 42);
  assert.equal(rw('EGLD', '12/30').cls, 'grass');
});
test('Southampton: 02/20 1,887 x 36 m asphalt, true bearing 019.39 degrees', () => {
  const r = rw('EGHI', '02/20');
  assert.equal(r.len, 1887); assert.equal(r.wid, 36); assert.equal(r.brg[0], 19.39);
  assert.ok(Math.abs(A.distM(...r.ends) - 1887) < 3);
});
test('every UK AIP runway is drawn along its published true bearing (all within 3.5 degrees, 95 % within 0.3)', () => {
  let n = 0, close = 0;
  for (const [k, e] of Object.entries(R.ad)) if (e.s === 'aip') for (const r of A.runways(apt(k) || [k])) {
    const d = Math.abs(((A.bearing(r.ends[0], r.ends[1]) - r.brg[0]) % 360 + 540) % 360 - 180);
    assert.ok(d < 3.5, k + ' ' + r.des.join('/') + ' ' + d); n++; if (d <= 0.3) close++;
  }
  assert.ok(n > 180 && close / n >= 0.95, close + '/' + n);
});
test('Popham (not in the UK AIP): OpenStreetMap layout, no length given, labelled Check with airfield', () => {
  const a = apt('EGHP');
  assert.equal(A.source(a), 'osm');
  const rs = A.runways(a);
  same(rs.map(r => r.des.slice().sort().join('/')).sort(), ['03/21', '08/26']);
  assert.ok(rs.every(r => r.len === null));
  assert.ok(A.infoLines(a, 'caa').includes('Check with airfield'));
  assert.ok(!A.infoLines(a, 'caa').some(t => /\d+ m\b/.test(t)));
});
test('every OpenStreetMap layout is within 1.5 km of its airfield and always says Check with airfield', () => {
  let n = 0;
  for (const a of chart.apt) {
    if (A.source(a) !== 'osm') continue; n++;
    assert.ok(A.infoLines(a, 'sat').includes('Check with airfield'), a[1]);
    for (const r of A.runways(a)) { const m = [(r.ends[0][0] + r.ends[1][0]) / 2, (r.ends[0][1] + r.ends[1][1]) / 2]; assert.ok(A.distM(m, [a[2], a[3]]) <= 1600, a[1]); }
  }
  assert.ok(n > 100);
});
test('no runway data: label says Check with airfield', () => {
  same(A.infoLines(['EGZZ', 'Nowhere', 50, 0], 'caa'), ['Runways: Check with airfield']);
});
test('heliports get no runway layout', () => {
  for (const a of chart.apt) if (a[4] === 'heli' || a[4] === 'heli_mil') assert.ok(!(A.key(a) in R.ad) || R.ad[A.key(a)].s === 'aip', a[1]);
});
test('runway rectangle is the published width; numbers sit beyond each end', () => {
  const r = rw('EGTB', '06/24'), c = A.rect(r.ends, 23);
  assert.ok(Math.abs(A.distM(c[0], c[3]) - 23) < 0.2);
  assert.ok(Math.abs(A.distM(c[0], c[1]) - 730) < 3);
  const d = A.desAnchors(r, 14, 13);
  assert.equal(d[0].t, '06'); assert.equal(d[1].t, '24');
  assert.ok(A.distM(d[0].ll, r.ends[1]) > A.distM(r.ends[0], r.ends[1]));
});
test('OpenStreetMap designators go to the end they are flown from', () => {
  same(A.osmDes('03/21', [[51.2006, -1.2272], [51.1950, -1.2325]]), ['21', '03']);
  same(A.osmDes('03/21', [[51.1950, -1.2325], [51.2006, -1.2272]]), ['03', '21']);
  same(A.osmDes('', [[51, -1], [51.01, -1]]), ['', '']);
});
test('UK AIP elevation used for the chart label (Booker 516 ft, AD 2.2)', () => {
  assert.equal(A.aipElev(apt('EGTB')), 516);
  assert.equal(A.aipElev(apt('EGHP')), null);
});
test('the "Sample" route buttons are gone from the route chart', () => {
  const src = fs.readFileSync(new URL('../js/route-chart-ui.js', import.meta.url), 'utf8');
  assert.ok(!/rc-sample|>Sample:/.test(src));
});
test('every layout in the data belongs to an airfield on the chart (keys match in the builder and the app)', () => {
  const keys = new Set(chart.apt.map(a => A.key(a)));
  for (const k of Object.keys(R.ad)) assert.ok(keys.has(k), k);
});
console.log(pass + ' passed');
