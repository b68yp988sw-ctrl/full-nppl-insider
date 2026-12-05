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
  assert.match(calls[0].pilot[0], /^West Radio, G-ABCD, .*radio check 122\.000 and request taxi information\.$/);
  assert.deepEqual(calls.slice(-4).map(c => c.kind), ['join', 'circuit', 'final', 'landed']);
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].s >= calls[i - 1].s, 'sorted');
});
test('radio: Class D transit request is made before the boundary, with the clearance read back', () => {
  const asp = [box('TEST CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'])];
  asp[0].s = ['Test Radar', '125.000', 'AIP'];
  const r = route(2000);
  const A = C.analyse(r, asp);
  const sIn = A.airspace[0].sIn;
  const calls = C.radioSequence(r, A, { callsign: 'G-ABCD' });
  const tr = calls.find(c => c.kind === 'transit' && c.phase === 'call');
  assert.ok(tr, 'has a transit call');
  assert.ok(tr.s < sIn, 'call comes before entering (' + tr.s + ' < ' + sIn + ')');
  assert.equal(tr.unit, 'Test Radar');
  assert.equal(tr.f, '125.000');
  assert.match(tr.pilot[0], /^Test Radar, G-ABCD, request Basic Service and zone transit\.$/); /* CAA SSL 22 */
  assert.equal(tr.readback[0], 'Basic Service, squawk [code], G-ABCD.');
  const cl = calls.find(c => c.kind === 'transit' && c.phase === 'clear');
  assert.ok(cl.s > tr.s && cl.s < sIn);
  assert.match(cl.x[0][1], /^G-ABCD, identified .*, cleared to cross the zone, VFR, not above altitude 2,000 feet, QNH \[pressure\], report entering the zone /);
  assert.equal(cl.readback[0], 'Cleared to cross the zone, VFR, not above altitude 2,000 feet, QNH [pressure], wilco, G-ABCD.');
  const w = calls.find(c => c.kind === 'warn' && c.ref && c.ref.name === 'TEST CTR');
  assert.ok(w && w.s > tr.s && w.s < sIn, 'boundary warning after the call and before the boundary');
  const en = calls.find(c => c.phase === 'enter' && c.eng === tr.eng);
  assert.ok(en.s >= sIn - 1e-6 && /radar control service, report leaving the zone/.test(en.x[1][1]));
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
test('radio: back-to-back zones: the first controller hands you over ("contact ... on ...", read back) before the next request', () => {
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'A' }, { lat: 51, lon: 0.6, name: 'B' }], alt: 2000, legAlts: [] };
  const z1 = { n: 'ONE CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.45, 50.9, 0.0, 51.1, 0.0, 51.1, -0.45], s: ['One Radar', '125.625', 'AIP'] };
  const z2 = { n: 'TWO CTA 1', k: 'CTA', c: 'D', lo: [1500, 'ALT'], hi: [2500, 'ALT'], g: [50.9, 0.0, 50.9, 0.4, 51.1, 0.4, 51.1, 0.0], s: ['Two Radar', '133.440', 'AIP'] };
  const A = C.analyse(r, [z1, z2]);
  const calls = C.radioSequence(r, A, {});
  const t = calls.filter(c => c.kind === 'transit' && c.phase === 'call');
  assert.equal(t.length, 2);
  assert.equal(t[0].unit, 'One Radar'); assert.equal(t[1].unit, 'Two Radar');
  const x2 = A.airspace.find(x => x.name === 'TWO CTA 1');
  assert.ok(t[0].s < t[1].s && t[1].s < x2.sIn, 'second request after the first, before its boundary');
  const h = calls.find(c => c.phase === 'leave' && c.unit === 'One Radar');
  assert.deepEqual(h.x, [['atc', 'G-XXXX, contact Two Radar on 133.440.'], ['rb', 'Two Radar 133.440, G-XXXX.']]);
  assert.ok(h.s < t[1].s && h.s > t[0].s, 'handover between the two requests');
  /* handed over (CAP 413 para 3.26): callsign and level only; no new freecall, no new request, the squawk is kept */
  assert.deepEqual(t[1].x, [['me', 'Two Radar, G-XXXX, altitude 2,000 feet.'], ['atc', 'G-XXXX, Two Radar, roger.']]);
  const c2 = calls.find(c => c.unit === 'Two Radar' && c.phase === 'clear');
  assert.ok(c2 && !/identified|squawk/.test(c2.x[0][1]) && /^G-XXXX, cleared to cross the controlled airspace/.test(c2.x[0][1]), c2 && c2.x[0][1]);
});

