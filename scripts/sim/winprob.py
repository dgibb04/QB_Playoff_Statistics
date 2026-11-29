"""
Win-probability model (spec section 4).

Engine: margin model. OLS of final point margin on
    performance (era-adjusted game total: team QB EPA, or team net points)
    + opponent offensive rating + site (+1 home, -1 away, 0 neutral)
    + own-team controls: defense, special teams, and (EPA version only) run game
    [+ playoff indicator, round, spline in performance: kept only if the data supports them]
P(win) = Phi(predicted margin / residual SD). Cross-check: logistic regression on W/L
(ties = 0.5) with the same inputs.

Never inputs: QB identity, opponent defense (its effect flows through the QB's
performance), and round unless the round test keeps it.

At prediction time the own-team controls are set to the AVERAGE PLAYOFF TEAM (mean of
playoff team-seasons' regular-season ratings), so outputs isolate the QB's play from his
defense, special teams and (EPA) run game.

Training data: every regular-season and playoff team-game 1999 -> latest. Team ratings
come from regular-season play only (data/team_ratings.csv). Leave-one-QB-out (LOQO)
fits drop every game in which that QB was his team's main QB (both teams' rows).

Term-selection rule (applied identically to the playoff indicator, round and spline):
keep a term only if its cluster-robust Wald test (clusters = games) has p < 0.05 AND it
does not worsen the leave-one-season-out playoff Brier score.
"""
import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy.stats import norm

KEEP_P = 0.05

METRICS = {
    "epa": dict(label="QB EPA", perf="team_qb_epa_era", opp_off="opp_off_epa_pg",
                controls=["own_def_epa_pg", "own_st_epa_pg", "own_run_epa_pg"],
                bucket_col="qb_epa_era", edges=[-10, -5, 0, 5, 10, 15, 20],
                bucket_labels=["below −10", "−10 to −5", "−5 to 0", "0 to +5", "+5 to +10",
                               "+10 to +15", "+15 to +20", "+20 or more"]),
    "net": dict(label="Net points", perf="team_net_points_era", opp_off="opp_off_pts_pg",
                controls=["own_def_pts_pg", "own_st_epa_pg"],
                bucket_col="net_points_era", edges=[6, 11, 16, 21, 26, 31, 36],
                bucket_labels=["5 or fewer", "6–10", "11–15", "16–20", "21–25", "26–30", "31–35", "36+"]),
}
ROUND_TERMS = ["round_DIV", "round_CON", "round_SB"]


# ------------------------------------------------------------------ data

def training_frame(tg: pd.DataFrame, ratings: pd.DataFrame) -> pd.DataFrame:
    """Team-games joined to own and opponent regular-season ratings."""
    rt = ratings.set_index(["season", "team"])
    df = tg.copy()
    own = df.set_index(["season", "team"]).index
    opp = df.set_index(["season", "opponent"]).index
    for c in ["def_epa_pg", "st_epa_pg", "run_epa_pg", "def_pts_pg"]:
        df["own_" + c] = own.map(rt[c]).values
    for c in ["off_epa_pg", "off_pts_pg", "def_epa_pp", "def_pts_pg"]:
        df["opp_" + c] = opp.map(rt[c]).values
    df["site_code"] = df.site.map({"home": 1, "away": -1, "neutral": 0})
    df["playoff"] = (df.season_type == "POST").astype(float)
    df["y"] = df.result.map({"W": 1.0, "L": 0.0, "T": 0.5})
    for r in ["DIV", "CON", "SB"]:
        df["round_" + r] = (df.game_type == r).astype(float)
    if df[["own_def_epa_pg", "opp_off_epa_pg", "own_def_pts_pg", "opp_off_pts_pg"]].isna().any().any():
        raise ValueError("team-games without ratings")
    return df.reset_index(drop=True)


def control_baselines(ratings: pd.DataFrame) -> dict:
    """Average playoff team and league average (0 by construction) for each control."""
    p = ratings[ratings.playoff.astype(bool)]
    cols = {"own_def_epa_pg": "def_epa_pg", "own_st_epa_pg": "st_epa_pg", "own_run_epa_pg": "run_epa_pg",
            "own_def_pts_pg": "def_pts_pg", "opp_off_epa_pg": "off_epa_pg", "opp_off_pts_pg": "off_pts_pg"}
    return {"playoff_avg": {k: float(p[v].mean()) for k, v in cols.items()},
            "league_avg": {k: float(ratings[v].mean()) for k, v in cols.items()}}


# ------------------------------------------------------------------ design

