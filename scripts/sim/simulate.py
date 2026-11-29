"""
Expected titles simulator (spec sections 8-9).

For every playoff QB-season, metric (QB EPA, net points), mode (A: actual play, B: season
form) and projection (playoff self, season form, own playoff games):

  round win probability P_r for each round from his start round to the Super Bowl
    Mode A  rounds he played (non-partial): his actual team-level performance, actual opponent and
            site -> P(win) from his leave-one-QB-out margin model (sigma_playoff, own team =
            average playoff team)
            partial games and team games another QB played: his projection against the actual
            opponent and site (exact average over residuals / his own games)
            rounds after elimination: projection averaged over drawn opponents and residuals
    Mode B  every round: projection averaged over drawn opponents and residuals
  title probability = product of P_r (independence); Super Bowl appearance (= conference title)
  = product up to the Conference round; Conference Championship appearance = product up to the
  Divisional round. Career ring distribution: exact Poisson-binomial over his season title
  probabilities.

Opponents for a simulated round are real team-seasons (any season, not his own) with their
regular-season ratings and real seed, drawn one of two ways:
  bracket (default)  follows the bracket: in the Wild Card round he meets the seed that pairs with his
                     (seeds sum to 9: 3v6, 4v5, 2v7); in the Divisional round a bye team meets a Wild Card
                     winner, and a Wild Card winner meets a bye team (always before 2020; from 2020 with the
                     actual share of such games, otherwise another Wild Card winner); Conference and Super
                     Bowl from every team that reached the round
  pool (comparison)  any team-season that played in that round
Site = home if his seed is better, away if worse, neutral if equal or in the Super Bowl. Monte Carlo (fixed seed, common random
numbers across QBs) only for averaging over opponent and residual draws.
"""
import numpy as np
import pandas as pd

from .projections import PERF, draws_vs_opponent, opp_shift, own_game_values, own_game_weights

N_DRAWS = 10_000
SEED = 20260214
ROUNDS = [1, 2, 3, 4]
RNAME = {1: "WC", 2: "DIV", 3: "CON", 4: "SB"}
KINDS = ["playoff_self", "season_form", "own_games"]
MODES = ["A", "B"]
OFF = {"epa": "off_epa_pg", "net": "off_pts_pg"}
DEF = {"epa": "def_epa_pp", "net": "def_pts_pg"}


def poisson_binomial(ps):
    dist = np.array([1.0])
    for p in ps:
        dist = np.convolve(dist, [1 - p, p])
    return dist


def opponent_pools(post, ratings, playoff):
    """Team-seasons that played each round, with ratings and seed."""
    rt = ratings.set_index(["season", "team"])
    seeds = playoff.drop_duplicates(["season", "team"]).set_index(["season", "team"]).seed
    pools = {}
    for r in ROUNDS:
        ts = post[post.round_num == r][["season", "team"]].drop_duplicates().reset_index(drop=True)
        idx = ts.set_index(["season", "team"]).index
        for m in PERF:
            ts[f"off_{m}"] = idx.map(rt[OFF[m]]).values
            ts[f"def_{m}"] = idx.map(rt[DEF[m]]).values
        ts["seed"] = idx.map(seeds).values
        ts["entry"] = idx.map(playoff.drop_duplicates(["season", "team"]).set_index(["season", "team"]).entry_round).values
        pools[r] = ts
    return pools


OPPONENT_VERSIONS = ["bracket", "pool"]


def bye_share_2020(playoff):
    """From 2020 on: share of Divisional games in which a Wild Card winner met the bye team."""
    ent = playoff.drop_duplicates(["season", "team"]).set_index(["season", "team"]).entry_round
    g = playoff[(playoff.round_num == 2) & (playoff.entry_round == 1) & (playoff.season >= 2020)]
    return float((g.set_index(["season", "opponent"]).index.map(ent).values == 2).mean())


