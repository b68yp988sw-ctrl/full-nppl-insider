/* Personal flying logbook: core maths (no DOM). Durations, column totals, the 90-day passenger
 * recent-experience countdown, CSV and reading text from a scanned logbook page.
 * Original layout for NPPL INSIDER. Works in the browser (window.LogbookCore) and in Node tests. */
(function (root) {
  'use strict';

  /* Hour columns, as on a standard UK personal flying logbook right-hand page (single-engine aeroplane). */
  var HOUR_COLS = [
    { k: 'dP1',   grp: 'Day',   short: 'P1',   long: 'Pilot in Command (PIC / P1)' },
    { k: 'dSPIC', grp: 'Day',   short: 'SPIC', long: 'Student Pilot in Command, supervised solo (SPIC)' },
    { k: 'dPUT',  grp: 'Day',   short: 'P/UT', long: 'Dual, Pilot Under Training (P/UT)' },
    { k: 'nP1',   grp: 'Night', short: 'P1',   long: 'Pilot in Command (PIC / P1)' },
    { k: 'nSPIC', grp: 'Night', short: 'SPIC', long: 'Student Pilot in Command, supervised solo (SPIC)' },
    { k: 'nPUT',  grp: 'Night', short: 'P/UT', long: 'Dual, Pilot Under Training (P/UT)' }
  ];
  var HOUR_KEYS = HOUR_COLS.map(function (c) { return c.k; });
  var TIME_KEYS = HOUR_KEYS.concat(['inst']);
  var COUNT_KEYS = ['toDay', 'ldgDay', 'toNight', 'ldgNight'];
  var NUM_KEYS = TIME_KEYS.concat(COUNT_KEYS);
  var TEXT_KEYS = ['date', 'type', 'reg', 'captain', 'cap', 'from', 'to', 'dep', 'arr', 'remarks'];

  var CAPS = [
    { v: 'P1',   label: 'Pilot in Command (PIC / P1)' },
    { v: 'SPIC', label: 'Supervised solo, Student Pilot in Command (SPIC)' },
    { v: 'P/UT', label: 'Dual with instructor, Pilot Under Training (P/UT)' }
  ];

  /* The researched rule (UK Air Navigation Order 2016, Schedule 8, Part 1, Chapter 1, paragraph 1(2)). */
  var RULE = {
    days: 90,
    need: 3,
    cite: 'UK Air Navigation Order 2016 (ANO), Schedule 8, Part 1, Chapter 1, paragraph 1(2), the "recent experience condition", which applies to the National Private Pilot Licence (NPPL).',
    quote: 'The holder of a licence must not operate an aircraft carrying passengers (a) as pilot in command or co-pilot unless the holder has carried out, in the preceding 90 days, at least three take-offs, approaches and landings as the sole manipulator of the controls of an aircraft of the same type or class or a full flight simulator representing that type or class; and (b) as pilot in command at night unless the holder has carried out in the preceding 90 days at least one take-off, approach and landing at night as the sole manipulator of the controls of an aircraft of the same type or class (or holds an instrument rating).',
    url: 'https://www.legislation.gov.uk/uksi/2016/765/schedule/8/part/1/chapter/1'
  };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toInt(v) { var n = parseInt(v, 10); return isFinite(n) && n > 0 ? n : 0; }

  /* "14:05", "1405", "14.05" -> minutes after midnight, or null. */
  function parseClock(s) {
    if (s == null) return null;
    var m = /^(\d{1,2})[:.h]?(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function fmtClock(min) {
    if (min == null || isNaN(min)) return '';
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
  }
  function normClock(s) { var m = parseClock(s); return m == null ? '' : fmtClock(m); }
  /* Departure to arrival in minutes (passes midnight if needed). */
  function blockMinutes(dep, arr) {
    var a = parseClock(dep), b = parseClock(arr);
    if (a == null || b == null) return null;
    var d = b - a; if (d < 0) d += 1440;
    return d;
  }

  /* Hours typed by the user: "1:30" (hours:minutes), "1.5" (decimal hours), "90m", "1h30". -> whole minutes, or null. */
  function parseHours(s) {
    if (s == null) return null;
    if (typeof s === 'number') return s >= 0 ? Math.round(s) : null;
    s = String(s).trim().toLowerCase().replace(',', '.');
    if (s === '') return null;
    var m = /^(\d+):(\d{1,2})$/.exec(s);
    if (m) { if (+m[2] > 59) return null; return (+m[1]) * 60 + (+m[2]); }
    m = /^(\d+)\s*h\s*(\d{1,2})?\s*m?$/.exec(s);
    if (m) return (+m[1]) * 60 + (m[2] ? +m[2] : 0);
    m = /^(\d+)\s*m(in)?s?$/.exec(s);
    if (m) return +m[1];
    if (/^\d*\.?\d+$/.test(s)) return Math.round(parseFloat(s) * 60);
    return null;
  }
  /* minutes -> "1:30" (hours:minutes). Zero shows blank in cells (blank = nothing written, like the book). */
  function fmtHM(min, zeroText) {
    min = Math.round(+min || 0);
    if (!min) return zeroText == null ? '' : zeroText;
    return Math.floor(min / 60) + ':' + pad2(min % 60);
  }
  function fmtDec(min) { return (Math.round((+min || 0) / 6) / 10).toFixed(1); }

  function normalize(e) {
    e = e || {};
    var o = { id: e.id || ('f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)) };
    TEXT_KEYS.forEach(function (k) { o[k] = e[k] == null ? '' : String(e[k]); });
    o.reg = o.reg.toUpperCase().trim();
    o.from = o.from.toUpperCase().trim();
    o.to = o.to.toUpperCase().trim();
    o.dep = normClock(o.dep) || o.dep;
    o.arr = normClock(o.arr) || o.arr;
    TIME_KEYS.forEach(function (k) { var v = parseHours(e[k]); o[k] = v == null ? 0 : v; });
    COUNT_KEYS.forEach(function (k) { o[k] = toInt(e[k]); });
    o.sole = e.sole === true || e.sole === false ? e.sole : null; /* null = work it out from the capacity */
    return o;
  }
  function rowTotal(e) { var s = 0; HOUR_KEYS.forEach(function (k) { s += +e[k] || 0; }); return s; }

  /* Put a flight time into the right column from the capacity and how much of it was at night. */
  function allocate(cap, minutes, nightMinutes) {
    var o = {}; HOUR_KEYS.forEach(function (k) { o[k] = 0; });
    minutes = Math.max(0, Math.round(+minutes || 0));
    var night = Math.min(minutes, Math.max(0, Math.round(+nightMinutes || 0)));
    var suf = cap === 'SPIC' ? 'SPIC' : cap === 'P/UT' ? 'PUT' : cap === 'P1' ? 'P1' : null;
    if (!suf) return o;
    o['d' + suf] = minutes - night;
    o['n' + suf] = night;
    return o;
  }

  /* Was the holder the sole manipulator of the controls? Explicit tick wins; otherwise P1 / SPIC flights count, dual does not. */
  function isSole(e) {
    if (e.sole === true || e.sole === false) return e.sole;
    if (e.cap === 'P1' || e.cap === 'SPIC') return true;
    if (e.cap === 'P/UT') return false;
    return (e.dP1 + e.nP1 + e.dSPIC + e.nSPIC) > 0;
  }

  function emptyTotals() { var o = {}; NUM_KEYS.forEach(function (k) { o[k] = 0; }); return o; }
  function totals(entries, broughtForward) {
    var t = emptyTotals();
    var bf = normalize(broughtForward || {});
    [bf].concat((entries || []).map(normalize)).forEach(function (e) { NUM_KEYS.forEach(function (k) { t[k] += e[k] || 0; }); });
    t.total = rowTotal(t);
    t.pic = t.dP1 + t.nP1;
    t.spic = t.dSPIC + t.nSPIC;
    t.put = t.dPUT + t.nPUT;
    t.night = t.nP1 + t.nSPIC + t.nPUT;
    t.day = t.total - t.night;
    t.solo = t.pic + t.spic;
    t.takeoffs = t.toDay + t.toNight;
    t.landings = t.ldgDay + t.ldgNight;
    t.flights = (entries || []).length;
    return t;
  }

  function sortEntries(entries) {
    return (entries || []).map(function (e, i) { return { e: e, i: i }; }).sort(function (a, b) {
      return (a.e.date || '9999').localeCompare(b.e.date || '9999') || (a.e.dep || '').localeCompare(b.e.dep || '') || a.i - b.i;
    }).map(function (x) { return x.e; });
  }

  /* Dates as "YYYY-MM-DD", whole days in UTC. */
  function dnum(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; }
  function ymd(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
  function addDays(s, n) { var d = dnum(s); return d == null ? '' : ymd(d + n); }
  function dayDiff(a, b) { var x = dnum(a), y = dnum(b); return x == null || y == null ? null : y - x; }

  /* 90-day passenger countdown. A take-off/landing on day X is "in the preceding 90 days" up to and including
   * day X + 90, so the last day you can carry a passenger is the 3rd most recent one + 90 days. */
  function currencyOf(list, today, need) {
    list.sort(function (a, b) { return b - a; });
    var t = dnum(today);
    var recent = list.filter(function (d) { return t - d <= RULE.days; }).length;
    if (list.length < need) return { have: recent, need: Math.max(0, need - recent), lastDay: '', daysLeft: null, current: false, keyDate: '' };
    var key = list[need - 1], last = key + RULE.days;
    return { have: recent, need: Math.max(0, need - recent), lastDay: ymd(last), daysLeft: last - t, current: last - t >= 0, keyDate: ymd(key) };
  }
  function currency(entries, today) {
    var t = dnum(today);
    var to = [], ld = [], nto = [], nld = [];
    (entries || []).map(normalize).forEach(function (e) {
      var d = dnum(e.date);
      if (d == null || d > t || !isSole(e)) return;
      var i;
      for (i = 0; i < e.toDay + e.toNight; i++) to.push(d);
      for (i = 0; i < e.ldgDay + e.ldgNight; i++) ld.push(d);
      for (i = 0; i < e.toNight; i++) nto.push(d);
      for (i = 0; i < e.ldgNight; i++) nld.push(d);
    });
    var cTO = currencyOf(to, today, RULE.need), cLD = currencyOf(ld, today, RULE.need);
    var limit = (!cTO.lastDay || !cLD.lastDay) ? null : (cTO.lastDay < cLD.lastDay ? cTO : cLD);
    var nT = currencyOf(nto, today, 1), nL = currencyOf(nld, today, 1);
    var nLimit = (!nT.lastDay || !nL.lastDay) ? null : (nT.lastDay < nL.lastDay ? nT : nL);
    var current = !!(limit && limit.current);
    return {
      today: today,
      current: current,
      daysLeft: limit ? limit.daysLeft : null,
      lastDay: limit ? limit.lastDay : '',
      takeoffs90: cTO.have, landings90: cLD.have,
      needTakeoffs: cTO.need, needLandings: cLD.need,
      never: !to.length && !ld.length,
      night: { current: !!(nLimit && nLimit.current), daysLeft: nLimit ? nLimit.daysLeft : null, lastDay: nLimit ? nLimit.lastDay : '' }
    };
  }

  /* ---------- CSV ---------- */
  var CSV_HEAD = ['Date', 'Aircraft type', 'Registration', 'Captain', 'Operating capacity', 'From', 'To', 'Departure (UTC)', 'Arrival (UTC)',
    'Day P1', 'Day SPIC', 'Day P/UT', 'Night P1', 'Night SPIC', 'Night P/UT', 'Instrument', 'Take-offs day', 'Landings day', 'Take-offs night', 'Landings night', 'Flight total', 'Sole manipulator', 'Remarks'];
  function csvEsc(v) { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function toCSV(entries, bf) {
    var rows = [CSV_HEAD];
    sortEntries((entries || []).map(normalize)).forEach(function (e) {
      rows.push([e.date, e.type, e.reg, e.captain, e.cap, e.from, e.to, e.dep, e.arr]
        .concat(TIME_KEYS.map(function (k) { return fmtHM(e[k]); }))
        .concat(COUNT_KEYS.map(function (k) { return e[k] || ''; }))
        .concat([fmtHM(rowTotal(e)), isSole(e) ? 'Yes' : 'No', e.remarks]));
    });
    var t = totals(entries, bf);
    rows.push(['TOTALS', '', '', '', '', '', '', '', ''].concat(TIME_KEYS.map(function (k) { return fmtHM(t[k], '0:00'); }))
      .concat(COUNT_KEYS.map(function (k) { return t[k]; })).concat([fmtHM(t.total, '0:00'), '', '']));
    return rows.map(function (r) { return r.map(csvEsc).join(','); }).join('\r\n') + '\r\n';
  }

  /* ---------- Reading a scanned page (text from on-device OCR) ---------- */
  var TYPE_RE = /\b(C42|IKARUS|EV-?97|EUROSTAR|SKYRANGER|PEGASUS|QUIK(?:R)?|THRUSTER|SHADOW|X-?AIR|SAVANNAH|BRISTELL|SPORTCRUISER|AX3|FLEXWING|TECNAM|P92|EUROFOX|SKYFOX|CTSW|FK9|DYN.?AERO|PA-?28|C152|C172)\b/;
  function parseDate(s, yearHint) {
    var m = /\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/.exec(s);
    if (!m) return null;
    var d = +m[1], mo = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 1950 || y > 2100) return null;
    return { iso: y + '-' + pad2(mo) + '-' + pad2(d), raw: m[0] };
  }
  function parseOcrText(text) {
    var rows = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var L = line.toUpperCase().replace(/[|\[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
      if (L.length < 6) return;
      var date = parseDate(L);
      var rest = date ? L.replace(date.raw, ' ') : L;
      var reg = /\bG\s?[\-–—]\s?([A-Z]{4})\b/.exec(rest) || /\bG([A-Z]{4})\b/.exec(rest);
      if (reg) rest = rest.replace(reg[0], ' ');
      if (!date && !reg) return;
      var icao = rest.match(/\bEG[A-Z]{2}\b/g) || [];
      var type = TYPE_RE.exec(rest);
      var clocks = [];
      var re = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g, m;
      while ((m = re.exec(rest))) clocks.push(pad2(+m[1]) + ':' + m[2]);
      if (clocks.length < 2) {
        var re4 = /\b([01]\d|2[0-3])([0-5]\d)\b/g; clocks = [];
        while ((m = re4.exec(rest))) clocks.push(m[1] + ':' + m[2]);
      }
      var row = { date: date ? date.iso : '', reg: reg ? 'G-' + reg[1] : '', type: type ? type[1].replace('IKARUS', 'C42') : '',
        from: icao[0] || '', to: icao[1] || icao[0] || '', dep: '', arr: '', minutes: 0, landings: 1 };
      if (clocks.length >= 2) {
        row.dep = clocks[0]; row.arr = clocks[1];
        var b = blockMinutes(row.dep, row.arr);
        row.minutes = b != null && b <= 12 * 60 ? b : 0;
        if (clocks.length >= 3 && !row.minutes) { var dm = parseHours(clocks[2]); if (dm && dm <= 720) row.minutes = dm; }
      } else if (clocks.length === 1) {
        var one = parseHours(clocks[0]); if (one && one <= 12 * 60) row.minutes = one;
      }
      rows.push(row);
    });
    return rows;
  }

  var api = {
    HOUR_COLS: HOUR_COLS, HOUR_KEYS: HOUR_KEYS, TIME_KEYS: TIME_KEYS, COUNT_KEYS: COUNT_KEYS, NUM_KEYS: NUM_KEYS, CAPS: CAPS, RULE: RULE,
    parseClock: parseClock, fmtClock: fmtClock, normClock: normClock, blockMinutes: blockMinutes, parseHours: parseHours, fmtHM: fmtHM, fmtDec: fmtDec,
    normalize: normalize, rowTotal: rowTotal, allocate: allocate, isSole: isSole, totals: totals, sortEntries: sortEntries,
    addDays: addDays, dayDiff: dayDiff, currency: currency, toCSV: toCSV, parseOcrText: parseOcrText, parseDate: parseDate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LogbookCore = api;
})(typeof window !== 'undefined' ? window : this);
