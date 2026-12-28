// Airspace notices from the FAA's NOTAM Management Service (NMS-API).
// The service's terms allow redistribution but not calling the result "FAA data", so the page must not.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The only two hosts credentials may ever be sent to, both named in the FAA's onboarding documents.
const HOSTS = { test: 'https://api-staging.cgifederal-aim.com', production: 'https://api-nms.aim.faa.gov' };
// Documented limits: 1 request a second in test, 1 data pull every 3 minutes in production.
const SPACING = { test: 1500, production: 185000 };
// Miami Center (Florida Straits warning areas), Havana's flight region, and the code used for FAA orders to US operators abroad.
const LOCATIONS = ['ZMA', 'MUFH', 'KICZ'];
const AGENT = 'cuba-flight-tracker (https://0xc0le.github.io/cuba-flight-tracker/)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (t) => { const d = new Date(t); return Number.isNaN(+d) ? null : d.toISOString().replace('.000Z', 'Z'); };

// "W174C ACT", "W-174C, W-174D ACT", "W465A/B ACT" -> zone names used on the map
export function zonesIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/\bW-?\s?(\d{3})((?:[A-Z](?![A-Z]))?(?:\s?[,/]\s?[A-Z](?![A-Z0-9-]))*)/g)) {
    const letters = m[2].match(/[A-Z]/g);
    if (letters) letters.forEach((l) => out.add(`W-${m[1]}${l}`)); else out.add(`W-${m[1]}`);
  }
  return [...out];
}
const altitude = (text) => {
  const m = /\b(SFC|\d{3,5}FT|FL\d{2,3})\s?(?:-|TO)\s?(\d{3,5}FT|FL\d{2,3}|UNL)\b/.exec(text);
  const say = (v) => v === 'SFC' ? 'surface' : v === 'UNL' ? 'unlimited' : v.startsWith('FL') ? `${(Number(v.slice(2)) * 100).toLocaleString('en-US')} ft` : `${Number(v.replace('FT', '')).toLocaleString('en-US')} ft`;
  return m ? `${say(m[1])} to ${say(m[2])}` : null;
};

const DAY = 864e5, AHEAD = 3 * DAY, DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
// Turns a notice's overall dates plus its hours ("DLY 1100-0400", "MON-FRI 1200-2200", times in UTC)
// into the actual periods from now to three days ahead. Returns null when the hours are not understood.
export function windowsOf(start, end, schedule, now = Date.now()) {
  const from = Date.parse(start), to = Math.min(end ? Date.parse(end) : Infinity, now + AHEAD);
  const out = (list) => list.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a && b > now).map(([a, b]) => ({ start: iso(a), end: iso(b) }));
  const s = (schedule || '').toUpperCase().trim().replace(/\s+/g, ' ');
  // A single period keeps its published end, however far off.
  if (!s || /^(H24|DLY H24|DAILY H24)$/.test(s)) return end && from < now + AHEAD ? (Date.parse(end) > now ? [{ start: iso(from), end: iso(Date.parse(end)) }] : []) : out([[from, Infinity]]);
  const m = /^(DLY|DAILY|(?:(?:SUN|MON|TUE|WED|THU|FRI|SAT)[ ,-]?)+) ?(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(s);
  if (!m || m[2] > 24 || m[4] > 24 || m[3] > 59 || m[5] > 59) return null;
  const on = new Set();
  if (/^D/.test(m[1])) DAYS.forEach((d, i) => on.add(i));
  else for (const part of m[1].trim().split(/[ ,]+/)) {
    const [x, y = x] = part.split('-').map((d) => DAYS.indexOf(d));
    if (x < 0 || y < 0) return null;
    for (let i = x; ; i = (i + 1) % 7) { on.add(i); if (i === y) break; }
  }
  const a = (m[2] * 60 + +m[3]) * 6e4; let b = (m[4] * 60 + +m[5]) * 6e4; if (b <= a) b += DAY;   // past midnight
  const list = [];
  for (let d = Math.floor(now / DAY) * DAY - DAY; d < now + AHEAD; d += DAY) if (on.has(new Date(d).getUTCDay())) list.push([d + a, d + b]);
  return out(list);
}

