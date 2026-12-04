// Unit tests for the 1:500,000 chart helpers (labels in chart convention) and the base-map / LARS data.
// Run: node tests/chart500.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {}, document: undefined, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../js/chart500.js', import.meta.url), 'utf8') + ';window.Chart500=Chart500;', ctx);
const K = ctx.window.Chart500;
const D = (() => { const s = fs.readFileSync(new URL('../data/uk-chart-data.js', import.meta.url), 'utf8'); return JSON.parse(s.slice(s.indexOf('{'), s.trimEnd().replace(/;$/, '').lastIndexOf('}') + 1)); })();
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const find = n => D.asp.find(a => a.n === n);

test('Class A TMA label: "LTMA" and base with + when the top is FL195 or above', () => {
  const a = find('LONDON TMA 1');
  assert.equal(K.shortName(a), 'LTMA');
  assert.equal(K.limitsChart(a), "2500'+");
});
test('Class D CTA label: base and top in feet, chart style', () => {
  const a = find('LONDON LUTON CTA 1');
  assert.equal(K.shortName(a), 'LUTON CTA');
  assert.equal(K.limitsChart(a), "2500'-3500'");
});
test('restricted area label: ident / top in thousands of feet (R214/2.4)', () => {
  assert.equal(K.drpLabel(find('EGR214 WOODHILL')), 'R214/2.4');
});
test('danger area with a flight-level top keeps the level (D129/FL120 style)', () => {
  const a = D.asp.find(x => x.k === 'D' && x.hi && x.hi[1] === 'FL');
  assert.match(K.drpLabel(a), /^D\d+[A-Z]?\/FL\d+$/);
});
test('LARS notes come from UK AIP ENR 1.6: Farnborough North 132.800 with its sector, Brize Norton 124.280', () => {
  const fn = D.lars.find(x => x.u === 'Farnborough LARS North');
  assert.ok(fn && fn.f === '132.800' && Array.isArray(fn.g) && fn.g.length >= 20);
  const bz = D.lars.find(x => x.u === 'Brize Norton');
  assert.ok(bz && bz.f === '124.280' && bz.r === 40);
  assert.ok(D.lars.find(x => x.u === 'Plymouth Military (West)' && !x.lp), 'Plymouth sectors are not mixed up with Farnborough');
});
test('base map tiles exist for the whole UK, Northern Ireland included', () => {
  const cells = JSON.parse(fs.readFileSync(new URL('../data/chart-base/cells.json', import.meta.url)));
  ['-1.0_51.5', '-3.5_55.5', '-6.0_54.5', '-1.5_60.0', '-5.5_50.0'].forEach(k => assert.ok(cells.includes(k), 'cell ' + k));
  const ni = JSON.parse(fs.readFileSync(new URL('../data/chart-base/c_-6.0_54.5.json', import.meta.url)));
  assert.ok(ni.town.length > 5 && ni.name.some(n => n[2] === 'Belfast'), 'Belfast area has towns and names');
  assert.ok(fs.existsSync(new URL('../tiles/terrain/7/62/40.webp', import.meta.url)), 'terrain tint tile over southern England');
});

