// 1. Relay: aircraft in the air near Florida and Cuba, and the path a chosen aircraft has flown, for the flight tracker page.
// 2. Timer: starts the tracker's hourly update on GitHub. Needs a cron trigger (5 * * * *) and a secret named GITHUB_TOKEN.
// Positions and flown paths come from adsb.lol. A free key (secret ADSBLOL_KEY) gives this Worker its own daily allowance;
// without one it shares 500 requests a day with everyone else on the same Cloudflare address.
// Two overlapping circles cover the Florida Straits and all of Cuban airspace. A separate list of military aircraft, asked for
// every other minute, fills in the rest of the map (north Florida, the Bahamas, Haiti).
const AREAS = [[24.5, -82.5], [21, -77]];
const EDGE = [-90, 16, -69, 31];
const EVERY = 60000;                                                  // each refresh costs two requests, or three with the military list
const SITE = "https://0xc0le.github.io";
const START = "https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches";
const AGENT = { "user-agent": "cuba-flight-tracker (https://0xc0le.github.io/cuba-flight-tracker/)" };
let saved = null, savedAt = 0, busy = null, resumeAt = 0, keyRefused = 0, lastReply = "none yet", mil = [], milAt = 0;

// Asks adsb.lol with the key. If the key itself is refused, carries on without it for 10 minutes.
async function ask(url, env, cf, ms) {
  const key = (env?.ADSBLOL_KEY || "").trim(), useKey = key && Date.now() - keyRefused > 600000;
  const go = (headers) => fetch(url, { headers, cf, signal: AbortSignal.timeout(ms) });
  let r = await go(useKey ? { ...AGENT, "x-api-key": key } : AGENT);
  if (useKey && (r.status === 401 || r.status === 403)) { keyRefused = Date.now(); r = await go(AGENT); }
  return r;
}

// Military aircraft on the map. One that drops out of coverage stays at its last known position for up to 10 minutes.
async function military(env) {
  if (Date.now() - milAt < 110000) return;
  milAt = Date.now();
  const r = await ask("https://api.adsb.lol/v2/mil", env, { cacheTtlByStatus: { "200-299": 55, "300-599": 0 }, cacheEverything: true }, 8000);
  if (!r.ok) return;
  const list = (await r.json()).ac;
  if (Array.isArray(list)) mil = list.map((a) => a.lat == null && a.lastPosition ? { ...a, ...a.lastPosition } : a)
    .filter((a) => a.lon > EDGE[0] && a.lat > EDGE[1] && a.lon < EDGE[2] && a.lat < EDGE[3]).map((a) => ({ ...a, dbFlags: (a.dbFlags || 0) | 1, at: Date.now() - (a.seen_pos || 0) * 1000 }));
}

async function area([lat, lon], env) {
  let r;
  try { r = await ask(`https://api.adsb.lol/v2/point/${lat}/${lon}/250`, env, { cacheTtlByStatus: { "200-299": 55, "300-599": 0 }, cacheEverything: true }, 8000); }
  catch (e) { lastReply = "no answer (" + e.name + ")"; throw e; }
  lastReply = "HTTP " + r.status;
  if (r.status === 429) resumeAt = Date.now() + Math.min(Math.max(Number(r.headers.get("retry-after")) || 0, 120), 900) * 1000;
  if (!r.ok) throw new Error("feed " + r.status);
  const d = await r.json();
  if (!Array.isArray(d.ac)) throw new Error("unexpected reply");
  return d;
}

