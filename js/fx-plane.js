/* Small logo plane that loops around the Home screen in the background gaps.
   Hidden on other routes and when the phone is set to reduce motion.
   Set document.documentElement.dataset.fxPlaneT to a 0–1 value to freeze
   the loop for screenshots. */
(function () {
  const PERIOD = 48000;
  const RADIUS = 56;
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

  function tick(now) {
    const p = document.querySelector('.app-fx-plane');
    if (!p) { requestAnimationFrame(tick); return; }
    const home = document.body && document.body.dataset.route === 'home';
    if (reduce.matches || !home) {
      p.style.visibility = 'hidden';
      requestAnimationFrame(tick);
      return;
    }
    const forced = document.documentElement.dataset.fxPlaneT;
    const u = (forced !== undefined && forced !== '')
      ? parseFloat(forced)
      : ((now - start) / PERIOD);
    const box = layout();
    const pt = roundedRectPoint(box.l, box.t, box.r, box.b, RADIUS, u);
    const heading = Math.atan2(pt.ty, pt.tx) * 180 / Math.PI;
    const flip = pt.tx < -0.01;
    p.style.visibility = 'visible';
    p.style.transform =
      'translate(' + pt.x.toFixed(2) + 'px,' + pt.y.toFixed(2) + 'px) ' +
      'translate(-50%,-50%) rotate(' + heading.toFixed(2) + 'deg) scaleY(' +
      (flip ? -1 : 1) + ')';
    p.dataset.fxX = String(pt.x);
    p.dataset.fxY = String(pt.y);
    p.dataset.fxH = String(heading.toFixed(1));
    p.dataset.fxFlip = flip ? '1' : '0';
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
