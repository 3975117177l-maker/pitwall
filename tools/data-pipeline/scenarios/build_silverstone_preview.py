"""Build the rights-pending Silverstone bundle locally from timing research exports."""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import sys


PIPELINE = Path(__file__).resolve().parents[1]
ROOT = PIPELINE.parents[1]
sys.path.insert(0, str(PIPELINE / "geometry"))
from import_mit_circuit_geojson import build_offset_pit_lane, project_geojson_ring


SCENARIO_ID = "hist-2022-silverstone-01"
OUTPUT = ROOT / "content/scenarios" / SCENARIO_ID
TEMPLATE = ROOT / "content/scenarios/hist-2022-hungary-01"
COMPOUNDS = {"SOFT": "S", "MEDIUM": "M", "HARD": "H", "INTERMEDIATE": "I", "WET": "W"}
CORNER_NAMES = (
    "Abbey", "Farm", "Village", "The Loop", "Aintree", "Brooklands", "Luffield", "Woodcote",
    "Copse", "Maggotts", "Maggotts", "Becketts", "Becketts", "Chapel", "Stowe", "Vale", "Club", "Club",
)
# Rounded distances from the control line, aligned to the MIT geometry.
CORNER_METERS = (452, 611, 867, 1038, 1229, 1963, 2182, 2526, 3051,
                 3603, 3694, 3839, 3980, 4127, 4989, 5440, 5530, 5680)
# FIA Race History Chart lap 37, timed entries; lapped cars use their last crossing.
GAP_MS = {16: 0, 55: 3517, 44: 6170, 11: 27397, 4: 42404, 14: 44348,
          5: 67057, 31: 72014, 1: 72978, 47: 73603, 20: 76920, 6: 80991, 18: 81971}


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def fetch_timing(destination: Path) -> None:
    import fastf1

    destination.mkdir(parents=True, exist_ok=True)
    cache_dir = destination / "fastf1-cache"
    cache_dir.mkdir(exist_ok=True)
    fastf1.Cache.enable_cache(str(cache_dir))
    session = fastf1.get_session(2022, 10, "R")
    session.load(laps=True, telemetry=False, weather=True, messages=True)
    for name, frame in (
        ("laps", session.laps), ("results", session.results),
        ("trackstatus", session.track_status), ("weather", session.weather_data),
    ):
        frame.to_json(destination / f"{name}.json", orient="records", date_format="epoch", date_unit="ms")


def make_circuit(geojson: dict) -> dict:
    circuit = read_json(TEMPLATE / "circuit.json")
    ring = geojson["features"][0]["geometry"]["coordinates"]
    # Insert the control-line alignment point on the Hamilton Straight.
    index = 71
    start = [a + (b - a) * .24 for a, b in zip(ring[70], ring[71])]
    ring = [*ring[:index], start, *ring[index:]]
    track = project_geojson_ring(
        ring, sf_index=index, num_samples=152, rotation_deg=64,
        box_min_x=28, box_max_x=572, box_min_y=24, box_max_y=336,
    )
    length, entry, exit_ = 5891, 5510, 160
    pit = build_offset_pit_lane(track, circuit_length_m=length, entry_m=entry, exit_m=exit_, offset_px=13)
    circuit.update(
        id="circuit-2022-silverstone", layoutVersion="1.0.0", name="银石赛道",
        provenance="estimated", lengthM=length, baseLapTimeMs=91450,
        sectors=[
            {"index": i, "startM": left, "endM": right}
            for i, (left, right) in enumerate(((0, 1853), (1853, 4177), (4177, length)), 1)
        ],
        corners=[
            {"number": i, "name": name, "distanceM": meters}
            for i, (name, meters) in enumerate(zip(CORNER_NAMES, CORNER_METERS), 1)
        ],
        pitLane=dict(circuit["pitLane"], entryM=entry, exitM=exit_, commitPointM=5390,
                     laneLengthM=565, baseTransitMs=25800, baseServiceMs=2550,
                     slowStopProb=.05, rivalPitLossModel="track_bypass"),
        overtakingZones=[
            {"id": "wellington", "drs": True, "drsLabel": "DRS 1", "difficulty": .82,
             "detectionPointM": 842, "startM": 1259, "endM": 1898},
            {"id": "hangar", "drs": True, "drsLabel": "DRS 2", "difficulty": .9,
             "detectionPointM": 3694, "startM": 4127, "endM": 4900},
            {"id": "hamilton", "drs": False, "difficulty": .39, "startM": 60, "endM": 420},
            {"id": "vale", "drs": False, "difficulty": .35, "startM": 5160, "endM": 5435},
        ],
        trackPoints=track, pitPoints=pit, baseGrip=.95, incidentRiskFactor=.75,
        sectorTraits=[
            {"power": .32, "aero": .35, "traction": .33},
            {"power": .27, "aero": .57, "traction": .16},
            {"power": .45, "aero": .38, "traction": .17},
        ],
    )
    return circuit


