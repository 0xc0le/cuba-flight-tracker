import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyze, dayCovered } from '../src/analyze.js';

const D = 86400e3, H = 3600e3, now = Date.parse('2026-06-20T23:00:00Z');
const iso = (t) => new Date(t).toISOString();
const F = (t, o = {}) => ({ id: Math.random() + '', ident: 'AA1', op: 'AAL', o: 'KMIA', oi: 'MIA', d: 'MUHA', on: iso(t), x: 0, ...o });
const cov = (o = {}) => ({ MUHA: { from: iso(now - 30 * D), through: iso(now), gaps: [], ...o } });
const daily = (n, from = 29, to = 0, o = {}) => { const a = []; for (let d = from; d >= to; d--) for (let i = 0; i < n; i++) a.push(F(now - d * D - (2 + i) * H, o)); return a; };
const level = (flights, c = cov()) => analyze({ flights, coverage: c, now }).status;

test('normal service', () => { const s = level(daily(8)); assert.equal(s.level, 'normal'); assert.equal(s.baseline, 8); });
test('one airline missing is still normal', () => assert.equal(level([...daily(8, 29, 1), ...daily(7, 0, 0)]).level, 'normal'));
test('sharp drop', () => assert.equal(level([...daily(8, 29, 1), ...daily(3, 0, 0)]).level, 'sharp'));
test('reduced', () => assert.equal(level([...daily(8, 29, 7), ...daily(5, 6, 0)]).level, 'reduced'));
test('halted, and says when other countries still land', () => { const s = level([...daily(8, 29, 1), ...daily(2, 0, 0, { o: 'MPTO', op: 'CMP' })]); assert.equal(s.level, 'halted'); assert.match(s.reason, /specific to US/); });
test('ceased keeps its baseline', () => { const s = level(daily(8, 29, 12)); assert.equal(s.level, 'ceased'); assert.equal(s.baseline, 8); });
test('a collection gap never reads as a halt', () => assert.equal(level(daily(8, 29, 3), cov({ gaps: [[iso(now - 2 * D), iso(now - 1 * D)]] })).level, 'unknown'));
test('charters, foreign and Puerto Rico flights are not regular CONUS service', () => { const s = level([...daily(8, 29, 4), F(now - H, { op: 'WAL', o: 'KIAH' }), F(now - H, { o: 'TJSJ' })]); assert.equal(s.level, 'ceased'); assert.equal(s.other24, 1); });
test('foreign airlines: weekly carriers are not called stopped early, cargo is left out', () => {
  const at = (days, op) => days.map((d) => F(now - d * D - H, { op, o: 'LEMD', oi: 'MAD' }));
  const r = Object.fromEntries(analyze({ flights: [...at([28, 21, 14, 7], 'AEA'), ...at([12, 11, 10, 9], 'CMP'), ...at([3], 'NOS'), ...at([2, 1], 'CJT')], coverage: cov(), now }).foreign.map((x) => [x.airline, x.state]));
  assert.deepEqual(r, { 'Air Europa': 'flying', Copa: 'stopped', Neos: 'once' });
});
test('partial days are not complete', () => { const c = cov().MUHA; assert.equal(dayCovered('2026-06-20', c), false); assert.equal(dayCovered('2026-06-19', c), true); });
test('no data', () => assert.equal(analyze({ flights: [], coverage: {}, now }).status.level, 'unknown'));

