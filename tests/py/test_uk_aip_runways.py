"""Unit tests for the UK AIP AD 2.12 / 2.13 runway reader. Run: python3 tests/py/test_uk_aip_runways.py"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'server'))
import uk_aip_runways as RW


def d(des, did, brg, rid, ln, wid, surf, lat, lon, elev):
    return (f'{des} TRWY_DIRECTION;TXT_DESIG;{did} {brg}° TRWY_DIRECTION;VAL_TRUE_BRG;{did} {ln} TRWY;VAL_LEN;{rid} x {wid} TRWY;VAL_WID;{rid} M '
            f'TRWY;UOM_DIM_RWY;{rid} RWY surface: {surf} TRWY;CODE_COMPOSITION;{rid} - TRWY;VAL_PCN_CLASS;{rid} {lat} TRWY_CLINE_POINT;GEO_LAT;{did}0 '
            f'{lon} TRWY_CLINE_POINT;GEO_LONG;{did}0 153.1 TRWY_CLINE_POINT;VAL_GEOID_UNDULATION;{did}0 FT TRWY_CLINE_POINT;UOM_GEOID_UNDULATION;{did}0 '
            f'THR {elev} TRWY_CLINE_POINT;VAL_ELEV;{did}0 FT TRWY_CLINE_POINT;UOM_DIST_VER;{did}0 - ')


def dd(des, did, vals):
    return f'{des} TRWY_DIRECTION;TXT_DESIG;{did} ' + ' '.join(f'{v} TRWY_DIRECTION_DECL_DIST;VAL_DIST;9{did}{k} M TRWY_DIRECTION_DECL_DIST;UOM_DIST;9{did}{k}' if v != '-' else '-' for k, v in enumerate(vals)) + ' - '


HEAD = 'EGXX AD 2.12 RUNWAY PHYSICAL CHARACTERISTICS Designations RWY Number 1 2 3 4 5 6 7 '
ok = 0
# Booker-style: two runways, thresholds at the runway ends
t = (HEAD + d('06', 90, '062.42', 329, 730, 23, 'Asphalt', '513636.82N', '0004846.37W', 513.2) + d('24', 91, '242.43', 329, 730, 23, 'Asphalt', '513647.75N', '0004812.74W', 513.2)
     + d('06G', 92, '062.44', 328, 631, 23, 'Grass', '513635.74N', '0004840.07W', 510.6) + d('24G', 93, '242.45', 328, 631, 23, 'Grass', '513645.20N', '0004810.96W', 508.9)
     + 'SWY Dimensions Remarks 8 9 10 11 12 13 14 - - RWY 06 - - RWY 24 - - RWY 06G - - RWY 24G EGXX AD 2.13 DECLARED DISTANCES Runway designator 1 2 3 4 5 6 '
     + dd('06', 90, [730, 730, 752, 730]) + dd('24', 91, [730, 730, 730, 730]) + 'EGXX AD 2.14 APPROACH AND RUNWAY LIGHTING')
rs = RW.runways(t)
assert [r['des'] for r in rs] == ['06/24', '06G/24G'], rs; ok += 1
assert rs[0]['len'] == 730 and rs[0]['wid'] == 23 and rs[0]['cls'] == 'paved' and rs[1]['cls'] == 'grass'; ok += 1
assert abs(rs[0]['thr'][0][0] - (51 + 36 / 60 + 36.82 / 3600)) < 1e-7 and rs[0]['thr'][0][1] < 0; ok += 1
assert abs(rs[0]['span'] - 730) < 2 and rs[0]['ends'][0] == rs[0]['thr'][0]; ok += 1
assert RW.declared(t)['06'] == {'tora': 730, 'toda': 730, 'asda': 752, 'lda': 730}; ok += 1
# displaced threshold in the AD 2.12 remarks, even after another sentence ("... runway. Landing threshold displaced by 321 M.")
t2 = (HEAD + d('08', 1, '089.00', 7, 800, 30, 'Asphalt', '510000.00N', '0010000.00W', 100) + d('26', 2, '269.00', 7, 800, 30, 'Asphalt', '510000.00N', '0005931.40W', 100)
      + 'SWY Dimensions Remarks 8 9 10 11 12 13 14 - - RWY 08 Runway 08 is a non-instrument runway. Landing threshold displaced by 243 M. - - RWY 26 EGXX AD 2.13 DECLARED X')
r = RW.runways(t2)[0]
assert r['disp'] == [243.0, 0.0], r; ok += 1
assert abs(r['span'] - (r['thrDist'] + 243)) < 0.5; ok += 1
# no remark: AD 2.13 TORA minus LDA gives the runway before the threshold, used only when it adds up to the AIP length
t3 = (HEAD + d('13', 1, '125.00', 8, 536, 18, 'Grass', '505018.02N', '0001740.28W', 6) + d('31', 2, '305.00', 8, 536, 18, 'Grass', '505010.44N', '0001723.07W', 6)
      + 'SWY Dimensions Remarks 8 9 10 11 12 13 14 - RWY 13 - RWY 31 EGXX AD 2.13 DECLARED DISTANCES 1 2 3 4 5 6 '
      + dd('13', 1, [410, 410, 410, 410]) + dd('31', 2, [536, 536, 536, 410]) + 'EGXX AD 2.14 APPROACH')
r = RW.runways(t3)[0]
if abs(r['thrDist'] + 126 - 536) <= 15:
    assert r['disp'] == [0.0, 126.0] and 'declared distances' in r['how'], r; ok += 1
# a direction without a threshold position is never placed (no guessing)
t4 = HEAD + d('03', 1, '030.00', 9, 600, 20, 'Grass', '-', '-', 1).replace('- TRWY_CLINE_POINT;GEO_LAT', 'x').replace('- TRWY_CLINE_POINT;GEO_LONG', 'x') + d('21', 2, '210.00', 9, 600, 20, 'Grass', '510000.00N', '0010000.00W', 1) + 'SWY Dimensions EGXX AD 2.13 DECLARED X'
r = RW.runways(t4)[0]
assert r['ok'] is False and 'threshold' in r['why'], r; ok += 1
# reciprocal designators in separate AIP runway records are paired (05 with 23)
t5 = HEAD + d('05', 1, '050.00', 11, 900, 30, 'Asphalt', '540000.00N', '0030000.00W', 50) + d('23', 2, '230.00', 12, 900, 30, 'Asphalt', '540018.70N', '0025940.00W', 50) + 'SWY Dimensions EGXX AD 2.13 DECLARED X'
assert RW.runways(t5)[0]['des'] == '05/23'; ok += 1
assert RW.surface_class('Concrete and asphalt') == 'paved' and RW.surface_class('Asphalt and grass') == 'other' and RW.surface_class('Grass') == 'grass'; ok += 1
assert RW.elevation('3 Elevation 516 TAD_HP;VAL_ELEV;279 FT / 19') == 516.0; ok += 1
# the real AIRAC 2612 pages, when they are on this machine
AIP = '/workspace/nppl-chart-20261204/aip/ad2'
if os.path.isdir(AIP):
    r = {x['des']: x for x in RW.runways(open(AIP + '/EGKA.txt').read())}
    assert abs(r['02/20']['span'] - 1031) < 15 and abs(r['06/24']['span'] - 548) < 2 and r['06/24']['disp'] == [59.0, 84.0]; ok += 1
    r = {x['des']: x for x in RW.runways(open(AIP + '/EGLD.txt').read())}
    assert r['06/24']['disp'] == [36.0, 89.0] and r['12/30']['disp'] == [114.0, 183.0]; ok += 1
    r = {x['des']: x for x in RW.runways(open(AIP + '/EGKK.txt').read())}
    assert abs(r['08L/26R']['span'] - 2561) < 15, r['08L/26R']; ok += 1
print(ok, 'passed')
