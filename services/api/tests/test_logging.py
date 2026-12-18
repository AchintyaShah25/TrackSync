"""Structured logs, request ids, slow-request warnings and the 500 handler (decision 0041).

No database: the app is built with an unreachable DATABASE_URL and test-only routes.
"""

import asyncio
import json
import logging

import httpx
import pytest
from app.config import Settings
from app.logging_setup import JsonFormatter
from app.main import create_app

DEAD_DB = "postgresql://nobody:wrong@127.0.0.1:1/none"
ORIGIN = "http://localhost:3000"


def make_app(**overrides):
    app = create_app(Settings(database_url=DEAD_DB, web_origin=ORIGIN, **overrides))

    async def ok():
        return {"ok": True}

    async def boom():
        raise RuntimeError("database exploded")

    async def slow():
        await asyncio.sleep(0.02)
        return {"ok": True}

    app.add_api_route("/test/ok", ok)
    app.add_api_route("/test/boom", boom)
    app.add_api_route("/test/slow/{n}", slow)
    return app


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=make_app(), raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


def lines(caplog, logger):
    """The records of one logger, rendered exactly as Render would show them."""
    fmt = JsonFormatter()
    return [json.loads(fmt.format(r)) for r in caplog.records if r.name == logger]


async def test_every_response_carries_a_request_id(client):
    """Responses get an X-Request-ID; a caller's plain id is kept, an unsafe one replaced.

    Why: the id is how a user-visible error is matched to its log line on Render, and a
    caller must not be able to inject text into our logs through the header.
    """
    r = await client.get("/test/ok")
    assert len(r.headers["x-request-id"]) == 16
    assert (await client.get("/test/ok", headers={"X-Request-ID": "abc-123"})).headers[
        "x-request-id"
    ] == "abc-123"
    evil = 'x\n{"level": "ERROR"}'
    assert (await client.get("/test/ok", headers={"X-Request-ID": evil})).headers[
        "x-request-id"
    ] != evil


async def test_access_log_is_one_json_line_per_request(client, caplog):
    """Each request logs method, route template, status, duration and its request id.

    Why: with no hosted error tracker (decision 0041), these lines are how slow or failing
    endpoints are found in Render's log view.
    """
    caplog.set_level(logging.INFO, logger="tracksync.access")
    r = await client.get("/test/slow/7")
    (line,) = lines(caplog, "tracksync.access")
    assert line["route"] == "/test/slow/{n}" and line["path"] == "/test/slow/7"
    assert line["status"] == 200 and line["method"] == "GET"
    assert line["duration_ms"] >= 0 and line["slow"] is False
    assert line["request_id"] == r.headers["x-request-id"]
    assert line["level"] == "INFO"


async def test_slow_requests_are_logged_as_warnings(caplog):
    """A request over SLOW_REQUEST_MS logs at WARNING with "slow": true.

    Why: the slow-query review needs real production timings, and warnings stand out.
    """
    caplog.set_level(logging.INFO, logger="tracksync.access")
    transport = httpx.ASGITransport(app=make_app(slow_request_ms=5))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        await c.get("/test/slow/1")
    (line,) = lines(caplog, "tracksync.access")
    assert line["level"] == "WARNING" and line["slow"] is True


async def test_unhandled_errors_return_500_with_request_id_and_log_the_traceback(client, caplog):
    """An unexpected exception becomes a JSON 500 naming the request id (with CORS headers),
    and the traceback is logged with the same id.

    Why: the browser must be able to read the error (CORS) and show an id; the log must
    hold the details. Without this the web app saw a bare network error.
    """
    caplog.set_level(logging.INFO)
    r = await client.get("/test/boom", headers={"Origin": ORIGIN})
    assert r.status_code == 500
    body = r.json()
    assert body["request_id"] == r.headers["x-request-id"]
    assert "exploded" not in body["detail"]  # internals stay in the log
    assert r.headers.get("access-control-allow-origin") == ORIGIN
    (err,) = lines(caplog, "tracksync.error")
    assert err["level"] == "ERROR" and err["request_id"] == body["request_id"]
    assert "RuntimeError: database exploded" in err["exc"]
    (access,) = lines(caplog, "tracksync.access")
    assert access["status"] == 500


def test_formatter_keeps_only_known_fields():
    """Only allow-listed extra fields reach the log line.

    Why: logs must never pick up chat text or tokens by accident (decision 0032).
    """
    record = logging.LogRecord("x", logging.INFO, __file__, 1, "hi %s", ("there",), None)
    record.provider = "groq"
    record.question = "secret question"
    line = json.loads(JsonFormatter().format(record))
    assert line["msg"] == "hi there" and line["provider"] == "groq"
    assert "question" not in line
