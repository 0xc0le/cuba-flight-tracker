// Refreshes FAA temporary flight restrictions near Cuba from the FAA's public feed. No key, no cost.
import fs from 'node:fs/promises';
import path from 'node:path';

const URL_ = process.env.TFR_URL || 'https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&maxFeatures=1000&outputFormat=application/json&srsname=EPSG:4326';
const BOX = [-86, 19, -73.5, 27.2];
const near = ([x, y]) => x >= BOX[0] && x <= BOX[2] && y >= BOX[1] && y <= BOX[3];
const round = (n) => Math.round(n * 1000) / 1000;

export function parseTfrs(geo) {
  if (!Array.isArray(geo?.features)) throw new Error('Unexpected reply from the FAA restrictions feed');
  if (geo.features.length === 0) throw new Error('The FAA restrictions feed came back empty');   // nationwide list is never empty
  const by = new Map();
  for (const f of geo.features) {
    const g = f.geometry, p = f.properties || {};
    const rings = (g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((c) => c[0]) : []).filter((r) => r.some(near));
    if (!rings.length) continue;
    const id = String(p.NOTAM_KEY || f.id || '').replace(/^V_TFR_LOC\./, '').split('-')[0];
    const m = String(p.LAST_MODIFICATION_DATETIME || '');
    const t = by.get(id) || { id, title: p.TITLE || '', type: p.LEGAL || '', changed: /^\d{8}/.test(m) ? `${m.slice(0, 4)}-${m.slice(4, 6)}-${m.slice(6, 8)}` : null, rings: [] };
    t.rings.push(...rings.map((r) => r.map(([x, y]) => [round(x), round(y)])));
    by.set(id, t);
  }
  return [...by.values()];
}

// On failure the previous file is kept, so the page can show how old it is.
export async function collectAirspace(dir) {
  const res = await fetch(URL_, { headers: { accept: 'application/json', 'user-agent': 'cuba-flight-tracker' }, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`FAA restrictions feed: HTTP ${res.status}`);
  const tfrs = parseTfrs(await res.json());
  await fs.mkdir(dir, { recursive: true });
  const f = path.join(dir, 'airspace.json');
  await fs.writeFile(f + '.tmp', JSON.stringify({ checked: new Date().toISOString(), tfrs }));
  await fs.rename(f + '.tmp', f);
  console.log(`FAA restrictions near Cuba: ${tfrs.length}`);
}
