// Dashboard: renders a diligence report. Two modes:
//   - Served by `node src/serve.mjs`: the form POSTs to /api/diligence
//     and renders the live report.
//   - Static (opened from out/<token>/dashboard/): data.js embeds the
//     report the CLI wrote, rendered on load.

const $ = (id) => document.getElementById(id);
const fmtUsd = (n) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
};
const fmtPrice = (n) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  if (n === 0) return '$0';
  if (n >= 1000) return fmtUsd(n);
  if (n >= 0.01) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
};
const pct = (n, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? 'n/a' : `${n.toFixed(d)}%`);

function drawChart(prices) {
  const canvas = $('chart');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!prices || prices.length < 2) {
    ctx.fillStyle = '#666';
    ctx.font = '14px sans-serif';
    ctx.fillText('No price history returned.', 10, 30);
    return;
  }
  const values = prices.map((p) => p[1]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 12;
  const x = (i) => pad + (i / (values.length - 1)) * (canvas.width - pad * 2);
  const y = (v) => canvas.height - pad - ((v - min) / (max - min || 1)) * (canvas.height - pad * 2);
  ctx.strokeStyle = '#ddd';
  ctx.beginPath();
  ctx.moveTo(pad, y(min));
  ctx.lineTo(canvas.width - pad, y(min));
  ctx.stroke();
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i), y(v)) : ctx.lineTo(x(i), y(v))));
  ctx.stroke();
  ctx.fillStyle = '#333';
  ctx.font = '12px sans-serif';
  ctx.fillText(fmtPrice(max), 6, 18);
  ctx.fillText(fmtPrice(min), 6, canvas.height - 8);
}

