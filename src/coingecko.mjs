// CoinGecko API client, zero dependencies, Node >= 20 (global fetch).
//
// Two modes, both read from the environment:
//   - No key: the public API at https://api.coingecko.com/api/v3. The
//     coin, search, market-chart and markets endpoints work; the onchain
//     pools and holders endpoints answer 401 without a key and are treated
//     as unavailable, never guessed.
//   - COINGECKO_API_KEY set: the Pro API at
//     https://pro-api.coingecko.com/api/v3 with x-cg-pro-api-key. This is
//     the complimentary Analyst key claimed through the hackathon access
//     form (free until 31 Dec 2026). It unlocks pools, holders and the
//     deeper onchain endpoints, so every pillar can be scored.
//   - COINGECKO_DEMO_API_KEY set: public base with x-cg-demo-api-key.
//
// Every call is paced (~350 ms apart) and retried once on 429/5xx, because
// the public tier is rate-limited and a diligence run makes ~6 calls.

const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CoinGeckoError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'CoinGeckoError';
    this.status = status;
  }
}

/** Which API flavour this run uses, for the report's sources section. */
export function apiMode() {
  if (process.env.COINGECKO_API_KEY) return { base: PRO_BASE, key: 'pro', label: 'CoinGecko Pro API (Analyst key)' };
  if (process.env.COINGECKO_DEMO_API_KEY) return { base: PUBLIC_BASE, key: 'demo', label: 'CoinGecko public API (demo key)' };
  return { base: PUBLIC_BASE, key: null, label: 'CoinGecko public API (no key)' };
}

export class CoinGecko {
  constructor() {
    this.mode = apiMode();
    this.lastCall = 0;
  }

  headers() {
    const h = { accept: 'application/json' };
    if (this.mode.key === 'pro') h['x-cg-pro-api-key'] = process.env.COINGECKO_API_KEY;
    if (this.mode.key === 'demo') h['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
    return h;
  }

  /** GET path (with query string) and return the parsed JSON. */
  async get(path) {
    // Pace calls so the public tier's rate limit is not tripped mid-run.
    const wait = 350 - (Date.now() - this.lastCall);
    if (wait > 0) await sleep(wait);
    const url = `${this.mode.base}${path}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      this.lastCall = Date.now();
      let res;
      try {
        res = await fetch(url, { headers: this.headers() });
      } catch (err) {
        throw new CoinGeckoError(`network error calling CoinGecko ${path}: ${err.message}`);
      }
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        const retryAfter = Number(res.headers.get('retry-after') ?? 10) * 1000;
        if (attempt === 0) {
          await sleep(Math.min(retryAfter, 30_000));
          continue;
        }
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new CoinGeckoError(`CoinGecko ${path} failed with HTTP ${res.status}: ${body.slice(0, 200)}`, res.status);
      }
      return res.json();
    }
    throw new CoinGeckoError(`CoinGecko ${path} failed after retry`);
  }

  /** GET path, but return null instead of throwing on 401/404 (key-gated or missing data). */
  async getOptional(path) {
    try {
      return await this.get(path);
    } catch (err) {
      if (err instanceof CoinGeckoError && (err.status === 401 || err.status === 404)) return null;
      throw err;
    }
  }

  ping() {
    return this.get('/ping');
  }

  /** Search coins/categories/exchanges by free text. */
  search(query) {
    return this.get(`/search?query=${encodeURIComponent(query)}`);
  }

  /** Full coin detail: market data, categories, platforms, genesis date. */
  coin(id) {
    return this.get(
      `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`,
    );
  }

  /** Daily OHLC-ish price points for the last `days` days (USD). */
  marketChart(id, days = 30) {
    return this.get(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}&interval=daily`);
  }

  /** Top trading pairs by volume, for "where it trades". */
  tickers(id, perPage = 5) {
    return this.get(`/coins/${encodeURIComponent(id)}/tickers?order=volume_desc&per_page=${perPage}&page=1`);
  }

  /** Category id/name list, used to turn a coin's category name into a markets slug. */
  categoriesList() {
    return this.get('/coins/categories/list');
  }

  /** Top coins in a category by market cap, for comparables. */
  marketsByCategory(categoryId, perPage = 6) {
    return this.get(
      `/coins/markets?vs_currency=usd&category=${encodeURIComponent(categoryId)}&order=market_cap_desc&per_page=${perPage}&page=1&sparkline=false`,
    );
  }

  /** Onchain token record on a network. Observed behaviour without a key
   *  is inconsistent (200 once, 401 at other times), so callers must
   *  treat a null as "unavailable", never as "no such token". */
  onchainToken(network, address) {
    return this.getOptional(`/onchain/networks/${network}/tokens/${encodeURIComponent(address)}`);
  }

  /** A token's top DEX pools (needs an API key; null without one). */
  onchainPools(network, address) {
    return this.getOptional(`/onchain/networks/${network}/tokens/${encodeURIComponent(address)}/pools?page=1`);
  }

  /** A token's top holders (needs an API key; null without one).
   *  Verified live with the Analyst key on 11 Dec 2026: the endpoint is
   *  /top_holders (plain /holders answers 404), and each holder's
   *  `percentage` arrives as a numeric string. */
  onchainHolders(network, address) {
    return this.getOptional(`/onchain/networks/${network}/tokens/${encodeURIComponent(address)}/top_holders`);
  }

  /** Extra onchain token info, including security attributes when available. */
  onchainTokenInfo(network, address) {
    return this.getOptional(`/onchain/networks/${network}/tokens/${encodeURIComponent(address)}/info`);
  }
}
