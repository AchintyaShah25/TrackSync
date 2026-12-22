"""The racing game's handling constants and its theoretical best lap (decision 0054).

One source of truth: the constants travel to the browser with each track, and the server
uses them to work out the fastest lap and sections the car can physically do, which the
time-trial checks compare submissions with. Change PHYSICS_VERSION whenever a constant
changes, so laps from different handling never share a board.

Calibrated on 2026-12-22 against ten circuits: the ideal lap on the centerline (which is the
pole lap's own path, decision 0007) averages the real pole time, from 0.85x to 1.08x.
"""

from __future__ import annotations

import math

PHYSICS_VERSION = 1
PHYSICS = {
    "version": PHYSICS_VERSION,
    "grip_base": 16.0,  # m/s^2 of lateral grip with no downforce (~1.6 g)
    "grip_aero": 0.0045,  # extra grip per (m/s)^2: ~4.6 g at 80 m/s
    "accel_max": 11.0,  # m/s^2, traction limit at low speed
    "top_speed": 92.0,  # m/s (331 km/h), where power equals drag
    "drag": 0.0014,  # m/s^2 per (m/s)^2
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


def ideal_profile(
    x: list[float], y: list[float], p: dict = PHYSICS
) -> tuple[list[float], list[float]]:
    """Cumulative distance and the fastest possible elapsed time at each centerline point
    (grip-limited corner speeds, then acceleration and braking passes around the loop)."""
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
