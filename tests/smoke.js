// Headless smoke test for site/: loads the page with real data, exercises every metric/tab/filter,
// checks Manning/Brady bucket counts against the original hand-made tables, and exercises every
// mode/projection/metric on the Expected titles tab (spec section 11).
const fs = require('fs');
const path = require('path');
const { gunzipSync } = require('node:zlib');
const { JSDOM } = require('jsdom');

const SITE = process.argv[2] || path.join(__dirname, '..', 'site');
const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8')
  .replace(/<script src="https:\/\/cdn[^"]+"[^>]*><\/script>/, '')
  .replace(/<script src="app\.js(?:\?[^"]*)?"[^>]*><\/script>/, '');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/QB_Playoff_Statistics/' });
const { window } = dom;
const stylesheet = window.document.createElement('style');
stylesheet.textContent = fs.readFileSync(path.join(SITE, 'style.css'), 'utf8');
window.document.head.append(stylesheet);
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
const json = fs.readFileSync(path.join(SITE, 'data/playoff_qb_games.json'), 'utf8');
const seasonBaselines = fs.readFileSync(path.join(SITE, 'data/qb_season_baselines.json'), 'utf8');
const boxScores = fs.readFileSync(path.join(SITE, 'data/qb_boxscores.json'), 'utf8');
const profiles = fs.readFileSync(path.join(SITE, 'data/qb_profiles.json'), 'utf8');
const simJson = { bracket: fs.readFileSync(path.join(SITE, 'data/simulation_bracket.json'), 'utf8'),
  pool: fs.readFileSync(path.join(SITE, 'data/simulation_pool.json'), 'utf8') };
const fetched = [];
const driveResponse = (url) => new Response(fs.readFileSync(path.join(SITE, url)));
Object.assign(window, { Response, DecompressionStream });
window.fetch = async (url) => {
  fetched.push(String(url));
  const u = String(url);
  if (u === 'data/qb_drives_playoff.json.gz') return driveResponse(u);
  const v = u.includes('simulation_bracket') ? 'bracket' : u.includes('simulation_pool') ? 'pool' : null;
  if (u.includes('simulation') && !v) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, json: async () => JSON.parse(v ? simJson[v] : u.includes('qb_profiles') ? profiles : u.includes('qb_boxscores') ? boxScores : u.includes('qb_season_baselines') ? seasonBaselines : json) };
};
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 900; } });

const $ = (s) => window.document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForDriveResults(doc) {
  for (let i = 0; i < 100 && doc.querySelector('#drive-results').hidden; i++) await sleep(25);
}
const change = (id, v) => { const el = $(`#${id}`); el.value = v; el.dispatchEvent(new window.Event('change')); };
const bucketRows = (side) => [...window.document.querySelectorAll(`.pq-card[data-side="${side}"] .js-buckets tbody tr`)]
  .map((tr) => [...tr.cells].slice(0, 4).map((td) => td.textContent));

