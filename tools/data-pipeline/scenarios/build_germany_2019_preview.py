"""Offline, rights-pending Hockenheim preview. Timing inputs stay in raw/."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import re
from statistics import median
import subprocess
import tempfile

from build_silverstone_preview import (
    ROOT, TEMPLATE, read_json, project_geojson_ring, build_offset_pit_lane,
)

SCENARIO_ID = "hist-2019-germany-01"
OUTPUT = ROOT / "content/scenarios" / SCENARIO_ID
# Pirelli's 28 July 2019 race tyre summary, restricted to stops before takeover.
# Everyone started on W; the two slick gambles were MAG L21 and VET L23.
SLICK_STOPS = {(20, 21): "S", (5, 23): "S"}
TEAMS = {
    "mercedes": ("mer", "Mercedes AMG Petronas", "MER", "#DCE7E5", -160),
    "red_bull": ("rbr", "Aston Martin Red Bull Racing", "RBR", "#3671C6", -340),
    "ferrari": ("fer", "Scuderia Ferrari", "FER", "#E53935", -310),
    "toro_rosso": ("tr", "Red Bull Toro Rosso Honda", "STR", "#5587D6", 240),
    "racing_point": ("rp", "SportPesa Racing Point", "RPT", "#F596C8", 260),
    "mclaren": ("mcl", "McLaren Renault", "MCL", "#FF8700", 140),
    "renault": ("ren", "Renault F1 Team", "REN", "#FFD800", 210),
    "haas": ("haa", "Rich Energy Haas F1 Team", "HAA", "#B6BABD", 280),
    "alfa": ("alf", "Alfa Romeo Racing", "ALF", "#A52238", 290),
    "williams": ("wil", "ROKiT Williams Racing", "WIL", "#B5D8F4", 950),
}
RETIRED = {11: "L1 打滑事故退赛", 3: "L13 排气系统故障退赛"}
SOURCE = ("FIA 2019 German GP Race History Chart / Lap Analysis / Lap Chart / Pit Stop Summary；"
          "Jolpica 2019/11 results 与 pitstops 交叉核对；Pirelli 2019 German GP Race 胎段；"
          "bacinger/f1-circuits de-1932 (MIT, Copyright Tomislav Bacinger)。"
          "[ENGINEERING-ESTIMATE] 过线间位置、几何里程、胎耗、库存、性能、天气与赛控时钟为工程估算；仅本地研发。")


def duration_ms(value):
    parts = value.split(":")
    return round(sum(float(part) * 60 ** i for i, part in enumerate(reversed(parts))) * 1000)


def lap_blocks(path):
    return {int(m[1]): m[2] for m in re.finditer(
        r"(?ms)^LAP (\d+)\n(.*?)(?=^LAP \d+\n|\Z)", path.read_text())}


def parse_timing(data):
    fia = data / "fia"
    history = lap_blocks(fia / "racehistorychart.txt")
    chart = lap_blocks(fia / "racelapchart.txt")
    first = {int(m[1]): duration_ms(m[2]) for m in re.finditer(
        r"(?m)^(\d+)\n(?:\d+\.\d{3}\n)?(\d+:\d+\.\d{3})$", history[1])}
    analysis = (fia / "racelapanalysis.txt").read_text()
    headers = list(re.finditer(r"(?m)^(\d+)\n([A-Za-z][^\n]+)\nLAP\nTIME\n", analysis))
    laps = {}
    for i, header in enumerate(headers):
        number = int(header[1])
        end = headers[i + 1].start() if i + 1 < len(headers) else len(analysis)
        rows = [(1, first[number], False)] + [
            (int(m[1]), duration_ms(m[3]), m[2].strip() == "P")
            for m in re.finditer(r"(?m)^(\d+)\n([ P]*)\n(\d+:\d+\.\d{3})$", analysis[header.end():end])]
        if [r[0] for r in rows] != list(range(1, len(rows) + 1)):
            raise ValueError(f"Incomplete lap analysis for #{number}")
        laps[number] = rows
    race = read_json(data / "jolpica_results.json")["MRData"]["RaceTable"]["Races"][0]
    results = {int(r["number"]): r for r in race["Results"]}
    if len(laps) != 20 or set(laps) != set(results) or any(len(laps[n]) != int(r["laps"]) for n, r in results.items()):
        raise ValueError("FIA lap counts disagree with Jolpica classification")
    table = (fia / "racepitstopsummary.txt").read_text()
    pits = [dict(number=int(m[1]), lap=int(m[2]), timeOfDay=m[3], stopNumber=int(m[4]),
                 laneDurationMs=duration_ms(m[5])) for m in re.finditer(
        r"(?m)^(\d+)\n[^\n]+\n[^\n]+\n(\d+)\n(\d{2}:\d{2}:\d{2})\n(\d+)\n((?:\d+:)?\d+\.\d{3})\n", table)]
    j_pits = read_json(data / "jolpica_pitstops.json")["MRData"]["RaceTable"]["Races"][0]["PitStops"]
    numbers = {r["Driver"]["driverId"]: n for n, r in results.items()}
    actual = {(p["number"], p["lap"], p["stopNumber"], p["timeOfDay"], p["laneDurationMs"]) for p in pits}
    expected = {(numbers[p["driverId"]], int(p["lap"]), int(p["stop"]), p["time"], duration_ms(p["duration"])) for p in j_pits}
    if len(pits) != 78 or actual != expected:
        raise ValueError("FIA and Jolpica pit summaries differ")
    cutoff = sum(r[1] for r in laps[44][:24])
    # The displayed first-lap time of day is rounded to seconds. Independently
    # check that the completed-lap cutoff agrees with pit-entry wall clocks.
    ham_header = next(h for h in headers if int(h[1]) == 44)
    ham_first_clock = re.match(r"1\n *\n(\d{2}:\d{2}:\d{2})", analysis[ham_header.end():])
    if ham_first_clock is None:
        raise ValueError("Missing Hamilton first-lap time of day")
    cutoff_wall = duration_ms(ham_first_clock[1]) - first[44] + cutoff
    for n in results:
        completed = 0
        elapsed = 0
        for lap, lapms, _ in laps[n]:
            if elapsed + lapms > cutoff:
                break
            completed = lap
            elapsed += lapms
        for pit in (p for p in pits if p["number"] == n):
            if (pit["lap"] <= completed) != (duration_ms(pit["timeOfDay"]) < cutoff_wall):
                raise ValueError(f"Pit timing is ambiguous at the takeover: #{n} L{pit['lap']}")
    ranks = [int(n) for n in re.match(r"(?:\d+\n)+", chart[24])[0].split()]
    gaps = {int(m[1]): duration_ms(m[2]) for m in re.finditer(
        r"(?m)^(\d+)\n(\d+\.\d{3})\n\d+:\d+\.\d{3}$", history[24])}
    gaps[44] = 0
    if len(ranks) != 18 or ranks[:4] != [44, 77, 33, 16] or gaps[77] != 8111 or gaps[33] != 9159:
        raise ValueError("Unexpected L24 classification")
    for n, gap in gaps.items():
        if sum(r[1] for r in laps[n][:24]) - cutoff != gap:
            raise ValueError(f"L24 gap mismatch #{n}")
    dry = [r[1] for r in laps[33] if 60 <= r[0] <= 64]
    normal = [p["laneDurationMs"] for p in pits if p["laneDurationMs"] < 60_000]
    print(f"FIA verified: 20 drivers, 78 stops, L24 cutoff {cutoff}ms, VER L60–64 {dry}, normal pit median {median(normal)}ms")
    return laps, chart, pits, results, cutoff, ranks, gaps


def initial_wear(compound, age):
    return round(min(.88, age * {"I": .012, "W": .016, "S": .014, "M": .014, "H": .012}[compound]), 4)


def make_circuit(geojson):
    feature = geojson["features"][0]
    if feature["properties"]["length"] != 4574:
        raise ValueError("Unexpected circuit length")
    ring = feature["geometry"]["coordinates"]
    track = project_geojson_ring(ring, sf_index=0, num_samples=180, rotation_deg=0,
                                 box_min_x=28, box_max_x=572, box_min_y=24, box_max_y=336)
    # Arc length of original MIT vertices, using the same metric projection as importer.
    cumulative = [0.0]
    for a, b in zip(ring, ring[1:]):
        cumulative.append(cumulative[-1] + math.hypot(
            (b[0]-a[0])*111320*math.cos(math.radians(49.33)), (b[1]-a[1])*110574))
    def meter(i):
        return round(cumulative[i] / cumulative[-1] * 4574)
    corners = [(4, "Nordkurve"), (15, "T2"), (19, "T3"), (24, "Einfahrt Parabolika"),
               (37, "Parabolika"), (47, "Spitzkehre"), (53, "T7"), (57, "Mercedes"),
               (61, "Mercedes"), (65, "Mercedes"), (75, "Mobil 1 Kurve"),
               (83, "T12"), (90, "Sachs-Kurve"), (97, "T14"), (101, "T15"),
               (105, "T16"), (113, "Südkurve")]
    c = read_json(TEMPLATE / "circuit.json")
    entry, exit_ = 4240, 330
    s1, s2 = meter(24), meter(83)-185
    c.update(id="circuit-2019-hockenheim", layoutVersion="2019-v1", name="霍根海姆赛道",
             lengthM=4574, baseLapTimeMs=77300, baseGrip=.96, drainageRatePerMin=.065,
             incidentRiskFactor=.85,
             sectors=[dict(index=i, startM=a, endM=b) for i, (a,b) in enumerate(
                 [(0,s1),(s1,s2),(s2,4574)],1)],
             corners=[dict(number=i, name=name, distanceM=meter(index)) for i,(index,name) in enumerate(corners,1)],
             trackPoints=track, pitPoints=build_offset_pit_lane(track, circuit_length_m=4574,
                 entry_m=entry, exit_m=exit_, offset_px=12),
             pitLane=dict(c["pitLane"], entryM=entry, exitM=exit_, commitPointM=entry-35,
                          laneLengthM=406, baseTransitMs=18300, baseServiceMs=2600,
                          crewPrepLeadMs=14000, unpreparedStopMaxPenaltyMs=18000,
                          slowStopProb=.05),
             overtakingZones=[
                 dict(id="nord", drs=True, drsLabel="DRS 1", difficulty=.72,
                      detectionPointM=meter(4)-103, startM=meter(4)+60, endM=meter(15)-30),
                 dict(id="parabolika", drs=True, drsLabel="DRS 2", difficulty=.92,
                      detectionPointM=meter(24), startM=meter(24)+140, endM=meter(47)-45),
                 dict(id="main-straight", drs=False, difficulty=.45, startM=4475, endM=100),
             ])
    return c


def build(data):
    laps, chart, pits, results, cutoff, ranks, gaps = parse_timing(data)
    circuit = make_circuit(read_json(data / "de-1932.geojson"))
    season = read_json(TEMPLATE / "season.json")
    drivers = read_json(TEMPLATE / "drivers.json")
    rules = read_json(TEMPLATE / "ruleset.json")
    old_profiles = {d["code"]: d for d in drivers["drivers"]}
    season.update(id="season-2019-germany", version="1.0.0", year=2019, teams=[
        dict(id="team-"+team, name=name, shortName=short, color=color,
             carPaceDeltaMs=pace, strategyRisk="conservative")
        for team,name,short,color,pace in TEAMS.values()])
    season["compounds"]["S"].update(label="C4 软胎", baseLapDeltaMs=-700, degPerLapMs=72,
                                    optimalWetnessMax=.12, mismatchPenaltyMs=28000)
    season["compounds"]["M"].update(label="C3 中性胎", baseLapDeltaMs=250, degPerLapMs=65, mismatchPenaltyMs=28000)
    season["compounds"]["H"].update(label="C2 硬胎", mismatchPenaltyMs=12500)
    season["compounds"]["I"].update(baseLapDeltaMs=4800, degPerLapMs=60, optimalWetnessMin=.12,
                                    optimalWetnessMax=.72, mismatchPenaltyMs=5000)
    season["compounds"]["W"].update(baseLapDeltaMs=12000, optimalWetnessMin=.72, mismatchPenaltyMs=9000)
    common = dict(provenance="estimated", basePaceDeltaMs=100, tyreManagement=.80,
                  wetSkill=.79, overtakeSkill=.80, defenseSkill=.80, consistency=.81)
    profiles = {}
    for n, r in results.items():
        d = r["Driver"]
        code = d["code"]
        profile = dict(old_profiles.get(code, common), id="drv-"+code.lower(), code=code,
                       name=d["givenName"][0]+". "+d["familyName"], number=n,
                       teamId="team-"+TEAMS[r["Constructor"]["constructorId"]][0])
        profiles[n] = profile
    drivers.update(id="drivers-2019-germany", seasonId=season["id"], drivers=list(profiles.values()))
    rules.update(id="ruleset-2019-germany", year=2019, mandatoryDryCompounds=0, maxTotalElapsedMs=14400000,
                 aquaplaningConfig=dict(wetnessThreshold=.14, maxSlowdownMs=18000, maxCumulativeDamageMs=1800))
    rules["requiredCapabilities"] += ["pit_crew_readiness", "wet_slick_aquaplaning"]
    rules["speedLimitFactorByPhase"]["safety_car"] = .56
    history = dict(provenance="observed", upToLap=24, sourceNote=SOURCE, laps=[], stints=[], pitStops=[],
                   flagSpans=[dict(type="sc", startLap=2,endLap=4,label="佩雷兹事故"),
                              dict(type="vsc",startLap=14,endLap=15,label="里卡多故障")])
    cars = []
    for n in [*ranks, 3, 11]:
        driver = profiles[n]["id"]
        rows = []
        elapsed = 0
        for lap, lapms, pit in laps[n]:
            if elapsed + lapms > cutoff:
                break
            elapsed += lapms
            rows.append((lap, lapms, pit, elapsed))
        completed = len(rows)
        stops = [p for p in pits if p["number"] == n and p["lap"] <= completed]
        compound, start, index = "W", 1, 1
        inventory, stints = [], []
        def add_stint(end, active):
            set_id = f"{driver}-stint-{index}"
            age = max(0, end-start+1)
            stints.append(dict(driverId=driver, stintIndex=index,setId=set_id,compound=compound,
                               startLap=start,endLap=max(start,end),isActiveAtTakeover=active))
            inventory.append(dict(setId=set_id,compound=compound,usedLaps=age,
                                  wear=initial_wear(compound,age),available=False))
        for lap, lapms, pit, cumulative in rows:
            order = [int(v) for v in re.match(r"(?:\d+\n)+", chart[lap])[0].split()]
            history["laps"].append(dict(lap=lap,driverId=driver,position=order.index(n)+1,
                lapTimeMs=lapms,cumulativeTimeMs=cumulative,compound=compound,setId=f"{driver}-stint-{index}",
                tyreAgeLaps=lap-start+1,isPitLap=pit,isOutLap=lap==start and lap>1,
                hadNeutralization=lap in (2,3,4,14,15)))
            stop = next((p for p in stops if p["lap"]==lap),None)
            if stop:
                new = SLICK_STOPS.get((n,lap),"I")
                add_stint(lap,False)
                history["pitStops"].append(dict(driverId=driver,lap=lap,stopNumber=stop["stopNumber"],
                   fromCompound=compound,toCompound=new,laneDurationMs=stop["laneDurationMs"],timeOfDay=stop["timeOfDay"]))
                compound,start,index = new,lap+1,index+1
        add_stint(completed,n not in RETIRED)
        history["stints"].extend(stints)
        active = inventory[-1]
        # Preserve actual completed laps and chart order; engine displays distance-derived gaps.
        # Numeric L24 crossing gaps mapped to dry reference speed, bounded to actual lap.
        current_ms = 0 if n in RETIRED else cutoff-elapsed
        if n in gaps:
            distance = max(1 if completed < 24 else 0,min(4573.999, (24-completed-gaps[n]/77300)*4574))
        else:
            distance = min(4573.999,current_ms/95000*4574)
        if n not in RETIRED:
            for comp, count in (("S",2),("M",1),("H",1),("I",2),("W",1)):
                for k in range(count):
                    inventory.append(dict(setId=f"{driver}-reserve-{comp}-{k+1}",compound=comp,
                                          usedLaps=0,wear=0,available=n in (44,77) or comp not in ("H","W")))
        car = dict(driverId=driver,completedLaps=completed,lapDistanceM=round(distance,3),
                   currentLapTimeMs=current_ms,lastLapMs=rows[-1][1],sectorTimesMs=[None]*3,
                   currentTyre=dict(setId=active["setId"],compound=compound,ageLaps=active["usedLaps"],wear=active["wear"]),
                   tyreInventory=inventory,pitStops=len(stops),
                   usedDryCompounds=list(dict.fromkeys(s["compound"] for s in stints if s["compound"] in "SMH")))
        if n in RETIRED:
            car["retirementReason"]=RETIRED[n]
        cars.append(car)
    history["laps"].sort(key=lambda r:(r["lap"],r["position"]))
    history["pitStops"].sort(key=lambda r:r["timeOfDay"])
    if len(cars) != 20 or sum(c["pitStops"] for c in cars) != 23:
        raise ValueError("Unexpected takeover car or completed stop count")
    if [c["completedLaps"] for c in cars[:4]] != [24, 23, 23, 23]:
        raise ValueError("Unexpected leader crossing counts")
    projected = sorted(cars[:18], key=lambda c: -(c["completedLaps"] * 4574 + c["lapDistanceM"]))
    if [c["driverId"] for c in projected] != [profiles[n]["id"] for n in ranks]:
        raise ValueError("Projected grid order differs from FIA L24 lap chart")
    def weather(ms,rain,summary):
        return dict(atMs=cutoff+ms,rainIntensity=rain,airTempC=22,trackTempC=27,summary=summary)
    def control(id,kind,lap,reason,ms=0,retire=None):
        event=dict(id=id,kind=kind,atLeaderLap=lap,atMs=cutoff+ms,reason=reason)
        if retire: event["retireDriverId"]="drv-"+retire
        return event
    scenario=dict(schemaVersion=1,id=SCENARIO_ID,version="1.0.0",synthetic=False,
        title="2019 德国大奖赛 · 霍根海姆第 25 圈接管",subtitle="雨势反复，梅赛德斯的双车领先如何守住？",
        briefing="第 25 圈，汉密尔顿领先博塔斯 8.111 秒。两车仍使用半雨胎；已有对手押注软胎，天气窗口正在变化。何时换胎、何时通知进站，将影响双车的赛道位置。",
        tags=["湿地","双车策略","进站准备"],difficultyLabel="高难",scheduledLaps=64,takeoverLap=25,
        takeoverTimeMs=cutoff,initialTotalElapsedMs=cutoff,initialRubberLevel=.18,
        playerTeamId="team-mer",playerDriverIds=["drv-ham","drv-bot"],
        refs={k:dict(id=v["id"],version=v["version"]) for k,v in
              (("circuit",circuit),("season",season),("drivers",drivers),("ruleset",rules))},
        initialWeather=dict(rainIntensity=0,airTempC=22,trackTempC=28,sectorWetness=[.22,.24,.26]),
        weatherSchedule=[weather(125000,1,"返雨"),weather(355000,.43,"持续半雨"),
                         weather(1250000,.46,"半雨稳态"),weather(2150000,0,"停雨，赛道转干")],
        raceControlSchedule=[
            control("nor-vsc","GLOBAL_VSC_ON",26,"诺里斯动力故障",retire="nor"),
            control("nor-green","GLOBAL_GREEN_RESUME",27,"VSC 结束"),
            control("lec-sc","GLOBAL_SC_ON",28,"勒克莱尔 T16 滑出撞墙",ms=355000,retire="lec"),
            control("lec-green","GLOBAL_GREEN_RESUME",34,"安全车结束"),
            control("hul-sc","GLOBAL_SC_ON",40,"霍肯伯格 T16 撞墙",retire="hul"),
            control("hul-green","GLOBAL_GREEN_RESUME",46,"恢复比赛")],
        incidentConfig=dict(enabled=True,baseRatePerLap=.025,minLapBeforeSevere=47,
                            severeRedFlagProb=0,maxRedFlagsPerRace=0,scProb=.15,minLapsBetweenSevere=6),
        initialCars=cars,preTakeoverHistory=history,
        objectives=[dict(id="team-points",label="车队至少 25 分",targetPosition=3,targetTeamPoints=25,
                         description="在多变天气中争取双车合计至少 25 分。"),
                    dict(id="podium",label="争取领奖台",targetPosition=3,description="至少一台梅赛德斯进入前三。")],
        provenance=dict(dataClass="estimated",licenseStatus="pending",sourceNote=SOURCE),
        calibration=dict(version="germany-2019-preview-1",note="[ENGINEERING-ESTIMATE] 干地 77300ms、进站 20900ms 校准于 FIA 计时；天气强度、圈内位置、胎耗与性能为研发参数。梅赛德斯银白主色，碧绿为车队识别色。"),
        historicalReference=dict(kind="historical_result",winnerDriverId="drv-ver",winnerLabel="马克斯·维斯塔潘",
            playerTeamPoints=2,note="历史最终分类：VER P1、VET P2、KVY P3；HAM P9 得 2 分、BOT 退赛 0 分。阿尔法·罗密欧双车赛后各加罚 30 秒，HAM 由 P11 递补 P9。最快圈额外积分未纳入本关卡规则。",
            driverFinishPositions={profiles[n]["id"]:int(r["position"]) for n,r in results.items()},
            keyMoments=["L26 诺里斯故障","L28 勒克莱尔事故","L40 霍肯伯格事故","L56 博塔斯历史退赛（仅赛后对照）"]))
    print("Snapshot:",[(c["driverId"],c["completedLaps"],c["currentTyre"]["compound"],c["pitStops"]) for c in cars])
    return dict(circuit=circuit,season=season,drivers=drivers,ruleset=rules,scenario=scenario)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input",required=True,type=Path)
    parser.add_argument("--output",type=Path,default=OUTPUT)
    args=parser.parse_args()
    bundle=build(args.input)
    # Validate staged files using the same loader as the game before publishing them locally.
    with tempfile.TemporaryDirectory() as temp:
        staged=Path(temp)
        for label,content in bundle.items():
            (staged/f"{label}.json").write_text(json.dumps(content,ensure_ascii=False,indent=2)+"\n")
        subprocess.run(["node",str(ROOT/"scripts/validate-scenarios.mjs"),f"--dir={staged}"],cwd=ROOT,check=True)
        args.output.mkdir(parents=True,exist_ok=True)
        for file in staged.iterdir():
            (args.output/file.name).write_bytes(file.read_bytes())
    print(f"Local rights-pending preview: {args.output}")


if __name__=="__main__":
    main()
