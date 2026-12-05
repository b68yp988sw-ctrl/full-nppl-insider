#!/usr/bin/env python3
"""Builds data/uk-airstrips.js: UK aerodromes, farm strips, microlight and gliding sites that are mapped in OpenStreetMap
but are NOT in the openAIP export the route chart already uses (data/uk-chart-data.js, `apt`). NOT FOR NAVIGATION.

  python3 server/uk_osm_airstrips.py <osm aerodromes json> <osm runways json> <openAIP apt geojson dir> data/uk-airstrips.js

Sources (nothing is estimated, guessed or copied from a strip guide or a CAA chart):
  * OpenStreetMap aeroway=aerodrome / aeroway=airstrip in the UK (Overpass `out center tags`), (c) OpenStreetMap
    contributors, ODbL. Overpass query: see OVERPASS_QUERY below.
  * OpenStreetMap aeroway=runway lines (the same file server/build-uk-runways.py uses), kept only when the line lies within
    1.5 km of the site, is nearer to it than to any other aerodrome, is 100 m to 4 km long, straight, and its direction
    agrees within 15 degrees with its own OSM runway designator (no designator: not drawn).
  * openAIP aerodrome exports (gb, je, gg, im; CC BY-NC 4.0): used only to drop duplicates and sites openAIP lists as closed.

A site is added only when it has a name, is in Great Britain or Northern Ireland, carries no disused / closed / abandoned
tag, and has no OSM note or fixme doubting that it exists or is active. Duplicates of an aerodrome already on the chart
(same ICAO code, within 1 km, or within 3 km with a similar name) are dropped. Each site keeps only the fields OSM gives:
name, position, ICAO code, elevation (ele, metres -> feet), surface, radio frequency; runway designator and surface from the
runway line. Type: 'glider' or 'ul' (microlight) only when an OSM tag or the OSM name says so; otherwise 'strip'.
Every site is labelled "openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield".
"""
import json, math, re, sys, os, datetime

OVERPASS_QUERY = ('[out:json][timeout:250];(area["ISO3166-1"="GB"][admin_level=2];)->.uk;'
                  '(nwr["aeroway"~"^(aerodrome|airstrip)$"](area.uk););out center tags;')
LABEL = 'openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield'
OSM_SURF = {'grass': 'grass', 'asphalt': 'paved', 'paved': 'paved', 'concrete': 'paved', 'grooved_asphalt': 'paved',
            'concrete:plates': 'paved', 'bituminous': 'paved', 'hard': 'paved', 'tarmac': 'paved', 'concrete:lanes': 'paved'}
DOUBT = re.compile(r'disused|closed|abandon|former|was airfield|farmland now|really exist|still in use|active aerodrome today|'
                   r'status (is )?unclear|state of (activity|usage)|activity status|doubtful|fading|termination|might (well )?be|'
                   r'approximat|incorrect coord|for sale|demolish|no longer|ceased|historic', re.I)
NOT_AERODROME = re.compile(r'model (aircraft|flying|flyers|club|airfield|aero)|\bmfc\b|\bm\.f\.c\.?|heliport|helipad|seaplane|water ?aerodrome|'
                           r'\bdrone\b|\buav\b|\brc\b|radio control', re.I)
GLIDER = re.compile(r'glid|soaring', re.I)
MICRO = re.compile(r'microlight|micro-light|ultralight|ultra-light|\bflexwing\b|paramotor', re.I)
GENERIC = {'airfield', 'airstrip', 'aerodrome', 'airport', 'strip', 'farm', 'air', 'field', 'park', 'the', 'raf', 'of', 'and',
           'international', 'regional', 'microlight', 'gliding', 'club', 'site', 'centre', 'flying', 'manor', 'house', 'hall'}
OUT_OF_SCOPE = [  # separate jurisdictions with their own openAIP exports, not on the UK chart's aerodrome list
    ('Channel Islands', 48.9, 49.8, -3.0, -1.9), ('Isle of Man', 54.0, 54.45, -4.9, -4.25)]


def dist_m(a, b, c, d):
    p = math.radians((a + c) / 2)
    return math.hypot((c - a) * 111320, (d - b) * 111320 * math.cos(p))


def bearing(a, b, c, d):
    y = math.sin(math.radians(d - b)) * math.cos(math.radians(c))
    x = math.cos(math.radians(a)) * math.sin(math.radians(c)) - math.sin(math.radians(a)) * math.cos(math.radians(c)) * math.cos(math.radians(d - b))
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def adiff(a, b):
    d = abs(a % 180 - b % 180); return min(d, 180 - d)


