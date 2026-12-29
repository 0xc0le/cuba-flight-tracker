# Cuba SITREP

Tracks regular airline flights from the contiguous US into Cuba, charts the daily trend, and tells you when US service to Havana stops. No packages to install: plain Node 20+.

Data comes from FlightAware AeroAPI, which is the only thing you need an account for.

## Step 1: get an AeroAPI key

1. Create a FlightAware account and choose the **Personal** AeroAPI tier. It includes up to $5 of free usage a month.
2. Create an API key in the AeroAPI portal and keep it private. It never goes in the code.

### Staying inside the free $5

- The app stops at **$4.50** a month. You can lower that with `MONTHLY_BUDGET_USD`, but not raise it past $4.75.
- Before each run it asks FlightAware what your account has spent this month, across all your keys. That check is free. If it fails, no paid requests are made.
- The limit is checked before every paid request, including retries. A simulated busy month came to $4.33 at $0.005 per result page.
- If spending runs ahead of the calendar, it drops to Havana landings only.
- If the limit is reached, updates stop until next month and the page says its data is out of date.
- It can't control anything else that uses your FlightAware account, or a price change by FlightAware.

The Personal tier is for personal or academic use only, not business use.

## Step 2, option A: GitHub (free, no server)

1. Create a new **public** GitHub repository with a `main` branch.
2. In **Settings > Secrets and variables > Actions**, add a secret named `AEROAPI_KEY`.
3. In **Settings > Pages**, set the source to **GitHub Actions**.
4. Push this folder's contents to `main`, including the hidden `.github` folder:

   ```
   git init -b main && git add . && git commit -m "Flight tracker"
   git remote add origin https://github.com/YOU/REPO.git
   git push -u origin main
   ```
5. In **Actions**, open "Track flights and publish" and press **Run workflow**. The first run takes a few minutes and loads about the last 10 days.

Your page is at `https://YOU.github.io/REPO/`. It then updates about every hour (change `cron` in `.github/workflows/track.yml`; spending stays paced and capped either way). GitHub can start scheduled runs late, sometimes by hours. The page shows "Data out of date" after 14 hours without an update, and **Run workflow** forces one. The page and collected data are public; the key is not.

## Step 2, option B: your own server or a container host

Steadier timing. Use a host with a persistent disk mounted at `/data`, or history is lost on restart.

```
docker build -t cuba-flights .
docker run -d --restart unless-stopped -p 8080:8080 -v cuba-data:/data -e AEROAPI_KEY=your-key cuba-flights
```

Without Docker: `AEROAPI_KEY=your-key npm start`. Run a single copy only. Don't run options A and B together.

## Phone alerts (optional)

Install the free ntfy app, subscribe to a long random topic name, and set `NTFY_TOPIC` to it (a repository secret in option A, an environment variable in option B). You get a push when the status changes. Anyone who knows the topic name can read it. `ALERT_WEBHOOK_URL` works for Slack-style webhooks.

## What the statuses mean

| Status | Rule, for regular US arrivals in Havana |
|---|---|
| Ceased | None for 72 hours |
| Halted | None for 24 hours |
| Sharp drop | Last 24 hours below 50% of a typical day |
| Reduced | 7-day average below 75% of a typical day |

A typical day is the median full day in the 4 weeks before the latest landing. The rules, airlines and airports are all in `src/config.js`.

## Airspace map

- **Zone outlines** (`public/map.json`) are the FAA's permanent warning and restricted areas, saved on Dec 27, 2026. They rarely change.
- **Temporary restrictions** refresh on every run from the FAA's public feed. This is free and needs no key.
- **Activation notices** (`public/notices.json`) are updated by a scheduled Claude task that reads news reports. To edit by hand, add each notice with its zone, UTC start and end, and update `checked`. If `checked` is over a day old, the page says the status is unknown. Set `level` to `closed` only if a notice actually bars airlines.

## Live planes

The map shows tracked Havana flights and other aircraft in the air, using adsb.lol positions passed through a small Cloudflare Worker (`relay/worker.js`). The Worker's address is `RELAY` in `public/airspace.js`. Plane positions and flown paths come from adsb.lol, which allows 500 requests a day without a key. Save a free key in the Worker as the secret `ADSBLOL_KEY` for a separate allowance. `public/fir.json` is the Havana flight region outline from the [VATSpy Data Project](https://github.com/vatsimnetwork/vatspy-data-project) (CC BY-SA 4.0), shaded while a notice bars US airlines. If the site moves to its own domain, change `SITE` in the Worker to match, or browsers will block the positions.

## Cuba's internet traffic

Hourly traffic from Cloudflare Radar, compared with the median for the same hour over the previous 7 days. Below 75% is "Below normal" and below 50% is "Sharp drop", based on the latest 3 full hours. It needs a free Cloudflare token (Account > Radar > Read) in `CLOUDFLARE_RADAR_TOKEN`. The data is licensed CC BY-NC 4.0, so non-commercial use only.

## Betting odds

`src/markets.js` finds open Polymarket questions about US military action against Cuba and saves their odds and past week at each run. While the page is open, `public/markets.js` also reads Polymarket's public live price feed in the visitor's browser. Both are read only and need no key. New markets are picked up automatically. Odds never affect the flight status.

## Alerts and timeline

`public/alerts.json` (State Department level, embassy alerts) and `public/events.json` (timeline) are updated by a scheduled Claude task, along with the airspace notices. Timeline entries are marked "Officially confirmed" or "Reported by news media". `node src/rebuild.js` rebuilds the dashboard from saved data without any paid requests.

## Limits worth knowing

- History starts about 10 days before your first run. Older data isn't available on this tier.
- Only flights **into** Cuba are counted, to halve the cost. Return flights are not tracked.
- Havana is checked every run; the other five airports once a day.
- FlightAware doesn't flag every cancellation, so the status relies on actual landings.
- A provider outage could look like a halt. The page shows whether flights from other countries are still landing. If those are also zero, confirm before relying on it.
- Update `public/events.json` by hand to add numbered markers to the chart.

## Preview and tests

`npm start` without a key, then open `/?demo=normal` or `/?demo=halt` for simulated data. Run `npm test` for the tests.
- **Satellite pictures** (`public/sat.js`) come straight from NASA GIBS in the visitor's browser: free, no key. The same file is used in taiwan-tracker.
