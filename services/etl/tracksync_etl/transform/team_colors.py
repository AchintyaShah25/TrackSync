"""Team colours for seasons before OpenF1 (2008-2022), decision 0045.

OpenF1's drivers feed gives `team_colour` from 2023 on. For older seasons there is no free
source, so this is a small curated map: teams that still race keep their 2023 OpenF1
colour so a team looks the same across seasons; defunct teams get a colour close to their
livery, adjusted so every team on the same grid stays distinguishable (checked by
tests/test_team_colors.py). Colours are only used for data series, never UI chrome.
"""

from __future__ import annotations

from .results import ResultBundle

# constructorId → [(first season, hex)], newest era last.
ERAS: dict[str, list[tuple[int, str]]] = {
    # Still racing in 2023 (their 2023 OpenF1 colour), with era exceptions.
    "alfa": [(2019, "#C92D4B")],
    "alphatauri": [(2020, "#5E8FAA")],
    "alpine": [(2021, "#2293D1")],
    "aston_martin": [(2021, "#358C75")],
    "ferrari": [(2008, "#F91536")],
    "haas": [(2016, "#B6BABD")],
    "mclaren": [(2008, "#8C9196"), (2017, "#F58020")],  # silver until the 2017 papaya
    "mercedes": [(2010, "#6CD3BF")],
    "red_bull": [(2008, "#3671C6")],
    "williams": [(2008, "#37BEDD")],
    # Renamed or gone.
    "bmw_sauber": [(2008, "#1F4E9C")],
    "brawn": [(2009, "#9ACD32")],
    "caterham": [(2012, "#048646")],
    "force_india": [(2008, "#F7941D"), (2017, "#F596C8")],  # orange, then pink
    "honda": [(2008, "#7BC043")],
    "hrt": [(2010, "#A6904F")],
    "lotus_f1": [(2012, "#B8860B")],
    "lotus_racing": [(2010, "#006F3C")],
    "manor": [(2015, "#FF6F61")],
    "marussia": [(2012, "#FF6F61")],
    "racing_point": [(2019, "#F596C8")],
    "renault": [(2008, "#FFD700")],
    "sauber": [(2010, "#A0522D")],
    "super_aguri": [(2008, "#B22222")],
    "toro_rosso": [(2008, "#469BFF")],
    "toyota": [(2008, "#FF6F61")],
    "virgin": [(2010, "#E6550D")],
}


def color_for(team_id: str, season: int) -> str | None:
    """The team's colour in `season`, or None if the team isn't in the map."""
    chosen = None
    for first, hex_ in ERAS.get(team_id, []):
        if season >= first:
            chosen = hex_
    return chosen


def apply_static_colors(bundle: ResultBundle, season: int) -> None:
    """Fill missing teams.color_hex from the curated map (OpenF1 colours win when present)."""
    for team in bundle.teams.values():
        if team["color_hex"] is None:
            team["color_hex"] = color_for(team["id"], season)
