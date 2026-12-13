import json
from pathlib import Path
import unittest


class PreTakeoverHistoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(__file__).resolve().parents[3]

    def test_monaco_pre_takeover_history_complete_and_bounded(self) -> None:
        scen = json.loads(
            (self.root / "content" / "scenarios" / "hist-2022-monaco-01" / "scenario.json").read_text(
                encoding="utf-8"
            )
        )
        hist = scen.get("preTakeoverHistory")
        self.assertIsNotNone(hist)
        self.assertEqual(hist["provenance"], "observed")
        self.assertEqual(hist["upToLap"], 15)
        self.assertEqual(len(hist["stints"]), 26)
        self.assertGreaterEqual(len(hist["pitStops"]), 8)
        laps = hist["laps"]
        self.assertEqual(len(laps), 300)  # 20 cars * 15 laps
        self.assertTrue(all(1 <= r["lap"] <= 15 for r in laps))
        l15_order = [r["driverId"] for r in sorted([x for x in laps if x["lap"] == 15], key=lambda x: x["position"])]
        self.assertEqual(l15_order[:6], ["drv-lec", "drv-sai", "drv-per", "drv-ver", "drv-nor", "drv-rus"])
        self.assertEqual(hist["flagSpans"][0]["type"], "sc")

    def test_hungary_pre_takeover_history_and_dry_rule_boundary(self) -> None:
        scen = json.loads(
            (self.root / "content" / "scenarios" / "hist-2022-hungary-01" / "scenario.json").read_text(
                encoding="utf-8"
            )
        )
        hist = scen.get("preTakeoverHistory")
        self.assertIsNotNone(hist)
        self.assertEqual(hist["provenance"], "observed")
        self.assertEqual(hist["upToLap"], 37)
        self.assertGreaterEqual(len(hist["pitStops"]), 22)
        laps = hist["laps"]
        self.assertEqual(len(laps), 740)  # 20 cars * 37 laps
        self.assertTrue(all(1 <= r["lap"] <= 37 for r in laps))
        l37_order = [r["driverId"] for r in sorted([x for x in laps if x["lap"] == 37], key=lambda x: x["position"])]
        self.assertEqual(l37_order[:6], ["drv-lec", "drv-rus", "drv-sai", "drv-ver", "drv-ham", "drv-per"])

        cars_by_id = {c["driverId"]: c for c in scen["initialCars"]}
        # Ferrari & Hamilton M->M owe second compound; Red Bull & Russell S->M already have two compounds
        self.assertEqual(cars_by_id["drv-lec"]["usedDryCompounds"], ["M"])
        self.assertEqual(cars_by_id["drv-sai"]["usedDryCompounds"], ["M"])
        self.assertEqual(cars_by_id["drv-ham"]["usedDryCompounds"], ["M"])
        self.assertEqual(cars_by_id["drv-ver"]["usedDryCompounds"], ["M", "S"])
        self.assertEqual(cars_by_id["drv-rus"]["usedDryCompounds"], ["M", "S"])
        # Authentic L38 allocation: Ferrari & HAM already spent both race Mediums -> 0 M available
        self.assertEqual(sum(1 for s in cars_by_id["drv-lec"]["tyreInventory"] if s["compound"] == "M" and s["available"]), 0)
        self.assertEqual(sum(1 for s in cars_by_id["drv-sai"]["tyreInventory"] if s["compound"] == "M" and s["available"]), 0)
        self.assertEqual(sum(1 for s in cars_by_id["drv-ham"]["tyreInventory"] if s["compound"] == "M" and s["available"]), 0)
        self.assertGreaterEqual(sum(1 for s in cars_by_id["drv-ver"]["tyreInventory"] if s["compound"] == "M" and s["available"]), 1)

    def test_danube_synthetic_pre_takeover_history_complete(self) -> None:
        scen = json.loads(
            (self.root / "content" / "scenarios" / "syn-danube-gp-01" / "scenario.json").read_text(
                encoding="utf-8"
            )
        )
        hist = scen.get("preTakeoverHistory")
        self.assertIsNotNone(hist)
        self.assertEqual(hist["provenance"], "synthetic")
        self.assertEqual(hist["upToLap"], 35)
        self.assertEqual(len(hist["stints"]), 40)
        self.assertEqual(len(hist["pitStops"]), 20)
        self.assertEqual(len(hist["laps"]), 700)


if __name__ == "__main__":
    unittest.main()
