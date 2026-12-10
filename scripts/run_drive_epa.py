"""Explore NFL scrimmage EPA per drive, with kneels and extreme leads separated."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd


PBP_COLUMNS = [
    "season", "season_type", "game_id", "play_id", "fixed_drive", "posteam", "defteam",
    "play_type", "qtr", "game_seconds_remaining", "yardline_100", "score_differential",
    "wp", "down", "defteam_timeouts_remaining", "qb_kneel", "qb_dropback",
    "epa", "qb_epa", "passer_player_id", "rusher_player_id",
    "touchdown", "td_team", "return_touchdown", "field_goal_result",
    "extra_point_result", "two_point_conv_result",
]
DRIVE_KEY = ["game_id", "fixed_drive", "posteam"]
SCRIMMAGE = ["pass", "run", "qb_spike"]
KNEEL_TYPES = ["end_q1", "end_first_half", "end_q3", "end_regulation", "end_ot_period", "other_kneel"]


def build_drives(pbp, blowout=0.95, quarterback_ids=None):
    """Build one row per possession with a scrimmage snap, kneel, or kick."""
    pbp = pbp.sort_values(["game_id", "play_id"])
    kneels = pbp.qb_kneel.eq(1) | pbp.play_type.eq("qb_kneel")
    scrimmage = pbp.play_type.isin(SCRIMMAGE) & ~kneels
    kicks = pbp.play_type.isin(["field_goal", "punt", "extra_point", "kickoff"])
    possession_kicks = pbp.play_type.isin(["field_goal", "punt"])
    period = [pbp.game_id, pbp.qtr]
    last_non_kneel = pbp.play_id.where(scrimmage | (kicks & ~kneels)).groupby(period).transform("max")
    ending_kneel = kneels & (last_non_kneel.isna() | pbp.play_id.gt(last_non_kneel))
    kneel_types = {
        "end_q1": ending_kneel & pbp.qtr.eq(1),
        "end_first_half": ending_kneel & pbp.qtr.eq(2),
        "end_q3": ending_kneel & pbp.qtr.eq(3),
        "end_regulation": ending_kneel & pbp.qtr.eq(4),
        "end_ot_period": ending_kneel & pbp.qtr.gt(4),
    }
    kneel_types["other_kneel"] = kneels & ~ending_kneel

    # The first actual snap supplies context. Kickoffs and conversions belong to
    # adjacent possessions for this analysis and cannot set the drive's start.
    snaps = pbp.loc[scrimmage | kneels | possession_kicks].dropna(subset=DRIVE_KEY)
    snaps = snaps.assign(
        scrimmage=scrimmage,
        possession_kicks=possession_kicks,
        **kneel_types,
        kneel_epa=pbp.epa.where(kneels),
        offense_epa=pbp.epa.where(scrimmage),
    )
    starts = snaps.drop_duplicates(DRIVE_KEY).set_index(DRIVE_KEY)[
        ["season", "season_type", "defteam", "qtr", "game_seconds_remaining", "yardline_100",
         "score_differential", "wp", "down", "defteam_timeouts_remaining"]
    ].rename(columns={"qtr": "start_quarter", "wp": "start_wp"})
    by_drive = snaps.groupby(DRIVE_KEY, sort=False)
    counts = by_drive[["scrimmage", "possession_kicks", *KNEEL_TYPES]].sum().rename(columns={"scrimmage": "scrimmage_snaps"})
    epa = by_drive[["offense_epa", "kneel_epa"]].sum(min_count=1)
    drives = starts.join([counts, epa])
    drives["kneels"] = drives[KNEEL_TYPES].sum(axis=1)
    drives["kneel_only"] = drives.scrimmage_snaps.eq(0) & drives.possession_kicks.eq(0)
    # Count only 40-second intervals available after a kneel that keeps
    # possession. Allow the defense to stop one interval per timeout.
    available_intervals = (4 - drives.down - drives.defteam_timeouts_remaining).clip(lower=0)
    drives["clock_out_available"] = (
        drives.start_quarter.eq(4) & drives.score_differential.gt(0)
        & drives.game_seconds_remaining.gt(0) & drives.game_seconds_remaining.lt(40 * available_intervals)
    )
    drives["offense_epa_with_kneels"] = drives[["offense_epa", "kneel_epa"]].sum(axis=1, min_count=1)
    # A kick-only possession has zero scrimmage EPA. Preserve missing values on
    # drives with scrimmage plays whose EPA was unavailable.
    drives.loc[drives.scrimmage_snaps.eq(0) & ~drives.kneel_only, "offense_epa"] = 0
    drives.loc[drives.scrimmage_snaps.eq(0) & drives.kneels.eq(0), "offense_epa_with_kneels"] = 0
    drives["offense_points"] = points_by_drive(pbp, scrimmage).reindex(drives.index, fill_value=0)

    # Match the game metric's QB play definition. A rusher is a QB only if he
    # also took a dropback for that team in the game. Mixed-QB drives retain team
    # EPA while their combined QB EPA is omitted from individual comparisons.
    dropbacks = snaps.loc[snaps.scrimmage & snaps.qb_dropback.eq(1)].copy()
    dropbacks["qb_id"] = dropbacks.passer_player_id.fillna(dropbacks.rusher_player_id)
    if quarterback_ids is not None:
        dropbacks = dropbacks.loc[dropbacks.qb_id.isin(quarterback_ids)]
    game_team = ["game_id", "posteam"]
    qbs = dropbacks[game_team + ["qb_id"]].dropna().drop_duplicates()
    runs = snaps.loc[snaps.scrimmage & snaps.play_type.eq("run") & ~snaps.qb_dropback.eq(1)]
    runs = runs.rename(columns={"rusher_player_id": "qb_id"}).merge(qbs, on=game_team + ["qb_id"])
    qb_plays = pd.concat([dropbacks, runs], ignore_index=True).dropna(subset=["qb_id"])
    by_qb_drive = qb_plays.groupby(DRIVE_KEY, sort=False)
    solo = by_qb_drive.qb_id.nunique().eq(1)
    qb_id = by_qb_drive.qb_id.first().where(solo)
    qb_epa = by_qb_drive.qb_epa.sum(min_count=1).where(solo)
    qb_play_count = by_qb_drive.qb_epa.count().where(solo).rename("qb_plays")
    drives = drives.join([qb_id, qb_epa, qb_play_count])
    # Attribute handoff-only possessions when the team used one identifiable QB.
    game_qbs = qbs.groupby(game_team).qb_id
    sole_game_qb = game_qbs.first().where(game_qbs.size().eq(1)).rename("sole_game_qb")
    drives = drives.join(sole_game_qb, on=game_team)
    drives["qb_id"] = drives.qb_id.where(drives.index.isin(solo.index), drives.sole_game_qb)
    drives = drives.drop(columns="sole_game_qb")

    wp = drives.start_wp
    drives["start_situation"] = np.select(
        [wp.isna(), wp.ge(blowout), wp.le(round(1 - blowout, 10))],
        ["Unknown WP", "Heavy favorite", "Heavy underdog"],
        default="Competitive",
    )
    return drives.reset_index()


def points_by_drive(pbp, scrimmage):
    """Credit offensive touchdowns, their tries, and field goals to the drive."""
    own_td = scrimmage & pbp.touchdown.eq(1) & pbp.td_team.eq(pbp.posteam) & ~pbp.return_touchdown.eq(1)
    field_goals = pbp.loc[pbp.field_goal_result.eq("made"), DRIVE_KEY].assign(points=3)
    touchdowns = pbp.loc[own_td, DRIVE_KEY].assign(points=6)
    is_td = pbp.touchdown.eq(1) & pbp.td_team.notna()
    # Fixed drives correctly pair tries whose play ID predates the touchdown.
    # The nearest earlier TD remains a fallback when a try has no drive ID.
    td_keys = ["game_id", "fixed_drive", "td_team"]
    td_plays = pbp.loc[is_td, td_keys + ["play_id"]].drop_duplicates(td_keys, keep="last")
    last_td = pbp.play_id.where(is_td).groupby(pbp.game_id).ffill()
    tries = pbp.loc[pbp.extra_point_result.eq("good") | pbp.two_point_conv_result.eq("success"), DRIVE_KEY].copy()
    tries["previous_td"] = last_td
    tries["points"] = np.where(pbp.loc[tries.index, "two_point_conv_result"].eq("success"), 2, 1)
    tries = tries.rename(columns={"posteam": "td_team"}).merge(td_plays, on=td_keys, how="left")
    tries["td_play"] = tries.play_id.fillna(tries.previous_td)
    tries = tries[["game_id", "td_team", "td_play", "points"]]
    tries = tries.merge(pbp.loc[own_td, DRIVE_KEY + ["play_id"]],
                        left_on=["game_id", "td_play", "td_team"], right_on=["game_id", "play_id", "posteam"])
    return pd.concat([touchdowns, field_goals, tries[DRIVE_KEY + ["points"]]]).groupby(DRIVE_KEY).points.sum()


def print_summary(drives):
    """Compare the full scrimmage sample with a scoring-focused sample."""
    excluded = drives.kneel_only | drives.clock_out_available
    print(f"Possessions: {len(drives):,} | Kneel-only: {drives.kneel_only.sum():,} | "
          f"Clock-out opportunities with scrimmage plays: {(drives.clock_out_available & ~drives.kneel_only).sum():,}")
    print("Kneels by situation:")
    print(drives.groupby("start_situation", sort=False)[KNEEL_TYPES].sum().to_string())
    for label, rows in [("All quarters", drives), ("Fourth-quarter starts", drives.loc[drives.start_quarter.eq(4)])]:
        groups = rows.groupby("start_situation", sort=False)
        kept = rows.loc[~excluded.loc[rows.index]].groupby("start_situation", sort=False)
        summary = pd.concat([
            groups.agg(full_drives=("game_id", "size"), full_points_per_drive=("offense_points", "mean"),
                       full_epa_per_drive=("offense_epa_with_kneels", "mean"),
                       full_qb_drives=("qb_epa", "count"), full_qb_epa_per_drive=("qb_epa", "mean")),
            kept.agg(scoring_drives=("game_id", "size"), scoring_points_per_drive=("offense_points", "mean"),
                     scoring_epa_per_drive=("offense_epa", "mean"),
                     scoring_qb_drives=("qb_epa", "count"), scoring_qb_epa_per_drive=("qb_epa", "mean")),
        ], axis=1)
        kept_counts = ["scoring_drives", "scoring_qb_drives"]
        summary[kept_counts] = summary[kept_counts].fillna(0).astype(int)
        print(f"\n{label}")
        print(summary.round(3).to_string())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seasons", nargs="+", type=int)
    parser.add_argument("--season-type", choices=["REG", "POST"])
    parser.add_argument("--blowout", type=float, default=0.95, help="Drive-start WP threshold (default 0.95)")
    parser.add_argument("--out", type=Path, help="Optional CSV with one row per possession")
    args = parser.parse_args()
    if not 0.5 < args.blowout < 1:
        parser.error("--blowout must be between 0.5 and 1, exclusive")

    from nflverse_cache import pbp_season

    frames = []
    for season in dict.fromkeys(args.seasons):
        pbp = pbp_season(season, columns=PBP_COLUMNS)
        missing = set(PBP_COLUMNS).difference(pbp.columns)
        if missing:
            parser.error(f"{season} is missing columns: {', '.join(sorted(missing))}")
        if args.season_type:
            pbp = pbp.loc[pbp.season_type.eq(args.season_type)]
        frames.append(build_drives(pbp, args.blowout))
    drives = pd.concat(frames, ignore_index=True)
    if drives.empty:
        parser.error("No eligible possessions for these seasons and season type")
    print(f"Extreme drive-start WP: <= {1 - args.blowout:.1%} or >= {args.blowout:.1%}")
    print_summary(drives)
    if args.out:
        drives.to_csv(args.out, index=False)


if __name__ == "__main__":
    main()
