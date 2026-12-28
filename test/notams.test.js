import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseNotams, zonesIn, fetchNotams, testRun } from '../src/notams.js';
const now = Date.parse('2026-12-28T04:00:00Z'), Z = ['W-174C', 'W-174D', 'W-465A', 'W-465B', 'W-168'];
const N = (o) => ({ type: 'Feature', properties: { coreNOTAMData: { notam: { type: 'N', number: '12/913', location: 'ZMA', effectiveStart: '2026-12-28T04:01:00.000Z', effectiveEnd: '2026-12-28T11:59:00.000Z', text: 'AIRSPACE W174C ACT 5000FT-FL350', ...o } } } });
test('zone names in the forms notices use', () => {
  assert.deepEqual(zonesIn('AIRSPACE W174C ACT'), ['W-174C']); assert.deepEqual(zonesIn('W-174C, W-174D ACT'), ['W-174C', 'W-174D']);
  assert.deepEqual(zonesIn('W465A/B ACT SFC-FL500'), ['W-465A', 'W-465B']); assert.deepEqual(zonesIn('W168 ACT'), ['W-168']); assert.deepEqual(zonesIn('RWY 09 CLSD WEST'), []);
});
test('an activation is read with its times and altitudes, once', () => {
  const r = parseNotams([N(), N({ number: 'A3216/26', location: 'KZMA' })], Z, now);
  assert.deepEqual(r.notices, [{ id: '12/913', start: '2026-12-28T04:01:00Z', end: '2026-12-28T11:59:00Z', zone: 'W-174C', level: 'warning', altitude: '5,000 ft to 35,000 ft' }]);
});
test('cancelled, expired and unrelated notices are ignored', () => {
  assert.equal(parseNotams([N({ type: 'C' }), N({ cancelationDate: '2026-12-28T03:00:00Z' }), N({ effectiveEnd: '2026-12-28T03:00:00Z' }), N({ text: 'AIRSPACE W174C NOT AVBL' }), N({ text: 'TWY A CLSD' })], Z, now).notices.length, 0);
});
test('a possible closure is set aside for review, never declared', () => {
  const r = parseNotams([N({ location: 'KICZ', text: 'FLIGHT OPERATIONS IN THE HAVANA FLIGHT INFORMATION REGION (MUFH) ARE PROHIBITED' }), N({ location: 'MUFH', text: 'ROUTE UG448 AVBL' })], Z, now);
  assert.equal(r.review.length, 1); assert.equal(r.notices.length, 0);
});
test('connects as documented, and reports failures without leaking anything', async () => {
  let mode = 'ok'; const seen = [];
  const srv = http.createServer((q, r) => {
    seen.push([q.method, q.url, q.headers.nmsresponseformat]);
    if (q.url === '/v1/auth/token') { if (mode === 'deny' || q.headers.authorization !== 'Basic ' + Buffer.from('id:sekret').toString('base64')) { r.writeHead(401); return r.end('{"client_id":"id"}'); } return r.end('{"access_token":"tok123"}'); }
    assert.equal(q.headers.authorization, 'Bearer tok123');
    r.end(JSON.stringify({ status: 'Success', data: { geojson: q.url.endsWith('=ZMA') && mode !== 'empty' ? [N({ effectiveEnd: '2099-01-01T00:00:00Z' })] : [] } }));
  });
  await new Promise((r) => srv.listen(0, r));
  Object.assign(process.env, { FAA_CLIENT_ID: 'id', FAA_CLIENT_SECRET: 'sekret' });
  const o = { env: 'test', base: `http://localhost:${srv.address().port}`, spacing: 0 }, dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nms-'));
  assert.equal((await testRun(dir, Z, o)).notices.length, 1);
  assert.deepEqual(seen[1], ['GET', '/nmsapi/v1/notams?location=ZMA', 'GEOJSON']);
  mode = 'empty'; await assert.rejects(fetchNotams(o), /not believable/);
  mode = 'deny'; await testRun(dir, Z, o);
  const saved = await fs.readFile(path.join(dir, 'notams-test.json'), 'utf8'); assert.match(saved, /HTTP 401/); assert.doesNotMatch(saved, /sekret|tok123|client_id/);
  await assert.rejects(fetchNotams({ env: 'other' }), /must be/);
  srv.close();
});
