// The sourced memo: a short markdown report in which every figure names
// the endpoint it came from. The memo never states a figure the report
// does not carry, and a pillar that could not be scored says so instead
// of showing a made-up number.

import { fmtPrice, fmtUsd } from './score.mjs';

function pct(n, digits = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  return `${n.toFixed(digits)}%`;
}

function usd(n) {
  return fmtUsd(n);
}

function pillarLine(name, pillar) {
  const status = pillar.status === 'scored' ? 'scored' : pillar.status === 'provisional' ? 'provisional' : 'unavailable';
  const score = pillar.score === null ? '—' : `${pillar.score}/100`;
  return `- **${name}** — ${score} (${status}). ${pillar.detail}`;
}

export function buildMemo(report) {
  const t = report.token;
  const m = report.market;
  const s = report.solana;
  const lines = [];
  lines.push(`# Due-diligence memo: ${t.name} (${t.symbol})`);
  lines.push('');
  lines.push(`Generated ${report.generated_at} by long-tail-due-diligence-agent (model ${report.model_version}), from ${report.api_mode}.`);
  lines.push('');
  lines.push(`## Verdict: ${report.score === null ? 'Insufficient data' : `${report.score}/100 — ${report.verdict.label}`}`);
  lines.push('');
  lines.push(report.verdict.advice);
  lines.push('');
  lines.push('## The token');
  lines.push('');
  lines.push(`- Price: ${fmtPrice(m.price_usd)} (CoinGecko coin detail)`);
  lines.push(`- Market cap: ${usd(m.market_cap_usd)}${m.market_cap_rank ? `, rank #${m.market_cap_rank}` : ''} (CoinGecko coin detail)`);
  lines.push(`- Fully diluted valuation: ${usd(m.fdv_usd)} (CoinGecko coin detail)`);
  lines.push(`- 24h volume: ${usd(m.volume_24h_usd)} (CoinGecko coin detail)`);
  lines.push(`- 24h / 7d / 30d change: ${pct(m.change_24h_pct)} / ${pct(m.change_7d_pct)} / ${pct(m.change_30d_pct)} (CoinGecko coin detail and 30-day market chart)`);
  lines.push(`- All-time high: ${fmtPrice(m.ath_usd)} (${pct(m.ath_change_pct)} from ATH) (CoinGecko coin detail)`);
  lines.push(`- Circulating / total supply: ${m.circulating_supply === null ? 'n/a' : Math.round(m.circulating_supply).toLocaleString('en-US')} / ${m.total_supply === null ? 'n/a' : Math.round(m.total_supply).toLocaleString('en-US')} (CoinGecko coin detail)`);
  lines.push(`- Categories: ${t.categories.length ? t.categories.slice(0, 6).join(', ') + (t.categories.length > 6 ? ` (+${t.categories.length - 6} more)` : '') : 'none listed'} (CoinGecko coin detail)`);
  lines.push(`- Age: ${m.age_days === null ? 'unknown — no genesis date returned' : `${m.age_days} days since genesis (${m.genesis_date})`} (CoinGecko coin detail)`);
  if (m.top_markets?.length) {
    lines.push(`- Where it trades (top pairs by 24h volume): ${m.top_markets.map((t) => `${t.market} ${t.pair} (${usd(t.volume_24h_usd)})`).join('; ')} (CoinGecko tickers)`);
  }
  lines.push('');
  lines.push('## Price history — last 30 days');
  lines.push('');
  lines.push(`- Data points: ${report.price_history_30d.points} daily prices (CoinGecko market chart)`);
  lines.push(`- 30-day return: ${pct(report.price_history_30d.return_30d_pct)} (computed from the market chart)`);
  lines.push(`- Annualised volatility: ${report.price_history_30d.volatility_annualised === null ? 'n/a' : pct(report.price_history_30d.volatility_annualised * 100, 0)} (computed from daily log returns)`);
  lines.push(`- Maximum drawdown: ${pct(report.price_history_30d.max_drawdown_pct)} (computed from the market chart)`);
  lines.push('');
  lines.push('## Solana — onchain record');
  lines.push('');
  if (t.solana_address) {
    lines.push(`- Mint address: \`${t.solana_address}\` ([Solscan](${t.solscan_url})) (CoinGecko coin detail / onchain token lookup)`);
    lines.push(`- Onchain price: ${fmtPrice(s.onchain_price_usd)}; onchain market cap: ${usd(s.onchain_market_cap_usd)}; 24h DEX volume: ${usd(s.onchain_volume_24h_usd)} (CoinGecko onchain token)`);
    lines.push(`- DEX liquidity (top pools): ${usd(s.dex_liquidity_usd)} combined reserves across ${s.pool_count} pools${s.dex_liquidity_usd === null ? ' — neither the CoinGecko pools endpoint nor the GeckoTerminal fallback returned pools on this run' : ` (${s.pools_source}; reserves are whole-pool figures, both sides, so they overstate this token's own liquidity)`} (pools are shown for context; the liquidity pillar scores on CoinGecko 24h volume, not on pool reserves)`);
    if (s.top_pools.length) {
      for (const p of s.top_pools) lines.push(`  - ${p.name}${p.dex ? ` (${p.dex})` : ''}: ${usd(p.reserveUsd)} in reserve${p.volume24hUsd ? `, ${usd(p.volume24hUsd)} traded in 24h` : ''}`);
      if (s.pools_excluded) lines.push(`  - ${s.pools_excluded} pool(s) left out of the total: reported reserves over 50x their 24h volume, a pattern spoofed or dormant pools show`);
    }
    lines.push(`- Top-10 holder share: ${s.top10_holder_share_pct == null ? 'unavailable — neither the CoinGecko holders endpoint nor Solana RPC returned data on this run' : `${s.top10_holder_share_pct.toFixed(1)}% (${s.holders_source}; largest onchain accounts include exchange and DEX-pool wallets, so this is an upper bound on concentration, not a count of human holders)`}`);
    lines.push(`- Mint authority: ${!s.mint_checked ? 'unknown — the mint account could not be read on this run' : s.mint_authority === null ? 'renounced (none)' : `live — ${s.mint_authority}`}; freeze authority: ${!s.mint_checked ? 'unknown' : s.freeze_authority === null ? 'none' : `live — ${s.freeze_authority}`} (${s.security_source ?? 'Solana RPC mint account'})`);
    lines.push(`- Security flags: ${s.security_flags === null ? 'unavailable — no flag source returned data on this run; the security pillar is provisional' : s.security_flags.length === 0 ? `none — mint authority renounced, freeze authority none (${s.security_source})` : `${s.security_flags.map((f) => `${f.name} (${f.severity})`).join(', ')} (${s.security_source})`}`);
  } else {
    lines.push('- No Solana mint address was returned for this token, so there is no Solana onchain record to check. The score below rests on the CoinGecko coin data only.');
  }
  lines.push('');
  lines.push('## Comparables');
  lines.push('');
  if (report.comparables.length) {
    lines.push(`Same category (${report.comparable_category}), by market cap (CoinGecko markets):`);
    lines.push('');
    lines.push('| Token | Market cap | 24h volume | 24h change |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of report.comparables) {
      const sym = (c.symbol ?? '').toUpperCase();
      const label = sym && sym !== c.name && !c.name.toLowerCase().includes(sym.toLowerCase()) ? `${c.name} (${sym})` : c.name;
      lines.push(`| ${label} | ${usd(c.market_cap_usd)} | ${usd(c.volume_24h_usd)} | ${pct(c.change_24h_pct)} |`);
    }
  } else {
    lines.push('No same-category comparables were returned (no category on the coin, or the markets call failed).');
  }
  lines.push('');
  lines.push('## Score — how the number is built');
  lines.push('');
  lines.push('Five pillars, each 0–100. Unavailable pillars are excluded and their weight is redistributed over the pillars that could be scored; nothing is invented to fill the gap.');
  lines.push('');
  lines.push(pillarLine('Liquidity (weight 25)', report.pillars.liquidity));
  lines.push(pillarLine('Maturity (weight 20)', report.pillars.maturity));
  lines.push(pillarLine('Stability (weight 20)', report.pillars.stability));
  lines.push(pillarLine('Holder concentration (weight 15)', report.pillars.holders));
  lines.push(pillarLine('Security flags (weight 20)', report.pillars.security));
  lines.push('');
  lines.push(`Weights actually used: ${Object.entries(report.weights_used).map(([k, v]) => `${k} ${v}%`).join(', ') || 'none — no pillar could be scored'}.`);
  lines.push('');
  lines.push('## Sources');
  lines.push('');
  for (const src of report.sources) {
    lines.push(`- ${src.label}: \`${src.endpoint}\` — ${src.status} at ${src.fetched_at}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(`Data by CoinGecko API. ${report.disclaimer}`);
  if (t.coingecko_url) lines.push(`CoinGecko page: ${t.coingecko_url}`);
  return `${lines.join('\n')}\n`;
}
