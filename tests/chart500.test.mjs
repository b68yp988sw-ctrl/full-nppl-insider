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
console.log(`\n${pass} passed`);