def rcs_basis(x, knots):
    """Restricted (natural) cubic spline nonlinear terms (Harrell), scaled."""
    x = np.asarray(x, float)
    t = np.asarray(knots, float)
    k = len(t)
    scale = (t[-1] - t[0]) ** 2
    pos = lambda v: np.maximum(v, 0) ** 3  # noqa: E731
    cols = []
    for j in range(k - 2):
        cols.append((pos(x - t[j]) - pos(x - t[k - 2]) * (t[k - 1] - t[j]) / (t[k - 1] - t[k - 2])
                     + pos(x - t[k - 1]) * (t[k - 2] - t[j]) / (t[k - 1] - t[k - 2])) / scale)
    return np.column_stack(cols)


class Spec:
    """Which optional terms a model includes."""

    def __init__(self, metric, controls=True, playoff=False, round_=False, spline=False, knots=None):
        self.metric, self.controls, self.playoff, self.round, self.spline = metric, controls, playoff, round_, spline
        self.knots = knots

    def with_(self, **kw):
        d = dict(metric=self.metric, controls=self.controls, playoff=self.playoff, round_=self.round,
                 spline=self.spline, knots=self.knots)
        d.update(kw)
        return Spec(**d)

    def describe(self):
        parts = ["performance", "opponent offense", "site"]
        if self.controls:
            parts.append("own controls")
        if self.playoff:
            parts.append("playoff indicator (+ × performance)")
        if self.round:
            parts.append("round")
        if self.spline:
            parts.append("spline in performance")
        return " + ".join(parts)


def design(df, spec: Spec, override=None):
    """Design matrix (DataFrame). override: {column: value} applied before building (e.g. controls)."""
    m = METRICS[spec.metric]
    d = df if not override else df.assign(**override)
    X = pd.DataFrame({"const": 1.0, "perf": d[m["perf"]].values, "opp_off": d[m["opp_off"]].values,
                      "site": d.site_code.values}, index=d.index)
    if spec.spline:
        B = rcs_basis(d[m["perf"]].values, spec.knots)
        for j in range(B.shape[1]):
            X[f"perf_nl{j + 1}"] = B[:, j]
    if spec.controls:
        for c in m["controls"]:
            X[c] = d[c].values
    if spec.playoff:
        X["playoff"] = d.playoff.values
        X["playoff_x_perf"] = d.playoff.values * d[m["perf"]].values
    if spec.round:
        for c in ROUND_TERMS:
            X[c] = d[c].values
    return X


# ------------------------------------------------------------------ fitting

class MarginModel:
    """OLS margin model. sigma: residual SD of all training games. sigma_playoff (if set) replaces it
    for playoff rows (spec section 4: playoff-specific spread; coefficients unchanged)."""

    def __init__(self, spec, sigma_playoff=None):
        self.spec = spec
        self.sigma_playoff = sigma_playoff

    def fit(self, df):
        X = design(df, self.spec)
        y = df.margin.values.astype(float)
        self.beta, *_ = np.linalg.lstsq(X.values, y, rcond=None)
        resid = y - X.values @ self.beta
        self.sigma = float(np.sqrt((resid ** 2).sum() / (len(y) - X.shape[1])))
        self.columns = list(X.columns)
        return self

    def margin(self, df, override=None):
        return design(df, self.spec, override).values @ self.beta

    def sigmas(self, df):
        if self.sigma_playoff is None or "playoff" not in df:
            return np.full(len(df), self.sigma)
        return np.where(np.asarray(df["playoff"]) == 1, self.sigma_playoff, self.sigma)

    def predict(self, df, override=None):
        return norm.cdf(self.margin(df, override) / self.sigmas(df))

    def coef(self):
        return dict(zip(self.columns, self.beta))


class LogitModel:
    """Logistic cross-check. scale_playoff (if set) multiplies the log-odds of playoff rows: the
    logistic's equivalent of sigma_playoff, so the engines are compared as actually used."""

    def __init__(self, spec, scale_playoff=None):
        self.spec = spec
        self.scale_playoff = scale_playoff

    def fit(self, df):
        X = design(df, self.spec)
        self.res = sm.GLM(df.y.values, X.values, family=sm.families.Binomial()).fit()
        self.columns = list(X.columns)
        return self

    def log_odds(self, df, override=None):
        return design(df, self.spec, override).values @ self.res.params

    def predict(self, df, override=None):
        eta = self.log_odds(df, override)
        if self.scale_playoff is not None and "playoff" in df:
            eta = np.where(np.asarray(df["playoff"]) == 1, eta * self.scale_playoff, eta)
        return 1 / (1 + np.exp(-eta))

    def coef(self):
        return dict(zip(self.columns, self.res.params))


