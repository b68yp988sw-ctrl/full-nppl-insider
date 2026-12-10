/* Plan a Flight core (v72, 10 Dec 2026): pure functions for the moving map, no DOM.
 *   - great-circle distance, bearing, cross-track and along-track on the planned route
 *   - which waypoint is next, its distance, bearing and time to go (ETA) from the GPS ground speed
 *   - live traffic: normalise an internet ADS-B feed (readsb / adsb.lol v2 JSON) and GDL90 Traffic Reports
 *     (the format PilotAware Rosetta can send on UDP) into one target list, and fade targets as they go stale
 *   - favourites and recent routes kept in localStorage
 * TRAINING AID ONLY. NOT FOR PRIMARY NAVIGATION. TRAFFIC IS NOT FOR COLLISION AVOIDANCE. */
(function (root) {
  'use strict';
  var R_NM = 3440.065; /* mean Earth radius in nautical miles */
  var D2R = Math.PI / 180, R2D = 180 / Math.PI;
  var M_TO_FT = 3.28084, MPS_TO_KT = 1.943844;

  function distNm(a, b) {
    var p1 = a.lat * D2R, p2 = b.lat * D2R, dp = p2 - p1, dl = (b.lon - a.lon) * D2R;
    var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b) {
    var p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
    var y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * R2D + 360) % 360;
  }
  /* signed cross-track distance of p from the great circle a->b (positive = right of track) and along-track distance from a */
  function trackOffsets(a, b, p) {
    var d13 = distNm(a, p) / R_NM, t13 = bearing(a, p) * D2R, t12 = bearing(a, b) * D2R;
    var xt = Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12))));
    var c = Math.cos(xt), at = c ? Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / c))) : 0;
    if (Math.cos(t13 - t12) < 0) at = -at;
    return { xtk: xt * R_NM, atk: at * R_NM };
  }
  function segDist(a, b, p) {
    var L = distNm(a, b), o = trackOffsets(a, b, p);
    if (o.atk <= 0 || !L) return distNm(a, p);
    if (o.atk >= L) return distNm(b, p);
    return Math.abs(o.xtk);
  }
  var ARRIVE_NM = 0.5; /* within half a nautical mile of a waypoint counts as reaching it */

  /* Next waypoint. prev = the index the pilot was flying to last time (or null on the first fix).
     Returns { idx, dist, brg, xtk, legBrg, done } where idx is the waypoint being flown to. */
  function nextWaypoint(wps, pos, prev) {
    if (!wps || !wps.length || !pos) return null;
    if (wps.length === 1) return { idx: 0, dist: distNm(pos, wps[0]), brg: bearing(pos, wps[0]), xtk: 0, legBrg: null, done: false };
    var idx;
    if (prev == null || !(prev >= 1 && prev < wps.length)) {
      /* first fix: the leg the aircraft is closest to; before the departure point, fly to the first turn */
      var best = 1, bd = Infinity;
      for (var i = 1; i < wps.length; i++) { var d = segDist(wps[i - 1], wps[i], pos); if (d < bd - 1e-9) { bd = d; best = i; } }
      idx = best;
    } else idx = prev;
    /* move on when the waypoint is reached or passed (along-track beyond the leg end) */
    while (idx < wps.length - 1) {
      var L = distNm(wps[idx - 1], wps[idx]), o = trackOffsets(wps[idx - 1], wps[idx], pos);
      if (distNm(pos, wps[idx]) <= ARRIVE_NM || o.atk >= L) idx++; else break;
    }
    var last = wps.length - 1, to = wps[idx], from = wps[idx - 1];
    var oo = trackOffsets(from, to, pos), dist = distNm(pos, to);
    return { idx: idx, dist: dist, brg: bearing(pos, to), xtk: oo.xtk, legBrg: bearing(from, to), done: idx === last && dist <= ARRIVE_NM };
  }
  /* distance still to fly: to the next waypoint, then the rest of the legs */
  function remainingNm(wps, pos, idx) {
    if (!wps || !wps.length || !pos || idx == null) return null;
    var t = distNm(pos, wps[idx]);
    for (var i = idx + 1; i < wps.length; i++) t += distNm(wps[i - 1], wps[i]);
    return t;
  }
  var MIN_GS_KT = 20; /* below this the aircraft is treated as on the ground: no time to go */
  function minutesToGo(distanceNm, gsKt) {
    if (!(gsKt >= MIN_GS_KT) || !(distanceNm >= 0)) return null;
    return distanceNm / gsKt * 60;
  }
  function ukClock(ms) {
    try { return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }); } catch (_) { return ''; }
  }
  function fmtMins(m) {
    if (m == null) return '';
    var r = Math.round(m);
    return r < 60 ? r + ' min' : Math.floor(r / 60) + ' h ' + ('0' + (r % 60)).slice(-2) + ' min';
  }

  /* own position from a Geolocation fix, with ground speed and track worked out from the last fix when the phone gives none */
  function ownFromFix(coords, ts, last) {
    var p = { lat: coords.latitude, lon: coords.longitude, acc: coords.accuracy, ts: ts };
    p.altFt = coords.altitude != null && isFinite(coords.altitude) ? coords.altitude * M_TO_FT : null;
    var gs = coords.speed != null && isFinite(coords.speed) && coords.speed >= 0 ? coords.speed * MPS_TO_KT : null;
    var trk = coords.heading != null && isFinite(coords.heading) && gs != null && gs > 2 ? coords.heading : null;
    if (last && ts > last.ts) {
      var dt = (ts - last.ts) / 3600000, d = distNm(last, p);
      if (gs == null && dt > 0 && dt < 0.02) gs = d / dt;
      if (trk == null && d > 0.01) trk = bearing(last, p);
      if (trk == null && last.trk != null) trk = last.trk;
    }
    p.gsKt = gs; p.trk = trk;
    return p;
  }

  /* ---------- traffic ---------- */
  var FRESH_S = 15, STALE_S = 60, DROP_S = 90;
  /* 1 while fresh, fading to 0.25 at 60 s, gone after 90 s */
  function targetOpacity(ageS) {
    if (!(ageS >= 0)) ageS = 0;
    if (ageS <= FRESH_S) return 1;
    if (ageS >= DROP_S) return 0;
    if (ageS >= STALE_S) return 0.25;
    return 1 - 0.75 * (ageS - FRESH_S) / (STALE_S - FRESH_S);
  }
  function cleanCs(s) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9-]/g, '').toUpperCase(); }
  /* readsb / tar1090 aircraft.json ({ now: seconds, aircraft: [...] }) and adsb.lol v2 ({ now: ms, ac: [...] }) */
  function parseAdsbFeed(json, receivedMs) {
    if (!json || typeof json !== 'object') return [];
    var list = Array.isArray(json.ac) ? json.ac : Array.isArray(json.aircraft) ? json.aircraft : [];
    var nowMs = receivedMs || Date.now();
    var out = [];
    list.forEach(function (a) {
      if (!a || !isFinite(a.lat) || !isFinite(a.lon)) return;
      var ground = a.alt_baro === 'ground';
      var alt = ground ? 0 : (isFinite(a.alt_baro) ? Number(a.alt_baro) : null);
      var age = isFinite(a.seen_pos) ? Number(a.seen_pos) : (isFinite(a.seen) ? Number(a.seen) : 0);
      var id = String(a.hex || '').replace(/^~/, '').toLowerCase();
      if (!id) return;
      out.push({
        id: id, cs: cleanCs(a.flight) || cleanCs(a.r) || id.toUpperCase(), reg: a.r || '', type: a.t || '',
        lat: Number(a.lat), lon: Number(a.lon), altFt: alt, altKind: alt == null ? null : 'pressure', ground: ground,
        trk: isFinite(a.track) ? Number(a.track) : (isFinite(a.true_heading) ? Number(a.true_heading) : null),
        gsKt: isFinite(a.gs) ? Number(a.gs) : null, vsFpm: isFinite(a.baro_rate) ? Number(a.baro_rate) : null,
        cat: a.category || '', ts: nowMs - age * 1000, src: 'internet'
      });
    });
    return out;
  }

  /* GDL90 (Garmin GDL 90 Data Interface Specification, 560-1058-00 Rev A): framed with 0x7E, byte-stuffed with 0x7D,
     CRC-16-CCITT. Message 20 = Traffic Report, message 10 = Ownship Report (same 27-byte layout). */
  var CRC_T = (function () { var t = []; for (var i = 0; i < 256; i++) { var c = i << 8; for (var b = 0; b < 8; b++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) : (c << 1); t.push(c & 0xFFFF); } return t; })();
  function gdlCrc(bytes) { var c = 0; for (var i = 0; i < bytes.length; i++) c = (CRC_T[c >> 8] ^ (c << 8) ^ bytes[i]) & 0xFFFF; return c; }
  /* split a UDP datagram into unstuffed messages whose CRC checks out */
  function gdlFrames(buf) {
    var out = [], cur = null, esc = false;
    for (var i = 0; i < buf.length; i++) {
      var b = buf[i];
      if (b === 0x7E) {
        if (cur && cur.length >= 3) {
          var body = cur.slice(0, -2), crc = cur[cur.length - 2] | (cur[cur.length - 1] << 8);
          if (gdlCrc(body) === crc) out.push(body);
        }
        cur = []; esc = false; continue;
      }
      if (!cur) continue;
      if (b === 0x7D) { esc = true; continue; }
      cur.push(esc ? (b ^ 0x20) : b); esc = false;
    }
    return out;
  }
  function s24(a, b, c) { var v = (a << 16) | (b << 8) | c; return v & 0x800000 ? v - 0x1000000 : v; }
  /* one Traffic (20) or Ownship (10) message body, starting with the message ID byte */
  function gdlTraffic(m, receivedMs) {
    if (!m || m.length < 28 || (m[0] !== 20 && m[0] !== 10)) return null;
    var addr = ((m[2] << 16) | (m[3] << 8) | m[4]).toString(16);
    while (addr.length < 6) addr = '0' + addr;
    var lat = s24(m[5], m[6], m[7]) * 180 / 8388608, lon = s24(m[8], m[9], m[10]) * 180 / 8388608;
    var altRaw = (m[11] << 4) | (m[12] >> 4), misc = m[12] & 0x0F;
    var hv = (m[14] << 4) | (m[15] >> 4), vvRaw = ((m[15] & 0x0F) << 8) | m[16];
    var vv = vvRaw === 0x800 ? null : (vvRaw & 0x800 ? vvRaw - 0x1000 : vvRaw) * 64;
    var cs = ''; for (var i = 19; i < 27; i++) cs += String.fromCharCode(m[i]);
    var ttType = misc & 0x03; /* 0 none, 1 true track, 2 magnetic heading, 3 true heading */
    return {
      id: addr, own: m[0] === 10, cs: cleanCs(cs) || addr.toUpperCase(), reg: '', type: '',
      lat: lat, lon: lon, altFt: altRaw === 0xFFF ? null : altRaw * 25 - 1000, altKind: 'pressure', ground: !(misc & 0x08),
      trk: ttType === 0 ? null : m[17] * 360 / 256, gsKt: hv === 0xFFF ? null : hv, vsFpm: vv,
      ts: receivedMs || Date.now(), src: 'pilotaware'
    };
  }
  function parseGdl90(buf, receivedMs) {
    return gdlFrames(buf).map(function (m) { return gdlTraffic(m, receivedMs); }).filter(Boolean);
  }

  /* merge target lists: the newest report per aircraft wins, PilotAware over the internet when equally new;
     targets older than 90 s are dropped */
  function mergeTargets(lists, nowMs) {
    var by = {};
    (lists || []).forEach(function (l) { (l || []).forEach(function (t) {
      if (!t || t.own) return;
      var o = by[t.id];
      if (!o || t.ts > o.ts + 2000 || (t.src === 'pilotaware' && o.src !== 'pilotaware' && t.ts >= o.ts - 2000)) by[t.id] = t;
    }); });
    var now = nowMs || Date.now();
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (t) { return (now - t.ts) / 1000 < DROP_S; });
  }
  /* what goes on the map: aircraft in the air. Targets reporting "on ground" and surface vehicles
     (ADS-B emitter categories C1 to C3: emergency and service vehicles, fixed obstacles) are left off. */
  function airborne(list) {
    return (list || []).filter(function (t) { return t && !t.ground && !/^C[1-3]$/.test(t.cat || ''); });
  }
  function fmtAlt(t) {
    if (!t) return '';
    if (t.ground) return 'on ground';
    if (t.altFt == null) return 'altitude unknown';
    return Math.round(t.altFt / 100) * 100 >= 0 ? (Math.round(t.altFt / 100) * 100).toLocaleString('en-GB') + ' ft' : Math.round(t.altFt) + ' ft';
  }

  /* ---------- favourites and recent routes ---------- */
  var RECENT_MAX = 12, FAV_MAX = 30;
  function r4(n) { return Math.round(n * 1e4) / 1e4; }
  function routeSig(wps) { return (wps || []).map(function (p) { return (p.icao || '') + '@' + r4(p.lat) + ',' + r4(p.lon); }).join('|'); }
  function endsSig(wps) { return wps && wps.length ? routeSig([wps[0], wps[wps.length - 1]]) : ''; }
  function placeName(p) { return (p && (p.short || p.name || p.icao)) || ''; }
  function routeTitle(wps) {
    if (!wps || wps.length < 2) return '';
    var a = placeName(wps[0]) || 'Start', b = placeName(wps[wps.length - 1]) || 'Finish';
    return a + ' to ' + b;
  }
  function slim(p) { return { lat: Math.round(p.lat * 1e5) / 1e5, lon: Math.round(p.lon * 1e5) / 1e5, name: p.name || '', short: p.short || '', icao: p.icao || '', src: p.src || '', stop: !!p.stop, tp: !!p.tp }; }
  function addRecent(list, wps, nowMs) {
    list = Array.isArray(list) ? list.slice() : [];
    if (!wps || wps.length < 2) return list;
    var sig = routeSig(wps), ends = endsSig(wps);
    /* one entry per From and To pair: planning the same trip again replaces it with the newest version */
    list = list.filter(function (r) { return r && r.sig !== sig && r.ends !== ends; });
    var nm = 0; for (var i = 1; i < wps.length; i++) nm += distNm(wps[i - 1], wps[i]);
    list.unshift({ sig: sig, ends: ends, title: routeTitle(wps), nm: Math.round(nm * 10) / 10, ts: nowMs || Date.now(), wps: wps.map(slim) });
    return list.slice(0, RECENT_MAX);
  }
  function placeKey(p) { return (p.icao ? p.icao : '') + '@' + r4(p.lat) + ',' + r4(p.lon); }
  function isFav(list, p) { var k = p && placeKey(p); return !!(k && (list || []).some(function (f) { return placeKey(f) === k; })); }
  function toggleFav(list, p) {
    list = Array.isArray(list) ? list.slice() : [];
    if (!p || !isFinite(p.lat) || !isFinite(p.lon)) return list;
    var k = placeKey(p);
    if (list.some(function (f) { return placeKey(f) === k; })) return list.filter(function (f) { return placeKey(f) !== k; });
    list.unshift(Object.assign(slim(p), { stop: false }));
    return list.slice(0, FAV_MAX);
  }

  var api = {
    distNm: distNm, bearing: bearing, trackOffsets: trackOffsets, segDist: segDist, nextWaypoint: nextWaypoint, remainingNm: remainingNm,
    minutesToGo: minutesToGo, ukClock: ukClock, fmtMins: fmtMins, ownFromFix: ownFromFix,
    targetOpacity: targetOpacity, parseAdsbFeed: parseAdsbFeed, gdlCrc: gdlCrc, gdlFrames: gdlFrames, gdlTraffic: gdlTraffic, parseGdl90: parseGdl90,
    mergeTargets: mergeTargets, airborne: airborne, fmtAlt: fmtAlt,
    routeSig: routeSig, endsSig: endsSig, routeTitle: routeTitle, addRecent: addRecent, isFav: isFav, toggleFav: toggleFav, placeKey: placeKey,
    ARRIVE_NM: ARRIVE_NM, MIN_GS_KT: MIN_GS_KT, FRESH_S: FRESH_S, STALE_S: STALE_S, DROP_S: DROP_S, RECENT_MAX: RECENT_MAX
  };
  root.FlyNavCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
