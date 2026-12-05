"""Builds data/uk-runways.js: the runway layout drawn for each aerodrome when you zoom in on the route chart.

  python3 server/build-uk-runways.py <AIP AD 2 text dir> <openAIP gb_apt.geojson> <OpenStreetMap runways json> data/uk-runways.js

Sources, in order of authority (nothing is estimated or guessed):
  1. UK AIP AD 2.12 / 2.13 (AIRAC 2612) for every aerodrome that has an AD 2 entry: designators, true bearings,
     length x width, surface, threshold positions and elevations, displaced thresholds.
  2. Aerodromes that are not in the UK AIP AD 2 (unlicensed and military fields, farm strips): the runway line mapped in
     OpenStreetMap (aeroway=runway, (c) OpenStreetMap contributors, ODbL), used only when it lies within 1.5 km of the
     aerodrome and its direction agrees within 10 degrees with the runway listed for that aerodrome in openAIP, an
     independent source (or, with no openAIP runway, with the OSM runway designator). Length is measured from the line.
     These are always labelled 'Check with airfield'.
  3. Otherwise no runway is drawn: the aerodrome keeps its chart symbol and is labelled 'Check with airfield'."""
import sys, os, json, re, math
sys.path.insert(0, os.path.dirname(__file__))
import uk_aip_runways as RW
from geographiclib.geodesic import Geodesic
G = Geodesic.WGS84

aip_dir, apt_geo, osm_path, out_path = sys.argv[1:5]
chart = open(os.path.join(os.path.dirname(__file__), '..', 'data', 'uk-chart-data.js'), encoding='utf-8').read()
D = json.loads(chart[chart.index('{'): chart.rstrip().rstrip(';').rindex('}') + 1])
APT = D['apt']
AIP = RW.read_all(aip_dir)
OA = json.load(open(apt_geo))['features']
OSM = json.load(open(osm_path))['elements']

OSM_SURF = {'grass': 'grass', 'asphalt': 'paved', 'paved': 'paved', 'concrete': 'paved', 'grooved_asphalt': 'paved',
            'concrete:plates': 'paved', 'bituminous': 'paved', 'hard': 'paved', 'tarmac': 'paved', 'concrete:lanes': 'paved'}


def r7(x): return round(x, 6)


def fixed3(x):
    """x to 3 decimals the way JavaScript's Number.toFixed(3) does it (an exact tie rounds away from zero, Python's % rounds to even):
    the key must be identical in the data builders and in js/airfield-layout.js"""
    from decimal import Decimal, ROUND_HALF_UP
    q = Decimal(abs(x)).quantize(Decimal('0.001'), rounding=ROUND_HALF_UP)
    return ('-' if x < 0 else '') + str(q)


def key_of(a): return a[0] or ('@%s@%s,%s' % (a[1], fixed3(a[2]), fixed3(a[3])))  # two strips share a name (Glebe Farm)


def axis(b):  # direction without sense, 0-180
    return b % 180


def adiff(a, b):
    d = abs(axis(a) - axis(b)); return min(d, 180 - d)


def oa_runways(a):
    best, bd = None, 1e9
    for f in OA:
        lon, lat = f['geometry']['coordinates']
        d = G.Inverse(a[2], a[3], lat, lon)['s12']
        if (a[0] and f['properties'].get('icaoCode') == a[0]) or d < 60:
            if d < bd: best, bd = f, d
    if not best: return []
    return [r.get('trueHeading') for r in (best['properties'].get('runways') or []) if r.get('trueHeading') is not None]


out, stats = {}, {'aip': [], 'osm': [], 'none': []}
# 1. AIP
for a in APT:
    if a[0] and a[0] in AIP:
        rws = [r for r in AIP[a[0]] if r.get('ok')]
        if not rws: continue
        out[key_of(a)] = {'s': 'aip', 'r': [[r['des'], r['brg'][0], r['brg'][1], r['len'], r['wid'], r['surf'] or '', r['cls'],
                                               [r7(r['ends'][0][0]), r7(r['ends'][0][1])], [r7(r['ends'][1][0]), r7(r['ends'][1][1])],
                                               [r7(r['thr'][0][0]), r7(r['thr'][0][1])], [r7(r['thr'][1][0]), r7(r['thr'][1][1])],
                                               r['thrElev'][0], r['thrElev'][1]] for r in rws],
                            'skip': [r['des'] for r in AIP[a[0]] if not r.get('ok')]}
        ev = RW.elevation(open(os.path.join(aip_dir, a[0] + '.txt'), encoding='utf-8').read())
        if ev is not None: out[key_of(a)]['e'] = round(ev)
        stats['aip'].append(a[0])
