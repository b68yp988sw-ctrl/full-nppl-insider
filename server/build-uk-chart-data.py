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
def tc(n):
    return re.sub(r'\b(Ctr|Cta|Tma|Atz|Matz)\b', lambda m: m.group(1).upper(), n.title())
import uk_aip_atz
AIP_DIR = os.path.join(SRC, 'aip')
ATZ_REPORT = {'replaced': [], 'added': [], 'kept_openaip': []}
if os.path.isdir(AIP_DIR):
    ENR22_UNITS = {}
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
        if z.get('unit'):
            u = z['unit']; cs = u['cs'][0].title()
            m = re.search(r'contact ([A-Z][A-Za-z ]+?) \(' + re.escape(u['f']) + r'\)', u['note'])
            if m:  # the AIP note names who to call first
                cs = m.group(1)
            o['s'] = [cs, u['f'], 'AIP', 'UK AIP ENR 2.2 (' + tc(z['name']) + '): callsign(s) ' + ' / '.join(c.title() for c in u['cs']) + (('; ' + u['note']) if u['note'] else '')]
            ENR22_UNITS[z['name']] = o['s']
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
    # MATZ crossing: the same military unit as the ATZ (UK AIP ENR 2.2); Benson also checked in the UK Mil AIP
    MIL_AIP = {'BENSON': 'UK Mil AIP EGUB AD 2.18 (AIRAC 11/26): service ZONE, callsign Southern Mil, 120.905 "MATZ Cross Frequency"'}
    for a in asp:
        if a['k'] == 'MATZ':
            key = re.sub(r'\s*(MATZ|CMATZ).*$', '', a['n']).strip()
            u = ENR22_UNITS.get(key + ' ATZ')
            if u:
                a['s'] = [u[0], u[1], 'AIP', 'MATZ unit = ' + key.title() + ' ATZ unit in UK AIP ENR 2.2' + ('; ' + MIL_AIP[key] if key in MIL_AIP else '')]
    # v62: the MATZ controlling unit from the UK AIP ENR 2.2 para 2.4 table itself (server/uk_aip_matz.py). It is not
    # always the ATZ unit: Middle Wallop MATZ -> Boscombe Zone 126.705 (CMATZ), Merryfield MATZ -> Yeovil Radar 127.355.
    _mj = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'uk_aip_matz_units.json')
    if os.path.exists(_mj):
        import uk_aip_matz
        print('MATZ units from ENR 2.2 para 2.4 changed:', uk_aip_matz.apply(asp, json.load(open(_mj))))
    print('ATZ from UK AIP:', len(new), 'replaced', len(ATZ_REPORT['replaced']), 'added', len(ATZ_REPORT['added']), 'kept openAIP', ATZ_REPORT['kept_openaip'])

# ---- control zone (CTR) boundaries straight from the UK AIP AD 2.17 (arcs built on the WGS84 ellipsoid); the
#      openAIP shape is only replaced when the two agree to within 1.5 km, so a parsing slip can never move a zone ----
CTR_REPORT = []
if os.path.isdir(AIP_DIR):
    for z in uk_aip_atz.read_ctrs(AIP_DIR):
        cands = [a for a in asp if a['k'] == 'CTR' and (a['n'] == z['name'] or a['n'] == 'LONDON ' + z['name'] or a['n'].replace('LONDON ', '') == z['name'])]
        if not cands:  # names differ (for example 'EGNS CTR', 'LONDON CITY CTR'): use the CTR in the same place
            zc = (sum(p[0] for p in z['pts']) / len(z['pts']), sum(p[1] for p in z['pts']) / len(z['pts']))
            for a in asp:
                if a['k'] != 'CTR':
                    continue
                n = len(a['g']) // 2
                ac = (sum(a['g'][0::2]) / n, sum(a['g'][1::2]) / n)
                if abs(ac[0] - zc[0]) < 0.15 and abs(ac[1] - zc[1]) < 0.25:
                    cands.append(a)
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
    json.dump(CTR_REPORT, open(os.path.join(SRC, 'ctr_report.json'), 'w'))
    print('CTR boundaries from UK AIP:', len([r for r in CTR_REPORT if len(r) == 2]), 'not replaced:', [r for r in CTR_REPORT if len(r) == 3])

