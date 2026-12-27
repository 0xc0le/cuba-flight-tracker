// Writes clearly-labelled SIMULATED data so you can see the page before connecting a key.
import fs from 'node:fs/promises';
import { AIRPORTS } from './config.js';
import { analyze } from './analyze.js';
const D = 86400e3, H = 3600e3, now = Date.parse('2030-03-20T22:00:00Z');   // deliberately not a real period
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const plan = [
  ...[12, 14, 15, 17, 19, 21, 23].map((h, i) => ['AAL', 'AA', 'KMIA', 'MUHA', h, 9000 + i, 1]),
  ['DAL', 'DL', 'KMIA', 'MUHA', 16, 9100, 1], ['SWA', 'WN', 'KTPA', 'MUHA', 18, 9200, 1],
  ['AAL', 'AA', 'KMIA', 'MUHG', 15, 9010, 1], ['AAL', 'AA', 'KMIA', 'MUSC', 16, 9011, 1], ['AAL', 'AA', 'KMIA', 'MUCM', 17, 9012, 1],
  ['AAL', 'AA', 'KMIA', 'MUVR', 18, 9013, 3], ['AAL', 'AA', 'KMIA', 'MUCU', 20, 9014, 3],
  ['CMP', 'CM', 'MPTO', 'MUHA', 17, 9300, 1], ['CMP', 'CM', 'MPTO', 'MUHA', 2, 9301, 1], ['VIV', 'VB', 'MMUN', 'MUHA', 20, 9302, 1], ['AEA', 'UX', 'LEMD', 'MUHA', 1, 9303, 2],
];
for (const mode of ['normal', 'halt']) {
  const flights = [];
  for (let day = 60; day >= -1; day--) for (const [op, c, o, d, h, n, every] of plan) {
    if (day % every) continue;
    const t = Math.floor(now / D) * D - day * D + h * H + rnd() * 40 * 60e3;
    if (t > now + D) continue;
    const us = o[0] === 'K', left = day * D / D;
    let gone = rnd() < 0.05;
    if (mode === 'halt' && us) gone = left <= 1 || (left <= 9 && rnd() < (10 - left) / 11) || (op === 'DAL' && left <= 8);
    const past = t < now;
    flights.push({ id: `${n}-${day}`, ident: `${c}${n}`, op, o, oi: o.slice(1), d, sch: new Date(t).toISOString(), eta: new Date(t).toISOString(), off: null, on: past && !gone ? new Date(t).toISOString() : null, x: gone && us && rnd() < 0.8 ? 1 : 0 });
  }
  const cov = { from: new Date(now - 60 * D).toISOString(), through: new Date(now).toISOString(), gaps: [[new Date(now - 34 * D).toISOString(), new Date(now - 32.4 * D).toISOString()]] };
  const coverage = Object.fromEntries(Object.keys(AIRPORTS).map((k) => [k, cov]));
  await fs.writeFile(new URL(`../public/demo-${mode}.json`, import.meta.url), JSON.stringify(analyze({ flights, coverage, now, demo: true })));
}
