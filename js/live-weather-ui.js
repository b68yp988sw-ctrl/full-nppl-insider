/* Live weather page (26 Nov 2026).
 * Map: Leaflet 1.9.4 (bundled in js/vendor/leaflet, BSD-2-Clause), loaded only when this page opens.
 * v39 (30 Nov 2026): tabs are Temperature, Satellite, Wind, Pressure, 5 days, Warnings, Go / no-go. The rain radar is gone.
 * Satellite: real pictures from EUMETSAT EUMETView (keyless WMS, Meteosat Third Generation GeoColour RGB, CORS open) for the
 *   last 24 hours, then the Met Office model's forecast cloud cover (Open-Meteo) for the rest of the 5 days, clearly
 *   labelled as a forecast, not a satellite picture. Satellites can only photograph the past.
 * v40 (30 Nov 2026): tab order Satellite, Cloud, Wind, Temperature, Pressure, 5 days, Warnings, Go / no-go; opens on Satellite.
 *   Cloud: Met Office model cloud cover (Open-Meteo), total, low (up to 3 km), mid (3 to 8 km) and high (from 8 km), on the
 *   same 5-day timeline. Open-Meteo does not list cloud base for the Met Office models, so the Cloud tab has no cloud base.
 *   Wind lines move at a speed that grows with the wind speed (a little faster than in proportion), with no minimum speed.
 * v42 (30 Nov 2026): the Cloud tab is gone (the Satellite timeline already shows forecast cloud); Rain takes its place:
 *   tab order Satellite, Rain, Wind, Temperature, Pressure, 5 days, Warnings, Go / no-go. Rain is the Met Office model's
 *   precipitation (rain, showers and snow as water) in each hour, millimetres per hour (mm/h), from Open-Meteo.
 *   Hourly timeline: every map steps hourly while the Met Office data is really hourly (UK 2 km model, and the global
 *   10 km model up to 54 hours after its run), then every 3 hours (the global model's own steps; Open-Meteo only fills the
 *   hours in between by interpolation, so those filled-in hours are not shown). Satellite pictures: hourly for the last 24 hours.
 * Wind: moving white streak lines (particle trails with fading tails) over a speed-coloured wash, in the style of Windy.
 * Wind, temperature and pressure (v5): Open-Meteo (keyless), Met Office seamless model, 5 days in 3-hour steps, at the
 *   surface or a pressure level (wind and temperature). Whole-UK 14 x 13 grid; zoomed in, a fine lattice so each number is
 *   the model's own forecast for that point. Mean sea level pressure with isobars. Tap for that spot's forecast.
 * 5-day forecast (v2): Open-Meteo, Met Office seamless for the chosen airfield; chance of rain from Open-Meteo best match.
 * Conditions: Open-Meteo current values for the chosen airfield + latest METAR from MET Norway via AirfieldWeather.
 * v44 (1 Dec 2026): airfield picker (js/wx-airfield.js, data/wx-airfields.js). Default Wycombe Air Park (Booker, EGTB).
 *   The chosen airfield drives the "now" card, the 5-day forecast, winds aloft, Go / no-go and the map pin. METAR/TAF:
 *   the airfield's own report if it publishes one, otherwise the nearest reporting station, named with its distance.
 * Freshness: everything here is cross-origin, and the service worker only handles same-origin requests, so radar,
 *   tiles and weather data are never served stale from the app cache. JSON is fetched with cache: 'no-store'. */
