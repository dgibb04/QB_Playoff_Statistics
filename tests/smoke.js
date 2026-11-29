// Headless smoke test for site/: loads the page with real data, exercises every metric/tab/filter,
// checks Manning/Brady bucket counts against the original hand-made tables, and exercises every
// mode/projection/metric on the Expected titles tab (spec section 11).
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SITE = process.argv[2] || path.join(__dirname, '..', 'site');
const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8')
  .replace(/<script src="https:\/\/cdn[^"]+"[^>]*><\/script>/, '')
  .replace(/<script src="app\.js(?:\?[^"]*)?"[^>]*><\/script>/, '');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/QB_Playoff_Statistics/' });
const { window } = dom;
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.d3 = require('d3');
const json = fs.readFileSync(path.join(SITE, 'data/playoff_qb_games.json'), 'utf8');
const simJson = { bracket: fs.readFileSync(path.join(SITE, 'data/simulation_bracket.json'), 'utf8'),
  pool: fs.readFileSync(path.join(SITE, 'data/simulation_pool.json'), 'utf8') };
const fetched = [];
window.fetch = async (url) => {
  fetched.push(String(url));
  const u = String(url);
  const v = u.includes('simulation_bracket') ? 'bracket' : u.includes('simulation_pool') ? 'pool' : null;
  if (u.includes('simulation') && !v) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, json: async () => JSON.parse(v ? simJson[v] : json) };
};
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 900; } });
window.eval(fs.readFileSync(path.join(SITE, 'app.js'), 'utf8'));

const $ = (s) => window.document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const change = (id, v) => { const el = $(`#${id}`); el.value = v; el.dispatchEvent(new window.Event('change')); };
const bucketRows = (side) => [...window.document.querySelectorAll(`.pq-card[data-side="${side}"] .js-buckets tbody tr`)]
  .map((tr) => [...tr.cells].slice(0, 4).map((td) => td.textContent));

(async () => {
  await sleep(200);
  const fails = [];
  const expect = (label, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };

  // Original tables (net points; top bucket 36+)
  expect('Manning buckets', bucketRows('A'), [
    ['36+', '3', '3', '0'], ['31-35', '1', '1', '0'], ['26-30', '2', '2', '0'], ['21-25', '5', '4', '1'],
    ['16-20', '8', '3', '5'], ['11-15', '4', '1', '3'], ['6-10', '1', '0', '1'], ['5 or fewer', '3', '0', '3']]);
  expect('Brady buckets', bucketRows('B'), [
    ['36+', '7', '7', '0'], ['31-35', '10', '9', '1'], ['26-30', '8', '6', '2'], ['21-25', '8', '7', '1'],
    ['16-20', '6', '3', '3'], ['11-15', '7', '2', '5'], ['6-10', '1', '0', '1'], ['5 or fewer', '0', '0', '0']]);
  // League-wide figures move as seasons are added; just check they're sane (top tier wins far more often).
  const top = parseFloat($('#topwin').textContent), bot = parseFloat($('#botwin').textContent);
  if (!(top > 60 && top <= 100 && bot >= 0 && bot < 40)) fails.push(`headline out of range: top ${top}, bottom ${bot}`);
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
    counts[metric] = window.document.querySelectorAll('#leader tbody tr').length;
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
  window.document.querySelector('[data-tab="tab-titles"]').click();
  await sleep(200);
  if (!fetched.some((u) => u.includes('simulation_bracket'))) fails.push('bracket simulation not fetched when the tab opened');
  if (fetched.some((u) => u.includes('simulation_pool'))) fails.push('pool simulation fetched before it was selected');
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
  const adj = boardCol(2).map(parseFloat);
  if (!adj.length || adj.some((v, i) => i && v > adj[i - 1] + 1e-9)) fails.push('titles leaderboard not sorted by schedule-adjusted expected win %');
  const combos = {};
  for (const opp of ['bracket', 'pool']) {
  change('opp', opp);
  await sleep(200);
  if (opp === 'pool' && !fetched.some((u) => u.includes('simulation_pool'))) fails.push('pool simulation not fetched when selected');
  for (const metric of ['net', 'epa', 'net_era', 'epa_era']) {
    change('metric', metric);
    for (const mode of ['A', 'B']) {
      change('mode', mode);
      for (const proj of ['playoff_self', 'season_form', 'own_games']) {
        change('proj', proj);
        await sleep(1);
        const key = `${opp}/${metric}/${mode}/${proj}`;
        expect(`Manning actual titles ${key}`, stat('A', 'Actual titles'), '2');
        expect(`Brady actual titles ${key}`, stat('B', 'Actual titles'), '7');
        const rows = boardCol(0).length;
        if (!rows) fails.push(`no leaderboard rows for ${key}`);
        for (const side of ['A', 'B']) {
          const e = stat(side, 'Expected titles');
          if (!(e !== null && Number.isFinite(parseFloat(e)) && parseFloat(e) >= 0)) fails.push(`expected titles not finite/non-negative (${side}, ${key}): ${e}`);
        }
        const exp = boardCol(6).filter((t) => t !== 'too few').map(parseFloat);
        if (exp.some((v) => !Number.isFinite(v) || v < 0)) fails.push(`leaderboard expected titles not finite/non-negative for ${key}`);
        combos[key] = rows;
      }
    }
  }
  }
  for (const v of ['bracket', 'pool']) {
    const sim = JSON.parse(simJson[v]);
    for (const [k, t] of Object.entries(sim.meta.totals)) if (!(Number.isFinite(t) && t >= 0)) fails.push(`${v} total ${k} not finite/non-negative`);
  }
  console.log('titles leaderboard rows (min games 3):', Object.keys(combos).length, 'combinations,', JSON.stringify([...new Set(Object.values(combos))]), 'rows each');
  console.log('hash:', window.location.hash);
  console.log('leaderboard rows by metric:', JSON.stringify(counts));
  console.log('footer:', $('#footer').textContent);
  console.log('errors:', errors.length ? errors : 'none');
  console.log(fails.length ? `FAIL\n${fails.join('\n')}` : 'ALL CHECKS PASSED');
  process.exit(fails.length || errors.length ? 1 : 0);
})();
