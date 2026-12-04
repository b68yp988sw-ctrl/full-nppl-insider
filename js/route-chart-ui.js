/* UK route chart (v52, 4 Dec 2026): four views of one planned route.
 *   CAA style  - our own vector chart drawn in the colours and conventions of the UK 1:500,000 chart, on a light topographic base
 *   Satellite  - the same overlays on Esri World Imagery, high contrast
 *   Simple     - clean, minimal: only the airspace that matters at your altitude
 *   Radio sim  - a little plane flies the route and shows the radio calls (CAP 413 patterns) and warnings
 * Our own rendering from open data (openAIP, ASSelect/UK AIP, NATS NOTAM bulletin). It is not a copy of any CAA or NATS chart.
 * TRAINING AID ONLY, NOT FOR NAVIGATION. */
const RouteChartUI = (() => {
  const KEY = 'nppl_uk_chart_route_v1';
  const CS_KEY = 'nppl_uk_chart_callsign';
  const GS_KT = 80; /* fallback groundspeed only if no true airspeed is set */
  const DEF_TAS = 80; /* default true airspeed (TAS) in knots; the pilot sets their own */
  const NC = () => window.NavCalc;
  const UK_FIT = [[49.85, -8.2], [60.9, 1.9]];
  const TABS = [
    { id: 'caa', t: 'CAA style' },
    { id: 'sat', t: 'Satellite' },
    { id: 'simple', t: 'Simple' },
    { id: 'sim', t: 'Radio sim' }
  ];
  const C = () => window.RouteChartCore;
  let S = null;
  let leafletP = null, dataP = null, notamP = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtFt = (n) => Math.round(n).toLocaleString('en-GB') + ' ft';
  const fmtNm = (n) => (n < 10 ? n.toFixed(1) : Math.round(n)) + ' NM';
  const pad3 = (d) => ('00' + Math.round(d) % 360).slice(-3);

  /* ---------- loading ---------- */
  function loadScript(src, test) {
    return new Promise((res, rej) => {
      if (test()) return res();
      const s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = () => test() ? res() : rej(new Error('no data')); s.onerror = () => rej(new Error('load failed ' + src));
      document.head.appendChild(s);
    });
  }
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletP) return leafletP;
    if (!document.getElementById('leaflet-css')) {
      const l = document.createElement('link'); l.id = 'leaflet-css'; l.rel = 'stylesheet'; l.href = 'js/vendor/leaflet/leaflet.css';
      document.head.appendChild(l);
    }
    leafletP = loadScript('js/vendor/leaflet/leaflet.js', () => !!window.L).then(() => window.L).catch(e => { leafletP = null; throw e; });
    return leafletP;
  }
  function loadData() {
    if (window.UK_CHART) return Promise.resolve(window.UK_CHART);
    if (dataP) return dataP;
    dataP = loadScript('data/uk-chart-data.js', () => !!window.UK_CHART).then(() => window.UK_CHART).catch(e => { dataP = null; throw e; });
    return dataP;
  }
  function loadNotams() {
    if (notamP) return notamP;
    notamP = fetch('data/uk-notams.json?t=' + Date.now(), { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(e => { notamP = null; throw e; });
    return notamP;
  }

  /* ---------- route state ---------- */
  function readRoute() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (o && Array.isArray(o.wps)) return { wps: o.wps.filter(p => isFinite(p.lat) && isFinite(p.lon)), alt: Number(o.alt) || 2000, legAlts: Array.isArray(o.legAlts) ? o.legAlts : [],
        tas: Number(o.tas) > 0 ? Number(o.tas) : DEF_TAS, wind: cleanWind(o.wind) };
    } catch (_) {}
    const b = afByIcao('EGTB');
    return { wps: b ? [b] : [], alt: 2000, legAlts: [], tas: DEF_TAS, wind: cleanWind(null) };
  }
  function cleanWind(w) {
    w = w || {};
    const dir = Number(w.dir), kt = Number(w.kt);
    return { dir: isFinite(dir) ? ((Math.round(dir) % 360) + 360) % 360 : 0, kt: isFinite(kt) && kt > 0 ? Math.min(99, Math.round(kt)) : 0, ref: w.ref === 'M' ? 'M' : 'T' };
  }
  function saveRoute() {
    if (!S) return;
    try { localStorage.setItem(KEY, JSON.stringify({ wps: S.route.wps.map(p => ({ lat: p.lat, lon: p.lon, name: p.name, short: p.short, icao: p.icao || '', src: p.src || '' })), alt: S.route.alt, legAlts: S.route.legAlts, tas: S.route.tas, wind: S.route.wind })); } catch (_) {}
  }
  function callsign() { try { return (localStorage.getItem(CS_KEY) || 'G-XXXX').toUpperCase(); } catch (_) { return 'G-XXXX'; } }

  /* ---------- airfields ---------- */
  function aipList() { return (typeof WX_AIRFIELDS !== 'undefined' && WX_AIRFIELDS) || window.WX_AIRFIELDS || []; }
  function detail() { return (typeof AIRFIELD_DETAIL !== 'undefined' && AIRFIELD_DETAIL) || null; }
  function shortName(n) { return String(n || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+Airport$/i, '').trim(); }
  function afByIcao(icao) {
    const d = detail(), dd = d && d[icao];
    const r = aipList().find(x => x[0] === icao);
    if (!r && !dd) return null;
    const name = (dd && dd.name) || r[1];
    return { lat: dd ? dd.lat : r[3], lon: dd ? dd.lon : r[4], name, short: shortName(name).replace(/^Wycombe Air Park.*/, 'Wycombe'), icao, src: 'UK AIP' };
  }
  function searchAirfields(q) {
    q = String(q || '').trim().toLowerCase();
    if (q.length < 2) return [];
    const out = [], seen = new Set();
    const score = (icao, name, other) => {
      const n = (name + ' ' + (other || '')).toLowerCase();
      if (icao.toLowerCase() === q) return 0;
      if (icao.toLowerCase().startsWith(q)) return 1;
      if (n.startsWith(q)) return 2;
      if (n.includes(' ' + q) || n.includes('(' + q) || n.includes('/' + q)) return 3;
      if (n.includes(q)) return 4;
      return -1;
    };
    aipList().forEach(r => {
      const sc = score(r[0], r[1], r[2]);
      if (sc >= 0) { out.push({ sc, icao: r[0], name: r[1], lat: r[3], lon: r[4], src: 'UK AIP' }); seen.add(r[0]); }
    });
    const U = window.UK_CHART;
    if (U) U.apt.forEach(a => {
      if (a[0] && seen.has(a[0])) return;
      const sc = score(a[0] || '', a[1], '');
      if (sc >= 0) out.push({ sc: sc + 0.5, icao: a[0] || '', name: a[1], lat: a[2], lon: a[3], src: 'openAIP' });
    });
    out.sort((a, b) => a.sc - b.sc || a.name.localeCompare(b.name));
    return out.slice(0, 8);
  }

  /* ---------- view ---------- */
  function tabIcon(id) {
    const P = {
      caa: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
      sat: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z"/>',
      simple: '<path d="M4 19 10 7l4 7 2-3 4 8z"/>',
      sim: '<path d="M21 15.5v-2l-7.5-4.7V3.8a1.5 1.5 0 0 0-3 0v5L3 13.5v2l7.5-2.4v5.1l-2 1.5V21l3.5-1 3.5 1v-1.3l-2-1.5v-5.1z"/>'
    };
    return `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="rc-tab-ic">${P[id]}</svg>`;
  }
  const EXPAND_HTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 3h4v1.6H4.6V7H3V3zm6 0h4v4h-1.6V4.6H9V3zM3 9h1.6v2.4H7V13H3V9zm8.4 0H13v4H9v-1.6h2.4V9z"/></svg> Expand';
  function view(ctx) {
    ctx.setNav('home');
    ctx.titleEl.textContent = 'UK route chart';
    ctx.btnBack.hidden = false;
    return `<div class="rc" id="rc">
      <div class="rc-safety" role="note"><b>Not for primary navigation:</b> use the current official Civil Aviation Authority (CAA) chart and Notices to Airmen (NOTAMs). Training aid only.</div>
      <div class="rc-tabs" role="tablist" aria-label="Chart views">
        ${TABS.map((t, i) => `<button type="button" role="tab" class="rc-tab${i === 0 ? ' on' : ''}" data-rc-tab="${t.id}" aria-selected="${i === 0}">${tabIcon(t.id)}<span>${t.t}</span></button>`).join('')}
      </div>
      <div class="rc-stage" id="rc-stage">
        <div class="rc-mapwrap" id="rc-mapwrap">
          <div id="rc-map" class="rc-map rc-t-caa" aria-label="UK route chart"></div>
          <div id="rc-mapmsg" class="rc-mapmsg">Loading the chart…</div>
          <div id="rc-stamp" class="rc-stamp" role="note"><b>Not for primary navigation</b> · use the current official CAA chart and NOTAMs</div>
          <button type="button" class="rc-fab rc-expand" id="rc-expand" aria-expanded="false" aria-label="Expand map">${EXPAND_HTML}</button>
          <div class="rc-fsbar" id="rc-fsbar" role="tablist" aria-label="Chart views (full screen)">
            ${TABS.map((t, i) => `<button type="button" role="tab" class="rc-fstab${i === 0 ? ' on' : ''}" data-rc-tab="${t.id}" aria-selected="${i === 0}">${tabIcon(t.id)}<span>${t.t}</span></button>`).join('')}
          </div>
          <div class="rc-fsalt" id="rc-fsalt" aria-label="Cruise altitude">
            <button type="button" class="rc-fsstep" data-rc-alt="-500" aria-label="500 feet lower">−</button>
            <output id="rc-fs-alt-v" class="rc-fsalt-v">2,000 ft</output>
            <button type="button" class="rc-fsstep" data-rc-alt="500" aria-label="500 feet higher">+</button>
          </div>
          <div class="rc-undobar" id="rc-undobar" hidden role="status"><span id="rc-undomsg">Point removed</span><button type="button" id="rc-undo2">Undo</button></div>
          <button type="button" class="rc-fab rc-mode on" id="rc-mode" aria-pressed="true" title="When on, tapping the map adds a turning point">＋ Tap adds point</button>
          <button type="button" class="rc-fab rc-keybtn" id="rc-keybtn" aria-expanded="false">Key</button>
          <div class="rc-key" id="rc-key" hidden></div>
          <div class="rc-toast" id="rc-toast" hidden role="alert"></div>
        </div>
        <div class="rc-sim" id="rc-sim" hidden>
          <div class="rc-simbar">
            <button type="button" class="rc-play" id="rc-play" aria-label="Play">▶ Play</button>
            <input type="range" id="rc-scrub" class="rc-scrub" min="0" max="1000" value="0" aria-label="Position along the route">
            <div class="rc-speed" role="group" aria-label="Simulation speed">
              <button type="button" class="rc-chip" data-rc-speed="30">×30</button>
              <button type="button" class="rc-chip on" data-rc-speed="60">×60</button>
              <button type="button" class="rc-chip" data-rc-speed="180">×180</button>
            </div>
          </div>
          <p class="rc-simstat" id="rc-simstat"></p>
          <section class="rc-radio" id="rc-radio" aria-live="polite"></section>
        </div>
      </div>
      <section class="rc-card rc-plan" aria-label="Your route">
        <h3 class="rc-h">Your route</h3>
        <div class="rc-search">
          <input type="search" id="rc-q" class="rc-q" placeholder="Add an airfield: e.g. Shoreham or EGKA" autocomplete="off" spellcheck="false" aria-label="Add an airfield to your route by name or International Civil Aviation Organization (ICAO) code" aria-controls="rc-suggest">
          <div id="rc-suggest" class="rc-suggest" role="listbox" hidden></div>
        </div>
        <p class="rc-hint">Type a name or International Civil Aviation Organization (ICAO) code, or tap the map to add a turning point. On the map, drag a point with your finger to move it, drag the small ＋ in the middle of a leg to bend the route through a new point, and press and hold a point (or tap it) to remove it.</p>
        <ol class="rc-wps" id="rc-wps"></ol>
        <div class="rc-btnrow">
          <button type="button" class="rc-btn" id="rc-undo">Undo</button>
          <button type="button" class="rc-btn" id="rc-reverse">Reverse</button>
          <button type="button" class="rc-btn" id="rc-clear">Clear</button>
          <button type="button" class="rc-btn" id="rc-sample">Sample: Booker to Shoreham</button>
        </div>
        <div class="rc-alt">
          <label for="rc-alt-r" class="rc-alt-lab">Cruise altitude <small>feet (ft) above mean sea level (AMSL), on the regional QNH</small></label>
          <div class="rc-alt-row">
            <button type="button" class="rc-step" data-rc-alt="-100" aria-label="100 feet lower">−</button>
            <output id="rc-alt-v" class="rc-alt-v">2,000 ft</output>
            <button type="button" class="rc-step" data-rc-alt="100" aria-label="100 feet higher">+</button>
            <input type="range" id="rc-alt-r" class="rc-alt-r" min="500" max="6000" step="100" value="2000" aria-label="Cruise altitude">
          </div>
        </div>
        <div class="rc-wind" aria-label="Airspeed and wind">
          <div class="rc-wind-row">
            <label>True airspeed (TAS)<span><input type="number" id="rc-tas" inputmode="numeric" min="30" max="200" step="1" value="80"> kt</span></label>
            <label>Wind from<span><input type="number" id="rc-wdir" inputmode="numeric" min="0" max="360" step="10" value="0"> °</span></label>
            <label>Wind speed<span><input type="number" id="rc-wkt" inputmode="numeric" min="0" max="99" step="1" value="0"> kt</span></label>
          </div>
          <div class="rc-wref" role="radiogroup" aria-label="Where the wind direction came from">
            <button type="button" class="rc-chip on" data-rc-wref="T" role="radio" aria-checked="true">Forecast or METAR: degrees true (°T)</button>
            <button type="button" class="rc-chip" data-rc-wref="M" role="radio" aria-checked="false">ATIS or tower: degrees magnetic (°M)</button>
          </div>
          <p class="rc-sub">Use the wind at your cruising level from the Met Office Form 214 / 215, or the METAR. A METAR, TAF (Terminal Aerodrome Forecast) and Form 214 give the wind in degrees true; the Automatic Terminal Information Service (ATIS) and the tower give it in degrees magnetic, and this is converted for you. Set the wind speed to 0 for still air.</p>
        </div>
        <div id="rc-summary" class="rc-summary"></div>
        <div class="rc-profile-wrap"><p class="rc-sub">Altitude profile: your altitude against the airspace you fly under or through</p><div id="rc-profile" class="rc-profile"></div></div>
      </section>
      <section class="rc-card rc-analysis" id="rc-analysis" aria-label="Route check"></section>
      <section class="rc-card rc-sources">
        <h3 class="rc-h">About this chart</h3>
        <p>This is our own chart, drawn from open data in the style of the UK 1:500,000 chart. It is <b>not</b> the official CAA chart and may be incomplete or out of date. Always plan with the current official CAA chart, the UK Aeronautical Information Publication (AIP) and NOTAMs.</p>
        <ul class="rc-srclist">
          <li>Airspace, aerodromes, navigation aids and visual reporting points (VRPs): <a href="https://www.openaip.net" target="_blank" rel="noopener">openAIP</a>, licensed <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noopener">CC BY-NC 4.0</a>; boundaries kept to within about 3 metres of openAIP's.</li>
          <li>Aerodrome Traffic Zones (ATZs): read straight from the UK AIP (AD 2.17 for each aerodrome, ENR 2.2 for military ones), because the openAIP export misses some, such as Farnborough and the ATZs inside the London control zones. Airfield positions in the search: UK AIP AD 2.2 (checked to within 1 metre). Airfields that are not in the UK AIP come from openAIP and are marked "Check with airfield".</li>
          <li>Magnetic variation: World Magnetic Model 2025 (WMM2025, NOAA and the British Geological Survey), worked out for each leg and today's date. Distances and tracks: great circle on the WGS84 earth model.</li>
          <li>Unit callsigns and frequencies marked “UK AIP data”, and obstacles: ASSelect UK airspace data by Alan Sparrow (CC0), from the UK AIP. Airfield sheets: UK AIP AD 2 (AIRAC 29 OCT 2026).</li>
          <li>NOTAMs: the National Air Traffic Services (NATS) public Pre-flight Information Bulletin (PIB).</li>
          <li>Procedures: Skyway Code (CAP 1535), CAP 413 Radiotelephony Manual, Rules of the Air Regulations 2015, UK AIP ENR.</li>
          <li>Base maps: Esri World Topographic Map, World Imagery and Light Gray Canvas (© Esri and its data partners, © OpenStreetMap contributors).</li>
        </ul>
        <button type="button" class="rc-btn" data-go="chart">Chart legend lessons and quiz</button>
      </section>
    </div>`;
  }

  /* ---------- styles per tab ---------- */
  function relevantSimple(a, alt) {
    const lo = C().limitFt(a.lo), hi = C().limitFt(a.hi);
    if (a.k === 'SPORT' || a.k === 'W' || a.k === 'LFZ' || a.k === 'OTHER') return false;
    if (a.c === 'E' && a.k !== 'TMZ') return false;
    return lo <= alt + 1000 && hi >= alt;
  }
  function styleFor(a, tab) {
    const k = a.k, c = a.c;
    const ctrl = (k === 'CTR' || k === 'CTA' || k === 'TMA');
    if (tab === 'sat') {
      if (ctrl && c === 'A') return { color: '#ff4fd0', weight: 2.6, fillColor: '#ff4fd0', fillOpacity: 0.05 };
      if (k === 'CTR') return { color: '#5ad1ff', weight: 2.6, fillColor: '#5ad1ff', fillOpacity: 0.14 };
      if (ctrl && /[BCD]/.test(c)) return { color: '#5ad1ff', weight: 2.2, fillColor: '#5ad1ff', fillOpacity: 0.05 };
      if (ctrl) return { color: '#a5c8ff', weight: 1.6, dashArray: '8 5', fillOpacity: 0 };
      if (k === 'ATZ') return { color: '#ffd23f', weight: 2.4, dashArray: '3 5', fillColor: '#ffd23f', fillOpacity: 0.12 };
      if (k === 'MATZ') return { color: '#d8ccff', weight: 2, dashArray: '9 5', fillOpacity: 0 };
      if (k === 'P' || k === 'R') return { color: '#ff3b30', weight: 2.6, fillColor: '#ff3b30', fillOpacity: 0.22 };
      if (k === 'D') return { color: '#ff3b30', weight: 2.2, dashArray: a.bn ? '8 5' : null, fillColor: '#ff3b30', fillOpacity: 0.12 };
      if (k === 'TMZ' || k === 'RMZ') return { color: '#ff7ae6', weight: 3, dashArray: '1 6', fillOpacity: 0 };
      if (k === 'W') return { color: '#ff8a80', weight: 1.4, dashArray: '4 3', fillOpacity: 0 };
      return { color: '#ffffff', weight: 1, dashArray: '2 4', fillOpacity: 0 };
    }
    if (tab === 'simple' || tab === 'sim') {
      if (ctrl && c === 'A') return { color: '#dc2626', weight: 1.4, fillColor: '#dc2626', fillOpacity: 0.08 };
      if (ctrl && /[BCD]/.test(c)) return { color: '#2563eb', weight: 1.4, fillColor: '#2563eb', fillOpacity: 0.09 };
      if (k === 'ATZ') return { color: '#9333ea', weight: 1.4, fillColor: '#9333ea', fillOpacity: 0.1 };
      if (k === 'MATZ') return { color: '#7c3aed', weight: 1.2, dashArray: '6 4', fillOpacity: 0.03, fillColor: '#7c3aed' };
      if (k === 'P' || k === 'R' || k === 'D') return { color: '#ef4444', weight: 1.4, fillColor: '#ef4444', fillOpacity: 0.16 };
      return { color: '#64748b', weight: 1, fillColor: '#64748b', fillOpacity: 0.06, dashArray: '4 4' };
    }
    /* CAA style: colour conventions of the UK 1:500,000 chart, our own drawing */
    if (ctrl && c === 'A') return { color: '#a1176f', weight: 2.2, fillColor: '#c0408f', fillOpacity: 0.035 };
    if (k === 'CTR') return { color: '#3b3393', weight: 1.8, fillColor: '#e7a9cd', fillOpacity: 0.32 };
    if (ctrl && /[BCD]/.test(c)) return { color: '#3b3393', weight: 1.6, fillColor: '#8a82cc', fillOpacity: 0.06 };
    if (ctrl) return { color: '#6d68c9', weight: 1.2, dashArray: '9 5', fillOpacity: 0 };
    if (k === 'ATZ') return { color: '#a1176f', weight: 2.2, dashArray: '0.5 5', lineCap: 'round', fillColor: '#f2cfe3', fillOpacity: 0.35 };
    if (k === 'MATZ') return { color: '#7d74c9', weight: 2.2, dashArray: '0.5 5', lineCap: 'round', fillColor: '#dcd8f2', fillOpacity: 0.12 };
    if (k === 'P') return { color: '#c8102e', weight: 2.2, fillColor: '#c8102e', fillOpacity: 0.2 };
    if (k === 'R') return { color: '#c8102e', weight: 1.8, fillColor: '#c8102e', fillOpacity: 0.14 };
    if (k === 'D') return { color: '#c8102e', weight: 1.4, dashArray: a.bn ? '7 4' : null, fillColor: '#c8102e', fillOpacity: 0.07 };
    if (k === 'TMZ' || k === 'RMZ') return { color: '#a1176f', weight: 3.4, dashArray: '0.5 7', lineCap: 'round', fillOpacity: 0 };
    if (k === 'W') return { color: '#c8102e', weight: 1, dashArray: '4 3', fillOpacity: 0 };
    return { color: '#4b3f9e', weight: 0.9, dashArray: '2 3', fillOpacity: 0 };
  }
  function zOrder(a) {
    const o = { TMA: 1, CTA: 2, CTR: 3, TMZ: 4, RMZ: 4, MATZ: 5, D: 6, R: 7, P: 8, ATZ: 9 };
    return o[a.k] || 0;
  }

  /* ---------- map ---------- */
  function setTab(id) {
    if (!S || S.tab === id) return;
    S.tab = id;
    document.querySelectorAll('[data-rc-tab]').forEach(b => { const on = b.getAttribute('data-rc-tab') === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    const m = document.getElementById('rc-map');
    if (m) { ['caa', 'sat', 'simple', 'sim'].forEach(t => m.classList.toggle('rc-t-' + t, t === id)); }
    const sim = document.getElementById('rc-sim');
    if (sim) sim.hidden = id !== 'sim';
    const stg = document.getElementById('rc-stage'); if (stg) stg.classList.toggle('rc-sim-on', id === 'sim');
    const toastEl = document.getElementById('rc-toast'); if (toastEl) toastEl.hidden = true;
    if (id !== 'sim') simPause();
    if (!S.map) return;
    applyBase();
    drawAirspace();
    drawRoute();
    drawPoints();
    renderKey();
    if (id === 'sim') simPrepare();
    else if (S.plane) { S.plane.remove(); S.plane = null; }
    setTimeout(() => { try { S.map.invalidateSize(); if (S.route.wps.length >= 2) fitRoute(); } catch (_) {} }, 50);
  }
  function applyBase() {
    if (!S || !S.map) return;
    const want = S.tab === 'sat' ? ['sat', 'satLabels'] : (S.tab === 'caa' ? ['topo'] : ['gray', 'grayLabels']);
    Object.keys(S.tiles).forEach(k => {
      const on = want.includes(k);
      if (on && !S.map.hasLayer(S.tiles[k])) S.tiles[k].addTo(S.map);
      if (!on && S.map.hasLayer(S.tiles[k])) S.map.removeLayer(S.tiles[k]);
    });
  }
  function drawAirspace() {
    if (!S || !S.map || !S.data) return;
    if (S.aspLayer) S.aspLayer.remove();
    const g = S.aspLayer = L.layerGroup();
    const alt = S.route.alt;
    const list = S.data.asp.filter(a => {
      if (S.tab === 'simple' || S.tab === 'sim') return relevantSimple(a, alt);
      return a.k !== 'OTHER';
    }).slice().sort((a, b) => zOrder(a) - zOrder(b));
    const interactive = !S.addMode;
    list.forEach(a => {
      const ring = C().ringOf(a).map(p => [p.lat, p.lon]);
      const poly = L.polygon(ring, Object.assign({ renderer: S.canvas, interactive, lineJoin: 'round' }, styleFor(a, S.tab)));
      if (interactive) poly.on('click', ev => { L.DomEvent.stopPropagation(ev); openAirspacePopup(a, ev.latlng); });
      poly.addTo(g);
    });
    g.addTo(S.map);
  }
  function aspTitle(a) {
    const K = C().KIND_NAME;
    return C().titleCase(a.n) + ' · ' + (a.c && /CTR|CTA|TMA/.test(a.k) ? 'Class ' + a.c + ' ' : '') + (K[a.k] || a.k);
  }
  function openAirspacePopup(a, ll) {
    const svc = svcFor(a);
    const vs = C().verticalStatus(S.route.alt, a.lo, a.hi);
    const html = `<div class="rc-pop"><b>${esc(aspTitle(a))}</b><br>${esc(C().limitText(a.lo))} to ${esc(C().limitText(a.hi))}<br>
      At ${fmtFt(S.route.alt)}: <b>${vs.status === 'inside' ? 'inside' : vs.status === 'below' ? 'below it' : 'above it'}</b>
      ${svc ? `<br>${esc(svc.cs)} ${svc.f ? esc(svc.f) + ' MHz' : '· frequency: check the chart and UK AIP AD 2.18'} <small>(${svc.src === 'openAIP' ? 'openAIP: check UK AIP' : 'UK AIP data'})</small>` : ''}
      <br><small class="rc-src">Shape and heights: ${esc(a.src || 'openAIP')}</small></div>`;
    L.popup({ maxWidth: 260 }).setLatLng(ll).setContent(html).openOn(S.map);
  }
  function pointInAsp(a, lat, lon) {
    const r = C().ringOf(a);
    if (lat < a._bb[0] || lat > a._bb[2] || lon < a._bb[1] || lon > a._bb[3]) return false;
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (((r[i].lat > lat) !== (r[j].lat > lat)) && (lon < (r[j].lon - r[i].lon) * (lat - r[i].lat) / (r[j].lat - r[i].lat) + r[i].lon)) c = !c;
    }
    return c;
  }
  /* Unit for an airspace: for an ATZ the app's own UK AIP airfield sheet wins over the bulk data. */
  function svcFor(a) {
    if (a.k === 'ATZ') {
      const d = detail();
      if (d) {
        for (const icao in d) {
          if (!pointInAsp(a, d[icao].lat, d[icao].lon)) continue;
          const u = C().airfieldUnit({ icao, lat: d[icao].lat, lon: d[icao].lon }, d, []);
          if (u) return u;
        }
      }
    }
    return a.s ? { cs: a.s[0], f: a.s[1], src: a.s[2] } : null;
  }

  function aptIcon(a, tab) {
    const t = a[4], hdg = a[5];
    const sat = tab === 'sat';
    const col = sat ? '#ffffff' : (t === 'mil' || t === 'heli_mil' ? '#1f5f99' : '#3b3393');
    const halo = sat ? '#000' : '#fff';
    let body;
    if (t === 'heli' || t === 'heli_mil') body = `<circle cx="9" cy="9" r="6" fill="${halo}" stroke="${col}" stroke-width="1.6"/><text x="9" y="12.2" text-anchor="middle" font-size="9" font-weight="800" fill="${col}">H</text>`;
    else if (t === 'glider') body = `<circle cx="9" cy="9" r="6" fill="${halo}" stroke="${col}" stroke-width="1.6"/><path d="M3.5 9.5 9 8l5.5 1.5M9 8v3.5" stroke="${col}" stroke-width="1.4" fill="none"/>`;
    else if (t === 'ul' || t === 'strip') body = `<circle cx="9" cy="9" r="5" fill="${halo}" stroke="${col}" stroke-width="1.6"/><text x="9" y="11.6" text-anchor="middle" font-size="6.5" font-weight="800" fill="${col}">${t === 'ul' ? 'M' : 'S'}</text>`;
    else {
      const big = t === 'intl' || t === 'ifr' || t === 'apt' || t === 'mil';
      const rot = hdg != null ? hdg : 0;
      body = `<circle cx="9" cy="9" r="${big ? 7 : 6}" fill="${t === 'mil' ? col : halo}" stroke="${col}" stroke-width="1.8"/>` +
        `<rect x="7.9" y="${big ? 2.6 : 3.4}" width="2.2" height="${big ? 12.8 : 11.2}" rx=".6" fill="${t === 'mil' ? halo : col}" transform="rotate(${rot} 9 9)"/>`;
    }
    return `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${body}</svg>`;
  }
  function drawPoints() {
    if (!S || !S.map || !S.data) return;
    if (S.ptLayer) S.ptLayer.remove();
    const g = S.ptLayer = L.layerGroup();
    const z = S.map.getZoom(), b = S.map.getBounds().pad(0.25);
    const tab = S.tab;
    const lab = (txt, cls) => `<span class="rc-lab ${cls || ''}">${esc(txt)}</span>`;
    const minimal = tab === 'simple' || tab === 'sim';
    const mk = (ll, html, w, h, ax, ay) => L.marker(ll, { icon: L.divIcon({ className: 'rc-pt', html, iconSize: [w, h], iconAnchor: [ax, ay] }), interactive: false, keyboard: false }).addTo(g);
    S.data.apt.forEach(a => {
      const big = ['intl', 'ifr', 'apt', 'mil'].includes(a[4]);
      if (z < 7 || (z < 8 && !big) || (minimal && z < 9 && !big)) return;
      if (!b.contains([a[2], a[3]])) return;
      const showLab = z >= 9 || (big && z >= 8);
      mk([a[2], a[3]], aptIcon(a, tab) + (showLab ? lab(shortName(a[1]), 'rc-lab-apt') : ''), 18, 18, 9, 9);
    });
    if (!minimal && z >= 9) {
      S.data.vrp.forEach(v => {
        if (!b.contains([v[1], v[2]])) return;
        mk([v[1], v[2]], `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2 10.8 10H1.2z" fill="${tab === 'sat' ? '#000' : '#fff'}" stroke="${tab === 'sat' ? '#ffd23f' : '#3b3393'}" stroke-width="1.4"/></svg>` + (z >= 10 ? lab(v[0], 'rc-lab-vrp') : ''), 12, 12, 6, 6);
      });
    }
    if (!minimal && z >= 8) {
      S.data.nav.forEach(n => {
        if (!b.contains([n[2], n[3]])) return;
        const col = tab === 'sat' ? '#7dd3fc' : '#1f5f99';
        const sym = n[4] === 'NDB' ? `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="1 1.6"/><circle cx="8" cy="8" r="1.6" fill="${col}"/>`
          : `<path d="M5 2.5h6L14 8l-3 5.5H5L2 8z" fill="none" stroke="${col}" stroke-width="1.5"/><circle cx="8" cy="8" r="1.3" fill="${col}"/>`;
        mk([n[2], n[3]], `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${sym}</svg>` + (z >= 9 ? lab(n[0] + ' ' + n[5], 'rc-lab-nav') : ''), 16, 16, 8, 8);
      });
    }
    if (z >= 8 && tab !== 'simple') {
      S.data.obs.forEach(o => {
        if (!b.contains([o[1], o[2]])) return;
        const col = tab === 'sat' ? '#ffffff' : '#1e1b4b';
        mk([o[1], o[2]], `<svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true"><path d="M2 13 6 1.5 10 13" fill="none" stroke="${col}" stroke-width="1.6"/><circle cx="6" cy="10.5" r="1.3" fill="${col}"/></svg>` + (z >= 9 ? lab(o[3] + ' ft', 'rc-lab-obs') : ''), 12, 14, 6, 13);
      });
    }
    g.addTo(S.map);
  }

  function routeColors() {
    if (S.tab === 'sat') return { line: '#ffe600', casing: '#000000', w: 4 };
    if (S.tab === 'caa') return { line: '#111111', casing: '#ffffff', w: 3.4 };
    return { line: '#c026d3', casing: '#ffffff', w: 5 };
  }
  function wpIcon(i, n) {
    const isEnd = i === 0 || i === n - 1;
    return L.divIcon({ className: 'rc-wp' + (isEnd ? ' rc-wp-end' : ''), html: `<span>${i === 0 ? 'A' : (i === n - 1 ? 'B' : i)}</span>`, iconSize: [48, 48], iconAnchor: [24, 24] });
  }
  /* "+" handle in the middle of each leg: drag it to bend the route through a new point (rubber band) */
  const midIcon = () => L.divIcon({ className: 'rc-mid', html: '<span>+</span>', iconSize: [44, 44], iconAnchor: [22, 22] });
  function notamGeom(n) {
    if (!n) return null;
    if (n._g !== undefined) return n._g;
    n._g = (window.NotamsGeom && window.NotamsGeom.parseGeometry) ? window.NotamsGeom.parseGeometry(n.text || '') : null;
    return n._g;
  }
  function shortAsp(n) { return C().titleCase(n).replace(/^London (?=Tma|TMA|Ctr|CTR)/, 'London ').replace(/\s+/g, ' '); }
  function baseTop(x) {
    const t = (lim) => lim[1] === 'SFC' ? 'SFC' : lim[1] === 'FL' ? 'FL' + lim[0] : String(lim[0]);
    return t(x.lo) + '–' + t(x.hi);
  }
  function drawRoute() {
    if (!S || !S.map) return;
    ['routeLayer', 'wpLayer', 'notamLayer'].forEach(k => { if (S[k]) S[k].remove(); S[k] = null; });
    const g = S.routeLayer = L.layerGroup();
    const w = S.route.wps;
    const col = routeColors();
    /* the route is drawn along the great circle (densified every 2 NM), not as a straight Mercator line */
    const ll = [];
    C().legs(S.route).forEach((l, i) => { const n = Math.max(1, Math.ceil(l.dist / 2)); for (let k = i ? 1 : 0; k <= n; k++) { const q = k === 0 ? l.from : k === n ? l.to : NC().along(l.from, l.to, k / n); ll.push([q.lat, q.lon]); } });
    if (w.length === 1) ll.push([w[0].lat, w[0].lon]);
    /* NOTAMs along the route only, so the chart stays readable */
    const ng = S.notamLayer = L.layerGroup();
    if (S.notams && S.notams.items) {
      S.notams.items.forEach(it => {
        const n = it.n, geo = notamGeom(n);
        if (n.category === 'aerodrome' || it.vertical === 'above' || (!geo && (n.radiusNm || 0) > 10)) return;
        const st = { renderer: S.svg, color: S.tab === 'sat' ? '#ffb020' : '#ea580c', weight: 1.6, fillColor: '#f97316', fillOpacity: S.tab === 'sat' ? 0.18 : 0.12, dashArray: '5 4', interactive: !S.addMode };
        let shape = null;
        if (geo && geo.kind === 'polygon' && geo.latlngs && geo.latlngs.length >= 3) shape = L.polygon(geo.latlngs, st);
        else if (n.lat != null && n.lon != null && (n.radiusNm || 0) > 0) shape = L.circle([n.lat, n.lon], Object.assign({}, st, { radius: Math.max(0.3, n.radiusNm) * 1852 }));
        if (shape) {
          if (!S.addMode) shape.bindPopup(`<div class="rc-pop"><b>NOTAM ${esc(n.id)}</b> · ${esc(n.title || '')}<br><small>${esc((n.text || '').slice(0, 220))}</small></div>`, { maxWidth: 260 });
          shape.addTo(ng);
        }
      });
    }
    ng.addTo(S.map);
    if (ll.length >= 2) {
      L.polyline(ll, { renderer: S.svg, color: col.casing, weight: col.w + 4, opacity: 0.9, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(g);
      L.polyline(ll, { renderer: S.svg, color: col.line, weight: col.w, opacity: 1, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(g);
      /* red / amber dashes where the plan enters airspace that must be avoided or needs a clearance */
      if (S.analysis) {
        S.analysis.airspace.filter(x => x.severity === 'danger' || x.severity === 'warning').forEach(x => {
          const pts = [];
          const steps = Math.max(2, Math.ceil((x.sOut - x.sIn) / 0.5));
          for (let k = 0; k <= steps; k++) { const p = C().pointAt(S.route, x.sIn + (x.sOut - x.sIn) * k / steps); pts.push([p.lat, p.lon]); }
          L.polyline(pts, { renderer: S.svg, color: x.severity === 'danger' ? '#dc2626' : '#f59e0b', weight: col.w, dashArray: '8 7', opacity: 1, interactive: false }).addTo(g);
        });
      }
      C().legs(S.route).forEach(l => {
        if (l.dist < 2) return;
        const mp = NC().along(l.from, l.to, 0.3), m = [mp.lat, mp.lon]; /* away from the + handle in the middle */
        L.marker(m, { icon: L.divIcon({ className: 'rc-leglab-wrap', html: `<span class="rc-leglab">${pad3(l.trackM)}°M · ${fmtNm(l.dist)}</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(g);
      });
      /* airspace labels where the route enters, in the simple and sim views */
      if ((S.tab === 'simple' || S.tab === 'sim') && S.analysis) {
        S.analysis.airspace.filter(x => (x.vertical === 'inside' || (x.vertical === 'below' && x.margin <= 1000)) && x.kind !== 'SPORT' && x.kind !== 'W' && !(x.vertical === 'inside' && x.severity === 'info')).slice(0, 6).forEach(x => {
          const p = C().pointAt(S.route, Math.min(x.sOut, x.sIn + 0.4));
          const t = (x.cls && /CTR|CTA|TMA/.test(x.kind) ? x.cls + ' · ' : '') + shortAsp(x.name) + ' ' + baseTop(x);
          L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'rc-asplab-wrap', html: `<span class="rc-asplab rc-sev-${x.vertical === 'inside' ? x.severity : 'caution'}">${esc(t)}</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(g);
        });
      }
    }
    g.addTo(S.map);
    const wg = S.wpLayer = L.layerGroup();
    /* live rubber band while a finger drags a point or a leg handle (the full re-check runs when you let go) */
    const band = L.polyline([], { renderer: S.svg, color: col.line, weight: col.w, opacity: 0.95, dashArray: '10 8', interactive: false }).addTo(wg);
    const bandTo = (pts) => band.setLatLngs(pts);
    w.forEach((p, i) => {
      const mk = L.marker([p.lat, p.lon], { icon: wpIcon(i, w.length), draggable: true, autoPan: true, autoPanPadding: [60, 60], keyboard: false, zIndexOffset: 1000 });
      let hold = null, moved = false;
      const cancelHold = () => { if (hold) { clearTimeout(hold); hold = null; } };
      mk.on('add', () => {
        const el = mk.getElement(); if (!el) return;
        el.setAttribute('aria-label', (p.name || 'Turning point') + ': drag to move, press and hold to remove');
        el.addEventListener('pointerdown', () => { moved = false; cancelHold(); hold = setTimeout(() => { hold = null; if (!moved && !S.dragging) { S.quietUntil = Date.now() + 900; if (navigator.vibrate) try { navigator.vibrate(30); } catch (_) {} removeWp(i, true); } }, 650); });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => el.addEventListener(t, cancelHold));
      });
      mk.on('dragstart', () => { moved = true; cancelHold(); S.dragging = true; S.map.closePopup(); document.getElementById('rc-mapwrap')?.classList.add('rc-dragging'); });
      mk.on('drag', ev => {
        const q = ev.target.getLatLng(), pts = [];
        if (i > 0) pts.push([w[i - 1].lat, w[i - 1].lon]);
        pts.push([q.lat, q.lng]);
        if (i < w.length - 1) pts.push([w[i + 1].lat, w[i + 1].lon]);
        bandTo(pts);
      });
      mk.on('dragend', () => { S.dragging = false; S.quietUntil = Date.now() + 400; document.getElementById('rc-mapwrap')?.classList.remove('rc-dragging'); moveWp(i, mk.getLatLng()); });
      mk.on('click', ev => {
        L.DomEvent.stopPropagation(ev);
        if (S.dragging) return;
        const html = `<div class="rc-pop"><b>${esc(p.name || 'Turning point')}</b>${p.icao ? ' (' + esc(p.icao) + ')' : ''}<br><button type="button" class="rc-pop-del" data-rc-del="${i}">Remove this point</button></div>`;
        L.popup({ offset: [0, -14] }).setLatLng(mk.getLatLng()).setContent(html).openOn(S.map);
      });
      mk.addTo(wg);
    });
    /* leg handles, only where the leg is long enough on screen to grab without hitting the end points */
    if (w.length >= 2) {
      const z = S.map.getZoom();
      C().legs(S.route).forEach(l => {
        const a = S.map.project([l.from.lat, l.from.lon], z), b = S.map.project([l.to.lat, l.to.lon], z);
        if (a.distanceTo(b) < 110) return;
        const mp = NC().along(l.from, l.to, 0.5);
        const h = L.marker([mp.lat, mp.lon], { icon: midIcon(), draggable: true, autoPan: true, autoPanPadding: [60, 60], keyboard: false, zIndexOffset: 900, title: 'Drag to add a turning point on this leg' });
        h.on('dragstart', () => { S.dragging = true; S.map.closePopup(); document.getElementById('rc-mapwrap')?.classList.add('rc-dragging'); });
        h.on('drag', ev => { const q = ev.target.getLatLng(); bandTo([[l.from.lat, l.from.lon], [q.lat, q.lng], [l.to.lat, l.to.lon]]); });
        h.on('dragend', () => {
          S.dragging = false; S.quietUntil = Date.now() + 400; document.getElementById('rc-mapwrap')?.classList.remove('rc-dragging');
          const q = h.getLatLng();
          insertWp(l.i + 1, { lat: Math.round(q.lat * 1e5) / 1e5, lon: Math.round(q.lng * 1e5) / 1e5, name: 'Turning point', short: 'turning point', icao: '' });
        });
        h.on('click', ev => L.DomEvent.stopPropagation(ev));
        h.addTo(wg);
      });
    }
    wg.addTo(S.map);
    if (S.plane) { S.plane.remove(); S.plane = null; if (S.tab === 'sim') simUpdate(true); }
  }

  /* ---------- analysis ---------- */
  function analyseNow() {
    if (!S) return;
    const route = S.route;
    const ok = !!(S.data && route.wps.length >= 2);
    S.analysis = ok ? C().analyse(route, S.data.asp, { svcFor }) : null;
    S.notams = (ok && S.notamData) ? C().notamsAlong(route, S.notamData.notams || [], { bufferNm: 5, geomFn: notamGeom }) : null;
    S.calls = ok ? C().radioSequence(route, S.analysis, {
      callsign: callsign(), type: 'C42', groundspeedKt: GS_KT,
      depUnit: C().airfieldUnit(route.wps[0], detail(), S.data.asp),
      arrUnit: C().airfieldUnit(route.wps[route.wps.length - 1], detail(), S.data.asp)
    }) : [];
  }
  function changed(opts) {
    if (!S) return;
    saveRoute();
    analyseNow();
    renderPlan();
    renderAnalysis();
    if (S.map) {
      if (S.tab === 'simple' || S.tab === 'sim' || (opts && opts.altChanged)) drawAirspace();
      drawRoute();
      if (S.tab === 'sim') simPrepare();
    }
  }

  function shortLabel(p, i) { return p.icao || ('Point ' + i); }
  function renderPlan() {
    const w = S.route.wps;
    const ol = document.getElementById('rc-wps');
    const tag = (i) => i === 0 ? 'A' : (i === w.length - 1 ? 'B' : i);
    if (ol) ol.innerHTML = w.length ? w.map((p, i) => `<li class="rc-wp-row"><span class="rc-wp-n${i === 0 || i === w.length - 1 ? ' end' : ''}">${tag(i)}</span>
        <span class="rc-wp-name">${esc(p.name || 'Turning point')} <small>${p.icao ? esc(p.icao) : p.lat.toFixed(3) + ', ' + p.lon.toFixed(3)}</small>${p.src === 'openAIP' ? '<small class="rc-chk">Not in the UK AIP: position and details from openAIP. Check with airfield.</small>' : ''}</span>
        <button type="button" class="rc-x" data-rc-del="${i}" aria-label="Remove ${esc(p.name || 'point')}">×</button></li>`).join('')
      : '<li class="rc-empty">No points yet. Search for an airfield or tap the map.</li>';
    const v = document.getElementById('rc-alt-v'); if (v) v.textContent = fmtFt(S.route.alt);
    const fv = document.getElementById('rc-fs-alt-v'); if (fv) fv.textContent = fmtFt(S.route.alt);
    const r = document.getElementById('rc-alt-r'); if (r) r.value = S.route.alt;
    const sum = document.getElementById('rc-summary');
    const L_ = C().legs(S.route);
    if (sum) {
      if (!L_.length) sum.innerHTML = '<p class="rc-sub">Add at least two points to see the legs.</p>';
      else {
        const tot = L_[L_.length - 1].end;
        const anyBad = L_.some(l => l.wt && !l.wt.ok);
        const mins = anyBad ? null : C().minutesAt(L_, tot, GS_KT);
        const v0 = L_[0].variation, vMin = Math.min(...L_.map(l => l.variation)), vMax = Math.max(...L_.map(l => l.variation));
        const vTxt = (v) => Math.abs(v).toFixed(1) + '°' + (v >= 0 ? 'E' : 'W');
        const hm = (m) => m == null || !isFinite(m) ? '—' : (m >= 60 ? Math.floor(m / 60) + ' h ' + Math.round(m % 60) + ' min' : Math.round(m) + ' min');
        const windTxt = S.route.wind.kt > 0 ? `${pad3(S.route.wind.dir)}°${S.route.wind.ref} / ${S.route.wind.kt} kt` : 'still air';
        sum.innerHTML = `<div class="rc-tot"><div><b>${fmtNm(tot)}</b><span>total distance</span></div><div><b>${L_.length}</b><span>leg${L_.length > 1 ? 's' : ''}</span></div><div><b>${hm(mins)}</b><span>flying time, TAS ${S.route.tas} kt, ${esc(windTxt)}</span></div></div>
        ${anyBad ? '<p class="rc-warnline">⚠ ' + esc(L_.find(l => l.wt && !l.wt.ok).wt.reason) + '</p>' : ''}
        <div class="rc-navlog">${L_.map((l, i) => { const ok = l.wt && l.wt.ok; const wca = ok ? (Math.round(l.wca) === 0 ? '0°' : (l.wca > 0 ? Math.round(l.wca) + '° R' : Math.round(-l.wca) + '° L')) : '—';
          return `<div class="rc-leg">
          <div class="rc-leg-h"><b>Leg ${i + 1}: ${esc(shortLabel(l.from, i))} → ${esc(shortLabel(l.to, i + 1))}</b>
            <span class="rc-legalt"><button type="button" class="rc-mini" data-rc-legalt="${i}" data-d="-500" aria-label="Leg ${i + 1} 500 feet lower">−</button><span>${fmtFt(l.alt)}</span><button type="button" class="rc-mini" data-rc-legalt="${i}" data-d="500" aria-label="Leg ${i + 1} 500 feet higher">+</button></span></div>
          <div class="rc-leg-g">
            <div><small>Distance</small><b>${l.dist.toFixed(1)} NM</b></div>
            <div><small>True track (TT)</small><b>${pad3(l.track)}°T</b></div>
            <div><small>Variation (Var)</small><b>${vTxt(l.variation)}</b></div>
            <div><small>Magnetic track (MT)</small><b>${pad3(l.trackM)}°M</b></div>
            <div><small>Wind correction (WCA)</small><b>${wca}</b></div>
            <div class="rc-leg-key"><small>Heading to fly (HDG)</small><b>${ok ? pad3(l.headingM) + '°M' : '—'}</b></div>
            <div><small>Groundspeed (GS)</small><b>${ok ? Math.round(l.gs) + ' kt' : '—'}</b></div>
            <div><small>Time</small><b>${ok ? hm(l.minutes) : '—'}</b></div>
          </div></div>`; }).join('')}</div>
        <p class="rc-sub">Distance in nautical miles (NM) along the great circle on the WGS84 earth model. True track (TT) is the initial great-circle track from each point. Magnetic variation (Var) comes from the World Magnetic Model 2025 (WMM2025) at the middle of each leg for today's date (${vMin === vMax ? vTxt(v0) : vTxt(vMin) + ' to ' + vTxt(vMax)} on this route): magnetic = true − east variation. Wind correction angle (WCA) L or R of track, magnetic heading (HDG) and groundspeed (GS) are worked out with the wind triangle. Round to the nearest degree, check against your own flight log, and add your compass deviation card. Use − and + on a leg to give that leg its own altitude.</p>`;
      }
    }
    renderProfile();
  }

  function renderProfile() {
    const el = document.getElementById('rc-profile');
    if (!el) return;
    const A = S.analysis;
    if (!A || !A.total) { el.innerHTML = '<p class="rc-sub">Plot a route to see the profile.</p>'; return; }
    const W = 340, H = 150, padL = 30, padR = 8, padT = 8, padB = 20;
    const maxAlt = Math.max(5000, Math.ceil((Math.max(...A.legs.map(l => l.alt)) + 1500) / 1000) * 1000);
    const x = s => padL + (W - padL - padR) * s / A.total;
    const y = ft => padT + (H - padT - padB) * (1 - Math.min(ft, maxAlt) / maxAlt);
    const colOf = (it) => {
      if (/CTR|CTA|TMA/.test(it.kind) && it.cls === 'A') return ['#c0408f', 0.2];
      if (/CTR|CTA|TMA/.test(it.kind) && /[BCD]/.test(it.cls)) return ['#3b82f6', 0.28];
      if (it.kind === 'ATZ') return ['#a855f7', 0.3];
      if (it.kind === 'MATZ') return ['#8b5cf6', 0.15];
      if (/^[DRP]$/.test(it.kind)) return ['#ef4444', 0.28];
      return null;
    };
    let boxes = '', labels = '';
    A.airspace.forEach(it => {
      const c = colOf(it); if (!c) return;
      const lo = C().limitFt(it.lo), hi = C().limitFt(it.hi);
      if (lo >= maxAlt) return;
      const x0 = x(it.sIn), x1 = x(it.sOut), y0 = y(hi), y1 = y(lo);
      boxes += `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${Math.max(1, y1 - y0).toFixed(1)}" fill="${c[0]}" fill-opacity="${c[1]}" stroke="${c[0]}" stroke-width="1"/>`;
      if (x1 - x0 > 40 && y1 - y0 > 12) labels += `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(y1 - 4).toFixed(1)}" class="rc-pf-t" text-anchor="middle">${esc(shortAsp(it.name).replace(/^London /, '').slice(0, 14))}</text>`;
    });
    let grid = '';
    for (let f = 0; f <= maxAlt; f += 1000) grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(f)}" y2="${y(f)}" class="rc-pf-g"/><text x="${padL - 4}" y="${y(f) + 3}" text-anchor="end" class="rc-pf-a">${f ? (f / 1000) + 'k' : '0'}</text>`;
    let path = '';
    A.legs.forEach((l, i) => { path += (i ? 'L' : 'M') + x(l.start).toFixed(1) + ' ' + y(l.alt).toFixed(1) + 'L' + x(l.end).toFixed(1) + ' ' + y(l.alt).toFixed(1); });
    let ticks = '';
    S.route.wps.forEach((p, i) => { const s = i === 0 ? 0 : A.legs[i - 1].end; ticks += `<line x1="${x(s)}" x2="${x(s)}" y1="${H - padB}" y2="${H - padB + 4}" class="rc-pf-k"/><text x="${Math.min(W - 16, Math.max(padL + 10, x(s)))}" y="${H - 5}" text-anchor="middle" class="rc-pf-a">${esc(shortLabel(p, i))}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Altitude profile">${grid}${boxes}${labels}<path d="${path}" class="rc-pf-r"/>${ticks}<text x="${padL + 3}" y="${padT + 9}" class="rc-pf-a">feet</text></svg>
      <div class="rc-pf-key"><span><i style="background:#c0408f"></i>Class A</span><span><i style="background:#3b82f6"></i>Class C/D</span><span><i style="background:#a855f7"></i>ATZ / MATZ</span><span><i style="background:#ef4444"></i>Danger / restricted</span><span><i class="rc-pf-line"></i>You</span></div>`;
  }

  function statusPill(it) {
    if (it.vertical === 'inside') return `<span class="rc-pill rc-sev-${it.severity}">Inside at ${fmtFt(it.alt)}</span>`;
    if (it.vertical === 'below') return `<span class="rc-pill ${it.margin <= 500 ? 'rc-sev-caution' : 'rc-sev-info'}">Below: base ${fmtFt(C().limitFt(it.lo))}, ${fmtFt(it.margin)} above you</span>`;
    return `<span class="rc-pill rc-sev-info">Above it by ${fmtFt(it.margin)}</span>`;
  }
  function heightTxt(n) {
    const f = (s) => { const t = String(s || '').toUpperCase(); if (!t) return ''; if (t === 'SFC') return 'surface'; if (t === 'UNL') return 'unlimited'; return t.replace('FT AMSL', ' ft AMSL').replace(/^FL0*/, 'FL '); };
    const a = f(n.lower), b = f(n.upper);
    return a || b ? (a || 'surface') + ' to ' + (b || 'see text') : 'Height: see text';
  }
  function ukTime(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit' }) + ' UK time'; } catch (_) { return iso; }
  }

  function renderAnalysis() {
    const el = document.getElementById('rc-analysis');
    if (!el) return;
    if (!S.data) { el.innerHTML = '<h3 class="rc-h">Route check</h3><p class="rc-sub">Loading airspace…</p>'; return; }
    const A = S.analysis;
    if (!A) { el.innerHTML = '<h3 class="rc-h">Route check</h3><p class="rc-sub">Add a start and a finish to check the airspace, NOTAMs and procedures along your route.</p>'; return; }
    const at = (s) => `<span class="rc-at">${s < 0.05 ? 'Start' : 'NM ' + s.toFixed(0)}</span>`;
    const lims = (x) => `${esc(C().limitText(x.lo))} to ${esc(C().limitText(x.hi))}`;
    const clsTag = (x) => x.cls && /CTR|CTA|TMA/.test(x.kind) ? `<span class="rc-cls rc-cls-${esc(x.cls)}">Class ${esc(x.cls)}</span> ` : '';
    /* 1. airspace */
    const asp = A.airspace.filter(x => x.kind !== 'SPORT' && x.kind !== 'W');
    const aspHtml = asp.length ? asp.map(x => `<li class="rc-row"><div class="rc-row-h">${at(x.sIn)}<b>${esc(C().titleCase(x.name))}</b></div>
        <div class="rc-row-m">${clsTag(x)}${esc(x.kindName)} · ${lims(x)} · NM ${x.sIn.toFixed(0)} to ${x.sOut.toFixed(0)}</div>
        <div>${statusPill(x)}</div></li>`).join('') : '<li class="rc-row">No notified airspace on this line.</li>';
    /* 2. NOTAMs */
    let ntHtml;
    if (!S.notamData) ntHtml = '<li class="rc-row">NOTAMs are loading or not available. Check NATS Aeronautical Information Service (AIS).</li>';
    else {
      const N = S.notams || { items: [], wide: 0 };
      const atAlt = N.items.filter(i => i.vertical === 'inside'), other = N.items.filter(i => i.vertical !== 'inside');
      const row = (i) => `<li class="rc-row"><div class="rc-row-h">${at(i.s)}<b>${esc(i.n.title || 'Notice')}</b> <small>${esc(i.n.id)}</small></div>
        <div class="rc-row-m">${i.d < 0.05 ? 'On your route' : i.d.toFixed(1) + ' NM from your route'} · ${esc(heightTxt(i.n))} · ${i.activeNow ? '<b class="rc-ok">Active now</b>' : 'Starts ' + esc(ukTime(i.n.validFrom))}</div>
        <details><summary>Full text</summary><pre class="rc-pre">${esc(i.n.text || '')}</pre></details></li>`;
      ntHtml = (atAlt.length ? atAlt.map(row).join('') : '<li class="rc-row">No NOTAMs at your altitude within 5 NM of the route.</li>') +
        (other.length ? `<li class="rc-row rc-more"><details><summary>${other.length} more, not at your altitude</summary><ul class="rc-list">${other.map(row).join('')}</ul></details></li>` : '') +
        (N.wide ? `<li class="rc-row rc-sub">${N.wide} wide-area notices cover large parts of the UK: see the NOTAMs page.</li>` : '');
    }
    /* 3. warnings */
    const warn = A.airspace.filter(x => /^[DRP]$/.test(x.kind) || x.kind === 'ATZ' || x.kind === 'MATZ' || x.kind === 'SPORT' || x.kind === 'W' || x.severity === 'danger');
    const warnRows = warn.map(x => `<li class="rc-row rc-w-${x.vertical === 'inside' ? x.severity : 'info'}"><div class="rc-row-h">${at(x.sIn)}<b>${esc(C().titleCase(x.name))}</b></div>
      <div class="rc-row-m">${clsTag(x)}${esc(x.kindName)} · ${lims(x)}</div><div>${statusPill(x)}</div></li>`).concat(
      A.near.map(n => `<li class="rc-row rc-w-caution"><div class="rc-row-h">${at(n.s)}<b>${esc(C().titleCase(n.name))}</b></div><div class="rc-row-m">${esc(n.kindName)} · passes ${n.d.toFixed(1)} NM from your route · ${esc(C().limitText(n.lo))} to ${esc(C().limitText(n.hi))}</div></li>`));
    /* 4. procedures */
    const procs = [];
    const dep = S.route.wps[0], arr = S.route.wps[S.route.wps.length - 1];
    const d = detail();
    const afProc = (wp, role) => {
      const u = C().airfieldUnit(wp, d, S.data.asp);
      const dd = wp.icao && d && d[wp.icao];
      const lines = [];
      const lab = role === 'dep' ? 'Departure radio' : 'Arrival radio';
      lines.push(u ? `${lab}: <b>${esc(u.cs)} ${u.f ? esc(u.f) + ' MHz' : '</b>(frequency: check the chart and UK AIP AD 2.18)<b>'}</b> <small>(${u.src === 'openAIP' ? 'openAIP: confirm in the UK AIP' : 'UK AIP data: confirm it is current'})</small>` : `${lab}: check with the airfield and the UK AIP AD 2.`);
      if (dd && dd.ppr && dd.ppr.req) lines.push('Prior permission required (PPR): ' + esc(dd.ppr.req) + (dd.ppr.how ? '. ' + esc(dd.ppr.how) : ''));
      else lines.push('Prior permission required (PPR), circuit and joining: check with the airfield.');
      if (role === 'arr' && dd && dd.joining) lines.push('Joining: ' + esc(dd.joining));
      return { at: role === 'dep' ? 0 : A.total, title: (role === 'dep' ? 'Departure: ' : 'Arrival: ') + esc(wp.name || 'Point'), lines, src: dd ? 'UK AIP AD 2 (airfield sheet in this app)' : 'UK AIP AD 2' };
    };
    procs.push(afProc(dep, 'dep'));
    A.airspace.forEach(x => {
      if (!x.procedures.length || (x.kind === 'ATZ' && (x.startsInside || x.endsInside))) return;
      procs.push({ at: x.sIn, title: esc(C().titleCase(x.name)) + ' · ' + esc(x.kindName), lines: x.procedures.map(p => esc(p.t)), src: x.procedures.map(p => p.src).filter((v, i, a) => a.indexOf(v) === i).join('; ') });
    });
    procs.push({ at: 0.01, title: 'Outside controlled airspace (Class G)', lines: [
      'Squawk 7000 (conspicuity) unless a unit gives you a code. Where a listening squawk (frequency monitoring code) is published for the area, you may select it while listening on that frequency.',
      'A Basic Service is available from London Information (Flight Information Service) or a Lower Airspace Radar Service (LARS) unit. Frequencies: see the chart and UK AIP ENR 1.6.',
      'Fly on the regional QNH so your altitude matches this plan, and stay clear below the base of controlled airspace above you.'
    ], src: 'UK AIP ENR 1.6 / Skyway Code (CAP 1535)' });
    procs.push(afProc(arr, 'arr'));
    procs.sort((a, b) => a.at - b.at);
    el.innerHTML = `<h3 class="rc-h">Route check at ${fmtFt(S.route.alt)}</h3>
      <p class="rc-sub">In route order; NM counts from the start. Vertical limits: surface (SFC), feet on QNH, or flight level (FL, on the standard 1013 hectopascals (hPa)).</p>
      <h4 class="rc-h4">1. Airspace you enter or fly under</h4><ul class="rc-list">${aspHtml}</ul>
      <h4 class="rc-h4">2. NOTAMs along your route <small>(within 5 NM, next 24 hours)</small></h4><ul class="rc-list">${ntHtml}</ul>
      <h4 class="rc-h4">3. Warnings: danger, restricted and prohibited areas, Aerodrome Traffic Zones (ATZs) and Military ATZs (MATZs)</h4><ul class="rc-list">${warnRows.length ? warnRows.join('') : '<li class="rc-row">None on or near this line.</li>'}</ul>
      <h4 class="rc-h4">4. Procedures to follow</h4><ol class="rc-procs">${procs.map(p => `<li><div class="rc-row-h">${at(p.at)}<b>${p.title}</b></div><ul>${p.lines.map(l => `<li>${l}</li>`).join('')}</ul><p class="rc-src">Source: ${esc(p.src)}</p></li>`).join('')}</ol>
      <p class="rc-sub">Where a frequency or rule is not in this app's data, it says “check with the airfield” or “check the UK AIP”. Frequencies are never guessed.</p>`;
  }

  function renderKey() {
    const el = document.getElementById('rc-key');
    if (!el || !S) return;
    const t = S.tab;
    const sw = (st, lab) => `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><rect x="2" y="2" width="30" height="12" rx="2" fill="${st.fillColor || 'none'}" fill-opacity="${st.fillOpacity || 0}" stroke="${st.color}" stroke-width="${Math.min(2.6, st.weight)}" ${st.dashArray ? `stroke-dasharray="${st.dashArray}" stroke-linecap="round"` : ''}/></svg>${lab}</li>`;
    const ex = (k, c) => styleFor({ k, c }, t);
    const minimal = t === 'simple' || t === 'sim';
    const ink = t === 'sat' ? '#fff' : '#1e1b4b';
    el.innerHTML = `<p class="rc-key-h">Key: ${esc(TABS.find(x => x.id === t).t)}</p><ul>
      ${sw(ex('TMA', 'A'), 'Class A: no VFR')}
      ${sw(ex('CTR', 'D'), 'Control Zone (CTR)')}
      ${sw(ex('CTA', 'D'), 'Control Area (CTA), Class C/D')}
      ${sw(ex('ATZ', 'G'), 'Aerodrome Traffic Zone (ATZ)')}
      ${minimal ? '' : sw(ex('MATZ', 'G'), 'Military ATZ (MATZ)')}
      ${sw(ex('D', ''), 'Danger / restricted area')}
      ${minimal ? '' : sw(ex('TMZ', ''), 'Transponder / Radio Mandatory Zone')}
      <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><circle cx="17" cy="8" r="6" fill="#f97316" fill-opacity=".15" stroke="#ea580c" stroke-dasharray="4 3" stroke-width="1.6"/></svg>NOTAM on your route</li>
      ${t === 'simple' ? '' : `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M13 15 17 2l4 13" fill="none" stroke="${ink}" stroke-width="1.6"/><circle cx="17" cy="11.5" r="1.4" fill="${ink}"/></svg>Obstacle (top, ft AMSL)</li>`}
      ${minimal ? '' : `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M17 2.5 22 13H12z" fill="#fff" stroke="#3b3393" stroke-width="1.4"/></svg>Visual reporting point (VRP)</li>
      <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><circle cx="17" cy="8" r="6" fill="#fff" stroke="#3b3393" stroke-width="1.8"/><rect x="15.9" y="2" width="2.2" height="12" fill="#3b3393" transform="rotate(60 17 8)"/></svg>Aerodrome (runway direction)</li>`}
      <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M2 8h30" stroke="#dc2626" stroke-width="3" stroke-dasharray="6 5"/></svg>Route enters airspace to avoid / needing a clearance</li>
      </ul>${minimal ? `<p class="rc-key-n">Only airspace that matters at ${fmtFt(S.route.alt)} is shown: what you are in, or within 1,000 ft above you.</p>` : ''}`;
  }

  /* ---------- simulation ---------- */
  function planeIcon(track) {
    return L.divIcon({ className: 'rc-plane', iconSize: [40, 40], iconAnchor: [20, 20],
      html: `<svg width="40" height="40" viewBox="0 0 40 40" style="transform:rotate(${track.toFixed(0)}deg)" aria-hidden="true"><path d="M20 3.5c1.3 0 2 1.4 2 3v7.2l12.5 6.3v3l-12.5-3.3v7.6l3.6 2.6v2.6L20 31.2l-5.6 1.3v-2.6l3.6-2.6v-7.6L5.5 23v-3L18 13.7V6.5c0-1.6.7-3 2-3z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>` });
  }
  function simPrepare() {
    if (!S || !S.map) return;
    S.sim.total = S.analysis ? S.analysis.total : 0;
    if (S.sim.s > S.sim.total) S.sim.s = 0;
    S.sim.lastCall = -2;
    simUpdate(true);
  }
  function simUpdate(force) {
    if (!S || !S.map) return;
    const radio = document.getElementById('rc-radio'), stat = document.getElementById('rc-simstat'), scrub = document.getElementById('rc-scrub');
    if (!S.analysis) {
      if (radio) radio.innerHTML = '<p class="rc-sub">Plot a route with a start and a finish to fly it here.</p>';
      if (stat) stat.textContent = '';
      if (S.plane) { S.plane.remove(); S.plane = null; }
      return;
    }
    if (S.tab !== 'sim') return;
    const p = C().pointAt(S.route, S.sim.s);
    if (!S.plane) S.plane = L.marker([p.lat, p.lon], { icon: planeIcon(p.track), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(S.map);
    else {
      S.plane.setLatLng([p.lat, p.lon]);
      const el = S.plane.getElement && S.plane.getElement(); const svg = el && el.querySelector('svg');
      if (svg) svg.style.transform = 'rotate(' + p.track.toFixed(0) + 'deg)';
    }
    if (S.sim.follow && S.sim.playing) { try { S.map.panTo([p.lat, p.lon], { animate: false }); } catch (_) {} }
    if (scrub && !S.sim.dragging) scrub.value = Math.round(1000 * S.sim.s / Math.max(0.001, S.sim.total));
    const mins = C().minutesAt(S.analysis ? S.analysis.legs : [], S.sim.s, GS_KT);
    if (stat) stat.textContent = `${S.sim.s.toFixed(1)} of ${S.sim.total.toFixed(1)} NM · ${Math.floor(mins)} min flown · ${fmtFt(p.alt)} · track ${pad3(p.trackM)}°M` + (p.headingM != null ? ` · heading ${pad3(p.headingM)}°M · groundspeed ${Math.round(p.gs)} kt` : '');
    const cur = C().callAt(S.calls, S.sim.s);
    const idx = cur ? cur.i : -1;
    if (force || idx !== S.sim.lastCall) {
      S.sim.lastCall = idx;
      if (radio) radio.innerHTML = callCard(cur, S.calls);
      const tEl = document.getElementById('rc-toast');
      if (cur && cur.warn) toast(cur); else if (tEl && !force) tEl.hidden = true;
      const tl = radio && radio.querySelector('.rc-tl'), act = tl && tl.querySelector('.on');
      if (act) tl.scrollTop = Math.max(0, act.offsetTop - tl.offsetTop - 30);
    }
  }
  function callCard(c, calls) {
    const tl = `<ol class="rc-tl" aria-label="All calls on this route">${calls.map(x => `<li class="${c && x.i === c.i ? 'on' : ''}${x.warn ? ' warn' : ''}"><button type="button" data-rc-seek="${x.s.toFixed(2)}"><span>NM ${x.s.toFixed(0)}</span>${x.warn ? '⚠ ' : ''}${esc(x.title)}${x.unit && !x.warn ? ' · ' + esc(x.unit) : ''}</button></li>`).join('')}</ol>`;
    const head = `<div class="rc-cs-row"><label for="rc-cs">Your call sign</label><input id="rc-cs" class="rc-cs" value="${esc(callsign())}" maxlength="8" autocomplete="off" spellcheck="false"><span class="rc-train">Training aid · C42</span></div>`;
    if (!c) return head + '<div class="rc-call"><p class="rc-sub">Press Play. Each radio call appears as the plane reaches the point where you would make it.</p></div>' + tl;
    if (c.warn) return head + `<div class="rc-call rc-call-warn${c.danger ? ' danger' : ''}"><p class="rc-call-t">⚠ ${esc(c.title)} <small>NM ${c.s.toFixed(0)}</small></p><p>${esc(c.note || '')}</p></div>` + tl;
    const freq = c.f ? `<span class="rc-freq">${esc(c.f)} MHz</span><small class="rc-fsrc">${c.src === 'openAIP' ? 'openAIP: confirm in UK AIP' : 'UK AIP data'}</small>` : '<small class="rc-fsrc">Frequency: check the chart and the UK AIP</small>';
    const bub = (who, lines) => (lines || []).map(t => `<p class="rc-b rc-b-${who}"><span>${who === 'me' ? 'You say' : (who === 'rb' ? 'You read back' : 'Reply')}</span>${esc(t)}</p>`).join('');
    return head + `<div class="rc-call"><p class="rc-call-t">${esc(c.title)} <small>NM ${c.s.toFixed(0)}</small></p>
      <p class="rc-unit">📻 ${esc(c.unit || '')} ${freq}</p>
      ${bub('me', c.pilot)}${bub('atc', c.reply)}${bub('me', c.pilot2)}${bub('atc', c.reply2)}${bub('rb', c.readback)}
      ${c.note ? `<p class="rc-note">${esc(c.note)}</p>` : ''}
      <p class="rc-src">Phraseology pattern: CAP 413 Radiotelephony Manual. Words in [brackets] come from the controller or the airfield on the day.</p></div>` + tl;
  }
  let toastT = null;
  function toast(c) {
    const el = document.getElementById('rc-toast');
    if (!el) return;
    el.className = 'rc-toast' + (c.danger ? ' danger' : '');
    el.innerHTML = `<b>⚠ ${esc(c.title)}</b><span>${esc(c.note || '')}</span>`;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.hidden = true; }, 6000);
  }
  function simLoop(ts) {
    if (!S || !S.sim.playing) return;
    if (S.sim.t0 == null) S.sim.t0 = ts;
    const dt = Math.min(0.25, (ts - S.sim.t0) / 1000); S.sim.t0 = ts;
    const lgNow = (S.analysis && S.analysis.legs || []).find(l => S.sim.s < l.end) || null;
    const gsNow = lgNow && lgNow.gs > 0 ? lgNow.gs : GS_KT;
    S.sim.s = Math.min(S.sim.total, S.sim.s + dt * gsNow / 3600 * S.sim.speed);
    simUpdate(false);
    if (S.sim.s >= S.sim.total - 1e-6) { simPause(); return; }
    S.sim.raf = requestAnimationFrame(simLoop);
  }
  function simPlay() {
    if (!S || !S.analysis) return;
    if (S.sim.s >= S.sim.total - 1e-6) { S.sim.s = 0; S.sim.lastCall = -2; }
    S.sim.playing = true; S.sim.t0 = null; S.sim.follow = S.map.getZoom() >= 11;
    const b = document.getElementById('rc-play'); if (b) { b.textContent = '❚❚ Pause'; b.setAttribute('aria-label', 'Pause'); }
    S.sim.raf = requestAnimationFrame(simLoop);
  }
  function simPause() {
    if (!S) return;
    S.sim.playing = false;
    if (S.sim.raf) cancelAnimationFrame(S.sim.raf);
    const b = document.getElementById('rc-play'); if (b) { b.textContent = '▶ Play'; b.setAttribute('aria-label', 'Play'); }
  }
  function simSeek(s) { if (!S) return; S.sim.s = Math.max(0, Math.min(S.sim.total || 0, s)); simUpdate(false); }

  /* ---------- expand ---------- */
  function setExpanded(on) {
    S.expanded = !!on;
    const st = document.getElementById('rc-stage'), btn = document.getElementById('rc-expand');
    if (st) st.classList.toggle('rc-full', S.expanded);
    document.documentElement.classList.toggle('rc-map-open', S.expanded);
    if (btn) {
      btn.setAttribute('aria-expanded', S.expanded ? 'true' : 'false');
      btn.setAttribute('aria-label', S.expanded ? 'Close expanded map' : 'Expand map');
      btn.innerHTML = S.expanded ? '✕ Close' : EXPAND_HTML;
    }
    setTimeout(() => { try { S.map.invalidateSize(); if (S.route.wps.length >= 2) fitRoute(); } catch (_) {} }, 60);
  }

  /* ---------- binding ---------- */
  function snap() { return JSON.parse(JSON.stringify({ wps: S.route.wps, legAlts: S.route.legAlts, alt: S.route.alt })); }
  function pushUndo() { S.undo.push(snap()); if (S.undo.length > 50) S.undo.shift(); }
  function undo() {
    const u = S.undo.pop(); if (!u) return;
    S.route.wps = u.wps; S.route.legAlts = u.legAlts; S.route.alt = u.alt;
    hideUndoBar(); changed({ altChanged: true });
  }
  function showUndoBar(msg) {
    const b = document.getElementById('rc-undobar'), m = document.getElementById('rc-undomsg');
    if (!b) return; if (m) m.textContent = msg; b.hidden = false;
    clearTimeout(S._undoT); S._undoT = setTimeout(hideUndoBar, 6000);
  }
  function hideUndoBar() { const b = document.getElementById('rc-undobar'); if (b) b.hidden = true; }
  function addWp(p) { pushUndo(); S.route.wps.push(p); changed(); }
  function insertWp(i, p) {
    pushUndo();
    S.route.wps.splice(i, 0, p);
    /* the new point splits leg i-1: both halves keep that leg's altitude */
    const a = C().legAlt(S.route, i - 1);
    if (S.route.legAlts.length >= i) S.route.legAlts.splice(i - 1, 0, S.route.legAlts[i - 1]);
    if (S.route.legAlts[i - 1] == null && a !== S.route.alt) S.route.legAlts[i - 1] = a;
    changed();
  }
  function moveWp(i, ll) {
    pushUndo();
    S.route.wps[i] = { lat: Math.round(ll.lat * 1e5) / 1e5, lon: Math.round(ll.lng * 1e5) / 1e5, name: 'Turning point', short: 'turning point', icao: '' };
    changed();
  }
  function removeWp(i, viaHold) {
    if (!(i >= 0 && i < S.route.wps.length)) return;
    pushUndo();
    const nm = S.route.wps[i].name || 'Point';
    S.route.wps.splice(i, 1);
    S.route.legAlts.splice(Math.max(0, i - 1), 1);
    if (S.map) S.map.closePopup();
    changed();
    showUndoBar((nm === 'Turning point' ? 'Turning point' : nm) + ' removed');
  }
  function fitRoute() {
    if (!S || !S.map) return;
    const w = S.route.wps;
    if (w.length >= 2) S.map.fitBounds(L.latLngBounds(w.map(p => [p.lat, p.lon])), (S.map.getSize().y < 420 && !S.expanded) ? { paddingTopLeft: [16, 52], paddingBottomRight: [16, 44], animate: false, maxZoom: 11 } : { paddingTopLeft: [34, S.expanded ? 150 : 78], paddingBottomRight: [34, S.expanded ? 140 : 70], animate: false, maxZoom: 11 });
    else if (w.length === 1) S.map.setView([w[0].lat, w[0].lon], 9, { animate: false });
    else S.map.fitBounds(UK_FIT, { animate: false });
  }
  function setAddMode(on) {
    S.addMode = !!on;
    const b = document.getElementById('rc-mode');
    if (b) { b.classList.toggle('on', S.addMode); b.setAttribute('aria-pressed', S.addMode ? 'true' : 'false'); b.textContent = S.addMode ? '＋ Tap adds point' : 'ⓘ Tap shows info'; }
    drawAirspace(); drawRoute();
  }
  function bind() {
    document.querySelectorAll('[data-rc-tab]').forEach(b => b.addEventListener('click', () => setTab(b.getAttribute('data-rc-tab'))));
    const q = document.getElementById('rc-q'), sug = document.getElementById('rc-suggest');
    const paint = () => {
      const res = searchAirfields(q.value);
      if (!res.length) { sug.hidden = true; sug.innerHTML = ''; return; }
      sug.innerHTML = res.map((r, i) => `<button type="button" class="rc-sug" role="option" data-i="${i}"><b>${esc(r.name)}</b> <span>${esc(r.icao || '')}</span><small>${esc(r.src)}</small></button>`).join('');
      sug.hidden = false;
      sug.querySelectorAll('.rc-sug').forEach(btn => btn.addEventListener('click', () => {
        const r = res[Number(btn.getAttribute('data-i'))];
        const full = r.src === 'UK AIP' ? afByIcao(r.icao) : null;
        addWp(full || { lat: r.lat, lon: r.lon, name: r.name, short: shortName(r.name), icao: r.icao || '', src: 'openAIP' });
        q.value = ''; sug.hidden = true; sug.innerHTML = '';
        fitRoute();
      }));
    };
    if (q) { q.addEventListener('input', paint); q.addEventListener('focus', paint); }
    const root = document.getElementById('rc');
    if (root) root.addEventListener('click', ev => {
      const del = ev.target.closest('[data-rc-del]');
      if (del && !del.closest('.leaflet-popup')) { ev.preventDefault(); removeWp(Number(del.getAttribute('data-rc-del'))); return; }
      const la = ev.target.closest('[data-rc-legalt]');
      if (la) {
        const i = Number(la.getAttribute('data-rc-legalt')), d = Number(la.getAttribute('data-d'));
        S.route.legAlts[i] = Math.max(500, Math.min(9500, C().legAlt(S.route, i) + d));
        changed({ altChanged: true });
        return;
      }
      const sk = ev.target.closest('[data-rc-seek]');
      if (sk) { simPause(); simSeek(Number(sk.getAttribute('data-rc-seek')) + 0.01); }
    });
    S._docClick = ev => { if (sug && !ev.target.closest('.rc-search')) sug.hidden = true; };
    document.addEventListener('click', S._docClick);
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('rc-undo', undo);
    on('rc-undo2', ev => { ev.stopPropagation(); undo(); });
    on('rc-reverse', () => { pushUndo(); S.route.wps.reverse(); S.route.legAlts.reverse(); changed(); });
    on('rc-clear', () => { pushUndo(); S.route.wps = []; S.route.legAlts = []; changed(); if (S.undo.length) showUndoBar('Route cleared'); });
    on('rc-sample', () => {
      S.route = { wps: [afByIcao('EGTB'), afByIcao('EGKA')].filter(Boolean), alt: 2000, legAlts: [], tas: S.route.tas || DEF_TAS, wind: S.route.wind || cleanWind(null) };
      changed({ altChanged: true }); fitRoute();
    });
    const setAlt = (v) => { pushUndo(); S.route.alt = Math.max(500, Math.min(6000, Math.round(v / 100) * 100)); S.route.legAlts = []; changed({ altChanged: true }); renderKey(); };
    document.querySelectorAll('[data-rc-alt]').forEach(b => b.addEventListener('click', () => setAlt(S.route.alt + Number(b.getAttribute('data-rc-alt')))));
    const ar = document.getElementById('rc-alt-r');
    if (ar) {
      ar.addEventListener('input', () => { const v = document.getElementById('rc-alt-v'); if (v) v.textContent = fmtFt(Number(ar.value)); });
      ar.addEventListener('change', () => setAlt(Number(ar.value)));
    }
    /* airspeed and wind */
    const syncWindUi = () => {
      const t = document.getElementById('rc-tas'), d = document.getElementById('rc-wdir'), k = document.getElementById('rc-wkt');
      if (t) t.value = S.route.tas; if (d) d.value = S.route.wind.dir; if (k) k.value = S.route.wind.kt;
      document.querySelectorAll('[data-rc-wref]').forEach(b => { const on_ = b.getAttribute('data-rc-wref') === S.route.wind.ref; b.classList.toggle('on', on_); b.setAttribute('aria-checked', on_ ? 'true' : 'false'); });
    };
    S._syncWindUi = syncWindUi;
    syncWindUi();
    const windChange = () => {
      const t = Number(document.getElementById('rc-tas').value);
      S.route.tas = t >= 30 && t <= 200 ? Math.round(t) : (S.route.tas || DEF_TAS);
      S.route.wind = cleanWind({ dir: document.getElementById('rc-wdir').value, kt: document.getElementById('rc-wkt').value, ref: S.route.wind.ref });
      syncWindUi(); changed();
    };
    ['rc-tas', 'rc-wdir', 'rc-wkt'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('change', windChange); });
    document.querySelectorAll('[data-rc-wref]').forEach(b => b.addEventListener('click', () => { S.route.wind.ref = b.getAttribute('data-rc-wref'); syncWindUi(); changed(); }));
    on('rc-expand', ev => { ev.preventDefault(); ev.stopPropagation(); setExpanded(!S.expanded); });
    on('rc-mode', ev => { ev.stopPropagation(); setAddMode(!S.addMode); });
    on('rc-keybtn', ev => {
      ev.stopPropagation();
      const k = document.getElementById('rc-key'); k.hidden = !k.hidden;
      ev.currentTarget.setAttribute('aria-expanded', k.hidden ? 'false' : 'true');
    });
    on('rc-play', () => { S.sim.playing ? simPause() : simPlay(); });
    const sc = document.getElementById('rc-scrub');
    if (sc) {
      sc.addEventListener('input', () => { S.sim.dragging = true; simPause(); simSeek(Number(sc.value) / 1000 * S.sim.total); });
      sc.addEventListener('change', () => { S.sim.dragging = false; });
    }
    document.querySelectorAll('[data-rc-speed]').forEach(b => b.addEventListener('click', () => {
      S.sim.speed = Number(b.getAttribute('data-rc-speed'));
      document.querySelectorAll('[data-rc-speed]').forEach(x => x.classList.toggle('on', x === b));
    }));
    const radio = document.getElementById('rc-radio');
    if (radio) radio.addEventListener('change', ev => {
      if (ev.target.id !== 'rc-cs') return;
      const v = String(ev.target.value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) || 'G-XXXX';
      try { localStorage.setItem(CS_KEY, v); } catch (_) {}
      analyseNow(); S.sim.lastCall = -2; simUpdate(true);
    });
    S._onKey = ev => { if (ev.key === 'Escape' && S.expanded) setExpanded(false); };
    document.addEventListener('keydown', S._onKey);
  }

  async function mount() {
    const root = document.getElementById('rc');
    if (!root) return;
    S = { tab: 'caa', route: readRoute(), undo: [], dragging: false, addMode: true, expanded: false, data: null, notamData: null, analysis: null, notams: null, calls: [],
      sim: { s: 0, total: 0, speed: 60, playing: false, lastCall: -2 } };
    const mine = S;
    bind();
    renderPlan();
    renderAnalysis();
    const msg = document.getElementById('rc-mapmsg');
    try {
      await loadLeaflet();
      if (S !== mine) return;
      const map = S.map = L.map('rc-map', { zoomControl: false, attributionControl: true, minZoom: 5, maxZoom: 15, zoomSnap: 0.25 });
      L.control.zoom({ position: 'bottomright' }).addTo(map);
      S.canvas = L.canvas({ padding: 0.3 });
      S.svg = L.svg({ padding: 0.3 });
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      map.createPane('rc-labels'); map.getPane('rc-labels').style.zIndex = 350; map.getPane('rc-labels').style.pointerEvents = 'none';
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      const AIR = ' · Airspace: <a href="https://www.openaip.net" target="_blank" rel="noopener">openAIP</a> (CC BY-NC 4.0), ASSelect (UK AIP)';
      S.tiles = {
        topo: L.tileLayer(ESRI + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, className: 'rc-tiles-caa', attribution: '© Esri, © OpenStreetMap contributors' + AIR }),
        sat: L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' + AIR }),
        satLabels: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'rc-labels', maxZoom: 19 }),
        gray: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: '© Esri, © OpenStreetMap contributors' + AIR }),
        grayLabels: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'rc-labels', maxZoom: 16 })
      };
      applyBase();
      fitRoute();
      map.on('click', ev => {
        if (!S || !S.addMode || S.dragging || Date.now() < (S.quietUntil || 0)) return;
        addWp({ lat: Math.round(ev.latlng.lat * 1e5) / 1e5, lon: Math.round(ev.latlng.lng * 1e5) / 1e5, name: 'Turning point', short: 'turning point', icao: '' });
      });
      map.on('moveend zoomend', () => drawPoints());
      map.on('zoomend', () => { if (S && !S.dragging) drawRoute(); });
      map.on('popupopen', ev => {
        const el = ev.popup.getElement(); const b = el && el.querySelector('[data-rc-del]');
        if (b) b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); removeWp(Number(b.getAttribute('data-rc-del'))); });
      });
      S._onResize = () => { try { map.invalidateSize(); } catch (_) {} };
      window.addEventListener('resize', S._onResize);
      setTimeout(() => { try { map.invalidateSize(); } catch (_) {} }, 80);
    } catch (e) {
      if (msg) { msg.hidden = false; msg.textContent = 'The map could not be loaded. Check your connection.'; }
      return;
    }
    try {
      S.data = await loadData();
      if (S !== mine) return;
      if (msg) msg.hidden = true;
      renderStamp();
    } catch (e) {
      if (msg) { msg.hidden = false; msg.textContent = 'The airspace data could not be loaded.'; }
      return;
    }
    analyseNow();
    renderPlan(); renderAnalysis(); renderKey();
    drawAirspace(); drawPoints(); drawRoute();
    try {
      S.notamData = await loadNotams();
      if (S !== mine) return;
      changed();
    } catch (_) { renderAnalysis(); }
  }
  const fmtDate = (iso) => { const d = new Date(iso + 'T12:00:00Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  /* Data date and disclaimer, shown on the map itself so it is on every tab, in full screen too. */
  function renderStamp() {
    const el = document.getElementById('rc-stamp'), m = S && S.data && S.data.meta;
    if (!el || !m) return;
    el.innerHTML = `<b>Not for primary navigation</b><br>AIRAC ${esc(m.airacCycle || '')} · ${esc(fmtDate(m.airacEffective))} · data ${esc(fmtDate(m.openaipExport))}`;
    el.title = `UK AIP AIRAC cycle ${m.airacCycle} in force from ${fmtDate(m.airacEffective)}. ATZs from the UK AIP; other airspace from openAIP data of ${fmtDate(m.openaipExport)}. Magnetic variation: WMM2025.`;
  }
  function unmount() {
    const s = S; S = null;
    if (!s) return;
    try { if (s.sim.raf) cancelAnimationFrame(s.sim.raf); } catch (_) {}
    try { if (s._docClick) document.removeEventListener('click', s._docClick); } catch (_) {}
    try { if (s._onKey) document.removeEventListener('keydown', s._onKey); } catch (_) {}
    try { if (s._onResize) window.removeEventListener('resize', s._onResize); } catch (_) {}
    try { document.documentElement.classList.remove('rc-map-open'); } catch (_) {}
    try { if (s.map) s.map.remove(); } catch (_) {}
  }

  return { view, mount, unmount, _t: { get S() { return S; }, setTab, simSeek, simPlay, simPause, fitRoute, searchAirfields, styleFor, relevantSimple, setExpanded } };
})();
window.RouteChartUI = RouteChartUI;
