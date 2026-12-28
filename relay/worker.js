// 1. Relay: airline positions near Florida and Cuba, for the flight tracker page.
// 2. Timer: starts the tracker's hourly update on GitHub. Needs a cron trigger (5 * * * *) and a secret named GITHUB_TOKEN.
const FEED = "https://api.adsb.lol/v2/point/25.4/-81.8/200";
const SITE = "https://0xc0le.github.io";
const AIRLINES = /^(AAL|ENY|RPA|JIA|PDT|DAL|EDV|SWA|JBU|UAL)\d/;
const START = "https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches";
let saved = null, savedAt = 0;

export default {
  async fetch(request) {
    const headers = { "content-type": "application/json", "access-control-allow-origin": SITE, "cache-control": "public, max-age=15" };
    if (request.method !== "GET") return new Response("{}", { status: 405, headers });
    if (!saved || Date.now() - savedAt > 20000) {
      try {
        const r = await fetch(FEED, { headers: { "user-agent": "cuba-flight-tracker" }, cf: { cacheTtl: 20, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error("feed " + r.status);
        const d = await r.json();
        const planes = d.ac
          .map((a) => ({ id: (a.flight || "").trim(), lat: a.lat, lon: a.lon, alt: a.alt_baro, speed: a.gs, track: a.track, age: a.seen_pos }))
          .filter((a) => AIRLINES.test(a.id) && a.lat != null && a.alt !== "ground");
        saved = JSON.stringify({ time: new Date(d.now || Date.now()).toISOString(), source: "adsb.lol (ODbL)", planes });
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