test('radio: an ATZ inside a zone you are transiting: no separate call voiced, a warning to route clear or ask the controller', () => {
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'A' }, { lat: 51, lon: 0.6, name: 'B' }], alt: 2000, legAlts: [] };
  const z1 = { n: 'ONE CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.45, 50.9, 0.45, 51.1, 0.45, 51.1, -0.45], s: ['One Radar', '125.625', 'AIP'] };
  const atz = box('INNER ATZ', 'ATZ', 'D', [0, 'SFC'], [2200, 'ALT'], 0, 51, 0.03); atz.s = ['Inner Radio', '122.605', 'AIP'];
  const calls = C.radioSequence(r, C.analyse(r, [z1, atz]), {});
  assert.ok(!calls.some(c => c.kind === 'atz'));
  const w = calls.find(c => c.warn && /ATZ inside the One CTR/.test(c.title));
  assert.ok(w && /Inner Radio 122.605/.test(w.note) && /stay clear/.test(w.note) && /ask One Radar/.test(w.note));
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
  const fin = calls.find(c => c.kind === 'final');
  const landed = calls.find(c => c.kind === 'landed');
  assert.deepEqual(c.x, [
    ['me', 'G-XXXX, downwind.'], ['atc', 'G-XXXX, number [sequence], report final.'], ['rb', 'Number [sequence], wilco, G-XXXX.']]);
  assert.deepEqual(fin.x, [
    ['me', 'G-XXXX, final.'], ['atc', 'G-XXXX, runway [designator: Check with airfield], cleared to land, surface wind [direction] degrees [speed] knots.'],
    ['rb', 'Runway [designator: Check with airfield], cleared to land, G-XXXX.']]);
  assert.ok(c.s < fin.s && fin.s < landed.s);
  const j = calls.find(c => c.kind === 'join');
  assert.equal(j.x[3][1], 'G-XXXX, join [circuit direction: Check with airfield] downwind runway [designator: Check with airfield], QFE [pressure: Check with airfield].');
  const d = calls[0];
  assert.equal(d.x[0][1], 'West Radio, G-XXXX, C42 at [parking position], VFR to East, [number] POB, radio check 126.555 and request taxi information.');
  assert.match(d.x[1][1], /^G-XXXX, West Radio, readability five, runway \[designator: Check with airfield\]/);
  allLines(calls).forEach(t => assert.ok(!META.test(t), 'no description text: ' + t));
});
test('radio v3: AFIS circuit uses "land at your discretion"; air/ground gives wind only, never a clearance', () => {
  const r = route(2000);
  const afis = { cs: 'East Information', f: '123.000', src: 'AIP', svc: 'AFIS' }, ag = { cs: 'East Radio', f: '123.000', src: 'AIP', svc: 'A/G' };
  const aCalls = C.radioSequence(r, C.analyse(r, []), { arrUnit: afis });
  const ca = aCalls.find(c => c.kind === 'circuit'), fa = aCalls.find(c => c.kind === 'final');
  assert.ok(fa.x.some(e => /land at your discretion, surface wind/.test(e[1])) && !aCalls.some(c => c.x && c.x.some(e => /cleared to land/.test(e[1]))));
  assert.ok(fa.x.some(e => e[0] === 'rb' && /^Landing /.test(e[1])));
  const gCalls = C.radioSequence(r, C.analyse(r, []), { arrUnit: ag });
  const cg = gCalls.find(c => c.kind === 'circuit'), fg = gCalls.find(c => c.kind === 'final');
  assert.ok(!gCalls.some(c => c.x && c.x.some(e => /cleared|discretion/.test(e[1]))));
  assert.ok(fg.x.some(e => /surface wind/.test(e[1])));
  [ca, fa, cg, fg].forEach(c => c.x.forEach(e => assert.ok(!META.test(e[1]), e[1])));
});
test('radio v3: ATZ transit with air/ground radio is information only; with a Tower it is a clearance', () => {
  const far = { lat: 51, lon: 1.5, name: 'Far' };
  const r = { wps: [W, far], alt: 2000, legAlts: [] };
  const mk = cs => { const a = box('MID ATZ', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], 0.2, 51, 0.03); a.s = [cs, '130.000', 'AIP']; return a; };
  const agCalls = C.radioSequence(r, C.analyse(r, [mk('Mid Radio')]), {}).filter(c => c.engType === 'atz');
  const agx = agCalls.flatMap(c => c.x);
  assert.ok(!agx.some(e => /cleared/.test(e[1])) && agx.some(e => /entering the ATZ from the west/.test(e[1])), JSON.stringify(agx));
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

/* ---- v4: every unit the route needs: entry, squawk (radar units) and exit, in order; MATZ per CAA SSL 22 / ENR 2.2;
   handover order on the real Booker -> Shoreham and Booker -> Oxford (Benson MATZ) routes ---- */
function engs(calls) {
  const m = new Map();
  calls.filter(c => c.eng != null).forEach(c => { if (!m.has(c.eng)) m.set(c.eng, []); m.get(c.eng).push(c); });
  return [...m.values()];
}
test('radio v4: every crossed unit gives call, squawk + read-back (radar), entering and leaving, in that order', () => {
  const r = { wps: [{ lat: 51, lon: -1.2, name: 'A' }, { lat: 51, lon: 1.4, name: 'B' }], alt: 2000, legAlts: [] };
  const ctr = box('ONE CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'], -0.5, 51, 0.1); ctr.s = ['One Radar', '125.625', 'AIP'];
  const matz = box('BIG', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.3, 51, 0.08); matz.s = ['Big Zone', '131.000', 'AIP'];
  const rmz = box('THREE RMZ', 'RMZ', '', [0, 'SFC'], [3000, 'ALT'], 0.75, 51, 0.05); rmz.s = ['Three Radar', '120.055', 'AIP'];
  const atz = box('MID ATZ', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], 1.1, 51, 0.03); atz.s = ['Mid Tower', '130.000', 'AIP'];
  const A = C.analyse(r, [ctr, matz, rmz, atz]);
  const calls = C.radioSequence(r, A, { groundspeedKt: 90, arrUnit: { cs: 'B Radio', f: '122.000', src: 'AIP', svc: 'A/G' } });
  const E4 = engs(calls);
  assert.deepEqual(E4.map(g => g[0].engType), ['transit', 'matz', 'rmz', 'atz']);
  E4.forEach(g => {
    const ph = g.map(c => c.phase);
    const want = g[0].engType === 'atz' ? ['call', 'enter', 'leave'] : ['call', 'clear', 'enter', 'leave'];
    assert.deepEqual(ph, want, g[0].engType + ' ' + ph);
    for (let i = 1; i < g.length; i++) assert.ok(g[i].s > g[i - 1].s, 'phases in distance order');
    const x = g.flatMap(c => c.x);
    assert.ok(/pass your message/.test(x[1][1]), 'pass your message');
    if (g[0].engType !== 'atz') assert.ok(x.some(e => e[0] === 'atc' && /squawk \[code\]/.test(e[1])) && x.some(e => e[0] === 'rb' && /squawk \[code\]/i.test(e[1])), 'squawk and read-back');
    if (g[0].engType !== 'atz') assert.ok(x.some(e => /identified/.test(e[1])), 'identified');
    const leave = g[g.length - 1].x;
    assert.ok(leave.some(e => /squawk 7000, frequency change approved|contact .* on \d{3}\.\d{3}|^G-XXXX, roger\.$/.test(e[1])), 'released: ' + JSON.stringify(leave));
    const ent = g.find(c => c.phase === 'enter'), ref = A.airspace.find(a => a.name === g[0].engName);
    assert.ok(Math.abs(ent.s - ref.sIn) < 0.7, 'entering report at the boundary');
  });
  /* each unit lets you go before the next is called */
  for (let i = 1; i < E4.length; i++) assert.ok(E4[i][0].s > E4[i - 1][E4[i - 1].length - 1].s, 'release before the next call');
  /* no placeholders except day values */
  calls.filter(c => c.x && c.eng != null).flatMap(c => c.x).forEach(e => (e[1].match(/\[[^\]]+\]/g) || []).forEach(t =>
    assert.ok(/^\[(code|pressure|height|designator|runway designator|left\/right|parking position|number|sequence|direction|speed|reported traffic|traffic information|circuit direction|QFE|Alpha 1)(: Check with airfield)?\]$/.test(t), 'placeholder ' + t + ' in ' + e[1])));
});
test('radio v4: MATZ: 15 NM / 5 min call, full message with heading, "MATZ penetration approved ... QFE ... hectopascals", report entering and leaving; CMATZ and ATZ notes', () => {
  /* v62: the 5 minutes use the planned groundspeed of the leg (true airspeed and wind), not a fixed fallback speed */
  const r = { wps: [W, { lat: 51, lon: 1.5, name: 'Far' }], alt: 2000, legAlts: [], tas: 240, wind: { dir: 0, kt: 0, ref: 'T' } };
  const m = box('ALPHA/BRAVO', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.9, 51, 0.08); m.s = ['Alpha Zone', '131.000', 'AIP'];
  const A = C.analyse(r, [m]);
  const calls = C.radioSequence(r, A, { groundspeedKt: 80 }); /* 240 kt: 5 minutes = 20 NM, greater than 15 NM (UK AIP ENR 2.2 para 2.2.1) */
  const g = engs(calls)[0], mIn = A.airspace[0].sIn;
  assert.ok(Math.abs((mIn - g[0].s) - 20) < 0.7, '5 minutes (20 NM at 240 kt) before, got ' + (mIn - g[0].s));
  assert.equal(g[0].x[0][1], 'Alpha Zone, G-XXXX, request Basic Service and MATZ penetration.');
  assert.match(g[0].x[2][1], /^G-XXXX, C42, West to Far, .*, altitude 2,000 feet, QNH \[pressure\], VFR, heading \d{3} degrees, request penetration of the Alpha\/Bravo MATZ \(combined MATZ\)\.$/);
  const cl = g.find(c => c.phase === 'clear');
  assert.match(cl.x[0][1], /MATZ penetration approved at \[height\], \[QFE: Check with airfield\], report entering the MATZ\.$/);
  assert.equal(cl.x[1][1], 'MATZ penetration approved at [height], [QFE: Check with airfield], wilco, G-XXXX.');
  assert.deepEqual(g.find(c => c.phase === 'enter').x.map(e => e[1]), ['G-XXXX, entering the MATZ, 2,000 feet.', 'G-XXXX, roger, report leaving.', 'Wilco, G-XXXX.']);
  assert.match(g.find(c => c.phase === 'leave').x[0][1], /^G-XXXX, leaving the MATZ to the /);
  assert.ok(/combined MATZ \(CMATZ\)/.test(g[0].note) && /does not include it/.test(g[0].note));
});
const RQ = require('../js/route-chart-core.js');
function realRoute(a, b) {
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js'); require('../data/uk-runways.js'); require('../data/uk-circuits.js');
  const U = globalThis.window.UK_CHART, ap = i => U.apt.find(x => x[0] === i);
  const P = [ap(a), ap(b)];
  const r = { wps: P.map(p => ({ lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0] })), alt: 2000, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  const An = RQ.analyse(r, U.asp, { svcFor: x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null });
  return RQ.radioSequence(r, An, { groundspeedKt: 74, lars: U.lars, ad: U.ad, places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })),
    depUnit: RQ.airfieldUnit(r.wps[0], null, U.asp, U.ad), arrUnit: RQ.airfieldUnit(r.wps[1], null, U.asp, U.ad, 'join'), arrCircuitUnit: RQ.airfieldUnit(r.wps[1], null, U.asp, U.ad) });
}
function unitOrder(calls) { const o = []; calls.filter(c => !c.warn && c.unit).forEach(c => { if (o[o.length - 1] !== c.unit) o.push(c.unit); }); return o; }
test('radio v4: Booker -> Shoreham: Wycombe Radio, Heathrow Radar, Farnborough Radar, Gatwick Director, Shoreham Approach, Shoreham Tower, with handovers in order', () => {
  const calls = realRoute('EGTB', 'EGKA');
  assert.deepEqual(unitOrder(calls), ['Wycombe Radio', 'Heathrow Radar', 'Farnborough Radar', 'Gatwick Director', 'Shoreham Approach', 'Shoreham Tower']);
  const lv = calls.filter(c => c.phase === 'leave');
  assert.deepEqual(lv.map(c => c.x.find(e => e[0] === 'atc')[1]), [
    'G-XXXX, contact Farnborough Radar on 133.440.', 'G-XXXX, roger, contact Gatwick Director on 126.825.', 'G-XXXX, roger, contact Shoreham Approach on 123.155.']);
  lv.forEach(c => assert.ok(c.x.some(e => e[0] === 'rb' && /^\S.* \d{3}\.\d{3}, G-XXXX\.$/.test(e[1])), 'handover read back'));
  assert.match(calls.find(c => c.kind === 'leave-atz').x[0][1], /changing to Heathrow Radar 125.625\.$/);
});
test('radio v4: Booker -> Oxford through the Benson MATZ: Wycombe Radio, Southern Mil (MATZ), Oxford Approach, Oxford Tower', () => {
  const calls = realRoute('EGTB', 'EGTK');
  assert.deepEqual(unitOrder(calls), ['Wycombe Radio', 'Southern Mil', 'Oxford Approach', 'Oxford Tower']);
  const m = calls.find(c => c.kind === 'matz' && c.phase === 'call');
  assert.equal(m.f, '120.905');
  const l = calls.find(c => c.phase === 'leave' && c.unit === 'Southern Mil');
  assert.ok(l.x.some(e => e[1] === 'G-XXXX, roger, squawk 7000, frequency change approved.') && l.x.some(e => e[1] === 'G-XXXX, changing to Oxford Approach 125.090.'));
});


