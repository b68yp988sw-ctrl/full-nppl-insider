/* Navigation maths for the UK route chart (v52, 4 Dec 2026). No DOM; also used by tests/nav-calc.test.mjs.
 *  - Geodesic distance and initial true bearing on the WGS84 ellipsoid (Vincenty 1975 inverse/direct, with a
 *    spherical fallback only if the iteration ever fails to converge, which cannot happen for UK legs).
 *  - Magnetic variation from the World Magnetic Model 2025 (WMM2025, NOAA NCEI / British Geological Survey,
 *    public domain), valid 2025.0 to 2030.0, at each position and date. East variation is positive.
 *  - Wind triangle: wind FROM degrees true, true airspeed (TAS) -> wind correction angle, heading, groundspeed.
 * TRAINING AID ONLY, NOT FOR PRIMARY NAVIGATION. */
(function (root) {
  'use strict';
  var D2R = Math.PI / 180, R2D = 180 / Math.PI;
  var A = 6378137, F = 1 / 298.257223563, B = A * (1 - F);
  var NM = 1852;
  function norm360(d) { d = d % 360; return d < 0 ? d + 360 : d; }
  function norm180(d) { d = norm360(d); return d > 180 ? d - 360 : d; }

  /* ---------- Vincenty inverse: metres and initial / final azimuth (degrees true) ---------- */
  function inverse(lat1, lon1, lat2, lon2) {
    var L = (lon2 - lon1) * D2R;
    var U1 = Math.atan((1 - F) * Math.tan(lat1 * D2R)), U2 = Math.atan((1 - F) * Math.tan(lat2 * D2R));
    var sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    var lam = L, lamP, it = 0, sS, cS, sig, sA, c2A, c2Sm, C;
    do {
      var sl = Math.sin(lam), cl = Math.cos(lam);
      sS = Math.sqrt((cU2 * sl) * (cU2 * sl) + (cU1 * sU2 - sU1 * cU2 * cl) * (cU1 * sU2 - sU1 * cU2 * cl));
      if (sS === 0) return { m: 0, azi1: 0, azi2: 0, ok: true };
      cS = sU1 * sU2 + cU1 * cU2 * cl;
      sig = Math.atan2(sS, cS);
      sA = cU1 * cU2 * sl / sS;
      c2A = 1 - sA * sA;
      c2Sm = c2A !== 0 ? cS - 2 * sU1 * sU2 / c2A : 0;
      C = F / 16 * c2A * (4 + F * (4 - 3 * c2A));
      lamP = lam;
      lam = L + (1 - C) * F * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
    } while (Math.abs(lam - lamP) > 1e-12 && ++it < 200);
    if (it >= 200) return sphericalInverse(lat1, lon1, lat2, lon2);
    var u2 = c2A * (A * A - B * B) / (B * B);
    var Ak = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    var Bk = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    var dS = Bk * sS * (c2Sm + Bk / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - Bk / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
    var s = B * Ak * (sig - dS);
    var sl2 = Math.sin(lam), cl2 = Math.cos(lam);
    var a1 = Math.atan2(cU2 * sl2, cU1 * sU2 - sU1 * cU2 * cl2);
    var a2 = Math.atan2(cU1 * sl2, -sU1 * cU2 + cU1 * sU2 * cl2);
    return { m: s, azi1: norm360(a1 * R2D), azi2: norm360(a2 * R2D), ok: true };
  }
  function sphericalInverse(lat1, lon1, lat2, lon2) {
    var R = 6371008.8, p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
    var x = Math.sin((p2 - p1) / 2) * Math.sin((p2 - p1) / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    var y = Math.sin(dl) * Math.cos(p2), z = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return { m: 2 * R * Math.asin(Math.min(1, Math.sqrt(x))), azi1: norm360(Math.atan2(y, z) * R2D), azi2: NaN, ok: false };
  }
  /* ---------- Vincenty direct: point at distance (metres) along initial azimuth ---------- */
  function direct(lat1, lon1, azi, m) {
    var a1 = azi * D2R, sa1 = Math.sin(a1), ca1 = Math.cos(a1);
    var tU1 = (1 - F) * Math.tan(lat1 * D2R), cU1 = 1 / Math.sqrt(1 + tU1 * tU1), sU1 = tU1 * cU1;
    var s1 = Math.atan2(tU1, ca1), sA = cU1 * sa1, c2A = 1 - sA * sA;
    var u2 = c2A * (A * A - B * B) / (B * B);
    var Ak = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    var Bk = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    var sig = m / (B * Ak), sigP, it = 0, c2Sm, sS, cS;
    do {
      c2Sm = Math.cos(2 * s1 + sig); sS = Math.sin(sig); cS = Math.cos(sig);
      var dS = Bk * sS * (c2Sm + Bk / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - Bk / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
      sigP = sig; sig = m / (B * Ak) + dS;
    } while (Math.abs(sig - sigP) > 1e-12 && ++it < 200);
    c2Sm = Math.cos(2 * s1 + sig); sS = Math.sin(sig); cS = Math.cos(sig);
    var x = sU1 * sS - cU1 * cS * ca1;
    var lat2 = Math.atan2(sU1 * cS + cU1 * sS * ca1, (1 - F) * Math.sqrt(sA * sA + x * x));
    var lam = Math.atan2(sS * sa1, cU1 * cS - sU1 * sS * ca1);
    var C = F / 16 * c2A * (4 + F * (4 - 3 * c2A));
    var L = lam - (1 - C) * F * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
    return { lat: lat2 * R2D, lon: norm180(lon1 + L * R2D) };
  }
  function distNm(a, b) { return inverse(a.lat, a.lon, b.lat, b.lon).m / NM; }
  function trackDeg(a, b) { return inverse(a.lat, a.lon, b.lat, b.lon).azi1; }
  /* Point a fraction f of the way along the geodesic a -> b. */
  function along(a, b, f) {
    var g = inverse(a.lat, a.lon, b.lat, b.lon);
    if (!g.m) return { lat: a.lat, lon: a.lon };
    return direct(a.lat, a.lon, g.azi1, g.m * f);
  }

  /* ---------- World Magnetic Model 2025 ---------- */
  /* [n, m, g, h, g_dot, h_dot] in nT and nT/year, epoch 2025.0 (NOAA NCEI WMM.COF, public domain) */
  var WMM_EPOCH = 2025.0, WMM_END = 2030.0, WMM_NAME = 'WMM2025';
  var WMM = [[1,0,-29351.8,0.0,12.0,0.0],[1,1,-1410.8,4545.4,9.7,-21.5],[2,0,-2556.6,0.0,-11.6,0.0],[2,1,2951.1,-3133.6,-5.2,-27.7],[2,2,1649.3,-815.1,-8.0,-12.1],[3,0,1361.0,0.0,-1.3,0.0],[3,1,-2404.1,-56.6,-4.2,4.0],[3,2,1243.8,237.5,0.4,-0.3],[3,3,453.6,-549.5,-15.6,-4.1],[4,0,895.0,0.0,-1.6,0.0],[4,1,799.5,278.6,-2.4,-1.1],[4,2,55.7,-133.9,-6.0,4.1],[4,3,-281.1,212.0,5.6,1.6],[4,4,12.1,-375.6,-7.0,-4.4],[5,0,-233.2,0.0,0.6,0.0],[5,1,368.9,45.4,1.4,-0.5],[5,2,187.2,220.2,0.0,2.2],[5,3,-138.7,-122.9,0.6,0.4],[5,4,-142.0,43.0,2.2,1.7],[5,5,20.9,106.1,0.9,1.9],[6,0,64.4,0.0,-0.2,0.0],[6,1,63.8,-18.4,-0.4,0.3],[6,2,76.9,16.8,0.9,-1.6],[6,3,-115.7,48.8,1.2,-0.4],[6,4,-40.9,-59.8,-0.9,0.9],[6,5,14.9,10.9,0.3,0.7],[6,6,-60.7,72.7,0.9,0.9],[7,0,79.5,0.0,-0.0,0.0],[7,1,-77.0,-48.9,-0.1,0.6],[7,2,-8.8,-14.4,-0.1,0.5],[7,3,59.3,-1.0,0.5,-0.8],[7,4,15.8,23.4,-0.1,0.0],[7,5,2.5,-7.4,-0.8,-1.0],[7,6,-11.1,-25.1,-0.8,0.6],[7,7,14.2,-2.3,0.8,-0.2],[8,0,23.2,0.0,-0.1,0.0],[8,1,10.8,7.1,0.2,-0.2],[8,2,-17.5,-12.6,0.0,0.5],[8,3,2.0,11.4,0.5,-0.4],[8,4,-21.7,-9.7,-0.1,0.4],[8,5,16.9,12.7,0.3,-0.5],[8,6,15.0,0.7,0.2,-0.6],[8,7,-16.8,-5.2,-0.0,0.3],[8,8,0.9,3.9,0.2,0.2],[9,0,4.6,0.0,-0.0,0.0],[9,1,7.8,-24.8,-0.1,-0.3],[9,2,3.0,12.2,0.1,0.3],[9,3,-0.2,8.3,0.3,-0.3],[9,4,-2.5,-3.3,-0.3,0.3],[9,5,-13.1,-5.2,0.0,0.2],[9,6,2.4,7.2,0.3,-0.1],[9,7,8.6,-0.6,-0.1,-0.2],[9,8,-8.7,0.8,0.1,0.4],[9,9,-12.9,10.0,-0.1,0.1],[10,0,-1.3,0.0,0.1,0.0],[10,1,-6.4,3.3,0.0,0.0],[10,2,0.2,0.0,0.1,-0.0],[10,3,2.0,2.4,0.1,-0.2],[10,4,-1.0,5.3,-0.0,0.1],[10,5,-0.6,-9.1,-0.3,-0.1],[10,6,-0.9,0.4,0.0,0.1],[10,7,1.5,-4.2,-0.1,0.0],[10,8,0.9,-3.8,-0.1,-0.1],[10,9,-2.7,0.9,-0.0,0.2],[10,10,-3.9,-9.1,-0.0,-0.0],[11,0,2.9,0.0,0.0,0.0],[11,1,-1.5,0.0,-0.0,-0.0],[11,2,-2.5,2.9,0.0,0.1],[11,3,2.4,-0.6,0.0,-0.0],[11,4,-0.6,0.2,0.0,0.1],[11,5,-0.1,0.5,-0.1,-0.0],[11,6,-0.6,-0.3,0.0,-0.0],[11,7,-0.1,-1.2,-0.0,0.1],[11,8,1.1,-1.7,-0.1,-0.0],[11,9,-1.0,-2.9,-0.1,0.0],[11,10,-0.2,-1.8,-0.1,0.0],[11,11,2.6,-2.3,-0.1,0.0],[12,0,-2.0,0.0,0.0,0.0],[12,1,-0.2,-1.3,0.0,-0.0],[12,2,0.3,0.7,-0.0,0.0],[12,3,1.2,1.0,-0.0,-0.1],[12,4,-1.3,-1.4,-0.0,0.1],[12,5,0.6,-0.0,-0.0,-0.0],[12,6,0.6,0.6,0.1,-0.0],[12,7,0.5,-0.1,-0.0,-0.0],[12,8,-0.1,0.8,0.0,0.0],[12,9,-0.4,0.1,0.0,-0.0],[12,10,-0.2,-1.0,-0.1,-0.0],[12,11,-1.3,0.1,-0.0,0.0],[12,12,-0.7,0.2,-0.1,-0.1]];
  var NMAX = 12;
  var G = [], H = [], GD = [], HD = [];
  for (var n0 = 0; n0 <= NMAX; n0++) { G.push(new Array(NMAX + 1).fill(0)); H.push(new Array(NMAX + 1).fill(0)); GD.push(new Array(NMAX + 1).fill(0)); HD.push(new Array(NMAX + 1).fill(0)); }
  WMM.forEach(function (r) { G[r[0]][r[1]] = r[2]; H[r[0]][r[1]] = r[3]; GD[r[0]][r[1]] = r[4]; HD[r[0]][r[1]] = r[5]; });
  /* Schmidt semi-normalisation factors */
  var SF = [];
  for (var n1 = 0; n1 <= NMAX; n1++) {
    SF.push(new Array(NMAX + 1).fill(0));
    SF[n1][0] = n1 === 0 ? 1 : SF[n1 - 1][0] * (2 * n1 - 1) / n1;
    for (var m1 = 1; m1 <= n1; m1++) SF[n1][m1] = SF[n1][m1 - 1] * Math.sqrt((n1 - m1 + 1) * (m1 === 1 ? 2 : 1) / (n1 + m1));
  }
  function decimalYear(date) {
    var d = date instanceof Date ? date : new Date(date);
    var y = d.getUTCFullYear(), s = Date.UTC(y, 0, 1), e = Date.UTC(y + 1, 0, 1);
    return y + (d.getTime() - s) / (e - s);
  }
  /* lat, lon degrees; altFt feet above mean sea level (treated as height above the ellipsoid, a negligible difference
     for declination); when: Date or decimal year. Returns {dec (deg, east +), inc, h, f, x, y, z, year, valid}. */
  function magnetic(lat, lon, altFt, when) {
    var t = typeof when === 'number' ? when : decimalYear(when || new Date());
    var dt = t - WMM_EPOCH;
    var hKm = (altFt || 0) * 0.3048 / 1000;
    var a = 6378.137, e2 = F * (2 - F), Aref = 6371.2;
    var phi = lat * D2R, lam = lon * D2R;
    var sp = Math.sin(phi), cp = Math.cos(phi);
    var Rc = a / Math.sqrt(1 - e2 * sp * sp);
    var p = (Rc + hKm) * cp, z = (Rc * (1 - e2) + hKm) * sp;
    var r = Math.sqrt(p * p + z * z), phc = Math.asin(z / r);
    var x = Math.sin(phc), s = Math.cos(phc); /* cos(colat), sin(colat) */
    var P = [], dP = [];
    for (var n = 0; n <= NMAX; n++) { P.push(new Array(NMAX + 1).fill(0)); dP.push(new Array(NMAX + 1).fill(0)); }
    P[0][0] = 1;
    for (n = 1; n <= NMAX; n++) {
      for (var m = 0; m <= n; m++) {
        if (n === m) { P[n][m] = s * P[n - 1][m - 1]; dP[n][m] = s * dP[n - 1][m - 1] + x * P[n - 1][m - 1]; }
        else if (n === 1 && m === 0) { P[n][m] = x * P[0][0]; dP[n][m] = x * dP[0][0] - s * P[0][0]; }
        else {
          var k = ((n - 1) * (n - 1) - m * m) / ((2 * n - 1) * (2 * n - 3));
          var p2 = n - 2 >= m ? P[n - 2][m] : 0, d2 = n - 2 >= m ? dP[n - 2][m] : 0;
          P[n][m] = x * P[n - 1][m] - k * p2;
          dP[n][m] = x * dP[n - 1][m] - s * P[n - 1][m] - k * d2;
        }
      }
    }
    var Xp = 0, Yp = 0, Zp = 0;
    for (n = 1; n <= NMAX; n++) {
      var ar = Math.pow(Aref / r, n + 2);
      for (m = 0; m <= n; m++) {
        var g = G[n][m] + dt * GD[n][m], h = H[n][m] + dt * HD[n][m];
        var cm = Math.cos(m * lam), sm = Math.sin(m * lam);
        var Ps = SF[n][m] * P[n][m], dPs = SF[n][m] * dP[n][m];
        Xp += ar * (g * cm + h * sm) * dPs;
        Yp += ar * m * (g * sm - h * cm) * Ps;
        Zp -= ar * (n + 1) * (g * cm + h * sm) * Ps;
      }
    }
    Yp = s !== 0 ? Yp / s : 0;
    var dphi = phc - phi;
    var X = Xp * Math.cos(dphi) - Zp * Math.sin(dphi), Y = Yp, Z = Xp * Math.sin(dphi) + Zp * Math.cos(dphi);
    var Hh = Math.sqrt(X * X + Y * Y);
    return { dec: Math.atan2(Y, X) * R2D, inc: Math.atan2(Z, Hh) * R2D, h: Hh, f: Math.sqrt(Hh * Hh + Z * Z), x: X, y: Y, z: Z, year: t, valid: t >= WMM_EPOCH && t <= WMM_END, model: WMM_NAME };
  }
  function variation(lat, lon, when) { return magnetic(lat, lon, 0, when).dec; }
  /* Magnetic = true - east variation ("variation east, magnetic least"). */
  function trueToMag(deg, varEast) { return norm360(deg - varEast); }
  function magToTrue(deg, varEast) { return norm360(deg + varEast); }

  /* ---------- wind triangle ---------- */
  /* trackT: required true track; tas: true airspeed (kt); windFromT: direction the wind blows FROM (deg true);
     windKt: wind speed (kt). Returns {wca (deg, + = right), headingT, gs, ok, headwind, crosswind (+ = from the right)}.
     ok=false when the crosswind is greater than the TAS (the track cannot be flown). */
  function windTriangle(trackT, tas, windFromT, windKt) {
    tas = Number(tas); windKt = Number(windKt) || 0;
    var rel = (windFromT - trackT) * D2R; /* angle from track to the wind's origin */
    var cross = windKt * Math.sin(rel), head = windKt * Math.cos(rel);
    if (!(tas > 0)) return { ok: false, reason: 'True airspeed must be above zero.' };
    if (Math.abs(cross) > tas) return { ok: false, reason: 'The crosswind (' + Math.abs(cross).toFixed(0) + ' kt) is stronger than the true airspeed: this track cannot be flown.', crosswind: cross, headwind: head };
    var wca = Math.asin(cross / tas);
    var gs = tas * Math.cos(wca) - head;
    if (gs <= 0) return { ok: false, reason: 'The headwind is stronger than the airspeed along this track: groundspeed would be zero or less.', crosswind: cross, headwind: head };
    return { ok: true, wca: wca * R2D, headingT: norm360(trackT + wca * R2D), gs: gs, headwind: head, crosswind: cross };
  }
  /* Time in minutes for distNm at gs knots. */
  function legMinutes(dist, gs) { return gs > 0 ? dist / gs * 60 : Infinity; }

  var api = { inverse: inverse, direct: direct, distNm: distNm, trackDeg: trackDeg, along: along, sphericalInverse: sphericalInverse,
    magnetic: magnetic, variation: variation, decimalYear: decimalYear, trueToMag: trueToMag, magToTrue: magToTrue,
    windTriangle: windTriangle, legMinutes: legMinutes, norm360: norm360, norm180: norm180, WMM_NAME: WMM_NAME, WMM_EPOCH: WMM_EPOCH, WMM_END: WMM_END };
  root.NavCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
