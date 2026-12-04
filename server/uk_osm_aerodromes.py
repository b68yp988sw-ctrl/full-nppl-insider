"""Builds data/uk-aerodromes.js: the aerodrome layout (taxiways, aprons, boundary, hangars, terminals, control towers,
holding positions) drawn on the route chart when you zoom in.

  python3 server/uk_osm_aerodromes.py <dir of Overpass json tiles> data/uk-aerodromes.js

Source: OpenStreetMap aeroway data, (c) OpenStreetMap contributors, ODbL (Overpass API export, one json per tile, made with
data-src/osm_aero/q.sh: ways with aeroway=taxiway|taxilane|apron|aerodrome|terminal|hangar|control_tower, building=hangar,
relations with aeroway=aerodrome|apron|terminal, nodes with aeroway=holding_position|control_tower). Nothing is traced from
CAA / AIP charts. It is NOT official: every aerodrome drawn from it is labelled 'OpenStreetMap, not official / Check with airfield'.
Each feature is attached to the nearest chart aerodrome (data/uk-chart-data.js) and geometry is simplified (Douglas-Peucker)
so the file stays small enough for offline use on a phone.

Compact format (see js/aerodromes.js for the decoder). Coordinates are integers in 1e-5 degrees (about 1 m). A coordinate list
is flat [lat0, lon0, dlat1, dlon1, ...]: the first pair is relative to the aerodrome origin 'o', each later pair is relative to the previous point."""
import sys, os, json, glob, math

