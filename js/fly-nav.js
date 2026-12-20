/* Plan a Flight (v72, full screen v73, 10 Dec 2026): the moving-map layer that sits on the UK route chart when it is opened as "Plan a Flight".
 *   - GPS moving map from this phone (Geolocation watchPosition): own aircraft, track trail, follow me, north up,
 *     next waypoint with distance, bearing and time to go
 *   - v97: a SkyDemon-style track needle ahead of the aircraft, a closer follow view while flying, and a GPS session
 *     that keeps running while other sections of the app are open (until End or the app is closed)
 * The route itself (From, To, waypoints, dragging the line) is the route chart's own editor (js/route-chart-ui.js).
 * NOT FOR PRIMARY NAVIGATION. TRAFFIC IS NOT FOR COLLISION AVOIDANCE. */
const FlyNav = (() => {
  const K = () => window.FlyNavCore;
  const PREF_KEY = 'nppl_fly_prefs_v1';
  let A = null; /* attached state (the Plan a Flight map that is on screen now, or null while another section is open) */
  /* v97: the GPS session lives at app level, outside the Plan a Flight screen, so it keeps running while the pilot
     uses another section (Home, Study, Airfields, My Logbook...). It only ends on End / Stop or when the app is closed.
     own = latest position, trailPts = track flown, navOn = navigation (Go) mode, follow = map follows the aircraft. */
  const G = { watch: null, own: null, ownLast: null, trailPts: [], next: null, follow: true, navOn: false, wake: null, myPosWait: false, stat: '' };
  const FLY_ZOOM = 13; /* v97: closer view while flying (towns, roads and airfields clearly readable) */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const jget = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (_) { return d; } };
  const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const prefs = () => Object.assign({ follow: true }, jget(PREF_KEY, {}));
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
      <div class="fp-btn fn-north" role="img" aria-label="Map orientation: north up" title="North up: the top of the map is true north">${ICON_N}<small>N</small></div>`;
  }
  /* navigation banner (top), navigation bar (bottom) and the Re-centre button */
  function overlayHtml() {
    return `<div class="fn-nav" id="fn-nav" hidden aria-live="polite"></div>
      <div class="fn-navbar" id="fn-navbar" hidden>
        <span><b id="fn-nb-gs">—</b><small>ground speed (GS)</small></span>
        <span><b id="fn-nb-trk">—</b><small>track</small></span>
        <span><b id="fn-nb-alt">—</b><small>GPS altitude</small></span>
        <button type="button" class="fn-end" data-fn-end="1">End</button>
      </div>
      <button type="button" class="fn-recentre" id="fn-recentre" hidden aria-label="Re-centre the map on my aircraft">◎ Re-centre</button>`;
  }
  /* sheet: GPS status line (v97: Favourites, Recent routes and Live traffic removed) */
  function sheetHtml() {
    return `<p class="fn-gpsstat" id="fn-gpsstat" role="status">GPS is off. Tap Go on a route to start the moving map; it uses this phone's own position.</p>`;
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
    const where = sh.querySelector('.fp-route > .fp-first') || sh.querySelector('.fp-where'), grab = $('fp-grab'), body = $('fp-body');
    /* v74: from the top of the sheet down to the bottom of the first search box (plus breathing room).
       v97: Flying from is first, so the collapsed sheet shows Flying from. */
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
    ['rc-q-arr', 'rc-q-dep', 'rc-q-via', 'rc-q-stop'].forEach(id => { const el = $(id); if (el) el.addEventListener('focus', () => { if (A && A.det !== 'full') sheet('full'); }); });
    A._resize = () => { if (A && !G.navOn) sheet(A.det || 'collapsed'); };
    window.addEventListener('resize', A._resize);
    const w = A.api.wps() || [];
    const hasRoute = w.length >= 2 && !(A.api.pendingArr && A.api.pendingArr());
    sheet(hasRoute ? 'half' : 'collapsed');
    if (hasRoute) setTimeout(() => { if (A && !G.own && G.watch == null) A.api.fitRoute(); }, 350);
  }
  /* navigation mode: the sheet goes away; a banner on top and a small bar at the bottom */
  function setNavMode(on) {
    if (!A) return;
    G.navOn = !!on;
    const root = $('rc'); if (!root) return;
    root.classList.toggle('fp-nav', !!on);
    const bar = $('fn-navbar'); if (bar) bar.hidden = !on;
    const n = $('fn-nav'); if (n) { n.hidden = !on; if (on && !G.own) n.innerHTML = '<div class="fn-nav-wp"><span class="fn-nav-to">GPS</span><b>Waiting for a GPS position…</b></div>'; }
    if (on) {
      const sh = $('fp-sheet'); if (sh) { const ae = document.activeElement; if (ae && sh.contains(ae)) ae.blur(); }
      requestAnimationFrame(() => { const b = $('fn-navbar'); root.style.setProperty('--fp-sheet-h', (b ? b.offsetHeight : 70) + 'px'); try { A.map.invalidateSize(false); } catch (_) {} });
    } else sheet('half');
  }

  /* ---------- attach / detach ---------- */
  function attach(api) {
    detach();
    A = { api, map: api.map, L: window.L, marker: null, acc: null, trail: null, aim: null, det: null };
    const map = A.map;
    map.createPane('fn-own'); map.getPane('fn-own').style.zIndex = 660;
    map.on('dragstart', onUserPan);
    bindUi();
    bindSheet();
    syncButtons();
    /* v97: come back to a GPS session that kept running while another section was open */
    if (G.watch != null) {
      if (G.navOn) setNavMode(true);
      try { A.api.setAddMode && A.api.setAddMode(false); } catch (_) {}
      if (G.own) { drawOwn(); updateNav(); if (G.follow) centreOnOwn(false, true); }
      else if (G.stat) gpsStat(G.stat);
      requestWake();
    } else if (G.stat) gpsStat(G.stat);
    syncButtons();
    A._vis = () => { if (document.visibilityState === 'visible' && G.watch != null) requestWake(); };
    document.addEventListener('visibilitychange', A._vis);
  }
  function detach() {
    const s = A; if (!s) return;
    A = null;
    /* v97: the GPS watch, position, track and navigation state stay in G for the rest of the app session */
    try { if (s._resize) window.removeEventListener('resize', s._resize); } catch (_) {}
    try { if (s._vis) document.removeEventListener('visibilitychange', s._vis); } catch (_) {}
  }
  function onUserPan() { if (A && G.follow) { G.follow = false; syncButtons(); } }

  /* ---------- UI wiring ---------- */
  function bindUi() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('fn-locate', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      G.follow = true; setPref({ follow: true }); syncButtons();
      if (G.watch == null) startGps(); else if (G.own) centreOnOwn(true, G.navOn);
      if (G.watch != null && !G.own) gpsStat('Waiting for a GPS position… Allow location access if the phone asks.');
    });
    on('fn-recentre', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      G.follow = true; setPref({ follow: true });
      if (G.watch == null) startGps(); else if (G.own) centreOnOwn(true, true);
      syncButtons();
    });
    const root = $('rc');
    if (root) root.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-fn-go]');
      if (go) { ev.preventDefault(); startGps({ nav: true }); return; }
      const end = ev.target.closest('[data-fn-end]');
      if (end) { ev.preventDefault(); stopGps(); return; }
      const me = ev.target.closest('#fn-mypos');
      if (me) { ev.preventDefault(); useMyPosition(); }
    });
  }
  function syncButtons() {
    if (!A) return;
    const on = G.watch != null;
    try { if (A.api.renderCard) A.api.renderCard(); } catch (_) {}
    const l = $('fn-locate');
    if (l) { const f = on && G.follow; l.classList.toggle('on', f); l.classList.toggle('gps', on && !G.follow); l.setAttribute('aria-pressed', f ? 'true' : 'false'); l.setAttribute('aria-label', f ? 'Following my position' : 'Show my position and follow me'); }
    const rc = $('fn-recentre');
    if (rc) rc.hidden = !(on && !G.follow);
  }

  /* ---------- GPS ---------- */
  function gpsStat(t) {
    G.stat = t;
    const el = $('fn-gpsstat'); if (el) el.innerHTML = t;
    if (A && G.navOn && !G.own) { const n = $('fn-nav'); if (n) { n.hidden = false; n.innerHTML = `<div class="fn-nav-wp"><span class="fn-nav-to">GPS</span><b class="fn-nav-msg">${t}</b></div>`; } }
  }
  function startGps(opt) {
    if (!A) return;
    if (opt && opt.nav) { setNavMode(true); G.follow = true; setPref({ follow: true }); if (G.own) { updateNav(); centreOnOwn(true, true); } }
    if (G.watch != null) { syncButtons(); return; }
    if (!('geolocation' in navigator)) { gpsStat('This browser has no location service, so the moving map cannot run.'); return; }
    G.follow = true; setPref({ follow: true });
    gpsStat('Waiting for a GPS position… Allow location access if the phone asks.');
    try { A.api.setAddMode && A.api.setAddMode(false); } catch (_) {} /* while flying, a tap on the map shows information instead of adding a point */
    G.watch = navigator.geolocation.watchPosition(onFix, onFixErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
    requestWake();
    syncButtons();
  }
  function stopGps() {
    try { if (G.watch != null) navigator.geolocation.clearWatch(G.watch); } catch (_) {}
    G.watch = null; G.next = null; G.myPosWait = false;
    try { if (G.wake) G.wake.release(); } catch (_) {} G.wake = null;
    gpsStat('GPS is off. Tap Go on a route to start the moving map; it uses this phone\'s own position.');
    if (!A) { G.navOn = false; return; }
    const n = $('fn-nav'); if (n) n.hidden = true;
    if (A.aim) { A.aim.remove(); A.aim = null; }
    if (G.navOn) setNavMode(false);
    syncButtons();
  }
  async function requestWake() {
    try { if (G.watch != null && navigator.wakeLock && document.visibilityState === 'visible') { G.wake = await navigator.wakeLock.request('screen'); } } catch (_) {}
  }
  function onFixErr(e) {
    if (G.watch == null) return;
    const m = e && e.code === 1 ? 'Location access is turned off for this app. On iPhone: Settings, Privacy and Security, Location Services, then allow it for Safari Websites (or this app), and tap Start again.'
      : e && e.code === 3 ? 'Still waiting for a GPS position. Move to where the phone can see the sky.' : 'The phone could not give a position just now.';
    gpsStat(esc(m));
    if (e && e.code === 1) stopGps();
  }
  /* fixes keep arriving while another section is open: the position and track are kept in G, and drawn when Plan a Flight is on screen */
  function onFix(pos) { if (G.watch == null) return; feed(pos.coords, pos.timestamp || Date.now()); }
  function feed(coords, ts) {
    const own = K().ownFromFix(coords, ts, G.ownLast);
    const first = !G.own;
    G.own = own; G.ownLast = own;
    const last = G.trailPts[G.trailPts.length - 1];
    if (!last || K().distNm({ lat: last[0], lon: last[1] }, own) > 0.02) { G.trailPts.push([own.lat, own.lon]); if (G.trailPts.length > 3000) G.trailPts.shift(); }
    if (G.myPosWait && A) { G.myPosWait = false; applyMyPosition(); }
    if (!A) return;
    drawOwn();
    updateNav();
    if (G.follow) centreOnOwn(false, first && G.navOn);
  }
  function planeSvg(fill, stroke, size) {
    return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><path d="M16 2.5c1.1 0 1.8 1.2 1.8 2.6v7.3l10.7 6.3v2.6l-10.7-3.1v6.2l3.2 2.4v2.2L16 27.6l-5 1.4v-2.2l3.2-2.4v-6.2L3.5 21.3v-2.6l10.7-6.3V5.1c0-1.4.7-2.6 1.8-2.6z" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  }
  /* v97: SkyDemon-style extended track needle in front of the nose: white-cased magenta line with distance ticks
     and a pointed tip, drawn inside the rotated aircraft icon so it always points along the track (north up map). */
  function needleSvg() {
    const ticks = [40, 62, 84, 106].map(y => '<line x1="9" y1="' + y + '" x2="23" y2="' + y + '" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/><line x1="9" y1="' + y + '" x2="23" y2="' + y + '" stroke="#ff1fa8" stroke-width="2.4" stroke-linecap="round"/>').join('');
    return '<svg class="fn-needle" viewBox="0 0 32 132" width="32" height="132" aria-hidden="true">' +
      '<path d="M16 126V18" stroke="#1a0210" stroke-width="9" stroke-linecap="round" opacity=".55"/>' +
      '<path d="M16 126V16" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>' +
      '<path d="M16 126V16" stroke="#ff1fa8" stroke-width="3.6" stroke-linecap="round"/>' +
      ticks +
      '<path d="M16 1 27 20H5z" fill="#ff1fa8" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/>' +
    '</svg>';
  }
  const OWN_BOX = 300; /* icon box, aircraft at its centre so the needle can project well ahead */
  function drawOwn() {
    if (!A || !G.own) return;
    const L = A.L, map = A.map, o = G.own, ll = [o.lat, o.lon];
    const rot = o.trk == null ? 0 : o.trk;
    const H = OWN_BOX / 2;
    const html = '<div class="fn-ownbox" style="transform:rotate(' + rot + 'deg)">' + (o.trk == null ? '' : needleSvg()) + '<div class="fn-own' + (o.trk == null ? ' fn-own-dot' : '') + '">' + (o.trk == null ? '<i></i>' : planeSvg('#22d3ee', '#04121a', 40)) + '</div></div>';
    const icon = L.divIcon({ className: 'fn-own-wrap', html, iconSize: [OWN_BOX, OWN_BOX], iconAnchor: [H, H] });
    if (!A.marker) A.marker = L.marker(ll, { icon, pane: 'fn-own', interactive: false, keyboard: false }).addTo(map);
    else { A.marker.setLatLng(ll); A.marker.setIcon(icon); }
    const acc = Math.min(o.acc || 0, 2000);
    if (!A.acc) A.acc = L.circle(ll, { radius: acc, pane: 'fn-own', color: '#22d3ee', weight: 1, opacity: 0.6, fillColor: '#22d3ee', fillOpacity: 0.12, interactive: false }).addTo(map);
    else { A.acc.setLatLng(ll); A.acc.setRadius(acc); }
    if (!A.trail) A.trail = L.polyline(G.trailPts, { pane: 'fn-own', color: '#0e7490', weight: 3, opacity: 0.85, dashArray: '1 6', lineCap: 'round', interactive: false }).addTo(map);
    else A.trail.setLatLngs(G.trailPts);
  }
  /* close = zoom in to the closer flying view (at least FLY_ZOOM); otherwise keep the pilot's zoom, but never wider than 8 */
  function centreOnOwn(animate, close) {
    if (!A || !G.own) return;
    const map = A.map, z = close ? Math.max(map.getZoom(), FLY_ZOOM) : Math.max(map.getZoom(), 8);
    map.setView([G.own.lat, G.own.lon], z, { animate: !!animate });
  }
  function updateNav() {
    if (!A || !G.own) return;
    const el = $('fn-nav');
    const o = G.own, wps = A.api.wps() || [];
    const C = K();
    const nx = wps.length >= 2 ? C.nextWaypoint(wps, o, G.next) : null;
    G.next = nx ? nx.idx : null;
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
    if (el) { el.innerHTML = top; el.hidden = !G.navOn; }
    const acc = o.acc != null ? Math.round(o.acc) + ' m' : 'unknown';
    gpsStat(`GPS on · accuracy about ${esc(acc)} · ${esc(C.ukClock(o.ts))} UK. GPS altitude is not pressure altitude: fly by your altimeter.`);
  }
  function drawAim(p) {
    const ll = [[G.own.lat, G.own.lon], [p.lat, p.lon]];
    if (!A.aim) A.aim = A.L.polyline(ll, { pane: 'fn-own', color: '#facc15', weight: 2.5, opacity: 0.95, dashArray: '8 6', interactive: false }).addTo(A.map);
    else A.aim.setLatLngs(ll);
  }

  function applyMyPosition() {
    if (!A || !G.own) return;
    const o = G.own;
    A.api.setDep({ lat: Math.round(o.lat * 1e5) / 1e5, lon: Math.round(o.lon * 1e5) / 1e5, name: 'My position', short: 'My position', icao: '', src: 'GPS', stop: false, tp: false });
    A.api.fitRoute();
  }
  function useMyPosition() {
    if (!A) return;
    if (G.own) { applyMyPosition(); return; }
    if (G.watch == null) startGps();
    G.myPosWait = true;
    gpsStat('Waiting for a GPS position to use as Flying from…');
  }

  function routeChanged() {
    if (!A) return;
    G.next = null;
    if (G.own) updateNav();
  }

  return { stackHtml, overlayHtml, sheetHtml, attach, detach, routeChanged, sheet, sheetPx, _t: { get A() { return A; }, get G() { return G; }, feed, startGps, stopGps, setNavMode, FLY_ZOOM } };
})();
if (typeof window !== 'undefined') window.FlyNav = FlyNav;
