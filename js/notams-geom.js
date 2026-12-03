/* Parse official NATS NOTAM E) coordinates into a polygon or route.
   Only returns a shape when the notice text itself contains 2 or more valid
   UK WGS84 points and clearly describes an area or a route / corridor.
   Never invents a path from a single point and radius. */
(function (root) {
  'use strict';

  // DDMM[SS]N DDDMM[SS]E, with or without a space. Same rules as the PIB parser.
  var COORD_RE = /\b(\d{2})(\d{2})(\d{2})?([NS])\s*(\d{3})(\d{2})(\d{2})?([EW])\b/gi;

  function parseCoord(raw) {
    var s = String(raw || '').replace(/\s+/g, '').toUpperCase();
    var m = s.match(/^(\d{2})(\d{2})(\d{2})?([NS])(\d{3})(\d{2})(\d{2})?([EW])$/);
    if (!m) return null;
    var lat = (Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600) * (m[4] === 'S' ? -1 : 1);
    var lon = (Number(m[5]) + Number(m[6]) / 60 + Number(m[7] || 0) / 3600) * (m[8] === 'W' ? -1 : 1);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
  }

  function inUkArea(p) {
    return p && p.lat >= 48.5 && p.lat <= 62 && p.lon >= -14 && p.lon <= 4;
  }

  function extractCoords(text) {
    var out = [];
    var re = new RegExp(COORD_RE.source, 'gi');
    var m;
    while ((m = re.exec(String(text || '')))) {
      var p = parseCoord(m[0]);
      if (p && inUkArea(p)) out.push(p);
    }
    return out;
  }

  function nearlyEqual(a, b) {
    return !!a && !!b && Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;
  }

  function uniqueKeepOrder(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], seen = false;
      for (var j = 0; j < out.length; j++) if (nearlyEqual(out[j], p)) { seen = true; break; }
      if (!seen) out.push(p);
    }
    return out;
  }

  function parseHalfWidthNm(text) {
    var m = String(text || '').toUpperCase().match(/(\d+(?:\.\d+)?)\s*(?:NM|NAUTICAL MILES?)\s+EITHER SIDE/);
    if (!m) return null;
    var n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function parseGeometry(text) {
    var pts = extractCoords(text);
    if (pts.length < 2) return null;
    var closed = pts.length >= 4 && nearlyEqual(pts[0], pts[pts.length - 1]);
    var uniq = uniqueKeepOrder(pts);
    if (uniq.length < 2) return null;
    var u = String(text || '').toUpperCase();
    var isArea = /\bAREA BOUNDED\b|\bBOUNDED BY\b|\bWI AREA\b|\bWITHIN AREA\b|\bPOLYGON\b|\bAREA DEFINED\b/.test(u) || closed;
    var isRoute = /\bEITHER SIDE OF\b|\bALONG ROUTE\b|\bCORRIDOR\b|\bA LINE JOINING\b|\bA LINE FROM\b|\bALONG A LINE\b|\bALONG THE LINE\b|\bBTN PSN\b|\bBETWEEN PSN\b|\bBTWN PSN\b/.test(u);
    var isDroneOrSurvey = /\bUAS\b|\bRPAS\b|\bUNMANNED\b|\bDRONE\b|\bUAV\b|\bAERIAL SURVEY\b|\bPIPELINE INSPECTION\b/.test(u);
    var ring;
    if (isArea && (closed ? pts.length - 1 : uniq.length) >= 3) {
      if (closed) {
        ring = [];
        for (var i = 0; i < pts.length - 1; i++) ring.push(pts[i]);
      } else {
        ring = uniq;
      }
      if (ring.length < 3) return null;
      return { kind: 'polygon', points: ring, latlngs: ring.map(function (p) { return [p.lat, p.lon]; }) };
    }
    if ((isRoute || (isDroneOrSurvey && !isArea)) && uniq.length >= 2) {
      return {
        kind: 'route',
        points: uniq,
        latlngs: uniq.map(function (p) { return [p.lat, p.lon]; }),
        halfWidthNm: parseHalfWidthNm(text)
      };
    }
    return null;
  }

  function geometryLine(n) {
    var g = parseGeometry((n && n.text) || '');
    if (!g) return '';
    var pts = g.points.length;
    var word = pts === 1 ? 'point' : 'points';
    if (g.kind === 'polygon') return 'Official area from the notice (' + pts + ' ' + word + ')';
    if (g.halfWidthNm) return 'Official route from the notice (' + pts + ' ' + word + ', ' + g.halfWidthNm + ' nautical miles (NM) either side)';
    return 'Official route from the notice (' + pts + ' ' + word + ')';
  }

  // Destination point at a bearing and distance (nautical miles) from a lat/lon.
  function destPoint(lat, lon, bearingDeg, distNm) {
    var R = 3440.065;
    var br = bearingDeg * Math.PI / 180;
    var lat1 = lat * Math.PI / 180;
    var lon1 = lon * Math.PI / 180;
    var ang = distNm / R;
    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(br));
    var lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(ang) * Math.cos(lat1), Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2));
    return { lat: lat2 * 180 / Math.PI, lon: ((lon2 * 180 / Math.PI + 540) % 360) - 180 };
  }

  function bearingDeg(a, b) {
    var lat1 = a.lat * Math.PI / 180, lat2 = b.lat * Math.PI / 180;
    var dLon = (b.lon - a.lon) * Math.PI / 180;
    var y = Math.sin(dLon) * Math.cos(lat2);
    var x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function corridorLatLngs(points, halfNm) {
    if (!points || points.length < 2 || !(halfNm > 0)) return null;
    var left = [], right = [];
    for (var i = 0; i < points.length; i++) {
      var brg;
      if (i === 0) brg = bearingDeg(points[0], points[1]);
      else if (i === points.length - 1) brg = bearingDeg(points[i - 1], points[i]);
      else brg = bearingDeg(points[i - 1], points[i + 1]);
      var l = destPoint(points[i].lat, points[i].lon, brg - 90, halfNm);
      var r = destPoint(points[i].lat, points[i].lon, brg + 90, halfNm);
      left.push([l.lat, l.lon]);
      right.push([r.lat, r.lon]);
    }
    return left.concat(right.reverse());
  }

  var api = {
    parseCoord: parseCoord,
    extractCoords: extractCoords,
    parseGeometry: parseGeometry,
    parseHalfWidthNm: parseHalfWidthNm,
    geometryLine: geometryLine,
    destPoint: destPoint,
    bearingDeg: bearingDeg,
    corridorLatLngs: corridorLatLngs
  };
  root.NotamsGeom = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
