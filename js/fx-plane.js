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
  const MODEL_SCALE = 1.47;

  const TIP = { x: 5.2, y: 3.28, z: 23.8 };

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
    const env = new THREE.Scene();
    env.position.y = -3.5;
    const geometry = new THREE.BoxGeometry();
    geometry.deleteAttribute('uv');
    const roomMaterial = new THREE.MeshStandardMaterial({ side: THREE.BackSide });
    const boxMaterial = new THREE.MeshStandardMaterial();
    const mainLight = new THREE.PointLight(0xffffff, 900, 28, 2);
    mainLight.position.set(0.418, 16.199, 0.300);
    env.add(mainLight);
    const room = new THREE.Mesh(geometry, roomMaterial);
    room.position.set(-0.757, 13.219, 0.717);
    room.scale.set(31.713, 28.305, 28.591);
    env.add(room);
    const boxes = new THREE.InstancedMesh(geometry, boxMaterial, 6);
    const transform = new THREE.Object3D();
    const boxPose = [
      [-10.906, 2.009, 1.846, 0, -0.195, 0, 2.328, 7.905, 4.651],
      [-5.607, -0.754, -0.758, 0, 0.994, 0, 1.970, 1.534, 3.955],
      [6.167, 0.857, 7.803, 0, 0.561, 0, 3.927, 6.285, 3.687],
      [-2.017, 0.018, 6.124, 0, 0.333, 0, 2.002, 4.566, 2.064],
      [2.291, -0.756, -2.621, 0, -0.286, 0, 1.546, 1.552, 1.496],
      [-2.193, -0.369, -5.547, 0, 0.516, 0, 3.875, 3.487, 2.986]
    ];
    for (let i = 0; i < 6; i++) {
      const p = boxPose[i];
      transform.position.set(p[0], p[1], p[2]);
      transform.rotation.set(p[3], p[4], p[5]);
      transform.scale.set(p[6], p[7], p[8]);
      transform.updateMatrix();
      boxes.setMatrixAt(i, transform.matrix);
    }
    env.add(boxes);
    function area(intensity) {
      return new THREE.MeshLambertMaterial({
        color: 0x000000, emissive: 0xffffff, emissiveIntensity: intensity
      });
    }
    const lights = [
      [-16.116, 14.37, 8.208, 0.1, 2.428, 2.739, 50],
      [-16.109, 18.021, -8.207, 0.1, 2.425, 2.751, 50],
      [14.904, 12.198, -1.832, 0.15, 4.265, 6.331, 17],
      [-0.462, 8.89, 14.520, 4.38, 5.441, 0.088, 43],
      [3.235, 11.486, -12.541, 2.5, 2.0, 0.1, 20],
      [0.0, 20.0, 0.0, 1.0, 0.1, 1.0, 100]
    ];
    for (let i = 0; i < lights.length; i++) {
      const p = lights[i];
      const m = new THREE.Mesh(geometry, area(p[6]));
      m.position.set(p[0], p[1], p[2]);
      m.scale.set(p[3], p[4], p[5]);
      env.add(m);
    }
    return env;
  }

  function buildMicrolight(THREE) {
    const root = new THREE.Group();
    const silver = new THREE.MeshStandardMaterial({
      color: 0xa8a8ae, metalness: 0.82, roughness: 0.26, envMapIntensity: 1.25
    });
    const silverLite = new THREE.MeshStandardMaterial({
      color: 0xb4b4ba, metalness: 0.82, roughness: 0.24, envMapIntensity: 1.3,
      map: makeWingTex(THREE)
    });
    const silverPolished = new THREE.MeshStandardMaterial({
      color: 0xc0c0c6, metalness: 0.88, roughness: 0.14, envMapIntensity: 1.35
    });
    const silverDark = new THREE.MeshStandardMaterial({
      color: 0x9a9aa0, metalness: 0.78, roughness: 0.36, envMapIntensity: 1.0
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x151a22, metalness: 0.55, roughness: 0.06,
      transparent: true, opacity: 0.62, envMapIntensity: 1.35,
      side: THREE.DoubleSide, depthWrite: true
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0xc9c9cf, metalness: 0.82, roughness: 0.28, envMapIntensity: 1.1
    });
    const spatMat = new THREE.MeshStandardMaterial({
      color: 0x2a2928, metalness: 0.55, roughness: 0.38, envMapIntensity: 0.8
    });
    const rubber = new THREE.MeshStandardMaterial({
      color: 0x141414, metalness: 0.08, roughness: 0.86
    });
    const strutMat = new THREE.MeshStandardMaterial({
      color: 0xb0b0b6, metalness: 0.75, roughness: 0.32, envMapIntensity: 1.0
    });
    const intakeMat = new THREE.MeshStandardMaterial({
      color: 0x0a0a0c, metalness: 0.2, roughness: 0.7
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      color: 0x1a1c20, metalness: 0.1, roughness: 0.8
    });
    const discMat = new THREE.MeshStandardMaterial({
      map: makePropDiscTex(THREE),
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      metalness: 0.05,
      roughness: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 0.08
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

    /* Circular cowling just behind the spinner, blending into the cabin pod. */
    const cowlPts = [
      new THREE.Vector2(0.95, 12.50),
      new THREE.Vector2(1.50, 12.25),
      new THREE.Vector2(1.80, 11.70),
      new THREE.Vector2(1.82, 11.05),
      new THREE.Vector2(1.60, 10.40)
    ];
    const cowl = addLathe(cowlPts, 24, silverPolished);
    cowl.position.set(0, 0.48, 0);

    /* Lower metal hull: a long capsule sitting under the greenhouse, so the
       upper front is glass rather than a chrome ball. */
    const cabin = add(new THREE.Mesh(new THREE.CapsuleGeometry(1.62, 4.2, 8, 24), silver));
    cabin.rotation.z = -Math.PI / 2;
    cabin.scale.set(1.05, 1, 1.02);
    cabin.position.set(7.10, 0.52, 0);

    /* Boom tapers smoothly out of the rear of the cabin, still with some depth
       where the NPPL lettering sits, then slims toward the tail. */
    const boomPts = [
      new THREE.Vector2(1.62, 4.35),
      new THREE.Vector2(1.38, 2.00),
      new THREE.Vector2(1.18, -0.40),
      new THREE.Vector2(1.02, -3.60),
      new THREE.Vector2(0.88, -7.20),
      new THREE.Vector2(0.68, -11.20),
      new THREE.Vector2(0.52, -13.50),
      new THREE.Vector2(0.40, -14.45)
    ];
    const boom = addLathe(boomPts, 20, silver);
    boom.scale.set(1, 1.15, 1.0);
    boom.position.set(0, 0.18, 0);

    /* Dark cooling intake under the front of the cowling, behind the spinner. */
    const intakeHole = add(new THREE.Mesh(new THREE.CircleGeometry(0.28, 16), intakeMat));
    intakeHole.rotation.y = Math.PI / 2;
    intakeHole.position.set(12.50, -0.38, 0);
    const intakeRing = add(new THREE.Mesh(new THREE.RingGeometry(0.28, 0.38, 16), silverDark));
    intakeRing.rotation.y = Math.PI / 2;
    intakeRing.position.set(12.49, -0.38, 0);

    /* Pointed polished spinner at the very nose, ahead of the cowl. Tip is the most forward point. */
    const spinPts = [
      new THREE.Vector2(0.012, 1.45),
      new THREE.Vector2(0.18, 1.28),
      new THREE.Vector2(0.48, 0.95),
      new THREE.Vector2(0.80, 0.50),
      new THREE.Vector2(0.92, 0.16),
      new THREE.Vector2(0.86, 0.0)
    ];
    const spinner = addLathe(spinPts, 20, silverPolished);
    spinner.position.set(12.50, 0.48, 0);

    /* Side-by-side seats and a dash, faintly visible through the greenhouse. */
    const seatL = add(new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.25, 1.15), interiorMat));
    seatL.position.set(6.15, 0.70, 0.62);
    const seatR = add(new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.25, 1.15), interiorMat));
    seatR.position.set(6.15, 0.70, -0.62);
    const dash = add(new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.65, 2.4), interiorMat));
    dash.position.set(8.55, 1.20, 0);

    /* Framed greenhouse: a raked windscreen to the wing leading edge, and
       trapezoid side windows that form the upper cabin — not a box on a tube. */
    function bar(w, h, d, x, y, z, rx, ry, rz) {
      const m = add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat));
      m.position.set(x, y, z);
      if (rx) m.rotation.x = rx;
      if (ry) m.rotation.y = ry;
      if (rz) m.rotation.z = rz;
      return m;
    }
    const rake = -38 * DEG;
    const screen = add(new THREE.Mesh(new THREE.PlaneGeometry(3.20, 2.45), glass));
    screen.position.set(10.15, 2.20, 0);
    screen.rotation.y = Math.PI / 2;
    screen.rotation.z = rake;

    function rakedBar(len, thick, zOff) {
      const m = add(new THREE.Mesh(new THREE.BoxGeometry(thick, len, thick), frameMat));
      m.position.set(10.15, 2.20, zOff);
      m.rotation.z = rake;
      return m;
    }
    rakedBar(2.50, 0.09, 1.58);
    rakedBar(2.50, 0.09, -1.58);
    const sill = add(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.20), frameMat));
    sill.position.set(11.20, 1.22, 0);
    sill.rotation.z = rake;
    const header = add(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.20), frameMat));
    header.position.set(9.05, 3.20, 0);
    header.rotation.z = rake;

    function sideWindow(zSign) {
      const z = 1.68 * zSign;
      const shape = new THREE.Shape();
      shape.moveTo(11.05, 1.22);
      shape.lineTo(8.95, 3.20);
      shape.lineTo(5.15, 3.20);
      shape.lineTo(5.15, 1.12);
      shape.closePath();
      const pane = add(new THREE.Mesh(new THREE.ShapeGeometry(shape), glass));
      pane.position.set(0, 0, z);
      const roofBar = add(new THREE.Mesh(new THREE.BoxGeometry(3.50, 0.08, 0.08), frameMat));
      roofBar.position.set(7.10, 3.20, z);
      const sillBar = add(new THREE.Mesh(new THREE.BoxGeometry(5.40, 0.08, 0.08), frameMat));
      sillBar.position.set(8.10, 1.17, z);
      bar(0.09, 2.05, 0.09, 8.95, 2.16, z, 0, 0, rake);
      bar(0.09, 2.08, 0.09, 5.15, 2.16, z, 0, 0, 0);
      bar(0.07, 2.08, 0.07, 7.10, 2.16, z, 0, 0, 0);
    }
    sideWindow(1);
    sideWindow(-1);

    /* Thin fairing from the greenhouse roof into the wing root. */
    const fairing = add(new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.28, 3.2), silver));
    fairing.position.set(7.2, 3.22, 0);

    /* High wing: thin airfoil, slight dihedral, two halves, flat-cut tips. */
    function airfoilShape() {
      const s = new THREE.Shape();
      s.moveTo(3.15, 0);
      s.quadraticCurveTo(1.15, 0.32, -2.05, 0.24);
      s.quadraticCurveTo(-3.25, 0.03, -3.05, -0.05);
      s.quadraticCurveTo(-2.05, -0.22, 1.15, -0.16);
      s.quadraticCurveTo(2.55, -0.05, 3.15, 0);
      return s;
    }
    const halfSpan = 23.4;
    const wingGeo = new THREE.ExtrudeGeometry(airfoilShape(), {
      depth: halfSpan,
      steps: 1,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 1,
      curveSegments: 10
    });
    /* Origin at mid-chord. Leading edge (shape x = 3.15) sits at the
       windscreen header (world x ≈ 8.05) and the wing rests on the roof. */
    const WING_X = 5.90;
    const dihedral = 2.6 * DEG;
    const wingL = add(new THREE.Mesh(wingGeo.clone(), silverLite));
    wingL.scale.z = -1;
    wingL.rotation.x = dihedral;
    wingL.position.set(WING_X, TIP.y, 0);
    const wingR = add(new THREE.Mesh(wingGeo, silverLite));
    wingR.rotation.x = -dihedral;
    wingR.position.set(WING_X, TIP.y, 0);
    const rootFair = add(new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.42, 3.0), silver));
    rootFair.position.set(WING_X, TIP.y - 0.08, 0);

    /* Lift strut: lower fuselage just behind the cabin to mid-span under the wing. Well clear of the prop. */
    function strut(zSign) {
      const a = new THREE.Vector3(4.15, -0.70, 1.35 * zSign);
      const b = new THREE.Vector3(5.35, TIP.y - 0.32, 11.6 * zSign);
      const len = a.distanceTo(b);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, len, 8), strutMat);
      st.position.copy(a).add(b).multiplyScalar(0.5);
      st.lookAt(b);
      st.rotateX(Math.PI / 2);
      add(st);
    }
    strut(1);
    strut(-1);

    /* Swept fin with a rounded top, and a thin tailplane of realistic chord. */
    const finShape = new THREE.Shape();
    finShape.moveTo(0.0, 0.1);
    finShape.lineTo(2.85, 0.1);
    finShape.lineTo(2.05, 5.55);
    finShape.quadraticCurveTo(1.35, 6.15, 0.7, 5.45);
    finShape.lineTo(0.12, 0.85);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.28, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04,
      bevelSegments: 1, curveSegments: 8, steps: 1
    });
    finGeo.translate(0, 0, -0.14);
    const fin = add(new THREE.Mesh(finGeo, silver));
    fin.position.set(-13.85, 0.15, 0);

    const decalTex = makeFinTexture(THREE);
    const decalMat = new THREE.MeshStandardMaterial({
      map: decalTex, transparent: true, metalness: 0.15, roughness: 0.45,
      side: THREE.FrontSide, depthWrite: false
    });
    function finDecal(z, flip) {
      const d = add(new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.1), decalMat));
      d.position.set(-12.15, 3.05, z);
      if (flip) d.rotation.y = Math.PI;
    }
    finDecal(0.18, false);
    finDecal(-0.18, true);

    const fuseTex = makeFinTexture(THREE);
    const fuseMat = new THREE.MeshStandardMaterial({
      map: fuseTex, transparent: true, metalness: 0.15, roughness: 0.5,
      side: THREE.DoubleSide, depthWrite: false
    });
    const fuseL = add(new THREE.Mesh(new THREE.PlaneGeometry(5.0, 1.55), fuseMat));
    fuseL.position.set(-6.2, 0.62, 0.95);
    const fuseR = add(new THREE.Mesh(new THREE.PlaneGeometry(5.0, 1.55), fuseMat));
    fuseR.position.set(-6.2, 0.62, -0.95);
    fuseR.rotation.y = Math.PI;

    const htShape = new THREE.Shape();
    htShape.moveTo(1.45, 0);
    htShape.quadraticCurveTo(0.5, 0.12, -1.15, 0.08);
    htShape.quadraticCurveTo(-1.55, 0, -1.15, -0.07);
    htShape.quadraticCurveTo(0.5, -0.1, 1.45, 0);
    const htGeo = new THREE.ExtrudeGeometry(htShape, {
      depth: 9.4, steps: 1, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05,
      bevelSegments: 1, curveSegments: 6
    });
    htGeo.translate(0, 0, -4.7);
    const tail = add(new THREE.Mesh(htGeo, silverLite));
    tail.rotation.y = Math.PI;
    tail.position.set(-13.05, 0.62, 0);

    /* Tricycle gear: straight thin nose leg, angled spring main legs, teardrop spats. */
    function spatAt(x, y, z) {
      const grp = new THREE.Group();
      const pts = [
        new THREE.Vector2(0.02, 1.45),
        new THREE.Vector2(0.22, 1.15),
        new THREE.Vector2(0.48, 0.45),
        new THREE.Vector2(0.55, 0.0),
        new THREE.Vector2(0.50, -0.65),
        new THREE.Vector2(0.28, -0.95),
        new THREE.Vector2(0.02, -1.12)
      ];
      const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 16), spatMat);
      body.rotation.z = -Math.PI / 2;
      grp.add(body);
      const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 6, 12), rubber);
      tyre.rotation.y = Math.PI / 2;
      tyre.position.set(0.05, -0.48, 0);
      grp.add(tyre);
      grp.position.set(x, y, z);
      root.add(grp);
      return grp;
    }
    const noseLeg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.45, 8), strutMat));
    noseLeg.position.set(9.85, -1.45, 0);
    noseLeg.rotation.z = 6 * DEG;
    spatAt(9.95, -2.80, 0);

    function mainLeg(zSign) {
      const a = new THREE.Vector3(5.15, -0.80, 0.70 * zSign);
      const b = new THREE.Vector3(4.55, -2.90, 2.35 * zSign);
      const len = a.distanceTo(b);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, len, 8), strutMat);
      leg.position.copy(a).add(b).multiplyScalar(0.5);
      leg.lookAt(b);
      leg.rotateX(Math.PI / 2);
      add(leg);
      spatAt(b.x, b.y + 0.12, b.z);
    }
    mainLeg(1);
    mainLeg(-1);

    /* Propeller disc: faint blur with two ghosted blades, just behind the spinner tip. */
    const prop = add(new THREE.Mesh(new THREE.CircleGeometry(4.15, 32), discMat));
    prop.rotation.y = Math.PI / 2;
    prop.position.set(14.00, 0.48, 0);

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
    lights.red.position.set(TIP.x, TIP.y, -TIP.z);
    lights.green.position.set(TIP.x, TIP.y, TIP.z);
    lights.strobeL.position.set(TIP.x, TIP.y + 0.2, -TIP.z);
    lights.strobeR.position.set(TIP.x, TIP.y + 0.2, TIP.z);
    lights.white.position.set(-14.35, 0.62, 0);
    lights.beacon.position.set(-12.15, 6.2, 0);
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
    renderer.toneMappingExposure = 1.0;
    const hemi = new THREE.HemisphereLight(0xf0f3f8, 0x3a3540, 0.55);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff4e8, 1.15);
    key.position.set(-0.55, 0.85, 1.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xc8d4ee, 0.55);
    rim.position.set(0.6, 0.35, -0.85);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xdde3ee, 0.35);
    fill.position.set(0.8, 0.15, 0.45);
    scene.add(fill);
    const bounce = new THREE.DirectionalLight(0xd8d4e0, 0.3);
    bounce.position.set(0.1, -1, 0.35);
    scene.add(bounce);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envSc = makeRoomEnvironment(THREE);
    scene.environment = pmrem.fromScene(envSc, 0.04).texture;
    envSc.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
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