/* ---- v5: departure from / arrival at an aerodrome inside a control zone; coordinated handovers (CAP 413) ---- */
function zoneRoute() {
  /* "In" aerodrome at 51N 0.6W inside IN CTR (Class D, Zone Radar); "Out" aerodrome 51N 0.6E outside */
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'In', short: 'In', icao: 'EGZI' }, { lat: 51, lon: 0.6, name: 'Out', short: 'Out' }], alt: 2000, legAlts: [] };
  const ctr = { n: 'IN CTR', k: 'CTR', c: 'D', lo: [0, 'SFC'], hi: [2500, 'ALT'], g: [50.9, -0.75, 50.9, -0.35, 51.1, -0.35, 51.1, -0.75], s: ['Zone Radar', '120.230', 'AIP'] };
  const atz = box('IN ATZ', 'ATZ', 'G', [0, 'SFC'], [2000, 'ALT'], -0.6, 51, 0.03); atz.s = ['In Tower', '118.205', 'AIP'];
  const ad = { EGZI: { aero: ['In Tower', '118.205', 'TWR', ''], app: ['Zone Radar', '120.230', 'APP', ''], atis: ['In Information', '130.880'], cct: 'ALT', vrp: [['East Gate', 51.0, -0.37]] } };
  return { r, ctr, atz, ad };
}
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
test('radio v5: departure from inside a control zone: ATIS, taxi, VFR departure clearance with squawk and QNH read back, take-off, Tower to Radar, zone boundary, squawk 7000', () => {
  const { r, ctr, atz, ad } = zoneRoute();
  const calls = C.radioSequence(r, C.analyse(r, [ctr, atz], { svcFor }), { ad, depUnit: C.airfieldUnit(r.wps[0], null, [], ad) });
  const k = calls.filter(c => !c.warn).map(c => c.kind + (c.phase ? ':' + c.phase : ''));
  assert.deepEqual(k.slice(0, 6), ['departure', 'depclr', 'takeoff', 'dep-handover', 'depzone:call', 'handover:leave'], k.join(' '));
  const L = n => calls.find(c => c.kind === n);
  assert.equal(L('departure').x[0][1], 'In Tower, G-XXXX, C42 at [parking position], information [letter], QNH [pressure], request taxi for VFR flight to Out, leaving the zone via East Gate, [number] POB.');
  assert.ok(/listen to In Information 130.880/.test(L('departure').note));
  assert.deepEqual(L('depclr').x, [
    ['atc', 'G-XXXX, after departure cleared to zone boundary via East Gate, VFR, not above altitude 2,000 feet, QNH [pressure], squawk [code].'],
    ['rb', 'After departure cleared to zone boundary via East Gate, VFR, not above altitude 2,000 feet, QNH [pressure], squawk [code], G-XXXX.'],
    ['atc', 'G-XXXX, correct.']]);
  assert.deepEqual(L('takeoff').x.map(e => e[1]), ['G-XXXX, ready for departure.', 'G-XXXX, runway [designator: Check with airfield], cleared for take-off, surface wind [direction] degrees [speed] knots.', 'Runway [designator: Check with airfield], cleared for take-off, G-XXXX.']);
  assert.deepEqual(L('dep-handover').x, [['atc', 'G-XXXX, contact Zone Radar on 120.230.'], ['rb', 'Zone Radar 120.230, G-XXXX.']]);
  assert.equal(L('dep-handover').unit, 'In Tower');
  const dz = calls.find(c => c.kind === 'depzone');
  assert.equal(dz.unit, 'Zone Radar');
  assert.equal(dz.x[0][1], 'Zone Radar, G-XXXX, airborne runway [designator: Check with airfield], climbing to altitude 2,000 feet, QNH [pressure], en-route East Gate.');
  assert.equal(dz.x[1][1], 'G-XXXX, Zone Radar, roger, report at the zone boundary.');
  const lv = calls.find(c => c.phase === 'leave' && c.unit === 'Zone Radar');
  assert.equal(lv.x[0][1], 'G-XXXX, passing the zone boundary at East Gate, 2,000 feet.');
  assert.ok(lv.x.some(e => e[1] === 'G-XXXX, roger, squawk 7000, frequency change approved.'));
  const zone = C.analyse(r, [ctr, atz]).airspace.find(x => x.kind === 'CTR');
  assert.ok(Math.abs(lv.s - zone.sOut) < 0.05, 'leaving report at the zone boundary');
  /* no "leaving the ATZ, changing to" (the Tower hands you over), no transit request for your own zone, no generic text */
  assert.ok(!calls.some(c => c.kind === 'leave-atz' || c.kind === 'transit'));
  allLines(calls).forEach(t => assert.ok(!META.test(t), t));
  /* in order: taxi < clearance < take-off < handover < airborne report < boundary */
  const sx = ['departure', 'depclr', 'takeoff', 'dep-handover', 'depzone'].map(n => L(n).s).concat([lv.s]);
  sx.forEach((v, i) => i && assert.ok(v > sx[i - 1], 'order ' + sx.join(',')));
});
test('radio v5: no published VRP near the zone exit -> "Check with airfield", never a made-up point', () => {
  const { r, ctr, atz, ad } = zoneRoute();
  ad.EGZI.vrp = [['Far Away', 51.4, -0.6]];
  const calls = C.radioSequence(r, C.analyse(r, [ctr, atz], { svcFor }), { ad, depUnit: C.airfieldUnit(r.wps[0], null, [], ad) });
  assert.ok(/via \[exit point: Check with airfield\]/.test(calls.find(c => c.kind === 'depclr').x[0][1]));
  assert.ok(!allLines(calls).some(t => /Far Away/.test(t)));
});
test('radio v5: departure airfield inside a zone with only air/ground radio: honest warning, no invented clearance', () => {
  const { r, ctr, atz } = zoneRoute();
  const calls = C.radioSequence(r, C.analyse(r, [ctr, atz], { svcFor }), { depUnit: { cs: 'In Radio', f: '118.205', src: 'AIP', svc: 'A/G' } });
  const w = calls.find(c => c.warn && /inside the IN CTR/i.test(c.title));
  assert.ok(w && /Check with airfield/.test(w.note));
  assert.ok(!calls.some(c => c.kind === 'depclr'));
  const tk = calls.find(c => c.kind === 'takeoff');
  assert.ok(tk && !/cleared|discretion/i.test(tk.x.map(e => e[1]).join(' ')), 'air/ground gives information, never a clearance');
});
test('radio v5: arrival into a control zone (mirrored): zone entry request, entry clearance via VRP, VRP report, Radar to Tower, short first call to Tower, QNH circuit', () => {
  const { ctr, atz, ad } = zoneRoute();
  const r = { wps: [{ lat: 51, lon: 0.6, name: 'Out', short: 'Out' }, { lat: 51, lon: -0.6, name: 'In', short: 'In', icao: 'EGZI' }], alt: 2000, legAlts: [] };
  const A = C.analyse(r, [ctr, atz], { svcFor });
  const calls = C.radioSequence(r, A, { ad, arrUnit: C.airfieldUnit(r.wps[1], null, [], ad, 'join'), arrCircuitUnit: C.airfieldUnit(r.wps[1], null, [], ad) });
  const az = calls.filter(c => c.kind === 'arrzone');
  assert.deepEqual(az.map(c => c.phase), ['call', 'clear', 'enter']);
  assert.equal(az[0].x[0][1], 'Zone Radar, G-XXXX, request Basic Service and zone entry.');
  assert.ok(/VFR, information \[letter\], inbound for landing, request zone entry via East Gate\.$/.test(az[0].x[2][1]), az[0].x[2][1]);
  assert.ok(az[0].x.some(e => e[0] === 'atc' && /squawk \[code\]/.test(e[1])));
  assert.equal(az[1].x[0][1].replace(/identified [^,]+, /, ''), 'G-XXXX, cleared to enter the In control zone via East Gate, VFR, not above altitude 2,000 feet, QNH [pressure], report at East Gate.');
  assert.equal(az[2].x[0][1], 'G-XXXX, East Gate, altitude 2,000 feet.');
  const h = calls.find(c => c.phase === 'leave' && c.unit === 'Zone Radar');
  assert.deepEqual(h.x, [['me', 'G-XXXX, field in sight.'], ['atc', 'G-XXXX, contact In Tower on 118.205.'], ['rb', 'In Tower 118.205, G-XXXX.']]);
  const j = calls.find(c => c.kind === 'join');
  assert.equal(j.unit, 'In Tower');
  assert.deepEqual(j.x.map(e => e[1]), ['In Tower, G-XXXX, altitude 2,000 feet.', 'G-XXXX, In Tower, join [circuit direction: Check with airfield] downwind runway [designator: Check with airfield], QNH [pressure].', 'Join [circuit direction: Check with airfield] downwind runway [designator: Check with airfield], QNH [pressure], G-XXXX.']);
  assert.ok(az[0].s < az[1].s && az[1].s < az[2].s && az[2].s < h.s && h.s < j.s);
  const zone = A.airspace.find(x => x.kind === 'CTR');
  assert.ok(az[1].s < zone.sIn && Math.abs(az[2].s - zone.sIn) < 0.05, 'cleared before the boundary, report at it');
});

/* real AIP data (AIRAC 2612): Southampton (EGHI) is inside the Southampton CTR; AD 2.20 accepts General Aviation
   with prior permission; units AD 2.18: Southampton Tower 118.205, Solent Radar 120.230, ATIS 130.880 */
