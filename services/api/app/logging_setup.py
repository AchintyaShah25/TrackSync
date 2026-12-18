"""Structured logs, request ids and slow-request warnings (decision 0041).

Render keeps the container's stdout, so one JSON object per line is the whole error
tracker: search Render's log view for a request id shown to the user, a `"level":
"ERROR"` or a `"slow": true`. Standard library only; no hosted service.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from contextvars import ContextVar

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")
access_log = logging.getLogger("tracksync.access")
error_log = logging.getLogger("tracksync.error")

# Fields a caller may attach with `extra={...}`; anything else stays out of the line.
EXTRA_FIELDS = (
    "method", "path", "route", "status", "duration_ms", "slow", "client",
    "provider", "model", "tools", "signed_in",
)  # fmt: skip
MAX_REQUEST_ID = 64


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        line = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
            + f".{int(record.msecs):03d}Z",
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            "request_id": getattr(record, "request_id", request_id_var.get()),
        }
        for field in EXTRA_FIELDS:
            if hasattr(record, field):
                line[field] = getattr(record, field)
        if record.exc_info:
            line["exc"] = self.formatException(record.exc_info)
        return json.dumps(line, default=str)


def _install_record_factory() -> None:
    """Stamp each record with the request id when it is created, not when it is printed."""
    current = logging.getLogRecordFactory()
    if getattr(current, "_tracksync", False):
        return

    def factory(*args, **kwargs):
        record = current(*args, **kwargs)
        record.request_id = request_id_var.get()
        return record

    factory._tracksync = True  # type: ignore[attr-defined]
    logging.setLogRecordFactory(factory)


def configure_logging(level: str) -> None:
    _install_record_factory()
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    handler.set_name("tracksync-json")
    root = logging.getLogger()
    # Replace only our own handler (create_app can run more than once, e.g. in tests);
    # leave others such as pytest's log capture alone.
    root.handlers[:] = [h for h in root.handlers if h.get_name() != "tracksync-json"]
    root.addHandler(handler)
    root.setLevel(level.upper())
    # Our access line replaces uvicorn's plain-text one.
    logging.getLogger("uvicorn.access").disabled = True


def _clean_request_id(value: str | None) -> str:
    """Accept a caller's id only if it is short and plain, so log lines stay trustworthy."""
    if value and len(value) <= MAX_REQUEST_ID and all(c.isalnum() or c in "-_." for c in value):
        return value
    return uuid.uuid4().hex[:16]


def install_request_logging(app: FastAPI, slow_request_ms: int) -> None:
    """Add as the innermost middleware, so CORS still wraps the 500 responses made here."""

    @app.middleware("http")
    async def log_requests(request: Request, call_next):
        rid = _clean_request_id(request.headers.get("x-request-id"))
        token = request_id_var.set(rid)
        start = time.perf_counter()
        status = 500
        try:
            try:
                response = await call_next(request)
                status = response.status_code
            except Exception:
                error_log.exception("unhandled error")
                response = JSONResponse(
                    {"detail": "something went wrong on our side", "request_id": rid},
                    status_code=500,
                )
            response.headers["X-Request-ID"] = rid
            return response
        finally:
            ms = round((time.perf_counter() - start) * 1000, 1)
            route = request.scope.get("route")
            slow = ms > slow_request_ms
            access_log.log(
                logging.WARNING if slow else logging.INFO,
                "%s %s %s %.0fms",
                request.method,
                request.url.path,
                status,
                ms,
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "route": getattr(route, "path", None),
                    "status": status,
                    "duration_ms": ms,
                    "slow": slow,
                },
            )
            request_id_var.reset(token)
