#!/usr/bin/env python3
"""Fetches OpenStreetMap building=* ways and relations around the OpenStreetMap-only strips (data/uk-airstrips.js) and around the
original aerodromes that had no layout, for server/uk_osm_aerodromes.py (v67).

  AERODROMES_REPORT=1 python3 server/uk_osm_aerodromes.py <tiles> <layout.js>   (first, with no building files; writes layout.js.report.json)
  python3 server/fetch-osm-strip-buildings.py <layout.js> <out dir>

One Overpass query per ~60 sites; each site is a circle around its point whose radius reaches 150 m beyond its farthest runway end
and 20 m beyond its farthest boundary vertex (at least 300 m, at most 2,500 m). (c) OpenStreetMap contributors, ODbL."""
import sys, os, json, math, time, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uk_osm_aerodromes as U

layout, outdir = sys.argv[1:3]
here = os.path.dirname(os.path.abspath(__file__))
os.makedirs(outdir, exist_ok=True)
chart = open(os.path.join(here, '..', 'data', 'uk-chart-data.js'), encoding='utf-8').read()
D = json.loads(chart[chart.index('{'): chart.rstrip().rstrip(';').rindex('}') + 1])
strips = U.load_js(os.path.join(here, '..', 'data', 'uk-airstrips.js'), 'window.UK_AIRSTRIPS')['apt']
rep = json.load(open(layout + '.report.json'))
L = U.load_js(layout, 'window.UK_AERODROMES')['ad']
rw = U.runway_lines(here)
want = {U.key_of(r) for r in strips} | set(rep['no_layout'])
sites = []
for a in D['apt'] + strips:
    k = U.key_of(a)
    if k not in want or a[4] in ('heli', 'heli_mil'): continue
    p = (a[2], a[3]); R = 300.0
    for e1, e2 in rw.get(k, []):
        R = max(R, U.dist_m(p, e1) + 150, U.dist_m(p, e2) + 150)
    e = L.get(k)
    if e:
        la, lo = e['o']
        for fl in e.get('b', []):
            x, y = la, lo
            for i in range(0, len(fl), 2):
                x += fl[i]; y += fl[i + 1]
                R = max(R, U.dist_m(p, (x / 1e5, y / 1e5)) + 20)
    sites.append((k, p, min(R, 2500)))
print('sites', len(sites))
Qs = []
for i in range(0, len(sites), 60):
    ch = sites[i:i + 60]
    body = ''.join('way["building"](around:%d,%.5f,%.5f);rel["building"](around:%d,%.5f,%.5f);' % (R, p[0], p[1], R, p[0], p[1]) for k, p, R in ch)
    Qs.append('[out:json][timeout:250];(' + body + ');out geom tags;')
for n, q in enumerate(Qs):
    fn = os.path.join(outdir, 'b_%02d.json' % n)
    if os.path.exists(fn) and os.path.getsize(fn) > 100: continue
    ok = False
    for tr in range(4):
        for u in ('https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter'):
            r = subprocess.run(['curl', '-s', '-m', '280', '-A', 'nppl-insider-chart-build/1.0', '-o', fn, '--data-urlencode', 'data=' + q, u])
            try:
                d = json.load(open(fn)); ok = 'elements' in d
            except Exception: ok = False
            if ok: print(n, len(d['elements']), u, d.get('osm3s', {}).get('timestamp_osm_base')); break
        if ok: break
        time.sleep(10 * (tr + 1))
    if not ok: print('FAILED chunk', n); sys.exit(1)
