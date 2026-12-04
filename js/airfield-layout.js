/* Airfield layouts for the route chart: when you zoom in, each aerodrome is drawn with its real runway layout
 * (our own drawing, nothing copied or traced from CAA charts).
 *  - UK AIP aerodromes: runway ends, true bearings, length x width and surface from UK AIP AD 2.12 / 2.13
 *    (AIRAC 2612), built by server/build-uk-runways.py into data/uk-runways.js.
 *  - Other aerodromes: the runway line mapped in OpenStreetMap, cross-checked with openAIP; always "Check with airfield".
 *  - No reliable data: the chart symbol only, labelled "Check with airfield".
 * Pure helpers (no Leaflet) so they can be tested in Node. TRAINING AID ONLY, NOT FOR NAVIGATION. */
(function (root) {
  'use strict';
  const RWZ = 12.5;          /* from this zoom the runway layout replaces the 1:500,000 symbol */
  const DEG = Math.PI / 180;
  const db = () => (root.UK_RUNWAYS && root.UK_RUNWAYS.ad) || {};
  const key = a => (a && a[0]) || ('@' + a[1] + '@' + Number(a[2]).toFixed(3) + ',' + Number(a[3]).toFixed(3)); /* no ICAO code: name and position (two strips are both "Glebe Farm") */

  function mPerPx(lat, z) { return 156543.03392 * Math.cos(lat * DEG) / Math.pow(2, z); }
  /* initial true bearing between two points (spherical; good to well under 0.1 degree over a runway) */
  function bearing(p, q) {
    const f1 = p[0] * DEG, f2 = q[0] * DEG, dl = (q[1] - p[1]) * DEG;
    const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (Math.atan2(y, x) / DEG + 360) % 360;
  }
  function distM(p, q) {
    const f1 = p[0] * DEG, f2 = q[0] * DEG, df = f2 - f1, dl = (q[1] - p[1]) * DEG;
    const h = Math.sin(df / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  /* point d metres from p on true bearing b (local flat earth: fine over a few hundred metres) */
  function offset(p, b, d) {
    const R = 6371008.8;
    return [p[0] + (d * Math.cos(b * DEG)) / R / DEG, p[1] + (d * Math.sin(b * DEG)) / (R * Math.cos(p[0] * DEG)) / DEG];
  }
  const angDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };

  /* OpenStreetMap "ref" such as "03/21": put each number at the end it is flown from */
  function osmDes(ref, ends) {
    const parts = String(ref || '').split('/').map(s => s.trim()).filter(Boolean);
    if (parts.length !== 2) return ['', ''];
    const b = bearing(ends[0], ends[1]);
    const n0 = parseInt(parts[0], 10), n1 = parseInt(parts[1], 10);
    if (!isFinite(n0) || !isFinite(n1)) return ['', ''];
    /* the number flown from end 0 points along end0 -> end1 */
    return angDiff(n0 * 10, b) <= angDiff(n1 * 10, b) ? [parts[0], parts[1]] : [parts[1], parts[0]];
  }

  /* one airfield's runways, normalised: { des:[lowEnd, highEnd], brg:[true, true], len, wid, surf, cls, ends, src } */
  function runways(a) {
    const e = db()[key(a)];
    if (!e) return [];
    return e.r.map(r => {
      if (e.s === 'aip') {
        return { src: 'aip', des: String(r[0]).split('/'), brg: [r[1], r[2]], len: r[3], wid: r[4], surf: r[5], cls: r[6],
          ends: [r[7], r[8]], thr: [r[9], r[10]], thrElev: [r[11], r[12]] };
      }
      const ends = [r[7], r[8]];
      return { src: 'osm', des: osmDes(r[0], ends), brg: [bearing(ends[0], ends[1]), bearing(ends[1], ends[0])], len: null, wid: r[4],
        surf: r[5], cls: r[6], ends, way: r[9] };
    });
  }
  function source(a) { const e = db()[key(a)]; return e ? e.s : null; }
  function aipElev(a) { const e = db()[key(a)]; return e && e.s === 'aip' && isFinite(e.e) ? e.e : null; }

  /* the bearing for the small chart symbol: the longest paved runway, else the longest (UK AIP first, then OSM) */
  function mainBearing(a) {
    const rs = runways(a);
    if (!rs.length) return null;
    const score = r => (r.cls === 'paved' ? 1e6 : 0) + (r.len || distM(r.ends[0], r.ends[1]));
    const best = rs.slice().sort((p, q) => score(q) - score(p))[0];
    return Math.round(best.brg[0]) % 180;
  }

  /* the four corners of a runway of width w metres between its two ends */
  function rect(ends, w) {
    const b = bearing(ends[0], ends[1]), h = w / 2;
    return [offset(ends[0], b - 90, h), offset(ends[1], b - 90, h), offset(ends[1], b + 90, h), offset(ends[0], b + 90, h)];
  }

  const SURF_WORD = { paved: 'paved', grass: 'grass', other: '' };
  /* label lines shown beside the airfield when zoomed in */
  function infoLines(a, tab) {
    const rs = runways(a), src = source(a);
    if (!rs.length) return ['Runways: Check with airfield'];
    if (src === 'osm') return ['Runways: OpenStreetMap, not official', 'Check with airfield'];
    const fmt = n => Math.round(n).toLocaleString('en-GB');
    const lines = rs.map(r => {
      const s = (r.surf || '').toLowerCase() || 'surface not given';
      return `${r.des.join('/')}  ${fmt(r.len)}${r.wid ? ' × ' + fmt(r.wid) : ''} m  ${s}`;
    });
    if (tab !== 'simple') lines.push('UK AIP AD 2, AIRAC 2612');
    return lines;
  }

  /* drawing style per tab and surface: 1:500,000 (caa), Simple (simple / sim) and Satellite (sat) */
  function style(tab, cls, src) {
    const osm = src === 'osm';
    let s;
    if (tab === 'sat') {
      s = cls === 'grass' ? { stroke: '#bef264', fill: '#bef264', fillOpacity: 0.18 } : cls === 'paved' ? { stroke: '#ffffff', fill: '#ffffff', fillOpacity: 0.22 }
        : { stroke: '#fde68a', fill: '#fde68a', fillOpacity: 0.18 };
      s.weight = 2; s.casing = '#000000';
    } else if (tab === 'caa') {
      s = cls === 'grass' ? { stroke: '#34338a', fill: '#9ccc65', fillOpacity: 1 } : cls === 'paved' ? { stroke: '#34338a', fill: '#34338a', fillOpacity: 1 }
        : { stroke: '#34338a', fill: '#e8dcb5', fillOpacity: 1 };
      s.weight = 1.4; s.casing = '#ffffff';
    } else {
      s = cls === 'grass' ? { stroke: '#2e7d32', fill: '#81c784', fillOpacity: 1 } : cls === 'paved' ? { stroke: '#374151', fill: '#6b7280', fillOpacity: 1 }
        : { stroke: '#8d6e63', fill: '#d7ccc8', fillOpacity: 1 };
      s.weight = 1.4; s.casing = '#ffffff';
    }
    if (osm) { s.dash = '5 4'; if (tab !== 'sat') s.fillOpacity = Math.min(s.fillOpacity, 0.55); }
    return s;
  }

  /* where to write each designator: just beyond the runway end, d pixels out along the centre line */
  function desAnchors(r, z, px) {
    const lat = (r.ends[0][0] + r.ends[1][0]) / 2, m = mPerPx(lat, z) * (px || 14);
    const b = bearing(r.ends[0], r.ends[1]);
    return [{ t: r.des[0], ll: offset(r.ends[0], b + 180, m) }, { t: r.des[1], ll: offset(r.ends[1], b, m) }];
  }

  /* the whole layout's extent (for label keep-outs) */
  function extent(a) {
    const rs = runways(a); if (!rs.length) return null;
    let s = 90, n = -90, w = 180, e = -180;
    rs.forEach(r => r.ends.forEach(p => { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }));
    return [[s, w], [n, e]];
  }

  const API = { RWZ, key, runways, source, aipElev, mainBearing, rect, infoLines, style, desAnchors, extent, bearing, distM, offset, mPerPx, osmDes };
  root.AirfieldLayout = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