class Draws:
    """Common random numbers: opponent and residual indices per round and metric.
    version 'pool': any team from that round; 'bracket': follows the bracket structure."""

    def __init__(self, pools, pool_sizes, n=N_DRAWS, seed=SEED, version="pool", bye_share=1 / 3):
        rng = np.random.default_rng(seed)
        self.u_opp = {r: rng.random(n) for r in ROUNDS}
        self.res = {m: {r: rng.integers(0, pool_sizes[m], n) for r in ROUNDS} for m in PERF}
        self.u_choice = {r: rng.random(n) for r in ROUNDS}  # drawn last: pool-version draws unchanged
        self.pools, self.version, self.bye_share = pools, version, bye_share

    def _pick(self, pool, mask, season, team, u):
        keep = np.flatnonzero(mask & ~((pool.season.values == season) & (pool.team.values == team)))
        return keep[np.minimum((u * len(keep)).astype(int), len(keep) - 1)]

    def opponents(self, r, season, team, seed=None, entry=None):
        """Opponent rows for round r, excluding his own team-season."""
        pool = self.pools[r]
        u = self.u_opp[r]
        allm = np.ones(len(pool), bool)
        if self.version == "pool" or r >= 3:
            return pool.iloc[self._pick(pool, allm, season, team, u)]
        if r == 1:
            m = pool.seed.values == 9 - seed
            return pool.iloc[self._pick(pool, m if m.any() else allm, season, team, u)]
        bye = pool.entry.values == 2
        if entry == 2:  # a bye team meets a Wild Card winner
            return pool.iloc[self._pick(pool, ~bye, season, team, u)]
        q = 1.0 if season <= 2019 else self.bye_share
        a = self._pick(pool, bye, season, team, u)
        b = self._pick(pool, ~bye, season, team, u)
        return pool.iloc[np.where(self.u_choice[r] < q, a, b)]


def _site_vs(seed, opp_seed, r):
    if r == 4:
        return np.zeros(len(opp_seed))
    return np.sign(np.asarray(opp_seed, float) - seed)  # +1 when his seed number is lower (better)


def projected_drawn(P, model, row, metric, kind, r, seed, draws, entry=None):
    """Projection averaged over drawn opponents (and residuals) in round r: (P, MC standard error)."""
    opp = draws.opponents(r, row.season, row.team, seed=seed, entry=entry)
    site = _site_vs(seed, opp.seed.values, r)
    off = opp[f"off_{metric}"].values
    d = draws_vs_opponent(P, row, metric, kind, opp[f"def_{metric}"].values, draws.res[metric][r])
    if d is None:
        return np.nan, np.nan
    if kind == "own_games":
        vals, w = d
        p = (model.p_win(vals, off[:, None], site[:, None]) * w[None, :]).sum(axis=1)
    else:
        p = model.p_win(d, off, site)
    return float(p.mean()), float(p.std(ddof=1) / np.sqrt(len(p)))


def projected_actual(P, model, row, metric, kind, opp_off, opp_def, site):
    """Projection against a known opponent and site: exact average over residuals / own games."""
    sh = opp_shift(metric, row.typical_plays, opp_def)
    if kind == "own_games":
        g = P["own_pools"].get(row.qb_id)
        if g is None or row.own_too_few:
            return np.nan
        w = own_game_weights(g.season.values, row.season)
        return float(np.average(model.p_win(own_game_values(g, metric, row.typical_plays, opp_def), opp_off, site),
                                weights=w))
    mean = getattr(row, f"{kind}_{metric}")
    return float(model.p_win(mean + sh + P["pool"][metric]["centred"], opp_off, site).mean())


