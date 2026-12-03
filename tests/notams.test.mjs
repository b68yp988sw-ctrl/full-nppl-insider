// Unit tests for the NATS PIB NOTAM parser and the Live NOTAMs page helpers.
// Run: node tests/notams.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { parseCoord, parseValidity, parseNotamBlock, parsePib, categoryOf, titleOf, isUkNotam } from '../server/fetch-notams.mjs';

const require = createRequire(import.meta.url);
const Geom = require('../js/notams-geom.js');

let pass = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n', e.message); process.exitCode = 1; } };

test('coord: degrees and minutes west', () => {
  const p = parseCoord('5407N00312W');
  assert.ok(p);
  assert.equal(Math.round(p.lat * 1000) / 1000, 54.117);
  assert.equal(Math.round(p.lon * 1000) / 1000, -3.2);
});
test('coord: with seconds and a space', () => {
  const p = parseCoord('512011N 0003211W');
  assert.ok(p);
  assert.ok(Math.abs(p.lat - (51 + 20 / 60 + 11 / 3600)) < 1e-6);
  assert.ok(Math.abs(p.lon - -(0 + 32 / 60 + 11 / 3600)) < 1e-6);
});
test('coord: rejects junk', () => { assert.equal(parseCoord('not a coord'), null); });

test('validity: YYMMDDHHMM is UTC', () => {
  const v = parseValidity('2612041045');
  assert.equal(v.iso, '2026-12-04T10:45:00Z');
  assert.equal(v.perm, false);
  assert.equal(v.estimated, false);
});
test('validity: PERM and EST', () => {
  assert.equal(parseValidity('PERM').perm, true);
  assert.equal(parseValidity('2612152359EST').estimated, true);
  assert.equal(parseValidity('2612152359EST').iso, '2026-12-15T23:59:00Z');
});

test('category: danger, restricted, obstacle, warning, aerodrome', () => {
  assert.equal(categoryOf('RD', 'CA', 'WAR', ''), 'danger');
  assert.equal(categoryOf('RT', 'CA', 'WAR', ''), 'restricted');
  assert.equal(categoryOf('OB', 'CE', 'AD', ''), 'obstacle');
  assert.equal(categoryOf('WU', 'LW', 'WAR', ''), 'warning');
  assert.equal(categoryOf('FA', 'LC', 'AD', 'AD CLSD'), 'aerodrome');
});

test('title: closed aerodrome and unmanned aircraft', () => {
  assert.equal(titleOf('FA', 'LC', 'AD CLSD'), 'Aerodrome closed');
  assert.equal(titleOf('WU', 'LW', 'UAS OPR WI 1NM'), 'Unmanned aircraft');
});

test('UK filter keeps EGTT and EG ItemA, drops a lone foreign FIR', () => {
  assert.equal(isUkNotam('EGTT', ['EGLL']), true);
  assert.equal(isUkNotam('LFXX', ['LFFF', 'EGTT']), true);
  assert.equal(isUkNotam('LFFF', ['LFFF']), false);
});

test('parse one aerodrome-closed NOTAM from a PIB fragment', () => {
  const xml = `<Notam OriginalMessage="false" PIBSection="AD">
    <Series>L</Series><Number>7520</Number><Year>26</Year><Type>N</Type>
    <QLine><FIR>EGTT</FIR><Code23>FA</Code23><Code45>LC</Code45><Scope>A</Scope></QLine>
    <Coordinates>5408N00316W</Coordinates><Radius>5</Radius>
    <ItemA>EGNL</ItemA>
    <StartValidity>2612041045</StartValidity><EndValidity>2612041145</EndValidity>
    <ItemE>AD CLSD</ItemE>
  </Notam>`;
  const n = parseNotamBlock(xml);
  assert.equal(n.id, 'L7520/26');
  assert.equal(n.location, 'EGNL');
  assert.equal(n.category, 'aerodrome');
  assert.equal(n.title, 'Aerodrome closed');
  assert.equal(n.text, 'AD CLSD');
  assert.equal(n.validFrom, '2026-12-04T10:45:00Z');
  assert.equal(n.validTo, '2026-12-04T11:45:00Z');
  assert.equal(n.radiusNm, 5);
  assert.ok(Math.abs(n.lat - (54 + 8 / 60)) < 1e-6);
});