test('radio v5: real Southampton -> Shoreham: Southampton Tower, Solent Radar (exit Bishops Waltham), Goodwood Information, Shoreham Approach, Shoreham Tower', () => {
  const calls = realRoute('EGHI', 'EGKA');
  assert.deepEqual(unitOrder(calls), ['Southampton Tower', 'Solent Radar', 'Goodwood Information', 'Shoreham Approach', 'Shoreham Tower']);
  const d = calls.find(c => c.kind === 'depclr');
  assert.equal(d.x[0][1], 'G-XXXX, after departure cleared to zone boundary via Bishops Waltham, VFR, not above altitude 2,000 feet, QNH [pressure], squawk [code].');
  assert.ok(/Southampton Information 130.880/.test(calls[0].note));
  assert.deepEqual(calls.find(c => c.kind === 'dep-handover').x[0], ['atc', 'G-XXXX, contact Solent Radar on 120.230.']);
  assert.ok(/AD 2.22 EGHI: "6 Visual Reference Points \(VRP\) VFR traffic requesting transit/.test(calls[0].note));
});
test('radio v5: real Shoreham -> Southampton: zone entry via Bishops Waltham with Solent Radar, handover to Southampton Tower 118.205, circuit on QNH (AD 2.22 "1000 FT ALT")', () => {
  const calls = realRoute('EGKA', 'EGHI');
  const o = unitOrder(calls);
  assert.deepEqual(o.slice(-3), ['Goodwood Information', 'Solent Radar', 'Southampton Tower'], o.join(' > '));
  assert.ok(allLines(calls).includes('Solent Radar, G-XXXX, request Basic Service and zone entry.'));
  assert.ok(allLines(calls).some(t => /cleared to enter the Southampton control zone via Bishops Waltham/.test(t)));
  assert.ok(allLines(calls).includes('G-XXXX, contact Southampton Tower on 118.205.'));
  assert.equal(calls.find(c => c.kind === 'join').x[0][1], 'Southampton Tower, G-XXXX, altitude 2,000 feet.');
  assert.ok(/QNH \[pressure\]\.$/.test(calls.find(c => c.kind === 'join').x[1][1]));
});
test('radio v5: Booker -> Shoreham handovers: Heathrow -> Farnborough -> Gatwick -> Shoreham are "contact X on Y" and each next first call is callsign + level only (CAP 413 3.26)', () => {
  const calls = realRoute('EGTB', 'EGKA');
  const firsts = ['Farnborough Radar', 'Gatwick Director', 'Shoreham Approach'].map(u => calls.find(c => c.unit === u && !c.warn));
  assert.deepEqual(firsts.map(c => c.x[0][1]), ['Farnborough Radar, G-XXXX, altitude 2,000 feet.', 'Gatwick Director, G-XXXX, altitude 2,000 feet.', 'Shoreham Approach, G-XXXX, altitude 2,000 feet.']);
  firsts.forEach(c => assert.ok(!c.x.some(e => /request Basic Service|pass your message|squawk \[code\]|identified/.test(e[1])), JSON.stringify(c.x)));
  ['Farnborough Radar on 133.440', 'Gatwick Director on 126.825', 'Shoreham Approach on 123.155'].forEach(t => assert.ok(allLines(calls).some(l => l.endsWith('contact ' + t + '.')), t));
  /* Heathrow is the first radar unit: a full freecall with a squawk */
  const h = calls.find(c => c.unit === 'Heathrow Radar' && c.phase === 'call');
  assert.equal(h.x[0][1], 'Heathrow Radar, G-XXXX, request Basic Service and zone transit.');
  assert.ok(h.x.some(e => e[1] === 'G-XXXX, roger, Basic Service, squawk [code].'));
  /* the squawk is only ever changed to 7000 by a release, never re-issued after a handover */
  assert.equal(allLines(calls).filter(t => /squawk \[code\]\.$/.test(t) && /^G-XXXX, roger, Basic Service/.test(t)).length, 1);
});
test('radio v5: a release with "squawk 7000, frequency change approved" is followed by a fresh full call (Benson MATZ -> Oxford Approach)', () => {
  const calls = realRoute('EGTB', 'EGTK');
  const rel = calls.find(c => c.unit === 'Southern Mil' && c.phase === 'leave');
  assert.ok(rel.x.some(e => e[1] === 'G-XXXX, roger, squawk 7000, frequency change approved.'));
  const j = calls.find(c => c.kind === 'join');
  assert.equal(j.x[0][1], 'Oxford Approach, G-XXXX, request join.');
  assert.equal(j.x[1][1], 'G-XXXX, Oxford Approach, pass your message.');
});
test('radio v5 guard: across real routes every handed-over first call is short, every fresh call follows a release, nothing generic', () => {
  [['EGTB', 'EGKA'], ['EGTB', 'EGTK'], ['EGHI', 'EGKA'], ['EGKA', 'EGHI'], ['EGHH', 'EGHI']].forEach(([a, b]) => {
    const calls = realRoute(a, b).filter(c => !c.warn);
    allLines(calls).forEach(t => assert.ok(!META.test(t), a + '>' + b + ': ' + t));
    calls.forEach((c, i) => {
      if (!i || c.unit === calls[i - 1].unit) return;
      const prev = calls[i - 1], said = prev.x.map(e => e[1]).join(' ');
      if (c.kind === 'depzone') return; /* Tower -> Radar after take-off: the CAP 413 Figure 25 departure report, tested above */
      if (/contact /.test(said)) assert.match(c.x[0][1], /^[A-Z][A-Za-z ]+, G-XXXX, altitude [\d,]+ feet\.$/, a + '>' + b + ' after "contact": ' + c.x[0][1]);
      else assert.ok(!/^[A-Z][A-Za-z ]+, G-XXXX, altitude [\d,]+ feet\.$/.test(c.x[0][1]), a + '>' + b + ' short call without a handover: ' + c.x[0][1]);
    });
  });
});


/* ---------- v8: stop-offs, sectors, fuel (nav maths unchanged) ---------- */
function aptOf(icao) {
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js');
  const p = globalThis.window.UK_CHART.apt.find(x => x[0] === icao);
  return { lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0] };
}
test('fuelLitres: minutes times litres per hour; default 15 L/h', () => {
  assert.equal(C.fuelLitres(60, 15), 15);
  assert.equal(C.fuelLitres(30, 18), 9);
  assert.equal(C.fuelLitres(120, 15), 30);
  assert.equal(C.fuelLitres(60, null), C.DEF_FUEL_LPH);
  assert.equal(C.DEF_FUEL_LPH, 15);
  assert.equal(C.fuelLitres(null, 15), null);
});
test('sectors: a stop-off splits the trip; a turning point does not; legs distances are unchanged', () => {
  const A = aptOf('EGTB'), P = Object.assign(aptOf('EGHP'), { short: 'Popham' }), B = Object.assign(aptOf('EGKA'), { short: 'Shoreham' });
  const mid = { lat: P.lat, lon: P.lon, name: 'Turning point', short: 'turning point', icao: '' };
  const base = { alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const through = Object.assign({ wps: [A, mid, B] }, base);
  const stopped = Object.assign({ wps: [A, Object.assign({}, P, { stop: true }), B] }, base);
  const direct = Object.assign({ wps: [A, B] }, base);
  assert.equal(C.sectors(direct).length, 1);
  assert.equal(C.sectors(through).length, 1);
  const secs = C.sectors(stopped);
  assert.equal(secs.length, 2);
  assert.equal(secs[0].title, 'Leg 1: Wycombe Air Park (Booker) → Popham');
  assert.equal(secs[1].title, 'Leg 2: Popham → Shoreham');
  assert.ok(Math.abs(secs[0].dist + secs[1].dist - C.legs(stopped)[1].end) < 1e-9);
  const L1 = C.legs(through), L2 = C.legs(stopped);
  assert.equal(L1.length, 2);
  assert.equal(L2.length, 2);
  L1.forEach((l, i) => {
    assert.ok(Math.abs(l.dist - L2[i].dist) < 1e-12);
    assert.ok(Math.abs(l.track - L2[i].track) < 1e-12);
    assert.ok(Math.abs(l.trackM - L2[i].trackM) < 1e-12);
    assert.ok(Math.abs(l.headingT - L2[i].headingT) < 1e-12);
    assert.ok(Math.abs(l.gs - L2[i].gs) < 1e-12);
  });
  const Ld = C.legs(direct);
  assert.equal(Ld.length, 1);
  assert.ok(Math.abs(Ld[0].dist - 50.45) < 0.05, 'Booker to Shoreham about 50.45 NM, got ' + Ld[0].dist);
});
test('radio: a stop-off is a landing and a new departure (join/circuit of leg 1 before departure of leg 2)', () => {
  const Mid = { lat: 51, lon: 0, name: 'Mid', short: 'Mid', icao: 'EGMM', stop: true };
  const r = { wps: [W, Mid, E], alt: 2000, legAlts: [] };
  const ad = {
    EGWW: { aero: ['West Radio', '122.000', 'A/G'] },
    EGMM: { aero: ['Mid Radio', '124.000', 'A/G'] },
    EGEE: { aero: ['East Tower', '123.155', 'TWR'], app: ['East Approach', '118.155', 'APP'] }
  };
  const calls = C.radioSequence(r, C.analyse(r, []), { ad, airspaces: [],
    depUnit: C.airfieldUnit(W, null, [], ad), arrUnit: C.airfieldUnit(E, null, [], ad, 'join'), arrCircuitUnit: C.airfieldUnit(E, null, [], ad) });
  const voiced = calls.filter(c => !c.warn);
  assert.ok(voiced.every(c => c.leg === 1 || c.leg === 2));
  const dep = voiced.filter(c => c.kind === 'departure');
  assert.equal(dep.length, 2);
  assert.equal(dep[0].unit, 'West Radio');
  assert.equal(dep[0].leg, 1);
  assert.equal(dep[1].unit, 'Mid Radio');
  assert.equal(dep[1].leg, 2);
  const land = voiced.filter(c => c.leg === 1 && (c.kind === 'join' || c.kind === 'circuit'));
  assert.ok(land.length >= 1);
  assert.ok(land.every(c => c.unit === 'Mid Radio'));
  assert.ok(Math.max(...land.map(c => c.s)) <= dep[1].s + 1e-9);
  assert.ok(land.every(c => c.s <= dep[1].s + 1e-9));
  const arr = voiced.filter(c => c.leg === 2 && (c.kind === 'join' || c.kind === 'circuit'));
  assert.ok(arr.some(c => c.kind === 'join' && c.unit === 'East Approach'));
  assert.ok(arr.some(c => c.kind === 'circuit' && c.unit === 'East Tower'));
  assert.ok(dep[1].s < arr[0].s);
  assert.equal(C.sectors(r)[0].title, 'Leg 1: West → Mid');
  assert.equal(C.sectors(r)[1].title, 'Leg 2: Mid → East');
});
test('radio v8: Booker -> Popham (stop) -> Shoreham has two departures and a Popham landing before the second departure', () => {
  const A = aptOf('EGTB'), P = Object.assign(aptOf('EGHP'), { short: 'Popham', stop: true }), B = Object.assign(aptOf('EGKA'), { short: 'Shoreham' });
  const r = { wps: [A, P, B], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js');
  const U = globalThis.window.UK_CHART;
  const An = C.analyse(r, U.asp, { svcFor: x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null });
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp,
    places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })),
    depUnit: C.airfieldUnit(r.wps[0], null, U.asp, U.ad),
    arrUnit: C.airfieldUnit(r.wps[2], null, U.asp, U.ad, 'join'),
    arrCircuitUnit: C.airfieldUnit(r.wps[2], null, U.asp, U.ad) });
  const dep = calls.filter(c => c.kind === 'departure');
  assert.equal(dep.length, 2, 'one departure per leg');
  assert.equal(dep[0].unit, 'Wycombe Radio');
  assert.equal(dep[0].leg, 1);
  assert.equal(dep[1].leg, 2);
  const land = calls.filter(c => c.leg === 1 && (c.kind === 'join' || c.kind === 'circuit'));
  assert.ok(land.some(c => /Popham/.test(c.title + (c.x || []).map(e => e[1]).join(' '))));
  assert.ok(Math.max(...land.map(c => c.s)) <= dep[1].s + 1e-9);
  const join2 = calls.find(c => c.leg === 2 && c.kind === 'join');
  assert.equal(join2.unit, 'Shoreham Approach');
  const cct2 = calls.find(c => c.leg === 2 && c.kind === 'circuit');
  assert.equal(cct2.unit, 'Shoreham Tower');
  assert.ok(calls.every((c, i) => i === 0 || c.s + 1e-9 >= calls[i - 1].s));
});


test('radio v8: every arrival and stop-off is join, then circuit, then final, then landed, then any re-departure (Booker–Shoreham and Booker–Popham–Shoreham)', () => {
  function check(calls, label) {
    const voiced = calls.filter(c => !c.warn);
    const joins = voiced.filter(c => c.kind === 'join');
    assert.ok(joins.length >= 1, label + ': expected at least one join');
    joins.forEach((j, n) => {
      const same = voiced.filter(c => (j.leg == null ? true : c.leg === j.leg) && c.s + 1e-9 >= j.s);
      const cct = same.find(c => c.kind === 'circuit');
      const fin = same.find(c => c.kind === 'final');
      const land = same.find(c => c.kind === 'landed');
      assert.ok(cct && fin && land, label + ' arrival ' + n + ' missing circuit/final/landed');
      assert.ok(j.s < cct.s - 1e-9, label + ' arrival ' + n + ': join (' + j.s + ') must be before circuit (' + cct.s + ')');
      assert.ok(cct.s < fin.s - 1e-9, label + ' arrival ' + n + ': circuit before final');
      assert.ok(fin.s < land.s - 1e-9, label + ' arrival ' + n + ': final before landed');
      const nextDep = voiced.find(c => c.kind === 'departure' && c.s + 1e-9 >= land.s && (j.leg == null || c.leg === j.leg + 1));
      if (nextDep) assert.ok(land.s <= nextDep.s + 1e-9, label + ' arrival ' + n + ': landed before next departure');
    });
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].s + 1e-9 >= calls[i - 1].s, label + ': not distance-sorted at ' + i);
  }
  check(realRoute('EGTB', 'EGKA'), 'Booker-Shoreham');
  const A = aptOf('EGTB'), P = Object.assign(aptOf('EGHP'), { stop: true }), B = aptOf('EGKA');
  const r = { wps: [A, P, B], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js');
  const U = globalThis.window.UK_CHART;
  const An = C.analyse(r, U.asp, { svcFor: x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null });
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp,
    places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })),
    depUnit: C.airfieldUnit(r.wps[0], null, U.asp, U.ad),
    arrUnit: C.airfieldUnit(r.wps[2], null, U.asp, U.ad, 'join'),
    arrCircuitUnit: C.airfieldUnit(r.wps[2], null, U.asp, U.ad) });
  check(calls, 'Booker-Popham-Shoreham');
  assert.equal(calls.filter(c => c.kind === 'join').length, 2);
  const pop = calls.filter(c => c.leg === 1 && (c.kind === 'join' || c.kind === 'circuit' || c.kind === 'final' || c.kind === 'landed'));
  pop.forEach(c => {
    assert.equal(c.unit, '[airfield radio]');
    assert.equal(c.f, null);
  });
  const notes = pop.map(c => c.note || '').join(' ');
  assert.ok(/Check with airfield/i.test(notes));
  assert.ok(!pop.some(c => c.f || /\d{3}\.\d{3}/.test((c.x || []).map(e => e[1]).join(' '))), 'must not invent a Popham frequency');
  assert.equal(C.sectors(r)[0].title, 'Leg 1: Wycombe Air Park (Booker) → Popham');
});