def set_id(code: str, row: dict) -> str:
    return f"{code.lower()}-stint-{int(row['Stint'])}"


def tyre_wear(compound: str, age: float) -> float:
    return round(min(.88, age * {"S": .028, "M": .019, "H": .014, "I": .021, "W": .016}[compound]), 4)


def read_fia_pit_table(path: Path) -> dict[tuple[int, int], int]:
    result = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"\s*(\d+)\s+\D.+?\s{2,}(\d+)\s+(\d{2}:\d{2}:\d{2})\s+\d+\s+(\d{2}\.\d{3})\s+", line)
        if match:
            car, lap, _, duration = match.groups()
            result[int(car), int(lap)] = round(float(duration) * 1000)
    if result.get((55, 20)) != 28574 or result.get((16, 25)) != 28805:
        raise ValueError("FIA pit summary did not parse as expected")
    return result


def valid_lap(row: dict) -> bool:
    return bool(row["Time"] is not None and row["Compound"] in COMPOUNDS and
                row["Stint"] is not None and row["TyreLife"] is not None and row["LapNumber"] <= 37)


def build_history(rows: list[dict], starts: dict, profiles: dict, cutoff: int, start: int,
                  pit_table: dict, retired: dict):
    laps, stints, pits = [], [], []
    per_driver = defaultdict(list)
    for row in rows:
        if valid_lap(row) and row["Time"] <= cutoff:
            per_driver[row["Driver"]].append(row)
    for code, driver_rows in per_driver.items():
        driver_id = profiles[code]["id"]
        groups = defaultdict(list)
        for row in sorted(driver_rows, key=lambda row: row["LapNumber"]):
            groups[int(row["Stint"])].append(row)
            duration = row["LapTime"]
            if duration is None and row["LapNumber"] == 2 and row["LapStartTime"] is not None:
                duration = row["Time"] - row["LapStartTime"]
            if not duration or row["Position"] is None:
                continue
            laps.append(dict(
                lap=int(row["LapNumber"]), driverId=driver_id, position=int(row["Position"]),
                lapTimeMs=duration, cumulativeTimeMs=max(1, row["Time"] - start),
                compound=COMPOUNDS[row["Compound"]], setId=set_id(code, row),
                tyreAgeLaps=int(row["TyreLife"]), isPitLap=row["PitInTime"] is not None,
                isOutLap=row["PitOutTime"] is not None,
                hadNeutralization=any(flag in row["TrackStatus"] for flag in ("4", "5", "6", "7")),
            ))
        for index, group in groups.items():
            first, last = group[0], group[-1]
            stints.append(dict(
                driverId=driver_id, stintIndex=index, setId=set_id(code, first),
                compound=COMPOUNDS[first["Compound"]], startLap=int(first["LapNumber"]),
                endLap=int(last["LapNumber"]),
                isActiveAtTakeover=code not in retired and index == starts[code]["Stint"],
            ))
        completed_stops = 0
        for row in driver_rows:
            entry = row["PitInTime"]
            # Red-flag return to pit lane is not a competitive pit stop.
            if entry is None or entry >= cutoff or row["LapNumber"] == 1:
                continue
            next_row = next((r for r in driver_rows if r["LapNumber"] == row["LapNumber"] + 1
                             and r["Stint"] != row["Stint"]), None)
            if next_row is None:
                continue
            completed_stops += 1
            next_compound = COMPOUNDS[next_row["Compound"]]
            pits.append(dict(
                driverId=driver_id, lap=int(row["LapNumber"]), stopNumber=completed_stops,
                fromCompound=COMPOUNDS[row["Compound"]], toCompound=next_compound,
                laneDurationMs=pit_table.get((profiles[code]["number"], int(row["LapNumber"]))),
            ))
    return dict(
        provenance="observed", upToLap=37,
        sourceNote="FastF1 已在接管时刻完成的圈和胎段；FIA 停站摘要补充维修区实测时间，首圈红旗返回不计进站。",
        laps=sorted(laps, key=lambda r: (r["lap"], r["position"])), stints=stints, pitStops=pits,
        flagSpans=[dict(type="red_flag", startLap=1, endLap=2, label="首圈事故红旗与重启")],
    )


