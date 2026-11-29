"""
Playoff QB game logs, team-games and regular-season team ratings from nflverse
play-by-play (1999 -> latest completed season).

For every playoff game and each team's primary QB (most dropbacks), computes:
  - team_points          final score
  - offensive_points     TDs scored by the offense on pass/run plays + their PAT/2pt + made FGs
  - non_offensive_points defensive/ST TDs (+ conversions) and safeties
  - pick6                pick-sixes thrown by the QB
  - qb_fumble6           the QB’s lost fumbles returned for opposing TDs
  - net_points           offensive_points - 7 * (pick6 + qb_fumble6)       <- the bucketing metric
  - league_ppg           that season's regular-season league average points per team-game
  - net_points_era       net_points x (average league_ppg over the seasons built / league_ppg),
                         i.e. net points restated at a common scoring level so eras compare fairly
  - league_epa_per_db    that season's regular-season league average qb_epa per dropback
  - qb_epa_era           qb_epa - qb_plays x (league_epa_per_db - its average over the seasons built),
                         i.e. QB EPA restated at a common league efficiency level
  - qb_epa               sum of qb_epa on the QB's dropbacks + his runs (sacks/scrambles included)
  - team_dropbacks, dropback_share, partial_game (main QB < 75% of team dropbacks)
  - seed, opp_seed, site (home/away/neutral), entry_round (1 = Wild Card, 2 = bye)
  - result, round, opponent, etc.

Also writes (simulation inputs, see docs/simulation_spec.md):
  data/team_games.csv      every regular-season and playoff team-game, with team-level
                           QB EPA (all QBs) and team net points, era-adjusted
  data/team_ratings.csv    regular-season ridge ratings per team-season (scripts/sim/ratings.py)
  data/build_report.json   reconciliation, seed check and rating cross-validation details,
                           read by scripts/run_simulation.py for docs/validation.md

Usage (from the repo root):
    pip install -r requirements.txt
    python scripts/build_playoff_qb_logs.py
        --refresh-cache                    re-download play-by-play (otherwise reused from data/cache/)
        --start 1999                       first season (play-by-play starts in 1999)
        --end   <latest>                   last season; defaults to the latest season whose Super Bowl is final
        --out   data/playoff_qb_games.csv  game log as CSV
        --json  site/data/playoff_qb_games.json   same rows for the dashboard

The script exits with an error if any team's offensive + non-offensive points
don't add up to its final score (regular season or playoffs), so a bad build never
reaches the site.
"""
import argparse
import json
import os
import sys

from nflverse_cache import schedules, standings
from sim.data import load_pbp, regular_season_qb_shares, team_games
from sim.ratings import build_ratings
from sim.seeds import seeds_with_check

PLAYOFF_COLS = [
    "season", "gameday", "round", "round_num", "game_id", "qb", "qb_id", "team", "opponent",
    "result", "team_points", "opp_points", "offensive_points", "non_offensive_points",
    "pick6", "qb_fumble6", "net_points", "league_ppg", "net_points_era", "qb_epa", "league_epa_per_db",
    "qb_epa_era", "qb_epa_per_play", "qb_plays", "dropbacks",
    # simulation additions (spec section 7)
    "team_dropbacks", "dropback_share", "partial_game", "seed", "opp_seed", "site", "entry_round",
]

TEAM_GAME_COLS = [
    "season", "season_type", "week", "game_type", "gameday", "game_id", "team", "opponent", "site",
    "result", "team_points", "opp_points", "margin", "offensive_points", "non_offensive_points",
    "qb_id", "qb", "dropbacks", "team_dropbacks", "dropback_share", "partial_game",
    "qb_plays", "qb_epa", "qb_epa_era", "team_qb_plays", "team_qb_epa", "team_qb_epa_era",
    "pick6", "qb_fumble6", "team_pick6", "team_qb_fumble6", "net_points", "net_points_era", "team_net_points", "team_net_points_era",
    "league_ppg", "league_epa_per_db",
]


def log(msg):
    print(msg, file=sys.stderr)


