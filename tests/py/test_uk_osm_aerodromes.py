"""Tests for server/uk_osm_aerodromes.py (OpenStreetMap aerodrome layouts). Run: python3 tests/py/test_uk_osm_aerodromes.py"""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'server'))
import uk_osm_aerodromes as U

APT = [['EGXX', 'Testfield', 51.0, -1.0, 'small', 90, 100, 0], [None, 'Glebe Farm', 52.0, -1.0, 'small', 90, 100, 0]]
def way(i, tags, pts): return {'type': 'way', 'id': i, 'tags': tags, 'geometry': [{'lat': a, 'lon': b} for a, b in pts]}
SQ = [(51.0, -1.0), (51.0, -0.999), (51.001, -0.999), (51.001, -1.0), (51.0, -1.0)]


class T(unittest.TestCase):
    def test_douglas_peucker_drops_collinear_points_keeps_corners(self):
        pts = [[51.0, -1.0], [51.0, -0.9995], [51.0, -0.999], [51.001, -0.999]]
        out = U.dp(pts, 1.5)
        self.assertEqual(out, [[51.0, -1.0], [51.0, -0.999], [51.001, -0.999]])

    def test_ring_simplify_drops_closing_point_and_tiny_rings(self):
        r = U.simplify_ring([list(p) for p in SQ], 1.0)
        self.assertEqual(len(r), 4)
        self.assertIsNone(U.simplify_ring([[51, -1], [51, -1.1], [51, -1]], 1.0))

    def test_join_ways_into_a_ring(self):
        a = [[0, 0], [0, 1], [1, 1]]; b = [[1, 1], [1, 0], [0, 0]]
        r = U.join_ways([a, b])
        self.assertEqual(len(r), 1); self.assertEqual(r[0][0], r[0][-1])

    def test_surface_and_width(self):
        self.assertEqual(U.surf_class({'surface': 'asphalt'}), 'p')
        self.assertEqual(U.surf_class({'surface': 'grass'}), 'g')
        self.assertEqual(U.surf_class({}), 'u')          # not mapped: never assumed hard
        self.assertEqual(U.width_m({'width': '18'}), 18.0)
        self.assertIsNone(U.width_m({'width': '900'}))
        self.assertIsNone(U.width_m({}))

    def test_build_assigns_to_nearest_aerodrome_and_encodes_deltas(self):
        els = [way(1, {'aeroway': 'taxiway', 'ref': 'A', 'surface': 'asphalt', 'width': '15'}, [(51.0005, -1.0), (51.0005, -0.998)]),
               way(2, {'aeroway': 'taxiway', 'ref': 'Alpha'}, [(51.0005, -1.0), (51.0005, -0.998)]),       # long ref: no label
               way(3, {'aeroway': 'apron'}, SQ), way(4, {'building': 'hangar'}, SQ),
               way(5, {'aeroway': 'aerodrome', 'name': 'Testfield'}, [(50.99, -1.01), (50.99, -0.98), (51.01, -0.98), (51.01, -1.01), (50.99, -1.01)]),
               {'type': 'node', 'id': 6, 'tags': {'aeroway': 'holding_position', 'ref': 'A1'}, 'lat': 51.0005, 'lon': -0.999},
               way(7, {'aeroway': 'taxiway', 'ref': 'Z'}, [(60.0, -3.0), (60.0, -2.99)])]               # nowhere near an aerodrome
        data, stats = U.build(APT, U.extract(els), '2026-12-04T00:00:00Z')
        self.assertEqual(list(data['ad']), ['EGXX'])
        e = data['ad']['EGXX']
        self.assertEqual(e['o'], [5100000, -100000])
        self.assertEqual([t[0] for t in e['t']], ['A', ''])
        self.assertEqual(e['t'][0][1], 'p'); self.assertEqual(e['t'][0][2], 15)
        self.assertEqual(e['t'][0][3], [50, 0, 0, 200])             # first point relative to the origin, then the step to the next
        self.assertEqual(len(e['a']), 1); self.assertEqual(len(e['h']), 1); self.assertEqual(len(e['b']), 1)
        self.assertEqual(e['p'][0][0], 'A1')

    def test_aerodrome_without_icao_is_keyed_by_name_and_position(self):
        self.assertEqual(U.key_of(APT[1]), '@Glebe Farm@52.000,-1.000')

    def test_hangars_too_small_are_dropped(self):
        tiny = [(51.0, -1.0), (51.0, -0.99997), (51.00002, -0.99997), (51.00002, -1.0), (51.0, -1.0)]
        data, _ = U.build(APT, U.extract([way(1, {'building': 'hangar'}, tiny)]))
        self.assertEqual(data['ad'], {})

    def test_generated_file_is_marked_not_official(self):
        p = os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'uk-aerodromes.js')
        head = open(p, encoding='utf-8').read(700)
        self.assertIn('NOT OFFICIAL', head); self.assertIn('ODbL', head); self.assertIn('Check with airfield', head)


if __name__ == '__main__':
    unittest.main()
