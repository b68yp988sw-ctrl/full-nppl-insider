#!/usr/bin/env python3
"""Build data/uk-chart-data.js for the UK route chart (v52, 4 Dec 2026).

Sources (downloaded into SRC first, see README in this script's docstring):
  * openAIP daily exports (https://www.openaip.net), licence CC BY-NC 4.0:
      https://storage.openaip.net/openaip-system-exports/gb_asp.geojson   (airspace)
      https://storage.openaip.net/openaip-system-exports/gb_apt.geojson   (aerodromes)
      https://storage.openaip.net/openaip-system-exports/gb_nav.geojson   (navaids)
      https://storage.openaip.net/openaip-system-exports/gb_rpp.geojson   (visual reporting points)
  * ASSelect UK airspace data by Alan Sparrow (https://github.com/ahsparrow/airspace), CC0 /
    public-domain dedication, originally sourced from the UK AIP:
      service.yaml  (callsigns and frequencies per airspace)
      obstacle.yaml (UK AIP ENR 5.4 obstacles)
Usage: python3 server/build-uk-chart-data.py <src-dir>
"""
import json
import glob
import sys
import re
import os, sys, re, datetime
import yaml

SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = 'data/uk-chart-data.js'

# openAIP enums (openAIP core API schema)
ASP_TYPE = {0: 'OTHER', 1: 'R', 2: 'D', 3: 'P', 4: 'CTR', 5: 'TMZ', 6: 'RMZ', 7: 'TMA', 13: 'ATZ', 14: 'MATZ',
            18: 'W', 26: 'CTA', 28: 'SPORT', 32: 'LFZ'}
ICAO_CLASS = {0: 'A', 1: 'B', 2: 'C', 3: 'D', 4: 'E', 5: 'F', 6: 'G', 8: ''}
APT_TYPE = {0: 'apt', 1: 'glider', 2: 'civil', 3: 'intl', 4: 'heli_mil', 5: 'mil', 6: 'ul', 7: 'heli', 8: 'closed',
            9: 'ifr', 10: 'water', 11: 'strip', 12: 'agri', 13: 'alti'}
NAV_TYPE = {0: 'DME', 1: 'TACAN', 2: 'NDB', 3: 'VOR', 4: 'VOR-DME', 5: 'VORTAC', 6: 'DVOR', 7: 'DVOR-DME', 8: 'DVORTAC'}


def limit(l):
    """-> [value, ref] with ref 'SFC' | 'ALT' (ft AMSL) | 'AGL' | 'FL'. Metres converted to feet."""
    v, unit, ref = l.get('value', 0), l.get('unit', 1), l.get('referenceDatum', 0)
    if unit == 6:
        return [int(v), 'FL']
    ft = v if unit == 1 else round(v * 3.28084)
    if ref == 0:
        return [0, 'SFC'] if ft == 0 else [int(ft), 'AGL']
    if ref == 2:
        return [int(round(ft / 100)), 'FL']
    return [int(ft), 'ALT']


def simplify(pts, tol):
    if len(pts) < 5:
        return pts
    def dp(a, b):
        if b <= a + 1:
            return [a]
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        L = (dx * dx + dy * dy) ** .5 or 1e-12
        best, bi = -1, -1
        for i in range(a + 1, b):
            x, y = pts[i]
            d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / L
            if d > best:
                best, bi = d, i
        if best > tol:
            return dp(a, bi) + dp(bi, b)
        return [a]
    idx = dp(0, len(pts) - 1) + [len(pts) - 1]
    return [pts[i] for i in idx]


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


svc = yaml.safe_load(open(f'{SRC}/as_service.yaml'))['service']
SVC = {}
for s in svc:
    for c in s.get('controls', []):
        SVC.setdefault(c, {'cs': s['callsign'].title(), 'f': '%.3f' % float(s['frequency'])})


def find_svc(name, kind):
    base = slug(name)
    suffix = {'ATZ': 'atz', 'MATZ': 'matz', 'CTR': 'ctr', 'CTA': 'cta', 'TMA': 'tma', 'RMZ': 'rmz', 'TMZ': 'tmz'}.get(kind)
    cands = []
    if suffix:
        if base.endswith(suffix) or ('-' + suffix + '-') in base:
            cands.append(base)
            cands.append(re.sub(r'-\d+$', '', base))
        else:
            cands.append(base + '-' + suffix)
    cands.append(base)
    for c in cands:
        if c in SVC:
            return SVC[c]
    return None


