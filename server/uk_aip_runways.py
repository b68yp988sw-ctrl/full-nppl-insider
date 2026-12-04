"""Runways read straight from the UK AIP AD 2.12 (runway physical characteristics) and AD 2.13 (declared distances)
for each aerodrome (eAIP HTML turned into tagged text by aip_html_to_text.py). Nothing is estimated: a runway is only
placed on the chart when the AIP gives a threshold (THR) position for both ends.

For each physical runway we keep: both designators, the true bearing of each direction, the length and width in metres
(AD 2.12 col 3), the surface (AD 2.12 col 4), each threshold position and elevation (col 5/6) and any displaced
threshold distance from the AD 2.12 remarks. The drawn runway runs from the far end behind each displaced threshold,
so that the paved or grass strip on the chart matches the AIP length."""
import re, glob, os
from geographiclib.geodesic import Geodesic
G = Geodesic.WGS84

DES = re.compile(r'(\S+) TRWY_DIRECTION;TXT_DESIG;(\d+)')
LL = re.compile(r'(\d{6}(?:\.\d+)?)([NS]) TRWY_CLINE_POINT;GEO_LAT;(\d+) (\d{7}(?:\.\d+)?)([EW]) TRWY_CLINE_POINT;GEO_LONG;\d+')


def dms(s, h):
    if '.' in s: whole, frac = s.split('.'); frac = float('0.' + frac)
    else: whole, frac = s, 0.0
    if len(whole) == 6: v = int(whole[:2]) + int(whole[2:4]) / 60 + (int(whole[4:6]) + frac) / 3600
    else: v = int(whole[:3]) + int(whole[3:5]) / 60 + (int(whole[5:7]) + frac) / 3600
    return -v if h in 'SW' else v


def section(text, a, b):
    i = re.search(r'AD 2\.%s\s+[A-Z]' % a.replace('.', r'\.'), text)
    if not i: return ''
    j = re.search(r'AD 2\.%s\s+[A-Z]' % b.replace('.', r'\.'), text[i.end():])
    return text[i.start(): i.end() + j.start()] if j else text[i.start():]


SURF = [  # AIP surface wording -> chart class; anything else is kept as written and drawn as 'other'
    (r'asphalt|concrete|bitumen|tarmac|macadam|paved|bituminous|porous friction', 'paved'),
    (r'grass|turf', 'grass'),
]


def surface_class(s):
    s0 = (s or '').lower()
    hard = any(re.search(p, s0) for p, c in SURF if c == 'paved')
    soft = any(re.search(p, s0) for p, c in SURF if c == 'grass')
    if hard and not soft: return 'paved'
    if soft and not hard: return 'grass'
    return 'other'


def directions(text):
    """AD 2.12: one entry per runway direction, in AIP order."""
    sec = section(text, '12', '13')
    head = sec.split('SWY Dimensions')[0]
    rem = sec[len(head):]
    out = []
    ms = list(DES.finditer(head))
    for k, m in enumerate(ms):
        blk = head[m.end(): ms[k + 1].start() if k + 1 < len(ms) else len(head)]
        d = {'des': m.group(1), 'id': m.group(2)}
        b = re.search(r'([\d.]+)° TRWY_DIRECTION;VAL_TRUE_BRG', blk)
        d['brg'] = float(b.group(1)) if b else None
        L = re.search(r'(\d+(?:\.\d+)?) TRWY;VAL_LEN;(\d+)', blk)
        d['len'] = float(L.group(1)) if L else None
        d['rwy'] = L.group(2) if L else None
        W = re.search(r'x (\d+(?:\.\d+)?) TRWY;VAL_WID;\d+', blk)
        d['wid'] = float(W.group(1)) if W else None
        S = re.search(r'RWY surface: (.*?) TRWY;CODE_COMPOSITION', blk)
        d['surf'] = S.group(1).strip() if S else None
        P = LL.search(blk)
        lab = blk[P.end(): P.end() + 160] if P else ''
        if P and re.search(r'\bTHR\b', lab):
            d['thr'] = (round(dms(P.group(1), P.group(2)), 7), round(dms(P.group(4), P.group(5)), 7))
        else:
            d['thr'] = None
        E = re.search(r'THR (-?[\d.]+) TRWY_CLINE_POINT;VAL_ELEV', blk)
        d['thrElev'] = float(E.group(1)) if E else None
        d['disp'] = 0.0
        out.append(d)
    # AD 2.12 remarks (col 14): one block per direction, each starting 'RWY <designator>'
    des = [d['des'] for d in out]
    marks = [m for m in re.finditer(r'\bRWY (\w+)\b', rem) if m.group(1) in des]
    for k, m in enumerate(marks):
        seg = rem[m.end(): marks[k + 1].start() if k + 1 < len(marks) else len(rem)]
        seg = re.sub(r'\S+;\S+;\d+', ' ', seg)
        D = re.search(r'(?:threshold|THR)\s+(?:(?:is\s+)?(?:permanently\s+)?displaced(?:\s+by)?|inset(?:\s+by)?)\s+(\d+(?:\.\d+)?)\s?M\b', seg, re.I)
        if D:
            for d in out:
                if d['des'] == m.group(1) and not d['disp']: d['disp'] = float(D.group(1))
    return out


def recip(a, b):
    na, nb = re.match(r'(\d+)(\D*)', a), re.match(r'(\d+)(\D*)', b)
    if not (na and nb): return False
    if (int(na.group(1)) + 18 - 1) % 36 + 1 != int(nb.group(1)) and (int(nb.group(1)) + 18 - 1) % 36 + 1 != int(na.group(1)): return False
    sa, sb = na.group(2), nb.group(2)
    return {sa, sb} in ({'L', 'R'},) or sa == sb


