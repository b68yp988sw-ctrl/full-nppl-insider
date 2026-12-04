"""Unit tests for the UK AIP AD 2.18 / ENR parsers. Run: python3 tests/py/test_uk_aip_services.py"""
import os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'server'))
import uk_aip_services as SV
import aip_html_to_text as H

ROW = '<tr><td>{}</td><td>{}</td><td>{}</td><td>-</td><td>-</td><td>{}</td><td>-</td></tr>'
def page(icao, rows):
    return '<h4 id="%s-AD-2.18">AD 2.18</h4><table>' % icao + ''.join(ROW.format(*r) for r in rows) + '</table>'

def write(icao, rows):
    d = tempfile.mkdtemp(); p = os.path.join(d, icao + '.html'); open(p, 'w').write(page(icao, rows)); return p

ok = 0
# Shoreham-style: APP and TWR share 123.155, TWR also 125.405 'as directed', A/G radio
p = write('EGKA', [('APP', 'SHOREHAM APPROACH', '123.155 DOC 25 NM/10,000 FT.', 'HO'), ('TWR', 'SHOREHAM TOWER', '123.155', 'HO'),
                   ('', '', '125.405 DOC 10 NM/4000 FT.', 'As directed by ATC.'), ('ATIS', 'SHOREHAM INFORMATION', '130.980', 'HO'),
                   ('OTHER', 'SHOREHAM RADIO', '123.155 A/G frequency', 'As directed by ATC.')])
u = SV.aerodrome_units(SV.ad218(p, 'EGKA'))
assert u['aero'][:3] == ['Shoreham Tower', '123.155', 'TWR'], u; ok += 1
assert u['app'][:3] == ['Shoreham Approach', '123.155', 'APP'], u; ok += 1
# Heathrow-style: the VFR-designated frequency wins for zone calls
p = write('EGLL', [('RADAR', 'HEATHROW RADAR', '121.500 Emergency frequency O/R.', 'H24'),
                   ('', '', '125.625 VFR and Special VFR flights in the London CTR.', 'H24'), ('', '', '127.525 When instructed by ATC.', 'H24')])
assert SV.freq_for(SV.ad218(p, 'EGLL'), 'HEATHROW RADAR', 'zone')[0] == '125.625'; ok += 1
# two unrestricted frequencies and no VFR designation: blank, never a guess
p = write('EGXX', [('APP', 'X RADAR', '120.000', 'H24'), ('', '', '121.000', 'H24')])
f, why = SV.freq_for(SV.ad218(p, 'EGXX'), 'X RADAR', 'zone')
assert f == '' and 'no VFR designation' in why; ok += 1
# air/ground only aerodrome
p = write('EGTB', [('OTHER', 'WYCOMBE RADIO', '126.555 DOC 25 NM/4000 FT. A/G frequency.', '0900-1730')])
assert SV.aerodrome_units(SV.ad218(p, 'EGTB'))['aero'][:3] == ['Wycombe Radio', '126.555', 'A/G']; ok += 1
# AIRAC amendment mark-up: deleted text is dropped
assert '571520N' not in H.to_text('<ins class="AmdtInsertedAIRAC">571519N</ins><del class="AmdtDeletedAIRAC">571520N</del>'); ok += 1
p = write('EGYY', [('TWR', 'Y TOWER', '<ins>118.505</ins><del>118.500</del>', 'H24')])
assert SV.ad218(p, 'EGYY')[0]['f'] == '118.505'; ok += 1
# v5: ATIS from AD 2.18; AD 2.22 circuit altitude reference and the VFR route text (quoted, never paraphrased)
p = write('EGHI', [('APP', 'SOLENT RADAR', '120.230 DOC 50 NM/5500 FT.', 'H24'), ('TWR', 'SOUTHAMPTON TOWER', '118.205', 'H24'),
                   ('ATIS', 'SOUTHAMPTON INFORMATION', '130.880', 'HO')])
assert SV.atis_unit(SV.ad218(p, 'EGHI')) == ['Southampton Information', '130.880']; ok += 1
p = write('EGTK', [('ATIS', 'OXFORD ATIS', '136.230', 'HO')])
assert SV.atis_unit(SV.ad218(p, 'EGTK')) == ['Oxford ATIS', '136.230']; ok += 1
T = ('EGHI AD 2.22 FLIGHT PROCEDURES TRULES_PROC;RULES_PROC_ID;161 1 Circuits Unless flying a circling approach procedure, circuits shall normally be flown '
     'during daylight hours by propeller driven aircraft and helicopters at 1000 FT ALT and turbojet aircraft at 1500 FT ALT. 6 Visual Reference Points (VRP) '
     'VFR traffic requesting transit of the Southampton CTR routeing west-east or east-west can expect clearance subject to traffic as follows: West Route: '
     'Bishops Waltham VRP - Romsey VRP; East Route: Romsey VRP - Bishops Waltham VRP. Details of VRPs are available in the consolidated list. EGHI AD 2.23 X')
i = SV.ad222_info(T, 'EGHI')
assert i['cct'] == 'ALT' and i['vfr'].startswith('6 Visual Reference Points (VRP) VFR traffic requesting transit') and 'Details of VRPs' not in i['vfr'], i; ok += 1
assert SV.ad222_info('EGXX AD 2.22 FLIGHT PROCEDURES nothing here. EGXX AD 2.23', 'EGXX') == {}; ok += 1
# NATS AIS VRP list (CSV): degrees-minutes-seconds, several aerodromes per VRP
d = tempfile.mkdtemp(); c = os.path.join(d, 'v.csv')
open(c, 'w').write('VRP name,Latitude,Longitude,Associated Aerodrome,ICAO Code,Valid From\nBISHOPS WALTHAM,505717.00N,0011235.00W,SOUTHAMPTON,EGHI,02/10/2025\n'
                   'NEEDLES LIGHTHOUSE,503945N,0013529W,"BOURNEMOUTH, SOUTHAMPTON","EGHH, EGHI",02/10/2025\n')
v = SV.nats_vrps(c)
assert v['EGHI'][0] == ['Bishops Waltham', 50.95472, -1.20972] and v['EGHH'][0][0] == 'Needles Lighthouse' and len(v['EGHI']) == 2, v; ok += 1
print(ok, 'passed')
