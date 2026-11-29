"""
Performance projections (spec section 6). QB identity belongs here, by design.

All values are team-level, era-adjusted game totals, the win model's input:
  EPA:         team_qb_epa_era        opponent-adjusted: - team_qb_plays x opp def_epa_pp
  Net points:  team_net_points_era    opponent-adjusted: - opp def_pts_pg

Season form (6.1)    his regular-season games with >= 50% of team dropbacks, opponent-adjusted,
                     shrunk toward the league average by empirical Bayes (normal-normal, method of
                     moments), plus the league playoff shift measured against the SHRUNK form on
                     the first game of each run (set to 0 if p >= 0.05).
Playoff self (6.2)   season form + n / (n + k) x his mean playoff gap (career, non-partial games),
                     k = 8. Gap = playoff game (opponent-adjusted) - season form - shift.
Own games (6.3)      his own non-partial playoff games (team-level, era-adjusted), weighted
                     1/2 ** (|season - S| / 3); fewer than 6 games: too few. Used against opponent
                     Y, a game played against defense X is shifted by (rating_Y - rating_X)
                     (opponent swap), scaled like the opponent shift.
Shared (6.4)         against opponent O: value = projection + opponent shift(O) + residual, where
                     opponent shift = O's def_epa_pp x his typical plays (EPA) or O's def_pts_pg
                     (net points), and residuals are resampled from the league-wide pool of
                     playoff residuals (actual - season form - shift), centred on zero.
"""
import numpy as np
import pandas as pd

from .data import PARTIAL_SEASON

K_CRED = 8
H_HALF = 3.0
MIN_OWN_GAMES = 6
SHIFT_KEEP_P = 0.05
PERF = {"epa": "team_qb_epa_era", "net": "team_net_points_era"}


def _opp_adjust(df, ratings, metric):
    rt = ratings.set_index(["season", "team"])
    idx = df.set_index(["season", "opponent"]).index
    if metric == "epa":
        return df[PERF["epa"]].values - df.team_qb_plays.values * idx.map(rt.def_epa_pp).values
    return df[PERF["net"]].values - idx.map(rt.def_pts_pg).values


def regular_games(tg, ratings):
    reg = tg[(tg.season_type == "REG") & (tg.dropback_share >= PARTIAL_SEASON)].copy()
    for m in PERF:
        reg[f"adj_{m}"] = _opp_adjust(reg, ratings, m)
    return reg


def playoff_games(tg, ratings):
    post = tg[tg.season_type == "POST"].copy()
    rt = ratings.set_index(["season", "team"])
    idx = post.set_index(["season", "opponent"]).index
    for m in PERF:
        post[f"adj_{m}"] = _opp_adjust(post, ratings, m)
    post["opp_off_epa_pg"] = idx.map(rt.off_epa_pg).values
    post["opp_off_pts_pg"] = idx.map(rt.off_pts_pg).values
    post["opp_def_epa_pp"] = idx.map(rt.def_epa_pp).values
    post["opp_def_pts_pg"] = idx.map(rt.def_pts_pg).values
    post["round_num"] = post.game_type.map({"WC": 1, "DIV": 2, "CON": 3, "SB": 4})
    return post


def eb_fit(reg, metric):
    """Normal-normal empirical Bayes: within-QB-season variance, between-QB-season variance."""
    col = f"adj_{metric}"
    g = reg.groupby(["season", "qb_id"])[col].agg(["mean", "var", "size"])
    sw2 = float((g["var"] * (g["size"] - 1)).sum() / (g["size"] - 1).sum())
    ok = g["size"] >= 4
    tau2 = float(g.loc[ok, "mean"].var(ddof=1) - (sw2 / g.loc[ok, "size"]).mean())
    mu = float(reg[col].mean())
    return dict(mu=mu, sigma_within=np.sqrt(sw2), tau=np.sqrt(max(tau2, 0.0)), tau2=tau2, sw2=sw2,
                n_qb_seasons=int(ok.sum()))


