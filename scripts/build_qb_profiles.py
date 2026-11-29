"""Build dashboard bios for the players in the playoff game log."""

import pandas as pd

from nflverse_cache import players

FIELDS = [
    "display_name", "headshot", "college_name", "height", "weight",
    "rookie_season", "draft_year", "draft_round", "draft_pick", "draft_team",
]


def main():
    games = pd.read_csv("data/playoff_qb_games.csv", usecols=["qb_id"])
    data = players()
    bios = data.loc[data.gsis_id.isin(games.qb_id), ["gsis_id", *FIELDS]]
    bios = bios.set_index("gsis_id").sort_index()
    if not bios.index.is_unique:
        raise ValueError("Duplicate player IDs in nflverse profiles")
    bios.to_json("site/data/qb_profiles.json", orient="index", indent=2)
    print(f"QB bios: {len(bios)}/{games.qb_id.nunique()}; headshot URLs: {bios.headshot.notna().sum()}")


if __name__ == "__main__":
    main()
