"""knowledge.search with real pgvector: source filters must not lose far chunks (decision 0056)."""

import psycopg
import pytest
from app.services.chat import knowledge
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

pytestmark = pytest.mark.db

DIM = 768
NEAR = 60  # more than hnsw.ef_search (40): the index scan stops before reaching the FIA rows
QUESTION = "zzqx"  # no known lexeme, so full-text stays out and only the vector half ranks


def vec(*pairs: tuple[int, float]) -> str:
    v = [0.0] * DIM
    v[0] = 1.0
    for i, x in pairs:
        v[i] = x
    return "[" + ",".join(f"{x:g}" for x in v) + "]"


QUERY = [1.0] + [0.0] * (DIM - 1)


@pytest.fixture(scope="module")
def knowledge_db(fresh_database) -> str:
    url = fresh_database("tracksync_test_knowledge")
    with psycopg.connect(url, autocommit=True) as conn:
        docs = {}
        for source, title in [("wikipedia", "Formula One"), ("fia", "Sporting Regulations")]:
            docs[source] = conn.execute(
                "insert into rag_documents (source, source_key, title, url, license, "
                "content_hash) values (%s, %s, %s, 'https://x.test', 'test', 'h') returning id",
                (source, f"{source}:test", title),
            ).fetchone()[0]
        rows = [
            # Close to the query: a tiny off-axis component each.
            (docs["wikipedia"], i, f"Wikipedia part {i}", vec((1 + i, 0.05)))
            for i in range(NEAR)
        ] + [
            # Clearly farther away, so the index visits every Wikipedia row first.
            (docs["fia"], j, f"Article B{j}", vec((100 + j, 1.5 + 0.1 * j)))
            for j in range(3)
        ]
        for doc, ord_, section, emb in rows:
            conn.execute(
                "insert into rag_chunks (document_id, ord, section, content, embedding) "
                "values (%s, %s, %s, 'text', %s)",
                (doc, ord_, section, emb),
            )
    return url


@pytest.fixture
async def conn(knowledge_db):
    engine = create_async_engine(knowledge_db.replace("postgresql://", "postgresql+asyncpg://", 1))
    async with engine.connect() as c:
        # At 63 rows Postgres would sort every distance exactly; make that look expensive so
        # it takes the HNSW index scan, the plan a large table (8,000+ chunks) gets, and pin
        # ef_search to pgvector's default.
        await c.execute(text("set enable_seqscan = off"))
        await c.execute(text("set enable_sort = off"))
        await c.execute(text("set hnsw.ef_search = 40"))
        # The word-frequency cache is per process: clear it both ways so this database's
        # counts never leak into the chat tests (or theirs into these).
        knowledge._df_cache = None
        yield c
    knowledge._df_cache = None
    await engine.dispose()


async def test_source_filter_finds_far_chunks(conn):
    """A source-filtered search returns that source's chunks even when 60 nearer chunks of
    another source exist.

    Why: the chat filters rules questions to FIA documents. An HNSW scan returns only about
    ef_search neighbours before the filter runs, so with FIA at ~8% of production chunks the
    vector half would come back nearly empty whenever the planner picked the index.
    """
    hits = await knowledge.search(conn, QUESTION, QUERY, k=5, source="fia")
    assert [h.source for h in hits] == ["fia"] * 3
    assert [h.section for h in hits] == ["Article B0", "Article B1", "Article B2"]


async def test_unfiltered_search_returns_nearest_across_sources(conn):
    """Without a source filter the nearest chunks win, whatever their source.

    Why: the fix only changes filtered searches; general questions keep the HNSW index and
    must still rank by similarity.
    """
    hits = await knowledge.search(conn, QUESTION, QUERY, k=5)
    assert len(hits) == 5
    assert {h.source for h in hits} == {"wikipedia"}
