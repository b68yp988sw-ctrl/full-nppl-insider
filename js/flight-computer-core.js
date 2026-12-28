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
  const LB_PER_KG = 2.20462262185;
  const CONVERSIONS = Object.freeze({
    // Real CRP-1 indices. KM, metres and litres share the index at 10.
    // The 66 / 76 / 122 figures in the booklet are example readings, not index positions.
    NM:      { id: 'NM',      label: 'NAUT.M',  group: 'dist', value: 100 / 1.852,                 color: '#1d4ed8' },
    SM:      { id: 'SM',      label: 'STAT.M',  group: 'dist', value: 100 / 1.609344,              color: '#1d4ed8' },
    KM:      { id: 'KM',      label: 'KM',      group: 'dist', value: 10.0,                        color: '#1d4ed8' },
    YARDS:   { id: 'YARDS',   label: 'YARDS',   group: 'dist', value: 10 / 0.9144,                 color: '#1d4ed8' },
    FEET:    { id: 'FEET',    label: 'FEET',    group: 'dist', value: 10 / 0.3048,                 color: '#1d4ed8' },
    IMP_GAL: { id: 'IMP_GAL', label: 'IMP',     group: 'vol',  value: 100 / 4.54609,               color: '#0f766e' },
    US_GAL:  { id: 'US_GAL',  label: 'US',      group: 'vol',  value: 100 / 3.785411784,           color: '#0f766e' },
    LITRES:  { id: 'LITRES',  label: 'L',       group: 'vol',  value: 10.0,                        color: '#0f766e' },
    // KGS index at 80; LBS index at 80 * lb/kg / 10 = 17.637 (verified on the CRP-1 photo).
    KG:      { id: 'KG',      label: 'KGS',     group: 'mass', value: 80.0,                        color: '#b45309' },
    LB:      { id: 'LB',      label: 'LBS',     group: 'mass', value: 80 * LB_PER_KG / 10,         color: '#b45309' }
  });

  /**
   * Specific-gravity scales on the outer rim.
   * Sp.G-Kgs sits by the KGS index: scale value = 100 * SG (0.72 at 72).
   * Sp.G-Lbs sits by the LBS index: scale value = 22.046226 * SG (0.72 at 15.873).
   * Both cover about SG 0.70 to 0.90.
   * Volume-to-weight: set the volume on the inner scale against IMP GAL;
   * read the weight on the inner scale opposite the SG mark.
   */
  const SPG_MIN = 0.70;
  const SPG_MAX = 0.90;
  function spgKgsValue(sg) { return 100 * sg; }
  function spgLbsValue(sg) { return 22.046226 * sg; }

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


  /* ---------------- ISA AIRSPEED (CAS -> TAS) CORRECTION WINDOW ---------------- */

  /** Standard ISA pressure ratio P/P0 at pressure altitude altFt (troposphere, 0..36,000 ft). */
  function isaPressureRatio(altFt) {
    const h = Math.max(-2000, Math.min(36000, altFt));
    return Math.pow(1 - 6.8755856e-6 * h, 5.25588);
  }

  /** True Airspeed / Calibrated Airspeed multiplier sqrt(rho0 / rho) for pressure altitude & OAT (°C). */
  function tasFactor(altFt, tempC) {
    const pRatio = isaPressureRatio(altFt);
    const tRatio = (tempC + 273.15) / 288.15;
    return Math.sqrt(tRatio / pRatio);
  }

  /** Angular position (deg CW from 12 o'clock) of Pressure Altitude on the fixed plate behind the AIR SPEED window. */
  function airspeedAltAngle(altFt) {
    return 180 * Math.log10(1 / isaPressureRatio(altFt));
  }

  /** Angular position (deg CW from 12 o'clock) of Air Temp °C on the rotating inner disc along the AIR SPEED window. */
  function airspeedTempAngle(tempC) {
    return -180 * Math.log10((tempC + 273.15) / 288.15);
  }

  /** Disc rotation angle that aligns tempC on the inner disc with altFt on the fixed plate in the AIR SPEED window. */
  function alignAirspeedWindow(altFt, tempC) {
    return normDeg(airspeedAltAngle(altFt) - airspeedTempAngle(tempC));
  }

  /* ---------------- ISA ALTITUDE & DENSITY ALTITUDE WINDOWS ---------------- */

  /** ISA temperature in kelvin at pressure altitude altFt (troposphere lapse 1.9812 K / 1000 ft). */
  function isaTempK(altFt) {
    return 288.15 - 0.0019812 * altFt;
  }

  /** ISA density ratio sigma = rho/rho0 at altitude altFt. */
  function isaDensityRatio(altFt) {
    const t = isaTempK(altFt);
    return isaPressureRatio(altFt) * (288.15 / t);
  }

  /** Density ratio at a pressure altitude and outside air temperature. */
  function densityRatio(altFt, tempC) {
    return isaPressureRatio(altFt) * (288.15 / (tempC + 273.15));
  }

  /**
   * Density altitude (ft): the ISA altitude whose density ratio equals the
   * density ratio at the given pressure altitude and air temperature.
   */
  function densityAltitudeFt(pressureAltFt, tempC) {
    const sigma = densityRatio(pressureAltFt, tempC);
    let lo = -8000, hi = 45000;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (isaDensityRatio(mid) > sigma) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * True / indicated altitude ratio = actual temperature K / ISA temperature K
   * at that pressure altitude.
   */
  function trueAltitudeRatio(pressureAltFt, tempC) {
    return (tempC + 273.15) / isaTempK(pressureAltFt);
  }

  // Left ALTITUDE window. Air Temp °C is on the rotating disc (outer edge of the
  // window); Pressure Altitude is on the fixed plate seen through the cutout.
  // Offset places the usable scale on the left of the disc, matching the real CRP-1.
  const ALTITUDE_WINDOW_OFFSET = 276;

  function altitudeTempAngle(tempC) {
    return ALTITUDE_WINDOW_OFFSET - 360 * Math.log10((tempC + 273.15) / 288.15);
  }

  function altitudePressAngle(altFt) {
    return ALTITUDE_WINDOW_OFFSET - 360 * Math.log10(isaTempK(altFt) / 288.15);
  }

  /** Disc rotation that sets tempC against pressure altitude in the ALTITUDE window. */
  function alignAltitudeWindow(pressureAltFt, tempC) {
    return normDeg(altitudePressAngle(pressureAltFt) - altitudeTempAngle(tempC));
  }

  // Right DENSITY ALTITUDE window. The index is on the rotating window;
  // the thousands-of-feet scale is on the fixed plate behind it.
  const DENSITY_ALT_INDEX_ANGLE = 90;

  function densityAltitudeAngle(daFt) {
    return DENSITY_ALT_INDEX_ANGLE - 180 * Math.log10(isaDensityRatio(daFt));
  }

  /**
   * After the AIR SPEED window is set (pressure altitude against air temperature),
   * the density-altitude index sits on densityAltitudeAngle(DA).
   */
  function densityAltitudeIndexAngle(pressureAltFt, tempC) {
    return normDeg(DENSITY_ALT_INDEX_ANGLE + alignAirspeedWindow(pressureAltFt, tempC));
  }

  /* ---------------- WIND SIDE GEOMETRY ---------------- */
  // Speed-arc travel used by the wind triangle stays 40..160, default 90.
  // The slide can go further down (smaller windGridKt) so the lower square
  // grid can be brought under the centre dot for head/cross-wind components.
  const WIND_MIN_KT = -40;
  const WIND_ARC_MIN_KT = 40;
  const WIND_MAX_KT = 160;
  const WIND_DEFAULT_KT = 90;
  const WIND_MAX_MARK_KT = 50;
  // Card-y of the square-grid zero, in knots, measured downward from the
  // speed-arc centre. The lowest speed arc (30 kt) meets the centre line at
  // card-y = -30 kt, so the square zero sits there and the blank gap closes.
  const SQUARE_ZERO_KT = -30;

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
   * Square-grid speed under the centre dot.
   * windGridKt is the signed slide position:
   *   - over the speed arcs (windGridKt >= 30), it is the arc speed under the grommet;
   *   - over the square grid, square speed = SQUARE_ZERO_KT * -1 - windGridKt
   *     = 30 - windGridKt, because the square zero is at card-y = -30 kt.
   * Returns null when the grommet is not over the squared pattern.
   */
  function squareSpeedUnderGrommet(windGridKt) {
    const sq = -SQUARE_ZERO_KT - windGridKt;
    if (sq < -0.05) return null;
    return sq;
  }

  /** Slide position that puts square-grid speed sqKt under the centre dot. */
  function windGridKtForSquareSpeed(sqKt) {
    return -SQUARE_ZERO_KT - sqKt;
  }

  /**
   * Read the sliding grid speed (groundspeed) and drift angle directly under a wind mark.
   * - mark: { xKt, yKt } in disc-local knot coordinates
   * - compassHeadingDeg: heading currently under the True Index (deg)
   * - windGridKt: signed slide position. Over the speed arcs this is the speed
   *   under the grommet (kt, e.g. TAS). Smaller / negative values move the
   *   lower square grid under the grommet; see squareSpeedUnderGrommet.
   *   This function is the wind-triangle reading and is unchanged for the
   *   speed-arc range (windGridKt >= 40).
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
    LB_PER_KG,
    SPG_MIN,
    SPG_MAX,
    spgKgsValue,
    spgLbsValue,
    HOURS_SCALE,
    isaPressureRatio,
    tasFactor,
    airspeedAltAngle,
    airspeedTempAngle,
    alignAirspeedWindow,
    isaTempK,
    isaDensityRatio,
    densityRatio,
    densityAltitudeFt,
    trueAltitudeRatio,
    altitudeTempAngle,
    altitudePressAngle,
    alignAltitudeWindow,
    densityAltitudeAngle,
    densityAltitudeIndexAngle,
    ALTITUDE_WINDOW_OFFSET,
    DENSITY_ALT_INDEX_ANGLE,
    WIND_MIN_KT,
    WIND_ARC_MIN_KT,
    WIND_MAX_KT,
    SQUARE_ZERO_KT,
    squareSpeedUnderGrommet,
    windGridKtForSquareSpeed,
    WIND_DEFAULT_KT,
    WIND_MAX_MARK_KT,
    clampWindGridKt,
    screenKtToDiscKt,
    discKtToScreenKt,
    windDownMark,
    readWindGridUnderMark
  };
});
