// CLI: run one due-diligence check and write the report, the memo and a
// dashboard that renders them.
//
//   node src/cli.mjs solana --out out/solana
//   node src/cli.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out out/bonk
//   node src/cli.mjs --fixture solana --out out/demo-solana   (offline, captured data)
//
// Env: COINGECKO_API_KEY (optional, unlocks pools/holders/security).
// An optional .env file in the project root is read if present.

import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoinGecko } from './coingecko.mjs';
import { runDiligence } from './diligence.mjs';
import { buildMemo } from './memo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// Minimal .env reader: KEY=value lines, no quotes handling beyond trimming.
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

function arg(name, fallback = null) {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const fixtureName = arg('fixture');
const outDir = arg('out', 'out/report');
const watchlistFile = arg('watchlist');
const query = fixtureName ? fixtureName : positional[0];

if (!query && !watchlistFile) {
  process.stderr.write('usage: node src/cli.mjs <ticker-or-solana-address> [--out dir] [--fixture name]\n');
  process.stderr.write('       node src/cli.mjs --watchlist watchlist.json [--out out/board]\n');
  process.stderr.write('example: node src/cli.mjs solana --out out/solana\n');
  process.exit(2);
}

// Watchlist mode: run diligence over every token in the list, rank them
// into a board, and write one memo per token plus a board dashboard.
if (watchlistFile) {
  const raw = JSON.parse(readFileSync(watchlistFile, 'utf8'));
  const tokens = Array.isArray(raw) ? raw : raw.tokens;
  if (!Array.isArray(tokens) || tokens.length === 0) {
    process.stderr.write(`watchlist ${watchlistFile} has no tokens (expected an array or {"tokens": [...]})\n`);
    process.exit(2);
  }
  const client = new CoinGecko();
  const board = [];
  const reports = [];
  for (const q of tokens) {
    try {
      const report = await runDiligence(String(q), { client });
      const slug = (report.token.id ?? String(q)).replace(/[^a-z0-9-]/gi, '-').toLowerCase();
      const memo = buildMemo(report);
      const tokenDir = join(outDir, slug);
      mkdirSync(tokenDir, { recursive: true });
      writeFileSync(join(tokenDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
      writeFileSync(join(tokenDir, 'memo.md'), memo);
      board.push({
        slug,
        name: report.token.name,
        symbol: report.token.symbol,
        score: report.score,
        verdict: report.verdict.label,
        price_usd: report.market.price_usd,
        market_cap_usd: report.market.market_cap_usd,
      });
      reports.push({ slug, report, memo });
      process.stdout.write(`${report.token.name} (${report.token.symbol}): ${report.score === null ? 'no score' : `${report.score}/100 — ${report.verdict.label}`}\n`);
    } catch (err) {
      process.stderr.write(`watchlist: "${q}" failed: ${err.message}\n`);
      board.push({ slug: String(q), name: String(q), symbol: '', score: null, verdict: 'Failed', price_usd: null, market_cap_usd: null });
    }
  }
  board.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ generated_at: new Date().toISOString(), board }, null, 2)}\n`);
  const dashDir = join(outDir, 'dashboard');
  mkdirSync(dashDir, { recursive: true });
  for (const name of ['index.html', 'app.js', 'app.css']) {
    copyFileSync(join(root, 'dashboard', name), join(dashDir, name));
  }
  writeFileSync(join(dashDir, 'data.js'), `window.DILIGENCE=${JSON.stringify({ generated_at: new Date().toISOString(), board, reports })};\n`);
  process.stdout.write(`board: ${outDir}/board.json, dashboard: ${outDir}/dashboard/index.html\n`);
  process.exit(0);
}

let report;
if (fixtureName) {
  const dir = join(root, 'fixtures', fixtureName);
  if (!existsSync(dir)) {
    process.stderr.write(`no fixture named ${fixtureName} in fixtures/\n`);
    process.exit(2);
  }
  const fixture = {};
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    const key = file.replace(/\.json$/, '');
    const raw = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    fixture[key] = raw;
  }
  // The fixture object answers the same method names the CoinGecko client has.
  const client = {
    mode: { label: 'CoinGecko public API (fixture — captured responses)' },
    search: async () => fixture.search ?? { coins: [] },
    coin: async () => fixture.coin,
    marketChart: async () => fixture.marketChart,
    categoriesList: async () => fixture.categoriesList ?? null,
    marketsByCategory: async () => fixture.marketsByCategory ?? null,
    tickers: async () => fixture.tickers ?? null,
    onchainToken: async () => fixture.onchainToken ?? null,
    onchainPools: async () => fixture.onchainPools ?? null,
    onchainHolders: async () => fixture.onchainHolders ?? null,
    onchainTokenInfo: async () => fixture.onchainTokenInfo ?? null,
    getMintInfo: async () => fixture.mintInfo ?? null,
    getTop10Share: async () => fixture.largestAccounts ?? null,
    getTokenPools: async () => fixture.gtPools ?? null,
    getGtToken: async () => fixture.gtToken ?? null,
  };
  report = await runDiligence(fixture.query, { client });
} else {
  report = await runDiligence(query, { client: new CoinGecko() });
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
const memo = buildMemo(report);
writeFileSync(join(outDir, 'memo.md'), memo);

const dashDir = join(outDir, 'dashboard');
mkdirSync(dashDir, { recursive: true });
for (const name of ['index.html', 'app.js', 'app.css']) {
  copyFileSync(join(root, 'dashboard', name), join(dashDir, name));
}
writeFileSync(join(dashDir, 'data.js'), `window.DILIGENCE=${JSON.stringify({ report, memo })};\n`);

const unavailable = Object.entries(report.pillars)
  .filter(([, p]) => p.status === 'unavailable')
  .map(([name]) => name);
process.stdout.write(
  `${report.token.name} (${report.token.symbol}): ${report.score === null ? 'no score' : `${report.score}/100 — ${report.verdict.label}`}\n` +
    `report: ${outDir}/report.json, memo: ${outDir}/memo.md, dashboard: ${outDir}/dashboard/index.html\n` +
    (unavailable.length ? `unavailable pillars (need an API key): ${unavailable.join(', ')}\n` : 'all pillars scored\n'),
);
