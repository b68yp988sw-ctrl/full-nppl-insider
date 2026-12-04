"""Builds data/uk-windsocks.js: fixed windsock positions for the route chart, zoom 13.5+.

  python3 server/uk_osm_windsocks.py <OpenStreetMap windsock nodes json> data/uk-windsocks.js

Source: OpenStreetMap nodes tagged aeroway=windsock or man_made=windsock
(c) OpenStreetMap contributors, ODbL. Precise point coordinates only: no ways, no guessed
or typical positions (for example 'by the threshold'). NOT official: labelled
'OpenStreetMap, not official / Check with airfield'.

A node is kept only when:
  - it is a node with a latitude and longitude;
  - it is assigned to the nearest chart aerodrome, and either lies inside that aerodrome's
    OpenStreetMap boundary (data/uk-aerodromes.js) or, if that aerodrome has no boundary,
    is within 600 m of the aerodrome reference point (so a sock on a neighbouring farm
    strip is not shown on the next chart airfield);
  - its tags do not say the location is approximate, relocated, uncertain, temporary or disused.

A short list of OpenStreetMap ids is excluded after a check against the Esri satellite
photograph, where the sock was not clearly visible or the mapper said it had moved.
Nothing is invented, and a missing sock is simply not drawn."""
import sys, os, json, math, re

DEG = math.pi / 180
INSIDE_SLACK_M = 30     # mapping slop around the boundary
NO_BOUNDARY_M = 600     # only used when the aerodrome has no OSM boundary
UNCERTAIN = re.compile(r'approx|reloc|moved|uncertain|to be established|fixme|disused|abandon|former|temporary|rough', re.I)
# Visually checked on Esri World Imagery, 4 Dec 2026, and left out:
#   7389445956  Booker, in the trees south of the field, no sock visible
#   14192351252 Shoreham, west of runway 02/20, no sock clearly visible
#   13438060418 Shoreham, mapper notes it 'will have been re-located due to Panattoni'
#   2478280423  Popham, in the hedge by a yard, no sock clearly visible
#   9578971876  a farm strip ~1 km north of Popham, not Popham itself
# Confirmed visible and kept: Booker 7389445955; Shoreham 14192351251;
# Popham 2478280450, 9578971875, 9578971874.
EXCLUDE_IDS = {7389445956, 14192351252, 13438060418, 2478280423, 9578971876}


def key_of(a):
    return a[0] or ('@%s@%.3f,%.3f' % (a[1], a[2], a[3]))


def dist_m(p, q):
    dy = (q[0] - p[0]) * 111320.0
    dx = (q[1] - p[1]) * 111320.0 * math.cos((p[0] + q[0]) / 2 * DEG)
    return math.hypot(dx, dy)


def in_poly(pt, ring):
    x, y, inside = pt[1], pt[0], False
    n = len(ring)
    for i in range(n):
        y1, x1 = ring[i]; y2, x2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-18) + x1:
            inside = not inside
    return inside


def near_ring(pt, ring, slack_m):
    if in_poly(pt, ring):
        return True
    for p in ring:
        if dist_m(pt, p) <= slack_m:
            return True
    # distance to each edge
    for i in range(len(ring)):
        a, b = ring[i], ring[(i + 1) % len(ring)]
        # project onto the segment in metres
        lat0 = a[0]
        kx = 111320.0 * math.cos(lat0 * DEG)
        ax, ay = a[1] * kx, a[0] * 111320.0
        bx, by = b[1] * kx, b[0] * 111320.0
        px, py = pt[1] * kx, pt[0] * 111320.0
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
        if math.hypot(px - (ax + t * dx), py - (ay + t * dy)) <= slack_m:
            return True
    return False


def decode(flat, o):
    out, la, lo = [], o[0], o[1]
    for i in range(0, len(flat), 2):
        la += flat[i]; lo += flat[i + 1]
        out.append([la / 1e5, lo / 1e5])
    return out


