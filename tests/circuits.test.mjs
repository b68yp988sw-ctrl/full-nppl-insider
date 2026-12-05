// v69: aerodrome circuits (js/circuits.js + data/uk-circuits.js). Run: node tests/circuits.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {}, console }; ctx.globalThis = ctx; vm.createContext(ctx);
const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const load = f => vm.runInContext(rd(f), ctx);
['data/uk-chart-data.js', 'data/uk-runways.js', 'data/uk-circuits.js', 'data/uk-airstrips.js', 'js/airfield-layout.js', 'js/circuits.js'].forEach(load);
const W = ctx.window, CI = W.Circuits, AL = W.AirfieldLayout;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const apt = icao => W.UK_CHART.apt.find(a => a[0] === icao);
const cos = la => Math.cos(la * Math.PI / 180);
const leftOf = (p, q, o0, o1) => { const dx = (q[1] - p[1]) * cos(p[0]), dy = q[0] - p[0], ox = (o1[1] - o0[1]) * cos(o0[0]), oy = o1[0] - o0[0]; return dx * oy - dy * ox > 0; };

test('67 of the 69 AIP aerodromes with a published direction get a drawn circuit; EGKH and EGSL (unclear wording) do not', () => {
  const ks = Object.keys(W.UK_CIRCUITS.ad); assert.equal(ks.length, 69);
  const drawn = ks.filter(k => CI.plan(apt(k)).state === 'drawn');
  assert.equal(drawn.length, 67);
  assert.equal(CI.plan(apt('EGKH')).state, 'none'); assert.equal(CI.plan(apt('EGSL')).state, 'none');
});
test('left-hand: the downwind leg is on the pilot\'s left of the take-off direction (Biggin Hill runway 03 LH)', () => {
  const ds = CI.directions(apt('EGKB')); const d = ds.find(x => x.des === '03');
  assert.equal(d.hand, 'L');
  const up = d.legs[0], cw = d.legs[1];
  assert.ok(leftOf(up[1], up[2], cw[1], cw[2]), 'crosswind turns left');
});
test('right-hand: Biggin Hill runway 21 RH turns right, and its loop is on the same side as 03 LH (one shape, no arrows)', () => {
  const d = CI.directions(apt('EGKB')).find(x => x.des === '21');
  assert.equal(d.hand, 'R');
  assert.ok(!leftOf(d.legs[0][1], d.legs[0][2], d.legs[1][1], d.legs[1][2]), 'crosswind turns right');
  const p = CI.plan(apt('EGKB')); assert.equal(p.loops.length, 1); assert.equal(p.loops[0].arrows, null);
  assert.match(p.loops[0].tags[0].t, /RWY 03 LH · 21 RH/); assert.equal(p.loops[0].height, '1,000 ft QFE (1,600 ft QNH)');
});
test('a circuit flies upwind, crosswind, downwind, base and final back to the threshold', () => {
  const d = CI.directions(apt('EGKB'))[0];
  assert.equal(d.legs.map(l => l[0]).join(), 'upwind,crosswind,downwind,base,final');
  const T = d.legs[0][1], end = d.legs[4][2]; assert.equal(JSON.stringify(end), JSON.stringify(T));
  const len = (p, q) => Math.hypot((q[0] - p[0]) * 111320, (q[1] - p[1]) * 111320 * cos(p[0]));
  assert.ok(Math.abs(len(d.legs[1][1], d.legs[1][2]) - CI.OFF) < 5, 'crosswind = the illustrative offset');
});
test('variable (Wycombe Air Park, "Circuits variable"): both sides dashed, one tag, "Variable: as notified by the airfield", 1,000 ft QFE', () => {
  const p = CI.plan(apt('EGTB'));
  assert.equal(p.state, 'drawn'); assert.equal(p.loops.length, 1);
  const l = p.loops[0]; assert.ok(l.variable && l.dashed); assert.equal(l.rings.length, 2); assert.equal(l.tags.length, 1);
  assert.match(l.tags[0].t, /Variable: as notified by the airfield/); assert.equal(l.height, '1,000 ft QFE');
  assert.equal(CI.directions(apt('EGTB')).length, 0, 'no fixed direction to fly in the sim');
});
test('mixed: Denham 06 LH / 24 RH drawn solid, 12/30 variable drawn dashed', () => {
  const p = CI.plan(apt('EGLD'));
  assert.equal(p.loops.filter(l => !l.variable).length, 1); assert.equal(p.loops.filter(l => l.variable).length, 1);
});
test('opposite sides: Newtownards 15 LH and 33 LH are two loops on opposite sides, each with arrows', () => {
  const p = CI.plan(apt('EGAD'));
  const l15 = p.loops.find(l => /RWY 15 LH/.test(l.tags[0].t)), l33 = p.loops.find(l => /RWY 33 LH/.test(l.tags[0].t));
  assert.ok(l15 && l33 && l15.arrows && l33.arrows);
});
test('unknown: aerodromes with no AIP direction and every OpenStreetMap-only strip -> nothing drawn (Check with airfield)', () => {
  assert.equal(CI.plan(apt('EGHP')).state, 'none'); /* Popham: not in the UK AIP */
  let drawn = 0; W.UK_AIRSTRIPS.apt.forEach(r => { if (CI.plan(r).state === 'drawn') drawn++; });
  assert.equal(drawn, 0);
  assert.equal(CI.NONE_TXT, 'Circuit: Check with airfield');
});
test('heights and notes only from the hand-checked AIP table; grass parallels not doubled for "all runways"', () => {
  const I = W.UK_CIRCUITS.info;
  assert.equal(I.EGTB.h, '1,000 ft QFE'); assert.equal(I.EGBD.h['35'], '800 ft'); assert.ok(I.EGKH.x.length > 10);
  assert.ok(Object.keys(I).every(k => k in W.UK_CIRCUITS.ad));
  const b = CI.plan(apt('EGBO')); /* "Fixed wing circuits are LH": each runway direction left-hand, so each runway has a loop on each side */
  assert.equal(b.loops.length, 6); assert.ok(b.loops.every(l => l.arrows && l.dirs[0].hand === 'L'));
  const t = CI.plan(apt('EGTB')); assert.ok(t.loops.every(l => !/G/.test(l.des.join(''))), 'Booker: drawn on the hard runway, not again on the grass 06G/24G');
});
test('the chart labels the shape as illustrative, and the Key and Help & terms say where the data comes from', () => {
  assert.equal(CI.NOTE, 'Illustrative circuit shape: follow the published procedure');
  const ui = rd('js/route-chart-ui.js'), h = rd('js/help-terms.js');
  assert.match(ui, /id="rc-circbtn"/); assert.match(ui, /Circuit: Check with airfield/);
  assert.match(h, /UK AIP AD 2\.20 and AD 2\.22/); assert.match(h, /illustrative rectangle/); assert.match(h, /never guessed/);
  assert.match(rd('sw.js'), /'\.\/js\/circuits\.js'/); assert.match(rd('index.html'), /js\/circuits\.js/);
});
test('v70 join tail (Biggin Hill 03 left-hand): overhead crosses the runway middle and descends on the dead side; downwind and straight-in end on the runway', () => {
  const a = apt('EGKB'), d = CI.directions(a).find(x => x.des === '03'); assert.equal(d.hand, 'L');
  const P0 = CI.dest(d.geo.T, 300, 6000);
  const o = CI.joinTail(d, 'overhead', P0), g = d.geo;
  const mid = [(g.T[0] + g.F[0]) / 2, (g.T[1] + g.F[1]) / 2];
  assert.ok(CI.distM(o.pts[1], mid) < 1);
  /* dead side = opposite the circuit: the downwind leg is on one side of the runway line, the dead-side points on the other */
  assert.notEqual(leftOf(g.T, g.F, g.T, o.pts[2]), leftOf(g.T, g.F, g.T, g.B));
  assert.ok(o.marks.overhead < o.marks.downwind && o.marks.downwind < o.marks.final && o.marks.final < o.marks.landed);
  const w = CI.joinTail(d, 'downwind', P0), st = CI.joinTail(d, 'straight', P0);
  assert.equal(w.marks.overhead, undefined); assert.ok(w.marks.downwind < w.marks.final);
  assert.equal(st.marks.downwind, undefined);
  for (const t of [o, w, st]) { assert.ok(CI.distM(t.pts[t.pts.length - 2], g.T) < 1); assert.ok(t.len > 1000 && t.len < 30000); assert.equal(t.phase.length, t.pts.length - 1); }
  assert.equal(CI.tailAt(st, 0).phase, 'to a 2 NM final');
  assert.equal(CI.joinTail(d, 'teardrop', P0), null);
});
test('v70 join chooser: variable-only aerodromes (Wycombe) offer no fixed direction to join', () => {
  assert.equal(CI.directions(apt('EGTB')).length, 0);
});
console.log(`\n${pass} passed`);
