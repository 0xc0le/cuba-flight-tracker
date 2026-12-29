// Pulls arrivals into Cuba from FlightAware AeroAPI and rebuilds the dashboard data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AIRPORTS, RULES } from './config.js';
import { analyze, toCsv } from './analyze.js';

const H = 3600e3, D = 24 * H;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(root, 'public', 'data');
const BASE = process.env.AEROAPI_BASE || 'https://aeroapi.flightaware.com/aeroapi';
// Spending guard. FlightAware's free credit is $5 a month; stop well short of it.
const FEE = 0.005;                                             // USD per result page (arrivals and scheduled_arrivals)
const asked = Number(process.env.MONTHLY_BUDGET_USD || 4.5);
export const LIMIT = asked >= 0 ? Math.min(asked, 4.75) : 4.5; // cannot be configured past $4.75
const PAUSE = Number(process.env.REQUEST_PAUSE_MS || 6500);    // free tier allows 10 pages a minute
const MAX_BACK = 9.9 * D;                                      // API looks back 10 days at most

const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function load(name, fallback) {
  try { return JSON.parse(await fs.readFile(path.join(DATA_DIR, name), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }   // never overwrite a corrupt file silently
}
async function save(name, value) {
  const f = path.join(DATA_DIR, name);
  await fs.writeFile(f + '.tmp', typeof value === 'string' ? value : JSON.stringify(value));
  await fs.rename(f + '.tmp', f);
}

class BudgetError extends Error {}

async function getPages(url, key, usage, fee = FEE) {
  const out = [];
  let cursor = null;
  do {
    const u = new URL(BASE + url);
    if (cursor) u.searchParams.set('cursor', cursor);
    let res;
    for (let attempt = 0; ; attempt++) {
      // Checked before every single request, retries included.
      if (usage.spent + fee > LIMIT + 1e-9) throw new BudgetError(`Monthly spending limit of $${LIMIT.toFixed(2)} reached`);
      usage.spent = Math.round((usage.spent + fee) * 1000) / 1000;
      if (PAUSE) await sleep(PAUSE);
      res = await fetch(u, { headers: { 'x-apikey': process.env.AEROAPI_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      // Retry rate limits and FlightAware's own temporary errors, at most twice.
      if ((res.status !== 429 && res.status < 500) || attempt >= 2) break;
      if (PAUSE) await sleep(res.status === 429 ? 61000 : 20000);
    }
    if (!res.ok) throw new Error(`AeroAPI ${res.status} on ${url.split('?')[0]}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    // The cancellations reply doesn't use the list name its documentation gives, so take its only list.
    const lists = Object.keys(body).filter((k) => Array.isArray(body[k])), name = key || (lists.length === 1 ? lists[0] : null);
    if (!Array.isArray(body[name])) throw new Error(`Unexpected AeroAPI reply for ${url.split('?')[0]}: no "${name}" list, only ${Object.keys(body).join(", ")}`);
    out.push(...body[name]);
    cursor = body.links?.next ? new URL(body.links.next, 'https://x').searchParams.get('cursor') : null;
  } while (cursor);
  return out;
}

// What FlightAware says this account has spent this month, across all its keys. This call is free.
// The window opens a day early in case billing months don't turn over at midnight UTC.
async function billedThisMonth(now) {
  const d = new Date(now), from = iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - D);
  const res = await fetch(`${BASE}/account/usage?start=${from}&all_keys=true`, { headers: { 'x-apikey': process.env.AEROAPI_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  const cost = res.ok ? (await res.json()).total_cost : NaN;
  if (typeof cost !== 'number' || !(cost >= 0)) throw new Error(`Could not confirm this month's FlightAware spend (HTTP ${res.status}), so no paid requests were made`);
  return cost;
}
// Spread the budget over the month so it cannot run dry early.
export function overPace(spent, now, slack = 0.15) {
  const d = new Date(now), days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return spent > (LIMIT - 0.35) * d.getUTCDate() / days + slack;
}

const slim = (f, airport) => ({
  id: f.fa_flight_id, ident: f.ident_iata || f.ident, op: f.operator_icao || f.operator || (f.ident || '').slice(0, 3),
  o: f.origin?.code_icao || f.origin?.code || null, oi: f.origin?.code_iata || null, d: airport,
  sch: f.scheduled_on || f.scheduled_in || null, eta: f.estimated_on || f.estimated_in || null,
  off: f.actual_off || null, on: f.actual_on || f.actual_in || null, x: f.cancelled ? 1 : 0,
});

// While an FAA ban on US airlines is recent, cancellations change by the hour, so the upcoming list is refreshed every run.
export const listEvery = (notices, now) => (notices || []).some((n) => n.level === 'closed' && n.bars === 'havana' && Date.parse(n.start) <= now && now < Date.parse(n.end) + 3 * D) ? 0.1 * H : 3 * H;

async function collectAirport(icao, now, store, state, saving, every = 3 * H) {
  const cov = state.coverage[icao] || (state.coverage[icao] = { from: null, through: null, gaps: [] });
  const earliest = now - MAX_BACK;
  const last = cov.through ? Date.parse(cov.through) : null;
  const start = last ? Math.max(earliest, last - 3 * H) : earliest;   // overlap picks up late reports
  const upsert = (list) => list.forEach((f) => {
    if (!f.fa_flight_id) return;
    const n = slim(f, icao), old = store.get(n.id);
    if (old) for (const k in n) if (n[k] == null || n[k] === '') n[k] = old[k];
    // FlightAware can turn a cancelled flight back to scheduled after its arrival time. Without a takeoff, it stays cancelled.
    if (old?.x && !n.x && !n.off && !n.on && Date.parse(n.eta || n.sch) < now) n.x = 1;
    store.set(n.id, n);
  });
  upsert(await getPages(`/airports/${icao}/flights/arrivals?type=Airline&start=${iso(start)}&end=${iso(now)}`, 'arrivals', state.usage));
  // Only now, with every page in hand, is the period marked as covered.
  if (last && start > last) cov.gaps.push([iso(last), iso(start)]);
  if (!cov.from) cov.from = iso(start);
  cov.through = iso(now);
  // Upcoming flights and cancellations, looking 32 hours ahead. Smaller airports are only visited once a day anyway.
  if (saving || (now - Date.parse(cov.listed || 0) < every && (cov.cancelled || !AIRPORTS[icao].primary))) return;
  const listed = await getPages(`/airports/${icao}/flights/scheduled_arrivals?type=Airline&start=${iso(now - 10 * H)}&end=${iso(now + 32 * H)}`, 'scheduled_arrivals', state.usage);
  upsert(listed);
  // A flight that was on the list and has vanished from it is no longer shown as scheduled.
  const ids = new Set(listed.map((f) => f.fa_flight_id));
  for (const f of store.values()) {
    const due = Date.parse(f.eta || f.sch);
    if (f.d === icao && !f.on && !f.off && !f.x && due > now && due < now + 31 * H && !ids.has(f.id)) f.g = 1;
  }
  cov.listed = iso(now);
  // FlightAware keeps airline-confirmed cancellations on a list of their own, filtered by scheduled arrival time.
  // Its fee isn't published where we could check it, so it is counted at double; the real bill is read back each run.
  if (!AIRPORTS[icao].primary) return;
  try {
    const off = await getPages(`/airports/${icao}/flights/arrivals/cancellations?type=Airline&start=${iso(now - D)}&end=${iso(now + 32 * H)}`, null, state.usage, 2 * FEE);
    upsert(off.map((f) => ({ ...f, cancelled: true })));
    // The same flight can be stored twice under a reissued ID.
    for (const c of off) for (const f of store.values()) if (f.g && f.ident === (c.ident_iata || c.ident) && Math.abs(Date.parse(f.sch) - Date.parse(c.scheduled_on || c.scheduled_in)) < 6 * H) store.delete(f.id);
    cov.cancelled = { checked: iso(now), count: off.length };
  } catch (e) {
    if (e instanceof BudgetError) throw e;
    cov.cancelled = { ...cov.cancelled, error: e.message.slice(0, 240), tried: iso(now) };   // arrivals are still good, so carry on
  }
}

const TITLES = {
  normal: 'US–Havana flights back to normal', reduced: 'US–Havana flights reduced', sharp: 'Sharp drop in US–Havana flights',
  halted: 'US–Havana flights HALTED (24h+)', ceased: 'US–Havana flights CEASED (72h+)',
};
async function alertOnChange(state, status) {
  const prev = state.alertedLevel;
  if (!TITLES[status.level] || status.level === prev) return;
  if (prev || status.level !== 'normal') {
    const topic = process.env.NTFY_TOPIC, hook = process.env.ALERT_WEBHOOK_URL;
    const jobs = [];
    if (topic) jobs.push(fetch('https://ntfy.sh/', { method: 'POST', signal: AbortSignal.timeout(15000), body: JSON.stringify({ topic, title: TITLES[status.level], message: status.reason, priority: ['halted', 'ceased'].includes(status.level) ? 5 : 3 }) }));
    if (hook) jobs.push(fetch(hook, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${TITLES[status.level]}: ${status.reason}`, status }) }));
    const res = await Promise.allSettled(jobs);
    if (res.some((r) => r.status === 'rejected' || !r.value.ok)) { console.error('Alert delivery failed; will retry next run'); return; }
  }
  state.alertedLevel = status.level;
}

export async function collect(now = Date.now()) {
  if (!process.env.AEROAPI_KEY) throw new Error('AEROAPI_KEY is not set');
  await fs.mkdir(DATA_DIR, { recursive: true });
  const month = new Date(now).toISOString().slice(0, 7);
  const state = await load('state.json', { coverage: {}, usage: { month, spent: 0 } });
  if (state.usage.month !== month) state.usage = { month, spent: 0 };
  // Trust whichever is higher: FlightAware's figure (up to 10 minutes behind) or our own count.
  state.usage.spent = Math.max(state.usage.spent || 0, await billedThisMonth(now));
  const store = new Map((await load('flights.json', [])).map((f) => [f.id, f]));

  const errors = [], missed = [];
  let primaryFailed = false;
  const onFile = await Promise.all(['../public/notices.json', '../public/data/notams.json'].map((f) => fs.readFile(new URL(f, import.meta.url), 'utf8').then((t) => JSON.parse(t).notices || []).catch(() => [])));
  const every = listEvery(onFile.flat(), now);
  for (const [icao, a] of Object.entries(AIRPORTS)) {
    const last = Date.parse(state.coverage[icao]?.through || 0);
    const saving = overPace(state.usage.spent, now);   // ahead of budget: Havana landings only
    if (!a.primary && (saving || now - last < 20 * H)) continue;
    if (a.primary && overPace(state.usage.spent, now, 0.22) && now - last < 3.5 * H) continue;   // well ahead of budget: every 4 hours, so the money lasts the month
    try { await collectAirport(icao, now, store, state, saving, every); }
    catch (e) { missed.push(a.city); if (a.primary) primaryFailed = true; errors.push(`${a.iata}: ${e.message}`); if (e instanceof BudgetError) break; }
  }
  const cutoff = iso(now - RULES.keepDays * D);
  const flights = [...store.values()].filter((f) => (f.on || f.eta || f.sch || iso(now)) > cutoff);
  const summary = analyze({ flights, coverage: state.coverage, now });
  summary.missed = missed;
  await alertOnChange(state, summary.status);
  await save('flights.json', flights);
  await save('state.json', state);
  await save('daily.csv', toCsv(summary.daily));
  await save('summary.json', summary);
  console.log(`${iso(now)} status=${summary.status.level} last24=${summary.status.last24 ?? '-'} spent=$${state.usage.spent.toFixed(3)} of $${LIMIT.toFixed(2)}`);
  if (errors.length) console.error('Collection problems:\n' + errors.join('\n'));
  // Smaller airports are simply retried next run. Only a Havana failure fails the job.
  if (primaryFailed) throw new Error('Havana could not be updated: ' + errors[0]);
  return summary;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href)
  collect().catch((e) => { console.error(e.message); process.exit(1); });
