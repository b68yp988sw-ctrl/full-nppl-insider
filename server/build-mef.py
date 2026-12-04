#!/usr/bin/env python3
"""Build data/chart-obstacles.js and data/chart-mef.js (Maximum Elevation Figures, 30' x 30' quadrangles).

Sources (all open / official):
  * Obstacles: NATS AIS 'VFR Obstacles' dataset (the obstacles charted on the CAA VFR charts) plus the
    UK ICAO Obstacle Dataset Area 1 (UK AIP ENR 5.4), both effective 26 NOV 2026 (AIRAC 2612... see NOTES).
  * Terrain: OS Terrain 50 ASCII grid (GB, bare-earth DTM, 50 m, OGL) and Copernicus GLO-30 DSM (Northern Ireland,
    Isle of Man, Channel Islands).
  * Ireland outline (to leave out quadrangles that include land outside UK data coverage): geoBoundaries (CC BY 4.0).

MEF rule. The CAA 1:500,000 legend says only: "Each MEF is based on information available concerning the highest known
feature in each quadrangle, including terrain and obstacles and allowing for unknown features" (no numbers published).
We use the FAA/NGA structure (FAA Aeronautical Chart Users' Guide):
   terrain-highest  : highest terrain + UNKNOWN allowance + vertical-error, rounded UP to the next 100 ft
   obstacle-highest : obstacle top AMSL + vertical-error, rounded UP to the next 100 ft
   MEF = the larger of the two (exact multiples of 100 are not rounded up).
Constants calibrated on the MEFs printed on the CAA 1:500,000 paper chart (ref1, see v4/NOTES.md):
   OS Terrain 50 (DTM)      : unknown 300 ft + error 100 ft  (ref1 admits 327..411 ft in total)
   Copernicus GLO-30 (DSM)  : unknown 300 ft + error   0 ft  (DSM already includes trees/buildings; ref1 admits 267..345)
   obstacles                : error 100 ft                   (ref1 admits 0..209)
Usage: python3 server/build-mef.py <obs dir> <dem dir> <out data dir>
"""
import sys, glob, json, math, re, zipfile
import numpy as np

OBS, DEM, OUT = sys.argv[1:4]
FT = 0.3048
RULE = dict(dtm_allow=300, dtm_err=100, dsm_allow=300, dsm_err=0, obs_err=100)

def ceil100(ft): return int(math.ceil(ft / 100.0 - 1e-9) * 100)

def mef_value(terr_ft, obs_ft, dsm=False, rule=RULE):
    """MEF in ft from the highest terrain (ft AMSL) and highest obstacle top (ft AMSL) in a quadrangle."""
    t = None if terr_ft is None else terr_ft + (rule['dsm_allow'] + rule['dsm_err'] if dsm else rule['dtm_allow'] + rule['dtm_err'])
    o = None if obs_ft is None else obs_ft + rule['obs_err']
    v = max(x for x in (t, o) if x is not None)
    return ceil100(v), ('obstacle' if (o is not None and (t is None or o > t)) else 'terrain')

def load_obstacles():
    import pandas as pd
    def pos(s):
        m = re.match(r'(\d\d)(\d\d)(\d\d\.?\d*)([NS])\s+(\d\d\d)(\d\d)(\d\d\.?\d*)([EW])', str(s).replace('\r', ' ').replace('\n', ' '))
        la = int(m[1]) + int(m[2]) / 60 + float(m[3]) / 3600; lo = int(m[5]) + int(m[6]) / 60 + float(m[7]) / 3600
        return (la if m[4] == 'N' else -la), (lo if m[8] == 'E' else -lo)
    def ft(s):
        m = re.match(r'\s*(-?\d+)\s*FT', str(s)); return int(m[1]) if m else None
    out = {}
    v = pd.read_excel(glob.glob(OBS + '/VFR_Obstacles_*.xls')[0], sheet_name='All', header=0)
    for _, r in v.iterrows():
        la, lo = pos(r['Obstacle Position']); t = str(r['Obstacle Type']).replace('\r', '').split('\n')
        on500 = any(r[k] == 'Yes' for k in ('Southern', 'Northern', 'Scotland'))
        out[r['Designation/Identification'].split()[-1]] = dict(la=la, lo=lo, amsl=ft(r['Elevation AMSL']), agl=ft(r['Height AGL']),
            lit=str(r['Obstacle Lighting']) == 'Yes', multi=(len(t) > 1 and t[1].strip() == 'Multi'), on500=on500, src='VFR')
    a = pd.read_excel(glob.glob(OBS + '/EG_OBS_DS_AREA1_FULL_*.xls')[0], sheet_name='All', header=0)
    for _, r in a.iterrows():
        k = str(r['Designation/Identification']).split()[-1]
        if k in out: continue
        la, lo = pos(r['Obstacle Position']); t = str(r['Obstacle Type']).replace('\r', '').split('\n')
        out[k] = dict(la=la, lo=lo, amsl=ft(r['Elevation']), agl=ft(r['Height']), lit=str(r['Obstacle Lighting']) == 'Yes',
            multi=(len(t) > 1 and t[1].strip() == 'Multi'), on500=True, src='ENR5.4')
    return out

