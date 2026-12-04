// Unit tests for the UK route chart core: route/airspace intersection with altitude,
// NOTAMs along the route, and radio-call sequencing.
// Run: node tests/route-chart.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../js/route-chart-core.js');
const Geom = require('../js/notams-geom.js');

let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };

/* A square box of airspace 0.2 deg wide centred on (51, 0), and a route from west to east through it. */
function box(n, k, c, lo, hi, cx = 0, cy = 51, h = 0.1) {
  return { n, k, c, lo, hi, g: [cy - h, cx - h, cy - h, cx + h, cy + h, cx + h, cy + h, cx - h] };
}
const W = { lat: 51, lon: -0.5, name: 'West', icao: 'EGWW' };
const E = { lat: 51, lon: 0.5, name: 'East', icao: 'EGEE' };
const route = (alt, extra) => Object.assign({ wps: [W, E], alt, legAlts: [] }, extra || {});

test('legs: distance and true track', () => {
  const L = C.legs(route(2000));
  assert.equal(L.length, 1);
  assert.ok(Math.abs(L[0].dist - 37.76) < 0.2, 'about 37.8 NM along 51N for 1 degree of longitude, got ' + L[0].dist);
  assert.ok(Math.abs(L[0].track - 90) < 0.5);
  const N = C.legs({ wps: [{ lat: 50, lon: 0 }, { lat: 51, lon: 0 }], alt: 2000 });
  assert.ok(Math.abs(N[0].dist - 60.04) < 0.2 && Math.abs(N[0].track) < 0.01);
});

test('crossings: entry and exit along track', () => {
  const a = box('TEST CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT']);
  const iv = C.crossings(route(2000), a);
  assert.equal(iv.length, 1);
  const tot = C.totalNm(route(2000));
  assert.ok(Math.abs(iv[0][0] - tot * 0.4) < 0.3, 'enters 40% along, got ' + iv[0][0]);
  assert.ok(Math.abs(iv[0][1] - tot * 0.6) < 0.3, 'leaves 60% along, got ' + iv[0][1]);
});

test('crossings: a route that misses the box has none, a route starting inside starts at 0', () => {
  const a = box('X', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'], 0, 52);
  assert.equal(C.crossings(route(2000), a).length, 0);
  const b = box('ATZ', 'ATZ', 'G', [0, 'SFC'], [2000, 'ALT'], -0.5, 51, 0.03);
  const iv = C.crossings(route(1500), b);
  assert.equal(iv.length, 1);
  assert.equal(iv[0][0], 0);
});

test('altitude: inside / below / above with margins (inclusive limits, FL on 1013)', () => {
  assert.deepEqual(C.verticalStatus(2000, [2500, 'ALT'], [195, 'FL']).status, 'below');
  assert.equal(C.verticalStatus(2000, [2500, 'ALT'], [195, 'FL']).margin, 500);
  assert.equal(C.verticalStatus(2500, [2500, 'ALT'], [195, 'FL']).status, 'inside');
  assert.equal(C.verticalStatus(3000, [0, 'SFC'], [2500, 'ALT']).status, 'above');
  assert.equal(C.limitFt([65, 'FL']), 6500);
});

test('analyse: Class D control zone at 2,000 ft is inside, needs a clearance, warning severity', () => {
  const asp = [box('TEST CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT']), box('TEST TMA', 'TMA', 'A', [2500, 'ALT'], [195, 'FL'], 0, 51, 0.3)];
  asp[0].s = ['Test Approach', '120.000', 'AIP'];
  const A = C.analyse(route(2000), asp);
  const ctr = A.airspace.find(x => x.name === 'TEST CTR');
  const tma = A.airspace.find(x => x.name === 'TEST TMA');
  assert.equal(ctr.vertical, 'inside');
  assert.equal(ctr.severity, 'warning');
  assert.ok(ctr.procedures.some(p => /clearance is required/.test(p.t)));
  assert.ok(ctr.procedures.some(p => /Test Approach on 120\.000/.test(p.t)));
  assert.equal(tma.vertical, 'below');
  assert.equal(tma.margin, 500);
  assert.equal(tma.severity, 'caution');
  assert.ok(A.airspace.indexOf(tma) < A.airspace.indexOf(ctr), 'listed in route order (TMA box is entered first)');
});

