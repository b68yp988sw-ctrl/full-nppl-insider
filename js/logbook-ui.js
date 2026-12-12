/* My Log: personal flying logbook screen (type into every box like a paper logbook), totals, the 90-day
 * passenger countdown, logbook photo backups (IndexedDB) and Scan logbook page (on-device text reading).
 * Original NPPL INSIDER design. */
const LogbookUI = (() => {
  const L = window.LogbookCore;
  const KEY = 'full-nppl-logbook-v2';
  const OCR_BASE = 'https://cdn.jsdelivr.net/npm/';
  const OCR_SRC = OCR_BASE + 'tesseract.js@5.1.1/dist/tesseract.min.js';
  let ctxRef = null;
  let flash = '';
  let showAdd = false;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);
  function todayLocal() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function ukDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : (s || ''); }
  function longDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return '';
    const d = new Date(s + 'T12:00:00Z');
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  /* ---------- storage ---------- */
  function emptyState() {
    return { v: 2, entries: [], settings: { myReg: '', myType: '', captain: 'SELF', autoReg: true, autoToday: true, cap: 'P1' }, bf: {}, migrated: false };
  }
  function load() {
    let st;
    try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { st = null; }
    if (!st || typeof st !== 'object') st = emptyState();
    const d = emptyState();
    st.entries = Array.isArray(st.entries) ? st.entries.map(L.normalize) : [];
    st.settings = Object.assign(d.settings, st.settings || {});
    st.bf = st.bf || {};
    if (!st.migrated) { migrateOld(st); st.migrated = true; save(st); }
    return st;
  }
  function save(st) { try { localStorage.setItem(KEY, JSON.stringify(st)); return true; } catch (_) { return false; } }
  /* One-off copy of flights from the old simple study log. Their time is not put in a column (the old log never
     recorded the capacity), so the remarks say so and the user picks the column. The old list is left untouched. */
  function migrateOld(st) {
    try {
      if (typeof Store === 'undefined' || !Store.logEntries) return;
      Store.logEntries().forEach((o) => {
        const mins = L.parseHours(o.totalTime) || L.blockMinutes(o.depTime, o.arrTime) || 0;
        st.entries.push(L.normalize({
          date: o.date, type: o.aircraft, from: o.dep, to: o.dest, dep: o.depTime, arr: o.arrTime,
          ldgDay: o.landDay, toDay: o.landDay, ldgNight: o.landNight, toNight: o.landNight, captain: '',
          remarks: ('From old log' + (mins ? ', flight time ' + L.fmtHM(mins) + ': type it in the right hours column' : '') + (o.remarks ? '. ' + o.remarks : ''))
        }));
      });
    } catch (_) { /* ignore */ }
  }
  function knownList(st, k) {
    const s = new Set();
    st.entries.forEach((e) => { if (e[k]) s.add(e[k]); });
    if (k === 'reg' && st.settings.myReg) s.add(st.settings.myReg);
    if (k === 'type' && st.settings.myType) s.add(st.settings.myType);
    return Array.from(s).sort();
  }

  /* ---------- view ---------- */
  function view(ctx) {
    ctxRef = ctx;
    ctx.setNav('computer');
    ctx.titleEl.textContent = 'My Log';
    ctx.btnBack.hidden = false;
    return '<div class="lb" id="lb-root">' + body(load()) + '</div>';
  }

  function currencyHTML(st) {
    const c = L.currency(st.entries, todayLocal());
    let cls, big, unit, head, line;
    if (c.never) {
      cls = 'idle'; big = '–'; unit = ''; head = 'No take-offs or landings logged yet';
      line = 'Log your flights with take-offs and landings and the countdown starts automatically.';
    } else if (c.current) {
      cls = c.daysLeft <= 14 ? 'warn' : 'ok';
      big = String(c.daysLeft); unit = c.daysLeft === 1 ? 'day left' : 'days left';
      head = c.daysLeft === 0 ? 'Today is your last day to carry a passenger' : 'You can carry a passenger';
      line = 'Last day: <b>' + esc(longDate(c.lastDay)) + '</b>. After that you need 3 more take-offs and 3 more landings first.';
    } else {
      cls = 'bad'; big = '0'; unit = 'days';
      const need = Math.max(c.needTakeoffs, c.needLandings) || 3;
      head = 'No passengers: you need ' + need + ' more take-off' + (need === 1 ? '' : 's') + ' and landing' + (need === 1 ? '' : 's');
      line = c.lastDay ? 'Passenger currency ran out after <b>' + esc(longDate(c.lastDay)) + '</b>.' : 'Fly the take-offs and landings yourself (solo or as Pilot in Command (PIC)), then log them here.';
    }
    const nightTxt = c.night.current ? ('Night passengers (pilot in command at night): last day ' + esc(longDate(c.night.lastDay)) + ' (' + c.night.daysLeft + ' days).')
      : 'Night passengers: you also need 1 night take-off and landing in the last 90 days (or an instrument rating).';
    return '<section class="lb-cur lb-cur-' + cls + '" id="lb-cur" aria-live="polite">' +
      '<div class="lb-cur-top"><div class="lb-cur-num"><b>' + big + '</b><span>' + unit + '</span></div>' +
      '<div class="lb-cur-txt"><span class="lb-kicker">Passenger countdown · 90-day rule</span><h3>' + esc(head) + '</h3><p>' + line + '</p></div></div>' +
      '<div class="lb-cur-stats"><span><b>' + c.takeoffs90 + '</b> take-offs</span><span><b>' + c.landings90 + '</b> landings</span><span>in the last 90 days (yours, as sole manipulator of the controls)</span></div>' +
      '<details class="lb-rule"><summary>The exact rule this uses</summary>' +
      '<p><b>' + esc(L.RULE.cite) + '</b></p><blockquote>' + esc(L.RULE.quote) + '</blockquote>' +
      '<ul><li>Counted here: take-offs and landings on flights where you were the sole manipulator of the controls (Pilot in Command (PIC / P1) and supervised solo (SPIC) flights automatically, dual flights only if you tick that box).</li>' +
      '<li>Touch-and-goes: the rule says "take-offs, approaches and landings" and does not mention touch-and-goes by name. Each touch-and-go is generally logged as one take-off and one landing, so add them to both columns. If you are not sure, check with your instructor or the Civil Aviation Authority (CAA).</li>' +
      '<li>Day counting: a landing on a given day counts until 90 days after it, so your last day is 90 days after your 3rd most recent landing.</li>' +
      '<li>Same type or class: a microlight on a National Private Pilot Licence (NPPL) microlight rating counts for a microlight.</li>' +
      '<li>Exception (paragraph 2): you may carry one passenger who is also qualified to act as pilot in command on that flight, if you tell them first that you are not current.</li>' +
      '<li>' + esc(nightTxt) + '</li></ul>' +
      '<p class="lb-src">Source: <a href="' + L.RULE.url + '" target="_blank" rel="noopener">legislation.gov.uk, Air Navigation Order 2016, Schedule 8, Part 1, Chapter 1</a>. Your own record: always confirm with your instructor.</p></details>' +
      '</section>';
  }

  function sumHTML(st) {
    const t = L.totals(st.entries, st.bf);
    const tile = (cls, label, val, sub) => '<div class="lb-tot ' + cls + '"><span class="lb-tot-l">' + label + '</span><b>' + val + '</b>' + (sub ? '<span class="lb-tot-s">' + sub + '</span>' : '') + '</div>';
    return '<section class="lb-sum" id="lb-sum" aria-label="Logbook totals">' +
      tile('lb-t-gold lb-t-wide', 'Total flying hours', L.fmtHM(t.total, '0:00'), t.flights + ' flight' + (t.flights === 1 ? '' : 's') + ' logged' + (L.rowTotal(L.normalize(st.bf)) ? ' + brought forward' : '')) +
      tile('lb-t-blue', 'Dual flight<br><small>Pilot Under Training (P/UT)</small>', L.fmtHM(t.put, '0:00')) +
      tile('lb-t-violet', 'Solo under training<br><small>Supervised solo (SPIC)</small>', L.fmtHM(t.spic, '0:00')) +
      tile('lb-t-green', 'Solo / in command<br><small>Pilot in Command (PIC / P1)</small>', L.fmtHM(t.pic, '0:00')) +
      tile('lb-t-pink', 'All solo hours<br><small>SPIC + PIC</small>', L.fmtHM(t.solo, '0:00')) +
      tile('lb-t-slate', 'Night', L.fmtHM(t.night, '0:00')) +
      tile('lb-t-amber', 'Landings<br><small>incl. touch-and-goes</small>', String(t.landings), t.takeoffs + ' take-offs') +
      '</section>';
  }

  const COLS = [
    { k: 'date', h: 'Date', w: 'date' }, { k: 'type', h: 'Aircraft type', list: 'lb-types' }, { k: 'reg', h: 'Registration (callsign)', list: 'lb-regs', up: 1 },
    { k: 'captain', h: 'Captain', list: '' }, { k: 'cap', h: 'Operating capacity', sel: 1 }, { k: 'from', h: 'From', list: 'lb-afs', up: 1 }, { k: 'to', h: 'To', list: 'lb-afs', up: 1 },
    { k: 'dep', h: 'Depart (UTC)', clock: 1 }, { k: 'arr', h: 'Arrive (UTC)', clock: 1 }
  ];
  function capSelect(v, attrs) {
    return '<select ' + attrs + '><option value=""' + (v ? '' : ' selected') + '>–</option>' + L.CAPS.map((c) => '<option value="' + c.v + '"' + (c.v === v ? ' selected' : '') + '>' + c.v + '</option>').join('') + '</select>';
  }
  function rowHTML(e) {
    const id = esc(e.id);
    const left = COLS.map((c) => {
      const a = 'data-id="' + id + '" data-f="' + c.k + '" aria-label="' + esc(c.h) + '"';
      if (c.sel) return '<td>' + capSelect(e.cap, a + ' class="lb-in lb-in-cap"') + '</td>';
      if (c.w === 'date') return '<td class="lb-sticky"><input class="lb-in lb-in-date" type="date" value="' + esc(e.date) + '" ' + a + '></td>';
      if (c.clock) return '<td><input class="lb-in lb-in-clock" type="text" inputmode="numeric" placeholder="hh:mm" value="' + esc(e[c.k]) + '" ' + a + '></td>';
      return '<td><input class="lb-in' + (c.up ? ' lb-up' : '') + '" type="text" value="' + esc(e[c.k]) + '" ' + (c.list ? 'list="' + c.list + '" ' : '') + 'autocapitalize="' + (c.up ? 'characters' : 'words') + '" ' + a + '></td>';
    }).join('');
    const hrs = L.TIME_KEYS.map((k) => '<td class="lb-n' + (k === 'dP1' || k === 'nP1' ? ' lb-pg' : '') + '"><input class="lb-in lb-in-h" type="text" inputmode="decimal" placeholder="" value="' + L.fmtHM(e[k]) + '" data-id="' + id + '" data-f="' + k + '" aria-label="' + k + ' hours"></td>').join('');
    const cnt = L.COUNT_KEYS.map((k) => '<td class="lb-n"><input class="lb-in lb-in-c" type="number" inputmode="numeric" min="0" value="' + (e[k] || '') + '" data-id="' + id + '" data-f="' + k + '" aria-label="' + k + '"></td>').join('');
    return '<tr data-row="' + id + '">' + left + hrs + cnt +
      '<td class="lb-n lb-rt" data-rt="' + id + '">' + L.fmtHM(L.rowTotal(e)) + '</td>' +
      '<td class="lb-chk"><input type="checkbox" data-id="' + id + '" data-f="sole" aria-label="Sole manipulator of the controls"' + (L.isSole(e) ? ' checked' : '') + '></td>' +
      '<td><input class="lb-in lb-in-rem" type="text" value="' + esc(e.remarks) + '" data-id="' + id + '" data-f="remarks" aria-label="Remarks"></td>' +
      '<td><button type="button" class="lb-del" data-del="' + id + '" aria-label="Delete this flight">✕</button></td></tr>';
  }
  function bfRow(st) {
    const b = L.normalize(st.bf);
    return '<tr class="lb-bf"><td class="lb-sticky" colspan="1"><b>Brought forward</b></td><td colspan="8" class="lb-bf-note">Totals from your paper logbook (optional)</td>' +
      L.TIME_KEYS.map((k) => '<td class="lb-n"><input class="lb-in lb-in-h" type="text" inputmode="decimal" value="' + L.fmtHM(b[k]) + '" data-bf="' + k + '" aria-label="Brought forward ' + k + '"></td>').join('') +
      L.COUNT_KEYS.map((k) => '<td class="lb-n"><input class="lb-in lb-in-c" type="number" inputmode="numeric" min="0" value="' + (b[k] || '') + '" data-bf="' + k + '" aria-label="Brought forward ' + k + '"></td>').join('') +
      '<td class="lb-n lb-rt">' + L.fmtHM(L.rowTotal(b)) + '</td><td colspan="3"></td></tr>';
  }
  function footHTML(st) {
    const t = L.totals(st.entries, st.bf);
    return '<tr><td class="lb-sticky"><b>Totals</b></td><td colspan="8" class="lb-bf-note">Every flight plus brought forward</td>' +
      L.TIME_KEYS.map((k) => '<td class="lb-n"><b>' + L.fmtHM(t[k], '0:00') + '</b></td>').join('') +
      L.COUNT_KEYS.map((k) => '<td class="lb-n"><b>' + t[k] + '</b></td>').join('') +
      '<td class="lb-n lb-rt"><b>' + L.fmtHM(t.total, '0:00') + '</b></td><td colspan="3"></td></tr>';
  }
  function headHTML() {
    return '<tr class="lb-h1"><th class="lb-sticky" rowspan="2">Date</th><th rowspan="2">Aircraft type</th><th rowspan="2">Registration (callsign)</th><th rowspan="2">Captain</th><th rowspan="2">Operating capacity</th>' +
      '<th colspan="2">Journey</th><th colspan="2">Times (UTC)</th>' +
      '<th colspan="3" class="lb-pg">Day, single-engine</th><th colspan="3">Night, single-engine</th><th rowspan="2">Instrument flying</th>' +
      '<th colspan="2">Day</th><th colspan="2">Night</th><th rowspan="2">Flight total</th><th rowspan="2">Counts for passengers<br><small>(sole manipulator)</small></th><th rowspan="2">Remarks</th><th rowspan="2"></th></tr>' +
      '<tr class="lb-h2"><th>From</th><th>To</th><th>Depart</th><th>Arrive</th>' +
      '<th class="lb-pg">P1</th><th>SPIC</th><th>P/UT</th><th>P1</th><th>SPIC</th><th>P/UT</th><th>Take-offs</th><th>Landings</th><th>Take-offs</th><th>Landings</th></tr>';
  }

  function addFormHTML(st) {
    const s = st.settings;
    const date = s.autoToday ? todayLocal() : '';
    const reg = s.autoReg ? s.myReg : '';
    const type = s.autoReg ? (s.myType || (typeof AircraftPref !== 'undefined' && AircraftPref.shortLabel ? AircraftPref.shortLabel() : '')) : '';
    return '<section class="lb-card lb-add" id="lb-add"' + (showAdd ? '' : ' hidden') + '>' +
      '<h3>Add a flight</h3><p class="lb-hint">Put in your times and capacity: the hours go into the right column for you.</p>' +
      '<div class="lb-form">' +
      '<label class="lb-f lb-f-wide">Date<div class="lb-row"><input type="date" id="lbf-date" value="' + date + '"><button type="button" class="lb-chip" id="lbf-today">Today</button></div></label>' +
      '<label class="lb-f lb-f-wide">Registration (callsign)<div class="lb-row"><input type="text" id="lbf-reg" list="lb-regs" autocapitalize="characters" placeholder="G-XXXX" value="' + esc(reg) + '"><button type="button" class="lb-chip" id="lbf-myac"' + (s.myReg ? '' : ' disabled') + '>My aircraft' + (s.myReg ? ' ' + esc(s.myReg) : '') + '</button></div></label>' +
      '<label class="lb-f">Aircraft type<input type="text" id="lbf-type" list="lb-types" placeholder="e.g. C42" value="' + esc(type) + '"></label>' +
      '<label class="lb-f">Captain<input type="text" id="lbf-captain" value="' + esc(s.captain || 'SELF') + '"></label>' +
      '<label class="lb-f lb-f-wide">Operating capacity' + capSelect(s.cap || 'P1', 'id="lbf-cap"').replace(/>(P1|SPIC|P\/UT)</g, (m, v) => '>' + L.CAPS.find((c) => c.v === v).label + '<') + '</label>' +
      '<label class="lb-f">From<input type="text" id="lbf-from" list="lb-afs" autocapitalize="characters" placeholder="EGTB"></label>' +
      '<label class="lb-f">To<input type="text" id="lbf-to" list="lb-afs" autocapitalize="characters" placeholder="EGTB"></label>' +
      '<label class="lb-f">Depart (UTC)<input type="time" id="lbf-dep"></label>' +
      '<label class="lb-f">Arrive (UTC)<input type="time" id="lbf-arr"></label>' +
      '<label class="lb-f">Flight time<input type="text" id="lbf-time" inputmode="decimal" placeholder="1.5 or 1:30"><small id="lbf-time-note">Worked out from your times</small></label>' +
      '<label class="lb-f">Of which at night<input type="text" id="lbf-night" inputmode="decimal" placeholder="0"></label>' +
      '<div class="lb-f"><span>Take-offs</span>' + stepper('lbf-to-n', 1) + '</div>' +
      '<div class="lb-f"><span>Landings (incl. touch-and-goes)</span>' + stepper('lbf-ldg-n', 1) + '</div>' +
      '<label class="lb-f lb-f-wide lb-check"><input type="checkbox" id="lbf-night-ldg"> Take-offs and landings were at night</label>' +
      '<label class="lb-f lb-f-wide lb-check"><input type="checkbox" id="lbf-sole"' + (s.cap === 'P/UT' ? '' : ' checked') + '> I was the sole manipulator of the controls (counts for the passenger countdown)</label>' +
      '<label class="lb-f lb-f-wide">Remarks<input type="text" id="lbf-rem" placeholder="Exercises, circuits, instructor…"></label>' +
      '</div><div class="lb-btns"><button type="button" class="btn btn-primary lb-gold" id="lbf-save">Add to logbook</button><button type="button" class="btn btn-ghost" id="lbf-cancel">Close</button></div>' +
      '<p class="lb-msg" id="lbf-msg" hidden></p></section>';
  }
  function stepper(id, v) {
    return '<div class="lb-step"><button type="button" data-step="' + id + '" data-d="-1" aria-label="Less">−</button><input type="number" inputmode="numeric" min="0" id="' + id + '" value="' + v + '"><button type="button" data-step="' + id + '" data-d="1" aria-label="More">+</button></div>';
  }

  function settingsHTML(st) {
    const s = st.settings;
    return '<section class="lb-card" id="lb-settings"><h3>My aircraft and auto-fill</h3>' +
      '<div class="lb-form"><label class="lb-f">My registration (callsign)<input type="text" id="lbs-reg" autocapitalize="characters" placeholder="G-XXXX" value="' + esc(s.myReg) + '"></label>' +
      '<label class="lb-f">My aircraft type<input type="text" id="lbs-type" placeholder="e.g. C42" value="' + esc(s.myType) + '"></label>' +
      '<label class="lb-f">Captain name for my flights<input type="text" id="lbs-captain" value="' + esc(s.captain) + '"></label>' +
      '<label class="lb-f lb-f-wide lb-check"><input type="checkbox" id="lbs-autoreg"' + (s.autoReg ? ' checked' : '') + '> Fill in my aircraft on every new flight</label>' +
      '<label class="lb-f lb-f-wide lb-check"><input type="checkbox" id="lbs-autotoday"' + (s.autoToday ? ' checked' : '') + '> Fill in today\'s date on every new flight</label></div>' +
      '<div class="lb-btns"><button type="button" class="btn btn-primary lb-gold" id="lbs-save">Save my aircraft</button></div></section>';
  }

  function photosHTML() {
    return '<section class="lb-card lb-photos" id="lb-photos"><h3>Logbook photos <small>backup if you lose your book</small></h3>' +
      '<p class="lb-hint">Photograph each page of your paper logbook. Photos stay on this phone (saved inside the app, even with no signal). Use "Save to phone" on a photo to keep a copy in your Photos or Files too.</p>' +
      '<div class="lb-form"><label class="lb-f">Page number (optional)<input type="text" id="lbp-page" inputmode="numeric" placeholder="e.g. 12"></label>' +
      '<label class="lb-f">Note (optional)<input type="text" id="lbp-note" placeholder="e.g. Nov 2026 flights"></label></div>' +
      '<div class="lb-btns"><label class="btn btn-primary lb-gold lb-file">📷 Take a photo<input type="file" accept="image/*" capture="environment" id="lbp-cam" hidden></label>' +
      '<label class="btn btn-secondary lb-file">🖼 Choose from photos<input type="file" accept="image/*" multiple id="lbp-pick" hidden></label></div>' +
      '<p class="lb-msg" id="lbp-msg" hidden></p><div class="lb-grid" id="lbp-grid"><p class="lb-hint">Loading photos…</p></div></section>';
  }

  function body(st) {
    const rows = L.sortEntries(st.entries);
    const opts = (id, list) => '<datalist id="' + id + '">' + list.map((v) => '<option value="' + esc(v) + '">').join('') + '</datalist>';
    return '<section class="lb-hero"><img src="assets/img/tiles/log.webp" alt="" width="64" height="64"><div><h2>Personal Flying Logbook</h2><p>Type straight into each box, like your paper book. Totals and your passenger countdown update as you go. Saved on this phone.</p></div></section>' +
      currencyHTML(st) + sumHTML(st) +
      '<div class="lb-actions"><button type="button" class="lb-act lb-act-gold" id="lb-open-add"><span>＋</span>Add a flight</button>' +
      '<label class="lb-act lb-act-blue lb-file"><span>📷</span>Scan logbook page<input type="file" accept="image/*" capture="environment" id="lb-scan-cam" hidden></label>' +
      '<label class="lb-act lb-act-violet lb-file"><span>🖼</span>Scan from photos<input type="file" accept="image/*" id="lb-scan-pick" hidden></label>' +
      '<button type="button" class="lb-act lb-act-teal" id="lb-go-photos"><span>🗂</span>Logbook photos</button>' +
      '<button type="button" class="lb-act lb-act-slate" id="lb-print"><span>🖨</span>Print / Save as PDF</button>' +
      '<button type="button" class="lb-act lb-act-slate" id="lb-csv"><span>⬇</span>Export spreadsheet (CSV)</button></div>' +
      (flash ? '<p class="lb-flash" id="lb-flash">' + esc(flash) + '</p>' : '<p class="lb-flash" id="lb-flash" hidden></p>') +
      addFormHTML(st) +
      '<section class="lb-book"><div class="lb-book-h"><h3>Logbook pages</h3><button type="button" class="lb-chip" id="lb-add-row">＋ Blank row</button></div>' +
      '<p class="lb-hint">Swipe sideways to see every column. Hours: type 1.5 or 1:30. P1 = Pilot in Command (PIC), SPIC = supervised solo (Student Pilot in Command), P/UT = dual (Pilot Under Training).</p>' +
      '<div class="lb-scroll" id="lb-scroll"><table class="lb-table"><thead>' + headHTML() + '</thead><tbody id="lb-body">' + bfRow(st) +
      (rows.length ? rows.map(rowHTML).join('') : '<tr class="lb-empty"><td class="lb-sticky"></td><td colspan="25">No flights yet. Tap “Add a flight”, “＋ Blank row” or “Scan logbook page”.</td></tr>') +
      '</tbody><tfoot id="lb-foot">' + footHTML(st) + '</tfoot></table></div></section>' +
      photosHTML() + settingsHTML(st) +
      opts('lb-regs', knownList(st, 'reg')) + opts('lb-types', knownList(st, 'type')) + opts('lb-afs', Array.from(new Set(knownList(st, 'from').concat(knownList(st, 'to')))).sort()) +
      '<div class="disclaimer-inline">Your own record, stored only on this device (back it up in Settings, export the spreadsheet, or print it). Not issued or approved by the Civil Aviation Authority (CAA).</div>';
  }

  /* ---------- binding ---------- */
  function rerender() {
    const root = $('lb-root'); if (!root) return;
    const sc = $('lb-scroll'); const sl = sc ? sc.scrollLeft : 0; const y = window.scrollY;
    root.innerHTML = body(load());
    bindInner();
    const sc2 = $('lb-scroll'); if (sc2) sc2.scrollLeft = sl;
    window.scrollTo(0, y);
  }
  function refreshComputed(st) {
    const cur = $('lb-cur'); if (cur) cur.outerHTML = currencyHTML(st);
    const sum = $('lb-sum'); if (sum) sum.outerHTML = sumHTML(st);
    const foot = $('lb-foot'); if (foot) foot.innerHTML = footHTML(st);
    st.entries.forEach((e) => { const c = document.querySelector('[data-rt="' + e.id + '"]'); if (c) c.textContent = L.fmtHM(L.rowTotal(e)); });
    const bfrt = document.querySelector('.lb-bf .lb-rt'); if (bfrt) bfrt.textContent = L.fmtHM(L.rowTotal(L.normalize(st.bf)));
  }
  function setFlash(m) { flash = m; const f = $('lb-flash'); if (f) { f.hidden = !m; f.textContent = m; } }
  function msg(id, text, ok) { const m = $(id); if (!m) return; m.hidden = !text; m.textContent = text || ''; m.className = 'lb-msg ' + (ok ? 'ok' : 'bad'); }

  function bind(ctx) { ctxRef = ctx; bindInner(); }
  function bindInner() {
    const root = $('lb-root'); if (!root) return;
    if (!root.dataset.bound) { root.dataset.bound = '1'; root.addEventListener('change', onCellChange); }
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('lb-open-add', 'click', () => { showAdd = true; const a = $('lb-add'); a.hidden = false; a.scrollIntoView({ block: 'start', behavior: 'smooth' }); recalcFormTime(); });
    on('lbf-cancel', 'click', () => { showAdd = false; $('lb-add').hidden = true; });
    on('lbf-today', 'click', () => { $('lbf-date').value = todayLocal(); });
    on('lbf-myac', 'click', () => { const s = load().settings; $('lbf-reg').value = s.myReg; if (s.myType) $('lbf-type').value = s.myType; });
    on('lbf-dep', 'change', recalcFormTime); on('lbf-arr', 'change', recalcFormTime);
    on('lbf-time', 'input', () => { $('lbf-time').dataset.manual = '1'; $('lbf-time-note').textContent = 'Typed by you'; });
    on('lbf-cap', 'change', () => { $('lbf-sole').checked = $('lbf-cap').value !== 'P/UT'; });
    root.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
      const i = $(b.dataset.step); i.value = Math.max(0, (parseInt(i.value, 10) || 0) + (+b.dataset.d));
    }));
    on('lbf-save', 'click', submitForm);
    on('lb-add-row', 'click', addBlankRow);
    on('lbs-save', 'click', saveSettings);
    on('lb-go-photos', 'click', () => $('lb-photos').scrollIntoView({ block: 'start', behavior: 'smooth' }));
    on('lb-print', 'click', openPrint);
    on('lb-csv', 'click', exportCSV);
    on('lbp-cam', 'change', (e) => addPhotos(e.target));
    on('lbp-pick', 'change', (e) => addPhotos(e.target));
    on('lb-scan-cam', 'change', (e) => startScan(e.target));
    on('lb-scan-pick', 'change', (e) => startScan(e.target));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Delete this flight from your logbook?')) return;
      const st = load(); st.entries = st.entries.filter((e) => e.id !== b.dataset.del); save(st); setFlash('Flight deleted. Totals updated.'); rerender();
    }));
    renderPhotos();
  }

  function onCellChange(ev) {
    const el = ev.target;
    if (!el || !el.dataset) return;
    const st = load();
    if (el.dataset.bf) {
      const k = el.dataset.bf;
      if (L.TIME_KEYS.includes(k)) { const v = L.parseHours(el.value); st.bf[k] = v || 0; el.value = L.fmtHM(v || 0); }
      else { st.bf[k] = Math.max(0, parseInt(el.value, 10) || 0); }
      save(st); refreshComputed(st); return;
    }
    const id = el.dataset.id, f = el.dataset.f;
    if (!id || !f) return;
    const e = st.entries.find((x) => x.id === id); if (!e) return;
    if (f === 'sole') e.sole = el.checked;
    else if (L.TIME_KEYS.includes(f)) {
      const v = L.parseHours(el.value);
      if (el.value.trim() && v == null) { el.classList.add('lb-bad'); return; }
      el.classList.remove('lb-bad'); e[f] = v || 0; el.value = L.fmtHM(e[f]);
    } else if (L.COUNT_KEYS.includes(f)) e[f] = Math.max(0, parseInt(el.value, 10) || 0);
    else if (f === 'dep' || f === 'arr') { const n = L.normClock(el.value); e[f] = n || el.value.trim(); el.value = e[f]; }
    else { e[f] = (f === 'reg' || f === 'from' || f === 'to') ? el.value.toUpperCase().trim() : el.value; if (e[f] !== el.value) el.value = e[f]; }
    if (f === 'cap') { const c = document.querySelector('input[data-id="' + id + '"][data-f="sole"]'); e.sole = null; if (c) c.checked = L.isSole(e); }
    save(st); refreshComputed(st);
  }

  function recalcFormTime() {
    const t = $('lbf-time'); if (!t || t.dataset.manual) return;
    const b = L.blockMinutes($('lbf-dep').value, $('lbf-arr').value);
    if (b != null) { t.value = L.fmtHM(b) || '0:00'; $('lbf-time-note').textContent = 'Worked out from your times'; }
  }
  function submitForm() {
    const v = (id) => ($(id).value || '').trim();
    const mins = L.parseHours(v('lbf-time')) ?? L.blockMinutes(v('lbf-dep'), v('lbf-arr'));
    if (!v('lbf-date')) return msg('lbf-msg', 'Put in the date (or tap Today).');
    if (mins == null || mins <= 0) return msg('lbf-msg', 'Put in your departure and arrival times, or type the flight time (1.5 or 1:30).');
    const night = L.parseHours(v('lbf-night')) || 0;
    if (night > mins) return msg('lbf-msg', 'The night part cannot be longer than the whole flight.');
    const cap = v('lbf-cap');
    const nTO = parseInt(v('lbf-to-n'), 10) || 0, nL = parseInt(v('lbf-ldg-n'), 10) || 0, atNight = $('lbf-night-ldg').checked;
    const e = L.normalize(Object.assign({
      date: v('lbf-date'), reg: v('lbf-reg'), type: v('lbf-type'), captain: v('lbf-captain'), cap, from: v('lbf-from'), to: v('lbf-to'),
      dep: v('lbf-dep'), arr: v('lbf-arr'), remarks: v('lbf-rem'),
      toDay: atNight ? 0 : nTO, ldgDay: atNight ? 0 : nL, toNight: atNight ? nTO : 0, ldgNight: atNight ? nL : 0,
      sole: $('lbf-sole').checked === (cap !== 'P/UT') ? null : $('lbf-sole').checked
    }, L.allocate(cap, mins, night)));
    const st = load(); st.entries.push(e); st.settings.cap = cap; save(st);
    showAdd = false;
    setFlash('Flight on ' + ukDate(e.date) + ' added (' + L.fmtHM(mins) + '). Totals and passenger countdown updated.');
    rerender();
    const f = $('lb-flash'); if (f) f.scrollIntoView({ block: 'center' });
  }
  function addBlankRow() {
    const st = load(); const s = st.settings;
    st.entries.push(L.normalize({ date: s.autoToday ? todayLocal() : '', reg: s.autoReg ? s.myReg : '', type: s.autoReg ? s.myType : '', captain: s.captain, cap: s.cap, toDay: 1, ldgDay: 1 }));
    save(st); setFlash('Blank row added at the date it belongs to. Type into each box.'); rerender();
  }
  function saveSettings() {
    const st = load();
    st.settings.myReg = ($('lbs-reg').value || '').toUpperCase().trim();
    st.settings.myType = ($('lbs-type').value || '').trim();
    st.settings.captain = ($('lbs-captain').value || '').trim() || 'SELF';
    st.settings.autoReg = $('lbs-autoreg').checked; st.settings.autoToday = $('lbs-autotoday').checked;
    save(st); setFlash('Saved. New flights will fill in ' + (st.settings.myReg || 'your aircraft') + ' for you.'); rerender();
  }
  function download(blob, name) {
    const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  function exportCSV() { const st = load(); download(new Blob([L.toCSV(st.entries, st.bf)], { type: 'text/csv' }), 'my-flying-logbook-' + todayLocal() + '.csv'); }

  /* ---------- print / PDF ---------- */
  function openPrint() {
    const st = load(); const t = L.totals(st.entries, st.bf);
    const rows = L.sortEntries(st.entries).map((e) => '<tr><td>' + ukDate(e.date) + '</td><td>' + esc(e.type) + '</td><td>' + esc(e.reg) + '</td><td>' + esc(e.captain) + '</td><td>' + esc(e.cap) + '</td><td>' + esc(e.from) + '</td><td>' + esc(e.to) + '</td><td>' + esc(e.dep) + '</td><td>' + esc(e.arr) + '</td>' +
      L.TIME_KEYS.map((k) => '<td class="n">' + L.fmtHM(e[k]) + '</td>').join('') + L.COUNT_KEYS.map((k) => '<td class="n">' + (e[k] || '') + '</td>').join('') + '<td class="n">' + L.fmtHM(L.rowTotal(e)) + '</td><td>' + esc(e.remarks) + '</td></tr>').join('');
    const b = L.normalize(st.bf);
    const sumRow = (label, o, tot) => '<tr class="tot"><td colspan="9"><b>' + label + '</b></td>' + L.TIME_KEYS.map((k) => '<td class="n">' + L.fmtHM(o[k], '0:00') + '</td>').join('') + L.COUNT_KEYS.map((k) => '<td class="n">' + (o[k] || 0) + '</td>').join('') + '<td class="n">' + L.fmtHM(tot, '0:00') + '</td><td></td></tr>';
    let p = $('lb-print-sheet'); if (!p) { p = document.createElement('div'); p.id = 'lb-print-sheet'; document.body.appendChild(p); }
    p.innerHTML = '<h1>Personal Flying Logbook</h1><p>' + esc(st.settings.captain && st.settings.captain !== 'SELF' ? st.settings.captain + ' · ' : '') + 'Printed ' + ukDate(todayLocal()) + ' · Times in UTC · P1 = Pilot in Command (PIC), SPIC = supervised solo, P/UT = Pilot Under Training (dual)</p>' +
      '<table><thead><tr><th>Date</th><th>Type</th><th>Registration</th><th>Captain</th><th>Capacity</th><th>From</th><th>To</th><th>Depart</th><th>Arrive</th><th>Day P1</th><th>Day SPIC</th><th>Day P/UT</th><th>Night P1</th><th>Night SPIC</th><th>Night P/UT</th><th>Instrument</th><th>Day T/O</th><th>Day LDG</th><th>Night T/O</th><th>Night LDG</th><th>Total</th><th>Remarks</th></tr></thead><tbody>' +
      sumRow('Brought forward', b, L.rowTotal(b)) + rows + sumRow('Totals', t, t.total) + '</tbody></table>' +
      '<p class="sum">Total flying hours ' + L.fmtHM(t.total, '0:00') + ' · Dual (P/UT) ' + L.fmtHM(t.put, '0:00') + ' · Supervised solo (SPIC) ' + L.fmtHM(t.spic, '0:00') + ' · Pilot in Command (PIC) ' + L.fmtHM(t.pic, '0:00') + ' · Landings ' + t.landings + '</p>' +
      '<p class="foot">Personal record made with NPPL INSIDER. Not issued or approved by the Civil Aviation Authority (CAA).</p>';
    document.body.classList.add('lb-printing');
    const done = () => { document.body.classList.remove('lb-printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { try { window.print(); } catch (_) {} setTimeout(done, 1500); }, 60);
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
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    c.getContext('2d').drawImage(src, 0, 0, cw, ch);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', q));
    if (!blob) throw new Error('Could not save that picture.');
    return { blob, w: cw, h: ch };
  }
  async function savePhoto(file, page, note) {
    const s = await shrink(file);
    const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), created: Date.now(), page: page || '', note: note || '', blob: s.blob, w: s.w, h: s.h };
    await Photos.put(p); return p;
  }
  async function addPhotos(input) {
    const files = Array.from(input.files || []); input.value = '';
    if (!files.length) return;
    msg('lbp-msg', 'Saving ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + '…', true);
    try {
      const page = ($('lbp-page').value || '').trim(), note = ($('lbp-note').value || '').trim();
      for (const f of files) await savePhoto(f, page, note);
      $('lbp-page').value = ''; $('lbp-note').value = '';
      msg('lbp-msg', files.length + ' photo' + (files.length > 1 ? 's' : '') + ' saved to your logbook backup.', true);
      renderPhotos();
    } catch (e) { msg('lbp-msg', 'Could not save the photo: ' + (e && e.message || e)); }
  }
  const urls = [];
  async function renderPhotos() {
    const g = $('lbp-grid'); if (!g) return;
    let list = [];
    try { list = await Photos.all(); } catch (e) { g.innerHTML = '<p class="lb-hint">Photos cannot be stored in this browser: ' + esc(e.message || e) + '</p>'; return; }
    while (urls.length) URL.revokeObjectURL(urls.pop());
    if (!list.length) { g.innerHTML = '<p class="lb-hint lb-none">No photos saved yet.</p>'; return; }
    g.innerHTML = list.map((p) => { const u = URL.createObjectURL(p.blob); urls.push(u);
      return '<button type="button" class="lb-ph" data-ph="' + esc(p.id) + '"><img src="' + u + '" alt="Logbook photo' + (p.page ? ' page ' + esc(p.page) : '') + '"><span>' + (p.page ? 'Page ' + esc(p.page) + ' · ' : '') + esc(new Date(p.created).toLocaleDateString('en-GB')) + (p.note ? '<br>' + esc(p.note) : '') + '</span></button>'; }).join('');
    g.querySelectorAll('[data-ph]').forEach((b) => b.addEventListener('click', () => openPhoto(b.dataset.ph)));
  }

  /* ---------- modal ---------- */
  function modal(html, cls) {
    closeModal();
    const m = document.createElement('div'); m.id = 'lb-modal'; m.className = 'lb-modal ' + (cls || '');
    m.innerHTML = '<div class="lb-modal-box" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(m); document.body.classList.add('lb-modal-open');
    return m;
  }
  function closeModal() { const m = $('lb-modal'); if (m) { m.querySelectorAll('img[data-url]').forEach((i) => URL.revokeObjectURL(i.dataset.url)); m.remove(); } document.body.classList.remove('lb-modal-open'); }

  async function openPhoto(id) {
    const p = await Photos.get(id); if (!p) return;
    const u = URL.createObjectURL(p.blob);
    const m = modal('<div class="lb-modal-h"><b>' + (p.page ? 'Page ' + esc(p.page) : 'Logbook photo') + '</b><button type="button" class="lb-x" id="lbm-close" aria-label="Close">✕</button></div>' +
      '<div class="lb-zoom" id="lbm-zoom"><img id="lbm-img" src="' + u + '" data-url="' + u + '" alt="Logbook photo"></div>' +
      '<div class="lb-modal-tools"><button type="button" class="lb-chip" id="lbm-out">−</button><button type="button" class="lb-chip" id="lbm-fit">Fit</button><button type="button" class="lb-chip" id="lbm-in">＋</button></div>' +
      '<label class="lb-f">Page number<input type="text" id="lbm-page" value="' + esc(p.page) + '"></label><label class="lb-f">Note<input type="text" id="lbm-note" value="' + esc(p.note) + '"></label>' +
      '<div class="lb-btns"><button type="button" class="btn btn-primary lb-gold" id="lbm-save">Save to phone</button><button type="button" class="btn btn-secondary" id="lbm-upd">Update note</button><button type="button" class="btn btn-danger" id="lbm-del">Delete photo</button></div>', 'lb-modal-photo');
    let z = 1; const img = m.querySelector('#lbm-img');
    const setZ = (v) => { z = Math.max(1, Math.min(5, v)); img.style.width = (z * 100) + '%'; };
    m.querySelector('#lbm-in').onclick = () => setZ(z + 0.5); m.querySelector('#lbm-out').onclick = () => setZ(z - 0.5); m.querySelector('#lbm-fit').onclick = () => setZ(1);
    img.addEventListener('dblclick', () => setZ(z > 1 ? 1 : 2.5));
    m.querySelector('#lbm-close').onclick = closeModal;
    m.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
    const name = 'logbook-' + (p.page ? 'page-' + p.page.replace(/[^\w-]/g, '') + '-' : '') + new Date(p.created).toISOString().slice(0, 10) + '.jpg';
    m.querySelector('#lbm-save').onclick = async () => {
      const file = new File([p.blob], name, { type: 'image/jpeg' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Logbook photo' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      download(p.blob, name);
    };
    m.querySelector('#lbm-upd').onclick = async () => { p.page = m.querySelector('#lbm-page').value.trim(); p.note = m.querySelector('#lbm-note').value.trim(); await Photos.put(p); closeModal(); renderPhotos(); msg('lbp-msg', 'Photo note updated.', true); };
    m.querySelector('#lbm-del').onclick = async () => { if (!confirm('Delete this logbook photo from the app?')) return; await Photos.del(p.id); closeModal(); renderPhotos(); msg('lbp-msg', 'Photo deleted.', true); };
  }

  /* ---------- scan a page ---------- */
  function loadOcr() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = OCR_SRC; s.async = true;
      s.onload = () => window.Tesseract ? res(window.Tesseract) : rej(new Error('reader did not load'));
      s.onerror = () => rej(new Error('needs an internet connection the first time'));
      document.head.appendChild(s);
    });
  }
  async function readText(blob, onProg) {
    if (typeof window.__lbOcr === 'function') return window.__lbOcr(blob); /* test hook */
    if (navigator.onLine === false) throw new Error('you are offline');
    const T = await loadOcr();
    let worker = null, timer = 0;
    const work = (async () => {
      worker = await T.createWorker('eng', 1, {
        workerPath: OCR_BASE + 'tesseract.js@5.1.1/dist/worker.min.js',
        corePath: OCR_BASE + 'tesseract.js-core@5.1.1',
        langPath: OCR_BASE + '@tesseract.js-data/eng/4.0.0_best_int',
        logger: (m) => { if (m && m.status && onProg) onProg(m.status, typeof m.progress === 'number' ? m.progress : 0); }
      });
      const r = await worker.recognize(blob);
      return (r && r.data && r.data.text) || '';
    })();
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('it took too long, check your signal')), 150000); });
    try { return await Promise.race([work, limit]); }
    finally { clearTimeout(timer); if (worker) worker.terminate().catch(() => {}); }
  }
  function scanRowHTML(r, i) {
    const capOpts = L.CAPS.map((c) => '<option value="' + c.v + '"' + (c.v === r.cap ? ' selected' : '') + '>' + c.v + '</option>').join('');
    return '<div class="lb-sr" data-sr="' + i + '"><div class="lb-sr-h"><b>Flight ' + (i + 1) + '</b><button type="button" class="lb-x" data-sr-del="' + i + '" aria-label="Remove">✕</button></div><div class="lb-sr-grid">' +
      '<label>Date<input type="date" data-k="date" value="' + esc(r.date) + '"></label>' +
      '<label>Registration<input type="text" data-k="reg" list="lb-regs" autocapitalize="characters" value="' + esc(r.reg) + '"></label>' +
      '<label>Type<input type="text" data-k="type" list="lb-types" value="' + esc(r.type) + '"></label>' +
      '<label>Capacity<select data-k="cap">' + capOpts + '</select></label>' +
      '<label>From<input type="text" data-k="from" autocapitalize="characters" value="' + esc(r.from) + '"></label>' +
      '<label>To<input type="text" data-k="to" autocapitalize="characters" value="' + esc(r.to) + '"></label>' +
      '<label>Depart (UTC)<input type="text" inputmode="numeric" data-k="dep" placeholder="hh:mm" value="' + esc(r.dep) + '"></label>' +
      '<label>Arrive (UTC)<input type="text" inputmode="numeric" data-k="arr" placeholder="hh:mm" value="' + esc(r.arr) + '"></label>' +
      '<label>Flight time<input type="text" inputmode="decimal" data-k="time" placeholder="1.5 or 1:30" value="' + (r.minutes ? L.fmtHM(r.minutes) : '') + '"></label>' +
      '<label>Night part<input type="text" inputmode="decimal" data-k="night" placeholder="0" value=""></label>' +
      '<label>Take-offs<input type="number" inputmode="numeric" min="0" data-k="tos" value="' + (r.landings || 0) + '"></label>' +
      '<label>Landings<input type="number" inputmode="numeric" min="0" data-k="ldgs" value="' + (r.landings || 0) + '"></label>' +
      '</div></div>';
  }
  function readScanRows(m) {
    return Array.from(m.querySelectorAll('.lb-sr')).map((el) => { const o = {}; el.querySelectorAll('[data-k]').forEach((i) => { o[i.dataset.k] = (i.value || '').trim(); }); return o; });
  }
  async function startScan(input) {
    const file = (input.files || [])[0]; input.value = '';
    if (!file) return;
    let shr;
    try { shr = await shrink(file, 2000, 0.85); } catch (e) { setFlash('Could not open that picture: ' + (e.message || e)); return; }
    const u = URL.createObjectURL(shr.blob);
    const st = load(); const defCap = st.settings.cap || 'P1';
    let rows = [];
    const m = modal('<div class="lb-modal-h"><b>Scan logbook page · review and confirm</b><button type="button" class="lb-x" id="lbs-close" aria-label="Close">✕</button></div>' +
      '<div class="lb-zoom lb-zoom-scan" id="lbs-zoom"><img id="lbs-img" src="' + u + '" data-url="' + u + '" alt="Your logbook page"></div>' +
      '<p class="lb-scan-note">On-device Optical Character Recognition (OCR) works best on clear, printed-style writing. Check every number against the photo before you add the flights.</p>' +
      '<p class="lb-scan-status" id="lbs-status">Reading the page…</p>' +
      '<div id="lbs-rows"></div>' +
      '<button type="button" class="lb-chip" id="lbs-add">＋ Add a flight from this page</button>' +
      '<label class="lb-check lb-scan-keep"><input type="checkbox" id="lbs-keep" checked> Also save this photo to my Logbook Photo Backup</label>' +
      '<div class="lb-btns"><button type="button" class="btn btn-primary lb-gold" id="lbs-import">Add to Logbook &amp; Recalculate</button><button type="button" class="btn btn-ghost" id="lbs-cancel">Cancel</button></div>' +
      '<p class="lb-msg" id="lbs-msg" hidden></p>', 'lb-modal-scan');
    const draw = () => {
      const box = m.querySelector('#lbs-rows'); box.innerHTML = rows.map(scanRowHTML).join('');
      box.querySelectorAll('[data-sr-del]').forEach((b) => b.addEventListener('click', () => { rows = readScanRows(m).map(fromForm); rows.splice(+b.dataset.srDel, 1); draw(); }));
    };
    const fromForm = (o) => ({ date: o.date, reg: o.reg.toUpperCase(), type: o.type, cap: o.cap, from: o.from.toUpperCase(), to: o.to.toUpperCase(), dep: o.dep, arr: o.arr, minutes: L.parseHours(o.time) || 0, landings: parseInt(o.ldgs, 10) || 0, _night: o.night, _tos: o.tos });
    const blank = () => ({ date: st.settings.autoToday ? '' : '', reg: st.settings.myReg, type: st.settings.myType, cap: defCap, from: '', to: '', dep: '', arr: '', minutes: 0, landings: 1 });
    m.querySelector('#lbs-close').onclick = closeModal; m.querySelector('#lbs-cancel').onclick = closeModal;
    m.querySelector('#lbs-add').onclick = () => { rows = readScanRows(m).map(fromForm); rows.push(blank()); draw(); const all = m.querySelectorAll('.lb-sr'); all[all.length - 1].scrollIntoView({ block: 'center' }); };
    m.querySelector('#lbs-import').onclick = async () => {
      const list = readScanRows(m);
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const mins = L.parseHours(o.time) ?? L.blockMinutes(o.dep, o.arr);
        if (!o.date) return msg('lbs-msg', 'Flight ' + (i + 1) + ': put in the date.');
        if (!mins) return msg('lbs-msg', 'Flight ' + (i + 1) + ': put in the flight time or both times.');
        const night = Math.min(mins, L.parseHours(o.night) || 0);
        out.push(L.normalize(Object.assign({ date: o.date, reg: o.reg, type: o.type, captain: o.cap === 'P/UT' ? '' : st.settings.captain, cap: o.cap, from: o.from, to: o.to, dep: o.dep, arr: o.arr,
          toDay: parseInt(o.tos, 10) || 0, ldgDay: parseInt(o.ldgs, 10) || 0, remarks: 'Added from scanned page' }, L.allocate(o.cap, mins, night))));
      }
      if (!out.length) return msg('lbs-msg', 'There are no flights to add yet. Tap “＋ Add a flight from this page”.');
      let saved = false;
      if (m.querySelector('#lbs-keep').checked) { try { await savePhoto(shr.blob, '', 'Scanned ' + new Date().toLocaleDateString('en-GB')); saved = true; } catch (_) { /* keep going */ } }
      const s2 = load(); s2.entries = s2.entries.concat(out); save(s2);
      closeModal();
      setFlash('Added ' + out.length + ' flight' + (out.length > 1 ? 's' : '') + ' from your scan' + (saved ? ' and saved the photo' : '') + '. Totals and passenger countdown recalculated.');
      rerender();
      const f = $('lb-flash'); if (f) f.scrollIntoView({ block: 'center' });
    };
    draw();
    const status = m.querySelector('#lbs-status');
    try {
      const text = await readText(shr.blob, (s, p) => { if (status.isConnected) status.textContent = 'Reading the page… ' + (s === 'recognizing text' ? Math.round(p * 100) + '%' : (s === 'loading language traineddata' ? 'first time: downloading the reader (about 3 MB)' : s)); });
      if (!m.isConnected) return;
      const found = L.parseOcrText(text).map((r) => Object.assign(r, { cap: defCap, reg: r.reg || '', landings: r.landings || 1 }));
      rows = readScanRows(m).map(fromForm).concat(found); draw();
      status.textContent = found.length ? 'Found ' + found.length + ' possible flight' + (found.length > 1 ? 's' : '') + '. Check each one against the photo, fix anything wrong, then add them.'
        : 'No flights could be read automatically (handwriting is hard for the reader). Tap “＋ Add a flight from this page” and type them in while looking at the photo.';
      status.className = 'lb-scan-status ' + (found.length ? 'ok' : 'warn');
      if (!found.length && !rows.length) { rows = [blank()]; draw(); }
    } catch (e) {
      if (!m.isConnected) return;
      status.textContent = 'Could not read the page automatically (' + (e && e.message || e) + '). You can still type the flights in below while looking at the photo.';
      status.className = 'lb-scan-status warn';
      if (!rows.length) { rows = [blank()]; draw(); }
    }
  }

  return { view, bind, KEY, _photos: Photos };
})();
