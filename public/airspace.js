// Airspace map. Uses $, esc, time, TZ and demo from app.js.
(async () => {
  if (demo) return;
  const [M, N, T, F] = await Promise.all([get('map.json'), get('notices.json'), get('data/airspace.json').catch(() => null), get('fir.json').catch(() => null)].map((p) => Promise.resolve(p).catch(() => null)));
  if (!M) return;
  $('air').hidden = false;
  const VIEW = { straits: [-84, 22.5, -79.3, 26.4], cuba: [-85.4, 19.4, -73.8, 26.4], region: [-86.5, 18.45, -72.9, 26.7] };
  const barring = (n, now) => n.level === 'closed' && n.bars === 'havana' && stateOf(n, now) === 'on';
  const KIND = { W: 'Warning area', R: 'Restricted area', D: 'Danger area (Bahamas)', P: 'Prohibited area (Bahamas)' };
  const PORTS = [['Miami', -80.29, 25.79, 'e'], ['Tampa', -82.53, 27.98], ['Key West', -81.76, 24.56, 'n'], ['Havana', -82.41, 22.99, 'e'], ['Varadero', -81.44, 23.03, 'e'], ['Santa Clara', -79.94, 22.49, 'e'], ['Camagüey', -77.85, 21.42, 'n'], ['Holguín', -76.32, 20.79, 'e'], ['Santiago', -75.84, 19.97, 'e']];
  const span = (n) => `${time(n.start)} to ${time(n.end)} ET`;
  const stateOf = (n, now) => now < Date.parse(n.start) ? 'soon' : now < Date.parse(n.end) ? 'on' : 'past';

  // Live positions of tracked Havana flights, through a small Cloudflare relay in front of adsb.lol.
  const RELAY = 'https://cuba-planes.everettcc10925.workers.dev/';
  let full = false;                   // the feed covers all of Cuban airspace
  let O = [];                         // every other aircraft in the feed
  let P = null;                       // null = not loaded yet, false = unavailable, array = positions
  const callsign = (id) => { const m = /^([A-Z][A-Z0-9])(\d+)$/.exec(id || ''); return m && ICAO[m[1]] ? ICAO[m[1]] + m[2] : null; };
  const inside = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  async function planes() {
    if (document.hidden) return;
    try {
      const d = await (await fetch(RELAY, { signal: AbortSignal.timeout(12000) })).json();
      if (!Array.isArray(d.planes) || Date.now() - Date.parse(d.time) > 3 * 60e3) throw 0;
      const mine = new Map(S.board.map((r) => [callsign(r.ident), r.ident]));
      P = d.planes.filter((p) => mine.has(p.id) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.age > 120)).map((p) => ({ ...p, ident: mine.get(p.id) }));
      full = !d.partial && d.planes.some((p) => p.kind);
      O = d.planes.filter((p) => !mine.has(p.id) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.age > 120)).map((p) => ({ ...p, name: p.kind === 'military' ? 'Military aircraft' : p.kind === 'private' ? 'Private or other aircraft' : p.id }));
    } catch { P = false; O = []; }
    draw();
  }

  function draw() {
    const now = Date.now(), all = (N?.notices || []).map((n) => ({ ...n, state: stateOf(n, now) }));
    const cur = all.filter((n) => n.state !== 'past');
    const zoneNotice = (z) => cur.filter((n) => n.zone === z).sort((a, b) => (a.state === 'on' ? -1 : 1) - (b.state === 'on' ? -1 : 1) || a.start.localeCompare(b.start))[0];
    const el = $('map'), [x0, y0, x1, y1] = VIEW[$('view').value], W = Math.max(300, el.clientWidth || 340), k = W / (x1 - x0), ky = k / Math.cos((y0 + y1) / 2 * Math.PI / 180), h = Math.round((y1 - y0) * ky);
    const X = (x) => +((x - x0) * k).toFixed(1), Y = (y) => +((y1 - y) * ky).toFixed(1);
    const path = (r) => 'M' + r.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + 'Z';
    const mid = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    const straits = $('view').value === 'straits', tips = [];
    const tip = (html) => tips.push(html) - 1;
    let s = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Map of airspace zones between Florida and Cuba. Details are listed below."><path d="${M.land.map(path).join('')}" fill="var(--land)"/>`;
    // The Havana flight region: shaded while US airlines are barred from it, otherwise just outlined in the widest view.
    const B = cur.find((n) => barring(n, now)), wide = $('view').value === 'region';
    if (F && B) s += `<path class="z" data-i="${tip(`<b>US airlines barred</b><br>${esc(F.name)}<br>${span(B)}, ${esc(B.altitude || 'altitudes not stated')}`)}" d="${path(F.ring)}" fill="var(--critical)" fill-opacity=".2" stroke="var(--critical)" stroke-width="2"/>`;
    else if (F && wide) s += `<path d="${path(F.ring)}" fill="none" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="6 4"/>`;
    if (F && wide) s += `<text class="lab" x="${X(-80.4)}" y="${Y(20.55)}" text-anchor="middle" font-weight="600">${B ? 'US airlines barred' : 'Havana flight region'}</text>`;
    // Straight lines between airports, for orientation only.
    for (const [x, y] of [[-80.29, 25.79], [-82.53, 27.98]]) s += `<path d="M${X(x)} ${Y(y)}L${X(-82.41)} ${Y(22.99)}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="1.5 4" stroke-linecap="round" fill="none"/>`;
    const zones = M.zones.map((z) => ({ ...z, n: zoneNotice(z.name) })).sort((a, b) => !!a.n - !!b.n);
    const style = (n) => { const c = n.level === 'closed' ? '--critical' : '--warning'; return `fill="var(${c})" fill-opacity="${n.state === 'on' ? .7 : .25}" stroke="var(${c})" stroke-width="2"`; };
    for (const z of zones) {
      const i = tip(`<b>${esc(z.name)}</b>, ${KIND[z.type]}<br>${z.n ? `${z.n.state === 'on' ? 'Active now' : 'Scheduled'}: ${span(z.n)}` : 'No current notice on file'}`);
      s += `<path class="z" data-i="${i}" d="${path(z.ring)}" ${z.n ? style(z.n) : 'fill="var(--ink2)" fill-opacity=".04" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="4 3" stroke-opacity=".7"'}/>`;
    }
    for (const n of cur.filter((n) => n.ring)) s += `<path class="z" data-i="${tip(`<b>${esc(n.title || n.id)}</b><br>${span(n)}`)}" d="${path(n.ring)}" ${style(n)}/>`;
    for (const t of T?.tfrs || []) for (const r of t.rings) s += `<path class="z" data-i="${tip(`<b>FAA ${esc(t.id)}</b>, temporary restriction<br>${esc(t.title)}`)}" d="${path(r)}" fill="var(--c5)" fill-opacity=".22" stroke="var(--c5)" stroke-width="1.5"/>`;
    for (const z of zones) {
      const [a, b] = z.name === 'W-174B' ? [-83.6, 24.55] : mid(z.ring);
      if (z.n) s += `<text class="lab" x="${X(a)}" y="${Y(b) + 4}" text-anchor="middle" font-weight="600">${esc(z.name)}</text>`;
      else if (straits && z.type === 'W' && !['W-174E', 'W-174H', 'W-174F', 'W-174G', 'W-465D', 'W-465A'].includes(z.name) && a > x0 + .3 && a < x1 - .3 && b < y1 - .1) s += `<text class="zl" x="${X(a)}" y="${Y(b) + 3}" text-anchor="middle">${esc(z.name)}</text>`;
    }
    const where = (p) => { if (F && B && inside([p.lon, p.lat], F.ring)) return 'inside the area US airlines are barred from'; const z = zones.find((z) => z.n && inside([p.lon, p.lat], z.ring)); return z ? `within the ${z.name} outline (${z.n.state === 'on' ? 'active' : 'scheduled'})` : ''; };
    const alt = (p) => Number.isFinite(p.alt) ? `${Math.round(p.alt / 100) * 100 >= 1000 ? (Math.round(p.alt / 100) * 100).toLocaleString('en-US') : p.alt} ft` : 'altitude unknown';
    const others = $('others').checked ? O : [], seenHere = others.filter((p) => p.lon >= x0 && p.lon <= x1 && p.lat >= y0 && p.lat <= y1);
    const size = wide ? .42 : straits ? .6 : .48;
    for (const p of seenHere) {
      const i = tip(`<b>${esc(p.name)}</b>${p.type ? `, ${esc(p.type)}` : ''}<br>${alt(p)}${where(p) ? '<br>' + where(p) : ''}`), a = X(p.lon), b = Y(p.lat);
      s += `<path d="M0-10C1.2-10 1.6-8 1.6-6V-2.5L10 3V5L1.6 2.5V6.5L4 8.5V10L0 9L-4 10V8.5L-1.6 6.5V2.5L-10 5V3L-1.6-2.5V-6C-1.6-8-1.2-10 0-10Z" transform="translate(${a} ${b}) rotate(${Number(p.track) || 0}) scale(${size})" fill="var(${p.kind === 'military' ? '--c3' : '--ink'})" stroke="var(--surface)" stroke-width="2" paint-order="stroke"/><circle class="z" data-i="${i}" cx="${a}" cy="${b}" r="${wide ? 7 : 10}" fill="transparent"/>`;
    }
    for (const [n, x, y, side] of PORTS) {
      if (!straits && n === 'Varadero' || wide && ['Santa Clara', 'Holguín'].includes(n)) continue;
      if (y > y1 || x < x0 || x > x1 || y < y0 + .02) continue;
      const right = X(x) > W - 80;
      s += `<circle cx="${X(x)}" cy="${Y(y)}" r="3.5" fill="var(--ink)"/><text class="lab" x="${side === 'n' ? X(x) : X(x) + (right ? -7 : 7)}" y="${Y(y) + (side === 'n' ? -7 : 4)}" text-anchor="${side === 'n' ? 'middle' : right ? 'end' : 'start'}">${n}</text>`;
    }
    for (const p of P || []) {
      if (p.lon < x0 || p.lon > x1 || p.lat < y0 || p.lat > y1) continue;
      const i = tip(`<b>${esc(p.ident)}</b>, ${alt(p)}${where(p) ? '<br>' + where(p) : ''}`), a = X(p.lon), b = Y(p.lat);
      s += `<g><path d="M0-10C1.2-10 1.6-8 1.6-6V-2.5L10 3V5L1.6 2.5V6.5L4 8.5V10L0 9L-4 10V8.5L-1.6 6.5V2.5L-10 5V3L-1.6-2.5V-6C-1.6-8-1.2-10 0-10Z" transform="translate(${a} ${b}) rotate(${Number(p.track) || 0})" fill="var(--c1)" stroke="var(--surface)" stroke-width="1.5" paint-order="stroke"/><circle class="z" data-i="${i}" cx="${a}" cy="${b}" r="18" fill="transparent"/><text class="lab" x="${a + (a > W - 80 ? -13 : 13)}" y="${b - 8}" text-anchor="${a > W - 80 ? 'end' : 'start'}" font-weight="600">${esc(p.ident)}</text></g>`;
    }
    el.innerHTML = s + '</svg>';
    $('airplanes').innerHTML = P === null ? 'Loading live positions.' : P === false ? 'Live plane positions are unavailable right now.' :
      (P.length ? `<b>Live now:</b> ${P.map((p) => `${live(p.ident)} at ${alt(p)}${where(p) ? ', ' + where(p) : ''}`).join('; ')}. ` : 'No tracked Havana flight is showing right now. ') +
      (full && others.length && F ? (() => { const l = others.filter((p) => inside([p.lon, p.lat], F.ring)), air = [...new Set(l.filter((p) => p.id).map((p) => p.id))].sort(); return `<b>In Cuban airspace now:</b> ${l.length ? `${l.length} other aircraft${air.length ? ` (${air.slice(0, 12).map(esc).join(', ')}${l.length > Math.min(12, air.length) ? ' and more' : ''})` : ''}` : 'no other aircraft showing'}. `; })() : '') +
      'Positions: <a href="https://adsb.lol">adsb.lol</a> (ODbL). Coverage near Cuba has gaps, so a missing plane doesn’t mean a cancelled flight.';
    const svg = el.firstChild, box = $('tip');
    svg.onpointerdown = svg.onpointermove = (e) => {
      const i = e.target.dataset?.i; if (i == null) { box.hidden = true; return; }
      box.innerHTML = tips[i]; box.hidden = false;
      box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, e.clientX - box.offsetWidth / 2)) + 'px';
      box.style.top = Math.max(8, e.clientY - box.offsetHeight - 16) + 'px';
    };
    svg.onpointerleave = (e) => { if (e.pointerType === 'mouse') box.hidden = true; };

    const on = cur.filter((n) => n.state === 'on'), soon = cur.filter((n) => n.state === 'soon'), closed = cur.filter((n) => n.level === 'closed' && n.state === 'on');
    const age = N ? (now - Date.parse(N.checked)) / 3600e3 : Infinity, names = (l) => [...new Set(l.map((n) => n.zone || n.title || n.id))].map(esc).join(', ');
    $('airnow').innerHTML = !N ? 'The list of activation notices could not be loaded.' :
      (closed.length ? `<b>${names(closed)}</b> until ${time(closed[0].end)} ET.` : on.length ? `<b>${names(on)} active now</b>, until ${time(on[0].end)} ET. ` : soon.length ? `<b>${names(soon)} scheduled</b>, ${span(soon[0])}. ` : age > 24 ? '<b>Activation status unknown.</b> ' : '<b>No activation notice on file for now.</b> ') +
      (closed.length ? '' : age > 24 ? '' : 'No notice on file bars airlines from Cuba.');
    const leg = P?.length ? ['<span><i style="background:var(--c1)"></i>Tracked Havana flight</span>'] : [];
    if (seenHere.length) leg.push('<span><i style="background:var(--ink)"></i>Other aircraft</span>');
    if (seenHere.some((p) => p.kind === 'military')) leg.push('<span><i style="background:var(--c3)"></i>Military aircraft</span>');
    if (on.some((n) => n.level !== 'closed')) leg.push('<span><i style="background:var(--warning)"></i>Active warning</span>');
    if (soon.length) leg.push('<span><i class="up"></i>Scheduled warning</span>');
    if (B && F || closed.some((n) => n.zone || n.ring)) leg.push('<span><i style="background:var(--critical)"></i>US airlines barred</span>');
    if (T?.tfrs.length) leg.push('<span><i style="background:var(--c5)"></i>Temporary restriction</span>');
    $('maplegend').innerHTML = leg.join('') + '<span><i class="zone"></i>Zone with no current notice</span><span><i class="route"></i>Direct line to Havana</span>';
    $('airlist').innerHTML = [...[...cur].sort((x, y) => barring(y, now) - barring(x, now)), ...all.filter((n) => n.state === 'past').slice(-2).reverse()].map((n) => `<li><b>${esc(n.zone || n.title || '')}</b> ${{ on: 'Active now', soon: 'Scheduled', past: 'Ended' }[n.state]}<br><span>${span(n)}${n.altitude ? `, ${esc(n.altitude)}` : ''}. Notice ${esc(n.id)}. ${/^https:/.test(n.url || '') ? `<a href="${esc(n.url)}">Source</a>` : ''}</span></li>`).join('') +
      (T?.tfrs || []).map((t) => `<li><b>${esc(t.title || t.id)}</b> Temporary restriction<br><span>Type: ${esc(t.type === 'VIP' ? 'VIP movement' : t.type.toLowerCase() || 'not stated')}. FAA notice ${esc(t.id)}. <a href="https://tfr.faa.gov/">FAA list</a></span></li>`).join('');
    $('airnote').textContent = (F && (B || wide) ? 'The Havana flight region is the airspace Cuba’s controllers manage, which reaches past the island. Its outline is approximate, from the VATSpy Data Project (CC BY-SA 4.0). ' : '') + (B ? 'The ban covers US airlines, not foreign ones. ' : '') + 'A warning area means possible hazardous activity. It does not close the airspace to airlines. ' +
      (N ? `Activation notices are gathered from news reports several times a day and can lag or miss some, last checked ${time(N.checked)} ET. ` + (age > 24 ? 'That is over a day ago, so newer notices may be missing. ' : '') : '') +
      (T ? `Temporary restrictions come from the FAA automatically, last updated ${time(T.checked)} ET.` + (now - Date.parse(T.checked) > 14 * 3600e3 ? ' They may be out of date.' : '') : 'Temporary restrictions have not loaded yet.') + ' Not for flight planning.';
  }
  if (F && (N?.notices || []).some((n) => barring(n, Date.now()))) $('view').value = 'region';   // open on the whole barred area
  $('others').onchange = $('view').onchange = draw; draw(); setInterval(draw, 60e3);
  for (let i = 0; i < 40 && !S; i++) await new Promise((r) => setTimeout(r, 250));
  if (S) { planes(); setInterval(planes, 30e3); document.addEventListener('visibilitychange', planes); }
  let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(); } });
})();