test('collector: paging, history, outage, gap and spending cap', async () => {
  const flights = [];
  for (let d = 40; d >= 0; d--) for (let i = 0; i < 8; i++) { const t = now + 5 * D - d * D - (2 + i * 1.5) * H; flights.push({ fa_flight_id: `AAL${i}-${d}`, ident: `AAL${i}`, ident_iata: `AA${i}`, operator_icao: 'AAL', cancelled: false, origin: { code_icao: 'KMIA', code_iata: 'MIA' }, scheduled_on: iso(t), estimated_on: iso(t), actual_on: iso(t) }); }
  let down = false, calls = 0, usageDown = false, billed = 0;
  let cancelCalls = 0;
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/account/usage')) { if (usageDown) { r.writeHead(500); return r.end(); } return r.end(JSON.stringify({ total_cost: billed })); }
    calls++; if (q.url.includes('/cancellations')) cancelCalls++;
    if (down) { r.writeHead(500); return r.end('down'); }
    if (calls === 2) { r.writeHead(502); return r.end('blip'); }               // one-off error is retried
    assert.equal(q.headers['x-apikey'], 'k');
    const u = new URL(q.url, 'http://x'), [, , ap, , last, sub] = u.pathname.split('/'), kind = last;
    let a = ap === 'MUHA' && kind === 'arrivals' && !sub ? flights.filter((f) => f.actual_on >= u.searchParams.get('start') && f.actual_on < u.searchParams.get('end')).reverse() : [];
    const at = +(u.searchParams.get('cursor') || 0), next = at + 15 < a.length ? { next: `/airports/${ap}/flights/${kind}?cursor=${at + 15}` } : null;
    r.end(JSON.stringify({ [kind]: a.slice(at, at + 15), links: next, num_pages: 1 }));
  });
  await new Promise((r) => srv.listen(0, r));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cft-'));
  Object.assign(process.env, { DATA_DIR: dir, AEROAPI_KEY: 'k', AEROAPI_BASE: `http://localhost:${srv.address().port}`, REQUEST_PAUSE_MS: '0' });
  const { collect, LIMIT } = await import('../src/collect.js');
  const read = async (f) => JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
  let s = await collect(now - 15 * D);
  assert.equal(s.status.level, 'normal');
  assert.ok(s.daily.havana.filter((r) => r.complete).every((r) => r.total === 8));
  assert.equal((await read('state.json')).usage.spent, Math.round((calls + cancelCalls) * 5) / 1000);   // cancellation pages are counted double
  down = true;
  await assert.rejects(collect(now - 14.8 * D));
  assert.equal((await read('summary.json')).status.level, 'normal');           // failure does not become a zero
  assert.equal((await read('state.json')).coverage.MUHA.through, iso(now - 15 * D).replace('.000', ''));
  down = false;
  s = await collect(now);                                                       // 15 days later: more than the API can look back
  assert.equal((await read('state.json')).coverage.MUHA.gaps.length, 1);
  assert.equal(s.status.level, 'normal');
  assert.ok(s.daily.havana.some((r) => !r.complete && r.total === 0));
  // Spending guard
  let before = calls;
  usageDown = true;
  await assert.rejects(collect(now + 4 * H), /no paid requests/);
  assert.equal(calls, before);                                                  // cannot confirm spend => nothing billed
  usageDown = false; billed = LIMIT - 0.01;                                     // two pages left
  await collect(now + 8 * H).catch(() => {});
  assert.ok(calls - before <= 2);
  assert.ok((await read('state.json')).usage.spent <= LIMIT);
  before = calls; billed = LIMIT;
  await assert.rejects(collect(now + 12 * H), /spending limit/);
  assert.equal(calls, before);
  srv.close();
});

test('a smaller airport failing does not fail the run', async () => {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/account/usage')) return r.end('{"total_cost":0}');
    if (q.url.includes('MUVR')) { r.writeHead(503); return r.end(); }
    r.end(JSON.stringify({ [new URL(q.url, 'http://x').pathname.split('/').at(-1)]: [], links: null }));
  });
  await new Promise((r) => srv.listen(0, r));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cft-'));
  const { execFile } = await import('node:child_process');
  await new Promise((res, rej) => execFile(process.execPath, [new URL('../src/collect.js', import.meta.url).pathname], { env: { ...process.env, DATA_DIR: dir, AEROAPI_KEY: 'k', AEROAPI_BASE: `http://localhost:${srv.address().port}`, REQUEST_PAUSE_MS: '0' } }, (e) => e ? rej(e) : res()));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'summary.json'), 'utf8')).missed, ['Varadero']);
  srv.close();
});

