"""
Regular season -> playoff change in QB performance, and the league-wide playoff shift.

For every playoff QB-season: his regular-season form (games with >= 50% of team
dropbacks) vs each of his playoff games, same season, optionally opponent-adjusted
with the opponent's regular-season defensive rating.

  EPA:         per dropback (and per QB play): qb_epa - qb_plays x opp def_epa_pp
  Net points:  per game: net_points_era - opp def_pts_pg (era-adjusted points allowed)

The league-wide playoff shift used by the projections (spec section 6) is estimated from
the FIRST playoff game of each run only, opponent-adjusted, partial games excluded:
how long a run lasts depends on how the QB played, so averaging over all games (or over
QB-seasons) mixes the shift with elimination. The all-games figure is reported alongside.
"""
import numpy as np
import pandas as pd

from .data import PARTIAL_SEASON


def drop_table(tg, po, ratings, adjusted=True, exclude_partial=True):
    """One row per playoff game with his same-season regular-season form and the differences."""
    rt = ratings.set_index(["season", "team"])
    reg = tg[(tg.season_type == "REG") & (tg.dropback_share >= PARTIAL_SEASON)].copy()
    post = po.copy()
    if exclude_partial:
        post = post[~post.partial_game]
    for df in (reg, post):
        idx = df.set_index(["season", "opponent"]).index
        opp_epa = idx.map(rt.def_epa_pp).values if adjusted else 0.0
        opp_pts = idx.map(rt.def_pts_pg).values if adjusted else 0.0
        df["adj_epa"] = df.qb_epa - df.qb_plays * opp_epa
        df["adj_net"] = df.net_points_era - opp_pts
    r = reg.groupby(["season", "qb_id"]).agg(e=("adj_epa", "sum"), n=("qb_plays", "sum"),
                                              db=("dropbacks", "sum"), net=("adj_net", "mean"))
    r["reg_per_play"], r["reg_per_db"], r["reg_net"] = r.e / r.n, r.e / r.db, r.net
    post["per_play"], post["per_db"] = post.adj_epa / post.qb_plays, post.adj_epa / post.dropbacks
    post = post.join(r[["reg_per_play", "reg_per_db", "reg_net"]], on=["season", "qb_id"], how="inner")
    post["d_play"] = post.per_play - post.reg_per_play
    post["d_db"] = post.per_db - post.reg_per_db
    post["d_net"] = post.adj_net - post.reg_net
    post["first_game"] = ~post.sort_values("round_num").duplicated(["season", "qb_id"]).reindex(post.index)
    return post


def summarise(t, col):
    """Game-weighted, unweighted (QB-season) and first-game means with standard errors."""
    g = t[col]
    qs = t.groupby(["season", "qb_id"])[col].mean()
    f = t[t.first_game][col]
    se = lambda x: x.std(ddof=1) / np.sqrt(len(x))  # noqa: E731
    return dict(game_w=g.mean(), game_se=se(g), unw=qs.mean(), unw_se=se(qs),
                first=f.mean(), first_se=se(f), later=t[~t.first_game][col].mean(),
                n_games=len(g), n_qs=len(qs))


def run_length_breakdown(t, col):
    runs = t.groupby(["season", "qb_id"])[col].agg(["mean", "size"])
    return runs.groupby("size")["mean"].agg(["mean", "size"])


def playoff_shift(tg, po, ratings):
    """League-wide playoff shift (chosen = first game of each run) per metric."""
    t = drop_table(tg, po, ratings, adjusted=True, exclude_partial=True)
    e, n = summarise(t, "d_db"), summarise(t, "d_net")
    return {
        "epa_per_dropback": {"chosen": e["first"], "se": e["first_se"], "all_games": e["game_w"]},
        "net_points_per_game": {"chosen": n["first"], "se": n["first_se"], "all_games": n["game_w"]},
        "basis": "first playoff game of each run, opponent-adjusted, partial games excluded",
        "n_runs": int(t.first_game.sum()),
    }
