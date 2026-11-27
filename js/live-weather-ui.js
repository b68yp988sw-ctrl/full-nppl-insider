/* Live weather page (26 Nov 2026).
 * Map: Leaflet 1.9.4 (bundled in js/vendor/leaflet, BSD-2-Clause), loaded only when this page opens.
 * Rain radar: RainViewer public API (api.rainviewer.com/public/weather-maps.json), keyless. Free tiles go to zoom 7,
 *   so Leaflet scales them up beyond that.
 * Satellite: Esri World Imagery + Esri reference labels; optional NASA GIBS VIIRS (NOAA-20) true-colour cloud image of today.
 * Wind, temperature and pressure (v5): Open-Meteo (keyless), Met Office seamless model, 5 days in 3-hour steps, at the
 *   surface or a pressure level (wind and temperature). Whole-UK 14 x 13 grid; zoomed in, a fine lattice so each number is
 *   the model's own forecast for that point. Mean sea level pressure with isobars. Tap for that spot's forecast.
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
        ${tab('radar', 'Radar')}${tab('sat', 'Satellite')}${tab('wind', 'Maps')}${tab('fc', '5 days')}${hasWarn ? tab('warn', 'Warnings') : ''}${hasGo ? tab('go', 'Go / no-go') : ''}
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
        <div class="lw-seg" role="group" aria-label="What the map shows">
          <button type="button" class="lw-segb on" data-lw-mode="wind" aria-pressed="true">Wind</button>
          <button type="button" class="lw-segb" data-lw-mode="tmp" aria-pressed="false">Temperature</button>
          <button type="button" class="lw-segb" data-lw-mode="pres" aria-pressed="false">Pressure</button>
        </div>
        <div class="lw-hts" role="group" aria-label="Height">
          <div class="lw-hts-h"><b>Height</b> · feet (ft) above mean sea level (AMSL), approximate</div>
          <div class="lw-hts-b">${LEVELS.map(l => `<button type="button" class="lw-htb${l.id === 'sfc' ? ' on' : ''}" data-lw-lvl="${l.id}" aria-pressed="${l.id === 'sfc'}">${l.btn}</button>`).join('')}</div>
        </div>
        <div class="lw-wlegend" id="lw-wlegend" aria-live="polite"></div>
        <div class="lw-wdays" id="lw-wdays" role="group" aria-label="Choose a day"></div>
        <div class="lw-wrow">
          <button type="button" class="lw-play" id="lw-wplay" aria-label="Play forecast">▶</button>
          <input type="range" id="lw-wslider" class="lw-slider" min="0" max="0" value="0" step="1" aria-label="Forecast time">
        </div>
        <div class="lw-time" id="lw-wind-time">Loading the forecast…</div>
        <p class="lw-note" id="lw-wnote">White lines show the way the wind is blowing. Numbers are knots (kt). Tap anywhere on the map for that spot's forecast.</p>
        <section class="lw-card lw-spot" id="lw-spot" hidden aria-labelledby="lw-spot-h">
          <h2 class="lw-spot-h" id="lw-spot-h">Winds and temperatures at height</h2>
          <div id="lw-spot-body"></div>
        </section>
      </div>
      ${hasWarn ? `<div id="lw-ctl-warn" class="lw-ctl lw-ctl-col" hidden>${WxWarnings.panelHtml()}</div>` : ''}
      ${hasGo ? FlyCheck.panelHtml() : ''}
      <section class="lw-card lw-fc" id="lw-fc" hidden aria-labelledby="lw-fc-h">
        <div class="lw-card-h"><h2 id="lw-fc-h">5-day forecast for Booker (EGTB)</h2><button type="button" class="lw-refresh" id="lw-fc-refresh">Refresh</button></div>
        <p class="lw-note lw-fc-intro">Tap a day to see it hour by hour.</p>
        <div id="lw-fc-body"><p class="lw-note">Loading the 5-day forecast…</p></div>
      </section>
      <section class="lw-card" id="lw-aloft" hidden aria-labelledby="lw-aloft-h">
        <div class="lw-card-h"><h2 id="lw-aloft-h">Winds and temperatures at height for Booker (EGTB)</h2></div>
        <label class="lw-aloft-sel">Time <select id="lw-aloft-time" aria-label="Forecast time"></select></label>
        <div id="lw-aloft-body"><p class="lw-note">Loading winds and temperatures at height…</p></div>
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
    const S = state = { alive: true, tab: 'radar', frames: [], radarLayers: [], idx: 0, timer: null, raf: 0, tileErr: 0, mode: 'wind', lvl: 'sfc' };
    document.querySelectorAll('[data-lw-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.lwTab)));
    document.getElementById('lw-refresh').addEventListener('click', () => { loadNow(true); });
    document.getElementById('lw-fc-refresh').addEventListener('click', () => { loadForecast(true); loadBookerAloft(true); });
    document.querySelectorAll('[data-lw-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.lwMode)));
    document.querySelectorAll('[data-lw-lvl]').forEach(b => b.addEventListener('click', () => setLevel(b.dataset.lwLvl)));
    document.getElementById('lw-aloft-time').addEventListener('change', renderBookerAloft);
    // The popup button sits inside Leaflet, which stops clicks bubbling, so listen in the capture phase.
    document.getElementById('lw-mapwrap').addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-lw-goto]'); if (b) { const el = document.getElementById(b.dataset.lwGoto); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, true);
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
      map.on('moveend zoomend popupopen popupclose', () => { if (S.tab === 'wind') { if (S.mode === 'wind') startLines(); drawLabels(); if (S.mode === 'pres') drawIso(); scheduleFine(); } });
      map.on('click', e => { if (S.tab === 'wind') spotTap(e.latlng); });
    }).catch(() => msg('The map could not load. Check your connection and open this page again.'));
  }

  function unmount() {
    if (!state) return;
    state.alive = false;
    stopPlay();
    if (typeof WxWarnings !== 'undefined') WxWarnings.stop();
    if (state.wtimer) clearInterval(state.wtimer);
    clearTimeout(state.fineT);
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
    document.getElementById('lw-fc').hidden = id !== 'fc'; document.getElementById('lw-aloft').hidden = id !== 'fc';
    const goEl = document.getElementById('lw-go'); if (goEl) goEl.hidden = id !== 'go';
    ['lw-now', 'lw-metar'].forEach(k => { const el = document.getElementById(k); if (el) el.hidden = id === 'go'; });
    if (typeof WxWarnings !== 'undefined' && id !== 'warn') WxWarnings.hide();
    if (id === 'go') { stopPlay(); if (S.map) clearWind(); FlyCheck.show(false); return; }
    if (id === 'fc') { stopPlay(); if (S.map) clearWind(); loadForecast(false); if (!S.bAloft) loadBookerAloft(false); return; }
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
    setTimeout(() => { if (state && state.map) { state.map.invalidateSize(); if (state.tab === 'wind') { if (state.mode === 'wind') startLines(); drawLabels(); } } }, 60);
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

  /* ---------- wind, temperature and pressure maps (v5, 27 Nov 2026) ----------
   * Data: Open-Meteo, Met Office seamless model (UK 2 km model for about the first 2 days, then the Met Office
   * global 10 km model), 3-hourly steps for 5 days, cell_selection=nearest so each value is the model cell at that spot.
   * Whole-UK view: 14 x 13 coarse grid (1° x 1.25°). Zoomed in (zoom 6.5 or more): a fine lattice on fixed spacings
   * (0.8° down to 0.05° of longitude) fetched for the visible area only and cached per point, so every number shown
   * is the model's own forecast for that exact point. Colour and lines are blended smoothly between points.
   * Heights: surface (10 m wind, 2 m temperature) or a pressure level. A level's real height comes from the model's
   * geopotential height and is shown in feet (ft) above mean sea level (AMSL). */
  const WG = { LA0: 48.5, LA1: 61.5, LO0: -11, LO1: 4, NR: 14, NC: 13 };
  const UK_VIEW = [[49.08, -8.4], [61.15, 2.05]]; // Shetland to the Channel Islands, Northern Ireland included
  const LEVELS = [
    { id: 'sfc', btn: 'Surface' },
    { id: '975', p: 975, btn: '≈1,000 ft' },
    { id: '950', p: 950, btn: '≈2,000 ft' },
    { id: '900', p: 900, btn: '≈3,000 ft' },
    { id: '850', p: 850, btn: '≈5,000 ft' },
    { id: '700', p: 700, btn: '≈10,000 ft' }
  ];
  const ALOFT_P = [1000, 975, 950, 925, 900, 850, 800, 700];
  const FINE_Z = 6.5, FINE_MAX = 260, FINE_DLON = [0.05, 0.1, 0.2, 0.4, 0.8];
  const OM = 'https://api.open-meteo.com/v1/forecast';
  const OMQ = '&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=5&temporal_resolution=hourly_3&cell_selection=nearest';
  const lvlOf = id => LEVELS.find(l => l.id === id) || LEVELS[0];
  const lvlVars = id => { const l = lvlOf(id); return l.p
    ? [`wind_speed_${l.p}hPa`, `wind_direction_${l.p}hPa`, `temperature_${l.p}hPa`, `geopotential_height_${l.p}hPa`]
    : ['wind_speed_10m', 'wind_direction_10m', 'temperature_2m', null, 'pressure_msl']; };
  const M2FT = 3.28084;
  const ft100 = m => (Math.round(m * M2FT / 100) * 100).toLocaleString('en-GB');
  const degC = t => { if (t == null) return '–'; const n = Math.round(t); return `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n)} °C`; };
  const WSTOPS = [[0, [191, 227, 255]], [5, [125, 198, 255]], [10, [74, 222, 128]], [15, [250, 204, 21]], [20, [251, 146, 60]], [25, [239, 68, 68]], [35, [190, 24, 93]]];
  const TSTOPS = [[-20, [124, 58, 237]], [-10, [59, 130, 246]], [0, [186, 230, 253]], [5, [74, 222, 128]], [10, [250, 204, 21]], [15, [251, 146, 60]], [20, [239, 68, 68]], [30, [159, 18, 57]]];
  const PSTOPS = [[980, [190, 24, 93]], [992, [239, 68, 68]], [1000, [251, 146, 60]], [1008, [250, 204, 21]], [1016, [74, 222, 128]], [1024, [56, 189, 248]], [1032, [59, 130, 246]], [1040, [67, 56, 202]]];
  function rampRGB(st, s) {
    if (s <= st[0][0]) return st[0][1];
    for (let i = 1; i < st.length; i++) {
      if (s <= st[i][0]) {
        const [a, ca] = st[i - 1], [b, cb] = st[i], t = (s - a) / (b - a);
        return [0, 1, 2].map(k => Math.round(ca[k] + (cb[k] - ca[k]) * t));
      }
    }
    return st[st.length - 1][1];
  }
  const timesOf = o => { const off = (o.utc_offset_seconds || 0) * 1000; return o.hourly.time.map(t => Date.parse(t + ':00Z') - off); };
  // Many small requests in parallel: the pressure-level data answers much faster in small batches.
  async function fetchPoints(lats, lons, vars) {
    const B = 25, jobs = [];
    for (let i = 0; i < lats.length; i += B) jobs.push(i);
    const parts = new Array(jobs.length);
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const n = next++, i = jobs[n];
        const d = await getJSON(`${OM}?latitude=${lats.slice(i, i + B).join(',')}&longitude=${lons.slice(i, i + B).join(',')}&hourly=${vars.join(',')}${OMQ}`, 45000);
        parts[n] = Array.isArray(d) ? d : [d];
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, worker));
    return [].concat(...parts);
  }
  // One grid point's series, lined up with the reference times (nulls where a time is missing).
  function toRec(o, vars, ref) {
    const h = o.hourly, tt = timesOf(o), pos = new Map(tt.map((t, i) => [t, i]));
    const pick = v => v && h[v] ? ref.map(t => { const i = pos.get(t); return i == null ? null : h[v][i]; }) : null;
    return { spd: pick(vars[0]), dir: pick(vars[1]), tmp: pick(vars[2]), gph: pick(vars[3]), msl: pick(vars[4] || 'pressure_msl'), elev: o.elevation };
  }
  // The model values at one point and time, or null (no data, or this pressure level is below the ground there).
  function ptVal(r, k) {
    if (!r) return null;
    const msl = r.msl ? r.msl[k] : null;
    const below = !!(r.gph && (r.gph[k] == null || (r.elev != null && r.gph[k] < r.elev)));
    const s = r.spd ? r.spd[k] : null, d = r.dir ? r.dir[k] : null, t = r.tmp ? r.tmp[k] : null;
    if (below) return msl != null ? { msl, below: true } : null;
    if (s == null || d == null || t == null) return msl != null ? { msl } : null;
    return { spd: s, from: d, tmp: t, msl };
  }
  /* Smooth value between grid points (used only for the colour and the moving lines, never for the numbers).
   * Speed and temperature are blended directly; direction through the u/v wind components so that 350° and 010°
   * blend to 000°, not 180°. */
  function fieldAt(g, k, lat, lon) {
    if (!g) return null;
    const fy = (lat - g.LA0) / (g.LA1 - g.LA0) * (g.NR - 1), fx = (lon - g.LO0) / (g.LO1 - g.LO0) * (g.NC - 1);
    if (!(fx >= 0 && fy >= 0 && fx <= g.NC - 1 && fy <= g.NR - 1)) return null;
    const x0 = Math.min(g.NC - 2, Math.floor(fx)), y0 = Math.min(g.NR - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    let s = 0, u = 0, v = 0, t = 0, p = 0, nw = 0, np = 0;
    for (const [r, c, w] of [[y0, x0, (1 - tx) * (1 - ty)], [y0, x0 + 1, tx * (1 - ty)], [y0 + 1, x0, (1 - tx) * ty], [y0 + 1, x0 + 1, tx * ty]]) {
      const q = ptVal(g.recs[r * g.NC + c], k); if (!q) return null;
      if (q.spd != null) {
        const a = q.from * Math.PI / 180;
        s += q.spd * w; u += -q.spd * Math.sin(a) * w; v += -q.spd * Math.cos(a) * w; t += q.tmp * w; nw++;
      }
      if (q.msl != null) { p += q.msl * w; np++; }
    }
    const out = {};
    if (nw === 4) { out.spd = s; out.from = (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360; out.tmp = t; }
    if (np === 4) out.msl = p;
    return (out.spd != null || out.msl != null) ? out : null;
  }
  const fieldAny = (k, lat, lon) => { const S = state; return (S && S.fine && fieldAt(S.fine, k, lat, lon)) || (S && fieldAt(S.grid, k, lat, lon)); };

  async function loadGrid(id) {
    const S = state; S.grids = S.grids || {};
    if (S.grids[id]) return S.grids[id];
    const key = 'nppl_lw_g5_' + id;
    try {
      const c = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (c && Date.now() - c.at < 30 * 60000) return (S.grids[id] = c.g);
    } catch (_) {}
    const lats = [], lons = [];
    for (let r = 0; r < WG.NR; r++) for (let c = 0; c < WG.NC; c++) {
      lats.push((WG.LA0 + (WG.LA1 - WG.LA0) * r / (WG.NR - 1)).toFixed(2));
      lons.push((WG.LO0 + (WG.LO1 - WG.LO0) * c / (WG.NC - 1)).toFixed(2));
    }
    const vars = lvlVars(id);
    const arr = await fetchPoints(lats, lons, vars);
    const times = timesOf(arr[0]);
    const g = Object.assign({}, WG, { times, recs: arr.map(o => toRec(o, vars, times)), lats, lons });
    S.grids[id] = g;
    try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), g })); } catch (_) {}
    return g;
  }

  /* ---- fine lattice for zoomed-in views ---- */
  function fineSpec(map) {
    const z = map.getZoom(); if (z < FINE_Z) return null;
    const raw = 36 * 360 / (256 * Math.pow(2, z));
    const b = map.getBounds().pad(0.06);
    for (let n = FINE_DLON.findIndex(d => d >= raw * 0.9), m = n < 0 ? FINE_DLON.length - 1 : n; m < FINE_DLON.length; m++) {
      const dlon = FINE_DLON[m], dlat = dlon * 0.625;
      const j0 = Math.floor(b.getSouth() / dlat), j1 = Math.ceil(b.getNorth() / dlat), i0 = Math.floor(b.getWest() / dlon), i1 = Math.ceil(b.getEast() / dlon);
      if ((j1 - j0 + 1) * (i1 - i0 + 1) <= FINE_MAX || m === FINE_DLON.length - 1) return { dlon, dlat, i0, i1, j0, j1, z };
    }
    return null;
  }
  const fineKey = (spec, j, i) => `${(j * spec.dlat).toFixed(5)},${(i * spec.dlon).toFixed(3)}`;
  function scheduleFine() { const S = state; if (!S) return; clearTimeout(S.fineT); S.fineT = setTimeout(loadFine, 350); }
  async function loadFine() {
    const S = state; if (!S || !S.map || S.tab !== 'wind' || !S.grid) return;
    const spec = fineSpec(S.map);
    const tok = (S.fineTok = (S.fineTok || 0) + 1);
    if (!spec) { if (S.fine) { S.fine = null; redrawField(); } return; }
    const id = S.mode === 'pres' ? 'sfc' : S.lvl; S.fcache = S.fcache || {};
    const cache = (S.fcache[id] = S.fcache[id] || new Map());
    const need = [];
    for (let j = spec.j0; j <= spec.j1; j++) for (let i = spec.i0; i <= spec.i1; i++) { const k = fineKey(spec, j, i); if (!cache.has(k)) need.push(k); }
    if (need.length) {
      setBusy(true);
      try {
        const vars = lvlVars(id);
        const arr = await fetchPoints(need.map(k => k.split(',')[0]), need.map(k => k.split(',')[1]), vars);
        arr.forEach((o, n) => cache.set(need[n], toRec(o, vars, S.grid.times)));
      } catch (e) {
        if (state && tok === S.fineTok) setBusy(false, true);
        return;
      }
      if (!state || tok !== S.fineTok || S.lvl !== id) return;
    }
    const recs = [], NR = spec.j1 - spec.j0 + 1, NC = spec.i1 - spec.i0 + 1;
    for (let j = spec.j0; j <= spec.j1; j++) for (let i = spec.i0; i <= spec.i1; i++) recs.push(cache.get(fineKey(spec, j, i)) || null);
    S.fine = { LA0: spec.j0 * spec.dlat, LA1: spec.j1 * spec.dlat, LO0: spec.i0 * spec.dlon, LO1: spec.i1 * spec.dlon, NR, NC, recs, spec };
    setBusy(false);
    redrawField();
  }
  function setBusy(on, failed) {
    const S = state; if (!S) return;
    const was = S.busy || S.fineFail; S.busy = on; S.fineFail = !!failed;
    updateBadge();
    if (was !== (S.busy || S.fineFail)) drawLabels(); // the badge changed size
  }

  /* ---- drawing ---- */
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const latFromMercY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  // Colour picture for grid g; maskFine leaves a hole where the fine lattice already has values.
  function fieldImage(g, k, mode, maskFine) {
    const S = state, W = 140, y0 = mercY(g.LA1), y1 = mercY(g.LA0);
    const H = Math.max(2, Math.round(W * (y0 - y1) / ((g.LO1 - g.LO0) * Math.PI / 180)));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(W, H);
    const st = mode === 'tmp' ? TSTOPS : mode === 'pres' ? PSTOPS : WSTOPS;
    for (let j = 0; j < H; j++) {
      const lat = latFromMercY(y0 - (y0 - y1) * (j + 0.5) / H);
      for (let i = 0; i < W; i++) {
        const lon = g.LO0 + (g.LO1 - g.LO0) * (i + 0.5) / W, p = (j * W + i) * 4;
        if (maskFine && S.fine && fieldAt(S.fine, k, lat, lon)) { img.data[p + 3] = 0; continue; }
        const w = fieldAt(g, k, lat, lon);
        if (!w) { img.data[p + 3] = 0; continue; }
        const val = mode === 'tmp' ? w.tmp : mode === 'pres' ? w.msl : w.spd;
        if (val == null) { img.data[p + 3] = 0; continue; }
        const c = rampRGB(st, val); img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  }
  function redrawField() {
    const S = state; if (!S || !S.map || !S.grid || S.tab !== 'wind') return;
    const L = window.L, map = S.map, k = S.wk;
    const gb = L.latLngBounds([[WG.LA0, WG.LO0], [WG.LA1, WG.LO1]]);
    const u1 = fieldImage(S.grid, k, S.mode, true);
    if (!S.heat) S.heat = L.imageOverlay(u1, gb, { opacity: 0.72, className: 'lw-heat', interactive: false, zIndex: 300 });
    else S.heat.setUrl(u1);
    if (!map.hasLayer(S.heat)) S.heat.addTo(map);
    if (S.fine) {
      const f = S.fine, fb = L.latLngBounds([[f.LA0, f.LO0], [f.LA1, f.LO1]]), u2 = fieldImage(f, k, S.mode, false);
      if (!S.heatF) S.heatF = L.imageOverlay(u2, fb, { opacity: 0.72, className: 'lw-heat lw-heat-f', interactive: false, zIndex: 301 });
      else { S.heatF.setUrl(u2); S.heatF.setBounds(fb); }
      if (!map.hasLayer(S.heatF)) S.heatF.addTo(map);
    } else if (S.heatF && map.hasLayer(S.heatF)) map.removeLayer(S.heatF);
    drawLabels();
    drawIso();
    if (S.mode === 'wind') { if (!S.raf) startLines(); } else { pauseLines(); const cv = document.getElementById('lw-wind'); if (cv) cv.style.display = 'none'; }
  }
  /* Numbers sit exactly on model grid points and show that point's own forecast. On the whole-UK view these are
   * the coarse grid points; zoomed in, the fine lattice points. Every Nth point is labelled so they stay spaced. */
  function drawLabels() {
    const S = state; if (!S || !S.map || !S.grid || S.tab !== 'wind') return;
    const L = window.L, map = S.map, k = S.wk;
    if (S.kt) { map.removeLayer(S.kt); S.kt = null; }
    const sz = map.getSize(), ms = [], z = map.getZoom(), ppd = 256 * Math.pow(2, z) / 360;
    const mr = map.getContainer().getBoundingClientRect();
    const pins = [map.latLngToContainerPoint([EGTB.lat, EGTB.lon]), map.latLngToContainerPoint([AMERSHAM.lat, AMERSHAM.lon])];
    const boxes = [...document.querySelectorAll('#lw-wbadge:not([hidden]), #lw-map .leaflet-control-zoom, #lw-map .lw-pin-t, #lw-map .leaflet-control-attribution, #lw-map .leaflet-popup')].map(el => el.getBoundingClientRect());
    const half = S.mode === 'pres' ? 32 : 24;
    const blocked = (x, y) => x < half + 2 || y < 12 || x > sz.x - half - 2 || y > sz.y - 14 || pins.some(p => Math.hypot(p.x - x, p.y - y) < 44) ||
      boxes.some(bb => !(x + mr.left - half > bb.right + 3 || x + mr.left + half < bb.left - 3 || y + mr.top - 9 > bb.bottom + 3 || y + mr.top + 9 < bb.top - 3));
    const add = (lat, lon, p) => {
      const pt = map.latLngToContainerPoint([lat, lon]); if (blocked(pt.x, pt.y)) return;
      if (S.mode === 'pres' && p.msl == null) return;
      if (S.mode !== 'pres' && p.spd == null) return;
      let txt, raw, iw;
      if (S.mode === 'tmp') { const n = Math.round(p.tmp); txt = `${n < 0 ? '−' : ''}${Math.abs(n)}°C`; raw = p.tmp; iw = 44; }
      else if (S.mode === 'pres') { txt = `${Math.round(p.msl)} hPa`; raw = p.msl; iw = 62; }
      else { txt = `${Math.round(p.spd)} kt`; raw = p.spd; iw = 44; }
      ms.push(L.marker([lat, lon], { interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({
        className: 'lw-kt', iconSize: [iw, 18], iconAnchor: [iw / 2, 9],
        html: `<span data-v="${raw}" data-dir="${p.from || ''}" data-lat="${lat}" data-lon="${lon}" data-src="${S.fine ? 'fine' : 'coarse'}">${txt}</span>`
      }) }));
    };
    const gap = S.mode === 'pres' ? 92 : 80;
    if (S.fine) {
      const f = S.fine, sp = f.spec, st = Math.max(1, Math.round(gap / (sp.dlon * ppd)));
      for (let j = sp.j0; j <= sp.j1; j++) for (let i = sp.i0; i <= sp.i1; i++) {
        if (((j % st) + st) % st || ((i % st) + st) % st) continue;
        const p = ptVal(f.recs[(j - sp.j0) * f.NC + (i - sp.i0)], k); if (p) add(+(j * sp.dlat).toFixed(5), +(i * sp.dlon).toFixed(3), p);
      }
    } else {
      const g = S.grid, dlo = (g.LO1 - g.LO0) / (g.NC - 1), dla = (g.LA1 - g.LA0) / (g.NR - 1);
      const cs = Math.max(1, Math.round(gap / (dlo * ppd))), rs = Math.max(1, Math.round((gap - 8) / (dla * ppd / Math.cos(55 * Math.PI / 180))));
      for (let r = 0; r < g.NR; r++) for (let c = 0; c < g.NC; c++) {
        if (r % rs || c % cs) continue;
        const p = ptVal(g.recs[r * g.NC + c], k); if (p) add(+g.lats[r * g.NC + c], +g.lons[r * g.NC + c], p);
      }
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
    const S = state; if (!S || !S.map || S.tab !== 'wind' || S.mode !== 'wind') return;
    const cv = document.getElementById('lw-wind'); if (!cv) return;
    const map = S.map, L = window.L;
    const pane = map.getPane('lw-flow');
    if (pane && cv.parentElement !== pane) pane.appendChild(cv);
    // Keep the canvas fixed to the screen while it lives in a moving Leaflet pane,
    // so lines sit under the numbers, pins and coastlines.
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const sz = map.getSize(), W = sz.x, H = sz.y, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
    cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.display = 'block';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const nPart = Math.max(260, Math.min(400, Math.round(W * H / 430)));
    const rand = () => [Math.random() * W, Math.random() * H, 45 + Math.floor(Math.random() * 75)];
    if (!S.parts || S.parts.length !== nPart) S.parts = Array.from({ length: nPart }, rand);
    const step = () => {
      if (!state || S.tab !== 'wind' || S.mode !== 'wind' || !S.grid) { S.raf = 0; return; } // free the slot so the lines restart when data arrives
      const k = S.wk;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.96)'; // slow fade so trails stay long enough to read as lines
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      const z = map.getZoom();
      const px = 0.22 * Math.pow(2, z - 5); // pixels per knot, each frame
      const cap = z < 6 ? 3.6 : z < 7.5 ? 2.8 : 2.3;
      const minStep = z < 6 ? 1.5 : 0.9;
      if (!S.parts || S.parts.length !== nPart) S.parts = Array.from({ length: nPart }, rand);
      for (const p of S.parts) {
        const ll = map.containerPointToLatLng([p[0], p[1]]);
        const w = fieldAny(k, ll.lat, ll.lng);
        if (!w || w.spd < 0.4 || p[2]-- <= 0) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; continue; }
        const a = w.from * Math.PI / 180;
        const u = -w.spd * Math.sin(a), v = -w.spd * Math.cos(a); // where the air is going, east and north
        const stepLen = Math.max(minStep, Math.min(cap, Math.hypot(u, v) * px)) || 0;
        const len = Math.hypot(u, v) || 1;
        const nx = p[0] + u / len * stepLen, ny = p[1] - v / len * stepLen;
        ctx.strokeStyle = 'rgba(8,10,24,0.42)'; ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.8 + Math.min(0.16, w.spd / 50)) + ')'; ctx.lineWidth = 1.95;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny); ctx.stroke();
        p[0] = nx; p[1] = ny;
        if (nx < -12 || ny < -12 || nx > W + 12 || ny > H + 12) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; }
      }
      S.raf = requestAnimationFrame(step);
    };
    if (S.raf) cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(step);
  }


  /* Isobars every 4 hectopascals (hPa), from the same grid as the numbers, plus H/L only for clear highs and lows. */
  function mslAt(g, k, r, c) {
    const rec = g.recs[r * g.NC + c];
    return rec && rec.msl && rec.msl[k] != null ? rec.msl[k] : null;
  }
  function gridLL(g, r, c) {
    if (g.spec) return [(g.spec.j0 + r) * g.spec.dlat, (g.spec.i0 + c) * g.spec.dlon];
    if (g.lats) return [+g.lats[r * g.NC + c], +g.lons[r * g.NC + c]];
    return [g.LA0 + (g.LA1 - g.LA0) * r / (g.NR - 1), g.LO0 + (g.LO1 - g.LO0) * c / (g.NC - 1)];
  }
  function isoContours(g, k, step) {
    const val = (r, c) => mslAt(g, k, r, c);
    let mn = Infinity, mx = -Infinity;
    for (let r = 0; r < g.NR; r++) for (let c = 0; c < g.NC; c++) {
      const v = val(r, c); if (v != null) { if (v < mn) mn = v; if (v > mx) mx = v; }
    }
    if (!isFinite(mn)) return [];
    const cross = (pa, va, pb, vb, level) => {
      if ((va - level) * (vb - level) > 0 || va === vb) return null;
      const t = (level - va) / (vb - va);
      if (t < 0 || t > 1) return null;
      return [pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1])];
    };
    const out = [];
    for (let level = Math.ceil(mn / step) * step; level <= mx + 1e-6; level += step) {
      const segs = [];
      for (let r = 0; r < g.NR - 1; r++) for (let c = 0; c < g.NC - 1; c++) {
        const v00 = val(r, c), v10 = val(r, c + 1), v01 = val(r + 1, c), v11 = val(r + 1, c + 1);
        if (v00 == null || v10 == null || v01 == null || v11 == null) continue;
        const p00 = gridLL(g, r, c), p10 = gridLL(g, r, c + 1), p01 = gridLL(g, r + 1, c), p11 = gridLL(g, r + 1, c + 1);
        const e = [cross(p00, v00, p10, v10, level), cross(p10, v10, p11, v11, level), cross(p01, v01, p11, v11, level), cross(p00, v00, p01, v01, level)].filter(Boolean);
        if (e.length === 2) segs.push(e);
        else if (e.length === 4) { segs.push([e[0], e[1]]); segs.push([e[2], e[3]]); }
      }
      if (segs.length) out.push({ level, segs });
    }
    return out;
  }
  function isoHighsLows(g, k) {
    const marks = [];
    for (let r = 1; r < g.NR - 1; r++) for (let c = 1; c < g.NC - 1; c++) {
      const v = mslAt(g, k, r, c); if (v == null) continue;
      let okH = true, okL = true, neigh = [], miss = false;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) {
        const u = mslAt(g, k, r + dr, c + dc);
        if (u == null) miss = true;
        else { neigh.push(u); if (u >= v) okH = false; if (u <= v) okL = false; }
      }
      if (miss) continue;
      const mean = neigh.reduce((a, b) => a + b, 0) / neigh.length;
      const ll = gridLL(g, r, c);
      if (okH && v - mean >= 1.5) marks.push({ type: 'H', v, lat: ll[0], lon: ll[1], d: v - mean });
      if (okL && mean - v >= 1.5) marks.push({ type: 'L', v, lat: ll[0], lon: ll[1], d: mean - v });
    }
    marks.sort((a, b) => b.d - a.d);
    const kept = [];
    marks.forEach(m => {
      if (kept.filter(x => x.type === m.type).length >= 2) return;
      if (kept.some(x => Math.hypot(x.lat - m.lat, x.lon - m.lon) < 2.2)) return;
      kept.push(m);
    });
    return kept;
  }
  function drawIso() {
    const S = state; if (!S || !S.map) return;
    if (S.iso) { S.map.removeLayer(S.iso); S.iso = null; }
    if (S.mode !== 'pres' || !S.grid || S.tab !== 'wind') return;
    const L = window.L, map = S.map, k = S.wk, layers = [];
    if (!map.getPane('lw-iso')) { map.createPane('lw-iso'); map.getPane('lw-iso').style.zIndex = 435; }
    const lines = isoContours(S.fine || S.grid, k, 4);
    const taken = [];
    const sz = map.getSize(), mr = map.getContainer().getBoundingClientRect();
    const pins = [map.latLngToContainerPoint([EGTB.lat, EGTB.lon]), map.latLngToContainerPoint([AMERSHAM.lat, AMERSHAM.lon])];
    const boxes = [...document.querySelectorAll('#lw-wbadge:not([hidden]), #lw-map .leaflet-control-zoom, #lw-map .lw-pin-t, #lw-map .leaflet-control-attribution, #lw-map .leaflet-popup, #lw-map .lw-kt')].map(el => el.getBoundingClientRect());
    const z = map.getZoom(), maxLab = z < 6 ? 1 : z < 7.5 ? 2 : 3, minGap = z < 6 ? 100 : 78;
    const free = (x, y) => x > 34 && y > 16 && x < sz.x - 34 && y < sz.y - 16 &&
      !pins.some(p => Math.hypot(p.x - x, p.y - y) < 48) &&
      !taken.some(p => Math.hypot(p.x - x, p.y - y) < minGap) &&
      !boxes.some(bb => !(x + mr.left - 30 > bb.right + 4 || x + mr.left + 30 < bb.left - 4 || y + mr.top - 9 > bb.bottom + 3 || y + mr.top + 9 < bb.top - 3));
    lines.forEach(({ level, segs }) => {
      segs.forEach(seg => layers.push(L.polyline(seg, { color: '#0f172a', weight: 1.55, opacity: 0.78, interactive: false, pane: 'lw-iso' })));
      let placed = 0;
      for (const seg of segs) {
        if (placed >= maxLab) break;
        const mid = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2];
        const pt = map.latLngToContainerPoint(mid);
        if (!free(pt.x, pt.y)) continue;
        taken.push(pt); placed++;
        layers.push(L.marker(mid, { interactive: false, keyboard: false, zIndexOffset: 550, icon: L.divIcon({
          className: 'lw-iso-lab', iconSize: [56, 16], iconAnchor: [28, 8],
          html: `<span>${Math.round(level)} hPa</span>`
        }) }));
      }
    });
    isoHighsLows(S.grid, k).forEach(m => {
      if (!map.getBounds().pad(0.04).contains([m.lat, m.lon])) return;
      layers.push(L.marker([m.lat, m.lon], { interactive: false, keyboard: false, zIndexOffset: 650, icon: L.divIcon({
        className: 'lw-hl lw-hl-' + m.type, iconSize: [40, 36], iconAnchor: [20, 18],
        html: `<b>${m.type}</b><small>${Math.round(m.v)}</small>`
      }) }));
    });
    S.iso = L.layerGroup(layers).addTo(map);
  }
  let S_UKV_END = null; // last time covered by the Met Office UK 2 km model (from loadUkvEnd)
  async function loadUkvEnd() {
    if (S_UKV_END) return S_UKV_END;
    try {
      const d = await getJSON(`${OM}?latitude=${EGTB.lat}&longitude=${EGTB.lon}&hourly=wind_speed_10m&models=ukmo_uk_deterministic_2km&forecast_days=5&timezone=Europe%2FLondon`);
      const off = (d.utc_offset_seconds || 0) * 1000, v = d.hourly.wind_speed_10m;
      for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) { S_UKV_END = Date.parse(d.hourly.time[i] + ':00Z') - off; break; }
    } catch (_) {}
    return S_UKV_END;
  }
  const modelAt = ms => S_UKV_END && ms <= S_UKV_END ? 'Met Office UK 2 km model' : 'Met Office global 10 km model';
  // Typical real height of the chosen level at this time: median over the whole-UK grid points where it is above ground.
  function levelFt(k) {
    const S = state, l = lvlOf(S.lvl); if (!l.p || !S.grid) return null;
    const hs = S.grid.recs.map(r => r && r.gph && r.gph[k] != null && r.gph[k] >= (r.elev || 0) ? r.gph[k] : null).filter(x => x != null).sort((a, b) => a - b);
    return hs.length ? hs[Math.floor(hs.length / 2)] : null;
  }
  function heightText(k, short) {
    const S = state, l = lvlOf(S.lvl);
    if (S.mode === 'pres') return short ? 'Mean sea level' : 'pressure at mean sea level, in hectopascals (hPa)';
    if (!l.p) return short ? 'Surface' : 'surface (wind at 10 metres (m), temperature at 2 m above the ground)';
    const m = levelFt(k);
    if (short) return m != null ? `≈${ft100(m)} ft AMSL` : l.btn;
    return `${m != null ? `about ${ft100(m)} feet (ft) above mean sea level (AMSL)` : esc(l.btn)} (the ${l.p} hectopascal (hPa) pressure level; its real height varies a little from place to place)`;
  }
  function updateBadge() {
    const S = state; if (!S || !S.grid) return;
    const bd = document.getElementById('lw-wbadge'); if (!bd) return;
    const tt = new Date(S.grid.times[S.wk]);
    bd.hidden = S.tab !== 'wind';
    bd.innerHTML = `<b>${esc(ukDay(tt))}</b><small>${esc(ukTime(tt))} UK time</small><small>${esc(heightText(S.wk, true))}</small>${S.busy ? '<small class="lw-busy">Loading exact values…</small>' : S.fineFail ? '<small class="lw-busy">Detail not loaded</small>' : ''}`;
  }
  function legendHTML() {
    const S = state, hl = lvlOf(S.lvl).p ? 'at the chosen height' : 'at 10 metres';
    if (S.mode === 'pres') return `<div class="lw-wlegend-h"><b>Air pressure at mean sea level</b>, hectopascals (hPa)</div>
      <i class="lw-pres-scale"></i>
      <div class="lw-wticks"><span style="left:0%">980</span><span style="left:20%">992</span><span style="left:40%">1004</span><span style="left:60%">1016</span><span style="left:80%">1028</span><span style="left:100%">1040</span></div>`;
    if (S.mode === 'tmp') return `<div class="lw-wlegend-h"><b>Temperature</b> ${lvlOf(S.lvl).p ? 'at the chosen height' : 'at 2 metres'}, degrees Celsius (°C)</div>
      <i class="lw-temp-scale"></i>
      <div class="lw-wticks"><span style="left:0%">−20 °C</span><span style="left:20%">−10</span><span style="left:40%">0</span><span style="left:60%">10</span><span style="left:80%">20</span><span style="left:100%">30 °C</span></div>`;
    return `<div class="lw-wlegend-h"><b>Wind speed</b> ${hl}, knots (kt)</div>
      <i class="lw-wind-scale"></i>
      <div class="lw-wticks"><span style="left:0%">0 kt</span><span style="left:14.3%">5</span><span style="left:28.6%">10</span><span style="left:42.9%">15</span><span style="left:57.1%">20</span><span style="left:71.4%">25</span><span style="left:100%">35+ kt</span></div>`;
  }
  function noteText() {
    const S = state, under = lvlOf(S.lvl).p ? ' Blank areas: the ground there is higher than this height.' : '';
    if (S.mode === 'pres') return 'Colours and lines show air pressure at mean sea level, in hectopascals (hPa). Lines are drawn every 4 hPa. H and L appear only where a high or a low stands out clearly. Zoom in for more numbers. Tap anywhere for that spot\'s pressure and its winds and temperatures at height.';
    return S.mode === 'tmp'
      ? `Numbers are degrees Celsius (°C): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot's forecast and its winds and temperatures at height.${under}`
      : `White lines show the way the wind is blowing. Numbers are knots (kt): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot's forecast and its winds and temperatures at height.${under}`;
  }
  function refreshWindText() {
    const S = state; if (!S || !S.grid) return;
    const g = S.grid, k = S.wk, t = new Date(g.times[k]);
    const el = document.getElementById('lw-wind-time');
    if (el) el.innerHTML = `<b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> · ${heightText(k)} · forecast, ${modelAt(g.times[k])}`;
    const lg = document.getElementById('lw-wlegend'); if (lg) lg.innerHTML = legendHTML();
    const nt = document.getElementById('lw-wnote'); if (nt) nt.textContent = noteText();
    document.querySelectorAll('[data-lw-mode]').forEach(b => { const on = b.dataset.lwMode === S.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('[data-lw-lvl]').forEach(b => { const on = b.dataset.lwLvl === S.lvl; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const hts = document.querySelector('.lw-hts'); if (hts) hts.hidden = S.mode === 'pres';
    updateBadge();
  }
  function showWindStep(k) {
    const S = state; if (!S || !S.grid || !S.map) return;
    const g = S.grid; k = Math.max(0, Math.min(g.times.length - 1, k)); S.wk = k;
    refreshWindText(); // first, so the badge has its final size before the numbers avoid it
    redrawField();
    const sl = document.getElementById('lw-wslider'); if (sl) sl.value = String(k);
    const day = ukDayKey(g.times[k]);
    document.querySelectorAll('[data-lw-wday]').forEach(bt => { const on = bt.dataset.lwWday === day; bt.classList.toggle('on', on); bt.setAttribute('aria-pressed', on); });
    if (S.spot) renderSpot();
  }
  const ukDayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const ukHour = ms => +new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false });

  /* ---- exact forecast for one spot: surface + every pressure level, freezing level ---- */
  const ALOFT_VARS = ['wind_speed_10m', 'wind_direction_10m', 'temperature_2m', 'relative_humidity_2m', 'cloud_cover', 'freezing_level_height', 'pressure_msl']
    .concat(...ALOFT_P.map(p => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`]));
  const aloftCache = new Map();
  async function loadAloft(lat, lon) {
    const key = `${lat.toFixed(3)},${lon.toFixed(3)}`, c = aloftCache.get(key);
    if (c && Date.now() - c.at < 30 * 60000 && c.o.hourly && c.o.hourly.pressure_msl) return c.o;
    const o = await getJSON(`${OM}?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=${ALOFT_VARS.join(',')}${OMQ}`, 45000);
    o.ms = timesOf(o);
    aloftCache.set(key, { at: Date.now(), o });
    return o;
  }
  function aloftRows(o, k) {
    const h = o.hourly, elev = o.elevation || 0;
    const rows = [{ sfc: true, m: elev, dir: h.wind_direction_10m[k], spd: h.wind_speed_10m[k], t: h.temperature_2m[k], rh: h.relative_humidity_2m[k] }];
    ALOFT_P.forEach(p => {
      const m = h[`geopotential_height_${p}hPa`][k];
      if (m == null || m < elev + 60) return; // below or too close to the ground here
      rows.push({ p, m, dir: h[`wind_direction_${p}hPa`][k], spd: h[`wind_speed_${p}hPa`][k], t: h[`temperature_${p}hPa`][k], rh: h[`relative_humidity_${p}hPa`][k] });
    });
    rows.sort((a, b) => a.m - b.m);
    return rows;
  }
  // Lowest 0 °C height: the Met Office UK 2 km model gives it directly; later, work it out between levels.
  function freezing(o, k, rows) {
    const fl = o.hourly.freezing_level_height ? o.hourly.freezing_level_height[k] : null, elev = o.elevation || 0;
    if (rows[0].t != null && rows[0].t <= 0) return { text: 'At the surface: it is 0 °C or colder at ground level', src: modelAt(o.ms[k]) };
    if (fl != null) return { m: fl, text: fl <= elev + 30 ? 'At or near the surface' : `About ${ft100(fl)} ft AMSL`, src: 'Met Office UK 2 km model freezing level' };
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (a.t != null && b.t != null && a.t > 0 && b.t <= 0) {
        const m = a.m + (b.m - a.m) * a.t / (a.t - b.t);
        return { m, text: `About ${ft100(m)} ft AMSL`, src: `worked out from the ${modelAt(o.ms[k])} temperatures at each level` };
      }
    }
    const top = rows[rows.length - 1];
    return { text: `Above about ${ft100(top.m)} ft AMSL (warmer than 0 °C at every level shown)`, src: modelAt(o.ms[k]) };
  }
  const icy = r => { if (r.sfc || r.t == null || r.rh == null) return false; const n = Math.round(r.t); return n <= 2 && n >= -10 && r.rh >= 80; }; // uses the rounded value shown
  function aloftHTML(o, ms) {
    const k = o.ms.indexOf(ms);
    if (k < 0) return '<p class="lw-note">No forecast for this time.</p>';
    const rows = aloftRows(o, k), fz = freezing(o, k, rows), anyIce = rows.some(icy);
    // A colder layer lower down with warmer air above it (an inversion), below the reported freezing level.
    const lowCold = fz.m != null ? rows.find((r, i) => !r.sfc && r.t != null && r.t <= 0 && r.m < fz.m - 60 &&
      rows.slice(i + 1).some(q => q.t != null && q.t >= 1 && q.m < fz.m)) : null;
    const tr = rows.map(r => `<tr class="${icy(r) ? 'lw-ice' : ''}">
        <td><b>${r.sfc ? 'Surface' : `${ft100(r.m)} ft`}</b><small>${r.sfc ? `ground ≈${ft100(r.m)} ft` : `${r.p} hPa`}</small></td>
        <td>${r.dir != null && r.spd != null ? `<b>${p3(r.dir)}° ${Math.round(r.spd)} kt</b>` : '–'}</td>
        <td><b>${degC(r.t)}</b>${icy(r) ? '<small>icing possible</small>' : ''}</td>
        <td>${r.rh != null ? Math.round(r.rh) + '%' : '–'}</td></tr>`).join('');
    return `<table class="lw-aloft">
        <thead><tr><th>Height (AMSL)</th><th>Wind (true)</th><th>Temp</th><th>Humidity</th></tr></thead>
        <tbody>${tr}</tbody></table>
      <div class="lw-frz"><b>Freezing level (0 °C):</b> ${esc(fz.text)}<small>Source: ${esc(fz.src)}.</small>${lowCold ? `<small class="lw-frz-x">Also 0 °C or colder lower down, at about ${ft100(lowCold.m)} ft AMSL (${degC(lowCold.t)}), with warmer air above it.</small>` : ''}</div>
      ${anyIce ? '<p class="lw-icenote"><b>Icing caution:</b> highlighted heights are between +2 °C and −10 °C with relative humidity of 80% or more, so cloud and airframe icing are possible there.</p>' : '<p class="lw-note">No height above the ground in this table is between +2 °C and −10 °C with relative humidity of 80% or more.</p>'}
      <p class="lw-note">Heights are the model's pressure levels, in feet (ft) above mean sea level (AMSL), rounded to 100 ft. Carburettor icing can happen in damp air well above 0 °C, even near the ground. Wind is the direction it blows from, in degrees true, and speed in knots (kt). ${esc(modelAt(ms))} forecast. Guidance only: for flight planning use the official Met Office forecasts, including Form 214 (spot winds and temperatures) and Form 215 (UK low-level weather).</p>`;
  }
  async function spotTap(ll) {
    const S = state; if (!S || !S.grid || S.tab !== 'wind') return;
    const lat = ll.lat, lon = ll.lng;
    S.spot = { lat, lon, o: null, err: false };
    if (!S.pop) S.pop = window.L.popup({ closeButton: true, autoPan: true, autoPanPaddingTopLeft: window.L.point(12, 96), autoPanPaddingBottomRight: window.L.point(12, 36), maxWidth: 260, className: 'lw-popwrap' });
    S.pop.setLatLng(ll).setContent('<div class="lw-pop">Loading the forecast for this spot…</div>').openOn(S.map);
    renderSpot();
    try { const o = await loadAloft(lat, lon); if (!state || S.spot.lat !== lat || S.spot.lon !== lon) return; S.spot.o = o; }
    catch (e) { if (!state || !S.spot) return; S.spot.err = true; }
    renderSpot();
  }
  function renderSpot() {
    const S = state; if (!S || !S.spot || !S.grid) return;
    const sp = S.spot, ms = S.grid.times[S.wk], card = document.getElementById('lw-spot');
    const ns = `${Math.abs(sp.lat).toFixed(2)}° ${sp.lat >= 0 ? 'N' : 'S'}, ${Math.abs(sp.lon).toFixed(2)}° ${sp.lon >= 0 ? 'E' : 'W'}`;
    if (card) {
      card.hidden = false;
      document.getElementById('lw-spot-h').textContent = `Winds and temperatures at height: the spot you tapped (${ns})`;
      const t = new Date(ms);
      document.getElementById('lw-spot-body').innerHTML = sp.err ? '<p class="lw-err">Couldn\'t load this spot. Check your connection and tap again.</p>'
        : !sp.o ? '<p class="lw-note">Loading…</p>'
        : `<p class="lw-note lw-spot-t"><b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> (move the slider above to change the time)</p>${aloftHTML(sp.o, ms)}`;
    }
    if (!S.pop || !S.pop.isOpen()) return;
    if (sp.err) { S.pop.setContent('<div class="lw-pop">Couldn\'t load this spot. Check your connection and try again.</div>'); return; }
    if (!sp.o) return;
    const o = sp.o, k = o.ms.indexOf(ms), h = o.hourly, l = lvlOf(S.lvl);
    if (k < 0) { S.pop.setContent('<div class="lw-pop">No forecast for this time.</div>'); return; }
    let head, dir, spd, tmp;
    if (!l.p) { head = 'At the surface'; dir = h.wind_direction_10m[k]; spd = h.wind_speed_10m[k]; tmp = h.temperature_2m[k]; }
    else {
      const m = h[`geopotential_height_${l.p}hPa`][k];
      if (m == null || m < (o.elevation || 0)) head = null;
      else { head = `At about ${ft100(m)} ft AMSL`; dir = h[`wind_direction_${l.p}hPa`][k]; spd = h[`wind_speed_${l.p}hPa`][k]; tmp = h[`temperature_${l.p}hPa`][k]; }
    }
    const msl = h.pressure_msl ? h.pressure_msl[k] : null;
    let body;
    if (S.mode === 'pres') body = msl != null ? `<b>Pressure at mean sea level:</b><br><b>${Math.round(msl)} hPa</b>` : '<b>No pressure forecast for this spot.</b>';
    else if (head == null) body = '<b>This height is below the ground here.</b>';
    else body = `<b>${head}</b><br>Wind from <b>${p3(dir)}° true</b> (the ${esc(compass(dir))}), <b>${Math.round(spd)} knots (kt)</b><br>Temperature <b>${degC(tmp)}</b>${msl != null ? `<br>Pressure at mean sea level: <b>${Math.round(msl)} hPa</b>` : ''}`;
    S.pop.setContent(`<div class="lw-pop">${body}<br><span>Forecast for this exact spot (${esc(ns)}), ${esc(modelAt(ms))}.</span><br><button type="button" class="lw-popbtn" data-lw-goto="lw-spot">Heights table below ↓</button></div>`);
  }

  function clearWind() {
    const S = state; if (!S || !S.map) return;
    stopWindPlay();
    pauseLines();
    clearTimeout(S.fineT); S.fineTok = (S.fineTok || 0) + 1;
    const cv = document.getElementById('lw-wind'); if (cv) cv.style.display = 'none';
    if (S.heat && S.map.hasLayer(S.heat)) S.map.removeLayer(S.heat);
    if (S.heatF && S.map.hasLayer(S.heatF)) S.map.removeLayer(S.heatF);
    if (S.kt) { S.map.removeLayer(S.kt); S.kt = null; }
    if (S.iso) { S.map.removeLayer(S.iso); S.iso = null; }
    S.parts = null; S.fine = null;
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
  function setMode(m) {
    const S = state; if (!S || S.mode === m) return;
    const was = S.mode;
    S.mode = m;
    const hts = document.querySelector('.lw-hts'); if (hts) hts.hidden = m === 'pres';
    if (m === 'pres' && S.lvl !== 'sfc') {
      S.preLvl = S.lvl;
      setLevel('sfc');
      return;
    }
    if (was === 'pres' && S.preLvl && S.preLvl !== 'sfc') {
      const back = S.preLvl; S.preLvl = null;
      setLevel(back);
      return;
    }
    if (S.grid) showWindStep(S.wk); else refreshWindText();
  }
  async function setLevel(id) {
    const S = state; if (!S || S.lvl === id) return;
    stopWindPlay();
    S.lvl = id; S.fine = null;
    refreshWindText();
    const t = document.getElementById('lw-wind-time');
    if (!(S.grids && S.grids[id])) { setBusy(true); if (t) t.innerHTML = `<b>Loading ${esc(lvlOf(id).btn)}…</b> The first load of a height can take several seconds.`; }
    try { S.grid = await loadGrid(id); setBusy(false); }
    catch (e) { setBusy(false); if (t) t.textContent = 'Data for this height is unavailable right now. Try again later.'; return; }
    if (!state || S.lvl !== id || S.tab !== 'wind') return;
    showWindStep(S.wk);
    scheduleFine();
  }
  function toggleWindPlay() { const S = state; if (!S) return; if (S.wtimer) stopWindPlay(); else startWindPlay(); }
  function startWindPlay() {
    const S = state; if (!S || !S.grid) return;
    const b = document.getElementById('lw-wplay'); b.textContent = '❚❚'; b.setAttribute('aria-label', 'Pause forecast');
    if (S.wk >= S.grid.times.length - 1) showWindStep(S.wnow);
    S.wtimer = setInterval(() => { if (!state || !state.grid) return; const n = S.wk + 1; if (n >= S.grid.times.length) stopWindPlay(); else showWindStep(n); }, 900);
  }
  function stopWindPlay() {
    const S = state; if (!S) return;
    if (S.wtimer) { clearInterval(S.wtimer); S.wtimer = null; }
    const b = document.getElementById('lw-wplay'); if (b) { b.textContent = '▶'; b.setAttribute('aria-label', 'Play forecast'); }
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
    S.mode = S.mode || 'wind'; S.lvl = S.lvl || 'sfc';
    loadCoast().then(() => { if (state && state.tab === 'wind') showCoast(true); });
    const t = document.getElementById('lw-wind-time');
    let g;
    try { [g] = await Promise.all([loadGrid(S.lvl), loadUkvEnd()]); }
    catch (e) { if (t) t.textContent = 'Wind and temperature data are unavailable right now. Try again later.'; return; }
    if (!state || S.tab !== 'wind') return;
    S.grid = g;
    if (!S.wbuilt) {
      buildWindControls(g); S.wbuilt = true;
      const now = Date.now(); let k0 = 0;
      g.times.forEach((tm, k) => { if (tm <= now) k0 = k; });
      S.wnow = k0; document.getElementById('lw-wslider').min = String(k0);
      // open on the forecast time nearest to now
      S.wk = k0 + 1 < g.times.length && g.times[k0 + 1] - now < now - g.times[k0] ? k0 + 1 : k0;
    }
    showWindStep(S.wk);
    scheduleFine();
  }

  /* ---- winds and temperatures at height for Booker (5 days tab) ---- */
  async function loadBookerAloft(force) {
    const S = state; if (!S) return;
    const body = document.getElementById('lw-aloft-body'); if (!body) return;
    if (force) aloftCache.delete(`${EGTB.lat.toFixed(3)},${EGTB.lon.toFixed(3)}`);
    try {
      const [o] = await Promise.all([loadAloft(EGTB.lat, EGTB.lon), loadUkvEnd()]);
      if (!state) return;
      S.bAloft = o;
      const sel = document.getElementById('lw-aloft-time'), now = Date.now();
      let k0 = 0; o.ms.forEach((t, k) => { if (t <= now) k0 = k; });
      sel.innerHTML = o.ms.map((t, k) => k < k0 ? '' : `<option value="${t}">${esc(ukDay(new Date(t)))}, ${esc(ukTime(new Date(t)))} UK time</option>`).join('');
      sel.value = String(o.ms[k0 + 1 < o.ms.length && o.ms[k0 + 1] - now < now - o.ms[k0] ? k0 + 1 : k0]);
      renderBookerAloft();
    } catch (e) {
      if (state) body.innerHTML = '<p class="lw-err">Couldn\'t load winds and temperatures at height. Check your connection and tap Refresh.</p>';
    }
  }
  function renderBookerAloft() {
    const S = state; if (!S || !S.bAloft) return;
    const ms = +document.getElementById('lw-aloft-time').value;
    document.getElementById('lw-aloft-body').innerHTML = aloftHTML(S.bAloft, ms);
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
        <p class="lw-note">Winds, temperatures and the freezing level at height for Booker are in the <b>5 days</b> tab.</p>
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