test('parsePib on a tiny bulletin deduplicates and counts', () => {
  const xml = `<?xml version="1.0"?><Pib>
    <AreaPIBHeader><Issued>2026-12-01T12:00:30+00:00</Issued>
      <Validity><ValidFrom>2026-12-01T12:00:30+00:00</ValidFrom><ValidTo>2026-12-08T12:00:00+00:00</ValidTo></Validity>
      <AerodromeList><Aerodrome><Code>EGNL</Code><Name>WALNEY</Name></Aerodrome></AerodromeList>
    </AreaPIBHeader>
    <FIRSection><ICAO>EGTT</ICAO>
      <Notam PIBSection="AD"><Series>L</Series><Number>1</Number><Year>26</Year><Type>N</Type>
        <QLine><FIR>EGTT</FIR><Code23>FA</Code23><Code45>LC</Code45></QLine>
        <Coordinates>5408N00316W</Coordinates><Radius>5</Radius>
        <ItemA>EGNL</ItemA><StartValidity>2612041045</StartValidity><EndValidity>2612041145</EndValidity>
        <ItemE>AD CLSD</ItemE></Notam>
    </FIRSection>
    <FIRSection><ICAO>EGPX</ICAO>
      <Notam PIBSection="AD"><Series>L</Series><Number>1</Number><Year>26</Year><Type>N</Type>
        <QLine><FIR>EGTT</FIR><Code23>FA</Code23><Code45>LC</Code45></QLine>
        <Coordinates>5408N00316W</Coordinates><Radius>5</Radius>
        <ItemA>EGNL</ItemA><StartValidity>2612041045</StartValidity><EndValidity>2612041145</EndValidity>
        <ItemE>AD CLSD</ItemE></Notam>
    </FIRSection>
  </Pib>`;
  const d = parsePib(xml);
  assert.equal(d.count, 1);
  assert.equal(d.aerodromes.EGNL.name, 'WALNEY');
  assert.equal(d.pibGeneratedAt, '2026-12-01T12:00:30Z');
});

const xmlPath = new URL('../data/uk-notams.json', import.meta.url);
const live = JSON.parse(fs.readFileSync(xmlPath, 'utf8'));
test('live uk-notams.json has a real PIB and UK NOTAMs', () => {
  assert.ok(live.count >= 100, 'expected a full UK bulletin, got ' + live.count);
  assert.ok(live.pibGeneratedAt);
  assert.ok(live.notams.every(n => n.id && n.text != null && n.category));
  assert.ok(live.notams.some(n => n.lat != null && n.radiusNm > 0));
});

// UI helpers
const ctx = { console, Date, Math, JSON, Intl, setTimeout, clearTimeout, AbortController, NotamsGeom: Geom, document: { getElementById() { return null; }, createElement() { return { style: {}, appendChild() {} }; }, head: { appendChild() {} }, addEventListener() {}, removeEventListener() {} }, window: {}, location: { href: '' } };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../js/notams-ui.js', import.meta.url), 'utf8'), ctx, { filename: 'notams-ui.js' });
const T = ctx.NotamsUI._t;

test('height line: Surface to 1,500 feet AMSL', () => {
  assert.equal(T.heightLine('SFC', '1500FT AMSL'), 'Surface to 1,500 feet above mean sea level (AMSL)');
});
test('height line: unlimited and flight level', () => {
  assert.equal(T.formatLimit('UNL'), 'Unlimited');
  assert.equal(T.formatLimit('FL195'), 'Flight level 195');
});
test('badge: closed aerodrome is red, drone warning is amber, crane is info', () => {
  assert.equal(T.badgeOf({ category: 'aerodrome', qCode: 'QFALC', title: 'Aerodrome closed', text: 'AD CLSD' }), 'red');
  assert.equal(T.badgeOf({ category: 'danger', qCode: 'QRDCA', title: 'Danger area activated', text: '' }), 'red');
  assert.equal(T.badgeOf({ category: 'warning', qCode: 'QWULW', title: 'Unmanned aircraft', text: '' }), 'amber');
  assert.equal(T.badgeOf({ category: 'obstacle', qCode: 'QOBCE', title: 'Obstacle erected', text: 'CRANE' }), 'info');
  assert.equal(T.badgeOf({ category: 'aerodrome', qCode: 'QFALT', title: 'Aerodrome limited', text: 'AD CLSD TO VISITING FIXED-WING ACFT' }), 'red');
});
test('UK time label includes UK time and UTC in brackets', () => {
  const s = T.ukWhen('2026-12-01T12:00:30Z');
  assert.match(s, /12:00 UK time \(12:00 UTC\)/);
  assert.match(s, /Tue, 1 Dec 2026/);
});
test('distance Booker to White Waltham is about 7 NM', () => {
  const d = T.nmBetween(51.61167, -0.80833, 51.50056, -0.77472);
  assert.ok(d > 6 && d < 8, d);
});


