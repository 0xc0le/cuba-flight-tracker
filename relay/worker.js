// 1. Relay: aircraft in the air near Florida and Cuba, and the path a chosen aircraft has flown, for the flight tracker page.
// 2. Timer: starts the tracker's hourly update on GitHub. Needs a cron trigger (5 * * * *) and a secret named GITHUB_TOKEN.
// Four overlapping circles cover the map. Positions come from adsb.fi (1 request a second, no daily limit).
// adsb.lol (500 requests a day) supplies flown paths, and positions only when adsb.fi fails.
const AREAS = [[26.28, -76.49], [26.7, -84.77], [20.62, -74.83], [20.64, -82.75]];
const BACKUP = [[24.5, -82.5], [21, -77]];                              // still covers all of Cuban airspace
const SITE = "https://0xc0le.github.io";
const START = "https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches";
const AGENT = { "user-agent": "cuba-flight-tracker (https://0xc0le.github.io/cuba-flight-tracker/)" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let saved = null, savedAt = 0, busy = null, triedBackup = 0;

async function area(url, ttl) {
  const r = await fetch(url, { headers: AGENT, cf: { cacheTtl: ttl, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("feed " + r.status);
  const d = await r.json();
  if (!Array.isArray(d.ac)) throw new Error("unexpected reply");
  return d;
}

async function refresh() {
  let source = "adsb.fi", ok = [];
  for (const [i, [lat, lon]] of AREAS.entries()) {
    if (i) await wait(1100);
    try { ok.push(await area(`https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/250`, 25)); }
    catch (e) { if (!i) break; }                                      // first one down: go straight to the backup
  }
  let need = AREAS.length;
  if (!ok.length && Date.now() - triedBackup > 150000) {              // slower, to stay inside the daily limit
    triedBackup = Date.now(); source = "adsb.lol"; need = BACKUP.length;
    const got = await Promise.allSettled(BACKUP.map(([lat, lon]) => area(`https://api.adsb.lol/v2/point/${lat}/${lon}/250`, 120)));
    ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  }
  if (!ok.length) throw new Error("no feed");
  const seen = new Map();
  for (const d of ok) for (const a of d.ac) if (!seen.has(a.hex) || (a.seen_pos ?? 99) < (seen.get(a.hex).seen_pos ?? 99)) seen.set(a.hex, a);
  const planes = [];
  for (const a of seen.values()) {
    const flags = a.dbFlags || 0, call = (a.flight || "").trim(), airline = /^[A-Z]{3}\d/.test(call);
    if (a.lat == null || a.lon == null || a.alt_baro === "ground" || a.seen_pos > 60) continue;
    if (flags & 12 && !airline) continue;                             // the owner has asked trackers not to show it
    // Private aircraft are sent without a name or an ID, so the page cannot look up who they are or where they have been.
    const kind = flags & 1 ? "military" : airline ? "airline" : "private";
    planes.push({ id: kind === "airline" ? call : "", hex: kind !== "private" && /^[0-9a-f]{6}$/.test(a.hex) ? a.hex : "", kind, type: a.t || "", lat: a.lat, lon: a.lon, alt: a.alt_baro, speed: a.gs, track: a.track, age: a.seen_pos });
  }
  saved = JSON.stringify({ time: new Date(ok[0].now || Date.now()).toISOString(), source, partial: ok.length < need, planes });
  savedAt = Date.now();
}
const update = () => busy || (busy = refresh().finally(() => { busy = null; }));

export default {
  async fetch(request, env, ctx) {
    const headers = { "content-type": "application/json", "access-control-allow-origin": SITE, "cache-control": "public, max-age=15" };
    const fail = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { ...headers, "cache-control": "no-store" } });
    if (request.method !== "GET") return new Response("{}", { status: 405, headers });

    // The path one aircraft has flown today, passed straight through.
    const hex = new URL(request.url).searchParams.get("path");
    if (hex !== null) {
      if (!/^[0-9a-f]{6}$/.test(hex)) return fail(400, "Unknown aircraft");
      for (const kind of ["full", "recent"]) {
        try {
          const r = await fetch(`https://api.adsb.lol/1/trace/${kind}/${hex}`, { headers: AGENT, cf: { cacheTtlByStatus: { "200-299": 120, "404": 120, "429": 60, "500-599": 0 }, cacheEverything: true }, signal: AbortSignal.timeout(10000) });
          if (r.ok) return new Response(r.body, { headers: { ...headers, "cache-control": "public, max-age=60" } });
          if (r.status === 429) return fail(429, "Daily limit reached");
        } catch (e) { /* try the shorter one */ }
      }
      return fail(404, "No path recorded");
    }

    const age = Date.now() - savedAt;
    if (saved && age < 25000) return new Response(saved, { headers });
    if (saved && age < 90000) { ctx.waitUntil(update().catch(() => {})); return new Response(saved, { headers }); }
    try { await update(); } catch (e) { if (!saved || Date.now() - savedAt > 180000) return fail(502, "Live positions unavailable"); }
    return new Response(saved, { headers });
  },

  // Runs only on the timer. Visitors to the Worker's address cannot start an update.
  async scheduled(event, env) {
    if (!env.GITHUB_TOKEN) throw new Error("The GITHUB_TOKEN secret is not set");
    const r = await fetch(START, {
      method: "POST",
      headers: { authorization: "Bearer " + env.GITHUB_TOKEN.trim(), accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "cuba-flight-tracker" },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error("GitHub refused to start the update: HTTP " + r.status);
    console.log("Update started");
  },
};
