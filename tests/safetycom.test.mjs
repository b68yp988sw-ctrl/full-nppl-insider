// SafetyCom (135.480 MHz) blind calls at strips with no radio service (CAP 413 para 4.179-4.195, CAA SSL 22).
// Run: node tests/safetycom.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../js/route-chart-core.js');
globalThis.window = globalThis.window || globalThis;
require('../data/uk-airstrips.js');
const X = globalThis.UK_AIRSTRIPS;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const strip = n => X.apt.find(r => r[1] === n);
const wpOf = r => Object.assign({ lat: r[2], lon: r[3], name: r[1], short: r[1], icao: '', src: 'OpenStreetMap' }, r[8].f ? { osmF: r[8].f } : {});
const plain = (lat, lon, name, extra) => Object.assign({ lat, lon, name, short: name, icao: '' }, extra || {});
function seq(wps, extra) {
  const r = { wps, alt: 2000, legAlts: [] };
  const calls = C.radioSequence(r, C.analyse(r, [], {}), Object.assign({ groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], depUnit: null, arrUnit: null, arrCircuitUnit: null, apt: X.apt }, extra || {}));
  return { calls, total: C.totalNm(r) };
}
const H = strip('Hamilton Farm Airfield'), G = strip('Garston Farm Airstrip');
const south = (r, nm) => plain(r[2] - nm / 60, r[3], 'Southpoint');
const north = (r, nm) => plain(r[2] + nm / 60, r[3], 'Northpoint');

