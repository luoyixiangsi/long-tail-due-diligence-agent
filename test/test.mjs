// Tests: `npm test` (node --test). Unit tests are pure and offline; the
// end-to-end tests run the real CLI against the captured fixtures in
// fixtures/, so they never touch the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { holdersPillar, liquidityPillar, maturityPillar, scoreAll, securityPillar, stabilityPillar } from '../src/score.mjs';
import { parsePools, parseSecurityFlags, parseTop10Share, priceStats, resolveSearchPick } from '../src/diligence.mjs';
import { buildMemo } from '../src/memo.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'src', 'cli.mjs');

test('resolveSearchPick: name beats id and symbol, and lookalikes lose', () => {
  const coins = [
    { id: 'barbiecrashbandicootrfk88', name: 'BarbieCrashBandicootRFK88', symbol: 'SOLANA', market_cap_rank: 5506 },
    { id: 'solana', name: 'Solana', symbol: 'SOL', market_cap_rank: 7 },
    { id: 'solana-name-service', name: 'Solana Name Service', symbol: 'SNS', market_cap_rank: 2616 },
  ];
  // "solana" is the name of the real coin; the meme coin merely carries the symbol.
  assert.equal(resolveSearchPick('solana', coins).id, 'solana');
  const jup = [
    { id: 'jupiter', name: 'Jupiter Project', symbol: 'JUP', market_cap_rank: 4889 },
    { id: 'jupiter-exchange-solana', name: 'Jupiter', symbol: 'JUP', market_cap_rank: 82 },
  ];
  // "jupiter" is the name of Jupiter Exchange; the id belongs to another project.
  assert.equal(resolveSearchPick('jupiter', jup).id, 'jupiter-exchange-solana');
  // A bare symbol falls back to the best-ranked symbol match.
  assert.equal(resolveSearchPick('jup', jup).id, 'jupiter-exchange-solana');
  assert.equal(resolveSearchPick('sol', coins).id, 'solana');
  // No match at all: first result, or undefined when the list is empty.
  assert.equal(resolveSearchPick('zzz', coins).id, 'barbiecrashbandicootrfk88');
  assert.equal(resolveSearchPick('zzz', []), undefined);
});

test('liquidity pillar: high turnover and volume score high, empty data is unavailable', () => {
  const good = liquidityPillar({ volume24hUsd: 1e9, marketCapUsd: 1e10, dexVolume24hUsd: null });
  assert.equal(good.status, 'scored');
  assert.ok(good.score > 70, `expected a high score, got ${good.score}`);
  const bad = liquidityPillar({ volume24hUsd: 1000, marketCapUsd: 1e9, dexVolume24hUsd: null });
  assert.ok(bad.score < 30, `expected a low score, got ${bad.score}`);
  assert.equal(liquidityPillar({ volume24hUsd: null, marketCapUsd: null, dexVolume24hUsd: null }).status, 'unavailable');
});

test('maturity pillar: rank 1 and old beats rank 9000 and young', () => {
  const old = maturityPillar({ marketCapRank: 5, ageDays: 1500 });
  const young = maturityPillar({ marketCapRank: 9000, ageDays: 10 });
  assert.ok(old.score > young.score);
  assert.equal(maturityPillar({ marketCapRank: null, ageDays: null }).status, 'unavailable');
});

test('stability pillar: calm token beats wild token', () => {
  const calm = stabilityPillar({ volatilityAnnualised: 0.4, maxDrawdownPct: -6 });
  const wild = stabilityPillar({ volatilityAnnualised: 3.0, maxDrawdownPct: -75 });
  assert.ok(calm.score > wild.score);
});

test('holders pillar: concentrated supply scores low; missing data is unavailable, never guessed', () => {
  assert.ok(holdersPillar({ top10SharePct: 85 }).score < 20);
  assert.ok(holdersPillar({ top10SharePct: 12 }).score > 80);
  assert.equal(holdersPillar({ top10SharePct: null }).status, 'unavailable');
  assert.equal(holdersPillar({ top10SharePct: null }).score, null);
});

