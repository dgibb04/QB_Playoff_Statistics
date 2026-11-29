/* NFL playoff QB performance, bucketed. Static dashboard for GitHub Pages.
   Reads data/playoff_qb_games.json (built by scripts/build_playoff_qb_logs.py) and, only when the
   Expected titles tab opens, data/simulation_<opponents>.json for the selected opponents version
   (bracket or pool; built by scripts/run_simulation.py). */
(() => {
  'use strict';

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
  // Unadjusted: net, epa. Era-adjusted: net_era (scaled to a common league scoring level),
  // epa_era (shifted to a common league QB EPA per dropback). See scripts/build_playoff_qb_logs.py.
  const METRICS = ['net', 'epa', 'net_era', 'epa_era'];
  const METRIC_LABEL = { net: 'net points', net_era: 'era-adjusted net points', epa: 'QB EPA', epa_era: 'era-adjusted QB EPA' };
  const isEpa = (m) => m === 'epa' || m === 'epa_era';
  const list = (m) => (isEpa(m) ? EPA : NET);
  const val = (r, m) => ({ net: r.net_points, net_era: r.net_points_era, epa: r.qb_epa, epa_era: r.qb_epa_era })[m];
  const bucket = (m, r) => { const v = val(r, m); return list(m).find((b) => v >= b.min).k; };
  // top tier = three highest buckets (26+ net / +10 EPA), bottom tier = three lowest (15 or fewer / below 0)
  const tier = (m, r) => { const i = list(m).findIndex((b) => b.k === bucket(m, r)); return i <= 2 ? 'top' : i >= 5 ? 'bottom' : 'mid'; };
  const isQb = (r, qb) => qb === FIELD || r.qb === qb;
  const qbName = (qb) => (qb === FIELD ? 'All QBs (field)' : qb);
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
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

  // ---------- state (kept in the URL hash so views can be shared) ----------
  let ROWS = [];
  let SEASONS = [1999, 1999];
  const S = { qbs: null, period: null, qbA: 'P.Manning', qbB: 'T.Brady', round: '', from: null, to: null, result: '', metric: 'net', min: 5, seasonMin: 1, tab: 'tab-buckets',
    mode: 'A', proj: 'playoff_self', opp: 'bracket' };
  const sorts = { leader: { key: 'top_pct', dir: -1 }, xboard: { key: 'exp_win_pct', dir: -1 }, log: { key: 'season', dir: -1 }, box: { key: 'season', dir: -1 }, seasons: { key: 'season', dir: -1 },
    tboard: { key: 'adj', dir: -1 } };
  const MODES = ['A', 'B'];
  const PROJS = ['playoff_self', 'season_form', 'own_games'];
  const OPPS = ['bracket', 'pool'];
  const INFO_TABS = ['tab-glossary', 'tab-future-work'];
  const TABS = ['tab-buckets', 'tab-rankings', 'tab-log', 'tab-xwins', 'tab-titles', ...INFO_TABS];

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
  }
  function writeHash() {
    const h = new URLSearchParams();
    for (const [k, v] of Object.entries(S)) if (v !== '' && v !== null) h.set(k, v);
    history.replaceState(null, '', `#${h}`);
  }
  const P = () => ({
    ...S,
    min: S.period === 'all' ? S.min : S.seasonMin,
    qbA: S.qbs === 'all' ? FIELD : S.qbA,
    qbB: S.qbs === 'compare' ? S.qbB : '',
    from: S.period === 'all' ? SEASONS[0] : S.period === 'single' ? S.from : Math.min(S.from, S.to),
    to: S.period === 'all' ? SEASONS[1] : S.period === 'single' ? S.from : Math.max(S.from, S.to),
  });
  const inScope = (r, p) => inRound(r, p.round) && r.season >= p.from && r.season <= p.to;
  const inResult = (r, res) => !res || r.result === res;

  // ---------- calculations ----------
  function calcBuckets(p) {
    const L = list(p.metric);
    const field = ROWS.filter((r) => inScope(r, p) && inResult(r, p.result));
    const tally = (rows) => L.map((b) => { const x = rows.filter((r) => bucket(p.metric, r) === b.k); return { n: x.length, w: x.filter((r) => r.result === 'W').length }; });
    const sum = (t, a, b) => t.slice(a, b).reduce((acc, c) => ({ n: acc.n + c.n, w: acc.w + c.w }), { n: 0, w: 0 });
    const ft = tally(field), fN = field.length;
    const out = {};
    for (const qb of [p.qbA, p.qbB].filter(Boolean)) {
      const g = field.filter((r) => isQb(r, qb));
      const t = tally(g);
      out[qb] = L.map((b, i) => {
        const up = sum(t, 0, i + 1), dn = sum(t, i, L.length), fup = sum(ft, 0, i + 1), fdn = sum(ft, i, L.length);
        return { bucket: b.k, games: t[i].n, wins: t[i].w, losses: t[i].n - t[i].w, win_pct: pct(t[i].w, t[i].n),
          f_win: pct(ft[i].w, ft[i].n), f_rec: `${ft[i].w}-${ft[i].n - ft[i].w}`,
          up_pct: pct(up.n, g.length), f_up_pct: pct(fup.n, fN), up_rec: `${up.w}-${up.n - up.w}`, up_win: pct(up.w, up.n), f_up_win: pct(fup.w, fup.n),
          dn_pct: pct(dn.n, g.length), f_dn_pct: pct(fdn.n, fN), dn_rec: `${dn.w}-${dn.n - dn.w}`, dn_win: pct(dn.w, dn.n), f_dn_win: pct(fdn.w, fdn.n) };
      });
    }
    return out;
  }
  function calcSummary(p, qb) {
    const g = ROWS.filter((r) => isQb(r, qb) && inScope(r, p));
    const w = g.filter((r) => r.result === 'W'), l = g.filter((r) => r.result === 'L');
    return { wins: w.length, losses: l.length, avg_win: avg(w.map((r) => val(r, p.metric))), avg_loss: avg(l.map((r) => val(r, p.metric))) };
  }
  function calcLeague(p) {
    const g = ROWS.filter((r) => inScope(r, p));
    return list(p.metric).map((b) => {
      const x = g.filter((r) => bucket(p.metric, r) === b.k), w = x.filter((r) => r.result === 'W').length;
      return { bucket: b.k, games: x.length, wins: w, losses: x.length - w, win_pct: pct(w, x.length) };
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
      const wins = rows.filter((r) => r.result === 'W').length;
      const top = rows.filter((r) => tier(p.metric, r) === 'top'), bot = rows.filter((r) => tier(p.metric, r) === 'bottom');
      const tw = top.filter((r) => r.result === 'W').length, bw = bot.filter((r) => r.result === 'W').length;
      out.push({ qb, games: rows.length, wins, losses: rows.length - wins, top_pct: pct(top.length, rows.length), top_rec: `${tw}-${top.length - tw}`,
        bottom_pct: pct(bot.length, rows.length), bottom_rec: `${bw}-${bot.length - bw}`,
        avg_net: avg(rows.map((r) => r.net_points)), avg_epa: avg(rows.map((r) => r.qb_epa)) });
    }
    return out;
  }
  function calcSplits(p) {
    const out = [];
    for (const qb of [p.qbA, p.qbB].filter(Boolean)) {
      const g = ROWS.filter((r) => isQb(r, qb) && inScope(r, p));
      for (const [split, rows] of [['All', g], ['Wins', g.filter((r) => r.result === 'W')], ['Losses', g.filter((r) => r.result === 'L')]]) {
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
    let tg = 0, tw = 0, tx = 0;
    const rows = list(p.metric).map((b) => {
      const x = g.filter((r) => bucket(p.metric, r) === b.k), w = x.filter((r) => r.result === 'W').length;
      const f = fw.get(b.k), xw = x.length ? x.length * f : 0;
      tg += x.length; tw += w; tx += xw;
      return { bucket: b.k, games: x.length, wins: w, losses: x.length - w, win_pct: pct(w, x.length),
        exp_pct: f === null ? null : Math.round(f * 1000) / 10, exp_wins: xw, woe: w - xw };
    });
    rows.forEach((r) => { r.pct_oe = r.win_pct === null || r.exp_pct === null ? null : r.win_pct - r.exp_pct; });
    const total = { bucket: 'Total', games: tg, wins: tw, losses: tg - tw, win_pct: pct(tw, tg), exp_pct: tg ? Math.round((tx / tg) * 1000) / 10 : null, exp_wins: tx, woe: tw - tx };
    total.pct_oe = total.win_pct === null || total.exp_pct === null ? null : total.win_pct - total.exp_pct;
    return { rows, total };
  }
  function calcXBoard(p) {
    const fw = fieldWinRates(p);
    const g = ROWS.filter((r) => inScope(r, p));
    const out = [];
    for (const [qb, rows] of d3.group(g, (r) => r.qb)) {
      if (rows.length < p.min) continue;
      const wins = rows.filter((r) => r.result === 'W').length;
      const xw = d3.sum(rows, (r) => fw.get(bucket(p.metric, r)) || 0);
      const wp = (wins / rows.length) * 100, ewp = (xw / rows.length) * 100;
      out.push({ qb, games: rows.length, wins, losses: rows.length - wins, exp_wins: xw, wins_over_exp: wins - xw,
        per10: ((wins - xw) / rows.length) * 10, win_pct: wp, exp_win_pct: ewp, pct_oe: wp - ewp });
    }
    return out;
  }

  // ---------- small DOM helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const tone = (v, eps = 0.05) => (v > eps ? 'good' : v < -eps ? 'poor' : '');
  function table(el, head, rows, opts = {}) {
    // head: [{label, cls, sort}], rows: [[{text, cls}...]] ; opts.sortKey / onSort for sortable headers
    el.replaceChildren();
    const thead = el.createTHead(), hr = thead.insertRow();
    for (const h of head) {
      const th = document.createElement('th');
      if (h.cls) th.className = h.cls;
      if (h.sort && opts.onSort) {
        const b = document.createElement('button'); b.textContent = h.label; b.type = 'button';
        b.addEventListener('click', () => opts.onSort(h.sort));
        th.append(b);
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
    const rl = ROUND_LABEL[p.round] || ''; $('#roundphrase').textContent = rl ? ` ${rl}` : '';
    $('#toplabel').textContent = isEpa(p.metric) ? `+10 ${METRIC_LABEL[p.metric]} or better` : `26+ ${METRIC_LABEL[p.metric]}`;
    $('#botlabel').textContent = isEpa(p.metric) ? `negative ${METRIC_LABEL[p.metric]}` : '15 or fewer';
    $('#metricnote').textContent = p.metric.endsWith('_era')
      ? 'Era-adjusted: each game is restated to the league\'s average scoring/passing level across all seasons shown, so a 2004 game and a 2020 game compare fairly.'
      : 'Unadjusted: raw values as they happened, with no correction for how much scoring or passing efficiency changed across eras.';
    const sp = calcSplit(p);
    $('#topwin').textContent = fmtPct(sp[0].win_pct);
    $('#botwin').textContent = fmtPct(sp[1].win_pct);
    $('#resultnote').textContent = p.result === 'W' ? 'Showing wins only. ' : p.result === 'L' ? 'Showing losses only. ' : '';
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
      $('.js-rec', card).textContent = s ? `${s.wins}-${s.losses}` : '—';
      const f = (v) => (v === null ? '—' : (isEpa(p.metric) ? fmtSigned(v) : fmtNum(v)) + unit);
      $('.js-avgw', card).textContent = s ? f(s.avg_win) : '—';
      $('.js-avgl', card).textContent = s ? f(s.avg_loss) : '—';
      const head = [{ label: 'Bucket', cls: 'l' }, { label: 'G' }, { label: 'W' }, { label: 'L' }, { label: 'Win %' }, { label: 'Field win %', field: true },
        { label: '↑ % of games', cls: 'sep' }, { label: '↑ Field %', field: true }, { label: '↑ W-L' }, { label: '↑ Win %' }, { label: '↑ Field win %', field: true },
        { label: '↓ % of games', cls: 'sep' }, { label: '↓ Field %', field: true }, { label: '↓ W-L' }, { label: '↓ Win %' }, { label: '↓ Field win %', field: true },
        { label: 'W / L', cls: 'l' }];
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
        return { cells: [cell(r.bucket, 'l'), cell(r.games), cell(r.wins), cell(r.losses), cell(r.games ? fmtPct(r.win_pct) : '—', r.games ? vs(r.win_pct, r.f_win) : ''),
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
      .attr('role', 'img').attr('aria-label', 'Win percentage by bucket for all playoff QBs');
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
      .on('pointermove', (ev, r) => show(ev, [`All QBs · ${r.bucket}`, `${fmtPct(r.win_pct)} win rate`, `${r.wins}-${r.losses} in ${r.games} games`]))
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
    if (expanded) loadBoxScores();
    $('#season-box-status').textContent = expanded && !boxScores
      ? (boxError ? 'Season box scores are unavailable.' : 'Loading season box scores…') : '';
    const scoped = ROWS.filter((r) => inScope(r, p));
    const rows = qbs.flatMap((qb) => {
      const bySeason = d3.group(scoped.filter((r) => isQb(r, qb)), (r) => r.season);
      return [...bySeason].map(([season, played]) => {
        const games = played.filter((r) => inResult(r, p.result));
        const wins = games.filter((r) => r.result === 'W').length;
        const boxes = boxScores ? games.map((game) => boxScores.get(boxKey(game))).filter(Boolean) : [];
        const complete = games.length > 0 && boxes.length === games.length;
        const totals = complete ? boxTotals(boxes) : {};
        const team = qb === FIELD ? '—' : [...new Set(played.map((r) => r.team))].join(', ');
        return { season, qb, team, played, games: games.length, wins, performance: avg(games.map((r) => val(r, p.metric))),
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
      cell(r.games ? `${r.wins}-${r.games - r.wins}` : '—'), cell(fmtNum(r.performance)),
      ...boxColumns.map(([, key]) => cell(key.endsWith('_pct') ? fmtPct(r[key]) :
        key.endsWith('_pg') || key === 'yards_per_attempt' ? fmtNum(r[key]) : r[key] ?? '—'))] })),
    { onSort: (k) => toggleSort('seasons', k, k === 'qb' || k === 'team'), empty: 'No playoff seasons for these filters.' });
    renderSeasonBaselines(p, rows, expanded);
  }

  function renderLeader(p) {
    const rows = sortRows(calcLeader(p), sorts.leader);
    table($('#leader'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'G', sort: 'games' }, { label: 'W', sort: 'wins' }, { label: 'L', sort: 'losses' },
      { label: '% top tier', sort: 'top_pct' }, { label: 'Top-tier W-L' }, { label: '% bottom tier', sort: 'bottom_pct' }, { label: 'Bottom-tier W-L' },
      { label: 'Avg net pts', sort: 'avg_net' }, { label: 'Avg QB EPA', sort: 'avg_epa' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.games), cell(r.wins), cell(r.losses), cell(fmtPct(r.top_pct)), cell(r.top_rec),
      cell(fmtPct(r.bottom_pct)), cell(r.bottom_rec), cell(fmtNum(r.avg_net)), cell(fmtSigned(r.avg_epa))] })),
    { onSort: (k) => toggleSort('leader', k, k === 'qb'), empty: 'No QB has that many games with these filters. Lower the minimum.' });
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
    if ($('#boxscores').open) renderBoxScores(p, games);
    const rows = sortGames(games, sorts.log);
    table($('#log'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'Season', sort: 'season' }, { label: 'Round', cls: 'l', sort: 'round_num' }, { label: 'Opp', cls: 'l', sort: 'opponent' },
      { label: 'Result', cls: 'l', sort: 'result' }, { label: 'Pts', sort: 'team_points' }, { label: 'Opp pts', sort: 'opp_points' }, { label: 'Def/ST pts' },
      { label: 'Pick-6', sort: 'pick6' }, { label: 'QB fumble TD', sort: 'qb_fumble6' }, { label: 'Net pts', sort: 'net_points' }, { label: 'Era-adj. net', sort: 'net_points_era' },
      { label: 'QB EPA', sort: 'qb_epa' }, { label: 'Era-adj. EPA', sort: 'qb_epa_era' }, { label: 'EPA/play', sort: 'qb_epa_per_play' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.season), cell(r.round, 'l'), cell(r.opponent, 'l'), cell(r.result, `l ${r.result === 'W' ? 'good' : 'poor'}`),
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
        return { cells: [cell(r.bucket, 'l'), cell(r.games), cell(r.wins), cell(r.losses), cell(none ? '—' : fmtPct(r.win_pct)), cell(fmtPct(r.exp_pct)),
          cell(none ? '—' : fmtSigned(r.pct_oe), c), cell(none ? '—' : fmtNum(r.exp_wins, 2)), cell(none ? '—' : fmtSigned(r.woe, 2), c), { node: bar, cls: 'l' }] };
      });
      body.push({ cls: 'total', cells: [cell('Total', 'l'), cell(total.games), cell(total.wins), cell(total.losses), cell(fmtPct(total.win_pct)), cell(fmtPct(total.exp_pct)),
        cell(total.pct_oe === null ? '—' : fmtSigned(total.pct_oe), col), cell(fmtNum(total.exp_wins, 2)), cell(fmtSigned(total.woe, 2), col), cell('')] });
      table($('.js-xtable', card), [{ label: 'Bucket', cls: 'l' }, { label: 'G' }, { label: 'W' }, { label: 'L' }, { label: 'Win %' }, { label: 'Expected win %' },
        { label: 'Win % over exp. (pts)' }, { label: 'Expected W' }, { label: 'W over expected' }, { label: 'Under / over', cls: 'l' }],
      total.games ? body : [], { empty: 'No games for this QB with these filters.' });
    }
    if (!field) return;
    const rows = sortRows(calcXBoard(p), sorts.xboard);
    table($('#xboard'), [
      { label: 'QB', cls: 'l', sort: 'qb' }, { label: 'G', sort: 'games' }, { label: 'W', sort: 'wins' }, { label: 'L', sort: 'losses' },
      { label: 'Expected W', sort: 'exp_wins' }, { label: 'W over expected', sort: 'wins_over_exp' }, { label: 'Per 10 games', sort: 'per10' },
      { label: 'Win %', sort: 'win_pct' }, { label: 'Expected win %', sort: 'exp_win_pct' }, { label: 'Win % over exp. (pts)', sort: 'pct_oe' },
    ], rows.map((r) => ({ cells: [cell(r.qb, 'l'), cell(r.games), cell(r.wins), cell(r.losses), cell(fmtNum(r.exp_wins)), cell(fmtSigned(r.wins_over_exp), tone(r.wins_over_exp)),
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

  function syncControls() {
    for (const id of ['qbA', 'qbB', 'round', 'result', 'metric', 'mode', 'proj', 'opp']) $(`#${id}`).value = S[id] ?? '';
    $('#from').value = String(S.from); $('#to').value = String(S.to);
    $$('.js-min').forEach((el) => { el.value = String(S.period === 'all' ? S.min : S.seasonMin); });
    const titles = S.tab === 'tab-titles';
    const field = S.qbs === 'all';
    const infoView = INFO_TABS.includes(S.tab);
    $('#qbs').value = S.qbs;
    const workspace = S.period === 'all' ? S.qbs : S.period;
    const panel = $('#workspace-panel');
    panel.hidden = infoView;
    panel.setAttribute('aria-labelledby', `view-${workspace}`);
    $('#qbs-filter').hidden = S.period === 'all';
    syncTabs($$('#workspace-tabs [role="tab"]'), 'view', infoView ? S.tab.slice('tab-'.length) : workspace);
    $('#qbA-filter').hidden = S.qbs === 'all';
    $('#qbB-filter').hidden = S.qbs !== 'compare';
    $('#qbA-label').textContent = S.qbs === 'one' ? 'Quarterback' : 'Quarterback A';
    $('#from-label').textContent = S.period === 'single' ? 'Season' : 'First season';
    $('#from-filter').hidden = S.period === 'all';
    $('#to-filter').hidden = S.period !== 'range';
    $('#round-filter').hidden = titles;
    $('#result-filter').hidden = titles || S.tab === 'tab-xwins' || (!field && S.tab === 'tab-rankings');
    $('#field-headline').hidden = !field;
    $('#league').hidden = !field;
    $('#leaderboard').hidden = !field;
    $('#splits').hidden = field;
    $('#xwins').hidden = field;
    $('#xboard-section').hidden = !field;
    $('#titles-h2h').hidden = field;
    $('#titles-board-section').hidden = !field || S.period !== 'all';
    $('#titles-season-section').hidden = !field || S.period === 'all';
    $('#titles-totalnote').hidden = !field || S.period !== 'all';
    $('#nav-rankings').textContent = field ? 'Consistency' : 'Win/loss splits';
    $('#metric-filter').hidden = titles || S.tab === 'tab-log';
    $('#title-metric-filter').hidden = !titles;
    $('#title-metric').value = simMetric(S.metric);
    syncTabs($$('#analysis-tabs [role="tab"]'), 'tab', S.tab);
    $$('.pq-tab').forEach((t) => { t.hidden = t.id !== S.tab; });
  }

  let profiles = {};
  let profileRequest;
  let profileSelection;
  const playersByName = new Map();

  function renderProfiles(p) {
    const section = $('#qb-profiles');
    const showBio = p.period === 'all' && p.qbs === 'one' && !INFO_TABS.includes(p.tab) && p.qbA && p.qbA !== FIELD;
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
      const details = document.createElement('dl');
      const draft = bio.draft_year && [bio.draft_year, bio.draft_team,
        bio.draft_round && `Round ${bio.draft_round}`, bio.draft_pick && `Pick ${bio.draft_pick}`].filter(Boolean).join(' · ');
      const height = bio.height && `${Math.floor(bio.height / 12)}′ ${bio.height % 12}″`;
      const size = [height, bio.weight && `${bio.weight} lb`].filter(Boolean).join(' · ');
      for (const [label, value] of [['College', bio.college_name], ['Draft', draft], ['Size', size],
        ['Rookie season', bio.rookie_season], ['Playoff teams', [...teams].join(', ')]]) {
        if (!value) continue;
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label;
        description.textContent = value;
        details.append(term, description);
      }
      body.append(heading, details);
      card.append(portrait, body);
      return card;
    }));
  }

  function render() {
    const p = P();
    syncControls();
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
    else if (S.tab === 'tab-log') renderLog(p);
    else if (S.tab === 'tab-xwins') renderX(p);
    else if (S.tab === 'tab-titles') renderTitles(p);
    writeHash();
  }

  // ---------- expected titles (simulation_<opponents>.json, each loaded on first use) ----------
  let SIM = null, simError = null;
  const SIMS = {}, simPromises = {};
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
        .catch((e) => { simError = e; });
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
      $('#titles-status').textContent = simError ? `Couldn't load the simulation (${simError.message}).` : 'Loading the simulation…';
      if (!simError) loadSim(p.opp).then(() => { if (S.tab === 'tab-titles') render(); });
      return;
    }
    const m = simMetric(p.metric);
    $('#titles-status').textContent = '';
    const scoped = p.period !== 'all';
    const seasons = SIM.seasonRows.filter((x) => x.season >= p.from && x.season <= p.to &&
      x.metric === m && x.mode === p.mode && x.projection === p.proj);
    if (scoped && p.qbs === 'all') {
      const names = new Map([...SIM.byName].map(([name, id]) => [id, name]));
      const rows = seasons.slice().sort((a, b) => b.season - a.season || (b.title ?? -1) - (a.title ?? -1));
      table($('#titles-season-table'), [{ label: 'Season' }, { label: 'QB', cls: 'l' }, { label: 'Team', cls: 'l' },
        { label: 'Title chance' }, { label: 'Won title' }], rows.map((x) => ({ cells: [
        cell(x.season), cell(names.get(x.qb_id) || x.qb_id, 'l'), cell(x.team, 'l'),
        cell(fmtPct(pct100(x.title))), cell(x.actual_title ? 'Yes' : 'No'),
      ] })), { empty: 'No playoff runs in the selected seasons.' });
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
        table(tbl, [{ label: '' }], [], { empty: qb === FIELD ? 'Pick a single quarterback to see his expected titles; the leaderboard below covers every QB.' : 'Pick a second quarterback above to compare.' });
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
      const rows = seasons.filter((x) => x.qb_id === id)
        .sort((a, b) => b.season - a.season);
      table(tbl, [{ label: 'Season' }, { label: 'Team', cls: 'l' }, ...RN.map((k) => ({ label: k })), { label: 'Title %' },
        { label: 'Weakest round', cls: 'l' }, { label: 'What happened', cls: 'l' }],
      rows.map((x) => ({ cells: [cell(x.season), cell(x.team, 'l'),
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
      { empty: 'No playoff runs for this quarterback in the selected seasons.' });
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
    const opts = counts.map(([qb, n]) => new Option(`${qb} (${n})`, qb));
    $('#qbA').replaceChildren(new Option('All QBs (field)', FIELD), ...opts.map((o) => o.cloneNode(true)));
    $('#qbB').replaceChildren(new Option('None', ''), new Option('All QBs (field)', FIELD), ...opts.map((o) => o.cloneNode(true)));
    const years = d3.range(SEASONS[0], SEASONS[1] + 1);
    for (const id of ['from', 'to']) $(`#${id}`).replaceChildren(...years.map((y) => new Option(String(y), String(y))));
    $$('.js-min').forEach((el) => el.replaceChildren(...[1, 2, 3, 5, 8, 10, 15].map((n) => new Option(String(n), String(n)))));
    const grp = (label, items) => { const g = document.createElement('optgroup'); g.label = label; g.append(...items.map(([t, v]) => new Option(t, v))); return g; };
    $('#metric').replaceChildren(
      grp('Unadjusted', [['Net points (raw)', 'net'], ['QB total EPA (raw)', 'epa']]),
      grp('Era-adjusted', [['Net points (era-adjusted)', 'net_era'], ['QB total EPA (era-adjusted)', 'epa_era']]));

    for (const id of ['qbA', 'qbB', 'round', 'result', 'metric', 'mode', 'proj', 'opp']) $(`#${id}`).addEventListener('change', (e) => { S[id] = e.target.value; render(); });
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
    $$('#workspace-tabs [role="tab"]').forEach((tab) => tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      if (tab.getAttribute('aria-selected') === 'true') return;
      const target = tab.getAttribute('aria-controls');
      if (INFO_TABS.includes(target)) {
        S.tab = target;
        render();
        return;
      }
      S.tab = view === 'all' || (view === 'single' && S.qbs === 'all') ? 'tab-rankings' : 'tab-buckets';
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
    for (const id of ['from', 'to']) $(`#${id}`).addEventListener('change', (e) => {
      S[id] = +e.target.value;
      if (S.period === 'all') S.period = 'range';
      render();
    });
    $$('.js-min').forEach((el) => el.addEventListener('change', () => { S[S.period === 'all' ? 'min' : 'seasonMin'] = +el.value; render(); }));
    $$('#analysis-tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
    $$('.pq-tabs').forEach((list) => list.addEventListener('keydown', (e) => {
      const tabs = [...list.querySelectorAll('[role="tab"]')];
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
    window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - w) > 40 && S.tab === 'tab-buckets' && S.qbs === 'all') { w = window.innerWidth; renderChart(P()); } });
  }

  async function boot() {
    try {
      const res = await fetch('data/playoff_qb_games.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      ROWS = payload.rows;
      SEASONS = payload.seasons || d3.extent(ROWS, (r) => r.season);
      readHash();
      if (!ROWS.some((r) => r.qb === S.qbA)) S.qbA = FIELD;
      if (S.qbB && S.qbB !== FIELD && !ROWS.some((r) => r.qb === S.qbB)) S.qbB = '';
      setup();
      render();
      $('#footer').textContent = `${ROWS.length} playoff QB-games, ${SEASONS[0]}–${SEASONS[1]} seasons. Data: nflverse play-by-play.`;
    } catch (err) {
      $('#footer').textContent = `Couldn't load the data (${err.message}). If you opened index.html straight from disk, serve the folder instead: python -m http.server -d site`;
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
