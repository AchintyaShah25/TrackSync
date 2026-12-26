"""TrackSync API: serves precomputed F1 data from Postgres. No FastF1 here (rule 1)."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from .auth import AuthVerifier
from .config import Settings, get_settings
from .db import make_engine
from .llm import build_chain
from .llm.client import urllib_transport
from .logging_setup import configure_logging, install_request_logging
from .ratelimit import SimulateLimiter
from .routers import (
    chat,
    circuits,
    events,
    game,
    health,
    me,
    predictions,
    seasons,
    standings,
    strategy,
    votes,
)
from .services.chat.limits import ChatLimiter


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.engine = make_engine(settings)
        yield
        await app.state.engine.dispose()

    app = FastAPI(
        title="TrackSync API",
        version="0.1.0",
        description="Unofficial F1 analytics. Not affiliated with Formula 1 or the FIA.",
        lifespan=lifespan,
    )
    app.state.simulate_limiter = SimulateLimiter.create(
        settings.simulate_per_minute, settings.simulate_global_per_minute
    )
    # Chat (M3). Tests replace llm, auth and embed_transport with fakes.
    app.state.settings = settings
    app.state.llm = build_chain(settings)
    app.state.embed_transport = urllib_transport
    app.state.auth = AuthVerifier(settings.supabase_url, settings.supabase_anon_key)
    app.state.chat_limiter = ChatLimiter.from_settings(settings)
    app.state.prediction_limiter = predictions.write_limiter()
    app.state.lap_limiter = game.lap_limiter()
    app.state.vote_limiter = votes.vote_limiter()
    # Order matters: request logging innermost (its 500s still get CORS headers), CORS outermost.
    install_request_logging(app, settings.slow_request_ms)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )
    for module in (
        health,
        seasons,
        events,
        standings,
        circuits,
        strategy,
        chat,
        me,
        predictions,
        game,
        votes,
    ):
        app.include_router(module.router)
    return app


app = create_app()