(function () {
  'use strict';
  const WA = typeof WxAirfield !== 'undefined' ? WxAirfield : null;
  const BOOKER = { lat: 51.61167, lon: -0.80833, name: 'Wycombe Air Park (Booker)', icao: 'EGTB', rwy: [] };
  const AF = () => WA ? WA.get() : BOOKER;                      // the chosen airfield
  const afShort = a => WA ? WA.short(a || AF()) : 'Booker';
  const afLabel = a => WA ? WA.label(a || AF()) : 'Booker (EGTB)';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ukTime = d => d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  const ukDay = d => d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
  const POINTS16 = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
  const compass = deg => POINTS16[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  const P16 = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  const p3 = n => String(Math.round(n) % 360 || 360).padStart(3, '0');

  const IC = {
    pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.6"/>',
    wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    alert: '<path d="M12 3.5l9.5 16.5h-19L12 3.5z"/><path d="M12 10v4.5M12 17.4v.1"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5"/>'
  };
  /* Colour-coded section banner, same look as the Home page tiles: gradient, bright border, icon badge, big title. */
  const banner = (theme, icon, title, sub, extra, ids, acc, pill) => `<header class="lw-ban lw-ban-${theme}${acc ? ' lw-acc-h' : ''}"${acc ? ` role="button" tabindex="0" aria-expanded="false" data-acc="${acc}"` : ''}><span class="lw-ban-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${IC[icon]}</svg></span>
    <span class="lw-ban-txt"><h2 class="lw-ban-t"${ids && ids.h ? ` id="${ids.h}"` : ''}>${title}</h2><span class="lw-ban-s"${ids && ids.s ? ` id="${ids.s}"` : ''}>${sub}</span>${pill || ''}</span>${extra || ''}${acc ? '<span class="lw-chev" aria-hidden="true">⌄</span>' : ''}</header>`;

  let state = null; // live page state; null when the page is not mounted

  function view(ctx) {
    ctx.setNav('home');
    ctx.titleEl.textContent = 'Live weather';
    ctx.btnBack.hidden = false;
    const tab = (id, label) => `<button type="button" class="lw-tab${id === 'sat' ? ' on' : ''}" data-lw-tab="${id}" role="tab" aria-selected="${id === 'sat'}">${label}</button>`;
    const hasWarn = typeof WxWarnings !== 'undefined', hasGo = typeof FlyCheck !== 'undefined';
    return `<div class="lw">
      ${hasWarn ? '<div id="wxw-banner" class="wxw-banner" hidden></div>' : ''}
      <div class="lw-tabs lw-tabs7" role="tablist" aria-label="Weather map">
        ${tab('sat', 'Satellite')}${tab('rain', 'Rain')}${tab('wind', 'Wind')}${tab('tmp', 'Temperature')}${tab('pres', 'Pressure')}${hasWarn ? tab('warn', 'Warnings') : ''}${tab('fc', '5 days')}${hasGo ? tab('go', 'Go / no-go') : ''}
      </div>
      ${WA ? pickerHtml() : ''}
      <div class="lw-mapwrap" id="lw-mapwrap">
        <div id="lw-map" class="lw-map" aria-label="Weather map, ${esc(afLabel())} marked"></div>
        <canvas id="lw-wind" class="lw-wind" aria-hidden="true"></canvas>
        <div id="lw-wbadge" class="lw-wbadge" hidden></div>
        <div id="lw-msg" class="lw-msg" hidden></div>
      </div>
      <div id="lw-ctl-sat" class="lw-ctl lw-ctl-col" hidden>
        <div class="lw-wdays" id="lw-sdays" role="group" aria-label="Choose a day"></div>
        <div class="lw-wrow">
          <button type="button" class="lw-play" id="lw-splay" aria-label="Play satellite and cloud forecast">▶</button>
          <input type="range" id="lw-sslider" class="lw-slider" min="0" max="0" value="0" step="1" aria-label="Satellite and cloud forecast time">
        </div>
        <div class="lw-time" id="lw-sat-time">Loading satellite pictures…</div>
        <p class="lw-note" id="lw-snote">Up to now: real satellite pictures (EUMETSAT Meteosat), one every hour for the last 24 hours. After now: the Met Office model's forecast cloud cover drawn over the map, because a satellite cannot photograph the future.</p>
      </div>
      <div id="lw-ctl-wind" class="lw-ctl lw-ctl-col" hidden>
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
        <p class="lw-note" id="lw-wnote">Moving white lines show the wind flowing. Numbers are knots (kt). Tap anywhere on the map for that spot's forecast.</p>
        <section class="lw-card lw-spot" id="lw-spot" hidden aria-labelledby="lw-spot-h">
          <h2 class="lw-spot-h" id="lw-spot-h">Winds and temperatures at height</h2>
          <div id="lw-spot-body"></div>
        </section>
      </div>
      ${hasWarn ? `<div id="lw-ctl-warn" class="lw-ctl lw-ctl-col lw-card" hidden>${banner('red', 'alert', 'Weather warnings', 'Met Office · tap a day')}<div class="lw-sec-body">${WxWarnings.panelHtml()}</div></div>` : ''}
      ${hasGo ? FlyCheck.panelHtml() : ''}
      <section class="lw-card lw-fc" id="lw-fc" hidden aria-labelledby="lw-fc-h">
        ${banner('violet', 'cal', '5-day forecast', esc(afLabel()) + ' · tap a day for hours', '<button type="button" class="lw-refresh lw-ban-btn" id="lw-fc-refresh">Refresh</button>', { h: 'lw-fc-h', s: 'lw-fc-sub' })}
        <div class="lw-sec-body"><div id="lw-fc-body"><p class="lw-note">Loading the 5-day forecast…</p></div></div>
      </section>
      <section class="lw-card" id="lw-aloft" hidden aria-labelledby="lw-aloft-h">
        ${banner('indigo', 'layers', 'Winds aloft', esc(afLabel()) + ' · wind and temperature at height', '', { h: 'lw-aloft-h', s: 'lw-aloft-sub' })}<div class="lw-sec-body">
        <label class="lw-aloft-sel">Time <select id="lw-aloft-time" aria-label="Forecast time"></select></label>
        <div id="lw-aloft-body"><p class="lw-note">Loading winds and temperatures at height…</p></div></div>
      </section>

      <section class="lw-card lw-acc open" id="lw-now" data-acc="now" aria-labelledby="lw-now-h">
        ${banner('sky', 'wind', 'Right now', 'Loading…', '', { h: 'lw-now-h', s: 'lw-now-sub' }, 'now')}
        <div class="lw-sec-body">
        <div class="lw-body-top"><span class="lw-body-af">${esc(afLabel())}</span><button type="button" class="lw-refresh" id="lw-refresh">Refresh</button></div>
        ${WA ? '<button type="button" class="lw-af-change" id="lw-af-change">Change airfield</button>' : ''}
        <div id="lw-now-body" class="lw-now-body"><p class="lw-note">Loading current conditions…</p></div></div>
      </section>
      <div id="lw-metar" class="lw-metar-wrap"><div id="lw-metar-body"><p class="lw-note">Loading the latest METAR (meteorological aerodrome report)…</p></div></div>

      <div class="lw-disc">${hasGo ? esc(FlyCheck.DISCLAIMER) + ' ' : ''}For awareness only. Always get an official briefing (Met Office / NATS) before flight.</div>
      <p class="lw-attr">Map: Leaflet · base maps © Esri, HERE, Garmin, © OpenStreetMap contributors. Satellite pictures: © EUMETSAT (Meteosat Third Generation, GeoColour), through EUMETView. Background imagery: Esri, Maxar, Earthstar Geographics and the GIS user community. Wind, rain, temperature, pressure, forecast cloud, conditions and 5-day forecast: Open-Meteo.com, Met Office UK 2 km and global 10 km models (UK Met Office data, CC BY-SA 4.0); chance of rain: Open-Meteo best match (CC BY 4.0). METAR: MET Norway (api.met.no, CC BY 4.0).${WA ? ' Airfield positions and runways: UK Aeronautical Information Publication (AIP), section AD 2, AIRAC (Aeronautical Information Regulation and Control) cycle of 29 Oct 2026 (NATS); METAR station positions: aviationweather.gov.' : ''}${hasWarn ? ' Warnings: Met Office Weather Warnings, © Crown copyright, Met Office, through Met Office Weather DataHub.' : ''}</p>
    </div>`;
  }

  /* ---------- airfield picker (v44) ---------- */
  const pickLabel = () => `${AF().name} (${AF().icao})`;
  function pickerHtml() {
    return `<div class="lw-af" id="lw-af">
        ${banner('slate', 'pin', 'Your airfield', `<span id="lw-af-cur">${esc(AF().name)} · ${esc(AF().icao)}</span>`)}
        <div class="lw-af-pad"><button type="button" class="lw-af-reset" id="lw-af-reset"${WA.isDefault() ? ' hidden' : ''}>Back to Booker</button>
        <div class="lw-af-box">
          <input type="search" id="lw-af-q" class="lw-af-q" value="${esc(pickLabel())}" placeholder="Type an airfield or code" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"
            role="combobox" aria-label="Search for an airfield by name or ICAO code" aria-autocomplete="list" aria-expanded="false" aria-controls="lw-af-list">
          <button type="button" class="lw-af-x" id="lw-af-x" aria-label="Clear the airfield and type a new one"${pickLabel() ? '' : ' hidden'}>✕ <span>Clear</span></button>
          <ul class="lw-af-list" id="lw-af-list" role="listbox" aria-label="Airfields" hidden></ul>
        </div></div>
      </div>`;
  }
  function noMatchText(q) {
    // Airfields in the app's own list that the UK AIP does not cover have no checked position, so they cannot be picked.
    const n = String(q || '').trim().toLowerCase();
    const seed = typeof AIRFIELDS_SEED !== 'undefined' ? AIRFIELDS_SEED.find(a => n.length >= 3 && (a.name.toLowerCase().includes(n) || (a.icao || '').toLowerCase() === n)) : null;
    if (seed && !WA.list.some(a => a.icao === seed.icao)) return `${seed.name} is not in the aerodrome section (AD 2) of the UK Aeronautical Information Publication (AIP), so the app has no checked position for its weather. Pick a nearby airfield instead.`;
    return 'No airfield found. The list has the aerodromes in the UK Aeronautical Information Publication (AIP), section AD 2; farm strips and unlicensed airfields are not in it.';
  }
  /* Scroll the airfield search fully into view below the sticky top bar and clock, then flash it once. */
  function revealPicker() {
    const box = document.getElementById('lw-af');
    const q = document.getElementById('lw-af-q');
    if (!box) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stack = document.getElementById('top-stack');
    const gap = 8;
    const topOffset = (stack ? stack.getBoundingClientRect().height : 0) + gap;
    const y = Math.max(0, window.scrollY + box.getBoundingClientRect().top - topOffset);
    const flash = () => {
      box.classList.remove('lw-af-flash');
      void box.offsetWidth;
      box.classList.add('lw-af-flash');
      const done = ev => { if (!ev || ev.target === box) box.classList.remove('lw-af-flash'); };
      box.addEventListener('animationend', done, { once: true });
      setTimeout(() => done(), 1600);
      if (q) q.focus({ preventScroll: true });
    };
    if (reduce || Math.abs((window.scrollY || 0) - y) < 2) {
      if (Math.abs((window.scrollY || 0) - y) >= 2) window.scrollTo(0, y);
      flash();
      return;
    }
    let finished = false;
    const finish = () => { if (finished) return; finished = true; window.removeEventListener('scrollend', finish); flash(); };
    window.addEventListener('scrollend', finish, { once: true });
    setTimeout(finish, 650);
    window.scrollTo({ top: y, behavior: 'smooth' });
  }
  function bindPicker() {
    const q = document.getElementById('lw-af-q'), list = document.getElementById('lw-af-list'); if (!q || !list) return;
    let hits = [], hi = -1;
    const close = () => { list.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); hi = -1; };
    const x = document.getElementById('lw-af-x');
    const isPicked = () => q.value === pickLabel();
    const syncX = () => { if (x) x.hidden = !q.value; };
    const hint = () => {
      hits = []; list.innerHTML = '<li class="lw-af-none" role="option" aria-disabled="true">Type an airfield name or code, for example Shoreham or EGKA.</li>';
      list.hidden = false; q.setAttribute('aria-expanded', 'true');
    };
    const draw = () => {
      const v = q.value.trim();
      syncX();
      if (!v) { close(); return; }
      if (isPicked()) { close(); return; }
      hits = WA.search(v, 8);
      list.innerHTML = hits.length ? hits.map((a, i) => `<li role="option" id="lw-af-o${i}" class="lw-af-o${i === hi ? ' on' : ''}" aria-selected="${i === hi}" data-icao="${esc(a.icao)}">
          <span class="lw-af-n">${esc(a.name)}</span><span class="lw-af-c">${esc(a.icao)}${WA.hasOwnMetar(a.icao) ? ' · own weather report (METAR)' : ''}</span></li>`).join('')
        : `<li class="lw-af-none" role="option" aria-disabled="true">${esc(noMatchText(v))}</li>`;
      list.hidden = false; q.setAttribute('aria-expanded', 'true');
      if (hi >= 0) q.setAttribute('aria-activedescendant', 'lw-af-o' + hi); else q.removeAttribute('aria-activedescendant');
    };
    q.addEventListener('input', () => { hi = -1; draw(); });
    q.addEventListener('focus', () => { if (isPicked()) { try { q.select(); } catch (_) {} } else if (q.value.trim()) draw(); });
    /* Clear: wipe the box, keep the keyboard up and show a prompt, so changing airfield is one tap and no backspacing. */
    const clearBox = () => { q.value = ''; hi = -1; syncX(); q.focus(); hint(); };
    if (x) {
      x.addEventListener('pointerdown', e => e.preventDefault());   // keep focus in the box on a phone
      x.addEventListener('click', clearBox);
    }
    bindPicker.clear = clearBox;
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!hits.length) return; e.preventDefault(); hi = (hi + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; draw(); }
      else if (e.key === 'Enter') { const a = hits[hi >= 0 ? hi : 0]; if (a && !list.hidden) { e.preventDefault(); pick(a.icao); } }
      else if (e.key === 'Escape') close();
    });
    // pointerdown so the pick lands before the input loses focus on a phone
    list.addEventListener('pointerdown', e => { const li = e.target.closest('[data-icao]'); if (li) { e.preventDefault(); pick(li.dataset.icao); } });
    list.addEventListener('click', e => { const li = e.target.closest('[data-icao]'); if (li) pick(li.dataset.icao); });
    q.addEventListener('blur', () => setTimeout(() => { close(); if (!q.value.trim()) { q.value = pickLabel(); syncX(); } }, 150));
    document.getElementById('lw-af-reset').addEventListener('click', () => pick(WA.DEFAULT.icao));
    const ch = document.getElementById('lw-af-change');
    if (ch) ch.addEventListener('click', revealPicker);
    function pick(icao) {
      q.value = ''; close(); q.blur();
      const before = AF().icao; WA.set(icao);
      q.value = pickLabel(); syncX();
      if (AF().icao !== before) airfieldChanged();
    }
  }
  /* Everything that depends on the airfield follows the new pick; no "Booker" text is left behind. */
  function airfieldChanged() {
    const S = state; if (!S) return;
    const a = AF(), lab = afLabel(a);
    document.getElementById('lw-af-cur').textContent = `${a.name} · ${a.icao}`;
    document.getElementById('lw-af-reset').hidden = WA.isDefault();
    const qq = document.getElementById('lw-af-q'); if (qq) qq.value = pickLabel();
    document.getElementById('lw-now-sub').textContent = 'Loading…'; const ba = document.querySelector('.lw-body-af'); if (ba) ba.textContent = lab;
    document.getElementById('lw-fc-sub').textContent = `${lab} · tap a day for hours`;
    document.getElementById('lw-aloft-sub').textContent = `${lab} · wind and temperature at height`;
    document.getElementById('lw-map').setAttribute('aria-label', `Weather map, ${lab} marked`);
    document.getElementById('lw-now-body').innerHTML = '<p class="lw-note">Loading current conditions…</p>';
    document.getElementById('lw-metar-body').innerHTML = '<p class="lw-note">Loading the latest METAR (meteorological aerodrome report)…</p>';
    S.fc = null; S.bAloft = null;
    document.getElementById('lw-fc-body').innerHTML = '<p class="lw-note">Loading the 5-day forecast…</p>';
    document.getElementById('lw-aloft-body').innerHTML = '<p class="lw-note">Loading winds and temperatures at height…</p>';
    document.getElementById('lw-aloft-time').innerHTML = '';
    placePin();
    if (S.map) { const ll = [a.lat, a.lon]; if (!S.map.getBounds().pad(-0.1).contains(ll)) S.map.setView([a.lat + 0.1, a.lon + 0.15], S.map.getZoom()); }
    loadNow(false);
    if (S.tab === 'fc') { loadForecast(false); loadAfAloft(false); }
    if (typeof FlyCheck !== 'undefined' && FlyCheck.airfieldChanged) FlyCheck.airfieldChanged(S.tab === 'go');
  }
  function placePin() {
    const S = state; if (!S || !S.map || !window.L) return;
    const a = AF();
    const icon = L.divIcon({ className: 'lw-pin', html: `<span class="lw-pin-dot"></span><span class="lw-pin-t">${esc(afShort(a))} ${esc(a.icao)}</span>`, iconSize: [10, 10], iconAnchor: [5, 5] });
    if (S.pin) { S.pin.setLatLng([a.lat, a.lon]); S.pin.setIcon(icon); }
    else S.pin = L.marker([a.lat, a.lon], { icon, keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(S.map);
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
    const S = state = { alive: true, tab: 'wind', ui: 'sat', sframes: [], sk: 0, stimer: null, raf: 0, tileErr: 0, mode: 'tmp', lvl: 'sfc' };
    document.querySelectorAll('[data-lw-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.lwTab)));
    document.getElementById('lw-refresh').addEventListener('click', () => { loadNow(true); });
    document.getElementById('lw-fc-refresh').addEventListener('click', () => { loadForecast(true); loadAfAloft(true); });
    document.querySelectorAll('[data-lw-lvl]').forEach(b => b.addEventListener('click', () => setLevel(b.dataset.lwLvl)));
    document.getElementById('lw-aloft-time').addEventListener('change', renderAfAloft);
    // The popup button sits inside Leaflet, which stops clicks bubbling, so listen in the capture phase.
    document.getElementById('lw-mapwrap').addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-lw-goto]'); if (b) { const el = document.getElementById(b.dataset.lwGoto); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, true);
    if (WA) bindPicker();
    bindAcc(); applyAcc();
    loadNow(false);
    if (typeof WxWarnings !== 'undefined') WxWarnings.init();
    if (typeof FlyCheck !== 'undefined') FlyCheck.mount();
    if (!navigator.onLine) msg('You are offline. The live maps and weather need a connection.');
    loadLeaflet().then(L => {
      if (!S.alive) return;
      const map = S.map = L.map('lw-map', { zoomControl: true, attributionControl: true, minZoom: 4, maxZoom: 11, zoomSnap: 0.25 })
        .setView([AF().lat + 0.1, AF().lon + 0.15], 7);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      const onErr = () => { S.tileErr++; if (S.tileErr === 6) msg('Some map pictures did not load. Check your connection and try again.'); };
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      const canvasAttr = 'Base map © Esri, HERE, Garmin, © OpenStreetMap contributors and the GIS user community';
      map.createPane('lw-heat'); map.getPane('lw-heat').style.zIndex = 400; map.getPane('lw-heat').style.pointerEvents = 'none';
      map.createPane('lw-flow'); map.getPane('lw-flow').style.zIndex = 430; map.getPane('lw-flow').style.pointerEvents = 'none';
      map.createPane('lw-labels'); map.getPane('lw-labels').style.zIndex = 450; map.getPane('lw-labels').style.pointerEvents = 'none';
      S.base = {
        light: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: canvasAttr }).on('tileerror', onErr),
        dark: L.tileLayer(ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: canvasAttr }).on('tileerror', onErr),
        maps: L.tileLayer(ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: canvasAttr }).on('tileerror', onErr),
        sat: L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics and the GIS user community' }).on('tileerror', onErr)
      };
      S.lab = {
        light: L.tileLayer(ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxNativeZoom: 16, maxZoom: 19 }),
        dark: L.tileLayer(ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxNativeZoom: 16, maxZoom: 19 }),
        maps: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxZoom: 19 }),
        sat: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'lw-labels', maxZoom: 19 })
      };
      map.createPane('lw-sat'); map.getPane('lw-sat').style.zIndex = 300; map.getPane('lw-sat').style.pointerEvents = 'none';
      placePin();
      map.getContainer().lwMap = map;
      if (typeof WxWarnings !== 'undefined') WxWarnings.setMap(map);
      document.getElementById('lw-splay').addEventListener('click', toggleSatPlay);
      document.getElementById('lw-sslider').addEventListener('input', e => { stopSatPlay(); showSatStep(+e.target.value); });
      document.getElementById('lw-wplay').addEventListener('click', toggleWindPlay);
      document.getElementById('lw-wslider').addEventListener('input', e => { stopWindPlay(); showWindStep(+e.target.value); });
      map.on('movestart zoomstart', () => { if (S.tab === 'wind') pauseLines(); });
      const updatePinLabels = () => map.getContainer().classList.toggle('lw-pins-compact', map.getZoom() < 6.5);
      updatePinLabels();
      map.on('zoomend', updatePinLabels);
      map.on('moveend zoomend popupopen popupclose', () => { if (S.tab === 'wind') { applyHeatOp(); if (S.mode === 'wind') startLines(); drawLabels(); if (S.mode === 'pres') drawIso(); scheduleFine(); } });
      map.on('click', e => { if (S.tab === 'wind') spotTap(e.latlng); });
      S.tab = ''; setTab(S.ui || 'sat');
    }).catch(() => msg('The map could not load. Check your connection and open this page again.'));
  }

  function unmount() {
    if (!state) return;
    state.alive = false;
    stopSatPlay();
    if (typeof WxWarnings !== 'undefined') WxWarnings.stop();
    if (state.wtimer) clearInterval(state.wtimer);
    clearTimeout(state.fineT);
    if (state.raf) cancelAnimationFrame(state.raf);
    try { if (state.map) state.map.remove(); } catch (_) {}
    state = null;
  }

  /* ---------- tabs ----------
   * Temperature, Wind and Pressure are one forecast map (S.tab 'wind') shown in three ways (S.mode).
   * S.ui is the tab button that is lit. */
  const FIELD_TABS = { rain: 'rain', tmp: 'tmp', wind: 'wind', pres: 'pres' };
  const sfcOnly = m => m === 'pres' || m === 'rain'; // these maps exist only at the surface / mean sea level
  function setTab(ui) {
    const S = state; if (!S) return;
    const f = FIELD_TABS[ui], id = f ? 'wind' : ui;
    const wasField = S.tab === 'wind';
    S.ui = ui;
    document.querySelectorAll('[data-lw-tab]').forEach(b => { const on = b.dataset.lwTab === ui; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    ['sat', 'wind', 'warn'].forEach(k => { const el = document.getElementById('lw-ctl-' + k); if (el) el.hidden = k !== id; });
    const wrap = document.getElementById('lw-mapwrap');
    wrap.hidden = id === 'fc' || id === 'go'; wrap.classList.toggle('lw-tall', id === 'wind' || id === 'sat');
    document.getElementById('lw-fc').hidden = id !== 'fc'; document.getElementById('lw-aloft').hidden = id !== 'fc';
    const goEl = document.getElementById('lw-go'); if (goEl) goEl.hidden = id !== 'go';
    ['lw-now', 'lw-metar'].forEach(k => { const el = document.getElementById(k); if (el) el.hidden = id === 'go'; });
    if (f && wasField && S.map) { // switching between Temperature, Wind and Pressure: same map, new picture
      setFieldBase(f);
      setMode(f);
      return;
    }
    S.tab = id;
    if (typeof WxWarnings !== 'undefined' && id !== 'warn') WxWarnings.hide();
    if (id === 'go') { stopSatPlay(); if (S.map) { clearWind(); clearSat(); } FlyCheck.show(false); return; }
    if (id === 'fc') { stopSatPlay(); if (S.map) { clearWind(); clearSat(); } loadForecast(false); if (!S.bAloft) loadAfAloft(false); return; }
    if (!S.map) { if (f) S.mode = f; return; }
    const map = S.map;
    Object.values(S.base).forEach(l => map.removeLayer(l)); Object.values(S.lab).forEach(l => map.removeLayer(l));
    clearWind(); clearSat();
    map.invalidateSize();
    if (id === 'wind') {
      if (sfcOnly(f) && S.lvl !== 'sfc') { S.preLvl = S.lvl; S.lvl = 'sfc'; }
      else if (!sfcOnly(f) && S.preLvl) { S.lvl = S.preLvl; S.preLvl = null; }
      S.mode = f; S.fine = null;
      setFieldBase(f, true);
      map.fitBounds(UK_VIEW, { paddingTopLeft: [8, 22], paddingBottomRight: [8, 52], animate: false });
      startWind();
    } else if (id === 'sat') {
      map.fitBounds(UK_VIEW, { paddingTopLeft: [8, 22], paddingBottomRight: [8, 52], animate: false });
      S.lab.sat.addTo(map);
      startSat();
    } else if (id === 'warn') {
      S.base.light.addTo(map); S.lab.light.addTo(map);
      WxWarnings.fitWhole(UK_VIEW, 7);
      WxWarnings.show();
    }
    setTimeout(() => { if (state && state.map) { state.map.invalidateSize(); if (state.tab === 'wind') { if (state.mode === 'wind') startLines(); drawLabels(); } } }, 60);
  }
  /* Wind sits on a dark map under a strong colour wash, like Windy, so the white lines stand out.
   * Temperature and pressure keep the street map under a light wash so towns stay readable. */
  function setFieldBase(f, force) {
    const S = state, map = S && S.map; if (!map) return;
    const want = f === 'wind' || f === 'rain' ? 'dark' : 'maps';
    if (!force && S.fbase === want) return;
    ['dark', 'maps'].forEach(k => { if (k !== want) { map.removeLayer(S.base[k]); map.removeLayer(S.lab[k]); } });
    S.base[want].addTo(map); S.lab[want].addTo(map);
    S.fbase = want;
    map.getContainer().classList.toggle('lw-windy', f === 'wind' || f === 'rain');
  }

  /* ---------- satellite (v39) ----------
   * Past 24 hours: EUMETSAT EUMETView WMS, layer mtg_fd:rgb_geocolour (Meteosat Third Generation full disc, GeoColour:
   * true colour by day, infrared cloud with city lights by night). EUMETView has a picture every 10 minutes (kept since
   * 23 Sep 2024); v42 shows one every hour for the last 24 hours, plus the latest one.
   * After the latest picture: the Met Office model's total cloud cover (Open-Meteo, same hourly/3-hourly steps as the other maps),
   * drawn white over the Esri satellite background. Always labelled "Forecast cloud, not a satellite picture". */
  const EUMV = 'https://view.eumetsat.int/geoserver/wms';
  const SAT_LAYER = 'mtg_fd:rgb_geocolour';
  const SAT_B = [[46.5, -15], [62.5, 7]];
  const H1 = 3600000;
  const mercX = lon => lon * 20037508.34 / 180;
  const mercM = lat => Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137;
  function satUrl(ms) {
    const [[s, w], [n, e]] = SAT_B;
    const bbox = [mercX(w), mercM(s), mercX(e), mercM(n)].map(v => v.toFixed(0)).join(',');
    const W = 900, H = Math.round(W * (mercM(n) - mercM(s)) / (mercX(e) - mercX(w)));
    return `${EUMV}?service=WMS&version=1.3.0&request=GetMap&layers=${SAT_LAYER}&styles=&crs=EPSG:3857&bbox=${bbox}&width=${W}&height=${H}&format=image/jpeg&time=${new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')}`;
  }
  async function startSat() {
    const S = state; if (!S || !S.map) return;
    const t = document.getElementById('lw-sat-time');
    if (!S.sframes.length) {
      // Newest picture: EUMETView usually has it within about 20 minutes; step back to a 10-minute slot 30 minutes ago.
      const latest = Math.floor((Date.now() - 30 * 60000) / 600000) * 600000;
      const past = [];
      for (let m = Math.floor(latest / H1) * H1, n = 0; n < 24; n++, m -= H1) if (m !== latest) past.unshift(m);
      past.push(latest);
      S.sframes = past.map(ms => ({ ms, obs: true }));
      S.slatest = latest;
      buildSatControls();
      S.sk = S.sframes.length - 1;
    }
    showSatStep(S.sk);
    let g;
    try { g = await loadGrid('sfc'); } catch (e) { if (t && !S.sgrid) t.insertAdjacentHTML('beforeend', '<br>The cloud forecast is unavailable right now. Try again later.'); return; }
    if (!state || !S.alive) return;
    if (!S.sgrid) {
      S.sgrid = g;
      g.times.forEach((ms, k) => { if (ms > S.slatest) S.sframes.push({ ms, obs: false, k }); });
      buildSatControls();
    }
    if (S.tab === 'sat') showSatStep(S.sk);
  }
  function buildSatControls() {
    const S = state, fr = S.sframes;
    const sl = document.getElementById('lw-sslider'); sl.max = String(fr.length - 1);
    const days = []; fr.forEach((x, k) => { const d = ukDayKey(x.ms); if (!days.find(y => y.d === d)) days.push({ d, k, t: x.ms }); });
    const today = ukDayKey(Date.now());
    const show = days.filter(x => x.d >= today).slice(0, 5);
    document.getElementById('lw-sdays').innerHTML = show.map(x => `<button type="button" class="lw-wday" data-lw-sday="${x.d}" aria-pressed="false">${esc(new Date(x.t).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short' }))}<small>${esc(new Date(x.t).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }))}</small></button>`).join('');
    document.querySelectorAll('[data-lw-sday]').forEach(bt => bt.addEventListener('click', () => {
      stopSatPlay(); const d = bt.dataset.lwSday;
      let best = -1; fr.forEach((x, k) => { if (best < 0 && ukDayKey(x.ms) === d && (ukHour(x.ms) >= 12 || k === fr.length - 1)) best = k; });
      if (best < 0) fr.forEach((x, k) => { if (ukDayKey(x.ms) === d) best = k; });
      if (d === today) best = fr.findIndex(x => x.ms === S.slatest);
      showSatStep(best);
    }));
  }
  function clearSat() {
    const S = state; if (!S || !S.map) return;
    stopSatPlay();
    (S.simg || []).forEach(o => { if (o && S.map.hasLayer(o)) S.map.removeLayer(o); });
    if (S.scloud && S.map.hasLayer(S.scloud)) S.map.removeLayer(S.scloud);
    if (S.map.hasLayer(S.base.sat)) S.map.removeLayer(S.base.sat);
    const bd = document.getElementById('lw-wbadge'); if (bd && S.tab !== 'wind') bd.hidden = true;
  }
  function satImg(k) {
    const S = state, L = window.L; S.simg = S.simg || [];
    if (!S.simg[k]) {
      S.simg[k] = L.imageOverlay(satUrl(S.sframes[k].ms), SAT_B, { opacity: 0, interactive: false, pane: 'lw-sat', className: 'lw-satimg', attribution: 'Satellite © EUMETSAT' })
        .on('error', () => { S.sframes[k].err = true; if (S.sk === k) satText(); });
    }
    return S.simg[k];
  }
  const satReady = k => { const o = state.simg && state.simg[k], im = o && o.getElement && o.getElement(); return !!(im && im.complete && im.naturalWidth); };
  function showSatStep(k) {
    const S = state; if (!S || !S.map || S.tab !== 'sat' || !S.sframes.length) return;
    const map = S.map, fr = S.sframes;
    k = Math.max(0, Math.min(fr.length - 1, k)); S.sk = k;
    const f = fr[k];
    if (!map.hasLayer(S.base.sat)) S.base.sat.addTo(map); // background while a picture loads; the pictures cover it
    if (f.obs) {
      if (S.scloud && map.hasLayer(S.scloud)) map.removeLayer(S.scloud);
      // All past pictures load at once (hidden), so playback never flashes an empty map. Until the chosen picture has
      // arrived, the one already on screen stays.
      fr.forEach((x, n) => { if (x.obs) { const o = satImg(n); if (!map.hasLayer(o)) o.addTo(map); } });
      const reveal = () => { if (state && S.sk === k && S.tab === 'sat') (S.simg || []).forEach((o, n) => { if (o && map.hasLayer(o)) o.setOpacity(n === k ? 1 : 0); }); };
      if (satReady(k) || fr[k].err) reveal(); else S.simg[k].once('load error', reveal);
    } else {
      (S.simg || []).forEach(o => { if (o && map.hasLayer(o)) o.setOpacity(0); });
      const url = satCloud(S.sgrid, f.k, 'cld');
      const L = window.L, gb = L.latLngBounds([[WG.LA0, WG.LO0], [WG.LA1, WG.LO1]]);
      if (!S.scloud) S.scloud = L.imageOverlay(url, gb, { opacity: 1, interactive: false, pane: 'lw-heat', className: 'lw-heat' });
      else S.scloud.setUrl(url);
      if (!map.hasLayer(S.scloud)) S.scloud.addTo(map);
    }
    const sl = document.getElementById('lw-sslider'); if (sl) sl.value = String(k);
    const day = ukDayKey(f.ms);
    document.querySelectorAll('[data-lw-sday]').forEach(bt => { const on = bt.dataset.lwSday === day; bt.classList.toggle('on', on); bt.setAttribute('aria-pressed', on); });
    satText();
  }
  function satText() {
    const S = state, f = S.sframes[S.sk]; if (!f) return;
    const t = new Date(f.ms), el = document.getElementById('lw-sat-time');
    const ago = Math.round((Date.now() - f.ms) / 3600000);
    if (el) el.innerHTML = f.obs
      ? `<b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> · satellite picture (EUMETSAT Meteosat)${f.ms === S.slatest ? ', the latest' : `, about ${ago} hour${ago === 1 ? '' : 's'} ago`}${f.err ? '<br>This picture did not load. Try again later.' : ''}${S.sgrid ? '' : '<br>Loading the cloud forecast…'}`
      : `<b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> · <b>forecast cloud, not a satellite picture</b> · Met Office model total cloud cover, ${esc(modelAt(f.ms))}${stepNote(f.ms)}`;
    const bd = document.getElementById('lw-wbadge');
    if (bd) { bd.hidden = false; bd.innerHTML = `<b>${esc(ukDay(t))}</b><small>${esc(ukTime(t))} UK time</small><small>${f.obs ? 'Satellite picture' : 'Forecast cloud (model)'}</small>`; }
  }
  // Soft edge for the data area, so the wash fades out at the edge of the model grid instead of stopping in a hard line.
  const feather = (i, j, W, H, n) => Math.min(1, (Math.min(i, j, W - 1 - i, H - 1 - j) + 0.5) / n);
  /* Satellite-style forecast cloud (v41). Used by the forecast part of the Satellite timeline.
   * 1. Cover (%) is sampled from the model grid with bilinear blending at 300 pixels across, then softened with a
   *    two-pass box blur so no grid blocks show. Nothing is drawn outside the model grid; its edge fades out softly.
   * 2. A fixed cloud texture (fractal value noise tied to latitude and longitude, so it does not jump between frames)
   *    breaks the cover into natural-looking cloud edges. The texture only shapes how cloud looks inside an area;
   *    how much cloud there is comes from the model value (more cover: more and brighter cloud, 100%: solid cloud).
   *    It is a picture of the forecast amount, not a forecast of where each cloud will be. */
  const vhash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = vhash(xi, yi), b = vhash(xi + 1, yi), c = vhash(xi, yi + 1), d = vhash(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  const fbm = (x, y) => (vnoise(x, y) * 0.5 + vnoise(x * 2.03, y * 2.03) * 0.25 + vnoise(x * 4.1, y * 4.1) * 0.15 + vnoise(x * 8.3, y * 8.3) * 0.1);
  function boxBlur(src, W, H, r) {
    const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const x = i + d; if (x < 0 || x >= W) continue; const v = src[j * W + x]; if (v === v) { s += v; n++; } } tmp[j * W + i] = n ? s / n : NaN; }
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0, n = 0; for (let d = -r; d <= r; d++) { const y = j + d; if (y < 0 || y >= H) continue; const v = tmp[y * W + i]; if (v === v) { s += v; n++; } } out[j * W + i] = n ? s / n : NaN; }
    return out;
  }
  function satCloud(g, k, key) {
    const S = state; S.scache = S.scache || new Map();
    const ck = `${g.LA0},${g.LO0},${g.times[k]},${key}`;
    if (S.scache.has(ck)) return S.scache.get(ck);
    const W = 300, y0 = mercY(g.LA1), y1 = mercY(g.LA0);
    const H = Math.max(2, Math.round(W * (y0 - y1) / ((g.LO1 - g.LO0) * Math.PI / 180)));
    let cov = new Float32Array(W * H), lats = new Float32Array(H);
    for (let j = 0; j < H; j++) {
      const lat = lats[j] = latFromMercY(y0 - (y0 - y1) * (j + 0.5) / H);
      for (let i = 0; i < W; i++) {
        const w = fieldAt(g, k, lat, g.LO0 + (g.LO1 - g.LO0) * (i + 0.5) / W);
        cov[j * W + i] = w && w[key] != null ? w[key] : NaN;
      }
    }
    cov = boxBlur(boxBlur(cov, W, H, 5), W, H, 5);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'); const img = ctx.createImageData(W, H), D = img.data;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const c = cov[j * W + i], p = (j * W + i) * 4;
      if (c !== c) { D[p + 3] = 0; continue; }
      const lon = g.LO0 + (g.LO1 - g.LO0) * (i + 0.5) / W, f = Math.max(0, Math.min(1, c / 100));
      const n = fbm(lon * 1.6, lats[j] * 2.6); // about 0.6 degrees for the largest cloud shapes
      // threshold falls as cover rises: 0% gives nothing, 100% gives solid cloud
      let a = (f * 1.25 - 0.35 + (n - 0.5) * 0.9 * (1 - f * f)) * 1.6;
      a = Math.max(0, Math.min(1, a));
      a = a * a * (3 - 2 * a);
      // brightness varies like cloud tops in a real picture; thin cloud is greyer and more see-through
      const n2 = fbm(lon * 1.9 + 17.3, lats[j] * 3.1 - 4.1);
      const shade = 0.6 + 0.42 * Math.pow(n2, 1.2) + 0.08 * a;
      const v = Math.round(255 * Math.min(1, shade));
      D[p] = v; D[p + 1] = v; D[p + 2] = Math.min(255, v + 5);
      D[p + 3] = Math.round(255 * Math.min(0.94, 0.5 + 0.3 * a + 0.25 * n2) * a * feather(i, j, W, H, 30));
    }
    ctx.putImageData(img, 0, 0);
    const url = cv.toDataURL('image/png');
    if (S.scache.size > 120) S.scache.clear();
    S.scache.set(ck, url);
    return url;
  }

  /* Rain (v42): Met Office model precipitation in the hour up to each time (Open-Meteo `precipitation`, mm, which is the
   * same as mm per hour), with snow (`snowfall`, cm, 0.7 cm of snow per mm of water on Open-Meteo) tinted pale violet.
   * Colours in the style of Windy's rain layer, on a log scale; under 0.1 mm/h is fully see-through. Values are blended
   * between forecast points, then softened, so the grid does not show as blocks. */
  const RSTOPS = [[0.1, [120, 175, 230]], [0.5, [70, 135, 220]], [1, [40, 100, 205]], [2, [40, 165, 120]], [4, [225, 210, 50]], [8, [240, 140, 40]], [16, [220, 40, 40]], [32, [175, 40, 170]]];
  const RTICKS = [0.1, 0.5, 1, 2, 4, 8, 16, 32];
  const SNOW_RGB = [222, 208, 255];
  const rainPos = v => (Math.log2(v / 0.1) / Math.log2(320)) * 100;
  const rainScaleCSS = () => 'linear-gradient(90deg,' + RSTOPS.map(([v, c]) => `rgb(${c.join(',')}) ${rainPos(v).toFixed(1)}%`).join(',') + ')';
  function rainRGB(v) {
    const lv = Math.log2(Math.max(0.1, v));
    for (let i = 1; i < RSTOPS.length; i++) {
      if (v <= RSTOPS[i][0]) {
        const [a, ca] = RSTOPS[i - 1], [b, cb] = RSTOPS[i], t = (lv - Math.log2(a)) / (Math.log2(b) - Math.log2(a));
        return [0, 1, 2].map(n => ca[n] + (cb[n] - ca[n]) * t);
      }
    }
    return RSTOPS[RSTOPS.length - 1][1];
  }
  function rainImage(g, k, maskFine) {
    const S = state; S.rcache = S.rcache || new Map();
    const ck = `${g.LA0},${g.LO0},${g.LA1},${g.LO1},${S.grid.times[k]},${maskFine && S.fine ? 'm' + S.fine.LA0 + ',' + S.fine.LO0 + ',' + S.fine.LA1 + ',' + S.fine.LO1 : ''}`;
    if (S.rcache.has(ck)) return S.rcache.get(ck);
    const W = maskFine ? 300 : 220, y0 = mercY(g.LA1), y1 = mercY(g.LA0);
    const H = Math.max(2, Math.round(W * (y0 - y1) / ((g.LO1 - g.LO0) * Math.PI / 180)));
    let pr = new Float32Array(W * H), sf = new Float32Array(W * H);
    for (let j = 0; j < H; j++) {
      const lat = latFromMercY(y0 - (y0 - y1) * (j + 0.5) / H);
      for (let i = 0; i < W; i++) {
        const lon = g.LO0 + (g.LO1 - g.LO0) * (i + 0.5) / W, n = j * W + i;
        if (maskFine && S.fine && fieldAt(S.fine, k, lat, lon)) { pr[n] = NaN; sf[n] = NaN; continue; }
        const w = fieldAt(g, k, lat, lon);
        if (!w || w.pr == null) { pr[n] = NaN; sf[n] = NaN; continue; }
        pr[n] = w.pr; sf[n] = w.pr > 0 ? Math.min(1, (w.sn || 0) / 0.7 / w.pr) : 0;
      }
    }
    const r = maskFine ? 8 : 3; // about 0.4° on the whole-UK picture
    pr = boxBlur(boxBlur(pr, W, H, r), W, H, r); sf = boxBlur(sf, W, H, r);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), D = img.data;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const n = j * W + i, v = pr[n], p = n * 4;
      if (!(v >= 0.05)) { D[p + 3] = 0; continue; }
      const c = rainRGB(v), sn = sf[n] > 0 ? Math.min(1, sf[n]) : 0;
      for (let q = 0; q < 3; q++) D[p + q] = Math.round(c[q] + (SNOW_RGB[q] - c[q]) * sn);
      const a = Math.min(1, (v - 0.05) / 0.25); // fades in from 0.05 to 0.3 mm/h
      D[p + 3] = Math.round(255 * (0.55 + 0.35 * Math.min(1, v / 2)) * a * feather(i, j, W, H, maskFine ? 18 : 8));
    }
    ctx.putImageData(img, 0, 0);
    const url = cv.toDataURL('image/png');
    if (S.rcache.size > 200) S.rcache.clear();
    S.rcache.set(ck, url);
    return url;
  }
  function toggleSatPlay() { const S = state; if (!S) return; if (S.stimer) stopSatPlay(); else startSatPlay(); }
  function startSatPlay() {
    const S = state; if (!S || !S.sframes.length) return;
    const b = document.getElementById('lw-splay'); b.textContent = '❚❚'; b.setAttribute('aria-label', 'Pause');
    if (S.sk >= S.sframes.length - 1) showSatStep(0);
    S.stimer = setInterval(() => {
      if (!state) return; const n = S.sk + 1;
      if (n >= S.sframes.length) { stopSatPlay(); return; }
      if (S.sframes[n].obs && !S.sframes[n].err && !satReady(n)) return; // wait for the picture rather than flash
      showSatStep(n);
    }, 600);
  }
  function stopSatPlay() {
    const S = state; if (!S) return;
    if (S.stimer) { clearInterval(S.stimer); S.stimer = null; }
    const b = document.getElementById('lw-splay'); if (b) { b.textContent = '▶'; b.setAttribute('aria-label', 'Play satellite and cloud forecast'); }
  }

  /* ---------- wind, temperature and pressure maps (v5, 27 Nov 2026) ----------
   * Data: Open-Meteo, Met Office seamless model (UK 2 km model for about the first 2 days, then the Met Office
   * global 10 km model), hourly data for 5 days shown hourly while it is really hourly, then 3-hourly (see frameOk), cell_selection=nearest so each value is the model cell at that spot.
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
  const OMQ = '&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=5&cell_selection=nearest';
  const lvlOf = id => LEVELS.find(l => l.id === id) || LEVELS[0];
  const lvlVars = id => { const l = lvlOf(id); return l.p
    ? [`wind_speed_${l.p}hPa`, `wind_direction_${l.p}hPa`, `temperature_${l.p}hPa`, `geopotential_height_${l.p}hPa`]
    : ['wind_speed_10m', 'wind_direction_10m', 'temperature_2m', null, 'pressure_msl', 'cloud_cover', 'precipitation', 'snowfall']; };
  const M2FT = 3.28084;
  const ft100 = m => (Math.round(m * M2FT / 100) * 100).toLocaleString('en-GB');
  const degC = t => { if (t == null) return '–'; const n = Math.round(t); return `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n)} °C`; };
  // Wind colours in the style of Windy's wind layer: calm blue-purple, light winds teal, moderate green,
  // fresh yellow-brown, strong red-brown, gales magenta and purple. Knots (kt).
  const WSTOPS = [[0, [98, 113, 183]], [2, [57, 97, 159]], [6, [74, 148, 169]], [10, [77, 141, 123]], [14, [83, 165, 83]], [18, [53, 159, 53]], [21, [167, 157, 81]], [25, [159, 127, 58]], [29, [161, 108, 92]], [33, [129, 58, 78]], [37, [175, 80, 136]], [41, [117, 74, 147]], [47, [109, 97, 163]], [56, [68, 105, 141]]];
  const WMAX = 56;
  const windScaleCSS = () => 'linear-gradient(90deg,' + WSTOPS.map(([v, c]) => `rgb(${c.join(',')}) ${(v / WMAX * 100).toFixed(1)}%`).join(',') + ')';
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
    return { spd: pick(vars[0]), dir: pick(vars[1]), tmp: pick(vars[2]), gph: pick(vars[3]), msl: pick(vars[4] || 'pressure_msl'), cld: pick(vars[5]), pr: pick(vars[6]), sn: pick(vars[7]), elev: o.elevation };
  }
  // The model values at one point and time, or null (no data, or this pressure level is below the ground there).
  function ptVal(r, k) {
    if (!r) return null;
    const msl = r.msl ? r.msl[k] : null, cld = r.cld ? r.cld[k] : null;
    const pr = r.pr ? r.pr[k] : null, sn = r.sn ? r.sn[k] : null;
    const below = !!(r.gph && (r.gph[k] == null || (r.elev != null && r.gph[k] < r.elev)));
    const s = r.spd ? r.spd[k] : null, d = r.dir ? r.dir[k] : null, t = r.tmp ? r.tmp[k] : null;
    if (below) return msl != null ? { msl, below: true } : null;
    if (s == null || d == null || t == null) return (msl != null || cld != null || pr != null) ? { msl, cld, pr, sn } : null;
    return { spd: s, from: d, tmp: t, msl, cld, pr, sn };
  }
  /* Smooth value between grid points (used only for the colour and the moving lines, never for the numbers).
   * Speed and temperature are blended directly; direction through the u/v wind components so that 350° and 010°
   * blend to 000°, not 180°. */
  function fieldAt(g, k, lat, lon) {
    if (!g) return null;
    const fy = (lat - g.LA0) / (g.LA1 - g.LA0) * (g.NR - 1), fx = (lon - g.LO0) / (g.LO1 - g.LO0) * (g.NC - 1);
    if (!(fx >= 0 && fy >= 0 && fx <= g.NC - 1 && fy <= g.NR - 1)) return null;
    const x0 = Math.min(g.NC - 2, Math.floor(fx)), y0 = Math.min(g.NR - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    let s = 0, u = 0, v = 0, t = 0, p = 0, cl = 0, pr = 0, sn = 0, nw = 0, np = 0, nc = 0, nr = 0;
    for (const [r, c, w] of [[y0, x0, (1 - tx) * (1 - ty)], [y0, x0 + 1, tx * (1 - ty)], [y0 + 1, x0, (1 - tx) * ty], [y0 + 1, x0 + 1, tx * ty]]) {
      const q = ptVal(g.recs[r * g.NC + c], k); if (!q) return null;
      if (q.spd != null) {
        const a = q.from * Math.PI / 180;
        s += q.spd * w; u += -q.spd * Math.sin(a) * w; v += -q.spd * Math.cos(a) * w; t += q.tmp * w; nw++;
      }
      if (q.msl != null) { p += q.msl * w; np++; }
      if (q.cld != null) { cl += q.cld * w; nc++; }
      if (q.pr != null) { pr += q.pr * w; sn += (q.sn || 0) * w; nr++; }
    }
    const out = {};
    if (nw === 4) { out.spd = s; out.from = (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360; out.tmp = t; }
    if (np === 4) out.msl = p;
    if (nc === 4) out.cld = cl;
    if (nr === 4) { out.pr = pr; out.sn = sn; }
    return (out.spd != null || out.msl != null || out.cld != null || out.pr != null) ? out : null;
  }
  const fieldAny = (k, lat, lon) => { const S = state; return (S && S.fine && fieldAt(S.fine, k, lat, lon)) || (S && fieldAt(S.grid, k, lat, lon)); };

  /* Hourly or 3-hourly (v42). Open-Meteo returns every hour, but the Met Office global 10 km model is only hourly up to
   * 54 hours after its run; after that Open-Meteo fills the hours between its 3-hourly values by interpolation
   * (Open-Meteo UK Met Office API page). So frames are hourly up to the global run time + 54 hours, then only the
   * model's own 3-hourly times (00, 03, 06 … UTC). The run time comes from Open-Meteo's model metadata file. */
  let HOURLY_END = null;
  async function loadHourlyEnd() {
    if (HOURLY_END) return HOURLY_END;
    try {
      const m = await getJSON('https://api.open-meteo.com/data/ukmo_global_deterministic_10km/static/meta.json', 8000);
      if (m && m.last_run_initialisation_time) HOURLY_END = m.last_run_initialisation_time * 1000 + 54 * 3600000;
    } catch (_) {}
    // Without the file: the newest global run is never more than about 14 hours old, so 40 hours ahead is still hourly.
    if (!HOURLY_END) HOURLY_END = Math.floor(Date.now() / 3600000) * 3600000 + 40 * 3600000;
    return HOURLY_END;
  }
  const frameOk = ms => ms <= HOURLY_END || new Date(ms).getUTCHours() % 3 === 0;
  const stepNote = ms => HOURLY_END && ms > HOURLY_END ? ' · 3-hourly steps from here: the Met Office global model gives a value every 3 hours after its first 54 hours' : ' · hourly steps';
  async function loadGrid(id) {
    const S = state; S.grids = S.grids || {};
    if (S.grids[id]) return S.grids[id];
    await loadHourlyEnd();
    const key = 'nppl_lw_g8_' + id + '_' + HOURLY_END;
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
    const times = timesOf(arr[0]).filter(frameOk);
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
    const id = sfcOnly(S.mode) ? 'sfc' : S.lvl; S.fcache = S.fcache || {};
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


  /* Colour wash is more see-through when you zoom in, so towns and roads stay visible. */
  // Whole-UK (zoom ~4.75): keep the wash light so the country stays visible. Zoomed in: a little stronger, still see-through.
  const heatOp = z => (state && state.mode === 'rain') ? 1 : (state && state.mode === 'wind') ? (z < 7.5 ? 0.82 : 0.74) : z < 6 ? 0.33 : z < 7.5 ? 0.36 : 0.38;
  function applyHeatOp() {
    const S = state; if (!S || !S.map) return;
    const op = heatOp(S.map.getZoom());
    if (S.heat) S.heat.setOpacity(op);
    if (S.heatF) S.heatF.setOpacity(op);
  }
  /* Towns likely labelled on the street map. minZ is the zoom at which the name typically appears.
   * Numbers are shifted or dropped so they do not sit on these names, or on the chosen airfield pin. */
  const PLACES = [
    ['London',51.5074,-0.1278,4],['Birmingham',52.4862,-1.8904,4],['Manchester',53.4808,-2.2426,4],['Glasgow',55.8642,-4.2518,4],
    ['Edinburgh',55.9533,-3.1883,4],['Leeds',53.8008,-1.5491,4],['Dublin',53.3498,-6.2603,4],['Belfast',54.5973,-5.9301,4],
    ['Cardiff',51.4816,-3.1791,4],['North Sea',56.2,2.2,4],['Irish Sea',53.7,-5.3,4],['English Channel',50.3,-0.8,4],['Celtic Sea',50.7,-6.8,4],['Liverpool',53.4084,-2.9916,6],['Newcastle',54.9783,-1.6178,6],['Bristol',51.4545,-2.5879,6],
    ['Sheffield',53.3811,-1.4701,6],['Nottingham',52.9548,-1.1581,6],['Leicester',52.6369,-1.1398,6],['Southampton',50.9097,-1.4044,6],
    ['Plymouth',50.3755,-4.1427,6],['Aberdeen',57.1497,-2.0943,6],['Dundee',56.4620,-2.9707,6],['Paris',48.8566,2.3522,5],
    ['Amsterdam',52.3676,4.9041,6],['Brussels',50.8503,4.3517,6],['Hull',53.7676,-0.3274,6],['Coventry',52.4068,-1.5197,6],
    ['Stoke',53.0027,-2.1794,6],['Wolverhampton',52.5862,-2.1285,7],['Derby',52.9225,-1.4746,7],['Middlesbrough',54.5742,-1.2350,7],
    ['Swansea',51.6214,-3.9436,6],['Newport',51.5842,-2.9977,7],['Cork',51.8985,-8.4756,6],['Galway',53.2707,-9.0568,7],
    ['Londonderry',54.9966,-7.3086,7],['Inverness',57.4778,-4.2247,6],['Norwich',52.6309,1.2974,6],['Ipswich',52.0567,1.1482,7],
    ['Cambridge',52.2053,0.1218,6],['Oxford',51.7520,-1.2577,6],['Reading',51.4543,-0.9781,6],['Luton',51.8787,-0.4200,7],
    ['Milton Keynes',52.0406,-0.7594,7],['Northampton',52.2405,-0.9027,7],['Peterborough',52.5695,-0.2405,7],['Bedford',52.1364,-0.4667,7],
    ['Brighton',50.8225,-0.1372,6],['Portsmouth',50.8198,-1.0880,7],['Bournemouth',50.7192,-1.8808,6],['Exeter',50.7184,-3.5339,6],
    ['York',53.9600,-1.0873,6],['Preston',53.7632,-2.7031,7],['Blackpool',53.8175,-3.0357,7],['Bolton',53.5769,-2.4282,7],
    ['Stockport',53.4106,-2.1575,7],['Warrington',53.3900,-2.5970,7],['Birkenhead',53.3893,-3.0228,8],['Sunderland',54.9069,-1.3838,7],
    ['Bradford',53.7960,-1.7594,7],['Huddersfield',53.6458,-1.7850,7],['Doncaster',53.5228,-1.1285,7],['Barnsley',53.5526,-1.4797,8],
    ['Lincoln',53.2307,-0.5406,7],['Chester',53.1934,-2.8931,7],['Shrewsbury',52.7073,-2.7541,7],['Worcester',52.1936,-2.2216,7],
    ['Gloucester',51.8642,-2.2382,7],['Cheltenham',51.8994,-2.0783,7],['Swindon',51.5558,-1.7797,7],['Bath',51.3811,-2.3590,7],
    ['Taunton',51.0150,-3.1030,7],['Truro',50.2632,-5.0510,7],['Penzance',50.1190,-5.5370,8],['Canterbury',51.2802,1.0789,7],
    ['Dover',51.1279,1.3134,7],['Maidstone',51.2723,0.5280,7],['Tunbridge Wells',51.1324,0.2637,8],['Crawley',51.1092,-0.1871,7],
    ['Guildford',51.2362,-0.5704,7],['Woking',51.3190,-0.5589,8],['Basingstoke',51.2667,-1.0876,7],['Winchester',51.0598,-1.3101,7],
    ['Salisbury',51.0688,-1.7945,7],['Andover',51.2110,-1.4930,8],['Newbury',51.4014,-1.3230,7],['Didcot',51.6056,-1.2409,8],
    ['Banbury',52.0629,-1.3398,7],['Bicester',51.9000,-1.1517,8],['Aylesbury',51.8156,-0.8084,7],['High Wycombe',51.6286,-0.7482,7],
    ['Maidenhead',51.5189,-0.7195,8],['Slough',51.5105,-0.5950,7],['Windsor',51.4817,-0.6137,8],['Staines',51.4352,-0.5119,8],
    ['Uxbridge',51.5465,-0.4822,8],['Watford',51.6565,-0.3903,7],['St Albans',51.7550,-0.3360,8],['Hemel Hempstead',51.7530,-0.4480,8],
    ['Stevenage',51.9020,-0.2020,7],['Hertford',51.7960,-0.0770,8],['Harlow',51.7720,0.0940,8],['Chelmsford',51.7355,0.4685,7],
    ['Colchester',51.8892,0.9041,7],['Southend',51.5404,0.7117,7],['Basildon',51.5760,0.4880,8],['Hatfield',51.7633,-0.2247,8],
    ['Welwyn Garden City',51.8019,-0.2043,8],['Hitchin',51.9486,-0.2800,8],['Kettering',52.3980,-0.7270,7],['Wellingborough',52.3020,-0.6930,8],
    ['Corby',52.4920,-0.7010,8],['Rushden',52.2910,-0.6000,8],['Huntingdon',52.3310,-0.1820,8],['Ely',52.3990,0.2620,8],
    ['Bury St Edmunds',52.2470,0.7110,8],['King\'s Lynn',52.7517,0.3950,7],['Great Yarmouth',52.6060,1.7290,7],['Lowestoft',52.4760,1.7530,8],
    ['Thame',51.7480,-0.9780,8],['Marlow',51.5700,-0.7750,8],['Beaconsfield',51.6110,-0.6450,8],['Chesham',51.7050,-0.6120,8],
    ['Amersham',51.6766,-0.6076,8],['Berkhamsted',51.7600,-0.5650,8],['Tring',51.7940,-0.6610,8],['Princes Risborough',51.7240,-0.8320,8],
    ['Henley-on-Thames',51.5360,-0.9030,8],['Abingdon',51.6710,-1.2820,8],['Witney',51.7860,-1.4850,8],['Wantage',51.5890,-1.4270,8],
    ['Farnborough',51.2910,-0.7540,8],['Aldershot',51.2480,-0.7630,8],['Camberley',51.3350,-0.7430,8],['Bracknell',51.4160,-0.7500,8],
    ['Ascot',51.4060,-0.6770,8],['Egham',51.4310,-0.5480,8],['Leatherhead',51.2960,-0.3290,8],['Epsom',51.3360,-0.2680,8],
    ['Reigate',51.2380,-0.2060,8],['Horsham',51.0630,-0.3260,8],['Haywards Heath',51.0050,-0.1050,8],['Eastbourne',50.7680,0.2900,7],
    ['Hastings',50.8550,0.5730,7],['Worthing',50.8140,-0.3710,7],['Chichester',50.8365,-0.7792,7],['Farnham',51.2140,-0.8000,8],
    ['Alton',51.1490,-0.9750,8],['Petersfield',51.0040,-0.9370,8],['Fareham',50.8550,-1.1860,8],['Gosport',50.7950,-1.1290,8],
    ['Lymington',50.7580,-1.5440,8],['Romsey',50.9890,-1.4990,8],['Eastleigh',50.9690,-1.3500,8],['Havant',50.8550,-0.9830,8],
    ['Leamington',52.2920,-1.5360,8],['Warwick',52.2820,-1.5850,8],['Stratford-upon-Avon',52.1920,-1.7080,8],['Redditch',52.3060,-1.9460,8],
    ['Kidderminster',52.3880,-2.2490,8],['Hereford',52.0565,-2.7160,7],['Abergavenny',51.8240,-3.0190,8],['Cwmbran',51.6540,-3.0210,8],
    ['Barry',51.3990,-3.2800,8],['Bridgend',51.5070,-3.5770,8],['Port Talbot',51.5920,-3.7800,8],['Llanelli',51.6810,-4.1620,8],
    ['Carmarthen',51.8570,-4.3120,8],['Aberystwyth',52.4150,-4.0829,7],['Bangor',53.2280,-4.1280,7],['Wrexham',53.0470,-2.9930,7],
    ['Rhyl',53.3190,-3.4910,8],['Llandudno',53.3240,-3.8270,8],['Holyhead',53.3090,-4.6330,8],['Colwyn Bay',53.2950,-3.7220,8],
    ['Carlisle',54.8920,-2.9320,6],['Lancaster',54.0470,-2.8010,7],['Kendal',54.3290,-2.7470,8],['Barrow',54.1109,-3.2278,7],
    ['Workington',54.6430,-3.5450,8],['Whitehaven',54.5490,-3.5890,8],['Dumfries',55.0700,-3.6050,7],['Ayr',55.4580,-4.6290,7],
    ['Kilmarnock',55.6110,-4.4960,8],['Greenock',55.9480,-4.7610,8],['Stirling',56.1170,-3.9370,7],['Perth',56.3970,-3.4300,7],
    ['Falkirk',56.0020,-3.7840,8],['Livingston',55.8830,-3.5230,8],['Kirkcaldy',56.1100,-3.1600,8],['Dunfermline',56.0720,-3.4610,8],
    ['Oban',56.4150,-5.4710,7],['Fort William',56.8200,-5.1050,7],['Stornoway',58.2090,-6.3870,6],['Lerwick',60.1540,-1.1450,6],
    ['Kirkwall',58.9810,-2.9590,6],['Wick',58.4390,-3.0920,7],['Thurso',58.5940,-3.5220,8],['Elgin',57.6490,-3.3150,7],
    ['Peterhead',57.5090,-1.7830,8],['Fraserburgh',57.6930,-2.0050,8],['Arbroath',56.5600,-2.5850,8],['Montrose',56.7140,-2.4670,8],
    ['Darlington',54.5240,-1.5530,7],['Hartlepool',54.6860,-1.2120,8],['Durham',54.7760,-1.5730,7],['Hexham',54.9710,-2.1020,8],
    ['Berwick',55.7700,-2.0050,7],['Hawick',55.4220,-2.7870,8],['Galashiels',55.6150,-2.8070,8],['Melrose',55.5990,-2.7200,8],
    ['Scarborough',54.2830,-0.4000,7],['Whitby',54.4860,-0.6140,8],['Harrogate',53.9920,-1.5410,7],['Ripon',54.1360,-1.5240,8],
    ['Wakefield',53.6830,-1.5060,7],['Halifax',53.7220,-1.8570,8],['Rotherham',53.4300,-1.3570,8],['Chesterfield',53.2350,-1.4250,8],
    ['Mansfield',53.1440,-1.1990,8],['Newark',53.0760,-0.8100,8],['Grantham',52.9120,-0.6420,8],['Boston',52.9780,-0.0260,8],
    ['Skegness',53.1430,0.3420,8],['Grimsby',53.5670,-0.0800,7],['Scunthorpe',53.5900,-0.6540,7],['Goole',53.7030,-0.8740,8],
    ['Crewe',53.1000,-2.4400,8],['Stafford',52.8060,-2.1160,8],['Burton',52.8070,-1.6420,8],['Nuneaton',52.5230,-1.4680,8],
    ['Rugby',52.3710,-1.2630,8],['Kettering',52.3980,-0.7270,7],['Loughborough',52.7720,-1.2050,8],['Melton Mowbray',52.7660,-0.8860,8],
    ['Oakham',52.6700,-0.7330,8],['Stamford',52.6510,-0.4800,8],['Wisbech',52.6660,0.1600,8],['March',52.5510,0.0880,8],
    ['Thetford',52.4140,0.7450,8],['Diss',52.3770,1.1080,8],['Fakenham',52.8300,0.8480,8],['Cromer',52.9310,1.3010,8],
    ['Clacton',51.7890,1.1560,8],['Harwich',51.9440,1.2840,8],['Felixstowe',51.9640,1.3510,8],['Sudbury',52.0390,0.7310,8],
    ['Saffron Walden',52.0220,0.2390,8],['Bishop\'s Stortford',51.8720,0.1600,8],['Royston',52.0480,-0.0230,8],['Biggleswade',52.0860,-0.2660,8],
    ['Leighton Buzzard',51.9160,-0.6620,8],['Dunstable',51.8860,-0.5210,8],['Harrow',51.5800,-0.3420,8],['Enfield',51.6520,-0.0810,8],
    ['Croydon',51.3720,-0.1000,8],['Kingston',51.4120,-0.3000,8],['Richmond',51.4610,-0.3040,8],['Hounslow',51.4680,-0.3610,8],
    ['Heathrow',51.4700,-0.4543,8],['Ealing',51.5130,-0.3050,8],['Ilford',51.5580,0.0850,8],['Romford',51.5770,0.1780,8],
    ['Bromley',51.4030,0.0190,8],['Orpington',51.3740,0.0970,8],['Dartford',51.4460,0.2160,8],['Gravesend',51.4410,0.3710,8],
    ['Chatham',51.3810,0.5290,8],['Gillingham',51.3890,0.5490,8],['Sittingbourne',51.3410,0.7330,8],['Ashford',51.1460,0.8750,7],
    ['Folkestone',51.0810,1.1660,7],['Margate',51.3810,1.3860,8],['Ramsgate',51.3350,1.4200,8],['Deal',51.2230,1.4030,8],
    ['Sevenoaks',51.2720,0.1900,8],['Tonbridge',51.1950,0.2750,8],['East Grinstead',51.1290,-0.0070,8],['Uckfield',50.9710,0.0970,8],
    ['Lewes',50.8740,0.0090,8],['Newhaven',50.7930,0.0550,8],['Littlehampton',50.8090,-0.5410,8],['Bognor Regis',50.7820,-0.6760,8],
    ['Isle of Wight',50.6930,-1.3040,6],['Newport IOW',50.7000,-1.2960,8],['Ryde',50.7300,-1.1620,8],['Cowes',50.7630,-1.3000,8],
    ['Weymouth',50.6090,-2.4570,7],['Dorchester',50.7150,-2.4370,8],['Poole',50.7150,-1.9870,7],['Christchurch',50.7350,-1.7780,8],
    ['Yeovil',50.9410,-2.6320,8],['Bridgwater',51.1280,-3.0040,8],['Weston-super-Mare',51.3460,-2.9770,7],['Frome',51.2300,-2.3220,8],
    ['Tiverton',50.9030,-3.4920,8],['Barnstaple',51.0800,-4.0600,7],['Ilfracombe',51.2080,-4.1260,8],['Bideford',51.0170,-4.2080,8],
    ['Newton Abbot',50.5290,-3.6080,8],['Torquay',50.4619,-3.5253,7],['Paignton',50.4370,-3.5670,8],['Exmouth',50.6200,-3.4140,8],
    ['Sidmouth',50.6790,-3.2370,8],['Honiton',50.7970,-3.1890,8],['Okehampton',50.7390,-4.0040,8],['Tavistock',50.5500,-4.1440,8],
    ['St Austell',50.3380,-4.7930,8],['Newquay',50.4150,-5.0730,8],['Falmouth',50.1530,-5.0710,8],['Helston',50.1010,-5.2750,8],
    ['Cirencester',51.7180,-1.9680,8],['Stroud',51.7450,-2.2160,8],['Tewkesbury',51.9930,-2.1570,8],['Evesham',52.0920,-1.9460,8],
    ['Malvern',52.1120,-2.3250,8],['Ross-on-Wye',51.9140,-2.5840,8],['Ludlow',52.3680,-2.7180,8],['Bridgnorth',52.5350,-2.4200,8],
    ['Telford',52.6780,-2.4450,7],['Oswestry',52.8570,-3.0550,8],['Welshpool',52.6600,-3.1470,8],['Newtown',52.5150,-3.3140,8],
    ['Macclesfield',53.2600,-2.1260,8],['Congleton',53.1630,-2.2110,8],['Northwich',53.2590,-2.5180,8],['Ellesmere Port',53.2790,-2.8970,8],
    ['Southport',53.6450,-3.0100,8],['St Helens',53.4540,-2.7360,8],['Wigan',53.5450,-2.6310,8],['Burnley',53.7890,-2.2480,8],
    ['Blackburn',53.7480,-2.4850,7],['Accrington',53.7540,-2.3640,8],['Rochdale',53.6100,-2.1570,8],['Oldham',53.5410,-2.1180,8],
    ['Bury',53.5930,-2.2980,8],['Ashton',53.4900,-2.1000,8],['Altrincham',53.3840,-2.3490,8],['Sale',53.4250,-2.3240,8],
    ['Chester-le-Street',54.8540,-1.5740,8],['Bishop Auckland',54.6570,-1.6770,8],['Consett',54.8510,-1.8310,8],['Morpeth',55.1680,-1.6880,8],
    ['Ashington',55.1810,-1.5690,8],['Blyth',55.1270,-1.5080,8],['Whitley Bay',55.0460,-1.4440,8],['South Shields',54.9950,-1.4300,8],
    ['Gateshead',54.9550,-1.6030,8],['Washington',54.9000,-1.5200,8],['Dundalk',54.0040,-6.4050,8],['Drogheda',53.7180,-6.3480,8],
    ['Bray',53.2020,-6.1110,8],['Kilkenny',52.6540,-7.2520,8],['Waterford',52.2593,-7.1100,7],['Limerick',52.6630,-8.6300,6],
    ['Sligo',54.2700,-8.4710,8],['Letterkenny',54.9540,-7.7340,8],['Coleraine',55.1330,-6.6680,8],['Larne',54.8500,-5.8110,8],
    ['Bangor NI',54.6610,-5.6650,8],['Lisburn',54.5160,-6.0580,8],['Newry',54.1760,-6.3490,8],['Armagh',54.3480,-6.6560,8],
    ['Omagh',54.5980,-7.3100,8],['Enniskillen',54.3440,-7.6380,8],['Calais',50.9513,1.8587,7],['Lille',50.6292,3.0573,6],
    ['Rouen',49.4431,1.0993,7],['Le Havre',49.4944,0.1079,6],['Cherbourg',49.6338,-1.6222,7],['Caen',49.1829,-0.3707,7],
    ['Brest',48.3905,-4.4860,6],['Rennes',48.1173,-1.6778,6],['Saint-Malo',48.6493,-2.0257,8],['Dieppe',49.9220,1.0770,8],
    ['Rotterdam',51.9225,4.4792,6],['The Hague',52.0705,4.3007,7],['Antwerp',51.2194,4.4025,6],['Ghent',51.0543,3.7174,7],
    ['Ostend',51.2300,2.9120,8],['Bruges',51.2093,3.2247,7],['Luxembourg',49.6116,6.1319,7],['Cologne',50.9375,6.9603,6]
  ];
  function placeBoxes(map) {
    const z = map.getZoom(), fs = z < 6 ? 8 : z < 7.5 ? 10 : 12, out = [];
    for (const [n, lat, lon, minZ] of PLACES) {
      if (z + 0.15 < minZ) continue;
      const pt = map.latLngToContainerPoint([lat, lon]);
      const w = Math.max(22, n.length * fs * 0.50 + 6), h = fs + 5;
      out.push({ left: pt.x - w / 2, right: pt.x + w / 2, top: pt.y - h * 0.4, bottom: pt.y + h * 0.6, n });
    }
    return out;
  }
  const boxHit = (x, y, hw, hh, b) => !(x - hw > b.right || x + hw < b.left || y - hh > b.bottom || y + hh < b.top);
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
        const c = rampRGB(st, val); img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = maskFine ? Math.round(255 * feather(i, j, W, H, 7)) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  }
  function redrawField() {
    const S = state; if (!S || !S.map || !S.grid || S.tab !== 'wind') return;
    const L = window.L, map = S.map, k = S.wk;
    const gb = L.latLngBounds([[WG.LA0, WG.LO0], [WG.LA1, WG.LO1]]);
    const op = heatOp(map.getZoom()), heatOpts = { opacity: op, className: 'lw-heat', interactive: false, pane: 'lw-heat' };
    const u1 = S.mode === 'rain' ? rainImage(S.grid, k, true) : fieldImage(S.grid, k, S.mode, true);
    if (!S.heat) S.heat = L.imageOverlay(u1, gb, heatOpts);
    else { S.heat.setUrl(u1); S.heat.setOpacity(op); }
    if (!map.hasLayer(S.heat)) S.heat.addTo(map);
    if (S.fine) {
      const f = S.fine, fb = L.latLngBounds([[f.LA0, f.LO0], [f.LA1, f.LO1]]), u2 = S.mode === 'rain' ? rainImage(f, k, false) : fieldImage(f, k, S.mode, false);
      if (!S.heatF) S.heatF = L.imageOverlay(u2, fb, Object.assign({}, heatOpts, { className: 'lw-heat lw-heat-f' }));
      else { S.heatF.setUrl(u2); S.heatF.setBounds(fb); S.heatF.setOpacity(op); }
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
    const pins = [map.latLngToContainerPoint([AF().lat, AF().lon])];
    const boxes = [...document.querySelectorAll('#lw-wbadge:not([hidden]), #lw-map .leaflet-control-zoom, #lw-map .lw-pin-t, #lw-map .leaflet-control-attribution, #lw-map .leaflet-popup')].map(el => el.getBoundingClientRect());
    const towns = placeBoxes(map);
    const half0 = S.mode === 'pres' ? 32 : 24, hh = 11;
    const blocked = (x, y, hw) => x < hw + 2 || y < 12 || x > sz.x - hw - 2 || y > sz.y - 14 ||
      pins.some(p => Math.hypot(p.x - x, p.y - y) < 52) ||
      boxes.some(bb => !(x + mr.left - hw > bb.right + 3 || x + mr.left + hw < bb.left - 3 || y + mr.top - hh > bb.bottom + 3 || y + mr.top + hh < bb.top - 3)) ||
      towns.some(b => boxHit(x, y, hw, hh, b));
    const taken = [];
    const add = (lat, lon, p) => {
      if (S.mode === 'pres' && p.msl == null) return;
      if (S.mode === 'rain' && (p.pr == null || p.pr < 0.1)) return; // dry spots get no number
      if (S.mode !== 'pres' && S.mode !== 'rain' && p.spd == null) return;
      const uk = z < 6;
      let txt, raw, iw;
      if (S.mode === 'tmp') { const n = Math.round(p.tmp); txt = `${n < 0 ? '−' : ''}${Math.abs(n)}°C`; raw = p.tmp; iw = uk ? 36 : 46; }
      else if (S.mode === 'pres') { txt = `${Math.round(p.msl)} hPa`; raw = p.msl; iw = uk ? 50 : 64; }
      else if (S.mode === 'rain') { txt = `${p.pr < 9.95 ? p.pr.toFixed(1) : Math.round(p.pr)} mm`; raw = p.pr; iw = uk ? 46 : 50; }
      else { txt = `${Math.round(p.spd)} kt`; raw = p.spd; iw = uk ? 36 : 46; }
      const hw = iw / 2, origin = map.latLngToContainerPoint([lat, lon]);
      const offs = [[0,0],[0,-16],[0,16],[20,0],[-20,0],[18,-14],[-18,-14],[18,14],[-18,14],
                    [0,-28],[0,28],[32,0],[-32,0],[26,-22],[-26,-22],[26,22],[-26,22]];
      let at = null;
      for (const [dx, dy] of offs) {
        const x = origin.x + dx, y = origin.y + dy;
        if (blocked(x, y, hw) || taken.some(t => Math.hypot(t.x - x, t.y - y) < hw + t.hw + 4)) continue;
        at = [x, y]; break;
      }
      if (!at) return;
      taken.push({ x: at[0], y: at[1], hw });
      const ll = map.containerPointToLatLng(at);
      ms.push(L.marker(ll, { interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({
        className: 'lw-kt' + (uk ? ' lw-kt-sm' : ''), iconSize: [iw, uk ? 16 : 20], iconAnchor: [iw / 2, uk ? 8 : 10],
        html: `<span data-v="${raw}" data-dir="${p.from || ''}" data-lat="${lat}" data-lon="${lon}" data-src="${S.fine ? 'fine' : 'coarse'}">${txt}</span>`
      }) }));
    };
    const gap = z < 6 ? (S.mode === 'pres' ? 140 : 130) : (S.mode === 'pres' ? 92 : 80);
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
  /* Windy-style wind lines (v39): thousands of particles drift with the wind; each frame the canvas fades a little and
   * every particle adds a short straight piece, so each one leaves a smooth white streak with a fading tail.
   * All pieces are drawn as one path with flat ends, so there are no bright dots where pieces join (the old "beads").
   * Speed on screen grows with wind speed, so strong winds give long, fast streaks and light winds short, slow ones. */
  function startLines() {
    const S = state; if (!S || !S.map || S.tab !== 'wind' || S.mode !== 'wind') return;
    const cv = document.getElementById('lw-wind'); if (!cv) return;
    const map = S.map, L = window.L;
    const pane = map.getPane('lw-flow');
    if (pane && cv.parentElement !== pane) pane.appendChild(cv);
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const sz = map.getSize(), W = sz.x, H = sz.y, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
    cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.display = 'block';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    const nPart = Math.max(300, Math.min(1400, Math.round(W * H / 260)));
    const rand = () => [Math.random() * W, Math.random() * H, 40 + Math.floor(Math.random() * 90)];
    S.parts = Array.from({ length: nPart }, rand);
    const step = () => {
      if (!state || S.tab !== 'wind' || S.mode !== 'wind' || !S.grid) { S.raf = 0; return; }
      const k = S.wk, z = map.getZoom();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.93)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      const px = 0.045 * Math.pow(2, Math.min(z, 8) - 5); // pixels per knot, each frame, at 15 kt
      ctx.beginPath();
      for (const p of S.parts) {
        const ll = map.containerPointToLatLng([p[0], p[1]]);
        const w = fieldAny(k, ll.lat, ll.lng);
        if (!w || w.spd == null || p[2]-- <= 0) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; continue; }
        const a = w.from * Math.PI / 180;
        const u = -w.spd * Math.sin(a), v = -w.spd * Math.cos(a); // where the air is going, east and north
        // Like Windy: calm air barely drifts, strong wind races. Screen speed = px x 15 x (speed / 15 kt) ^ 1.35, so
        // 3 kt moves about a ninth as fast as 15 kt and 40 kt about 3.8 times as fast. No minimum speed.
        const sp = w.spd > 0 ? 15 * Math.pow(w.spd / 15, 1.35) / w.spd : 0;
        const nx = p[0] + u * px * sp, ny = p[1] - v * px * sp;
        ctx.moveTo(p[0], p[1]); ctx.lineTo(nx, ny);
        p[0] = nx; p[1] = ny;
        if (nx < -4 || ny < -4 || nx > W + 4 || ny > H + 4) { const n = rand(); p[0] = n[0]; p[1] = n[1]; p[2] = n[2]; }
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = z < 6 ? 1.1 : 1.35;
      ctx.stroke();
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
    const pins = [map.latLngToContainerPoint([AF().lat, AF().lon])];
    const boxes = [...document.querySelectorAll('#lw-wbadge:not([hidden]), #lw-map .leaflet-control-zoom, #lw-map .lw-pin-t, #lw-map .leaflet-control-attribution, #lw-map .leaflet-popup, #lw-map .lw-kt')].map(el => el.getBoundingClientRect());
    const towns = placeBoxes(map);
    const z = map.getZoom(), maxLab = z < 6 ? 1 : z < 7.5 ? 2 : 3, minGap = z < 6 ? 100 : 78;
    const free = (x, y) => x > 34 && y > 16 && x < sz.x - 34 && y < sz.y - 16 &&
      !pins.some(p => Math.hypot(p.x - x, p.y - y) < 52) &&
      !taken.some(p => Math.hypot(p.x - x, p.y - y) < minGap) &&
      !towns.some(b => boxHit(x, y, 28, 9, b)) &&
      !boxes.some(bb => !(x + mr.left - 30 > bb.right + 4 || x + mr.left + 30 < bb.left - 4 || y + mr.top - 9 > bb.bottom + 3 || y + mr.top + 9 < bb.top - 3));
    lines.forEach(({ level, segs }) => {
      segs.forEach(seg => {
        layers.push(L.polyline(seg, { color: '#fff', weight: 3.6, opacity: 0.9, interactive: false, pane: 'lw-iso' }));
        layers.push(L.polyline(seg, { color: '#0f172a', weight: 1.7, opacity: 0.92, interactive: false, pane: 'lw-iso' }));
      });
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
      const d = await getJSON(`${OM}?latitude=${BOOKER.lat}&longitude=${BOOKER.lon}&hourly=wind_speed_10m&models=ukmo_uk_deterministic_2km&forecast_days=5&timezone=Europe%2FLondon`);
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
    if (S.mode === 'rain') return short ? 'Rain, mm per hour' : 'rain, showers and snow (as water) in the hour up to this time, millimetres per hour (mm/h)';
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
    if (S.mode === 'rain') return `<div class="lw-wlegend-h"><b>Rain</b> in each hour, millimetres per hour (mm/h)</div>
      <i class="lw-rain-scale" style="background:${rainScaleCSS()}"></i>
      <div class="lw-wticks">${RTICKS.filter(v => v !== 16).map(v => `<span style="left:${rainPos(v).toFixed(1)}%">${v}${v === 32 ? '+' : ''}</span>`).join('')}</div>
      <div class="lw-wlegend-h lw-snowkey"><i style="background:rgb(${SNOW_RGB.join(',')})"></i> Pale violet: falling as snow</div>`;
    if (S.mode === 'tmp') return `<div class="lw-wlegend-h"><b>Temperature</b> ${lvlOf(S.lvl).p ? 'at the chosen height' : 'at 2 metres'}, degrees Celsius (°C)</div>
      <i class="lw-temp-scale"></i>
      <div class="lw-wticks"><span style="left:0%">−20 °C</span><span style="left:20%">−10</span><span style="left:40%">0</span><span style="left:60%">10</span><span style="left:80%">20</span><span style="left:100%">30 °C</span></div>`;
    return `<div class="lw-wlegend-h"><b>Wind speed</b> ${hl}, knots (kt)</div>
      <i class="lw-wind-scale" style="background:${windScaleCSS()}"></i>
      <div class="lw-wticks">${[0, 10, 20, 30, 40, 50].map(v => `<span style="left:${(v / WMAX * 100).toFixed(1)}%">${v}${v ? '' : ' kt'}</span>`).join('')}<span style="left:100%">${WMAX}+ kt</span></div>`;
  }
  function noteText() {
    const S = state, under = lvlOf(S.lvl).p ? ' Blank areas: the ground there is higher than this height.' : '';
    if (S.mode === 'rain') return 'Met Office model forecast of rain, showers and snow (melted, as water) falling in the hour up to the time shown, in millimetres per hour (mm/h). This is a forecast, not rain radar. No colour means less than 0.1 mm/h. Rough guide: under 1 mm/h is light, 1 to 4 mm/h moderate, over 4 mm/h heavy. On the whole-UK view the colours are smoothed between forecast points about 100 kilometres (km) apart, so a small shower between them may not show; zoom in for closer points. Numbers show millimetres (mm) of rain in that hour, at the exact spot under each number; dry spots have no number. Tap anywhere for that spot\'s forecast.';
    if (S.mode === 'pres') return 'Colours and lines show air pressure at mean sea level, in hectopascals (hPa). Lines are drawn every 4 hPa. H and L appear only where a high or a low stands out clearly. Zoom in for more numbers. Tap anywhere for that spot\'s pressure and its winds and temperatures at height.';
    return S.mode === 'tmp'
      ? `Numbers are degrees Celsius (°C): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot's forecast and its winds and temperatures at height.${under}`
      : `Moving white lines show the wind flowing: faster lines mean stronger wind. Colours show wind speed. Numbers are knots (kt): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot's forecast and its winds and temperatures at height.${under}`;
  }
  function refreshWindText() {
    const S = state; if (!S || !S.grid) return;
    const g = S.grid, k = S.wk, t = new Date(g.times[k]);
    const el = document.getElementById('lw-wind-time');
    if (el) el.innerHTML = `<b>${esc(ukDay(t))}, ${esc(ukTime(t))} UK time</b> · ${heightText(k)} · forecast, ${modelAt(g.times[k])}${stepNote(g.times[k])}`;
    const lg = document.getElementById('lw-wlegend'); if (lg) lg.innerHTML = legendHTML();
    const nt = document.getElementById('lw-wnote'); if (nt) nt.textContent = noteText();
    document.querySelectorAll('[data-lw-lvl]').forEach(b => { const on = b.dataset.lwLvl === S.lvl; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const hts = document.querySelector('.lw-hts'); if (hts) hts.hidden = sfcOnly(S.mode);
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
  const ALOFT_VARS = ['wind_speed_10m', 'wind_direction_10m', 'temperature_2m', 'relative_humidity_2m', 'cloud_cover', 'precipitation', 'snowfall', 'freezing_level_height', 'pressure_msl']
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
    const pr = h.precipitation ? h.precipitation[k] : null, sn = h.snowfall ? h.snowfall[k] : null;
    if (S.mode === 'rain') body = pr == null ? '<b>No rain forecast for this spot.</b>' : `<b>Rain in the hour up to ${esc(ukTime(new Date(ms)))}:</b><br><b>${pr < 0.1 ? 'none (under 0.1 millimetres (mm))' : `${pr.toFixed(1)} millimetres (mm)`}</b>${sn != null && sn > 0 ? `<br>Of which snow: <b>${sn.toFixed(1)} centimetres (cm)</b> of snowfall` : ''}`;
    else if (S.mode === 'pres') body = msl != null ? `<b>Pressure at mean sea level:</b><br><b>${Math.round(msl)} hPa</b>` : '<b>No pressure forecast for this spot.</b>';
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
    const hts = document.querySelector('.lw-hts'); if (hts) hts.hidden = sfcOnly(m);
    if (sfcOnly(m) && S.lvl !== 'sfc') {
      S.preLvl = S.lvl;
      setLevel('sfc');
      return;
    }
    if (sfcOnly(was) && !sfcOnly(m) && S.preLvl && S.preLvl !== 'sfc') {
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
    S.wtimer = setInterval(() => { if (!state || !state.grid) return; const n = S.wk + 1; if (n >= S.grid.times.length) stopWindPlay(); else showWindStep(n); }, 600);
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
    const L = window.L, map = S.map;
    if (on && !S.coast && window.LW_COAST) {
      if (!map.getPane('lw-coast')) { map.createPane('lw-coast'); map.getPane('lw-coast').style.zIndex = 445; map.getPane('lw-coast').style.pointerEvents = 'none'; }
      const rings = window.LW_COAST.map(l => l.map(([x, y]) => [y, x]));
      const halo = L.polyline(rings, { color: '#f8fafc', weight: 3.4, opacity: 0.95, interactive: false, pane: 'lw-coast' });
      const line = L.polyline(rings, { color: '#0f172a', weight: 1.7, opacity: 1, interactive: false, pane: 'lw-coast' });
      S.coast = L.layerGroup([halo, line]);
    }
    if (!S.coast) return;
    if (on && !map.hasLayer(S.coast)) S.coast.addTo(map);
    if (!on && map.hasLayer(S.coast)) map.removeLayer(S.coast);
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

  /* ---- winds and temperatures at height for the chosen airfield (5 days tab) ---- */
  async function loadAfAloft(force) {
    const S = state; if (!S) return;
    const body = document.getElementById('lw-aloft-body'); if (!body) return;
    const a = AF();
    if (force) aloftCache.delete(`${a.lat.toFixed(3)},${a.lon.toFixed(3)}`);
    try {
      const [o] = await Promise.all([loadAloft(a.lat, a.lon), loadUkvEnd()]);
      if (!state || AF().icao !== a.icao) return;
      S.bAloft = o;
      const sel = document.getElementById('lw-aloft-time'), now = Date.now();
      let k0 = 0; o.ms.forEach((t, k) => { if (t <= now) k0 = k; });
      await loadHourlyEnd();
      sel.innerHTML = o.ms.map((t, k) => k < k0 || !frameOk(t) ? '' : `<option value="${t}">${esc(ukDay(new Date(t)))}, ${esc(ukTime(new Date(t)))} UK time</option>`).join('');
      sel.value = String(o.ms[k0 + 1 < o.ms.length && o.ms[k0 + 1] - now < now - o.ms[k0] ? k0 + 1 : k0]);
      if (!sel.value && sel.options.length) sel.selectedIndex = 0;
      renderAfAloft();
    } catch (e) {
      if (state && AF().icao === a.icao) body.innerHTML = '<p class="lw-err">Couldn\'t load winds and temperatures at height. Check your connection and tap Refresh.</p>';
    }
  }
  function renderAfAloft() {
    const S = state; if (!S || !S.bAloft) return;
    const ms = +document.getElementById('lw-aloft-time').value;
    document.getElementById('lw-aloft-body').innerHTML = aloftHTML(S.bAloft, ms);
  }

  /* ---------- conditions at the chosen airfield ---------- */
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
    const a = AF(), nm = afShort(a);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${a.lat}&longitude=${a.lon}&current=temperature_2m,dew_point_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,cloud_cover_low,cloud_base,visibility,weather_code&models=ukmo_seamless&wind_speed_unit=kn&timezone=Europe%2FLondon`;
    try {
      const d = await getJSON(url);
      if (!state || !S.alive || AF().icao !== a.icao) return;
      const c = d.current || {};
      const when = c.time ? new Date(Date.parse(c.time + ':00Z') - (d.utc_offset_seconds || 0) * 1000) : null;
      const cb = c.cloud_base, NA = 'Check with airfield';
      const tile = (k, big, sub, cls) => `<div class="lw-tile${cls ? ' ' + cls : ''}"><div class="lw-tile-k">${k}</div><div class="lw-tile-v">${big}</div>${sub ? `<div class="lw-tile-s">${sub}</div>` : ''}</div>`;
      const windBig = c.wind_speed_10m != null ? `<span class="lw-windarrow" style="transform:rotate(${(c.wind_direction_10m + 180) % 360}deg)" aria-hidden="true">↑</span> ${Math.round(c.wind_speed_10m)} <span class="lw-u">kt</span>` : '–';
      const windSub = c.wind_speed_10m != null ? `From ${p3(c.wind_direction_10m)}° (${compass(c.wind_direction_10m).replace('north','N').replace('south','S').replace('east','E').replace('west','W').replace(/-/g,'')})${c.wind_gusts_10m != null ? `<br>Gusts ${Math.round(c.wind_gusts_10m)} kt` : ''}` : NA;
      { const sb = document.getElementById('lw-now-sub'); if (sb) sb.textContent = c.wind_speed_10m != null ? `${Math.round(c.wind_speed_10m)} kt ${P16[Math.round(((c.wind_direction_10m % 360) + 360) % 360 / 22.5) % 16]}${c.visibility != null ? ' · ' + visText(c.visibility).replace(' or more', '+') : ''}` : 'Conditions loaded'; }
      body.innerHTML = `
        <p class="lw-asof">${when ? `Forecast for <b>${esc(ukTime(when))} UK time</b> · ${esc(ukDay(when))}` : 'Forecast'} · model, not measured</p>
        <div class="lw-tiles">
          ${tile('Wind', windBig, windSub)}
          ${tile('Visibility', c.visibility != null ? esc(visText(c.visibility).replace(' or more', '+')) : '–', cb != null ? `Cloud base ~${ftRound(cb * 3.28084).toLocaleString('en-GB')} ft` : 'Cloud base: ' + NA)}
          ${tile('Temperature', c.temperature_2m != null ? c.temperature_2m.toFixed(1) + '°C' : '–', c.dew_point_2m != null ? `Dew point ${c.dew_point_2m.toFixed(1)}°C` : '')}
          ${tile('Pressure', c.pressure_msl != null ? `${Math.round(c.pressure_msl)} <span class="lw-u">hPa</span>` : '–', 'Near QNH, sea level')}
        </div>
        <div class="lw-sky"><b>Sky:</b> ${esc(WMO[c.weather_code] || NA)}${c.cloud_cover != null ? ` · ${Math.round(c.cloud_cover)}% cloud` : ''}</div>`;
    } catch (e) {
      if (!state || AF().icao !== a.icao) return;
      body.innerHTML = `<p class="lw-err">Couldn't load current conditions. Check your connection and tap Refresh.</p>`;
    }
    loadMetar(force);
  }
  function applyAcc() {
    const S = state; if (!S) return;
    const cur = S.acc == null ? 'now' : S.acc;
    document.querySelectorAll('.lw-acc').forEach(el => {
      const on = el.dataset.acc === cur; el.classList.toggle('open', on);
      const h = el.querySelector('.lw-acc-h'); if (h) h.setAttribute('aria-expanded', String(on));
    });
  }
  function bindAcc() {
    const root = document.querySelector('.lw'); if (!root || root.dataset.accBound) return; root.dataset.accBound = '1';
    const tog = h => { const S = state; if (!S) return; const id = h.dataset.acc; S.acc = (S.acc == null ? 'now' : S.acc) === id ? '' : id; applyAcc(); };
    root.addEventListener('click', e => { const h = e.target.closest('.lw-acc-h'); if (h && !e.target.closest('button')) tog(h); });
    root.addEventListener('keydown', e => { const h = e.target.closest && e.target.closest('.lw-acc-h'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tog(h); } });
  }
  async function loadMetar(force) {
    const S = state; if (!S) return;
    const box = document.getElementById('lw-metar-body');
    if (typeof AirfieldWeather === 'undefined' || !AirfieldWeather.station || !WA) { box.innerHTML = '<p class="lw-err">METAR (meteorological aerodrome report) is unavailable.</p>'; return; }
    const a = AF(), nm = afShort(a), seq = S.metarSeq = (S.metarSeq || 0) + 1;
    let r = null; try { r = await WA.metarFor(a, force); } catch (_) {}
    if (!state || S.metarSeq !== seq) return;
    if (!r) { box.innerHTML = `<p class="lw-err">Couldn't load a METAR (meteorological aerodrome report) for or near ${esc(nm)} (${esc(a.icao)}) right now. Check your connection and tap Refresh.</p>`; return; }
    const sub = r.own ? `Measured at ${esc(nm)} (${esc(a.icao)})` : `Nearest reporting airport: ${esc(r.name)} (${esc(r.icao)}), ${Math.round(r.nm)} NM ${esc(compass(r.brg))}`;
    box.innerHTML = AirfieldWeather.metarCardClean(r.s, { sub, banner: (theme, icon, t, st, ex, ids, acc, pill) => banner(theme, icon, t, st, ex, ids, acc, pill), near: !r.own, name: nm }) +
      AirfieldWeather.tafCardClean(r.s, { banner: (theme, icon, t, st, ex, ids, acc, pill) => banner(theme, icon, t, st, ex, ids, acc, pill), place: r.own ? esc(nm) : `${esc(r.name)} (${esc(r.icao)})` });
    applyAcc();
  }

  /* ---------- 5-day forecast for the chosen airfield (v2, 27 Nov 2026; any airfield from v44) ----------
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
    const a = AF();
    if (S.fc && S.fc.icao === a.icao && !force) return renderForecast();
    box.innerHTML = '<p class="lw-note">Loading the 5-day forecast…</p>';
    const base = `https://api.open-meteo.com/v1/forecast?latitude=${a.lat}&longitude=${a.lon}&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=5`;
    try {
      const [uk, bm] = await Promise.all([
        getJSON(`${base}&models=ukmo_seamless&hourly=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,cloud_cover_low,cloud_base,visibility&daily=weather_code,temperature_2m_max,temperature_2m_min`),
        getJSON(`${base}&hourly=precipitation_probability&daily=precipitation_probability_max`),
        loadUkvEnd()
      ]);
      if (!state || !S.alive || AF().icao !== a.icao) return;
      S.fc = { icao: a.icao, uk, bm }; renderForecast();
    } catch (e) {
      if (!state || AF().icao !== a.icao) return;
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

  window.LiveWeatherUI = { view, mount, unmount, _t: { bindPicker, pickerHtml } };
})();
