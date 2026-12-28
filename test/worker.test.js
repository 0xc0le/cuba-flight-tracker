import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../relay/worker.js';
test('the timer starts the update, and only the timer', async () => {
  const real = globalThis.fetch, calls = []; let status = 204;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o]); return String(u).includes('adsb') ? Response.json({ now: Date.now(), ac: [{ hex: 'a', flight: 'AAL252 ', t: 'B738', lat: 24, lon: -82, alt_baro: 30000 }, { hex: 'b', flight: 'N123AB', lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'c', flight: 'N9ZZ', dbFlags: 8, lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'd', flight: 'RCH123', dbFlags: 1, lat: 24, lon: -81, alt_baro: 31000 }, { hex: 'e', flight: 'AAL1', lat: 25, lon: -80, alt_baro: 'ground' }] }) : new Response(null, { status }); };
  try {
    await worker.scheduled({}, { GITHUB_TOKEN: ' tok\n' });
    assert.equal(calls[0][0], 'https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches');
    assert.equal(calls[0][1].headers.authorization, 'Bearer tok'); assert.equal(calls[0][1].body, '{"ref":"main"}');
    status = 401; await assert.rejects(worker.scheduled({}, { GITHUB_TOKEN: 'tok' }), (e) => /401/.test(e.message) && !/tok\b/.test(e.message));
    await assert.rejects(worker.scheduled({}, {}), /not set/);
    calls.length = 0; const r = await worker.fetch(new Request('https://x/')); assert.deepEqual((await r.json()).planes.map((p) => [p.id, p.kind]), [['AAL252', 'airline'], ['', 'private'], ['', 'military']]); assert.ok(calls.every(([u]) => !u.includes('github')));
    assert.equal(calls.length, 2); assert.ok(calls.every(([u, o]) => u.startsWith('https://api.adsb.lol/v2/point/') && !('x-api-key' in o.headers)));
    calls.length = 0; assert.equal((await worker.fetch(new Request('https://x/?path=abc123'))).status, 200); assert.equal(calls[0][0], 'https://api.adsb.lol/1/trace/full/abc123');
    calls.length = 0; for (const bad of ['', 'N123AB', '../x', '~abc12']) assert.equal((await worker.fetch(new Request('https://x/?path=' + encodeURIComponent(bad)))).status, 400); assert.equal(calls.length, 0);
  } finally { globalThis.fetch = real; }
});
test('uses the key, hides private identities, and rests when told to slow down', async () => {
  const w = (await import('../relay/worker.js?fresh')).default, real = globalThis.fetch, calls = [], env = { ADSBLOL_KEY: ' k1\n' }; let limited = true;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o.headers['x-api-key']]); return limited ? new Response('', { status: 429, headers: { 'retry-after': '300' } }) : Response.json({ now: Date.now(), ac: [{ hex: 'a1b2c3', flight: 'N123AB', r: 'N123AB', lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'ae0001', dbFlags: 1, flight: 'RCH1', lat: 25, lon: -81, alt_baro: 2000 }] }); };
  const now = Date.now; try {
    assert.equal((await w.fetch(new Request('https://x/'), env)).status, 429); assert.deepEqual(calls.map((c) => c[1]), ['k1', 'k1']);
    calls.length = 0; assert.equal((await w.fetch(new Request('https://x/'), env)).status, 429); assert.equal(calls.length, 0);
    limited = false; Date.now = () => now() + 301e3; const text = await (await w.fetch(new Request('https://x/'), env)).text();
    assert.deepEqual(JSON.parse(text).planes.map((p) => [p.id, p.hex, p.kind]), [['', '', 'private'], ['', 'ae0001', 'military']]); assert.doesNotMatch(text, /k1|N123AB|a1b2c3/);
  } finally { globalThis.fetch = real; Date.now = now; }
});
test('a refused key falls back, and the setup check gives nothing away', async () => {
  const w = (await import('../relay/worker.js?refused')).default, real = globalThis.fetch, seen = [], env = { ADSBLOL_KEY: 'badkey', GITHUB_TOKEN: 'ghsecret' };
  globalThis.fetch = async (u, o) => { seen.push([String(u), o.method || 'GET', o.headers['x-api-key']]); return String(u).includes('github') ? new Response('{}') : o.headers['x-api-key'] ? new Response('', { status: 401 }) : Response.json({ now: Date.now(), ac: [{ hex: 'aaaaaa', flight: 'AAL1', lat: 25, lon: -81, alt_baro: 9000 }] }); };
  try {
    const text = await (await w.fetch(new Request('https://x/?status'), env)).text(), d = JSON.parse(text);
    assert.equal(d.adsbKey, 'refused by adsb.lol'); assert.equal(d.positions, 'HTTP 200'); assert.equal(d.githubKey, 'accepted'); assert.doesNotMatch(text, /badkey|ghsecret/);
    assert.ok(seen.every(([, m]) => m === 'GET')); assert.equal(JSON.parse(await (await w.fetch(new Request('https://x/'), env)).text()).planes.length, 1);
  } finally { globalThis.fetch = real; }
});
