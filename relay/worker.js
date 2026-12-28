// 1. Relay: aircraft in the air near Florida and Cuba, for the flight tracker page.
// 2. Timer: starts the tracker's hourly update on GitHub. Needs a cron trigger (5 * * * *) and a secret named GITHUB_TOKEN.
// Two overlapping circles cover the Florida Straits and all of Cuban airspace.
const FEEDS = ["https://api.adsb.lol/v2/point/24.5/-82.5/250", "https://api.adsb.lol/v2/point/21/-77/250"];
const SITE = "https://0xc0le.github.io";
const START = "https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches";
let saved = null, savedAt = 0;

export default {
  async fetch(request) {
    const headers = { "content-type": "application/json", "access-control-allow-origin": SITE, "cache-control": "public, max-age=15" };
    if (request.method !== "GET") return new Response("{}", { status: 405, headers });
    if (!saved || Date.now() - savedAt > 20000) {
      try {
        const got = await Promise.allSettled(FEEDS.map(async (u) => {
          const r = await fetch(u, { headers: { "user-agent": "cuba-flight-tracker" }, cf: { cacheTtl: 20, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
          if (!r.ok) throw new Error("feed " + r.status);
          return r.json();
        }));
        const ok = got.filter((g) => g.status === "fulfilled" && Array.isArray(g.value.ac)).map((g) => g.value);
        if (!ok.length) throw new Error("no feed");
        const seen = new Map();
        for (const d of ok) for (const a of d.ac) if (!seen.has(a.hex)) seen.set(a.hex, a);
        const planes = [];
        for (const a of seen.values()) {
          const flags = a.dbFlags || 0, call = (a.flight || "").trim(), airline = /^[A-Z]{3}\d/.test(call);
          if (a.lat == null || a.lon == null || a.alt_baro === "ground" || a.seen_pos > 60) continue;
          if (flags & 12 && !airline) continue;                       // the owner has asked trackers not to show it
          // Only airline-style callsigns are passed on. Private and military aircraft are sent without a name.
          const kind = flags & 1 ? "military" : airline ? "airline" : "private";
          planes.push({ id: kind === "airline" ? call : "", kind, type: a.t || "", lat: a.lat, lon: a.lon, alt: a.alt_baro, speed: a.gs, track: a.track, age: a.seen_pos });
        }
        saved = JSON.stringify({ time: new Date(ok[0].now || Date.now()).toISOString(), source: "adsb.lol (ODbL)", partial: ok.length < FEEDS.length, planes });
        savedAt = Date.now();
      } catch (e) {
        return new Response(JSON.stringify({ error: "Live positions unavailable" }), { status: 502, headers: { ...headers, "cache-control": "no-store" } });
      }
    }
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