# ---- danger / restricted / prohibited areas: vertical limits from UK AIP ENR 5.1, and areas missing from openAIP ----
DRP_REPORT = {'limits_changed': [], 'added': [], 'not_added': []}
_enr51 = os.path.join(AIP_DIR, 'EG-ENR-5.1-en-GB.txt')
if os.path.exists(_enr51):
    t = open(_enr51).read()
    codes = list(re.finditer(r'(EG([DRP])(\d{3}[A-Z]?)) TAIRSPACE;CODE_ID;\d+ ([^;]{1,60}?) TAIRSPACE;TXT_NAME', t))
    def lim(blk, which):
        m = re.search(which + r' limit: (\d+) TAIRSPACE_VOLUME;VAL_DIST_VER_' + ('UPPER' if which == 'Upper' else 'LOWER') + r';\d+ (FT|FL)', blk)
        if m:
            return [int(m.group(1)), 'FL' if m.group(2) == 'FL' else 'ALT']
        m = re.search(which + r' limit: FL TAIRSPACE_VOLUME;UOM_DIST_VER_' + ('UPPER' if which == 'Upper' else 'LOWER') + r';\d+ (\d+)', blk)
        if m:
            return [int(m.group(1)), 'FL']
        if re.search(which + r' limit: SFC', blk):
            return [0, 'SFC']
        return None
    by_code = {}
    for a in asp:
        m = re.match(r'(?:EG)?([DRP])(\d{3}[A-Z]?)\b', a['n'])
        if m and a['k'] in ('D', 'R', 'P'):
            by_code.setdefault('EG' + m.group(1) + m.group(2), []).append(a)
    for k, m in enumerate(codes):
        end = codes[k + 1].start() if k + 1 < len(codes) else len(t)
        blk = t[m.end():end]
        j = blk.find('Upper limit')
        hi, lo = lim(blk, 'Upper'), lim(blk, 'Lower')
        if not hi or not lo:
            continue
        vl = re.search(r'(Vertical Limit:?[^.]*\.(?: Vertical Limit:?[^.]*\.)?)', blk[j:j + 1500])
        note = vl.group(1).strip() if vl else ''
        code = m.group(1)
        if code in by_code:
            for a in by_code[code]:
                if a['hi'] != hi:
                    DRP_REPORT['limits_changed'].append([a['n'], a['hi'], hi, note])
                    a['nl'] = a['hi']  # the limit openAIP shows: normally the everyday one
                    a['hi'] = hi
                a['src'] = 'openAIP shape; vertical limits UK AIP ENR 5.1' + (' (' + note + ')' if note else '')
                if note:
                    a['vn'] = note
            continue
        if lo[1] == 'FL' and lo[0] >= 100 or lo[1] == 'ALT' and lo[0] >= 10000:
            DRP_REPORT['not_added'].append([code, m.group(4).strip(), 'base at or above FL100 / 10,000 ft: not relevant to VFR microlight flying'])
            continue
        pts, shape = uk_aip_atz.boundary(blk[:j], step_deg=2)
        if not pts or len(pts) < 3:
            DRP_REPORT['not_added'].append([code, m.group(4).strip(), 'boundary follows a coastline or could not be read'])
            continue
        flat = []
        for la, lo_ in pts:
            flat += [round(la, 5), round(lo_, 5)]
        o = {'n': code + ' ' + m.group(4).strip(), 'k': m.group(2), 'c': '', 'lo': lo, 'hi': hi, 'g': flat, 'src': 'UK AIP ENR 5.1 (not in the openAIP export)'}
        if note:
            o['vn'] = note
        asp.append(o)
        DRP_REPORT['added'].append([o['n'], lo, hi])
    json.dump(DRP_REPORT, open(os.path.join(SRC, 'drp_report.json'), 'w'), indent=1)
    print('ENR 5.1: limits changed', len(DRP_REPORT['limits_changed']), 'added', len(DRP_REPORT['added']), 'not added', DRP_REPORT['not_added'])