test('analyse: changing altitude changes the answer (fly under the CTA base)', () => {
  const cta = box('TEST CTA', 'CTA', 'D', [1500, 'ALT'], [2500, 'ALT']);
  assert.equal(C.analyse(route(2000), [cta]).airspace[0].vertical, 'inside');
  const low = C.analyse(route(1200), [cta]).airspace[0];
  assert.equal(low.vertical, 'below');
  assert.equal(low.procedures.length, 1);
  assert.match(low.procedures[0].t, /Do not climb into it/);
});

test('analyse: per-leg altitude is used for the leg that crosses the airspace', () => {
  const mid = { lat: 51, lon: -0.2, name: 'Mid' };
  const cta = box('TEST CTA', 'CTA', 'D', [1500, 'ALT'], [2500, 'ALT']);
  const r = { wps: [W, mid, E], alt: 2000, legAlts: [2000, 1200] };
  const it = C.analyse(r, [cta]).airspace[0];
  assert.equal(it.vertical, 'below');
  assert.equal(it.alt, 1200);
});

test('analyse: Class A inside is danger with the no-VFR procedure; prohibited area too', () => {
  const a = C.analyse(route(3000), [box('A', 'TMA', 'A', [2500, 'ALT'], [195, 'FL'])]).airspace[0];
  assert.equal(a.severity, 'danger');
  assert.match(a.procedures[0].t, /not allowed in Class A/);
  const p = C.analyse(route(1000), [box('P1', 'P', '', [0, 'SFC'], [2000, 'ALT'])]).airspace[0];
  assert.equal(p.severity, 'danger');
  assert.match(p.procedures[0].t, /prohibited/);
});

test('analyse: danger area within 2 NM but not crossed is reported as near', () => {
  const d = box('EGD999 TEST', 'D', '', [0, 'SFC'], [5000, 'ALT'], 0, 51.04, 0.01);
  const A = C.analyse(route(2000), [d]);
  assert.equal(A.airspace.length, 0);
  assert.equal(A.near.length, 1);
  assert.ok(A.near[0].d > 1.5 && A.near[0].d < 2);
});

