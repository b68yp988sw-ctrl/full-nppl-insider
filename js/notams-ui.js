/* Live NOTAMs page (v50, 3 Dec 2026).
 * Data: data/uk-notams.json, built from the official UK National Air Traffic Services (NATS)
 * public Pre-flight Information Bulletin (PIB) by server/fetch-notams.mjs (updated about once an hour).
 * Map: Leaflet 1.9.4 (bundled). Opens on the whole United Kingdom; you can pin your own airfields.
 * Positions for the airfield search: official UK AIP aerodrome reference points in AIRFIELD_DETAIL
 * where the app has them; otherwise OurAirports (public domain) in data/uk-aerodrome-coords.js.
 * Not for navigation. Confirm official Notices to Airmen (NOTAMs) on NATS AIS or SkyDemon before flight. */
(function () {
  'use strict';

  const BOOKER = { id: 'egtb', icao: 'EGTB', name: 'Wycombe Air Park (Booker)', lat: 51.61167, lon: -0.80833 };
  const UK_FIT = [[49.1, -8.7], [61.0, 2.5]];
  const WIDE_NM = 100;
  const AF_KEY = 'nppl_nm_airfields';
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
  function colourOf(badge, base) {
    const sat = base === 'sat';
    if (badge === 'red') return sat ? '#ef4444' : '#dc2626';
    if (badge === 'amber') return sat ? '#f59e0b' : '#d97706';
    return sat ? '#38bdf8' : '#2563eb';
  }

  // Metres per CSS pixel at a given latitude and zoom (Web Mercator).
  function metresPerPx(lat, zoom) {
    return 40075016.686 * Math.cos((lat || 0) * Math.PI / 180) / Math.pow(2, (zoom || 0) + 8);
  }

  // Aviation-chart styling for a NOTAM at the current zoom. Exported for tests.
  function styleFor(row, S, zoom) {
    const z = zoom != null ? zoom : (S && S.map && S.map.getZoom ? S.map.getZoom() : 6);
    const base = (S && S.base) || 'map';
    const col = colourOf(row.badge, base);
    const selected = !!(S && S.selected === row.n.id);
    const anySel = !!(S && S.selected);
    const radNm = row.wide ? 0 : (row.n.radiusNm || 0);
    const radM = radNm > 0 ? radNm * 1852 : 0;
    const large = radNm >= 15;
    const mpp = metresPerPx(row.n.lat, z);
    const px = radM > 0 && mpp ? radM / mpp : 0;
    const asPoint = radM <= 0 || px < 5;
    const weight = selected ? (z <= 6 ? 2.2 : 2.6) : (z <= 6 ? 1.1 : (z >= 8 ? 1.7 : 1.35));
    let fillOpacity, opacity;
    if (selected) {
      fillOpacity = large ? 0.10 : 0.16;
      opacity = 1;
    } else if (anySel) {
      fillOpacity = large ? 0.025 : 0.045;
      opacity = 0.4;
    } else {
      fillOpacity = large ? 0.04 : 0.07;
      opacity = z <= 6 ? 0.9 : 0.96;
    }
    const g = geometryOf(row.n);
    if (g && g.kind === 'polygon' && g.latlngs && g.latlngs.length >= 3) {
      return {
        kind: 'polygon',
        latlngs: g.latlngs,
        color: col,
        style: {
          color: col,
          weight: selected ? 2.6 : 1.6,
          fillColor: col,
          fillOpacity: selected ? 0.22 : (anySel ? 0.05 : 0.12),
          fill: true,
          opacity: selected ? 1 : (anySel ? 0.45 : 0.95),
          lineJoin: 'round',
          lineCap: 'round'
        }
      };
    }
    if (g && g.kind === 'route' && g.latlngs && g.latlngs.length >= 2) {
      return {
        kind: 'route',
        latlngs: g.latlngs,
        points: g.points,
        halfWidthNm: g.halfWidthNm,
        color: col,
        style: {
          color: col,
          weight: selected ? 3.4 : 2.4,
          opacity: selected ? 1 : (anySel ? 0.45 : 0.95),
          fill: false,
          dashArray: null,
          lineJoin: 'round',
          lineCap: 'round'
        }
      };
    }
    if (asPoint) {
      return {
        kind: 'point',
        color: col,
        style: {
          radius: selected ? 4.2 : (z <= 6 ? 2.7 : 3.2),
          color: selected ? '#ffffff' : col,
          weight: selected ? 1.4 : 0.85,
          fillColor: col,
          fillOpacity: selected ? 1 : 0.95,
          opacity: selected ? 1 : (anySel ? 0.42 : 0.95)
        }
      };
    }
    return {
      kind: 'circle',
      color: col,
      style: {
        radius: radM,
        color: col,
        weight,
        fillColor: col,
        fillOpacity,
        fill: true,
        opacity,
        dashArray: (large && !selected) ? '5, 5' : null,
        lineCap: 'butt',
        lineJoin: 'round'
      }
    };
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
      <div class="nm-mapstage" id="nm-mapstage">
        <div class="nm-mapwrap" id="nm-mapwrap">
          <div id="nm-map" class="nm-map" aria-label="UK NOTAM map"></div>
          <div id="nm-mapmsg" class="nm-mapmsg" hidden></div>
          <button type="button" class="nm-expand" id="nm-expand" aria-expanded="false" aria-label="Expand map" title="Expand map"><svg class="nm-expand-ic" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 3h4v1.6H4.6V7H3V3zm6 0h4v4h-1.6V4.6H9V3zM3 9h1.6v2.4H7V13H3V9zm8.4 0H13v4H9v-1.6h2.4V9z"/></svg> Expand</button>
        </div>
        <div class="nm-basemap" role="group" aria-label="Map or satellite view">
          <button type="button" class="nm-base on" data-nm-base="map" aria-pressed="true">Map</button>
          <button type="button" class="nm-base" data-nm-base="sat" aria-pressed="false">Satellite</button>
        </div>
        <section class="nm-selected" id="nm-selected" hidden aria-live="polite"></section>
      </div>
      <section class="nm-card nm-find" aria-label="Your airfields and Search NOTAMs">
        <div class="nm-find-af">
          <p class="nm-search-lab">Your airfields</p>
          <div class="nm-af-chips" id="nm-af-chips"></div>
          <div class="nm-search nm-af-search" id="nm-af-search">
            <label class="nm-search-lab" for="nm-q" id="nm-q-lab">Type your airfield</label>
            <input type="search" id="nm-q" class="nm-q" placeholder="e.g. Booker or EGTB" aria-label="Type your airfield" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-controls="nm-suggest">
            <div id="nm-suggest" class="nm-suggest" hidden role="listbox"></div>
          </div>
          <div class="nm-find-af-row">
            <button type="button" class="nm-af-add" id="nm-af-add">+ Add another airfield</button>
            <button type="button" class="nm-af-clear" id="nm-af-clear" hidden>Clear all · Whole UK</button>
            <div class="nm-row nm-af-rad" role="group" aria-label="Area">
              <button type="button" class="nm-chip on" data-nm-rad="all" aria-pressed="true">Whole UK</button>
              <button type="button" class="nm-chip" data-nm-rad="25" aria-pressed="false" aria-label="25 nautical miles of your airfields">25 NM</button>
              <button type="button" class="nm-chip" data-nm-rad="50" aria-pressed="false" aria-label="50 nautical miles of your airfields">50 NM</button>
            </div>
          </div>
          <p class="nm-af-hint" id="nm-af-hint" hidden>Add an airfield first to show only notices within 25 or 50 nautical miles (NM) of your airfields. Until then the map stays on the whole United Kingdom.</p>
        </div>
        <div class="nm-search nm-kw-wrap nm-find-kw">
          <label class="nm-search-lab" for="nm-kw"><span class="nm-kw-ico" aria-hidden="true">🔍</span> Search NOTAMs</label>
          <input type="search" id="nm-kw" class="nm-q" placeholder="e.g. drone, Booker, parachute" autocomplete="off" spellcheck="false">
          <button type="button" class="nm-kw-clear" id="nm-kw-clear" hidden aria-label="Clear NOTAM search">×</button>
        </div>
      </section>
      <div class="nm-note nm-safety" role="note">
        <p>From the official National Air Traffic Services (NATS) public bulletin, updated about once an hour. <b>Confirm official NOTAMs on NATS Aeronautical Information Service (AIS) or SkyDemon before flight.</b></p>
        <p class="nm-updated" id="nm-updated">Loading the bulletin…</p>
      </div>
      <section class="nm-card nm-filters" aria-label="Filter NOTAMs">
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
      <button type="button" class="nm-back-map" id="nm-back-map" hidden>↑ Back to map</button>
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

  function wxAirfieldList() {
    if (typeof WxAirfield !== 'undefined' && Array.isArray(WxAirfield.list) && WxAirfield.list.length) return WxAirfield.list;
    if (typeof WX_AIRFIELDS !== 'undefined' && Array.isArray(WX_AIRFIELDS)) {
      return WX_AIRFIELDS.map(a => ({ icao: a[0], name: a[1], alt: a[2] || '', lat: a[3], lon: a[4] }));
    }
    return [];
  }

  function searchAirfields(q, already, n) {
    const have = new Set((already || []).map(a => a.icao));
    const limit = n || 8;
    if (typeof WxAirfield !== 'undefined' && typeof WxAirfield.search === 'function') {
      return WxAirfield.search(q, limit + have.size).filter(a => a && a.icao && !have.has(a.icao)).slice(0, limit);
    }
    const t = String(q || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (!t) return [];
    const out = [];
    for (const a of wxAirfieldList()) {
      if (!a || have.has(a.icao)) continue;
      const ic = String(a.icao || '').toLowerCase();
      const nm = String(a.name || '').toLowerCase();
      const al = String(a.alt || '').toLowerCase();
      let s = null;
      if (ic === t) s = 0;
      else if (ic.startsWith(t)) s = 1;
      else if (nm.startsWith(t) || al.startsWith(t)) s = 2;
      else if (nm.includes(t) || al.includes(t) || ic.includes(t)) s = 4;
      if (s != null) out.push({ a, s });
    }
    out.sort((x, y) => x.s - y.s || String(x.a.name).localeCompare(y.a.name));
    return out.slice(0, limit).map(x => x.a);
  }

  function addAirfield(list, af) {
    const next = (list || []).slice();
    if (!af || !af.icao) return next;
    if (next.some(a => a.icao === af.icao)) return next;
    next.push({ icao: af.icao, name: af.name || af.icao, alt: af.alt || '', lat: af.lat, lon: af.lon });
    return next;
  }

  function removeAirfield(list, icao) {
    const code = String(icao || '').toUpperCase();
    return (list || []).filter(a => a.icao !== code);
  }

  function readSavedAirfields(store) {
    const list = wxAirfieldList();
    const by = new Map(list.map(a => [a.icao, a]));
    try {
      const raw = (store || (typeof localStorage !== 'undefined' ? localStorage : null));
      if (!raw || typeof raw.getItem !== 'function') return [];
      const codes = JSON.parse(raw.getItem(AF_KEY) || '[]');
      if (!Array.isArray(codes)) return [];
      return codes.map(c => by.get(String(c).toUpperCase())).filter(Boolean);
    } catch (_) { return []; }
  }

  function writeSavedAirfields(airfields, store) {
    try {
      const raw = (store || (typeof localStorage !== 'undefined' ? localStorage : null));
      if (!raw) return;
      const codes = (airfields || []).map(a => a.icao).filter(Boolean);
      if (!codes.length) raw.removeItem(AF_KEY);
      else raw.setItem(AF_KEY, JSON.stringify(codes));
    } catch (_) {}
  }

  function isAllUkView(airfields, radiusNm) {
    return radiusNm == null || !(airfields && airfields.length);
  }

  function geom() {
    return (typeof NotamsGeom !== 'undefined') ? NotamsGeom : null;
  }

  function geometryOf(n) {
    if (!n) return null;
    if (n._geom !== undefined) return n._geom;
    const G = geom();
    n._geom = (G && G.parseGeometry) ? G.parseGeometry(n.text || '') : null;
    return n._geom;
  }

  function shouldPlotCircle(row) {
    if (row && row.n && geometryOf(row.n)) return true;
    return !!(row && row.n && row.n.lat != null && row.n.lon != null && !row.wide);
  }

  function annotate(n, airfields, radiusNm) {
    const out = { n, badge: badgeOf(n), dist: null, nearest: null, intersects: false, wide: (n.radiusNm || 0) >= WIDE_NM };
    const list = airfields || [];
    if (!list.length || n.lat == null || n.lon == null) {
      // Still flag an ICAO match so a wide notice that names a pinned airfield can appear in a nearby filter.
      if (list.length) {
        const hit = list.find(af => af.icao && (n.locations || []).includes(af.icao));
        if (hit) { out.nearest = hit; out.intersects = true; }
      }
      return out;
    }
    let best = null;
    let anyHit = false;
    for (const af of list) {
      const icaoHit = !!(af.icao && (n.locations || []).includes(af.icao));
      if (icaoHit) anyHit = true;
      if (af.lat == null || af.lon == null) continue;
      const dist = nmBetween(af.lat, af.lon, n.lat, n.lon);
      const rad = out.wide ? 0 : (n.radiusNm || 0);
      const intersects = (dist - rad) <= (radiusNm || 0);
      if (!best || dist < best.dist) best = { af, dist, intersects, icaoHit };
    }
    if (best) {
      out.dist = best.dist;
      out.nearest = best.af;
      out.intersects = best.intersects || anyHit;
    } else if (anyHit) {
      out.intersects = true;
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
    const { data, when, cat, now } = S;
    const airfields = S.airfields || [];
    const radiusNm = S.radiusNm;
    const allow = CAT_FILTER[cat] || null;
    const allUK = isAllUkView(airfields, radiusNm);
    const list = [];
    if (!data || !data.notams) return list;
    for (const n of data.notams) {
      if (allow && !allow.has(n.category)) continue;
      if (!overlapsWindow(n, when, now)) continue;
      if (!matchesKeyword(n, S.fields, S.keyword)) continue;
      const row = annotate(n, airfields, radiusNm);
      if (!allUK) {
        const icaoHit = airfields.some(af => af.icao && (n.locations || []).includes(af.icao));
        if (row.wide) {
          if (!icaoHit) continue; // FIR-wide notices stay in Whole UK, unless they name a pinned airfield
        } else if (!row.intersects && !icaoHit) continue;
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
    const near = row.nearest || origin;
    const dist = (row.dist != null && near) ? `${row.dist < 10 ? row.dist.toFixed(1) : Math.round(row.dist)} nautical miles (NM) from ${esc(near.name || near.icao)}` : '';
    const height = heightLine(n.lower, n.upper);
    const rad = (n.radiusNm && !row.wide) ? `Radius ${n.radiusNm} nautical miles (NM)` : (row.wide ? 'Wide-area notice (not drawn to scale on the map)' : '');
    const G = geom();
    const shapeLine = (G && G.geometryLine) ? G.geometryLine(n) : '';
    return `<article class="nm-notam nm-notam-${row.badge}${selected ? ' on' : ''}" id="nm-card-${esc(n.id)}" data-nm-id="${esc(n.id)}">
      <header class="nm-notam-h">
        <span class="nm-badge nm-badge-${row.badge}">${esc(badgeLabel(n))}</span>
        <span class="nm-id">${esc(n.id)}</span>
      </header>
      <h3 class="nm-notam-t">${esc(n.title)}</h3>
      <p class="nm-meta">${esc(loc)}${dist ? ' · ' + dist : ''}</p>
      <p class="nm-meta">${esc(validityLine(n))}</p>
      ${height ? `<p class="nm-meta">${esc(height)}</p>` : ''}
      ${shapeLine ? `<p class="nm-meta">${esc(shapeLine)}</p>` : ''}
      ${rad ? `<p class="nm-meta">${esc(rad)}</p>` : ''}
      ${n.schedule ? `<p class="nm-meta">Published schedule (times in Coordinated Universal Time (UTC)): ${esc(n.schedule)}</p>` : ''}
      <pre class="nm-text">${esc(n.text)}</pre>
    </article>`;
  }

  function selectedPanelHtml(row, fields) {
    const n = row.n;
    const loc = locationName(n, fields);
    const near = row.nearest;
    const dist = (row.dist != null && near) ? `${row.dist < 10 ? row.dist.toFixed(1) : Math.round(row.dist)} nautical miles (NM) from ${near.name || near.icao}` : '';
    const height = heightLine(n.lower, n.upper);
    const rad = (n.radiusNm && !row.wide) ? `Radius ${n.radiusNm} nautical miles (NM)` : (row.wide ? 'Wide-area notice (not drawn to scale on the map)' : '');
    const G = geom();
    const shapeLine = (G && G.geometryLine) ? G.geometryLine(n) : '';
    return `<article class="nm-notam nm-notam-${row.badge} on nm-selected-card" data-nm-id="${esc(n.id)}">
      <header class="nm-selected-h">
        <p class="nm-search-lab">Selected notice</p>
        <button type="button" class="nm-selected-x" id="nm-selected-close" aria-label="Close selected notice">×</button>
      </header>
      <div class="nm-selected-body">
        <header class="nm-notam-h">
          <span class="nm-badge nm-badge-${row.badge}">${esc(badgeLabel(n))}</span>
          <span class="nm-id">${esc(n.id)}</span>
        </header>
        <h3 class="nm-notam-t">${esc(n.title)}</h3>
        <p class="nm-meta">${esc(loc)}${dist ? ' · ' + dist : ''}</p>
        <p class="nm-meta">${esc(validityLine(n))}</p>
        ${height ? `<p class="nm-meta">${esc(height)}</p>` : ''}
        ${shapeLine ? `<p class="nm-meta">${esc(shapeLine)}</p>` : ''}
        ${rad ? `<p class="nm-meta">${esc(rad)}</p>` : ''}
        ${n.schedule ? `<p class="nm-meta">Published schedule (times in Coordinated Universal Time (UTC)): ${esc(n.schedule)}</p>` : ''}
        <pre class="nm-text">${esc(n.text)}</pre>
      </div>
    </article>`;
  }

  function shouldShowBackToMap(mapBottom, cutoff) {
    const line = cutoff == null ? 90 : cutoff;
    return mapBottom < line;
  }

  function renderList(S) {
    const el = document.getElementById('nm-list');
    const count = document.getElementById('nm-count');
    if (!el) return;
    const rows = S.rows;
    const word = rows.length === 1 ? 'notice' : 'notices';
    let scope;
    if (isAllUkView(S.airfields, S.radiusNm)) scope = 'across the United Kingdom';
    else {
      const names = (S.airfields || []).map(a => a.icao ? `${a.name} (${a.icao})` : a.name);
      const who = names.length === 1 ? names[0] : (names.length === 2 ? names.join(' or ') : 'any of your airfields');
      scope = `within ${S.radiusNm} nautical miles (NM) of ${who}`;
    }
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

  function makeShape(row, S, layer) {
    const want = styleFor(row, S);
    const n = row.n;
    const G = geom();
    let shape;
    if (want.kind === 'polygon') {
      shape = L.polygon(want.latlngs, want.style);
      shape._nmKind = 'polygon';
    } else if (want.kind === 'route') {
      const group = L.featureGroup();
      const half = want.halfWidthNm;
      if (half && G && G.corridorLatLngs) {
        const buf = G.corridorLatLngs(want.points || [], half);
        if (buf && buf.length >= 4) {
          L.polygon(buf, {
            color: want.color,
            weight: 1.1,
            fillColor: want.color,
            fillOpacity: (S && S.selected === n.id) ? 0.16 : ((S && S.selected) ? 0.04 : 0.10),
            fill: true,
            opacity: (S && S.selected === n.id) ? 0.95 : ((S && S.selected) ? 0.35 : 0.75),
            dashArray: '5, 5',
            interactive: true
          }).addTo(group);
        }
      }
      L.polyline(want.latlngs, want.style).addTo(group);
      (want.latlngs || []).forEach(ll => {
        L.circleMarker(ll, {
          radius: (S && S.selected === n.id) ? 4.2 : 3.1,
          color: '#f8fafc',
          weight: 1.2,
          fillColor: want.color,
          fillOpacity: 1,
          opacity: 1
        }).addTo(group);
      });
      group._nmKind = 'route';
      shape = group;
    } else if (want.kind === 'circle') {
      shape = L.circle([n.lat, n.lon], want.style);
      shape._nmKind = 'circle';
    } else {
      const st = Object.assign({}, want.style);
      const r = st.radius;
      delete st.radius;
      shape = L.circleMarker([n.lat, n.lon], st);
      if (r != null) shape.setRadius(r);
      shape._nmKind = 'point';
    }
    shape.bindPopup(popupHtml(n, row, S.fields), { maxWidth: 250, className: 'nm-popup', autoPan: false });
    shape.on('click', () => selectNotam(S, n.id, true));
    shape.addTo(layer);
    return shape;
  }

  function plotMap(S) {
    const map = S.map;
    if (!map || !window.L) return;
    if (S.layer) { map.removeLayer(S.layer); S.layer = null; }
    S.shapes = new Map();
    S.halos = new Map();
    const layer = S.layer = L.layerGroup().addTo(map);
    const plot = S.rows.filter(shouldPlotCircle).slice().sort((a, b) => (b.n.radiusNm || 0) - (a.n.radiusNm || 0));
    for (const row of plot) {
      const shape = makeShape(row, S, layer);
      S.shapes.set(row.n.id, shape);
    }
    for (const af of (S.airfields || [])) {
      if (af.lat == null || af.lon == null) continue;
      const pin = L.divIcon({
        className: 'nm-af-pin',
        html: `<i class="nm-af-pin-dot"></i><b class="nm-af-pin-t">${esc((af.icao || af.name || '').slice(0, 8))}</b>`,
        iconSize: [8, 8],
        iconAnchor: [4, 4]
      });
      const mk = L.marker([af.lat, af.lon], { icon: pin, keyboard: false, interactive: true, zIndexOffset: 1000 });
      mk.on('click', () => zoomToAirfield(S, af));
      mk.addTo(layer);
      if (S.radiusNm) {
        L.circle([af.lat, af.lon], {
          radius: S.radiusNm * 1852, color: '#e2e8f0', weight: 2.2, opacity: 0.55,
          dashArray: '4, 5', fill: false, interactive: false, lineCap: 'butt'
        }).addTo(layer);
        L.circle([af.lat, af.lon], {
          radius: S.radiusNm * 1852, color: '#0f172a', weight: 1.15, opacity: 0.9,
          dashArray: '4, 5', fill: false, interactive: false, lineCap: 'butt'
        }).addTo(layer);
      }
    }
    raiseSelected(S);
  }

  function syncCircleStyles(S) {
    const map = S.map;
    if (!map || !window.L || !S.layer) return;
    const openId = S.selected;
    const wasOpen = !!(openId && S.shapes.get(openId) && S.shapes.get(openId).isPopupOpen && S.shapes.get(openId).isPopupOpen());
    for (const row of (S.rows || []).filter(shouldPlotCircle)) {
      const want = styleFor(row, S);
      const shape = S.shapes.get(row.n.id);
      const haveKind = shape && shape._nmKind;
      if (shape && haveKind === want.kind && (want.kind === 'circle' || want.kind === 'point')) {
        shape.setStyle(want.style);
        if (typeof shape.setRadius === 'function' && want.style.radius != null) shape.setRadius(want.style.radius);
      } else if (shape && haveKind === want.kind && want.kind === 'polygon') {
        shape.setStyle(want.style);
      } else if (shape && haveKind === want.kind && want.kind === 'route') {
        // Route groups mix a corridor, a line and waypoint dots — rebuild to keep styles in sync.
        try { S.layer.removeLayer(shape); } catch (_) {}
        S.shapes.set(row.n.id, makeShape(row, S, S.layer));
      } else {
        if (shape) {
          try { S.layer.removeLayer(shape); } catch (_) {}
        }
        S.shapes.set(row.n.id, makeShape(row, S, S.layer));
      }
    }
    raiseSelected(S);
    if (wasOpen) showSelectedPopup(S);
  }

  function raiseSelected(S) {
    const id = S.selected;
    // Drop any previous selected-only accent ring.
    if (S._selHalo) {
      try { if (S.layer) S.layer.removeLayer(S._selHalo); } catch (_) {}
      S._selHalo = null;
    }
    if (!id) return;
    const shape = S.shapes && S.shapes.get(id);
    const row = (S.rows || []).find(r => r.n.id === id);
    const kind = row ? styleFor(row, S).kind : null;
    if (row && shouldPlotCircle(row) && kind === 'circle' && S.layer) {
      const st = styleFor(row, S).style;
      S._selHalo = L.circle([row.n.lat, row.n.lon], {
        radius: st.radius, color: '#ffffff', weight: Math.max(3.2, (st.weight || 2) + 1.4),
        opacity: 0.9, fill: false, interactive: false, lineCap: 'round'
      }).addTo(S.layer);
    }
    if (S._selHalo && S._selHalo.bringToFront) S._selHalo.bringToFront();
    if (shape && shape.bringToFront) shape.bringToFront();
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
    const airfields = (S.airfields || []).filter(a => a.lat != null && a.lon != null);
    if (!isAllUkView(airfields, S.radiusNm) && airfields.length) {
      const d = S.radiusNm / 60; // 1 NM ≈ 1/60 degree of latitude
      const b = L.latLngBounds(airfields.map(a => [a.lat, a.lon]));
      for (const a of airfields) {
        b.extend([a.lat - d * 1.15, a.lon - d * 1.6]);
        b.extend([a.lat + d * 1.15, a.lon + d * 1.6]);
      }
      map.fitBounds(b, { animate: false, padding: [20, 20], maxZoom: 11 });
    } else {
      map.fitBounds(UK_FIT, { animate: false, padding: [8, 8] });
    }
  }

  function zoomToAirfield(S, af) {
    if (!S.map || !af || af.lat == null) return;
    const wrap = document.getElementById('nm-mapwrap');
    if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (S.radiusNm) {
      const d = S.radiusNm / 60;
      S.map.fitBounds([[af.lat - d * 1.15, af.lon - d * 1.6], [af.lat + d * 1.15, af.lon + d * 1.6]], { animate: true, padding: [20, 20], maxZoom: 11 });
    } else {
      S.map.setView([af.lat, af.lon], 10, { animate: true });
    }
  }

  function zoomToNotam(S, n, shape) {
    if (!S.map || !n) return;
    const g = geometryOf(n);
    const radM = (n.radiusNm && n.radiusNm < WIDE_NM) ? n.radiusNm * 1852 : 0;
    let maxZoom = 15;
    if (radM >= 15 * 1852) maxZoom = 11;
    else if (radM >= 8 * 1852) maxZoom = 12;
    else if (radM >= 4 * 1852) maxZoom = 13;
    else if (radM >= 2 * 1852) maxZoom = 14;
    const pad = { paddingTopLeft: [28, 16], paddingBottomRight: [16, 28], maxZoom, animate: true };
    if (g && g.latlngs && g.latlngs.length >= 2 && window.L && L.latLngBounds) {
      try {
        const b = L.latLngBounds(g.latlngs);
        if (g.halfWidthNm) {
          const d = g.halfWidthNm / 60;
          b.extend([b.getSouth() - d, b.getWest() - d]);
          b.extend([b.getNorth() + d, b.getEast() + d]);
        }
        if (b.isValid && b.isValid()) {
          S.map.fitBounds(b, pad);
          return;
        }
      } catch (_) {}
    }
    if (n.lat == null || n.lon == null) return;
    // Use the true geographic radius. At country zoom the shape may only be a
    // dot, whose bounds would zoom in too far and hide the ring.
    if (radM > 0 && typeof L !== 'undefined' && L.latLng) {
      try {
        const geo = L.latLng(n.lat, n.lon).toBounds(radM * 2);
        if (geo && geo.isValid && geo.isValid()) {
          S.map.fitBounds(geo, pad);
          return;
        }
      } catch (_) {}
    }
    const bounds = shape && shape.getBounds && shape.getBounds();
    if (bounds && bounds.isValid && bounds.isValid() && radM > 0) {
      S.map.fitBounds(bounds, pad);
    } else {
      S.map.setView([n.lat, n.lon], Math.min(Math.max(S.map.getZoom(), 11), maxZoom), { animate: true });
    }
  }

  function showSelectedPopup(S) {
    const shape = S.shapes && S.selected && S.shapes.get(S.selected);
    if (shape && shape.openPopup) shape.openPopup();
    raiseSelected(S);
  }

  function setExpanded(S, on) {
    S.expanded = !!on;
    const stage = document.getElementById('nm-mapstage');
    const btn = document.getElementById('nm-expand');
    const root = document.querySelector('.nm');
    if (stage) stage.classList.toggle('nm-map-full', S.expanded);
    if (root) root.classList.toggle('nm-full', S.expanded);
    document.documentElement.classList.toggle('nm-map-open', S.expanded);
    if (btn) {
      btn.setAttribute('aria-expanded', S.expanded ? 'true' : 'false');
      btn.setAttribute('aria-label', S.expanded ? 'Close expanded map' : 'Expand map');
      btn.setAttribute('title', S.expanded ? 'Close expanded map' : 'Expand map');
      btn.innerHTML = S.expanded
        ? '<svg class="nm-expand-ic" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M4.2 3.1 8 6.9l3.8-3.8 1.1 1.1L9.1 8l3.8 3.8-1.1 1.1L8 9.1l-3.8 3.8-1.1-1.1L6.9 8 3.1 4.2z"/></svg> Close'
        : '<svg class="nm-expand-ic" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 3h4v1.6H4.6V7H3V3zm6 0h4v4h-1.6V4.6H9V3zM3 9h1.6v2.4H7V13H3V9zm8.4 0H13v4H9v-1.6h2.4V9z"/></svg> Expand';
    }
    const back = document.getElementById('nm-back-map');
    if (back && S.expanded) back.hidden = true;
    const size = () => { try { if (S.map) S.map.invalidateSize(); } catch (_) {} };
    setTimeout(size, 60);
    setTimeout(size, 220);
    if (!S.expanded && S._onScroll) S._onScroll();
  }

  function scrollToMap(smooth) {
    const wrap = document.getElementById('nm-mapwrap');
    if (!wrap) return;
    wrap.scrollIntoView({ behavior: smooth === false ? 'auto' : 'smooth', block: 'start' });
  }

  function paintSelected(S) {
    const box = document.getElementById('nm-selected');
    const wrap = document.getElementById('nm-mapwrap');
    if (!box) return;
    const row = S.selected && (S.rows || []).find(r => r.n.id === S.selected);
    if (!row) {
      box.hidden = true;
      box.innerHTML = '';
      if (wrap) wrap.classList.remove('nm-has-sel');
      if (S.map) setTimeout(() => { try { S.map.invalidateSize(); } catch (_) {} }, 50);
      return;
    }
    box.hidden = false;
    box.innerHTML = selectedPanelHtml(row, S.fields);
    if (wrap) wrap.classList.add('nm-has-sel');
    const x = document.getElementById('nm-selected-close');
    if (x) x.addEventListener('click', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      clearSelected(S);
    });
    if (S.map) setTimeout(() => { try { S.map.invalidateSize(); } catch (_) {} }, 50);
  }

  function clearSelected(S) {
    S.selected = null;
    document.querySelectorAll('#nm-list .nm-notam').forEach(el => el.classList.remove('on'));
    if (S.map && S.map.closePopup) S.map.closePopup();
    paintSelected(S);
    plotMap(S);
  }

  function selectNotam(S, id, fromMap) {
    S.selected = id;
    document.querySelectorAll('#nm-list .nm-notam').forEach(el => el.classList.toggle('on', el.getAttribute('data-nm-id') === id));
    plotMap(S);
    paintSelected(S);
    const row = (S.rows || []).find(r => r.n.id === id);
    const n = row && row.n;
    // Wait for the map to shrink around the selected card, then fit the notice in the new size.
    setTimeout(() => {
      if (state !== S || S.selected !== id) return;
      try { if (S.map) S.map.invalidateSize(); } catch (_) {}
      const shape = S.shapes && S.shapes.get(id);
      raiseSelected(S);
      zoomToNotam(S, n, shape);
      const open = () => showSelectedPopup(S);
      if (shape) {
        if (fromMap) setTimeout(open, 50);
        else S.map.once('moveend', open), setTimeout(open, 450);
      }
    }, 80);
    // Always keep the map and the selected-notice card in view — never jump down the long list.
    setTimeout(() => scrollToMap(true), 80);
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
    if (S.selected && !(S.rows || []).some(r => r.n.id === S.selected)) S.selected = null;
    renderList(S);
    paintSelected(S);
    plotMap(S);
    if (refit) fitMap(S);
    else if ((S.keyword || '').trim()) fitToRows(S);
  }

  function paintAirfields(S) {
    const chips = document.getElementById('nm-af-chips');
    const clear = document.getElementById('nm-af-clear');
    const addBtn = document.getElementById('nm-af-add');
    const lab = document.getElementById('nm-q-lab');
    const q = document.getElementById('nm-q');
    const hint = document.getElementById('nm-af-hint');
    const list = S.airfields || [];
    if (chips) {
      chips.innerHTML = list.map(a => {
        const label = `${a.name} · ${a.icao}`;
        return `<div class="nm-af-chip">
          <button type="button" class="nm-af-chip-go" data-nm-zoom="${esc(a.icao)}">${esc(label)}</button>
          <button type="button" class="nm-af-x" data-nm-remove="${esc(a.icao)}" aria-label="Remove ${esc(a.name)}">×</button>
        </div>`;
      }).join('');
      chips.querySelectorAll('[data-nm-zoom]').forEach(btn => btn.addEventListener('click', () => {
        const af = list.find(a => a.icao === btn.getAttribute('data-nm-zoom'));
        if (af) zoomToAirfield(S, af);
      }));
      chips.querySelectorAll('[data-nm-remove]').forEach(btn => btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        dropAirfield(S, btn.getAttribute('data-nm-remove'));
      }));
    }
    if (clear) clear.hidden = !list.length;
    if (addBtn) addBtn.hidden = false;
    if (lab) lab.textContent = list.length ? 'Add another airfield' : 'Type your airfield';
    if (q) {
      q.placeholder = list.length ? 'e.g. Shoreham or EGKA' : 'e.g. Booker or EGTB';
      if (document.activeElement !== q) q.value = '';
    }
    if (hint) hint.hidden = !(S.radiusNm != null && !list.length);
    document.querySelectorAll('[data-nm-rad]').forEach(b => {
      const v = b.getAttribute('data-nm-rad');
      const on = (S.radiusNm == null && v === 'all') || (String(S.radiusNm) === v);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function showSuggest(S, text) {
    const box = document.getElementById('nm-suggest');
    if (!box) return;
    const q = String(text || '').trim();
    if (!q) { box.hidden = true; box.innerHTML = ''; return; }
    const hits = searchAirfields(q, S.airfields, 10);
    if (!hits.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = hits.map(a => `<button type="button" class="nm-sug" role="option" data-nm-icao="${esc(a.icao)}">${esc(a.name)}${a.icao ? ` <span>(${esc(a.icao)})</span>` : ''}</button>`).join('');
    box.querySelectorAll('.nm-sug').forEach(btn => btn.addEventListener('click', () => {
      const icao = (btn.getAttribute('data-nm-icao') || '').toUpperCase();
      const af = searchAirfields(icao, [], 12).find(x => x.icao === icao)
        || wxAirfieldList().find(x => x.icao === icao)
        || (S.fields && S.fields.byIcao && S.fields.byIcao.get(icao));
      if (af) pickAirfield(S, af);
    }));
  }

  function pickAirfield(S, af) {
    S.airfields = addAirfield(S.airfields, af);
    writeSavedAirfields(S.airfields);
    S.selected = null;
    paintAirfields(S);
    const box = document.getElementById('nm-suggest');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    const q = document.getElementById('nm-q');
    if (q) q.value = '';
    // Adding a pin on Whole UK keeps the UK view so every notice stays in sight; nearby filters refit around the pins.
    refresh(S, { refit: !isAllUkView(S.airfields, S.radiusNm) });
    if (isAllUkView(S.airfields, S.radiusNm) && S.map) plotMap(S);
  }

  function dropAirfield(S, icao) {
    S.airfields = removeAirfield(S.airfields, icao);
    writeSavedAirfields(S.airfields);
    S.selected = null;
    paintAirfields(S);
    refresh(S, { refit: true });
  }

  function clearAirfields(S) {
    S.airfields = [];
    S.radiusNm = null;
    writeSavedAirfields([]);
    S.selected = null;
    paintAirfields(S);
    refresh(S, { refit: true });
  }

  function bindFilters(S) {
    document.querySelectorAll('[data-nm-rad]').forEach(btn => btn.addEventListener('click', () => {
      const v = btn.getAttribute('data-nm-rad');
      S.radiusNm = v === 'all' ? null : Number(v);
      S.selected = null;
      paintAirfields(S);
      refresh(S, { refit: true });
    }));
    const addBtn = document.getElementById('nm-af-add');
    if (addBtn) addBtn.addEventListener('click', () => {
      const q = document.getElementById('nm-q');
      if (q) { q.focus(); q.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
    const clearBtn = document.getElementById('nm-af-clear');
    if (clearBtn) clearBtn.addEventListener('click', () => clearAirfields(S));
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
    const wrap = document.getElementById('nm-mapwrap');
    if (wrap) {
      wrap.classList.toggle('nm-base-map', !useSat);
      wrap.classList.toggle('nm-base-sat', useSat);
    }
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
    // Recolour circles for the new base (map vs satellite palettes) without dropping the selection.
    syncCircleStyles(S);
    raiseSelected(S);
    if (S.selected) setTimeout(() => showSelectedPopup(S), 80);
  }

  async function mount() {

    const root = document.querySelector('.nm');
    if (!root) return;
    const S = state = {
      airfields: readSavedAirfields(),
      radiusNm: null,
      when: 'now', cat: 'all', keyword: '', selected: null, base: 'map', data: null, fields: airfieldIndex(null),
      map: null, layer: null, shapes: new Map(), halos: new Map(), rows: [], now: Date.now(), abort: new AbortController(),
      tiles: null
    };
    paintAirfields(S);
    bindFilters(S);
    S.expanded = false;
    const exp = document.getElementById('nm-expand');
    if (exp) exp.addEventListener('click', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      setExpanded(S, !S.expanded);
    });
    S._onKey = ev => {
      if (ev.key === 'Escape' && S.expanded) { ev.preventDefault(); setExpanded(S, false); }
    };
    document.addEventListener('keydown', S._onKey);
    S._onResize = () => { if (S.expanded && S.map) { try { S.map.invalidateSize(); } catch (_) {} } };
    window.addEventListener('resize', S._onResize);
    const back = document.getElementById('nm-back-map');
    if (back) back.addEventListener('click', () => scrollToMap(true));
    const onScroll = S._onScroll = () => {
      if (state !== S || !back) return;
      const wrap = document.getElementById('nm-mapwrap');
      const show = !S.expanded && !!(wrap && shouldShowBackToMap(wrap.getBoundingClientRect().bottom));
      back.hidden = !show;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    const msg = document.getElementById('nm-mapmsg');
    try {
      await loadLeaflet();
      const map = S.map = L.map('nm-map', { renderer: L.svg({ padding: 0.5 }), zoomControl: true, attributionControl: true, minZoom: 5, maxZoom: 18, zoomSnap: 0.25 })
        .fitBounds(UK_FIT, { animate: false, padding: [8, 8] });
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
      map.on('zoomend', () => syncCircleStyles(S));
      map.on('popupopen', ev => {
        const root = ev.popup && ev.popup.getElement && ev.popup.getElement();
        const btn = root && root.querySelector('.nm-pop-go');
        if (!btn || btn._nmBound) return;
        btn._nmBound = true;
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          if (S.map && S.map.closePopup) S.map.closePopup();
          setTimeout(() => scrollToMap(true), 40);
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
    try { if (S._onScroll) window.removeEventListener('scroll', S._onScroll); } catch (_) {}
    try { if (S._onKey) document.removeEventListener('keydown', S._onKey); } catch (_) {}
    try { if (S._onResize) window.removeEventListener('resize', S._onResize); } catch (_) {}
    try { document.documentElement.classList.remove('nm-map-open'); } catch (_) {}
    try { if (S.map) { S.map.remove(); } } catch (_) {}
  }

  window.NotamsUI = { view, mount, unmount, _t: { formatLimit, heightLine, ukWhen, badgeOf, colourOf, metresPerPx, styleFor, overlapsWindow, nmBetween, matchesKeyword, addAirfield, removeAirfield, readSavedAirfields, writeSavedAirfields, isAllUkView, shouldPlotCircle, annotate, filtered, searchAirfields, selectedPanelHtml, shouldShowBackToMap, geometryOf, AF_KEY, UK_FIT, WIDE_NM, parseUsed: true } };
})();
