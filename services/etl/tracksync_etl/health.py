"""Monthly production health check (decision 0057): python -m tracksync_etl.health.

Checks the live API, web app and chat, the database (size, embeddings, results freshness)
and the GitHub workflows, then writes a short markdown report. The report is committed to
the public repo, so it holds statuses, sizes and counts only: never connection details,
keys or full chat answers. Exit code 1 when any check fails; warnings do not fail.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal

import requests
from sqlalchemy import text
from sqlalchemy.engine import Connection

API_URL = "https://tracksync-api.onrender.com"
WEB_URL = "https://tracksync-ruddy.vercel.app"
RACE_PAGE = ("/races/2024/16", "Italian")  # pre-built at deploy time (decision 0047)
CHAT_QUESTION = "What is the penalty for a false start?"
DB_WARN_MB, DB_FAIL_MB = 400, 475  # Supabase free tier: 500 MB
STUCK_AFTER = timedelta(days=2)  # the daily --rag run embeds new documents within a day
RESULTS_AFTER = timedelta(days=4)  # the Monday ETL loads a race weekend's results
ETL_RECENT = timedelta(days=8)  # scheduled ETL runs daily (--rag) and weekly
TIMEOUT = 60

Status = Literal["ok", "warn", "fail", "skipped"]


@dataclass(frozen=True)
class Check:
    name: str
    status: Status
    detail: str


def _error(e: Exception) -> str:
    """The exception's type only: database errors can name the host, which stays private."""
    return type(e).__name__


# ----------------------------------------------------------------------------- HTTP


def check_api_health(
    session, api: str, tries: int = 4, wait_s: float = 30, sleep: Callable = time.sleep
) -> Check:
    """`/health` answers with the database reachable. Render's free instance sleeps, so a
    cold start gets a few tries before it counts as down."""
    last = "no answer"
    for attempt in range(tries):
        try:
            resp = session.get(f"{api}/health", timeout=TIMEOUT)
            if resp.status_code == 200:
                db = resp.json().get("database")
                if db == "ok":
                    woke = f" after {attempt} retr{'y' if attempt == 1 else 'ies'}"
                    return Check("API health", "ok", "database ok" + (woke if attempt else ""))
                return Check("API health", "fail", f"API up, database {db}")
            last = f"HTTP {resp.status_code}"
        except requests.RequestException as e:
            last = _error(e)
        if attempt < tries - 1:
            sleep(wait_s)
    return Check("API health", "fail", f"{last} after {tries} tries")


def check_api_data(session, api: str) -> Check:
    """A database-backed public endpoint answers (not just the liveness route)."""
    try:
        resp = session.get(f"{api}/votes/open", timeout=TIMEOUT)
    except requests.RequestException as e:
        return Check("API data", "fail", _error(e))
    if resp.status_code == 200:
        return Check("API data", "ok", "/votes/open answered")
    return Check("API data", "fail", f"/votes/open HTTP {resp.status_code}")


def check_web(session, web: str) -> Check:
    """The home page and a pre-built race page load from Vercel."""
    path, expect = RACE_PAGE
    try:
        home = session.get(f"{web}/", timeout=TIMEOUT)
        race = session.get(f"{web}{path}", timeout=TIMEOUT)
    except requests.RequestException as e:
        return Check("Web", "fail", _error(e))
    if home.status_code != 200:
        return Check("Web", "fail", f"home page HTTP {home.status_code}")
    if race.status_code != 200 or expect not in race.text:
        return Check("Web", "fail", f"{path} HTTP {race.status_code}, '{expect}' missing")
    return Check("Web", "ok", f"home page and {path} load")


