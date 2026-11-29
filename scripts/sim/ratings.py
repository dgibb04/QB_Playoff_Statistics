"""
Regular-season team ratings (spec section 3). Playoff games are never used.

Per season, ridge regressions with team-season effects (seasons are fitted separately:
no game crosses seasons, and each season's ratings come out relative to that season's
average, which is the era adjustment for EPA):

  epa      every pass/run play:  epa ~ 1 + home + offense[posteam] + defense[defteam]
  run      non-QB designed runs: epa ~ 1 + home + offense[posteam] + defense[defteam]
           (runs by any player who dropped back for that team in that game are QB plays)
  st       kickoffs, punts, FGs, PATs: epa(posteam) ~ 1 + st[posteam] - st[defteam]
  points   regular-season team-games: team_net_points ~ 1 + home + offense[team] + defense[opp]

home = +1 home, -1 away, 0 neutral. Team effects are penalised (ridge), intercept and
home are not; offense and defense effects are centred to mean zero within each season.
The penalty for each model is chosen by 5-fold cross-validation over games within
season (folds by game, fixed seed), pooled over all seasons.

Signs: offense ratings are above average = better; defense ratings are EPA / points
ALLOWED above average (negative = better defense). st is net EPA per special-teams
play in the team's favour. Per-game versions multiply per-play ratings by that season's
average plays per team-game of that type (st: special-teams plays per game, both teams).
Points ratings are era-adjusted like net_points_era (x mean league PPG / season PPG).
"""
import numpy as np
import pandas as pd
import scipy.sparse as sp

LAMBDA_GRID = {
    "epa": [10, 30, 100, 300, 1000, 3000, 10000, 30000],
    "run": [10, 30, 100, 300, 1000, 3000, 10000, 30000],
    "st": [10, 30, 100, 300, 1000, 3000, 10000, 30000],
    "points": [0.3, 1, 2, 3, 5, 10, 30, 100],
}
N_FOLDS = 5
SEED = 20260101


def _design(df, teams, kind):
    """Sparse design: [intercept, home, team effects...]."""
    n, k = len(df), len(teams)
    ti = {t: i for i, t in enumerate(teams)}
    rows = np.arange(n)
    blocks = [sp.csr_matrix(np.ones((n, 1)))]
    if kind == "st":
        a = sp.csr_matrix((np.ones(n), (rows, df.posteam.map(ti).values)), shape=(n, k))
        b = sp.csr_matrix((np.ones(n), (rows, df.defteam.map(ti).values)), shape=(n, k))
        blocks.append(a - b)
        pen = np.r_[0, np.ones(k)]
    else:
        blocks.append(sp.csr_matrix(df.home.values.astype(float).reshape(-1, 1)))
        blocks.append(sp.csr_matrix((np.ones(n), (rows, df.posteam.map(ti).values)), shape=(n, k)))
        blocks.append(sp.csr_matrix((np.ones(n), (rows, df.defteam.map(ti).values)), shape=(n, k)))
        pen = np.r_[0, 0, np.ones(2 * k)]
    return sp.hstack(blocks).tocsr(), pen


def _solve(X, y, pen, lam):
    A = (X.T @ X).toarray() + lam * np.diag(pen)
    return np.linalg.solve(A, X.T @ y)


def _folds(game_ids, season):
    games = np.array(sorted(set(game_ids)))
    rng = np.random.default_rng(SEED + int(season))
    f = dict(zip(games, rng.permutation(len(games)) % N_FOLDS))
    return game_ids.map(f).values


def _cv(data_by_season, kind, grid):
    """Pooled held-out MSE per lambda; also the intercept(+home)-only baseline."""
    sse = np.zeros(len(grid))
    base = 0.0
    n = 0
    for season, df in data_by_season.items():
        teams = sorted(set(df.posteam) | set(df.defteam))
        X, pen = _design(df, teams, kind)
        y = df.y.values
        fold = _folds(df.game_id, season)
        for k in range(N_FOLDS):
            tr, te = fold != k, fold == k
            Xtr, ytr = X[tr], y[tr]
            G, g = (Xtr.T @ Xtr).toarray(), Xtr.T @ ytr
            for j, lam in enumerate(grid):
                b = np.linalg.solve(G + lam * np.diag(pen), g)
                sse[j] += float(((y[te] - X[te] @ b) ** 2).sum())
            fixed = pen == 0
            b0 = np.linalg.lstsq(Xtr[:, fixed].toarray(), ytr, rcond=None)[0]
            base += float(((y[te] - X[te][:, fixed] @ b0) ** 2).sum())
        n += len(df)
    return pd.DataFrame({"lambda": grid, "cv_mse": sse / n}), base / n


