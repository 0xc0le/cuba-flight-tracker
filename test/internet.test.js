import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../src/internet.js';
const H = 3600e3, now = Date.parse('2026-12-28T03:20:00Z');
const make = (cut) => { const t = [], v = []; for (let i = 14 * 24; i >= 0; i--) { const ms = Date.parse('2026-12-28T03:00:00Z') - i * H; t.push(new Date(ms).toISOString()); v.push(String((0.5 + 0.4 * Math.sin(ms / H / 24 * 2 * Math.PI)) * cut(i))); } return { meta: { lastUpdated: '2026-12-28T03:15:00Z' }, serie_0: { timestamps: t, values: v } }; };
test('steady traffic is normal, whatever the time of day', () => { const r = summarize(make(() => 1), now); assert.equal(r.level, 'normal'); assert.equal(r.ratio, 1); assert.equal(r.hours.length, 168); });
test('the unfinished hour is ignored', () => { const r = summarize(make((i) => i === 0 ? 0 : 1), now); assert.equal(r.level, 'normal'); assert.equal(r.through, '2026-12-28T03:00:00.000Z'); });
test('a collapse is a drop, and an old blackout does not distort "typical"', () => { assert.equal(summarize(make((i) => i <= 4 ? .2 : 1), now).level, 'drop'); assert.equal(summarize(make((i) => i > 40 && i < 90 ? .1 : 1), now).level, 'normal'); });
test('missing data is an error, not an outage', () => { assert.throws(() => summarize({ serie_0: { timestamps: [], values: [] } }, now)); assert.throws(() => summarize(null, now)); });
