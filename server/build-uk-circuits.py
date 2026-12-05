"""Builds data/uk-circuits.js: the published circuit direction (left or right hand) per runway, read from the free text of
UK AIP AD 2.20 / AD 2.22 (AIRAC 2612) of each aerodrome. Used only to word the radio examples ("runway 24, left-hand circuit").

  python3 server/build-uk-circuits.py <AIP AD 2 text dir> data/uk-circuits.js

Nothing is guessed. A runway gets 'L' or 'R' only where the AIP names that runway; 'V' where the AIP says the circuit direction
is variable / decided by ATC (the radio example then says so); an aerodrome with no statement, or an ambiguous or conditional
one, has no entry (the app then says "Check with airfield"). Statements about helicopters, gliders or other airfields' runways
are ignored. The regex finds the statements; the OVERRIDES table below was checked by hand against the AIP text."""
import re, glob, os, json, sys
HAND = r'(left|right)[ -]?hand|\b(LH|RH)\b'
LST = r'((?:\d{2}[LRC]?(?:\s*(?:,|and|or|&|/)\s*)?)+)'
hv = lambda s: 'L' if (s or '').lower().startswith('l') else 'R'
ALL_L = {'*': 'L'}
VAR = {'*': 'V'}
# Reviewed by hand (airfield: runway -> L / R / V; '*' = every runway). None = drop the regex result (ambiguous, conditional,
# helicopter-only, or another airfield's runways).
OVERRIDES = {
    'EGGP': VAR,  # "Variable circuit directions at the discretion of ATC" (the regex also saw Manchester's runways)
    'EGBP': {'08': 'R', '26': 'L'},  # "Right hand Runway 08 and Left hand on Runway 26"
    'EGBD': {'05': 'L', '23': 'R', '35': 'R', '28': 'R', '10': 'L'},  # runway 17 is conditional (RH if 23 in use)
    'EGCV': None, 'EGMD': None, 'EGTF': VAR, 'EGTB': VAR, 'EGKA': VAR, 'EGBW': VAR, 'EGKR': VAR, 'EGMC': VAR, 'EGNM': VAR, 'EGNR': VAR,
    'EGNT': VAR, 'EGNV': VAR, 'EGPE': VAR, 'EGSH': VAR, 'EGSU': VAR, 'EGTR': VAR, 'EGAE': VAR, 'EGTO': VAR,
    'EGKB': {'03': 'L', '21': 'R'},  # "Variable circuits - LH on Runway 03, RH on Runway 21"
    'EGHO': {'07': 'L', '25': 'R', '12': 'R', '30': 'L'},  # fixed-wing statement
    'EGHF': {'23': 'R', '05': 'L'},  # standard circuits
    'EGLD': {'06': 'L', '24': 'R', '12': 'V', '30': 'V'},
    'EGGD': {'27': 'L', '09': 'R'},  # "normally"
    'EGHC': ALL_L, 'EGSG': ALL_L, 'EGBO': ALL_L, 'EGFE': ALL_L, 'EGNW': ALL_L,  # "normally LH" / "all aircraft LH" / fixed wing LH
    'EGCW': {'22': 'L', '04': 'L'},
    'EGNH': {'28': 'R', '31': 'R'},
    'EGSS': {'04': 'R'},
}
# v69: circuit HEIGHT for fixed-wing (aeroplane) circuits, read by hand from AD 2.20 / 2.22 (AIRAC 2612). Only where the AIP states
# one figure for ordinary light aeroplanes; jet, heavy, helicopter and night figures are not used. A dict = per runway.
# Not listed = not clear in the AIP text: the app shows "Circuit height: Check with airfield".
HEIGHTS = {
    'EGAB': '1,000 ft above ground level (AGL)', 'EGAD': '1,000 ft above aerodrome level (AAL)',
    'EGAE': {'08': 'left-hand 1,000 ft, right-hand 1,200 ft', '26': 'left-hand 1,200 ft, right-hand 1,000 ft'},
    'EGBD': {'05': '1,000 ft', '23': '1,000 ft', '35': '800 ft', '28': '800 ft', '10': '800 ft'},
    'EGBG': '1,000 ft QFE', 'EGBJ': '1,000 ft QFE', 'EGBO': '1,000 ft QFE', 'EGBS': '1,000 ft QFE', 'EGBW': '1,000 ft QFE',
    'EGCB': '1,000 ft QFE', 'EGCJ': '1,000 ft QFE', 'EGCK': '800 ft above aerodrome level (AAL)', 'EGCL': '1,000 ft QFE',
    'EGCM': '1,000 ft QFE', 'EGCW': '1,500 ft above ground level (AGL)', 'EGFA': '1,000 ft above aerodrome level (AAL)',
    'EGFE': '1,000 ft QFE', 'EGGW': '1,000 ft QFE (propeller aircraft up to 5,700 kg)', 'EGHA': '1,800 ft QNH (altitude)',
    'EGHF': '1,000 ft above aerodrome level (AAL)', 'EGHR': '1,200 ft QFE', 'EGKA': '1,100 ft above aerodrome level (AAL)',
    'EGKB': '1,000 ft QFE (1,600 ft QNH)', 'EGKR': '1,200 ft QNH (altitude)', 'EGLD': '1,000 ft above mean sea level (AMSL), QNH',
    'EGMC': '1,000 ft above aerodrome level (AAL), by day', 'EGNF': '800 ft QFE', 'EGNR': '1,000 ft QFE (piston)',
    'EGNW': '1,000 ft QFE', 'EGPC': '1,000 ft above aerodrome level (AAL)', 'EGPG': '800 ft QFE',
    'EGPL': '1,000 ft above aerodrome level (AAL)', 'EGPN': '1,000 ft above aerodrome level (AAL)',
    'EGSC': '1,000 ft (single-engine fixed-wing)', 'EGSH': '1,000 ft QFE (up to 5,700 kg)', 'EGSL': '700 ft QFE',
    'EGSV': '1,000 ft above aerodrome level (AAL)', 'EGSY': '800 ft QFE (light piston aircraft)', 'EGTB': '1,000 ft QFE',
    'EGTF': '1,100 ft above mean sea level (AMSL)', 'EGTH': '800 ft', 'EGTK': '1,200 ft QFE (1,500 ft QNH)', 'EGTO': '1,000 ft QFE',
    'EGTR': '1,000 ft QFE (fixed wing)', 'EGTU': '800 ft',
}
# v69: short AIP notes shown with the circuit (quoted from AD 2.20 - 2.22; microlight circuits first, then the main avoid / noise note)
NOTES = {
    'EGAD': ['Microlights flying below 70 kt IAS: 700 ft above aerodrome level (AAL) circuit.', 'Avoid overflying bird sanctuary at Castle Espie.'],
    'EGAB': ['Helicopter and microlight circuit height 800 ft AGL.'],
    'EGBS': ['Microlight circuits at 500 ft QFE.'], 'EGNW': ['Microlight circuit 700 ft QFE inside the GA circuit.', 'Avoid overflying the local villages of Wickenby, Lissington and Holton-cum-Beckering.'],
    'EGSL': ['Microlight circuits at 500 ft QFE inside the normal circuit pattern.'],
    'EGBD': ['Pilots are to avoid overflying local villages.'], 'EGBG': ['Avoid overflying local villages.'],
    'EGBO': ['Traffic turning left into the visual circuit are to avoid direct overflights of Claverley and Bobbington Village.'],
    'EGBP': ['Avoid overflying the villages and hamlets of Kemble, Kemble Wick, Rodmarton, Culkerton, Ashley and Chelworth, wherever possible.'],
    'EGCB': ['Avoid overflying the cemetery to the north-east of the aerodrome.'],
    'EGCJ': ['Within the circuit, plan to avoid flight over villages and remain well clear of them.'],
    'EGCL': ['Avoid overflying the village of Holbeach St Johns (1 NM east) below 1,500 ft QFE.'],
    'EGCM': ['Avoid overflying villages on the downwind leg.'], 'EGCW': ['Avoid flying overhead Powis Castle.'],
    'EGHR': ['Avoid overflight of Lavant village.'], 'EGNF': ['Avoid overflying local villages.'],
    'EGNV': ['Avoid overflying Middleton St George, Middleton-One-Row, Yarm and Eaglescliffe wherever practicable.'],
    'EGPE': ['Where possible, avoid overflying surrounding villages while in the circuit.'],
    'EGPG': ['Circuit traffic on crosswind should turn downwind and avoid overflying Banton and High Banton.'],
    'EGPN': ['Circuits are flown to avoid built-up areas near the airport whenever practicable.'],
    'EGSG': ['Avoid overflying Abridge and Lambourne below 1,000 ft AGL.'],
    'EGSU': ['Avoid overflying local villages, especially Duxford, Thriplow, Whittlesford and Fowlmere, and the bird sanctuary.'],
    'EGSV': ['Avoid overflying Old Buckenham (1 NM SSW) and Attleborough (2 NM NW).'],
    'EGTF': ['Avoid overflying the properties in the north-east corner of the aerodrome below 1,100 ft QNH.'],
    'EGTH': ['Avoid overflying Home Farm immediately east of the aerodrome.'], 'EGTO': ['Circuits are flown to the west, avoiding the built-up area to the east.'],
    'EGTK': ['When turning right, avoid overflying the village of Shipton-on-Cherwell.'],
}
# v69: directions read from the AIP but too ambiguous to DRAW (kept for nothing else): the chart says "Circuit: Check with airfield"
NODRAW = {'EGKH': 'AIP AD 2.22 gives aeroplanes left-hand and lists runway directions next to the helicopter circuit'}
def read(path):
    t = open(path, encoding='utf-8').read()
    return re.sub(r'\s+', ' ', re.sub(r' T[A-Z_]+;[A-Za-z_:.0-9]+;\d+', '', t))