test('procedures never invent a frequency', () => {
  const a = box('NO FREQ CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT']);
  const it = C.analyse(route(2000), [a]).airspace[0];
  assert.ok(it.procedures.some(p => /Frequency not in this app's data: check the chart and the UK AIP/.test(p.t)));
  assert.ok(!it.procedures.some(p => /\d{3}\.\d{3}/.test(p.t)));
});

const NOW = Date.parse('2026-12-04T10:00:00Z');
const nt = (o) => Object.assign({ id: 'X1/26', category: 'warning', text: '', lower: 'SFC', upper: '2000FT AMSL', validFrom: '2026-12-04T08:00:00Z', validTo: '2026-12-04T18:00:00Z' }, o);
test('NOTAMs along route: circle within radius + 5 NM buffer is included, far one is not', () => {
  const near = nt({ id: 'N1/26', lat: 51.1, lon: 0, radiusNm: 2 });   // 6 NM north, radius 2 -> 4 NM from route
  const far = nt({ id: 'N2/26', lat: 51.3, lon: 0, radiusNm: 2 });    // 18 NM north
  const r = C.notamsAlong(route(2000), [near, far], { now: NOW, geomFn: n => Geom.parseGeometry(n.text) });
  assert.deepEqual(r.items.map(i => i.n.id), ['N1/26']);
  assert.ok(Math.abs(r.items[0].d - 4) < 0.2);
  assert.equal(r.items[0].vertical, 'inside');
});
test('NOTAMs along route: polygon from the text, vertical status, expired and wide ones', () => {
  const poly = nt({ id: 'P1/26', upper: '1000FT AMSL', text: 'UAS OPS WI AREA 510600N 0000600W 510600N 0000600E 505400N 0000600E 505400N 0000600W 510600N 0000600W SFC-1000FT AMSL' });
  const old = nt({ id: 'O1/26', lat: 51, lon: 0, radiusNm: 1, validTo: '2026-12-03T10:00:00Z' });
  const wide = nt({ id: 'W1/26', lat: 54, lon: -2, radiusNm: 999 });
  const r = C.notamsAlong(route(2000), [poly, old, wide], { now: NOW, geomFn: n => Geom.parseGeometry(n.text) });
  assert.deepEqual(r.items.map(i => i.n.id), ['P1/26']);
  assert.equal(r.items[0].d, 0);
  assert.equal(r.items[0].vertical, 'above');
  assert.equal(r.wide, 1);
});
test('NOTAMs along route: aerodrome notices only for the airfields on the route', () => {
  const twy = nt({ id: 'A1/26', category: 'aerodrome', location: 'EGLL', locations: ['EGLL'], lat: 51, lon: 0, radiusNm: 5, lower: '', upper: '' });
  const dep = nt({ id: 'A2/26', category: 'aerodrome', location: 'EGWW', locations: ['EGWW'], lat: 51, lon: -0.5, radiusNm: 5, lower: '', upper: '' });
  const r = C.notamsAlong(route(2000), [twy, dep], { now: NOW });
  assert.deepEqual(r.items.map(i => i.n.id), ['A2/26']);
});
test('NOTAMs along route: sorted by distance along the route', () => {
  const a = nt({ id: 'B/26', lat: 51, lon: 0.3, radiusNm: 1 }), b = nt({ id: 'A/26', lat: 51, lon: -0.3, radiusNm: 1 });
  const r = C.notamsAlong(route(2000), [a, b], { now: NOW });
  assert.deepEqual(r.items.map(i => i.n.id), ['A/26', 'B/26']);
});

test('radio: departure first, joining and circuit last, all in distance order', () => {
  const asp = [box('TEST CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'])];
  asp[0].s = ['Test Radar', '125.000', 'AIP'];
  const r = route(2000);
  const calls = C.radioSequence(r, C.analyse(r, asp), { callsign: 'G-ABCD', depUnit: { cs: 'West Radio', f: '122.000', src: 'AIP' }, arrUnit: { cs: 'East Information', f: '123.000', src: 'AIP' } });
  assert.equal(calls[0].kind, 'departure');
  assert.equal(calls[0].s, 0);
  assert.match(calls[0].pilot[0], /^West Radio, G-ABCD, radio check/);
  assert.equal(calls[calls.length - 1].kind, 'circuit');
  assert.equal(calls[calls.length - 2].kind, 'join');
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].s >= calls[i - 1].s, 'sorted');
});
test('radio: Class D transit request is made before the boundary, with the clearance read back', () => {
  const asp = [box('TEST CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'])];
  asp[0].s = ['Test Radar', '125.000', 'AIP'];
  const r = route(2000);
  const A = C.analyse(r, asp);
  const sIn = A.airspace[0].sIn;
  const calls = C.radioSequence(r, A, { callsign: 'G-ABCD' });
  const tr = calls.find(c => c.kind === 'transit');
  assert.ok(tr, 'has a transit call');
  assert.ok(tr.s < sIn, 'call comes before entering (' + tr.s + ' < ' + sIn + ')');
  assert.equal(tr.unit, 'Test Radar');
  assert.equal(tr.f, '125.000');
  assert.match(tr.pilot[0], /^Test Radar, G-ABCD, request zone transit\.$/);
  assert.equal(tr.readback[0], 'Squawk [code], cleared to cross the zone, VFR, not above altitude 2,000 feet, QNH [pressure], wilco, G-ABCD.');
  const w = calls.find(c => c.kind === 'warn' && c.ref && c.ref.name === 'TEST CTR');
  assert.ok(w && w.s > tr.s && w.s < sIn, 'boundary warning after the call and before the boundary');
  assert.equal(C.callAt(calls, sIn).kind, 'warn');
});
test('radio: below a Class D CTA you get an optional Basic Service call, not a transit', () => {
  const cta = box('TEST CTA', 'CTA', 'D', [2500, 'ALT'], [4500, 'ALT']);
  cta.s = ['Test Radar', '125.000', 'AIP'];
  const r = route(2000);
  const calls = C.radioSequence(r, C.analyse(r, [cta]), {});
  assert.ok(!calls.some(c => c.kind === 'transit'));
  const b = calls.find(c => c.kind === 'basic');
  assert.ok(b);
  assert.match(b.pilot[0], /request Basic Service/);
  assert.ok(calls.some(c => c.kind === 'warn' && /Do not climb/.test(c.note)), 'base 500 ft above: warning');
});
test('radio: ATZ transit and MATZ penetration (15 NM rule), Class A and danger-area warnings', () => {
  const far = { lat: 51, lon: 1.5, name: 'Far' };
  const r = { wps: [W, far], alt: 2000, legAlts: [] };
  const atz = box('MID ATZ', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], 0.2, 51, 0.03); atz.s = ['Mid Radio', '130.000', 'AIP'];
  const matz = box('BIG MATZ', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 1.1, 51, 0.08); matz.s = ['Big Zone', '131.000', 'AIP'];
  const da = box('EGD001', 'D', '', [0, 'SFC'], [5000, 'ALT'], -0.1, 51, 0.03);
  const A = C.analyse(r, [atz, matz, da]);
  const calls = C.radioSequence(r, A, {});
  const atzCall = calls.find(c => c.kind === 'atz');
  assert.match(atzCall.pilot[0], /^Mid Radio, G-XXXX, request ATZ transit\.$/);
  const m = calls.find(c => c.kind === 'matz');
  const mIn = A.airspace.find(x => x.name === 'BIG MATZ').sIn;
  assert.ok(Math.abs((mIn - m.s) - 15) < 0.7, 'MATZ call about 15 NM before the boundary, got ' + (mIn - m.s));
  assert.ok(calls.some(c => c.kind === 'warn' && /EGD001/.test(c.note)));
  const rA = route(3000);
  const cA = C.radioSequence(rA, C.analyse(rA, [box('A', 'TMA', 'A', [2500, 'ALT'], [195, 'FL'])]), {});
  assert.ok(cA.some(c => c.warn && c.danger && /VFR flight is not allowed/.test(c.note)));
});
test('radio: unknown units are never given a made-up frequency', () => {
  const r = route(2000);
  const calls = C.radioSequence(r, C.analyse(r, [box('NO FREQ CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'])]), {});
  calls.forEach(c => assert.ok(c.f == null || /^\d{3}\.\d{3}$/.test(c.f)));
  assert.equal(calls.find(c => c.kind === 'transit').f, null);
  assert.equal(calls[0].unit, '[airfield radio]');
});
test('airfieldUnit: the app UK AIP sheet wins (Wycombe Radio, not openAIP "Tower")', () => {
  const detail = { EGWW: { lat: 51, lon: -0.5, ats: [{ svc: 'A/G', cs: 'West Radio', f: '126.555' }] } };
  const atz = box('WEST', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], -0.5, 51, 0.03); atz.s = ['West Tower', '126.555', 'AIP'];
  assert.equal(C.airfieldUnit(W, detail, [atz]).cs, 'West Radio');
  assert.equal(C.airfieldUnit({ lat: 51, lon: -0.5 }, {}, [atz]).cs, 'West Tower');
  assert.equal(C.airfieldUnit({ lat: 40, lon: 10 }, {}, [atz]), null);
});
test('callAt / pointAt: the active call and the plane position follow the distance flown', () => {
  const r = route(2000);
  const tot = C.totalNm(r);
  const p = C.pointAt(r, tot / 2);
  assert.ok(Math.abs(p.lon) < 0.01 && Math.abs(p.lat - 51) < 0.01);
  const calls = [{ s: 0, i: 0 }, { s: 5, i: 1 }, { s: 9, i: 2 }];
  assert.equal(C.callAt(calls, 4.9).i, 0);
  assert.equal(C.callAt(calls, 5).i, 1);
  assert.equal(C.callAt(calls, 30).i, 2);
});

