import pytest
import requests
from tracksync_etl.sources.jolpica import retry_transient


def test_retries_dropped_connections_then_succeeds():
    """A dropped connection is retried with backoff and the call then succeeds.

    Why: a single RemoteDisconnected from Jolpica failed Zandvoort 2024 in the backfill.
    """
    calls, sleeps = [], []

    @retry_transient(attempts=3, base_delay=1, sleep=sleeps.append)
    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise requests.ConnectionError("Remote end closed connection")
        return "ok"

    assert flaky() == "ok"
    assert sleeps == [1, 2]


def test_gives_up_after_attempts_and_does_not_retry_other_errors():
    """Persistent outages still fail; non-network errors are not retried.

    Why: a real outage must surface (the event is then recorded as failed), and a bug
    such as a KeyError must not be hidden behind retries.
    """
    sleeps = []

    @retry_transient(attempts=2, base_delay=1, sleep=sleeps.append)
    def down():
        raise requests.Timeout("timed out")

    with pytest.raises(requests.Timeout):
        down()
    assert sleeps == [1]

    @retry_transient(attempts=3, base_delay=1, sleep=sleeps.append)
    def bug():
        raise KeyError("x")

    with pytest.raises(KeyError):
        bug()
    assert sleeps == [1]


def test_rate_limit_waits_a_full_minute_then_succeeds():
    """A Jolpica 429 (surfaced by FastF1 as ErgastInvalidRequestError) waits ~60 s and retries.

    Why: the 2024 re-run hit 'Too Many Requests' on Zandvoort; the generic invalid-request
    error must still not be retried for real bad requests.
    """
    from fastf1.exceptions import ErgastInvalidRequestError

    sleeps, calls = [], []

    @retry_transient(attempts=3, base_delay=1, sleep=sleeps.append)
    def limited():
        calls.append(1)
        if len(calls) == 1:
            raise ErgastInvalidRequestError("Invalid request\nServer response: 'Too Many Requests'")
        return "ok"

    assert limited() == "ok"
    assert sleeps == [60.0]

    @retry_transient(attempts=3, base_delay=1, sleep=sleeps.append)
    def bad_request():
        raise ErgastInvalidRequestError("Invalid request\nServer response: 'Bad Request'")

    with pytest.raises(ErgastInvalidRequestError):
        bad_request()
    assert sleeps == [60.0]


def test_fastf1_hourly_cap_waits_without_using_up_attempts():
    """FastF1's 200 calls/hour RateLimitExceededError waits in 5-minute steps, then retries.

    Why: a 15-season backfill needs ~4,400 Jolpica calls; hitting the hourly cap must
    pause the run, not fail every remaining event (decision 0045).
    """
    from fastf1.exceptions import RateLimitExceededError

    sleeps, calls = [], []

    @retry_transient(attempts=1, base_delay=1, sleep=sleeps.append)
    def capped():
        calls.append(1)
        if len(calls) <= 3:
            raise RateLimitExceededError("*.jolpi.ca: 200 calls/h")
        return "ok"

    assert capped() == "ok"
    assert sleeps == [300.0, 300.0, 300.0]


def test_fastf1_hourly_cap_gives_up_after_75_minutes():
    """If the cap never clears, the error surfaces after 15 waits.

    Why: a stuck limiter must not hang a CI job until its timeout.
    """
    from fastf1.exceptions import RateLimitExceededError

    sleeps = []

    @retry_transient(attempts=2, base_delay=1, sleep=sleeps.append)
    def always():
        raise RateLimitExceededError("*.jolpi.ca: 200 calls/h")

    with pytest.raises(RateLimitExceededError):
        always()
    assert sleeps == [300.0] * 15


class _Page:
    """Stand-in for a FastF1 ErgastMultiResponse page."""

    def __init__(self, rows, offset, limit, total, pages):
        import pandas as pd

        self.content = [pd.DataFrame(rows)]
        self._response_headers = {"offset": offset, "limit": limit, "total": total}
        self.total_results = total
        self._pages = pages

    def get_next_result_page(self):
        return self._pages.pop(0)


def test_all_pages_follows_jolpica_paging_to_the_end():
    """Every 100-row page is fetched and concatenated, and no extra page is requested.

    Why: Jolpica caps pages at 100 rows and a race has ~1,100 lap rows; stopping after
    the first page would silently keep only the first few laps.
    """
    from tracksync_etl.sources.jolpica import _all_pages

    rest = []
    p3 = _Page([{"n": 5}], 4, 2, 5, rest)
    p2 = _Page([{"n": 3}, {"n": 4}], 2, 2, 5, rest)
    rest.extend([p2, p3])
    p1 = _Page([{"n": 1}, {"n": 2}], 0, 2, 5, rest)
    df = _all_pages(p1)
    assert list(df["n"]) == [1, 2, 3, 4, 5]
    assert rest == []


def test_jolpica_server_errors_wait_longer_and_recover():
    """A Jolpica 502 or a reason-less 530 waits 1, then 2 minutes, and the call succeeds.

    Why: on 2026-12-18 Jolpica answered 'Bad Gateway' then 530 for a while; without a retry
    the 2022 backfill lost its last two races and the season's standings.
    """
    from fastf1.exceptions import ErgastInvalidRequestError

    sleeps, calls = [], []
    errors = ["Bad Gateway", "<none>"]

    @retry_transient(attempts=1, base_delay=1, sleep=sleeps.append)
    def flaky():
        calls.append(1)
        if errors:
            raise ErgastInvalidRequestError(
                f"Invalid request to Ergast (x)\nServer response: '{errors.pop(0)}'"
            )
        return "ok"

    assert flaky() == "ok"
    assert sleeps == [60.0, 120.0]


def test_jolpica_outage_gives_up_after_the_waits_but_bad_requests_fail_at_once():
    """A lasting outage fails after ~28 minutes of waits; a real 400 is never retried.

    Why: one long outage must not hang a CI job forever, and a genuine bad request must
    surface immediately.
    """
    from fastf1.exceptions import ErgastInvalidRequestError
    from tracksync_etl.sources.jolpica import SERVER_ERROR_WAITS

    sleeps = []

    @retry_transient(attempts=1, base_delay=1, sleep=sleeps.append)
    def down():
        raise ErgastInvalidRequestError(
            "Invalid request to Ergast (x)\nServer response: 'Service Unavailable'"
        )

    with pytest.raises(ErgastInvalidRequestError):
        down()
    assert sleeps == list(SERVER_ERROR_WAITS)

    sleeps.clear()

    @retry_transient(attempts=3, base_delay=1, sleep=sleeps.append)
    def bad():
        raise ErgastInvalidRequestError(
            "Invalid request to Ergast (x)\nServer response: 'Bad Request'"
        )

    with pytest.raises(ErgastInvalidRequestError):
        bad()
    assert sleeps == []
