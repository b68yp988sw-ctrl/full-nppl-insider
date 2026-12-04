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
print(ok, 'passed')
