"""Chat agent evaluation (SPEC M3, decision 0029).

Three measurements on evals/chat/golden.jsonl:

1. Retrieval hit@5 (rules + history): is a passage from the expected FIA article or
   Wikipedia/summary document among the top 5 results of `search_knowledge`? No LLM needed.
2. Stats-tool compliance (stats): did the agent call `query_stats` with the expected query?
   This is the SPEC acceptance "stats answers come from query_stats, not retrieval".
3. Answer correctness (all): does the answer contain every expected key fact (any of the
   listed alternatives, case-insensitive)? Simple and deterministic; no LLM judge.

Questions tagged `"era": "2008-2022"` (decision 0045 seasons) are also scored on their own,
including the honest "not recorded" answers for data those seasons lack. They need these
races in the local database, then a `--rag` refresh for the season articles:
  make etl ARGS="--season 2008 --event 18"   (likewise 2010/19, 2011/7, 2012/20)

Usage (from the repo root; reads DATABASE_URL, GROQ_API_KEY, GEMINI_API_KEY):
  uv run --package tracksync-api python evals/chat/run_eval.py --check      # golden sanity
  uv run --package tracksync-api python evals/chat/run_eval.py              # retrieval only
  uv run --package tracksync-api python evals/chat/run_eval.py --agent      # + full agent
  uv run --package tracksync-api python evals/chat/run_eval.py --diagnose --only rules
                                         # each retrieval half ranked alone -> diagnose.md
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import time
import unicodedata
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import NamedTuple

from app.config import Settings
from app.llm import AllProvidersDown, build_chain, embed_query
from app.schemas.chat import ChatMessage, ChatRequest
from app.services.chat import agent, knowledge
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

HERE = Path(__file__).parent
GOLDEN = HERE / "golden.jsonl"
TARGETS = {"retrieval_hit_at_5": 0.7, "stats_tool_compliance": 0.95}


def load() -> list[dict]:
    return [json.loads(line) for line in GOLDEN.read_text().splitlines() if line.strip()]


def source_matches(hit, expect: dict) -> bool:
    if "section" in expect:
        return hit.source == expect["source"] and expect["section"] in (hit.section or "")
    return expect["title"].lower() in hit.title.lower()


QUOTES = str.maketrans({"\u2018": "'", "\u2019": "'", "\u02bc": "'", "\u201c": '"', "\u201d": '"'})


def _norm(text_: str) -> str:
    """Lowercase, NFKC, single spaces, straight quotes, and "n't" spelled "not": models
    write non-breaking spaces, curly apostrophes and contractions ("isn\u2019t available"),
    which must not count as a wrong answer when the meaning matches (decision 0059)."""
    t = unicodedata.normalize("NFKC", text_).translate(QUOTES).lower()
    t = re.sub(r"n't\b", " not", t)
    return re.sub(r"\s+", " ", t)


WORD_CAP = agent.LEVEL["beginner"][1]


def words(answer: str) -> int:
    return len(re.findall(r"\S+", answer))


def facts_found(answer: str, facts: list[list[str]]) -> bool:
    low = _norm(answer)
    return all(any(_norm(alt) in low for alt in group) for group in facts)


async def check_golden(conn, golden: list[dict]) -> int:
    """Each expected source exists, and each history fact appears in that source's text."""
    problems = 0
    for g in golden:
        exp = g.get("expect_source")
        if not exp:
            continue
        if "section" in exp:
            sql = (
                "select string_agg(c.content, ' ') from rag_chunks c join rag_documents d "
                "on d.id = c.document_id where d.source = :s and c.section like :sec"
            )
            params = {"s": exp["source"], "sec": f"Article {exp['section']}%"}
        else:
            sql = (
                "select string_agg(c.content, ' ') from rag_chunks c join rag_documents d "
                "on d.id = c.document_id where lower(d.title) like :t"
            )
            params = {"t": f"%{exp['title'].lower()}%"}
        corpus = (await conn.execute(text(sql), params)).scalar()
        if not corpus:
            print(f"  {g['id']}: expected source not in the knowledge base: {exp}")
            problems += 1
        elif g["category"] == "history" and not facts_found(corpus, g["facts"]):
            print(f"  {g['id']}: facts {g['facts']} not found in {exp['title']!r}")
            problems += 1
    print(f"golden check: {len(golden)} questions, {problems} problem(s)")
    return problems


