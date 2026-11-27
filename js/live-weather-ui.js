/* Live weather page (26 Nov 2026).
 * Map: Leaflet 1.9.4 (bundled in js/vendor/leaflet, BSD-2-Clause), loaded only when this page opens.
 * Rain radar: RainViewer public API (api.rainviewer.com/public/weather-maps.json), keyless. Free tiles go to zoom 7,
 *   so Leaflet scales them up beyond that.
 * Satellite: Esri World Imagery + Esri reference labels; optional NASA GIBS VIIRS (NOAA-20) true-colour cloud image of today.
 * Wind (v3): Open-Meteo (keyless), Met Office seamless model, whole-UK 14 x 13 grid, 5 days in 3-hour steps, drawn as a
 *   colour layer for speed, flowing white lines (the way the wind is blowing) and sparse knot labels; tap for the value at a spot.
 * 5-day forecast (v2): Open-Meteo, Met Office seamless for Booker; chance of rain from Open-Meteo best match.
 * Conditions: Open-Meteo current values for Wycombe Air Park (EGTB) + latest METAR from MET Norway via AirfieldWeather.
 * Freshness: everything here is cross-origin, and the service worker only handles same-origin requests, so radar,
 *   tiles and weather data are never served stale from the app cache. JSON is fetched with cache: 'no-store'. */
