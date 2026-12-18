"""Curated team colours for 2008-2022 (decision 0045)."""

import itertools
import math

from tracksync_etl.transform import team_colors
from tracksync_etl.transform.results import ResultBundle

# Jolpica constructor ids per season, recorded 2026-12-18 (/ergast/f1/{year}/constructors).
GRIDS = {
    2008: "bmw_sauber ferrari force_india honda mclaren red_bull renault super_aguri toro_rosso "
    "toyota williams",
    2009: "bmw_sauber brawn ferrari force_india mclaren red_bull renault toro_rosso toyota "
    "williams",
    2010: "ferrari force_india hrt lotus_racing mclaren mercedes red_bull renault sauber "
    "toro_rosso virgin williams",
    2011: "ferrari force_india hrt lotus_racing mclaren mercedes red_bull renault sauber "
    "toro_rosso virgin williams",
    2012: "caterham ferrari force_india hrt lotus_f1 marussia mclaren mercedes red_bull sauber "
    "toro_rosso williams",
    2013: "caterham ferrari force_india lotus_f1 marussia mclaren mercedes red_bull sauber "
    "toro_rosso williams",
    2014: "caterham ferrari force_india lotus_f1 marussia mclaren mercedes red_bull sauber "
    "toro_rosso williams",
    2015: "ferrari force_india lotus_f1 manor mclaren mercedes red_bull sauber toro_rosso williams",
    2016: "ferrari force_india haas manor mclaren mercedes red_bull renault sauber toro_rosso "
    "williams",
    2017: "ferrari force_india haas mclaren mercedes red_bull renault sauber toro_rosso williams",
    2018: "ferrari force_india haas mclaren mercedes red_bull renault sauber toro_rosso williams",
    2019: "alfa ferrari haas mclaren mercedes racing_point red_bull renault toro_rosso williams",
    2020: "alfa alphatauri ferrari haas mclaren mercedes racing_point red_bull renault williams",
    2021: "alfa alphatauri alpine aston_martin ferrari haas mclaren mercedes red_bull williams",
    2022: "alfa alphatauri alpine aston_martin ferrari haas mclaren mercedes red_bull williams",
}
# Below this RGB distance two lines are hard to tell apart. Alpine/Red Bull sit at ~41 in
# OpenF1's own 2023 colours, which we keep for continuity.
MIN_DISTANCE = 40


def _rgb(hex_: str) -> tuple[int, int, int]:
    return tuple(int(hex_[i : i + 2], 16) for i in (1, 3, 5))


def test_every_team_on_every_grid_has_a_colour():
    """Each 2008-2022 constructor resolves to a valid hex colour for its season.

    Why: a missing colour falls back to one neutral series colour, so a whole grid of
    lines would look the same.
    """
    for season, grid in GRIDS.items():
        for team in grid.split():
            colour = team_colors.color_for(team, season)
            assert colour and len(colour) == 7 and colour.startswith("#"), (season, team)


def test_teams_on_the_same_grid_are_distinguishable():
    """No two teams racing in the same season share (nearly) the same colour.

    Why: the position chart draws all 20 cars at once; two teams in one colour would be
    unreadable.
    """
    for season, grid in GRIDS.items():
        teams = grid.split()
        for a, b in itertools.combinations(teams, 2):
            dist = math.dist(
                _rgb(team_colors.color_for(a, season)), _rgb(team_colors.color_for(b, season))
            )
            assert dist >= MIN_DISTANCE, (season, a, b, round(dist))


def test_eras_switch_colours_and_openf1_colours_win():
    """McLaren turns papaya in 2017, and a colour from OpenF1 is never overwritten.

    Why: era colours should match what fans remember, and from 2023 the official feed is
    the source of truth.
    """
    assert team_colors.color_for("mclaren", 2016) != team_colors.color_for("mclaren", 2017)
    assert team_colors.color_for("unknown_team", 2010) is None
    bundle = ResultBundle()
    bundle.teams["mclaren"] = {"id": "mclaren", "season": 2012, "name": "M", "color_hex": None}
    bundle.teams["ferrari"] = {"id": "ferrari", "season": 2012, "name": "F", "color_hex": "#ABCDEF"}
    team_colors.apply_static_colors(bundle, 2012)
    assert bundle.teams["mclaren"]["color_hex"] == team_colors.color_for("mclaren", 2012)
    assert bundle.teams["ferrari"]["color_hex"] == "#ABCDEF"
