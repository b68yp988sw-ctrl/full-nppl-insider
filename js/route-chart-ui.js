/* UK route chart (v52, 4 Dec 2026): four views of one planned route.
 *   1:500,000 chart - our own vector chart in the manner of the UK 1:500,000 chart (terrain tints, towns, roads, railways,
 *                     graticule, banded airspace, boxed class labels), drawn by js/chart500.js from open data
 *   Satellite  - the same overlays on Esri World Imagery, high contrast
 *   Simple     - clean electronic-flight-bag look: pale base, pink control zones, magenta route, profile strip;
 *                only the airspace that matters at your altitude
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
    { id: 'caa', t: '1:500,000 chart' },
    { id: 'sat', t: 'Satellite' },
    { id: 'simple', t: 'Simple' },
    { id: 'sim', t: 'Radio sim' },
    { id: 'script', t: 'Radio script' }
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
    dataP = loadScript('data/uk-chart-data.js', () => !!window.UK_CHART)
      .then(() => loadScript('data/uk-runways.js', () => !!window.UK_RUNWAYS).catch(() => null)) /* runway layouts: optional */
      .then(() => loadScript('data/uk-circuits.js', () => !!window.UK_CIRCUITS).catch(() => null)) /* published circuit direction per runway: optional */
      .then(() => loadScript('data/uk-aerodromes.js', () => !!window.UK_AERODROMES).catch(() => null)) /* taxiways, aprons, buildings (OpenStreetMap): optional */
      .then(() => loadScript('data/uk-windsocks.js', () => !!window.UK_WINDSOCKS).catch(() => null)) /* windsock positions (OpenStreetMap nodes only): optional */
      .then(() => loadScript('data/uk-airstrips.js', () => !!window.UK_AIRSTRIPS).catch(() => null)) /* farm strips / microlight sites only in OpenStreetMap: optional */
      .then(() => { mergeAirstrips(); return window.UK_CHART; }).catch(e => { dataP = null; throw e; });
    return dataP;
  }
  /* v66: add the OpenStreetMap-only strips (data/uk-airstrips.js) to the chart's aerodrome list once, and their runway lines
     to the runway layouts. Rows keep the UK_CHART.apt layout; row[8] = { s: 'osm', id, f?, sf?, rw? } marks them. */
  function mergeAirstrips() {
    const U = window.UK_CHART, X = window.UK_AIRSTRIPS;
    if (!U || !X || U._airstrips) return;
    U._airstrips = true;
    (X.apt || []).forEach(r => U.apt.push(r));
    const R = window.UK_RUNWAYS;
    if (R && R.ad && X.rw) Object.keys(X.rw).forEach(k => { if (!R.ad[k]) R.ad[k] = X.rw[k]; });
  }
  const isOsmApt = a => !!(a && a[8] && a[8].s === 'osm');
  const OSM_AD_NOTE = 'openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield';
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
      if (o && Array.isArray(o.wps)) return { wps: o.wps.filter(p => isFinite(p.lat) && isFinite(p.lon)).map(p => cleanTp(Object.assign({}, p, { stop: !!p.stop }))), alt: Number(o.alt) || 2000, legAlts: Array.isArray(o.legAlts) ? o.legAlts : [],
        tas: Number(o.tas) > 0 ? Number(o.tas) : DEF_TAS, wind: cleanWind(o.wind), fuelLph: Number(o.fuelLph) > 0 ? Number(o.fuelLph) : (window.RouteChartCore && RouteChartCore.DEF_FUEL_LPH) || 15 };
    } catch (_) {}
    const b = afByIcao('EGTB');
    return { wps: b ? [b] : [], alt: 2000, legAlts: [], tas: DEF_TAS, wind: cleanWind(null), fuelLph: (window.RouteChartCore && RouteChartCore.DEF_FUEL_LPH) || 15 };
  }
  /* v74: Plan a Flight starts with no route each time the app is launched (nothing stored is restored by itself). Altitude, true
     airspeed (TAS), wind and fuel settings are kept; the route itself can be brought back by tapping a recent route. */
  let flySession = null; /* v74: the route planned in Plan a Flight during this app session (memory only, gone when the app is closed) */
  function flyStartRoute(fly) {
    const r = readRoute();
    if (fly) {
      r.wps = flySession ? flySession.wps.map(p => cleanTp(Object.assign({}, p))) : [];
      r.legAlts = flySession ? flySession.legAlts.slice() : [];
    }
    return r;
  }
  function flyStartPending(fly) { return !!(fly && flySession && flySession.pendingArr); }
  function cleanWind(w) {
    w = w || {};
    const dir = Number(w.dir), kt = Number(w.kt);
    return { dir: isFinite(dir) ? ((Math.round(dir) % 360) + 360) % 360 : 0, kt: isFinite(kt) && kt > 0 ? Math.min(99, Math.round(kt)) : 0, ref: w.ref === 'M' ? 'M' : 'T' };
  }
  /* a point plotted on the map has no name: it is shown as its number only (no "Turning point" text, no coordinates) */
  function cleanTp(p) {
    if (p && !p.icao && !p.stop && (p.tp || p.name === 'Turning point' || p.short === 'turning point' || (!p.name && !p.src))) return Object.assign(p, { name: '', short: '', tp: true });
    return p;
  }
  function saveRoute() {
    if (!S) return;
    /* v74: Plan a Flight opens with no route; until the pilot plots one, the route stored by the UK route chart is left as it was */
    if (S.fly && !S.routeDirty && !(S.route.wps && S.route.wps.length)) return;
    try { localStorage.setItem(KEY, JSON.stringify({ wps: S.route.wps.map(p => ({ lat: p.lat, lon: p.lon, name: p.name, short: p.short, icao: p.icao || '', src: p.src || '', stop: !!p.stop, tp: !!p.tp })), alt: S.route.alt, legAlts: S.route.legAlts, tas: S.route.tas, wind: S.route.wind, fuelLph: S.route.fuelLph })); } catch (_) {}
  }
  function callsign() { try { return (localStorage.getItem(CS_KEY) || 'G-XXXX').toUpperCase(); } catch (_) { return 'G-XXXX'; } }

  /* ---------- airfields ---------- */
  function aipList() { return (typeof WX_AIRFIELDS !== 'undefined' && WX_AIRFIELDS) || window.WX_AIRFIELDS || []; }
  function detail() { return (typeof AIRFIELD_DETAIL !== 'undefined' && AIRFIELD_DETAIL) || null; }
  function shortName(n) { return String(n || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+Airport$/i, '').trim(); }
  function airfieldLabel(n) {
    n = String(n || '').trim();
    if (/^Wycombe Air Park(\/Booker|\s*\(Booker\))?$/i.test(n) || /^Wycombe$/i.test(n)) return 'Wycombe Air Park (Booker)';
    return n;
  }
  function afByIcao(icao) {
    if (!icao) return null;
    const d = detail(), dd = d && d[icao];
    const r = aipList().find(x => x[0] === icao);
    if (r || dd) {
      const name = (dd && dd.name) || r[1];
      const shown = airfieldLabel(name);
      return { lat: dd ? dd.lat : r[3], lon: dd ? dd.lon : r[4], name: shown, short: shown, icao, src: 'UK AIP' };
    }
    const U = window.UK_CHART;
    const a = U && U.apt && U.apt.find(x => x[0] === icao);
    if (!a) return null;
    const shown = airfieldLabel(a[1]);
    if (isOsmApt(a)) return Object.assign({ lat: a[2], lon: a[3], name: shown, short: shown, icao, src: 'OpenStreetMap' }, a[8].f ? { osmF: a[8].f } : {});
    return { lat: a[2], lon: a[3], name: shown, short: shown, icao, src: 'openAIP' };
  }
  function searchAirfields(q) {
    q = String(q || '').trim().toLowerCase();
    if (q.length < 2) return [];
    const out = [], seen = new Set(), seenV = new Set();
    const score = (icao, name, other) => {
      const n = (name + ' ' + (other || '')).toLowerCase();
      if (icao && icao.toLowerCase() === q) return 0;
      if (icao && icao.toLowerCase().startsWith(q)) return 1;
      if (n.startsWith(q)) return 2;
      if (n.includes(' ' + q) || n.includes('(' + q) || n.includes('/' + q)) return 3;
      if (n.includes(q)) return 4;
      return -1;
    };
    aipList().forEach(r => {
      const sc = score(r[0], r[1], r[2]);
      if (sc >= 0) { out.push({ sc, icao: r[0], name: r[1], short: shortName(r[1]), lat: r[3], lon: r[4], src: 'UK AIP' }); seen.add(r[0]); }
    });
    const U = window.UK_CHART;
    if (U && U.apt) U.apt.forEach(a => {
      if (a[0] && seen.has(a[0])) return;
      const sc = score(a[0] || '', a[1], '');
      if (sc >= 0) {
        const osm = isOsmApt(a);
        out.push(Object.assign({ sc: sc + (osm ? 0.7 : 0.5), icao: a[0] || '', name: a[1], short: shortName(a[1]), lat: a[2], lon: a[3], src: osm ? 'OpenStreetMap' : 'openAIP' }, osm && a[8].f ? { osmF: a[8].f } : {}));
        if (a[0]) seen.add(a[0]);
      }
    });
    const vrps = (U && U.vrp) || (S && S.data && S.data.vrp) || [];
    vrps.forEach(v => {
      const key = (v[0] || '') + '@' + v[1] + ',' + v[2];
      if (seenV.has(key)) return;
      const sc = score('', v[0], '');
      if (sc >= 0) { out.push({ sc: sc + 1, icao: '', name: v[0], short: v[0], lat: v[1], lon: v[2], src: 'Visual reporting point' }); seenV.add(key); }
    });
    out.sort((a, b) => a.sc - b.sc || a.name.localeCompare(b.name));
    return out.slice(0, 10);
  }
  function wpFromHit(r) {
    if (r.src === 'UK AIP' && r.icao) {
      const full = afByIcao(r.icao);
      if (full) return full;
    }
    return Object.assign({ lat: r.lat, lon: r.lon, name: r.name, short: r.short || shortName(r.name), icao: r.icao || '', src: r.src || '' }, r.osmF ? { osmF: r.osmF } : {});
  }
  function niceName(p) { return (p && (airfieldLabel(p.name) || p.short || p.icao)) || 'point'; }
  /* what a point is called on screen: its name, or "Point N" for a point plotted on the map */
  function ptLabel(p, i, w) { return (p && p.name && p.name !== 'Turning point') ? p.name : ('Point ' + (w ? wpTag(i, w) : i)); }
  function wpTag(i, w) {
    if (!w || !w.length) return String(i);
    if (i === 0) return 'A';
    if (i === w.length - 1) return 'B';
    if (w[i] && w[i].stop) return 'S' + (w.slice(1, i).filter(p => p.stop).length + 1);
    return String(i);
  }

  /* ---------- view ---------- */
  function tabIcon(id) {
    const P = {
      caa: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
      sat: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z"/>',
      simple: '<path d="M4 19 10 7l4 7 2-3 4 8z"/>',
      sim: '<path d="M21 15.5v-2l-7.5-4.7V3.8a1.5 1.5 0 0 0-3 0v5L3 13.5v2l7.5-2.4v5.1l-2 1.5V21l3.5-1 3.5 1v-1.3l-2-1.5v-5.1z"/>',
      script: '<path d="M6 3.5h9l3.5 3.5v13.5H6z"/><path d="M9 10h6.5M9 13.5h6.5M9 17h4"/>'
    };
    return `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="rc-tab-ic">${P[id]}</svg>`;
  }
  const UNDO_HTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M5.5 3 2.5 6l3 3"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M2.8 6h6.7a4 4 0 0 1 0 8H7"/></svg>Undo';
  const EXPAND_HTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 3h4v1.6H4.6V7H3V3zm6 0h4v4h-1.6V4.6H9V3zM3 9h1.6v2.4H7V13H3V9zm8.4 0H13v4H9v-1.6h2.4V9z"/></svg> Expand';
  /* v72: opt.fly = "Plan a Flight": the same chart and route editor with the GPS moving map, live traffic,
     favourites and recent routes (js/fly-nav.js), and no radio simulator or script. */
  function view(ctx, opt) {
    const fly = !!(opt && opt.fly) && typeof window.FlyNav !== 'undefined';
    const TB = fly ? TABS.filter(t => t.id === 'caa' || t.id === 'sat' || t.id === 'simple') : TABS;
    if (fly) return viewFly(ctx, TB);
    ctx.setNav('home');
    ctx.titleEl.textContent = fly ? 'Plan a Flight' : 'UK route chart';
    ctx.btnBack.hidden = false;
    return `<div class="rc${fly ? ' rc-fly' : ''}" id="rc"${fly ? ' data-fly="1"' : ''}>
      <div class="rc-safety" role="note"><b>Not for primary navigation:</b> use the current official Civil Aviation Authority (CAA) chart and Notices to Airmen (NOTAMs). Training aid only.</div>
      <div class="rc-tabs" role="tablist" aria-label="Chart views">
        ${TB.map((t, i) => `<button type="button" role="tab" class="rc-tab${i === 0 ? ' on' : ''}" data-rc-tab="${t.id}" aria-selected="${i === 0}">${tabIcon(t.id)}<span>${t.t}</span></button>`).join('')}
      </div>
      <div class="rc-stage" id="rc-stage">
        <div class="rc-mapwrap" id="rc-mapwrap">
          <div id="rc-map" class="rc-map rc-t-caa" aria-label="UK route chart"></div>
          <div id="rc-mapmsg" class="rc-mapmsg">Loading the chart…</div>
          <div id="rc-stamp" class="rc-stamp" role="note"><b>Not for primary navigation</b> · use the current official CAA chart and NOTAMs</div>
          <button type="button" class="rc-fab rc-expand" id="rc-expand" aria-expanded="false" aria-label="Expand map">${EXPAND_HTML}</button>
          <div class="rc-fsbar" id="rc-fsbar" role="tablist" aria-label="Chart views (full screen)">
            ${TB.map((t, i) => `<button type="button" role="tab" class="rc-fstab${i === 0 ? ' on' : ''}" data-rc-tab="${t.id}" aria-selected="${i === 0}">${tabIcon(t.id)}<span>${t.t}</span></button>`).join('')}
          </div>
          <div class="rc-fscluster" id="rc-fscluster">
          <div class="rc-fsalt" id="rc-fsalt" aria-label="Cruise altitude">
            <button type="button" class="rc-fsstep" data-rc-alt="-500" aria-label="500 feet lower">−</button>
            <output id="rc-fs-alt-v" class="rc-fsalt-v">2,000 ft</output>
            <button type="button" class="rc-fsstep" data-rc-alt="500" aria-label="500 feet higher">+</button>
          </div>
          </div>
          <div class="rc-moderow" id="rc-moderow">
          <button type="button" class="rc-fab rc-mode on" id="rc-mode" aria-pressed="true" title="When on, tapping the map adds a point">＋ Tap adds point</button>
          <button type="button" class="rc-fab rc-fsclear" id="rc-fsclear" hidden aria-label="Clear the route"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M1.5 11.5h5l2.2-4.2"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M9.2 4.2 14.3 9.3M14.3 4.2 9.2 9.3"/></svg>Clear</button>
          <button type="button" class="rc-fab rc-fsundo" id="rc-fsundo" hidden aria-label="Undo the last change">${UNDO_HTML}</button>
          </div>
          <button type="button" class="rc-fab rc-keybtn" id="rc-keybtn" aria-expanded="false">Key</button>
          <button type="button" class="rc-fab rc-circbtn" id="rc-circbtn" hidden aria-pressed="false" title="Show or hide the aerodrome circuits (UK AIP direction and height, illustrative shape)">Circuits</button>
          <div class="rc-key" id="rc-key" hidden></div>
          <div class="rc-toast" id="rc-toast" hidden role="alert"></div>
          <div class="rc-nmpill" id="rc-nmpill" hidden></div>
          <div class="rc-mprof" id="rc-mprof" hidden></div>
          <div class="rc-simbadge" id="rc-simbadge" aria-hidden="true">SIMULATOR</div>
          <button type="button" class="rc-simfab" id="rc-simfab" aria-label="Play the simulated flight">▶ Play flight</button>
        </div>
        <div class="rc-sim" id="rc-sim" hidden>
          <div class="rc-simbar">
            <div class="rc-simbtns">
              <button type="button" class="rc-play" id="rc-play" aria-label="Play">▶ Play</button>
              <button type="button" class="rc-simnav" id="rc-prevcall" aria-label="Go back to the previous radio call" disabled>⏮ Previous call</button>
              <button type="button" class="rc-simnav rc-simnext" id="rc-nextcall" aria-label="Skip to the next radio call" disabled>Skip to next call ⏭</button>
            </div>
            <input type="range" id="rc-scrub" class="rc-scrub" min="0" max="1000" value="0" aria-label="Position along the route">
            <div class="rc-simopts">
              <div class="rc-speed" role="group" aria-label="Simulation speed">
                <button type="button" class="rc-chip" data-rc-speed="30">×30</button>
                <button type="button" class="rc-chip on" data-rc-speed="60">×60</button>
                <button type="button" class="rc-chip" data-rc-speed="180">×180</button>
              </div>
              <button type="button" class="rc-chip rc-speak on" id="rc-speak" aria-pressed="true" title="The simulated radio calls are spoken aloud: a male voice for you, the pilot, and a female voice for the controller. Tap to mute.">🔊 Sound on</button>
            </div>
            <div class="rc-joinrow" id="rc-joinrow" hidden></div>
            <details class="rc-voiceset" id="rc-voiceset"><summary>🎙 Voices</summary><div class="rc-voiceset-b" id="rc-voiceset-b"></div></details>
          </div>
          <p class="rc-simstat" id="rc-simstat"></p>
          <section class="rc-radio" id="rc-radio" aria-live="polite"></section>
        </div>
        <section class="rc-script" id="rc-script" hidden aria-label="Radio script: every call on your route"></section>
      </div>
      <section class="rc-card rc-plan" aria-label="Your route">
        <h3 class="rc-h">${fly ? 'Where are you flying?' : 'Your route'}</h3>
        <div class="rc-ends">
          <div class="rc-search" data-rc-end="dep">
            <label for="rc-q-dep">${fly ? 'From <button type="button" class="fn-star" data-fn-star="dep" aria-pressed="false" aria-label="Save as a favourite">☆</button>' : 'Departing from'}</label>
            <input type="search" id="rc-q-dep" class="rc-q" placeholder="e.g. Booker" autocomplete="off" spellcheck="false" aria-label="Departing from: search an airfield or visual reporting point (VRP) by name or International Civil Aviation Organization (ICAO) code, for example Booker or EGTB" aria-controls="rc-suggest-dep">
            <div id="rc-suggest-dep" class="rc-suggest" role="listbox" hidden></div>
          </div>
          <button type="button" class="rc-addstop" id="rc-addstop" disabled aria-label="Add a stop-off between departure and arrival"><span class="rc-add-plus" aria-hidden="true">+</span><span class="rc-add-lab">Stop-off</span></button>
          <div class="rc-search" data-rc-end="arr">
            <label for="rc-q-arr">${fly ? 'To <button type="button" class="fn-star" data-fn-star="arr" aria-pressed="false" aria-label="Save as a favourite">☆</button>' : 'Arriving at'}</label>
            <input type="search" id="rc-q-arr" class="rc-q" placeholder="e.g. Shoreham" autocomplete="off" spellcheck="false" aria-label="Arriving at: search an airfield or visual reporting point (VRP) by name or International Civil Aviation Organization (ICAO) code, for example Shoreham or EGKA" aria-controls="rc-suggest-arr">
            <div id="rc-suggest-arr" class="rc-suggest" role="listbox" hidden></div>
          </div>
          ${fly ? '<button type="button" class="fn-mypos fn-mypos-row" id="fn-mypos" aria-label="Use my GPS position as From">◎ Start From my GPS position</button>' : ''}
          <div id="rc-stops" class="rc-stops"></div>
          <div class="rc-search" id="rc-stop-search" hidden data-rc-end="stop">
            <label for="rc-q-stop">Stop-off</label>
            <input type="search" id="rc-q-stop" class="rc-q" placeholder="e.g. Popham or EGHP" autocomplete="off" spellcheck="false" aria-label="Stop-off: search an airfield to land at on the way" aria-controls="rc-suggest-stop">
            <div id="rc-suggest-stop" class="rc-suggest" role="listbox" hidden></div>
          </div>
          ${fly ? `<div class="rc-search fn-via" data-rc-end="via">
            <label for="rc-q-via">Add a waypoint <small>(flown over, not landed at; or tap the map)</small></label>
            <input type="search" id="rc-q-via" class="rc-q" placeholder="e.g. Lasham or a VRP" autocomplete="off" spellcheck="false" aria-label="Add a waypoint: search an airfield or visual reporting point (VRP) to fly over on the way" aria-controls="rc-suggest-via">
            <div id="rc-suggest-via" class="rc-suggest" role="listbox" hidden></div>
          </div>` : ''}
        </div>
        <ol class="rc-wps" id="rc-wps"></ol>
        <div class="rc-btnrow">
          <button type="button" class="rc-btn" id="rc-undo">Undo</button>
          <button type="button" class="rc-btn" id="rc-reverse">Reverse</button>
          <button type="button" class="rc-btn" id="rc-clear">Clear</button>
        </div>
        ${fly ? '<details class="fn-more"><summary>Altitude, wind, nav log and route check</summary>' : ''}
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
            <label>Fuel burn<span><input type="number" id="rc-fuel" inputmode="decimal" min="1" max="80" step="0.5" value="15"> L/h</span></label>
          </div>
          <div class="rc-wref" role="radiogroup" aria-label="Where the wind direction came from">
            <button type="button" class="rc-chip on" data-rc-wref="T" role="radio" aria-checked="true">Forecast or METAR: degrees true (°T)</button>
            <button type="button" class="rc-chip" data-rc-wref="M" role="radio" aria-checked="false">ATIS or tower: degrees magnetic (°M)</button>
          </div>
        </div>
        <div id="rc-summary" class="rc-summary"></div>
        <div class="rc-profile-wrap"><p class="rc-sub">Altitude profile: your altitude against the airspace you fly under or through</p><div id="rc-profile" class="rc-profile"></div></div>
        ${fly ? '<section class="rc-analysis fn-analysis" id="rc-analysis" aria-label="Route check"></section></details>' : ''}
      </section>
      ${fly ? '' : '<section class="rc-card rc-analysis" id="rc-analysis" aria-label="Route check"></section>'}
      <section class="card ht-row-card rc-learn" aria-label="Help and chart lessons">
        <button type="button" class="ht-row" data-go="help-terms">
          <span class="ht-row-t"><b>Help &amp; terms</b><small>Sources, credits and the full disclaimer</small></span>
          <span class="ht-row-go" aria-hidden="true">&rsaquo;</span>
        </button>
        <button type="button" class="ht-row ht-row-2" data-go="chart">
          <span class="ht-row-t"><b>Chart legend lessons and quiz</b><small>Legend trainer: airspace, symbols and what they mean in a microlight</small></span>
          <span class="ht-row-go" aria-hidden="true">&rsaquo;</span>
        </button>
      </section>
    </div>`;
  }

  /* v73 Plan a Flight, full screen like Apple Maps: the map fills the screen; floating buttons top right (layers, Key,
     Circuits, follow me, north up, traffic); a draggable bottom sheet with "Where to?", From, waypoints, the route card
     with Go, favourites and recent routes; navigation banner and bar while flying (js/fly-nav.js). */
  const LAYERS_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M12 3 2.5 8 12 13l9.5-5z"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="m2.5 12.5 9.5 5 9.5-5M2.5 16.5l9.5 5 9.5-5"/></svg>';
  const KEY_ICON = '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1.4" fill="currentColor"/><circle cx="4" cy="12" r="1.4" fill="currentColor"/><circle cx="4" cy="18" r="1.4" fill="currentColor"/></svg>';
  function viewFly(ctx, TB) {
    ctx.titleEl.textContent = 'Plan a Flight';
    ctx.btnBack.hidden = true;
    const F = window.FlyNav;
    return `<div class="rc fp" id="rc" data-fly="1">
      <div class="rc-stage fp-stage" id="rc-stage">
        <div class="rc-mapwrap fp-mapwrap" id="rc-mapwrap">
          <div id="rc-map" class="rc-map rc-t-simple" aria-label="Plan a Flight map"></div>
          <div id="rc-mapmsg" class="rc-mapmsg">Loading the chart…</div>
          <div id="rc-toast" class="rc-toast" hidden role="alert"></div>
          <div class="rc-nmpill" id="rc-nmpill" hidden></div>
          <div class="rc-mprof" id="rc-mprof" hidden></div>
        </div>
        <button type="button" class="fp-back" data-go="home" aria-label="Back to Home"><span aria-hidden="true">‹</span></button>
        <div id="rc-stamp" class="rc-stamp fp-stamp" role="note"><b>Not for primary navigation</b></div>
        ${F.overlayHtml()}
        <div class="fp-stack" role="toolbar" aria-label="Map controls">
          <button type="button" class="fp-btn" id="fp-layers" aria-expanded="false" aria-controls="fp-layerpop" aria-label="Map mode and disclaimer">${LAYERS_ICON}</button>
          <button type="button" class="fp-btn rc-keybtn" id="rc-keybtn" aria-expanded="false" aria-label="Chart key">${KEY_ICON}</button>
          <button type="button" class="fp-btn fp-circ rc-circbtn" id="rc-circbtn" hidden aria-pressed="false" title="Show or hide the aerodrome circuits (UK AIP direction and height, illustrative shape)">Circuits</button>
          ${F.stackHtml()}
        </div>
        <div class="fp-pop" id="fp-layerpop" hidden role="dialog" aria-label="Map mode">
          <h3>Map</h3>
          <div class="fp-modes" role="tablist" aria-label="Map mode">
            ${TB.map((t, i) => `<button type="button" role="tab" class="fp-mode${t.id === 'simple' ? ' on' : ''}" data-rc-tab="${t.id}" aria-selected="${t.id === 'simple' ? 'true' : 'false'}">${tabIcon(t.id)}<span>${t.t}</span></button>`).join('')}
          </div>
          <p class="fp-disc"><b>Not for primary navigation:</b> use the current official Civil Aviation Authority (CAA) chart and Notices to Airmen (NOTAMs). Training aid only. Traffic is not for collision avoidance.</p>
          <button type="button" class="fp-link" data-go="help-terms">Help &amp; terms: sources, credits and the full disclaimer ›</button>
        </div>
        <div class="rc-key fp-keypop" id="rc-key" hidden></div>
        <div class="fp-edit" id="rc-moderow">
          <button type="button" class="rc-fab rc-mode on" id="rc-mode" aria-pressed="true" title="When on, tapping the map adds a point">＋ Tap adds point</button>
          <button type="button" class="rc-fab rc-fsundo" id="rc-fsundo" hidden aria-label="Undo the last change">${UNDO_HTML}</button>
          <button type="button" class="rc-fab rc-fsclear" id="rc-fsclear" hidden aria-label="Clear the route">${CLEAR_HTML}</button>
        </div>
        <section class="fp-sheet" id="fp-sheet" aria-label="Flying from and flying to, route, favourites and recent routes" data-detent="collapsed">
          <div class="fp-grab" id="fp-grab"><button type="button" class="fp-handle" id="fp-handle" aria-label="Show more or less of the panel"></button></div>
          <div class="fp-body" id="fp-body">
            <div class="fp-sec fp-route" id="fp-route">
            <div class="rc-search fp-where" data-rc-end="arr">
              <label class="fp-endlab fp-tolab" for="rc-q-arr"><i class="fp-dot fp-dot-b" aria-hidden="true"></i>Flying to</label>
              <span class="fp-mag" aria-hidden="true"><svg viewBox="0 0 24 24" width="19" height="19"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></span>
              <input type="search" id="rc-q-arr" class="rc-q fp-q" placeholder="e.g. Shoreham or EGKA" autocomplete="off" spellcheck="false" aria-label="Flying to: search an airfield or visual reporting point (VRP) by name or International Civil Aviation Organization (ICAO) code, for example Shoreham or EGKA" aria-controls="rc-suggest-arr">
              <button type="button" class="fn-star" data-fn-star="arr" aria-pressed="false" aria-label="Save as a favourite">☆</button>
              <div id="rc-suggest-arr" class="rc-suggest" role="listbox" hidden></div>
            </div>
            <div class="fp-from">
              <div class="rc-search fp-fromq" data-rc-end="dep">
                <label class="fp-endlab fp-fromlab" for="rc-q-dep"><i class="fp-dot fp-dot-a" aria-hidden="true"></i>Flying from</label>
                <input type="search" id="rc-q-dep" class="rc-q" placeholder="Flying from" autocomplete="off" spellcheck="false" aria-label="Flying from: search an airfield or visual reporting point (VRP) by name or International Civil Aviation Organization (ICAO) code, for example Booker or EGTB" aria-controls="rc-suggest-dep">
                <button type="button" class="fn-star" data-fn-star="dep" aria-pressed="false" aria-label="Save as a favourite">☆</button>
                <div id="rc-suggest-dep" class="rc-suggest" role="listbox" hidden></div>
              </div>
              <button type="button" class="fn-mypos" id="fn-mypos" aria-label="Use my GPS position as From">◎ My position</button>
            </div>
            </div>
            <div class="fp-card fp-routecard" id="fp-routecard" hidden></div>
            <div class="fp-sec">
              <h3 class="fn-h">Waypoints and stop-offs</h3>
              <div class="rc-search fn-via" data-rc-end="via">
                <label for="rc-q-via">Add a waypoint <small>(flown over, not landed at; or tap the map)</small></label>
                <input type="search" id="rc-q-via" class="rc-q" placeholder="e.g. Lasham or a VRP" autocomplete="off" spellcheck="false" aria-label="Add a waypoint: search an airfield or visual reporting point (VRP) to fly over on the way" aria-controls="rc-suggest-via">
                <div id="rc-suggest-via" class="rc-suggest" role="listbox" hidden></div>
              </div>
              <button type="button" class="rc-btn fp-addstop" id="rc-addstop" disabled aria-label="Add a stop-off between departure and arrival">＋ Add a stop-off (landing on the way)</button>
              <div id="rc-stops" class="rc-stops"></div>
              <div class="rc-search" id="rc-stop-search" hidden data-rc-end="stop">
                <label for="rc-q-stop">Stop-off</label>
                <input type="search" id="rc-q-stop" class="rc-q" placeholder="e.g. Popham or EGHP" autocomplete="off" spellcheck="false" aria-label="Stop-off: search an airfield to land at on the way" aria-controls="rc-suggest-stop">
                <div id="rc-suggest-stop" class="rc-suggest" role="listbox" hidden></div>
              </div>
              <ol class="rc-wps" id="rc-wps"></ol>
              <div class="rc-btnrow">
                <button type="button" class="rc-btn" id="rc-undo">Undo</button>
                <button type="button" class="rc-btn" id="rc-reverse">Reverse</button>
                <button type="button" class="rc-btn" id="rc-clear">Clear</button>
              </div>
            </div>
            ${F.sheetHtml()}
            <div class="fp-sec fp-more">
              <h3 class="fn-h">More</h3>
              <button type="button" class="fp-row" data-go="plan-hub"><span class="fp-row-ic" aria-hidden="true">✅</span><span><b>Checks and prep</b><small>Flight preparation, trip planner, aircraft checks, take-off and landing, emergencies</small></span><span aria-hidden="true">›</span></button>
              <button type="button" class="fp-row" data-go="uk-chart"><span class="fp-row-ic" aria-hidden="true">📻</span><span><b>Radio sim and nav log</b><small>The UK route chart with the radio simulator and script for this route</small></span><span aria-hidden="true">›</span></button>
              <button type="button" class="fp-row" data-go="help-terms"><span class="fp-row-ic" aria-hidden="true">ⓘ</span><span><b>Help &amp; terms</b><small>Sources, credits and the full disclaimer</small></span><span aria-hidden="true">›</span></button>
            </div>
            <details class="fn-more">
              <summary>Altitude, wind, nav log and route check</summary>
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
                  <label>Fuel burn<span><input type="number" id="rc-fuel" inputmode="decimal" min="1" max="80" step="0.5" value="15"> L/h</span></label>
                </div>
                <div class="rc-wref" role="radiogroup" aria-label="Where the wind direction came from">
                  <button type="button" class="rc-chip on" data-rc-wref="T" role="radio" aria-checked="true">Forecast or METAR: degrees true (°T)</button>
                  <button type="button" class="rc-chip" data-rc-wref="M" role="radio" aria-checked="false">ATIS or tower: degrees magnetic (°M)</button>
                </div>
              </div>
              <div id="rc-summary" class="rc-summary"></div>
              <div class="rc-profile-wrap"><p class="rc-sub">Altitude profile: your altitude against the airspace you fly under or through</p><div id="rc-profile" class="rc-profile"></div></div>
              <section class="rc-analysis fn-analysis" id="rc-analysis" aria-label="Route check"></section>
            </details>
          </div>
        </section>
      </div>
    </div>`;
  }
  /* the route card in the sheet: From to To, distance, flying time, legs, and Go */
  function renderFlyCard() {
    const el = document.getElementById('fp-routecard');
    if (!el || !S) return;
    const w = S.route.wps, L_ = w.length >= 2 && !S.pendingArr ? C().legs(S.route) : [];
    if (!L_.length) { el.hidden = true; el.innerHTML = ''; return; }
    const tot = L_[L_.length - 1].end, anyBad = L_.some(l => l.wt && !l.wt.ok);
    const mins = anyBad ? null : C().minutesAt(L_, tot, GS_KT);
    const hm = (m) => m == null || !isFinite(m) ? '—' : (m >= 60 ? Math.floor(m / 60) + ' h ' + Math.round(m % 60) + ' min' : Math.round(m) + ' min');
    const nm = (n) => (n < 10 ? n.toFixed(1) : Math.round(n)) + ' NM';
    const nmTxt = (p, i) => esc(p.short || p.name || p.icao || ('Point ' + wpTag(i, w)));
    const live = !!(window.FlyNav && window.FlyNav._t.A && window.FlyNav._t.A.watch != null);
    el.hidden = false;
    el.innerHTML = `<div class="fp-rc-h"><b>${nmTxt(w[0], 0)}</b><span aria-hidden="true">→</span><b>${nmTxt(w[w.length - 1], w.length - 1)}</b></div>
      ${live ? '<button type="button" class="fp-go fp-go-end" data-fn-end="1">End navigation</button>' : '<button type="button" class="fp-go" data-fn-go="1">Go</button>'}
      <div class="fp-rc-stats"><span><b>${nm(tot)}</b><small>distance</small></span><span><b>${hm(mins)}</b><small>flying time</small></span><span><b>${L_.length}</b><small>${L_.length === 1 ? 'leg' : 'legs'}</small></span></div>
      <ol class="fp-legs">${L_.map((l, i) => `<li><span>${esc(shortLabel(l.from, i))} → ${esc(shortLabel(l.to, i + 1))}</span><span>${l.dist.toFixed(1)} NM · ${pad3(l.trackM)}°M${l.wt && l.wt.ok ? ' · ' + Math.round(l.minutes) + ' min' : ''}</span></li>`).join('')}</ol>
      <p class="fp-rc-note">TAS ${S.route.tas}\u00a0kt${S.route.wind.kt > 0 ? `, wind ${pad3(S.route.wind.dir)}°${S.route.wind.ref} / ${S.route.wind.kt}\u00a0kt` : ', still air'}. Set them under Altitude, wind, nav log and route check.</p>
      `;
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
    /* Radio script tab: the full written transcript instead of the map */
    const scr = document.getElementById('rc-script'), mw = document.getElementById('rc-mapwrap');
    if (scr) scr.hidden = id !== 'script';
    if (mw) mw.hidden = id === 'script';
    if (id === 'script') { if (S.expanded) setExpanded(false); renderScript(); }
    const stg = document.getElementById('rc-stage'); if (stg) { stg.classList.toggle('rc-sim-on', id === 'sim'); ['caa', 'sat', 'simple', 'sim'].forEach(t => stg.classList.toggle('rc-tab-' + t, t === id)); }
    const toastEl = document.getElementById('rc-toast'); if (toastEl) toastEl.hidden = true;
    if (id !== 'sim') simPause();
    if (!S.map) return;
    applyBase();
    drawAirspace();
    drawPoints();
    drawRoute();
    renderKey();
    renderMapExtras();
    if (id === 'sim') simPrepare();
    else { if (S.plane) { S.plane.remove(); S.plane = null; } drawJoinTail(); }
    setTimeout(() => { try { S.map.invalidateSize(); refit(); } catch (_) {} }, 50);
  }
  function applyBase() {
    if (!S || !S.map) return;
    const c5 = !!S.tiles.chartBase;
    const want = S.tab === 'sat' ? ['sat', 'satLabels'].concat(S.tiles.gridSat ? ['gridSat'] : []).concat(S.tiles.chartOverSat ? ['chartOverSat'] : []) : (S.tab === 'caa' ? (c5 ? ['terrain', 'chartBase', 'chartOver'] : ['topo']) : (c5 ? ['skyBase'] : ['gray', 'grayLabels']));
    Object.keys(S.tiles).forEach(k => {
      const on = want.includes(k);
      if (on && !S.map.hasLayer(S.tiles[k])) S.tiles[k].addTo(S.map);
      if (!on && S.map.hasLayer(S.tiles[k])) S.map.removeLayer(S.tiles[k]);
    });
  }
  function aspListFor(tab) {
    const alt = S.route.alt;
    return S.data.asp.filter(a => {
      if (tab === 'simple' || tab === 'sim') return relevantSimple(a, alt);
      return a.k !== 'OTHER';
    }).slice().sort((a, b) => zOrder(a) - zOrder(b));
  }
  function drawAirspace() {
    if (!S || !S.map || !S.data) return;
    if (S.aspLayer) S.aspLayer.remove();
    const list = S.aspList = aspListFor(S.tab);
    list.forEach(a => C().ringOf(a));
    /* 1:500,000 chart and Simple: drawn on canvas tiles with chart-style edge bands, hatching and dotted lines */
    if (S.tab !== 'sat' && window.Chart500) {
      const g = S.aspLayer = Chart500.makeAirspace(L, { style: S.tab === 'caa' ? 'chart' : 'sky', ringOf: C().ringOf, layer: { pane: 'rc-asp' } });
      g._list = list; g.addTo(S.map);
      return;
    }
    const g = S.aspLayer = L.layerGroup();
    list.forEach(a => {
      const ring = C().ringOf(a).map(p => [p.lat, p.lon]);
      L.polygon(ring, Object.assign({ renderer: S.canvas, interactive: false, lineJoin: 'round' }, styleFor(a, S.tab))).addTo(g);
    });
    g.addTo(S.map);
  }
  /* Tap on the map (when tapping does not add a point): a card for every airspace at that spot, innermost first */
  function aspAt(ll) {
    return (S.aspList || []).filter(a => a.k !== 'OTHER' && pointInAsp(a, ll.lat, ll.lng))
      .sort((a, b) => (Chart500 ? (Chart500.ORDER[b.k] || 0) - (Chart500.ORDER[a.k] || 0) : 0) || C().limitFt(a.lo) - C().limitFt(b.lo)).slice(0, 5);
  }
  function aspRequirements(a) {
    const r = [];
    const svc = svcFor(a);
    const unit = svc ? svc.cs + (svc.f ? ' ' + svc.f + ' MHz' : ' (frequency: check AIP)') : 'the unit in the UK AIP (check AIP)';
    if (a.k === 'RMZ') r.push('Radio Mandatory Zone (RMZ): call ' + unit + ' before you enter and keep listening while inside. If the unit does not answer, follow the RMZ procedure in the UK AIP (ENR 2.2 / SERA.6005(a)).');
    if (a.k === 'TMZ') r.push('Transponder Mandatory Zone (TMZ): a working transponder with altitude reporting (Mode S where notified) must be switched on before you enter (SERA.6005(b)). Some TMZs have a listening squawk: check the UK AIP.');
    if (/CTR|CTA|TMA/.test(a.k) && a.c === 'A') r.push('Class A: no flight under Visual Flight Rules (VFR). Stay out.');
    else if (/CTR|CTA|TMA/.test(a.k) && /[BCD]/.test(a.c)) r.push('Class ' + a.c + ': you need a clearance from ' + unit + ' before you enter.');
    else if (/CTR|CTA|TMA/.test(a.k) && a.c === 'E') r.push('Class E: no clearance needed for VFR flight; a transponder may be required (check the UK AIP).');
    if (a.k === 'ATZ') r.push('Aerodrome Traffic Zone (ATZ): call ' + unit + ' before you enter and follow its instructions (Rules of the Air rule 11).');
    if (a.k === 'MATZ') r.push('Military ATZ (MATZ): a penetration service is strongly advised: call ' + unit + ' about 15 NM or 5 minutes before the boundary.');
    if (a.k === 'D' || a.k === 'R' || a.k === 'P') r.push(a.k === 'P' ? 'Prohibited area: never enter.' : a.k === 'R' ? 'Restricted area: do not enter unless the conditions in UK AIP ENR 5.1 allow it.' : 'Danger area: check if it is active (NOTAM / UK AIP ENR 5.1) and use the Danger Area Crossing or Activity Information Service if one exists.');
    return r;
  }
  function openAspCard(list, ll) {
    if (!list.length) return;
    const alt = S.route.alt;
    const one = a => {
      const svc = svcFor(a), vs = C().verticalStatus(alt, a.lo, a.hi);
      const cls = a.c && /CTR|CTA|TMA|TMZ|RMZ/.test(a.k) ? 'Class ' + a.c : (a.k === 'ATZ' || a.k === 'MATZ' ? 'Class G' : '');
      return `<div class="rc-acard rc-ak-${esc(a.k)}"><p class="rc-acard-n">${esc(C().titleCase(a.n))}</p>
        <p class="rc-acard-c">${esc([cls, C().KIND_NAME[a.k] || a.k].filter(Boolean).join(' · '))}</p>
        <p><b>Limits:</b> ${esc(C().limitText(a.lo))} to ${esc(C().limitText(a.hi))} · at ${fmtFt(alt)} you are <b>${vs.status === 'inside' ? 'inside' : vs.status === 'below' ? 'below it' : 'above it'}</b></p>
        <p><b>Unit:</b> ${svc ? esc(svc.cs) + ' ' + (svc.f ? '<b>' + esc(svc.f) + ' MHz</b>' : '· frequency: check AIP') : 'check AIP'}${svc && svc.why ? ` <small>(${esc(svc.why)})</small>` : ''}</p>
        ${aspRequirements(a).map(t => `<p class="rc-acard-r">${esc(t)}</p>`).join('')}
        ${a.vn ? `<p class="rc-vn"><small>AIP: ${esc(a.vn)}</small></p>` : ''}
        <p class="rc-src"><small>Source: ${esc(a.src || (svc && svc.src === 'AIP' ? 'openAIP shape; unit from the UK AIP' : 'openAIP'))}</small></p></div>`;
    };
    L.popup({ maxWidth: 300, className: 'rc-apop' }).setLatLng(ll).setContent(`<div class="rc-pop rc-pop-asp">${list.map(one).join('')}</div>`).openOn(S.map);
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
      ${a.vn ? `<br><small class="rc-vn">AIP: ${esc(a.vn)}</small>` : ''}
      <br><small class="rc-src">Source: ${esc(a.src || 'openAIP')}</small></div>`;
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
  /* Unit for an airspace: built from the UK AIP (AD 2.18 / ENR 2.1 / ENR 2.2) at data build time. */
  function svcFor(a) {
    return a.s ? { cs: a.s[0], f: a.s[1], src: a.s[2], why: a.s[3] || null } : null;
  }

  /* v66: a site only in OpenStreetMap (farm strip, microlight or gliding site; not official) has a dashed ring on every tab */
  function osmAptBody(t, col, halo, c, r) {
    const ring = `<circle cx="${c}" cy="${c}" r="${r}" fill="${halo}" stroke="${col}" stroke-width="1.7" stroke-dasharray="2.2 1.6"/>`;
    if (t === 'glider') return ring + `<path d="M${c - r + 1.5} ${c + 0.5} ${c} ${c - 1}l${r - 1.5} 1.5M${c} ${c - 1}v${r * 0.55}" stroke="${col}" stroke-width="1.3" fill="none"/>`;
    return ring + `<text x="${c}" y="${c + 2.5}" text-anchor="middle" font-size="7" font-weight="800" font-family="Arial" fill="${col}">${t === 'ul' ? 'M' : 'S'}</text>`;
  }
  function aptIcon(a, tab) {
    const t = a[4], hdg = a[5];
    const sat = tab === 'sat';
    const col = sat ? '#ffffff' : (t === 'mil' || t === 'heli_mil' ? '#1f5f99' : '#3b3393');
    const halo = sat ? '#000' : '#fff';
    if (isOsmApt(a)) return `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${osmAptBody(t, col, halo, 9, 6)}</svg>`;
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
  /* 1:500,000 chart airfield symbols (our own drawing in the manner of the chart): civil ring, military ring in maroon
     with a centre dot, heliport H, glider site, microlight / strip */
  function aptIconChart(a) {
    const t = a[4], navy = '#34338a', mil = '#8a2c5c';
    if (isOsmApt(a)) return `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">${osmAptBody(t, navy, '#fff', 10, 6.4)}</svg>`;
    let b;
    if (t === 'heli' || t === 'heli_mil') b = `<circle cx="10" cy="10" r="7.2" fill="#fff" stroke="${t === 'heli_mil' ? mil : navy}" stroke-width="2"/><text x="10" y="13.6" text-anchor="middle" font-size="10" font-weight="800" font-family="Arial" fill="${t === 'heli_mil' ? mil : navy}">H</text>`;
    else if (t === 'glider') b = `<circle cx="10" cy="10" r="6.8" fill="#fff" stroke="${navy}" stroke-width="2"/><path d="M4 10.6 10 9l6 1.6M10 9v3.8" stroke="${navy}" stroke-width="1.6" fill="none"/>`;
    else if (t === 'ul' || t === 'strip' || t === 'agri') b = `<circle cx="10" cy="10" r="5" fill="#fff" stroke="${navy}" stroke-width="1.8"/>`;
    else if (t === 'mil') b = `<circle cx="10" cy="10" r="7.6" fill="#fff" stroke="${mil}" stroke-width="2.6"/><circle cx="10" cy="10" r="3" fill="none" stroke="${mil}" stroke-width="2"/>`;
    else if (t === 'intl' || t === 'ifr' || t === 'apt') b = `<circle cx="10" cy="10" r="7.8" fill="#fff" stroke="${navy}" stroke-width="2.6"/><rect x="8.7" y="3.2" width="2.6" height="13.6" rx=".6" fill="${navy}" transform="rotate(${a[5] || 0} 10 10)"/>`;
    else b = `<circle cx="10" cy="10" r="6.6" fill="#fff" stroke="${navy}" stroke-width="2.4"/>`;
    return `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">${b}</svg>`;
  }
  /* Simple tab: round airfield symbol with the runway direction, in the style of electronic flight bags */
  function aptIconSky(a) {
    const t = a[4], col = t === 'mil' ? '#2f7d32' : '#3a3f9a';
    if (isOsmApt(a)) return `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">${osmAptBody(t, col, '#fff', 11, 6.5)}</svg>`;
    if (t === 'heli' || t === 'heli_mil') return `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="#fff" stroke="${col}" stroke-width="1.8"/><text x="10" y="13.5" text-anchor="middle" font-size="9.5" font-weight="800" font-family="Arial" fill="${col}">H</text></svg>`;
    const big = ['intl', 'ifr', 'apt', 'mil'].includes(t), r = big ? 8 : 6.5;
    return `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="${r}" fill="#fff" stroke="${col}" stroke-width="1.8"/>` +
      `<rect x="9" y="${11 - r - 1.5}" width="4" height="${2 * r + 3}" rx="1" fill="#fff" stroke="${col}" stroke-width="1.5" transform="rotate(${(a[5] || 0) + 0} 11 11)"/></svg>`;
  }
  /* VOR / VOR-DME compass rose, oriented to magnetic north (WMM2025 at the beacon) */
  function compassRose(n, R) {
    let dec = 0;
    try { const m = NC().magnetic(n[2], n[3], 0, new Date()); if (m && isFinite(m.dec)) dec = m.dec; } catch (_) {}
    const c = R + 2, col = '#34338a';
    let ticks = '';
    for (let d = 0; d < 360; d += 10) {
      const L1 = d % 90 === 0 ? 11 : d % 30 === 0 ? 8 : 5;
      const a = (d + dec) * Math.PI / 180, sx = Math.sin(a), cy = -Math.cos(a);
      ticks += `M${(c + sx * R).toFixed(1)} ${(c + cy * R).toFixed(1)}L${(c + sx * (R - L1)).toFixed(1)} ${(c + cy * (R - L1)).toFixed(1)}`;
    }
    const a0 = dec * Math.PI / 180, nx = c + Math.sin(a0) * (R + 1), ny = c - Math.cos(a0) * (R + 1);
    const hex = n[4] === 'NDB' ? `<circle cx="${c}" cy="${c}" r="5.5" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="1 1.6"/><circle cx="${c}" cy="${c}" r="1.6" fill="${col}"/>`
      : `<path d="M${c - 3.5} ${c - 6}h7L${c + 7} ${c}l-3.5 6h-7L${c - 7} ${c}z" fill="none" stroke="${col}" stroke-width="1.6"/><circle cx="${c}" cy="${c}" r="1.4" fill="${col}"/>`;
    return `<svg width="${2 * c}" height="${2 * c}" viewBox="0 0 ${2 * c} ${2 * c}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${col}" stroke-width="1.1"/><path d="${ticks}" stroke="${col}" stroke-width="1.1"/>` +
      `<path d="M${nx.toFixed(1)} ${ny.toFixed(1)}l-3 6h6z" fill="${col}" transform="rotate(${dec.toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)})"/>${hex}</svg>`;
  }
  /* One aerodrome's runways, drawn as real runways (our own drawing): a strip at the true width, rotated onto the map,
     with the standard markings (see AirfieldLayout.runwaySvg). A runway is never thinner than 9 px (8 px on Satellite)
     so it stays visible and its markings readable. Returns false when there is no reliable layout, so the chart symbol
     is drawn instead (and the label says "Check with airfield"). */
  function drawLayout(g, a, z, tab, mk) {
    const AL = window.AirfieldLayout;
    const rs = AL ? AL.runways(a) : [];
    if (!rs.length || tab === 'script') return false;
    const mpp = AL.mPerPx(a[2], z);
    const keep = (ll, w) => S.ptBoxes.push({ ll, w, h: w, ax: w / 2, ay: w / 2 });
    rs.forEach(r => {
      const p0 = S.map.project(r.ends[0], z), p1 = S.map.project(r.ends[1], z);
      const len = p0.distanceTo(p1), wReal = r.wid / mpp, W = Math.max(wReal, tab === 'sat' ? 8 : 9);
      const th = Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180 / Math.PI;
      const mid = S.map.unproject(p0.add(p1).divideBy(2), z);
      const geo = { L: len, W, s: 1 / mpp, wM: r.wid,
        xA: r.thr ? AL.distM(r.ends[0], r.thr[0]) / mpp : 0, xB: r.thr ? AL.distM(r.ends[1], r.thr[1]) / mpp : 0 };
      const html = `<div class="rc-rwy" style="width:${len.toFixed(1)}px;height:${W.toFixed(1)}px;margin-left:${(-len / 2).toFixed(1)}px;margin-top:${(-W / 2).toFixed(1)}px;transform:rotate(${th.toFixed(2)}deg)">${AL.runwaySvg(r, geo, tab)}</div>`;
      L.marker(mid, { pane: 'rc-rw', icon: L.divIcon({ className: 'rc-rwy-wrap', html, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(g);
      /* keep labels off the runway */
      const n = Math.max(1, Math.ceil(len / 14));
      for (let k = 0; k <= n; k++) { const q = S.map.unproject(p0.add(p1.subtract(p0).multiplyBy(k / n)), z); keep([q.lat, q.lng], Math.max(16, Math.min(40, W + 8))); }
    });
    return true;
  }
  /* One aerodrome's taxiways, aprons, boundary, hangars, terminal, control tower and holding positions from OpenStreetMap
     (AerodromeLayout, "not official / Check with airfield"). Drawn on a canvas in a pane under the runways, so the AIP runway
     drawing always stays on top. Only the features on screen are added, and only from zoom 12.5. */
  function drawAero(g, a, z, tab, mk) {
    const AE = window.AerodromeLayout, AL = window.AirfieldLayout;
    if (!AE || !AL || tab === 'script') return;
    const d = AE.layout(a), socks = AE.windsocks(a);
    const vb = S.map.getBounds().pad(0.15), vbb = { s: vb.getSouth(), w: vb.getWest(), n: vb.getNorth(), e: vb.getEast() };
    const seen = ll => ll[0] >= vbb.s && ll[0] <= vbb.n && ll[1] >= vbb.w && ll[1] <= vbb.e;
    const sat = tab === 'sat', P = AE.palette(tab), mpp = AL.mPerPx(a[2], z), R = S.adR;
    const putSock = w => { const ll = [w[0], w[1]]; if (seen(ll)) mk(ll, `<span class="rc-ws" aria-hidden="true"><svg width="28" height="26" viewBox="0 0 28 26">${AE.sockSvg(P, 7, 16.5, 1.35)}</svg></span>`, 28, 26, 7, 16.5, true); };
    if (!d || !d.bbox || !R || !AE.intersects(d.bbox, vbb)) { if (z >= AE.WS_ZOOM) socks.forEach(putSock); return; }
    const onScreen = pts => { let s = 90, n = -90, w = 180, e = -180; for (const p of pts) { if (p[0] < s) s = p[0]; if (p[0] > n) n = p[0]; if (p[1] < w) w = p[1]; if (p[1] > e) e = p[1]; } return AE.intersects([[s, w], [n, e]], vbb); };
    const base = { renderer: R, pane: 'rc-ad', interactive: false, smoothFactor: 0.6 };
    const line = (pts, o) => L.polyline(pts, Object.assign({ lineCap: 'butt', lineJoin: 'round' }, base, o)).addTo(g);
    const poly = (r, o) => L.polygon(r, Object.assign({}, base, o)).addTo(g);
    /* aerodrome boundary: thin dashed outline */
    d.b.forEach(r => { if (onScreen(r)) poly(r, { fill: false, color: P.boundary, opacity: P.boundaryOp, weight: sat ? 1.8 : 1.5, dashArray: '7 5' }); });
    /* aprons / parking areas */
    d.a.forEach(r => { if (onScreen(r)) poly(r, { fillColor: P.apronFill, fillOpacity: P.apronOp, color: P.apronLine, opacity: sat ? .75 : .9, weight: 1 }); });
    /* taxiways: grass and not-mapped surfaces first, hard-surface taxiways on top with a yellow centreline */
    const order = { g: 0, u: 1, p: 2 }, tx = d.t.filter(t => onScreen(t.p)).sort((p, q) => order[p.s] - order[q.s]);
    tx.forEach(t => {
      const w = AE.widthPx(t, mpp, tab), g0 = t.s === 'g', u0 = t.s === 'u';
      const fill = g0 ? P.grass : u0 ? P.unk : P.taxi, cas = g0 ? P.grassCase : u0 ? P.unkCase : P.taxiCase, op = g0 ? .9 : P.taxiOp;
      line(t.p, { color: cas, opacity: sat ? op * .75 : op, weight: w + (sat ? 1.8 : 1.6) });
      line(t.p, { color: fill, opacity: op, weight: w });
    });
    tx.forEach(t => {
      if (t.s !== 'p') return;
      const w = AE.widthPx(t, mpp, tab);
      if (w >= 5) line(t.p, { color: P.centre, opacity: .95, weight: w >= 9 ? 1.6 : 1.1 });
    });
    /* buildings: hangars, terminals, control towers */
    d.h.forEach(r => { if (onScreen(r)) poly(r, { fillColor: P.hangar, fillOpacity: sat ? .5 : 1, color: P.hangarLine, opacity: sat ? .9 : 1, weight: 1 }); });
    d.m.forEach(r => { if (onScreen(r)) poly(r, { fillColor: P.term, fillOpacity: sat ? .65 : 1, color: P.termLine, opacity: 1, weight: 1.4 }); });
    d.c.forEach(c => {
      if (c.ring) { if (onScreen(c.ring)) poly(c.ring, { fillColor: P.tower, fillOpacity: sat ? .7 : 1, color: P.termLine, opacity: 1, weight: 1.4 }); }
      else if (c.pt && seen(c.pt)) L.circleMarker(c.pt, Object.assign({ radius: 4, fillColor: P.tower, fillOpacity: 1, color: P.termLine, weight: 1.6 }, base)).addTo(g);
    });
    /* holding positions: a small yellow dot, close in only */
    if (z >= AE.LABEL_ZOOM + 0.5) d.p.forEach(h => { if (seen(h.ll)) L.circleMarker(h.ll, Object.assign({ radius: 2.6, fillColor: P.hold, fillOpacity: 1, color: P.holdLine, weight: 1 }, base)).addTo(g); });
    /* taxiway letters (black on yellow, like the airfield signs): one per taxiway, clear of the runways and of each other */
    if (z >= AE.LABEL_ZOOM) {
      const rws = (AL.runways(a) || []).map(r => [S.map.project(r.ends[0], z), S.map.project(r.ends[1], z), Math.max(r.wid / mpp, 9) / 2 + 9]);
      const placed = [];
      tx.forEach(t => {
        if (!t.ref || t.s === undefined) return;
        for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
          const q = AE.along(t.p, f).ll; if (!seen(q)) continue;
          const pt = S.map.project(q, z);
          if (rws.some(r => AE.pxSeg(pt, r[0], r[1]) < r[2])) continue;
          if (placed.some(o => o.ref === t.ref ? pt.distanceTo(o.pt) < 160 : pt.distanceTo(o.pt) < 18)) continue;
          placed.push({ ref: t.ref, pt });
          const wd = Math.max(15, t.ref.length * 8 + 7);
          mk(q, `<span class="rc-twl${sat ? ' rc-twl-sat' : ''}">${esc(t.ref)}</span>`, wd, 15, wd / 2, 7.5, true);
          break;
        }
      });
    }
    /* windsocks: only the fixed OpenStreetMap node positions, from zoom 13.5. Never guessed. */
    if (z >= AE.WS_ZOOM) socks.forEach(putSock);
  }
  /* v69: circuits. The button shows from the runway zoom (12.5) when an aerodrome is in view; tap = show / hide (remembered while
     the chart is open, also while the button is hidden on a wider view). Direction and height only from the UK AIP; the shape is
     illustrative. Aerodromes with no published direction get "Circuit: Check with airfield". */
  function circColors(tab) {
    if (tab === 'sat') return { line: '#ff9f1a', casing: '#111111', tag: 'rc-circtag rc-circtag-sat' };
    if (tab === 'caa') return { line: '#c2410c', casing: '#ffffff', tag: 'rc-circtag' };
    return { line: '#c2410c', casing: '#ffffff', tag: 'rc-circtag rc-circtag-sky' };
  }
  function circAptsInView(z, tab) {
    const AL = window.AirfieldLayout;
    if (!S || !S.map || !S.data || !AL || tab === 'script' || z < AL.RWZ) return [];
    const vb = S.map.getBounds();
    return S.data.apt.filter(a => vb.contains([a[2], a[3]]));
  }
  function syncCircBtn(list) {
    const b = document.getElementById('rc-circbtn'); if (!b) return;
    const show = !!(list && list.length);
    b.hidden = !show;
    b.classList.toggle('on', !!S.circOn);
    b.setAttribute('aria-pressed', S.circOn ? 'true' : 'false');
    b.textContent = S.circOn ? '✓ Circuits' : 'Circuits';
  }
  function drawCircuits(g, z, tab, mk) {
    const list = circAptsInView(z, tab);
    syncCircBtn(list);
    const CI = window.Circuits;
    if (!S.circOn || !list.length || !CI) return;
    const col = circColors(tab), tagBoxes = [], msz = S.map.getSize(), mr = S.map.getContainer().getBoundingClientRect();
    const ctrl = [...document.querySelectorAll('#rc-stamp, #rc-expand, #rc-keybtn, #rc-circbtn, #rc-moderow, #rc-fsbar, #rc-fscluster, #rc-simfab, #rc-simbadge, .fp-stack, .fp-back, #fp-sheet, #fn-nav, #fn-navbar, .rc-stage .leaflet-control-zoom, .rc-stage .leaflet-control-attribution')]
      .filter(e => !e.hidden && getComputedStyle(e).display !== 'none').map(e => e.getBoundingClientRect()).filter(r => r.width)
      .map(r => ({ x0: r.left - mr.left - 4, x1: r.right - mr.left + 4, y0: r.top - mr.top - 4, y1: r.bottom - mr.top + 4 }));
    if (!S.circR && S.map.getPane('rc-circ')) S.circR = L.svg({ pane: 'rc-circ', padding: 0.4 });
    const base = { renderer: S.circR, pane: 'rc-circ', interactive: false, lineJoin: 'round' };
    const line = (pts, o) => L.polyline(pts, Object.assign({}, base, o)).addTo(g);
    const tagHtml = (t, sub) => `<span class="${col.tag}"><b>${esc(t)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
    list.forEach(a => {
      const p = CI.plan(a);
      if (p.state !== 'drawn') {
        mk([a[2], a[3]], `<span class="${col.tag} rc-circnone">${esc(CI.NONE_TXT)}</span>`, 150, 18, 75, -22, true);
        return;
      }
      p.loops.forEach(l => {
        l.rings.forEach(r => {
          line(r, { color: col.casing, weight: 5.5, opacity: 0.85, dashArray: l.dashed ? '9 7' : null });
          line(r, { color: col.line, weight: 3, opacity: 1, dashArray: l.dashed ? '9 7' : null });
        });
        if (l.arrows) l.arrows.slice(0, 4).forEach(leg => {
          const q = [(leg[1][0] + leg[2][0]) / 2, (leg[1][1] + leg[2][1]) / 2], b = CI.brgOf(leg[1], leg[2]);
          mk(q, `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style="transform:rotate(${(b - 90).toFixed(1)}deg)"><path d="M4 3.5 13 9 4 14.5" fill="none" stroke="${col.casing}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/><path d="M4 3.5 13 9 4 14.5" fill="none" stroke="${col.line}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`, 18, 18, 9, 9, false);
        });
        l.tags.forEach((t, ti) => {
          const sub = (l.height ? l.height : 'Circuit height: Check with airfield');
          /* on the downwind leg, at the first point that is well inside the view (so the tag is not cut off at the edge) */
          const rg = l.rings[ti] || l.rings[0], B = rg[2], Cq = rg[3];
          const w = Math.min(230, Math.max(110, Math.max(t.t.length, sub.length) * 6.2 + 14));
          let first = null, got = null;
          const along = (P, Q, f) => [P[0] + (Q[0] - P[0]) * f, P[1] + (Q[1] - P[1]) * f];
          const cands = [0.5, 0.35, 0.65, 0.2, 0.8, 0.05, 0.95].map(f => along(B, Cq, f)).concat([0.5, 0.3, 0.7].map(f => along(rg[1], B, f)), [0.5, 0.3, 0.7].map(f => along(Cq, rg[4], f)));
          const ov = (bx, o) => bx.x0 < o.x1 && bx.x1 > o.x0 && bx.y0 < o.y1 && bx.y1 > o.y0;
          for (const q of cands) {
            const c = S.map.latLngToContainerPoint(q), box = { x0: c.x - w / 2 - 3, x1: c.x + w / 2 + 3, y0: c.y - 30, y1: c.y + 30 };
            if (box.x0 < 4 || box.x1 > msz.x - 4 || box.y0 < 4 || box.y1 > msz.y - 4 || ctrl.some(o => ov(box, o))) continue; /* whole tag on the map, off the buttons */
            if (!first) first = { q, box };
            if (!tagBoxes.some(o => ov(box, o))) { got = { q, box }; break; }
          }
          if (!got && !first) {
            /* the circuit runs off the screen: pin the tag inside the view next to the nearest point of its downwind leg */
            const c = S.map.latLngToContainerPoint(along(B, Cq, 0.5));
            const x = Math.max(w / 2 + 8, Math.min(msz.x - w / 2 - 8, c.x)), y = Math.max(150, Math.min(msz.y - 150, c.y));
            const box = { x0: x - w / 2 - 3, x1: x + w / 2 + 3, y0: y - 30, y1: y + 30 };
            if (!tagBoxes.some(o => ov(box, o)) && !ctrl.some(o => ov(box, o))) { const ll = S.map.containerPointToLatLng([x, y]); first = { q: [ll.lat, ll.lng], box }; }
          }
          const pick = got || first;
          if (!pick) return;
          if (pick) { tagBoxes.push(pick.box); t = { ll: pick.q, t: t.t }; }
          mk(t.ll, tagHtml(t.t, sub), w, 56, w / 2, 28, true);
        });
      });
      const notes = [CI.NOTE].concat(p.notes.map(n => 'UK AIP: ' + n));
      const r0 = p.loops[0].rings[0];
      const sLat = Math.min(...r0.map(q => q[0]));
      mk([sLat, a[3]], `<span class="${col.tag} rc-circnote">${notes.map(esc).join('<br>')}</span>`, 230, 16 * notes.length + 10, 115, -8, true);
    });
  }
  function drawPoints() {
    if (!S || !S.map || !S.data) return;
    if (S.ptLayer) S.ptLayer.remove();
    const g = S.ptLayer = L.layerGroup();
    const z = S.map.getZoom(), b = S.map.getBounds().pad(0.25);
    const tab = S.tab;
    const lab = (txt, cls) => `<span class="rc-lab ${cls || ''}">${esc(txt)}</span>`;
    const minimal = tab === 'simple' || tab === 'sim';
    const chart = tab === 'caa' && !!window.Chart500;
    const sky = minimal && !!window.Chart500;
    const sat = tab === 'sat';
    S.ptBoxes = []; S.navLabs = [];
    const mk = (ll, html, w, h, ax, ay, keep) => {
      const m = L.marker(ll, { icon: L.divIcon({ className: 'rc-pt', html, iconSize: [w, h], iconAnchor: [ax, ay] }), interactive: false, keyboard: false }).addTo(g);
      if (keep) S.ptBoxes.push({ ll, w, h, ax, ay });
      return m;
    };
    const AL = window.AirfieldLayout, rwz = !!(AL && z >= AL.RWZ);
    S.data.apt.forEach(a0 => {
      const big = ['intl', 'ifr', 'apt', 'mil'].includes(a0[4]), osm = isOsmApt(a0);
      if (z < 7 || (z < 8 && !big) || (minimal && z < 9 && !big)) return;
      if (osm && z < (minimal ? 9.5 : 9)) return; /* OpenStreetMap-only strips: from zoom 9, so the wide views stay readable */
      if (!b.contains([a0[2], a0[3]])) return;
      /* zoomed in: the real runway layout (UK AIP, or OpenStreetMap marked "Check with airfield") instead of the symbol */
      if (rwz) drawAero(g, a0, z, tab, mk); /* taxiways, aprons, buildings (OpenStreetMap), under the runways */
      if (rwz && drawLayout(g, a0, z, tab, mk)) return;
      /* the symbol's runway bar follows the main runway from the same data (openAIP's first runway is not always the main one) */
      const mb = AL ? AL.mainBearing(a0) : null;
      const a = mb == null ? a0 : a0.slice(0, 5).concat([mb], a0.slice(6));
      if (chart) { const px = osm ? (z >= 10.5 ? 21 : z >= 9.5 ? 17 : 14) : z >= 9.5 ? 24 : z >= 8.5 ? 19 : 15; mk([a[2], a[3]], aptIconChart(a).replace('width="20" height="20"', `width="${px}" height="${px}"`), px, px, px / 2, px / 2, true); return; }
      if (sky) { const px = osm ? (z >= 10.5 ? 20 : 16) : z >= 9.5 ? 22 : 17; mk([a[2], a[3]], aptIconSky(a).replace('width="22" height="22"', `width="${px}" height="${px}"`), px, px, px / 2, px / 2, true); return; }
      const showLab = (z >= (osm ? 10 : 9) || (big && z >= 8)) && !(sat && rwz); /* zoomed in on Satellite: the name goes in the placed label */
      mk([a[2], a[3]], aptIcon(a, tab) + (showLab ? lab(airfieldLabel(shortName(a[1])), 'rc-lab-apt') : ''), 18, 18, 9, 9, sat && rwz);
    });
    drawCircuits(g, z, tab, mk);
    if (sky && z >= 9) {
      /* VRPs decluttered on a screen grid so they never bury the airspace */
      const cell = z < 10 ? 70 : z < 11 ? 44 : 26, used = new Set();
      S.data.vrp.forEach(v => {
        if (!b.contains([v[1], v[2]])) return;
        const pt = S.map.latLngToContainerPoint([v[1], v[2]]), key = Math.floor(pt.x / cell) + ':' + Math.floor(pt.y / cell);
        if (used.has(key)) return; used.add(key);
        mk([v[1], v[2]], `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="9.5" fill="#6db33f" stroke="#fff" stroke-width="1.6"/><circle cx="11" cy="11" r="10.4" fill="none" stroke="#3d7a1c" stroke-width=".8"/><path d="M7 6.5l4 9 4-9" fill="none" stroke="#fff" stroke-width="2.3" stroke-linejoin="round"/></svg>` + (z >= 11 ? lab(v[0], 'rc-lab-vrp rc-lab-sky') : ''), 22, 22, 11, 11, z >= 10.5);
      });
    }
    if (!minimal && z >= 9) {
      S.data.vrp.forEach(v => {
        if (!b.contains([v[1], v[2]])) return;
        if (chart) { mk([v[1], v[2]], `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1v12M1 7h12" stroke="#34338a" stroke-width="1.4"/><circle cx="7" cy="7" r="3.2" fill="#fff" stroke="#34338a" stroke-width="1.5"/></svg>` + (z >= 10 ? `<span class="rc-lab c5-vrp">VRP ${esc(v[0])}</span>` : ''), 14, 14, 7, 7, true); return; }
        mk([v[1], v[2]], `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2 10.8 10H1.2z" fill="${tab === 'sat' ? '#000' : '#fff'}" stroke="${tab === 'sat' ? '#ffd23f' : '#3b3393'}" stroke-width="1.4"/></svg>` + (z >= 10 ? lab(v[0], 'rc-lab-vrp') : ''), 12, 12, 6, 6);
      });
    }
    if (!minimal && z >= 8) {
      S.data.nav.forEach(n => {
        if (!b.contains([n[2], n[3]])) return;
        if (chart) {
          const vor = /VOR/.test(n[4]);
          if (vor && z >= 9) {
            const R = Math.round(Math.min(90, Math.max(34, 4 * 1852 / (156543 * Math.cos(n[2] * Math.PI / 180) / 2 ** z))));
            mk([n[2], n[3]], compassRose(n, R), 2 * R + 4, 2 * R + 4, R + 2, R + 2);
          }
          const fq = n[4] === 'NDB' && isFinite(parseFloat(n[5])) ? String(parseFloat(n[5])) : n[5];
          if (z >= 8.5) S.navLabs.push({ ll: [n[2], n[3]], t: n[0], f: fq, html: `<span class="c5-navbox c5-navbox2" title="${esc(n[4].replace('-', ' '))} ${esc(n[0])}"><b>${esc(n[0])}</b><br>${esc(fq)}</span>` }); /* chart-style two-line box: ident over frequency; the type is in the key and the tap card */
          const sym = n[4] === 'NDB' ? `<circle cx="8" cy="8" r="5.5" fill="none" stroke="#34338a" stroke-width="1.6" stroke-dasharray="1 1.6"/><circle cx="8" cy="8" r="1.6" fill="#34338a"/>` : `<path d="M5 2.5h6L14 8l-3 5.5H5L2 8z" fill="none" stroke="#34338a" stroke-width="1.5"/><circle cx="8" cy="8" r="1.3" fill="#34338a"/>`;
          mk([n[2], n[3]], `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${sym}</svg>`, 16, 16, 8, 8, true);
          return;
        }
        const col = tab === 'sat' ? '#7dd3fc' : '#1f5f99';
        const sym = n[4] === 'NDB' ? `<circle cx="8" cy="8" r="5.5" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="1 1.6"/><circle cx="8" cy="8" r="1.6" fill="${col}"/>`
          : `<path d="M5 2.5h6L14 8l-3 5.5H5L2 8z" fill="none" stroke="${col}" stroke-width="1.5"/><circle cx="8" cy="8" r="1.3" fill="${col}"/>`;
        mk([n[2], n[3]], `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${sym}</svg>` + (z >= 9 ? lab(n[0] + ' ' + n[5], 'rc-lab-nav') : ''), 16, 16, 8, 8);
      });
    }
    if ((chart || sat) && z >= 8 && window.Chart500) {
      /* 1:500,000 and Satellite: obstacles and MEFs are drawn on the overlay tiles (full NATS AIS data);
         here they only become keep-outs so airspace labels are not placed over them */
      window.Chart500.obstaclesFor(z).forEach(o => {
        if (!b.contains([o.la, o.lo])) return;
        S.ptBoxes.push(o.lab ? { ll: [o.la, o.lo], w: 44, h: 34, ax: 4, ay: 20 } : { ll: [o.la, o.lo], w: 10, h: 14, ax: 5, ay: 13 });
      });
    }
    if ((chart || sat) && z >= 7 && window.Chart500 && window.Chart500.mefKeepouts) {
      window.Chart500.mefKeepouts(z).forEach(o => {
        if (!b.contains([o.la, o.lo])) return;
        S.ptBoxes.push({ ll: [o.la, o.lo], w: o.w, h: o.h, ax: o.ax, ay: o.ay });
      });
    }
    if (!(chart || sat) && z >= 8 && tab !== 'simple') {
      S.data.obs.forEach(o => {
        if (!b.contains([o[1], o[2]])) return;
        const col = tab === 'sat' ? '#ffffff' : (chart ? '#34338a' : '#1e1b4b');
        mk([o[1], o[2]], `<svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true"><path d="M2 13 6 1.5 10 13" fill="none" stroke="${col}" stroke-width="1.6"/><circle cx="6" cy="10.5" r="1.3" fill="${col}"/></svg>` + (z >= 9 ? (chart ? lab(String(o[3]), 'rc-lab-obs c5-obs') : lab(o[3] + ' ft', 'rc-lab-obs')) : ''), 12, 14, 6, 13, true);
      });
    }
    g.addTo(S.map);
  }

  function routeColors() {
    if (S.tab === 'sat') return { line: '#ffe600', casing: '#000000', w: 4 };
    if (S.tab === 'caa') return { line: '#111111', casing: '#ffffff', w: 3.4 };
    return { line: '#e11fd2', casing: '#5b1055', w: 6 };
  }
  function wpIcon(i, n) {
    const w = S.route.wps, lab = wpTag(i, w);
    const isEnd = i === 0 || i === n - 1, isStop = !!(w[i] && w[i].stop);
    return L.divIcon({ className: 'rc-wp' + (isEnd ? ' rc-wp-end' : '') + (isStop ? ' rc-wp-stop' : ''), html: `<span>${lab}</span>`, iconSize: [48, 48], iconAnchor: [24, 24] });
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
  /* ---------- altitude per leg: slide a finger up or down on the profile strip ---------- */
  const FT_PER_PX = 25;
  function mpLegAt(clientX) {
    const el = document.getElementById('rc-mprof'), g = S && S._mp;
    if (!el || !g || !g.total) return -1;
    const r = el.getBoundingClientRect(), vx = (clientX - r.left) * g.W / r.width;
    const sx = (vx - g.padL) / (g.W - g.padL - g.padR) * g.total;
    let k = g.legs.findIndex(([a, b]) => sx >= a && sx <= b);
    if (k < 0) k = sx < 0 ? 0 : g.legs.length - 1;
    return k;
  }
  function setLegAltLive(i, ft) {
    const L_ = S.route.legAlts;
    while (L_.length < i) L_.push(null);
    L_[i] = ft;
    analyseNow();
    const mp = document.getElementById('rc-mprof');
    if (mp && S.analysis) mp.innerHTML = miniProfile(S.analysis);
  }
  function bindAltStrip() {
    const el = document.getElementById('rc-mprof');
    if (!el) return;
    el.addEventListener('pointerdown', ev => {
      if (!S || !S.analysis || S.route.wps.length < 2) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      const i = mpLegAt(ev.clientX); if (i < 0) return;
      ev.preventDefault(); ev.stopPropagation();
      try { el.setPointerCapture(ev.pointerId); } catch (_) {}
      pushUndo();
      S.altDrag = { i, id: ev.pointerId, y0: ev.clientY, a0: C().legAlt(S.route, i), last: C().legAlt(S.route, i), moved: false };
      setLegAltLive(i, S.altDrag.a0);
    });
    el.addEventListener('pointermove', ev => {
      const d = S && S.altDrag; if (!d || ev.pointerId !== d.id) return;
      ev.preventDefault();
      const ft = Math.max(500, Math.min(9500, Math.round((d.a0 - (ev.clientY - d.y0) * FT_PER_PX) / 100) * 100));
      if (ft !== d.last) { d.last = ft; d.moved = true; setLegAltLive(d.i, ft); }
    });
    const done = ev => {
      const d = S && S.altDrag; if (!d || (ev && ev.pointerId !== d.id)) return;
      S.altDrag = null;
      if (d.last === d.a0) { S.undo.pop(); renderMapExtras(); return; } /* nothing changed: no undo step */
      changed({ altChanged: true });
    };
    el.addEventListener('pointerup', done);
    el.addEventListener('pointercancel', done);
    el.addEventListener('lostpointercapture', done);
  }
  /* ---------- press and hold the route line, then drag: a new point is put in and follows the finger ---------- */
  const HOLD_MS = 350, HOLD_SLOP = 10;
  function nearestLeg(cp) {
    let best = null;
    (S.legPts || []).forEach((pts, li) => {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = S.map.latLngToContainerPoint(pts[k]), b = S.map.latLngToContainerPoint(pts[k + 1]);
        const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, ((cp.x - a.x) * dx + (cp.y - a.y) * dy) / L2)) : 0;
        const q = L.point(a.x + t * dx, a.y + t * dy), d = q.distanceTo(cp);
        if (!best || d < best.d) best = { d, li, q };
      }
    });
    if (!best) return null;
    /* not on top of an existing point: that is a point drag, not a leg drag */
    const w = S.route.wps, ends = [w[best.li], w[best.li + 1]].map(p => S.map.latLngToContainerPoint([p.lat, p.lon]));
    if (ends.some(e => e.distanceTo(best.q) < 22)) return null;
    return best;
  }
  function bindLegHold() {
    const el = S.map.getContainer();
    let st = null;
    const tol = ev => ev.pointerType === 'mouse' ? 12 : 26;
    const cpOf = ev => { const r = el.getBoundingClientRect(); return L.point(ev.clientX - r.left, ev.clientY - r.top); };
    const stopEv = ev => { if (st && st.live) { ev.stopPropagation(); if (ev.cancelable) ev.preventDefault(); } };
    const end = (commit) => {
      if (!st) return;
      const cur = st; st = null;
      clearTimeout(cur.timer);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      ['touchmove', 'mousemove'].forEach(t => window.removeEventListener(t, stopEv, { capture: true }));
      if (!cur.live) return;
      S.dragging = false; S.quietUntil = Date.now() + 500;
      document.getElementById('rc-mapwrap')?.classList.remove('rc-dragging');
      if (cur.mk) cur.mk.remove(); if (cur.band) cur.band.remove();
      try { S.map.dragging.enable(); } catch (_) {}
      if (commit && cur.ll) insertWp(cur.li + 1, { lat: Math.round(cur.ll.lat * 1e5) / 1e5, lon: Math.round(cur.ll.lng * 1e5) / 1e5, name: '', short: '', icao: '', tp: true });
      else drawRoute();
    };
    const onCancel = () => end(false);
    const onUp = ev => { if (st && ev.pointerId === st.id) { if (st.live) { ev.stopPropagation(); } end(true); } };
    const onMove = ev => {
      if (!st || ev.pointerId !== st.id) return;
      if (!st.live) { if (Math.hypot(ev.clientX - st.x, ev.clientY - st.y) > HOLD_SLOP) end(false); return; }
      ev.stopPropagation(); if (ev.cancelable) ev.preventDefault();
      st.ll = S.map.containerPointToLatLng(cpOf(ev));
      st.mk.setLatLng(st.ll);
      const a = S.route.wps[st.li], b = S.route.wps[st.li + 1];
      st.band.setLatLngs([[a.lat, a.lon], st.ll, [b.lat, b.lon]]);
    };
    const goLive = () => {
      if (!st || !S || !S.map) return;
      st.live = true; S.dragging = true;
      try { S.map.dragging.disable(); } catch (_) {}
      S.map.closePopup();
      document.getElementById('rc-mapwrap')?.classList.add('rc-dragging');
      if (navigator.vibrate) try { navigator.vibrate(20); } catch (_) {}
      const col = routeColors();
      st.band = L.polyline([], { renderer: S.svg, color: col.line, weight: col.w, opacity: 0.95, dashArray: '10 8', interactive: false }).addTo(S.map);
      st.mk = L.marker(st.ll, { icon: L.divIcon({ className: 'rc-wp rc-wp-new', html: '<span>+</span>', iconSize: [48, 48], iconAnchor: [24, 24] }), interactive: false, keyboard: false, zIndexOffset: 1200 }).addTo(S.map);
      const a = S.route.wps[st.li], b = S.route.wps[st.li + 1];
      st.band.setLatLngs([[a.lat, a.lon], st.ll, [b.lat, b.lon]]);
    };
    el.addEventListener('pointerdown', ev => {
      if (st) { if (!st.live) end(false); return; } /* a second finger (pinch) cancels */
      if (!S || !S.route || S.route.wps.length < 2 || S.tab === 'sim') return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (ev.target.closest && ev.target.closest('.rc-wp, .rc-mid, .leaflet-control, .leaflet-popup, button, .rc-mprof, .rc-key')) return;
      const n = nearestLeg(cpOf(ev));
      if (!n || n.d > tol(ev)) return;
      st = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, li: n.li, ll: S.map.containerPointToLatLng(n.q), live: false };
      st.timer = setTimeout(goLive, HOLD_MS);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      ['touchmove', 'mousemove'].forEach(t => window.addEventListener(t, stopEv, { capture: true, passive: false }));
    }, true);
    S._legHoldEnd = () => end(false);
  }
  function drawRoute() {
    if (!S || !S.map) return;
    ['routeLayer', 'wpLayer', 'notamLayer'].forEach(k => { if (S[k]) S[k].remove(); S[k] = null; });
    const g = S.routeLayer = L.layerGroup();
    const w = S.route.wps;
    const col = routeColors();
    /* the route is drawn along the great circle (densified every 2 NM), not as a straight Mercator line */
    const ll = [], legPts = S.legPts = [];
    C().legs(S.route).forEach((l, i) => { const n = Math.max(1, Math.ceil(l.dist / 2)), lp = legPts[i] = []; for (let k = 0; k <= n; k++) { const q = k === 0 ? l.from : k === n ? l.to : NC().along(l.from, l.to, k / n); lp.push([q.lat, q.lon]); if (k || !i) ll.push([q.lat, q.lon]); } });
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
    }
    g.addTo(S.map);
    placeLabels();
    const wg = S.wpLayer = L.layerGroup();
    /* live rubber band while a finger drags a point or a leg handle (the full re-check runs when you let go) */
    const band = L.polyline([], { renderer: S.svg, color: col.line, weight: col.w, opacity: 0.95, dashArray: '10 8', interactive: false }).addTo(wg);
    const bandTo = (pts) => band.setLatLngs(pts);
    w.forEach((p, i) => {
      const mk = L.marker([p.lat, p.lon], { icon: wpIcon(i, w.length), draggable: true, autoPan: true, autoPanPadding: [60, 60], keyboard: false, zIndexOffset: 1000 });
      /* press and hold (or just press) a point, then drag it: the legs either side follow as a rubber band.
         Holding no longer removes a point; tap it for "Remove this point", or use Undo. */
      let hold = null;
      const cancelHold = () => { if (hold) { clearTimeout(hold); hold = null; } };
      mk.on('add', () => {
        const el = mk.getElement(); if (!el) return;
        el.setAttribute('aria-label', ptLabel(p, i, w) + ': press and hold, then drag to move. Tap to remove');
        el.addEventListener('pointerdown', () => { cancelHold(); hold = setTimeout(() => { hold = null; el.classList.add('rc-held'); if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {} }, HOLD_MS); });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => el.addEventListener(t, () => { cancelHold(); el.classList.remove('rc-held'); }));
      });
      mk.on('dragstart', () => { cancelHold(); S.dragging = true; S.map.closePopup(); document.getElementById('rc-mapwrap')?.classList.add('rc-dragging'); });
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
        const html = `<div class="rc-pop"><b>${esc(ptLabel(p, i, w))}</b>${p.icao ? ' (' + esc(p.icao) + ')' : ''}<br><button type="button" class="rc-pop-del" data-rc-del="${i}">Remove this point</button></div>`;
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
        const h = L.marker([mp.lat, mp.lon], { icon: midIcon(), draggable: true, autoPan: true, autoPanPadding: [60, 60], keyboard: false, zIndexOffset: 900, title: 'Drag to add a point on this leg' });
        h.on('dragstart', () => { S.dragging = true; S.map.closePopup(); document.getElementById('rc-mapwrap')?.classList.add('rc-dragging'); });
        h.on('drag', ev => { const q = ev.target.getLatLng(); bandTo([[l.from.lat, l.from.lon], [q.lat, q.lng], [l.to.lat, l.to.lon]]); });
        h.on('dragend', () => {
          S.dragging = false; S.quietUntil = Date.now() + 400; document.getElementById('rc-mapwrap')?.classList.remove('rc-dragging');
          const q = h.getLatLng();
          insertWp(l.i + 1, { lat: Math.round(q.lat * 1e5) / 1e5, lon: Math.round(q.lng * 1e5) / 1e5, name: '', short: '', icao: '', tp: true });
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
      callsign: callsign(), type: 'C42', groundspeedKt: GS_KT, lars: S.data.lars || [], ad: S.data.ad || {},
      runways: (window.UK_RUNWAYS && window.UK_RUNWAYS.ad) || {}, circuits: (window.UK_CIRCUITS && window.UK_CIRCUITS.ad) || {}, apt: S.data.apt || [],
      airspaces: S.data.asp || [], detail: detail(), svcFor,
      places: (S.data.vrp || []).map(v => ({ name: v[0], lat: v[1], lon: v[2] })),
      depUnit: C().airfieldUnit(route.wps[0], detail(), S.data.asp, S.data.ad),
      arrUnit: C().airfieldUnit(route.wps[route.wps.length - 1], detail(), S.data.asp, S.data.ad, 'join'),
      arrCircuitUnit: C().airfieldUnit(route.wps[route.wps.length - 1], detail(), S.data.asp, S.data.ad),
      arrJoin: ok ? joinOpt() : null
    }) : [];
    buildJoinTail();
  }
  /* ---------- v71: circuit join chooser (radio sim) ----------
     Offered only where the UK AIP publishes the circuit direction for the arrival runway (data/uk-circuits.js).
     The plane flies an illustrative join and circuit (js/circuits.js joinTail) and the join / overhead / downwind / final calls move onto it. */
  const JOIN_KEY = 'nppl-rc-circjoin';
  const JOIN_LABEL = { overhead: 'Overhead join', downwind: 'Downwind join', straight: 'Straight-in approach' };
  function arrAirfield() {
    if (!S || !S.data || !S.route || S.route.wps.length < 2) return null;
    const w = S.route.wps[S.route.wps.length - 1];
    let best = null, bd = 1.5;
    (S.data.apt || []).forEach(a => { const d = Math.hypot((a[2] - w.lat) * 111.32, (a[3] - w.lon) * 111.32 * Math.cos(w.lat * Math.PI / 180)); if (d < bd) { bd = d; best = a; } });
    return best;
  }
  function arrJoinDirs() {
    const a = arrAirfield(), CI = window.Circuits, AL = window.AirfieldLayout;
    if (!a || !CI || !AL) return { a, dirs: [] };
    const key = AL.key(a), aip = window.UK_RUNWAYS && window.UK_RUNWAYS.ad && window.UK_RUNWAYS.ad[key];
    if (!aip || aip.s !== 'aip') return { a, key, dirs: [] };   /* AIP runways only: the core needs the AIP designator */
    return { a, key, dirs: CI.directions(a) };
  }
  function joinLoad() { try { return JSON.parse(localStorage.getItem(JOIN_KEY) || 'null'); } catch (_) { return null; } }
  function joinSave(j) { try { if (j) localStorage.setItem(JOIN_KEY, JSON.stringify(j)); else localStorage.removeItem(JOIN_KEY); } catch (_) {} }
  /* the chosen join for this arrival, if it is still a published direction there */
  function joinChoice() {
    const j = S.join !== undefined ? S.join : (S.join = joinLoad());
    if (!j || !j.type) return null;
    const ad = arrJoinDirs();
    if (!ad.key || j.key !== ad.key) return null;
    const d = ad.dirs.find(x => x.des === j.des);
    return d ? { dir: d, type: j.type, key: ad.key, a: ad.a } : null;
  }
  function joinOpt() { const jc = joinChoice(); return jc ? { des: jc.dir.des, type: jc.type, h: jc.dir.height || null } : null; }
  function buildJoinTail() {
    S.tail = null;
    const jc = S.analysis && joinChoice(), CI = window.Circuits;
    if (!jc || !CI) return;
    const total = S.analysis.total, s0 = total > 3 ? total - 2 : total * 0.35;
    const p0 = C().pointAt(S.route, s0);
    const t = CI.joinTail(jc.dir, jc.type, [p0.lat, p0.lon]);
    if (!t) return;
    t.s0 = s0; t.nm = t.len / 1852; t.height = jc.dir.height || 'Check with airfield'; t.varn = (p0.track - p0.trackM) || 0;
    S.tail = t;
    /* move the arrival calls onto the flown join and circuit, in order */
    const at = m => s0 + m / 1852;
    const pos = { overhead: t.marks.overhead, circuit: t.marks.downwind, final: t.marks.final, landed: t.marks.landed };
    let sStart = 0; /* only the last sector's calls (after the last stop-off) */
    (S.analysis.legs || []).forEach(l => { if (l.i > 0 && S.route.wps[l.i] && S.route.wps[l.i].stop) sStart = Math.max(sStart, l.start); });
    const last = S.calls.filter(c => c.s > sStart + 1e-6);
    let lastJoin = null;
    last.forEach(c => {
      if (c.kind === 'join') lastJoin = c;
      if (pos[c.kind] != null) c.s = at(pos[c.kind]);
    });
    if (lastJoin && lastJoin.s > s0 - 0.05) lastJoin.s = Math.max(0, s0 - 0.05);
    S.calls.sort((p, q) => p.s - q.s);
    S.calls.forEach((c, i) => { c.i = i; c.etaMin = c.s > s0 ? C().minutesAt(S.analysis.legs, s0, GS_KT) + (c.s - s0) / GS_KT * 60 : c.etaMin; });
  }
  /* where the sim plane is: on the route, or on the join and circuit after the route */
  function simPoint(s) {
    const t = S.tail;
    if (!t || s <= t.s0) return C().pointAt(S.route, Math.min(s, S.analysis ? S.analysis.total : s));
    const m = (s - t.s0) * 1852, q = window.Circuits.tailAt(t, m);
    const tr = (q.track + 360) % 360;
    return { lat: q.ll[0], lon: q.ll[1], alt: null, phase: q.phase, height: t.height, track: tr, trackM: (tr - t.varn + 360) % 360, headingM: null, gs: GS_KT };
  }
  function drawJoinTail() {
    if (!S || !S.map) return;
    if (S.tailLine) { S.tailLine.remove(); S.tailLine = null; }
    if (S.tab !== 'sim' || !S.tail) return;
    if (!S.circR && S.map.getPane('rc-circ')) S.circR = L.svg({ pane: 'rc-circ', padding: 0.4 });
    const o = { renderer: S.circR, pane: 'rc-circ', interactive: false, lineJoin: 'round', lineCap: 'round' };
    S.tailLine = L.layerGroup([
      L.polyline(S.tail.pts, Object.assign({}, o, { color: '#ffffff', weight: 7, opacity: 0.9 })),
      L.polyline(S.tail.pts, Object.assign({}, o, { color: '#a21caf', weight: 3.5, opacity: 1, dashArray: '10 7', className: 'rc-jointail' }))
    ]).addTo(S.map);
  }
  function renderJoinRow() {
    const el = document.getElementById('rc-joinrow'); if (!el || !S) return;
    const ad = arrJoinDirs();
    if (!ad.a || !S.analysis) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const name = ad.a[1];
    if (!ad.dirs.length) {
      const pl = window.Circuits ? window.Circuits.plan(ad.a) : null, vari = pl && pl.loops.some(l => l.variable);
      el.innerHTML = `<span class="rc-joinh">Circuit join at ${esc(name)}:</span> <span class="rc-joinnone">${vari ? 'Circuit direction (UK AIP): Variable: as notified by the airfield, so no join is offered here; the radio calls use the direction the airfield gives you' : 'Circuit: Check with airfield (no published circuit direction held)'}</span>`;
      return;
    }
    const jc = joinChoice(), cur = jc ? jc.dir.des : ad.dirs[0].des, type = jc ? jc.type : '';
    const d = ad.dirs.find(x => x.des === cur) || ad.dirs[0];
    const opts = ad.dirs.map(x => `<option value="${esc(x.des)}"${x.des === cur ? ' selected' : ''}>Runway ${esc(x.des)} · ${esc(window.Circuits.handWord(x.hand))} (UK AIP)</option>`).join('');
    const chip = (v, t) => `<button type="button" class="rc-chip${type === v ? ' on' : ''}" data-rc-join="${v}" aria-pressed="${type === v}">${t}</button>`;
    el.innerHTML = `<span class="rc-joinh">Circuit join at ${esc(name)}:</span>
      <select id="rc-joinrwy" aria-label="Runway and circuit direction to join">${opts}</select>
      <span class="rc-joinchips" role="group" aria-label="How you join the circuit">${chip('', 'Off')}${chip('overhead', 'Overhead')}${chip('downwind', 'Downwind')}${chip('straight', 'Straight-in')}</span>
      <small class="rc-joinnote">${type ? esc(JOIN_LABEL[type]) + ' · ' : ''}Circuit height: ${esc(d.height || 'Check with airfield')} · Illustrative circuit shape; follow the published procedure.</small>`;
  }
  function setJoin(des, type) {
    const ad = arrJoinDirs();
    S.join = type && ad.key ? { key: ad.key, des, type } : null;
    joinSave(S.join);
    simStopAudio();
    changed();
  }
  function changed(opts) {
    if (!S) return;
    if (S.route.wps && S.route.wps.length) S.routeDirty = true;
    saveRoute();
    analyseNow();
    renderPlan();
    renderAnalysis();
    if (S.tab === 'script') renderScript();
    if (S.map) {
      if (S.tab === 'simple' || S.tab === 'sim' || (opts && opts.altChanged)) drawAirspace();
      drawRoute();
      renderMapExtras();
      if (S.tab === 'sim') simPrepare();
    }
    syncMapClear();
    if (S.fly && window.FlyNav) window.FlyNav.routeChanged();
  }
  /* v72 Plan a Flight: what the moving map (js/fly-nav.js) may do with the route */
  function attachFly() {
    if (!S || !S.map || !window.FlyNav) return;
    window.FlyNav.attach({
      map: S.map,
      wps: () => (S ? S.route.wps : []),
      pendingArr: () => !!(S && S.pendingArr),
      setDep: (p) => { if (S) setDep(p); },
      setArr: (p) => { if (S) setArr(p); },
      loadWps: (wps) => { if (!S) return; pushUndo(); S.route.wps = wps.map(p => cleanTp(Object.assign({}, p, { stop: !!p.stop }))); S.route.legAlts = []; S.pendingArr = false; changed({ altChanged: true }); },
      fitRoute: () => fitRoute(),
      setAddMode: (on) => { if (S) setAddMode(on); },
      renderCard: () => { if (S) renderFlyCard(); }
    });
  }
  /* while following the GPS position, a tab change or full screen keeps the aircraft in view instead of fitting the route */
  function refit() {
    const A = S && S.fly && window.FlyNav && window.FlyNav._t.A;
    if (A && A.own && A.follow) { try { S.map.setView([A.own.lat, A.own.lon], Math.max(S.map.getZoom(), 8), { animate: false }); } catch (_) {} return; }
    if (S.route.wps.length >= 2) fitRoute();
  }
  /* Simple tab: distance / time pill at the top and a vertical profile strip along the bottom of the map */
  function renderMapExtras() {
    if (!S) return;
    const pill = document.getElementById('rc-nmpill'), mp = document.getElementById('rc-mprof');
    const A = S.analysis, on = S.tab === 'simple' && A && A.total > 0;
    if (pill) {
      pill.hidden = !on;
      if (on) { const mins = C().minutesAt(A.legs, A.total, GS_KT); pill.innerHTML = `<b>${A.total < 10 ? A.total.toFixed(1) : Math.round(A.total)} NM</b><span aria-hidden="true">▾</span><b>${Math.round(mins)} min</b>`; pill.setAttribute('aria-label', `Route ${A.total.toFixed(1)} nautical miles, about ${Math.round(mins)} minutes`); }
    }
    if (mp) { mp.hidden = !on; if (on) mp.innerHTML = miniProfile(A); }
    const stg = document.getElementById('rc-stage'); if (stg) stg.classList.toggle('rc-has-mprof', !!on);
  }
  function miniProfile(A) {
    /* drawn at the strip's real width so text is not stretched on a wide screen */
    const mpEl = document.getElementById('rc-mprof'), W = Math.max(300, Math.round((mpEl && mpEl.clientWidth) || 390)), H = 84, padL = 22, padR = 6, padT = 6, padB = 16;
    const maxAlt = Math.max(3000, Math.ceil((Math.max(...A.legs.map(l => l.alt)) + 1000) / 1000) * 1000);
    const x = s => padL + (W - padL - padR) * s / A.total, y = ft => padT + (H - padT - padB) * (1 - Math.min(ft, maxAlt) / maxAlt);
    let g = '';
    for (let f = 1000; f <= maxAlt; f += 1000) g += `<line x1="${padL}" x2="${W - padR}" y1="${y(f)}" y2="${y(f)}" stroke="#94a3b8" stroke-width=".5"/><text x="${padL - 3}" y="${y(f) + 3}" text-anchor="end" class="rc-mp-a">${f / 1000}</text>`;
    let b = '';
    A.airspace.forEach(it => {
      const k = it.kind, c = it.cls;
      const col = /CTR|CTA|TMA/.test(k) && c === 'A' ? ['#d9487a', .28] : /CTR|CTA|TMA/.test(k) ? ['#5867c8', .26] : k === 'ATZ' ? ['#c0265a', .2] : /^[DRP]$/.test(k) ? ['#e03a3a', .22] : k === 'MATZ' ? ['#7a5aa6', .12] : null;
      if (!col) return;
      const lo = C().limitFt(it.lo), hi = C().limitFt(it.hi); if (lo >= maxAlt) return;
      b += `<rect x="${x(it.sIn).toFixed(1)}" y="${y(hi).toFixed(1)}" width="${Math.max(1, x(it.sOut) - x(it.sIn)).toFixed(1)}" height="${Math.max(1, y(lo) - y(hi)).toFixed(1)}" fill="${col[0]}" fill-opacity="${col[1]}" stroke="${col[0]}" stroke-width="1"${k === 'ATZ' || k === 'MATZ' ? ' stroke-dasharray="1.5 2.5"' : ''}/>`;
    });
    let path = ''; A.legs.forEach((l, i) => { path += (i ? 'L' : 'M') + x(l.start).toFixed(1) + ' ' + y(l.alt).toFixed(1) + 'L' + x(l.end).toFixed(1) + ' ' + y(l.alt).toFixed(1); });
    let wp = ''; S.route.wps.forEach((p, i) => { const s0 = i === 0 ? 0 : A.legs[i - 1].end, xx = Math.min(W - 18, Math.max(padL + 12, x(s0))); wp += `<circle cx="${x(s0).toFixed(1)}" cy="${y(i === 0 ? A.legs[0].alt : A.legs[i - 1].alt).toFixed(1)}" r="3.2" fill="#fff" stroke="#5b1055" stroke-width="1.2"/><text x="${xx.toFixed(1)}" y="${H - 4}" text-anchor="middle" class="rc-mp-w">${esc(shortLabel(p, i))}</text>`; });
    /* each leg (section) has its own altitude: slide a finger up or down on it. The value shows while you slide. */
    const act = S.altDrag ? S.altDrag.i : -1;
    let legs = '';
    A.legs.forEach((l, i) => {
      const x0 = x(l.start), x1 = x(l.end), wd = x1 - x0, cx = (x0 + x1) / 2, yy = y(l.alt);
      const ft = Math.round(l.alt).toLocaleString('en-GB');
      if (i === act) legs += `<rect x="${x0.toFixed(1)}" y="${padT - 4}" width="${Math.max(1, wd).toFixed(1)}" height="${(H - padB - padT + 4).toFixed(1)}" fill="#e11fd2" fill-opacity=".14" stroke="#e11fd2" stroke-width="1"/>`;
      const txt = i === act ? `Leg ${i + 1}: ${ft} ft` : wd >= 62 ? `${ft} ft` : wd >= 40 ? ft : '';
      if (!txt) return;
      const tw = txt.length * (i === act ? 6.2 : 5.4) + 8, tx = Math.min(W - padR - tw / 2, Math.max(padL + tw / 2, cx)), ty = Math.max(padT + 1, yy - 15);
      legs += `<g class="rc-mp-leg${i === act ? ' on' : ''}"><rect x="${(tx - tw / 2).toFixed(1)}" y="${ty.toFixed(1)}" width="${tw.toFixed(1)}" height="${i === act ? 14 : 12}" rx="5"/><text x="${tx.toFixed(1)}" y="${(ty + (i === act ? 10.5 : 9)).toFixed(1)}" text-anchor="middle">${txt}</text></g>`;
    });
    S._mp = { W, padL, padR, total: A.total, legs: A.legs.map(l => [l.start, l.end]) };
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="100%" role="img" aria-label="Vertical profile of the route. Slide a finger up or down on a leg to set that leg's altitude">${g}${b}<path d="${path}" fill="none" stroke="#5b1055" stroke-width="5" stroke-linecap="round"/><path d="${path}" fill="none" stroke="#e11fd2" stroke-width="3.2" stroke-linecap="round"/>${wp}${legs}<text x="2" y="${padT + 7}" class="rc-mp-a">kft</text></svg>`;
  }

  /* Leg and airspace labels, placed in screen space so they never overlap each other, the turning points, the
     leg "+" handles or the line the plane flies along. Leg labels sit beside the line (not on it); airspace labels
     try several spots near where the route enters and are left out, lowest priority first, when nothing fits. */
  function placeLabels() {
    if (!S || !S.map) return;
    if (S.labLayer) S.labLayer.remove();
    const g = S.labLayer = L.layerGroup().addTo(S.map);
    const map = S.map, legs = S.route.wps.length >= 2 ? C().legs(S.route) : [], boxes = [];
    const sz = map.getSize();
    if (!sz.x) return;
    /* keep-out: the buttons and notes drawn over the map */
    const mr = map.getContainer().getBoundingClientRect();
    document.querySelectorAll('#rc-stamp, #rc-expand, #rc-keybtn, #rc-circbtn, #rc-moderow, #rc-fsbar, #rc-fsalt, #rc-toast, #rc-nmpill, #rc-mprof, #rc-simfab, #rc-simbadge, .fp-stack, .fp-back, #fp-sheet, #fn-nav, #fn-navbar, .rc-stage .leaflet-control-zoom, .rc-stage .leaflet-control-attribution').forEach(e => {
      const r = e.getBoundingClientRect(); if (!r.width || e.hidden || getComputedStyle(e).display === 'none') return;
      boxes.push({ x0: r.left - mr.left - 4, x1: r.right - mr.left + 4, y0: r.top - mr.top - 4, y1: r.bottom - mr.top + 4 });
    });
    const inside = b => b.x0 > 3 && b.x1 < sz.x - 3 && b.y0 > 3 && b.y1 < sz.y - 3;
    const hit = b => boxes.some(o => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
    const add = b => boxes.push(b);
    const at = (pt, w, h) => ({ x0: pt.x - w / 2, x1: pt.x + w / 2, y0: pt.y - h / 2, y1: pt.y + h / 2 });
    /* keep-out: turning points, "+" handles, and the route line itself (sampled) */
    S.route.wps.forEach(p => add(at(map.latLngToContainerPoint([p.lat, p.lon]), 34, 34)));
    legs.forEach(l => {
      const m = NC().along(l.from, l.to, 0.5); add(at(map.latLngToContainerPoint([m.lat, m.lon]), 30, 30));
      const a = map.latLngToContainerPoint([l.from.lat, l.from.lon]), b = map.latLngToContainerPoint([l.to.lat, l.to.lon]);
      const n = Math.max(2, Math.ceil(a.distanceTo(b) / 12));
      for (let k = 0; k <= n; k++) { const q = NC().along(l.from, l.to, k / n), c = map.latLngToContainerPoint([q.lat, q.lon]); add(at(c, 26, 26)); }
    });
    S.labelsHidden = 0;
    const put = (c, w, h, html, cls) => {
      const ll = map.containerPointToLatLng(c);
      L.marker(ll, { icon: L.divIcon({ className: cls, html, iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 800 }).addTo(g);
      add(at(c, w + 4, h + 4));
    };
    /* 1. leg labels: beside the line, on whichever side is free */
    legs.forEach(l => {
      if (l.dist < 2) return;
      const txt = `${pad3(l.trackM)}°M · ${fmtNm(l.dist)}`, w = txt.length * 7.4 + 16, h = 20;
      const a = map.latLngToContainerPoint([l.from.lat, l.from.lon]), b = map.latLngToContainerPoint([l.to.lat, l.to.lon]);
      const len = Math.max(1, a.distanceTo(b)); if (len < w * 0.8) return;
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, px = -uy, py = ux;
      const off = 22 + Math.abs(px) * w / 2 + Math.abs(py) * h / 2;
      for (const f of [0.3, 0.7, 0.2, 0.8]) {
        let done = false;
        for (const side of [1, -1]) {
          const c = L.point(a.x + (b.x - a.x) * f + px * off * side, a.y + (b.y - a.y) * f + py * off * side);
          const bx = at(c, w, h);
          if (hit(bx) || !inside(bx)) continue;
          put(c, w, h, `<span class="rc-leglab">${esc(txt)}</span>`, 'rc-leglab-wrap'); done = true; break;
        }
        if (done) break;
      }
    });
    /* 2. symbols already on the map (airfields, VRPs, beacons, obstacles) are keep-outs too */
    (S.ptBoxes || []).forEach(p => { const c = map.latLngToContainerPoint(p.ll); add({ x0: c.x - p.ax, x1: c.x - p.ax + p.w, y0: c.y - p.ay, y1: c.y - p.ay + p.h }); });
    if (!S.data) return;
    const z = map.getZoom(), tab = S.tab, C5 = window.Chart500;
    const chart = tab === 'caa' && !!C5, sky = (tab === 'simple' || tab === 'sim') && !!C5, sat = tab === 'sat';
    const vb = map.getBounds();
    const cw = chart ? 6.4 : 6.2;
    const box = lines => ({ w: Math.max(...lines.map(t => String(t).length)) * cw + 12, h: lines.length * (chart ? 13 : 15) + 6 });
    /* 3. airfield names (1:500,000 chart: name, ICAO code, frequency and elevation; Simple: name). Zoomed in (all
       tabs, Satellite too): each runway's numbers, length, width and surface from the UK AIP, or "Check with airfield" */
    const AL = window.AirfieldLayout, rwz = !!(AL && z >= AL.RWZ);
    if (chart || sky || (sat && rwz)) {
      const big = t => ['intl', 'ifr', 'apt', 'mil'].includes(t);
      S.data.apt.filter(a => vb.contains([a[2], a[3]]) && (isOsmApt(a) ? z >= (sky ? 10.5 : 10) : (z >= 9.5 || (big(a[4]) && z >= 8.5))))
        .sort((p, q) => (big(q[4]) - big(p[4])) || p[1].localeCompare(q[1])).forEach(a => {
          const c0 = map.latLngToContainerPoint([a[2], a[3]]);
          const info0 = rwz ? AL.infoLines(a, chart ? 'caa' : sat ? 'sat' : 'simple') : [];
          /* OpenStreetMap-only strips: say so, and that prior permission is likely needed */
          const info = rwz && isOsmApt(a) ? ['OpenStreetMap, not official', 'PPR likely: Check with airfield'].concat(info0.filter(t => !/^Check with airfield$/.test(t)).map(t => t.replace('Runways: OpenStreetMap, not official', 'Runway line: OpenStreetMap'))) : info0;
          const check = t => /Check with airfield|OpenStreetMap|PPR likely/.test(t);
          const fmtL = (t, k) => k ? (check(t) ? `<i class="rc-apchk">${esc(t)}</i>` : esc(t)) : `<b>${esc(t)}</b>`;
          let lines, html;
          if (chart) {
            const u = a[0] && S.data.ad && S.data.ad[a[0]], f = (u && u.aero && u.aero[1]) || (isOsmApt(a) && a[8].f) || '';
            lines = [airfieldLabel(shortName(a[1])).toUpperCase()];
            const ae = AL && AL.aipElev(a);  /* UK AIP AD 2.2 elevation where there is one */
            const el = ae != null ? String(ae) : a[6] > 0 ? String(a[6]) : '';  /* 0 in the source means "not given": left out */
            if (z >= 10) { const l2 = [a[0], f].filter(Boolean).join(' '); if (l2) lines.push(l2); if (el) lines.push(el); }
            else if (el) lines[0] += ' ' + el;
            lines = lines.concat(info);
            html = `<span class="c5-apl${a[4] === 'mil' || a[4] === 'heli_mil' ? ' c5-mil' : ''}">${lines.map(fmtL).join('<br>')}</span>`;
          } else if (sat) {
            lines = [airfieldLabel(shortName(a[1])) + (a[0] ? ' (' + a[0] + ')' : '')].concat(info);
            html = `<span class="sat-apl">${lines.map(fmtL).join('<br>')}</span>`;
          } else {
            lines = [airfieldLabel(shortName(a[1]))].concat(info);
            html = `<span class="sk-apl">${lines.map(fmtL).join('<br>')}</span>`;
          }
          const { w, h } = box(lines);
          let cands = [[14 + w / 2, 0], [-14 - w / 2, 0], [0, 13 + h / 2], [0, -13 - h / 2], [12 + w / 2, 12 + h / 2 - 6], [12 + w / 2, -12 - h / 2 + 6]];
          const ext0 = rwz && AL.extent(a), AE = window.AerodromeLayout, ad = rwz && AE && AE.layout(a);
          /* the layout includes the taxiways, aprons and buildings, not only the runways */
          const ext = ext0 && ad && ad.bbox ? [[Math.min(ext0[0][0], ad.bbox[0][0]), Math.min(ext0[0][1], ad.bbox[0][1])], [Math.max(ext0[1][0], ad.bbox[1][0]), Math.max(ext0[1][1], ad.bbox[1][1])]] : ext0;
          if (ext) {
            /* beside the whole runway layout, not on it */
            const p1 = map.latLngToContainerPoint(ext[0]), p2 = map.latLngToContainerPoint(ext[1]);
            const x0 = Math.min(p1.x, p2.x) - c0.x, x1 = Math.max(p1.x, p2.x) - c0.x, y0 = Math.min(p1.y, p2.y) - c0.y, y1 = Math.max(p1.y, p2.y) - c0.y;
            const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
            cands = [[x1 + 26 + w / 2, ym], [x0 - 26 - w / 2, ym], [xm, y1 + 24 + h / 2], [xm, y0 - 24 - h / 2],
              [x1 + 26 + w / 2, y1 - h / 2], [x1 + 26 + w / 2, y0 + h / 2], [x0 - 26 - w / 2, y1 - h / 2], [x0 - 26 - w / 2, y0 + h / 2]];
            /* then a widening search around the layout, so the name is never dropped just because the route passes close by */
            const xs = [xm, sz.x / 2 - c0.x, w / 2 + 10 - c0.x, sz.x - w / 2 - 10 - c0.x];
            for (let k = 0; k <= 8; k++) for (const sy of [1, -1]) for (const dx of xs) cands.push([dx, (sy > 0 ? y1 + 24 + h / 2 : y0 - 24 - h / 2) + sy * 22 * k]);
          }
          for (const [dx, dy] of cands) { const c = L.point(c0.x + dx, c0.y + dy), bx = at(c, w, h); if (inside(bx) && !hit(bx)) { put(c, w, h, html, 'rc-asplab-wrap'); break; } }
        });
    }
    /* 3b. radio beacon boxes (1:500,000 chart): ident over frequency, e.g. "HEN" / "433.5" */
    (chart ? (S.navLabs || []) : []).forEach(n => {
      const w = Math.max(n.t.length, (n.f || '').length) * 6.6 + 12, h = 30, c0 = map.latLngToContainerPoint(n.ll);
      for (const [dx, dy] of [[12 + w / 2, -12], [-12 - w / 2, -12], [12 + w / 2, 12], [-12 - w / 2, 12], [0, 20], [0, -20]]) {
        const c = L.point(c0.x + dx, c0.y + dy), bx = at(c, w, h);
        if (inside(bx) && !hit(bx)) { put(c, w, h, n.html, 'rc-asplab-wrap'); break; }
      }
    });
    /* 4. LARS notes (UK AIP ENR 1.6): "FARNBOROUGH LARS NORTH 132.800", placed in the service area */
    if (chart && z >= 8.5 && S.data.lars) {
      S.data.lars.forEach(x => {
        const nm = x.u.toUpperCase(), lines = /LARS/.test(nm) ? [nm.replace(/ LARS.*/, ''), nm.replace(/^.*?(LARS.*)$/, '$1'), x.f] : [nm, 'LARS ' + x.f];
        const { w, h } = box(lines);
        const pts = [];
        if (x.g) {
          /* Farnborough sectors: a free spot inside the sector, near the middle of the screen */
          const ring = []; for (let k = 0; k + 1 < x.g.length; k += 2) ring.push([x.g[k], x.g[k + 1]]);
          const inR = (la, lo) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [yi, xi] = ring[i], [yj, xj] = ring[j]; if (((yi > la) !== (yj > la)) && (lo < (xj - xi) * (la - yi) / (yj - yi) + xi)) c = !c; } return c; };
          const cand = [];
          for (let gx = 0.12; gx < 0.95; gx += 0.12) for (let gy = 0.12; gy < 0.95; gy += 0.08) { const ll = map.containerPointToLatLng([sz.x * gx, sz.y * gy]); if (inR(ll.lat, ll.lng)) cand.push([ll.lat, ll.lng, Math.hypot(gx - 0.5, gy - 0.5)]); }
          cand.sort((p, q) => p[2] - q[2]).forEach(c => pts.push([c[0], c[1]]));
        } else if (x.lp) pts.push(x.lp);
        else if (x.r) [180, 0, 90, 270, 135, 225, 45, 315].forEach(br => { const d = x.r * 0.55, r = br * Math.PI / 180; pts.push([x.p[0] + d / 60 * Math.cos(r), x.p[1] + d / 60 * Math.sin(r) / Math.cos(x.p[0] * Math.PI / 180)]); });
        for (const ll of pts) {
          if (!vb.contains(ll)) continue;
          const c = map.latLngToContainerPoint(ll), bx = at(c, w, h);
          if (inside(bx) && !hit(bx)) { put(c, w, h, `<span class="c5-lars" title="${esc(x.h || '')}">${lines.map(esc).join('<br>')}</span>`, 'rc-asplab-wrap'); break; }
        }
      });
    }
    /* 5. airspace labels: class, vertical limits and frequency; fewer when zoomed out, never overlapping */
    const T = chart ? { CTA: 7, D: 8, Z: 7.5, MATZ: 8.5, ATZ: 10 } : { CTA: 7, D: 8.5, Z: 8, MATZ: 9, ATZ: 9.5 };
    const minZ = a => /CTR|CTA|TMA/.test(a.k) ? T.CTA : /^[DRP]$/.test(a.k) ? T.D : /TMZ|RMZ/.test(a.k) ? T.Z : a.k === 'MATZ' ? T.MATZ : a.k === 'ATZ' ? T.ATZ : 99;
    const onRoute = new Set((S.analysis ? S.analysis.airspace : []).filter(x => x.vertical === 'inside' || (x.vertical === 'below' && x.margin <= 1000)).map(x => x.a));
    const cat = a => a.k === 'CTR' ? 1 : (/CTA|TMA/.test(a.k) && a.c === 'A') ? 2 : (/CTA|TMA/.test(a.k) && /[BCD]/.test(a.c)) ? 3 : /^[DRP]$/.test(a.k) ? 4 : /TMZ|RMZ/.test(a.k) ? 5 : a.k === 'MATZ' ? 6 : a.k === 'ATZ' ? 7 : 8;
    const ringPx = a => C().ringOf(a).map(p => map.latLngToContainerPoint([p.lat, p.lon]));
    const items = [];
    (S.aspList || []).forEach(a => {
      if (z < minZ(a)) return;
      const bb = a._bb; if (!bb || bb[2] < vb.getSouth() || bb[0] > vb.getNorth() || bb[3] < vb.getWest() || bb[1] > vb.getEast()) return;
      const p0 = map.latLngToContainerPoint([bb[0], bb[1]]), p1 = map.latLngToContainerPoint([bb[2], bb[3]]);
      const area = Math.abs(p1.x - p0.x) * Math.abs(p1.y - p0.y);
      if (area < 300) return;
      items.push({ a, r: (onRoute.has(a) ? 0 : 10) + cat(a), area });
    });
    items.sort((p, q) => p.r - q.r || q.area - p.area);
    const maxN = z < 7.5 ? 10 : z < 8.5 ? 18 : z < 9.5 ? 28 : 40;
    let shown = 0;
    const svcTxt = a => { const v = svcFor(a); return v ? v.cs + (v.f ? ' ' + v.f : ' (check AIP)') : ''; };
    const fmtSky = lim => lim[1] === 'SFC' ? 'SFC' : lim[1] === 'FL' ? 'FL' + lim[0] : Number(lim[0]).toLocaleString('en-GB');
    for (const it of items) {
      if (shown >= maxN) { S.labelsHidden++; continue; }
      const a = it.a;
      let lines, html, cls = 'rc-asplab-wrap';
      if (chart) {
        const nm = C5.shortName(a), lim = C5.limitsChart(a), f = z >= 9 ? svcTxt(a) : '';
        if (/CTR|CTA|TMA/.test(a.k)) {
          const k = a.c === 'A' ? 'A' : 'D';
          if (a.c === 'A') { lines = [nm + ' AA ' + lim]; html = `<span class="c5-asp c5-${k}"><b>${esc(nm)}</b> <i>${esc(a.c)}</i> <b>${esc(lim)}</b></span>`; }
          else { lines = [nm + ' DD', lim].concat(f ? [f] : []); html = `<span class="c5-asp c5-${k}"><b>${esc(nm)}</b> <i>${esc(a.c || '?')}</i><br><b>${esc(lim)}</b>${f ? `<br><small>${esc(f)}</small>` : ''}</span>`; }
        } else if (/^[DRP]$/.test(a.k)) { const t = C5.drpLabel(a); lines = [t]; html = `<span class="c5-asp c5-drp"><b>${esc(t)}</b></span>`; }
        else if (/TMZ|RMZ/.test(a.k)) { const ff = a.k === 'RMZ' ? svcTxt(a) : ''; lines = [a.k + ' ' + lim].concat(ff ? [ff] : []); html = `<span class="c5-asp c5-${a.k.toLowerCase()}"><i>${a.k}</i> <b>${esc(lim)}</b>${ff ? `<br><small>${esc(ff)}</small>` : ''}</span>`; }
        else if (a.k === 'MATZ') { lines = [nm + ' MATZ', lim].concat(f ? [f] : []); html = `<span class="c5-asp c5-matz"><b>${esc(nm)} MATZ</b><br>${esc(lim)}${f ? `<br><small>${esc(f)}</small>` : ''}</span>`; }
        else { lines = ['ATZ ' + lim]; html = `<span class="c5-asp c5-atz">ATZ ${esc(lim)}</span>`; }
      } else {
        const tag = /CTR|CTA|TMA/.test(a.k) ? (a.c || '?') : /^[DRP]$/.test(a.k) ? C5 ? C5.shortName(a) : a.k : a.k;
        const lim = fmtSky(a.lo) + '–' + fmtSky(a.hi) + (a.hi[1] === 'FL' ? '' : ' ft');
        let nm = shortAsp(a.n).replace(/^London (Gatwick|Luton|Stansted|City) /, '$1 ').replace(/ Air Park\/Booker/, '');
        if (/^[DRP]$/.test(a.k)) nm = C().titleCase(String(a.n).replace(/^EG[DRP]\d+[A-Z]?\s*/i, '')) || C().KIND_NAME[a.k] || '';
        const f = z >= 10 || (onRoute.has(a) && z >= 9) ? svcTxt(a) : '';
        const showNm = z >= 9.5 || /^[DRP]$/.test(a.k) && z >= 9;
        lines = [tag + ' ' + lim].concat(showNm ? [nm] : [], f ? [f] : []);
        const kc = /CTR|CTA|TMA/.test(a.k) ? (a.c === 'A' ? 'A' : a.k === 'CTR' ? 'CTR' : 'D') : /^[DRP]$/.test(a.k) ? 'drp' : a.k.toLowerCase();
        html = `<span class="sk-asp sk-${kc}${sat ? ' sk-sat' : ''}"><b class="sk-tag">${esc(tag)}</b> ${esc(lim)}${showNm || f ? `<br><small>${showNm ? esc(nm) : ''}${showNm && f ? '<br>' : ''}${f ? esc(f) : ''}</small>` : ''}</span>`;
      }
      const bx0 = box(lines), w = bx0.w + (sky || sat ? 8 : 4), h = bx0.h;
      /* candidates: just inside the boundary (like the paper chart), sampled every ~90 px along the edge */
      const pts = ringPx(a), cands = [];
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; pts.forEach(p => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
      const inA = (x, y) => { const ll = map.containerPointToLatLng([x, y]); return pointInAsp(a, ll.lat, ll.lng); };
      if ((x1 - x0) < w * 1.2 || (y1 - y0) < h * 1.8) {
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        cands.push(L.point(cx, y0 - h / 2 - 3), L.point(cx, y1 + h / 2 + 3), L.point(x1 + w / 2 + 3, cy), L.point(x0 - w / 2 - 3, cy));
        if ((x1 - x0) > w + 10 && (y1 - y0) > h + 10) cands.unshift(L.point(cx, cy));
      } else {
        let acc = 45;
        for (let k = 0; k < pts.length && cands.length < 120; k++) {
          const p = pts[k], q = pts[(k + 1) % pts.length], Lseg = p.distanceTo(q);
          if (!Lseg) continue;
          while (acc < Lseg && cands.length < 120) {
            const t = acc / Lseg, mx = p.x + (q.x - p.x) * t, my = p.y + (q.y - p.y) * t;
            acc += 45;
            if (mx < -10 || mx > sz.x + 10 || my < -10 || my > sz.y + 10) continue;
            let nx = -(q.y - p.y) / Lseg, ny = (q.x - p.x) / Lseg;
            if (!inA(mx + nx * 8, my + ny * 8)) { nx = -nx; ny = -ny; if (!inA(mx + nx * 8, my + ny * 8)) continue; }
            const off = (chart ? (z >= 9 ? 13 : 9) : 12) + Math.abs(nx) * w / 2 + Math.abs(ny) * h / 2;
            const c = L.point(mx + nx * off, my + ny * off);
            if (inA(c.x, c.y)) cands.push(c);
          }
          acc -= Lseg;
        }
        const cx = sz.x / 2, cy = sz.y / 2;
        cands.sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy));
        /* then free spots further inside (on a grid over the visible part) */
        const gx0 = Math.max(0, x0), gx1 = Math.min(sz.x, x1), gy0 = Math.max(0, y0), gy1 = Math.min(sz.y, y1);
        if (gx1 > gx0 && gy1 > gy0) for (let gy = gy0 + h / 2 + 4; gy < gy1 - h / 2; gy += 24) for (let gx = gx0 + w / 2 + 4; gx < gx1 - w / 2; gx += 30) { if (inA(gx, gy)) cands.push(L.point(gx, gy)); if (cands.length > 260) break; }
      }
      const c = cands.find(c => { const b = at(c, w, h); return inside(b) && !hit(b); });
      if (!c) { S.labelsHidden++; continue; }
      put(c, w, h, html, cls); shown++;
    }
  }
  function shortLabel(p, i) { return p.icao || ('Point ' + i); }
  function fillIfIdle(id, text) {
    const el = document.getElementById(id);
    if (!el || document.activeElement === el) return;
    if (el.value !== text) el.value = text;
  }
  function paintSuggest(input, sug, onPick) {
    if (!sug) return;
    const res = searchAirfields(input.value);
    if (!res.length) { sug.hidden = true; sug.innerHTML = ''; return; }
    sug.innerHTML = res.map((r, i) => `<button type="button" class="rc-sug" role="option" data-i="${i}"><b>${esc(r.name)}</b> <span>${esc(r.icao || '')}</span><small>${esc(r.src)}</small></button>`).join('');
    sug.hidden = false;
    sug.querySelectorAll('.rc-sug').forEach(btn => btn.addEventListener('click', ev => {
      ev.preventDefault(); ev.stopPropagation();
      const r = res[Number(btn.getAttribute('data-i'))];
      onPick(wpFromHit(r));
      sug.hidden = true; sug.innerHTML = '';
    }));
  }
  function bindSearchInput(input, onPick) {
    if (!input || input._rcBound) return;
    input._rcBound = true;
    const box = input.closest('.rc-search');
    const sug = box && box.querySelector('.rc-suggest');
    const paint = () => paintSuggest(input, sug, onPick);
    input.addEventListener('input', paint);
    input.addEventListener('focus', paint);
  }
  function renderPlan() {
    const w = S.route.wps;
    const ol = document.getElementById('rc-wps');
    const tag = (i) => wpTag(i, w);
    if (ol) ol.innerHTML = w.length ? w.map((p, i) => `<li class="rc-wp-row"><span class="rc-wp-n${i === 0 || i === w.length - 1 ? ' end' : ''}${p.stop ? ' stop' : ''}">${tag(i)}</span>
        <span class="rc-wp-name">${esc(ptLabel(p, i, w))}${p.stop ? ' <small class="rc-stop-lab">stop-off</small>' : ''}${p.icao ? ' <small>' + esc(p.icao) + '</small>' : ''}${p.src === 'openAIP' ? '<small class="rc-chk">Not in the UK AIP: position and details from openAIP. Check with airfield.</small>' : p.src === 'OpenStreetMap' ? '<small class="rc-chk">' + esc(OSM_AD_NOTE) + '.</small>' : (p.src === 'Visual reporting point' ? '<small class="rc-chk">Visual reporting point (VRP). Check with airfield.</small>' : '')}</span>
        <button type="button" class="rc-x" data-rc-del="${i}" aria-label="Remove ${esc(ptLabel(p, i, w))}">×</button></li>`).join('')
      : '';
    const depTxt = (S.pendingArr || !w.length) ? '' : (w[0].short || ((w[0].name || '') + (w[0].icao ? ' (' + w[0].icao + ')' : '')));
    const arrTxt = (!w.length) ? '' : (S.pendingArr || w.length >= 2) ? (w[w.length - 1].short || ((w[w.length - 1].name || '') + (w[w.length - 1].icao ? ' (' + w[w.length - 1].icao + ')' : ''))) : '';
    fillIfIdle('rc-q-dep', depTxt);
    fillIfIdle('rc-q-arr', arrTxt);
    const add = document.getElementById('rc-addstop');
    if (add) add.disabled = !(w.length >= 2 && !S.pendingArr);
    const stopsEl = document.getElementById('rc-stops');
    if (stopsEl) {
      const stops = [];
      w.forEach((p, i) => { if (i > 0 && i < w.length - 1 && p.stop) stops.push({ p, i }); });
      const focused = document.activeElement && stopsEl.contains(document.activeElement) ? document.activeElement.id : '';
      if (!focused) {
        stopsEl.innerHTML = stops.map((s, k) => `<div class="rc-stop-row" data-rc-stop-i="${s.i}">
          <div class="rc-search" data-rc-end="stop-${s.i}">
            <label for="rc-q-stop-${k}">Stop-off ${k + 1}</label>
            <input type="search" id="rc-q-stop-${k}" class="rc-q" value="${esc(s.p.name || '')}${s.p.icao ? ' (' + esc(s.p.icao) + ')' : ''}" autocomplete="off" spellcheck="false" aria-label="Stop-off ${k + 1}" aria-controls="rc-suggest-stop-${k}">
            <div id="rc-suggest-stop-${k}" class="rc-suggest" role="listbox" hidden></div>
          </div>
          <button type="button" class="rc-x" data-rc-del="${s.i}" aria-label="Remove stop-off ${esc(s.p.name || '')}">×</button>
        </div>`).join('');
        stops.forEach((s, k) => bindSearchInput(document.getElementById('rc-q-stop-' + k), p => replaceStop(s.i, p)));
      }
    }
    const v = document.getElementById('rc-alt-v'); if (v) v.textContent = fmtFt(S.route.alt);
    const fv = document.getElementById('rc-fs-alt-v'); if (fv) fv.textContent = fmtFt(S.route.alt);
    const r = document.getElementById('rc-alt-r'); if (r) r.value = S.route.alt;
    const sum = document.getElementById('rc-summary');
    const L_ = C().legs(S.route);
    const secs = C().sectors(S.route);
    if (sum) {
      if (!L_.length) sum.innerHTML = '<p class="rc-sub">Add a departure and an arrival to see the legs.</p>';
      else {
        const tot = L_[L_.length - 1].end;
        const anyBad = L_.some(l => l.wt && !l.wt.ok);
        const mins = anyBad ? null : C().minutesAt(L_, tot, GS_KT);
        const fuel = mins == null ? null : C().fuelLitres(mins, S.route.fuelLph);
        const v0 = L_[0].variation, vMin = Math.min(...L_.map(l => l.variation)), vMax = Math.max(...L_.map(l => l.variation));
        const vTxt = (v) => Math.abs(v).toFixed(1) + '°' + (v >= 0 ? 'E' : 'W');
        const hm = (m) => m == null || !isFinite(m) ? '—' : (m >= 60 ? Math.floor(m / 60) + ' h ' + Math.round(m % 60) + ' min' : Math.round(m) + ' min');
        const fl = (n) => n == null || !isFinite(n) ? '—' : (n < 10 ? n.toFixed(1) : Math.round(n)) + ' L';
        const windTxt = S.route.wind.kt > 0 ? `${pad3(S.route.wind.dir)}°${S.route.wind.ref} / ${S.route.wind.kt}\u00a0kt` : 'still\u00a0air';
        const hdg = (L) => { const l = L[0]; const ok = l && l.wt && l.wt.ok; return ok ? pad3(l.headingM) + '°M' : '—'; };
        const secMins = (sec) => anyBad ? null : C().minutesAt(sec.legs, sec.dist, GS_KT);
        const legBox = (l, i, title) => { const ok = l.wt && l.wt.ok; const wca = ok ? (Math.round(l.wca) === 0 ? '0°' : (l.wca > 0 ? Math.round(l.wca) + '° R' : Math.round(-l.wca) + '° L')) : '—';
          return `<div class="rc-leg">
          <div class="rc-leg-h"><b>${esc(title)}</b>
            <span class="rc-legalt"><button type="button" class="rc-mini" data-rc-legalt="${i}" data-d="-500" aria-label="Segment ${i + 1} 500 feet lower">−</button><span>${fmtFt(l.alt)}</span><button type="button" class="rc-mini" data-rc-legalt="${i}" data-d="500" aria-label="Segment ${i + 1} 500 feet higher">+</button></span></div>
          <div class="rc-leg-g">
            <div><small>Distance</small><b>${l.dist.toFixed(1)} NM</b></div>
            <div><small>True track (TT)</small><b>${pad3(l.track)}°T</b></div>
            <div><small>Variation (Var)</small><b>${vTxt(l.variation)}</b></div>
            <div><small>Magnetic track (MT)</small><b>${pad3(l.trackM)}°M</b></div>
            <div><small>Wind correction (WCA)</small><b>${wca}</b></div>
            <div class="rc-leg-key"><small>Heading to fly (HDG)</small><b>${ok ? pad3(l.headingM) + '°M' : '—'}</b></div>
            <div><small>Groundspeed (GS)</small><b>${ok ? Math.round(l.gs) + ' kt' : '—'}</b></div>
            <div><small>Time</small><b>${ok ? hm(l.minutes) : '—'}</b></div>
          </div></div>`; };
        const totHtml = `<div class="rc-tot"><div><b>${fmtNm(tot)}</b><span>total distance</span></div><div><b>${secs.length > 1 ? secs.length + ' legs' : L_.length + ' segment' + (L_.length > 1 ? 's' : '')}</b><span>${secs.length > 1 ? 'via ' + (secs.length - 1) + ' stop-off' + (secs.length > 2 ? 's' : '') : 'in the nav log'}</span></div><div><b>${hm(mins)}</b><span>flying time</span><span class="rc-tot-sub">TAS ${S.route.tas}\u00a0kt, ${esc(windTxt)}</span></div><div><b>${fl(fuel)}</b><span>estimated fuel</span><span class="rc-tot-sub">at ${S.route.fuelLph || C().DEF_FUEL_LPH}\u00a0L/h</span></div></div>
        ${anyBad ? '<p class="rc-warnline">⚠ ' + esc(L_.find(l => l.wt && !l.wt.ok).wt.reason) + '</p>' : ''}`;
        let body;
        if (secs.length <= 1) {
          body = `<div class="rc-navlog">${L_.map((l, i) => legBox(l, i, 'Leg ' + (i + 1) + ': ' + shortLabel(l.from, i) + ' → ' + shortLabel(l.to, i + 1))).join('')}</div>`;
        } else {
          const overview = `<ul class="rc-legs-overview">${secs.map(sec => `<li>${esc(sec.title)}</li>`).join('')}</ul>`;
          body = overview + secs.map((sec, k) => {
            const m = secMins(sec), fu = m == null ? null : C().fuelLitres(m, S.route.fuelLph);
            const via = sec.legs.length > 1 ? ' via ' + (sec.legs.length - 1) + ' point' + (sec.legs.length > 2 ? 's' : '') : '';
            return `<div class="rc-sector">
              <h4 class="rc-sector-h">${esc(sec.title)}</h4>
              <div class="rc-sector-g">
                <div><small>Distance</small><b>${fmtNm(sec.dist)}</b></div>
                <div><small>Magnetic heading (HDG)</small><b>${hdg(sec.legs)}${via}</b></div>
                <div><small>Time</small><b>${hm(m)}</b></div>
                <div><small>Estimated fuel</small><b>${fl(fu)}</b></div>
              </div>
              <div class="rc-navlog">${sec.legs.map((l, j) => legBox(l, sec.i0 + j, shortLabel(l.from, sec.i0 + j) + ' → ' + shortLabel(l.to, sec.i0 + j + 1))).join('')}</div>
            </div>`;
          }).join('');
        }
        sum.innerHTML = totHtml + body +
        `<p class="rc-sub">Magnetic variation on this route: ${vMin === vMax ? vTxt(v0) : vTxt(vMin) + ' to ' + vTxt(vMax)}.</p>`;
      }
    }
    renderProfile();
    if (S.fly) renderFlyCard();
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
      const u = C().airfieldUnit(wp, d, S.data.asp, S.data.ad, role === 'arr' ? 'join' : null);
      const uc = role === 'arr' ? C().airfieldUnit(wp, d, S.data.asp, S.data.ad) : null;
      const dd = wp.icao && d && d[wp.icao];
      const lines = [];
      const lab = role === 'dep' ? 'Departure radio' : 'Arrival radio';
      lines.push(u ? `${lab}: <b>${esc(u.cs)} ${u.f ? esc(u.f) + ' MHz' : '</b>(frequency: check the chart and UK AIP AD 2.18)<b>'}</b> <small>(${u.src === 'openAIP' ? 'openAIP: confirm in the UK AIP' : esc(u.why || 'UK AIP data: confirm it is current')})</small>` : `${lab}: check with the airfield and the UK AIP AD 2.`);
      if (uc && u && (uc.cs !== u.cs || uc.f !== u.f)) lines.push(`Circuit: <b>${esc(uc.cs)} ${uc.f ? esc(uc.f) + ' MHz' : ''}</b> <small>(${esc(uc.why || 'UK AIP')})</small>`);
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
    const sec = (n, cls, title, sub, body) => `<section class="rc-sec ${cls}" aria-labelledby="rc-sec-t${n}"><header class="rc-sec-h"><span class="rc-sec-n" aria-hidden="true">${n}</span><div class="rc-sec-hh"><h4 class="rc-sec-t" id="rc-sec-t${n}">${title}</h4><p class="rc-sec-s">${sub}</p></div></header>${body}</section>`;
    el.innerHTML = `<h3 class="rc-h rc-h-main">Route check at ${fmtFt(S.route.alt)}</h3>
      ${sec(1, 'rc-sec-asp', 'Airspace you enter or fly under', 'In route order, with its limits and whether you are inside or below it', `<ul class="rc-list">${aspHtml}</ul>`)}
      ${sec(2, 'rc-sec-nt', 'NOTAMs along your route', 'Within 5 NM, next 24 hours', `<ul class="rc-list">${ntHtml}</ul>`)}
      ${sec(3, 'rc-sec-warn', 'Warnings', 'Danger, restricted and prohibited areas, Aerodrome Traffic Zones (ATZs) and Military ATZs (MATZs)', `<ul class="rc-list">${warnRows.length ? warnRows.join('') : '<li class="rc-row">None on or near this line.</li>'}</ul>`)}
      ${sec(4, 'rc-sec-proc', 'Procedures to follow', 'In route order, with the source for each', `<ol class="rc-procs">${procs.map(p => `<li><div class="rc-row-h">${at(p.at)}<b>${p.title}</b></div><ul>${p.lines.map(l => `<li>${l}</li>`).join('')}</ul><p class="rc-src">Source: ${esc(p.src)}</p></li>`).join('')}</ol>`)}`;
  }

  function renderKey() {
    const el = document.getElementById('rc-key');
    if (!el || !S) return;
    const t = S.tab;
    const sw = (st, lab) => `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><rect x="2" y="2" width="30" height="12" rx="2" fill="${st.fillColor || 'none'}" fill-opacity="${st.fillOpacity || 0}" stroke="${st.color}" stroke-width="${Math.min(2.6, st.weight)}" ${st.dashArray ? `stroke-dasharray="${st.dashArray}" stroke-linecap="round"` : ''}/></svg>${lab}</li>`;
    const ex = (k, c) => styleFor({ k, c }, t);
    /* runway layouts, shown when zoomed in */
    const AL = window.AirfieldLayout;
    const rwSw = (cls, src, lab) => `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true">${t === 'sat' ? '<rect x="0" y="0" width="34" height="16" fill="#4b5b3a"/>' : ''}<g transform="translate(0 2)">${AL.keySvg(t === 'caa' ? 'caa' : t, cls, src).replace(/width="34" height="12"/, 'width="34" height="12"')}</g></svg><span>${lab}</span></li>`;
    const AEL = window.AerodromeLayout;
    const adSw = (kind, lab) => `<li>${AEL.keySvg(t, kind)}<span>${lab}</span></li>`;
    const adKey = AEL ? `${adSw('taxi', 'Taxiway, hard surface (asphalt, concrete): dark strip with a yellow centreline')}
      ${adSw('grass', 'Taxiway, grass or unpaved: green strip')}
      ${adSw('unk', 'Taxiway, surface not mapped: grey strip, no centreline')}
      ${adSw('apron', 'Apron or parking area')}
      ${adSw('hangar', 'Hangars and other buildings')}
      ${adSw('term', 'Terminal building, control tower (dot = tower only mapped as a point)')}
      ${adSw('boundary', 'Aerodrome boundary (dashed)')}
      ${adSw('label', 'Taxiway letter (black on yellow, like the airfield signs); yellow dots at the runway edge are holding positions')}
      ${adSw('windsock', 'Windsock: a fixed mast, shown only where OpenStreetMap maps a precise point. The sock is drawn pointing right and does not show the wind. <b>OpenStreetMap, not official / Check with airfield.</b> If no sock is shown, its position is not known for certain')}
      <li class="rc-key-n"><span><b>OpenStreetMap, not official / Check with airfield.</b></span></li>` : '';
    /* v69: circuits (the Circuits button, from the runway zoom) */
    const cc = circColors(t);
    const circKey = `<li class="rc-key-n"><span><b>Circuits</b> (tap <b>Circuits</b> on the map when zoomed in close to an aerodrome)</span></li>
      <li><svg width="44" height="22" viewBox="0 0 44 22" aria-hidden="true"><rect x="4" y="4" width="36" height="14" fill="none" stroke="${cc.casing}" stroke-width="5"/><rect x="4" y="4" width="36" height="14" fill="none" stroke="${cc.line}" stroke-width="2.6"/></svg><span>Circuit direction (left-hand (LH) or right-hand (RH)) and height from the UK AIP AD 2.20 / AD 2.22 (AIRAC 2612), with arrows when only one direction is drawn. <b>${esc(window.Circuits ? window.Circuits.NOTE : 'Illustrative circuit shape: follow the published procedure')}</b>: the size and corners are a generic example, not the published pattern</span></li>
      <li><svg width="44" height="22" viewBox="0 0 44 22" aria-hidden="true"><rect x="4" y="4" width="36" height="14" fill="none" stroke="${cc.casing}" stroke-width="5" stroke-dasharray="7 5"/><rect x="4" y="4" width="36" height="14" fill="none" stroke="${cc.line}" stroke-width="2.6" stroke-dasharray="7 5"/></svg><span>Dashed on both sides: <b>Variable: as notified by the airfield</b></span></li>
      <li class="rc-key-n"><span><b>Circuit: Check with airfield</b>: no circuit direction published in the UK AIP (or not clear enough to draw), so nothing is drawn. This includes every OpenStreetMap-only strip</span></li>${t === 'sim' ? `
      <li><svg width="44" height="22" viewBox="0 0 44 22" aria-hidden="true"><path d="M3 11H41" stroke="#fff" stroke-width="7" stroke-linecap="round"/><path d="M3 11H41" stroke="#a21caf" stroke-width="3.5" stroke-dasharray="10 7"/></svg><span><b>Radio sim, Circuit join:</b> the join and circuit you chose under the map (overhead, downwind or straight-in), flown by the plane. Only offered where the UK AIP publishes the circuit direction. Illustrative circuit shape; follow the published procedure</span></li>` : ''}`;
    /* v66: aerodrome symbols, drawn by the same functions as the map */
    const apSym = r => t === 'caa' && window.Chart500 ? aptIconChart(r) : (t === 'simple' || t === 'sim') && window.Chart500 ? aptIconSky(r) : aptIcon(r, t);
    const apLi = (r, lab) => `<li class="rc-key-ap"><span class="rc-key-apsym"${t === 'sat' ? ' style="background:#4b5b3a"' : ''}>${apSym(r)}</span><span>${lab}</span></li>`;
    const osmR = k => ['', '', 0, 0, k, null, 0, 0, { s: 'osm' }];
    const apKey = `<li class="rc-key-n"><span><b>Aerodromes</b></span></li>
      ${apLi(['', '', 0, 0, 'civil', 60, 0, 0], 'Aerodrome (UK AIP / openAIP)')}
      ${apLi(['', '', 0, 0, 'ul', null, 0, 0], 'Microlight site (openAIP)')}
      ${apLi(['', '', 0, 0, 'glider', null, 0, 0], 'Gliding site (openAIP)')}
      ${apLi(osmR('strip'), '<b>Dashed ring, S:</b> farm strip or private strip mapped only in OpenStreetMap')}
      ${apLi(osmR('ul'), '<b>Dashed ring, M:</b> microlight site mapped only in OpenStreetMap')}
      ${apLi(osmR('glider'), '<b>Dashed ring, glider:</b> gliding site mapped only in OpenStreetMap')}
      <li class="rc-key-n"><span>Dashed ring: <b>openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield.</b> Shown from closer zoom levels so the wider chart stays clear.</span></li>`;
    const rwKey = AL ? `${rwSw('paved', 'aip', 'Runway, paved (asphalt or concrete): dark strip at its true width, dashed white centreline, white threshold bars, runway numbers painted at each end, arrows where the threshold is displaced')}
      ${rwSw('grass', 'aip', 'Runway, grass: green strip with white edge and corner markers and the runway numbers')}
      ${rwSw('other', 'aip', 'Runway, other surface (for example gravel, sand, or asphalt and grass)')}
      ${adKey}
      ${circKey}` : '';
    if (window.Chart500 && t !== 'sat') {
      const sw2 = (k, c, lab) => {
        const st = Chart500.aspStyle({ k, c, n: '' }, t === 'caa' ? 'chart' : 'sky');
        const band = st.band ? `<rect x="${2 + st.bw / 4}" y="${2 + st.bw / 4}" width="${30 - st.bw / 2}" height="${12 - st.bw / 2}" fill="none" stroke="${st.band}" stroke-width="${st.bw / 2}"/>` : st.hatch ? `<rect x="4.5" y="4.5" width="25" height="7" fill="none" stroke="${st.hatch}" stroke-width="4" stroke-dasharray="1.5 1.5"/>` : '';
        return `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true">${st.fill ? `<rect x="2" y="2" width="30" height="12" fill="${st.fill}"/>` : ''}${band}<rect x="2" y="2" width="30" height="12" fill="none" stroke="${st.line}" stroke-width="${Math.min(2.4, st.lw)}" ${st.dash ? `stroke-dasharray="${st.dash.map(v => v < 1 ? 0.1 : v).join(' ')}" stroke-linecap="round"` : ''}/></svg>${lab}</li>`;
      };
      const mini = t !== 'caa';
      el.innerHTML = `<p class="rc-key-h">Key: ${esc(TABS.find(x => x.id === t).t)}</p><ul>
        ${sw2('TMA', 'A', 'Class A: no VFR (label: name, <b>A</b>, base)')}
        ${sw2('CTR', 'D', 'Control Zone (CTR)')}
        ${sw2('CTA', 'D', 'Control Area (CTA), Class C/D')}
        ${sw2('CTA', 'E', 'Class E airspace')}
        ${sw2('ATZ', 'G', 'Aerodrome Traffic Zone (ATZ)')}
        ${sw2('MATZ', 'G', 'Military ATZ (MATZ)')}
        ${sw2('D', '', 'Danger / restricted area (ident/top, e.g. R214/2.4 = 2,400 ft; * = top changes by NOTAM)')}
        ${sw2('TMZ', '', 'Transponder Mandatory Zone (TMZ)')}
        ${sw2('RMZ', '', 'Radio Mandatory Zone (RMZ)')}
        <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><circle cx="17" cy="8" r="6" fill="#f97316" fill-opacity=".15" stroke="#ea580c" stroke-dasharray="4 3" stroke-width="1.6"/></svg>NOTAM on your route</li>
        ${apKey}
        ${rwKey}
        ${t === 'caa' ? `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M2 5h30" stroke="#262626" stroke-width="1.2"/><path d="M8 2v6M16 2v6M24 2v6" stroke="#262626"/><path d="M2 12h30" stroke="#d42f38" stroke-width="1.7"/></svg>Railway, main road</li>
        <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><rect x="2" y="2" width="14" height="12" fill="#f2d22a" stroke="#3b3317" stroke-width="1"/><rect x="18" y="2" width="14" height="12" fill="#eed3ac"/></svg>Town, high ground (layer tints from 500 ft)</li>
        <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M2 8h30M8 2v12" stroke="#2a2a2a" stroke-width="1"/><text x="20" y="7" font-size="6" font-weight="700" fill="#1f1f1f" font-family="Arial">52°N</text></svg>Half-degree latitude and longitude grid (30′ squares, the same as the Maximum Elevation Figures), labelled along the lines</li>
        <li><svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true"><text x="7" y="19" font-size="21" font-weight="700" fill="#4b5592" font-family="Arial Narrow,Arial">1</text><text x="19" y="12" font-size="14" font-weight="700" fill="#4b5592" font-family="Arial Narrow,Arial">2</text></svg>Maximum Elevation Figure (MEF): highest known feature in the 30′ × 30′ square, terrain or obstacle, plus an allowance for unknown features, in thousands and hundreds of feet above mean sea level (AMSL); 1² = 1,200 ft. <b>Not a safety altitude.</b></li>
        <li><svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true"><path d="M4.4 20 8 8l3.6 12" fill="none" stroke="#2f3587" stroke-width="1.4"/><circle cx="8" cy="17.8" r="1.3" fill="#2f3587"/><path d="M15.4 20 19 8l3.6 12M21.8 20 25.4 8 29 20" fill="none" stroke="#2f3587" stroke-width="1.4"/><path d="M23 5.5l-1.6-2M25.4 4.5V1.5M27.8 5.5l1.6-2" stroke="#2f3587"/></svg>Obstacle: single; multiple (lighted). Top in feet AMSL in italics, (height above ground level, AGL) in brackets. UK AIP ENR 5.4 / NATS VFR obstacle data</li>
        <li><svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true"><rect x="3" y="1" width="28" height="20" fill="#fff" stroke="#34338a" stroke-width="1.4"/><text x="17" y="9.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="#34338a">HEN</text><text x="17" y="18" font-size="7" text-anchor="middle" fill="#34338a">433.5</text></svg>Radio beacon: ident over frequency. VHF omnidirectional range (VOR) and distance measuring equipment (DME) in MHz, with a compass rose; non-directional beacon (NDB) in kHz, with a dotted circle</li>` : ''}
        </ul>${mini ? `<p class="rc-key-n">Only airspace that matters at ${fmtFt(S.route.alt)} is shown: what you are in, or within 1,000 ft above you. Tap the map (with "Tap shows info" on) for the full details.</p>` : '<p class="rc-key-n">Tap the map (with "Tap shows info" on) for any airspace\'s class, limits, unit and frequency.</p>'}`;
      return;
    }
    const minimal = t === 'simple' || t === 'sim';
    const ink = t === 'sat' ? '#fff' : '#1e1b4b';
    const satMef = t === 'sat' ? `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M2 8h30M8 2v12" stroke="#000" stroke-width="2.6"/><path d="M2 8h30M8 2v12" stroke="#f7f5ef" stroke-width="1.1"/><text x="20" y="7" font-size="6" font-weight="700" stroke="#000" stroke-width="2" fill="#f7f5ef" font-family="Arial">51°30′N</text></svg>Half-degree latitude and longitude grid (30′ squares, the same as the Maximum Elevation Figures), labelled along the lines (for example 51°30′N, 1°W)</li>
        <li><svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true"><text x="7" y="19" font-size="21" font-weight="700" stroke="#fff" stroke-width="3" stroke-linejoin="round" font-family="Arial">1</text><text x="19" y="12" font-size="14" font-weight="700" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" font-family="Arial">2</text><text x="7" y="19" font-size="21" font-weight="700" fill="#4b5592" font-family="Arial">1</text><text x="19" y="12" font-size="14" font-weight="700" fill="#4b5592" font-family="Arial">2</text></svg>Maximum Elevation Figure (MEF): highest known feature in the 30′ × 30′ square, terrain or obstacle, plus an allowance for unknown features, in thousands and hundreds of feet above mean sea level (AMSL); 1² = 1,200 ft. Same figures as the 1:500,000 tab, with a light halo so they stay readable on the photograph. <b>Not a safety altitude.</b></li>
        <li><svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true"><path d="M4.4 20 8 8l3.6 12" fill="none" stroke="#fff" stroke-width="3.2" stroke-linejoin="round"/><path d="M4.4 20 8 8l3.6 12" fill="none" stroke="#2f3587" stroke-width="1.4"/><circle cx="8" cy="17.8" r="1.3" fill="#2f3587"/><path d="M15.4 20 19 8l3.6 12M21.8 20 25.4 8 29 20" fill="none" stroke="#fff" stroke-width="3.2" stroke-linejoin="round"/><path d="M15.4 20 19 8l3.6 12M21.8 20 25.4 8 29 20" fill="none" stroke="#2f3587" stroke-width="1.4"/><path d="M23 5.5l-1.6-2M25.4 4.5V1.5M27.8 5.5l1.6-2" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M23 5.5l-1.6-2M25.4 4.5V1.5M27.8 5.5l1.6-2" stroke="#2f3587"/></svg>Obstacle: single; multiple (lighted). Top in feet AMSL in italics, (height above ground level, AGL) in brackets, with a white halo. UK AIP ENR 5.4 / NATS VFR obstacle data, the same set as the 1:500,000 tab</li>` : '';
    el.innerHTML = `<p class="rc-key-h">Key: ${esc(TABS.find(x => x.id === t).t)}</p><ul>
      ${sw(ex('TMA', 'A'), 'Class A: no VFR')}
      ${sw(ex('CTR', 'D'), 'Control Zone (CTR)')}
      ${sw(ex('CTA', 'D'), 'Control Area (CTA), Class C/D')}
      ${sw(ex('ATZ', 'G'), 'Aerodrome Traffic Zone (ATZ)')}
      ${minimal ? '' : sw(ex('MATZ', 'G'), 'Military ATZ (MATZ)')}
      ${sw(ex('D', ''), 'Danger / restricted area')}
      ${minimal ? '' : sw(ex('TMZ', ''), 'Transponder / Radio Mandatory Zone')}
      <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><circle cx="17" cy="8" r="6" fill="#f97316" fill-opacity=".15" stroke="#ea580c" stroke-dasharray="4 3" stroke-width="1.6"/></svg>NOTAM on your route</li>
      ${satMef}
      ${t === 'simple' ? '' : t === 'sat' ? '' : `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M13 15 17 2l4 13" fill="none" stroke="${ink}" stroke-width="1.6"/><circle cx="17" cy="11.5" r="1.4" fill="${ink}"/></svg>Obstacle (top, ft AMSL)</li>`}
      ${minimal ? '' : `<li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M17 2.5 22 13H12z" fill="#fff" stroke="#3b3393" stroke-width="1.4"/></svg>Visual reporting point (VRP)</li>
`}
      ${apKey}
      ${rwKey}
      <li><svg width="34" height="16" viewBox="0 0 34 16" aria-hidden="true"><path d="M2 8h30" stroke="#dc2626" stroke-width="3" stroke-dasharray="6 5"/></svg>Route enters airspace to avoid / needing a clearance</li>
      </ul>${minimal ? `<p class="rc-key-n">Only airspace that matters at ${fmtFt(S.route.alt)} is shown: what you are in, or within 1,000 ft above you.</p>` : ''}`;
  }

  /* ---------- simulation ---------- */
  /* The plane has a 64 px touch area (the drawing is 40 px) so a finger can pick it up easily. */
  function planeIcon(track) {
    return L.divIcon({ className: 'rc-plane', iconSize: [64, 64], iconAnchor: [32, 32],
      html: `<div class="rc-plane-hit"><svg width="40" height="40" viewBox="0 0 40 40" style="transform:rotate(${track.toFixed(0)}deg)" aria-hidden="true"><path d="M20 3.5c1.3 0 2 1.4 2 3v7.2l12.5 6.3v3l-12.5-3.3v7.6l3.6 2.6v2.6L20 31.2l-5.6 1.3v-2.6l3.6-2.6v-7.6L5.5 23v-3L18 13.7V6.5c0-1.6.7-3 2-3z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg></div>` });
  }
  function simPrepare() {
    if (!S || !S.map) return;
    S.sim.total = S.analysis ? (S.tail ? S.tail.s0 + S.tail.nm : S.analysis.total) : 0;
    if (S.sim.s > S.sim.total) S.sim.s = 0;
    drawJoinTail(); renderJoinRow();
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
    const p = simPoint(S.sim.s);
    if (!S.plane) { S.plane = L.marker([p.lat, p.lon], { icon: planeIcon(p.track), interactive: true, keyboard: false, zIndexOffset: 2000 }).addTo(S.map); bindPlaneDrag(S.plane); }
    else {
      S.plane.setLatLng([p.lat, p.lon]);
      const el = S.plane.getElement && S.plane.getElement(); const svg = el && el.querySelector('svg');
      if (svg) svg.style.transform = 'rotate(' + p.track.toFixed(0) + 'deg)';
    }
    /* follow camera: keep the plane in the clear part of the map, below the radio banner (about 62% down), so no banner or badge covers it */
    if (S.sim.follow && S.sim.playing) {
      try {
        const sz = S.map.getSize(), cp = S.map.latLngToContainerPoint([p.lat, p.lon]);
        const dx = cp.x - sz.x / 2, dy = cp.y - sz.y * 0.62;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) S.map.panBy([dx, dy], { animate: false });
      } catch (_) {}
    }
    if (scrub && !S.sim.dragging) scrub.value = Math.round(1000 * S.sim.s / Math.max(0.001, S.sim.total));
    const mins = S.tail && S.sim.s > S.tail.s0 ? C().minutesAt(S.analysis.legs, S.tail.s0, GS_KT) + (S.sim.s - S.tail.s0) / GS_KT * 60 : C().minutesAt(S.analysis ? S.analysis.legs : [], S.sim.s, GS_KT);
    if (stat) stat.textContent = `${S.sim.s.toFixed(1)} of ${S.sim.total.toFixed(1)} NM · ${Math.floor(mins)} min flown · ${p.alt == null ? (p.phase || '') + ' · circuit height ' + (p.height || 'Check with airfield') : fmtFt(p.alt)} · track ${pad3(p.trackM)}°M` + (p.headingM != null ? ` · heading ${pad3(p.headingM)}°M · groundspeed ${Math.round(p.gs)} kt` : '');
    const cur = C().callAt(S.calls, S.sim.s);
    const idx = cur ? cur.i : -1;
    if (force || idx !== S.sim.lastCall) {
      S.sim.lastCall = idx;
      if (radio) radio.innerHTML = simPanel(cur);
      const tEl = document.getElementById('rc-toast');
      if (cur && cur.warn) toast(cur);
      else if (cur && !force && S.sim.playing) radioToast(cur);
      else if (tEl && !force) tEl.hidden = true;
      if (cur && !force && S.sim.playing && S.sim.speak) speakCall(cur);
      S.sim.finalShown = null;
    }
    /* on final: the banner moves on to the final call and its reply */
    if (cur && cur.kind === 'circuit' && !S.tail && !force && S.sim.playing && S.analysis && S.sim.s >= S.analysis.total - 0.6 && S.sim.finalShown !== idx) { S.sim.finalShown = idx; radioToast(cur); }
    simNavState();
  }
  const UTN = { ATC: 'an air traffic control unit (Approach, Radar or Zone)', TWR: 'an air traffic control Tower', AFIS: 'an aerodrome flight information service (AFIS, callsign "Information")', AG: 'an air/ground radio station (callsign "Radio")', SC: 'SafetyCom: blind calls on 135.480 MHz, no ground station and no reply' };
  /* Radio sim tab: audio first. Under the map only the call sign and where you are in the script; the words are
     spoken, with a one-line banner over the map. The full transcript is on the Radio script tab. */
  function simPanel(c) {
    const head = `<div class="rc-cs-row"><label for="rc-cs">Your call sign</label><input id="rc-cs" class="rc-cs" value="${esc(callsign())}" maxlength="8" autocomplete="off" spellcheck="false"><span class="rc-train">Training aid · C42</span></div>`;
    const now = !c ? 'Press Play: the calls are spoken as the plane reaches each point. You can also drag the plane along the route.' : c.warn ? '⚠ ' + c.title : '📻 ' + (c.unit || '') + (c.f ? ' ' + c.f : '') + ' · ' + c.title;
    return head + `<p class="rc-simnow">${esc(now)}</p><p class="rc-simbnd" id="rc-simbnd"${bndLineHtml() ? '' : ' hidden'}>${bndLineHtml()}</p><p class="rc-simnext-l" id="rc-nextline">${nextLineHtml()}</p><p class="rc-simhint">Full written script, grouped by unit: <button type="button" class="rc-linkbtn" data-rc-gotab="script">Radio script tab</button></p>`;
  }
  function phaseLabel(c) { return (c.phase === 'call' && c.handed ? 'First call after handover' : c.phase === 'call' && c.kind === 'depzone' ? 'Departure report' : ({ call: 'Initial call', clear: 'Clearance', enter: 'Entering', leave: 'Leaving / handover' })[c.phase]) || c.title; }
  function renderScript() {
    const el = document.getElementById('rc-script');
    if (!el || !S) return;
    const calls = S.calls || [];
    if (!calls.length) { el.innerHTML = '<p class="rc-sub">Plot a route with a start and a finish to see every radio call on it.</p>'; return; }
    /* group consecutive calls to the same unit (warnings sit between groups) */
    const groups = [];
    calls.forEach(c => {
      if (c.warn) { groups.push({ warn: c }); return; }
      const g = groups[groups.length - 1];
      if (g && !g.warn && g.unit === c.unit) g.calls.push(c);
      else groups.push({ unit: c.unit, f: c.f, why: c.why, src: c.src, ut: c.ut, calls: [c] });
    });
    const who = e => e[0] === 'me' ? 'Pilot (you)' : e[0] === 'rb' ? 'Pilot (you): read-back' : null;
    const A = S.analysis, tot = A ? A.total : 0;
    const secs = C().sectors(S.route);
    const multi = secs.length > 1;
    let lastLeg = 0, body = '';
    groups.forEach(g => {
      const first = g.warn || (g.calls && g.calls[0]);
      const leg = first && first.leg;
      if (multi && leg && leg !== lastLeg) {
        body += `<h4 class="rc-scr-leg">${esc(first.legTitle || ('Leg ' + leg))}</h4>`;
        lastLeg = leg;
      }
      if (g.warn) body += `<div class="rc-scr-warn${g.warn.danger ? ' danger' : ''}"><b>⚠ NM ${g.warn.s.toFixed(1)} · ${esc(g.warn.title)}</b><span>${esc(g.warn.note || '')}</span></div>`;
      else {
        const s0 = g.calls[0].s, s1 = g.calls[g.calls.length - 1].s;
        body += `<section class="rc-scr-g"><header class="rc-scr-u"><b>${esc(g.unit || '')}</b>${g.f ? `<span class="rc-freq">${esc(g.f)} MHz</span>` : '<span class="rc-scr-nof">frequency: check AIP</span>'}<small>NM ${s0.toFixed(1)}${s1 > s0 + 0.05 ? '–' + s1.toFixed(1) : ''}</small></header>
          ${g.ut === 'SC' ? '<p class="rc-scr-sc"><b>No ground station.</b> SafetyCom is a shared frequency: you broadcast, nobody replies, and it is not an air traffic service (CAP 413 para 4.182, 4.188).</p>' : ''}
          ${g.why || g.src === 'openAIP' ? `<p class="rc-scr-src">${esc(g.src === 'openAIP' ? (g.why || 'openAIP: confirm in the UK AIP') : g.why)}</p>` : ''}
          ${g.calls.map(c => `<div class="rc-scr-c"><p class="rc-scr-t"><button type="button" class="rc-linkbtn" data-rc-fly="${c.s.toFixed(2)}" title="Fly from here in the Radio sim">NM ${c.s.toFixed(1)}</button> ${esc(c.phase ? phaseLabel(c) : c.title)}${c.phase ? ` <small>${esc(c.title)}</small>` : ''}</p>
            ${(c.x || []).map(e => `<p class="rc-scr-l rc-scr-${e[0]}"><span>${esc(who(e) || ctlLabel(c))}</span>${esc(e[1])}</p>`).join('')}
            ${c.x && c.x.length ? `<button type="button" class="rc-chip rc-say" data-rc-say="${c.i}" aria-label="Listen to this exchange">▶ Listen</button>` : ''}
            ${c.timing ? `<p class="rc-scr-when">📍 ${esc(c.timing)}</p>` : ''}
            ${c.note && c.note !== c.timing ? `<p class="rc-scr-n">${esc(c.timing ? c.note.replace(c.timing, '').trim() : c.note)}</p>` : ''}</div>`).join('')}
        </section>`;
      }
    });
    el.innerHTML = `<div class="rc-scr-h"><h3 class="rc-h">Radio script</h3>
      ${multi ? `<ul class="rc-legs-overview">${secs.map(sec => `<li>${esc(sec.title)}</li>`).join('')}</ul>` : ''}
      <div class="rc-cs-row"><label for="rc-cs2">Your call sign</label><input id="rc-cs2" class="rc-cs" value="${esc(callsign())}" maxlength="8" autocomplete="off" spellcheck="false"></div>
      <p class="rc-sub">${tot.toFixed(1)} nautical miles (NM)${multi ? ', with a landing and a new departure at each stop-off' : ''}.</p></div>` + body;
    const cs2 = document.getElementById('rc-cs2');
    if (cs2) cs2.addEventListener('change', () => {
      const v = String(cs2.value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) || 'G-XXXX';
      try { localStorage.setItem(CS_KEY, v); } catch (_) {}
      analyseNow(); renderScript();
    });
  }
  function callCard(c, calls) {
    const tl = `<ol class="rc-tl" aria-label="All calls on this route">${calls.map(x => `<li class="${c && x.i === c.i ? 'on' : ''}${x.warn ? ' warn' : ''}"><button type="button" data-rc-seek="${x.s.toFixed(2)}"><span>NM ${x.s.toFixed(0)}</span>${x.warn ? '⚠ ' : ''}${esc(x.title)}${x.unit && !x.warn ? ' · ' + esc(x.unit) : ''}</button></li>`).join('')}</ol>`;
    const head = `<div class="rc-cs-row"><label for="rc-cs">Your call sign</label><input id="rc-cs" class="rc-cs" value="${esc(callsign())}" maxlength="8" autocomplete="off" spellcheck="false"><span class="rc-train">Training aid · C42</span></div>`;
    if (!c) return head + tl;
    if (c.warn) return head + `<div class="rc-call rc-call-warn${c.danger ? ' danger' : ''}"><p class="rc-call-t">⚠ ${esc(c.title)} <small>NM ${c.s.toFixed(0)}</small></p><p>${esc(c.note || '')}</p></div>` + tl;
    const freq = c.f ? `<span class="rc-freq">${esc(c.f)} MHz</span><small class="rc-fsrc">${c.src === 'openAIP' ? 'openAIP: confirm in UK AIP' : esc(c.why || 'UK AIP data')}</small>` : `<small class="rc-fsrc">Frequency: check AIP${c.why ? ' (' + esc(c.why) + ')' : ''}</small>`;
    const bub = (who, lines) => (lines || []).map(t => `<p class="rc-b rc-b-${who}"><span>${who === 'me' ? 'Pilot (you) say' : (who === 'rb' ? 'Pilot (you) read back' : esc(ctlLabel(c)))}</span>${esc(t)}</p>`).join('');
    return head + `<div class="rc-call"><p class="rc-call-t">${esc(c.title)} <small>NM ${c.s.toFixed(0)}</small></p>
      <p class="rc-unit">📻 ${esc(c.unit || '')} ${freq}</p>
      ${c.ut === 'SC' ? '<p class="rc-scr-sc"><b>No ground station.</b> Blind call on SafetyCom: no reply is sent (CAP 413 para 4.182, 4.188).</p>' : ''}
      ${c.x ? c.x.map(e => bub(e[0], [e[1]])).join('') : bub('me', c.pilot) + bub('atc', c.reply) + bub('me', c.pilot2) + bub('atc', c.reply2) + bub('rb', c.readback)}
      ${c.note ? `<p class="rc-note">${esc(c.note)}</p>` : ''}
      <p class="rc-src">Phraseology: CAP 413 Radiotelephony Manual and CAA Safety Sense Leaflet 22 (CAP 3275, July 2026), for ${esc(UTN[c.ut] || 'this unit')}. Words and numbers in [brackets] are the values you are given on the day; a number is only an example.</p></div>` + tl;
  }
  let toastT = null;
  function toast(c) {
    const el = document.getElementById('rc-toast');
    if (!el) return;
    el.className = 'rc-toast' + (c.danger ? ' danger' : '');
    el.innerHTML = `<span class="rc-toast-t"><b>⚠ ${esc(c.title)}:</b> ${esc(c.note || '')}</span>`;
    el.title = c.note || '';
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.hidden = true; }, 6000);
  }
  /* the simulated exchange, shown over the map as the plane reaches the point where you would make the call */
  function radioToast(c) {
    const el = document.getElementById('rc-toast');
    if (!el) return;
    let me = (c.pilot || [])[0] || '', atc = (c.reply || [])[0] || '';
    /* in the circuit: on final, show the final call and its reply (cleared to land / land at your discretion / wind) */
    if (c.kind === 'circuit' && c.x && !S.tail && S.sim && S.analysis && S.sim.s >= S.analysis.total - 0.6) {
      const mes = c.x.filter(e => e[0] === 'me'), i = c.x.indexOf(mes[mes.length - 1]);
      if (i >= 0) { me = c.x[i][1]; const nx = c.x.slice(i + 1).find(e => e[0] === 'atc'); atc = nx ? nx[1] : ''; }
    }
    el.className = 'rc-toast rc-toast-radio';
    el.innerHTML = `<span class="rc-toast-h">📻 Simulated radio · ${esc(c.unit || '')}${c.f ? ' ' + esc(c.f) : ''}</span><span class="rc-toast-t"><b class="rc-who-p">Pilot (you):</b> ${esc(me)}${atc ? `<br><b class="rc-who-c">${esc(ctlLabel(c))}:</b> ${esc(atc)}` : ''}</span>`;
    el.title = me + (atc ? ' / ' + atc : '');
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.hidden = true; }, 9000);
  }
  /* optional: read the exchange aloud with the device's own voice (Web Speech API); the controller in a lower voice */
  /* spoken numbers the radio way: 125.625 -> "one two five decimal six two five", 7000 -> "seven thousand" */
  function radioWords(t) {
    const D = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
    return String(t || '').replace(/[\[\]]/g, '')
      .replace(/\b(\d{3})\.(\d{2,3})\b/g, (m, a, b) => a.split('').map(d => D[d]).join(' ') + ' decimal ' + b.split('').map(d => D[d]).join(' '))
      .replace(/\bsquawk 7000\b/gi, 'squawk seven thousand').replace(/\bheading (\d{3})\b/g, (m, a) => 'heading ' + a.split('').map(d => D[d]).join(' '))
      .replace(/\bG-XXXX\b/g, 'Golf X-ray X-ray X-ray X-ray').replace(/\bG-([A-Z])([A-Z])([A-Z])([A-Z])\b/g, (m, ...l) => 'Golf ' + l.slice(0, 4).map(x => NATO[x] || x).join(' '))
      .replace(/\bQNH\b/g, 'Q N H').replace(/\bQFE\b/g, 'Q F E').replace(/\bATZ\b/g, 'A T Z').replace(/\bRMZ\b/g, 'R M Z').replace(/\bVFR\b/g, 'V F R').replace(/\bC42\b/g, 'C forty-two');
  }
  const NATO = { A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
  function bannerLine(c, e) {
    const el = document.getElementById('rc-toast');
    if (!el) return;
    el.className = 'rc-toast rc-toast-radio rc-toast-min';
    el.innerHTML = `<span class="rc-toast-h">📻 ${esc(c.unit || '')}${c.f ? ' ' + esc(c.f) : ''}</span><span class="rc-toast-t"><b class="${e[0] === 'atc' ? 'rc-who-c' : 'rc-who-p'}">${e[0] === 'atc' ? esc(ctlLabel(c)) : 'Pilot (you)'}:</b> ${esc(e[1])}</span>`;
    el.hidden = false;
    clearTimeout(toastT);
  }
  /* who answers: "Controller" for ATC, "Radio operator" for an air/ground station, "FISO" for an information service */
  function ctlLabel(c) { const u = c && c.unit ? c.unit : ''; const k = c && c.ut === 'AG' ? 'Radio operator' : c && c.ut === 'AFIS' ? 'FISO' : 'Controller'; return u ? k + ' · ' + u : k; }
  function speakLines(c) { return (c.x || []).map(e => ({ text: e[1], role: e[0] === 'atc' ? 'c' : 'p' })); }
  /* the pilot in a natural male voice and the controller in a natural female voice (recorded clips, js/radio-voice.js);
     the device voice is only used for a line the clips cannot make */
  function speakCall(c) {
    const RV = window.RadioVoice;
    try {
      if (!RV) return;
      if (c.warn) { RV.speak([{ text: 'Caution. ' + c.title + '.', role: 'c', fx: false }], { cs: callsign() }); return; }
      if (c.x) {
        /* audio first: the plane waits while the exchange is spoken, and the banner shows the line being said */
        S.sim.hold = Date.now() + 90000;
        RV.speak(speakLines(c), { cs: callsign(), onLine: i => bannerLine(c, c.x[i]), onEnd: () => { if (S) { S.sim.hold = 0; setTimeout(() => { const el = document.getElementById('rc-toast'); if (el && S && !S.sim.hold) el.hidden = true; }, 2500); } } });
      }
    } catch (_) { if (S) S.sim.hold = 0; }
  }
  function voiceSettingsHtml() {
    const RV = window.RadioVoice; if (!RV) return '';
    const vs = RV.voices().filter(v => /^en/i.test(v.lang));
    const cur = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
    const opts = k => `<option value="">Automatic${(() => { const v = RV.pickVoice(k === RV.VP_KEY ? 'p' : 'c'); return v ? ' (' + esc(v.name) + ')' : ''; })()}</option>` + vs.map(v => `<option value="${esc(v.name)}"${cur(k) === v.name ? ' selected' : ''}>${esc(v.name)} · ${esc(v.lang)}</option>`).join('');
    return `<p class="rc-voiceset-p">The radio calls use recorded natural voices: <b class="rc-who-p">you, the pilot: a British man</b>, and <b class="rc-who-c">the controller: a British woman</b>. They are made with the open-source Kokoro text-to-speech voices (Apache 2.0 licence). Values in [brackets] are spoken as examples, such as QNH one zero one three, or the runway the airfield publishes in the UK AIP. Anything the app has no data for says Check with airfield and is not spoken.</p>
      <label class="rc-voiceset-r"><input type="checkbox" id="rc-radiofx"${RV.fxOn() ? ' checked' : ''}> Radio effect (VHF sound and a short squelch at the end of each call)</label>
      <p class="rc-voiceset-p">A line the recordings cannot make (for example an unusual place name) is read by this device's own voice instead. Choose those voices here:</p>
      <label class="rc-voiceset-r">Pilot (device voice) <select id="rc-vp">${opts(RV.VP_KEY)}</select></label>
      <label class="rc-voiceset-r">Controller (device voice) <select id="rc-vc">${opts(RV.VC_KEY)}</select></label>
      <p class="rc-voiceset-n">On iPhone, better device voices can be downloaded free: Settings › Accessibility › Read &amp; Speak (Spoken Content on older iOS) › Voices › English, then pick an Enhanced or Premium voice such as Daniel or Arthur (male) and Serena or Kate (female).</p>
      <button type="button" class="rc-chip" id="rc-voicetest">▶ Test the voices</button>`;
  }
  function wireVoiceSettings() {
    const box = document.getElementById('rc-voiceset-b'), RV = window.RadioVoice;
    if (!box || !RV) return;
    box.innerHTML = voiceSettingsHtml();
    const fx = document.getElementById('rc-radiofx'); if (fx) fx.addEventListener('change', () => RV.setFx(fx.checked));
    [['rc-vp', RV.VP_KEY], ['rc-vc', RV.VC_KEY]].forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.addEventListener('change', () => { try { el.value ? localStorage.setItem(k, el.value) : localStorage.removeItem(k); } catch (_) {} }); });
    const t = document.getElementById('rc-voicetest');
    if (t) t.addEventListener('click', () => { RV.unlock(); const cs = callsign(); RV.speak([{ text: 'Wycombe Radio, ' + cs + ', radio check one two six decimal five five five.', role: 'p' }, { text: cs + ', Wycombe Radio, readability five.', role: 'c' }], { cs }); });
  }
  function simLoop(ts) {
    if (!S || !S.sim.playing) return;
    if (S.sim.t0 == null) S.sim.t0 = ts;
    const dt = Math.min(0.25, (ts - S.sim.t0) / 1000); S.sim.t0 = ts;
    if (S.sim.hold && Date.now() < S.sim.hold && S.sim.speak) { S.sim.raf = requestAnimationFrame(simLoop); return; } /* still speaking */
    const lgNow = (S.analysis && S.analysis.legs || []).find(l => S.sim.s < l.end) || null;
    const gsNow = lgNow && lgNow.gs > 0 ? lgNow.gs : GS_KT;
    const s0 = S.sim.s;
    let s1 = Math.min(S.sim.total, s0 + dt * gsNow / 3600 * S.sim.speed);
    const nextCall = (S.calls || []).find(c => c.s > s0 + 1e-9 && c.s <= s1);
    if (nextCall) s1 = nextCall.s;
    S.sim.s = s1;
    simUpdate(false);
    if (S.sim.s >= S.sim.total - 1e-6) { simPause(); return; }
    S.sim.raf = requestAnimationFrame(simLoop);
  }
  function simPlay() {
    if (!S || !S.analysis) return;
    if (S.sim.s >= S.sim.total - 1e-6) { S.sim.s = 0; S.sim.lastCall = -2; }
    S.sim.playing = true; S.sim.t0 = null; S.sim.follow = true; S.sim.hold = 0;
    /* iOS only allows speech that starts from a tap: speak a silent utterance inside this tap */
    try { if (S.sim.speak && window.RadioVoice) window.RadioVoice.unlock(); } catch (_) {}
    const b = document.getElementById('rc-play'); if (b) { b.textContent = '❚❚ Pause'; b.setAttribute('aria-label', 'Pause'); }
    const fb = document.getElementById('rc-simfab'); if (fb) { fb.textContent = '❚❚'; fb.classList.add('playing'); fb.setAttribute('aria-label', 'Pause the simulated flight'); }
    S.sim.raf = requestAnimationFrame(simLoop);
  }
  function simPause() {
    if (!S) return;
    S.sim.playing = false;
    if (S.sim.raf) cancelAnimationFrame(S.sim.raf);
    const b = document.getElementById('rc-play'); if (b) { b.textContent = '▶ Play'; b.setAttribute('aria-label', 'Play'); }
    const fb = document.getElementById('rc-simfab'); if (fb) { fb.textContent = '▶ Play flight'; fb.classList.remove('playing'); fb.setAttribute('aria-label', 'Play the simulated flight'); }
    try { if (window.RadioVoice) window.RadioVoice.cancel(); else if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
    S.sim.hold = 0;
  }
  function simSeek(s) { if (!S) return; S.sim.s = Math.max(0, Math.min(S.sim.total || 0, s)); simUpdate(false); }
  /* radio calls only (not the airspace warnings), in route order */
  function radioCalls() { return (S && S.calls || []).filter(c => !c.warn); }
  function simNextCall() { if (!S || !S.sim) return null; const s = S.sim.s || 0; return radioCalls().find(c => c.s > s + 1e-6) || null; }
  function simPrevCall() { if (!S || !S.sim) return null; const s = S.sim.s || 0; const a = radioCalls().filter(c => c.s < s - 0.01); return a.length ? a[a.length - 1] : null; }
  function nextLineHtml() {
    const nx = simNextCall();
    const t = nx ? '📻 ' + (nx.unit || '') + (nx.f ? ' ' + nx.f : '') + ' · ' + nx.title + ' (in ' + Math.max(0, nx.s - (S.sim.s || 0)).toFixed(1) + ' NM)' : 'No more radio calls on this route';
    return '<b>Next:</b> ' + esc(t);
  }
  /* v62: how far the plane is from the boundary the current call is about (MATZ, zone, ATZ, arrival), and the rule */
  function bndLineHtml() {
    if (!S || !S.analysis || !S.sim) return '';
    const cur = C().callAt(S.calls || [], S.sim.s || 0);
    if (!cur || cur.warn || cur.bnd == null) return '';
    const d = cur.bnd - (S.sim.s || 0);
    if (d < -0.05) return '';
    const L_ = S.analysis.legs || [], mins = C().minutesAt(L_, cur.bnd, GS_KT) - C().minutesAt(L_, S.sim.s || 0, GS_KT);
    const what = cur.bndWhat || (cur.engType === 'matz' ? 'MATZ boundary' : cur.engType === 'atz' ? 'ATZ boundary' : cur.engType === 'rmz' ? 'RMZ boundary' : cur.engType === 'arrzone' ? 'control zone boundary' : 'controlled airspace boundary');
    const nm = cur.kind === 'join' ? '' : C().titleCase(String(cur.engName || '').split('/')[0]) + ' ';
    const head = d > 0.05 ? `<b>${esc(nm + what)}:</b> ${d.toFixed(1)} NM ahead (about ${Math.max(1, Math.round(mins))} min)` : `<b>${esc(nm + what)}:</b> here`;
    const first = (S.calls || []).find(c => c.eng != null && c.eng === cur.eng && c.phase === 'call') || (cur.kind === 'join' ? cur : null);
    return head + (first && first.rule ? `<span class="rc-simrule">Called ${Math.max(0, first.bnd - first.s).toFixed(1)} NM before it. Rule: ${esc(first.rule)}</span>` : '');
  }
  function simNavState() {
    const nl = document.getElementById('rc-nextline'); if (nl && S && S.analysis) nl.innerHTML = nextLineHtml();
    const bl = document.getElementById('rc-simbnd'); if (bl) { const h = bndLineHtml(); bl.innerHTML = h; bl.hidden = !h; }
    const n = document.getElementById('rc-nextcall'), p = document.getElementById('rc-prevcall');
    if (n) { n.disabled = !S || !S.analysis || !simNextCall(); }
    if (p) { p.disabled = !S || !S.analysis || !(simPrevCall() || (S.sim.s || 0) > 0.05); }
  }
  function simStopAudio() {
    try { if (window.RadioVoice) window.RadioVoice.cancel(); else if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
    if (S && S.sim) S.sim.hold = 0;
  }
  /* Put the plane at distance s along the route, stop any audio, and show the radio call for that spot. */
  function simJump(s, o) {
    o = o || {};
    if (!S || !S.analysis) return;
    simPause(); simStopAudio();
    S.sim.s = Math.max(0, Math.min(S.sim.total || 0, s));
    S.sim.lastCall = -2;
    simUpdate(true);
    const cur = C().callAt(S.calls, S.sim.s);
    if (cur && !cur.warn) { radioToast(cur); if (o.speak && S.sim.speak) speakCall(cur); }
    /* on a skip, put the plane in the clear part of the map (about 62% down, below the radio banner), like the follow camera */
    if (o.pan && S.map && S.plane) { try { const sz = S.map.getSize(), cp = S.map.latLngToContainerPoint(S.plane.getLatLng()); S.map.panBy([cp.x - sz.x / 2, cp.y - sz.y * 0.62], { animate: true }); } catch (_) {} }
  }
  function simNext() { try { S.sim.speak && window.RadioVoice && window.RadioVoice.unlock(); } catch (_) {} const c = simNextCall(); if (c) simJump(c.s, { speak: true, pan: true }); }
  function simPrev() { try { S.sim.speak && window.RadioVoice && window.RadioVoice.unlock(); } catch (_) {} const c = simPrevCall(); simJump(c ? c.s : 0, { speak: true, pan: true }); }
  /* Drag the plane: it follows a finger or mouse but stays on the route line (nearest point), forwards or backwards.
     The drag starts only on the plane, so panning the map elsewhere is unchanged. */
  function planeSnap(x, y) {
    const r = S.map.getContainer().getBoundingClientRect();
    const ll = S.map.containerPointToLatLng([x - r.left, y - r.top]);
    const n = C().nearestOnRoute(S.route, { lat: ll.lat, lon: ll.lng });
    return n && isFinite(n.s) ? n.s : null;
  }
  function bindPlaneDrag(m) {
    const el = m.getElement && m.getElement(); if (!el || el._rcDrag) return;
    el._rcDrag = true;
    if (L.DomEvent && L.DomEvent.disableClickPropagation) L.DomEvent.disableClickPropagation(el);
    el.setAttribute('aria-label', 'Plane: drag along the route');
    const end = (ev) => {
      const d = S && S.sim && S.sim.planeDrag; if (!d || (ev && ev.pointerId !== d.id)) return;
      S.sim.planeDrag = null; el.classList.remove('rc-plane-drag');
      try { el.releasePointerCapture(d.id); } catch (_) {}
      try { S.map.dragging.enable(); } catch (_) {}
      if (ev && ev.type === 'pointercancel') return;
      simJump(S.sim.s, {});
    };
    el.addEventListener('pointerdown', ev => {
      if (!S || !S.analysis || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ev.preventDefault(); ev.stopPropagation();
      try { el.setPointerCapture(ev.pointerId); } catch (_) {}
      simPause(); simStopAudio();
      S.sim.planeDrag = { id: ev.pointerId }; el.classList.add('rc-plane-drag');
      try { S.map.dragging.disable(); } catch (_) {}
    });
    el.addEventListener('pointermove', ev => {
      const d = S && S.sim && S.sim.planeDrag; if (!d || ev.pointerId !== d.id) return;
      ev.preventDefault();
      const s = planeSnap(ev.clientX, ev.clientY);
      if (s != null) simSeek(s);
    });
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  /* ---------- expand ---------- */
  /* Clear the shared route (same as the Clear button in Your route). Undo brings it back; no pop-up bar. */
  const CLEAR_HTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M1.5 11.5h5l2.2-4.2"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M9.2 4.2 14.3 9.3M14.3 4.2 9.2 9.3"/></svg>Clear';
  function clearRoute() {
    if (!S) return;
    pushUndo(); S.route.wps = []; S.route.legAlts = []; S.pendingArr = false;
    const box = document.getElementById('rc-stop-search'); const q = document.getElementById('rc-q-stop');
    if (box) box.hidden = true; if (q) q.value = '';
    disarmMapClear();
    changed();
  }
  function disarmMapClear() {
    if (S && S.clearArm) { clearTimeout(S.clearArm); S.clearArm = 0; }
    if (S) S.clearArmed = false;
    const b = document.getElementById('rc-fsclear');
    if (b) { b.classList.remove('armed'); b.innerHTML = CLEAR_HTML; b.setAttribute('aria-label', 'Clear the route'); }
  }
  function syncMapClear() {
    const b = document.getElementById('rc-fsclear');
    if (!b || !S) return;
    /* Clear and Undo sit on every map (inline and full screen), not only when expanded */
    const on = !!(S.route.wps.length >= 2);
    b.hidden = !on;
    if (!on) disarmMapClear();
    const u = document.getElementById('rc-fsundo');
    if (u) {
      u.hidden = false;
      const can = !!(S.undo && S.undo.length > 0);
      u.disabled = !can;
      u.setAttribute('aria-disabled', can ? 'false' : 'true');
      u.setAttribute('aria-label', can ? 'Undo the last change' : 'Nothing to undo');
    }
  }
  /* first tap arms the button for 3 seconds ("Tap again to clear"); a second tap clears. No modal. */
  function onMapClear(ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (!S || S.route.wps.length < 2) return;
    if (S.clearArmed) { clearRoute(); return; }
    S.clearArmed = true;
    const b = document.getElementById('rc-fsclear');
    if (b) {
      b.classList.add('armed');
      b.innerHTML = '<span>Tap again<br>to clear</span>';
      b.setAttribute('aria-label', 'Tap again to clear the route');
    }
    if (S.clearArm) clearTimeout(S.clearArm);
    S.clearArm = setTimeout(disarmMapClear, 3000);
  }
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
    syncMapClear();
    setTimeout(() => { try { S.map.invalidateSize(); refit(); } catch (_) {} }, 60);
  }

  /* ---------- binding ---------- */
  function snap() { return JSON.parse(JSON.stringify({ wps: S.route.wps, legAlts: S.route.legAlts, alt: S.route.alt, tas: S.route.tas, wind: S.route.wind, fuelLph: S.route.fuelLph, pendingArr: !!S.pendingArr })); }
  function pushUndo() { S.undo.push(snap()); if (S.undo.length > 50) S.undo.shift(); }
  function undo() {
    const u = S.undo.pop(); if (!u) return;
    S.route.wps = u.wps; S.route.legAlts = u.legAlts; S.route.alt = u.alt;
    if (u.tas) S.route.tas = u.tas; if (u.wind) S.route.wind = u.wind; if (u.fuelLph) S.route.fuelLph = u.fuelLph;
    S.pendingArr = !!u.pendingArr;
    hideUndoBar(); changed({ altChanged: true });
  }
  function showUndoBar() { /* the map pop-up bar was removed: use the Undo button in Your route */ }
  function hideUndoBar() { }
  function isLooseTp(p) { return !!(p && !p.stop && !p.icao && (p.tp || p.name === 'Turning point' || p.short === 'turning point')); }
  function addWp(p) {
    const w = S.route.wps;
    /* A map tap is a turning point inside the current last leg, not a new arrival or a stop-off. */
    if (w.length >= 2 && !S.pendingArr && !isLooseTp(w[w.length - 1])) { insertWp(w.length - 1, p); return; }
    pushUndo(); w.push(p); changed();
  }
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
    const cur = S.route.wps[i] || {};
    S.route.wps[i] = Object.assign({}, cur, { lat: Math.round(ll.lat * 1e5) / 1e5, lon: Math.round(ll.lng * 1e5) / 1e5 });
    changed();
  }
  function setDep(p) {
    pushUndo();
    const w = S.route.wps;
    if (!w.length) { w.push(p); S.pendingArr = false; }
    else if (w.length === 1 && S.pendingArr) { w.unshift(p); S.pendingArr = false; }
    else { w[0] = p; }
    changed();
  }
  function setArr(p) {
    pushUndo();
    const w = S.route.wps;
    if (!w.length) { w.push(p); S.pendingArr = true; }
    else if (w.length === 1 && S.pendingArr) { w[0] = p; }
    else if (w.length === 1) { w.push(p); S.pendingArr = false; }
    else if (isLooseTp(w[w.length - 1])) { w.push(p); S.pendingArr = false; }
    else { w[w.length - 1] = p; S.pendingArr = false; }
    changed();
  }
  function addStop(p) {
    const w = S.route.wps;
    if (w.length < 2 || S.pendingArr) return;
    p = Object.assign({}, p, { stop: true });
    insertWp(w.length - 1, p);
    const box = document.getElementById('rc-stop-search');
    const q = document.getElementById('rc-q-stop');
    if (box) box.hidden = true;
    if (q) q.value = '';
  }
  /* v72 Plan a Flight: a named waypoint flown over (not a stop-off), placed just before the arrival */
  function addVia(p) {
    const w = S.route.wps;
    p = Object.assign({}, p, { stop: false });
    if (w.length >= 2 && !S.pendingArr) insertWp(w.length - 1, p);
    else { pushUndo(); w.push(p); changed(); }
  }
  function replaceStop(i, p) {
    if (!(i > 0 && i < S.route.wps.length - 1)) return;
    pushUndo();
    S.route.wps[i] = Object.assign({}, p, { stop: true });
    changed();
  }
  function removeWp(i, viaHold) {
    if (!(i >= 0 && i < S.route.wps.length)) return;
    pushUndo();
    S.route.wps.splice(i, 1);
    S.route.legAlts.splice(Math.max(0, i - 1), 1);
    if (S.map) S.map.closePopup();
    changed();
  }
  function fitRoute() {
    if (!S || !S.map) return;
    const w = S.route.wps;
    if (w.length >= 2 && S.fly) {
      const sh = (window.FlyNav && window.FlyNav.sheetPx && window.FlyNav.sheetPx()) || 120;
      S.map.fitBounds(L.latLngBounds(w.map(p => [p.lat, p.lon])), { paddingTopLeft: [40, 80], paddingBottomRight: [70, sh + 100], animate: false, maxZoom: 11 });
      return;
    }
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
    bindSearchInput(document.getElementById('rc-q-dep'), p => { setDep(p); fitRoute(); });
    bindSearchInput(document.getElementById('rc-q-arr'), p => { setArr(p); if (S.fly && window.FlyNav && window.FlyNav.sheet) { const q = document.getElementById('rc-q-arr'); if (q) q.blur(); window.FlyNav.sheet('half'); } fitRoute(); });
    bindSearchInput(document.getElementById('rc-q-stop'), p => { addStop(p); fitRoute(); });
    bindSearchInput(document.getElementById('rc-q-via'), p => { addVia(p); const q = document.getElementById('rc-q-via'); if (q) q.value = ''; fitRoute(); });
    const root = document.getElementById('rc');
    if (root) root.addEventListener('click', ev => {
      const del = ev.target.closest('[data-rc-del]');
      if (del && !del.closest('.leaflet-popup')) { ev.preventDefault(); removeWp(Number(del.getAttribute('data-rc-del'))); return; }
      const la = ev.target.closest('[data-rc-legalt]');
      if (la) {
        const i = Number(la.getAttribute('data-rc-legalt')), d = Number(la.getAttribute('data-d'));
        pushUndo();
        S.route.legAlts[i] = Math.max(500, Math.min(9500, C().legAlt(S.route, i) + d));
        changed({ altChanged: true });
        return;
      }
      const gt = ev.target.closest('[data-rc-gotab]');
      if (gt) { setTab(gt.getAttribute('data-rc-gotab')); return; }
      const sy = ev.target.closest('[data-rc-say]');
      if (sy) { const c = (S.calls || []).find(x => x.i === Number(sy.getAttribute('data-rc-say'))); if (c && window.RadioVoice) { window.RadioVoice.unlock(); window.RadioVoice.speak(speakLines(c), { cs: callsign() }); } return; }
      const fl = ev.target.closest('[data-rc-fly]');
      if (fl) { const v = Number(fl.getAttribute('data-rc-fly')); setTab('sim'); simPause(); simSeek(v + 0.01); return; }
      const sk = ev.target.closest('[data-rc-seek]');
      if (sk) { simPause(); simSeek(Number(sk.getAttribute('data-rc-seek')) + 0.01); }
    });
    S._docClick = ev => { if (!ev.target.closest('.rc-search')) document.querySelectorAll('.rc-suggest').forEach(x => { x.hidden = true; }); };
    document.addEventListener('click', S._docClick);
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('rc-undo', undo);
    on('rc-reverse', () => { pushUndo(); S.route.wps.reverse(); S.route.legAlts.reverse(); changed(); });
    on('rc-clear', clearRoute);
    on('rc-fsclear', onMapClear);
    on('rc-fsundo', ev => { if (ev) { ev.preventDefault(); ev.stopPropagation(); } if (!S || !S.undo || !S.undo.length) return; disarmMapClear(); undo(); });
    on('rc-addstop', () => {
      if (S.route.wps.length < 2 || S.pendingArr) return;
      const box = document.getElementById('rc-stop-search');
      if (box) box.hidden = false;
      const q = document.getElementById('rc-q-stop');
      if (q) { q.value = ''; q.focus(); }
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
      const t = document.getElementById('rc-tas'), d = document.getElementById('rc-wdir'), k = document.getElementById('rc-wkt'), f = document.getElementById('rc-fuel');
      if (t) t.value = S.route.tas; if (d) d.value = S.route.wind.dir; if (k) k.value = S.route.wind.kt;
      if (f) f.value = S.route.fuelLph || C().DEF_FUEL_LPH;
      document.querySelectorAll('[data-rc-wref]').forEach(b => { const on_ = b.getAttribute('data-rc-wref') === S.route.wind.ref; b.classList.toggle('on', on_); b.setAttribute('aria-checked', on_ ? 'true' : 'false'); });
    };
    S._syncWindUi = syncWindUi;
    syncWindUi();
    const windChange = () => {
      const t = Number(document.getElementById('rc-tas').value);
      S.route.tas = t >= 30 && t <= 200 ? Math.round(t) : (S.route.tas || DEF_TAS);
      const fu = Number((document.getElementById('rc-fuel') || {}).value);
      S.route.fuelLph = fu > 0 && fu <= 80 ? fu : (S.route.fuelLph || C().DEF_FUEL_LPH);
      S.route.wind = cleanWind({ dir: document.getElementById('rc-wdir').value, kt: document.getElementById('rc-wkt').value, ref: S.route.wind.ref });
      syncWindUi(); changed();
    };
    ['rc-tas', 'rc-wdir', 'rc-wkt', 'rc-fuel'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('change', windChange); });
    document.querySelectorAll('[data-rc-wref]').forEach(b => b.addEventListener('click', () => { S.route.wind.ref = b.getAttribute('data-rc-wref'); syncWindUi(); changed(); }));
    on('rc-expand', ev => { ev.preventDefault(); ev.stopPropagation(); setExpanded(!S.expanded); });
    on('rc-mode', ev => { ev.stopPropagation(); setAddMode(!S.addMode); });
    on('rc-circbtn', ev => { ev.preventDefault(); ev.stopPropagation(); S.circOn = !S.circOn; drawPoints(); placeLabels(); });
    on('rc-keybtn', ev => {
      ev.stopPropagation();
      const k = document.getElementById('rc-key'); k.hidden = !k.hidden;
      ev.currentTarget.setAttribute('aria-expanded', k.hidden ? 'false' : 'true');
      if (!k.hidden) { const lp = document.getElementById('fp-layerpop'), lb = document.getElementById('fp-layers'); if (lp) lp.hidden = true; if (lb) lb.setAttribute('aria-expanded', 'false'); }
    });
    /* v73 full screen: the layers button opens the map-mode popover (with the disclaimer); a tap elsewhere closes it and the key */
    on('fp-layers', ev => {
      ev.stopPropagation();
      const lp = document.getElementById('fp-layerpop'); if (!lp) return;
      lp.hidden = !lp.hidden;
      ev.currentTarget.setAttribute('aria-expanded', lp.hidden ? 'false' : 'true');
      if (!lp.hidden) { const k = document.getElementById('rc-key'), kb = document.getElementById('rc-keybtn'); if (k) k.hidden = true; if (kb) kb.setAttribute('aria-expanded', 'false'); }
    });
    if (S.fly) {
      const closePops = (ev) => {
        if (!S) return;
        const lp = document.getElementById('fp-layerpop'), k = document.getElementById('rc-key');
        if (ev && ev.target && ev.target.closest && ev.target.closest('#fp-layerpop, #fp-layers, #rc-key, #rc-keybtn')) return;
        if (lp && !lp.hidden) { lp.hidden = true; const b = document.getElementById('fp-layers'); if (b) b.setAttribute('aria-expanded', 'false'); }
        if (k && !k.hidden) { k.hidden = true; const b = document.getElementById('rc-keybtn'); if (b) b.setAttribute('aria-expanded', 'false'); }
      };
      const rootEl = document.getElementById('rc'); if (rootEl) rootEl.addEventListener('pointerdown', closePops, true);
    }
    on('rc-play', () => { S.sim.playing ? simPause() : simPlay(); });
    on('rc-nextcall', simNext);
    on('rc-prevcall', simPrev);
    on('rc-simfab', ev => { ev.stopPropagation(); S.sim.playing ? simPause() : simPlay(); });
    wireVoiceSettings();
    try { if (window.RadioVoice) window.RadioVoice.load(); if (window.speechSynthesis && window.speechSynthesis.addEventListener) window.speechSynthesis.addEventListener('voiceschanged', () => { const d = document.getElementById('rc-voiceset'); if (d && !d.open) wireVoiceSettings(); }); } catch (_) {}
    on('rc-speak', () => {
      S.sim.speak = !S.sim.speak;
      const b = document.getElementById('rc-speak'); if (b) { b.classList.toggle('on', S.sim.speak); b.setAttribute('aria-pressed', S.sim.speak ? 'true' : 'false'); b.textContent = S.sim.speak ? '🔊 Sound on' : '🔇 Sound off'; }
      if (!S.sim.speak) { try { window.RadioVoice ? window.RadioVoice.cancel() : window.speechSynthesis && window.speechSynthesis.cancel(); } catch (_) {} } else { try { window.RadioVoice && window.RadioVoice.unlock(); } catch (_) {} }
    });
    const jr = document.getElementById('rc-joinrow');
    if (jr) {
      jr.addEventListener('click', ev => { const b = ev.target.closest('[data-rc-join]'); if (!b) return; const sel = document.getElementById('rc-joinrwy'); setJoin(sel ? sel.value : '', b.getAttribute('data-rc-join')); });
      jr.addEventListener('change', ev => { if (ev.target.id !== 'rc-joinrwy') return; const jc = joinChoice(); if (jc) setJoin(ev.target.value, jc.type); });
    }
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
    S = { fly: root.getAttribute('data-fly') === '1' && typeof window.FlyNav !== 'undefined', tab: (root.getAttribute('data-fly') === '1' && typeof window.FlyNav !== 'undefined') ? 'simple' : 'caa', route: flyStartRoute(root.getAttribute('data-fly') === '1' && typeof window.FlyNav !== 'undefined'), undo: [], clearArmed: false, clearArm: 0, dragging: false, addMode: true, expanded: false, pendingArr: flyStartPending(root.getAttribute('data-fly') === '1' && typeof window.FlyNav !== 'undefined'), data: null, notamData: null, analysis: null, notams: null, calls: [],
      sim: { s: 0, total: 0, speed: 60, playing: false, lastCall: -2, speak: true, hold: 0 } };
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
      map.createPane('rc-base'); map.getPane('rc-base').style.zIndex = 210; map.getPane('rc-base').style.pointerEvents = 'none';
      map.createPane('rc-grid'); map.getPane('rc-grid').style.zIndex = 360; map.getPane('rc-grid').style.pointerEvents = 'none'; /* below airspace, MEFs and the route */
      map.createPane('rc-asp'); map.getPane('rc-asp').style.zIndex = 380; map.getPane('rc-asp').style.pointerEvents = 'none';
      map.createPane('rc-mef'); map.getPane('rc-mef').style.zIndex = 385; map.getPane('rc-mef').style.pointerEvents = 'none';
      map.createPane('rc-ad'); map.getPane('rc-ad').style.zIndex = 382; map.getPane('rc-ad').style.pointerEvents = 'none'; /* taxiways, aprons, buildings (OpenStreetMap) */
      S.adR = L.canvas({ pane: 'rc-ad', padding: 0.4 });
      map.createPane('rc-circ'); map.getPane('rc-circ').style.zIndex = 384; map.getPane('rc-circ').style.pointerEvents = 'none'; /* v69: circuits (UK AIP direction, illustrative shape) */
      map.createPane('rc-rw'); map.getPane('rc-rw').style.zIndex = 383; map.getPane('rc-rw').style.pointerEvents = 'none'; /* runway layouts when zoomed in */
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      const AIR = ' · Airspace: UK AIP, <a href="https://www.openaip.net" target="_blank" rel="noopener">openAIP</a>';
      S.tiles = {
        topo: L.tileLayer(ESRI + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, className: 'rc-tiles-caa', attribution: '© Esri, © OpenStreetMap contributors' + AIR }),
        sat: L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' + AIR }),
        satLabels: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'rc-labels', maxZoom: 19 }),
        gray: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: '© Esri, © OpenStreetMap contributors' + AIR }),
        grayLabels: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'rc-labels', maxZoom: 16 })
      };
      /* 1:500,000 chart: our terrain tint tiles (pre-rendered from open elevation data) + our vector base;
         Simple / Radio sim: the same vectors in a pale electronic-flight-bag style */
      const UKB = L.latLngBounds([[49.4, -11], [61.2, 2.6]]);
      S.tiles.terrain = L.tileLayer('tiles/terrain/{z}/{x}/{y}.webp', { minZoom: 5, maxNativeZoom: 10, maxZoom: 16, bounds: UKB, className: 'rc-terrain',
        attribution: 'Terrain: Terrarium/SRTM · © Crown copyright OS (OGL) · © OpenStreetMap' + AIR });
      if (window.Chart500) {
        S.tiles.chartBase = Chart500.makeBase(L, { style: 'chart', layer: { pane: 'rc-base' } });
        S.tiles.chartOver = Chart500.makeChartOverlay(L, { layer: { pane: 'rc-mef' } }); /* obstacles and Maximum Elevation Figures, above the airspace */
        S.tiles.chartOverSat = Chart500.makeChartOverlay(L, { halo: true, layer: { pane: 'rc-mef' } }); /* same data, light halo for satellite photos */
        S.tiles.gridSat = Chart500.makeGraticule(L, { mode: 'sat', layer: { pane: 'rc-grid' } }); /* 30′ latitude/longitude squares, same as the MEF grid, with a dark halo */
        S.tiles.skyBase = Chart500.makeBase(L, { style: 'sky', layer: { pane: 'rc-base', attribution: '© Crown copyright OS (OGL) · © OpenStreetMap' + AIR } });
        Chart500.loadExtra().then(() => { if (S && S.map) drawPoints(); });
      }
      applyBase();
      fitRoute();
      map.on('click', ev => {
        if (S && !S.addMode && !S.dragging) { const hits = aspAt(ev.latlng); if (hits.length) openAspCard(hits, ev.latlng); return; }
        if (!S || !S.addMode || S.dragging || Date.now() < (S.quietUntil || 0)) return;
        addWp({ lat: Math.round(ev.latlng.lat * 1e5) / 1e5, lon: Math.round(ev.latlng.lng * 1e5) / 1e5, name: '', short: '', icao: '', tp: true });
      });
      bindLegHold();
      bindAltStrip();
      map.on('moveend zoomend', () => drawPoints());
      map.on('zoomend', () => { if (S && !S.dragging) drawRoute(); });
      map.on('moveend', () => { if (S && !S.dragging) placeLabels(); });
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
    if (S.fly) attachFly();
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
    const s = S;
    try { if (s && s._legHoldEnd) s._legHoldEnd(); } catch (_) {}
    S = null;
    if (!s) return;
    try { if (s.fly) flySession = s.route.wps.length ? { wps: JSON.parse(JSON.stringify(s.route.wps)), legAlts: (s.route.legAlts || []).slice(), pendingArr: !!s.pendingArr } : null; } catch (_) {}
    try { if (s.fly && window.FlyNav) window.FlyNav.detach(); } catch (_) {}
    try { if (s.sim.raf) cancelAnimationFrame(s.sim.raf); } catch (_) {}
    try { if (s._docClick) document.removeEventListener('click', s._docClick); } catch (_) {}
    try { if (s._onKey) document.removeEventListener('keydown', s._onKey); } catch (_) {}
    try { if (s._onResize) window.removeEventListener('resize', s._onResize); } catch (_) {}
    try { document.documentElement.classList.remove('rc-map-open'); } catch (_) {}
    try { if (s.map) s.map.remove(); } catch (_) {}
  }

  return { view, mount, unmount, _t: { get S() { return S; }, addVia, setTab, simSeek, simPlay, simPause, fitRoute, searchAirfields, styleFor, relevantSimple, setExpanded, bannerLine, renderScript, undo, clearRoute, simJump, simNext, simPrev, simNextCall, simPrevCall, planeSnap, changed } };
})();
window.RouteChartUI = RouteChartUI;
