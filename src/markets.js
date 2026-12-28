// Betting odds on US military action against Cuba, from Polymarket's public price data. No key, no cost, read only.
import fs from 'node:fs/promises';
import path from 'node:path';

const GAMMA = () => process.env.POLY_GAMMA || 'https://gamma-api.polymarket.com', CLOB = () => process.env.POLY_CLOB || 'https://clob.polymarket.com', DATA = () => process.env.POLY_DATA || 'https://data-api.polymarket.com';
const list = (v) => { try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; } };
const num = (v) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const TOPIC = /\b(strikes?|invades?|invasion|military|clash|attacks?|bomb\w*|troops|blockade|war|airstrikes?|ground (operation|offensive))\b/i;
const NOT = /\b(deal|countries|labou?r|hunger)\b/i;

// The usual convention: midpoint of the best offers, or the last trade when the gap between them is wide.
export function chance({ bid, ask, last }) {
  if (bid != null && ask != null && ask >= bid && ask - bid <= 0.1) return (bid + ask) / 2;
  return last ?? null;
}

export function pickMarkets(search, now = Date.now()) {
  if (!Array.isArray(search?.events)) throw new Error('Unexpected reply from the odds search');
  const by = new Map();
  for (const e of search.events) for (const m of e.markets || []) {
    const q = String(m.question || ''), yes = list(m.outcomes).findIndex((o) => /^yes$/i.test(o)), token = list(m.clobTokenIds)[yes], end = Date.parse(m.endDate || e.endDate);
    if (!/\bcuba\b/i.test(q) || !TOPIC.test(q) || NOT.test(q) || m.closed || m.active === false || yes < 0 || !/^\d+$/.test(token || '')) continue;
    const p = chance({ bid: num(m.bestBid), ask: num(m.bestAsk), last: num(m.lastTradePrice) ?? num(list(m.outcomePrices)[yes]) });
    const volume = num(m.volumeNum) ?? num(m.volume) ?? 0;
    if (p == null || p < 0 || p > 1 || volume < 1000) continue;
    by.set(token, { id: String(m.id), token, question: q, end: Number.isFinite(end) ? new Date(end).toISOString() : null, p: Math.round(p * 1e4) / 1e4, volume: Math.round(volume) });
  }
  return [...by.values()].filter((m) => !m.end || Date.parse(m.end) > now - 2 * 864e5).sort((a, b) => b.volume - a.volume).slice(0, 5);
}

const get = async (url) => {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'cuba-flight-tracker' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Odds source returned HTTP ${res.status}`);
  return res.json();
};

// Hourly prices for the past week. The newer service first, then the older one.
async function pastWeek(token) {
  const tidy = (a, t, p) => (Array.isArray(a) ? a : []).filter((h) => Number.isFinite(h[t]) && h[p] >= 0 && h[p] <= 1).map((h) => [h[t], Math.round(h[p] * 1e4) / 1e4]);
  const tries = [
    async () => tidy((await get(`${DATA()}/v2/prices-history?token_id=${token}&interval=1w&bucket_seconds=3600`)).data, 'timestamp', 'price'),
    async () => tidy((await get(`${CLOB()}/prices-history?market=${token}&interval=1w&fidelity=60`)).history, 't', 'p'),
  ];
  const why = [];
  for (const go of tries) try { const h = await go(); if (h.length > 1) return h; why.push(`${h.length} points`); } catch (e) { why.push(e.message); }
  throw new Error(why.join('; '));
}

export async function collectMarkets(dir) {
  const file = path.join(dir, 'markets.json');
  const old = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  let out, problem;
  try {
    const markets = pickMarkets(await get(`${GAMMA()}/public-search?q=cuba&events_status=active&limit_per_type=50`));
    for (const m of markets) {
      const was = (old.markets || []).find((o) => o.token === m.token)?.history || [];
      try { m.history = await pastWeek(m.token); }
      catch (e) { problem = e.message; m.history = [...was, [Math.floor(Date.now() / 1000), m.p]].filter(([t]) => t * 1000 > Date.now() - 7 * 864e5); }
    }
    // Markets that have dropped out of the list: record the settled answer only when the source gives one.
    const closed = (old.closed || []).slice(0, 6);
    for (const m of old.markets || []) if (!markets.some((n) => n.token === m.token) && !closed.some((c) => c.id === m.id)) {
      const r = await get(`${GAMMA()}/markets/${encodeURIComponent(m.id)}`).catch(() => null);
      const i = list(r?.outcomes).findIndex((o) => /^yes$/i.test(o)), p = num(list(r?.outcomePrices)[i]);
      closed.unshift({ id: m.id, question: m.question, end: m.end, result: r?.closed && r?.umaResolutionStatus === 'resolved' ? (p === 1 ? 'Yes' : p === 0 ? 'No' : null) : null });
    }
    out = { checked: new Date().toISOString(), markets, closed, ...(problem ? { historyError: problem } : {}) };
  } catch (e) { out = { ...old, error: e.message, tried: new Date().toISOString() }; }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(out));
  if (out.error) throw new Error(out.error);
  console.log(`Betting markets on Cuba: ${out.markets.map((m) => `${m.question} ${Math.round(m.p * 100)}%`).join('; ') || 'none open'}`);
}