def _fit_season(df, kind, lam):
    teams = sorted(set(df.posteam) | set(df.defteam))
    X, pen = _design(df, teams, kind)
    b = _solve(X, df.y.values, pen, lam)
    k = len(teams)
    if kind == "st":
        st = b[1:1 + k]
        return pd.DataFrame({"team": teams, "st": st - st.mean()}), {"intercept": b[0]}
    off, dfn = b[2:2 + k], b[2 + k:2 + 2 * k]
    return (pd.DataFrame({"team": teams, "off": off - off.mean(), "def": dfn - dfn.mean()}),
            {"intercept": b[0] + off.mean() + dfn.mean(), "home": b[1]})


def model_inputs(pbp, tg):
    """Per-season regression inputs for each rating model (regular season only)."""
    reg = pbp[pbp.season_type == "REG"]
    site = reg.game_id.map(tg.drop_duplicates("game_id").set_index("game_id").site)
    # neutral games: site is neutral for both teams; otherwise home/away from posteam
    reg = reg.assign(home=np.where(site == "neutral", 0, np.where(reg.posteam == reg.home_team, 1, -1)))

    scrim = reg[reg.play_type.isin(["pass", "run"]) & reg.epa.notna() & reg.posteam.notna()]
    # QBs for each team-game: anyone who dropped back
    db = scrim[scrim.qb_dropback == 1]
    qbs = set(zip(db.game_id, db.posteam, db.passer_player_id.fillna(db.rusher_player_id)))
    runs = scrim[(scrim.play_type == "run") & (scrim.qb_dropback != 1)]
    is_qb_run = [(g, t, r) in qbs for g, t, r in zip(runs.game_id, runs.posteam, runs.rusher_player_id)]
    runs = runs[~np.array(is_qb_run, dtype=bool)]
    st = reg[reg.play_type.isin(["kickoff", "punt", "field_goal", "extra_point"])
             & reg.epa.notna() & reg.posteam.notna() & reg.defteam.notna()]

    rtg = tg[tg.season_type == "REG"]
    pts = pd.DataFrame({"season": rtg.season, "game_id": rtg.game_id, "posteam": rtg.team,
                        "defteam": rtg.opponent, "y": rtg.team_net_points.astype(float),
                        "home": np.where(rtg.site == "neutral", 0, np.where(rtg.site == "home", 1, -1))})

    def by_season(d, y="epa"):
        d = d.assign(y=d[y].astype(float)) if y != "y" else d
        return {s: g[["game_id", "posteam", "defteam", "home", "y"]].reset_index(drop=True)
                for s, g in d.groupby("season")}

    return {"epa": by_season(scrim), "run": by_season(runs), "st": by_season(st),
            "points": by_season(pts, "y")}