def simulate(P, models, d, log=None, opponents="bracket"):
    tg, ratings, playoff = d["team_games"], d["ratings"], d["playoff"]
    post = P["post"]
    pools = opponent_pools(post, ratings, playoff)
    share = bye_share_2020(playoff)
    draws = Draws(pools, {m: len(P["pool"][m]["centred"]) for m in PERF}, version=opponents, bye_share=share)
    seeds = playoff.drop_duplicates(["season", "team"]).set_index(["season", "team"]).seed
    team_games = {k: g.set_index("round_num") for k, g in post.groupby(["season", "team"])}
    site_code = {"home": 1.0, "away": -1.0, "neutral": 0.0}
    rows, mc_se = [], []

    forms = P["forms"]
    for i, row in enumerate(forms.itertuples(index=False)):
        tgm = team_games[(row.season, row.team)]
        his = tgm[tgm.qb_id == row.qb_id]
        start = int(his.index.min())
        seed = float(seeds[(row.season, row.team)])
        last = int(tgm.index.max())
        entry = int(tgm.index.min())  # the team's entry round (1 Wild Card, 2 bye)
        champion = last == 4 and tgm.loc[4, "result"] == "W"
        for m in PERF:
            model = models[m]["loqo"].get(row.qb_id, models[m]["full"])
            for kind in KINDS:
                too_few = kind == "own_games" and row.own_too_few
                for mode in MODES:
                    rec = dict(season=row.season, team=row.team, qb_id=row.qb_id, qb=row.qb, metric=m,
                               mode=mode, projection=kind, start_round=start, seed=int(seed),
                               exit_round=RNAME[last], champion=bool(champion),
                               actual_title=bool(4 in his.index and his.loc[4, "result"] == "W"),
                               actual_sb=bool(4 in his.index), actual_con=bool(3 in his.index),
                               too_few=bool(too_few))
                    rec_alt = {}  # Mode A with partial / other-QB rounds at the team's actual performance
                    for r in ROUNDS:
                        key = RNAME[r]
                        if r < start:
                            rec[f"p_{key}"], rec[f"src_{key}"] = np.nan, "before start"
                            continue
                        if too_few:
                            rec[f"p_{key}"], rec[f"src_{key}"] = np.nan, "too few games"
                            continue
                        played = r in tgm.index
                        if mode == "A" and played:
                            g = tgm.loc[r]
                            off = g[f"opp_{OFF[m]}"]
                            site = site_code[g.site]
                            p_act = float(model.p_win(g[PERF[m]], off, site))
                            if g.qb_id == row.qb_id and not g.partial_game:
                                p, src = p_act, "actual"
                            else:
                                p = projected_actual(P, model, row, m, kind, off, g[f"opp_{DEF[m]}"], site)
                                src = "projected (partial game)" if g.qb_id == row.qb_id else "projected (another QB started)"
                            rec_alt[key] = p_act
                        else:
                            p, se = projected_drawn(P, model, row, m, kind, r, seed, draws, entry=entry)
                            mc_se.append(se)
                            src = "projected (after elimination)" if mode == "A" else "projected"
                        rec[f"p_{key}"], rec[f"src_{key}"] = p, src
                    ps = [rec[f"p_{RNAME[r]}"] for r in ROUNDS if r >= start]
                    if too_few:
                        rec.update(title=np.nan, sb=np.nan, con_app=np.nan, weakest=None, title_actual_partial=np.nan)
                    else:
                        rec["title"] = float(np.prod(ps))
                        rec["sb"] = float(np.prod([rec[f"p_{RNAME[r]}"] for r in ROUNDS if start <= r <= 3]))
                        rec["con_app"] = float(np.prod([rec[f"p_{RNAME[r]}"] for r in ROUNDS if start <= r <= 2]))
                        rec["weakest"] = RNAME[min((r for r in ROUNDS if r >= start), key=lambda r: rec[f"p_{RNAME[r]}"])]
                        alt = [rec_alt.get(RNAME[r], rec[f"p_{RNAME[r]}"]) for r in ROUNDS if r >= start]
                        rec["title_actual_partial"] = float(np.prod(alt))
                    rows.append(rec)
        if log and (i + 1) % 100 == 0:
            log(f"  simulated {i + 1} of {len(forms)} QB-seasons")
    seasons = pd.DataFrame(rows)
    return seasons, summarise(seasons), dict(max_mc_se=float(np.nanmax(mc_se)), mean_mc_se=float(np.nanmean(mc_se)),
                                             n_draws=N_DRAWS, seed=SEED, pools={r: len(p) for r, p in pools.items()},
                                             opponents=opponents, bye_share_2020=share)


def summarise(seasons):
    out = []
    for (q, qb, m, mode, kind), g in seasons.groupby(["qb_id", "qb", "metric", "mode", "projection"]):
        actual = int(g.actual_title.sum())
        rec = dict(qb_id=q, qb=qb, metric=m, mode=mode, projection=kind, seasons=len(g),
                   actual_titles=actual, actual_sb=int(g.actual_sb.sum()), actual_con=int(g.actual_con.sum()))
        if g.too_few.any():
            rec.update(too_few=True)
            out.append(rec)
            continue
        dist = poisson_binomial(g.title.values)
        rec.update(too_few=False, exp_titles=float(g.title.sum()), exp_sb=float(g.sb.sum()),
                   exp_con_titles=float(g.sb.sum()), exp_con_app=float(g.con_app.sum()),
                   titles_vs_expected=actual - float(g.title.sum()),
                   p_ge_actual=float(dist[actual:].sum()), most_likely=int(np.argmax(dist)),
                   ring_dist=[round(float(x), 5) for x in dist])
        out.append(rec)
    return pd.DataFrame(out)