test('arrival at a strip with no frequency: join about 10 NM out, overhead, downwind, base, final, runway vacated, all blind on 135.480 in the CAP 413 format', () => {
  const { calls, total } = seq([south(H, 30), wpOf(H)]);
  const a = calls.filter(c => c.sc);
  assert.deepEqual(a.map(c => c.title), ['Arrival: joining overhead (within 10 NM)', 'Overhead: joining for the runway (optional call)', 'In the circuit: downwind', 'Base leg (optional call)', 'Final', 'Runway vacated (optional call)']);
  for (const c of a) {
    assert.equal(c.unit, 'Hamilton Farm Airfield Traffic'); assert.equal(c.f, '135.480'); assert.equal(c.ut, 'SC'); assert.equal(c.src, 'SafetyCom');
    assert.equal(c.x.length, 1); assert.equal(c.x[0][0], 'me', 'no reply: only the pilot speaks');
    assert.match(c.x[0][1], /^Hamilton Farm Airfield Traffic, G-XXXX, .+, Hamilton Farm Airfield\.$/, 'addressed "X Traffic" and ends with the name (CAP 413 4.182, 4.189)');
    assert.ok(!/\u2063/.test(c.x[0][1]));
  }
  const t = a.map(c => c.x[0][1]);
  const m = /G-XXXX, (\d+) miles? ([a-z-]+) joining overhead,/.exec(t[0]);
  assert.ok(m && +m[1] <= 10 && +m[1] >= 9, t[0]); assert.match(m[2], /^south/);
  assert.match(t[1], /overhead, joining for runway \[(04|22)\],/);
  assert.match(t[2], /G-XXXX, downwind runway \[(04|22)\],/);
  assert.match(t[3], /G-XXXX, base leg runway \[(04|22)\],/);
  assert.match(t[4], /G-XXXX, final runway \[(04|22)\],/);
  assert.equal(t[5], 'Hamilton Farm Airfield Traffic, G-XXXX, runway vacated, Hamilton Farm Airfield.');
  const rw = new Set(t.map(x => (/runway \[(\d\d)\]/.exec(x) || [])[1]).filter(Boolean)); assert.equal(rw.size, 1, 'one runway in every call');
  for (let i = 1; i < a.length; i++) assert.ok(a[i].s > a[i - 1].s, 'in order along the route');
  assert.ok(a[0].s >= total - 10.05 && a[0].s <= total - 9, 'first call within 10 NM of the strip (CAP 413 4.190): ' + (total - a[0].s));
  assert.ok(a[a.length - 1].s <= total);
  assert.deepEqual(calls.map(c => c.s), calls.map(c => c.s).slice().sort((x, y) => x - y), 'the whole script is in distance order (Skip, Previous and drag follow it)');
  for (const c of a) assert.equal(C.callAt(calls, c.s + 0.001).i, c.i);
});
test('departure from such a strip: taxiing (optional), lining up for departure, then leaving the circuit (optional), on the ground first', () => {
  const { calls } = seq([wpOf(H), north(H, 30)]);
  const d = calls.filter(c => c.sc);
  assert.deepEqual(d.map(c => c.kind), ['departure', 'takeoff', 'leave-circuit']);
  assert.match(d[0].x[0][1], /^Hamilton Farm Airfield Traffic, G-XXXX, taxiing for runway \[(04|22)\], Hamilton Farm Airfield\.$/);
  assert.match(d[0].title, /optional/);
  assert.match(d[1].x[0][1], /^Hamilton Farm Airfield Traffic, G-XXXX, lining up for departure runway \[(04|22)\], Hamilton Farm Airfield\.$/);
  assert.ok(!/optional/.test(d[1].title));
  assert.match(d[2].x[0][1], /^Hamilton Farm Airfield Traffic, G-XXXX, leaving the circuit to the north[a-z-]*, Hamilton Farm Airfield\.$/);
  assert.match(d[2].title, /optional/); assert.ok(d[2].s > d[1].s && d[2].s < 3);
  assert.equal(/\[(04|22)\]/.exec(d[0].x[0][1])[1], '04', 'northbound: the end most aligned with the route');
});
test('the real runway is used only where OpenStreetMap gives a designator; otherwise "Check with airfield" in the text and nothing spoken for it', () => {
  const { calls } = seq([wpOf(G), north(G, 30)]);
  const t = calls.filter(c => c.sc).map(c => c.x[0][1]);
  assert.match(t[0], /taxiing for runway \[designator: Check with airfield\], Garston Farm Airstrip\.$/);
  assert.match(t[1], /lining up for departure runway \[designator: Check with airfield\],/);
  assert.ok(!/\[\d\d\]/.test(t.join(' ')));
  const V = require('../js/radio-voice-text.js');
  assert.equal(V.spoken(t[1]), 'Garston Farm Airstrip Traffic, Golf X-ray X-ray X-ray X-ray, lining up for departure, Garston Farm Airstrip.');
  assert.equal(V.spoken('Hamilton Farm Airfield Traffic, G-XXXX, final runway [22], Hamilton Farm Airfield.'), 'Hamilton Farm Airfield Traffic, Golf X-ray X-ray X-ray X-ray, final runway two two, Hamilton Farm Airfield.');
  assert.ok(calls.filter(c => c.sc).every(c => /Unless the airfield publishes its own frequency: Check with airfield\./.test(c.note) || /optional/i.test(c.title) || c.kind === 'final'));
  const dn = calls.find(c => c.sc && c.kind === 'departure');
  assert.match(dn.note, /OpenStreetMap gives no runway designator/);
});
test('the panel says there is no ground station, no reply, and cites CAP 413 for each rule (range, height, name, not used with ATS)', () => {
  const { calls } = seq([south(H, 30), wpOf(H)]);
  const j = calls.find(c => c.sc && c.kind === 'join');
  for (const re of [/no ground station/, /nobody replies/, /not an air traffic service \(para 4\.188\)/, /para 4\.181/, /para 4\.182, 4\.189/, /within 10 NM/, /2,000 ft above aerodrome level/, /1,000 ft above the promulgated circuit height/, /para 4\.190, 2\.7/, /Unless the airfield publishes its own frequency: Check with airfield\./, /OpenStreetMap lists 135\.480 \(SAFETYCOM\)/, /not official/, /para 4\.191/])
    assert.match(j.note + ' ' + j.why, re);
  assert.match(j.why, /no ground station/);
  assert.match(j.timing, /before the aerodrome/);
  const ui = rd('js/route-chart-ui.js');
  assert.match(ui, /No ground station\./); assert.match(ui, /SC: 'SafetyCom: blind calls on 135\.480 MHz, no ground station and no reply'/);
});
test('the strip height rule uses the strip elevation when OpenStreetMap gives it, and says Check with airfield when it does not', () => {
  const hi = seq([south(H, 30), wpOf(H)]).calls.find(c => c.sc && c.kind === 'join').note;
  assert.match(hi, /Strip elevation about 40 ft \(OpenStreetMap, not official\)\. At your planned 2000 ft you are about 1960 ft above the strip, inside the 2,000 ft limit/);
  const hr = { wps: [south(H, 30), wpOf(H)], alt: 2500, legAlts: [] };
  const n2 = C.radioSequence(hr, C.analyse(hr, [], {}), { groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], apt: X.apt }).find(c => c.sc && c.kind === 'join').note;
  assert.match(n2, /do not transmit until you are not more than 2,000 ft above aerodrome level/);
  const lo = seq([south(G, 30), wpOf(G)]).calls.find(c => c.sc && c.kind === 'join').note;
  assert.match(lo, /Strip elevation: not held here, Check with airfield/);
});
test('SafetyCom is not used where the airfield has its own service or source: AIP aerodromes, Popham (openAIP lists Popham Radio), a strip whose OSM entry states another frequency', () => {
  const popham = plain(51.1946, -1.2364, 'Popham', { icao: 'EGHP', src: 'openAIP' });
  const a = seq([south({ 2: popham.lat, 3: popham.lon }, 20), popham]).calls;
  assert.ok(!a.some(c => c.sc), 'Popham stays Check with airfield');
  const land = a.find(c => c.kind === 'landed');
  assert.match(land.note, /Do not assume SafetyCom 135\.480 unless the airfield publishes it\. Unless the airfield publishes its own frequency: Check with airfield\./);
  const b = seq([popham, north({ 2: popham.lat, 3: popham.lon }, 20)]).calls.find(c => c.kind === 'departure');
  assert.ok(b.unknownSvc && b.f === null && /Unless the airfield publishes its own frequency: Check with airfield\./.test(b.note) && /Do not switch to SafetyCom/.test(b.note));
  const w2 = Object.assign(wpOf(H), { osmF: '123.450' });
  assert.ok(!seq([w2, north(H, 20)]).calls.some(c => c.sc));
  assert.ok(!seq([south(H, 20), w2]).calls.some(c => c.sc));
  const aip = seq([plain(51.61, -0.81, 'Wycombe Air Park', { icao: 'EGTB' }), north({ 2: 51.61, 3: -0.81 }, 20)], { depUnit: { cs: 'Wycombe Radio', f: '126.555', svc: 'A/G', src: 'AIP' } });
  assert.ok(!aip.calls.some(c => c.sc));
});
test('a strip as a stop-off: landing calls, then the next leg\'s taxi and line-up calls, in order, then the leave-circuit call', () => {
  const { calls } = seq([south(H, 30), wpOf(H), north(H, 30)].map((w, i) => i === 1 ? Object.assign(w, { stop: true }) : w));
  const k = calls.filter(c => c.sc).map(c => c.kind + ':' + c.title.split(' (')[0]);
  const iLand = k.findIndex(x => x.startsWith('landed')), iTaxi = k.findIndex(x => x.startsWith('departure')), iLine = k.findIndex(x => x.startsWith('takeoff')), iLv = k.findIndex(x => x.startsWith('leave-circuit'));
  assert.ok(iLand >= 0 && iTaxi > iLand && iLine > iTaxi && iLv > iLine, k.join(' | '));
  assert.deepEqual(calls.map(c => c.s), calls.map(c => c.s).slice().sort((x, y) => x - y));
});
test('every OpenStreetMap strip: a blind arrival and departure with its own name, no throw, nothing left unresolved, join within 10 NM', () => {
  let n = 0;
  for (const r of X.apt) {
    if (r[8].f && r[8].f !== '135.480') continue;
    const arr = seq([south(r, 25), wpOf(r)]).calls, dep = seq([wpOf(r), north(r, 25)]).calls;
    const a = arr.filter(c => c.sc), d = dep.filter(c => c.sc);
    assert.equal(a.length, 6, r[1]); assert.equal(d.length, 3, r[1]);
    const txt = a.concat(d).map(c => c.x[0][1]);
    for (const t of txt) { assert.ok(t.startsWith(r[1] + ' Traffic, G-XXXX, ') && t.endsWith(', ' + r[1] + '.'), t); assert.ok(!/\u2063|undefined|NaN/.test(t), t); }
    const m = /(\d+) miles? [a-z-]+ joining overhead/.exec(txt[0]); assert.ok(m && +m[1] >= 1 && +m[1] <= 10, txt[0]);
    n++;
  }
  assert.ok(n >= 600, n);
});
test('Help & terms explains SafetyCom, the optional calls and the Popham rule', () => {
  const h = rd('js/help-terms.js');
  for (const re of [/Strips with no radio: SafetyCom/, /135\.480 MHz/, /no ground station/, /para 4\.182 and 4\.189/, /para 4\.190 and 2\.7/, /Unless the airfield publishes its own frequency: Check with airfield/, /Popham/, /not among the CAP 413 unattended-aerodrome examples/])
    assert.match(h, re);
});
console.log(`\n${pass} passed`);
