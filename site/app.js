/* NFL playoff QB performance, bucketed. Static dashboard for GitHub Pages.
   Reads data/playoff_qb_games.json (built by scripts/build_playoff_qb_logs.py) and, only when the
   Expected titles tab opens, data/simulation_<opponents>.json for the selected opponents version
   (bracket or pool; built by scripts/run_simulation.py). */
(() => {
  'use strict';

  const REGULAR = new URLSearchParams(location.search).get('season') === 'regular';

  // ---------- buckets and helpers ----------
  const NET = [
    { k: '36+', min: 36 }, { k: '31-35', min: 31 }, { k: '26-30', min: 26 }, { k: '21-25', min: 21 },
    { k: '16-20', min: 16 }, { k: '11-15', min: 11 }, { k: '6-10', min: 6 }, { k: '5 or fewer', min: -Infinity },
  ];
  const EPA = [
    { k: '+20 or more', min: 20 }, { k: '+15 to +20', min: 15 }, { k: '+10 to +15', min: 10 }, { k: '+5 to +10', min: 5 },
    { k: '0 to +5', min: 0 }, { k: '-5 to 0', min: -5 }, { k: '-10 to -5', min: -10 }, { k: 'below -10', min: -Infinity },
  ];
  const FIELD = '__ALL__';
  const FIELD_LABEL = 'All QBs (field)';
  // Unadjusted: net, epa. Era-adjusted: net_era (scaled to a common league scoring level),
  // epa_era (shifted to a common league QB EPA per dropback). See scripts/build_playoff_qb_logs.py.
  const METRICS = ['net', 'epa', 'net_era', 'epa_era'];
  const METRIC_LABEL = { net: 'net points', net_era: 'era-adjusted net points', epa: 'QB EPA', epa_era: 'era-adjusted QB EPA' };
  const isEpa = (m) => m === 'epa' || m === 'epa_era';
  const list = (m) => (isEpa(m) ? EPA : NET);
  const val = (r, m) => ({ net: r.net_points, net_era: r.net_points_era, epa: r.qb_epa, epa_era: r.qb_epa_era })[m];
  const bucketIndex = (m, r) => { const v = val(r, m); return list(m).findIndex((b) => v >= b.min); };
  const bucket = (m, r) => list(m)[bucketIndex(m, r)].k;
  // top tier = three highest buckets (26+ net / +10 EPA), bottom tier = three lowest (15 or fewer / below 0)
  const tier = (m, r) => { const i = bucketIndex(m, r); return i <= 2 ? 'top' : i >= 5 ? 'bottom' : 'mid'; };
  const isQb = (r, qb) => qb === FIELD || r.qb === qb;
  const qbName = (qb) => (qb === FIELD ? FIELD_LABEL : qb);
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
  const tallyResults = (rows) => {
    const wins = rows.filter((r) => r.result === 'W').length;
    const ties = REGULAR ? rows.filter((r) => r.result === 'T').length : 0;
    return { games: rows.length, wins, losses: rows.length - wins - ties, ties };
  };
  const record = ({ wins, losses, ties }) => `${wins}-${losses}${REGULAR ? `-${ties}` : ''}`;
  const recordLabel = REGULAR ? 'W-L-T' : 'W-L';
  const tieHead = REGULAR ? [{ label: 'T', sort: 'ties' }] : [];
  const tieCell = (row) => REGULAR ? [cell(row.ties)] : [];
  const avg = (a) => (a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null);
  const fmtPct = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${v.toFixed(1)}%`);
  const fmtNum = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—' : (+v).toFixed(d));
  const fmtSigned = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${v > 0 ? '+' : ''}${(+v).toFixed(d)}`);
  const ROUND_LABEL = { '': '', 1: 'in the Wild Card round', 2: 'in the Divisional round', 3: 'in Conference Championships',
    4: 'in Super Bowls', '2+': 'from the Divisional round on', '3+': 'from Conference Championships on' };
  const inRound = (r, round) => {
    if (!round) return true;
    const n = parseInt(round, 10);
    return String(round).endsWith('+') ? r.round_num >= n : r.round_num === n;
  };

  const TRAIT_RULES = {
    above: { label: 'Above', matches: (value, cutoff) => value > cutoff },
    atLeast: { label: 'At least', matches: (value, cutoff) => value >= cutoff },
    below: { label: 'Below', matches: (value, cutoff) => value < cutoff },
    atMost: { label: 'At most', matches: (value, cutoff) => value <= cutoff },
  };
  const cutoffKey = (metric) => isEpa(metric) ? 'epaCutoff' : 'netCutoff';
  const validCutoff = (value) => value.trim() && Number.isFinite(Number(value)) ? String(Number(value)) : '';
  const validMinimum = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 5;

  // ---------- state (kept in the URL hash so views can be shared) ----------
  let ROWS = [];
  let SEASONS = [1999, 1999];
  const S = { qbs: null, period: null, qbA: 'P.Manning', qbB: 'T.Brady', round: '', week: '', from: null, to: null, result: '', metric: 'net', min: 5, seasonMin: 1, tab: 'tab-buckets',
    mode: 'A', proj: 'playoff_self', opp: 'bracket', traitMode: 'buckets', traitRule: 'above', netCutoff: '', epaCutoff: '', traitMin: 5, runSeason: '',
    runOrder: 'season', runMetric: 'epa', runBenchmarks: '0', runShowAll: '0',
    driveQuarter: '', driveWp: '', driveWpMin: '', driveWpMax: '', driveAge: '', driveAgeMin: '', driveAgeMax: '',
    driveMetric: 'points', driveSample: 'scoring', driveRank: 'adjusted', driveMin: '5', driveMinMatching: '1',
    graphX: 'win', graphY: 'qb', graphRate: 'observed', graphLabels: '1', graphSize: '1', graphTrend: '1',
    titleRunOutcome: '', titleRunLimit: '25' };
  const sorts = { leader: { key: 'top_pct', dir: -1 }, xboard: { key: 'exp_win_pct', dir: -1 }, log: { key: 'season', dir: -1 }, box: { key: 'season', dir: -1 }, seasons: { key: 'season', dir: -1 },
    tboard: { key: 'adj', dir: -1 }, titleRuns: { key: 'title', dir: -1 }, titleQbRuns: { key: 'season', dir: -1 }, graph: { key: 'y', dir: -1 },
    traitCutoff: { key: 'share', dir: -1 }, traitBuckets: { key: 'share', dir: -1 } };
  const MODES = ['A', 'B'];
  const PROJS = ['playoff_self', 'season_form', 'own_games'];
  const OPPS = ['bracket', 'pool'];
  const INFO_TABS = ['tab-glossary', 'tab-future-work', 'tab-ml-explorations'];
  const TABS = ['tab-buckets', 'tab-runs', 'tab-rankings', 'tab-traits', 'tab-log', 'tab-drives', 'tab-graphs', 'tab-xwins', 'tab-titles', ...INFO_TABS];
  const LOG_PAGE_SIZE = 100;
  let logPage = 0;
  let logScope;

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    for (const k of Object.keys(S)) if (h.has(k)) S[k] = h.get(k);
    for (const [key, fallback] of [['from', SEASONS[0]], ['to', SEASONS[1]]]) {
      const year = Number(S[key]);
      S[key] = Number.isInteger(year) && year >= SEASONS[0] && year <= SEASONS[1] ? year : fallback;
    }
    S.min = +S.min || 5;
    S.seasonMin = +S.seasonMin || 1;
    if (!['compare', 'one', 'all'].includes(S.qbs)) S.qbs = S.qbB ? 'compare' : S.qbA === FIELD ? 'all' : 'one';
    if (!['all', 'single', 'range'].includes(S.period)) {
      S.period = S.from === S.to ? 'single' : S.from === SEASONS[0] && S.to === SEASONS[1] ? 'all' : 'range';
    }
    if (!METRICS.includes(S.metric)) S.metric = 'net';
    if (!MODES.includes(S.mode)) S.mode = 'A';
    if (!PROJS.includes(S.proj)) S.proj = 'playoff_self';
    if (!OPPS.includes(S.opp)) S.opp = 'bracket';
    if (!TABS.includes(S.tab)) S.tab = 'tab-buckets';
    if (S.tab === 'tab-traits') S.qbs = 'all';
    if (S.traitMode !== 'cutoff') S.traitMode = 'buckets';
    if (!Object.hasOwn(TRAIT_RULES, S.traitRule)) S.traitRule = 'above';
    S.netCutoff = validCutoff(S.netCutoff);
    S.epaCutoff = validCutoff(S.epaCutoff);
    S.traitMin = validMinimum(S.traitMin);
    for (const id of [...DRIVE_SELECTS, 'titleRunOutcome', 'titleRunLimit']) {
      if (!Array.from($(`#${id}`).options, (option) => option.value).includes(S[id])) S[id] = $(`#${id}`).value;
    }
    for (const id of DRIVE_INPUTS) S[id] = driveNumber(id, S[id]);
    if (!Object.hasOwn(DRIVE_METRICS, S.driveMetric)) S.driveMetric = 'points';
    if (!['season', 'wins', 'epa', 'net', 'title'].includes(S.runOrder)) S.runOrder = 'season';
    if (!Object.hasOwn(RUN_METRICS, S.runMetric)) S.runMetric = 'epa';
    for (const id of ['runBenchmarks', 'runShowAll']) S[id] = S[id] === '1' ? '1' : '0';
    if (!Object.hasOwn(GRAPH_METRICS, S.graphX)) S.graphX = 'win';
    if (!Object.hasOwn(GRAPH_METRICS, S.graphY)) S.graphY = 'qb';
    for (const id of GRAPH_TOGGLES) S[id] = S[id] === '0' ? '0' : '1';
    if (REGULAR) {
      S.round = '';
      if (!ROWS.some((r) => r.week === Number(S.week))) S.week = '';
      if (S.tab === 'tab-titles' || S.tab === 'tab-runs') S.tab = 'tab-buckets';
    } else {
      S.week = '';
      if (S.result === 'T') S.result = '';
      if (S.tab === 'tab-runs') {
        S.qbs = 'one';
        S.period = 'all';
      }
    }
  }
  function hashFor(state) {
    const h = new URLSearchParams();
    for (const [k, v] of Object.entries(state)) if (v !== '' && v !== null) h.set(k, v);
    return `#${h}`;
  }
  function writeHash() {
    history.replaceState(null, '', hashFor(S));
    $('#dataset-playoffs').href = `?${location.hash}`;
    $('#dataset-regular').href = `?season=regular${location.hash}`;
  }
  const P = () => ({
    ...S,
    min: S.period === 'all' ? S.min : S.seasonMin,
    cutoff: Number(S[cutoffKey(S.metric)] || (isEpa(S.metric) ? 5 : 25)),
    qbA: S.qbs === 'all' ? FIELD : S.qbA,
    qbB: S.qbs === 'compare' ? S.qbB : '',
    from: S.period === 'all' ? SEASONS[0] : S.period === 'single' ? S.from : Math.min(S.from, S.to),
    to: S.period === 'all' ? SEASONS[1] : S.period === 'single' ? S.from : Math.max(S.from, S.to),
  });
  const inScope = (r, p) => inRound(r, p.round) && (!p.week || r.week === Number(p.week)) && r.season >= p.from && r.season <= p.to;
  const inResult = (r, res) => !res || r.result === res;

  // ---------- calculations ----------
  function calcBuckets(p) {
    const L = list(p.metric);
    const field = ROWS.filter((r) => inScope(r, p) && inResult(r, p.result));
    const tally = (rows) => L.map((b) => tallyResults(rows.filter((r) => bucket(p.metric, r) === b.k)));
    const sum = (t, a, b) => {
      const part = t.slice(a, b);
      return Object.fromEntries(['games', 'wins', 'losses', 'ties'].map((key) => [key, d3.sum(part, (r) => r[key])]));
    };
    const winPct = (r) => pct(r.wins, r.games);
    const ft = tally(field), fN = field.length;
    const out = {};
    for (const qb of [p.qbA, p.qbB].filter(Boolean)) {
      const g = field.filter((r) => isQb(r, qb));
      const t = tally(g);
      out[qb] = L.map((b, i) => {
        const up = sum(t, 0, i + 1), dn = sum(t, i, L.length), fup = sum(ft, 0, i + 1), fdn = sum(ft, i, L.length);
        return { bucket: b.k, ...t[i], win_pct: winPct(t[i]), f_win: winPct(ft[i]), f_rec: record(ft[i]),
          up_pct: pct(up.games, g.length), f_up_pct: pct(fup.games, fN), up_rec: record(up), up_win: winPct(up), f_up_win: winPct(fup),
          dn_pct: pct(dn.games, g.length), f_dn_pct: pct(fdn.games, fN), dn_rec: record(dn), dn_win: winPct(dn), f_dn_win: winPct(fdn) };
      });
    }
    return out;
  }
  function calcSummary(p, qb) {
    const g = ROWS.filter((r) => isQb(r, qb) && inScope(r, p));
    const w = g.filter((r) => r.result === 'W'), l = g.filter((r) => r.result === 'L');
    return { ...tallyResults(g), avg_win: avg(w.map((r) => val(r, p.metric))), avg_loss: avg(l.map((r) => val(r, p.metric))) };
  }
  function calcLeague(p) {
    const g = ROWS.filter((r) => inScope(r, p));
    return list(p.metric).map((b) => {
      const counts = tallyResults(g.filter((r) => bucket(p.metric, r) === b.k));
      return { bucket: b.k, ...counts, win_pct: pct(counts.wins, counts.games) };
    });
  }
  function calcSplit(p) {
    const g = ROWS.filter((r) => inScope(r, p));
    return ['top', 'bottom'].map((t) => {
      const x = g.filter((r) => tier(p.metric, r) === t);
      return { tier: t, games: x.length, win_pct: pct(x.filter((r) => r.result === 'W').length, x.length) };
    });
  }
  function calcLeader(p) {
    const g = ROWS.filter((r) => inScope(r, p) && inResult(r, p.result));
    const out = [];
    for (const [qb, rows] of d3.group(g, (r) => r.qb)) {
      if (rows.length < p.min) continue;
      const top = rows.filter((r) => tier(p.metric, r) === 'top'), bot = rows.filter((r) => tier(p.metric, r) === 'bottom');
      out.push({ qb, ...tallyResults(rows), top_pct: pct(top.length, rows.length), top_rec: record(tallyResults(top)),
        bottom_pct: pct(bot.length, rows.length), bottom_rec: record(tallyResults(bot)),
        avg_net: avg(rows.map((r) => r.net_points)), avg_epa: avg(rows.map((r) => r.qb_epa)) });
    }
    return out;
  }
  function calcSplits(p) {
    const out = [];
    for (const qb of [p.qbA, p.qbB].filter(Boolean)) {
      const g = ROWS.filter((r) => isQb(r, qb) && inScope(r, p));
      const results = REGULAR ? [['Wins', 'W'], ['Losses', 'L'], ['Ties', 'T']] : [['Wins', 'W'], ['Losses', 'L']];
      for (const [split, rows] of [['All', g], ...results.map(([label, code]) => [label, g.filter((r) => r.result === code)])]) {
        const epa = rows.map((r) => r.qb_epa);
        out.push({ qb, split, games: rows.length, avg_net: avg(rows.map((r) => r.net_points)), avg_epa: avg(epa),
          avg_epa_play: rows.length ? Math.round(d3.mean(rows, (r) => r.qb_epa_per_play) * 1000) / 1000 : null,
          pick6: d3.sum(rows, (r) => r.pick6),
          top_pct: pct(rows.filter((r) => tier(p.metric, r) === 'top').length, rows.length),
          bottom_pct: pct(rows.filter((r) => tier(p.metric, r) === 'bottom').length, rows.length),
          best: rows.length ? d3.max(epa) : null, worst: rows.length ? d3.min(epa) : null });
      }
    }
    return out;
  }
  function fieldWinRates(p) {
    const g = ROWS.filter((r) => inScope(r, p));
    return new Map(list(p.metric).map((b) => {
      const x = g.filter((r) => bucket(p.metric, r) === b.k);
      return [b.k, x.length ? x.filter((r) => r.result === 'W').length / x.length : null];
    }));
  }
  function calcX(p, qb) {
    const fw = fieldWinRates(p);
    const g = ROWS.filter((r) => isQb(r, qb) && inScope(r, p));
    const rows = list(p.metric).map((b) => {
      const counts = tallyResults(g.filter((r) => bucket(p.metric, r) === b.k));
      const f = fw.get(b.k), xw = counts.games ? counts.games * f : 0;
      return { bucket: b.k, ...counts, win_pct: pct(counts.wins, counts.games),
        exp_pct: f === null ? null : Math.round(f * 1000) / 10, exp_wins: xw, woe: counts.wins - xw };
    });
    rows.forEach((r) => { r.pct_oe = r.win_pct === null || r.exp_pct === null ? null : r.win_pct - r.exp_pct; });
    const counts = tallyResults(g), tx = d3.sum(rows, (r) => r.exp_wins);
    const total = { bucket: 'Total', ...counts, win_pct: pct(counts.wins, counts.games), exp_pct: pct(tx, counts.games), exp_wins: tx, woe: counts.wins - tx };
    total.pct_oe = total.win_pct === null || total.exp_pct === null ? null : total.win_pct - total.exp_pct;
    return { rows, total };
  }
  function calcXBoard(p) {
    const fw = fieldWinRates(p);
    const g = ROWS.filter((r) => inScope(r, p));
    const out = [];
    for (const [qb, rows] of d3.group(g, (r) => r.qb)) {
      if (rows.length < p.min) continue;
      const counts = tallyResults(rows), wins = counts.wins;
      const xw = d3.sum(rows, (r) => fw.get(bucket(p.metric, r)) || 0);
      const wp = (wins / rows.length) * 100, ewp = (xw / rows.length) * 100;
      out.push({ qb, ...counts, exp_wins: xw, wins_over_exp: wins - xw,
        per10: ((wins - xw) / rows.length) * 10, win_pct: wp, exp_win_pct: ewp, pct_oe: wp - ewp });
    }
    return out;
  }

  // ---------- small DOM helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const tone = (v, eps = 0.05) => (v > eps ? 'good' : v < -eps ? 'poor' : '');
  function table(el, head, rows, opts = {}) {
    // head: [{label, cls, sort}], rows: [{cells: [{text, cls}]}]
    const activeSort = el.contains(document.activeElement) ? document.activeElement.dataset.sort : undefined;
    el.replaceChildren();
    const thead = el.createTHead(), hr = thead.insertRow();
    for (const h of head) {
      const th = document.createElement('th');
      if (h.cls) th.className = h.cls;
      if (h.sort && opts.onSort) {
        const b = document.createElement('button'); b.textContent = h.label; b.type = 'button';
        b.dataset.sort = h.sort;
        if (opts.sort?.key === h.sort) th.setAttribute('aria-sort', opts.sort.dir < 0 ? 'descending' : 'ascending');
        b.addEventListener('click', () => opts.onSort(h.sort));
        th.append(b);
        if (h.sort === activeSort) b.focus({ preventScroll: true });
      } else th.textContent = h.label;
      hr.append(th);
    }
    const tb = el.createTBody();
    if (!rows.length) {
      const tr = tb.insertRow(); tr.className = 'empty';
      const td = tr.insertCell(); td.colSpan = head.length; td.textContent = opts.empty || 'No games with these filters.';
      return;
    }
    for (const row of rows) {
      const tr = tb.insertRow();
      if (row.cls) tr.className = row.cls;
      for (const c of row.cells) {
        const td = tr.insertCell();
        if (c.node) td.append(c.node); else td.textContent = c.text ?? '';
        if (c.cls) td.className = c.cls;
        if (c.title) td.title = c.title;
      }
    }
  }
  const cell = (text, cls) => ({ text: String(text), cls });
  const blank = (v) => v === null || v === undefined || Number.isNaN(v);
  const sortRows = (rows, s, textKeys = ['qb'], tie = (a, b) =>
    (d3.descending(a.games, b.games) || d3.ascending(a.qb, b.qb))) => rows.slice().sort((a, b) => {
    if (blank(a[s.key]) !== blank(b[s.key])) return blank(a[s.key]) ? 1 : -1; // blanks last, either direction
    const c = textKeys.includes(s.key) ? d3.ascending(String(a[s.key]), String(b[s.key])) : d3.ascending(a[s.key], b[s.key]);
    return c * s.dir || tie(a, b);
  });
  const toggleSort = (name, key, textKey) => {
    const s = sorts[name];
    sorts[name] = s && s.key === key ? { key, dir: -s.dir } : { key, dir: textKey ? 1 : -1 };
    render();
  };

  // ---------- renderers ----------
  function renderHeadline(p) {
    $('#yearphrase').textContent = p.from === SEASONS[0] && p.to === SEASONS[1] ? `since ${SEASONS[0]}` : p.from === p.to ? `in the ${p.from} season` : `from ${p.from} to ${p.to}`;
    $('#roundphrase').textContent = p.week ? ` in Week ${p.week}` : ROUND_LABEL[p.round] ? ` ${ROUND_LABEL[p.round]}` : '';
    $('#toplabel').textContent = isEpa(p.metric) ? `+10 ${METRIC_LABEL[p.metric]} or better` : `26+ ${METRIC_LABEL[p.metric]}`;
    $('#botlabel').textContent = isEpa(p.metric) ? `negative ${METRIC_LABEL[p.metric]}` : '15 or fewer';
    $('#metricnote').textContent = p.metric.endsWith('_era')
      ? 'Era-adjusted: each game is restated to the league\'s average scoring/passing level across all seasons shown, so a 2004 game and a 2020 game compare fairly.'
      : 'Unadjusted: raw values as they happened, with no correction for how much scoring or passing efficiency changed across eras.';
    const sp = calcSplit(p);
    $('#topwin').textContent = fmtPct(sp[0].win_pct);
    $('#botwin').textContent = fmtPct(sp[1].win_pct);
    $('#resultnote').textContent = { W: 'Showing wins only. ', L: 'Showing losses only. ', T: 'Showing ties only. ' }[p.result] || '';
  }

  function renderBuckets(p) {
    const data = calcBuckets(p);
    const showField = p.qbs === 'compare';
    $('#field-bucket-note').hidden = !showField;
    const unit = isEpa(p.metric) ? ' EPA' : ' pts';
    for (const side of ['A', 'B']) {
      const qb = side === 'A' ? p.qbA : p.qbB;
      const card = $(`.pq-card[data-side="${side}"]`);
      card.hidden = !qb;
      if (!qb) continue;
      $('.js-name', card).textContent = qbName(qb);
      const s = qb ? calcSummary(p, qb) : null;
      $('.js-rec', card).textContent = s ? record(s) : '—';
      const f = (v) => (v === null ? '—' : (isEpa(p.metric) ? fmtSigned(v) : fmtNum(v)) + unit);
      $('.js-avgw', card).textContent = s ? f(s.avg_win) : '—';
      $('.js-avgl', card).textContent = s ? f(s.avg_loss) : '—';
      const head = [{ label: 'Bucket', cls: 'l' }, { label: 'G' }, { label: 'W' }, { label: 'L' }, ...tieHead, { label: 'Win %' }, { label: 'Field win %', field: true },
        { label: '↑ % of games', cls: 'sep' }, { label: '↑ Field %', field: true }, { label: `↑ ${recordLabel}` }, { label: '↑ Win %' }, { label: '↑ Field win %', field: true },
        { label: '↓ % of games', cls: 'sep' }, { label: '↓ Field %', field: true }, { label: `↓ ${recordLabel}` }, { label: '↓ Win %' }, { label: '↓ Field win %', field: true },
        { label: REGULAR ? 'W / L / T' : 'W / L', cls: 'l' }];
      const showColumn = (_, i) => showField || !head[i].field;
      const rows = qb ? data[qb] : [];
      const has = rows && rows.some((r) => r.games);
      const maxG = has ? d3.max(rows, (r) => r.games) : 1;
      const vs = (mine, field) => (!showField || qb === FIELD || mine === null || field === null ? '' : tone(mine - field));
      table($('.js-buckets', card), head.filter(showColumn), has ? rows.map((r) => {
        const bar = document.createElement('div'); bar.className = 'wl';
        const w = document.createElement('i'); w.className = 'w'; w.style.width = `${(r.wins / maxG) * 100}%`;
        const l = document.createElement('i'); l.className = 'l'; l.style.width = `${(r.losses / maxG) * 100}%`;
        bar.append(w, l);
        if (r.ties) {
          const t = document.createElement('i'); t.className = 't'; t.style.width = `${(r.ties / maxG) * 100}%`;
          bar.append(t);
        }
        return { cells: [cell(r.bucket, 'l'), cell(r.games), cell(r.wins), cell(r.losses), ...tieCell(r), cell(r.games ? fmtPct(r.win_pct) : '—', r.games ? vs(r.win_pct, r.f_win) : ''),
          { text: fmtPct(r.f_win), cls: 'fld', title: `Field: ${r.f_rec}` },
          cell(fmtPct(r.up_pct), 'sep'), cell(fmtPct(r.f_up_pct), 'fld'), cell(r.up_rec), cell(fmtPct(r.up_win), vs(r.up_win, r.f_up_win)), cell(fmtPct(r.f_up_win), 'fld'),
          cell(fmtPct(r.dn_pct), 'sep'), cell(fmtPct(r.f_dn_pct), 'fld'), cell(r.dn_rec), cell(fmtPct(r.dn_win), vs(r.dn_win, r.f_dn_win)), cell(fmtPct(r.f_dn_win), 'fld'),
          { node: bar, cls: 'l' }].filter(showColumn) };
      }) : [], { empty: qb ? 'No games for this QB with these filters.' : 'Pick a second quarterback above to compare.' });
    }
  }

  function renderChart(p) {
    const el = $('#leaguechart');
    el.replaceChildren();
    const rows = calcLeague(p).slice().reverse(); // low to high, left to right
    const W = el.clientWidth || 600, H = 300, m = { t: 28, r: 8, b: 48, l: 44 };
    const x = d3.scaleBand().domain(rows.map((r) => r.bucket)).range([m.l, W - m.r]).padding(0.25);
    const y = d3.scaleLinear().domain([0, 100]).range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', 'Win percentage by bucket for all QBs');
    svg.append('g').selectAll('line').data(y.ticks(5)).join('line')
      .attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).style('stroke', 'var(--grid)');
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSizeOuter(0))
      .selectAll('text').each(function () { if (x.bandwidth() < 60) d3.select(this).attr('transform', 'rotate(-25)').style('text-anchor', 'end'); });
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => `${v}%`));
    const tip = document.createElement('div'); tip.className = 'pq-tip'; tip.hidden = true; el.append(tip);
    const show = (ev, lines) => {
      tip.replaceChildren(...lines.map((t) => { const d = document.createElement('div'); d.textContent = t; return d; }));
      tip.hidden = false;
      const b = el.getBoundingClientRect();
      let left = ev.clientX - b.left + 12; if (left + tip.offsetWidth > b.width) left = ev.clientX - b.left - tip.offsetWidth - 12;
      tip.style.left = `${Math.max(0, left)}px`; tip.style.top = `${Math.max(0, ev.clientY - b.top - 10)}px`;
    };
    const hide = () => { tip.hidden = true; };
    const withGames = rows.filter((r) => r.games);
    svg.append('g').selectAll('rect').data(withGames).join('rect')
      .attr('x', (r) => x(r.bucket)).attr('width', x.bandwidth()).attr('y', (r) => y(r.win_pct)).attr('height', (r) => y(0) - y(r.win_pct))
      .style('fill', 'var(--c0)').style('opacity', 0.55)
      .on('pointermove', (ev, r) => show(ev, [`All QBs · ${r.bucket}`, `${fmtPct(r.win_pct)} win rate`, `${record(r)} in ${r.games} games`]))
      .on('pointerleave', hide);
    svg.append('g').selectAll('text').data(withGames).join('text')
      .attr('x', (r) => x(r.bucket) + x.bandwidth() / 2).attr('y', (r) => y(r.win_pct) - 6).attr('text-anchor', 'middle')
      .style('fill', 'var(--muted)').style('font-size', '12px')
      .text((r) => (x.bandwidth() > 44 ? `${Math.round(r.win_pct)}% · ${r.games}` : `${Math.round(r.win_pct)}%`));

  }

  function renderSeasonBreakdown(p) {
    $('#season-breakdown').hidden = p.from === p.to;
    if (p.from === p.to) return;
    const qbs = [...new Set([p.qbA, p.qbB].filter(Boolean))];
    const expanded = $('#season-breakdown').open;
    if (expanded && !REGULAR) loadBoxScores();
    $('#season-box-status').textContent = !REGULAR && expanded && !boxScores
      ? (boxError ? 'Season box scores are unavailable.' : 'Loading season box scores…') : '';
    const scoped = ROWS.filter((r) => inScope(r, p));
    const rows = qbs.flatMap((qb) => {
      const bySeason = d3.group(scoped.filter((r) => isQb(r, qb)), (r) => r.season);
      return [...bySeason].map(([season, played]) => {
        const games = played.filter((r) => inResult(r, p.result));
        const boxes = boxScores ? games.map((game) => boxScores.get(boxKey(game))).filter(Boolean) : [];
        const complete = games.length > 0 && boxes.length === games.length;
        const totals = complete ? boxTotals(boxes) : {};
        const team = qb === FIELD ? '—' : [...new Set(played.map((r) => r.team))].join(', ');
        return { season, qb, team, played, ...tallyResults(games), performance: avg(games.map((r) => val(r, p.metric))),
          boxCount: boxes.length, ...totals, passing_yards_pg: complete ? totals.passing_yards / games.length : null,
          rushing_yards_pg: complete ? totals.rushing_yards / games.length : null };
      });
    });
    const sorted = sortRows(rows, sorts.seasons, ['qb', 'team'], (a, b) => b.season - a.season || d3.ascending(a.qb, b.qb));
    const boxColumns = boxScores ? [...BOX_STATS, ['Pass yds/G', 'passing_yards_pg'], ['Rush yds/G', 'rushing_yards_pg'],
      ['Yds/att', 'yards_per_attempt'], ...BOX_RATES] : [];
    if (boxScores && rows.some((r) => r.boxCount < r.games)) {
      $('#season-box-status').textContent = 'Box-score totals are blank when any selected game is missing a box score.';
    }
    table($('#season-table'), [{ label: 'Season', sort: 'season' }, { label: 'QB', cls: 'l', sort: 'qb' },
      { label: 'Team', cls: 'l', sort: 'team' }, { label: 'Games', sort: 'games' }, { label: 'Record' },
      { label: `Avg ${METRIC_LABEL[p.metric]}`, sort: 'performance' },
      ...boxColumns.map(([label, key]) => ({ label, sort: key }))],
    sorted.map((r) => ({ cells: [cell(r.season), cell(qbName(r.qb), 'l'), cell(r.team, 'l'), cell(r.games),
      cell(r.games ? record(r) : '—'), cell(fmtNum(r.performance)),
      ...boxColumns.map(([, key]) => cell(key.endsWith('_pct') ? fmtPct(r[key]) :
        key.endsWith('_pg') || key === 'yards_per_attempt' ? fmtNum(r[key]) : r[key] ?? '—'))] })),
    { onSort: (k) => toggleSort('seasons', k, k === 'qb' || k === 'team'), empty: 'No seasons for these filters.' });
    if (!REGULAR) renderSeasonBaselines(p, rows, expanded);
  }

  function renderLeader(p) {
    const rows = sortRows(calcLeader(p), sorts.leader);
    table($('#leader'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'G', sort: 'games' }, { label: 'W', sort: 'wins' }, { label: 'L', sort: 'losses' }, ...tieHead,
      { label: '% top tier', sort: 'top_pct' }, { label: `Top-tier ${recordLabel}` }, { label: '% bottom tier', sort: 'bottom_pct' }, { label: `Bottom-tier ${recordLabel}` },
      { label: 'Avg net pts', sort: 'avg_net' }, { label: 'Avg QB EPA', sort: 'avg_epa' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.games), cell(r.wins), cell(r.losses), ...tieCell(r), cell(fmtPct(r.top_pct)), cell(r.top_rec),
      cell(fmtPct(r.bottom_pct)), cell(r.bottom_rec), cell(fmtNum(r.avg_net)), cell(fmtSigned(r.avg_epa))] })),
    { onSort: (k) => toggleSort('leader', k, k === 'qb'), empty: 'No QB has that many games with these filters. Lower the minimum.' });
  }

  function shareCell(matches, games, unit = 'games') {
    const node = document.createElement('span');
    const share = 100 * matches / games;
    node.className = 'pq-share';
    node.style.setProperty('--share', `${share}%`);
    node.textContent = fmtPct(share);
    return { node, title: `${matches} of ${games} ${unit}` };
  }

  function renderTraits(p) {
    const cutoffOnly = p.traitMode === 'cutoff';
    const rule = TRAIT_RULES[p.traitRule];
    const bands = list(p.metric);
    const sortName = cutoffOnly ? 'traitCutoff' : 'traitBuckets';
    const selectedGames = ROWS.filter((r) => inScope(r, p) && inResult(r, p.result));
    const leaderboard = [];
    for (const games of d3.group(selectedGames, (r) => r.qb_id).values()) {
      if (games.length < p.traitMin) continue;
      const matches = games.filter((r) => rule.matches(val(r, p.metric), p.cutoff)).length;
      const row = { qb: games[0].qb, games: games.length, matches, share: matches / games.length };
      if (!cutoffOnly) {
        row.buckets = Array(bands.length).fill(0);
        for (const r of games) row.buckets[bucketIndex(p.metric, r)] += 1;
        row.buckets.forEach((count, i) => { row[`bucket${i}`] = count / row.games; });
      }
      leaderboard.push(row);
    }

    const cutoffLabel = `% ${rule.label.toLowerCase()} ${p.cutoff}`;
    const headers = [{ label: 'QB', cls: 'l', sort: 'qb' }, { label: 'Games', sort: 'games' }, { label: cutoffLabel, sort: 'share' }];
    headers.push(...(cutoffOnly ? [{ label: 'Matching games', sort: 'matches' }]
      : bands.map((b, index) => ({ label: b.k, sort: `bucket${index}` }))));
    const rows = sortRows(leaderboard, sorts[sortName]).map((r) => ({
      cells: [cell(r.qb, 'l'), cell(r.games), shareCell(r.matches, r.games),
        ...(cutoffOnly ? [cell(r.matches)] : r.buckets.map((count) => shareCell(count, r.games)))],
    }));
    const output = $('#trait-table');
    output.setAttribute('aria-label', `Quarterback performance shares for ${METRIC_LABEL[p.metric]}`);
    table(output, headers, rows, {
      sort: sorts[sortName],
      onSort: (key) => {
        toggleSort(sortName, key, key === 'qb');
        $(`button[data-sort="${key}"]`, output).focus();
      },
      empty: 'No QB meets the minimum games for these filters.',
    });
  }

  function renderSplits(p) {
    const rows = calcSplits(p);
    table($('#splitstable'), [
      { label: 'QB', cls: 'l' }, { label: 'Games', cls: 'l' }, { label: 'G' }, { label: 'Avg net pts' }, { label: 'Avg QB EPA' }, { label: 'Avg EPA/play' },
      { label: 'Pick-6s' }, { label: '% top tier' }, { label: '% bottom tier' }, { label: 'Best EPA' }, { label: 'Worst EPA' },
    ], rows.map((r) => {
      const none = !r.games;
      return { cls: r.split === 'All' ? 'total' : '', cells: [cell(qbName(r.qb), 'l'), cell(r.split, `l ${r.split === 'Wins' ? 'good' : r.split === 'Losses' ? 'poor' : ''}`), cell(r.games),
        cell(none ? '—' : fmtNum(r.avg_net)), cell(none ? '—' : fmtSigned(r.avg_epa)), cell(none ? '—' : fmtSigned(r.avg_epa_play, 3)), cell(r.pick6),
        cell(none ? '—' : fmtPct(r.top_pct)), cell(none ? '—' : fmtPct(r.bottom_pct)), cell(none ? '—' : fmtSigned(r.best)), cell(none ? '—' : fmtSigned(r.worst))] };
    }));
  }

  function logGames(p) {
    const qbs = [p.qbA, p.qbB].filter((q) => q && q !== FIELD);
    const all = p.qbs === 'all' || (!qbs.length && p.qbA === FIELD);
    return ROWS.filter((r) => (all || qbs.includes(r.qb)) && inScope(r, p) && inResult(r, p.result));
  }

  function sortGames(rows, sort) {
    const tie = (a, b) => {
      if (sort.key === 'season') return (b.round_num - a.round_num) * sort.dir;
      if (sort.key === 'round_num') return (b.season - a.season) * sort.dir;
      return b.season - a.season || a.round_num - b.round_num;
    };
    return sortRows(rows, sort, ['qb', 'result', 'opponent'],
      (a, b) => tie(a, b) || d3.ascending(a.game_id, b.game_id) || d3.ascending(a.qb, b.qb));
  }

  let boxScores;
  let boxRequest;
  let boxError;
  let seasonBaselines;
  let baselineRequest;
  let baselineError;
  const baselineKey = (row) => `${row.season}|${row.team}|${row.qb_id}`;
  const boxKey = (game) => `${game.game_id}|${game.qb_id}`;
  const BOX_STATS = [
    ['Cmp', 'completions'], ['Att', 'attempts'], ['Pass yds', 'passing_yards'], ['Pass TD', 'passing_tds'],
    ['INT', 'passing_interceptions'], ['Sacks', 'sacks_suffered'], ['Carries', 'carries'],
    ['Rush yds', 'rushing_yards'], ['Rush TD', 'rushing_tds'], ['Fum lost', 'fumbles_lost'],
  ];

  const BOX_RATES = [
    ['Cmp %', 'completion_pct'], ['Pass TD %', 'passing_td_pct'], ['INT %', 'interception_pct'], ['Sack %', 'sack_pct'],
  ];

  function boxRates(attempts, completions, touchdowns, interceptions, sacks) {
    const pctOf = (count, total) => total ? 100 * count / total : null;
    return {
      completion_pct: pctOf(completions, attempts),
      passing_td_pct: pctOf(touchdowns, attempts),
      interception_pct: pctOf(interceptions, attempts),
      sack_pct: pctOf(sacks, attempts + sacks),
    };
  }

  function loadBoxScores() {
    if (!boxRequest) {
      boxRequest = fetch('data/qb_boxscores.json', { cache: 'no-cache' })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data) => {
          boxScores = new Map(data.map((row) => [boxKey(row),
            { ...row, fumbles_lost: row.sack_fumbles_lost + row.rushing_fumbles_lost }]));
        })
        .catch(() => { boxError = true; })
        .then(render);
    }
  }

  function boxTotals(rows) {
    const totals = Object.fromEntries(BOX_STATS.map(([, key]) => [key, d3.sum(rows, (r) => r[key])]));
    const { attempts, completions, passing_tds, passing_interceptions, sacks_suffered } = totals;
    return { ...totals, ...boxRates(attempts, completions, passing_tds, passing_interceptions, sacks_suffered),
      yards_per_attempt: attempts ? totals.passing_yards / attempts : null };
  }

  function renderSeasonBaselines(p, rows, expanded) {
    const section = $('#season-baselines');
    section.hidden = p.qbs === 'all';
    if (section.hidden || !expanded) return;
    if (!baselineRequest) {
      baselineRequest = fetch('data/qb_season_baselines.json', { cache: 'no-cache' })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data) => { seasonBaselines = new Map(data.map((row) => [baselineKey(row), row])); })
        .catch(() => { baselineError = true; })
        .then(render);
    }
    $('#baseline-status').textContent = seasonBaselines ? '' :
      baselineError ? 'Regular-season baselines are unavailable.' : 'Loading regular-season baselines…';
    if (!seasonBaselines) return;
    const metric = simMetric(p.metric);
    const entries = rows.filter((r) => r.qb !== FIELD).flatMap((r) =>
      [...new Map(r.played.map((game) => [baselineKey(game), game])).values()].map((game) => ({
        ...game, ...seasonBaselines.get(baselineKey(game)),
      })));
    entries.sort((a, b) => b.season - a.season || d3.ascending(a.qb, b.qb) || d3.ascending(a.team, b.team));
    table($('#baseline-table'), [{ label: 'Season' }, { label: 'QB', cls: 'l' }, { label: 'Team', cls: 'l' },
      { label: 'Qualifying games' }, { label: 'Adjusted regular-season avg' }, { label: 'Weight on season avg' },
      { label: `Model baseline (${METRIC_LABEL[`${metric}_era`]}/game)` }],
    entries.map((r) => ({ cells: [cell(r.season), cell(r.qb, 'l'), cell(r.team, 'l'), cell(r.n_reg ?? '—'),
      cell(fmtNum(r[`form_raw_${metric}`], 2)), cell(fmtPct(pct100(r[`shrink_${metric}`]))),
      cell(fmtNum(r[`season_form_${metric}`], 2))] })), { empty: 'No regular-season baselines for these filters.' });
  }

  function renderBoxScores(p, games) {
    const status = $('#boxscore-status');
    loadBoxScores();
    if (!boxScores) {
      status.textContent = boxError ? 'Box scores are unavailable.' : 'Loading box scores…';
      return;
    }
    const rows = games.map((game) => {
      const box = boxScores.get(boxKey(game));
      if (!box) return game;
      const rates = boxRates(box.attempts, box.completions, box.passing_tds, box.passing_interceptions, box.sacks_suffered);
      return { ...game, ...box, ...rates };
    });
    const covered = rows.filter((row) => boxScores.has(boxKey(row)));
    status.textContent = covered.length === rows.length ? '' : `Box scores available for ${covered.length} of ${rows.length} games.`;
    const groups = p.qbs === 'all' || (p.qbA === FIELD && !p.qbB) ? [[FIELD, covered]] : d3.groups(covered, (r) => r.qb);
    const summary = groups.filter(([, group]) => group.length).map(([qb, group]) => {
      const totals = boxTotals(group);
      return { cells: [cell(qbName(qb), 'l'), cell(group.length),
        ...BOX_RATES.map(([, key]) => cell(fmtPct(totals[key]))), cell(fmtNum(totals.yards_per_attempt, 2)),
        ...BOX_STATS.map(([, key]) => cell(fmtNum(totals[key] / group.length)))] };
    });
    table($('#boxscore-summary'), [{ label: 'QB', cls: 'l' }, { label: 'Games' }, ...BOX_RATES.map(([label]) => ({ label })), { label: 'Yds/att' },
      ...BOX_STATS.map(([label]) => ({ label: `${label}/game` }))], summary, { empty: 'No box scores for these filters.' });
    const sorted = sortGames(rows, sorts.box);
    table($('#boxscore-log'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'Season', sort: 'season' }, { label: 'Round', cls: 'l', sort: 'round_num' },
      { label: 'Opp', cls: 'l', sort: 'opponent' }, { label: 'Result', cls: 'l', sort: 'result' },
      ...[...BOX_STATS, ...BOX_RATES].map(([label, key]) => ({ label, sort: key })),
    ], sorted.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.season), cell(r.round, 'l'), cell(r.opponent, 'l'),
      cell(r.result, 'l'), ...BOX_STATS.map(([, key]) => cell(r[key] ?? '—')), ...BOX_RATES.map(([, key]) => cell(fmtPct(r[key])))] })),
    { onSort: (key) => toggleSort('box', key, ['qb', 'result', 'opponent', 'round_num'].includes(key)), empty: 'No games for these QBs with these filters.' });
  }

  function renderLog(p) {
    const games = logGames(p);
    if (!REGULAR && $('#boxscores').open) renderBoxScores(p, games);
    let rows = sortGames(games, sorts.log);
    if (REGULAR) {
      const scope = JSON.stringify([p.qbA, p.qbB, p.from, p.to, p.week, p.result, sorts.log.key, sorts.log.dir]);
      if (scope !== logScope) logPage = 0;
      logScope = scope;
      const first = logPage * LOG_PAGE_SIZE;
      const last = Math.min(first + LOG_PAGE_SIZE, rows.length);
      $('#log-pages').hidden = rows.length <= LOG_PAGE_SIZE;
      $('#log-range').textContent = rows.length ? `${first + 1}–${last} of ${rows.length.toLocaleString('en-US')}` : '';
      $('#log-previous').disabled = first === 0;
      $('#log-next').disabled = last === rows.length;
      rows = rows.slice(first, last);
    }
    table($('#log'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'Season', sort: 'season' }, { label: REGULAR ? 'Week' : 'Round', cls: 'l', sort: 'round_num' }, { label: 'Opp', cls: 'l', sort: 'opponent' },
      { label: 'Result', cls: 'l', sort: 'result' }, { label: 'Pts', sort: 'team_points' }, { label: 'Opp pts', sort: 'opp_points' }, { label: 'Def/ST pts' },
      { label: 'Pick-6', sort: 'pick6' }, { label: 'QB fumble TD', sort: 'qb_fumble6' }, { label: 'Net pts', sort: 'net_points' }, { label: 'Era-adj. net', sort: 'net_points_era' },
      { label: 'QB EPA', sort: 'qb_epa' }, { label: 'Era-adj. EPA', sort: 'qb_epa_era' }, { label: 'EPA/play', sort: 'qb_epa_per_play' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.season), cell(REGULAR ? r.week : r.round, 'l'), cell(r.opponent, 'l'), cell(r.result, `l ${r.result === 'W' ? 'good' : r.result === 'L' ? 'poor' : ''}`),
      cell(r.team_points), cell(r.opp_points), cell(r.non_offensive_points), cell(r.pick6), cell(r.qb_fumble6), cell(r.net_points), cell(fmtNum(r.net_points_era)),
      cell(fmtSigned(r.qb_epa, 2)), cell(fmtSigned(r.qb_epa_era, 2)), cell(fmtSigned(r.qb_epa_per_play, 3))] })),
    { onSort: (k) => toggleSort('log', k, ['qb', 'result', 'opponent', 'round_num'].includes(k)), empty: 'No games for these QBs with these filters.' });
  }

  function renderX(p) {
    const field = p.qbs === 'all';
    for (const side of field ? [] : ['A', 'B']) {
      const qb = side === 'A' ? p.qbA : p.qbB;
      const card = $(`.pq-card[data-xside="${side}"]`);
      card.hidden = !qb;
      if (!qb) continue;
      $('.js-name', card).textContent = qbName(qb);
      const stats = $('.js-xstats', card); stats.replaceChildren();
      const { rows, total } = calcX(p, qb);
      const col = qb === FIELD ? '' : tone(total.woe);
      for (const [label, text, cls] of [['Actual wins', String(total.wins)], ['Expected wins', fmtNum(total.exp_wins)], ['Wins over expected', fmtSigned(total.woe), col],
        ['Win %', fmtPct(total.win_pct)], ['Expected win %', fmtPct(total.exp_pct)], ['Win % over expected', total.pct_oe === null ? '—' : `${fmtSigned(total.pct_oe)} pts`, col]]) {
        const d = document.createElement('div'); d.className = 'pq-stat';
        const a = document.createElement('span'); a.textContent = label;
        const b = document.createElement('b'); b.textContent = text; if (cls) b.className = cls;
        d.append(a, b); stats.append(d);
      }
      const maxAbs = d3.max(rows, (r) => Math.abs(r.woe)) || 1;
      const body = rows.map((r) => {
        const none = !r.games, c = none || qb === FIELD ? '' : tone(r.woe);
        const bar = document.createElement('div'); bar.className = 'div';
        const i = document.createElement('i'); const w = Math.min(50, (Math.abs(r.woe) / maxAbs) * 50);
        if (r.woe < 0) { i.className = 'l'; i.style.background = 'var(--bad)'; i.style.width = `${w}%`; i.style.marginLeft = `${50 - w}%`; }
        else { i.style.background = 'var(--ok)'; i.style.width = `${w}%`; i.style.marginLeft = '50%'; }
        bar.append(i);
        return { cells: [cell(r.bucket, 'l'), cell(r.games), cell(r.wins), cell(r.losses), ...tieCell(r), cell(none ? '—' : fmtPct(r.win_pct)), cell(fmtPct(r.exp_pct)),
          cell(none ? '—' : fmtSigned(r.pct_oe), c), cell(none ? '—' : fmtNum(r.exp_wins, 2)), cell(none ? '—' : fmtSigned(r.woe, 2), c), { node: bar, cls: 'l' }] };
      });
      body.push({ cls: 'total', cells: [cell('Total', 'l'), cell(total.games), cell(total.wins), cell(total.losses), ...tieCell(total), cell(fmtPct(total.win_pct)), cell(fmtPct(total.exp_pct)),
        cell(total.pct_oe === null ? '—' : fmtSigned(total.pct_oe), col), cell(fmtNum(total.exp_wins, 2)), cell(fmtSigned(total.woe, 2), col), cell('')] });
      table($('.js-xtable', card), [{ label: 'Bucket', cls: 'l' }, { label: 'G' }, { label: 'W' }, { label: 'L' }, ...tieHead, { label: 'Win %' }, { label: 'Expected win %' },
        { label: 'Win % over exp. (pts)' }, { label: 'Expected W' }, { label: 'W over expected' }, { label: 'Under / over', cls: 'l' }],
      total.games ? body : [], { empty: 'No games for this QB with these filters.' });
    }
    if (!field) return;
    const rows = sortRows(calcXBoard(p), sorts.xboard);
    table($('#xboard'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'G', sort: 'games' }, { label: 'W', sort: 'wins' }, { label: 'L', sort: 'losses' }, ...tieHead,
      { label: 'Expected W', sort: 'exp_wins' }, { label: 'W over expected', sort: 'wins_over_exp' }, { label: 'Per 10 games', sort: 'per10' },
      { label: 'Win %', sort: 'win_pct' }, { label: 'Expected win %', sort: 'exp_win_pct' }, { label: 'Win % over exp. (pts)', sort: 'pct_oe' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.games), cell(r.wins), cell(r.losses), ...tieCell(r), cell(fmtNum(r.exp_wins)), cell(fmtSigned(r.wins_over_exp), tone(r.wins_over_exp)),
      cell(fmtSigned(r.per10)), cell(fmtPct(r.win_pct)), cell(fmtPct(r.exp_win_pct)), cell(fmtSigned(r.pct_oe), tone(r.wins_over_exp))] })),
    { onSort: (k) => toggleSort('xboard', k, k === 'qb'), empty: 'No QB has that many games with these filters. Lower the minimum.' });
  }

  function syncTabs(tabs, key, value) {
    tabs.forEach((tab) => {
      const selected = tab.dataset[key] === value;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
  }

  function syncControls(p) {
    for (const id of ['qbA', 'qbB']) $(`#${id}`).value = REGULAR ? qbName(S[id]) : S[id];
    for (const id of ['round', 'week', 'result', 'metric', 'mode', 'proj', 'opp', 'traitMode', 'traitRule']) $(`#${id}`).value = S[id] ?? '';
    $('#traitMin').value = S.traitMin;
    $('#trait-cutoff').value = p.cutoff;
    $('#from').value = String(S.from); $('#to').value = String(S.to);
    $$('.js-min').forEach((el) => { el.value = String(S.period === 'all' ? S.min : S.seasonMin); });
    const titles = S.tab === 'tab-titles';
    const runs = S.tab === 'tab-runs';
    const graphs = S.tab === 'tab-graphs';
    const research = S.tab === 'tab-drives' || graphs;
    const driveContext = $('#drive-context');
    if (research && driveContext.dataset.tab !== S.tab) driveContext.open = true;
    driveContext.dataset.tab = S.tab;
    driveContext.hidden = !research;
    $('#drive-status').hidden = !research;
    $('.pq').classList.toggle('pq-graph-workspace', graphs);
    $('#analysis-tabs').hidden = research;
    $('#research-period-filter').hidden = !research;
    $('#research-period').value = S.period;
    const field = S.qbs === 'all';
    const infoView = INFO_TABS.includes(S.tab);
    $('#qbs').value = S.qbs;
    const workspace = S.period === 'all' ? S.qbs : S.period;
    const panel = $('#workspace-panel');
    const filters = $('#filters');
    const graphFilters = $('#graph-filter-body');
    if (graphs && filters.parentElement !== graphFilters) graphFilters.append(filters, driveContext);
    if (!graphs && filters.parentElement === graphFilters) {
      panel.insertBefore(filters, $('#qb-profiles'));
      panel.insertBefore(driveContext, $('#graph-filters'));
    }
    $('#graph-filters').hidden = !graphs;
    if (graphs) {
      const period = p.period === 'all' ? 'All seasons' : p.from === p.to ? p.from : `${p.from}–${p.to}`;
      const scope = field ? 'All QBs' : [p.qbA, p.qbB].filter(Boolean).map(qbName).join(' vs ');
      $('#graph-filter-caption').textContent = `· ${period} · ${scope}`;
    }
    filters.hidden = titles && field && p.period === 'all';
    panel.hidden = infoView;
    panel.setAttribute('aria-labelledby', research ? `nav-${S.tab.slice('tab-'.length)}` : `view-${workspace}`);
    $('#qbs-filter').hidden = !research && (S.period === 'all' || S.tab === 'tab-traits');
    syncTabs($$('#workspace-tabs [role="tab"]'), 'view', infoView || research ? S.tab.slice('tab-'.length) : workspace);
    if (research && panel.dataset.currentTab !== S.tab) {
      const nav = $('#workspace-tabs');
      const active = $('[aria-selected="true"]', nav).getBoundingClientRect();
      const strip = nav.getBoundingClientRect();
      if (active.right > strip.right || active.left < strip.left) {
        nav.scrollLeft += (active.left + active.right - strip.left - strip.right) / 2;
      }
    }
    panel.dataset.currentTab = S.tab;
    $('#qbA-filter').hidden = S.qbs === 'all';
    $('#qbB-filter').hidden = S.qbs !== 'compare';
    $('#qbA-label').textContent = S.qbs === 'one' ? 'Quarterback' : 'Quarterback A';
    $('#from-label').textContent = S.period === 'single' ? 'Season' : 'First season';
    $('#from-filter').hidden = S.period === 'all';
    $('#to-filter').hidden = S.period !== 'range';
    $('#round-filter').hidden = REGULAR || titles || runs || research;
    $('#week-filter').hidden = !REGULAR || research;
    $('#result-filter').hidden = titles || runs || research || S.tab === 'tab-xwins' || (!field && S.tab === 'tab-rankings');
    $('#field-headline').hidden = !field;
    $('#league').hidden = !field;
    $('#leaderboard').hidden = !field;
    $('#splits').hidden = field;
    $('#xwins').hidden = field;
    $('#xboard-section').hidden = !field;
    $('#titles-h2h').hidden = field;
    $('#titles-board-section').hidden = !field || S.period !== 'all';
    $('#titles-season-section').hidden = !field;
    $('#titles-totalnote').hidden = !field || S.period !== 'all';
    $('#nav-rankings').textContent = field ? 'Consistency' : REGULAR ? 'Result splits' : 'Win/loss splits';
    $('#metric-filter').hidden = titles || runs || research || S.tab === 'tab-log';
    $('#title-metric').value = simMetric(S.metric);
    $('#nav-runs').hidden = REGULAR || workspace !== 'one';
    syncTabs($$('#analysis-tabs [role="tab"]'), 'tab', S.tab);
    $$('.pq-tab').forEach((t) => { t.hidden = t.id !== S.tab; });
  }

  let profiles = {};
  let profileRequest;
  let profileSelection;
  const playersByName = new Map();

  function renderProfiles(p) {
    const section = $('#qb-profiles');
    const showBio = p.period === 'all' && p.qbs === 'one' && !INFO_TABS.includes(p.tab)
      && p.tab !== 'tab-graphs' && p.tab !== 'tab-drives' && p.qbA && p.qbA !== FIELD;
    const names = showBio ? [p.qbA] : [];
    section.hidden = !names.length;
    if (!names.length) return;
    if (!profileRequest) {
      profileRequest = fetch('data/qb_profiles.json', { cache: 'no-cache' })
        .then((res) => res.ok ? res.json() : {})
        .catch(() => ({}))
        .then((data) => {
          profiles = data;
          profileSelection = undefined;
          renderProfiles(P());
        });
    }
    const selection = names.join('|');
    if (profileSelection === selection) return;
    profileSelection = selection;
    section.replaceChildren(...names.map((qb) => {
      const { id, teams } = playersByName.get(qb);
      const bio = profiles[id] || {};
      const name = bio.display_name || qb;
      const card = document.createElement('article');
      card.className = 'pq-bio';
      const portrait = document.createElement('div');
      portrait.className = 'pq-portrait';
      portrait.setAttribute('aria-hidden', 'true');
      const initials = name.includes(' ') ? name.split(' ').map((part) => part[0]).slice(0, 2).join('') : name.split('.').map((part) => part[0]).join('');
      portrait.textContent = initials;
      if (bio.headshot) {
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => img.remove(), { once: true });
        img.src = bio.headshot;
        portrait.append(img);
      }
      const body = document.createElement('div');
      const heading = document.createElement('h2');
      heading.textContent = name;
      const teamLine = document.createElement('p');
      teamLine.className = 'pq-note pq-bio-teams';
      teamLine.textContent = [...teams].join(' · ');
      const details = document.createElement('dl');
      const draft = bio.draft_year && [bio.draft_year, bio.draft_team,
        bio.draft_round && `Round ${bio.draft_round}`, bio.draft_pick && `Pick ${bio.draft_pick}`].filter(Boolean).join(' · ');
      const height = bio.height && `${Math.floor(bio.height / 12)}′ ${bio.height % 12}″`;
      const size = [height, bio.weight && `${bio.weight} lb`].filter(Boolean).join(' · ');
      for (const [label, value] of [['College', bio.college_name], ['Draft', draft], ['Size', size],
        ['Rookie season', bio.rookie_season]]) {
        if (!value) continue;
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label;
        description.textContent = value;
        details.append(term, description);
      }
      body.append(heading, teamLine);
      if (details.childElementCount) {
        const bioDetails = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Player bio';
        bioDetails.append(summary, details);
        body.append(bioDetails);
      }
      card.append(portrait, body);
      return card;
    }));
  }

  const RUN_METRICS = {
    epa: { label: 'QB total EPA', value: (r) => r.qb_epa, format: (v) => fmtSigned(v, 2) },
    epa_play: { label: 'QB EPA per play', value: (r) => r.qb_epa_per_play, format: (v) => fmtSigned(v, 3) },
    epa_era: { label: 'Era-adjusted QB EPA', value: (r) => r.qb_epa_era, format: (v) => fmtSigned(v, 2) },
    net: { label: 'Net points', value: (r) => r.net_points, format: String },
    net_era: { label: 'Era-adjusted net points', value: (r) => r.net_points_era, format: (v) => fmtNum(v, 1) },
  };
  const runSimWatches = new Set();

  function playoffRunLink(qb, season, text, selected = false) {
    const target = { qbs: 'one', period: 'all', qbA: qb, tab: 'tab-runs', runSeason: String(season) };
    if (S.tab === 'tab-titles') Object.assign(target, { runOrder: 'title', runShowAll: '0' });
    const link = document.createElement('a');
    link.href = hashFor({ ...S, ...target });
    link.textContent = text;
    link.setAttribute('aria-label', `${qb} ${season} playoff run`);
    if (selected) link.setAttribute('aria-current', 'true');
    link.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      Object.assign(S, target);
      render();
      $('#run-heading').focus();
    });
    return { node: link, cls: 'l' };
  }

  function renderRunChart(games, career, metric) {
    const [min, max] = d3.extent(career, metric.value);
    const scale = d3.scaleLinear().domain([Math.min(0, min), Math.max(0, max)]).range([0, 100]);
    const zero = scale(0);
    const rows = d3.select($('#run-game-chart')).style('--zero', `${zero}%`)
      .selectAll('.pq-run-bar-row').data(games).join('div').attr('class', 'pq-run-bar-row');
    rows.selectAll('.pq-run-opponent').data((r) => [r]).join('span').attr('class', 'pq-run-opponent')
      .text((r) => `${r.round} · ${r.opponent}`);
    const tracks = rows.selectAll('.pq-run-track').data((r) => [r]).join('span').attr('class', 'pq-run-track');
    tracks.selectAll('.pq-run-bar').data((r) => [metric.value(r)]).join('span')
      .attr('class', (value) => value < 0 ? 'pq-run-bar negative' : 'pq-run-bar')
      .style('left', (value) => `${Math.min(zero, scale(value))}%`)
      .style('width', (value) => `${Math.abs(scale(value) - zero)}%`);
    rows.selectAll('.pq-run-value').data((r) => [metric.value(r)]).join('span').attr('class', 'pq-run-value').text(metric.format);
  }

  function renderPlayoffRuns(p) {
    const career = ROWS.filter((r) => r.qb === p.qbA);
    const titleMode = p.runOrder === 'title';
    const model = SIMS[p.opp];
    const titleChances = new Map(titleMode && model ? model.seasonRows.filter((r) =>
      r.qb_id === career[0]?.qb_id && r.metric === simMetric(p.metric) && r.mode === p.mode && r.projection === p.proj
    ).map((r) => [`${r.season}|${r.team}`, r.title]) : []);
    if (titleMode && !model && career.length && !runSimWatches.has(p.opp)) {
      runSimWatches.add(p.opp);
      loadSim(p.opp).then(() => { if (S.tab === 'tab-runs' && S.opp === p.opp) render(); });
    }
    const runs = d3.group(career, (r) => String(r.season));
    const ranked = [...runs].map(([year, games]) => ({
      year, season: +year, team: games[0].team, ...tallyResults(games),
      epa: d3.mean(games, (r) => r.qb_epa), net: d3.mean(games, (r) => r.net_points),
      title: titleChances.get(`${year}|${games[0].team}`) ?? null,
    }));
    const ordered = sortRows(ranked, { key: p.runOrder, dir: -1 }, [], (a, b) => b.season - a.season);
    const years = ordered.map((r) => r.year);
    const select = $('#runSeason');
    S.runSeason = runs.has(S.runSeason) ? S.runSeason : years[0] ?? '';
    const optionsKey = `${p.qbA}|${years.join(',')}`;
    if (select.dataset.options !== optionsKey) {
      select.replaceChildren(...ordered.map((r) => new Option(`${r.year} · ${r.team}`, r.year)));
      select.dataset.options = optionsKey;
    }
    select.value = S.runSeason;
    $('#runOrder').value = p.runOrder;
    select.disabled = !years.length;
    $('#run-empty').hidden = years.length > 0;
    $('#run-list').hidden = !years.length;
    $('#run-details').hidden = !years.length;
    if (!years.length) return;

    const modelNote = $('#run-model-note');
    modelNote.hidden = !titleMode;
    if (titleMode) {
      if (model) {
        const settings = ['title-metric', 'mode', 'proj', 'opp'].map((id) => $(`#${id}`).selectedOptions[0].textContent).join(' · ');
        modelNote.textContent = ordered.some((r) => r.title !== null) ? settings : `No title chances for this QB under these settings. ${settings}`;
      } else {
        modelNote.textContent = simErrors[p.opp] ? 'Title chances are unavailable. Runs are listed by season.' : 'Loading modeled title chances…';
      }
    }
    const visible = p.runShowAll === '1' ? ordered : ordered.slice(0, 6);
    const more = $('#run-more');
    more.hidden = ordered.length <= 6;
    more.textContent = p.runShowAll === '1' ? 'Show first 6 runs' : `Show all ${ordered.length} runs`;
    more.setAttribute('aria-expanded', String(p.runShowAll === '1'));
    table($('#run-career'), [
      { label: 'Season', cls: 'l' }, { label: 'Team', cls: 'l' }, { label: 'Record' },
      { label: 'QB EPA/game' }, { label: 'Net points/game' }, ...(titleMode ? [{ label: 'Modeled title chance' }] : []),
    ], visible.map((r) => ({ cls: r.year === S.runSeason ? 'pq-run-selected' : '', cells: [
      playoffRunLink(p.qbA, r.year, r.year, r.year === S.runSeason), cell(r.team, 'l'), cell(record(r)),
      cell(fmtSigned(r.epa, 2)), cell(fmtNum(r.net)), ...(titleMode ? [cell(fmtPct(pct100(r.title)))] : []),
    ] })));
    const games = runs.get(S.runSeason).sort((a, b) => d3.ascending(a.round_num, b.round_num));
    const showBenchmarks = p.runBenchmarks === '1';
    const fieldScope = { from: SEASONS[0], to: SEASONS[1] };
    const netRates = showBenchmarks ? fieldWinRates({ ...fieldScope, metric: 'net' }) : null;
    const epaRates = showBenchmarks ? fieldWinRates({ ...fieldScope, metric: 'epa' }) : null;
    const formatEpa = (value) => fmtSigned(value, 2);
    $('#run-heading').textContent = `${S.runSeason} playoff run`;
    $('#runMetric').value = p.runMetric;
    $('#runBenchmarks').checked = showBenchmarks;
    $('#run-win-note').hidden = !showBenchmarks;
    const hasPartial = games.some((r) => r.partial_game);
    $('#run-partial-note').hidden = !hasPartial;
    const description = [showBenchmarks && 'run-win-note', hasPartial && 'run-partial-note'].filter(Boolean).join(' ');
    const gameTable = $('#run-games');
    if (description) gameTable.setAttribute('aria-describedby', description);
    else gameTable.removeAttribute('aria-describedby');
    $('#run-team').textContent = games[0].team;
    $('#run-record').textContent = record(tallyResults(games));
    $('#run-epa').textContent = formatEpa(d3.sum(games, (r) => r.qb_epa));
    $('#run-net').textContent = d3.sum(games, (r) => r.net_points);
    renderRunChart(games, career, RUN_METRICS[p.runMetric]);
    table(gameTable, [
      { label: 'Round', cls: 'l' }, { label: 'Opponent', cls: 'l' }, { label: 'Result' },
      { label: 'QB plays' }, { label: 'QB total EPA' }, { label: 'QB EPA/play' }, { label: 'Net points' },
      ...(showBenchmarks ? [{ label: 'EPA bucket win %' }, { label: 'Net points bucket win %' }] : []),
    ], games.map((r) => ({
      cells: [
        cell(r.round, 'l'), cell(r.opponent, 'l'),
        cell(`${r.result} ${r.team_points}–${r.opp_points}`, r.result === 'W' ? 'good' : 'poor'),
        cell(`${r.qb_plays}${r.partial_game ? ' †' : ''}`), cell(formatEpa(r.qb_epa)),
        cell(fmtSigned(r.qb_epa_per_play, 3)), cell(r.net_points),
        ...(showBenchmarks ? [
          cell(fmtPct(pct100(epaRates.get(bucket('epa', r))))), cell(fmtPct(pct100(netRates.get(bucket('net', r))))),
        ] : []),
      ],
    })));
  }

  const DRIVE_METRICS = {
    points: { label: 'Points/drive', index: 0, edges: [1, 2, 3, 4], labels: ['Below 1', '1 to <2', '2 to <3', '3 to <4', '4+'] },
    offense: { label: 'Off. EPA/drive', index: 1, edges: [-1, 0, 1, 2], labels: ['Below −1', '−1 to <0', '0 to <1', '1 to <2', '2+'] },
    qb: { label: 'QB EPA/drive', index: 2, edges: [-1, 0, 1, 2], labels: ['Below −1', '−1 to <0', '0 to <1', '1 to <2', '2+'] },
    play: { label: 'QB EPA/play', index: 3, edges: [-0.25, 0, 0.25, 0.5], labels: ['Below −0.25', '−0.25 to <0', '0 to <0.25', '0.25 to <0.50', '0.50+'] },
  };
  const GRAPH_METRICS = {
    ...DRIVE_METRICS,
    tdDrives: { label: 'Touchdown drives %', percent: true, drive: (rows) => d3.mean(rows, (r) => r.points >= 6 ? 100 : 0) },
    scoringDrives: { label: 'Scoring drives %', percent: true, drive: (rows) => d3.mean(rows, (r) => r.points > 0 ? 100 : 0) },
    positiveDrives: { label: 'Positive EPA drives %', percent: true, drive: (rows, p) => {
      const field = p.driveSample === 'full' ? 'full_epa' : 'offense_epa';
      return d3.mean(rows, (r) => Number.isFinite(r[field]) ? (r[field] > 0 ? 100 : 0) : null);
    } },
    drivesGame: { label: 'Matching drives per game', drive: (rows) => rows.length },
    qbPlaysDrive: { label: 'QB plays per drive', drive: (rows) => d3.mean(rows, (r) => r.qb_plays ?? 0) },
    win: { label: 'Actual win %', percent: true, team: true, value: (game) => game ? Number(game.result === 'W') * 100 : null },
    margin: { label: 'Final scoring margin', team: true, value: (game) => game ? game.team_points - game.opp_points : null },
    pointsFor: { label: 'Final points scored', team: true, value: (game) => game?.team_points },
    pointsAgainst: { label: 'Final points allowed', team: true, value: (game) => game?.opp_points },
    netGame: { label: 'Full-game net points', value: (game) => game?.net_points },
    epaGame: { label: 'Full-game QB EPA', value: (game) => game?.qb_epa },
    netEra: { label: 'Era-adjusted net points/game', value: (game) => game?.net_points_era },
    epaEra: { label: 'Era-adjusted QB EPA/game', value: (game) => game?.qb_epa_era },
    epaGamePlay: { label: 'Full-game QB EPA/play', value: (game) => game?.qb_epa_per_play },
  };
  const DRIVE_SELECTS = ['driveQuarter', 'driveWp', 'driveAge', 'driveSample', 'driveRank', 'graphRate'];
  const DRIVE_INPUTS = ['driveWpMin', 'driveWpMax', 'driveAgeMin', 'driveAgeMax', 'driveMin', 'driveMinMatching'];
  const GRAPH_TOGGLES = ['graphLabels', 'graphSize', 'graphTrend'];
  const AGE_EDGES = [25, 30, 35, 40];
  let driveData, driveRequest, driveError;
  let driveCsv, graphCsv, graphPlot;
  const driveMetricValue = (r, m, sample) => [
    r.points, sample === 'full' ? r.full_epa : r.offense_epa, r.qb_epa,
    r.qb_plays ? r.qb_epa / r.qb_plays : null,
  ][m.index];
  const driveFormat = (value, metric) => metric.index ? fmtSigned(value, 2) : fmtNum(value, 2);

  function loadDrives() {
    const dataset = REGULAR ? 'regular' : 'playoff';
    return fetch(`data/qb_drives_${dataset}.json.gz`, { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json();
      })
      .then((data) => {
        if (!data.games || !data.fields.includes('age')) throw new Error('Drive data is missing game context.');
        data.rows = data.rows.map((row) => Object.fromEntries(data.fields.map((key, i) => [key, row[i]])));
        data.playerIndex = new Map(data.players.map((id, i) => [id, i]));
        const gamesById = d3.index(ROWS, (r) => r.game_id, (r) => r.team);
        data.gameResults = data.games.map(([id, team]) => gamesById.get(id)?.get(team));
        driveData = data;
      }).catch((error) => { driveError = error; })
      .finally(() => {
        if (S.tab === 'tab-drives') renderDrives(P());
        if (S.tab === 'tab-graphs') renderGraphs(P());
      });
  }

  function driveNumber(id, value) {
    if (id === 'driveMin' || id === 'driveMinMatching') {
      const number = Number(value);
      return String(Number.isSafeInteger(number) && number > 0 ? number : id === 'driveMin' ? 5 : 1);
    }
    if (value === '' || !Number.isFinite(Number(value))) return '';
    const field = $(`#${id}`);
    const number = Math.max(+field.min, Math.min(+field.max, Number(value)));
    return String(field.step === 'any' ? number : Math.round(number));
  }

  function inDriveRange(value, min, max) {
    return Number.isFinite(value) && (min === '' || value >= +min) && (max === '' || value <= +max);
  }

  function selectedDrives(p) {
    for (const id of [...DRIVE_SELECTS, ...DRIVE_INPUTS, 'driveMetric', 'graphX', 'graphY']) $(`#${id}`).value = S[id];
    $$('.drive-age-bound').forEach((el) => { el.hidden = p.driveAge !== 'custom'; });
    $$('.drive-wp-bound').forEach((el) => { el.hidden = p.driveWp !== 'custom'; });
    if (!driveData) {
      $('#drive-status').textContent = driveError ? 'Drive data is unavailable.' : 'Loading drive data…';
      if (!driveRequest) driveRequest = loadDrives();
      return null;
    }
    const games = driveData.rows.filter((r) => {
      if (r.season < p.from || r.season > p.to) return false;
      if (p.driveQuarter && (p.driveQuarter === 'ot' ? r.quarter <= 4 : r.quarter !== +p.driveQuarter)) return false;
      const wp = p.driveWp === 'custom'
        ? r.start_wp !== null && inDriveRange(Math.round(r.start_wp * 10000) / 100, p.driveWpMin, p.driveWpMax)
        : !p.driveWp || r.wp === +p.driveWp;
      const age = p.driveAge === 'custom' ? inDriveRange(r.age, p.driveAgeMin, p.driveAgeMax)
        : !p.driveAge || (r.age === null ? -1 : d3.bisectRight(AGE_EDGES, r.age)) === +p.driveAge;
      return wp && age;
    });
    const [first, last] = d3.extent(driveData.rows, (r) => r.season);
    const reversed = (min, max) => min !== '' && max !== '' && +min > +max;
    const invalid = (p.driveAge === 'custom' && reversed(p.driveAgeMin, p.driveAgeMax))
      || (p.driveWp === 'custom' && reversed(p.driveWpMin, p.driveWpMax));
    $('#drive-status').textContent = invalid ? 'The minimum must be lower than or equal to the maximum.'
      : `Completed seasons ${first}–${last} · ${games.length.toLocaleString('en-US')} full-sample drives in these filters.`;
    return games;
  }

  function driveStats(rows, metric, sample) {
    let count = 0, total = 0, weight = 0, residual = 0, adjustedWeight = 0;
    for (const row of rows) {
      const value = driveMetricValue(row, metric, sample);
      if (!Number.isFinite(value)) continue;
      const w = metric.index === 3 ? row.qb_plays : 1;
      const expected = row[`${sample}_expected`][metric.index];
      count++;
      total += value * w;
      weight += w;
      if (Number.isFinite(expected)) {
        residual += (value - expected) * w;
        adjustedWeight += w;
      }
    }
    return { count, observed: weight ? total / weight : null,
      adjusted: adjustedWeight ? driveData.reference[sample][metric.index] + residual / adjustedWeight : null };
  }

  function driveGameBuckets(games, metric, minimum) {
    const eligible = games.filter((g) => g.count >= minimum);
    const buckets = Array(metric.labels.length).fill(0);
    for (const game of eligible) buckets[d3.bisectRight(metric.edges, game.observed)]++;
    return {
      count: eligible.length,
      observed: d3.mean(eligible, (g) => g.observed),
      adjusted: d3.mean(eligible, (g) => g.adjusted),
      buckets,
    };
  }

  function renderDrives(p) {
    const games = selectedDrives(p);
    $('#drive-results').hidden = !driveData;
    $('#drive-distributions').hidden = !driveData;
    if (!games) return;
    const byPlayer = d3.group(games, (r) => r.qb);
    const selections = [...new Set([p.qbA, p.qbB].filter((qb) => qb && qb !== FIELD))];
    const cohorts = [...selections.map((qb) => {
      const index = driveData.playerIndex.get(playersByName.get(qb)?.id);
      return { label: qb, rows: byPlayer.get(index) || [] };
    }), { label: FIELD_LABEL, rows: games }];
    const metrics = Object.values(DRIVE_METRICS);
    table($('#drive-summary'), [
      { label: 'QB', cls: 'l' }, { label: 'Sample', cls: 'l' }, { label: 'Drives' }, { label: 'QB EPA drives' },
      ...metrics.map((m) => ({ label: `${m.label} (raw / adj.)` })),
    ], cohorts.flatMap(({ label, rows }) => [
      ['full', 'Full', rows], ['scoring', 'Scoring-focused', rows.filter((r) => r.scoring)],
    ].map(([sample, name, included]) => {
      const stats = metrics.map((m) => driveStats(included, m, sample));
      return { cells: [cell(label, 'l'), cell(name, 'l'), cell(included.length), cell(stats[2].count),
        ...stats.map((s, i) => cell(`${driveFormat(s.observed, metrics[i])} / ${driveFormat(s.adjusted, metrics[i])}`))] };
    })));

    const metric = DRIVE_METRICS[p.driveMetric];
    const field = p.qbs === 'all' || !selections.length;
    $('#drive-min-filter').hidden = !field;
    const sample = p.driveSample;
    const bucketDrives = games.filter((r) => r.qb !== null && (sample === 'full' || r.scoring));
    const statsByQb = d3.rollup(bucketDrives, (rows) => driveStats(rows, metric, sample), (r) => r.qb, (r) => r.game);
    const leagueGames = [...statsByQb.values()].flatMap((gamesById) => [...gamesById.values()]);
    const minimum = +p.driveMinMatching;
    const league = { label: FIELD_LABEL, ...driveGameBuckets(leagueGames, metric, minimum) };
    const rowFor = (label, gamesById) => ({ label, ...driveGameBuckets(gamesById ? [...gamesById.values()] : [], metric, minimum) });
    let buckets;
    if (field) {
      const players = [...statsByQb].map(([index, gamesById]) => rowFor(driveData.names[index], gamesById))
        .filter((r) => r.count >= +p.driveMin)
        .sort((a, b) => d3.descending(a[p.driveRank] ?? -Infinity, b[p.driveRank] ?? -Infinity) || d3.ascending(a.label, b.label));
      buckets = [league, ...players];
    } else {
      buckets = [...selections.map((qb) => rowFor(qb, statsByQb.get(driveData.playerIndex.get(playersByName.get(qb)?.id)))), league];
    }
    table($('#drive-buckets'), [
      { label: 'QB', cls: 'l' }, { label: 'Eligible QB-games' }, { label: 'Avg game rate' }, { label: 'Avg adjusted game rate' },
      ...metric.labels.map((label) => ({ label })),
    ], buckets.map((r) => ({ cells: [
      cell(r.label, 'l'), cell(r.count), cell(driveFormat(r.observed, metric)), cell(driveFormat(r.adjusted, metric)),
      ...r.buckets.map((n) => r.count ? shareCell(n, r.count, 'QB-games') : cell('—')),
    ] })));
    const settings = exportSettings(p);
    driveCsv = [[...settings.headers, 'Metric', 'Rank by', 'QB', 'Eligible QB-games', 'Observed', 'Adjusted', ...metric.labels],
      ...buckets.map((r) => [...settings.values, metric.label, p.driveRank, r.label, r.count, r.observed, r.adjusted, ...r.buckets])];
  }

  function exportSettings(p) {
    const fields = ['driveQuarter', 'driveWp', 'driveWpMin', 'driveWpMax', 'driveAge', 'driveAgeMin', 'driveAgeMax', 'driveSample', 'driveMin', 'driveMinMatching'];
    return {
      headers: ['Dataset', 'From season', 'To season', ...fields],
      values: [REGULAR ? 'Regular season' : 'Playoffs', p.from, p.to, ...fields.map((id) => {
        const control = $(`#${id}`);
        return control.selectedOptions ? control.selectedOptions[0]?.textContent : p[id];
      })],
    };
  }

  function downloadDriveCsv(filename, rows) {
    if (!rows?.length) return;
    const csv = rows.map((row) => row.map((field) => {
      const value = typeof field === 'string' && /^[=+@-]/.test(field) ? `'${field}` : String(field ?? '');
      return `"${value.replaceAll('"', '""')}"`;
    }).join(',')).join('\r\n');
    downloadBlob(filename, new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadGraphImage() {
    const original = $('#graph-scatter svg');
    if (!original) return;
    const svg = original.cloneNode(true);
    const computed = getComputedStyle(original);
    const rootStyle = getComputedStyle(document.documentElement);
    const color = (name) => computed.getPropertyValue(name).trim() || rootStyle.getPropertyValue(name).trim();
    const [,, width, height] = svg.getAttribute('viewBox').split(' ');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    const style = document.createElementNS(svg.namespaceURI, 'style');
    style.textContent = `
      text { font-family: system-ui, sans-serif; }
      .tick text { fill: ${color('--muted')}; font-size: 12px; }
      .domain, .tick line { stroke: ${color('--line')}; }
      .pq-graph-grid line { stroke: ${color('--grid')}; }
      .pq-graph-grid .domain { display: none; }
      .pq-graph-axis { text-anchor: middle; fill: ${color('--fg')}; font-size: 13px; font-weight: 600; }
      .pq-graph-dot { fill-opacity: .85; stroke: ${color('--panel')}; stroke-width: 1px; }
      .pq-graph-trend { stroke: ${color('--muted')}; stroke-width: 2px; stroke-dasharray: 7 4; }
      .pq-graph-name { fill: ${color('--fg')}; stroke: ${color('--panel')}; stroke-width: 3px; paint-order: stroke; }
      .pq-graph-leader { stroke: ${color('--muted')}; stroke-opacity: .5; }
    `;
    const background = document.createElementNS(svg.namespaceURI, 'rect');
    background.setAttribute('width', width);
    background.setAttribute('height', height);
    background.setAttribute('fill', color('--panel') || '#fff');
    svg.prepend(style, background);
    downloadBlob('qb-graph-explorer.svg', new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  }

  function graphGameValue(drives, teamGame, playerGame, metric, p) {
    if (metric.drive) return metric.drive(drives, p);
    if (metric.value) return metric.value(metric.team ? teamGame : playerGame);
    const stats = driveStats(drives, metric, p.driveSample);
    return stats.count >= +p.driveMinMatching ? stats[p.graphRate] : null;
  }

  function renderGraphs(p) {
    const games = selectedDrives(p);
    if (!games) return;
    const x = GRAPH_METRICS[p.graphX], y = GRAPH_METRICS[p.graphY];
    $('#graph-rate-filter').hidden = x.index === undefined && y.index === undefined;
    for (const id of GRAPH_TOGGLES) $(`#${id}`).checked = p[id] === '1';
    const field = p.qbs === 'all' || [p.qbA, p.qbB].includes(FIELD);
    $('#drive-min-filter').hidden = false;
    const ids = new Set([p.qbA, p.qbB].filter(Boolean).map((name) => driveData.playerIndex.get(playersByName.get(name)?.id)));
    const included = games.filter((r) => r.qb !== null && (field || ids.has(r.qb)) && (p.driveSample === 'full' || r.scoring));
    const byPlayer = d3.group(included, (r) => r.qb, (r) => r.game);
    const qualifying = [];
    for (const [qb, byGame] of byPlayer) {
      const points = [];
      for (const [game, drives] of byGame) {
        if (drives.length < +p.driveMinMatching) continue;
        const result = driveData.gameResults[game];
        const playerGame = result?.qb_id === driveData.players[qb] ? result : null;
        const vx = graphGameValue(drives, result, playerGame, x, p);
        const vy = graphGameValue(drives, result, playerGame, y, p);
        if (Number.isFinite(vx) && Number.isFinite(vy)) points.push({ x: vx, y: vy });
      }
      if (points.length >= +p.driveMin) {
        qualifying.push({ name: driveData.names[qb], team: driveData.primary_teams?.[qb] || '', games: points.length,
          x: d3.mean(points, (r) => r.x), y: d3.mean(points, (r) => r.y) });
      }
    }
    const chartRows = sortRows(qualifying, sorts.graph, ['name', 'team'],
      (a, b) => d3.descending(a.y, b.y) || d3.ascending(a.name, b.name));
    const format = (value, metric) => metric.percent ? fmtPct(value) : fmtNum(value, 2);
    table($('#graph-values'), [{ label: 'QB', cls: 'l', sort: 'name' }, { label: 'QB-games', sort: 'games' },
      { label: x.label, sort: 'x' }, { label: y.label, sort: 'y' }, { label: 'Career team', cls: 'l', sort: 'team' }],
      chartRows.map((r) => ({ cells: [cell(r.name, 'l'), cell(r.games), cell(format(r.x, x)), cell(format(r.y, y)), cell(r.team || '—', 'l')] })),
      { sort: sorts.graph, onSort: (key) => toggleSort('graph', key, key === 'name' || key === 'team'),
        empty: 'No QBs qualify with these metrics and filters.' });
    const settings = exportSettings(p);
    graphCsv = [[...settings.headers, 'Drive rates', 'QB', 'QB-games', `X: ${x.label}`, `Y: ${y.label}`, 'Career team'],
      ...chartRows.map((r) => [...settings.values, p.graphRate, r.name, r.games, r.x, r.y, r.team])];
    $('#graph-export').disabled = !chartRows.length;
    $('#graph-image').disabled = !chartRows.length;
    graphPlot = { rows: chartRows, x, y, describe: (r) =>
      `${r.name}${r.team ? ` (${r.team})` : ''} · ${r.games} games · ${x.label} ${format(r.x, x)} · ${y.label} ${format(r.y, y)}` };
    redrawGraph();
  }

  function redrawGraph() {
    if (graphPlot) renderGraphPlot(graphPlot.rows, graphPlot.x, graphPlot.y, S, graphPlot.describe);
  }

  function graphTeamColor(team, dark) {
    const palette = driveData.team_colors?.[team];
    const primary = d3.hsl(palette?.team_color || '#58738d');
    const accent = d3.hsl(palette?.team_color2 || '#58738d');
    const color = primary.s < 0.24 && accent.s >= 0.24 ? accent : primary;
    color.l = Math.min(dark ? .78 : .58, Math.max(dark ? .53 : .29, color.l));
    return color.formatHex();
  }

  function graphFit(rows) {
    if (rows.length < 2) return null;
    const x = d3.mean(rows, (r) => r.x), y = d3.mean(rows, (r) => r.y);
    const xx = d3.sum(rows, (r) => (r.x - x) ** 2);
    if (xx === 0) return null;
    const yy = d3.sum(rows, (r) => (r.y - y) ** 2);
    const xy = d3.sum(rows, (r) => (r.x - x) * (r.y - y));
    const slope = xy / xx;
    return { slope, at: (value) => y + slope * (value - x), r2: yy ? Math.min(1, xy * xy / (xx * yy)) : null };
  }

  function graphLabels(points, bounds, font) {
    const labels = [];
    const priority = points.slice().sort((a, b) => b.games - a.games || d3.ascending(a.name, b.name));
    for (const point of priority) {
      const size = font(point.games);
      const w = point.name.length * size * .60 + 5, h = size + 4;
      const gap = point.r + 4;
      const positions = [[gap, -h / 2], [-w - gap, -h / 2], [gap, -h - 3], [-w - gap, -h - 3],
        [gap, 3], [-w - gap, 3], [-w / 2, -h - gap], [-w / 2, gap]];
      for (const [dx, dy] of positions) {
        const x = point.px + dx, y = point.py + dy;
        if (x < bounds.left || x + w > bounds.right || y < bounds.top || y + h > bounds.bottom) continue;
        if (labels.some((label) => x < label.x + label.w && x + w > label.x && y < label.y + label.h && y + h > label.y)) continue;
        if (points.some((other) => other !== point && other.px + other.r > x && other.px - other.r < x + w
          && other.py + other.r > y && other.py - other.r < y + h)) continue;
        labels.push({ x, y, w, h, size, point, leader: Math.abs(dy) > h / 2 + 2 });
        break;
      }
    }
    return labels;
  }

  function renderGraphPlot(rows, xMetric, yMetric, p, describe) {
    const host = $('#graph-scatter');
    host.replaceChildren();
    host.hidden = !rows.length;
    $('#graph-point').textContent = '';
    $('#graph-key').hidden = !rows.length;
    if (!rows.length) return;
    const width = Math.max(300, host.clientWidth || 950);
    const available = window.innerHeight - Math.max(0, host.getBoundingClientRect().top) - 20;
    const height = Math.round(Math.min(780, Math.max(width <= 500 ? 380 : 470, Math.min(available, window.innerHeight * .66))));
    const m = { left: 68, right: 34, top: 25, bottom: 56 };
    const bounds = { left: m.left, right: width - m.right, top: m.top, bottom: height - m.bottom };
    const domain = (key) => {
      const [lo, hi] = d3.extent(rows, (r) => r[key]);
      const pad = (hi - lo || Math.max(1, Math.abs(lo))) * 0.08;
      return [lo - pad, hi + pad];
    };
    const x = d3.scaleLinear().domain(xMetric.percent ? [0, 100] : domain('x')).nice().range([bounds.left, bounds.right]);
    const y = d3.scaleLinear().domain(yMetric.percent ? [0, 100] : domain('y')).nice().range([bounds.bottom, bounds.top]);
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('height', height)
      .attr('role', 'img').attr('aria-label', `${yMetric.label} versus ${xMetric.label} by quarterback`);
    const xTicks = width > 600 ? 8 : 4;
    const tickPercent = (value) => `${value}%`;
    const xAxis = d3.axisBottom(x).ticks(xTicks);
    const yAxis = d3.axisLeft(y).ticks(7);
    if (xMetric.percent) xAxis.tickFormat(tickPercent);
    if (yMetric.percent) yAxis.tickFormat(tickPercent);
    svg.append('g').attr('class', 'pq-graph-grid').attr('transform', `translate(${bounds.left},0)`)
      .call(d3.axisLeft(y).ticks(7).tickSize(bounds.left - bounds.right).tickFormat(''));
    svg.append('g').attr('transform', `translate(0,${bounds.bottom})`).call(xAxis);
    svg.append('g').attr('transform', `translate(${bounds.left},0)`).call(yAxis);
    svg.append('text').attr('class', 'pq-graph-axis').attr('x', (bounds.left + bounds.right) / 2).attr('y', height - 10).text(xMetric.label);
    svg.append('text').attr('class', 'pq-graph-axis').attr('transform', `translate(15,${(bounds.top + bounds.bottom) / 2}) rotate(-90)`).text(yMetric.label);
    const fit = p.graphTrend === '1' ? graphFit(rows) : null;
    $('#graph-fit').textContent = fit
      ? `${rows.length} QBs · Slope ${fmtSigned(fit.slope, 3)} · R² ${fmtNum(fit.r2, 2)}`
      : `${rows.length} QBs${p.graphTrend === '1' ? ' · Trend line needs different X values' : ''}`;
    if (fit) {
      const [lo, hi] = d3.extent(rows, (r) => r.x);
      svg.append('defs').append('clipPath').attr('id', 'graph-plot-clip').append('rect')
        .attr('x', bounds.left).attr('y', bounds.top).attr('width', bounds.right - bounds.left).attr('height', bounds.bottom - bounds.top);
      svg.append('line').attr('class', 'pq-graph-trend').attr('clip-path', 'url(#graph-plot-clip)')
        .attr('x1', x(lo)).attr('x2', x(hi)).attr('y1', y(fit.at(lo))).attr('y2', y(fit.at(hi)));
    }
    const dark = d3.hsl(getComputedStyle(document.documentElement).getPropertyValue('--panel').trim() || '#ffffff').l < .5;
    const maxGames = d3.max(rows, (r) => r.games);
    const radius = d3.scaleSqrt().domain([0, maxGames]).range([3.5, 13]);
    const font = d3.scaleSqrt().domain([0, maxGames]).range([10, 13]);
    const teams = [...new Set(rows.map((r) => r.team))].sort(d3.ascending);
    const colors = new Map(teams.map((team) => [team, graphTeamColor(team, dark)]));
    d3.select($('#graph-team-legend')).selectAll('span.pq-graph-team').data(teams).join('span')
      .attr('class', 'pq-graph-team').style('--team-color', (team) => colors.get(team)).text((team) => team || 'Unknown team');
    const points = rows.map((r) => ({ ...r, px: x(r.x), py: y(r.y), r: p.graphSize === '1' ? radius(r.games) : 6 }));
    svg.append('g').selectAll('circle').data(points).join('circle').attr('class', 'pq-graph-dot')
      .attr('cx', (r) => r.px).attr('cy', (r) => r.py).attr('r', (r) => r.r)
      .attr('fill', (r) => colors.get(r.team)).attr('data-team', (r) => r.team)
      .on('pointerenter click', function (_, r) { $('#graph-point').textContent = describe(r); })
      .append('title').text(describe);
    if (p.graphLabels === '1') {
      const labels = graphLabels(points, bounds, p.graphSize === '1' ? font : () => 11);
      const layer = svg.append('g').attr('aria-hidden', 'true');
      layer.selectAll('line').data(labels.filter((r) => r.leader)).join('line').attr('class', 'pq-graph-leader')
        .attr('x1', (r) => r.point.px).attr('y1', (r) => r.point.py)
        .attr('x2', (r) => Math.max(r.x, Math.min(r.point.px, r.x + r.w))).attr('y2', (r) => r.y + r.h / 2);
      layer.selectAll('text').data(labels).join('text').attr('class', 'pq-graph-name')
        .attr('x', (r) => r.x).attr('y', (r) => r.y + r.size).attr('font-size', (r) => r.size).text((r) => r.point.name);
    }
  }

  function render() {
    const p = P();
    syncControls(p);
    renderProfiles(p);
    if (S.tab === 'tab-buckets') {
      renderHeadline(p);
      renderBuckets(p);
      renderSeasonBreakdown(p);
      if (p.qbs === 'all') renderChart(p);
    } else if (S.tab === 'tab-rankings') {
      if (p.qbs === 'all') renderLeader(p);
      else renderSplits(p);
    }
    else if (S.tab === 'tab-runs') renderPlayoffRuns(p);
    else if (S.tab === 'tab-traits') renderTraits(p);
    else if (S.tab === 'tab-log') renderLog(p);
    else if (S.tab === 'tab-drives') renderDrives(p);
    else if (S.tab === 'tab-graphs') renderGraphs(p);
    else if (S.tab === 'tab-xwins') renderX(p);
    else if (S.tab === 'tab-titles') renderTitles(p);
    writeHash();
  }

  // ---------- expected titles (simulation_<opponents>.json, each loaded on first use) ----------
  let SIM = null;
  const SIMS = {}, simPromises = {}, simErrors = {};
  const RN = ['WC', 'DIV', 'CON', 'SB'];
  const RFULL = { WC: 'Wild Card', DIV: 'Divisional', CON: 'Conference', SB: 'Super Bowl' };
  function loadSim(version) {
    if (!simPromises[version]) {
      simPromises[version] = fetch(`data/simulation_${version}.json`, { cache: 'no-cache' })
        .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
        .then((j) => {
          const f = j.season_fields;
          j.seasonRows = j.seasons.map((a) => Object.fromEntries(f.map((k, i) => [k, a[i]])));
          j.byName = new Map(j.ranking.map((r) => [r.qb, r.qb_id]));
          for (const q of j.qbs) if (!j.byName.has(q.qb)) j.byName.set(q.qb, q.qb_id);
          SIMS[version] = j;
        })
        .catch((e) => { simErrors[version] = e; });
    }
    return simPromises[version];
  }
  const simMetric = (m) => (isEpa(m) ? 'epa' : 'net');
  const pct100 = (v) => (v === null || v === undefined ? null : v * 100);

  function titleSummary(qbId, metric, mode, proj) {
    return SIM.qbs.find((q) => q.qb_id === qbId && q.metric === metric && q.mode === mode && q.projection === proj);
  }
  function rankRow(qbId, metric) { return SIM.ranking.find((r) => r.qb_id === qbId && r.metric === metric); }

  function calcTBoard(p) {
    const m = simMetric(p.metric);
    return SIM.ranking.filter((r) => r.metric === m && r.games >= p.min).map((r) => {
      const t = titleSummary(r.qb_id, m, p.mode, p.proj);
      const few = !t || t.too_few;
      return { qb: r.qb, games: r.games, adj: pct100(r.exp_win_pct_adjusted), as_played: pct100(r.exp_win_pct_as_played),
        actual: pct100(r.actual_win_pct), woe: r.wins_over_expected, exp_titles: few ? null : t.exp_titles,
        actual_titles: t ? t.actual_titles : null, p_ge: few ? null : pct100(t.p_ge_actual), few };
    });
  }

  function renderTitles(p) {
    SIM = SIMS[p.opp] || null;
    if (!SIM) {
      const simError = simErrors[p.opp];
      $('#titles-status').textContent = simError ? `Couldn't load the simulation (${simError.message}).` : 'Loading the simulation…';
      if (!simError) loadSim(p.opp).then(() => { if (S.tab === 'tab-titles') render(); });
      return;
    }
    const m = simMetric(p.metric);
    $('#titles-status').textContent = '';
    const scoped = p.period !== 'all';
    const loggedRuns = new Map(ROWS.map((r) => [`${r.qb_id}|${r.team}|${r.season}`, r.qb]));
    const runCell = (row, label) => {
      const qb = loggedRuns.get(`${row.qb_id}|${row.team}|${row.season}`);
      return qb ? playoffRunLink(qb, row.season, label) : cell(label, 'l');
    };
    const seasons = SIM.seasonRows.filter((x) => x.season >= p.from && x.season <= p.to &&
      x.metric === m && x.mode === p.mode && x.projection === p.proj);
    $('#titleRunOutcome').value = p.titleRunOutcome;
    $('#titleRunLimit').value = p.titleRunLimit;
    const sortTitleRuns = (rows, sort) => sortRows(rows, sorts[sort], ['qb', 'team'],
      (a, b) => d3.descending(a.season, b.season) || d3.descending(a.title ?? -1, b.title ?? -1) || d3.ascending(a.qb, b.qb));
    if (p.qbs === 'all') {
      const names = new Map([...SIM.byName].map(([name, id]) => [id, name]));
      const eligible = seasons.filter((x) => !p.titleRunOutcome || Boolean(x.actual_title) === (p.titleRunOutcome === 'won'))
        .map((x) => ({ ...x, qb: names.get(x.qb_id) || x.qb_id }));
      const rows = sortTitleRuns(eligible, 'titleRuns').slice(0, p.titleRunLimit === 'all' ? eligible.length : +p.titleRunLimit);
      $('#titles-run-status').textContent = `Showing ${rows.length} of ${eligible.length} runs · ${p.from === p.to ? p.from : `${p.from}–${p.to}`}`;
      table($('#titles-season-table'), [{ label: 'Season', sort: 'season' }, { label: 'QB', cls: 'l', sort: 'qb' },
        { label: 'Team', cls: 'l', sort: 'team' }, { label: 'Title chance', sort: 'title' }, { label: 'Won title', sort: 'actual_title' }],
      rows.map((x) => ({ cells: [
        cell(x.season), runCell(x, x.qb), cell(x.team, 'l'),
        cell(fmtPct(pct100(x.title))), cell(x.actual_title ? 'Yes' : 'No'),
      ] })), { sort: sorts.titleRuns, onSort: (key) => toggleSort('titleRuns', key, key === 'qb' || key === 'team'),
        empty: 'No playoff runs match these filters.' });
    }
    const tot = SIM.meta.totals && SIM.meta.totals[`${m}|${p.mode}|${p.proj}`];
    $('#titles-totalnote').textContent = `Expected-title totals can differ from the number of seasons (${m === 'epa' ? 'QB EPA' : 'net points'}, this setting: about ${tot === undefined ? '—' : Math.round(tot)} vs ${SIM.meta.n_seasons}) because each QB is simulated independently, so compare QBs with each other rather than against the total.${p.proj === 'own_games' ? ' Own playoff games covers only QBs with 6+ playoff games.' : ''}`;

    for (const side of ['A', 'B']) {
      const qb = side === 'A' ? p.qbA : p.qbB;
      const card = $(`.pq-card[data-tside="${side}"]`);
      const stats = $('.js-tstats', card), rings = $('.js-rings', card), tbl = $('.js-tseasons', card);
      card.hidden = !qb;
      stats.hidden = scoped;
      rings.hidden = scoped;
      if (!qb || p.qbs === 'all') continue;
      stats.replaceChildren(); rings.replaceChildren();
      $('.js-name', card).textContent = qb && qb !== FIELD ? qb : (qb === FIELD ? 'All QBs (field)' : 'No second QB selected');
      if (!qb || qb === FIELD) {
        table(tbl, [{ label: '' }], [], { empty: qb === FIELD ? 'Choose a quarterback for individual title chances, or open All QBs for the run leaderboard.' : 'Pick a second quarterback above to compare.' });
        continue;
      }
      const id = SIM.byName.get(qb);
      const t = id && titleSummary(id, m, p.mode, p.proj), r = id && rankRow(id, m);
      const few = !t || t.too_few;
      const stat = (label, text, cls) => {
        const d = document.createElement('div'); d.className = 'pq-stat';
        const a = document.createElement('span'); a.textContent = label;
        const b = document.createElement('b'); b.textContent = text; if (cls) b.className = cls;
        d.append(a, b); stats.append(d);
      };
      stat('Schedule-adjusted expected win %', r ? fmtPct(pct100(r.exp_win_pct_adjusted)) : '—');
      stat('Expected win % as played', r ? fmtPct(pct100(r.exp_win_pct_as_played)) : '—');
      stat('Actual win %', r ? fmtPct(pct100(r.actual_win_pct)) : '—');
      stat('Expected titles', few ? '—' : fmtNum(t.exp_titles, 2));
      stat('Actual titles', t ? String(t.actual_titles) : '—');
      stat('Titles from team and luck (actual − expected)', few ? '—' : fmtSigned(t.titles_vs_expected, 2));
      stat('Expected Super Bowl trips', few ? '—' : fmtNum(t.exp_sb, 2));
      stat('Actual Super Bowl trips', t ? String(t.actual_sb) : '—');
      stat('Chance of ≥ actual titles', few ? '—' : fmtPct(pct100(t.p_ge_actual)));
      if (few) {
        table(tbl, [{ label: '' }], [], { empty: 'Too few games: the own-playoff-games projection needs at least 6 playoff games.' });
        continue;
      }
      const dist = t.ring_dist || [];
      let last = dist.length - 1;
      while (last > Math.max(t.actual_titles, 1) && dist[last] < 0.005) last -= 1;
      const maxP = d3.max(dist.slice(0, last + 1)) || 1;
      dist.slice(0, last + 1).forEach((v, k) => {
        const d = document.createElement('div'); d.className = `ring${k === t.actual_titles ? ' actual' : ''}`;
        d.title = `${k} title${k === 1 ? '' : 's'}: ${(v * 100).toFixed(1)}%${k === t.actual_titles ? ' (his actual count)' : ''}`;
        const lab = document.createElement('span'); lab.textContent = `${Math.round(v * 100)}%`;
        const bar = document.createElement('i'); bar.style.height = `${Math.max(2, (v / maxP) * 60)}px`;
        const n = document.createElement('b'); n.textContent = String(k);
        d.append(lab, bar, n); rings.append(d);
      });
      const rows = sortTitleRuns(seasons.filter((x) => x.qb_id === id), 'titleQbRuns');
      table(tbl, [{ label: 'Season', sort: 'season' }, { label: 'Team', cls: 'l', sort: 'team' }, ...RN.map((k) => ({ label: k })), { label: 'Title %', sort: 'title' },
        { label: 'Weakest round', cls: 'l' }, { label: 'What happened', cls: 'l' }],
      rows.map((x) => ({ cells: [runCell(x, x.season), cell(x.team, 'l'),
        ...RN.map((k) => {
          const v = x[`p_${k}`], src = x[`src_${k}`];
          if (v === null || src === '-') return cell('', '');
          const mark = src === 'P' || src === 'O' ? '‡' : '';
          const txt = `${Math.round(v * 100)}%${mark}`;
          const c = cell(txt, src === 'A' ? '' : 'proj');
          c.title = SIM.meta.source_codes[src];
          return c;
        }),
        cell(fmtPct(pct100(x.title))), cell(x.weakest ? RFULL[x.weakest] : '—', 'l'),
        cell(x.actual_title ? 'Won the title' : `Team out in the ${RFULL[x.exit_round]}`, `l ${x.actual_title ? 'good' : ''}`)] })),
      { sort: sorts.titleQbRuns, onSort: (key) => toggleSort('titleQbRuns', key, key === 'team'),
        empty: 'No playoff runs for this quarterback in the selected seasons.' });
    }

    if (scoped || p.qbs !== 'all') return;
    const rows = sortRows(calcTBoard(p), sorts.tboard);
    table($('#tboard'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'G', sort: 'games' },
      { label: 'Schedule-adjusted expected win %', sort: 'adj' }, { label: 'Expected win % as played', sort: 'as_played' },
      { label: 'Actual win %', sort: 'actual' }, { label: 'Wins over expected', sort: 'woe' },
      { label: 'Expected titles', sort: 'exp_titles' }, { label: 'Actual titles', sort: 'actual_titles' },
      { label: 'Chance of ≥ actual titles', sort: 'p_ge' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.games), cell(fmtPct(r.adj)), cell(fmtPct(r.as_played)), cell(fmtPct(r.actual)),
      cell(fmtSigned(r.woe, 2), tone(r.woe)), cell(r.few ? 'too few' : fmtNum(r.exp_titles, 2)), cell(r.actual_titles ?? '—'),
      cell(r.few ? '—' : fmtPct(r.p_ge))] })),
    { onSort: (k) => toggleSort('tboard', k, k === 'qb'), empty: 'No QB has that many games. Lower the minimum.' });
  }

  // ---------- boot ----------
  function setupQbSearch(id, counts) {
    const choices = [[FIELD_LABEL, null], ...counts];
    const input = document.createElement('input');
    input.type = 'text';
    input.id = id;
    input.className = 'pq-qb-search';
    input.placeholder = 'Type a QB name';
    input.autocomplete = 'off';
    input.spellcheck = false;
    const suggestions = document.createElement('datalist');
    suggestions.id = `${id}-suggestions`;
    input.setAttribute('list', suggestions.id);
    $(`#${id}`).replaceWith(input);
    input.after(suggestions);

    const matching = (text) => choices.filter(([name]) => name.toLowerCase().includes(text.trim().toLowerCase()));
    const suggest = (text) => suggestions.replaceChildren(...matching(text).slice(0, 12).map(([name, games]) => {
      const option = document.createElement('option');
      option.value = name;
      if (games !== null) option.label = games === 1 ? '1 game' : `${games} games`;
      return option;
    }));
    const apply = (name) => {
      const qb = name === FIELD_LABEL ? FIELD : name;
      if (qb !== S[id]) {
        S[id] = qb;
        render();
      } else input.value = name;
    };
    const exact = () => matching(input.value).find(([name]) => name.toLowerCase() === input.value.trim().toLowerCase());
    const finish = () => {
      const match = exact();
      if (match) apply(match[0]);
      else if (id === 'qbB' && !input.value.trim()) apply('');
    };
    suggest('');
    input.addEventListener('focus', () => { input.select(); suggest(''); });
    input.addEventListener('input', () => {
      suggest(input.value);
      const match = exact();
      if (match) apply(match[0]);
    });
    input.addEventListener('change', finish);
    input.addEventListener('blur', () => { finish(); input.value = qbName(S[id]); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') input.value = qbName(S[id]);
      if (event.key !== 'Enter') return;
      const matches = matching(input.value);
      const choice = exact() || (input.value.trim() && matches.length === 1 ? matches[0] : null);
      if (choice) apply(choice[0]);
      else finish();
    });
  }

  function setup() {
    for (const row of ROWS) {
      if (!playersByName.has(row.qb)) playersByName.set(row.qb, { id: row.qb_id, teams: new Set() });
      playersByName.get(row.qb).teams.add(row.team);
    }
    $('#season-breakdown').addEventListener('toggle', (e) => {
      if (e.target.open && S.tab === 'tab-buckets') render();
    });
    $('#boxscores').addEventListener('toggle', (e) => {
      if (e.target.open && S.tab === 'tab-log') render();
    });
    const counts = d3.rollups(ROWS, (v) => v.length, (r) => r.qb).sort((a, b) => b[1] - a[1] || d3.ascending(a[0], b[0]));
    if (REGULAR) {
      setupQbSearch('qbA', counts);
      setupQbSearch('qbB', counts);
    } else {
      const opts = counts.map(([qb, n]) => new Option(`${qb} (${n})`, qb));
      $('#qbA').replaceChildren(new Option(FIELD_LABEL, FIELD), ...opts.map((o) => o.cloneNode(true)));
      $('#qbB').replaceChildren(new Option('None', ''), new Option(FIELD_LABEL, FIELD), ...opts.map((o) => o.cloneNode(true)));
    }
    const years = d3.range(SEASONS[0], SEASONS[1] + 1);
    for (const id of ['from', 'to']) $(`#${id}`).replaceChildren(...years.map((y) => new Option(String(y), String(y))));
    $$('.js-min').forEach((el) => el.replaceChildren(...[1, 2, 3, 5, 8, 10, 15].map((n) => new Option(String(n), String(n)))));
    const grp = (label, items) => { const g = document.createElement('optgroup'); g.label = label; g.append(...items.map(([t, v]) => new Option(t, v))); return g; };
    $('#metric').replaceChildren(
      grp('Unadjusted', [['Net points (raw)', 'net'], ['QB total EPA (raw)', 'epa']]),
      grp('Era-adjusted', [['Net points (era-adjusted)', 'net_era'], ['QB total EPA (era-adjusted)', 'epa_era']]));
    $('#traitRule').replaceChildren(...Object.entries(TRAIT_RULES).map(([key, { label }]) => new Option(label, key)));
    $('#traitMin').addEventListener('change', (e) => { S.traitMin = validMinimum(e.target.value); render(); });
    $('#trait-cutoff').addEventListener('change', (e) => { S[cutoffKey(S.metric)] = validCutoff(e.target.value); render(); });

    if (REGULAR) {
      const weeks = [...new Set(ROWS.map((r) => r.week))].sort(d3.ascending);
      $('#week').replaceChildren(new Option('All weeks', ''), ...weeks.map((week) => new Option(String(week), String(week))));
      for (const [control, step] of [['#log-previous', -1], ['#log-next', 1]]) {
        $(control).addEventListener('click', () => { logPage += step; renderLog(P()); });
      }
    }
    const filters = ['round', 'week', 'result', 'metric', 'mode', 'proj', 'opp', 'traitMode', 'traitRule'];
    if (!REGULAR) filters.push('qbA', 'qbB');
    for (const id of filters) $(`#${id}`).addEventListener('change', (e) => {
      if (id === 'qbA' && S.qbA !== e.target.value) {
        S.runSeason = '';
        S.runShowAll = '0';
      }
      S[id] = e.target.value;
      render();
    });
    $('#runSeason').addEventListener('change', (e) => { S.runSeason = e.target.value; render(); });
    $('#runMetric').replaceChildren(...Object.entries(RUN_METRICS).map(([value, metric]) => new Option(metric.label, value)));
    for (const id of ['runOrder', 'runMetric']) {
      $(`#${id}`).addEventListener('change', (e) => { S[id] = e.target.value; render(); });
    }
    $('#runBenchmarks').addEventListener('change', (e) => { S.runBenchmarks = e.target.checked ? '1' : '0'; render(); });
    $('#run-more').addEventListener('click', () => { S.runShowAll = S.runShowAll === '1' ? '0' : '1'; render(); });
    $('#driveMetric').replaceChildren(...Object.entries(DRIVE_METRICS).map(([value, metric]) => new Option(metric.label, value)));
    for (const id of ['graphX', 'graphY']) {
      const options = Object.entries(GRAPH_METRICS);
      const group = (label, matches) => grp(label, options.filter(([, metric]) => matches(metric)).map(([key, metric]) => [metric.label, key]));
      $(`#${id}`).replaceChildren(
        group('Drive efficiency', (m) => m.index !== undefined), group('Drive outcomes and volume', (m) => m.drive),
        group('Game results', (m) => m.team), group('Full-game performance', (m) => m.value && !m.team));
    }
    for (const id of [...DRIVE_SELECTS, 'driveMetric', 'graphX', 'graphY', 'titleRunOutcome', 'titleRunLimit']) {
      $(`#${id}`).addEventListener('change', (e) => { S[id] = e.target.value; render(); });
    }
    for (const id of GRAPH_TOGGLES) {
      $(`#${id}`).addEventListener('change', (e) => {
        S[id] = e.target.checked ? '1' : '0';
        redrawGraph();
        writeHash();
      });
    }
    for (const id of DRIVE_INPUTS) {
      $(`#${id}`).addEventListener('change', (e) => { S[id] = driveNumber(id, e.target.value); render(); });
    }
    $('#drive-export').addEventListener('click', () => downloadDriveCsv('qb-drive-leaderboard.csv', driveCsv));
    $('#graph-export').addEventListener('click', () => downloadDriveCsv('qb-graph-explorer.csv', graphCsv));
    $('#graph-image').addEventListener('click', downloadGraphImage);
    $('#title-metric').addEventListener('change', (e) => {
      S.metric = e.target.value + (S.metric.endsWith('_era') ? '_era' : '');
      render();
    });
    const selectQBs = (value) => {
      S.qbs = value;
      if (S.qbs === 'one' && S.qbA === FIELD) S.qbA = 'P.Manning';
      if (S.qbs === 'compare' && !S.qbB) S.qbB = S.qbA === 'T.Brady' ? 'P.Manning' : 'T.Brady';
    };
    $('#qbs').addEventListener('change', (e) => { selectQBs(e.target.value); render(); });
    $('#research-period').addEventListener('change', (e) => {
      const period = e.target.value;
      if (period === 'single' && S.period === 'all' && S.from === SEASONS[0]) S.from = SEASONS[1];
      if (period === 'range' && S.from === SEASONS[1] && S.to === SEASONS[1]) S.from = SEASONS[0];
      S.period = period;
      render();
    });
    $$('#workspace-tabs [role="tab"]').forEach((tab) => tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      if (tab.getAttribute('aria-selected') === 'true') return;
      const target = tab.getAttribute('aria-controls');
      if (view === 'graphs' || view === 'drives') {
        S.tab = `tab-${view}`;
        render();
        return;
      }
      if (INFO_TABS.includes(target)) {
        S.tab = target;
        render();
        return;
      }
      const keepTraits = S.tab === 'tab-traits' && ['single', 'range', 'all'].includes(view);
      if (!keepTraits) {
        if (view === 'one' && !REGULAR) S.tab = 'tab-runs';
        else S.tab = view === 'all' || (view === 'single' && S.qbs === 'all') ? 'tab-rankings' : 'tab-buckets';
      }
      if (view === 'single') {
        if (S.period === 'all' && S.from === SEASONS[0]) S.from = SEASONS[1];
        S.period = 'single';
      } else if (view === 'range') {
        if (S.from === SEASONS[1] && S.to === SEASONS[1]) S.from = SEASONS[0];
        S.period = 'range';
        $('#season-breakdown').open = true;
      } else {
        S.period = 'all';
        selectQBs(view);
      }
      render();
    }));
    $('#open-ml-explorations').addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      const tab = $('#nav-ml-explorations');
      tab.click();
      tab.focus();
    });
    for (const id of ['from', 'to']) $(`#${id}`).addEventListener('change', (e) => {
      S[id] = +e.target.value;
      if (S.period === 'all') S.period = 'range';
      render();
    });
    $$('.js-min').forEach((el) => el.addEventListener('change', () => { S[S.period === 'all' ? 'min' : 'seasonMin'] = +el.value; render(); }));
    $$('#analysis-tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => {
      S.tab = b.dataset.tab;
      if (S.tab === 'tab-traits') S.qbs = 'all';
      render();
    }));
    $$('.pq-tabs').forEach((list) => list.addEventListener('keydown', (e) => {
      const tabs = [...list.querySelectorAll('[role="tab"]:not([hidden])')];
      const current = tabs.indexOf(e.target);
      if (current < 0) return;
      const next = {
        ArrowLeft: (current + tabs.length - 1) % tabs.length,
        ArrowRight: (current + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      tabs[next].click();
      tabs[next].focus();
    }));
    let w = window.innerWidth;
    window.addEventListener('resize', () => {
      if (Math.abs(window.innerWidth - w) <= 40) return;
      w = window.innerWidth;
      if (S.tab === 'tab-buckets' && S.qbs === 'all') renderChart(P());
      if (S.tab === 'tab-graphs') redrawGraph();
    });
  }

  async function boot() {
    try {
      const dataFile = REGULAR ? 'regular_season_qb_games' : 'playoff_qb_games';
      const label = REGULAR ? 'regular-season' : 'playoff';
      if (REGULAR) {
        document.title = 'NFL Regular-Season QB Performance';
        $$('[data-regular-text]').forEach((el) => { el.textContent = el.dataset.regularText; });
        $('#dataset-playoffs').removeAttribute('aria-current');
        $('#dataset-regular').setAttribute('aria-current', 'page');
        $('#nav-titles').hidden = true;
        $('#boxscores').hidden = true;
        $('#result').add(new Option('Ties only', 'T'));
      }
      const res = await fetch(`data/${dataFile}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      ROWS = REGULAR ? payload.rows.map((values) => {
        const row = Object.fromEntries(payload.fields.map((key, i) => [key, values[i]]));
        return { ...row, round_num: row.week };
      }) : payload.rows;
      SEASONS = payload.seasons || d3.extent(ROWS, (r) => r.season);
      readHash();
      if (S.qbA !== FIELD && !ROWS.some((r) => r.qb === S.qbA)) {
        S.qbA = ROWS.find((r) => r.qb === 'P.Manning')?.qb ?? FIELD;
      }
      if (S.qbB && S.qbB !== FIELD && !ROWS.some((r) => r.qb === S.qbB)) S.qbB = '';
      setup();
      render();
      $('#footer').textContent = `${ROWS.length.toLocaleString('en-US')} ${label} QB-games, ${SEASONS[0]}–${SEASONS[1]} seasons. Data: nflverse play-by-play.`;
      if (REGULAR && payload.provisional_seasons?.length) {
        const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
          .format(new Date(`${payload.provisional_through}T00:00:00Z`));
        $('#footer').textContent += ` ${payload.provisional_seasons.join(', ')} results through ${date}. Stats and era adjustments are provisional until the annual refresh.`;
      }
    } catch (err) {
      $('#footer').textContent = `Couldn't load the data (${err.message}). If you opened index.html straight from disk, serve the folder instead: python -m http.server -d site`;
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