/* ---- v2: units from the UK AIP AD 2.18 table, call order and advice ---- */
const AD = {
  EGWW: { aero: ['West Radio', '126.555', 'A/G', 'HO'], app: null },
  EGEE: { aero: ['East Tower', '123.155', 'TWR', 'HO'], app: ['East Approach', '123.155', 'APP', 'HO'] }
};
test('airfieldUnit: AD 2.18 table first; joining goes to Approach, circuit to the aerodrome unit (Tower)', () => {
  const detail = { EGEE: { lat: 51, lon: 0.5, ats: [{ svc: 'A/G', cs: 'East Radio', f: '123.155' }] } };
  assert.equal(C.airfieldUnit(E, detail, [], AD, 'join').cs, 'East Approach');
  assert.equal(C.airfieldUnit(E, detail, [], AD).cs, 'East Tower');
  assert.equal(C.airfieldUnit(E, detail, [], AD).why, 'UK AIP AD 2.18 EGEE (TWR)');
  assert.equal(C.airfieldUnit(W, {}, [], AD, 'join').cs, 'West Radio', 'no Approach unit: join with the aerodrome unit');
  /* without the table, the airfield sheet still prefers Tower over air/ground for the circuit */
  const d2 = { EGEE: { ats: [{ svc: 'A/G', cs: 'East Radio', f: '1' }, { svc: 'TWR', cs: 'East Tower', f: '2' }, { svc: 'APP', cs: 'East Approach', f: '3' }] } };
  assert.equal(C.airfieldUnit(E, d2, []).cs, 'East Tower');
  assert.equal(C.airfieldUnit(E, d2, [], null, 'join').cs, 'East Approach');
});
test('radio: the circuit call goes to the Tower, the joining call to Approach', () => {
  const r = route(2000);
  const calls = C.radioSequence(r, C.analyse(r, []), { depUnit: C.airfieldUnit(W, null, [], AD), arrUnit: C.airfieldUnit(E, null, [], AD, 'join'), arrCircuitUnit: C.airfieldUnit(E, null, [], AD) });
  const j = calls.find(c => c.kind === 'join'), c = calls.find(c => c.kind === 'circuit');
  assert.equal(j.unit, 'East Approach'); assert.equal(c.unit, 'East Tower'); assert.equal(c.f, '123.155');
  assert.ok(/If East Approach is not open/.test(j.note) && /East Tower 123.155/.test(j.note));
  assert.ok(j.s < c.s);
});
test('radio: back-to-back zones: ask the first unit for a frequency change before calling the next one', () => {
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'A' }, { lat: 51, lon: 0.6, name: 'B' }], alt: 2000, legAlts: [] };
  const z1 = { n: 'ONE CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.45, 50.9, 0.0, 51.1, 0.0, 51.1, -0.45], s: ['One Radar', '125.625', 'AIP'] };
  const z2 = { n: 'TWO CTA 1', k: 'CTA', c: 'D', lo: [1500, 'ALT'], hi: [2500, 'ALT'], g: [50.9, 0.0, 50.9, 0.4, 51.1, 0.4, 51.1, 0.0], s: ['Two Radar', '133.440', 'AIP'] };
  const A = C.analyse(r, [z1, z2]);
  const calls = C.radioSequence(r, A, {});
  const t = calls.filter(c => c.kind === 'transit');
  assert.equal(t.length, 2);
  assert.equal(t[0].unit, 'One Radar'); assert.equal(t[1].unit, 'Two Radar');
  assert.ok(t[0].s < t[1].s, 'first zone first');
  const x2 = A.airspace.find(x => x.name === 'TWO CTA 1');
  assert.ok(t[1].s < x2.sIn, 'second request before its boundary');
  const h = calls.find(c => c.kind === 'handover');
  assert.ok(h && h.unit === 'One Radar' && /request frequency change to Two Radar 133.440/.test(h.pilot[0]), JSON.stringify(h));
  assert.ok(h.s < t[1].s && h.s > t[0].s, 'handover between the two requests');
  assert.equal(t[1].pilot[0], 'Two Radar, G-XXXX, request zone transit.');
  assert.ok(/still in the One CTR with One Radar/.test(t[1].note));
  /* the zone note always says: avoid it or get a clearance */
  assert.ok(/Either avoid it/.test(t[0].note) && /cleared to cross/.test(t[0].note));
  /* the departure call warns about the zone before take-off */
  assert.ok(/Before take-off: your route enters the One CTR \(Class D\)/.test(calls[0].note) && /One Radar 125.625/.test(calls[0].note));
});
test('radio: an ATZ inside a zone you are transiting: route clear, or ask the zone controller first', () => {
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'A' }, { lat: 51, lon: 0.6, name: 'B' }], alt: 2000, legAlts: [] };
  const z1 = { n: 'ONE CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.45, 50.9, 0.45, 51.1, 0.45, 51.1, -0.45], s: ['One Radar', '125.625', 'AIP'] };
  const atz = box('INNER ATZ', 'ATZ', 'D', [0, 'SFC'], [2200, 'ALT'], 0, 51, 0.03); atz.s = ['Inner Radio', '122.605', 'AIP'];
  const calls = C.radioSequence(r, C.analyse(r, [z1, atz]), {});
  const a = calls.find(c => c.kind === 'atz'), h = calls.find(c => c.kind === 'handover');
  assert.ok(h && /^One Radar, .*frequency change to Inner Radio 122.605/.test(h.pilot[0]) && h.s < a.s);
  assert.ok(/route clear of it/.test(a.note));
});
test('radio: a blank frequency stays blank, with the reason carried for "check AIP"', () => {
  const r = route(2000);
  const z = box('BLANK CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT']); z.s = ['Blank Radar', '', 'AIP', 'AD 2.18 lists 2 frequencies for Blank Radar with no VFR designation'];
  const t = C.radioSequence(r, C.analyse(r, [z], { svcFor: a => a.s ? { cs: a.s[0], f: a.s[1], src: a.s[2], why: a.s[3] } : null }), {}).find(c => c.kind === 'transit');
  assert.equal(t.f, null); assert.ok(/no VFR designation/.test(t.why));
});