def seed_table(sched_all, stand, tg, seasons):
    """Seeds per playoff team-season, mapped to play-by-play team codes."""
    seeds, check = seeds_with_check(sched_all, stand, seasons)
    # schedule code -> pbp code, per season, from the playoff games themselves
    post = tg[tg.season_type == "POST"][["game_id", "team", "home_team"]]
    sg = sched_all[["game_id", "season", "home_team", "away_team"]].rename(
        columns={"home_team": "s_home", "away_team": "s_away"})
    m = post.merge(sg, on="game_id")
    m["sched_team"] = m.s_home.where(m.team == m.home_team, m.s_away)
    code = m.drop_duplicates(["season", "sched_team"]).set_index(["season", "sched_team"]).team
    seeds["pbp_team"] = seeds.set_index(["season", "team"]).index.map(code).values
    if seeds.pbp_team.isna().any():
        sys.exit("could not map seeds to play-by-play team codes: "
                 + seeds[seeds.pbp_team.isna()][["season", "team"]].to_string())
    return seeds, check


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", type=int, default=1999)
    ap.add_argument("--end", type=int, default=None)
    ap.add_argument("--out", default="data/playoff_qb_games.csv")
    ap.add_argument("--json", default="site/data/playoff_qb_games.json")
    ap.add_argument("--team-games", default="data/team_games.csv")
    ap.add_argument("--ratings", default="data/team_ratings.csv")
    ap.add_argument("--report", default="data/build_report.json")
    ap.add_argument("--refresh-cache", action="store_true",
                    help="re-download play-by-play even if cached in data/cache/")
    a = ap.parse_args()

    sched_all = schedules(refresh=a.refresh_cache)
    if a.end is None:
        done = sched_all[(sched_all.game_type == "SB") & sched_all.home_score.notna()]
        a.end = int(done.season.max())
    seasons = list(range(a.start, a.end + 1))
    log(f"building seasons {a.start}-{a.end}")

    pbp, league_epa = load_pbp(seasons, refresh=a.refresh_cache, log=log)
    tg, ppg, report = team_games(pbp, sched_all, league_epa, seasons)  # exits if anything fails to reconcile
    saf = pbp[pbp.safety == 1]
    report["safeties"] = int(len(saf))
    report["safeties_credited_to_posteam"] = int(((saf.posteam_score_post - saf.posteam_score) == 2).sum())
    report["team_games_by_type"] = tg.groupby("season_type").size().to_dict()

    # ---- seeds, site, entry round ----
    seeds, report["seed_check"] = seed_table(sched_all, standings(refresh=a.refresh_cache), tg, seasons)
    sd = seeds.set_index(["season", "pbp_team"]).seed
    post = tg[tg.season_type == "POST"].copy()
    post["seed"] = post.set_index(["season", "team"]).index.map(sd).values
    post["opp_seed"] = post.set_index(["season", "opponent"]).index.map(sd).values
    post["entry_round"] = post.groupby(["season", "team"]).round_num.transform("min")
    if post.seed.isna().any() or post.opp_seed.isna().any():
        sys.exit("playoff team without a seed:\n" + post[post.seed.isna()][["season", "team"]].to_string())
    for c in ("seed", "opp_seed", "round_num", "entry_round"):
        post[c] = post[c].astype(int)

    pq = post.drop_duplicates(["season", "team", "qb_id"])[["season", "team", "qb_id", "qb"]]
    report["regular_season_qb_shares"] = regular_season_qb_shares(pbp, pq).to_dict("records")

    # ---- ratings (regular season only) ----
    log("fitting regular-season team ratings...")
    ratings, report["ratings"] = build_ratings(pbp, tg, ppg, log=log)
    ratings = ratings.merge(seeds[["season", "pbp_team", "seed"]].rename(columns={"pbp_team": "team"}),
                            on=["season", "team"], how="left")
    ratings["playoff"] = ratings.seed.notna()
    ratings["seed"] = ratings.seed.astype("Int64")

    for path in (a.out, a.json, a.team_games, a.ratings, a.report):
        if path and os.path.dirname(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)

    # ---- playoff QB game log (dashboard) ----
    df = post[PLAYOFF_COLS].sort_values(["season", "round_num", "game_id", "team"]).copy()
    df["dropback_share"] = df.dropback_share.round(3)
    df.to_csv(a.out, index=False)
    if a.json:
        out = df.copy()
        out["qb_epa"] = out.qb_epa.round(2)
        out["qb_epa_per_play"] = out.qb_epa_per_play.round(3)
        for c in ["team_points", "opp_points", "offensive_points", "non_offensive_points", "net_points"]:
            out[c] = out[c].astype(int)
        out = out.astype(object).where(out.notna(), None)
        payload = {"seasons": [a.start, a.end], "rows": out.to_dict("records")}
        with open(a.json, "w") as f:
            json.dump(payload, f, allow_nan=False, separators=(",", ":"))

    # ---- team-games (win-model training data) ----
    t = tg[TEAM_GAME_COLS].sort_values(["season", "season_type", "week", "game_id", "team"],
                                       ascending=[True, False, True, True, True]).copy()
    for c in ["team_points", "opp_points", "margin", "offensive_points", "non_offensive_points",
              "net_points", "team_net_points"]:
        t[c] = t[c].astype(int)
    for c in ["qb_epa", "team_qb_epa", "dropback_share"]:
        t[c] = t[c].round(3)
    t.to_csv(a.team_games, index=False)

    ratings.to_csv(a.ratings, index=False)
    report["seasons"] = [a.start, a.end]
    report["league_ppg"] = {str(k): round(v, 3) for k, v in ppg.items()}
    report["league_epa_per_db"] = {str(k): round(v, 5) for k, v in league_epa.items()}
    with open(a.report, "w") as f:
        json.dump(report, f, indent=1, default=lambda o: o.item() if hasattr(o, "item") else str(o))

    log(f"wrote {len(df)} QB-games ({a.start}-{a.end}) to {a.out}" + (f" and {a.json}" if a.json else ""))
    log(f"wrote {len(t)} team-games to {a.team_games}, {len(ratings)} team-seasons to {a.ratings}")


if __name__ == "__main__":
    main()
