"""
Playoff seeds derived from the bracket itself, checked against official seeds.

nflverse schedules carry no seeds, and the official standings file (nflverse/nfldata)
starts in 2002. For each season and conference, enumerate every assignment of seeds
to the playoff teams and keep those consistent with:

  - bye teams hold the top seeds (two per conference 1999-2019, one from 2020);
  - Wild Card pairings: 3v6, 4v5 (and 2v7 from 2020); the designated home team is
    the better seed (also for the one relocated neutral-site Wild Card game);
  - Divisional round: the 1 seed hosts the lowest surviving seed; otherwise the
    better seed hosts; Conference Championship: the better seed hosts;
  - division winners hold seeds 1..D (D = 3 divisions per conference to 2001, 4 from
    2002; divisions come from the schedule's div_game flags), one per division, and a
    division winner's record is at least that of any playoff team in its division;
  - within division winners, and within wild cards, seeds follow regular-season win %
    (ties count half), non-increasing.

A team's seed is "determined" when every consistent assignment gives it the same seed.
The check (seeds_with_check) passes when there are zero contradictions with official
seeds, ties are resolved with official seeds where available, and the derived-only
seasons (1999-2001) contain no ties.
All in schedule team codes (OAK/SD/STL etc.); callers map to play-by-play codes.
"""
from itertools import permutations

import pandas as pd


def _components(edges):
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for a, b in edges:
        parent[find(a)] = find(b)
    return {x: find(x) for x in list(parent)}


def derive_seeds(sched: pd.DataFrame, seasons) -> pd.DataFrame:
    out = []
    for season in seasons:
        s = sched[sched.season == season]
        reg = s[(s.game_type == "REG") & s.home_score.notna()]
        post = s[s.game_type.isin(["WC", "DIV", "CON"])]
        if post.empty:
            continue
        # regular-season win %
        rows = pd.concat([
            pd.DataFrame({"team": reg.home_team, "w": (reg.home_score > reg.away_score) + 0.5 * (reg.home_score == reg.away_score)}),
            pd.DataFrame({"team": reg.away_team, "w": (reg.away_score > reg.home_score) + 0.5 * (reg.home_score == reg.away_score)}),
        ])
        wpct = rows.groupby("team").w.mean()
        tie_n = rows.assign(t=rows.w == 0.5).groupby("team").t.sum()
        win_n = rows.assign(v=rows.w == 1).groupby("team").v.sum()
        games_n = rows.groupby("team").size()
        division = _components(zip(reg[reg.div_game == 1].home_team, reg[reg.div_game == 1].away_team))
        conf = _components(zip(post.home_team, post.away_team))
        n_div = 3 if season <= 2001 else 4

        for root in set(conf.values()):
            teams = sorted(t for t, r in conf.items() if r == root)
            g = post[post.home_team.isin(teams)]
            wc = g[g.game_type == "WC"]
            wc_teams = set(wc.home_team) | set(wc.away_team)
            byes = [t for t in teams if t not in wc_teams]
            n = len(teams)
            n_bye = n - 2 * len(wc)
            pairs = {(3, 6), (4, 5)} | ({(2, 7)} if n == 7 else set())
            wc_winners = set(wc.home_team.where(wc.home_score > wc.away_score, wc.away_team))
            div_games = g[g.game_type == "DIV"]
            con = g[g.game_type == "CON"]
            divs_all = {division.get(t) for t in teams}

            consistent = []
            for perm in permutations(range(1, n + 1)):
                seed = dict(zip(teams, perm))
                if sorted(seed[t] for t in byes) != list(range(1, n_bye + 1)):
                    continue
                ok = all(tuple(sorted((seed[h], seed[a]))) in pairs and seed[h] < seed[a]
                         for h, a in zip(wc.home_team, wc.away_team))
                if not ok:
                    continue
                # Divisional: 1 seed hosts the lowest surviving seed
                lowest = max(wc_winners, key=lambda t: seed[t])
                top = min(teams, key=lambda t: seed[t])
                for h, a in zip(div_games.home_team, div_games.away_team):
                    if seed[h] > seed[a] or (h == top and a != lowest) or (a == lowest and h != top):
                        ok = False
                if not ok or any(seed[h] > seed[a] for h, a in zip(con.home_team, con.away_team)):
                    continue
                winners = [t for t in teams if seed[t] <= n_div]
                if {division.get(t) for t in winners} != divs_all or len(winners) != n_div:
                    continue
                if any(wpct[w] < wpct[t] for w in winners for t in teams
                       if division.get(t) == division.get(w) and t != w):
                    continue
                order_ok = True
                for group in (winners, [t for t in teams if seed[t] > n_div]):
                    gs = sorted(group, key=lambda t: seed[t])
                    if any(wpct[gs[i]] < wpct[gs[i + 1]] for i in range(len(gs) - 1)):
                        order_ok = False
                if order_ok:
                    consistent.append(seed)

            for t in teams:
                options = sorted({c[t] for c in consistent})
                out.append(dict(season=season, team=t, group=teams[0],
                                derived_seed=options[0] if len(options) == 1 else None,
                                seed_options="/".join(map(str, options)), n_consistent=len(consistent),
                                wins=int(win_n[t]), losses=int(games_n[t] - win_n[t] - tie_n[t]),
                                ties=int(tie_n[t]), entry="bye" if t in byes else "Wild Card"))
    return pd.DataFrame(out)


def seeds_with_check(sched, standings, seasons):
    """
    Derived seeds for every season, compared with official seeds where available.
    Returns (seeds, check) where seeds has season, team (schedule code), seed, seed_source.
    """
    d = derive_seeds(sched, seasons)
    off = standings[standings.seed.notna()][["season", "team", "seed"]].rename(columns={"seed": "official_seed"})
    d = d.merge(off, on=["season", "team"], how="left")
    # conference label for each bracket half: majority of its teams' conference in the standings file
    conf_of = standings.groupby("team").conf.agg(lambda c: c.mode().iat[0])
    d["conf"] = d.groupby(["season", "group"]).team.transform(lambda t: t.map(conf_of).mode().iat[0])
    has_off = d.official_seed.notna()
    determined = d.derived_seed.notna()
    contradiction = has_off & determined & (d.derived_seed != d.official_seed)
    tie = has_off & ~determined
    check = {
        "official_seasons": [int(d[has_off].season.min()), int(d[has_off].season.max())] if has_off.any() else None,
        "teams_checked": int(has_off.sum()),
        "teams_determined_and_matching": int((has_off & determined & ~contradiction).sum()),
        "contradictions": d[contradiction][["season", "team", "derived_seed", "official_seed"]].to_dict("records"),
        "ties_resolved_by_official": d[tie][["season", "team", "seed_options", "official_seed"]].to_dict("records"),
        "undetermined_without_official": d[~has_off & ~determined][["season", "team", "seed_options"]].to_dict("records"),
        "derived_seeds": d[~has_off].sort_values(["season", "conf", "derived_seed"])[
            ["season", "conf", "derived_seed", "team", "wins", "losses", "ties", "entry"]].to_dict("records"),
    }
    d["seed"] = d.official_seed.where(has_off, d.derived_seed)
    d["seed_source"] = pd.Series("derived", index=d.index).mask(has_off, "official")
    return d[["season", "team", "seed", "seed_source", "derived_seed", "official_seed"]], check
