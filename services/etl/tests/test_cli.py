from datetime import UTC, datetime

from tracksync_etl import cli
from tracksync_etl.pipeline import EventReport


class FakeStore:
    engine = None  # handed to the (stubbed) knowledge refresh

    def __init__(self):
        self.finished = None

    def start_run(self, args):
        return 1

    def finish_run(self, run_id, status, counts, error=None):
        self.finished = (status, counts, error)


def _event(rnd):
    return {
        "id": 202300 + rnd,
        "season": 2023,
        "round": rnd,
        "race_start_utc": datetime(2023, 3, rnd, tzinfo=UTC),
    }


def test_one_failing_event_does_not_abort_the_season(monkeypatch):
    """An exception in one event is recorded and the remaining events still run.

    Why: a single malformed source row must not stop a multi-hour backfill; the run
    still exits non-zero so CI shows the failure.
    """
    store = FakeStore()
    ingested = []

    class FakePipeline:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            return [_event(1), _event(2), _event(3)]

        def ingest_event(self, event):
            if event["round"] == 2:
                raise ValueError("bad row")
            ingested.append(event["round"])
            return EventReport(event["id"])

        def ingest_standings(self, season):
            return 0

    monkeypatch.setattr(cli, "configure_fastf1", lambda path: None)
    monkeypatch.setattr(cli, "make_engine", lambda url: None)
    monkeypatch.setattr(cli, "Store", lambda engine: store)
    monkeypatch.setattr(cli, "Pipeline", FakePipeline)
    monkeypatch.setattr(cli, "select_events", lambda events, args, st, now: events)

    assert cli.main(["--season", "2023"]) == 1
    assert ingested == [1, 3]
    status, counts, error = store.finished
    assert status == "failed"
    assert "202302" in counts["failed_events"] and "bad row" in counts["failed_events"]["202302"]
    assert "202302" in error


def _fake_pipeline(loaded_laps: int):
    class FakePipeline:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            return [_event(1)]

        def ingest_event(self, event):
            report = EventReport(event["id"])
            report.counts["laps"] = loaded_laps
            return report

        def ingest_standings(self, season):
            return 0

    return FakePipeline


def _patch(monkeypatch, store, pipeline, refits):
    monkeypatch.setattr(cli, "configure_fastf1", lambda path: None)
    monkeypatch.setattr(cli, "make_engine", lambda url: None)
    monkeypatch.setattr(cli, "Store", lambda engine: store)
    monkeypatch.setattr(cli, "Pipeline", pipeline)
    monkeypatch.setattr(cli, "select_events", lambda events, args, st, now: events)
    monkeypatch.setattr(cli.fit_models, "refit_all", lambda st: refits.append(st) or 26)
    rag_calls: list[dict] = []

    def fake_refresh(engine, cache, embedder, **kw):
        rag_calls.append(kw)
        return {"rag_documents": len(kw.get("event_ids") or []) or 99}

    monkeypatch.setattr(cli, "refresh_knowledge", fake_refresh)
    return rag_calls


def test_fit_models_alone_skips_ingestion(monkeypatch):
    """`--fit-models` without a season refits the model and ingests nothing.

    Why: after a model change we refit production without re-downloading any data.
    """
    store, refits = FakeStore(), []

    class NoIngest:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            raise AssertionError("must not ingest")

    _patch(monkeypatch, store, NoIngest, refits)
    assert cli.main(["--fit-models"]) == 0
    assert refits == [store]
    assert store.finished[0] == "ok" and store.finished[1]["model_params"] == 26


def test_a_run_that_loads_laps_refits_the_model(monkeypatch):
    """Loading any event's laps triggers a refit at the end of the run.

    Why: the weekly cron must keep the model current without a second job.
    """
    store, refits = FakeStore(), []
    _patch(monkeypatch, store, _fake_pipeline(loaded_laps=900), refits)
    assert cli.main(["--season", "2023"]) == 0
    assert refits == [store]


