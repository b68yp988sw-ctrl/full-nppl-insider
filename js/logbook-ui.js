/* v91: opens straight into the zoomed-out paper sheet (Done = back) with three tabs: Logbook, Upload, My Logbook Folder.
 * My Log Book: a digital version of a UK microlight pilot's logbook (click a box, type, Tab on).
 * Original NPPL INSIDER design. Totals, the 90-day passenger countdown, logbook photo storage (IndexedDB) and
 * "photo for logbook calculation" (on-device text reading) all live here. */
const LogbookUI = (() => {
  const L = window.LogbookCore;
  const KEY = 'full-nppl-logbook-v3', OLD_KEY = 'full-nppl-logbook-v2';
  const OCR_BASE = 'https://cdn.jsdelivr.net/npm/';
  const OCR_SRC = OCR_BASE + 'tesseract.js@5.1.1/dist/tesseract.min.js';
  const MIN_ROWS = 10;
  let st = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  function todayISO() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function longDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return '';
    return new Date(s + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  /* ---------- storage ---------- */
  function blankState() {
    return { v: 3, rows: [], bf: {}, settings: { cls: '', med: '', lastReg: '', lastType: '', lastCaptain: 'SELF', lastCap: '', lastCat: 'ax' } };
  }
  function migrateV2() {
    let o; try { o = JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); } catch (_) { o = null; }
    if (!o || !Array.isArray(o.entries) || !o.entries.length) return null;
    const t = (m) => Math.round((+m || 0) / 6);
    const s = blankState();
    s.rows = o.entries.map((e) => {
      const sp = t((e.dSPIC || 0) + (e.nSPIC || 0));
      return L.normalize({ date: e.date, type: e.type, reg: e.reg, captain: e.captain, cap: e.cap === 'SPIC' ? 'P1/S' : e.cap, from: e.from, to: e.to, dep: e.dep, arr: e.arr,
        axP1: t((e.dP1 || 0) + (e.nP1 || 0)) + sp, axPUT: t((e.dPUT || 0) + (e.nPUT || 0)), ldg: (e.ldgDay || 0) + (e.ldgNight || 0), remarks: e.remarks });
    });
    if (o.settings) { s.settings.lastReg = o.settings.myReg || ''; s.settings.lastType = o.settings.myType || ''; s.settings.lastCaptain = o.settings.captain || 'SELF'; }
    return s;
  }
  function load() {
    let s; try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { s = null; }
    if (!s || typeof s !== 'object') s = migrateV2() || blankState();
    s.settings = Object.assign(blankState().settings, s.settings || {});
    s.bf = L.normalize(s.bf || {}); s.rows = (Array.isArray(s.rows) ? s.rows : []).map(L.normalize);
    pad(s); return s;
  }
  function pad(s) {
    while (s.rows.length < MIN_ROWS) s.rows.push(L.normalize({}));
    if (!L.isBlank(s.rows[s.rows.length - 1])) s.rows.push(L.normalize({}));
  }
  function save() {
    const rows = st.rows.slice(); while (rows.length && L.isBlank(rows[rows.length - 1])) rows.pop();
    try { localStorage.setItem(KEY, JSON.stringify({ v: 3, rows, bf: st.bf, settings: st.settings })); } catch (_) { /* full */ }
  }

  /* ---------- the book ---------- */
  const COLS = [
    { k: 'date', ph: 'dd/mm/yy', mode: 'text', cls: 'c-date' },
    { k: 'type', list: 'lb-types', cls: 'c-type' }, { k: 'reg', list: 'lb-regs', up: 1, cls: 'c-reg' },
    { k: 'captain', cls: 'c-cap' }, { k: 'cap', list: 'lb-caps', up: 1, cls: 'c-cap2' },
    { k: 'from', list: 'lb-afs', up: 1, cls: 'c-ap' }, { k: 'to', list: 'lb-afs', up: 1, cls: 'c-ap' },
    { k: 'dep', mode: 'numeric', ph: 'hh:mm', cls: 'c-clk' }, { k: 'arr', mode: 'numeric', ph: 'hh:mm', cls: 'c-clk' },
    { k: 'wsP1', h: 1 }, { k: 'wsPUT', h: 1 }, { k: 'axP1', h: 1 }, { k: 'axPUT', h: 1 }, { k: 'ppP1', h: 1 }, { k: 'ppPUT', h: 1 },
    { k: 'pax', h: 1 }, { k: 'ldg', n: 1 }, { k: 'remarks', cls: 'c-rem' }
  ];
  const LABEL = { date: 'Date', type: 'Aircraft type', reg: 'Aircraft registration', captain: 'Captain', cap: 'Holders operating capacity', from: 'From', to: 'To', dep: 'T/O (GMT)', arr: 'Land (GMT)',
    wsP1: 'Weightshift P1', wsPUT: 'Weightshift PUT', axP1: '3 Axis P1', axPUT: '3 Axis PUT', ppP1: 'Powered Parachute P1', ppPUT: 'Powered Parachute PUT', pax: 'Passenger', ldg: 'Landings', remarks: 'Remarks' };
  function show(row, k) {
    if (k === 'date') return L.fmtDate(row.date);
    if (L.TENTH_KEYS.includes(k)) return L.fmtDec(row[k]);
    if (k === 'ldg') return row.ldg ? String(row.ldg) : '';
    return row[k] || '';
  }
  function cellHTML(row, c) {
    const a = 'data-id="' + esc(row.id) + '" data-f="' + c.k + '" aria-label="' + esc(LABEL[c.k]) + '" autocomplete="off" autocapitalize="' + (c.up ? 'characters' : 'none') + '" spellcheck="false"';
    const mode = c.h ? 'decimal' : c.n ? 'numeric' : (c.mode || 'text');
    const sep = c.k === 'wsP1' ? ' lb-page' : '';
    return '<td class="' + (c.k === 'date' ? 'lb-sticky ' : '') + (c.h || c.n ? 'lb-num' : '') + sep + '"><input class="lb-in ' + (c.cls || '') + (c.h ? ' lb-h' : '') + (c.n ? ' lb-l' : '') + '" type="text" inputmode="' + mode + '"' +
      (c.list ? ' list="' + c.list + '"' : '') + (c.ph ? ' placeholder="' + c.ph + '"' : '') + ' value="' + esc(show(row, c.k)) + '" ' + a + '></td>';
  }
  const BIN_SVG = '<svg class="lb-bin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="2" width="6" height="2.8" rx="1.2" fill="#d62f2f"/><rect x="3.2" y="4.6" width="17.6" height="3.2" rx="1.5" fill="#d62f2f"/><path d="M5.7 9h12.6l-.9 10.2a2.3 2.3 0 0 1-2.3 2.1H8.9a2.3 2.3 0 0 1-2.3-2.1L5.7 9z" fill="#d62f2f"/><path d="M9.5 11.6v6.4M12 11.6v6.4M14.5 11.6v6.4" stroke="#fff" stroke-width="1.5" stroke-linecap="round" fill="none"/></svg>';
  function rowHTML(row) {
    return '<tr data-row="' + esc(row.id) + '">' + COLS.map((c) => cellHTML(row, c)).join('') +
      '<td class="lb-x"><button type="button" class="lb-del" data-del="' + esc(row.id) + '" aria-label="Delete this line" title="Delete this line" tabindex="-1">' + BIN_SVG + '</button></td></tr>';
  }
  function sumCell(k, t) { return '<td class="lb-sum lb-num' + (k === 'wsP1' ? ' lb-page' : '') + '" data-sum="' + k + '">' + (L.TENTH_KEYS.includes(k) ? L.fmtDec(t[k], '0.0') : (t[k] || 0)) + '</td>'; }
  function bfRowHTML() {
    const b = st.bf;
    return '<tr class="lb-bf"><td class="lb-sticky lb-lab">Totals Brought Forward</td>' + '<td></td>'.repeat(8) + COLS.slice(9).map((c) => {
      if (c.k === 'remarks') return '<td></td>';
      return '<td class="lb-num' + (c.k === 'wsP1' ? ' lb-page' : '') + '"><input class="lb-in ' + (c.h ? 'lb-h' : 'lb-l') + '" type="text" inputmode="' + (c.h ? 'decimal' : 'numeric') + '" value="' + esc(c.h ? L.fmtDec(b[c.k]) : (b.ldg || '')) + '" data-bf="' + c.k + '" aria-label="Brought forward ' + esc(LABEL[c.k]) + '" autocomplete="off"></td>';
    }).join('') + '<td></td></tr>';
  }
  function cfRowHTML() {
    const t = L.totals(st.rows, st.bf);
    return '<tr class="lb-cf"><td class="lb-sticky lb-lab">Totals Carried Forward</td>' + '<td></td>'.repeat(8) + COLS.slice(9).map((c) => c.k === 'remarks' ? '<td></td>' : sumCell(c.k, t)).join('') + '<td></td></tr>';
  }
  function headHTML() {
    return '<tr class="lb-h1"><th class="lb-sticky" rowspan="2">Date</th><th colspan="2">Aircraft</th><th rowspan="2">Captain</th><th rowspan="2">Holders<br>Operating<br>Capacity</th><th colspan="2">Flight Details</th>' +
      '<th rowspan="2">T/O<br>(GMT)</th><th rowspan="2">Land<br>(GMT)</th><th colspan="2" class="lb-page">Weightshift</th><th colspan="2">3 Axis, 2 Axis,<br>Hybrid, FLM</th><th colspan="2">Powered<br>Parachute</th>' +
      '<th rowspan="2">Passenger<br>(interest only)</th><th rowspan="2" class="lb-ldgh">Ldgs<br><small>(for 90-day check)</small></th><th rowspan="2">Remarks</th><th rowspan="2"></th></tr>' +
      '<tr class="lb-h2"><th>Type</th><th>Reg.</th><th>From</th><th>To</th><th class="lb-page">P1</th><th>PUT</th><th>P1</th><th>PUT</th><th>P1</th><th>PUT</th></tr>';
  }
  function datalists() {
    const uniq = (f) => Array.from(new Set(st.rows.map((r) => r[f]).filter(Boolean))).sort();
    const dl = (id, arr) => '<datalist id="' + id + '">' + arr.map((v) => '<option value="' + esc(v) + '">').join('') + '</datalist>';
    return dl('lb-regs', uniq('reg')) + dl('lb-types', uniq('type')) + dl('lb-afs', Array.from(new Set(uniq('from').concat(uniq('to')))).sort()) + dl('lb-caps', L.CAPS);
  }

  /* v92: the totals card below the table is gone; clean paper like the real pilot logbook */
  function refreshTotals() {
    const t = L.totals(st.rows, st.bf);
    document.querySelectorAll('[data-sum]').forEach((el) => { const k = el.dataset.sum; el.textContent = L.TENTH_KEYS.includes(k) ? L.fmtDec(t[k], '0.0') : (t[k] || 0); });
  }

  /* ---------- view ---------- */
  let ctx0 = null, tab = 'log';
  const TABS = [['log', '📒', 'Logbook', 'lb-paper'], ['up', '⬆️', 'Upload', 'lbt-up'], ['folder', '🗂', 'My Logbook Folder', 'lbt-folder']];
  function view(ctx) {
    ctx0 = ctx; ctx.setNav('computer'); ctx.titleEl.textContent = 'My Log Book'; ctx.btnBack.hidden = false;
    st = load(); tab = 'log';
    const tabs = TABS.map((t) => '<button type="button" role="tab" class="lb-tab' + (t[0] === 'log' ? ' on' : '') + '" id="lbtab-' + t[0] + '" data-tab="' + t[0] + '" aria-selected="' + (t[0] === 'log') + '" aria-controls="' + t[3] + '"><span class="lb-tab-ic" aria-hidden="true">' + t[1] + '</span><span class="lb-tab-tx">' + t[2] + (t[0] === 'folder' ? '<span id="lb-count"></span>' : '') + '</span></button>').join('');
    const photoBtns = (cam, pick, multi) => '<div class="lb-btns"><label class="lb-btn lb-btn-gold lb-file">📷 Take a photo<input type="file" accept="image/*" capture="environment" id="' + cam + '" hidden></label>' +
      '<label class="lb-btn lb-btn-blue lb-file">🖼 Choose from photos<input type="file" accept="image/*"' + (multi ? ' multiple' : '') + ' id="' + pick + '" hidden></label></div>';
    return '<div class="lb lb-screen" id="lb-root">' +
      '<div class="lb-fs-bar" id="lb-fs-bar"><button type="button" class="lb-fs-done" id="lb-fs-done">Done</button><span class="lb-fs-sp"></span><span class="lb-zctl" id="lb-zctl"><button type="button" id="lb-zout" aria-label="Zoom out">−</button><b id="lb-zpct">30%</b><button type="button" id="lb-zin" aria-label="Zoom in">+</button></span></div>' +
      '<nav class="lb-tabs" role="tablist" aria-label="Logbook sections">' + tabs + '</nav>' +
      '<section class="lb-panel lb-paper" id="lb-paper" role="tabpanel" aria-labelledby="lbtab-log"><div class="lb-paper-top"><label class="lb-exp"><span class="lb-exp-l">Class / Type Expires</span><input placeholder="dd/mm/yy" type="text" id="lb-cls" value="' + esc(st.settings.cls) + '" autocomplete="off"></label>' +
      '<label class="lb-exp"><span class="lb-exp-l">Medical Expires</span><input placeholder="dd/mm/yy" type="text" id="lb-med" value="' + esc(st.settings.med) + '" autocomplete="off"></label></div>' +
      '<div class="lb-scroll" id="lb-scroll"><div class="lb-sheet"><div class="lb-zbox" id="lb-zbox"><table class="lb-table"><thead>' + headHTML() + '</thead><tbody id="lb-body">' + bfRowHTML() + st.rows.map(rowHTML).join('') + '</tbody><tfoot id="lb-foot">' + cfRowHTML() + '</tfoot></table></div>' +
      '</div></div>' +
      '<div class="lb-paper-bot"><span>Tap a box and type. Hold a line for options.</span><button type="button" class="lb-addrow" id="lb-addrow">+ Row</button></div></section>' +
      '<section class="lb-panel lb-pane" id="lbt-up" role="tabpanel" aria-labelledby="lbtab-up" hidden><h2>Upload logbook photos</h2>' +
      '<p class="lb-hint">Keep a photo of each page of your logbook in case you lose the book. Photos are saved on this phone in My Logbook Folder, even with no signal. This does not change your hours.</p>' +
      '<div class="lb-mform"><label class="lb-wide">Label (optional)<input type="text" id="lbp-label" placeholder="e.g. Logbook page 12" autocomplete="off"></label><label>Date (optional)<input type="date" id="lbp-date"></label><label>Page number (optional)<input type="text" id="lbp-page" inputmode="numeric" placeholder="e.g. 12" autocomplete="off"></label><label class="lb-wide">Notes (optional)<input type="text" id="lbp-note" placeholder="e.g. Nov 2026 flights" autocomplete="off"></label></div>' +
      photoBtns('lbp-cam', 'lbp-pick', true) + '<p class="lb-msg" id="lbp-msg" hidden></p>' +
      '<button type="button" class="lb-btn lb-btn-ghost" data-tab-go="folder">🗂 Open My Logbook Folder</button></section>' +
      '<section class="lb-panel lb-pane" id="lbt-folder" role="tabpanel" aria-labelledby="lbtab-folder" hidden><h2>My Logbook Folder</h2>' +
      '<p class="lb-hint">Your saved logbook photos, kept on this phone. Tap a photo to view it full screen, zoom, rename, save a copy or delete it.</p>' +
      '<div class="lb-grid" id="lbp-grid"><p class="lb-hint lb-none">Loading photos…</p></div>' +
      '<button type="button" class="lb-btn lb-btn-blue" data-tab-go="up">⬆️ Upload more photos</button></section>' +
      '<div id="lb-dl">' + datalists() + '</div></div>';
  }
  function showTab(id) {
    tab = id;
    document.querySelectorAll('.lb-tab').forEach((b) => { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    TABS.forEach((t) => { const p = $(t[3]); if (p) p.hidden = t[0] !== id; });
    const z = $('lb-zctl'); if (z) z.style.visibility = id === 'log' ? '' : 'hidden';
    hideToast(); closeSheet(); cancelMove();
    if (id === 'folder') renderPhotos();
    const p = $(TABS.find((t) => t[0] === id)[3]); if (p && p.classList.contains('lb-pane')) p.scrollTop = 0;
  }

  /* ---------- binding & Excel-style behaviour ---------- */
  function bind() {
    const root = $('lb-root'); if (!root) return;
    st = st || load();
    document.documentElement.classList.add('lb-fs-open'); document.body.classList.add('lb-modal-open');
    root.addEventListener('input', onInput); root.addEventListener('change', onChange); root.addEventListener('keydown', onKey);
    let selBusy = false; root.addEventListener('focusin', (e) => { if (selBusy) return; const el = e.target; if (el.classList && el.classList.contains('lb-in')) { selBusy = true; try { el.select(); } catch (_) {} selBusy = false; } });
    root.addEventListener('click', onClick);
    $('lb-cls').addEventListener('change', (e) => { st.settings.cls = e.target.value; save(); });
    $('lb-med').addEventListener('change', (e) => { st.settings.med = e.target.value; save(); });
    $('lb-addrow').addEventListener('click', addRowAndFocus);
    $('lbp-cam').addEventListener('change', (e) => addPhotos(e.target)); $('lbp-pick').addEventListener('change', (e) => addPhotos(e.target));
    $('lbp-date').value = todayISO();
    bindZoom();
    bindRowActions();
    updateCount();
  }
  function addRowAndFocus() {
    addRow(); const ins = $('lb-body').querySelectorAll('tr[data-row]'); const last = ins[ins.length - 1]; last.scrollIntoView({ block: 'nearest' }); last.querySelector('input').focus();
  }
  /* leaving the logbook screen (called by the app whenever another screen is drawn) */
  function leave() {
    unbindRowActions();
    document.documentElement.classList.remove('lb-fs-open'); closeModal(); closeModal('lb-modal2');
    if (!document.querySelector('.lb-modal')) document.body.classList.remove('lb-modal-open');
    while (urls.length) URL.revokeObjectURL(urls.pop());
  }
  /* ---------- zoom (the sheet opens zoomed out so the whole width can be seen) ---------- */
  let zoom = 1;
  /* v92: below 100% the sheet is shrunk with transform:scale (layout stays at full size, so iOS Safari never re-flows or
     clamps the text the way it does with CSS zoom at 30%); at 100% and above the CSS zoom of v90 is kept. */
  function applyScale(z) {
    const tb = document.querySelector('.lb-table'), box = $('lb-zbox'); if (!tb || !box) return;
    /* v95: the bin column grows as the sheet shrinks so the red bins stay a usable size when zoomed out */
    tb.style.setProperty('--lb-binw', (z < 1 ? Math.min(80, Math.max(56, Math.round(22 / z))) : 56) + 'px');
    if (z < 1) {
      tb.style.zoom = ''; tb.style.transform = 'scale(' + z + ')'; box.classList.add('lb-scaled');
      box.style.width = Math.ceil(tb.offsetWidth * z) + 'px'; box.style.height = Math.ceil(tb.offsetHeight * z) + 'px';
    } else {
      tb.style.transform = ''; box.classList.remove('lb-scaled'); box.style.width = ''; box.style.height = '';
      tb.style.zoom = z === 1 ? '' : z;
    }
  }
  function setZoom(z, px, py) {
    const sc = $('lb-scroll'), tb = document.querySelector('.lb-table'); if (!sc || !tb) return;
    const z0 = zoom; zoom = Math.max(0.25, Math.min(3, Math.round(z * 100) / 100));
    const cx = (sc.scrollLeft + (px == null ? sc.clientWidth / 2 : px)) / z0, cy = (sc.scrollTop + (py == null ? sc.clientHeight / 2 : py)) / z0;
    applyScale(zoom);
    sc.scrollLeft = cx * zoom - (px == null ? sc.clientWidth / 2 : px); sc.scrollTop = cy * zoom - (py == null ? sc.clientHeight / 2 : py);
    const p = $('lb-zpct'); if (p) p.textContent = Math.round(zoom * 100) + '%';
  }
  function fitZoom() {
    const sc = $('lb-scroll'), tb = document.querySelector('.lb-table'); setZoom(1); sc.scrollLeft = 0; sc.scrollTop = 0;
    setZoom(Math.min(1, Math.floor((sc.clientWidth - 2) / tb.offsetWidth * 100) / 100)); sc.scrollLeft = 0; sc.scrollTop = 0;
  }
  function bindZoom() {
    zoom = 1; const sc = $('lb-scroll');
    $('lb-fs-done').addEventListener('click', () => { if (ctx0 && ctx0.goBack) ctx0.goBack(); else history.back(); });
    $('lb-zin').addEventListener('click', () => setZoom(zoom + 0.25)); $('lb-zout').addEventListener('click', () => setZoom(zoom - 0.25));
    /* starting position: zoomed right out (30%) on a phone; fitted to the screen on a wide display */
    if (window.innerWidth < 700) {
      const tb = document.querySelector('.lb-table');
      setZoom(Math.max(0.25, Math.min(0.5, Math.floor((sc.clientWidth - 2) / tb.offsetWidth * 100) / 100)));
      /* v95: the bin column widens as the sheet shrinks, so re-fit until the whole width really is on screen */
      for (let i = 0; i < 4 && zoom > 0.25 && tb.offsetWidth * zoom > sc.clientWidth - 2; i++) setZoom(Math.max(0.25, Math.floor((sc.clientWidth - 2) / tb.offsetWidth * 100) / 100));
    } else fitZoom();
    if (window.ResizeObserver) { const tb = document.querySelector('.lb-table'); new ResizeObserver(() => { if (zoom < 1) applyScale(zoom); }).observe(tb); }
    sc.scrollLeft = 0; sc.scrollTop = 0;
    let d0 = 0, z0 = 1;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    sc.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = zoom; } }, { passive: true });
    sc.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault();
      const r = sc.getBoundingClientRect();
      setZoom(z0 * dist(e.touches) / d0, (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top);
    }, { passive: false });
    sc.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  }
  function defaultLdg(row) {
    if (row.ldg || row.ldgSet || !row.date || !L.isSole(row) || (row.wsP1 + row.axP1 + row.ppP1) <= 0) return;
    row.ldg = 1; putCell(row, 'ldg');
  }
  function rowOf(el) { const id = el.dataset.id; return st.rows.find((r) => r.id === id); }
  function cellEl(row, k) { return document.querySelector('input[data-id="' + row.id + '"][data-f="' + k + '"]'); }
  function putCell(row, k) { const el = cellEl(row, k); if (el) el.value = show(row, k); }
  function addRow() {
    const r = L.normalize({}); st.rows.push(r);
    const tb = $('lb-body'); tb.insertAdjacentHTML('beforeend', rowHTML(r)); return r;
  }
  function ensureTrailingBlank() { if (!L.isBlank(st.rows[st.rows.length - 1])) addRow(); }

  function onInput(ev) {
    const el = ev.target;
    if (el.dataset.bf) { const k = el.dataset.bf; const v = k === 'ldg' ? Math.max(0, parseInt(el.value, 10) || 0) : L.parseHours(el.value); if (v != null) { st.bf[k] = v; refreshTotals(); } return; }
    if (!el.dataset.f) return;
    const row = rowOf(el), f = el.dataset.f; if (!row) return;
    if (L.TENTH_KEYS.includes(f)) { const v = L.parseHours(el.value); if (v != null) { row[f] = v; if (f !== 'pax') row.auto = 0; refreshTotals(); } }
    else if (f === 'ldg') { row.ldg = Math.max(0, parseInt(el.value, 10) || 0); row.ldgSet = 1; refreshTotals(); }
    ensureTrailingBlankSoon();
  }
  let tb1 = 0;
  function ensureTrailingBlankSoon() {
    /* a row that has any text typed in it is "used", so a fresh blank row appears under it */
    clearTimeout(tb1); tb1 = setTimeout(() => {
      const els = Array.from($('lb-body').querySelectorAll('tr[data-row]')); const last = els[els.length - 1]; if (!last) return;
      if (Array.from(last.querySelectorAll('input')).some((i) => i.value.trim())) addRow();
    }, 0);
  }
  function autoHours(row) {
    const hoursSet = L.HOUR_KEYS.some((k) => row[k] > 0);
    if (hoursSet && !row.auto) return;
    const b = L.blockTenths(row.dep, row.arr); if (b == null) return;
    const cat = L.guessCat(row.type, st.settings.lastCat);
    const a = L.allocate(cat, row.cap, b);
    L.HOUR_KEYS.forEach((k) => { row[k] = a[k]; putCell(row, k); });
    row.auto = 1;
  }
  function firstTouch(row) {
    const s = st.settings;
    if (L.isBlank(row)) return;
    if (!row.reg && s.lastReg) { row.reg = s.lastReg; putCell(row, 'reg'); }
    if (!row.type && s.lastType) { row.type = s.lastType; putCell(row, 'type'); }
    if (!row.captain && s.lastCaptain) { row.captain = s.lastCaptain; putCell(row, 'captain'); }
    if (!row.cap && s.lastCap) { row.cap = s.lastCap; putCell(row, 'cap'); }
  }
  function onChange(ev) {
    const el = ev.target;
    if (el.dataset.bf) {
      const k = el.dataset.bf;
      if (k === 'ldg') { st.bf.ldg = Math.max(0, parseInt(el.value, 10) || 0); el.value = st.bf.ldg || ''; }
      else { const v = L.parseHours(el.value); if (el.value.trim() && v == null) { el.classList.add('lb-bad'); return; } el.classList.remove('lb-bad'); st.bf[k] = v || 0; el.value = L.fmtDec(st.bf[k]); }
      save(); refreshTotals(); return;
    }
    const row = el.dataset.id ? rowOf(el) : null, f = el.dataset.f; if (!row || !f) return;
    const v = el.value.trim(); el.classList.remove('lb-bad');
    if (f === 'date') { const p = L.parseDate(v); if (v && !p) { el.classList.add('lb-bad'); row.date = ''; } else { row.date = p || ''; el.value = L.fmtDate(row.date); } }
    else if (f === 'dep' || f === 'arr') { const n = L.normClock(v); if (v && !n) el.classList.add('lb-bad'); row[f] = n; if (n) el.value = n; }
    else if (L.TENTH_KEYS.includes(f)) { const p = L.parseHours(v); if (v && p == null) { el.classList.add('lb-bad'); return; } row[f] = p || 0; if (f !== 'pax') row.auto = 0; el.value = L.fmtDec(row[f]); }
    else if (f === 'ldg') { row.ldg = Math.max(0, parseInt(v, 10) || 0); row.ldgSet = 1; el.value = row.ldg || ''; }
    else { row[f] = (el.dataset.f === 'reg' || f === 'from' || f === 'to' || f === 'cap') ? v.toUpperCase() : v; if (el.value !== row[f]) el.value = row[f]; }
    if (f === 'reg' && row.reg) st.settings.lastReg = row.reg;
    if (f === 'type' && row.type) { st.settings.lastType = row.type; st.settings.lastCat = L.guessCat(row.type, st.settings.lastCat); }
    if (f === 'captain' && row.captain) st.settings.lastCaptain = row.captain;
    if (f === 'cap' && row.cap) st.settings.lastCap = row.cap;
    if (['dep', 'arr', 'cap', 'type'].includes(f)) autoHours(row);
    firstTouch(row);
    if (['dep', 'arr', 'cap', 'type', 'wsP1', 'wsPUT', 'axP1', 'axPUT', 'ppP1', 'ppPUT'].includes(f)) autoHours(row);
    defaultLdg(row); ensureTrailingBlank(); save(); refreshTotals();
    if (['reg', 'type', 'from', 'to'].includes(f) && row[f]) addOpt(f === 'reg' ? 'lb-regs' : f === 'type' ? 'lb-types' : 'lb-afs', row[f]);
  }
  function addOpt(listId, v) {
    const dl = $(listId); if (!dl) return;
    if (Array.from(dl.options).some((o) => o.value === v)) return;
    const o = document.createElement('option'); o.value = v; dl.appendChild(o);
  }
  function onClick(ev) {
    const el = ev.target;
    const tbt = el.closest && el.closest('[data-tab]'); if (tbt) { showTab(tbt.dataset.tab); return; }
    const tg = el.closest && el.closest('[data-tab-go]'); if (tg) { showTab(tg.dataset.tabGo); return; }
    if (el.dataset && el.dataset.f === 'date' && !el.value.trim()) {
      const row = rowOf(el); if (!row) return; row.date = todayISO(); el.value = L.fmtDate(row.date); el.select(); firstTouch(row); defaultLdg(row); ensureTrailingBlank(); save(); refreshTotals();
    }
    const as = el.closest && el.closest('[data-as]'); if (as) { onSheet(as.dataset.as, as); return; }
    if (el.closest && el.closest('[data-undo]')) { doUndo(); return; }
    const d = el.closest && el.closest('[data-del]');
    if (d) deleteRow(d.dataset.del);
  }
  function onKey(ev) {
    const el = ev.target;
    if (!el.classList || !el.classList.contains('lb-in')) return;
    const td = el.closest('td'), tr = td.parentElement, col = td.cellIndex;
    const go = (row, c) => { if (!row) return false; const i = row.cells[c] && row.cells[c].querySelector('input'); if (i) { i.focus(); return true; } return false; };
    const rows = () => Array.from($('lb-body').querySelectorAll('tr'));
    const k = ev.key;
    if (k === 'Enter' || k === 'ArrowDown' || k === 'ArrowUp') {
      if (k === 'Enter') el.blur(), el.focus(); /* commit the value first */
      const all = rows(); let i = all.indexOf(tr) + (k === 'ArrowUp' ? -1 : 1);
      if (i >= all.length && k === 'Enter') { addRow(); all.push(...rows().slice(all.length)); }
      while (all[i] && !all[i].cells[col].querySelector('input')) i += (k === 'ArrowUp' ? -1 : 1);
      if (all[i]) { ev.preventDefault(); go(all[i], col); }
    } else if ((k === 'ArrowRight' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) || (k === 'ArrowLeft' && el.selectionStart === 0 && el.selectionEnd === 0)) {
      let c = col + (k === 'ArrowLeft' ? -1 : 1);
      while (tr.cells[c] && !tr.cells[c].querySelector('input')) c += (k === 'ArrowLeft' ? -1 : 1);
      if (tr.cells[c]) { ev.preventDefault(); go(tr, c); }
    }
  }

  /* ---------- photos (IndexedDB) ---------- */
  const DB_NAME = 'nppl-logbook-photos', STORE = 'photos';
  function db() {
    return new Promise((res, rej) => {
      if (!('indexedDB' in window)) return rej(new Error('This browser cannot store photos.'));
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(STORE, mode); const s = t.objectStore(STORE); let out;
      const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => { d.close(); res(out); }; t.onerror = () => { d.close(); rej(t.error); }; t.onabort = () => { d.close(); rej(t.error || new Error('Storage full')); };
    });
  }
  const Photos = {
    put: (p) => tx('readwrite', (s) => s.put(p)),
    all: async () => ((await tx('readonly', (s) => s.getAll())) || []).sort((a, b) => b.created - a.created),
    get: (id) => tx('readonly', (s) => s.get(id)),
    del: (id) => tx('readwrite', (s) => s.delete(id))
  };
  async function shrink(file, max = 1600, q = 0.82) {
    let src, w, h;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = src.width; h = src.height; }
    catch (_) {
      src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not open that picture.')); i.src = URL.createObjectURL(file); });
      w = src.naturalWidth; h = src.naturalHeight;
    }
    const k = Math.min(1, max / Math.max(w, h)); const cw = Math.round(w * k), ch = Math.round(h * k);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.getContext('2d').drawImage(src, 0, 0, cw, ch);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', q));
    if (!blob) throw new Error('Could not save that picture.');
    return { blob, w: cw, h: ch };
  }
  async function savePhoto(file, meta) {
    meta = meta || {};
    const s = await shrink(file);
    let thumb = null; try { thumb = (await shrink(s.blob, 420, 0.72)).blob; } catch (_) { /* the full photo is used instead */ }
    const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), created: Date.now(), label: meta.label || '', date: meta.date || '', page: meta.page || '', note: meta.note || '', blob: s.blob, thumb, w: s.w, h: s.h };
    await Photos.put(p);
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) { /* best effort */ }
    return p;
  }
  async function updateCount() { try { const n = (await Photos.all()).length; const c = $('lb-count'); if (c) c.textContent = n ? ' (' + n + ')' : ''; } catch (_) {} }
  function msg(id, text, ok) { const m = $(id); if (!m) return; m.hidden = !text; m.textContent = text || ''; m.className = 'lb-msg ' + (ok ? 'ok' : 'bad'); }
  function download(blob, name) {
    const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
  }

  function modal(html, cls, id) {
    closeModal(id);
    const m = document.createElement('div'); m.id = id || 'lb-modal'; m.className = 'lb-modal ' + (cls || '');
    m.innerHTML = '<div class="lb-modal-box" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(m); document.body.classList.add('lb-modal-open'); return m;
  }
  function closeModal(id) {
    const m = $(id || 'lb-modal'); if (m) { m.querySelectorAll('img[data-url]').forEach((i) => URL.revokeObjectURL(i.dataset.url)); m.remove(); }
    if (!document.querySelector('.lb-modal')) document.body.classList.remove('lb-modal-open');
  }

  const urls = [];
  function photoDate(p) { return p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? new Date(p.date + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC' }) : new Date(p.created).toLocaleDateString('en-GB'); }
  function photoTitle(p) { return p.label || (p.page ? 'Page ' + p.page : 'Logbook photo'); }
  async function renderPhotos() {
    const g = $('lbp-grid'); if (!g) return;
    let list = [];
    try { list = await Photos.all(); } catch (e) { g.innerHTML = '<p class="lb-hint lb-none">Photos cannot be stored in this browser: ' + esc(e.message || e) + '</p>'; return; }
    while (urls.length) URL.revokeObjectURL(urls.pop());
    updateCount();
    if (!list.length) { g.innerHTML = '<p class="lb-empty lb-none">No photos in your folder yet.<br>Use the <b>Upload</b> tab to add a photo of a logbook page.</p>'; return; }
    g.innerHTML = list.map((p) => { const u = URL.createObjectURL(p.thumb || p.blob); urls.push(u);
      return '<button type="button" class="lb-ph" data-ph="' + esc(p.id) + '"><img src="' + u + '" alt="' + esc(photoTitle(p)) + '"><span><b>' + esc(photoTitle(p)) + '</b><br>' + esc(photoDate(p)) + (p.label && p.page ? ' · Page ' + esc(p.page) : '') + (p.note ? '<br>' + esc(p.note) : '') + '</span></button>'; }).join('');
    g.querySelectorAll('[data-ph]').forEach((b) => b.addEventListener('click', () => openPhoto(b.dataset.ph)));
  }
  async function addPhotos(input) {
    const files = Array.from(input.files || []); input.value = ''; if (!files.length) return;
    msg('lbp-msg', 'Saving ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + '…', true);
    try {
      const meta = { label: ($('lbp-label').value || '').trim(), date: $('lbp-date').value || '', page: ($('lbp-page').value || '').trim(), note: ($('lbp-note').value || '').trim() };
      for (const f of files) await savePhoto(f, meta);
      $('lbp-label').value = ''; $('lbp-page').value = ''; $('lbp-note').value = ''; $('lbp-date').value = todayISO();
      msg('lbp-msg', files.length + ' photo' + (files.length > 1 ? 's' : '') + ' saved to My Logbook Folder.', true); updateCount();
    } catch (e) { msg('lbp-msg', 'Could not save the photo: ' + (e && e.message || e)); }
  }
  async function openPhoto(id) {
    const p = await Photos.get(id); if (!p) return;
    const u = URL.createObjectURL(p.blob);
    const m = modal('<div class="lb-modal-h"><b id="lbm-title">' + esc(photoTitle(p)) + '</b><button type="button" class="lb-xbtn" id="lbm-close" aria-label="Close">✕</button></div>' +
      '<div class="lb-zoom"><img id="lbm-img" src="' + u + '" data-url="' + u + '" alt="' + esc(photoTitle(p)) + '"></div>' +
      '<div class="lb-modal-tools"><button type="button" class="lb-chip" id="lbm-out" aria-label="Zoom out">−</button><button type="button" class="lb-chip" id="lbm-fit">Fit</button><button type="button" class="lb-chip" id="lbm-in" aria-label="Zoom in">＋</button></div>' +
      '<label class="lb-rename">Name<input type="text" id="lbm-label" value="' + esc(p.label) + '" placeholder="Give this photo a name" autocomplete="off"></label>' +
      '<details class="lb-more"><summary>Date, page and notes</summary><div class="lb-mform"><label>Date<input type="date" id="lbm-date" value="' + esc(p.date || '') + '"></label><label>Page number<input type="text" id="lbm-page" value="' + esc(p.page) + '"></label><label class="lb-wide">Notes<input type="text" id="lbm-note" value="' + esc(p.note) + '"></label></div></details>' +
      '<div class="lb-btns"><button type="button" class="lb-btn lb-btn-gold" id="lbm-upd">Save changes</button><button type="button" class="lb-btn lb-btn-blue" id="lbm-save">Download</button><button type="button" class="lb-btn lb-btn-red" id="lbm-del">Delete</button></div><p class="lb-msg" id="lbm-msg" hidden></p>', 'lb-modal-photo lb-modal-top', 'lb-modal2');
    let z = 1; const img = m.querySelector('#lbm-img');
    const setZ = (v) => { z = Math.max(1, Math.min(5, v)); img.style.width = (z * 100) + '%'; };
    m.querySelector('#lbm-in').onclick = () => setZ(z + 0.5); m.querySelector('#lbm-out').onclick = () => setZ(z - 0.5); m.querySelector('#lbm-fit').onclick = () => setZ(1);
    img.addEventListener('dblclick', () => setZ(z > 1 ? 1 : 2.5));
    const close = () => closeModal('lb-modal2');
    m.querySelector('#lbm-close').onclick = close;
    const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const fname = () => 'logbook-' + (slug(p.label) || (p.page ? 'page-' + slug(p.page) : 'photo')) + '-' + new Date(p.created).toISOString().slice(0, 10) + '.jpg';
    m.querySelector('#lbm-save').onclick = async () => {
      const name = fname(), file = new File([p.blob], name, { type: 'image/jpeg' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Logbook photo' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      download(p.blob, name);
    };
    m.querySelector('#lbm-upd').onclick = async () => {
      p.label = m.querySelector('#lbm-label').value.trim(); p.date = m.querySelector('#lbm-date').value || ''; p.page = m.querySelector('#lbm-page').value.trim(); p.note = m.querySelector('#lbm-note').value.trim();
      await Photos.put(p); m.querySelector('#lbm-title').textContent = photoTitle(p); msg('lbm-msg', 'Saved.', true); renderPhotos();
    };
    m.querySelector('#lbm-del').onclick = async () => { if (!confirm('Delete this logbook photo from the app?')) return; await Photos.del(p.id); close(); renderPhotos(); updateCount(); };
  }

  /* ---------- photo for logbook calculation ---------- */
  function loadOcr() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = OCR_SRC; s.async = true;
      s.onload = () => window.Tesseract ? res(window.Tesseract) : rej(new Error('reader did not load'));
      s.onerror = () => rej(new Error('needs an internet connection the first time')); document.head.appendChild(s);
    });
  }
  async function readText(blob, onProg) {
    if (typeof window.__lbOcr === 'function') return window.__lbOcr(blob); /* test hook */
    if (navigator.onLine === false) throw new Error('you are offline');
    const T = await loadOcr();
    let worker = null, timer = 0;
    const work = (async () => {
      worker = await T.createWorker('eng', 1, { workerPath: OCR_BASE + 'tesseract.js@5.1.1/dist/worker.min.js', corePath: OCR_BASE + 'tesseract.js-core@5.1.1', langPath: OCR_BASE + '@tesseract.js-data/eng/4.0.0_best_int',
        logger: (m) => { if (m && m.status && onProg) onProg(m.status, typeof m.progress === 'number' ? m.progress : 0); } });
      const r = await worker.recognize(blob); return (r && r.data && r.data.text) || '';
    })();
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('it took too long, check your signal')), 150000); });
    try { return await Promise.race([work, limit]); } finally { clearTimeout(timer); if (worker) worker.terminate().catch(() => {}); }
  }
  function scanRowHTML(r, i) {
    const opt = (arr, v) => arr.map((c) => '<option value="' + esc(c.v || c) + '"' + ((c.v || c) === v ? ' selected' : '') + '>' + esc(c.label || c) + '</option>').join('');
    return '<div class="lb-sr" data-sr="' + i + '"><div class="lb-sr-h"><b>Flight ' + (i + 1) + '</b><button type="button" class="lb-xbtn" data-sr-del="' + i + '" aria-label="Remove this flight">✕</button></div><div class="lb-sr-grid">' +
      '<label>Date<input type="text" data-k="date" placeholder="dd/mm/yy" value="' + esc(L.fmtDate(r.date)) + '"></label>' +
      '<label>Reg.<input type="text" data-k="reg" autocapitalize="characters" value="' + esc(r.reg) + '"></label>' +
      '<label>Type<input type="text" data-k="type" value="' + esc(r.type) + '"></label>' +
      '<label>Capacity<select data-k="cap">' + opt(L.CAPS, r.cap) + '</select></label>' +
      '<label class="lb-sr-w">Class of aircraft<select data-k="cat">' + opt(L.CATS, r.cat) + '</select></label>' +
      '<label>From<input type="text" data-k="from" autocapitalize="characters" value="' + esc(r.from) + '"></label><label>To<input type="text" data-k="to" autocapitalize="characters" value="' + esc(r.to) + '"></label>' +
      '<label>T/O (GMT)<input type="text" inputmode="numeric" data-k="dep" placeholder="hh:mm" value="' + esc(r.dep) + '"></label><label>Land (GMT)<input type="text" inputmode="numeric" data-k="arr" placeholder="hh:mm" value="' + esc(r.arr) + '"></label>' +
      '<label>Hours (decimal)<input type="text" inputmode="decimal" data-k="hrs" placeholder="1.1" value="' + esc(L.fmtDec(r.tenths)) + '"></label>' +
      '<label>Landings<input type="number" inputmode="numeric" min="0" data-k="ldg" value="' + (r.ldg || 0) + '"></label></div></div>';
  }
  function scanVals(m) { return Array.from(m.querySelectorAll('.lb-sr')).map((el) => { const o = {}; el.querySelectorAll('[data-k]').forEach((i) => { o[i.dataset.k] = (i.value || '').trim(); }); return o; }); }
  function fromVals(o) { return { date: L.parseDate(o.date) || '', reg: o.reg.toUpperCase(), type: o.type, cap: o.cap, cat: o.cat, from: o.from.toUpperCase(), to: o.to.toUpperCase(), dep: o.dep, arr: o.arr, tenths: L.parseHours(o.hrs) || 0, ldg: parseInt(o.ldg, 10) || 0 }; }
  async function startScan(input) {
    const file = (input.files || [])[0]; input.value = ''; if (!file) return;
    let shr;
    try { shr = await shrink(file, 2000, 0.85); } catch (e) { alert('Could not open that picture: ' + (e.message || e)); return; }
    const u = URL.createObjectURL(shr.blob), s = st.settings;
    let rows = [];
    const blank = () => ({ date: '', reg: s.lastReg, type: s.lastType, cap: s.lastCap || 'P1', cat: L.guessCat(s.lastType, 'ax'), from: '', to: '', dep: '', arr: '', tenths: 0, ldg: 1 });
    const m = modal('<div class="lb-modal-h"><b>Photo for logbook calculation</b><button type="button" class="lb-xbtn" id="lbs-close" aria-label="Close">✕</button></div>' +
      '<div class="lb-zoom lb-zoom-scan"><img id="lbs-img" src="' + u + '" data-url="' + u + '" alt="Your logbook page"></div>' +
      '<p class="lb-scan-note">Review and confirm. On-device Optical Character Recognition (OCR) works best on clear writing. Check every number against the photo before you add the flights.</p>' +
      '<p class="lb-scan-status" id="lbs-status">Reading the page…</p><div id="lbs-rows"></div>' +
      '<button type="button" class="lb-chip" id="lbs-add">＋ Add a flight from this page</button>' +
      '<label class="lb-check"><input type="checkbox" id="lbs-keep" checked> Also save this photo to my storage</label>' +
      '<div class="lb-btns"><button type="button" class="lb-btn lb-btn-gold" id="lbs-import">Add to Logbook &amp; Recalculate</button><button type="button" class="lb-btn lb-btn-ghost" id="lbs-cancel">Cancel</button></div><p class="lb-msg" id="lbs-msg" hidden></p>', 'lb-modal-scan');
    const draw = () => {
      const box = m.querySelector('#lbs-rows'); box.innerHTML = rows.map(scanRowHTML).join('');
      box.querySelectorAll('[data-sr-del]').forEach((b) => b.addEventListener('click', () => { rows = scanVals(m).map(fromVals); rows.splice(+b.dataset.srDel, 1); draw(); }));
    };
    m.querySelector('#lbs-close').onclick = () => closeModal(); m.querySelector('#lbs-cancel').onclick = () => closeModal();
    m.querySelector('#lbs-add').onclick = () => { rows = scanVals(m).map(fromVals); rows.push(blank()); draw(); const all = m.querySelectorAll('.lb-sr'); all[all.length - 1].scrollIntoView({ block: 'center' }); };
    m.querySelector('#lbs-import').onclick = async () => {
      const list = scanVals(m), out = [];
      for (let i = 0; i < list.length; i++) {
        const o = list[i]; const date = L.parseDate(o.date);
        const tenths = L.parseHours(o.hrs) ?? L.blockTenths(o.dep, o.arr);
        if (!date) return msg('lbs-msg', 'Flight ' + (i + 1) + ': put in the date (dd/mm/yy).');
        if (!tenths) return msg('lbs-msg', 'Flight ' + (i + 1) + ': put in the hours or both times.');
        out.push(L.normalize(Object.assign({ date, reg: o.reg, type: o.type, captain: s.lastCaptain, cap: o.cap, from: o.from, to: o.to, dep: L.normClock(o.dep) || '', arr: L.normClock(o.arr) || '', ldg: parseInt(o.ldg, 10) || 0, remarks: 'From photo' }, L.allocate(o.cat, o.cap, tenths))));
      }
      if (!out.length) return msg('lbs-msg', 'There are no flights to add yet.');
      if (m.querySelector('#lbs-keep').checked) { try { await savePhoto(shr.blob, { label: 'Scanned logbook page', date: todayISO(), note: 'Scanned ' + new Date().toLocaleDateString('en-GB') }); } catch (_) { /* carry on */ } }
      const keep = st.rows.filter((r) => !L.isBlank(r)); st.rows = keep.concat(out); pad(st); st.settings.lastCap = out[out.length - 1].cap || st.settings.lastCap; save();
      closeModal(); showTab('log'); rerender(); updateCount(); const row = document.querySelector('tr[data-row="' + out[out.length - 1].id + '"]'); if (row) row.scrollIntoView({ block: 'center' });
    };
    draw();
    const status = m.querySelector('#lbs-status');
    try {
      const text = await readText(shr.blob, (p, f) => { if (status.isConnected) status.textContent = 'Reading the page… ' + (p === 'recognizing text' ? Math.round(f * 100) + '%' : (p === 'loading language traineddata' ? 'first time: downloading the reader (about 3 MB)' : p)); });
      if (!m.isConnected) return;
      const found = L.parseOcrText(text).map((r) => Object.assign(r, { cap: s.lastCap || 'P1', cat: r.cat || L.guessCat(r.type, 'ax') }));
      rows = scanVals(m).map(fromVals).concat(found); draw();
      status.textContent = found.length ? 'Found ' + found.length + ' possible flight' + (found.length > 1 ? 's' : '') + '. Check each one against the photo, fix anything wrong, then add them.'
        : 'No flights could be read automatically (handwriting is hard for the reader). Type them in below while looking at the photo.';
      status.className = 'lb-scan-status ' + (found.length ? 'ok' : 'warn');
      if (!found.length && !rows.length) { rows = [blank()]; draw(); }
    } catch (e) {
      if (!m.isConnected) return;
      status.textContent = 'Could not read the page automatically (' + (e && e.message || e) + '). Type the flights in below while looking at the photo.'; status.className = 'lb-scan-status warn';
      if (!rows.length) { rows = [blank()]; draw(); }
    }
  }

  /* ---------- v95: bin delete (with undo), long-press line menu, drag to reorder ---------- */
  const LP_MS = 500, LP_SLOP = 10, DRAG_START = 8;
  let dtag = null, lp = null, drag = null, pend = null, tap = null, moveId = null, sheetId = null, swallowUntil = 0, undoT = 0, undoInfo = null, autoRAF = 0, autoV = 0, ind = null;
  const bodyRows = () => Array.from($('lb-body').querySelectorAll('tr[data-row]'));
  const trOf = (id) => document.querySelector('#lb-body tr[data-row="' + id + '"]');
  function clearHL() { document.querySelectorAll('#lb-body tr.lb-row-hl, #lb-body tr.lb-lifted').forEach((t) => { t.classList.remove('lb-row-hl', 'lb-lifted'); }); }
  function setHL(id, lifted) { clearHL(); const t = trOf(id); if (t) { t.classList.add('lb-row-hl'); if (lifted) t.classList.add('lb-lifted'); } }
  function flash(tr) { if (!tr) return; tr.classList.add('lb-flash'); setTimeout(() => tr.classList.remove('lb-flash'), 1000); }
  function trimTail() {
    while (st.rows.length > MIN_ROWS && L.isBlank(st.rows[st.rows.length - 1]) && L.isBlank(st.rows[st.rows.length - 2])) { const r = st.rows.pop(); const t = trOf(r.id); if (t) t.remove(); }
  }
  function keepVisible(tr) {
    const sc = $('lb-scroll'); if (!sc || !tr) return; const a = sc.getBoundingClientRect(), r = tr.getBoundingClientRect();
    const sh = document.querySelector('.lb-as'); const bottom = sh ? sh.getBoundingClientRect().top - 10 : a.bottom - 8;
    if (r.bottom > bottom) sc.scrollTop += r.bottom - bottom; else if (r.top < a.top + 4) sc.scrollTop -= a.top + 4 - r.top;
  }

  /* delete (bin or menu): removes the line at once, with a 5 second Undo toast so a stray tap is never final */
  function deleteRow(id) {
    const idx = st.rows.findIndex((r) => r.id === id); if (idx < 0) return;
    const row = st.rows[idx], blank = L.isBlank(row), tr = trOf(id);
    st.rows.splice(idx, 1); if (tr) tr.remove();
    while (st.rows.length < MIN_ROWS) addRow(); ensureTrailingBlank(); save(); refreshTotals();
    if (!blank) showToast('Line deleted', { row, idx }); else hideToast();
  }
  function showToast(msg, info) {
    hideToast(); undoInfo = info;
    const t = document.createElement('div'); t.id = 'lb-toast'; t.className = 'lb-toast'; t.setAttribute('role', 'status');
    t.innerHTML = '<span>' + esc(msg) + ' · </span><button type="button" data-undo="1">Undo</button>';
    $('lb-root').appendChild(t); undoT = setTimeout(hideToast, 5000);
  }
  function hideToast() { clearTimeout(undoT); undoInfo = null; const t = $('lb-toast'); if (t) t.remove(); }
  function doUndo() {
    const u = undoInfo; hideToast(); if (!u) return;
    if (u.kind === 'reset') {
      /* v96: put the cleared line's contents back in the same place */
      const i = st.rows.findIndex((r) => r.id === u.row.id);
      if (i >= 0) { st.rows[i] = u.row; const t = trOf(u.row.id); if (t) t.outerHTML = rowHTML(u.row); }
      else { const at = Math.min(u.idx, st.rows.length); st.rows.splice(at, 0, u.row); const nx = st.rows[at + 1] && trOf(st.rows[at + 1].id); if (nx) nx.insertAdjacentHTML('beforebegin', rowHTML(u.row)); else $('lb-body').insertAdjacentHTML('beforeend', rowHTML(u.row)); }
      ensureTrailingBlank(); save(); refreshTotals(); const t = trOf(u.row.id); flash(t); keepVisible(t); return;
    }
    const at = Math.min(u.idx, st.rows.length); st.rows.splice(at, 0, u.row);
    const next = st.rows[at + 1] && trOf(st.rows[at + 1].id);
    if (next) next.insertAdjacentHTML('beforebegin', rowHTML(u.row)); else $('lb-body').insertAdjacentHTML('beforeend', rowHTML(u.row));
    trimTail(); ensureTrailingBlank(); save(); refreshTotals(); const t = trOf(u.row.id); flash(t); keepVisible(t);
  }
  /* v96: reset clears every cell of the line but leaves the line where it is; 5 second Undo restores the contents */
  function resetRow(id) {
    const idx = st.rows.findIndex((r) => r.id === id); if (idx < 0) return;
    const row = st.rows[idx]; if (L.isBlank(row)) return;
    const prev = JSON.parse(JSON.stringify(row));
    const blank = L.normalize({ id: row.id }); st.rows[idx] = blank;
    const tr = trOf(id); if (tr) tr.outerHTML = rowHTML(blank);
    ensureTrailingBlank(); save(); refreshTotals();
    showToast('Line reset', { kind: 'reset', row: prev, idx }); flash(trOf(id));
  }

  /* line menu (bottom sheet at normal size, outside the zoomed sheet) */
  function openSheet(id) {
    closeSheet(true); const idx = st.rows.findIndex((r) => r.id === id); if (idx < 0) return;
    sheetId = id; setHL(id); swallowUntil = Date.now() + 450;
    const row = st.rows[idx], bits = [L.fmtDate(row.date), row.reg, row.from && row.to ? row.from + '→' + row.to : row.from || row.to].filter(Boolean);
    /* v96: picture tiles in the Study / Exams oval-tile style, one generated picture and colour per action */
    const b = (a, label, cls, dis) => '<button type="button" class="lb-as-b lb-mt ' + (cls || '') + '" data-as="' + a + '"' + (dis ? ' disabled' : '') + '><span class="lb-mt-tx">' + label + '</span></button>';
    const w = document.createElement('div'); w.id = 'lb-as-wrap'; w.className = 'lb-as-wrap';
    w.innerHTML = '<div class="lb-as-back" data-as="cancel" data-back="1"></div><div class="lb-as lb-as-tiles" role="dialog" aria-modal="true" aria-label="Line options"><div class="lb-as-t"><b>Line ' + (idx + 1) + '</b><span>' + esc(bits.length ? bits.join(' · ') : 'empty line') + '</span></div><div class="lb-as-g">' +
      b('above', 'Add line above', 'lb-mt-above') + b('below', 'Add line below', 'lb-mt-below') + b('swapup', 'Swap with line above', 'lb-mt-swapup', idx === 0) + b('swapdown', 'Swap with line below', 'lb-mt-swapdown', idx === st.rows.length - 1) +
      b('move', 'Move line (drag)', 'lb-mt-move') + b('reset', 'Reset line', 'lb-mt-reset', L.isBlank(row)) +
      b('delete', 'Delete line', 'lb-mt-delete') + '</div><button type="button" class="lb-as-b lb-as-cancel" data-as="cancel">Cancel</button></div>';
    $('lb-root').appendChild(w); $('lb-root').classList.add('lb-as-open'); keepVisible(trOf(id));
  }
  function closeSheet(keep) { const w = $('lb-as-wrap'); if (w) w.remove(); const r = $('lb-root'); if (r) r.classList.remove('lb-as-open'); sheetId = null; if (!keep) clearHL(); }
  function onSheet(a, el) {
    if (a === 'movecancel') { cancelMove(); return; }
    if (el && el.dataset.back && Date.now() < swallowUntil) return;
    const id = sheetId; if (!id) return;
    if (a === 'cancel') { closeSheet(); return; }
    if (a === 'move') { closeSheet(true); startMove(id); return; }
    closeSheet();
    if (a === 'above' || a === 'below') insertBlank(id, a === 'below' ? 1 : 0);
    else if (a === 'swapup' || a === 'swapdown') swapRows(id, a === 'swapup' ? -1 : 1);
    else if (a === 'delete') deleteRow(id);
    else if (a === 'reset') resetRow(id);
  }
  function insertBlank(id, off) {
    const idx = st.rows.findIndex((r) => r.id === id), tr = trOf(id); if (idx < 0 || !tr) return;
    const r = L.normalize({}); st.rows.splice(idx + off, 0, r); tr.insertAdjacentHTML(off ? 'afterend' : 'beforebegin', rowHTML(r));
    ensureTrailingBlank(); save(); const t = trOf(r.id); flash(t); keepVisible(t);
  }
  function swapRows(id, dir) {
    const i = st.rows.findIndex((r) => r.id === id), j = i + dir; if (i < 0 || j < 0 || j >= st.rows.length) return;
    const a = trOf(st.rows[i].id), b = trOf(st.rows[j].id); if (!a || !b) return;
    if (dir < 0) b.before(a); else b.after(a);
    const t = st.rows[i]; st.rows[i] = st.rows[j]; st.rows[j] = t;
    ensureTrailingBlank(); save(); flash(a); keepVisible(a);
  }
  /* slot = position among the other lines (0 = first) */
  function moveRowTo(id, slot) {
    const from = st.rows.findIndex((r) => r.id === id), tr = trOf(id); if (from < 0 || !tr) return;
    const others = bodyRows().filter((r) => r !== tr);
    slot = Math.max(0, Math.min(others.length, slot));
    const row = st.rows.splice(from, 1)[0]; st.rows.splice(slot, 0, row);
    if (slot < others.length) others[slot].before(tr); else others[others.length - 1].after(tr);
    ensureTrailingBlank(); save(); flash(tr);
  }

  /* move mode ("Move line (drag)"): the line stays lifted; drag it, or tap where it should go */
  function startMove(id) {
    moveId = id; setHL(id, true); if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const bar = document.createElement('div'); bar.id = 'lb-mvbar'; bar.className = 'lb-mvbar';
    bar.innerHTML = '<span><b>Moving line ' + (st.rows.findIndex((r) => r.id === id) + 1) + '</b> Drag it, or tap where it should go.</span><button type="button" data-as="movecancel">Cancel</button>';
    $('lb-root').appendChild(bar); $('lb-root').classList.add('lb-moving');
  }
  function cancelMove() { if (drag) endDrag(false); moveId = null; pend = null; tap = null; const b = $('lb-mvbar'); if (b) b.remove(); const r = $('lb-root'); if (r) r.classList.remove('lb-moving'); clearHL(); }

  /* long press + drag (pointer events; touch, pen and mouse) */
  function cancelLP() { if (lp && lp.timer) clearTimeout(lp.timer); lp = null; }
  function fireLP() {
    if (!lp || lp.fired) return; lp.fired = true; lp.timer = 0;
    const ae = document.activeElement; if (ae && ae.blur && ae.closest && ae.closest('#lb-body')) ae.blur();
    try { const s = window.getSelection(); if (s) s.removeAllRanges(); } catch (_) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) { /* ignore */ }
    openSheet(lp.id);
  }
  let lastDown = { t: 0, type: '', button: 0 };
  function onRowPD(e) {
    lastDown = { t: Date.now(), type: e.pointerType, button: e.button };
    const tr = e.target.closest && e.target.closest('tr[data-row]');
    if (moveId) return movePD(e, tr);
    if (!e.isPrimary) { cancelLP(); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (sheetId || !tr || e.target.closest('.lb-del')) return;
    cancelLP(); lp = { tr, id: tr.dataset.row, x: e.clientX, y: e.clientY, pid: e.pointerId, fired: false, timer: setTimeout(fireLP, LP_MS) };
  }
  function movePD(e, tr) {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || drag || !tr) return;
    if (tr.dataset.row === moveId) pend = { pid: e.pointerId, x: e.clientX, y: e.clientY };
    else tap = { id: tr.dataset.row, pid: e.pointerId, x: e.clientX, y: e.clientY, s: $('lb-scroll').scrollTop };
  }
  function onRowPM(e) {
    if (drag) { if (e.pointerId === drag.pid) { drag.lastY = e.clientY; updateDrag(); } return; }
    if (pend && e.pointerId === pend.pid) { if (Math.abs(e.clientY - pend.y) > DRAG_START) { const t = trOf(moveId); if (t) beginDrag(t, pend.pid, pend.y); pend = null; } return; }
    if (tap && e.pointerId === tap.pid && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > LP_SLOP) { tap = null; return; }
    if (!lp || e.pointerId !== lp.pid) return;
    const dx = e.clientX - lp.x, dy = e.clientY - lp.y;
    if (!lp.fired) { if (Math.hypot(dx, dy) > LP_SLOP) cancelLP(); return; }
    if (Math.abs(dy) > DRAG_START) { const l = lp; lp = null; beginDrag(l.tr, l.pid, l.y); drag.lastY = e.clientY; updateDrag(); }
  }
  function onRowPU(e) {
    if (drag && e.pointerId === drag.pid) { drag.lastY = e.clientY; endDrag(true); return; }
    if (pend && e.pointerId === pend.pid) pend = null;
    if (tap && e.pointerId === tap.pid) {
      const t = tap; tap = null; const sc = $('lb-scroll'), tr = trOf(t.id);
      if (tr && moveId && Math.abs(sc.scrollTop - t.s) < 4 && Math.hypot(e.clientX - t.x, e.clientY - t.y) <= LP_SLOP) {
        const others = bodyRows().filter((r) => r.dataset.row !== moveId), k = others.indexOf(tr), rc = tr.getBoundingClientRect();
        const id = moveId; swallowUntil = Date.now() + 500; cancelMove(); moveRowTo(id, k + (e.clientY > rc.top + rc.height / 2 ? 1 : 0));
      }
      return;
    }
    if (lp && e.pointerId === lp.pid) { if (lp.fired) swallowUntil = Date.now() + 600; cancelLP(); }
  }
  function onRowPC(e) {
    if (drag && e.pointerId === drag.pid) { endDrag(false); return; }
    if (pend && e.pointerId === pend.pid) pend = null;
    if (tap && e.pointerId === tap.pid) tap = null;
    if (lp && e.pointerId === lp.pid) { if (lp.fired) swallowUntil = Date.now() + 600; cancelLP(); }
  }
  function onRowCtx(e) {
    const tr = e.target.closest && e.target.closest('tr[data-row]'); if (!tr) return;
    e.preventDefault(); if (moveId || sheetId) return;
    if (lp && !lp.fired) { clearTimeout(lp.timer); fireLP(); return; }
    if (lp && lp.fired) return;
    /* only a real right-click / ctrl-click (mouse or pen) opens the menu directly; a stray touch "contextmenu" without our hold timer is ignored */
    const real = (lastDown.type !== 'touch' && lastDown.button === 2 && Date.now() - lastDown.t < 1500) || e.ctrlKey; if (!real) return;
    const ae = document.activeElement; if (ae && ae.blur && ae.closest && ae.closest('#lb-body')) ae.blur();
    openSheet(tr.dataset.row);
  }
  function onTouchStart(e) { if (e.touches.length > 1 && !drag) { cancelLP(); pend = null; tap = null; } }
  /* once a line is held or lifted a finger move must drag the line, not scroll the sheet (the 500 ms hold means scrolling never started) */
  function onTouchMove(e) { if (drag || pend || (lp && lp.fired)) { if (e.cancelable) e.preventDefault(); } }
  function onScrollCancel() { if (lp && !lp.fired) cancelLP(); }
  function onSwallow(e) {
    if (!(moveId || Date.now() < swallowUntil) || !e.target.closest || !e.target.closest('#lb-body')) return;
    if (!moveId && e.target.closest('.lb-del')) return; /* a bin tap is never the phantom click of a long press (long presses never start on a bin) */
    if (e.type === 'focusin') { if (e.target.blur) e.target.blur(); return; }
    e.preventDefault(); e.stopPropagation();
  }
  function onEsc(e) { if (e.key === 'Escape') { if (drag) endDrag(false); else if (sheetId) closeSheet(); else if (moveId) cancelMove(); } }

  function beginDrag(tr, pid, y0) {
    closeSheet(true); const sc = $('lb-scroll'); cancelLP();
    setHL(tr.dataset.row, true); tr.classList.add('lb-dragrow'); $('lb-root').classList.add('lb-dragging');
    const rc0 = tr.getBoundingClientRect(); drag = { tr, id: tr.dataset.row, pid, y0: rc0.top + rc0.height / 2, s0: sc.scrollTop, z: zoom || 1, lastY: y0, slot: 0 };
    ind = document.createElement('div'); ind.className = 'lb-drop'; $('lb-zbox').appendChild(ind);
    dtag = document.createElement('div'); dtag.className = 'lb-dragtag'; dtag.setAttribute('aria-hidden', 'true'); $('lb-root').appendChild(dtag);
    drag.n = st.rows.findIndex((r) => r.id === drag.id) + 1;
    swallowUntil = Date.now() + 800; updateDrag();
  }
  /* positions are measured on screen (getBoundingClientRect already includes the sheet scale); the row's own translate is in unscaled units, so divide by the scale */
  function updateDrag() {
    const d = drag; if (!d) return; const sc = $('lb-scroll');
    d.tr.style.transform = 'translateY(' + ((d.lastY - d.y0 + (sc.scrollTop - d.s0)) / d.z) + 'px)';
    const others = bodyRows().filter((r) => r !== d.tr); let slot = 0;
    others.forEach((r, i) => { const rc = r.getBoundingClientRect(); if (d.lastY > rc.top + rc.height / 2) slot = i + 1; });
    d.slot = slot;
    const yy = slot < others.length ? others[slot].getBoundingClientRect().top : others[others.length - 1].getBoundingClientRect().bottom;
    const zr = $('lb-zbox').getBoundingClientRect(), tr = document.querySelector('.lb-table').getBoundingClientRect();
    if (dtag) { dtag.textContent = 'Line ' + d.n + ' → position ' + (slot + 1); dtag.style.top = (d.lastY > window.innerHeight * 0.55 ? sc.getBoundingClientRect().top + 8 : window.innerHeight - 130) + 'px'; }
    ind.style.top = (yy - zr.top - 3) + 'px'; ind.style.width = Math.max(tr.width, 40) + 'px';
    const a = sc.getBoundingClientRect(), Z = 56; autoV = d.lastY < a.top + Z ? -Math.ceil((a.top + Z - d.lastY) / 4) : d.lastY > a.bottom - Z ? Math.ceil((d.lastY - (a.bottom - Z)) / 4) : 0;
    autoV = Math.max(-18, Math.min(18, autoV)); if (autoV && !autoRAF) autoRAF = requestAnimationFrame(autoStep);
  }
  function autoStep() { autoRAF = 0; if (!drag || !autoV) return; const sc = $('lb-scroll'); const s = sc.scrollTop; sc.scrollTop = s + autoV; updateDrag(); if (sc.scrollTop !== s && autoV) autoRAF = requestAnimationFrame(autoStep); }
  function endDrag(commit) {
    const d = drag; if (!d) return; drag = null; autoV = 0; if (autoRAF) { cancelAnimationFrame(autoRAF); autoRAF = 0; }
    if (ind) { ind.remove(); ind = null; } if (dtag) { dtag.remove(); dtag = null; }
    d.tr.style.transform = ''; d.tr.classList.remove('lb-dragrow'); const root = $('lb-root'); if (root) root.classList.remove('lb-dragging', 'lb-moving');
    swallowUntil = Date.now() + 600;
    moveId = null; const bar = $('lb-mvbar'); if (bar) bar.remove(); clearHL();
    if (commit) moveRowTo(d.id, d.slot);
  }
  const SW_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'focusin'];
  function bindRowActions() {
    unbindRowActions(); const body = $('lb-body'), sc = $('lb-scroll'), root = $('lb-root');
    body.addEventListener('pointerdown', onRowPD); body.addEventListener('contextmenu', onRowCtx);
    sc.addEventListener('touchmove', onTouchMove, { passive: false }); sc.addEventListener('touchstart', onTouchStart, { passive: true }); sc.addEventListener('scroll', onScrollCancel, { passive: true });
    SW_EVENTS.forEach((t) => root.addEventListener(t, onSwallow, true));
    document.addEventListener('pointermove', onRowPM, { passive: true }); document.addEventListener('pointerup', onRowPU); document.addEventListener('pointercancel', onRowPC); document.addEventListener('keydown', onEsc);
  }
  function unbindRowActions() {
    document.removeEventListener('pointermove', onRowPM); document.removeEventListener('pointerup', onRowPU); document.removeEventListener('pointercancel', onRowPC); document.removeEventListener('keydown', onEsc);
    cancelLP(); if (drag) endDrag(false); hideToast(); closeSheet(); moveId = null; pend = null; tap = null;
  }
  function rerender() {
    const root = $('lb-root'); if (!root) return;
    const sc = $('lb-scroll'); const sl = sc ? sc.scrollLeft : 0; const y = window.scrollY;
    const tb = $('lb-body'); tb.innerHTML = bfRowHTML() + st.rows.map(rowHTML).join(''); $('lb-foot').innerHTML = cfRowHTML(); $('lb-dl').innerHTML = datalists();
    refreshTotals(); $('lb-scroll').scrollLeft = sl; window.scrollTo(0, y);
  }

  return { view, bind, leave, KEY, _photos: Photos };
})();
