// Pure functions: stored flights + coverage in, dashboard summary out.
import { AIRPORTS, CARGO, CARRIERS, FOREIGN, RULES, TIME_ZONE, isConus } from './config.js';

const H = 3600e3, D = 24 * H;
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = (t) => fmt.format(new Date(t));
const nextDay = (d) => new Date(Date.parse(d + 'T12:00:00Z') + D).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * D).toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const kindOf = (f) => !isConus(f.o) ? 'foreign' : CARRIERS[f.op] ? 'regular' : 'other';

// UTC instant at which a local calendar day starts.
function startOf(day) {
  let t = Date.parse(day + 'T03:00:00Z');
  while (dayOf(t) !== day) t += H;
  return t;
}

// A day counts only if collection covered ALL of it. Anything else is "no data", never zero.
export function dayCovered(day, cov) {
  if (!cov?.from || !cov?.through) return false;
  const a = startOf(day), b = startOf(nextDay(day));
  if (a < Date.parse(cov.from) || b > Date.parse(cov.through)) return false;
  return !(cov.gaps || []).some(([x, y]) => Date.parse(x) < b && Date.parse(y) > a);
}
// Was the whole span (t0,t1] watched?
const spanCovered = (t0, t1, cov) =>
  t0 >= Date.parse(cov.from) && !(cov.gaps || []).some(([x, y]) => Date.parse(x) < t1 && Date.parse(y) > t0);

function dailySeries(landed, icaos, coverage, lastDay) {
  const covs = icaos.map((a) => coverage[a]);
  const froms = covs.filter((c) => c?.from).map((c) => dayOf(c.from));
  if (!froms.length) return [];
  const rows = new Map();
  for (let d = froms.sort()[0]; d <= lastDay; d = nextDay(d))
    rows.set(d, { day: d, complete: covs.every((c) => dayCovered(d, c)), regular: {}, total: 0, other: 0, foreign: 0 });
  for (const f of landed) {
    const r = rows.get(dayOf(f.on));
    if (!r || !icaos.includes(f.d)) continue;
    const k = kindOf(f);
    if (k === 'regular') { const c = CARRIERS[f.op]; r.regular[c] = (r.regular[c] || 0) + 1; r.total++; }
    else r[k]++;
  }
  const list = [...rows.values()];
  list.forEach((r, i) => {
    const w = list.slice(Math.max(0, i - 6), i + 1);
    const ok = w.length === 7 && w.every((x) => x.complete);
    r.avg7 = ok ? round1(w.reduce((s, x) => s + x.total, 0) / 7) : null;
    r.foreignAvg7 = ok ? round1(w.reduce((s, x) => s + x.foreign, 0) / 7) : null;
  });
  return list;
}

function havanaStatus(landed, daily, cov) {
  if (!cov?.through) return { level: 'unknown', reason: 'No data collected yet.' };
  const asOf = Date.parse(cov.through);
  const reg = landed.filter((f) => f.d === 'MUHA' && kindOf(f) === 'regular').sort((a, b) => b.on < a.on ? -1 : 1);
  const last24 = landed.filter((f) => f.d === 'MUHA' && Date.parse(f.on) > asOf - D && Date.parse(f.on) <= asOf);
  const base = {
    last24: last24.filter((f) => kindOf(f) === 'regular').length,
    foreign24: last24.filter((f) => kindOf(f) === 'foreign').length,
    other24: last24.filter((f) => kindOf(f) === 'other').length,
    lastLanding: reg[0] ? { t: reg[0].on, ident: reg[0].ident, from: reg[0].oi || reg[0].o, carrier: CARRIERS[reg[0].op] } : null,
  };
  if (!reg.length) return { ...base, level: 'unknown', baseline: null, reason: 'No regular US arrivals on record yet, so there is no baseline to compare with.' };

  const lastT = Date.parse(reg[0].on);
  const silent = (asOf - lastT) / H;
  // Baseline is measured up to the last landing, so a long halt cannot drag it to zero.
  const ref = dayOf(lastT);
  const sample = daily.filter((r) => r.complete && r.day < ref && r.day >= addDays(ref, -RULES.baselineDays)).map((r) => r.total);
  const baseline = sample.length >= RULES.minBaselineDays ? median(sample) : null;
  const out = { ...base, baseline, baselineDays: sample.length, silentHours: round1(silent) };
  const island = base.foreign24 === 0
    ? 'No airline from any country landed in Havana in that window either, which points to an airport or airspace closure, or a data outage.'
    : `${base.foreign24} flight${base.foreign24 === 1 ? '' : 's'} from other countries landed in the last 24 hours, so this looks specific to US service.`;

  if (silent >= RULES.haltHours && !spanCovered(lastT, asOf, cov))
    return { ...out, level: 'unknown', reason: 'No recent US arrival on record, but collection had a gap in that period. Check the flights directly.' };
  if (silent >= RULES.ceasedHours) return { ...out, level: 'ceased', reason: `No regular US flight has landed in Havana for ${Math.floor(silent / 24)} days. ${island}` };
  if (silent >= RULES.haltHours) return { ...out, level: 'halted', reason: `No regular US flight has landed in Havana for ${Math.floor(silent)} hours. ${island}` };
  if (baseline == null) return { ...out, level: 'learning', reason: `Flights are landing. Trend warnings start after ${RULES.minBaselineDays} full days of data.` };
  if (out.last24 < baseline * RULES.sharpDropRatio)
    return { ...out, level: 'sharp', reason: `${out.last24} regular US arrivals in the last 24 hours, against ${baseline} on a typical day.` };
  const lastFull = [...daily].reverse().find((r) => r.avg7 != null);
  if (lastFull && lastFull.avg7 < baseline * RULES.reducedRatio)
    return { ...out, level: 'reduced', reason: `The 7-day average is ${lastFull.avg7} a day, against a baseline of ${baseline}.` };
  return { ...out, level: 'normal', reason: `${out.last24} regular US arrivals in the last 24 hours, against ${baseline} on a typical day.` };
}