// An area written as corner points: "2440N08205W TO 2430N08205W TO ... TO POINT OF ORIGIN" (seconds optional).
const STRAITS = [-86, 21.5, -79, 26];
export function ringIn(text) {
  if (/\b(ARC|RADIUS|CLOCKWISE|COUNTERCLOCKWISE|\d+NM)\b/.test(text)) return null;       // curved: corners alone would mislead
  const pts = [...text.matchAll(/\b(\d{2})(\d{2})(\d{2})?(?:\.\d+)?N\s?\/?\s?(\d{3})(\d{2})(\d{2})?(?:\.\d+)?W\b/g)]
    .map((m) => [-(+m[4] + m[5] / 60 + (m[6] || 0) / 3600), +m[1] + m[2] / 60 + (m[3] || 0) / 3600].map((v) => Math.round(v * 1000) / 1000));
  if (pts.length > 1 && String(pts[0]) === String(pts.at(-1))) pts.pop();
  if (pts.length < 3 || !pts.some(([x, y]) => x >= STRAITS[0] && x <= STRAITS[2] && y >= STRAITS[1] && y <= STRAITS[3])) return null;
  return [...pts, pts[0]];
}
// The one closure read automatically: the FAA's own order barring US airlines from the whole Havana region at every altitude, in its set wording.
// Anything worded differently, or without an end time, still goes to review.
const BAN = /PROHIBITED FROM OPERATING AT ALL ALTITUDES IN THE HAVANA FLIGHT INFORMATION REGION \(MUFH\)/, BAN_WHO = /APPLIES TO: ALL U\.? ?S\.? AIR CARRIERS/;
const RESERVED = /\bALT(ITUDE)? RESERVATION\b|\bMIL(ITARY)? OPS\b|\b(ROCKET|MISSILE|LIVE FIR\w*|GUNNERY)\b|\bAIRSPACE\b.*\b(ACT|CLSD)\b/;

export function parseNotams(features, zones, now = Date.now()) {
  const notices = [], review = [], unread = [], seen = new Set();
  for (const f of features) {
    const n = f?.properties?.coreNOTAMData?.notam;
    if (!n?.text || n.type === 'C') continue;                                      // "C" cancels another notice
    const start = iso(n.effectiveStart), end = n.effectiveEnd ? iso(n.effectiveEnd) : null;
    if (!start || (n.cancelationDate && Date.parse(n.cancelationDate) <= now) || (end && Date.parse(end) <= now)) continue;
    const text = n.text.toUpperCase().replace(/\s+/g, ' '), loc = n.icaoLocation || n.location || '';
    const alt = altitude(text), extra = { level: 'warning', ...(alt ? { altitude: alt } : {}) };
    const named = zonesIn(text).filter((z) => zones.includes(z)), active = /\bACT(IVE|IVATED)?\b/.test(text);
    const tfr = n.classification === 'FDC' || /TEMPORARY FLIGHT RESTRICTION/.test(text);                     // those come from the restrictions feed
    const ring = !tfr && !(named.length && active) && RESERVED.test(text) ? ringIn(text) : null;             // the text may name a zone only to say it is nearby
    const place = /ALT RESERVATION ([A-Z ]{3,40}?) (?:TARGET )?ATC ASSIGNED/.exec(text)?.[1];
    const title = 'Reserved military airspace' + (place && !/RADIAL/.test(place) ? ': ' + place.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : '');
    const areas = named.length && active ? named.map((zone) => ({ zone })) : ring ? [{ title, ring }] : [];
    const listed = String(n.schedule || ''), intermittent = /^INTERMITTENT,? /i.test(listed);
    if (intermittent) extra.intermittent = true;
    if (now - Date.parse(start) > 30 * DAY) extra.standing = true;                 // in place for months or years, so not news
    const hours = listed.replace(/^INTERMITTENT,? /i, '') || /\b(?:DLY|DAILY) \d{4}-\d{4}\b/.exec(text)?.[0] || '';
    const windows = areas.length ? windowsOf(start, end, hours, now) : [];
    if (windows) for (const area of areas) for (const w of windows) {
      const key = JSON.stringify([area, w]);
      if (seen.has(key)) continue;                                                 // domestic and international copies repeat
      seen.add(key); notices.push({ id: n.number, ...area, ...w, ...extra });
    }
    if (loc === 'KICZ' && end && !n.schedule && BAN.test(text) && BAN_WHO.test(text)) {
      if (!notices.some((x) => x.id === n.number)) notices.push({ id: n.number, title: 'US airlines barred from Cuban airspace', bars: 'havana', level: 'closed', start, end, altitude: 'all altitudes' });
      continue;
    }
    const coords = /\d{4,6}N\s?\/?\s?0(79|8[0-5])\d{2}/.test(text) && RESERVED.test(text);
    if (!tfr && (!windows || (!areas.length && (named.length || coords)))) unread.push({ id: n.number, schedule: n.schedule || undefined, text: n.text.slice(0, 900) });
    // Possible closures are never decided by a pattern. They are set aside for a person to read.
    const cuba = /\b(MUFH|HAVANA|CUBA)\b/.test(text) || /^MU/.test(loc);
    if (cuba && /PROHIBIT|NOT AUTHORIZED|(AIRSPACE|FIR|AD)\s+(IS\s+)?(CLSD|CLOSED)|CLSD TO/.test(text)) review.push({ id: n.number, start, ...(end ? { end } : {}), location: loc, text: n.text.slice(0, 600) });
  }
  return { notices, review, unread };
}