def wald_test(df, spec, terms):
    """Cluster-robust (by game) Wald test that `terms` are jointly zero in the margin OLS."""
    X = design(df, spec)
    groups = pd.factorize(df.game_id)[0]
    res = sm.OLS(df.margin.values.astype(float), X).fit(cov_type="cluster", cov_kwds={"groups": groups})
    idx = [X.columns.get_loc(t) for t in terms]
    R = np.zeros((len(idx), X.shape[1]))
    for i, j in enumerate(idx):
        R[i, j] = 1
    w = res.wald_test(R, scalar=True)
    return dict(p=float(w.pvalue), stat=float(w.statistic),
                coefs={t: (float(res.params[t]), float(res.bse[t]), float(res.pvalues[t])) for t in terms})


def override_controls(spec, baseline):
    """Own-team controls set to a baseline (dict of column -> value)."""
    return {c: baseline[c] for c in METRICS[spec.metric]["controls"]} if spec.controls else None


# ------------------------------------------------------------------ validation helpers

def loso_predict(df, spec, engine="margin", own="avg", baseline=None, train_mask=None, sigma_playoff=None,
                 scale_playoff=None):
    """Leave-one-season-out P(win) for playoff rows. own='avg' sets controls to the playoff average.
    sigma_playoff: {season: playoff sigma estimated without that season} (margin engine only)."""
    post = df[df.playoff == 1]
    out = pd.Series(np.nan, index=post.index)
    train_mask = np.ones(len(df), bool) if train_mask is None else train_mask
    for s in sorted(post.season.unique()):
        tr = df[(df.season != s) & train_mask]
        model = (MarginModel if engine == "margin" else LogitModel)(spec).fit(tr)
        if engine == "margin" and sigma_playoff is not None:
            model.sigma_playoff = sigma_playoff[s]
        if engine == "logit" and scale_playoff is not None:
            model.scale_playoff = scale_playoff[s]
        te = post[post.season == s]
        ov = override_controls(spec, baseline) if own == "avg" else None
        out.loc[te.index] = model.predict(te, ov)
    return out


def bucket_index(values, edges):
    return np.searchsorted(np.asarray(edges, float), np.asarray(values, float), side="right")


def loso_buckets(post, col, edges):
    """Field win % by bucket from the other seasons' playoff games."""
    b = bucket_index(post[col].values, edges)
    out = np.empty(len(post))
    for s in post.season.unique():
        tr = (post.season != s).values
        rates = pd.Series(post.y.values[tr]).groupby(b[tr]).mean()
        te = (post.season == s).values
        out[te] = pd.Series(b[te]).map(rates).fillna(post.y.values[tr].mean()).values
    return pd.Series(out, index=post.index)


def brier(p, y):
    return float(np.mean((np.asarray(p) - np.asarray(y)) ** 2))


def calibration(p, y, bands=10):
    edges = np.linspace(0, 1, bands + 1)
    b = np.clip(np.digitize(p, edges[1:-1]), 0, bands - 1)
    rows = []
    for k in range(bands):
        m = b == k
        if m.sum() == 0:
            continue
        pk, yk = np.asarray(p)[m], np.asarray(y)[m]
        sd = np.sqrt((pk * (1 - pk)).sum())
        rows.append(dict(band=f"{edges[k]:.1f}–{edges[k + 1]:.1f}", games=int(m.sum()),
                         predicted=pk.mean(), actual=yk.mean(), exp_wins=pk.sum(), wins=yk.sum(),
                         z=(yk.sum() - pk.sum()) / sd if sd > 0 else np.nan))
    t = pd.DataFrame(rows)
    # Hosmer-Lemeshow style statistic over the bands
    hl = float(((t.wins - t.exp_wins) ** 2 / (t.exp_wins * (1 - t.predicted))).sum())
    return t, hl


# ------------------------------------------------------------------ the model build

def select_terms(df, metric, baseline, knots, log=None):
    """Sequential term tests: playoff indicator, then round, then spline."""
    spec = Spec(metric, knots=knots)
    post = df[df.playoff == 1]
    steps = [dict(step="base", spec=spec.describe(), brier=brier(loso_predict(df, spec, baseline=baseline), post.y),
                  p=None, kept=True)]
    for name, terms, kw in [("playoff indicator", ["playoff", "playoff_x_perf"], dict(playoff=True)),
                            ("round", ROUND_TERMS, dict(round_=True)),
                            ("spline", ["perf_nl1", "perf_nl2"], dict(spline=True))]:
        cand = spec.with_(**kw)
        w = wald_test(df, cand, terms)
        b = brier(loso_predict(df, cand, baseline=baseline), post.y)
        cur_brier = brier(loso_predict(df, spec, baseline=baseline), post.y)
        keep = (w["p"] < KEEP_P) and (b <= cur_brier)
        steps.append(dict(step=name, spec=cand.describe(), brier=b, brier_without=cur_brier, p=w["p"],
                          coefs=w["coefs"], kept=keep))
        if log:
            log(f"  {metric}: {name}: p = {w['p']:.3g}, LOSO Brier {b:.4f} vs {cur_brier:.4f} -> {'keep' if keep else 'drop'}")
        if keep:
            spec = cand
    return spec, steps


