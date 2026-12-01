/* Live NOTAMs page (v44, 1 Dec 2026).
 * Data: data/uk-notams.json, built from the official UK National Air Traffic Services (NATS)
 * public Pre-flight Information Bulletin (PIB) by server/fetch-notams.mjs (updated about once an hour).
 * Map: Leaflet 1.9.4 (bundled), Esri dark grey canvas — the same base as Live weather.
 * Positions for the airfield search: official UK AIP aerodrome reference points in AIRFIELD_DETAIL
 * where the app has them; otherwise OurAirports (public domain) in data/uk-aerodrome-coords.js.
 * Not for navigation. Confirm official Notices to Airmen (NOTAMs) on NATS AIS or SkyDemon before flight. */
(function () {
  'use strict';

  const BOOKER = { id: 'egtb', icao: 'EGTB', name: 'Wycombe Air Park (Booker)', lat: 51.61167, lon: -0.80833 };
  const UK_FIT = [[49.8, -8.6], [60.9, 1.9]];
  const WIDE_NM = 100;
  const FIR_NAME = { EGTT: 'London Flight Information Region (EGTT)', EGPX: 'Scottish Flight Information Region (EGPX)', EGGX: 'Shanwick Oceanic Flight Information Region (EGGX)', EGXX: 'United Kingdom (more than one flight information region)' };
  const CAT_LABEL = { danger: 'Danger area', restricted: 'Restricted area', warning: 'Warning', obstacle: 'Obstacle', aerodrome: 'Aerodrome', airspace: 'Airspace', other: 'Other' };
  const CAT_FILTER = {
    all: null,
    restricted: new Set(['danger', 'restricted']),
    aerodrome: new Set(['aerodrome']),
    warnings: new Set(['warning']),
    obstacles: new Set(['obstacle'])
  };

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function ukParts(iso, tz) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const day = d.toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const tm = d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
    return { day, tm };
  }
  function ukWhen(iso) {
    if (!iso) return '';
    const uk = ukParts(iso, 'Europe/London');
    const utc = ukParts(iso, 'UTC');
    if (!uk || !utc) return '';
    return `${uk.day}, ${uk.tm} UK time (${utc.tm} UTC)`;
  }
  function formatLimit(s) {
    const t = String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!t) return '';
    if (t === 'SFC' || t === 'GND' || t === 'GROUND' || t === 'SURFACE') return 'Surface';
    if (t === 'UNL' || t === 'UNLIM' || t === 'UNLIMITED') return 'Unlimited';
    const fl = t.match(/^FL\s*0*(\d+)$/);
    if (fl) return 'Flight level ' + fl[1];
    const m = t.match(/^(\d+)\s*FT(?:\s+(AMSL|AGL|ALT))?$/);
    if (m) {
      const n = Number(m[1]).toLocaleString('en-GB');
      if (m[2] === 'AGL') return n + ' feet above ground level (AGL)';
      if (m[2] === 'ALT') return n + ' feet altitude';
      if (m[2] === 'AMSL') return n + ' feet above mean sea level (AMSL)';
      return n + ' feet';
    }
    return String(s || '').trim();
  }
  function heightLine(lower, upper) {
    const a = formatLimit(lower), b = formatLimit(upper);
    if (a && b) return a + ' to ' + b;
    if (b) return 'Up to ' + b;
    if (a) return 'From ' + a;
    return '';
  }
  function nmBetween(aLat, aLon, bLat, bLon) {
    const R = 3440.065, toR = x => x * Math.PI / 180;
    const p1 = toR(aLat), p2 = toR(bLat), dlat = p2 - p1, dlon = toR(bLon - aLon);
    const x = Math.sin(dlat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dlon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function isClosed(n) {
    if (/LC$/.test(n.qCode || '')) return true;
    const t = (n.title || '');
    return /\bclosed$/i.test(t) || /^(AD )?CLSD$/i.test(t.trim());
  }
  function isLimitedClose(n) {
    return /\bAD CLSD\b/i.test(n.text || '') || /\blimited$/i.test(n.title || '');
  }
  function badgeOf(n) {
    if (n.category === 'danger' || n.category === 'restricted' || isClosed(n) || isLimitedClose(n)) return 'red';
    if (n.category === 'warning') return 'amber';
    return 'info';
  }
  function badgeLabel(n) {
    if (isClosed(n)) return 'Red · Closed';
    if (n.category === 'danger') return 'Red · Danger';
    if (n.category === 'restricted') return 'Red · Restricted';
    if (isLimitedClose(n)) return 'Red · Limited';
    if (n.category === 'warning') return 'Amber · Warning';
    return 'Info · ' + (CAT_LABEL[n.category] || 'Notice');
  }
  function colourOf(badge) {
    return badge === 'red' ? '#ef4444' : badge === 'amber' ? '#f59e0b' : '#60a5fa';
  }

  let state = null;
  let leafletP = null;
  let coastP = null;

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletP) return leafletP;
    leafletP = new Promise((res, rej) => {
      if (!document.getElementById('leaflet-css')) {
        const l = document.createElement('link'); l.id = 'leaflet-css'; l.rel = 'stylesheet'; l.href = 'js/vendor/leaflet/leaflet.css';
        document.head.appendChild(l);
      }
      const s = document.createElement('script'); s.src = 'js/vendor/leaflet/leaflet.js';
      s.onload = () => res(window.L);
      s.onerror = () => { leafletP = null; rej(new Error('Leaflet failed to load')); };
      document.head.appendChild(s);
    });
    return leafletP;
  }
  function loadCoast() {
    if (window.LW_COAST) return Promise.resolve(window.LW_COAST);
    if (coastP) return coastP;
    coastP = new Promise(res => {
      const sc = document.createElement('script'); sc.src = 'js/vendor/coast-uk.js';
      sc.onload = () => res(window.LW_COAST || null);
      sc.onerror = () => { coastP = null; res(null); };
      document.head.appendChild(sc);
    });
    return coastP;
  }

  function airfieldIndex(data) {
    const coords = (typeof UK_AERODROME_COORDS !== 'undefined' && UK_AERODROME_COORDS) ? UK_AERODROME_COORDS : {};
    const detail = (typeof AIRFIELD_DETAIL !== 'undefined' && AIRFIELD_DETAIL) ? AIRFIELD_DETAIL : {};
    const seed = (typeof AIRFIELDS_SEED !== 'undefined' && AIRFIELDS_SEED) ? AIRFIELDS_SEED : [];
    const byIcao = new Map();
    function put(o, rank) {
      const icao = (o.icao || '').toUpperCase();
      if (!icao && !o.name) return;
      const prev = icao ? byIcao.get(icao) : null;
      const row = {
        id: o.id || (icao ? icao.toLowerCase() : ''),
        icao,
        name: o.name || icao,
        lat: o.lat, lon: o.lon,
        inApp: !!o.inApp,
        rank
      };
      if (prev) {
        if (row.inApp || !prev.inApp) {
          if (!row.name || row.name === icao) row.name = prev.name;
          if (row.lat == null) { row.lat = prev.lat; row.lon = prev.lon; }
          byIcao.set(icao, row);
        }
      } else if (icao) byIcao.set(icao, row);
    }
    for (const a of seed) {
      const icao = (a.icao || '').toUpperCase();
      const d = icao && detail[icao];
      const c = icao && coords[icao];
      put({
        id: a.id, icao, name: a.name,
        lat: d ? d.lat : (c ? c[0] : null),
        lon: d ? d.lon : (c ? c[1] : null),
        inApp: true
      }, 0);
    }
    if (data && data.aerodromes) {
      for (const [icao, info] of Object.entries(data.aerodromes)) {
        const d = detail[icao];
        const c = coords[icao];
        put({
          icao, name: (info && info.name) || icao,
          lat: d ? d.lat : (c ? c[0] : null),
          lon: d ? d.lon : (c ? c[1] : null)
        }, 1);
      }
    }
    for (const [icao, c] of Object.entries(coords)) {
      if (byIcao.has(icao)) continue;
      put({ icao, name: icao, lat: c[0], lon: c[1] }, 2);
    }
    // Official AIP positions always win where the app has them.
    for (const [icao, d] of Object.entries(detail)) {
      const row = byIcao.get(icao);
      if (row && d.lat != null) { row.lat = d.lat; row.lon = d.lon; if (d.name) row.name = d.name; }
    }
    const list = [...byIcao.values()].sort((a, b) => (a.inApp === b.inApp ? a.name.localeCompare(b.name) : a.inApp ? -1 : 1));
    return { list, byIcao };
  }

  function locationName(n, fields) {
    const names = [];
    for (const loc of (n.locations || [n.location])) {
      if (!loc) continue;
      if (FIR_NAME[loc]) names.push(FIR_NAME[loc]);
      else {
        const af = fields.byIcao.get(loc);
        names.push(af ? `${af.name} (${loc})` : loc);
      }
    }
    return names.filter((x, i, a) => a.indexOf(x) === i).join(', ') || 'United Kingdom';
  }

  function validityLine(n) {
    const from = n.validFrom ? ukWhen(n.validFrom) : 'time not given in the bulletin';
    let to;
    if (n.validToPerm) to = 'further notice (listed as permanent in the bulletin)';
    else if (n.validTo) to = ukWhen(n.validTo) + (n.validToEstimated ? ' (estimated)' : '');
    else to = 'time not given in the bulletin';
    return `From ${from} until ${to}`;
  }

  function view(ctx) {
    ctx.setNav('home');
    ctx.titleEl.textContent = 'NOTAMs';
    ctx.btnBack.hidden = false;
    return `<div class="nm">
      <div class="nm-mapwrap" id="nm-mapwrap">
        <div id="nm-map" class="nm-map" aria-label="UK NOTAM map"></div>
        <div id="nm-mapmsg" class="nm-mapmsg" hidden></div>
      </div>
      <div class="nm-basemap" role="group" aria-label="Map or satellite view">
        <button type="button" class="nm-base on" data-nm-base="map" aria-pressed="true">Map</button>
        <button type="button" class="nm-base" data-nm-base="sat" aria-pressed="false">Satellite</button>
      </div>
      <p class="nm-legend" id="nm-legend"><span><i class="nm-sw nm-sw-red"></i> Restricted, danger, prohibited or closed</span><span><i class="nm-sw nm-sw-amber"></i> Navigation warnings, displays and drones</span><span><i class="nm-sw nm-sw-info"></i> Obstacles and other notices</span></p>
      <div class="nm-search nm-kw-wrap">
        <label class="nm-search-lab" for="nm-kw">Search NOTAMs</label>
        <input type="search" id="nm-kw" class="nm-q" placeholder="e.g. drone, crane, closed, L5937" autocomplete="off" spellcheck="false">
        <button type="button" class="nm-kw-clear" id="nm-kw-clear" hidden aria-label="Clear NOTAM search">×</button>
      </div>
      <div class="nm-note nm-safety" role="note">
        <p>From the official National Air Traffic Services (NATS) public bulletin, updated about once an hour. <b>Confirm official NOTAMs on NATS Aeronautical Information Service (AIS) or SkyDemon before flight.</b></p>
        <p class="nm-updated" id="nm-updated">Loading the bulletin…</p>
      </div>
      <section class="nm-card nm-filters" aria-label="Filter NOTAMs">
        <label class="nm-search-lab" for="nm-q">Airfield or location</label>
        <div class="nm-search">
          <input type="search" id="nm-q" class="nm-q" placeholder="Search an airfield or ICAO code" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-controls="nm-suggest">
          <div id="nm-suggest" class="nm-suggest" hidden role="listbox"></div>
        </div>
        <p class="nm-picked" id="nm-picked" hidden></p>
        <div class="nm-row" role="group" aria-label="Distance in nautical miles (NM)">
          <button type="button" class="nm-chip on" data-nm-rad="25" aria-pressed="true" aria-label="25 nautical miles">25 NM</button>
          <button type="button" class="nm-chip" data-nm-rad="50" aria-pressed="false" aria-label="50 nautical miles">50 NM</button>
          <button type="button" class="nm-chip" data-nm-rad="all" aria-pressed="false">All UK</button>
        </div>
        <div class="nm-row" role="group" aria-label="When">
          <button type="button" class="nm-chip on" data-nm-when="now" aria-pressed="true">Active now</button>
          <button type="button" class="nm-chip" data-nm-when="today" aria-pressed="false">Today</button>
          <button type="button" class="nm-chip" data-nm-when="week" aria-pressed="false">Next 7 days</button>
        </div>
        <div class="nm-row" role="group" aria-label="Category">
          <button type="button" class="nm-chip on" data-nm-cat="all" aria-pressed="true">All</button>
          <button type="button" class="nm-chip" data-nm-cat="restricted" aria-pressed="false">Restricted &amp; Danger</button>
          <button type="button" class="nm-chip" data-nm-cat="aerodrome" aria-pressed="false">Aerodrome</button>
          <button type="button" class="nm-chip" data-nm-cat="warnings" aria-pressed="false">Warnings</button>
          <button type="button" class="nm-chip" data-nm-cat="obstacles" aria-pressed="false">Obstacles</button>
        </div>
      </section>
      <p class="nm-count" id="nm-count"></p>
      <div id="nm-list" class="nm-list"></div>
      <p class="lw-attr">Notices to Airmen (NOTAMs): UK National Air Traffic Services (NATS) public Pre-flight Information Bulletin (PIB), © NATS. Map: Leaflet · Map view © OpenStreetMap contributors. Satellite view: imagery © Esri, Maxar, Earthstar Geographics and the GIS user community; place names © Esri. Airfield positions for the distance search: UK Aeronautical Information Publication (AIP) aerodrome reference points where the app already has them; otherwise OurAirports (public domain). Not for navigation.</p>
    </div>`;
  }

  function ukMidnightUtc(ms) {
    // Find the UTC instant of the most recent 00:00 in Europe/London.
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    // Walk back from ms to the last UK midnight by formatting and parsing with an offset guess, then correct.
    const parts = fmt.formatToParts(new Date(ms)).reduce((o, p) => (o[p.type] = p.value, o), {});
    const hour = Number(parts.hour === '24' ? 0 : parts.hour);
    const min = Number(parts.minute);
    const sec = Number(parts.second);
    const sinceMidnightUk = ((hour * 60 + min) * 60 + sec) * 1000;
    return ms - sinceMidnightUk;
  }

  function overlapsWindow(n, when, now) {
    const from = n.validFrom ? Date.parse(n.validFrom) : -Infinity;
    const to = n.validToPerm ? Infinity : (n.validTo ? Date.parse(n.validTo) : Infinity);
    if (when === 'now') return from <= now && to >= now;
    const mid = ukMidnightUtc(now);
    let winFrom = mid, winTo;
    if (when === 'today') winTo = mid + 24 * 3600 * 1000 - 1;
    else winTo = mid + 7 * 24 * 3600 * 1000; // next 7 days from this morning, including remainder of today
    return from <= winTo && to >= (when === 'today' ? mid : now);
  }

  function annotate(n, origin) {
    const out = { n, badge: badgeOf(n), dist: null, intersects: false, wide: (n.radiusNm || 0) >= WIDE_NM };
    if (origin && origin.lat != null && n.lat != null && n.lon != null) {
      out.dist = nmBetween(origin.lat, origin.lon, n.lat, n.lon);
      const rad = out.wide ? 0 : (n.radiusNm || 0);
      out.intersects = (out.dist - rad) <= (origin.radiusNm || 0);
    }
    return out;
  }

  const KEYWORD_SYNONYMS = {
    drone: ['drone', 'drones', 'uas', 'uav', 'unmanned'],
    drones: ['drone', 'drones', 'uas', 'uav', 'unmanned'],
    uas: ['drone', 'drones', 'uas', 'uav', 'unmanned'],
    uav: ['drone', 'drones', 'uas', 'uav', 'unmanned'],
    closed: ['closed', 'clsd'],
    clsd: ['closed', 'clsd'],
    runway: ['runway', 'runways', 'rwy', 'rwys'],
    rwy: ['runway', 'runways', 'rwy', 'rwys'],
    taxiway: ['taxiway', 'taxiways', 'twy'],
    twy: ['taxiway', 'taxiways', 'twy'],
    crane: ['crane', 'cranes']
  };

  function matchesKeyword(n, fields, q) {
    const phrase = String(q || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!phrase) return true;
    const hay = [
      n.id, n.title, n.text, n.qCode, n.category, CAT_LABEL[n.category] || '',
      locationName(n, fields), n.location, ...(n.locations || []),
      n.schedule, n.lower, n.upper
    ].join('\n').toLowerCase();
    if (hay.includes(phrase)) return true;
    const tokens = phrase.split(' ');
    return tokens.every(tok => {
      const opts = KEYWORD_SYNONYMS[tok] || [tok];
      return opts.some(o => hay.includes(o));
    });
  }

  function filtered(S) {

    const { data, origin, when, cat, now } = S;
    const allow = CAT_FILTER[cat] || null;
    const allUK = !origin || origin.radiusNm == null;
    const list = [];
    for (const n of data.notams) {
      if (allow && !allow.has(n.category)) continue;
      if (!overlapsWindow(n, when, now)) continue;
      if (!matchesKeyword(n, S.fields, S.keyword)) continue;
      const row = annotate(n, allUK ? null : origin);
      if (!allUK) {
        const icaoHit = origin.icao && (n.locations || []).includes(origin.icao);
        if (row.wide) {
          if (!icaoHit) continue; // FIR-wide / overseas notices stay in All UK, unless they name this airfield
        } else if (origin.lat != null) {
          if (!row.intersects && !icaoHit) continue;
        } else if (!icaoHit) continue;
      }
      list.push(row);
    }
    const rank = { red: 0, amber: 1, info: 2 };
    list.sort((a, b) => {
      const br = rank[a.badge] - rank[b.badge];
      if (br) return br;
      const da = a.dist == null ? 1e9 : a.dist;
      const db = b.dist == null ? 1e9 : b.dist;
      if (da !== db) return da - db;
      return (a.n.id < b.n.id ? -1 : 1);
    });
    return list;
  }

  function cardHtml(row, origin, fields, selected) {
    const n = row.n;
    const loc = locationName(n, fields);
    const dist = (row.dist != null && origin) ? `${row.dist < 10 ? row.dist.toFixed(1) : Math.round(row.dist)} nautical miles (NM) from ${esc(origin.name || origin.icao)}` : '';
    const height = heightLine(n.lower, n.upper);
    const rad = (n.radiusNm && !row.wide) ? `Radius ${n.radiusNm} nautical miles (NM)` : (row.wide ? 'Wide-area notice (not drawn to scale on the map)' : '');
    return `<article class="nm-notam nm-notam-${row.badge}${selected ? ' on' : ''}" id="nm-card-${esc(n.id)}" data-nm-id="${esc(n.id)}">
      <header class="nm-notam-h">
        <span class="nm-badge nm-badge-${row.badge}">${esc(badgeLabel(n))}</span>
        <span class="nm-id">${esc(n.id)}</span>
      </header>
      <h3 class="nm-notam-t">${esc(n.title)}</h3>
      <p class="nm-meta">${esc(loc)}${dist ? ' · ' + dist : ''}</p>
      <p class="nm-meta">${esc(validityLine(n))}</p>
      ${height ? `<p class="nm-meta">${esc(height)}</p>` : ''}
      ${rad ? `<p class="nm-meta">${esc(rad)}</p>` : ''}
      ${n.schedule ? `<p class="nm-meta">Published schedule (times in Coordinated Universal Time (UTC)): ${esc(n.schedule)}</p>` : ''}
      <pre class="nm-text">${esc(n.text)}</pre>
    </article>`;
  }

  function renderList(S) {
    const el = document.getElementById('nm-list');
    const count = document.getElementById('nm-count');
    if (!el) return;
    const rows = S.rows;
    const word = rows.length === 1 ? 'notice' : 'notices';
    let scope;
    if (!S.origin || S.origin.radiusNm == null) scope = 'across the United Kingdom';
    else if (S.origin.lat != null) scope = `within ${S.origin.radiusNm} nautical miles (NM) of ${S.origin.name} (${S.origin.icao || 'no ICAO code'})`;
    else scope = `issued for ${S.origin.name} (${S.origin.icao || 'no ICAO code'}) — this place has no published position in the app, so a distance search is not available`;
    const whenTxt = S.when === 'now' ? 'active now' : S.when === 'today' ? 'active at some point today' : 'active in the next 7 days';
    const kw = (S.keyword || '').trim();
    const matchTxt = kw ? ` matching “${kw}”` : '';
    if (count) count.textContent = `${rows.length} ${word}${matchTxt} ${whenTxt} ${scope}.`;
    if (!rows.length) {
      el.innerHTML = '<p class="nm-empty">No Notices to Airmen (NOTAMs) match these filters' + (kw ? ` for “${esc(kw)}”` : '') + '.</p>';
      return;
    }
    el.innerHTML = rows.map(r => cardHtml(r, S.origin, S.fields, S.selected === r.n.id)).join('');
    el.querySelectorAll('.nm-notam').forEach(card => {
      card.addEventListener('click', () => selectNotam(S, card.getAttribute('data-nm-id'), false));
    });
  }

  function plotMap(S) {
    const map = S.map;
    if (!map || !window.L) return;
    if (S.layer) { map.removeLayer(S.layer); S.layer = null; }
    S.shapes = new Map();
    S.halos = new Map();
    const layer = S.layer = L.layerGroup().addTo(map);
    const plot = S.rows.filter(r => r.n.lat != null && r.n.lon != null);
    for (const row of plot) {
      const n = row.n;
      const col = colourOf(row.badge);
      const selected = S.selected === n.id;
      const radM = (n.radiusNm && !row.wide) ? n.radiusNm * 1852 : 0;
      let shape, halo = null;
      if (radM > 0) {
        halo = L.circle([n.lat, n.lon], {
          radius: radM, color: '#fff', weight: selected ? 9 : 5,
          fillColor: col, fillOpacity: selected ? 0.32 : 0.12,
          opacity: 0.95, interactive: false
        }).addTo(layer);
        shape = L.circle([n.lat, n.lon], {
          radius: radM, color: col, weight: selected ? 4.5 : 2.4,
          fill: false, opacity: 1
        });
      } else {
        shape = L.circleMarker([n.lat, n.lon], {
          radius: selected ? 11 : 7, color: '#fff', weight: selected ? 4 : 3, fillColor: col, fillOpacity: 0.95
        });
      }
      shape.bindPopup(popupHtml(n, row, S.fields), { maxWidth: 250, className: 'nm-popup', autoPanPaddingTopLeft: [36, 16], autoPanPaddingBottomRight: [16, 84] });
      shape.on('click', () => selectNotam(S, n.id, true));
      shape.addTo(layer);
      S.shapes.set(n.id, shape);
      if (halo) S.halos.set(n.id, halo);
    }
    if (S.origin && S.origin.lat != null) {
      const pin = L.divIcon({ className: 'lw-pin nm-pin', html: `<span class="lw-pin-dot"></span><span class="lw-pin-t">${esc((S.origin.icao || S.origin.name || '').slice(0, 8))}</span>`, iconSize: [10, 10], iconAnchor: [5, 5] });
      L.marker([S.origin.lat, S.origin.lon], { icon: pin, keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(layer);
      if (S.origin.radiusNm) {
        // Dark + light dashed rings so the search radius stays visible on both Map and Satellite.
        L.circle([S.origin.lat, S.origin.lon], { radius: S.origin.radiusNm * 1852, color: '#0f172a', weight: 3.2, dashArray: '6 5', fill: false, interactive: false, opacity: 0.7 }).addTo(layer);
        L.circle([S.origin.lat, S.origin.lon], { radius: S.origin.radiusNm * 1852, color: '#f8fafc', weight: 1.6, dashArray: '6 5', fill: false, interactive: false, opacity: 0.95 }).addTo(layer);
      }
    }
    raiseSelected(S);
  }

  function raiseSelected(S) {
    const id = S.selected;
    if (!id) return;
    const halo = S.halos && S.halos.get(id);
    const shape = S.shapes && S.shapes.get(id);
    if (halo && halo.bringToFront) halo.bringToFront();
    if (shape && shape.bringToFront) shape.bringToFront();
    if (shape && shape.setStyle) { /* already styled as selected when plotted */ }
  }

  function ukWhenShort(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const day = d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' });
    const tm = d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
    return `${day}, ${tm} UK time`;
  }

  function popupWhen(n) {
    const from = n.validFrom ? ukWhenShort(n.validFrom) : '';
    if (n.validToPerm) return (from ? `From ${from}, ` : '') + 'until further notice';
    const to = n.validTo ? ukWhenShort(n.validTo) + (n.validToEstimated ? ' (estimated)' : '') : '';
    if (from && to) return `${from} – ${to}`;
    if (to) return 'Until ' + to;
    if (from) return 'From ' + from;
    return '';
  }

  function popupHtml(n, row, fields) {
    const loc = locationName(n, fields);
    const height = heightLine(n.lower, n.upper);
    const when = popupWhen(n);
    return `<div class="nm-pop">
      <div class="nm-pop-top"><span class="nm-badge nm-badge-${esc(row.badge)}">${esc(badgeLabel(n))}</span><span class="nm-id">${esc(n.id)}</span></div>
      <p class="nm-pop-t">${esc(n.title)}</p>
      <p>${esc(loc)}</p>
      ${when ? `<p>${esc(when)}</p>` : ''}
      ${height ? `<p>${esc(height)}</p>` : ''}
      <button type="button" class="nm-pop-go" data-nm-scroll="${esc(n.id)}">Full notice below</button>
    </div>`;
  }

  function fitMap(S) {
    const map = S.map;
    if (!map || !window.L) return;
    if (S.origin && S.origin.lat != null && S.origin.radiusNm) {
      const d = S.origin.radiusNm / 60; // 1 NM ≈ 1/60 degree of latitude
      map.fitBounds([[S.origin.lat - d * 1.15, S.origin.lon - d * 1.6], [S.origin.lat + d * 1.15, S.origin.lon + d * 1.6]], { animate: false, padding: [20, 20] });
    } else {
      map.fitBounds(UK_FIT, { animate: false, padding: [10, 10] });
    }
  }

  function zoomToNotam(S, n, shape) {
    if (!S.map || !n || n.lat == null || n.lon == null) return;
    const radM = (n.radiusNm && n.radiusNm < WIDE_NM) ? n.radiusNm * 1852 : 0;
    let maxZoom = 15;
    if (radM >= 15 * 1852) maxZoom = 11;
    else if (radM >= 8 * 1852) maxZoom = 12;
    else if (radM >= 4 * 1852) maxZoom = 13;
    else if (radM >= 2 * 1852) maxZoom = 14;
    const bounds = shape && shape.getBounds && shape.getBounds();
    if (bounds && bounds.isValid && bounds.isValid() && radM > 0) {
      S.map.fitBounds(bounds, { paddingTopLeft: [40, 20], paddingBottomRight: [24, 84], maxZoom, animate: true });
    } else {
      S.map.setView([n.lat, n.lon], Math.max(S.map.getZoom(), maxZoom), { animate: true });
    }
  }

  function showSelectedPopup(S) {
    const shape = S.shapes && S.selected && S.shapes.get(S.selected);
    if (shape && shape.openPopup) shape.openPopup();
    raiseSelected(S);
  }

  function selectNotam(S, id, fromMap) {
    S.selected = id;
    document.querySelectorAll('.nm-notam').forEach(el => el.classList.toggle('on', el.getAttribute('data-nm-id') === id));
    plotMap(S);
    const row = (S.rows || []).find(r => r.n.id === id);
    const n = row && row.n;
    const shape = S.shapes && S.shapes.get(id);
    raiseSelected(S);
    zoomToNotam(S, n, shape);
    const open = () => showSelectedPopup(S);
    if (shape) {
      if (fromMap) setTimeout(open, 50);
      else S.map.once('moveend', open), setTimeout(open, 450);
    }
    const card = document.getElementById('nm-card-' + id);
    if (fromMap && card) setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
    if (!fromMap) {
      const wrap = document.getElementById('nm-mapwrap');
      if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function setUpdated(data) {
    const el = document.getElementById('nm-updated');
    if (!el) return;
    const issued = data.pibGeneratedAt ? ukWhen(data.pibGeneratedAt) : '';
    const fetched = data.fetchedAt ? ukWhen(data.fetchedAt) : '';
    const ageH = data.pibGeneratedAt ? (Date.now() - Date.parse(data.pibGeneratedAt)) / 3600000 : 0;
    const stale = ageH > 3;
    el.innerHTML = (issued
      ? `The NATS bulletin was issued at <b>${esc(issued)}</b>.`
      : 'The issue time of the NATS bulletin is not available.')
      + (fetched ? ` This app last copied it at ${esc(fetched)}.` : '')
      + (stale ? ' <b>This copy is more than 3 hours old — treat it as out of date and confirm official NOTAMs before flight.</b>' : '');
  }

  function fitToRows(S) {
    if (!S.map || !window.L) return;
    const withPos = (S.rows || []).filter(r => r.n.lat != null && r.n.lon != null);
    if (!withPos.length) return;
    const b = L.latLngBounds(withPos.map(r => [r.n.lat, r.n.lon]));
    for (const r of withPos) {
      if (r.wide) continue;
      const d = (r.n.radiusNm || 0) / 60;
      if (d) {
        b.extend([r.n.lat - d, r.n.lon]);
        b.extend([r.n.lat + d, r.n.lon]);
        b.extend([r.n.lat, r.n.lon - d]);
        b.extend([r.n.lat, r.n.lon + d]);
      }
    }
    if (b.isValid()) S.map.fitBounds(b, { padding: [32, 32], maxZoom: 13, animate: false });
  }

  function refresh(S, { refit } = {}) {
    S.now = Date.now();
    S.rows = S.data ? filtered(S) : [];
    renderList(S);
    plotMap(S);
    if (refit) fitMap(S);
    else if ((S.keyword || '').trim()) fitToRows(S);
  }

  function paintPicked(S) {
    const el = document.getElementById('nm-picked');
    const q = document.getElementById('nm-q');
    if (!el || !S.origin) return;
    const o = S.origin;
    el.textContent = o.icao ? `${o.name} (${o.icao})` : o.name;
    if (q && document.activeElement !== q) q.value = o.icao ? `${o.name} (${o.icao})` : o.name;
  }

  function showSuggest(S, text) {
    const box = document.getElementById('nm-suggest');
    if (!box) return;
    const q = String(text || '').trim().toLowerCase();
    if (!q) { box.hidden = true; box.innerHTML = ''; return; }
    const hits = S.fields.list.filter(a => {
      return a.name.toLowerCase().includes(q) || (a.icao && a.icao.toLowerCase().includes(q));
    }).slice(0, 12);
    if (!hits.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = hits.map(a => `<button type="button" class="nm-sug" role="option" data-nm-icao="${esc(a.icao)}" data-nm-id="${esc(a.id)}">${esc(a.name)}${a.icao ? ` <span>(${esc(a.icao)})</span>` : ''}</button>`).join('');
    box.querySelectorAll('.nm-sug').forEach(btn => btn.addEventListener('click', () => {
      const icao = btn.getAttribute('data-nm-icao');
      const af = S.fields.byIcao.get((icao || '').toUpperCase()) || S.fields.list.find(x => x.id === btn.getAttribute('data-nm-id'));
      if (af) pickAirfield(S, af);
    }));
  }

  function pickAirfield(S, af) {
    const radiusNm = S.origin && S.origin.radiusNm != null ? S.origin.radiusNm : 25;
    S.origin = { ...af, radiusNm };
    S.selected = null;
    paintPicked(S);
    const box = document.getElementById('nm-suggest');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    refresh(S, { refit: true });
  }

  function bindFilters(S) {
    document.querySelectorAll('[data-nm-rad]').forEach(btn => btn.addEventListener('click', () => {
      document.querySelectorAll('[data-nm-rad]').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
      const v = btn.getAttribute('data-nm-rad');
      S.origin = { ...(S.origin || BOOKER), radiusNm: v === 'all' ? null : Number(v) };
      S.selected = null;
      refresh(S, { refit: true });
    }));
    document.querySelectorAll('[data-nm-when]').forEach(btn => btn.addEventListener('click', () => {
      document.querySelectorAll('[data-nm-when]').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
      S.when = btn.getAttribute('data-nm-when');
      S.selected = null;
      refresh(S);
    }));
    document.querySelectorAll('[data-nm-cat]').forEach(btn => btn.addEventListener('click', () => {
      document.querySelectorAll('[data-nm-cat]').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
      S.cat = btn.getAttribute('data-nm-cat');
      S.selected = null;
      refresh(S, { refit: false });
    }));
    const q = document.getElementById('nm-q');
    if (q) {
      q.addEventListener('input', () => showSuggest(S, q.value));
      q.addEventListener('focus', () => { if (q.value) showSuggest(S, q.value); });
      q.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') { const box = document.getElementById('nm-suggest'); if (box) { box.hidden = true; } }
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const first = document.querySelector('#nm-suggest .nm-sug');
          if (first) first.click();
        }
      });
    }
    const kw = document.getElementById('nm-kw');
    const kwClear = document.getElementById('nm-kw-clear');
    const syncClear = () => { if (kwClear) kwClear.hidden = !((kw && kw.value || '').trim()); };
    if (kw) {
      kw.addEventListener('input', () => {
        S.keyword = kw.value;
        S.selected = null;
        syncClear();
        refresh(S);
      });
      kw.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') { kw.value = ''; S.keyword = ''; S.selected = null; syncClear(); refresh(S); }
      });
    }
    if (kwClear) {
      kwClear.addEventListener('click', () => {
        if (kw) kw.value = '';
        S.keyword = '';
        S.selected = null;
        syncClear();
        refresh(S);
        if (kw) kw.focus();
      });
    }
    document.addEventListener('click', S._docClick = ev => {
      const search = ev.target.closest && ev.target.closest('.nm-search');
      if (!search) { const box = document.getElementById('nm-suggest'); if (box) box.hidden = true; }
    });
  }

  function applyBase(S, which) {
    const t = S.tiles;
    if (!S.map || !t) return;
    const useSat = which === 'sat';
    if (useSat) {
      if (S.map.hasLayer(t.map)) S.map.removeLayer(t.map);
      if (!S.map.hasLayer(t.sat)) t.sat.addTo(S.map);
      if (!S.map.hasLayer(t.satLabels)) t.satLabels.addTo(S.map);
    } else {
      if (S.map.hasLayer(t.sat)) S.map.removeLayer(t.sat);
      if (S.map.hasLayer(t.satLabels)) S.map.removeLayer(t.satLabels);
      if (!S.map.hasLayer(t.map)) t.map.addTo(S.map);
    }
  }

  function setBase(S, which) {
    const next = which === 'sat' ? 'sat' : 'map';
    S.base = next;
    document.querySelectorAll('[data-nm-base]').forEach(b => {
      const on = b.getAttribute('data-nm-base') === next;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    applyBase(S, next);
    // Keep the same selected notice highlighted and its popup open on both views.
    raiseSelected(S);
    if (S.selected) setTimeout(() => showSelectedPopup(S), 80);
  }

  async function mount() {

    const root = document.querySelector('.nm');
    if (!root) return;
    const S = state = {
      origin: { ...BOOKER, radiusNm: 25 },
      when: 'now', cat: 'all', keyword: '', selected: null, base: 'map', data: null, fields: airfieldIndex(null),
      map: null, layer: null, shapes: new Map(), halos: new Map(), rows: [], now: Date.now(), abort: new AbortController(),
      tiles: null
    };
    paintPicked(S);
    bindFilters(S);
    const msg = document.getElementById('nm-mapmsg');
    try {
      await loadLeaflet();
      const map = S.map = L.map('nm-map', { zoomControl: true, attributionControl: true, minZoom: 5, maxZoom: 18, zoomSnap: 0.25 })
        .setView([BOOKER.lat, BOOKER.lon], 9);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      if (!map.getPane('nm-labels')) {
        map.createPane('nm-labels');
        map.getPane('nm-labels').style.zIndex = 350;
        map.getPane('nm-labels').style.pointerEvents = 'none';
      }
      const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
      S.tiles = {
        map: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19, maxNativeZoom: 19, subdomains: 'abc',
          attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
        }),
        sat: L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19, maxNativeZoom: 19,
          attribution: '© Esri'
        }),
        satLabels: L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
          pane: 'nm-labels', maxZoom: 19, maxNativeZoom: 19
        })
      };
      applyBase(S, S.base || 'map');
      document.querySelectorAll('[data-nm-base]').forEach(btn => btn.addEventListener('click', () => setBase(S, btn.getAttribute('data-nm-base'))));
      map.on('popupopen', ev => {
        const root = ev.popup && ev.popup.getElement && ev.popup.getElement();
        const btn = root && root.querySelector('.nm-pop-go');
        if (!btn || btn._nmBound) return;
        btn._nmBound = true;
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          const card = document.getElementById('nm-card-' + btn.getAttribute('data-nm-scroll'));
          if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
      setTimeout(() => { try { map.invalidateSize(); } catch (_) {} }, 80);
    } catch (err) {
      if (msg) { msg.hidden = false; msg.textContent = 'The map could not be loaded.'; }
    }
    try {
      const r = await fetch('data/uk-notams.json?t=' + Date.now(), { cache: 'no-store', signal: S.abort.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (state !== S) return;
      S.data = data;
      S.fields = airfieldIndex(data);
      setUpdated(data);
      refresh(S, { refit: true });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      const el = document.getElementById('nm-updated');
      if (el) el.textContent = 'The NOTAM bulletin could not be loaded. Check with NATS Aeronautical Information Service (AIS) or SkyDemon.';
      const list = document.getElementById('nm-list');
      if (list) list.innerHTML = '<p class="nm-empty">NOTAMs are not available right now.</p>';
    }
  }

  function unmount() {
    const S = state;
    state = null;
    if (!S) return;
    try { if (S.abort) S.abort.abort(); } catch (_) {}
    try { if (S._docClick) document.removeEventListener('click', S._docClick); } catch (_) {}
    try { if (S.map) { S.map.remove(); } } catch (_) {}
  }

  window.NotamsUI = { view, mount, unmount, _t: { formatLimit, heightLine, ukWhen, badgeOf, overlapsWindow, nmBetween, matchesKeyword, parseUsed: true } };
})();