// Extra questions asked of the test system only: is 50 a cap, and what else is there for Cuba?
const PROBES = ['location=ZMA&classification=DOMESTIC', 'location=ZMA&classification=INTERNATIONAL', 'location=ZMA&classification=FDC', 'location=ZMA&feature=AIRSPACE', 'latitude=24&longitude=-82.4&radius=90', 'location=MIA', 'location=MUHA', 'location=MUVR', 'location=MUHG', 'location=MUSC', 'location=MUCU'];

export async function fetchNotams({ env = process.env.FAA_NMS_ENV, base, spacing, probes = [] } = {}) {
  if (!HOSTS[env]) throw new Error('FAA_NMS_ENV must be "test" or "production"');
  // Each system has its own credentials, so neither set is ever sent to the other host.
  const pre = env === 'production' ? 'FAA_PROD_CLIENT_' : 'FAA_CLIENT_', id = (process.env[pre + 'ID'] || '').trim(), secret = (process.env[pre + 'SECRET'] || '').trim();
  if (!id || !secret) throw new Error(`${pre}ID or ${pre}SECRET is not set`);
  const host = base || HOSTS[env], wait = spacing ?? SPACING[env];
  const auth = await fetch(`${host}/v1/auth/token`, { method: 'POST', redirect: 'error', headers: { authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded', 'user-agent': AGENT }, body: 'grant_type=client_credentials', signal: AbortSignal.timeout(30000) });
  if (!auth.ok) {
    // Never echo the reply, which can hold account details. Only its kind and a short error code are kept.
    const text = await auth.text().catch(() => ''), code = /"(?:ErrorCode|errorcode|error)"\s*:\s*"([A-Za-z_. ]{1,60})"/.exec(text)?.[1];
    const kind = /json/.test(auth.headers.get('content-type') || '') ? 'service reply' : 'web page';
    throw new Error(`Sign-in failed: HTTP ${auth.status} (${kind}${code && !text.includes(`"client_id":"${code}"`) && code !== id && code !== secret ? `, ${code}` : ''})`);
  }
  const token = (await auth.json()).access_token;
  if (!token) throw new Error('Sign-in reply had no token');
  const features = [], counts = {}, probed = {};
  const ask = async (query) => {
    await sleep(wait);
    const res = await fetch(`${host}/nmsapi/v1/notams?${query}`, { redirect: 'error', headers: { authorization: `Bearer ${token}`, nmsResponseFormat: 'GEOJSON', 'user-agent': AGENT }, signal: AbortSignal.timeout(45000) });
    if (!res.ok) throw new Error(`Notices for ${query}: HTTP ${res.status}`);
    const list = (await res.json())?.data?.geojson;
    if (!Array.isArray(list)) throw new Error(`Notices for ${query}: unexpected reply`);
    return list;
  };
  for (const loc of LOCATIONS) { const list = await ask(`location=${loc}`); counts[loc] = list.length; features.push(...list); }
  if (env === 'test') for (const q of probes) probed[q] = await ask(q).catch((e) => e.message);
  if (!counts.ZMA) throw new Error('No notices at all for Miami Center, which is not believable');
  return { features, counts, probed };
}

// Test run: records whether it worked and what was understood. The page does not read this file.
export async function testRun(dir, zones, options) {
  let out;
  try {
    const { features, counts, probed } = await fetchNotams(options), parsed = parseNotams(features, zones);
    const brief = (list) => list.map((f) => f?.properties?.coreNOTAMData?.notam).filter(Boolean).map((n) => `${n.icaoLocation || n.location} ${n.number} [${n.effectiveStart} to ${n.effectiveEnd}] ${String(n.text).replace(/\s+/g, ' ').slice(0, 220)}`);
    out = { note: 'Connection test against a pre-production system. May contain test notices. Not for use.', ran: new Date().toISOString(), ok: true, counts, ...parsed, review: parsed.review.length,
      probes: Object.fromEntries(Object.entries(probed).map(([q, r]) => [q, Array.isArray(r) ? r.length : r])),
      zoneTexts: brief(features.filter((f) => /W-?174[BG]/.test(f?.properties?.coreNOTAMData?.notam?.text || ''))),
      abroad: brief(features.filter((f) => /^(KICZ|MUFH)$/.test(f?.properties?.coreNOTAMData?.notam?.icaoLocation || f?.properties?.coreNOTAMData?.notam?.location))),
      cubanAirports: brief(Object.entries(probed).filter(([q, r]) => /=MU/.test(q) && Array.isArray(r)).flatMap(([, r]) => r)).slice(0, 60) };
  } catch (e) { out = { note: 'Connection test', ran: new Date().toISOString(), ok: false, error: e.message }; }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'notams-test.json'), JSON.stringify(out, null, 1));
  console.log(out.ok ? `Test worked: ${JSON.stringify(out.counts)}, ${out.notices.length} zone activations` : `Test failed: ${out.error}`);
  return out;
}

// Production run. On failure the last good notices stay, with the reason beside them.
const REST = 110 * 6e4, RETRY = 25 * 6e4;                                        // after a failure, try again at the next hourly update
export async function liveRun(dir, zones, { force = false, ...options } = {}) {
  const file = path.join(dir, 'notams.json'), old = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null), now = Date.now();
  if (!force && old?.tried && now - Date.parse(old.tried) < (old.error ? RETRY : REST)) { console.log('Checked recently, skipping.'); return old; }
  let out;
  try {
    const { features, counts } = await fetchNotams({ ...options, env: 'production' });
    out = { checked: iso(now), tried: iso(now), counts, ...parseNotams(features, zones, now) };
    // The service drops notices once they end. Bans are kept for two weeks, and one that vanishes early was lifted (unless the reply looks incomplete).
    const whole = counts.KICZ > 0 && counts.KICZ >= (old?.counts?.KICZ || 0) / 2;
    for (const b of (old?.notices || []).filter((n) => n.bars && now - Date.parse(n.end) < 14 * DAY && !out.notices.some((x) => x.id === n.id))) {
      const over = Date.parse(b.end) <= now;
      const next = out.notices.find((n) => n.bars && Date.parse(n.start) <= Date.parse(b.end) && Date.parse(n.start) > Date.parse(b.start));   // a newer order took over
      if (next && !over) out.notices.push({ ...b, end: next.start, replaced: next.id }); else if (over || !whole) out.notices.push(b); else if (Date.parse(b.start) < now) out.notices.push({ ...b, end: iso(now), lifted: true });
    }
  } catch (e) { out = { ...old, tried: iso(Date.now()), error: e.message }; }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(out, null, 1));
  console.log(out.error ? `Failed: ${out.error}` : `Worked: ${JSON.stringify(out.counts)}, ${out.notices.length} notices, ${out.review.length} to review`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { DATA_DIR } = await import('./collect.js');
  const map = JSON.parse(await fs.readFile(new URL('../public/map.json', import.meta.url), 'utf8'));
  const zones = map.zones.map((z) => z.name);
  if (process.env.FAA_NMS_ENV === 'test') await testRun(DATA_DIR, zones, { probes: PROBES });
  else if (process.env.FAA_NMS_ENV === 'production' && process.env.FAA_PROD_CLIENT_ID) await liveRun(DATA_DIR, zones, { force: process.env.FORCE === 'true' });
  else console.log('Not set up, skipping.');
}
