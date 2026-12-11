// The agent itself: resolve a ticker or a Solana address, gather every
// figure from CoinGecko, score the five pillars and build the report the
// memo and the dashboard render. No figure is invented: a pillar whose
// endpoint is unavailable is marked unavailable in the report, and the
// score is computed from the pillars that are available.
//
// The `client` argument is a CoinGecko instance; `fixture` (used by
// `npm run demo` and the tests) is a plain object of captured raw API
// responses with the same method names, so a run can be reproduced
// offline without touching the network.

import { CoinGecko } from './coingecko.mjs';
import {
  MODEL_VERSION,
  fmtUsd,
  holdersPillar,
  liquidityPillar,
  maturityPillar,
  scoreAll,
  securityPillar,
  stabilityPillar,
} from './score.mjs';

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY_MS = 86_400_000;

function isSolanaAddress(q) {
  return SOLANA_ADDRESS.test(q);
}

/**
 * Pick the coin a free-text query means from a CoinGecko /search result.
 * Precedence: exact name, exact id, exact symbol (best market-cap rank),
 * then the search engine's first result. Pure, so it is unit-tested.
 */
export function resolveSearchPick(query, coins) {
  const q = query.toLowerCase();
  const byRank = (list) => [...list].sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9))[0];
  const nameMatch = byRank(coins.filter((c) => c.name?.toLowerCase() === q));
  if (nameMatch) return nameMatch;
  const idMatch = coins.find((c) => c.id?.toLowerCase() === q);
  if (idMatch) return idMatch;
  const symbolMatch = byRank(coins.filter((c) => c.symbol?.toLowerCase() === q));
  if (symbolMatch) return symbolMatch;
  return coins[0];
}

function ageDays(fromIso, now = Date.now()) {
  if (!fromIso) return null;
  const t = Date.parse(fromIso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / DAY_MS));
}

/** 30-day stats from [[timestamp, price], ...]: return, vol, drawdown. */
export function priceStats(prices) {
  if (!Array.isArray(prices) || prices.length < 2) return { return30dPct: null, volatilityAnnualised: null, maxDrawdownPct: null };
  const values = prices.map((p) => p[1]).filter((v) => typeof v === 'number' && v > 0);
  if (values.length < 2) return { return30dPct: null, volatilityAnnualised: null, maxDrawdownPct: null };
  const return30dPct = ((values[values.length - 1] / values[0]) - 1) * 100;
  const logReturns = [];
  for (let i = 1; i < values.length; i++) logReturns.push(Math.log(values[i] / values[i - 1]));
  const mean = logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
  const variance = logReturns.reduce((a, r) => a + (r - mean) ** 2, 0) / logReturns.length;
  const volatilityAnnualised = Math.sqrt(variance) * Math.sqrt(365);
  let peak = values[0];
  let maxDrawdownPct = 0;
  for (const v of values) {
    if (v > peak) peak = v;
    maxDrawdownPct = Math.min(maxDrawdownPct, ((v / peak) - 1) * 100);
  }
  const round4 = (n) => Math.round(n * 1e4) / 1e4;
  return { return30dPct: round4(return30dPct), volatilityAnnualised: round4(volatilityAnnualised), maxDrawdownPct: round4(maxDrawdownPct) };
}

/** Best-effort top-10 holder share from a holders response of unknown shape.
 *  The live CoinGecko /top_holders response (verified 11 Dec 2026) nests
 *  the list at data.attributes.holders and sends each `percentage` as a
 *  numeric string ("10.6207"), so shares are coerced with Number(). */
export function parseTop10Share(holdersRes) {
  if (!holdersRes) return null;
  const candidates = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object') {
          const attrs = item.attributes ?? item;
          const raw = attrs.percentage ?? attrs.share ?? attrs.percent ?? attrs.holding_percentage;
          const share = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN;
          if (Number.isFinite(share)) candidates.push(share);
        }
      }
      return;
    }
    if (node && typeof node === 'object') {
      for (const v of Object.values(node)) walk(v);
    }
  };
  walk(holdersRes?.data ?? holdersRes);
  if (candidates.length >= 10) {
    const top10 = candidates.sort((a, b) => b - a).slice(0, 10);
    const sum = top10.reduce((a, b) => a + b, 0);
    // Shares are percentages when they sum to something sane; fractions when tiny.
    return sum <= 1.5 ? sum * 100 : sum;
  }
  return null;
}

