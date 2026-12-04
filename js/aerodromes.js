/* Aerodrome layouts for the route chart (taxiways, aprons, aerodrome boundary, hangars, terminals, control towers, holding
 * positions), shown from the same zoom as the runways. Drawn from OpenStreetMap aeroway data (data/uk-aerodromes.js, built by
 * server/uk_osm_aerodromes.py): (c) OpenStreetMap contributors, ODbL. NOT OFFICIAL: always "Check with airfield". Nothing is
 * copied or traced from CAA / AIP charts. Pure helpers (no Leaflet) so they can be tested in Node. NOT FOR NAVIGATION. */
(function (root) {
  'use strict';
  const ZOOM = 12.5;          /* same as the runways */
  const LABEL_ZOOM = 13.5;    /* taxiway letters, holding positions, windsocks */
  const WS_ZOOM = 13.5;       /* windsocks: only where a fixed OpenStreetMap node is known */
  const NOTE = 'OpenStreetMap, not official / Check with airfield';
  const db = () => (root.UK_AERODROMES && root.UK_AERODROMES.ad) || {};
  const key = a => (a && a[0]) || ('@' + a[1] + '@' + Number(a[2]).toFixed(3) + ',' + Number(a[3]).toFixed(3)); /* same key as the runway data */
  const cache = new Map();

  /* flat integer list [lat, lon, dlat, dlon, ...] in 1e-5 degrees from origin o  ->  [[lat, lng], ...] */
  function coords(flat, o) {
    const out = []; let la = o[0], lo = o[1];
    for (let i = 0; i + 1 < flat.length; i += 2) { la += flat[i]; lo += flat[i + 1]; out.push([la / 1e5, lo / 1e5]); }
    return out;
  }
  function decodeEntry(e) {
    const o = e.o, c = f => coords(f, o);
    const d = { o: [o[0] / 1e5, o[1] / 1e5],
      t: (e.t || []).map(t => ({ ref: t[0], s: t[1], w: t[2], p: c(t[3]) })),   /* taxiways: letter, surface (p paved, g grass, u not mapped), width m (0 = not mapped), line */
      a: (e.a || []).map(c), b: (e.b || []).map(c), m: (e.m || []).map(c), h: (e.h || []).map(c),
      c: (e.c || []).map(f => f.length > 2 ? { ring: c(f) } : { pt: c(f)[0] }),
      p: (e.p || []).map(p => ({ ref: p[0], ll: c(p.slice(1))[0] })) };
    let s = 90, n = -90, w = 180, ea = -180;
    const add = ll => { s = Math.min(s, ll[0]); n = Math.max(n, ll[0]); w = Math.min(w, ll[1]); ea = Math.max(ea, ll[1]); };
    d.t.forEach(t => t.p.forEach(add)); [d.a, d.b, d.m, d.h].forEach(g => g.forEach(r => r.forEach(add)));
    d.bbox = n >= s ? [[s, w], [n, ea]] : null;
    return d;
  }
  /* decoded layout for an aerodrome row of UK_CHART.apt, or null when OpenStreetMap has none near it */
  function layout(a) {
    const k = key(a), e = db()[k];
    if (!e) return null;
    if (!cache.has(k)) cache.set(k, decodeEntry(e));
    return cache.get(k);
  }
  /* fixed windsock positions for this aerodrome (OpenStreetMap nodes only; empty when none are known for certain) */
  function windsocks(a) {
    const dbw = (root.UK_WINDSOCKS && root.UK_WINDSOCKS.ad) || {};
    return dbw[key(a)] || [];
  }
  const hasLayout = a => !!layout(a);

  const intersects = (bb, b) => !!bb && bb[1][0] >= b.s && bb[0][0] <= b.n && bb[1][1] >= b.w && bb[0][1] <= b.e; /* b = {s,w,n,e} */

  const KM = 111320, DEG = Math.PI / 180;
  function segLen(p, q) { const dy = (q[0] - p[0]) * KM, dx = (q[1] - p[1]) * KM * Math.cos(p[0] * DEG); return Math.hypot(dx, dy); }
  function pathLen(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += segLen(pts[i - 1], pts[i]); return L; }
  /* the point a fraction f of the way along a line (metres-true), and the line's bearing of travel there (degrees clockwise from north) */
  function along(pts, f) {
    const L = pathLen(pts); let d = L * f;
    for (let i = 1; i < pts.length; i++) {
      const l = segLen(pts[i - 1], pts[i]);
      if (d <= l || i === pts.length - 1) {
        const t = l ? Math.min(1, d / l) : 0, p = pts[i - 1], q = pts[i];
        const dy = (q[0] - p[0]), dx = (q[1] - p[1]) * Math.cos(p[0] * DEG);
        return { ll: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], brg: (Math.atan2(dx, dy) / DEG + 360) % 360 };
      }
      d -= l;
    }
    return { ll: pts[0], brg: 0 };
  }

  /* Palettes. 'caa' (1:500,000), 'simple' and 'sim' sit on a pale chart; 'sat' is semi-opaque so the photograph shows through. */
  const PAL = {
    chart: { boundary: '#6d3a8f', boundaryOp: .8, apronFill: '#c9ccd6', apronOp: .9, apronLine: '#8a8ea0', taxi: '#6a6e7c', taxiCase: '#3f424e', taxiOp: 1, grass: '#a7cf86', grassCase: '#6c9b4f', unk: '#9a9eab', unkCase: '#6a6e7c',
      centre: '#f2c500', hangar: '#8c8f9c', hangarLine: '#3f424e', term: '#d9a3a3', termLine: '#7a2f2f', tower: '#d9a3a3', lab: '#fff3a8', labInk: '#1b1b1b', hold: '#e1b100', holdLine: '#222', sock: '#e85d04', sockBand: '#fff', pole: '#2a2a2a' },
    sat: { boundary: '#ffe27a', boundaryOp: .9, apronFill: '#d4d6dc', apronOp: .32, apronLine: '#ffffff', taxi: '#3b3f4a', taxiCase: '#ffffff', taxiOp: .62, grass: '#8fd16a', grassCase: '#e6f7d8', unk: '#c9ccd4', unkCase: '#ffffff',
      centre: '#ffd400', hangar: '#ffffff', hangarLine: '#ffffff', term: '#ffb4b4', termLine: '#ffffff', tower: '#ffb4b4', lab: '#fff3a8', labInk: '#111', hold: '#ffd400', holdLine: '#000', sock: '#ff6a00', sockBand: '#fff', pole: '#111' }
  };
  const palette = tab => tab === 'sat' ? PAL.sat : PAL.chart;
  /* drawn width in pixels: true width where mapped, else 15 m; never thinner than 3 px (2.5 on Satellite) so it stays visible */
  function widthPx(t, mpp, tab) {
    const m = t.w || 15, minPx = tab === 'sat' ? 2.5 : 3;
    return Math.max(minPx, m / mpp);
  }

  /* a windsock: a fixed pole with an orange sock (white bands). The sock is drawn pointing right; it does not show the wind. */
  function sockSvg(P, cx, cy, sc) {
    const halo = `stroke="#fff" stroke-width="${((P.pole === '#111' ? 1.7 : 1.15) * sc).toFixed(2)}" paint-order="stroke"`;
    return `<g transform="translate(${cx} ${cy}) scale(${sc})" ${halo}>
      <path d="M0 6.5V-7" stroke="${P.pole}" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M0-6.2 L11-5.1 C12.2-3.6 12.2-.2 11 1.2 L0-1.1z" fill="${P.sock}" stroke="${P.pole}" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M3.3-5.6 3.3-0.7 M6.6-5.15 6.6-0.15 M9.4-4.7 9.4.4" stroke="${P.sockBand}" stroke-width="1.05" fill="none"/>
    </g>`;
  }
  /* a small swatch for the key: kind = 'taxi' | 'grass' | 'unk' | 'apron' | 'hangar' | 'term' | 'boundary' | 'label' | 'windsock' */
  function keySvg(tab, kind) {
    const P = palette(tab), sat = tab === 'sat', bg = sat ? '<rect width="34" height="16" fill="#4b5b3a"/>' : '';
    const k = {
      taxi: `<path d="M2 8h30" stroke="${P.taxiCase}" stroke-opacity="${P.taxiOp}" stroke-width="7.4" stroke-linecap="butt"/><path d="M2 8h30" stroke="${P.taxi}" stroke-opacity="${P.taxiOp}" stroke-width="6"/><path d="M2 8h30" stroke="${P.centre}" stroke-width="1.1"/>`,
      grass: `<path d="M2 8h30" stroke="${P.grassCase}" stroke-width="7.4"/><path d="M2 8h30" stroke="${P.grass}" stroke-width="6"/>`,
      unk: `<path d="M2 8h30" stroke="${P.unkCase}" stroke-opacity="${P.taxiOp}" stroke-width="7.4"/><path d="M2 8h30" stroke="${P.unk}" stroke-opacity="${P.taxiOp}" stroke-width="6"/>`,
      apron: `<rect x="3" y="2.5" width="28" height="11" fill="${P.apronFill}" fill-opacity="${P.apronOp}" stroke="${P.apronLine}" stroke-width="1"/>`,
      hangar: `<rect x="5" y="4" width="10" height="8" fill="${P.hangar}" fill-opacity="${sat ? .55 : 1}" stroke="${P.hangarLine}" stroke-width="1"/><rect x="19" y="5" width="9" height="6" fill="${P.hangar}" fill-opacity="${sat ? .55 : 1}" stroke="${P.hangarLine}" stroke-width="1"/>`,
      term: `<rect x="4" y="3.5" width="26" height="9" fill="${P.term}" fill-opacity="${sat ? .7 : 1}" stroke="${P.termLine}" stroke-width="1.2"/><circle cx="17" cy="8" r="2.4" fill="${P.termLine}"/>`,
      boundary: `<rect x="2.5" y="2.5" width="29" height="11" fill="none" stroke="${P.boundary}" stroke-opacity="${P.boundaryOp}" stroke-width="1.5" stroke-dasharray="5 3"/>`,
      label: `<rect x="11" y="3" width="12" height="10" rx="1.5" fill="${P.lab}" stroke="#000" stroke-width=".8"/><text x="17" y="11" text-anchor="middle" font-size="8.5" font-weight="800" font-family="Arial" fill="${P.labInk}">B</text>`,
      windsock: sockSvg(P, 17, 14, 1)

    }[kind] || '';
    return `<svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true">${bg}${k}</svg>`;
  }

  /* minimum screen distance (px) from point p to segment ab */
  function pxSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  const API = { ZOOM, LABEL_ZOOM, WS_ZOOM, NOTE, key, layout, hasLayout, windsocks, decodeEntry, coords, intersects, along, pathLen, palette, widthPx, keySvg, sockSvg, pxSeg };
  root.AerodromeLayout = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
