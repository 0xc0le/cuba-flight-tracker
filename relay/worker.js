// 1. Relay: aircraft in the air near Florida and Cuba, and the path a chosen aircraft has flown, for the flight tracker page.
//    With ?area=mideast: military aircraft over the Middle East only, for that tracker's map.
// 2. Timer: starts updates on GitHub. Needs the secret GITHUB_TOKEN, allowed to run Actions in all four repos, and two cron triggers:
//    5 * * * *           every hour: Cuba flights, Taiwan and Middle East data, and Telegram alerts
//    20,35,50 * * * *    in between: Telegram alerts only
// Positions and flown paths come from adsb.lol. A free key (secret ADSBLOL_KEY) gives this Worker its own daily allowance;
// without one it shares 500 requests a day with everyone else on the same Cloudflare address.
// Two overlapping circles cover the Florida Straits and all of Cuban airspace. A separate list of military aircraft, asked for
// every other minute, fills in the rest of the map (north Florida, the Bahamas, Haiti).
const AREAS = [[24.5, -82.5], [21, -77]];
const EDGE = [-90, 16, -69, 31];
const GULF = [22, 9, 68, 44];                                         // the Middle East map: west, south, east, north
const EVERY = 60000;                                                  // each refresh costs two requests, or three with the military list
const SITE = "https://cuba.monitoringsituations.xyz", SITE2 = "https://middleeast.monitoringsituations.xyz";
const start = (repo, file) => `https://api.github.com/repos/0xc0le/${repo}/actions/workflows/${file}/dispatches`;
const START = start("cuba-flight-tracker", "track.yml"), ALERTS = start("monitoring-situations", "alerts.yml"), TAIWAN = start("taiwan-tracker", "update.yml"), MIDEAST = start("mideast-tracker", "update.yml");
const AGENT = { "user-agent": "cuba-flight-tracker (https://0xc0le.github.io/cuba-flight-tracker/)" };
let saved = null, savedAt = 0, busy = 0, resumeAt = 0, keyRefused = 0, mil = [], milAt = 0, gulf = [], listAt = 0;   // listAt: when the military list last arrived
const last = AREAS.map(() => ({ reply: "none yet", at: 0, data: null })), PATIENCE = 25000;   // adsb.lol can take many seconds when busy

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
  const r = await ask("https://api.adsb.lol/v2/mil", env, { cacheTtlByStatus: { "200-299": 55, "300-599": 0 }, cacheEverything: true }, PATIENCE);
  if (!r.ok) return;
  const list = (await r.json()).ac;
  if (!Array.isArray(list)) return;
  const all = list.map((a) => a.lat == null && a.lastPosition ? { ...a, ...a.lastPosition } : a), here = ([w, s, e, n]) => all.filter((a) => a.lon > w && a.lat > s && a.lon < e && a.lat < n).map((a) => ({ ...a, dbFlags: (a.dbFlags || 0) | 1, at: Date.now() - (a.seen_pos || 0) * 1000 }));
  mil = here(EDGE); gulf = here(GULF); listAt = Date.now();
}

// The Middle East map uses the same list, so it adds no other request. Sent without IDs or callsigns.
async function mideast(env) {
  const t = Date.now();
  if (t - milAt >= 110000 && t >= resumeAt) await military(env).catch(() => {});
  // Another visitor's request may be fetching the first list: wait for it to arrive.
  else while (!listAt && t >= resumeAt && Date.now() - milAt < 26000 && Date.now() - t < 26000) await new Promise((r) => setTimeout(r, 250));
  if (!listAt || Date.now() - listAt > 300000) return null;
  const planes = gulf.map((a) => ({ type: a.t || "", lat: +a.lat.toFixed(3), lon: +a.lon.toFixed(3), alt: a.alt_baro, speed: a.gs, track: a.track, age: Math.round((Date.now() - a.at) / 1000) })).filter((a) => a.alt !== "ground" && a.age < 600);
  return JSON.stringify({ time: new Date(listAt).toISOString(), source: "adsb.lol", planes });
}

