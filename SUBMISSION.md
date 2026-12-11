# Submission checklist — Long Tail (Superteam + CoinGecko), AI Agents track

Submission closes **15 Dec 2026 23:59 UTC**, results 22 Dec. Submit on
[Superteam Earn](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)
from the logged-in account. Do not submit from any other account.

## What this repo already contains (all required README items)

- [x] Working product, CoinGecko API as the core data source + meaningful Solana use
- [x] README with setup steps, `.env.example` (no real keys), "How CoinGecko API is used", "How Solana is used"
- [x] 3 screenshots in `screenshots/` (SOL report, BONK report, watchlist board)
- [x] CoinGecko attribution ("Data by CoinGecko API") in the README, the dashboard and every memo
- [x] Built during the hackathon (new project, from 1 Dec 2026); see README "What was built during the hackathon"

## Still to do before submitting

1. **Public GitHub repo.** Create a public repo under your own GitHub account and push this directory. Before pushing, check no key is in the tree: `grep -r "COINGECKO_API_KEY=" --include="*" . | grep -v ".env.example"` must print nothing, and there must be no `.env` file.
2. **Demo video (up to 3 minutes).** Record the flow below, upload to YouTube / Loom / X with link access, and use its URL in the submission. Suggested script (about 2:30):
   - 0:00–0:20 — the problem: a token's ticker tells you nothing; show `node src/cli.mjs bonk`.
   - 0:20–1:00 — the memo: score, the five pillars, one figure traced to its source.
   - 1:00–1:40 — the dashboard: price chart, Solana onchain record, comparables.
   - 1:40–2:10 — the agent working alone: `node src/cli.mjs --watchlist watchlist.json`, ranked board.
   - 2:10–2:30 — where the data comes from (CoinGecko API endpoints) and what it cannot do (with the Analyst key every pillar scores from CoinGecko; without it, labelled fallbacks; nothing is invented).
3. **API key (optional but recommended).** Claim the free Analyst key by **12 Dec 23:59 UTC** via the access form on the listing page, put it in `.env` as `COINGECKO_API_KEY=...`, re-run `npm run demo` / a live check, and confirm the holders pillar scores. Without it the agent still works — the holders pillar is marked unavailable rather than guessed — but with it every pillar is scored from CoinGecko directly.
4. **Submit.** Fill the Superteam Earn submission form in the logged-in browser: repo URL, demo video URL, and the project description from the README. Confirm the exact fields on the form itself; do not paste credentials anywhere.

## Quick verification (judge's path)

```bash
node --version        # 20+
npm test              # 13 tests, offline
npm run demo          # SOL + BONK memos from captured data, offline
node src/cli.mjs solana --out out/solana   # live, no key needed
npm start             # web UI at http://localhost:8787
```
