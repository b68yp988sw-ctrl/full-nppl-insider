// Navigation maths tests against INDEPENDENT references (not values produced by this code):
//  - NOAA NCEI official WMM2025 test values (tests/fixtures/WMM2025_TestValues.txt, 100 points, 2025.0-2029.5)
//  - pygeomag 1.x (separate Python WMM2025 implementation) at UK positions
//  - GeographicLib 2.1 (Karney) geodesic inverse on WGS84 for UK legs
//  - hand-worked wind triangles
// Run: node tests/nav-calc.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const N = require('../js/nav-calc.js');
const C = require('../js/route-chart-core.js');
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ±${tol}, got ${a}`);

test('WMM2025: all 100 NOAA official test values (declination to the published 0.01 deg, X/Y/Z to 0.01 nT)', () => {
  const rows = fs.readFileSync(new URL('./fixtures/WMM2025_TestValues.txt', import.meta.url), 'utf8').split('\n').filter(l => l.trim() && l[0] !== '#');
  assert.equal(rows.length, 100);
  for (const l of rows) {
    const f = l.trim().split(/\s+/).map(Number);
    const r = N.magnetic(f[2], f[3], f[1] * 1000 / 0.3048, f[0]);
    near(r.dec, f[4], 0.0051, `D at ${f.slice(0, 4)}`);
    near(r.x, f[7], 0.01, 'X'); near(r.y, f[8], 0.01, 'Y'); near(r.z, f[9], 0.01, 'Z');
  }
});

test('WMM2025: UK variation matches pygeomag to 0.0001 deg', () => {
  const ref = [[51.61167, -0.80833, 2026.93, 1.0055573], [50.83556, -0.29722, 2026.93, 1.2253638], [55.95, -3.3725, 2026.93, -0.3569961],
    [60.3, -1.3, 2027.5, 0.1384794], [50.1, -5.7, 2025.5, -0.7633353], [52.5, 1.7, 2029.9, 2.2733890], [54.6, -5.9, 2026.0, -1.3501297]];
  for (const [la, lo, t, d] of ref) near(N.variation(la, lo, t), d, 1e-4, `${la},${lo}`);
});

test('WMM2025: Booker variation agrees with the UK AIP AD 2 figure (1.10 deg E for 2027) to within 0.1 deg', () => {
  near(N.variation(51.61167, -0.80833, 2027.0), 1.10, 0.1);
});

test('geodesic: UK legs match GeographicLib (WGS84) to 0.001 NM and 0.001 deg', () => {
  const ref = [[51.61167, -0.80833, 50.83556, -0.29722, 50.450944, 157.333877], [50.83556, -0.29722, 50.95, -1.35667, 40.831995, 280.102779],
    [55.95, -3.3725, 53.35389, -2.275, 160.657078, 165.777515], [50.10278, -5.67056, 57.20194, -2.19778, 444.134879, 14.817510],
    [52.83111, -1.32806, 52.67583, 1.28278, 95.635144, 94.558281], [51.5, -1.0, 51.5, -0.98663, 0.501307, 89.994768]];
  for (const [a, b, c, d, nm, az] of ref) {
    const g = N.inverse(a, b, c, d);
    near(g.m / 1852, nm, 0.001, 'distance'); near(g.azi1, az, 0.001, 'initial true track');
  }
});

test('geodesic: direct is the inverse of inverse (round trip < 1 m)', () => {
  const g = N.inverse(51.61167, -0.80833, 50.83556, -0.29722);
  const p = N.direct(51.61167, -0.80833, g.azi1, g.m);
  assert.ok(N.inverse(p.lat, p.lon, 50.83556, -0.29722).m < 1);
  const mid = N.along({ lat: 51.61167, lon: -0.80833 }, { lat: 50.83556, lon: -0.29722 }, 0.5);
  near(N.inverse(51.61167, -0.80833, mid.lat, mid.lon).m, g.m / 2, 0.5);
});

test('wind triangle: hand-worked cases', () => {
  // Track 090 T, TAS 100, wind from 360 T at 20: crosswind from the left 20 kt, WCA = -asin(0.2) = -11.537 deg
  let w = N.windTriangle(90, 100, 360, 20);
  near(w.wca, -11.537, 0.001); near(w.headingT, 78.463, 0.001); near(w.gs, 97.980, 0.001);
  // Direct headwind and tailwind: no WCA, GS = TAS -/+ wind
  w = N.windTriangle(270, 80, 270, 15); near(w.wca, 0, 1e-9); near(w.gs, 65, 1e-9);
  w = N.windTriangle(270, 80, 90, 15); near(w.gs, 95, 1e-9); near(w.headingT, 270, 1e-9);
  // Track 157, TAS 80, wind 230/18: rel 73 deg; cross 18 sin73 = 17.214, WCA asin(17.214/80) = 12.426 deg right
  w = N.windTriangle(157, 80, 230, 18);
  near(w.wca, 12.426, 0.001); near(w.headingT, 169.426, 0.001); near(w.gs, 72.863, 0.001); // 80 cos 12.426 - 18 cos 73 = 78.126 - 5.263
  // Heading wraps through north
  w = N.windTriangle(5, 80, 90, 20); assert.ok(w.headingT > 5 && w.headingT < 30);
  w = N.windTriangle(355, 80, 270, 20); assert.ok(w.headingT < 355 && w.headingT > 330);
});

test('wind triangle: crosswind stronger than TAS is refused, never a made-up heading', () => {
  const w = N.windTriangle(0, 40, 90, 50);
  assert.equal(w.ok, false); assert.match(w.reason, /crosswind/);
  assert.equal(w.headingT, undefined);
});

test('variation: east is least, west is best', () => {
  near(N.trueToMag(157, 1.2), 155.8, 1e-9); near(N.trueToMag(10, -3), 13, 1e-9);
  near(N.trueToMag(0.5, 1), 359.5, 1e-9); near(N.magToTrue(359.5, 1), 0.5, 1e-9);
});

test('route legs: magnetic track and heading use WMM2025 at the leg midpoint on the route date', () => {
  const r = { wps: [{ lat: 51.61167, lon: -0.80833 }, { lat: 50.83556, lon: -0.29722 }], alt: 2000, date: '2026-12-04T12:00:00Z', tas: 80, wind: { dir: 230, kt: 18, ref: 'T' } };
  const L = C.legs(r)[0];
  const mid = N.along(r.wps[0], r.wps[1], 0.5);
  const v = N.magnetic(mid.lat, mid.lon, 2000, new Date(r.date)).dec;
  near(L.variation, v, 1e-12); assert.ok(L.variation > 0.9 && L.variation < 1.3, 'about 1 deg E in Dec 2026');
  near(L.trackM, L.track - v, 1e-9);
  const w = N.windTriangle(L.track, 80, 230, 18);
  near(L.headingT, w.headingT, 1e-9); near(L.headingM, w.headingT - v, 1e-9); near(L.gs, w.gs, 1e-9);
  near(L.minutes, L.dist / w.gs * 60, 1e-9);
});

test('METAR / forecast wind is TRUE; ATIS / tower wind is MAGNETIC and is turned to true first', () => {
  const base = { wps: [{ lat: 51.61167, lon: -0.80833 }, { lat: 50.83556, lon: -0.29722 }], alt: 2000, date: '2026-12-04T12:00:00Z', tas: 80 };
  const T = C.legs(Object.assign({}, base, { wind: { dir: 230, kt: 18, ref: 'T' } }))[0];
  const M = C.legs(Object.assign({}, base, { wind: { dir: 230, kt: 18, ref: 'M' } }))[0];
  near(T.windFromT, 230, 1e-9);
  near(M.windFromT, 230 + M.variation, 1e-9);
  assert.notEqual(T.headingT.toFixed(3), M.headingT.toFixed(3));
});

test('ETA uses each leg\'s own groundspeed', () => {
  const r = { wps: [{ lat: 51, lon: -1 }, { lat: 51, lon: 0 }, { lat: 52, lon: 0 }], alt: 2000, tas: 90, wind: { dir: 270, kt: 30, ref: 'T' } };
  const L = C.legs(r);
  near(L[0].gs, 120, 0.5); near(L[1].gs, Math.sqrt(90 * 90 - 30 * 30), 0.5);
  near(C.minutesAt(L, L[1].end, 80), L[0].minutes + L[1].minutes, 1e-9);
});

test('Booker to Shoreham, 2,000 ft, TAS 80 kt, wind 230T/15 kt, 4 Dec 2026: matches GeographicLib + pygeomag + hand wind triangle', () => {
  const L = C.legs({ wps: [{ lat: 51.61167, lon: -0.80833 }, { lat: 50.83556, lon: -0.29722 }], alt: 2000, tas: 80, wind: { dir: 230, kt: 15, ref: 'T' }, date: '2026-12-04T12:00:00Z' })[0];
  near(L.dist, 50.450944, 1e-5); near(L.track, 157.333877, 1e-5); near(L.variation, 1.115749, 1e-4);
  near(L.trackM, 156.218128, 1e-4); near(L.wca, 10.310624, 1e-5); near(L.headingT, 167.644502, 1e-5);
  near(L.headingM, 166.528752, 1e-4); near(L.gs, 74.239059, 1e-5); near(L.minutes, 40.774448, 1e-5);
  // as shown to the pilot: 50.5 NM, TT 157, Var 1.1E, MT 156, WCA 10 R, HDG 167 M, GS 74 kt, 41 min
});

console.log(`\n${pass} passed`);
