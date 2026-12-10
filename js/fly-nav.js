/* Plan a Flight (v72, full screen v73, 10 Dec 2026): the moving-map layer that sits on the UK route chart when it is opened as "Plan a Flight".
 *   - GPS moving map from this phone (Geolocation watchPosition): own aircraft, track trail, follow me, north up,
 *     next waypoint with distance, bearing and time to go
 *   - live traffic overlay: PilotAware Rosetta through a native app bridge when one is present, otherwise an internet
 *     ADS-B feed (adsb.lol, Open Database Licence) read through a relay address; stale targets fade and then go
 *   - favourites and recent routes (localStorage)
 * The route itself (From, To, waypoints, dragging the line) is the route chart's own editor (js/route-chart-ui.js).
 * NOT FOR PRIMARY NAVIGATION. TRAFFIC IS NOT FOR COLLISION AVOIDANCE. */
const FlyNav = (() => {
  const K = () => window.FlyNavCore;
  const PREF_KEY = 'nppl_fly_prefs_v1', FAV_KEY = 'nppl_fly_favs_v1', REC_KEY = 'nppl_fly_recents_v1';
  const ADSB_LOL = 'https://api.adsb.lol';
  const POLL_MS = 15000, RADIUS_NM = 30, MAX_TARGETS = 150, DIRECT_RETRY_MS = 5 * 60 * 1000;
  let A = null; /* attached state */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const jget = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (_) { return d; } };
  const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const prefs = () => Object.assign({ traffic: true, follow: true, relay: '' }, jget(PREF_KEY, {}));
  const setPref = (o) => jset(PREF_KEY, Object.assign(prefs(), o));
  const pad3 = (d) => ('00' + (Math.round(d) % 360)).slice(-3);
  const nm = (n) => (n < 10 ? n.toFixed(1) : String(Math.round(n))) + ' NM';
  const $ = (id) => document.getElementById(id);

  /* ---------- markup ---------- */
  const ICON_LOC = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M21 3 3 10.5l7.2 2.3L12.5 20z" fill="currentColor"/></svg>';
  const ICON_TFC = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M21 15.5v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V8.5l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';
  const ICON_N = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.5 17 13h-10z" fill="#ef4444"/><path d="M12 21.5 7 11h10z" fill="currentColor" opacity=".55"/></svg>';
  /* v73: the round buttons in the floating stack top right (layers and Key come from the route chart) */
  function stackHtml() {
    return `<button type="button" class="fp-btn" id="fn-locate" aria-pressed="false" aria-label="Show my position and follow me">${ICON_LOC}</button>
      <div class="fp-btn fn-north" role="img" aria-label="Map orientation: north up" title="North up: the top of the map is true north">${ICON_N}<small>N</small></div>
      <button type="button" class="fp-btn" id="fn-traffic" aria-pressed="false" aria-label="Show live traffic">${ICON_TFC}<span class="fn-count" id="fn-count" hidden></span></button>`;
  }
  /* navigation banner (top), navigation bar (bottom) and the traffic note */
  function overlayHtml() {
    return `<div class="fn-nav" id="fn-nav" hidden aria-live="polite"></div>
      <div class="fn-navbar" id="fn-navbar" hidden>
        <span><b id="fn-nb-gs">—</b><small>ground speed (GS)</small></span>
        <span><b id="fn-nb-trk">—</b><small>track</small></span>
        <span><b id="fn-nb-alt">—</b><small>GPS altitude</small></span>
        <button type="button" class="fn-end" data-fn-end="1">End</button>
      </div>
      <div class="fn-tfcnote" id="fn-tfcnote" hidden role="note"></div>`;
  }
  /* sheet sections: favourites, recent routes, live traffic */
  function sheetHtml() {
    return `<p class="fn-gpsstat" id="fn-gpsstat" role="status">GPS is off. Tap Go on a route to start the moving map; it uses this phone's own position.</p>
      <div class="fp-sec fn-sec" id="fn-card">
        <h3 class="fn-h">Favourites</h3>
        <div class="fn-favs" id="fn-favs"></div>
        <div class="fn-favact" id="fn-favact" hidden></div>
      </div>
      <div class="fp-sec fn-sec">
        <h3 class="fn-h">Recent routes</h3>
        <ol class="fn-recents" id="fn-recents"></ol>
      </div>
      <div class="fp-sec fn-sec fn-tfc" id="fn-tfc">
        <h3 class="fn-h">Live traffic</h3>
        <p class="fn-warn"><b>Not for collision avoidance.</b> Many aircraft carry no electronic conspicuity, and the internet feed can be a minute or more behind. Keep a good lookout.</p>
        <div class="fn-src" id="fn-src-paw"></div>
        <div class="fn-src" id="fn-src-net"></div>
        <details class="fn-relay"><summary>Traffic relay address</summary>
          <p class="fn-small">The internet feed (adsb.lol) does not allow a web page to read it directly, so the app reads it through a small relay you control. Paste its address (it starts with https://). Leave empty to try adsb.lol directly.</p>
          <div class="fn-relayrow"><input type="url" id="fn-relay" class="rc-q" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-relay.example.workers.dev" aria-label="Traffic relay address"><button type="button" class="rc-btn" id="fn-relay-save">Save</button></div>
        </details>
      </div>`;
  }

  /* ---------- the bottom sheet (Apple Maps style): collapsed, half and full, dragged by its handle or its body ---------- */
  const DETENTS = ['collapsed', 'half', 'full'];
  function vh() { return window.innerHeight || document.documentElement.clientHeight || 800; }
  function insets() {
    let p = $('fp-inset');
    if (!p) { p = document.createElement('div'); p.id = 'fp-inset'; p.setAttribute('aria-hidden', 'true'); p.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'; document.body.appendChild(p); }
    const cs = getComputedStyle(p);
    return { t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0 };
  }
  function detentPx(name) {
    const sh = $('fp-sheet'), wh = $('fp-body'), H = vh(), ins = insets();
    if (!sh) return 0;
    const where = sh.querySelector('.fp-where'), grab = $('fp-grab'), body = $('fp-body');
    /* v74: from the top of the sheet down to the bottom of the Flying to box (plus breathing room) */
    let top = 22 + 50;
    if (where) top = where.getBoundingClientRect().bottom - sh.getBoundingClientRect().top;
    else if (grab) top = grab.offsetHeight + 50;
    void body;
    const col = Math.round(top + 14 + ins.b);
    if (name === 'collapsed') return col;
    const full = Math.round(H - ins.t - 64);
    if (name === 'full') return full;
    return Math.max(col + 140, Math.min(full - 60, Math.round(H * 0.52)));
    void wh;
  }
  function setSheetPx(h, anim) {
    const sh = $('fp-sheet'), root = $('rc'); if (!sh || !root) return;
    const H = vh(), full = detentPx('full');
    h = Math.max(0, Math.min(full, h));
    sh.style.height = full + 'px';
    sh.classList.toggle('drag', !anim);
    sh.style.transform = `translateY(${Math.round(full - h)}px)`;
    if (A) A.sheetH = h;
    if (!root.classList.contains('fp-nav')) root.style.setProperty('--fp-sheet-h', Math.round(h) + 'px');
    void H;
  }
  function sheet(name) {
    if (!A || !$('fp-sheet')) return;
    if (DETENTS.indexOf(name) < 0) name = 'half';
    A.det = name;
    const sh = $('fp-sheet');
    sh.setAttribute('data-detent', name);
    const rt = $('rc'); if (rt) rt.classList.toggle('fp-full', name === 'full');
    const b = $('fp-body'); if (b && name !== 'full') b.scrollTop = 0;
    setSheetPx(detentPx(name), true);
    const hd = $('fp-handle'); if (hd) hd.setAttribute('aria-label', name === 'full' ? 'Show less of the panel' : 'Show more of the panel');
    if (name !== 'full') { const ae = document.activeElement; if (ae && sh.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName)) ae.blur(); }
  }
  function sheetPx() { return A && A.sheetH != null ? A.sheetH : 120; }
  function bindSheet() {
    const sh = $('fp-sheet'), body = $('fp-body'), grab = $('fp-grab');
    if (!sh || !body || !grab) return;
    let st = null, justDragged = 0;
    const down = (e) => {
      if (e.button > 0 || !A) return;
      const fromBody = e.currentTarget === body;
      if (fromBody && (A.det === 'full' && body.scrollTop > 0)) return;
      if (fromBody && e.target.closest('input[type=range], .rc-suggest, .rc-wps, .rc-profile')) return;
      st = { y0: e.clientY, h0: A.sheetH || detentPx(A.det), moved: false, id: e.pointerId, el: e.currentTarget, fromBody, t: performance.now(), y: e.clientY };
    };
    const move = (e) => {
      if (!st || e.pointerId !== st.id) return;
      const dy = e.clientY - st.y0;
      if (!st.moved) {
        if (Math.abs(dy) < 8) return;
        if (st.fromBody && A.det === 'full' && dy < 0) { st = null; return; } /* scroll the content */
        st.moved = true; try { st.el.setPointerCapture(e.pointerId); } catch (_) {}
      }
      e.preventDefault();
      st.vy = (e.clientY - st.y) / Math.max(1, performance.now() - st.t); st.t = performance.now(); st.y = e.clientY;
      setSheetPx(st.h0 - dy, false);
    };
    const up = (e) => {
      if (!st || e.pointerId !== st.id) return;
      const s = st; st = null;
      if (!s.moved) { if (s.el === grab) sheet(A.det === 'collapsed' ? 'half' : A.det === 'half' ? 'full' : 'half'); return; }
      justDragged = Date.now();
      const h = A.sheetH, v = performance.now() - s.t > 100 ? 0 : (s.vy || 0), hs = DETENTS.map(detentPx); /* held still before letting go: no flick */
      /* where the sheet would come to rest after a flick, then the nearest detent */
      const aim = h - Math.max(-2.5, Math.min(2.5, v)) * 180;
      let k = 0; hs.forEach((x, i) => { if (Math.abs(x - aim) < Math.abs(hs[k] - aim)) k = i; });
      sheet(DETENTS[k]);
    };
    [grab, body].forEach(el => {
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move, { passive: false });
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
    sh.addEventListener('click', (e) => { if (Date.now() - justDragged < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
    ['rc-q-arr', 'rc-q-dep', 'rc-q-via', 'rc-q-stop', 'fn-relay'].forEach(id => { const el = $(id); if (el) el.addEventListener('focus', () => { if (A && A.det !== 'full') sheet('full'); }); });
    A._resize = () => { if (A && !A.navOn) sheet(A.det || 'collapsed'); };
    window.addEventListener('resize', A._resize);
    const w = A.api.wps() || [];
    const hasRoute = w.length >= 2 && !(A.api.pendingArr && A.api.pendingArr());
    sheet(hasRoute ? 'half' : 'collapsed');
    if (hasRoute) setTimeout(() => { if (A && !A.own) A.api.fitRoute(); }, 350);
  }
  /* navigation mode: the sheet goes away; a banner on top and a small bar at the bottom */
  function setNavMode(on) {
    if (!A) return;
    A.navOn = !!on;
    const root = $('rc'); if (!root) return;
    root.classList.toggle('fp-nav', !!on);
    const bar = $('fn-navbar'); if (bar) bar.hidden = !on;
    const n = $('fn-nav'); if (n) { n.hidden = !on; if (on && !A.own) n.innerHTML = '<div class="fn-nav-wp"><span class="fn-nav-to">GPS</span><b>Waiting for a GPS position…</b></div>'; }
    if (on) {
      const sh = $('fp-sheet'); if (sh) { const ae = document.activeElement; if (ae && sh.contains(ae)) ae.blur(); }
      requestAnimationFrame(() => { const b = $('fn-navbar'); root.style.setProperty('--fp-sheet-h', (b ? b.offsetHeight : 70) + 'px'); try { A.map.invalidateSize(false); } catch (_) {} });
    } else sheet('half');
  }

  /* ---------- attach / detach ---------- */
  function attach(api) {
    detach();
    A = { api, map: api.map, L: window.L, own: null, ownLast: null, watch: null, marker: null, acc: null, trail: null, trailPts: [], aim: null,
      follow: !!prefs().follow, next: null, wake: null, targets: {}, tfcLayer: null, tfcMarks: {}, tfcTimer: 0, fadeTimer: 0,
      net: { state: 'idle', msg: '', last: 0, directBlocked: 0, backoff: 0 }, paw: { state: 'none', msg: '', last: 0 }, favSel: null };
    const map = A.map, L = A.L;
    map.createPane('fn-tfc'); map.getPane('fn-tfc').style.zIndex = 640;
    map.createPane('fn-own'); map.getPane('fn-own').style.zIndex = 660;
    A.tfcLayer = L.layerGroup().addTo(map);
    map.on('dragstart', onUserPan);
    bindUi();
    bindSheet();
    renderFavs(); renderRecents(); renderSources(); syncButtons();
    const r = $('fn-relay'); if (r) r.value = prefs().relay || '';
    if (prefs().traffic) startTraffic();
    A._vis = () => { if (!A) return; if (document.visibilityState === 'visible') { if (A.watch != null) requestWake(); if (prefs().traffic) pollSoon(500); } };
    document.addEventListener('visibilitychange', A._vis);
    hookNative();
  }
  function detach() {
    const s = A; if (!s) return;
    try { recordRecent(); } catch (_) {}
    A = null;
    try { if (s.watch != null) navigator.geolocation.clearWatch(s.watch); } catch (_) {}
    try { if (s.wake) s.wake.release(); } catch (_) {}
    clearTimeout(s.tfcTimer); clearInterval(s.fadeTimer);
    try { document.removeEventListener('visibilitychange', s._vis); } catch (_) {}
    try { if (s._resize) window.removeEventListener('resize', s._resize); } catch (_) {}
  }
  function onUserPan() { if (A && A.follow) { A.follow = false; syncButtons(); } }

  /* ---------- UI wiring ---------- */
  function bindUi() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('fn-locate', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      A.follow = true; setPref({ follow: true }); syncButtons();
      if (A.watch == null) startGps(); else if (A.own) centreOnOwn(true);
      if (A.watch != null && !A.own) gpsStat('Waiting for a GPS position… Allow location access if the phone asks.');
    });
    on('fn-traffic', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const want = !prefs().traffic; setPref({ traffic: want });
      if (want) startTraffic(); else stopTraffic();
      syncButtons();
    });
    on('fn-relay-save', () => {
      const v = String(($('fn-relay') || {}).value || '').trim().replace(/\/+$/, '');
      if (v && !/^https:\/\/[^\s/]+/i.test(v)) { A.net.msg = 'The relay address must start with https://'; renderSources(); return; }
      setPref({ relay: v }); A.net.directBlocked = 0; A.net.backoff = 0; A.net.msg = v ? 'Relay saved. Checking…' : 'Relay removed.'; renderSources();
      if (prefs().traffic) pollSoon(200);
    });
    const card = $('fp-body') || $('fn-card');
    if (card) card.addEventListener('click', (ev) => {
      const fv = ev.target.closest('[data-fn-fav]');
      if (fv) { const i = Number(fv.getAttribute('data-fn-fav')); A.favSel = A.favSel === i ? null : i; renderFavs(); return; }
      const fa = ev.target.closest('[data-fn-favdo]');
      if (fa) { favAction(fa.getAttribute('data-fn-favdo')); return; }
      const rr = ev.target.closest('[data-fn-recent]');
      if (rr) { replot(Number(rr.getAttribute('data-fn-recent'))); return; }
      const rx = ev.target.closest('[data-fn-recdel]');
      if (rx) { const l = jget(REC_KEY, []); l.splice(Number(rx.getAttribute('data-fn-recdel')), 1); jset(REC_KEY, l); renderRecents(); return; }
      const pt = ev.target.closest('#fn-paw-test');
      if (pt) { testPilotAware(); }
    });
    const root = $('rc');
    if (root) root.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-fn-go]');
      if (go) { ev.preventDefault(); startGps({ nav: true }); return; }
      const end = ev.target.closest('[data-fn-end]');
      if (end) { ev.preventDefault(); stopGps(); return; }
      const st = ev.target.closest('[data-fn-star]');
      if (st) { ev.preventDefault(); toggleStar(st.getAttribute('data-fn-star')); return; }
      const me = ev.target.closest('#fn-mypos');
      if (me) { ev.preventDefault(); useMyPosition(); }
    });
  }
  function syncButtons() {
    if (!A) return;
    const on = A.watch != null;
    try { if (A.api.renderCard) A.api.renderCard(); } catch (_) {}
    const l = $('fn-locate');
    if (l) { const f = on && A.follow; l.classList.toggle('on', f); l.classList.toggle('gps', on && !A.follow); l.setAttribute('aria-pressed', f ? 'true' : 'false'); l.setAttribute('aria-label', f ? 'Following my position' : 'Show my position and follow me'); }
    const t = $('fn-traffic'), to = !!prefs().traffic;
    if (t) { t.classList.toggle('on', to); t.setAttribute('aria-pressed', to ? 'true' : 'false'); t.setAttribute('aria-label', to ? 'Hide live traffic' : 'Show live traffic'); }
    const nt = $('fn-tfcnote'); if (nt) nt.hidden = !to;
    const c = $('fn-count'); if (c && !to) c.hidden = true;
  }

  /* ---------- GPS ---------- */
  function gpsStat(t) {
    const el = $('fn-gpsstat'); if (el) el.innerHTML = t;
    if (A && A.navOn && !A.own) { const n = $('fn-nav'); if (n) { n.hidden = false; n.innerHTML = `<div class="fn-nav-wp"><span class="fn-nav-to">GPS</span><b class="fn-nav-msg">${t}</b></div>`; } }
  }
  function startGps(opt) {
    if (!A) return;
    if (opt && opt.nav) { setNavMode(true); A.follow = true; setPref({ follow: true }); if (A.own) { updateNav(); centreOnOwn(true); } }
    if (A.watch != null) { syncButtons(); return; }
    if (!('geolocation' in navigator)) { gpsStat('This browser has no location service, so the moving map cannot run.'); return; }
    A.follow = true; setPref({ follow: true });
    gpsStat('Waiting for a GPS position… Allow location access if the phone asks.');
    try { A.api.setAddMode && A.api.setAddMode(false); } catch (_) {} /* while flying, a tap on the map shows information instead of adding a point */
    A.watch = navigator.geolocation.watchPosition(onFix, onFixErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
    requestWake();
    recordRecent();
    syncButtons();
  }
  function stopGps() {
    if (!A) return;
    try { navigator.geolocation.clearWatch(A.watch); } catch (_) {}
    A.watch = null; A.next = null;
    try { if (A.wake) A.wake.release(); } catch (_) {} A.wake = null;
    const n = $('fn-nav'); if (n) n.hidden = true;
    if (A.aim) { A.aim.remove(); A.aim = null; }
    gpsStat('GPS is off. Your track so far stays on the map until you leave this page.');
    if (A.navOn) setNavMode(false);
    syncButtons();
  }
  async function requestWake() {
    try { if (A && navigator.wakeLock && document.visibilityState === 'visible') { A.wake = await navigator.wakeLock.request('screen'); } } catch (_) {}
  }
  function onFixErr(e) {
    if (!A) return;
    const m = e && e.code === 1 ? 'Location access is turned off for this app. On iPhone: Settings, Privacy and Security, Location Services, then allow it for Safari Websites (or this app), and tap Start again.'
      : e && e.code === 3 ? 'Still waiting for a GPS position. Move to where the phone can see the sky.' : 'The phone could not give a position just now.';
    gpsStat(esc(m));
    if (e && e.code === 1) stopGps();
  }
  function onFix(pos) { if (!A) return; feed(pos.coords, pos.timestamp || Date.now()); }
  function feed(coords, ts) {
    const own = K().ownFromFix(coords, ts, A.ownLast);
    A.own = own; A.ownLast = own;
    drawOwn();
    updateNav();
    if (A.follow) centreOnOwn(false);
    if (prefs().traffic && A.net.last && Date.now() - A.net.last > POLL_MS * 2) pollSoon(0);
  }
  function planeSvg(fill, stroke, size) {
    return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><path d="M16 2.5c1.1 0 1.8 1.2 1.8 2.6v7.3l10.7 6.3v2.6l-10.7-3.1v6.2l3.2 2.4v2.2L16 27.6l-5 1.4v-2.2l3.2-2.4v-6.2L3.5 21.3v-2.6l10.7-6.3V5.1c0-1.4.7-2.6 1.8-2.6z" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  }
  function drawOwn() {
    const L = A.L, map = A.map, o = A.own, ll = [o.lat, o.lon];
    const rot = o.trk == null ? 0 : o.trk;
    const html = `<div class="fn-own${o.trk == null ? ' fn-own-dot' : ''}" style="transform:rotate(${rot}deg)">${o.trk == null ? '<i></i>' : planeSvg('#22d3ee', '#04121a', 40)}</div>`;
    const icon = L.divIcon({ className: 'fn-own-wrap', html, iconSize: [40, 40], iconAnchor: [20, 20] });
    if (!A.marker) A.marker = L.marker(ll, { icon, pane: 'fn-own', interactive: false, keyboard: false }).addTo(map);
    else { A.marker.setLatLng(ll); A.marker.setIcon(icon); }
    const acc = Math.min(o.acc || 0, 2000);
    if (!A.acc) A.acc = L.circle(ll, { radius: acc, pane: 'fn-own', color: '#22d3ee', weight: 1, opacity: 0.6, fillColor: '#22d3ee', fillOpacity: 0.12, interactive: false }).addTo(map);
    else { A.acc.setLatLng(ll); A.acc.setRadius(acc); }
    const last = A.trailPts[A.trailPts.length - 1];
    if (!last || K().distNm({ lat: last[0], lon: last[1] }, o) > 0.02) { A.trailPts.push(ll); if (A.trailPts.length > 3000) A.trailPts.shift(); }
    if (!A.trail) A.trail = L.polyline(A.trailPts, { pane: 'fn-own', color: '#0e7490', weight: 3, opacity: 0.85, dashArray: '1 6', lineCap: 'round', interactive: false }).addTo(map);
    else A.trail.setLatLngs(A.trailPts);
  }
  function centreOnOwn(animate) {
    if (!A || !A.own) return;
    const map = A.map, z = Math.max(map.getZoom(), 8);
    map.setView([A.own.lat, A.own.lon], z, { animate: !!animate });
  }
  function updateNav() {
    if (!A || !A.own) return;
    const el = $('fn-nav');
    const o = A.own, wps = A.api.wps() || [];
    const C = K();
    const nx = wps.length >= 2 ? C.nextWaypoint(wps, o, A.next) : null;
    A.next = nx ? nx.idx : null;
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('fn-nb-gs', o.gsKt != null ? Math.round(o.gsKt) + ' kt' : '—');
    set('fn-nb-trk', o.trk != null ? pad3(o.trk) + '°T' : '—');
    set('fn-nb-alt', o.altFt != null ? Math.round(o.altFt / 10) * 10 + ' ft' : '—');
    let top = '<div class="fn-nav-wp"><span class="fn-nav-to">No route</span><b>Plan a route to see the next waypoint</b></div>';
    if (nx) {
      const p = wps[nx.idx], name = (p.short || p.name || p.icao || ('Point ' + nx.idx));
      const mins = C.minutesToGo(nx.dist, o.gsKt);
      const xt = Math.abs(nx.xtk) >= 0.1 && nx.idx > 0 ? `<span class="fn-xtk">${Math.abs(nx.xtk).toFixed(1)} NM ${nx.xtk > 0 ? 'right' : 'left'} of track</span>` : '';
      top = `<div class="fn-nav-wp"><span class="fn-nav-to">${nx.done ? 'Arrived' : 'Next'}</span><b>${esc(name)}</b>${xt}</div>
        <div class="fn-nav-big"><span><b>${nm(nx.dist)}</b><small>distance</small></span><span><b>${pad3(nx.brg)}°T</b><small>bearing</small></span><span><b>${mins == null ? '—' : esc(C.fmtMins(mins))}</b><small>time to go</small></span><span><b>${mins == null ? '—' : esc(C.ukClock(Date.now() + mins * 60000))}</b><small>arrival (ETA) UK</small></span></div>`;
      drawAim(p);
    } else if (A.aim) { A.aim.remove(); A.aim = null; }
    if (el) { el.innerHTML = top; el.hidden = !A.navOn; }
    const acc = o.acc != null ? Math.round(o.acc) + ' m' : 'unknown';
    gpsStat(`GPS on · accuracy about ${esc(acc)} · ${esc(C.ukClock(o.ts))} UK. GPS altitude is not pressure altitude: fly by your altimeter.`);
  }
  function drawAim(p) {
    const ll = [[A.own.lat, A.own.lon], [p.lat, p.lon]];
    if (!A.aim) A.aim = A.L.polyline(ll, { pane: 'fn-own', color: '#facc15', weight: 2.5, opacity: 0.95, dashArray: '8 6', interactive: false }).addTo(A.map);
    else A.aim.setLatLngs(ll);
  }

  /* ---------- traffic ---------- */
  function startTraffic() {
    if (!A) return;
    syncButtons();
    pollSoon(100);
    clearInterval(A.fadeTimer);
    A.fadeTimer = setInterval(renderTargets, 2000);
  }
  function stopTraffic() {
    if (!A) return;
    clearTimeout(A.tfcTimer); clearInterval(A.fadeTimer);
    A.tfcLayer.clearLayers(); A.tfcMarks = {}; A.targets = {};
    syncButtons(); renderSources();
  }
  function pollSoon(ms) { if (!A) return; clearTimeout(A.tfcTimer); A.tfcTimer = setTimeout(poll, ms); }
  function centre() { if (A.own) return { lat: A.own.lat, lon: A.own.lon }; const c = A.map.getCenter(); return { lat: c.lat, lon: c.lng }; }
  function feedUrls(c) {
    const path = `/v2/point/${c.lat.toFixed(3)}/${c.lon.toFixed(3)}/${RADIUS_NM}`;
    const out = [], relay = prefs().relay;
    if (relay) out.push({ url: relay + path, via: 'relay' });
    if (!relay && Date.now() - A.net.directBlocked > DIRECT_RETRY_MS) out.push({ url: ADSB_LOL + path, via: 'direct' });
    return out;
  }
  async function poll() {
    if (!A || !prefs().traffic) return;
    const mine = A;
    if (document.visibilityState === 'hidden') { pollSoon(POLL_MS); return; }
    const urls = feedUrls(centre());
    if (!urls.length) {
      A.net.state = 'blocked';
      A.net.msg = 'A web page cannot read adsb.lol directly (it sends no permission for other sites, known as CORS). Add a relay address below to see internet traffic.';
      renderSources(); pollSoon(DIRECT_RETRY_MS); return;
    }
    for (const u of urls) {
      try {
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const to = setTimeout(() => { try { ctl && ctl.abort(); } catch (_) {} }, 9000);
        const res = await fetch(u.url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined, credentials: 'omit' });
        clearTimeout(to);
        if (A !== mine) return;
        if (res.status === 429) {
          const ra = Number(res.headers.get('Retry-After')) || 60;
          A.net.state = 'limited'; A.net.msg = `adsb.lol asked the app to slow down (too many requests). Trying again in ${Math.min(ra, 3600)} seconds.`;
          renderSources(); pollSoon(Math.min(ra, 3600) * 1000); return;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        if (A !== mine) return;
        ingest(K().parseAdsbFeed(j, Date.now()));
        A.net.state = 'ok'; A.net.last = Date.now(); A.net.via = u.via;
        A.net.msg = `Internet ADS-B feed (adsb.lol${u.via === 'relay' ? ', through your relay' : ''}): ${Object.keys(A.targets).length} aircraft within ${RADIUS_NM} NM · updated ${K().ukClock(Date.now())} UK`;
        renderSources(); renderTargets(); pollSoon(POLL_MS); return;
      } catch (e) {
        if (A !== mine) return;
        if (u.via === 'direct') { A.net.directBlocked = Date.now(); }
        A.net.state = 'error';
        A.net.msg = u.via === 'direct'
          ? 'A web page cannot read adsb.lol directly (it sends no permission for other sites, known as CORS). Add a relay address below to see internet traffic.'
          : 'The traffic relay did not answer. Check the address and your mobile data.';
      }
    }
    renderSources(); renderTargets(); pollSoon(POLL_MS);
  }
  function ingest(list) {
    if (!A) return;
    const now = Date.now();
    const merged = K().airborne(K().mergeTargets([Object.values(A.targets), list], now));
    const c = centre();
    const keep = {};
    merged.map(t => ({ t, d: K().distNm(c, t) })).filter(x => x.d <= RADIUS_NM * 1.2).sort((a, b) => a.d - b.d).slice(0, MAX_TARGETS).forEach(x => { keep[x.t.id] = x.t; });
    A.targets = keep;
  }
  function targetIcon(t, op) {
    const L = A.L, rot = t.trk == null ? 0 : t.trk;
    const trend = t.vsFpm == null ? '' : t.vsFpm > 300 ? ' ↑' : t.vsFpm < -300 ? ' ↓' : '';
    const fill = t.src === 'pilotaware' ? '#fb923c' : '#facc15';
    const html = `<div class="fn-tgt" style="opacity:${op.toFixed(2)}"><div class="fn-tgt-p" style="transform:rotate(${rot}deg)">${planeSvg(fill, '#1c1203', 26)}</div><div class="fn-tgt-l"><b>${esc(t.cs)}</b><span>${esc(K().fmtAlt(t))}${trend}</span></div></div>`;
    return L.divIcon({ className: 'fn-tgt-wrap', html, iconSize: [26, 26], iconAnchor: [13, 13] });
  }
  function tgtPopup(t) {
    const age = Math.max(0, Math.round((Date.now() - t.ts) / 1000));
    const rows = [
      ['Callsign', t.cs], t.reg && t.reg !== t.cs ? ['Registration', t.reg] : null, t.type ? ['Type', t.type] : null,
      ['Altitude', K().fmtAlt(t) + (t.altFt != null && !t.ground ? ' (pressure altitude on 1013 hectopascals (hPa), not corrected to the QNH)' : '')],
      t.gsKt != null ? ['Ground speed', Math.round(t.gsKt) + ' kt'] : null, t.trk != null ? ['Track', pad3(t.trk) + '°T'] : null,
      t.vsFpm != null ? ['Climb or descent', Math.round(t.vsFpm / 50) * 50 + ' feet per minute'] : null,
      ['Last report', age + ' seconds ago'], ['Source', t.src === 'pilotaware' ? 'PilotAware' : 'adsb.lol internet feed']
    ].filter(Boolean);
    return `<div class="fn-pop"><table>${rows.map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join('')}</table><p><b>Not for collision avoidance.</b></p></div>`;
  }
  function renderTargets() {
    if (!A) return;
    const now = Date.now(), L = A.L, seen = {};
    Object.values(A.targets).forEach(t => {
      const age = (now - t.ts) / 1000, op = K().targetOpacity(age);
      if (op <= 0) { delete A.targets[t.id]; return; }
      seen[t.id] = 1;
      let m = A.tfcMarks[t.id];
      const icon = targetIcon(t, op);
      if (!m) {
        m = L.marker([t.lat, t.lon], { icon, pane: 'fn-tfc', keyboard: false, riseOnHover: true, title: t.cs });
        m.bindPopup(() => tgtPopup(m._fnT), { className: 'fn-popwrap', maxWidth: 260 });
        m.on('click', (ev) => { try { L.DomEvent.stopPropagation(ev); } catch (_) {} });
        m.addTo(A.tfcLayer); A.tfcMarks[t.id] = m;
      } else { m.setLatLng([t.lat, t.lon]); m.setIcon(icon); }
      m._fnT = t;
    });
    Object.keys(A.tfcMarks).forEach(id => { if (!seen[id]) { A.tfcLayer.removeLayer(A.tfcMarks[id]); delete A.tfcMarks[id]; } });
    const n = Object.keys(seen).length, c = $('fn-count');
    if (c) { c.hidden = !prefs().traffic || !n; c.textContent = String(n); }
    const nt = $('fn-tfcnote');
    if (nt) nt.innerHTML = `<b>Traffic: not for collision avoidance</b> · ${A.paw.state === 'ok' ? 'PilotAware · ' : ''}© adsb.lol (ODbL)${n ? ' · ' + n + ' aircraft' : ''}`;
  }
  function renderSources() {
    if (!A) return;
    const p = $('fn-src-paw'), n = $('fn-src-net');
    const dot = (s) => `<i class="fn-dot fn-dot-${s}" aria-hidden="true"></i>`;
    if (p) {
      const st = A.paw.state;
      p.innerHTML = `<div class="fn-src-h">${dot(st === 'ok' ? 'ok' : st === 'none' ? 'off' : 'warn')}<b>PilotAware Rosetta</b><span>${st === 'ok' ? 'connected' : 'not connected'}</span></div>
        <p class="fn-small">${esc(A.paw.msg || 'Rosetta sends traffic on its own Wi-Fi as GDL90 or FLARM-style data over UDP and TCP network ports. A web app on a secure (https) page is not allowed to open those, so the app cannot read PilotAware by itself yet. When it is wrapped as a phone app with a PilotAware link, the traffic will appear here automatically.')}</p>
        <button type="button" class="rc-btn fn-test" id="fn-paw-test">Check PilotAware Wi-Fi</button>`;
    }
    if (n) {
      const st = !prefs().traffic ? 'off' : A.net.state === 'ok' ? 'ok' : A.net.state === 'idle' ? 'off' : 'warn';
      n.innerHTML = `<div class="fn-src-h">${dot(st)}<b>Internet ADS-B (adsb.lol)</b><span>${!prefs().traffic ? 'traffic off' : A.net.state === 'ok' ? 'receiving' : A.net.state === 'idle' ? 'starting' : 'no data'}</span></div>
        <p class="fn-small">${esc(!prefs().traffic ? 'Traffic is hidden. Tap the aircraft button on the map to show it.' : (A.net.msg || 'Checking…'))}</p>
        <p class="fn-small fn-lic">Data © adsb.lol contributors, Open Database Licence (ODbL) 1.0, provided as is. Only aircraft whose transponder sends a position (ADS-B, or MLAT where the network works it out) appear.</p>`;
    }
  }
  async function testPilotAware() {
    if (!A) return;
    A.paw.msg = 'Checking http://192.168.1.1 …'; renderSources();
    let reached = false;
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 3500);
      await fetch('http://192.168.1.1/', { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
      clearTimeout(to); reached = true;
    } catch (_) {}
    if (!A) return;
    A.paw.state = A.paw.state === 'ok' ? 'ok' : 'warn';
    A.paw.msg = reached
      ? 'Something answered at 192.168.1.1, but a web app can only see that it answered: it cannot read the traffic, which Rosetta sends on UDP and TCP network ports.'
      : (location.protocol === 'https:'
        ? 'The browser blocked the check: this app runs on a secure (https) page, and browsers do not let such pages open the plain (http) or UDP and TCP links that Rosetta uses. This is a browser rule, not a fault with your PilotAware.'
        : 'Nothing answered at 192.168.1.1. Join the PilotAware Wi-Fi network first.');
    renderSources();
  }
  /* Native wrapper hook: a phone-app wrapper that can listen on UDP calls window.NPPLTraffic.pushGdl90(bytes)
     with each GDL90 datagram from Rosetta (or pushTargets with already-decoded targets). */
  function hookNative() {
    window.NPPLTraffic = {
      pushGdl90(bytes) {
        if (!A) return 0;
        let b = bytes;
        if (typeof b === 'string') { const s = atob(b); b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); }
        const list = K().parseGdl90(b, Date.now());
        pawSeen(list.length); ingest(list); renderTargets(); return list.length;
      },
      pushTargets(list) { if (!A) return 0; const l = (list || []).map(t => Object.assign({ src: 'pilotaware', ts: Date.now() }, t)); pawSeen(l.length); ingest(l); renderTargets(); return l.length; }
    };
  }
  function pawSeen() {
    A.paw.state = 'ok'; A.paw.last = Date.now();
    A.paw.msg = 'Receiving PilotAware traffic through the app link · ' + K().ukClock(Date.now()) + ' UK';
    renderSources();
  }

  /* ---------- favourites and recents ---------- */
  function endPlace(which) {
    const w = A.api.wps() || [];
    if (!w.length) return null;
    if (which === 'dep') return A.api.pendingArr && A.api.pendingArr() ? null : w[0];
    return (w.length >= 2 || (A.api.pendingArr && A.api.pendingArr())) ? w[w.length - 1] : null;
  }
  function toggleStar(which) {
    const p = endPlace(which); if (!p) return;
    jset(FAV_KEY, K().toggleFav(jget(FAV_KEY, []), p));
    renderFavs(); syncStars();
  }
  function syncStars() {
    if (!A) return;
    const favs = jget(FAV_KEY, []);
    document.querySelectorAll('[data-fn-star]').forEach(b => {
      const p = endPlace(b.getAttribute('data-fn-star')), on = !!(p && K().isFav(favs, p));
      b.disabled = !p; b.classList.toggle('on', on); b.textContent = on ? '★' : '☆';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', (on ? 'Remove from favourites: ' : 'Save as a favourite: ') + (p ? (p.short || p.name || p.icao || 'this point') : 'nothing chosen yet'));
    });
  }
  function renderFavs() {
    const el = $('fn-favs'); if (!el || !A) return;
    const favs = jget(FAV_KEY, []);
    el.innerHTML = favs.length ? favs.map((f, i) => `<button type="button" class="fn-fav${A.favSel === i ? ' on' : ''}" data-fn-fav="${i}" aria-expanded="${A.favSel === i}"><span aria-hidden="true">★</span>${esc(f.short || f.name || f.icao || 'Saved point')}${f.icao ? ` <small>${esc(f.icao)}</small>` : ''}</button>`).join('')
      : '<p class="fn-small">No favourites yet. Tap the ☆ beside Flying from or Flying to to save a place here.</p>';
    const act = $('fn-favact');
    if (act) {
      const f = A.favSel != null ? favs[A.favSel] : null;
      act.hidden = !f;
      act.innerHTML = f ? `<b>${esc(f.short || f.name || f.icao)}</b><button type="button" class="rc-btn" data-fn-favdo="to">Fly here (To)</button><button type="button" class="rc-btn" data-fn-favdo="from">Start here (From)</button><button type="button" class="rc-btn fn-del" data-fn-favdo="del">Remove</button>` : '';
    }
  }
  function favAction(what) {
    const favs = jget(FAV_KEY, []), f = favs[A.favSel];
    if (!f) return;
    const p = { lat: f.lat, lon: f.lon, name: f.name, short: f.short, icao: f.icao, src: f.src, stop: false, tp: !!f.tp };
    if (what === 'del') { favs.splice(A.favSel, 1); jset(FAV_KEY, favs); A.favSel = null; renderFavs(); syncStars(); return; }
    if (what === 'to') A.api.setArr(p); else A.api.setDep(p);
    A.favSel = null; renderFavs(); A.api.fitRoute();
  }
  function recordRecent() {
    if (!A) return;
    const w = A.api.wps() || [];
    if (w.length < 2 || (A.api.pendingArr && A.api.pendingArr())) return;
    jset(REC_KEY, K().addRecent(jget(REC_KEY, []), w, Date.now()));
    renderRecents();
  }
  function renderRecents() {
    const el = $('fn-recents'); if (!el || !A) return;
    const l = jget(REC_KEY, []);
    const day = (ms) => { try { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' }); } catch (_) { return ''; } };
    el.innerHTML = l.length ? l.slice(0, 8).map((r, i) => `<li class="fn-rec"><button type="button" class="fn-rec-go" data-fn-recent="${i}"><span class="fn-rec-ic" aria-hidden="true">↺</span><span class="fn-rec-t"><b>${esc(r.title)}</b><small>${esc(nm(r.nm || 0))} · ${r.wps.length} points · ${esc(day(r.ts))}</small></span></button><button type="button" class="rc-x" data-fn-recdel="${i}" aria-label="Remove ${esc(r.title)} from recent routes">×</button></li>`).join('')
      : '<li class="fn-small fn-empty">Routes you plan or fly appear here, so you can plot them again with one tap.</li>';
  }
  function replot(i) {
    const l = jget(REC_KEY, []), r = l[i];
    if (!r || !r.wps || r.wps.length < 2) return;
    A.api.loadWps(r.wps.map(p => Object.assign({}, p)));
    A.next = null;
    recordRecent();
    A.api.fitRoute();
  }
  function useMyPosition() {
    if (!A) return;
    const set = () => { const o = A.own; A.api.setDep({ lat: Math.round(o.lat * 1e5) / 1e5, lon: Math.round(o.lon * 1e5) / 1e5, name: 'My position', short: 'My position', icao: '', src: 'GPS', stop: false, tp: false }); A.api.fitRoute(); };
    if (A.own) { set(); return; }
    if (A.watch == null) startGps();
    gpsStat('Waiting for a GPS position to use as Flying from…');
    const t0 = Date.now();
    const iv = setInterval(() => { if (!A) { clearInterval(iv); return; } if (A.own) { clearInterval(iv); set(); } else if (Date.now() - t0 > 30000) clearInterval(iv); }, 500);
  }

  function routeChanged() {
    if (!A) return;
    A.next = null;
    syncStars();
    if (A.own) updateNav();
    clearTimeout(A._recT);
    A._recT = setTimeout(() => { const w = A && A.api.wps(); if (w && w.length >= 2 && w[0].lat != null) recordRecent(); }, 4000);
  }

  return { stackHtml, overlayHtml, sheetHtml, attach, detach, routeChanged, sheet, sheetPx, _t: { get A() { return A; }, feed, ingest, renderTargets, poll, startGps, stopGps, replot, recordRecent, setNavMode } };
})();
if (typeof window !== 'undefined') window.FlyNav = FlyNav;
