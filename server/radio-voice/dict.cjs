/* Build the phrase dictionary per voice from the corpus lines. */
const V = require('/workspace/full-nppl-insider-pages/js/radio-voice-text.js');
global.window = global; require('/workspace/full-nppl-insider-pages/data/uk-chart-data.js'); require('/workspace/full-nppl-insider-pages/data/uk-runways.js');
const U = global.UK_CHART, fs = require('fs');
const lines = JSON.parse(fs.readFileSync(process.argv[2] || 'lines.json'));
const MINC = +(process.env.MINC || 3);
/* names that can appear anywhere: airfields, VRPs, unit call signs */
const names = new Set();
const addName = n => { if (!n) return; const sp = V.spoken(String(n)); [sp].concat(sp.split(/[,.;:!?]+/)).forEach(x => { const k = V.norm(x); if (k && k.split(' ').length <= 8) names.add(k); }); };
require('/workspace/full-nppl-insider-pages/data/wx-airfields.js'); require('/workspace/full-nppl-insider-pages/data/airfields-detail.js');
(global.WX_AIRFIELDS || []).forEach(r => { addName(r[1]); addName(String(r[1]).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+Airport$/i, '').trim()); });
Object.values(global.AIRFIELD_DETAIL || {}).forEach(d => d && addName(d.name));
U.apt.forEach(a => addName(String(a[1]).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+Airport$/i, '').trim()));
addName('Wycombe Air Park (Booker)');
U.apt.forEach(a => addName(a[1]));
U.vrp.forEach(v => addName(v[0]));
Object.values(U.ad).forEach(d => ['aero', 'app', 'atis'].forEach(r => d[r] && addName(d[r][0])));
U.asp.forEach(a => { a.s && addName(a.s[0]); if (a.n) addName(String(a.n).toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\b(Ctr|Cta|Tma|Atz|Matz|Tmz|Rmz)\b/g, m => m.toUpperCase())); });
(U.lars || []).forEach(l => addName(String(l.u).replace(/\s+LARS.*$/i, '')));
const nameList = [...names].sort((a, b) => b.split(' ').length - a.split(' ').length);
const byFirst = new Map(); nameList.forEach(n => { const f = n.split(' ')[0]; if (!byFirst.has(f)) byFirst.set(f, []); byFirst.get(f).push(n.split(' ')); });
const DIG = new Set('zero one two three four five six seven eight niner decimal'.split(' '));
const NUMW = new Set('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty'.split(' '));
const DIRW = new Set(['north', 'south', 'east', 'west']);
const SIDE = new Set(['left', 'right', 'centre']);
function span(w, i) {
  /* v65: "runway zero six [left]" and "two four zero degrees" are reusable units */
  if (w[i] === 'runway' && DIG.has(w[i + 1]) && DIG.has(w[i + 2])) { let j = i + 3; if (SIDE.has(w[j])) j++; return w.slice(i, j); }
  if (DIG.has(w[i]) && DIG.has(w[i + 1]) && DIG.has(w[i + 2]) && w[i + 3] === 'degrees') return w.slice(i, i + 4); /* a reusable unit starting at i: frequency, "N miles DIR of", or a name */
  if (DIG.has(w[i])) { let j = i; while (j < w.length && DIG.has(w[j])) j++; if (w.slice(i, j).includes('decimal')) return w.slice(i, j); }
  if (NUMW.has(w[i]) || (w[i] === 'twenty' || w[i] === 'thirty')) {
    let j = i + 1; while (j < w.length && NUMW.has(w[j])) j++;
    if (w[j] === 'mile' || w[j] === 'miles') { j++; while (j < w.length && DIRW.has(w[j])) j++; if (w[j] === 'of') j++; return w.slice(i, j); }
  }
  for (const nw of (byFirst.get(w[i]) || [])) { if (nw.every((x, j) => w[i + j] === x)) return nw; }
  return null;
}
function cut(ph) { /* split a phrase at known names, frequencies and distances */
  const w = ph.split(' '), out = []; let cur = [];
  for (let i = 0; i < w.length;) {
    let hit = span(w, i);
    if (hit) { if (cur.length) out.push(cur.join(' ')); cur = []; out.push(hit.join(' ')); i += hit.length; } else { cur.push(w[i]); i++; }
  }
  if (cur.length) out.push(cur.join(' '));
  return out;
}
const role = r => (r === 'atc' || r === 'warn') ? 'c' : 'p';
const cnt = { p: new Map(), c: new Map() }, fin = { p: new Map(), c: new Map() };
lines.forEach(l => { const [r, t] = l.split('\t'); const ps = V.phrases(t); const set = new Set(ps); set.forEach(p => cnt[role(r)].set(p, (cnt[role(r)].get(p) || 0) + 1)); const L = ps[ps.length - 1]; if (L) fin[role(r)].set(L, (fin[role(r)].get(L) || 0) + 1); });
const D = { p: new Set(), c: new Set() };
const BASEW = 'zero one two three four five six seven eight niner nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand decimal'.split(' ').concat(Object.values(V.NATO).map(x => V.norm(x)));
for (const r of ['p', 'c']) {
  for (const [p, n] of cnt[r]) {
    if (n >= MINC || p.split(' ').length <= 2) D[r].add(p);
    else cut(p).forEach(x => D[r].add(x));
    p.split(' ').forEach(x => D[r].add(x));
  }
  BASEW.forEach(x => D[r].add(x));
  nameList.forEach(x => D[r].add(x));
  ['golf x ray x ray x ray x ray', 'x ray'].forEach(x => D[r].add(x));
  if (r === 'c') D[r].add('caution'); /* the app reads a warning as "Caution. <title>." */
}
console.log('p', D.p.size, 'c', D.c.size, 'names', nameList.length);
/* every runway designator the AIP data can give, in both voices, so any airfield's example runway is a single clip */
const desig = new Set(); Object.values(global.UK_RUNWAYS.ad).forEach(r => r.s === 'aip' && r.r.forEach(x => String(x[0]).split('/').forEach(d => /^\d{2}[LRC]?$/.test(d) && desig.add(d))));
for (const r of ['p', 'c']) desig.forEach(d => { D[r].add(V.norm(V.spoken('runway [' + d + ']'))); const n = parseInt(d, 10); D[r].add(V.norm(V.spoken('[' + ('00' + (n * 10 % 360 || 360)).slice(-3) + '] degrees'))); });
['p', 'c'].forEach(r => ['one zero knots', 'q f e', 'left hand circuit', 'right hand circuit', 'left hand', 'right hand', 'left hand downwind', 'right hand downwind'].forEach(x => D[r].add(x)));
console.log('designators', desig.size);
const finals = r => [...D[r]].filter(k => (fin[r].get(k) || 0) * 2 >= (cnt[r].get(k) || 1) && fin[r].get(k));
fs.writeFileSync('dict.json', JSON.stringify({ p: [...D.p].sort(), c: [...D.c].sort(), fp: finals('p'), fc: finals('c') }));
