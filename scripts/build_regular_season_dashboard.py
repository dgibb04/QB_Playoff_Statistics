"""Pack regular-season team-games for the static dashboard."""
import argparse
import json
from pathlib import Path

import pandas as pd


FIELDS = [
    "season", "week", "game_id", "qb", "qb_id", "team", "opponent", "result",
    "team_points", "opp_points", "non_offensive_points", "pick6", "qb_fumble6",
    "net_points", "net_points_era", "qb_epa", "qb_epa_era", "qb_epa_per_play",
]
INTEGER_FIELDS = [
    "season", "week", "team_points", "opp_points", "non_offensive_points",
    "pick6", "qb_fumble6", "net_points",
]


def unarchived_games(archive, build_report):
    """Rebuild newer seasons from completed regular-season games and fresh play-by-play."""
    from nflverse_cache import pbp_season, schedules
    from sim.data import PBP_COLS, team_games

    schedule = schedules(refresh=True)
    finals = schedule.loc[
        schedule.game_type.eq("REG") & schedule.season.gt(archive.season.max())
        & schedule.home_score.notna() & schedule.away_score.notna()
    ]
    if finals.empty:
        return archive.iloc[:0]

    report = json.loads(build_report.read_text(encoding="utf-8"))
    ppg_reference = pd.Series(report["league_ppg"]).mean()
    epa_reference = pd.Series(report["league_epa_per_db"]).mean()
    historical_names = archive.drop_duplicates("qb_id").set_index("qb_id").qb
    seasons = []
    for season, games in finals.groupby("season"):
        plays = pbp_season(int(season), columns=PBP_COLS, refresh=True)
        plays = plays.loc[plays.game_id.isin(games.game_id) & plays.season_type.eq("REG")]
        league_epa = plays.loc[plays.qb_dropback.eq(1), "qb_epa"].mean()
        if pd.isna(league_epa):
            raise ValueError(f"No QB EPA is available for completed games in {season}.")
        rows, _, _ = team_games(
            plays, games, pd.Series({season: league_epa}), [season],
            ppg_reference=ppg_reference, epa_reference=epa_reference,
        )
        counts = rows.groupby("game_id").size().reindex(games.game_id, fill_value=0)
        incomplete = counts.index[counts.ne(2)].tolist()
        if incomplete:
            raise ValueError(f"Completed games missing both team-game rows in nflverse: {', '.join(incomplete)}")
        rows["qb"] = rows.qb_id.map(historical_names).fillna(rows.qb)
        seasons.append(rows)
    return pd.concat(seasons, ignore_index=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--team-games", type=Path, default=Path("data/team_games.csv"))
    parser.add_argument("--out", type=Path, default=Path("site/data/regular_season_qb_games.json"))
    parser.add_argument("--build-report", type=Path, default=Path("data/build_report.json"))
    parser.add_argument("--include-current", action="store_true", help="Include unarchived regular-season finals from nflverse")
    args = parser.parse_args()

    games = pd.read_csv(args.team_games)
    regular = games.loc[games.season_type == "REG"].copy()
    previous = json.loads(args.out.read_text(encoding="utf-8")) if args.out.exists() else None
    current = regular.iloc[:0]
    if args.include_current:
        current = unarchived_games(regular, args.build_report)
        if not current.empty:
            regular = pd.concat([regular, current[regular.columns]], ignore_index=True)
        if previous:
            game_col = previous["fields"].index("game_id")
            team_col = previous["fields"].index("team")
            previous_keys = {(row[game_col], row[team_col]) for row in previous["rows"]}
            current_keys = set(zip(regular.game_id, regular.team))
            if not previous_keys.issubset(current_keys):
                raise ValueError("This refresh would remove previously published games.")

    if regular.empty or regular.qb_id.isna().any() or not regular.qb_plays.gt(0).all():
        raise ValueError("Regular-season rows must identify a primary QB with at least one play.")
    if regular.duplicated(["game_id", "team"]).any():
        raise ValueError("Regular-season data contains duplicate team-games.")
    regular = regular.sort_values(["season", "week", "game_id", "team"])
    regular[INTEGER_FIELDS] = regular[INTEGER_FIELDS].astype(int)
    regular["qb_epa"] = regular.qb_epa.round(3)
    regular["qb_epa_per_play"] = (regular.qb_epa / regular.qb_plays).round(5)

    # Preserve published selection labels when a new QB shares an existing short name.
    previous_names = {}
    if previous:
        qb_col = previous["fields"].index("qb")
        id_col = previous["fields"].index("qb_id")
        previous_names = {row[id_col]: row[qb_col] for row in previous["rows"]}
    regular["qb"] = regular.qb_id.map(previous_names).fillna(regular.qb)
    new_qbs = ~regular.qb_id.isin(previous_names)
    duplicate_names = regular.groupby("qb").qb_id.transform("nunique").gt(1)
    first_season = regular.groupby("qb_id").season.transform("min").astype(str)
    needs_suffix = duplicate_names & new_qbs
    regular.loc[needs_suffix, "qb"] += " (since " + first_season[needs_suffix] + ")"
    duplicate_names = regular.groupby("qb").qb_id.transform("nunique").gt(1)
    needs_id = duplicate_names & new_qbs
    regular.loc[needs_id, "qb"] += " [" + regular.loc[needs_id, "qb_id"] + "]"
    if regular.groupby("qb").qb_id.nunique().gt(1).any():
        raise ValueError("Two regular-season QBs share a published display name.")

    payload = {
        "seasons": [int(regular.season.min()), int(regular.season.max())],
        "fields": FIELDS,
        "rows": regular[FIELDS].to_numpy().tolist(),
    }
    if not current.empty:
        payload["provisional_seasons"] = sorted(current.season.astype(int).unique().tolist())
        payload["provisional_through"] = current.gameday.max()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(regular):,} regular-season QB-games to {args.out} ({args.out.stat().st_size:,} bytes).")


if __name__ == "__main__":
    main()
