"""Base map vectors for the 1:500,000-style chart tab.
Great Britain: OS Open Zoomstack (Open Government Licence v3: contains OS data (c) Crown copyright and database
right). Northern Ireland: OpenStreetMap (ODbL), see build-chart-basemap-ni.py. Our own selection and styling;
nothing is taken from CAA chart imagery.
Output: <out>/l0.json (overview, zoom <= 8) and <out>/c_<lon>_<lat>.json (0.5 degree cells, zoom >= 9).
Coordinates: integer 1e-5 degrees, delta encoded per ring / line."""
import sqlite3, json, os, sys, math, collections
import numpy as np
import shapely
from shapely import wkb, box
from pyproj import Transformer
GPKG, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
T = Transformer.from_crs(27700, 4326, always_xy=True)
db = sqlite3.connect(GPKG)
M = 1 / 111000.0  # metres -> degrees (latitude); good enough for simplification tolerances

def geom(blob):
    env = (blob[3] >> 1) & 7
    g = wkb.loads(bytes(blob[8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]:]))
    return shapely.transform(g, lambda a: np.column_stack(T.transform(a[:, 0], a[:, 1])))

def parts(g):
    if g is None or g.is_empty: return []
    t = g.geom_type
    if t in ('Polygon', 'LineString'): return [g]
    if hasattr(g, 'geoms'): return [p for x in g.geoms for p in parts(x)]
    return []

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
    e = enc_line(g.coords)
    return e if len(e) >= 4 else None

L0 = collections.defaultdict(list)
CELLS = collections.defaultdict(lambda: collections.defaultdict(list))
def cellkey(lon, lat): return (math.floor(lon * 2) / 2, math.floor(lat * 2) / 2)

def load(sql, min_area=0):
    gs = []
    for (b,) in db.execute(sql):
        g = geom(b)
        if min_area and g.area < min_area * M * M / math.cos(math.radians(54)): continue
        gs.append(g)
    return gs

def lines(name, sql, tol0, tol1):
    gs = load(sql)
    merged = shapely.line_merge(shapely.unary_union(gs))
    for level, tol in ((0, tol0), (1, tol1)):
        if tol is None: continue
        s = shapely.simplify(merged, tol * M)
        if level == 0:
            for p in parts(s):
                e = enc(p)
                if e: L0[name].append([e])
        else:
            xs = parts(s)
            for p in xs:
                minx, miny, maxx, maxy = p.bounds
                for cx in np.arange(math.floor(minx * 2) / 2, maxx, 0.5):
                    for cy in np.arange(math.floor(miny * 2) / 2, maxy, 0.5):
                        q = p if (minx >= cx and maxx <= cx + .5 and miny >= cy and maxy <= cy + .5) else p.intersection(box(cx, cy, cx + .5, cy + .5))
                        for r in parts(q):
                            e = enc(r)
                            if e: CELLS[(cx, cy)][name].append([e])
    print(name, 'done', len(gs), flush=True)

def polys(name, sql, tol0, tol1, area0, area1):
    gs = load(sql, min(area0 or 1e18, area1 or 1e18))
    for level, tol, amin in ((0, tol0, area0), (1, tol1, area1)):
        if tol is None: continue
        for g in gs:
            if g.area < amin * M * M / math.cos(math.radians(54)): continue
            s = shapely.simplify(g, tol * M, preserve_topology=True)
            for p in parts(s):
                e = enc(p)
                if not e: continue
                if level == 0: L0[name].append([e])
                else:
                    c = p.representative_point(); CELLS[cellkey(c.x, c.y)][name].append([e])
    print(name, 'done', len(gs), flush=True)

polys('town', "select geom from urban_areas", 150, 25, 1500000, 0)
polys('wood', "select geom from woodland where type in ('National','Regional')", None, 30, 0, 150000)
polys('water', "select geom from surfacewater where type in ('National','Regional')", 150, 25, 3000000, 40000)
lines('river', "select geom from waterlines where type='National'", 200, None)
lines('river', "select geom from waterlines where type in ('National','Regional','District')", None, 30)
lines('mway', "select geom from roads_national where type='Motorway'", 150, 20)
lines('aroad', "select geom from roads_national where type='Primary'", 250, 25)
lines('aroad2', "select geom from roads_regional where type='A Road'", None, 30)
lines('rail', "select geom from rail where type in ('Multi Track','Single Track')", 250, 25)
for (b, t, n) in db.execute("select geom, type, name1 from names where type in ('Capital','City','Town','Village')"):
    g = geom(b); rec = [[round(g.x * 1e5), round(g.y * 1e5)], t, n]
    if t in ('Capital', 'City', 'Town'): L0['name'].append(rec)
    CELLS[cellkey(g.x, g.y)]['name'].append(rec)
json.dump(L0, open(os.path.join(OUT, 'l0.json'), 'w'), separators=(',', ':'))
for (cx, cy), d in CELLS.items():
    json.dump(d, open(os.path.join(OUT, f'c_{cx:.1f}_{cy:.1f}.json'), 'w'), separators=(',', ':'))
json.dump(sorted(f'{cx:.1f}_{cy:.1f}' for cx, cy in CELLS), open(os.path.join(OUT, 'cells.json'), 'w'))
print('cells', len(CELLS))
