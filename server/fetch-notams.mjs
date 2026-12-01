// Makes data/uk-notams.json for the Live NOTAMs page (v44, 1 Dec 2026).
// Source: the official UK National Air Traffic Services (NATS) public Pre-flight Information Bulletin (PIB),
//   keyless XML at https://pibs.nats.co.uk/operational/pibs/PIB.xml
//   (all active UK Notices to Airmen (NOTAMs) plus the next 7 days; updated about once an hour).
// The browser cannot read that feed directly (no CORS headers), so this script is run by GitHub Actions
// and the app reads the compact JSON from its own site.
// Run: node server/fetch-notams.mjs [outfile]
import { writeFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const FEED = 'https://pibs.nats.co.uk/operational/pibs/PIB.xml';
const OUT = process.argv[2] || 'data/uk-notams.json';
const UA = 'NPPL-INSIDER notams (github.com/b68yp988sw-ctrl/full-nppl-insider)';

const UK_FIRS = new Set(['EGTT', 'EGPX', 'EGXX', 'EGGX']);

// ICAO NOTAM Q-code subjects (2nd and 3rd letters) and conditions (4th and 5th).
// Only well-known codes are named; anything else is left as "Notice" so we never invent a meaning.
const SUBJECT = {
  FA: 'Aerodrome', FB: 'Braking action', FF: 'Fire fighting and rescue', FM: 'Meteorological service',
  FU: 'Fuel', FW: 'Wind direction indicator',
  LA: 'Approach lighting', LB: 'Aerodrome beacon', LC: 'Runway centre-line lights', LF: 'Sequenced flashing lights',
  LH: 'High-intensity runway lights', LI: 'Runway end identifier lights', LP: 'Precision approach path indicator',
  LR: 'Runway lighting', LS: 'Stopway lights', LT: 'Taxiway lighting', LU: 'Runway threshold lights',
  LV: 'Visual approach slope indicator', LW: 'Wind sock lighting', LX: 'Taxiway centre-line lights', LY: 'Taxiway edge lights',
  MA: 'Movement area', MD: 'Declared distances', MH: 'Runway arresting gear', MK: 'Parking area',
  MM: 'Runway', MN: 'Apron', MP: 'Aircraft stand', MR: 'Runway', MS: 'Stopway', MT: 'Turning pad', MW: 'Runway strip', MX: 'Taxiway',
  NA: 'Radio navigation aid', NB: 'Non-directional beacon (NDB)', ND: 'Distance measuring equipment (DME)',
  NG: 'Instrument landing system (ILS) glide path', NM: 'Middle marker', NO: 'Outer marker', NT: 'TACAN', NV: 'VHF omnidirectional range (VOR)',
  PA: 'Standard instrument arrival (STAR)', PD: 'Standard instrument departure (SID)', PH: 'Holding procedure',
  PI: 'Instrument approach', PK: 'VFR approach', PL: 'Missed approach procedure',
  AA: 'Minimum altitude', AC: 'Control zone (CTR)', AE: 'Control area (CTA)', AF: 'Flight information region (FIR)',
  AH: 'Upper control area', AT: 'Terminal control area (TMA)', AZ: 'Aerodrome traffic zone (ATZ)',
  CA: 'Air-ground communications', CC: 'Automatic terminal information service (ATIS)', CG: 'Ground movement control',
  CL: 'Arrival (approach) communications', CP: 'Precision approach radar', CR: 'Arrival and departure communications',
  CS: 'Surface movement radar', CT: 'Tower communications',
  IC: 'Instrument landing system (ILS)',
  OA: 'Aeronautical information', OB: 'Obstacle', OE: 'Aircraft servicing', OL: 'Obstacle lighting',
  RA: 'Airspace reservation', RD: 'Danger area', RM: 'Military operating area', RO: 'Overflying',
  RP: 'Prohibited area', RR: 'Restricted area', RT: 'Temporary restricted area',
  SA: 'Automatic terminal information service (ATIS)', SB: 'ATS reporting office', SC: 'Area control',
  SE: 'Flight information service', SF: 'Aerodrome flight information service (AFIS)',
  SL: 'Flow control', SP: 'Approach control', ST: 'Tower',
  WA: 'Air display', WB: 'Aerobatics', WC: 'Captive balloon or kite', WD: 'Demolition of explosives',
  WE: 'Exercises', WF: 'Fireworks or pyrotechnics', WG: 'Glider flying', WK: 'Balloon or kite',
  WL: 'Laser activity', WM: 'Missile, gun or rocket firing', WP: 'Parachute jumping',
  WO: 'Hazardous obstruction', WS: 'Balloon', WT: 'Mass movement of aircraft', WU: 'Unmanned aircraft',
  WW: 'Volcanic activity', WZ: 'Model flying',
  XX: 'Other', GX: 'GNSS (GPS)', GW: 'GNSS (GPS)',
};

const CONDITION = {
  AK: 'resumed', AL: 'operative', AO: 'operational', AP: 'available on request',
  AR: 'available on request', AS: 'unserviceable', AU: 'not available',
  CA: 'activated', CC: 'completed', CD: 'deactivated', CE: 'erected',
  CF: 'frequency changed', CG: 'downgraded', CH: 'changed', CI: 'closed to IFR',
  CS: 'installed', CT: 'on test',
  HV: 'work completed', HW: 'work in progress', HX: 'hours changed',
  LC: 'closed', LD: 'unavailable', LG: 'downgraded', LIM: 'limited', LP: 'prohibited', LT: 'limited',
  LW: 'will take place', NM: 'discontinued', TT: 'trigger notice', XX: '',
  AH: 'hours changed',
};

export function decodeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

export function tags(block, tag) {
  const out = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  let m;
  while ((m = re.exec(block))) out.push(decodeXml(m[1]));
  return out;
}

export function tag1(block, tag) {
  const all = tags(block, tag);
  return all.length ? all[0] : '';
}

export function parseCoord(raw) {
  const s = String(raw || '').replace(/\s+/g, '').toUpperCase();
  const m = s.match(/^(\d{2})(\d{2})(\d{2})?([NS])(\d{3})(\d{2})(\d{2})?([EW])$/);
  if (!m) return null;
  const lat = (Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600) * (m[4] === 'S' ? -1 : 1);
  const lon = (Number(m[5]) + Number(m[6]) / 60 + Number(m[7] || 0) / 3600) * (m[8] === 'W' ? -1 : 1);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

export function parseValidity(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return { iso: null, perm: false, estimated: false };
  if (s === 'PERM' || s.endsWith('PERM')) return { iso: null, perm: true, estimated: false };
  const est = s.endsWith('EST');
  const t = s.replace(/EST$/, '');
  const m = t.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return { iso: null, perm: false, estimated: est };
  const year = 2000 + Number(m[1]);
  const d = Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0);
  if (!Number.isFinite(d)) return { iso: null, perm: false, estimated: est };
  return { iso: new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z'), perm: false, estimated: est };
}

export function categoryOf(code23, code45, section, itemE) {
  const s = String(code23 || '').toUpperCase();
  const c = String(code45 || '').toUpperCase();
  const e = String(itemE || '').toUpperCase();
  if (['RD', 'RP', 'RR', 'RT', 'RA', 'RM'].includes(s)) {
    if (s === 'RD') return 'danger';
    return 'restricted';
  }
  if (s === 'OB' || s === 'OL' || s === 'WO') return 'obstacle';
  if (s[0] === 'W') return 'warning';
  if (s[0] === 'F' || s[0] === 'M' || (s[0] === 'L' && s !== 'WL') || section === 'AD') {
    // Aerodrome closed / runway closed still sit in the aerodrome category (the UI paints those red).
    if (s[0] === 'F' || s[0] === 'M' || (s[0] === 'L' && s !== 'WL') || section === 'AD') return 'aerodrome';
  }
  if (s[0] === 'A' || s[0] === 'R') return 'airspace';
  if (/TEMPO DANGER AREA|\bTDA\b|DANGER AREA/.test(e) && /ACTIV/.test(e)) return 'danger';
  if (/RESTRICTED AREA \(TEMPORARY\)|\bTRA\b|TEMPORARY RESTRICTED/.test(e)) return 'restricted';
  if (section === 'WAR') return 'warning';
  if (section === 'FIR') return 'airspace';
  return 'other';
}

export function titleOf(code23, code45, itemE) {
  const s = String(code23 || '').toUpperCase();
  const c = String(code45 || '').toUpperCase();
  const sub = SUBJECT[s];
  const cond = CONDITION[c];
  const first = String(itemE || '').trim().split(/\n/)[0].replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  // "will take place" reads awkwardly after a subject that is already an activity (for example unmanned aircraft).
  if (cond === 'will take place') {
    if (sub && sub !== 'Other') return sub;
    if (first && first.length <= 90) return first;
    return 'Other notice';
  }
  if (sub && cond) return `${sub} ${cond}`;
  if (!cond && first && first.length <= 90) return first;
  if (sub) return sub;
  if (first && first.length <= 90) return first;
  return s ? `Notice (Q-code Q${s}${c})` : 'Notice';
}

export function isUkNotam(fir, locations) {
  const f = String(fir || '').toUpperCase();
  if (UK_FIRS.has(f)) return true;
  return (locations || []).some(a => /^EG/i.test(a || ''));
}

export function notamId(series, number, year) {
  return `${String(series || '').trim()}${String(number || '').trim()}/${String(year || '').trim()}`;
}

export function parseNotamBlock(block) {
  const q = tag1(block, 'QLine');
  const fir = tag1(q, 'FIR').trim().toUpperCase();
  const code23 = tag1(q, 'Code23').trim().toUpperCase();
  const code45 = tag1(q, 'Code45').trim().toUpperCase();
  const scope = tag1(q, 'Scope').trim().toUpperCase();
  const locations = tags(block, 'ItemA').map(s => s.trim().toUpperCase()).filter(Boolean);
  if (!isUkNotam(fir, locations)) return null;
  const typ = tag1(block, 'Type').trim().toUpperCase();
  if (typ === 'C') return null; // cancelled
  const series = tag1(block, 'Series').trim().toUpperCase();
  const number = tag1(block, 'Number').trim();
  const year = tag1(block, 'Year').trim();
  const id = notamId(series, number, year);
  if (!series || !number || !year) return null;
  const itemE = tag1(block, 'ItemE').replace(/\r\n/g, '\n').replace(/\s+\n/g, '\n').trim();
  const itemF = tag1(block, 'ItemF').trim();
  const itemG = tag1(block, 'ItemG').trim();
  const itemD = tag1(block, 'ItemD').replace(/\s+/g, ' ').trim();
  const section = (block.match(/PIBSection="([^"]+)"/) || [, ''])[1];
  const from = parseValidity(tag1(block, 'StartValidity'));
  const to = parseValidity(tag1(block, 'EndValidity'));
  const ll = parseCoord(tag1(block, 'Coordinates'));
  const radius = Number(tag1(block, 'Radius'));
  const radiusNm = Number.isFinite(radius) && radius > 0 ? radius : null;
  return {
    id,
    type: typ || 'N',
    location: locations[0] || fir || '',
    locations,
    fir: fir || '',
    qCode: (code23 || code45) ? `Q${code23}${code45}` : '',
    category: categoryOf(code23, code45, section, itemE),
    title: titleOf(code23, code45, itemE),
    text: itemE,
    lower: itemF || '',
    upper: itemG || '',
    validFrom: from.iso,
    validTo: to.iso,
    validToPerm: !!to.perm,
    validToEstimated: !!to.estimated,
    schedule: itemD,
    lat: ll ? ll.lat : null,
    lon: ll ? ll.lon : null,
    radiusNm,
    section: section || '',
    scope,
  };
}

export function parsePib(xml) {
  const issued = tag1(xml, 'Issued').trim() || tag1(tag1(xml, 'Validity'), 'ValidFrom').trim();
  const validFrom = tag1(tag1(xml, 'Validity'), 'ValidFrom').trim();
  const validTo = tag1(tag1(xml, 'Validity'), 'ValidTo').trim();
  const aerodromes = {};
  const adBlocks = tags(xml, 'Aerodrome');
  for (const b of adBlocks) {
    const code = tag1(b, 'Code').trim().toUpperCase();
    if (!code) continue;
    const name = tag1(b, 'Name').trim();
    const firs = tags(tag1(b, 'FIRList') || b, 'ICAO').map(s => s.trim().toUpperCase()).filter(Boolean);
    if (!aerodromes[code]) aerodromes[code] = { name: name || code, fir: firs[0] || '' };
  }
  const seen = new Set();
  const notams = [];
  const re = /<Notam\b[^>]*>[\s\S]*?<\/Notam>/g;
  let m;
  while ((m = re.exec(xml))) {
    const n = parseNotamBlock(m[0]);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    notams.push(n);
  }
  notams.sort((a, b) => {
    const ta = a.validFrom || '';
    const tb = b.validFrom || '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return {
    source: FEED,
    attribution: 'UK Notices to Airmen (NOTAMs) from the UK National Air Traffic Services (NATS) public Pre-flight Information Bulletin (PIB). Confirm official NOTAMs on NATS Aeronautical Information Service (AIS) or SkyDemon before flight.',
    pibGeneratedAt: issued ? new Date(issued).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
    pibValidFrom: validFrom ? new Date(validFrom).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
    pibValidTo: validTo ? new Date(validTo).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
    count: notams.length,
    aerodromes,
    notams,
  };
}

// Tests import the functions without fetching. Pass a local XML path as the second argument to skip the network.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.argv[3];
  let xml;
  if (local) {
    xml = await readFile(local, 'utf8');
  } else {
    const r = await fetch(FEED, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error('NATS PIB HTTP ' + r.status);
    xml = await r.text();
  }
  const data = parsePib(xml);
  data.fetchedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  await writeFile(OUT, JSON.stringify(data) + '\n');
  console.log('wrote', OUT, data.count, 'NOTAMs, PIB', data.pibGeneratedAt);
}
