/* Logbook core tests: node tests/logbook.test.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../js/logbook-core.js');
let n = 0; const t = (name, fn) => { fn(); n++; };
t('hours: decimal and H:MM', () => {
  assert.equal(L.parseHours('1.1'), 11); assert.equal(L.parseHours('0.8'), 8); assert.equal(L.parseHours('1:05'), 11);
  assert.equal(L.parseHours('1:30'), 15); assert.equal(L.parseHours('1,3'), 13); assert.equal(L.parseHours(''), null); assert.equal(L.parseHours('1:75'), null);
  assert.equal(L.fmtDec(11), '1.1'); assert.equal(L.fmtDec(0), ''); assert.equal(L.fmtDec(0, '0.0'), '0.0'); assert.equal(L.fmtDec(30), '3.0');
  assert.equal(L.fmtHM(11), '1 h 06 min');
});
t('times to decimal hours', () => {
  assert.equal(L.blockTenths('10:05', '11:10'), 11); assert.equal(L.blockTenths('1005', '1110'), 11);
  assert.equal(L.blockTenths('2350', '0010'), 3); assert.equal(L.blockTenths('x', '11:00'), null);
});
t('dates', () => {
  assert.equal(L.parseDate('12/12/26'), '2026-12-12'); assert.equal(L.parseDate('121226'), '2026-12-12'); assert.equal(L.parseDate('1.2.2027'), '2027-02-01');
  assert.equal(L.parseDate('31/02/26'), null); assert.equal(L.fmtDate('2026-12-12'), '12/12/26');
});
t('allocate and guess class', () => {
  assert.equal(L.allocate('ax', 'P/UT', 11).axPUT, 11); assert.equal(L.allocate('ws', 'P1', 8).wsP1, 8); assert.equal(L.allocate('pp', 'P1/S', 5).ppP1, 5);
  assert.equal(L.guessCat('C42'), 'ax'); assert.equal(L.guessCat('Pegasus Quik'), 'ws'); assert.equal(L.guessCat('PPC'), 'pp'); assert.equal(L.guessCat('?', 'ws'), 'ws');
});
t('totals: captain, dual, all', () => {
  const tt = L.totals([{ axP1: 11, ldg: 1 }, { axPUT: 8 }, { wsP1: 3, ldg: 2 }, {}], { axP1: 100, pax: 4 });
  assert.equal(tt.captain, 114); assert.equal(tt.dual, 8); assert.equal(tt.all, 122); assert.equal(tt.pax, 4); assert.equal(tt.ldg, 3); assert.equal(tt.flights, 3);
});
t('currency: 3rd most recent landing + 90 days', () => {
  const e = [{ date: '2026-11-01', cap: 'P1', axP1: 10, ldg: 1 }, { date: '2026-11-20', cap: 'P1', axP1: 10, ldg: 2 }, { date: '2026-12-10', cap: 'P/UT', axPUT: 10, ldg: 5 }];
  const c = L.currency(e, '2026-12-12');
  assert.equal(c.current, true); assert.equal(c.lastDay, '2027-01-30'); assert.equal(c.daysLeft, 49); assert.equal(c.have, 3);
});
t('currency: expired, never, edge, future', () => {
  const x = L.currency([{ date: '2026-08-01', cap: 'P1', ldg: 3 }], '2026-12-12'); assert.equal(x.current, false); assert.equal(x.need, 3); assert.ok(x.daysLeft < 0);
  assert.equal(L.currency([], '2026-12-12').never, true);
  const edge = L.currency([{ date: '2026-09-13', cap: 'P1', ldg: 3 }], '2026-12-12'); assert.equal(edge.daysLeft, 0); assert.equal(edge.current, true);
  assert.equal(L.currency([{ date: '2027-01-01', cap: 'P1', ldg: 3 }], '2026-12-12').never, true);
  assert.equal(L.currency([{ date: '12/12/26', cap: '', axP1: 5, ldg: 3 }], '2026-12-12').current, true); /* dd/mm/yy dates and no capacity */
});
t('OCR text parsing', () => {
  const rows = L.parseOcrText('DATE TYPE REG\n12/11/26 C42 G-CMVD EGTB EGTB 10:05 11:10\n14.11.2026 IKARUS GCMVD EGTB EGHO 0905 1020\nrandom\n');
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].date, rows[0].reg, rows[0].type, rows[0].from, rows[0].to, rows[0].dep, rows[0].arr, rows[0].tenths], ['2026-11-12', 'G-CMVD', 'C42', 'EGTB', 'EGTB', '10:05', '11:10', 11]);
  assert.deepEqual([rows[1].date, rows[1].to, rows[1].tenths], ['2026-11-14', 'EGHO', 13]);
});
console.log('logbook tests passed:', n);