test('keyword search: drone matches unmanned/UAS text, crane and ID match, phrase matches airfield', () => {
  const fields = { byIcao: new Map([['EGLM', { name: 'White Waltham', icao: 'EGLM' }], ['EGTB', { name: 'Wycombe Air Park (Booker)', icao: 'EGTB' }]]), list: [] };
  const drone = { id: 'H7373/26', title: 'Unmanned aircraft', text: 'UAS OPR WI 1NM RADIUS', location: 'EGTT', locations: ['EGTT'], category: 'warning', qCode: 'QWULW' };
  const crane = { id: 'N827/26', title: 'Obstacle erected', text: 'MOBILE CRAWLER CRANE OPR WI 0.1 NM', location: 'EGTT', locations: ['EGTT'], category: 'obstacle', qCode: 'QOBCE' };
  const ww = { id: 'L5937/26', title: 'Aerodrome limited', text: 'AD CLSD TO VISITING FIXED-WING ACFT', location: 'EGLM', locations: ['EGLM'], category: 'aerodrome', qCode: 'QFALT' };
  assert.equal(T.matchesKeyword(drone, fields, ''), true);
  assert.equal(T.matchesKeyword(drone, fields, 'drone'), true);
  assert.equal(T.matchesKeyword(crane, fields, 'drone'), false);
  assert.equal(T.matchesKeyword(crane, fields, 'crane'), true);
  assert.equal(T.matchesKeyword(ww, fields, 'L5937'), true);
  assert.equal(T.matchesKeyword(ww, fields, 'White Waltham'), true);
  assert.equal(T.matchesKeyword(ww, fields, 'closed'), true);
  assert.equal(T.matchesKeyword(crane, fields, 'White Waltham'), false);
});

// Multi-airfield / whole-UK helpers
const BOOKER = { icao: 'EGTB', name: 'Wycombe Air Park (Booker)', lat: 51.61167, lon: -0.80833 };
const SHOREHAM = { icao: 'EGKA', name: 'Shoreham (Brighton City)', lat: 50.836, lon: -0.294 };
const EDINBURGH = { icao: 'EGPH', name: 'Edinburgh', lat: 55.952, lon: -3.36 };
const nearBooker = { id: 'L1/26', title: 'Aerodrome limited', text: 'AD LIMITED', location: 'EGLM', locations: ['EGLM'], category: 'aerodrome', qCode: 'QFALT', lat: 51.50056, lon: -0.77472, radiusNm: 5, validFrom: '2020-01-01T00:00:00Z', validToPerm: true };
const nearEdin = { id: 'H2/26', title: 'Aerodrome limited', text: 'AD LIMITED', location: 'EGPH', locations: ['EGPH'], category: 'aerodrome', qCode: 'QFALT', lat: 55.952, lon: -3.36, radiusNm: 5, validFrom: '2020-01-01T00:00:00Z', validToPerm: true };
const farWide = { id: 'B3/26', title: 'Navigation warning', text: 'FIR WIDE', location: 'EGTT', locations: ['EGTT'], category: 'warning', qCode: 'QWELW', lat: 54.0, lon: -2.0, radiusNm: 999, validFrom: '2020-01-01T00:00:00Z', validToPerm: true };
const fields = { byIcao: new Map(), list: [] };
const mini = { notams: [nearBooker, nearEdin, farWide] };
const now = Date.parse('2026-12-01T13:00:00Z');
const runFilter = (airfields, radiusNm) => T.filtered({ data: mini, airfields, radiusNm, when: 'now', cat: 'all', keyword: '', now, fields });

test('whole-UK default includes England, Scotland and wide-area notices', () => {
  assert.equal(T.isAllUkView([], null), true);
  assert.equal(T.isAllUkView([BOOKER], null), true);
  assert.equal(T.isAllUkView([BOOKER], 25), false);
  assert.equal(T.isAllUkView([], 25), true); // no airfields yet — stay on Whole UK
  const rows = runFilter([], null);
  assert.equal(rows.map(r => r.n.id).sort().join(','), 'B3/26,H2/26,L1/26');
  assert.equal(T.shouldPlotCircle(rows.find(r => r.n.id === 'B3/26')), false);
  assert.equal(T.shouldPlotCircle(rows.find(r => r.n.id === 'L1/26')), true);
  assert.equal(T.shouldPlotCircle(rows.find(r => r.n.id === 'H2/26')), true);
});