def season_form(reg, qb_seasons, eb, metric, weights=None):
    """Shrunk season form for each (season, team, qb_id). weights: optional per-row game weights."""
    col = f"adj_{metric}"
    r = reg.assign(w=1.0 if weights is None else weights)
    rows = []
    grp = {k: g for k, g in r.groupby(["season", "qb_id"])}
    plays_all = float(reg.team_qb_plays.mean())
    db_all = float(reg.team_dropbacks.mean())
    for q in qb_seasons.itertuples(index=False):
        g = grp.get((q.season, q.qb_id))
        if g is None or len(g) == 0:
            n, raw, n_eff, plays, dbs = 0, np.nan, 0.0, plays_all, db_all
        else:
            w = g.w.values
            n, n_eff = len(g), w.sum() ** 2 / (w ** 2).sum()
            raw = float(np.average(g[col].values, weights=w))
            plays, dbs = float(g.team_qb_plays.mean()), float(g.team_dropbacks.mean())
        B = eb["tau2"] / (eb["tau2"] + eb["sw2"] / n_eff) if n_eff > 0 else 0.0
        form = eb["mu"] + B * ((raw if n else eb["mu"]) - eb["mu"])
        rows.append(dict(season=q.season, team=q.team, qb_id=q.qb_id, n_reg=n, form_raw=raw,
                         shrink=B, form=form, typical_plays=plays, typical_dropbacks=dbs))
    return pd.DataFrame(rows)


def first_game_mask(df):
    return ~df.sort_values("round_num").duplicated(["season", "team", "qb_id"]).reindex(df.index)


def playoff_shift(post_np, metric):
    """First game of each run: adj performance - shrunk form. Keep only if p < 0.05."""
    from scipy.stats import t as tdist
    d = post_np[f"adj_{metric}"] - post_np[f"form_{metric}"]
    first = first_game_mask(post_np)
    x = d[first]
    mean, se = float(x.mean()), float(x.std(ddof=1) / np.sqrt(len(x)))
    p = float(2 * (1 - tdist.cdf(abs(mean / se), len(x) - 1)))
    raw = post_np[f"adj_{metric}"] - post_np[f"form_raw_{metric}"]
    return dict(estimate=mean, se=se, p=p, n_runs=int(len(x)), kept=p < SHIFT_KEEP_P,
                used=mean if p < SHIFT_KEEP_P else 0.0, all_games=float(d.mean()),
                vs_unshrunk_first=float(raw[first].mean()), vs_unshrunk_all=float(raw.mean()))


def own_game_weights(seasons, S, past_only=False):
    w = 0.5 ** (np.abs(np.asarray(seasons, float) - S) / H_HALF)
    if past_only:
        w = np.where(np.asarray(seasons) <= S, w, 0.0)
    return w


