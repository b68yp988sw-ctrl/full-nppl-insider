/* Go / caution / no-go flying check for the Live weather page (27 Nov 2026).
 * The rating AND the plain-English summary are worked out here in the app, by fixed rules and fixed sentence
 * templates, from Open-Meteo forecast numbers (Met Office seamless model: UK 2 km for about the first 2 days, then
 * global 10 km) and the pilot's own limits (Settings). No AI and no server: it works with only the forecast download.
 * (Christopher's choice, 27 Nov 2026: Grok is used only for Met Office warning summaries, not for this check.) */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // v44 (1 Dec 2026): the check is for the airfield chosen on the Live weather page (WxAirfield), default Booker (EGTB).
  const BOOKER = { lat: 51.61167, lon: -0.80833, name: 'Wycombe Air Park (Booker)', icao: 'EGTB' };
  const WA = () => typeof WxAirfield !== 'undefined' ? WxAirfield : null;
  const AFC = () => WA() ? WA().get() : BOOKER;
  const afShort = () => WA() ? WA().short(AFC()) : 'Booker';
  const NM_LAT = 10 * 1.852 / 111.2;                       // 10 nautical miles (NM) in degrees of latitude
  function makeArea(a, tag) {
    const NM_LON = NM_LAT / Math.cos(a.lat * Math.PI / 180);
    return [
      { lat: a.lat, lon: a.lon, name: a.name, icao: a.icao, tag },
      { lat: a.lat + NM_LAT, lon: a.lon, tag: '10 NM north' }, { lat: a.lat, lon: a.lon + NM_LON, tag: '10 NM east' },
      { lat: a.lat - NM_LAT, lon: a.lon, tag: '10 NM south' }, { lat: a.lat, lon: a.lon - NM_LON, tag: '10 NM west' }
    ];
  }
  let AREA = makeArea(AFC(), afShort());
  const ukTime = ms => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  const ukDay = ms => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
  const ukYmd = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const ft = m => Math.round(m * 3.28084);
  const ftR = f => f >= 1000 ? Math.round(f / 100) * 100 : Math.round(f / 50) * 50;
  const p3 = n => String(Math.round(n) % 360 || 360).padStart(3, '0');
  const n0 = x => Math.round(x).toLocaleString('en-GB');

  /* ---------- NPPL INSIDER server address (used only by the Met Office warnings layer, wx-warnings.js) ---------- */
  const DEFAULT_SERVER = ''; // set to the Cloudflare Worker address once it is deployed, e.g. https://nppl-insider-ai.<name>.workers.dev
  const SERVER_KEY = 'nppl_ai_server';
  window.NpplAI = {
    serverUrl() { try { return (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER || '').trim().replace(/\/$/, ''); } catch (_) { return DEFAULT_SERVER; } },
    setServerUrl(u) { try { if (u) localStorage.setItem(SERVER_KEY, u.trim()); else localStorage.removeItem(SERVER_KEY); } catch (_) {} }
  };

  /* ---------- Pilot limits (examples, editable in Settings) ---------- */
  const LIM_KEY = 'nppl_fly_limits';
  const DEFAULTS = { wind: 15, gust: 20, spread: 10, xwind: 10, cloud: 1500, vis: 5, alt: 3000 };
  const FIELDS = [
    ['wind', 'Highest mean wind', 'knots (kt)', 5, 40, 1],
    ['gust', 'Highest gust', 'knots (kt)', 5, 50, 1],
    ['spread', 'Largest gust spread (gust minus mean wind)', 'knots (kt)', 2, 30, 1],
    ['xwind', 'Highest crosswind on the runway', 'knots (kt)', 2, 25, 1],
    ['cloud', 'Lowest cloud base', 'feet (ft) above ground', 500, 5000, 100],
    ['vis', 'Lowest visibility', 'kilometres (km)', 1, 10, 1],
    ['alt', 'Highest altitude you plan to fly (for the freezing level check)', 'feet (ft)', 500, 10000, 100]
  ];
  function limits() {
    let s = {}; try { s = JSON.parse(localStorage.getItem(LIM_KEY) || '{}') || {}; } catch (_) {}
    const o = { ...DEFAULTS };
    Object.keys(DEFAULTS).forEach(k => { const v = Number(s[k]); if (isFinite(v) && v > 0) o[k] = v; });
    o.custom = Object.keys(DEFAULTS).some(k => o[k] !== DEFAULTS[k]);
    return o;
  }

  function settingsHtml() {
    const L = limits();
    const srv = NpplAI.serverUrl();
    return `
      <div class="card fc-set" id="fc-set">
        <h3>My flying limits (go / no-go check)</h3>
        <p class="fc-set-hint">The Live weather page compares the forecast with these limits. The numbers already filled in are <b>examples only, not rules</b>. Set your own with your instructor, for your aircraft and your experience. "Caution" shows when the forecast is within 3 knots (kt) of a wind limit, 500 feet (ft) of the cloud limit or 2 kilometres (km) of the visibility limit.</p>
        ${FIELDS.map(([k, label, unit, mn, mx, st]) => `
          <label class="fc-set-row"><span>${esc(label)}<small>${esc(unit)} · example ${n0(DEFAULTS[k])}</small></span>
          <input type="number" inputmode="numeric" id="fc-lim-${k}" min="${mn}" max="${mx}" step="${st}" value="${L[k]}"></label>`).join('')}
        <button type="button" class="btn btn-primary" id="fc-lim-save" style="margin-top:12px">Save my limits</button>
        <button type="button" class="btn btn-secondary" id="fc-lim-reset" style="margin-top:10px">Put the examples back</button>
        <p class="backup-msg" id="fc-lim-msg" hidden></p>
      </div>
      <div class="card fc-set">
        <h3>Live Met Office warnings and Grok summaries</h3>
        <p class="fc-set-hint">Live Met Office Weather Warnings, and a short plain-English summary of each one written by Grok (AI), come through the NPPL INSIDER server. Paste its address here once it is set up. Without it, live warnings stay off. The go / no-go check never uses Grok or the server.</p>
        <label class="fc-set-row fc-set-wide"><span>Server address<small>${srv ? 'Set' : 'Not set'}</small></span>
        <input type="url" id="fc-srv" placeholder="https://…workers.dev" value="${esc(srv)}" autocomplete="off" spellcheck="false"></label>
        <button type="button" class="btn btn-secondary" id="fc-srv-save" style="margin-top:12px">Save server address</button>
        <p class="backup-msg" id="fc-srv-msg" hidden></p>
      </div>`;
  }
  function bindSettings() {
    const save = document.getElementById('fc-lim-save'); if (!save) return;
    const msg = (id, t, ok) => { const m = document.getElementById(id); m.hidden = false; m.textContent = t; m.style.color = ok ? '#86efac' : '#fecaca'; };
    save.addEventListener('click', () => {
      const o = {}; let bad = '';
      FIELDS.forEach(([k, label, , mn, mx]) => { const v = Number(document.getElementById('fc-lim-' + k).value); if (!isFinite(v) || v < mn || v > mx) bad = bad || `${label}: use a number from ${mn} to ${mx}.`; else o[k] = v; });
      if (bad) return msg('fc-lim-msg', bad, false);
      try { localStorage.setItem(LIM_KEY, JSON.stringify(o)); msg('fc-lim-msg', 'Saved. The go / no-go check now uses your limits.', true); } catch (_) { msg('fc-lim-msg', 'Could not save on this device.', false); }
    });
    document.getElementById('fc-lim-reset').addEventListener('click', () => {
      try { localStorage.removeItem(LIM_KEY); } catch (_) {}
      FIELDS.forEach(([k]) => { document.getElementById('fc-lim-' + k).value = DEFAULTS[k]; });
      msg('fc-lim-msg', 'Examples put back.', true);
    });
    document.getElementById('fc-srv-save').addEventListener('click', () => {
      const v = document.getElementById('fc-srv').value.trim();
      if (v && !/^https:\/\/[^\s/]+/.test(v)) return msg('fc-srv-msg', 'The address must start with https://', false);
      NpplAI.setServerUrl(v); msg('fc-srv-msg', v ? 'Saved.' : 'Removed. Live warnings and Grok summaries are off.', true);
    });
  }

  /* ---------- forecast data ----------
   * Exact point forecast for the chosen airfield (and, if chosen, 4 points 10 NM away), from two named Met Office models fetched
   * side by side, so every hour says which model it came from:
   *   UKV = Met Office UK 2 km model (ukmo_uk_deterministic_2km), about the next 2.5 days, hourly runs;
   *   GLOBAL = Met Office global 10 km model (ukmo_global_deterministic_10km), used only for hours the UK 2 km model doesn't cover.
   * Run (start) times come from Open-Meteo's model metadata files. The global model gives no cloud base or freezing level. */
  const FC_KEY = 'nppl_fly_fc_v2';
  const MODELS = { ukv: 'ukmo_uk_deterministic_2km', glob: 'ukmo_global_deterministic_10km' };
  const MODEL_NAME = { ukv: 'Met Office UK 2 km model (UKV)', glob: 'Met Office global 10 km model' };
  const VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'cloud_base', 'cloud_cover_low', 'visibility', 'precipitation', 'weather_code', 'freezing_level_height', 'temperature_2m', 'dew_point_2m'];
  const UKV_ONLY = ['cloud_base', 'freezing_level_height'];
  async function getJSON(url, ms) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), ms || 15000);
    try { const r = await fetch(url, { cache: 'no-store', signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    finally { clearTimeout(to); }
  }
  /* Merge the two models hour by hour: UK 2 km where it has a value, otherwise global 10 km. */
  function mergeModels(h) {
    const n = h.time.length, out = { src: new Array(n).fill(null) };
    VARS.forEach(v => { out[v] = new Array(n).fill(null); });
    for (let i = 0; i < n; i++) {
      const ukv = h[`wind_speed_10m_${MODELS.ukv}`] && h[`wind_speed_10m_${MODELS.ukv}`][i] != null;
      const gl = h[`wind_speed_10m_${MODELS.glob}`] && h[`wind_speed_10m_${MODELS.glob}`][i] != null;
      out.src[i] = ukv ? 'ukv' : gl ? 'glob' : null;
      VARS.forEach(v => {
        const a = h[`${v}_${MODELS.ukv}`], b = h[`${v}_${MODELS.glob}`];
        out[v][i] = ukv ? (a ? a[i] : null) : (gl && !UKV_ONLY.includes(v) && b ? b[i] : null);
      });
    }
    return out;
  }
  async function loadData(force) {
    const icao = AREA[0].icao;
    if (!force) { try { const c = JSON.parse(sessionStorage.getItem(FC_KEY) || 'null'); if (c && c.icao === icao && Date.now() - c.at < 30 * 60000) return c.d; } catch (_) {} }
    const lat = AREA.map(p => p.lat.toFixed(4)).join(','), lon = AREA.map(p => p.lon.toFixed(4)).join(',');
    const meta = m => getJSON(`https://api.open-meteo.com/data/${m}/static/meta.json`).catch(() => null);
    const [uk, bm, mu, mg] = await Promise.all([
      getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=${VARS.join(',')}&daily=sunrise,sunset&models=${MODELS.ukv},${MODELS.glob}&wind_speed_unit=kn&timezone=Europe%2FLondon&forecast_days=3`),
      getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${AREA[0].lat}&longitude=${AREA[0].lon}&hourly=precipitation_probability&timezone=Europe%2FLondon&forecast_days=3`).catch(() => null),
      meta(MODELS.ukv), meta(MODELS.glob)
    ]);
    const arr = Array.isArray(uk) ? uk : [uk];
    const off = (arr[0].utc_offset_seconds || 0) * 1000;
    const toMs = t => Date.parse(t + (t.length === 16 ? ':00Z' : 'Z')) - off;
    const dl = arr[0].daily, pickD = k => dl[k] || dl[`${k}_${MODELS.ukv}`] || dl[`${k}_${MODELS.glob}`];
    const sr = pickD('sunrise'), ss = pickD('sunset');
    const sunArr = dl.time.map((t, i) => ({ ymd: t, rise: sr && sr[i] ? toMs(sr[i]) : null, set: ss && ss[i] ? toMs(ss[i]) : null })).filter(x => x.rise != null && x.set != null);
    const run = m => m && m.last_run_initialisation_time ? { init: m.last_run_initialisation_time * 1000, avail: (m.last_run_availability_time || 0) * 1000 } : null;
    const d = {
      times: arr[0].hourly.time.map(toMs),
      pts: arr.map(o => mergeModels(o.hourly)),
      sun: sunArr,
      prob: bm ? { times: bm.hourly.time.map(t => Date.parse(t + ':00Z') - (bm.utc_offset_seconds || 0) * 1000), v: bm.hourly.precipitation_probability } : null,
      runs: { ukv: run(mu), glob: run(mg) },
      at: Date.now()
    };
    try { sessionStorage.setItem(FC_KEY, JSON.stringify({ at: Date.now(), icao, d })); } catch (_) {}
    return d;
  }

  /* ---------- runways (true headings) ----------
   * For the chosen airfield: AirfieldWeather's runway list (UK AIP AD 2.12 true bearings, or threshold co-ordinates),
   * then the AD 2.12 true bearings in data/wx-airfields.js, then the app's circuit data. None: the crosswind row says
   * "runway data missing" (nothing is made up). Grass and hard runways on the same line are shown once. */
  function runways() {
    const out = [], seen = {}, icao = AREA[0].icao || 'EGTB';
    const add = (a, ha, b, hb) => { a = String(a).replace(/G$/, ''); b = String(b).replace(/G$/, ''); const k = a + '/' + b; if (seen[k] || !isFinite(ha) || !isFinite(hb)) return; seen[k] = 1; out.push({ ids: k, ends: [{ id: a, hdg: ha }, { id: b, hdg: hb }] }); };
    try {
      const pairs = WA() ? WA().runwayPairs(AFC()) : (typeof AirfieldWeather !== 'undefined' && AirfieldWeather._t && AirfieldWeather._t.runways ? AirfieldWeather._t.runways(icao) : []);
      pairs.forEach(p => add(p[0].id, p[0].hdg, p[1].id, p[1].hdg));
    } catch (_) {}
    if (!out.length) try { ((typeof CIRCUIT_DIAGRAMS !== 'undefined' && CIRCUIT_DIAGRAMS[icao] && CIRCUIT_DIAGRAMS[icao].rwy) || []).forEach(x => add(x.a, parseFloat(x.ha), x.b, parseFloat(x.hb))); } catch (_) {}
    return out;
  }
  /* Wind components on a runway. dir = where the wind blows FROM, degrees true. head > 0 headwind, < 0 tailwind. */
  function components(dir, spd, hdg) {
    const a = (dir - hdg) * Math.PI / 180;
    const s = Math.sin(a);
    return { head: spd * Math.cos(a), cross: Math.abs(spd * s), side: s > 1e-9 ? 'right' : s < -1e-9 ? 'left' : 'none' };
  }

  /* ---------- METAR and TAF: the airfield's own if it publishes them, otherwise the nearest reporting station ---------- */
  async function loadObs(force) {
    if (!WA()) return null;
    const a = AFC(), r = await WA().metarFor(a, force);
    if (!r) return null;
    const s = r.s;
    return { icao: r.icao, name: r.name, nm: r.nm, own: r.own, metar: s.metar, taf: s.taf ? parseTafSegs(s.taf) : null, tafRaw: s.taf || null, fetched: s.fetched, forIcao: a.icao };
  }
  /* TAF into time segments with the worst wind, visibility, cloud ceiling and weather in each. */
  function parseTafSegs(raw) {
    if (typeof AirfieldWeather === 'undefined') return null;
    const { groups, dToDate } = AirfieldWeather._t; if (!groups || !dToDate) return null;
    const toks = raw.replace(/=\s*$/, '').trim().split(/\s+/);
    if (toks.includes('CNL') || toks.includes('NIL')) return null;
    let i = 0; while (/^(TAF|AMD|COR)$/.test(toks[i])) i++;
    i++; const issued = /^(\d{2})(\d{2})(\d{2})Z$/.exec(toks[i]); if (issued) i++;
    const per = s => { const m = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/.exec(s || ''); return m ? [+dToDate(+m[1], +m[2], 0), +dToDate(+m[3], +m[4], 0)] : null; };
    const valid = per(toks[i]); if (!valid) return null; i++;
    const segs = []; let cur = { kind: 'main', from: valid[0], to: valid[1], toks: [] };
    for (let k = i; k < toks.length; k++) {
      const t = toks[k]; let m;
      if ((m = /^FM(\d{2})(\d{2})(\d{2})$/.exec(t))) { segs.push(cur); const f = +dToDate(+m[1], +m[2], +m[3]); segs.forEach(s => { if (s.kind === 'main' || s.kind === 'FM') s.to = Math.min(s.to, f); }); cur = { kind: 'FM', from: f, to: valid[1], toks: [] }; }
      else if (/^(TEMPO|BECMG|PROB30|PROB40)$/.test(t)) {
        segs.push(cur); let kind = t;
        if (/^PROB/.test(t) && toks[k + 1] === 'TEMPO') { kind += ' TEMPO'; k++; }
        const p = per(toks[k + 1]); if (p) k++;
        // BECMG: the change may happen any time in its period and then lasts to the end of the TAF
        cur = { kind, from: p ? p[0] : valid[0], to: p ? (t === 'BECMG' ? valid[1] : p[1]) : valid[1], toks: [] };
      } else cur.toks.push(t);
    }
    segs.push(cur);
    const ceil = cl => { const c = cl.filter(x => /BKN|OVC|VV/.test(x.c) && x.ft != null).map(x => x.ft); return c.length ? Math.min(...c) : null; };
    return { issued: issued ? +dToDate(+issued[1], +issued[2], +issued[3]) : null, valid, segs: segs.filter(s => s.toks.length).map(s => {
      const g = groups(s.toks); const txt = s.toks.join(' ');
      return { kind: s.kind, from: s.from, to: s.to, wind: g.wind, vis: g.cavok ? 10000 : g.vis, ceil: g.cavok ? null : ceil(g.cloud), ts: /TS/.test(txt), frz: /\bFZ/.test(txt), snow: /SN\b|SG|PL|GR/.test(txt), raw: txt };
    }) };
  }

  /* ---------- rules (pure: everything comes in through the arguments, so it can be unit-tested) ----------
   * d      forecast data from loadData()
   * startMs, hours  the planned flying window (every forecast hour that starts inside it is checked; worst value wins)
   * useArea true = the airfield plus 4 points 10 NM away for wind, cloud, visibility, rain and freezing level
   * L      pilot limits
   * ext    { runways, warnings: null (not checked) | [hits], obs: null | nearest METAR/TAF, now } */
  const THUNDER = [95, 96, 99], FREEZING = [56, 57, 66, 67], SNOW = [71, 73, 75, 77, 85, 86];
  const RAINISH = [51, 53, 55, 61, 63, 65, 80, 81, 82];
  const STATUS_RANK = { ok: 0, info: 0, unchecked: 0, unknown: 1, caution: 2, nogo: 3 };
  const NA = 'Not available';
  const visTxt = m => m >= 10000 ? '10 km or more' : m >= 5000 ? `${Math.round(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 50) * 50} metres`;
  const DEWPT_FT_PER_C = 400; // common rule of thumb: cloud base (ft) ≈ (temperature − dew point) × 400; rough, mainly for cumulus

  function compute(d, startMs, hours, useArea, L, ext) {
    ext = ext || {};
    const now = ext.now != null ? ext.now : Date.now();
    const endMs = startMs + hours * 3600000;
    const idx = []; d.times.forEach((t, i) => { if (t >= startMs && t < endMs) idx.push(i); });
    if (!idx.length) return null;
    const place = AREA[0].tag;
    const pts = (useArea ? d.pts : d.pts.slice(0, 1)).map((h, i) => ({ h, tag: AREA[i] ? AREA[i].tag : 'point ' + i }));
    const F = [];
    const where = b => b ? ` at ${ukTime(d.times[b.i])}${useArea ? `, ${b.tag}` : ''}` : '';
    const worst = (fn, pick) => { let best = null; idx.forEach(i => pts.forEach(p => { const v = fn(p.h, i); if (v == null || !isFinite(v)) return; if (!best || pick(v, best.v)) best = { v, i, tag: p.tag }; })); return best; };
    const missingAny = key => idx.some(i => pts.some(p => p.h[key][i] == null));
    const hi = (a, b) => a > b, lo = (a, b) => a < b;

    // 0. data source and freshness
    const srcs = [...new Set(idx.map(i => d.pts[0].src[i]).filter(Boolean))];
    const runTxt = k => d.runs && d.runs[k] ? `run of ${ukDay(d.runs[k].init)} ${ukTime(d.runs[k].init)} UK time` : 'run time not available';
    const age = k => d.runs && d.runs[k] ? now - d.runs[k].init : null;
    const staleRun = srcs.some(k => { const a = age(k); return a != null && a > (k === 'ukv' ? 12 : 24) * 3600000; });
    const staleDl = d.at != null && now - d.at > 3 * 3600000;
    F.push({ id: 'data', label: 'Forecast used', status: !srcs.length ? 'unknown' : (staleRun || staleDl) ? 'unknown' : 'info',
      text: !srcs.length ? `${NA}: no model covers this time` : srcs.map(k => `${MODEL_NAME[k]}, ${runTxt(k)}`).join('; then ') + ` · exact point forecast for ${place}${useArea ? ' and the 4 area points' : ''}${staleRun ? '. This model run is old: treat as not available' : ''}${staleDl ? '. Downloaded over 3 hours ago: tap Refresh' : ''}` });

    // 1-3. wind, gusts, gust spread
    const lim3 = (v, lim) => v > lim ? 'nogo' : v > lim - 3 ? 'caution' : 'ok';
    const w = worst((h, i) => h.wind_speed_10m[i], hi);
    F.push(w ? { id: 'wind', label: 'Mean wind', value: Math.round(w.v), unit: 'kt', limit: L.wind, status: lim3(Math.round(w.v), L.wind), text: Math.round(w.v) === 0 ? `calm${where(w)}` : `up to ${Math.round(w.v)} kt${where(w)}` }
      : { id: 'wind', label: 'Mean wind', value: null, unit: 'kt', limit: L.wind, status: 'unknown', text: NA });
    const g = worst((h, i) => h.wind_gusts_10m[i], hi);
    F.push(g ? { id: 'gust', label: 'Gusts', value: Math.round(g.v), unit: 'kt', limit: L.gust, status: lim3(Math.round(g.v), L.gust), text: `up to ${Math.round(g.v)} kt${where(g)}` }
      : { id: 'gust', label: 'Gusts', value: null, unit: 'kt', limit: L.gust, status: 'unknown', text: NA });
    const s = worst((h, i) => (h.wind_gusts_10m[i] != null && h.wind_speed_10m[i] != null) ? h.wind_gusts_10m[i] - h.wind_speed_10m[i] : null, hi);
    F.push(s ? { id: 'spread', label: 'Gust spread', value: Math.round(s.v), unit: 'kt', limit: L.spread, status: lim3(Math.round(s.v), L.spread), text: `gusts up to ${Math.round(s.v)} kt above the mean wind${where(s)}` }
      : { id: 'spread', label: 'Gust spread', value: null, unit: 'kt', limit: L.spread, status: 'unknown', text: NA });

    // 4. crosswind and headwind on every runway end, airfield point, sustained wind and gusts, worst hour in the window
    const rws = ext.runways || [];
    const ends = [];
    rws.forEach(r => r.ends.forEach(e => ends.push({ rw: r.ids, id: e.id, hdg: e.hdg, xMax: null, xgMax: null, headMin: null, side: null, xAt: null })));
    let bestHourX = null, bestHourXg = null, hoursOk = 0; // per hour, the pilot can use the runway end with the least crosswind / most headwind
    idx.forEach(i => {
      const h = d.pts[0], dir = h.wind_direction_10m[i], sp = h.wind_speed_10m[i], gu = h.wind_gusts_10m[i];
      if (dir == null || sp == null || !ends.length) return;
      hoursOk++;
      let hourBest = null;
      ends.forEach(e => {
        const c = components(dir, sp, e.hdg), cg = gu != null ? components(dir, gu, e.hdg) : null;
        const x = Math.round(c.cross), xg = cg ? Math.round(cg.cross) : null, hd = Math.round(c.head);
        if (e.xMax == null || x > e.xMax) { e.xMax = x; e.side = c.side; e.xAt = d.times[i]; }
        if (xg != null && (e.xgMax == null || xg > e.xgMax)) e.xgMax = xg;
        if (e.headMin == null || hd < e.headMin) e.headMin = hd;
        if (c.head >= -0.5 && (!hourBest || x < hourBest.x || (x === hourBest.x && hd > hourBest.hd))) hourBest = { x, xg, hd, e, i, side: c.side };
      });
      if (hourBest) {
        if (!bestHourX || hourBest.x > bestHourX.x) bestHourX = hourBest;
        if (hourBest.xg != null && (!bestHourXg || hourBest.xg > bestHourXg.xg)) bestHourXg = hourBest;
      }
    });
    let rw = null;
    if (bestHourX) {
      const x = bestHourX.x, xg = bestHourXg ? bestHourXg.xg : null;
      const st = x > L.xwind ? 'nogo' : (x > L.xwind - 3 || (xg != null && xg > L.xwind)) ? 'caution' : 'ok';
      rw = { end: bestHourX.e.id, hdg: Math.round(bestHourX.e.hdg), crossKt: x, gustCrossKt: xg, headKt: bestHourX.hd, side: bestHourX.side, at: d.times[bestHourX.i], ends };
      F.push({ id: 'xwind', label: 'Crosswind', value: x, gust: xg, unit: 'kt', limit: L.xwind, status: st, ends,
        text: x === 0 && (xg == null || xg === 0) ? 'no crosswind on the best runway' : `${x} kt${xg != null ? ` (${xg} kt in gusts)` : ''} on the best runway, ${rw.end} (${p3(rw.hdg)}° true heading), at ${ukTime(rw.at)}` });
    } else F.push({ id: 'xwind', label: 'Crosswind', value: null, unit: 'kt', limit: L.xwind, status: 'unknown', text: !ends.length ? `${NA}: runway data missing` : `${NA}: wind not forecast` });

    // 5. cloud base: model cloud base (UK 2 km) where there is 20% or more low cloud; otherwise estimated from dew point spread
    let cbMissing = false, cbEst = false;
    const cb = worst((h, i) => {
      if (h.cloud_cover_low[i] == null) { cbMissing = true; return null; }
      if (h.cloud_cover_low[i] < 20) return null;
      if (h.cloud_base[i] != null) return ft(h.cloud_base[i]);
      if (h.temperature_2m[i] != null && h.dew_point_2m[i] != null) { cbEst = true; return Math.max(0, (h.temperature_2m[i] - h.dew_point_2m[i]) * DEWPT_FT_PER_C); }
      cbMissing = true; return null;
    }, lo);
    if (cb) {
      const howTxt = (cbEst ? ' (estimated from temperature and dew point for hours without a model cloud base)' : ' (model estimate)');
      F.push({ id: 'cloud', label: 'Cloud base', value: ftR(cb.v), unit: 'ft', limit: L.cloud, estimated: cbEst, status: cb.v < L.cloud ? 'nogo' : cb.v < L.cloud + 500 ? 'caution' : (cbMissing ? 'unknown' : 'ok'),
        text: (cb.v < 500 ? `below 500 ft (very low cloud or fog)` : `lowest about ${n0(ftR(cb.v))} ft above ground`) + where(cb) + howTxt + (cbMissing ? `. Some hours: ${NA}` : '') });
    } else if (cbMissing) F.push({ id: 'cloud', label: 'Cloud base', value: null, unit: 'ft', limit: L.cloud, status: 'unknown', text: NA });
    else F.push({ id: 'cloud', label: 'Cloud base', value: null, unit: 'ft', limit: L.cloud, status: 'ok', text: 'little or no low cloud forecast (under 20% cover)' });

    // 6. visibility
    const v = worst((h, i) => h.visibility[i], lo);
    F.push(v ? { id: 'vis', label: 'Visibility', value: Math.round(v.v / 100) / 10, unit: 'km', limit: L.vis, status: v.v < L.vis * 1000 ? 'nogo' : v.v < (L.vis + 2) * 1000 ? 'caution' : (missingAny('visibility') ? 'unknown' : 'ok'), text: v.v >= 10000 ? '10 km or more' : `lowest ${visTxt(v.v)}${where(v)}` }
      : { id: 'vis', label: 'Visibility', value: null, unit: 'km', limit: L.vis, status: 'unknown', text: NA });

    // 7. rain, showers, thunder, snow, freezing rain
    const pr = worst((h, i) => h.precipitation[i], hi);
    const codes = []; idx.forEach(i => pts.forEach(p => { const c = p.h.weather_code[i]; if (c != null) codes.push(c); }));
    let pmax = null; if (d.prob) d.prob.times.forEach((t, i) => { if (t >= startMs && t < endMs && d.prob.v[i] != null) pmax = Math.max(pmax ?? 0, d.prob.v[i]); });
    let rs = 'ok'; const rt = [];
    if (codes.some(c => THUNDER.includes(c))) { rs = 'nogo'; rt.push('thunderstorms forecast'); }
    if (codes.some(c => FREEZING.includes(c))) { rs = 'nogo'; rt.push('freezing rain or drizzle forecast'); }
    if (codes.some(c => SNOW.includes(c))) { rs = 'nogo'; rt.push('snow forecast'); }
    if (pr && pr.v >= 2) { rs = 'nogo'; rt.push(`heavy rain, up to ${pr.v.toFixed(1)} millimetres (mm) an hour${where(pr)}`); }
    else if (pr && pr.v >= 0.2) { if (rs === 'ok') rs = 'caution'; rt.push(`rain, up to ${pr.v.toFixed(1)} millimetres (mm) an hour${where(pr)}`); }
    else if (codes.some(c => RAINISH.includes(c))) { if (rs === 'ok') rs = 'caution'; rt.push('drizzle or light rain forecast'); }
    if (pmax != null && pmax >= 40) { if (rs === 'ok') rs = 'caution'; rt.push(`${pmax}% chance of rain at ${place}`); }
    const anyRain = pr || codes.length;
    F.push({ id: 'rain', label: 'Rain and storms', value: pr ? Math.round(pr.v * 10) / 10 : null, unit: 'mm/h', limit: null, chance: pmax, status: anyRain ? rs : 'unknown',
      text: anyRain ? (rt.length ? rt.join('; ') : `dry${pmax != null ? ` (${pmax}% chance of rain at ${place})` : ''}`) : NA });

    // 8. freezing level (UK 2 km model only; metres above sea level)
    const fz = worst((h, i) => h.freezing_level_height[i] != null ? ft(h.freezing_level_height[i]) : null, lo);
    const fzMissing = missingAny('freezing_level_height');
    if (fz) {
      const moist = (pr && pr.v > 0) || idx.some(i => pts.some(p => (p.h.cloud_cover_low[i] ?? 0) >= 50));
      const st = fz.v <= L.alt && moist ? 'nogo' : fz.v < L.alt + 1000 ? 'caution' : (fzMissing ? 'unknown' : 'ok');
      F.push({ id: 'freeze', label: 'Freezing level', value: ftR(fz.v), unit: 'ft', limit: L.alt, status: st,
        text: `lowest about ${n0(ftR(fz.v))} ft above mean sea level (AMSL)${where(fz)}; you plan up to ${n0(L.alt)} ft${st === 'nogo' ? ', with rain or cloud about: risk of airframe icing' : st === 'caution' ? ': close to the freezing level' : ''}${fzMissing ? `. Some hours: ${NA}` : ''}` });
    } else F.push({ id: 'freeze', label: 'Freezing level', value: null, unit: 'ft', limit: L.alt, status: 'unknown', text: `${NA} (the Met Office global model does not give it). Check the Met Office Form 215` });

    // 9. daylight
    const sun = d.sun.find(x => x.ymd === ukYmd(startMs));
    if (sun) {
      const out = startMs < sun.rise || endMs > sun.set, close = endMs > sun.set - 45 * 60000;
      F.push({ id: 'daylight', label: 'Daylight', status: out ? 'nogo' : close ? 'caution' : 'ok', sunrise: sun.rise, sunset: sun.set,
        text: `${out ? 'your flight goes outside daylight; ' : close ? 'you land within 45 minutes of sunset; ' : ''}sunrise ${ukTime(sun.rise)}, sunset ${ukTime(sun.set)} UK time` });
    } else F.push({ id: 'daylight', label: 'Daylight', status: 'unknown', text: NA });

    // 10. Met Office Weather Warnings
    if (Array.isArray(ext.warnings)) {
      const rank = { RED: 3, AMBER: 2, YELLOW: 1 };
      const hits = ext.warnings.slice().sort((a, b) => (rank[b.level] || 0) - (rank[a.level] || 0));
      F.push({ id: 'warn', label: 'Met Office warnings', status: !hits.length ? 'ok' : hits[0].level === 'YELLOW' ? 'caution' : 'nogo', text: hits.length ? hits.map(h => h.line).join('; ') : 'none in force for this area and time' });
    } else F.push({ id: 'warn', label: 'Met Office warnings', status: 'unchecked', text: 'not checked here (live warnings are not switched on); check the Met Office warnings page' });

    // 11. cross-check with the nearest real report (METAR) and airport forecast (TAF)
    const ob = ext.obs;
    const mLab = ob && ob.own ? `METAR (weather report) for ${place}` : 'Nearest METAR (weather report)';
    if (!ob) F.push({ id: 'metar', label: mLab, status: 'unknown', text: NA });
    else {
      const m = ob.metar, ageMin = m.time ? Math.round((now - +new Date(m.time)) / 60000) : null;
      const head = `${ob.name} (${ob.icao}), ${ob.own ? "the airfield's own report" : `${Math.round(ob.nm)} nautical miles (NM) away`}, ${ageMin != null ? `${ageMin} minutes old` : 'age not known'}`;
      if (ageMin == null || ageMin > 90) F.push({ id: 'metar', label: mLab, status: 'unknown', text: `${head}: too old to use. ${NA}` });
      else if (startMs - now > 3 * 3600000) F.push({ id: 'metar', label: mLab, status: 'info', text: `${head}. It describes now, so it is not compared with a flight more than 3 hours ahead` });
      else {
        const k = d.times.findIndex((t, i) => t <= now && (d.times[i + 1] == null || d.times[i + 1] > now));
        const h = d.pts[0], diffs = [];
        if (k >= 0) {
          const mw = m.wind;
          if (mw && h.wind_speed_10m[k] != null) {
            if (Math.abs(mw.spd - h.wind_speed_10m[k]) >= 8) diffs.push(`wind ${mw.spd} kt reported, ${Math.round(h.wind_speed_10m[k])} kt forecast`);
            if (mw.dir != null && h.wind_direction_10m[k] != null && mw.spd >= 6 && h.wind_speed_10m[k] >= 6) { const dd = Math.abs(((mw.dir - h.wind_direction_10m[k]) + 540) % 360 - 180); if (dd >= 60) diffs.push(`wind from ${p3(mw.dir)}° true reported, ${p3(h.wind_direction_10m[k])}° true forecast`); }
            if (mw.gust != null && (h.wind_gusts_10m[k] == null || mw.gust - h.wind_gusts_10m[k] >= 8)) diffs.push(`gusts ${mw.gust} kt reported${h.wind_gusts_10m[k] != null ? `, ${Math.round(h.wind_gusts_10m[k])} kt forecast` : ''}`);
          }
          if (m.vis != null && m.vis < L.vis * 1000 && (h.visibility[k] == null || h.visibility[k] >= L.vis * 1000)) diffs.push(`visibility ${visTxt(m.vis)} reported, below your limit`);
          if (m.ceil != null && m.ceil < L.cloud) { const mb = h.cloud_base[k] != null ? ft(h.cloud_base[k]) : null; if (mb == null || mb >= L.cloud) diffs.push(`cloud ceiling ${n0(m.ceil)} ft reported, below your limit`); }
        }
        F.push({ id: 'metar', label: mLab, status: k < 0 ? 'unknown' : diffs.length ? 'caution' : 'ok', diffs,
          text: `${head}. ${k < 0 ? `Model value for now: ${NA}` : diffs.length ? 'Disagrees with the forecast: ' + diffs.join('; ') : 'Agrees with the forecast for now'}` });
      }
      // TAF
      const tf = ob.taf;
      if (!tf) F.push({ id: 'taf', label: `TAF (airport forecast) for ${ob.icao}`, status: 'unknown', text: `${NA}: no TAF issued right now` });
      else if (endMs <= tf.valid[0] || startMs >= tf.valid[1]) F.push({ id: 'taf', label: `TAF (airport forecast) for ${ob.icao}`, status: 'unknown', text: `${NA} for this time (it runs ${ukTime(tf.valid[0])} ${ukDay(tf.valid[0])} to ${ukTime(tf.valid[1])} ${ukDay(tf.valid[1])} UK time)` });
      else {
        const segs = tf.segs.filter(sg => sg.from < endMs && sg.to > startMs);
        const flags = [];
        segs.forEach(sg => {
          const tag = sg.kind === 'main' || sg.kind === 'FM' ? '' : ` (${sg.kind.replace('PROB30', '30% chance').replace('PROB40', '40% chance').replace('TEMPO', 'temporarily').replace('BECMG', 'becoming')})`;
          if (sg.wind && sg.wind.spd > L.wind) flags.push(`wind ${sg.wind.spd} kt${tag}`);
          if (sg.wind && sg.wind.gust != null && sg.wind.gust > L.gust) flags.push(`gusts ${sg.wind.gust} kt${tag}`);
          if (sg.vis != null && sg.vis < L.vis * 1000) flags.push(`visibility ${visTxt(sg.vis)}${tag}`);
          if (sg.ceil != null && sg.ceil < L.cloud) flags.push(`cloud ceiling ${n0(sg.ceil)} ft${tag}`);
          if (sg.ts) flags.push(`thunderstorms${tag}`);
          if (sg.frz) flags.push(`freezing precipitation${tag}`);
          if (sg.snow) flags.push(`snow or hail${tag}`);
        });
        const uniq = [...new Set(flags)];
        F.push({ id: 'taf', label: `TAF (airport forecast) for ${ob.icao}`, status: uniq.length ? 'caution' : 'ok', flags: uniq,
          text: `${ob.name}, issued ${tf.issued ? ukTime(tf.issued) + ' UK time' : 'time not known'}. ${uniq.length ? 'Outside your limits in this time: ' + uniq.join('; ') : 'Inside your limits for this time'}` });
      }
    }

    const worstRank = Math.max(...F.map(f => STATUS_RANK[f.status] || 0));
    const rating = worstRank >= 3 ? 'nogo' : worstRank >= 1 ? 'caution' : 'go';
    const bi = idx[0], hb = d.pts[0];
    return { rating, factors: F, runway: rw, startMs, endMs, hours, area: useArea, booker: { dir: hb.wind_direction_10m[bi], spd: hb.wind_speed_10m[bi], gust: hb.wind_gusts_10m[bi] }, limits: L };
  }

  const RATING = {
    go: { word: 'GO', sub: 'The forecast is inside all your limits', cls: 'go' },
    caution: { word: 'CAUTION', sub: 'Close to your limits, reports disagree, or some data is not available', cls: 'caution' },
    nogo: { word: 'NO-GO', sub: 'The forecast is outside at least one of your limits', cls: 'nogo' }
  };
  const DOT = { ok: 'Inside limit', caution: 'Caution', nogo: 'Outside limit', unknown: 'Not available', unchecked: 'Not checked', info: 'Info' };

  /* ---------- plain-English summary, written by the app from fixed templates (no AI) ---------- */
  const LIMTXT = f => f.limit == null ? '' : f.id === 'cloud' || f.id === 'freeze' ? `${n0(f.limit)} ft` : f.id === 'vis' ? `${f.limit} km` : `${f.limit} kt`;
  function sentence(f) {
    const lim = LIMTXT(f), over = f.status === 'nogo';
    switch (f.id) {
      case 'wind': return `Mean wind ${f.text}, ${over ? 'above' : 'close to'} your ${lim} limit.`;
      case 'gust': return `Gusts ${f.text}, ${over ? 'above' : 'close to'} your ${lim} limit.`;
      case 'spread': return `The wind is gusty: ${f.text}, ${over ? 'more than' : 'close to'} your ${lim} limit.`;
      case 'xwind': return over ? `Crosswind ${f.text}, above your ${lim} limit.` : f.gust != null && f.gust > f.limit ? `Crosswind ${f.text}; the gusts take it over your ${lim} limit.` : `Crosswind ${f.text}, close to your ${lim} limit.`;
      case 'cloud': return `Cloud base ${f.text}, ${over ? 'below' : 'close to'} your ${lim} limit.`;
      case 'vis': return `Visibility ${f.text}, ${over ? 'below' : 'close to'} your ${lim} limit.`;
      case 'rain': return `Rain and storms: ${f.text}.`;
      case 'freeze': return `Freezing level ${f.text}.`;
      case 'daylight': return `Daylight: ${f.text}.`;
      case 'warn': return `Met Office Weather Warning: ${f.text}.`;
      case 'metar': return `${f.label}: ${f.text}.`;
      case 'taf': return `${f.label}: ${f.text}.`;
      case 'data': return `Forecast: ${f.text}.`;
      default: return `${f.label}: ${f.text}.`;
    }
  }
  const SHORT = { data: 'the forecast', wind: 'mean wind', gust: 'gusts', spread: 'gust spread', xwind: 'crosswind', cloud: 'cloud base', vis: 'visibility', rain: 'rain', freeze: 'freezing level', daylight: 'daylight', warn: 'Met Office warnings', metar: 'the nearest METAR', taf: 'the nearest TAF' };
  function summary(r) {
    const bad = r.factors.filter(f => f.status === 'nogo'), warn = r.factors.filter(f => f.status === 'caution'), miss = r.factors.filter(f => f.status === 'unknown');
    const out = [];
    if (r.rating === 'go') out.push('Every item the app checked is inside your limits for the whole time you plan to fly.');
    if (bad.length) out.push(`${bad.length === 1 ? 'One item is' : bad.length + ' items are'} outside your limits.`, ...bad.map(sentence));
    if (warn.length) out.push(bad.length ? 'Also take care.' : `${warn.length === 1 ? 'One item needs' : warn.length + ' items need'} care.`, ...warn.map(sentence));
    if (miss.length) out.push(`Not available, so check these yourself: ${miss.map(f => SHORT[f.id] || f.label).join(', ')}.`);
    const wc = r.factors.find(f => f.id === 'warn');
    if (wc && wc.status === 'unchecked') out.push('Met Office Weather Warnings were not checked here, so look at the Met Office warnings page.');
    return out;
  }

  /* Summary as short groups: a lead line, then one bullet per item. */
  function summaryHtml(r) {
    const lines = summary(r), out = []; let ul = [];
    const flush = () => { if (ul.length) out.push(`<ul>${ul.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`); ul = []; };
    lines.forEach(x => { if (/^(One item|\d+ items|Also take care|Every item|Not available, so|Met Office Weather Warnings were not)/.test(x)) { flush(); out.push(`<p class="fcx-lead">${esc(x)}</p>`); } else ul.push(x); });
    flush();
    return out.join('');
  }

  /* ---------- UI ---------- */
  const DISCLAIMER = 'Guidance only. The decision to fly is yours. Check official Met Office forecasts (Form 214/215) and NOTAMs (Notices to Airmen).';
  let S = null;
  function panelHtml() {
    return `<section class="lw-card fcx" id="lw-go" hidden aria-labelledby="fcx-h">
      <header class="lw-ban lw-ban-emerald"><span class="lw-ban-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/></svg></span>
        <span class="lw-ban-txt"><h2 class="lw-ban-t" id="fcx-h">Go / no-go</h2><span class="lw-ban-s" id="fcx-sub">${esc(afShort())} (${esc(AREA[0].icao)}) · checked against your limits</span></span><button type="button" class="lw-refresh lw-ban-btn" id="fcx-refresh">Refresh</button></header>
      <div class="lw-sec-body">
      <p class="lw-note fcx-intro">Pick when you want to fly. The app checks every forecast hour against your limits and shows the worst.</p>
      <div class="fcx-days" id="fcx-days" role="group" aria-label="Day"></div>
      <div class="fcx-pick">
        <label>Take-off<select id="fcx-start"></select></label>
        <label>Flying for<select id="fcx-dur"><option value="1">1 hour</option><option value="2">2 hours</option><option value="3" selected>3 hours</option></select></label>
      </div>
      <label class="lw-check"><input type="checkbox" id="fcx-area" checked> <span>Include the local area (points 10 nautical miles (NM) north, east, south and west of <span id="fcx-area-af">${esc(afShort())}</span>)</span></label>
      <div id="fcx-out" aria-live="polite"><p class="lw-note">Loading the forecast…</p></div>
      <div class="lw-disc fcx-disc">${esc(DISCLAIMER)}</div>
      <button type="button" class="btn btn-secondary fcx-lim" data-go="settings">Change my limits in Settings</button>
      </div>
    </section>`;
  }

  function defaultStart(d) {
    const now = Date.now();
    const today = d.sun.find(x => x.ymd === ukYmd(now));
    const next = Math.ceil(now / 3600000) * 3600000;
    if (today && next >= today.rise && next <= today.set - 2 * 3600000) return next;
    const tm = d.sun.find(x => x.rise > now) || d.sun[d.sun.length - 1];
    return Math.ceil(tm.rise / 3600000) * 3600000 + 2 * 3600000; // about mid-morning the next day
  }
  function fillStarts() {
    const sel = document.getElementById('fcx-start'); if (!sel || !S.d) return;
    const day = S.d.sun[S.day], now = Date.now();
    const opts = S.d.times.filter(t => ukYmd(t) === day.ymd && t >= day.rise && t <= day.set - 3600000 && t >= now - 3600000);
    if (!opts.includes(S.start)) S.start = opts.find(t => t >= Math.ceil(day.rise / 3600000) * 3600000 + 2 * 3600000) || opts[0] || null; // about mid-morning
    sel.innerHTML = opts.map(t => `<option value="${t}"${t === S.start ? ' selected' : ''}>${ukTime(t)}</option>`).join('') || '<option value="">No daylight hours left</option>';
  }
  function fillDays() {
    const box = document.getElementById('fcx-days'); if (!box) return;
    const names = ['Today', 'Tomorrow'];
    box.innerHTML = S.d.sun.map((x, i) => `<button type="button" class="lw-wday${i === S.day ? ' on' : ''}" data-fcx-day="${i}">${names[i] || new Date(x.rise).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short' })}<small>${esc(ukDay(x.rise).replace(/^\w+ /, ''))}</small></button>`).join('');
    box.querySelectorAll('[data-fcx-day]').forEach(b => b.addEventListener('click', () => { S.day = +b.dataset.fcxDay; S.start = null; fillDays(); fillStarts(); run(); }));
  }
  function warningsFor(useArea, t0, t1) {
    const ws = (typeof WxWarnings !== 'undefined') ? WxWarnings.state() : null;
    if (!ws || ws.status !== 'ok') return null;
    return WxWarnings.liveAt(useArea ? AREA : [AREA[0]], t0, t1);
  }
  function rwTable(f) {
    if (!f.ends || !f.ends.length) return '';
    return `<table class="fcx-rw"><thead><tr><th>Runway (true heading)</th><th>Crosswind</th><th>In gusts</th><th>Head / tail</th></tr></thead><tbody>${f.ends.map(e => `<tr><td>${esc(e.id)} (${p3(e.hdg)}°)</td><td>${e.xMax != null ? e.xMax + ' kt' : NA}</td><td>${e.xgMax != null ? e.xgMax + ' kt' : NA}</td><td>${e.headMin == null ? NA : e.headMin >= 0 ? `at least ${e.headMin} kt headwind` : `up to ${-e.headMin} kt tailwind`}</td></tr>`).join('')}</tbody></table>`;
  }
  async function run() {
    const out = document.getElementById('fcx-out'); if (!out || !S || !S.d) return;
    if (!S.start) { out.innerHTML = '<p class="lw-err">No daylight hours left on this day. Pick another day.</p>'; return; }
    const endMs = S.start + S.dur * 3600000;
    const r = compute(S.d, S.start, S.dur, S.area, limits(), { runways: runways(), warnings: warningsFor(S.area, S.start, endMs), obs: S.obs || null });
    if (!r) { out.innerHTML = `<p class="lw-err">${NA}: no forecast for that time. Pick another time.</p>`; return; }
    S.r = r;
    const R = RATING[r.rating];
    const order = { nogo: 0, caution: 1, unknown: 2, unchecked: 3, ok: 4, info: 5 };
    const lim = f => f.limit != null && f.status !== 'unknown' && f.id !== 'freeze' ? ` · your limit ${f.id === 'cloud' ? n0(f.limit) + ' ft' : f.id === 'vis' ? f.limit + ' km' : f.limit + ' kt'}` : '';
    const rows = r.factors.slice().sort((a, b) => order[a.status] - order[b.status]).map(f => `
      <div class="fcx-f fcx-${f.status}"><i aria-hidden="true"></i><div><b>${esc(f.label)}</b> <span class="fcx-st">${esc(f.status === 'ok' && f.limit == null ? 'OK' : DOT[f.status])}</span><p>${esc(f.text.charAt(0).toUpperCase() + f.text.slice(1))}${esc(lim(f))}</p>${f.id === 'xwind' ? rwTable(f) : ''}</div></div>`).join('');
    const wind = r.booker.dir != null ? `${p3(r.booker.dir)}° true, ${Math.round(r.booker.spd)} knots (kt)${r.booker.gust != null ? `, gusts ${Math.round(r.booker.gust)} kt` : ''}` : NA;
    out.innerHTML = `
      <div class="fcx-badge fcx-b-${R.cls}" role="status"><b>${R.word}</b><span>${esc(R.sub)}</span></div>
      <p class="fcx-when">${esc(ukDay(r.startMs))}, ${ukTime(r.startMs)} to ${ukTime(r.endMs)} UK time · wind at ${esc(AREA[0].tag)} at take-off ${esc(wind)}</p>
      <div class="fcx-why"><p class="fcx-why-h">Why <span class="fcx-tag">worked out by the app</span></p>${summaryHtml(r)}</div>
      <h3 class="fcx-h3">What the app checked</h3>
      ${rows}
      <p class="lw-note fcx-src">Forecast: Open-Meteo.com, Met Office UK 2 km and global 10 km models (UK Met Office data, CC BY-SA 4.0); chance of rain: Open-Meteo best match. Model forecasts, not observations. METAR and TAF: MET Norway (api.met.no, CC BY 4.0). Runway true headings from the UK Aeronautical Information Publication (AIP) data in the app; the runway in use is the airfield's choice. Your limits${r.limits.custom ? ' are your own' : ' are the <b>examples</b>; set your own in Settings'}.</p>`;
  }

  async function show(force) {
    const out = document.getElementById('fcx-out'); if (!out) return;
    if (!S) S = { day: 0, dur: 3, area: true, start: null };
    try {
      const icao = AREA[0].icao;
      if (!S.d || force) { if (force) out.innerHTML = '<p class="lw-note">Loading the forecast…</p>'; const d = await loadData(force); if (!S || AREA[0].icao !== icao) return; S.d = d; }
      if (S.start == null) { const t = defaultStart(S.d); S.day = Math.max(0, S.d.sun.findIndex(x => x.ymd === ukYmd(t))); S.start = t; }
      fillDays(); fillStarts(); run();
      if (!S.obs || force) loadObs(force).then(o => { if (S && S.d && AREA[0].icao === icao) { S.obs = o; run(); } }).catch(() => {});
    } catch (e) { if (window.console) console.warn('fly-check', e); out.innerHTML = '<p class="lw-err">Couldn\'t load the forecast. Check your connection and tap Refresh.</p>'; }
  }
  function mount() {
    S = null;
    const sel = document.getElementById('fcx-start'); if (!sel) return;
    sel.addEventListener('change', () => { S.start = +sel.value; run(); });
    document.getElementById('fcx-dur').addEventListener('change', e => { S.dur = +e.target.value; run(); });
    document.getElementById('fcx-area').addEventListener('change', e => { S.area = e.target.checked; run(); });
    document.getElementById('fcx-refresh').addEventListener('click', () => show(true));
  }
  /* The Live weather page changed airfield: new points, new runways, new METAR; reload if the panel is showing. */
  function airfieldChanged(visible) {
    AREA = makeArea(AFC(), afShort());
    const h = document.getElementById('fcx-sub'); if (h) h.textContent = `${afShort()} (${AREA[0].icao}) · checked against your limits`;
    const t = document.getElementById('fcx-area-af'); if (t) t.textContent = afShort();
    if (S) { S.d = null; S.obs = null; S.start = null; }
    const out = document.getElementById('fcx-out'); if (out) out.innerHTML = '<p class="lw-note">Loading the forecast…</p>';
    if (visible) show(false);
  }
  function onWarnings() { if (S && S.d && document.getElementById('lw-go') && !document.getElementById('lw-go').hidden) run(); }

  window.FlyCheck = { panelHtml, mount, show, airfieldChanged, onWarnings, settingsHtml, bindSettings, compute, summary, limits, DEFAULTS, DISCLAIMER, _t: { mergeModels, components, parseTafSegs, runways, get AREA() { return AREA; } } };
})();
