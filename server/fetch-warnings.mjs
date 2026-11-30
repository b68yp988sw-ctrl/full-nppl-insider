// Makes data/wx-warnings.json for the Live weather Warnings tab (v39, 30 Nov 2026).
// Source: the Met Office's own UK warnings as published to MeteoAlarm (EUMETNET), keyless CAP feed:
//   https://feeds.meteoalarm.org/api/v1/warnings/feeds-united-kingdom
// Output keeps the field names of the Met Office NSWWS feed, so js/wx-warnings.js reads both the same way.
// The file is rewritten when the warnings change, or at least every 90 minutes so the app can trust "No weather warning".
// Run: node server/fetch-warnings.mjs [outfile]
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const FEED = 'https://feeds.meteoalarm.org/api/v1/warnings/feeds-united-kingdom';
const OUT = process.argv[2] || 'data/wx-warnings.json';
const LEVELS = { 2: 'YELLOW', 3: 'AMBER', 4: 'RED' };
// MeteoAlarm awareness types (https://www.meteoalarm.org) mapped to Met Office NSWWS weather types.
const TYPES = { 1: 'WIND', 2: 'SNOW', 3: 'THUNDERSTORM', 4: 'FOG', 5: 'EXTREME_HEAT', 6: 'LOW_TEMPERATURE', 7: 'COASTAL_EVENT', 8: 'FOREST_FIRE', 9: 'AVALANCHE', 10: 'RAIN', 12: 'FLOODING', 13: 'RAIN' };

const param = (info, name) => (info.parameter || []).filter(p => p.valueName === name).map(p => p.value);
const polys = area => (area.polygon || []).map(str => {
  const ring = String(str).trim().split(/\s+/).map(pair => { const [lat, lon] = pair.split(',').map(Number); return [lon, lat]; });
  return [ring];
});

const r = await fetch(FEED, { headers: { 'User-Agent': 'NPPL-INSIDER warnings (github.com/b68yp988sw-ctrl/full-nppl-insider)' } });
if (!r.ok) throw new Error('MeteoAlarm HTTP ' + r.status);
const j = await r.json();
const now = Date.now();
const features = [];
for (const w of j.warnings || []) {
  const a = w.alert || {};
  if (a.status !== 'Actual' || a.msgType === 'Cancel') continue;
  const info = (a.info || []).find(i => /^en/i.test(i.language || '')) || (a.info || [])[0];
  if (!info) continue;
  if (Date.parse(info.expires) < now) continue;
  const lvl = LEVELS[parseInt(param(info, 'awareness_level')[0], 10)];
  if (!lvl) continue; // level 1 (green) is not a warning
  const type = TYPES[parseInt(param(info, 'awareness_type')[0], 10)] || String(info.event || 'WEATHER').toUpperCase();
  const areas = info.area || [];
  const coords = [].concat(...areas.map(polys));
  const id = (a.identifier || '').match(/_([0-9a-f]{8})\.v/i);
  features.push({ type: 'Feature', properties: {
    warningId: a.identifier, shortId: id ? id[1] : null, warningLevel: lvl, weatherType: [type], warningStatus: 'ISSUED',
    warningHeadline: String(info.headline || '').replace(/:\s*UPDATED\s*$/i, ''), warningFurtherDetails: info.description || '',
    whatToExpect: param(info, 'impacts'), issuedDate: a.sent, modifiedDate: a.sent,
    validFromDate: info.onset || info.effective, validToDate: info.expires,
    affectedAreas: [].concat(...areas.map(x => String(x.areaDesc || '').split(' | '))).filter(Boolean).map(n => ({ regionName: n.trim() })),
    certainty: info.certainty || null
  }, geometry: coords.length ? { type: 'MultiPolygon', coordinates: coords } : null });
}
const data = { type: 'FeatureCollection', features };
const hash = createHash('sha1').update(JSON.stringify(data)).digest('hex');
let old = null; try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch (_) {}
if (old && old.hash === hash && now - Date.parse(old.checkedAt) < 90 * 60000) { console.log('unchanged'); process.exit(0); }
await writeFile(OUT, JSON.stringify({ checkedAt: new Date(now).toISOString(), source: FEED, attribution: 'Met Office Weather Warnings, © Crown copyright, Met Office, through MeteoAlarm (EUMETNET)', hash, data }) + '\n');
console.log('wrote', OUT, features.length, 'warnings');
