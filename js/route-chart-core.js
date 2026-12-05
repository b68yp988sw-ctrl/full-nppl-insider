/* UK route chart core (v52, 4 Dec 2026): pure route / airspace / NOTAM / radio-call logic.
 * No DOM. Used by js/route-chart-ui.js and by tests/route-chart.test.mjs.
 * TRAINING AID ONLY, NOT FOR NAVIGATION: use the current official CAA chart, the UK AIP and NOTAMs. */
(function (root) {
  'use strict';
  var D2R = Math.PI / 180;
  var NC = root.NavCalc || (typeof require === 'function' ? require('./nav-calc.js') : null);
  if (!NC) throw new Error('route-chart-core needs js/nav-calc.js loaded first');

  /* ---------- geodesy (WGS84 ellipsoid, Vincenty; see js/nav-calc.js). Never pixel-based. ---------- */
  function distNm(a, b) { return NC.distNm(a, b); }
  function trackDeg(a, b) { return NC.trackDeg(a, b); }
  /* Point a fraction f of the way along the geodesic (great-circle) a -> b. */
  function lerp(a, b, f) { return NC.along(a, b, f); }
  function projector(lat0) {
    var k = Math.cos(lat0 * D2R);
    return {
      fwd: function (lat, lon) { return [lon * 60 * k, lat * 60]; }, /* nautical miles */
      inv: function (x, y) { return { lat: y / 60, lon: x / 60 / k }; }
    };
  }
  function compass16(deg) {
    var n = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east',
      'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
    return n[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  }

  /* ---------- route ---------- */
  /* Each leg: geodesic distance (NM), initial true track, WMM2025 variation at the leg midpoint for the route date,
     magnetic track, and (when wind and TAS are set) the wind triangle. route.wind = {dir, kt, ref:'T'|'M'}: a forecast or
     METAR wind is in degrees TRUE; a wind passed by ATIS or a tower is MAGNETIC and is turned to true with the local
     variation before use. route.tas in knots. route.date (ISO) or today. */
  function legs(route) {
    var w = (route && route.wps) || [], out = [], cum = 0;
    var when = route && route.date ? new Date(route.date) : new Date();
    var tas = Number(route && route.tas) || 0, wind = route && route.wind;
    for (var i = 0; i + 1 < w.length; i++) {
      var g = NC.inverse(w[i].lat, w[i].lon, w[i + 1].lat, w[i + 1].lon);
      var d = g.m / 1852, tt = g.azi1;
      var mid = NC.along(w[i], w[i + 1], 0.5);
      var mv = NC.magnetic(mid.lat, mid.lon, legAlt(route, i), when);
      var L = { i: i, from: w[i], to: w[i + 1], dist: d, track: tt, start: cum, end: cum + d, alt: legAlt(route, i),
        variation: mv.dec, varValid: mv.valid, trackM: NC.trueToMag(tt, mv.dec) };
      if (tas > 0) {
        var wdT = null, wk = 0;
        if (wind && isFinite(wind.dir) && isFinite(wind.kt) && Number(wind.kt) > 0) {
          wdT = wind.ref === 'M' ? NC.magToTrue(Number(wind.dir), mv.dec) : NC.norm360(Number(wind.dir)); wk = Number(wind.kt);
        }
        var wt = NC.windTriangle(tt, tas, wdT == null ? 0 : wdT, wk);
        L.windFromT = wdT; L.windKt = wk; L.tas = tas; L.wt = wt;
        if (wt.ok) { L.wca = wt.wca; L.headingT = wt.headingT; L.headingM = NC.trueToMag(wt.headingT, mv.dec); L.gs = wt.gs; L.minutes = NC.legMinutes(d, wt.gs); }
      }
      out.push(L);
      cum += d;
    }
    return out;
  }
  function legAlt(route, i) {
    var a = route && route.legAlts && route.legAlts[i];
    return (a != null && isFinite(a)) ? Number(a) : Number((route && route.alt) || 2000);
  }
  function totalNm(route) { var L = legs(route); return L.length ? L[L.length - 1].end : 0; }
  function pointAt(route, s) {
    var L = legs(route);
    if (!L.length) return null;
    for (var i = 0; i < L.length; i++) {
      if (s <= L[i].end || i === L.length - 1) {
        var f = L[i].dist ? Math.max(0, Math.min(1, (s - L[i].start) / L[i].dist)) : 0;
        var p = lerp(L[i].from, L[i].to, f);
        /* local true track at this point of the great circle (it changes slowly along a long leg) */
        var here = f < 0.999 ? NC.inverse(p.lat, p.lon, L[i].to.lat, L[i].to.lon).azi1 : L[i].track;
        return { lat: p.lat, lon: p.lon, leg: i, track: here, legTrack: L[i].track, alt: L[i].alt, gs: L[i].gs, headingM: L[i].headingM, trackM: L[i].trackM };
      }
    }
    return null;
  }
  /* Minutes from departure to along-track distance s, using each leg's wind-corrected groundspeed when known. */
  function minutesAt(L, s, fallbackGs) {
    var t = 0, g0 = fallbackGs || 80;
    for (var i = 0; i < (L || []).length; i++) {
      var g = L[i].gs > 0 ? L[i].gs : g0, seg = Math.min(s, L[i].end) - L[i].start;
      if (seg <= 0) break;
      t += seg / g * 60;
    }
    return t;
  }
  function altAt(route, s) { var p = pointAt(route, s); return p ? p.alt : Number((route && route.alt) || 2000); }

  /* ---------- vertical limits ---------- */
  /* lim = [value, ref]; ref SFC | ALT (ft AMSL) | AGL | FL. Flight levels are turned into feet on the standard pressure
     setting (1013 hPa), so near a base given as a flight level the answer is approximate. AGL limits are treated as AMSL
     (ground height unknown here) and flagged approximate. */
  function limitFt(lim) {
    if (!lim) return 0;
    var v = Number(lim[0]) || 0, r = lim[1];
    if (r === 'SFC') return 0;
    if (r === 'FL') return v * 100;
    return v;
  }
  function limitText(lim) {
    if (!lim) return '';
    var v = Number(lim[0]) || 0, r = lim[1];
    if (r === 'SFC') return 'surface';
    if (r === 'FL') return 'flight level (FL) ' + (v < 100 ? ('0' + v).slice(-3) : v);
    if (r === 'AGL') return v.toLocaleString('en-GB') + ' ft above ground level (AGL)';
    return v.toLocaleString('en-GB') + ' ft';
  }
  function verticalStatus(alt, lo, hi) {
    var l = limitFt(lo), h = limitFt(hi);
    if (alt < l) return { status: 'below', margin: l - alt, lowerFt: l, upperFt: h };
    if (alt > h) return { status: 'above', margin: alt - h, lowerFt: l, upperFt: h };
    return { status: 'inside', margin: Math.min(alt - l, h - alt), lowerFt: l, upperFt: h };
  }

  /* ---------- polygons ---------- */
  function ringOf(a) {
    if (a._ring) return a._ring;
    var g = a.g || [], r = [];
    for (var i = 0; i + 1 < g.length; i += 2) r.push({ lat: g[i], lon: g[i + 1] });
    a._ring = r;
    var bb = [90, 180, -90, -180];
    r.forEach(function (p) { bb[0] = Math.min(bb[0], p.lat); bb[1] = Math.min(bb[1], p.lon); bb[2] = Math.max(bb[2], p.lat); bb[3] = Math.max(bb[3], p.lon); });
    a._bb = bb;
    return r;
  }
  function inPoly(x, y, P) {
    var c = false;
    for (var i = 0, j = P.length - 1; i < P.length; j = i++) {
      var xi = P[i][0], yi = P[i][1], xj = P[j][0], yj = P[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  function segInt(ax, ay, bx, by, cx, cy, dx, dy) {
    var rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
    var den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    var t = ((cx - ax) * sy - (cy - ay) * sx) / den;
    var u = ((cx - ax) * ry - (cy - ay) * rx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return t;
  }
  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    var x = ax + t * dx - px, y = ay + t * dy - py;
    return { d: Math.sqrt(x * x + y * y), t: t };
  }
  /* Split each leg into geodesic pieces of at most 2 NM so a straight piece in a local flat projection follows the
     great circle to within a few metres. Along-track positions come from the geodesic lengths, never from pixels. */
  var PIECE_NM = 2;
  function pieces(L) {
    if (L._pieces) return L._pieces;
    var out = [];
    L.forEach(function (lg) {
      var n = Math.max(1, Math.ceil(lg.dist / PIECE_NM)), prev = lg.from;
      for (var k = 1; k <= n; k++) {
        var nxt = k === n ? lg.to : lerp(lg.from, lg.to, k / n);
        out.push({ a: prev, b: nxt, s0: lg.start + lg.dist * (k - 1) / n, len: lg.dist / n, leg: lg.i });
        prev = nxt;
      }
    });
    try { Object.defineProperty(L, '_pieces', { value: out, enumerable: false }); } catch (e) { /* frozen */ }
    return out;
  }
  /* Along-track intervals [s0, s1] (NM from the start) where the route is laterally inside polygon a. */
  function crossings(route, a, L) {
    L = L || legs(route);
    var ring = ringOf(a);
    if (ring.length < 3 || !L.length) return [];
    var out = [], open = null;
    var lat0 = (a._bb[0] + a._bb[2]) / 2, pj = projector(lat0);
    var P = ring.map(function (p) { return pj.fwd(p.lat, p.lon); });
    pieces(L).forEach(function (pc) {
      var A = pj.fwd(pc.a.lat, pc.a.lon), B = pj.fwd(pc.b.lat, pc.b.lon);
      var ts = [];
      for (var k = 0, j = P.length - 1; k < P.length; j = k++) {
        var t = segInt(A[0], A[1], B[0], B[1], P[j][0], P[j][1], P[k][0], P[k][1]);
        if (t != null) ts.push(t);
      }
      ts.sort(function (x, y) { return x - y; });
      var cuts = [0].concat(ts, [1]);
      for (var c = 0; c + 1 < cuts.length; c++) {
        if (cuts[c + 1] - cuts[c] < 1e-9) continue;
        var m = (cuts[c] + cuts[c + 1]) / 2;
        var inside = inPoly(A[0] + (B[0] - A[0]) * m, A[1] + (B[1] - A[1]) * m, P);
        var s0 = pc.s0 + cuts[c] * pc.len, s1 = pc.s0 + cuts[c + 1] * pc.len;
        if (inside) { if (open) open[1] = s1; else open = [s0, s1]; }
        else if (open) { out.push(open); open = null; }
      }
    });
    if (open) out.push(open);
    return out;
  }
  /* Closest approach (NM) of the route to polygon a's boundary, and where along the route it happens. The nearest pair
     is found in a flat projection centred on each piece, then measured again on the ellipsoid. */
  function closest(route, a, L) {
    L = L || legs(route);
    var ring = ringOf(a), best = { d: Infinity, s: 0 };
    if (!ring.length) return best;
    pieces(L).forEach(function (pc) {
      var pj = projector((pc.a.lat + pc.b.lat) / 2);
      var A = pj.fwd(pc.a.lat, pc.a.lon), B = pj.fwd(pc.b.lat, pc.b.lon);
      for (var k = 0; k < ring.length; k++) {
        var V = pj.fwd(ring[k].lat, ring[k].lon);
        var r = segDist(V[0], V[1], A[0], A[1], B[0], B[1]);
        if (r.d < best.d + 1) {
          var q = lerp(pc.a, pc.b, r.t), d = distNm(q, ring[k]);
          if (d < best.d) best = { d: d, s: pc.s0 + r.t * pc.len };
        }
      }
    });
    return best;
  }
  function routeBox(route, padNm) {
    var w = route.wps || [], bb = [90, 180, -90, -180];
    w.forEach(function (p) { bb[0] = Math.min(bb[0], p.lat); bb[1] = Math.min(bb[1], p.lon); bb[2] = Math.max(bb[2], p.lat); bb[3] = Math.max(bb[3], p.lon); });
    var dLat = padNm / 60, dLon = padNm / 60 / Math.cos(((bb[0] + bb[2]) / 2) * D2R);
    return [bb[0] - dLat, bb[1] - dLon, bb[2] + dLat, bb[3] + dLon];
  }
  function bbHit(a, b) { return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]); }

  /* ---------- airspace kinds and authoritative procedures ---------- */
  var KIND_NAME = {
    CTR: 'Control Zone (CTR)', CTA: 'Control Area (CTA)', TMA: 'Terminal Control Area (TMA)', ATZ: 'Aerodrome Traffic Zone (ATZ)',
    MATZ: 'Military Aerodrome Traffic Zone (MATZ)', D: 'Danger Area', R: 'Restricted Area', P: 'Prohibited Area',
    TMZ: 'Transponder Mandatory Zone (TMZ)', RMZ: 'Radio Mandatory Zone (RMZ)', W: 'Warning / hazard area', SPORT: 'Air sports site (parachuting or gliding)',
    LFZ: 'Local Flying Zone', OTHER: 'Other airspace'
  };
  var SRC = {
    sera: 'UK Standardised European Rules of the Air (SERA) / Skyway Code (CAP 1535)',
    cap413: 'CAP 413 Radiotelephony Manual',
    skyway: 'Skyway Code (CAP 1535)',
    rule11: 'Rules of the Air Regulations 2015, Rule 11 / Skyway Code (CAP 1535)',
    enr22: 'UK Aeronautical Information Publication (AIP) ENR 2.2 / Skyway Code (CAP 1535)',
    enr51: 'UK AIP ENR 5.1 / Skyway Code (CAP 1535)',
    enr16: 'UK AIP ENR 1.6 / CAP 413'
  };
  function isControlled(a) { return (a.k === 'CTR' || a.k === 'CTA' || a.k === 'TMA') && /[ABCD]/.test(a.c || ''); }
  function severityOf(a, vs) {
    if (vs.status !== 'inside') {
      if (vs.status === 'below' && vs.margin <= 500 && (isControlled(a) || a.k === 'P' || a.k === 'R' || a.k === 'D')) return 'caution';
      return 'info';
    }
    if (a.k === 'P' || a.k === 'R' || (isControlled(a) && a.c === 'A')) return 'danger';
    if (isControlled(a) || a.k === 'D') return 'warning';
    if (a.k === 'ATZ' || a.k === 'MATZ' || a.k === 'TMZ' || a.k === 'RMZ') return 'caution';
    return 'info';
  }
  function svcLine(svc) {
    if (!svc) return null;
    return { cs: svc.cs, f: svc.f, src: svc.src, why: svc.why || null };
  }
  /* Procedures for one airspace at one altitude. Every line names its source; frequencies only come from data. */
  function proceduresFor(a, vs, svc) {
    var p = [];
    var unit = svc ? (svc.cs + (svc.f ? ' on ' + svc.f + ' MHz' : ' (frequency: check the chart and UK AIP AD 2.18)') + (svc.src === 'openAIP' ? ' (openAIP community data: confirm in the UK AIP)' : ' (from UK AIP data: confirm it is current)')) : null;
    var call = unit ? ('Call ' + unit + '.') : 'Frequency not in this app\'s data: check the chart and the UK AIP.';
    if (vs.status !== 'inside') {
      if (vs.status === 'below' && (isControlled(a) || a.k === 'TMZ' || a.k === 'RMZ')) {
        p.push({ t: 'You pass below this airspace (base ' + limitText(a.lo) + '). Do not climb into it without a clearance. Keep the QNH set so your altitude is accurate.', src: SRC.skyway });
      } else if (vs.status === 'below' && (a.k === 'D' || a.k === 'R' || a.k === 'P')) {
        p.push({ t: 'You pass below this area (base ' + limitText(a.lo) + '). Do not climb into it.', src: SRC.enr51 });
      }
      return p;
    }
    switch (a.k) {
      case 'CTR': case 'CTA': case 'TMA':
        if (a.c === 'A') {
          p.push({ t: 'Visual Flight Rules (VFR) flight is not allowed in Class A airspace. Stay outside: re-plan below the base or around it.', src: SRC.sera });
        } else if (a.c === 'B' || a.c === 'C' || a.c === 'D') {
          p.push({ t: 'Class ' + a.c + ': an air traffic control (ATC) clearance is required before you enter. Ask in good time, and stay outside until you have the clearance and have read it back.', src: SRC.sera });
          p.push({ t: call, src: unit ? 'Unit data (see Sources)' : SRC.skyway });
          p.push({ t: 'Read back the clearance, the squawk, the altitude limit and the QNH. If you cannot get a clearance, stay clear.', src: SRC.cap413 });
        } else if (a.c === 'E') {
          p.push({ t: 'Class E: VFR flight does not need a clearance, but talking to ATC is recommended.', src: SRC.sera });
        }
        break;
      case 'ATZ':
        p.push({ t: 'Aerodrome Traffic Zone: during its notified hours, get permission from ATC, or information from the Aerodrome Flight Information Service (AFIS) or air/ground radio, before you enter. Keep a listening watch and report entering and leaving.', src: SRC.rule11 });
        p.push({ t: call, src: unit ? 'Unit data (see Sources)' : SRC.skyway });
        break;
      case 'MATZ':
        p.push({ t: 'Military Aerodrome Traffic Zone: a penetration service is strongly recommended for civil pilots. Call 15 NM or 5 minutes before the boundary, whichever is sooner. The ATZ inside it is still compulsory.', src: SRC.enr22 });
        p.push({ t: call, src: unit ? 'Unit data (see Sources)' : SRC.skyway });
        break;
      case 'D':
        p.push({ t: 'Danger Area: check whether it is active (UK AIP ENR 5.1 and NOTAMs). Use the Danger Area Crossing Service (DACS) or Danger Area Activity Information Service (DAAIS) where the chart shows one. If it is active, go around it.', src: SRC.enr51 });
        break;
      case 'R':
        p.push({ t: 'Restricted Area: flight is restricted by law. Check the conditions in UK AIP ENR 5.1 and do not enter unless they allow it.', src: SRC.enr51 });
        break;
      case 'P':
        p.push({ t: 'Prohibited Area: flight is prohibited. Do not enter.', src: SRC.enr51 });
        break;
      case 'TMZ':
        p.push({ t: 'Transponder Mandatory Zone: a working transponder (Mode S) is required, unless you have agreed otherwise with the controlling unit.', src: SRC.enr22 });
        break;
      case 'RMZ':
        p.push({ t: 'Radio Mandatory Zone: make two-way radio contact with the controlling unit before you enter, and keep a listening watch.', src: SRC.enr22 });
        p.push({ t: call, src: unit ? 'Unit data (see Sources)' : SRC.skyway });
        break;
      case 'SPORT':
        p.push({ t: 'Parachuting or gliding activity: keep a good lookout and avoid the overhead. Check UK AIP ENR 5.5.', src: 'UK AIP ENR 5.5 / Skyway Code (CAP 1535)' });
        break;
      case 'W':
        p.push({ t: 'Hazard area (for example gas venting or high-intensity radio). Avoid it below its upper limit. Check UK AIP ENR 5.3.', src: 'UK AIP ENR 5.3' });
        break;
      default:
        p.push({ t: 'Check the conditions for this airspace in the UK AIP.', src: 'UK AIP' });
    }
    return p;
  }

  /* ---------- NOTAMs ---------- */
  function parseNotamLimit(s, which) {
    var t = String(s || '').trim().toUpperCase();
    if (!t) return which === 'lo' ? 0 : Infinity;
    if (t === 'SFC' || t === 'GND') return 0;
    if (t === 'UNL') return Infinity;
    var fl = t.match(/^FL\s*0*(\d+)/); if (fl) return Number(fl[1]) * 100;
    var ft = t.match(/^(\d+)\s*FT/); if (ft) return Number(ft[1]);
    return which === 'lo' ? 0 : Infinity;
  }
  function notamActive(n, nowMs, horizonMs) {
    var from = n.validFrom ? Date.parse(n.validFrom) : 0;
    var to = n.validToPerm ? Infinity : (n.validTo ? Date.parse(n.validTo) : Infinity);
    return from <= nowMs + horizonMs && to >= nowMs;
  }
  /* NOTAMs within bufferNm of the route. geomFn(n) -> NotamsGeom.parseGeometry result or null. */
  function notamsAlong(route, notams, opts) {
    opts = opts || {};
    var buf = opts.bufferNm != null ? opts.bufferNm : 5;
    var now = opts.now != null ? opts.now : Date.now();
    var horizon = opts.horizonMs != null ? opts.horizonMs : 24 * 3600e3;
    var wideNm = opts.wideNm || 30;
    var L = legs(route);
    if (!L.length) return { items: [], wide: 0 };
    var box = routeBox(route, buf + 60);
    var items = [], wide = 0;
    var icaos = (route.wps || []).map(function (w) { return (w.icao || '').toUpperCase(); }).filter(Boolean);
    (notams || []).forEach(function (n) {
      if (!notamActive(n, now, horizon)) return;
      /* Aerodrome notices (taxiways, lights, navaids at an airport) only matter for the airfields you use. */
      if (n.category === 'aerodrome') {
        var locs = (n.locations && n.locations.length ? n.locations : [n.location]).map(function (x) { return String(x || '').toUpperCase(); });
        if (!locs.some(function (x) { return icaos.indexOf(x) >= 0; })) return;
      }
      var g = opts.geomFn ? opts.geomFn(n) : null;
      var hit = null;
      if (g && g.points && g.points.length >= 3 && g.kind === 'polygon') {
        var a = { g: [] }; g.points.forEach(function (p) { a.g.push(p.lat, p.lon); });
        ringOf(a);
        if (!bbHit(a._bb, box)) return;
        var cr = crossings(route, a, L);
        if (cr.length) hit = { s: cr[0][0], d: 0 };
        else { var c = closest(route, a, L); if (c.d <= buf) hit = { s: c.s, d: c.d }; }
      } else if (g && g.points && g.points.length >= 2 && g.kind === 'route') {
        var half = (g.halfWidthNm || 0);
        var best = { d: Infinity, s: 0 };
        for (var q = 0; q < g.points.length; q++) {
          var r = nearestOnRoute(route, g.points[q], L);
          if (r.d < best.d) best = r;
        }
        if (best.d <= buf + half) hit = { s: best.s, d: Math.max(0, best.d - half) };
      } else if (n.lat != null && n.lon != null) {
        var rad = Number(n.radiusNm) || 0;
        if (rad >= wideNm) { wide++; return; }
        var r2 = nearestOnRoute(route, { lat: n.lat, lon: n.lon }, L);
        if (r2.d <= rad + buf) hit = { s: r2.s, d: Math.max(0, r2.d - rad) };
      }
      if (!hit) return;
      var alt = altAt(route, hit.s);
      var lo = parseNotamLimit(n.lower, 'lo'), hi = parseNotamLimit(n.upper, 'hi');
      var vert = alt < lo ? 'below' : (alt > hi ? 'above' : 'inside');
      var from = n.validFrom ? Date.parse(n.validFrom) : 0;
      items.push({ n: n, s: hit.s, d: hit.d, vertical: vert, activeNow: from <= now });
    });
    items.sort(function (x, y) { return x.s - y.s || x.d - y.d; });
    return { items: items, wide: wide };
  }
  function nearestOnRoute(route, p, L) {
    L = L || legs(route);
    var pj = projector(p.lat), P = pj.fwd(p.lat, p.lon), best = { d: Infinity, s: 0 };
    pieces(L).forEach(function (pc) {
      var A = pj.fwd(pc.a.lat, pc.a.lon), B = pj.fwd(pc.b.lat, pc.b.lon);
      var r = segDist(P[0], P[1], A[0], A[1], B[0], B[1]);
      if (r.d < best.d + 1) {
        var q = lerp(pc.a, pc.b, r.t), d = distNm(q, p);
        if (d < best.d) best = { d: d, s: pc.s0 + r.t * pc.len };
      }
    });
    return best;
  }


  /* ---------- whole-route analysis ---------- */
  /* opts.svcFor(a) -> {cs, f, src} | null lets the UI prefer the app's own UK AIP airfield sheets. */
  function analyse(route, airspaces, opts) {
    opts = opts || {};
    var L = legs(route);
    var out = { legs: L, total: L.length ? L[L.length - 1].end : 0, airspace: [], near: [] };
    if (!L.length) return out;
    var nearNm = opts.nearNm != null ? opts.nearNm : 2;
    var box = routeBox(route, nearNm + 1);
    (airspaces || []).forEach(function (a) {
      ringOf(a);
      if (!a._ring || a._ring.length < 3 || !bbHit(a._bb, box)) return;
      var cr = crossings(route, a, L);
      if (cr.length) {
        cr.forEach(function (iv) {
          /* vertical status over the interval: worst case of the leg altitudes it spans */
          var alts = [];
          L.forEach(function (l) { if (l.end > iv[0] && l.start < iv[1]) alts.push(l.alt); });
          if (!alts.length) alts = [altAt(route, iv[0])];
          var vsList = alts.map(function (al) { return verticalStatus(al, a.lo, a.hi); });
          var vs = vsList.find(function (v) { return v.status === 'inside'; }) || vsList.reduce(function (m, v) { return v.margin < m.margin ? v : m; });
          var svc = svcLine(opts.svcFor ? opts.svcFor(a) : (a.s ? { cs: a.s[0], f: a.s[1], src: a.s[2] } : null));
          out.airspace.push({
            a: a, name: a.n, kind: a.k, kindName: KIND_NAME[a.k] || a.k, cls: a.c || '', lo: a.lo, hi: a.hi,
            sIn: iv[0], sOut: iv[1], startsInside: iv[0] < 1e-6, endsInside: Math.abs(iv[1] - out.total) < 1e-6,
            alt: alts[0], vertical: vs.status, margin: vs.margin, severity: severityOf(a, vs), svc: svc,
            procedures: proceduresFor(a, vs, svc)
          });
        });
      } else if (a.k === 'D' || a.k === 'R' || a.k === 'P' || (isControlled(a) && a.c !== 'A' && a.c !== 'E') || a.k === 'ATZ' || a.k === 'MATZ') {
        var c = closest(route, a, L);
        if (c.d <= nearNm) {
          var vs2 = verticalStatus(altAt(route, c.s), a.lo, a.hi);
          out.near.push({ a: a, name: a.n, kind: a.k, kindName: KIND_NAME[a.k] || a.k, cls: a.c || '', lo: a.lo, hi: a.hi, s: c.s, d: c.d, vertical: vs2.status });
        }
      }
    });
    out.airspace.sort(function (x, y) { return x.sIn - y.sIn || order(x) - order(y); });
    out.near.sort(function (x, y) { return x.s - y.s; });
    return out;
  }
  function order(x) { return ({ P: 0, R: 1, D: 2, CTR: 3, CTA: 4, TMA: 5, MATZ: 6, ATZ: 7, TMZ: 8, RMZ: 9 })[x.kind] != null ? ({ P: 0, R: 1, D: 2, CTR: 3, CTA: 4, TMA: 5, MATZ: 6, ATZ: 7, TMZ: 8, RMZ: 9 })[x.kind] : 10; }

  /* ---------- radio-call sequence (CAP 413 phraseology patterns) ---------- */
  var DEF_FUEL_LPH = 15; /* planning default in litres per hour; the pilot must set their own Pilot's Operating Handbook (POH) figure */
  function fuelLitres(minutes, lph) {
    if (minutes == null || !isFinite(minutes)) return null;
    var r = lph == null || !isFinite(lph) || lph <= 0 ? DEF_FUEL_LPH : lph;
    return minutes / 60 * r;
  }
  function isStop(wp) { return !!(wp && wp.stop); }
  function tidyPlace(n) {
    n = String(n || '').trim();
    if (/^Wycombe Air Park(\/Booker|\s*\(Booker\))?$/i.test(n) || /^Wycombe$/i.test(n)) return 'Wycombe Air Park (Booker)';
    return n;
  }
  function placeName(wp) { return tidyPlace((wp && (wp.name || wp.short)) || '') || 'the waypoint'; }
  /* A stop-off (wp.stop) splits the trip into sectors, each a landing and a new departure.
     Turning points have no stop flag, so they stay inside a sector. */
  function sectors(route) {
    var w = (route && route.wps) || [];
    if (w.length < 2) return [];
    var br = [0];
    for (var i = 1; i < w.length - 1; i++) if (isStop(w[i])) br.push(i);
    br.push(w.length - 1);
    var out = [], s0 = 0;
    for (var k = 0; k < br.length - 1; k++) {
      var i0 = br[k], i1 = br[k + 1];
      var wps = w.slice(i0, i1 + 1);
      var sub = { wps: wps, alt: route.alt, legAlts: (route.legAlts || []).slice(i0, i1), tas: route.tas, wind: route.wind };
      var L = legs(sub);
      var dist = L.length ? L[L.length - 1].end : 0;
      var from = w[i0], to = w[i1];
      out.push({ i0: i0, i1: i1, wps: wps, from: from, to: to, s0: s0, dist: dist, legs: L,
        title: 'Leg ' + (k + 1) + ': ' + placeName(from) + ' → ' + placeName(to) });
      s0 += dist;
    }
    return out;
  }
  function sayAlt(ft) { return Math.round(ft).toLocaleString('en-GB') + ' feet'; }
  /* Returns calls sorted by trigger distance s (NM along the route). Each: {s, at, kind, unit, f, src, pilot:[], reply:[], note, warn} */
  function radioSequenceOne(route, analysis, opts) {
    opts = opts || {};
    var cs = opts.callsign || 'G-XXXX', type = opts.type || 'C42';
    var gs = opts.groundspeedKt || 80;
    var w = route.wps || [];
    var A = analysis || analyse(route, opts.airspaces || [], opts);
    var total = A.total, calls = [];
    if (w.length < 2) return calls;
    var dep = w[0], arr = w[w.length - 1];
    var depName = placeName(dep), arrName = placeName(arr);
    var depUnit = opts.depUnit || null, arrUnit = opts.arrUnit || null, cctUnit = opts.arrCircuitUnit || opts.arrUnit || null;
    var alt0 = legAlt(route, 0);
    var five = gs * 5 / 60; /* NM flown in 5 minutes (fallback groundspeed; trigger points use nmBefore below) */
    /* v62: distance flown in `min` minutes before route point sB, walking back over the planned legs with each leg's
       own groundspeed (true airspeed and wind), so a "5 minutes" or "10 minutes" rule gives the right distance for
       this aircraft on this day, at every sim speed (the sim only moves the plane along these fixed distances). */
    function nmBefore(sB, min) {
      var t = min / 60, sx = sB, d = 0, Lg = (A.legs || []);
      for (var k = Lg.length - 1; k >= 0 && t > 1e-9; k--) {
        var l = Lg[k]; if (l.start >= sx - 1e-9) continue;
        var g = l.gs > 0 ? l.gs : gs, seg = Math.min(sx, l.end) - l.start, need = g * t;
        if (need <= seg) { d += need; t = 0; break; }
        d += seg; t -= seg / g; sx = l.start;
      }
      if (t > 1e-9) d += gs * t;
      return d;
    }
    function gsAt(s) { var l = (A.legs || []).find(function (q) { return s >= q.start - 1e-6 && s <= q.end + 1e-6; }); return l && l.gs > 0 ? l.gs : gs; }
    function U(u) { return u ? u.cs : '[controlling unit]'; }
    function AU(u) { return u ? u.cs : '[airfield radio]'; }
    function F(u) { return u && u.f ? u.f : null; }
    function S(u) { return u ? u.src : null; }
    /* unit type from the AIP service (AD 2.18) or the callsign suffix (CAA SSL 22): ATC (Tower, Approach, Radar,
       Director, Control, Zone, Mil), AFIS ("Information") or air/ground ("Radio") */
    function UT(u) {
      if (!u) return 'AG';
      var v = String(u.svc || '').toUpperCase(), c = String(u.cs || '');
      if (v === 'SC') return 'SC';
      if (v === 'AFIS' || /Information$/.test(c)) return 'AFIS';
      if (v === 'A/G' || /Radio$/.test(c)) return 'AG';
      if (v === 'TWR' || /Tower$/.test(c)) return 'TWR';
      return 'ATC';
    }
    function sideAt(s) { /* the side you enter from = opposite to your track at that point */
      var a = pointAt(route, Math.max(0, s - 0.2)), b = pointAt(route, Math.min(total, s + 0.2));
      return compass16((trackDeg(a, b) + 180) % 360);
    }
    var flt = cs + ', ' + type + ', ' + depName + ' to ' + arrName;
    function hintText(wp) { var h = airfieldHint(wp, opts.airspaces || []); return h ? ' ' + hintSays(h) + ' for this airfield; it is not in the UK AIP, so Check with airfield before you use it.' : ''; }
    function X(c) { /* fill the older fields from the exchange so every view and test reads the same words */
      var me = c.x.filter(function (e) { return e[0] === 'me'; }), atc = c.x.filter(function (e) { return e[0] === 'atc'; });
      c.pilot = me.slice(0, 1).map(function (e) { return e[1]; }); c.reply = atc.slice(0, 1).map(function (e) { return e[1]; });
      c.readback = c.x.filter(function (e) { return e[0] === 'rb'; }).map(function (e) { return e[1]; });
      return c;
    }
    function posFrom(s) {
      var p = pointAt(route, s), best = null;
      [dep, arr].forEach(function (x) { var d = distNm(p, x); if (!best || d < best.d) best = { d: d, x: x }; });
      var brg = trackDeg(best.x, p);
      var nm = Math.max(1, Math.round(best.d));
      return nm + (nm === 1 ? ' mile ' : ' miles ') + compass16(brg) + ' of ' + placeName(best.x);
    }
    /* ---- departing from / arriving at an aerodrome inside a control zone (CTR) ----
       CAP 413 (Edition 24, 1 July 2026) para 2.68 example (full read-back of a departure clearance):
         "G-ABCD, after departure cleared to zone boundary via route Echo. Climb to altitude 2000 feet QNH 1008,
          squawk 6522" / read-back in full / "G-CD, correct".
       CAP 413 Chapter 11 Figure 24 "VFR - Departure Instructions and Take-off Clearance": "G-CD, ready for
         departure" ... "G-CD, runway 14, cleared for take-off, surface wind 220 4" / "Runway 14 cleared for take-off,
         G-CD". Notes: "1. DEPARTURE used not TAKE-OFF ... 3. Full readback of departure clearance."
       CAP 413 Figure 25 "VFR - Departure Report": "G-CD, contact Borton Approach 118.750" / "Borton Approach
         118.750, G-CD" / "Borton Approach, G-ABCD, airborne runway 14 turning left heading 330 degrees climbing to
         altitude 2500 feet QNH 990 hectopascals, en-route Walden" ... "G-CD, Roger report at the zone boundary" /
         "G-CD, zone boundary".
       CAP 413 para 6.6: "Pilots should report leaving the area of jurisdiction of the approach control units."
         ("G-CD, passing the zone boundary").
       CAP 413 para 9.10 (zone entry): "... request basic service and zone entry ..." / "cleared to enter the
         Greenfield Zone at Hampton ... VFR, below altitude 6 000 feet Greenfield QNH 1020".
       CAP 413 Figure 29: "G-CD, contact Westbury Tower 132.850" / "Westbury Tower 132.850, G-CD".
       Units and frequencies: UK AIP AD 2.18 (Tower, ATIS) and the CTR's own unit (ENR 2.1 / AD 2.17). Exit and
       entry VRPs: the NATS AIS Visual Reference Points List for that aerodrome; a VRP is only named when one lies
       within 4 NM of where the route crosses the zone boundary, otherwise the call says "Check with airfield". */
    var ADM = opts.ad || {};
    var depAd = (dep.icao && ADM[dep.icao]) || null, arrAd = (arr.icao && ADM[arr.icao]) || null;
    function isCtl(u) { var t = UT(u); return !!u && (t === 'TWR' || t === 'ATC'); }
    function zoneAt(which) { return A.airspace.find(function (x) { return x[which] && x.kind === 'CTR' && x.vertical === 'inside' && /[BCD]/.test(x.cls || ''); }) || null; }
    /* ---- v65: examples from each aerodrome's own published data ----
       Runway designators and thresholds: UK AIP AD 2.12 (data/uk-runways.js, only the "aip" entries; OpenStreetMap runways are
       never used). The example runway is the published runway end most aligned with the route (first leg for the departure
       airfield, last leg for the arrival airfield), the longest on a tie. Circuit direction: UK AIP AD 2.20 / 2.22
       (data/uk-circuits.js). Nothing is invented: with no data the text says "Check with airfield" and the voice skips it. */
    var RWY = opts.runways || {}, CIRC_DB = opts.circuits || {}, APT_LIST = opts.apt || [];
    function nameKey(n) { return String(n || '').toLowerCase().replace(/\b(raf|rnas|rn|mod|aerodrome|airfield|airport|air park|atz|matz)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
    function icaoOfName(nm) {
      var k = nameKey(nm), hit = null; if (!k) return null;
      APT_LIST.forEach(function (a) { if (!hit && a && a[0] && nameKey(a[1]) === k) hit = a[0]; });
      if (!hit) APT_LIST.forEach(function (a) { if (!hit && a && a[0] && (nameKey(a[1]).indexOf(k + ' ') === 0 || k.indexOf(nameKey(a[1]) + ' ') === 0)) hit = a[0]; });
      return hit;
    }
    function pickRwy(icao, trk) {
      var rec = icao && RWY[icao]; if (!rec || rec.s !== 'aip' || !rec.r || !isFinite(trk)) return null;
      var best = null;
      rec.r.forEach(function (r) {
        var ds = String(r[0]).split('/'); if (ds.length !== 2 || !/^\d{2}[LRC]?$/.test(ds[0]) || !/^\d{2}[LRC]?$/.test(ds[1])) return; /* AIP suffixes such as 08G or 20X are not said as a runway */
        [[ds[0], r[1], r[11]], [ds[1], r[2], r[12]]].forEach(function (e) {
          var diff = Math.abs(((e[1] - trk + 540) % 360) - 180);
          if (!best || diff < best.diff - 1e-6 || (Math.abs(diff - best.diff) < 1e-6 && r[3] > best.len)) best = { des: e[0], hdgT: e[1], diff: diff, len: r[3], elev: e[2], icao: icao, pair: r[0] };
        });
      });
      if (best) { best.all = rec.r.map(function (r) { return r[0]; }); best.wd = ('00' + (((parseInt(best.des, 10) || 36) * 10) % 360 || 360)).slice(-3); }
      return best;
    }
    function cvOf(icao, r) { /* 'L' | 'R' | 'V' (variable) | null (not published here) */
      var m = icao && CIRC_DB[icao]; if (!m) return null;
      if (r) return m[r.des] || m[String(r.des).replace(/[LRC]$/, '')] || m['*'] || null;
      return m['*'] || null;
    }
    function RW(r) { return r ? '[' + r.des + ']' : '[designator: Check with airfield]'; }
    function HAND(v) { return v === 'L' ? 'left-hand' : v === 'R' ? 'right-hand' : v === 'V' ? '[left/right]-hand' : '[circuit direction: Check with airfield]'; }
    function CIRCW(v) { return v ? HAND(v) + ' circuit' : HAND(null); }
    function WIND(r) { return r ? 'surface wind [' + r.wd + '] degrees [10] knots' : 'surface wind [direction] degrees [speed] knots'; }
    function QFEV(r) { return r && r.elev != null && isFinite(r.elev) ? '[' + Math.round(1013 - r.elev / 27) + ']' : '[pressure: Check with airfield]'; }
    function rwNote(wp, r, cv, name) { /* the sourced words behind the bracketed example values */
      var ic = wp && wp.icao;
      if (!r) return 'Runway: no UK AIP AD 2.12 runway is held here for ' + name + ': Check with airfield (the voice skips it). ';
      return 'Example runway [' + r.des + ']: ' + name + ' publishes runway ' + r.pair + ' (UK AIP AD 2.12' + (ic ? ' ' + ic : '') + '); this is the end most aligned with your route. The runway in use is given on the day; a number in [brackets] is only an example. ' +
        (cv === 'V' ? 'Circuit direction: variable, decided by ATC or the airfield (UK AIP AD 2.22): you are told on the day. ' : cv ? 'Circuit direction runway ' + r.des + ': ' + HAND(cv) + ' (UK AIP AD 2.20 / 2.22). ' : 'Circuit direction: not in the data held here: Check with airfield. ');
    }
    var legsA = A.legs || [];
    var depRw = pickRwy(dep.icao, legsA.length ? legsA[0].track : trackDeg(dep, arr)), arrRw = pickRwy(arr.icao, legsA.length ? legsA[legsA.length - 1].track : trackDeg(dep, arr));
    /* v69: the sim's circuit join (opts.arrJoin = { des, type: 'overhead' | 'downwind' | 'straight' }) fixes the arrival runway */
    var AJ = opts.arrJoin && arr.icao ? opts.arrJoin : null;
    if (AJ) {
      var rec0 = RWY[arr.icao], forced = null;
      if (rec0 && rec0.s === 'aip') rec0.r.forEach(function (r) {
        var ds = String(r[0]).split('/');
        [[ds[0], r[1], r[11]], [ds[1], r[2], r[12]]].forEach(function (e) { if (!forced && e[0] === AJ.des) forced = { des: e[0], hdgT: e[1], diff: 0, len: r[3], elev: e[2], icao: arr.icao, pair: r[0] }; });
      });
      if (forced) { forced.all = rec0.r.map(function (r) { return r[0]; }); forced.wd = ('00' + (((parseInt(forced.des, 10) || 36) * 10) % 360 || 360)).slice(-3); arrRw = forced; }
      else AJ = null;
    }
    var depCv = cvOf(dep.icao, depRw), arrCv = cvOf(arr.icao, arrRw);
    if (AJ && arrCv !== 'L' && arrCv !== 'R') AJ = null; /* joins are only flown where the AIP publishes the direction */
    var depRwNote = rwNote(dep, depRw, depCv, depName), arrRwNote = rwNote(arr, arrRw, arrCv, arrName);
    /* ---- v69: SafetyCom blind calls at a strip with no radio service ----
       CAP 413 (Edition 24, 1 July 2026) para 4.179: SAFETYCOM 135.480 MHz is "made available for use at aerodromes where no other
       frequency is allocated"; 4.181: not used where ATS is in attendance; 4.182: every transmission is addressed "(Aerodrome name)
       Traffic" and no reply is needed; 4.184: reports are at the pilot's discretion but those not marked optional should all be made;
       4.188: not an ATS, no ground station; 4.189: say the aerodrome name again at the end; 4.190 (and 2.7): only within 10 NM of the
       aerodrome of intended landing and not more than 2,000 ft above aerodrome level, or not more than 1,000 ft above the promulgated
       circuit height (if applicable). Examples 4.192-4.195 (Borton): taxiing (optional), lining up for departure, "10 miles southwest
       joining overhead", "overhead, joining for runway 09" (optional), "dead side descending" (optional), "downwind runway 09",
       "base leg runway 09" (optional), "final runway 09". CAA SSL 22 (Radiotelephony for GA pilots, Unattended Aerodrome): "Make
       additional calls as required to indicate whether you are remaining in the aerodrome circuit or departing the area."
       Used only for a strip taken from OpenStreetMap that gives no frequency of its own (or gives 135.480). An aerodrome that is not in
       the UK AIP and not from OpenStreetMap (for example Popham, where openAIP lists "Popham Radio") stays "Check with airfield". */
    var SC_F = '135.480';
    function isSC(wp) { return !!(wp && wp.src === 'OpenStreetMap' && (!wp.osmF || wp.osmF === SC_F)); }
    function scRow(wp) {
      var hit = null;
      APT_LIST.forEach(function (a) { if (!hit && a && !a[0] && a[8] && a[8].s === 'osm' && Math.abs(a[2] - wp.lat) < 3e-4 && Math.abs(a[3] - wp.lon) < 3e-4) hit = a; });
      return hit;
    }
    function scRwy(wp, trk) { /* the OpenStreetMap runway designator (unofficial) nearest the route; null when OSM has none */
      var row = scRow(wp), best = null; if (!row || !row[8].rw || !isFinite(trk)) return null;
      row[8].rw.forEach(function (pr) {
        var ds = String(pr).split('/'); if (ds.length !== 2 || !/^\d{2}[LRC]?$/.test(ds[0]) || !/^\d{2}[LRC]?$/.test(ds[1])) return;
        ds.forEach(function (d) {
          var hd = ((parseInt(d, 10) || 36) * 10) % 360, diff = Math.abs(((hd - trk + 540) % 360) - 180);
          if (!best || diff < best.diff - 1e-6) best = { des: d, pair: pr, diff: diff, osm: true, elevFt: row[5] };
        });
      });
      return best;
    }
    var scDepOn = !depUnit && isSC(dep), scArrOn = !arrUnit && !cctUnit && isSC(arr);
    var depSc = scDepOn ? scRwy(dep, legsA.length ? legsA[0].track : trackDeg(dep, arr)) : null, arrSc = scArrOn ? scRwy(arr, legsA.length ? legsA[legsA.length - 1].track : trackDeg(dep, arr)) : null;
    var scArrUnit = scArrOn ? { cs: arrName + ' Traffic', f: SC_F, src: 'SafetyCom', svc: 'SC', why: 'SafetyCom 135.480 MHz: no ground station (CAP 413 para 4.188)' } : null;
    var SC_UNLESS = 'Unless the airfield publishes its own frequency: Check with airfield. ';
    var SC_RULES = 'SafetyCom (135.480 MHz) is a common frequency for aerodromes where no other frequency is allocated (CAP 413 para 4.179; UK AIP GEN 3.4). There is no ground station and nobody replies: it is not an air traffic service (para 4.188), and these calls are not used where an air traffic service is in attendance (para 4.181). ' +
      'Address every call "' + '[aerodrome name] Traffic" and say the name again at the end (para 4.182, 4.189). Transmit only within 10 NM of the aerodrome you intend to land at, and not more than 2,000 ft above aerodrome level or not more than 1,000 ft above the promulgated circuit height if there is one (para 4.190, 2.7). ' +
      'You still look out for other aircraft: a call gives you no right of way (para 4.185-4.187). ' + SC_UNLESS;
    function scRwNote(wp, r, name) {
      if (!r) return 'Runway: OpenStreetMap gives no runway designator for ' + name + ' (and it is not in UK AIP AD 2.12): Check with airfield. The voice skips it. ';
      return 'Example runway [' + r.des + ']: OpenStreetMap lists runway ' + r.pair + ' at ' + name + ' (not official; the strip is not in UK AIP AD 2.12); this is the end most aligned with your route. The runway in use is your own decision on the day (CAP 413 para 4.183): a number in [brackets] is only an example. ' +
        'Circuit direction: not published here: Check with airfield; add "right-hand" to the downwind call only if the circuit is right-hand (para 4.195). ';
    }
    function scAlt(r, altFt) { /* height rule, from the strip elevation when OSM gives it */
      var e = r && r.elevFt;
      if (e == null || !isFinite(e)) return 'Strip elevation: not held here, Check with airfield. Stay not more than 2,000 ft above aerodrome level when you transmit (para 4.190). ';
      var agl = altFt - e;
      return 'Strip elevation about ' + e + ' ft (OpenStreetMap, not official). ' + (agl > 2000 ? 'At your planned ' + altFt + ' ft you are about ' + Math.round(agl) + ' ft above the strip: do not transmit until you are not more than 2,000 ft above aerodrome level (para 4.190). ' : 'At your planned ' + altFt + ' ft you are about ' + Math.round(Math.max(0, agl)) + ' ft above the strip, inside the 2,000 ft limit (para 4.190). ');
    }
    if (AJ) arrRwNote = arrRwNote.replace('this is the end most aligned with your route', 'this is the runway you chose for the circuit join');
    var depZone = zoneAt('startsInside'), arrZone = zoneAt('endsInside');
    var localZone = depZone && arrZone && depZone.name === arrZone.name;
    var dzOn = !!(depZone && !localZone && depZone.svc && isCtl(depUnit));
    var azOn = !!(arrZone && !localZone && arrZone.svc && isCtl(cctUnit));
    function zoneVrp(ad, s) {
      var p = pointAt(route, s), best = null;
      ((ad && ad.vrp) || []).forEach(function (v) { var d = distNm(p, { lat: v[1], lon: v[2] }); if (!best || d < best.d) best = { d: d, name: v[0] }; });
      return best && best.d <= 4 ? best : null;
    }
    function zoneTitle(z) { return titleCase(String(z.name).replace(/\s+CTR(\s+\d+)?$/i, '')) + ' control zone'; }
    var CHK = '[exit point: Check with airfield]', CHKIN = '[entry point: Check with airfield]';
    var dzU = dzOn ? depZone.svc : null, azU = azOn ? arrZone.svc : null;
    var dzVrp = dzOn ? zoneVrp(depAd, depZone.sOut) : null;
    var dzVia = dzVrp ? 'via ' + dzVrp.name : 'via ' + CHK;
    var dzSame = dzOn && dzU.cs === (depUnit && depUnit.cs);
    /* 1. Departure */
    var dT = UT(depUnit), dN = AU(depUnit);
    var atisD = depAd && depAd.atis;
    if (dzOn) {
      calls.push(X({ s: 0, kind: 'departure', title: 'Before departure: taxi', unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: dT, zone: 'dep',
        x: [
          ['me', dN + ', ' + cs + ', ' + type + ' at [parking position]' + (atisD ? ', information [letter], QNH [pressure]' : '') + ', request taxi for VFR flight to ' + arrName + ', leaving the zone ' + dzVia + ', [number] POB.'],
          ['atc', cs + ', taxi holding point [Alpha 1] runway ' + RW(depRw) + '' + (atisD ? '' : ', QNH [pressure]') + '.'],
          ['rb', 'Taxi holding point [Alpha 1] runway ' + RW(depRw) + '' + (atisD ? '' : ', QNH [pressure]') + ', ' + cs + '.']
        ],
        note: depRwNote + (atisD ? 'Before this call, listen to ' + atisD[0] + ' ' + atisD[1] + ' (the ATIS, automatic terminal information service; UK AIP AD 2.18 ' + dep.icao + ') and note the information letter and QNH: include both in your first call (CAA SSL 22). ' : '') +
          'Your departure airfield is inside the ' + titleCase(depZone.name) + ' (Class ' + depZone.cls + '): you need an air traffic control (ATC) clearance to leave the zone. ' +
          (dzVrp ? 'Exit VRP ' + dzVrp.name + ' (visual reference point, NATS AIS VRP list for ' + dep.icao + ') is the published point nearest where your line leaves the zone; ATC may give a different route. ' : 'No published VRP lies near where your line leaves the zone: Check with airfield for the exit route. ') +
          (depAd && depAd.vfr ? 'UK AIP AD 2.22 ' + dep.icao + ': "' + depAd.vfr + '" ' : '') + 'POB = persons on board.'
      }));
      var dzClr = 'after departure cleared to zone boundary ' + dzVia + ', VFR, not above altitude ' + sayAlt(alt0) + ', QNH [pressure], squawk [code]';
      calls.push(X({ s: 0.015, kind: 'depclr', title: 'VFR departure clearance', unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: dT, zone: 'dep',
        x: [['atc', cs + ', ' + dzClr + '.'], ['rb', dzClr.charAt(0).toUpperCase() + dzClr.slice(1) + ', ' + cs + '.'], ['atc', cs + ', correct.']],
        note: 'Read back the whole departure clearance: route, VFR, altitude limit, QNH and squawk (CAP 413 para 2.68 and Figure 24). Set the squawk before you line up.' }));
      calls.push(X({ s: 0.03, kind: 'takeoff', title: 'Take-off', unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: dT, zone: 'dep',
        x: [['me', cs + ', ready for departure.'], ['atc', cs + ', runway ' + RW(depRw) + ', cleared for take-off, ' + WIND(depRw) + '.'], ['rb', 'Runway ' + RW(depRw) + ', cleared for take-off, ' + cs + '.']],
        note: 'Say "departure", not "take-off", until you are cleared for take-off (CAP 413 Figure 24).' }));
    } else if (scDepOn) {
      /* v69: a strip with no radio service of its own: SafetyCom blind calls (CAP 413 para 4.192 taxiing, 4.193 lining up) */
      var dTr = depName + ' Traffic', dWhy = 'SafetyCom 135.480 MHz: no ground station, blind calls, no reply (CAP 413 para 4.179, 4.182, 4.188)';
      var dHint = airfieldHint(dep, opts.airspaces || []);
      var dBase = { unit: dTr, f: SC_F, src: 'SafetyCom', why: dWhy, ut: 'SC', sc: true, zone: 'dep' };
      var scNote0 = SC_RULES + scRwNote(dep, depSc, depName) + scAlt(depSc, alt0) + (dHint ? hintSays(dHint) + ' for this airfield. ' : '') + 'Strip within controlled airspace: call the air traffic unit first and get a clearance (para 4.191).';
      calls.push(X(Object.assign({ s: 0, kind: 'departure', title: 'On the apron: taxiing (optional call)',
        x: [['me', dTr + ', ' + cs + ', taxiing for runway ' + RW(depSc) + ', ' + depName + '.']],
        note: 'Optional (CAP 413 para 4.192): it may be advisable where the view from an aircraft, in the air or on the ground, is restricted. ' + scNote0 }, dBase)));
      calls.push(X(Object.assign({ s: 0.03, kind: 'takeoff', title: 'Holding point: lining up for departure',
        x: [['me', dTr + ', ' + cs + ', lining up for departure runway ' + RW(depSc) + ', ' + depName + '.']],
        note: 'Say this when you enter the runway (CAP 413 para 4.193; CAA SSL 22). No reply is sent: look and listen before you move, and you decide when it is safe. ' + SC_UNLESS }, dBase)));
      var sLv = Math.max(0.4, Math.min(1.2, total * 0.3)), dirLv = compass16(trackDeg(dep, pointAt(route, Math.min(total, Math.max(3, sLv + 0.5)))));
      var lcCall = X(Object.assign({ s: sLv, kind: 'leave-circuit', title: 'After take-off: leaving the circuit (optional call)',
        x: [['me', dTr + ', ' + cs + ', leaving the circuit to the ' + dirLv + ', ' + depName + '.']],
        note: 'Not one of the CAP 413 unattended-aerodrome examples. CAA SSL 22 says to "make additional calls as required to indicate whether you are remaining in the aerodrome circuit or departing the area", and this wording follows the air/ground example "leaving the circuit to the west" in CAP 413 para 4.153. Make it before you leave the 10 NM / 2,000 ft SafetyCom area; once you have left it, change to the frequency you need next (for example a Basic Service: London or Scottish Information, or the nearest unit).' }, dBase)); lcCall.zone = null; calls.push(lcCall);
    } else if (!depUnit) {
      /* v63: an airfield that is not in the UK AIP (for example Popham): the service type is NOT guessed */
      var hh = airfieldHint(dep, opts.airspaces || []);
      calls.push(X({
        s: 0, kind: 'departure', title: 'Before departure: Check with airfield', unit: dN, f: null, src: null, why: null, ut: 'AG', zone: 'dep', unknownSvc: true,
        x: [['me', dN + ', ' + cs + ', ' + type + ' at [parking position], VFR to ' + arrName + ', [number] POB, [your request: Check with airfield].']],
        note: 'Check with airfield: this airfield is not in the UK AIP data held here, so the radio service (air/ground "Radio", flight information "Information", air traffic control "Tower", or none), the call sign and the frequency are not known. ' +
          'Ask the airfield before you fly, then use the matching calls: "Radio": radio check and taxi information; "Information": request taxi; "Tower": request taxi, with read-back. ' +
          SC_UNLESS + 'Do not switch to SafetyCom 135.480 without a source for this airfield (not in the UK AIP and not an OpenStreetMap strip). ' +
          'If the airfield publishes no frequency but publishes SAFETYCOM (135.480 MHz, UK AIP GEN 3.4), make blind calls addressed "' + depName + ' Traffic": "' + depName + ' Traffic, ' + cs + ', taxiing for runway ' + RW(depRw) + ', ' + depName + '" and "' + depName + ' Traffic, ' + cs + ', lining up for departure runway ' + RW(depRw) + ', ' + depName + '" (CAP 413 para 4.182 and 4.192-4.193); no reply is expected, and SAFETYCOM is not an air traffic service. ' +
          (hh ? hintSays(hh) + ' for this airfield; it is not in the UK AIP, so that is only a hint. ' : '') +
          'POB = persons on board. QNH = the pressure setting that makes your altimeter read altitude above sea level.'
      }));
      calls.push({ s: 0.03, kind: 'warn', title: 'Take-off and departure calls: Check with airfield', warn: true, zone: 'dep', grpDep: true,
        note: 'Which calls to make at the holding point, on take-off and when leaving depend on the airfield\'s service (CAP 413 Chapter 4). That is not known for ' + depName + ': Check with airfield.' });
    } else {
      /* v63: apron, holding point and take-off calls by service type (AIP AD 2.18 service of the departure unit):
           A/G "Radio" (AGCS): CAP 413 Chapter 4 Table 3 and para 4.153, CAA SSL 22 "Air/Ground Communication Service":
             radio check and taxi information, then ready for departure: information only, never "cleared" and never "at your discretion".
           AFIS "Information": CAA SSL 22 "Aerodrome Flight Information Service" (Departure); CAP 413 para 4.80-4.83 Table 1:
             request taxi (FISO may instruct on the ground), report ready for departure, "take-off at your discretion".
           ATC "Tower": CAA SSL 22 "Departure" (ATC) and CAP 413 Figure 24: request taxi, taxi holding point, ready for
             departure, "cleared for take-off", each read back. */
      var atisN = depAd && depAd.atis, isAtc = dT === 'TWR' || dT === 'ATC', atisBit = atisN && (isAtc || dT === 'AFIS') ? ', information [letter], QNH [pressure]' : '';
      var atisNote = atisN && (isAtc || dT === 'AFIS') ? 'Before this call, listen to ' + atisN[0] + ' ' + atisN[1] + ' (the ATIS, automatic terminal information service; UK AIP AD 2.18 ' + dep.icao + ') and include the information letter and the QNH in your first call (CAA SSL 22). ' : '';
      var common = 'POB = persons on board. QNH = the pressure setting that makes your altimeter read altitude above sea level. A value in [brackets] is an example: you are given the real one on the day (the example runway, circuit direction and QFE come from the airfield\'s published data where this app holds it; otherwise it says Check with airfield). ';
      var sepGround = ' If the AIP lists a separate Ground frequency for ' + (dep.icao || 'this airfield') + ' (UK AIP AD 2.18), make the taxi request to Ground instead.';
      var firstX, firstTitle, firstNote, toX, toTitle, toNote;
      if (dT === 'AG') {
        firstTitle = 'On the apron: radio check and taxi information';
        firstX = [
          ['me', dN + ', ' + cs + ', ' + type + ' at [parking position], VFR to ' + arrName + ', [number] POB, radio check ' + (F(depUnit) || '[frequency: Check with airfield]') + ' and request taxi information.'],
          ['atc', cs + ', ' + dN + ', readability five, runway ' + RW(depRw) + ', ' + CIRCW(depCv) + ', QNH [pressure] hectopascals.'],
          ['me', cs + ', readability five also, taxiing for runway ' + RW(depRw) + ', QNH [pressure].'],
          ['atc', cs + ', roger.']];
        firstNote = depRwNote + 'Air/Ground Communication Service (AGCS, call sign "Radio"): the operator passes information only. There is no taxi clearance and no "at your discretion": you decide when it is safe to move (CAP 413 Chapter 4 Table 3 and para 4.153; CAA SSL 22). The operator\'s traffic information comes from other pilots\' reports and may be incomplete.';
        toTitle = 'Holding point: ready for departure';
        toX = [['me', cs + ', ready for departure.'], ['atc', cs + ', roger. No reported traffic, ' + WIND(depRw) + '.'], ['me', 'Roger, taking off, ' + cs + '.']];
        toNote = 'Information only: "No reported traffic" means none has been reported to the operator, so keep your own look-out. You decide when to take off (CAP 413 para 4.153).';
      } else if (dT === 'AFIS') {
        firstTitle = 'On the apron: request taxi';
        firstX = [
          ['me', dN + ', ' + cs + ', ' + type + ' at [parking position]' + atisBit + ', request taxi for VFR flight to ' + arrName + ', [number] POB.'],
          ['atc', cs + ', ' + dN + ', taxi holding point [Alpha 1] for runway ' + RW(depRw) + ', ' + CIRCW(depCv) + '' + (atisN ? '' : ', QNH [pressure]') + '.'],
          ['rb', 'Taxi holding point [Alpha 1] runway ' + RW(depRw) + '' + (atisN ? '' : ', QNH [pressure]') + ', ' + cs + '.']];
        firstNote = depRwNote + atisNote + 'Aerodrome Flight Information Service (AFIS, call sign "Information"): in the UK a flight information service officer (FISO) may give taxi instructions to aircraft on the ground up to the runway holding point, but not to aircraft in the air (CAA SSL 22; CAP 413 para 4.76-4.79). Do not ask for "instructions" or "clearance".';
        toTitle = 'Holding point: ready for departure';
        toX = [['me', cs + ', holding point [Alpha 1], ready for departure.'], ['atc', cs + ', roger, no reported traffic, take-off at your discretion, ' + WIND(depRw) + '.'], ['me', 'Taking off runway ' + RW(depRw) + ', ' + cs + '.']];
        toNote = 'Say "ready for departure", not "ready for take-off". "Take-off at your discretion" means the FISO is no longer giving you instructions: it is not a clearance and you decide whether it is safe (CAA SSL 22; CAP 413 Chapter 4 Table 1).';
      } else {
        firstTitle = 'On the apron: request taxi';
        firstX = [
          ['me', dN + ', ' + cs + ', ' + type + ' at [parking position]' + atisBit + ', request taxi for VFR flight to ' + arrName + ', [number] POB.'],
          ['atc', cs + ', taxi holding point [Alpha 1] runway ' + RW(depRw) + '' + (atisN ? '' : ', QNH [pressure]') + '.'],
          ['rb', 'Taxi holding point [Alpha 1] runway ' + RW(depRw) + '' + (atisN ? '' : ', QNH [pressure]') + ', ' + cs + '.']];
        firstNote = depRwNote + atisNote + 'Air traffic control (ATC): the taxi instruction has a clearance limit, normally the holding point of the runway in use. Read back the taxi instruction (CAA SSL 22 "Departure"; CAP 413 Chapter 4).' + sepGround;
        toTitle = 'Holding point: ready for departure, take-off clearance';
        toX = [['me', cs + ', ready for departure.'], ['atc', cs + ', runway ' + RW(depRw) + ', cleared for take-off, ' + WIND(depRw) + '.'], ['rb', 'Runway ' + RW(depRw) + ', cleared for take-off, ' + cs + '.']];
        toNote = 'Say "ready for departure", never "take-off", until you have the clearance. Do not enter the runway without it (CAA SSL 22; CAP 413 Figure 24).';
      }
      calls.push(X({ s: 0, kind: 'departure', title: firstTitle, unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit.why, ut: dT, zone: 'dep', svcType: dT, x: firstX, note: common + firstNote }));
      calls.push(X({ s: 0.03, kind: 'takeoff', title: toTitle, unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit.why, ut: dT, zone: 'dep', svcType: dT, x: toX, note: toNote }));
    }
    var firstCtrl = A.airspace.find(function (x) { return (x.kind === 'CTR' || x.kind === 'CTA' || x.kind === 'TMA') && x.vertical === 'inside' && /[ABCD]/.test(x.cls) &&
      !(dzOn && x.startsInside && x.svc && x.svc.cs === dzU.cs) && !(azOn && x.endsInside && x.svc && x.svc.cs === azU.cs); });
    if (firstCtrl && !dzOn) {
      var fu = firstCtrl.svc;
      calls[0].note = (calls[0].note ? calls[0].note + ' ' : '') + 'Before take-off: your route enters the ' + titleCase(firstCtrl.name) + ' (Class ' + firstCtrl.cls + ') at NM ' + firstCtrl.sIn.toFixed(1) + '. ' +
        (firstCtrl.cls === 'A' ? 'VFR is not allowed in Class A: re-route or change altitude.' : 'Avoid it (re-route around it, or stay below its base where that is allowed) or plan to get a clearance from ' + (fu ? fu.cs + (fu.f ? ' ' + fu.f : '') : 'the controlling unit (check the AIP)') + ' before the boundary.');
    }
    [[depZone, dzOn, 'departure', 'leave'], [arrZone, azOn, 'arrival', 'enter']].forEach(function (q) {
      if (!q[0] || q[1]) return;
      calls.push({ s: q[2] === 'departure' ? 0.3 : Math.max(0.3, q[0].sIn - 3), kind: 'warn', title: 'Airfield inside the ' + titleCase(q[0].name), warn: true, ref: q[0],
        note: 'Your ' + q[2] + ' airfield is inside the ' + titleCase(q[0].name) + ' (Class ' + q[0].cls + ')' + (localZone ? ' and the whole route stays in it' : '') + '. You need a clearance to ' + q[3] + ' the zone; the procedure is local: Check with airfield (UK AIP AD 2.22).' });
    });
    var depAtz = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.startsInside; });
    if (dzOn) {
      /* Tower hands you to the zone's radar/approach unit after departure (CAP 413 Figure 25) */
      var sDH = Math.max(0.4, Math.min(1.2, depAtz ? depAtz.sOut - 0.6 : 1.0, depZone.sOut - 0.8));
      if (!dzSame) calls.push(X({ s: sDH, kind: 'dep-handover', title: 'After departure: handover', unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: dT, zone: 'dep',
        x: [['atc', cs + ', contact ' + dzU.cs + ' on ' + (dzU.f || '[frequency: Check with airfield]') + '.'], ['rb', dzU.cs + ' ' + (dzU.f || '[frequency]') + ', ' + cs + '.']],
        note: 'Keep the squawk you were given. The Tower hands you to ' + dzU.cs + ', which controls the ' + titleCase(depZone.name) + (dzU.why ? ' (' + dzU.why + ')' : '') + '.' }));
    } else if (depAtz) {
      calls.push(X({ s: Math.max(0.2, depAtz.sOut - 0.3), kind: 'leave-atz', title: 'Leaving the ATZ and the frequency', unit: AU(depUnit), f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: UT(depUnit),
        note: !depUnit ? 'Check with airfield: which service you are leaving is not known here.' :
          'Report leaving the ATZ with your position and height (Rule 11, Rules of the Air Regulations 2015; CAA SSL 22), and say which frequency you are changing to (CAA SSL 22: good practice). ' +
          (UT(depUnit) === 'AG' ? 'An air/ground operator only acknowledges: "roger" (CAP 413 Table 3; example "leaving the circuit").' : UT(depUnit) === 'AFIS' ? 'The FISO gives no instructions to aircraft in the air: "roger" (CAA SSL 22).' : 'ATC approves the change: "frequency change approved".'),
        x: [['me', cs + ', leaving the ATZ to the ' + compass16(trackDeg(dep, pointAt(route, depAtz.sOut))) + ', ' + sayAlt(alt0) + ', changing to [next frequency].'],
          ['atc', UT(depUnit) === 'AG' || UT(depUnit) === 'AFIS' ? cs + ', roger.' : cs + ', frequency change approved.']] }));
    }
    /* ---- en-route: one "engagement" per radio unit the route needs (CAP 413 / CAA SSL 22 / UK AIP ENR 2.2) ----
       Each engagement voices: initial call ("pass your message"), the full message, the squawk and its read-back
       (radar units), "identified", the clearance or approval and its read-back, the entering report, the leaving
       report, then either a handover ("contact X on Y", read back) or "squawk 7000, frequency change approved". */
    function fq(u) { return u && u.f ? ' ' + u.f : ''; }
    var places = (opts.places || []).filter(function (p) { return p && isFinite(p.lat) && isFinite(p.lon) && p.name; });
    function nearestPlace(p, maxNm) {
      var best = null;
      places.concat([{ name: depName, lat: dep.lat, lon: dep.lon }, { name: arrName, lat: arr.lat, lon: arr.lon }]).forEach(function (q) {
        var d = distNm(p, q); if (!best || d < best.d) best = { d: d, q: q };
      });
      return best && (maxNm == null || best.d <= maxNm) ? best : null;
    }
    function posAt(s) { /* "3 miles north-east of Reading" from the nearest reporting point / town / airfield */
      var p = pointAt(route, s), b = nearestPlace(p);
      if (!b) return posFrom(s);
      if (b.d < 0.8) return 'overhead ' + b.q.name;
      var nm = Math.max(1, Math.round(b.d));
      return nm + (nm === 1 ? ' mile ' : ' miles ') + compass16(trackDeg(b.q, p)) + ' of ' + b.q.name;
    }
    /* v65: a position report says where you are when the call is actually made. The call can be moved after its text is built
       (spacing, order, handovers), so the position is a token that is filled in from the call's final distance at the end. */
    var P_AT = '\u2063A\u2063', P_FROM = '\u2063F\u2063', P_DIR = '\u2063D\u2063';
    function posDir(s) { var p = pointAt(route, s), d = distNm(p, arr), nm = Math.max(1, Math.round(d)); return nm + (nm === 1 ? ' mile ' : ' miles ') + compass16(trackDeg(arr, p)); }
    function pointName(s) { /* entry / exit point: "at" a VRP or place within 4 NM of the boundary, else a position */
      var b = nearestPlace(pointAt(route, s), 4);
      return b ? 'at ' + b.q.name : posAt(s);
    }
    function hdgAt(s) {
      var l = A.legs.find(function (q) { return s >= q.start - 1e-6 && s <= q.end + 1e-6; }) || A.legs[A.legs.length - 1];
      var h = l.headingM != null ? l.headingM : l.trackM;
      var v = Math.round(((h % 360) + 360) % 360) || 360;
      return ('00' + v).slice(-3);
    }
    function isRadar(u) { return !!u && /(Radar|Approach|Director|Zone|Mil|Control|LARS)$/i.test(u.cs || ''); }
    var floorS = dzOn ? sDH + 0.05 : depAtz ? Math.max(0.2, depAtz.sOut - 0.3) + 0.05 : 0;
    var tenMin = gs * 10 / 60;
    var E = [];
    function addEng(e) {
      /* the same unit for adjoining pieces (a CTR and its CTA, MATZ stubs): one engagement */
      var prev = E.find(function (p) { return p.unit === e.unit && p.type === e.type && e.sIn <= p.sOut + 0.5; });
      /* v62: the same MATZ controller again within the 15 NM call distance (a CMATZ or a MATZ and its stub with a gap):
         you stay on that frequency (UK AIP ENR 2.2 para 2.2.1: "maintain a listening watch ... until the aircraft is
         clear of the MATZ/ATZ"), so it is one engagement, not a second penetration request */
      if (!prev && e.type === 'matz') prev = E.find(function (p) {
        return p.unit === e.unit && p.type === 'matz' && e.sIn <= p.sOut + 15 &&
          !E.some(function (o) { return o !== p && o.type !== 'atz' && o.sIn > p.sOut - 0.01 && o.sIn < e.sIn; });
      });
      if (prev) { prev.sOut = Math.max(prev.sOut, e.sOut); prev.parts.push(e.x); return prev; }
      e.parts = [e.x]; E.push(e); return e;
    }
    /* v62: Lower Airspace Radar Service (LARS) units (UK AIP ENR 1.6 para 4.1.6: position and service radius, or the
       Farnborough LARS areas). LARS is for flights outside controlled airspace (ENR 1.6 para 4.1.1.1). */
    var LARS = (opts.lars || []).filter(function (l) { return l && l.f && l.p; });
    function larsCovers(l, p) {
      if (l.g && l.g.length >= 6) {
        var pj = projector(p.lat), P = [];
        for (var k = 0; k + 1 < l.g.length; k += 2) P.push(pj.fwd(l.g[k], l.g[k + 1]));
        var q = pj.fwd(p.lat, p.lon); return inPoly(q[0], q[1], P);
      }
      return distNm(p, { lat: l.p[0], lon: l.p[1] }) <= (l.r || 30);
    }
    /* the LARS callsign: the UK AIP unit that publishes the same frequency (for example Farnborough LARS West 125.250 =
       "Farnborough Radar", EGLF AD 2.18; Boscombe Down 126.705 = "Boscombe Zone", ENR 2.2); otherwise Check with airfield */
    function larsUnit(l) {
      var nm = String(l.u).replace(/\s+LARS.*$/i, '').replace(/\s*\(.*\)\s*$/, '').trim(), first = nm.split(' ')[0].toLowerCase(), hit = null;
      (opts.airspaces || []).some(function (a) { if (a.s && a.s[1] === l.f && String(a.s[0]).toLowerCase().indexOf(first) === 0) { hit = { cs: a.s[0], why: 'callsign from the UK AIP unit on the same frequency' }; return true; } return false; });
      if (!hit) Object.keys(ADM).some(function (k) { var d = ADM[k]; return [d.aero, d.app].some(function (u) { if (u && u[1] === l.f && String(u[0]).toLowerCase().indexOf(first) === 0) { hit = { cs: u[0], why: 'UK AIP AD 2.18 ' + k }; return true; } return false; }); });
      var cs = hit ? hit.cs : nm + ' [callsign: Check with airfield]';
      return { cs: cs, f: l.f, src: 'AIP', svc: 'LARS', why: 'UK AIP ENR 1.6 para 4.1.6 LARS: ' + l.u + ' ' + l.f + (l.h ? ' (hours ' + l.h + ')' : '') + (hit ? '; ' + hit.why : '; callsign not confirmed in this app\'s AIP data: Check with airfield') };
    }
    function larsAt(s) { var p = pointAt(route, s), best = null; LARS.forEach(function (l) { if (larsCovers(l, p)) { var d = distNm(p, { lat: l.p[0], lon: l.p[1] }); if (!best || d < best.d) best = { d: d, l: l }; } }); return best ? best.l : null; }
    /* v62 arrival join point. To an approach/radar unit: 15 NM or 5 minutes flying time from the ATZ boundary, whichever
       is greater (CAA Safety Sense Leaflet 22, CAP 3275 July 2026, "Arrival"). To a Tower, AFIS or air/ground station:
       within 10 NM of the aerodrome (CAP 413 Edition 24 para 2.6: those frequencies are used "in any event within 10 NM
       and 3,000 ft"; SSL 22's AFIS example calls "10 NM south of Duxford"). */
    var arrAtzR = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.endsInside; });
    var arrIsApp = !!(arrUnit && (arrUnit.svc === 'APP' || /(Approach|Radar|Director)$/.test(arrUnit.cs || '')));
    var sJoinRule = arrIsApp ? (arrAtzR ? arrAtzR.sIn : total) - Math.max(15, nmBefore(arrAtzR ? arrAtzR.sIn : total, 5)) : total - 10;
    var joinRule = arrIsApp ? '15 NM or 5 minutes flying time from the ATZ boundary, whichever is greater (CAA SSL 22, Arrival)' : 'within 10 NM of the aerodrome (CAP 413 para 2.6)';
    var basicDone = false;
    A.airspace.forEach(function (x) {
      if (x.startsInside && x.kind === 'ATZ') return;
      if (x.endsInside && x.kind === 'ATZ') return;
      var ctrl = (x.kind === 'CTR' || x.kind === 'CTA' || x.kind === 'TMA');
      var u = x.svc;
      /* the zone you depart from / arrive into, and the same unit's adjoining CTA pieces: one engagement each */
      if (ctrl && x.vertical === 'inside' && u && dzOn && x.startsInside && u.cs === dzU.cs) {
        addEng({ type: 'depzone', unit: dzU.cs, u: dzU, x: depZone, sIn: 0, sOut: x.sOut, name: depZone.name }); return;
      }
      if (ctrl && x.vertical === 'inside' && u && azOn && x.endsInside && u.cs === azU.cs) {
        addEng({ type: 'arrzone', unit: azU.cs, u: azU, x: arrZone, sIn: Math.max(x.sIn, dzOn && x.startsInside ? depZone.sOut : 0), sOut: total, name: arrZone.name }); return;
      }
      if (x.vertical !== 'inside') {
        if (!basicDone && ctrl && x.vertical === 'below' && /[CD]/.test(x.cls) && u) {
          basicDone = true;
          /* v62: below controlled airspace, a radar service outside CAS comes from the LARS unit where one covers you
             (UK AIP ENR 1.6 para 4.1); the zone's own frequency can be a transit-request line only (for example Farnborough
             133.440 "Dedicated VFR/SVFR transit request frequency", EGLF AD 2.18) */
          var sB0 = Math.max(0.5, x.sIn - 3), lb0 = null;
          for (var sb = sB0; sb <= x.sOut && !lb0; sb += 0.5) { lb0 = larsAt(sb); if (lb0) sB0 = sb; }
          var bu = lb0 ? larsUnit(lb0) : u;
          addEng({ type: 'basic', unit: U(bu), u: bu, x: x, sIn: lb0 ? sB0 : Math.max(0.5, x.sIn - 3), sOut: x.sOut, name: x.name, ctaUnit: U(u) });
        }
        if (x.vertical === 'below' && x.margin <= 500 && (ctrl || x.kind === 'D' || x.kind === 'R' || x.kind === 'P')) {
          calls.push({ s: Math.max(0.3, x.sIn - 1), kind: 'warn', title: 'Airspace base close above', warn: true, ref: x,
            note: x.name + ', a ' + (x.cls ? 'Class ' + x.cls + ' ' : '') + x.kindName + ', starts at ' + limitText(x.lo) + ', only ' + x.margin + ' ft above you. Do not climb.' });
        }
        return;
      }
      if (ctrl && x.cls === 'A') {
        calls.push({ s: Math.max(0.3, x.sIn - 2), kind: 'warn', title: 'Class A ahead: VFR not allowed', warn: true, danger: true, ref: x,
          note: 'Your planned altitude puts you inside ' + x.name + ' (Class A). VFR flight is not allowed. Descend below ' + limitText(x.lo) + ' or re-route.' });
        return;
      }
      if (ctrl && /[BCD]/.test(x.cls)) {
        addEng({ type: 'transit', unit: U(u), u: u, x: x, sIn: x.sIn, sOut: x.sOut, name: x.name });
        calls.push({ s: Math.max(0.3, x.sIn - 0.5), kind: 'warn', title: 'Controlled airspace boundary', warn: true, ref: x,
          note: 'Boundary of ' + x.name + ' (Class ' + x.cls + ') ahead. No clearance yet? Hold clear: orbit or turn away before the boundary.' });
        return;
      }
      if (x.kind === 'ATZ') { addEng({ type: 'atz', unit: U(u), u: u, x: x, sIn: x.sIn, sOut: x.sOut, name: x.name }); return; }
      if (x.kind === 'MATZ') { addEng({ type: 'matz', unit: U(u), u: u, x: x, sIn: x.sIn, sOut: x.sOut, name: x.name }); return; }
      if (x.kind === 'RMZ') { addEng({ type: 'rmz', unit: U(u), u: u, x: x, sIn: x.sIn, sOut: x.sOut, name: x.name }); return; }
      if (x.kind === 'D' || x.kind === 'R' || x.kind === 'P') {
        calls.push({ s: Math.max(0.3, x.sIn - 3), kind: 'warn', title: x.kindName + ' ahead', warn: true, danger: x.kind !== 'D', ref: x,
          note: x.name + ': ' + (x.kind === 'D' ? 'check if it is active (NOTAMs / AIP ENR 5.1) and use the Danger Area Crossing Service (DACS) or Danger Area Activity Information Service (DAAIS) where the AIP shows one (check AIP: the unit is not in this app\'s data). If active, go around it.' : (x.kind === 'P' ? 'flight prohibited. Re-route.' : 'flight restricted. Check the AIP conditions or re-route.')) });
        return;
      }
      if (x.kind === 'TMZ') {
        calls.push({ s: Math.max(0.3, x.sIn - 3), kind: 'warn', title: x.kindName + ' ahead', warn: true, ref: x,
          note: x.name + ': transponder (Mode S) on with altitude (ALT) before entering. No radio call is required for a TMZ unless the AIP gives a listening frequency (check AIP).' });
      }
    });
    /* en route with nobody to talk to: a Basic Service from a Lower Airspace Radar Service (LARS) unit in range */
    var sJoin0 = Math.max(0.5, sJoinRule);
    if (!E.some(function (e) { return e.type !== 'atz'; }) && opts.lars && opts.lars.length && total > 15) {
      var mid = pointAt(route, total / 2), lb = null;
      LARS.forEach(function (l) { var d = distNm(mid, { lat: l.p[0], lon: l.p[1] }); if (larsCovers(l, mid) && (!lb || d < lb.d)) lb = { d: d, l: l }; });
      /* none covers the middle of the route: the first unit whose service area the route enters */
      if (!lb) { var sF = null; LARS.forEach(function (l) { for (var sq = floorS + 0.6; sq < sJoin0 - 1 && (sF == null || sq < sF); sq += 0.25) { if (larsCovers(l, pointAt(route, sq))) { sF = sq; lb = { d: 0, l: l }; break; } } }); }
      if (lb) {
        var lu = larsUnit(lb.l);
        /* v62: request it when you are inside that unit's published service radius or area (UK AIP ENR 1.6 para 4.1.6),
           not on take-off */
        var sL = null;
        for (var sq = floorS + 0.6; sq < sJoin0 - 1; sq += 0.25) { if (larsCovers(lb.l, pointAt(route, sq))) { sL = sq; break; } }
        if (sL != null) E.push({ type: 'lars', unit: lu.cs, u: lu, x: null, sIn: sL, sOut: sJoin0 - 0.5, name: 'LARS', parts: [] });
      }
    }
    E = E.filter(function (e) { return e.type !== 'basic' || !E.some(function (o) { return o !== e && o.type !== 'basic' && (o.unit === e.unit || o.unit === e.ctaUnit); }); });
    E.sort(function (a, b) { return a.sIn - b.sIn; });
    /* an ATZ inside a zone you are transiting: you are on the zone controller's frequency, so no separate call is
       voiced; the honest advice is to route clear of it or ask the controller (check AIP for local procedures) */
    E = E.filter(function (e) {
      if (e.type !== 'atz') return true;
      var host = E.find(function (t) { return (t.type === 'transit' || t.type === 'depzone' || t.type === 'arrzone') && t.sIn <= e.sIn + 0.05 && t.sOut >= e.sOut - 0.05; });
      /* v62: an ATZ inside a MATZ you are crossing: one call to the MATZ controller, "request MATZ (and ATZ) penetration"
         (UK AIP ENR 2.2 para 2.2.1); the controller can get the ATZ permission for you (ENR 2.2 para 2.2.3) */
      var mh = !host && E.find(function (t) { return t.type === 'matz' && t.sIn <= e.sIn + 0.05 && t.sOut >= e.sOut - 0.05; });
      if (mh) { (mh.atzs = mh.atzs || []).push(e); return false; }
      if (!host) return true;
      calls.push({ s: Math.max(0.3, e.sIn - 1.5), kind: 'warn', title: 'ATZ inside the ' + titleCase(host.name), warn: true, ref: e.x,
        note: 'Your line clips the ' + titleCase(e.name) + ' (' + e.unit + fq(e.u) + ') while you are in the ' + titleCase(host.name) + ' with ' + host.unit + '. Rule 11 still applies to the ATZ. Simplest: adjust the route to stay clear of it. Otherwise ask ' + host.unit + ' before the ATZ (check AIP for any local arrangement).' });
      return false;
    });
    /* when each engagement's first call is made */
    E.forEach(function (e) {
      if (e.type === 'depzone') { e.sCall = sDH + 0.4; e.handed = dzSame ? null : 'tower'; return; }
      /* v62 trigger points, measured back along the route from where the line crosses the boundary:
         MATZ: 15 NM or 5 minutes flying time, whichever is greater (UK AIP ENR 2.2 para 2.2.1, AIRAC 2612; CAP 413
           Edition 24 para 10.73 says "whichever is the sooner": the same point, the one you reach first).
         Control zone / area transit and zone entry: about 10 minutes flying time before the boundary (CAA SSL 22,
           "Transit of Controlled Airspace": "request a transit around 10 minutes flying time from the airspace boundary").
         ATZ transit and RMZ: 5 NM before the boundary, inside the CAP 413 para 2.6 range for Tower, AFIS and air/ground
           frequencies (within 10 NM of the aerodrome) and before entry (Rule 11; CAP 413 para 9.50 for an RMZ).
         LARS: where the route enters the unit's service area (ENR 1.6 para 4.1.6). Basic Service below a CTA: 3 NM before.
         Never before you have left the departure ATZ; never after the boundary. */
      var lead = e.type === 'matz' ? Math.max(15, nmBefore(e.sIn, 5)) : e.type === 'transit' || e.type === 'arrzone' ? nmBefore(e.sIn, 10) : e.type === 'lars' || e.type === 'basic' ? 0 : 5;
      e.lead = lead;
      e.rule = e.type === 'matz' ? '15 NM or 5 minutes flying time before the MATZ boundary, whichever is greater (UK AIP ENR 2.2 para 2.2.1; CAP 413 para 10.73)'
        : e.type === 'transit' ? 'about 10 minutes flying time before the controlled airspace boundary (CAA SSL 22, Transit of Controlled Airspace)'
        : e.type === 'arrzone' ? 'about 10 minutes flying time before the control zone boundary (CAA SSL 22)'
        : e.type === 'atz' ? '5 NM before the ATZ boundary, within 10 NM of the aerodrome (CAP 413 para 2.6; Rule 11)'
        : e.type === 'rmz' ? '5 NM before the RMZ boundary: two-way contact before entering (CAP 413 para 9.50)'
        : e.type === 'lars' ? 'once inside the LARS unit\'s service area (UK AIP ENR 1.6 para 4.1.6)'
        : 'a Basic Service is optional; asked for 3 NM before passing under the controlled airspace';
      e.sCall = Math.max(floorS + 0.6, 0.3, e.sIn - lead);
      e.short = e.type !== 'lars' && e.type !== 'basic' && e.sIn - lead < floorS + 0.6 - 0.05;
    });
    var arrEng = azOn ? { type: 'arrival', unit: AU(cctUnit), u: cctUnit, sCall: total - 0.5 } : { type: 'arrival', unit: AU(arrUnit || scArrUnit), u: arrUnit || scArrUnit, sCall: Math.min(sJoin0, total - 0.5) };
    var arrAtz0 = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.endsInside; });
    function relAt(e, nx) {
      if (e.type === 'arrzone') { /* "field in sight" then "contact Tower" a little before the ATZ */
        var eIn = dzOn && e.sIn <= depZone.sOut + 0.05 ? arrZone.sIn : e.sIn;
        return { stillIn: true, s: Math.min(total - 1.3, Math.max(eIn + 0.8, (arrAtz0 ? arrAtz0.sIn : total) - 2.5)) };
      }
      var hasEnt = e.type === 'transit' || e.type === 'matz' || e.type === 'atz' || e.type === 'rmz' || e.type === 'depzone';
      /* hand over inside only when the next airspace adjoins this one; otherwise report leaving first */
      var stillIn = hasEnt && nx.sCall < e.sOut - 0.3 && nx.type !== 'arrival' && nx.sIn != null && nx.sIn <= e.sOut + 3;
      return { stillIn: stillIn, s: hasEnt ? (stillIn ? Math.min(e.sOut - 0.2, Math.max(e.sIn + 0.4, nx.sCall - 0.4, nx.sIn - 4)) : e.sOut) : Math.max(e.sCall + 1.5, nx.sCall - 0.5) };
    }
    E.forEach(function (e, i) {
      var nx = E[i + 1] || arrEng, r = relAt(e, nx);
      e.rel = r; if (r.stillIn && (nx !== arrEng || e.type === 'arrzone')) nx.handed = e;
      if (nx.sCall < r.s + 0.4 || r.stillIn) nx.sCall = r.s + 0.4; /* handed over: the next unit is called straight after */
    });
    E.forEach(function (e, i) {
      var u = e.u, ut = UT(u), radar = isRadar(u) || e.type === 'transit';
      var nx = E[i + 1] || arrEng;
      var name = titleCase(e.name), zn = e.type === 'transit' ? (e.x.kind === 'CTR' ? 'zone' : 'controlled airspace') : e.type === 'matz' ? 'MATZ' : e.type === 'atz' ? 'ATZ' : e.type === 'rmz' ? 'RMZ' : '';
      var cmatz = e.type === 'matz' && /\//.test(e.name);
      var base = { unit: e.unit, f: F(u), src: S(u), why: u && u.why, ref: e.x, ut: radar ? 'ATC' : ut, eng: i, engType: e.type, engName: e.name };
      if (e.type !== 'lars' && e.type !== 'basic' && e.type !== 'depzone') base.bnd = e.sIn;
      function push(o) {
        var c = Object.assign({}, base, o);
        /* v62: the initial call and the clearance always come before the boundary (when there is room after departure) */
        if (base.bnd != null && (c.phase === 'call' || c.phase === 'clear') && e.sIn > floorS + 0.8) c.capS = e.sIn - (c.phase === 'call' ? 0.45 : 0.2);
        if (c.phase === 'call' || c.phase === 'clear') c.short = !!e.short;
        if (c.phase === 'call') c.rule = e.rule;
        calls.push(X(c));
      }
      var atzs = e.type === 'matz' && e.atzs && e.atzs.length ? e.atzs : null;
      var atzNames = atzs ? atzs.map(function (a) { return titleCase(String(a.name).replace(/\s*ATZ$/i, '')); }).join(' and ') : '';
      var ent = e.type === 'transit' || e.type === 'matz' || e.type === 'atz' || e.type === 'rmz' ? pointName(e.sIn) : null;
      var ext = ent ? pointName(e.sOut) : null;
      var altE = e.x ? sayAlt(e.x.alt) : sayAlt(altAt(route, e.sCall));
      /* 1. initial call, message, squawk */
      var req = e.type === 'transit' ? 'request Basic Service and zone transit' : e.type === 'matz' ? 'request Basic Service and MATZ ' + (atzs ? 'and ATZ ' : '') + 'penetration'
        : e.type === 'atz' ? 'request ATZ transit' : 'request Basic Service';
      var msg = flt + ', ' + P_AT + ', altitude ' + altE + ', QNH [pressure], VFR, ' +
        (e.type === 'transit' ? 'request transit of the ' + name + ' entering ' + ent + ', leaving ' + ext :
          e.type === 'matz' ? 'heading ' + hdgAt(e.sCall) + ' degrees, request penetration of the ' + name + ' MATZ' + (cmatz ? ' (combined MATZ)' : '') + (atzs ? ' and the ' + atzNames + ' ATZ' : '') :
          e.type === 'atz' ? 'request transit of your ATZ' :
          e.type === 'rmz' ? 'tracking ' + arrName + ', will enter the ' + name + ' ' + ent :
          'tracking ' + arrName) + '.';
      /* where you enter the arrival zone: the CTR boundary when you are already in the same unit's CTA from the
         departure end, otherwise the first boundary of that unit's controlled airspace */
      var entS = e.type === 'arrzone' ? (dzOn && e.sIn <= depZone.sOut + 0.05 ? arrZone.sIn : e.sIn) : null;
      var azWords = e.type === 'arrzone' ? (entS >= arrZone.sIn - 0.3 ? zoneTitle(arrZone) : 'controlled airspace') : '';
      var azVrp = e.type === 'arrzone' ? zoneVrp(arrAd, entS) : null;
      var azVia = azVrp ? 'via ' + azVrp.name : 'via ' + CHKIN;
      var atisA = arrAd && arrAd.atis;
      if (e.type === 'arrzone') {
        req = 'request Basic Service and zone entry';
        msg = flt + ', ' + P_AT + ', altitude ' + altE + ', QNH [pressure], VFR' + (atisA ? ', information [letter]' : '') + ', inbound for landing, request zone entry ' + azVia + '.';
      }
      var xIc = e.type === 'atz' ? icaoOfName(e.name) : null, xRw = xIc ? pickRwy(xIc, (pointAt(route, e.sIn) || {}).track) : null, xCv = cvOf(xIc, xRw);
      var xs = [['me', U(u) + ', ' + cs + ', ' + req + '.'], ['atc', cs + ', ' + U(u) + ', pass your message.'], ['me', msg]];
      var svcConfirm = e.type === 'basic' || e.type === 'lars';
      if (e.type === 'depzone') { /* CAP 413 Figure 25: the departure report to the zone's approach/radar unit */
        xs = [['me', U(u) + ', ' + cs + ', airborne runway ' + RW(depRw) + ', climbing to altitude ' + sayAlt(alt0) + ', QNH [pressure], en-route ' + (dzVrp ? dzVrp.name : arrName) + '.'],
          ['atc', cs + ', ' + U(u) + ', roger, report at the zone boundary.'], ['rb', 'Wilco, ' + cs + '.']];
      } else if (e.handed) {
        /* Handed over ("contact X on Y" from the previous controller): no new freecall and no new request.
           CAP 413 (Edition 24) para 3.26: "Unless otherwise instructed or paragraph 3.25 applies, when changing
           communication channel to an ATC unit (including changes within the same ATS unit), the initial call on the
           new channel shall include aircraft identification and level only."
           CAP 413 para 2.57-2.60: transfer of communication gives the unit and the frequency; the pilot reads back.
           CAA SSL 22: "Avoid unnecessary 'filler' words such as 'this is', 'and' or 'with you' at the start of
           transmissions" - so the call is callsign and level, not "... with you".
           The squawk is kept (the code is part of the coordination) unless the new controller gives a new one. */
        xs = [['me', U(u) + ', ' + cs + ', altitude ' + altE + '.'], ['atc', cs + ', ' + U(u) + ', roger' + (svcConfirm ? ', Basic Service.' : '.')]]
          .concat(svcConfirm ? [['rb', 'Basic Service, ' + cs + '.']] : []);
      } else if (e.type === 'atz') {
        xs = xs.concat(ut === 'TWR' || ut === 'ATC' ? [
          ['atc', cs + ', cleared to cross the ATZ, not above altitude ' + altE + ', QNH [pressure], report entering the ATZ.'],
          ['rb', 'Cleared to cross the ATZ, not above altitude ' + altE + ', QNH [pressure], wilco, ' + cs + '.']
        ] : ut === 'AFIS' ? [
          ['atc', cs + ', runway ' + RW(xRw) + ' in use, QNH [pressure], [traffic information], report entering the ATZ.'],
          ['rb', 'Runway ' + RW(xRw) + ', QNH [pressure], wilco, ' + cs + '.']
        ] : [
          ['atc', cs + ', runway ' + RW(xRw) + ', ' + CIRCW(xCv) + ', QNH [pressure], [reported traffic].'],
          ['rb', 'Runway ' + RW(xRw) + ', QNH [pressure], ' + cs + '.']
        ]);
      } else if (radar) {
        xs = xs.concat([['atc', cs + ', roger, Basic Service, squawk [code].'], ['rb', 'Basic Service, squawk [code], ' + cs + '.']]);
      } else {
        xs = xs.concat([['atc', cs + ', roger, Basic Service.'], ['rb', 'Basic Service, ' + cs + '.']]);
      }
      var handedBy = e.handed === 'tower' ? AU(depUnit) : (e.handed && e.handed.unit) || null;
      var handNote = e.handed && e.type !== 'depzone' ? 'Handed over by ' + handedBy + ': your first call on the new frequency is your callsign and level only (CAP 413 para 3.26). Keep squawking your code unless ' + U(u) + ' gives you a new one. ' : '';
      push({ s: e.sCall, kind: e.type === 'transit' ? 'transit' : e.type === 'matz' ? 'matz' : e.type === 'atz' ? 'atz' : e.type === 'rmz' ? 'rmz' : e.type === 'depzone' ? 'depzone' : e.type === 'arrzone' ? 'arrzone' : 'basic', phase: 'call', handed: !!e.handed,
        title: e.handed && e.type !== 'depzone' ? 'Handed over: first call' : e.type === 'depzone' ? 'Airborne: departure report' : e.type === 'arrzone' ? 'Zone entry request' : e.type === 'transit' ? 'Zone transit request' : e.type === 'matz' ? 'MATZ penetration request' : e.type === 'atz' ? 'ATZ transit request' : e.type === 'rmz' ? 'RMZ: radio contact' : 'Basic Service', x: xs,
        note: handNote + (e.type === 'depzone' ? 'Departure report to ' + U(u) + ' (CAP 413 Figure 25). You are still inside the ' + titleCase(depZone.name) + ' under your departure clearance: stay on it until you pass the zone boundary ' + (dzVrp ? 'at ' + dzVrp.name : '(' + CHK + ')') + '.'
          : e.type === 'arrzone' ? 'Class ' + e.x.cls + ' control zone around ' + arrName + ', boundary at NM ' + e.sIn.toFixed(1) + '. Call about 10 minutes before the boundary and stay outside until you hear "cleared to enter". ' + (atisA ? 'Listen to ' + atisA[0] + ' ' + atisA[1] + ' (ATIS, UK AIP AD 2.18 ' + arr.icao + ') first and give the information letter. ' : '') + (azVrp ? 'Entry VRP ' + azVrp.name + ' (NATS AIS VRP list for ' + arr.icao + ') is the published point nearest where your line enters the zone; ATC may route you differently. ' : 'No published VRP lies near where your line enters the zone: Check with airfield for the entry route. ') + (arrAd && arrAd.vfr ? 'UK AIP AD 2.22 ' + arr.icao + ': "' + arrAd.vfr + '"' : '')
          : e.type === 'transit' ? 'Class ' + e.x.cls + ' ' + e.x.kindName + ' from ' + limitText(e.x.lo) + ' to ' + limitText(e.x.hi) + ', boundary at NM ' + e.sIn.toFixed(1) + (e.handed ? '. ' : '. Call about 10 minutes before the boundary (CAA SSL 22). ') + 'Remain outside until you hear "cleared to cross". Plan B: route around, or below the base if the base allows.'
          : e.type === 'matz' ? (e.handed ? '' : 'Call ' + U(u) + ' when 15 NM or 5 minutes flying time from the MATZ boundary, whichever is greater (UK AIP ENR 2.2 para 2.2.1). ') + (atzs ? 'The ' + atzNames + ' ATZ lies inside this MATZ: ask for MATZ and ATZ penetration in the same call; the controller can get the ATZ permission for you (UK AIP ENR 2.2 para 2.2.3). ' : '') + 'A MATZ is not controlled airspace for civil pilots, but a penetration service is strongly recommended.' + (cmatz ? ' This is a combined MATZ (CMATZ): one call to the controlling unit published in ENR 2.2 covers the whole CMATZ.' : '') + ' The ATZ inside the MATZ is separate: MATZ penetration approval does not include it; you need permission to enter the ATZ itself.'
          : e.type === 'atz' ? 'Rule 11: ATC permission, or AFIS/air-ground information, before entering the ATZ in its hours.'
          : e.type === 'rmz' ? 'Radio Mandatory Zone (RMZ): two-way contact before entering, and keep listening while inside.'
          : e.type === 'lars' ? 'Lower Airspace Radar Service (LARS): optional Basic Service en route. ' + (u && u.why ? u.why : '')
          : 'Below ' + e.name + ' (base ' + limitText(e.x.lo) + '). A Basic Service is optional in Class G.') });
      /* 2. identified + clearance / approval (a short while later, as the controller works it) */
      var sClr = Math.min(Math.max(e.sCall + 1.2, e.sIn - 3), Math.max(e.sCall + 0.6, e.sIn - 0.8));
      if (e.sIn > e.sCall + 0.35) sClr = Math.max(e.sCall + 0.15, Math.min(sClr, e.sIn - 0.2)); /* v62: cleared before the boundary */
      if (e.type === 'transit') {
        var clr = 'cleared to cross the ' + zn + ', VFR, not above altitude ' + altE + ', QNH [pressure]';
        push({ s: sClr, kind: 'transit', phase: 'clear', title: 'Clearance', x: [
          ['atc', cs + (e.handed ? '' : ', identified ' + P_AT) + ', ' + clr + ', report entering the ' + zn + ' ' + ent + '.'],
          ['rb', titleCase(clr.charAt(0)) + clr.slice(1) + ', wilco, ' + cs + '.']],
          note: 'Read back the clearance in the order given, with any altitude limits. Do not enter until you have it.' });
      } else if (e.type === 'matz') {
        var ad = titleCase(e.name.split('/')[0]), mIc = icaoOfName(e.name.split('/')[0]), mRw = mIc ? pickRwy(mIc, (pointAt(route, e.sIn) || {}).track) : null;
        var MQ = mRw && mRw.elev != null ? ' on ' + ad + ' QFE ' + QFEV(mRw) + ' hectopascals' : ', [QFE: Check with airfield]';
        push({ s: sClr, kind: 'matz', phase: 'clear', title: 'MATZ penetration approved', x: [
          ['atc', cs + (e.handed ? '' : ', identified ' + P_AT) + ', MATZ ' + (atzs ? 'and ATZ ' : '') + 'penetration approved at [height]' + MQ + ', report entering the MATZ.'],
          ['rb', 'MATZ ' + (atzs ? 'and ATZ ' : '') + 'penetration approved at [height]' + MQ + ', wilco, ' + cs + '.']],
          note: 'Set the QFE you are given (height above the military aerodrome) and fly the height approved. Wording from CAA SSL 22 (CAP 3275).' });
      } else if (e.type === 'arrzone') {
        var aclr = 'cleared to enter ' + (azWords === 'controlled airspace' ? '' : 'the ') + azWords + ' ' + azVia + ', VFR, not above altitude ' + altE + ', QNH [pressure]';
        push({ s: sClr, kind: 'arrzone', phase: 'clear', title: 'Zone entry clearance', x: [
          ['atc', cs + (e.handed ? '' : ', identified ' + P_AT) + ', ' + aclr + ', report ' + (azVrp ? 'at ' + azVrp.name : 'entering ' + (azWords === 'controlled airspace' ? 'controlled airspace' : 'the zone')) + '.'],
          ['rb', aclr.charAt(0).toUpperCase() + aclr.slice(1) + ', wilco, ' + cs + '.']],
          note: 'Read back the clearance in full (CAP 413 para 2.69). Do not enter the zone until you have it.' });
      } else if (radar && e.type !== 'atz' && e.type !== 'depzone' && !e.handed) {
        push({ s: sClr, kind: 'basic', phase: 'clear', title: 'Identified', x: [['atc', cs + ', identified ' + P_AT + ', Basic Service.'], ['rb', 'Basic Service, ' + cs + '.']] });
      }
      /* 3. entering */
      if (e.type === 'arrzone') {
        push({ s: entS, kind: 'arrzone', phase: 'enter', title: 'Entering the zone', x: [
          ['me', azVrp ? cs + ', ' + azVrp.name + ', altitude ' + altE + '.' : cs + ', entering ' + (azWords === 'controlled airspace' ? 'controlled airspace ' : 'the zone ') + P_AT + ', altitude ' + altE + '.'],
          ['atc', cs + ', roger, report field in sight.'], ['rb', 'Wilco, ' + cs + '.']] });
      }
      if (ent) {
        push({ s: e.sIn, kind: e.type === 'transit' ? 'transit' : e.type, phase: 'enter', title: 'Entering the ' + zn, x:
          e.type === 'transit' ? [['me', cs + ', entering the ' + zn + ' ' + ent + '.'], ['atc', cs + ', roger, radar control service, report leaving the ' + zn + ' ' + ext + '.'], ['rb', 'Radar control service, wilco, ' + cs + '.']]
          : e.type === 'rmz' ? [['me', cs + ', entering the RMZ ' + ent + ', ' + altE + '.'], ['atc', cs + ', roger, report leaving the RMZ.'], ['rb', 'Wilco, ' + cs + '.']]
          : (ut === 'AG' && e.type === 'atz') ? [['me', cs + ', entering the ATZ from the ' + sideAt(e.sIn) + ', ' + altE + '.'], ['atc', cs + ', roger.']]
          : [['me', cs + ', entering the ' + zn + (e.type === 'atz' ? ' from the ' + sideAt(e.sIn) : '') + ', ' + altE + '.'], ['atc', cs + ', roger, report leaving' + (e.type === 'atz' ? ' the ATZ' : '') + '.'], ['rb', 'Wilco, ' + cs + '.']] });
      }
      /* 4. leaving / handover */
      var nx1 = E[i + 1] || arrEng; /* the very next engagement (same unit: carry on, no handover) */
      if (nx1.unit === e.unit && nx1 !== arrEng) return;
      var stillIn = e.rel.stillIn, sRel = e.rel.s; /* stillIn: the next unit is needed before you are out */
      if (sRel > total - 0.3) return;
      var nxt = nx.unit + fq(nx.u);
      var lx;
      if (e.type === 'arrzone') { /* CAP 413 Figure 29: radar hands you to the Tower */
        if (nx.unit === e.unit) return;
        push({ s: sRel, kind: 'handover', phase: 'leave', title: 'Handover to ' + nx.unit, x: [
          ['me', cs + ', field in sight.'], ['atc', cs + ', contact ' + nx.unit + ' on ' + ((nx.u && nx.u.f) || '[frequency: Check with airfield]') + '.'], ['rb', nxt + ', ' + cs + '.']],
          note: 'Keep your squawk. Stay inside your zone clearance until ' + nx.unit + ' gives you joining instructions.' });
        return;
      }
      /* v65: a radar controller only hands you to a unit it can coordinate with ("contact"): another radar or Tower unit.
         An air/ground radio or AFIS unit is not told about you, so you leave with "squawk 7000, frequency change approved" */
      var nxCoord = !!(nx.u && UT(nx.u) !== 'AG' && UT(nx.u) !== 'AFIS' && UT(nx.u) !== 'SC');
      if ((e.type === 'transit' || e.type === 'depzone') && stillIn && nxCoord) {
        lx = [['atc', cs + ', contact ' + nx.unit + (nx.u && nx.u.f ? ' on ' + nx.u.f : '') + '.'], ['rb', nxt + ', ' + cs + '.']];
      } else if ((ent || e.type === 'depzone') && !stillIn) {
        var leave = e.type === 'depzone' ? ['me', cs + ', passing the zone boundary' + (dzVrp ? ' at ' + dzVrp.name : '') + ', ' + sayAlt(alt0) + '.'] : ['me', cs + ', leaving the ' + zn + (e.type === 'transit' ? ' ' + ext : ' to the ' + compass16(trackDeg(pointAt(route, Math.max(0, e.sOut - 0.2)), pointAt(route, Math.min(total, e.sOut + 0.2))))) + ', ' + altE + '.'];
        var handNow = nx.sCall <= e.sOut + 2 && nxCoord;
        lx = [leave].concat(radar ? (handNow && (e.type === 'transit' || e.type === 'depzone')
          ? [['atc', cs + ', roger, contact ' + nx.unit + (nx.u && nx.u.f ? ' on ' + nx.u.f : '') + '.'], ['rb', nxt + ', ' + cs + '.']]
          : [['atc', cs + ', roger, squawk 7000, frequency change approved.'], ['rb', 'Squawk 7000, frequency change approved, ' + cs + '.'], ['me', cs + ', changing to ' + nxt + '.'], ['atc', cs + ', roger.']])
          : [['atc', cs + ', roger.'], ['me', cs + ', changing to ' + nxt + '.'], ['atc', cs + ', roger.']]);
      } else {
        lx = [['me', cs + ', request frequency change to ' + nxt + '.']].concat(radar
          ? [['atc', cs + ', squawk 7000, frequency change approved.'], ['rb', 'Squawk 7000, frequency change approved, ' + cs + '.']]
          : [['atc', cs + ', frequency change approved.'], ['rb', 'Frequency change approved, ' + cs + '.']]);
      }
      /* a coordinated handover ("contact X on Y") means the next unit's first call is the short one (CAP 413 para 3.26);
         after "squawk 7000, frequency change approved" the next call is a fresh freecall with the full message */
      if (lx.some(function (q) { return q[0] === 'atc' && /, (roger, )?contact /.test(q[1]); })) nx.handed = e;
      if (e.type === 'depzone') zn = 'zone';
      push({ s: sRel, kind: 'handover', phase: 'leave', title: stillIn || !(ent || e.type === 'depzone') ? 'Handover to ' + nx.unit : 'Leaving the ' + zn, x: lx,
        note: (stillIn ? 'You need ' + nx.unit + ' before you are out of the ' + name + '. The controller normally hands you over ("contact ..."); if not, ask: "request frequency change to ' + nxt + '". ' : '') +
          (nx.handed === e ? 'This is a handover ("contact", CAP 413 para 2.57-2.60): keep your squawk, read back the unit and frequency, and make your first call to ' + nx.unit + ' your callsign and level only (CAP 413 para 3.26).'
            : 'Squawk 7000 (conspicuity) when a radar unit releases you, unless told to keep your code or given a frequency monitoring code. Tell the unit before you leave its frequency (CAA SSL 22). After "frequency change approved" your next call is a fresh call with your full details.') });
    });
    (A.near || []).forEach(function (n) {
      if (n.kind === 'D' || n.kind === 'R' || n.kind === 'P') {
        calls.push({ s: Math.max(0.3, n.s - 3), kind: 'warn', title: 'Passing close to a ' + n.kindName, warn: true, ref: n,
          note: 'You pass ' + n.d.toFixed(1) + ' NM from ' + n.name + '. Keep clear; check if it is active.' });
      }
    });
    /* Arrival */
    var arrAtz = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.endsInside; });
    var sJ = Math.max(0.5, sJoinRule);
    if (total > 1 && scArrOn) {
      /* v69: SafetyCom blind arrival calls (CAP 413 para 4.194 joining, 4.195 circuit); the join call is within 10 NM of the strip */
      var aTr = arrName + ' Traffic', aWhy = 'SafetyCom 135.480 MHz: no ground station, blind calls, no reply (CAP 413 para 4.179, 4.182, 4.188)';
      var aBase = { unit: aTr, f: SC_F, src: 'SafetyCom', why: aWhy, ut: 'SC', sc: true };
      var aHint = airfieldHint(arr, opts.airspaces || []), aAlt = legAlt(route, (w.length - 2));
      var sJa = Math.min(sJ, total - 0.5), sOh = Math.max(sJa + 0.2, total - 1.8), sDw = Math.max(sOh + 0.15, total - 1.3), sBs = Math.max(sDw + 0.15, total - 0.9), sFn = Math.max(sBs + 0.15, total - 0.6), sVc = Math.max(sFn + 0.15, total - 0.25);
      var aNote = SC_RULES + scRwNote(arr, arrSc, arrName) + scAlt(arrSc, aAlt) + (aHint ? hintSays(aHint) + ' for this airfield. ' : '') + 'Strip within controlled airspace: call the air traffic unit first and get a clearance (para 4.191). ';
      calls.push(X(Object.assign({ s: sJa, kind: 'join', scSeq: 0, title: 'Arrival: joining overhead (within 10 NM)', bnd: total, bndWhat: 'aerodrome', rule: 'within 10 NM of the aerodrome (CAP 413 para 4.190)',
        x: [['me', aTr + ', ' + cs + ', ' + P_DIR + ' joining overhead, ' + arrName + '.']],
        note: 'This is the standard overhead join (CAP 413 para 4.183, 4.194): arrive overhead, then descend on the dead side. The strip may publish its own joining procedure: Check with airfield. ' + aNote }, aBase)));
      calls.push(X(Object.assign({ s: sOh, kind: 'circuit', scCall: 'overhead', scSeq: 1, title: 'Overhead: joining for the runway (optional call)',
        x: [['me', aTr + ', ' + cs + ', overhead, joining for runway ' + RW(arrSc) + ', ' + arrName + '.']],
        note: 'Optional (CAP 413 para 4.194): it may be advisable depending on other traffic. Only say the runway when you have worked out which is in use. A "dead side, descending" call (also optional) can follow: "' + aTr + ', ' + cs + ', dead side descending, runway ' + RW(arrSc) + ', ' + arrName + '".' }, aBase)));
      calls.push(X(Object.assign({ s: sDw, kind: 'circuit', scCall: 'downwind', scSeq: 2, title: 'In the circuit: downwind',
        x: [['me', aTr + ', ' + cs + ', downwind runway ' + RW(arrSc) + ', ' + arrName + '.']],
        note: 'Part of the standard reports (CAP 413 para 4.195, CAA SSL 22): add "right-hand" before "downwind" only if the circuit is right-hand, and any intentions if applicable. Circuit direction here is not published in the data this app holds: Check with airfield. ' + SC_UNLESS }, aBase)));
      calls.push(X(Object.assign({ s: sBs, kind: 'circuit', scCall: 'base', scSeq: 3, title: 'Base leg (optional call)',
        x: [['me', aTr + ', ' + cs + ', base leg runway ' + RW(arrSc) + ', ' + arrName + '.']],
        note: 'Optional (CAP 413 para 4.195): it may be advisable depending on other traffic in the vicinity.' }, aBase)));
      calls.push(X(Object.assign({ s: sFn, kind: 'final', scSeq: 4, title: 'Final',
        x: [['me', aTr + ', ' + cs + ', final runway ' + RW(arrSc) + ', ' + arrName + '.']],
        note: 'No clearance and no reply: you decide whether the runway is clear and it is safe to land. Transmitting a call does not give you right of way (CAP 413 para 4.186). If it is not safe, go around.' }, aBase)));
      calls.push(X(Object.assign({ s: sVc, kind: 'landed', scSeq: 5, title: 'Runway vacated (optional call)',
        x: [['me', aTr + ', ' + cs + ', runway vacated, ' + arrName + '.']],
        note: 'Not one of the CAP 413 unattended-aerodrome examples (para 4.192-4.195 stop at "final"); it follows the pattern of the air/ground "runway vacated" report in CAP 413 para 4.153 and is optional. Leave it out if you are unsure.' }, aBase)));
    } else if (total > 1) {
      var jT = UT(arrUnit), jN = AU(arrUnit), sJ2 = Math.min(sJ, total - 0.5), jAlt = sayAlt(legAlt(route, (w.length - 2)));
      var jx = jT === 'AG' ? [
        ['me', jN + ', ' + cs + ', ' + P_FROM + ', request join.'],
        ['atc', cs + ', ' + jN + ', runway ' + RW(arrRw) + ', ' + HAND(arrCv) + ', QFE ' + QFEV(arrRw) + ', [reported traffic].'],
        ['rb', 'Roger, runway ' + RW(arrRw) + ', ' + CIRCW(arrCv) + ', QFE ' + QFEV(arrRw) + ', ' + cs + '.']
      ] : [
        ['me', jN + ', ' + cs + ', request join.'],
        ['atc', cs + ', ' + jN + ', pass your message.'],
        ['me', cs + ', ' + type + ', inbound from ' + depName + ', ' + P_FROM + ', altitude ' + jAlt + ', QNH [pressure]' + (arrAd && arrAd.atis && jT !== 'AG' ? ', information [letter]' : '') + '.']
      ].concat(jT === 'AFIS' ? [
        ['atc', cs + ', runway ' + RW(arrRw) + ', ' + CIRCW(arrCv) + ', QFE ' + QFEV(arrRw) + '.'],
        ['rb', 'Runway ' + RW(arrRw) + ', ' + CIRCW(arrCv) + ', QFE ' + QFEV(arrRw) + ', ' + cs + '.'],
        ['me', cs + ', entering the ATZ from the ' + (arrAtz ? sideAt(arrAtz.sIn) : sideAt(Math.max(0, total - 3))) + ', ' + sayAlt(legAlt(route, w.length - 2)) + '.'],
        ['atc', cs + ', roger, report joining downwind.'],
        ['rb', 'Wilco, ' + cs + '.']
      ] : [
        ['atc', cs + ', join ' + HAND(arrCv) + ' downwind runway ' + RW(arrRw) + ', QFE ' + QFEV(arrRw) + '.'],
        ['rb', 'Join ' + HAND(arrCv) + ' downwind runway ' + RW(arrRw) + ', QFE ' + QFEV(arrRw) + ', ' + cs + '.']
      ]);
      var jU = arrUnit, jNote = '', jP = 'QFE';
      if (azOn || (arrEng.handed && jT !== 'AG' && jT !== 'AFIS')) {
        /* handed over to the arrival unit (CAP 413 Figure 29 "contact Westbury Tower"; first call = callsign and
           level only, CAP 413 para 3.26) */
        if (azOn) { jU = cctUnit; jN = AU(cctUnit); jT = UT(cctUnit); }
        jP = azOn && arrAd && arrAd.cct === 'ALT' ? 'QNH' : 'QFE';
        jx = [['me', jN + ', ' + cs + ', altitude ' + jAlt + '.'],
          ['atc', cs + ', ' + jN + ', join ' + HAND(arrCv) + ' downwind runway ' + RW(arrRw) + ', ' + jP + ' ' + (jP === 'QFE' ? QFEV(arrRw) : '[pressure]') + '.'],
          ['rb', 'Join ' + HAND(arrCv) + ' downwind runway ' + RW(arrRw) + ', ' + jP + ' ' + (jP === 'QFE' ? QFEV(arrRw) : '[pressure]') + ', ' + cs + '.']];
        jNote = 'Handed over by ' + ((arrEng.handed && arrEng.handed.unit) || 'the previous unit') + ': first call is your callsign and level only (CAP 413 para 3.26). If ' + jN + ' asks you to pass your message, give type, position, altitude and intentions. Keep your squawk until told otherwise. ' +
          (jP === 'QNH' ? 'Circuits here are flown on altitude (QNH): UK AIP AD 2.22 ' + arr.icao + '. ' : '');
      }
      if (AJ) jx = joinWords(jx, AJ.type, RW(arrRw), CIRCW(arrCv), cs);
      calls.push(X({ s: sJ2, kind: 'join', title: AJ ? 'Arrival: joining (' + JOIN_NAME[AJ.type] + ')' : 'Arrival: joining', unit: jN, f: F(jU), src: S(jU), why: jU && jU.why, ut: jT, x: jx, handed: !!jNote,
        bnd: arrAtz ? arrAtz.sIn : total, bndWhat: arrAtz ? 'ATZ boundary' : 'aerodrome', rule: jNote ? null : joinRule,
        note: arrRwNote + (!azOn && arrAd && arrAd.atis && jT !== 'AG' ? 'Before this call, listen to ' + arrAd.atis[0] + ' ' + arrAd.atis[1] + ' (the ATIS, UK AIP AD 2.18 ' + arr.icao + ') and give the information letter. ' : '') + jNote + (jP === 'QNH' ? '' : 'QFE = the pressure setting that makes your altimeter read height above the airfield. ') + (azOn ? '' : arrUnit ? 'Join as instructed and as published for the airfield.' + (arrUnit.svc === 'APP' && cctUnit && cctUnit.cs !== arrUnit.cs ? ' If ' + arrUnit.cs + ' is not open (check the AIP and the airfield: approach services are not always available), call ' + cctUnit.cs + (cctUnit.f ? ' ' + cctUnit.f : '') + ' instead.' : '') : 'Check the arrival airfield\'s radio service, frequency and joining procedure in the UK AIP or with the airfield.') }));
      var cT = UT(cctUnit), cN = AU(cctUnit);
      var downwind, finX, landX;
      if (cT === 'AFIS') {
        downwind = [['me', cs + ', joining downwind.'], ['atc', cs + ', roger, [traffic information], report final runway ' + RW(arrRw) + '.'], ['rb', 'Wilco, ' + cs + '.']];
        finX = [['me', cs + ', final runway ' + RW(arrRw) + '.'], ['atc', cs + ', runway ' + RW(arrRw) + ', land at your discretion, ' + WIND(arrRw) + '.'], ['rb', 'Landing runway ' + RW(arrRw) + ', ' + cs + '.']];
        landX = [['me', cs + ', vacated [left/right].']];
      } else if (cT === 'AG') {
        downwind = [['me', cs + ', joining downwind for runway ' + RW(arrRw) + '.'], ['atc', cs + ', roger, [reported traffic].']];
        finX = [['me', cs + ', final.'], ['atc', cs + ', roger, ' + WIND(arrRw) + '.']];
        landX = [['me', cs + ', landed runway ' + RW(arrRw) + '.']];
      } else {
        downwind = [['me', cs + ', downwind.'], ['atc', cs + ', number [sequence], report final.'], ['rb', 'Number [sequence], wilco, ' + cs + '.']];
        finX = [['me', cs + ', final.'], ['atc', cs + ', runway ' + RW(arrRw) + ', cleared to land, ' + WIND(arrRw) + '.'], ['rb', 'Runway ' + RW(arrRw) + ', cleared to land, ' + cs + '.']];
        landX = [['me', cs + ', vacated [left/right].'], ['atc', cs + ', taxi to [parking].'], ['rb', 'Taxi to [parking], ' + cs + '.']];
      }
      var ohX = null;
      if (AJ && AJ.type === 'overhead') {
        /* standard overhead join: overhead at 2,000 ft above the aerodrome, descend on the dead side, cross the upwind end at circuit height */
        ohX = cT === 'AG' || !cctUnit ? [['me', cs + ', overhead, descending dead side for runway ' + RW(arrRw) + '.'], ['atc', cs + ', roger.']]
          : cT === 'AFIS' ? [['me', cs + ', overhead, descending dead side for runway ' + RW(arrRw) + '.'], ['atc', cs + ', roger, report downwind.'], ['rb', 'Wilco, ' + cs + '.']]
            : [['me', cs + ', overhead.'], ['atc', cs + ', descend dead side, report downwind.'], ['rb', 'Descend dead side, wilco, ' + cs + '.']];
        if (cT === 'AG' || cT === 'AFIS' || !cctUnit) downwind = [['me', cs + ', downwind runway ' + RW(arrRw) + '.']].concat(downwind.slice(1));
      }
      if (AJ && AJ.type === 'straight') finX = [['me', cs + ', final runway ' + RW(arrRw) + ', straight-in.']].concat(finX.slice(1));
      var cNote = (!azOn && cctUnit && arrUnit && cctUnit.cs !== arrUnit.cs ? (cctUnit.f && cctUnit.f === arrUnit.f ? 'In the circuit you are talking to ' + cctUnit.cs + ' on the same frequency (' + cctUnit.f + '). ' : 'When ' + arrUnit.cs + ' tells you, change to ' + cctUnit.cs + (cctUnit.f ? ' ' + cctUnit.f : '') + ' for the circuit. ') : '') +
          (cT === 'AFIS' ? '"Land at your discretion" is not a clearance: you decide whether the runway is clear and it is safe to land.' : cT === 'AG' ? 'An air/ground radio operator cannot give clearances: you decide when it is safe to land.' + (!cctUnit ? ' Check with airfield.' : '') : 'Do not land without "cleared to land". If you do not get it, go around.');
      var landNote = !cctUnit ? 'The airfield has no published radio unit in this app\'s UK AIP data. Use the generic air/ground or SafetyCom-style calls (CAP 413 and CAA Safety Sense Leaflet 22). Check with airfield for the frequency and the joining procedure. Do not assume SafetyCom 135.480 unless the airfield publishes it. ' + SC_UNLESS + hintText(arr) : (cT === 'AG' ? 'An air/ground radio operator cannot give clearances: you decide when it is safe to land.' : '');
      var sCct = Math.max(total - 1.5, sJ2 + 0.15);
      var sFin = Math.max(total - 0.8, sCct + 0.15);
      var sLand = Math.max(total - 0.3, sFin + 0.15);
      if (sLand > total) { sLand = total; sFin = Math.min(sFin, sLand - 0.15); sCct = Math.min(sCct, sFin - 0.15); }
      if (ohX) calls.push(X({ s: Math.max(sJ2 + 0.1, sCct - 0.1), kind: 'overhead', title: 'Overhead join', unit: cN, f: F(cctUnit), src: S(cctUnit), why: cctUnit && cctUnit.why, ut: cT, x: ohX, join: AJ.type,
        note: 'Overhead join (illustrative): arrive overhead at 2,000 ft above the aerodrome (or as published), descend on the dead side (the side away from the circuit) to circuit height' + (AJ.h ? ' (' + AJ.h + ', UK AIP AD 2.22)' : '') + ', cross the upwind end and turn crosswind, then downwind. Follow the airfield\'s published joining procedure.' }));
      if (!AJ || AJ.type !== 'straight') calls.push(X({ s: sCct, kind: 'circuit', title: 'In the circuit', unit: cN, f: F(cctUnit), src: S(cctUnit), why: cctUnit && cctUnit.why, ut: cT, x: downwind, note: cNote }));
      calls.push(X({ s: sFin, kind: 'final', title: 'Final', unit: cN, f: F(cctUnit), src: S(cctUnit), why: cctUnit && cctUnit.why, ut: cT, x: finX, note: cT === 'AFIS' ? '"Land at your discretion" is not a clearance: you decide whether the runway is clear and it is safe to land.' : cT === 'AG' ? 'An air/ground radio operator cannot give clearances: you decide when it is safe to land.' : 'Do not land without "cleared to land". If you do not get it, go around.' }));
      calls.push(X({ s: sLand, kind: 'landed', title: 'Landed', unit: cN, f: F(cctUnit), src: S(cctUnit), why: cctUnit && cctUnit.why, ut: cT, x: landX, note: landNote }));
    }
    /* Nothing is said before the departure call, and en-route calls wait until you are leaving the departure ATZ. */
    var floor = depAtz ? Math.max(0.2, depAtz.sOut - 0.3) : 0;
    var GROUND = { departure: 1, depclr: 1, takeoff: 1, 'dep-handover': 1, 'leave-atz': 1 };
    if (dzOn) floor = sDH;
    calls.forEach(function (c) { if (!GROUND[c.kind] && !(c.kind === 'depzone' && c.phase === 'call') && c.s < floor + 0.05) c.s = floor + 0.05; });
    var lastRel = calls.filter(function (c) { return c.phase === 'leave'; }).reduce(function (m, c) { return Math.max(m, c.s); }, -1);
    calls.forEach(function (c) { if (c.kind === 'join' && c.s < lastRel + 0.5) c.s = Math.min(total - 0.6, lastRel + 0.5); });
    ensureArrivalOrder(calls, total); ensureScOrder(calls, total);
    /* inside one engagement the phases keep their order: call, clearance, entering, leaving */
    var PH = { call: 0, clear: 1, enter: 2, leave: 3 }, lastS = {};
    calls.filter(function (c) { return c.eng != null; }).sort(function (a, b) { return a.eng - b.eng || PH[a.phase] - PH[b.phase]; }).forEach(function (c) {
      if (lastS[c.eng] != null && c.s < lastS[c.eng] + 0.15) c.s = lastS[c.eng] + 0.15;
      lastS[c.eng] = c.s;
    });
    calls.sort(function (x, y) { return x.s - y.s || (x.eng != null && x.eng === y.eng ? PH[x.phase] - PH[y.phase] : prio(x) - prio(y)); });
    /* leaving the departure ATZ: say which unit you are changing to (CAA SSL 22: good practice) */
    calls.forEach(function (c, i) {
      if (c.kind !== 'leave-atz') return;
      var nx = calls.slice(i + 1).find(function (d) { return !d.warn && d.unit && d.unit !== c.unit; });
      c.x[0][1] = c.x[0][1].replace('[next frequency]', nx ? nx.unit + (nx.f ? ' ' + nx.f : '') : '[next frequency]');
      X(c);
    });
    for (var g = 1; g < calls.length; g++) {
      if (calls[g].zone === 'dep' && calls[g].kind !== 'dep-handover') continue; /* taxi, clearance and take-off all happen on the ground */
      if (calls[g].scSeq != null && calls[g - 1].scSeq != null) continue; /* v69: SafetyCom circuit calls are close together by nature; ensureScOrder keeps their order */
      if (calls[g].s < calls[g - 1].s + 0.6) {
        var want = Math.min(Math.max(calls[g - 1].s + 0.6, calls[g].s), Math.max(calls[g - 1].s + 0.05, total - 0.1));
        /* v62: spacing never pushes an initial call or a clearance past its boundary */
        if (calls[g].capS != null) want = Math.max(calls[g].s, Math.min(want, Math.max(calls[g].capS, calls[g - 1].s + 0.05)));
        calls[g].s = want;
      }
    }
    ensureArrivalOrder(calls, total); ensureScOrder(calls, total);
    calls.sort(function (x, y) { return x.s - y.s || (x.eng != null && x.eng === y.eng ? PH[x.phase] - PH[y.phase] : prio(x) - prio(y)); });
    calls.forEach(function (c, i) { c.i = i; c.etaMin = minutesAt(A.legs, c.s, gs); });
    /* v65: fill in the position tokens from each call's final distance along the route */
    calls.forEach(function (c) {
      if (!c.x) return;
      var sx = Math.max(0, Math.min(total, c.s));
      c.x = c.x.map(function (q) { return q[1].indexOf('\u2063') < 0 ? q : [q[0], q[1].split(P_AT).join(posAt(sx)).split(P_FROM).join(posFrom(sx)).split(P_DIR).join(posDir(sx))]; });
      X(c);
    });
    /* v62: say where each first call is made relative to its boundary, and why there */
    calls.forEach(function (c) {
      if (c.bnd == null || !(c.phase === 'call' || c.kind === 'join') || c.handed) return;
      var d = c.bnd - c.s, mins = minutesAt(A.legs, c.bnd, gs) - minutesAt(A.legs, c.s, gs);
      var what = c.bndWhat || (c.engType === 'matz' ? 'MATZ boundary' : c.engType === 'atz' ? 'ATZ boundary' : c.engType === 'rmz' ? 'RMZ boundary' : c.engType === 'arrzone' ? 'control zone boundary' : 'controlled airspace boundary');
      c.toBoundary = d; c.bndWhat = what;
      var t = d > 0.05 ? 'Call point: ' + d.toFixed(1) + ' NM (about ' + Math.max(1, Math.round(mins)) + ' min) before the ' + what + ' at NM ' + c.bnd.toFixed(1) + '.' : 'Call point: at the ' + what + ' (NM ' + c.bnd.toFixed(1) + ').';
      if (c.rule) t += ' Rule: ' + c.rule + '.';
      if (c.short) t += c.bnd <= c.s + 0.05 ? ' The boundary comes before you can call en route (you are still leaving the departure ATZ): arrange this before take-off. Check with airfield.' : ' The boundary is closer to your departure than that, so call as soon as you leave the departure ATZ.';
      c.timing = t;
      c.note = t + (c.note ? ' ' + c.note : '');
    });
    return calls;
  }
  /* Join, then circuit (downwind), then final, then landed. A late "leave" or the 0.6 NM spacing
     pass must never invert this, including at an airfield with no published radio unit. */
  var ARRIVE_KIND = ['join', 'overhead', 'circuit', 'final', 'landed'];
  var JOIN_NAME = { overhead: 'overhead join', downwind: 'downwind join', straight: 'straight-in approach' };
  /* v69: the joining exchange for the join the pilot chose in the sim (CAP 413: "join overhead", "join downwind", "straight-in approach") */
  function joinWords(jx, type, rw, circ, cs) {
    if (type === 'downwind') return jx;
    return jx.map(function (q) {
      var t = q[1];
      if (type === 'overhead') {
        t = t.replace(/join ([a-z\[\]\/-]+-hand) downwind runway (\S+?),/i, function (m, h, r) { return (m[0] === 'J' ? 'Join' : 'join') + ' overhead runway ' + r + ', ' + h + ' circuit,'; })
          .replace('report joining downwind.', 'report overhead.');
        if (q[0] === 'rb' && /^Roger, runway /.test(t)) t = t.replace(', ' + cs + '.', ', will join overhead, ' + cs + '.');
      } else {
        t = t.replace(/join ([a-z\[\]\/-]+-hand) downwind runway (\S+?),/i, function (m, h, r) { return (m[0] === 'J' ? 'Make' : 'make') + ' straight-in approach runway ' + r + ','; })
          .replace('report joining downwind.', 'report final.');
        if (q[0] === 'rb' && /^Roger, runway /.test(t)) t = t.replace(', ' + cs + '.', ', straight-in approach, ' + cs + '.');
      }
      return [q[0], t];
    });
  }
  function ensureArrivalOrder(calls, total) {
    var byK = {};
    calls.forEach(function (c) { if (ARRIVE_KIND.indexOf(c.kind) >= 0 && c.scSeq == null) byK[c.kind] = c; });
    var keys = ARRIVE_KIND.filter(function (k) { return byK[k]; });
    if (!keys.length) return;
    var prev = -1;
    keys.forEach(function (k) {
      var c = byK[k];
      if (c.s < prev + 0.15) c.s = prev + 0.15;
      prev = c.s;
    });
    var last = byK[keys[keys.length - 1]];
    if (last.s > total) {
      keys.forEach(function (k, i) { byK[k].s = Math.max(0, total - 0.15 * (keys.length - 1 - i)); });
    }
  }
  /* v69: the SafetyCom arrival calls keep their order (join, overhead, downwind, base, final, vacated) however the join call was moved */
  function ensureScOrder(calls, total) {
    var q = calls.filter(function (c) { return c.scSeq != null; }).sort(function (a, b) { return a.scSeq - b.scSeq; });
    if (!q.length) return;
    var prev = -1;
    q.forEach(function (c) { if (c.s < prev + 0.12) c.s = prev + 0.12; prev = c.s; });
    var lim = total; for (var i = q.length - 1; i >= 0; i--) { q[i].s = Math.min(q[i].s, lim); lim = q[i].s - 0.12; }
  }
  function prio(c) { return ({ departure: 0, depclr: 0.1, takeoff: 0.2, 'dep-handover': 0.5, depzone: 0.8, arrzone: 3, 'leave-atz': 1, basic: 2, handover: 2.5, transit: 3, matz: 3, rmz: 3, atz: 4, warn: 5, join: 6, overhead: 6.5, circuit: 7, final: 7.5, landed: 8 })[c.kind] || 5; }
  function titleCase(s) { return String(s || '').toLowerCase().replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); }).replace(/\b(Ctr|Cta|Tma|Atz|Matz|Tmz|Rmz)\b/g, function (m) { return m.toUpperCase(); }); }
  function radioSequence(route, analysis, opts) {
    opts = opts || {};
    var secs = sectors(route);
    if (secs.length <= 1) return radioSequenceOne(route, analysis, opts);
    var out = [];
    var DEPGROUND = { departure: 1, depclr: 1, takeoff: 1 };
    var KIND_ORD = { join: 1, overhead: 1.5, circuit: 2, final: 3, landed: 4, 'leave-atz': 5, leave: 5, handover: 5, departure: 6, depclr: 7, takeoff: 8, 'dep-handover': 9, depzone: 10 };
    secs.forEach(function (sec, k) {
      var sub = { wps: sec.wps, alt: route.alt, legAlts: (route.legAlts || []).slice(sec.i0, sec.i1), tas: route.tas, wind: route.wind };
      var An = analyse(sub, opts.airspaces || [], opts);
      var depWp = sec.wps[0], arrWp = sec.wps[sec.wps.length - 1];
      var subOpts = Object.assign({}, opts, { arrJoin: k === secs.length - 1 ? opts.arrJoin : null }, {
        depUnit: airfieldUnit(depWp, opts.detail || null, opts.airspaces || [], opts.ad || {}),
        arrUnit: airfieldUnit(arrWp, opts.detail || null, opts.airspaces || [], opts.ad || {}, 'join'),
        arrCircuitUnit: airfieldUnit(arrWp, opts.detail || null, opts.airspaces || [], opts.ad || {})
      });
      radioSequenceOne(sub, An, subOpts).forEach(function (c) {
        /* v63: at a stop-off the next leg's apron and take-off calls come just after the landing call, so the sim and Skip
           reach every one of them in order (two calls at exactly the same distance would be passed as one) */
        var dOff = k > 0 && (DEPGROUND[c.kind] || c.grpDep) ? 0.12 : 0;
        var copy = Object.assign({}, c, { s: c.s + sec.s0 + dOff, leg: k + 1, legTitle: sec.title });
        if (c.bnd != null) {
          copy.bnd = c.bnd + sec.s0;
          if (c.capS != null) copy.capS = c.capS + sec.s0;
          /* the call-point text names the boundary by its distance along the whole route */
          var o1 = 'NM ' + c.bnd.toFixed(1), n1 = 'NM ' + copy.bnd.toFixed(1);
          if (c.timing) { copy.timing = c.timing.split(o1).join(n1); copy.note = String(c.note || '').split(c.timing).join(copy.timing); }
        }
        out.push(copy);
      });
    });
    out.sort(function (a, b) { return a.s - b.s || (KIND_ORD[a.kind] || 8) - (KIND_ORD[b.kind] || 8); });
    var Lfull = legs(route), gs = opts.groundspeedKt || 80;
    out.forEach(function (c, i) { c.i = i; c.etaMin = minutesAt(Lfull, c.s, gs); });
    return out;
  }
  function callAt(calls, s) {
    var cur = null;
    for (var i = 0; i < calls.length; i++) { if (calls[i].s <= s + 1e-9) cur = calls[i]; else break; }
    return cur;
  }

  /* Radio unit for an airfield. First the UK AIP AD 2.18 table for the current AIRAC (built into the chart data):
     the aerodrome unit (Tower, else AFIS, else air/ground radio) for departure, ATZ and circuit calls, and the
     Approach unit, when the aerodrome has one, for the joining call (role 'join'). Then the app's own airfield
     sheet, then the unit for the ATZ that contains the point. */
  function airfieldUnit(wp, detail, airspaces, ad, role) {
    if (!wp) return null;
    var A = wp.icao && ad && ad[wp.icao];
    if (A) {
      var u = (role === 'join' && A.app) ? A.app : (A.aero || A.app);
      if (u) return { cs: u[0], f: u[1], src: 'AIP', svc: u[2], hours: u[3], why: 'UK AIP AD 2.18 ' + wp.icao + ' (' + u[2] + ')' };
    }
    var d = wp.icao && detail && detail[wp.icao];
    if (d && d.ats && d.ats.length) {
      var pref = role === 'join' ? ['APP', 'TWR', 'AFIS', 'A/G'] : ['TWR', 'AFIS', 'A/G', 'APP'];
      var best = null;
      pref.some(function (k) { best = d.ats.find(function (x) { return x.svc === k && x.f; }); return !!best; });
      best = best || d.ats.find(function (x) { return x.f && x.svc !== 'ATIS' && x.svc !== 'Ops' && x.svc !== 'Nearby'; });
      if (best) return { cs: best.cs, f: best.f, src: 'AIP', svc: best.svc };
    }
    var hit = null;
    (airspaces || []).some(function (a) {
      if (a.k !== 'ATZ' || !a.s) return false;
      var ring = ringOf(a);
      if (wp.lat < a._bb[0] || wp.lat > a._bb[2] || wp.lon < a._bb[1] || wp.lon > a._bb[3]) return false;
      var pj = projector(wp.lat), P = ring.map(function (p) { return pj.fwd(p.lat, p.lon); }), q = pj.fwd(wp.lat, wp.lon);
      if (inPoly(q[0], q[1], P)) { hit = { cs: a.s[0], f: a.s[1], src: a.s[2], why: a.s[3] }; return true; }
      return false;
    });
    return hit;
  }

  /* v62: an unlicensed airfield (not in the UK AIP), such as Popham: the radio name and frequency on its openAIP airfield
     area, given only as a hint to check (never used as the unit in the calls) */
  function airfieldHint(wp, airspaces) {
    if (!wp) return null;
    /* v66: a strip mapped only in OpenStreetMap whose OSM entry states a radio frequency (for example SAFETYCOM 135.480) */
    if (wp.osmF) return { cs: null, f: wp.osmF, src: 'OpenStreetMap' };
    var hit = null;
    (airspaces || []).some(function (a) {
      if (a.k !== 'SPORT' || !a.s || !a.s[1]) return false;
      var ring = ringOf(a);
      if (wp.lat < a._bb[0] || wp.lat > a._bb[2] || wp.lon < a._bb[1] || wp.lon > a._bb[3]) return false;
      var pj = projector(wp.lat), P = ring.map(function (p) { return pj.fwd(p.lat, p.lon); }), q = pj.fwd(wp.lat, wp.lon);
      if (inPoly(q[0], q[1], P)) { hit = { cs: a.s[0], f: a.s[1] }; return true; }
      return false;
    });
    return hit;
  }
  function hintSays(h) {
    return (h.src || 'openAIP') + ' lists ' + (h.cs ? '"' + h.cs + '" on ' : '') + h.f + (h.f === '135.480' ? ' (SAFETYCOM)' : '');
  }
  var api = {
    airfieldUnit: airfieldUnit, airfieldHint: airfieldHint,
    distNm: distNm, trackDeg: trackDeg, legs: legs, legAlt: legAlt, totalNm: totalNm, pointAt: pointAt, altAt: altAt,
    limitFt: limitFt, limitText: limitText, verticalStatus: verticalStatus, crossings: crossings, closest: closest,
    nearestOnRoute: nearestOnRoute, analyse: analyse, proceduresFor: proceduresFor, notamsAlong: notamsAlong,
    parseNotamLimit: parseNotamLimit, notamActive: notamActive, radioSequence: radioSequence, callAt: callAt,
    minutesAt: minutesAt, fuelLitres: fuelLitres, DEF_FUEL_LPH: DEF_FUEL_LPH, isStop: isStop, sectors: sectors, placeName: placeName,
    pieces: pieces, compass16: compass16, titleCase: titleCase, KIND_NAME: KIND_NAME, isControlled: isControlled, ringOf: ringOf
  };
  root.RouteChartCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