async function area([lat, lon], env, mem) {
  const t0 = Date.now(), took = () => ` in ${((Date.now() - t0) / 1000).toFixed(1)} s`;
  let r, d;
  try { r = await ask(`https://api.adsb.lol/v2/point/${lat}/${lon}/250`, env, { cacheTtlByStatus: { "200-299": 55, "300-599": 0 }, cacheEverything: true }, PATIENCE); }
  catch (e) { mem.reply = "no answer (" + e.name + ")" + took(); throw e; }
  mem.reply = "HTTP " + r.status + took();
  if (r.status === 429) resumeAt = Date.now() + Math.min(Math.max(Number(r.headers.get("retry-after")) || 0, 120), 900) * 1000;
  if (!r.ok) throw new Error("feed " + r.status);
  try { d = await r.json(); } catch (e) { mem.reply += ", reply cut off (" + e.name + ")"; throw e; }
  mem.reply = "HTTP " + r.status + took();
  if (!Array.isArray(d.ac)) { mem.reply += ", unexpected reply"; throw new Error("unexpected reply"); }
  mem.data = d; mem.at = Date.now();
}

async function refresh(env, ready) {
  if (Date.now() < resumeAt) throw new Error("resting");              // told to slow down, so wait
  const areas = AREAS.map((a, i) => area(a, env, last[i])), all = Promise.allSettled([...areas, military(env)]);
  let done = false; all.then(() => { done = true; });
  await Promise.any(areas).catch(() => { throw new Error("no feed"); });
  await Promise.race([all, new Promise((r) => setTimeout(r, 3000))]);  // one slow circle must not hold up the rest
  build(); ready();
  if (!done) { await all; build(); }
}

// Puts together the newest reply for each circle, using the one before it for up to 2 minutes if a circle is late.
function build() {
  const now = Date.now(), ok = last.filter((m) => m.data && now - m.at < 120000).map((m) => ({ ...m.data, late: (now - m.at) / 1000 }));
  if (!ok.length) return;
  const seen = new Map();
  for (const d of ok) for (const x of d.ac) { const a = d.late > 5 && x.seen_pos != null ? { ...x, seen_pos: x.seen_pos + d.late } : x; if (!seen.has(a.hex) || (a.seen_pos ?? 99) < (seen.get(a.hex).seen_pos ?? 99)) seen.set(a.hex, a); }
  for (const a of mil) { const age = (Date.now() - a.at) / 1000; if (age < 600 && !(seen.get(a.hex)?.seen_pos <= age)) seen.set(a.hex, { ...a, seen_pos: Math.round(age) }); }
  const planes = [];
  for (const a of seen.values()) {
    const flags = a.dbFlags || 0, call = (a.flight || "").trim(), airline = /^[A-Z]{3}\d/.test(call);
    if (a.lat == null || a.lon == null || a.alt_baro === "ground" || a.seen_pos > (flags & 1 ? 600 : 120)) continue;
    if (flags & 12 && !airline && !(flags & 1)) continue;                             // the owner has asked trackers not to show it
    // Private aircraft are sent without a name or an ID, so the page cannot look up who they are or where they have been.
    const kind = flags & 1 ? "military" : airline ? "airline" : "private";
    planes.push({ id: kind === "airline" ? call : "", hex: kind !== "private" && /^[0-9a-f]{6}$/.test(a.hex) ? a.hex : "", kind, type: a.t || "", lat: a.lat, lon: a.lon, alt: a.alt_baro, speed: a.gs, track: a.track, age: a.seen_pos });
  }
  saved = JSON.stringify({ time: new Date(Math.max(...ok.map((d) => d.now || 0)) || now).toISOString(), source: "adsb.lol", partial: ok.length < AREAS.length, planes });
  savedAt = now;
}
// first: positions are ready to send. done: the slower replies are in too.
// Cloudflare can cancel a visitor's request at any time, and one request must not await another's work. So a second visitor
// watches for the new positions instead, and a refresh that never finished stops blocking others after 28 seconds.
const working = () => Date.now() - busy < 28000;
function update(env) {
  const t = Date.now();
  if (working()) {
    const first = (async () => {
      while (working() && savedAt < t && Date.now() - t < 26000) await new Promise((r) => setTimeout(r, 250));
      if (savedAt < t) throw new Error("no feed");
    })();
    return { first, done: first };
  }
  busy = t;
  let ready; const early = new Promise((r) => { ready = r; }), done = refresh(env, ready).finally(() => { if (busy === t) busy = 0; });
  done.catch(() => {});
  return { done, first: Promise.race([early, done]) };
}