// flying, quiet (overdue), stopped, or unclear when that period wasn't fully watched
function serviceState(ts, asOf, cov, slack = 1) {
  const last = ts.at(-1), usual = median(ts.slice(1).map((t, i) => t - ts[i])) || D, quiet = asOf - last;
  if (quiet > Math.max(RULES.ceasedHours * H, 3 * usual)) return spanCovered(last, asOf, cov) ? 'stopped' : 'unclear';
  return quiet > slack * Math.max(24 * H, 1.5 * usual) ? 'quiet' : 'flying';
}

// What the airport lists say about flights due since the last landing. Landings alone keep saying "flying" for a day or more
// after an airline cancels. Used only where cancellations are collected and the lists are fresh.
function outlook(flights, last, asOf, cov, state) {
  if (!cov.cancelled || !(asOf - Date.parse(cov.listed || 0) < 6 * H) || !['flying', 'quiet', 'once'].includes(state)) return { state };
  const t = (f) => Date.parse(f.eta || f.sch), due = flights.filter((f) => !f.on && !f.g && Date.parse(f.sch || f.eta) > last);
  const open = due.filter((f) => !f.x && t(f) > asOf - 3 * H).sort((a, b) => t(a) - t(b)), soon = open.filter((f) => t(f) < asOf + D);
  const off = due.filter((f) => f.x && Math.abs(Date.parse(f.sch || f.eta) - asOf) < D);
  const next = open[0] ? new Date(t(open[0])).toISOString() : null;
  if (off.length) return { state: soon.length ? 'some' : 'cancelled', off: off.length, next };
  if (!open.length && asOf - last > D && state !== 'once') return { state: 'idle', next };
  return { state: state === 'quiet' && soon.length ? 'flying' : state, next };
}

// Non-US passenger airlines into Havana. An airline seen only once gets no verdict.
function foreignAirlines(landed, cov, flights) {
  if (!cov?.through) return [];
  const asOf = Date.parse(cov.through), by = new Map();
  for (const f of landed) if (f.d === 'MUHA' && kindOf(f) === 'foreign' && !CARGO.includes(f.op)) by.set(f.op, [...(by.get(f.op) || []), f]);
  return [...by].map(([op, fs]) => {
    const ts = fs.map((f) => Date.parse(f.on)).sort((a, b) => a - b);
    return {
      airline: FOREIGN[op] || op, from: [...new Set(fs.map((f) => f.oi || f.o))].sort(), last: new Date(ts.at(-1)).toISOString(),
      week: spanCovered(asOf - 7 * D, asOf, cov) ? ts.filter((t) => t > asOf - 7 * D).length : null,
      ...outlook(flights.filter((f) => f.d === 'MUHA' && f.op === op && kindOf(f) === 'foreign'), ts.at(-1), asOf, cov, ts.length < 2 ? 'once' : serviceState(ts, asOf, cov, 2)),
    };
  }).sort((a, b) => (b.week || 0) - (a.week || 0) || b.last.localeCompare(a.last));
}