/** Best-effort security flags from an onchain token-info response.
 *  The live CoinGecko /info response (verified 11 Dec 2026) reports
 *  mint_authority / freeze_authority as "yes" / "no" strings and
 *  is_honeypot as "yes" / "no" / "unknown", so all three spellings
 *  (boolean, yes/no, unknown) are handled. "unknown" is recognised
 *  but never treated as a flag. */
export function parseSecurityFlags(infoRes) {
  if (!infoRes) return null;
  const attrs = infoRes?.data?.attributes ?? infoRes?.attributes ?? {};
  const asBool = (v) => {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') {
      const s = v.toLowerCase();
      if (s === 'yes' || s === 'true') return true;
      if (s === 'no' || s === 'false') return false;
      if (s === 'unknown') return 'unknown';
    }
    return null;
  };
  const flags = [];
  const checks = [
    ['honeypot', attrs.honeypot ?? attrs.is_honeypot],
    ['mint authority live', attrs.mint_authority ?? attrs.mint_authority_enabled],
    ['freeze authority live', attrs.freeze_authority ?? attrs.freeze_authority_enabled],
    ['mutable metadata', attrs.mutable_metadata],
    ['proxy contract', attrs.proxy ?? attrs.is_proxy],
  ];
  let recognised = 0;
  for (const [name, raw] of checks) {
    const value = asBool(raw);
    if (value !== null) {
      recognised++;
      if (value === true) flags.push({ name, severity: name === 'honeypot' ? 'high' : 'medium' });
    }
  }
  if (recognised === 0) return null;
  return flags;
}

/** DEX pools from a CoinGecko pools response.
 *  Pools are ranked by 24h traded volume, not by reported reserves:
 *  verified live on 11 Dec 2026, the wrapped-SOL pool list contains
 *  days-old pools claiming $0.9-1.8B of reserves on a few million
 *  dollars of daily volume and under ten traders, while the pools
 *  that actually trade (SOL/USDC on Orca, Raydium, Meteora) hold
 *  reserves within a few times their daily volume. A pool whose
 *  reported reserves exceed 50x its 24h volume is therefore left
 *  out of the reserve total and counted in excludedPoolCount, so
 *  the memo can say so instead of repeating a spoofable figure.
 *  The liquidity pillar never scores on reserves either way. */
export function parsePools(poolsRes) {
  if (!poolsRes) return { dexLiquidityUsd: null, poolCount: 0, excludedPoolCount: 0, topPools: [] };
  const pools = Array.isArray(poolsRes.data) ? poolsRes.data : [];
  const rows = pools.map((p) => {
    const a = p.attributes ?? {};
    const reserve = Number(a.reserve_in_usd ?? a.reserve_usd ?? 0);
    const volume = Number(a.volume_usd?.h24 ?? NaN);
    return {
      name: a.name ?? p.id ?? 'unknown pool',
      dex: p.relationships?.dex?.data?.id ?? a.dex ?? a.dex_name ?? null,
      reserveUsd: Number.isFinite(reserve) ? reserve : 0,
      volume24hUsd: Number.isFinite(volume) ? volume : null,
      createdAt: a.pool_created_at ?? null,
    };
  });
  const plausible = rows.filter((r) => r.volume24hUsd === null || r.volume24hUsd <= 0 || r.reserveUsd <= 50 * r.volume24hUsd);
  const ranked = [...plausible].sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) || b.reserveUsd - a.reserveUsd);
  return {
    dexLiquidityUsd: plausible.reduce((sum, r) => sum + r.reserveUsd, 0) || null,
    poolCount: plausible.length,
    excludedPoolCount: rows.length - plausible.length,
    topPools: ranked.slice(0, 5),
  };
}

