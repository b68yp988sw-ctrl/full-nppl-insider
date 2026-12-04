"""Check every aerodrome position and ICAO code the app uses (data/wx-airfields.js, data/airfields-detail.js) against
the UK AIP AD 2.2 aerodrome reference point (ARP), and the openAIP position. Prints a JSON report."""
import re, json, sys, glob, os, subprocess, math
from geographiclib.geodesic import Geodesic
G = Geodesic.WGS84
AIP = sys.argv[1]
def dms(s, h):
    v = int(s[:2]) + int(s[2:4]) / 60 + float(s[4:]) / 3600 if h in 'NS' else int(s[:3]) + int(s[3:5]) / 60 + float(s[5:]) / 3600
    return -v if h in 'SW' else v
wx = json.loads(subprocess.check_output(['node', '-e', "global.window=global;require('./data/wx-airfields.js');process.stdout.write(JSON.stringify(WX_AIRFIELDS))"]))
det = json.loads(subprocess.check_output(['node', '-e', "global.window=global;require('./data/airfields-detail.js');process.stdout.write(JSON.stringify(AIRFIELD_DETAIL))"]))
oa = {}
for c in ('gb', 'je', 'gg', 'im'):
    fn = os.path.join(AIP, '..', c + '_apt.geojson')
    if os.path.exists(fn):
        for f in json.load(open(fn))['features']:
            ic = f['properties'].get('icaoCode')
            if ic: oa[ic] = f['geometry']['coordinates']
rows = []
for r in wx:
    icao, name, lat, lon = r[0], r[1], r[3], r[4]
    fn = os.path.join(AIP, icao + '.txt')
    row = {'icao': icao, 'name': name, 'app': [lat, lon]}
    if os.path.exists(fn):
        t = open(fn).read()
        m = re.search(r'ARP coordinates and site at AD Lat: (\d{6}(?:\.\d+)?)([NS]) TAD_HP;GEO_LAT;\d+ Long: (\d{7}(?:\.\d+)?)([EW])', t)
        title = re.search(r'\b' + icao + r' - ([A-Z][^\n]{2,60}?) (?:AD 2|EG)', t)
        if m:
            a = (dms(m.group(1), m.group(2)), dms(m.group(3), m.group(4)))
            row['aip'] = [round(a[0], 6), round(a[1], 6)]
            row['app_vs_aip_m'] = round(G.Inverse(lat, lon, a[0], a[1])['s12'])
            if icao in det:
                row['detail_vs_aip_m'] = round(G.Inverse(det[icao]['lat'], det[icao]['lon'], a[0], a[1])['s12'])
        else:
            row['aip'] = None
    else:
        row['aip'] = 'no AD 2 page'
    if icao in oa:
        row['openaip_vs_aip_m'] = round(G.Inverse(oa[icao][1], oa[icao][0], *row['aip'])['s12']) if isinstance(row.get('aip'), list) else None
    rows.append(row)
print(json.dumps(rows))