def loqo_fits(df, spec, playoff_qbs):
    """Margin model refitted without each QB's games (every game where he was main QB)."""
    fits = {}
    for qb_id in playoff_qbs:
        games = set(df.loc[df.qb_id == qb_id, "game_id"])
        fits[qb_id] = MarginModel(spec).fit(df[~df.game_id.isin(games)])
    return fits


# ------------------------------------------------------------------ playoff-specific sigma

def loso_residuals(df, spec):
    """Held-out (leave-one-season-out) predicted margins for every row, own team actual,
    plus the fitted all-games sigma of each season's model."""
    mu = np.empty(len(df))
    sig = {}
    for s in sorted(df.season.unique()):
        te = (df.season == s).values
        mod = MarginModel(spec).fit(df[~te])
        mu[te] = mod.margin(df[te])
        sig[s] = mod.sigma
    return pd.DataFrame({"season": df.season.values, "game_id": df.game_id.values, "qb_id": df.qb_id.values,
                         "playoff": df.playoff.values, "y": df.y.values, "margin": df.margin.values.astype(float),
                         "mu": mu, "resid": df.margin.values - mu}, index=df.index), sig


def rms(x):
    x = np.asarray(x, float)
    return float(np.sqrt(np.mean(x ** 2)))


def sigma_from_outcomes(mu, y):
    """One-parameter maximum-likelihood sigma: P(win) = Phi(mu / sigma) against actual results."""
    from scipy.optimize import minimize_scalar
    mu, y = np.asarray(mu, float), np.asarray(y, float)

    def nll(log_s):
        p = np.clip(norm.cdf(mu / np.exp(log_s)), 1e-12, 1 - 1e-12)
        return -np.sum(y * np.log(p) + (1 - y) * np.log(1 - p))
    r = minimize_scalar(nll, bounds=(np.log(3), np.log(40)), method="bounded")
    return float(np.exp(r.x))


def variance_test(res):
    """Squared held-out residuals on a playoff indicator, standard errors clustered by game."""
    X = sm.add_constant(res.playoff.values.astype(float))
    groups = pd.factorize(res.game_id)[0]
    fit = sm.OLS(res.resid.values ** 2, X).fit(cov_type="cluster", cov_kwds={"groups": groups})
    return dict(coef=float(fit.params[1]), se=float(fit.bse[1]), p=float(fit.pvalues[1]),
                mean_sq_regular=float(fit.params[0]))


def calibration_slope(p, y, groups):
    """Logistic regression of actual results on predicted log-odds; slope with 95% CI (clustered by game)."""
    p = np.clip(np.asarray(p, float), 1e-6, 1 - 1e-6)
    X = sm.add_constant(np.log(p / (1 - p)))
    fit = sm.GLM(np.asarray(y, float), X, family=sm.families.Binomial()).fit(
        cov_type="cluster", cov_kwds={"groups": pd.factorize(pd.Series(groups))[0]})
    lo, hi = fit.conf_int()[1]
    return dict(slope=float(fit.params[1]), lo=float(lo), hi=float(hi), intercept=float(fit.params[0]))


def playoff_sigma_analysis(df, spec, baseline):
    """Spec section 4: estimate sigma_playoff two ways, test it, and decide keep / drop."""
    res, sig_fit = loso_residuals(df, spec)
    po = res[res.playoff == 1]
    reg = res[res.playoff == 0]
    a = rms(po.resid)
    b = sigma_from_outcomes(po.mu, po.y)
    # held out by season: each season's sigma_playoff from the other seasons' playoff residuals
    a_by = {s: rms(po.resid[po.season != s]) for s in po.season.unique()}
    b_by = {s: sigma_from_outcomes(po.mu[po.season != s], po.y[po.season != s]) for s in po.season.unique()}
    vt = variance_test(res)
    post = df[df.playoff == 1]
    before = loso_predict(df, spec, "margin", own="avg", baseline=baseline)
    after = loso_predict(df, spec, "margin", own="avg", baseline=baseline, sigma_playoff=a_by)
    br_before, br_after = brier(before, post.y), brier(after, post.y)
    kept = (vt["p"] < KEEP_P) and (br_after <= br_before)
    return dict(sigma_a=a, sigma_b=b, rel_diff=abs(b - a) / a, agree=abs(b - a) / a <= 0.10,
                sigma_all_games=float(np.mean(list(sig_fit.values()))), regular_rms=rms(reg.resid),
                a_by_season={int(k): v for k, v in a_by.items()}, b_by_season={int(k): v for k, v in b_by.items()},
                variance_test=vt, brier_before=br_before, brier_after=br_after, kept=bool(kept),
                p_before=before, p_after=after, residuals=po)


