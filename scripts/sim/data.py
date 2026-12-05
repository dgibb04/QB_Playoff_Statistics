"""
Team-game tables from nflverse play-by-play (regular season + playoffs).

One row per team per game with:
  - scoring split (offensive vs non-offensive points), reconciled to the final score
  - the main QB (most dropbacks) and his share of team dropbacks
  - main-QB EPA (as on the dashboard) and TEAM QB EPA (every QB who dropped back),
    both era-adjusted
  - net points for the main QB and team, charging seven points for each
    pick-six or QB fumble returned for a touchdown

Used by scripts/build_playoff_qb_logs.py (which writes data/playoff_qb_games.csv and
data/team_games.csv) and by the ratings / simulation code.
"""
import pandas as pd

from nflverse_cache import pbp_season

PBP_COLS = [
    "game_id", "season", "season_type", "week", "play_id", "posteam", "defteam",
    "home_team", "away_team", "play_type", "special_teams_play",
    "touchdown", "td_team", "return_touchdown", "interception", "fumble_lost",
    "safety", "defensive_two_point_conv", "field_goal_result", "extra_point_result", "two_point_conv_result",
    "qb_dropback", "rush", "pass", "qb_epa", "epa",
    "passer_player_id", "passer_player_name", "rusher_player_id", "rusher_player_name",
    "fumbled_1_player_id",
    "posteam_score", "posteam_score_post", "defteam_score", "defteam_score_post",
]

ROUND_ORDER = {"WC": 1, "DIV": 2, "CON": 3, "SB": 4}
ROUND_NAME = {"WC": "Wild Card", "DIV": "Divisional", "CON": "Conference", "SB": "Super Bowl"}

PARTIAL_PLAYOFF = 0.75   # main QB under this share of team dropbacks -> partial_game
PARTIAL_SEASON = 0.50    # season form excludes his games under this share


def load_pbp(seasons, refresh=False, log=None):
    """All plays (REG + POST) for the given seasons, plus league QB EPA per dropback by season."""
    frames, league_epa = [], {}
    for yr in seasons:
        if log:
            log(f"loading {yr}...")
        df = pbp_season(yr, columns=PBP_COLS, refresh=refresh)
        reg = df[(df["season_type"] == "REG") & (df["qb_dropback"] == 1)]
        league_epa[yr] = float(reg["qb_epa"].mean())
        frames.append(df)
    return pd.concat(frames, ignore_index=True), pd.Series(league_epa)


def scoring_by_team(pbp: pd.DataFrame) -> pd.DataFrame:
    """Split each team's points into offensive vs non-offensive, play by play."""
    scoring = pbp[(pbp.touchdown == 1) | (pbp.field_goal_result == "made")
                  | (pbp.extra_point_result == "good") | (pbp.two_point_conv_result == "success")
                  | (pbp.get("defensive_two_point_conv", 0) == 1) | (pbp.safety == 1)]
    rows = []
    for gid, g in scoring.sort_values(["game_id", "play_id"]).groupby("game_id", sort=False):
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
            # Safeties: credited to whichever team's score went up. Usually the defense,
            # but when possession changes on the play (muffed punt, interception or fumble
            # recovery downed in the end zone) the listed posteam scores. Always non-offensive.
            if p.safety == 1:
                pos_scored = (p.posteam_score_post - p.posteam_score) == 2
                rows.append((gid, p.posteam if pos_scored else p.defteam, 2, False))
    s = pd.DataFrame(rows, columns=["game_id", "team", "pts", "offensive"])
    return (
        s.assign(off=lambda d: d.pts.where(d.offensive, 0),
                 nonoff=lambda d: d.pts.where(~d.offensive, 0))
        .groupby(["game_id", "team"], as_index=False)[["off", "nonoff"]].sum()
        .rename(columns={"off": "offensive_points", "nonoff": "non_offensive_points"})
    )


