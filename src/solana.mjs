// Solana JSON-RPC, public endpoint, no key. Used as a second source for
// the two things the CoinGecko public API gates behind an API key:
//
//   - mint / freeze authority, from the mint account (getAccountInfo,
//     jsonParsed): a live mint authority can inflate supply, a live freeze
//     authority can freeze holders' accounts. Both renounced is the
//     strongest simple security signal a Solana token can show.
//   - holder concentration, from getTokenLargestAccounts: the top-10
//     largest accounts' share of supply. Caveat, stated wherever the
//     figure is shown: these are the largest onchain accounts, which
//     include exchange and DEX-pool wallets, so the share is an upper
//     bound on concentration, not a count of human holders.
//
// The public RPC rate-limits getTokenLargestAccounts hard from shared
// egress IPs (HTTP 429). Both calls retry once and then return null;
// the diligence run marks the pillar unavailable instead of guessing.
// With the CoinGecko Analyst key the CoinGecko holders endpoint is tried
// first and the RPC is only a fallback.

const ENDPOINTS = ['https://api.mainnet-beta.solana.com'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SolanaRpcError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SolanaRpcError';
  }
}

async function rpcCall(method, params) {
  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
      } catch (err) {
        lastError = new SolanaRpcError(`Solana RPC ${method} network error: ${err.message}`);
        break;
      }
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        lastError = new SolanaRpcError(`Solana RPC ${method} failed with HTTP ${res.status}`);
        await sleep(1500 * (attempt + 1));
        continue;
      }
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new SolanaRpcError(`Solana RPC ${method} failed with HTTP ${res.status}`);
      if (body.error) throw new SolanaRpcError(`Solana RPC ${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
      return body.result ?? null;
    }
  }
  throw lastError ?? new SolanaRpcError(`Solana RPC ${method} failed`);
}

/** Mint account facts, or null when the address is not a token mint. */
export async function getMintInfo(address) {
  const result = await rpcCall('getAccountInfo', [address, { encoding: 'jsonParsed' }]).catch(() => null);
  const info = result?.value?.data?.parsed?.info;
  if (!info || result?.value?.data?.parsed?.type !== 'mint') return null;
  return {
    decimals: info.decimals,
    supplyRaw: info.supply,
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    isInitialized: info.isInitialized ?? null,
    program: result.value.data.program ?? null,
  };
}

/** Parse a raw token amount (string or number, possibly with a decimal point) into a BigInt, or null. */
function toBigInt(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const s = String(value).split('.')[0];
  if (!/^\d+$/.test(s)) return null;
  try {
    return BigInt(s);
  } catch {
    return null;
  }
}

/**
 * Top-10 share of supply from the largest onchain accounts, or null when
 * the RPC refuses the call. Returns the share plus the raw top-10 list so
 * the memo can name the caveat.
 */
export async function getTop10Share(address, mintInfo) {
  const result = await rpcCall('getTokenLargestAccounts', [address]).catch(() => null);
  const accounts = result?.value;
  if (!Array.isArray(accounts) || accounts.length === 0) return null;
  const decimals = mintInfo?.decimals ?? accounts[0]?.decimals ?? 0;
  const supplyRaw = toBigInt(mintInfo?.supplyRaw);
  if (!supplyRaw || supplyRaw === 0n) return null;
  const top10 = accounts.slice(0, 10).map((a) => ({ address: a.address, amount: a.amount, uiAmount: Number(a.uiAmount ?? 0) }));
  const parsed = top10.map((a) => toBigInt(a.amount)).filter((v) => v !== null);
  if (parsed.length === 0) return null;
  const top10Raw = parsed.reduce((sum, v) => sum + v, 0n);
  const sharePct = (Number((top10Raw * 10000n) / supplyRaw) / 100) * 1;
  return {
    top10SharePct: Math.round(sharePct * 10) / 10,
    top10,
    decimals,
    accountsReturned: accounts.length,
    source: 'Solana RPC getTokenLargestAccounts (largest onchain accounts, including exchange and DEX-pool wallets)',
  };
}
