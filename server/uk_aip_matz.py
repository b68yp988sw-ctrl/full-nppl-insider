"""MATZ controlling units straight from the UK AIP ENR 2.2 para 2.4 table (the "Controlling Aerodrome", callsign and
frequency columns). The MATZ unit is NOT always the unit of the MATZ's own ATZ: for example the Middle Wallop MATZ is
controlled by Boscombe Zone 126.705 (combined MATZ), not Wallop Tower, and Merryfield by Yeovil Radar 127.355.

Usage: python3 server/uk_aip_matz.py EG-ENR-2.2-en-GB.html AIRAC > server/uk_aip_matz_units.json
Amendment markup is honoured: text in <del> or class AmdtDeletedAIRAC is dropped (for example AIRAC 2612 replaced
"BENSON ZONE" with "SOUTHERN MIL")."""
import json, re, sys
from bs4 import BeautifulSoup


def tc(s):
    s = ' '.join(w.capitalize() for w in s.lower().split())
    return s.replace('Aprroach', 'Approach')  # AIP typo in the Barkston Heath row


def read(html):
    soup = BeautifulSoup(html, 'html.parser')
    for t in soup.select('del, .AmdtDeletedAIRAC, .sdParams'):
        t.decompose()
    out = {}
    for tr in soup.find_all('tr'):
        tds = tr.find_all('td', recursive=False)
        if len(tds) < 8:
            continue
        cells = [[p.get_text(' ', strip=True) for p in td.find_all('p')] or [td.get_text(' ', strip=True)] for td in tds]
        if not any('Radius:' in ' '.join(c) for c in cells[:4]):
            continue
        name = re.sub(r'\s+\d{6}.*$', '', cells[0][0]).strip()
        unit = cells[5]
        fq = next((m.group(1) for x in unit for m in [re.search(r'(\d{3}\.\d{3})', x)] if m), None)
        cs = next((x for x in unit[1:] if re.match(r'^[A-Z][A-Z ]+$', x)), None)
        if not name or not fq or not cs:
            continue
        out[name.upper()] = {'controlling': unit[0], 'cs': tc(cs), 'f': fq, 'hours': ' '.join(cells[6]), 'remarks': ' '.join(cells[7]).strip(' —-')}
    return out


def apply(asp, mz):
    """Set each MATZ's unit ('s') from the ENR 2.2 para 2.4 table; returns [(name, old, new)] for the ones changed."""
    changed = []
    for a in asp:
        if a.get('k') != 'MATZ':
            continue
        parts = [x.strip() for x in re.sub(r'\s*(MATZ|CMATZ).*$', '', a['n']).split('/')]
        parts += [p.split(' ')[0] for p in parts]  # "MONA VALLEY" -> MONA
        u = next((mz['matz'][p] for p in parts if p in mz['matz']), None)
        if not u:
            continue
        new = [u['cs'], u['f'], 'AIP', mz['source'] + ': controlling aerodrome ' + u['controlling'] + ', ' + u['cs'] + ' ' + u['f'] +
               (', hours ' + u['hours'] if u['hours'] else '') + ('. ' + u['remarks'] if u['remarks'] else '')]
        old = a.get('s')
        if not old or old[0] != new[0] or old[1] != new[1]:
            changed.append((a['n'], old[:2] if old else None, new[:2]))
        a['s'] = new
    return changed


if __name__ == '__main__':
    d = read(open(sys.argv[1], encoding='utf-8').read())
    print(json.dumps({'source': 'UK AIP ENR 2.2 para 2.4 (MATZ), AIRAC ' + (sys.argv[2] if len(sys.argv) > 2 else '?'), 'matz': d}, indent=1, ensure_ascii=False))