/* v6: Maximum Elevation Figures and obstacles on Satellite use the same data and declutter as the 1:500,000 tab */
const mefSrc = fs.readFileSync(new URL('../data/chart-mef.js', import.meta.url), 'utf8');
const obsSrc = fs.readFileSync(new URL('../data/chart-obstacles.js', import.meta.url), 'utf8');
vm.runInContext(mefSrc + ';' + obsSrc, ctx);
test('MEF digits: 1,200 ft is 1 and 2; 4,900 ft is 4 and 9 (unchanged)', () => {
  assert.equal(JSON.stringify([...K.mefDigits(1200)]), '[1,2]');
  assert.equal(JSON.stringify([...K.mefDigits(1300)]), '[1,3]');
  assert.equal(JSON.stringify([...K.mefDigits(4900)]), '[4,9]');
});
test('the two ref1 squares are 1,200 and 1,300 ft in the shared MEF data', () => {
  const q = ctx.window.CHART_MEF.q;
  const a = q.find(r => r[0] === 51.5 && r[1] === -1.5);
  const b = q.find(r => r[0] === 51.5 && r[1] === -1);
  assert.equal(a[2], 1200); assert.equal(b[2], 1300);
});
test('obstaclesFor declutter is the same at a given zoom and independent of the halo flag', () => {
  const a = K.obstaclesFor(9), b = K.obstaclesFor(9);
  assert.ok(a.length > 50 && a === b, 'cached and non-empty');
  const c = K.obstaclesFor(10);
  assert.ok(c.length >= a.length, 'more obstacles shown when zoomed in');
  const labelled9 = a.filter(o => o.lab).length, labelled10 = c.filter(o => o.lab).length;
  assert.ok(labelled10 >= labelled9);
  assert.ok(ctx.window.CHART_OBS.list.length > 9000, 'full NATS set');
});
test('mefKeepouts start at zoom 7, none below, and sit on the same spots as the figures', () => {
  assert.equal(K.mefKeepouts(6).length, 0);
  const k7 = K.mefKeepouts(7), k10 = K.mefKeepouts(10);
  assert.equal(k7.length, ctx.window.CHART_MEF.q.length);
  assert.equal(k10.length, k7.length);
  const ref = k10.find(o => Math.abs(o.la - 51.88) < 0.02 && Math.abs(o.lo + 0.79) < 0.05);
  assert.ok(ref && ref.w > 20 && ref.h > 20, 'Aylesbury/Halton 1³ keep-out is large enough');
  assert.ok(k10[0].w > k7[0].w, 'keep-outs grow with zoom, as the digits do');
});
function mockCtx() {
  const calls = [];
  const c = {
    calls, fillStyle: '', strokeStyle: '', font: '', lineWidth: 0, lineJoin: '', lineCap: '', textBaseline: '', textAlign: '',
    measureText(t) { return { width: String(t).length * 10 }; },
    fillText(t) { calls.push(['fill', String(t), c.fillStyle]); },
    strokeText(t) { calls.push(['stroke', String(t), c.strokeStyle, c.lineWidth]); },
    beginPath() {}, moveTo() {}, lineTo() {},
    stroke() { calls.push(['pathStroke', c.strokeStyle, c.lineWidth]); },
    fill() { calls.push(['pathFill', c.fillStyle]); },
    arc() {}
  };
  return c;
}
test('on the 1:500,000 overlay the MEF is filled, not stroked; on Satellite it is stroked in white then filled in the same colour', () => {
  const M = ctx.window.CHART_MEF.q.find(r => r[0] === 51.5 && r[1] === -1);
  const z = 9, s = 2 ** z, size = 256;
  const [la, lo] = [M[11], M[12]];
  const ox = K.wx(lo) * s - 80, oy = K.wy(la) * s - 80;
  const plain = mockCtx(); K.drawMEF(plain, ox, oy, s, size, z, false);
  const sat = mockCtx(); K.drawMEF(sat, ox, oy, s, size, z, true);
  assert.ok(plain.calls.some(c => c[0] === 'fill' && c[1] === '1') && plain.calls.some(c => c[0] === 'fill' && c[1] === '3'));
  assert.ok(!plain.calls.some(c => c[0] === 'stroke'), 'no halo on the chart tab');
  const strokes = sat.calls.filter(c => c[0] === 'stroke');
  assert.ok(strokes.some(c => c[1] === '1' && /255,\s*255,\s*255/.test(c[2])) && strokes.some(c => c[1] === '3'));
  assert.ok(sat.calls.some(c => c[0] === 'fill' && c[1] === '1' && c[2] === '#4b5592'));
});
test('Satellite obstacles use a white halo; the 1:500,000 overlay does not', () => {
  const list = K.obstaclesFor(10);
  const o = list.find(x => x.lab && x.amsl >= 100);
  assert.ok(o);
  const z = 10, s = 2 ** z, size = 256;
  const ox = o.X * (s / 2 ** Math.floor(z)) - 40, oy = o.Y * (s / 2 ** Math.floor(z)) - 40;
  const plain = mockCtx(); K.drawObstacles(plain, ox, oy, s, size, z, false);
  const sat = mockCtx(); K.drawObstacles(sat, ox, oy, s, size, z, true);
  assert.ok(plain.calls.some(c => c[0] === 'fill' && c[1] === String(o.amsl)));
  assert.ok(!plain.calls.some(c => c[0] === 'stroke'));
  assert.ok(!plain.calls.some(c => c[0] === 'pathStroke' && c[1] === '#ffffff'));
  assert.ok(sat.calls.some(c => c[0] === 'stroke' && c[1] === String(o.amsl) && /255,\s*255,\s*255/.test(c[2])));
  assert.ok(sat.calls.some(c => c[0] === 'pathStroke' && c[1] === '#ffffff'));
  assert.ok(sat.calls.some(c => c[0] === 'fill' && c[1] === String(o.amsl) && c[2] === '#2f3587'));
});


