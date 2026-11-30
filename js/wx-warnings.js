/* Met Office Weather Warnings layer for the Live weather page (27 Nov 2026).
 * Source: Met Office National Severe Weather Warning Service (NSWWS) API v1.1 on Met Office Weather DataHub
 *   (data.hub.api.metoffice.gov.uk/nswws/v1.1/objects/feed -> GeoJSON snapshot of all live warnings, MultiPolygon shapes).
 *   It needs a free DataHub API key, so the app reads it through the NPPL INSIDER server (server/worker.js), which keeps
 *   the key secret. The app never holds a key.
 * Licence: NSWWS Open Licence (Version 1). Shown with "Met Office Weather Warnings", "© Crown copyright <year>, Met Office",
 *   the issue time, a link to the Met Office UK warnings page and the time-delay disclaimer, as the licence requires.
 *   Official headline and text are shown word for word; any Grok summary is shown beside them, never instead of them.
 * v39 (30 Nov 2026): without the server, the app reads data/wx-warnings.json from its own site. A GitHub Actions job
 *   (.github/workflows/wx-warnings.yml, server/fetch-warnings.mjs) makes that file from the Met Office warnings that the
 *   Met Office publishes to MeteoAlarm (keyless CAP feed with the warning areas). The file is only trusted when it was
 *   checked in the last 3 hours; otherwise the app says it could not confirm the warnings, never "No weather warning".
 * 5 days: the panel has a button for each of the next 5 days (UK time). Each day lists the warnings in force at any time
 *   that day, or says exactly "No weather warning". The map shows the chosen day's warning areas.
 * Example: when no warning is live, the pilot can open an example. It is the sample warning from the Met Office's own
 *   NSWWS API documentation (thunderstorms, Highlands, 22 Jun 2022) and is always labelled EXAMPLE, not live. */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MO_LINK = 'https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings';
  const LEVEL = {
    RED: { name: 'Red', fill: '#dc2626', line: '#7f1d1d', rank: 3 },
    AMBER: { name: 'Amber', fill: '#f59e0b', line: '#92400e', rank: 2 },
    YELLOW: { name: 'Yellow', fill: '#facc15', line: '#854d0e', rank: 1 }
  };
  const TYPE = { RAIN: 'rain', THUNDERSTORM: 'thunderstorm', WIND: 'wind', SNOW: 'snow', LIGHTNING: 'lightning', ICE: 'ice', EXTREME_HEAT: 'extreme heat', FOG: 'fog' };
  const typeWords = arr => (arr || []).map(t => TYPE[t] || String(t).toLowerCase().replace(/_/g, ' ')).join(' and ');
  const ukDT = iso => {
    const d = new Date(iso); if (isNaN(d)) return 'Check with Met Office';
    return d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' }) + yr(iso) + ' ' + d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  };
  const ukTimeOnly = iso => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false });
  const yr = iso => { const y = new Date(iso).getFullYear(); return y !== new Date().getFullYear() ? ' ' + y : ''; };
  const ukDayOnly = iso => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' }) + yr(iso);

  /* The sample warning from the Met Office NSWWS API documentation, page "Issued"
   * (https://metoffice.github.io/nswws-public-api/issued.html), copied as published. */
  const EXAMPLE = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {
    issuedDate: '2022-06-22T11:54:17Z', weatherType: ['THUNDERSTORM'], warningLikelihood: 4, warningLevel: 'YELLOW', warningStatus: 'ISSUED',
    warningHeadline: 'Thunderstorms may bring some disruption on Wednesday afternoon and evening',
    whatToExpect: ['Some flooding of a few homes and businesses, leading to some damage to buildings or structures', 'Some damage to a few buildings and structures from lightning strikes', 'Driving conditions will be affected by spray, standing water and/or hail, leading to longer journey times by car and bus', 'Delays to train services', 'Some short term loss of power and other services'],
    warningId: '79bb1df2-8983-4bbd-888a-66da9c099a1c', warningVersion: '1.0',
    warningFurtherDetails: 'Thunderstorms are expected to develop across northern parts of Scotland during Wednesday afternoon then slowly die out during Wednesday evening.\n\nDespite many areas seeing some showers most sites will see only small amounts of rainfall. However, there is a chance of a few sites seeing 20 mm of rain in an hour and 30-40 mm in 3 hours as well as lightning and some hail.',
    modifiedDate: '2022-06-22T11:54:17Z', validFromDate: '2022-06-22T11:54:00Z',
    affectedAreas: [{ regionName: 'Highlands & Eilean Siar', regionCode: 'HE', subRegions: ['Highland'] }, { regionName: 'Orkney & Shetland', regionCode: 'OS', subRegions: ['Orkney Islands'] }],
    warningImpact: 2, validToDate: '2022-06-22T22:59:59Z' },
    geometry: { type: 'MultiPolygon', coordinates: [[[[-4.3726, 58.7226], [-4.8779, 58.7796], [-5.2734, 58.7796], [-5.8008, 58.1243], [-5.8447, 57.8915], [-5.647, 57.7745], [-4.5264, 57.7041], [-3.1421, 57.8214], [-2.7466, 57.9148], [-2.4609, 58.0895], [-2.2852, 58.4592], [-2.5049, 58.6312], [-2.8125, 58.6884], [-4.3726, 58.7226]]]] } }] };

  let W = { status: 'idle', data: null, fetchedAt: 0, example: false, layer: null, map: null, timer: null, err: '', day: null };
  const STALE_MS = 3 * 3600000;
  const dayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  /* The next 5 UK days, each with its start and end (ms). Works across the clock change because each
   * boundary is found from the UK date, not by adding 24 hours. */
  function next5() {
    const out = []; let t = Date.now();
    const startOf = ms => { let a = ms - 26 * 3600000, b = ms; const d = dayKey(ms); while (b - a > 60000) { const m = (a + b) / 2; if (dayKey(m) === d) b = m; else a = m; } return Math.ceil(b / 60000) * 60000; };
    let s0 = startOf(t);
    for (let n = 0; n < 5; n++) { const e = startOf(s0 + 30 * 3600000); out.push({ d: dayKey(s0), t0: s0, t1: e - 1 }); s0 = e; }
    return out;
  }
  const overlaps = (f, t0, t1) => { const p = f.properties || {}; const a = Date.parse(p.validFromDate), b = Date.parse(p.validToDate); return a <= t1 && b >= t0; };

  function server() { return (typeof NpplAI !== 'undefined') ? NpplAI.serverUrl() : ''; }

  /* A short one-line summary built only from the warning's own fields (no AI). */
  function oneLine(p) {
    const lv = (LEVEL[p.warningLevel] || { name: p.warningLevel || '' }).name;
    const txt = (p.warningHeadline || '') + ' ' + (p.warningFurtherDetails || '');
    const storm = (txt.match(/\bStorm [A-Z][a-z]+\b/) || [])[0];
    const areas = (p.affectedAreas || []).map(a => a.regionName).filter(Boolean);
    const from = p.validFromDate, to = p.validToDate;
    const sameDay = from && to && ukDayOnly(from) === ukDayOnly(to);
    const when = from && to ? (sameDay ? `${ukDayOnly(from)} ${ukTimeOnly(from)} to ${ukTimeOnly(to)}` : `${ukDT(from)} to ${ukDT(to)}`) : 'times: check with Met Office';
    return `${storm ? storm + ': ' : ''}${lv} ${typeWords(p.weatherType)} warning for ${areas.join(', ') || 'see map'}, ${when} UK time`;
  }

  /* All warnings that overlap the next 5 days (the example is always shown on its own). */
  function features() {
    const d = W.example ? EXAMPLE : W.data; const fs = (d && Array.isArray(d.features)) ? d.features : [];
    if (W.example) return fs;
    const ds = next5(); return fs.filter(f => overlaps(f, ds[0].t0, ds[4].t1));
  }
  function dayFeatures() {
    const fs = features(); if (W.example) return fs;
    const day = next5().find(x => x.d === W.day) || next5()[0];
    return fs.filter(f => overlaps(f, day.t0, day.t1));
  }

  /* Point-in-polygon for GeoJSON MultiPolygon (lon/lat), ray casting; holes respected. */
  function inRing(lon, lat, ring) {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  function covers(f, lat, lon) {
    const g = f && f.geometry; if (!g) return false;
    const polys = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
    return polys.some(poly => poly.length && inRing(lon, lat, poly[0]) && !poly.slice(1).some(h => inRing(lon, lat, h)));
  }
  /* Live warnings (never the example) that cover any of the points and overlap [t0, t1] (ms). */
  function liveAt(points, t0, t1) {
    if (W.example || !W.data) return [];
    return (W.data.features || []).filter(f => {
      const p = f.properties || {};
      const a = Date.parse(p.validFromDate), b = Date.parse(p.validToDate);
      if (!(a <= t1 && b >= t0)) return false;
      return points.some(pt => covers(f, pt.lat, pt.lon));
    }).map(f => ({ level: f.properties.warningLevel, types: f.properties.weatherType || [], line: oneLine(f.properties), id: f.properties.warningId }));
  }

  async function load(force) {
    const url = server();
    if (!force && W.data && Date.now() - W.fetchedAt < 60000) return W;
    if (!url) return loadFile();
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(url.replace(/\/$/, '') + '/warnings', { cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const fc = j && j.data;
      if (!fc || !Array.isArray(fc.features)) throw new Error('bad data');
      W.data = fc; W.fetchedAt = Date.now(); W.feedUpdated = j.feedUpdated || null; W.status = 'ok';
    } catch (e) { W.status = 'error'; W.err = String(e && e.message || e); }
    finally { clearTimeout(to); }
    return W;
  }

  /* Same-origin file made by the GitHub Actions job (see the top of this file). */
  async function loadFile() {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch('data/wx-warnings.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
      if (r.status === 404) { W.status = 'noserver'; return W; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); const fc = j && j.data;
      if (!fc || !Array.isArray(fc.features) || !j.checkedAt) throw new Error('bad data');
      W.data = fc; W.fetchedAt = Date.now(); W.feedUpdated = j.checkedAt; W.via = 'file';
      W.status = Date.now() - Date.parse(j.checkedAt) > STALE_MS ? 'stale' : 'ok';
    } catch (e) { W.status = 'error'; W.err = String(e && e.message || e); }
    finally { clearTimeout(to); }
    return W;
  }

  function detailsHtml(p, isExample) {
    const lv = LEVEL[p.warningLevel] || { name: p.warningLevel, fill: '#94a3b8' };
    const areas = (p.affectedAreas || []).map(a => `${esc(a.regionName)}${a.subRegions && a.subRegions.length ? ` <span class="wxw-sub">(${a.subRegions.map(esc).join(', ')})</span>` : ''}`).join('<br>');
    const year = (p.issuedDate || '').slice(0, 4) || new Date().getFullYear();
    return `<div class="wxw-det">
      ${isExample ? '<div class="wxw-exbadge">EXAMPLE, not a live warning. Met Office sample from 22 Jun 2022.</div>' : ''}
      <div class="wxw-lv" style="--lv:${lv.fill}"><i></i><b>${esc(lv.name)} warning: ${esc(typeWords(p.weatherType))}</b></div>
      <p class="wxw-line">${esc(oneLine(p))}</p>
      <div class="wxw-row"><span>Starts</span><b>${esc(ukDT(p.validFromDate))} UK time</b></div>
      <div class="wxw-row"><span>Ends</span><b>${esc(ukDT(p.validToDate))} UK time</b></div>
      <div class="wxw-row"><span>Areas</span><b>${areas || 'See map'}</b></div>
      <p class="wxw-h">Met Office headline</p>
      <p class="wxw-q">“${esc(p.warningHeadline || '')}”</p>
      ${p.warningFurtherDetails ? `<details class="wxw-more"><summary>Full Met Office text</summary><p>${esc(p.warningFurtherDetails).replace(/\n\n?/g, '<br>')}</p>${(p.whatToExpect || []).length ? `<p class="wxw-h">What to expect</p><ul>${p.whatToExpect.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</details>` : ''}
      <div class="wxw-ai" data-wxw-ai="${esc(p.warningId)}" hidden></div>
      <p class="wxw-src">Met Office Weather Warnings${W.via === 'file' && !isExample ? ' (as published by the Met Office to MeteoAlarm)' : ''}. © Crown copyright ${esc(year)}, Met Office. Issued ${esc(ukDT(p.issuedDate))} UK time. <a href="${MO_LINK}" target="_blank" rel="noopener">Met Office UK warnings</a></p>
    </div>`;
  }

  function legendHtml() {
    return `<div class="wxw-legend" aria-label="Warning colours">
      <span><i style="background:${LEVEL.YELLOW.fill}"></i>Yellow</span><span><i style="background:${LEVEL.AMBER.fill}"></i>Amber</span><span><i style="background:${LEVEL.RED.fill}"></i>Red</span>
      <small>Shaded areas are Met Office Weather Warnings. Tap an area for details. Times are UK time.</small>
    </div>`;
  }

  /* Panel under the map on the Warnings tab. */
  function panelHtml() {
    return `<div class="wxw-days" id="wxw-days" role="group" aria-label="Choose a day"></div>${legendHtml()}<div id="wxw-list" class="wxw-list"><p class="lw-note">Loading Met Office Weather Warnings…</p></div>
      <p class="wxw-disc">Time delays between this app and the metoffice.gov.uk website are possible. For the most up-to-date warnings as published by the Met Office, see <a href="${MO_LINK}" target="_blank" rel="noopener">metoffice.gov.uk</a>.</p>`;
  }

  function renderDays() {
    const box = document.getElementById('wxw-days'); if (!box) return;
    const ds = next5(); if (!W.day || !ds.find(x => x.d === W.day)) W.day = ds[0].d;
    const ok = W.status === 'ok' && !W.example;
    box.hidden = W.example;
    box.innerHTML = ds.map(x => {
      const fs = ok ? features().filter(f => overlaps(f, x.t0, x.t1)) : [];
      const top = fs.map(f => LEVEL[f.properties.warningLevel] || LEVEL.YELLOW).sort((a, b) => b.rank - a.rank)[0];
      const label = ok ? (top ? `${fs.length} warning${fs.length > 1 ? 's' : ''}, highest ${top.name}` : 'No weather warning') : '';
      return `<button type="button" class="lw-wday wxw-day${x.d === W.day ? ' on' : ''}" data-wxw-day="${x.d}" aria-pressed="${x.d === W.day}"${label ? ` aria-label="${esc(new Date(x.t0).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' }))}: ${esc(label)}"` : ''}>${top ? `<i style="--lv:${top.fill}"></i>` : ''}${esc(new Date(x.t0).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short' }))}<small>${esc(new Date(x.t0).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }))}</small></button>`;
    }).join('');
    box.querySelectorAll('[data-wxw-day]').forEach(b => b.addEventListener('click', () => { W.day = b.dataset.wxwDay; renderList(); if (W.shown) drawLayer(); }));
  }
  function renderList() {
    renderDays();
    const box = document.getElementById('wxw-list'); if (!box) return;
    const fs = dayFeatures();
    const checked = W.feedUpdated ? `<p class="wxw-checked">Checked ${esc(ukDT(W.feedUpdated))} UK time${W.via === 'file' ? ' · Met Office warnings through MeteoAlarm' : ''}.</p>` : '';
    if (W.example) {
      box.innerHTML = fs.map(f => detailsHtml(f.properties, true)).join('') + `<button type="button" class="lw-refresh wxw-exbtn" id="wxw-ex-off">Hide the example</button>`;
    } else if (W.status === 'noserver') {
      box.innerHTML = `<p class="lw-note"><b>Live warnings are not switched on yet.</b> They come through the NPPL INSIDER server, which has not been set up. Until then, check the <a href="${MO_LINK}" target="_blank" rel="noopener">Met Office warnings page</a>.</p><button type="button" class="lw-refresh wxw-exbtn" id="wxw-ex-on">Show an example warning</button>`;
    } else if (W.status === 'error') {
      box.innerHTML = `<p class="lw-err">Couldn't load Met Office Weather Warnings. Check your connection, or see the <a href="${MO_LINK}" target="_blank" rel="noopener">Met Office warnings page</a>.</p><button type="button" class="lw-refresh wxw-exbtn" id="wxw-ex-on">Show an example warning</button>`;
    } else if (W.status === 'stale') {
      box.innerHTML = `<p class="lw-err">Couldn't confirm the latest Met Office Weather Warnings: the last check was ${esc(ukDT(W.feedUpdated))} UK time. See the <a href="${MO_LINK}" target="_blank" rel="noopener">Met Office warnings page</a>.</p>`;
    } else if (W.status === 'ok' && !fs.length) {
      box.innerHTML = `<p class="wxw-none">No weather warning</p>${checked}<button type="button" class="lw-refresh wxw-exbtn" id="wxw-ex-on">Show an example warning</button>`;
    } else if (W.status === 'ok') {
      box.innerHTML = fs.map(f => detailsHtml(f.properties, false)).join('') + checked;
      fs.forEach(f => aiSummary(f.properties));
    } else box.innerHTML = '<p class="lw-note">Loading Met Office Weather Warnings…</p>';
    const on = document.getElementById('wxw-ex-on'), off = document.getElementById('wxw-ex-off');
    if (on) on.addEventListener('click', () => { W.example = true; refreshAll(true); });
    if (off) off.addEventListener('click', () => { W.example = false; refreshAll(false); });
  }

  /* Optional Grok summary of a live warning: the server looks the warning up itself by ID (the app does not send text). */
  async function aiSummary(p) {
    const url = server(); if (!url || W.example) return;
    const el = document.querySelector(`[data-wxw-ai="${CSS.escape(p.warningId)}"]`); if (!el) return;
    try {
      const r = await fetch(url.replace(/\/$/, '') + '/summary/warning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ warningId: p.warningId, modifiedDate: p.modifiedDate }) });
      if (!r.ok) return;
      const j = await r.json(); if (!j || !j.text) return;
      el.hidden = false;
      el.innerHTML = `<p class="wxw-h">Plain-English summary <span class="wxw-tag">written by Grok (AI)</span></p><p>${esc(j.text)}</p><p class="wxw-aisub">A summary of the Met Office text above. If they differ, the Met Office text is right.</p>`;
    } catch (_) { /* summary is optional */ }
  }

  function banner() {
    const el = document.getElementById('wxw-banner'); if (!el) return;
    const fs = features();
    if (!fs.length) { el.hidden = true; el.innerHTML = ''; return; }
    const top = fs.slice().sort((a, b) => ((LEVEL[b.properties.warningLevel] || {}).rank || 0) - ((LEVEL[a.properties.warningLevel] || {}).rank || 0))[0].properties;
    const lv = LEVEL[top.warningLevel] || LEVEL.YELLOW;
    el.hidden = false;
    el.style.setProperty('--lv', lv.fill);
    el.innerHTML = `<button type="button" class="wxw-banner-b" id="wxw-banner-b">
      <span class="wxw-banner-ic" aria-hidden="true">⚠</span>
      <span class="wxw-banner-t">${W.example ? '<b class="wxw-banner-ex">EXAMPLE, not live</b>' : ''}<b>${esc(fs.length > 1 ? `${fs.length} Met Office Weather Warnings` : 'Met Office Weather Warning')}</b>
      <span>${esc(oneLine(top))}</span><small>Tap to see it on the map</small></span></button>`;
    document.getElementById('wxw-banner-b').addEventListener('click', () => { const t = document.querySelector('[data-lw-tab="warn"]'); if (t) t.click(); window.scrollTo(0, 0); });
  }

  function drawLayer() {
    const map = W.map, L = window.L; if (!map || !L) return;
    if (W.layer) { map.removeLayer(W.layer); W.layer = null; }
    const fs = dayFeatures(); if (!fs.length) return;
    W.layer = L.geoJSON({ type: 'FeatureCollection', features: fs }, {
      style: f => { const lv = LEVEL[f.properties.warningLevel] || LEVEL.YELLOW; return { color: lv.line, weight: 2.5, fillColor: lv.fill, fillOpacity: 0.42 }; },
      onEachFeature: (f, layer) => layer.bindPopup(() => detailsHtml(f.properties, W.example), { maxWidth: 300, className: 'wxw-pop' })
    }).addTo(map);
  }

  function refreshAll(fit) {
    banner(); renderList();
    if (W.shown) { drawLayer(); if (fit && W.layer) fitWhole(W.layer.getBounds(), 6); }
    if (typeof FlyCheck !== 'undefined' && FlyCheck.onWarnings) FlyCheck.onWarnings();
  }

  /* Hooks used by live-weather-ui.js */
  function init() {
    W.example = false; W.shown = false; W.map = null; W.layer = null;
    load(false).then(refreshAll);
    clearInterval(W.timer);
    W.timer = setInterval(() => { if (!document.getElementById('wxw-banner')) { clearInterval(W.timer); return; } load(true).then(refreshAll); }, 5 * 60000);
  }
  function setMap(map) { W.map = map; }
  function show() { W.shown = true; renderList(); drawLayer(); if (W.example && W.layer) fitWhole(W.layer.getBounds(), 6); }
  function fitWhole(bounds, maxZ) {
    const map = W.map; if (!map) return;
    map.fitBounds(bounds, { padding: [12, 12], maxZoom: maxZ, animate: false });
  }
  function hide() { W.shown = false; if (W.map && W.layer) { W.map.removeLayer(W.layer); W.layer = null; } }
  function stop() { clearInterval(W.timer); W.map = null; W.layer = null; W.shown = false; }

  window.WxWarnings = { init, setMap, show, fitWhole, hide, stop, panelHtml, liveAt, load, state: () => W, oneLine, _EXAMPLE: EXAMPLE };
})();