def active_rows(rows, cutoff):
    by_driver = defaultdict(list)
    for row in rows:
        if valid_lap(row) and row["Time"] <= cutoff:
            by_driver[row["Driver"]].append(row)
    return {code: max(group, key=lambda row: row["Time"]) for code, group in by_driver.items()}


def make_initial_car(code, profile, row, cutoff, circuit, history, retired_reason):
    completed = int(row["LapNumber"]) if row else 0
    elapsed = cutoff - row["Time"] if row and not retired_reason else 0
    distance = min(circuit["lengthM"] - 1, elapsed * circuit["lengthM"] / circuit["baseLapTimeMs"])
    if completed == 36 and profile["number"] in GAP_MS:
        distance = circuit["lengthM"] * (1 - GAP_MS[profile["number"]] / circuit["baseLapTimeMs"])
    compound = COMPOUNDS[row["Compound"]] if row else "M"
    age = int(row["TyreLife"]) if row else 0
    active = set_id(code, row) if row else f"{code.lower()}-retired"
    stops = sum(p["driverId"] == profile["id"] for p in history["pitStops"])
    old_stints = [s for s in history["stints"] if s["driverId"] == profile["id"]]
    inventory = [dict(setId=active, compound=compound, usedLaps=age,
                      wear=tyre_wear(compound, age), available=False)]
    for stint in old_stints:
        if stint["setId"] != active:
            used = stint["endLap"] - stint["startLap"] + 1
            inventory.append(dict(setId=stint["setId"], compound=stint["compound"], usedLaps=used,
                                  wear=tyre_wear(stint["compound"], used), available=False))
    if not retired_reason:
        # Effective playable allocation, not unpublished FIA/private team inventory.
        inventory += [
            dict(setId=f"{code.lower()}-reserve-{tyre.lower()}", compound=tyre,
                 usedLaps=used, wear=tyre_wear(tyre, used), available=True)
            for tyre, used in (("S", 0), ("M", 4), ("H", 5), ("I", 0), ("W", 0))
        ]
    result = dict(
        driverId=profile["id"], completedLaps=completed,
        lapDistanceM=round(distance, 3), currentLapTimeMs=elapsed,
        lastLapMs=row["LapTime"] if row else None, sectorTimesMs=[None, None, None],
        currentTyre=dict(setId=active, compound=compound, ageLaps=age, wear=tyre_wear(compound, age)),
        tyreInventory=inventory, pitStops=stops,
        usedDryCompounds=list(dict.fromkeys(s["compound"] for s in old_stints if s["compound"] in "SMH")),
    )
    if retired_reason:
        result["retirementReason"] = retired_reason
    # Residual observable damage, modeled as an additive lap-time estimate.
    damage = {"LEC": 160, "VER": 1150}
    if code in damage:
        result["damagePaceLossMs"] = damage[code]
    return result


