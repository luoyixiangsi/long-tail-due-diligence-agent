// Local web server for the dashboard: serves the static dashboard and a
// POST /api/diligence endpoint that runs the agent live against CoinGecko,
// so a judge can type a ticker or a Solana address and get a memo without
// installing anything beyond Node.
//
//   node src/serve.mjs            (listens on http://localhost:8787)
//   PORT=3000 node src/serve.mjs
//
// Env: COINGECKO_API_KEY (optional, unlocks pools/holders/security).
// An optional .env file in the project root is read if present.

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoinGecko } from './coingecko.mjs';
import { runDiligence } from './diligence.mjs';
import { buildMemo } from './memo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const PORT = Number(process.env.PORT ?? 8787);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/api/diligence') {
      const body = JSON.parse(await readBody(req));
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > 100) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'send { "query": "<ticker or Solana address>" }' }));
        return;
      }
      const report = await runDiligence(query, { client: new CoinGecko() });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ report, memo: buildMemo(report) }));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, agent: 'long-tail-due-diligence-agent' }));
      return;
    }
    // Static dashboard.
    const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const file = join(root, 'dashboard', path);
    if (!file.startsWith(join(root, 'dashboard')) || !existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, () => {
  process.stdout.write(`due-diligence agent at http://localhost:${PORT}\n`);
});