/* v7: half-degree graticule, the same 30′ squares as the Maximum Elevation Figures */
test('grid labels: 51.5 is 51°30′N, -1 is 1°W; step is 30′ from zoom 7 and 1° below', () => {
  assert.equal(K.fmtLat(51.5), '51°30′N');
  assert.equal(K.fmtLat(52), '52°N');
  assert.equal(K.fmtLat(56.5), '56°30′N');
  assert.equal(K.fmtLon(-1), '1°W');
  assert.equal(K.fmtLon(-0.5), '0°30′W');
  assert.equal(K.fmtLon(0), '0°');
  assert.equal(K.fmtLon(1.5), '1°30′E');
  assert.equal(K.gridStep(6), 1);
  assert.equal(K.gridStep(7), 0.5);
  assert.equal(K.gridStep(10), 0.5);
});
function gridCtx() {
  const calls = [], segs = [];
  let x0 = 0, y0 = 0, path = [];
  const c = {
    calls, segs, fillStyle: '', strokeStyle: '', font: '', lineWidth: 0, lineJoin: '', lineCap: '', textBaseline: '', textAlign: '',
    measureText(t) { return { width: String(t).length * 8 }; },
    fillText(t, x, y) { calls.push(['fill', String(t), c.fillStyle, x, y]); },
    strokeText(t, x, y) { calls.push(['stroke', String(t), c.strokeStyle, c.lineWidth]); },
    beginPath() { path = []; },
    moveTo(x, y) { x0 = x; y0 = y; },
    lineTo(x, y) { segs.push({ x0, y0, x1: x, y1: y, col: c.strokeStyle, w: c.lineWidth }); x0 = x; y0 = y; },
    stroke() { calls.push(['pathStroke', c.strokeStyle, c.lineWidth]); },
    fill() {}, arc() {}, save() {}, restore() {}, translate() {}, rotate() {}
  };
  return c;
}
function tileFor(lat, lon, z) {
  const s = 2 ** z, x = K.wx(lon) * s / 256, y = K.wy(lat) * s / 256;
  return { x: Math.floor(x), y: Math.floor(y), z };
}
test('the 30′ lines pass through the MEF square corners (51.5°N, 1°W and 1.5°W) on both styles', () => {
  const z = 9, size = 256, s = 2 ** z;
  const c = tileFor(51.8, -0.95, z);
  const ox = c.x * size, oy = c.y * size;
  const near = (a, b) => Math.abs(a - b) < 0.6;
  const hasLine = (ctx, xv, yv, horiz) => ctx.segs.some(g => horiz
    ? near(g.y0, yv) && near(g.y1, yv) && Math.abs(g.x1 - g.x0) > 10
    : near(g.x0, xv) && near(g.x1, xv) && Math.abs(g.y1 - g.y0) > 10);
  for (const mode of [true, 'sat']) {
    const ctx = gridCtx();
    K.graticule(ctx, c, ox, oy, s, size, mode);
    for (const lat of [51.5, 52]) assert.ok(hasLine(ctx, 0, K.wy(lat) * s - oy, true), mode + ' parallel ' + lat);
    for (const lon of [-1.5, -1, -0.5]) assert.ok(hasLine(ctx, K.wx(lon) * s - ox, 0, false), mode + ' meridian ' + lon);
  }
});
test('Satellite grid strokes a dark halo then a light line; the 1:500,000 grid does not', () => {
  const z = 9, size = 256, s = 2 ** z, c = tileFor(51.55, -1.0, z);
  const ox = c.x * size, oy = c.y * size;
  const plain = gridCtx(); K.graticule(plain, c, ox, oy, s, size, true);
  const sat = gridCtx(); K.graticule(sat, c, ox, oy, s, size, 'sat');
  assert.ok(plain.calls.some(x => x[0] === 'pathStroke' && x[1] === '#2a2a2a'));
  assert.ok(!plain.calls.some(x => x[0] === 'pathStroke' && /0,\s*0,\s*0/.test(String(x[1]))));
  assert.ok(sat.calls.some(x => x[0] === 'pathStroke' && /0,\s*0,\s*0/.test(String(x[1]))));
  assert.ok(sat.calls.some(x => x[0] === 'pathStroke' && /255,\s*255,\s*25/.test(String(x[1]))));
  assert.ok(sat.calls.some(x => x[0] === 'stroke' && x[1] === '51°30′N' && /0,\s*0,\s*0/.test(String(x[2]))));
  assert.ok(sat.calls.some(x => x[0] === 'fill' && x[1] === '51°30′N'));
  assert.ok(sat.calls.some(x => x[0] === 'fill' && x[1] === '1°W'));
  assert.ok(plain.calls.some(x => x[0] === 'fill' && x[1] === '51°30′N'), '1:500,000 tab now also labels the half-degree parallels');
  assert.ok(plain.calls.some(x => x[0] === 'fill' && x[1] === '1°W'));
});

console.log(`\n${pass} passed`);
