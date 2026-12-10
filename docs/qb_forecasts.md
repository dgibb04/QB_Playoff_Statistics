# Can regular-season QB buckets predict wins?

Each forecast uses regular-season summaries for both QBs. The playoff backtest uses the completed regular season on the same team. The following-year backtest uses the prior regular season and freezes those summaries for the entire target season. The test uses the eventual primary QB on each side, defined by the most dropbacks in the target game. That makes this a backtest conditional on QB identity. A live forecast would need to identify the starters before kickoff.

Both QBs need 8 regular-season games in the profile window in which they were the primary QB and took at least half their team's dropbacks. The playoff sample covers every eligible round and is conditional on reaching that matchup. Net points reflects team offense, and both EPA measures reflect contributions from the supporting cast.

The mean is the arithmetic average of game values. The bucket model uses the shares of games in eight fixed bands, with the dashboard edges for raw net points and total QB EPA. EPA/play uses the total EPA edges divided by 35 QB plays. The bottom tier is under 16 net points or negative EPA. The top tier is at least 26 net points, +10 total EPA, or 10/35 EPA/play. Raw values keep the cutoffs independent of later seasons.

Game and drive models compare the three game means with and without four drive rates: points per drive, offensive EPA per drive, QB EPA per drive and QB EPA per play. The full sample includes kneels in offensive EPA. The scoring-focused sample removes kneel EPA, kneel-only possessions and possessions starting in a clock-out situation. Drive rates use observed values from the profile window.

Ridge logistic regression fits one row per matchup, using differences between the teams' features. Each held-out season trains on all earlier eligible seasons after an initial 8-season training window. All models within each task score the same games. Feature scales are fitted on training games, and the ridge penalty is fixed at 0.01. Tied target games are excluded from this win/loss backtest.

Lower Brier score and log loss are better. Negative deltas favor the listed model. Intervals resample entire held-out seasons in paired comparisons against the same metric's mean model. Treat them as exploratory given the small postseason sample, repeat QB appearances across seasons, and the number of comparisons.

## Playoff wins from the same regular season

Benchmark features are venue and playoff seed difference. Scored 195 of 221 decided games from 2007–2025 (88.2% coverage).

| Metric | Features | Brier | Log loss | Δ Brier vs benchmark | Δ Brier vs mean (95% interval) |
|---|---|---:|---:|---:|---:|
| Benchmark | Benchmark | 0.2380 | 0.6691 | — | — |
| Net points | Mean | 0.2388 | 0.6708 | +0.0008 | — |
| Net points | Buckets | 0.2448 | 0.6842 | +0.0069 | +0.0060 [-0.0010, +0.0122] |
| Net points | Mean + bottom tier | 0.2396 | 0.6727 | +0.0016 | +0.0008 [-0.0023, +0.0038] |
| Net points | Mean + top tier | 0.2381 | 0.6692 | +0.0001 | -0.0007 [-0.0033, +0.0020] |
| Net points | Mean + buckets | 0.2449 | 0.6843 | +0.0069 | +0.0061 [-0.0009, +0.0122] |
| QB total EPA | Mean | 0.2396 | 0.6724 | +0.0016 | — |
| QB total EPA | Buckets | 0.2471 | 0.6893 | +0.0091 | +0.0075 [-0.0057, +0.0224] |
| QB total EPA | Mean + bottom tier | 0.2407 | 0.6753 | +0.0028 | +0.0011 [-0.0020, +0.0048] |
| QB total EPA | Mean + top tier | 0.2401 | 0.6737 | +0.0022 | +0.0005 [-0.0012, +0.0024] |
| QB total EPA | Mean + buckets | 0.2469 | 0.6887 | +0.0089 | +0.0073 [-0.0061, +0.0219] |
| QB EPA/play | Mean | 0.2397 | 0.6729 | +0.0018 | — |
| QB EPA/play | Buckets | 0.2604 | 0.7341 | +0.0225 | +0.0207 [+0.0067, +0.0379] |
| QB EPA/play | Mean + bottom tier | 0.2412 | 0.6761 | +0.0032 | +0.0014 [-0.0004, +0.0036] |
| QB EPA/play | Mean + top tier | 0.2428 | 0.6805 | +0.0048 | +0.0030 [-0.0011, +0.0082] |
| QB EPA/play | Mean + buckets | 0.2610 | 0.7357 | +0.0230 | +0.0213 [+0.0075, +0.0386] |
| Game and drive rates | Mean | 0.2405 | 0.6749 | +0.0026 | — |
| Game and drive rates | Mean + full drive rates | 0.2425 | 0.6793 | +0.0046 | +0.0020 [-0.0021, +0.0070] |
| Game and drive rates | Mean + scoring-focused drive rates | 0.2415 | 0.6772 | +0.0035 | +0.0009 [-0.0041, +0.0065] |

## Regular-season wins from the previous season

The benchmark uses venue. Each QB's profile follows him if he changes teams. Scored 2,093 of 4,673 decided games from 2008–2025 (44.8% coverage).

| Metric | Features | Brier | Log loss | Δ Brier vs benchmark | Δ Brier vs mean (95% interval) |
|---|---|---:|---:|---:|---:|
| Benchmark | Benchmark | 0.2476 | 0.6883 | — | — |
| Net points | Mean | 0.2362 | 0.6650 | -0.0114 | — |
| Net points | Buckets | 0.2370 | 0.6663 | -0.0106 | +0.0007 [-0.0020, +0.0033] |
| Net points | Mean + bottom tier | 0.2362 | 0.6649 | -0.0114 | -0.0000 [-0.0003, +0.0003] |
| Net points | Mean + top tier | 0.2363 | 0.6652 | -0.0113 | +0.0001 [-0.0000, +0.0002] |
| Net points | Mean + buckets | 0.2368 | 0.6659 | -0.0108 | +0.0005 [-0.0021, +0.0031] |
| QB total EPA | Mean | 0.2373 | 0.6671 | -0.0103 | — |
| QB total EPA | Buckets | 0.2390 | 0.6707 | -0.0086 | +0.0017 [+0.0001, +0.0039] |
| QB total EPA | Mean + bottom tier | 0.2373 | 0.6672 | -0.0103 | +0.0000 [-0.0001, +0.0002] |
| QB total EPA | Mean + top tier | 0.2378 | 0.6681 | -0.0098 | +0.0005 [-0.0002, +0.0014] |
| QB total EPA | Mean + buckets | 0.2389 | 0.6705 | -0.0087 | +0.0016 [+0.0001, +0.0039] |
| QB EPA/play | Mean | 0.2372 | 0.6669 | -0.0104 | — |
| QB EPA/play | Buckets | 0.2387 | 0.6700 | -0.0089 | +0.0015 [+0.0001, +0.0029] |
| QB EPA/play | Mean + bottom tier | 0.2372 | 0.6671 | -0.0104 | +0.0001 [-0.0001, +0.0003] |
| QB EPA/play | Mean + top tier | 0.2374 | 0.6675 | -0.0102 | +0.0003 [-0.0007, +0.0014] |
| QB EPA/play | Mean + buckets | 0.2385 | 0.6696 | -0.0091 | +0.0013 [-0.0001, +0.0028] |
| Game and drive rates | Mean | 0.2360 | 0.6644 | -0.0116 | — |
| Game and drive rates | Mean + full drive rates | 0.2362 | 0.6650 | -0.0114 | +0.0002 [-0.0013, +0.0016] |
| Game and drive rates | Mean + scoring-focused drive rates | 0.2361 | 0.6647 | -0.0115 | +0.0001 [-0.0015, +0.0016] |
