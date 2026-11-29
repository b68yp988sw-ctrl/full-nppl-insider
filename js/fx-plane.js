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
    c.width = 128;
    c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#c7c8c4';
    g.fillRect(0, 0, 128, 64);
    g.fillStyle = '#3a3a3a';
    g.font = 'bold 28px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('NPPL', 64, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function buildMicrolight(THREE) {
    const root = new THREE.Group();
    const silver = new THREE.MeshPhongMaterial({ color: 0xd8d9d5, specular: 0x9a9a96, shininess: 52, emissive: 0x2c2c2a, emissiveIntensity: 0.28 });
    const silverDark = new THREE.MeshPhongMaterial({ color: 0xb0b1ad, specular: 0x666660, shininess: 40, emissive: 0x222220, emissiveIntensity: 0.22 });
    const silverLite = new THREE.MeshPhongMaterial({ color: 0xe4e5e1, specular: 0xb0b0aa, shininess: 58, emissive: 0x323230, emissiveIntensity: 0.3 });
    const glass = new THREE.MeshPhongMaterial({ color: 0x14161c, specular: 0x8899aa, shininess: 90, transparent: true, opacity: 0.92 });
    const rubber = new THREE.MeshPhongMaterial({ color: 0x1a1a1a, specular: 0x222222, shininess: 12 });
    const strutMat = new THREE.MeshPhongMaterial({ color: 0x8e8f8b, specular: 0x555550, shininess: 30 });
    const discMat = new THREE.MeshBasicMaterial({
      color: 0xe8e8e4, transparent: true, opacity: 0.48,
      side: THREE.DoubleSide, depthWrite: false
    });
    const finMat = new THREE.MeshPhongMaterial({
      color: 0xc8c9c5, specular: 0x7a7a78, shininess: 48, map: makeFinTexture(THREE)
    });

    function add(mesh, parent) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      (parent || root).add(mesh);
      return mesh;
    }

    /* Spinner and cowling at the nose (+X). */
    add(new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), silverLite)).position.set(11.3, 0.15, 0);
    const cowl = add(new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.35, 3.2, 12), silver));
    cowl.rotation.z = Math.PI / 2;
    cowl.position.set(9.4, 0.1, 0);
    const intake = add(new THREE.Mesh(new THREE.CircleGeometry(0.55, 10), rubber));
    intake.rotation.y = Math.PI / 2;
    intake.position.set(11.95, -0.35, 0);

    /* Cabin pod. */
    const cabin = add(new THREE.Mesh(new THREE.SphereGeometry(2.85, 12, 10), silver));
    cabin.scale.set(1.55, 1.05, 0.95);
    cabin.position.set(4.4, 0.35, 0);
    const belly = add(new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), silverDark));
    belly.scale.set(1.8, 0.7, 0.85);
    belly.position.set(4.2, -0.7, 0);

    /* Dark cabin windows (both sides + windscreen). */
    const winL = add(new THREE.Mesh(new THREE.SphereGeometry(1.55, 10, 8), glass));
    winL.scale.set(1.35, 0.85, 0.42);
    winL.position.set(4.6, 1.15, 1.55);
    const winR = add(new THREE.Mesh(new THREE.SphereGeometry(1.55, 10, 8), glass));
    winR.scale.set(1.35, 0.85, 0.42);
    winR.position.set(4.6, 1.15, -1.55);
    const windscreen = add(new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), glass));
    windscreen.scale.set(0.55, 0.9, 1.15);
    windscreen.position.set(7.15, 1.15, 0);

    /* Rear taper and tail boom. */
    const taper = add(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 2.1, 4.2, 10), silver));
    taper.rotation.z = Math.PI / 2;
    taper.position.set(0.4, 0.15, 0);
    const boom = add(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 13.2, 8), silverDark));
    boom.rotation.z = Math.PI / 2;
    boom.position.set(-6.4, 0.25, 0);

    /* High wing with a slight dihedral, plus a centre pylon. */
    const pylon = add(new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.6, 0.7), silverDark));
    pylon.position.set(4.2, 2.6, 0);
    const wingL = add(new THREE.Mesh(new THREE.BoxGeometry(7.0, 1.5, 23.2), silverLite));
    wingL.position.set(4.0, 4.85, 11.6);
    wingL.rotation.x = -2.2 * DEG;
    const wingR = add(new THREE.Mesh(new THREE.BoxGeometry(7.0, 1.5, 23.2), silverLite));
    wingR.position.set(4.0, 4.85, -11.6);
    wingR.rotation.x = 2.2 * DEG;
    const leL = add(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 23.2, 8), silverLite));
    leL.rotation.x = Math.PI / 2;
    leL.position.set(7.3, 4.85, 11.6);
    const leR = add(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 23.2, 8), silverLite));
    leR.rotation.x = Math.PI / 2;
    leR.position.set(7.3, 4.85, -11.6);

    /* V-struts, fuselage to mid-wing. */
    function strut(zSign) {
      const len = 14.2;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, len, 5), strutMat);
      const a = new THREE.Vector3(3.2, 0.2, 1.5 * zSign);
      const b = new THREE.Vector3(3.6, 4.6, 12.2 * zSign);
      st.position.copy(a).add(b).multiplyScalar(0.5);
      st.lookAt(b);
      st.rotateX(Math.PI / 2);
      add(st);
    }
    strut(1);
    strut(-1);

    /* Fin, tailplane. */
    const fin = add(new THREE.Mesh(new THREE.BoxGeometry(3.6, 6.4, 0.45), finMat));
    fin.position.set(-12.8, 3.2, 0);
    fin.rotation.z = 8 * DEG;
    const tail = add(new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.45, 10.4), silverLite));
    tail.position.set(-12.6, 0.7, 0);

    /* Tricycle gear. */
    function wheel(x, y, z) {
      const tyre = add(new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.32, 6, 10), rubber));
      tyre.rotation.y = Math.PI / 2;
      tyre.position.set(x, y, z);
      const hub = add(new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.3, 8), silverLite));
      hub.rotation.z = Math.PI / 2;
      hub.position.set(x, y, z);
    }
    const noseLeg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.6, 5), strutMat));
    noseLeg.position.set(8.2, -1.7, 0);
    noseLeg.rotation.z = 8 * DEG;
    wheel(8.35, -3.15, 0);
    const mlegL = add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 3.0, 5), strutMat));
    mlegL.position.set(3.0, -1.6, 1.7);
    mlegL.rotation.z = -12 * DEG;
    mlegL.rotation.x = 18 * DEG;
    wheel(2.7, -3.2, 2.35);
    const mlegR = add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 3.0, 5), strutMat));
    mlegR.position.set(3.0, -1.6, -1.7);
    mlegR.rotation.z = -12 * DEG;
    mlegR.rotation.x = -18 * DEG;
    wheel(2.7, -3.2, -2.35);

    /* Propeller disc + spinner already at the nose. */
    const prop = add(new THREE.Mesh(new THREE.CircleGeometry(4.3, 24), discMat));
    prop.rotation.y = Math.PI / 2;
    prop.position.set(12.15, 0.15, 0);
    const propRim = add(new THREE.Mesh(new THREE.TorusGeometry(4.25, 0.12, 5, 24), silverLite));
    propRim.rotation.y = Math.PI / 2;
    propRim.position.set(12.15, 0.15, 0);

    /* Navigation lights sit on the real wingtips and tail. */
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
    /* Left wingtip = port = red; right wingtip = starboard = green.
       Body +Z is the right wing. */
    /* +Z is the right (starboard) wing: green. -Z is the left (port) wing: red. */
    lights.red.position.set(4.0, 4.85, -23.6);
    lights.green.position.set(4.0, 4.85, 23.6);
    lights.strobeL.position.set(4.0, 5.1, -23.6);
    lights.strobeR.position.set(4.0, 5.1, 23.6);
    lights.white.position.set(-14.5, 0.7, 0);
    lights.beacon.position.set(-12.4, 6.5, 0);
    lights.strobeL.scale.set(0.01, 0.01, 1);
    lights.strobeR.scale.set(0.01, 0.01, 1);
    lights.beacon.scale.set(0.01, 0.01, 1);

    /* Overall size: about 32 px nose-to-tail in side view. */
    root.scale.setScalar(0.95);
    return { root: root, prop: prop, lights: lights };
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
    /* Positive bank (a turn that increases heading, nose toward the camera
       when flying right) drops the right wing, +Z. */
    rig.bankG.rotation.x = -(s.bank * DEG);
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
    const hemi = new THREE.HemisphereLight(0xd8e0ee, 0x2a2430, 1.05);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff6ea, 1.15);
    key.position.set(-0.4, 0.8, 1);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc0c8d8, 0.55);
    fill.position.set(0.6, 0.25, 0.5);
    scene.add(fill);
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
