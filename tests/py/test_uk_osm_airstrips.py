"""Tests for server/uk_osm_airstrips.py (v66). Run: python3 tests/py/test_uk_osm_airstrips.py"""
import json, os, re, sys, unittest
HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, '..', '..', 'server'))
import uk_osm_airstrips as U

CHART = [['EGXX', 'Testfield', 51.0, -1.0, 'civil', 90, 100, 0],
         ['', 'Popham', 51.2, -1.2, 'civil', 80, 550, 0]]


def ad(i, lat, lon, kind='aerodrome', **tags):
    t = {'aeroway': kind}; t.update(tags)
    return {'type': 'node', 'id': i, 'lat': lat, 'lon': lon, 'tags': t}


def way(i, a, b, **tags):
    t = {'aeroway': 'runway'}; t.update(tags)
    return {'type': 'way', 'id': i, 'tags': t, 'geometry': [{'lat': a[0], 'lon': a[1]}, {'lat': b[0], 'lon': b[1]}]}


def run(osm, rw=(), oa=()):
    return U.build(list(osm), list(rw), list(oa), CHART)


class Dedupe(unittest.TestCase):
    def test_same_icao_is_a_duplicate_however_far(self):
        rows, rw, sk = run([ad(1, 51.5, -1.5, name='Somewhere Else', icao='EGXX')])
        self.assertEqual(rows, []); self.assertIn('same ICAO code', sk[0]['why'])

    def test_within_1_km_is_a_duplicate_even_with_another_name(self):
        rows, rw, sk = run([ad(1, 51.005, -1.0, name='Big Field Airstrip')])  # ~560 m
        self.assertEqual(rows, []); self.assertIn('within', sk[0]['why'])

    def test_within_3_km_with_a_similar_name_is_a_duplicate(self):
        rows, rw, sk = run([ad(1, 51.22, -1.2, name='Popham Airfield')])  # ~2.2 km
        self.assertEqual(rows, []); self.assertIn('similar name', sk[0]['why'])

    def test_within_3_km_with_a_different_name_is_kept(self):
        rows, rw, sk = run([ad(1, 51.22, -1.2, name='Bushy Farm Airstrip')])
        self.assertEqual([r[1] for r in rows], ['Bushy Farm Airstrip'])

    def test_openaip_closed_entry_drops_it(self):
        oa = [{'properties': {'name': 'OLDFIELD', 'type': 8}, 'geometry': {'coordinates': [-2.0, 52.0]}}]
        rows, rw, sk = run([ad(1, 52.001, -2.0, name='Oldfield Airfield')], oa=oa)
        self.assertEqual(rows, []); self.assertIn('closed', sk[0]['why'])

    def test_aerodrome_and_airstrip_for_the_same_field_become_one(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, kind='airstrip', name='Hill Farm Airstrip'),
                            ad(2, 53.002, -2.0, name='Hill Farm', ele='120')])
        self.assertEqual(len(rows), 1); self.assertEqual(rows[0][8]['id'], 'n2')


class Quality(unittest.TestCase):
    def test_unnamed_disused_doubted_model_military_and_islands_are_left_out(self):
        osm = [ad(1, 53.0, -2.0),
               ad(2, 53.1, -2.0, name='Old Strip', disused='yes'),
               ad(3, 53.2, -2.0, name='Maybe Strip', note='might well be disused'),
               ad(4, 53.3, -2.0, name='Vale Model Flying Club'),
               ad(5, 53.4, -2.0, name='RAF Somewhere'),
               ad(6, 49.2, -2.2, name='Jersey Airport'),
               ad(7, 53.5, -2.0, name='Fuzzy Strip', fixme='position=approximative')]
        rows, rw, sk = run(osm)
        self.assertEqual(rows, []); self.assertEqual(len(sk), 7)

    def test_new_model_farm_is_a_farm_name_not_a_model_field(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, name='New Model Farm Airstrip')])
        self.assertEqual(len(rows), 1)


class Fields(unittest.TestCase):
    def test_no_field_is_invented(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, name='Bare Strip')])
        r = rows[0]
        self.assertEqual(r[:8], ['', 'Bare Strip', 53.0, -2.0, 'strip', None, 0, 0])
        self.assertEqual(r[8], {'s': 'osm', 'id': 'n1'})
        self.assertEqual(rw, {})

    def test_tagged_fields_are_kept(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, name='Tagged Strip', ele='100', surface='grass', frequency='135.48')])
        r = rows[0]
        self.assertEqual(r[6], 328); self.assertEqual(r[8]['f'], '135.480'); self.assertEqual(r[8]['sf'], 'grass')

    def test_type_only_from_tags_or_name(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, name='Kite Hill Gliding Club'), ad(2, 54.0, -2.0, name='Moor Microlight Airfield'),
                            ad(3, 55.0, -2.0, name='Green Farm', sport='ultralight_aviation'), ad(4, 56.0, -2.0, name='Plain Farm Strip')])
        self.assertEqual({r[1]: r[4] for r in rows}, {'Kite Hill Gliding Club': 'glider', 'Moor Microlight Airfield': 'ul',
                                                       'Green Farm': 'ul', 'Plain Farm Strip': 'strip'})

    def test_bad_elevation_and_frequency_are_left_out(self):
        rows, rw, sk = run([ad(1, 53.0, -2.0, name='Odd Strip', ele='about 100', frequency='safetycom')])
        self.assertEqual(rows[0][6], 0); self.assertNotIn('f', rows[0][8])

    def test_runway_line_only_with_a_matching_designator(self):
        a = (53.0, -2.0)
        osm = [ad(1, 53.0, -2.0, name='Runway Farm')]
        good = way(10, (52.9978, -2.0), (53.0022, -2.0), ref='18-36', surface='grass')    # ~490 m north-south, "18-36"
        wrong = way(11, (53.0, -2.0040), (53.0, -1.9960), ref='18/36')                   # east-west but says 18/36
        none = way(12, (53.0, -2.0040), (53.0, -1.9960))                                 # no designator
        rows, rw, sk = run(osm, rw=[good, wrong, none])
        k = U.key_of(rows[0])
        self.assertEqual([w[0] for w in rw[k]['r']], ['18/36'])
        self.assertEqual(rw[k]['r'][0][5], 'grass'); self.assertEqual(rows[0][8]['rw'], ['18/36'])
        self.assertEqual(rows[0][5], 0)


class Data(unittest.TestCase):
    def setUp(self):
        s = open(os.path.join(HERE, '..', '..', 'data', 'uk-airstrips.js'), encoding='utf-8').read()
        self.D = json.loads(s[s.index('{'): s.rstrip().rstrip(';').rindex('}') + 1])

    def test_abergavenny_is_present(self):
        a = [r for r in self.D['apt'] if r[1].startswith('Abergavenny')]
        self.assertEqual(len(a), 1)
        self.assertEqual(a[0][8]['id'], 'n6183506015')
        self.assertAlmostEqual(a[0][2], 51.79453, places=4); self.assertAlmostEqual(a[0][3], -2.9938, places=4)

    def test_label(self):
        self.assertEqual(self.D['meta']['label'], U.LABEL)
        self.assertIn('PPR (prior permission required) likely, Check with airfield', U.LABEL)


if __name__ == '__main__':
    unittest.main()