test('security pillar: live mint authority is a high-severity hit; renounced is clean', () => {
  const bad = securityPillar({ flags: [{ name: 'mint authority live', severity: 'high' }], listingChecksPassed: 3, listingChecksTotal: 3 });
  assert.equal(bad.score, 50);
  const clean = securityPillar({ flags: [], listingChecksPassed: 3, listingChecksTotal: 3 });
  assert.equal(clean.score, 100);
  const unknown = securityPillar({ flags: null, listingChecksPassed: 2, listingChecksTotal: 3 });
  assert.equal(unknown.status, 'provisional');
  assert.equal(unknown.score, 50);
});

test('scoreAll redistributes the weight of unavailable pillars and stays in 0-100', () => {
  const pillars = {
    liquidity: { score: 80, status: 'scored' },
    maturity: { score: 60, status: 'scored' },
    stability: { score: 70, status: 'scored' },
    holders: { score: null, status: 'unavailable' },
    security: { score: 90, status: 'scored' },
  };
  const { score, weightsUsed } = scoreAll(pillars);
  assert.ok(score >= 0 && score <= 100);
  assert.equal(weightsUsed.holders, undefined);
  const total = Object.values(weightsUsed).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 100) < 0.5, `weights should sum to 100, got ${total}`);
  assert.equal(scoreAll({ holders: { score: null, status: 'unavailable' } }).score, null);
});

test('priceStats: flat series has zero volatility and drawdown; falling series has a drawdown', () => {
  const flat = priceStats([[0, 100], [1, 100], [2, 100], [3, 100]]);
  assert.equal(flat.volatilityAnnualised, 0);
  assert.equal(flat.maxDrawdownPct, 0);
  assert.equal(flat.return30dPct, 0);
  const falling = priceStats([[0, 100], [1, 80], [2, 90], [3, 70]]);
  assert.equal(falling.return30dPct, -30);
  assert.equal(falling.maxDrawdownPct, -30);
  assert.ok(falling.volatilityAnnualised > 0);
  const empty = priceStats([]);
  assert.equal(empty.volatilityAnnualised, null);
});

test('memo never invents a figure: unavailable pillars are labelled, sources are listed', () => {
  const report = {
    token: { name: 'Test', symbol: 'TST', categories: [], solana_address: null, coingecko_url: null, solscan_url: null },
    market: { price_usd: 1, market_cap_usd: 1000, market_cap_rank: 500, fdv_usd: 2000, volume_24h_usd: 100, circulating_supply: 100, total_supply: 200, change_24h_pct: 1, change_7d_pct: 2, change_30d_pct: 3, ath_usd: 2, ath_change_pct: -50, genesis_date: '2024-01-01', age_days: 700, top_markets: [] },
    price_history_30d: { points: 31, return_30d_pct: 3, volatility_annualised: 0.5, max_drawdown_pct: -10, prices: [] },
    solana: { onchain_price_usd: null, onchain_market_cap_usd: null, onchain_volume_24h_usd: null, dex_liquidity_usd: null, pool_count: 0, top_pools: [], pools_source: null, top10_holder_share_pct: null, holders_source: null, security_flags: null, security_source: null, mint_authority: null, freeze_authority: null, mint_checked: false },
    comparables: [],
    comparable_category: null,
    pillars: {
      liquidity: { score: 50, status: 'scored', detail: 'x' },
      maturity: { score: 50, status: 'scored', detail: 'x' },
      stability: { score: 50, status: 'scored', detail: 'x' },
      holders: { score: null, status: 'unavailable', detail: 'no data' },
      security: { score: 50, status: 'provisional', detail: 'capped' },
    },
    score: 50,
    weights_used: { liquidity: 29.4, maturity: 23.5, stability: 23.5, security: 23.5 },
    verdict: { label: 'Mixed — proceed with checks', advice: 'check first' },
    sources: [{ label: 'Coin detail', endpoint: 'GET /coins/test', fetched_at: '2026-12-10T00:00:00Z', status: 'ok' }],
    generated_at: '2026-12-10T00:00:00Z',
    model_version: 'dd-1',
    api_mode: 'test',
    disclaimer: 'Not investment advice.',
  };
  const memo = buildMemo(report);
  assert.match(memo, /unavailable/);
  assert.match(memo, /GET \/coins\/test/);
  assert.match(memo, /Not investment advice/);
  assert.match(memo, /Data by CoinGecko API/);
});

