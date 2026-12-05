const V = require('/workspace/full-nppl-insider-pages/js/radio-voice-text.js');
const C = require('/workspace/full-nppl-insider-pages/js/route-chart-core.js');
const { osmFlags } = require('./data.cjs');
const U = global.UK_CHART, fs = require('fs');
const man = JSON.parse(fs.readFileSync(process.argv[2]));
const sets = { p: new Set(man.p), c: new Set(man.c) };
function fnv(s) { let h = 0x811c9dc5; for (const b of Buffer.from(s, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
function plan(text, role, cs) { /* same as js/radio-voice.js */
  const set = sets[role]; let out = [];
  for (const p of V.phrases(text, cs)) {
    if (set.has(p)) { out.push({ k: p, gap: 0.17 }); continue; }
    const w = p.split(' '); let i = 0; const seg = [];
    while (i < w.length) { let hit = null, j = Math.min(w.length, i + 16); for (; j > i; j--) { const k = w.slice(i, j).join(' '); if (set.has(k)) { hit = k; break; } } if (!hit) return null; seg.push({ k: hit, gap: 0.05 }); i = j; }
    seg[seg.length - 1].gap = 0.17; out = out.concat(seg);
  }
  return out.map(x => Object.assign(x, { f: role + '/' + fnv(x.k) + '.m4a' }));
}
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
const ap = i => { const p = U.apt.find(x => x[0] === i || x[1] === i); return Object.assign({ lat: p[2], lon: p[3], name: p[1], short: p[1], icao: p[0] }, osmFlags(p)); };
function calls(ids) {
  const wps = ids.map((i, k) => Object.assign(ap(i), k > 0 && k < ids.length - 1 ? { stop: true } : {}));
  const r = { wps, alt: 2000, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  return C.radioSequence(r, C.analyse(r, U.asp, { svcFor }), { groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor, places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })), runways: global.UK_RUNWAYS.ad, circuits: global.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'), arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad) });
}
const A = calls(['EGTB', 'EGHP', 'EGKA']), B = calls(['EGKA', 'EGHR']);
const SA = calls(['EGFF', 'Abergavenny Airstrip']), SD = calls(['Abergavenny Airstrip', 'EGFF']);
const pick = (L, f) => L.find(f);
const S = {
  'wycombe-radio-apron': pick(A, c => c.kind === 'departure'),
  'odiham-matz-request': pick(A, c => c.engType === 'matz' && c.phase === 'call'),
  'shoreham-tower-takeoff': pick(B, c => c.kind === 'takeoff'),
  'safetycom-arrival': { x: SA.filter(c => c.sc).flatMap(c => c.x) },
  'safetycom-departure': { x: SD.filter(c => c.sc).flatMap(c => c.x) },
};
const out = {};
for (const [n, c] of Object.entries(S)) out[n] = (c.x || []).map(e => { const role = e[0] === 'atc' ? 'c' : 'p'; return { role, text: e[1], spoken: V.spoken(e[1]), plan: plan(e[1], role, 'G-XXXX') }; });
console.log(JSON.stringify(out, null, 1));
