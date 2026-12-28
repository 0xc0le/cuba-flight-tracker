import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const j = async (f) => JSON.parse(await fs.readFile(new URL('../public/' + f, import.meta.url)));
const day = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
test('timeline entries are complete, sourced and not in the future', async () => {
  const ev = await j('events.json'); assert.ok(Array.isArray(ev) && ev.length);
  for (const e of ev) { assert.ok(day(e.date) && Date.parse(e.date) <= Date.now() + 864e5, e.label); assert.ok(e.label && e.label.length <= 60 && e.detail && e.detail.length <= 260, e.label); if (e.time) { assert.match(e.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/, e.label); assert.equal(new Date(e.time).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), e.date, e.label); } assert.match(e.url, /^https:\/\//); assert.ok(['military', 'diplomacy', 'airspace', 'flights', 'cuba'].includes(e.kind)); assert.ok(['official', 'reported'].includes(e.basis)); }
});
test('alerts are complete', async () => {
  const a = await j('alerts.json'); assert.ok(Date.parse(a.checked) <= Date.now() + 36e5); assert.ok([1, 2, 3, 4].includes(a.advisory.level)); assert.ok(day(a.advisory.issued) && a.advisory.reason); assert.match(a.advisory.url, /^https:\/\/travel\.state\.gov\//);
  assert.ok(['none found', 'authorized departure', 'ordered departure'].includes(a.embassyStaff));
  for (const x of a.alerts) { assert.ok(day(x.date) && x.title && x.detail); assert.match(x.url, /^https:\/\//); }
});