test('a full month stays under the limit, even with constant re-runs', async () => {
  // Busy board: 24 Havana arrivals a day, 3 a day elsewhere; run every hour (6x the normal rate).
  let paid = 0;
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/account/usage')) return r.end(JSON.stringify({ total_cost: 0 }));   // worst case: FlightAware's figure lags
    paid++;
    const u = new URL(q.url, 'http://x'), [, , ap, , last, sub] = u.pathname.split('/'), kind = last;
    const hours = (Date.parse(u.searchParams.get('end')) - Date.parse(u.searchParams.get('start'))) / H;
    const n = Math.ceil(hours * (ap === 'MUHA' ? 1 : 1 / 8)), at = +(u.searchParams.get('cursor') || 0);
    r.end(JSON.stringify({ [kind]: Array(Math.max(0, Math.min(15, n - at))).fill({}), links: at + 15 < n ? { next: `/x?cursor=${at + 15}` } : null }));
  });
  await new Promise((r) => srv.listen(0, r));
  const cost = {};
  for (const every of [4, 1]) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cft-')); paid = 0;
    const code = `const {collect}=await import(${JSON.stringify(new URL('../src/collect.js', import.meta.url).href)});console.log=()=>{};let ok=0;for(let t=Date.parse('2027-01-01T00:23:00Z');t<Date.parse('2027-02-01T00:00:00Z');t+=${every}*3600e3){await collect(t).then(()=>ok=t,()=>{})}process.stdout.write(new Date(ok).toISOString())`;
    const { execFile } = await import('node:child_process');
    const last = await new Promise((res, rej) => execFile(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, DATA_DIR: dir, AEROAPI_KEY: 'k', AEROAPI_BASE: `http://localhost:${srv.address().port}`, REQUEST_PAUSE_MS: '0' } }, (e, o) => e ? rej(e) : res(o)));
    cost[every] = paid * 0.005;
    console.log(`simulated month, run every ${every}h: $${cost[every].toFixed(2)}, last good run ${last}`);
    assert.ok(cost[every] <= 4.5 + 1e-9);
    assert.match(last, /^2027-01-31/);                                           // either schedule lasts all month
  }
  srv.close();
});
test('the upcoming list refreshes every run while an FAA ban is recent', async () => {
  const { listEvery } = await import('../src/collect.js'), H = 3600e3, b = [{ level: 'closed', bars: 'havana', start: '2026-12-28T07:00:00Z', end: '2026-12-28T19:00:00Z' }];
  assert.ok(listEvery(b, Date.parse('2026-12-28T10:00:00Z')) < H); assert.ok(listEvery(b, Date.parse('2026-12-30T10:00:00Z')) < H);
  assert.equal(listEvery(b, Date.parse('2027-01-05T10:00:00Z')), 3 * H); assert.equal(listEvery([], 0), 3 * H);
});
test('cancellations come from their own list, and vanished flights stop showing as scheduled', async () => {
  const H = 3600e3, now = Date.now(), at = (h) => new Date(now + h * H).toISOString(), F = (n, h, o) => ({ fa_flight_id: n + h, ident_iata: n, operator_icao: 'AAL', origin: { code_icao: 'KMIA', code_iata: 'MIA' }, scheduled_on: at(h), estimated_on: at(h), cancelled: false, ...o });
  let round = 1, broken = false;
  const srv = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/account/usage') return r.end('{"total_cost":0}');
    if (!p.includes('MUHA')) return r.end(JSON.stringify({ [p.split('/').at(-1)]: [], links: null }));
    if (p.endsWith('/cancellations')) { if (broken) { r.writeHead(400); return r.end('no'); } return r.end(JSON.stringify({ num_pages: 1, some_other_name: round === 1 ? [] : [F('AA252', 5, { cancelled: true })], links: null })); }
    if (p.endsWith('/scheduled_arrivals')) return r.end(JSON.stringify({ scheduled_arrivals: round === 1 ? [F('AA252', 5), F('AA17', 6), F('AA242', 7)] : [F('AA242', 7)], links: null }));
    r.end(JSON.stringify({ arrivals: [], links: null }));
  });
  await new Promise((r) => srv.listen(0, r));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cft-')), { execFile } = await import('node:child_process');
  const run = (t) => new Promise((res, rej) => execFile(process.execPath, ['--input-type=module', '-e', `const {collect}=await import(${JSON.stringify(new URL('../src/collect.js', import.meta.url).href)});await collect(${t})`], { env: { ...process.env, DATA_DIR: dir, AEROAPI_KEY: 'k', AEROAPI_BASE: `http://localhost:${srv.address().port}`, REQUEST_PAUSE_MS: '0' } }, (e) => e ? rej(e) : res()));
  const board = async () => { const s = JSON.parse(await fs.readFile(path.join(dir, 'summary.json'), 'utf8')); return [Object.fromEntries(s.board.map((b) => [b.ident, b.state])), s.status.next24]; };
  await run(now); assert.deepEqual(await board(), [{ AA252: 'scheduled', AA17: 'scheduled', AA242: 'scheduled' }, 3]);
  round = 2; await run(now + 3.5 * H); assert.deepEqual(await board(), [{ AA252: 'cancelled', AA17: 'dropped', AA242: 'scheduled' }, 1]);
  round = 1; broken = true; await run(now + 4 * H + 3 * H - 1); assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8')).coverage.MUHA.cancelled.error.includes('400'), true);
  assert.equal((await board())[0].AA252, 'cancelled');                          // listed as scheduled again after its arrival time
  srv.close();
});
test('cancelled flights change an airline from flying, using the airport lists', () => {
  const land = (op) => [30, 54, 78].map((h) => F(now - h * H, { op, o: 'LEMD', oi: 'MAD' }));
  const due = (op, h, x = 0) => ({ id: op + h, ident: op + h, op, o: 'LEMD', oi: 'MAD', d: 'MUHA', sch: iso(now + h * H), eta: iso(now + h * H), off: null, on: null, x });
  const c = cov({ listed: iso(now), cancelled: { checked: iso(now) } }), flights = [...land('AEA'), due('AEA', 5, 1), due('AEA', 29), ...land('CMP'), due('CMP', 4, 1), due('CMP', 9), ...land('VIV'), due('VIV', 9), ...land('AMX')];
  const r = Object.fromEntries(analyze({ flights, coverage: c, now }).foreign.map((x) => [x.airline, [x.state, x.off]]));
  assert.deepEqual(r, { 'Air Europa': ['cancelled', 1], Copa: ['some', 1], Viva: ['flying', undefined], 'Aeroméxico': ['idle', undefined] });
  assert.equal(analyze({ flights, coverage: cov(), now }).foreign.find((x) => x.airline === 'Air Europa').state, 'flying');       // no lists, no guess
});
test('strike sites are complete, in the region and never in the future', async () => {
  const { strikes } = JSON.parse(await fs.readFile(new URL('../public/strikes.json', import.meta.url), 'utf8'));
  for (const q of strikes) {
    assert.ok(q.place && q.by && q.detail, 'place, by and detail are required');
    assert.match(q.date, /^\d{4}-\d\d-\d\d$/); assert.match(q.url, /^https:\/\//);
    assert.ok(q.lat > 19 && q.lat < 24.5 && q.lon > -85.5 && q.lon < -73.5, `${q.place}: outside the Cuba area`);
    assert.ok(Date.parse(q.time || q.date + 'T05:00:00Z') <= Date.now(), `${q.place}: in the future`);
    if (q.time) { assert.match(q.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/); assert.equal(new Date(q.time).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), q.date, `${q.place}: date is not the Eastern date of time`); }
  }
  assert.equal(new Set(strikes.map((q) => q.place + q.date + (q.time || ''))).size, strikes.length, 'duplicate site');
});
