# QB Playoff Statistics

**How good was each quarterback in the playoffs, one game at a time?**

**Live dashboard:** https://dgibb04.github.io/QB_Playoff_Statistics/

The dashboard has **Playoffs** and **Regular season** views. Both offer QB-by-QB bucket tables, raw and era-adjusted net points and QB EPA, consistency splits, game logs, and bucket-based expected wins.

## Why I built this

Arguments about quarterbacks in the playoffs, Peyton Manning vs. Tom Brady above all, usually lean on averages: points per game, passer rating, EPA per play across a playoff career. In a single-elimination format that framing is flawed. A 40-point game in the Divisional round doesn't carry over to the Conference Championship; if the next week is a 13-point game, the season is over. Averaging the two produces a respectable number that describes neither game and hides the one that ended the run. The best game of all time followed by a stinker is still a playoff exit.

What matters in a knockout format is how often a quarterback's play clears the bar needed to win that week, and how often it falls short. So instead of averaging, this project buckets every NFL playoff start since 1999 by how well the quarterback's offense played and asks:

- how often each QB's games land in each tier,
- how often teams win from each tier, and at each level or better / worse,
- whether a QB won more or fewer games than his own play predicts (expected wins).

It started as hand-built tables comparing Manning's and Brady's playoff games by net points. This repo rebuilds that analysis from play-by-play data for every playoff QB since 1999, and reproduces the original tables exactly.

---

## What the numbers measure

The question every metric here answers is **"how good was this QB in the playoffs?"** There are two lenses, each available **unadjusted** (as it happened) or **era-adjusted** (restated to a common league level so different eras compare fairly).

| Metric | What it is | What it removes | What it still includes |
|---|---|---|---|
| **Net points** | Offensive points (offensive TDs + conversions + FGs) minus 7 for each pick-six or QB fumble returned for an opposing touchdown | Defensive and special-teams scores, safeties, and the QB's turnovers returned for touchdowns | The run game, play-calling, and everyone on offense |
| **QB total EPA** | Sum of nflverse `qb_epa` on the QB's dropbacks (passes, sacks, scrambles) and designed runs | Defense, special teams, and the non-QB run game | Receivers, offensive line and scheme on his dropbacks |

