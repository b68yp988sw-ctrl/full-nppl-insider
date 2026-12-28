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

  // 5. Slide range reaches the square grid (down to -40) and stops at 160
  assert.equal(FC.clampWindGridKt(10), 10);
  assert.equal(FC.clampWindGridKt(-80), -40);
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

test('calculator side: AIR SPEED window aligns Pressure Alt & Air Temp °C to read exact TAS opposite CAS', () => {
  // Sea level (0 ft), ISA +15°C -> TAS = CAS (factor = 1.0)
  const a0 = FC.alignAirspeedWindow(0, 15);
  approx(FC.outerValueAt(85, a0), 85, 1e-4, '0 ft +15C: 85 CAS = 85 TAS');

  // 5,000 ft, +15°C -> TAS factor = 1.09627, so 80 kt CAS -> 87.70 kt TAS
  const a5 = FC.alignAirspeedWindow(5000, 15);
  const expectedTas = 80 * FC.tasFactor(5000, 15);
  approx(FC.outerValueAt(80, a5), expectedTas, 1e-3, '5000 ft +15C: 80 CAS -> ~87.7 TAS');
});

test('calculator side: ALTITUDE window sets true altitude from temperature ratio', () => {
  // Booklet example: pressure altitude 18,000 ft, corrected temperature -5°C,
  // indicated altitude 17,400 ft, true altitude about 18,500 ft.
  const disc = FC.alignAltitudeWindow(18000, -5);
  const ratio = FC.trueAltitudeRatio(18000, -5);
  approx(ratio, ( -5 + 273.15) / FC.isaTempK(18000), 1e-9);
  const indicated = 17.4;
  const outer = FC.outerValueAt(indicated, disc);
  approx(outer / indicated, ratio, 1e-6, 'outer/inner = T/Tisa');
  approx(outer * 1000, 18479, 30, 'true altitude near 18,500 ft');

  // ISA temperature at the pressure altitude leaves the scales aligned.
  const isaC = FC.isaTempK(8000) - 273.15;
  const discIsa = FC.alignAltitudeWindow(8000, isaC);
  approx(FC.angleDelta(0, discIsa), 0, 1e-6, 'ISA setting does not rotate the disc');
  approx(FC.outerValueAt(80, discIsa), 80, 1e-6);
});

test('calculator side: DENSITY ALTITUDE index reads density altitude after AIR SPEED setting', () => {
  // Booklet example: pressure altitude 18,000 ft, corrected temperature -5°C,
  // density altitude about 20,000 ft.
  const da = FC.densityAltitudeFt(18000, -5);
  approx(da, 20000, 400, 'booklet density altitude');
  const index = FC.densityAltitudeIndexAngle(18000, -5);
  const scale = FC.normDeg(FC.densityAltitudeAngle(da));
  approx(FC.angleDelta(scale, index), 0, 0.05, 'index lands on the density altitude');

  // Sea level ISA: density altitude 0, index at its zero.
  approx(FC.densityAltitudeFt(0, 15), 0, 1, 'ISA sea level DA');
  approx(FC.angleDelta(FC.densityAltitudeAngle(0), FC.densityAltitudeIndexAngle(0, 15)), 0, 0.05);

  // Warm day raises density altitude above pressure altitude.
  const warm = FC.densityAltitudeFt(5500, 35);
  assert.ok(warm > 5500 + 1500, 'warm density altitude ' + warm);
  approx(FC.angleDelta(FC.normDeg(FC.densityAltitudeAngle(warm)), FC.densityAltitudeIndexAngle(5500, 35)), 0, 0.05);
});

function decadeOf(v) {
  let x = v;
  while (x >= 100) x /= 10;
  while (x > 0 && x < 10) x *= 10;
  return x;
}