def scale_from_outcomes(eta, y):
    """One-parameter maximum-likelihood scale c on log-odds: P(win) = expit(c * eta)."""
    from scipy.optimize import minimize_scalar
    eta, y = np.asarray(eta, float), np.asarray(y, float)

    def nll(c):
        p = np.clip(1 / (1 + np.exp(-c * eta)), 1e-12, 1 - 1e-12)
        return -np.sum(y * np.log(p) + (1 - y) * np.log(1 - p))
    return float(minimize_scalar(nll, bounds=(0.2, 3.0), method="bounded").x)


def logit_playoff_scale(df, spec):
    """Held-out (leave-one-season-out) logistic log-odds for playoff rows, own team actual, and the
    playoff scale factor fitted on outcomes: pooled, and for each season without that season."""
    post = df[df.playoff == 1]
    eta = pd.Series(np.nan, index=post.index)
    for s in sorted(post.season.unique()):
        mod = LogitModel(spec).fit(df[df.season != s])
        te = post[post.season == s]
        eta.loc[te.index] = mod.log_odds(te)
    by = {s: scale_from_outcomes(eta[post.season != s], post.y[post.season != s]) for s in post.season.unique()}
    return dict(scale=scale_from_outcomes(eta, post.y), by_season={int(k): v for k, v in by.items()})


def summarise_predictions(p, post):
    """Calibration table, HL, calibration slope, Brier and expected wins for one prediction set."""
    cal, hl = calibration(p.values, post.y.values)
    sd = float(np.sqrt((p * (1 - p)).sum()))
    return dict(calibration=cal, hl=hl, slope=calibration_slope(p.values, post.y.values, post.game_id.values),
                brier=brier(p, post.y), expected=float(p.sum()), actual=float(post.y.sum()), sd=sd)


# ------------------------------------------------------------------ phase 2 driver

def _quick_test_style(post, col, def_col):
    """Playoff-only models as in the spec's quick tests: performance + own defense (LOSO Brier)."""
    out = {}
    x, y, s = post[col].values.astype(float), post.y.values, post.season.values
    dv = post[def_col].values.astype(float)
    knots = np.percentile(x, [5, 35, 65, 95])
    preds = {k: np.empty(len(post)) for k in ["logistic", "logistic + spline", "probit", "margin"]}
    for season in np.unique(s):
        tr, te = s != season, s == season
        X1 = sm.add_constant(np.column_stack([x[tr], dv[tr]]))
        T1 = sm.add_constant(np.column_stack([x[te], dv[te]]), has_constant="add")
        preds["logistic"][te] = sm.GLM(y[tr], X1, family=sm.families.Binomial()).fit().predict(T1)
        Xs = np.column_stack([X1, rcs_basis(x[tr], knots)]); Ts = np.column_stack([T1, rcs_basis(x[te], knots)])
        preds["logistic + spline"][te] = sm.GLM(y[tr], Xs, family=sm.families.Binomial()).fit().predict(Ts)
        probit = sm.families.Binomial(link=sm.families.links.Probit())
        preds["probit"][te] = sm.GLM(y[tr], X1, family=probit).fit().predict(T1)
        mres = sm.OLS(post.margin.values[tr].astype(float), X1).fit()
        preds["margin"][te] = norm.cdf(mres.predict(T1) / np.sqrt(mres.scale))
    for k, p in preds.items():
        out[k] = brier(p, y)
    alone = np.empty(len(post))
    for season in np.unique(s):
        tr, te = s != season, s == season
        alone[te] = sm.GLM(y[tr], sm.add_constant(x[tr]), family=sm.families.Binomial()).fit().predict(
            sm.add_constant(x[te], has_constant="add"))
    out["logistic, performance only"] = brier(alone, y)
    return out