function render(report, memoText) {
  $('report').hidden = false;
  document.querySelectorAll('#report .card').forEach((el) => { el.hidden = false; });
  // A single-token report has no board rows; do not show an empty board card.
  if (!document.querySelector('#boardTable tbody tr')) $('boardCard').hidden = true;
  const t = report.token;
  const m = report.market;
  $('score').textContent = report.score === null ? '—' : `${report.score}`;
  $('tokenName').textContent = `${t.name} (${t.symbol})`;
  $('verdict').textContent = report.score === null ? 'Insufficient data' : `${report.score}/100 — ${report.verdict.label}`;
  $('advice').textContent = report.verdict.advice;
  $('meta').textContent = `Generated ${report.generated_at} · ${report.api_mode} · model ${report.model_version}`;

  const marketRows = [
    ['Price', fmtPrice(m.price_usd)],
    ['Market cap', `${fmtUsd(m.market_cap_usd)}${m.market_cap_rank ? ` (rank #${m.market_cap_rank})` : ''}`],
    ['Fully diluted valuation', fmtUsd(m.fdv_usd)],
    ['24h volume', fmtUsd(m.volume_24h_usd)],
    ['24h / 7d / 30d change', `${pct(m.change_24h_pct)} / ${pct(m.change_7d_pct)} / ${pct(m.change_30d_pct)}`],
    ['All-time high', `${fmtPrice(m.ath_usd)} (${pct(m.ath_change_pct)} from ATH)`],
    ['Circulating / total supply', `${m.circulating_supply === null ? 'n/a' : Math.round(m.circulating_supply).toLocaleString('en-US')} / ${m.total_supply === null ? 'n/a' : Math.round(m.total_supply).toLocaleString('en-US')}`],
    ['Categories', t.categories.length ? t.categories.slice(0, 6).join(', ') + (t.categories.length > 6 ? ` (+${t.categories.length - 6} more)` : '') : 'none listed'],
    ['Age', m.age_days === null ? 'unknown (no genesis date returned)' : `${m.age_days} days since genesis (${m.genesis_date})`],
    ['Top markets', m.top_markets?.length ? m.top_markets.map((x) => `${x.market} ${x.pair}`).join('; ') : 'none returned'],
  ];
  $('market').innerHTML = marketRows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  drawChart(report.price_history_30d.prices);
  $('priceStats').textContent = `${report.price_history_30d.points} daily points · 30-day return ${pct(report.price_history_30d.return_30d_pct)} · annualised volatility ${report.price_history_30d.volatility_annualised === null ? 'n/a' : pct(report.price_history_30d.volatility_annualised * 100, 0)} · max drawdown ${pct(report.price_history_30d.max_drawdown_pct)}`;

  const s = report.solana;
  const solRows = t.solana_address
    ? [
        ['Mint address', `<a href="${t.solscan_url}" target="_blank" rel="noreferrer">${t.solana_address}</a>`],
        ['Onchain price / market cap', `${fmtPrice(s.onchain_price_usd)} / ${fmtUsd(s.onchain_market_cap_usd)}`],
        ['24h DEX volume', fmtUsd(s.onchain_volume_24h_usd)],
        ['DEX liquidity (top pools)', s.dex_liquidity_usd === null ? 'unavailable on this run' : `${fmtUsd(s.dex_liquidity_usd)} combined reserves across ${s.pool_count} pools (${s.pools_source}; whole-pool reserves, both sides)`],
        ['Top-10 holder share', s.top10_holder_share_pct == null ? 'unavailable on this run' : `${s.top10_holder_share_pct.toFixed(1)}% (${s.holders_source})`],
        ['Mint / freeze authority', !s.mint_checked ? 'unknown — mint account could not be read' : `${s.mint_authority === null ? 'mint renounced' : `mint live`} / ${s.freeze_authority === null ? 'no freeze authority' : 'freeze live'}`],
        ['Security flags', s.security_flags === null ? 'unavailable on this run' : s.security_flags.length === 0 ? `none (${s.security_source})` : s.security_flags.map((f) => `${f.name} (${f.severity})`).join(', ')],
      ]
    : [['Solana record', 'No Solana mint address was returned for this token.']];
  $('solana').innerHTML = solRows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  const names = { liquidity: 'Liquidity (25)', maturity: 'Maturity (20)', stability: 'Stability (20)', holders: 'Holder concentration (15)', security: 'Security flags (20)' };
  $('pillars').innerHTML = Object.entries(report.pillars)
    .map(([k, p]) => `<li><strong>${names[k]}</strong> — ${p.score === null ? '—' : `${p.score}/100`} (${p.status}). ${p.detail}</li>`)
    .join('');
  $('weights').textContent = `Weights actually used: ${Object.entries(report.weights_used).map(([k, v]) => `${k} ${v}%`).join(', ') || 'none — no pillar could be scored'}. Unavailable pillars are excluded, never guessed.`;

  const tbody = document.querySelector('#comparables tbody');
  tbody.innerHTML = report.comparables.length
    ? report.comparables.map((c) => {
        const sym = (c.symbol ?? '').toUpperCase();
        const label = sym && sym !== c.name && !c.name.toLowerCase().includes(sym.toLowerCase()) ? `${c.name} (${sym})` : c.name;
        return `<tr><td>${label}</td><td>${fmtUsd(c.market_cap_usd)}</td><td>${fmtUsd(c.volume_24h_usd)}</td><td>${pct(c.change_24h_pct)}</td></tr>`;
      }).join('')
    : '<tr><td colspan="4">No same-category comparables were returned.</td></tr>';
  $('comparablesNote').textContent = report.comparable_category ? `Same category: ${report.comparable_category}, by market cap. Data by CoinGecko API.` : '';

  $('memo').textContent = memoText || '(memo text not embedded — run the CLI to generate it)';
  $('sources').innerHTML = report.sources.map((src) => `<li>${src.label}: <code>${src.endpoint}</code> — ${src.status} at ${src.fetched_at}</li>`).join('');
}

async function runLive(query) {
  const status = $('status');
  status.textContent = 'Fetching CoinGecko data…';
  const res = await fetch('/api/diligence', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  status.textContent = '';
  render(data.report, data.memo);
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = $('query').value.trim();
  if (!query) return;
  try {
    await runLive(query);
  } catch (err) {
    $('status').textContent = `Could not run diligence: ${err.message}`;
  }
});

// Static mode: a report embedded by the CLI in data.js.
if (window.DILIGENCE) {
  if (window.DILIGENCE.board) {
    renderBoard(window.DILIGENCE);
  } else {
    // Current CLI embeds { report, memo }; older data.js files held the report alone.
    render(window.DILIGENCE.report ?? window.DILIGENCE, window.DILIGENCE.memo ?? null);
    $('status').textContent = 'Showing the report the CLI generated. Run the server (node src/serve.mjs) to check a live token.';
  }
}

function renderBoard(data) {
  $('report').hidden = false;
  $('boardCard').hidden = false;
  // Hide the single-report sections until a row is clicked.
  document.querySelectorAll('#report .card').forEach((el) => {
    if (el.id !== 'boardCard') el.hidden = true;
  });
  const rows = [...data.board].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  document.querySelector('#boardTable tbody').innerHTML = rows
    .map((r, i) => `<tr data-slug="${r.slug}" style="cursor:pointer"><td>${i + 1}</td><td>${r.name} (${r.symbol})</td><td>${r.score === null ? '—' : r.score}</td><td>${r.verdict}</td><td>${r.price_usd === null ? 'n/a' : `$${r.price_usd}`}</td><td>${fmtUsd(r.market_cap_usd)}</td></tr>`)
    .join('');
  document.querySelectorAll('#boardTable tbody tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      const entry = data.reports.find((x) => x.slug === tr.dataset.slug);
      if (entry) {
        render(entry.report, entry.memo);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });
  $('status').textContent = `Watchlist board generated ${data.generated_at}. Click a row to open its memo.`;
}