# ---- ATS units and frequencies straight from the UK AIP (see server/uk_aip_services.py for the rules) ----
import uk_aip_services as SV
AD_UNITS = {}
SVC_REPORT = []
if os.path.isdir(AIP_DIR):
    AD218 = {}
    for fn in glob.glob(os.path.join(AIP_DIR, 'EG??.html')):
        ic = os.path.basename(fn)[:4]
        AD218[ic] = SV.ad218(fn, ic)
        u = SV.aerodrome_units(AD218[ic])
        if u['aero'] or u['app']:
            at = SV.atis_unit(AD218[ic])
            if at:
                u['atis'] = at
            tp = os.path.join(AIP_DIR, ic + '.txt')
            if os.path.exists(tp):
                u.update(SV.ad222_info(open(tp, encoding='utf-8', errors='replace').read(), ic))
            AD_UNITS[ic] = u
    # NATS AIS Visual Reference Points List (digital dataset): the VRPs published for each aerodrome
    _vcsv = sorted(glob.glob(os.path.join(SRC, 'vrp', 'EG_VRP_DS_AREA1_FULL_*.csv')))
    if _vcsv:
        _nv = SV.nats_vrps(_vcsv[-1])
        for ic, u in AD_UNITS.items():
            if ic in _nv:
                u['vrp'] = _nv[ic]
        meta_vrp_src = os.path.basename(_vcsv[-1])
        print('NATS VRP list', meta_vrp_src, 'aerodromes with VRPs', sum(1 for u in AD_UNITS.values() if 'vrp' in u))
    def freq_any(cs, purpose):
        for ic, e in AD218.items():
            f, why = SV.freq_for(e, cs, purpose)
            if f:
                return f, why.replace('AD 2.18', 'AD 2.18 ' + ic)
        return '', 'no frequency for ' + cs.title() + ' could be confirmed in AD 2.18'
    # AD 2.17: callsign of each CTR / CTA unit, and which aerodrome page it is on
    CS = {}
    for fn in glob.glob(os.path.join(AIP_DIR, 'EG??.txt')):
        t = open(fn).read(); ic = os.path.basename(fn)[:4]
        for m in re.finditer(r"([A-Z][A-Z/' \-]{2,40}? (?:CTR|CTA)(?: \d+)?) TAIRSPACE;TXT_NAME;\d+", t):
            blk = t[m.end():m.end() + 40000]
            j = blk.find('Upper limit')
            if j < 0:
                continue
            c = re.search(r'([A-Z][A-Z ]{2,40}?) TCALLSIGN_DETAIL;TXT_CALL_SIGN', blk[j:j + 1500])
            if c:
                CS[m.group(1).strip()] = (c.group(1).strip(), ic)
    ENR21 = SV.enr21_units(open(os.path.join(AIP_DIR, 'EG-ENR-2.1-en-GB.txt')).read()) if os.path.exists(os.path.join(AIP_DIR, 'EG-ENR-2.1-en-GB.txt')) else {}
    for a in asp:
        if a['k'] == 'ATZ' and a.get('ad') in AD_UNITS and AD_UNITS[a['ad']]['aero']:
            u = AD_UNITS[a['ad']]['aero']
            a['s'] = [u[0], u[1], 'AIP', 'UK AIP AD 2.18 ' + a['ad'] + ' (' + u[2] + ')']
            continue
        if a['k'] not in ('CTR', 'CTA', 'TMA'):
            continue
        nm = a['n']
        units = ENR21.get(nm) or ENR21.get(nm.replace('LONDON CITY', 'LONDON/CITY'))
        if units:
            cs, f, rem = units[0]
            why = 'UK AIP ENR 2.1 (' + tc(nm) + ')'
            if SV.RESTRICT.search(rem):
                f2, why2 = freq_any(cs, 'zone')
                why = 'UK AIP ENR 2.1 lists ' + cs.title() + ' ' + f + ' "' + rem[:40] + '"; ' + why2
                f = f2
            a['s'] = [cs.title(), f, 'AIP', why]
            SVC_REPORT.append([nm, cs.title(), f, why])
            continue
        hit = CS.get(nm) or CS.get(re.sub(r'^LONDON ', '', nm)) or CS.get(nm.replace('LONDON CITY', 'LONDON/CITY'))
        if hit:
            cs, ic = hit
            f, why = SV.freq_for(AD218.get(ic, []), cs, 'zone')
            a['s'] = [cs.title(), f, 'AIP', 'UK AIP AD 2.17 ' + ic + ' callsign; ' + why.replace('AD 2.18', 'AD 2.18 ' + ic)]
            SVC_REPORT.append([nm, cs.title(), f, a['s'][3]])
    print('aerodromes with AD 2.18 units:', len(AD_UNITS), '| CTR/CTA/TMA units from the AIP:', len(SVC_REPORT))
    json.dump(SVC_REPORT, open(os.path.join(SRC, 'svc_report.json'), 'w'), indent=1)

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
        'Aerodrome VRPs for zone departures and arrivals: NATS AIS Visual Reference Points List digital dataset (' + (globals().get('meta_vrp_src') or 'not loaded') + '). ATIS and circuit altitude reference: UK AIP AIRAC ' + _cyc + ' AD 2.18 / AD 2.22.',
        'Unit callsigns and frequencies marked AIP and obstacles: ASSelect UK airspace data by Alan Sparrow (CC0), originally sourced from the UK Aeronautical Information Publication (AIP).'
    ]
}