def qb_games(pbp: pd.DataFrame) -> pd.DataFrame:
    """Main QB per team-game (most dropbacks) plus team-level QB totals."""
    db = pbp[pbp["qb_dropback"] == 1].copy()
    # dropback QB = passer on pass plays/sacks, rusher on scrambles
    db["qb_id"] = db["passer_player_id"].fillna(db["rusher_player_id"])
    db["qb_name"] = db["passer_player_name"].fillna(db["rusher_player_name"])
    db = db[db.qb_id.notna()]
    counts = (db.groupby(["game_id", "posteam", "qb_id", "qb_name"]).size()
                .reset_index(name="dropbacks")
                .sort_values(["dropbacks", "qb_id"], ascending=[False, True], kind="mergesort")
                .drop_duplicates(["game_id", "posteam"]))
    key = ["game_id", "posteam"]

    # main QB's plays: his dropbacks + his designed runs
    m = pbp.merge(counts[key + ["qb_id"]], on=key, how="inner")
    is_qb_play = (
        ((m.qb_dropback == 1) & ((m.passer_player_id == m.qb_id) | (m.rusher_player_id == m.qb_id)))
        | ((m.rush == 1) & (m.qb_dropback != 1) & (m.rusher_player_id == m.qb_id))
    )
    plays = m[is_qb_play & m.qb_epa.notna()].groupby(key).qb_epa.agg(["sum", "mean", "size"])
    pick_six = (m.interception == 1) & (m.return_touchdown == 1)
    pick6 = m[pick_six & (m.passer_player_id == m.qb_id)].groupby(key).size()
    returned_fumbles = pbp.loc[
        (pbp.fumble_lost == 1) & (pbp.return_touchdown == 1) & (pbp.td_team == pbp.defteam)
        & pbp.fumbled_1_player_id.notna(), key + ["fumbled_1_player_id"]
    ].rename(columns={"fumbled_1_player_id": "qb_id"})
    fumble6 = returned_fumbles.merge(counts[key + ["qb_id"]], on=key + ["qb_id"]).groupby(key).size()

    # team QB totals: every player who dropped back for the team in that game
    team_qbs = db[key + ["qb_id"]].drop_duplicates()
    team_fumble6 = returned_fumbles.merge(team_qbs, on=key + ["qb_id"]).groupby(key).size()
    dbp = team_qbs.rename(columns={"qb_id": "rusher_player_id"})
    dbp["_qb"] = True
    t = pbp.merge(dbp, on=key + ["rusher_player_id"], how="left")
    team_qb_play = ((t.qb_dropback == 1) & (t.passer_player_id.fillna(t.rusher_player_id).notna())) \
        | ((t.rush == 1) & (t.qb_dropback != 1) & t._qb.fillna(False).astype(bool))
    tplays = t[team_qb_play & t.qb_epa.notna()].groupby(key).qb_epa.agg(["sum", "size"])
    team_db = db.groupby(key).size()
    team_pick6 = pbp[(pbp.interception == 1) & (pbp.return_touchdown == 1)].groupby(key).size()

    out = counts.rename(columns={"posteam": "team", "qb_name": "qb"}).set_index(["game_id", "team"])
    idx = out.index
    out["qb_plays"] = plays["size"].reindex(idx).fillna(0).astype(int).values
    out["qb_epa"] = plays["sum"].reindex(idx).fillna(0.0).values
    out["qb_epa_per_play"] = plays["mean"].reindex(idx).values
    out["pick6"] = pick6.reindex(idx).fillna(0).astype(int).values
    out["qb_fumble6"] = fumble6.reindex(idx).fillna(0).astype(int).values
    out["team_dropbacks"] = team_db.reindex(idx).fillna(0).astype(int).values
    out["team_qb_plays"] = tplays["size"].reindex(idx).fillna(0).astype(int).values
    out["team_qb_epa"] = tplays["sum"].reindex(idx).fillna(0.0).values
    out["team_pick6"] = team_pick6.reindex(idx).fillna(0).astype(int).values
    out["team_qb_fumble6"] = team_fumble6.reindex(idx).fillna(0).astype(int).values
    out["dropback_share"] = out.dropbacks / out.team_dropbacks
    return out.reset_index()


