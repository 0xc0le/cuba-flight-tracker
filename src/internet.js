// Cuba's internet traffic from Cloudflare Radar (free, CC BY-NC 4.0). Compares each hour with the same hour on earlier days.
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.RADAR_BASE || 'https://api.cloudflare.com/client/v4/radar';
const H = 3600e3;
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function summarize(result, now = Date.now()) {
  const s = result?.serie_0;
  if (!Array.isArray(s?.timestamps) || !Array.isArray(s.values) || s.timestamps.length < 96) throw new Error('Cloudflare sent too little traffic data');
  const updated = Math.min(now, Date.parse(result.meta?.lastUpdated) || now);
  const at = new Map();
  s.timestamps.forEach((t, i) => { const ms = Date.parse(t), v = Number(s.values[i]); if (ms + H <= updated && s.values[i] != null && Number.isFinite(v)) at.set(ms, v); });   // whole hours only
  const hours = [...at.keys()].sort((a, b) => a - b).slice(-168).map((t) => {
    const same = [1, 2, 3, 4, 5, 6, 7].map((d) => at.get(t - d * 24 * H)).filter((v) => v != null);
    return { t: new Date(t).toISOString(), v: at.get(t), typical: same.length >= 3 ? median(same) : null };
  });
  const last = hours.slice(-3), typ = last.reduce((x, h) => x + (h.typical ?? NaN), 0);
  const ratio = typ > 0 ? last.reduce((x, h) => x + h.v, 0) / typ : null;
  return { through: new Date(Date.parse(hours.at(-1).t) + H).toISOString(), ratio: ratio == null ? null : Math.round(ratio * 100) / 100, level: ratio == null ? 'unknown' : ratio < 0.5 ? 'drop' : ratio < 0.75 ? 'low' : 'normal', hours };
}

export async function collectInternet(dir) {
  const token = (process.env.CLOUDFLARE_RADAR_TOKEN || '').trim();
  const file = path.join(dir, 'internet.json');
  const old = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  const wait = Number(process.env.RADAR_RETRY_MS ?? 20000);
  const get = async (p) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(BASE + p, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
      if (res.ok) return (await res.json()).result;
      const why = await res.json().then((b) => (b.errors || []).map((e) => `${e.code} ${e.message}`).join('; ')).catch(() => '');
      if ((res.status !== 429 && res.status < 500) || attempt >= 3) throw new Error(`Cloudflare returned HTTP ${res.status}${why ? ` (${why.slice(0, 200)})` : ''}`);
      const asked = Number(res.headers.get('retry-after')) * 1000;
      await new Promise((r) => setTimeout(r, Math.min(asked > 0 ? asked : wait * 2 ** attempt, 90000)));   // 20s, 40s, 80s
    }
  };
  let out;
  try {
    if (!token) throw new Error('No Cloudflare token is set');
    out = { checked: new Date().toISOString(), ...summarize(await get('/http/timeseries?location=CU&dateRange=14d&aggInterval=1h&normalization=MIN0_MAX&format=json')) };
    out.outages = await get('/annotations/outages?location=CU&dateRange=28d&limit=5&format=json')
      .then((r) => (r.annotations || []).map((a) => ({ start: a.startDate, end: a.endDate || null, cause: a.outage?.outageCause || '', text: a.description || '', url: a.linkedUrl || '' })))
      .catch(() => old.outages || []);
  } catch (e) { out = { ...old, error: e.message, tried: new Date().toISOString() }; }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(out));
  if (out.error) throw new Error(out.error);
  console.log(`Cuba internet traffic: ${out.level}, ${out.ratio} of typical, through ${out.through}`);
}
