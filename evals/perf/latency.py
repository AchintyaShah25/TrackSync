"""Warm API latency (SPEC section 6: p95 on warm requests). Standard library only.

    uv run python evals/perf/latency.py                     # production API
    uv run python evals/perf/latency.py --base http://127.0.0.1:8000 --n 10

Wakes the API first (Render's free plan sleeps), discards one warm-up call per endpoint,
then times `--n` sequential requests per endpoint from this machine, so the numbers
include the network round trip. POST /strategy/simulate is rate-limited (10 a minute per
client, decision 0023), so it gets fewer samples, spaced out. Writes results.md and
results.json next to this file.
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).parent
UA = "f1-analytics-perf/0.1 (unofficial, non-commercial)"
MONZA_2024 = 202416  # the forecast showcase race

GETS = {
    "/seasons": "/seasons",
    "/seasons/{year}/events": "/seasons/2025/events",
    "/standings/{year}": "/standings/2025",
    "/events/{id}": f"/events/{MONZA_2024}",
    "/events/{id}/results": f"/events/{MONZA_2024}/results",
    "/events/{id}/stints": f"/events/{MONZA_2024}/stints",
    "/events/{id}/laps (500 rows)": f"/events/{MONZA_2024}/laps?limit=500",
    "/events/{id}/traces (2 drivers)": f"/events/{MONZA_2024}/traces?drivers=VER,NOR&session=Q",
    "/circuits/{id}": "/circuits/monza",
}
SIMULATE_BODY = {
    "event_id": MONZA_2024,
    "driver_id": "piastri",
    "seed": 1,
    "runs": 500,
    "safety_cars": "actual",
    "strategies": [
        {"label": "A", "stints": [{"compound": "MEDIUM", "laps": 15},
                                  {"compound": "HARD", "laps": 38}]},
        {"label": "B", "stints": [{"compound": "MEDIUM", "laps": 21},
                                  {"compound": "HARD", "laps": 32}]},
    ],
}  # fmt: skip


def call(base: str, path: str, body: dict | None = None) -> tuple[float, int, int]:
    """(milliseconds, status, response bytes) for one request."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        base + path,
        data=data,
        headers={"User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "gzip"}
        | ({"Content-Type": "application/json"} if data else {}),
        method="POST" if data else "GET",
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read()
            status = resp.status
    except urllib.error.HTTPError as err:
        raw, status = err.read(), err.code
    return (time.perf_counter() - t0) * 1000, status, len(raw)


def pct(values: list[float], p: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, round(p / 100 * (len(s) - 1)))]


def wake(base: str) -> float:
    t0 = time.perf_counter()
    for _ in range(12):
        try:
            _, status, _ = call(base, "/health")
            if status == 200:
                return (time.perf_counter() - t0) * 1000
        except OSError:
            time.sleep(5)
    raise SystemExit("API did not wake up")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="https://tracksync-api.onrender.com")
    ap.add_argument("--n", type=int, default=30)
    ap.add_argument("--simulate-n", type=int, default=6)
    args = ap.parse_args()
    base = args.base.rstrip("/")

    wake_ms = wake(base)
    rows = []
    for name, path in GETS.items():
        call(base, path)  # warm-up
        samples, size, statuses = [], 0, set()
        for _ in range(args.n):
            ms, status, size = call(base, path)
            samples.append(ms)
            statuses.add(status)
        rows.append({"endpoint": "GET " + name, "n": args.n, "statuses": sorted(statuses),
                     "p50_ms": round(pct(samples, 50)), "p95_ms": round(pct(samples, 95)),
                     "bytes": size})  # fmt: skip
        print(f"{name:34} p50 {rows[-1]['p50_ms']:5} ms  p95 {rows[-1]['p95_ms']:5} ms")
    samples, statuses = [], set()
    for i in range(args.simulate_n):
        ms, status, size = call(base, "/strategy/simulate", SIMULATE_BODY)
        samples.append(ms)
        statuses.add(status)
        if i < args.simulate_n - 1:
            time.sleep(7)  # stay under 10 a minute
    rows.append({"endpoint": "POST /strategy/simulate (2 strategies x 500 runs)",
                 "n": args.simulate_n, "statuses": sorted(statuses),
                 "p50_ms": round(pct(samples, 50)), "p95_ms": round(pct(samples, 95)),
                 "bytes": size})  # fmt: skip
    print(f"simulate p50 {rows[-1]['p50_ms']} ms  p95 {rows[-1]['p95_ms']} ms")

    gets = [r for r in rows if r["endpoint"].startswith("GET")]
    summary = {
        "date": datetime.now(UTC).strftime("%Y-%m-%d"),
        "base": base,
        "wake_ms": round(wake_ms),
        "get_p95_ms_max": max(r["p95_ms"] for r in gets),
        "get_p95_ms_median": round(statistics.median(r["p95_ms"] for r in gets)),
        "rows": rows,
    }
    (HERE / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    lines = [
        "# API latency (warm)",
        "",
        f"Measured {summary['date']} against `{base}` from a home connection, so times include "
        "the network round trip. Sequential requests after one warm-up call per endpoint; "
        f"the first /health call took {summary['wake_ms']} ms (well under a second means the API "
        "was already awake; a cold start takes up to a minute). "
        "Generated by `evals/perf/latency.py`.",
        "",
        "| Endpoint | n | p50 | p95 | Response size |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        ok = "" if r["statuses"] == [200] else f" (status {r['statuses']})"
        lines.append(f"| `{r['endpoint']}`{ok} | {r['n']} | {r['p50_ms']} ms | {r['p95_ms']} ms "
                     f"| {r['bytes'] / 1024:.1f} KB |")  # fmt: skip
    lines += [
        "",
        f"Read endpoints: median p95 {summary['get_p95_ms_median']} ms, "
        f"worst p95 {summary['get_p95_ms_max']} ms.",
        "",
    ]
    (HERE / "results.md").write_text("\n".join(lines))


if __name__ == "__main__":
    main()
