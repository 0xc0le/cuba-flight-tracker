import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseTfrs } from '../src/airspace.js';
const F = (key, ring, title) => ({ id: 'V_TFR_LOC.' + key, geometry: { type: 'Polygon', coordinates: [ring] }, properties: { NOTAM_KEY: key + '-1-FDC-F', TITLE: title, LAST_MODIFICATION_DATETIME: '202609281952', LEGAL: 'SECURITY' } });
const kw = [[-81.65777778, 24.49250002], [-81.60361111, 24.37444446], [-81.58694444, 24.38111113], [-81.65777778, 24.49250002]];
test('keeps nearby restrictions, merges parts, drops the rest', () => {
  const r = parseTfrs({ features: [F('6/5945', kw, 'Key West, FL'), F('6/5945', kw, 'Key West, FL'), F('6/2481', [[-149, 64], [-148, 64], [-148, 65]], 'Clear, AK')] });
  assert.equal(r.length, 1); assert.equal(r[0].id, '6/5945'); assert.equal(r[0].rings.length, 2); assert.equal(r[0].changed, '2026-09-28');
});
test('a broken or empty feed is an error, not "no restrictions"', () => { assert.throws(() => parseTfrs({})); assert.throws(() => parseTfrs({ features: [] })); });
test('every notice points at a known zone and has valid times', async () => {
  const j = async (f) => JSON.parse(await fs.readFile(new URL('../public/' + f, import.meta.url)));
  const names = (await j('map.json')).zones.map((z) => z.name), { checked, notices } = await j('notices.json');
  assert.ok(Date.parse(checked));
  for (const n of notices) { assert.ok(n.ring || names.includes(n.zone) || (n.bars === 'havana' && n.level === 'closed' && n.title), n.id); assert.ok(Date.parse(n.start) < Date.parse(n.end)); assert.ok(['warning', 'closed'].includes(n.level)); }
});