def build(tg, ratings, playoff):
    """All three projections for every playoff QB-season and both metrics."""
    reg = regular_games(tg, ratings)
    post = playoff_games(tg, ratings)
    qs = playoff.drop_duplicates(["season", "team", "qb_id"])[["season", "team", "qb_id", "qb"]].reset_index(drop=True)
    out = {"eb": {}, "shift": {}, "pool": {}, "qs": qs}
    forms = qs.copy()
    for m in PERF:
        eb = eb_fit(reg, m)
        out["eb"][m] = eb
        f = season_form(reg, qs, eb, m).rename(columns={
            "n_reg": "n_reg", "form_raw": f"form_raw_{m}", "shrink": f"shrink_{m}", "form": f"form_{m}"})
        forms = forms.merge(f[["season", "team", "qb_id", "n_reg", f"form_raw_{m}", f"shrink_{m}", f"form_{m}",
                               "typical_plays", "typical_dropbacks"]],
                            on=["season", "team", "qb_id"], how="left", suffixes=("", "_dup"))
        forms = forms[[c for c in forms.columns if not c.endswith("_dup")]]

    # playoff games joined to the main QB's season form
    post = post.merge(forms.drop(columns=["qb"]), on=["season", "team", "qb_id"], how="left")
    post_np = post[~post.partial_game].copy()
    for m in PERF:
        sh = playoff_shift(post_np, m)
        out["shift"][m] = sh
        post[f"resid_{m}"] = post[f"adj_{m}"] - post[f"form_{m}"] - sh["used"]
        r = post.loc[~post.partial_game, f"resid_{m}"]
        out["pool"][m] = dict(raw=r.values, centred=(r - r.mean()).values, mean=float(r.mean()))
    post_np = post[~post.partial_game]

    # playoff self: career gap over his non-partial playoff games
    gap = post_np.groupby("qb_id").agg(**{f"gap_{m}": (f"resid_{m}", "mean") for m in PERF},
                                       n_playoff=("game_id", "size"))
    forms = forms.join(gap, on="qb_id")
    forms["n_playoff"] = forms.n_playoff.fillna(0).astype(int)
    forms["credibility"] = forms.n_playoff / (forms.n_playoff + K_CRED)
    for m in PERF:
        forms[f"gap_{m}"] = forms[f"gap_{m}"].fillna(0.0)
        forms[f"shift_{m}"] = out["shift"][m]["used"]
        forms[f"season_form_{m}"] = forms[f"form_{m}"] + forms[f"shift_{m}"]
        forms[f"playoff_self_{m}"] = forms[f"season_form_{m}"] + forms.credibility * forms[f"gap_{m}"]

    # own playoff games: pool per QB (whole rows; unadjusted, era-adjusted team values)
    own = {q: g[["season", "game_id", PERF["epa"], PERF["net"], "opp_def_epa_pp", "opp_def_pts_pg"]].reset_index(drop=True)
           for q, g in post_np.groupby("qb_id")}
    rows = []
    for r in forms.itertuples(index=False):
        g = own.get(r.qb_id)
        n = 0 if g is None else len(g)
        if n < MIN_OWN_GAMES:
            rows.append(dict(own_n=n, own_neff=np.nan, own_mean_epa=np.nan, own_mean_net=np.nan, own_too_few=True))
            continue
        w = own_game_weights(g.season.values, r.season)
        rows.append(dict(own_n=n, own_neff=float(w.sum() ** 2 / (w ** 2).sum()),
                         own_mean_epa=float(np.average(g[PERF["epa"]], weights=w)),
                         own_mean_net=float(np.average(g[PERF["net"]], weights=w)), own_too_few=False))
    forms = pd.concat([forms, pd.DataFrame(rows)], axis=1)
    out["forms"] = forms
    out["own_pools"] = own
    out["post"] = post
    out["reg"] = reg
    return out


# ------------------------------------------------------------------ distributions vs an opponent

def opp_shift(metric, typical_plays, opp_def):
    return np.asarray(opp_def, float) * (typical_plays if metric == "epa" else 1.0)


OWN_DEF = {"epa": "opp_def_epa_pp", "net": "opp_def_pts_pg"}


def own_game_values(g, metric, typical_plays, opp_def):
    """Own playoff games re-used against opponent(s) with defensive rating opp_def: opponent swap.
    A game played against defense X, used against Y, is shifted by (rating_Y - rating_X), scaled
    like the opponent shift. Returns [n_opponents, n_games] (or [n_games] for a scalar opp_def)."""
    od = np.asarray(opp_def, float)
    base = g[PERF[metric]].values
    played = g[OWN_DEF[metric]].values
    if od.ndim == 0:
        return base + opp_shift(metric, typical_plays, od - played)
    return base[None, :] + opp_shift(metric, typical_plays, od[:, None] - played[None, :])


