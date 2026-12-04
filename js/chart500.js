/* Chart500 (v52, 4 Dec 2026): base map and airspace drawing for the route chart's "1:500,000 chart" tab (in the
 * manner of the UK 1:500,000 aeronautical chart) and its "Simple" tab (a clean electronic-flight-bag look).
 * Everything here is our own drawing from open data: terrain tints from Terrarium elevation tiles (rendered by
 * server/build-chart-terrain.py), towns, woods, water, rivers, roads and railways from OS Open Zoomstack (Great
 * Britain, Open Government Licence) and OpenStreetMap (Northern Ireland, ODbL), airspace from the UK AIP / openAIP.
 * No CAA chart imagery is copied or traced. TRAINING AID ONLY, NOT FOR NAVIGATION. */
const Chart500 = (() => {
  const BASE = 'data/chart-base/';
  const FONT = "'RC Cond', 'Roboto Condensed', 'Avenir Next Condensed', 'Arial Narrow', sans-serif";
  const files = new Map();
  /* wait (briefly) for the bundled condensed font so canvas labels use it */
  const fontP = (typeof document !== 'undefined' && document.fonts && document.fonts.load)
    ? Promise.race([document.fonts.load("700 13px 'RC Cond'").catch(() => null), new Promise(r => setTimeout(r, 1500))]) : Promise.resolve();
  let cellSet = null, cellP = null;

  /* ---------- data ---------- */
  function decode(e) {
    const rings = typeof e[0] === 'number' ? [e] : e;
    return rings.map(r => {
      const out = new Float64Array(r.length); let x = 0, y = 0;
      for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; out[i] = x / 1e5; out[i + 1] = y / 1e5; }
      return out;
    });
  }
  /* lon/lat -> world pixels at zoom 0 (256 px world) */
  const wx = lon => (lon + 180) / 360 * 256;
  const wy = lat => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256; };
  function prep(json) {
    const out = {};
    Object.keys(json).forEach(k => {
      if (k === 'name') { out.name = json.name.map(n => ({ x: wx(n[0][0] / 1e5), y: wy(n[0][1] / 1e5), t: n[1], n: n[2] })); return; }
      out[k] = json[k].map(f => {
        const rings = decode(f[0]).map(r => {
          const w = new Float64Array(r.length);
          for (let i = 0; i < r.length; i += 2) { w[i] = wx(r[i]); w[i + 1] = wy(r[i + 1]); }
          return w;
        });
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        rings.forEach(w => { for (let i = 0; i < w.length; i += 2) { if (w[i] < x0) x0 = w[i]; if (w[i] > x1) x1 = w[i]; if (w[i + 1] < y0) y0 = w[i + 1]; if (w[i + 1] > y1) y1 = w[i + 1]; } });
        return { r: rings, b: [x0, y0, x1, y1] };
      });
    });
    return out;
  }
  function load(name) {
    if (files.has(name)) return files.get(name);
    const p = fetch(BASE + name + '.json').then(r => r.ok ? r.json() : {}).then(prep).catch(() => ({}));
    files.set(name, p); return p;
  }
  function cells() {
    if (cellSet) return Promise.resolve(cellSet);
    if (!cellP) cellP = fetch(BASE + 'cells.json').then(r => r.json()).then(a => (cellSet = new Set(a))).catch(() => (cellSet = new Set()));
    return cellP;
  }
  function tileLonLat(c) {
    const n = 2 ** c.z;
    const lon = x => x / n * 360 - 180;
    const lat = y => { const t = Math.PI - 2 * Math.PI * y / n; return 180 / Math.PI * Math.atan(Math.sinh(t)); };
    return { w: lon(c.x), e: lon(c.x + 1), n: lat(c.y), s: lat(c.y + 1) };
  }
  function filesFor(c) {
    if (c.z <= 8) return Promise.resolve(['l0']);
    return cells().then(set => {
      const b = tileLonLat(c), out = [];
      for (let x = Math.floor((b.w - 0.02) * 2) / 2; x < b.e + 0.02; x += 0.5)
        for (let y = Math.floor((b.s - 0.02) * 2) / 2; y < b.n + 0.02; y += 0.5) {
          const k = x.toFixed(1) + '_' + y.toFixed(1);
          if (set.has(k)) out.push('c_' + k);
        }
      return out;
    });
  }

  /* ---------- styles ---------- */
  const ST = {
    chart: {
      /* v3: colours sampled from the reference photo (white-balanced); weights matched side by side */
      water: { fill: '#9fd0ec', line: '#2f95cf', lw: 0.8 }, wood: { fill: '#8fac57' },
      town: { fill: '#f2d22a', line: '#3b3317', lw: 1.0 },
      river: { line: '#3a9ed8', lw: [0.9, 1.2], minLen: 1.6 },
      aroad2: { line: '#d8343c', lw: 1.0 },
      aroad: { line: '#d42f38', lw: [1.1, 1.7], minZ: 7 },
      mway: { line: '#cf2a35', lw: [2.4, 4.6], inner: '#fbeef0', ilw: 2.0 },
      rail: { line: '#1f1f1f', lw: [1.0, 1.4], ticks: true, minZ: 7 },
      village: { fill: '#f2d22a', line: '#3a3a3a' }, nameCol: '#2b2b2b', graticule: true
    },
    sky: {
      water: { fill: '#b8dcf3', line: '#6fb2dd', lw: 0.6 }, wood: { fill: '#e2eed8' },
      town: { fill: '#f6e7c4', line: null },
      river: { line: '#7dbbe3', lw: [0.6, 0.9], minLen: 3 },
      aroad2: { line: 'rgba(214,190,170,0.55)', lw: 0.6, minZ: 11 },
      aroad: { line: 'rgba(222,170,130,0.55)', lw: [0.6, 0.9], minZ: 10 },
      mway: { line: 'rgba(200,150,120,0.75)', lw: [0.9, 1.3] },
      rail: { line: 'rgba(130,130,130,0.6)', lw: [0.5, 0.7], minZ: 10 },
      village: { fill: '#f3e21c', line: '#59512a' }, nameCol: '#5b2a0c', graticule: 'light'
    }
  };

  function drawLines(ctx, feats, ox, oy, s, bb, lw, color, dash) {
    ctx.beginPath();
    let any = false;
    feats.forEach(f => {
      if (f.b[2] * s < bb[0] || f.b[0] * s > bb[2] || f.b[3] * s < bb[1] || f.b[1] * s > bb[3]) return;
      f.r.forEach(w => { ctx.moveTo(w[0] * s - ox, w[1] * s - oy); for (let i = 2; i < w.length; i += 2) ctx.lineTo(w[i] * s - ox, w[i + 1] * s - oy); any = true; });
    });
    if (!any) return;
    ctx.lineWidth = lw; ctx.strokeStyle = color; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]);
  }
  /* each feature is filled on its own (even-odd only within a feature, for its holes): overlapping features or the same
     feature from two neighbouring cells must not cancel each other out (v3 fix: some towns such as Aylesbury showed white) */
  function drawPolys(ctx, feats, ox, oy, s, bb, fill, line, lw) {
    const outline = new Path2D(); let any = false;
    feats.forEach(f => {
      if (f.b[2] * s < bb[0] || f.b[0] * s > bb[2] || f.b[3] * s < bb[1] || f.b[1] * s > bb[3]) return;
      const p = new Path2D();
      f.r.forEach(w => { p.moveTo(w[0] * s - ox, w[1] * s - oy); for (let i = 2; i < w.length; i += 2) p.lineTo(w[i] * s - ox, w[i + 1] * s - oy); p.closePath(); });
      if (fill) { ctx.fillStyle = fill; ctx.fill(p, 'evenodd'); }
      outline.addPath(p); any = true;
    });
    if (any && line && lw) { ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke(outline); }
  }
  /* railway ticks: short cross bars every ~16 px along the line, as on paper charts */
  function railTicks(ctx, feats, ox, oy, s, bb, color) {
    ctx.beginPath();
    const step = 16, half = 3;
    feats.forEach(f => {
      if (f.b[2] * s < bb[0] || f.b[0] * s > bb[2] || f.b[3] * s < bb[1] || f.b[1] * s > bb[3]) return;
      f.r.forEach(w => {
        let carry = step / 2;
        for (let i = 2; i < w.length; i += 2) {
          const x0 = w[i - 2] * s - ox, y0 = w[i - 1] * s - oy, x1 = w[i] * s - ox, y1 = w[i + 1] * s - oy;
          const L = Math.hypot(x1 - x0, y1 - y0); if (!L) continue;
          const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
          let d = carry;
          while (d < L) { const px = x0 + ux * d, py = y0 + uy * d; ctx.moveTo(px - uy * half, py + ux * half); ctx.lineTo(px + uy * half, py - ux * half); d += step; }
          carry = d - L;
        }
      });
    });
    ctx.lineWidth = 1; ctx.strokeStyle = color; ctx.stroke();
  }
  /* graticule: 30' lines (1 degree when zoomed out) with minute ticks, labelled at whole degrees like "52°N" */
  function graticule(ctx, c, ox, oy, s, size, mode) {
    const b = tileLonLat(c), z = c.z;
    const stepDeg = z >= 7 ? 0.5 : 1;
    const strong = mode === true;
    ctx.strokeStyle = strong ? '#2a2a2a' : 'rgba(60,60,60,0.45)';
    ctx.lineWidth = strong ? (z >= 9 ? 1.1 : 0.8) : 0.6;
    ctx.beginPath();
    for (let lat = Math.floor(b.s / stepDeg) * stepDeg; lat <= b.n + stepDeg; lat += stepDeg) { const y = wy(lat) * s - oy; ctx.moveTo(-2, y); ctx.lineTo(size + 2, y); }
    for (let lon = Math.floor(b.w / stepDeg) * stepDeg; lon <= b.e + stepDeg; lon += stepDeg) { const x = wx(lon) * s - ox; ctx.moveTo(x, -2); ctx.lineTo(x, size + 2); }
    ctx.stroke();
    if (strong && z >= 9) {
      /* minute ticks: on the parallels every 1' of longitude, on the meridians every 1' of latitude; longer every 5' */
      ctx.beginPath(); ctx.lineWidth = 1;
      for (let lat = Math.floor(b.s / 0.5) * 0.5; lat <= b.n + 0.5; lat += 0.5) {
        const y = wy(lat) * s - oy;
        for (let m = Math.floor(b.w * 60) - 1; m <= b.e * 60 + 1; m++) { const x = wx(m / 60) * s - ox, L = m % 5 === 0 ? 8 : 4.5; ctx.moveTo(x, y); ctx.lineTo(x, y - L); }
      }
      for (let lon = Math.floor(b.w / 0.5) * 0.5; lon <= b.e + 0.5; lon += 0.5) {
        const x = wx(lon) * s - ox;
        for (let m = Math.floor(b.s * 60) - 1; m <= b.n * 60 + 1; m++) { const y = wy(m / 60) * s - oy, L = m % 5 === 0 ? 8 : 4.5; ctx.moveTo(x, y); ctx.lineTo(x + L, y); }
      }
      ctx.stroke();
    }
    /* labels: latitude above the line near each half-degree meridian; longitude beside the meridian (rotated) */
    if (z >= 7) {
      const fs = strong ? (z >= 10 ? 20 : z >= 9 ? 17 : 13) : 11;
      ctx.font = `${strong ? 700 : 500} ${fs}px ${FONT}`;
      ctx.fillStyle = strong ? '#1f1f1f' : 'rgba(40,40,40,0.75)';
      ctx.textBaseline = 'bottom';
      for (let lat = Math.floor(b.s); lat <= b.n + 1; lat += (strong ? 1 : 0.5)) {
        const y = wy(lat) * s - oy;
        for (let lon = Math.floor(b.w * 2) / 2 - 0.5; lon <= b.e + 0.5; lon += (z >= 9 ? 0.5 : 1)) {
          const x = wx(lon + (z >= 9 ? 0.25 : 0.5)) * s - ox;
          const t = (Number.isInteger(lat) ? lat + '°' : Math.floor(lat) + '°30′') + 'N';
          const w = ctx.measureText(t).width;
          if (x + w / 2 < -2 || x - w / 2 > size + 2) continue;
          if (strong) { ctx.textAlign = 'center'; ctx.fillText(t, x, y - 9); }
          else { ctx.textAlign = 'left'; ctx.fillText(t, x, y - 2); }
        }
      }
      if (strong) {
        for (let lon = Math.floor(b.w); lon <= b.e + 1; lon++) {
          const x = wx(lon) * s - ox;
          for (let lat = Math.floor(b.s * 2) / 2 - 0.5; lat <= b.n + 0.5; lat += (z >= 9 ? 0.5 : 1)) {
            const y = wy(lat + (z >= 9 ? 0.25 : 0.5)) * s - oy;
            const t = Math.abs(lon) + '°' + (lon < 0 ? 'W' : lon > 0 ? 'E' : '');
            if (y < -60 || y > size + 60 || x < -40 || x > size + 40) continue;
            ctx.save(); ctx.translate(x - 4, y); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(t, 0, 0); ctx.restore();
          }
        }
      }
    }
  }
  /* place names: decluttered on a fixed world-pixel grid so neighbouring tiles agree on which names are shown */
  function namesFor(all, z) {
    const s = 2 ** z, cw = z >= 10 ? 110 : z >= 9 ? 130 : 160, ch = z >= 10 ? 34 : 44;
    const rank = { Capital: 0, City: 1, Town: 2, Village: 3 };
    const minRank = z >= 10 ? 3 : z >= 9 ? 2.5 : z >= 8 ? 2 : 1;
    const best = new Map();
    all.forEach(n => {
      const r = rank[n.t] ?? 4; if (r > minRank) return;
      const k = Math.floor(n.x * s / cw) + ':' + Math.floor(n.y * s / ch);
      const o = best.get(k);
      if (!o || r < o.r || (r === o.r && n.n < o.n.n)) best.set(k, { r, n });
    });
    return [...best.values()].map(v => v.n);
  }
  function villageDots(ctx, all, ox, oy, s, size) {
    const seen = new Set();
    all.forEach(n => {
      if (n.t !== 'Village') return;
      const k = Math.floor(n.x * s / 34) + ':' + Math.floor(n.y * s / 34); if (seen.has(k)) return; seen.add(k);
      const x = n.x * s - ox, y = n.y * s - oy; if (x < -6 || x > size + 6 || y < -6 || y > size + 6) return;
      ctx.beginPath(); ctx.arc(x, y, 2.9, 0, Math.PI * 2); ctx.fillStyle = ST.chart.village.fill; ctx.fill(); ctx.lineWidth = 0.8; ctx.strokeStyle = ST.chart.village.line; ctx.stroke();
    });
  }
  function drawNames(ctx, names, ox, oy, s, size, z, st) {
    names.forEach(n => {
      const x = n.x * s - ox, y = n.y * s - oy;
      if (x < -160 || x > size + 160 || y < -40 || y > size + 40) return;
      const isVillage = n.t === 'Village';
      if (isVillage && z >= 10) {
        ctx.beginPath(); ctx.arc(x, y, z >= 11 ? 4.2 : 3.4, 0, Math.PI * 2); ctx.fillStyle = st.village.fill; ctx.fill(); ctx.lineWidth = 0.9; ctx.strokeStyle = st.village.line; ctx.stroke();
      }
      const big = n.t === 'Capital' || n.t === 'City';
      const fs = big ? (z >= 9 ? 15 : 12.5) : n.t === 'Town' ? (z >= 10 ? 13 : 11.5) : 11.5;
      const txt = isVillage ? n.n : (st === ST.chart ? n.n.toUpperCase() : n.n);
      ctx.font = `${isVillage ? 500 : 700} ${fs}px ${FONT}`;
      ctx.textAlign = isVillage ? 'left' : 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineJoin = 'round';
      const tx = isVillage ? x + 6 : x, ty = isVillage ? y : y;
      ctx.strokeText(txt, tx, ty); ctx.fillStyle = st.nameCol; ctx.fillText(txt, tx, ty);
    });
  }

  function makeBase(L, opts) {
    const style = ST[opts.style] || ST.chart;
    const Layer = L.GridLayer.extend({
      createTile(c, done) {
        const tile = document.createElement('canvas');
        const dpr = Math.min(2, window.devicePixelRatio || 1), size = 256;
        tile.width = size * dpr; tile.height = size * dpr;
        const ctx = tile.getContext('2d'); ctx.scale(dpr, dpr);
        const s = 2 ** c.z, ox = c.x * size, oy = c.y * size, z = c.z;
        const bb = [ox - 8, oy - 8, ox + size + 8, oy + size + 8];
        fontP.then(() => filesFor(c)).then(names => Promise.all(names.map(load))).then(parts => {
          const get = k => parts.flatMap(p => p[k] || []);
          ctx.lineJoin = 'round'; ctx.lineCap = 'round';
          const hi = z >= 9 ? 1 : 0;
          if (style.wood && z >= (style === ST.chart ? 8 : 9)) {
            /* until zoomed in only the larger woods (width + height over 4.5 km; 3.5 km at tile zoom 10; 1.5 km from zoom 11), as on the paper chart */
            const wmin = (z >= 11 ? 1.5 : z >= 10 ? 3.5 : 4.5) / 111 * 256 / 360;
            drawPolys(ctx, wmin ? get('wood').filter(f => (f.b[2] - f.b[0]) + (f.b[3] - f.b[1]) > wmin) : get('wood'), ox, oy, s, bb, style.wood.fill, null, 0);
          }
          drawPolys(ctx, get('water'), ox, oy, s, bb, style.water.fill, style.water.line, style.water.lw);
          /* towns: outlined from zoom 8; on the overview only the larger towns, unoutlined */
          const towns = z <= 7 ? get('town').filter(f => (f.b[2] - f.b[0]) + (f.b[3] - f.b[1]) > (z <= 6 ? 6 : 3) / 111 * 256 / 360) : get('town');
          drawPolys(ctx, towns, ox, oy, s, bb, style.town.fill, z <= 7 ? null : style.town.line, style.town.lw);
          /* small streams are left out until zoomed in, as on the paper chart */
          const rivers = style.river.minLen && z < 11 ? get('river').filter(f => (f.b[2] - f.b[0]) + (f.b[3] - f.b[1]) > style.river.minLen / 111 * 256 / 360 * (z >= 10 ? 1 : 1.6)) : get('river');
          drawLines(ctx, rivers, ox, oy, s, bb, style.river.lw[hi], style.river.line);
          if (z >= (style.aroad2.minZ || 9)) drawLines(ctx, get('aroad2'), ox, oy, s, bb, style.aroad2.lw, style.aroad2.line);
          if (z >= (style.rail.minZ || 0)) drawLines(ctx, get('rail'), ox, oy, s, bb, style.rail.lw[hi], style.rail.line);
          if (style.rail.ticks && z >= 9) railTicks(ctx, get('rail'), ox, oy, s, bb, style.rail.line);
          ['aroad', 'mway'].forEach(k => {
            const r = style[k];
            if (z < (r.minZ || 0)) return;
            drawLines(ctx, get(k), ox, oy, s, bb, z <= 6 ? 0.8 : r.lw[hi], r.line); /* overview: motorways only, thin */
            if (r.inner && z >= 9) drawLines(ctx, get(k), ox, oy, s, bb, r.ilw, r.inner);
          });
          if (style.graticule) graticule(ctx, c, ox, oy, s, size, style.graticule);
          if (z >= 7) drawNames(ctx, namesFor(get('name'), z), ox, oy, s, size, z, style);
          /* zoom 9: village dots without names (the paper chart marks small settlements with yellow dots) */
          if (z === 9 && style === ST.chart) villageDots(ctx, get('name'), ox, oy, s, size);
          done(null, tile);
        }).catch(e => done(e, tile));
        return tile;
      }
    });
    return new Layer(Object.assign({ tileSize: 256, minZoom: 5, maxZoom: 16, updateWhenZooming: false, keepBuffer: 2 }, opts.layer || {}));
  }

  /* ---------- airspace ---------- */
  const ASP = {
    chart: {
      A: { line: '#5e2a5e', lw: 1.5, band: 'rgba(100,56,106,0.60)', bw: 14 },
      D: { line: '#2f3f8e', lw: 1.4, band: 'rgba(76,86,140,0.55)', bw: 14 },
      E: { line: '#2f3f8e', lw: 1.0, band: 'rgba(66,84,168,0.24)', bw: 8, dash: [9, 5] },
      CTR: { line: '#2f3f8e', lw: 1.7, band: 'rgba(76,86,140,0.58)', bw: 14, fill: 'rgba(120,135,205,0.08)' },
      ATZ: { line: '#353d8c', lw: 2.3 },
      MATZ: { line: '#4a3270', lw: 4.6, dash: [0.1, 11] },
      DRP: { line: '#b3123f', lw: 1.5, hatch: '#c41f4c', bw: 8 },
      TMZ: { line: '#3b3b3b', lw: 1.4, dash: [8, 4], band: 'rgba(60,60,60,0.16)', bw: 7 },
      RMZ: { line: '#0f6a8c', lw: 1.4, dash: [8, 4], band: 'rgba(15,106,140,0.18)', bw: 7 },
      OTHER: { line: 'rgba(70,60,140,0.55)', lw: 0.8, dash: [3, 3] }
    },
    sky: {
      A: { line: '#8c1d43', lw: 1.4, band: 'rgba(238,146,160,0.55)', bw: 11 },
      D: { line: '#2b3893', lw: 1.4, band: 'rgba(160,168,230,0.50)', bw: 11 },
      E: { line: '#2b3893', lw: 1.1, band: 'rgba(160,168,230,0.30)', bw: 8, dash: [8, 5] },
      CTR: { line: '#6a2471', lw: 1.6, band: 'rgba(214,96,120,0.30)', bw: 7, fill: 'rgba(242,150,150,0.40)' },
      ATZ: { line: '#8b1347', lw: 2.6, dash: [0.1, 5.5], fill: 'rgba(242,160,168,0.38)' },
      MATZ: { line: '#6a4a8c', lw: 2.0, dash: [0.1, 6] },
      DRP: { line: '#d42a2a', lw: 1.3, hatch: '#e04545', bw: 7 },
      TMZ: { line: '#262626', lw: 1.3, dash: [7, 4], band: 'rgba(40,40,40,0.12)', bw: 7 },
      RMZ: { line: '#0b7285', lw: 1.3, dash: [7, 4], band: 'rgba(11,114,133,0.16)', bw: 7 },
      OTHER: { line: 'rgba(90,90,90,0.5)', lw: 0.8, dash: [3, 3] }
    }
  };
  function aspStyle(a, style) {
    const P = ASP[style] || ASP.chart, k = a.k, c = a.c;
    if (k === 'CTR') return P.CTR;
    if (k === 'CTA' || k === 'TMA') return c === 'A' ? P.A : c === 'E' || c === 'G' || !c ? P.E : P.D;
    if (k === 'ATZ') return P.ATZ;
    if (k === 'MATZ') return P.MATZ;
    if (k === 'D' || k === 'R' || k === 'P') return Object.assign({}, P.DRP, a.bn ? { dash: [7, 4] } : null, k === 'P' ? { fill: 'rgba(200,30,60,0.12)' } : null);
    if (k === 'TMZ') return P.TMZ;
    if (k === 'RMZ') return P.RMZ;
    return P.OTHER;
  }
  const ORDER = { SPORT: 0, W: 0, LFZ: 0, OTHER: 0, TMA: 1, CTA: 2, CTR: 3, TMZ: 4, RMZ: 4, MATZ: 5, D: 6, R: 7, P: 8, ATZ: 9 };
  function hatchPattern(ctx, color) {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const g = c.getContext('2d'); g.strokeStyle = color; g.lineWidth = 1.3;
    g.beginPath(); g.moveTo(-2, 10); g.lineTo(10, -2); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(6, 10); g.lineTo(10, 6); g.stroke();
    return ctx.createPattern(c, 'repeat');
  }
  function worldRing(a, ringOf) {
    if (a._wr) return a._wr;
    const r = ringOf(a), w = new Float64Array(r.length * 2);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    r.forEach((p, i) => { const x = wx(p.lon), y = wy(p.lat); w[2 * i] = x; w[2 * i + 1] = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; });
    a._wr = w; a._wb = [x0, y0, x1, y1];
    return w;
  }
  function makeAirspace(L, opts) {
    const Layer = L.GridLayer.extend({
      setList(list) { this._list = list; this.redraw(); },
      createTile(c) {
        const tile = document.createElement('canvas');
        const dpr = Math.min(2, window.devicePixelRatio || 1), size = 256;
        tile.width = size * dpr; tile.height = size * dpr;
        const ctx = tile.getContext('2d'); ctx.scale(dpr, dpr);
        const s = 2 ** c.z, ox = c.x * size, oy = c.y * size, z = c.z;
        const k = z >= 9 ? 1 : z >= 8 ? 0.8 : z >= 7 ? 0.6 : 0.45;
        const list = (this._list || []).slice().sort((p, q) => (ORDER[p.k] || 0) - (ORDER[q.k] || 0));
        list.forEach(a => {
          const w = worldRing(a, opts.ringOf), b = a._wb;
          if (b[2] * s < ox - 20 || b[0] * s > ox + size + 20 || b[3] * s < oy - 20 || b[1] * s > oy + size + 20) return;
          if (w.length < 6) return;
          const st = aspStyle(a, opts.style);
          if ((a.k === 'SPORT' || a.k === 'W' || a.k === 'LFZ' || a.k === 'OTHER') && z < 9) return;
          /* whole-UK overview (tile zoom 5-6): only the major controlled-airspace outlines (control zones, terminal areas and
             control areas with a base below 5,500 ft) and only the big danger/restricted/prohibited areas, drawn as thin
             outlines with no edge bands, fills or hatching. Zone circles, TMZ/RMZ and the rest come in from zoom 7. */
          const ov = z <= 6;
          if (ov) {
            const loFt = !a.lo ? 0 : a.lo[1] === 'FL' ? a.lo[0] * 100 : a.lo[1] === 'SFC' ? 0 : Number(a.lo[0]);
            const size = (b[2] - b[0] + b[3] - b[1]) * 360 / 256 * 111; /* width + height, km (roughly) */
            const major = a.k === 'CTR' || ((a.k === 'TMA' || a.k === 'CTA') && loFt < 5500) || ((a.k === 'D' || a.k === 'R' || a.k === 'P') && size > 40);
            if (!major) return;
          }
          const path = new Path2D();
          path.moveTo(w[0] * s - ox, w[1] * s - oy);
          for (let i = 2; i < w.length; i += 2) path.lineTo(w[i] * s - ox, w[i + 1] * s - oy);
          path.closePath();
          ctx.lineJoin = 'round';
          if (st.fill && !ov) { ctx.fillStyle = st.fill; ctx.fill(path); }
          if (!ov && (st.band || (st.hatch && z >= 8))) {
            ctx.save(); ctx.clip(path);
            ctx.lineWidth = 2 * st.bw * k; ctx.setLineDash([]);
            ctx.strokeStyle = st.hatch ? hatchPattern(ctx, st.hatch) : st.band;
            ctx.stroke(path); ctx.restore();
          }
          ctx.lineCap = st.dash && st.dash[0] < 1 ? 'round' : 'butt';
          ctx.setLineDash(st.dash ? st.dash.map(v => v < 1 ? v : v * Math.max(0.7, k)) : []);
          ctx.lineWidth = ov ? Math.max(1.1, st.lw * 0.7) : st.lw * (st.dash && st.dash[0] < 1 ? Math.max(0.75, k) : 1);
          ctx.strokeStyle = st.line; ctx.stroke(path); ctx.setLineDash([]);
        });
        return tile;
      }
    });
    return new Layer(Object.assign({ tileSize: 256, updateWhenZooming: false, keepBuffer: 2 }, opts.layer || {}));
  }

  /* ---------- label text ---------- */
  function ftTxt(lim, unit) {
    if (!lim) return '';
    if (lim[1] === 'SFC') return 'SFC';
    if (lim[1] === 'FL') return 'FL' + lim[0];
    return Number(lim[0]).toLocaleString('en-GB').replace(/,/g, unit === "'" ? '' : ',') + (unit || '') + (lim[1] === 'AGL' ? ' AGL' : '');
  }
  /* chart style vertical limits: "2500'-5500'", or "5500'+" when the top is in the upper airspace */
  function limitsChart(a) {
    const hiFt = a.hi ? (a.hi[1] === 'FL' ? a.hi[0] * 100 : Number(a.hi[0])) : 0;
    if ((a.k === 'TMA' || a.k === 'CTA') && a.hi && a.hi[1] === 'FL' && a.hi[0] >= 195) return ftTxt(a.lo, "'") + '+';
    if ((a.k === 'TMA' || a.k === 'CTA') && a.c === 'A' && hiFt >= 19500) return ftTxt(a.lo, "'") + '+';
    return ftTxt(a.lo, "'") + '-' + ftTxt(a.hi, "'");
  }
  function limitsFt(a) { return ftTxt(a.lo, ' ft').replace(' ft', '') + '–' + ftTxt(a.hi, ' ft'); }
  function shortName(a) {
    let n = String(a.n || '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (/^LONDON TMA/.test(n)) return 'LTMA';
    if (/^SCOTTISH TMA/.test(n) && a.k !== 'TMZ') return 'STMA';
    if (/^MANCHESTER TMA/.test(n)) return 'MTMA';
    n = n.replace(/^LONDON (GATWICK|LUTON|STANSTED|CITY|HEATHROW|SOUTHEND|BIGGIN HILL) /, '$1 ').replace(/ (\d+[A-Z]?|[A-Z])$/, '');
    if (a.k === 'D' || a.k === 'R' || a.k === 'P') return n.replace(/^EG/, '').split(' ')[0];
    return n;
  }
  /* D/R/P chart label: "R214/2.4" (upper limit in thousands of feet) or "D129/FL120" */
  function drpLabel(a) {
    const id = shortName(a);
    const t = a.hi ? (a.hi[1] === 'FL' ? 'FL' + a.hi[0] : (Number(a.hi[0]) / 1000).toFixed(1).replace(/\.0$/, '')) : '';
    /* '*' = the upper limit changes by NOTAM (UK AIP ENR 5.1 remark), e.g. D138A normally 6,000 ft, up to 60,000 ft when notified */
    return id + (t ? '/' + t : '') + (a.vn && /NOTAM|notified/i.test(a.vn) ? '*' : '');
  }

  return { makeBase, makeAirspace, aspStyle, limitsChart, limitsFt, shortName, drpLabel, ftTxt, FONT, wx, wy, ORDER };
})();
window.Chart500 = Chart500;
