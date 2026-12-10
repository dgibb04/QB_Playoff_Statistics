"""Build compressed drive data and held-out EPA and scoring benchmarks."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
import pandas as pd

from run_drive_epa import PBP_COLUMNS, build_drives


ROOT = Path(__file__).resolve().parents[1]
TARGETS = ("points", "offense_epa", "qb_epa", "qb_epa_play")
FIELDS = ["season", "qb", "quarter", "wp", "scoring", "points", "full_epa", "offense_epa",
          "qb_epa", "qb_plays", "full_expected", "scoring_expected", "game", "start_wp", "age"]


def context_matrix(drives):
    """Use only information available before the first snap."""
    wp = drives.start_wp.fillna(0.5).to_numpy() - 0.5
    clock = drives.game_seconds_remaining.fillna(900).clip(0, 3600).to_numpy() / 3600
    yards = drives.yardline_100.fillna(75).to_numpy() / 100
    margin = drives.score_differential.fillna(0).clip(-35, 35).to_numpy() / 35
    return np.column_stack([
        np.ones(len(drives)), wp, wp**2, clock, clock**2, yards, yards**2, margin,
        wp * clock, drives.start_wp.isna(), drives.yardline_100.isna(),
        drives.defteam_timeouts_remaining.fillna(2).to_numpy() / 3,
        drives.down.fillna(1).to_numpy() - 1, drives.clock_out_available,
    ])


def fit_expected(drives, eligible, epa):
    """Predict from other games, adding a shrunk defense effect from regular-season drives."""
    x = context_matrix(drives)
    plays = drives.qb_plays.to_numpy(dtype=float)
    qb_epa = drives.qb_epa.to_numpy(dtype=float)
    qb_rate = np.divide(qb_epa, plays, out=np.full(len(drives), np.nan), where=plays > 0)
    targets = [drives.offense_points.to_numpy(dtype=float), epa.to_numpy(dtype=float), qb_epa, qb_rate]
    fold = pd.util.hash_pandas_object(drives.game_id, index=False).to_numpy() % 5
    regular = drives.season_type.eq("REG").to_numpy()
    defense = drives.defteam.to_numpy()
    baseline = np.full((len(drives), len(targets)), np.nan)
    penalty = np.diag([0, *([1] * (x.shape[1] - 1))])
    for k in range(5):
        test = (fold == k) & eligible
        for j, y in enumerate(targets):
            train = regular & (fold != k) & eligible & np.isfinite(y)
            if not train.any() or not test.any():
                continue
            train_x = x[train]
            # Weight EPA/play by the plays represented by each observation.
            weights = plays[train] if j == 3 else np.ones(train.sum())
            weighted = train_x.T * weights
            beta = np.linalg.solve(weighted @ train_x + penalty, weighted @ y[train])
            residual = y[train] - train_x @ beta
            by_defense = pd.DataFrame({"team": defense[train], "residual": residual * weights, "weight": weights})
            totals = by_defense.groupby("team")[["residual", "weight"]].sum()
            shrinkage = 250 if j == 3 else 60
            effect = totals.residual / (totals.weight + shrinkage)
            prediction = x[test] @ beta + drives.loc[test, "defteam"].map(effect).fillna(0).to_numpy()
            baseline[test, j] = np.maximum(0, prediction) if j == 0 else prediction
    return baseline


def make_season(pbp, quarterback_ids):
    drives = build_drives(pbp, quarterback_ids=quarterback_ids)
    scoring = ~(drives.kneel_only | drives.clock_out_available)
    drives["scoring"] = scoring.astype(int)
    wp = drives.start_wp
    drives["wp_group"] = np.select(
        [wp.isna(), wp.le(.05), wp.lt(.20), wp.lt(.80), wp.lt(.95)], [-1, 0, 1, 2, 3], default=4,
    )
    for sample, eligible, epa in [
        ("full", np.ones(len(drives), dtype=bool), drives.offense_epa_with_kneels),
        ("scoring", scoring.to_numpy(), drives.offense_epa),
    ]:
        for j, values in enumerate(fit_expected(drives, eligible, epa).T):
            drives[f"{sample}_{TARGETS[j]}"] = values
    return drives


def sample_reference(drives, sample):
    regular = drives.loc[drives.season_type.eq("REG")]
    if sample == "scoring":
        regular = regular.loc[regular.scoring.eq(1)]
    qb = regular.loc[regular.qb_epa.notna()]
    return [
        regular.offense_points.mean(),
        regular["offense_epa" if sample == "scoring" else "offense_epa_with_kneels"].mean(),
        qb.qb_epa.mean(),
        qb.qb_epa.sum() / qb.qb_plays.sum(),
    ]


def game_ages(drives, roster, schedule):
    """Completed years on the actual game date, including January playoff games."""
    dates = schedule.drop_duplicates("game_id").set_index("game_id").gameday
    birthdays = roster.dropna(subset=["gsis_id", "birth_date"]).drop_duplicates("gsis_id").set_index("gsis_id").birth_date
    date = pd.to_datetime(drives.game_id.map(dates), errors="coerce")
    born = pd.to_datetime(drives.qb_id.map(birthdays), errors="coerce")
    before_birthday = date.dt.month * 100 + date.dt.day < born.dt.month * 100 + born.dt.day
    ages = date.dt.year - born.dt.year - before_birthday.astype(int)
    return ages.where(ages.between(18, 60)).astype("Int64")


def career_teams(drives):
    """Find the franchise with the most career regular-season QB appearances."""
    appearances = drives.dropna(subset=["qb_id"])[["qb_id", "game_id", "posteam", "season_type"]].drop_duplicates()
    appearances["team"] = appearances.posteam.replace({
        "OAK": "LV", "SD": "LAC", "STL": "LA", "LAR": "LA", "JAC": "JAX", "WSH": "WAS",
    })
    counts = appearances.groupby(["qb_id", "team", "season_type"]).size().unstack(fill_value=0)
    counts = counts.reindex(columns=["REG", "POST"], fill_value=0).reset_index()
    return (counts.sort_values(["REG", "POST", "team"], ascending=[False, False, True])
            .drop_duplicates("qb_id").set_index("qb_id").team.to_dict())


def write_dashboard(drives, names, teams, folder):
    ids = sorted(drives.qb_id.dropna().unique())
    player_index = {qb: i for i, qb in enumerate(ids)}
    reference = {sample: [round(x, 4) for x in sample_reference(drives, sample)]
                 for sample in ("full", "scoring")}
    primary = career_teams(drives)
    palette = teams.set_index("team_abbr")[["team_color", "team_color2"]].fillna("").to_dict(orient="index")
    for season_type, suffix in [("REG", "regular"), ("POST", "playoff")]:
        subset = drives.loc[drives.season_type.eq(season_type)]
        # Encode each side of a matchup separately to keep opponent drives apart.
        team_games = pd.MultiIndex.from_frame(subset[["game_id", "posteam"]])
        game_ids, game_keys = team_games.factorize()
        rows = subset.assign(qb=subset.qb_id.map(player_index), game=game_ids)[
            ["season", "qb", "start_quarter", "wp_group", "scoring", "offense_points", "offense_epa_with_kneels",
             "offense_epa", "qb_epa", "qb_plays", *[f"{s}_{t}" for s in ("full", "scoring") for t in TARGETS],
             "game", "start_wp", "age"]
        ].round(4)
        packed = json.loads(rows.to_json(orient="values", double_precision=4))
        for row in packed:
            row[10:18] = [row[10:14], row[14:18]]
        payload = {"players": ids, "names": [names.get(qb, qb) for qb in ids],
                   "primary_teams": [primary.get(qb) for qb in ids], "team_colors": palette,
                   "reference": reference, "games": list(game_keys), "fields": FIELDS, "rows": packed}
        output = folder / f"qb_drives_{suffix}.json.gz"
        output.write_bytes(gzip.compress(json.dumps(payload, separators=(",", ":"), allow_nan=False).encode(), mtime=0))
        print(f"{output.name}: {len(subset):,} drives, {output.stat().st_size:,} bytes", flush=True)


def write_forecast_totals(drives, path):
    """Save additive totals so forecasts can combine a traded QB's teams."""
    regular = drives.loc[drives.season_type.eq("REG") & drives.qb_id.notna()]
    totals_by_sample = []
    for sample, rows in [("full", regular), ("scoring", regular.loc[regular.scoring.eq(1)])]:
        team_epa = "offense_epa" if sample == "scoring" else "offense_epa_with_kneels"
        totals = rows.groupby(["season", "posteam", "qb_id"]).agg(
            drives=("offense_points", "size"), points=("offense_points", "sum"),
            team_epa_drives=(team_epa, "count"), team_epa=(team_epa, "sum"),
            qb_drives=("qb_epa", "count"), qb_epa=("qb_epa", "sum"),
            qb_plays=("qb_plays", "sum"),
        )
        totals_by_sample.append(totals.add_prefix(f"{sample}_"))
    pd.concat(totals_by_sample, axis=1).fillna(0).round(6).rename_axis(index={"posteam": "team"}).to_csv(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=int)
    parser.add_argument("--end", type=int)
    parser.add_argument("--out", type=Path, default=ROOT / "site" / "data")
    parser.add_argument("--forecast-totals", type=Path, default=ROOT / "data" / "qb_drive_features.csv")
    args = parser.parse_args()
    from nflverse_cache import pbp_season, players, schedules, teams

    with (ROOT / "site" / "data" / "playoff_qb_games.json").open(encoding="utf-8") as f:
        first, last = json.load(f)["seasons"]
    first, last = args.start or first, args.end or last
    if last < first:
        parser.error("end must be at or after start")
    roster = players()
    game_qbs = pd.read_csv(ROOT / "data" / "team_games.csv", usecols=["qb_id"])
    quarterback_ids = set(roster.loc[roster.position.eq("QB"), "gsis_id"].dropna()) | set(game_qbs.qb_id.dropna())
    seasons = []
    names = {}
    for year in range(first, last + 1):
        pbp = pbp_season(year, columns=[*PBP_COLUMNS, "passer_player_name", "rusher_player_name"])
        if missing := set(PBP_COLUMNS).difference(pbp.columns):
            parser.error(f"{year} is missing columns: {', '.join(sorted(missing))}")
        drives = make_season(pbp, quarterback_ids)
        seasons.append(drives)
        for role in ("rusher", "passer"):
            players = pbp[[f"{role}_player_id", f"{role}_player_name"]].dropna().drop_duplicates()
            names.update(players.itertuples(index=False, name=None))
        print(f"{year}: {len(drives):,} drives", flush=True)
    archive = pd.concat(seasons, ignore_index=True)
    archive["age"] = game_ages(archive, roster, schedules())
    write_dashboard(archive, names, teams(), args.out)
    write_forecast_totals(archive, args.forecast_totals)


if __name__ == "__main__":
    main()