async function checkRegularSeason(expect) {
  const regularDom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://example.test/QB_Playoff_Statistics/?season=regular#tab=tab-titles&round=4',
  });
  const regular = regularDom.window;
  Object.assign(regular, { Response, DecompressionStream });
  const find = (selector) => regular.document.querySelector(selector);
  const select = (id, value) => {
    const control = find(`#${id}`);
    control.value = value;
    control.dispatchEvent(new regular.Event('change'));
  };
  const dataFile = 'data/regular_season_qb_games.json';
  const data = JSON.parse(fs.readFileSync(path.join(SITE, dataFile), 'utf8'));
  const rows = data.rows.map((values) => Object.fromEntries(data.fields.map((key, i) => [key, values[i]])));
  const requested = [];
  regular.d3 = window.d3;
  regular.addEventListener('error', (e) => errors.push(e.message));
  regular.fetch = async (url) => {
    requested.push(String(url));
    if (url === dataFile) return { ok: true, json: async () => data };
    if (url === 'data/qb_profiles.json') return { ok: true, json: async () => JSON.parse(profiles) };
    if (url === 'data/qb_drives_regular.json.gz') return driveResponse(url);
    throw new Error(`Unexpected regular-season fetch: ${url}`);
  };
  regular.eval(fs.readFileSync(path.join(SITE, 'app.js'), 'utf8'));
  await sleep(50);
  expect('regular season falls back from playoff-only tab', find('#tab-buckets').hidden, false);
  expect('regular season exposes weeks and hides playoff controls',
    ['#week-filter', '#round-filter', '#nav-titles', '#nav-runs'].map((id) => find(id).hidden), [false, true, true, true]);
  expect('regular-season tab is marked current', find('#dataset-regular').getAttribute('aria-current'), 'page');
  if (data.provisional_seasons?.length) {
    expect('regular season marks unarchived stats as provisional', find('#footer').textContent.includes('provisional'), true);
    const finals = rows.filter((r) => data.provisional_seasons.includes(r.season));
    expect('regular season includes games from its newest provisional year', Math.max(...finals.map((r) => r.season)), data.seasons[1]);
  }
  expect('playoff view links to regular season', new URL($('#dataset-regular').href).searchParams.get('season'), 'regular');
  expect('regular-season view links back to playoffs', new URL(find('#dataset-playoffs').href).search, '');
  const search = (id, text) => {
    const input = find(`#${id}`);
    input.value = text;
    input.dispatchEvent(new regular.Event('input'));
    return input;
  };
  expect('regular-season selector is a searchable text field', find('#qbA').type, 'text');
  expect('initial QB suggestions are limited', find('#qbA-suggestions').options.length, 12);
  expect('initial QB suggestions prioritize games played', find('#qbA-suggestions').options[1].value, 'T.Brady');
  expect('one-game QB is absent from initial suggestions',
    [...find('#qbA-suggestions').options].some((option) => option.value === 'B.DiNucci'), false);
  const qbSearch = search('qbA', 'DINUC');
  expect('partial last name surfaces a one-game QB with a count',
    [...find('#qbA-suggestions').options].map((option) => [option.value, option.label]), [['B.DiNucci', '1 game']]);
  qbSearch.dispatchEvent(new regular.KeyboardEvent('keydown', { key: 'Enter' }));
  expect('pressing Enter on a unique match updates the bucket table', find('[data-side="A"] .js-name').textContent, 'B.DiNucci');
  search('qbA', 'no matching qb').dispatchEvent(new regular.Event('blur'));
  expect('leaving unmatched text restores the selected QB', qbSearch.value, 'B.DiNucci');
  select('qbA', 'P.Manning');
  search('qbB', '').dispatchEvent(new regular.Event('blur'));
  expect('clearing QB B removes the comparison card', find('[data-side="B"]').hidden, true);
  search('qbB', 'T.Brady');
  expect('selecting an exact QB B suggestion restores comparison', find('[data-side="B"]').hidden, false);

  const thresholds = {
    net_points: [36, 31, 26, 21, 16, 11, 6, -Infinity],
    qb_epa: [20, 15, 10, 5, 0, -5, -10, -Infinity],
  };
  for (const [metric, column] of Object.entries({ net: 'net_points', net_era: 'net_points_era', epa: 'qb_epa', epa_era: 'qb_epa_era' })) {
    select('metric', metric);
    const edges = thresholds[column.replace(/_era$/, '')];
    for (const [side, qb] of [['A', 'P.Manning'], ['B', 'T.Brady']]) {
      const expected = edges.map((min, i) => rows.filter((r) => r.qb === qb && r[column] >= min && (i === 0 || r[column] < edges[i - 1])).length);
      const actual = [...find(`[data-side="${side}"] .js-buckets tbody`).rows].map((r) => +r.cells[1].textContent);
      expect(`regular-season ${metric} buckets for ${qb}`, actual, expected);
    }
  }

  select('qbA', 'M.Vick');
  select('week', '10');
  select('result', 'T');
  const tied = [...find('[data-side="A"] .js-buckets tbody').rows].find((r) => +r.cells[1].textContent);
  expect('tie contributes a game and neither a win nor a loss',
    [...tied.cells].slice(1, 6).map((c) => c.textContent), ['1', '0', '0', '1', '0.0%']);
  find('#nav-log').click();
  expect('game log shows week and tie', [...find('#log tbody tr').cells].slice(2, 5).map((c) => c.textContent), ['10', 'PIT', 'T']);
  find('#nav-xwins').click();
  const total = find('[data-xside="A"] .js-xtable tr.total');
  expect('expected wins preserves ties when ignoring the result filter', +total.cells[4].textContent, 1);
  find('#view-all').click();
  select('week', '');
  select('result', '');
  find('#nav-log').click();
  expect('all-QB game log bounds page size', find('#log tbody').rows.length, 100);
  find('#log-next').click();
  expect('regular game log advances to the next page', find('#log-range').textContent.startsWith('101–200'), true);
  select('result', 'T');
  expect('changing the filter resets pagination', find('#log tbody').rows.length, rows.filter((r) => r.result === 'T').length);

  select('result', '');
  select('metric', 'net');
  find('#nav-traits').click();
  find('#view-range').click();
  select('from', '2010');
  select('to', '2015');
  select('traitMin', '20');
  expect('trait rankings remain active when switching to a multi-season range', find('#tab-traits').hidden, false);
  expect('trait table shows cutoff plus eight sortable bucket shares', find('#trait-table thead tr').cells.length, 11);
  const traitRows = () => [...find('#trait-table tbody').rows];
  const bradyTraits = () => traitRows().find((tr) => tr.cells[0].textContent === 'T.Brady').cells;
  const bradyGames = rows.filter((r) => r.qb === 'T.Brady' && r.season >= 2010 && r.season <= 2015);
  const traitCount = (matches) => `${matches} of ${bradyGames.length} games`;
  expect('cutoff ranks by exact share in the selected years',
    [bradyTraits()[1].textContent, bradyTraits()[2].title],
    [String(bradyGames.length), traitCount(bradyGames.filter((r) => r.net_points > 25).length)]);
  expect('individual bucket cells count games in their band',
    [bradyTraits()[3].title, bradyTraits()[4].title],
    [traitCount(bradyGames.filter((r) => r.net_points >= 36).length),
      traitCount(bradyGames.filter((r) => r.net_points >= 31 && r.net_points < 36).length)]);
  const scopedCounts = window.d3.rollup(rows.filter((r) => r.season >= 2010 && r.season <= 2015), (games) => games.length, (r) => r.qb);
  expect('minimum applies to in-range games', traitRows().map((tr) => tr.cells[0].textContent).sort(),
    [...scopedCounts].filter(([, n]) => n >= 20).map(([qb]) => qb).sort());
  find('#trait-table button[data-sort="bucket0"]').click();
  expect('a bucket share column sorts in descending order',
    traitRows().map((tr) => parseFloat(tr.cells[3].textContent)),
    traitRows().map((tr) => parseFloat(tr.cells[3].textContent)).sort((a, b) => b - a));
  expect('the active bucket sort is marked', find('#trait-table button[data-sort="bucket0"]').parentElement.getAttribute('aria-sort'), 'descending');
  select('traitMode', 'cutoff');
  select('traitRule', 'atLeast');
  expect('inclusive custom cutoff includes games exactly at 25', bradyTraits()[3].textContent,
    String(bradyGames.filter((r) => r.net_points >= 25).length));
  select('traitRule', 'above');
  select('metric', 'epa_era');
  expect('EPA defaults to a cutoff of 5', find('#trait-cutoff').value, '5');
  expect('custom cutoff uses era-adjusted EPA when selected', bradyTraits()[3].textContent,
    String(bradyGames.filter((r) => r.qb_epa_era > 5).length));
  select('trait-cutoff', '-5.5');
  select('traitRule', 'below');
  expect('cutoff supports negative, fractional EPA', bradyTraits()[3].textContent,
    String(bradyGames.filter((r) => r.qb_epa_era < -5.5).length));
  expect('regular-season views request only the regular-season data', requested, [dataFile]);
  find('#view-one').click();
  select('qbA', 'B.DiNucci');
  await sleep(10);
  const regularOnlyQb = rows.find((r) => r.qb === 'B.DiNucci');
  const bio = JSON.parse(profiles)[regularOnlyQb.qb_id];
  expect('regular-only QB displays a full name', find('#qb-profiles h2').textContent, 'Ben DiNucci');
  expect('regular-only QB loads his headshot', find('#qb-profiles img')?.getAttribute('src'), bio.headshot);
  expect('QB profiles are fetched when opened', requested, [dataFile, 'data/qb_profiles.json']);
  find('#view-all').click();
  find('#nav-drives').click();
  await waitForDriveResults(regular.document);
  expect('regular drive data is loaded only when opened', requested.at(-1), 'data/qb_drives_regular.json.gz');
  expect('regular field includes an individual QB leaderboard', find('#drive-buckets tbody').rows.length > 100, true);
  regular.close();
}