def team_games(pbp, sched_all, league_epa: pd.Series, seasons, *, ppg_reference=None, epa_reference=None):
    """
    One row per team per game (REG + POST) for the given seasons.

    Returns (df, league_ppg, report) where report lists reconciliation quirks. Raises SystemExit
    if any team's offensive + non-offensive points differ from its final score.
    Optional era references let an in-season update use the archive's reference levels.
    """
    sched = sched_all[sched_all.season.isin(seasons)][
        ["game_id", "season", "game_type", "week", "gameday", "location", "home_score", "away_score"]]
    # use pbp team codes (schedule keeps old codes like STL/OAK/SD for relocated teams)
    teams = pbp.groupby("game_id", as_index=False)[["home_team", "away_team", "season_type"]].first()
    report = {
        "schedule_games_without_pbp": sorted(set(sched[sched.home_score.notna()].game_id) - set(teams.game_id)),
        "pbp_games_without_schedule": sorted(set(teams.game_id) - set(sched.game_id)),
    }
    sched = sched[sched.home_score.notna()].merge(teams, on="game_id", how="inner")

    qb = qb_games(pbp)
    sc = scoring_by_team(pbp)
    df = qb.merge(sched, on="game_id", how="inner").merge(sc, on=["game_id", "team"], how="left")
    df[["offensive_points", "non_offensive_points"]] = df[["offensive_points", "non_offensive_points"]].fillna(0)

    home = df.team == df.home_team
    df["opponent"] = df.away_team.where(home, df.home_team)
    df["team_points"] = df.home_score.where(home, df.away_score)
    df["opp_points"] = df.away_score.where(home, df.home_score)
    df["margin"] = df.team_points - df.opp_points
    df["result"] = pd.Series("T", index=df.index).mask(df.margin > 0, "W").mask(df.margin < 0, "L")
    df["site"] = pd.Series("away", index=df.index).mask(home, "home").mask(df.location == "Neutral", "neutral")
    df["round"] = df.game_type.map(ROUND_NAME)
    df["round_num"] = df.game_type.map(ROUND_ORDER)

    # one row per team per game must exist (a team with no dropbacks would drop out)
    per_game = df.groupby("game_id").size()
    report["games_missing_a_team"] = sorted(per_game[per_game != 2].index)

    reg = sched_all[(sched_all.game_type == "REG") & sched_all.home_score.notna()
                    & sched_all.season.isin(seasons)]
    ppg = (reg.groupby("season").home_score.sum() + reg.groupby("season").away_score.sum()) / (2 * reg.groupby("season").size())
    era_pts = df.season.map((ppg.mean() if ppg_reference is None else ppg_reference) / ppg)
    era_epa = df.season.map(league_epa - (league_epa.mean() if epa_reference is None else epa_reference))
    df["net_points"] = df.offensive_points - 7 * (df.pick6 + df.qb_fumble6)
    df["team_net_points"] = df.offensive_points - 7 * (df.team_pick6 + df.team_qb_fumble6)
    df["league_ppg"] = df.season.map(ppg).round(2)
    df["net_points_era"] = (df.net_points * era_pts).round(1)
    df["team_net_points_era"] = (df.team_net_points * era_pts).round(1)
    df["league_epa_per_db"] = df.season.map(league_epa).round(4)
    df["qb_epa_era"] = (df.qb_epa - df.qb_plays * era_epa).round(2)
    df["team_qb_epa_era"] = (df.team_qb_epa - df.team_qb_plays * era_epa).round(2)
    df["partial_game"] = df.dropback_share < PARTIAL_PLAYOFF

    # one display name per player id (nflverse spells some older names "P. Manning" vs "P.Manning")
    df["qb"] = df.qb.str.replace(r"\.\s+", ".", regex=True)
    df["qb"] = df.groupby("qb_id").qb.transform(lambda s: s.mode().iat[0])

    df["score_check"] = df.offensive_points + df.non_offensive_points - df.team_points  # should be 0
    bad = df[df.score_check != 0]
    report["reconciled_team_games"] = int(len(df) - len(bad))
    if len(bad):
        import sys
        print(bad[["season", "season_type", "game_id", "team", "team_points", "offensive_points",
                   "non_offensive_points"]].to_string(), file=sys.stderr)
        sys.exit(f"{len(bad)} team-games don't reconcile to the final score; not writing output")
    df = df.drop(columns=["score_check"])
    return df, ppg, report


def regular_season_qb_shares(pbp: pd.DataFrame, playoff_qbs: pd.DataFrame) -> pd.DataFrame:
    """
    For each playoff QB-season (season, team, qb_id), count his regular-season games by
    share of team dropbacks: >= 50% (used for season form) vs 1-49% (excluded), plus team
    games where he had none.
    """
    reg = pbp[(pbp.season_type == "REG") & (pbp.qb_dropback == 1)].copy()
    reg["qb_id"] = reg.passer_player_id.fillna(reg.rusher_player_id)
    reg = reg[reg.qb_id.notna()]
    n = reg.groupby(["season", "game_id", "posteam", "qb_id"]).size().rename("db").reset_index()
    n["share"] = n.db / n.groupby(["season", "game_id", "posteam"]).db.transform("sum")
    team_games_n = reg.groupby(["season", "posteam"]).game_id.nunique()
    rows = []
    for r in playoff_qbs.itertuples(index=False):
        g = n[(n.season == r.season) & (n.posteam == r.team) & (n.qb_id == r.qb_id)]
        rows.append(dict(season=r.season, team=r.team, qb_id=r.qb_id, qb=r.qb,
                         games_ge50=int((g.share >= PARTIAL_SEASON).sum()),
                         games_lt50=int((g.share < PARTIAL_SEASON).sum()),
                         games_none=int(team_games_n.get((r.season, r.team), 0) - len(g))))
    return pd.DataFrame(rows)
