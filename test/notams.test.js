import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseNotams, zonesIn, fetchNotams, testRun, windowsOf, ringIn } from '../src/notams.js';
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
test('daily hours become real periods, including past midnight', () => {
  const w = windowsOf('2022-07-23T11:00:00Z', null, 'DLY 1100-0400', Date.parse('2026-12-28T03:00:00Z'));
  assert.deepEqual(w.slice(0, 2), [{ start: '2026-12-27T11:00:00Z', end: '2026-12-28T04:00:00Z' }, { start: '2026-12-28T11:00:00Z', end: '2026-12-29T04:00:00Z' }]);
  assert.equal(windowsOf('2022-07-23T11:00:00Z', null, 'DLY 1100-0400', Date.parse('2026-12-28T05:00:00Z'))[0].start, '2026-12-28T11:00:00Z');
});
test('weekday hours, single periods, end dates and hours it cannot read', () => {
  const t = Date.parse('2026-12-26T00:00:00Z');                                        // a Saturday
  assert.deepEqual(windowsOf('2026-01-01T00:00:00Z', null, 'MON-FRI 1200-2200', t), [{ start: '2026-12-28T12:00:00Z', end: '2026-12-28T22:00:00Z' }]);
  assert.deepEqual(windowsOf('2026-12-26T01:00:00Z', '2027-02-01T00:00:00Z', null, t), [{ start: '2026-12-26T01:00:00Z', end: '2027-02-01T00:00:00Z' }]);
  assert.deepEqual(windowsOf('2026-12-20T00:00:00Z', '2026-12-26T06:00:00Z', 'DAILY 0500-1900', t), [{ start: '2026-12-26T05:00:00Z', end: '2026-12-26T06:00:00Z' }]);
  assert.equal(windowsOf('2026-01-01T00:00:00Z', null, 'SR-SS', t), null);
});
test('areas drawn by corner points are read; curved or distant ones are not', () => {
  const text = 'STNR ALT RESERVATION TARGET ATC ASSIGNED AIRSPACE FOR MIL OPS WI AN AREA DEFINED AS 2440N08205W TO 2440N08130W TO 243000N0813000W TO 2430N08205W TO POINT OF ORIGIN SFC-FL230';
  const r = parseNotams([N({ text })], Z, now);
  assert.deepEqual(r.notices[0].ring, [[-82.083, 24.667], [-81.5, 24.667], [-81.5, 24.5], [-82.083, 24.5], [-82.083, 24.667]]);
  assert.equal(r.notices[0].altitude, 'surface to 23,000 ft'); assert.equal(r.unread.length, 0);
  assert.equal(ringIn('2440N08205W TO 2440N08130W THENCE CLOCKWISE ARC TO 2430N08205W'), null);
  assert.equal(ringIn('4040N07205W TO 4040N07130W TO 4030N07205W'), null);
  assert.equal(parseNotams([N({ schedule: 'SR-SS' })], Z, now).unread.length, 1);
});
test('a drawn area that only mentions a neighbouring zone is drawn, with its name', () => {
  const text = 'STNR ALT RESERVATION GIRON CORRIDOR ATC ASSIGNED AIRSPACE FOR MIL\nOPS. WI AN AREA DEFINED 2432N08116W TO 2430N08056W TO\n2400N08055W TO 2400N08119W TO 2425N08115W TO 2429N08116W TO POINT OF\nORIGIN. THIS AREA LIES BTN W174C AND W465A.';
  const r = parseNotams([N({ text, schedule: 'INTERMITTENT, DLY 1100-0400', effectiveStart: '2023-01-01T00:00:00Z', effectiveEnd: null })], Z, now);
  assert.equal(r.notices[0].title, 'Reserved military airspace: Giron Corridor'); assert.equal(r.notices[0].ring.length, 7);
  assert.equal(r.notices[0].intermittent, true); assert.equal(r.notices[0].zone, undefined); assert.equal(r.unread.length, 0);
});
test('the production run uses its own credentials, keeps the last good list on failure and rests between checks', async () => {
  const { liveRun } = await import('../src/notams.js'); let ok = true, calls = 0;
  const srv = http.createServer((q, r) => {
    calls++;
    if (q.url === '/v1/auth/token') { assert.equal(q.headers.authorization, 'Basic ' + Buffer.from('pid:psecret').toString('base64')); if (!ok) { r.writeHead(401); return r.end('{"client_id":"pid"}'); } return r.end('{"access_token":"tok9"}'); }
    r.end(JSON.stringify({ data: { geojson: q.url.endsWith('=ZMA') ? [N({ effectiveEnd: '2099-01-01T00:00:00Z' })] : [] } }));
  });
  await new Promise((r) => srv.listen(0, r));
  Object.assign(process.env, { FAA_PROD_CLIENT_ID: 'pid', FAA_PROD_CLIENT_SECRET: 'psecret' });
  const o = { base: `http://localhost:${srv.address().port}`, spacing: 0 }, dir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-'));
  assert.equal((await liveRun(dir, Z, o)).notices.length, 1);
  const n = calls; await liveRun(dir, Z, o); assert.equal(calls, n);
  ok = false; const bad = await liveRun(dir, Z, { ...o, force: true });
  assert.equal(bad.notices.length, 1); assert.match(bad.error, /401/);
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'notams.json'), 'utf8'), /psecret|tok9|client_id/);
  srv.close();
});
const BANTEXT = 'SECURITY ...PROHIBITION AGAINST CERTAIN FLIGHTS\nIN THE HAVANA FLIGHT INFORMATION REGION (MUFH)\nTHOSE PERSONS DESCRIBED IN PARAGRAPH A (APPLICABILITY) ARE PROHIBITED FROM OPERATING AT ALL ALTITUDES IN THE HAVANA FLIGHT INFORMATION REGION (MUFH) DUE TO RISKS. A. APPLICABILITY. THIS NOTAM APPLIES TO: ALL U.S. AIR CARRIERS AND COMMERCIAL OPERATORS';
const B = (o) => N({ number: 'A0059/26', location: 'KICZ', text: BANTEXT, effectiveStart: '2026-12-28T07:00:00Z', effectiveEnd: '2026-12-28T19:00:00Z', ...o });
test('the FAA order in its set wording is read as a ban; variations are only set aside', () => {
  const r = parseNotams([B()], Z, now); assert.equal(r.notices[0].bars, 'havana'); assert.equal(r.notices[0].end, '2026-12-28T19:00:00Z'); assert.equal(r.review.length, 0);
  for (const o of [{ effectiveEnd: null }, { location: 'MUFH' }, { text: BANTEXT.replace('AT ALL ALTITUDES', 'BELOW FL260') }]) { const x = parseNotams([B(o)], Z, now); assert.equal(x.notices.length, 0); assert.equal(x.review.length, 1); }
  assert.equal(parseNotams([B({ type: 'C' })], Z, now).notices.length, 0);
});
test('a ban that vanishes early counts as lifted, but not when the reply looks incomplete', async () => {
  const { liveRun } = await import('../src/notams.js'); let list; const t = Date.now(), at = (h) => new Date(t + h * 36e5).toISOString();
  const srv = http.createServer((q, r) => r.end(q.url === '/v1/auth/token' ? '{"access_token":"t"}' : JSON.stringify({ data: { geojson: q.url.endsWith('=ZMA') ? [N({ effectiveEnd: '2099-01-01T00:00:00Z' })] : q.url.endsWith('=KICZ') ? list : [] } })));
  await new Promise((r) => srv.listen(0, r)); Object.assign(process.env, { FAA_PROD_CLIENT_ID: 'pid', FAA_PROD_CLIENT_SECRET: 'psecret' });
  const o = { base: `http://localhost:${srv.address().port}`, spacing: 0, force: true }, dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ban-')), other = N({ location: 'KICZ', text: 'OTHER' }), bans = (x) => x.notices.filter((n) => n.bars);
  list = [B({ effectiveStart: at(-3), effectiveEnd: at(5) }), other, other, other]; assert.equal(bans(await liveRun(dir, Z, o))[0].lifted, undefined);
  list = []; assert.equal(bans(await liveRun(dir, Z, o))[0].lifted, undefined);
  list = [other, other, other]; const x = bans(await liveRun(dir, Z, o)); assert.equal(x.length, 1); assert.equal(x[0].lifted, true); assert.ok(Date.parse(x[0].end) <= Date.now());
  list = [B({ number: 'A0060/26', effectiveStart: at(-1), effectiveEnd: at(20) }), other, other, other]; const dir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-')); const first = list; list = [B({ effectiveStart: at(-3), effectiveEnd: at(5) }), other, other, other]; await liveRun(dir2, Z, o); list = first;
  const y = bans(await liveRun(dir2, Z, o)); assert.deepEqual(y.map((n) => [n.id, n.replaced, n.lifted]), [['A0060/26', undefined, undefined], ['A0059/26', 'A0060/26', undefined]]); assert.equal(y[1].end, y[0].start);
  srv.close();
});
