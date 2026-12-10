"""Backtest summaries of QB regular-season performance against later wins."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import expit


METRICS = {
    "Net points": ("net_points", [6, 11, 16, 21, 26, 31, 36]),
    "QB total EPA": ("qb_epa", [-10, -5, 0, 5, 10, 15, 20]),
    "QB EPA/play": ("epa_per_play", np.arange(-10, 21, 5) / 35),
}
REPRESENTATIONS = {
    "Mean": ["mean"],
    "Buckets": [f"bucket_{i}" for i in range(8)],
    "Mean + bottom tier": ["mean", "bottom"],
    "Mean + top tier": ["mean", "top"],
    "Mean + buckets": ["mean", *[f"bucket_{i}" for i in range(8)]],
}
MIN_GAMES = 8
TRAIN_SEASONS = 8
PENALTY = 0.01
DRIVE_RATES = {
    "points": ("points", "drives"),
    "offense EPA": ("team_epa", "team_epa_drives"),
    "QB EPA/drive": ("qb_epa", "qb_drives"),
    "QB EPA/play": ("qb_epa", "qb_plays"),
}


def season_features(regular, keys):
    eligible = regular.loc[regular.dropback_share >= 0.5].copy()
    eligible["epa_per_play"] = eligible.qb_epa / eligible.qb_plays
    grouped = eligible.groupby(keys)
    counts = grouped.size()
    stats = {}
    for name, (column, edges) in METRICS.items():
        positions = np.searchsorted(edges, eligible[column], side="right")
        indicators = np.eye(8, dtype=int)[positions]
        buckets = [f"bucket_{i}" for i in range(8)]
        features = eligible[keys].assign(mean=eligible[column])
        features[buckets] = indicators
        features["bottom"] = indicators[:, :3].sum(axis=1)
        features["top"] = indicators[:, -3:].sum(axis=1)
        stats[name] = features.groupby(keys).mean().loc[counts >= MIN_GAMES]
    combined = pd.concat(stats, axis=1)
    combined.columns = ["|".join(parts) for parts in combined.columns]
    return combined.reset_index()


def drive_features(drives, keys):
    totals = drives.groupby(keys).sum(numeric_only=True)
    rates = {}
    for sample in ("full", "scoring"):
        for label, (numerator, denominator) in DRIVE_RATES.items():
            count = totals[f"{sample}_{denominator}"]
            rates[f"Drive {sample}|{label}"] = totals[f"{sample}_{numerator}"] / count.where(count.gt(0))
    return pd.DataFrame(rates).reset_index()


def matchups(games):
    """One row per game, oriented toward the home team or alphabetically at neutral sites."""
    ordered = games.assign(
        site_order=games.site.map({"home": 0, "neutral": 0, "away": 1})
    ).sort_values(["game_id", "site_order", "team"])
    pairs = ordered.groupby("game_id", sort=False)
    if not pairs.size().eq(2).all() or ordered.site_order.isna().any():
        raise ValueError("Each forecast target must have two teams and a valid venue.")
    first = pairs.nth(0).set_index("game_id")
    second = pairs.nth(1).set_index("game_id")
    if not first.opponent.eq(second.team).all() or not second.opponent.eq(first.team).all():
        raise ValueError("Each team-game must match its opponent.")
    features = [col for col in games if "|" in col]
    paired = first[features] - second[features]
    paired["season"] = first.season
    paired["result"] = first.result
    paired["home"] = first.site.eq("home").astype(int)
    paired["qb_a"] = first.qb_id
    paired["qb_b"] = second.qb_id
    if "seed" in games:
        paired["seed_advantage"] = second.seed - first.seed
    return paired


def fit_predict(train, test, columns):
    """Ridge logistic regression on matchup differences, with complementary win odds."""
    x = train[columns].to_numpy(dtype=float)
    y = train.result.eq("W").to_numpy(dtype=float)
    scale = np.sqrt(np.mean(x ** 2, axis=0))
    scale[scale == 0] = 1
    x = x / scale

    def objective(weights):
        logits = x @ weights
        loss = np.mean(np.logaddexp(0, logits) - y * logits) + PENALTY * (weights @ weights) / 2
        gradient = (x.T @ (expit(logits) - y)) / len(y) + PENALTY * weights
        return loss, gradient

    fit = minimize(objective, np.zeros(len(columns)), method="L-BFGS-B", jac=True)
    if not fit.success:
        raise RuntimeError(f"Forecast fit failed: {fit.message}")
    return expit((test[columns].to_numpy(dtype=float) / scale) @ fit.x)


def backtest(games, base, task):
    models = {("Benchmark", "Benchmark"): base}
    for metric in METRICS:
        for representation, features in REPRESENTATIONS.items():
            models[metric, representation] = base + [f"{metric}|{feature}" for feature in features]
    game_means = base + [f"{metric}|mean" for metric in METRICS]
    models["Game and drive rates", "Mean"] = game_means
    for sample, label in [("full", "Full"), ("scoring", "Scoring-focused")]:
        models["Game and drive rates", f"Mean + {label.lower()} drive rates"] = (
            game_means + [f"Drive {sample}|{key}" for key in DRIVE_RATES]
        )
    seasons = sorted(games.season.unique())[TRAIN_SEASONS:]
    if not seasons:
        raise ValueError(f"{task} needs at least {TRAIN_SEASONS + 1} seasons.")
    scored = []
    for season in seasons:
        train = games.loc[games.season.lt(season)]
        test = games.loc[games.season.eq(season)]
        for (metric, model), columns in models.items():
            scores = test[["season", "qb_a", "qb_b", "result"]].copy()
            scores["task"] = task
            scores["metric"] = metric
            scores["model"] = model
            scores["p_win"] = fit_predict(train, test, columns)
            scored.append(scores.reset_index())
    return pd.concat(scored, ignore_index=True)


def result_table(scores):
    wins = scores.result.eq("W").astype(float)
    scored = scores.assign(
        brier=(scores.p_win - wins) ** 2,
        log_loss=-np.log(np.where(wins, scores.p_win, 1 - scores.p_win).clip(1e-15, 1)),
    )
    benchmark = scored.loc[scored.metric == "Benchmark"].set_index("game_id").brier
    seasons = sorted(scored.season.unique())
    resamples = np.random.default_rng(2026).integers(len(seasons), size=(3000, len(seasons)))
    season_sizes = scored.loc[scored.metric == "Benchmark"].groupby("season").size()
    denominators = season_sizes.to_numpy()[resamples].sum(axis=1)

    lines = [
        "| Metric | Features | Brier | Log loss | Δ Brier vs benchmark | Δ Brier vs mean (95% interval) |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for (metric, model), rows in scored.groupby(["metric", "model"], sort=False):
        brier = rows.set_index("game_id").brier
        relative_base = "—"
        relative_mean = "—"
        if metric != "Benchmark":
            relative_base = f"{(brier - benchmark).mean():+.4f}"
        if model not in {"Benchmark", "Mean"}:
            mean = scored.loc[scored.metric.eq(metric) & scored.model.eq("Mean")].set_index("game_id").brier
            deltas = brier - mean
            block_sums = deltas.groupby(rows.set_index("game_id").season).sum().reindex(seasons)
            interval = np.quantile(block_sums.to_numpy()[resamples].sum(axis=1) / denominators, [0.025, 0.975])
            relative_mean = f"{deltas.mean():+.4f} [{interval[0]:+.4f}, {interval[1]:+.4f}]"
        lines.append(
            f"| {metric} | {model} | {rows.brier.mean():.4f} | {rows.log_loss.mean():.4f} "
            f"| {relative_base} | {relative_mean} |"
        )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--team-games", type=Path, default=Path("data/team_games.csv"))
    parser.add_argument("--playoff-games", type=Path, default=Path("data/playoff_qb_games.csv"))
    parser.add_argument("--drive-totals", type=Path, default=Path("data/qb_drive_features.csv"))
    parser.add_argument("--report", type=Path, default=Path("docs/qb_forecasts.md"))
    parser.add_argument("--predictions", type=Path, help="Optional CSV with every held-out prediction")
    args = parser.parse_args()

    games = pd.read_csv(args.team_games)
    regular = games.loc[games.season_type == "REG"]
    if regular.empty or not regular[["net_points", "qb_epa", "qb_plays"]].notna().all().all() or not regular.qb_plays.gt(0).all():
        raise ValueError("Regular-season rows need valid net points, QB EPA and QB plays.")
    postseason = games.loc[games.season_type == "POST"]
    seeds = pd.read_csv(args.playoff_games, usecols=["game_id", "team", "seed"])
    postseason = postseason.merge(seeds, on=["game_id", "team"], how="left", validate="one_to_one")
    if postseason.seed.isna().any():
        raise ValueError("Playoff matchups need seeds for both teams.")

    playoff_keys = ["season", "team", "qb_id"]
    drive_totals = pd.read_csv(args.drive_totals)
    playoff_profile = season_features(regular, playoff_keys).merge(
        drive_features(drive_totals, playoff_keys), on=playoff_keys, how="left", validate="one_to_one")
    annual_keys = ["season", "qb_id"]
    prior_profile = season_features(regular, annual_keys).merge(
        drive_features(drive_totals, annual_keys), on=annual_keys, how="left", validate="one_to_one")
    prior_profile["season"] += 1
    tasks = [
        (
            "Playoff wins from the same regular season",
            postseason.merge(playoff_profile, on=playoff_keys, how="left", validate="many_to_one"),
            ["home", "seed_advantage"],
            "Benchmark features are venue and playoff seed difference.",
        ),
        (
            "Regular-season wins from the previous season",
            regular.merge(prior_profile, on=annual_keys, how="left", validate="many_to_one"),
            ["home"],
            "The benchmark uses venue. Each QB's profile follows him if he changes teams.",
        ),
    ]
    report = [
        "# Can regular-season QB buckets predict wins?",
        "",
        "Each forecast uses regular-season summaries for both QBs. The playoff backtest uses the "
        "completed regular season on the same team. The following-year backtest uses the prior "
        "regular season and freezes those summaries for the entire target season. The test uses "
        "the eventual primary QB on each side, defined by the most dropbacks in the target game. "
        "That makes this a backtest conditional on QB identity. A live forecast would need to "
        "identify the starters before kickoff.",
        "",
        f"Both QBs need {MIN_GAMES} regular-season games in the profile window in which they were "
        "the primary QB and took at least half their team's dropbacks. The playoff sample covers "
        "every eligible round and is conditional on reaching that matchup. Net points reflects "
        "team offense, and both EPA measures reflect contributions from the supporting cast.",
        "",
        "The mean is the arithmetic average of game values. The bucket model uses the shares of "
        "games in eight fixed bands, with the dashboard edges for raw net points and total QB EPA. "
        "EPA/play uses the total EPA edges divided by 35 QB plays. The bottom tier is under 16 net "
        "points or negative EPA. The top tier is at least 26 net points, +10 total EPA, or 10/35 EPA/play. "
        "Raw values keep the cutoffs independent of later seasons.",
        "",
        "Game and drive models compare the three game means with and without four drive rates: "
        "points per drive, offensive EPA per drive, QB EPA per drive and QB EPA per play. "
        "The full sample includes kneels in offensive EPA. The scoring-focused sample removes "
        "kneel EPA, kneel-only possessions and possessions starting in a clock-out situation. "
        "Drive rates use observed values from the profile window.",
        "",
        f"Ridge logistic regression fits one row per matchup, using differences between the teams' "
        f"features. Each held-out season trains on all earlier eligible seasons after an initial "
        f"{TRAIN_SEASONS}-season training window. All models within each task score the same games. "
        f"Feature scales are fitted on training games, and the ridge penalty is fixed at {PENALTY}. "
        "Tied target games are excluded from this win/loss backtest.",
        "",
        "Lower Brier score and log loss are better. Negative deltas favor the listed model. "
        "Intervals resample entire held-out seasons in paired comparisons against the same metric's "
        "mean model. Treat them as exploratory given the small postseason sample, repeat QB appearances "
        "across seasons, and the number of comparisons.",
    ]
    predictions = []
    for name, targets, base, description in tasks:
        paired = matchups(targets)
        decided = paired.loc[paired.result.isin(["W", "L"])]
        eligible = decided.dropna(subset=list(paired.filter(like="|").columns))
        scores = backtest(eligible, base, name)
        test_seasons = scores.season.unique()
        available = decided.season.isin(test_seasons).sum()
        test_count = scores.game_id.nunique()
        report.extend([
            "", f"## {name}", "",
            f"{description} Scored {test_count:,} of {available:,} decided games "
            f"from {test_seasons.min()}–{test_seasons.max()} ({test_count / available:.1%} coverage).",
            "", result_table(scores),
        ])
        predictions.append(scores)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text("\n".join(report) + "\n", encoding="utf-8")
    if args.predictions:
        args.predictions.parent.mkdir(parents=True, exist_ok=True)
        pd.concat(predictions).to_csv(args.predictions, index=False)
    print(f"Wrote {args.report}")


if __name__ == "__main__":
    main()