def declared(text):
    """AD 2.13: TORA, TODA, ASDA, LDA (metres) for each designator; the first row only (later rows are usually
    intersection take-offs). A dash is None."""
    sec = section(text, '13', '14')
    out = {}
    ms = list(DES.finditer(sec))
    for k, m in enumerate(ms):
        blk = sec[m.end(): ms[k + 1].start() if k + 1 < len(ms) else len(sec)]
        vals = []
        for t in re.finditer(r'(\d+(?:\.\d+)?) TRWY_DIRECTION_DECL_DIST;VAL_DIST;\d+ M|(?<![\w.])-(?![\w.])', blk):
            vals.append(float(t.group(1)) if t.group(1) else None)
            if len(vals) == 4: break
        if m.group(1) not in out and len(vals) == 4:
            out[m.group(1)] = dict(zip(('tora', 'toda', 'asda', 'lda'), vals))
    return out


def runways(text):
    """Pairs AD 2.12 directions into physical runways (same AIP runway record), each with both ends located."""
    dirs = directions(text)
    dd = declared(text)
    by, order = {}, []
    for d in dirs:
        k = d['rwy'] or d['id']
        if k not in by: by[k] = []; order.append(k)
        by[k].append(d)
    # some AIP pages give each direction its own runway record: pair the reciprocal designators (05 with 23)
    single = [k for k in order if len(by[k]) == 1]
    for i, k in enumerate(single):
        if k not in by or len(by[k]) != 1: continue
        for k2 in single[i + 1:]:
            if k2 in by and len(by[k2]) == 1 and recip(by[k][0]['des'], by[k2][0]['des']):
                by[k].append(by.pop(k2)[0]); order.remove(k2); break
    out = []
    for k in order:
        ds = by[k]
        if len(ds) != 2:
            out.append({'des': '/'.join(x['des'] for x in ds), 'ok': False, 'why': 'not a pair of directions'}); continue
        a, b = ds
        r = {'des': a['des'] + '/' + b['des'], 'brg': [a['brg'], b['brg']], 'len': a['len'], 'wid': a['wid'],
             'surf': a['surf'], 'cls': surface_class(a['surf']), 'thrElev': [a['thrElev'], b['thrElev']],
             'disp': [a['disp'], b['disp']], 'thr': [a['thr'], b['thr']]}
        if not (a['thr'] and b['thr'] and a['len'] and a['brg'] is not None):
            r['ok'] = False; r['why'] = 'no threshold position for both ends in AD 2.12'; out.append(r); continue
        g = G.Inverse(a['thr'][0], a['thr'][1], b['thr'][0], b['thr'][1])
        r['thrDist'] = round(g['s12'], 1)
        r['how'] = 'AD 2.12 thresholds' + (' and displaced-threshold remarks' if (a['disp'] or b['disp']) else '')
        excess = a['len'] - r['thrDist'] - a['disp'] - b['disp']
        if abs(excess) > 15 and not (a['disp'] or b['disp']):
            # no displaced-threshold remark: AD 2.13 take-off run available minus landing distance available gives the
            # runway behind each threshold (pre-threshold runway); only used when it accounts for the AIP length
            def pre(x):
                q = dd.get(x['des'])
                if not q or q['tora'] is None or q['lda'] is None: return None
                return max(0.0, q['tora'] - q['lda'])
            pa, pb = pre(a), pre(b)
            if pa is not None and pb is not None and abs(a['len'] - r['thrDist'] - pa - pb) <= 15:
                a['disp'], b['disp'] = pa, pb
                r['disp'] = [pa, pb]
                r['how'] = 'AD 2.12 thresholds and AD 2.13 declared distances (runway before the threshold)'
        # physical ends: behind each displaced threshold, along the runway line
        e1 = G.Direct(a['thr'][0], a['thr'][1], g['azi1'] + 180, a['disp']) if a['disp'] else {'lat2': a['thr'][0], 'lon2': a['thr'][1]}
        e2 = G.Direct(b['thr'][0], b['thr'][1], g['azi2'], b['disp']) if b['disp'] else {'lat2': b['thr'][0], 'lon2': b['thr'][1]}
        r['ends'] = [(round(e1['lat2'], 7), round(e1['lon2'], 7)), (round(e2['lat2'], 7), round(e2['lon2'], 7))]
        span = r['thrDist'] + a['disp'] + b['disp']
        r['span'] = round(span, 1)
        # how well the drawn line matches the AIP length (start of runway to end); flagged if off by > 10 %
        r['lenCheck'] = round(span - a['len'], 1)
        r['ok'] = True
        out.append(r)
    return out


def elevation(text):
    """AD 2.2 item 3: aerodrome elevation in feet."""
    m = re.search(r'(-?\d+(?:\.\d+)?) TAD_HP;VAL_ELEV;\d+ FT', text)
    return float(m.group(1)) if m else None


def read_all(aip_dir):
    res = {}
    for p in sorted(glob.glob(os.path.join(aip_dir, 'EG??.txt'))):
        icao = os.path.basename(p)[:4]
        res[icao] = runways(open(p, encoding='utf-8').read())
    return res


if __name__ == '__main__':
    import sys, json
    r = read_all(sys.argv[1])
    for k, v in r.items():
        print(k, json.dumps(v))
