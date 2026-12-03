// Unit tests for the Live weather airfield picker (js/wx-airfield.js) and its use by js/fly-check.js. Run: node tests/wx-airfield.test.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
function load(stored, fetchStub) {
  const ls = mem(); if (stored) ls.setItem('nppl_wx_airfield', stored);
  const ctx = { console, Date, Math, JSON, Intl, setTimeout, clearTimeout, AbortController, document: { getElementById: () => null }, localStorage: ls, sessionStorage: mem(), fetch: fetchStub || (async () => { throw new Error('offline'); }) };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['data/airfields.js', 'data/airfields-geo.js', 'data/airfields-detail.js', 'data/circuit-diagrams.js', 'data/wx-airfields.js', 'js/airfield-weather.js', 'js/wx-airfield.js', 'js/fly-check.js']) {
    let src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    if (f.startsWith('data/')) src = src.replace(/^const (\w+)\s*=/m, 'var $1 =');
    vm.runInContext(src, ctx, { filename: f });
  }
  return ctx;
}
let pass = 0; const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('list: every airfield has an ICAO code, a name and a UK position; Booker is the default', () => {
  const W = load().WxAirfield;
  assert.ok(W.list.length >= 100);
  W.list.forEach(a => { assert.match(a.icao, /^EG[A-Z]{2}$/); assert.ok(a.name); assert.ok(a.lat > 49 && a.lat < 61 && a.lon > -8.5 && a.lon < 2, a.icao); });
  assert.equal(W.get().icao, 'EGTB'); assert.equal(W.label(W.get()), 'Booker (EGTB)');
});
test('list: positions match the detailed UK AIP data already in the app', () => {
  const c = load(); const D = c.AIRFIELD_DETAIL, W = c.WxAirfield;
  Object.keys(D).forEach(k => { const a = W.list.find(x => x.icao === k); assert.ok(a, k); assert.ok(Math.abs(a.lat - D[k].lat) < 0.001 && Math.abs(a.lon - D[k].lon) < 0.001, k); });
});
test('search: names, other names and ICAO codes', () => {
  const W = load().WxAirfield;
  assert.equal(W.search('white waltham')[0].icao, 'EGLM');
  assert.equal(W.search('Shoreham')[0].icao, 'EGKA');
  assert.equal(W.search('brighton')[0].icao, 'EGKA');
  assert.equal(W.search('egtk')[0].icao, 'EGTK');
  assert.equal(W.search('booker')[0].icao, 'EGTB');
  assert.equal(W.search('zzzz').length, 0);
});
test('pick is remembered; reset goes back to Booker and forgets it', () => {
  const c = load(), W = c.WxAirfield;
  W.set('EGKA'); assert.equal(c.localStorage.getItem('nppl_wx_airfield'), 'EGKA');
  assert.equal(load('EGKA').WxAirfield.get().icao, 'EGKA');
  W.reset(); assert.equal(W.get().icao, 'EGTB'); assert.equal(c.localStorage.getItem('nppl_wx_airfield'), null);
  assert.equal(load('NOPE').WxAirfield.get().icao, 'EGTB');
});
test('Go / no-go follows the pick: points and runways (UK AIP AD 2.12 true bearings)', () => {
  const c = load(), W = c.WxAirfield, FC = c.FlyCheck;
  W.set('EGKA'); FC.airfieldChanged(false);
  const A = FC._t.AREA; assert.equal(A[0].icao, 'EGKA'); assert.equal(A[0].tag, 'Shoreham');
  const rw = FC._t.runways(); assert.equal(rw.map(r => r.ids).sort().join(' '), '02/20 06/24 13/31');
  const r20 = rw.find(r => r.ids === '02/20').ends; assert.ok(Math.abs(r20[0].hdg - 21.61) < 0.01 && Math.abs(r20[1].hdg - 201.61) < 0.05);
  W.set('EGTB'); FC.airfieldChanged(false);
  assert.ok(FC._t.runways().some(r => r.ids === '06/24'));
});
test('Go / no-go: an airfield with no runway data says so instead of making one up', () => {
  const c = load(), FC = c.FlyCheck;
  const H = 3600000, T0 = Date.UTC(2026, 10, 28, 9, 0), n = 4;
  const base = { wind_speed_10m: 8, wind_direction_10m: 240, wind_gusts_10m: 12, cloud_base: 900, cloud_cover_low: 60, visibility: 20000, precipitation: 0, weather_code: 3, freezing_level_height: 2000, temperature_2m: 8, dew_point_2m: 4 };
  const pt = () => { const o = { src: new Array(n).fill('ukv') }; for (const k in base) o[k] = new Array(n).fill(base[k]); return o; };
  const d = { times: Array.from({ length: n }, (_, i) => T0 + i * H), pts: [pt(), pt(), pt(), pt(), pt()], sun: [], prob: null, runs: {}, at: T0 };
  const r = FC.compute(d, T0, 2, true, { ...FC.DEFAULTS }, { runways: [], warnings: [], obs: null, now: T0 - H });
  const x = r.factors.find(f => f.id === 'xwind'); assert.equal(x.status, 'unknown'); assert.match(x.text, /runway data missing/);
});
test('METAR: own report when the airfield publishes one (Shoreham EGKA)', async () => {
  const seen = [];
  const c = load(null, async url => { seen.push(url); const icao = /icao=(\w+)/.exec(url)[1]; const metar = url.includes('metar') && icao === 'EGKA' ? 'EGKA 011220Z 20015KT 3500 -RADZ BKN006 11/11 Q1019=' : ''; return { ok: true, text: async () => metar }; });
  const r = await c.WxAirfield.metarFor(c.WxAirfield.list.find(a => a.icao === 'EGKA'));
  assert.equal(r.own, true); assert.equal(r.icao, 'EGKA');
});
test('METAR: no own report -> nearest station by distance, not a fixed one (White Waltham, Shoreham with none)', async () => {
  const c = load(null, async url => { const icao = /icao=(\w+)/.exec(url)[1]; return { ok: true, text: async () => (url.includes('metar') && icao !== 'EGKA' ? `${icao} 011220Z 20010KT 9999 FEW020 11/08 Q1018=` : '') }; });
  const W = c.WxAirfield, T = c.AirfieldWeather._t;
  const lm = W.list.find(a => a.icao === 'EGLM');
  const r = await W.metarFor(lm);
  const nearest = W.stations.map(s => ({ s, nm: T.distBrg(lm.lat, lm.lon, s.lat, s.lon).nm })).sort((a, b) => a.nm - b.nm)[0].s.icao;
  assert.equal(r.own, false); assert.equal(r.icao, nearest); assert.ok(r.nm > 0 && r.nm < 15);
  const ka = await W.metarFor(W.list.find(a => a.icao === 'EGKA'));
  assert.equal(ka.own, false); assert.equal(ka.ownTried, true); assert.notEqual(ka.icao, 'EGWU');
});

