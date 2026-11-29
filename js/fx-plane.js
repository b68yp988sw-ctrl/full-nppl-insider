/* Home background light aircraft. Real-flight motion:
   heading (yaw) is independent of climb angle. A 180° turn is a banked
   yaw at nearly constant height, not a 2D loop. Climbs and descents use
   a shallow 4–6° flight-path angle and a 5–10° pitch attitude. */
(function () {
  const SPEED = 30;
  const CLIMB_PATH = 5 * Math.PI / 180;
  const CLIMB_PITCH = 8 * Math.PI / 180;
  const DESC_PITCH = 4 * Math.PI / 180;
  const GAMMA_RATE = 3.5 * Math.PI / 180;
  const PITCH_TAU = 0.42;
  const LEVEL_OFF_Y = 16;
  const MAX_TURN = 28 * Math.PI / 180;
  const MAX_BANK = 26;
  const BANK_TAU = 0.28;
  const Y_PAD = 70;
  const OFF = 36;
  const STROBE_PERIOD = 1200;
  const STROBE_FLASH = 70;
  const STROBE_GAP = 90;
  const BEACON_PERIOD = 1000;
  const BEACON_ON = 180;
  const SEED = 20261129;
  const STEP = 1 / 60;
  const DEG = Math.PI / 180;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const rear = document.querySelector('#app-fx .app-fx-plane');
  if (!rear) return;
  const overRoot = document.getElementById('app-fx-over');

  const layout = { viewW: 390, viewH: 844, ready: false };

  function mulberry32(a) {
    return function () {
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function wrapPi(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  function shortest(from, to) {
    return wrapPi(to - from);
  }

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  /* 1 when flying left or right, 0 when the nose points at the camera.
     Climbs pause through the apex of a 180 so the path does not go vertical. */
  function sideFactor(hdg) {
    const a = Math.abs(Math.cos(hdg));
    return clamp((a - 0.40) / 0.45, 0, 1);
  }

  function approach(cur, target, rate, dt) {
    const d = target - cur;
    const step = rate * dt;
    if (Math.abs(d) <= step) return target;
    return cur + Math.sign(d) * step;
  }

  function expSmooth(cur, target, tau, dt) {
    const a = 1 - Math.exp(-dt / tau);
    return cur + (target - cur) * a;
  }

  function yMin() { return Y_PAD; }
  function yMax() { return layout.viewH - Y_PAD; }

  function measureLayout() {
    const w = document.documentElement.clientWidth;
    const h = document.documentElement.clientHeight;
    if (w > 0 && h > 0) {
      layout.viewW = w;
      layout.viewH = h;
      layout.ready = true;
    }
    return layout;
  }

  function strobeOn(ms) {
    const t = ms % STROBE_PERIOD;
    return (t < STROBE_FLASH) || (t >= STROBE_FLASH + STROBE_GAP && t < 2 * STROBE_FLASH + STROBE_GAP);
  }
  function beaconOn(ms) {
    return ((ms + 380) % BEACON_PERIOD) < BEACON_ON;
  }

  function goingLeft(hdg) {
    return Math.cos(hdg) < 0;
  }

  function climbAngleDeg(gamma) {
    return gamma * 180 / Math.PI;
  }

  /* Desired flight-path angle toward a height target, with a gradual level-off. */
  function desiredGamma(y, yTarget, yLo, yHi) {
    let dy = yTarget - y;
    if (y <= yLo + 8 && dy < 0) dy = 0;
    if (y >= yHi - 8 && dy > 0) dy = 0;
    const dist = Math.abs(dy);
    if (dist < 2) return 0;
    const sign = dy < 0 ? 1 : -1;
    if (dist < LEVEL_OFF_Y) return sign * CLIMB_PATH * (dist / LEVEL_OFF_Y);
    return sign * CLIMB_PATH;
  }

  function desiredPitch(gamma) {
    if (gamma > 0.2 * DEG) {
      const k = clamp(gamma / CLIMB_PATH, 0, 1);
      return k * CLIMB_PITCH;
    }
    if (gamma < -0.2 * DEG) {
      const k = clamp(-gamma / CLIMB_PATH, 0, 1);
      return -k * DESC_PITCH;
    }
    return 0;
  }

  function freshState(W, H) {
    const y0 = clamp(H * 0.40, yMin(), yMax());
    return {
      x: -OFF,
      y: y0,
      hdg: 0,
      gamma: 0,
      pitch: 0,
      bank: 0,
      turn: 0,
      wp: null,
      turnDir: 0,
      turnCool: 0,
      turnHdg: null,
      enterBand: 1,
      incoming: true,
      wait: 0,
      rng: mulberry32(SEED),
      scripted: 0
    };
  }

  function firstWaypoints(W, H) {
    const lo = yMin();
    const hi = yMax();
    return [
      /* Gentle climb, a banked 180 at the right, then a gradual level-off. */
      { x: W * 0.72, y: clamp(H * 0.358, lo, hi), kind: 'climb' },
      /* Shallow descent on the way back, so the first half-minute shows climb and descent. */
      { x: W * 0.12, y: clamp(H * 0.445, lo, hi), kind: 'descend' },
      { x: W * 0.55, y: clamp(H * 0.23, lo, hi), kind: 'climb' },
      { x: -OFF - 10, y: clamp(H * 0.23, lo, hi), kind: 'exit' },
      { x: W * 0.70, y: clamp(H * 0.70, lo, hi), kind: 'descend' },
      { x: W * 0.30, y: clamp(H * 0.40, lo, hi), kind: 'uturn' },
      { x: W + OFF + 10, y: clamp(H * 0.36, lo, hi), kind: 'exit' }
    ];
  }

  function pickWaypoint(s, W, H) {
    const script = firstWaypoints(W, H);
    if (s.scripted < script.length) {
      s.wp = script[s.scripted++];
      if (s.wp.kind === 'uturn' && (s.turnCool || 0) > 0 && s.scripted < script.length) {
        s.wp = script[s.scripted++];
      }
      return;
    }
    const r = s.rng;
    const lo = yMin();
    const hi = yMax();
    const roll = r();
    if (roll < 0.16) {
      const leaveLeft = Math.cos(s.hdg) < 0;
      s.wp = {
        x: leaveLeft ? -OFF - 10 : W + OFF + 10,
        y: clamp(s.y + (r() - 0.5) * 80, lo, hi),
        kind: 'exit'
      };
      return;
    }
    const span = hi - lo;
    const low = s.y < lo + 0.32 * span;
    const high = s.y > hi - 0.32 * span;
    let kind;
    if (low && roll < 0.55) kind = 'climb';
    else if (high && roll < 0.55) kind = 'descend';
    else if (roll < 0.34) kind = 'uturn';
    else if (roll < 0.56) kind = 'climb';
    else if (roll < 0.78) kind = 'descend';
    else kind = 'wander';
    let y;
    if (kind === 'climb') y = clamp(s.y - (80 + r() * 110), lo, hi);
    else if (kind === 'descend') y = clamp(s.y + (60 + r() * 80), lo, hi);
    else if (kind === 'uturn') y = clamp(s.y + (r() - 0.5) * 36, lo, hi);
    else y = lo + r() * span;
    let x;
    if (kind === 'uturn') {
      const left = Math.cos(s.hdg) < 0;
      x = left ? Math.max(40, s.x - 30) : Math.min(W - 40, s.x + 30);
    } else {
      x = 36 + r() * (W - 72);
    }
    s.wp = { x, y, kind };
    if (kind === 'uturn') s.wp.turnTo = goingLeft(s.hdg) ? 0 : Math.PI;
  }

  function beginEnter(s, W, H) {
    const fromLeft = s.rng() < 0.5;
    const lo = yMin();
    const hi = yMax();
    s.enterBand = ((s.enterBand || 0) + 1) % 3;
    const span = hi - lo;
    let y;
    if (s.enterBand === 0) y = lo + s.rng() * (span * 0.28);
    else if (s.enterBand === 1) y = lo + span * 0.36 + s.rng() * (span * 0.28);
    else y = lo + span * 0.70 + s.rng() * (span * 0.30);
    y = clamp(y, lo, hi);
    if (Math.abs(y - s.y) < 50) y = clamp(y + (y < (lo+hi)/2 ? 90 : -90), lo, hi);
    s.x = fromLeft ? -OFF : W + OFF;
    s.y = y;
    s.hdg = fromLeft ? 0 : Math.PI;
    s.gamma = 0;
    s.pitch = 0;
    s.bank = 0;
    s.turn = 0;
    s.turnDir = 0;
    s.wait = 0;
    s.incoming = true;
    s.wp = null;
    /* After leaving the screen, drop leftover scripted points so a stale
       climb/descent target is not applied at a new random height. */
    s.scripted = firstWaypoints(W, H).length;
    pickWaypoint(s, W, H);
    if (s.wp) s.wp.y = clamp(s.wp.y, lo, hi);
  }

  function offScreen(s, W) {
    return s.x < -OFF || s.x > W + OFF;
  }

  function step(s, dt, W, H) {
    const lo = yMin();
    const hi = yMax();

    if (s.wait > 0) {
      s.wait -= dt;
      if (s.wait <= 0) beginEnter(s, W, H);
      return s;
    }

    if (!s.wp) pickWaypoint(s, W, H);
    const wp = s.wp;

    /* Height is flown with a rate-limited flight-path angle, never a dive.
       During a yaw toward the camera, hold altitude so the path stays shallow. */
    const gDes = desiredGamma(s.y, wp.y, lo, hi) * sideFactor(s.hdg);
    s.gamma = approach(s.gamma, gDes, GAMMA_RATE, dt);
    s.pitch = expSmooth(s.pitch, desiredPitch(s.gamma), PITCH_TAU, dt);
    if (s.turnCool > 0) s.turnCool = Math.max(0, s.turnCool - dt);

    /* Heading is yaw only. Desired heading is left or right, not the slope to the waypoint. */
    const heightDone = Math.abs(s.y - wp.y) < 12 && Math.abs(s.gamma) < 2.5 * DEG;
    const heightClose = Math.abs(s.y - wp.y) < 22;
    const along = Math.cos(s.hdg) >= 0 ? 0 : Math.PI;
    let aimHdg;
    if (wp.kind === 'uturn') {
      if (wp.turnTo == null) wp.turnTo = goingLeft(s.hdg) ? 0 : Math.PI;
      aimHdg = wp.turnTo;
    } else if ((wp.kind === 'climb' || wp.kind === 'descend') && !heightDone) {
      /* Keep the current direction so a climb can finish. Turn around near an
         edge rather than flying off mid-climb or diving toward the target.
         Skip the edge turn during level-off or just after a 180. */
      /* Start the 180 early enough that the ~61 px turn radius stays on screen. */
      const nearRight = s.x > W - 110 && Math.cos(s.hdg) > 0.3;
      const nearLeft = s.x < 110 && Math.cos(s.hdg) < -0.3;
      const canEdge = !heightDone && (s.turnCool || 0) <= 0;
      if (canEdge && nearRight) aimHdg = Math.PI;
      else if (canEdge && nearLeft) aimHdg = 0;
      else aimHdg = along;
    } else {
      aimHdg = wp.x >= s.x ? 0 : Math.PI;
    }
    /* Do not start a second 180 until the last one has settled. */
    if ((s.turnCool || 0) > 0 && s.turnDir === 0) aimHdg = along;
    if (s.turnDir !== 0 && s.turnHdg != null) aimHdg = s.turnHdg;
    const err = shortest(s.hdg, aimHdg);

    if (s.turnDir === 0 && Math.abs(err) > 8 * DEG) {
      s.turnDir = Math.sign(err) || 1;
      s.turnHdg = aimHdg;
    }
    const aligned = Math.abs(err) < 4 * DEG;
    const sideOn = Math.abs(Math.cos(s.hdg)) > Math.cos(12 * DEG);
    if (s.turnDir !== 0 && aligned && sideOn) {
      s.turnDir = 0;
      s.turnHdg = null;
      s.turnCool = 4;
    }

    let turnCmd;
    if (s.turnDir !== 0) turnCmd = s.turnDir * MAX_TURN;
    else turnCmd = clamp(err * 2.4, -MAX_TURN, MAX_TURN);
    s.turn = turnCmd;
    s.hdg = wrapPi(s.hdg + s.turn * dt);

    const bankTarget = clamp((s.turn / MAX_TURN) * MAX_BANK, -MAX_BANK, MAX_BANK);
    const held = s.turnDir !== 0
      ? Math.sign(s.turnDir || 1) * Math.max(Math.abs(bankTarget), 16)
      : bankTarget;
    s.bank = expSmooth(s.bank, held, BANK_TAU, dt);

    const cG = Math.cos(s.gamma);
    const vx = SPEED * cG * Math.cos(s.hdg);
    const vy = -SPEED * Math.sin(s.gamma);
    s.x += vx * dt;
    s.y += vy * dt;
    s.y = clamp(s.y, lo - 8, hi + 8);

    const closeX = wp.x != null && Math.abs(s.x - wp.x) < 22;
    const passedX = wp.x != null && ((Math.cos(s.hdg) >= 0 && s.x > wp.x) || (Math.cos(s.hdg) < 0 && s.x < wp.x));
    if (wp.kind === 'uturn') {
      if (aligned && sideOn && s.turnDir === 0) pickWaypoint(s, W, H);
    } else if (wp.kind === 'climb' || wp.kind === 'descend') {
      if (heightDone && s.turnDir === 0 && (closeX || passedX || s.x > 40 && s.x < W - 40)) {
        pickWaypoint(s, W, H);
      }
    } else if (wp.kind !== 'exit' && (closeX || passedX) && heightClose && Math.abs(err) < 25 * DEG && s.turnDir === 0) {
      pickWaypoint(s, W, H);
    }

    if (offScreen(s, W) && !s.incoming) {
      if (s.x < -OFF) s.x = -OFF;
      if (s.x > W + OFF) s.x = W + OFF;
      s.wait = 0.85;
      s.wp = null;
      s.turnDir = 0;
      s.bank = 0;
      s.turn = 0;
      s.gamma = 0;
    }
    if (s.x > 8 && s.x < W - 8) s.incoming = false;

    return s;
  }

  function cloneState(s) {
    return {
      x: s.x, y: s.y, hdg: s.hdg, gamma: s.gamma, pitch: s.pitch,
      bank: s.bank, turn: s.turn, wait: s.wait, incoming: s.incoming,
      turnDir: s.turnDir, turnCool: s.turnCool, turnHdg: s.turnHdg, enterBand: s.enterBand, scripted: s.scripted,
      wp: s.wp ? { x: s.wp.x, y: s.wp.y, kind: s.wp.kind, turnTo: s.wp.turnTo } : null,
      rng: s.rng
    };
  }

  function stateAt(t, W, H) {
    const prevW = layout.viewW;
    const prevH = layout.viewH;
    layout.viewW = W;
    layout.viewH = H;
    let s = freshState(W, H);
    pickWaypoint(s, W, H);
    if (t <= 0) {
      layout.viewW = prevW;
      layout.viewH = prevH;
      return s;
    }
    const steps = Math.round(t / STEP);
    for (let i = 0; i < steps; i++) step(s, STEP, W, H);
    layout.viewW = prevW;
    layout.viewH = prevH;
    return s;
  }

  const live = { s: null, running: false, last: 0, clock: 0 };

  function getClock() {
    const hold = document.documentElement.dataset.fxHold === '1';
    const freezeT = document.documentElement.dataset.fxPlaneT;
    if (hold && freezeT != null && freezeT !== '') return parseFloat(freezeT) || 0;
    return live.clock;
  }

  let ghost = null;
  function ensureGhost() {
    if (!overRoot) return null;
    if (!ghost) {
      ghost = rear.cloneNode(true);
      overRoot.appendChild(ghost);
    }
    return ghost;
  }

  function paintOne(el, s, isGhost) {
    if (!el) return;
    const yawDeg = s.hdg * 180 / Math.PI;
    const pitchDeg = s.pitch * 180 / Math.PI;
    /* Nose-up is rotateZ negative when the nose is to the right; after a 180
       yaw the same rotateZ still pitches the nose toward the top of the screen. */
    const pitchVis = -pitchDeg;
    const left = goingLeft(s.hdg);
    const bankVis = left ? s.bank : -s.bank;
    const rig = el.querySelector('.fx-plane-rig') || el;
    el.style.visibility = 'visible';
    el.style.transform = 'translate3d(' + s.x + 'px,' + s.y + 'px,0) translate(-50%,-50%)';
    rig.style.transform = 'perspective(140px) rotateY(' + yawDeg + 'deg) rotateZ(' + pitchVis + 'deg) rotateX(' + bankVis + 'deg)';
    el.classList.toggle('is-port', left);
    el.classList.toggle('is-stbd', !left);
    void isGhost;
  }

  function applyLights(tMs) {
    const onS = strobeOn(tMs);
    const onB = beaconOn(tMs);
    const els = [];
    if (rear) els.push(rear);
    if (ghost) els.push(ghost);
    for (let i = 0; i < els.length; i++) {
      const strobes = els[i].querySelectorAll('.fx-strobe');
      const beacons = els[i].querySelectorAll('.fx-beacon');
      for (let j = 0; j < strobes.length; j++) strobes[j].classList.toggle('is-on', onS);
      for (let j = 0; j < beacons.length; j++) beacons[j].classList.toggle('is-on', onB);
    }
  }

  function paintAt(t) {
    const W = layout.viewW;
    const H = layout.viewH;
    const s = stateAt(t, W, H);
    ensureGhost();
    paintOne(rear, s, false);
    paintOne(ghost, s, true);
    const freezeL = document.documentElement.dataset.fxLightsT;
    const lightsMs = freezeL != null && freezeL !== '' ? parseFloat(freezeL) : t * 1000;
    applyLights(lightsMs);
    return s;
  }

  function tick(now) {
    if (!live.running) return;
    if (document.hidden) {
      live.last = now;
      requestAnimationFrame(tick);
      return;
    }
    if (reduceMotion.matches) {
      rear.style.visibility = 'hidden';
      if (ghost) ghost.style.visibility = 'hidden';
      requestAnimationFrame(tick);
      return;
    }
    const hold = document.documentElement.dataset.fxHold === '1';
    if (!layout.ready) measureLayout();
    if (!live.s) {
      live.s = freshState(layout.viewW, layout.viewH);
      pickWaypoint(live.s, layout.viewW, layout.viewH);
    }
    if (hold) {
      const t = parseFloat(document.documentElement.dataset.fxPlaneT || '0') || 0;
      live.clock = t;
      paintAt(t);
      requestAnimationFrame(tick);
      return;
    }
    if (!live.last) live.last = now;
    let dt = (now - live.last) / 1000;
    live.last = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;
    step(live.s, dt, layout.viewW, layout.viewH);
    live.clock += dt;
    ensureGhost();
    paintOne(rear, live.s, false);
    paintOne(ghost, live.s, true);
    applyLights(now);
    requestAnimationFrame(tick);
  }

  function start() {
    if (live.running) return;
    measureLayout();
    live.running = true;
    live.last = 0;
    requestAnimationFrame(tick);
  }

  function onResize() {
    measureLayout();
  }

  window.addEventListener('resize', onResize);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  window.__fxPlane = {
    SPEED: SPEED,
    CLIMB_PATH: CLIMB_PATH,
    CLIMB_PITCH: CLIMB_PITCH,
    DESC_PITCH: DESC_PITCH,
    GAMMA_RATE: GAMMA_RATE,
    MAX_BANK: MAX_BANK,
    MAX_TURN: MAX_TURN,
    OFF: OFF,
    climbAngleDeg: climbAngleDeg,
    goingLeft: goingLeft,
    stateAt: stateAt,
    layout: function () { measureLayout(); return { viewW: layout.viewW, viewH: layout.viewH }; },
    getClock: getClock
  };
})();