**What neither measures:** the quality of the receivers, the offensive line or the offensive scheme. A QB throwing to elite weapons behind a great line gets credit for some of their work; a QB with a weak supporting cast gets blamed for some of theirs. See [Future work](#future-work) for how this could be addressed.

**Expected wins** separates the QB's performance from his **defense, special teams and luck**, but not from his supporting cast on offense.

### Unadjusted metrics

- **`net_points`**: `offensive_points − 7 × (pick6 + qb_fumble6)`.
- **`qb_epa`**: nflverse `qb_epa` summed over the QB's dropbacks and runs.

### Era-adjusted metrics

League scoring and passing efficiency drifted upward over the period, so a raw 24-point game in 2003 is a stronger performance than a raw 24-point game in 2020.

- **`net_points_era`** = `net_points × (mean league PPG across seasons built ÷ that season's league PPG)`, where league PPG is the regular-season average points per team-game. Regular seasons averaged about **21.0** points per team-game in 1999–2007 and about **22.6** from 2008 on (peak 24.8 in 2020). About 15% of playoff games change bucket under the adjustment.
- **`qb_epa_era`** = `qb_epa − qb_plays × (that season's league regular-season QB EPA per dropback − its mean across seasons)`. League EPA per dropback ranged from about −0.005 (1999) to +0.082 (2020), worth up to roughly ±2 EPA per game.

The adjustments use regular-season league averages (hundreds of games per season) rather than playoff averages (11–13 games per season), which are too noisy.

---

## Method

1. **Data:** [nflverse](https://github.com/nflverse/nflverse-data) play-by-play (1999 onward) and schedules.
2. **Which QB:** for each team in each playoff game, the player with the most dropbacks. This automatically drops Brady's 2001 AFC Championship, where Bledsoe had more.
3. **Scoring split:** every scoring play is attributed as offensive (TDs on run/pass plays by the offense, their extra points / two-point tries, made field goals) or non-offensive (defensive and special-teams TDs and their conversions, safeties, defensive two-point returns). Safeties go to whichever team's score went up (usually the defense; occasionally the listed offense, when possession changed on the play, e.g. a muffed punt downed in the end zone). **Every team's offensive + non-offensive points reconcile exactly to its final score, in every regular-season and playoff game;** the build fails otherwise.
4. **Buckets:**
   - Net points: `36+`, `31–35`, `26–30`, `21–25`, `16–20`, `11–15`, `6–10`, `5 or fewer` (can be negative after a turnover touchdown).
   - EPA: 5-point bands from `below −10` to `+20 or more`.
   - *Top tier* = the three highest buckets (26+ net points / +10 EPA); *bottom tier* = the three lowest (15 or fewer / below 0).
5. **Expected wins:** for each bucket, `games in bucket × the field's win % in that bucket` (same rounds, seasons and metric), summed. Wins over expected across all QBs sums to zero by construction.

### Verification

The bucket counts reproduce the original hand-built tables exactly, for example:

| Net points | Manning (27 games) | Brady (47 games) |
|---|---|---|
| 36+ | 3 games, 3-0 | 7 games, 7-0 |
| 31–35 | 1, 1-0 | 10, 9-1 |
| 26–30 | 2, 2-0 | 8, 6-2 |
| 21–25 | 5, 4-1 | 8, 7-1 |
| 16–20 | 8, 3-5 | 6, 3-3 |
| 11–15 | 4, 1-3 | 7, 2-5 |
| 6–10 | 1, 0-1 | 1, 0-1 |
| 5 or fewer | 3, 0-3 | 0 |

`tests/smoke.js` checks these against the live dashboard code on every deploy.

---

## The dashboard

Use **Regular season** at the top of the dashboard to select the regular-season game log. Type a QB's last name in the quarterback fields to search, including QBs with a single game. The regular-season view uses the same bucket edges and field calculations, with a week filter and explicit ties. Its win percentages divide wins by all games, so ties contribute zero wins. The regular-season game log is paginated. Expected titles and standard passing and rushing box scores are available in the playoff view.

QB Profile shows NFL headshots and short bios from nflverse player data, matched by player ID. Each refresh looks up bios for QBs in both game logs. The profile uses initials when a headshot is unavailable and lists teams from the selected season type.

The playoff QB profile opens **Playoff runs**. Compare seasons by recency, wins, QB EPA per game, net points per game, or the current simulation’s modeled title chance. The title leaderboard links directly to a run. The game chart supports raw and era-adjusted EPA and net points, plus QB EPA per play. Expand archive win rates in the game table to see how often teams won with that level of raw QB EPA or net points. The selected season and chart metric are saved in the URL.

The URL captures the selected view, quarterbacks, and filters. Open QB profile, QB comparison, Single season, Multi-season, or All QBs from the top navigation. The season tabs let you choose one QB, two QBs, or the whole field. Each view shows the controls it uses. League charts and leaderboards appear in the all-QB scope. Player views show the selected QB or comparison, with bios only on QB Profile.

**Game buckets tab**
- **Head to head:** per-bucket games, record, win % and the field's win % in that exact bucket, plus ↑ *at this level or better* and ↓ *at this level or worse*: share of games, W-L and win %, each beside the same figure for the whole field.
- **Season by season:** compare playoff records, average performance, and standard box-score totals and rates by year. The regular-season baseline table shows the inputs and per-game estimate used by the title model for each selected quarterback.
- **Win rate by bucket:** all QBs as bars, the two selected QBs as dots.

**Consistency tab**
- **Leaderboard:** share of each QB's games in the top and bottom tiers, and his record in each.
- **Wins vs losses:** averages, pick-sixes, tier shares and best/worst games, split by result.

**Trait rankings tab**
- Rank QBs by the share of games above a custom cutoff or in any individual bucket. The table shows all eight bucket shares alongside the cutoff share. **Cutoff only** shows a compact ranking with matching game counts.
- Use **Multi-season** to rank QBs across a range such as 2010–2015. Choose regular-season or playoff games, raw or era-adjusted net points or EPA, and a minimum game count.

**Game log tab**
- Sortable raw and era-adjusted net points and QB EPA, with conventional passing and rushing box scores, per-game averages, and passing rates in a collapsed section.

**Expected wins tab**
- Per-bucket actual vs expected wins and win %, with totals.
- Leaderboard sorted by expected win % (how good his play was), with wins over expected, per 10 games and win % over expected (what his team and luck added; not a QB ranking).

**Expected titles tab** (the simulation data loads when this tab opens or when ordering a profile by modeled title chance)
- The simulation metric selector offers era-adjusted net points and era-adjusted QB EPA. The other selectors control which rounds to project, how to project performance, and how to draw opponents. The default uses actual games when available, playoff self, and bracket-aware draws.
- QB A vs QB B: schedule-adjusted and as-played expected win %, expected vs actual titles and Super Bowl trips, chance of at least his actual titles, ring-distribution bars, and a season-by-season table of round win chances (actual vs projected rounds marked).
- The playoff run leaderboard covers the selected season, range, or full archive. It opens with the highest title chances first. Sort by any column and filter by actual title outcome. All seasons also offers the career leaderboard.
- The career leaderboard is sorted by **schedule-adjusted expected win %** (each game restated against an average playoff defense, neutral site), with as-played and actual win %, wins over expected, expected and actual titles, and the chance of at least his actual titles.
- The “How to interpret the simulation” section covers limitations: not separated from receivers / line / scheme; the playoff gap doesn't repeat (playoff self describes, season form predicts); opponents drawn from a pool rather than that season's bracket; own team set to an average playoff team; independent simulations can yield expected-title totals that differ from the number of seasons.

The top-level **Glossary** tab explains the stats, era adjustments, win model, and simulation settings. **ML explorations** records the planned QB consistency and playoff forecasting experiments. **Future work** also covers supporting-cast adjustments, bracket simulation, and uncertainty estimates.

---

## Repository layout

```
scripts/build_playoff_qb_logs.py   builds the data from nflverse (Python)
scripts/build_regular_season_dashboard.py  packs regular-season rows from data/team_games.csv for the dashboard
scripts/run_qb_forecasts.py        backtests regular-season averages and bucket shares against future wins
scripts/nflverse_cache.py          downloads nflverse files once into data/cache/ (gitignored)
scripts/sim/                       expected-titles simulation modules (data, seeds, ratings, validation)
scripts/run_simulation.py          simulation entry point; writes docs/validation.md
data/playoff_qb_games.csv          one row per team's primary QB per playoff game
data/team_games.csv                every regular-season and playoff team-game (win-model training data)
data/team_ratings.csv              regular-season team ratings per team-season (opponent-adjusted)
data/build_report.json             reconciliation, seed and rating checks, read by the validation report
data/winprob_model.json            win-probability model: terms, coefficients, σ, own-team baselines
data/winprob_coefficients.csv      margin-model coefficients, full fit + every leave-one-QB-out fit
data/winprob_playoff_predictions.csv  held-out P(win) for every playoff team-game, both metrics
data/projections.csv               season form / playoff self / own-games projections per QB-season
data/projection_residuals.csv      league-wide playoff residual pools (one per metric)
data/simulation_qb.csv             expected vs actual titles per QB × metric × mode × projection × opponents
data/simulation_seasons.csv        round-by-round win and title probabilities per QB-season
site/data/simulation_bracket.json  the same, compact, for the dashboard: bracket-aware opponents (default)
site/data/simulation_pool.json     the same with opponents from any team in the round (comparison)
data/schedule_adjusted.csv         schedule-adjusted and as-played expected win % per QB, both metrics
docs/simulation_spec.md            agreed design for the expected-titles simulation
docs/validation.md                 generated validation report
site/                              the static dashboard deployed to GitHub Pages
  index.html, style.css, app.js
  data/playoff_qb_games.json       same rows the dashboard reads
  data/regular_season_qb_games.json  compact regular-season rows, loaded when that view opens
tests/smoke.js                     headless check of the dashboard (Node + jsdom)
.github/workflows/pages.yml        test + deploy on push; yearly data refresh
```

## Running it locally

```bash
# rebuild the data. The first run downloads ~530 MB of play-by-play into data/cache/
# (about a minute); later runs reuse it and take ~25 s. --refresh-cache re-downloads.
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/build_playoff_qb_logs.py            # defaults to 1999 → latest completed season
python scripts/build_regular_season_dashboard.py  # use the checked-in team games to build without downloads
python scripts/build_qb_profiles.py                # refresh profile metadata from nflverse
python scripts/build_qb_boxscores.py               # match nflverse box scores to playoff QB-games

# expected-titles simulation (~1 minute): writes docs/validation.md, data/winprob_*, data/projections.csv,
# data/simulation_*.csv and site/data/simulation_{bracket,pool}.json; exits non-zero only on a hard failure
python scripts/run_simulation.py

# Compare averages and bucket shares on held-out seasons using the checked-in game logs
python scripts/run_qb_forecasts.py

# view the dashboard (it fetches its JSON, so it needs a local server)
python -m http.server -d site 8000                  # then open http://localhost:8000

# run the smoke test
cd tests && npm install && npm test
```

## Deployment and data refresh

`.github/workflows/pages.yml` smoke-tests and deploys `site/` on pushes to `main`. The Thursday refresh is scheduled for 15:17 UTC, after nflverse's midweek corrections. A second trigger at 22:43 UTC checks whether the primary run succeeded that day and runs the refresh if needed. The refresh rebuilds the games from seasons newer than the archive using completed regular-season scores and fresh play-by-play, updates QB bios, and redeploys when those files change. The weekly build reuses the archived seasons and their era reference. The dashboard marks the newer seasons as provisional while their league averages and stats can still change.

The full refresh on February 25 and March 10 moves newly completed seasons into the archive once the Super Bowl is final and rebuilds the playoff data and models. In GitHub Actions, select **Run workflow** with **Refresh the regular-season dashboard and QB bios only** for a manual Thursday-style update. With the regular-season-only option off, **Rebuild the data from nflverse before deploying** runs the full refresh.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions.**

## Data dictionary (`data/playoff_qb_games.csv`)

| Column | Meaning |
|---|---|
| `season`, `gameday`, `round`, `round_num` | Season year, date, round name, round number (1 WC, 2 DIV, 3 CON, 4 SB) |
| `game_id`, `qb`, `qb_id`, `team`, `opponent`, `result` | Identifiers and W/L |
| `team_points`, `opp_points` | Final score |
| `offensive_points`, `non_offensive_points` | The scoring split described above; they sum to `team_points` |
| `pick6`, `qb_fumble6` | Pick-sixes thrown; QB fumbles returned for opposing TDs |
| `net_points`, `net_points_era`, `league_ppg` | Net points, era-adjusted net points, league regular-season points per team-game |
| `qb_epa`, `qb_epa_era`, `league_epa_per_db` | QB EPA, era-adjusted QB EPA, league regular-season QB EPA per dropback |
| `qb_epa_per_play`, `qb_plays`, `dropbacks` | Efficiency and volume |
| `team_dropbacks`, `dropback_share`, `partial_game` | Team dropbacks (all QBs), the main QB's share, and whether it was under 75% (he left or entered mid-game) |
| `seed`, `opp_seed`, `site`, `entry_round` | Playoff seeds (official from 2002; derived from the bracket for 1999–2001), home / away / neutral, and the round the team entered (1 Wild Card, 2 bye) |

`data/team_games.csv` has the same metrics for every regular-season and playoff team-game, plus team-level versions: `team_qb_epa` / `team_qb_epa_era` (every QB who dropped back) and `team_net_points` / `team_net_points_era` (offensive points − 7 × (team_pick6 + team_qb_fumble6), with fumbles charged to any QB who dropped back for the team that game). `data/team_ratings.csv` holds per-team-season regular-season ratings (ridge regression, opponent-adjusted; see `scripts/sim/ratings.py` for definitions and `docs/validation.md` for checks).

---

## Future work

### Regular-season forecasting backtests

The [forecast report](docs/qb_forecasts.md) compares mean performance, complete bucket distributions, and the share of low- or high-tier games for net points, QB total EPA, and QB EPA per play. It also tests whether full or scoring-focused drive rates add predictive value beyond the game averages. Both the same-season playoff and following-year regular-season backtests train on earlier seasons. Use `--predictions` with an output CSV path to inspect individual held-out predictions.

In the initial backtest, prior-season averages improved next-year win forecasts over venue alone. Adding the share of low-tier games produced no clear improvement over the average on either target. In the smaller playoff backtest, venue and seed difference had the lowest Brier score. The results apply to games where both eventual primary QBs had enough regular-season history to build a profile.

### Drive EPA exploration

Open **Drive research** in the playoff or regular-season dashboard. Pick **All QBs** for the league distribution and a per-QB bucket table, or select one or two quarterbacks. Each bucket counts QB-games using the rate across the quarterback’s matching drives in that game. The drive archive covers completed seasons. It loads when the workspace opens.

**Graph explorer** has its own workspace and shares the drive and game filters. Choose preset age or starting-win-probability brackets, or enter inclusive custom bounds. Age is measured in completed years on game day. A numeric age filter excludes unknown ages. Either axis can show drive efficiency, touchdown or scoring-drive percentage, drive volume, full-game performance, or final results. Each point averages the same qualifying QB-games for both axes. Colors use the franchise with the most regular-season appearances in the archive. QB names, game-count sizing, and the unweighted linear fit can be toggled. The table sorts by either axis, sample size, team, or name. Export the drive leaderboard or plotted data as CSV, or download the graph as an SVG. The browser aggregates archived data and the adjusted drive benchmarks are fitted offline.

The full and scoring-focused summaries show points per drive, offensive EPA per drive, QB EPA per drive, and QB EPA per play. Offensive points cover touchdowns, their successful conversions, and made field goals. A kick-only possession is included and has zero scrimmage EPA. QB metrics use recorded EPA on plays attributed to rostered QBs or primary QBs in the game archive. For the team metrics, a handoff-only drive can be attributed when the team used one identifiable QB in the game. The league row includes unattributed possessions.

The adjusted figures subtract each drive's expected result and add back the archived regular-season average for the metric and sample. Separate models for the full and scoring-focused samples use drive-start win probability, time, field position, margin, down, and defensive timeouts. They fit within season on regular-season games in other folds, group folds by game, and estimate a shrunk opposing-defense effect from those same training games. The summary weights QB EPA per play by QB plays. The game bucket table calculates the rate within each game and weights each eligible QB-game equally. The adjustment is a retrospective benchmark for the drive tab. The annual full refresh rebuilds the drive archive along with the game logs.

```sh
python scripts/build_drive_dashboard.py
```

To inspect individual drives or test a different win-probability cutoff locally:

```sh
python scripts/run_drive_epa.py 2025 --season-type POST --out data/cache/drive_epa_2025_playoffs.csv
```

The script classifies possessions using the offense's situation-only win probability at the first snap. The default split is 5% or lower, between 5% and 95%, and 95% or higher. The summary shows all drives and fourth-quarter starts. Use `--blowout 0.90` to test a wider definition.

The full view includes kneels in offensive scrimmage EPA. The scoring view removes kneel EPA, kneel-only possessions, and fourth-quarter possessions where a leading offense could run out the clock from its first snap. The clock test allows a 40-second interval after each down that preserves possession and gives the defense one stoppage per remaining timeout. It uses only information available before the drive. The script labels kneels after the last non-kneel play of each quarter or overtime period separately from other kneels.

In both views, QB EPA per drive sums the attributed QB's dropbacks and runs on possessions with one identifiable QB taking an eligible play. The drive counts show how often this QB-specific measure is available, especially when teams protect leads with handoffs. Both views are descriptive and use raw EPA.

### Planned ML explorations

1. **Is consistency a repeatable career trait?** Split each QB's career regular-season games across the archived seasons into two roughly equal sets. Keep both sides of each NFL matchup in the same set. Build two profiles from the first half, one using the QB's average and one using his bucket shares. Compare how well they predict bottom-tier games in the same held-out half, then swap halves and rebuild the profiles. Also test the average plus the bottom-tier share to see whether a QB's bad-game rate carries over beyond what his average already predicts. Exclude each game's own performance from its predictors. Use earlier and later career games as a chronological check, and report uncertainty so a small or noisy difference stays inconclusive. A repeatable signal may include effects from the QB's team and supporting cast.
2. **Do regular-season buckets improve playoff forecasts?** Build each pregame QB profile from that season's completed regular-season games and freeze it before the playoffs. Train on earlier postseasons and score later ones. Use the same league sample, matchups, model family, and venue and seed controls for each version.

**Comparison.** Freeze a versioned dataset of completed seasons and save the split assignments. For net points and QB EPA, compare the average, a distribution of bucket shares, and the average plus the bottom-tier share. The last comparison tests whether bad-game frequency adds information once the average is known. Report Brier score and log loss on the same held-out games, with uncertainty across seasons.

**Bucket width.** Start with three broad tiers and the dashboard's eight buckets. Include a single bottom-tier share as the simplest consistency feature. Try narrower bands as a sensitivity check and choose any tuned cutoffs on training seasons. Keep the dashboard's display buckets available for descriptive analysis.

### Expected titles simulation (built; on the dashboard's Expected titles tab)
How many titles each QB "should" have won given how he played, separating his play from his **defense, special teams and luck** (not from his receivers, line or scheme). Design and every decision: [`docs/simulation_spec.md`](docs/simulation_spec.md); checks and numbers: [`docs/validation.md`](docs/validation.md). In short:

- **Win model:** margin regression on 14.5k regular-season and playoff team-games (team QB EPA or team net points, era-adjusted; opponent offense; site; own defense, special teams and run game set to an average playoff team). P(win) = Φ(margin / σ), with a wider σ for playoff games. Each QB is judged by a model fitted without his games.
- **Projections:** season form (shrunk regular-season form, opponent-adjusted), playoff self (season form + credibility × his career playoff gap, k = 8; describes rather than predicts) and his own playoff games (simple cross-check).
- **Simulator:** Mode A uses his actual games and projects the rounds after elimination (and games he started only partly); Mode B projects every round. Opponents are real teams drawn by bracket structure (default) or from every team that reached the round (comparison). Headline: **Mode A + playoff self**, both metrics.
- **Headline QB ranking: schedule-adjusted expected win %**: each playoff game restated against an average playoff defense and converted with the win model at a neutral site (`data/schedule_adjusted.csv`).
- Outputs: `data/projections.csv`, `data/simulation_qb.csv`, `data/simulation_seasons.csv`, `site/data/simulation_bracket.json`, `site/data/simulation_pool.json`.

The design is frozen; new ideas go below.

**Ideas raised during the build (not in the current design):**
- **One shared bracket per season**: fixes the independence excess (QBs are currently simulated independently, so expected titles sum to about 30 for QB EPA vs 27 seasons). Opponent draws already follow the bracket structure by seed (bracket-aware default), but from a pool of real teams across seasons rather than that season's field.
- **A pairwise game model** (both teams' win chances summing to 1 by construction) if the QB EPA Wild Card pattern (pair sums ≈ 1.04) persists in future seasons.
- That season's actual bracket instead of a pool of opponents; bootstrap model-uncertainty ranges; active-QB projections; a per-drive performance measure; a "with his real team" variant.

### Supporting cast (receivers, offensive line, scheme)
Any adjustment must be **symmetric**: a QB with an elite supporting cast should be marked *down*, not only credited for its weak spots.

- **With-or-without-you:** how his receivers produced with other QBs (before he arrived, after they left, with backups).
- **Receiver pedigree:** draft position, Pro Bowls and career value as a cheap quality proxy.
- **Pass protection proxies:** team sack rate (partly the QB's fault), and Next Gen Stats time to throw (2016+).
- **FTN charting (2022+):** drops, catchable-ball rate, QB-fault sacks, pass-rush counts.
- **PFF team grades (2006+):** team pass-block and receiving grades (paid; PFF+ annual), as season-level covariates. A possible later upgrade.
- **QB vs team-season effects** estimated jointly from regular-season data, identified where the cast changed around the QB (e.g. Manning IND → DEN, Brady NE → TB).

### Other
- **Opponent adjustment:** subtract the opposing defense's regular-season EPA allowed per play.

### Considered and rejected
- **Raw air EPA:** nflverse assigns incompletions and interceptions their *hypothetical* air value (average +0.89 per incompletion and +1.30 per interception in playoff games), so summing it rewards deep misses; it correlates *negatively* with winning in playoff games (−0.13). It also doesn't exist before 2006.
- **EPA minus receivers' YAC over expected:** charges receivers for after-catch shortfalls without crediting them for getting open, and nflverse's expected-YAC model uses only situation (air yards, field position, down and distance, middle vs outside, QB hit, roof, era), not separation, ball placement or scheme. It systematically rewards QBs with elite receivers.

---

## Credits

Data from [nflverse](https://github.com/nflverse) (play-by-play via nflfastR models and schedules). Please credit nflverse if you reuse the data.
