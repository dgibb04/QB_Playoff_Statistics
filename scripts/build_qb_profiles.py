"""Build dashboard bios for QBs in the regular-season and playoff game logs."""

import argparse
import json
from pathlib import Path

import pandas as pd

from nflverse_cache import players

FIELDS = [
    "display_name", "headshot", "college_name", "height", "weight",
    "rookie_season", "draft_year", "draft_round", "draft_pick", "draft_team",
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--regular-season-json", type=Path, default=Path("site/data/regular_season_qb_games.json"))
    parser.add_argument("--out", type=Path, default=Path("site/data/qb_profiles.json"))
    args = parser.parse_args()

    games = pd.read_csv("data/team_games.csv", usecols=["qb_id"])
    qb_ids = set(games.qb_id.dropna())
    if args.regular_season_json.exists():
        regular = json.loads(args.regular_season_json.read_text(encoding="utf-8"))
        qb_id_column = regular["fields"].index("qb_id")
        qb_ids.update(row[qb_id_column] for row in regular["rows"])
    data = players()
    bios = data.loc[data.gsis_id.isin(qb_ids), ["gsis_id", *FIELDS]]
    bios = bios.set_index("gsis_id").sort_index()
    if not bios.index.is_unique:
        raise ValueError("Duplicate player IDs in nflverse profiles")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    bios.to_json(args.out, orient="index", indent=2)
    print(f"QB bios: {len(bios)}/{len(qb_ids)}; headshot URLs: {bios.headshot.notna().sum()}")


if __name__ == "__main__":
    main()
