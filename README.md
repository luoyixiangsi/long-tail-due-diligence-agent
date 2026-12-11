# Token Due-Diligence Agent

**Long Tail hackathon (Superteam + CoinGecko) — AI Agents track.**

Give it a ticker or a Solana token address. It gathers CoinGecko price history, liquidity, holder concentration, security flags and same-category comparables, then writes a short memo in which every figure links to the data behind it. No figure is invented: a pillar whose data source is unavailable is marked unavailable in the memo, its weight redistributed over the pillars that could be scored, and the memo says so.

![SOL report](screenshots/1-solana-report.png)
![BONK report](screenshots/2-bonk-report.png)
![Watchlist board](screenshots/3-watchlist-board.png)

## Demo

[Watch the 2-minute demo](demo/long-tail-demo.mp4) — a captioned walkthrough using live CoinGecko Analyst-key data: a BONK memo, the dashboard, the ranked watchlist board, and the endpoint behind every figure.

## Quickstart

```bash
node --version   # Node 20+ required, no dependencies to install
node src/cli.mjs solana --out out/solana
node src/cli.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out out/bonk
```

Each run writes `report.json` (all figures, machine-readable), `memo.md` (the sourced memo) and `dashboard/` (a static page rendering the report). Open `out/solana/dashboard/index.html` to read it.

```bash
npm test          # unit + fixture end-to-end tests, offline
npm run demo      # same runs against captured CoinGecko responses, offline
npm start         # web UI at http://localhost:8787 — type a ticker, get a memo
```

Batch mode (the agent working on its own over a watchlist):

```bash
node src/cli.mjs --watchlist watchlist.json --out out/board
```

`watchlist.json` is a JSON array of tickers or Solana addresses, e.g. `["solana", "bonk", "jupiter"]`. It writes one memo per token plus `board.json` (ranked by score) and a board dashboard.

## Setup

1. Clone the repo and check Node: `node --version` (20 or newer).
2. No `npm install` needed — zero dependencies, Node standard library only.
3. Optional: claim the complimentary CoinGecko Analyst API key for this hackathon (access form on the [Superteam listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/), by 12 Dec 2026 23:59 UTC), then:

```bash
cp .env.example .env   # then put the key in .env as COINGECKO_API_KEY=...
```

Without a key the agent runs on the public CoinGecko API and still scores every pillar: the CoinGecko pools/holders endpoints are key-gated, so it falls back to GeckoTerminal pools and Solana RPC (mint authority, largest accounts) for those two pillars, and says so in the memo. With a key, the CoinGecko endpoints are used directly and the fallbacks are skipped — verified live on 11 Dec 2026 with the hackathon Analyst key: pools, top holders and token-info security flags all return from CoinGecko, and every pillar scores for both SOL and BONK.

Never commit `.env` or a real key. `.env.example` is the only key-shaped file in the repo, and it holds no real key.

## How CoinGecko API is used

CoinGecko API is the core data source. Every figure in the memo names the endpoint it came from (see the Sources section of any memo).

| What the agent needs | Endpoint | Used for |
| --- | --- | --- |
| Resolve a ticker to a coin | `GET /search?query=` | Ticker → CoinGecko id (exact symbol match preferred) |
| Price, market cap, volume, supply, categories, genesis date, Solana mint address | `GET /coins/{id}` | Market section, liquidity and maturity pillars, comparables category, Solana mint |
| 30-day daily prices | `GET /coins/{id}/market_chart?vs_currency=usd&days=30` | 30-day return, annualised volatility, maximum drawdown (stability pillar) |
| Where it trades | `GET /coins/{id}/tickers?order=volume_desc` | Top trading pairs by 24h volume |
| Category list | `GET /coins/categories/list` | Turn a category name into a markets slug |
| Same-category peers | `GET /coins/markets?category=&order=market_cap_desc` | Comparables table (ecosystem/stablecoin categories skipped — they group by chain or peg, not by what the token is) |
| Solana onchain token | `GET /onchain/networks/solana/tokens/{address}` | Onchain price, market cap, 24h DEX volume |
| Solana DEX pools | `GET /onchain/networks/solana/tokens/{address}/pools` | Top pools and reserves (needs an API key; GeckoTerminal fallback otherwise) |
| Top holders | `GET /onchain/networks/solana/tokens/{address}/top_holders` | Top-10 holder share (needs an API key; Solana RPC fallback otherwise) |
| Token info / security | `GET /onchain/networks/solana/tokens/{address}/info` | Security flags (needs an API key; Solana RPC mint-authority check otherwise) |

