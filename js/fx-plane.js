/* Wandering flight for the small logo plane on the Home screen.
   A continuous autopilot steers toward waypoints around the screen at a
   steady 30 px/s, with wide coordinated turns, a visible wing-dip bank,
   and gentle climbs and descents. It sometimes crosses the whole screen
   and sometimes leaves one edge and comes back from another (within 3 s).
   Left-to-right shows the starboard side (green nearer, red far).
   Right-to-left shows the port side (red nearer, green far).
   When the heading crosses vertical, the artwork cross-fades.
   A faint copy is drawn above the tiles so the plane shows through them.
   Hidden on other routes and when the phone is set to reduce motion.

   Set document.documentElement.dataset.fxPlaneT to a time in seconds
   to freeze / seek the flight for screenshots. Set dataset.fxLightsT
   to a time in milliseconds to freeze the lights. Set dataset.fxHold
   to "1" to keep the current transform. */
(function () {
  const SPEED = 30;
  const MAX_PATH_ANGLE = 12 * Math.PI / 180;
  const MAX_TURN = 30 * Math.PI / 180; /* rad/s, turn radius about 57 px */
  const MAX_BANK = 28; /* visible bank, degrees */
  const BANK_TAU = 0.26;
  const SWAP_DUR = 0.24;
  const Y_PAD = 64;
  const OFF = 36;
  const STROBE_PERIOD = 1200;
  const BEACON_PERIOD = 1000;
  const SEED = 20261129;
  const STEP = 1 / 60;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* Cached layout — never read from the DOM inside a frame tick. */
  let viewW = 390;
  let viewH = 844;
  let planeEl = null;
  let ghostEl = null;
  let live = null;
  let clock = 0;
  let lastNow = null;
  let lastHidden = false;

  function wrapPi(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) { return a + (b - a) * t; }

  function pathAngleFromHorizontal(tx, ty) {
    if (tx === 0 && ty === 0) return 0;
    const h = Math.atan2(ty, tx);
    return Math.min(Math.abs(h), Math.abs(Math.abs(h) - Math.PI));
  }

  function rngNext(s) {
    let a = (s.rng + 0x6D2B79F5) | 0;
    s.rng = a;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function cacheLayout() {
    const fx = document.getElementById('app-fx');
    if (!fx) return;
    const w = fx.clientWidth;
    const h = fx.clientHeight;
    if (w > 0) viewW = w;
    if (h > 0) viewH = h;
  }

  function yMin() { return Y_PAD; }
  function yMax() { return Math.max(Y_PAD + 40, viewH - Y_PAD); }

  function initialState() {
    const W = viewW, H = viewH;
    const s = {
      t: 0,
      x: -OFF,
      y: Math.min(Math.max(H * 0.33, yMin()), yMax()),
      hdg: 0.04,
      bank: 0,
      turn: 0,
      side: 'stbd',
      swap: 0,
      swapFrom: 'stbd',
      swapTo: 'stbd',
      wp: { x: W * 0.78, y: H * 0.35, type: 'wander' },
      queue: null,
      rng: SEED,
      offSince: -1,
      incoming: true,
      enterArm: false,
      turnDir: 0,
      visit: { top: 0, mid: 0, bot: 0, left: 0, centre: 0, right: 0 }
    };
    s.queue = scriptedWaypoints(W, H);
    s.wp = s.queue.shift();
    return s;
  }

  function scriptedWaypoints(W, H) {
    const lo = yMin(), hi = yMax();
    const y = function (p) { return clamp(lo + p * (hi - lo), lo, hi); };
    return [
      { x: W * 0.80, y: y(0.30), type: 'wander' },
      { x: W * 0.22, y: y(0.48), type: 'uturn' },
      { x: W * 0.12, y: y(0.52), type: 'wander' },
      { x: W * 0.78, y: y(0.70), type: 'uturn' },
      { x: W * 0.70, y: y(0.72), type: 'wander' },
      { x: W + OFF, y: y(0.68), type: 'exit' }
    ];
  }

  function markVisit(s) {
    const W = viewW, H = viewH;
    if (s.x < 0 || s.x > W) return;
    if (s.y < H * 0.33) s.visit.top++;
    else if (s.y < H * 0.66) s.visit.mid++;
    else s.visit.bot++;
    if (s.x < W * 0.33) s.visit.left++;
    else if (s.x < W * 0.66) s.visit.centre++;
    else s.visit.right++;
  }

  function pickWaypoint(s) {
    const W = viewW, H = viewH;
    const lo = yMin(), hi = yMax();
    if (s.queue && s.queue.length) return s.queue.shift();
    const r = rngNext(s);
    /* Occasional edge exit, only if currently on screen. */
    if (r < 0.10 && s.x > 20 && s.x < W - 20) {
      const right = s.x > W * 0.5;
      return {
        x: right ? W + OFF : -OFF,
        y: clamp(s.y + (rngNext(s) * 2 - 1) * 70, lo, hi),
        type: 'exit'
      };
    }
    /* Mid-screen U-turn: a point behind and to one side. */
    if (r < 0.38) {
      const behind = 90 + rngNext(s) * 80;
      const side = rngNext(s) < 0.5 ? 1 : -1;
      return {
        x: clamp(s.x - Math.cos(s.hdg) * behind, 36, W - 36),
        y: clamp(s.y + side * (40 + rngNext(s) * 90), lo, hi),
        type: 'uturn'
      };
    }
    /* Wander toward a less-visited region. */
    const regions = [
      { k: 'top', x: 0.22, y: 0.18 }, { k: 'top', x: 0.50, y: 0.16 }, { k: 'top', x: 0.78, y: 0.18 },
      { k: 'mid', x: 0.20, y: 0.48 }, { k: 'mid', x: 0.50, y: 0.50 }, { k: 'mid', x: 0.80, y: 0.48 },
      { k: 'bot', x: 0.22, y: 0.80 }, { k: 'bot', x: 0.50, y: 0.82 }, { k: 'bot', x: 0.78, y: 0.80 }
    ];
    let best = regions[0], bestN = Infinity;
    for (let i = 0; i < regions.length; i++) {
      const n = s.visit[regions[i].k] + rngNext(s) * 8;
      if (n < bestN) { bestN = n; best = regions[i]; }
    }
    return {
      x: clamp((best.x + (rngNext(s) - 0.5) * 0.16) * W, 36, W - 36),
      y: clamp(lo + best.y * (hi - lo) + (rngNext(s) - 0.5) * 24, lo, hi),
      type: 'wander'
    };
  }

  function arrived(s) {
    const dx = s.wp.x - s.x, dy = s.wp.y - s.y;
    if (s.wp.type === 'exit') {
      return (s.wp.x < 0 && s.x <= -OFF + 2) || (s.wp.x > viewW && s.x >= viewW + OFF - 2);
    }
    return (dx * dx + dy * dy) < 22 * 22;
  }

  function beginEnter(s) {
    const W = viewW;
    const lo = yMin(), hi = yMax();
    const fromLeft = s.x > W * 0.5;
    const y = clamp(lerp(lo, hi, 0.18 + rngNext(s) * 0.64), lo, hi);
    s.x = fromLeft ? -OFF : W + OFF;
    s.y = y;
    s.hdg = fromLeft ? 0.06 * (rngNext(s) * 2 - 1) : Math.PI + 0.06 * (rngNext(s) * 2 - 1);
    s.bank = 0;
    s.turn = 0;
    s.turnDir = 0;
    s.side = fromLeft ? 'stbd' : 'port';
    s.swap = 0;
    s.swapFrom = s.side;
    s.swapTo = s.side;
    s.enterArm = false;
    s.incoming = true;
    s.offSince = -1;
    s.wp = {
      x: fromLeft ? W * (0.35 + rngNext(s) * 0.3) : W * (0.35 + rngNext(s) * 0.3),
      y: clamp(y + (rngNext(s) * 2 - 1) * 80, lo, hi),
      type: 'enter'
    };
  }

  function step(s, dt) {
    if (dt <= 0) return s;
    if (dt > 0.05) dt = 0.05;
    const W = viewW, H = viewH;
    const lo = yMin(), hi = yMax();

    if (!s.wp || arrived(s)) s.wp = pickWaypoint(s);

    const vx0 = Math.cos(s.hdg);
    const vy0 = Math.sin(s.hdg);
    const desired = Math.atan2(s.wp.y - s.y, s.wp.x - s.x);
    let err = wrapPi(desired - s.hdg);

    /* Soft walls: steer back if close to the top or bottom, no snap. */
    if (s.y < lo + 28 && vy0 < 0) {
      err = wrapPi((vx0 >= 0 ? 0.45 : Math.PI - 0.45) - s.hdg);
    } else if (s.y > hi - 28 && vy0 > 0) {
      err = wrapPi((vx0 >= 0 ? -0.45 : Math.PI + 0.45) - s.hdg);
    }

    const maxStep = MAX_TURN * dt;
    const paNow = pathAngleFromHorizontal(Math.cos(s.hdg), Math.sin(s.hdg));
    /* A large heading change is a held, coordinated U-turn: keep turning
       in one direction at a steady rate so the wings stay banked until
       the nose comes around, and we never fly straight up or down. */
    if (Math.abs(err) > Math.PI * 0.55) {
      if (!s.turnDir) s.turnDir = err > 0 ? 1 : -1;
    } else if (Math.abs(err) < Math.PI * 0.28 && paNow < MAX_PATH_ANGLE * 1.2) {
      s.turnDir = 0;
    }
    /* Once the U-turn is over, pull the path back to a shallow climb or descent. */
    if (!s.turnDir && paNow > MAX_PATH_ANGLE) {
      const signY = Math.sin(s.hdg) >= 0 ? 1 : -1;
      const signX = Math.cos(s.hdg) >= 0 ? 0 : Math.PI;
      err = wrapPi((signX + signY * MAX_PATH_ANGLE * 0.9) - s.hdg);
    }
    const turnStep = s.turnDir ? s.turnDir * maxStep : clamp(err, -maxStep, maxStep);
    s.hdg = wrapPi(s.hdg + turnStep);
    s.turn = dt > 1e-6 ? turnStep / dt : 0;

    /* Bank: 16–28° once a turn is established, 0 when flying straight.
       Positive turn (clockwise on a y-down screen) is a right-wing-down roll
       when flying right; the sign is applied later for the facing. */
    const mag = Math.min(1, Math.abs(s.turn) / MAX_TURN);
    let bankMag = 0;
    if (mag > 0.08) bankMag = 16 + 12 * ((mag - 0.08) / 0.92);
    let bankTarget = (s.turn < 0 ? -1 : (s.turn > 0 ? 1 : 0)) * bankMag;
    /* Hold a visible bank until the path is shallow again, so the wings
       are never level in the middle of a climbing or descending turn. */
    if (paNow > MAX_PATH_ANGLE && Math.abs(bankTarget) < 16) {
      const dir = s.turnDir || (s.bank !== 0 ? (s.bank > 0 ? 1 : -1) : (s.turn >= 0 ? 1 : -1));
      bankTarget = dir * 16;
    }
    const bankK = 1 - Math.exp(-dt / BANK_TAU);
    s.bank = s.bank + (bankTarget - s.bank) * bankK;

    s.x += SPEED * Math.cos(s.hdg) * dt;
    s.y += SPEED * Math.sin(s.hdg) * dt;
    if (s.y < lo) { s.y = lo; if (Math.sin(s.hdg) < 0) s.hdg = wrapPi(-s.hdg); }
    if (s.y > hi) { s.y = hi; if (Math.sin(s.hdg) > 0) s.hdg = wrapPi(-s.hdg); }

    const fullyOff = s.x < -16 || s.x > W + 16 || s.y < -16 || s.y > H + 16;
    if (fullyOff) {
      if (!s.incoming) {
        if (s.offSince < 0) s.offSince = s.t;
        if (!s.enterArm && (s.t - s.offSince) > 0.85) {
          beginEnter(s);
        }
      }
    } else {
      s.offSince = -1;
      s.enterArm = false;
      s.incoming = false;
    }

    /* Artwork side from the direction of travel. Cross-fade when it changes. */
    const goingLeft = Math.cos(s.hdg) < 0;
    const want = goingLeft ? 'port' : 'stbd';
    if (s.swap > 0) {
      s.swap += dt;
      if (s.swap >= SWAP_DUR) {
        s.swap = 0;
        s.side = s.swapTo;
        s.swapFrom = s.side;
      }
    } else if (want !== s.side) {
      s.swap = 1e-4;
      s.swapFrom = s.side;
      s.swapTo = want;
    }

    s.t += dt;
    markVisit(s);
    return s;
  }

  function cloneState(s) {
    return {
      t: s.t, x: s.x, y: s.y, hdg: s.hdg, bank: s.bank, turn: s.turn,
      side: s.side, swap: s.swap, swapFrom: s.swapFrom, swapTo: s.swapTo,
      wp: s.wp ? { x: s.wp.x, y: s.wp.y, type: s.wp.type } : null,
      queue: s.queue ? s.queue.map(function (w) { return { x: w.x, y: w.y, type: w.type }; }) : null,
      rng: s.rng, offSince: s.offSince, enterArm: s.enterArm, incoming: s.incoming, turnDir: s.turnDir,
      visit: s.visit ? { top: s.visit.top, mid: s.visit.mid, bot: s.visit.bot, left: s.visit.left, centre: s.visit.centre, right: s.visit.right } : null
    };
  }

  function stateAt(tSec) {
    const t = Math.max(0, tSec);
    let s = initialState();
    let time = 0;
    while (time + STEP <= t + 1e-10) {
      step(s, STEP);
      time += STEP;
    }
    if (t - time > 1e-8) step(s, t - time);
    return decorate(s);
  }

  function decorate(s) {
    const goingLeft = Math.cos(s.hdg) < 0;
    /* Pitch follows a shallow path angle. During a banked U-turn the nose
       stays near the horizon and the roll shows the turn. */
    let pitch = goingLeft ? wrapPi(s.hdg - Math.PI) : s.hdg;
    const horiz = Math.abs(Math.cos(s.hdg));
    if (horiz < 0.55) pitch = pitch * (horiz / 0.55);
    pitch = clamp(wrapPi(pitch), -MAX_PATH_ANGLE, MAX_PATH_ANGLE);
    /* Bank sign: when flying right, a clockwise (positive) turn dips the
       near (starboard) wing — a roll that shows more of the belly, which
       is a negative rotateX in CSS. Flip when the nose points left so the
       inside wing still dips. */
    let bankVis = -s.bank;
    if (goingLeft) bankVis = s.bank;
    const vx = SPEED * Math.cos(s.hdg);
    const vy = SPEED * Math.sin(s.hdg);
    const pathAng = pathAngleFromHorizontal(vx, vy);
    const W = viewW, H = viewH;
    const gone = s.x < -16 || s.x > W + 16 || s.y < -16 || s.y > H + 16;
    const sideNow = (s.swap > 0 && s.swap / SWAP_DUR >= 0.5) ? s.swapTo : (s.swap > 0 ? s.swapFrom : s.side);
    return {
      gone: gone,
      fade: gone ? 0 : 1,
      x: s.x,
      y: s.y,
      heading: s.hdg,
      bank: s.bank,
      bankVis: bankVis,
      pitch: pitch,
      pitchDeg: pitch * 180 / Math.PI,
      turn: s.turn,
      tx: vx,
      ty: vy,
      speed: SPEED,
      pathAng: pathAng,
      goingLeft: goingLeft,
      side: sideNow,
      swap: s.swap,
      swapFrom: s.swapFrom,
      swapTo: s.swapTo,
      visit: s.visit,
      t: s.t,
      wp: s.wp
    };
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
    el.querySelectorAll('.fx-strobe').forEach(function (n) { n.classList.toggle('is-on', strobe); });
    const be = el.querySelector('.fx-beacon');
    if (be) be.classList.toggle('is-on', beacon);
    el.dataset.fxStrobe = strobe ? '1' : '0';
    el.dataset.fxBeacon = beacon ? '1' : '0';
  }

  function applySwapImages(el, st, isGhost) {
    const base = isGhost ? 0.32 : 0.6;
    const port = el.querySelector('.fx-plane-port');
    const stbd = el.querySelector('.fx-plane-stbd');
    if (!port || !stbd) return;
    if (st.swap > 0) {
      const k = Math.min(1, st.swap / SWAP_DUR);
      /* Cross-fade: from-side at k=0, to-side at k=1. */
      const fromPort = st.swapFrom === 'stbd'; /* stbd view uses the nose-right (port) image */
      const toPort = st.swapTo === 'stbd';
      const fromOp = (1 - k) * base;
      const toOp = k * base;
      port.style.opacity = String((fromPort ? fromOp : 0) + (toPort ? toOp : 0));
      stbd.style.opacity = String((fromPort ? 0 : fromOp) + (toPort ? 0 : toOp));
    } else {
      port.style.opacity = '';
      stbd.style.opacity = '';
    }
  }

  function place(el, st, isGhost) {
    if (!el) return;
    if (st.gone) {
      el.style.visibility = 'hidden';
      el.style.opacity = '0';
      el.style.transform = 'translate3d(' + st.x + 'px,' + st.y + 'px,0) translate(-50%,-50%)';
      el.dataset.fxGone = '1';
      return;
    }
    el.style.visibility = 'visible';
    el.style.opacity = '1';
    el.style.transform =
      'translate3d(' + st.x + 'px,' + st.y + 'px,0) translate(-50%,-50%) rotate(' +
      st.pitchDeg + 'deg) perspective(90px) rotateX(' + st.bankVis + 'deg)';
    el.classList.toggle('is-port', st.side === 'port');
    el.classList.toggle('is-stbd', st.side === 'stbd');
    applySwapImages(el, st, isGhost);
    el.dataset.fxX = String(st.x);
    el.dataset.fxY = String(st.y);
    el.dataset.fxH = String(st.heading * 180 / Math.PI);
    el.dataset.fxSide = st.side;
    el.dataset.fxBank = String(st.bankVis);
    el.dataset.fxGone = '0';
  }

  function ensureEls() {
    if (!planeEl) planeEl = document.querySelector('#app-fx .app-fx-plane');
    if (!ghostEl) {
      const over = document.getElementById('app-fx-over');
      const src = planeEl;
      if (over && src) {
        ghostEl = over.querySelector('.app-fx-plane');
        if (!ghostEl) {
          ghostEl = src.cloneNode(true);
          ghostEl.classList.add('app-fx-plane-ghost');
          over.appendChild(ghostEl);
        }
      }
    }
    return planeEl;
  }

  function tick(now) {
    const p = ensureEls();
    const g = ghostEl;
    if (!p) { requestAnimationFrame(tick); return; }
    const home = document.body && document.body.dataset.route === 'home';
    if (reduce.matches || !home) {
      p.style.visibility = 'hidden';
      if (g) g.style.visibility = 'hidden';
      lastNow = null;
      requestAnimationFrame(tick);
      return;
    }

    if (document.hidden) {
      lastNow = null;
      lastHidden = true;
      requestAnimationFrame(tick);
      return;
    }
    if (lastHidden) { lastNow = now; lastHidden = false; }

    const forcedL = document.documentElement.dataset.fxLightsT;
    const tLights = (forcedL !== undefined && forcedL !== '') ? parseFloat(forcedL) : now;
    const strobe = strobeOn(tLights);
    const beacon = beaconOn(tLights);
    applyLights(p, strobe, beacon);
    applyLights(g, strobe, beacon);

    if (document.documentElement.dataset.fxHold === '1') {
      requestAnimationFrame(tick);
      return;
    }

    const forced = document.documentElement.dataset.fxPlaneT;
    let st;
    if (forced !== undefined && forced !== '') {
      clock = parseFloat(forced) || 0;
      lastNow = now;
      st = stateAt(clock);
      live = null;
    } else {
      if (lastNow == null) lastNow = now;
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;
      clock += dt;
      if (!live) live = initialState();
      step(live, dt);
      st = decorate(live);
    }

    /* Paint both copies in this same frame, no layout reads. */
    place(p, st, false);
    place(g, st, true);
    p.dataset.fxT = String(clock);
    requestAnimationFrame(tick);
  }

  function onResize() { cacheLayout(); }

  window.__fxPlane = {
    SPEED: SPEED,
    MAX_PATH_ANGLE: MAX_PATH_ANGLE,
    MAX_BANK: MAX_BANK,
    MAX_TURN: MAX_TURN,
    OFF: OFF,
    pathAngleFromHorizontal: pathAngleFromHorizontal,
    stateAt: function (t, W, H) {
      if (W && W > 0) viewW = W;
      if (H && H > 0) viewH = H;
      return stateAt(t);
    },
    layout: function () { return { W: viewW, H: viewH }; },
    getClock: function () { return clock; }
  };

  function start() {
    cacheLayout();
    planeEl = document.querySelector('#app-fx .app-fx-plane');
    ensureEls();
    live = initialState();
    window.addEventListener('resize', onResize);
    requestAnimationFrame(tick);
  }

  if (reduce.matches) {
    /* Elements stay hidden via CSS as well. */
    return;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
