/* Animated ground diagram + taxi routes (airfield pages). Data: data/taxi-diagrams.js.
   Drawn to scale in local metres (x east, y north); SVG uses y = -north. Not for navigation. */
const TaxiUI = (() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const D = () => (typeof TAXI_DIAGRAMS !== 'undefined' ? TAXI_DIAGRAMS : {});
  // has / hasCircuit defined with section()
  const f1 = (n) => Math.round(n * 10) / 10;
  const pt = (p) => `${f1(p[0])},${f1(-p[1])}`;

  /* ---------- geometry ---------- */
  function rwyPoly(r) {
    const dx = r.p2[0] - r.p1[0], dy = r.p2[1] - r.p1[1], L = Math.hypot(dx, dy);
    const nx = -dy / L * r.w / 2, ny = dx / L * r.w / 2;
    return [[r.p1[0] + nx, r.p1[1] + ny], [r.p2[0] + nx, r.p2[1] + ny], [r.p2[0] - nx, r.p2[1] - ny], [r.p1[0] - nx, r.p1[1] - ny]];
  }
  /* Rounded-corner dense polyline. Returns pts, cumulative dist, and the dense index of every source vertex. */
  function densify(src, radius) {
    const P = src.map((s) => s.p), out = [], at = [];
    const push = (p) => out.push(p);
    for (let i = 0; i < P.length; i++) {
      if (i === 0 || i === P.length - 1) { at.push(out.length); push(P[i]); continue; }
      const a = P[i - 1], b = P[i], c = P[i + 1];
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const r = Math.min(radius, l1 * 0.45, l2 * 0.45);
      const s = [b[0] + (a[0] - b[0]) * r / l1, b[1] + (a[1] - b[1]) * r / l1];
      const e = [b[0] + (c[0] - b[0]) * r / l2, b[1] + (c[1] - b[1]) * r / l2];
      const N = 10;
      for (let k = 0; k <= N; k++) {
        const t = k / N, u = 1 - t;
        if (k === N / 2) at.push(out.length);
        push([u * u * s[0] + 2 * u * t * b[0] + t * t * e[0], u * u * s[1] + 2 * u * t * b[1] + t * t * e[1]]);
      }
    }
    const dist = [0];
    for (let i = 1; i < out.length; i++) dist.push(dist[i - 1] + Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]));
    return { pts: out, dist, at };
  }
  /* Timeline: base speed (metres of diagram per second of animation), per-segment speed factor, pauses at holds. */
  function timeline(route) {
    const g = densify(route.pts, 14), BASE = 55;
    const T = [0]; let sp = route.pts[0].speed || 1, vi = 0;
    const evT = new Array(route.pts.length).fill(0);
    for (let i = 1; i < g.pts.length; i++) {
      while (vi + 1 < g.at.length && g.at[vi + 1] <= i - 1) { vi++; if (route.pts[vi].speed) sp = route.pts[vi].speed; }
      T.push(T[i - 1] + (g.dist[i] - g.dist[i - 1]) / (BASE * sp));
    }
    // insert pauses: every point after a paused vertex shifts later
    const pauses = [];
    route.pts.forEach((q, j) => { if (q.pause) pauses.push([g.at[j], q.pause / 1000]); });
    const T2 = T.map((t, i) => t + pauses.filter(([ix]) => ix < i).reduce((s, [, d]) => s + d, 0));
    route.pts.forEach((q, j) => { evT[j] = T2[g.at[j]]; });
    return { ...g, T: T2, evT, total: T2[T2.length - 1] + 0.6 };
  }

  /* ---------- static markup ---------- */
  function lblGroup(x, y, inner, cls) {
    return `<g class="tx-lg ${cls || ''}" data-x="${f1(x)}" data-y="${f1(-y)}" transform="translate(${f1(x)},${f1(-y)})">${inner}</g>`;
  }
  function svgMarkup(G, uid) {
    const [x0, y0, x1, y1] = G.frame;
    let s = `<rect class="tx-bg" x="${x0 - 2000}" y="${-y1 - 2000}" width="${x1 - x0 + 4000}" height="${y1 - y0 + 4000}"/>`;
    s += `<g class="tx-sat" hidden></g>`;
    s += `<g class="tx-base">`;
    (G.apron || []).forEach((a) => { s += `<polygon class="tx-apron" points="${a.p.map(pt).join(' ')}"/>`; });
    (G.bld || []).forEach((b) => { s += `<polygon class="tx-bld" points="${b.map(pt).join(' ')}"/>`; });
    (G.rwy || []).forEach((r) => {
      const dx = r.p2[0] - r.p1[0], dy = r.p2[1] - r.p1[1], L = Math.hypot(dx, dy);
      const ux = dx / L, uy = dy / L, nx = -uy, ny = ux, hw = r.w / 2;
      s += `<polygon class="tx-rwy ${r.s === 'grass' ? 'grass' : ''}" points="${rwyPoly(r).map(pt).join(' ')}"/>`;
      if (r.s !== 'grass') {
        const e = hw - 0.8;
        [[e], [-e]].forEach(([off]) => {
          s += `<line class="tx-redge" x1="${f1(r.p1[0] + nx * off)}" y1="${f1(-(r.p1[1] + ny * off))}" x2="${f1(r.p2[0] + nx * off)}" y2="${f1(-(r.p2[1] + ny * off))}"/>`;
        });
        s += `<line class="tx-rcl" x1="${f1(r.p1[0])}" y1="${f1(-r.p1[1])}" x2="${f1(r.p2[0])}" y2="${f1(-r.p2[1])}"/>`;
        // White threshold bar at each end (as drawn on the aerodrome chart).
        const bar = (origin, dir) => {
          const d0 = dir * 2.2, d1 = dir * 4.6, w = hw - 1;
          const pts = [
            [origin[0] + ux * d0 + nx * w, origin[1] + uy * d0 + ny * w],
            [origin[0] + ux * d1 + nx * w, origin[1] + uy * d1 + ny * w],
            [origin[0] + ux * d1 - nx * w, origin[1] + uy * d1 - ny * w],
            [origin[0] + ux * d0 - nx * w, origin[1] + uy * d0 - ny * w]
          ];
          return `<polygon class="tx-thrbar" points="${pts.map(pt).join(' ')}"/>`;
        };
        s += bar(r.p1, 1) + bar(r.p2, -1);
      }
    });
    (G.twy || []).forEach((t) => {
      const d = 'M' + t.p.map(pt).join(' L');
      // Shoulder, pavement, then a crisp yellow centreline so the taxiway reads clearly from the air.
      s += `<path class="tx-twy-sh ${t.s}" d="${d}" stroke-width="${t.w + 5}"/><path class="tx-twy-edge ${t.s}" d="${d}" stroke-width="${t.w + 2}"/><path class="tx-twy ${t.s}" d="${d}" stroke-width="${t.w}"/><path class="tx-twy-cl" d="${d}"/>`;
    });
    (G.holds || []).forEach((h) => {
      const t = (G.twy || []).find((w) => w.id === h.twy);
      let ang = 0;
      if (t) {
        let best = 1e9;
        for (let i = 1; i < t.p.length; i++) {
          const a = t.p[i - 1], b = t.p[i], vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
          const u = Math.max(0, Math.min(1, ((h.p[0] - a[0]) * vx + (h.p[1] - a[1]) * vy) / L2));
          const dd = Math.hypot(a[0] + vx * u - h.p[0], a[1] + vy * u - h.p[1]);
          if (dd < best) { best = dd; ang = Math.atan2(vy, vx); }
        }
      }
      const hw = ((t && t.w) || 9) / 2 + 3, nx = -Math.sin(ang) * hw, ny = Math.cos(ang) * hw;
      const tx = Math.cos(ang), ty = Math.sin(ang);
      // ICAO-style yellow ladder (several short bars across the taxiway), as on the aerodrome chart.
      const nBars = 4, spacing = 1.7;
      for (let i = 0; i < nBars; i++) {
        const o = (i - (nBars - 1) / 2) * spacing;
        const cx = h.p[0] + tx * o, cy = h.p[1] + ty * o;
        s += `<line class="tx-hold-bar" data-hold="${esc(h.id)}" x1="${f1(cx + nx)}" y1="${f1(-(cy + ny))}" x2="${f1(cx - nx)}" y2="${f1(-(cy - ny))}"/>`;
      }
    });
    s += `</g><g class="tx-route-g"><path class="tx-route-all" d=""/><path class="tx-route-done" d=""/><g class="tx-arrows"></g></g><g class="tx-labels">`;
    // runway designators (true heading figures shown in the key, not on the drawing)
    (G.rwy || []).forEach((r) => {
      const dx = r.p2[0] - r.p1[0], dy = r.p2[1] - r.p1[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
      const g = r.s === 'grass';
      const A = g ? [r.p1[0] - ux * 26 + uy * 22, r.p1[1] - uy * 26 - ux * 22] : [r.p1[0] - ux * 30, r.p1[1] - uy * 30];
      const B = g ? [r.p2[0] + uy * 26, r.p2[1] - ux * 26] : [r.p2[0] - uy * 26 + ux * 4, r.p2[1] + ux * 26 + uy * 4];
      [[A, r.a], [B, r.b]].forEach(([p, t]) => { s += lblGroup(p[0], p[1], `<text class="tx-rno ${g ? 'grass' : ''}" y="4">${esc(t)}</text>`); });
    });
    (G.twy || []).forEach((t) => {
      if (!t.tag) return;
      // ICAO-style location sign (yellow board, black letters) on a short post, pointing at the taxiway.
      s += lblGroup(t.tag[0], t.tag[1], `<g class="tx-sign tx-sign-loc">
        <line class="tx-sign-pole" x1="0" y1="0" x2="0" y2="-8"/>
        <circle class="tx-sign-dot" cx="0" cy="0" r="1.7"/>
        <rect class="tx-sign-board" x="-12" y="-26" width="24" height="18" rx="1.6"/>
        <text class="tx-sign-id" x="0" y="-13">${esc(t.id)}</text>
      </g>`);
    });
    (G.holds || []).forEach((h) => {
      const sub = h.sub || '';
      const subLines = sub ? String(sub).split(/\s+/) : [];
      const longest = Math.max(h.id.length, 0, ...subLines.map((l) => l.length));
      const w = Math.max(30, 14 + longest * 6.3);
      const lineH = 8.2;
      const ht = subLines.length ? 12.4 + subLines.length * lineH : 16;
      const side = h.side || 'n';
      const off = (h.off || { n: [-w / 2, -ht - 8], s: [-w / 2, 11], e: [11, -ht / 2], w: [-11 - w, -ht / 2] }[side]).slice();
      if (h.shift) { off[0] += h.shift[0]; off[1] += h.shift[1]; }
      const mid = off[0] + w / 2;
      let ax = mid, ay = (off[1] > 2) ? off[1] : off[1] + ht;
      if (off[0] > 4) { ax = off[0]; ay = off[1] + ht / 2; }
      if (off[0] + w < -4) { ax = off[0] + w; ay = off[1] + ht / 2; }
      const subTx = subLines.map((line, i) => `<text class="tx-sign-sub" x="${f1(mid)}" y="${f1(off[1] + 11.6 + (i + 1) * lineH)}">${esc(line)}</text>`).join('');
      const idY = off[1] + (subLines.length ? 10.2 : 11.4);
      s += lblGroup(h.p[0], h.p[1], `<g class="tx-sign tx-sign-mand tx-hold-lbl" data-hold="${esc(h.id)}">
        <line class="tx-sign-pole" x1="0" y1="0" x2="${f1(ax)}" y2="${f1(ay)}"/>
        <circle class="tx-sign-dot" cx="0" cy="0" r="1.7"/>
        <rect class="tx-sign-board" x="${f1(off[0])}" y="${f1(off[1])}" width="${f1(w)}" height="${ht}" rx="1.6"/>
        <text class="tx-sign-id" x="${f1(mid)}" y="${f1(idY)}">${esc(h.id)}</text>${subTx}
      </g>`);
    });
    const wdis = G.wdis || (G.wdi ? [G.wdi] : []);
    wdis.forEach((wdi) => {
      const p = wdi.p;
      s += lblGroup(p[0], p[1], `<g class="tx-wdi" aria-label="Windsock, Wind Direction Indicator (WDI)">
        <line class="tx-wdi-pole" x1="0" y1="11" x2="0" y2="-13"/>
        <circle class="tx-wdi-base" cx="0" cy="11" r="2.2"/>
        <path class="tx-wdi-sock" d="M0,-12 L17,-9 Q19,-6.2 17,-3.4 L0,-1 Z"/>
        <text class="tx-lbl wdi" x="-14" y="-4" text-anchor="end">Windsock</text>
        <text class="tx-lbl wdi sub" x="-14" y="8" text-anchor="end">(WDI)</text>
      </g>`);
    });
    if (G.control) s += lblGroup(G.control.p[0], G.control.p[1], `<circle class="tx-ctl" r="3.4"/><text class="tx-lbl" x="-6" y="3.5" text-anchor="end">${esc(G.control.label)}</text>`);
    (G.apron || []).forEach((a) => { if (a.lbl) s += lblGroup(a.lbl[0], a.lbl[1], `<text class="tx-lbl apron" y="3.5">${esc(a.name)}</text>`); });
    (G.labels || []).forEach((l) => { s += lblGroup(l.p[0], l.p[1], `<text class="tx-lbl soft" y="3.5">${esc(l.t)}</text>`); });
    s += `</g>`;
    // aircraft: top view, nose up, ~22 px long, drawn in screen px and scaled by the label scaler
    s += `<g class="tx-lg tx-plane" data-x="0" data-y="0" data-fixed="1" transform="translate(-9999,-9999)"><g class="tx-plane-r">
      <path class="tx-plane-b" d="M0,-11 C1.6,-11 2,-8 2,-5 L2,-2 L11,0.5 L11,2.6 L2,2 L1.5,7 L5,8.6 L5,10.2 L0,9.6 L-5,10.2 L-5,8.6 L-1.5,7 L-2,2 L-11,2.6 L-11,0.5 L-2,-2 L-2,-5 C-2,-8 -1.6,-11 0,-11 Z"/></g></g>`;
    return s;
  }

  function dataset(icao, kind) {
    const id = String(icao || '').toUpperCase();
    if (kind === 'circuit') return (typeof CIRCUIT_DIAGRAMS !== 'undefined' && CIRCUIT_DIAGRAMS[id]) || null;
    return D()[id] || null;
  }
  function has(icao) { return !!dataset(icao, 'taxi'); }
  function hasCircuit(icao) { return !!dataset(icao, 'circuit'); }

  /* ---------- circuits drawn on the taxi (airport) map ---------- */
  const HAND = { LH: 'Left-Hand (LH)', RH: 'Right-Hand (RH)' };
  function cctName(r) { return `Runway ${r.rwy} ${HAND[r.hand] || r.hand}${r.unpub ? ' (not published)' : (r.var ? ' (variable)' : '')}`; }
  function cctHeight(CC) { return String(CC.height || '').split(/\.\s/)[0].replace(/\.$/, ''); }
  const LEGS = [['Upwind', 1, 2], ['Crosswind', 2, 4], ['Downwind', 4, 6], ['Base', 6, 8], ['Final', 8, 10]];

  function section(icao, kind) {
    kind = kind || 'taxi';
    const G = dataset(icao, kind);
    if (!G) return '';
    const uid = (kind === 'circuit' ? 'cc-' : 'tx-') + G.icao;
    const attr = kind === 'circuit' ? 'data-cc' : 'data-tx';
    const routes = (G.routes || []).map((r, i) => `<button type="button" class="tx-rbtn${i === 0 ? ' on' : ''}" data-tx-route="${esc(r.id)}" aria-pressed="${i === 0}"><b>${esc(r.label)}</b><span>${esc(r.sub)}</span></button>`).join('');
    const rw = (G.rwy || []).map((r) => `<li><b>${esc(r.a)}/${esc(r.b)}</b> ${r.s === 'grass' ? 'grass' : 'asphalt'}, ${esc(r.dim)}. ${esc(r.a)} is ${esc(r.ha)} true heading, ${esc(r.b)} is ${esc(r.hb)} true heading.</li>`).join('');
    const legend = (G.legend || (kind === 'circuit' ? [
      { cls: 'rw', t: 'Hard runway' }, { cls: 'gr', t: 'Grass runway' },
      { cls: 'rt', t: 'Circuit path and arrows' }, { cls: 'wd', t: 'Windsock (WDI)' }
    ] : [
      { cls: 'rw', t: 'Hard runway' }, { cls: 'gr', t: 'Grass runway' },
      { cls: 'ho', t: 'Holding-point sign (red)' }, { cls: 'loc', t: 'Taxiway sign (yellow)' },
      { cls: 'wd', t: 'Windsock (WDI)' }, { cls: 'rt', t: 'Taxi route and arrows' }
    ])).map((x) => `<span><i class="lg ${esc(x.cls)}"></i>${esc(x.t)}</span>`).join('');
    const factItems = (G.facts && G.facts.length) ? G.facts : null;
    const facts = factItems ? factItems.map((f) => `<li>${f}</li>`).join('') : rw;
    const cwc = (G.checkWithAirfield || []).map((f) => `<li>${f}</li>`).join('');
    const sources = (G.sources || []).map((s) => `<li>${s}</li>`).join('');
    const intro = kind === 'circuit'
      ? 'Satellite photo is on, so you can match what you will see from the air. Each published circuit is a schematic standard pattern (upwind, crosswind, downwind, base, final) aligned with the runway true heading and the published Left-Hand (LH) or Right-Hand (RH) direction. The exact size and ground track are not published as co-ordinates, so they are marked Check with airfield. Pick a circuit, then press Play to watch the aircraft fly it. Pinch, use + and −, or tap Enlarge. You can turn the photo off if you want the plain diagram.'
      : 'Satellite photo is on, so you can match what you will see from the air. Signposts mark each taxiway and holding point. Arrows show which way the aircraft moves. Pick a route, then press Play. Pinch, use + and −, or tap Enlarge. You can turn the photo off if you want the plain diagram.';
    const routeBlock = (G.routes && G.routes.length)
      ? `<div class="tx-routes${G.routes.length > 8 ? ' tx-routes-many' : ''}" role="group" aria-label="${kind === 'circuit' ? 'Choose a circuit' : 'Choose a taxi route'}">${routes}</div>`
      : `<p class="af-line af-small">Animated taxi routes are not drawn where the official chart does not publish a single fixed path. The satellite photo, runways, windsock and any holding-point signposts still show the published layout.</p>`;
    const title = kind === 'circuit' ? `Circuit map of ${esc(G.name)}. Schematic pattern for study. Not for navigation.` : `Ground diagram of ${esc(G.name)} with the chosen taxi route. Not for navigation.`;
    const CC = kind === 'taxi' ? dataset(icao, 'circuit') : null;
    const cctBar = CC ? `<div class="tx-cct-bar">
          <div class="tx-cct-tabs" role="group" aria-label="Circuits on the airport map">
            <button type="button" class="tx-cct-tab" data-tx-cct-off aria-pressed="true">Circuits Off</button>
            <button type="button" class="tx-cct-tab" data-tx-cct-on aria-pressed="false">Circuits On</button>
          </div>
          <label class="tx-cct-pick" hidden><span>Circuit</span>
            <select class="tx-cct-sel" data-tx-cct-sel aria-label="Choose a circuit">${CC.routes.map((r, i) => `<option value="${i}">${esc(cctName(r))}</option>`).join('')}</select>
          </label>
        </div>` : '';
    const cctInfo = CC ? `<div class="tx-cct-info" hidden>
          <ul class="tx-facts af-small">${(CC.facts || []).map((f) => `<li>${f}</li>`).join('')}</ul>
          ${(CC.checkWithAirfield || []).length ? `<div class="tx-cwc"><b>Check with airfield</b> (not published, so not drawn as a fixed track):<ul class="af-small">${CC.checkWithAirfield.map((f) => `<li>${f}</li>`).join('')}</ul></div>` : ''}
          <details class="tx-src af-small"><summary>Circuit sources</summary><ul>${(CC.sources || []).map((x) => `<li>${x}</li>`).join('')}</ul>
            <p>Study pattern only, not a published ground track. Not for navigation. Always use the current AIP chart and the airfield's briefing.</p></details>
        </div>` : '';
    return `
      <div class="tx${kind === 'circuit' ? ' tx-kind-cct' : ''}" id="${uid}" ${attr}="${esc(G.icao)}">
        ${cctBar}
        <p class="af-line af-small tx-intro">${intro}</p>
        ${routeBlock}
        <div class="tx-stage" data-tx-stage>
          <svg class="tx-svg" xmlns="${NS}" role="img" aria-label="${title}" preserveAspectRatio="xMidYMid meet">${svgMarkup(G, uid)}</svg>
          <div class="tx-north" aria-hidden="true"><svg viewBox="0 0 20 26"><path d="M10 1 L16 22 L10 17 L4 22 Z"/></svg><span>N</span></div>
        </div>
        ${CC ? `<div class="tx-cct-cap" data-tx-cct-cap hidden></div>` : ''}
        <div class="tx-foot" aria-hidden="true"><div class="tx-scale"><i></i><span></span></div><div class="tx-nfn">NOT FOR NAVIGATION</div></div>
        <div class="tx-ctrl">
          ${(G.routes && G.routes.length) ? `<button type="button" class="btn btn-primary tx-play" data-tx-play>▶ Play</button>
          <button type="button" class="tx-cbtn" data-tx-follow aria-pressed="false">Follow plane</button>` : ''}
          <button type="button" class="tx-cbtn tx-sq" data-tx-zoom="out" aria-label="Zoom out">−</button>
          <button type="button" class="tx-cbtn tx-sq" data-tx-zoom="in" aria-label="Zoom in">+</button>
          <button type="button" class="tx-cbtn" data-tx-fit>Whole ${kind === 'circuit' ? 'circuit' : 'airfield'}</button>
          <button type="button" class="tx-cbtn" data-tx-sat aria-pressed="true">Satellite photo</button>
          <button type="button" class="tx-cbtn" data-tx-full>Enlarge</button>
        </div>
        <div class="tx-say" data-tx-say aria-live="polite"></div>
        <ol class="tx-steps" data-tx-steps></ol>
        <div class="tx-legend">${legend}</div>
        <ul class="tx-facts af-small">${facts}</ul>
        ${cwc ? `<div class="tx-cwc"><b>Check with airfield</b> (not published, so not drawn as a fixed track or position):<ul class="af-small">${cwc}</ul></div>` : ''}
        ${cctInfo}
        <details class="tx-src af-small tx-taxi-src"><summary>Sources</summary>
          <ul>${sources}</ul>
          <p>Original drawing for study only. Not for navigation. Always use the current AIP chart and the airfield's briefing.</p>
        </details>
      </div>`;
  }

  /* ---------- live controller  /* ---------- live controller ---------- */
  function Controller(root, G, opts) {
    opts = opts || {};
    const svg = root.querySelector('.tx-svg'), stage = root.querySelector('[data-tx-stage]');
    let [fx0, fy0, fx1, fy1] = G.frame;
    let FW = fx1 - fx0, FH = fy1 - fy0;
    let fc = [(fx0 + fx1) / 2, (fy0 + fy1) / 2];
    function setFrame(fr) { [fx0, fy0, fx1, fy1] = fr; FW = fx1 - fx0; FH = fy1 - fy0; fc = [(fx0 + fx1) / 2, (fy0 + fy1) / 2]; }
    let view = { cx: fc[0], cy: fc[1], w: FW };
    let aspect = FH / FW, routeIx = 0, tl = null, t = 0, playing = false, last = 0, raf = 0, follow = false, lastEv = -1;
    const plane = svg.querySelector('.tx-plane'), planeR = svg.querySelector('.tx-plane-r');
    const rAll = svg.querySelector('.tx-route-all'), rDone = svg.querySelector('.tx-route-done');
    const sayEl = root.querySelector('[data-tx-say]'), stepsEl = root.querySelector('[data-tx-steps]');
    const playBtn = root.querySelector('[data-tx-play]');
    let lgs = [...svg.querySelectorAll('.tx-lg')];

    function size() {
      const W = stage.clientWidth || 358;
      if (opts.full) {
        const H = Math.max(240, stage.clientHeight || 400);
        aspect = H / W;
      } else aspect = FH / FW;
      svg.style.height = opts.full ? '100%' : Math.round(W * aspect) + 'px';
      return W;
    }
    function fitW() { return Math.max(FW, FH / aspect); }
    function clampView() {
      const fw = fitW();
      view.w = Math.max(fw / 10, Math.min(fw, view.w));
      const h = view.w * aspect, mx = Math.max(0, (fw - view.w) / 2 + (FW < fw ? 0 : 0)), my = Math.max(0, (fw * aspect - h) / 2);
      view.cx = Math.max(fc[0] - (fw - view.w) / 2 - 0, Math.min(fc[0] + (fw - view.w) / 2, view.cx));
      view.cy = Math.max(fc[1] - my, Math.min(fc[1] + my, view.cy));
      return mx;
    }
    function apply() {
      const W = stage.clientWidth || 358;
      clampView();
      const h = view.w * aspect;
      svg.setAttribute('viewBox', `${f1(view.cx - view.w / 2)} ${f1(-view.cy - h / 2)} ${f1(view.w)} ${f1(h)}`);
      const mpp = view.w / W, zoom = fitW() / view.w;
      const sc = mpp * Math.pow(zoom, 0.35);
      lgs.forEach((g) => {
        if (g.dataset.fixed) return;
        g.setAttribute('transform', `translate(${g.dataset.x},${g.dataset.y}) scale(${sc.toFixed(4)})`);
      });
      // Keep route chevrons a readable screen size at every zoom (same scale as signposts).
      svg.querySelectorAll('.tx-arrow-g').forEach((g) => {
        g.setAttribute('transform', `translate(${g.dataset.x},${g.dataset.y}) scale(${sc.toFixed(4)}) rotate(${g.dataset.ang})`);
      });
      plane.dataset.sc = (mpp * Math.pow(zoom, 0.5)).toFixed(4);
      svg.style.setProperty('--px', mpp.toFixed(4));
      rDone.setAttribute('stroke-width', (4.5 * mpp).toFixed(3));
      // scale bar: pick a round length about 70 px long
      const target = 70 * mpp, nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].find((n) => n >= target * 0.7) || 2000;
      const sb = root.querySelector('.tx-scale');
      if (sb) { sb.querySelector('i').style.width = Math.round(nice / mpp) + 'px'; sb.querySelector('span').textContent = nice + ' m'; }
      stage.style.touchAction = (opts.full || zoom > 1.02) ? 'none' : 'pan-y';
      root.classList.toggle('tx-zoomed', zoom > 1.02);
      drawPlane();
      if (cct) cDraw();
    }
    function at(time) {
      const T = tl.T; let lo = 0, hi = T.length - 1;
      if (time <= 0) return { p: tl.pts[0], i: 0 };
      if (time >= T[hi]) return { p: tl.pts[hi], i: hi };
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= time) lo = m; else hi = m; }
      const u = T[hi] > T[lo] ? (time - T[lo]) / (T[hi] - T[lo]) : 0;
      const a = tl.pts[lo], b = tl.pts[hi];
      return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], i: lo, d: tl.dist[lo] + (tl.dist[hi] - tl.dist[lo]) * u };
    }
    function heading(i) {
      const P = tl.pts, a = P[Math.max(0, Math.min(i, P.length - 2))], b = P[Math.max(1, Math.min(i + 1, P.length - 1))];
      return Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    }
    function drawPlane() {
      if (!tl) return;
      const s = at(t), sc = parseFloat(plane.dataset.sc || '1');
      plane.setAttribute('transform', `translate(${f1(s.p[0])},${f1(-s.p[1])}) scale(${sc})`);
      planeR.setAttribute('transform', `rotate(${heading(s.i).toFixed(1)})`);
      const dd = s.d == null ? (t <= 0 ? 0 : tl.dist[tl.dist.length - 1]) : s.d, L = tl.dist[tl.dist.length - 1];
      rDone.style.strokeDasharray = `${f1(L)} ${f1(L + 10)}`;
      rDone.style.strokeDashoffset = f1(L - dd);
      // events
      let ev = -1;
      tl.evT.forEach((et, j) => { if (G.routes[routeIx].pts[j].say && t + 1e-6 >= et) ev = j; });
      if (ev !== lastEv) { lastEv = ev; showEvent(ev); }
      const hold = (() => { const r = G.routes[routeIx]; for (let j = 0; j < r.pts.length; j++) { const q = r.pts[j]; if (q.hold && t >= tl.evT[j] - 0.05 && t <= tl.evT[j] + q.pause / 1000 + 0.05) return q.hold; } return ''; })();
      svg.querySelectorAll('[data-hold]').forEach((el) => el.classList.toggle('on', el.dataset.hold === hold));
      if (follow && playing) { view.cx = s.p[0]; view.cy = s.p[1]; }
    }
    function showEvent(j) {
      const r = G.routes[routeIx];
      const items = [...stepsEl.children];
      items.forEach((li) => li.classList.toggle('on', +li.dataset.j === j));
      sayEl.textContent = j >= 0 ? r.pts[j].say : r.sub;
    }
    function setRoute(ix, autoplay) {
      routeIx = ix; const r = G.routes[ix];
      tl = timeline(r);
      const d = 'M' + tl.pts.map(pt).join(' L');
      rAll.setAttribute('d', d); rDone.setAttribute('d', d);
      const ag = svg.querySelector('.tx-arrows');
      if (ag) {
        const every = 64;
        let next = every * 0.5, ah = '', lastA = null;
        const P = tl.pts, Ds = tl.dist;
        for (let i = 1; i < P.length; i++) {
          while (Ds[i] >= next) {
            const span = Ds[i] - Ds[i - 1] || 1;
            const u = (next - Ds[i - 1]) / span;
            const dx = P[i][0] - P[i - 1][0], dy = P[i][1] - P[i - 1][1];
            const len = Math.hypot(dx, dy) || 1;
            // Sit 7 m left of the path so chevrons do not cover runway numbers or the centreline.
            let x = P[i - 1][0] + dx * u - (dy / len) * 7;
            let y = P[i - 1][1] + dy * u + (dx / len) * 7;
            if (lastA && Math.hypot(x - lastA[0], y - lastA[1]) < 44) { next += every; continue; }
            const ang = Math.atan2(-dy, dx) * 180 / Math.PI;
            ah += `<g class="tx-arrow-g" data-x="${f1(x)}" data-y="${f1(-y)}" data-ang="${ang.toFixed(1)}"><polygon class="tx-arrow" points="13,0 -8,7 -3.5,0 -8,-7"/></g>`;
            lastA = [x, y];
            next += every;
          }
        }
        ag.innerHTML = ah;
      }
      stepsEl.innerHTML = r.pts.map((q, j) => q.say ? `<li data-j="${j}">${esc(q.say)}</li>` : '').join('');
      root.querySelectorAll('[data-tx-route]').forEach((b, i) => { b.classList.toggle('on', i === ix); b.setAttribute('aria-pressed', String(i === ix)); });
      t = 0; lastEv = -2; stop(); drawPlane(); apply();
      if (autoplay) play();
    }
    function frame(now) {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      t += dt;
      if (t >= tl.total) { t = tl.total; playing = false; }
      if (follow) { const s = at(t); view.cx += (s.p[0] - view.cx) * 0.2; view.cy += (s.p[1] - view.cy) * 0.2; }
      apply();
      if (playBtn) playBtn.textContent = playing ? '❚❚ Pause' : (t >= tl.total ? '↻ Replay' : '▶ Play');
      if (playing) raf = requestAnimationFrame(frame);
    }
    function play() {
      if (t >= tl.total) { t = 0; lastEv = -2; }
      if (follow && view.w > fitW() / 2.5) view.w = fitW() / 3;
      playing = true; last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
      if (playBtn) playBtn.textContent = '❚❚ Pause';
    }
    function stop() { playing = false; cancelAnimationFrame(raf); if (playBtn) playBtn.textContent = t >= (tl ? tl.total : 1) ? '↻ Replay' : '▶ Play'; }
    function zoomBy(f, px, py) {
      const W = stage.clientWidth || 358, H = W * aspect;
      const old = view.w, nw = Math.max(fitW() / 10, Math.min(fitW(), old / f));
      if (px != null) { // keep the point under the fingers still
        const mx = view.cx + (px / W - 0.5) * old, my = view.cy - (py / H - 0.5) * old * aspect;
        view.cx = mx - (px / W - 0.5) * nw; view.cy = my + (py / H - 0.5) * nw * aspect;
      }
      view.w = nw; apply();
    }

    /* ---------- circuits on the same airport map ---------- */
    const CC = (root.dataset.tx && !G.kind) ? dataset(G.icao, 'circuit') : null;
    let cct = false, cIx = 0, ctl = null, ct = 0, cplay = true, craf = 0, clast = 0, cSay = -1, cctSatLoaded = false;
    const CASPECT = 1.1;
    function rwyOf(r) { return (G.rwy || []).find((w) => w.a === r.rwy || w.b === r.rwy); }
    function cctBox(r) {
      const P = r.pts.map((q) => q.p), w = rwyOf(r); if (w) P.push(w.p1, w.p2);
      let x0 = Math.min(...P.map((q) => q[0])), x1 = Math.max(...P.map((q) => q[0]));
      let y0 = Math.min(...P.map((q) => q[1])), y1 = Math.max(...P.map((q) => q[1]));
      const pad = 0.13 * Math.max(x1 - x0, y1 - y0) + 120;
      x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
      const bw = x1 - x0, bh = y1 - y0;
      if (bh / bw < CASPECT) { const e = (bw * CASPECT - bh) / 2; y0 -= e; y1 += e; } else { const e = (bh / CASPECT - bw) / 2; x0 -= e; x1 += e; }
      return [x0, y0, x1, y1];
    }
    function loadCctSat() {
      if (cctSatLoaded || !CC) return; cctSatLoaded = true;
      const B = CC.routes.map(cctBox);
      const U = [Math.min(...B.map((b) => b[0])), Math.min(...B.map((b) => b[1])), Math.max(...B.map((b) => b[2])), Math.max(...B.map((b) => b[3]))];
      const A = G.arp, cosl = Math.cos(A[0] * Math.PI / 180);
      const toLL = (e, nn) => [A[0] + nn / 111195, A[1] + e / (cosl * 111320)];
      const ll0 = toLL(U[0] - 200, U[3] + 200), ll1 = toLL(U[2] + 200, U[1] - 200);
      // Keep the tile count small (fast on a phone signal): drop the zoom level for very large circuits.
      let z = CC.satZoom || 16, n, tx, ty, X0, X1, Y0, Y1;
      for (;;) {
        n = 2 ** z; tx = (lon) => (lon + 180) / 360 * n; ty = (lat) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
        X0 = Math.floor(tx(ll0[1])); X1 = Math.floor(tx(ll1[1])); Y0 = Math.floor(ty(ll0[0])); Y1 = Math.floor(ty(ll1[0]));
        if ((X1 - X0 + 1) * (Y1 - Y0 + 1) <= 90 || z <= 13) break;
        z--;
      }
      const lon = (x) => x / n * 360 - 180, lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
      const loc = (la, lo) => [(lo - A[1]) * cosl * 111320, (la - A[0]) * 111195];
      let h = '';
      for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
        const a = loc(lat(y), lon(x)), b = loc(lat(y + 1), lon(x + 1));
        h += `<image href="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}" x="${f1(a[0])}" y="${f1(-a[1])}" width="${f1(b[0] - a[0] + 0.6)}" height="${f1(a[1] - b[1] + 0.6)}" preserveAspectRatio="none"/>`;
      }
      svg.querySelector('.tx-sat-cct').innerHTML = h;
    }
    function cctLayers() {
      if (svg.querySelector('.tx-cct-g')) return;
      const sat = svg.querySelector('.tx-sat');
      sat.insertAdjacentHTML('afterend', `<g class="tx-sat-cct" hidden></g>`);
      svg.insertAdjacentHTML('beforeend', `<g class="tx-cct-g" hidden><g class="tx-cct-rwys"></g><path class="tx-cct-under" d=""/><path class="tx-cct-line" d=""/><g class="tx-cct-arrows"></g><g class="tx-cct-lbls"></g>
        <g class="tx-cplane" transform="translate(-9999,-9999)"><g class="tx-cplane-r"><path class="tx-plane-b tx-cplane-b" d="M0,-11 C1.6,-11 2,-8 2,-5 L2,-2 L11,0.5 L11,2.6 L2,2 L1.5,7 L5,8.6 L5,10.2 L0,9.6 L-5,10.2 L-5,8.6 L-1.5,7 L-2,2 L-11,2.6 L-11,0.5 L-2,-2 L-2,-5 C-2,-8 -1.6,-11 0,-11 Z"/></g></g></g>`);
    }
    function setCircuit(ix) {
      if (!CC) return;
      cIx = Math.max(0, Math.min(CC.routes.length - 1, ix | 0));
      const r = CC.routes[cIx], P = r.pts.map((q) => q.p);
      const sel = root.querySelector('[data-tx-cct-sel]'); if (sel && +sel.value !== cIx) sel.value = String(cIx);
      ctl = densify(r.pts, 130); ctl.L = ctl.dist[ctl.dist.length - 1];
      ctl.speed = ctl.L / 20; ctl.total = 20.8;
      const d = 'M' + ctl.pts.map(pt).join(' L');
      svg.querySelector('.tx-cct-line').setAttribute('d', d); svg.querySelector('.tx-cct-under').setAttribute('d', d);
      // Work in screen pixels at the fitted view so labels never overlap the line, the runway or each other.
      if (cct) { setFrame(cctBox(r)); size(); view = { cx: fc[0], cy: fc[1], w: fitW() }; }
      const W = stage.clientWidth || 358, fw = fitW(), mpp0 = fw / W, Hs = fw * aspect / mpp0;
      const vx0 = fc[0] - fw / 2, vy1 = fc[1] + fw * aspect / 2;
      const toS = (q) => [(q[0] - vx0) / mpp0, (vy1 - q[1]) / mpp0];
      const obst = [];
      const sample = (Q, rad) => { for (let i = 1; i < Q.length; i++) { const a = toS(Q[i - 1]), b = toS(Q[i]), L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 3)); for (let k = 0; k <= n; k++) obst.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, rad]); } };
      sample(ctl.pts, 3.5);
      (G.rwy || []).forEach((w) => sample([w.p1, w.p2], w === rwyOf(r) ? 5 : 2));
      const boxes = [[-2, -2, 28, 38]]; // north arrow
      // penalty: off-map is worst, then overlap with another label, then crossing the line or a runway
      const cost = (b) => ((b[0] >= 4 && b[1] >= 4 && b[2] <= W - 4 && b[3] <= Hs - 4) ? 0 : 1e6)
        + 1e4 * boxes.filter((o) => b[0] < o[2] + 3 && b[2] > o[0] - 3 && b[1] < o[3] + 3 && b[3] > o[1] - 3).length
        + obst.filter(([x, y, rr]) => x > b[0] - rr && x < b[2] + rr && y > b[1] - rr && y < b[3] + rr).length;
      // place one label: candidates = [anchor metres, unit normal (north-up metres), gap px, fraction]; returns the chosen fraction
      function place(text, cls, cands) {
        const w = Math.round(text.length * 6.9 + 14), h = 18;
        let pick = null;
        for (const c of cands) {
          const [q, n, gap] = c, sx = n[0], sy = -n[1], d = gap + Math.abs(sx) * w / 2 + Math.abs(sy) * h / 2;
          const S = toS(q), cx = S[0] + sx * d, cy = S[1] + sy * d, b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
          const k = cost(b);
          if (!pick || k < pick.k) pick = { c, ox: sx * d, oy: sy * d, b, k };
          if (k === 0) break;
        }
        boxes.push(pick.b);
        const q = pick.c[0];
        lb += `<g class="tx-lg ${cls}" data-x="${f1(q[0])}" data-y="${f1(-q[1])}" transform="translate(${f1(q[0])},${f1(-q[1])})"><g transform="translate(${f1(pick.ox)},${f1(pick.oy)})"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="5"/><text y="4.2">${esc(text)}</text></g></g>`;
        return pick.c[3];
      }
      const C = [P.reduce((a, q) => a + q[0], 0) / P.length, P.reduce((a, q) => a + q[1], 0) / P.length];
      const lerp = (A, B, f) => [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
      const nrm = (A, B, out) => { const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1; let n = [-dy / L, dx / L]; const m = lerp(A, B, 0.5); const inside = (C[0] - m[0]) * n[0] + (C[1] - m[1]) * n[1] > 0; if (inside === out) n = [-n[0], -n[1]]; return n; };
      let rw = '', lb = '', ar = '';
      (G.rwy || []).forEach((w) => { rw += `<line class="tx-cct-rwy${w.s === 'grass' ? ' grass' : ''}${w === rwyOf(r) ? ' on' : ''}" x1="${f1(w.p1[0])}" y1="${f1(-w.p1[1])}" x2="${f1(w.p2[0])}" y2="${f1(-w.p2[1])}"/>`; });
      const w = rwyOf(r);
      let depEnd = P[1], appEnd = P[10], rMid = P[0];
      if (w) {
        const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        depEnd = d2(w.p1, P[2]) < d2(w.p2, P[2]) ? w.p1 : w.p2; appEnd = depEnd === w.p1 ? w.p2 : w.p1;
        rMid = lerp(w.p1, w.p2, 0.5);
        const dead = nrm(w.p1, w.p2, true), live = nrm(w.p1, w.p2, false);
        [[w.p1, w.p2, w.a], [w.p2, w.p1, w.b]].forEach(([E, O, t]) => {
          const L = Math.hypot(O[0] - E[0], O[1] - E[1]) || 1, u = [(E[0] - O[0]) / L, (E[1] - O[1]) / L];
          const beyond = (k) => [E[0] + u[0] * k * mpp0, E[1] + u[1] * k * mpp0];
          place(t, 'tx-cct-rno', [[E, dead, 7], [lerp(E, O, 0.12), dead, 7], [lerp(E, O, 0.25), dead, 7], [beyond(10), dead, 7], [E, dead, 18], [lerp(E, O, 0.2), dead, 18], [E, live, 7], [lerp(E, O, 0.2), live, 7], [lerp(E, O, 0.35), dead, 7]]);
        });
      }
      const segs = {
        Upwind: (Math.hypot(...toS(P[2]).map((v, i) => v - toS(depEnd)[i])) > 45) ? [depEnd, P[2]] : [rMid, P[2]],
        Final: (Math.hypot(...toS(P[8]).map((v, i) => v - toS(appEnd)[i])) > 45) ? [P[8], appEnd] : [P[8], rMid],
        Crosswind: [P[2], P[4]], Base: [P[6], P[8]], Downwind: [P[4], P[6]]
      };
      const FR = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];
      ['Upwind', 'Final', 'Crosswind', 'Base', 'Downwind'].forEach((name) => {
        const [A, B] = segs[name], no = nrm(A, B, true), ni = nrm(A, B, false), cands = [];
        [7, 18, 30].forEach((g) => { FR.forEach((f) => cands.push([lerp(A, B, f), no, g, f])); FR.forEach((f) => cands.push([lerp(A, B, f), ni, g, f])); });
        const f = place(name, 'tx-cct-leg', cands);
        // one arrowhead per leg, on the line and clear of its label
        const k = f <= 0.5 ? Math.min(0.85, f + 0.32) : Math.max(0.15, f - 0.32);
        const q = lerp(A, B, k), ang = Math.atan2(-(B[1] - A[1]), B[0] - A[0]) * 180 / Math.PI;
        ar += `<g class="tx-arrow-g" data-x="${f1(q[0])}" data-y="${f1(-q[1])}" data-ang="${ang.toFixed(1)}"><polygon class="tx-carrow" points="7,0 -5,5 -2.5,0 -5,-5"/></g>`;
      });
      svg.querySelector('.tx-cct-rwys').innerHTML = rw;
      svg.querySelector('.tx-cct-arrows').innerHTML = ar;
      svg.querySelector('.tx-cct-lbls').innerHTML = lb;
      lgs = [...svg.querySelectorAll('.tx-lg')];
      const cap = root.querySelector('[data-tx-cct-cap]');
      if (cap) {
        const status = r.unpub ? 'Circuit direction not published in the UK Aeronautical Information Publication (AIP): Check with airfield.'
          : (r.var ? 'Direction is variable: Check with airfield for the hand in use.' : 'Published direction for this runway.');
        cap.innerHTML = `<b>Runway ${esc(r.rwy)} · ${esc(HAND[r.hand] || r.hand)} · ${esc(r.heading)} true heading</b><span>Circuit height: ${esc(cctHeight(CC))}.</span><span>${esc(status)} Study pattern, not a published ground track. Not for navigation.</span>`;
      }
      if (cct) { ct = 0; cSay = -1; apply(); cDraw(); }
    }
    function cAt(time) {
      const D = ctl.dist, P = ctl.pts, d = Math.min(ctl.L, time * ctl.speed);
      let lo = 0, hi = D.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (D[m] <= d) lo = m; else hi = m; }
      const u = D[hi] > D[lo] ? (d - D[lo]) / (D[hi] - D[lo]) : 0;
      const a = P[lo], b = P[hi];
      const j = Math.min(P.length - 1, lo + 2), i = Math.max(0, lo - 1);
      return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], h: Math.atan2(P[j][0] - P[i][0], P[j][1] - P[i][1]) * 180 / Math.PI, i: lo };
    }
    function cDraw() {
      if (!ctl) return;
      const s = cAt(ct), W = stage.clientWidth || 358, mpp = view.w / W;
      svg.querySelector('.tx-cplane').setAttribute('transform', `translate(${f1(s.p[0])},${f1(-s.p[1])}) scale(${(mpp * 1.15).toFixed(4)})`);
      svg.querySelector('.tx-cplane-r').setAttribute('transform', `rotate(${s.h.toFixed(1)})`);
      let j = 0; ctl.at.forEach((ix, k) => { if (s.i >= ix) j = k; });
      if (j !== cSay) { cSay = j; const r = CC.routes[cIx]; sayEl.textContent = r.pts[j].say || ''; }
    }
    function cFrame(now) {
      const dt = Math.min(0.1, (now - clast) / 1000); clast = now;
      ct += dt; if (ct >= ctl.total) { ct = 0; cSay = -1; }
      cDraw();
      if (cct && cplay) craf = requestAnimationFrame(cFrame);
    }
    function cStart() { cancelAnimationFrame(craf); clast = performance.now(); craf = requestAnimationFrame(cFrame); }
    function cBtn() { if (playBtn) playBtn.textContent = cplay ? '❚❚ Pause' : '▶ Play'; }
    function setCct(on) {
      if (!CC) return;
      cct = !!on;
      root.classList.toggle('tx-cct-on', cct);
      root.querySelectorAll('[data-tx-cct-on]').forEach((b) => b.setAttribute('aria-pressed', String(cct)));
      root.querySelectorAll('[data-tx-cct-off]').forEach((b) => b.setAttribute('aria-pressed', String(!cct)));
      const show = (sel, v) => root.querySelectorAll(sel).forEach((el) => { el.hidden = !v; });
      show('.tx-cct-pick', cct); show('.tx-cct-cap', cct); show('.tx-cct-info', cct); show('.tx-cct-intro', cct);
      const fitB = root.querySelector('[data-tx-fit]');
      if (cct) {
        stop(); follow = false; const fb = root.querySelector('[data-tx-follow]'); if (fb) fb.setAttribute('aria-pressed', 'false');
        cctLayers();
        const satOn = root.classList.contains('tx-sat-on');
        if (satOn) loadCctSat();
        svg.querySelector('.tx-sat-cct').hidden = !satOn;
        svg.querySelector('.tx-cct-g').hidden = false;
        if (fitB) fitB.textContent = 'Whole circuit';
        setCircuit(cIx);
        cplay = true; cBtn(); cStart();
      } else {
        cancelAnimationFrame(craf);
        const cg = svg.querySelector('.tx-cct-g'); if (cg) cg.hidden = true;
        const cs = svg.querySelector('.tx-sat-cct'); if (cs) cs.hidden = true;
        if (fitB) fitB.textContent = 'Whole airfield';
        sayEl.textContent = '';
        setFrame(G.frame); size(); view = { cx: fc[0], cy: fc[1], w: fitW() };
        if (G.routes && G.routes.length) setRoute(routeIx, false); else apply();
      }
    }

    /* satellite underlay (Esri World Imagery, zoom 18), loaded only on request */
    let satLoaded = false;
    function loadSat() {
      if (satLoaded) return; satLoaded = true;
      const z = G.satZoom || 18, n = 2 ** z, A = G.arp, cosl = Math.cos(A[0] * Math.PI / 180);
      const toLL = (e, nn) => [A[0] + nn / 111195, A[1] + e / (cosl * 111320)];
      const tx = (lon) => (lon + 180) / 360 * n;
      const ty = (lat) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
      const [gx0, gy0, gx1, gy1] = G.frame;
      const ll0 = toLL(gx0 - 150, gy1 + 150), ll1 = toLL(gx1 + 150, gy0 - 150);
      const X0 = Math.floor(tx(ll0[1])), X1 = Math.floor(tx(ll1[1])), Y0 = Math.floor(ty(ll0[0])), Y1 = Math.floor(ty(ll1[0]));
      const lon = (x) => x / n * 360 - 180, lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
      const loc = (la, lo) => [(lo - A[1]) * cosl * 111320, (la - A[0]) * 111195];
      let h = '';
      for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
        const a = loc(lat(y), lon(x)), b = loc(lat(y + 1), lon(x + 1));
        h += `<image href="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}" x="${f1(a[0])}" y="${f1(-a[1])}" width="${f1(b[0] - a[0] + 0.4)}" height="${f1(a[1] - b[1] + 0.4)}" preserveAspectRatio="none"/>`;
      }
      svg.querySelector('.tx-sat').innerHTML = h;
    }

    /* gestures: one finger drags when zoomed, two fingers pinch, double-tap zooms in */
    const ptrs = new Map(); let pinch0 = null, drag0 = null, lastTap = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const r = stage.getBoundingClientRect();
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), w: view.w, cx: view.cx, cy: view.cy, mx: (a[0] + b[0]) / 2 - r.left, my: (a[1] + b[1]) / 2 - r.top };
        drag0 = null;
      } else if (ptrs.size === 1) {
        drag0 = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
        const now = Date.now();
        if (now - lastTap < 300) zoomBy(2, e.clientX - r.left, e.clientY - r.top);
        lastTap = now;
      }
      if (opts.full || fitW() / view.w > 1.02 || ptrs.size === 2) { try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const W = stage.clientWidth || 358;
      if (ptrs.size === 2 && pinch0) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const nw = Math.max(fitW() / 10, Math.min(fitW(), pinch0.w * pinch0.d / Math.max(10, d)));
        const H = W * aspect;
        const mx = pinch0.cx + (pinch0.mx / W - 0.5) * pinch0.w, my = pinch0.cy - (pinch0.my / H - 0.5) * pinch0.w * aspect;
        view.w = nw; view.cx = mx - (pinch0.mx / W - 0.5) * nw; view.cy = my + (pinch0.my / H - 0.5) * nw * aspect;
        apply(); e.preventDefault();
      } else if (drag0 && (opts.full || fitW() / view.w > 1.02)) {
        const k = view.w / W;
        view.cx = drag0.cx - (e.clientX - drag0.x) * k; view.cy = drag0.cy + (e.clientY - drag0.y) * k;
        apply(); e.preventDefault();
      }
    });
    const up = (e) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = null; if (ptrs.size === 0) drag0 = null; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top); }, { passive: false });

    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b || !root.contains(b)) return;
      if (b.hasAttribute('data-tx-cct-on')) { setCct(true); return; }
      if (b.hasAttribute('data-tx-cct-off')) { setCct(false); return; }
      if (cct && b.hasAttribute('data-tx-play')) { cplay = !cplay; if (cplay) cStart(); else cancelAnimationFrame(craf); cBtn(); return; }
      if (cct && b.hasAttribute('data-tx-fit')) { view = { cx: fc[0], cy: fc[1], w: fitW() }; apply(); return; }
      if (cct && b.hasAttribute('data-tx-full')) { openFull(G, routeIx, cIx); return; }
      if (b.dataset.txRoute) setRoute(G.routes.findIndex((r) => r.id === b.dataset.txRoute), true);
      else if (b.hasAttribute('data-tx-play')) { if (playing) stop(); else play(); }
      else if (b.dataset.txZoom) zoomBy(b.dataset.txZoom === 'in' ? 1.6 : 1 / 1.6);
      else if (b.hasAttribute('data-tx-fit')) { follow = false; root.querySelector('[data-tx-follow]').setAttribute('aria-pressed', 'false'); view = { cx: fc[0], cy: fc[1], w: fitW() }; apply(); }
      else if (b.hasAttribute('data-tx-follow')) {
        follow = !follow; b.setAttribute('aria-pressed', String(follow));
        if (follow) { const s = at(t); view.w = Math.min(view.w, fitW() / 3); view.cx = s.p[0]; view.cy = s.p[1]; }
        else view = { cx: fc[0], cy: fc[1], w: fitW() };
        apply();
      } else if (b.hasAttribute('data-tx-sat')) {
        const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on));
        if (on) loadSat();
        svg.querySelector('.tx-sat').hidden = !on; root.classList.toggle('tx-sat-on', on);
        if (cct) { if (on) loadCctSat(); const cs = svg.querySelector('.tx-sat-cct'); if (cs) cs.hidden = !on; }
      } else if (b.hasAttribute('data-tx-full')) openFull(G, routeIx);
      else if (b.hasAttribute('data-tx-close')) closeFull();
    });

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { const fw0 = fitW(); size(); if (Math.abs(view.w - fw0) < 1) view.w = fitW(); apply(); }) : null;
    if (ro) ro.observe(stage);
    if (CC) {
      const sel = root.querySelector('[data-tx-cct-sel]');
      if (sel) sel.addEventListener('change', () => setCircuit(+sel.value));
    }
    size(); view.w = fitW(); if (G.routes && G.routes.length) setRoute(opts.route || 0, !!opts.autoplay); else apply();
    // Satellite photo is the default view so the pilot can match the real airfield.
    const satBtn = root.querySelector('[data-tx-sat]');
    if (satBtn) {
      satBtn.setAttribute('aria-pressed', 'true');
      loadSat();
      const sat = svg.querySelector('.tx-sat');
      if (sat) sat.hidden = false;
      root.classList.add('tx-sat-on');
    }
    if (CC && opts.cct != null && opts.cct >= 0) { setCct(true); setCircuit(opts.cct); }
    return { destroy() { stop(); cancelAnimationFrame(craf); if (ro) ro.disconnect(); }, setRoute };
  }

  /* ---------- full screen ---------- */
  let full = null;
  function openFull(G, ix, cctIx) {
    closeFull();
    const wrap = document.createElement('div');
    wrap.className = 'tx-full'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-label', 'Ground diagram, full screen');
    const tmp = document.createElement('div'); tmp.innerHTML = section(G.icao, G.kind === 'circuit' ? 'circuit' : 'taxi');
    const inner = tmp.firstElementChild; inner.classList.add('tx-is-full');
    wrap.innerHTML = `<div class="tx-full-head"><b>${esc(G.icao)} · ground and taxi${hasCircuit(G.icao) ? " and circuits" : ""}</b><button type="button" class="tx-cbtn" data-tx-close>Close</button></div>`;
    wrap.appendChild(inner);
    document.body.appendChild(wrap);
    document.documentElement.classList.add('tx-noscroll');
    const c = Controller(inner, G, { full: true, route: ix, autoplay: false, cct: cctIx == null ? -1 : cctIx });
    wrap.addEventListener('click', (e) => { if (e.target.closest('[data-tx-close]')) closeFull(); });
    full = { wrap, c };
  }
  function closeFull() {
    if (!full) return;
    full.c.destroy(); full.wrap.remove(); full = null;
    document.documentElement.classList.remove('tx-noscroll');
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFull(); });

  const live = new Set();
  function mount(scope) {
    live.forEach((c) => c.destroy()); live.clear(); closeFull();
    (scope || document).querySelectorAll('.tx[data-tx]:not(.tx-is-full), .tx[data-cc]:not(.tx-is-full)').forEach((el) => {
      const id = el.dataset.cc || el.dataset.tx;
      const G = el.dataset.cc ? dataset(id, 'circuit') : dataset(id, 'taxi');
      if (G) live.add(Controller(el, G, {}));
    });
  }
  const CircuitUI = { has: hasCircuit, section: (icao) => section(icao, 'circuit'), mount, closeFull };
  return { has, hasCircuit, section, mount, closeFull, CircuitUI };
})();
if (typeof globalThis !== 'undefined') {
  globalThis.TaxiUI = TaxiUI;
  globalThis.CircuitUI = TaxiUI.CircuitUI;
}
