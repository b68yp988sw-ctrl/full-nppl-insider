/* Hands-on UK CRP-1 circular flight computer — realistic physical SVG & touch UI.
 * NPPL Insider theme (deep aviation navy body, brushed gold screws & headings) paired with
 * high-contrast ivory scales, golden-amber Hours:Minutes band, and dense black wind grid.
 *
 * Movable parts matching the real CRP-1:
 *  - Calculator side: rotatable inner disc, independently rotatable clear cursor arm with
 *    red hairline, working ISA Airspeed (Press. Alt. vs Air Temp °C) window, and sliding grid card.
 *  - Wind side: vertically sliding wind-grid card (protruding top & bottom), rotatable 360°
 *    compass rose + clear plotting disc, and tap-to-place pencil wind mark that rotates with the disc.
 */
(function () {
  'use strict';

  const C = window.FlightComputerCore;
  const VB_W = 430;
  const VB_H = 540;
  const PX_PER_KT = 2.4;
  const ZOOM_STEPS = [1, 1.4, 1.85, 2.3];
  const DEFAULT_CURSOR_ANGLE = 202;

  const state = {
    side: 'wind', // opens on the Wind side by default
    discAngle: 0,
    cursorAngle: DEFAULT_CURSOR_ANGLE,
    windGridKt: C ? C.WIND_DEFAULT_KT : 90,
    compassHeading: 0,
    mark: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    panMode: false
  };

  const listeners = new Set();
  let mountedEl = null;

  function notify() {
    const snap = getState();
    listeners.forEach(fn => { try { fn(snap); } catch (_) {} });
  }

  function getState() {
    return {
      side: state.side,
      discAngle: state.discAngle,
      cursorAngle: state.cursorAngle,
      windGridKt: state.windGridKt,
      compassHeading: state.compassHeading,
      mark: state.mark ? { xKt: state.mark.xKt, yKt: state.mark.yKt } : null,
      zoom: state.zoom
    };
  }

  function polar(r, degCWFromTop) {
    const rad = (degCWFromTop - 90) * Math.PI / 180;
    return [r * Math.cos(rad), r * Math.sin(rad)];
  }

  function fmt(n) {
    return Number(n.toFixed(2));
  }

  /* ---------------- SHARED PHYSICAL CRP-1 BODY & GOLD SCREWS ---------------- */

  const BODY_PATH = [
    'M -126,-156',
    'A 200,200 0 0,1 126,-156',
    'L 194,-114',
    'Q 204,-106 204,-92',
    'L 204,-16 L 198,-12 L 198,12 L 204,16',
    'L 204,92',
    'Q 204,106 194,114',
    'L 126,156',
    'A 200,200 0 0,1 -126,156',
    'L -194,114',
    'Q -204,106 -204,92',
    'L -204,16 L -198,12 L -198,-12 L -204,-16',
    'L -204,-92',
    'Q -204,-106 -194,-114',
    'Z'
  ].join(' ');

  function buildScrew(cx, cy, angle) {
    return (
      '<g transform="translate(' + cx + ',' + cy + ') rotate(' + angle + ')">' +
        '<circle cx="0" cy="0" r="10.4" fill="rgba(0,0,0,0.45)"/>' +
        '<circle cx="0" cy="0" r="9.2" fill="url(#fc-gold-screw)" stroke="#785a18" stroke-width="0.9"/>' +
        '<circle cx="0" cy="0" r="7.4" fill="none" stroke="rgba(254,243,199,0.5)" stroke-width="0.7"/>' +
        '<line x1="-7.2" y1="0" x2="7.2" y2="0" stroke="#3b2a09" stroke-width="1.9" stroke-linecap="round"/>' +
        '<line x1="-6.8" y1="0.8" x2="6.8" y2="0.8" stroke="rgba(254,243,199,0.45)" stroke-width="0.6"/>' +
      '</g>'
    );
  }

  function buildFourScrews() {
    return (
      buildScrew(-182, -92, -32) +
      buildScrew(182, -92, 24) +
      buildScrew(-182, 92, 40) +
      buildScrew(182, 92, -18)
    );
  }


  function annularSector(rIn, rOut, a0, a1) {
    const [x1, y1] = polar(rOut, a0), [x2, y2] = polar(rOut, a1);
    const [x3, y3] = polar(rIn, a1), [x4, y4] = polar(rIn, a0);
    const large = ((a1 - a0 + 360) % 360) > 180 ? 1 : 0;
    return 'M' + fmt(x1) + ',' + fmt(y1) + ' A' + rOut + ',' + rOut + ' 0 ' + large + ',1 ' + fmt(x2) + ',' + fmt(y2) +
      ' L' + fmt(x3) + ',' + fmt(y3) + ' A' + rIn + ',' + rIn + ' 0 ' + large + ',0 ' + fmt(x4) + ',' + fmt(y4) + ' Z';
  }

  function sharedDefs() {
    // Curved cutout path for the real working AIR SPEED correction window (r=58..76, -26°..+38°)
    const [w1x, w1y] = polar(76, -26), [w2x, w2y] = polar(76, 38);
    const [w3x, w3y] = polar(58, 38),  [w4x, w4y] = polar(58, -26);
    const tasWinPath = 'M' + fmt(w1x) + ',' + fmt(w1y) + ' A76,76 0 0,1 ' + fmt(w2x) + ',' + fmt(w2y) + ' L' + fmt(w3x) + ',' + fmt(w3y) + ' A58,58 0 0,0 ' + fmt(w4x) + ',' + fmt(w4y) + ' Z';

    return [
      '<defs>',
        '<linearGradient id="fc-body-grad" x1="12%" y1="4%" x2="88%" y2="96%">',
          '<stop offset="0%" stop-color="#1d2b4d"/>',
          '<stop offset="48%" stop-color="#131d36"/>',
          '<stop offset="100%" stop-color="#0b1122"/>',
        '</linearGradient>',
        '<linearGradient id="fc-card-grad" x1="0%" y1="0%" x2="100%" y2="0%">',
          '<stop offset="0%" stop-color="#e8e5da"/>',
          '<stop offset="12%" stop-color="#faf8f2"/>',
          '<stop offset="88%" stop-color="#faf8f2"/>',
          '<stop offset="100%" stop-color="#e4e0d3"/>',
        '</linearGradient>',
        '<radialGradient id="fc-disc-grad" cx="42%" cy="32%" r="68%">',
          '<stop offset="0%" stop-color="#ffffff"/>',
          '<stop offset="78%" stop-color="#f7f5ee"/>',
          '<stop offset="100%" stop-color="#e8e4d7"/>',
        '</radialGradient>',
        '<radialGradient id="fc-gold-screw" cx="32%" cy="28%" r="70%">',
          '<stop offset="0%" stop-color="#fef3c7"/>',
          '<stop offset="45%" stop-color="#eab308"/>',
          '<stop offset="85%" stop-color="#a16207"/>',
          '<stop offset="100%" stop-color="#713f12"/>',
        '</radialGradient>',
        '<radialGradient id="fc-rivet-grad" cx="34%" cy="30%" r="70%">',
          '<stop offset="0%" stop-color="#fef3c7"/>',
          '<stop offset="52%" stop-color="#d4af37"/>',
          '<stop offset="100%" stop-color="#785a18"/>',
        '</radialGradient>',
        '<radialGradient id="fc-clear-sheen" cx="32%" cy="26%" r="74%">',
          '<stop offset="0%" stop-color="rgba(255,255,255,0.20)"/>',
          '<stop offset="55%" stop-color="rgba(255,255,255,0.03)"/>',
          '<stop offset="100%" stop-color="rgba(15,23,42,0.08)"/>',
        '</radialGradient>',
        '<filter id="fc-body-shadow" x="-12%" y="-12%" width="124%" height="124%">',
          '<feDropShadow dx="0" dy="4" stdDeviation="6.5" flood-color="#000000" flood-opacity="0.58"/>',
        '</filter>',
        '<filter id="fc-card-shadow" x="-15%" y="-8%" width="130%" height="116%">',
          '<feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#000000" flood-opacity="0.45"/>',
        '</filter>',
        '<filter id="fc-disc-shadow" x="-8%" y="-8%" width="116%" height="116%">',
          '<feDropShadow dx="0" dy="1" stdDeviation="2" flood-color="#0f172a" flood-opacity="0.32"/>',
        '</filter>',
        '<path id="fc-top-title-arc" d="M -138,-126 A 186,186 0 0,1 138,-126"/>',
        '<path id="fc-bot-title-arc" d="M -108,144 A 180,180 0 0,0 108,144"/>',
        '<path id="fc-bot-sub-arc" d="M -86,174 A 194,194 0 0,0 86,174"/>',
        '<clipPath id="fc-wind-clip"><circle cx="0" cy="0" r="136.5"/></clipPath>',
        '<clipPath id="fc-card-clip"><rect x="-132" y="-264" width="264" height="528" rx="12"/></clipPath>',
        '<clipPath id="fc-card-slide-clip"><rect x="-132" y="-264" width="264" height="528" rx="12"/></clipPath>',
        '<clipPath id="fc-tas-win-clip"><path d="' + tasWinPath + '"/></clipPath>',
        '<clipPath id="fc-alt-win-clip"><path d="' + annularSector(52, 78, 222, 296) + '"/></clipPath>',
        '<clipPath id="fc-da-win-clip"><path d="' + annularSector(54, 78, 78, 124) + '"/></clipPath>',
      '</defs>'
    ].join('');
  }

  /* ---------------- PROTRUDING SLIDING CARD (BACK = CALC SIDE) ---------------- */

  function buildCalcBackCardSVG() {
    const offset = (state.windGridKt - C.WIND_DEFAULT_KT) * 1.1;
    const clampedOff = Math.max(-36, Math.min(36, offset));
    const lines = [];
    const arcs = [];
    let labels = '';

    for (let r = 80; r <= 230; r += 6) {
      const sw = (r % 30 === 0) ? 0.9 : 0.45;
      arcs.push('<circle cx="0" cy="-340" r="' + r + '" stroke="#1f2937" stroke-width="' + sw + '" fill="none"/>');
    }
    for (let deg = -52; deg <= 52; deg += 4) {
      const rad = deg * Math.PI / 180;
      const x1 = 80 * Math.sin(rad), y1 = -340 + 80 * Math.cos(rad);
      const x2 = 240 * Math.sin(rad), y2 = -340 + 240 * Math.cos(rad);
      const sw = (deg % 10 === 0) ? 0.85 : 0.4;
      lines.push('<line x1="' + fmt(x1) + '" y1="' + fmt(y1) + '" x2="' + fmt(x2) + '" y2="' + fmt(y2) + '" stroke="#1f2937" stroke-width="' + sw + '"/>');
      if (deg % 10 === 0 && deg !== 0) {
        const lx = 162 * Math.sin(rad), ly = -340 + 162 * Math.cos(rad);
        labels += '<text x="' + fmt(lx) + '" y="' + fmt(ly) + '" fill="#111827" font-size="7.5" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + (-deg) + ' ' + fmt(lx) + ' ' + fmt(ly) + ')">' + Math.abs(deg) + '</text>';
      }
    }
    labels += '<rect x="-12" y="-237" width="24" height="10" rx="2" fill="#faf8f2"/><text x="0" y="-232" fill="#111827" font-size="8" font-weight="800" text-anchor="middle" dominant-baseline="central">150</text>';
    labels += '<rect x="-12" y="-207" width="24" height="10" rx="2" fill="#faf8f2"/><text x="0" y="-202" fill="#111827" font-size="8" font-weight="800" text-anchor="middle" dominant-baseline="central">200</text>';

    for (let r = 240; r <= 330; r += 7) {
      const sw = (r % 28 === 0) ? 0.9 : 0.45;
      arcs.push('<circle cx="0" cy="-60" r="' + r + '" stroke="#1f2937" stroke-width="' + sw + '" fill="none"/>');
    }
    for (let deg = -22; deg <= 22; deg += 2.5) {
      const rad = deg * Math.PI / 180;
      const x1 = 230 * Math.sin(rad), y1 = -60 + 230 * Math.cos(rad);
      const x2 = 340 * Math.sin(rad), y2 = -60 + 340 * Math.cos(rad);
      const sw = (Math.abs(deg) % 5 < 0.1) ? 0.85 : 0.4;
      lines.push('<line x1="' + fmt(x1) + '" y1="' + fmt(y1) + '" x2="' + fmt(x2) + '" y2="' + fmt(y2) + '" stroke="#1f2937" stroke-width="' + sw + '"/>');
    }
    labels += '<rect x="-13" y="196" width="26" height="11" rx="2" fill="#faf8f2"/><text x="0" y="201.5" fill="#111827" font-size="8.2" font-weight="800" text-anchor="middle" dominant-baseline="central">750</text>';
    labels += '<rect x="-13" y="220" width="26" height="11" rx="2" fill="#faf8f2"/><text x="0" y="225.5" fill="#111827" font-size="8.2" font-weight="800" text-anchor="middle" dominant-baseline="central">800</text>';
    labels += '<rect x="-13" y="244" width="26" height="11" rx="2" fill="#faf8f2"/><text x="0" y="249.5" fill="#111827" font-size="8.2" font-weight="800" text-anchor="middle" dominant-baseline="central">850</text>';
    labels += '<text x="-118" y="254" fill="#374151" font-size="9" font-weight="800">H</text>';

    return (
      '<g id="fc-calc-back-card" class="fc-hit-slide" data-fc-action="slide" filter="url(#fc-card-shadow)" transform="translate(0,' + fmt(clampedOff) + ')">' +
        '<rect x="-132" y="-264" width="264" height="528" rx="12" fill="url(#fc-card-grad)" stroke="#94a3b8" stroke-width="1.1"/>' +
        '<g clip-path="url(#fc-card-clip)">' +
          arcs.join('') +
          lines.join('') +
          labels +
        '</g>' +
      '</g>'
    );
  }

  /* ---------------- CALCULATOR SIDE SVG BUILDER ---------------- */

  function buildLogTicks(rSeam, outward) {
    const dir = outward ? 1 : -1;
    const major = [];
    const med = [];
    const minor = [];

    function pushTick(val, len, arr) {
      const a = C.valueToAngle(val);
      const [x1, y1] = polar(rSeam, a);
      const [x2, y2] = polar(rSeam + dir * len, a);
      arr.push('M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2));
    }

    for (let i = 100; i < 200; i++) {
      const v = i / 10;
      if (i % 10 === 0) pushTick(v, 13.5, major);
      else if (i % 5 === 0) pushTick(v, 9.5, med);
      else pushTick(v, 6, minor);
    }
    for (let i = 100; i < 250; i++) {
      const v = i * 0.2;
      if (i % 25 === 0) pushTick(v, 13.5, major);
      else if (i % 5 === 0) pushTick(v, 9.5, med);
      else pushTick(v, 6, minor);
    }
    for (let i = 100; i < 200; i++) {
      const v = i * 0.5;
      if (i % 10 === 0) pushTick(v, 13.5, major);
      else if (i % 2 === 0) pushTick(v, 9, med);
      else pushTick(v, 5.5, minor);
    }

    return (
      '<path d="' + minor.join('') + '" stroke="#374151" stroke-width="0.65" fill="none"/>' +
      '<path d="' + med.join('') + '" stroke="#111827" stroke-width="0.95" fill="none"/>' +
      '<path d="' + major.join('') + '" stroke="#000000" stroke-width="1.35" fill="none"/>'
    );
  }

  function buildLogLabels(rText, isInner) {
    const nums = [
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
      20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
      30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95
    ];
    const smallSet = new Set([21, 22, 23, 24, 26, 27, 28, 29]);
    let out = '';
    for (const v of nums) {
      const a = C.valueToAngle(v);
      const [x, y] = polar(rText, a);
      const is60 = isInner && v === 60;
      const is10 = v === 10;
      const isSmall = smallSet.has(v);
      const fs = is10 ? 11.2 : (is60 ? 9.6 : (isSmall ? 6.6 : 9.2));
      const fill = is60 ? '#dc2626' : '#0b0f19';
      const fw = (is10 || is60 || v % 10 === 0) ? '800' : '700';
      out += '<text x="' + fmt(x) + '" y="' + fmt(y) + '" fill="' + fill + '" font-size="' + fs + '" font-weight="' + fw + '" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(x) + ' ' + fmt(y) + ')">' + v + '</text>';
    }
    return out;
  }

  function buildSpgScale(kind) {
    // kind 'lbs' sits by the LBS index; kind 'kgs' sits by the KGS index.
    const lbs = kind === 'lbs';
    const valueOf = lbs ? C.spgLbsValue : C.spgKgsValue;
    const step = lbs ? 0.01 : 0.02;
    const rArc = lbs ? 178.4 : 173.6;
    let ticks = '';
    let labels = '';
    for (let sg = C.SPG_MIN; sg <= C.SPG_MAX + 1e-9; sg += step) {
      const rounded = Math.round(sg * 100) / 100;
      const a = C.valueToAngle(valueOf(rounded));
      const major = Math.abs(rounded * 10 - Math.round(rounded * 10)) < 1e-6;
      const mid = Math.abs(rounded * 20 - Math.round(rounded * 20)) < 1e-6;
      const len = major ? 5.2 : (mid ? 3.6 : 2.2);
      const [x1, y1] = polar(rArc, a);
      const [x2, y2] = polar(rArc + len, a);
      ticks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (major) {
        const [tx, ty] = polar(rArc + 8.4, a);
        labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#fde68a" font-size="5.4" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + rounded.toFixed(1) + '</text>';
      }
    }
    const a0 = C.valueToAngle(valueOf(C.SPG_MIN));
    const a1 = C.valueToAngle(valueOf(C.SPG_MAX));
    const [x0, y0] = polar(rArc, a0);
    const [x1, y1] = polar(rArc, a1);
    const midA = (a0 + a1) / 2;
    // Name sits just outside the numbered ticks, offset toward the open side
    // so it does not cover the 0.8 tick by the LBS / KGS index.
    const nameA = lbs ? a0 - 8 : a0 - 9;
    const [nx, ny] = polar(rArc + (lbs ? 8.2 : 7.4), nameA);
    const name = lbs ? 'Sp.G-Lbs' : 'Sp.G-Kgs';
    labels += '<text x="' + fmt(nx) + '" y="' + fmt(ny) + '" fill="#fbbf24" font-size="5.6" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(nameA) + ' ' + fmt(nx) + ' ' + fmt(ny) + ')">' + name + '</text>';
    return (
      '<path d="M' + fmt(x0) + ',' + fmt(y0) + ' A' + rArc + ',' + rArc + ' 0 0,1 ' + fmt(x1) + ',' + fmt(y1) + '" stroke="#fbbf24" stroke-width="0.7" fill="none"/>' +
      '<path d="' + ticks + '" stroke="#fde68a" stroke-width="0.6" fill="none"/>' +
      labels
    );
  }

  function buildConversionMarks() {
    // Real CRP-1 conversion indices on the navy rim outside the ivory scale.
    const marks = [
      { label: 'KM-M-LTR', value: C.CONVERSIONS.KM.value,      color: '#fbbf24', rLbl: 171.2, fs: 6.3 },
      { label: 'YARDS',    value: C.CONVERSIONS.YARDS.value,   color: '#93c5fd', rLbl: 171.4, fs: 6.4 },
      { label: 'LBS',      value: C.CONVERSIONS.LB.value,      color: '#f87171', rLbl: 170.2, fs: 7.0 },
      { label: 'IMP GAL',  value: C.CONVERSIONS.IMP_GAL.value, color: '#60a5fa', rLbl: 171.2, fs: 6.8 },
      { label: 'US GAL',   value: C.CONVERSIONS.US_GAL.value,  color: '#60a5fa', rLbl: 171.2, fs: 6.8 },
      { label: 'FEET',     value: C.CONVERSIONS.FEET.value,    color: '#93c5fd', rLbl: 168.0, fs: 6.4 },
      { label: 'TAS',      value: 40,                          color: '#f87171', rLbl: 170.4, fs: 6.2 },
      { label: 'NAUT.M',   value: C.CONVERSIONS.NM.value,      color: '#f87171', rLbl: 171.2, fs: 6.8 },
      { label: 'STAT.M',   value: C.CONVERSIONS.SM.value,      color: '#f87171', rLbl: 171.2, fs: 6.8 },
      { label: 'KGS',      value: C.CONVERSIONS.KG.value,      color: '#f87171', rLbl: 170.2, fs: 7.0 }
    ];
    let out = '';
    for (const m of marks) {
      const a = C.valueToAngle(m.value);
      const [tx, ty] = polar(163, a);
      const [lx, ly] = polar(166.6, a - 1.3);
      const [rx, ry] = polar(166.6, a + 1.3);
      const [bx, by] = polar(m.rLbl, a);
      if (m.label !== 'TAS') {
        out += '<polygon points="' + fmt(tx) + ',' + fmt(ty) + ' ' + fmt(lx) + ',' + fmt(ly) + ' ' + fmt(rx) + ',' + fmt(ry) + '" fill="' + m.color + '"/>';
      }
      out += '<text x="' + fmt(bx) + '" y="' + fmt(by) + '" fill="' + m.color + '" font-size="' + m.fs + '" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(bx) + ' ' + fmt(by) + ')">' + m.label + '</text>';
    }
    out += buildSpgScale('lbs') + buildSpgScale('kgs');
    return out;
  }

  function buildTempConversionArc() {
    let ticks = '';
    let labels = '';
    function cToAngle(c) { return 180 - (c / 40) * 40; }

    for (let c = -40; c <= 40; c += 2) {
      const a = cToAngle(c);
      const is10 = c % 10 === 0;
      const [x1, y1] = polar(188.5, a);
      const [x2, y2] = polar(is10 ? 184.2 : 186.2, a);
      ticks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (is10) {
        const [tx, ty] = polar(180.2, a);
        labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#cbd5e1" font-size="6.2" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a - 180) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + c + '</text>';
      }
    }
    for (let f = -40; f <= 120; f += 5) {
      const c = (f - 32) * 5 / 9;
      if (c < -42 || c > 45) continue;
      const a = cToAngle(c);
      const is20 = f % 20 === 0;
      const [x1, y1] = polar(188.5, a);
      const [x2, y2] = polar(is20 ? 192.6 : 190.6, a);
      ticks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (is20) {
        const [tx, ty] = polar(196.2, a);
        labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#cbd5e1" font-size="6.2" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a - 180) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + f + '</text>';
      }
    }
    const [cxL, cyL] = polar(180.2, 228);
    const [fxL, fyL] = polar(196.2, 228);
    labels += '<text x="' + fmt(cxL) + '" y="' + fmt(cyL) + '" fill="#fbbf24" font-size="6.4" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(52 ' + fmt(cxL) + ' ' + fmt(cyL) + ')">°C</text>';
    labels += '<text x="' + fmt(fxL) + '" y="' + fmt(fyL) + '" fill="#fbbf24" font-size="6.4" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(52 ' + fmt(fxL) + ' ' + fmt(fyL) + ')">°F</text>';

    const [ax1, ay1] = polar(188.5, 220);
    const [ax2, ay2] = polar(188.5, 140);
    return (
      '<path d="M' + fmt(ax1) + ',' + fmt(ay1) + ' A188.5,188.5 0 0,0 ' + fmt(ax2) + ',' + fmt(ay2) + '" stroke="rgba(203,213,225,0.55)" stroke-width="0.7" fill="none"/>' +
      '<path d="' + ticks + '" stroke="#cbd5e1" stroke-width="0.65" fill="none"/>' +
      labels
    );
  }

  function buildYellowHoursBand() {
    let ticks = '';
    let labels = '';
    const extraHours = [
      ...C.HOURS_SCALE,
      { label: '4:30', minutes: 270 }
    ];
    for (const h of extraHours) {
      const a = C.valueToAngle(h.minutes);
      const [x1, y1] = polar(114, a);
      const [x2, y2] = polar(110.2, a);
      ticks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      const [tx, ty] = polar(105.5, a);
      labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#111827" font-size="7.8" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + h.label + '</text>';
    }
    return (
      '<path d="M0,-114 A114,114 0 1,0 0,114 A114,114 0 1,0 0,-114 Z M0,-97 A97,97 0 1,1 0,97 A97,97 0 1,1 0,-97 Z" fill="#f0b429" fill-rule="evenodd"/>' +
      '<circle cx="0" cy="0" r="114" fill="none" stroke="#92400e" stroke-width="0.9"/>' +
      '<circle cx="0" cy="0" r="97" fill="none" stroke="#92400e" stroke-width="0.9"/>' +
      '<path d="' + ticks + '" stroke="#111827" stroke-width="1" fill="none"/>' +
      labels
    );
  }

  function buildRateIndex60() {
    const a = C.valueToAngle(60);
    const [tipX, tipY] = polar(135.4, a);
    const [lX, lY] = polar(125.5, a - 2.6);
    const [rX, rY] = polar(125.5, a + 2.6);
    return '<polygon points="' + fmt(tipX) + ',' + fmt(tipY) + ' ' + fmt(lX) + ',' + fmt(lY) + ' ' + fmt(rX) + ',' + fmt(rY) + '" fill="#dc2626"/>';
  }

  // Working ISA windows: AIR SPEED (top), ALTITUDE (left), DENSITY ALTITUDE (right).
  // Each is a cutout in the rotating disc over a fixed plate, same as the real CRP-1.
  function buildCorrectionWindows() {
    // 1. Top working AIR SPEED window (-26°..+38°, r=58..76)
    const [w1x, w1y] = polar(76, -26), [w2x, w2y] = polar(76, 38);
    const [w3x, w3y] = polar(58, 38),  [w4x, w4y] = polar(58, -26);
    const winOutline = 'M' + fmt(w1x) + ',' + fmt(w1y) + ' A76,76 0 0,1 ' + fmt(w2x) + ',' + fmt(w2y) + ' L' + fmt(w3x) + ',' + fmt(w3y) + ' A58,58 0 0,0 ' + fmt(w4x) + ',' + fmt(w4y) + ' Z';

    let tempTicks = '';
    let tempLabels = '';
    for (let t = -40; t <= 40; t += 5) {
      const a = C.airspeedTempAngle(t);
      const isMajor = (t % 20 === 0 || t === 15);
      const [x1, y1] = polar(76, a);
      const [x2, y2] = polar(isMajor ? 81.5 : 79, a);
      tempTicks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (t === -40 || t === -20 || t === 0 || t === 15 || t === 40) {
        const [tx, ty] = polar(86.5, a);
        const lbl = t > 0 ? '+' + t : String(t);
        const col = t === 15 ? '#dc2626' : '#111827';
        tempLabels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="' + col + '" font-size="6.1" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + lbl + '</text>';
      }
    }

    let altTicks = '';
    let altLabels = '';
    for (let k = 0; k <= 20; k += 1) {
      const a = C.airspeedAltAngle(k * 1000);
      const isMajor = (k % 5 === 0);
      const [x1, y1] = polar(75.5, a);
      const [x2, y2] = polar(isMajor ? 68.5 : 71.5, a);
      altTicks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (k % 5 === 0) {
        const [tx, ty] = polar(63.5, a);
        altLabels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#1d4ed8" font-size="6.6" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + k + '</text>';
      }
    }

    // 2. Left ALTITUDE window. Outer edge (rotating): AIR TEMP °C. Inner (fixed plate): PRESS ALT.
    const altOutline = annularSector(52, 78, 222, 296);
    let altTempTicks = '';
    let altTempLabels = '';
    for (let t = -50; t <= 40; t += 5) {
      const a = C.altitudeTempAngle(t);
      const major = t % 10 === 0;
      const [x1, y1] = polar(78, a);
      const [x2, y2] = polar(major ? 83.2 : 81, a);
      altTempTicks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (major) {
        const [tx, ty] = polar(88.2, a);
        const lbl = t > 0 ? '+' + t : String(t);
        altTempLabels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#111827" font-size="6.4" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + lbl + '</text>';
      }
    }
    let altPressTicks = '';
    let altPressLabels = '';
    for (let k = 0; k <= 40; k += 2) {
      const a = C.altitudePressAngle(k * 1000);
      const major = k % 10 === 0;
      const [x1, y1] = polar(77.4, a);
      const [x2, y2] = polar(major ? 69.5 : 72.6, a);
      altPressTicks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (major) {
        const [tx, ty] = polar(63.6, a);
        altPressLabels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#1d4ed8" font-size="7" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + k + '</text>';
      }
    }

    // 3. Right DENSITY ALTITUDE window. Index on the rotating window; scale on the fixed plate.
    const daOutline = annularSector(54, 78, 78, 124);
    const idx = C.DENSITY_ALT_INDEX_ANGLE;
    const [ia1, ib1] = polar(54.6, idx);
    const [ia2, ib2] = polar(61.2, idx - 3.2);
    const [ia3, ib3] = polar(61.2, idx + 3.2);
    let daTicks = '';
    let daLabels = '';
    for (let k = -2; k <= 24; k += 1) {
      const a = C.densityAltitudeAngle(k * 1000);
      const major = k % 5 === 0;
      const [x1, y1] = polar(77.2, a);
      const [x2, y2] = polar(major ? 69.2 : 72.4, a);
      daTicks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (major) {
        const [tx, ty] = polar(64.2, a);
        daLabels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#1d4ed8" font-size="7" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + k + '</text>';
      }
    }

    const [altTitleX, altTitleY] = polar(38, 258);
    const [daTitleX, daTitleY] = polar(36, 102);

    return [
      '<path d="' + winOutline + '" fill="#e5e1d3" stroke="#64748b" stroke-width="0.9"/>',
      '<g clip-path="url(#fc-tas-win-clip)">',
        '<g id="fc-tas-fixed-alt" transform="rotate(' + fmt(-state.discAngle) + ')">',
          '<path d="' + altTicks + '" stroke="#1d4ed8" stroke-width="0.85" fill="none"/>',
          altLabels,
        '</g>',
      '</g>',
      '<path d="' + tempTicks + '" stroke="#111827" stroke-width="0.75" fill="none"/>',
      tempLabels,
      '<text x="4" y="-47" fill="#1d4ed8" font-size="7.2" font-weight="800" letter-spacing="0.4" text-anchor="middle">AIR SPEED (TAS)</text>',
      '<text x="-48" y="-50" fill="#111827" font-size="6.1" font-weight="800" text-anchor="middle" transform="rotate(-48 -48 -50)">AIR TEMP °C</text>',
      '<text x="-38" y="-36" fill="#1d4ed8" font-size="5.5" font-weight="700" text-anchor="middle" transform="rotate(-48 -38 -36)">PRESS. ALT ×1000 ft</text>',

      '<path d="' + altOutline + '" fill="#e5e1d3" stroke="#64748b" stroke-width="0.9"/>',
      '<g clip-path="url(#fc-alt-win-clip)">',
        '<g id="fc-alt-fixed" transform="rotate(' + fmt(-state.discAngle) + ')">',
          '<path d="' + altPressTicks + '" stroke="#1d4ed8" stroke-width="0.8" fill="none"/>',
          altPressLabels,
        '</g>',
      '</g>',
      '<path d="' + altTempTicks + '" stroke="#111827" stroke-width="0.75" fill="none"/>',
      altTempLabels,
      '<text x="' + fmt(altTitleX) + '" y="' + fmt(altTitleY) + '" fill="#1d4ed8" font-size="6.6" font-weight="800" text-anchor="middle" transform="rotate(' + fmt(258 - 90) + ' ' + fmt(altTitleX) + ' ' + fmt(altTitleY) + ')">ALTITUDE</text>',

      '<path d="' + daOutline + '" fill="#e5e1d3" stroke="#64748b" stroke-width="0.9"/>',
      '<g clip-path="url(#fc-da-win-clip)">',
        '<g id="fc-da-fixed" transform="rotate(' + fmt(-state.discAngle) + ')">',
          '<path d="' + daTicks + '" stroke="#1d4ed8" stroke-width="0.8" fill="none"/>',
          daLabels,
        '</g>',
      '</g>',
      '<polygon points="' + fmt(ia1) + ',' + fmt(ib1) + ' ' + fmt(ia2) + ',' + fmt(ib2) + ' ' + fmt(ia3) + ',' + fmt(ib3) + '" fill="#dc2626"/>',
      '<text x="' + fmt(daTitleX) + '" y="' + fmt(daTitleY) + '" fill="#1d4ed8" font-size="6.2" font-weight="800" text-anchor="middle" transform="rotate(' + fmt(100 - 90) + ' ' + fmt(daTitleX) + ' ' + fmt(daTitleY) + ')">DENSITY ALT</text>'
    ].join('');
  }

  // Independently rotatable clear plastic cursor arm with red hairline (just like the real CRP-1!)
  function buildCursorArmSVG() {
    // The clear arm is drawn over the inner disc. Only the outer end (near the
    // scales and the gold knob) captures the cursor drag, so a finger on the
    // inner disc still turns the disc even when it lands on the arm.
    return (
      '<g id="fc-cursor-arm" transform="rotate(' + fmt(state.cursorAngle) + ')" pointer-events="none">' +
        '<path d="M -16,14 L 16,14 L 13,-156 Q 0,-164 -13,-156 Z" fill="rgba(255,255,255,0.22)" stroke="rgba(148,163,184,0.65)" stroke-width="1" pointer-events="none"/>' +
        '<line x1="0" y1="-22" x2="0" y2="-160" stroke="#dc2626" stroke-width="1.15" pointer-events="none"/>' +
        '<path class="fc-hit-disc" data-fc-action="cursor" d="M -15,-108 L 15,-108 L 13,-156 Q 0,-166 -13,-156 Z" fill="rgba(255,255,255,0.01)" pointer-events="all"/>' +
        '<circle class="fc-hit-disc" data-fc-action="cursor" cx="0" cy="-153" r="8" fill="rgba(234,179,8,0.9)" stroke="#713f12" stroke-width="0.8" pointer-events="all"/>' +
      '</g>'
    );
  }

  function buildCalcSideSVG() {
    return [
      sharedDefs(),
      buildCalcBackCardSVG(),

      // Deep aviation navy sculpted CRP-1 body with subtle gold/blue rim
      '<path d="' + BODY_PATH + '" fill="url(#fc-body-grad)" stroke="#3b5284" stroke-width="1.4" filter="url(#fc-body-shadow)"/>',

      // Four brushed gold slotted screws on the ears
      buildFourScrews(),

      // Arched gold title at top of navy body (neutral, no maker branding)
      '<text fill="#f5d061" font-size="16" font-weight="800" letter-spacing="1.8" text-anchor="middle">',
        '<textPath href="#fc-top-title-arc" startOffset="50%">CRP-1 COMPUTER</textPath>',
      '</text>',

      // Bottom °C / °F conversion scale
      buildTempConversionArc(),

      // High-contrast ivory outer fixed logarithmic scale ring
      '<circle cx="0" cy="0" r="163" fill="#faf8f2" stroke="#d4af37" stroke-width="1.2"/>',
      buildConversionMarks(),
      buildLogTicks(136, true),
      buildLogLabels(154.5, false),

      // Seam ring
      '<circle cx="0" cy="0" r="136" fill="none" stroke="#64748b" stroke-width="1.1"/>',

      // Rotatable inner disc
      '<g id="fc-calc-disc" class="fc-hit-disc" transform="rotate(' + fmt(state.discAngle) + ')">',
        '<circle cx="0" cy="0" r="135.4" fill="url(#fc-disc-grad)" filter="url(#fc-disc-shadow)"/>',
        buildLogTicks(135.4, false),
        buildRateIndex60(),
        buildLogLabels(120, true),
        (function () {
          // Small CAS label on the inner scale near 40, matching the real CRP-1.
          const a = C.valueToAngle(40) + 7.5;
          const [x, y] = polar(127.6, a);
          return '<text x="' + fmt(x) + '" y="' + fmt(y) + '" fill="#dc2626" font-size="6.2" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(x) + ' ' + fmt(y) + ')">CAS</text>';
        })(),
        buildYellowHoursBand(),
        buildCorrectionWindows(),
      '</g>',

      // Independently rotatable clear cursor arm with red hairline
      buildCursorArmSVG(),

      // Central gold pivot rivet (sits on top of cursor arm pivot)
      '<circle cx="0" cy="0" r="11.5" fill="url(#fc-rivet-grad)" stroke="#713f12" stroke-width="0.9" pointer-events="none"/>',
      '<circle cx="0" cy="0" r="4.8" fill="#1e293b" stroke="#fde68a" stroke-width="0.8" pointer-events="none"/>'
    ].join('');
  }

  /* ---------------- WIND SIDE SVG BUILDER ---------------- */

  function buildDenseBlackWindGrid(includeLabels) {
    const arcsBold = [];
    const arcsMed = [];
    const arcsFine = [];
    const driftBold = [];
    const driftFine = [];
    let labels = '';

    const maxAng = 42 * Math.PI / 180;

    for (let v = 30; v <= 230; v += 2) {
      const r = v * PX_PER_KT;
      const xL = -r * Math.sin(maxAng), yL = -r * Math.cos(maxAng);
      const xR =  r * Math.sin(maxAng), yR = -r * Math.cos(maxAng);
      const d = 'M' + fmt(xL) + ',' + fmt(yL) + 'A' + fmt(r) + ',' + fmt(r) + ' 0 0,1 ' + fmt(xR) + ',' + fmt(yR);
      if (v % 10 === 0) {
        arcsBold.push(d);
        if (includeLabels && v >= 40 && v <= 230) {
          const ly = -r;
          labels +=
            '<rect x="-12" y="' + fmt(ly - 5) + '" width="24" height="10" rx="2" fill="#faf8f2" fill-opacity="0.9"/>' +
            '<text x="0" y="' + fmt(ly) + '" fill="#0f172a" font-size="9.2" font-weight="800" text-anchor="middle" dominant-baseline="central">' + v + '</text>';
        }
      } else if (v % 5 === 0) {
        arcsMed.push(d);
      } else {
        arcsFine.push(d);
      }
    }

    const rMin = 30 * PX_PER_KT;
    const rMax = 232 * PX_PER_KT;
    for (let deg = -40; deg <= 40; deg += 2) {
      if (deg === 0) continue;
      const rad = deg * Math.PI / 180;
      const x1 = rMin * Math.sin(rad), y1 = -rMin * Math.cos(rad);
      const x2 = rMax * Math.sin(rad), y2 = -rMax * Math.cos(rad);
      const seg = 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (deg % 10 === 0) {
        driftBold.push(seg);
        if (includeLabels) {
          const absD = Math.abs(deg);
          for (const lv of [60, 100, 150, 200]) {
            const lr = (lv + 2.5) * PX_PER_KT;
            const lx = lr * Math.sin(rad), ly = -lr * Math.cos(rad);
            labels += '<text x="' + fmt(lx) + '" y="' + fmt(ly) + '" fill="#111827" font-size="7.5" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + deg + ' ' + fmt(lx) + ' ' + fmt(ly) + ')">' + absD + '</text>';
          }
        }
      } else {
        driftFine.push(seg);
      }
    }

    // Lower square grid uses the same knot scale as the speed arcs (PX_PER_KT).
    // Zero speed is the top of the squared pattern. That top is placed on the
    // lowest speed arc (30 kt) so the blank gap between the arcs and the square
    // grid is closed, as on the real CRP-1 card.
    const sqFine = [];
    const sqBold = [];
    const zeroY = C.SQUARE_ZERO_KT * PX_PER_KT;
    const sqMax = 190; // extend down so the card stays filled at the low end of travel
    const yStart = zeroY;
    const yEnd = zeroY + sqMax * PX_PER_KT;
    sqBold.push('M-132,' + fmt(yStart) + 'L132,' + fmt(yStart));
    for (let kt = 2; kt <= sqMax; kt += 2) {
      const y = zeroY + kt * PX_PER_KT;
      const target = (kt % 10 === 0) ? sqBold : sqFine;
      target.push('M-132,' + fmt(y) + 'L132,' + fmt(y));
    }
    for (let kt = -50; kt <= 50; kt += 2) {
      const x = kt * PX_PER_KT;
      if (Math.abs(x) > 132) continue;
      const target = (kt % 10 === 0) ? sqBold : sqFine;
      target.push('M' + fmt(x) + ',' + fmt(yStart) + 'L' + fmt(x) + ',' + fmt(yEnd));
    }
    if (includeLabels) {
      labels += '<text x="14" y="' + fmt(zeroY + 4.2 * PX_PER_KT) + '" fill="#0f172a" font-size="7" font-weight="800" text-anchor="middle" dominant-baseline="central">0</text>';
      for (let kt = 10; kt <= 180; kt += 10) {
        const y = zeroY + kt * PX_PER_KT;
        labels += '<rect x="-11" y="' + fmt(y - 4.6) + '" width="22" height="9.2" rx="2" fill="#faf8f2" fill-opacity="0.92"/>' +
          '<text x="0" y="' + fmt(y) + '" fill="#0f172a" font-size="8" font-weight="800" text-anchor="middle" dominant-baseline="central">' + kt + '</text>';
      }
      for (const kt of [-40, -30, -20, -10, 10, 20, 30, 40]) {
        const x = kt * PX_PER_KT;
        const y = zeroY + 6 * PX_PER_KT;
        labels += '<text x="' + fmt(x) + '" y="' + fmt(y) + '" fill="#0f172a" font-size="7" font-weight="800" text-anchor="middle" dominant-baseline="central">' + Math.abs(kt) + '</text>';
      }
    }

    return (
      '<path d="' + arcsFine.join('') + '" stroke="#4b5563" stroke-width="0.42" fill="none"/>' +
      '<path d="' + driftFine.join('') + '" stroke="#4b5563" stroke-width="0.42" fill="none"/>' +
      '<path d="' + arcsMed.join('') + '" stroke="#374151" stroke-width="0.65" fill="none"/>' +
      '<path d="' + driftBold.join('') + '" stroke="#111827" stroke-width="0.95" fill="none"/>' +
      '<path d="' + arcsBold.join('') + '" stroke="#0f172a" stroke-width="1.05" fill="none"/>' +
      '<rect x="-132" y="' + fmt(yStart) + '" width="264" height="' + fmt(yEnd - yStart) + '" fill="#faf8f2"/>' +
      '<path d="' + sqFine.join('') + '" stroke="#6b7280" stroke-width="0.4" fill="none"/>' +
      '<path d="' + sqBold.join('') + '" stroke="#1f2937" stroke-width="0.75" fill="none"/>' +
      '<line x1="0" y1="' + fmt(-rMax) + '" x2="0" y2="' + fmt(yEnd) + '" stroke="#000000" stroke-width="1.2"/>' +
      labels
    );
  }

  function buildCompassRoseMarks() {
    const major = [], med = [], minor = [];
    let labels = '';

    // Degree ticks on the OUTER edge of the rotating ring, meeting the fixed
    // INDEX and DRIFT PORT/STBD scale at r=166.5.
    for (let deg = 0; deg < 360; deg += 2) {
      const [x1, y1] = polar(166.5, deg);
      let len = 3.4, arr = minor;
      if (deg % 10 === 0) { len = 6.4; arr = major; }
      else if (deg % 5 === 0) { len = 4.8; arr = med; }
      const [x2, y2] = polar(166.5 - len, deg);
      arr.push('M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2));
    }

    for (let deg = 0; deg < 360; deg += 10) {
      const [tx, ty] = polar(154.2, deg);
      const txt = String(deg);
      const is30 = deg % 30 === 0;
      labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#0f172a" font-size="' + (is30 ? '8.4' : '7.5') + '" font-weight="' + (is30 ? '800' : '700') + '" text-anchor="middle" dominant-baseline="central" transform="rotate(' + deg + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + txt + '</text>';
    }

    const cardinals = [
      [0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'],
      [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']
    ];
    for (const [deg, name] of cardinals) {
      const [cx, cy] = polar(144.6, deg);
      const isMain = deg % 90 === 0;
      labels += '<text x="' + fmt(cx) + '" y="' + fmt(cy) + '" fill="' + (isMain ? '#b91c1c' : '#0f172a') + '" font-size="' + (isMain ? '9.2' : '7.2') + '" font-weight="900" text-anchor="middle" dominant-baseline="central" transform="rotate(' + deg + ' ' + fmt(cx) + ' ' + fmt(cy) + ')">' + name + '</text>';
    }

    return (
      '<path d="' + minor.join('') + '" stroke="#4b5563" stroke-width="0.55" fill="none"/>' +
      '<path d="' + med.join('') + '" stroke="#1f2937" stroke-width="0.85" fill="none"/>' +
      '<path d="' + major.join('') + '" stroke="#000000" stroke-width="1.2" fill="none"/>' +
      labels
    );
  }

  function buildFixedDriftScale() {
    const ticks = [];
    let labels = '';
    for (let d = -50; d <= 50; d += 2) {
      if (d === 0) continue;
      const [x1, y1] = polar(166.5, d);
      const len = (d % 10 === 0) ? 9 : ((d % 5 === 0) ? 6.5 : 4);
      const [x2, y2] = polar(166.5 + len, d);
      ticks.push('M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2));
      if (d % 10 === 0) {
        const [tx, ty] = polar(183, d);
        labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#e2e8f0" font-size="8" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(' + d + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + Math.abs(d) + '</text>';
      }
    }
    const [lx, ly] = polar(193.5, -42);
    const [rx, ry] = polar(193.5, 42);
    labels += '<text x="' + fmt(lx) + '" y="' + fmt(ly) + '" fill="#60a5fa" font-size="7.2" font-weight="800" letter-spacing="0.4" text-anchor="middle" dominant-baseline="central" transform="rotate(-42 ' + fmt(lx) + ' ' + fmt(ly) + ')">DRIFT PORT</text>';
    labels += '<text x="' + fmt(rx) + '" y="' + fmt(ry) + '" fill="#60a5fa" font-size="7.2" font-weight="800" letter-spacing="0.4" text-anchor="middle" dominant-baseline="central" transform="rotate(42 ' + fmt(rx) + ' ' + fmt(ry) + ')">DRIFT STBD</text>';

    return (
      '<path d="' + ticks.join('') + '" stroke="#94a3b8" stroke-width="0.85" fill="none"/>' +
      labels +
      '<polygon points="0,-167 -6,-178 6,-178" fill="#f5d061" stroke="#785a18" stroke-width="0.6"/>' +
      '<text x="0" y="-187.5" fill="#f5d061" font-size="8.6" font-weight="900" letter-spacing="0.9" text-anchor="middle">INDEX</text>'
    );
  }

  function buildMarkSVG() {
    if (!state.mark) return '';
    const mx = fmt(state.mark.xKt * PX_PER_KT);
    const my = fmt(state.mark.yKt * PX_PER_KT);
    return (
      '<g id="fc-wind-mark" transform="translate(' + mx + ',' + my + ')">' +
        '<circle cx="0" cy="0" r="8.5" fill="rgba(220,38,38,0.18)" stroke="#dc2626" stroke-width="1.8"/>' +
        '<line x1="-5" y1="0" x2="5" y2="0" stroke="#991b1b" stroke-width="1.5"/>' +
        '<line x1="0" y1="-5" x2="0" y2="5" stroke="#991b1b" stroke-width="1.5"/>' +
        '<circle cx="0" cy="0" r="2.4" fill="#dc2626"/>' +
      '</g>'
    );
  }

  function buildWindSideSVG() {
    const ty = fmt(state.windGridKt * PX_PER_KT);
    const rot = fmt(-state.compassHeading);
    const cardShift = fmt(Math.max(-38, Math.min(38, (state.windGridKt - C.WIND_DEFAULT_KT) * 0.7)));
    const gridHtml = buildDenseBlackWindGrid(true);

    return [
      sharedDefs(),

      // Protruding white sliding wind-grid card behind the navy body
      '<g id="fc-wind-card" class="fc-hit-slide" data-fc-action="slide" filter="url(#fc-card-shadow)" transform="translate(0,' + cardShift + ')">',
        '<rect x="-132" y="-264" width="264" height="528" rx="12" fill="url(#fc-card-grad)" stroke="#94a3b8" stroke-width="1.1"/>',
        '<g clip-path="url(#fc-card-slide-clip)">',
          '<g id="fc-wind-grid-outer" transform="translate(0,' + fmt(state.windGridKt * PX_PER_KT - Number(cardShift)) + ')">',
            gridHtml,
          '</g>',
        '</g>',
        '<text x="114" y="-248" fill="#374151" font-size="9.5" font-weight="800">L</text>',
      '</g>',

      // Deep aviation navy sculpted CRP-1 body
      '<path d="' + BODY_PATH + '" fill="url(#fc-body-grad)" stroke="#3b5284" stroke-width="1.4" filter="url(#fc-body-shadow)"/>',

      // Four brushed gold slotted screws
      buildFourScrews(),

      // Fixed top gold INDEX & DRIFT PORT / DRIFT STBD scale
      buildFixedDriftScale(),

      // Neutral arched gold/slate label on bottom navy rim
      '<text fill="#f5d061" font-size="9.8" font-weight="800" letter-spacing="1.4" text-anchor="middle">',
        '<textPath href="#fc-bot-title-arc" startOffset="50%">FLIGHT COMPUTER</textPath>',
      '</text>',
      '<text fill="#94a3b8" font-size="6.6" font-weight="700" letter-spacing="1.1" text-anchor="middle">',
        '<textPath href="#fc-bot-sub-arc" startOffset="50%">UK NAVIGATION</textPath>',
      '</text>',

      // Sliding dense black wind grid clipped inside circular window
      '<g clip-path="url(#fc-wind-clip)">',
        '<rect x="-140" y="-140" width="280" height="280" fill="#faf8f2"/>',
        '<g id="fc-wind-grid" transform="translate(0,' + ty + ')">',
          gridHtml,
        '</g>',
      '</g>',

      // Rotating Compass Rose Disc + clear plotting surface + wind mark
      '<g id="fc-compass-disc" transform="rotate(' + rot + ')">',
        '<path class="fc-hit-disc" data-fc-action="compass" d="M0,-166.5 A166.5,166.5 0 1,0 0,166.5 A166.5,166.5 0 1,0 0,-166.5 Z M0,-136.5 A136.5,136.5 0 1,1 0,136.5 A136.5,136.5 0 1,1 0,-136.5 Z" fill="#f7f5ee" fill-rule="evenodd" stroke="#d4af37" stroke-width="1.1"/>',
        buildCompassRoseMarks(),
        '<circle cx="0" cy="0" r="136.5" fill="url(#fc-clear-sheen)" stroke="#64748b" stroke-width="0.9" class="fc-hit-plot" data-fc-action="plot"/>',
        '<g id="fc-wind-mark-layer" pointer-events="none">' + buildMarkSVG() + '</g>',
      '</g>',

      // Authentic blue central grommet circle
      '<circle cx="0" cy="0" r="5.5" fill="rgba(255,255,255,0.7)" stroke="#1d4ed8" stroke-width="1.8" pointer-events="none"/>',
      '<circle cx="0" cy="0" r="1.5" fill="#1d4ed8" pointer-events="none"/>'
    ].join('');
  }

  /* ---------------- RENDER & VIEWBOX ---------------- */

  function computeViewBox() {
    const w = VB_W / state.zoom;
    const h = VB_H / state.zoom;
    const maxPanX = Math.max(0, (VB_W - w) / 2);
    const maxPanY = Math.max(0, (VB_H - h) / 2);
    state.panX = Math.max(-maxPanX, Math.min(maxPanX, state.panX));
    state.panY = Math.max(-maxPanY, Math.min(maxPanY, state.panY));
    const minX = state.panX - w / 2;
    const minY = state.panY - h / 2;
    return fmt(minX) + ' ' + fmt(minY) + ' ' + fmt(w) + ' ' + fmt(h);
  }

  function render() {
    const isCalc = state.side === 'calc';
    return [
      '<div class="fc-wrap" id="fc-widget">',
        '<div class="fc-toolbar">',
          '<div class="fc-seg" role="tablist" aria-label="Flight computer side">',
            '<button type="button" role="tab" class="fc-seg-btn ' + (!isCalc ? 'active' : '') + '" id="fc-side-wind" aria-selected="' + (!isCalc) + '">Wind side</button>',
            '<button type="button" role="tab" class="fc-seg-btn ' + (isCalc ? 'active' : '') + '" id="fc-side-calc" aria-selected="' + isCalc + '">Calculator side</button>',
          '</div>',
        '</div>',
        '<div class="fc-stage" id="fc-stage">',
          '<svg class="fc-svg" id="fc-svg" viewBox="' + computeViewBox() + '" role="img" aria-label="' + (isCalc ? 'Interactive CRP-1 flight computer calculator side' : 'Interactive CRP-1 flight computer wind side') + '">',
            (isCalc ? buildCalcSideSVG() : buildWindSideSVG()),
          '</svg>',
        '</div>',
        '<div class="fc-controls">',
          '<div class="fc-ctrl-group">',
            '<button type="button" class="fc-btn fc-btn-zoom" id="fc-zoom-out" aria-label="Zoom out"' + (state.zoom <= ZOOM_STEPS[0] ? ' disabled' : '') + '>−</button>',
            '<button type="button" class="fc-btn fc-btn-zoom-pct" id="fc-zoom-reset" aria-label="Reset zoom">' + Math.round(state.zoom * 100) + '%</button>',
            '<button type="button" class="fc-btn fc-btn-zoom" id="fc-zoom-in" aria-label="Zoom in"' + (state.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] ? ' disabled' : '') + '>+</button>',
            '<button type="button" class="fc-btn ' + (state.panMode ? 'fc-btn-active' : '') + '" id="fc-pan-toggle"' + (state.zoom <= 1 ? ' hidden' : '') + '>Pan</button>',
          '</div>',
          '<div class="fc-ctrl-group">',
            '<button type="button" class="fc-btn fc-btn-danger" id="fc-clear-mark"' + (isCalc ? ' hidden' : '') + (!state.mark ? ' disabled' : '') + '>Clear mark</button>',
            '<button type="button" class="fc-btn" id="fc-reset">Reset</button>',
          '</div>',
        '</div>',
        '<p class="fc-hint" id="fc-hint">' + (isCalc
          ? 'Turn the inner disc, swing the red-line cursor arm, or slide the grid card.'
          : 'Turn the compass ring, slide the grid card up/down, and tap inside to mark wind.') + '</p>',
      '</div>'
    ].join('');
  }

  /* ---------------- SVG POINTER HELPERS ---------------- */

  function clientToSvg(svg, clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function svgAngleFromCenter(x, y) {
    return C.normDeg(Math.atan2(y, x) * 180 / Math.PI + 90);
  }

  function syncVisuals() {
    if (!mountedEl) return;
    const svg = mountedEl.querySelector('#fc-svg');
    if (svg) svg.setAttribute('viewBox', computeViewBox());

    if (state.side === 'calc') {
      const disc = mountedEl.querySelector('#fc-calc-disc');
      if (disc) disc.setAttribute('transform', 'rotate(' + fmt(state.discAngle) + ')');
      // Keep stationary Pressure Altitude plate fixed to the body while inner disc rotates over it
      const fixedAlt = mountedEl.querySelector('#fc-tas-fixed-alt');
      if (fixedAlt) fixedAlt.setAttribute('transform', 'rotate(' + fmt(-state.discAngle) + ')');
      const fixedAltWin = mountedEl.querySelector('#fc-alt-fixed');
      if (fixedAltWin) fixedAltWin.setAttribute('transform', 'rotate(' + fmt(-state.discAngle) + ')');
      const fixedDa = mountedEl.querySelector('#fc-da-fixed');
      if (fixedDa) fixedDa.setAttribute('transform', 'rotate(' + fmt(-state.discAngle) + ')');
      const cursor = mountedEl.querySelector('#fc-cursor-arm');
      if (cursor) cursor.setAttribute('transform', 'rotate(' + fmt(state.cursorAngle) + ')');
      const backCard = mountedEl.querySelector('#fc-calc-back-card');
      if (backCard) {
        const clampedOff = Math.max(-36, Math.min(36, (state.windGridKt - C.WIND_DEFAULT_KT) * 1.1));
        backCard.setAttribute('transform', 'translate(0,' + fmt(clampedOff) + ')');
      }
    } else {
      const ty = state.windGridKt * PX_PER_KT;
      const cardShift = Math.max(-38, Math.min(38, (state.windGridKt - C.WIND_DEFAULT_KT) * 0.7));
      const grid = mountedEl.querySelector('#fc-wind-grid');
      if (grid) grid.setAttribute('transform', 'translate(0,' + fmt(ty) + ')');
      const card = mountedEl.querySelector('#fc-wind-card');
      if (card) card.setAttribute('transform', 'translate(0,' + fmt(cardShift) + ')');
      const outerGrid = mountedEl.querySelector('#fc-wind-grid-outer');
      if (outerGrid) outerGrid.setAttribute('transform', 'translate(0,' + fmt(ty - cardShift) + ')');
      const compass = mountedEl.querySelector('#fc-compass-disc');
      if (compass) compass.setAttribute('transform', 'rotate(' + fmt(-state.compassHeading) + ')');
      const markLayer = mountedEl.querySelector('#fc-wind-mark-layer');
      if (markLayer) markLayer.innerHTML = buildMarkSVG();
      const clr = mountedEl.querySelector('#fc-clear-mark');
      if (clr) clr.disabled = !state.mark;
    }

    const zOut = mountedEl.querySelector('#fc-zoom-out');
    const zIn = mountedEl.querySelector('#fc-zoom-in');
    const zPct = mountedEl.querySelector('#fc-zoom-reset');
    const panBtn = mountedEl.querySelector('#fc-pan-toggle');
    if (zOut) zOut.disabled = state.zoom <= ZOOM_STEPS[0] + 0.01;
    if (zIn) zIn.disabled = state.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.01;
    if (zPct) zPct.textContent = Math.round(state.zoom * 100) + '%';
    if (panBtn) {
      panBtn.hidden = state.zoom <= 1.01;
      panBtn.classList.toggle('fc-btn-active', state.panMode && state.zoom > 1.01);
    }
  }

  function rebuildSide() {
    if (!mountedEl) return;
    const svg = mountedEl.querySelector('#fc-svg');
    if (svg) {
      svg.setAttribute('viewBox', computeViewBox());
      svg.setAttribute('aria-label', state.side === 'calc'
        ? 'Interactive CRP-1 flight computer calculator side'
        : 'Interactive CRP-1 flight computer wind side');
      svg.innerHTML = state.side === 'calc' ? buildCalcSideSVG() : buildWindSideSVG();
    }
    const bCalc = mountedEl.querySelector('#fc-side-calc');
    const bWind = mountedEl.querySelector('#fc-side-wind');
    if (bCalc) { bCalc.classList.toggle('active', state.side === 'calc'); bCalc.setAttribute('aria-selected', String(state.side === 'calc')); }
    if (bWind) { bWind.classList.toggle('active', state.side === 'wind'); bWind.setAttribute('aria-selected', String(state.side === 'wind')); }
    const clr = mountedEl.querySelector('#fc-clear-mark');
    if (clr) { clr.hidden = state.side !== 'wind'; clr.disabled = !state.mark; }
    const hint = mountedEl.querySelector('#fc-hint');
    if (hint) {
      hint.textContent = state.side === 'calc'
        ? 'Turn the inner disc, swing the red-line cursor arm, or slide the grid card.'
        : 'Turn the compass ring, slide the grid card up/down, and tap inside to mark wind.';
    }
    syncVisuals();
  }

  /* ---------------- INTERACTION BINDING ---------------- */

  function mount(containerEl) {
    mountedEl = containerEl || document.getElementById('fc-widget');
    if (!mountedEl) return;

    const stage = mountedEl.querySelector('#fc-stage');
    const svg = mountedEl.querySelector('#fc-svg');

    const bCalc = mountedEl.querySelector('#fc-side-calc');
    const bWind = mountedEl.querySelector('#fc-side-wind');
    if (bCalc) bCalc.addEventListener('click', () => setSide('calc'));
    if (bWind) bWind.addEventListener('click', () => setSide('wind'));

    const zOut = mountedEl.querySelector('#fc-zoom-out');
    const zIn = mountedEl.querySelector('#fc-zoom-in');
    const zReset = mountedEl.querySelector('#fc-zoom-reset');
    const panBtn = mountedEl.querySelector('#fc-pan-toggle');

    function applyZoom(newZoom) {
      const prevZoom = state.zoom;
      state.zoom = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], newZoom));
      if (state.zoom <= 1.01) {
        state.zoom = 1;
        state.panX = 0;
        state.panY = 0;
        state.panMode = false;
      } else if (prevZoom <= 1.01 && state.side === 'calc') {
        state.panX = 0;
        state.panY = -70;
      }
      syncVisuals();
      notify();
    }

    if (zIn) zIn.addEventListener('click', () => {
      const next = ZOOM_STEPS.find(z => z > state.zoom + 0.05) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
      applyZoom(next);
    });
    if (zOut) zOut.addEventListener('click', () => {
      const prev = [...ZOOM_STEPS].reverse().find(z => z < state.zoom - 0.05) || ZOOM_STEPS[0];
      applyZoom(prev);
    });
    if (zReset) zReset.addEventListener('click', () => applyZoom(1));
    if (panBtn) panBtn.addEventListener('click', () => {
      state.panMode = !state.panMode;
      syncVisuals();
    });

    const clrBtn = mountedEl.querySelector('#fc-clear-mark');
    if (clrBtn) clrBtn.addEventListener('click', () => clearMark());
    const resetBtn = mountedEl.querySelector('#fc-reset');
    if (resetBtn) resetBtn.addEventListener('click', () => reset());

    const activePointers = new Map();
    let drag = null;
    let pinch = null;

    function startPinch() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return;
      drag = null;
      const dx = pts[1].clientX - pts[0].clientX;
      const dy = pts[1].clientY - pts[0].clientY;
      pinch = {
        dist: Math.hypot(dx, dy) || 1,
        midX: (pts[0].clientX + pts[1].clientX) / 2,
        midY: (pts[0].clientY + pts[1].clientY) / 2,
        startZoom: state.zoom,
        startPanX: state.panX,
        startPanY: state.panY
      };
    }

    svg.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      e.preventDefault();
      try { svg.setPointerCapture(e.pointerId); } catch (_) {}
      activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

      if (activePointers.size >= 2) {
        startPinch();
        return;
      }

      const p = clientToSvg(svg, e.clientX, e.clientY);
      const r = Math.hypot(p.x, p.y);
      const targetAction = e.target && e.target.closest ? (e.target.closest('[data-fc-action]')?.getAttribute('data-fc-action') || null) : null;

      if (state.panMode && state.zoom > 1.01) {
        drag = {
          mode: 'pan',
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: state.panX,
          startPanY: state.panY
        };
        stage.classList.add('fc-dragging');
        return;
      }

      if (targetAction === 'slide') {
        drag = {
          mode: 'wind-slide',
          pointerId: e.pointerId,
          startSvgY: p.y,
          startGridKt: state.windGridKt
        };
        stage.classList.add('fc-dragging');
        return;
      }

      if (state.side === 'calc') {
        if (targetAction === 'cursor') {
          drag = {
            mode: 'calc-cursor',
            pointerId: e.pointerId,
            lastAngle: svgAngleFromCenter(p.x, p.y)
          };
        } else {
          drag = {
            mode: 'calc-disc',
            pointerId: e.pointerId,
            lastAngle: svgAngleFromCenter(p.x, p.y)
          };
        }
        stage.classList.add('fc-dragging');
        return;
      }

      if (targetAction === 'compass' || (r >= 136.5 && r <= 168)) {
        drag = {
          mode: 'wind-compass',
          pointerId: e.pointerId,
          lastAngle: svgAngleFromCenter(p.x, p.y)
        };
        stage.classList.add('fc-dragging');
      } else if (targetAction === 'plot' || r < 136.5) {
        drag = {
          mode: 'wind-plot-or-slide',
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startSvgX: p.x,
          startSvgY: p.y,
          startGridKt: state.windGridKt,
          moved: false
        };
        stage.classList.add('fc-dragging');
      }
    });

    svg.addEventListener('pointermove', (e) => {
      if (!activePointers.has(e.pointerId)) return;
      e.preventDefault();
      activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

      if (pinch && activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY) || 1;
        const midX = (pts[0].clientX + pts[1].clientX) / 2;
        const midY = (pts[0].clientY + pts[1].clientY) / 2;
        const nextZoom = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], pinch.startZoom * (dist / pinch.dist)));
        state.zoom = nextZoom;
        const rect = svg.getBoundingClientRect();
        const svgPerPx = (VB_W / state.zoom) / (rect.width || 360);
        state.panX = pinch.startPanX - (midX - pinch.midX) * svgPerPx;
        state.panY = pinch.startPanY - (midY - pinch.midY) * svgPerPx;
        if (state.zoom <= 1.01) { state.zoom = 1; state.panX = 0; state.panY = 0; state.panMode = false; }
        syncVisuals();
        return;
      }

      if (!drag || drag.pointerId !== e.pointerId) return;
      const p = clientToSvg(svg, e.clientX, e.clientY);

      if (drag.mode === 'pan') {
        const rect = svg.getBoundingClientRect();
        const svgPerPx = (VB_W / state.zoom) / (rect.width || 360);
        state.panX = drag.startPanX - (e.clientX - drag.startClientX) * svgPerPx;
        state.panY = drag.startPanY - (e.clientY - drag.startClientY) * svgPerPx;
        syncVisuals();
        return;
      }

      if (drag.mode === 'calc-disc') {
        const a = svgAngleFromCenter(p.x, p.y);
        const da = C.angleDelta(drag.lastAngle, a);
        drag.lastAngle = a;
        state.discAngle = C.normDeg(state.discAngle + da);
        syncVisuals();
        notify();
        return;
      }

      if (drag.mode === 'calc-cursor') {
        const a = svgAngleFromCenter(p.x, p.y);
        const da = C.angleDelta(drag.lastAngle, a);
        drag.lastAngle = a;
        state.cursorAngle = C.normDeg(state.cursorAngle + da);
        syncVisuals();
        notify();
        return;
      }

      if (drag.mode === 'wind-compass') {
        const a = svgAngleFromCenter(p.x, p.y);
        const da = C.angleDelta(drag.lastAngle, a);
        drag.lastAngle = a;
        state.compassHeading = C.normDeg(state.compassHeading - da);
        syncVisuals();
        notify();
        return;
      }

      if (drag.mode === 'wind-slide') {
        const dy = p.y - drag.startSvgY;
        state.windGridKt = C.clampWindGridKt(drag.startGridKt + dy / PX_PER_KT);
        syncVisuals();
        notify();
        return;
      }

      if (drag.mode === 'wind-plot-or-slide') {
        const distPx = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
        if (!drag.moved && distPx >= 7) {
          drag.moved = true;
        }
        if (drag.moved) {
          const dy = p.y - drag.startSvgY;
          state.windGridKt = C.clampWindGridKt(drag.startGridKt + dy / PX_PER_KT);
          syncVisuals();
          notify();
        }
      }
    });

    function endPointer(e) {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);

      if (pinch && activePointers.size < 2) {
        pinch = null;
        notify();
      }

      if (drag && drag.pointerId === e.pointerId) {
        if (drag.mode === 'wind-plot-or-slide' && !drag.moved) {
          const sx = drag.startSvgX / PX_PER_KT;
          const sy = drag.startSvgY / PX_PER_KT;
          if (Math.hypot(sx, sy) <= C.WIND_MAX_MARK_KT) {
            state.mark = C.screenKtToDiscKt(sx, sy, state.compassHeading);
            syncVisuals();
            notify();
          }
        }
        drag = null;
        stage.classList.remove('fc-dragging');
      }
    }

    svg.addEventListener('pointerup', endPointer);
    svg.addEventListener('pointercancel', endPointer);
  }

  /* ---------------- PUBLIC API ---------------- */

  function setSide(side) {
    const next = side === 'wind' ? 'wind' : 'calc';
    if (state.side === next && mountedEl) return;
    state.side = next;
    state.panX = 0;
    state.panY = 0;
    state.panMode = false;
    rebuildSide();
    notify();
  }

  function clearMark() {
    state.mark = null;
    syncVisuals();
    notify();
  }

  function reset() {
    state.discAngle = 0;
    state.cursorAngle = DEFAULT_CURSOR_ANGLE;
    state.windGridKt = C ? C.WIND_DEFAULT_KT : 90;
    state.compassHeading = 0;
    state.mark = null;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    state.panMode = false;
    syncVisuals();
    notify();
  }

  function setState(partial) {
    if (!partial || typeof partial !== 'object') return;
    let sideChanged = false;
    if (partial.side === 'calc' || partial.side === 'wind') {
      sideChanged = partial.side !== state.side;
      state.side = partial.side;
    }
    if (typeof partial.discAngle === 'number') state.discAngle = C.normDeg(partial.discAngle);
    if (typeof partial.cursorAngle === 'number') state.cursorAngle = C.normDeg(partial.cursorAngle);
    if (typeof partial.windGridKt === 'number') state.windGridKt = C.clampWindGridKt(partial.windGridKt);
    if (typeof partial.compassHeading === 'number') state.compassHeading = C.normDeg(partial.compassHeading);
    if (partial.mark === null) state.mark = null;
    else if (partial.mark && typeof partial.mark.xKt === 'number' && typeof partial.mark.yKt === 'number') {
      state.mark = { xKt: partial.mark.xKt, yKt: partial.mark.yKt };
    }
    if (typeof partial.zoom === 'number') {
      state.zoom = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], partial.zoom));
      if (state.zoom <= 1.01) { state.zoom = 1; state.panX = 0; state.panY = 0; state.panMode = false; }
    }
    if (sideChanged) rebuildSide();
    else syncVisuals();
    notify();
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  window.FlightComputer = {
    render,
    mount,
    getState,
    setState,
    setSide,
    clearMark,
    reset,
    onChange
  };
})();