asp = []
_feats = []
for _c in ('gb', 'je', 'gg', 'im'):  # Channel Islands and Isle of Man are separate openAIP exports
    _fn = f'{SRC}/{_c}_asp.geojson'
    if os.path.exists(_fn):
        _feats += json.load(open(_fn))['features']
for f in _feats:
    p = f['properties']
    kind = ASP_TYPE.get(p['type'])
    if kind == 'OTHER' and re.search(r'\bCTA\b', p['name']) and p.get('icaoClass') in (0, 1, 2, 3, 4):
        kind = 'CTA'  # openAIP types the Isle of Man CTAs as "other"; name and class say control area
    if not kind:
        continue
    ring = f['geometry']['coordinates'][0]
    pts = [(round(x, 5), round(y, 5)) for x, y in ring]
    if len(pts) > 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    h = len(pts) // 2
    ring = simplify(pts[:h + 1], 0.00003)[:-1] + simplify(pts[h:] + [pts[0]], 0.00003)[:-1] if len(pts) >= 8 else pts
    flat = []
    for x, y in ring:
        flat += [round(y, 5), round(x, 5)]
    o = {'n': p['name'].strip(), 'k': kind, 'c': ICAO_CLASS.get(p.get('icaoClass'), ''),
         'lo': limit(p['lowerLimit']), 'hi': limit(p['upperLimit']), 'g': flat}
    s = find_svc(o['n'], kind) if kind in ('ATZ', 'MATZ', 'CTR', 'CTA', 'TMA', 'RMZ', 'TMZ') else None
    if s:
        o['s'] = [s['cs'], s['f'], 'AIP']
    else:
        fr = [q for q in (p.get('frequencies') or []) if isinstance(q.get('value'), str) and q.get('name')]
        if fr:
            q = next((q for q in fr if q.get('primary')), fr[0])
            o['s'] = [q['name'].title(), q['value'], 'openAIP']
    if p.get('byNotam'):
        o['bn'] = 1
    asp.append(o)

# ---- Aerodrome Traffic Zones straight from the UK AIP (AD 2.17 / ENR 2.2) ----
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uk_aip_atz
AIP_DIR = os.path.join(SRC, 'aip')
ATZ_REPORT = {'replaced': [], 'added': [], 'kept_openaip': []}
if os.path.isdir(AIP_DIR):
    aip_atz = uk_aip_atz.read_atzs(AIP_DIR)
    def _cent(pts): return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
    oa_atz = [a for a in asp if a['k'] == 'ATZ']
    used = set()
    new = []
    for z in aip_atz:
        c = _cent(z['pts'])
        best = None
        for k, a in enumerate(oa_atz):
            r = [(a['g'][i], a['g'][i + 1]) for i in range(0, len(a['g']), 2)]
            c2 = _cent(r)
            if abs(c2[0] - c[0]) > 0.1 or abs(c2[1] - c[1]) > 0.15:
                continue
            d = uk_aip_atz.max_dev_m(z['pts'][::3], r)
            if d < 1500 and (best is None or d < best[0]):
                best = (d, k)
        flat = []
        for la, lo in z['pts']:
            flat += [round(la, 5), round(lo, 5)]
        o = {'n': z['name'], 'k': 'ATZ', 'c': 'G', 'lo': [0, 'SFC'], 'hi': [z['upper_ft'], 'ALT'], 'g': flat, 'src': z['src']}
        if z['icao']:
            o['ad'] = z['icao']
        svc = None
        for nm in [z['name']] + [x.strip() + ' ATZ' for x in re.sub(r'\s*ATZ$', '', z['name']).split('/')]:
            svc = find_svc(nm, 'ATZ')
            if svc:
                break
        if best is not None:
            old = oa_atz[best[1]]
            used.add(best[1])
            ATZ_REPORT['replaced'].append([z['name'], round(best[0]), old['hi'][0]])
            if not svc and old.get('s'):
                o['s'] = old['s']
        else:
            ATZ_REPORT['added'].append(z['name'])
        if svc:
            o['s'] = [svc['cs'], svc['f'], 'AIP']
        new.append(o)
    keep = []
    for k, a in enumerate(oa_atz):
        if k in used:
            continue
        r = [(a['g'][i], a['g'][i + 1]) for i in range(0, len(a['g']), 2)]
        c = _cent(r)
        # an openAIP ATZ on top of an AIP one (for example a duplicate with a different shape) is dropped
        if any(abs(_cent([(n['g'][i], n['g'][i + 1]) for i in range(0, len(n['g']), 2)])[0] - c[0]) < 0.05 and
               abs(_cent([(n['g'][i], n['g'][i + 1]) for i in range(0, len(n['g']), 2)])[1] - c[1]) < 0.08 for n in new):
            continue
        a['src'] = 'openAIP (not in the UK AIP pages checked: check with the aerodrome)'
        ATZ_REPORT['kept_openaip'].append(a['n'])
        keep.append(a)
    asp = [a for a in asp if a['k'] != 'ATZ'] + new + keep
    print('ATZ from UK AIP:', len(new), 'replaced', len(ATZ_REPORT['replaced']), 'added', len(ATZ_REPORT['added']), 'kept openAIP', ATZ_REPORT['kept_openaip'])

