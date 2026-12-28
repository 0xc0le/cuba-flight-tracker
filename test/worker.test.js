import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../relay/worker.js';
test('the timer starts the update, and only the timer', async () => {
  const real = globalThis.fetch, calls = []; let status = 204;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o]); return String(u).includes('adsb') ? Response.json({ now: Date.now(), ac: [{ flight: 'AAL252 ', lat: 24, lon: -82, alt_baro: 30000 }] }) : new Response(null, { status }); };
  try {
    await worker.scheduled({}, { GITHUB_TOKEN: ' tok\n' });
    assert.equal(calls[0][0], 'https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches');
    assert.equal(calls[0][1].headers.authorization, 'Bearer tok'); assert.equal(calls[0][1].body, '{"ref":"main"}');
    status = 401; await assert.rejects(worker.scheduled({}, { GITHUB_TOKEN: 'tok' }), (e) => /401/.test(e.message) && !/tok\b/.test(e.message));
    await assert.rejects(worker.scheduled({}, {}), /not set/);
    calls.length = 0; const r = await worker.fetch(new Request('https://x/')); assert.equal((await r.json()).planes[0].id, 'AAL252'); assert.ok(calls.every(([u]) => !u.includes('github')));
  } finally { globalThis.fetch = real; }
});