def test_a_run_that_loads_nothing_does_not_refit(monkeypatch):
    """No new laps, no refit.

    Why: a scheduled run in a week without a race should stay cheap.
    """
    store, refits = FakeStore(), []
    _patch(monkeypatch, store, _fake_pipeline(loaded_laps=0), refits)
    assert cli.main(["--season", "2023"]) == 0
    assert refits == []


def test_a_failed_refit_fails_the_run(monkeypatch):
    """If fitting raises, the loaded data stays and the run exits non-zero.

    Why: a stale model must be noticed (red CI job), but must not roll back the load.
    """
    store, refits = FakeStore(), []
    _patch(monkeypatch, store, _fake_pipeline(loaded_laps=900), refits)

    def boom(st):
        raise RuntimeError("singular matrix")

    monkeypatch.setattr(cli.fit_models, "refit_all", boom)
    assert cli.main(["--season", "2023"]) == 1
    status, counts, error = store.finished
    assert status == "failed" and "singular matrix" in counts["model_fit_error"]
    assert counts["failed_events"] == {} and "model fit failed" in error


def test_fit_models_cannot_be_a_dry_run():
    """`--fit-models --dry-run` is rejected at argument parsing.

    Why: fitting writes to the database; a dry run promising no writes must not.
    """
    import pytest

    with pytest.raises(SystemExit):
        cli.parse_args(["--fit-models", "--dry-run"])


def test_rag_alone_rebuilds_the_knowledge_base_without_ingesting(monkeypatch):
    """`--rag` rebuilds every knowledge source (full) and loads no race data.

    Why: after a source or chunking change we rebuild the knowledge base on its own.
    """
    store, refits = FakeStore(), []

    class NoIngest:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            raise AssertionError("must not ingest")

    rag_calls = _patch(monkeypatch, store, NoIngest, refits)
    assert cli.main(["--rag"]) == 0
    assert rag_calls[0]["full"] is True and rag_calls[0]["event_ids"] == []
    assert refits == []  # --rag alone does not refit the race model


def test_loading_races_refreshes_their_knowledge(monkeypatch):
    """A run that loads races refreshes those races' summaries and articles only.

    Why: the weekly cron must keep chat answers current without rebuilding everything.
    """
    store, refits = FakeStore(), []
    rag_calls = _patch(monkeypatch, store, _fake_pipeline(loaded_laps=900), refits)
    assert cli.main(["--season", "2023"]) == 0
    assert rag_calls == [rag_calls[0]] and rag_calls[0]["full"] is False
    assert rag_calls[0]["event_ids"] == [202301]


def test_a_failed_knowledge_refresh_fails_the_run(monkeypatch):
    """A knowledge-base error keeps the loaded data but makes the run exit non-zero.

    Why: a silently stale knowledge base would make the chat cite outdated races.
    """
    store, refits = FakeStore(), []
    _patch(monkeypatch, store, _fake_pipeline(loaded_laps=900), refits)

    def boom(*a, **k):
        raise RuntimeError("wikipedia down")

    monkeypatch.setattr(cli, "refresh_knowledge", boom)
    assert cli.main(["--season", "2023"]) == 1
    status, counts, error = store.finished
    assert status == "failed" and "wikipedia down" in counts["rag_error"]
    assert "knowledge base refresh failed" in error


def test_season_ranges_parse_newest_first_and_reject_pre_2008():
    """`--seasons 2008-2022` becomes 2022..2008; seasons before 2008 are refused.

    Why: a backfill fills recent years first (most visited), and 2008 is the agreed floor
    (decision 0039).
    """
    import pytest

    assert cli.parse_args(["--seasons", "2008-2010"]).seasons == [2010, 2009, 2008]
    assert cli.parse_args(["--seasons", "2015"]).seasons == [2015]
    bad_args = [
        ["--seasons", "2005-2010"],
        ["--season", "2007"],
        ["--season", "2012", "--seasons", "2010-2011"],
        ["--seasons", "2010-2011", "--event", "3"],
        ["--seasons", "abc"],
        ["--seasons", "2012", "--missing-only", "--dry-run"],
    ]
    for bad in bad_args:
        with pytest.raises(SystemExit):
            cli.parse_args(bad)


