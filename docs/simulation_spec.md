# Expected titles simulation — specification

Status: agreed design, not yet built. Every decision below was made deliberately; the evidence behind each is recorded so it can be revisited with data rather than re-argued. Numbers marked *(quick test)* came from exploratory checks on playoff data with simple proxies; the build must re-run them with the full design and report the results in the validation report.

## 1. Purpose

Answer **"how good was this QB in the playoffs?"** in championship terms: given how a quarterback played, how many titles should he have won, separating his play from his **defense, special teams and luck**. It does **not** separate him from his receivers, offensive line or scheme (see README → Future work); every output must say so.

Playoffs are single elimination, so outcomes are evaluated per game and per run, never as averages.

## 2. Scope

- Every playoff QB, seasons 1999 → latest completed season (same rows as `data/playoff_qb_games.csv`).
- **Two metrics, built as fully parallel versions:** QB EPA (game total) and net points. Both **era-adjusted** (`qb_epa_era`, `net_points_era`) throughout the simulation.
- **Two modes, reported side by side:**
  - **Mode A — actual play:** games he actually played use his real performance; rounds after his elimination use a projection.
  - **Mode B — season form:** every round uses a projection.
- **Three projections**, all computed (section 6).
- Default dashboard view: **Mode A + "playoff self" projection.**
- **Scope (decided before phase 3):** the **headline output is Mode A + playoff self, for both metrics**. The own-playoff-games projection is the simple cross-check. Season form and Mode B are computed and saved as secondary outputs with light validation, and are available behind a selector on the dashboard.
- **Stop rules (from phase 3 on):** only hard failures stop the build: reconciliation errors, missing or broken data, crashes, or a projection/simulation producing impossible values (non-finite, probabilities outside [0, 1], negative expectations). Statistical checks are reported diagnostics in the validation report; a narrow miss gets the keep-or-drop rule and a note, not a stop.
- **Design freeze after phase 3:** no new adjustments. Anything new goes to README → Future work.

## 3. Team ratings (regular season only)

Ratings for every team-season from **regular-season** play-by-play only. Playoff games are **never** used to build ratings (a Super Bowl defense's playoff numbers are dragged down by facing the other conference's best offense; regular-season schedules are broad enough to separate offense from defense). Playoff games are the test set.

- **EPA ratings:** ridge regression over every regular-season play: `epa ~ offense_team_season + defense_team_season + home`, giving each team-season an offensive and a defensive rating per play (opponent-adjusted). Also derive a **run-game rating** (offense, rushing plays only) and a **special-teams** rating.
- **Points ratings** (for the net-points version): the same idea on drive/game points — opponent-adjusted offensive points per game (net of defensive/ST scores and QB turnovers returned for touchdowns) and defensive points allowed per game.
- Era adjustment consistent with the existing columns.
- **Diagnostic (not a pass/fail gate):** how much of the average regular-season → playoff drop in QB performance the opponent adjustment removes; the remainder is the league-wide playoff shift (section 6). *(quick test: raw drop ≈ −0.06 EPA per dropback game-weighted, ≈ −0.10 unweighted across QB-seasons)*
  - *Decision (phase 1 review):* originally a check that the drop should "mostly disappear". The full design reproduces the raw drop (−0.057 / −0.096) but the adjustment removes only about half of it (48% on first games, 49% on all games, 27% across QB-seasons), so it is reported as a diagnostic instead. The QB-season and all-games averages are distorted by elimination: one-and-done runs (45% of QB-seasons) average −0.154 per dropback after adjustment, four-game runs +0.091.
- **Penalties:** ridge penalties chosen per rating model by within-season cross-validation (folds by game), reported in the validation report. Revisit the defensive-rating penalty only if phase 2 calibration shows games against strong defenses are mis-predicted.

## 4. Win-probability model

Purpose: P(win | QB performance, opponent, site), with the QB's own team set to an average playoff team.

