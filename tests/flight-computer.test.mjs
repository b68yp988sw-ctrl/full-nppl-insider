import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FC = require('../js/flight-computer-core.js');

const approx = (actual, expected, tol = 1e-2, msg = '') => {
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} expected ${expected} ± ${tol}, got ${actual}`);
};

test('logarithmic scale: valueToAngle and angleToValue round-trip across the decade', () => {
  approx(FC.valueToAngle(10), 0, 1e-9);
  approx(FC.valueToAngle(100), 0, 1e-9);
  approx(FC.valueToAngle(20), 360 * Math.log10(2), 1e-6);
  approx(FC.valueToAngle(60), 360 * Math.log10(6), 1e-6);
  for (const v of [10, 12.5, 18.52, 25, 36, 45.36, 60, 75, 80, 95]) {
    approx(FC.angleToValue(FC.valueToAngle(v)), v, 1e-6, `round-trip ${v}`);
  }
});

test('calculator side: 60 index at 80 kt aligns 40 NM with 30 minutes and 120 NM with 90 minutes (1:30)', () => {
  const discAngle = FC.alignSpeedIndex(80);
  approx(FC.innerValueAt(40, discAngle), 30, 1e-6, '40 NM at 80 kt -> 30 min');
  approx(FC.innerValueAt(20, discAngle), 15, 1e-6, '20 NM at 80 kt -> 15 min');
  approx(FC.innerValueAt(120, discAngle), 90, 1e-6, '120 NM at 80 kt -> 90 min');
  approx(FC.outerValueAt(60, discAngle), 80, 1e-6, '60 index -> 80 kt');
});

test('calculator side: fuel burn rate 12 L/h (60 index at 12) aligns 45 min with 9 L', () => {
  const discAngle = FC.alignSpeedIndex(12);
  // 9 L wraps to 90 on the [10, 100) scale
  approx(FC.outerValueAt(45, discAngle), 90, 1e-6, '45 min at 12 L/h -> 9.0 L (90 on scale)');
});

test('calculator side: distance conversions (NM, SM, KM) have exact ratios', () => {
  // Align 10 (1.0 NM) on inner scale with NM mark on outer scale
  const a = FC.alignValues(FC.CONVERSIONS.NM.value, 10);
  approx(FC.innerValueAt(FC.CONVERSIONS.KM.value, a), 18.52, 1e-4, '10 NM = 18.52 km');
  approx(FC.innerValueAt(FC.CONVERSIONS.SM.value, a), 11.5078, 1e-3, '10 NM = 11.5078 SM');
});

test('calculator side: volume (IMP GAL, US GAL, LITRES) and mass (KG, LB) conversions have exact ratios', () => {
  // 10 Imp Gal -> 45.4609 L and 12.0095 US Gal
  const aImp = FC.alignValues(FC.CONVERSIONS.IMP_GAL.value, 10);
  approx(FC.innerValueAt(FC.CONVERSIONS.LITRES.value, aImp), 45.4609, 1e-3, '10 Imp Gal = 45.4609 L');
  approx(FC.innerValueAt(FC.CONVERSIONS.US_GAL.value, aImp), 12.0095, 1e-3, '10 Imp Gal = 12.0095 US Gal');

  // 10 US Gal -> 37.8541 L
  const aUs = FC.alignValues(FC.CONVERSIONS.US_GAL.value, 10);
  approx(FC.innerValueAt(FC.CONVERSIONS.LITRES.value, aUs), 37.8541, 1e-3, '10 US Gal = 37.8541 L');

  // 10 kg -> 22.0462 lb
  const aKg = FC.alignValues(FC.CONVERSIONS.KG.value, 10);
  approx(FC.innerValueAt(FC.CONVERSIONS.LB.value, aKg), 22.0462, 1e-3, '10 kg = 22.0462 lb');
});

test('calculator side: hours:minutes scale aligns 1:00 with 60 and 2:00 with 12', () => {
  const h1 = FC.HOURS_SCALE.find(h => h.label === '1:00');
  const h2 = FC.HOURS_SCALE.find(h => h.label === '2:00');
  const h130 = FC.HOURS_SCALE.find(h => h.label === '1:30');
  assert.ok(h1 && h2 && h130);
  approx(FC.valueToAngle(h1.minutes), FC.valueToAngle(60), 1e-9);
  approx(FC.valueToAngle(h130.minutes), FC.valueToAngle(90), 1e-9);
  approx(FC.valueToAngle(h2.minutes), FC.valueToAngle(12), 1e-9);
});

test('wind side: crosswind, headwind, tailwind and oblique wind give exact groundspeed and drift', () => {
  // 1. Direct crosswind: TAS 85 kt, Heading 360°, Wind 270°/20 kt -> GS = sqrt(85^2+20^2) = 87.32 kt, Drift = +13.24° R
  const mCross = FC.windDownMark(270, 20);
  const rCross = FC.readWindGridUnderMark(mCross, 360, 85);
  approx(rCross.groundspeedKt, Math.hypot(85, 20), 1e-4, 'crosswind GS');
  approx(rCross.driftDeg, Math.atan2(20, 85) * 180 / Math.PI, 1e-4, 'crosswind drift (starboard +)');

  // 2. Pure headwind: TAS 85 kt, Heading 360°, Wind 360°/20 kt -> GS = 65 kt, Drift = 0°
  const mHead = FC.windDownMark(360, 20);
  const rHead = FC.readWindGridUnderMark(mHead, 360, 85);
  approx(rHead.groundspeedKt, 65, 1e-4, 'headwind GS');
  approx(rHead.driftDeg, 0, 1e-4, 'headwind drift');

  // 3. Pure tailwind: TAS 85 kt, Heading 360°, Wind 180°/20 kt -> GS = 105 kt, Drift = 0°
  const mTail = FC.windDownMark(180, 20);
  const rTail = FC.readWindGridUnderMark(mTail, 360, 85);
  approx(rTail.groundspeedKt, 105, 1e-4, 'tailwind GS');
  approx(rTail.driftDeg, 0, 1e-4, 'tailwind drift');

  // 4. Oblique wind: TAS 80 kt, Heading 090° (East), Wind 045°/15 kt (from NE -> blowing SW)
  // Relative to heading 090°: headwind = 15*cos(45°), port-to-starboard crosswind = +15*sin(45°) (blowing right/south of track)
  const mObl = FC.windDownMark(45, 15);
  const rObl = FC.readWindGridUnderMark(mObl, 90, 80);
  const hw = 15 * Math.SQRT1_2;
  const cw = 15 * Math.SQRT1_2;
  approx(rObl.groundspeedKt, Math.hypot(80 - hw, cw), 1e-4, 'oblique GS');
  approx(rObl.driftDeg, Math.atan2(cw, 80 - hw) * 180 / Math.PI, 1e-4, 'oblique drift (+ right/starboard)');

  // 5. Clamping to microlight range 40..160 kt
  assert.equal(FC.clampWindGridKt(10), 40);
  assert.equal(FC.clampWindGridKt(250), 160);
  assert.equal(FC.clampWindGridKt(95), 95);
});

test('Study Extra learning aids tiles are ordered alphabetically with 1:500,000 chart first', () => {
  const src = fs.readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const m = src.match(/const aids = \[([\s\S]*?)\]\.sort/);
  assert.ok(m, 'aids array with .sort found in js/app.js');
  const goMatches = [...m[1].matchAll(/go:\s*'([^']+)'/g)].map(x => x[1]);
  assert.deepEqual(goMatches, [
    'chart',
    'glossary',
    'law-currency',
    'met-daily',
    'flashcards',
    'computer',
    'crp-drills',
    'frtol-drills',
    'signs'
  ]);
});