def tokens(n):
    return {t for t in re.findall(r'[a-z0-9]+', (n or '').lower()) if t not in GENERIC and len(t) > 1}


def similar(n1, n2):
    a, b = tokens(n1), tokens(n2)
    if not a or not b: return False
    return bool(a & b) or any(x.startswith(y) or y.startswith(x) for x in a for y in b if min(len(x), len(y)) >= 4)


def fixed3(x):
    """x to 3 decimals the way JavaScript's Number.toFixed(3) does it (an exact tie rounds away from zero, Python's % rounds to even):
    the key must be identical in the data builders and in js/airfield-layout.js"""
    from decimal import Decimal, ROUND_HALF_UP
    q = Decimal(abs(x)).quantize(Decimal('0.001'), rounding=ROUND_HALF_UP)
    return ('-' if x < 0 else '') + str(q)


def key_of(a): return a[0] or ('@%s@%s,%s' % (a[1], fixed3(a[2]), fixed3(a[3])))  # same key as build-uk-runways.py / js/aerodromes.js


def ele_ft(t):
    """OSM ele is metres unless it says ft; anything not a plain number is left out."""
    if 'ele:ft' in t:
        try: return round(float(t['ele:ft']))
        except ValueError: return None
    v = (t.get('ele') or '').strip()
    m = re.fullmatch(r'(-?\d+(?:\.\d+)?)\s*(m|ft|\')?', v)
    if not m: return None
    x = float(m.group(1))
    return round(x) if m.group(2) in ('ft', "'") else round(x * 3.28084)


def freq_of(t):
    for k in ('tower_frequency', 'frequency', 'communication:frequency', 'radio_frequency', 'atc:frequency'):
        v = (t.get(k) or '').strip()
        m = re.fullmatch(r'(1[1-3]\d\.\d{1,3})(\s*MHz)?', v, re.I)
        if m:
            f = float(m.group(1))
            if 118.0 <= f <= 136.975: return '%.3f' % f
    return None


def quality(name, t):
    """why a site that is not already on the chart is left out, or None"""
    notes = ' '.join(t.get(k, '') for k in ('note', 'fixme', 'FIXME', 'description')).strip()
    if any(t.get(k) for k in ('disused', 'abandoned', 'closed', 'disused:aeroway', 'abandoned:aeroway', 'demolished')) or \
            re.search(r'\b(disused|closed|former|abandoned)\b', name, re.I):
        return 'tagged disused / closed / abandoned'
    if DOUBT.search(notes):
        return 'OpenStreetMap note doubts it is active or that the position is right: "' + notes[:120] + '"'
    if NOT_AERODROME.search(name) or t.get('aerodrome:type') == 'seaplane' or t.get('surface') == 'water' or t.get('model_aerodrome'):
        return 'model-flying field, heliport or seaplane base'
    if t.get('military') or t.get('landuse') == 'military' or t.get('aerodrome:type') == 'military' or \
            re.match(r'(RAF|RNAS|MoD|Royal Naval|Army)\b', name):
        return 'military: only shown from openAIP / UK AIP'
    return None


def load_chart_apt(path):
    s = open(path, encoding='utf-8').read()
    return json.loads(s[s.index('{'): s.rstrip().rstrip(';').rindex('}') + 1])['apt']