class _HasData:
    """Store stub whose has_session_data says which events are already loaded."""

    def __init__(self, loaded):
        self.loaded = loaded

        class _Conn:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        self.engine = type("E", (), {"connect": lambda _self: _Conn()})()

    def has_session_data(self, conn, event_id):
        return event_id in self.loaded


def test_missing_only_skips_loaded_events():
    """With --missing-only, events that already have results and laps are skipped.

    Why: a backfill that stops at its time budget resumes where it left off instead of
    re-downloading seasons it already loaded.
    """
    events = [_event(1), _event(2), _event(3)]
    args = cli.parse_args(["--season", "2023", "--missing-only"])
    now = datetime(2024, 1, 1, tzinfo=UTC)
    chosen = cli.select_events(events, args, _HasData({202301, 202303}), now)
    assert [e["round"] for e in chosen] == [2]


def test_time_budget_stops_cleanly_and_ends_partial(monkeypatch):
    """Past the time budget no new event starts, the run ends green (partial), listing them.

    Why: a CI job killed at its timeout loses its cache and its etl_runs record; stopping
    ourselves keeps both and lets the next run resume.
    """
    store, refits = FakeStore(), []
    _patch(monkeypatch, store, _fake_pipeline(loaded_laps=900), refits)
    clock = iter([0.0, 0.0] + [10_000.0] * 50)  # started, first check, then far past budget
    monkeypatch.setattr(cli.time, "monotonic", lambda: next(clock))
    assert cli.main(["--seasons", "2023-2024", "--time-budget-min", "60"]) == 0
    status, counts, _ = store.finished
    assert status == "partial"
    assert counts["out_of_time"]


def test_backfill_of_old_seasons_neither_refits_nor_refreshes_knowledge(monkeypatch):
    """Loading 2012 laps triggers no model refit and no per-race knowledge refresh.

    Why: old laps have no compounds to fit (0045), and refreshing hundreds of races'
    knowledge inside a backfill would outlast the job; the daily --rag run covers them.
    """
    store, refits = FakeStore(), []

    class OldPipeline:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            return [{"id": season * 100 + 1, "season": season, "round": 1,
                     "race_start_utc": datetime(season, 3, 1, tzinfo=UTC)}]  # fmt: skip

        def ingest_event(self, event):
            report = EventReport(event["id"])
            report.counts["laps"] = 1100
            return report

        def ingest_standings(self, season):
            return 0

    rag_calls = _patch(monkeypatch, store, OldPipeline, refits)
    assert cli.main(["--seasons", "2011-2012"]) == 0
    assert refits == []
    assert rag_calls == []


def test_a_failed_standings_call_does_not_stop_the_other_seasons(monkeypatch):
    """Standings that fail are recorded like a failed event; later seasons still load.

    Why: on 2026-12-18 a Jolpica outage at the standings call ended the whole 2022 run;
    in a multi-season backfill that would have dropped every remaining season.
    """
    store, refits = FakeStore(), []
    loaded = []

    class Flaky:
        def __init__(self, *a, **k):
            pass

        def ingest_schedule(self, season):
            return [{"id": season * 100 + 1, "season": season, "round": 1,
                     "race_start_utc": datetime(season, 3, 1, tzinfo=UTC)}]  # fmt: skip

        def ingest_event(self, event):
            loaded.append(event["season"])
            return EventReport(event["id"])

        def ingest_standings(self, season):
            if season == 2012:
                raise RuntimeError("Bad Gateway")
            return 40

    _patch(monkeypatch, store, Flaky, refits)
    assert cli.main(["--seasons", "2011-2012"]) == 1
    assert loaded == [2012, 2011]
    status, counts, error = store.finished
    assert status == "failed" and "standings:2012" in counts["failed_events"]
    assert counts["standings"] == 40 and "standings:2012" in error
