/* UK CRP-1 style circular flight computer — pure maths & geometry core.
 * Loaded in the browser as window.FlightComputerCore and importable in Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.FlightComputerCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;

  /** Normalise an angle in degrees to [0, 360). */
  function normDeg(deg) {
    let a = deg % 360;
    if (a < 0) a += 360;
    return a === 360 ? 0 : a;
  }

  /** Signed shortest angular difference (to - from) in (-180, 180]. */
  function angleDelta(fromDeg, toDeg) {
    let d = (toDeg - fromDeg) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
  }

  /**
   * Logarithmic scale position in degrees clockwise from 12 o'clock (0 deg)
   * for any positive value v (single decade [10, 100) wraps 360 deg).
   */
  function valueToAngle(v) {
    if (!(v > 0)) return 0;
    const lg = Math.log10(v);
    const frac = lg - Math.floor(lg);
    return normDeg(frac * 360);
  }

  /**
   * Inverse of valueToAngle: returns value in [10, 100) for a scale angle in degrees.
   */
  function angleToValue(deg) {
    const frac = normDeg(deg) / 360;
    return Math.pow(10, 1 + frac);
  }

  /**
   * Given inner disc clockwise rotation discAngleDeg:
   * - innerValueAt(outerVal, discAngleDeg): inner scale value (in [10, 100)) opposite outerVal.
   * - outerValueAt(innerVal, discAngleDeg): outer scale value (in [10, 100)) opposite innerVal.
   */
  function innerValueAt(outerVal, discAngleDeg) {
    const outerA = valueToAngle(outerVal);
    const innerA = normDeg(outerA - discAngleDeg);
    return angleToValue(innerA);
  }

  function outerValueAt(innerVal, discAngleDeg) {
    const innerA = valueToAngle(innerVal);
    const outerA = normDeg(innerA + discAngleDeg);
    return angleToValue(outerA);
  }

  /**
   * Disc angle needed to align innerVal with outerVal.
   * Example: alignSpeedIndex(80) -> aligns 60 index on inner scale with 80 on outer scale.
   */
  function alignValues(outerVal, innerVal) {
    return normDeg(valueToAngle(outerVal) - valueToAngle(innerVal));
  }

  function alignSpeedIndex(speed) {
    return alignValues(speed, 60);
  }

  /**
   * Standard CRP-1 outer-scale conversion marks.
   * Exact international definitions:
   *   1 NM      = 1.852 km = 1.150779448 SM (1609.344 m)
   *   1 Imp Gal = 4.54609 L = 1.2009499255 US Gal
   *   1 US Gal  = 3.785411784 L
   *   1 kg      = 2.20462262185 lb
   *
   * Putting value x on the inner scale opposite mark M1 lets you read the converted
   * value y = x * (M2 / M1) on the inner scale opposite mark M2.
   */
  const CONVERSIONS = Object.freeze({
    NM:      { id: 'NM',      label: 'NM',      group: 'dist', value: 66.0,                        color: '#1d4ed8' },
    SM:      { id: 'SM',      label: 'SM',      group: 'dist', value: 66.0 * (1852 / 1609.344),    color: '#1d4ed8' },
    KM:      { id: 'KM',      label: 'KM',      group: 'dist', value: (66.0 * 1.852) / 10,         color: '#1d4ed8' },
    IMP_GAL: { id: 'IMP_GAL', label: 'IMP',     group: 'vol',  value: 100 / 4.54609,               color: '#0f766e' },
    US_GAL:  { id: 'US_GAL',  label: 'US',      group: 'vol',  value: 100 / 3.785411784,           color: '#0f766e' },
    LITRES:  { id: 'LITRES',  label: 'L',       group: 'vol',  value: 10.0,                        color: '#0f766e' },
    KG:      { id: 'KG',      label: 'KG',      group: 'mass', value: 100 / 2.20462262185,         color: '#b45309' },
    LB:      { id: 'LB',      label: 'LB',      group: 'mass', value: 10.0,                        color: '#b45309' }
  });

  /**
   * Hours:Minutes labels printed on the inner disc inside the minutes scale.
   * Each entry sits at the exact angular position of (hours*60 + mins) wrapped to [10, 100).
   */
  const HOURS_SCALE = Object.freeze([
    { label: '1:00', minutes: 60 },
    { label: '1:10', minutes: 70 },
    { label: '1:20', minutes: 80 },
    { label: '1:30', minutes: 90 },
    { label: '1:40', minutes: 100 },
    { label: '2:00', minutes: 120 },
    { label: '2:30', minutes: 150 },
    { label: '3:00', minutes: 180 },
    { label: '3:30', minutes: 210 },
    { label: '4:00', minutes: 240 },
    { label: '5:00', minutes: 300 },
    { label: '6:00', minutes: 360 },
    { label: '7:00', minutes: 420 },
    { label: '8:00', minutes: 480 },
    { label: '9:00', minutes: 540 }
  ]);

  /* ---------------- WIND SIDE GEOMETRY ---------------- */
  const WIND_MIN_KT = 40;
  const WIND_MAX_KT = 160;
  const WIND_DEFAULT_KT = 90;
  const WIND_MAX_MARK_KT = 50;

  function clampWindGridKt(kt) {
    if (!Number.isFinite(kt)) return WIND_DEFAULT_KT;
    return Math.max(WIND_MIN_KT, Math.min(WIND_MAX_KT, kt));
  }

  /**
   * Convert a screen-relative knot offset (sx, sy) from the grommet (+x right, +y down)
   * into disc-local knot coordinates (xKt, yKt) fixed to the rotating compass rose,
   * given compassHeadingDeg (the bearing currently under the True Index at 12 o'clock).
   *
   * Because the compass rose is rotated by -compassHeadingDeg on screen, rotating screen
   * coordinates by +compassHeadingDeg yields disc-local coordinates where:
   *   +xKt = East (090), +yKt = South (180), -yKt = North (000), -xKt = West (270).
   */
  function screenKtToDiscKt(sx, sy, compassHeadingDeg) {
    const r = normDeg(compassHeadingDeg) * DEG;
    const c = Math.cos(r), s = Math.sin(r);
    return {
      xKt: sx * c - sy * s,
      yKt: sx * s + sy * c
    };
  }

  /**
   * Inverse: disc-local knot coordinates (xKt, yKt) -> screen-relative knot offset (sx, sy)
   * from the grommet for a given compassHeadingDeg under the True Index.
   */
  function discKtToScreenKt(xKt, yKt, compassHeadingDeg) {
    const r = -normDeg(compassHeadingDeg) * DEG;
    const c = Math.cos(r), s = Math.sin(r);
    return {
      sx: xKt * c - yKt * s,
      sy: xKt * s + yKt * c
    };
  }

  /**
   * Place a wind mark using the standard wind-down method:
   * With windFromDeg set under the True Index, the pilot marks windSpeedKt BELOW the grommet
   * (screen offset sx = 0, sy = +windSpeedKt).
   */
  function windDownMark(windFromDeg, windSpeedKt) {
    return screenKtToDiscKt(0, windSpeedKt, windFromDeg);
  }

  /**
   * Read the sliding grid speed (groundspeed) and drift angle directly under a wind mark.
   * - mark: { xKt, yKt } in disc-local knot coordinates
   * - compassHeadingDeg: heading currently under the True Index (deg)
   * - windGridKt: speed currently under the grommet (kt, e.g. TAS)
   *
   * Returns { groundspeedKt, driftDeg, sx, sy }
   * where driftDeg > 0 is Starboard (Right) drift and driftDeg < 0 is Port (Left) drift.
   */
  function readWindGridUnderMark(mark, compassHeadingDeg, windGridKt) {
    const { sx, sy } = discKtToScreenKt(mark.xKt, mark.yKt, compassHeadingDeg);
    const dx = sx;
    const dy = windGridKt - sy;
    const groundspeedKt = Math.hypot(dx, dy);
    const driftDeg = Math.atan2(dx, dy) * RAD;
    return { groundspeedKt, driftDeg, sx, sy };
  }

  return {
    DEG,
    RAD,
    normDeg,
    angleDelta,
    valueToAngle,
    angleToValue,
    innerValueAt,
    outerValueAt,
    alignValues,
    alignSpeedIndex,
    CONVERSIONS,
    HOURS_SCALE,
    WIND_MIN_KT,
    WIND_MAX_KT,
    WIND_DEFAULT_KT,
    WIND_MAX_MARK_KT,
    clampWindGridKt,
    screenKtToDiscKt,
    discKtToScreenKt,
    windDownMark,
    readWindGridUnderMark
  };
});