def qkey(la, lo): return (math.floor(la * 2) / 2, math.floor(lo * 2) / 2)

def terrain_os50():
    from pyproj import Transformer
    T = Transformer.from_crs(27700, 4326, always_xy=True); Q = {}
    for z in sorted(glob.glob(DEM + '/os50/data/*/*.zip')):
        zf = zipfile.ZipFile(z)
        for n in zf.namelist():
            if not n.endswith('.asc'): continue
            L = zf.read(n).decode().splitlines(); hd = {}; i = 0
            while L[i].split()[0].isalpha(): a = L[i].split(); hd[a[0].lower()] = float(a[1]); i += 1
            A = np.array([list(map(float, l.split())) for l in L[i:]]); nr, nc = A.shape; cs = hd['cellsize']
            xs = hd['xllcorner'] + (np.arange(nc) + .5) * cs; ys = hd['yllcorner'] + (nr - np.arange(nr) - .5) * cs
            X, Y = np.meshgrid(xs, ys); lo, la = T.transform(X.ravel(), Y.ravel()); h = A.ravel()
            land = h > 0
            if not land.any(): continue
            lo, la, h = lo[land], la[land], h[land]
            key = np.floor(la * 2).astype(int) * 1000 + np.floor(lo * 2).astype(int) + 500
            order = np.lexsort((-h, key)); ks = key[order]; first = np.r_[True, ks[1:] != ks[:-1]]
            for idx in order[first]:
                k = qkey(la[idx], lo[idx])
                if k not in Q or h[idx] > Q[k][0]: Q[k] = [float(h[idx]), float(la[idx]), float(lo[idx])]
    return Q

