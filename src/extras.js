// Free sources, kept apart from FlightAware so they never touch its budget.
import { DATA_DIR } from './collect.js';
import { collectAirspace } from './airspace.js';
import { collectInternet } from './internet.js';
import { collectMarkets } from './markets.js';
import { collectTravel } from './travel.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function travel(dir) {
  const file = path.join(dir, 'travel.json'), old = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  const { out, bad } = await collectTravel(old, { places: { Cuba: 'Cuba' }, embassy: 'https://cu.usembassy.gov/category/alert/feed/', agent: 'cuba-flight-tracker (https://github.com/0xc0le/cuba-flight-tracker)' });
  await fs.writeFile(file, JSON.stringify(out, null, 1) + '\n');
  if (bad.length) throw new Error(bad.join('. '));
  console.log(`Travel advice: Cuba level ${out.places.Cuba.level}, ${out.alerts.length} embassy alerts`);
}

export async function collectExtras() {
  const r = await Promise.allSettled([collectAirspace(DATA_DIR), collectInternet(DATA_DIR), collectMarkets(DATA_DIR), travel(DATA_DIR)]);
  const bad = r.filter((x) => x.status === 'rejected').map((x) => x.reason.message);
  bad.forEach((m) => console.error(m));
  return bad;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await collectExtras();