def draws_vs_opponent(P, row, metric, kind, opp_def, resid_idx=None):
    """
    Performance draws against opponents with defensive ratings opp_def (array, one per draw).
    kind: 'playoff_self' | 'season_form' use mean + opponent shift + pooled residual (resid_idx);
          'own_games' returns (values[n_draws, n_games], weights[n_games]) for an exact average.
    """
    sh = opp_shift(metric, row.typical_plays, opp_def)
    if kind in ("playoff_self", "season_form"):
        mean = getattr(row, f"{kind}_{metric}")
        pool = P["pool"][metric]["centred"]
        return mean + sh + pool[resid_idx]
    g = P["own_pools"].get(row.qb_id)
    if g is None or row.own_too_few:
        return None
    w = own_game_weights(g.season.values, row.season)
    vals = own_game_values(g, metric, row.typical_plays, np.atleast_1d(opp_def))
    return vals, w / w.sum()


# ------------------------------------------------------------------ P(win) against the average playoff opponent

def average_playoff_opponent(ratings):
    p = ratings[ratings.playoff.astype(bool)]
    return {"off_epa_pg": float(p.off_epa_pg.mean()), "off_pts_pg": float(p.off_pts_pg.mean()),
            "def_epa_pp": float(p.def_epa_pp.mean()), "def_pts_pg": float(p.def_pts_pg.mean())}


def pwin_vs_average(P, model, row, metric, kind, avg):
    """Exact average P(win) at a neutral site against the average playoff opponent."""
    off = avg["off_epa_pg"] if metric == "epa" else avg["off_pts_pg"]
    dfn = avg["def_epa_pp"] if metric == "epa" else avg["def_pts_pg"]
    sh = opp_shift(metric, row.typical_plays, dfn)
    if kind == "own_games":
        g = P["own_pools"].get(row.qb_id)
        if g is None or row.own_too_few:
            return np.nan
        w = own_game_weights(g.season.values, row.season)
        return float(np.average(model.p_win(own_game_values(g, metric, row.typical_plays, dfn), off, 0.0), weights=w))
    mean = getattr(row, f"{kind}_{metric}")
    return float(model.p_win(mean + sh + P["pool"][metric]["centred"], off, 0.0).mean())


def add_pwin(P, models, ratings):
    """Mean P(win) vs the average playoff opponent for each projection (QB's leave-one-out model)."""
    avg = average_playoff_opponent(ratings)
    f = P["forms"]
    for m in PERF:
        for kind in ("season_form", "playoff_self", "own_games"):
            vals = []
            for r in f.itertuples(index=False):
                mod = models[m]["loqo"].get(r.qb_id, models[m]["full"])
                vals.append(pwin_vs_average(P, mod, r, m, kind, avg))
            f[f"pwin_{kind}_{m}"] = vals
    P["avg_opp"] = avg
    return P


def write_season_baselines(forms, site_dir):
    """Export the regular-season inputs and the baseline used by the simulator."""
    cols = ["season", "team", "qb_id", "n_reg"]
    for m in PERF:
        cols += [f"form_raw_{m}", f"shrink_{m}", f"season_form_{m}"]
    forms[cols].to_json(f"{site_dir}/qb_season_baselines.json", orient="records", double_precision=4)


def write_projections(P, data_dir="data", site_dir="site/data"):
    f = P["forms"].copy()
    cols = ["season", "team", "qb_id", "qb", "n_reg", "typical_plays", "typical_dropbacks", "n_playoff", "credibility",
            "own_n", "own_neff", "own_too_few"]
    for m in PERF:
        cols += [f"form_raw_{m}", f"shrink_{m}", f"shift_{m}", f"season_form_{m}", f"gap_{m}", f"playoff_self_{m}",
                 f"own_mean_{m}", f"pwin_season_form_{m}", f"pwin_playoff_self_{m}", f"pwin_own_games_{m}"]
    f = f[cols]
    num = f.select_dtypes("number").columns
    f[num] = f[num].round(4)
    f.to_csv(f"{data_dir}/projections.csv", index=False)
    write_season_baselines(f, site_dir)
    pool = pd.DataFrame({"metric": np.repeat(list(PERF), [len(P["pool"][m]["raw"]) for m in PERF]),
                         "residual": np.concatenate([P["pool"][m]["raw"] for m in PERF]).round(3)})
    pool.to_csv(f"{data_dir}/projection_residuals.csv", index=False)