async function refresh(env) {
  if (Date.now() < resumeAt) throw new Error("resting");              // told to slow down, so wait
  const [got] = await Promise.all([Promise.allSettled(AREAS.map((a) => area(a, env))), military(env).catch(() => {})]);
  const ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  if (!ok.length) throw new Error("no feed");
  const seen = new Map();
  for (const d of ok) for (const a of d.ac) if (!seen.has(a.hex) || (a.seen_pos ?? 99) < (seen.get(a.hex).seen_pos ?? 99)) seen.set(a.hex, a);
  for (const a of mil) { const age = (Date.now() - a.at) / 1000; if (age < 600 && !(seen.get(a.hex)?.seen_pos <= age)) seen.set(a.hex, { ...a, seen_pos: Math.round(age) }); }
  const planes = [];
  for (const a of seen.values()) {
    const flags = a.dbFlags || 0, call = (a.flight || "").trim(), airline = /^[A-Z]{3}\d/.test(call);
    if (a.lat == null || a.lon == null || a.alt_baro === "ground" || a.seen_pos > (flags & 1 ? 600 : 60)) continue;
    if (flags & 12 && !airline && !(flags & 1)) continue;                             // the owner has asked trackers not to show it
    // Private aircraft are sent without a name or an ID, so the page cannot look up who they are or where they have been.
    const kind = flags & 1 ? "military" : airline ? "airline" : "private";
    planes.push({ id: kind === "airline" ? call : "", hex: kind !== "private" && /^[0-9a-f]{6}$/.test(a.hex) ? a.hex : "", kind, type: a.t || "", lat: a.lat, lon: a.lon, alt: a.alt_baro, speed: a.gs, track: a.track, age: a.seen_pos });
  }
  saved = JSON.stringify({ time: new Date(ok[0].now || Date.now()).toISOString(), source: "adsb.lol", partial: ok.length < AREAS.length, planes });
  savedAt = Date.now();
}
const update = (env) => busy || (busy = refresh(env).finally(() => { busy = null; }));

export default {
  async fetch(request, env, ctx) {
    const headers = { "content-type": "application/json", "access-control-allow-origin": SITE, "cache-control": "public, max-age=15" };
    const fail = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { ...headers, "cache-control": "no-store" } });
    if (request.method !== "GET") return new Response("{}", { status: 405, headers });

    // Setup check: says what works, never what the keys are.
    const query = new URL(request.url).searchParams;
    if (query.has("status")) {
      await update(env).catch(() => {});
      const g = env?.GITHUB_TOKEN ? await fetch(START.replace("/dispatches", ""), { headers: { ...AGENT, authorization: "Bearer " + env.GITHUB_TOKEN.trim(), accept: "application/vnd.github+json" }, cf: { cacheTtl: 0 }, signal: AbortSignal.timeout(8000) }).then((r) => "HTTP " + r.status, () => "no answer") : "not set";
      return new Response(JSON.stringify({
        version: 6, adsbKey: !env?.ADSBLOL_KEY ? "not set" : keyRefused ? "refused by adsb.lol" : "set", positions: lastReply, militaryOnMap: mil.length, resting: Date.now() < resumeAt,
        positionsAge: savedAt ? Math.round((Date.now() - savedAt) / 1000) + " s" : "none", githubKey: g === "HTTP 200" ? "accepted" : g,
      }, null, 1), { headers: { ...headers, "cache-control": "no-store" } });
    }

    // The path one aircraft has flown today, passed straight through.
    const hex = query.get("path");
    if (hex !== null) {
      if (!/^[0-9a-f]{6}$/.test(hex)) return fail(400, "Unknown aircraft");
      for (const kind of ["full", "recent"]) {
        try {
          const r = await ask(`https://api.adsb.lol/1/trace/${kind}/${hex}`, env, { cacheTtlByStatus: { "200-299": 120, "300-599": 0 }, cacheEverything: true }, 10000);
          if (r.ok) return new Response(r.body, { headers: { ...headers, "cache-control": "public, max-age=60" } });
          if (r.status === 429) return fail(429, "Daily limit reached");
        } catch (e) { /* try the shorter one */ }
      }
      return fail(404, "No path recorded");
    }

    const age = Date.now() - savedAt;
    if (saved && age < EVERY) return new Response(saved, { headers });
    if (saved && age < 150000) { ctx.waitUntil(update(env).catch(() => {})); return new Response(saved, { headers }); }
    try { await update(env); } catch (e) { if (!saved || Date.now() - savedAt > 180000) return fail(Date.now() < resumeAt ? 429 : 502, "Live positions unavailable"); }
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