def build_snapshot(data: Path, geojson: dict) -> dict:
    rows = read_json(data / "laps.json")
    results = read_json(data / "results.json")
    track_status = read_json(data / "trackstatus.json")
    circuit = make_circuit(geojson)
    season = read_json(TEMPLATE / "season.json")
    drivers = read_json(TEMPLATE / "drivers.json")
    rules = read_json(TEMPLATE / "ruleset.json")
    season.update(id="season-2022-silverstone")
    # At ~31 °C track temperature the historical soft completed the 10 green
    # laps after restart. Keep ordinary wear, but reduce the template's
    # Hungary-specific degradation so an already scrubbed soft is viable.
    season["compounds"]["S"].update(baseLapDeltaMs=-1150, degPerLapMs=197)
    season["compounds"]["H"].update(baseLapDeltaMs=390, degPerLapMs=108)
    drivers.update(id="drivers-2022-silverstone", seasonId=season["id"])
    rules.update(id="ruleset-2022-silverstone")
    rules["speedLimitFactorByPhase"]["safety_car"] = .56
    profiles = {item["code"]: item for item in drivers["drivers"]}
    leader = next(row for row in rows if row["Driver"] == "LEC" and row["LapNumber"] == 37)
    cutoff = leader["Time"]
    start = next(row["LapStartTime"] for row in rows if row["Driver"] == "LEC" and row["LapNumber"] == 1)
    red = next(item["Time"] for item in track_status if str(item["Status"]) == "5")
    red_end = next(item["Time"] for item in track_status if str(item["Status"]) == "1" and item["Time"] > red)
    sc = next(item["Time"] for item in track_status if str(item["Status"]) == "4" and item["Time"] > cutoff)
    active_time = cutoff - start - (red_end - red)
    retired = {
        "GAS": "接管前因碰撞损伤退赛", "BOT": "接管前因变速箱故障退赛",
        "RUS": "首圈事故退赛", "ZHO": "首圈事故退赛", "ALB": "首圈事故退赛",
    }
    retired_laps = {r["Abbreviation"]: r["Laps"] for r in results if r["Abbreviation"] in retired}
    rows = [r for r in rows if r["LapNumber"] <= retired_laps.get(r["Driver"], 52)]
    latest = active_rows(rows, cutoff)
    history = build_history(rows, latest, profiles, cutoff, start,
                            read_fia_pit_table(data / "racepitstopsummary.txt"), retired)
    weather = max((r for r in read_json(data / "weather.json") if r["Time"] < cutoff), key=lambda r: r["Time"])
    initial_cars = [
        make_initial_car(code, profile, latest.get(code), cutoff, circuit, history, retired.get(code))
        for code, profile in profiles.items()
    ]
    scenario = dict(
        schemaVersion=1, id=SCENARIO_ID, version="1.0.0", synthetic=False,
        title="2022 英国大奖赛 · 银石第 38 圈接管",
        subtitle="安全车窗口，法拉利双车怎么换胎？",
        briefing="第 38 圈，勒克莱尔领先塞恩斯 3.517 秒，汉密尔顿落后领跑者 6.170 秒。法拉利两车都在用硬胎。安全车即将改变局势：进站可以换取新胎速度，也可能丢掉赛道位置；双车进站还要共用一个工位。",
        tags=["安全车", "双车策略"], difficultyLabel="进阶", scheduledLaps=52, takeoverLap=38,
        takeoverTimeMs=active_time, initialTotalElapsedMs=cutoff-start, initialRubberLevel=.68,
        playerTeamId="team-fer", playerDriverIds=["drv-lec", "drv-sai"],
        refs={key: dict(id=value["id"], version=value["version"]) for key, value in
              (("circuit", circuit), ("season", season), ("drivers", drivers), ("ruleset", rules))},
        initialWeather=dict(rainIntensity=0, airTempC=weather["AirTemp"], trackTempC=weather["TrackTemp"],
                            sectorWetness=[0, 0, 0]),
        weatherSchedule=[],
        raceControlSchedule=[
            dict(id="silverstone-historical-sc", kind="GLOBAL_SC_ON", atLeaderLap=39,
                 atMs=active_time+sc-cutoff, retireDriverId="drv-oco", reason="奥康赛车故障退赛，安全车出动"),
            dict(id="silverstone-historical-restart", kind="GLOBAL_GREEN_RESUME", atLeaderLap=43,
                 atMs=active_time+sc-cutoff, reason="第 43 圈恢复比赛"),
        ],
        initialCars=initial_cars, preTakeoverHistory=history,
        objectives=[
            dict(id="team-points", label="车队至少 37 分", targetPosition=4, targetTeamPoints=37,
                 description="两车合计争取至少 37 分。"),
            dict(id="double-top-four", label="双车前四", targetPosition=4,
                 description="两台法拉利均进入前四。"),
            dict(id="podium", label="争取领奖台", targetPosition=3,
                 description="利用安全车后的车距和胎况，至少让一台法拉利争取领奖台。"),
        ],
        provenance=dict(dataClass="estimated", licenseStatus="pending",
                        sourceNote="FIA、F1、FastF1 与 Pirelli 交叉核对；圈内位置、磨损、库存与性能系数估算。仅限本地研发预览。"),
        calibration=dict(version="silverstone-2022-preview-1", note="赛前历史来自已过计时线记录；几何距离及性能不是实时遥测。"),
        historicalReference=dict(
            kind="historical_result", winnerDriverId="drv-sai", winnerLabel="卡洛斯·塞恩斯",
            note="2022 年英国大奖赛历史成绩，塞恩斯第一、勒克莱尔第四，法拉利 37 分。",
            playerTeamPoints=37,
            driverFinishPositions={profiles[r["Abbreviation"]]["id"]: int(r["Position"])
                                   for r in results if r["Position"] is not None},
            keyMoments=["第 39 圈奥康故障触发安全车。", "塞恩斯换软胎，勒克莱尔留在赛道。", "第 43 圈恢复比赛。"],
        ),
    )
    return dict(circuit=circuit, season=season, drivers=drivers, ruleset=rules, scenario=scenario)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--fetch-timing", action="store_true")
    options = parser.parse_args()
    if options.fetch_timing:
        fetch_timing(options.input)
    bundle = build_snapshot(options.input, read_json(options.input / "track.json"))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for label, content in bundle.items():
        (OUTPUT / f"{label}.json").write_text(json.dumps(content, ensure_ascii=False, indent=2) + "\n")
    print(f"Local rights-pending preview: {OUTPUT}")


if __name__ == "__main__":
    main()
