import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "geometry"))

from import_mit_circuit_geojson import build_offset_pit_lane, project_geojson_ring  # noqa: E402


class MitGeometryImportTests(unittest.TestCase):
    def test_projects_and_builds_pit_lane_within_canvas_bounds(self) -> None:
        # Synthetic rectangle around Monaco lat/lon coordinates
        coords = [
            [7.4210, 43.7330],
            [7.4210, 43.7380],
            [7.4290, 43.7380],
            [7.4290, 43.7330],
            [7.4210, 43.7330],
            [7.4210, 43.7350],
            [7.4250, 43.7360],
            [7.4270, 43.7340],
        ]
        pts = project_geojson_ring(coords, sf_index=0, num_samples=24)
        self.assertEqual(len(pts), 24)
        for p in pts:
            self.assertGreaterEqual(p["x"], 89.9)
            self.assertLessEqual(p["x"], 510.1)
            self.assertGreaterEqual(p["y"], 35.9)
            self.assertLessEqual(p["y"], 336.1)

        pit = build_offset_pit_lane(pts, circuit_length_m=3337.0, entry_m=3120.0, exit_m=270.0)
        self.assertEqual(len(pit), 8)

    def test_rotation_deg_projects_cleanly_within_custom_box(self) -> None:
        coords = [
            [7.4210, 43.7330],
            [7.4210, 43.7380],
            [7.4290, 43.7380],
            [7.4290, 43.7330],
            [7.4210, 43.7330],
            [7.4210, 43.7350],
            [7.4250, 43.7360],
            [7.4270, 43.7340],
        ]
        pts = project_geojson_ring(
            coords,
            sf_index=0,
            num_samples=32,
            rotation_deg=28.0,
            box_min_x=24.0,
            box_max_x=576.0,
            box_min_y=24.0,
            box_max_y=336.0,
        )
        self.assertEqual(len(pts), 32)
        for p in pts:
            self.assertGreaterEqual(p["x"], 23.9)
            self.assertLessEqual(p["x"], 576.1)
            self.assertGreaterEqual(p["y"], 23.9)
            self.assertLessEqual(p["y"], 336.1)

        hungary_pit = build_offset_pit_lane(
            pts,
            circuit_length_m=4381.0,
            entry_m=4040.0,
            exit_m=380.0,
            offset_px=15.0,
        )
        self.assertEqual(len(hungary_pit), 8)


if __name__ == "__main__":
    unittest.main()
