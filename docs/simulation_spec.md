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

## 3. Team ratings (regular season only)

Ratings for every team-season from **regular-season** play-by-play only. Playoff games are **never** used to build ratings (a Super Bowl defense's playoff numbers are dragged down by facing the other conference's best offense; regular-season schedules are broad enough to separate offense from defense). Playoff games are the test set.

- **EPA ratings:** ridge regression over every regular-season play: `epa ~ offense_team_season + defense_team_season + home`, giving each team-season an offensive and a defensive rating per play (opponent-adjusted). Also derive a **run-game rating** (offense, rushing plays only) and a **special-teams** rating.
- **Points ratings** (for the net-points version): the same idea on drive/game points — opponent-adjusted offensive points per game (net of defensive/ST scores and pick-sixes) and defensive points allowed per game.
- Era adjustment consistent with the existing columns.
- **Check:** after opponent adjustment, the average regular-season → playoff drop in QB performance should mostly disappear. The remainder is the league-wide playoff shift (section 6). *(quick test: raw drop ≈ −0.06 EPA per dropback game-weighted, ≈ −0.10 unweighted across QB-seasons)*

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
- **Control baseline = average playoff team, not league average.** *(quick test)* With league-average own defense, P(win) at +10 QB EPA drops from 71% to 65% and at 26 net points from 68% to 61%, because playoff teams' defenses average ~2–3 pts/game better than the league.
  - *(quick test)* QB performance barely correlates with own defense quality (r = 0.08 EPA, 0.03 net points); the control changes the QB coefficient by only 3–6%, but it makes the baseline explicit and enables a later "with his real defense" variant.
- **Leave-one-QB-out:** when producing any number for a QB, use a win model fitted **without that QB's games**, so he's judged against a curve he didn't help build. *(quick test: removing Brady's games moved the curve ~0.5 pp and his expected wins by 0.15–0.25.)*
- **Validation (must pass before use):**
  - Leave-one-season-out predictions for playoff games; calibration by probability band.
  - Must beat the current bucket method (field win % by bucket) on playoff Brier score; if not, report it and keep buckets.
  - With own team at playoff average, total expected wins across all QBs ≈ actual wins.

## 5. What "performance" means

- **Game-total QB EPA** (not per play). Per-play rates over-credit explosive offenses (a 1-play TD outscores a 10-play TD drive per play, though both add similar total EPA). Total EPA matches the dashboard. Game-script effects (losing teams pass more: dropbacks vs winning r = −0.35) are absorbed consistently because both the win model and the projections use actual game totals.
- **Net points** as already defined (offensive points − 7 × pick-sixes).
- A per-drive measure is **future work**, not this build.

## 6. Performance projections (QB identity belongs here, by design)

All three produce a distribution of the QB's game performance for a given QB-season, round and opponent. They share the opponent shift and are converted to win probability by the same section-4 model, so they differ **only** in how his game is drawn.

### 6.1 Season form
- Opponent-adjusted **regular-season QB EPA per game** (EPA version) / team opponent-adjusted offensive points per game, net of pick-sixes (net-points version).
- Exclude regular-season games where he wasn't the main QB (under 50% of team dropbacks: rested or injured).
- Shrink toward the league average according to sample size, with the weight **estimated from the data** (empirical Bayes). No recency weighting by default; test late-season weighting in validation.
- Plus the **league-wide playoff shift** (re-estimated after opponent adjustment).
- Data note *(quick test)*: same-season regular-season form predicts playoff EPA per dropback with r = 0.33; career playoff history in other seasons only r = 0.11.

### 6.2 Playoff self (default)
- Season form **+ credibility × his own average playoff gap** (his playoff performance relative to his season form, beyond the league-wide shift), opponent- and era-adjusted.
- Credibility = n / (n + k), n = his playoff games, **k = 8** (tunable; state it in outputs). Manning (27 games) ≈ 77% weight on his playoff gap; a 3-game QB ≈ 27%.
- Built as a gap on top of season form so the career arc is preserved (2015 playoff Manning starts from 2015 Manning).
- **Stated limitation:** a QB's playoff-vs-regular-season gap has not repeated across seasons in this data *(quick test: r = −0.01 across 273 QB-seasons; −0.02 for QBs with 3+ other seasons)*. Playoff self **describes** how he played in the playoffs; season form **predicts**. The validation report must re-estimate this and report the data-optimal weight (expected ≈ 0) alongside the chosen k.
- Context *(quick test)*: Manning's raw playoff drop vs his regular seasons ≈ −0.14 EPA/dropback across 15 runs vs a league norm ≈ −0.10 (≈ −1.6 EPA/game extra); Brady ≈ −0.05. Re-check after opponent adjustment — Manning's losses skew toward elite defenses.

