// Free sources, kept apart from FlightAware so they never touch its budget.
import { DATA_DIR } from './collect.js';
import { collectAirspace } from './airspace.js';
import { collectInternet } from './internet.js';
import { collectMarkets } from './markets.js';
import { pathToFileURL } from 'node:url';

export async function collectExtras() {
  const r = await Promise.allSettled([collectAirspace(DATA_DIR), collectInternet(DATA_DIR), collectMarkets(DATA_DIR)]);
  const bad = r.filter((x) => x.status === 'rejected').map((x) => x.reason.message);
  bad.forEach((m) => console.error(m));
  return bad;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await collectExtras();