(async () => {
  window.d3 = await import('d3');
  window.eval(fs.readFileSync(path.join(SITE, 'app.js'), 'utf8'));
  await sleep(200);
  const fails = [];
  const expect = (label, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };

  const cards = () => [...window.document.querySelectorAll('#qb-profiles .pq-bio')];
  expect('comparison hides player bios', window.getComputedStyle($('#qb-profiles')).display, 'none');
  expect('comparison does not load bios', fetched.some((u) => u.includes('qb_profiles')), false);
  $('#view-one').click();
  await sleep(10);
  expect('profile shows a single bio', cards().map((card) => card.querySelector('h2').textContent), ['Peyton Manning']);
  expect('playoff profile opens on runs with biography details collapsed',
    [$('#tab-runs').hidden, cards()[0].querySelector('details').open], [false, false]);
  $('#nav-buckets').click();
  const isHidden = (selector) => window.getComputedStyle($(selector)).display === 'none';
  expect('profile hides the league headline and chart', ['#field-headline', '#league'].every(isHidden), true);
  expect('profile bucket table omits field columns',
    [...$('.pq-card[data-side="A"] .js-buckets thead tr').cells].some((th) => th.textContent.includes('Field')), false);
  $('#nav-rankings').click();
  expect('profile shows splits instead of a leaderboard', [isHidden('#splits'), isHidden('#leaderboard')], [false, true]);
  expect('splits omit the result filter', isHidden('#result-filter'), true);
  $('#nav-xwins').click();
  expect('profile shows expected wins without the leaderboard', [isHidden('#xwins'), isHidden('#xboard-section')], [false, true]);
  expect('profile names the selected QB', $('.pq-card[data-xside="A"] .js-name').textContent, 'P.Manning');
  expect('Manning college', cards()[0].querySelector('dd').textContent, 'Tennessee');
  const portrait = cards()[0].querySelector('img');
  expect('headshot uses the NFL image host', new URL(portrait.src).hostname, 'static.www.nfl.com');
  portrait.dispatchEvent(new window.Event('error'));
  expect('unavailable image falls back to initials', cards()[0].querySelector('.pq-portrait').textContent, 'PM');
  $('#view-compare').click();
  expect('switching back to comparison hides the bio', window.getComputedStyle($('#qb-profiles')).display, 'none');

  const gameRows = JSON.parse(json).rows;
  expect('playoff runs are hidden in comparison', isHidden('#nav-runs'), true);
  $('#view-one').click();
  change('round', '4');
  change('result', 'L');
  $('#nav-runs').click();
  change('runSeason', '2006');
  expect('run shows the full postseason with its own controls',
    ['#tab-runs', '#round-filter', '#result-filter', '#metric-filter'].map(isHidden), [false, true, true, true]);
  expect('run details start with the game stats and the benchmark note hidden',
    [$('#run-games thead tr').cells.length, $('#run-win-note').hidden], [7, true]);
  expect('Manning 2006 run record and totals',
    ['#run-team', '#run-record', '#run-epa', '#run-net'].map((id) => $(id).textContent), ['IND', '4-0', '+1.17', '91']);
  const runGames = () => [...$('#run-games tbody').rows].map((r) => [...r.cells].map((c) => c.textContent));
  expect('2006 run games are in bracket order', runGames().map((cells) => cells.slice(0, 3)),
    [['Wild Card', 'KC', 'W 23–8'], ['Divisional', 'BAL', 'W 15–6'], ['Conference', 'NE', 'W 38–34'], ['Super Bowl', 'CHI', 'W 29–17']]);
  const historicalRate = (key, min, max) => {
    const peers = gameRows.filter((r) => r[key] >= min && r[key] < max);
    return (100 * peers.filter((r) => r.result === 'W').length / peers.length).toFixed(1) + '%';
  };
  $('#runBenchmarks').click();
  expect('Wild Card EPA and net points use separate archive win rates', runGames()[0].slice(-2),
    [historicalRate('qb_epa', -5, 0), historicalRate('net_points', 21, 26)]);
  expect('EPA chart shows negative and positive games',
    [$('#run-game-chart').querySelectorAll('.pq-run-bar.negative').length, $('#run-game-chart').querySelectorAll('.pq-run-bar').length], [2, 4]);
  change('runMetric', 'net');
  expect('chart metric switch keeps the selected run and plots net points', [
    $('#run-heading').textContent, $('#run-game-chart .pq-run-value').textContent,
  ], ['2006 playoff run', '23']);
  change('runMetric', 'epa');
  change('runOrder', 'epa');
  expect('career runs can be ranked by EPA per game', $('#run-career tbody tr').cells[0].textContent, '2004');
  $('#run-more').click();
  expect('full run list can be expanded',
    $('#run-career tbody').rows.length, new Set(gameRows.filter((r) => r.qb === 'P.Manning').map((r) => r.season)).size);
  $('#run-more').click();
  change('runOrder', 'season');
  $('#runBenchmarks').click();
  const runHash = new URLSearchParams(window.location.hash.slice(1));
  expect('run selection is shareable', [runHash.get('tab'), runHash.get('runSeason')], ['tab-runs', '2006']);
  change('qbA', 'J.Allen');
  const allenLatest = Math.max(...gameRows.filter((r) => r.qb === 'J.Allen').map((r) => r.season));
  expect('changing QBs selects their latest available run', $('#runSeason').value, String(allenLatest));
  change('qbA', 'P.Manning');
  change('round', '');
  change('result', '');
  $('#view-compare').click();
  expect('net points charges both types of turnover touchdowns',
    gameRows.every((r) => r.net_points === r.offensive_points - 7 * (r.pick6 + r.qb_fumble6)), true);
  const allenMiami = gameRows.find((r) => r.qb === 'J.Allen' && r.season === 2022 && r.opponent === 'MIA');
  expect('Allen 2022 Wild Card fumble TD and net points', [allenMiami.qb_fumble6, allenMiami.net_points], [1, 27]);

  // Original tables (net points; top bucket 36+)
  expect('Manning buckets', bucketRows('A'), [
    ['36+', '3', '3', '0'], ['31-35', '1', '1', '0'], ['26-30', '2', '2', '0'], ['21-25', '5', '4', '1'],
    ['16-20', '8', '3', '5'], ['11-15', '4', '1', '3'], ['6-10', '1', '0', '1'], ['5 or fewer', '3', '0', '3']]);
  expect('Brady buckets', bucketRows('B'), [
    ['36+', '7', '7', '0'], ['31-35', '10', '9', '1'], ['26-30', '8', '6', '2'], ['21-25', '8', '7', '1'],
    ['16-20', '6', '3', '3'], ['11-15', '7', '2', '5'], ['6-10', '1', '0', '1'], ['5 or fewer', '0', '0', '0']]);
  // League-wide figures move as seasons are added; just check they're sane (top tier wins far more often).
  $('#view-all').click();
  expect('all-QB view shows its leaderboard', isHidden('#leaderboard'), false);
  expect('all-QB view omits selected QB splits', isHidden('#splits'), true);
  $('#nav-buckets').click();
  expect('all-QB view shows league chart and headline', ['#field-headline', '#league'].some(isHidden), false);
  const top = parseFloat($('#topwin').textContent), bot = parseFloat($('#botwin').textContent);
  if (!(top > 60 && top <= 100 && bot >= 0 && bot < 40)) fails.push(`headline out of range: top ${top}, bottom ${bot}`);
  $('#nav-xwins').click();
  expect('all-QB expected wins shows rankings without the field card', [isHidden('#xwins'), isHidden('#xboard-section')], [true, false]);
  $('#view-compare').click();
  expect('Manning record', $('.pq-card[data-side="A"] .js-rec').textContent, '14-13');
  // Manning at 16-20 or worse = 4-12; at 21+ = 10-1
  const mRow = [...window.document.querySelectorAll('.pq-card[data-side="A"] .js-buckets tbody tr')][4];
  expect('Manning ↓ W-L at 16-20', mRow.cells[13].textContent, '4-12');
  const m21 = [...window.document.querySelectorAll('.pq-card[data-side="A"] .js-buckets tbody tr')][3];
  expect('Manning ↑ W-L at 21-25', m21.cells[8].textContent, '10-1');

  // Exact-bucket field win % must be identical in both cards (same field, same filters) and match the league chart's data
  const fieldCol = (side) => [...window.document.querySelectorAll(`.pq-card[data-side="${side}"] .js-buckets tbody tr`)].map((tr) => tr.cells[5].textContent);
  expect('field win % same in both cards', fieldCol('A'), fieldCol('B'));
  if (!fieldCol('A').every((t) => /%$|—/.test(t))) fails.push('field win % column malformed');

  const counts = {};
  for (const metric of ['net', 'epa', 'net_era', 'epa_era']) {
    change('metric', metric);
    for (const round of ['', '2+', '3+', '4']) {
      change('round', round);
      for (const result of ['', 'W', 'L']) { change('result', result); }
      change('result', '');
    }
    change('round', '');
    $('[data-tab="tab-rankings"]').click();
    counts[metric] = window.document.querySelectorAll('#splitstable tbody tr').length;
    window.document.querySelector('[data-tab="tab-xwins"]').click();
    await sleep(10);
    if (metric === 'net') {
      const tot = [...window.document.querySelectorAll('.pq-card[data-xside="B"] .js-xtable tbody tr')].pop();
      counts.bradyXTotal = [...tot.cells].slice(0, 9).map((c) => c.textContent);
    }
    window.document.querySelector('[data-tab="tab-buckets"]').click();
    await sleep(10);
  }
  change('qbB', '__ALL__'); change('from', '2010'); change('to', '2019'); change('qbA', 'P.Mahomes');
  await sleep(10);
  // WOE across all QBs must sum to ~0
  window.document.querySelector('[data-tab="tab-xwins"]').click(); change('from', '1999'); change('to', '2025');
  window.document.querySelectorAll('.js-min').forEach((el) => { el.value = '3'; el.dispatchEvent(new window.Event('change')); });
  await sleep(10);
  const fieldTotal = [...window.document.querySelectorAll('.pq-card[data-xside="B"] .js-xtable tbody tr')].pop().cells[8].textContent;
  expect('field WOE total', fieldTotal, '0.00');
  // ---------- Expected titles tab (spec section 11) ----------
  if (fetched.some((u) => u.includes('simulation'))) fails.push('a simulation file was fetched before the Expected titles tab opened');
  change('from', '1999'); change('to', '2025'); change('qbA', 'P.Manning'); change('qbB', 'T.Brady');
  $('#view-compare').click();
  window.document.querySelector('[data-tab="tab-titles"]').click();
  await sleep(200);
  $('#titles-board-section .js-min').value = '3';
  $('#titles-board-section .js-min').dispatchEvent(new window.Event('change'));
  if (!fetched.some((u) => u.includes('simulation_bracket'))) fails.push('bracket simulation not fetched when the tab opened');
  if (fetched.some((u) => u.includes('simulation_pool'))) fails.push('pool simulation fetched before it was selected');
  expect('simulation metric choices', [...$('#title-metric').options].map((o) => o.value), ['net', 'epa']);
  expect('raw metric hidden in simulation', $('#metric-filter').hidden, true);
  expect('year dropdown hidden for all seasons', $('#from-filter').hidden, true);
  expect('default opponents', $('#opp').value, 'bracket');
  const stat = (side, label) => {
    const st = [...window.document.querySelectorAll(`.pq-card[data-tside="${side}"] .js-tstats .pq-stat`)]
      .find((d) => d.querySelector('span').textContent === label);
    return st ? st.querySelector('b').textContent : null;
  };
  const boardCol = (i) => [...window.document.querySelectorAll('#tboard tbody tr')].map((tr) => tr.cells[i] && tr.cells[i].textContent);
  // default: Mode A + playoff self, sorted by schedule-adjusted expected win %
  expect('default mode', $('#mode').value, 'A');
  expect('default projection', $('#proj').value, 'playoff_self');
  expect('comparison hides the titles leaderboard', isHidden('#titles-board-section'), true);
  $('#view-one').click();
  $('#nav-titles').click();
  expect('profile shows individual title chances only', [isHidden('#titles-h2h'), isHidden('#titles-board-section')], [false, true]);
  $('#view-all').click();
  $('#nav-titles').click();
  expect('all-QB titles shows its leaderboard', [isHidden('#titles-h2h'), isHidden('#titles-board-section')], [true, false]);
  const adj = boardCol(2).map(parseFloat);
  if (!adj.length || adj.some((v, i) => i && v > adj[i - 1] + 1e-9)) fails.push('titles leaderboard not sorted by schedule-adjusted expected win %');
  $('#view-compare').click();
  $('#nav-titles').click();
  const combos = {};
  for (const opp of ['bracket', 'pool']) {
  change('opp', opp);
  await sleep(200);
  if (opp === 'pool' && !fetched.some((u) => u.includes('simulation_pool'))) fails.push('pool simulation not fetched when selected');
  for (const metric of ['net', 'epa']) {
    change('title-metric', metric);
    for (const mode of ['A', 'B']) {
      change('mode', mode);
      for (const proj of ['playoff_self', 'season_form', 'own_games']) {
        change('proj', proj);
        await sleep(1);
        const key = `${opp}/${metric}/${mode}/${proj}`;
        expect(`Manning actual titles ${key}`, stat('A', 'Actual titles'), '2');
        expect(`Brady actual titles ${key}`, stat('B', 'Actual titles'), '7');
        for (const side of ['A', 'B']) {
          const e = stat(side, 'Expected titles');
          if (!(e !== null && Number.isFinite(parseFloat(e)) && parseFloat(e) >= 0)) fails.push(`expected titles not finite/non-negative (${side}, ${key}): ${e}`);
        }
        combos[key] = true;
      }
    }
  }
  }
  for (const v of ['bracket', 'pool']) {
    const sim = JSON.parse(simJson[v]);
    for (const [k, t] of Object.entries(sim.meta.totals)) if (!(Number.isFinite(t) && t >= 0)) fails.push(`${v} total ${k} not finite/non-negative`);
  }
  $('#nav-titles').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect('analysis keyboard wraps directly to buckets', $('#tab-buckets').hidden, false);
  $('#view-compare').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  expect('top-level keyboard opens Future work', $('#tab-future-work').hidden, false);
  expect('Future work hides analysis filters and results', isHidden('#workspace-panel'), true);
  expect('Future work describes supporting-cast research', $('#tab-future-work').textContent.includes('pass protection'), true);
  $('#open-ml-explorations').click();
  expect('Future work opens the dedicated ML tab', $('#nav-ml-explorations').getAttribute('aria-selected'), 'true');
  expect('ML explorations shows both planned experiments',
    [...$('#tab-ml-explorations').querySelectorAll('h2')].slice(0, 2).map((h) => h.textContent),
    ['Is regular-season consistency repeatable?', 'Do regular-season buckets improve playoff forecasts?']);
  expect('ML explorations is visible and hides analysis filters', [isHidden('#tab-ml-explorations'), isHidden('#workspace-panel')], [false, true]);
  expect('ML explorations has a shareable URL', new URLSearchParams(window.location.hash.slice(1)).get('tab'), 'tab-ml-explorations');
  $('#nav-future-work').click();
  $('#nav-future-work').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  expect('moving to Glossary hides Future work', $('#tab-future-work').hidden, true);
  expect('top-level keyboard opens glossary', $('#tab-glossary').hidden, false);
  expect('glossary hides the analysis workspace', isHidden('#workspace-panel'), true);
  expect('glossary contains metric definitions', $('#tab-glossary').textContent.includes('Net points'), true);
  $('#view-compare').click();
  expect('returning from glossary restores the analysis workspace', isHidden('#workspace-panel'), false);
  expect('season data is loaded on demand', fetched.some((u) => u.includes('qb_boxscores') || u.includes('qb_season_baselines')), false);
  $('#view-range').click(); change('from', '2003'); change('to', '2004');
  expect('year range available', $('#to-filter').hidden, false);
  expect('two QB seasons across two years', $('#season-table tbody').rows.length, 4);
  change('from', '2002');
  expect('Brady has no row in 2002', [...$('#season-table tbody').rows].some((r) =>
    r.cells[0].textContent === '2002' && r.cells[1].textContent === 'T.Brady'), false);
  expect('season breakdown defaults to newest first', $('#season-table tbody tr').cells[0].textContent, '2004');
  $('#season-table th button').click();
  expect('season breakdown reverses year sort', $('#season-table tbody tr').cells[0].textContent, '2002');
  change('from', '2003');
  expect('multi-season workspace selected', $('#view-range').getAttribute('aria-selected'), 'true');
  change('qbs', 'one');
  expect('one QB hides comparison card', $('.pq-card[data-side="B"]').hidden, true);
  expect('one QB across two years', $('#season-table tbody').rows.length, 2);
  await sleep(10);
  const manningSeason = [...$('#season-table tbody').rows].find((r) => r.cells[0].textContent === '2004');
  const seasonColumn = (name) => [...$('#season-table thead tr').cells].findIndex((th) => th.textContent === name);
  expect('Manning 2004 playoff box-score totals and rates', ['Cmp', 'Att', 'Pass yds', 'Pass TD', 'Pass yds/G', 'Cmp %']
    .map((label) => manningSeason.cells[seasonColumn(label)].textContent), ['54', '75', '695', '4', '347.5', '72.0%']);
  change('metric', 'epa_era');
  expect('Manning 2004 regular-season EPA baseline',
    [...$('#baseline-table tbody tr').cells].map((td) => td.textContent), ['2004', 'P.Manning', 'IND', '15', '12.87', '75.1%', '10.02']);
  $('#view-single').click(); change('from', '2004');
  expect('one season hides end year', $('#to-filter').hidden, true);
  change('qbs', 'all');
  expect('all QBs shows field buckets', $('.pq-card[data-side="A"] .js-name').textContent, 'All QBs (field)');
  $('#nav-titles').click();
  expect('single-season title table visible', $('#titles-season-section').hidden, false);
  expect('single-season title rows', [...new Set([...$('#titles-season-table tbody').rows].map((r) => r.cells[0].textContent))], ['2004']);
  change('qbs', 'compare');
  expect('single-season QB title cards visible', $('#titles-h2h').hidden, false);
  expect('single-season Manning title row', $('.pq-card[data-tside="A"] .js-tseasons tbody tr').cells[0].textContent, '2004');
  $('#view-all').click();
  $('#nav-titles').click();
  const titleRuns = () => [...$('#titles-season-table tbody').rows];
  const runChances = () => titleRuns().map((r) => parseFloat(r.cells[3].textContent)).filter(Number.isFinite);
  expect('all-season runs are visible and ranked by title chance', [$('#titles-season-section').hidden, titleRuns().length,
    [...new Set(titleRuns().map((r) => r.cells[0].textContent))].length > 1], [false, 25, true]);
  expect('title chances default from best to worst', runChances(), runChances().sort((a, b) => b - a));
  $('#titles-season-table th button[data-sort="title"]').click();
  expect('title chance sort reverses on click', runChances(), runChances().sort((a, b) => a - b));
  change('titleRunOutcome', 'won');
  expect('filter playoff runs by title winners', titleRuns().every((r) => r.cells[4].textContent === 'Yes'), true);
  change('titleRunOutcome', '');
  $('#titles-season-table th button[data-sort="title"]').click();
  const linkedRun = titleRuns().find((row) => row.cells[1].querySelector('a'));
  const runSeason = linkedRun.cells[0].textContent;
  const titleChance = linkedRun.cells[3].textContent;
  linkedRun.cells[1].querySelector('a').click();
  expect('title leaderboard opens the exact run with the same modeled title chance',
    [$('#tab-runs').hidden, $('#runSeason').value, $('#runOrder').value,
      $('#run-career .pq-run-selected').lastElementChild.textContent],
    [false, runSeason, 'title', titleChance]);
  change('runOrder', 'season');
  $('#view-single').click();
  change('from', '2004');
  change('qbs', 'all');
  $('#nav-log').click();
  expect('game log visible', $('#tab-log').hidden, false);
  expect('game log has rows', $('#log tbody tr').cells.length > 1, true);
  expect('all QB log spans more than two QBs', new Set([...$('#log tbody').rows].map((r) => r.cells[0].textContent)).size > 2, true);
  expect('game log shows both metrics', $('#metric-filter').hidden, true);
  expect('standard stats start collapsed', $('#boxscores').open, false);
  expect('performance log precedes standard stats', $('#gamelog').nextElementSibling.id, 'boxscores');
  expect('season log shares the box-score download', fetched.filter((u) => u.includes('qb_boxscores')).length, 1);
  $('#boxscores').open = true;
  await sleep(10);
  expect('box score and game log cover the same single-season games', $('#boxscore-log tbody').rows.length, $('#log tbody').rows.length);
  $('#view-range').click(); change('qbs', 'all'); change('from', '2003'); change('to', '2004');
  $('#nav-log').click();
  const ordered = (selector) => [...$(selector).tBodies[0].rows].map((r) =>
    [+r.cells[1].textContent, ['Wild Card', 'Divisional', 'Conference', 'Super Bowl'].indexOf(r.cells[2].textContent)]);
  const follows = (rows, compare) => rows.every((row, i) => i === 0 || compare(rows[i - 1], row) <= 0);
  for (const selector of ['#log', '#boxscore-log']) {
    const clickSort = (label) => [...$(selector).querySelectorAll('th button')].find((button) => button.textContent.startsWith(label)).click();
    expect(`${selector} newest years use bracket order`, follows(ordered(selector), (a, b) => b[0] - a[0] || a[1] - b[1]), true);
    clickSort('Season');
    expect(`${selector} oldest years reverse bracket order`, follows(ordered(selector), (a, b) => a[0] - b[0] || b[1] - a[1]), true);
    clickSort('Round');
    expect(`${selector} groups rounds and orders their years`, follows(ordered(selector), (a, b) => a[1] - b[1] || b[0] - a[0]), true);
    clickSort('Round');
    expect(`${selector} reverses rounds and years together`, follows(ordered(selector), (a, b) => b[1] - a[1] || a[0] - b[0]), true);
  }
  $('#view-single').click();
  $('#nav-log').click();
  change('qbs', 'one'); change('qbA', 'J.Allen'); change('from', '2022');
  const allenBox = [...$('#boxscore-log tbody').rows].find((r) => r.cells[3].textContent === 'MIA');
  expect('Allen vs Miami passing line', [...allenBox.cells].slice(5, 10).map((c) => c.textContent), ['23', '39', '352', '3', '2']);
  expect('Allen vs Miami passing rates', [...allenBox.cells].slice(-4).map((c) => c.textContent), ['59.0%', '7.7%', '5.1%', '15.2%']);
  expect('Allen two-game averages', [...$('#boxscore-summary tbody tr').cells].slice(0, 2).map((c) => c.textContent), ['J.Allen', '2']);
  $('#view-single').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  expect('keyboard selects QB profile workspace', $('#view-one').getAttribute('aria-selected'), 'true');
  expect('profile shows one QB selector', $('#qbB-filter').hidden, true);
  $('#view-all').click();
  expect('all-QB workspace hides player selectors', $('#qbA-filter').hidden, true);
  expect('all-QB workspace hides the bios', window.getComputedStyle($('#qb-profiles')).display, 'none');
  $('#view-compare').click();
  expect('returning to comparison keeps bios hidden', window.getComputedStyle($('#qb-profiles')).display, 'none');
  expect('analysis navigation precedes filters and bios',
    [...$('#workspace-panel').children].slice(0, 3).map((el) => el.id), ['analysis-tabs', 'filters', 'qb-profiles']);
  $('#nav-traits').click();
  $('#view-range').click();
  change('from', '2010'); change('to', '2015');
  change('metric', 'epa'); change('traitMode', 'cutoff');
  const playoffBrady = gameRows.filter((r) => r.qb === 'T.Brady' && r.season >= 2010 && r.season <= 2015);
  const playoffTraits = [...$('#trait-table tbody').rows].find((r) => r.cells[0].textContent === 'T.Brady');
  expect('playoff multi-season traits use only playoff games in range',
    [...playoffTraits.cells].slice(1).map((c) => c.textContent),
    [String(playoffBrady.length), `${(100 * playoffBrady.filter((r) => r.qb_epa > 5).length / playoffBrady.length).toFixed(1)}%`,
      String(playoffBrady.filter((r) => r.qb_epa > 5).length)]);
  expect('drive data is deferred', fetched.some((url) => url.includes('qb_drives')), false);
  $('#view-single').click();
  change('qbs', 'all');
  change('from', '2025');
  $('#nav-drives').click();
  await waitForDriveResults(window.document);
  change('driveQuarter', '4');
  change('driveWp', '4');
  expect('playoff drive dataset is loaded on demand', fetched.at(-1), 'data/qb_drives_playoff.json.gz');
  const driveData = JSON.parse(gunzipSync(fs.readFileSync(path.join(SITE, 'data/qb_drives_playoff.json.gz'))));
  const lateLead = driveData.rows.filter((r) => r[0] === 2025 && r[2] === 4 && r[3] === 4);
  const scoringDrives = lateLead.filter((r) => r[4]);
  expect('late lead summary includes full and scoring-focused possessions',
    [...$('#drive-summary tbody').rows].map((r) => r.cells[2].textContent), [String(lateLead.length), String(scoringDrives.length)]);
  const gameColumn = driveData.fields.indexOf('game');
  const qbGames = window.d3.group(scoringDrives.filter((r) => r[1] !== null), (r) => `${r[1]}:${r[gameColumn]}`);
  const fieldBucketCounts = () => [...$('#drive-buckets tbody tr').cells].slice(4)
    .map((td) => Number(td.title.split(' ')[0]));
  const gamePoints = [...qbGames.values()].map((drives) => window.d3.mean(drives, (r) => r[5]));
  expect('points buckets use each QB-game’s average across its eligible drives', fieldBucketCounts(),
    [gamePoints.filter((v) => v < 1).length, gamePoints.filter((v) => v >= 1 && v < 2).length,
      gamePoints.filter((v) => v >= 2 && v < 3).length, gamePoints.filter((v) => v >= 3 && v < 4).length,
      gamePoints.filter((v) => v >= 4).length]);
  change('driveMetric', 'play');
  const epaRates = [...qbGames.values()].map((drives) => {
    const plays = window.d3.sum(drives, (r) => r[9]);
    return plays ? window.d3.sum(drives, (r) => r[8]) / plays : null;
  }).filter((v) => v !== null);
  expect('QB EPA/play buckets use game EPA divided by game QB plays', fieldBucketCounts(),
    [epaRates.filter((v) => v < -0.25).length, epaRates.filter((v) => v >= -0.25 && v < 0).length,
      epaRates.filter((v) => v >= 0 && v < 0.25).length, epaRates.filter((v) => v >= 0.25 && v < 0.5).length,
      epaRates.filter((v) => v >= 0.5).length]);
  change('driveAge', 'custom');
  change('driveAgeMin', '28');
  change('driveAgeMax', '29');
  change('driveWp', 'custom');
  change('driveWpMin', '20');
  change('driveWpMax', '70');
  change('driveMin', '1');
  const ageColumn = driveData.fields.indexOf('age');
  const wpColumn = driveData.fields.indexOf('start_wp');
  const custom = driveData.rows.filter((r) => r[0] === 2025 && r[2] === 4 && r[ageColumn] >= 28 && r[ageColumn] <= 29
    && r[wpColumn] >= 0.2 && r[wpColumn] <= 0.7);
  expect('age and custom win-probability filters compose in the summary',
    $('#drive-summary tbody tr').cells[2].textContent, String(custom.length));
  $('#nav-graphs').click();
  expect('graph is a dedicated wide workspace',
    [$('#nav-graphs').getAttribute('aria-selected'), $('#analysis-tabs').hidden, $('.pq').classList.contains('pq-graph-workspace')],
    ['true', true, true]);
  const sourceGames = new Map(gameRows.map((r) => [`${r.game_id}:${r.team}`, r]));
  const graphGroups = window.d3.group(custom.filter((r) => r[4] && r[1] !== null && r[8] !== null), (r) => r[1], (r) => r[gameColumn]);
  const expectedGraph = [...graphGroups].map(([qb, games]) => {
    const rates = [...games].map(([game, drives]) => ({
      win: sourceGames.get(driveData.games[game].join(':')).result === 'W' ? 100 : 0,
      epa: window.d3.mean(drives, (r) => r[8]),
    }));
    const epa = window.d3.mean(rates, (r) => r.epa);
    return { name: driveData.names[qb], team: driveData.primary_teams[qb], count: rates.length, win: window.d3.mean(rates, (r) => r.win), epa };
  }).sort((a, b) => window.d3.descending(a.epa, b.epa) || window.d3.ascending(a.name, b.name));
  expect('graph draws a point per QB with known results and charts the same qualifying games on both axes',
    $('#graph-scatter').querySelectorAll('circle').length, expectedGraph.length);
  expect('graph table reports actual win rate and game-averaged EPA per drive',
    [...$('#graph-values tbody').rows].map((r) => [...r.cells].map((c) => c.textContent)),
    expectedGraph.map((r) => [r.name, String(r.count), r.win.toFixed(1) + '%', r.epa.toFixed(2), r.team]));
  const graphDots = () => [...$('#graph-scatter').querySelectorAll('circle')];
  expect('plotted team colors and larger plot',
    [graphDots().every((dot, i) => dot.dataset.team === expectedGraph[i].team && /^#[0-9a-f]{6}$/i.test(dot.getAttribute('fill'))),
      +$('#graph-scatter svg').getAttribute('height') >= 470], [true, true]);
  expect('QB names and trend line show when the sample permits', [
    $('#graph-scatter').querySelectorAll('.pq-graph-name').length > 0,
    Boolean($('#graph-scatter .pq-graph-trend')),
  ], [true, new Set(expectedGraph.map((r) => r.win)).size > 1]);
  $('#graphLabels').click();
  $('#graphSize').click();
  $('#graphTrend').click();
  expect('graph presentation toggles hide labels and fit and reset point sizes',
    [$('#graph-scatter').querySelectorAll('.pq-graph-name').length, Boolean($('#graph-scatter .pq-graph-trend')),
      [...new Set(graphDots().map((dot) => dot.getAttribute('r')))]], [0, false, ['6']]);
  $('#graphLabels').click();
  $('#graphSize').click();
  $('#graphTrend').click();
  let exportedBlob, exportedName;
  window.Blob = Blob;
  window.URL.createObjectURL = (blob) => { exportedBlob = blob; return 'blob:qb-test'; };
  window.URL.revokeObjectURL = () => {};
  const originalClick = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = function () { exportedName = this.download; };
  $('#graph-export').click();
  expect('graph CSV contains the selected axes and rows', [exportedName, (await exportedBlob.text()).includes('"X: Actual win %","Y: QB EPA/drive"')],
    ['qb-graph-explorer.csv', true]);
  $('#graph-image').click();
  const svgExport = new window.DOMParser().parseFromString(await exportedBlob.text(), 'image/svg+xml');
  expect('SVG export includes the chart points and embedded styles',
    [exportedName, svgExport.querySelectorAll('circle').length, Boolean(svgExport.querySelector('style'))],
    ['qb-graph-explorer.svg', expectedGraph.length, true]);
  $('#nav-drives').click();
  $('#drive-export').click();
  expect('leaderboard CSV includes selected metric and game-count buckets',
    [exportedName, (await exportedBlob.text()).includes('"Eligible QB-games","Observed","Adjusted","Below −0.25"')],
    ['qb-drive-leaderboard.csv', true]);
  window.HTMLAnchorElement.prototype.click = originalClick;
  await checkRegularSeason(expect);
  console.log('title comparison combinations:', Object.keys(combos).length);
  console.log('hash:', window.location.hash);
  console.log('win/loss split rows by metric:', JSON.stringify(counts));
  console.log('footer:', $('#footer').textContent);
  console.log('errors:', errors.length ? errors : 'none');
  console.log(fails.length ? `FAIL\n${fails.join('\n')}` : 'ALL CHECKS PASSED');
  process.exit(fails.length || errors.length ? 1 : 0);
})();
