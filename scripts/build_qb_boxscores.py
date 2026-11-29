"""Match nflverse weekly box scores to the dashboard's playoff QB games."""

from pathlib import Path

import pandas as pd

from nflverse_cache import CACHE_DIR, _check_parquet, _download

STATS_URL = "https://github.com/nflverse/nflverse-data/releases/download/stats_player/"
KEY = ["game_id", "qb_id"]
STATS = [
    "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
    "sacks_suffered", "carries", "rushing_yards", "rushing_tds",
    "sack_fumbles_lost", "rushing_fumbles_lost",
]


def load_season(season):
    name = f"stats_player_week_{season}.parquet"
    path = Path(CACHE_DIR) / name
    if not path.exists():
        _download(STATS_URL + name, str(path), validate=_check_parquet)
    frame = pd.read_parquet(path, columns=["game_id", "player_id", "season_type", *STATS])
    return frame.loc[frame.season_type.eq("POST")].drop(columns="season_type").rename(columns={"player_id": "qb_id"})


def main():
    games = pd.read_csv("data/playoff_qb_games.csv", usecols=[*KEY, "season"])
    stats = pd.concat([load_season(year) for year in sorted(games.season.unique())])
    matched = games[KEY].merge(stats, on=KEY, how="left", validate="one_to_one", indicator=True)
    available = matched.loc[matched["_merge"].eq("both"), [*KEY, *STATS]]
    available.to_json("site/data/qb_boxscores.json", orient="records")
    print(f"Matched playoff QB box scores: {len(available)}/{len(games)}")


if __name__ == "__main__":
    main()
