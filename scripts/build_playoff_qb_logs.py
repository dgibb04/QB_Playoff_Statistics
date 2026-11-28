"""
Playoff QB game logs from nflverse play-by-play (1999 -> latest completed season).

For every playoff game and each team's primary QB (most dropbacks), computes:
  - team_points          final score
  - offensive_points     TDs scored by the offense on pass/run plays + their PAT/2pt + made FGs
  - non_offensive_points defensive/ST TDs (+ conversions) and safeties
  - pick6                pick-sixes thrown by the QB
  - net_points           offensive_points - 7 * pick6       <- the bucketing metric
  - league_ppg           that season's regular-season league average points per team-game
  - net_points_era       net_points x (average league_ppg over the seasons built / league_ppg),
                         i.e. net points restated at a common scoring level so eras compare fairly
  - league_epa_per_db    that season's regular-season league average qb_epa per dropback
  - qb_epa_era           qb_epa - qb_plays x (league_epa_per_db - its average over the seasons built),
                         i.e. QB EPA restated at a common league efficiency level
  - qb_epa               sum of qb_epa on the QB's dropbacks + his runs (sacks/scrambles included)
  - result, round, opponent, etc.

Usage (from the repo root):
    pip install -r requirements.txt
    python scripts/build_playoff_qb_logs.py
        --start 1999                       first season (play-by-play starts in 1999)
        --end   <latest>                   last season; defaults to the latest season whose Super Bowl is final
        --out   data/playoff_qb_games.csv  game log as CSV
        --json  site/data/playoff_qb_games.json   same rows for the dashboard

The script exits with an error if any team's offensive + non-offensive points
don't add up to its final score, so a bad build never reaches the site.
"""
import argparse
import io
import json
import os
import sys

import pandas as pd
import requests

PBP_URL = "https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{}.parquet"
SCHED_URL = "https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv"

COLS = [
    "game_id", "season", "season_type", "week", "play_id", "posteam", "defteam",
    "home_team", "away_team", "play_type", "special_teams_play",
    "touchdown", "td_team", "return_touchdown", "interception", "fumble_lost",
    "safety", "defensive_two_point_conv", "field_goal_result", "extra_point_result", "two_point_conv_result",
    "qb_dropback", "rush", "pass", "qb_epa", "epa",
    "passer_player_id", "passer_player_name", "rusher_player_id", "rusher_player_name",
    "fumbled_1_player_id",
]

ROUND_ORDER = {"WC": 1, "DIV": 2, "CON": 3, "SB": 4}
ROUND_NAME = {"WC": "Wild Card", "DIV": "Divisional", "CON": "Conference", "SB": "Super Bowl"}


def load_season(season: int):
    """Return (playoff plays, regular-season league QB EPA per dropback) for one season."""
    for attempt in range(4):
        try:
            r = requests.get(PBP_URL.format(season), timeout=120)
            r.raise_for_status()
            break
        except requests.RequestException:
            if attempt == 3:
                raise
    df = pd.read_parquet(io.BytesIO(r.content))
    reg = df[(df["season_type"] == "REG") & (df["qb_dropback"] == 1)]
    league_epa = float(reg["qb_epa"].mean())
    df = df[df["season_type"] == "POST"]
    return df[[c for c in COLS if c in df.columns]].copy(), league_epa


def scoring_by_team(pbp: pd.DataFrame) -> pd.DataFrame:
    """Split each team's points into offensive vs non-offensive, play by play."""
    rows = []
    for gid, g in pbp.sort_values(["game_id", "play_id"]).groupby("game_id", sort=False):
        last_td_offensive = {}  # team -> was its most recent TD offensive?
        for p in g.itertuples(index=False):
            # Touchdowns
            if p.touchdown == 1 and isinstance(p.td_team, str):
                offensive = (
                    p.td_team == p.posteam
                    and p.play_type in ("pass", "run")
                    and p.return_touchdown != 1
                )
                last_td_offensive[p.td_team] = offensive
                rows.append((gid, p.td_team, 6, offensive))
            # Field goals (always offense)
            if p.field_goal_result == "made":
                rows.append((gid, p.posteam, 3, True))
            # PAT / 2pt inherit the type of the TD they follow
            if p.extra_point_result == "good":
                rows.append((gid, p.posteam, 1, last_td_offensive.get(p.posteam, True)))
            if p.two_point_conv_result == "success":
                rows.append((gid, p.posteam, 2, last_td_offensive.get(p.posteam, True)))
            # Blocked PAT / failed 2pt returned by the defense
            if getattr(p, "defensive_two_point_conv", 0) == 1:
                rows.append((gid, p.defteam, 2, False))
            # Safeties go to the defense
            if p.safety == 1:
                rows.append((gid, p.defteam, 2, False))
    s = pd.DataFrame(rows, columns=["game_id", "team", "pts", "offensive"])
    out = (
        s.assign(off=lambda d: d.pts.where(d.offensive, 0),
                 nonoff=lambda d: d.pts.where(~d.offensive, 0))
        .groupby(["game_id", "team"], as_index=False)[["off", "nonoff"]].sum()
        .rename(columns={"off": "offensive_points", "nonoff": "non_offensive_points"})
    )
    return out


