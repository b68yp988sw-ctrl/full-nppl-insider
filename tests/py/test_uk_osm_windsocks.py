"""Tests for server/uk_osm_windsocks.py. Run: python3 tests/py/test_uk_osm_windsocks.py"""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'server'))
import uk_osm_windsocks as U

APT = [['EGXX', 'Testfield', 51.0, -1.0, 'small', 90, 100, 0],
       ['EGYY', 'Other', 52.0, -1.5, 'small', 90, 100, 0]]
# a 1 km-ish square boundary around EGXX
BOUND = {'EGXX': [[(50.995, -1.008), (50.995, -0.992), (51.005, -0.992), (51.005, -1.008)]]}


def node(i, lat, lon, **tags):
    t = {'aeroway': 'windsock'}; t.update(tags)
    return {'type': 'node', 'id': i, 'lat': lat, 'lon': lon, 'tags': t}


class T(unittest.TestCase):
    def test_inside_boundary_is_kept_outside_is_dropped(self):
        els = [node(1, 51.001, -1.0), node(2, 51.02, -1.0)]  # 2 is ~2.2 km north, outside
        data, sk = U.build(APT, els, BOUND)
        self.assertEqual(list(data['ad']), ['EGXX'])
        self.assertEqual(data['ad']['EGXX'], [[51.001, -1.0, 1]])
        self.assertEqual(sk['outside'], 1)

    def test_no_boundary_keeps_only_within_600_m(self):
        els = [node(1, 52.001, -1.5), node(2, 52.01, -1.5)]  # ~111 m and ~1.1 km
        data, sk = U.build(APT, els, {})
        self.assertEqual(data['ad']['EGYY'], [[52.001, -1.5, 1]])
        self.assertNotIn('EGXX', data['ad'])
        self.assertEqual(sk['far'], 1)

    def test_approximate_or_relocated_notes_are_dropped(self):
        els = [node(1, 51.001, -1.0, note='location approximate'),
               node(2, 51.001, -1.0, note='This will have been re-located. Exact location to be established'),
               node(3, 51.001, -1.0, description='Approximate location')]
        data, sk = U.build(APT, els, BOUND)
        self.assertEqual(data['ad'], {})
        self.assertEqual(sk['uncertain'], 3)

    def test_survey_source_is_not_treated_as_uncertain(self):
        els = [node(1, 51.001, -1.0, source='survey')]
        data, sk = U.build(APT, els, BOUND)
        self.assertEqual(sk['uncertain'], 0)
        self.assertEqual(data['ad']['EGXX'][0][2], 1)

    def test_manual_exclusions_are_honoured(self):
        nid = next(iter(U.EXCLUDE_IDS))
        els = [node(nid, 51.001, -1.0)]
        data, sk = U.build(APT, els, BOUND)
        self.assertEqual(data['ad'], {})
        self.assertEqual(sk['excluded'], 1)

    def test_ways_and_untagged_nodes_are_ignored(self):
        els = [{'type': 'way', 'id': 9, 'tags': {'aeroway': 'windsock'}, 'geometry': [{'lat': 51.0, 'lon': -1.0}]},
               {'type': 'node', 'id': 10, 'lat': 51.001, 'lon': -1.0, 'tags': {'aeroway': 'taxiway'}}]
        data, sk = U.build(APT, els, BOUND)
        self.assertEqual(data['ad'], {})

    def test_generated_file_is_marked_not_official(self):
        p = os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'uk-windsocks.js')
        with open(p, encoding='utf-8') as f: head = f.read(800)
        self.assertIn('NOT OFFICIAL', head)
        self.assertIn('ODbL', head)
        self.assertIn('Precise point positions only', head)
        self.assertIn('Check with airfield', head)


    def test_v68_excluded_ids_stay_out_and_the_key_matches_javascript(self):
        self.assertEqual(len(U.V68_EXCLUDED), 21)
        self.assertTrue(set(U.V68_EXCLUDED) <= set(U.EXCLUDE_IDS))
        self.assertEqual(U.key_of([None, 'Crossmaglen Airstrip', 54.0625, -6.5593]), '@Crossmaglen Airstrip@54.063,-6.559')

    def test_uncertain_windsock_tags_are_left_out(self):
        for t in ({'fixme': 'move'}, {'note': 'approximate position'}, {'disused': 'yes'}):
            self.assertTrue(U.uncertain(dict(t, aeroway='windsock')), t)
        self.assertFalse(U.uncertain({'aeroway': 'windsock'}))


if __name__ == '__main__':
    unittest.main()