def run_phase2(tg, ratings, playoff, log=None):
    df = training_frame(tg, ratings)
    base = control_baselines(ratings)
    post = df[df.playoff == 1].copy()
    # dashboard (main-QB) values for the bucket baseline
    dash = playoff.set_index(["game_id", "team"])
    post["qb_epa_era"] = post.set_index(["game_id", "team"]).index.map(dash.qb_epa_era).values
    post["net_points_era_main"] = post.set_index(["game_id", "team"]).index.map(dash.net_points_era).values
    playoff_qbs = sorted(playoff.qb_id.unique())
    names = playoff.drop_duplicates("qb_id").set_index("qb_id").qb
    results, coef_rows, pred_frames = {}, [], []

    for metric, m in METRICS.items():
        if log:
            log(f"win model: {metric}")
        knots = list(np.percentile(df[m["perf"]], [5, 35, 65, 95]))
        spec, steps = select_terms(df, metric, base["playoff_avg"], knots, log)
        spec.knots = knots
        R = dict(spec=spec, steps=steps, knots=knots)

        # playoff-specific sigma (coefficients unchanged)
        SP = playoff_sigma_analysis(df, spec, base["playoff_avg"])
        R["sigma_playoff"] = SP
        sp_by = SP["a_by_season"] if SP["kept"] else None
        sp_full = SP["sigma_a"] if SP["kept"] else None
        if log:
            log(f"  {metric}: sigma_playoff (a) {SP['sigma_a']:.2f}, (b) {SP['sigma_b']:.2f}, variance p = "
                f"{SP['variance_test']['p']:.3g}, Brier {SP['brier_before']:.4f} -> {SP['brier_after']:.4f}: "
                f"{'keep' if SP['kept'] else 'drop'}")
        post_m = post.copy()
        R["before"] = summarise_predictions(SP["p_before"], post_m)
        R["after"] = summarise_predictions(SP["p_after"], post_m)

        # leave-one-season-out predictions for playoff games (production setting)
        p_m = loso_predict(df, spec, "margin", own="avg", baseline=base["playoff_avg"], sigma_playoff=sp_by)
        p_m_own = loso_predict(df, spec, "margin", own="actual", sigma_playoff=sp_by)
        # logistic cross-check in the configuration actually used: playoff-only scale on its log-odds
        # (when sigma_playoff is kept), fitted on held-out outcomes the same way, nested by season
        LS = logit_playoff_scale(df, spec)
        R["logit_scale"] = LS
        p_l_raw = loso_predict(df, spec, "logit", own="avg", baseline=base["playoff_avg"])
        p_l = loso_predict(df, spec, "logit", own="avg", baseline=base["playoff_avg"],
                           scale_playoff=LS["by_season"] if SP["kept"] else None)
        if log:
            log(f"  {metric}: logistic playoff scale {LS['scale']:.3f}")
        bcol = "qb_epa_era" if metric == "epa" else "net_points_era_main"
        p_b = loso_buckets(post, bcol, m["edges"])
        p_bt = loso_buckets(post, m["perf"], m["edges"])
        y = post.y
        R["brier"] = {"margin (own team = playoff average)": brier(p_m, y),
                      "margin (own team actual)": brier(p_m_own, y),
                      "logistic (own team = playoff average)": brier(p_l, y),
                      "buckets (dashboard: main QB, field win %)": brier(p_b, y),
                      "buckets (team-level performance)": brier(p_bt, y)}
        R["quick_style"] = _quick_test_style(post, bcol, m["controls"][0])
        R["quick_style"]["buckets"] = brier(p_b, y)
        R["calibration"], R["hl"] = calibration(p_m.values, y.values)
        R["calibration_own"], R["hl_own"] = calibration(p_m_own.values, y.values)
        sd = float(np.sqrt((p_m * (1 - p_m)).sum()))
        R["exp_wins"] = dict(expected=float(p_m.sum()), actual=float(y.sum()), sd=sd,
                             expected_own=float(p_m_own.sum()), expected_logit=float(p_l.sum()),
                             expected_bucket=float(p_b.sum()))
        diff = (p_m - p_l).abs()
        R["logit_vs_margin"] = dict(mean_abs=float(diff.mean()), max_abs=float(diff.max()),
                                    brier_diff=R["brier"]["logistic (own team = playoff average)"] - R["brier"]["margin (own team = playoff average)"],
                                    logit_slope=calibration_slope(p_l.values, y.values, post.game_id.values),
                                    margin_slope=calibration_slope(p_m.values, y.values, post.game_id.values))
        # information only: both engines without any playoff spread adjustment
        d2 = (SP["p_before"] - p_l_raw).abs()
        R["logit_vs_margin_unadjusted"] = dict(
            mean_abs=float(d2.mean()), max_abs=float(d2.max()),
            brier_diff=brier(p_l_raw, y) - brier(SP["p_before"], y),
            logit_slope=calibration_slope(p_l_raw.values, y.values, post.game_id.values))
        R["brier"]["logistic, no playoff scale (information)"] = brier(p_l_raw, y)

        # spread diagnostic: residual margin SD in held-out playoff games vs the fitted sigma
        resid, sig = [], []
        for s in sorted(post.season.unique()):
            mod = MarginModel(spec).fit(df[df.season != s])
            te = post[post.season == s]
            resid.append(te.margin.values - mod.margin(te))
            sig.append(mod.sigma)
        resid = np.concatenate(resid)
        full_tmp = MarginModel(spec).fit(df)
        reg_rows = df.playoff == 0
        reg_resid = df.margin.values[reg_rows] - full_tmp.margin(df[reg_rows])
        R["spread"] = dict(playoff_loso_resid_sd=float(resid.std(ddof=1)), sigma_mean_loso=float(np.mean(sig)),
                           regular_season_resid_sd=float(reg_resid.std(ddof=1)), playoff_resid_mean=float(resid.mean()),
                           n_playoff=len(resid))

        # calibration by opponent defense (strong defenses first)
        dcol = "opp_def_epa_pp" if metric == "epa" else "opp_def_pts_pg"
        q = pd.qcut(post[dcol], 5, labels=False)
        rows = []
        for k in range(5):
            mk = (q == k).values
            for lab, pp in [("playoff avg", p_m), ("actual own", p_m_own)]:
                pk = pp.values[mk]; yk = y.values[mk]
                rows.append(dict(quintile=k + 1, own_team=lab, games=int(mk.sum()),
                                 opp_def_mean=float(post[dcol].values[mk].mean()),
                                 predicted=pk.mean(), actual=yk.mean(),
                                 z=(yk.sum() - pk.sum()) / np.sqrt((pk * (1 - pk)).sum())))
        R["by_opp_def"] = pd.DataFrame(rows)

        # full-data fits
        full = MarginModel(spec, sigma_playoff=sp_full).fit(df)
        logit_full = LogitModel(spec, scale_playoff=LS["scale"] if SP["kept"] else None).fit(df)
        R["full"] = full
        R["logit_full"] = logit_full
        no_ctrl = MarginModel(spec.with_(controls=False)).fit(df)
        R["perf_coef"] = dict(with_controls=full.coef()["perf"], without=no_ctrl.coef()["perf"])
        qual = -post[m["controls"][0]]  # defense quality: lower points / EPA allowed = better
        R["corr_perf_def"] = dict(playoff=float(post[m["perf"]].corr(qual)),
                                  all=float(df[m["perf"]].corr(-df[m["controls"][0]])))
        # residual margin SD, playoff only, performance + own defense (quick test style)
        Xp = sm.add_constant(post[[m["perf"], m["controls"][0]]].values.astype(float))
        R["resid_sd_playoff_perf_def"] = float(np.sqrt(sm.OLS(post.margin.values.astype(float), Xp).fit().scale))

        # curves at the average playoff opponent, neutral site, Wild Card round, playoff game
        grid = np.arange(-20, 41, 1.0) if metric == "epa" else np.arange(0, 51, 1.0)
        def curve(model, own_base):
            c = pd.DataFrame({m["perf"]: grid, m["opp_off"]: base["playoff_avg"][m["opp_off"]],
                              "site_code": 0.0, "playoff": 1.0, **{t: 0.0 for t in ROUND_TERMS}})
            for k in m["controls"]:
                c[k] = own_base[k]
            return pd.Series(model.predict(c), index=grid)
        R["curve_playoff_avg"] = curve(full, base["playoff_avg"])
        R["curve_league_avg"] = curve(full, base["league_avg"])
        R["curve_logit"] = curve(logit_full, base["playoff_avg"])

        # leave-one-QB-out
        loqo = loqo_fits(df, spec, playoff_qbs)
        if SP["kept"]:
            # each QB's sigma_playoff also leaves out his own playoff games
            rp = SP["residuals"]
            for qb_id, mod in loqo.items():
                mod.sigma_playoff = rms(rp.resid[rp.qb_id != qb_id])
        ov = override_controls(spec, base["playoff_avg"])
        p_loqo = pd.Series(np.nan, index=post.index)
        p_full = pd.Series(full.predict(post, ov), index=post.index)
        for qb_id, mod in loqo.items():
            idx = post.index[post.qb_id == qb_id]
            if len(idx):
                p_loqo.loc[idx] = mod.predict(post.loc[idx], ov)
            for t, v in mod.coef().items():
                coef_rows.append(dict(metric=metric, fit="loqo", qb_id=qb_id, qb=names.get(qb_id, ""), term=t,
                                      coef=v, sigma=mod.sigma, sigma_playoff=mod.sigma_playoff))
        for t, v in full.coef().items():
            coef_rows.append(dict(metric=metric, fit="full", qb_id="", qb="", term=t, coef=v, sigma=full.sigma,
                                  sigma_playoff=full.sigma_playoff))
        R["loqo_shift"] = (p_loqo - p_full)
        brady = "00-0019596"
        if brady in loqo:
            R["brady"] = dict(curve_shift_pp=float((curve(loqo[brady], base["playoff_avg"]) - R["curve_playoff_avg"]).abs().max() * 100),
                              exp_full=float(p_full[post.qb_id == brady].sum()),
                              exp_loqo=float(p_loqo[post.qb_id == brady].sum()),
                              games=int((post.qb_id == brady).sum()))
        R["loqo_exp_wins"] = float(p_loqo.sum())
        R["p_full_playoff_avg"] = p_full

        pred_frames.append(pd.DataFrame({
            "metric": metric, "season": post.season, "round": post.game_type, "game_id": post.game_id,
            "team": post.team, "opponent": post.opponent, "qb_id": post.qb_id, "qb": post.qb,
            "perf": post[m["perf"]], "result": post.result, "partial_game": post.partial_game,
            "p_margin_loso": p_m.round(4), "p_margin_loso_own_actual": p_m_own.round(4),
            "p_logit_loso": p_l.round(4), "p_logit_loso_unscaled": p_l_raw.round(4), "p_bucket_loso": p_b.round(4), "p_loqo": p_loqo.round(4)}))
        results[metric] = R

    results["baselines"] = base
    results["coefficients"] = pd.DataFrame(coef_rows)
    results["predictions"] = pd.concat(pred_frames, ignore_index=True)
    results["n_train"] = len(df)
    results["n_train_by_type"] = df.season_type.value_counts().to_dict()
    return results


