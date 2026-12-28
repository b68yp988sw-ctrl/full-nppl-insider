/* Hands-on UK CRP-1 style circular flight computer — interactive SVG & touch UI.
 * Exposes window.FlightComputer with render(), mount(), getState(), setState(),
 * setSide(), clearMark(), reset(), and onChange() so future guides/linked readouts
 * can attach cleanly.
 */
(function () {
  'use strict';

  const C = window.FlightComputerCore;
  const BASE_SIZE = 460;
  const PX_PER_KT = 2.8;
  const ZOOM_STEPS = [1, 1.4, 1.85, 2.3];

  const state = {
    side: 'calc',
    discAngle: 0,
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
      if (i % 10 === 0) pushTick(v, 16, major);
      else if (i % 5 === 0) pushTick(v, 11.5, med);
      else pushTick(v, 7.5, minor);
    }
    for (let i = 100; i < 250; i++) {
      const v = i * 0.2;
      if (i % 25 === 0) pushTick(v, 16, major);
      else if (i % 5 === 0) pushTick(v, 11.5, med);
      else pushTick(v, 7.5, minor);
    }
    for (let i = 100; i < 200; i++) {
      const v = i * 0.5;
      if (i % 10 === 0) pushTick(v, 16, major);
      else if (i % 2 === 0) pushTick(v, 11, med);
      else pushTick(v, 7, minor);
    }

    return (
      '<path d="' + minor.join('') + '" stroke="#475569" stroke-width="0.7" fill="none"/>' +
      '<path d="' + med.join('') + '" stroke="#1e293b" stroke-width="1.05" fill="none"/>' +
      '<path d="' + major.join('') + '" stroke="#0f172a" stroke-width="1.55" fill="none"/>'
    );
  }

  function buildLogLabels(rText, isInner) {
    const nums = [
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
      20, 22, 24, 25, 26, 28,
      30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95
    ];
    const smallSet = new Set([22, 24, 26, 28]);
    let out = '';
    for (const v of nums) {
      const a = C.valueToAngle(v);
      const [x, y] = polar(rText, a);
      const is60 = isInner && v === 60;
      const is10 = v === 10;
      const isSmall = smallSet.has(v);
      const fs = is10 ? 13.5 : (is60 ? 13.5 : (isSmall ? 8.2 : 11.2));
      const fill = is60 ? '#dc2626' : (is10 ? '#0f172a' : '#162032');
      const fw = (is10 || is60 || v % 10 === 0) ? '700' : '600';
      out += '<text x="' + fmt(x) + '" y="' + fmt(y) + '" fill="' + fill + '" font-size="' + fs + '" font-weight="' + fw + '" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(x) + ' ' + fmt(y) + ')">' + v + '</text>';
    }
    return out;
  }

  function buildConversionMarks() {
    const marks = [
      { label: 'L·LB', value: C.CONVERSIONS.LITRES.value,  color: '#0f766e' },
      { label: 'KM',   value: C.CONVERSIONS.KM.value,      color: '#1d4ed8' },
      { label: 'IMP',  value: C.CONVERSIONS.IMP_GAL.value, color: '#0f766e' },
      { label: 'US',   value: C.CONVERSIONS.US_GAL.value,  color: '#0f766e' },
      { label: 'KG',   value: C.CONVERSIONS.KG.value,      color: '#b45309' },
      { label: 'NM',   value: C.CONVERSIONS.NM.value,      color: '#1d4ed8' },
      { label: 'SM',   value: C.CONVERSIONS.SM.value,      color: '#1d4ed8' }
    ];
    let out = '';
    for (const m of marks) {
      const a = C.valueToAngle(m.value);
      const [tx, ty] = polar(192.5, a);
      const [lx, ly] = polar(200.5, a - 1.5);
      const [rx, ry] = polar(200.5, a + 1.5);
      const [bx, by] = polar(209.5, a);
      out += '<polygon points="' + fmt(tx) + ',' + fmt(ty) + ' ' + fmt(lx) + ',' + fmt(ly) + ' ' + fmt(rx) + ',' + fmt(ry) + '" fill="' + m.color + '"/>';
      out += '<text x="' + fmt(bx) + '" y="' + fmt(by) + '" fill="' + m.color + '" font-size="9.5" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(bx) + ' ' + fmt(by) + ')">' + m.label + '</text>';
    }
    return out;
  }

  function buildHoursScale() {
    let ticks = '';
    let labels = '';
    for (const h of C.HOURS_SCALE) {
      const a = C.valueToAngle(h.minutes);
      const [x1, y1] = polar(108, a);
      const [x2, y2] = polar(102, a);
      ticks += 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      const [tx, ty] = polar(92.5, a);
      labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#1d4ed8" font-size="8.6" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + h.label + '</text>';
    }
    return (
      '<circle cx="0" cy="0" r="108" fill="none" stroke="rgba(29,78,216,0.28)" stroke-width="0.9"/>' +
      '<path d="' + ticks + '" stroke="#1d4ed8" stroke-width="1.2" fill="none"/>' +
      labels
    );
  }

  function buildRateIndex60() {
    const a = C.valueToAngle(60);
    const [tipX, tipY] = polar(151.2, a);
    const [lX, lY] = polar(135.5, a - 2.6);
    const [rX, rY] = polar(135.5, a + 2.6);
    const [lblX, lblY] = polar(114.5, a);
    return (
      '<polygon points="' + fmt(tipX) + ',' + fmt(tipY) + ' ' + fmt(lX) + ',' + fmt(lY) + ' ' + fmt(rX) + ',' + fmt(rY) + '" fill="#dc2626"/>' +
      '<text x="' + fmt(lblX) + '" y="' + fmt(lblY) + '" fill="#dc2626" font-size="7.2" font-weight="800" letter-spacing="0.4" text-anchor="middle" dominant-baseline="central" transform="rotate(' + fmt(a) + ' ' + fmt(lblX) + ' ' + fmt(lblY) + ')">RATE</text>'
    );
  }

  function buildCalcSideSVG() {
    return [
      '<defs>',
        '<radialGradient id="fc-outer-grad" cx="45%" cy="35%" r="65%">',
          '<stop offset="0%" stop-color="#f8f5ec"/>',
          '<stop offset="85%" stop-color="#ede8d8"/>',
          '<stop offset="100%" stop-color="#d8d0bc"/>',
        '</radialGradient>',
        '<radialGradient id="fc-inner-grad" cx="45%" cy="35%" r="65%">',
          '<stop offset="0%" stop-color="#fffef9"/>',
          '<stop offset="82%" stop-color="#f5f1e4"/>',
          '<stop offset="100%" stop-color="#e5decb"/>',
        '</radialGradient>',
        '<radialGradient id="fc-rivet" cx="35%" cy="35%" r="65%">',
          '<stop offset="0%" stop-color="#f1f5f9"/>',
          '<stop offset="55%" stop-color="#94a3b8"/>',
          '<stop offset="100%" stop-color="#334155"/>',
        '</radialGradient>',
        '<filter id="fc-disc-shadow" x="-10%" y="-10%" width="120%" height="120%">',
          '<feDropShadow dx="0" dy="1.5" stdDeviation="2.5" flood-color="#0f172a" flood-opacity="0.32"/>',
        '</filter>',
      '</defs>',
      '<circle cx="0" cy="0" r="224" fill="#94a3b8" stroke="#475569" stroke-width="1.5"/>',
      '<circle cx="0" cy="0" r="220" fill="url(#fc-outer-grad)" stroke="#cbd5e1" stroke-width="1"/>',
      '<circle cx="0" cy="0" r="192" fill="none" stroke="rgba(15,23,42,0.12)" stroke-width="0.8"/>',
      buildConversionMarks(),
      buildLogTicks(152, true),
      buildLogLabels(180, false),
      '<circle cx="0" cy="0" r="152" fill="none" stroke="#64748b" stroke-width="1.2"/>',
      '<g id="fc-calc-disc" class="fc-hit-disc" transform="rotate(' + fmt(state.discAngle) + ')">',
        '<circle cx="0" cy="0" r="151.3" fill="url(#fc-inner-grad)" filter="url(#fc-disc-shadow)"/>',
        buildLogTicks(151.3, false),
        buildRateIndex60(),
        buildLogLabels(125.5, true),
        buildHoursScale(),
        '<circle cx="0" cy="0" r="78" fill="#f1ece0" stroke="#cbd5e1" stroke-width="1"/>',
        '<circle cx="0" cy="0" r="71" fill="none" stroke="rgba(15,23,42,0.14)" stroke-width="2.2" stroke-dasharray="2.5 4"/>',
        '<text x="0" y="-36" fill="#0f172a" font-size="9.5" font-weight="800" letter-spacing="1.2" text-anchor="middle">FLIGHT COMPUTER</text>',
        '<text x="0" y="-23" fill="#475569" font-size="7.6" font-weight="600" letter-spacing="0.6" text-anchor="middle">OUTER: DIST · FUEL · UNIT</text>',
        '<text x="0" y="25" fill="#1d4ed8" font-size="7.6" font-weight="700" letter-spacing="0.5" text-anchor="middle">INNER: MINUTES / HRS:MIN</text>',
        '<text x="0" y="38" fill="#dc2626" font-size="7.6" font-weight="700" letter-spacing="0.5" text-anchor="middle">60▲ = SPEED / BURN RATE</text>',
        '<circle cx="0" cy="0" r="11" fill="url(#fc-rivet)" stroke="#334155" stroke-width="1"/>',
        '<circle cx="0" cy="0" r="4.5" fill="#e2e8f0" stroke="#475569" stroke-width="0.8"/>',
      '</g>'
    ].join('');
  }

  /* ---------------- WIND SIDE SVG BUILDER ---------------- */

  function buildWindGridPaths() {
    const arcsMajor = [];
    const arcsMinor = [];
    const centreTicks = [];
    let labels = '';
    const maxAngleRad = 38 * Math.PI / 180;

    for (let v = 30; v <= 180; v += 5) {
      const r = v * PX_PER_KT;
      const xL = -r * Math.sin(maxAngleRad);
      const yL = -r * Math.cos(maxAngleRad);
      const xR = r * Math.sin(maxAngleRad);
      const yR = -r * Math.cos(maxAngleRad);
      const d = 'M' + fmt(xL) + ',' + fmt(yL) + 'A' + fmt(r) + ',' + fmt(r) + ' 0 0,1 ' + fmt(xR) + ',' + fmt(yR);
      if (v % 10 === 0) {
        arcsMajor.push(d);
        if (v >= C.WIND_MIN_KT && v <= C.WIND_MAX_KT) {
          const ly = -r;
          labels +=
            '<rect x="-15" y="' + fmt(ly - 6.5) + '" width="30" height="13" rx="3" fill="#f7f5ee" fill-opacity="0.9"/>' +
            '<text x="0" y="' + fmt(ly) + '" fill="#1e3a8a" font-size="10.5" font-weight="800" text-anchor="middle" dominant-baseline="central">' + v + '</text>';
        }
      } else {
        arcsMinor.push(d);
      }
    }

    for (let v = 30; v <= 180; v += 2) {
      if (v % 5 === 0) continue;
      const y = -v * PX_PER_KT;
      centreTicks.push('M-4.5,' + fmt(y) + 'L4.5,' + fmt(y));
    }

    const driftSolid = [];
    const driftDash = [];
    const rMin = 30 * PX_PER_KT;
    const rMax = 180 * PX_PER_KT;

    for (let deg = -35; deg <= 35; deg += 5) {
      if (deg === 0) continue;
      const rad = deg * Math.PI / 180;
      const x1 = rMin * Math.sin(rad), y1 = -rMin * Math.cos(rad);
      const x2 = rMax * Math.sin(rad), y2 = -rMax * Math.cos(rad);
      const seg = 'M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2);
      if (deg % 10 === 0) driftSolid.push(seg);
      else driftDash.push(seg);

      if (deg % 10 === 0) {
        const absDeg = Math.abs(deg);
        for (const lv of [60, 90, 120, 150]) {
          const lr = (lv + 3.5) * PX_PER_KT;
          const lx = lr * Math.sin(rad);
          const ly = -lr * Math.cos(rad);
          labels += '<text x="' + fmt(lx) + '" y="' + fmt(ly) + '" fill="#475569" font-size="8.2" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + deg + ' ' + fmt(lx) + ' ' + fmt(ly) + ')">' + absDeg + '°</text>';
        }
      }
    }

    return (
      '<rect x="-200" y="' + fmt(-rMax - 20) + '" width="400" height="' + fmt(rMax + 40) + '" fill="#f7f5ee"/>' +
      '<path d="' + arcsMinor.join('') + '" stroke="#93c5fd" stroke-width="0.75" fill="none"/>' +
      '<path d="' + driftDash.join('') + '" stroke="#94a3b8" stroke-width="0.7" stroke-dasharray="3 3" fill="none"/>' +
      '<path d="' + driftSolid.join('') + '" stroke="#475569" stroke-width="1" fill="none"/>' +
      '<path d="' + arcsMajor.join('') + '" stroke="#1d4ed8" stroke-width="1.35" fill="none"/>' +
      '<path d="' + centreTicks.join('') + '" stroke="#1e3a8a" stroke-width="0.85" fill="none"/>' +
      '<line x1="0" y1="' + fmt(-rMin) + '" x2="0" y2="' + fmt(-rMax) + '" stroke="#0f172a" stroke-width="1.5"/>' +
      labels
    );
  }

  function buildCompassRoseMarks() {
    const major = [], med = [], minor = [];
    let labels = '';

    for (let deg = 0; deg < 360; deg += 2) {
      const [x1, y1] = polar(152, deg);
      let len = 5.5;
      let arr = minor;
      if (deg % 10 === 0) { len = 12; arr = major; }
      else if (deg % 5 === 0) { len = 8.5; arr = med; }
      const [x2, y2] = polar(152 + len, deg);
      arr.push('M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2));
    }

    const cardinals = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    for (let deg = 0; deg < 360; deg += 10) {
      const [tx, ty] = polar(174.5, deg);
      const card = cardinals[deg];
      const txt = card || String(deg / 10).padStart(2, '0');
      const isCard = !!card;
      const is30 = deg % 30 === 0;
      const fs = isCard ? 13 : (is30 ? 11 : 9.2);
      const fill = isCard ? '#dc2626' : '#0f172a';
      const fw = (isCard || is30) ? '800' : '600';
      labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="' + fill + '" font-size="' + fs + '" font-weight="' + fw + '" text-anchor="middle" dominant-baseline="central" transform="rotate(' + deg + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + txt + '</text>';
    }

    return (
      '<path d="' + minor.join('') + '" stroke="#64748b" stroke-width="0.65" fill="none"/>' +
      '<path d="' + med.join('') + '" stroke="#334155" stroke-width="1" fill="none"/>' +
      '<path d="' + major.join('') + '" stroke="#0f172a" stroke-width="1.45" fill="none"/>' +
      labels
    );
  }

  function buildFixedDriftScale() {
    const ticks = [];
    let labels = '';
    for (let d = -40; d <= 40; d += 5) {
      if (d === 0) continue;
      const [x1, y1] = polar(190, d);
      const [x2, y2] = polar(d % 10 === 0 ? 199 : 195.5, d);
      ticks.push('M' + fmt(x1) + ',' + fmt(y1) + 'L' + fmt(x2) + ',' + fmt(y2));
      if (d % 10 === 0) {
        const [tx, ty] = polar(208, d);
        labels += '<text x="' + fmt(tx) + '" y="' + fmt(ty) + '" fill="#e2e8f0" font-size="8.6" font-weight="700" text-anchor="middle" dominant-baseline="central" transform="rotate(' + d + ' ' + fmt(tx) + ' ' + fmt(ty) + ')">' + Math.abs(d) + '</text>';
      }
    }
    const [lx, ly] = polar(208, -46);
    const [rx, ry] = polar(208, 46);
    labels += '<text x="' + fmt(lx) + '" y="' + fmt(ly) + '" fill="#93c5fd" font-size="8.5" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(-46 ' + fmt(lx) + ' ' + fmt(ly) + ')">L</text>';
    labels += '<text x="' + fmt(rx) + '" y="' + fmt(ry) + '" fill="#93c5fd" font-size="8.5" font-weight="800" text-anchor="middle" dominant-baseline="central" transform="rotate(46 ' + fmt(rx) + ' ' + fmt(ry) + ')">R</text>';

    return (
      '<path d="' + ticks.join('') + '" stroke="#cbd5e1" stroke-width="1.1" fill="none"/>' +
      labels +
      '<polygon points="0,-188 -6.5,-200 6.5,-200" fill="#ef4444" stroke="#7f1d1d" stroke-width="0.7"/>' +
      '<text x="0" y="-203.5" fill="#fca5a5" font-size="8" font-weight="800" letter-spacing="0.8" text-anchor="middle">TRUE INDEX</text>'
    );
  }

  function buildMarkSVG() {
    if (!state.mark) return '';
    const mx = fmt(state.mark.xKt * PX_PER_KT);
    const my = fmt(state.mark.yKt * PX_PER_KT);
    return (
      '<g id="fc-wind-mark" transform="translate(' + mx + ',' + my + ')">' +
        '<circle cx="0" cy="0" r="8" fill="rgba(220,38,38,0.16)" stroke="#dc2626" stroke-width="1.6"/>' +
        '<line x1="-5" y1="0" x2="5" y2="0" stroke="#991b1b" stroke-width="1.4"/>' +
        '<line x1="0" y1="-5" x2="0" y2="5" stroke="#991b1b" stroke-width="1.4"/>' +
        '<circle cx="0" cy="0" r="2.2" fill="#dc2626"/>' +
      '</g>'
    );
  }

  function buildWindSideSVG() {
    const ty = fmt(state.windGridKt * PX_PER_KT);
    const rot = fmt(-state.compassHeading);
    return [
      '<defs>',
        '<clipPath id="fc-wind-clip"><circle cx="0" cy="0" r="151.5"/></clipPath>',
        '<linearGradient id="fc-frame-grad" x1="0%" y1="0%" x2="100%" y2="100%">',
          '<stop offset="0%" stop-color="#334155"/>',
          '<stop offset="50%" stop-color="#1e293b"/>',
          '<stop offset="100%" stop-color="#0f172a"/>',
        '</linearGradient>',
        '<linearGradient id="fc-tab-grad" x1="0%" y1="0%" x2="0%" y2="100%">',
          '<stop offset="0%" stop-color="#e2ddd0"/>',
          '<stop offset="100%" stop-color="#cbc4b2"/>',
        '</linearGradient>',
      '</defs>',
      '<g class="fc-hit-slide" data-fc-action="slide">',
        '<rect x="-56" y="-228" width="112" height="20" rx="6" fill="url(#fc-tab-grad)" stroke="#64748b" stroke-width="1.2"/>',
        '<line x1="-24" y1="-221" x2="24" y2="-221" stroke="#475569" stroke-width="1.3" stroke-linecap="round"/>',
        '<line x1="-16" y1="-217" x2="16" y2="-217" stroke="#475569" stroke-width="1.3" stroke-linecap="round"/>',
        '<rect x="-68" y="192" width="136" height="34" rx="8" fill="url(#fc-tab-grad)" stroke="#64748b" stroke-width="1.2"/>',
        '<line x1="-26" y1="204" x2="26" y2="204" stroke="#475569" stroke-width="1.3" stroke-linecap="round"/>',
        '<polygon points="-38,216 -34,211 -30,216" fill="#334155"/>',
        '<polygon points="30,212 34,217 38,212" fill="#334155"/>',
        '<text x="0" y="216.5" fill="#1e293b" font-size="8" font-weight="800" letter-spacing="0.9" text-anchor="middle">SLIDE GRID</text>',
      '</g>',
      '<rect x="-206" y="-213" width="412" height="408" rx="24" fill="url(#fc-frame-grad)" stroke="#475569" stroke-width="1.5"/>',
      buildFixedDriftScale(),
      '<g clip-path="url(#fc-wind-clip)">',
        '<g id="fc-wind-grid" transform="translate(0,' + ty + ')">',
          buildWindGridPaths(),
        '</g>',
      '</g>',
      '<g id="fc-compass-disc" transform="rotate(' + rot + ')">',
        '<path class="fc-hit-disc" data-fc-action="compass" d="M0,-188 A188,188 0 1,0 0,188 A188,188 0 1,0 0,-188 Z M0,-152 A152,152 0 1,1 0,152 A152,152 0 1,1 0,-152 Z" fill="#f6f3ea" fill-rule="evenodd" stroke="#64748b" stroke-width="1.2"/>',
        '<circle cx="0" cy="0" r="186" fill="none" stroke="rgba(15,23,42,0.18)" stroke-width="2" stroke-dasharray="2 4" pointer-events="none"/>',
        buildCompassRoseMarks(),
        '<circle cx="0" cy="0" r="151.5" fill="rgba(255,255,255,0.04)" stroke="#475569" stroke-width="1" class="fc-hit-plot" data-fc-action="plot"/>',
        '<line x1="-151" y1="0" x2="151" y2="0" stroke="rgba(15,23,42,0.16)" stroke-width="0.8" pointer-events="none"/>',
        '<line x1="0" y1="-151" x2="0" y2="151" stroke="rgba(15,23,42,0.16)" stroke-width="0.8" pointer-events="none"/>',
        '<g id="fc-wind-mark-layer" pointer-events="none">' + buildMarkSVG() + '</g>',
      '</g>',
      '<circle cx="0" cy="0" r="6" fill="rgba(255,255,255,0.75)" stroke="#0f172a" stroke-width="1.6" pointer-events="none"/>',
      '<circle cx="0" cy="0" r="1.6" fill="#0f172a" pointer-events="none"/>'
    ].join('');
  }

  /* ---------------- RENDER & VIEWBOX ---------------- */

  function computeViewBox() {
    const size = BASE_SIZE / state.zoom;
    const maxPan = Math.max(0, (BASE_SIZE - size) / 2);
    state.panX = Math.max(-maxPan, Math.min(maxPan, state.panX));
    state.panY = Math.max(-maxPan, Math.min(maxPan, state.panY));
    const minX = state.panX - size / 2;
    const minY = state.panY - size / 2;
    return fmt(minX) + ' ' + fmt(minY) + ' ' + fmt(size) + ' ' + fmt(size);
  }

  function render() {
    const isCalc = state.side === 'calc';
    return [
      '<div class="fc-wrap" id="fc-widget">',
        '<div class="fc-toolbar">',
          '<div class="fc-seg" role="tablist" aria-label="Flight computer side">',
            '<button type="button" role="tab" class="fc-seg-btn ' + (isCalc ? 'active' : '') + '" id="fc-side-calc" aria-selected="' + isCalc + '">Calculator side</button>',
            '<button type="button" role="tab" class="fc-seg-btn ' + (!isCalc ? 'active' : '') + '" id="fc-side-wind" aria-selected="' + (!isCalc) + '">Wind side</button>',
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
          ? 'Drag the inner disc to turn it. Align 60▲ with speed or burn rate.'
          : 'Turn the outer compass ring, drag the grid or tabs up/down, and tap inside to mark wind.') + '</p>',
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
    } else {
      const grid = mountedEl.querySelector('#fc-wind-grid');
      if (grid) grid.setAttribute('transform', 'translate(0,' + fmt(state.windGridKt * PX_PER_KT) + ')');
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
        ? 'Drag the inner disc to turn it. Align 60▲ with speed or burn rate.'
        : 'Turn the outer compass ring, drag the grid or tabs up/down, and tap inside to mark wind.';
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
        state.panY = -75;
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

      if (state.side === 'calc') {
        drag = {
          mode: 'calc-disc',
          pointerId: e.pointerId,
          lastAngle: svgAngleFromCenter(p.x, p.y)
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
      } else if (targetAction === 'compass' || (r >= 152 && r <= 192)) {
        drag = {
          mode: 'wind-compass',
          pointerId: e.pointerId,
          lastAngle: svgAngleFromCenter(p.x, p.y)
        };
        stage.classList.add('fc-dragging');
      } else if (targetAction === 'plot' || r < 152) {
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
        const svgPerPx = (BASE_SIZE / state.zoom) / (rect.width || 360);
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
        const svgPerPx = (BASE_SIZE / state.zoom) / (rect.width || 360);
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
