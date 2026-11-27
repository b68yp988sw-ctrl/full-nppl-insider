// Unit tests for the go / caution / no-go rules in js/fly-check.js. Run: node tests/fly-check.test.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const ctx = { console, Date, Math, JSON, Intl, setTimeout, clearTimeout, AbortController, localStorage: mem(), sessionStorage: mem() };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['data/airfields-geo.js', 'data/airfields-detail.js', 'data/circuit-diagrams.js', 'js/airfield-weather.js', 'js/fly-check.js']) {
  let src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  if (f.startsWith('data/')) src = src.replace(/^const (\w+)\s*=/m, 'var $1 ='); // make data globals visible in the context
  vm.runInContext(src, ctx, { filename: f });
}
const FC = ctx.FlyCheck, T = FC._t;
const L = { ...FC.DEFAULTS };
const H = 3600000, T0 = Date.UTC(2026, 10, 28, 9, 0); // Sat 28 Nov 2026 09:00 UTC = 09:00 UK time
const NOW = T0 - H;
// synthetic forecast: n hours, 5 identical points, overridable per variable
function data(over = {}, n = 6) {
  const base = { wind_speed_10m: 8, wind_direction_10m: 240, wind_gusts_10m: 12, cloud_base: 900, cloud_cover_low: 60, visibility: 20000, precipitation: 0, weather_code: 3, freezing_level_height: 2000, temperature_2m: 8, dew_point_2m: 4 };
  const pt = () => { const o = { src: new Array(n).fill('ukv') }; for (const k in base) o[k] = Array.from({ length: n }, (_, i) => (k in over ? (typeof over[k] === 'function' ? over[k](i) : over[k]) : base[k])); return o; };
  return { times: Array.from({ length: n }, (_, i) => T0 + i * H), pts: [pt(), pt(), pt(), pt(), pt()], sun: [{ ymd: '2026-11-28', rise: Date.UTC(2026, 10, 28, 7, 40), set: Date.UTC(2026, 10, 28, 15, 58) }], prob: null, runs: { ukv: { init: NOW - 3 * H } }, at: NOW };
}
const RW = [{ ids: '06/24', ends: [{ id: '06', hdg: 62.4 }, { id: '24', hdg: 242.4 }] }];
const run = (d, ext = {}, hours = 3, lim = L) => FC.compute(d, T0, hours, true, lim, { runways: RW, warnings: [], obs: null, now: NOW, ...ext });
const f = (r, id) => r.factors.find(x => x.id === id);
let pass = 0; const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.message); process.exitCode = 1; } };

test('runway data: Booker 06/24 true headings from the app data', () => { const r = T.runways(); assert.ok(r.length >= 1); const e = r[0].ends.map(x => Math.round(x.hdg)); assert.ok(e.includes(62) || e.includes(63)); });
test('components: wind straight down runway 24 gives headwind, no crosswind', () => { const c = T.components(242.4, 10, 242.4); assert.equal(Math.round(c.cross), 0); assert.equal(Math.round(c.head), 10); });
test('components: wind at 90° gives full crosswind, side right', () => { const c = T.components(332.4, 10, 242.4); assert.equal(Math.round(c.cross), 10); assert.equal(c.side, 'right'); assert.equal(Math.round(c.head), 0); });
test('components: tailwind is negative headwind', () => { const c = T.components(62.4, 10, 242.4); assert.equal(Math.round(c.head), -10); });