test('conversion indices match the real CRP-1 positions', () => {
  approx(FC.CONVERSIONS.KM.value, 10, 1e-9);
  approx(FC.CONVERSIONS.LITRES.value, 10, 1e-9);
  approx(FC.CONVERSIONS.YARDS.value, 10 / 0.9144, 1e-6);
  approx(FC.CONVERSIONS.FEET.value, 10 / 0.3048, 1e-6);
  approx(FC.CONVERSIONS.NM.value, 100 / 1.852, 1e-6);
  approx(FC.CONVERSIONS.SM.value, 100 / 1.609344, 1e-6);
  approx(FC.CONVERSIONS.IMP_GAL.value, 100 / 4.54609, 1e-6);
  approx(FC.CONVERSIONS.US_GAL.value, 100 / 3.785411784, 1e-6);
  approx(FC.CONVERSIONS.KG.value, 80, 1e-9);
  approx(FC.CONVERSIONS.LB.value, 80 * 2.20462262185 / 10, 1e-6);
  approx(FC.spgKgsValue(0.72), 72, 1e-9);
  approx(FC.spgLbsValue(0.72), 15.873, 1e-3);
  const ui = fs.readFileSync(new URL('../js/flight-computer-ui.js', import.meta.url), 'utf8');
  assert.ok(ui.includes("label: 'KM-M-LTR'"), '10 mark labelled KM-M-LTR');
  assert.ok(!ui.includes('LTR·LB'), 'old LTR·LB label removed');
  assert.ok(ui.includes('Sp.G-Lbs') && ui.includes('Sp.G-Kgs'), 'both Sp.G scales drawn');
  assert.ok(ui.includes('>CAS<'), 'CAS label on inner scale');
});

test('booklet conversions: 66 NM = 76 SM = 122 km; 1920 m = 2100 yd = 6300 ft; 500 lb = 227 kg', () => {
  const aNm = FC.alignValues(FC.CONVERSIONS.NM.value, 66);
  approx(decadeOf(FC.innerValueAt(FC.CONVERSIONS.SM.value, aNm)), decadeOf(76), 0.15, '66 NM -> 76 SM');
  approx(decadeOf(FC.innerValueAt(FC.CONVERSIONS.KM.value, aNm)), decadeOf(122), 0.15, '66 NM -> 122 km');

  const aM = FC.alignValues(FC.CONVERSIONS.KM.value, 19.20);
  approx(decadeOf(FC.innerValueAt(FC.CONVERSIONS.YARDS.value, aM)), decadeOf(2100), 0.2, '1920 m -> 2100 yd');
  approx(decadeOf(FC.innerValueAt(FC.CONVERSIONS.FEET.value, aM)), decadeOf(6300), 0.3, '1920 m -> 6300 ft');

  const aLb = FC.alignValues(FC.CONVERSIONS.LB.value, 50);
  approx(decadeOf(FC.innerValueAt(FC.CONVERSIONS.KG.value, aLb)), decadeOf(227), 0.4, '500 lb -> 227 kg');
});

test('booklet fuel weight: 110 imp gal at SG 0.72 is about 794 lb and 360 kg', () => {
  const a = FC.alignValues(FC.CONVERSIONS.IMP_GAL.value, 110);
  const lb = FC.innerValueAt(FC.spgLbsValue(0.72), a);
  const kg = FC.innerValueAt(FC.spgKgsValue(0.72), a);
  approx(decadeOf(lb) * 10, 794, 3, '794 lb');
  approx(decadeOf(kg) * 10, 360, 2, '360 kg');
});

test('square grid slide can put square speeds under the centre dot', () => {
  const slide20 = FC.windGridKtForSquareSpeed(20);
  approx(FC.squareSpeedUnderGrommet(slide20), 20, 1e-9);
  assert.ok(slide20 >= FC.WIND_MIN_KT, 'slide range includes square speed 20');
  assert.equal(FC.clampWindGridKt(slide20), slide20);
  assert.equal(FC.squareSpeedUnderGrommet(90), null);

  // Booklet para 27: wind 210/20, runway 26. Mark zero, then runway under INDEX.
  // Components are the offsets of the displaced mark from the centre dot.
  const slide = FC.windGridKtForSquareSpeed(20);
  // Square zero is 20 kt above the grommet when square speed 20 is under the centre dot.
  const zeroScreenY = slide + FC.SQUARE_ZERO_KT;
  approx(zeroScreenY, -20, 1e-9);
  const mark = FC.screenKtToDiscKt(0, zeroScreenY, 210);
  const seen = FC.discKtToScreenKt(mark.xKt, mark.yKt, 260);
  const cross = Math.abs(seen.sx);
  const head = Math.abs(seen.sy);
  approx(head, 20 * Math.cos(50 * Math.PI / 180), 0.05, 'head component ~14');
  approx(cross, 20 * Math.sin(50 * Math.PI / 180), 0.05, 'cross component ~16');
  approx(head, 14, 1.3);
  approx(cross, 16, 1.0);
});
