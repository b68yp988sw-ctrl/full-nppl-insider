/* Chosen airfield for the Live weather page (v44, 1 Dec 2026).
 * Airfield list and METAR stations: data/wx-airfields.js (UK AIP AD 2 positions and runways; MET Norway reporting stations).
 * Default Wycombe Air Park (Booker, EGTB). The last pick is remembered on this device; "Back to Booker" clears it. */
(function () {
  'use strict';
  const KEY = 'nppl_wx_airfield';
  const LIST = (typeof WX_AIRFIELDS !== 'undefined' ? WX_AIRFIELDS : []).map(a => ({ icao: a[0], name: a[1], alt: a[2] || '', lat: a[3], lon: a[4], elev: a[5], rwy: a[6] || [] }));
  const STATIONS = (typeof WX_METAR_STATIONS !== 'undefined' ? WX_METAR_STATIONS : []).map(s => ({ icao: s[0], name: s[1], lat: s[2], lon: s[3] }));
  const BY = new Map(LIST.map(a => [a.icao, a]));
  const DEFAULT = BY.get('EGTB') || { icao: 'EGTB', name: 'Wycombe Air Park (Booker)', alt: '', lat: 51.61167, lon: -0.80833, elev: 516, rwy: [] };
  const short = a => a.icao === 'EGTB' ? 'Booker' : a.name.replace(/\s*\([^)]*\)\s*$/, '');
  const label = a => `${short(a)} (${a.icao})`;
  let cur = DEFAULT;
  try { const k = localStorage.getItem(KEY); if (k && BY.has(k)) cur = BY.get(k); } catch (_) {}

  function set(icao) {
    cur = BY.get(String(icao || '').toUpperCase()) || DEFAULT;
    try { if (cur.icao === DEFAULT.icao) localStorage.removeItem(KEY); else localStorage.setItem(KEY, cur.icao); } catch (_) {}
    return cur;
  }
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  /* Search by ICAO code, name or other name. Best matches first. */
  function search(q, n) {
    const t = norm(q); if (!t) return [];
    const out = [];
    LIST.forEach(a => {
      const ic = a.icao.toLowerCase(), nm = norm(a.name), al = norm(a.alt);
      const words = (nm + ' ' + al).split(' ');
      let s = null;
      if (ic === t) s = 0; else if (ic.startsWith(t)) s = 1;
      else if (nm.startsWith(t) || al.startsWith(t)) s = 2;
      else if (t.split(' ').every(w => words.some(x => x.startsWith(w)))) s = 3;
      else if (nm.includes(t) || al.includes(t)) s = 4;
      if (s != null) out.push({ a, s });
    });
    out.sort((x, y) => x.s - y.s || x.a.name.localeCompare(y.a.name));
    return out.slice(0, n || 8).map(x => x.a);
  }
  const hasOwnMetar = icao => STATIONS.some(s => s.icao === icao);
  /* Runway true headings: the app's detailed airfield data first (UK AIP AD 2.12 or threshold geometry),
   * otherwise the AD 2.12 true bearings in data/wx-airfields.js. [] when there are none. */
  function runwayPairs(a) {
    a = a || cur;
    try { if (typeof AirfieldWeather !== 'undefined' && AirfieldWeather._t && AirfieldWeather._t.runways) { const p = AirfieldWeather._t.runways(a.icao); if (p && p.length) return p; } } catch (_) {}
    return (a.rwy || []).map(r => [{ id: r[0], hdg: r[1] }, { id: r[2], hdg: r[3] }]);
  }
  /* Latest METAR (and TAF) for the airfield: its own report if it publishes one, otherwise the nearest reporting
   * station that has a current report. Returns { own, icao, name, nm, brg, s } or null. */
  async function metarFor(a, force) {
    a = a || cur;
    if (typeof AirfieldWeather === 'undefined' || !AirfieldWeather.station) return null;
    const T = AirfieldWeather._t;
    const ok = s => s && s.metar && !s.metar.nil;
    let ownTried = false;
    if (hasOwnMetar(a.icao)) {
      ownTried = true;
      try { const s = await AirfieldWeather.station(a.icao, force); if (ok(s)) return { own: true, icao: a.icao, name: short(a), nm: 0, brg: 0, s }; } catch (_) {}
    }
    const near = STATIONS.filter(x => x.icao !== a.icao).map(x => Object.assign({}, x, T.distBrg(a.lat, a.lon, x.lat, x.lon))).sort((x, y) => x.nm - y.nm).slice(0, 5);
    for (const x of near) {
      try { const s = await AirfieldWeather.station(x.icao, force); if (ok(s)) return { own: false, ownTried, icao: x.icao, name: x.name.replace(/\s*\([^)]*\)\s*$/, ''), nm: x.nm, brg: x.brg, s }; } catch (_) {}
    }
    return null;
  }
  window.WxAirfield = { list: LIST, stations: STATIONS, DEFAULT, get: () => cur, set, reset: () => set(DEFAULT.icao), isDefault: () => cur.icao === DEFAULT.icao, short, label, search, hasOwnMetar, runwayPairs, metarFor };
})();
