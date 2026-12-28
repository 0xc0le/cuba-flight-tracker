import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pickMarkets, chance, collectMarkets } from '../src/markets.js';
const now = Date.parse('2026-12-28T04:00:00Z');
const m = (o) => ({ id: '1', question: 'US strike on Cuba by December 31, 2026?', outcomes: '["Yes","No"]', outcomePrices: '["0.12","0.88"]', clobTokenIds: '["111","222"]', bestBid: 0.11, bestAsk: 0.13, lastTradePrice: 0.15, volume: '8200000.5', endDate: '2026-12-31T00:00:00Z', active: true, closed: false, ...o });
test('reads the chance of Yes', () => { const [r] = pickMarkets({ events: [{ markets: [m()] }] }, now); assert.equal(r.p, .12); assert.equal(r.token, '111'); assert.equal(r.volume, 8200001); assert.equal(pickMarkets({ events: [{ markets: [m({ outcomes: '["No","Yes"]' })] }] }, now)[0].token, '222'); });
test('a wide gap uses the last trade, and no price is not zero', () => { assert.equal(chance({ bid: .1, ask: .6, last: .2 }), .2); assert.equal(chance({ bid: null, ask: .6, last: null }), null); });
test('leaves out other topics and closed markets', () => {
  const qs = ['US x Cuba economic deal by June 30?', 'Diaz-Canel out by June 30?', 'US military action against 9 countries in 2026?', 'Will the U.S. invade Venezuela?', 'Will Cuba win a military games medal deal?'];
  assert.equal(pickMarkets({ events: [{ markets: [...qs.map((question) => m({ question })), m({ closed: true }), m({ outcomes: '["A","B"]' })] }] }, now).length, 0);
  assert.equal(pickMarkets({ events: [{ markets: [m({ question: 'Will the U.S. invade Cuba in 2027?' }), m({ question: 'US x Cuba military clash in 2026?', clobTokenIds: '["333","4"]' })] }] }, now).length, 2);
  assert.throws(() => pickMarkets({}, now));
});
test('saves history, records settled markets, and keeps old odds when the source fails', async () => {
  let mode = 'open', v2 = [];
  const srv = http.createServer((q, r) => {
    if (mode === 'down') { r.writeHead(503); return r.end(); }
    r.end(JSON.stringify(q.url.startsWith('/public-search') ? { events: mode === 'open' ? [{ markets: [m({ endDate: '2099-01-01T00:00:00Z' })] }] : [] } : q.url.startsWith('/v2/') ? { data: v2 } : q.url.startsWith('/prices-history') ? { history: [{ t: 1, p: .1 }, { t: 2, p: .2 }] } : { closed: true, umaResolutionStatus: 'resolved', outcomes: '["Yes","No"]', outcomePrices: '["0","1"]' }));
  });
  await new Promise((r) => srv.listen(0, r));
  process.env.POLY_GAMMA = process.env.POLY_DATA = process.env.POLY_CLOB = `http://localhost:${srv.address().port}`;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mk-')), read = async () => JSON.parse(await fs.readFile(path.join(dir, 'markets.json'), 'utf8'));
  await collectMarkets(dir); assert.deepEqual((await read()).markets[0].history, [[1, .1], [2, .2]]);
  v2 = [{ timestamp: 5, price: .3 }, { timestamp: 6, price: .4 }]; await collectMarkets(dir); assert.deepEqual((await read()).markets[0].history, [[5, .3], [6, .4]]);
  mode = 'down'; await assert.rejects(collectMarkets(dir), /503/); assert.equal((await read()).markets.length, 1);
  mode = 'none'; await collectMarkets(dir); const d = await read(); assert.equal(d.markets.length, 0); assert.equal(d.closed[0].result, 'No'); assert.equal(d.error, undefined);
  srv.close();
});
