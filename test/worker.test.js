import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../relay/worker.js';
test('the timer starts the update, and only the timer', async () => {
  const real = globalThis.fetch, calls = []; let status = 204;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o]); return String(u).endsWith('/mil') ? Response.json({ ac: [] }) : String(u).includes('adsb') ? Response.json({ now: Date.now(), ac: [{ hex: 'a', flight: 'AAL252 ', t: 'B738', lat: 24, lon: -82, alt_baro: 30000 }, { hex: 'b', flight: 'N123AB', lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'c', flight: 'N9ZZ', dbFlags: 8, lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'd', flight: 'RCH123', dbFlags: 1, lat: 24, lon: -81, alt_baro: 31000 }, { hex: 'e', flight: 'AAL1', lat: 25, lon: -80, alt_baro: 'ground' }] }) : new Response(null, { status }); };
  try {
    await worker.scheduled({}, { GITHUB_TOKEN: ' tok\n' });
    assert.equal(calls[0][0], 'https://api.github.com/repos/0xc0le/cuba-flight-tracker/actions/workflows/track.yml/dispatches');
    assert.equal(calls[0][1].headers.authorization, 'Bearer tok'); assert.equal(calls[0][1].body, '{"ref":"main"}');
    assert.deepEqual(calls.map(([u]) => u.split('/')[5]), ['cuba-flight-tracker', 'taiwan-tracker', 'mideast-tracker', 'monitoring-situations']);
    calls.length = 0; await worker.scheduled({ cron: '20,35,50 * * * *' }, { GITHUB_TOKEN: 'tok' }); assert.deepEqual(calls.map(([u]) => u.split('/').slice(5, 9).join('/')), ['monitoring-situations/actions/workflows/alerts.yml']);
    status = 401; await assert.rejects(worker.scheduled({ cron: '5 * * * *' }, { GITHUB_TOKEN: 'tok' }), (e) => /401/.test(e.message) && !/tok\b/.test(e.message));
    await assert.rejects(worker.scheduled({}, {}), /not set/);
    calls.length = 0; const r = await worker.fetch(new Request('https://x/')); assert.deepEqual((await r.json()).planes.map((p) => [p.id, p.kind]), [['AAL252', 'airline'], ['', 'private'], ['', 'military']]); assert.ok(calls.every(([u]) => !u.includes('github')));
    assert.equal(calls.length, 3); assert.ok(calls.every(([u, o]) => /^https:\/\/api\.adsb\.lol\/v2\/(point\/|mil$)/.test(u) && !('x-api-key' in o.headers)));
    calls.length = 0; assert.equal((await worker.fetch(new Request('https://x/?path=abc123'))).status, 200); assert.equal(calls[0][0], 'https://api.adsb.lol/1/trace/full/abc123');
    calls.length = 0; for (const bad of ['', 'N123AB', '../x', '~abc12']) assert.equal((await worker.fetch(new Request('https://x/?path=' + encodeURIComponent(bad)))).status, 400); assert.equal(calls.length, 0);
  } finally { globalThis.fetch = real; }
});
test('uses the key, hides private identities, and rests when told to slow down', async () => {
  const w = (await import('../relay/worker.js?fresh')).default, real = globalThis.fetch, calls = [], env = { ADSBLOL_KEY: ' k1\n' }; let limited = true;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o.headers['x-api-key']]); return limited ? new Response('', { status: 429, headers: { 'retry-after': '300' } }) : String(u).endsWith('/mil') ? Response.json({ ac: [] }) : Response.json({ now: Date.now(), ac: [{ hex: 'a1b2c3', flight: 'N123AB', r: 'N123AB', lat: 25, lon: -81, alt_baro: 2000 }, { hex: 'ae0001', dbFlags: 1, flight: 'RCH1', lat: 25, lon: -81, alt_baro: 2000 }] }); };
  const now = Date.now; try {
    assert.equal((await w.fetch(new Request('https://x/'), env)).status, 429); assert.deepEqual(calls.map((c) => c[1]), ['k1', 'k1', 'k1']);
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
    assert.equal(d.adsbKey, 'refused by adsb.lol'); assert.match(d.positions[0], /^HTTP 200 in/); assert.equal(d.githubKey, 'accepted'); assert.doesNotMatch(text, /badkey|ghsecret/);
    assert.ok(seen.every(([, m]) => m === 'GET')); assert.equal(JSON.parse(await (await w.fetch(new Request('https://x/'), env)).text()).planes.length, 1);
  } finally { globalThis.fetch = real; }
});
test('military aircraft beyond the circles are added, and ones on the far side of the world are not', async () => {
  const w = (await import('../relay/worker.js?mil')).default, real = globalThis.fetch;
  globalThis.fetch = async (u) => Response.json({ now: Date.now(), ac: String(u).endsWith('/mil') ? [{ hex: 'ae1111', lat: 18.6, lon: -72.5, alt_baro: 24000, seen_pos: 2 }, { hex: 'ae2222', lat: 50, lon: 8, alt_baro: 24000 }, { hex: 'ae3333', dbFlags: 9, alt_baro: 30000, lastPosition: { lat: 22, lon: -74, seen_pos: 240 } }, { hex: 'ae4444', alt_baro: 30000, lastPosition: { lat: 22, lon: -74, seen_pos: 900 } }] : [{ hex: 'c1', flight: 'AAL1', lat: 25, lon: -81, alt_baro: 9000 }] });
  try { const p = JSON.parse(await (await w.fetch(new Request('https://x/'), {})).text()).planes; assert.deepEqual(p.map((a) => [a.hex, a.kind, a.age]), [['', 'airline', undefined], ['ae1111', 'military', 2], ['ae3333', 'military', 240]]); } finally { globalThis.fetch = real; }
});
test('slow or half-failed replies still give planes, and a total failure says why', async () => {
  const real = globalThis.fetch, plane = (hex, lat) => Response.json({ now: Date.now(), ac: [{ hex, flight: 'AAL1', lat, lon: -81, alt_baro: 9000, seen_pos: 1 }] }), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const get = async (w) => { const r = await w.fetch(new Request('https://x/'), {}, { waitUntil() {} }); return [r.status, JSON.parse(await r.text())]; };
  try {
    let w = (await import('../relay/worker.js?slow')).default;            // one circle quick, the other takes 5 seconds
    globalThis.fetch = async (u) => { u = String(u); if (u.endsWith('/mil')) return Response.json({ ac: [] }); if (u.includes('/24.5/')) return plane('aa0001', 25); await wait(5000); return plane('aa0002', 21); };
    const t = Date.now(); let [s, d] = await get(w); assert.equal(s, 200); assert.equal(d.planes.length, 1); assert.equal(d.partial, true); assert.ok(Date.now() - t < 4500);
    await wait(2600); [s, d] = await get(w); assert.equal(d.planes.length, 2); assert.equal(d.partial, false);
    w = (await import('../relay/worker.js?half')).default;                // one circle refused
    globalThis.fetch = async (u) => String(u).includes('/24.5/') ? new Response('', { status: 503 }) : String(u).endsWith('/mil') ? Response.json({ ac: [] }) : plane('aa0002', 21);
    [s, d] = await get(w); assert.equal(s, 200); assert.equal(d.planes.length, 1);
    w = (await import('../relay/worker.js?none')).default;
    globalThis.fetch = async () => new Response('', { status: 503 });
    [s, d] = await get(w); assert.equal(s, 502); assert.match(d.detail, /^HTTP 503 in .*; HTTP 503 in/);
  } finally { globalThis.fetch = real; }
});
test('visitors who arrive together share one refresh, and an abandoned one does not block the next', async () => {
  const w = (await import('../relay/worker.js?crowd')).default, real = globalThis.fetch, now = Date.now; let calls = 0;
  const get = async () => (await w.fetch(new Request('https://x/'), {}, { waitUntil() {} })).status;
  try {
    globalThis.fetch = () => { calls++; return new Promise(() => {}); };                    // cancelled by Cloudflare: never settles
    get(); await new Promise((r) => setTimeout(r, 20)); const n = calls;
    globalThis.fetch = async (u) => { calls++; await new Promise((r) => setTimeout(r, 100)); return Response.json({ now: now(), ac: String(u).endsWith('/mil') ? [] : [{ hex: 'aa1', flight: 'AAL1', lat: 25, lon: -81, alt_baro: 9000 }] }); };
    Date.now = () => now() + 29000;
    assert.deepEqual(await Promise.all([get(), get(), get()]), [200, 200, 200]); assert.ok(calls - n <= 3, String(calls - n));
  } finally { globalThis.fetch = real; Date.now = now; }
});
test('the Middle East map gets military aircraft there only, without IDs, from one request', async () => {
  const w = (await import('../relay/worker.js?gulf')).default, real = globalThis.fetch, calls = []; let ok = true; const now = Date.now;
  globalThis.fetch = async (u) => { calls.push(String(u)); return ok ? Response.json({ ac: [{ hex: 'ae1111', flight: 'LAGR1', r: '58-0001', t: 'K35R', lat: 26.12345, lon: 51, alt_baro: 24000, seen_pos: 2 }, { hex: 'ae2222', lat: 22, lon: -74, alt_baro: 9000 }, { hex: 'ae3333', lat: 25, lon: 51, alt_baro: 'ground' }, { hex: 'ae4444', alt_baro: 9000, lastPosition: { lat: 25, lon: 51, seen_pos: 900 } }] }) : new Response('', { status: 500 }); };
  try {
    const get = () => w.fetch(new Request('https://x/?area=mideast'), {}), [a, b] = await Promise.all([get(), get()]), text = await a.text();
    assert.equal(a.headers.get('access-control-allow-origin'), 'https://middleeast.monitoringsituations.xyz'); assert.equal(b.status, 200);
    assert.deepEqual(JSON.parse(text).planes, [{ type: 'K35R', lat: 26.123, lon: 51, alt: 24000, track: undefined, speed: undefined, age: 2 }].map((p) => JSON.parse(JSON.stringify(p)))); assert.doesNotMatch(text, /ae1111|LAGR|58-0001/);
    assert.deepEqual(calls, ['https://api.adsb.lol/v2/mil']);
    ok = false; Date.now = () => now() + 400e3; assert.equal((await get()).status, 502);
  } finally { globalThis.fetch = real; Date.now = now; }
});