def rough_method(playoff, qbs=("T.Brady", "P.Manning", "P.Mahomes", "A.Rodgers"), col="qb_epa"):
    """The comparison method (spec section 13): logistic on game QB EPA fitted on all other QBs'
    playoff games; title chance per run = product of his per-game win chances x his average
    per-game win chance for each unplayed round after elimination."""
    import statsmodels.api as sm
    po = playoff.copy()
    po["y"] = (po.result == "W").astype(float)
    out = {}
    for q in qbs:
        mine = po.qb == q
        fit = sm.GLM(po.y[~mine], sm.add_constant(po[col][~mine].values), family=sm.families.Binomial()).fit()
        p = pd.Series(fit.predict(sm.add_constant(po[col][mine].values, has_constant="add")), index=po.index[mine])
        g = po[mine].assign(p=p)
        avg = float(g.p.mean())
        titles = 0.0
        for _, run in g.groupby(["season", "team"]):
            unplayed = 4 - int(run.round_num.max())
            titles += float(np.prod(run.p.values)) * avg ** unplayed
        out[q] = dict(games=int(len(g)), exp_win_pct=avg, exp_titles=titles, actual_wins=int(g.y.sum()))
    return out


def write_outputs(runs, data_dir="data", site_dir="site/data", ranking=None):
    """runs: {version: (seasons, summary, meta)}. CSVs hold every version (column 'opponents');
    each version's dashboard JSON is its own file, site/data/simulation_<version>.json."""
    sa = pd.concat([S.assign(opponents=v) for v, (S, _, _) in runs.items()], ignore_index=True)
    qa = pd.concat([Q.assign(opponents=v) for v, (_, Q, _) in runs.items()], ignore_index=True)
    _write_csvs(sa, qa, data_dir)
    for v, (S, Q, meta) in runs.items():
        _write_json(S, Q, meta, f"{site_dir}/simulation_{v}.json", ranking, data_dir)


def _write_csvs(seasons, summary, data_dir):
    s = seasons.copy()
    num = s.select_dtypes("number").columns
    s[num] = s[num].round(5)
    s.to_csv(f"{data_dir}/simulation_seasons.csv", index=False)
    q = summary.copy()
    q["ring_dist"] = q.ring_dist.map(lambda x: " ".join(f"{v:.4f}" for v in x) if isinstance(x, list) else "")
    num = q.select_dtypes("number").columns
    q[num] = q[num].round(4)
    q.to_csv(f"{data_dir}/simulation_qb.csv", index=False)


def _write_json(seasons, summary, meta, path, ranking, data_dir):
    import json

    # compact JSON for the dashboard
    def clean(v):
        if v is None:
            return None
        if isinstance(v, (float, np.floating)):
            return None if not np.isfinite(v) else round(float(v), 3)
        if isinstance(v, (np.integer,)):
            return int(v)
        if isinstance(v, (np.bool_,)):
            return bool(v)
        return v
    SRC = {"actual": "A", "projected (partial game)": "P", "projected (another QB started)": "O",
           "projected (after elimination)": "E", "projected": "D", "before start": "-", "too few games": "F"}
    tot = seasons[~seasons.too_few].groupby(["metric", "mode", "projection"]).title.sum()
    meta = dict(meta, source_codes={v: k for k, v in SRC.items()},
                n_seasons=int(seasons.season.nunique()),
                totals={f"{m}|{mo}|{k}": round(float(v), 2) for (m, mo, k), v in tot.items()})
    seasons = seasons.assign(**{f"src_{k}": seasons[f"src_{k}"].map(SRC) for k in ("WC", "DIV", "CON", "SB")})
    srows = []
    for r in seasons.itertuples(index=False):
        srows.append([clean(v) if not isinstance(v, str) else v for v in (
            r.qb_id, int(r.season), r.team, r.metric, r.mode, r.projection, int(r.start_round),
            r.p_WC, r.p_DIV, r.p_CON, r.p_SB, r.src_WC, r.src_DIV, r.src_CON, r.src_SB, r.title,
            r.weakest, r.exit_round, bool(r.actual_title))])
    qrows = []
    for r in summary.to_dict("records"):
        qrows.append({k: clean(v) if not isinstance(v, list) else v for k, v in r.items()
                      if not (isinstance(v, float) and not np.isfinite(v))})
    rank_rows = []
    if ranking is not None:
        rk = ranking.copy()
        rank_rows = [{k: clean(v) for k, v in r.items()} for r in rk[[
            "metric", "qb_id", "qb", "games", "wins", "actual_win_pct", "exp_win_pct_adjusted", "exp_win_pct_as_played",
            "wins_over_expected", "schedule_adjustment_pp", "mean_perf_adjustment", "exp_titles_adjusted"]].to_dict("records")]
        r2 = rk.copy()
        num = r2.select_dtypes("number").columns
        r2[num] = r2[num].round(4)
        r2.to_csv(f"{data_dir}/schedule_adjusted.csv", index=False)
    payload = dict(meta={k: clean(v) if not isinstance(v, dict) else v for k, v in meta.items()},
                   ranking=rank_rows,
                   season_fields=["qb_id", "season", "team", "metric", "mode", "projection", "start_round",
                                  "p_WC", "p_DIV", "p_CON", "p_SB", "src_WC", "src_DIV", "src_CON", "src_SB",
                                  "title", "weakest", "exit_round", "actual_title"],
                   seasons=srows, qbs=qrows)
    with open(path, "w") as f:
        json.dump(payload, f, allow_nan=False, separators=(",", ":"))


