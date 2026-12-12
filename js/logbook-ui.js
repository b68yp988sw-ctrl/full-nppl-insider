/* My Log Book: a digital version of a UK microlight pilot's logbook (click a box, type, Tab on).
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
  function rowHTML(row) {
    return '<tr data-row="' + esc(row.id) + '">' + COLS.map((c) => cellHTML(row, c)).join('') +
      '<td class="lb-x"><button type="button" class="lb-del" data-del="' + esc(row.id) + '" aria-label="Clear this row" tabindex="-1">×</button></td></tr>';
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

  /* ---------- totals ---------- */
  function totalsHTML() {
    const t = L.totals(st.rows, st.bf), c = L.currency(st.rows, todayISO());
    const big = (cls, label, v) => '<div class="lb-big ' + cls + '"><span>' + label + '</span><b>' + L.fmtDec(v, '0.0') + '</b><small>' + L.fmtHM(v) + '</small></div>';
    const line = (name, p1, put) => '<tr><th>' + name + '</th><td>' + L.fmtDec(p1, '0.0') + '</td><td>' + L.fmtDec(put, '0.0') + '</td><td>' + L.fmtDec(p1 + put, '0.0') + '</td></tr>';
    const cats = [];
    if (t.ws) cats.push(line('Weightshift', t.wsP1, t.wsPUT));
    if (t.ax) cats.push(line('3 Axis, 2 Axis, Hybrid, FLM', t.axP1, t.axPUT));
    if (t.pp) cats.push(line('Powered Parachute', t.ppP1, t.ppPUT));
    const extra = [];
    if (t.pax) extra.push('<tr class="lb-tt-x"><th>Passenger (interest only)</th><td colspan="3">' + L.fmtDec(t.pax, '0.0') + '</td></tr>');
    if (t.ldg) extra.push('<tr class="lb-tt-x"><th>Landings</th><td colspan="3">' + t.ldg + '</td></tr>');
    const need = c.need || 3, plural = need === 1 ? '' : 's';
    let cls, status;
    if (c.current) { cls = c.daysLeft <= 14 ? 'warn' : 'ok'; status = 'Current to carry passengers: ' + c.daysLeft + (c.daysLeft === 1 ? ' day' : ' days') + ' left (until ' + longDate(c.lastDay) + ').'; }
    else if (c.never) { cls = 'bad'; status = 'Not current to carry passengers: you need 3 take-offs and landings as Pilot in Command in the last 90 days. Log a flight above to start.'; }
    else { cls = 'bad'; status = 'Not current to carry passengers: need ' + need + ' more take-off' + plural + ' and landing' + plural + ' as Pilot in Command' + (c.lastDay ? ' (ran out after ' + longDate(c.lastDay) + ')' : '') + '.'; }
    return '<div class="lb-bigs">' + big('lb-big-all', 'Total (all flying)', t.all) + big('lb-big-cap', 'Total as Captain', t.captain) + '</div>' +
      (cats.length ? '<table class="lb-tt"><thead><tr><th></th><th>P1</th><th>PUT</th><th>Total</th></tr></thead><tbody>' + cats.join('') + extra.join('') + '</tbody></table>'
        : '<p class="lb-tt-empty">Log a flight above to see your totals.</p>') +
      '<details class="lb-cur lb-cur-' + cls + '"><summary><b>90-Day Passenger Currency (3 Take-offs &amp; Landings)</b><span>' + esc(status) + '</span><em>Tap for the rule</em></summary>' +
      '<p>To carry a passenger you must have done at least 3 take-offs and 3 landings, as the pilot flying (P1, or supervised solo P1/S), in the last 90 days. This counts the Ldgs box on each flight. A flight with P1 hours and a date counts as 1 unless you type more (e.g. 3 for touch-and-goes).</p>' +
      '<p><b>The exact UK Air Navigation Order 2016 rule</b></p><p><b>' + esc(L.RULE.cite) + '</b></p><blockquote>' + esc(L.RULE.quote) + '</blockquote>' +
      '<p>Dual flights (P/UT) do not count. Take-offs are taken as equal to landings; a touch-and-go is one of each. The rule does not name touch-and-goes, so check with your instructor if unsure. A landing counts until 90 days after it.</p>' +
      '<p>Exception (paragraph 2): one passenger who is also qualified to act as pilot in command, if you tell them first that you are not current. Night passengers also need 1 night take-off and landing in the last 90 days.</p>' +
      '<p><a href="' + L.RULE.url + '" target="_blank" rel="noopener">legislation.gov.uk: Air Navigation Order 2016, Schedule 8, Part 1, Chapter 1</a></p></details>';
  }
  function refreshTotals() {
    const t = L.totals(st.rows, st.bf);
    document.querySelectorAll('[data-sum]').forEach((el) => { const k = el.dataset.sum; el.textContent = L.TENTH_KEYS.includes(k) ? L.fmtDec(t[k], '0.0') : (t[k] || 0); });
    const box = $('lb-totals-body'); if (box) { const open = box.querySelector('details') && box.querySelector('details').open; box.innerHTML = totalsHTML(); if (open) box.querySelector('details').open = true; }
  }

  /* ---------- view ---------- */
  function view(ctx) {
    ctx.setNav('computer'); ctx.titleEl.textContent = 'My Log Book'; ctx.btnBack.hidden = false;
    st = load();
    return '<div class="lb" id="lb-root">' +
      '<section class="lb-paper" id="lb-paper" aria-label="Logbook"><div class="lb-fs-bar" id="lb-fs-bar"><button type="button" class="lb-fs-done" id="lb-fs-done">Done</button><span class="lb-fs-sp"></span><button type="button" id="lb-zout" aria-label="Zoom out">−</button><b id="lb-zpct">100%</b><button type="button" id="lb-zin" aria-label="Zoom in">+</button><button type="button" id="lb-zfit">Fit</button></div><div class="lb-paper-top"><label>Class/Type Expires <input type="text" id="lb-cls" value="' + esc(st.settings.cls) + '" autocomplete="off"></label>' +
      '<label>Medical Expires <input type="text" id="lb-med" value="' + esc(st.settings.med) + '" autocomplete="off"></label><button type="button" class="lb-fs-btn" id="lb-fs">⛶ Full screen</button></div>' +
      '<div class="lb-scroll" id="lb-scroll"><table class="lb-table"><thead>' + headHTML() + '</thead><tbody id="lb-body">' + bfRowHTML() + st.rows.map(rowHTML).join('') + '</tbody><tfoot id="lb-foot">' + cfRowHTML() + '</tfoot></table></div>' +
      '<div class="lb-paper-bot"><span>Click a box and type. Tab or Enter moves on.</span><button type="button" class="lb-addrow" id="lb-addrow">+ Row</button></div></section>' +
      '<section class="lb-totals" aria-label="Totals"><h2>Totals</h2><div id="lb-totals-body">' + totalsHTML() + '</div></section>' +
      '<div class="lb-two"><label class="lb-btn lb-btn-gold lb-file" id="lb-scan-btn">📷 Photo for logbook calculation<input type="file" accept="image/*" id="lb-scan" hidden></label>' +
      '<button type="button" class="lb-btn lb-btn-blue" id="lb-store-btn">🗂 Photo for storage<span id="lb-count"></span></button></div>' +
      '<div id="lb-dl">' + datalists() + '</div></div>';
  }

  /* ---------- binding & Excel-style behaviour ---------- */
  function bind() {
    const root = $('lb-root'); if (!root) return;
    st = st || load();
    root.addEventListener('input', onInput); root.addEventListener('change', onChange); root.addEventListener('keydown', onKey);
    root.addEventListener('focusin', (e) => { const el = e.target; if (el.classList && el.classList.contains('lb-in')) { try { el.select(); } catch (_) {} } });
    root.addEventListener('click', onClick);
    $('lb-cls').addEventListener('change', (e) => { st.settings.cls = e.target.value; save(); });
    $('lb-med').addEventListener('change', (e) => { st.settings.med = e.target.value; save(); });
    $('lb-addrow').addEventListener('click', () => { addRow(); const ins = $('lb-body').querySelectorAll('tr[data-row]'); const last = ins[ins.length - 1]; last.scrollIntoView({ block: 'nearest' }); last.querySelector('input').focus(); });
    $('lb-scan').addEventListener('change', (e) => startScan(e.target));
    bindFull();
    $('lb-store-btn').addEventListener('click', openStorage);
    updateCount();
  }
  /* ---------- full screen + zoom ---------- */
  let zoom = 1;
  function setZoom(z, px, py) {
    const sc = $('lb-scroll'), tb = document.querySelector('.lb-table'); if (!sc || !tb) return;
    const z0 = zoom; zoom = Math.max(0.3, Math.min(3, Math.round(z * 100) / 100));
    const cx = (sc.scrollLeft + (px == null ? sc.clientWidth / 2 : px)) / z0, cy = (sc.scrollTop + (py == null ? sc.clientHeight / 2 : py)) / z0;
    tb.style.zoom = zoom === 1 ? '' : zoom;
    sc.scrollLeft = cx * zoom - (px == null ? sc.clientWidth / 2 : px); sc.scrollTop = cy * zoom - (py == null ? sc.clientHeight / 2 : py);
    const p = $('lb-zpct'); if (p) p.textContent = Math.round(zoom * 100) + '%';
  }
  function openFull() {
    $('lb-paper').classList.add('lb-full'); document.documentElement.classList.add('lb-fs-open'); document.body.classList.add('lb-modal-open'); setZoom(1); { const sc = $('lb-scroll'); sc.scrollLeft = 0; sc.scrollTop = 0; }
  }
  function closeFull() {
    const p = $('lb-paper'); if (!p || !p.classList.contains('lb-full')) return;
    setZoom(1); p.classList.remove('lb-full'); document.documentElement.classList.remove('lb-fs-open'); if (!document.querySelector('.lb-modal')) document.body.classList.remove('lb-modal-open');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  function bindFull() {
    document.documentElement.classList.remove('lb-fs-open');
    $('lb-fs').addEventListener('click', openFull); $('lb-fs-done').addEventListener('click', closeFull);
    $('lb-zin').addEventListener('click', () => setZoom(zoom + 0.25)); $('lb-zout').addEventListener('click', () => setZoom(zoom - 0.25));
    $('lb-zfit').addEventListener('click', () => { const sc = $('lb-scroll'), tb = document.querySelector('.lb-table'); setZoom(1); sc.scrollLeft = 0; sc.scrollTop = 0; setZoom(Math.min(1, (sc.clientWidth - 2) / tb.offsetWidth)); sc.scrollLeft = 0; sc.scrollTop = 0; });
    document.addEventListener('keydown', escClose);
    const sc = $('lb-scroll'); let d0 = 0, z0 = 1;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    sc.addEventListener('touchstart', (e) => { if (e.touches.length === 2 && $('lb-paper').classList.contains('lb-full')) { d0 = dist(e.touches); z0 = zoom; } }, { passive: true });
    sc.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !d0 || !$('lb-paper').classList.contains('lb-full')) return;
      e.preventDefault();
      const r = sc.getBoundingClientRect();
      setZoom(z0 * dist(e.touches) / d0, (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top);
    }, { passive: false });
    sc.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  }
  function escClose(e) { if (!$('lb-paper')) { document.removeEventListener('keydown', escClose); return; } if (e.key === 'Escape') closeFull(); }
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
    if (el.dataset && el.dataset.f === 'date' && !el.value.trim()) {
      const row = rowOf(el); if (!row) return; row.date = todayISO(); el.value = L.fmtDate(row.date); el.select(); firstTouch(row); defaultLdg(row); ensureTrailingBlank(); save(); refreshTotals();
    }
    const d = el.closest && el.closest('[data-del]');
    if (d) {
      const row = st.rows.find((r) => r.id === d.dataset.del); if (!row || L.isBlank(row)) return;
      if (!confirm('Clear this row?')) return;
      const idx = st.rows.indexOf(row); st.rows.splice(idx, 1); const tr = document.querySelector('tr[data-row="' + row.id + '"]'); if (tr) tr.remove();
      while (st.rows.length < MIN_ROWS) addRow(); ensureTrailingBlank(); save(); refreshTotals();
    }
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
  async function savePhoto(file, page, note) {
    const s = await shrink(file);
    const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), created: Date.now(), page: page || '', note: note || '', blob: s.blob, w: s.w, h: s.h };
    await Photos.put(p); return p;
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
  async function renderPhotos() {
    const g = $('lbp-grid'); if (!g) return;
    let list = [];
    try { list = await Photos.all(); } catch (e) { g.innerHTML = '<p class="lb-hint">Photos cannot be stored in this browser: ' + esc(e.message || e) + '</p>'; return; }
    while (urls.length) URL.revokeObjectURL(urls.pop());
    updateCount();
    if (!list.length) { g.innerHTML = '<p class="lb-hint lb-none">No photos saved yet.</p>'; return; }
    g.innerHTML = list.map((p) => { const u = URL.createObjectURL(p.blob); urls.push(u);
      return '<button type="button" class="lb-ph" data-ph="' + esc(p.id) + '"><img src="' + u + '" alt="Logbook photo' + (p.page ? ' page ' + esc(p.page) : '') + '"><span>' + (p.page ? 'Page ' + esc(p.page) + ' · ' : '') + esc(new Date(p.created).toLocaleDateString('en-GB')) + (p.note ? '<br>' + esc(p.note) : '') + '</span></button>'; }).join('');
    g.querySelectorAll('[data-ph]').forEach((b) => b.addEventListener('click', () => openPhoto(b.dataset.ph)));
  }
  async function addPhotos(input) {
    const files = Array.from(input.files || []); input.value = ''; if (!files.length) return;
    msg('lbp-msg', 'Saving ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + '…', true);
    try {
      const page = ($('lbp-page').value || '').trim(), note = ($('lbp-note').value || '').trim();
      for (const f of files) await savePhoto(f, page, note);
      $('lbp-page').value = ''; $('lbp-note').value = '';
      msg('lbp-msg', files.length + ' photo' + (files.length > 1 ? 's' : '') + ' saved.', true); renderPhotos();
    } catch (e) { msg('lbp-msg', 'Could not save the photo: ' + (e && e.message || e)); }
  }
  function openStorage() {
    const m = modal('<div class="lb-modal-h"><b>Photo for storage</b><button type="button" class="lb-xbtn" id="lbp-close" aria-label="Close">✕</button></div>' +
      '<p class="lb-hint">Keep a photo of each logbook page in case you lose the book. Photos are stored on this phone, even with no signal. Use “Save to phone” on a photo for a copy in your Photos or Files.</p>' +
      '<div class="lb-mform"><label>Page number (optional)<input type="text" id="lbp-page" inputmode="numeric" placeholder="e.g. 12"></label><label>Note (optional)<input type="text" id="lbp-note" placeholder="e.g. Nov 2026"></label></div>' +
      '<div class="lb-btns"><label class="lb-btn lb-btn-gold lb-file">📷 Take a photo<input type="file" accept="image/*" capture="environment" id="lbp-cam" hidden></label>' +
      '<label class="lb-btn lb-btn-blue lb-file">🖼 Choose from photos<input type="file" accept="image/*" multiple id="lbp-pick" hidden></label></div>' +
      '<p class="lb-msg" id="lbp-msg" hidden></p><div class="lb-grid" id="lbp-grid"><p class="lb-hint">Loading photos…</p></div>', 'lb-modal-store');
    m.querySelector('#lbp-close').onclick = () => closeModal();
    m.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
    m.querySelector('#lbp-cam').addEventListener('change', (e) => addPhotos(e.target)); m.querySelector('#lbp-pick').addEventListener('change', (e) => addPhotos(e.target));
    renderPhotos();
  }
  async function openPhoto(id) {
    const p = await Photos.get(id); if (!p) return;
    const u = URL.createObjectURL(p.blob);
    const m = modal('<div class="lb-modal-h"><b>' + (p.page ? 'Page ' + esc(p.page) : 'Logbook photo') + '</b><button type="button" class="lb-xbtn" id="lbm-close" aria-label="Close">✕</button></div>' +
      '<div class="lb-zoom"><img id="lbm-img" src="' + u + '" data-url="' + u + '" alt="Logbook photo"></div>' +
      '<div class="lb-modal-tools"><button type="button" class="lb-chip" id="lbm-out">−</button><button type="button" class="lb-chip" id="lbm-fit">Fit</button><button type="button" class="lb-chip" id="lbm-in">＋</button></div>' +
      '<div class="lb-mform"><label>Page number<input type="text" id="lbm-page" value="' + esc(p.page) + '"></label><label>Note<input type="text" id="lbm-note" value="' + esc(p.note) + '"></label></div>' +
      '<div class="lb-btns"><button type="button" class="lb-btn lb-btn-gold" id="lbm-save">Save to phone</button><button type="button" class="lb-btn lb-btn-blue" id="lbm-upd">Update note</button><button type="button" class="lb-btn lb-btn-red" id="lbm-del">Delete photo</button></div>', 'lb-modal-photo lb-modal-top', 'lb-modal2');
    let z = 1; const img = m.querySelector('#lbm-img');
    const setZ = (v) => { z = Math.max(1, Math.min(5, v)); img.style.width = (z * 100) + '%'; };
    m.querySelector('#lbm-in').onclick = () => setZ(z + 0.5); m.querySelector('#lbm-out').onclick = () => setZ(z - 0.5); m.querySelector('#lbm-fit').onclick = () => setZ(1);
    img.addEventListener('dblclick', () => setZ(z > 1 ? 1 : 2.5));
    const close = () => closeModal('lb-modal2');
    m.querySelector('#lbm-close').onclick = close; m.addEventListener('click', (e) => { if (e.target === m) close(); });
    const name = 'logbook-' + (p.page ? 'page-' + p.page.replace(/[^\w-]/g, '') + '-' : '') + new Date(p.created).toISOString().slice(0, 10) + '.jpg';
    m.querySelector('#lbm-save').onclick = async () => {
      const file = new File([p.blob], name, { type: 'image/jpeg' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Logbook photo' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      download(p.blob, name);
    };
    m.querySelector('#lbm-upd').onclick = async () => { p.page = m.querySelector('#lbm-page').value.trim(); p.note = m.querySelector('#lbm-note').value.trim(); await Photos.put(p); close(); renderPhotos(); msg('lbp-msg', 'Photo note updated.', true); };
    m.querySelector('#lbm-del').onclick = async () => { if (!confirm('Delete this logbook photo from the app?')) return; await Photos.del(p.id); close(); renderPhotos(); msg('lbp-msg', 'Photo deleted.', true); };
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
      if (m.querySelector('#lbs-keep').checked) { try { await savePhoto(shr.blob, '', 'Scanned ' + new Date().toLocaleDateString('en-GB')); } catch (_) { /* carry on */ } }
      const keep = st.rows.filter((r) => !L.isBlank(r)); st.rows = keep.concat(out); pad(st); st.settings.lastCap = out[out.length - 1].cap || st.settings.lastCap; save();
      closeModal(); rerender(); updateCount(); const row = document.querySelector('tr[data-row="' + out[out.length - 1].id + '"]'); if (row) row.scrollIntoView({ block: 'center' });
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
  function rerender() {
    const root = $('lb-root'); if (!root) return;
    const sc = $('lb-scroll'); const sl = sc ? sc.scrollLeft : 0; const y = window.scrollY;
    const tb = $('lb-body'); tb.innerHTML = bfRowHTML() + st.rows.map(rowHTML).join(''); $('lb-foot').innerHTML = cfRowHTML(); $('lb-dl').innerHTML = datalists();
    refreshTotals(); $('lb-scroll').scrollLeft = sl; window.scrollTo(0, y);
  }

  return { view, bind, KEY, _photos: Photos };
})();
