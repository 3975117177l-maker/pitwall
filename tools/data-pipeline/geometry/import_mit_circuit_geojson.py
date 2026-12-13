"""MIT-licensed circuit GeoJSON importer & SVG coordinate projector.

Source attribution (MIT License):
Copyright (c) Tomislav Bacinger — bacinger/f1-circuits
https://github.com/bacinger/f1-circuits

Reads a GeoJSON LineString track (offline/local file or explicit URL), projects
WGS84 (lon, lat) onto Pitwall's 2D canvas coordinates with North-up aspect
preservation, rotates start-finish to index 0, resamples uniformly along arc
length, and builds an inward pit-lane polyline aligned to entryM..exitM.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Sequence, Tuple


Point2D = Dict[str, float]


def project_geojson_ring(
    coords: Sequence[Sequence[float]],
    *,
    sf_index: int = 0,
    num_samples: int = 52,
    rotation_deg: float = 0.0,
    box_min_x: float = 90.0,
    box_max_x: float = 510.0,
    box_min_y: float = 36.0,
    box_max_y: float = 336.0,
) -> List[Point2D]:
    ring = list(coords)
    if len(ring) >= 2 and abs(ring[0][0] - ring[-1][0]) < 1e-7 and abs(ring[0][1] - ring[-1][1]) < 1e-7:
        ring = ring[:-1]
    if len(ring) < 8:
        raise ValueError("Circuit GeoJSON ring must contain at least 8 vertices")

    idx = sf_index % len(ring)
    rotated = ring[idx:] + ring[:idx]

    lat0 = sum(p[1] for p in rotated) / len(rotated)
    lon0 = sum(p[0] for p in rotated) / len(rotated)
    m_per_lon = 111320.0 * math.cos(math.radians(lat0))
    m_per_lat = 110574.0

    # North-up local metric coordinates (SVG y grows downward), with optional clockwise display rotation
    rad = math.radians(rotation_deg)
    cos_r = math.cos(rad)
    sin_r = math.sin(rad)
    raw_xy: List[Tuple[float, float]] = []
    for p in rotated:
        mx = (p[0] - lon0) * m_per_lon
        my = -(p[1] - lat0) * m_per_lat
        rx = mx * cos_r - my * sin_r
        ry = mx * sin_r + my * cos_r
        raw_xy.append((rx, ry))

    # Compute cumulative closed-loop arc length and uniform resampling
    n = len(raw_xy)
    cum_len: List[float] = [0.0]
    for i in range(n):
        x0, y0 = raw_xy[i]
        x1, y1 = raw_xy[(i + 1) % n]
        cum_len.append(cum_len[-1] + math.hypot(x1 - x0, y1 - y0))
    total_len = cum_len[-1]
    if total_len <= 1.0:
        raise ValueError("Degenerate circuit geometry with near-zero perimeter")

    sampled: List[Tuple[float, float]] = []
    seg = 0
    for k in range(num_samples):
        target = (k / num_samples) * total_len
        while seg + 1 < n and cum_len[seg + 1] < target:
            seg += 1
        seg_start = cum_len[seg]
        seg_end = cum_len[seg + 1]
        t = 0.0 if seg_end <= seg_start else (target - seg_start) / (seg_end - seg_start)
        x0, y0 = raw_xy[seg]
        x1, y1 = raw_xy[(seg + 1) % n]
        sampled.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))

    min_x = min(p[0] for p in sampled)
    max_x = max(p[0] for p in sampled)
    min_y = min(p[1] for p in sampled)
    max_y = max(p[1] for p in sampled)
    span_x = max(1e-6, max_x - min_x)
    span_y = max(1e-6, max_y - min_y)

    scale = min((box_max_x - box_min_x) / span_x, (box_max_y - box_min_y) / span_y)
    pad_x = box_min_x + ((box_max_x - box_min_x) - span_x * scale) * 0.5
    pad_y = box_min_y + ((box_max_y - box_min_y) - span_y * scale) * 0.5

    return [
        {
            "x": round(pad_x + (px - min_x) * scale, 1),
            "y": round(pad_y + (py - min_y) * scale, 1),
        }
        for px, py in sampled
    ]


def build_offset_pit_lane(
    track_points: Sequence[Point2D],
    *,
    circuit_length_m: float,
    entry_m: float,
    exit_m: float,
    offset_px: float = 12.0,
) -> List[Point2D]:
    n = len(track_points)
    if n < 8:
        raise ValueError("Need at least 8 track points to build pit lane")

    # Determine inward normal direction via signed area (clockwise in SVG => right normal points inward)
    area2 = 0.0
    for i in range(n):
        p0 = track_points[i]
        p1 = track_points[(i + 1) % n]
        area2 += p0["x"] * p1["y"] - p1["x"] * p0["y"]
    inward_sign = 1.0 if area2 > 0 else -1.0

    # Pit span wraps past S/F from entry_m (> length - 400) through 0 to exit_m
    start_norm = (entry_m / circuit_length_m) - 1.0
    end_norm = exit_m / circuit_length_m
    steps = 8
    pit_pts: List[Point2D] = []

    for s in range(steps):
        u = start_norm + (end_norm - start_norm) * (s / (steps - 1))
        wrapped = (u % 1.0) * n
        idx = int(math.floor(wrapped)) % n
        frac = wrapped - math.floor(wrapped)
        p0 = track_points[idx]
        p1 = track_points[(idx + 1) % n]
        x = p0["x"] + (p1["x"] - p0["x"]) * frac
        y = p0["y"] + (p1["y"] - p0["y"]) * frac

        prev_p = track_points[(idx - 1) % n]
        next_p = track_points[(idx + 1) % n]
        tx = next_p["x"] - prev_p["x"]
        ty = next_p["y"] - prev_p["y"]
        tlen = max(1e-6, math.hypot(tx, ty))
        # Inward perpendicular vector weighted smoothly (tapers at entry & exit)
        nx = (-ty / tlen) * inward_sign
        ny = (tx / tlen) * inward_sign
        envelope = math.sin(math.pi * (s / (steps - 1)))
        d = offset_px * (0.25 + 0.75 * envelope)
        pit_pts.append({"x": round(x + nx * d, 1), "y": round(y + ny * d, 1)})

    return pit_pts


def apply_monaco_mit_geometry(repo_root: Path, geojson_payload: dict) -> dict:
    coords = geojson_payload["features"][0]["geometry"]["coordinates"]
    # Index 116 places S/F cleanly on Boulevard Albert 1er heading toward Sainte Devote (idx ~127);
    # +28 deg tilts Monaco horizontally so the harbour & pit straight fill the pitwall map canvas clearly.
    track_points = project_geojson_ring(
        coords,
        sf_index=116,
        num_samples=54,
        rotation_deg=28.0,
        box_min_x=24.0,
        box_max_x=576.0,
        box_min_y=24.0,
        box_max_y=336.0,
    )
    circuit_path = repo_root / "content" / "scenarios" / "hist-2022-monaco-01" / "circuit.json"
    circuit = json.loads(circuit_path.read_text(encoding="utf-8"))
    pit_points = build_offset_pit_lane(
        track_points,
        circuit_length_m=float(circuit["lengthM"]),
        entry_m=float(circuit["pitLane"]["entryM"]),
        exit_m=float(circuit["pitLane"]["exitM"]),
        offset_px=15.0,
    )
    circuit["trackPoints"] = track_points
    circuit["pitPoints"] = pit_points
    circuit["name"] = "蒙特卡洛街道赛"
    circuit_path.write_text(json.dumps(circuit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return circuit


def apply_hungary_mit_geometry(repo_root: Path, geojson_payload: dict) -> dict:
    coords = geojson_payload["features"][0]["geometry"]["coordinates"]
    # Index 0 sits cleanly on Hungaroring main straight heading toward T1; +20 deg aligns main straight horizontally
    track_points = project_geojson_ring(
        coords,
        sf_index=0,
        num_samples=54,
        rotation_deg=20.0,
        box_min_x=24.0,
        box_max_x=576.0,
        box_min_y=24.0,
        box_max_y=336.0,
    )
    circuit_path = repo_root / "content" / "scenarios" / "hist-2022-hungary-01" / "circuit.json"
    circuit = json.loads(circuit_path.read_text(encoding="utf-8"))
    pit_points = build_offset_pit_lane(
        track_points,
        circuit_length_m=float(circuit["lengthM"]),
        entry_m=float(circuit["pitLane"]["entryM"]),
        exit_m=float(circuit["pitLane"]["exitM"]),
        offset_px=15.0,
    )
    circuit["trackPoints"] = track_points
    circuit["pitPoints"] = pit_points
    circuit["name"] = "亨格罗宁赛道"
    circuit_path.write_text(json.dumps(circuit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return circuit


if __name__ == "__main__":
    import urllib.request

    root = Path(__file__).resolve().parents[3]
    sources = [
        (
            "https://raw.githubusercontent.com/bacinger/f1-circuits/master/circuits/mc-1929.geojson",
            apply_monaco_mit_geometry,
            "Monaco",
        ),
        (
            "https://raw.githubusercontent.com/bacinger/f1-circuits/master/circuits/hu-1986.geojson",
            apply_hungary_mit_geometry,
            "Hungaroring",
        ),
    ]
    for url, fn, label in sources:
        req = urllib.request.Request(url, headers={"User-Agent": "PitwallResearch/0.5"})
        geo = json.loads(urllib.request.urlopen(req, timeout=15).read().decode("utf-8"))
        updated = fn(root, geo)
        print(
            f"Updated {label} circuit geometry: {len(updated['trackPoints'])} trackPoints, {len(updated['pitPoints'])} pitPoints"
        )
