# QB Playoff Statistics

**How good was each quarterback in the playoffs, one game at a time?**

**Live dashboard:** https://dgibb04.github.io/QB_Playoff_Statistics/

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
| **Net points** | Offensive points (offensive TDs + conversions + FGs) minus 7 for each pick-six thrown | Defensive and special-teams scores, safeties, and the QB's own pick-sixes returned for scores | The run game, play-calling, and everyone on offense |
| **QB total EPA** | Sum of nflverse `qb_epa` on the QB's dropbacks (passes, sacks, scrambles) and designed runs | Defense, special teams, and the non-QB run game | Receivers, offensive line and scheme on his dropbacks |

**What neither measures:** the quality of the receivers, the offensive line or the offensive scheme. A QB throwing to elite weapons behind a great line gets credit for some of their work; a QB with a weak supporting cast gets blamed for some of theirs. See [Future work](#future-work) for how this could be addressed.

**Expected wins** separates the QB's performance from his **defense, special teams and luck**, but not from his supporting cast on offense.

### Unadjusted metrics

- **`net_points`**: `offensive_points − 7 × pick6`.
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
3. **Scoring split:** every scoring play is attributed as offensive (TDs on run/pass plays by the offense, their extra points / two-point tries, made field goals) or non-offensive (defensive and special-teams TDs and their conversions, safeties, defensive two-point returns). **Every team's offensive + non-offensive points reconcile exactly to its final score;** the build fails otherwise.
4. **Buckets:**
   - Net points: `36+`, `31–35`, `26–30`, `21–25`, `16–20`, `11–15`, `6–10`, `5 or fewer` (can be negative after a pick-six).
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

Filters (all shareable via the URL): two quarterbacks (or *All QBs (field)*), round scope (single round, *Divisional or later*, *Conference or later*), season range, wins/losses only, and bucketing metric (unadjusted or era-adjusted).

**Buckets tab**
- **Head to head:** per-bucket games, record, win % and the field's win % in that exact bucket, plus ↑ *at this level or better* and ↓ *at this level or worse*: share of games, W-L and win %, each beside the same figure for the whole field.
- **Win rate by bucket:** all QBs as bars, the two selected QBs as dots.
- **Consistency leaderboard:** share of each QB's games in the top and bottom tiers, and his record in each.
- **Wins vs losses:** averages, pick-sixes, tier shares and best/worst games, split by result.
- **Game log:** every game with net points, era-adjusted net points, QB EPA and era-adjusted EPA; sortable.

**Expected wins tab**
- Per-bucket actual vs expected wins and win %, with totals.
- Leaderboard of wins over expected, per 10 games, and win % over expected.

---

## Repository layout

```
scripts/build_playoff_qb_logs.py   builds the data from nflverse (Python)
data/playoff_qb_games.csv          one row per team's primary QB per playoff game
site/                              the static dashboard deployed to GitHub Pages
  index.html, style.css, app.js
  data/playoff_qb_games.json       same rows the dashboard reads
tests/smoke.js                     headless check of the dashboard (Node + jsdom)
.github/workflows/pages.yml        test + deploy on push; yearly data refresh
```

## Running it locally

```bash
# rebuild the data (downloads ~600 MB of play-by-play; takes a few minutes)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/build_playoff_qb_logs.py            # defaults to 1999 → latest completed season

# view the dashboard (it fetches its JSON, so it needs a local server)
python -m http.server -d site 8000                  # then open http://localhost:8000

# run the smoke test
cd tests && npm install && npm test
```

## Deployment and data refresh

`.github/workflows/pages.yml` runs on every push to `main`: it smoke-tests the site and deploys `site/` to GitHub Pages. On a yearly schedule (Feb 25 and Mar 10) it also rebuilds the data from nflverse, commits any changes, and redeploys. You can trigger a refresh by hand from the Actions tab (*Run workflow*). The script picks up the newest season automatically once its Super Bowl is final.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions.**

## Data dictionary (`data/playoff_qb_games.csv`)

| Column | Meaning |
|---|---|
| `season`, `gameday`, `round`, `round_num` | Season year, date, round name, round number (1 WC, 2 DIV, 3 CON, 4 SB) |
| `game_id`, `qb`, `qb_id`, `team`, `opponent`, `result` | Identifiers and W/L |
| `team_points`, `opp_points` | Final score |
| `offensive_points`, `non_offensive_points` | The scoring split described above; they sum to `team_points` |
| `pick6`, `qb_fumble6` | Pick-sixes thrown; QB fumbles returned for TDs (not subtracted) |
| `net_points`, `net_points_era`, `league_ppg` | Net points, era-adjusted net points, league regular-season points per team-game |
| `qb_epa`, `qb_epa_era`, `league_epa_per_db` | QB EPA, era-adjusted QB EPA, league regular-season QB EPA per dropback |
| `qb_epa_per_play`, `qb_plays`, `dropbacks` | Efficiency and volume |

---

## Future work

### Expected Super Bowl simulation
Estimate how many titles each QB "should" have won given how he played. **The agreed design is in [`docs/simulation_spec.md`](docs/simulation_spec.md)** (it supersedes the outline below).

1. **Win-probability model** replacing bucket lookups: a logistic regression of win/loss on QB EPA (or net points), round, home/away/neutral site and opponent strength (opponent's regular-season defensive EPA per play allowed), validated on held-out seasons.
2. **Per QB-season performance distributions:** blend that season's regular-season games (17 games of the actual supporting cast that year), his career playoff games and a league prior, opponent-adjusted; choose blend weights by back-testing against actual playoff EPA.
3. **Bracket simulator:** start each QB-season in the round he actually entered. For games he played, use his actual performance converted to a win probability (applied to *wins and losses alike*, so lucky wins count only partly); for rounds after elimination, draw performance and opponents. Output expected titles and appearances with full distributions (P(0 rings), P(≥ actual)). Sanity check: expected titles across all QBs = number of Super Bowls.
4. **Second mode:** simulate every game from season form ("how many rings should his ability have produced?").
5. **Projections** for active QBs once the playoff field is set.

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