test('adding and removing airfields, no duplicates, remembered in storage', () => {
  let list = [];
  list = T.addAirfield(list, BOOKER);
  list = T.addAirfield(list, BOOKER);
  assert.equal(list.length, 1);
  list = T.addAirfield(list, SHOREHAM);
  assert.equal(list.map(a => a.icao).join(','), 'EGTB,EGKA');
  list = T.removeAirfield(list, 'EGTB');
  assert.equal(list.map(a => a.icao).join(','), 'EGKA');
  const store = (() => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })();
  // wxAirfieldList is empty in this vm, so readSaved cannot resolve codes unless we seed WX_AIRFIELDS
  T.writeSavedAirfields([BOOKER, EDINBURGH], store);
  assert.equal(store.getItem(T.AF_KEY), JSON.stringify(['EGTB', 'EGPH']));
  T.writeSavedAirfields([], store);
  assert.equal(store.getItem(T.AF_KEY), null);
});

test('nearby filter of several airfields keeps notices beside any of them, not just Booker', () => {
  const onlyBooker = runFilter([BOOKER], 25).map(r => r.n.id);
  assert.ok(onlyBooker.includes('L1/26'));
  assert.ok(!onlyBooker.includes('H2/26'));
  assert.ok(!onlyBooker.includes('B3/26'), 'wide-area FIR notices stay off the nearby map');
  const both = runFilter([BOOKER, EDINBURGH], 25).map(r => r.n.id);
  assert.ok(both.includes('L1/26') && both.includes('H2/26'));
  assert.ok(!both.includes('B3/26'));
  const named = { ...farWide, locations: ['EGTB', 'EGTT'] };
  const rows = T.filtered({ data: { notams: [named] }, airfields: [BOOKER], radiusNm: 25, when: 'now', cat: 'all', keyword: '', now, fields });
  assert.equal(rows.length, 1);
  assert.equal(T.shouldPlotCircle(rows[0]), false);
});

test('live bulletin has plottable notices in Scotland and Northern Ireland, not only London', () => {
  const plot = live.notams.filter(n => n.lat != null && (n.radiusNm || 0) < 100);
  assert.ok(plot.some(n => n.lat >= 55.5), 'expected at least one Scottish-latitude notice');
  assert.ok(plot.some(n => n.lon <= -5.5 && n.lat >= 53.8), 'expected at least one Northern Ireland-area notice');
  assert.ok(plot.some(n => n.lat <= 51.2 && n.lon <= -3.5), 'expected at least one south-west / Wales or Cornwall-area notice');
  assert.ok(plot.length > 200, 'expected hundreds of UK-wide plottable circles, got ' + plot.length);
});

test('styleFor: large circles are dashed and light; small ones are dots at country zoom', () => {
  const big = { n: { id: 'B1/26', lat: 55.0, lon: 1.5, radiusNm: 25 }, badge: 'red', wide: false };
  const tiny = { n: { id: 'P1/26', lat: 51.61, lon: -0.81, radiusNm: 1 }, badge: 'info', wide: false };
  const mid = { n: { id: 'M1/26', lat: 51.5, lon: -0.5, radiusNm: 5 }, badge: 'amber', wide: false };
  const S = { base: 'map', selected: null, map: { getZoom: () => 6 } };
  const large = T.styleFor(big, S, 6);
  assert.equal(large.kind, 'circle');
  assert.equal(large.style.dashArray, '5, 5');
  assert.ok(large.style.fillOpacity <= 0.05, large.style.fillOpacity);
  assert.ok(large.style.weight <= 1.25, large.style.weight);
  assert.equal(large.color, '#dc2626');
  const point = T.styleFor(tiny, S, 6);
  assert.equal(point.kind, 'point');
  assert.ok(point.style.radius <= 3.5 && point.style.radius >= 2.5, point.style.radius);
  const local = T.styleFor(tiny, S, 11);
  assert.equal(local.kind, 'circle');
  assert.equal(local.style.dashArray, null);
  const regional = T.styleFor(mid, { base: 'map', selected: null }, 9);
  assert.equal(regional.kind, 'circle');
  assert.ok(regional.style.weight >= 1.5 && regional.style.weight <= 1.8, regional.style.weight);
  const sat = T.styleFor(mid, { base: 'sat', selected: null }, 9);
  assert.equal(sat.color, '#f59e0b');
});

