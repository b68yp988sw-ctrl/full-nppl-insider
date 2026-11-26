/* Live weather page (26 Nov 2026).
 * Map: Leaflet 1.9.4 (bundled in js/vendor/leaflet, BSD-2-Clause), loaded only when this page opens.
 * Rain radar: RainViewer public API (api.rainviewer.com/public/weather-maps.json), keyless. Free tiles go to zoom 7,
 *   so Leaflet scales them up beyond that.
 * Satellite: Esri World Imagery + Esri reference labels; optional NASA GIBS VIIRS (NOAA-20) true-colour cloud image of today.
 * Wind: Open-Meteo (api.open-meteo.com, keyless, CC BY 4.0), Met Office UK model (ukmo_seamless), 7 x 7 grid of points,
 *   drawn as animated particles plus arrows.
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
    return `<div class="lw">
      <div class="lw-tabs" role="tablist" aria-label="Weather map">
        ${tab('radar', 'Radar')}${tab('sat', 'Satellite')}${tab('wind', 'Wind')}
      </div>
      <div class="lw-mapwrap">
        <div id="lw-map" class="lw-map" aria-label="Weather map centred on Wycombe Air Park (Booker)"></div>
        <canvas id="lw-wind" class="lw-wind" aria-hidden="true"></canvas>
        <div id="lw-msg" class="lw-msg" hidden></div>
      </div>
      <div id="lw-ctl-radar" class="lw-ctl">
        <button type="button" class="lw-play" id="lw-play" aria-label="Play radar">▶</button>
        <input type="range" id="lw-slider" class="lw-slider" min="0" max="0" value="0" aria-label="Radar time">
        <div class="lw-time" id="lw-time">Loading radar…</div>
      </div>
      <div class="lw-legend lw-legend-radar" id="lw-leg-radar"><span>Light</span><i class="lw-rain-scale"></i><span>Heavy rain</span><span class="lw-note lw-legend-note">No colour on the map means no rain detected there.</span></div>
      <div id="lw-ctl-sat" class="lw-ctl lw-ctl-col" hidden>
        <label class="lw-check"><input type="checkbox" id="lw-sat-radar" checked> Rain radar on top</label>
        <label class="lw-check"><input type="checkbox" id="lw-sat-cloud"> Cloud picture from today's satellite pass (NASA)</label>
      </div>
      <div id="lw-ctl-wind" class="lw-ctl lw-ctl-col" hidden>
        <div class="lw-time" id="lw-wind-time">Loading wind…</div>
        <div class="lw-legend"><b>Knots (kt):</b> <span class="lw-sw" style="background:#7dd3fc"></span>0–5 <span class="lw-sw" style="background:#34d399"></span>5–10 <span class="lw-sw" style="background:#facc15"></span>10–15 <span class="lw-sw" style="background:#fb923c"></span>15–20 <span class="lw-sw" style="background:#f43f5e"></span>20+</div>
      </div>

      <section class="lw-card" id="lw-now" aria-labelledby="lw-now-h">
        <div class="lw-card-h"><h2 id="lw-now-h">Booker (EGTB) now</h2><button type="button" class="lw-refresh" id="lw-refresh">Refresh</button></div>
        <div id="lw-now-body" class="lw-now-body"><p class="lw-note">Loading current conditions…</p></div>
      </section>
      <section class="lw-card" id="lw-metar"><div id="lw-metar-body"><p class="lw-note">Loading the latest METAR (meteorological aerodrome report)…</p></div></section>

      <div class="lw-disc">For awareness only. Always get an official briefing (Met Office / NATS) before flight.</div>
      <p class="lw-attr">Map: Leaflet · base maps © Esri, HERE, Garmin, © OpenStreetMap contributors. Rain radar: RainViewer. Satellite imagery: Esri, Maxar, Earthstar Geographics and the GIS user community; cloud picture: NASA Global Imagery Browse Services (GIBS), VIIRS NOAA-20. Wind and conditions: Open-Meteo.com (CC BY 4.0), Met Office UK model. METAR: MET Norway (api.met.no, CC BY 4.0).</p>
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
    loadNow(false);
    if (!navigator.onLine) msg('You are offline. The live maps and weather need a connection.');
    loadLeaflet().then(L => {
      if (!S.alive) return;
      const map = S.map = L.map('lw-map', { zoomControl: true, attributionControl: true, minZoom: 4, maxZoom: 11, zoomSnap: 0.5 })
        .setView([EGTB.lat + 0.1, EGTB.lon + 0.15], 7);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      const onErr = () => { S.tileErr++; if (S.tileErr === 6) msg('Some map pictures did not load. Check your connection and try again.'); };
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      const canvasAttr = 'Base map © Esri, HERE, Garmin, © OpenStreetMap contributors and the GIS user community';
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
      S.base.light.addTo(map); S.lab.light.addTo(map);
      loadRadar();
      document.getElementById('lw-sat-radar').addEventListener('change', applySatOverlays);
      document.getElementById('lw-sat-cloud').addEventListener('change', applySatOverlays);
      document.getElementById('lw-play').addEventListener('click', togglePlay);
      document.getElementById('lw-slider').addEventListener('input', e => { stopPlay(); showFrame(+e.target.value); });
      map.on('movestart zoomstart', () => clearWind(true));
      map.on('moveend zoomend', () => { if (S.tab === 'wind') startWind(); });
    }).catch(() => msg('The map could not load. Check your connection and open this page again.'));
  }

  function unmount() {
    if (!state) return;
    state.alive = false;
    stopPlay();
    if (state.raf) cancelAnimationFrame(state.raf);
    try { if (state.map) state.map.remove(); } catch (_) {}
    state = null;
  }

  /* ---------- tabs ---------- */
  function setTab(id) {
    const S = state; if (!S) return;
    S.tab = id;
    document.querySelectorAll('[data-lw-tab]').forEach(b => { const on = b.dataset.lwTab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    ['radar', 'sat', 'wind'].forEach(k => { const el = document.getElementById('lw-ctl-' + k); if (el) el.hidden = k !== id; });
    document.getElementById('lw-leg-radar').hidden = !(id === 'radar' || (id === 'sat' && document.getElementById('lw-sat-radar').checked));
    if (!S.map) return;
    const L = window.L, map = S.map;
    Object.values(S.base).forEach(l => map.removeLayer(l)); Object.values(S.lab).forEach(l => map.removeLayer(l)); map.removeLayer(S.cloud);
    hideRadar();
    clearWind(false);
    if (id === 'radar') { S.base.light.addTo(map); S.lab.light.addTo(map); showFrame(S.idx); }
    if (id === 'sat') { S.base.sat.addTo(map); S.lab.sat.addTo(map); applySatOverlays(); }
    if (id === 'wind') { stopPlay(); S.base.dark.addTo(map); S.lab.dark.addTo(map); startWind(); }
    if (id !== 'radar') stopPlay();
    setTimeout(() => map.invalidateSize(), 50);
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

  /* ---------- wind ---------- */
  async function loadWindGrid() {
    const S = state; if (S.grid) return S.grid;
    const lats = [], lons = [];
    const LA0 = 50.6, LA1 = 52.6, LO0 = -2.4, LO1 = 0.8, N = 7;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { lats.push((LA0 + (LA1 - LA0) * r / (N - 1)).toFixed(3)); lons.push((LO0 + (LO1 - LO0) * c / (N - 1)).toFixed(3)); }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&current=wind_speed_10m,wind_direction_10m&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon`;
    const d = await getJSON(url, 15000);
    const arr = Array.isArray(d) ? d : [d];
    const pts = arr.map((o, k) => ({ lat: +lats[k], lon: +lons[k], spd: o.current.wind_speed_10m, dir: o.current.wind_direction_10m }));
    const a0 = arr[0] || {};
    S.grid = { LA0, LA1, LO0, LO1, N, pts, time: a0.current && a0.current.time ? new Date(Date.parse(a0.current.time + ':00Z') - (a0.utc_offset_seconds || 0) * 1000) : null };
    return S.grid;
  }
  function uvAt(g, lat, lon) {
    const fx = (lon - g.LO0) / (g.LO1 - g.LO0) * (g.N - 1), fy = (lat - g.LA0) / (g.LA1 - g.LA0) * (g.N - 1);
    if (fx < 0 || fy < 0 || fx > g.N - 1 || fy > g.N - 1) return null;
    const x0 = Math.min(g.N - 2, Math.floor(fx)), y0 = Math.min(g.N - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    const P = (r, c) => { const p = g.pts[r * g.N + c]; const a = p.dir * Math.PI / 180; return [-p.spd * Math.sin(a), -p.spd * Math.cos(a)]; };
    const a = P(y0, x0), b = P(y0, x0 + 1), c = P(y0 + 1, x0), d = P(y0 + 1, x0 + 1);
    const u = (a[0] * (1 - tx) + b[0] * tx) * (1 - ty) + (c[0] * (1 - tx) + d[0] * tx) * ty;
    const v = (a[1] * (1 - tx) + b[1] * tx) * (1 - ty) + (c[1] * (1 - tx) + d[1] * tx) * ty;
    return [u, v];
  }
  const spdCol = s => s < 5 ? '#7dd3fc' : s < 10 ? '#34d399' : s < 15 ? '#facc15' : s < 20 ? '#fb923c' : '#f43f5e';
  function clearWind(keepArrows) {
    const S = state; if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    const cv = document.getElementById('lw-wind'); if (cv) { const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height); cv.style.display = 'none'; }
    if (!keepArrows && S.arrows && S.map) { S.map.removeLayer(S.arrows); }
  }
  async function startWind() {
    const S = state; if (!S || !S.map) return;
    let g;
    try { g = await loadWindGrid(); } catch (e) { const t = document.getElementById('lw-wind-time'); if (t) t.textContent = 'Wind data is unavailable right now. Try again later.'; return; }
    if (!state || S.tab !== 'wind') return;
    const L = window.L, map = S.map;
    const t = document.getElementById('lw-wind-time');
    if (t && g.time) { const dt = g.time; t.innerHTML = `<b>Wind at 10 metres, ${esc(ukTime(dt))} UK time</b> · Met Office model. Arrows point the way the wind is blowing.`; }
    if (!S.arrows) {
      S.arrows = L.layerGroup(g.pts.map(p => L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lw-arrow', iconSize: [44, 44], iconAnchor: [22, 22],
        html: `<span class="lw-arrow-a" style="transform:rotate(${(p.dir + 90) % 360}deg);color:${spdCol(p.spd)}">➤</span><span class="lw-arrow-t">${Math.round(p.spd)}</span>` }) })));
      /* ➤ points east, so the blowing-to bearing (dir + 180) becomes a rotation of dir + 90. */
    }
    if (!map.hasLayer(S.arrows)) S.arrows.addTo(map);
    const cv = document.getElementById('lw-wind'); const wrap = cv.parentElement;
    const W = wrap.clientWidth, H = wrap.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.display = 'block';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr); ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    const rand = () => [Math.random() * W, Math.random() * H, Math.floor(Math.random() * 80)];
    const parts = Array.from({ length: 650 }, rand);
    const scale = 0.06 * Math.pow(2, map.getZoom() - 8);
    const step = () => {
      if (!state || S.tab !== 'wind') return;
      ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = 'rgba(0,0,0,0.92)'; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      for (const p of parts) {
        const ll = map.containerPointToLatLng([p[0], p[1]]);
        const uv = uvAt(g, ll.lat, ll.lng);
        if (!uv || p[2]-- <= 0) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = 40 + Math.floor(Math.random() * 60); continue; }
        const s = Math.hypot(uv[0], uv[1]);
        const nx = p[0] + uv[0] * scale * 6, ny = p[1] - uv[1] * scale * 6;
        ctx.strokeStyle = spdCol(s); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny); ctx.stroke();
        p[0] = nx; p[1] = ny;
        if (nx < 0 || ny < 0 || nx > W || ny > H) { const n = rand(); p[0] = n[0]; p[1] = n[1]; }
      }
      S.raf = requestAnimationFrame(step);
    };
    if (S.raf) cancelAnimationFrame(S.raf);
    S.raf = requestAnimationFrame(step);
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

  window.LiveWeatherUI = { view, mount, unmount };
})();
