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
UNCERTAIN = re.compile(r'approx|reloc|moved|uncertain|unsure|not sure|unclear|to be (established|checked|confirmed)|fixme|disused|abandon|former|temporary|rough|proposed|planned|under construction|seasonal|guess|estimate|check', re.I)
UNCERTAIN_KEYS = ('fixme', 'FIXME', 'fixme:position', 'temporary', 'disused', 'abandoned', 'proposed', 'construction', 'seasonal')
# Visually checked on Esri World Imagery, 4 Dec 2026, and left out:
#   7389445956  Booker, in the trees south of the field, no sock visible
#   14192351252 Shoreham, west of runway 02/20, no sock clearly visible
#   13438060418 Shoreham, mapper notes it 'will have been re-located due to Panattoni'
#   2478280423  Popham, in the hedge by a yard, no sock clearly visible
#   9578971876  a farm strip ~1 km north of Popham, not Popham itself
# Confirmed visible and kept: Booker 7389445955; Shoreham 14192351251;
# Popham 2478280450, 9578971875, 9578971874.
# v68, 5 Dec 2026: the 26 further nodes that fall on farm strips / small sites (21 left out), checked the same way (Esri World Imagery, zoom 19, no
# higher zoom exists); only a sock or mast with its shadow at the node was kept. Kept: Garston Farm 1868670045; Bolt Head 7839665549;
# Oxenhope 9945399558; Debach 11048472065; Birds Edge 12886649085. Left out (nothing, or something unclear, or a few metres off):
V68_EXCLUDED = {248195445, 1092853987, 2908660952, 3281723178, 5550928337, 7438223684, 7617795659, 7638741009, 7638765417, 7839665548, 8133991525, 8500324329, 10911638931, 10911638932, 10970848548, 11048204709, 12059411830, 12186290774, 12504943520, 12628828358, 13702014073}
EXCLUDE_IDS = {7389445956, 14192351252, 13438060418, 2478280423, 9578971876} | V68_EXCLUDED


def fixed3(x):
    """x to 3 decimals the way JavaScript's Number.toFixed(3) does it (an exact tie rounds away from zero, Python's % rounds to even):
    the key must be identical in the data builders and in js/airfield-layout.js"""
    from decimal import Decimal, ROUND_HALF_UP
    q = Decimal(abs(x)).quantize(Decimal('0.001'), rounding=ROUND_HALF_UP)
    return ('-' if x < 0 else '') + str(q)


def key_of(a):
    return a[0] or ('@%s@%s,%s' % (a[1], fixed3(a[2]), fixed3(a[3])))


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
    t = tags or {}
    if any(k in t for k in UNCERTAIN_KEYS) or any(k.split(':')[0] in ('disused', 'abandoned', 'proposed', 'construction') for k in t): return True
    if t.get('position') in ('approximative', 'approximate') or t.get('source:position', '').lower() in ('guess', 'estimate', 'approximate'): return True
    blob = ' '.join(t.get(k, '') for k in ('note', 'description', 'location', 'fixme', 'comment', 'name', 'check_date:note'))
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


def build(apts, elements, boundaries, stamp='', only_ids=None, strip_keys=()):
    strip_keys = set(strip_keys)
    apts_k = [(key_of(a), a, (a[2], a[3])) for a in apts]
    ad, skipped = {}, {'uncertain': 0, 'excluded': 0, 'far': 0, 'outside': 0, 'no_apt': 0}
    for e in elements:
        if e.get('type') != 'node' or 'lat' not in e:
            continue
        t = e.get('tags') or {}
        if t.get('aeroway') != 'windsock' and t.get('man_made') != 'windsock':
            continue
        if e['id'] in EXCLUDE_IDS or (only_ids is not None and e['id'] in set(only_ids.get('exclude', []))):
            skipped['excluded'] += 1; continue
        if uncertain(t):
            skipped['uncertain'] += 1; continue
        pt = (e['lat'], e['lon'])
        # the nearest original aerodrome and the nearest OpenStreetMap-only strip are each judged by the same rules
        # (inside the boundary, else within 600 m of the reference point when there is no boundary); where both pass, an
        # original wins unless the sock is inside no boundary of it and the strip is nearer
        res = {}
        for grp in ('orig', 'strip'):
            best, bd = None, 1e9
            for k, a, p in apts_k:
                if (k in strip_keys) != (grp == 'strip'): continue
                d = dist_m(pt, p)
                if d < bd: best, bd = (k, a, p), d
            if not best or bd > 4000: continue
            rings = boundaries.get(best[0])
            inside = bool(rings) and any(near_ring(pt, r, INSIDE_SLACK_M) for r in rings)
            ok = inside if rings else bd <= NO_BOUNDARY_M
            res[grp] = (best, bd, inside, ok, bool(rings))
        o, st = res.get('orig'), res.get('strip')
        if o and o[3] and not (st and st[3] and not o[2] and st[1] < o[1]):
            k = o[0][0]
        elif st and st[3]:
            k = st[0][0]
        else:
            why = o or st
            if not why: skipped['no_apt'] += 1
            elif why[4]: skipped['outside'] += 1
            else: skipped['far'] += 1
            continue
        ad.setdefault(k, []).append([round(e['lat'], 6), round(e['lon'], 6), e['id']])
    for k in ad:
        ad[k].sort(key=lambda w: (w[0], w[1], w[2]))
    return {'meta': {'built': '2026-12-05', 'osmTimestamp': stamp,
                     'source': 'OpenStreetMap windsock nodes, (c) OpenStreetMap contributors, ODbL. Precise point positions only. Not official: Check with airfield'},
            'ad': ad}, skipped


def main():
    src, out = sys.argv[1:3]
    here = os.path.dirname(os.path.abspath(__file__))
    D = load_chart(here)
    raw = json.load(open(src, encoding='utf-8'))
    stamp = (raw.get('osm3s') or {}).get('timestamp_osm_base', '')
    sp = os.path.join(here, '..', 'data', 'uk-airstrips.js')
    strips = json.loads(open(sp, encoding='utf-8').read().split('window.UK_AIRSTRIPS=', 1)[1].rstrip().rstrip(';'))['apt'] if os.path.exists(sp) else []
    data, skipped = build(D['apt'] + strips, raw.get('elements', []), load_boundaries(here), stamp, strip_keys={key_of(r) for r in strips}, only_ids=json.load(open(sys.argv[3])) if len(sys.argv) > 3 else None)
    hdr = ('/* Windsock positions for the route chart (generated by server/uk_osm_windsocks.py; do not edit by hand). NOT FOR NAVIGATION.\n'
           ' * OpenStreetMap nodes (aeroway=windsock / man_made=windsock): (c) OpenStreetMap contributors, ODbL.\n'
           ' * Precise point positions only; nothing is guessed. NOT OFFICIAL: always "Check with airfield". */\n')
    open(out, 'w', encoding='utf-8').write(hdr + 'window.UK_WINDSOCKS=' + json.dumps(data, separators=(',', ':')) + ';\n')
    n = sum(len(v) for v in data['ad'].values())
    print('airfields', len(data['ad']), 'windsocks', n, 'bytes', os.path.getsize(out), 'skipped', skipped)


if __name__ == '__main__':
    main()