# ------------------------------------------------------------------ schedule-adjusted ranking

def schedule_adjusted(P, models, d):
    """
    Headline QB ranking (spec section 9a). For each non-partial playoff game a QB played, his
    performance restated against an average playoff defense:
        EPA:  team QB EPA (era) - (opp def_epa_pp - average playoff def_epa_pp) x his plays that game
        net:  team net points (era) - (opp def_pts_pg - average playoff def_pts_pg)
    converted with his leave-one-QB-out win model against the average playoff opponent offense at a
    neutral site (own team = average playoff team, sigma_playoff). Expected win % = mean over games.
    Schedule-adjusted expected titles: those restated games in the Mode A bracket, with every other
    round (after elimination, partial games, games another QB started) at his playoff-self projection
    against the average playoff opponent at a neutral site.
    """
    from .projections import average_playoff_opponent
    avg = average_playoff_opponent(d["ratings"])
    post = P["post"]
    forms = P["forms"].set_index(["season", "team", "qb_id"])
    sc = {"home": 1.0, "away": -1.0, "neutral": 0.0}
    g = post[~post.partial_game].copy()
    rows = []
    for m in PERF:
        off_avg, def_col = (avg["off_epa_pg"], "opp_def_epa_pp") if m == "epa" else (avg["off_pts_pg"], "opp_def_pts_pg")
        def_avg = avg["def_epa_pp"] if m == "epa" else avg["def_pts_pg"]
        off_col = "opp_off_epa_pg" if m == "epa" else "opp_off_pts_pg"
        for r in g.itertuples(index=False):
            mod = models[m]["loqo"].get(r.qb_id, models[m]["full"])
            perf = getattr(r, PERF[m])
            adj = (getattr(r, def_col) - def_avg) * (r.team_qb_plays if m == "epa" else 1.0)
            rows.append(dict(metric=m, season=r.season, team=r.team, qb_id=r.qb_id, qb=r.qb, game_id=r.game_id,
                             round_num=r.round_num, result=r.result, perf=perf, perf_adjustment=-adj,
                             perf_restated=perf - adj,
                             p_as_played=float(mod.p_win(perf, getattr(r, off_col), sc[r.site])),
                             p_adjusted=float(mod.p_win(perf - adj, off_avg, 0.0))))
    games = pd.DataFrame(rows)
    games["win"] = (games.result == "W").astype(float)

    # schedule-adjusted expected titles
    t_rows = []
    gi = games.set_index(["metric", "season", "team", "qb_id", "round_num"]).p_adjusted
    team_rounds = {k: v for k, v in post.groupby(["season", "team"])}
    for (season, team, qb_id), f in forms.iterrows():
        tr = team_rounds[(season, team)]
        start = int(tr[tr.qb_id == qb_id].round_num.min())
        for m in PERF:
            prod = 1.0
            for r in ROUNDS:
                if r < start:
                    continue
                key = (m, season, team, qb_id, r)
                prod *= float(gi[key]) if key in gi.index else float(f[f"pwin_playoff_self_{m}"])
            t_rows.append(dict(metric=m, season=season, team=team, qb_id=qb_id, title_adjusted=prod))
    titles = pd.DataFrame(t_rows)

    qb = games.groupby(["metric", "qb_id", "qb"]).agg(
        games=("game_id", "size"), wins=("win", "sum"), exp_win_pct_adjusted=("p_adjusted", "mean"),
        exp_win_pct_as_played=("p_as_played", "mean"), exp_wins_as_played=("p_as_played", "sum"),
        mean_perf_adjustment=("perf_adjustment", "mean")).reset_index()
    qb["actual_win_pct"] = qb.wins / qb.games
    qb["wins_over_expected"] = qb.wins - qb.exp_wins_as_played
    qb["schedule_adjustment_pp"] = (qb.exp_win_pct_adjusted - qb.exp_win_pct_as_played) * 100
    qb = qb.merge(titles.groupby(["metric", "qb_id"]).title_adjusted.sum().rename("exp_titles_adjusted").reset_index(),
                  on=["metric", "qb_id"], how="left")
    return games, titles, qb