def main(ad2dir, out):
    res = {}
    for f in sorted(glob.glob(os.path.join(ad2dir, '*.txt'))):
        icao = os.path.basename(f)[:4]
        t = read(f); d = {}
        for m in re.finditer(r'Runways?\s+' + LST + r'\s*(?:[-–—:;,]|is|are)?\s*(?:flown |both )?(?:\(?\s*)(' + HAND + ')', t, re.I):
            for r in re.findall(r'\d{2}[LRC]?', m.group(1)): d.setdefault(r, set()).add(hv(m.group(2)))
        for m in re.finditer('(' + HAND + r')\s*(?:circuits?|patterns?)?\s*(?:on|to|for)\s+runways?\s+' + LST, t, re.I):
            for r in re.findall(r'\d{2}[LRC]?', m.group(4)): d.setdefault(r, set()).add(hv(m.group(1)))
        d = {k: list(v)[0] for k, v in d.items() if len(v) == 1}
        if d: res[icao] = d
    for k, v in OVERRIDES.items():
        if v is None: res.pop(k, None)
        elif len(k) == 4: res[k] = dict(v)
    info = {}
    for k, v in HEIGHTS.items(): info.setdefault(k, {})['h'] = v
    for k, v in NOTES.items(): info.setdefault(k, {})['n'] = v
    for k, v in NODRAW.items(): info.setdefault(k, {})['x'] = v
    info = {k: v for k, v in info.items() if k in res}
    meta = {'built': '2026-12-05', 'airac': '2612', 'values': 'L = left-hand, R = right-hand, V = variable / decided by ATC; "*" = every runway',
            'source': 'UK AIP AD 2.20 / AD 2.22, AIRAC 2612',
            'info': 'h = fixed-wing circuit height as published (per runway when a dict), n = short AIP notes, x = not drawn (ambiguous)'}
    js = ('/* Published circuit direction per runway (generated by server/build-uk-circuits.py from UK AIP AD 2.20 / 2.22, AIRAC 2612; do not edit by hand).\n'
          ' * Only where the AIP names the runway. No entry = not published here: "Check with airfield". NOT FOR NAVIGATION. */\n'
          'window.UK_CIRCUITS=' + json.dumps({'meta': meta, 'ad': res, 'info': info}, separators=(',', ':'), sort_keys=True) + ';\n')
    open(out, 'w', encoding='utf-8').write(js)
    print(len(res), 'aerodromes')
main(sys.argv[1], sys.argv[2])