def check_chat(session, api: str) -> Check:
    """One rules question answered with an FIA citation: the LLM chain, embeddings and
    retrieval all working. Busy free LLM tiers (503) are a warning, not an outage."""
    try:
        resp = session.post(
            f"{api}/chat",
            json={"messages": [{"role": "user", "content": CHAT_QUESTION}]},
            timeout=120,
        )
    except requests.RequestException as e:
        return Check("Chat", "fail", _error(e))
    if resp.status_code == 503:
        return Check("Chat", "warn", "LLM providers busy (503)")
    if resp.status_code != 200:
        return Check("Chat", "fail", f"HTTP {resp.status_code}")
    body = resp.json()
    fia = [s for s in body.get("sources", []) if s.get("source") == "fia"]
    if not body.get("answer") or not fia:
        return Check("Chat", "fail", "answered without an FIA citation")
    section = fia[0].get("section") or fia[0].get("title", "")
    return Check("Chat", "ok", f"cites {section}")


# ----------------------------------------------------------------------------- database


def db_size_status(mb: float) -> Check:
    if mb > DB_FAIL_MB:
        return Check("Database size", "fail", f"{mb:.0f} MB of 500 MB")
    if mb >= DB_WARN_MB:
        return Check("Database size", "warn", f"{mb:.0f} MB of 500 MB")
    return Check("Database size", "ok", f"{mb:.0f} MB of 500 MB")


def check_db_size(conn: Connection) -> Check:
    total = conn.execute(text("select pg_database_size(current_database())")).scalar_one()
    return db_size_status(total / 1e6)


def check_embeddings(conn: Connection, now: datetime) -> Check:
    """Every knowledge-base chunk has a vector, except documents the daily run has not had
    a chance to embed yet. A stuck document is how rules retrieval fell to 53% on
    2026-12-27 behind green ETL runs (decision 0056)."""
    rows = conn.execute(
        text(
            """
            select d.title, d.updated_at, count(*) as chunks
            from rag_chunks c join rag_documents d on d.id = c.document_id
            where c.embedding is null
            group by d.id, d.title, d.updated_at
            order by d.updated_at
            """
        )
    ).all()
    total = conn.execute(text("select count(*) from rag_chunks")).scalar_one()
    if not rows:
        return Check("Knowledge base", "ok", f"all {total:,} chunks embedded")
    stuck = [r for r in rows if r.updated_at < now - STUCK_AFTER]
    missing = sum(r.chunks for r in rows)
    names = ", ".join(r.title for r in (stuck or rows)[:3])
    if stuck:
        return Check(
            "Knowledge base", "fail", f"{missing:,} chunks unembedded for over 2 days: {names}"
        )
    return Check("Knowledge base", "warn", f"{missing:,} chunks waiting for today's run: {names}")


def check_results(conn: Connection, now: datetime) -> Check:
    """The latest race that started more than 4 days ago has its race results loaded."""
    row = conn.execute(
        text(
            """
            select e.season, e.name,
                   exists (select 1 from results r where r.event_id = e.id and r.session = 'R')
                     as loaded
            from events e
            where e.race_start_utc < :cutoff
            order by e.race_start_utc desc limit 1
            """
        ),
        {"cutoff": now - RESULTS_AFTER},
    ).first()
    if row is None:
        return Check("Results freshness", "ok", "no past races")
    label = f"{row.season} {row.name}"
    if row.loaded:
        return Check("Results freshness", "ok", f"latest past race loaded: {label}")
    return Check("Results freshness", "fail", f"no race results for {label}")


# ----------------------------------------------------------------------------- GitHub


