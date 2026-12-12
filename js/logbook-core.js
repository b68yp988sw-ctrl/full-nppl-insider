/* Pilot logbook core maths (no DOM), laid out like a UK microlight pilot's logbook: hours in decimal tenths of an hour.
 * Works in the browser (window.LogbookCore) and in Node tests. */
(function (root) {
  'use strict';

  /* Hours columns, left to right on the right-hand page. Values are stored in TENTHS of an hour (1.1 hours = 11). */
  var HOUR_COLS = [
    { k: 'wsP1',  cat: 'ws', sub: 'P1'  }, { k: 'wsPUT',  cat: 'ws', sub: 'PUT' },
    { k: 'axP1',  cat: 'ax', sub: 'P1'  }, { k: 'axPUT',  cat: 'ax', sub: 'PUT' },
    { k: 'ppP1',  cat: 'pp', sub: 'P1'  }, { k: 'ppPUT',  cat: 'pp', sub: 'PUT' }
  ];
  var HOUR_KEYS = HOUR_COLS.map(function (c) { return c.k; });
  var TENTH_KEYS = HOUR_KEYS.concat(['pax']);
  var NUM_KEYS = TENTH_KEYS.concat(['ldg']);
  var TEXT_KEYS = ['date', 'type', 'reg', 'captain', 'cap', 'from', 'to', 'dep', 'arr', 'remarks'];
  var CATS = [
    { v: 'ws', label: 'Weightshift' },
    { v: 'ax', label: '3 Axis, 2 Axis, Hybrid, FLM' },
    { v: 'pp', label: 'Powered Parachute' }
  ];
  var CAPS = ['P1', 'P1/S', 'P/UT'];

  /* The researched rule (UK Air Navigation Order 2016 (ANO), Schedule 8, Part 1, Chapter 1, paragraph 1(2)). */
  var RULE = {
    days: 90,
    need: 3,
    cite: 'UK Air Navigation Order 2016 (ANO), Schedule 8, Part 1, Chapter 1, paragraph 1(2), the "recent experience condition", which applies to the National Private Pilot Licence (NPPL).',
    quote: 'The holder of a licence must not operate an aircraft carrying passengers (a) as pilot in command or co-pilot unless the holder has carried out, in the preceding 90 days, at least three take-offs, approaches and landings as the sole manipulator of the controls of an aircraft of the same type or class or a full flight simulator representing that type or class; and (b) as pilot in command at night unless the holder has carried out in the preceding 90 days at least one take-off, approach and landing at night as the sole manipulator of the controls of an aircraft of the same type or class (or holds an instrument rating).',
    url: 'https://www.legislation.gov.uk/uksi/2016/765/schedule/8/part/1/chapter/1'
  };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toInt(v) { var n = parseInt(v, 10); return isFinite(n) && n > 0 ? n : 0; }

  /* Clock times: "10:05", "1005", "10.05" -> minutes after midnight, or null. */
  function parseClock(s) {
    if (s == null) return null;
    var m = /^(\d{1,2})[:.h]?(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function fmtClock(min) { min = ((Math.round(min) % 1440) + 1440) % 1440; return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
  function normClock(s) { var m = parseClock(s); return m == null ? '' : fmtClock(m); }
  /* Take-off to landing, in tenths of an hour (rounded to the nearest tenth), or null. */
  function blockTenths(dep, arr) {
    var a = parseClock(dep), b = parseClock(arr);
    if (a == null || b == null) return null;
    var d = b - a; if (d < 0) d += 1440;
    return Math.round(d / 6);
  }

  /* What a person types in an hours box: "1.1" (decimal hours) or "1:05" (hours:minutes) -> tenths, or null. */
  function parseHours(s) {
    if (s == null) return null;
    if (typeof s === 'number') return s >= 0 ? Math.round(s) : null;
    s = String(s).trim().replace(',', '.');
    if (s === '') return null;
    var m = /^(\d+):(\d{1,2})$/.exec(s);
    if (m) { if (+m[2] > 59) return null; return Math.round(((+m[1]) * 60 + (+m[2])) / 6); }
    if (/^\d*\.?\d+$/.test(s)) return Math.round(parseFloat(s) * 10);
    return null;
  }
  function fmtDec(t, zeroText) { t = Math.round(+t || 0); if (!t) return zeroText == null ? '' : zeroText; return (t / 10).toFixed(1); }
  function fmtHM(t) { var min = Math.round((+t || 0) * 6); return Math.floor(min / 60) + ' h ' + pad2(min % 60) + ' min'; }

  /* Dates: "12/12/26", "12.12.2026", "121226", "2026-12-12" -> "YYYY-MM-DD" or null. */
  function parseDate(s) {
    if (s == null) return null;
    s = String(s).trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s), d, mo, y;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = /^(\d{1,2})\s*[\/.\-\s]\s*(\d{1,2})\s*[\/.\-\s]\s*(\d{2}|\d{4})$/.exec(s) || /^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(s);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000;
    }
    if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 1950 || y > 2100) return null;
    var dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCMonth() !== mo - 1) return null;
    return y + '-' + pad2(mo) + '-' + pad2(d);
  }
  function fmtDate(iso) { return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : (iso || ''); }

  function normalize(e) {
    e = e || {};
    var o = { id: e.id || ('f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)) };
    TEXT_KEYS.forEach(function (k) { o[k] = e[k] == null ? '' : String(e[k]); });
    o.reg = o.reg.toUpperCase().trim(); o.from = o.from.toUpperCase().trim(); o.to = o.to.toUpperCase().trim();
    TENTH_KEYS.forEach(function (k) { o[k] = toInt(e[k]); });
    o.ldg = toInt(e.ldg);
    o.ldgSet = e.ldgSet ? 1 : 0; /* the pilot typed the landings himself */
    o.auto = e.auto ? 1 : 0; /* hours were worked out from the times (not typed) */
    return o;
  }
  function isBlank(e) {
    if (!e) return true;
    var any = false;
    TEXT_KEYS.forEach(function (k) { if (e[k] != null && String(e[k]).trim() !== '') any = true; });
    NUM_KEYS.forEach(function (k) { if ((+e[k] || 0) > 0) any = true; });
    return !any;
  }

  /* Guess the class of aircraft from its type, for filling the right hours column. */
  function guessCat(type, fallback) {
    var t = String(type || '').toLowerCase();
    if (/powered\s*parachute|\bppc\b|\bpp\b|parachute|nano|air\s*creation\s*trike|bulldog\s*pp/.test(t)) return 'pp';
    if (/weight\s*-?shift|flex|trike|pegasus|quik|quantum|mainair|blade|p&m|pm\s*aviation|thruster\s*ws|\bws\b|cyclone|solo\b|rans\s*ws/.test(t)) return 'ws';
    if (/c42|ikarus|eurostar|ev-?97|skyranger|savannah|bristell|sportcruiser|shadow|thruster|x-?air|three\s*axis|3\s*axis|2\s*axis|hybrid|flm|tecnam|p92|aeroprakt|fk9|ctsw|eurofox|rans|gyro|jabiru|ax3/.test(t)) return 'ax';
    return fallback || 'ax';
  }
  /* Put hours in the right column from the class and the capacity (P/UT = dual, anything else = P1). */
  function allocate(cat, cap, tenths) {
    var o = {}; HOUR_KEYS.forEach(function (k) { o[k] = 0; });
    if (!tenths) return o;
    var c = (cat === 'ws' || cat === 'pp') ? cat : 'ax';
    o[c + (cap === 'P/UT' ? 'PUT' : 'P1')] = tenths;
    return o;
  }

  function sumKeys(t, keys) { var s = 0; keys.forEach(function (k) { s += t[k] || 0; }); return s; }
  function totals(rows, bf) {
    var t = {}; NUM_KEYS.forEach(function (k) { t[k] = 0; });
    [normalize(bf || {})].concat((rows || []).map(normalize)).forEach(function (e) { NUM_KEYS.forEach(function (k) { t[k] += e[k] || 0; }); });
    t.captain = t.wsP1 + t.axP1 + t.ppP1;
    t.dual = t.wsPUT + t.axPUT + t.ppPUT;
    t.all = t.captain + t.dual;
    t.ws = t.wsP1 + t.wsPUT; t.ax = t.axP1 + t.axPUT; t.pp = t.ppP1 + t.ppPUT;
    t.flights = (rows || []).filter(function (r) { return !isBlank(r); }).length;
    return t;
  }

  /* ---- dates as whole days ---- */
  function dnum(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; }
  function ymd(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }

  /* Was the pilot the sole manipulator of the controls? Capacity P1 or P1/S, or no capacity but P1 hours. Dual (P/UT) is not. */
  function isSole(e) {
    if (e.cap === 'P1' || e.cap === 'P1/S') return true;
    if (e.cap === 'P/UT') return false;
    return (e.wsP1 + e.axP1 + e.ppP1) > 0;
  }
  /* 90-day passenger countdown. A landing on day X counts up to and including day X + 90, so the last day you can carry a
   * passenger is 90 days after your 3rd most recent landing. Take-offs are taken as equal to landings (a touch-and-go is both). */
  function currency(rows, today) {
    var t = dnum(today), list = [];
    (rows || []).map(normalize).forEach(function (e) {
      var d = dnum(parseDate(e.date)); if (d == null || d > t || !isSole(e)) return;
      var n = e.ldg; if (!n && !e.ldgSet && (e.wsP1 + e.axP1 + e.ppP1) > 0) n = 1; /* a P1 flight with hours is at least one take-off and landing */
      for (var i = 0; i < n; i++) list.push(d);
    });
    list.sort(function (a, b) { return b - a; });
    var recent = list.filter(function (d) { return t - d <= RULE.days; }).length;
    var res = { today: today, have: recent, need: Math.max(0, RULE.need - recent), never: !list.length, lastDay: '', daysLeft: null, current: false };
    if (list.length >= RULE.need) { var last = list[RULE.need - 1] + RULE.days; res.lastDay = ymd(last); res.daysLeft = last - t; res.current = last - t >= 0; }
    return res;
  }

  /* ---- reading text from a scanned page ---- */
  var TYPE_RE = /\b(C42|IKARUS|EV-?97|EUROSTAR|SKYRANGER|PEGASUS|QUIK(?:R)?|THRUSTER|SHADOW|X-?AIR|SAVANNAH|BRISTELL|SPORTCRUISER|AX3|FLEXWING|TECNAM|P92|EUROFOX|SKYFOX|CTSW|FK9|MAINAIR|AEROS|PPC)\b/;
  function parseOcrText(text) {
    var rows = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var L = line.toUpperCase().replace(/[|\[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
      if (L.length < 6) return;
      var dm = /\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/.exec(L);
      var date = dm ? parseDate(dm[0]) : null;
      var rest = dm ? L.replace(dm[0], ' ') : L;
      var reg = /\bG\s?[\-–—]\s?([A-Z]{4})\b/.exec(rest) || /\bG([A-Z]{4})\b/.exec(rest);
      if (reg) rest = rest.replace(reg[0], ' ');
      if (!date && !reg) return;
      var icao = rest.match(/\bEG[A-Z]{2}\b/g) || [];
      var type = TYPE_RE.exec(rest);
      var clocks = [], m, re = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g;
      while ((m = re.exec(rest))) clocks.push(pad2(+m[1]) + ':' + m[2]);
      if (clocks.length < 2) { clocks = []; var re4 = /\b([01]\d|2[0-3])([0-5]\d)\b/g; while ((m = re4.exec(rest))) clocks.push(m[1] + ':' + m[2]); }
      var cat = /WEIGHT\s*-?\s*SHIFT|FLEX\s*WING|\bWS\b/.test(L) ? 'ws' : (/POWERED\s*PARACHUTE|\bPPC\b|\bPP\b/.test(L) ? 'pp' : '');
      var row = { cat: cat, date: date || '', reg: reg ? 'G-' + reg[1] : '', type: type ? type[1].replace('IKARUS', 'C42') : '', from: icao[0] || '', to: icao[1] || icao[0] || '', dep: '', arr: '', tenths: 0, ldg: 1 };
      if (clocks.length >= 2) { row.dep = clocks[0]; row.arr = clocks[1]; var b = blockTenths(row.dep, row.arr); row.tenths = b != null && b <= 120 ? b : 0; }
      rows.push(row);
    });
    return rows;
  }

  var api = {
    HOUR_COLS: HOUR_COLS, HOUR_KEYS: HOUR_KEYS, TENTH_KEYS: TENTH_KEYS, NUM_KEYS: NUM_KEYS, TEXT_KEYS: TEXT_KEYS, CATS: CATS, CAPS: CAPS, RULE: RULE,
    parseClock: parseClock, fmtClock: fmtClock, normClock: normClock, blockTenths: blockTenths, parseHours: parseHours, fmtDec: fmtDec, fmtHM: fmtHM,
    parseDate: parseDate, fmtDate: fmtDate, normalize: normalize, isBlank: isBlank, guessCat: guessCat, allocate: allocate, isSole: isSole,
    totals: totals, currency: currency, parseOcrText: parseOcrText, dnum: dnum, ymd: ymd
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LogbookCore = api;
})(typeof window !== 'undefined' ? window : this);