def build_ratings(pbp, tg, ppg, log=None):
    """Return (team_ratings DataFrame, meta dict with CV tables and fitted constants)."""
    inputs = model_inputs(pbp, tg)
    meta = {"n_folds": N_FOLDS, "cv_seed": SEED, "models": {}}
    fits = {}
    for kind, data in inputs.items():
        cv, base = _cv(data, kind, LAMBDA_GRID[kind])
        best = cv.loc[cv.cv_mse.idxmin()]
        lam = float(best["lambda"])
        if log:
            log(f"  {kind}: lambda = {lam:g} (CV MSE {best.cv_mse:.4f} vs baseline {base:.4f})")
        per = []
        consts = []
        for season, df in data.items():
            r, c = _fit_season(df, kind, lam)
            per.append(r.assign(season=season))
            consts.append(dict(season=season, n=len(df), n_games_team=df.groupby("posteam").game_id.nunique().mean(), **c))
        fits[kind] = (pd.concat(per), pd.DataFrame(consts))
        meta["models"][kind] = {
            "lambda": lam, "at_grid_edge": bool(lam in (LAMBDA_GRID[kind][0], LAMBDA_GRID[kind][-1])),
            "cv": cv.to_dict("records"), "cv_baseline_mse": base,
            "n_obs": int(sum(len(d) for d in data.values())),
            "home_mean": float(pd.DataFrame(consts)["home"].mean()) if kind != "st" else None,
        }

    sc_all = pd.concat(inputs["epa"].values())
    meta["raw_epa_home"] = float(sc_all[sc_all.home == 1].y.mean())
    meta["raw_epa_away"] = float(sc_all[sc_all.home == -1].y.mean())

    # plays per team-game (per season) to turn per-play ratings into per-game
    def per_team_game(kind):
        return {s: len(d) / (2 * d.game_id.nunique()) for s, d in inputs[kind].items()}
    st_per_game = {s: len(d) / d.game_id.nunique() for s, d in inputs["st"].items()}
    off_pg, run_pg = per_team_game("epa"), per_team_game("run")

    e, _ = fits["epa"]
    r, _ = fits["run"]
    s, _ = fits["st"]
    p, _ = fits["points"]
    out = (e.rename(columns={"off": "off_epa_pp", "def": "def_epa_pp"})
           .merge(r.rename(columns={"off": "run_epa_pp", "def": "run_def_epa_pp"}), on=["season", "team"], how="outer")
           .merge(s.rename(columns={"st": "st_epa_pp"}), on=["season", "team"], how="outer")
           .merge(p.rename(columns={"off": "off_pts_pg", "def": "def_pts_pg"}), on=["season", "team"], how="outer"))
    out["off_epa_pg"] = out.off_epa_pp * out.season.map(off_pg)
    out["def_epa_pg"] = out.def_epa_pp * out.season.map(off_pg)
    out["run_epa_pg"] = out.run_epa_pp * out.season.map(run_pg)
    out["st_epa_pg"] = out.st_epa_pp * out.season.map(st_per_game)
    era = out.season.map(ppg.mean() / ppg)
    out["off_pts_pg"] = out.off_pts_pg * era
    out["def_pts_pg"] = out.def_pts_pg * era

    # raw (not opponent-adjusted) comparisons, relative to the season average
    sc = pd.concat([d.assign(season=k) for k, d in inputs["epa"].items()])
    raw_off = sc.groupby(["season", "posteam"]).y.mean()
    raw_def = sc.groupby(["season", "defteam"]).y.mean()
    lg = sc.groupby("season").y.mean()
    out["raw_off_epa_pp"] = out.set_index(["season", "team"]).index.map(raw_off).values - out.season.map(lg)
    out["raw_def_epa_pp"] = out.set_index(["season", "team"]).index.map(raw_def).values - out.season.map(lg)
    rtg = tg[tg.season_type == "REG"]
    pf = rtg.groupby(["season", "team"]).team_net_points.mean()
    pa = rtg.groupby(["season", "opponent"]).team_net_points.mean()
    lp = rtg.groupby("season").team_net_points.mean()
    out["raw_off_pts_pg"] = (out.set_index(["season", "team"]).index.map(pf).values - out.season.map(lp)) * era
    out["raw_def_pts_pg"] = (out.set_index(["season", "team"]).index.map(pa).values - out.season.map(lp)) * era
    out["games"] = out.set_index(["season", "team"]).index.map(rtg.groupby(["season", "team"]).size()).values

    meta["plays_per_team_game"] = {k: {str(s): round(v, 2) for s, v in d.items()}
                                   for k, d in (("epa", off_pg), ("run", run_pg), ("st_per_game", st_per_game))}
    cols = ["season", "team", "games",
            "off_epa_pp", "def_epa_pp", "run_epa_pp", "run_def_epa_pp", "st_epa_pp",
            "off_epa_pg", "def_epa_pg", "run_epa_pg", "st_epa_pg",
            "off_pts_pg", "def_pts_pg",
            "raw_off_epa_pp", "raw_def_epa_pp", "raw_off_pts_pg", "raw_def_pts_pg"]
    out = out[cols].sort_values(["season", "team"]).reset_index(drop=True)
    for c in cols[3:]:
        out[c] = out[c].round(5 if c.endswith("_pp") else 3)
    return out, meta
