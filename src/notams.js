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
  const m = /\b(SFC|\d{3,5}FT|FL\d{2,3})\s?-\s?(\d{3,5}FT|FL\d{2,3}|UNL)\b/.exec(text);
  const say = (v) => v === 'SFC' ? 'surface' : v === 'UNL' ? 'unlimited' : v.startsWith('FL') ? `${(Number(v.slice(2)) * 100).toLocaleString('en-US')} ft` : `${Number(v.replace('FT', '')).toLocaleString('en-US')} ft`;
  return m ? `${say(m[1])} to ${say(m[2])}` : null;
};

export function parseNotams(features, zones, now = Date.now()) {
  const notices = [], review = [], seen = new Set();
  for (const f of features) {
    const n = f?.properties?.coreNOTAMData?.notam;
    if (!n?.text || n.type === 'C') continue;                                      // "C" cancels another notice
    const start = iso(n.effectiveStart), end = n.effectiveEnd ? iso(n.effectiveEnd) : null;
    if (!start || (n.cancelationDate && Date.parse(n.cancelationDate) <= now) || (end && Date.parse(end) <= now)) continue;
    const text = n.text.toUpperCase().replace(/\s+/g, ' '), loc = n.icaoLocation || n.location || '';
    const base = { id: n.number, start, ...(end ? { end } : {}), ...(n.schedule ? { schedule: n.schedule } : {}) };
    if (/\bACT(IVE|IVATED)?\b/.test(text)) for (const zone of zonesIn(text)) {
      const key = zone + start + end;
      if (!zones.includes(zone) || seen.has(key)) continue;                         // domestic and international copies repeat
      seen.add(key); const alt = altitude(text);
      notices.push({ ...base, zone, level: 'warning', ...(alt ? { altitude: alt } : {}) });
    }
    // Possible closures are never decided by a pattern. They are set aside for a person to read.
    const cuba = /\b(MUFH|HAVANA|CUBA)\b/.test(text) || /^MU/.test(loc);
    if (cuba && /PROHIBIT|NOT AUTHORIZED|(AIRSPACE|FIR|AD)\s+(IS\s+)?(CLSD|CLOSED)|CLSD TO/.test(text)) review.push({ ...base, location: loc, text: n.text.slice(0, 600) });
  }
  return { notices, review };
}

export async function fetchNotams({ env = process.env.FAA_NMS_ENV, base, spacing } = {}) {
  const id = (process.env.FAA_CLIENT_ID || '').trim(), secret = (process.env.FAA_CLIENT_SECRET || '').trim();
  if (!HOSTS[env]) throw new Error('FAA_NMS_ENV must be "test" or "production"');
  if (!id || !secret) throw new Error('FAA_CLIENT_ID or FAA_CLIENT_SECRET is not set');
  const host = base || HOSTS[env], wait = spacing ?? SPACING[env];
  const auth = await fetch(`${host}/v1/auth/token`, { method: 'POST', redirect: 'error', headers: { authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials', signal: AbortSignal.timeout(30000) });
  if (!auth.ok) throw new Error(`Sign-in failed: HTTP ${auth.status}`);              // never echo the reply: it can hold account details
  const token = (await auth.json()).access_token;
  if (!token) throw new Error('Sign-in reply had no token');
  const features = [], counts = {};
  for (const loc of LOCATIONS) {
    await sleep(wait);
    const res = await fetch(`${host}/nmsapi/v1/notams?location=${loc}`, { redirect: 'error', headers: { authorization: `Bearer ${token}`, nmsResponseFormat: 'GEOJSON' }, signal: AbortSignal.timeout(45000) });
    if (!res.ok) throw new Error(`Notices for ${loc}: HTTP ${res.status}`);
    const list = (await res.json())?.data?.geojson;
    if (!Array.isArray(list)) throw new Error(`Notices for ${loc}: unexpected reply`);
    counts[loc] = list.length; features.push(...list);
  }
  if (!counts.ZMA) throw new Error('No notices at all for Miami Center, which is not believable');
  return { features, counts };
}

// Test run: records whether it worked and what was understood. The page does not read this file.
export async function testRun(dir, zones, options) {
  let out;
  try {
    const { features, counts } = await fetchNotams(options), parsed = parseNotams(features, zones);
    const missed = features.map((f) => f?.properties?.coreNOTAMData?.notam?.text || '').filter((t) => /\bW-?\s?(174|465|168)/i.test(t) && !parsed.notices.some((n) => zonesIn(t.toUpperCase()).includes(n.zone)));
    out = { note: 'Connection test against a pre-production system. May contain test notices. Not for use.', ran: new Date().toISOString(), ok: true, counts, notices: parsed.notices, review: parsed.review.length, notUnderstood: missed.slice(0, 10).map((t) => t.slice(0, 200)) };
  } catch (e) { out = { note: 'Connection test', ran: new Date().toISOString(), ok: false, error: e.message }; }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'notams-test.json'), JSON.stringify(out, null, 1));
  console.log(out.ok ? `Test worked: ${JSON.stringify(out.counts)}, ${out.notices.length} zone activations` : `Test failed: ${out.error}`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (process.env.FAA_NMS_ENV !== 'test') { console.log('NOTAM test is off.'); process.exit(0); }
  const { DATA_DIR } = await import('./collect.js');
  const map = JSON.parse(await fs.readFile(new URL('../public/map.json', import.meta.url), 'utf8'));
  await testRun(DATA_DIR, map.zones.map((z) => z.name));
}
