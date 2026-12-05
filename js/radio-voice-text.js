/* Radio sim speech text: turns a written radio line into the words a pilot or controller says, the radio way
   (CAP 413 Chapter 2: digits, "decimal", "niner", "thousand"; phonetic call signs), and splits it into the short
   phrases that the pre-recorded voice clips are made of. Shared by the app (window.RadioVoiceText) and the build
   script that records the clips (Node). Values the app does not hold ([pressure], [designator], ...) are spoken as
   clear EXAMPLE values so the audio sounds like a real exchange; the written script still shows the brackets. */
(function (root) {
  'use strict';
  var D = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
  var NATO = { A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
  var ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  /* example values spoken for the bracketed values you are given on the day */
  var EX = { pressure: 'one zero one three', 'parking position': 'the apron', parking: 'the apron', number: 'two', letter: 'Alpha',
    height: 'two thousand feet', code: 'four five two one', 'left/right': 'left', direction: 'two three zero', speed: 'one zero',
    'reported traffic': 'no reported traffic', 'traffic information': 'no reported traffic', sequence: 'two',
    'runway designator': 'two four', 'airfield radio': 'airfield radio', 'next frequency': '', 'entry point': 'the entry point', 'exit point': 'the exit point' };
  function digits(s) { return String(s).split('').map(function (d) { return D[+d]; }).join(' '); }
  function cardinal(n) {
    n = +n;
    if (n < 20) return ONES[n];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
    return digits(String(n));
  }
  /* altitudes and heights the radio way: 2,500 -> "two thousand five hundred" */
  function thousands(n) {
    n = +n; var th = Math.floor(n / 1000), h = Math.round((n % 1000) / 100), out = [];
    if (th) out.push(cardinal(th) + ' thousand');
    if (h) out.push(ONES[h] + ' hundred');
    return out.join(' ') || 'zero';
  }
  function callsignWords(cs) {
    var m = /^([A-Z])-?([A-Z0-9]{2,5})$/.exec(String(cs || '').toUpperCase());
    if (!m) return null;
    return (m[1] + m[2]).split('').map(function (ch) { return /\d/.test(ch) ? D[+ch] : NATO[ch]; }).join(' ');
  }
  function spoken(line) {
    var t = ' ' + String(line || '') + ' ';
    /* bracketed values: an example, or nothing when the app cannot know it ("Check with airfield") */
    /* v65: a runway or QFE that the app cannot know is skipped, label and all ("runway [designator: Check with airfield]") */
    t = t.replace(/(?:\b(?:for|on|to|via)\s+)?\b(runway|QFE)\s*\[[^\]:]*:[^\]]*\]/gi, '');
    t = t.replace(/\b(holding point|hold) \[designator\]/gi, function (m, a) { return a + ' Alpha one'; })
      .replace(/\[designator\]/g, 'two four')
      .replace(/\[([^\]:]+)(:[^\]]*)?\]/g, function (m, k, ck) { k = k.trim().toLowerCase(); if (EX[k] != null) return EX[k]; return ck ? '' : k; });
    /* runway designators and wind speeds are said digit by digit (ICAO): 02 -> "zero two", 06L -> "zero six left" */
    t = t.replace(/\brunways?\s+(\d{2})\s*([LRC])?\b/gi, function (m, a, b) { return 'runway ' + digits(a) + (b ? ' ' + { L: 'left', R: 'right', C: 'centre' }[b.toUpperCase()] : ''); });
    t = t.replace(/\b(\d{1,2})\s+knots\b/gi, function (m, a) { return digits(a) + ' knots'; });
    /* v65: a bracketed aside after a name is written for the reader, not said: "Wycombe Air Park (Booker)", "(combined MATZ)" */
    t = t.replace(/\s*\([^)]*\)/g, '');
    t = t.replace(/\b([A-Z])-([A-Z]{2,4})\b/g, function (m) { return callsignWords(m) || m; });
    t = t.replace(/\b(\d{3})\.(\d{1,3})\b/g, function (m, a, b) { return digits(a) + ' decimal ' + digits(b); });
    t = t.replace(/\bsquawk 7000\b/gi, 'squawk seven thousand');
    t = t.replace(/\b(\d{1,2}),?(\d{3})\s*(feet|ft)\b/gi, function (m, a, b) { return thousands(a + b) + ' feet'; });
    t = t.replace(/\b(\d{1,2}),(\d{3})\b/g, function (m, a, b) { return thousands(a + b); });
    t = t.replace(/\b(\d{3})\s*(feet|ft)\b/gi, function (m, a) { return thousands(a) + ' feet'; });
    t = t.replace(/\b(flight level|FL)\s*(\d{2,3})\b/gi, function (m, a, b) { return 'flight level ' + digits(b); });
    t = t.replace(/\b([AB]\d{1,4})(?=Junction\b)/g, '$1 ');
    t = t.replace(/\b(junction)\s+(\d{1,2})([A-Z])\b/gi, function (m, j, n, l) { return 'junction ' + cardinal(n) + ' ' + NATO[l.toUpperCase()]; });
    t = t.replace(/\bJ(\d{1,2})\b/g, function (m, a) { return 'junction ' + cardinal(a); });
    t = t.replace(/\bM(\d{1,2})\b/g, function (m, a) { return 'M ' + cardinal(a); });
    t = t.replace(/\b([AB])(\d{1,4})\b/g, function (m, a, b) { return a + ' ' + digits(b); });
    t = t.replace(/\b(\d+(?:\.\d+)?)\s*NM\b/g, '$1 miles').replace(/\bNM\b/g, 'miles');
    t = t.replace(/\b\d{3,}\b/g, function (m) { return digits(m); });
    t = t.replace(/\b(\d{1,2})\b/g, function (m, a) { return cardinal(a); });
    t = t.replace(/\bQNH\b/g, 'Q N H').replace(/\bQFE\b/g, 'Q F E').replace(/\bMATZ\b/g, 'mats').replace(/\bCMATZ\b/g, 'combined mats')
      .replace(/\bATZ\b/g, 'A T Z').replace(/\bRMZ\b/g, 'R M Z').replace(/\bTMZ\b/g, 'T M Z').replace(/\bVFR\b/g, 'V F R').replace(/\bPOB\b/g, 'P O B')
      .replace(/\bCTR\b/g, 'control zone').replace(/\bCTA\b/g, 'control area').replace(/\bTMA\b/g, 'T M A').replace(/\bC42\b/g, 'C forty-two')
      .replace(/\bATIS\b/g, 'A-tis').replace(/\bLARS\b/g, 'lars').replace(/\bhPa\b/g, 'hectopascals').replace(/\bkt\b/g, 'knots').replace(/\bVRP\b/g, 'V R P');
    t = t.replace(/[“”"]/g, '').replace(/\s*\/\s*/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/([,.;:!?])(?=[,.;:!?])/g, '').replace(/\s+/g, ' ').replace(/^[\s,.;:]+/, '').trim();
    return t;
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9' -]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim(); }
  /* phrases: split at punctuation; the call sign is its own phrase so any call sign can be stitched from letters */
  function phrases(line, cs) {
    var sp = spoken(line), csw = callsignWords(cs || 'G-XXXX');
    var parts = sp.split(/[,.;:!?]+/).map(function (p) { return p.trim(); }).filter(Boolean), out = [];
    parts.forEach(function (p) {
      if (csw) {
        var i = norm(p).indexOf(norm(csw));
        if (i >= 0) {
          var nn = norm(p), before = nn.slice(0, i).trim(), after = nn.slice(i + norm(csw).length).trim();
          if (before) out.push(before);
          out.push(norm(csw));
          if (after) out.push(after);
          return;
        }
      }
      out.push(norm(p));
    });
    return out.filter(Boolean);
  }
  var api = { spoken: spoken, phrases: phrases, norm: norm, callsignWords: callsignWords, digits: digits, thousands: thousands, NATO: NATO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RadioVoiceText = api;
})(typeof window !== 'undefined' ? window : this);