test('good day inside every limit, METAR and TAF agree -> GO', () => {
  const d = data({ cloud_base: 1200 / 3.28084 * 2 }); // ~2400 ft
  const obs = { icao: 'EGWU', name: 'Northolt', nm: 16, metar: { time: NOW - 20 * 60000, wind: { dir: 240, spd: 8, gust: null }, vis: 10000, ceil: 3000 }, taf: { issued: NOW - 2 * H, valid: [NOW - 2 * H, NOW + 22 * H], segs: [{ kind: 'main', from: NOW - 2 * H, to: NOW + 22 * H, wind: { dir: 240, spd: 8, gust: null }, vis: 10000, ceil: 3000 }] } };
  const now = T0 + 20 * 60000;
  const r = run(d, { now, obs: { ...obs, metar: { ...obs.metar, time: new Date(now - 20 * 60000) } } });
  assert.equal(r.rating, 'go', JSON.stringify(r.factors.filter(x => x.status !== 'ok' && x.status !== 'info')));
  assert.match(FC.summary(r).join(' '), /inside your limits/);
});
test('calm wind -> wind ok, crosswind 0, text says calm', () => {
  const r = run(data({ wind_speed_10m: 0, wind_gusts_10m: 0, wind_direction_10m: 0, cloud_base: 800 }));
  assert.equal(f(r, 'wind').status, 'ok'); assert.match(f(r, 'wind').text, /calm/); assert.equal(f(r, 'xwind').value, 0); assert.equal(f(r, 'xwind').status, 'ok');
});
test('gusts over limit in one hour of the window -> NO-GO (worst hour wins, not the first hour)', () => {
  const r = run(data({ wind_gusts_10m: i => i === 2 ? 24 : 12, cloud_base: 800 }));
  assert.equal(f(r, 'gust').status, 'nogo'); assert.equal(f(r, 'gust').value, 24); assert.equal(r.rating, 'nogo'); assert.match(f(r, 'gust').text, /11:00/);
});
test('gust over limit outside the window is ignored', () => {
  const r = run(data({ wind_gusts_10m: i => i === 4 ? 30 : 12, cloud_base: 800 }), {}, 3);
  assert.equal(f(r, 'gust').value, 12);
});
test('gust spread: 8 kt mean with 19 kt gust (11 kt spread) over a 10 kt limit -> NO-GO', () => {
  const r = run(data({ wind_gusts_10m: 19, cloud_base: 800 })); assert.equal(f(r, 'spread').status, 'nogo'); assert.equal(f(r, 'spread').value, 11);
});
test('within 3 kt of the mean wind limit -> CAUTION', () => { const r = run(data({ wind_speed_10m: 13, wind_gusts_10m: 15, cloud_base: 800 })); assert.equal(f(r, 'wind').status, 'caution'); });
test('crosswind on runway 06/24: wind from 332° at 12 kt -> 12 kt crosswind on both ends, NO-GO', () => {
  const r = run(data({ wind_direction_10m: 332, wind_speed_10m: 12, wind_gusts_10m: 14, cloud_base: 800 }));
  const x = f(r, 'xwind'); assert.equal(x.value, 12); assert.equal(x.status, 'nogo');
  assert.equal(JSON.stringify(x.ends.map(e => e.xMax)), '[12,12]');
});
test('crosswind each runway end: wind from 120° at 10 kt, best end 06 has headwind, 24 has tailwind', () => {
  const r = run(data({ wind_direction_10m: 120, wind_speed_10m: 10, wind_gusts_10m: 12, cloud_base: 800 }));
  const x = f(r, 'xwind'); const e06 = x.ends.find(e => e.id === '06'), e24 = x.ends.find(e => e.id === '24');
  assert.equal(r.runway.end, '06'); assert.ok(e06.headMin > 0); assert.ok(e24.headMin < 0);
  assert.equal(e06.xMax, Math.round(10 * Math.abs(Math.sin((120 - 62.4) * Math.PI / 180))));
});
test('sustained crosswind inside limit but gust crosswind over it -> CAUTION', () => {
  const r = run(data({ wind_direction_10m: 332, wind_speed_10m: 6, wind_gusts_10m: 14, cloud_base: 800 }));
  const x = f(r, 'xwind'); assert.equal(x.value, 6); assert.equal(x.gust, 14); assert.equal(x.status, 'caution');
});
test('runway data missing -> crosswind Not available, rating at least CAUTION', () => {
  const r = FC.compute(data({ cloud_base: 800 }), T0, 3, true, L, { runways: [], warnings: [], obs: null, now: NOW });
  assert.equal(f(r, 'xwind').status, 'unknown'); assert.match(f(r, 'xwind').text, /Not available/); assert.notEqual(r.rating, 'go');
});
test('cloud base below limit (model) -> NO-GO', () => { const r = run(data({ cloud_base: 300 })); assert.equal(f(r, 'cloud').status, 'nogo'); assert.match(f(r, 'cloud').text, /model estimate/); });
test('no model cloud base (global model hours) -> estimated from dew point spread and labelled', () => {
  const r = run(data({ cloud_base: null, temperature_2m: 8, dew_point_2m: 3 })); // 5 °C × 400 = 2000 ft
  assert.equal(f(r, 'cloud').value, 2000); assert.ok(f(r, 'cloud').estimated); assert.match(f(r, 'cloud').text, /estimated from temperature and dew point/);
});
test('cloud base and dew point both missing -> Not available (no guessing)', () => {
  const r = run(data({ cloud_base: null, dew_point_2m: null })); assert.equal(f(r, 'cloud').status, 'unknown'); assert.equal(f(r, 'cloud').text, 'Not available');
});
test('little low cloud -> cloud ok even with no base', () => { const r = run(data({ cloud_cover_low: 5, cloud_base: null })); assert.equal(f(r, 'cloud').status, 'ok'); });
test('all wind data missing -> Not available for wind, gusts, crosswind; rating not GO', () => {
  const r = run(data({ wind_speed_10m: null, wind_gusts_10m: null, wind_direction_10m: null, cloud_base: 800 }));
  ['wind', 'gust', 'spread', 'xwind'].forEach(id => assert.equal(f(r, id).status, 'unknown', id)); assert.notEqual(r.rating, 'go');
});
test('visibility below limit -> NO-GO; 10 km or more wording', () => {
  assert.equal(f(run(data({ visibility: 3000, cloud_base: 800 })), 'vis').status, 'nogo');
  assert.equal(f(run(data({ cloud_base: 800 })), 'vis').text, '10 km or more');
});
test('thunderstorm code -> NO-GO; light rain -> CAUTION', () => {
  assert.equal(f(run(data({ weather_code: 95, cloud_base: 800 })), 'rain').status, 'nogo');
  assert.equal(f(run(data({ precipitation: 0.4, weather_code: 61, cloud_base: 800 })), 'rain').status, 'caution');
});
test('freezing level at or below planned altitude with cloud about -> NO-GO; missing -> Not available', () => {
  assert.equal(f(run(data({ freezing_level_height: 800, cloud_base: 800 })), 'freeze').status, 'nogo');
  assert.equal(f(run(data({ freezing_level_height: null, cloud_base: 800 })), 'freeze').status, 'unknown');
});
test('flight past sunset -> NO-GO', () => { const r = FC.compute(data({ cloud_base: 800 }, 9), T0 + 6 * H, 2, true, L, { runways: RW, warnings: [], obs: null, now: NOW }); assert.equal(f(r, 'daylight').status, 'nogo'); });
test('yellow warning -> CAUTION; amber -> NO-GO; not switched on -> "not checked", no effect on rating', () => {
  const w = lv => run(data({ cloud_base: 800 }), { warnings: [{ level: lv, types: ['WIND'], line: lv + ' wind warning' }] });
  assert.equal(f(w('YELLOW'), 'warn').status, 'caution'); assert.equal(f(w('AMBER'), 'warn').status, 'nogo');
  assert.equal(f(run(data({ cloud_base: 800 }), { warnings: null }), 'warn').status, 'unchecked');
});
test('METAR disagrees with model (25 kt reported vs 8 kt forecast) -> CAUTION with the difference', () => {
  const now = T0 + 20 * 60000;
  const r = run(data({ cloud_base: 800 }), { now, obs: { icao: 'EGWU', name: 'Northolt', nm: 16, metar: { time: new Date(now - 10 * 60000), wind: { dir: 240, spd: 25, gust: 35 }, vis: 10000, ceil: null }, taf: null } });
  const m = f(r, 'metar'); assert.equal(m.status, 'caution'); assert.match(m.text, /25 kt reported, 8 kt forecast/); assert.match(m.text, /16 nautical miles \(NM\) away, 10 minutes old/);
});
test('METAR when the forecast has no value for now -> Not available, not "agrees"', () => {
  const r = run(data({ cloud_base: 800 }), { obs: { icao: 'EGWU', name: 'Northolt', nm: 16, metar: { time: new Date(NOW - 10 * 60000), wind: { dir: 240, spd: 8 } }, taf: null } });
  assert.equal(f(r, 'metar').status, 'unknown'); assert.match(f(r, 'metar').text, /Not available/);
});
test('METAR older than 90 minutes -> Not available', () => {
  const r = run(data({ cloud_base: 800 }), { obs: { icao: 'EGWU', name: 'Northolt', nm: 16, metar: { time: new Date(NOW - 3 * H), wind: { dir: 240, spd: 8 } }, taf: null } });
  assert.equal(f(r, 'metar').status, 'unknown'); assert.match(f(r, 'metar').text, /too old/);
});
test('TAF parser + TEMPO cloud below limit inside the window -> CAUTION; TAF that does not cover the window -> Not available', () => {
  const dd = String(new Date(NOW).getUTCDate()).padStart(2, '0');
  const tf = T.parseTafSegs(`EGWU ${dd}0500Z ${dd}06/${dd}24 24008KT 9999 BKN030 TEMPO ${dd}09/${dd}12 4000 RADZ BKN008`);
  assert.ok(tf && tf.segs.length === 2, JSON.stringify(tf)); assert.equal(tf.segs[1].ceil, 800);
  const obs = { icao: 'EGWU', name: 'Northolt', nm: 16, metar: { time: new Date(NOW - 10 * 60000), wind: { dir: 240, spd: 8 } }, taf: tf };
  // window today 09:00-12:00 UTC: use real dates from the TAF
  const d = data({ cloud_base: 800 }); const shift = tf.segs[1].from - T0; d.times = d.times.map(t => t + shift); d.sun = [{ ymd: new Date(tf.segs[1].from).toISOString().slice(0, 10), rise: tf.segs[1].from - 2 * H, set: tf.segs[1].from + 7 * H }];
  const r = FC.compute(d, tf.segs[1].from, 3, true, L, { runways: RW, warnings: [], obs, now: tf.segs[1].from - H });
  assert.equal(f(r, 'taf').status, 'caution'); assert.match(f(r, 'taf').text, /cloud ceiling 800 ft \(temporarily\)/); assert.match(f(r, 'taf').text, /visibility 4.0 km/);
  const r2 = FC.compute(d, tf.valid[1] + H, 1, true, L, { runways: RW, warnings: [], obs, now: tf.segs[1].from - H });
  if (r2) assert.equal(f(r2, 'taf').status, 'unknown');
});
test('old model run (UK 2 km run 15 hours old) -> forecast flagged Not available', () => {
  const d = data({ cloud_base: 800 }); d.runs.ukv.init = NOW - 15 * H; const r = run(d); assert.equal(f(r, 'data').status, 'unknown'); assert.match(f(r, 'data').text, /old/);
});
test('model source named per hour: global-only hours say "Met Office global 10 km model"', () => {
  const d = data({ cloud_base: 800 }); d.pts.forEach(p => p.src = p.src.map(() => 'glob')); d.runs.glob = { init: NOW - 6 * H };
  assert.match(f(run(d), 'data').text, /Met Office global 10 km model, run of/);
});
test('mergeModels: uses UK 2 km where present, global after, and never takes cloud base or freezing level from global', () => {
  const U = 'ukmo_uk_deterministic_2km', G = 'ukmo_global_deterministic_10km';
  const h = { time: ['a', 'b'] }; for (const v of ['wind_speed_10m', 'cloud_base', 'freezing_level_height', 'visibility']) { h[`${v}_${U}`] = [1, null]; h[`${v}_${G}`] = [2, 3]; }
  const m = T.mergeModels(h); const J = JSON.stringify; assert.equal(J(m.src), '["ukv","glob"]'); assert.equal(J(m.wind_speed_10m), '[1,3]'); assert.equal(J(m.cloud_base), '[1,null]'); assert.equal(J(m.freezing_level_height), '[1,null]'); assert.equal(J(m.visibility), '[1,3]');
});
test('summary is plain text from templates: names the problem item, its number and the limit', () => {
  const s = FC.summary(run(data({ cloud_base: 300 }))).join(' '); assert.match(s, /One item is outside your limits/); assert.match(s, /Cloud base lowest about 1,000 ft above ground/); assert.match(s, /below your 1,500 ft limit/);
});
console.log(`\n${pass} tests passed`);