class Row(NamedTuple):
    title: str
    section: str | None
    source: str


def _label(r: Row) -> str:
    """Short name for a ranked chunk: the article number for FIA, the title otherwise."""
    if r.source == "fia" and r.section:
        return r.section.removeprefix("Article ").split(" ")[0]
    return r.title[:40]


def _first_hit(rows: list[Row], expect: dict) -> int | None:
    return next((i for i, r in enumerate(rows, 1) if source_matches(r, expect)), None)


async def diagnose(conn, golden: list[dict], api_key: str, unfiltered: bool) -> list[str]:
    """Why retrieval misses (decision 0056): each half of the hybrid search ranked alone.

    For every rules/history question: the full vector ranking (exact, within the same filter
    the agent uses) and the full-text ranking, where the expected source first appears in
    each, their top 5, and the fused top 5 that the agent actually gets.
    """
    total, df = await knowledge._document_frequencies(conn)
    out = [
        "# Retrieval diagnosis",
        "",
        f"Generated {datetime.now(UTC).isoformat(timespec='seconds')}",
        "",
    ]
    summary = [
        "| Question | Expects | Fused@5 | Vector rank | Text rank |",
        "|---|---|---|---|---|",
    ]
    blocks: list[str] = []
    counts = {"fused": 0, "vector": 0, "text": 0, "questions": 0, "embedded": 0, "matched": 0}
    for g in golden:
        if g["category"] == "stats":
            continue
        exp = g["expect_source"]
        src = None if unfiltered else exp.get("source")
        want = exp.get("section") or exp.get("title")
        vec = await embed_query(g["question"], api_key)
        params = {"source": src, "season": None}

        vector: list[Row] = []
        if vec is not None:
            vector = [
                Row(*r)
                for r in await conn.execute(
                    text(
                        f"""
                        with e as materialized (
                          select d.title, c.section, d.source, c.embedding
                          from rag_chunks c join rag_documents d on d.id = c.document_id
                          where c.embedding is not null and {knowledge.FILTERS}
                        )
                        select title, section, source from e
                        order by embedding <=> cast(:emb as extensions.vector)
                        """
                    ),
                    {**params, "emb": str(vec)},
                )
            ]
        lexemes = (
            await conn.scalar(
                text("select tsvector_to_array(to_tsvector('english', :q))"), {"q": g["question"]}
            )
        ) or []
        tsq = knowledge.build_tsquery(list(lexemes), total, df)
        full_text: list[Row] = []
        if tsq is not None:
            full_text = [
                Row(*r)
                for r in await conn.execute(
                    text(
                        f"""
                        select d.title, c.section, d.source
                        from rag_chunks c join rag_documents d on d.id = c.document_id
                        where c.tsv @@ to_tsquery('simple', :tsq) and {knowledge.FILTERS}
                        order by ts_rank_cd(c.tsv, to_tsquery('simple', :tsq)) desc
                        """
                    ),
                    {**params, "tsq": tsq},
                )
            ]
        fused = await knowledge.search(conn, g["question"], vec, k=5, source=src)
        fused_hit = any(source_matches(h, exp) for h in fused)
        v_rank, t_rank = _first_hit(vector, exp), _first_hit(full_text, exp)
        counts["questions"] += 1
        counts["fused"] += fused_hit
        counts["embedded"] += vec is not None
        counts["matched"] += tsq is not None
        counts["vector"] += bool(v_rank and v_rank <= 5)
        counts["text"] += bool(t_rank and t_rank <= 5)

        def rank(r: int | None, n: int, ok: bool) -> str:
            if not ok:
                return "n/a"
            return f"{r} of {n}" if r else f"absent of {n}"

        v_cell = rank(v_rank, len(vector), vec is not None)
        t_cell = rank(t_rank, len(full_text), tsq is not None)
        summary.append(
            f"| {g['id']} | {want} | {'hit' if fused_hit else 'MISS'} | {v_cell} | {t_cell} |"
        )
        blocks += [
            f"### {g['id']}: {g['question']}",
            f"- Expects {want}; fused {'hit' if fused_hit else 'MISS'}",
            f"- Full-text query: `{tsq}`",
            f"- Vector top 5: {', '.join(_label(r) for r in vector[:5]) or 'none'} "
            f"(expected at {v_cell})",
            f"- Text top 5: {', '.join(_label(r) for r in full_text[:5]) or 'none'} "
            f"(expected at {t_cell})",
            f"- Fused top 5: {', '.join(_label(Row(h.title, h.section, h.source)) for h in fused)}",
            "",
        ]

    c = counts
    out += [
        f"Hit@5: fused {c['fused']}/{c['questions']}, vector alone {c['vector']}/{c['embedded']}"
        f" embedded, full-text alone {c['text']}/{c['matched']} with a query.",
        "",
        *summary,
        "",
        *blocks,
    ]
    return out