/* ---- v3: real CAP 413 / CAA SSL 22 phraseology for each unit type; no description text in place of a reply ---- */
const META = /replies with|gives information|AFIS or|air\/ground|ATC:|\bor the controller\b|for example|as instructed/i;
function allLines(calls) { return calls.filter(c => c.x).flatMap(c => c.x.map(e => e[1])); }
test('radio v3: Tower circuit is the real exchange (downwind, number, report final, cleared to land)', () => {
  const r = route(2000);
  const calls = C.radioSequence(r, C.analyse(r, []), { depUnit: C.airfieldUnit(W, null, [], AD), arrUnit: C.airfieldUnit(E, null, [], AD, 'join'), arrCircuitUnit: C.airfieldUnit(E, null, [], AD) });
  const c = calls.find(c => c.kind === 'circuit');
  assert.deepEqual(c.x, [
    ['me', 'G-XXXX, downwind.'], ['atc', 'G-XXXX, number [sequence], report final.'], ['rb', 'Number [sequence], wilco, G-XXXX.'],
    ['me', 'G-XXXX, final.'], ['atc', 'G-XXXX, runway [designator], cleared to land, surface wind [direction] degrees [speed] knots.'],
    ['rb', 'Runway [designator], cleared to land, G-XXXX.']]);
  const j = calls.find(c => c.kind === 'join');
  assert.equal(j.x[3][1], 'G-XXXX, join [left/right]-hand downwind runway [designator], QFE [pressure].');
  const d = calls[0];
  assert.equal(d.x[0][1], 'West Radio, G-XXXX, radio check 126.555.');
  assert.equal(d.x[1][1], 'G-XXXX, West Radio, readability five.');
  allLines(calls).forEach(t => assert.ok(!META.test(t), 'no description text: ' + t));
});
test('radio v3: AFIS circuit uses "land at your discretion"; air/ground gives wind only, never a clearance', () => {
  const r = route(2000);
  const afis = { cs: 'East Information', f: '123.000', src: 'AIP', svc: 'AFIS' }, ag = { cs: 'East Radio', f: '123.000', src: 'AIP', svc: 'A/G' };
  const ca = C.radioSequence(r, C.analyse(r, []), { arrUnit: afis }).find(c => c.kind === 'circuit');
  assert.ok(ca.x.some(e => /land at your discretion, surface wind/.test(e[1])) && !ca.x.some(e => /cleared to land/.test(e[1])));
  assert.ok(ca.x.some(e => e[0] === 'rb' && /^Landing /.test(e[1])));
  const cg = C.radioSequence(r, C.analyse(r, []), { arrUnit: ag }).find(c => c.kind === 'circuit');
  assert.ok(!cg.x.some(e => /cleared|discretion/.test(e[1])) && cg.x.some(e => /surface wind/.test(e[1])));
  [ca, cg].forEach(c => c.x.forEach(e => assert.ok(!META.test(e[1]), e[1])));
});
test('radio v3: ATZ transit with air/ground radio is information only; with a Tower it is a clearance', () => {
  const far = { lat: 51, lon: 1.5, name: 'Far' };
  const r = { wps: [W, far], alt: 2000, legAlts: [] };
  const mk = cs => { const a = box('MID ATZ', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], 0.2, 51, 0.03); a.s = [cs, '130.000', 'AIP']; return a; };
  const ag = C.radioSequence(r, C.analyse(r, [mk('Mid Radio')]), {}).find(c => c.kind === 'atz');
  assert.ok(!ag.x.some(e => /cleared/.test(e[1])) && ag.x.some(e => /entering the ATZ from the west/.test(e[1])), JSON.stringify(ag.x));
  const tw = C.radioSequence(r, C.analyse(r, [mk('Mid Tower')]), {}).find(c => c.kind === 'atz');
  assert.ok(tw.x.some(e => /cleared to cross the ATZ, not above altitude 2,000 feet/.test(e[1])));
});
test('radio v3: leaving the departure ATZ names the next unit', () => {
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'A' }, { lat: 51, lon: 0.6, name: 'B' }], alt: 2000, legAlts: [] };
  const dz = box('DEP ATZ', 'ATZ', 'G', [0, 'SFC'], [2000, 'ALT'], -0.6, 51, 0.03); dz.s = ['A Radio', '120.000', 'AIP'];
  const z1 = { n: 'ONE CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.3, 50.9, 0.0, 51.1, 0.0, 51.1, -0.3], s: ['One Radar', '125.625', 'AIP'] };
  const calls = C.radioSequence(r, C.analyse(r, [dz, z1]), { depUnit: { cs: 'A Radio', f: '120.000', src: 'AIP', svc: 'A/G' } });
  const l = calls.find(c => c.kind === 'leave-atz');
  assert.ok(l && /changing to One Radar 125.625\.$/.test(l.x[0][1]), l && l.x[0][1]);
});

console.log(`\n${pass} passed`);
