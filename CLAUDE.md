# Project context for Claude

NFL playoff QB analysis: bucket every playoff start since 1999 by net points or QB EPA, compare win rates by bucket, and compute expected wins. The functional question is always **"how good was this QB in the playoffs?"**, judged one game at a time because playoffs are single elimination.

## Layout
- `scripts/build_playoff_qb_logs.py`: builds `data/playoff_qb_games.csv`, `site/data/playoff_qb_games.json`, `data/team_games.csv` (regular season + playoffs), `data/team_ratings.csv` and `data/build_report.json` from nflverse. Run from repo root: `python scripts/build_playoff_qb_logs.py` (use `.venv/bin/python`; Python 3.12 like CI).
- `scripts/nflverse_cache.py`: full-season play-by-play parquet files are cached in `data/cache/` (gitignored) and reused; `--refresh-cache` re-downloads. Schedules and standings (seeds) are cached too, refreshed after 12 h.
- `scripts/sim/` + `scripts/run_simulation.py`: expected-titles simulation; `run_simulation.py` generates `docs/validation.md`, writes `data/winprob_*` (win model, leave-one-QB-out coefficients, held-out playoff predictions) and exits non-zero when a check fails. Modules: `data`, `seeds`, `ratings`, `shift` (playoff shift, first games of each run), `winprob`, `validation`.
- `site/`: static GitHub Pages dashboard (vanilla JS + d3 v7 from CDN). `app.js` holds all calculations; state lives in the URL hash.
- `tests/smoke.js`: jsdom smoke test (`cd tests && npm install && npm test`). It must pass before deploy; CI runs it.
- `.github/workflows/pages.yml`: test + deploy on push to main; yearly data refresh (Feb 25 / Mar 10) and manual dispatch.

## Decisions to keep
- **QB per team-game** = player with the most dropbacks (drops Brady's 2001 AFC Championship, matching the original tables).
- **Net points** = offensive points − 7 × (pick-sixes + QB fumbles returned for opposing TDs). Offensive points exclude defensive/ST TDs (and their conversions), safeties and defensive two-point returns. Safeties are credited to whichever team's score went up (nflverse score columns), not always `defteam`. Offensive + non-offensive must reconcile to the final score for every regular-season and playoff team-game; the script exits with an error otherwise.
- **Partial games**: `partial_game` = main QB < 75% of team dropbacks (playoffs); season form excludes regular-season games under 50%. Handling is in spec section 7a.
- **Seeds**: official (nflverse/nfldata standings) from 2002; derived from the bracket for 1999–2001 (`scripts/sim/seeds.py`, checked against 2002+).
- **Net point buckets**: 36+, 31–35, 26–30, 21–25, 16–20, 11–15, 6–10, ≤5. The original tables' "35+" row is really 36+; with that, Manning (27 games) and Brady (47) reproduce exactly. Don't change bucket edges without re-checking `tests/smoke.js`.
- **EPA buckets**: 5-point bands, below −10 … +20 or more. Top tier = three highest buckets, bottom tier = three lowest.
- **Unadjusted vs era-adjusted** metrics are both kept:
  - `net_points_era` = net_points × mean league PPG / season league PPG (regular season).
  - `qb_epa_era` = qb_epa − qb_plays × (season league QB EPA per dropback − mean).
- **Expected wins** = Σ games in bucket × field win % in that bucket (same filters). It isolates the QB from defense, special teams and luck, *not* from receivers, offensive line or scheme. Say so wherever it's shown.
- **Rejected metrics** (don't reintroduce without discussion): raw summed air EPA (credits hypothetical value to incompletions and INTs); EPA minus receivers' YAC over expected (one-sided; rewards QBs with elite receivers).
- Any supporting-cast adjustment must be **symmetric** (elite cast marks a QB down as well as weak cast marking him up).

## Conventions
- Data sources: nflverse only for now (free). PFF grades are a possible paid upgrade later, not a dependency.
- Keep the dashboard dependency-free apart from d3 from the CDN; no build step.
- After changing calculations, rerun the script and `npm test`, and keep the README's metric definitions in sync.

## Expected titles simulation
The agreed design is in `docs/simulation_spec.md`; read it before touching the simulation. All five phases are built (data, ratings, win model, projections, simulator, dashboard tab + smoke tests). The headline QB ranking is schedule-adjusted expected win % (spec 9a); opponent draws are bracket-aware by default with the pooled draw kept as the comparison; the dashboard loads `site/data/simulation_<bracket|pool>.json` only when the Expected titles tab opens or the Opponents selector changes, and `tests/smoke.js` exercises every opponents × mode × projection × metric there. Key rules: no QB identity in the win model (leave-one-QB-out fits for every QB's numbers); team ratings from regular-season data only; EPA and net-points versions fully parallel; own team set to an average playoff team. Settled decisions: playoff games use σ_playoff; the league playoff shift is measured against the shrunk season form and is 0 for both metrics; season form uses team-level values. **The design is frozen**: no new adjustments; new ideas go to README → Future work. **Stop rules:** only hard failures (reconciliation, broken data, crashes, impossible values) stop the build; statistical checks are reported diagnostics in `docs/validation.md`.
