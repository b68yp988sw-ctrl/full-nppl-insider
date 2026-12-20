// v72: Plan a Flight core (js/fly-nav-core.js). Run: node tests/fly-nav.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {}, console }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../js/fly-nav-core.js', import.meta.url), 'utf8'), ctx);
const K = ctx.FlyNavCore;
let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.stack || e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);
const EGTB = { lat: 51.6117, lon: -0.8083, icao: 'EGTB', short: 'Wycombe Air Park (Booker)' };
const EGKA = { lat: 50.8356, lon: -0.2972, icao: 'EGKA', short: 'Shoreham' };
const EGHP = { lat: 51.2033, lon: -1.0336, icao: 'EGHP', short: 'Popham' };

test('distance: one minute of latitude is one nautical mile (NM)', () => near(K.distNm({ lat: 51, lon: 0 }, { lat: 51 + 1 / 60, lon: 0 }), 1, 0.01));
test('distance: Booker to Shoreham is about 50 NM, bearing about 157 degrees true', () => {
  near(K.distNm(EGTB, EGKA), 50.4, 0.6, 'nm'); near(K.bearing(EGTB, EGKA), 157, 1.5, 'brg');
});
test('cross-track: a point east of a southbound track is left of it, west is right', () => {
  const a = { lat: 52, lon: 0 }, b = { lat: 51, lon: 0 };
  assert.ok(K.trackOffsets(a, b, { lat: 51.5, lon: 0.05 }).xtk < 0, 'east of southbound = left');
  assert.ok(K.trackOffsets(a, b, { lat: 51.5, lon: -0.05 }).xtk > 0, 'west of southbound = right');
  near(K.trackOffsets(a, b, { lat: 51.5, lon: 0 }).atk, 30, 0.1, 'along-track halfway');
});
test('next waypoint: on the first leg the next waypoint is the end of that leg', () => {
  const w = [EGTB, EGHP, EGKA], pos = { lat: 51.45, lon: -0.9 };
  const n = K.nextWaypoint(w, pos, null);
  assert.equal(n.idx, 1); near(n.dist, K.distNm(pos, EGHP), 1e-9);
});
test('next waypoint: within 0.5 NM of a turn it moves on to the next one', () => {
  const w = [EGTB, EGHP, EGKA];
  const pos = { lat: EGHP.lat + 0.3 / 60, lon: EGHP.lon };
  assert.equal(K.nextWaypoint(w, pos, 1).idx, 2);
});
test('next waypoint: once past a turn (along-track beyond the leg) it moves on even if more than 0.5 NM away', () => {
  const w = [{ lat: 52, lon: 0 }, { lat: 51.5, lon: 0 }, { lat: 51.5, lon: 1 }];
  assert.equal(K.nextWaypoint(w, { lat: 51.48, lon: 0.02 }, 1).idx, 2);
});
test('next waypoint: it never goes back to an earlier waypoint', () => {
  const w = [EGTB, EGHP, EGKA];
  assert.equal(K.nextWaypoint(w, { lat: 51.6, lon: -0.85 }, 2).idx, 2);
});
test('next waypoint: at the destination it says arrived', () => {
  const n = K.nextWaypoint([EGTB, EGKA], { lat: EGKA.lat, lon: EGKA.lon + 0.002 }, 1);
  assert.equal(n.idx, 1); assert.equal(n.done, true);
});
test('remaining distance: to the next waypoint plus the legs after it', () => {
  const w = [EGTB, EGHP, EGKA], pos = { lat: 51.45, lon: -0.9 };
  near(K.remainingNm(w, pos, 1), K.distNm(pos, EGHP) + K.distNm(EGHP, EGKA), 1e-9);
});
test('time to go: distance over ground speed; nothing below 20 kt (on the ground)', () => {
  near(K.minutesToGo(40, 80), 30, 1e-9); assert.equal(K.minutesToGo(40, 12), null); assert.equal(K.minutesToGo(40, null), null);
  assert.equal(K.fmtMins(30.2), '30 min'); assert.equal(K.fmtMins(95), '1 h 35 min');
});
test('ETA clock is UK time (Europe/London): 13:05 UTC on 10 July is 14:05 UK', () => assert.equal(K.ukClock(Date.UTC(2026, 6, 10, 13, 5)), '14:05'));
test('own position: speed and heading from the phone when given, metres to feet', () => {
  const o = K.ownFromFix({ latitude: 51, longitude: -1, accuracy: 8, altitude: 610, speed: 41.15, heading: 90 }, 1000, null);
  near(o.gsKt, 80, 0.1); assert.equal(o.trk, 90); near(o.altFt, 2001, 1);
});
test('own position: ground speed and track worked out from the last fix when the phone gives none', () => {
  const a = K.ownFromFix({ latitude: 51, longitude: -1, accuracy: 8, altitude: null, speed: null, heading: null }, 0, null);
  const b = K.ownFromFix({ latitude: 51 + (80 / 3600 * 3) / 60, longitude: -1, accuracy: 8, altitude: null, speed: null, heading: null }, 3000, a);
  near(b.gsKt, 80, 0.5); near(b.trk, 0, 0.5); assert.equal(b.altFt, null);
});
test('traffic fades: full for 15 s, fading to a quarter at 60 s, gone at 90 s', () => {
  assert.equal(K.targetOpacity(5), 1); assert.equal(K.targetOpacity(15), 1);
  near(K.targetOpacity(37.5), 0.625, 1e-9); assert.equal(K.targetOpacity(60), 0.25); assert.equal(K.targetOpacity(89), 0.25); assert.equal(K.targetOpacity(90), 0);
});
const FEED = { now: 1796861918001, ac: [
  { hex: '406b2c', flight: 'GABCD   ', r: 'G-ABCD', t: 'C42', alt_baro: 2300, gs: 78.2, track: 141.3, baro_rate: 512, lat: 51.3, lon: -0.6, seen_pos: 2.5, category: 'B4' },
  { hex: '43c6f1', r: 'G-XYZA', alt_baro: 'ground', lat: 51.47, lon: -0.45, seen_pos: 0.4 },
  { hex: '~2a1b3c', alt_baro: 1500, lat: 51.2, lon: -0.5, seen: 12 },
  { hex: '4ca123', flight: 'TWR', alt_baro: 0, lat: 51.47, lon: -0.45, category: 'C2' },
  { hex: 'abc000', flight: 'NOPOS' }
] };
test('internet feed (adsb.lol v2): callsign, registration, type, altitude, track, age; no position = left out', () => {
  const l = K.parseAdsbFeed(FEED, 1000000);
  assert.equal(l.length, 4);
  const a = l[0];
  assert.equal(a.id, '406b2c'); assert.equal(a.cs, 'GABCD'); assert.equal(a.reg, 'G-ABCD'); assert.equal(a.type, 'C42');
  assert.equal(a.altFt, 2300); assert.equal(a.altKind, 'pressure'); assert.equal(a.trk, 141.3); assert.equal(a.ts, 1000000 - 2500); assert.equal(a.vsFpm, 512);
  assert.equal(l[1].ground, true); assert.equal(l[1].cs, 'G-XYZA');
  assert.equal(l[2].id, '2a1b3c'); assert.equal(l[2].cs, '2A1B3C'); assert.equal(l[2].ts, 1000000 - 12000);
});
test('readsb aircraft.json ({ aircraft: [...] }) reads the same way', () => {
  const l = K.parseAdsbFeed({ now: 1, aircraft: FEED.ac }, 5000);
  assert.equal(l.length, 4);
});
test('the map shows aircraft in the air: on-ground reports and surface vehicles (category C1 to C3) are left off', () => {
  const l = K.airborne(K.parseAdsbFeed(FEED, 1000000));
  assert.deepEqual(Array.from(l.map(t => t.id)), ['406b2c', '2a1b3c']);
});
test('altitude text: rounded to 100 ft, "on ground", or "altitude unknown"', () => {
  assert.equal(K.fmtAlt({ altFt: 2340 }), '2,300 ft'); assert.equal(K.fmtAlt({ ground: true }), 'on ground'); assert.equal(K.fmtAlt({ altFt: null }), 'altitude unknown');
});
// GDL90 Traffic Report example from the GDL 90 Data Interface Specification (560-1058-00 Rev A, section 3.5.4)
const TR = [0x14, 0x00, 0xAB, 0x45, 0x49, 0x1F, 0xEF, 0x15, 0xA8, 0x89, 0x78, 0x0F, 0x09, 0xA9, 0x07, 0xB0, 0x01, 0x20, 0x01, 0x4E, 0x38, 0x32, 0x35, 0x56, 0x20, 0x20, 0x20, 0x00];
const frame = (m) => { const c = K.gdlCrc(m), body = m.concat([c & 255, c >> 8]), out = [0x7E]; body.forEach(b => { if (b === 0x7E || b === 0x7D) out.push(0x7D, b ^ 0x20); else out.push(b); }); out.push(0x7E); return Uint8Array.from(out); };
test('GDL90: the specification\'s Heartbeat example passes the CRC check', () => {
  const f = K.gdlFrames([0x7E, 0x00, 0x81, 0x41, 0xDB, 0xD0, 0x08, 0x02, 0xB3, 0x8B, 0x7E]);
  assert.equal(f.length, 1); assert.equal(f[0][0], 0);
});
test('GDL90: a corrupted message is dropped', () => assert.equal(K.gdlFrames([0x7E, 0x00, 0x81, 0x41, 0xDB, 0xD0, 0x08, 0x03, 0xB3, 0x8B, 0x7E]).length, 0));
test('GDL90: the specification\'s Traffic Report example decodes (N825V, 44.90708 N 122.99488 W, 5,000 ft, 123 kt, track 45, +64 ft/min)', () => {
  const l = K.parseGdl90(frame(TR), 777);
  assert.equal(l.length, 1);
  const t = l[0];
  assert.equal(t.id, 'ab4549'); assert.equal(t.cs, 'N825V'); near(t.lat, 44.90708, 1e-4); near(t.lon, -122.99488, 1e-4);
  assert.equal(t.altFt, 5000); assert.equal(t.gsKt, 123); assert.equal(t.trk, 45); assert.equal(t.vsFpm, 64); assert.equal(t.ground, false);
  assert.equal(t.src, 'pilotaware'); assert.equal(t.ts, 777);
});
test('GDL90: byte-stuffed values (0x7E, 0x7D inside the message) are unstuffed', () => {
  const m = TR.slice(); m[17] = 0x7E; /* track byte = 0x7E */
  const t = K.parseGdl90(frame(m), 1)[0];
  near(t.trk, 0x7E * 360 / 256, 1e-9);
});
test('GDL90: the Ownship Report (message 10) is not shown as traffic', () => {
  const m = TR.slice(); m[0] = 10;
  const l = K.parseGdl90(frame(m), 1);
  assert.equal(l[0].own, true); assert.equal(K.mergeTargets([l], 1).length, 0);
});
test('merge: the newest report wins; PilotAware beats the internet feed when about as new; over 90 s old is dropped', () => {
  const now = 100000;
  const net = [{ id: 'a', ts: now - 3000, src: 'internet', lat: 1, lon: 1 }, { id: 'b', ts: now - 95000, src: 'internet' }, { id: 'c', ts: now - 1000, src: 'internet' }];
  const paw = [{ id: 'a', ts: now - 4000, src: 'pilotaware' }, { id: 'c', ts: now - 30000, src: 'pilotaware' }];
  const m = K.mergeTargets([net, paw], now);
  const by = Object.fromEntries(m.map(t => [t.id, t]));
  assert.equal(by.a.src, 'pilotaware'); assert.equal(by.c.src, 'internet'); assert.ok(!by.b);
});
test('recent routes: newest first, one per From and To pair, at most 12', () => {
  let l = K.addRecent([], [EGTB, EGKA], 1);
  l = K.addRecent(l, [EGTB, EGHP], 2);
  assert.equal(l[0].title, 'Wycombe Air Park (Booker) to Popham'); assert.equal(l.length, 2);
  l = K.addRecent(l, [EGTB, { lat: 51.4, lon: -0.6 }, EGKA], 3);
  assert.equal(l.length, 2, 'same From and To replaces the old entry'); assert.equal(l[0].wps.length, 3); assert.equal(l[0].title, 'Wycombe Air Park (Booker) to Shoreham');
  near(l[0].nm, K.distNm(EGTB, { lat: 51.4, lon: -0.6 }) + K.distNm({ lat: 51.4, lon: -0.6 }, EGKA), 0.06);
  for (let i = 0; i < 20; i++) l = K.addRecent(l, [EGTB, { lat: 50 + i / 10, lon: 0 }], 10 + i);
  assert.equal(l.length, K.RECENT_MAX);
  assert.equal(K.addRecent(l, [EGTB], 99).length, K.RECENT_MAX, 'a single point is not a route');
});
test('favourites: toggling adds, then removes; isFav finds it', () => {
  let f = K.toggleFav([], EGKA);
  assert.equal(f.length, 1); assert.ok(K.isFav(f, EGKA)); assert.ok(!K.isFav(f, EGHP));
  f = K.toggleFav(f, EGHP); assert.equal(f[0].icao, 'EGHP');
  f = K.toggleFav(f, Object.assign({}, EGKA)); assert.equal(f.length, 1); assert.ok(!K.isFav(f, EGKA));
});
test('wiring: both scripts load before the route chart, are cached offline, and Help & terms explains the limits', () => {
  const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const html = rd('index.html'), sw = rd('sw.js'), ht = rd('js/help-terms.js');
  const i1 = html.indexOf('js/fly-nav-core.js'), i2 = html.indexOf('js/fly-nav.js'), i3 = html.indexOf('js/route-chart-ui.js');
  assert.ok(i1 > 0 && i1 < i2 && i2 < i3);
  assert.ok(sw.includes("'./js/fly-nav-core.js'") && sw.includes("'./js/fly-nav.js'"));
  assert.match(ht, /not for collision avoidance/i); assert.match(ht, /cross-origin resource sharing \(CORS\)/); assert.match(ht, /User Datagram Protocol \(UDP\)/);
});
test('relay worker: only the adsb.lol point request, only the app\'s own address, no wildcard CORS', () => {
  const w = fs.readFileSync(new URL('../server/traffic-relay/worker.js', import.meta.url), 'utf8');
  assert.match(w, /https:\/\/api\.adsb\.lol/); assert.match(w, /'https:\/\/b68yp988sw-ctrl\.github\.io'/);
  assert.ok(!/Allow-Origin': '\*'/.test(w)); assert.match(w, /\\\/v2\\\/point\\\//);
});

test('v73 wiring: Plan a Flight is the full-screen Plan tab with a bottom sheet; no separate Home tile; checks hub kept', () => {
  const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const app = rd('js/app.js'), rc = rd('js/route-chart-ui.js'), fn = rd('js/fly-nav.js'), css = rd('css/styles.css');
  assert.ok(!/data-go="fly"/.test(app), 'no separate Plan a Flight tile');
  assert.ok(/case 'plan': html = \(typeof RouteChartUI[^\n]*fly: true/.test(app), 'Plan tab renders the map');
  assert.ok(/case 'plan-hub': html = viewPlan\(\)/.test(app), 'checks hub kept as plan-hub');
  assert.ok(/route\.name === 'plan'\) && typeof RouteChartUI/.test(app), 'map mounted on the Plan tab');
  assert.ok(/classList\.toggle\('fp-open'/.test(app) && /html\.fp-open \.top-stack, html\.fp-open \.bottom-nav/.test(css), 'header and tab bar hidden on the map');
  assert.ok(!/fp-sec fp-more/.test(rc) && !/<h3 class="fn-h">More<\/h3>/.test(rc), 'v97: the More section is removed from the sheet');
  for (const id of ['fp-sheet', 'fp-handle', 'fp-layers', 'fp-layerpop', 'rc-q-arr', 'fp-routecard', 'rc-stamp', 'rc-moderow', 'rc-fsundo', 'rc-fsclear']) assert.ok(rc.includes('id="' + id + '"'), id);
  assert.ok(/class="fp-endlab fp-tolab"[^]*Flying to<\/label>/.test(rc) && /class="fp-endlab fp-fromlab"[^]*Flying from<\/label>/.test(rc), "Flying from / Flying to labels");
  assert.ok(/const DETENTS = \['collapsed', 'half', 'full'\]/.test(fn) && /function setNavMode/.test(fn) && /id="fn-navbar"/.test(fn));
});
console.log(`\n${pass} passed`);

test('v97: Flying from comes before Flying to; no Favourites, Recent routes, Live traffic or stars in Plan a Flight', () => {
  const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const rc = rd('js/route-chart-ui.js'), fn = rd('js/fly-nav.js');
  const i = rc.indexOf('id="fp-route"');
  assert.ok(i > 0 && rc.indexOf('fp-fromlab', i) < rc.indexOf('fp-tolab', i), 'Flying from is first');
  const fly = rc.slice(rc.indexOf('function viewFly('), rc.indexOf('function renderFlyCard('));
  assert.ok(fly.length > 100 && !/fn-star|fn-favs|fn-recents|fn-traffic|fn-tfcnote|fn-relay/.test(fly + fn), 'removed sections leave no markup');
  assert.ok(/fn-needle/.test(fn) && /id="fn-recentre"/.test(fn) && /FLY_ZOOM = 13/.test(fn), 'needle, Re-centre and closer zoom');
  const det = fn.slice(fn.indexOf('function detach()'), fn.indexOf('function onUserPan'));
  assert.ok(!/clearWatch/.test(det), 'leaving Plan a Flight does not stop the GPS watch');
});