# 2. OpenStreetMap, cross-checked with openAIP, for aerodromes with no AIP AD 2 entry
ways = []
for e in OSM:
    g = e.get('geometry') or []
    t = e.get('tags') or {}
    if len(g) < 2 or t.get('surface') == 'water' or t.get('disused') or t.get('abandoned') or t.get('runway') == 'disused': continue
    p0, p1 = g[0], g[-1]
    inv = G.Inverse(p0['lat'], p0['lon'], p1['lat'], p1['lon'])
    if not (100 <= inv['s12'] <= 4000): continue
    # straight enough to be a runway line: no node more than 20 m off the end-to-end line
    off = 0
    for q in g[1:-1]:
        i2 = G.Inverse(p0['lat'], p0['lon'], q['lat'], q['lon'])
        off = max(off, abs(i2['s12'] * math.sin(math.radians(i2['azi1'] - inv['azi1']))))
    if off > 20: continue
    mid = G.Direct(p0['lat'], p0['lon'], inv['azi1'], inv['s12'] / 2)
    ways.append({'id': e['id'], 'a': (p0['lat'], p0['lon']), 'b': (p1['lat'], p1['lon']), 'm': (mid['lat2'], mid['lon2']),
                 'brg': inv['azi1'] % 360, 'len': inv['s12'], 'ref': t.get('ref', ''), 'surf': t.get('surface', ''), 'wid': t.get('width', '')})
# each way belongs to its nearest aerodrome only
nearest = {}
for w in ways:
    bd, ba = 1e9, None
    for a in APT:
        if abs(a[2] - w['m'][0]) > 0.05 or abs(a[3] - w['m'][1]) > 0.08: continue
        d = G.Inverse(a[2], a[3], w['m'][0], w['m'][1])['s12']
        if d < bd: bd, ba = d, key_of(a)
    if ba and bd <= 1500: nearest.setdefault(ba, []).append(w)
for a in APT:
    k = key_of(a)
    if k in out or a[4] in ('heli', 'heli_mil'):
        if k not in out: stats['none'].append(k)
        continue
    hd = [h for h in oa_runways(a) if h]
    got = []
    for w in nearest.get(k, []):
        if hd:
            if min(adiff(w['brg'], h) for h in hd) > 10: continue
        else:
            m = re.match(r'(\d{1,2})', w['ref'])
            if not m or adiff(w['brg'], int(m.group(1)) * 10) > 15: continue
        wid = None
        try: wid = float(re.sub(r'[^\d.]', '', w['wid'])) if w['wid'] else None
        except ValueError: wid = None
        if wid is not None and not (5 <= wid <= 80): wid = None
        b = w['brg']
        got.append([w['ref'] or '', round(b, 1), round((b + 180) % 360, 1), round(w['len']), wid, w['surf'], OSM_SURF.get(w['surf'], 'other'),
                    [r7(w['a'][0]), r7(w['a'][1])], [r7(w['b'][0]), r7(w['b'][1])], 'osm:' + str(w['id'])])
    if got:
        out[k] = {'s': 'osm', 'r': got}; stats['osm'].append(k)
    else:
        stats['none'].append(k)

meta = {'built': '2026-12-04', 'airac': '2612', 'aipEffective': '2026-11-26',
        'osmTimestamp': 'see data-src (Overpass, 2026-12-04)',
        'fieldsAip': 'des, true bearing low end, true bearing high end, length m, width m, AIP surface, class, end A, end B, THR A, THR B, THR elev A ft, THR elev B ft',
        'fieldsOsm': 'ref, bearing, reciprocal, measured length m, width m or null, OSM surface, class, end A, end B, OSM way',
        'counts': {k: len(v) for k, v in stats.items()}}
js = ('/* Runway layouts for the route chart (generated by server/build-uk-runways.py; do not edit by hand). NOT FOR NAVIGATION.\n'
      ' * "aip": UK AIP AD 2.12 / 2.13, AIRAC 2612 (effective 26 Nov 2026). "osm": runway line from OpenStreetMap\n'
      ' * (c) OpenStreetMap contributors, ODbL, cross-checked with the openAIP runway direction; always "Check with airfield". */\n'
      'window.UK_RUNWAYS=' + json.dumps({'meta': meta, 'ad': out}, separators=(',', ':')) + ';\n')
open(out_path, 'w', encoding='utf-8').write(js)
print({k: len(v) for k, v in stats.items()}, 'bytes', len(js))
missing_aip = sorted(set(AIP) - set(a[0] for a in APT))
print('AIP AD 2 aerodromes not in the chart list:', missing_aip)
json.dump(stats, open('/workspace/nppl-chart-20261204/v9/runway-stats.json', 'w'), indent=1)
