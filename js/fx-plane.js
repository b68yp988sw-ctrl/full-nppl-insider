/* Home background light aircraft. An original Comco Ikarus C42 glTF, built to
   match the NPPL INSIDER logo, is flown with heading independent of climb angle:
   a 180 is a banked yaw at nearly constant height, and climbs/descents use a
   shallow 5° path with a 5–10° pitch attitude. three.js is not loaded if the
   user prefers reduced motion. */
(function () {
  const SPEED = 30;
  const CLIMB_PATH = 5 * Math.PI / 180;
  const CLIMB_PITCH = 8 * Math.PI / 180;
  const DESC_PITCH = 4 * Math.PI / 180;
  const GAMMA_RATE = 3.5 * Math.PI / 180;
  const PITCH_TAU = 0.42;
  const LEVEL_OFF_Y = 16;
  const MAX_TURN = 25 * Math.PI / 180;
  const MAX_BANK = 25;
  const BANK_TAU = 0.45;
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
  const Z_MAX = 80;
  const PIXEL_RATIO_CAP = 2;
  /* C42 half-span is 4.715 m in model space. 7.388 puts the full span at about
     70 CSS pixels, the same on-screen size as v35. */
  const MODEL_SCALE = 7.388;

  const TIP = { x: 0.132, y: 0.832, z: 4.715 };
  const LIGHT_POS = {
    tail: { x: -4.018, y: -0.168, z: 0 },
    beacon: { x: -3.231, y: 1.058, z: 0 },
    prop: { x: 2.245, y: -0.200, z: 0 }
  };

  /* Body +X nose, +Y up, +Z right. Attitude is yaw about Y by -hdg,
     then pitch about Z, then roll about the nose-tail axis X. That is
     Euler order YZX, the equivalent of the usual YXZ order when +Z is
     forward. Positive bank is a right turn and drops the right wing. */
  function rotateBodyPoint(p, hdg, pitch, bankR) {
    const cb = Math.cos(bankR), sb = Math.sin(bankR);
    const x1 = p.x;
    const y1 = p.y * cb - p.z * sb;
    const z1 = p.y * sb + p.z * cb;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x2 = x1 * cp - y1 * sp;
    const y2 = x1 * sp + y1 * cp;
    const z2 = z1;
    const yaw = -hdg;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    return {
      x: x2 * cy + z2 * sy,
      y: y2,
      z: -x2 * sy + z2 * cy
    };
  }
  function wingTipsWorld(s) {
    const br = (s.bank || 0) * DEG;
    const pitch = s.pitch || 0;
    const hdg = s.hdg || 0;
    return {
      left: rotateBodyPoint({ x: TIP.x, y: TIP.y, z: -TIP.z }, hdg, pitch, br),
      right: rotateBodyPoint({ x: TIP.x, y: TIP.y, z: TIP.z }, hdg, pitch, br)
    };
  }
  /* Inside wing = the wing toward the centre of the turn. Positive bank
     is a right turn, so the right wingtip must sit lower (world Y up). */
  function bankCheck(s, minBank) {
    const bank = s.bank || 0;
    if (Math.abs(bank) < (minBank == null ? 8 : minBank)) return { skip: true };
    const tips = wingTipsWorld(s);
    const rightInside = bank > 0;
    const inside = rightInside ? tips.right : tips.left;
    const outside = rightInside ? tips.left : tips.right;
    return {
      skip: false,
      ok: inside.y < outside.y - 0.05,
      bank: bank,
      inside: rightInside ? 'right' : 'left',
      insideY: inside.y,
      outsideY: outside.y,
      tips: tips
    };
  }


  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const glCanvas = document.getElementById('fx-plane-gl');
  const ghostCanvas = document.getElementById('fx-plane-ghost');
  const overRoot = document.getElementById('app-fx-over');
  if (!glCanvas) return;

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
  function shortest(from, to) { return wrapPi(to - from); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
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
  function goingLeft(hdg) { return Math.cos(hdg) < 0; }
  function climbAngleDeg(gamma) { return gamma * 180 / Math.PI; }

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
    if (gamma > 0.2 * DEG) return clamp(gamma / CLIMB_PATH, 0, 1) * CLIMB_PITCH;
    if (gamma < -0.2 * DEG) return -clamp(-gamma / CLIMB_PATH, 0, 1) * DESC_PITCH;
    return 0;
  }

  function freshState(W, H) {
    const y0 = clamp(H * 0.40, yMin(), yMax());
    return {
      x: -OFF, y: y0, z: 0, hdg: 0, gamma: 0, pitch: 0, bank: 0, turn: 0,
      wp: null, turnDir: 0, turnCool: 0, turnHdg: null, enterBand: 1,
      incoming: true, wait: 0, rng: mulberry32(SEED), scripted: 0
    };
  }

  function firstWaypoints(W, H) {
    const lo = yMin();
    const hi = yMax();
    return [
      { x: W * 0.72, y: clamp(H * 0.358, lo, hi), kind: 'climb' },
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
    if (Math.abs(y - s.y) < 50) y = clamp(y + (y < (lo + hi) / 2 ? 90 : -90), lo, hi);
    s.x = fromLeft ? -OFF : W + OFF;
    s.y = y;
    s.z = 0;
    s.hdg = fromLeft ? 0 : Math.PI;
    s.gamma = 0;
    s.pitch = 0;
    s.bank = 0;
    s.turn = 0;
    s.turnDir = 0;
    s.turnHdg = null;
    s.wait = 0;
    s.incoming = true;
    s.wp = null;
    s.scripted = firstWaypoints(W, H).length;
    pickWaypoint(s, W, H);
    if (s.wp) s.wp.y = clamp(s.wp.y, lo, hi);
  }

  function offScreen(s, W) { return s.x < -OFF || s.x > W + OFF; }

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

    const gDes = desiredGamma(s.y, wp.y, lo, hi) * sideFactor(s.hdg);
    s.gamma = approach(s.gamma, gDes, GAMMA_RATE, dt);
    s.pitch = expSmooth(s.pitch, desiredPitch(s.gamma), PITCH_TAU, dt);
    if (s.turnCool > 0) s.turnCool = Math.max(0, s.turnCool - dt);

    const heightDone = Math.abs(s.y - wp.y) < 12 && Math.abs(s.gamma) < 2.5 * DEG;
    const heightClose = Math.abs(s.y - wp.y) < 22;
    const along = Math.cos(s.hdg) >= 0 ? 0 : Math.PI;
    let aimHdg;
    if (wp.kind === 'uturn') {
      if (wp.turnTo == null) wp.turnTo = goingLeft(s.hdg) ? 0 : Math.PI;
      aimHdg = wp.turnTo;
    } else if ((wp.kind === 'climb' || wp.kind === 'descend') && !heightDone) {
      const nearRight = s.x > W - 110 && Math.cos(s.hdg) > 0.3;
      const nearLeft = s.x < 110 && Math.cos(s.hdg) < -0.3;
      const canEdge = !heightDone && (s.turnCool || 0) <= 0;
      if (canEdge && nearRight) aimHdg = Math.PI;
      else if (canEdge && nearLeft) aimHdg = 0;
      else aimHdg = along;
    } else {
      aimHdg = wp.x >= s.x ? 0 : Math.PI;
    }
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
    const vz = SPEED * cG * Math.sin(s.hdg);
    s.x += vx * dt;
    s.y += vy * dt;
    s.z += vz * dt;
    s.y = clamp(s.y, lo - 8, hi + 8);
    if (Math.abs(Math.sin(s.hdg)) < 0.25) s.z = approach(s.z, 0, 22, dt);
    s.z = clamp(s.z, -Z_MAX, Z_MAX);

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
      s.turnHdg = null;
      s.bank = 0;
      s.turn = 0;
      s.gamma = 0;
      s.z = 0;
    }
    if (s.x > 8 && s.x < W - 8) s.incoming = false;
    return s;
  }

  function cloneState(s) {
    return {
      x: s.x, y: s.y, z: s.z, hdg: s.hdg, gamma: s.gamma, pitch: s.pitch,
      bank: s.bank, turn: s.turn, wait: s.wait, incoming: s.incoming,
      turnDir: s.turnDir, turnCool: s.turnCool, turnHdg: s.turnHdg,
      enterBand: s.enterBand, scripted: s.scripted,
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
    if (t > 0) {
      const steps = Math.round(t / STEP);
      for (let i = 0; i < steps; i++) step(s, STEP, W, H);
    }
    layout.viewW = prevW;
    layout.viewH = prevH;
    return s;
  }

  const live = { s: null, running: false, last: 0, clock: 0 };
  const perf = { frames: 0, sum: 0, max: 0, last: 0, samples: [] };

  function getClock() {
    const hold = document.documentElement.dataset.fxHold === '1';
    const freezeT = document.documentElement.dataset.fxPlaneT;
    if (hold && freezeT != null && freezeT !== '') return parseFloat(freezeT) || 0;
    return live.clock;
  }

  /* ---------- 3D microlight (C42-style, logo colours) ---------- */
  function makeGlowTex(THREE, rgb, inner) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.18, inner);
    grd.addColorStop(0.45, rgb);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function makeFinTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 128);
    const grd = g.createLinearGradient(0, 0, 0, 128);
    grd.addColorStop(0, '#d8d9de');
    grd.addColorStop(0.5, '#c4c6cc');
    grd.addColorStop(1, '#b3b5bb');
    g.fillStyle = grd;
    g.beginPath();
    if (g.roundRect) g.roundRect(0, 8, 512, 112, 8);
    else g.rect(0, 8, 512, 112);
    g.fill();
    g.fillStyle = '#1a1a1a';
    g.font = 'bold 78px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('NPPL', 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  function makePropDiscTex(THREE) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 256);
    const grd = g.createRadialGradient(128, 128, 8, 128, 128, 128);
    grd.addColorStop(0, 'rgba(230,230,226,0.00)');
    grd.addColorStop(0.22, 'rgba(220,220,216,0.03)');
    grd.addColorStop(0.62, 'rgba(210,210,206,0.07)');
    grd.addColorStop(0.88, 'rgba(205,205,200,0.05)');
    grd.addColorStop(1, 'rgba(200,200,196,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(128, 128, 128, 0, Math.PI * 2);
    g.fill();
    g.translate(128, 128);
    function blade(rot, alpha, thick) {
      g.save();
      g.rotate(rot);
      g.fillStyle = 'rgba(210,208,202,' + alpha + ')';
      g.beginPath();
      g.ellipse(0, 0, 118, thick, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    blade(0.38, 0.22, 7);
    blade(0.38 + 0.12, 0.08, 11);
    blade(0.38 - 0.12, 0.08, 11);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function makeWingTex(THREE) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#c6c5cb';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = 'rgba(70,70,78,0.32)';
    g.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const x = (i / 8) * 256;
      g.beginPath();
      g.moveTo(x, 4);
      g.lineTo(x, 60);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(8, 32);
    g.lineTo(248, 32);
    g.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(4, 1);
    tex.needsUpdate = true;
    return tex;
  }

  function makeRoomEnvironment(THREE) {
    /* High-contrast studio: bright zenith, dark ground, a few hard highlight
       panels so polished metal reads like chrome, with dark lower reflections. */
    const env = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(30, 32, 16);
    const cols = new Float32Array(domeGeo.attributes.position.count * 3);
    const pos = domeGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 30;
      let r, g, b;
      if (y > 0.15) {
        const t = Math.min(1, (y - 0.15) / 0.85);
        r = 0.62 + 0.38 * t;
        g = 0.66 + 0.34 * t;
        b = 0.72 + 0.28 * t;
      } else if (y > -0.15) {
        const t = (y + 0.15) / 0.30;
        r = 0.16 + 0.46 * t;
        g = 0.16 + 0.50 * t;
        b = 0.18 + 0.54 * t;
      } else {
        const t = Math.max(0, (y + 1) / 0.85);
        r = 0.03 + 0.08 * t;
        g = 0.03 + 0.08 * t;
        b = 0.035 + 0.09 * t;
      }
      cols[i * 3] = r; cols[i * 3 + 1] = g; cols[i * 3 + 2] = b;
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const dome = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({
      side: THREE.BackSide, vertexColors: true, depthWrite: false
    }));
    env.add(dome);
    const panel = new THREE.PlaneGeometry(1, 1);
    function lightPanel(x, y, z, w, h, rx, ry, intensity) {
      const m = new THREE.Mesh(panel, new THREE.MeshBasicMaterial({
        color: new THREE.Color().setScalar(intensity), side: THREE.DoubleSide
      }));
      m.position.set(x, y, z);
      m.scale.set(w, h, 1);
      m.rotation.set(rx, ry, 0);
      env.add(m);
    }
    /* Softboxes for tight chrome highlights */
    lightPanel(-8, 12, 6, 7, 3, -0.6, 0.4, 6.5);
    lightPanel(9, 10, -4, 5, 2.4, -0.4, -0.5, 4.0);
    lightPanel(0, 16, 0, 8, 2, 1.2, 0, 8.0);
    lightPanel(-4, 3, 12, 3, 6, 0, 0, 2.2);
    return env;
  }

  function loadEnvironment(THREE, renderer) {
    /* Equirect of a dark studio with the logo's purple-blue nebula and tight
       softboxes, so polished metal picks up the same highlight colour and placement. */
    const pmrem = new THREE.PMREMGenerator(renderer);
    const url = new URL('assets/models/studio-nebula-env.jpg?v=v37-20261130-plane-c42-exact', document.baseURI).href;
    return new Promise(function (resolve) {
      new THREE.TextureLoader().load(
        url,
        function (tex) {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          const envTex = pmrem.fromEquirectangular(tex).texture;
          tex.dispose();
          pmrem.dispose();
          resolve(envTex);
        },
        undefined,
        function () {
          const envSc = makeRoomEnvironment(THREE);
          const envTex = pmrem.fromScene(envSc, 0.04).texture;
          envSc.traverse(function (o) {
            if (o.geometry) o.geometry.dispose();
            if (o.material) o.material.dispose();
          });
          pmrem.dispose();
          resolve(envTex);
        }
      );
    });
  }

  function prepMap(tex, THREE, renderer) {
    if (!tex) return;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
  }

  function toPhysical(m, THREE) {
    if (m.isMeshPhysicalMaterial) return m;
    const p = new THREE.MeshPhysicalMaterial();
    p.name = m.name;
    p.color.copy(m.color);
    p.map = m.map;
    p.normalMap = m.normalMap;
    p.roughnessMap = m.roughnessMap;
    p.metalnessMap = m.metalnessMap;
    p.metalness = m.metalness;
    p.roughness = m.roughness;
    p.envMapIntensity = m.envMapIntensity;
    p.transparent = m.transparent;
    p.opacity = m.opacity;
    p.side = m.side;
    p.alphaTest = m.alphaTest;
    p.depthWrite = m.depthWrite;
    p.emissive = m.emissive ? m.emissive.clone() : p.emissive;
    p.emissiveIntensity = m.emissiveIntensity || 0;
    p.emissiveMap = m.emissiveMap;
    return p;
  }


  function loadAircraft(THREE, GLTFLoader, renderer) {
    const root = new THREE.Group();
    const url = new URL('assets/models/c42-ikarus.glb?v=v37-20261130-plane-c42-exact', document.baseURI).href;
    const loader = new GLTFLoader();
    return loader.loadAsync(url).then(function (gltf) {
      const model = gltf.scene;
      let glbProp = null;
      model.traverse(function (o) {
        if (o.name === 'PropDisc') glbProp = o;
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const next = [];
          mats.forEach(function (m) {
            if (!m) return;
            const n = m.name || '';
            if (n === 'PolishedMetal' || n === 'SpatMetal') {
              m = toPhysical(m, THREE);
              /* Mid-light silver sampled from the logo highlights; the dark
                 belly and tight highlights come from the studio environment. */
              m.color.set('#cfd2d8');
              m.metalness = 1;
              m.roughness = m.roughnessMap ? 1 : 0.08;
              m.envMapIntensity = 1.85;
              m.clearcoat = 0.16;
              m.clearcoatRoughness = 0.08;
              m.anisotropy = 0.72;
              m.anisotropyRotation = 0;
              prepMap(m.map, THREE, renderer);
              prepMap(m.normalMap, THREE, renderer);
              prepMap(m.roughnessMap, THREE, renderer);
              m.needsUpdate = true;
            } else if (n === 'Glass') {
              m.color.set('#0a1418');
              m.transparent = true;
              m.opacity = 0.42;
              m.metalness = 0.06;
              m.roughness = 0.05;
              m.depthWrite = false;
              m.side = THREE.DoubleSide;
              m.envMapIntensity = 2.2;
              m.needsUpdate = true;
            } else if (n === 'Frame') {
              /* Logo window frames are near-black, not silver. */
              m.color.set('#0c0c0e');
              m.metalness = 0.15;
              m.roughness = 0.48;
              m.envMapIntensity = 0.4;
              m.needsUpdate = true;
            } else if (n.indexOf('NPPL') !== -1) {
              m.color.set('#0a0a0b');
              m.transparent = true;
              m.alphaTest = 0.4;
              m.depthWrite = true;
              m.side = THREE.DoubleSide;
              m.emissive = new THREE.Color('#1c1c1e');
              m.emissiveIntensity = 0.5;
              m.polygonOffset = true;
              m.polygonOffsetFactor = -1;
              m.polygonOffsetUnits = -1;
              prepMap(m.map, THREE, renderer);
              m.needsUpdate = true;
            } else if (n === 'PropDisc') {
              m.transparent = true;
              m.depthWrite = false;
              m.opacity = 0.08;
              m.metalness = 0;
              m.roughness = 0.8;
              m.envMapIntensity = 0.04;
              m.needsUpdate = true;
            } else if (n === 'PropBlade') {
              m.transparent = true;
              m.depthWrite = false;
              m.opacity = 0.16;
              m.needsUpdate = true;
            } else if (n === 'Rubber') {
              m.color.set('#111114');
              m.metalness = 0;
              m.roughness = 0.7;
              m.needsUpdate = true;
            }
            next.push(m);
          });
          if (Array.isArray(o.material)) o.material = next;
          else if (next.length) o.material = next[0];
          if (o.geometry && !o.geometry.attributes.tangent) {
            try { o.geometry.computeTangents(); } catch (e) { /* n-gons skipped */ }
          }
        }
      });
      root.add(model);

      const discMat = new THREE.MeshStandardMaterial({
        map: makePropDiscTex(THREE),
        color: 0xffffff,
        transparent: true,
        opacity: 0.08,
        metalness: 0.0,
        roughness: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
        envMapIntensity: 0.04
      });
      let prop;
      if (glbProp) {
        /* Keep the official 1.72 m disc, but swap in a faint motion-blur texture. */
        prop = glbProp;
        prop.material = discMat;
        if (prop.scale) {
          /* Disc mesh is already 0.86 m radius; do not enlarge it. */
        }
      } else {
        prop = new THREE.Mesh(new THREE.CircleGeometry(0.86, 48), discMat);
        prop.rotation.y = Math.PI / 2;
        prop.position.set(LIGHT_POS.prop.x, LIGHT_POS.prop.y, LIGHT_POS.prop.z);
        root.add(prop);
      }

      function glow(color, css, size) {
        const mat = new THREE.SpriteMaterial({
          map: makeGlowTex(THREE, css, color),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const spr = new THREE.Sprite(mat);
        spr.scale.set(size, size, 1);
        root.add(spr);
        return spr;
      }
      const lights = {
        red: glow('#ff2a2a', 'rgba(255,40,40,0.85)', 0.95),
        green: glow('#22f050', 'rgba(40,255,70,0.85)', 0.95),
        white: glow('#f4f7ff', 'rgba(240,245,255,0.8)', 0.80),
        strobeL: glow('#ffffff', 'rgba(255,255,255,0.95)', 1.38),
        strobeR: glow('#ffffff', 'rgba(255,255,255,0.95)', 1.38),
        beacon: glow('#ff1a1a', 'rgba(255,20,20,0.95)', 0.90)
      };
      lights.red.position.set(TIP.x, TIP.y, -TIP.z);
      lights.green.position.set(TIP.x, TIP.y, TIP.z);
      lights.strobeL.position.set(TIP.x, TIP.y + 0.06, -TIP.z);
      lights.strobeR.position.set(TIP.x, TIP.y + 0.06, TIP.z);
      lights.white.position.set(LIGHT_POS.tail.x, LIGHT_POS.tail.y, LIGHT_POS.tail.z);
      lights.beacon.position.set(LIGHT_POS.beacon.x, LIGHT_POS.beacon.y, LIGHT_POS.beacon.z);
      lights.strobeL.scale.set(0.01, 0.01, 1);
      lights.strobeR.scale.set(0.01, 0.01, 1);
      lights.beacon.scale.set(0.01, 0.01, 1);

      const tipMarkerL = new THREE.Object3D();
      const tipMarkerR = new THREE.Object3D();
      tipMarkerL.position.set(TIP.x, TIP.y, -TIP.z);
      tipMarkerR.position.set(TIP.x, TIP.y, TIP.z);
      root.add(tipMarkerL);
      root.add(tipMarkerR);

      root.scale.setScalar(MODEL_SCALE);
      return { root: root, prop: prop, lights: lights, tips: { left: tipMarkerL, right: tipMarkerR } };
    });
  }

  /* Nested yaw / pitch / bank so each axis stays in body frame. */
  function buildRig(THREE, modelRoot) {
    const world = new THREE.Group();
    const yawG = new THREE.Group();
    const pitchG = new THREE.Group();
    const bankG = new THREE.Group();
    world.add(yawG);
    yawG.add(pitchG);
    pitchG.add(bankG);
    bankG.add(modelRoot);
    return { world: world, yawG: yawG, pitchG: pitchG, bankG: bankG };
  }

  let THREE = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let rig = null;
  let ac = null;
  let ghostCtx = null;
  let threeFailed = false;

  function setLight(spr, on, onSize, offSize) {
    if (!spr) return;
    const s = on ? onSize : offSize;
    spr.scale.set(s, s, 1);
    spr.material.opacity = on ? 1 : (offSize > 0.2 ? 0.85 : 0);
    spr.visible = on || offSize > 0.2;
  }

  function applyLights(ms) {
    if (!ac) return;
    const L = ac.lights;
    /* Sizes are in unscaled model metres, then multiplied by MODEL_SCALE.
       Chosen to match the v34 on-screen glow (old size * 1.47 / 5.556). */
    setLight(L.red, true, 0.72, 0.72);
    setLight(L.green, true, 0.72, 0.72);
    setLight(L.white, true, 0.60, 0.60);
    const sOn = strobeOn(ms);
    const bOn = beaconOn(ms);
    setLight(L.strobeL, sOn, 1.20, 0.003);
    setLight(L.strobeR, sOn, 1.20, 0.003);
    setLight(L.beacon, bOn, 0.84, 0.003);
  }

  function fitCamera() {
    if (!camera || !renderer) return;
    const W = layout.viewW;
    const H = layout.viewH;
    const fov = 28;
    const dist = (H / 2) / Math.tan((fov * Math.PI / 180) / 2);
    camera.fov = fov;
    camera.aspect = W / H;
    camera.near = Math.max(40, dist - 400);
    camera.far = dist + 400;
    camera.position.set(W / 2, H / 2, dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(W / 2, H / 2, 0);
    camera.updateProjectionMatrix();
    const pr = Math.min(PIXEL_RATIO_CAP, window.devicePixelRatio || 1);
    renderer.setPixelRatio(pr);
    renderer.setSize(W, H, false);
    glCanvas.style.width = W + 'px';
    glCanvas.style.height = H + 'px';
    if (ghostCanvas) {
      ghostCanvas.width = Math.round(W * pr);
      ghostCanvas.height = Math.round(H * pr);
      ghostCanvas.style.width = W + 'px';
      ghostCanvas.style.height = H + 'px';
      ghostCtx = ghostCanvas.getContext('2d');
    }
  }

  function paintState(s, lightsMs, t) {
    if (!renderer || !rig || !s) return;
    const W = layout.viewW;
    const H = layout.viewH;
    rig.world.position.set(s.x, H - s.y, s.z || 0);
    rig.yawG.rotation.y = -s.hdg;
    rig.pitchG.rotation.z = s.pitch;
    /* Positive bank is a right turn: roll about the body +X (nose-tail)
       axis after yaw and pitch, which drops the right (starboard) wing. */
    rig.bankG.rotation.x = s.bank * DEG;
    if (ac && ac.prop) ac.prop.rotation.x = (t || 0) * 18;
    applyLights(lightsMs);
    renderer.render(scene, camera);
    if (ghostCtx && ghostCanvas) {
      ghostCtx.clearRect(0, 0, ghostCanvas.width, ghostCanvas.height);
      ghostCtx.drawImage(glCanvas, 0, 0, ghostCanvas.width, ghostCanvas.height);
    }
  }

  function paintAt(t) {
    const W = layout.viewW;
    const H = layout.viewH;
    const s = stateAt(t, W, H);
    const freezeL = document.documentElement.dataset.fxLightsT;
    const lightsMs = freezeL != null && freezeL !== '' ? parseFloat(freezeL) : t * 1000;
    paintState(s, lightsMs, t);
    return s;
  }

  function isHome() {
    return document.body.getAttribute('data-route') === 'home';
  }

  function tick(now) {
    if (!live.running) return;
    requestAnimationFrame(tick);
    if (document.hidden) {
      live.last = now;
      return;
    }
    if (reduceMotion.matches) return;
    if (!isHome()) return;
    if (live.studio) return;
    const t0 = performance.now();
    if (!layout.ready) measureLayout();
    if (!live.s) {
      live.s = freshState(layout.viewW, layout.viewH);
      pickWaypoint(live.s, layout.viewW, layout.viewH);
    }
    const hold = document.documentElement.dataset.fxHold === '1';
    if (hold) {
      const t = parseFloat(document.documentElement.dataset.fxPlaneT || '0') || 0;
      live.clock = t;
      paintAt(t);
    } else {
      if (!live.last) live.last = now;
      let dt = (now - live.last) / 1000;
      live.last = now;
      if (dt > 0.05) dt = 0.05;
      if (dt < 0) dt = 0;
      step(live.s, dt, layout.viewW, layout.viewH);
      live.clock += dt;
      const lightsMs = now;
      paintState(live.s, lightsMs, live.clock);
    }
    const ms = performance.now() - t0;
    perf.frames++;
    perf.sum += ms;
    if (ms > perf.max) perf.max = ms;
    perf.last = ms;
    if (perf.samples.length < 400) perf.samples.push(ms);
    else {
      perf.samples.shift();
      perf.samples.push(ms);
    }
  }

  function startLoop() {
    if (live.running) return;
    measureLayout();
    fitCamera();
    live.running = true;
    live.last = 0;
    requestAnimationFrame(tick);
  }

  async function initThree(mod, GLTFLoader) {
    THREE = mod;
    scene = new THREE.Scene();
    scene.fog = null;
    camera = new THREE.PerspectiveCamera(28, 390 / 844, 50, 2500);
    scene.add(camera);
    const camFill = new THREE.DirectionalLight(0xf4f6fa, 0.12);
    camFill.position.set(0.15, 0.25, 1);
    camera.add(camFill);
    renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      stencil: false
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    /* Keep scene lights modest so the environment map can provide the chrome
       highlights; a strong hemisphere light was flattening the metal. */
    const hemi = new THREE.HemisphereLight(0xe8eef6, 0x121218, 0.22);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xf4f6fb, 0.48);
    key.position.set(-0.55, 0.85, 1.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xb8a0e0, 0.22);
    rim.position.set(0.6, 0.35, -0.85);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xdde3ee, 0.14);
    fill.position.set(0.8, 0.15, 0.45);
    scene.add(fill);
    const bounce = new THREE.DirectionalLight(0x1a1a20, 0.04);
    bounce.position.set(0.1, -1, 0.35);
    scene.add(bounce);
    scene.environment = await loadEnvironment(THREE, renderer);
    ac = await loadAircraft(THREE, GLTFLoader, renderer);
    rig = buildRig(THREE, ac.root);
    scene.add(rig.world);
    measureLayout();
    fitCamera();
    startLoop();
  }

  function boot() {
    if (reduceMotion.matches) return;
    if (threeFailed || renderer) return;
    const url = new URL('js/vendor/three/three.module.min.js', document.baseURI).href;
    const loaderUrl = new URL('js/vendor/three/GLTFLoader.js', document.baseURI).href;
    import(url).then(function (mod) {
      return import(loaderUrl).then(function (L) {
        return initThree(mod, L.GLTFLoader);
      });
    }).catch(function (err) {
      threeFailed = true;
      console.warn('NPPL plane: three.js failed to load', err);
    });
  }

  function onResize() {
    measureLayout();
    if (renderer) fitCamera();
  }

  window.addEventListener('resize', onResize);
  reduceMotion.addEventListener('change', function () {
    if (reduceMotion.matches) {
      if (glCanvas) glCanvas.style.display = 'none';
      if (ghostCanvas) ghostCanvas.style.display = 'none';
    } else {
      if (glCanvas) glCanvas.style.display = '';
      if (ghostCanvas) ghostCanvas.style.display = '';
      boot();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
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
    getClock: getClock,
    wingTipsWorld: wingTipsWorld,
    bankCheck: bankCheck,
    rotateBodyPoint: rotateBodyPoint,
    TIP: TIP,
    MODEL_SCALE: MODEL_SCALE,
    getWingTipsLive: function () {
      if (!THREE || !ac || !ac.tips) return null;
      const l = new THREE.Vector3();
      const r = new THREE.Vector3();
      ac.tips.left.getWorldPosition(l);
      ac.tips.right.getWorldPosition(r);
      return { left: { x: l.x, y: l.y, z: l.z }, right: { x: r.x, y: r.y, z: r.z } };
    },
    resetPerf: function () {
      perf.frames = 0; perf.sum = 0; perf.max = 0; perf.last = 0; perf.samples = [];
    },
    studioPose: function (side) {
      if (!rig || !ac || !camera || !renderer) return { error: 'not ready' };
      const W = layout.viewW, H = layout.viewH;
      if (!live.studio) {
        const hidden = [];
        function hide(el) {
          if (!el) return;
          hidden.push([el, el.style.visibility]);
          el.style.visibility = 'hidden';
        }
        hide(document.getElementById('app-fx-over'));
        hide(document.getElementById('main'));
        hide(document.getElementById('app-clock'));
        document.querySelectorAll('#home-head, header, #app-bar, #tab-bar, nav, .app-tabs, .th-grid, #pwa-install-hint, #splash, .app-fx-space, .app-clock').forEach(hide);
        const fx = document.getElementById('app-fx');
        if (fx) {
          hidden.push([fx, null, fx.style.backgroundImage, fx.style.background]);
          fx.style.backgroundImage = 'none';
          fx.style.background = '#000';
        }
        document.body.style.background = '#000';
        document.documentElement.style.background = '#000';
        window.__fxStudioSaved = {
          scale: ac.root.scale.x,
          camZ: camera.position.z,
          camY: camera.position.y,
          hidden: hidden
        };
      }
      live.studio = true;
      ac.root.scale.setScalar(27.2);
      const fov = camera.fov;
      const dist = (H / 2) / Math.tan((fov * Math.PI / 180) / 2);
      rig.world.position.set(W / 2, H / 2 - 4, 0);
      /* 3/4 from slightly below (stbd/port, like the logo) or a steeper front 3/4. */
      let yaw3q = 40 * DEG;
      if (side === 'front' || side === 'front-port') yaw3q = 58 * DEG;
      if (side === 'port' || side === 'front-port') rig.yawG.rotation.y = Math.PI - yaw3q;
      else rig.yawG.rotation.y = -yaw3q;
      rig.pitchG.rotation.z = 4 * DEG;
      rig.bankG.rotation.x = 0;
      const camDrop = (side === 'front' || side === 'front-port') ? 360 : 420;
      camera.position.set(W / 2, H / 2 - camDrop, dist);
      camera.up.set(0, 1, 0);
      camera.lookAt(W / 2, H / 2 - 4, 0);
      camera.updateProjectionMatrix();
      if (ac.lights) {
        ['red','green','white','strobeL','strobeR','beacon'].forEach(function (k) {
          if (ac.lights[k]) ac.lights[k].visible = false;
        });
      }
      renderer.render(scene, camera);
      return { ok: true, side: side, camZ: camera.position.z };
    },
    studioRestore: function () {
      live.studio = false;
      if (ac && ac.lights) {
        ['red','green','white','strobeL','strobeR','beacon'].forEach(function (k) {
          if (ac.lights[k]) ac.lights[k].visible = true;
        });
      }
      const saved = window.__fxStudioSaved;
      if (saved && ac) ac.root.scale.setScalar(saved.scale || MODEL_SCALE);
      if (saved && saved.hidden) {
        saved.hidden.forEach(function (item) {
          const el = item[0];
          if (!el) return;
          if (item[1] != null) el.style.visibility = item[1];
          if (item.length > 2) {
            if (item[2] != null) el.style.backgroundImage = item[2];
            if (item[3] != null) el.style.background = item[3];
          }
        });
      }
      document.body.style.background = '';
      document.documentElement.style.background = '';
      fitCamera();
      return { ok: true };
    },
    getPerf: function () {
      const n = perf.samples.length || 1;
      const arr = perf.samples.slice().sort(function (a, b) { return a - b; });
      const mean = perf.frames ? perf.sum / perf.frames : 0;
      const p95 = arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.95))] : 0;
      return {
        frames: perf.frames,
        meanMs: +mean.toFixed(3),
        p95Ms: +p95.toFixed(3),
        maxMs: +perf.max.toFixed(3),
        lastMs: +perf.last.toFixed(3),
        sampleN: arr.length
      };
    }
  };
})();