### 6.3 Own playoff games (simple)
- Resample **his own real playoff games** (whole rows, so EPA and net points stay paired), era-adjusted, **no opponent adjustment** (stated limitation).
- Weight each game by **½^(|season − S| / H)**, **H = 3** seasons. Historical seasons draw from **both** directions; projections for active QBs' future seasons use **past only**.
  - Effective sample at H = 3: Manning 2009 ≈ 20 games, Manning 2015 ≈ 14, Brady 2016 ≈ 30, Mahomes 2025 ≈ 18, Allen 2025 ≈ 13.
- QBs with **fewer than 6** playoff games show "too few games" (no padding).
- Exclude flagged partial games (section 7).
- Compare with playoff self; flag QBs where they diverge materially.

### 6.4 Shared pieces
- **Opponent shift:** add the opponent's defensive rating (EPA: per-play rating × his typical plays; points: points-allowed rating).
- **Spread: resample real league-wide residuals** (actual minus expected, from all playoff games), not a normal curve. *(quick test)* residual SD ≈ 9.7 EPA/game, skew −0.42: games 20+ EPA below expectation occur 3.6% vs 2.0% under a normal; 95th percentile +13.5 vs +16 normal. Separate residual pools for the two metrics.
- **Independence:** games within a run are independent given form *(quick test: consecutive-game residual correlation r = −0.005, n = 273)*.
- **Own defense / special teams / run game:** average playoff team in **all** modes and projections (keeps outputs QB-only, consistent with the Expected wins tab).

## 7. Data additions to `scripts/build_playoff_qb_logs.py`

- Each QB's **share of team dropbacks** in the game; flag games where the main QB had < 75% (`partial_game`). Partial games stay in Mode A as the team's actual game (flagged on the dashboard) but are excluded from estimating playoff self and from the own-playoff-games pool.
- **Seed** and **site** (home/away/neutral) for every playoff game; **entry round** for every playoff team-season.
- Regular-season team ratings (section 3) written to `data/team_ratings.csv`.
- Keep the existing reconciliation check (offensive + non-offensive = final score) as a hard failure.

## 8. Simulator

- **Bracket:** start in the round he actually entered (bye → Divisional). Formats handle themselves (1999–2019: 12 teams, two byes per conference; 2020+: 14 teams, one bye).
- **Opponents:** drawn from the **real teams that reached that round in any season** (era-adjusted ratings, carrying their real seed). Later rounds draw from a tougher pool. *(Later: that season's actual bracket.)*
- **Site:** home if his seed is better than the drawn opponent's; Super Bowl neutral.
- **Exact where possible:** with independence, a run's title probability = product of round win probabilities.
  - Mode A: played rounds use his actual performance; unplayed rounds use the projection averaged over opponent and residual draws.
  - Mode B: all rounds use the projection.
  - Career ring distribution: exact Poisson-binomial over his season title probabilities.
- Monte Carlo only for averaging over opponent/residual draws: 10,000 draws, fixed seed, reproducible.

## 9. Outputs (`site/data/simulation.json` + CSV in `data/`)

For every QB × metric (EPA, net points) × mode (A, B) × projection (playoff self, season form, own playoff games):
- Expected titles, expected Super Bowl appearances, expected conference titles; actual of each.
- Ring distribution: P(0), P(1), …, P(≥ actual), most likely count.
- Season-by-season: title probability per run, and which round lost the most title equity (e.g. "2004: 31% title chance, most lost in the Divisional round").
- Titles from his play vs team and luck: actual − expected (Mode A).

## 10. Validation report (`docs/validation.md`, generated by the build)

- Team-rating sanity and the opponent-adjusted playoff shift.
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
- If a validation check fails, report it in `docs/validation.md` and stop to discuss rather than tuning until it passes.
