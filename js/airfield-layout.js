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
  const DEF_WID = 18;        /* metres: drawn width when a mapped (OpenStreetMap) runway has no width; never shown as a figure */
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
        return { src: 'aip', des: String(r[0]).split('/'), brg: [r[1], r[2]], len: r[3], wid: r[4] || DEF_WID, widAssumed: !r[4], surf: r[5], cls: r[6],
          ends: [r[7], r[8]], thr: [r[9], r[10]], thrElev: [r[11], r[12]] };
      }
      const ends = [r[7], r[8]];
      return { src: 'osm', des: osmDes(r[0], ends), brg: [bearing(ends[0], ends[1]), bearing(ends[1], ends[0])], len: null, wid: r[4] || DEF_WID, widAssumed: !r[4],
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
    return lines;
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const f1 = v => String(Math.round(v * 10) / 10);

  /* colours per tab and surface (our own palette). Satellite: semi-opaque so the photograph still shows through. */
  function palette(tab, cls) {
    const sat = tab === 'sat';
    if (cls === 'paved') return sat
      ? { fill: '#1f2227', op: 0.62, edge: 'rgba(0,0,0,.6)', casing: 'rgba(0,0,0,.35)', mark: '#ffffff', mop: 0.95, txtStroke: 'rgba(0,0,0,.5)' }
      : { fill: '#3b3e44', op: 1, edge: '#1f2226', casing: '#ffffff', mark: '#ffffff', mop: 1, txtStroke: 'rgba(0,0,0,.35)' };
    if (cls === 'grass') return sat
      ? { fill: '#a3e635', op: 0.36, edge: 'rgba(255,255,255,.9)', casing: 'rgba(0,0,0,.45)', mark: '#ffffff', mop: 1, txtStroke: 'rgba(0,40,0,.75)' }
      : { fill: '#8cc152', op: 1, edge: '#3f7d1a', casing: '#ffffff', mark: '#ffffff', mop: 1, txtStroke: 'rgba(20,60,10,.85)' };
    return sat
      ? { fill: '#fde68a', op: 0.36, edge: 'rgba(255,255,255,.9)', casing: 'rgba(0,0,0,.45)', mark: '#ffffff', mop: 1, txtStroke: 'rgba(60,40,0,.8)' }
      : { fill: '#d8c79a', op: 1, edge: '#8d6e3f', casing: '#ffffff', mark: '#ffffff', mop: 1, txtStroke: 'rgba(80,55,20,.85)' };
  }

  /* Runway markings in the standard pattern, to scale (ICAO Annex 14 / CAP 168 style; our own drawing):
     paved = tarmac strip, white edge lines, dashed centreline (30 m dashes, 20 m gaps), piano-key threshold bars
     (count from the width: 18 m = 4, 23 m = 6, 30 m = 8, 45 m = 12, 60 m = 16), the runway number painted at each end
     (read from the approach end, so the top of the figures points down the runway; L / R / C or G stacked below), and
     displaced-threshold arrows where the UK AIP gives a displaced threshold (or a landing distance shorter than the
     take-off run). grass = mown strip with white edge and corner markers, the numbers, and a threshold bar where displaced.
     The svg is drawn flat (x along the runway from end A, y across) and the caller rotates it onto the map.
     g = { L: length px, W: width px, s: px per metre, xA, xB: px from each physical end to its threshold, wM: width metres }
     Thresholds of mapped (OpenStreetMap) runways are unknown, so those get no piano keys or arrows. */
  function runwaySvg(r, g, tab) {
    const L = g.L, W = g.W, s = g.s, P = palette(tab, r.cls);
    const aip = r.src === 'aip', paved = r.cls === 'paved';
    const xs = [aip ? (g.xA || 0) : 0, aip ? (g.xB || 0) : 0];
    const lab = (r.des || ['', '']).map(d => { const m = /^(\d+)(.*)$/.exec(String(d || '')); return m ? [m[1], m[2]] : null; });
    const F = clamp(W * 0.72, 8, 20);
    const nl = k => (lab[k] ? (lab[k][1] ? 2 : 1) : 0);
    const sb = Math.max(1.5, 6 * s), Lb = clamp(30 * s, 4, L * 0.14), gapN = Math.max(3, 12 * s);
    const span = k => nl(k) * F * 0.95;
    const tm = (mark, extra) => `fill="${mark}" fill-opacity="${P.mop}"${extra || ''}`;
    let keys = aip && paved && L >= 30;
    const numStart = (k, kk) => xs[k] + (kk ? sb + Lb + gapN : Math.max(3, xs[k] > 3 ? 3 : gapN * 0.6));
    const fits = kk => numStart(0, kk) + span(0) + numStart(1, kk) + span(1) + 8 < L;
    let nums = !!(lab[0] || lab[1]);
    if (nums && !fits(keys)) { keys = false; nums = fits(false); }
    let o = `<rect x="0" y="0" width="${f1(L)}" height="${f1(W)}" rx=".6" fill="none" stroke="${P.casing}" stroke-width="2.6" stroke-opacity=".9"/>`;
    o += `<rect x="0" y="0" width="${f1(L)}" height="${f1(W)}" rx=".6" fill="${P.fill}" fill-opacity="${P.op}" stroke="${P.edge}" stroke-width=".9"/>`;
    if (paved) {
      if (W >= 8) { const e = clamp(W * 0.07, 0.5, 2); o += `<path class="ed" d="M0 ${f1(e)}H${f1(L)}M0 ${f1(W - e)}H${f1(L)}" stroke="${P.mark}" stroke-opacity=".8" stroke-width=".7" fill="none"/>`; }
      /* centreline between the number blocks */
      const a0 = (keys ? xs[0] + sb + Lb + gapN : xs[0] + 3) + (nums ? span(0) + gapN * 0.7 : 0);
      const b0 = (keys ? xs[1] + sb + Lb + gapN : xs[1] + 3) + (nums ? span(1) + gapN * 0.7 : 0);
      if (L - a0 - b0 > 8) o += `<path class="cl" d="M${f1(a0)} ${f1(W / 2)}H${f1(L - b0)}" stroke="${P.mark}" stroke-opacity="${P.mop}" stroke-width="${f1(clamp(0.9 * s, 0.9, 2.2))}" stroke-dasharray="${f1(clamp(30 * s, 3.5, 14))} ${f1(clamp(20 * s, 2.5, 10))}" fill="none"/>`;
      if (keys) {
        const wm = g.wM || 23;
        const n = Math.max(2, Math.min(2 * Math.round(wm / 7.5), 2 * Math.floor(W * 0.9 / 2.4)));
        const mg = W * 0.06, pitch = (W - 2 * mg) / n, th = Math.max(0.7, pitch * 0.55);
        [0, 1].forEach(k => {
          let st = '';
          for (let i = 0; i < n; i++) {
            const y = mg + pitch * (i + 0.5) - th / 2, x = k === 0 ? xs[0] + sb : L - xs[1] - sb - Lb;
            st += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(Lb)}" height="${f1(th)}"/>`;
          }
          o += `<g class="pk" ${tm(P.mark)}>${st}</g>`;
        });
      }
      /* displaced-threshold arrows: along the centreline from the runway end towards the threshold */
      [0, 1].forEach(k => {
        const D = xs[k]; if (D < 6) return;
        const m = clamp(Math.floor(D / 22), 1, 4), a = Math.min(D / m * 0.85, 30), h = clamp(W * 0.38, 3, 9);
        let ar = '';
        for (let i = 0; i < m; i++) {
          const c = (i + 0.5) * D / m, x0 = c - a / 2, x1 = c + a / 2;
          const X = x => (k === 0 ? x : L - x), hd = k === 0 ? 1 : -1;
          ar += `<path d="M${f1(X(x0))} ${f1(W / 2)}H${f1(X(x1 - h))}" stroke="${P.mark}" stroke-width="${f1(clamp(1.1 * s * 2, 1, 2.4))}" fill="none"/>` +
            `<path d="M${f1(X(x1))} ${f1(W / 2)}L${f1(X(x1) - hd * h * 1.1)} ${f1(W / 2 - h * 0.6)}L${f1(X(x1) - hd * h * 1.1)} ${f1(W / 2 + h * 0.6)}z"/>`;
        }
        o += `<g class="da" ${tm(P.mark)}>${ar}</g>`;
      });
    } else {
      /* grass / other surface: white edge markers every ~90 m and larger corner markers */
      const ms = clamp(W * 0.16, 1.4, 4), mc = clamp(W * 0.3, 2.5, 7), sp = Math.max(90 * s, 18);
      let em = '';
      for (let x = sp; x < L - mc; x += sp) em += `<rect x="${f1(x - ms / 2)}" y=".4" width="${f1(ms)}" height="${f1(ms)}"/><rect x="${f1(x - ms / 2)}" y="${f1(W - ms - 0.4)}" width="${f1(ms)}" height="${f1(ms)}"/>`;
      [[0, 0], [L - mc, 0], [0, W - mc], [L - mc, W - mc]].forEach(([x, y]) => { em += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(mc)}" height="${f1(mc)}"/>`; });
      o += `<g class="em" fill="#fff" stroke="rgba(0,0,0,.4)" stroke-width=".4">${em}</g>`;
      if (aip) [0, 1].forEach(k => { if (xs[k] >= 3) o += `<rect class="tb" x="${f1(k === 0 ? xs[0] - 0.8 : L - xs[1] - 0.8)}" y="${f1(W * 0.05)}" width="1.6" height="${f1(W * 0.9)}" ${tm(P.mark)}/>`; });
    }
    if (nums) {
      [0, 1].forEach(k => {
        if (!lab[k]) return;
        const dir = k === 0 ? 1 : -1, x0 = k === 0 ? numStart(0, keys) : L - numStart(1, keys);
        const ln = [lab[k][0]].concat(lab[k][1] ? [lab[k][1]] : []);
        ln.forEach((t, j) => {
          const x = x0 + dir * (F * 0.5 + j * F * 0.95);
          o += `<text class="dn" transform="translate(${f1(x)} ${f1(W / 2)}) rotate(${90 * dir})" text-anchor="middle" dy=".36em" font-size="${f1(F)}" font-weight="700" font-family="'RC Cond','Roboto Condensed','Arial Narrow',Arial,sans-serif" fill="${P.mark}" stroke="${P.txtStroke}" stroke-width="1.1" paint-order="stroke">${t.replace(/[<>&]/g, '')}</text>`;
        });
      });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${f1(L)}" height="${f1(W)}" viewBox="0 0 ${f1(L)} ${f1(W)}" style="overflow:visible" aria-hidden="true">${o}</svg>`;
  }
  /* a small swatch for the key */
  function keySvg(tab, cls, src) {
    return runwaySvg({ src: src || 'aip', cls, des: ['', ''] }, { L: 34, W: 12, s: 0.12, xA: 0, xB: 0, wM: 23 }, tab);
  }

  /* the whole layout's extent (for label keep-outs) */
  function extent(a) {
    const rs = runways(a); if (!rs.length) return null;
    let s = 90, n = -90, w = 180, e = -180;
    rs.forEach(r => r.ends.forEach(p => { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }));
    return [[s, w], [n, e]];
  }

  const API = { RWZ, DEF_WID, key, runways, source, aipElev, mainBearing, rect, infoLines, runwaySvg, keySvg, extent, bearing, distM, offset, mPerPx, osmDes };
  root.AirfieldLayout = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