def check_workflows(session, repo: str, token: str, now: datetime) -> Check:
    """Every workflow is enabled and the scheduled ETL ran successfully within 8 days.
    GitHub disables schedules after 60 days without repository activity."""
    if not (repo and token):
        return Check("GitHub workflows", "skipped", "no GITHUB_TOKEN")
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}
    base = f"https://api.github.com/repos/{repo}/actions/workflows"
    try:
        flows = session.get(base, headers=headers, timeout=TIMEOUT).json()["workflows"]
        runs = session.get(
            f"{base}/etl.yml/runs",
            params={"event": "schedule", "status": "completed", "per_page": 1},
            headers=headers,
            timeout=TIMEOUT,
        ).json()["workflow_runs"]
    except (requests.RequestException, KeyError, ValueError) as e:
        return Check("GitHub workflows", "fail", f"GitHub API: {_error(e)}")
    off = [f"{f['name']} ({f['state']})" for f in flows if f.get("state") != "active"]
    if off:
        return Check("GitHub workflows", "fail", "not active: " + ", ".join(off))
    if not runs:
        return Check("GitHub workflows", "fail", "no scheduled ETL run found")
    last = runs[0]
    when = datetime.fromisoformat(last["created_at"].replace("Z", "+00:00"))
    if last.get("conclusion") != "success":
        return Check("GitHub workflows", "fail", f"last scheduled ETL run {last.get('conclusion')}")
    if when < now - ETL_RECENT:
        return Check("GitHub workflows", "fail", f"no scheduled ETL run since {when:%Y-%m-%d}")
    return Check(
        "GitHub workflows",
        "ok",
        f"{len(flows)} active; last scheduled ETL run succeeded {when:%Y-%m-%d}",
    )


# ----------------------------------------------------------------------------- report


def render(checks: list[Check], now: datetime) -> str:
    fails = [c for c in checks if c.status == "fail"]
    warns = [c for c in checks if c.status == "warn"]
    if fails:
        overall = f"**{len(fails)} problem{'s' * (len(fails) != 1)}**"
    else:
        overall = "**All checks passed**"
    if warns:
        overall += f", {len(warns)} warning{'s' * (len(warns) != 1)}"
    lines = [
        "# Health check",
        "",
        f"Last checked {now:%Y-%m-%d %H:%M} UTC. {overall}.",
        "",
        "Generated monthly by [.github/workflows/health.yml](../.github/workflows/health.yml)",
        "([decision 0057](decisions/0057-monthly-health-check.md)); a failure opens an issue",
        "labelled `health`.",
        "",
        "| Check | Status | Detail |",
        "|---|---|---|",
        *(f"| {c.name} | {c.status.upper()} | {c.detail} |" for c in checks),
        "",
    ]
    return "\n".join(lines)


def run_checks(args, session, engine_factory, now: datetime) -> list[Check]:
    checks = [
        check_api_health(session, args.api),
        check_api_data(session, args.api),
        check_web(session, args.web),
        check_chat(session, args.api),
    ]
    try:
        engine = engine_factory()
        with engine.connect() as conn:
            checks += [
                check_db_size(conn),
                check_embeddings(conn, now),
                check_results(conn, now),
            ]
        engine.dispose()
    except Exception as e:  # unreachable or paused database: one clear failure
        checks.append(Check("Database", "fail", f"unreachable ({_error(e)})"))
    checks.append(
        check_workflows(
            session,
            os.environ.get("GITHUB_REPOSITORY", ""),
            os.environ.get("GITHUB_TOKEN", ""),
            now,
        )
    )
    if args.force_fail:
        checks.append(Check("Forced failure", "fail", "--force-fail (testing the issue path)"))
    return checks


def main(argv: list[str] | None = None, session=None, engine_factory=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--api", default=API_URL)
    p.add_argument("--web", default=WEB_URL)
    p.add_argument("--report", type=Path, help="write the markdown report here")
    p.add_argument("--force-fail", action="store_true", help="add a failing check (testing)")
    args = p.parse_args(argv)
    if engine_factory is None:
        from .config import Settings
        from .load.db import make_engine

        def engine_factory():
            return make_engine(Settings.from_env().database_url)

    now = datetime.now(UTC)
    checks = run_checks(args, session or requests.Session(), engine_factory, now)
    report = render(checks, now)
    print(report)
    if args.report:
        args.report.write_text(report)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as f:
            f.write(report)
    return 1 if any(c.status == "fail" for c in checks) else 0


if __name__ == "__main__":
    sys.exit(main())