Data by CoinGecko API. Where a figure comes from a fallback source, the memo says so (GeckoTerminal is CoinGecko's onchain data; Solana RPC is the chain itself).

## How Solana is used

- **Input:** the agent accepts a Solana token (mint) address directly, not just a ticker. It resolves the mint through CoinGecko's onchain lookup on network `solana`.
- **Onchain record:** for every token with a Solana mint, the memo shows the mint address (linked to Solscan), onchain price/market cap/24h DEX volume, top DEX pools and their reserves.
- **Holder concentration:** top-10 share of supply, from CoinGecko holders or, without a key, from Solana RPC `getTokenLargestAccounts`. The memo states the caveat: largest onchain accounts include exchange and DEX-pool wallets, so the share is an upper bound on concentration.
- **Security flags:** mint authority and freeze authority, read from the mint account with Solana RPC `getAccountInfo` (jsonParsed). A live mint authority can inflate supply; a live freeze authority can freeze holders' accounts. Both renounced is the strongest simple security signal a Solana token can show.
- **Solana ecosystem context:** comparables prefer the token's own category, and the Solana mint is part of every report.

## The score — model `dd-1`

Five pillars, each 0–100, weighted into one 0–100 score. The model is fully stated in `src/score.mjs`; no token is special-cased.

| Pillar | Weight | What it measures |
| --- | --- | --- |
| Liquidity | 25 | 24h volume as a share of market cap, plus absolute 24h volume |
| Maturity | 20 | Market-cap rank and age since genesis |
| Stability | 20 | 30-day annualised volatility and maximum drawdown |
| Holder concentration | 15 | Top-10 holders' share of supply (lower is better) |
| Security flags | 20 | Mint/freeze authority and other flags (or a capped provisional 50 when no flag source is available) |

Verdicts: 75+ Worth a closer look · 50–74 Mixed — proceed with checks · 25–49 High risk · under 25 Avoid on this data. A pillar that cannot be scored is excluded and its weight redistributed; the memo lists the weights actually used.

**Limitations, stated plainly:** a score is only as good as the data behind it. The memo is not investment advice and does not verify the team, the contract code or the use case. Holder data from RPC is an upper bound (see above). Pool reserves are whole-pool figures, both sides, so they overstate one token's own liquidity — the liquidity pillar scores on CoinGecko 24h volume, never on pool reserves. Pools are ranked by 24h traded volume, and a pool reporting reserves over 50x its daily volume (a pattern spoofed or dormant pools show — the wrapped-SOL list contains days-old pools claiming billions on under ten traders) is left out of the reserve total, with the memo saying how many were excluded.

## What was built during the hackathon

This is a new project, built from 1 Dec 2026 for this hackathon. It reuses the scoring-and-dashboard approach of an earlier make.fun Token Radar entry (transparent weighted model, static dashboard, sourced memo) but every line of this codebase, every endpoint and every figure is new and CoinGecko-grounded; the Token Radar entry itself is not submitted here.

## Project layout

```
src/
  cli.mjs          # CLI: one token, or --watchlist for a ranked board
  serve.mjs        # web UI: POST /api/diligence, serves dashboard/
  diligence.mjs    # the agent: resolve, gather, score, build the report
  coingecko.mjs    # CoinGecko client (public API, or Pro with COINGECKO_API_KEY)
  solana.mjs       # Solana RPC: mint authority, largest accounts
  geckoterminal.mjs# GeckoTerminal pools fallback (no key)
  score.mjs        # the five-pillar model (dd-1)
  memo.mjs         # the sourced markdown memo
dashboard/         # static report viewer (score, chart, pillars, memo, sources)
fixtures/          # captured CoinGecko responses (SOL, BONK) for offline demo/tests
test/              # npm test — unit + fixture end-to-end
screenshots/       # dashboard screenshots for the submission
watchlist.json     # example watchlist for batch mode
```

## Attribution

Data by CoinGecko API, following the [CoinGecko attribution guide](https://brand.coingecko.com/). The dashboard and every memo carry "Data by CoinGecko API". GeckoTerminal figures are labelled as GeckoTerminal; Solana RPC figures are labelled as Solana RPC.

## License

MIT — see [LICENSE](LICENSE).
