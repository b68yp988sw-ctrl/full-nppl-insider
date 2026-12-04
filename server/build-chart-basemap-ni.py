"""Northern Ireland base map vectors for the 1:500,000-style chart tab, from OpenStreetMap
(ODbL, (c) OpenStreetMap contributors; extract from download.openstreetmap.fr).
Same classes and encoding as build-chart-basemap.py; results are MERGED into an existing output dir.
Usage: build-chart-basemap-ni.py <ni.osm.pbf> <out dir>"""
import sys, os, json, math, collections
import osmium, shapely
from shapely import wkb, box
PBF, OUT = sys.argv[1], sys.argv[2]
M = 1 / 111000.0
F = osmium.geom.WKBFactory()
G = collections.defaultdict(list); NAMES = []
TOWN = {'residential', 'commercial', 'industrial', 'retail'}

class H(osmium.SimpleHandler):
    def area(self, a):
        t = a.tags
        k = None
        if t.get('landuse') in TOWN: k = 'town'
        elif t.get('natural') == 'wood' or t.get('landuse') == 'forest': k = 'wood'
        elif t.get('natural') == 'water' and t.get('water') not in ('river', 'stream', 'canal'): k = 'water'
        if not k: return
        try: G[k].append(wkb.loads(F.create_multipolygon(a), hex=True))
        except Exception: pass
    def way(self, w):
        t = w.tags; k = None
        hw = t.get('highway'); ww = t.get('waterway')
        if hw in ('motorway',): k = 'mway'
        elif hw in ('trunk', 'primary'): k = 'aroad'
        elif t.get('railway') == 'rail' and not t.get('service'): k = 'rail'
        elif ww in ('river', 'canal'): k = 'river'
        if not k: return
        try: G[k].append(wkb.loads(F.create_linestring(w), hex=True))
        except Exception: pass
    def node(self, n):
        p = n.tags.get('place')
        if p in ('city', 'town', 'village') and n.tags.get('name'):
            NAMES.append([[round(n.location.lon * 1e5), round(n.location.lat * 1e5)], {'city': 'City', 'town': 'Town', 'village': 'Village'}[p], n.tags['name']])

H().apply_file(PBF, locations=True, idx='flex_mem')
print({k: len(v) for k, v in G.items()}, len(NAMES), flush=True)

def parts(g):
    if g is None or g.is_empty: return []
    if g.geom_type in ('Polygon', 'LineString'): return [g]
    return [p for x in getattr(g, 'geoms', []) for p in parts(x)]
def enc_line(coords):
    out, px, py = [], 0, 0
    for x, y in coords:
        ix, iy = round(x * 1e5), round(y * 1e5)
        if out and ix == px and iy == py: continue
        out += [ix - px, iy - py]; px, py = ix, iy
    return out
def enc(g):
    if g.geom_type == 'Polygon':
        r = [enc_line(g.exterior.coords)] + [enc_line(i.coords) for i in g.interiors]
        r = [x for x in r if len(x) >= 6]
        return (r if len(r) > 1 else r[0]) if r else None
    e = enc_line(g.coords); return e if len(e) >= 4 else None
def ck(x, y): return (math.floor(x * 2) / 2, math.floor(y * 2) / 2)
L0 = collections.defaultdict(list); CELLS = collections.defaultdict(lambda: collections.defaultdict(list))
A = lambda m2: m2 * M * M / math.cos(math.radians(54.6))

# towns: OSM landuse is fragmented; merge into built-up blobs like the GB urban areas
if G['town']:
    u = shapely.unary_union([g.buffer(120 * M) for g in G['town']]).buffer(-100 * M)
    G['town'] = [p for p in parts(u) if p.area > A(60000)]
for name, gs in G.items():
    if name in ('town', 'wood', 'water'):
        amin0 = {'town': 1500000, 'wood': None, 'water': 3000000}[name]
        amin1 = {'town': 0, 'wood': 150000, 'water': 40000}[name]
        if name == 'wood': gs = parts(shapely.unary_union(gs))
        for g in gs:
            for level, tol, amin in ((0, 150, amin0), (1, 25, amin1)):
                if amin is None or g.area < A(amin): continue
                for p in parts(shapely.simplify(g, tol * M, preserve_topology=True)):
                    e = enc(p)
                    if not e: continue
                    if level == 0: L0[name].append([e])
                    else: c = p.representative_point(); CELLS[ck(c.x, c.y)][name].append([e])
    else:
        merged = shapely.line_merge(shapely.unary_union(gs))
        for level, tol in ((0, {'river': 200, 'mway': 150, 'aroad': 250, 'rail': 250}[name]), (1, 25)):
            s = shapely.simplify(merged, tol * M)
            for p in parts(s):
                if level == 0:
                    e = enc(p)
                    if e and (name != 'river' or p.length > 15000 * M): L0[name].append([e])
                    continue
                minx, miny, maxx, maxy = p.bounds
                cx = math.floor(minx * 2) / 2
                while cx < maxx:
                    cy = math.floor(miny * 2) / 2
                    while cy < maxy:
                        for r in parts(p.intersection(box(cx, cy, cx + .5, cy + .5))):
                            e = enc(r)
                            if e: CELLS[(cx, cy)][name].append([e])
                        cy += .5
                    cx += .5
for rec in NAMES:
    if rec[1] in ('City', 'Town'): L0['name'].append(rec)
    CELLS[ck(rec[0][0] / 1e5, rec[0][1] / 1e5)]['name'].append(rec)
# merge
l0p = os.path.join(OUT, 'l0.json'); l0 = json.load(open(l0p))
for k, v in L0.items(): l0.setdefault(k, []).extend(v)
json.dump(l0, open(l0p, 'w'), separators=(',', ':'))
cells = set(json.load(open(os.path.join(OUT, 'cells.json'))))
for (cx, cy), d in CELLS.items():
    key = f'{cx:.1f}_{cy:.1f}'; p = os.path.join(OUT, f'c_{key}.json')
    old = json.load(open(p)) if os.path.exists(p) else {}
    for k, v in d.items(): old.setdefault(k, []).extend(v)
    json.dump(old, open(p, 'w'), separators=(',', ':')); cells.add(key)
json.dump(sorted(cells), open(os.path.join(OUT, 'cells.json'), 'w'))
print('NI cells', len(CELLS), {k: len(v) for k, v in L0.items()})
