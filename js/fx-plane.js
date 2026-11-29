/* Small logo plane that loops around the Home screen in the background gaps.
   Hidden on other routes and when the phone is set to reduce motion.
   Set document.documentElement.dataset.fxPlaneT to a 0–1 value to freeze
   the loop for screenshots. Set dataset.fxLightsT to a time in milliseconds
   to freeze the navigation lights, strobes and beacon. */
(function () {
  const PERIOD = 80000;
  const RADIUS = 56;
  const BOB = 1.15;
  const MAX_BANK = 16;
  const STROBE_PERIOD = 1200;
  const BEACON_PERIOD = 1000;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const start = performance.now();

  function roundedRectPoint(l, t, r, b, rad, u) {
    const w = r - l, h = b - t;
    const R = Math.max(0, Math.min(rad, w / 2, h / 2));
    const sideH = Math.max(0, h - 2 * R);
    const sideW = Math.max(0, w - 2 * R);
    const arc = (Math.PI / 2) * R;
    const segs = [
      { typ: 'line', x0: l + R, y0: t, x1: r - R, y1: t, len: sideW },
      { typ: 'arc', cx: r - R, cy: t + R, a0: -Math.PI / 2, a1: 0, len: arc },
      { typ: 'line', x0: r, y0: t + R, x1: r, y1: b - R, len: sideH },
      { typ: 'arc', cx: r - R, cy: b - R, a0: 0, a1: Math.PI / 2, len: arc },
      { typ: 'line', x0: r - R, y0: b, x1: l + R, y1: b, len: sideW },
      { typ: 'arc', cx: l + R, cy: b - R, a0: Math.PI / 2, a1: Math.PI, len: arc },
      { typ: 'line', x0: l, y0: b - R, x1: l, y1: t + R, len: sideH },
      { typ: 'arc', cx: l + R, cy: t + R, a0: Math.PI, a1: 3 * Math.PI / 2, len: arc }
    ];
    const total = segs.reduce((s, g) => s + g.len, 0) || 1;
    let d = ((u % 1) + 1) % 1 * total;
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i];
      const last = i === segs.length - 1;
      if (!last && d > g.len) { d -= g.len; continue; }
      const f = g.len ? Math.min(Math.max(d / g.len, 0), 1) : 0;
      if (g.typ === 'line') {
        return {
          x: g.x0 + (g.x1 - g.x0) * f,
          y: g.y0 + (g.y1 - g.y0) * f,
          tx: g.x1 - g.x0,
          ty: g.y1 - g.y0
        };
      }
      const a = g.a0 + (g.a1 - g.a0) * f;
      return {
        x: g.cx + R * Math.cos(a),
        y: g.cy + R * Math.sin(a),
        tx: -Math.sin(a),
        ty: Math.cos(a)
      };
    }
    return { x: l, y: t, tx: 1, ty: 0 };
  }

  function layout() {
    const fx = document.getElementById('app-fx');
    const W = fx ? fx.clientWidth : window.innerWidth;
    const H = fx ? fx.clientHeight : window.innerHeight;
    const divider = document.querySelector('.th-divider');
    let top = 222;
    if (divider) {
      const d = divider.getBoundingClientRect();
      const fxBox = fx ? fx.getBoundingClientRect() : { top: 0 };
      top = (d.bottom - fxBox.top) + 8;
    }
    return { l: 0, t: top, r: W, b: H + 40, W, H };
  }

  function wrapPi(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function headingOf(pt) {
    return Math.atan2(pt.ty, pt.tx);
  }

  function strobeOn(t) {
    const s = ((t % STROBE_PERIOD) + STROBE_PERIOD) % STROBE_PERIOD;
    return (s < 70) || (s >= 150 && s < 220);
  }

  function beaconOn(t) {
    const s = (((t + 450) % BEACON_PERIOD) + BEACON_PERIOD) % BEACON_PERIOD;
    return s < 160;
  }

  function tick(now) {
    const p = document.querySelector('.app-fx-plane');
    if (!p) { requestAnimationFrame(tick); return; }
    const home = document.body && document.body.dataset.route === 'home';
    if (reduce.matches || !home) {
      p.style.visibility = 'hidden';
      requestAnimationFrame(tick);
      return;
    }
    const forcedL = document.documentElement.dataset.fxLightsT;
    const tLights = (forcedL !== undefined && forcedL !== '')
      ? parseFloat(forcedL)
      : now;
    const strobe = strobeOn(tLights);
    const beacon = beaconOn(tLights);
    p.querySelectorAll('.fx-strobe').forEach((el) => {
      el.classList.toggle('is-on', strobe);
    });
    const be = p.querySelector('.fx-beacon');
    if (be) be.classList.toggle('is-on', beacon);
    p.dataset.fxStrobe = strobe ? '1' : '0';
    p.dataset.fxBeacon = beacon ? '1' : '0';

    if (document.documentElement.dataset.fxHold === '1') {
      requestAnimationFrame(tick);
      return;
    }

    const forced = document.documentElement.dataset.fxPlaneT;
    const u = (forced !== undefined && forced !== '')
      ? parseFloat(forced)
      : ((now - start) / PERIOD);
    const box = layout();
    const pt = roundedRectPoint(box.l, box.t, box.r, box.b, RADIUS, u);
    const heading = headingOf(pt);
    const du = 0.012;
    const h0 = headingOf(roundedRectPoint(box.l, box.t, box.r, box.b, RADIUS, u - du));
    const h1 = headingOf(roundedRectPoint(box.l, box.t, box.r, box.b, RADIUS, u + du));
    const dh = wrapPi(h1 - h0);
    let bank = Math.max(-MAX_BANK, Math.min(MAX_BANK, dh * (180 / Math.PI) * 0.4));
    const flip = pt.tx < -0.01;
    if (flip) bank = -bank;

    const len = Math.hypot(pt.tx, pt.ty) || 1;
    const bob = Math.sin((((u % 1) + 1) % 1) * Math.PI * 4) * BOB;
    const x = pt.x + (-pt.ty / len) * bob;
    const y = pt.y + (pt.tx / len) * bob;

    p.style.visibility = 'visible';
    p.style.transform =
      'translate(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px) ' +
      'translate(-50%,-50%) rotate(' + (heading * 180 / Math.PI).toFixed(2) + 'deg) scaleY(' +
      (flip ? -1 : 1) + ') perspective(140px) rotateX(' + bank.toFixed(2) + 'deg)';
    p.dataset.fxX = String(x);
    p.dataset.fxY = String(y);
    p.dataset.fxH = String((heading * 180 / Math.PI).toFixed(1));
    p.dataset.fxFlip = flip ? '1' : '0';
    p.dataset.fxBank = String(bank.toFixed(1));


    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
