/* v69: aerodrome circuits for the UK route chart and the radio sim.
   Direction (left / right hand, or variable) and height come only from the UK AIP AD 2.20 / 2.22 (data/uk-circuits.js).
   The SHAPE is a generic illustrative rectangle (upwind, crosswind, downwind, base, final), not the published procedure:
   the chart says so. No published direction = nothing drawn, "Circuit: Check with airfield". Never guessed. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Circuits = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  const OFF = 1400;   /* downwind leg this many metres to the side of the runway (illustrative) */
  const EXT = 900;    /* crosswind and base turns this many metres beyond each runway end (illustrative) */
  const DEG = Math.PI / 180;
  const NOTE = 'Illustrative circuit shape: follow the published procedure';
  const VAR_TXT = 'Variable: as notified by the airfield';
  const NONE_TXT = 'Circuit: Check with airfield';
  const db = () => (root.UK_CIRCUITS && root.UK_CIRCUITS.ad) || {};
  const infoDb = () => (root.UK_CIRCUITS && root.UK_CIRCUITS.info) || {};
  const AL = () => root.AirfieldLayout;
  function dest(ll, brg, m) {
    const dy = m * Math.cos(brg * DEG), dx = m * Math.sin(brg * DEG);
    return [ll[0] + dy / 111320, ll[1] + dx / (111320 * Math.cos(ll[0] * DEG))];
  }
  function brgOf(p, q) { const y = (q[1] - p[1]) * Math.cos(p[0] * DEG), x = q[0] - p[0]; return (Math.atan2(y, x) / DEG + 360) % 360; }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const handWord = h => h === 'L' ? 'left-hand' : h === 'R' ? 'right-hand' : 'variable';
  const handShort = h => h === 'L' ? 'LH' : h === 'R' ? 'RH' : 'variable';
  const fixed = h => h === 'L' || h === 'R';
  /* one runway direction flown as a circuit. r: AirfieldLayout runway; i: 0 = take off from ends[0] towards ends[1]; hand 'L' | 'R'.
     -> legs in flying order, each [from, to]: take-off/upwind, crosswind, downwind, base, final */
  function legs(r, i, hand) {
    const E0 = r.ends[i], F = r.ends[1 - i], h = brgOf(E0, F), side = hand === 'L' ? h - 90 : h + 90;
    const T = r.thr && r.thr[i] ? r.thr[i] : E0;
    const A = dest(F, h, EXT), B = dest(A, side, OFF), D = dest(E0, h + 180, EXT), Cc = dest(D, side, OFF);
    return { hdg: h, side, T, F, A, B, C: Cc, D,
      legs: [['upwind', T, A], ['crosswind', A, B], ['downwind', B, Cc], ['base', Cc, D], ['final', D, T]] };
  }
  function heightFor(info, des) {
    if (!info || !info.h) return null;
    if (typeof info.h === 'string') return info.h;
    return info.h[des] || null;
  }
  /* the circuits to draw at one aerodrome row. -> { state: 'drawn' | 'none', loops, notes, key } */
  function plan(a) {
    const A = AL(); if (!A) return { state: 'none', loops: [], notes: [] };
    const key = A.key(a), c = db()[key], info = infoDb()[key] || {};
    if (!c || info.x) return { state: 'none', loops: [], notes: [], key, why: info.x || '' };
    let rs = A.runways(a);
    if (!rs.length) return { state: 'none', loops: [], notes: [], key };
    const num = d => String(d || '').replace(/[^0-9LRC]/g, '');
    const plain = new Set(rs.filter(r => !/G/i.test(r.des.join(''))).map(r => r.des.map(num).join('/')));
    const handOf = (r, d) => {
      if (c[d] !== undefined) return c[d];
      if (c['*'] === undefined) return null;
      if (/G/i.test(r.des.join('')) && plain.has(r.des.map(num).join('/'))) return null; /* a grass strip beside the hard runway: once is enough */
      return c['*'];
    };
    const loops = [];
    const lenOf = r => r.len || A.distM(r.ends[0], r.ends[1]);
    let varDone = false;
    rs.slice().sort((p, q) => lenOf(q) - lenOf(p)).forEach(r => {
      const h0 = handOf(r, r.des[0]), h1 = handOf(r, r.des[1]);
      if (!h0 && !h1) return;
      if ((h0 === 'V' || !h0) && (h1 === 'V' || !h1)) {
        if (c['*'] === 'V' && varDone) return; /* "variable" for the whole aerodrome: shown once, on the longest runway */
        varDone = true;
        const L0 = legs(r, 0, 'L'), R0 = legs(r, 0, 'R');
        const ht = heightFor(info, r.des[0]) || heightFor(info, r.des[1]);
        loops.push({ variable: true, des: r.des.slice(), dashed: true,
          rings: [[L0.D, L0.A, L0.B, L0.C, L0.D], [R0.D, R0.A, R0.B, R0.C, R0.D]],
          tags: [{ ll: mid(L0.B, L0.C), t: 'RWY ' + r.des.join('/') + ' · ' + VAR_TXT }],   /* one tag: both dashed sides are the same "variable" circuit */
          height: ht, dirs: [] });
        return;
      }
      /* fixed directions; a 'V' beside a fixed one is left out (only the published fixed side is drawn) */
      const dirs = [[0, h0], [1, h1]].filter(d => fixed(d[1]));
      const geo = d => (d[0] === 0) === (d[1] === 'L') ? 'L' : 'R'; /* side of the runway, seen from ends[0] towards ends[1] */
      const groups = {};
      dirs.forEach(d => { (groups[geo(d)] = groups[geo(d)] || []).push(d); });
      Object.keys(groups).forEach(g => {
        const ds = groups[g], G = legs(r, 0, g);
        const words = ds.map(d => r.des[d[0]] + ' ' + handShort(d[1]));
        const hts = [...new Set(ds.map(d => heightFor(info, r.des[d[0]])).filter(Boolean))];
        loops.push({ variable: false, des: r.des.slice(), dashed: false, rings: [[G.D, G.A, G.B, G.C, G.D]],
          dirs: ds.map(d => { const Lg = legs(r, d[0], d[1]); return { des: r.des[d[0]], hand: d[1], i: d[0], legs: Lg.legs, geo: Lg, len: lenOf(r) }; }),
          arrows: ds.length === 1 ? legs(r, ds[0][0], ds[0][1]).legs : null,
          tags: [{ ll: mid(G.B, G.C), t: 'RWY ' + words.join(' · ') }], height: hts.length === 1 ? hts[0] : hts.join(' / ') || null });
      });
    });
    if (!loops.length) return { state: 'none', loops: [], notes: [], key };
    return { state: 'drawn', loops, notes: info.n || [], key };
  }
  /* every published runway direction at an aerodrome that can be flown in the sim: [{des, hand, legs, r, i}] */
  function directions(a) {
    const p = plan(a); const out = [];
    p.loops.forEach(l => l.dirs.forEach(d => out.push(Object.assign({ height: l.height }, d))));
    return out;
  }
  /* v70: the path the sim plane flies for a chosen join, from P0 (a point on the route about 2 NM out) to the end of the landing roll.
     All illustrative (the generic rectangle above): overhead = cross the middle of the runway, descend on the dead side,
     cross the upwind end and join crosswind; downwind = a 45-degree entry to the start of downwind; straight-in = a 2 NM final.
     -> { pts: [[lat, lon]...], cum: [metres], len, marks: { overhead?, downwind?, final, landed } (metres along the path) } */
  const JOIN_TYPES = ['overhead', 'downwind', 'straight'];
  function distM(p, q) { const y = (q[1] - p[1]) * Math.cos(p[0] * DEG) * 111320, x = (q[0] - p[0]) * 111320; return Math.hypot(x, y); }
  function joinTail(dir, type, P0) {
    if (!dir || !dir.geo || JOIN_TYPES.indexOf(type) < 0 || !P0) return null;
    const g = dir.geo, h = g.hdg, dead = g.side + 180;
    const roll = dest(g.T, h, Math.min(400, (dir.len || 800) * 0.5));
    const O = mid(g.T, g.F);
    let pts, keys, phase;
    if (type === 'overhead') {
      const DS1 = dest(O, dead, OFF * 0.7), DS2 = dest(g.A, dead, OFF * 0.5);
      pts = [P0, O, DS1, DS2, g.A, g.B, g.C, g.D, g.T, roll]; keys = { overhead: 1, downwind: 5, final: 7, landed: 9 };
      phase = ['joining overhead', 'descending dead side', 'descending dead side', 'crossing the upwind end', 'crosswind', 'downwind', 'base', 'final', 'landing roll'];
    } else if (type === 'downwind') {
      const E = dest(dest(g.B, g.side, OFF * 0.6), h, OFF * 0.6);
      pts = [P0, E, g.B, g.C, g.D, g.T, roll]; keys = { downwind: 2, final: 4, landed: 6 };
      phase = ['joining downwind', 'joining downwind', 'downwind', 'base', 'final', 'landing roll'];
    } else {
      const Fi = dest(g.T, h + 180, 3704);
      pts = [P0, Fi, g.T, roll]; keys = { final: 1, landed: 3 };
      phase = ['to a 2 NM final', 'straight-in final', 'landing roll'];
    }
    const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + distM(pts[k - 1], pts[k]));
    const marks = {};
    Object.keys(keys).forEach(k => { const j = keys[k]; marks[k] = cum[j]; });
    if (marks.downwind != null) { const j = keys.downwind; marks.downwind = cum[j] + 0.3 * (cum[j + 1] - cum[j]); } /* "downwind" called a little way along the leg */
    return { type, pts, cum, phase, len: cum[cum.length - 1], marks };
  }
  /* a point on the tail at m metres -> { ll, track } */
  function tailAt(t, m) {
    const c = t.cum, n = c.length; m = Math.max(0, Math.min(t.len, m));
    let k = 1; while (k < n - 1 && c[k] <= m) k++;
    const f = c[k] > c[k - 1] ? (m - c[k - 1]) / (c[k] - c[k - 1]) : 0, p = t.pts[k - 1], q = t.pts[k];
    return { ll: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], track: brgOf(p, q), phase: t.phase ? t.phase[k - 1] : '' };
  }
  return { OFF, EXT, NOTE, VAR_TXT, NONE_TXT, JOIN_TYPES, plan, legs, directions, joinTail, tailAt, dest, brgOf, distM, handWord, handShort, heightFor };
});
