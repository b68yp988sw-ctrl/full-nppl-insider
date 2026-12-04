"""Aerodrome Traffic Zones (ATZs) read straight from the UK AIP (eAIP HTML turned into text), AD 2.17 for each
aerodrome and ENR 2.2 for military ATZs. Circles and arcs are built on the WGS84 ellipsoid (GeographicLib).
Used by build-uk-chart-data.py to replace or add ATZs, because the openAIP export misses some (for example
Farnborough and the ATZs inside the London CTRs) and has a few in the wrong place."""
import re, glob, os, math
from geographiclib.geodesic import Geodesic
G = Geodesic.WGS84
NM = 1852.0
PT = r'(\d{6})([NS]) TAIRSPACE_VERTEX;GEO_LAT(?:_ARC)?;\d+ (\d{7})([EW])'


def dms(s, h):
    v = int(s[:2]) + int(s[2:4]) / 60 + int(s[4:6]) / 3600 if len(s) == 6 else int(s[:3]) + int(s[3:5]) / 60 + int(s[5:7]) / 3600
    return -v if h in 'SW' else v


def boundary(body, step_deg=3):
    circ = re.search(r'A circle, ([\d.]+) TAIRSPACE_VERTEX;VAL_RADIUS_ARC;\d+ NM .*?cent(?:red|ered) at ' + PT, body)
    if circ:
        r = float(circ.group(1)); la = dms(circ.group(2), circ.group(3)); lo = dms(circ.group(4), circ.group(5))
        pts = []
        for k in range(0, 360, step_deg):
            d = G.Direct(la, lo, k, r * NM); pts.append((d['lat2'], d['lon2']))
        return pts, ('circle', r, la, lo)
    pts, pend = [], None
    for m in re.finditer(r'(thence (clockwise|anti-clockwise) by the arc of a circle radius ([\d.]+) TAIRSPACE_VERTEX;VAL_RADIUS_ARC;\d+ NM (?:TAIRSPACE_VERTEX;UOM_RADIUS_ARC;\d+ )?cent(?:red|ered) on ' + PT + ')|(' + PT + ')', body):
        if m.group(1):
            pend = (m.group(2), float(m.group(3)), dms(m.group(4), m.group(5)), dms(m.group(6), m.group(7))); continue
        p = (dms(m.group(9), m.group(10)), dms(m.group(11), m.group(12)))
        if pend and pts:
            cw, r, cla, clo = pend
            a0 = G.Inverse(cla, clo, *pts[-1])['azi1']; a1 = G.Inverse(cla, clo, *p)['azi1']
            sweep = (a1 - a0) % 360 if cw == 'clockwise' else -((a0 - a1) % 360)
            n = max(2, int(abs(sweep) / step_deg))
            for k in range(1, n):
                d = G.Direct(cla, clo, a0 + sweep * k / n, r * NM); pts.append((d['lat2'], d['lon2']))
            pend = None
        elif pts and abs(pts[-1][0] - p[0]) > 1e-9:
            # a straight AIP boundary is a geodesic: add points every 1 NM so a lat/lon straight line follows it
            g = G.Inverse(pts[-1][0], pts[-1][1], p[0], p[1])
            n = int(g['s12'] / NM)
            for k in range(1, n):
                d = G.Direct(pts[-1 - (k - 1)][0] if False else g['lat1'], g['lon1'], g['azi1'], g['s12'] * k / n); pts.append((d['lat2'], d['lon2']))
        pts.append(p)
    if len(pts) > 2 and pts[0] == pts[-1]: pts = pts[:-1]
    if 'coastline' in body or 'along the' in body.replace('along the line of latitude', ''): return None, None
    return pts, ('polygon', len(pts))


