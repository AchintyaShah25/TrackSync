"""The chat eval's fact grader (evals/chat/run_eval.py, decisions 0029 and 0059)."""

import importlib.util
from pathlib import Path

RUN_EVAL = Path(__file__).resolve().parents[3] / "evals" / "chat" / "run_eval.py"
spec = importlib.util.spec_from_file_location("run_eval", RUN_EVAL)
run_eval = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run_eval)


def test_grader_ignores_typography_and_contractions_but_not_meaning():
    """Curly apostrophes, contractions and non-breaking spaces match their plain forms; a
    different meaning still fails.

    Why: "isn\u2019t available in our database" was marked wrong against "not available"
    (stats-28, 2026-12-28) though it says the same; the grader must score meaning, not
    typography, without loosening what counts as the fact.
    """
    facts = [["not recorded", "not available", "don't have"]]
    assert run_eval.facts_found("The data isn\u2019t available for 2012.", facts)
    assert run_eval.facts_found("We do not have that race's safety cars.", facts)
    assert run_eval.facts_found("Red\u00a0Bull won", [["Red Bull"]])
    assert not run_eval.facts_found("The safety car came out on lap 5.", facts)
    assert not run_eval.facts_found("It is available.", [["not available"]])


def test_word_cap_follows_the_beginner_level():
    """The eval's length metric uses the same cap the prompt gives beginners.

    Why: the metric checks the prompt's promise; two copies of the number would drift.
    """
    from app.services.chat.agent import LEVEL

    assert run_eval.WORD_CAP == LEVEL["beginner"][1] == 160
    assert run_eval.words("One two  three\nfour [1]") == 5