def qb_games(pbp: pd.DataFrame) -> pd.DataFrame:
    db = pbp[pbp["qb_dropback"] == 1].copy()
    # dropback QB = passer on pass plays/sacks, rusher on scrambles
    db["qb_id"] = db["passer_player_id"].fillna(db["rusher_player_id"])
    db["qb_name"] = db["passer_player_name"].fillna(db["rusher_player_name"])
    counts = (db.groupby(["game_id", "posteam", "qb_id", "qb_name"]).size()
                .reset_index(name="dropbacks")
                .sort_values("dropbacks", ascending=False)
                .drop_duplicates(["game_id", "posteam"]))

    out = []
    for r in counts.itertuples(index=False):
        g = pbp[(pbp.game_id == r.game_id) & (pbp.posteam == r.posteam)]
        is_qb_play = (
            ((g.qb_dropback == 1) & ((g.passer_player_id == r.qb_id) | (g.rusher_player_id == r.qb_id)))
            | ((g.rush == 1) & (g.qb_dropback != 1) & (g.rusher_player_id == r.qb_id))
        )
        plays = g[is_qb_play & g.qb_epa.notna()]
        pick6 = int(((g.interception == 1) & (g.return_touchdown == 1)
                     & (g.passer_player_id == r.qb_id)).sum())
        fumble6 = int(((g.fumble_lost == 1) & (g.return_touchdown == 1)
                       & (g.fumbled_1_player_id == r.qb_id)).sum())
        out.append(dict(
            game_id=r.game_id, team=r.posteam, qb_id=r.qb_id, qb=r.qb_name,
            dropbacks=r.dropbacks, qb_plays=len(plays),
            qb_epa=plays.qb_epa.sum(), qb_epa_per_play=plays.qb_epa.mean(),
            pick6=pick6, qb_fumble6=fumble6,
        ))
    return pd.DataFrame(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", type=int, default=1999)
    ap.add_argument("--end", type=int, default=None)
    ap.add_argument("--out", default="data/playoff_qb_games.csv")
    ap.add_argument("--json", default="site/data/playoff_qb_games.json")
    a = ap.parse_args()

    sched_all = pd.read_csv(io.StringIO(requests.get(SCHED_URL, timeout=60).text))
    if a.end is None:
        done = sched_all[(sched_all.game_type == "SB") & sched_all.home_score.notna()]
        a.end = int(done.season.max())
    print(f"building seasons {a.start}-{a.end}", file=sys.stderr)

    frames, league_epa = [], {}
    for yr in range(a.start, a.end + 1):
        print(f"loading {yr}...", file=sys.stderr)
        plays, league_epa[yr] = load_season(yr)
        frames.append(plays)
    pbp = pd.concat(frames, ignore_index=True)

    sched = sched_all[sched_all.game_type.isin(ROUND_ORDER)][
        ["game_id", "season", "game_type", "gameday", "home_score", "away_score"]]
    # use pbp team codes (schedule keeps old codes like STL/OAK/SD for relocated teams)
    teams = pbp.groupby("game_id", as_index=False)[["home_team", "away_team"]].first()
    sched = sched.merge(teams, on="game_id", how="inner")

    qb = qb_games(pbp)
    sc = scoring_by_team(pbp)
    df = qb.merge(sched, on="game_id", how="left").merge(sc, on=["game_id", "team"], how="left")
    df[["offensive_points", "non_offensive_points"]] = df[["offensive_points", "non_offensive_points"]].fillna(0)

    home = df.team == df.home_team
    df["opponent"] = df.away_team.where(home, df.home_team)
    df["team_points"] = df.home_score.where(home, df.away_score)
    df["opp_points"] = df.away_score.where(home, df.home_score)
    df["result"] = (df.team_points > df.opp_points).map({True: "W", False: "L"})
    df["round"] = df.game_type.map(ROUND_NAME)
    df["round_num"] = df.game_type.map(ROUND_ORDER)
    df["net_points"] = df.offensive_points - 7 * df.pick6
    reg = sched_all[(sched_all.game_type == "REG") & sched_all.home_score.notna()
                    & sched_all.season.between(a.start, a.end)]
    ppg = (reg.groupby("season").home_score.sum() + reg.groupby("season").away_score.sum()) / (2 * reg.groupby("season").size())
    df["league_ppg"] = df.season.map(ppg).round(2)
    df["net_points_era"] = (df.net_points * ppg.mean() / df.season.map(ppg)).round(1)
    lepa = pd.Series(league_epa)
    df["league_epa_per_db"] = df.season.map(lepa).round(4)
    df["qb_epa_era"] = (df.qb_epa - df.qb_plays * (df.season.map(lepa) - lepa.mean())).round(2)
    df["score_check"] = df.offensive_points + df.non_offensive_points - df.team_points  # should be 0

    cols = ["season", "gameday", "round", "round_num", "game_id", "qb", "qb_id", "team", "opponent",
            "result", "team_points", "opp_points", "offensive_points", "non_offensive_points",
            "pick6", "qb_fumble6", "net_points", "league_ppg", "net_points_era", "qb_epa", "league_epa_per_db", "qb_epa_era", "qb_epa_per_play", "qb_plays",
            "dropbacks", "score_check"]
    # one display name per player id (nflverse spells some older names "P. Manning" vs "P.Manning")
    df["qb"] = df.qb.str.replace(r"\.\s+", ".", regex=True)
    df["qb"] = df.groupby("qb_id").qb.transform(lambda s: s.mode().iat[0])
    df = df[cols].sort_values(["season", "round_num", "game_id", "team"])
    bad = df[df.score_check != 0]
    if len(bad):
        print(bad[["game_id", "team", "team_points", "offensive_points", "non_offensive_points"]].to_string(), file=sys.stderr)
        sys.exit(f"{len(bad)} team-games don't reconcile to the final score; not writing output")
    df = df.drop(columns=["score_check"])

    for path in (a.out, a.json):
        if path and os.path.dirname(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)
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

    print(f"wrote {len(df)} QB-games ({a.start}-{a.end}) to {a.out}" + (f" and {a.json}" if a.json else ""), file=sys.stderr)


if __name__ == "__main__":
    main()
