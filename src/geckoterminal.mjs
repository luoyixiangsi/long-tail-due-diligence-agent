// GeckoTerminal (CoinGecko's onchain data) public API, no key. Used only
// as a fallback for the DEX-pools figure when the CoinGecko pools endpoint
// is unavailable without an API key: the top pools holding a Solana token
// and their reserves in USD. The listing allows other data sources next
// to CoinGecko; the memo names GeckoTerminal as the source wherever its
// figures appear, so nothing is passed off as CoinGecko API data.

const BASE = 'https://api.geckoterminal.com/api/v2';

/** One token's record (name, symbol, price, market cap, coingecko id). */
export async function getToken(address) {
  const res = await fetch(`${BASE}/networks/solana/tokens/${encodeURIComponent(address)}`, {
    headers: { accept: 'application/json' },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const body = await res.json().catch(() => null);
  return body?.data?.attributes ?? null;
}

export async function getTokenPools(address) {
  const res = await fetch(`${BASE}/networks/solana/tokens/${encodeURIComponent(address)}/pools?page=1`, {
    headers: { accept: 'application/json' },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const body = await res.json().catch(() => null);
  if (!body || !Array.isArray(body.data)) return null;
  return body.data
    .map((p) => {
      const a = p.attributes ?? {};
      const reserve = Number(a.reserve_in_usd ?? 0);
      return {
        name: a.name ?? p.id ?? 'unknown pool',
        address: a.address ?? null,
        reserveUsd: Number.isFinite(reserve) ? reserve : 0,
        createdAt: a.pool_created_at ?? null,
        volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
      };
    })
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
}
