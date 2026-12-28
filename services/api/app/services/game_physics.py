"""The racing game's handling constants and its theoretical best lap (decision 0054).

One source of truth: the constants travel to the browser with each track, and the server
uses them to work out the fastest lap and sections the car can physically do, which the
time-trial checks compare submissions with. Change PHYSICS_VERSION whenever a constant
changes, so laps from different handling never share a board.

Version 1 (2026-12-22, decision 0054): the ideal centerline lap averaged 1.02x the real
pole over 26 circuits. Version 2 (2026-12-28, decision 0058): more traction and less drag,
so the car pulls harder at speed; the ideal lap averages 0.96x the pole (0.79x to 1.10x).
"""

from __future__ import annotations

import math

PHYSICS_VERSION = 2
PHYSICS = {
    "version": PHYSICS_VERSION,
    "grip_base": 16.0,  # m/s^2 of lateral grip with no downforce (~1.6 g)
    "grip_aero": 0.0045,  # extra grip per (m/s)^2: ~4.6 g at 80 m/s
    "accel_max": 14.0,  # m/s^2, traction limit at low speed
    "top_speed": 95.0,  # m/s (342 km/h), where power equals drag
    "drag": 0.0012,  # m/s^2 per (m/s)^2
    "brake_base": 18.0,  # m/s^2 of braking with no downforce
    "brake_aero": 0.0026,  # extra braking per (m/s)^2
    "off_track_grip": 0.45,  # share of grip on grass
}


def _curvatures(x: list[float], y: list[float]) -> list[float]:
    n = len(x)
    out = []
    for i in range(n):
        ax, ay, bx, by = x[i - 1], y[i - 1], x[i], y[i]
        cx, cy = x[(i + 1) % n], y[(i + 1) % n]
        a, b, c = (
            math.hypot(bx - ax, by - ay),
            math.hypot(cx - bx, cy - by),
            math.hypot(cx - ax, cy - ay),
        )
        cross = abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
        out.append(2 * cross / (a * b * c) if a * b * c > 0 else 0.0)
    return [(out[i - 1] + 2 * out[i] + out[(i + 1) % n]) / 4 for i in range(n)]


def _ideal_speeds(x: list[float], y: list[float], p: dict) -> tuple[list[float], list[float]]:
    """Segment lengths and the fastest possible speed at each centerline point: grip-limited
    corner speeds, then acceleration and braking passes around the loop."""
    n = len(x)
    ds = [math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]) for i in range(n)]
    power = p["drag"] * p["top_speed"] ** 3
    vmax = [
        p["top_speed"]
        if k <= p["grip_aero"]
        else min(p["top_speed"], math.sqrt(p["grip_base"] / (k - p["grip_aero"])))
        for k in _curvatures(x, y)
    ]
    v = vmax[:]
    for _ in range(3):  # the loop closes, so a few passes settle the start
        for i in range(2 * n):
            j, jn = i % n, (i + 1) % n
            a = min(p["accel_max"], power / max(v[j], 5.0)) - p["drag"] * v[j] ** 2
            v[jn] = min(vmax[jn], math.sqrt(max(v[j] ** 2 + 2 * max(a, 0.0) * ds[j], 0.0)))
        for i in range(2 * n, 0, -1):
            j, jp = i % n, (i - 1) % n
            brake = p["brake_base"] + p["brake_aero"] * v[j] ** 2
            v[jp] = min(v[jp], math.sqrt(v[j] ** 2 + 2 * brake * ds[jp]))
    return ds, v


def ideal_profile(
    x: list[float], y: list[float], p: dict = PHYSICS
) -> tuple[list[float], list[float]]:
    """Cumulative distance and the fastest possible elapsed time at each centerline point."""
    n = len(x)
    ds, v = _ideal_speeds(x, y, p)
    dist, time = [0.0], [0.0]
    for i in range(n):
        dist.append(dist[-1] + ds[i])
        time.append(time[-1] + ds[i] / ((v[i] + v[(i + 1) % n]) / 2))
    return dist, time


def ideal_gate_times(
    x: list[float], y: list[float], fractions: list[float]
) -> tuple[float, list[float]]:
    """Best possible lap (s) and elapsed time (s) at each gate share of the distance."""
    dist, time = ideal_profile(x, y)
    total = dist[-1]
    out, j = [], 0
    for f in fractions:
        target = f * total
        while j < len(dist) - 2 and dist[j + 1] < target:
            j += 1
        span = dist[j + 1] - dist[j]
        k = (target - dist[j]) / span if span > 0 else 0.0
        out.append(time[j] + (time[j + 1] - time[j]) * k)
    return time[-1], out


BRAKE_DROP = 15.0  # m/s: a braking zone shorter than this speed loss gets no marker


def brake_points(x: list[float], y: list[float], p: dict = PHYSICS) -> list[dict]:
    """Where the ideal lap starts braking for each corner that costs more than BRAKE_DROP
    of speed, and which side of the track is the outside of that corner (decision 0058).

    Returns [{"distance_m": metres from the start line, "side": "left" | "right"}] in
    driving order. The markers are the latest possible braking point at the limit.
    """
    n = len(x)
    ds, v = _ideal_speeds(x, y, p)
    dist = [0.0]
    for d in ds[:-1]:
        dist.append(dist[-1] + d)
    falling = [v[(i + 1) % n] < v[i] - 1e-6 for i in range(n)]
    if all(falling) or not any(falling):
        return []
    start = next(i for i in range(n) if not falling[i])  # begin outside a braking zone
    out, zone = [], None
    for k in range(1, n + 1):
        i = (start + k) % n
        if falling[i] and zone is None:
            zone = i
        elif not falling[i] and zone is not None:
            if v[zone] - v[i] > BRAKE_DROP:
                a, b, c = (i - 3) % n, i, (i + 3) % n  # signed turn at the slowest point
                cross = (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a])
                out.append(
                    {"distance_m": round(dist[zone], 1), "side": "right" if cross > 0 else "left"}
                )
            zone = None
    return sorted(out, key=lambda b: b["distance_m"])
