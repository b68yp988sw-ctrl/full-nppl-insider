/* Home background light aircraft. A real 3D microlight (three.js, vendored)
   is flown with heading independent of climb angle: a 180 is a banked yaw at
   nearly constant height, and climbs/descents use a shallow 5° path with a
   5–10° pitch attitude. three.js is not loaded if the user prefers reduced motion. */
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

  const TIP = { x: 4.4, y: 5.15, z: 23.8 };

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
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 128);
    grd.addColorStop(0, '#e2e1e6');
    grd.addColorStop(1, '#c4c3c9');
    g.clearRect(0, 0, 256, 128);
    g.fillStyle = '#1a1a1a';
    g.font = 'bold 48px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('NPPL', 128, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    tex.needsUpdate = true;
    return tex;
  }

  function makePropDiscTex(THREE) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    grd.addColorStop(0, 'rgba(232,232,228,0.04)');
    grd.addColorStop(0.18, 'rgba(228,228,224,0.07)');
    grd.addColorStop(0.48, 'rgba(220,220,214,0.22)');
    grd.addColorStop(0.82, 'rgba(214,212,206,0.34)');
    grd.addColorStop(0.94, 'rgba(210,208,202,0.16)');
    grd.addColorStop(1, 'rgba(210,208,202,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(128, 128, 128, 0, Math.PI * 2);
    g.fill();
    g.translate(128, 128);
    g.rotate(0.4);
    g.fillStyle = 'rgba(214,212,204,0.14)';
    g.beginPath();
    g.ellipse(0, 0, 120, 16, 0, 0, Math.PI * 2);
    g.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function buildMicrolight(THREE) {
    const root = new THREE.Group();
    const silver = new THREE.MeshStandardMaterial({
      color: 0xe0dfe4, metalness: 0.42, roughness: 0.32, envMapIntensity: 0.9,
      emissive: 0x2a2a2c, emissiveIntensity: 0.22
    });
    const silverLite = new THREE.MeshStandardMaterial({
      color: 0xeeedf2, metalness: 0.4, roughness: 0.28, envMapIntensity: 0.95,
      emissive: 0x303032, emissiveIntensity: 0.25
    });
    const silverDark = new THREE.MeshStandardMaterial({
      color: 0xc4c3c8, metalness: 0.4, roughness: 0.4, envMapIntensity: 0.8,
      emissive: 0x1c1c1e, emissiveIntensity: 0.16
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x2c3038, metalness: 0.25, roughness: 0.14,
      transparent: true, opacity: 0.82, envMapIntensity: 0.9,
      side: THREE.DoubleSide, depthWrite: true
    });
    const spatMat = new THREE.MeshStandardMaterial({
      color: 0x32312e, metalness: 0.48, roughness: 0.4, envMapIntensity: 0.7
    });
    const rubber = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a, metalness: 0.08, roughness: 0.84
    });
    const strutMat = new THREE.MeshStandardMaterial({
      color: 0x9a9a9e, metalness: 0.62, roughness: 0.34
    });
    const discMat = new THREE.MeshStandardMaterial({
      map: makePropDiscTex(THREE),
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      metalness: 0.05,
      roughness: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 0.15
    });
    const finMat = new THREE.MeshStandardMaterial({
      color: 0xd4d3d8, metalness: 0.68, roughness: 0.3,
      map: makeFinTexture(THREE), envMapIntensity: 1.0,
      side: THREE.DoubleSide
    });

    function add(mesh, parent) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      (parent || root).add(mesh);
      return mesh;
    }

    function addLathe(points, segs, mat) {
      const geo = new THREE.LatheGeometry(points, segs);
      const mesh = add(new THREE.Mesh(geo, mat));
      mesh.rotation.z = -Math.PI / 2;
      return mesh;
    }

    /* Smooth fuselage: spinner, cowl, cabin barrel, taper, boom. Lathed about the long axis. */
    const fusePts = [
      new THREE.Vector2(0.02, 13.55),
      new THREE.Vector2(0.85, 13.2),
      new THREE.Vector2(1.12, 12.85),
      new THREE.Vector2(2.05, 11.6),
      new THREE.Vector2(2.28, 10.5),
      new THREE.Vector2(2.35, 9.4),
      new THREE.Vector2(2.45, 7.6),
      new THREE.Vector2(2.55, 6.0),
      new THREE.Vector2(2.50, 4.2),
      new THREE.Vector2(2.15, 2.2),
      new THREE.Vector2(1.35, 0.4),
      new THREE.Vector2(0.72, -2.2),
      new THREE.Vector2(0.50, -5.5),
      new THREE.Vector2(0.44, -9.2),
      new THREE.Vector2(0.42, -12.6),
      new THREE.Vector2(0.38, -13.6)
    ];
    addLathe(fusePts, 20, silver);

    /* Slightly fuller belly under the cabin. */
    const belly = add(new THREE.Mesh(new THREE.SphereGeometry(2.35, 14, 10), silverDark));
    belly.scale.set(1.85, 0.62, 0.92);
    belly.position.set(4.6, -0.85, 0);

    /* Cabin roof fairing that meets the wing. */
    const roof = add(new THREE.Mesh(new THREE.SphereGeometry(2.2, 14, 10), silver));
    roof.scale.set(1.7, 0.72, 0.95);
    roof.position.set(4.5, 1.35, 0);

    /* Greenhouse canopy: one cabin bubble and a raked windscreen, like the logo. */
    const canopy = add(new THREE.Mesh(new THREE.SphereGeometry(2.05, 16, 12), glass));
    canopy.scale.set(1.55, 0.92, 1.02);
    canopy.position.set(4.7, 1.32, 0);
    const windscreen = add(new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 12), glass));
    windscreen.scale.set(0.7, 1.0, 1.12);
    windscreen.position.set(7.05, 1.32, 0);
    windscreen.rotation.z = -16 * DEG;

    /* High wing: airfoil extruded along the span, rounded tips, slight dihedral. */
    function airfoilShape() {
      const s = new THREE.Shape();
      s.moveTo(3.4, 0);
      s.quadraticCurveTo(1.3, 0.95, -2.15, 0.7);
      s.quadraticCurveTo(-3.7, 0.08, -3.35, -0.12);
      s.quadraticCurveTo(-2.15, -0.55, 1.3, -0.48);
      s.quadraticCurveTo(2.7, -0.16, 3.4, 0);
      return s;
    }
    const wingGeo = new THREE.ExtrudeGeometry(airfoilShape(), {
      depth: 46.8,
      steps: 1,
      bevelEnabled: true,
      bevelThickness: 0.22,
      bevelSize: 0.22,
      bevelSegments: 2,
      curveSegments: 10
    });
    wingGeo.translate(0, 0, -23.4);
    const wing = add(new THREE.Mesh(wingGeo, silverLite));
    /* LE of the airfoil is at negative local X; yaw 180° so it points to the nose. */
    wing.rotation.y = Math.PI;
    wing.position.set(TIP.x, TIP.y, 0);
    const tipL = add(new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), silverLite));
    tipL.scale.set(1.6, 0.7, 1.05);
    tipL.position.set(TIP.x, TIP.y, -TIP.z + 0.35);
    const tipR = add(new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), silverLite));
    tipR.scale.set(1.6, 0.7, 1.05);
    tipR.position.set(TIP.x, TIP.y, TIP.z - 0.35);

    /* Short pylon from cabin roof to the wing. */
    const pylon = add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.7, 0.55), silverDark));
    pylon.position.set(4.3, 3.55, 0);

    /* Single lift strut each side, fuselage to mid-wing. */
    function strut(zSign) {
      const a = new THREE.Vector3(3.3, -0.05, 1.55 * zSign);
      const b = new THREE.Vector3(3.7, TIP.y - 0.35, 12.4 * zSign);
      const len = a.distanceTo(b);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, len, 6), strutMat);
      st.position.copy(a).add(b).multiplyScalar(0.5);
      st.lookAt(b);
      st.rotateX(Math.PI / 2);
      add(st);
    }
    strut(1);
    strut(-1);

    /* Fin shaped like the logo: slightly swept leading edge, rounded top. */
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0.15);
    finShape.lineTo(3.15, 0.15);
    finShape.lineTo(2.35, 5.85);
    finShape.quadraticCurveTo(1.55, 6.45, 0.85, 5.7);
    finShape.lineTo(0.15, 0.9);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.32, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 1, curveSegments: 6, steps: 1
    });
    finGeo.translate(0, 0, -0.16);
    const fin = add(new THREE.Mesh(finGeo, silver));
    fin.position.set(-13.55, 0.2, 0);
    const decalTex = makeFinTexture(THREE);
    const decalMat = new THREE.MeshStandardMaterial({
      map: decalTex, transparent: true, metalness: 0.2, roughness: 0.45,
      emissive: 0x111111, emissiveIntensity: 0.1, side: THREE.DoubleSide
    });
    function decal(z, flip) {
      const d = add(new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.15), decalMat));
      d.position.set(-11.7, 3.15, z);
      if (flip) d.rotation.y = Math.PI;
    }
    decal(0.22, false);
    decal(-0.22, true);
    /* The logo also carries NPPL on the rear fuselage. */
    const fuseTex = makeFinTexture(THREE);
    const fuseMat = new THREE.MeshStandardMaterial({
      map: fuseTex, transparent: true, metalness: 0.15, roughness: 0.5,
      emissive: 0x111111, emissiveIntensity: 0.08, side: THREE.DoubleSide
    });
    const fuseL = add(new THREE.Mesh(new THREE.PlaneGeometry(5.8, 1.9), fuseMat));
    fuseL.position.set(-3.5, 0.35, 1.15);
    const fuseR = add(new THREE.Mesh(new THREE.PlaneGeometry(5.8, 1.9), fuseMat));
    fuseR.position.set(-3.5, 0.35, -1.15);
    fuseR.rotation.y = Math.PI;

    /* Tailplane, logo-like rectangular slab with rounded tips. */
    const tail = add(new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.32, 9.6), silverLite));
    tail.position.set(-12.35, 0.72, 0);
    const htL = add(new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), silverLite));
    htL.scale.set(2.2, 0.7, 1);
    htL.position.set(-12.35, 0.72, -4.8);
    const htR = add(new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), silverLite));
    htR.scale.set(2.2, 0.7, 1);
    htR.position.set(-12.35, 0.72, 4.8);

    /* Tricycle gear with the logo's dark teardrop spats. */
    function spat(x, y, z, yaw) {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 10), spatMat);
      body.scale.set(1.55, 0.82, 0.68);
      body.position.set(0.05, 0.12, 0);
      grp.add(body);
      const aft = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.55, 10), spatMat);
      aft.rotation.z = Math.PI / 2;
      aft.position.set(-1.15, 0.16, 0);
      grp.add(aft);
      const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.2, 6, 12), rubber);
      tyre.rotation.y = Math.PI / 2;
      tyre.position.set(0.12, -0.52, 0);
      grp.add(tyre);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.22, 8), silverDark);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(0.12, -0.52, 0);
      grp.add(hub);
      grp.position.set(x, y, z);
      if (yaw) grp.rotation.y = yaw;
      root.add(grp);
      return grp;
    }
    const noseLeg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.7, 6), strutMat));
    noseLeg.position.set(8.35, -1.55, 0);
    noseLeg.rotation.z = 10 * DEG;
    spat(8.55, -3.05, 0, 0);
    const mlegL = add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.05, 6), strutMat));
    mlegL.position.set(3.05, -1.55, 1.65);
    mlegL.rotation.z = -10 * DEG;
    mlegL.rotation.x = 16 * DEG;
    spat(2.75, -3.15, 2.35, 0);
    const mlegR = add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.05, 6), strutMat));
    mlegR.position.set(3.05, -1.55, -1.65);
    mlegR.rotation.z = -10 * DEG;
    mlegR.rotation.x = -16 * DEG;
    spat(2.75, -3.15, -2.35, 0);

    /* Spinner already in the lathe; add a brighter cap and a soft spinning disc. */
    const spinner = add(new THREE.Mesh(new THREE.SphereGeometry(1.12, 14, 10), silverLite));
    spinner.scale.set(1.05, 0.92, 0.92);
    spinner.position.set(12.95, 0.12, 0);
    const prop = add(new THREE.Mesh(new THREE.CircleGeometry(4.35, 32), discMat));
    prop.rotation.y = Math.PI / 2;
    prop.position.set(13.15, 0.12, 0);

    /* Navigation lights on the real wingtips and tail. */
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
      red: glow('#ff2a2a', 'rgba(255,40,40,0.85)', 3.6),
      green: glow('#22f050', 'rgba(40,255,70,0.85)', 3.6),
      white: glow('#f4f7ff', 'rgba(240,245,255,0.8)', 3.0),
      strobeL: glow('#ffffff', 'rgba(255,255,255,0.95)', 5.2),
      strobeR: glow('#ffffff', 'rgba(255,255,255,0.95)', 5.2),
      beacon: glow('#ff1a1a', 'rgba(255,20,20,0.95)', 3.4)
    };
    /* Left wingtip = port = red (−Z). Right wingtip = starboard = green (+Z). */
    lights.red.position.set(TIP.x, TIP.y, -TIP.z);
    lights.green.position.set(TIP.x, TIP.y, TIP.z);
    lights.strobeL.position.set(TIP.x, TIP.y + 0.25, -TIP.z);
    lights.strobeR.position.set(TIP.x, TIP.y + 0.25, TIP.z);
    lights.white.position.set(-13.7, 0.72, 0);
    lights.beacon.position.set(-11.7, 6.45, 0);
    lights.strobeL.scale.set(0.01, 0.01, 1);
    lights.strobeR.scale.set(0.01, 0.01, 1);
    lights.beacon.scale.set(0.01, 0.01, 1);

    const tipMarkerL = new THREE.Object3D();
    const tipMarkerR = new THREE.Object3D();
    tipMarkerL.position.set(TIP.x, TIP.y, -TIP.z);
    tipMarkerR.position.set(TIP.x, TIP.y, TIP.z);
    root.add(tipMarkerL);
    root.add(tipMarkerR);

    /* Overall size: about 32 px nose-to-tail in side view. */
    root.scale.setScalar(1.05);
    return { root: root, prop: prop, lights: lights, tips: { left: tipMarkerL, right: tipMarkerR } };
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
    setLight(L.red, true, 3.6, 3.6);
    setLight(L.green, true, 3.6, 3.6);
    setLight(L.white, true, 3.0, 3.0);
    const sOn = strobeOn(ms);
    const bOn = beaconOn(ms);
    setLight(L.strobeL, sOn, 6.0, 0.01);
    setLight(L.strobeR, sOn, 6.0, 0.01);
    setLight(L.beacon, bOn, 4.2, 0.01);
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

  function initThree(mod) {
    THREE = mod;
    scene = new THREE.Scene();
    scene.fog = null;
    camera = new THREE.PerspectiveCamera(28, 390 / 844, 50, 2500);
    scene.add(camera);
    const camFill = new THREE.DirectionalLight(0xf4f6fa, 0.8);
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
    renderer.toneMappingExposure = 1.12;
    const hemi = new THREE.HemisphereLight(0xeef1f6, 0x3a3540, 1.05);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff4e6, 1.55);
    key.position.set(-0.55, 0.85, 1.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xc8d4ee, 0.7);
    rim.position.set(0.6, 0.35, -0.85);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xdde3ee, 0.55);
    fill.position.set(0.8, 0.15, 0.45);
    scene.add(fill);
    const bounce = new THREE.DirectionalLight(0xd8d4e0, 0.55);
    bounce.position.set(0.1, -1, 0.35);
    scene.add(bounce);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envSc = new THREE.Scene();
    envSc.add(new THREE.HemisphereLight(0xe8eef8, 0x3a3240, 1.2));
    const envKey = new THREE.DirectionalLight(0xfff0dd, 1.0);
    envKey.position.set(-1, 2, 1);
    envSc.add(envKey);
    scene.environment = pmrem.fromScene(envSc, 0.06).texture;
    pmrem.dispose();
    ac = buildMicrolight(THREE);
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
    import(url).then(initThree).catch(function (err) {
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
      live.studio = true;
      const W = layout.viewW, H = layout.viewH;
      const hidden = [];
      function hide(el) {
        if (!el) return;
        hidden.push([el, el.style.visibility]);
        el.style.visibility = 'hidden';
      }
      hide(document.getElementById('app-fx-over'));
      hide(document.getElementById('main'));
      document.querySelectorAll('#home-head, header, #app-bar, #tab-bar, nav, .app-tabs, .th-grid, #pwa-install-hint, #splash').forEach(hide);
      const fx = document.getElementById('app-fx');
      if (fx) {
        hidden.push([fx, null, fx.style.backgroundImage, fx.style.background]);
        fx.style.backgroundImage = 'none';
        fx.style.background = '#000';
      }
      document.body.style.background = '#000';
      document.documentElement.style.background = '#000';
      const saved = {
        scale: ac.root.scale.x,
        camZ: camera.position.z,
        camY: camera.position.y,
        hidden: hidden
      };
      window.__fxStudioSaved = saved;
      ac.root.scale.setScalar(7.2);
      const fov = camera.fov;
      const dist = (H / 2) / Math.tan((fov * Math.PI / 180) / 2);
      rig.world.position.set(W / 2, H / 2 - 4, 0);
      /* 3/4 view from slightly below, like the logo photograph. */
      const yaw3q = 28 * DEG;
      rig.yawG.rotation.y = (side === 'port') ? Math.PI - yaw3q : -yaw3q;
      rig.pitchG.rotation.z = 4 * DEG;
      rig.bankG.rotation.x = 0;
      camera.position.set(W / 2, H / 2 - 140, dist);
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
      if (saved && ac) ac.root.scale.setScalar(saved.scale || 1.05);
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