def build(osm_ad, osm_rw, oa_feats, chart_apt):
    skipped = []
    # openAIP rows not on the chart (closed / water / agricultural, and the Channel Islands / Isle of Man exports)
    oa_extra = []
    for f in oa_feats:
        p = f['properties']; lon, lat = f['geometry']['coordinates']
        oa_extra.append((p.get('icaoCode') or '', p['name'], lat, lon, p.get('type')))
    cands = []
    for e in osm_ad:
        t = e.get('tags') or {}
        lat = e.get('lat', (e.get('center') or {}).get('lat')); lon = e.get('lon', (e.get('center') or {}).get('lon'))
        ref = e['type'][0] + str(e['id'])
        name = (t.get('name') or t.get('name:en') or '').strip()
        why = None
        if lat is None: why = 'no position'
        elif not name: why = 'no name in OpenStreetMap'
        else:
            for nm, s_, n, w, ea in OUT_OF_SCOPE:
                if s_ <= lat <= n and w <= lon <= ea: why = nm + ' (not part of the UK aerodrome list)'
        if why: skipped.append({'osm': ref, 'name': name, 'why': why}); continue
        cands.append({'osm': ref, 'name': name, 'lat': lat, 'lon': lon, 't': t, 'kind': t.get('aeroway')})

    # duplicates of an aerodrome already on the chart, or an openAIP closed / other entry
    keep = []
    for c in cands:
        icao = (c['t'].get('icao') or '').strip().upper()
        dup = None
        for a in chart_apt:
            if icao and a[0] == icao: dup = 'same ICAO code as ' + a[1]; break
            d = dist_m(c['lat'], c['lon'], a[2], a[3])
            if d <= 1000: dup = 'within %d m of %s (already on the chart)' % (d, a[1]); break
            if d <= 3000 and similar(c['name'], a[1]): dup = 'similar name %d m from %s (already on the chart)' % (d, a[1]); break
        if not dup:
            for (oi, on, la, lo, ty) in oa_extra:
                if any(a[1].lower() == on.strip().title().lower() and abs(a[2] - la) < 1e-3 for a in chart_apt): continue
                d = dist_m(c['lat'], c['lon'], la, lo)
                if (icao and oi == icao) or d <= 1000 or (d <= 3000 and similar(c['name'], on)):
                    dup = ('openAIP lists it as closed: ' if ty == 8 else 'openAIP lists it as type %s (not shown): ' % ty) + on; break
        if dup: skipped.append({'osm': c['osm'], 'name': c['name'], 'why': 'duplicate: ' + dup}); continue
        why = quality(c['name'], c['t'])
        if why: skipped.append({'osm': c['osm'], 'name': c['name'], 'why': why}); continue
        keep.append(c)
    # duplicates inside OpenStreetMap (an aerodrome area and an airstrip node for the same field): keep the aerodrome
    keep.sort(key=lambda c: (c['kind'] != 'aerodrome', -len(c['t'])))
    final = []
    for c in keep:
        o = next((f for f in final if dist_m(c['lat'], c['lon'], f['lat'], f['lon']) <= 1000 or
                  (dist_m(c['lat'], c['lon'], f['lat'], f['lon']) <= 3000 and similar(c['name'], f['name']))), None)
        if o: skipped.append({'osm': c['osm'], 'name': c['name'], 'why': 'duplicate inside OpenStreetMap: ' + o['name'] + ' (' + o['osm'] + ')'}); continue
        final.append(c)

    # runway lines
    ways = []
    for e in osm_rw:
        g = e.get('geometry') or []; t = e.get('tags') or {}
        if len(g) < 2 or t.get('surface') == 'water' or t.get('disused') or t.get('abandoned') or t.get('runway') == 'disused': continue
        p0, p1 = g[0], g[-1]
        L = dist_m(p0['lat'], p0['lon'], p1['lat'], p1['lon'])
        if not (100 <= L <= 4000): continue
        b = bearing(p0['lat'], p0['lon'], p1['lat'], p1['lon'])
        off = 0
        for q in g[1:-1]:
            d = dist_m(p0['lat'], p0['lon'], q['lat'], q['lon'])
            off = max(off, abs(d * math.sin(math.radians(bearing(p0['lat'], p0['lon'], q['lat'], q['lon']) - b))))
        if off > 20: continue
        ways.append({'id': e['id'], 'a': (p0['lat'], p0['lon']), 'b': (p1['lat'], p1['lon']),
                     'm': ((p0['lat'] + p1['lat']) / 2, (p0['lon'] + p1['lon']) / 2), 'brg': b, 'ref': re.sub(r'^\s*(\d{1,2}[LRCG]?)\s*[-/]\s*(\d{1,2}[LRCG]?)\s*$', r'\1/\2', t.get('ref', '')),  # "03-21" -> "03/21"

                     'surf': t.get('surface', ''), 'wid': t.get('width', '')})
    every = [(key_of(a), a[2], a[3], False) for a in chart_apt]
    rows, rw = [], {}
    for c in final:
        icao = (c['t'].get('icao') or '').strip().upper()
        icao = icao if re.fullmatch(r'EG[A-Z]{2}', icao) else ''
        name = c['name']
        tt = ' '.join([name, c['t'].get('sport', ''), c['t'].get('aerodrome:type', ''), c['t'].get('aerodrome', ''), c['t'].get('club', '')])
        kind = 'glider' if GLIDER.search(tt) else ('ul' if MICRO.search(tt) else 'strip')
        info = {'s': 'osm', 'id': c['osm']}
        f = freq_of(c['t'])
        if f: info['f'] = f
        if c['t'].get('surface') in OSM_SURF: info['sf'] = c['t']['surface']
        row = [icao, name, round(c['lat'], 5), round(c['lon'], 5), kind, None, ele_ft(c['t']) or 0, 0, info]
        rows.append(row)
        every.append((key_of(row), row[2], row[3], True))
    nearest = {}
    for w in ways:
        bd, bk = 1e9, None
        for k, la, lo, new in every:
            if abs(la - w['m'][0]) > 0.05 or abs(lo - w['m'][1]) > 0.08: continue
            d = dist_m(la, lo, w['m'][0], w['m'][1])
            if d < bd: bd, bk = d, (k, new)
        if bk and bk[1] and bd <= 1500: nearest.setdefault(bk[0], []).append(w)
    for row in rows:
        got = []
        for w in nearest.get(key_of(row), []):
            m = re.match(r'(\d{1,2})', w['ref'])
            if not m or adiff(w['brg'], int(m.group(1)) * 10) > 15: continue
            wid = None
            try: wid = float(re.sub(r'[^\d.]', '', w['wid'])) if w['wid'] else None
            except ValueError: wid = None
            if wid is not None and not (5 <= wid <= 80): wid = None
            b = w['brg']
            got.append([w['ref'], round(b, 1), round((b + 180) % 360, 1), round(dist_m(*w['a'], *w['b'])), wid, w['surf'],
                        OSM_SURF.get(w['surf'], 'other'), [round(w['a'][0], 6), round(w['a'][1], 6)], [round(w['b'][0], 6), round(w['b'][1], 6)],
                        'osm:' + str(w['id'])])
        if got:
            rw[key_of(row)] = {'s': 'osm', 'r': got}
            best = max(got, key=lambda r: (r[6] == 'paved', r[3]))
            row[5] = round(best[1]) % 180
            row[8]['rw'] = [r[0] for r in got]
    rows.sort(key=lambda r: (r[1].lower(), r[2]))
    return rows, rw, skipped