test('Clear button: wipes the box, focuses it and prompts; picking shows the airfield with Clear ready', () => {
  const c = load(); const ev = {};
  const el = (extra) => ({ hidden: false, value: '', innerHTML: '', focused: false, attrs: {}, listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { this.focused = true; }, select() { this.selected = true; }, blur() { this.focused = false; }, ...extra });
  const q = el(), list = el({ hidden: true }), x = el(), reset = el();
  const els = { 'lw-af-q': q, 'lw-af-list': list, 'lw-af-x': x, 'lw-af-reset': reset };
  c.document = { getElementById: id => els[id] || null }; 
  vm.runInContext(fs.readFileSync(new URL('../js/live-weather-ui.js', import.meta.url), 'utf8'), c, { filename: 'live-weather-ui.js' });
  const html = c.LiveWeatherUI._t.pickerHtml();
  assert.match(html, /id="lw-af-x"/); assert.match(html, /value="Wycombe Air Park \(Booker\) \(EGTB\)"/); assert.match(html, /Clear/);
  c.LiveWeatherUI._t.bindPicker();
  q.value = 'Wycombe Air Park (Booker) (EGTB)';
  const fire = (o, t, e) => (o.listeners[t] || []).forEach(f => f(e || { preventDefault() {}, target: o }));
  fire(q, 'focus'); assert.ok(q.selected, 'picked airfield is selected so typing replaces it'); assert.equal(list.hidden, true);
  fire(x, 'click');
  assert.equal(q.value, ''); assert.ok(q.focused, 'input focused'); assert.equal(list.hidden, false); assert.equal(x.hidden, true);
  assert.match(list.innerHTML, /Type an airfield name or code/);
  q.value = 'shoreham'; fire(q, 'input'); assert.equal(x.hidden, false); assert.match(list.innerHTML, /EGKA/);
});
for (const [name, fn] of tests) { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.message); process.exitCode = 1; } }
console.log(`\n${pass} tests passed`);