test('styleFor: selected circle is solid, stronger, and dims the others', () => {
  const a = { n: { id: 'A/26', lat: 51.5, lon: -0.5, radiusNm: 6 }, badge: 'red', wide: false };
  const b = { n: { id: 'B/26', lat: 52.0, lon: -1.0, radiusNm: 6 }, badge: 'red', wide: false };
  const sel = T.styleFor(a, { base: 'map', selected: 'A/26' }, 9);
  const oth = T.styleFor(b, { base: 'map', selected: 'A/26' }, 9);
  assert.equal(sel.style.dashArray, null);
  assert.ok(sel.style.fillOpacity >= 0.14, sel.style.fillOpacity);
  assert.equal(sel.style.opacity, 1);
  assert.ok(sel.style.weight >= 2, sel.style.weight);
  assert.ok(oth.style.opacity <= 0.5, oth.style.opacity);
  assert.ok(oth.style.fillOpacity < sel.style.fillOpacity);
});

test('selectedPanelHtml: heading, close, id, title, location, times, limits and raw text', () => {
  const n = {
    id: 'L5937/26',
    title: 'Aerodrome limited',
    text: 'AD CLSD TO VISITING FIXED-WING ACFT. CHECK WITH THE AIRFIELD.',
    location: 'EGLM',
    locations: ['EGLM'],
    category: 'aerodrome',
    qCode: 'QFALT',
    validFrom: '2026-12-01T00:01:00Z',
    validTo: '2026-12-31T23:59:00Z',
    lower: 'SFC',
    upper: '1500FT AMSL',
    radiusNm: 5,
    lat: 51.50056,
    lon: -0.77472
  };
  const fields = { byIcao: new Map([['EGLM', { name: 'White Waltham', icao: 'EGLM' }]]), list: [] };
  const html = T.selectedPanelHtml({ n, badge: 'red', wide: false, dist: null, nearest: null }, fields);
  assert.match(html, /Selected notice/);
  assert.match(html, /id="nm-selected-close"/);
  assert.match(html, /aria-label="Close selected notice"/);
  assert.match(html, /L5937\/26/);
  assert.match(html, /Aerodrome limited/);
  assert.match(html, /White Waltham/);
  assert.match(html, /AD CLSD TO VISITING FIXED-WING ACFT/);
  assert.match(html, /Surface to 1,500 feet above mean sea level \(AMSL\)/);
  assert.match(html, /Radius 5 nautical miles \(NM\)/);
  assert.match(html, /UK time/);
});

test('shouldShowBackToMap: hidden at the top, shown after scrolling past the map', () => {
  assert.equal(T.shouldShowBackToMap(400), false);
  assert.equal(T.shouldShowBackToMap(200), false);
  assert.equal(T.shouldShowBackToMap(90), false);
  assert.equal(T.shouldShowBackToMap(89), true);
  assert.equal(T.shouldShowBackToMap(-40), true);
  assert.equal(T.shouldShowBackToMap(120, 200), true);
  assert.equal(T.shouldShowBackToMap(200, 200), false);
});

test('parseGeometry: official area bounded by coordinates is a polygon, first point not repeated', () => {
  const text = `UAS OPR BEYOND VISUAL LINE OF SIGHT (BVLOS) UTILISING VISUAL
OBSERVERS (EXTENDED LINE OF SIGHT) WI AREA BOUNDED BY:
515141N 0005614W - 515155N 0005550W - 515131N 0005512W -
515109N 0005426W - 515047N 0005341W - 515039N 0005323W -
515028N 0005251W - 514943N 0005153W - 514838N 0005024W -
514820N 0005004W - 514805N 0005034W - 514843N 0005112W -
515015N 0005320W - 515141N 0005614W (AYLESBURY). MAX HGT 500FT AGL.`;
  const g = Geom.parseGeometry(text);
  assert.equal(g.kind, 'polygon');
  assert.equal(g.points.length, 13);
  assert.equal(g.latlngs.length, 13);
  const first = Geom.parseCoord('515141N 0005614W');
  const last = Geom.parseCoord('515015N 0005320W');
  assert.ok(Math.abs(g.points[0].lat - first.lat) < 1e-6);
  assert.ok(Math.abs(g.points[12].lat - last.lat) < 1e-6);
});