# ---- control zone (CTR) boundaries straight from the UK AIP AD 2.17 (arcs built on the WGS84 ellipsoid); the
#      openAIP shape is only replaced when the two agree to within 1.5 km, so a parsing slip can never move a zone ----
CTR_REPORT = []
if os.path.isdir(AIP_DIR):
    for z in uk_aip_atz.read_ctrs(AIP_DIR):
        cands = [a for a in asp if a['k'] == 'CTR' and (a['n'] == z['name'] or a['n'] == 'LONDON ' + z['name'] or a['n'].replace('LONDON ', '') == z['name'])]
        best = None
        for a in cands:
            r = [(a['g'][i], a['g'][i + 1]) for i in range(0, len(a['g']), 2)]
            d = uk_aip_atz.max_dev_m(z['pts'], r)
            if best is None or d < best[0]:
                best = (d, a)
        if best and best[0] < 1500:
            flat = []
            for la, lo in z['pts']:
                flat += [round(la, 5), round(lo, 5)]
            best[1]['g'] = flat
            best[1]['src'] = z['src'] + ' (vertical limits and class: openAIP, checked against the AIP)'
            CTR_REPORT.append([z['name'], round(best[0])])
        else:
            CTR_REPORT.append([z['name'], None if not best else round(best[0]), 'kept openAIP'])
    print('CTR boundaries from UK AIP:', len([r for r in CTR_REPORT if len(r) == 2]), 'not replaced:', [r for r in CTR_REPORT if len(r) == 3])

# ---- callsigns for control zones and areas with no ASSelect service: UK AIP AD 2.17 (callsign only; the
#      frequency is left blank, because AD 2.18 lists several and picking one would be a guess) ----
if os.path.isdir(AIP_DIR):
    CS = {}
    for fn in glob.glob(os.path.join(AIP_DIR, 'EG*.txt')):
        t = open(fn).read()
        for m in re.finditer(r"([A-Z][A-Z/' \-]{2,40}? (?:CTR|CTA)(?: \d+)?) TAIRSPACE;TXT_NAME;\d+", t):
            blk = t[m.end():m.end() + 40000]
            j = blk.find('Upper limit')
            if j < 0:
                continue
            c = re.search(r'([A-Z][A-Z ]{2,40}?) TCALLSIGN_DETAIL;TXT_CALL_SIGN', blk[j:j + 1500])
            if c:
                CS[m.group(1).strip()] = c.group(1).strip()
    n_cs = 0
    for a in asp:
        if a['k'] in ('CTR', 'CTA') and not a.get('s'):
            cs = CS.get(a['n']) or CS.get(re.sub(r'^LONDON ', '', a['n']))
            if cs:
                a['s'] = [cs.title(), '', 'AIP']
                n_cs += 1
    print('CTR/CTA callsigns from AIP AD 2.17:', n_cs)

apt = []
for f in json.load(open(f'{SRC}/gb_apt.geojson'))['features']:
    p = f['properties']
    t = APT_TYPE.get(p.get('type'), 'apt')
    if t in ('closed', 'water', 'agri'):
        continue
    lon, lat = f['geometry']['coordinates']
    rw = p.get('runways') or []
    hdg = rw[0].get('trueHeading') if rw else None
    el = p.get('elevation') or {}
    elev = round(el.get('value', 0) * 3.28084) if el.get('unit', 0) == 0 else el.get('value', 0)
    apt.append([p.get('icaoCode') or '', p['name'].strip().title(), round(lat, 5), round(lon, 5), t, hdg, elev,
                1 if p.get('ppr') else 0])

