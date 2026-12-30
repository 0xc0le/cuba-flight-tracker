// Optional always-on mode: serves the dashboard and polls on a timer. No dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, DATA_DIR } from './collect.js';
import { collectExtras } from './extras.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = Number(process.env.PORT || 8080);
const EVERY = Number(process.env.POLL_HOURS || 4) * 3600e3;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8' };
const FILES = new Set(['index.html', 'app.js', 'style.css', 'site.css', 'site.js', 'sat.js', 'icon.svg', 'icon.png', 'share.png', 'events.json', 'airspace.js', 'internet.js', 'signals.js', 'markets.js', 'alerts.json', 'map.json', 'notices.json', 'fir.json', 'demo-normal.json', 'demo-halt.json']);
const DATA = new Set(['data/summary.json', 'data/airspace.json', 'data/internet.json', 'data/markets.json', 'data/notams.json', 'data/daily.csv']);

http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  if (p === 'healthz') return res.end('ok');
  const file = FILES.has(p) ? path.join(PUBLIC, p) : DATA.has(p) ? path.join(DATA_DIR, path.basename(p)) : null;
  try {
    if (!file) throw 0;
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));

let busy = false, tried = 0;
async function tick() {
  if (busy || !process.env.AEROAPI_KEY || Date.now() - tried < 30 * 60e3) return;
  let last = 0;
  try { last = Date.parse(JSON.parse(await fs.readFile(path.join(DATA_DIR, 'state.json'), 'utf8')).coverage.MUHA.through); } catch {}
  if (Date.now() - last < EVERY) return;
  busy = true; tried = Date.now();                 // after a failure, wait 30 min before retrying
  await collectExtras();
  try { await collect(); } catch (e) { console.error(e.message); } finally { busy = false; }
}
if (!process.env.AEROAPI_KEY) console.log('AEROAPI_KEY not set: serving the page without collecting.');
tick(); setInterval(tick, 5 * 60e3);
