"""MEF rule tests: python3 tests/py/test_mef.py  (no data downloads needed)."""
import importlib.util, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location('build_mef', os.path.join(ROOT, 'server', 'build-mef.py'))
sys.argv = ['x', '', '', '']
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
ok = 0
def t(name, cond):
    global ok
    if not cond: print('FAIL', name); sys.exit(1)
    ok += 1; print('ok  ', name)
t('round up to the next 100 ft', M.ceil100(1101) == 1200 and M.ceil100(1150.4) == 1200)
t('an exact hundred is not rounded up', M.ceil100(1200) == 1200 and M.ceil100(1200.0000001) == 1200)
t('terrain (OS Terrain 50, bare earth): + 300 ft unknown features + 100 ft error', M.mef_value(789, None) == (1200, 'terrain'))
t('ref1 51.5N 1.5W-1.0W: terrain 789 ft vs mast 991 ft AMSL -> 1,200 ft (ref1 reads 1 2)', M.mef_value(789, 991) == (1200, 'terrain'))
t('ref1 51.5N 1.0W-0.5W: terrain 874 ft vs turbine 890 ft -> 1,300 ft (ref1 reads 1 3)', M.mef_value(874, 890) == (1300, 'terrain'))
t('obstacle-highest: top AMSL + 100 ft error only', M.mef_value(300, 1089) == (1200, 'obstacle'))
t('DSM (Copernicus GLO-30, includes trees and buildings): + 300 ft, no extra error', M.mef_value(855, None, dsm=True) == (1200, 'terrain'))
t('exact multiple after the allowance stays', M.mef_value(800, None) == (1200, 'terrain'))
mef = open(os.path.join(ROOT, 'data', 'chart-mef.js')).read()
D = json.loads(re.search(r'window.CHART_MEF = (.*);\s*$', mef, re.S).group(1))
q = {(r[0], r[1]): r for r in D['q']}
t('built data matches ref1: 1,200 ft at 51.5N 1.5W', q[(51.5, -1.5)][2] == 1200)
t('built data matches ref1: 1,300 ft at 51.5N 1.0W', q[(51.5, -1.0)][2] == 1300)
t('Ben Nevis square: 4,413 ft + 400 -> 4,900 ft', q[(56.5, -5.5)][2] == 4900)
t('squares with land in Ireland get no figure (no UK obstacle data there)', all((s[0], s[1]) not in q for s in D['skipped']))
print(f'\n{ok} passed')
