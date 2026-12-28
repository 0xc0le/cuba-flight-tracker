// Relay: airline positions near Florida and Cuba, for the flight tracker page.
const FEED = "https://api.adsb.lol/v2/point/25.4/-81.8/200";
const SITE = "https://0xc0le.github.io";
const AIRLINES = /^(AAL|ENY|RPA|JIA|PDT|DAL|EDV|SWA|JBU|UAL)\d/;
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
};
