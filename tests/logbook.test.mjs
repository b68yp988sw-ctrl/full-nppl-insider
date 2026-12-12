/* Logbook core tests: node tests/logbook.test.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const L = require('../js/logbook-core.js');
let n = 0; const t = (name, fn) => { fn(); n++; };

t('hours parsing', () => {
  assert.equal(L.parseHours('1:30'), 90);
  assert.equal(L.parseHours('1.5'), 90);
  assert.equal(L.parseHours('0.1'), 6);
  assert.equal(L.parseHours('1,25'), 75);
  assert.equal(L.parseHours('45m'), 45);
  assert.equal(L.parseHours('1h05'), 65);
  assert.equal(L.parseHours(''), null);
  assert.equal(L.parseHours('1:75'), null);
  assert.equal(L.fmtHM(90), '1:30');
  assert.equal(L.fmtHM(0), '');
  assert.equal(L.fmtHM(0, '0:00'), '0:00');
  assert.equal(L.fmtHM(605), '10:05');
});
t('block time', () => {
  assert.equal(L.blockMinutes('10:15', '11:20'), 65);
  assert.equal(L.blockMinutes('2350', '0010'), 20);
  assert.equal(L.blockMinutes('x', '11:00'), null);
});
t('allocate', () => {
  assert.deepEqual(L.allocate('P/UT', 60, 0), { dP1: 0, dSPIC: 0, dPUT: 60, nP1: 0, nSPIC: 0, nPUT: 0 });
  assert.deepEqual(L.allocate('P1', 60, 20), { dP1: 40, dSPIC: 0, dPUT: 0, nP1: 20, nSPIC: 0, nPUT: 0 });
  assert.equal(L.allocate('', 60, 0).dP1, 0);
});
t('totals add up', () => {
  const e = [
    { date: '2026-10-01', cap: 'P/UT', dPUT: '1:00', toDay: 3, ldgDay: 3 },
    { date: '2026-10-05', cap: 'SPIC', dSPIC: '0.5', toDay: 1, ldgDay: 1 },
    { date: '2026-11-05', cap: 'P1', dP1: '1:15', nP1: '0:15', toDay: 1, ldgDay: 1, toNight: 1, ldgNight: 1 }
  ];
  const tt = L.totals(e, { dPUT: '10:00', ldgDay: 40, toDay: 40 });
  assert.equal(tt.put, 660);
  assert.equal(tt.spic, 30);
  assert.equal(tt.pic, 90);
  assert.equal(tt.night, 15);
  assert.equal(tt.total, 660 + 30 + 90);
  assert.equal(tt.landings, 46);
  assert.equal(tt.flights, 3);
});
t('currency: three landings, countdown from the 3rd most recent', () => {
  const e = [
    { date: '2026-11-01', cap: 'P1', dP1: 60, toDay: 1, ldgDay: 1 },
    { date: '2026-11-20', cap: 'P1', dP1: 60, toDay: 2, ldgDay: 2 },
    { date: '2026-12-10', cap: 'P/UT', dPUT: 60, toDay: 5, ldgDay: 5 } /* dual: not sole manipulator */
  ];
  const c = L.currency(e, '2026-12-12');
  assert.equal(c.current, true);
  assert.equal(c.lastDay, '2027-01-30'); /* 2026-11-01 + 90 days */
  assert.equal(c.daysLeft, 49);
  assert.equal(c.landings90, 3);
});
t('currency: touch-and-goes in one flight count, expired, explicit sole tick', () => {
  const e = [{ date: '2026-08-01', cap: 'P1', dP1: 60, toDay: 3, ldgDay: 3 }];
  const c = L.currency(e, '2026-12-12');
  assert.equal(c.current, false);
  assert.equal(c.needLandings, 3);
  assert.ok(c.daysLeft < 0);
  const ok = L.currency([{ date: '2026-12-01', cap: 'P/UT', dPUT: 60, toDay: 3, ldgDay: 3, sole: true }], '2026-12-12');
  assert.equal(ok.current, true);
  assert.equal(ok.daysLeft, 79);
  const edge = L.currency([{ date: '2026-09-13', cap: 'P1', toDay: 3, ldgDay: 3 }], '2026-12-12');
  assert.equal(edge.daysLeft, 0); assert.equal(edge.current, true);
  const future = L.currency([{ date: '2027-01-01', cap: 'P1', toDay: 3, ldgDay: 3 }], '2026-12-12');
  assert.equal(future.current, false); assert.equal(future.never, true);
});
t('currency needs take-offs too', () => {
  const c = L.currency([{ date: '2026-12-01', cap: 'P1', toDay: 1, ldgDay: 3 }], '2026-12-12');
  assert.equal(c.current, false); assert.equal(c.needTakeoffs, 2);
});
t('OCR text parsing', () => {
  const rows = L.parseOcrText('DATE TYPE REG\n12/11/26 C42 G-CMVD SELF P1 EGTB EGTB 10:05 11:10 3\n14.11.2026 IKARUS GCMVD EGTB EGHO 0905 1020\nrandom line\n');
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].date, rows[0].reg, rows[0].type, rows[0].from, rows[0].to, rows[0].dep, rows[0].arr, rows[0].minutes], ['2026-11-12', 'G-CMVD', 'C42', 'EGTB', 'EGTB', '10:05', '11:10', 65]);
  assert.deepEqual([rows[1].date, rows[1].reg, rows[1].type, rows[1].to, rows[1].minutes], ['2026-11-14', 'G-CMVD', 'C42', 'EGHO', 75]);
});
t('CSV has totals row and no third-party branding', () => {
  const csv = L.toCSV([{ date: '2026-12-01', cap: 'P1', dP1: 60, ldgDay: 1, toDay: 1, remarks: '=x' }]);
  assert.match(csv, /TOTALS/);
  assert.match(csv, /'=x/);
  assert.doesNotMatch(csv, /pooley/i);
});
console.log('logbook tests passed:', n);
