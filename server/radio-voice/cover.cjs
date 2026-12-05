const V = require('/workspace/full-nppl-insider-pages/js/radio-voice-text.js');
const C = require('/workspace/full-nppl-insider-pages/js/route-chart-core.js');
global.window = global; require('/workspace/full-nppl-insider-pages/data/uk-chart-data.js'); require('/workspace/full-nppl-insider-pages/data/uk-runways.js'); require('/workspace/full-nppl-insider-pages/data/uk-circuits.js');
const U = global.UK_CHART, fs = require('fs');
const d = JSON.parse(fs.readFileSync(process.argv[2] || 'dict.json'));
const sets = { p: new Set(d.p), c: new Set(d.c) };
function plan(text, role, cs) {
  const set = sets[role], out = [];
  for (const p of V.phrases(text, cs)) {
    if (set.has(p)) { out.push(p); continue; }
    const w = p.split(' '); let i = 0;
    while (i < w.length) { let hit = null, j = Math.min(w.length, i + 16); for (; j > i; j--) { const k = w.slice(i, j).join(' '); if (set.has(k)) { hit = k; break; } } if (!hit) return { miss: w[i], p }; out.push(hit); i = j; }
  }
  return { out };
}
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
const places = U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] }));
require('/workspace/full-nppl-insider-pages/data/wx-airfields.js'); const WX = new Map((global.WX_AIRFIELDS || []).map(r => [r[0], r[1]]));
const ap = U.apt.map(p => ({ lat: p[2], lon: p[3], name: WX.get(p[0]) || p[1], short: p[1], icao: p[0] }));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let lines = 0, ok = 0, clips = 0, phr = 0; const miss = new Map();
const cs = process.env.CS || 'G-XXXX';
for (let n = 0; n < +(process.env.N || 300); n++) {
  const a = ap[Math.floor(rnd() * ap.length)], cands = ap.filter(b => b !== a && C.distNm(a, b) < 110 && C.distNm(a, b) > 15);
  if (!cands.length) continue;
  const b = cands[Math.floor(rnd() * cands.length)];
  const wps = rnd() < 0.3 ? (() => { const m = ap.filter(x => x !== a && x !== b && C.distNm(a, x) < 60 && C.distNm(x, b) < 60); return m.length ? [a, Object.assign({}, m[Math.floor(rnd() * m.length)], { stop: true }), b] : [a, b]; })() : [a, b];
  const alt = [1500, 2000, 2500, 3000, 3500, 4500][Math.floor(rnd() * 6)];
  const r = { wps, alt, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  const An = C.analyse(r, U.asp, { svcFor });
  const calls = C.radioSequence(r, An, { callsign: cs, groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor, places, runways: global.UK_RUNWAYS.ad, circuits: global.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'), arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad) });
  for (const c of calls) {
    const items = c.warn ? [['c', 'Caution. ' + c.title + '.']] : (c.x || []).map(e => [e[0] === 'atc' ? 'c' : 'p', e[1]]);
    for (const [role, t] of items) {
      lines++; const pl = plan(t, role, cs);
      if (pl.out) { ok++; clips += pl.out.length; phr += V.phrases(t, cs).length; } else miss.set(role + ':' + pl.miss, (miss.get(role + ':' + pl.miss) || 0) + 1);
    }
  }
}
console.log('lines', lines, 'clip-able', (100 * ok / lines).toFixed(1) + '%', 'clips/phrase', (clips / phr).toFixed(2));
console.log([...miss].sort((a, b) => b[1] - a[1]).slice(0, 40).map(x => x.join('=')).join(' '));