async def run(args) -> int:
    settings = Settings(
        database_url=os.environ.get(
            "DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
        ),
        groq_api_key=os.environ.get("GROQ_API_KEY", ""),
        gemini_api_key=os.environ.get("GEMINI_API_KEY", ""),
    )
    engine = create_async_engine(settings.async_database_url)
    golden = load()
    if args.only:
        golden = [g for g in golden if g["category"] == args.only]
    if args.limit:
        golden = golden[: args.limit]

    async with engine.connect() as conn:
        if args.check:
            problems = await check_golden(conn, golden)
            await engine.dispose()
            return 1 if problems else 0
        if args.diagnose:
            lines = await diagnose(conn, golden, settings.gemini_api_key, args.unfiltered)
            await engine.dispose()
            print("\n".join(lines))
            if not args.dry:
                (HERE / "diagnose.md").write_text("\n".join(lines) + "\n")
            return 0

        # 1. Retrieval
        retrieval = {}
        unembedded_queries = 0  # Gemini's daily quota gone: that search was full-text only
        embedded = await conn.scalar(
            text("select count(*) from rag_chunks where embedding is not null")
        )
        for g in golden:
            if g["category"] == "stats":
                continue
            vec = await embed_query(g["question"], settings.gemini_api_key)
            unembedded_queries += vec is None
            src = g["expect_source"].get("source")
            # By default search as the agent does: rules questions filter to FIA documents
            # (the system prompt tells it to); --unfiltered measures the harder open search.
            hits = await knowledge.search(
                conn, g["question"], vec, k=5, source=None if args.unfiltered else src
            )
            retrieval[g["id"]] = any(source_matches(h, g["expect_source"]) for h in hits)

        # 2 + 3. Agent
        answers: dict[str, dict] = {}
        todo = golden
        if args.retry_errors:
            # Keep earlier answers (re-graded below); ask only what failed last time.
            answers = json.loads((HERE / "results.json").read_text()).get("answers", {})
            todo = [g for g in golden if "correct" not in answers.get(g["id"], {})]
            print(f"retrying {len(todo)} unanswered question(s)")
        chain = build_chain(settings)
        if args.agent and not chain.configured:
            print("--agent needs GROQ_API_KEY and/or GEMINI_API_KEY; skipping agent evals")
        if args.agent and chain.configured:

            async def embed(q: str):
                return await embed_query(q, settings.gemini_api_key)

            for i, g in enumerate(todo):
                req = ChatRequest(messages=[ChatMessage(role="user", content=g["question"])])
                for _attempt in range(args.attempts):
                    try:
                        res = await agent.answer(conn, chain, embed, req)
                        break
                    except AllProvidersDown as err:
                        wait = min(err.retry_after + 2, 90)
                        print(f"  providers busy; waiting {wait:.0f}s")
                        await asyncio.sleep(wait)
                else:
                    answers[g["id"]] = {"error": "providers unavailable"}
                    continue
                answers[g["id"]] = {
                    "answer": res.answer,
                    "tools": res.tools_used,
                    "provider": res.provider,
                    "correct": facts_found(res.answer, g["facts"]),
                    "used_stats": "query_stats" in res.tools_used,
                    "cited": [s.title for s in res.sources],
                }
                print(f"  [{i + 1}/{len(todo)}] {g['id']}: correct={answers[g['id']]['correct']}")
                await asyncio.sleep(args.pause)
    await engine.dispose()
    facts = {g["id"]: g["facts"] for g in golden}
    for qid, a in answers.items():
        if "answer" in a and qid in facts:
            a["correct"] = facts_found(a["answer"], facts[qid])
    mode = "hybrid (vector + full-text)" if embedded else "full-text only"
    if retrieval and unembedded_queries == len(retrieval):
        mode = "full-text only (query embeddings unavailable: Gemini daily quota used up)"
    elif unembedded_queries:
        mode += f"; {unembedded_queries} of {len(retrieval)} queries full-text only (quota)"
    return report(golden, retrieval, answers, embedded or 0, args, mode)


