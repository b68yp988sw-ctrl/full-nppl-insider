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

    # ---- v68: strips, uncertain features, buildings ----
    def test_key_matches_javascript_toFixed_on_an_exact_tie(self):
        # Crossmaglen Airstrip is at 54.0625: JavaScript's toFixed(3) gives 54.063, Python's %.3f gives 54.062 (round to even)
        self.assertEqual(U.fixed3(54.0625), '54.063'); self.assertEqual(U.fixed3(-6.5593), '-6.559'); self.assertEqual(U.fixed3(-0.0003), '-0.000')
        self.assertEqual(U.key_of([None, 'Crossmaglen Airstrip', 54.0625, -6.5593]), '@Crossmaglen Airstrip@54.063,-6.559')

    def test_unsure_features_are_left_out(self):
        for t in ({'disused': 'yes'}, {'abandoned:aeroway': 'taxiway'}, {'construction': 'yes'}, {'proposed:aeroway': 'apron'}, {'fixme': 'position approximate'}):
            self.assertTrue(U.unsure(t), t)
        self.assertFalse(U.unsure({'aeroway': 'taxiway', 'ref': 'A', 'surface': 'asphalt'}))
        self.assertIsNone(U.classify({'tags': {'aeroway': 'taxiway', 'disused': 'yes'}}))

    def test_an_outline_flagged_check_boundary_still_counts_but_a_disused_one_does_not(self):
        self.assertFalse(U.unsure_boundary({'aeroway': 'aerodrome', 'fixme': 'check boundary'}))
        self.assertTrue(U.unsure_boundary({'aeroway': 'aerodrome', 'disused': 'yes'}))

    def test_a_house_beside_the_runway_is_not_an_airfield_building(self):
        ring = [(51.0001, -1.0), (51.0001, -0.9995), (51.0004, -0.9995), (51.0004, -1.0), (51.0001, -1.0)]   # about 35 m x 33 m, 25 m from the line
        rwy = [((51.0, -1.001), (51.0, -0.998))]
        self.assertFalse(U.building_ok({'building': 'house'}, ring, [], rwy))
        self.assertFalse(U.building_ok({'building': 'yes'}, ring, [], rwy), 'a plain building=yes with no outline is usually a house')
        self.assertFalse(U.building_ok({'building': 'barn', 'addr:housenumber': '4'}, ring, [], rwy))
        self.assertTrue(U.building_ok({'building': 'hangar'}, ring, [], rwy))
        self.assertTrue(U.building_ok({'building': 'barn'}, ring, [], rwy))
        self.assertFalse(U.building_ok({'building': 'barn'}, ring, [], []), 'no outline and no runway line: nothing generic')
        far = [((51.01, -1.001), (51.01, -0.998))]
        self.assertFalse(U.building_ok({'building': 'barn'}, ring, [], far), 'more than 120 m from the runway')

    def test_inside_the_mapped_outline_a_plain_building_counts_if_big_enough(self):
        ring = [(51.0001, -1.0), (51.0001, -0.9995), (51.0004, -0.9995), (51.0004, -1.0), (51.0001, -1.0)]
        outline = [[(50.999, -1.002), (50.999, -0.997), (51.001, -0.997), (51.001, -1.002), (50.999, -1.002)]]
        self.assertTrue(U.building_ok({'building': 'yes'}, ring, outline, []))
        tiny = [(51.0001, -1.0), (51.0001, -0.99995), (51.00012, -0.99995), (51.00012, -1.0), (51.0001, -1.0)]
        self.assertFalse(U.building_ok({'building': 'yes'}, tiny, outline, []))

    def test_extract_buildings_skips_disused_and_unclosed(self):
        els = [way(1, {'building': 'yes'}, SQ), way(2, {'building': 'yes', 'disused': 'yes'}, SQ), way(3, {'building': 'yes'}, SQ[:3]), way(4, {'highway': 'service'}, SQ)]
        self.assertEqual([b['id'] for b in U.extract_buildings(els)], ['w1'])

    def test_a_strip_beside_a_big_airport_takes_none_of_the_airports_features(self):
        apts = [['EGXX', 'Testfield', 51.0, -1.0, 'large', 90, 100, 0], [None, 'Glebe Farm', 51.0, -0.98, 'strip', 0, 0, 0]]   # about 1.4 km apart
        tw = way(9, {'aeroway': 'taxiway', 'ref': 'A'}, [(51.0, -0.99), (51.0, -0.9895)])      # 750 m from the strip, 700 m from the airport
        data, _ = U.build(apts, U.extract([tw]), strip_keys=[U.key_of(apts[1])])
        self.assertNotIn(U.key_of(apts[1]), data['ad']); self.assertIn('EGXX', data['ad'])

    def test_seg_distance(self):
        self.assertAlmostEqual(U.seg_dist_m((51.0, -1.0), (51.001, -1.001), (51.001, -0.999)), 111.32, delta=1)

    def test_generated_file_is_marked_not_official(self):
        p = os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'uk-aerodromes.js')
        head = open(p, encoding='utf-8').read(700)
        self.assertIn('NOT OFFICIAL', head); self.assertIn('ODbL', head); self.assertIn('Check with airfield', head)


if __name__ == '__main__':
    unittest.main()