(function () {
  'use strict';
  const EGTB = { lat: 51.6117, lon: -0.8083, name: 'Wycombe Air Park (Booker)', icao: 'EGTB' };
  const AMERSHAM = { lat: 51.6766, lon: -0.6076 };
  const METAR_STATIONS = [['EGWU', 'Northolt', 51.549, -0.417], ['EGGW', 'Luton', 51.875, -0.368], ['EGTK', 'Oxford', 51.838, -1.317]];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ukTime = d => d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  const ukDay = d => d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
  const POINTS16 = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
  const compass = deg => POINTS16[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  const p3 = n => String(Math.round(n) % 360 || 360).padStart(3, '0');

  let state = null; // live page state; null when the page is not mounted

  function view(ctx) {
    ctx.setNav('home');
    ctx.titleEl.textContent = 'Live weather';
    ctx.btnBack.hidden = false;
    const tab = (id, label) => `<button type="button" class="lw-tab${id === 'radar' ? ' on' : ''}" data-lw-tab="${id}" role="tab" aria-selected="${id === 'radar'}">${label}</button>`;
    const hasWarn = typeof WxWarnings !== 'undefined', hasGo = typeof FlyCheck !== 'undefined';
    return `<div class="lw">
      ${hasWarn ? '<div id="wxw-banner" class="wxw-banner" hidden></div>' : ''}
      <div class="lw-tabs${hasWarn || hasGo ? ' lw-tabs6' : ''}" role="tablist" aria-label="Weather map">
        ${tab('radar', 'Radar')}${tab('sat', 'Satellite')}${tab('wind', 'Wind')}${tab('fc', '5 days')}${hasWarn ? tab('warn', 'Warnings') : ''}${hasGo ? tab('go', 'Go / no-go') : ''}
      </div>
      <div class="lw-mapwrap" id="lw-mapwrap">
        <div id="lw-map" class="lw-map" aria-label="Weather map centred on Wycombe Air Park (Booker)"></div>
        <canvas id="lw-wind" class="lw-wind" aria-hidden="true"></canvas>
        <div id="lw-wbadge" class="lw-wbadge" hidden></div>
        <div id="lw-msg" class="lw-msg" hidden></div>
      </div>
      <div id="lw-ctl-radar" class="lw-ctl">
        <button type="button" class="lw-play" id="lw-play" aria-label="Play radar">▶</button>
        <input type="range" id="lw-slider" class="lw-slider" min="0" max="0" value="0" aria-label="Radar time">
        <div class="lw-time" id="lw-time">Loading radar…</div>
      </div>
      <div id="lw-ctl-sat" class="lw-ctl lw-ctl-col" hidden>
        <label class="lw-check"><input type="checkbox" id="lw-sat-radar" checked> Rain radar on top</label>
        <label class="lw-check"><input type="checkbox" id="lw-sat-cloud"> Cloud picture from today's satellite pass (NASA)</label>
      </div>
      <div class="lw-legend lw-legend-radar" id="lw-leg-radar"><span>Light</span><i class="lw-rain-scale"></i><span>Heavy rain</span><span class="lw-note lw-legend-note">No colour on the map means no rain detected there.</span></div>
      <div id="lw-ctl-wind" class="lw-ctl lw-ctl-col" hidden>
        <div class="lw-wlegend" aria-label="Wind speed colours in knots">
          <div class="lw-wlegend-h"><b>Wind speed</b> at 10 metres, knots (kt)</div>
          <i class="lw-wind-scale"></i>
          <div class="lw-wticks"><span style="left:0%">0</span><span style="left:14.3%">5</span><span style="left:28.6%">10</span><span style="left:42.9%">15</span><span style="left:57.1%">20</span><span style="left:71.4%">25</span><span style="left:100%">35+</span></div>
        </div>
        <div class="lw-wdays" id="lw-wdays" role="group" aria-label="Choose a day"></div>
        <div class="lw-wrow">
          <button type="button" class="lw-play" id="lw-wplay" aria-label="Play wind forecast">▶</button>
          <input type="range" id="lw-wslider" class="lw-slider" min="0" max="0" value="0" step="1" aria-label="Forecast time">
        </div>
        <div class="lw-time" id="lw-wind-time">Loading wind forecast…</div>
        <p class="lw-note">White lines show the way the wind is blowing. Numbers are knots (kt). Tap anywhere on the map for the wind at that spot.</p>
      </div>
      ${hasWarn ? `<div id="lw-ctl-warn" class="lw-ctl lw-ctl-col" hidden>${WxWarnings.panelHtml()}</div>` : ''}
      ${hasGo ? FlyCheck.panelHtml() : ''}
      <section class="lw-card lw-fc" id="lw-fc" hidden aria-labelledby="lw-fc-h">
        <div class="lw-card-h"><h2 id="lw-fc-h">5-day forecast for Booker (EGTB)</h2><button type="button" class="lw-refresh" id="lw-fc-refresh">Refresh</button></div>
        <p class="lw-note lw-fc-intro">Tap a day to see it hour by hour.</p>
        <div id="lw-fc-body"><p class="lw-note">Loading the 5-day forecast…</p></div>
      </section>

      <section class="lw-card" id="lw-now" aria-labelledby="lw-now-h">
        <div class="lw-card-h"><h2 id="lw-now-h">Booker (EGTB) now</h2><button type="button" class="lw-refresh" id="lw-refresh">Refresh</button></div>
        <div id="lw-now-body" class="lw-now-body"><p class="lw-note">Loading current conditions…</p></div>
      </section>
      <section class="lw-card" id="lw-metar"><div id="lw-metar-body"><p class="lw-note">Loading the latest METAR (meteorological aerodrome report)…</p></div></section>

      <div class="lw-disc">${hasGo ? esc(FlyCheck.DISCLAIMER) + ' ' : ''}For awareness only. Always get an official briefing (Met Office / NATS) before flight.</div>
      <p class="lw-attr">Map: Leaflet · base maps © Esri, HERE, Garmin, © OpenStreetMap contributors. Rain radar: RainViewer. Satellite imagery: Esri, Maxar, Earthstar Geographics and the GIS user community; cloud picture: NASA Global Imagery Browse Services (GIBS), VIIRS NOAA-20. Wind, conditions and 5-day forecast: Open-Meteo.com, Met Office UK 2 km and global 10 km models (UK Met Office data, CC BY-SA 4.0); chance of rain: Open-Meteo best match (CC BY 4.0). METAR: MET Norway (api.met.no, CC BY 4.0).${hasWarn ? ' Warnings: Met Office Weather Warnings, © Crown copyright, Met Office, through Met Office Weather DataHub.' : ''}</p>
    </div>`;
  }

  /* ---------- Leaflet loading ---------- */
  let leafletP = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletP) return leafletP;
    leafletP = new Promise((res, rej) => {
      if (!document.getElementById('leaflet-css')) {
        const l = document.createElement('link'); l.id = 'leaflet-css'; l.rel = 'stylesheet'; l.href = 'js/vendor/leaflet/leaflet.css';
        document.head.appendChild(l);
      }
      const s = document.createElement('script'); s.src = 'js/vendor/leaflet/leaflet.js';
      s.onload = () => window.L ? res(window.L) : rej(new Error('Leaflet missing'));
      s.onerror = () => { leafletP = null; rej(new Error('Leaflet failed to load')); };
      document.head.appendChild(s);
    });
    return leafletP;
  }

  async function getJSON(url, ms) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(to); }
  }

  function msg(text) {
    const m = document.getElementById('lw-msg'); if (!m) return;
    if (!text) { m.hidden = true; m.textContent = ''; return; }
    m.hidden = false; m.textContent = text;
  }

  /* ---------- mount / unmount ---------- */
  function mount() {
    unmount();
    const S = state = { alive: true, tab: 'radar', frames: [], radarLayers: [], idx: 0, timer: null, raf: 0, tileErr: 0 };
    document.querySelectorAll('[data-lw-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.lwTab)));
    document.getElementById('lw-refresh').addEventListener('click', () => { loadNow(true); });
    document.getElementById('lw-fc-refresh').addEventListener('click', () => { loadForecast(true); });
    loadNow(false);
    if (typeof WxWarnings !== 'undefined') WxWarnings.init();
    if (typeof FlyCheck !== 'undefined') FlyCheck.mount();
    if (!navigator.onLine) msg('You are offline. The live maps and weather need a connection.');
    loadLeaflet().then(L => {
      if (!S.alive) return;
      const map = S.map = L.map('lw-map', { zoomControl: true, attributionControl: true, minZoom: 4, maxZoom: 11, zoomSnap: 0.25 })
        .setView([EGTB.lat + 0.1, EGTB.lon + 0.15], 7);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      const onErr = () => { S.tileErr++; if (S.tileErr === 6) msg('Some map pictures did not load. Check your connection and try again.'); };
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      const canvasAttr = 'Base map © Esri, HERE, Garmin, © OpenStreetMap contributors and the GIS user community';
      map.createPane('lw-flow'); map.getPane('lw-flow').style.zIndex = 430; map.getPane('lw-flow').style.pointerEvents = 'none';
      map.createPane('lw-labels'); map.getPane('lw-labels').style.zIndex = 450; map.getPane('lw-labels').style.pointerEvents = 'none';
      S.base = {
        light: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: canvasAttr }).on('tileerror', onErr),
        dark: L.tileLayer(ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: canvasAttr }).on('tileerror', onErr),
        sat: L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics and the GIS user community' }).on('tileerror', onErr)
      };
      S.lab = {
        light: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxNativeZoom: 16, maxZoom: 19 }),
        dark: L.tileLayer(ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxNativeZoom: 16, maxZoom: 19 }),
        sat: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxZoom: 19 })
      };
      const today = new Date().toISOString().slice(0, 10);
      S.cloud = L.tileLayer(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${today}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`, { maxNativeZoom: 9, maxZoom: 19, opacity: 0.85, attribution: 'Cloud picture: NASA GIBS (VIIRS NOAA-20), ' + today });
      const pin = L.divIcon({ className: 'lw-pin', html: '<span class="lw-pin-dot"></span><span class="lw-pin-t">Booker EGTB</span>', iconSize: [10, 10], iconAnchor: [5, 5] });
      L.marker([EGTB.lat, EGTB.lon], { icon: pin, keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(map);
      const pin2 = L.divIcon({ className: 'lw-pin lw-pin-sm', html: '<span class="lw-pin-dot"></span><span class="lw-pin-t">Amersham</span>', iconSize: [8, 8], iconAnchor: [4, 4] });
      L.marker([AMERSHAM.lat, AMERSHAM.lon], { icon: pin2, keyboard: false, interactive: false, zIndexOffset: 900 }).addTo(map);
      map.getContainer().lwMap = map;
      if (typeof WxWarnings !== 'undefined') WxWarnings.setMap(map);
      S.base.light.addTo(map); S.lab.light.addTo(map);
      loadRadar();
      document.getElementById('lw-sat-radar').addEventListener('change', applySatOverlays);
      document.getElementById('lw-sat-cloud').addEventListener('change', applySatOverlays);
      document.getElementById('lw-play').addEventListener('click', togglePlay);
      document.getElementById('lw-slider').addEventListener('input', e => { stopPlay(); showFrame(+e.target.value); });
      document.getElementById('lw-wplay').addEventListener('click', toggleWindPlay);
      document.getElementById('lw-wslider').addEventListener('input', e => { stopWindPlay(); showWindStep(+e.target.value); });
      map.on('movestart zoomstart', () => { if (S.tab === 'wind') pauseLines(); });
      map.on('moveend zoomend', () => { if (S.tab === 'wind') { startLines(); drawKtLabels(); } });
      map.on('click', e => { if (S.tab === 'wind') windPopup(e.latlng); });
    }).catch(() => msg('The map could not load. Check your connection and open this page again.'));
  }

  function unmount() {
    if (!state) return;
    state.alive = false;
    stopPlay();
    if (typeof WxWarnings !== 'undefined') WxWarnings.stop();
    if (state.wtimer) clearInterval(state.wtimer);
    if (state.raf) cancelAnimationFrame(state.raf);
    try { if (state.map) state.map.remove(); } catch (_) {}
    state = null;
  }

  /* ---------- tabs ---------- */
  function setTab(id) {
    const S = state; if (!S) return;
    S.tab = id;
    document.querySelectorAll('[data-lw-tab]').forEach(b => { const on = b.dataset.lwTab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    ['radar', 'sat', 'wind', 'warn'].forEach(k => { const el = document.getElementById('lw-ctl-' + k); if (el) el.hidden = k !== id; });
    document.getElementById('lw-leg-radar').hidden = !(id === 'radar' || (id === 'sat' && document.getElementById('lw-sat-radar').checked));
    const wrap = document.getElementById('lw-mapwrap');
    wrap.hidden = id === 'fc' || id === 'go'; wrap.classList.toggle('lw-tall', id === 'wind');
    document.getElementById('lw-fc').hidden = id !== 'fc';
    const goEl = document.getElementById('lw-go'); if (goEl) goEl.hidden = id !== 'go';
    ['lw-now', 'lw-metar'].forEach(k => { const el = document.getElementById(k); if (el) el.hidden = id === 'go'; });
    if (typeof WxWarnings !== 'undefined' && id !== 'warn') WxWarnings.hide();
    if (id === 'go') { stopPlay(); if (S.map) clearWind(); FlyCheck.show(false); return; }
    if (id === 'fc') { stopPlay(); if (S.map) clearWind(); loadForecast(false); return; }
    if (!S.map) return;
    const L = window.L, map = S.map;
    Object.values(S.base).forEach(l => map.removeLayer(l)); Object.values(S.lab).forEach(l => map.removeLayer(l)); map.removeLayer(S.cloud);
    hideRadar();
    clearWind();
    if (id === 'radar') { S.base.light.addTo(map); S.lab.light.addTo(map); showFrame(S.idx); }
    if (id === 'sat') { S.base.sat.addTo(map); S.lab.sat.addTo(map); applySatOverlays(); }
    if (id !== 'radar') stopPlay();
    map.invalidateSize();
    if (id === 'wind') {
      S.base.dark.addTo(map); S.lab.dark.addTo(map);
      if (!S.preWind) S.preWind = { c: map.getCenter(), z: map.getZoom() };
      map.fitBounds(UK_VIEW, { paddingTopLeft: [8, 22], paddingBottomRight: [8, 52], animate: false });
      startWind();
    } else if (id === 'warn') {
      S.base.light.addTo(map); S.lab.light.addTo(map);
      if (!S.preWind) S.preWind = { c: map.getCenter(), z: map.getZoom() };
      WxWarnings.fitWhole(UK_VIEW, 7);
      WxWarnings.show();
    } else if (S.preWind) { map.setView(S.preWind.c, S.preWind.z, { animate: false }); S.preWind = null; }
    setTimeout(() => { if (state && state.map) { state.map.invalidateSize(); if (state.tab === 'wind') { startLines(); drawKtLabels(); } } }, 60);
  }

  function applySatOverlays() {
    const S = state; if (!S || !S.map || S.tab !== 'sat') return;
    const map = S.map;
    const cloud = document.getElementById('lw-sat-cloud').checked;
    const rad = document.getElementById('lw-sat-radar').checked;
    if (cloud) S.cloud.addTo(map); else map.removeLayer(S.cloud);
    hideRadar();
    if (rad && S.frames.length) showFrame(S.frames.length - 1, true);
    document.getElementById('lw-leg-radar').hidden = !rad;
  }

  /* ---------- radar ---------- */
  async function loadRadar() {
    const S = state;
    try {
      const d = await getJSON('https://api.rainviewer.com/public/weather-maps.json');
      if (!S.alive) return;
      const past = (d.radar && d.radar.past) || [];
      if (!past.length) throw new Error('no frames');
      S.host = d.host || 'https://tilecache.rainviewer.com';
      S.frames = past;
      const sl = document.getElementById('lw-slider'); sl.max = String(past.length - 1); sl.value = String(past.length - 1);
      S.radarLayers = past.map(f => window.L.tileLayer(`${S.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { maxNativeZoom: 7, maxZoom: 19, opacity: 0, zIndex: 400, attribution: 'Rain radar © RainViewer' }));
      S.idx = past.length - 1;
      if (S.tab === 'radar') showFrame(S.idx);
      else if (S.tab === 'sat') applySatOverlays();
    } catch (e) {
      if (!S.alive) return;
      document.getElementById('lw-time').textContent = 'Rain radar is unavailable right now. Try again later.';
    }
  }
  function hideRadar() { const S = state; if (!S || !S.map) return; S.radarLayers.forEach(l => { if (S.map.hasLayer(l)) S.map.removeLayer(l); }); }
  function showFrame(i, onSat) {
    const S = state; if (!S || !S.map || !S.radarLayers.length) return;
    i = Math.max(0, Math.min(S.radarLayers.length - 1, i));
    // keep the next frame loaded too so playback is smooth
    [i, (i + 1) % S.radarLayers.length].forEach(k => { if (!S.map.hasLayer(S.radarLayers[k])) S.radarLayers[k].addTo(S.map); });
    S.radarLayers.forEach((l, k) => { if (S.map.hasLayer(l)) l.setOpacity(k === i ? 0.75 : 0); });
    S.idx = i;
    const f = S.frames[i]; const dt = new Date(f.time * 1000);
    const latest = i === S.frames.length - 1;
    const mins = Math.round((Date.now() - dt) / 60000);
    const el = document.getElementById('lw-time');
    if (el && !onSat) el.innerHTML = `<b>${ukTime(dt)} UK time</b> · ${latest ? 'latest picture' : esc(mins) + ' minutes ago'}`;
    const sl = document.getElementById('lw-slider'); if (sl && !onSat) sl.value = String(i);
  }
  function togglePlay() { const S = state; if (!S) return; if (S.timer) stopPlay(); else startPlay(); }
  function startPlay() {
    const S = state; if (!S || !S.radarLayers.length) return;
    const b = document.getElementById('lw-play'); b.textContent = '❚❚'; b.setAttribute('aria-label', 'Pause radar');
    if (S.idx >= S.frames.length - 1) showFrame(0);
    S.timer = setInterval(() => { if (!state) return; const n = S.idx + 1; if (n >= S.frames.length) { showFrame(S.frames.length - 1); stopPlay(); } else showFrame(n); }, 700);
  }
  function stopPlay() {
    const S = state; if (!S) return;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
    const b = document.getElementById('lw-play'); if (b) { b.textContent = '▶'; b.setAttribute('aria-label', 'Play radar'); }
  }

  /* ---------- wind (v3, 27 Nov 2026) ----------
   * Whole-UK grid: 14 rows (48.5°N–61.5°N, 1° apart) x 13 columns (11°W–4°E, 1.25° apart) = 182 points,
   * Open-Meteo, Met Office seamless (UK 2 km model for about the first 2 days, then Met Office global 10 km),
   * 3-hourly steps for 5 days. Drawn as a smooth colour layer (speed), flowing white lines and sparse knot labels. */
  const WG = { LA0: 48.5, LA1: 61.5, LO0: -11, LO1: 4, NR: 14, NC: 13 };
  const UK_VIEW = [[49.08, -8.4], [61.15, 2.05]]; // Shetland to the Channel Islands, Northern Ireland included
  const WSTOPS = [[0, [191, 227, 255]], [5, [125, 198, 255]], [10, [74, 222, 128]], [15, [250, 204, 21]], [20, [251, 146, 60]], [25, [239, 68, 68]], [35, [190, 24, 93]]];
  function spdRGB(s) {
    if (s <= WSTOPS[0][0]) return WSTOPS[0][1];
    for (let i = 1; i < WSTOPS.length; i++) {
      if (s <= WSTOPS[i][0]) {
        const [a, ca] = WSTOPS[i - 1], [b, cb] = WSTOPS[i], t = (s - a) / (b - a);
        return [0, 1, 2].map(k => Math.round(ca[k] + (cb[k] - ca[k]) * t));
      }
    }
    return WSTOPS[WSTOPS.length - 1][1];
  }
  const WIND_CACHE_KEY = 'nppl_lw_windgrid_v2c';
  async function loadWindGrid() {
    const S = state; if (S.grid) return S.grid;
    try { // re-use a grid fetched in the last 30 minutes (keeps the free API use low)
      const c = JSON.parse(sessionStorage.getItem(WIND_CACHE_KEY) || 'null');
      if (c && Date.now() - c.at < 30 * 60000) { S.grid = c.g; return S.grid; }
    } catch (_) {}
    const lats = [], lons = [];
    for (let r = 0; r < WG.NR; r++) for (let c = 0; c < WG.NC; c++) {
      lats.push((WG.LA0 + (WG.LA1 - WG.LA0) * r / (WG.NR - 1)).toFixed(2));
      lons.push((WG.LO0 + (WG.LO1 - WG.LO0) * c / (WG.NC - 1)).toFixed(2));
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&hourly=wind_speed_10m,wind_direction_10m&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=5&temporal_resolution=hourly_3`;
    const d = await getJSON(url, 20000);
    const arr = Array.isArray(d) ? d : [d];
    const a0 = arr[0];
    const off = (a0.utc_offset_seconds || 0) * 1000;
    // Open-Meteo gives local wall-clock times; convert to real instants (ms since 1970)
    const times = a0.hourly.time.map(t => Date.parse(t + ':00Z') - off);
    const spd = arr.map(o => o.hourly.wind_speed_10m);
    const dir = arr.map(o => o.hourly.wind_direction_10m);
    S.grid = { times, spd, dir };
    try { sessionStorage.setItem(WIND_CACHE_KEY, JSON.stringify({ at: Date.now(), g: S.grid })); } catch (_) {}
    return S.grid;
  }
  /* Bilinear value at (lat, lon) for time step k. Speed is interpolated directly; direction through
   * the u/v wind components so that, for example, 350° and 010° average to 000° and not 180°. */
  function windAt(g, k, lat, lon) {
    const fy = (lat - WG.LA0) / (WG.LA1 - WG.LA0) * (WG.NR - 1), fx = (lon - WG.LO0) / (WG.LO1 - WG.LO0) * (WG.NC - 1);
    if (fx < 0 || fy < 0 || fx > WG.NC - 1 || fy > WG.NR - 1) return null;
    const x0 = Math.min(WG.NC - 2, Math.floor(fx)), y0 = Math.min(WG.NR - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    const idx = [[y0, x0, (1 - tx) * (1 - ty)], [y0, x0 + 1, tx * (1 - ty)], [y0 + 1, x0, (1 - tx) * ty], [y0 + 1, x0 + 1, tx * ty]];
    let s = 0, u = 0, v = 0;
    for (const [r, c, w] of idx) {
      const i = r * WG.NC + c, sp = g.spd[i][k], dr = g.dir[i][k];
      if (sp == null || dr == null) return null;
      const a = dr * Math.PI / 180;
      s += sp * w; u += -sp * Math.sin(a) * w; v += -sp * Math.cos(a) * w; // u,v = where the air is going
    }
    let from = (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360;
    return { spd: s, from };
  }
  // Web Mercator helpers so the colour picture lines up with the map exactly.
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const latFromMercY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  function windImage(g, k) {
    const W = 140, y0 = mercY(WG.LA1), y1 = mercY(WG.LA0);
    const H = Math.round(W * (y0 - y1) / ((WG.LO1 - WG.LO0) * Math.PI / 180));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(W, H);
    for (let j = 0; j < H; j++) {
      const lat = latFromMercY(y0 - (y0 - y1) * (j + 0.5) / H);
      for (let i = 0; i < W; i++) {
        const lon = WG.LO0 + (WG.LO1 - WG.LO0) * (i + 0.5) / W;
        const w = windAt(g, k, lat, lon); const p = (j * W + i) * 4;
        if (!w) { img.data[p + 3] = 0; continue; }
        const c = spdRGB(w.spd); img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  }
  function drawKtLabels() {
    const S = state; if (!S || !S.map || !S.grid || S.tab !== 'wind') return;
    const L = window.L, map = S.map, g = S.grid, k = S.wk;
    if (S.kt) { map.removeLayer(S.kt); S.kt = null; }
    const sz = map.getSize(), GAP = 76, ms = [];
    // Keep numbers clear of the zoom buttons, the time badge and the map credit.
    const left = 8, right = sz.x - 8, top = 8, bot = sz.y - 28;
    const pins = [map.latLngToContainerPoint([EGTB.lat, EGTB.lon]), map.latLngToContainerPoint([AMERSHAM.lat, AMERSHAM.lon])];
    const mr = map.getContainer().getBoundingClientRect();
    const br = document.getElementById('lw-wbadge');
    const zb = document.querySelector('#lw-map .leaflet-control-zoom');
    const boxes = [br && !br.hidden ? br.getBoundingClientRect() : null, zb ? zb.getBoundingClientRect() : null, ...[...document.querySelectorAll('#lw-map .lw-pin-t, #lw-map .leaflet-control-attribution')].map(el => el.getBoundingClientRect())].filter(Boolean);
    const blocked = (x, y) => pins.some(p => Math.hypot(p.x - x, p.y - y) < 48) || boxes.some(bb => !(x + mr.left > bb.right + 6 || x + mr.left + 28 < bb.left - 2 || y + mr.top > bb.bottom + 4 || y + mr.top + 16 < bb.top - 2));
    for (let y = top + GAP / 2; y < bot; y += GAP) for (let x = left + GAP / 2; x < right; x += GAP) {
      if (blocked(x, y)) continue;
      const ll = map.containerPointToLatLng([x, y]); const w = windAt(g, k, ll.lat, ll.lng);
      if (!w || w.spd < 0.5) continue;
      const n = Math.round(w.spd);
      ms.push(L.marker(ll, { interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({
        className: 'lw-kt', iconSize: [28, 16], iconAnchor: [14, 8],
        html: `<span data-kt="${n}" data-lat="${ll.lat.toFixed(3)}" data-lon="${ll.lng.toFixed(3)}">${n}</span>`
      }) }));
    }
    S.kt = L.layerGroup(ms).addTo(map);
  }
  function pauseLines() {
    const S = state; if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    const cv = document.getElementById('lw-wind');
    if (cv) { const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); }
  }
  function startLines() {
    const S = state; if (!S || !S.map || S.tab !== 'wind') return;
    const cv = document.getElementById('lw-wind'); if (!cv) return;
    const map = S.map, L = window.L;
    const pane = map.getPane('lw-flow');
    if (pane && cv.parentElement !== pane) pane.appendChild(cv);
    // Keep the canvas fixed to the screen while it lives in a moving Leaflet pane,
    // so lines sit under the knot numbers, pins and coastlines.
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const sz = map.getSize(), W = sz.x, H = sz.y, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
    cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.display = 'block';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // Enough particles to read as flow on the whole-UK view, not so many that a zoomed view looks messy.
    const nPart = Math.max(260, Math.min(400, Math.round(W * H / 430)));
    const rand = () => [Math.random() * W, Math.random() * H, 45 + Math.floor(Math.random() * 75)];
    if (!S.parts || S.parts.length !== nPart) S.parts = Array.from({ length: nPart }, rand);
    const step = () => {
      if (!state || S.tab !== 'wind' || !S.grid) return;
      const map = S.map, g = S.grid, k = S.wk;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.96)'; // slow fade so trails stay long enough to read as lines
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      const z = map.getZoom();
      const px = 0.22 * Math.pow(2, z - 5); // pixels per knot, each frame
      const cap = z < 6 ? 3.6 : z < 7.5 ? 2.8 : 2.3;
      const minStep = z < 6 ? 1.5 : 0.9;
      for (const p of S.parts) {
        const ll = map.containerPointToLatLng([p[0], p[1]]);
        const w = windAt(g, k, ll.lat, ll.lng);
        if (!w || w.spd < 0.4 || p[2]-- <= 0) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; continue; }
        const a = w.from * Math.PI / 180;
        const u = -w.spd * Math.sin(a), v = -w.spd * Math.cos(a); // where the air is going, east and north
        const stepLen = Math.max(minStep, Math.min(cap, Math.hypot(u, v) * px)) || 0;
        const len = Math.hypot(u, v) || 1;
        const nx = p[0] + u / len * stepLen, ny = p[1] - v / len * stepLen;
        // Dark outline then a brighter white stroke, so lines stay visible over red or pale colour.
        ctx.strokeStyle = 'rgba(8,10,24,0.42)';
        ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.8 + Math.min(0.16, w.spd / 50)) + ')';
        ctx.lineWidth = 1.95;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny); ctx.stroke();
        p[0] = nx; p[1] = ny;
        if (nx < -12 || ny < -12 || nx > W + 12 || ny > H + 12) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; }
      }
      S.raf = requestAnimationFrame(step);
    };
    if (S.raf) cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(step);
  }

  function windStepLabel(g, k) {
    const t = new Date(g.times[k]);
    const model = S_UKV_END && g.times[k] <= S_UKV_END ? 'Met Office UK 2 km model' : 'Met Office global 10 km model';
    return `<b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> · forecast, ${model}`;
  }
  let S_UKV_END = null; // last time covered by the Met Office UK 2 km model (from loadUkvEnd)
  async function loadUkvEnd() {
    if (S_UKV_END) return S_UKV_END;
    try {
      const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${EGTB.lat}&longitude=${EGTB.lon}&hourly=wind_speed_10m&models=ukmo_uk_deterministic_2km&forecast_days=5&timezone=Europe%2FLondon`);
      const off = (d.utc_offset_seconds || 0) * 1000, v = d.hourly.wind_speed_10m;
      for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) { S_UKV_END = Date.parse(d.hourly.time[i] + ':00Z') - off; break; }
    } catch (_) {}
    return S_UKV_END;
  }
  function showWindStep(k) {
    const S = state; if (!S || !S.grid || !S.map) return;
    const g = S.grid; k = Math.max(0, Math.min(g.times.length - 1, k)); S.wk = k;
    const L = window.L, b = L.latLngBounds([[WG.LA0, WG.LO0], [WG.LA1, WG.LO1]]);
    const url = windImage(g, k);
    if (!S.heat) S.heat = L.imageOverlay(url, b, { opacity: 0.72, className: 'lw-heat', interactive: false, zIndex: 300 });
    else S.heat.setUrl(url);
    if (S.tab === 'wind' && !S.map.hasLayer(S.heat)) S.heat.addTo(S.map);
    drawKtLabels();
    if (!S.raf) startLines();
    const sl = document.getElementById('lw-wslider'); if (sl) sl.value = String(k);
    const t = document.getElementById('lw-wind-time'); if (t) t.innerHTML = windStepLabel(g, k);
    const bd = document.getElementById('lw-wbadge'); if (bd) { const tt = new Date(g.times[k]); bd.hidden = S.tab !== 'wind'; bd.innerHTML = `<b>${esc(ukDay(tt))}</b><small>${esc(ukTime(tt))} UK time</small>`; }
    const day = ukDayKey(g.times[k]);
    document.querySelectorAll('[data-lw-wday]').forEach(bt => { const on = bt.dataset.lwWday === day; bt.classList.toggle('on', on); bt.setAttribute('aria-pressed', on); });
    if (S.pop && S.pop.isOpen && S.pop.isOpen()) windPopup(S.pop.getLatLng());
  }
  const ukDayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const ukHour = ms => +new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false });
  function windPopup(ll) {
    const S = state; if (!S || !S.grid || S.tab !== 'wind') return;
    const w = windAt(S.grid, S.wk, ll.lat, ll.lng);
    const html = w ? `<div class="lw-pop"><b>From ${p3(w.from)}° true</b> (from the ${esc(compass(w.from))})<br><b>${Math.round(w.spd)} knots (kt)</b> at 10 metres<br><span>Forecast for this spot, estimated between model points</span></div>`
      : '<div class="lw-pop">No wind data here. Tap inside the UK area.</div>';
    if (!S.pop) S.pop = window.L.popup({ closeButton: true, autoPan: true, maxWidth: 240, className: 'lw-popwrap' });
    S.pop.setLatLng(ll).setContent(html).openOn(S.map);
  }
  function clearWind() {
    const S = state; if (!S || !S.map) return;
    stopWindPlay();
    pauseLines();
    const cv = document.getElementById('lw-wind'); if (cv) cv.style.display = 'none';
    if (S.heat && S.map.hasLayer(S.heat)) S.map.removeLayer(S.heat);
    if (S.kt) { S.map.removeLayer(S.kt); S.kt = null; }
    S.parts = null;
    if (S.pop) S.map.closePopup(S.pop);
    showCoast(false);
    const bd = document.getElementById('lw-wbadge'); if (bd) bd.hidden = true;
  }
  function buildWindControls(g) {
    const sl = document.getElementById('lw-wslider'); sl.max = String(g.times.length - 1);
    const days = []; g.times.forEach((t, k) => { const d = ukDayKey(t); if (!days.find(x => x.d === d)) days.push({ d, k, t }); });
    document.getElementById('lw-wdays').innerHTML = days.slice(0, 5).map(x => `<button type="button" class="lw-wday" data-lw-wday="${x.d}" aria-pressed="false">${esc(new Date(x.t).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short' }))}<small>${esc(new Date(x.t).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }))}</small></button>`).join('');
    document.querySelectorAll('[data-lw-wday]').forEach(bt => bt.addEventListener('click', () => {
      stopWindPlay();
      const d = bt.dataset.lwWday; const S = state; if (!S) return;
      // jump to 12:00 UK time that day, or the first step left today
      let best = -1; S.grid.times.forEach((t, k) => { if (ukDayKey(t) === d && best < 0 && (ukHour(t) >= 12 || k === S.grid.times.length - 1)) best = k; });
      if (best < 0) S.grid.times.forEach((t, k) => { if (ukDayKey(t) === d) best = k; });
      showWindStep(Math.max(best, S.wnow));
    }));
  }
  function toggleWindPlay() { const S = state; if (!S) return; if (S.wtimer) stopWindPlay(); else startWindPlay(); }
  function startWindPlay() {
    const S = state; if (!S || !S.grid) return;
    const b = document.getElementById('lw-wplay'); b.textContent = '❚❚'; b.setAttribute('aria-label', 'Pause wind forecast');
    if (S.wk >= S.grid.times.length - 1) showWindStep(S.wnow);
    S.wtimer = setInterval(() => { if (!state || !state.grid) return; const n = S.wk + 1; if (n >= S.grid.times.length) stopWindPlay(); else showWindStep(n); }, 900);
  }
  function stopWindPlay() {
    const S = state; if (!S) return;
    if (S.wtimer) { clearInterval(S.wtimer); S.wtimer = null; }
    const b = document.getElementById('lw-wplay'); if (b) { b.textContent = '▶'; b.setAttribute('aria-label', 'Play wind forecast'); }
  }
  let coastP = null;
  function loadCoast() {
    if (window.LW_COAST) return Promise.resolve(window.LW_COAST);
    if (coastP) return coastP;
    coastP = new Promise(res => { const sc = document.createElement('script'); sc.src = 'js/vendor/coast-uk.js'; sc.onload = () => res(window.LW_COAST || null); sc.onerror = () => { coastP = null; res(null); }; document.head.appendChild(sc); });
    return coastP;
  }
  function showCoast(on) {
    const S = state; if (!S || !S.map) return;
    if (on && !S.coast && window.LW_COAST) {
      S.coast = window.L.polyline(window.LW_COAST.map(l => l.map(([x, y]) => [y, x])), { color: '#ffffff', weight: 1.3, opacity: 0.9, interactive: false, renderer: window.L.svg({ pane: 'lw-labels' }) });
    }
    if (!S.coast) return;
    if (on && !S.map.hasLayer(S.coast)) S.coast.addTo(S.map);
    if (!on && S.map.hasLayer(S.coast)) S.map.removeLayer(S.coast);
  }
  async function startWind() {
    const S = state; if (!S || !S.map) return;
    loadCoast().then(() => { if (state && state.tab === 'wind') showCoast(true); });
    const t = document.getElementById('lw-wind-time');
    let g;
    try { [g] = await Promise.all([loadWindGrid(), loadUkvEnd()]); }
    catch (e) { if (t) t.textContent = 'Wind data is unavailable right now. Try again later.'; return; }
    if (!state || S.tab !== 'wind') return;
    if (!S.wbuilt) {
      buildWindControls(g); S.wbuilt = true;
      const now = Date.now(); let k0 = 0;
      g.times.forEach((tm, k) => { if (tm <= now) k0 = k; });
      S.wnow = k0; document.getElementById('lw-wslider').min = String(k0);
      S.wk = k0;
    }
    showWindStep(S.wk);
  }

  /* ---------- conditions at EGTB ---------- */
  const WMO = { 0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Heavy freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Heavy freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail' };
  const ftRound = f => f >= 1000 ? Math.round(f / 100) * 100 : Math.round(f / 50) * 50;
  function visText(m) {
    if (m == null) return 'Check with airfield';
    if (m >= 10000) return '10 km or more';
    if (m >= 5000) return (m / 1000).toFixed(0) + ' km';
    if (m >= 1000) return (m / 1000).toFixed(1) + ' km';
    return Math.round(m / 50) * 50 + ' metres';
  }
  async function loadNow(force) {
    const S = state; if (!S) return;
    const body = document.getElementById('lw-now-body');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${EGTB.lat}&longitude=${EGTB.lon}&current=temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,cloud_cover_low,cloud_base,visibility,weather_code&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon`;
    try {
      const d = await getJSON(url);
      if (!state || !S.alive) return;
      const c = d.current || {};
      const when = c.time ? new Date(Date.parse(c.time + ':00Z') - (d.utc_offset_seconds || 0) * 1000) : null;
      const row = (k, v, big) => `<div class="lw-row${big ? ' lw-row-big' : ''}"><span class="lw-k">${k}</span><span class="lw-v">${v}</span></div>`;
      const cb = c.cloud_base;
      body.innerHTML = `
        <div class="lw-windbig">
          <span class="lw-windarrow" style="transform:rotate(${(c.wind_direction_10m + 180) % 360}deg)" aria-hidden="true">↑</span>
          <div><div class="lw-windmain">${p3(c.wind_direction_10m)}° true · ${Math.round(c.wind_speed_10m)} knots (kt)</div>
          <div class="lw-windsub">From the ${compass(c.wind_direction_10m)}${c.wind_gusts_10m != null ? ` · gusts ${Math.round(c.wind_gusts_10m)} knots (kt)` : ''}</div></div>
        </div>
        ${row('Visibility', esc(visText(c.visibility)))}
        ${row('Cloud cover', c.cloud_cover != null ? `${Math.round(c.cloud_cover)}% total · ${Math.round(c.cloud_cover_low)}% low cloud` : 'Check with airfield')}
        ${row('Cloud base (model estimate)', cb != null ? `about ${ftRound(cb * 3.28084).toLocaleString('en-GB')} feet (ft), ${Math.round(cb)} metres (m)` : 'Check with airfield')}
        ${row('Weather', esc(WMO[c.weather_code] || 'Check with airfield'))}
        ${row('Temperature / dew point', c.temperature_2m != null ? `${c.temperature_2m.toFixed(1)}°C / ${c.dew_point_2m != null ? c.dew_point_2m.toFixed(1) + '°C' : '–'}` : '–')}
        <p class="lw-note">Met Office model value for Booker${when ? ` at <b>${esc(ukTime(when))} UK time</b>, ${esc(ukDay(when))}` : ''}. Model data, not an observation.</p>`;
    } catch (e) {
      if (!state) return;
      body.innerHTML = `<p class="lw-err">Couldn't load current conditions. Check your connection and tap Refresh.</p>`;
    }
    loadMetar(force);
  }
  async function loadMetar(force) {
    const S = state; if (!S) return;
    const box = document.getElementById('lw-metar-body');
    if (typeof AirfieldWeather === 'undefined' || !AirfieldWeather.station) { box.innerHTML = '<p class="lw-err">METAR (meteorological aerodrome report) is unavailable.</p>'; return; }
    for (const [icao, name, la, lo] of METAR_STATIONS) {
      try {
        const s = await AirfieldWeather.station(icao, force);
        if (!state) return;
        if (!s || !s.metar || s.metar.nil) continue;
        const db = AirfieldWeather._t.distBrg(EGTB.lat, EGTB.lon, la, lo);
        box.innerHTML = `<h2 class="lw-metar-h">Latest METAR (meteorological aerodrome report)</h2>
          <p class="lw-note">Nearest reporting station: ${esc(name)} (${esc(icao)}), about ${Math.round(db.nm)} nautical miles (NM) ${esc(compass(db.brg))} of Booker.</p>
          ${AirfieldWeather.metarCard(s, `METAR ${esc(icao)} ${esc(name)}`)}`;
        return;
      } catch (e) { /* try next station */ }
    }
    if (state) box.innerHTML = `<p class="lw-err">Couldn't load a METAR (meteorological aerodrome report) right now. Check your connection and tap Refresh.</p>`;
  }

  /* ---------- 5-day forecast for Booker (v2, 27 Nov 2026) ----------
   * Open-Meteo, Met Office seamless (UK 2 km model for about the first 2 days, then Met Office global 10 km).
   * Chance of rain comes from Open-Meteo's default "best match" blend, because a single Met Office run only gives
   * a rough yes/no; this is stated on screen. */
  const SUN = '<circle cx="24" cy="24" r="9" fill="url(#wsun)"/><g stroke="#fbbf24" stroke-width="3" stroke-linecap="round"><path d="M24 5v5M24 38v5M5 24h5M38 24h5M10.6 10.6l3.5 3.5M33.9 33.9l3.5 3.5M10.6 37.4l3.5-3.5M33.9 14.1l3.5-3.5"/></g>';
  const SUNSM = '<circle cx="17" cy="17" r="7" fill="url(#wsun)"/><g stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"><path d="M17 4v4M4 17h4M7.8 7.8l2.8 2.8M26.2 7.8l-2.8 2.8M7.8 26.2l2.8-2.8"/></g>';
  const CLOUD = (y, c) => `<path d="M14 ${y + 16}h21a7.5 7.5 0 0 0 .8-15A10 10 0 0 0 16.6 ${y + 2.6} 7.5 7.5 0 0 0 14 ${y + 16}z" fill="${c || 'url(#wcl)'}" stroke="#94a3b8" stroke-width="1"/>`;
  const RAIN = '<g stroke="#38bdf8" stroke-width="2.8" stroke-linecap="round"><path d="M17 36l-2 5M25 36l-2 5M33 36l-2 5"/></g>';
  const SNOW = '<g fill="#e0f2fe"><circle cx="16" cy="39" r="2.2"/><circle cx="24" cy="42" r="2.2"/><circle cx="32" cy="39" r="2.2"/></g>';
  const BOLT = '<path d="M25 33l-5 8h4l-2 6 7-9h-4l2-5z" fill="#facc15" stroke="#a16207" stroke-width=".8"/>';
  const FOG = '<g stroke="#cbd5e1" stroke-width="3" stroke-linecap="round"><path d="M9 33h30M13 39h24M9 45h22"/></g>';
  function wxIcon(code, size) {
    const s = size || 48; let b;
    if (code === 0 || code === 1) b = SUN;
    else if (code === 2) b = SUNSM + CLOUD(14);
    else if (code === 3) b = CLOUD(12, 'url(#wcd)');
    else if (code === 45 || code === 48) b = CLOUD(4, 'url(#wcd)') + FOG;
    else if ([71, 73, 75, 77, 85, 86].includes(code)) b = CLOUD(8, 'url(#wcd)') + SNOW;
    else if (code >= 95) b = CLOUD(8, '#64748b') + BOLT;
    else if (code === 80 || code === 81 || code === 82) b = SUNSM + CLOUD(10) + RAIN;
    else if (code >= 51) b = CLOUD(8, 'url(#wcd)') + RAIN;
    else b = CLOUD(12);
    return `<svg class="lw-wx" viewBox="0 0 48 48" width="${s}" height="${s}" aria-hidden="true"><defs>
      <radialGradient id="wsun" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fef08a"/><stop offset="1" stop-color="#f59e0b"/></radialGradient>
      <linearGradient id="wcl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cbd5e1"/></linearGradient>
      <linearGradient id="wcd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2e8f0"/><stop offset="1" stop-color="#94a3b8"/></linearGradient></defs>${b}</svg>`;
  }
  const cloudWords = p => p == null ? 'Check with airfield' : p < 13 ? 'Clear' : p < 38 ? 'A few clouds' : p < 63 ? 'Partly cloudy' : p < 88 ? 'Mostly cloudy' : 'Overcast';
  function vecMean(rows) { // rows of {spd, dir}: mean direction the wind comes FROM
    let u = 0, v = 0; rows.forEach(r => { const a = r.dir * Math.PI / 180; u += r.spd * Math.sin(a); v += r.spd * Math.cos(a); });
    return (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
  }
  const ftText = m => { const f = m * 3.28084; return f < 500 ? 'below 500 ft (very low cloud or fog)' : `about ${ftRound(f).toLocaleString('en-GB')} ft`; };
  const hrCb = (m, cover) => m == null ? 'Base: not forecast' : cover < 20 ? 'Little cloud' : m <= 0 ? 'Base: not estimated' : m * 3.28084 < 500 ? 'Base below 500 ft' : `Base about ${ftRound(m * 3.28084).toLocaleString('en-GB')} ft`;
  async function loadForecast(force) {
    const S = state; if (!S) return;
    const box = document.getElementById('lw-fc-body');
    if (S.fc && !force) return renderForecast();
    box.innerHTML = '<p class="lw-note">Loading the 5-day forecast…</p>';
    const base = `https://api.open-meteo.com/v1/forecast?latitude=${EGTB.lat}&longitude=${EGTB.lon}&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=5`;
    try {
      const [uk, bm] = await Promise.all([
        getJSON(`${base}&models=ukmo_seamless&hourly=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,cloud_cover_low,cloud_base,visibility&daily=weather_code,temperature_2m_max,temperature_2m_min`),
        getJSON(`${base}&hourly=precipitation_probability&daily=precipitation_probability_max`),
        loadUkvEnd()
      ]);
      if (!state || !S.alive) return;
      S.fc = { uk, bm }; renderForecast();
    } catch (e) {
      if (!state) return;
      box.innerHTML = '<p class="lw-err">Couldn\'t load the 5-day forecast. Check your connection and tap Refresh.</p>';
    }
  }
  function renderForecast() {
    const S = state; if (!S || !S.fc) return;
    const { uk, bm } = S.fc, h = uk.hourly, dy = uk.daily, off = (uk.utc_offset_seconds || 0) * 1000;
    const hrs = h.time.map((t, i) => ({ t, ms: Date.parse(t + ':00Z') - off, day: t.slice(0, 10), hr: +t.slice(11, 13),
      temp: h.temperature_2m[i], code: h.weather_code[i], spd: h.wind_speed_10m[i], dir: h.wind_direction_10m[i], gst: h.wind_gusts_10m[i],
      cc: h.cloud_cover[i], ccl: h.cloud_cover_low[i], cb: h.cloud_base[i], vis: h.visibility[i], pop: bm.hourly.precipitation_probability[i] }));
    const now = Date.now();
    const cards = dy.time.map((d, di) => {
      const day = hrs.filter(x => x.day === d);
      const dayt = day.filter(x => x.hr >= 9 && x.hr <= 18 && x.spd != null && x.dir != null);
      const from = dayt.length ? vecMean(dayt) : null;
      const sMin = dayt.length ? Math.round(Math.min(...dayt.map(x => x.spd))) : null, sMax = dayt.length ? Math.round(Math.max(...dayt.map(x => x.spd))) : null;
      const gMax = dayt.length ? Math.round(Math.max(...dayt.map(x => x.gst || 0))) : null;
      const ccMean = dayt.length ? dayt.reduce((a, x) => a + x.cc, 0) / dayt.length : null;
      const cbs = dayt.filter(x => x.cb != null && x.cb > 0 && x.cc >= 20).map(x => x.cb);
      const lowCb = cbs.length ? Math.min(...cbs) : null;
      const anyCb = dayt.some(x => x.cb != null);
      const pop = bm.daily.precipitation_probability_max[di];
      const dt = new Date(Date.parse(d + 'T12:00:00Z'));
      const name = di === 0 ? 'Today' : di === 1 ? 'Tomorrow' : dt.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long' });
      const date = dt.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
      const dcodes = dayt.map(x => x.code).filter(x => x != null);
      const code = dcodes.length ? Math.max(...dcodes) : dy.weather_code[di]; // most significant weather 09:00-18:00
      const ukv = S_UKV_END && Date.parse(d + 'T18:00:00Z') - off <= S_UKV_END ? 'Met Office UK 2 km model' : (S_UKV_END && Date.parse(d + 'T00:00:00Z') - off <= S_UKV_END ? 'Met Office UK 2 km, then global 10 km model' : 'Met Office global 10 km model');
      const slots = day.filter(x => [6, 9, 12, 15, 18].includes(x.hr) && x.ms >= now - 3 * 3600e3);
      const strip = slots.length ? slots.map(x => `<div class="lw-hr">
          <div class="lw-hr-t">${String(x.hr).padStart(2, '0')}:00</div>
          ${wxIcon(x.code, 34)}
          <div class="lw-hr-w"><span class="lw-hr-ar" style="transform:rotate(${Math.round((x.dir + 180) % 360)}deg)" aria-hidden="true">↑</span><b>${p3(x.dir)}° ${Math.round(x.spd)} kt</b><small>${x.gst != null ? 'gusts ' + Math.round(x.gst) + ' kt' : ''}</small></div>
          <div class="lw-hr-c"><b>${esc(hrCb(x.cb, x.cc))}</b><small>${Math.round(x.cc)}% cloud · ${x.pop != null ? x.pop + '% rain' : ''}</small></div>
        </div>`).join('') : '<p class="lw-note">No more daytime hours left today.</p>';
      return `<section class="lw-day">
        <button type="button" class="lw-day-h" data-lw-day="${di}" aria-expanded="false" aria-controls="lw-day-${di}">
          <span class="lw-day-ic">${wxIcon(code, 54)}</span>
          <span class="lw-day-main">
            <span class="lw-day-name">${esc(name)} <small>${esc(date)}</small></span>
            <span class="lw-day-wx">${esc(WMO[code] || 'Check with airfield')}</span>
          </span>
          <span class="lw-day-temp"><b>${Math.round(dy.temperature_2m_max[di])}°</b><small>${Math.round(dy.temperature_2m_min[di])}°</small></span>
        </button>
        <div class="lw-day-facts">
          <div class="lw-fact lw-fact-wind"><span class="lw-fk">Daytime wind</span><span class="lw-fv">${from != null ? `<span class="lw-day-ar" style="transform:rotate(${Math.round((from + 180) % 360)}deg)" aria-hidden="true">↑</span>From ${p3(from)}° true (${esc(compass(from))}) · ${sMin === sMax ? sMax : sMin + '–' + sMax} kt, gusts ${gMax} kt` : 'Check with airfield'}</span></div>
          <div class="lw-fact"><span class="lw-fk">Chance of rain</span><span class="lw-fv">${pop != null ? pop + '%' : 'Check with airfield'}</span></div>
          <div class="lw-fact"><span class="lw-fk">Cloud</span><span class="lw-fv">${esc(cloudWords(ccMean))}${ccMean != null ? ` (${Math.round(ccMean)}%)` : ''}${lowCb != null ? ` · lowest base ${ftText(lowCb)}` : (anyCb ? '' : ' · base not forecast this far ahead')}</span></div>
        </div>
        <div class="lw-day-x" id="lw-day-${di}" hidden>
          <p class="lw-note lw-hr-h">Every 3 hours, UK time. Arrows point the way the wind is blowing. Wind in degrees true and knots (kt).</p>
          ${strip}
        </div>
        <button type="button" class="lw-day-more" data-lw-day="${di}" aria-expanded="false">Show hour by hour ▾</button>
        <p class="lw-day-src">Forecast: ${esc(ukv)}. Weather picture and cloud for 09:00 to 18:00 UK time.</p>
      </section>`;
    }).join('');
    document.getElementById('lw-fc-body').innerHTML = `${cards}
      <p class="lw-note">All values are computer model forecasts, not observations. "Daytime" means 09:00 to 18:00 UK time. Cloud base is a model estimate in feet (ft) above ground; the Met Office global model does not give one, so it shows only for about the first 2 days. Chance of rain is Open-Meteo's blend of models.</p>`;
    document.querySelectorAll('[data-lw-day]').forEach(b => b.addEventListener('click', () => {
      const i = b.dataset.lwDay, x = document.getElementById('lw-day-' + i), open = x.hidden;
      x.hidden = !open;
      document.querySelectorAll(`[data-lw-day="${i}"]`).forEach(bb => bb.setAttribute('aria-expanded', open));
      const more = document.querySelector(`.lw-day-more[data-lw-day="${i}"]`); if (more) more.textContent = open ? 'Hide hour by hour ▴' : 'Show hour by hour ▾';
    }));
  }

  window.LiveWeatherUI = { view, mount, unmount };
})();
