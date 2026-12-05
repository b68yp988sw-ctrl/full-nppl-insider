// v70: circuit join chooser in the radio sim (opts.arrJoin in js/route-chart-core.js). Run: node tests/circuit-joins.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const V = require('../js/radio-voice-text.js');
const C = require('../js/route-chart-core.js');
globalThis.window = globalThis.window || {};
require('../data/uk-chart-data.js'); require('../data/uk-runways.js'); require('../data/uk-circuits.js');
const U = globalThis.window.UK_CHART;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const man = JSON.parse(fs.readFileSync(new URL('../audio/radio/manifest.json', import.meta.url), 'utf8'));
const sets = { p: new Set(man.p), c: new Set(man.c) };
function plan(text, role, cs) {
  const set = sets[role], out = [];
  for (const p of V.phrases(text, cs)) {
    if (set.has(p)) { out.push(p); continue; }
    const w = p.split(' '); let i = 0;
    while (i < w.length) { let hit = null, j = Math.min(w.length, i + 16); for (; j > i; j--) { const k = w.slice(i, j).join(' '); if (set.has(k)) { hit = k; break; } } if (!hit) return null; out.push(hit); i = j; }
  }
  return out;
}
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
const ap = i => { const p = U.apt.find(x => x[0] === i); return { lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0] }; };
function calls(ids, join) {
  const wps = ids.map(ap), r = { wps, alt: 2000, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  return C.radioSequence(r, C.analyse(r, U.asp, { svcFor }), { callsign: 'G-XXXX', groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor,
    places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })), runways: globalThis.window.UK_RUNWAYS.ad, circuits: globalThis.window.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'),
    arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad), arrJoin: join });
}
const arr = cs => cs.filter(c => ['join', 'overhead', 'circuit', 'final', 'landed'].includes(c.kind));
const txt = c => c.x.map(e => e[1]).join(' | ');

test('Tower (Biggin Hill, runway 21 right-hand): overhead join, dead-side descent, then downwind, final, landed in order', () => {
  const a = arr(calls(['EGTB', 'EGKB'], { des: '21', type: 'overhead' }));
  assert.deepEqual(a.map(c => c.kind), ['join', 'overhead', 'circuit', 'final', 'landed']);
  assert.match(txt(a[0]), /join overhead runway \[21\], right-hand circuit/);
  assert.match(txt(a[1]), /descend dead side, report downwind/);
  assert.match(a[0].title, /overhead join/);
  for (let i = 1; i < a.length; i++) assert.ok(a[i].s > a[i - 1].s, 'calls in route order');
});
test('Tower: straight-in approach has no downwind call and says "final runway 21, straight-in"', () => {
  const a = arr(calls(['EGTB', 'EGKB'], { des: '21', type: 'straight' }));
  assert.deepEqual(a.map(c => c.kind), ['join', 'final', 'landed']);
  assert.match(txt(a[0]), /make straight-in approach runway \[21\]/);
  assert.match(txt(a[1]), /final runway \[21\], straight-in/);
});
test('A/G radio (Thruxton, runway 25 right-hand): pilot tells the radio operator the join; downwind join is unchanged', () => {
  const o = arr(calls(['EGTB', 'EGHO'], { des: '25', type: 'overhead' }));
  assert.match(txt(o[0]), /will join overhead/);
  assert.match(txt(o[1]), /overhead, descending dead side for runway \[25\]/);
  const d = arr(calls(['EGTB', 'EGHO'], { des: '25', type: 'downwind' })), n = arr(calls(['EGTB', 'EGHO'], null));
  assert.equal(d.map(txt).join('\n'), n.map(txt).join('\n'));
});
test('the chosen runway is used even when the wind favours the other end; an unknown runway is ignored, never invented', () => {
  const a = arr(calls(['EGTB', 'EGKB'], { des: '03', type: 'downwind' }));
  assert.match(txt(a[0]), /left-hand downwind runway \[03\]/);
  const b = arr(calls(['EGTB', 'EGKB'], { des: '99', type: 'overhead' }));
  assert.ok(!b.some(c => c.kind === 'overhead'));
});
test('QFE comes from the AIP threshold elevation of the runway in use, at both ends', () => {
  const a = txt(arr(calls(['EGTB', 'EGKB'], { des: '21', type: 'downwind' }))[0]), b = txt(arr(calls(['EGTB', 'EGKB'], { des: '03', type: 'downwind' }))[0]);
  assert.match(a, /QFE \[\d{3,4}\]/); assert.match(b, /QFE \[\d{3,4}\]/);
});
test('every join line is made from the recorded clips (no device voice needed)', () => {
  const miss = [];
  for (const [r, des] of [[['EGTB', 'EGKB'], '21'], [['EGTB', 'EGHO'], '25'], [['EGTB', 'EGTK'], '19'], [['EGKA', 'EGHR'], '14']])
    for (const type of ['downwind', 'overhead', 'straight'])
      for (const c of arr(calls(r, { des, type }))) for (const e of c.x) if (!plan(e[1], e[0] === 'atc' ? 'c' : 'p', 'G-XXXX')) miss.push(e[1]);
  assert.equal(miss.length, 0, miss.slice(0, 4).join(' | '));
});
console.log(pass + ' passed');