test('parseGeometry: official corridor with either-side width is a route, not a polygon', () => {
  const text = 'UNLIT SUSPENDED WIRES WI 0.5NM EITHER SIDE OF TRACK AND 0.5NM RADIUS OF PSN 541219N 0020602W - 541213N 0020554W (BUCKDEN WOOD LANE, NORTH YORKSHIRE).';
  const g = Geom.parseGeometry(text);
  assert.equal(g.kind, 'route');
  assert.equal(g.points.length, 2);
  assert.equal(g.halfWidthNm, 0.5);
  const buf = Geom.corridorLatLngs(g.points, g.halfWidthNm);
  assert.ok(buf && buf.length >= 4);
});

test('parseGeometry: BTN PSN underslung-load corridor', () => {
  const text = 'CIVIL AIRCRAFT NOTIFICATION PROCEDURE - UNDERSLUNG LOADS OPR WI 2NM EITHER SIDE OF TRACK AND 2NM RADIUS BTN PSN 533705N 0015816W - 533731N 0020122W (CALDERDALE, WEST YORKSHIRE)';
  const g = Geom.parseGeometry(text);
  assert.equal(g.kind, 'route');
  assert.equal(g.halfWidthNm, 2);
  assert.equal(g.points.length, 2);
});

test('parseGeometry: a single-point drone notice does not invent a route', () => {
  const text = 'UAS OPR WI 1NM RADIUS OF PSN 512011N 0003211W (EXAMPLE). MAX HGT 400FT AGL.';
  assert.equal(Geom.parseGeometry(text), null);
  assert.equal(Geom.extractCoords(text).length, 1);
  const closed = 'AD CLSD TO VISITING FIXED-WING ACFT';
  assert.equal(Geom.parseGeometry(closed), null);
});

test('parseGeometry: several crane positions are not treated as a flight route', () => {
  const text = `ADD THREE NEW CRANES TO LONDON CITY AD OBSTACLES
OBSTACLE ID: 2026/CR/048 TYPE: TOWER CRANE 1 POSITION: 512958N 0000340E
OBSTACLE ID: 2026/CR/049 TYPE: TOWER CRANE 2 POSITION: 512959N 0000342E
OBSTACLE ID: 2026/CR/050 TYPE: TOWER CRANE 3 POSITION: 513001N 0000345E`;
  assert.equal(Geom.parseGeometry(text), null);
  const craneTrack = 'LIT CRANE OPR PSN 515215N 0002311W - 515214N 0002248W - 515221N 0002217W - 515226N 0002144W - 515233N 0002106W (LUTON AD PERIMETER TRACK) MAX HEIGHT 26FT AGL';
  assert.equal(Geom.parseGeometry(craneTrack), null);
});

test('parseGeometry: live bulletin has real official areas and a few corridors, not invented paths', () => {
  let polygons = 0, routes = 0, circleOnlyDrone = 0, drones = 0;
  const droneRe = /\b(UAS|RPAS|UNMANNED|DRONE|UAV)\b/i;
  for (const n of live.notams) {
    const g = Geom.parseGeometry(n.text || '');
    if (g && g.kind === 'polygon') polygons++;
    else if (g && g.kind === 'route') routes++;
    if (droneRe.test(n.text || '')) {
      drones++;
      if (!g) circleOnlyDrone++;
    }
  }
  assert.ok(polygons >= 50, 'expected dozens of official area polygons, got ' + polygons);
  assert.ok(routes >= 2, 'expected a few official corridors, got ' + routes);
  assert.ok(circleOnlyDrone > 50, 'many drone notices are still a point and radius only, got ' + circleOnlyDrone);
  assert.ok(drones > 100);
});

test('view: enlarge button, Your airfields and Search NOTAMs sit together under the map', () => {
  const html = ctx.NotamsUI.view({ setNav() {}, titleEl: { textContent: '' }, btnBack: { hidden: false } });
  const iMap = html.indexOf('id="nm-mapwrap"');
  const iExpand = html.indexOf('id="nm-expand"');
  const iAf = html.indexOf('Your airfields');
  const iKw = html.indexOf('Search NOTAMs');
  const iList = html.indexOf('id="nm-list"');
  assert.ok(iMap >= 0 && iExpand > iMap);
  assert.ok(iAf > iExpand && iKw > iAf && iKw < iList);
  assert.match(html, /aria-label="Expand map"/);
  assert.match(html, /e\.g\. drone, Booker, parachute/);
  assert.match(html, /nm-find/);
  const ayles = live.notams.find(n => n.id === 'H5886/26');
  if (ayles) {
    const line = Geom.geometryLine(ayles);
    assert.match(line, /Official area from the notice/);
    assert.equal(T.geometryOf(ayles).kind, 'polygon');
  }
});

console.log(pass + ' tests passed');