# ---- LARS (Lower Airspace Radar Service) units: UK AIP ENR 1.6 para 4.1.6 (unit, position, frequency, radius, hours)
#      and the Farnborough LARS sectors (para 4.1.7). Used for the chart-style "X LARS 123.456" notes.
LARS = []
_enr16 = os.path.join(AIP_DIR, 'EG-ENR-1.6-en-GB.txt')
if os.path.exists(_enr16):
    def _dms(a, b):
        la = int(a[:2]) + int(a[2:4]) / 60 + int(a[4:6]) / 3600
        lo = int(b[:3]) + int(b[3:5]) / 60 + int(b[5:7]) / 3600
        return round(la, 5), round(-lo if b.endswith('W') else lo, 5)
    _t = open(_enr16).read()
    _i = _t.find('4.1.6 ATS Units Participating in the Lower Airspace Radar Unit')
    _j = _t.find('4.1.7 Farnborough LARS', _i)
    _tab = _t[_i:_j]
    _rx = re.compile(r"([A-Z][A-Za-z ]+?(?: \((?:West|East|North)\))?) (\d{6}N) (\d{7}[EW]) (\d{3}\.\d{3}) (\d+|See ENR 6-11)?\s*(.*?)(?=(?:[A-Z][A-Za-z ]+?(?: \((?:West|East|North)\))?) \d{6}N \d{7}[EW] \d{3}\.\d{3}|$)")
    _sect = {}
    for nm in ('North', 'East', 'West'):
        m = re.search(r'LARS ' + nm + r' (.*?)(?= LARS [A-Z][a-z]+ \d{6}N|\. 4\.2 |$)', _t[_j:])
        if m:
            pts = [_dms(a, b) for a, b in re.findall(r'(\d{6})N (\d{7}[EW])', m.group(1))]
            _sect[nm] = pts
    for m in _rx.finditer(_tab[_tab.find('Remarks') + 7:]):
        name, a, b, f, rad, rem = m.groups()
        name = name.strip()
        la, lo = _dms(a[:-1], b)
        rec = {'u': name, 'f': f, 'p': [la, lo], 'r': int(rad) if rad and rad.isdigit() else None, 'h': rem.strip()[:160]}
        sm = re.search(r'^Farnborough \((West|East|North)\)', name)
        if sm and sm.group(1) in _sect:
            from shapely.geometry import Polygon as _Poly
            # label point: a point inside the sector's listed boundary points (arcs not drawn; only used to place the note)
            rp = _Poly([(q[1], q[0]) for q in _sect[sm.group(1)]]).buffer(0).representative_point()
            rec['lp'] = [round(rp.y, 4), round(rp.x, 4)]
            rec['g'] = [v for q in _sect[sm.group(1)] for v in q]
            rec['u'] = 'Farnborough LARS ' + sm.group(1)
        LARS.append(rec)
    print('LARS', len(LARS), [x['u'] + ' ' + x['f'] for x in LARS])

js = ('/* UK route chart data (generated by server/build-uk-chart-data.py; do not edit by hand). NOT FOR NAVIGATION.\n'
      ' * openAIP data (https://www.openaip.net) is licensed CC BY-NC 4.0; ASSelect data (Alan Sparrow) is CC0, from the UK AIP. */\n'
      'window.UK_CHART=' + json.dumps({'meta': meta, 'ad': AD_UNITS, 'asp': asp, 'apt': apt, 'nav': nav, 'vrp': vrp, 'obs': obs, 'lars': LARS},
                                     separators=(',', ':')) + ';\n')
open(OUT, 'w').write(js)
print('asp', len(asp), 'with svc', sum(1 for a in asp if 's' in a), 'apt', len(apt), 'nav', len(nav), 'vrp', len(vrp), 'obs', len(obs), 'bytes', len(js))