def write_outputs(results, data_dir="data"):
    import json
    model = {"baselines": results["baselines"], "n_train": results["n_train"], "metrics": {}}
    for metric in METRICS:
        R = results[metric]
        model["metrics"][metric] = dict(
            terms=R["full"].columns, spec=R["spec"].describe(), knots=R["knots"],
            margin_coef=R["full"].coef(), sigma=R["full"].sigma, sigma_playoff=R["full"].sigma_playoff,
            sigma_playoff_estimates={k: R["sigma_playoff"][k] for k in ("sigma_a", "sigma_b", "rel_diff", "kept")},
            logit_coef=R["logit_full"].coef(), logit_scale_playoff=R["logit_full"].scale_playoff,
            selection=[{k: v for k, v in s.items() if k != "coefs"} for s in R["steps"]])
    with open(f"{data_dir}/winprob_model.json", "w") as f:
        json.dump(model, f, indent=1, default=float)
    c = results["coefficients"].copy()
    c["coef"] = c.coef.round(6)
    c["sigma"] = c.sigma.round(4)
    c["sigma_playoff"] = c.sigma_playoff.astype(float).round(4)
    c.to_csv(f"{data_dir}/winprob_coefficients.csv", index=False)
    results["predictions"].to_csv(f"{data_dir}/winprob_playoff_predictions.csv", index=False)


