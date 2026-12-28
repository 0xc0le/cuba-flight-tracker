// Rebuilds the dashboard summary from saved data. Makes no requests and costs nothing.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './collect.js';
import { analyze } from './analyze.js';
const read = async (f) => JSON.parse(await fs.readFile(path.join(DATA_DIR, f), 'utf8'));
const old = await read('summary.json'), state = await read('state.json');
const out = analyze({ flights: await read('flights.json'), coverage: state.coverage, now: Date.parse(old.generated) });
await fs.writeFile(path.join(DATA_DIR, 'summary.json'), JSON.stringify({ ...out, missed: old.missed || [] }));