export default {
  async fetch(request, env, ctx) {
    const headers = { "content-type": "application/json", "access-control-allow-origin": SITE, "cache-control": "public, max-age=15" };
    const fail = (status, error, detail) => new Response(JSON.stringify({ error, detail }), { status, headers: { ...headers, "cache-control": "no-store" } });
    if (request.method !== "GET") return new Response("{}", { status: 405, headers });

    // Setup check: says what works, never what the keys are.
    const query = new URL(request.url).searchParams;
    if (query.has("status")) {
      await update(env).done.catch(() => {});
      const g = env?.GITHUB_TOKEN ? await fetch(START.replace("/dispatches", ""), { headers: { ...AGENT, authorization: "Bearer " + env.GITHUB_TOKEN.trim(), accept: "application/vnd.github+json" }, cf: { cacheTtl: 0 }, signal: AbortSignal.timeout(8000) }).then((r) => "HTTP " + r.status, () => "no answer") : "not set";
      return new Response(JSON.stringify({
        version: 10, adsbKey: !env?.ADSBLOL_KEY ? "not set" : keyRefused ? "refused by adsb.lol" : "set", positions: last.map((m) => m.reply), militaryOnMap: mil.length, militaryMideast: gulf.length, resting: Date.now() < resumeAt,
        positionsAge: savedAt ? Math.round((Date.now() - savedAt) / 1000) + " s" : "none", githubKey: g === "HTTP 200" ? "accepted" : g,
      }, null, 1), { headers: { ...headers, "cache-control": "no-store" } });
    }

    if (query.get("area") === "mideast") {
      headers["access-control-allow-origin"] = SITE2;
      const body = await mideast(env);
      return body ? new Response(body, { headers }) : fail(Date.now() < resumeAt ? 429 : 502, "Live positions unavailable");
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
    if (saved && age < 150000) { if (!working()) ctx?.waitUntil(update(env).done.catch(() => {})); return new Response(saved, { headers }); }
    const job = update(env); ctx?.waitUntil(job.done.catch(() => {}));      // finishes even if the visitor leaves, so the next one is quick
    try { await job.first; } catch (e) { if (!saved || Date.now() - savedAt > 180000) return fail(Date.now() < resumeAt ? 429 : 502, "Live positions unavailable", last.map((m) => m.reply).join("; ")); }
    return new Response(saved, { headers });
  },

  // Runs only on the timer. Visitors to the Worker's address cannot start an update.
  async scheduled(event, env) {
    if (!env.GITHUB_TOKEN) throw new Error("The GITHUB_TOKEN secret is not set");
    // One that fails must not stop the others.
    const jobs = !event.cron || event.cron.startsWith("5 ") ? [START, TAIWAN, MIDEAST, ALERTS] : [ALERTS], failed = [];
    for (const url of jobs) {
      const r = await fetch(url, {
        method: "POST",
        headers: { authorization: "Bearer " + env.GITHUB_TOKEN.trim(), accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "cuba-flight-tracker" },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(15000),
      }).catch(() => ({ ok: false, status: "no answer" }));
      if (!r.ok) failed.push(`${url.split("/")[5]}: ${r.status}`);
    }
    if (failed.length) throw new Error("GitHub refused to start: " + failed.join(", "));
    console.log("Started " + jobs.length);
  },
};
