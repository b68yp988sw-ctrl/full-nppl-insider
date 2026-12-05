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
import sys, os, json, glob, math, re

DEG = math.pi / 180
KEEP = {'taxiway', 'taxilane', 'apron', 'aerodrome', 'terminal', 'hangar', 'control_tower', 'holding_position'}
PAVED = {'asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'grooved_asphalt', 'bituminous', 'tarmac', 'hard', 'paving_stones', 'sett'}
GRASS = {'grass', 'grass_paver', 'turf', 'dirt', 'ground', 'earth', 'gravel', 'fine_gravel', 'compacted', 'unpaved', 'sand', 'mud'}
MAX_ASSIGN_M = 3500   # a feature belongs to the nearest chart aerodrome within this distance of its centre
MAX_BOUNDARY_M = 1500
STRIP_LIM_M = 700     # v68: a feature belongs to a farm strip / small site when its centre is this close and no original aerodrome is within MAX_ASSIGN_M
STRIP_NEAR_M = 250    # v68: ... or this close when an original aerodrome is also near (so a strip beside Gatwick takes nothing of Gatwick's)
BLDG_RWY_M = 120      # v68: a building counts as part of a strip with no boundary only within this distance of its runway line
BLDG_MIN_M2, BLDG_MAX_M2 = 20, 6000
# v68: anything that says it is not certain, not in use, not built or not an airfield feature is left out
UNSURE_KEYS = ('disused', 'abandoned', 'demolished', 'razed', 'proposed', 'construction', 'planned', 'fixme', 'FIXME', 'fixme:position')
UNSURE_WORDS = re.compile(r'uncertain|not sure|unsure|unclear|\bfixme\b|to be (checked|confirmed|established)|disused|abandon|demolish|no longer|planned|under construction', re.I)
UNSURE_PREFIXED = {'disused:aeroway', 'abandoned:aeroway', 'demolished:aeroway', 'proposed:aeroway', 'disused:building', 'abandoned:building', 'demolished:building', 'construction:aeroway'}
# v68: building=* values that are never airfield buildings, and those that can be one (a hangar, a shed or barn used as one)
NOT_AIRFIELD_BLDG = {'house', 'residential', 'detached', 'semidetached_house', 'terrace', 'terraced_house', 'apartments', 'bungalow', 'farm', 'static_caravan',
                     'cabin', 'dormitory', 'hotel', 'church', 'chapel', 'school', 'houseboat', 'caravan', 'cottage', 'villa', 'annexe', 'mobile_home',
                     'retail', 'commercial', 'office', 'public', 'civic', 'hospital', 'kindergarten', 'university', 'college', 'mosque', 'synagogue', 'shrine'}
AIRFIELD_BLDG = {'hangar', 'yes', 'industrial', 'warehouse', 'barn', 'shed', 'farm_auxiliary', 'agricultural', 'roof', 'garage', 'garages', 'service', 'hut', 'storage'}
# beside a runway but outside any mapped aerodrome outline only these count: a plain building=yes there is more often a house or a farm cottage
OUTSIDE_BLDG = {'hangar', 'industrial', 'warehouse', 'barn', 'shed', 'farm_auxiliary', 'agricultural', 'roof'}
GENERIC_MIN_M2 = 60
HOMEY = re.compile(r'\b(house|cottage|farmhouse|lodge|manor|hall|church|school|hotel|pub|bungalow|villa|chapel|rectory|vicarage|mill|stables?)\b', re.I)
HANGARY = re.compile(r'hangar|hanger|aircraft|aviation|flying|aero', re.I)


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


def unsure(t):
    """True when the OpenStreetMap tags say the feature is disused, proposed, being built, or the mapper is not sure of it."""
    t = t or {}
    if any(k in t for k in UNSURE_KEYS): return True
    if any(k in UNSURE_PREFIXED for k in t): return True
    return bool(UNSURE_WORDS.search(' '.join(t.get(k, '') for k in ('note', 'description', 'fixme', 'comment', 'check_date:note'))))


def unsure_boundary(t):
    """an aerodrome outline marked 'fixme' / 'approximate' is only a rough line; it does not make the aerodrome itself doubtful
    (Cranfield's says 'check boundary'), so only disused / abandoned / proposed tags drop it here (see FLAG_BOUNDARY below)"""
    t = t or {}
    return any(k in t for k in ('disused', 'abandoned', 'demolished', 'razed', 'proposed', 'construction', 'planned')) or any(k in UNSURE_PREFIXED for k in t)


def classify(e):
    t = e.get('tags') or {}
    if t.get('aeroway') == 'aerodrome':
        if unsure_boundary(t): return None
    elif unsure(t): return None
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
                    feats.append({'kind': kind, 'tags': t, 'rings': [pts], 'id': 'w%d' % e['id'], 'flag': kind == 'aerodrome' and unsure(t)})
        elif e['type'] == 'relation' and kind in ('apron', 'aerodrome', 'terminal'):
            segs = [geom_pts(m.get('geometry')) for m in e.get('members', []) if m.get('type') == 'way' and m.get('role') in ('outer', '')]
            rings = join_ways(segs)
            if rings:
                feats.append({'kind': kind, 'tags': t, 'rings': rings, 'id': 'r%d' % e['id'], 'flag': kind == 'aerodrome' and unsure(t)})
    return feats


def extract_buildings(elements, skip_ids=()):
    """v68: building=* ways and relations (not already read as hangars): -> [{tags, rings, id}]. Houses and the like are
    dropped later, per aerodrome, by building_ok()."""
    out = []
    for e in elements:
        t = e.get('tags') or {}
        if not t.get('building') or e['type'] == 'node' or unsure(t): continue
        i = e['type'][0] + str(e['id'])
        if i in skip_ids: continue
        if e['type'] == 'way':
            pts = geom_pts(e.get('geometry'))
            if len(pts) >= 4 and pts[0] == pts[-1]: out.append({'tags': t, 'rings': [pts], 'id': i})
        else:
            segs = [geom_pts(m.get('geometry')) for m in e.get('members', []) if m.get('type') == 'way' and m.get('role') in ('outer', '')]
            rings = join_ways(segs)
            if rings: out.append({'tags': t, 'rings': rings, 'id': i})
    return out


def seg_dist_m(p, a, b):
    kx = 111320.0 * math.cos(a[0] * DEG)
    ax, ay, bx, by, px, py = a[1] * kx, a[0] * 111320.0, b[1] * kx, b[0] * 111320.0, p[1] * kx, p[0] * 111320.0
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def building_ok(t, ring, bounds, rwys):
    """Is this OpenStreetMap building part of the airfield?  bounds: the site's boundary rings; rwys: its runway lines [(end, end)].
    Explicit airfield tags (aeroway, building=hangar, a hangar-like name) count when the building is inside the boundary or beside a
    runway. Any other building must be an allowed type, at least 60 m2, with no address and not look like a house; it counts inside
    the aerodrome outline, or, outside an outline, only as a hangar / barn / shed / industrial / farm_auxiliary / agricultural / roof
    building within BLDG_RWY_M of a runway line (a plain building=yes beside a runway is more often a house). A site with neither an
    outline nor a runway line gets no generic buildings."""
    b = (t.get('building') or '').lower()
    explicit = b == 'hangar' or t.get('aeroway') in ('hangar', 'terminal', 'control_tower') or bool(HANGARY.search(t.get('name', '')))
    if not explicit:
        if b in NOT_AIRFIELD_BLDG or b not in AIRFIELD_BLDG: return False
        if any(k in t for k in ('addr:housenumber', 'addr:housename', 'shop', 'amenity', 'tourism', 'office', 'craft', 'leisure', 'residential')): return False
        if HOMEY.search(t.get('name', '')): return False
    a = area_m2(ring)
    if not (BLDG_MIN_M2 <= a <= BLDG_MAX_M2): return False
    if not explicit and a < GENERIC_MIN_M2: return False          # a sock-pole hut, a shed or a caravan is not a hangar
    if not explicit and any(k.startswith('addr:') for k in t): return False
    c = centroid(ring)
    if any(in_poly(c, r) for r in bounds): return True
    if not explicit and b not in OUTSIDE_BLDG: return False
    return any(seg_dist_m(c, p, q) <= BLDG_RWY_M for p, q in rwys)


def build(apts, feats, stamp='', log=print, strip_keys=(), bfeats=(), runways=None, bldg_keys=None):
    """apts: UK_CHART['apt'] rows (plus, from v68, the OpenStreetMap-only strips; their keys go in strip_keys).
    bfeats: building features (extract_buildings), added only to the sites in bldg_keys (strips and original aerodromes that had no
    layout), by building_ok(). runways: {site key: [(end, end), ...]}. Returns the data dict."""
    strip_keys = set(strip_keys); runways = runways or {}
    pts_of = [(a, (a[2], a[3])) for a in apts]
    def nearest(c, lim, only_orig=False):
        best, bd = None, lim
        for a, p in pts_of:
            if abs(p[0] - c[0]) > 0.05: continue
            if only_orig and key_of(a) in strip_keys: continue
            d = dist_m(p, c)
            if d < bd: best, bd = a, d
        return best
    def near_site(c, lim):
        """the nearest site; a strip only wins within STRIP_NEAR_M (or STRIP_LIM_M when no original aerodrome is near), else as before"""
        a = nearest(c, lim)
        if a is not None and key_of(a) in strip_keys:
            d = dist_m((a[2], a[3]), c); ob = nearest(c, lim, True)
            return a if d <= (STRIP_NEAR_M if ob is not None else STRIP_LIM_M) else ob
        return a
    bring = {}         # every aerodrome's boundary rings (lat, lon), for the building rule
    strip_bounds = {}  # boundary rings of the strips: a feature inside one belongs to the strip (unless inside an original's boundary)
    orig_bounds = {}   # boundary rings of the original aerodromes: a feature inside one belongs to it, not to a strip beside it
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
    for f in sorted(feats, key=lambda f: f['kind'] != 'aerodrome'):   # boundaries first
        k = f['kind']
        if 'pt' in f:
            c = tuple(f['pt']); a = None
            if strip_keys:
                for kk, rings in orig_bounds.items():
                    if any(in_poly(c, r) for r in rings): a = next(x for x in apts if key_of(x) == kk); break
                if a is None:
                    for kk, rings in strip_bounds.items():
                        if any(in_poly(c, r) for r in rings): a = next(x for x in apts if key_of(x) == kk); break
            if a is None: a = near_site(c, MAX_ASSIGN_M)
        elif k == 'aerodrome':
            a = None
            for r in f['rings']:
                inside = [(dist_m(p, centroid(r)), a2) for a2, p in pts_of if abs(p[0] - centroid(r)[0]) < 0.2 and in_poly(p, r)]
                if inside: a = min(inside, key=lambda x: x[0])[1]; break
            if a is None: a = near_site(centroid(f['rings'][0]), MAX_BOUNDARY_M)
            if a is not None and f.get('flag') and key_of(a) in strip_keys: continue   # a strip's outline the mapper marked 'check': not drawn, not relied on
            if a is not None: (strip_bounds if key_of(a) in strip_keys else orig_bounds).setdefault(key_of(a), []).extend(f['rings'])
        else:
            allp = f['pts'] if 'pts' in f else [p for r in f['rings'] for p in r]
            c0 = centroid(allp)
            a = None
            if strip_keys:
                for kk, rings in orig_bounds.items():
                    if any(in_poly(c0, r) for r in rings): a = next(x for x in apts if key_of(x) == kk); break
                if a is None:
                    for kk, rings in strip_bounds.items():
                        if any(in_poly(c0, r) for r in rings): a = next(x for x in apts if key_of(x) == kk); break
            if a is None: a = near_site(c0, MAX_ASSIGN_M)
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
            if k == 'aerodrome': bring.setdefault(key_of(a), []).extend(f['rings'])
            for r in f['rings']:
                r2 = simplify_ring(r, tol)
                if not r2: continue
                if k not in ('aerodrome', 'apron') and area_m2(r2) < 12: continue
                s.setdefault(slot_key, []).append(enc(r2, o))
        stats[k] = stats.get(k, 0) + 1
    # v68: other buildings (sheds, barns used as hangars) for strips and for aerodromes that had no layout, only where building_ok()
    bstat = {'considered': 0, 'kept': 0}
    if bfeats and bldg_keys:
        by_key = {key_of(a): a for a in apts}
        for f in bfeats:
            t = f['tags']; c = centroid(f['rings'][0]); bstat['considered'] += 1
            cand = None
            for a, p in pts_of:
                if key_of(a) not in bldg_keys or abs(p[0] - c[0]) > 0.06: continue
                if dist_m(p, c) > 2500: continue
                if a[4] in ('heli', 'heli_mil'): continue
                bounds = bring.get(key_of(a), [])
                rw = runways.get(key_of(a), [])
                bd = [r for r in bounds]
                if building_ok(t, f['rings'][0], bd, rw):
                    d = dist_m(p, c)
                    if cand is None or d < cand[0]: cand = (d, a)
            if not cand: continue
            a = cand[1]; s = slot(a); o = s['o']
            for r in f['rings']:
                r2 = simplify_ring(r, 0.9)
                if not r2 or area_m2(r2) < 12: continue
                s.setdefault('h', []).append(enc(r2, o))
            bstat['kept'] += 1; stats['building'] = stats.get('building', 0) + 1
    # a bare origin (nothing assigned) is not worth storing
    ad = {k: v for k, v in ad.items() if len(v) > 1}
    stats['_buildings'] = bstat
    return {'meta': {'built': '2026-12-05', 'osmTimestamp': stamp, 'unit': '1e-5 deg', 'source': 'OpenStreetMap aeroway data, (c) OpenStreetMap contributors, ODbL. Not official: Check with airfield'},
            'ad': ad}, stats


def load_js(path, var):
    s = open(path, encoding='utf-8').read()
    return json.loads(s[s.index(var + '=') + len(var) + 1:].rstrip().rstrip(';'))


def runway_lines(here):
    """{site key: [(end, end), ...]} from the runway data (UK AIP or OpenStreetMap lines) and the strips' OpenStreetMap runway lines."""
    out = {}
    for fn, var in (('uk-runways.js', 'window.UK_RUNWAYS'), ('uk-airstrips.js', 'window.UK_AIRSTRIPS')):
        p = os.path.join(here, '..', 'data', fn)
        if not os.path.exists(p): continue
        D = load_js(p, var)
        for k, e in (D.get('ad') or D.get('rw') or {}).items():
            for r in e['r']:
                out.setdefault(k, []).append((tuple(r[7]), tuple(r[8])))
    return out


def main():
    """usage: uk_osm_aerodromes.py <tiles dir> <out.js> [buildings.json ...]   (the optional files are Overpass json of building=* near the strips)"""
    tiles, out = sys.argv[1:3]
    bfiles = sys.argv[3:]
    here = os.path.dirname(os.path.abspath(__file__))
    chart = open(os.path.join(here, '..', 'data', 'uk-chart-data.js'), encoding='utf-8').read()
    D = json.loads(chart[chart.index('{'): chart.rstrip().rstrip(';').rindex('}') + 1])
    sp = os.path.join(here, '..', 'data', 'uk-airstrips.js')
    strips = load_js(sp, 'window.UK_AIRSTRIPS')['apt'] if os.path.exists(sp) else []
    els, stamp = read_elements(sorted(glob.glob(os.path.join(tiles, 't_*.json'))))
    feats = extract(els)
    base, _ = build(D['apt'], feats, stamp)                      # the 435 aerodromes alone: which of them have a layout
    no_layout = {key_of(a) for a in D['apt']} - set(base['ad'])
    skeys = {key_of(r) for r in strips}
    bels, bstamp = read_elements(bfiles) if bfiles else ([], '')
    seen = {e['type'][0] + str(e['id']) for e in els}
    bfeats = extract_buildings(bels, seen)
    data, stats = build(D['apt'] + strips, feats, stamp, strip_keys=skeys, bfeats=bfeats, runways=runway_lines(here), bldg_keys=skeys | no_layout)
    data['meta']['stripsAndNoLayout'] = {'strips': len(skeys), 'originalsWithoutLayout': len(no_layout), 'buildingFiles': len(bfiles), 'osmBuildingsTimestamp': bstamp}
    body = json.dumps(data, separators=(',', ':'))
    hdr = ('/* Aerodrome layouts for the route chart (generated by server/uk_osm_aerodromes.py; do not edit by hand). NOT FOR NAVIGATION.\n'
           ' * OpenStreetMap aeroway data: (c) OpenStreetMap contributors, ODbL. NOT OFFICIAL: always "Check with airfield".\n'
           ' * Coordinates are integers in 1e-5 degrees; a list is [lat, lon, dlat, dlon, ...] from the aerodrome origin "o" (see js/aerodromes.js). */\n')
    open(out, 'w', encoding='utf-8').write(hdr + 'window.UK_AERODROMES=' + body + ';\n')
    if os.environ.get('AERODROMES_REPORT'):   # which original aerodromes had no layout (used by fetch-osm-strip-buildings.py)
        json.dump({'baseline_keys': sorted(base['ad']), 'no_layout': sorted(no_layout)}, open(out + '.report.json', 'w'))
    print('elements', len(els), 'features', len(feats), 'building candidates', len(bfeats), 'aerodromes with data', len(data['ad']), 'bytes', os.path.getsize(out))
    print(stats)


if __name__ == '__main__':
    main()