/* v12b: a point plotted on the map has no name (shown as "Point N"); no "Turning point" text and no coordinates in titles or calls */
test('v12b: a nameless map point gives no "Turning point" text or decimal coordinates in sector titles or radio calls', () => {
  const P = { lat: 51.2593, lon: -0.6123, name: '', short: '', icao: '', tp: true };
  const r = { wps: [W, P, E], alt: 2000, legAlts: [] };
  const titles = C.sectors(r).map(s => s.title).join(' ');
  assert.ok(!/turning point/i.test(titles), titles);
  assert.ok(!/\d+\.\d{3}/.test(titles), titles);
  const A = C.analyse(r, [], {});
  assert.equal(A.legs.length, 2);
});
test('v12b: per-leg altitudes (100 ft steps) are used leg by leg', () => {
  const P = { lat: 51, lon: 0, name: '', short: '', icao: '', tp: true };
  const r = { wps: [W, P, E], alt: 2000, legAlts: [null, 3400] };
  assert.equal(C.legAlt(r, 0), 2000);
  assert.equal(C.legAlt(r, 1), 3400);
  const A = C.analyse(r, [], {});
  assert.deepEqual(A.legs.map(l => l.alt), [2000, 3400]);
});
test('v12b UI: Clear and Undo sit in the Tap-adds-point row; hold time 300–400 ms; no "Turning point" shown', () => {
  const fs = require('node:fs');
  const ui = fs.readFileSync(new URL('../js/route-chart-ui.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  const row = ui.slice(ui.indexOf('<div class="rc-moderow"'), ui.indexOf('</div>', ui.indexOf('<div class="rc-moderow"')));
  const iMode = row.indexOf('id="rc-mode"'), iClear = row.indexOf('id="rc-fsclear"'), iUndo = row.indexOf('id="rc-fsundo"');
  assert.ok(iMode >= 0 && iClear > iMode && iUndo > iClear, 'order: Tap adds point, Clear, Undo');
  assert.ok(/\.rc-moderow \{[^}]*display: flex/.test(css));
  const hold = Number((ui.match(/const HOLD_MS = (\d+)/) || [])[1]);
  assert.ok(hold >= 300 && hold <= 400, 'hold ' + hold);
  assert.ok(!/\|\| 'Turning point'|name: 'Turning point'/.test(ui), 'no Turning point fallback or new-point name');
  assert.ok(!/lat\.toFixed\(3\)/.test(ui), 'no coordinates in the list');
  assert.ok(!/id="rc-undobar"/.test(ui), 'no pop-up undo bar');
  /* v12c: Clear and Undo are shown on the inline map as well as in full screen */
  assert.ok(!/S\.expanded && S\.route\.wps/.test(ui) && !/!S\.expanded \|\| S\.route/.test(ui), 'visibility is not limited to full screen');
  assert.ok(/u\.disabled = !can/.test(ui) && /\.rc-fsundo:disabled/.test(css), 'Undo has a disabled state');
  assert.ok(/\.rc-fsclear:not\(\[hidden\]\), \.rc-fsundo:not\(\[hidden\]\)/.test(css) && /\.rc-stage\.rc-full \.rc-fsclear:not\(\[hidden\]\)/.test(css), 'buttons are styled on the inline map and in full screen');
});


test('v58: the route panel has no help paragraph and no "No points yet" empty-state text', () => {
  const fs = require('node:fs');
  const ui = fs.readFileSync(new URL('../js/route-chart-ui.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  assert.ok(!/Search for a departure and an arrival/.test(ui), 'help paragraph removed');
  assert.ok(!/No points yet/.test(ui), 'empty-state line removed');
  assert.ok(!/<p class="rc-hint">/.test(ui), 'no rc-hint element');
  assert.ok(!/class="rc-empty"/.test(ui), 'no rc-empty placeholder');
  const emptyAssign = ui.match(/if \(ol\) ol\.innerHTML =[\s\S]*?;/);
  assert.ok(emptyAssign && /: ''\s*;/.test(emptyAssign[0]), 'empty list is blank');
  assert.ok(/\.rc-wps:empty \{[^}]*display:\s*none/.test(css), 'empty list leaves no gap');
});

/* ---------- v59: Help & terms ---------- */
const rdf = (f) => require('node:fs').readFileSync(new URL('../' + f, import.meta.url), 'utf8');
function helpHtml() {
  const vm = require('node:vm');
  const ctx = vm.createContext({});
  for (const f of ['data/flight-prep.js', 'data/trip-plan.js', 'data/c42-checks.js', 'data/aircraft.js', 'data/circuits.js', 'data/landing.js', 'data/airfields.js', 'data/crp-drills.js', 'data/frtol-drills.js', 'data/met-daily.js', 'data/law-currency.js', 'data/signs-signals.js']) vm.runInContext(rdf(f), ctx, { filename: f });
  vm.runInContext(rdf('js/help-terms.js'), ctx, { filename: 'js/help-terms.js' });
  return { html: vm.runInContext('HelpTerms.view()', ctx), titles: vm.runInContext('HelpTerms.allSections().map(s => s.title)', ctx) };
}

test('v59: Help & terms page has tidy headed sections, the route help (reworded), sources and the full disclaimer', () => {
  const { html, titles } = helpHtml();
  for (const t of ['About this app', 'Not for primary navigation', 'What stays on the screens, and why', 'Using the UK route chart', 'Weather, forecasts and warnings', 'NOTAMs and airfield pages', 'Study notices for each area', 'Data sources, attributions and credits', 'Abbreviations']) assert.ok(titles.includes(t), 'section ' + t);
  assert.ok((html.match(/<details class="card ht-sec"/g) || []).length >= 10, 'one details card per section');
  assert.ok(/Search for a departure and an arrival, side by side\. Use the amber \+ Stop-off button between them if you are landing on the way/.test(html), 'route help paragraph is in the page');
  assert.ok(/Press and hold the route line/.test(html) && /Remove this point/.test(html) && /500 ft to 9,500 ft/.test(html), 'reworded to match what the chart does');
  assert.ok(/<b>Not for primary navigation:<\/b> use the current official Civil Aviation Authority \(CAA\) chart and Notices to Airmen \(NOTAMs\)\. Training aid only\./.test(html), 'full disclaimer');
  for (const w of ['OpenStreetMap', 'ODbL', 'UK AIP', 'openAIP', 'CC BY-NC 4.0', 'Crown copyright', 'Open Government Licence v3.0', 'Met Office', 'NATS', 'MET Norway', 'EUMETSAT', 'Esri', 'Open-Meteo', 'Pexels', 'KOG_THORNS', 'Roboto Condensed']) assert.ok(html.includes(w), 'credit ' + w);
  assert.ok(/Study aid for|study and planning aid/.test(html) && /Not affiliated|not affiliated/.test(html));
  assert.ok(/Flight Radiotelephony Operator/.test(html) && /prior permission required/.test(html), 'abbreviations in full');
  assert.ok(!/undefined|\[object/.test(html), 'no undefined text');
  /* every data-driven area notice that was removed from its screen is in the page, word for word */
  const vm = require('node:vm'); const ctx = vm.createContext({});
  vm.runInContext(rdf('data/flight-prep.js') + rdf('data/trip-plan.js') + rdf('data/airfields.js'), ctx);
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  assert.ok(html.includes(esc(vm.runInContext('FLIGHT_PREP.disclaimer', ctx))) && html.includes(esc(vm.runInContext('TRIP_PLAN.disclaimer', ctx))) && html.includes(esc(vm.runInContext('AIRFIELDS_META.disclaimer', ctx))));
});

test('v59: the long paragraphs are gone from their screens, the short safety items stay', () => {
  const gone = {
    'js/route-chart-ui.js': ['Use the wind at your cruising level', 'Distance in nautical miles (NM) along the great circle', 'In route order; NM counts from the start', 'Frequencies are never guessed', 'are mapped by volunteers (© OpenStreetMap', 'Zoom in to see each aerodrome with its runways', 'This is our own chart, drawn from open data', 'Every call on your route in order', 'Press Play. Each radio call', 'Satellite view: Esri World Imagery'],
    'js/live-weather-ui.js': ['real satellite pictures (EUMETSAT Meteosat), one every hour', 'Moving white lines show the wind flowing', "Heights are the model's pressure levels", 'All values are computer model forecasts'],
    'js/fly-check.js': ['Live Met Office Weather Warnings, and a short plain-English', 'Open-Meteo.com, Met Office UK 2 km', '"Caution" shows when the forecast is within'],
    'js/airfield-weather.js': ['Runway numbers come from the magnetic heading', 'Computer model forecast for the airfield position'],
    'js/notams-ui.js': ['Add an airfield first to show only notices'],
    'js/app.js': ['Timed papers use', 'Scores are for personal study only', 'Tap a weak item for full', 'Explanations are study aids', 'Study aid. Confirm fuel policy', "tr('hub.plan_disc'", "t('settings.disclaimer')", 'Cessna172', 'Milky Way', 'Study tracking only'],
    'js/skills.js': ['Loads only when you tap play', 'aircraft-specific drills override'],
    'js/trip-plan-ui.js': ['Study aid / planning helper', 'UK AIP / NATS is authoritative'],
    'js/chart-ui.js': ['Original schematics only'],
    'js/lesson-widgets.js': ['Symbols follow the CAA'],
    'js/taxi-ui.js': ['Animated taxi routes are not drawn'],
    'js/aircraft-ui.js': ['Fuel kg = litres'],
    'js/youtube.js': ['VIDEOS_DATA.note']
  };
  for (const [f, list] of Object.entries(gone)) { const src = rdf(f); for (const ph of list) assert.ok(!src.includes(ph), f + ' still has: ' + ph); }
  /* kept on the chart: the banner, per-item tags and the map attribution (Leaflet, tiles, openAIP, Crown copyright) */
  const ui = rdf('js/route-chart-ui.js');
  assert.ok(/class="rc-safety" role="note"><b>Not for primary navigation:<\/b> use the current official Civil Aviation Authority \(CAA\) chart and Notices to Airmen \(NOTAMs\)\. Training aid only\./.test(ui), 'banner stays');
  assert.ok(/OpenStreetMap, not official \/ Check with airfield/.test(ui) && /Check with airfield/.test(ui), 'per-item tags stay');
  assert.ok(/setPrefix\('<a href="https:\/\/leafletjs\.com"/.test(ui) && /openAIP/.test(ui) && /© Crown copyright OS \(OGL\)/.test(ui) && /attributionControl: true/.test(ui), 'map attribution stays');
  assert.ok(/map\.attributionControl|lw-attr/.test(rdf('js/live-weather-ui.js')) && /lw-attr/.test(rdf('js/notams-ui.js')), 'weather and NOTAM credit lines stay');
  assert.ok(/wxw-disc/.test(rdf('js/wx-warnings.js')), 'Met Office warnings notice stays');
  assert.ok(/Personal study log only/.test(rdf('js/skills.js')), 'pilot log area is untouched');
});

test('v59: Settings has a Help & terms row, a route, a parent screen and the script is cached', () => {
  const app = rdf('js/app.js');
  assert.ok(/id="btn-help-terms" data-go="help-terms"/.test(app) && /Help &amp; terms/.test(app), 'row in the Settings card');
  assert.ok(/case 'help-terms': html = viewHelpTerms\(\)/.test(app) && /'help-terms': 'home'/.test(app) && /if \(n === 'help-terms'\) return \{ name: 'settings' \}/.test(app), 'route, tab and back target');
  assert.ok(/js\/help-terms\.js/.test(rdf('index.html')) && /\.\/js\/help-terms\.js/.test(rdf('sw.js')), 'script loaded and precached');
  assert.ok(/data-go="help-terms"/.test(rdf('js/route-chart-ui.js')), 'the chart links to Help & terms');
  assert.ok(!/id="app-build-gone"/.test(app) && /v\d+-20\d{6}-/.test(app), 'app still shows a build string');
});

/* ---------- v60: radio sim plane drag and skip, layout ---------- */
test('v60: nearestOnRoute snaps an off-line point onto the route, forwards or backwards (what the plane drag uses)', () => {
  const r = route(2000);
  const L = C.legs(r);
  const mid = C.nearestOnRoute(r, { lat: 51.04, lon: 0.0 }, L);          /* 0.04 degrees north of the middle of the line */
  assert.ok(Math.abs(mid.s - L[0].dist / 2) < 1.0, 'near the middle, got ' + mid.s);
  assert.ok(mid.d > 2 && mid.d < 3, 'about 2.4 NM off, got ' + mid.d);
  const back = C.nearestOnRoute(r, { lat: 51.02, lon: -0.4 }, L);
  assert.ok(back.s < mid.s - 10, 'a point nearer the start gives a smaller distance');
  const before = C.nearestOnRoute(r, { lat: 51, lon: -0.9 }, L), after = C.nearestOnRoute(r, { lat: 51, lon: 0.9 }, L);
  assert.ok(before.s < 0.01 && Math.abs(after.s - L[0].dist) < 0.01, 'clamped to the ends of the line');
  const p = C.pointAt(r, mid.s);
  assert.ok(Math.abs(p.lat - 51) < 0.01 && Math.abs(p.lon) < 0.03, 'the snapped position is on the line');
});

test('v60: the code for dragging the plane, Skip to next call and Previous call is wired up', () => {
  const ui = rdf('js/route-chart-ui.js'), css = rdf('css/styles.css');
  assert.ok(/function bindPlaneDrag/.test(ui) && /interactive: true/.test(ui) && /bindPlaneDrag\(S\.plane\)/.test(ui), 'plane is interactive and bound');
  assert.ok(/iconSize: \[64, 64\]/.test(ui), '64 px touch area');
  assert.ok(/pointerdown[\s\S]*?S\.map\.dragging\.disable\(\)/.test(ui) && /S\.map\.dragging\.enable\(\)/.test(ui), 'map panning is off only while the plane is held');
  assert.ok(/nearestOnRoute\(S\.route/.test(ui), 'the plane snaps to the route line');
  assert.ok(/function simStopAudio/.test(ui) && /simPause\(\); simStopAudio\(\)/.test(ui), 'speech stops on drag and jump');
  assert.ok(/id="rc-nextcall"[^>]*>Skip to next call/.test(ui) && /id="rc-prevcall"[^>]*>⏮ Previous call/.test(ui), 'buttons');
  assert.ok(/on\('rc-nextcall', simNext\)/.test(ui) && /on\('rc-prevcall', simPrev\)/.test(ui));
  assert.ok(/function radioCalls\(\) \{ return \(S && S\.calls \|\| \[\]\)\.filter\(c => !c\.warn\)/.test(ui), 'skip goes through radio calls, not warnings');
  assert.ok(/\.rc-plane \{ touch-action: none/.test(css) && /\.rc-plane-hit \{ width: 64px; height: 64px/.test(css), 'touch-action none on the plane only');
  assert.ok(/Dragging starts only on the plane/.test(rdf('js/help-terms.js')), 'Help & terms explains it');
});

test('v60: Departing from and Arriving at share a row, Add stop-off sits between them in its own colour', () => {
  const ui = rdf('js/route-chart-ui.js'), css = rdf('css/styles.css');
  const iDep = ui.indexOf('id="rc-q-dep"'), iAdd = ui.indexOf('id="rc-addstop"'), iArr = ui.indexOf('id="rc-q-arr"'), iStops = ui.indexOf('id="rc-stops"');
  assert.ok(iDep > 0 && iDep < iAdd && iAdd < iArr && iArr < iStops, 'order: departing, add stop-off, arriving, then the stop list');
  assert.ok(/\.rc-ends \{ grid-template-columns: minmax\(0,1fr\) 58px minmax\(0,1fr\)/.test(css), 'three columns');
  assert.ok(/\.rc-addstop \{[^}]*background: #f59e0b/.test(css) && /\.rc-addstop \{[^}]*min-height: 46px/.test(css), 'amber, 46 px tall');
  assert.ok(/aria-label="Add a stop-off between departure and arrival"/.test(ui), 'accessible name');
  assert.ok(/\.rc-ends > \.rc-stops, \.rc-ends > #rc-stop-search \{ grid-column: 1 \/ -1/.test(css), 'stop rows use the full width');
});

test('v60: Route check sections have clear titles and cards; the lessons block matches Help & terms', () => {
  const ui = rdf('js/route-chart-ui.js'), css = rdf('css/styles.css');
  for (const t of ['Airspace you enter or fly under', 'NOTAMs along your route', 'Warnings', 'Procedures to follow']) assert.ok(ui.includes("'" + t + "'"), t);
  assert.ok(!/<h4 class="rc-h4">/.test(ui), 'old small headings gone');
  assert.ok(/\.rc-sec-t \{[^}]*font-size: 18px; font-weight: 800/.test(css) && /\.rc-sec \{[^}]*border-top: 4px solid/.test(css));
  assert.ok(/class="card ht-row-card rc-learn"/.test(ui) && /data-go="help-terms"/.test(ui) && /data-go="chart"/.test(ui) && /Chart legend lessons and quiz/.test(ui), 'same card and rows as Settings');
  assert.ok(!/class="rc-btn" data-go="chart"/.test(ui), 'old left-aligned button gone');
});

test('v61: Stop-off 1 (and later stop-offs) use the same amber as the + Stop-off button', () => {
  const css = rdf('css/styles.css');
  const block = css.split('v61: Stop-off rows')[1] || '';
  assert.ok(block, 'v61 stop-off colour block is in the stylesheet');
  assert.ok(/\.rc-stop-row,[\s\S]*?border: 2px solid #f59e0b/.test(block) && /background: #2a2108/.test(block), 'amber border and tinted background on the row');
  assert.ok(/\.rc-stop-row > \.rc-search > label[\s\S]*?color: #fcd34d/.test(block), 'amber Stop-off 1 label');
  assert.ok(/\.rc-stop-row \.rc-q[\s\S]*?border: 2px solid #fcd34d/.test(block) && /color: #fff7ed/.test(block), 'amber input border, light readable text');
  assert.ok(/\.rc-stop-row \.rc-x[\s\S]*?width: 44px[\s\S]*?height: 44px[\s\S]*?border: 2px solid #f59e0b/.test(block), 'remove button is 44 px and amber-bordered');
  assert.ok(/#rc-stop-search/.test(block), 'the add-a-stop search field matches too');
  assert.ok(!/\.rc-wp-n\.stop \{[^}]*#f59e0b/.test(css) && /\.rc-wp-n\.stop \{ background: #0e7490; \}/.test(css), 'A/S1/B list badges are unchanged');
});

/* ---------- v62: radio calls at realistic, sourced trigger points; AIP call signs ---------- */
function v62Real(icaos, extra) {
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js');
  const U = globalThis.window.UK_CHART, ap = i => U.apt.find(x => x[0] === i);
  const wps = icaos.map((i, k) => { const p = ap(i); return { lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0], stop: k > 0 && k < icaos.length - 1 }; });
  const r = Object.assign({ wps, alt: 2000, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } }, extra || {});
  const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
  const An = C.analyse(r, U.asp, { svcFor });
  const calls = C.radioSequence(r, An, { groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor,
    places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })), runways: globalThis.window.UK_RUNWAYS.ad, circuits: globalThis.window.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'),
    arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad) });
  return { r, An, calls, U };
}
test('v62: MATZ initial call 15 NM before the boundary (5 minutes at 80 kt is only 6.7 NM: the greater, 15 NM, applies)', () => {
  const r = { wps: [W, { lat: 51, lon: 1.5, name: 'Far' }], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const m = box('ALPHA', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.9, 51, 0.08); m.s = ['Alpha Zone', '131.000', 'AIP'];
  const A = C.analyse(r, [m]);
  const calls = C.radioSequence(r, A, {});
  const c = calls.find(x => x.engType === 'matz' && x.phase === 'call'), mIn = A.airspace[0].sIn;
  assert.ok(Math.abs((mIn - c.s) - 15) < 0.05, 'call 15 NM before, got ' + (mIn - c.s));
  assert.equal(c.bnd, mIn);
  assert.match(c.timing, /^Call point: 15\.0 NM \(about 11 min\) before the MATZ boundary at NM \d+\.\d\. Rule: 15 NM or 5 minutes flying time before the MATZ boundary, whichever is greater \(UK AIP ENR 2\.2 para 2\.2\.1; CAP 413 para 10\.73\)\.$/);
  const clr = calls.find(x => x.engType === 'matz' && x.phase === 'clear'), ent = calls.find(x => x.engType === 'matz' && x.phase === 'enter');
  assert.ok(clr.s < mIn && clr.s > c.s, 'approval between the call and the boundary');
  assert.ok(Math.abs(ent.s - mIn) < 0.05, 'entering report at the boundary');
  assert.ok(/whichever is greater \(UK AIP ENR 2\.2 para 2\.2\.1\)/.test(c.note), 'note cites the AIP rule');
  /* a slow aircraft into wind: 5 minutes is even less, still 15 NM */
  const slow = Object.assign({}, r, { tas: 60, wind: { dir: 90, kt: 25, ref: 'T' } });
  const c2 = C.radioSequence(slow, C.analyse(slow, [m]), {}).find(x => x.engType === 'matz' && x.phase === 'call');
  assert.ok(Math.abs((mIn - c2.s) - 15) < 0.05, 'slow: 15 NM, got ' + (mIn - c2.s));
  /* fast: 5 minutes at 300 kt = 25 NM */
  const fast = Object.assign({}, r, { tas: 300 });
  const c3 = C.radioSequence(fast, C.analyse(fast, [m]), {}).find(x => x.engType === 'matz' && x.phase === 'call');
  assert.ok(Math.abs((mIn - c3.s) - 25) < 0.3, 'fast: 25 NM, got ' + (mIn - c3.s));
});
test('v62: zone transit call about 10 minutes before the boundary at the planned groundspeed (CAA SSL 22)', () => {
  const mk = tas => ({ wps: [W, { lat: 51, lon: 1.5, name: 'Far' }], alt: 2000, legAlts: [], tas, wind: { dir: 0, kt: 0, ref: 'T' } });
  const z = box('ZED CTR', 'CTR', 'D', [0, 'SFC'], [2500, 'ALT'], 0.9, 51, 0.08); z.s = ['Zed Radar', '125.000', 'AIP'];
  [60, 80, 100].forEach(tas => {
    const r = mk(tas), A = C.analyse(r, [z]);
    const c = C.radioSequence(r, A, {}).find(x => x.engType === 'transit' && x.phase === 'call');
    const want = tas * 10 / 60;
    assert.ok(Math.abs((A.airspace[0].sIn - c.s) - want) < 0.3, tas + ' kt: ' + want.toFixed(1) + ' NM, got ' + (A.airspace[0].sIn - c.s));
    assert.match(c.timing, /Rule: about 10 minutes flying time before the controlled airspace boundary \(CAA SSL 22/);
  });
});
test('v62: arrival join: approach unit 15 NM / 5 min from the ATZ boundary (SSL 22); air/ground within 10 NM of the aerodrome (CAP 413 para 2.6)', () => {
  const far = { lat: 51, lon: 0.5, name: 'Dest', icao: 'EGDD' };
  const r = { wps: [{ lat: 51, lon: -0.6, name: 'Start' }, far], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const atz = box('DEST ATZ', 'ATZ', 'G', [0, 'SFC'], [2000, 'ALT'], 0.5, 51, 0.033); atz.s = ['Dest Tower', '120.100', 'AIP'];
  const A = C.analyse(r, [atz]), aIn = A.airspace.find(x => x.kind === 'ATZ').sIn;
  const app = C.radioSequence(r, A, { arrUnit: { cs: 'Dest Approach', f: '120.500', src: 'AIP', svc: 'APP' }, arrCircuitUnit: { cs: 'Dest Tower', f: '120.100', src: 'AIP', svc: 'TWR' } }).find(c => c.kind === 'join');
  assert.ok(Math.abs((aIn - app.s) - 15) < 0.05, 'approach: 15 NM before the ATZ, got ' + (aIn - app.s));
  assert.match(app.timing, /before the ATZ boundary .* Rule: 15 NM or 5 minutes flying time from the ATZ boundary, whichever is greater \(CAA SSL 22, Arrival\)/);
  const ag = C.radioSequence(r, A, { arrUnit: { cs: 'Dest Radio', f: '120.100', src: 'AIP', svc: 'A/G' } }).find(c => c.kind === 'join');
  assert.ok(Math.abs((A.total - ag.s) - 10) < 0.05, 'air/ground: 10 NM from the aerodrome, got ' + (A.total - ag.s));
});
test('v62: real routes: no en-route call before leaving the departure ATZ, every first call and clearance before its boundary, never earlier than its rule', () => {
  [['EGTB', 'EGHP', 'EGKA'], ['EGTB', 'EGKA'], ['EGHP', 'EGHH'], ['EGHA', 'EGHP'], ['EGTB', 'EGTK'], ['EGTB', 'EGBJ'], ['EGHO', 'EGTK']].forEach(ic => {
    const { calls, An } = v62Real(ic);
    const name = ic.join('-');
    const depAtz = An.airspace.find(x => x.kind === 'ATZ' && x.startsInside);
    const GROUND = ['departure', 'depclr', 'takeoff', 'dep-handover', 'leave-atz'];
    calls.filter(c => c.leg == null || c.leg === 1).forEach(c => {
      if (depAtz && !GROUND.includes(c.kind) && !c.warn) assert.ok(c.s >= depAtz.sOut - 0.3, name + ': ' + c.title + ' at ' + c.s.toFixed(2) + ' before leaving the departure ATZ');
    });
    calls.filter(c => c.bnd != null && (c.phase === 'call' || c.phase === 'clear') && c.engType !== 'depzone').forEach(c => {
      if (c.short && c.bnd <= c.s) return; /* boundary inside the departure ATZ: flagged "arrange before take-off" */
      assert.ok(c.s < c.bnd, name + ': ' + c.title + ' (' + c.unit + ') at NM ' + c.s.toFixed(2) + ' is not before its boundary at ' + c.bnd.toFixed(2));
    });
    calls.filter(c => c.phase === 'call' && c.bnd != null && !c.handed && c.engType === 'matz').forEach(c => {
      assert.ok(c.bnd - c.s <= 25 + 0.05, name + ': MATZ call ' + (c.bnd - c.s).toFixed(1) + ' NM out is too early');
      assert.ok(c.short || Math.abs((c.bnd - c.s) - 15) < 0.7, name + ': MATZ call should be 15 NM out, got ' + (c.bnd - c.s).toFixed(1));
    });
    /* nothing more than 15 NM (or 10 minutes) ahead of its boundary */
    calls.filter(c => c.timing && c.toBoundary != null).forEach(c => {
      const mins = C.minutesAt(An.legs, c.bnd, 80) - C.minutesAt(An.legs, c.s, 80);
      assert.ok(c.toBoundary <= 15.05 || mins <= 10.1, name + ': ' + c.title + ' ' + c.toBoundary.toFixed(1) + ' NM / ' + mins.toFixed(1) + ' min ahead');
    });
  });
});
test('v62: Booker -> Popham -> Shoreham (the reported route): Odiham MATZ call at NM 9.1, 15.0 NM before the boundary at NM 24.1, after leaving the Wycombe ATZ', () => {
  const { calls } = v62Real(['EGTB', 'EGHP', 'EGKA']);
  const lv = calls.find(c => c.kind === 'leave-atz');
  const m = calls.find(c => c.engType === 'matz' && c.phase === 'call');
  assert.equal(m.unit, 'Odiham Approach'); assert.equal(m.f, '131.305');
  assert.ok(m.s > lv.s, 'after leaving the ATZ');
  assert.ok(Math.abs(m.bnd - m.s - 15) < 0.05, 'got ' + (m.bnd - m.s));
  assert.match(m.timing, /^Call point: 15\.0 NM \(about \d+ min\) before the MATZ boundary at NM 24\.1\./);
  assert.ok(/Farnborough on Frequency 125\.250/.test(m.why), 'Odiham: AIP remark on weekend cover by Farnborough: ' + m.why);
  /* leg 2: the radar service outside controlled airspace is Farnborough LARS West = Farnborough Radar 125.250 (EGLF AD 2.18), not the 133.440 transit-request line */
  const b = calls.find(c => c.leg === 2 && c.engType === 'basic' && c.phase === 'call');
  assert.equal(b.unit, 'Farnborough Radar'); assert.equal(b.f, '125.250');
  const j = calls.filter(c => c.kind === 'join').pop();
  assert.equal(j.unit, 'Shoreham Approach'); assert.equal(j.f, '123.155');
  assert.match(j.timing, /before the ATZ boundary at NM 69\.3\. Rule: 15 NM or 5 minutes/);
});
test('v62: call signs: MATZ controlling units follow UK AIP ENR 2.2 para 2.4 (AIRAC 2612), not the ATZ unit', () => {
  globalThis.window = globalThis.window || {};
  require('../data/uk-chart-data.js');
  const U = globalThis.window.UK_CHART;
  const MZ = JSON.parse(require('node:fs').readFileSync(new URL('../server/uk_aip_matz_units.json', import.meta.url), 'utf8'));
  assert.match(MZ.source, /ENR 2\.2 para 2\.4 \(MATZ\), AIRAC 2612/);
  const unit = n => (U.asp.find(a => a.k === 'MATZ' && a.n === n) || {}).s;
  assert.deepEqual(unit('MIDDLE WALLOP').slice(0, 2), ['Boscombe Zone', '126.705']);
  assert.deepEqual(unit('MERRYFIELD').slice(0, 2), ['Yeovil Radar', '127.355']);
  assert.deepEqual(unit('BENSON').slice(0, 2), ['Southern Mil', '120.905']);
  assert.deepEqual(unit('ODIHAM').slice(0, 2), ['Odiham Approach', '131.305']);
  assert.deepEqual(unit('BOSCOMBE DOWN/MIDDLE WALLOP').slice(0, 2), ['Boscombe Zone', '126.705']);
  /* every MATZ named in the AIP table carries the AIP unit */
  U.asp.filter(a => a.k === 'MATZ').forEach(a => {
    const parts = a.n.replace(/\s*(MATZ|CMATZ).*$/, '').split('/').map(x => x.trim());
    const key = parts.concat(parts.map(p => p.split(' ')[0])).find(p => MZ.matz[p]);
    if (!key) return;
    assert.deepEqual(a.s.slice(0, 2), [MZ.matz[key].cs, MZ.matz[key].f], a.n);
  });
  /* aerodromes: UK AIP AD 2.18 */
  const w = { lat: 51.6117, lon: -0.8083, icao: 'EGTB', name: 'Booker' }, sh = { lat: 50.8356, lon: -0.2972, icao: 'EGKA', name: 'Shoreham' };
  const wu = C.airfieldUnit(w, null, U.asp, U.ad);
  assert.deepEqual([wu.cs, wu.f, wu.svc], ['Wycombe Radio', '126.555', 'A/G']);
  assert.deepEqual([C.airfieldUnit(sh, null, U.asp, U.ad, 'join').cs, C.airfieldUnit(sh, null, U.asp, U.ad).cs], ['Shoreham Approach', 'Shoreham Tower']);
  /* Popham is not in the UK AIP: no unit is invented; the openAIP name is only a hint marked Check with airfield */
  const ph = { lat: 51.1939, lon: -1.2347, icao: 'EGHP', name: 'Popham' };
  assert.equal(C.airfieldUnit(ph, null, U.asp, U.ad), null);
  assert.deepEqual(C.airfieldHint(ph, U.asp), { cs: 'Popham Radio', f: '129.805' });
});
test('v62: an ATZ inside a MATZ: one call, "request Basic Service and MATZ and ATZ penetration" (ENR 2.2 para 2.2.1 / 2.2.3)', () => {
  const r = { wps: [W, { lat: 51, lon: 1.5, name: 'Far' }], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const m = box('BIG', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.9, 51, 0.08); m.s = ['Big Zone', '131.000', 'AIP'];
  const atz = box('SMALL ATZ', 'ATZ', 'G', [0, 'SFC'], [2500, 'ALT'], 0.9, 51, 0.03); atz.s = ['Small Tower', '122.000', 'AIP'];
  const calls = C.radioSequence(r, C.analyse(r, [m, atz]), {});
  assert.ok(!calls.some(c => c.engType === 'atz'), 'no separate ATZ call');
  const c = calls.find(x => x.engType === 'matz' && x.phase === 'call');
  assert.equal(c.x[0][1], 'Big Zone, G-XXXX, request Basic Service and MATZ and ATZ penetration.');
  assert.match(c.x[2][1], /request penetration of the Big MATZ and the Small ATZ\.$/);
  assert.match(calls.find(x => x.engType === 'matz' && x.phase === 'clear').x[0][1], /MATZ and ATZ penetration approved/);
});
test('v62: two pieces of the same MATZ with a gap: one penetration request, not two', () => {
  const r = { wps: [W, { lat: 51, lon: 1.5, name: 'Far' }], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const m1 = box('ONE', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.7, 51, 0.04); m1.s = ['One Zone', '126.705', 'AIP'];
  const m2 = box('ONE/TWO', 'MATZ', 'G', [0, 'SFC'], [3000, 'ALT'], 0.95, 51, 0.04); m2.s = ['One Zone', '126.705', 'AIP'];
  const calls = C.radioSequence(r, C.analyse(r, [m1, m2]), {});
  assert.equal(calls.filter(c => c.engType === 'matz' && c.phase === 'call').length, 1);
});
test('v62: LARS is asked for where the route enters the unit\'s service radius, with the AIP callsign on that frequency', () => {
  const r = { wps: [{ lat: 51, lon: -1.5, name: 'A' }, { lat: 51, lon: 0.5, name: 'B' }], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
  const tma = box('BOX', 'CTR', 'D', [0, 'SFC'], [2000, 'ALT'], 5, 40); tma.s = ['Far Radar', '120.000', 'AIP']; /* far away: no engagement */
  const lars = [{ u: 'Testford', f: '125.555', p: [51, 0.2], r: 20 }];
  const named = { n: 'TESTFORD MATZ', k: 'MATZ', c: 'G', lo: [0, 'SFC'], hi: [3000, 'ALT'], g: [40, 5, 40.1, 5, 40.1, 5.1], s: ['Testford Zone', '125.555', 'AIP'] };
  const A = C.analyse(r, []);
  const calls = C.radioSequence(r, A, { lars, airspaces: [named] });
  const c = calls.find(x => x.engType === 'lars' && x.phase === 'call');
  assert.ok(c, 'LARS call');
  assert.equal(c.unit, 'Testford Zone');
  const p = C.pointAt(r, c.s), d = C.distNm(p, { lat: 51, lon: 0.2 });
  assert.ok(d <= 20.01 && d > 19, 'called at the 20 NM service radius, got ' + d.toFixed(2));
  const c2 = C.radioSequence(r, A, { lars, airspaces: [] }).find(x => x.engType === 'lars' && x.phase === 'call');
  assert.equal(c2.unit, 'Testford [callsign: Check with airfield]');
});
test('v62: stop-off route: call points and boundaries are measured along the whole route', () => {
  const { calls } = v62Real(['EGTB', 'EGHP', 'EGKA']);
  calls.filter(c => c.bnd != null && c.timing).forEach(c => {
    const m = c.timing.match(/at NM (\d+\.\d)/);
    if (m) assert.equal(m[1], c.bnd.toFixed(1), c.title + ' ' + c.timing);
  });
});

/* ---------- v63: apron, holding point and take-off calls by service type (CAP 413 Ch 4, CAA SSL 22, UK AIP AD 2.18) ---------- */
const textOf = c => (c.x || []).map(e => e[1]).join(' | ');
const depCalls = (calls, leg) => calls.filter(c => (leg == null || c.leg === leg || c.leg == null) && ['departure', 'takeoff', 'leave-atz'].includes(c.kind));
test('v63: Wycombe (air/ground "Radio"): radio check + taxi information, information only, no clearance, no "at your discretion"', () => {
  const { calls, U } = v62Real(['EGTB', 'EGKA']);
  assert.equal(U.ad.EGTB.aero[2], 'A/G');
  const d = calls.find(c => c.kind === 'departure'), t = calls.find(c => c.kind === 'takeoff');
  assert.equal(d.unit, 'Wycombe Radio'); assert.equal(d.f, '126.555'); assert.equal(d.ut, 'AG');
  assert.equal(d.title, 'On the apron: radio check and taxi information');
  assert.match(d.x[0][1], /^Wycombe Radio, G-XXXX, C42 at \[parking position\], VFR to .*, radio check 126\.555 and request taxi information\.$/);
  assert.match(d.x[1][1], /^G-XXXX, Wycombe Radio, readability five, runway \[24\], \[left\/right\]-hand circuit, QNH \[pressure\] hectopascals\.$/);
  assert.match(d.x[2][1], /^G-XXXX, readability five also, taxiing for runway \[24\], QNH \[pressure\]\.$/);
  assert.equal(t.unit, 'Wycombe Radio');
  assert.equal(t.x[0][1], 'G-XXXX, ready for departure.');
  assert.match(t.x[1][1], /No reported traffic, surface wind \[240\] degrees \[10\] knots\.$/);
  assert.match(t.x[2][1], /^Roger, taking off, G-XXXX\.$/);
  assert.ok(!/clear|discretion|taxi (to|holding)|hold short/i.test(textOf(t) + ' ' + d.x.slice(1).map(e => e[1]).join(' ')), 'an air/ground operator never clears or instructs');
  assert.ok(/no taxi clearance/.test(d.note));
  assert.ok(d.s === 0 && t.s > d.s && t.s < 0.5, 'apron call first, take-off call at the runway');
});
test('v63: Shoreham (ATC "Tower"): ATIS letter + QNH, taxi holding point read back, ready for departure, cleared for take-off read back', () => {
  const { calls, U } = v62Real(['EGKA', 'EGHR']);
  assert.equal(U.ad.EGKA.aero[2], 'TWR');
  const d = calls.find(c => c.kind === 'departure'), t = calls.find(c => c.kind === 'takeoff');
  assert.equal(d.unit, 'Shoreham Tower'); assert.equal(d.f, '123.155'); assert.equal(d.ut, 'TWR');
  assert.equal(d.title, 'On the apron: request taxi');
  assert.match(d.x[0][1], /^Shoreham Tower, G-XXXX, C42 at \[parking position\], information \[letter\], QNH \[pressure\], request taxi for VFR flight to .*, \[number\] POB\.$/);
  assert.match(d.x[1][1], /^G-XXXX, taxi holding point \[Alpha 1\] runway \[31\]\.$/);
  assert.equal(d.x[2][0], 'rb'); assert.match(d.x[2][1], /^Taxi holding point \[Alpha 1\] runway \[31\], G-XXXX\.$/);
  assert.match(d.note, /Shoreham Information 130\.980 \(the ATIS/);
  assert.equal(t.x[0][1], 'G-XXXX, ready for departure.');
  assert.match(t.x[1][1], /^G-XXXX, runway \[31\], cleared for take-off, surface wind \[310\] degrees \[10\] knots\.$/);
  assert.equal(t.x[2][0], 'rb'); assert.match(t.x[2][1], /^Runway \[31\], cleared for take-off, G-XXXX\.$/);
  assert.ok(!/take-?off/i.test(t.x[0][1]), 'say departure, never take-off, before the clearance');
});
test('v63: Duxford (AFIS "Information"): request taxi, FISO gives holding point, "take-off at your discretion" (not a clearance), never "cleared"', () => {
  const { calls, U } = v62Real(['EGSU', 'EGTB']);
  assert.equal(U.ad.EGSU.aero[2], 'AFIS');
  const d = calls.find(c => c.kind === 'departure'), t = calls.find(c => c.kind === 'takeoff'), lv = calls.find(c => c.kind === 'leave-atz');
  assert.equal(d.unit, 'Duxford Information'); assert.equal(d.f, '122.080'); assert.equal(d.ut, 'AFIS');
  assert.match(d.x[0][1], /^Duxford Information, G-XXXX, C42 at \[parking position\], request taxi for VFR flight to .*, \[number\] POB\.$/);
  assert.match(d.x[1][1], /^G-XXXX, Duxford Information, taxi holding point \[Alpha 1\] for runway \[24R\], \[left\/right\]-hand circuit, QNH \[pressure\]\.$/);
  assert.match(d.note, /may give taxi instructions to aircraft on the ground/);
  assert.match(t.x[0][1], /ready for departure\.$/);
  assert.match(t.x[1][1], /take-off at your discretion, surface wind/);
  assert.match(t.x[2][1], /^Taking off runway \[24R\], G-XXXX\.$/);
  assert.ok(!/cleared/i.test(textOf(t)), 'a FISO never clears');
  assert.ok(!/at my discretion/i.test(textOf(t)));
  assert.match(lv.x[1][1], /roger\.$/, 'an AFIS gives no instruction to aircraft in the air');
  assert.match(lv.title, /Leaving the ATZ and the frequency/);
});
test('v63: Popham (not in the AIP): the service type is not guessed: Check with airfield, no take-off or clearance wording', () => {
  const { calls } = v62Real(['EGHP', 'EGKA']);
  const d = calls.find(c => c.kind === 'departure'), w = calls.find(c => c.warn && /Take-off and departure calls/.test(c.title));
  assert.equal(d.unit, '[airfield radio]'); assert.equal(d.unknownSvc, true);
  assert.match(d.title, /Check with airfield/);
  assert.ok(!d.x.some(e => e[0] === 'atc' || e[0] === 'rb'), 'no invented reply');
  assert.ok(!calls.some(c => c.kind === 'takeoff' || c.kind === 'depclr'));
  assert.ok(w && /Check with airfield/.test(w.title + w.note));
  assert.match(d.note, /SAFETYCOM \(135\.480 MHz, UK AIP GEN 3\.4\)/);
  assert.match(d.note, /"Popham Traffic, G-XXXX, taxiing for runway \[designator: Check with airfield\], Popham"/);
  assert.ok(!/Popham Radio/.test(textOf(d)), 'no invented call sign');
});
test('v63: every AIP aerodrome with a unit gets the wording of its own service type', () => {
  const { U } = v62Real(['EGTB', 'EGKA']);
  const mk = icao => {
    const p = U.apt.find(x => x[0] === icao); if (!p) return null;
    const a = { lat: p[2], lon: p[3], name: p[1], short: p[1], icao };
    const b = { lat: p[2] + 0.5, lon: p[3] + 0.5, name: 'Far', short: 'Far', icao: 'EGXX' };
    const r = { wps: [a, b], alt: 2000, legAlts: [], tas: 80, wind: { dir: 0, kt: 0, ref: 'T' } };
    return C.radioSequence(r, C.analyse(r, []), { ad: U.ad, airspaces: [], depUnit: C.airfieldUnit(a, null, [], U.ad) });
  };
  let n = 0;
  Object.keys(U.ad).forEach(icao => {
    const ad = U.ad[icao], u = ad.aero || ad.app; if (!u) return;
    const calls = mk(icao); if (!calls) return;
    const d = calls.find(c => c.kind === 'departure'), t = calls.find(c => c.kind === 'takeoff'); if (!d || !t) return;
    n++;
    const svc = u[2];
    if (svc === 'A/G') { assert.match(d.unit, /Radio$/, icao); assert.ok(!/clear|discretion/i.test(textOf(t)), icao); }
    else if (svc === 'AFIS') { assert.match(d.unit, /Information$/, icao); assert.match(textOf(t), /take-off at your discretion/, icao); assert.ok(!/cleared/i.test(textOf(t)), icao); }
    else { assert.match(textOf(t), /cleared for take-off/, icao); assert.equal(t.x[2][0], 'rb', icao); }
    assert.equal(d.unit, u[0], icao); assert.equal(d.f, u[1], icao);
  });
  assert.ok(n > 60, 'checked ' + n);
});
test('v63: stop-off: each departure has its own apron and take-off calls for that airfield, after the landing call, in order', () => {
  const { calls } = v62Real(['EGTB', 'EGKA', 'EGHR']);
  const dep = calls.filter(c => c.kind === 'departure'), tk = calls.filter(c => c.kind === 'takeoff');
  assert.equal(dep.length, 2); assert.equal(tk.length, 2);
  assert.equal(dep[0].unit, 'Wycombe Radio'); assert.equal(dep[1].unit, 'Shoreham Tower');
  assert.equal(tk[0].unit, 'Wycombe Radio'); assert.equal(tk[1].unit, 'Shoreham Tower');
  const land = calls.find(c => c.kind === 'landed' && c.leg === 1);
  assert.ok(land.s < dep[1].s && dep[1].s < tk[1].s, 'landed, then apron, then take-off: ' + [land.s, dep[1].s, tk[1].s].join(' '));
  assert.ok(tk[1].s - dep[1].s < 0.5 && dep[1].s - land.s < 0.5, 'at the stop-off airfield');
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].s >= calls[i - 1].s - 1e-9, 'sorted');
  assert.equal(new Set(calls.filter(c => !c.warn).map(c => c.s.toFixed(4))).size, calls.filter(c => !c.warn).length, 'no two calls at the same spot: Skip reaches every one');
});
test('v63: departure calls are on the ground, before the leaving-the-ATZ call, before every en-route call', () => {
  ['EGTB', 'EGSU', 'EGKA', 'EGHR'].forEach(a => {
    const { calls } = v62Real([a, a === 'EGTB' ? 'EGKA' : 'EGTB']);
    const d = calls.find(c => c.kind === 'departure'), t = calls.find(c => c.kind === 'takeoff'), lv = calls.find(c => c.kind === 'leave-atz');
    assert.ok(d && t, a);
    assert.equal(d.s, 0, a);
    assert.ok(t.s > d.s && t.s <= 0.1, a);
    if (lv) assert.ok(lv.s > t.s && lv.s < 4, a + ' leaving call a few NM out: ' + lv.s);
    calls.filter(c => !c.warn && !['departure', 'takeoff', 'leave-atz', 'depclr', 'dep-handover'].includes(c.kind)).forEach(c => assert.ok(c.s > t.s, a + ' ' + c.kind));
  });
});
test('v63: help text describes the departure calls and every service type', () => {
  const src = require('node:fs').readFileSync(new URL('../js/help-terms.js', import.meta.url), 'utf8');
  ['Air/Ground Communication Service', 'Aerodrome Flight Information Service', 'cleared for take-off', 'at your discretion', 'SAFETYCOM', 'Check with airfield', 'separate Ground frequency'].forEach(w => assert.ok(src.includes(w), w));
});

console.log(`\n${pass} passed`);