DEG = math.pi / 180
KEEP = {'taxiway', 'taxilane', 'apron', 'aerodrome', 'terminal', 'hangar', 'control_tower', 'holding_position'}
PAVED = {'asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'grooved_asphalt', 'bituminous', 'tarmac', 'hard', 'paving_stones', 'sett'}
GRASS = {'grass', 'grass_paver', 'turf', 'dirt', 'ground', 'earth', 'gravel', 'fine_gravel', 'compacted', 'unpaved', 'sand', 'mud'}
MAX_ASSIGN_M = 3500   # a feature belongs to the nearest chart aerodrome within this distance of its centre
MAX_BOUNDARY_M = 1500


def key_of(a):
    return a[0] or ('@%s@%.3f,%.3f' % (a[1], a[2], a[3]))


def dist_m(p, q):
    dy = (q[0] - p[0]) * 111320.0
    dx = (q[1] - p[1]) * 111320.0 * math.cos((p[0] + q[0]) / 2 * DEG)
    return math.hypot(dx, dy)


def dp(pts, tol_m):
    """Douglas-Peucker on [lat, lon] points, tolerance in metres (local flat earth)."""
    if len(pts) < 3:
        return pts
    lat0 = pts[0][0]
    kx = 111320.0 * math.cos(lat0 * DEG)
    xy = [(p[1] * kx, p[0] * 111320.0) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    st = [(0, len(pts) - 1)]
    while st:
        i, j = st.pop()
        ax, ay = xy[i]; bx, by = xy[j]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        mx, mk = -1.0, -1
        for k in range(i + 1, j):
            px, py = xy[k]
            if L2 == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > mx:
                mx, mk = d, k
        if mx > tol_m and mk > 0:
            keep[mk] = True
            st.append((i, mk)); st.append((mk, j))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(pts, tol_m):
    """Closed ring: simplify, keep at least 3 distinct points, and drop the duplicate closing point."""
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 3:
        return None
    # split at the farthest point so the ring start is not pinned to an arbitrary vertex
    far = max(range(len(pts)), key=lambda i: dist_m(pts[0], pts[i]))
    a = dp(pts[:far + 1], tol_m)
    b = dp(pts[far:] + [pts[0]], tol_m)
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else None


def area_m2(ring):
    lat0 = ring[0][0]
    kx = 111320.0 * math.cos(lat0 * DEG)
    s = 0.0
    for i in range(len(ring)):
        x1, y1 = ring[i][1] * kx, ring[i][0] * 111320.0
        x2, y2 = ring[(i + 1) % len(ring)][1] * kx, ring[(i + 1) % len(ring)][0] * 111320.0
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def in_poly(pt, ring):
    x, y, inside = pt[1], pt[0], False
    n = len(ring)
    for i in range(n):
        y1, x1 = ring[i]; y2, x2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def geom_pts(g):
    return [[p['lat'], p['lon']] for p in g or []]


def join_ways(segs):
    """Join open way segments (lists of points) end to end into closed rings. Returns the closed rings."""
    rings, open_ = [], [list(s) for s in segs if len(s) >= 2]
    done = []
    for s in open_:
        if s[0] == s[-1] and len(s) >= 4:
            rings.append(s)
        else:
            done.append(s)
    pool = done
    while pool:
        cur = pool.pop(0)
        changed = True
        while changed and cur[0] != cur[-1]:
            changed = False
            for i, s in enumerate(pool):
                if s[0] == cur[-1]: cur = cur + s[1:]
                elif s[-1] == cur[-1]: cur = cur + s[::-1][1:]
                elif s[-1] == cur[0]: cur = s + cur[1:]
                elif s[0] == cur[0]: cur = s[::-1] + cur[1:]
                else: continue
                pool.pop(i); changed = True; break
        if cur[0] == cur[-1] and len(cur) >= 4:
            rings.append(cur)
    return rings


def width_m(tags):
    w = tags.get('width') or tags.get('est_width')
    try:
        v = float(str(w).replace('m', '').strip())
        return v if 2 <= v <= 80 else None
    except (TypeError, ValueError):
        return None


def surf_class(tags):
    s = (tags.get('surface') or '').lower()
    return 'p' if s in PAVED else 'g' if s in GRASS else 'u'   # p paved, g grass / unpaved, u not mapped


def classify(e):
    t = e.get('tags') or {}
    aw = t.get('aeroway')
    if aw in KEEP: return aw
    if t.get('building') == 'hangar': return 'hangar'
    return None


def read_elements(paths):
    seen, out, stamp = set(), [], ''
    for p in paths:
        try:
            d = json.load(open(p))
        except Exception:
            continue
        stamp = max(stamp, (d.get('osm3s') or {}).get('timestamp_osm_base', ''))
        for e in d.get('elements', []):
            k = (e['type'], e['id'])
            if k in seen: continue
            seen.add(k); out.append(e)
    return out, stamp


def extract(elements):
    """-> list of features {kind, tags, pts|rings|pt, id}"""
    feats = []
    for e in elements:
        kind = classify(e)
        if not kind: continue
        t = e.get('tags') or {}
        if e['type'] == 'node':
            if kind in ('holding_position', 'control_tower'):
                feats.append({'kind': kind, 'tags': t, 'pt': [e['lat'], e['lon']], 'id': 'n%d' % e['id']})
        elif e['type'] == 'way':
            pts = geom_pts(e.get('geometry'))
            if len(pts) < 2: continue
            if kind in ('taxiway', 'taxilane'):
                feats.append({'kind': 'taxiway', 'tags': t, 'pts': pts, 'id': 'w%d' % e['id'], 'lane': kind == 'taxilane'})
            elif kind in ('apron', 'aerodrome', 'terminal', 'hangar', 'control_tower'):
                if len(pts) >= 4 and pts[0] == pts[-1]:
                    feats.append({'kind': kind, 'tags': t, 'rings': [pts], 'id': 'w%d' % e['id']})
        elif e['type'] == 'relation' and kind in ('apron', 'aerodrome', 'terminal'):
            segs = [geom_pts(m.get('geometry')) for m in e.get('members', []) if m.get('type') == 'way' and m.get('role') in ('outer', '')]
            rings = join_ways(segs)
            if rings:
                feats.append({'kind': kind, 'tags': t, 'rings': rings, 'id': 'r%d' % e['id']})
    return feats


def build(apts, feats, stamp='', log=print):
    """apts: UK_CHART['apt'] rows. Returns the data dict."""
    pts_of = [(a, (a[2], a[3])) for a in apts]
    def nearest(c, lim):
        best, bd = None, lim
        for a, p in pts_of:
            if abs(p[0] - c[0]) > 0.05: continue
            d = dist_m(p, c)
            if d < bd: best, bd = a, d
        return best
    ad = {}
    def slot(a):
        k = key_of(a)
        if k not in ad:
            o = [round(a[2] * 1e5), round(a[3] * 1e5)]
            ad[k] = {'o': o}
        return ad[k]
    stats = {}
    def enc(pts, o):
        flat, prev = [], o
        for p in pts:
            q = [round(p[0] * 1e5), round(p[1] * 1e5)]
            flat += [q[0] - prev[0], q[1] - prev[1]]; prev = q
        return flat
    for f in feats:
        k = f['kind']
        if 'pt' in f:
            c = tuple(f['pt']); a = nearest(c, MAX_ASSIGN_M)
        elif k == 'aerodrome':
            a = None
            for r in f['rings']:
                inside = [(dist_m(p, centroid(r)), a2) for a2, p in pts_of if abs(p[0] - centroid(r)[0]) < 0.2 and in_poly(p, r)]
                if inside: a = min(inside, key=lambda x: x[0])[1]; break
            if a is None: a = nearest(centroid(f['rings'][0]), MAX_BOUNDARY_M)
        else:
            allp = f['pts'] if 'pts' in f else [p for r in f['rings'] for p in r]
            a = nearest(centroid(allp), MAX_ASSIGN_M)
        if not a: continue
        s = slot(a); o = s['o']; t = f['tags']
        if k == 'taxiway':
            pts = dp(f["pts"], 2.0)
            if len(pts) < 2: continue
            ref = (t.get('ref') or '').strip()
            if f.get('lane') or len(ref) > 4: ref = ''   # a long or missing ref is not a taxiway letter: no label
            w = width_m(t)
            s.setdefault('t', []).append([ref, surf_class(t), round(w) if w else 0, enc(pts, o)])
        elif k == 'holding_position':
            ref = (t.get('ref') or '').strip()[:6]
            s.setdefault('p', []).append([ref] + enc([f['pt']], o))
        elif k == 'control_tower' and 'pt' in f:
            s.setdefault('c', []).append(enc([f['pt']], o))
        else:
            slot_key = {'apron': 'a', 'aerodrome': 'b', 'terminal': 'm', 'hangar': 'h', 'control_tower': 'c'}[k]
            tol = 5.0 if k == "aerodrome" else 2.2 if k == "apron" else 0.9
            for r in f['rings']:
                r2 = simplify_ring(r, tol)
                if not r2: continue
                if k not in ('aerodrome', 'apron') and area_m2(r2) < 12: continue
                s.setdefault(slot_key, []).append(enc(r2, o))
        stats[k] = stats.get(k, 0) + 1
    # a bare origin (nothing assigned) is not worth storing
    ad = {k: v for k, v in ad.items() if len(v) > 1}
    return {'meta': {'built': '2026-12-04', 'osmTimestamp': stamp, 'unit': '1e-5 deg', 'source': 'OpenStreetMap aeroway data, (c) OpenStreetMap contributors, ODbL. Not official: Check with airfield'},
            'ad': ad}, stats


def main():
    tiles, out = sys.argv[1:3]
    here = os.path.dirname(os.path.abspath(__file__))
    chart = open(os.path.join(here, '..', 'data', 'uk-chart-data.js'), encoding='utf-8').read()
    D = json.loads(chart[chart.index('{'): chart.rstrip().rstrip(';').rindex('}') + 1])
    els, stamp = read_elements(sorted(glob.glob(os.path.join(tiles, 't_*.json'))))
    feats = extract(els)
    data, stats = build(D['apt'], feats, stamp)
    body = json.dumps(data, separators=(',', ':'))
    hdr = ('/* Aerodrome layouts for the route chart (generated by server/uk_osm_aerodromes.py; do not edit by hand). NOT FOR NAVIGATION.\n'
           ' * OpenStreetMap aeroway data: (c) OpenStreetMap contributors, ODbL. NOT OFFICIAL: always "Check with airfield".\n'
           ' * Coordinates are integers in 1e-5 degrees; a list is [lat, lon, dlat, dlon, ...] from the aerodrome origin "o" (see js/aerodromes.js). */\n')
    open(out, 'w', encoding='utf-8').write(hdr + 'window.UK_AERODROMES=' + body + ';\n')
    print('elements', len(els), 'features', len(feats), 'aerodromes with data', len(data['ad']), 'bytes', os.path.getsize(out))
    print(stats)


if __name__ == '__main__':
    main()
