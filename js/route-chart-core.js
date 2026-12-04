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
  function sayAlt(ft) { return Math.round(ft).toLocaleString('en-GB') + ' feet'; }
  function placeName(wp) { return (wp && (wp.short || wp.name)) || 'the waypoint'; }
  /* Returns calls sorted by trigger distance s (NM along the route). Each: {s, at, kind, unit, f, src, pilot:[], reply:[], note, warn} */
  function radioSequence(route, analysis, opts) {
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
    var five = gs * 5 / 60; /* NM flown in 5 minutes */
    function U(u) { return u ? u.cs : '[controlling unit]'; }
    function AU(u) { return u ? u.cs : '[airfield radio]'; }
    function F(u) { return u && u.f ? u.f : null; }
    function S(u) { return u ? u.src : null; }
    /* unit type from the AIP service (AD 2.18) or the callsign suffix (CAA SSL 22): ATC (Tower, Approach, Radar,
       Director, Control, Zone, Mil), AFIS ("Information") or air/ground ("Radio") */
    function UT(u) {
      if (!u) return 'AG';
      var v = String(u.svc || '').toUpperCase(), c = String(u.cs || '');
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
      return Math.max(1, Math.round(best.d)) + ' miles ' + compass16(brg) + ' of ' + placeName(best.x);
    }
    /* 1. Departure */
    var dT = UT(depUnit), dN = AU(depUnit);
    calls.push(X({
      s: 0, kind: 'departure', title: 'Before departure', unit: dN, f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: dT,
      x: dT === 'AG' ? [
        ['me', dN + ', ' + cs + ', radio check ' + (F(depUnit) || '[frequency]') + '.'],
        ['atc', cs + ', ' + dN + ', readability five.'],
        ['me', cs + ', ' + type + ' at [parking position], VFR to ' + arrName + ', [number] POB, request departure information.'],
        ['atc', cs + ', runway [designator], [left/right]-hand, surface wind [direction] degrees [speed] knots, QNH [pressure].'],
        ['rb', 'Runway [designator], QNH [pressure], ' + cs + '.']
      ] : [
        ['me', dN + ', ' + cs + ', ' + type + ' at [parking position], request taxi for VFR flight to ' + arrName + ', [number] POB.'],
        ['atc', cs + ', taxi holding point [designator] runway [designator]' + (dT === 'AFIS' ? ', [left/right]-hand circuit' : '') + ', QNH [pressure].'],
        ['rb', 'Taxi holding point [designator] runway [designator], QNH [pressure], ' + cs + '.']
      ],
      note: 'POB = persons on board. QNH = the pressure setting that makes your altimeter read altitude above sea level.' + (depUnit ? '' : ' Check the departure airfield\'s radio service and frequency in the UK AIP or with the airfield.')
    }));
    var firstCtrl = A.airspace.find(function (x) { return (x.kind === 'CTR' || x.kind === 'CTA' || x.kind === 'TMA') && x.vertical === 'inside' && /[ABCD]/.test(x.cls); });
    if (firstCtrl) {
      var fu = firstCtrl.svc;
      calls[0].note = (calls[0].note ? calls[0].note + ' ' : '') + 'Before take-off: your route enters the ' + titleCase(firstCtrl.name) + ' (Class ' + firstCtrl.cls + ') at NM ' + firstCtrl.sIn.toFixed(1) + '. ' +
        (firstCtrl.cls === 'A' ? 'VFR is not allowed in Class A: re-route or change altitude.' : 'Avoid it (re-route around it, or stay below its base where that is allowed) or plan to get a clearance from ' + (fu ? fu.cs + (fu.f ? ' ' + fu.f : '') : 'the controlling unit (check the AIP)') + ' before the boundary.');
    }
    var depAtz = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.startsInside; });
    if (depAtz) {
      calls.push(X({ s: Math.max(0.2, depAtz.sOut - 0.3), kind: 'leave-atz', title: 'Leaving the ATZ', unit: AU(depUnit), f: F(depUnit), src: S(depUnit), why: depUnit && depUnit.why, ut: UT(depUnit),
        x: [['me', cs + ', leaving the ATZ to the ' + compass16(trackDeg(dep, pointAt(route, depAtz.sOut))) + ', ' + sayAlt(alt0) + ', changing to [next frequency].'],
          ['atc', UT(depUnit) === 'AG' || UT(depUnit) === 'AFIS' ? cs + ', roger.' : cs + ', frequency change approved.']] }));
    }
    var basicDone = false, transits = [];
    var floorS = depAtz ? Math.max(0.2, depAtz.sOut - 0.3) + 0.05 : 0;
    A.airspace.forEach(function (x) {
      if (x.startsInside && x.kind === 'ATZ') return;
      var ctrl = (x.kind === 'CTR' || x.kind === 'CTA' || x.kind === 'TMA');
      var u = x.svc;
      if (x.vertical !== 'inside') {
        /* below controlled airspace: a Basic Service from that unit is a sensible option */
        if (!basicDone && ctrl && x.vertical === 'below' && /[CD]/.test(x.cls) && u) {
          basicDone = true;
          var sB = Math.max(0.5, x.sIn - 3);
          calls.push(X({ s: sB, kind: 'basic', title: 'Basic Service (optional)', unit: u.cs, f: u.f, src: u.src, why: u.why, ref: x, ut: UT(u),
            x: [['me', u.cs + ', ' + cs + ', request Basic Service.'],
              ['atc', cs + ', ' + u.cs + ', pass your message.'],
              ['me', flt + ', ' + posFrom(sB) + ', altitude ' + sayAlt(x.alt) + ', QNH [pressure], VFR, tracking ' + arrName + '.'],
              ['atc', cs + ', roger, Basic Service, squawk [code].'],
              ['rb', 'Basic Service, squawk [code], ' + cs + '.']],
            note: 'Below ' + x.name + ' (base ' + limitText(x.lo) + '). A Basic Service is optional in Class G.' }));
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
        var sC = Math.max(0.3, floorS + 0.6, x.sIn - Math.min(10, Math.max(five, 5)));
        /* still inside an earlier zone transit at that point? Then you are talking to that unit: ask it to change frequency first. */
        var prevT = transits.find(function (t) { return t.sIn < x.sIn && t.sOut >= x.sIn - 0.05 && t.unit !== U(u); });
        var hand = null;
        if (prevT && sC < prevT.sOut) {
          sC = Math.max(prevT.sIn + 0.6, x.sIn - 3);
          hand = prevT;
        }
        transits.push({ sIn: x.sIn, sOut: x.sOut, unit: U(u), f: F(u), why: u && u.why, src: S(u), name: x.name, sCall: sC });
        if (hand) {
          calls.push(X({ s: Math.max(hand.sIn + 0.3, sC - 0.6), kind: 'handover', title: 'Ask to change frequency', unit: hand.unit, f: hand.f, why: hand.why, src: hand.src, ref: x, ut: 'ATC',
            x: [['me', hand.unit + ', ' + cs + ', request frequency change to ' + U(u) + (F(u) ? ' ' + F(u) : '') + ' for transit of the ' + titleCase(x.name) + '.'],
              ['atc', cs + ', frequency change approved.']],
            note: 'You are still inside the ' + titleCase(hand.name) + ' talking to ' + hand.unit + '. Do not leave the frequency without telling them. The controller may instead co-ordinate with the next unit for you.' }));
        }
        var zn = x.kind === 'CTR' ? 'zone' : titleCase(x.name);
        calls.push(X({ s: sC, kind: 'transit', title: 'Zone transit request', unit: U(u), f: F(u), src: S(u), why: u && u.why, ref: x, ut: 'ATC',
          x: [['me', U(u) + ', ' + cs + ', request zone transit.'],
            ['atc', cs + ', ' + U(u) + ', pass your message.'],
            ['me', flt + ', ' + posFrom(sC) + ', altitude ' + sayAlt(x.alt) + ', QNH [pressure], VFR, request transit of the ' + titleCase(x.name) + ' via [entry point] and [exit point].'],
            ['atc', cs + ', squawk [code], cleared to cross the ' + zn + ', VFR, not above altitude ' + sayAlt(x.alt) + ', QNH [pressure], report entering the ' + zn + ' at [entry point].'],
            ['rb', 'Squawk [code], cleared to cross the ' + zn + ', VFR, not above altitude ' + sayAlt(x.alt) + ', QNH [pressure], wilco, ' + cs + '.']],
          note: 'Class ' + x.cls + ' ' + x.kindName + ' from ' + limitText(x.lo) + ' to ' + limitText(x.hi) + ', boundary at NM ' + x.sIn.toFixed(1) + '. Either avoid it (re-route around, or stay below its base if the base allows) or get a clearance: do not enter until you hear "cleared to cross".' +
            (hand ? ' You are still in the ' + titleCase(hand.name) + ' with ' + hand.unit + ' when you need this call, so you ask them first (previous card).' : '') +
            (x.sIn - Math.max(sC, depAtz ? depAtz.sOut : 0) < 5 && !hand ? ' The boundary is close after departure: plan this call before take-off and make it as soon as you leave the airfield frequency.' : '') }));
        calls.push({ s: Math.max(sC + 0.2, x.sIn - 0.5), kind: 'warn', title: 'Controlled airspace boundary', warn: true, ref: x,
          note: 'Boundary of ' + x.name + ' (Class ' + x.cls + ') ahead. No clearance yet? Hold clear: orbit or turn away before the boundary.' });
        return;
      }
      if (x.kind === 'ATZ' && !x.endsInside) {
        var sA = Math.max(0.3, x.sIn - 5);
        var inT = transits.find(function (t) { return t.sIn <= x.sIn + 0.05 && t.sOut >= x.sOut - 0.05 && t.unit !== U(u); });
        if (inT) {
          sA = Math.max(sA, inT.sCall + 0.7);
          calls.push(X({ s: sA - 0.3, kind: 'handover', title: 'Ask to change frequency', unit: inT.unit, f: inT.f, why: inT.why, src: inT.src, ref: x, ut: 'ATC',
            x: [['me', inT.unit + ', ' + cs + ', request frequency change to ' + U(u) + (F(u) ? ' ' + F(u) : '') + ' for the ' + titleCase(x.name) + '.'],
              ['atc', cs + ', frequency change approved.']],
            note: 'The ' + titleCase(x.name) + ' is inside the ' + titleCase(inT.name) + '. Simplest: route clear of the ATZ. The controller may instead co-ordinate with the ATZ unit for you.' }));
        }
        var aT = UT(u), side = sideAt(x.sIn), ent = ['me', cs + ', entering the ATZ from the ' + side + ', ' + sayAlt(x.alt) + '.'];
        calls.push(X({ s: sA, kind: 'atz', title: 'ATZ transit', unit: U(u), f: F(u), src: S(u), why: u && u.why, ref: x, ut: aT,
          x: [['me', U(u) + ', ' + cs + ', request ATZ transit.'],
            ['atc', cs + ', ' + U(u) + ', pass your message.'],
            ['me', cs + ', ' + type + ', ' + posFrom(sA) + ', altitude ' + sayAlt(x.alt) + ', QNH [pressure], request transit of your ATZ.']].concat(
            aT === 'TWR' || aT === 'ATC' ? [
              ['atc', cs + ', cleared to cross the ATZ, not above altitude ' + sayAlt(x.alt) + ', QNH [pressure], report entering the ATZ.'],
              ['rb', 'Cleared to cross the ATZ, not above altitude ' + sayAlt(x.alt) + ', QNH [pressure], wilco, ' + cs + '.'],
              ent, ['atc', cs + ', roger, report leaving the ATZ.'], ['rb', 'Wilco, ' + cs + '.']
            ] : aT === 'AFIS' ? [
              ['atc', cs + ', runway [designator] in use, QNH [pressure], [traffic information], report entering the ATZ.'],
              ['rb', 'Runway [designator], QNH [pressure], wilco, ' + cs + '.'],
              ent, ['atc', cs + ', roger, report leaving the ATZ.'], ['rb', 'Wilco, ' + cs + '.']
            ] : [
              ['atc', cs + ', runway [designator] [left/right]-hand, QNH [pressure], [reported traffic].'],
              ['rb', 'Runway [designator], QNH [pressure], ' + cs + '.'],
              ent, ['atc', cs + ', roger.']
            ]).concat(inT ? [
              ['me', cs + ', leaving the ATZ to the ' + compass16(trackDeg(pointAt(route, Math.max(0, x.sOut - 0.2)), pointAt(route, Math.min(total, x.sOut + 0.2)))) + ', ' + sayAlt(x.alt) + ', changing to ' + inT.unit + (inT.f ? ' ' + inT.f : '') + '.'],
              ['atc', cs + ', roger.']
            ] : []),
          note: 'Rule 11: ATC permission, or AFIS/air-ground information, before entering the ATZ in its hours.' +
            (inT ? ' This ATZ is inside the ' + titleCase(inT.name) + ': simplest is to route clear of it; if you must cross it, you need ' + inT.unit + '\'s clearance for the ' + titleCase(inT.name) + ' and the ATZ unit\'s permission or information.' : '') }));
        return;
      }
      if (x.kind === 'MATZ') {
        var sM = x.sIn - Math.max(15, five); /* 15 NM or 5 minutes, whichever comes first */
        calls.push(X({ s: Math.max(0.3, sM), kind: 'matz', title: 'MATZ penetration', unit: U(u), f: F(u), src: S(u), why: u && u.why, ref: x, ut: 'ATC',
          x: [['me', U(u) + ', ' + cs + ', request Basic Service and MATZ penetration.'],
            ['atc', cs + ', ' + U(u) + ', pass your message.'],
            ['me', flt + ', ' + posFrom(Math.max(0.3, sM)) + ', altitude ' + sayAlt(x.alt) + ', QNH [pressure], VFR, tracking ' + arrName + '.'],
            ['atc', cs + ', roger, squawk [code], Basic Service.'],
            ['rb', 'Squawk [code], Basic Service, ' + cs + '.'],
            ['atc', cs + ', MATZ penetration approved at [height] feet on [aerodrome] QFE [pressure] hectopascals, report entering the MATZ.'],
            ['rb', 'MATZ penetration approved at [height] feet on [aerodrome] QFE [pressure] hectopascals, wilco, ' + cs + '.']],
          note: 'Not compulsory for civil pilots but strongly recommended. The ATZ inside it is compulsory.' }));
        return;
      }
      if (x.kind === 'D' || x.kind === 'R' || x.kind === 'P') {
        calls.push({ s: Math.max(0.3, x.sIn - 3), kind: 'warn', title: x.kindName + ' ahead', warn: true, danger: x.kind !== 'D', ref: x,
          note: x.name + ': ' + (x.kind === 'D' ? 'check if it is active (NOTAMs / AIP ENR 5.1) and use DACS or DAAIS where shown. If active, go around it.' : (x.kind === 'P' ? 'flight prohibited. Re-route.' : 'flight restricted. Check the AIP conditions or re-route.')) });
        return;
      }
      if (x.kind === 'TMZ' || x.kind === 'RMZ') {
        calls.push({ s: Math.max(0.3, x.sIn - 3), kind: 'warn', title: x.kindName + ' ahead', warn: true, ref: x,
          note: x.kind === 'TMZ' ? x.name + ': transponder (Mode S) required inside.' : x.name + ': make two-way radio contact before entering' + (u ? ' (' + u.cs + (u.f ? ' ' + u.f : '') + ')' : '') + '.' });
      }
    });
    (A.near || []).forEach(function (n) {
      if (n.kind === 'D' || n.kind === 'R' || n.kind === 'P') {
        calls.push({ s: Math.max(0.3, n.s - 3), kind: 'warn', title: 'Passing close to a ' + n.kindName, warn: true, ref: n,
          note: 'You pass ' + n.d.toFixed(1) + ' NM from ' + n.name + '. Keep clear; check if it is active.' });
      }
    });
    /* Arrival */
    var arrAtz = A.airspace.find(function (x) { return x.kind === 'ATZ' && x.endsInside; });
    var sJ = Math.max(0.5, (arrAtz ? arrAtz.sIn : total) - 10);
    if (total > 1) {
      var jT = UT(arrUnit), jN = AU(arrUnit), sJ2 = Math.min(sJ, total - 0.5), jAlt = sayAlt(legAlt(route, (w.length - 2)));
      var jx = jT === 'AG' ? [
        ['me', jN + ', ' + cs + ', ' + posFrom(sJ2) + ', request join.'],
        ['atc', cs + ', ' + jN + ', runway [designator] [left/right]-hand, QFE [pressure], [reported traffic].'],
        ['rb', 'Roger, runway [designator] [left/right]-hand circuit, QFE [pressure], ' + cs + '.']
      ] : [
        ['me', jN + ', ' + cs + ', request join.'],
        ['atc', cs + ', ' + jN + ', pass your message.'],
        ['me', cs + ', ' + type + ', inbound from ' + depName + ', ' + posFrom(sJ2) + ', altitude ' + jAlt + ', QNH [pressure].']
      ].concat(jT === 'AFIS' ? [
        ['atc', cs + ', runway [designator], [left/right]-hand circuit, QFE [pressure].'],
        ['rb', 'Runway [designator], [left/right]-hand circuit, QFE [pressure], ' + cs + '.'],
        ['me', cs + ', entering the ATZ from the [direction], [height] feet.'],
        ['atc', cs + ', roger, report joining downwind.'],
        ['rb', 'Wilco, ' + cs + '.']
      ] : [
        ['atc', cs + ', join [left/right]-hand downwind runway [designator], QFE [pressure].'],
        ['rb', 'Join [left/right]-hand downwind runway [designator], QFE [pressure], ' + cs + '.']
      ]);
      calls.push(X({ s: sJ2, kind: 'join', title: 'Arrival: joining', unit: jN, f: F(arrUnit), src: S(arrUnit), why: arrUnit && arrUnit.why, ut: jT, x: jx,
        note: 'QFE = the pressure setting that makes your altimeter read height above the airfield. ' + (arrUnit ? 'Join as instructed and as published for the airfield.' + (arrUnit.svc === 'APP' && cctUnit && cctUnit.cs !== arrUnit.cs ? ' If ' + arrUnit.cs + ' is not open (check the AIP and the airfield: approach services are not always available), call ' + cctUnit.cs + (cctUnit.f ? ' ' + cctUnit.f : '') + ' instead.' : '') : 'Check the arrival airfield\'s radio service, frequency and joining procedure in the UK AIP or with the airfield.') }));
      var cT = UT(cctUnit);
      var cx = cT === 'AFIS' ? [
        ['me', cs + ', joining downwind.'],
        ['atc', cs + ', roger, [traffic information], report final runway [designator].'],
        ['rb', 'Wilco, ' + cs + '.'],
        ['me', cs + ', final [runway designator].'],
        ['atc', cs + ', runway [designator], land at your discretion, surface wind [direction] degrees [speed] knots.'],
        ['rb', 'Landing [runway designator], ' + cs + '.']
      ] : cT === 'AG' ? [
        ['me', cs + ', joining downwind for runway [designator].'],
        ['atc', cs + ', roger, [reported traffic].'],
        ['me', cs + ', final.'],
        ['atc', cs + ', roger, surface wind [direction] degrees [speed] knots.']
      ] : [
        ['me', cs + ', downwind.'],
        ['atc', cs + ', number [sequence], report final.'],
        ['rb', 'Number [sequence], wilco, ' + cs + '.'],
        ['me', cs + ', final.'],
        ['atc', cs + ', runway [designator], cleared to land, surface wind [direction] degrees [speed] knots.'],
        ['rb', 'Runway [designator], cleared to land, ' + cs + '.']
      ];
      calls.push(X({ s: Math.max(total - 1.5, sJ2 + 0.1), kind: 'circuit', title: 'In the circuit', unit: AU(cctUnit), f: F(cctUnit), src: S(cctUnit), why: cctUnit && cctUnit.why, ut: cT, x: cx,
        note: (cctUnit && arrUnit && cctUnit.cs !== arrUnit.cs ? (cctUnit.f && cctUnit.f === arrUnit.f ? 'In the circuit you are talking to ' + cctUnit.cs + ' on the same frequency (' + cctUnit.f + '). ' : 'When ' + arrUnit.cs + ' tells you, change to ' + cctUnit.cs + (cctUnit.f ? ' ' + cctUnit.f : '') + ' for the circuit. ') : '') +
          (cT === 'AFIS' ? '"Land at your discretion" is not a clearance: you decide whether the runway is clear and it is safe to land.' : cT === 'AG' ? 'An air/ground radio operator cannot give clearances: you decide when it is safe to land.' : 'Do not land without "cleared to land". If you do not get it, go around.') }));
    }
    /* Nothing is said before the departure call, and en-route calls wait until you are leaving the departure ATZ. */
    var floor = depAtz ? Math.max(0.2, depAtz.sOut - 0.3) : 0;
    calls.forEach(function (c) { if (c.kind !== 'departure' && c.kind !== 'leave-atz' && c.s < floor + 0.05) c.s = floor + 0.05; });
    calls.sort(function (x, y) { return x.s - y.s || prio(x) - prio(y); });
    /* leaving the departure ATZ: say which unit you are changing to (CAA SSL 22: good practice) */
    calls.forEach(function (c, i) {
      if (c.kind !== 'leave-atz') return;
      var nx = calls.slice(i + 1).find(function (d) { return !d.warn && d.unit && d.unit !== c.unit; });
      c.x[0][1] = c.x[0][1].replace('[next frequency]', nx ? nx.unit + (nx.f ? ' ' + nx.f : '') : '[next frequency]');
      X(c);
    });
    for (var g = 1; g < calls.length; g++) {
      if (calls[g].s < calls[g - 1].s + 0.6) calls[g].s = Math.min(Math.max(calls[g - 1].s + 0.6, calls[g].s), Math.max(calls[g - 1].s + 0.05, total - 0.1));
    }
    calls.forEach(function (c, i) { c.i = i; c.etaMin = minutesAt(A.legs, c.s, gs); });
    return calls;
  }
  function prio(c) { return ({ departure: 0, 'leave-atz': 1, basic: 2, handover: 2.5, transit: 3, matz: 3, atz: 4, warn: 5, join: 6, circuit: 7 })[c.kind] || 5; }
  function titleCase(s) { return String(s || '').toLowerCase().replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); }).replace(/\b(Ctr|Cta|Tma|Atz|Matz|Tmz|Rmz)\b/g, function (m) { return m.toUpperCase(); }); }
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

  var api = {
    airfieldUnit: airfieldUnit,
    distNm: distNm, trackDeg: trackDeg, legs: legs, legAlt: legAlt, totalNm: totalNm, pointAt: pointAt, altAt: altAt,
    limitFt: limitFt, limitText: limitText, verticalStatus: verticalStatus, crossings: crossings, closest: closest,
    nearestOnRoute: nearestOnRoute, analyse: analyse, proceduresFor: proceduresFor, notamsAlong: notamsAlong,
    parseNotamLimit: parseNotamLimit, notamActive: notamActive, radioSequence: radioSequence, callAt: callAt,
    minutesAt: minutesAt, pieces: pieces, compass16: compass16, titleCase: titleCase, KIND_NAME: KIND_NAME, isControlled: isControlled, ringOf: ringOf
  };
  root.RouteChartCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