def main():
    osm_ad_p, osm_rw_p, oa_dir, out = sys.argv[1:5]
    osm = json.load(open(osm_ad_p))
    oa = []
    for c in ('gb', 'je', 'gg', 'im'):
        fn = os.path.join(oa_dir, c + '_apt.geojson')
        if os.path.exists(fn): oa += json.load(open(fn))['features']
    chart_apt = load_chart_apt(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'uk-chart-data.js'))
    rows, rw, skipped = build(osm['elements'], json.load(open(osm_rw_p))['elements'], oa, chart_apt)
    meta = {'built': datetime.date.today().isoformat(), 'osmTimestamp': osm.get('osm3s', {}).get('timestamp_osm_base', ''),
            'label': LABEL, 'source': 'OpenStreetMap aeroway=aerodrome / airstrip and runway lines, (c) OpenStreetMap contributors, ODbL; '
            'duplicates checked against openAIP (CC BY-NC 4.0). Not official: Check with airfield',
            'fields': 'icao, name, lat, lon, type (strip / ul microlight / glider), main runway bearing or null, elevation ft (0 = not given), 0, '
                      '{s: osm, id: OSM element, f: frequency if OSM gives one, sf: OSM surface, rw: OSM runway designators}',
            'counts': {'added': len(rows), 'skipped': len(skipped), 'withRunway': len(rw),
                       'byType': {k: sum(1 for r in rows if r[4] == k) for k in ('strip', 'ul', 'glider')}}}
    js = ('/* Extra UK aerodromes, farm strips, microlight and gliding sites for the route chart (generated by server/uk_osm_airstrips.py;\n'
          ' * do not edit by hand). NOT FOR NAVIGATION. OpenStreetMap data (c) OpenStreetMap contributors, ODbL. Not official:\n'
          ' * PPR (prior permission required) likely, Check with airfield. Rows use the same layout as UK_CHART.apt. */\n'
          'window.UK_AIRSTRIPS=' + json.dumps({'meta': meta, 'apt': rows, 'rw': rw}, separators=(',', ':'), ensure_ascii=False) + ';\n')
    open(out, 'w', encoding='utf-8').write(js)
    json.dump(skipped, open(out + '.skipped.json' if os.environ.get('AIRSTRIPS_REPORT') else os.devnull, 'w'), indent=1)
    print(meta['counts'], 'bytes', len(js.encode('utf-8')))
    return rows, skipped


if __name__ == '__main__':
    main()
