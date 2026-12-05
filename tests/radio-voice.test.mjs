// Radio sim voices: spoken text the radio way, phrase splitting, and the recorded clip set (male pilot, female controller).
// Run: node tests/radio-voice.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const V = require('../js/radio-voice-text.js');
const C = require('../js/route-chart-core.js');
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const root = new URL('../', import.meta.url);
const rd = f => fs.readFileSync(new URL(f, root), 'utf8');
function fnv(s) { let h = 0x811c9dc5; for (const b of Buffer.from(s, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
const man = JSON.parse(rd('audio/radio/manifest.json'));
const sets = { p: new Set(man.p), c: new Set(man.c) };
function plan(text, role, cs) { /* the same rule as js/radio-voice.js */
  const set = sets[role], out = [];
  for (const p of V.phrases(text, cs)) {
    if (set.has(p)) { out.push(p); continue; }
    const w = p.split(' '); let i = 0;
    while (i < w.length) { let hit = null, j = Math.min(w.length, i + 16); for (; j > i; j--) { const k = w.slice(i, j).join(' '); if (set.has(k)) { hit = k; break; } } if (!hit) return null; out.push(hit); i = j; }
  }
  return out;
}
test('spoken: frequencies digit by digit with "decimal", "niner" for 9', () => {
  assert.equal(V.spoken('radio check 126.555'), 'radio check one two six decimal five five five');
  assert.equal(V.spoken('Boscombe Zone 126.705.'), 'Boscombe Zone one two six decimal seven zero five.');
  assert.match(V.spoken('119.905'), /^one one niner decimal niner zero five$/);
});
test('spoken: phonetic call signs, the user\'s own too', () => {
  assert.equal(V.spoken('G-XXXX, roger.'), 'Golf X-ray X-ray X-ray X-ray, roger.');
  assert.equal(V.spoken('G-CDEF, roger.'), 'Golf Charlie Delta Echo Foxtrot, roger.');
});
test('spoken: altitudes in thousands and hundreds; squawk 7000', () => {
  assert.equal(V.spoken('altitude 2,000 feet'), 'altitude two thousand feet');
  assert.equal(V.spoken('not above altitude 2,500 feet'), 'not above altitude two thousand five hundred feet');
  assert.equal(V.spoken('squawk 7000'), 'squawk seven thousand');
});
test('spoken: abbreviations are said the radio way', () => {
  assert.equal(V.spoken('QNH, QFE, ATZ, MATZ, VFR, POB, C42'), 'Q N H, Q F E, A T Z, mats, V F R, P O B, C forty-two');
});
test('spoken: [bracketed] values are spoken as clear examples; "Check with airfield" values are left out', () => {
  assert.equal(V.spoken('runway [24], [left/right]-hand circuit, QNH [pressure] hectopascals.'), 'runway two four, left-hand circuit, Q N H one zero one three hectopascals.');
  assert.equal(V.spoken('taxi holding point [Alpha 1] runway [31].'), 'taxi holding point alpha one runway three one.');
  assert.equal(V.spoken('runway [24R], cleared to land, surface wind [240] degrees [10] knots.'), 'runway two four right, cleared to land, surface wind two four zero degrees one zero knots.');
  assert.equal(V.spoken('squawk [code].'), 'squawk four five two one.');
  assert.equal(V.spoken('Farnborough [callsign: Check with airfield] 123.225'), 'Farnborough one two three decimal two two five');
  assert.ok(!/\[|\]/.test(V.spoken('[parking position], [number] POB, information [letter]')));
});
test('spoken: a runway, QFE or circuit that is not held is skipped, never invented', () => {
  assert.equal(V.spoken('taxiing for runway [designator: Check with airfield], QNH [pressure].'), 'taxiing, Q N H one zero one three.');
  assert.equal(V.spoken('G-XXXX, runway [designator: Check with airfield], cleared to land, surface wind [direction] degrees [speed] knots.').includes('two four'), false);
  assert.ok(!/check with|airfield|designator/i.test(V.spoken('join [circuit direction: Check with airfield] downwind runway [designator: Check with airfield], QFE [pressure: Check with airfield].')));
});
test('phrases: split at commas, the call sign on its own', () => {
  assert.deepEqual(V.phrases('Wycombe Radio, G-XXXX, radio check 126.555 and request taxi information.'),
    ['wycombe radio', 'golf x ray x ray x ray x ray', 'radio check one two six decimal five five five and request taxi information']);
  assert.deepEqual(V.phrases('G-CDEF, roger.', 'G-CDEF'), ['golf charlie delta echo foxtrot', 'roger']);
});
test('manifest: pilot is a British male voice, controller a British female voice (Kokoro, Apache-2.0)', () => {
  assert.equal(man.voices.p.id, 'bm_george'); assert.equal(man.voices.p.gender, 'male');
  assert.equal(man.voices.c.id, 'bf_emma'); assert.equal(man.voices.c.gender, 'female');
  assert.match(man.licence, /Apache-2\.0/);
});
test('manifest: every clip in the manifest exists on disk, named by its hash, and is a small AAC file', () => {
  let n = 0, bytes = 0;
  for (const r of ['p', 'c']) for (const k of man[r]) {
    const f = new URL(`audio/radio/${man.dir}/${r}/${fnv(k)}.m4a`, root);
    const st = fs.statSync(f); assert.ok(st.size > 200 && st.size < 120000, k + ' ' + st.size); n++; bytes += st.size;
  }
  assert.ok(n > 5000, 'clips ' + n);
  assert.ok(bytes < 90e6, 'total ' + (bytes / 1e6).toFixed(1) + ' MB');
  const head = fs.readFileSync(new URL(`audio/radio/${man.dir}/p/${fnv('ready for departure')}.m4a`, root)).subarray(4, 8).toString();
  assert.equal(head, 'ftyp');
});
globalThis.window = globalThis.window || {};
require('../data/uk-chart-data.js'); require('../data/uk-runways.js'); require('../data/uk-circuits.js');
const U = globalThis.window.UK_CHART;
const svcFor = x => x.s ? { cs: x.s[0], f: x.s[1], src: x.s[2], why: x.s[3] } : null;
require('../data/wx-airfields.js');
const WX = new Map((globalThis.window.WX_AIRFIELDS || globalThis.WX_AIRFIELDS || []).map(r => [r[0], r[1]]));
/* the names the app's airfield search gives, e.g. "Shoreham (Brighton City)" */
const ap = i => { const p = U.apt.find(x => x[0] === i); return { lat: p[2], lon: p[3], name: i === 'EGTB' ? 'Wycombe Air Park (Booker)' : (WX.get(i) || p[1]), short: p[1], icao: p[0] }; };
function calls(ids, cs) {
  const wps = ids.map((i, k) => Object.assign(ap(i), k > 0 && k < ids.length - 1 ? { stop: true } : {}));
  const r = { wps, alt: 2000, legAlts: [], tas: 80, wind: { dir: 230, kt: 15, ref: 'T' } };
  return C.radioSequence(r, C.analyse(r, U.asp, { svcFor }), { callsign: cs, groundspeedKt: 80, lars: U.lars, ad: U.ad, airspaces: U.asp, svcFor, places: U.vrp.map(v => ({ name: v[0], lat: v[1], lon: v[2] })), runways: globalThis.window.UK_RUNWAYS.ad, circuits: globalThis.window.UK_CIRCUITS.ad, apt: U.apt,
    depUnit: C.airfieldUnit(wps[0], null, U.asp, U.ad), arrUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad, 'join'), arrCircuitUnit: C.airfieldUnit(wps[wps.length - 1], null, U.asp, U.ad) });
}
const lines = cs => [['EGTB', 'EGHP', 'EGKA'], ['EGKA', 'EGHR'], ['EGSU', 'EGTB'], ['EGTB', 'EGKA']].flatMap(r => calls(r, cs)).flatMap(c => c.warn ? [['c', 'Caution. ' + c.title + '.']] : (c.x || []).map(e => [e[0] === 'atc' ? 'c' : 'p', e[1]]));
test('every line on Christopher\'s routes is made from the recorded clips (no device voice needed)', () => {
  const L = lines('G-XXXX'), miss = L.filter(([r, t]) => !plan(t, r, 'G-XXXX'));
  assert.equal(miss.length, 0, miss.slice(0, 5).map(x => x.join(': ')).join(' | '));
});
test('a different call sign is stitched from the phonetic letters', () => {
  const L = lines('G-CDEF'), miss = L.filter(([r, t]) => !plan(t, r, 'G-CDEF'));
  assert.equal(miss.length, 0, miss.slice(0, 3).map(x => x.join(': ')).join(' | '));
  assert.ok(plan('G-CDEF, roger.', 'c', 'G-CDEF').includes('charlie'));
});
test('pilot lines use pilot clips and controller lines controller clips', () => {
  assert.ok(sets.p.has('ready for departure'));
  assert.ok(sets.c.has('roger'));
  assert.ok(plan('G-XXXX, runway [designator], cleared for take-off, surface wind [direction] degrees [speed] knots.', 'c'));
});
test('the app loads the voice scripts, the service worker caches the clips in their own cache', () => {
  const html = rd('index.html'), sw = rd('sw.js');
  assert.ok(html.indexOf('js/radio-voice-text.js') > 0 && html.indexOf('js/radio-voice.js') < html.indexOf('js/route-chart-ui.js'));
  assert.ok(/VOICE_CACHE = 'nppl-voice-v1'/.test(sw) && /\/audio\/radio\//.test(sw));
  assert.ok(sw.includes("'./audio/radio/manifest.json'"));
});
test('the sim and the script label who is speaking', () => {
  const ui = rd('js/route-chart-ui.js'), css = rd('css/styles.css');
  assert.ok(ui.includes("'Pilot (you)'") && ui.includes('rc-who-c') && ui.includes('data-rc-say'));
  assert.ok(/\.rc-who-p \{ color: #86efac/.test(css) && /\.rc-who-c \{ color: #fcd34d/.test(css));
});

test('v65: every example runway, circuit and QFE in the script is the airfield\'s own published data, or says Check with airfield', () => {
  const RW = globalThis.window.UK_RUNWAYS.ad, CI = globalThis.window.UK_CIRCUITS.ad;
  const sig = ({ 'EGTB': 'Wycombe Air Park (Booker)' });
  const routes = [['EGKA', 'EGTB'], ['EGTB', 'EGKA'], ['EGSU', 'EGTB'], ['EGTB', 'EGHP', 'EGKA'], ['EGKA', 'EGHR']];
  let seen = 0;
  for (const ids of routes) for (const c of calls(ids, 'G-XXXX')) for (const e of (c.x || [])) {
    for (const m of e[1].matchAll(/runway \[(\d{2}[LRC]?)\]/g)) {
      seen++;
      const ok = ids.some(i => RW[i] && RW[i].s === 'aip' && RW[i].r.some(r => String(r[0]).split('/').includes(m[1])));
      assert.ok(ok, 'runway ' + m[1] + ' is not a published AIP runway of ' + ids + ': ' + e[1]);
    }
    assert.ok(!/runway \[designator\]/.test(e[1]), 'unlabelled runway placeholder: ' + e[1]);
  }
  assert.ok(seen > 10);
  /* Wycombe publishes 06/24 and a variable circuit; Shoreham 02/20 and 13/31 */
  assert.deepEqual(RW.EGTB.r.map(r => r[0]).filter(d => /^06\//.test(d)), ['06/24']);
  assert.ok(RW.EGKA.r.some(r => r[0] === '13/31') && RW.EGKA.r.some(r => r[0] === '02/20'));
  assert.deepEqual(CI.EGTB, { '*': 'V' });
});
test('v65: Popham is not in the AIP, so its runway, circuit and QFE are never given (Check with airfield, nothing spoken)', () => {
  const L = calls(['EGKA', 'EGHP'], 'G-XXXX').flatMap(c => (c.x || []).map(e => e[1])).filter(t => /runway|QFE/i.test(t));
  assert.ok(L.length > 0);
  assert.ok(calls(['EGKA', 'EGHP'], 'G-XXXX').some(c => (c.x || []).some(e => /runway \[designator: Check with airfield\]/.test(e[1]))));
});
test('v65: QFE is worked out from the runway threshold elevation, so it never contradicts the QNH example', () => {
  const t = calls(['EGKA', 'EGTB'], 'G-XXXX').flatMap(c => (c.x || []).map(e => e[1])).find(x => /QFE \[\d+\]/.test(x));
  const q = +/QFE \[(\d+)\]/.exec(t)[1];
  assert.ok(q < 1013 && q > 980, t);
  assert.equal(V.spoken('QFE [994]'), 'Q F E niner niner four');
});
test('v69: SafetyCom blind calls at every OpenStreetMap strip (arrival and departure, any call sign) are made from the recorded clips', () => {
  require('../data/uk-airstrips.js');
  const A = globalThis.window.UK_AIRSTRIPS || globalThis.UK_AIRSTRIPS;
  const miss = [];
  for (const cs of ['G-XXXX', 'G-CDEF'])
    for (const r of A.apt) {
      if (r[8].f && r[8].f !== '135.480') continue;
      const me = Object.assign({ lat: r[2], lon: r[3], name: r[1], short: r[1], icao: '', src: 'OpenStreetMap' }, r[8].f ? { osmF: r[8].f } : {});
      const far = { lat: r[2] - 25 / 60, lon: r[3], name: 'Southpoint', short: 'Southpoint', icao: '' };
      for (const wps of [[far, me], [me, Object.assign({}, far, { lat: r[2] + 25 / 60 })]]) {
        const rt = { wps, alt: 2000, legAlts: [] };
        for (const c of C.radioSequence(rt, C.analyse(rt, [], {}), { callsign: cs, groundspeedKt: 80, airspaces: [], ad: {}, lars: [], places: [], apt: A.apt }))
          for (const e of (c.x || [])) if (c.sc && !plan(e[1], e[0] === 'atc' ? 'c' : 'p', cs)) miss.push(e[1]);
      }
    }
  assert.equal(miss.length, 0, miss.slice(0, 4).join(' | '));
});
test('v69: strip-name respellings (Hykeham, Reston, Kirriemuir ...) and the SafetyCom wording are in the lexicon / dictionary', () => {
  const rv = fs.readFileSync(new URL('../server/radio-voice/render.py', import.meta.url), 'utf8');
  for (const w of ['hykeham', 'kirriemuir', 'reston', 'wickhambrook', 'rhoshirwaun']) assert.ok(new RegExp("'" + w + "':").test(rv), w);
  assert.ok(sets.p.has('lining up for departure'));
  assert.ok(sets.p.has('runway vacated'));
});

console.log(`\n${pass} passed`);