def read_atzs(aip_dir):
    out = []
    for fn in sorted(glob.glob(os.path.join(aip_dir, '*.txt'))):
        base = os.path.basename(fn)
        icao = base[:4] if re.match(r'^EG[A-Z]{2}\.txt$', base) else ''
        t = open(fn).read()
        for m in re.finditer(r"(?:^|[ \d])([A-Z][A-Z/'\-\(\) ]{0,48}?\bATZ|ATZ) TAIRSPACE;TXT_NAME;\d+", t):
            name = re.sub(r'^(?:FT\s*-\s*-\s*|-\s*)+', '', m.group(1).strip()).strip()
            blk = t[m.end():]; j = blk.find('Upper limit')
            if j < 0 or j > 30000: continue
            body, lim = blk[:j], blk[j:j + 700]
            up = re.search(r'Upper limit: (\d+) TAIRSPACE_VOLUME;VAL_DIST_VER_UPPER;\d+ FT TAIRSPACE_VOLUME;UOM_DIST_VER_UPPER;\d+ (ALT|HEI)', lim)
            lo = re.search(r'Lower limit: (\S+) TAIRSPACE_VOLUME;VAL_DIST_VER_LOWER', lim)
            if not up or not lo or lo.group(1) != 'SFC' or up.group(2) != 'ALT': continue
            pts, shape = boundary(body)
            if not pts or len(pts) < 3: continue
            if name == 'ATZ' and icao: name = icao + ' ATZ'
            o = {'name': name, 'icao': icao, 'pts': pts, 'upper_ft': int(up.group(1)), 'shape': shape,
                 'src': 'UK AIP ' + ('AD 2.17 ' + icao if icao else 'ENR 2.2')}
            # ENR 2.2 lists the unit, callsign(s) and frequency with each ATZ (used for military ATZs)
            if not icao:
                u = blk[j:j + 2500]
                k2 = u.find('TAIRSPACE;TXT_NAME')
                if k2 > 0:
                    u = u[:u.rfind(' ', 0, max(0, k2 - 60)) if False else k2]
                    u = re.sub(r'\S+ ATZ $|\S+ \S+ ATZ $', '', u)
                css = re.findall(r'([A-Z][A-Z ]{2,40}?) TCALLSIGN_DETAIL;TXT_CALL_SIGN', u)
                fq = re.search(r'(\d{3}\.\d{2,3}) TFREQUENCY;VAL_FREQ_TRANS', u)
                note = re.search(r'Note 1: (.+?[a-z)]\.)\s', u)
                if css and fq:
                    o['unit'] = {'cs': [c.strip() for c in css], 'f': fq.group(1), 'note': note.group(1) if note else ''}
            out.append(o)
    # one entry per ATZ (ENR 2.2 repeats some aerodrome ATZs)
    seen, uniq = set(), []
    for a in out:
        k = (round(a['pts'][0][0], 4), round(a['pts'][0][1], 4), a['upper_ft'])
        if k in seen: continue
        seen.add(k); uniq.append(a)
    return uniq


def max_dev_m(A, B):
    """Largest distance (metres) from any point of A to the boundary of B, and back (Hausdorff, flat local)."""
    def sd(p, a, b):
        k = math.cos(math.radians(p[0]))
        ax, ay = (a[1] - p[1]) * k * 111320, (a[0] - p[0]) * 110570
        bx, by = (b[1] - p[1]) * k * 111320, (b[0] - p[0]) * 110570
        dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        t = 0 if L == 0 else max(0, min(1, (-ax * dx - ay * dy) / L))
        return math.hypot(ax + t * dx, ay + t * dy)
    def one(X, Y): return max(min(sd(x, Y[i], Y[(i + 1) % len(Y)]) for i in range(len(Y))) for x in X)
    return max(one(A, B), one(B, A))


def read_ctrs(aip_dir):
    """Control zones (CTRs) from UK AIP AD 2.17: name and boundary only (limits are taken from openAIP, checked)."""
    out = []
    for fn in sorted(glob.glob(os.path.join(aip_dir, 'EG*.txt'))):
        t = open(fn).read()
        for m in re.finditer(r"([A-Z][A-Z/'\- ]{2,40}? CTR(?: \d+)?) TAIRSPACE;TXT_NAME;\d+", t):
            name = re.sub(r'^(?:FT\s*-\s*-\s*|-\s*)+', '', m.group(1).strip()).strip()
            blk = t[m.end():]; j = blk.find('Upper limit')
            if j < 0 or j > 40000: continue
            pts, shape = boundary(blk[:j], step_deg=1)
            if pts and len(pts) >= 3:
                out.append({'name': name, 'pts': pts, 'src': 'UK AIP AD 2.17 ' + os.path.basename(fn)[:4]})
    return out