nav = []
for f in json.load(open(f'{SRC}/gb_nav.geojson'))['features']:
    p = f['properties']
    lon, lat = f['geometry']['coordinates']
    nav.append([p.get('identifier', ''), p['name'].title(), round(lat, 5), round(lon, 5), NAV_TYPE.get(p.get('type'), ''),
                (p.get('frequency') or {}).get('value', '')])

vrp = []
for f in json.load(open(f'{SRC}/gb_rpp.geojson'))['features']:
    p = f['properties']
    lon, lat = f['geometry']['coordinates']
    vrp.append([p['name'].strip().title(), round(lat, 5), round(lon, 5)])


def coord(s):
    m = re.match(r'(\d{2})(\d{2})(\d{2})([NS])\s+(\d{3})(\d{2})(\d{2})([EW])', s)
    la = int(m[1]) + int(m[2]) / 60 + int(m[3]) / 3600
    lo = int(m[5]) + int(m[6]) / 60 + int(m[7]) / 3600
    return round(-la if m[4] == 'S' else la, 5), round(-lo if m[8] == 'W' else lo, 5)


obs = []
for o in yaml.safe_load(open(f'{SRC}/as_obstacle.yaml'))['obstacle']:
    la, lo = coord(o['position'])
    obs.append([o['name'].title(), la, lo, int(str(o['elevation']).split()[0])])

def airac_effective(day):
    """Effective date of the AIRAC cycle in force on `day` (28-day cycles; AIRAC 2601 = 22 Jan 2026)."""
    ref = datetime.date(2026, 1, 22)
    n = (day - ref).days // 28
    eff = ref + datetime.timedelta(days=28 * n)
    num_in_year = (eff - datetime.date(eff.year, 1, 1)).days // 28 + 1
    return eff, '%02d%02d' % (eff.year % 100, num_in_year)


_asp_raw = json.load(open(f'{SRC}/gb_asp.geojson'))['features']
_edits = sorted(f['properties'].get('updatedAt', '') for f in _asp_raw)
_eff, _cyc = airac_effective(datetime.date.today())
meta = {
    'built': datetime.date.today().isoformat(),
    'openaipExport': datetime.date.fromtimestamp(os.path.getmtime(f'{SRC}/gb_asp.geojson')).isoformat(),
    'openaipLastEdit': _edits[-1][:10] if _edits else '',
    'airacEffective': _eff.isoformat(),
    'airacCycle': _cyc,
    'atzSource': 'Aerodrome Traffic Zones (ATZs): UK AIP AIRAC ' + _cyc + ' AD 2.17 and ENR 2.2 (' + str(len([a for a in asp if a.get('src', '').startswith('UK AIP')])) + ' zones)',
    'sources': [
        'Airspace, aerodromes, navigation aids and visual reporting points: openAIP (https://www.openaip.net), CC BY-NC 4.0, daily export of ' + datetime.date.today().isoformat() + '. Boundaries kept to within about 3 m of the openAIP shapes (only straight-line points removed).',
        'Unit callsigns and frequencies marked AIP and obstacles: ASSelect UK airspace data by Alan Sparrow (CC0), originally sourced from the UK Aeronautical Information Publication (AIP).'
    ]
}
js = ('/* UK route chart data (generated by server/build-uk-chart-data.py; do not edit by hand). NOT FOR NAVIGATION.\n'
      ' * openAIP data (https://www.openaip.net) is licensed CC BY-NC 4.0; ASSelect data (Alan Sparrow) is CC0, from the UK AIP. */\n'
      'window.UK_CHART=' + json.dumps({'meta': meta, 'asp': asp, 'apt': apt, 'nav': nav, 'vrp': vrp, 'obs': obs},
                                     separators=(',', ':')) + ';\n')
open(OUT, 'w').write(js)
print('asp', len(asp), 'with svc', sum(1 for a in asp if 's' in a), 'apt', len(apt), 'nav', len(nav), 'vrp', len(vrp), 'obs', len(obs), 'bytes', len(js))