function runFixture(name) {
  const out = join(root, 'out', `test-${name}`);
  rmSync(out, { recursive: true, force: true });
  const stdout = execFileSync(process.execPath, [cli, '--fixture', name, '--out', out], { encoding: 'utf8', cwd: root });
  assert.match(stdout, /\/100/);
  assert.ok(existsSync(join(out, 'report.json')), 'report.json missing');
  assert.ok(existsSync(join(out, 'memo.md')), 'memo.md missing');
  assert.ok(existsSync(join(out, 'dashboard', 'index.html')), 'dashboard missing');
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  assert.ok(report.score === null || (report.score >= 0 && report.score <= 100));
  assert.ok(report.sources.length >= 3, 'expected several sources');
  assert.match(readFileSync(join(out, 'memo.md'), 'utf8'), /Data by CoinGecko API/);
  return report;
}

test('end to end (fixture): solana scores on real captured data, mint authority renounced', () => {
  const report = runFixture('solana');
  assert.equal(report.token.symbol, 'SOL');
  assert.equal(report.solana.mint_checked, true);
  assert.equal(report.solana.mint_authority, null);
  assert.equal(report.pillars.security.status, 'scored');
  assert.ok(report.comparables.length > 0, 'expected comparables');
  assert.ok(report.market.top_markets.length > 0, 'expected top markets');
  assert.equal(report.price_history_30d.points, 31);
  // Regression: a fallback that returns nothing must leave a null, never
  // an undefined (an un-awaited dynamic import once produced undefined
  // here and crashed the memo builder on live runs).
  assert.ok(report.solana.top10_holder_share_pct === null || Number.isFinite(report.solana.top10_holder_share_pct));
  assert.ok(report.solana.holders_source === null || typeof report.solana.holders_source === 'string');
  assert.ok(report.solana.pools_source === null || typeof report.solana.pools_source === 'string');
  assert.ok(typeof report.solana.mint_checked === 'boolean');
});

test('end to end (fixture): bonk resolves by ticker, has a Solana mint and pools', () => {
  const report = runFixture('bonk');
  assert.equal(report.token.symbol, 'BONK');
  assert.ok(report.token.solana_address, 'expected a Solana mint address');
  assert.ok(report.solana.pool_count > 0, 'expected GeckoTerminal pools');
  assert.equal(report.solana.pools_source, 'GeckoTerminal pools (CoinGecko onchain data)');
  assert.equal(report.solana.mint_checked, true);
});

test('keyed CoinGecko shapes (verified live 11 Dec 2026): string percentages and yes/no flags', () => {
  // /top_holders: holders nested at data.attributes.holders, percentage as a string.
  const holders = { data: { attributes: { holders: Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, percentage: String(10 - i) })) } } };
  assert.equal(parseTop10Share(holders), 55);
  // /info: mint/freeze authority are "yes"/"no" strings, honeypot may be "unknown".
  assert.deepEqual(parseSecurityFlags({ data: { attributes: { mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'unknown' } } }), []);
  const flagged = parseSecurityFlags({ data: { attributes: { mint_authority: 'yes', freeze_authority: 'no', is_honeypot: 'no' } } });
  assert.equal(flagged.length, 1);
  assert.match(flagged[0].name, /mint authority/);
  assert.equal(parseSecurityFlags({ data: { attributes: {} } }), null);
});

test('parsePools: ranks by traded volume and excludes spoof-scale reserves', () => {
  const res = { data: [
    { attributes: { name: 'FAKE / SOL', reserve_in_usd: '1800000000', volume_usd: { h24: '2500000' } }, relationships: { dex: { data: { id: 'raydium-clmm' } } } },
    { attributes: { name: 'SOL / USDC', reserve_in_usd: '14000000', volume_usd: { h24: '62000000' } }, relationships: { dex: { data: { id: 'orca' } } } },
    { attributes: { name: 'SOL / USDC', reserve_in_usd: '4500000', volume_usd: { h24: '13000000' } }, relationships: { dex: { data: { id: 'raydium-clmm' } } } },
  ] };
  const out = parsePools(res);
  assert.equal(out.excludedPoolCount, 1);
  assert.equal(out.poolCount, 2);
  assert.equal(out.dexLiquidityUsd, 18500000);
  assert.equal(out.topPools[0].dex, 'orca');
});