# ------------------------------------------------------------------ reload for phases 3-4

class FastMargin:
    """Margin model rebuilt from saved coefficients, vectorised for projections and the simulator.
    Own-team controls are fixed at the average playoff team; playoff games use sigma_playoff."""

    def __init__(self, metric, coef, sigma, sigma_playoff, knots, baseline):
        self.metric, self.coef, self.knots = metric, coef, knots
        self.sigma = sigma
        self.sigma_p = sigma_playoff if sigma_playoff and np.isfinite(sigma_playoff) else sigma
        m = METRICS[metric]
        self.const = coef["const"] + sum(coef[c] * baseline[c] for c in m["controls"] if c in coef)
        if "playoff" in coef:  # not kept by the term tests, but supported
            self.const += coef["playoff"]

    def margin(self, perf, opp_off, site):
        c = self.coef
        perf = np.asarray(perf, float)
        b_perf = c["perf"] + c.get("playoff_x_perf", 0.0)
        out = self.const + b_perf * perf + c["opp_off"] * np.asarray(opp_off, float) + c["site"] * np.asarray(site, float)
        if "perf_nl1" in c:
            B = rcs_basis(perf.ravel(), self.knots).reshape(perf.shape + (-1,))
            out = out + B[..., 0] * c["perf_nl1"] + B[..., 1] * c["perf_nl2"]
        return out

    def p_win(self, perf, opp_off, site):
        """Playoff P(win)."""
        return norm.cdf(self.margin(perf, opp_off, site) / self.sigma_p)


def models_from_files(data_dir="data"):
    """{metric: {"full": FastMargin, "loqo": {qb_id: FastMargin}}} plus the model json."""
    import json
    model = json.load(open(f"{data_dir}/winprob_model.json"))
    coefs = pd.read_csv(f"{data_dir}/winprob_coefficients.csv", dtype={"qb_id": str})
    base = model["baselines"]["playoff_avg"]
    out = {}
    for metric, mj in model["metrics"].items():
        c = coefs[coefs.metric == metric]
        full = c[c.fit == "full"]
        mk = lambda g: FastMargin(metric, dict(zip(g.term, g.coef)), float(g.sigma.iat[0]),  # noqa: E731
                                  float(g.sigma_playoff.iat[0]), mj["knots"], base)
        loqo = {q: mk(g) for q, g in c[c.fit == "loqo"].groupby("qb_id")}
        out[metric] = {"full": mk(full), "loqo": loqo}
    return out, model
