"""Monthly health check (decision 0057): every check's pass, warn and fail paths, offline."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
import requests
from sqlalchemy import text
from tracksync_etl import health
from tracksync_etl.load.db import make_engine

API, WEB = "https://api.test", "https://web.test"
NOW = datetime(2027, 4, 1, 13, 17, tzinfo=UTC)


def resp(status=200, payload=None, body=""):
    return SimpleNamespace(status_code=status, json=lambda: payload or {}, text=body)


class FakeHTTP:
    """Answers by (method, url) from queued responses; an Exception in the queue is raised."""

    def __init__(self, routes):
        self.routes = {k: list(v) for k, v in routes.items()}

    def _take(self, method, url):
        r = self.routes[(method, url)].pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    def get(self, url, **kw):
        return self._take("GET", url)

    def post(self, url, **kw):
        return self._take("POST", url)


def ok_site(chat=None):
    return {
        ("GET", f"{API}/health"): [resp(payload={"database": "ok"})],
        ("GET", f"{API}/votes/open"): [resp(payload={"open": None})],
        ("GET", f"{WEB}/"): [resp(body="TrackSync")],
        ("GET", f"{WEB}/races/2024/16"): [resp(body="Italian Grand Prix")],
        ("POST", f"{API}/chat"): [
            chat
            or resp(
                payload={
                    "answer": "Stewards choose a penalty.",
                    "sources": [{"source": "fia", "section": "Article B5.11 False Start"}],
                }
            )
        ],
    }


def test_api_health_waits_out_a_cold_start():
    """Two failed tries then a healthy answer is ok, noting the retries.

    Why: Render's free API sleeps after 15 idle minutes; a monthly check almost always
    meets a cold start, which is not an outage.
    """
    tries = [requests.ConnectionError(), resp(502), resp(payload={"database": "ok"})]
    http = FakeHTTP({("GET", f"{API}/health"): tries})
    c = health.check_api_health(http, API, sleep=lambda s: None)
    assert c.status == "ok" and "2 retries" in c.detail


def test_api_health_fails_when_the_database_is_unavailable():
    """An API that answers but cannot reach Postgres fails.

    Why: /health returns 200 with database="unavailable" on purpose (so Render does not
    restart it); a paused Supabase project looks exactly like this.
    """
    http = FakeHTTP({("GET", f"{API}/health"): [resp(payload={"database": "unavailable"})]})
    c = health.check_api_health(http, API, sleep=lambda s: None)
    assert c.status == "fail" and "unavailable" in c.detail


def test_api_health_fails_after_every_try():
    """No healthy answer within the tries fails, with the last error.

    Why: a dead deploy must turn the run red, not hang or pass.
    """
    http = FakeHTTP({("GET", f"{API}/health"): [resp(503)] * 4})
    c = health.check_api_health(http, API, sleep=lambda s: None)
    assert c.status == "fail" and "503 after 4 tries" in c.detail


def test_chat_busy_is_a_warning_and_no_fia_citation_fails():
    """503 from the chat warns; an answer without an FIA source fails; a cited one passes.

    Why: free LLM tiers are sometimes busy (not our outage), but a rules answer without
    the regulations means retrieval or embeddings broke, as on 2026-12-27.
    """
    busy = FakeHTTP({("POST", f"{API}/chat"): [resp(503)]})
    assert health.check_chat(busy, API).status == "warn"
    uncited = FakeHTTP({("POST", f"{API}/chat"): [resp(payload={"answer": "x", "sources": []})]})
    assert health.check_chat(uncited, API).status == "fail"
    cited = health.check_chat(FakeHTTP(ok_site()), API)
    assert cited.status == "ok" and "B5.11" in cited.detail


def test_web_fails_when_the_race_page_is_wrong():
    """The pre-built race page must load and show its race.

    Why: a Vercel build that lost the showcase pages would still serve a 200 home page.
    """
    routes = ok_site()
    routes[("GET", f"{WEB}/races/2024/16")] = [resp(200, body="Not found")]
    assert health.check_web(FakeHTTP(routes), WEB).status == "fail"
    assert health.check_web(FakeHTTP(ok_site()), WEB).status == "ok"


@pytest.mark.parametrize(
    ("mb", "status"), [(136, "ok"), (399.9, "ok"), (400, "warn"), (475, "warn"), (475.1, "fail")]
)
def test_database_size_thresholds(mb, status):
    """Under 400 MB ok, 400-475 warns, over 475 fails.

    Why: the Supabase free tier stops writes at 500 MB; the warning leaves months of room.
    """
    assert health.db_size_status(mb).status == status


# ----------------------------------------------------------------------------- database


@pytest.fixture(scope="module")
def health_engine(fresh_database):
    engine = make_engine(fresh_database("tracksync_test_health"))
    with engine.begin() as conn:
        conn.execute(text("insert into seasons (year) values (2027)"))
        conn.execute(text("insert into circuits (id, name) values ('monza', 'Monza')"))
        conn.execute(
            text("insert into drivers (id, code, full_name) values ('lec', 'LEC', 'C. Leclerc')")
        )
    yield engine
    engine.dispose()


@pytest.fixture
def conn(health_engine):
    """A connection whose writes are rolled back, so each test starts from the seed."""
    with health_engine.connect() as c:
        tx = c.begin()
        yield c
        tx.rollback()


def add_race(conn, round_, start, results=False):
    eid = 202700 + round_
    conn.execute(
        text(
            "insert into events (id, season, round, circuit_id, name, slug, format, "
            "race_start_utc) values (:id, 2027, :r, 'monza', :n, 'x', 'conventional', :s)"
        ),
        {"id": eid, "r": round_, "n": f"Race {round_}", "s": start},
    )
    if results:
        conn.execute(
            text(
                "insert into results (event_id, session, driver_id, team_id, position) "
                "values (:id, 'R', 'lec', 'ferrari', 1)"
            ),
            {"id": eid},
        )


@pytest.mark.db
def test_results_freshness(conn):
    """The latest race older than 4 days needs race results; newer races do not count yet.

    Why: the weekly ETL loads results on Monday; a race still missing them days later means
    the ETL or its sources broke.
    """
    assert health.check_results(conn, NOW).status == "ok"  # no past races (off-season)
    add_race(conn, 1, NOW - timedelta(days=12), results=True)
    add_race(conn, 2, NOW - timedelta(days=2))  # last weekend: Monday's run not due yet
    assert health.check_results(conn, NOW).status == "ok"
    add_race(conn, 3, NOW - timedelta(days=5))
    c = health.check_results(conn, NOW)
    assert c.status == "fail" and "Race 3" in c.detail


def add_doc(conn, key, updated, embedded):
    doc = conn.execute(
        text(
            "insert into rag_documents (source, source_key, title, license, content_hash, "
            "updated_at) values ('fia', :k, :t, 'test', 'h', :u) returning id"
        ),
        {"k": key, "t": f"Doc {key}", "u": updated},
    ).scalar_one()
    vec = "[" + ",".join(["1"] + ["0"] * 767) + "]" if embedded else None
    conn.execute(
        text(
            "insert into rag_chunks (document_id, ord, content, embedding) "
            "values (:d, 0, 'text', cast(:v as extensions.vector))"
        ),
        {"d": doc, "v": vec},
    )


@pytest.mark.db
def test_unembedded_chunks_warn_when_fresh_and_fail_when_stuck(conn):
    """All embedded passes; a document updated today warns; one stuck for 2+ days fails.

    Why: on 2026-12-27 a 393-chunk regulation stayed unembedded behind green ETL runs and
    rules retrieval fell to 53% (decision 0056); this is the monthly net for that.
    """
    add_doc(conn, "a", NOW - timedelta(days=30), embedded=True)
    assert health.check_embeddings(conn, NOW).status == "ok"
    add_doc(conn, "b", NOW - timedelta(hours=5), embedded=False)
    assert health.check_embeddings(conn, NOW).status == "warn"
    add_doc(conn, "c", NOW - timedelta(days=3), embedded=False)
    c = health.check_embeddings(conn, NOW)
    assert c.status == "fail" and "Doc c" in c.detail


# ----------------------------------------------------------------------------- GitHub

FLOWS = "https://api.github.com/repos/o/r/actions/workflows"


def gh(states, run):
    flows = {"workflows": [{"name": n, "state": s} for n, s in states]}
    runs = {"workflow_runs": [run] if run else []}
    return FakeHTTP(
        {
            ("GET", FLOWS): [resp(payload=flows)],
            ("GET", f"{FLOWS}/etl.yml/runs"): [resp(payload=runs)],
        }
    )


def etl_run(conclusion, day):
    return {"conclusion": conclusion, "created_at": f"2027-03-{day}T09:45:00Z"}


ACTIVE = [("ETL", "active"), ("CI", "active")]


@pytest.mark.parametrize(
    ("states", "run", "status"),
    [
        (ACTIVE, etl_run("success", 30), "ok"),
        ([("ETL", "disabled_inactivity")], etl_run("success", 30), "fail"),
        (ACTIVE, etl_run("failure", 30), "fail"),
        (ACTIVE, etl_run("success", "01"), "fail"),  # a month old
        (ACTIVE, None, "fail"),
    ],
)
def test_workflows(states, run, status):
    """Every workflow active and a successful scheduled ETL run in the last 8 days.

    Why: GitHub disables schedules after 60 days without activity, and a failing or silent
    ETL leaves the site stale without any other alarm.
    """
    assert health.check_workflows(gh(states, run), "o/r", "token", NOW).status == status


def test_workflows_skip_without_a_token():
    """Locally there is no GITHUB_TOKEN: the check is skipped, not failed.

    Why: `make health` must be usable on a laptop.
    """
    assert health.check_workflows(FakeHTTP({}), "", "", NOW).status == "skipped"


# ----------------------------------------------------------------------------- report


def test_report_and_exit_codes(tmp_path, monkeypatch):
    """A healthy site exits 0 with a warning-free report; a warning still exits 0; an
    unreachable database fails with the error type only; --force-fail exits 1.

    Why: the workflow's red/green, the issue, and the committed public report all hang on
    this; database errors can name the host, which must never reach the public report.
    """
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)

    class Boom:
        def connect(self):
            raise RuntimeError("could not connect to db.secret-host.example:6543")

    out = tmp_path / "health.md"
    args = ["--api", API, "--web", WEB, "--report", str(out)]
    code = health.main(args, session=FakeHTTP(ok_site()), engine_factory=lambda: Boom())
    report = out.read_text()
    assert code == 1 and "Database | FAIL | unreachable (RuntimeError)" in report
    assert "secret-host" not in report and "postgresql://" not in report

    busy = ok_site(chat=resp(503))
    healthy = FakeHTTP(busy)
    db = SimpleNamespace(connect=lambda: FakeConn(), dispose=lambda: None)
    assert health.main(args, session=healthy, engine_factory=lambda: db) == 0
    assert "**All checks passed**, 1 warning" in out.read_text()

    forced = health.main(
        [*args, "--force-fail"], session=FakeHTTP(ok_site()), engine_factory=lambda: db
    )
    assert forced == 1 and "Forced failure | FAIL" in out.read_text()


class FakeConn:
    """Stands in for a healthy database: 136 MB, everything embedded, no past races."""

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, stmt, params=None):
        sql = str(stmt)
        if "pg_database_size" in sql:
            return SimpleNamespace(scalar_one=lambda: 136e6)
        if "count(*) from rag_chunks" in sql and "embedding is null" not in sql:
            return SimpleNamespace(scalar_one=lambda: 8869)
        if "embedding is null" in sql:
            return SimpleNamespace(all=lambda: [])
        return SimpleNamespace(first=lambda: None)