def rate(values: list[bool]) -> float | None:
    return round(sum(values) / len(values), 3) if values else None


def _era_scores(golden, retrieval, answers, era: str) -> dict:
    """Retrieval hit@5, correctness and stats-tool use for the questions of one era."""
    ids = [g["id"] for g in golden if g.get("era") == era]
    stats_ids = {g["id"] for g in golden if g.get("era") == era and g["category"] == "stats"}
    return {
        "questions": len(ids),
        "retrieval_hit_at_5": rate([retrieval[i] for i in ids if i in retrieval]),
        "answer_correctness": rate(
            [answers[i]["correct"] for i in ids if "correct" in answers.get(i, {})]
        ),
        "stats_tool_compliance": rate(
            [answers[i]["used_stats"] for i in stats_ids if "used_stats" in answers.get(i, {})]
        ),
    }


def report(golden, retrieval, answers, embedded: int, args, mode: str) -> int:
    by_cat: dict[str, list[bool]] = defaultdict(list)
    for g in golden:
        a = answers.get(g["id"])
        if a and "correct" in a:
            by_cat[g["category"]].append(a["correct"])
    stats_ids = [g["id"] for g in golden if g["category"] == "stats"]
    compliance = rate(
        [answers[i]["used_stats"] for i in stats_ids if "used_stats" in answers.get(i, {})]
    )
    results = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "questions": len(golden),
        "embedded_chunks": embedded,
        "retrieval_mode": mode,
        "retrieval_hit_at_5": rate(list(retrieval.values())),
        "retrieval_by_category": {
            cat: rate(
                [
                    retrieval[g["id"]]
                    for g in golden
                    if g["category"] == cat and g["id"] in retrieval
                ]
            )
            for cat in ("rules", "history")
        },
        "answered": sum(1 for a in answers.values() if "correct" in a),
        "unanswered": sorted(i for i, a in answers.items() if "correct" not in a),
        "answer_correctness": rate([v for vals in by_cat.values() for v in vals]),
        "answer_correctness_by_category": {c: rate(v) for c, v in sorted(by_cat.items())},
        "stats_tool_compliance": compliance,
        "older_seasons": _era_scores(golden, retrieval, answers, "2008-2022"),
        "retrieval_misses": sorted(i for i, ok in retrieval.items() if not ok),
        "wrong_answers": sorted(i for i, a in answers.items() if a.get("correct") is False),
        # Every question is asked at the default (beginner) level (decision 0059).
        "word_cap": WORD_CAP,
        "within_word_cap": rate(
            [words(a["answer"]) <= WORD_CAP for a in answers.values() if "answer" in a]
        ),
        "over_word_cap": sorted(
            i for i, a in answers.items() if "answer" in a and words(a["answer"]) > WORD_CAP
        ),
        "answers": answers,
    }
    if not args.dry:
        (HERE / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")
        write_markdown(results)
    print(json.dumps({k: v for k, v in results.items() if k != "answers"}, indent=2))
    failed = [k for k, target in TARGETS.items() if results[k] is not None and results[k] < target]
    if failed:
        print(f"below target: {failed} (targets {TARGETS})")
    return 1 if failed else 0


def write_markdown(r: dict) -> None:
    pct = lambda v: "n/a" if v is None else f"{v:.0%}"  # noqa: E731
    lines = [
        "# Chat agent evaluation",
        "",
        f"Generated {r['generated_at']} by `make eval` ([run_eval.py](run_eval.py)) on "
        f"[golden.jsonl](golden.jsonl): {r['questions']} questions (rules, history, stats). "
        f"Retrieval: {r['retrieval_mode']} ({r['embedded_chunks']} embedded chunks), searched as "
        "the agent does (rules questions filtered to FIA documents).",
        "",
        "| Metric | Score | Target |",
        "|---|---|---|",
        f"| Retrieval hit@5 (rules + history) | {pct(r['retrieval_hit_at_5'])} | 70% |",
        f"| … rules (FIA) | {pct(r['retrieval_by_category']['rules'])} | |",
        f"| … history (Wikipedia, summaries) | {pct(r['retrieval_by_category']['history'])} | |",
        f"| Stats answers that used `query_stats` | {pct(r['stats_tool_compliance'])} | 95% |",
        f"| Answer correctness (key facts), {r['answered']} answered | "
        f"{pct(r['answer_correctness'])} | |",
    ]
    for cat, v in r["answer_correctness_by_category"].items():
        lines.append(f"| … {cat} | {pct(v)} | |")
    if r.get("within_word_cap") is not None:
        lines.append(
            f"| Answers within the {r['word_cap']}-word cap | {pct(r['within_word_cap'])} | |"
        )
    old = r.get("older_seasons") or {}
    if old.get("questions"):
        lines += [
            f"| Seasons 2008-2022 ({old['questions']} questions): retrieval hit@5 | "
            f"{pct(old['retrieval_hit_at_5'])} | |",
            f"| … stats answers that used `query_stats` | {pct(old['stats_tool_compliance'])} | |",
            f"| … answer correctness | {pct(old['answer_correctness'])} | |",
        ]
    lines += [
        "",
        f"Retrieval misses: {', '.join(r['retrieval_misses']) or 'none'}.  ",
        f"Wrong answers: {', '.join(r['wrong_answers']) or 'none'}.  ",
        f"Unanswered (providers busy): {', '.join(r['unanswered']) or 'none'}.  ",
        f"Over the word cap: {', '.join(r.get('over_word_cap') or []) or 'none'}.",
        "",
    ]
    (HERE / "results.md").write_text("\n".join(lines))


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--check", action="store_true", help="validate the golden set against sources")
    p.add_argument("--agent", action="store_true", help="also run the full agent (needs LLM keys)")
    p.add_argument("--only", choices=["rules", "history", "stats"])
    p.add_argument("--limit", type=int)
    p.add_argument("--pause", type=float, default=4.0, help="seconds between agent questions")
    p.add_argument(
        "--unfiltered", action="store_true", help="search all sources even for rules questions"
    )
    p.add_argument("--attempts", type=int, default=6, help="tries per question when busy")
    p.add_argument(
        "--retry-errors", action="store_true", help="re-ask only questions unanswered last run"
    )
    p.add_argument(
        "--diagnose", action="store_true", help="rank each retrieval half alone; no agent"
    )
    p.add_argument("--dry", action="store_true", help="print only; do not write results files")
    t0 = time.monotonic()
    code = asyncio.run(run(p.parse_args()))
    print(f"done in {time.monotonic() - t0:.0f}s")
    return code


if __name__ == "__main__":
    sys.exit(main())