- **Engine: margin model.** Regress final point margin on the inputs; P(win) = Φ(predicted margin / residual SD). **Logistic regression** on W/L with the same inputs is the cross-check; flag any meaningful disagreement.
  - *(quick test, leave-one-season-out Brier on 618 playoff team-games)* — QB EPA: buckets 0.197, logistic 0.188, logistic+spline 0.187, probit 0.188, margin 0.187. Net points: buckets 0.175, logistic 0.168, spline 0.168, probit 0.168, margin 0.167. Smooth models all beat buckets and tie each other; margin chosen for interpretability (everything in points). Spline added nothing → no spline unless the full data shows curvature. Residual margin SD ≈ 10.4 points after net points + defense.
- **Inputs:**
  - QB performance in the game (era-adjusted game total: `qb_epa_era` or `net_points_era`).
  - Opponent offensive rating (sets the bar).
  - Site: home / away / neutral (Super Bowl neutral).
  - **Controls** (fitted, then **set to the average playoff team** at prediction time): own defense rating, own special-teams rating, and — **EPA version only** — own run-game rating (net points already contains the run game).
  - A playoff indicator; keep a playoff-specific adjustment only if the data supports it.
- **Not inputs:** QB identity (never); opponent defense (its effect flows through the QB's performance — including it would double count); round (difficulty should come from the opponent rating — test whether round adds anything, keep only if it does).
- **Training data:** regular season + playoffs together, 1999 → latest (~14k team-games), with the playoff indicator. Ties = 0.5.
  - **EPA version uses the team's total QB EPA** in each game (every QB who dropped back, era-adjusted), not only the main QB's, so games where the starter left aren't under-measured. Net points is already team-level. See section 7a.
- **Control baseline = average playoff team, not league average.** *(quick test)* With league-average own defense, P(win) at +10 QB EPA drops from 71% to 65% and at 26 net points from 68% to 61%, because playoff teams' defenses average ~2–3 pts/game better than the league.
  - *(quick test)* QB performance barely correlates with own defense quality (r = 0.08 EPA, 0.03 net points); the control changes the QB coefficient by only 3–6%, but it makes the baseline explicit and enables a later "with his real defense" variant.
- **Leave-one-QB-out:** when producing any number for a QB, use a win model fitted **without that QB's games**, so he's judged against a curve he didn't help build. *(quick test: removing Brady's games moved the curve ~0.5 pp and his expected wins by 0.15–0.25.)*
- **Playoff-specific spread (decision, phase 2 review).** The first build failed net-points calibration (Hosmer–Lemeshow p = 0.027) because held-out playoff margins are ~10% more spread out than the all-games σ, with mean residual ≈ 0. The fitted coefficients (predicted margin μ) are kept as they are and playoff games use their own σ: P(win) = Φ(μ / σ_playoff).
  - σ_playoff estimated two ways per metric: (a) **from margins** (primary): residual RMS of playoff margins around leave-one-season-out predictions; (b) **from outcomes**: one-parameter maximum-likelihood σ for the actual playoff results given the held-out predicted margins. Use (a) unless they differ by more than 10%; if they do, report and stop (don't pick one).
  - Keep σ_playoff for a metric only if a variance test (playoff vs regular-season held-out residuals, clustered by game) gives p < 0.05 **and** held-out playoff Brier doesn't get worse; each metric tested separately. If it's kept for one metric but not the other, report and stop.
  - If kept, σ_playoff is used for every playoff prediction, including simulated rounds (section 8). In validation each season's σ_playoff is estimated without that season (nested hold-out); in leave-one-QB-out fits, without his own playoff games.
- **Optional terms (criterion, phase 2):** keep a term (playoff indicator, round, spline) only if its cluster-robust Wald test (clusters = games) has p < 0.05 **and** it does not worsen the leave-one-season-out playoff Brier score.
- **Validation (must pass before use):**
  - Leave-one-season-out predictions for playoff games; calibration by probability band.
  - Must beat the current bucket method (field win % by bucket) on playoff Brier score; if not, report it and keep buckets.
  - With own team at playoff average, total expected wins across all QBs ≈ actual wins.
  - **Pass criteria (phase 2):** beat buckets on leave-one-season-out playoff Brier; calibration slope (actual results regressed on held-out predicted log-odds, clustered by game) with a 95% CI that includes 1, reported with Hosmer–Lemeshow (10 bands, df = 8, pass at p ≥ 0.05); total expected wins within 2 SD of actual (SD = √Σp(1−p)); logistic cross-check agrees with the margin model (Brier gap ≤ 0.002 and mean |Δp| ≤ 2 pp) **in the configuration that's actually used**: with σ_playoff kept, the logistic gets the equivalent playoff adjustment, a single playoff-only scale factor on its log-odds fitted on held-out playoff outcomes (nested by season, per metric), and its calibration slope is reported too; the comparison with no playoff adjustment on either engine (margin with the all-games σ vs unscaled logistic) is reported as information only; games against the strongest-defense quintile not under-predicted (z < 2; if they are, revisit the ridge penalty on defensive ratings).

## 5. What "performance" means

- **Game-total QB EPA** (not per play). Per-play rates over-credit explosive offenses (a 1-play TD outscores a 10-play TD drive per play, though both add similar total EPA). Total EPA matches the dashboard. Game-script effects (losing teams pass more: dropbacks vs winning r = −0.35) are absorbed consistently because both the win model and the projections use actual game totals.
- **Net points** as already defined (offensive points − 7 × (pick-sixes + QB fumbles returned for opposing touchdowns)).
- A per-drive measure is **future work**, not this build.

## 6. Performance projections (QB identity belongs here, by design)

All three produce a distribution of the QB's game performance for a given QB-season, round and opponent. They share the opponent shift and are converted to win probability by the same section-4 model, so they differ **only** in how his game is drawn.

### 6.1 Season form
- Opponent-adjusted **regular-season QB EPA per game** (EPA version) / team opponent-adjusted offensive points per game, net of QB turnovers returned for touchdowns (net-points version). Built from **team-level** values (team total QB EPA, team net points; era-adjusted) in games where he had ≥ 50% of team dropbacks, matching the win model's input (decision, phase 2 review).
- Exclude regular-season games where he wasn't the main QB (under 50% of team dropbacks: rested or injured).
- Shrink toward the league average according to sample size, with the weight **estimated from the data** (empirical Bayes). No recency weighting by default; test late-season weighting in validation.
- Plus the **league-wide playoff shift** (re-estimated after opponent adjustment), estimated from the **first playoff game of each run only** (opponent-adjusted, partial games excluded), separately for each metric. How long a run lasts depends on how the QB played, so averages over all games or QB-seasons mix the shift with elimination; every run's first game is played regardless. Report the all-games figure alongside.
  - **Measured against the shrunk season form** (decision, phase 3): the phase 1 figures (EPA −0.020 per dropback, net points −0.62 per game) were measured against the *unshrunk* regular-season form, so they include regression to the mean (playoff teams qualify partly on lucky regular seasons), which the shrinkage already removes. Adding them to the shrunk form would double-count it (projections ≈ 0.8 EPA / 0.9 net points per game too low). The shift is re-measured as playoff performance minus the shrunk season form, same rule; **keep-or-drop: if it isn't distinguishable from zero (p ≥ 0.05) it is set to zero for that metric**, and the result is recorded in the validation report. *(Phase 3 result: QB EPA −0.36 ± 0.48 per game, p = 0.45; net points +0.21 ± 0.54, p = 0.69. **Both set to zero.**)*
- Data note *(quick test)*: same-season regular-season form predicts playoff EPA per dropback with r = 0.33; career playoff history in other seasons only r = 0.11.

### 6.2 Playoff self (default)
- Season form **+ credibility × his own average playoff gap** (his playoff performance relative to his season form, beyond the league-wide shift), opponent- and era-adjusted.
- Credibility = n / (n + k), n = his playoff games, **k = 8** (tunable; state it in outputs). Manning (27 games) ≈ 77% weight on his playoff gap; a 3-game QB ≈ 27%.
- Built as a gap on top of season form so the career arc is preserved (2015 playoff Manning starts from 2015 Manning).
- **Stated limitation:** a QB's playoff-vs-regular-season gap has not repeated across seasons in this data *(quick test: r = −0.01 across 273 QB-seasons; −0.02 for QBs with 3+ other seasons)*. Playoff self **describes** how he played in the playoffs; season form **predicts**. The validation report must re-estimate this and report the data-optimal weight (expected ≈ 0) alongside the chosen k.
- Context *(quick test)*: Manning's raw playoff drop vs his regular seasons ≈ −0.14 EPA/dropback across 15 runs vs a league norm ≈ −0.10 (≈ −1.6 EPA/game extra); Brady ≈ −0.05. Re-check after opponent adjustment — Manning's losses skew toward elite defenses.

### 6.3 Own playoff games (simple)
- Resample **his own real playoff games** (whole rows, so EPA and net points stay paired), era-adjusted, **no opponent adjustment** of the pool itself (stated limitation).
  - **Opponent swap (bug fix, phases 3–4 review):** his real games already reflect the defenses he faced, so adding the full opponent shift on top double counted. A game played against defense X, used against simulated opponent Y, is shifted by (rating_Y − rating_X), scaled like the opponent shift (EPA: × his typical plays; net points: points-allowed rating).
- Weight each game by **½^(|season − S| / H)**, **H = 3** seasons. Historical seasons draw from **both** directions; projections for active QBs' future seasons use **past only**.
  - Effective sample at H = 3: Manning 2009 ≈ 20 games, Manning 2015 ≈ 14, Brady 2016 ≈ 30, Mahomes 2025 ≈ 18, Allen 2025 ≈ 13.
- QBs with **fewer than 6** playoff games show "too few games" (no padding).
- Exclude flagged partial games (section 7).
- Compare with playoff self; flag QBs where they diverge materially.

### 6.4 Shared pieces
- **Opponent shift:** add the opponent's defensive rating (EPA: per-play rating × his typical plays; points: points-allowed rating).
- **Spread: resample real league-wide residuals** (actual minus expected, from all playoff games), not a normal curve. The pool is centred on zero (implementation note), so the projection's location is exactly season form + shift (+ playoff gap) and the pool supplies only the shape. *(quick test)* residual SD ≈ 9.7 EPA/game, skew −0.42: games 20+ EPA below expectation occur 3.6% vs 2.0% under a normal; 95th percentile +13.5 vs +16 normal. Separate residual pools for the two metrics.
- **Independence:** games within a run are independent given form *(quick test: consecutive-game residual correlation r = −0.005, n = 273)*.
- **Own defense / special teams / run game:** average playoff team in **all** modes and projections (keeps outputs QB-only, consistent with the Expected wins tab).

## 7. Data additions to `scripts/build_playoff_qb_logs.py`

- Each QB's **share of team dropbacks** in the game; flag games where the main QB had < 75% (`partial_game`). Partial games are handled as in section 7a (Mode A uses his projection, flagged on the dashboard) and are excluded from estimating playoff self and from the own-playoff-games pool.
- **Seed** and **site** (home/away/neutral) for every playoff game; **entry round** for every playoff team-season. Seeds: official (nflverse/nfldata standings) from 2002; derived from the bracket for 1999–2001. Check: zero contradictions with official seeds; ties resolved with official seeds where available; derived seasons contain no ties. The derived seeds are tabled in the validation report for a manual spot-check.
- Regular-season team ratings (section 3) written to `data/team_ratings.csv`.
- Keep the existing reconciliation check (offensive + non-offensive = final score) as a hard failure.

## 7a. Injuries and partial games

A game where the main QB had a small share of the team's dropbacks measures the team (or his backup), not him. The rules:

- **Win-model training:** team total QB EPA (all QBs), so the curve is fitted on what the offense actually did (section 4).
- **Mode A:** a playoff game flagged `partial_game` (main QB < 75% of team dropbacks) uses **his projection for that game instead of the team's actual performance** ("as if he'd played it"), and is flagged in outputs and on the dashboard. The validation report gives Mode A totals both ways (projection vs actual team performance).
- **Season form:** exclude regular-season games where he had < 50% of team dropbacks (section 6.1).
- **Playoff self / own playoff games:** exclude partial games (sections 6.2, 6.3).
- **Validation report:** list every flagged playoff game (QB, season, round, dropback share) and give the count of regular-season partial games.

## 8. Simulator

- **Bracket:** start in the round he actually entered (bye → Divisional). Formats handle themselves (1999–2019: 12 teams, two byes per conference; 2020+: 14 teams, one bye).
  - A QB-season = (season, team, QB as main QB in at least one playoff game). It starts at the round of his first game as main QB (for a starter, the team's entry round). Team rounds after that in which another QB was the main QB (he was injured or benched) are treated like partial games: his projection against the actual opponent and site, flagged.
- **Opponents:** drawn from the **real teams that reached that round in any season** (era-adjusted ratings, carrying their real seed). Later rounds draw from a tougher pool. *(Later: that season's actual bracket.)* Two versions are built and kept (a bracket rule the spec missed, treated like the own-games fix; no new fitted parameters):
  - **Bracket-aware (default):** simulated opponents follow the real bracket structure. Wild Card round: the seed that pairs with his (seeds sum to 9: 3v6, 4v5, and 2v7 from 2020). Divisional round: a bye team meets a Wild Card winner; a Wild Card winner meets a bye team (always before 2020; from 2020 with the actual share of Divisional games in which a Wild Card winner met the bye team, **33%**, one bye team and three Wild Card winners per conference, otherwise another Wild Card winner). Conference and Super Bowl: every team that reached the round.
  - **Any team from that round (comparison):** the original pooled draw.
  - Each version is written to its own dashboard file (`site/data/simulation_bracket.json`, `simulation_pool.json`); the CSVs carry an `opponents` column. The schedule-adjusted ranking uses only games actually played, so it is identical under both.
- **Site:** home if his seed is better than the drawn opponent's (equal seeds: neutral); Super Bowl neutral.
- **Exact where possible:** with independence, a run's title probability = product of round win probabilities.
  - Mode A: played rounds use his actual performance; unplayed rounds use the projection averaged over opponent and residual draws. Played rounds flagged `partial_game` use the projection against the actual opponent and site (section 7a).
  - Mode B: all rounds use the projection, averaged over drawn opponents (including rounds the team actually played), so Mode B is his season form against a typical bracket.
  - Career ring distribution: exact Poisson-binomial over his season title probabilities.
- Monte Carlo only for averaging over opponent/residual draws: 10,000 draws, fixed seed, reproducible.
- **Pair sums (recorded after the phases 3–4 review):** under the average-playoff-team baseline, the two teams' win chances in a game are not expected to sum exactly to 1, so the pair sum is reported, not enforced. The by-round deviation (QB EPA Wild Card pairs ≈ 1.04; net-points Super Bowl pairs ≈ 0.86) is largely a property of that baseline (Wild Card teams are below the average playoff team, Super Bowl teams above), which is intended, since Mode A judges each QB as if on an average playoff team; it is not an error. With actual own-team ratings those two rounds move toward 1 while others move away, and no round's gap is significant on its own; a round term was tested and dropped in phase 2. Expected-title totals exceed the number of seasons mainly because QBs are simulated independently; every display of expected titles says so.
- **Bracket structure (resolved):** the pooled draw overstated Wild Card losers' hypothetical Divisional chances (QB EPA 43.9% pooled vs 39.6% bracket-aware); the bracket-aware draw is now the default and the pooled draw the comparison (section 8).

## 9. Outputs (`site/data/simulation_bracket.json` and `simulation_pool.json` + CSV in `data/`)

For every QB × metric (EPA, net points) × mode (A, B) × projection (playoff self, season form, own playoff games):
- Expected titles, expected Super Bowl appearances, expected conference titles; actual of each.
- Ring distribution: P(0), P(1), …, P(≥ actual), most likely count.
- Season-by-season: title probability per run, and which round lost the most title equity (e.g. "2004: 31% title chance, most lost in the Divisional round"); defined as the round with the lowest win probability (the largest factor taken out of the title product).
- Conference titles = Super Bowl appearances (winning the conference sends a team to the Super Bowl); expected Conference Championship *appearances* are reported too.
- Titles from his play vs team and luck: actual − expected (Mode A).

## 9a. Schedule-adjusted expected win % (headline QB ranking; decided after phase 4)

It reuses existing ratings and the win model, so it adds no fitted parameters.
- For each playoff game a QB actually played (partial games excluded), restate his performance against an **average playoff defense**: actual performance minus (opponent's defensive rating − average playoff defense), scaled by his plays in that game for QB EPA, or the points-allowed rating for net points.
- Convert to P(win) with the win model against an average playoff opponent offense at a neutral site, own team at the average-playoff-team baseline, σ_playoff, leave-one-QB-out.
- **Schedule-adjusted expected win % = the mean over his games.** This is the headline QB ranking on the dashboard (respecting minimum games). Also reported: **schedule-adjusted expected titles**, the restated games run through the Mode A bracket against average opponents (other rounds: his playoff-self projection against the average playoff opponent at a neutral site).
- Labels: adjusted expected = how good his play was; actual − expected = what his team and luck added. Wins over expected is **not** a QB ranking.
- Validation: each headline QB's adjustment (adjusted minus as played), the toughest and easiest playoff schedules, the average adjustment across all games (about zero), and the correlation with as-played expected win %.

## 10. Validation report (`docs/validation.md`, generated by the build)

- Team-rating sanity; chosen ridge penalties per metric (within-season cross-validation); the regular-season → playoff drop diagnostic (raw, opponent-adjusted, share removed, run-length breakdown) and the playoff shift (first games; all games for reference).
- Data quality: every flagged partial playoff game (QB, season, round, dropback share); count of regular-season partial games; seed-derivation check against official seeds; any reconciliation quirks.
- Mode A totals with partial games projected vs using the team's actual performance.
- Win model: margin vs logistic, leave-one-season-out calibration table, Brier vs the bucket baseline, playoff-indicator and round tests.
- Season-form shrinkage weight; playoff-gap repeatability and data-optimal weight vs k = 8.
- Residual distribution shape; within-run independence.
- Playoff self vs own-playoff-games agreement per QB.
- **Total expected titles across all QBs vs number of seasons** (report the gap; do not force it to equal the number of seasons — QBs are simulated independently, not in one bracket).
- Reproduce every *(quick test)* number in this spec with the full design and note any that changed materially.

## 11. Dashboard: "Expected titles" tab

- Selectors: mode (actual play / season form), projection (playoff self / season form / own playoff games). The metric follows the existing "Bucket by" selector; the simulation always uses era-adjusted values — if an unadjusted option is selected, show the era-adjusted version with a one-line note.
- Default: Mode A + playoff self.
- QB A vs QB B: expected vs actual titles (and SB appearances), ring-distribution bars, season-by-season table.
- Leaderboard: expected titles, actual, difference; sortable; respects minimum games.
- Limitations box (always visible): not separated from receivers / offensive line / scheme; playoff-specific skill not shown to repeat (playoff self describes, season form predicts); opponents drawn from a pool, not that season's bracket; own team set to an average playoff team.
- Extend `tests/smoke.js` to load the new tab and check: every selector combination renders without errors; Manning and Brady actual titles = 2 and 7; expected totals are finite and non-negative.

## 12. Build order

1. Data additions (section 7) and team ratings (section 3).
2. Win-probability model + validation (section 4, 10).
3. The three projections (section 6).
4. Simulator + outputs (sections 8–9) + remaining validation.
5. Dashboard tab + smoke tests (section 11); update README (method, limitations) and CLAUDE.md.
6. Later (not this build): bootstrap model-uncertainty ranges; active-QB projections; that season's actual bracket; per-drive performance measure; "with his real team" variant; supporting-cast adjustments (README → Future work).

## 13. Rules of the road

- Never feed QB identity into the win model.
- Never build team ratings from playoff games.
- Keep the two metrics fully parallel; don't let one borrow the other's parameters.
- Re-run `python scripts/build_playoff_qb_logs.py`, the simulation, and `cd tests && npm test` before committing; CI runs the smoke test on every push.
- Up to phase 2: if a validation check fails, report it in `docs/validation.md` and stop to discuss rather than tuning until it passes. From phase 3: only hard failures stop (section 2); statistical checks are reported diagnostics.
- After phase 4, the validation report compares full-model Mode A expected titles and expected win % for Brady, Manning, Mahomes and Rodgers with a rough method (win curve on game QB EPA fitted on all other QBs' playoff games; title chance per run = product of per-game win chances, with his average per-game win chance for unplayed rounds; rough results Brady 57.7% / ≈ 3.5 titles, Manning 50.6% / ≈ 1.4) and explains large differences.
