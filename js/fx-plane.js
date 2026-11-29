/* Natural flight for the small logo plane on the Home screen.
   Mostly-level passes with shallow climbs and descents, coordinated
   banks, and a wrap-around after a short gap when it leaves the screen.
   A faint copy is drawn above the tiles so the plane shows through them.
   Hidden on other routes and when the phone is set to reduce motion.

   Set document.documentElement.dataset.fxPlaneT to a time in seconds
   to freeze / seek the flight for screenshots. Set dataset.fxLightsT
   to a time in milliseconds to freeze the lights. Set dataset.fxHold
   to "1" to keep the current transform. */
(function () {
  const SPEED = 30;
  const MAX_PITCH = 10 * Math.PI / 180;
  const MAX_BANK = 20;
  const BOB = 0.9;
  const FADE = 0.28;
  const STROBE_PERIOD = 1200;
  const BEACON_PERIOD = 1000;
  const SEED = 29;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  let plan = null;
  let planW = 0;
  let planH = 0;
  let clock = 0;
  let lastNow = null;
  let lastHidden = false;

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function wrapPi(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function lerp(a, b, t) { return a + (b - a) * t; }

  function bezierPoint(p0, p1, p2, p3, u) {
    const t = u, mt = 1 - u;
    const mt2 = mt * mt, t2 = t * t;
    return {
      x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
      y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
      tx: 3 * mt2 * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t2 * (p3.x - p2.x),
      ty: 3 * mt2 * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t2 * (p3.y - p2.y)
    };
  }

  function lengthen(p0, p1, p2, p3, n) {
    const pts = [];
    let total = 0;
    let prev = bezierPoint(p0, p1, p2, p3, 0);
    pts.push({ u: 0, s: 0, p: prev });
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const p = bezierPoint(p0, p1, p2, p3, u);
      total += Math.hypot(p.x - prev.x, p.y - prev.y);
      pts.push({ u: u, s: total, p: p });
      prev = p;
    }
    return { pts: pts, total: total || 1 };
  }

  function atLength(lut, s) {
    const tot = lut.total;
    const d = Math.min(Math.max(s, 0), tot);
    const pts = lut.pts;
    let lo = 0, hi = pts.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].s < d) lo = mid; else hi = mid;
    }
    const a = pts[lo], b = pts[hi];
    const span = b.s - a.s || 1;
    const t = (d - a.s) / span;
    const u = a.u + (b.u - a.u) * t;
    return bezierPoint(lut.p0, lut.p1, lut.p2, lut.p3, u);
  }

  function maxPitchOf(p0, p1, p2, p3) {
    let m = 0;
    for (let i = 0; i <= 24; i++) {
      const p = bezierPoint(p0, p1, p2, p3, i / 24);
      const h = Math.atan2(p.ty, p.tx);
      const pitch = Math.abs(wrapPi(Math.cos(h) >= 0 ? h : h - Math.PI));
      if (pitch > m) m = pitch;
    }
    return m;
  }

  function makeFly(p0, p3, bulge, t0) {
    const dx = p3.x - p0.x, dy = p3.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    let p1 = { x: p0.x + dx / 3 + nx * bulge, y: p0.y + dy / 3 + ny * bulge };
    let p2 = { x: p0.x + 2 * dx / 3 - nx * bulge * 0.4, y: p0.y + 2 * dy / 3 - ny * bulge * 0.4 };
    let guard = 0;
    while (maxPitchOf(p0, p1, p2, p3) > MAX_PITCH && guard < 8) {
      bulge *= 0.6;
      p1 = { x: p0.x + dx / 3 + nx * bulge, y: p0.y + dy / 3 + ny * bulge };
      p2 = { x: p0.x + 2 * dx / 3 - nx * bulge * 0.4, y: p0.y + 2 * dy / 3 - ny * bulge * 0.4 };
      guard++;
    }
    const lut = lengthen(p0, p1, p2, p3, 40);
    lut.p0 = p0; lut.p1 = p1; lut.p2 = p2; lut.p3 = p3;
    const dur = lut.total / SPEED;
    return { kind: 'fly', t0: t0, dur: dur, lut: lut, p0: p0, p3: p3 };
  }

  function makeWait(t0, dur, edge) {
    return { kind: 'wait', t0: t0, dur: dur, edge: edge };
  }

  function exitEdge(p, W, H) {
    const dl = -p.x, dr = p.x - W, dt = -p.y, db = p.y - H;
    const m = Math.max(dl, dr, dt, db);
    if (m === dr) return 'right';
    if (m === dl) return 'left';
    if (m === db) return 'bottom';
    return 'top';
  }

  function pointOnEdge(edge, along, W, H, inward) {
    const yMin = 100, yMax = Math.max(yMin + 40, H - 80);
    const xMin = 50, xMax = Math.max(xMin + 40, W - 50);
    const y = lerp(yMin, yMax, along);
    const x = lerp(xMin, xMax, along);
    const off = 36;
    if (edge === 'left') return { x: -off, y: y, goingRight: inward !== false };
    if (edge === 'right') return { x: W + off, y: y, goingRight: inward === true ? true : false };
    if (edge === 'top') return { x: x, y: -20, goingRight: inward !== 'left' };
    return { x: x, y: H + 20, goingRight: inward !== 'left' };
  }

  function endPoint(start, goingRight, W, H, pitch, travel) {
    const heading = goingRight ? pitch : Math.PI - pitch;
    const dist = travel || (W + 80);
    return {
      x: start.x + Math.cos(heading) * dist,
      y: start.y + Math.sin(heading) * dist
    };
  }

  function landmarks(W, H) {
    const fx = document.getElementById('app-fx');
    const fxBox = fx ? fx.getBoundingClientRect() : { top: 0, left: 0 };
    const tiles = [];
    document.querySelectorAll('.th-tile, .th-mini, .th-weather, [data-go="weather"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      tiles.push({
        l: r.left - fxBox.left,
        t: r.top - fxBox.top,
        r: r.right - fxBox.left,
        b: r.bottom - fxBox.top,
        cx: (r.left + r.right) / 2 - fxBox.left,
        cy: (r.top + r.bottom) / 2 - fxBox.top
      });
    });
    tiles.sort((a, b) => a.t - b.t || a.l - b.l);
    let gapY = Math.min(220, H * 0.26);
    const divider = document.querySelector('.th-divider, .th-welcome');
    if (divider && tiles.length) {
      const d = divider.getBoundingClientRect();
      gapY = ((d.bottom - fxBox.top) + tiles[0].t) / 2;
    } else if (tiles.length) {
      gapY = tiles[0].t - 14;
    }
    let row1Y = tiles.length ? tiles[0].cy : H * 0.34;
    let midGapY = gapY;
    if (tiles.length >= 4) {
      const rowA = tiles[0].b;
      const rowB = tiles[2].t;
      midGapY = (rowA + rowB) / 2;
      row1Y = (tiles[0].cy + (tiles[1] ? tiles[1].cy : tiles[0].cy)) / 2;
    }
    let row2Y = tiles.length >= 4 ? (tiles[2].cy + tiles[3].cy) / 2 : H * 0.52;
    return { gapY: gapY, row1Y: row1Y, midGapY: midGapY, row2Y: row2Y, tiles: tiles };
  }

  function buildPlan(W, H) {
    const rng = mulberry32(SEED);
    const lm = landmarks(W, H);
    const legs = [];
    let t = 0;

    function addFly(p0, p3, bulge) {
      const fly = makeFly(p0, p3, bulge, t);
      legs.push(fly);
      t += fly.dur;
      return fly;
    }
    function addWait(min, max, edge) {
      const dur = min + rng() * (max - min);
      legs.push(makeWait(t, dur, edge));
      t += dur;
    }

    // 1. Left to right, through the first row of tiles (Study / Exams).
    addFly({ x: -36, y: lm.row1Y - 6 }, { x: W + 36, y: lm.row1Y + 8 }, 22);
    addWait(1.4, 2.2, 'right');

    // 2. Right to left, through the gap under the heading.
    addFly({ x: W + 36, y: lm.gapY + 4 }, { x: -36, y: lm.gapY - 6 }, -18);
    addWait(1.2, 2.0, 'left');

    // 3. Left to right through the same heading gap, so the port side is seen in the open.
    addFly({ x: -36, y: lm.gapY - 4 }, { x: W + 36, y: lm.gapY + 6 }, 14);
    addWait(1.3, 2.1, 'right');

    // 4. Left to right through the second row of tiles.
    addFly({ x: -36, y: lm.row2Y - 4 }, { x: W + 36, y: lm.row2Y + 10 }, 18);
    addWait(1.8, 2.6, 'right');

    // 4. Right to left through the gap between the first two rows.
    addFly({ x: W + 36, y: lm.midGapY + 6 }, { x: -36, y: lm.midGapY - 6 }, -16);
    addWait(1.5, 2.4, 'left');

    // 5. Enter from the top at a shallow angle, clip the upper sky, exit right.
    const topEndY = -18 + (W + 80) * Math.tan(MAX_PITCH * 0.8);
    addFly({ x: 30, y: -22 }, { x: W + 40, y: topEndY }, 10);
    addWait(1.6, 2.4, 'right');

    // 6. Right to left, lower third, shallow climb.
    addFly({ x: W + 36, y: Math.min(H - 120, lm.row2Y + 80) }, { x: -36, y: lm.row2Y + 30 }, 18);
    addWait(2.0, 2.8, 'left');

    // Further legs: seeded, never the same edge, mostly left-right, pitch ±10°.
    let lastEdge = 'left';
    const all = ['left', 'right', 'top', 'bottom'];
    for (let i = 0; i < 40; i++) {
      const preferOpp = (lastEdge === 'left' || lastEdge === 'right') && rng() < 0.7;
      let startEdge;
      if (preferOpp) startEdge = lastEdge === 'left' ? 'right' : 'left';
      else {
        const opts = all.filter((e) => e !== lastEdge);
        startEdge = opts[Math.floor(rng() * opts.length)];
      }
      let goingRight;
      if (startEdge === 'left') goingRight = true;
      else if (startEdge === 'right') goingRight = false;
      else goingRight = rng() < 0.5;
      const along = 0.15 + rng() * 0.7;
      const start = pointOnEdge(startEdge, along, W, H, goingRight ? 'right' : 'left');
      const pitch = (rng() * 2 - 1) * (MAX_PITCH * 0.85);
      const travel = W + 70 + rng() * 80;
      const dest = endPoint(start, goingRight, W, H, pitch, travel);
      const bulge = (rng() * 2 - 1) * 26;
      const fly = addFly({ x: start.x, y: start.y }, dest, bulge);
      lastEdge = exitEdge(fly.p3, W, H);
      addWait(1.1, 2.8, lastEdge);
    }
    return { legs: legs, tMax: t };
  }

  function layout() {
    const fx = document.getElementById('app-fx');
    return {
      W: fx ? fx.clientWidth : window.innerWidth,
      H: fx ? fx.clientHeight : window.innerHeight
    };
  }

  function ensurePlan(W, H) {
    if (!plan || planW !== W || planH !== H) {
      plan = buildPlan(W, H);
      planW = W;
      planH = H;
    }
    return plan;
  }

  function stateAt(tSec, W, H) {
    const p = ensurePlan(W, H);
    const cycle = p.tMax || 1;
    let t = tSec % cycle;
    if (t < 0) t += cycle;
    const legs = p.legs;
    for (let i = 0; i < legs.length; i++) {
      const g = legs[i];
      if (t > g.t0 + g.dur + 1e-6) continue;
      const u = Math.min(Math.max((t - g.t0) / (g.dur || 1), 0), 1);
      if (g.kind === 'wait') {
        return { gone: true, fade: 0, x: 0, y: 0, heading: 0, bank: 0 };
      }
      const pt = atLength(g.lut, u * g.lut.total);
      const heading = Math.atan2(pt.ty, pt.tx);
      // Bank from heading change over a short look-ahead.
      const look = 12;
      const p0 = atLength(g.lut, Math.max(0, u * g.lut.total - look));
      const p1 = atLength(g.lut, Math.min(g.lut.total, u * g.lut.total + look));
      const dh = wrapPi(Math.atan2(p1.ty, p1.tx) - Math.atan2(p0.ty, p0.tx));
      const bank = Math.max(-MAX_BANK, Math.min(MAX_BANK, dh * (180 / Math.PI) * 1.1));
      let fade = 1;
      const onto = t - g.t0;
      const left = g.dur - onto;
      if (onto < FADE) fade = onto / FADE;
      if (left < FADE) fade = Math.min(fade, Math.max(0, left / FADE));
      return { gone: false, fade: fade, x: pt.x, y: pt.y, heading: heading, bank: bank, tx: pt.tx, ty: pt.ty };
    }
    return { gone: true, fade: 0, x: 0, y: 0, heading: 0, bank: 0 };
  }

  function strobeOn(t) {
    const s = ((t % STROBE_PERIOD) + STROBE_PERIOD) % STROBE_PERIOD;
    return (s < 70) || (s >= 150 && s < 220);
  }

  function beaconOn(t) {
    const s = (((t + 450) % BEACON_PERIOD) + BEACON_PERIOD) % BEACON_PERIOD;
    return s < 160;
  }

  function applyLights(el, strobe, beacon) {
    if (!el) return;
    el.querySelectorAll('.fx-strobe').forEach((n) => n.classList.toggle('is-on', strobe));
    const be = el.querySelector('.fx-beacon');
    if (be) be.classList.toggle('is-on', beacon);
    el.dataset.fxStrobe = strobe ? '1' : '0';
    el.dataset.fxBeacon = beacon ? '1' : '0';
  }

  function ensureGhost() {
    const over = document.getElementById('app-fx-over');
    const src = document.querySelector('#app-fx .app-fx-plane');
    if (!over || !src) return null;
    let g = over.querySelector('.app-fx-plane');
    if (!g) {
      g = src.cloneNode(true);
      g.classList.add('app-fx-plane-ghost');
      over.appendChild(g);
    }
    return g;
  }

  function place(el, st, visual, side, bobX, bobY) {
    if (!el) return;
    if (st.gone || st.fade <= 0.01) {
      el.style.visibility = 'hidden';
      el.style.opacity = '0';
      return;
    }
    el.style.visibility = 'visible';
    el.style.opacity = String(st.fade);
    el.style.transform =
      'translate(' + (st.x + bobX).toFixed(2) + 'px,' + (st.y + bobY).toFixed(2) + 'px) ' +
      'translate(-50%,-50%) rotate(' + visual.toFixed(2) + 'deg) ' +
      'perspective(140px) rotateX(' + st.bank.toFixed(2) + 'deg)';
    el.classList.toggle('is-port', side === 'port');
    el.classList.toggle('is-stbd', side === 'stbd');
    el.dataset.fxX = String(st.x);
    el.dataset.fxY = String(st.y);
    el.dataset.fxH = String((st.heading * 180 / Math.PI).toFixed(1));
    el.dataset.fxSide = side;
    el.dataset.fxBank = String(st.bank.toFixed(1));
    el.dataset.fxGone = '0';
  }

  function tick(now) {
    const p = document.querySelector('#app-fx .app-fx-plane');
    const g = ensureGhost();
    if (!p) { requestAnimationFrame(tick); return; }
    const home = document.body && document.body.dataset.route === 'home';
    if (reduce.matches || !home) {
      p.style.visibility = 'hidden';
      if (g) g.style.visibility = 'hidden';
      lastNow = null;
      requestAnimationFrame(tick);
      return;
    }

    const hidden = !!document.hidden;
    if (hidden) {
      lastNow = null;
      lastHidden = true;
      requestAnimationFrame(tick);
      return;
    }
    if (lastHidden) { lastNow = now; lastHidden = false; }

    const forcedL = document.documentElement.dataset.fxLightsT;
    const tLights = (forcedL !== undefined && forcedL !== '')
      ? parseFloat(forcedL)
      : now;
    const strobe = strobeOn(tLights);
    const beacon = beaconOn(tLights);
    applyLights(p, strobe, beacon);
    applyLights(g, strobe, beacon);

    if (document.documentElement.dataset.fxHold === '1') {
      requestAnimationFrame(tick);
      return;
    }

    const forced = document.documentElement.dataset.fxPlaneT;
    if (forced !== undefined && forced !== '') {
      clock = parseFloat(forced) || 0;
      lastNow = now;
    } else {
      if (lastNow == null) lastNow = now;
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;
      clock += dt;
    }

    const box = layout();
    const st = stateAt(clock, box.W, box.H);
    if (st.gone) {
      p.style.visibility = 'hidden';
      p.style.opacity = '0';
      p.dataset.fxGone = '1';
      if (g) {
        g.style.visibility = 'hidden';
        g.style.opacity = '0';
        g.dataset.fxGone = '1';
      }
      requestAnimationFrame(tick);
      return;
    }

    const goingLeft = Math.cos(st.heading) < 0;
    const side = goingLeft ? 'stbd' : 'port';
    let visual = goingLeft ? st.heading - Math.PI : st.heading;
    visual = wrapPi(visual) * 180 / Math.PI;
    let bank = st.bank;
    if (goingLeft) bank = -bank;

    const len = Math.hypot(st.tx, st.ty) || 1;
    const bob = Math.sin(clock * 0.7) * BOB;
    const bobX = (-st.ty / len) * bob;
    const bobY = (st.tx / len) * bob;

    place(p, st, visual, side, bobX, bobY);
    place(g, st, visual, side, bobX, bobY);
    p.dataset.fxT = clock.toFixed(2);
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
})();
