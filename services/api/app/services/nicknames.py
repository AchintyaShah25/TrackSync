"""Nickname rules for the public prediction leaderboard (decision 0053).

A nickname is checked for format, then normalized and compared with curated term lists
(`nickname_terms.py`) and real drivers' names. A rejection never says which rule matched,
so the message cannot be used to probe the list. No list catches everything: the owner can
still hide a player (`players.hidden`) or rename one with a single SQL update.
"""

from __future__ import annotations

import re
import unicodedata

from .nickname_terms import ANYWHERE, RESERVED, WHOLE_WORD

FORMAT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{1,18}[A-Za-z0-9]$")
REJECTED = "Please choose a different nickname."

# Leetspeak: "1" reads as i or l, so both readings are checked.
_LEET = str.maketrans({"0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g"})


class NicknameError(ValueError):
    pass


def clean(raw: str) -> str:
    """Trim and collapse inner whitespace: "  Max   Power " -> "Max Power"."""
    return " ".join(raw.split())


def key(nickname: str) -> str:
    """Case-insensitive uniqueness key."""
    return clean(nickname).lower()


def _pattern(term: str) -> re.Pattern[str]:
    """Each letter may repeat: "fuck" matches "fuuuck", "kkk" needs three or more k's."""
    return re.compile("".join(re.escape(c) + "+" for c in term))


_ANYWHERE = [_pattern(t) for t in sorted(ANYWHERE)]
_WHOLE = [_pattern(t) for t in sorted(WHOLE_WORD)]
_RESERVED = [_pattern(t) for t in sorted(RESERVED)]


def _readings(nickname: str) -> list[list[str]]:
    """Letter-only tokens for each leetspeak reading of the name."""
    base = nickname.lower().translate(_LEET)
    out = []
    for one in ("i", "l"):
        text = base.replace("1", one)
        tokens = [t for t in re.split(r"[^a-z]+", text) if t]
        out.append(tokens)
    return out


def _blocked(tokens: list[str], driver_names: set[str], driver_codes: set[str]) -> bool:
    joined = "".join(tokens)
    if not joined:
        return True
    if any(p.search(joined) for p in _ANYWHERE):
        return True
    if any(p.fullmatch(tok) for tok in tokens for p in _WHOLE):
        return True
    if any(p.fullmatch(joined) for p in _RESERVED):
        return True
    return joined in driver_names or (len(tokens) == 1 and joined in driver_codes)


def check(
    raw: str, driver_names: set[str] = frozenset(), driver_codes: set[str] = frozenset()
) -> str:
    """The cleaned nickname, or NicknameError with a neutral message.

    `driver_names` are real drivers' full names, lower-case with letters only
    ("lewishamilton"); `driver_codes` their codes ("ham"). Both are blocked so nobody can
    pose as a driver.
    """
    name = clean(raw)
    if not FORMAT.match(name):
        raise NicknameError(
            "Use 3-20 letters, numbers, spaces, - or _, "
            "starting and ending with a letter or number."
        )
    plain = re.sub(r"[^a-z0-9]", "", name.lower())  # digits kept: "Formula 1" -> "formula1"
    if any(p.fullmatch(plain) for p in _RESERVED) or any(
        _blocked(tokens, driver_names, driver_codes) for tokens in _readings(name)
    ):
        raise NicknameError(REJECTED)
    return name


def driver_name_key(full_name: str) -> str:
    """ "Nico Hülkenberg" -> "nicohulkenberg", the form `check` compares with."""
    plain = unicodedata.normalize("NFKD", full_name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z]", "", plain.lower())