def uncertain(tags):
    blob = ' '.join((tags or {}).get(k, '') for k in ('note', 'description', 'location', 'fixme', 'comment'))
    return bool(UNCERTAIN.search(blob))


def load_chart(here):
    chart = open(os.path.join(here, '..', 'data', 'uk-chart-data.js'), encoding='utf-8').read()
    return json.loads(chart[chart.index('{'): chart.rstrip().rstrip(';').rindex('}') + 1])


def load_boundaries(here):
    p = os.path.join(here, '..', 'data', 'uk-aerodromes.js')
    if not os.path.exists(p):
        return {}
    s = open(p, encoding='utf-8').read()
    D = json.loads(s[s.index('window.UK_AERODROMES=') + 21:].rstrip().rstrip(';'))
    out = {}
    for k, e in D.get('ad', {}).items():
        rings = [decode(r, e['o']) for r in e.get('b') or []]
        if rings:
            out[k] = rings
    return out


def build(apts, elements, boundaries, stamp=''):
    apts_k = [(key_of(a), a, (a[2], a[3])) for a in apts]
    ad, skipped = {}, {'uncertain': 0, 'excluded': 0, 'far': 0, 'outside': 0, 'no_apt': 0}
    for e in elements:
        if e.get('type') != 'node' or 'lat' not in e:
            continue
        t = e.get('tags') or {}
        if t.get('aeroway') != 'windsock' and t.get('man_made') != 'windsock':
            continue
        if e['id'] in EXCLUDE_IDS:
            skipped['excluded'] += 1; continue
        if uncertain(t):
            skipped['uncertain'] += 1; continue
        pt = (e['lat'], e['lon'])
        best, bd = None, 1e9
        for k, a, p in apts_k:
            d = dist_m(pt, p)
            if d < bd:
                best, bd = (k, a, p), d
        if not best or bd > 4000:
            skipped['no_apt'] += 1; continue
        k, a, p = best
        rings = boundaries.get(k)
        if rings:
            if not any(near_ring(pt, r, INSIDE_SLACK_M) for r in rings):
                skipped['outside'] += 1; continue
        elif bd > NO_BOUNDARY_M:
            skipped['far'] += 1; continue
        ad.setdefault(k, []).append([round(e['lat'], 6), round(e['lon'], 6), e['id']])
    for k in ad:
        ad[k].sort(key=lambda w: (w[0], w[1], w[2]))
    return {'meta': {'built': '2026-12-04', 'osmTimestamp': stamp,
                     'source': 'OpenStreetMap windsock nodes, (c) OpenStreetMap contributors, ODbL. Precise point positions only. Not official: Check with airfield'},
            'ad': ad}, skipped


def main():
    src, out = sys.argv[1:3]
    here = os.path.dirname(os.path.abspath(__file__))
    D = load_chart(here)
    raw = json.load(open(src, encoding='utf-8'))
    stamp = (raw.get('osm3s') or {}).get('timestamp_osm_base', '')
    data, skipped = build(D['apt'], raw.get('elements', []), load_boundaries(here), stamp)
    hdr = ('/* Windsock positions for the route chart (generated by server/uk_osm_windsocks.py; do not edit by hand). NOT FOR NAVIGATION.\n'
           ' * OpenStreetMap nodes (aeroway=windsock / man_made=windsock): (c) OpenStreetMap contributors, ODbL.\n'
           ' * Precise point positions only; nothing is guessed. NOT OFFICIAL: always "Check with airfield". */\n')
    open(out, 'w', encoding='utf-8').write(hdr + 'window.UK_WINDSOCKS=' + json.dumps(data, separators=(',', ':')) + ';\n')
    n = sum(len(v) for v in data['ad'].values())
    print('airfields', len(data['ad']), 'windsocks', n, 'bytes', os.path.getsize(out), 'skipped', skipped)


if __name__ == '__main__':
    main()