function routes(landed, coverage, flights) {
  const by = new Map();
  for (const f of landed) {
    if (kindOf(f) !== 'regular') continue;
    const k = [CARRIERS[f.op], f.o, f.d].join('|');
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(f);
  }
  return [...by].map(([k, fs]) => {
    const [carrier, o, d] = k.split('|');
    const cov = coverage[d], asOf = Date.parse(cov.through);
    const ts = fs.map((f) => Date.parse(f.on)).sort((a, b) => a - b);
    const last = ts.at(-1);
    const count = (a, b) => ts.filter((t) => t > asOf - a && t <= asOf - b).length;
    // Counts are only reported for windows that were actually watched.
    const seen = (days) => spanCovered(asOf - days * D, asOf, cov);
    return {
      carrier, from: fs[0].oi || o.slice(1), to: AIRPORTS[d]?.iata || d, city: AIRPORTS[d]?.city || d,
      last: new Date(last).toISOString(), asOf: cov.through,
      week: seen(7) ? count(7 * D, 0) : null, prevWeek: seen(14) ? count(14 * D, 7 * D) : null,
      ...outlook(flights.filter((f) => f.d === d && f.o === o && CARRIERS[f.op] === carrier), last, asOf, cov, serviceState(ts, asOf, cov)),
    };
  }).sort((a, b) => (b.to === 'HAV') - (a.to === 'HAV') || (b.week || 0) - (a.week || 0));
}

function board(flights, landed, coverage) {
  const cov = coverage.MUHA;
  if (!cov?.through) return [];
  const asOf = Date.parse(cov.through);
  return flights.filter((f) => f.d === 'MUHA' && kindOf(f) === 'regular').map((f) => {
    const due = Date.parse(f.on || f.eta || f.sch);
    let state = 'scheduled';
    if (f.on) state = 'landed';
    else if (f.x) state = 'cancelled';
    else if (f.g) {
      if (flights.some((g) => g !== f && !g.g && g.ident === f.ident && Math.abs(Date.parse(g.on || g.eta || g.sch) - due) < 6 * H)) return null;   // reissued ID
      state = 'dropped';
    }
    else if (f.off && due > asOf - 6 * H) state = 'en route';
    else if (due < asOf - 6 * H) {
      // Flight IDs can be reissued, so look for the same flight number landing near that time.
      if (landed.some((g) => g.ident === f.ident && Math.abs(Date.parse(g.on) - due) < 12 * H)) return null;
      state = 'no arrival';
    } else if (due < asOf) state = 'due';
    return { t: new Date(due).toISOString(), ident: f.ident, carrier: CARRIERS[f.op], from: f.oi || f.o, state };
  }).filter((r) => r && Date.parse(r.t) > asOf - 2 * D && Date.parse(r.t) < asOf + D)
    .sort((a, b) => (a.t < b.t ? 1 : -1));
}

export function analyze({ flights, coverage, now = Date.now(), demo = false }) {
  const landed = flights.filter((f) => f.on && !f.x);
  const today = dayOf(now);
  const havana = dailySeries(landed, ['MUHA'], coverage, today);
  const all = dailySeries(landed, Object.keys(AIRPORTS), coverage, today);
  const b = board(flights, landed, coverage);
  const asOf = coverage.MUHA?.through || null;
  const upcoming = b.filter((r) => ['scheduled', 'en route', 'due'].includes(r.state));
  return {
    demo, generated: new Date(now).toISOString(), asOf, timeZone: TIME_ZONE,
    status: { ...havanaStatus(landed, havana, coverage.MUHA), next24: upcoming.length },
    daily: { havana, all }, routes: routes(landed, coverage, flights), foreign: foreignAirlines(landed, coverage.MUHA, flights), board: b,
  };
}

export function toCsv(daily) {
  const names = [...new Set(Object.values(CARRIERS))];
  const row = (scope, r) => [r.day, scope, r.complete ? 'yes' : 'no', ...names.map((n) => r.regular[n] || 0), r.total, r.other, r.foreign, r.avg7 ?? ''].join(',');
  return [['date', 'scope', 'complete_data', ...names, 'regular_us_total', 'other_us', 'non_us', 'regular_7day_avg'].join(','),
    ...daily.havana.map((r) => row('Havana', r)), ...daily.all.map((r) => row('All tracked Cuban airports', r))].join('\n') + '\n';
}
