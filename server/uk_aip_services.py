"""ATS units, callsigns and frequencies read straight from the UK AIP (eAIP HTML / text):
AD 2.18 tables for each aerodrome and the ENR 2.1 unit lines for each CTA / TMA / CTR.
Frequencies are only chosen by rules written down here, never guessed:
 - a frequency whose remark says it is for VFR / Special VFR / transits / LARS wins for zone calls;
 - otherwise the only frequency of that callsign whose remark does not restrict it ('when instructed/directed',
   emergency, standby, non-ATS, spare, ground movement) is used;
 - otherwise the frequency is left blank (the app then says 'check the AIP')."""
import re, html, os, glob

RESTRICT = re.compile(r'when (?:instructed|directed)|as directed by atc|emergency|standby|non-ats|spare|ground movement|de-icing', re.I)
INITIAL = re.compile(r'initial contact|initial call', re.I)
VFR = re.compile(r'\bVFR\b|special VFR|transit|join, transit|\bLARS\b|lower airspace radar', re.I)


def _cell(c):
    c = re.sub(r'<del\b[^>]*>.*?</del>', ' ', c, flags=re.S)  # text deleted by this AIRAC
    c = re.sub(r'<[^>]+>', ' ', c)
    c = html.unescape(c)
    c = re.sub(r'T[A-Z_]+;[A-Z_:.0-9a-z]+;\d+', ' ', c)
    return re.sub(r'\s+', ' ', c).strip()


def ad218(html_path, icao):
    """-> list of {svc, cs, f, note, hours} (one per frequency; service and callsign carried down)."""
    h = open(html_path, encoding='utf-8', errors='replace').read()
    m = re.search(r'id="' + icao + r'-AD-2\.18"', h) or re.search(r'id="' + icao + r'-AD-3\.17"', h)  # AD 3.17 for heliports
    if not m:
        return []
    i = h.find('<table', m.end()); j = h.find('</table>', i)
    out, svc, cs = [], '', ''
    for r in re.findall(r'<tr[^>]*>(.*?)</tr>', h[i:j], re.S):
        cells = [_cell(c) for c in re.findall(r'<td[^>]*>(.*?)</td>', r, re.S)]
        if len(cells) < 6 or cells[0] in ('1',):
            continue
        if cells[0]:
            svc = cells[0]
        if cells[1]:
            cs = cells[1]
        fm = re.match(r'(\d{3}\.\d{2,3})\s*(.*)', cells[2])
        if not fm:
            continue
        out.append({'svc': svc, 'cs': cs, 'f': fm.group(1), 'note': fm.group(2).strip(), 'hours': cells[5], 'remark': cells[6] if len(cells) > 6 else ''})
    return out


def freq_for(entries, cs, purpose='any'):
    """-> (frequency, why) or ('', why)."""
    mine = [e for e in entries if e['cs'] == cs and e['f'] != '121.500']
    if not mine:
        return '', 'callsign not in AD 2.18'
    if purpose in ('zone', 'lars'):
        v = [e for e in mine if VFR.search(e['note'] + ' ' + e.get('remark', ''))]
        if len(v) == 1:
            txt = v[0]['note'] if VFR.search(v[0]['note']) else v[0]['remark']
            return v[0]['f'], 'AD 2.18: "' + txt[:90] + '"'
        v = [e for e in mine if INITIAL.search(e['note'] + ' ' + e.get('remark', ''))]
        if len(v) == 1:
            return v[0]['f'], 'AD 2.18: "' + v[0]['note'][:90] + '"'
    free = [e for e in mine if not RESTRICT.search(e['note'])]
    if len(free) == 1:
        return free[0]['f'], 'AD 2.18: the only ' + cs.title() + ' frequency not limited to "when instructed"'
    return '', 'AD 2.18 lists %d frequencies for %s with no VFR designation' % (len(free), cs.title())


def aerodrome_units(entries):
    """Aerodrome unit (circuit, ATZ, departure): Tower > AFIS > air/ground; approach unit for joining if the
    aerodrome has an 'APPROACH' callsign. -> dict."""
    def first(pred):
        for e in entries:
            if pred(e) and e['f'] != '121.500' and not RESTRICT.search(e['note']):
                return e
        return None
    bad = re.compile(r'GROUND|DELIVERY|FIRE|EMERGENCY|PAD CONTROL|OPS|HANDLING')
    aero = (first(lambda e: e['svc'] == 'TWR' and not bad.search(e['cs'])) or
            first(lambda e: e['svc'] == 'AFIS') or
            first(lambda e: e['cs'].endswith(' RADIO') or e['svc'] in ('A/G', 'AG')))
    app = first(lambda e: e['svc'] == 'APP' and 'DIRECTOR' not in e['cs'])
    def pack(e, kind):
        if not e:
            return None
        return [e['cs'].title(), e['f'], kind, e['hours'][:120]]
    kind = None
    if aero:
        kind = 'TWR' if aero['svc'] == 'TWR' else ('AFIS' if aero['svc'] == 'AFIS' else 'A/G')
    return {'aero': pack(aero, kind), 'app': pack(app, 'APP')}


def enr21_units(txt):
    """ENR 2.1: airspace name -> list of (callsign, frequency, remark) from the unit lines under each volume."""
    t = re.sub(r' T[A-Z_]+;[A-Z_:.0-9a-z]+;\d+', ' |', txt)
    out = {}
    for m in re.finditer(r"([A-Z][A-Z0-9/' \-]{2,48}?(?: CTA| TMA| CTR)(?: \d+)?) \| ", t):
        name = m.group(1).strip()
        k = t.find('Class:', m.end())
        nxt = re.search(r"[A-Z][A-Z0-9/' \-]{2,48}?(?: CTA| TMA| CTR)(?: \d+)? \| ", t[m.end():])
        end = m.end() + (nxt.start() if nxt else 4000)
        if k < 0 or k > end:
            continue
        seg = t[k:end]
        units = []
        for u in re.finditer(r"\| ([A-Z][A-Z ]{2,40}?) \| English \| ([^|]{0,160}?) \| (\d{3}\.\d{2,3}) \| ([^|]{0,200})", seg):
            units.append((u.group(1).strip(), u.group(3), u.group(4).strip()))
        if units and name not in out:
            out[name] = units
    return out
