// Bank-direction tests for the Home 3D microlight. Run: node tests/fx-plane-bank.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function fake2d() {
  const grad = { addColorStop() {} };
  return {
    fillStyle: '', font: '', textAlign: '', textBaseline: '',
    fillRect() {}, fillText() {}, beginPath() {}, arc() {}, fill() {},
    translate() {}, rotate() {}, ellipse() {},
    createRadialGradient() { return grad; },
    createLinearGradient() { return grad; },
    drawImage() {}, clearRect() {}
  };
}
const canvasStub = () => ({
  width: 64, height: 64, style: {},
  getContext(kind) { return kind === '2d' ? fake2d() : {}; }
});

const document = {
  getElementById(id) {
    if (id === 'fx-plane-gl' || id === 'fx-plane-ghost' || id === 'app-fx-over') return canvasStub();
    return null;
  },
  documentElement: { clientWidth: 390, clientHeight: 844, dataset: {}, style: {} },
  body: { getAttribute() { return 'home'; } },
  readyState: 'complete',
  addEventListener() {},
  createElement(tag) { return tag === 'canvas' ? canvasStub() : { style: {} }; }
};

const ctx = {
  console,
  Math,
  Date,
  JSON,
  document,
  window: null,
  navigator: { hidden: false },
  performance: { now: () => 0 },
  requestAnimationFrame() { return 0; },
  matchMedia() { return { matches: true, addEventListener() {}, addListener() {} }; },
  addEventListener() {},
  URL,
  HTMLElement: function () {},
  Node: function () {},
};
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.self = ctx;
vm.createContext(ctx);
const src = fs.readFileSync(path.join(root, 'js/fx-plane.js'), 'utf8');
vm.runInContext(src, ctx, { filename: 'js/fx-plane.js' });

const P = ctx.window.__fxPlane;
assert.ok(P, 'expected __fxPlane');
assert.equal(typeof P.wingTipsWorld, 'function');
assert.equal(typeof P.bankCheck, 'function');
assert.equal(typeof P.stateAt, 'function');

const W = 390, H = 844;
let pass = 0;
const test = (name, fn) => {
  try { fn(); pass++; console.log('ok  ', name); }
  catch (e) { console.error('FAIL', name, '\n', e.message); process.exitCode = 1; }
};

test('positive bank (right turn, wings level heading) drops the right wingtip', () => {
  const tips = P.wingTipsWorld({ hdg: 0, pitch: 0, bank: 25 });
  assert.ok(tips.right.y < tips.left.y, `right y ${tips.right.y} should be < left y ${tips.left.y}`);
  const c = P.bankCheck({ hdg: 0, pitch: 0, bank: 25 });
  assert.equal(c.inside, 'right');
  assert.equal(c.ok, true);
});

test('negative bank (left turn) drops the left wingtip', () => {
  const tips = P.wingTipsWorld({ hdg: 0, pitch: 0, bank: -25 });
  assert.ok(tips.left.y < tips.right.y, `left y ${tips.left.y} should be < right y ${tips.right.y}`);
  const c = P.bankCheck({ hdg: 0, pitch: 0, bank: -25 });
  assert.equal(c.inside, 'left');
  assert.equal(c.ok, true);
});

test('the inside wing stays lower at a nose-on and tail-on heading', () => {
  for (const hdg of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    for (const bank of [25, -25]) {
      const c = P.bankCheck({ hdg, pitch: 8 * Math.PI / 180, bank });
      assert.equal(c.ok, true, `hdg=${hdg} bank=${bank} insideY=${c.insideY} outsideY=${c.outsideY}`);
    }
  }
});

test('every scripted and wandering turn in 180 s has the inside wingtip lower', () => {
  const fails = [];
  let checked = 0;
  let sawRight = false, sawLeft = false;
  for (let t = 0; t <= 180; t += 0.1) {
    const s = P.stateAt(t, W, H);
    const c = P.bankCheck(s, 8);
    if (c.skip) continue;
    checked++;
    if (c.inside === 'right') sawRight = true;
    else sawLeft = true;
    if (!c.ok) {
      fails.push({
        t: +t.toFixed(1), bank: +c.bank.toFixed(2), inside: c.inside,
        insideY: +c.insideY.toFixed(3), outsideY: +c.outsideY.toFixed(3),
        hdg: +(s.hdg * 180 / Math.PI).toFixed(1)
      });
    }
  }
  assert.ok(checked > 40, `expected many banked samples, got ${checked}`);
  assert.ok(sawRight, 'expected at least one right turn in 180 s');
  assert.ok(sawLeft, 'expected at least one left turn in 180 s');
  assert.equal(fails.length, 0, `inside wing not lower at ${JSON.stringify(fails.slice(0, 8))} (${fails.length} fails, ${checked} checked)`);
});

test('the first 36 s include a climb, a descent, a right turn and a left turn', () => {
  let climb = false, descent = false, right = false, left = false;
  const snap = [];
  for (let t = 0; t <= 36; t += 0.25) {
    const s = P.stateAt(t, W, H);
    if (s.gamma > 3 * Math.PI / 180 && s.pitch > 4 * Math.PI / 180) climb = true;
    if (s.gamma < -3 * Math.PI / 180 && s.pitch < -2 * Math.PI / 180) descent = true;
    if (s.bank > 16) right = true;
    if (s.bank < -16) left = true;
    if (t % 2 === 0) snap.push({ t, yaw: +(s.hdg * 180 / Math.PI).toFixed(1), bank: +s.bank.toFixed(1), path: +(s.gamma * 180 / Math.PI).toFixed(1), pitch: +(s.pitch * 180 / Math.PI).toFixed(1) });
  }
  assert.ok(climb, 'missing a 5°/8°-class climb in the first 36 s: ' + JSON.stringify(snap));
  assert.ok(descent, 'missing a 5°/4°-class descent in the first 36 s: ' + JSON.stringify(snap));
  assert.ok(right, 'missing a right (positive) bank in the first 36 s: ' + JSON.stringify(snap));
  assert.ok(left, 'missing a left (negative) bank in the first 36 s: ' + JSON.stringify(snap));
});

console.log(`\n${pass} tests passed`);