export async function runDiligence(query, { client = null, fixture = null } = {}) {
  const startedAt = new Date().toISOString();
  const api = fixture ?? client ?? new CoinGecko();
  const sources = [];
  const note = (label, endpoint, status) => sources.push({ label, endpoint, fetched_at: new Date().toISOString(), status });

  const inputType = isSolanaAddress(query) ? 'solana_address' : 'ticker';
  let coin = null;
  let solanaAddress = inputType === 'solana_address' ? query : null;
  let onchain = null;
  let gtToken = null;

  if (inputType === 'solana_address') {
    onchain = await api.onchainToken('solana', query);
    note('Solana onchain token', `GET /onchain/networks/solana/tokens/${query}`, onchain ? 'ok' : 'not found');
    const geckoId = onchain?.data?.attributes?.coingecko_coin_id;
    if (geckoId) {
      coin = await api.coin(geckoId);
      note('Coin detail', `GET /coins/${geckoId}`, 'ok');
    }
    // The onchain endpoint is key-gated and flaky without a key: if it
    // says nothing, resolve through GeckoTerminal (public, no key) and,
    // as a last resort, check the mint exists at all on Solana RPC.
    if (!coin) {
      gtToken = typeof api.getGtToken === 'function'
        ? await api.getGtToken(query)
        : await (await import('./geckoterminal.mjs')).getToken(query);
      if (gtToken) {
        note('Solana token (fallback)', `GET api.geckoterminal.com/api/v2/networks/solana/tokens/${query}`, 'ok');
        if (gtToken.coingecko_coin_id) {
          coin = await api.coin(gtToken.coingecko_coin_id);
          note('Coin detail', `GET /coins/${gtToken.coingecko_coin_id}`, 'ok');
        }
      }
    }
    if (!onchain && !coin && !gtToken) {
      const mintCheck = typeof api.getMintInfo === 'function'
        ? await api.getMintInfo(query)
        : await (await import('./solana.mjs')).getMintInfo(query);
      if (!mintCheck) throw new Error(`No Solana token found for address ${query} (CoinGecko onchain lookup, GeckoTerminal and Solana RPC all returned nothing).`);
    }
  } else {
    // Tickers are names, symbols or ids, and CoinGecko search can return
    // lookalikes first: a meme coin is literally symbolled "SOLANA", and
    // the "jupiter" id belongs to a rank-4889 project while the token
    // people mean is Jupiter Exchange. So rank candidates instead of
    // taking the first hit: exact name, then exact id, then exact symbol
    // (best market-cap rank), then the search engine's first result.
    const search = await api.search(query);
    note('Search', `GET /search?query=${query}`, 'ok');
    const picked = resolveSearchPick(query, search?.coins ?? []);
    if (picked) {
      coin = await api.coin(picked.id);
      note('Coin detail', `GET /coins/${picked.id}`, 'ok');
    } else {
      try {
        coin = await api.coin(query.toLowerCase());
        note('Coin detail', `GET /coins/${query.toLowerCase()}`, 'ok');
      } catch {
        throw new Error(`No token found for "${query}" (CoinGecko search returned no coins).`);
      }
    }
    solanaAddress = coin?.platforms?.solana || null;
    if (!solanaAddress && coin?.id === 'solana') {
      // SOL itself has no platforms entry; its Solana representation is wrapped SOL.
      solanaAddress = 'So11111111111111111111111111111111111111112';
    }
    if (solanaAddress) {
      onchain = await api.onchainToken('solana', solanaAddress);
      note('Solana onchain token', `GET /onchain/networks/solana/tokens/${solanaAddress}`, onchain ? 'ok' : 'not found');
    }
  }

  const md = coin?.market_data ?? null;
  const oc = onchain?.data?.attributes ?? gtToken ?? null;

  const chart = coin ? await api.marketChart(coin.id, 30) : null;
  if (coin) note('30-day price history', `GET /coins/${coin.id}/market_chart?vs_currency=usd&days=30`, chart ? 'ok' : 'unavailable');
  const stats = priceStats(chart?.prices);

  // DEX pools: CoinGecko first, GeckoTerminal (CoinGecko's onchain data)
  // as a no-key fallback. The figure is shown for context; the liquidity
  // pillar itself scores on CoinGecko 24h volume, never on pool reserves.
  let poolInfo = { dexLiquidityUsd: null, poolCount: 0, excludedPoolCount: 0, topPools: [] };
  let poolsSource = null;
  if (solanaAddress) {
    const cgPools = await api.onchainPools('solana', solanaAddress);
    if (cgPools) {
      poolInfo = parsePools(cgPools);
      poolsSource = 'CoinGecko onchain pools';
      note('Solana DEX pools', `GET /onchain/networks/solana/tokens/${solanaAddress}/pools`, 'ok');
    } else {
      note('Solana DEX pools', `GET /onchain/networks/solana/tokens/${solanaAddress}/pools`, 'unavailable without an API key');
      const gtPools = typeof api.getTokenPools === 'function'
        ? await api.getTokenPools(solanaAddress)
        : await (await import('./geckoterminal.mjs')).getTokenPools(solanaAddress);
      if (gtPools && gtPools.length) {
        poolInfo = {
          dexLiquidityUsd: gtPools.reduce((sum, p) => sum + p.reserveUsd, 0) || null,
          poolCount: gtPools.length,
          excludedPoolCount: 0,
          topPools: gtPools.slice(0, 5).map((p) => ({ name: p.name, reserveUsd: p.reserveUsd, createdAt: p.createdAt })),
        };
        poolsSource = 'GeckoTerminal pools (CoinGecko onchain data)';
        note('Solana DEX pools (fallback)', `GET api.geckoterminal.com/api/v2/networks/solana/tokens/${solanaAddress}/pools`, 'ok');
      } else {
        note('Solana DEX pools (fallback)', 'GeckoTerminal pools', 'unavailable');
      }
    }
  }

  // Mint account (Solana RPC): needed by the holders and security fallbacks.
  let mintInfo = null;
  if (solanaAddress) {
    mintInfo = typeof api.getMintInfo === 'function'
      ? await api.getMintInfo(solanaAddress)
      : await (await import('./solana.mjs')).getMintInfo(solanaAddress);
    if (mintInfo) note('Mint account', 'Solana RPC getAccountInfo (jsonParsed)', 'ok');
  }

  // Holder concentration: CoinGecko holders first, Solana RPC largest
  // accounts as a no-key fallback (with the exchange/pool-wallet caveat).
  let top10SharePct = null;
  let holdersSource = null;
  if (solanaAddress) {
    const holdersRes = await api.onchainHolders('solana', solanaAddress);
    if (holdersRes) {
      top10SharePct = parseTop10Share(holdersRes);
      if (top10SharePct !== null) holdersSource = 'CoinGecko onchain holders';
      note('Top holders', `GET /onchain/networks/solana/tokens/${solanaAddress}/top_holders`, top10SharePct !== null ? 'ok' : 'returned a shape this build does not parse');
    } else {
      note('Top holders', `GET /onchain/networks/solana/tokens/${solanaAddress}/top_holders`, 'unavailable without an API key');
      const rpc = typeof api.getTop10Share === 'function'
        ? await api.getTop10Share(solanaAddress, mintInfo)
        : await (await import('./solana.mjs')).getTop10Share(solanaAddress, mintInfo);
      if (rpc) {
        top10SharePct = rpc.top10SharePct;
        holdersSource = rpc.source;
        note('Top holders (fallback)', 'Solana RPC getTokenLargestAccounts', 'ok');
      } else {
        note('Top holders (fallback)', 'Solana RPC getTokenLargestAccounts', 'unavailable (rate-limited)');
      }
    }
  }

  // Security flags: CoinGecko token info first, Solana RPC mint/freeze
  // authority as a no-key fallback.
  let securityFlags = null;
  let securitySource = null;
  if (solanaAddress) {
    const infoRes = await api.onchainTokenInfo('solana', solanaAddress);
    if (infoRes) {
      securityFlags = parseSecurityFlags(infoRes);
      if (securityFlags) {
        securitySource = 'CoinGecko onchain token info';
        note('Onchain token info', `GET /onchain/networks/solana/tokens/${solanaAddress}/info`, 'ok');
      }
    }
    if (!securityFlags && mintInfo) {
      securityFlags = [];
      if (mintInfo.mintAuthority) securityFlags.push({ name: 'mint authority live (supply can be inflated)', severity: 'high' });
      if (mintInfo.freezeAuthority) securityFlags.push({ name: 'freeze authority live (accounts can be frozen)', severity: 'medium' });
      securitySource = 'Solana RPC mint account (getAccountInfo)';
      note('Mint authority (fallback)', 'Solana RPC getAccountInfo (jsonParsed)', 'ok');
    }
    if (!securityFlags) note('Onchain token info', `GET /onchain/networks/solana/tokens/${solanaAddress}/info`, 'unavailable');
  }

  // Where it trades: top pairs by 24h volume (CoinGecko tickers, no key).
  let topMarkets = [];
  if (coin && typeof api.tickers === 'function') {
    const tick = await api.tickers(coin.id, 5).catch(() => null);
    if (tick?.tickers) {
      note('Top trading pairs', `GET /coins/${coin.id}/tickers?order=volume_desc`, 'ok');
      topMarkets = tick.tickers.slice(0, 5).map((t) => ({
        market: t.market?.name ?? 'unknown',
        pair: `${t.base}/${t.target}`,
        price_usd: t.converted_last?.usd ?? t.last ?? null,
        volume_24h_usd: t.converted_volume?.usd ?? t.volume ?? null,
      }));
    }
  }

  // Comparables: same category, by market cap, excluding this token.
  // Skip *-Ecosystem and Stablecoins categories: they group tokens by
  // chain or peg, not by what the token is, so "Solana Ecosystem" would
  // compare SOL with USDT. Prefer the first category that describes the
  // token itself (e.g. Smart Contract Platform for SOL, Meme for BONK).
  let comparables = [];
  const firstCategory = coin?.categories?.find((c) => !/ecosystem$/i.test(c) && c.toLowerCase() !== 'stablecoins') ?? coin?.categories?.[0] ?? null;
  if (coin && firstCategory) {
    const categories = await api.categoriesList().catch(() => null);
    note('Category list', 'GET /coins/categories/list', categories ? 'ok' : 'unavailable');
    const match = categories?.find((c) => c.name === firstCategory);
    if (match) {
      const markets = await api.marketsByCategory(match.category_id, 6).catch(() => null);
      note('Category comparables', `GET /coins/markets?category=${match.category_id}`, markets ? 'ok' : 'unavailable');
      comparables = (markets ?? [])
        .filter((m) => m.id !== coin.id)
        .slice(0, 5)
        .map((m) => ({ id: m.id, symbol: m.symbol, name: m.name, market_cap_usd: m.market_cap, volume_24h_usd: m.total_volume, change_24h_pct: m.price_change_percentage_24h }));
    }
  }

  const marketCapUsd = md?.market_cap?.usd ?? (oc?.market_cap_usd ? Number(oc.market_cap_usd) : null);
  const volume24hUsd = md?.total_volume?.usd ?? (oc?.volume_usd?.h24 ? Number(oc.volume_usd.h24) : null);
  const priceUsd = md?.current_price?.usd ?? (oc?.price_usd ? Number(oc.price_usd) : null);
  const genesisDate = coin?.genesis_date ?? null;
  const ageDays = genesisDate ? ageDays(genesisDate) : null;

  // Defence in depth: a fallback that returns nothing must leave a null,
  // never an undefined, so the memo and dashboard can never crash on it.
  if (typeof top10SharePct !== 'number' || !Number.isFinite(top10SharePct)) top10SharePct = null;
  if (typeof holdersSource !== 'string') holdersSource = null;
  if (typeof securitySource !== 'string') securitySource = null;
  if (typeof poolsSource !== 'string') poolsSource = null;

  const listingChecks = [
    Boolean(coin),
    Boolean(md),
    Boolean(onchain || gtToken || !solanaAddress),
  ];
  const listingChecksPassed = listingChecks.filter(Boolean).length;

  const pillars = {
    liquidity: liquidityPillar({ volume24hUsd, marketCapUsd, dexVolume24hUsd: oc?.volume_usd?.h24 ? Number(oc.volume_usd.h24) : null }),
    maturity: maturityPillar({ marketCapRank: md?.market_cap_rank ?? null, ageDays }),
    stability: stabilityPillar({ volatilityAnnualised: stats.volatilityAnnualised, maxDrawdownPct: stats.maxDrawdownPct }),
    holders: holdersPillar({ top10SharePct, source: holdersSource }),
    security: securityPillar({ flags: securityFlags, listingChecksPassed, listingChecksTotal: listingChecks.length, source: securitySource }),
  };
  const { score, weightsUsed, verdict } = scoreAll(pillars);

  const report = {
    agent: 'long-tail-due-diligence-agent',
    model_version: MODEL_VERSION,
    generated_at: startedAt,
    query,
    input_type: inputType,
    api_mode: api.mode?.label ?? 'CoinGecko public API (fixture)',
    token: {
      id: coin?.id ?? oc?.coingecko_coin_id ?? null,
      name: coin?.name ?? oc?.name ?? query,
      symbol: (coin?.symbol ?? oc?.symbol ?? '').toUpperCase(),
      image: coin?.image?.large ?? oc?.image_url ?? null,
      homepage: coin?.links?.homepage?.find(Boolean) ?? null,
      categories: coin?.categories ?? [],
      solana_address: solanaAddress,
      coingecko_url: coin ? `https://www.coingecko.com/en/coins/${coin.id}` : null,
      solscan_url: solanaAddress ? `https://solscan.io/token/${solanaAddress}` : null,
    },
    market: {
      price_usd: priceUsd,
      market_cap_usd: marketCapUsd,
      market_cap_rank: md?.market_cap_rank ?? null,
      fdv_usd: md?.fully_diluted_valuation?.usd ?? (oc?.fdv_usd ? Number(oc.fdv_usd) : null),
      volume_24h_usd: volume24hUsd,
      circulating_supply: md?.circulating_supply ?? null,
      total_supply: md?.total_supply ?? (oc?.normalized_total_supply ? Number(oc.normalized_total_supply) : null),
      change_24h_pct: md?.price_change_percentage_24h ?? null,
      change_7d_pct: md?.price_change_percentage_7d ?? null,
      change_30d_pct: md?.price_change_percentage_30d ?? stats.return30dPct,
      ath_usd: md?.ath?.usd ?? null,
      ath_change_pct: md?.ath_change_percentage?.usd ?? null,
      genesis_date: genesisDate,
      age_days: ageDays,
      top_markets: topMarkets,
    },
    price_history_30d: {
      points: chart?.prices?.length ?? 0,
      return_30d_pct: stats.return30dPct,
      volatility_annualised: stats.volatilityAnnualised,
      max_drawdown_pct: stats.maxDrawdownPct,
      prices: chart?.prices ?? [],
    },
    solana: {
      onchain_price_usd: oc?.price_usd ? Number(oc.price_usd) : null,
      onchain_market_cap_usd: oc?.market_cap_usd ? Number(oc.market_cap_usd) : null,
      onchain_volume_24h_usd: oc?.volume_usd?.h24 ? Number(oc.volume_usd.h24) : null,
      dex_liquidity_usd: poolInfo.dexLiquidityUsd,
      pool_count: poolInfo.poolCount,
      pools_excluded: poolInfo.excludedPoolCount ?? 0,
      top_pools: poolInfo.topPools,
      pools_source: poolsSource,
      top10_holder_share_pct: top10SharePct,
      holders_source: holdersSource,
      security_flags: securityFlags,
      security_source: securitySource,
      mint_authority: mintInfo?.mintAuthority ?? null,
      freeze_authority: mintInfo?.freezeAuthority ?? null,
      mint_checked: Boolean(mintInfo),
      mint_decimals: mintInfo?.decimals ?? null,
    },
    comparables,
    comparable_category: firstCategory,
    pillars,
    score,
    weights_used: weightsUsed,
    verdict,
    sources,
    data_attribution: 'Data by CoinGecko API',
    disclaimer: 'Not investment advice. This memo scores the token on the CoinGecko data available at run time; it does not verify the team, the contract code or the use case.',
  };
  return report;
}

export { fmtUsd };