def terrain_glo(keep):
    import tifffile; Q = {}
    for f in glob.glob(DEM + '/glo30/*.tif'):
        m = re.search(r'_([NS])(\d+)_00_([EW])(\d+)_00_', f)
        la0 = int(m[2]) * (1 if m[1] == 'N' else -1); lo0 = int(m[4]) * (1 if m[3] == 'E' else -1)
        A = tifffile.imread(f).astype(float); nr, nc = A.shape
        for a in range(2):
            for b in range(2):
                k = (la0 + 0.5 * (1 - a), lo0 + 0.5 * b)  # row 0 is the north edge
                if k not in keep: continue
                sub = A[a * nr // 2:(a + 1) * nr // 2, b * nc // 2:(b + 1) * nc // 2]
                if not (sub > 0).any(): continue
                r, c = np.unravel_index(np.argmax(sub), sub.shape)
                Q[k] = [float(sub[r, c]), la0 + 1 - (a * nr // 2 + r + .5) / nr, lo0 + (b * nc // 2 + c + .5) / nc]
    return Q

def place_spots(rows):
    """Where each figure sits in its square: the clearest candidate spot (inner 60%) away from aerodromes, beacons, VRPs,
    town names, obstacles and the edges of zones/control areas, as the paper chart puts MEFs in clear space."""
    import subprocess
    U = json.loads(subprocess.check_output(['node', '-e', "global.window={};require('./data/uk-chart-data.js');process.stdout.write(JSON.stringify(window.UK_CHART))"], cwd=OUT + '/..'))
    pts = []  # lat, lon, weight (bigger = keep further away)
    for a in U['apt']: pts.append((a[2], a[3], 1.0))
    for n in U['nav']: pts.append((n[2], n[3], 1.3))
    for v in U['vrp']: pts.append((v[1], v[2], 0.5))
    for f in glob.glob(OUT + '/chart-base/c_*.json'):
        for n in json.load(open(f)).get('name', []):
            w = {'Capital': 1.6, 'City': 1.4, 'Town': 1.0, 'Village': 0.35}.get(n[1])
            if w: pts.append((n[0][1] / 1e5, n[0][0] / 1e5, w))
    for a in U['asp']:
        if a['k'] not in ('CTR', 'CTA', 'TMA', 'ATZ', 'MATZ', 'D', 'R', 'P'): continue
        g = a.get('g') or []
        if not g or not isinstance(g[0], (int, float)): continue
        for i in range(0, len(g) - 2, 2):
            la1, lo1, la2, lo2 = g[i], g[i + 1], g[i + 2], g[i + 3]
            n = max(1, int(max(abs(la2 - la1), abs(lo2 - lo1)) / 0.01))
            for t in range(n): pts.append((la1 + (la2 - la1) * t / n, lo1 + (lo2 - lo1) * t / n, 0.45))
    P = np.array(pts)
    for r in rows:
        la0, lo0 = r[0], r[1]
        m = (P[:, 0] > la0 - 0.1) & (P[:, 0] < la0 + 0.6) & (P[:, 1] > lo0 - 0.15) & (P[:, 1] < lo0 + 0.65); Q = P[m]
        k = math.cos(math.radians(la0 + 0.25)); best = None
        for i in range(7):
            for j in range(7):
                la = la0 + 0.12 + 0.26 * i / 6; lo = lo0 + 0.12 + 0.26 * j / 6
                d = 1.0 if not len(Q) else float(np.min(np.hypot(Q[:, 0] - la, (Q[:, 1] - lo) * k) / Q[:, 2]))
                sc = min(d, 0.1) - 0.04 * math.hypot(la - la0 - 0.25, (lo - lo0 - 0.25) * k)
                if best is None or sc > best[0]: best = (sc, la, lo)
        r += [round(best[1], 4), round(best[2], 4)]

def main():
    from shapely.geometry import shape, box
    from shapely.ops import unary_union
    obs = load_obstacles()
    irl = unary_union([shape(f['geometry']) for f in json.load(open(DEM + '/IRL1.geojson'))['features']])
    gbr = {f['properties']['shapeName']: shape(f['geometry']) for f in json.load(open(DEM + '/GBR1.geojson'))['features']}
    ni = gbr['Northern Ireland']
    IOM = box(-4.85, 54.03, -4.29, 54.43); CI = box(-2.75, 49.15, -2.0, 49.75)
    osq = terrain_os50()
    quads = {}
    for i in range(int(49 * 2), int(61 * 2)):
        for j in range(int(-9 * 2), int(2 * 2)):
            la0, lo0 = i / 2, j / 2; bx = box(lo0, la0, lo0 + .5, la0 + .5)
            quads[(la0, lo0)] = dict(bx=bx, roi=bx.intersects(irl), glo=bx.intersects(ni) or bx.intersects(IOM) or bx.intersects(CI))
    gq = terrain_glo({k for k, q in quads.items() if q['glo']})
    omax = {}
    for o in obs.values():
        k = qkey(o['la'], o['lo'])
        if o['amsl'] is not None and (k not in omax or o['amsl'] > omax[k]['amsl']): omax[k] = o
    rows = []; skipped = []
    for k, q in sorted(quads.items()):
        t_os = osq.get(k); t_g = gq.get(k); o = omax.get(k)
        if not t_os and not t_g: continue          # no land: no MEF (as on the chart over open sea)
        if q['roi']: skipped.append([k[0], k[1], 'includes land in Ireland (no UK obstacle data there)']); continue
        cand = []
        if t_os: cand.append(mef_value(t_os[0] / FT, o['amsl'] if o else None, False) + (t_os, 'OS Terrain 50'))
        if t_g: cand.append(mef_value(t_g[0] / FT, o['amsl'] if o else None, True) + (t_g, 'Copernicus GLO-30 DSM'))
        best = max(cand, key=lambda c: c[0]); mef, why, tt, src = best
        rows.append([k[0], k[1], mef, why, round(tt[0] / FT), round(tt[1], 4), round(tt[2], 4), src,
                     (o['amsl'] if o else None), (round(o['la'], 4) if o else None), (round(o['lo'], 4) if o else None)])
    place_spots(rows)
    hdr = '/* GENERATED by server/build-mef.py: do not edit. */\n'
    meta = dict(rule=RULE, note='MEF = max(highest terrain + allowance + error, highest obstacle + error), rounded up to the next 100 ft. '
                'Allowances calibrated against the CAA 1:500,000 chart (see v4 NOTES). Not a safety altitude.',
                cols=['lat0', 'lon0', 'mef', 'by', 'terrFt', 'terrLat', 'terrLon', 'terrSrc', 'obsFt', 'obsLat', 'obsLon', 'labelLat', 'labelLon'],
                obstacles='NATS AIS VFR Obstacles + UK ICAO Obstacle Dataset Area 1 (ENR 5.4), effective 26 NOV 2026',
                terrain='OS Terrain 50 (GB, OGL, Crown copyright) / Copernicus GLO-30 DSM (NI, Isle of Man, Channel Islands)')
    open(OUT + '/chart-mef.js', 'w').write(hdr + 'window.CHART_MEF = ' + json.dumps(dict(meta=meta, q=rows, skipped=skipped), separators=(',', ':')) + ';\n')
    ol = [[round(o['la'], 5), round(o['lo'], 5), o['amsl'], o['agl'] if o['agl'] is not None else -1, (1 if o['lit'] else 0) | (2 if o['multi'] else 0)]
          for o in obs.values() if o['on500'] and o['amsl'] is not None]
    ol.sort(key=lambda r: -r[2])
    open(OUT + '/chart-obstacles.js', 'w').write(hdr + 'window.CHART_OBS = ' + json.dumps(dict(
        meta=dict(src='NATS AIS VFR Obstacles dataset + UK ICAO Obstacle Dataset Area 1 (UK AIP ENR 5.4), effective 26 NOV 2026',
                  cols=['lat', 'lon', 'amslFt', 'aglFt', 'flags(1=lit,2=multiple)']), list=ol), separators=(',', ':')) + ';\n')
    print('quads', len(rows), 'skipped', len(skipped), 'obstacles', len(ol))

if __name__ == '__main__':
    main()
