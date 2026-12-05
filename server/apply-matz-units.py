"""Re-apply the ENR 2.2 para 2.4 MATZ controlling units (server/uk_aip_matz_units.json) to data/uk-chart-data.js without
a full rebuild. The full build (build-uk-chart-data.py) does the same step."""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uk_aip_matz
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fn = os.path.join(root, 'data', 'uk-chart-data.js')
t = open(fn, encoding='utf-8').read()
i = t.index('window.UK_CHART=') + len('window.UK_CHART=')
j = t.rindex(';\n')
d = json.loads(t[i:j])
mz = json.load(open(os.path.join(root, 'server', 'uk_aip_matz_units.json')))
ch = uk_aip_matz.apply(d['asp'], mz)
open(fn, 'w', encoding='utf-8').write(t[:i] + json.dumps(d, separators=(',', ':')) + t[j:])
for c in ch: print(c)
