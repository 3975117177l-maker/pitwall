"""Offline importer for observed pre-takeover lap, pit-stop, and stint history.

Fetches public Ergast/Jolpica-F1 lap timing and pit-stop classifications
(CC BY-NC-SA 4.0) strictly in the offline Python pipeline outside TypeScript
workspaces, embedding `preTakeoverHistory` only into gated `licenseStatus: pending`
historical scenario prototypes.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

USER_AGENT = "pitwall-research/0.4 (offline-calibration)"

ERGAST_TO_PITWALL_ID: Dict[str, str] = {
    "leclerc": "drv-lec",
    "sainz": "drv-sai",
    "perez": "drv-per",
    "max_verstappen": "drv-ver",
    "norris": "drv-nor",
    "russell": "drv-rus",
    "alonso": "drv-alo",
    "ocon": "drv-oco",
    "hamilton": "drv-ham",
    "bottas": "drv-bot",
    "vettel": "drv-vet",
    "gasly": "drv-gas",
    "tsunoda": "drv-tsu",
    "kevin_magnussen": "drv-mag",
    "ricciardo": "drv-ric",
    "mick_schumacher": "drv-msc",
    "albon": "drv-alb",
    "stroll": "drv-str",
    "latifi": "drv-lat",
    "zhou": "drv-zho",
}

# Verified from FIA Race Lap Chart, FIA Pit Stop Summary, and Pirelli 2022 reviews.
# Each entry is [(start_lap, end_lap, compound, pit_at_start_or_None)].
MONACO_PRE_TAKEOVER_STINTS: Dict[str, List[Tuple[int, int, str, bool]]] = {
    "drv-lec": [(1, 15, "W", True)],
    "drv-sai": [(1, 15, "W", True)],
    "drv-per": [(1, 15, "W", True)],
    "drv-ver": [(1, 15, "W", True)],
    "drv-nor": [(1, 15, "W", True)],
    "drv-rus": [(1, 15, "W", True)],
    "drv-alo": [(1, 15, "W", True)],
    "drv-oco": [(1, 15, "W", True)],
    "drv-ham": [(1, 15, "W", False), (15, 15, "I", True)],  # boxed at L15 end
    "drv-bot": [(1, 15, "W", True)],
    "drv-vet": [(1, 6, "W", False), (7, 15, "I", True)],
    "drv-gas": [(1, 2, "W", False), (3, 15, "I", True)],
    "drv-tsu": [(1, 6, "W", False), (7, 15, "I", True)],
    "drv-mag": [(1, 15, "W", True)],
    "drv-ric": [(1, 15, "W", True)],
    "drv-msc": [(1, 4, "W", False), (5, 15, "I", True)],
    "drv-alb": [(1, 15, "W", True)],
    "drv-str": [(1, 2, "W", False), (3, 15, "I", True)],
    "drv-lat": [(1, 2, "W", False), (3, 15, "I", True)],
    "drv-zho": [(1, 15, "W", True)],
}

MONACO_ACTIVE_AT_TAKEOVER_COMPOUND: Dict[str, Tuple[str, int]] = {
    "drv-lec": ("W", 1),
    "drv-sai": ("W", 1),
    "drv-per": ("W", 1),
    "drv-ver": ("W", 1),
    "drv-nor": ("W", 1),
    "drv-rus": ("W", 1),
    "drv-alo": ("W", 1),
    "drv-oco": ("W", 1),
    "drv-ham": ("I", 16),  # entered takeover L16 on fresh I
    "drv-bot": ("W", 1),
    "drv-vet": ("I", 7),
    "drv-gas": ("I", 3),
    "drv-tsu": ("I", 7),
    "drv-mag": ("W", 1),
    "drv-ric": ("W", 1),
    "drv-msc": ("I", 5),
    "drv-alb": ("W", 1),
    "drv-str": ("I", 3),
    "drv-lat": ("I", 3),
    "drv-zho": ("W", 1),
}

HUNGARY_STINTS_TO_L37: Dict[str, List[Tuple[int, int, str, bool]]] = {
    "drv-lec": [(1, 21, "M", False), (22, 37, "M", True)],
    "drv-rus": [(1, 16, "S", False), (17, 37, "M", True)],
    "drv-sai": [(1, 17, "M", False), (18, 37, "M", True)],
    "drv-ver": [(1, 16, "S", False), (17, 37, "M", True)],
    "drv-ham": [(1, 19, "M", False), (20, 37, "M", True)],
    "drv-per": [(1, 18, "S", False), (19, 37, "M", True)],
    "drv-nor": [(1, 14, "S", False), (15, 37, "M", True)],
    "drv-ric": [(1, 15, "S", False), (16, 37, "M", True)],
    "drv-str": [(1, 14, "S", False), (15, 37, "M", True)],
    "drv-oco": [(1, 23, "M", False), (24, 37, "H", True)],
    "drv-vet": [(1, 15, "S", False), (16, 37, "M", True)],
    "drv-alo": [(1, 21, "M", False), (22, 37, "H", True)],
    "drv-gas": [(1, 16, "S", False), (17, 37, "M", True)],
    "drv-bot": [(1, 26, "M", False), (27, 37, "H", True)],
    "drv-msc": [(1, 21, "M", False), (22, 37, "H", True)],
    "drv-zho": [(1, 27, "M", False), (28, 37, "H", True)],
    "drv-lat": [(1, 18, "M", False), (19, 37, "M", True)],
    "drv-alb": [(1, 2, "S", False), (3, 21, "M", False), (22, 37, "M", True)],
    "drv-mag": [(1, 6, "M", False), (7, 35, "H", False), (36, 37, "M", True)],
    "drv-tsu": [(1, 13, "S", False), (14, 33, "M", False), (34, 37, "S", True)],
}


def parse_lap_time_ms(text: str) -> int:
    # Formats like "1:23.456" or "58.123"
    s = text.strip()
    if ":" in s:
        mins_str, sec_str = s.split(":", 1)
        return int(round((int(mins_str) * 60 + float(sec_str)) * 1000))
    return int(round(float(s) * 1000))


def parse_duration_ms(text: Optional[str]) -> Optional[int]:
    if not text:
        return None
    s = text.strip()
    if ":" in s:
        mins_str, sec_str = s.split(":", 1)
        return int(round((int(mins_str) * 60 + float(sec_str)) * 1000))
    return int(round(float(s) * 1000))


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_race_laps(year: int, round_num: int, max_lap: int) -> List[dict]:
    laps_out: List[dict] = []
    offset = 0
    limit = 100
    while True:
        url = f"https://api.jolpi.ca/ergast/f1/{year}/{round_num}/laps.json?limit={limit}&offset={offset}"
        data = fetch_json(url)
        mr = data["MRData"]
        races = mr["RaceTable"]["Races"]
        if not races:
            break
        batch = races[0].get("Laps", [])
        if not batch:
            break
        for lap_obj in batch:
            num = int(lap_obj["number"])
            if num <= max_lap:
                laps_out.append(lap_obj)
        total = int(mr.get("total", "0"))
        offset += limit
        max_seen = max((int(l["number"]) for l in batch), default=0)
        if offset >= total or max_seen > max_lap:
            break
    # Merge lap blocks split across pages by lap number
    merged: Dict[int, Dict[str, dict]] = {}
    for lap_obj in laps_out:
        num = int(lap_obj["number"])
        if num > max_lap:
            continue
        bucket = merged.setdefault(num, {})
        for t in lap_obj["Timings"]:
            bucket[t["driverId"]] = t
    return [
        {"number": num, "Timings": list(merged[num].values())}
        for num in sorted(merged.keys())
    ]


def fetch_race_pitstops(year: int, round_num: int, max_lap: int) -> List[dict]:
    url = f"https://api.jolpi.ca/ergast/f1/{year}/{round_num}/pitstops.json?limit=100"
    data = fetch_json(url)
    races = data["MRData"]["RaceTable"]["Races"]
    if not races:
        return []
    stops = races[0].get("PitStops", [])
    return [s for s in stops if int(s["lap"]) <= max_lap]


def compound_and_set_for_lap(
    driver_id: str,
    stints: List[Tuple[int, int, str, bool]],
    lap: int,
) -> Tuple[str, str, int]:
    short = driver_id.replace("drv-", "")
    for idx, (start_lap, end_lap, comp, _active) in enumerate(stints, start=1):
        if start_lap <= lap <= end_lap:
            return comp, f"{short}-hist-{idx}-{comp.lower()}", lap - start_lap + 1
    last_idx = len(stints)
    start_lap, _end_lap, comp, _ = stints[-1]
    return comp, f"{short}-hist-{last_idx}-{comp.lower()}", max(1, lap - start_lap + 1)


def build_pre_takeover_bundle(
    *,
    year: int,
    round_num: int,
    up_to_lap: int,
    stints_by_driver: Dict[str, List[Tuple[int, int, str, bool]]],
    neutralized_laps: set,
    flag_spans: List[dict],
    source_note: str,
    monaco_ham_l15_override: bool = False,
) -> Tuple[dict, Dict[str, int], Dict[str, dict]]:
    raw_laps = fetch_race_laps(year, round_num, up_to_lap)
    raw_stops = fetch_race_pitstops(year, round_num, up_to_lap)

    pit_laps_by_driver: Dict[str, set] = {}
    pit_records: List[dict] = []
    # Sort pit stops per driver cleanly
    for stop in raw_stops:
        drv = ERGAST_TO_PITWALL_ID.get(stop["driverId"])
        if not drv or drv not in stints_by_driver:
            continue
        lap = int(stop["lap"])
        pit_laps_by_driver.setdefault(drv, set()).add(lap)

        stints = stints_by_driver[drv]
        from_comp, _, _ = compound_and_set_for_lap(drv, stints, lap)
        # Destination compound from stint starting at lap+1 (or Monaco HAM L15 boundary override)
        if monaco_ham_l15_override and drv == "drv-ham" and lap == 15:
            to_comp = "I"
        else:
            to_comp, _, _ = compound_and_set_for_lap(drv, stints, min(up_to_lap, lap + 1))

        pit_records.append(
            {
                "driverId": drv,
                "lap": lap,
                "stopNumber": int(stop["stop"]),
                "fromCompound": from_comp,
                "toCompound": to_comp,
                "laneDurationMs": parse_duration_ms(stop.get("duration")),
                "timeOfDay": stop.get("time"),
            }
        )

    stint_records: List[dict] = []
    for drv, segs in stints_by_driver.items():
        short = drv.replace("drv-", "")
        for idx, (s_lap, e_lap, comp, is_active) in enumerate(segs, start=1):
            # Keep setId matching active takeover car if active
            stint_records.append(
                {
                    "driverId": drv,
                    "stintIndex": idx,
                    "setId": f"{short}-hist-{idx}-{comp.lower()}",
                    "compound": comp,
                    "startLap": s_lap,
                    "endLap": e_lap,
                    "isActiveAtTakeover": bool(is_active),
                }
            )

    cumulative_ms: Dict[str, int] = {drv: 0 for drv in stints_by_driver}
    lap_records: List[dict] = []
    last_lap_info: Dict[str, dict] = {}

    for lap_obj in raw_laps:
        lap = int(lap_obj["number"])
        for t in lap_obj["Timings"]:
            drv = ERGAST_TO_PITWALL_ID.get(t["driverId"])
            if not drv or drv not in stints_by_driver:
                continue
            lap_ms = parse_lap_time_ms(t["time"])
            cumulative_ms[drv] += lap_ms
            pos = int(t["position"])
            comp, set_id, age = compound_and_set_for_lap(drv, stints_by_driver[drv], lap)
            pitted = lap in pit_laps_by_driver.get(drv, set())
            out_lap = (lap - 1) in pit_laps_by_driver.get(drv, set())
            rec = {
                "lap": lap,
                "driverId": drv,
                "position": pos,
                "lapTimeMs": lap_ms,
                "cumulativeTimeMs": cumulative_ms[drv],
                "compound": comp,
                "setId": set_id,
                "tyreAgeLaps": age,
                "isPitLap": pitted,
                "isOutLap": out_lap,
                "hadNeutralization": lap in neutralized_laps,
            }
            lap_records.append(rec)
            last_lap_info[drv] = rec

    history = {
        "provenance": "observed",
        "sourceNote": source_note,
        "upToLap": up_to_lap,
        "stints": stint_records,
        "pitStops": pit_records,
        "laps": lap_records,
        "flagSpans": flag_spans,
    }
    return history, cumulative_ms, last_lap_info


def update_monaco_scenario(repo_root: Path) -> None:
    scen_path = repo_root / "content" / "scenarios" / "hist-2022-monaco-01" / "scenario.json"
    scen = json.loads(scen_path.read_text(encoding="utf-8"))

    # Convert active stints into MONACO_STINTS format properly: non-HAM active stint closes at 15, HAM closes W at 15 and opens I at 16
    monaco_hist_stints: Dict[str, List[Tuple[int, int, str, bool]]] = {
        "drv-lec": [(1, 15, "W", True)],
        "drv-sai": [(1, 15, "W", True)],
        "drv-per": [(1, 15, "W", True)],
        "drv-ver": [(1, 15, "W", True)],
        "drv-nor": [(1, 15, "W", True)],
        "drv-rus": [(1, 15, "W", True)],
        "drv-alo": [(1, 15, "W", True)],
        "drv-oco": [(1, 15, "W", True)],
        "drv-ham": [(1, 15, "W", False)],
        "drv-bot": [(1, 15, "W", True)],
        "drv-vet": [(1, 6, "W", False), (7, 15, "I", True)],
        "drv-gas": [(1, 2, "W", False), (3, 15, "I", True)],
        "drv-tsu": [(1, 6, "W", False), (7, 15, "I", True)],
        "drv-mag": [(1, 15, "W", True)],
        "drv-ric": [(1, 15, "W", True)],
        "drv-msc": [(1, 4, "W", False), (5, 15, "I", True)],
        "drv-alb": [(1, 15, "W", True)],
        "drv-str": [(1, 2, "W", False), (3, 15, "I", True)],
        "drv-lat": [(1, 2, "W", False), (3, 15, "I", True)],
        "drv-zho": [(1, 15, "W", True)],
    }

    history, _cum, last_laps = build_pre_takeover_bundle(
        year=2022,
        round_num=7,
        up_to_lap=15,
        stints_by_driver=monaco_hist_stints,
        neutralized_laps={1, 2},
        flag_spans=[{"type": "sc", "startLap": 1, "endLap": 2, "label": "安全车引领发车（滚动发车于 L3）"}],
        source_note="2022 摩纳哥 L1–L15 真实前置历史（Jolpica-F1 CC BY-NC-SA 4.0 + FIA Race Lap Chart / Pit Stop Summary；仅限 licenseStatus: pending 研发原型）。",
        monaco_ham_l15_override=True,
    )

    # Ensure each car's active setId matches scenario.initialCars.currentTyre.setId seamlessly
    active_set_by_driver = {c["driverId"]: c["currentTyre"]["setId"] for c in scen["initialCars"]}
    for s in history["stints"]:
        if s["isActiveAtTakeover"] and s["driverId"] in active_set_by_driver:
            s["setId"] = active_set_by_driver[s["driverId"]]

    # Index clean pre-takeover laps (non-pit, non-outlap) for clean takeover baseline pace
    clean_last_by_driver: Dict[str, dict] = {}
    for rec in history["laps"]:
        if not rec["isPitLap"] and not rec["isOutLap"]:
            clean_last_by_driver[rec["driverId"]] = rec

    # Update lastLapMs on initialCars with observed clean flying L14/L15 lap times while preserving takeover positions/tyre inventory
    for car in scen["initialCars"]:
        drv = car["driverId"]
        ref_rec = clean_last_by_driver.get(drv) or last_laps.get(drv)
        if ref_rec:
            car["lastLapMs"] = ref_rec["lapTimeMs"]
        comp, _ = MONACO_ACTIVE_AT_TAKEOVER_COMPOUND[drv]
        car["currentTyre"]["compound"] = comp

    scen["preTakeoverHistory"] = history
    scen_path.write_text(json.dumps(scen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated Monaco preTakeoverHistory: {len(history['laps'])} laps, {len(history['pitStops'])} pitStops, {len(history['stints'])} stints")


def update_hungary_scenario(repo_root: Path) -> None:
    scen_path = repo_root / "content" / "scenarios" / "hist-2022-hungary-01" / "scenario.json"
    scen = json.loads(scen_path.read_text(encoding="utf-8"))

    history, cum_ms, last_laps = build_pre_takeover_bundle(
        year=2022,
        round_num=13,
        up_to_lap=37,
        stints_by_driver=HUNGARY_STINTS_TO_L37,
        neutralized_laps={2, 3},
        flag_spans=[{"type": "vsc", "startLap": 2, "endLap": 3, "label": "L2–L3 VSC 清理起步碎片"}],
        source_note="2022 匈牙利 L1–L37 真实前置历史（Jolpica-F1 CC BY-NC-SA 4.0 + FIA Race Lap Chart / Pit Stop Summary / Pirelli；仅限 licenseStatus: pending 研发原型）。",
    )

    # Align active stint setId + initialCars strictly to FIA L37 order, tyre, pitStops, usedDryCompounds
    active_set_by_driver = {c["driverId"]: c["currentTyre"]["setId"] for c in scen["initialCars"]}
    for s in history["stints"]:
        if s["isActiveAtTakeover"] and s["driverId"] in active_set_by_driver:
            s["setId"] = active_set_by_driver[s["driverId"]]

    existing_cars_by_id = {c["driverId"]: c for c in scen["initialCars"]}
    # Sort strictly by FIA L37 ending position (fallback cumulative ms)
    ordered_l37 = sorted(
        last_laps.values(),
        key=lambda r: (r["position"], cum_ms.get(r["driverId"], 0)),
    )

    # Place leader at ~73% around 4381m circuit (lapDistanceM ~3210) and preserve real L37 gap spread
    lec_cum = cum_ms["drv-lec"]
    circuit_len = 4381.0
    approx_speed_mps = circuit_len / 80.0
    leader_dist = 3210.0

    updated_initial_cars: List[dict] = []
    for rec in ordered_l37:
        drv = rec["driverId"]
        orig = dict(existing_cars_by_id[drv])
        segs = HUNGARY_STINTS_TO_L37[drv]
        s_start, s_end, active_comp, _ = segs[-1]
        active_age = max(1, s_end - s_start + 1)
        used_dry = sorted({comp for _, _, comp, _ in segs if comp in ("S", "M", "H")})
        stops_before = max(0, len(segs) - 1)

        gap_sec = max(0.0, (cum_ms[drv] - lec_cum) / 1000.0)
        lap_dist = max(45.0, min(circuit_len - 120.0, leader_dist - gap_sec * approx_speed_mps))
        cur_lap_ms = int(round((lap_dist / circuit_len) * rec["lapTimeMs"]))

        orig["completedLaps"] = 37
        orig["lapDistanceM"] = int(round(lap_dist))
        orig["currentLapTimeMs"] = cur_lap_ms
        orig["lastLapMs"] = rec["lapTimeMs"]
        orig["pitStops"] = stops_before
        orig["usedDryCompounds"] = used_dry
        orig["currentTyre"]["compound"] = active_comp
        orig["currentTyre"]["ageLaps"] = active_age
        deg_rate = 0.025 if active_comp == "M" else (0.016 if active_comp == "H" else 0.032)
        orig["currentTyre"]["wear"] = round(min(0.65, active_age * deg_rate), 2)
        # Preserve authentic FIA L38 compound allocations (LEC/SAI/HAM M->M have 0 M left; VER/RUS/PER S->M have M+H)
        fia_inventory_overrides = {
            "drv-lec": [
                {"setId": "lec-s1", "compound": "S", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "lec-h1", "compound": "H", "usedLaps": 0, "wear": 0, "available": True},
            ],
            "drv-sai": [
                {"setId": "sai-s1", "compound": "S", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "sai-s2", "compound": "S", "usedLaps": 2, "wear": 0.06, "available": True},
                {"setId": "sai-h1", "compound": "H", "usedLaps": 0, "wear": 0, "available": True},
            ],
            "drv-ham": [
                {"setId": "ham-s1", "compound": "S", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "ham-h1", "compound": "H", "usedLaps": 0, "wear": 0, "available": True},
            ],
            "drv-ver": [
                {"setId": "ver-m3", "compound": "M", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "ver-h1", "compound": "H", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "ver-s1", "compound": "S", "usedLaps": 3, "wear": 0.09, "available": True},
            ],
            "drv-per": [
                {"setId": "per-m3", "compound": "M", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "per-h1", "compound": "H", "usedLaps": 0, "wear": 0, "available": True},
                {"setId": "per-s1", "compound": "S", "usedLaps": 3, "wear": 0.09, "available": True},
            ],
        }
        if drv in fia_inventory_overrides:
            orig["tyreInventory"] = fia_inventory_overrides[drv]
        updated_initial_cars.append(orig)

    scen["initialCars"] = updated_initial_cars
    scen["preTakeoverHistory"] = history
    scen_path.write_text(json.dumps(scen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated Hungary preTakeoverHistory: {len(history['laps'])} laps, {len(history['pitStops'])} pitStops, {len(history['stints'])} stints")


def main() -> int:
    root = Path(__file__).resolve().parents[3]
    update_monaco_scenario(root)
    update_hungary_scenario(root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
