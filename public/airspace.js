// Airspace map. Uses $, esc, time, TZ and demo from app.js.
(async () => {
  if (demo) return;
  let [M, N, T, F, K] = await Promise.all([get('map.json'), allNotices(), get('data/airspace.json').catch(() => null), get('fir.json').catch(() => null), get('strikes.json').catch(() => null)].map((p) => Promise.resolve(p).catch(() => null)));
  if (!M) return;
  $('air').hidden = false;
  // What the map shows: its centre and width in degrees. The coastline data covers LIMIT, so the view stays inside it.
  const LIMIT = [-88.6, 17, -70.8, 29.8], FLAT = Math.cos(23 * Math.PI / 180), HOME = { x: -79.7, y: 23.4, w: 99 };   // opens fully zoomed out: fit() trims this to the edge of the map
  let V = { ...HOME }, tips = [], hits = [];
  // Two layers: satellite pictures below, the drawn map above. Satellite passes are ready by about 22:00 UTC (day) and 11:00 UTC (night).
  const under = document.createElement('div'), vec = document.createElement('div'); vec.className = 'vec'; $('map').append(under, vec);
  const sat = satellite(under, LIMIT, { day: 22, night: 11 });
  const shape = () => { const W = Math.max(300, $('map').clientWidth || 340); return [W, Math.round(Math.min(W * .74, 540))]; };
  const fit = () => {
    const [W, h] = shape(), r = h / W * FLAT;                                  // degrees of latitude per degree of width
    V.w = Math.max(1.2, Math.min(V.w, LIMIT[2] - LIMIT[0], (LIMIT[3] - LIMIT[1]) / r));
    V.x = Math.max(LIMIT[0] + V.w / 2, Math.min(LIMIT[2] - V.w / 2, V.x)); V.y = Math.max(LIMIT[1] + V.w * r / 2, Math.min(LIMIT[3] - V.w * r / 2, V.y));
  };
  const barring = (n, now) => n.level === 'closed' && n.bars === 'havana' && stateOf(n, now) === 'on';
  const KIND = { W: 'Warning area', R: 'Restricted area', D: 'Danger area (Bahamas)', P: 'Prohibited area (Bahamas)' };
  const PORTS = [['Miami', -80.29, 25.79, 'e'], ['Tampa', -82.53, 27.98], ['Key West', -81.76, 24.56, 'n'], ['Havana', -82.41, 22.99, 'e'], ['Varadero', -81.44, 23.03, 'e'], ['Santa Clara', -79.94, 22.49, 'e'], ['Camagüey', -77.85, 21.42, 'n'], ['Holguín', -76.32, 20.79, 'e'], ['Santiago', -75.84, 19.97, 'e'],
    ['Orlando', -81.31, 28.43, 'e'], ['Nassau', -77.47, 25.04, 'e'], ['Cancún', -86.87, 21.04, 'e'], ['Grand Cayman', -81.36, 19.29, 'e'], ['Kingston', -76.79, 17.94, 'e'], ['Port-au-Prince', -72.29, 18.58, 'e']];
  const span = (n) => `${time(n.start)} to ${time(n.end)} ET`;
  const stateOf = (n, now) => now < Date.parse(n.start) ? 'soon' : now < Date.parse(n.end) ? 'on' : 'past';

  // Live positions of tracked Havana flights, through a small Cloudflare relay in front of adsb.lol.
  const RELAY = 'https://cuba-planes.everettcc10925.workers.dev/';
  let full = false;                   // the feed covers all of Cuban airspace
  let src = '', pick = null;          // the feed's name, and the aircraft whose path is shown
  let O = [];                         // every other aircraft in the feed
  let P = null;                       // null = not loaded yet, false = unavailable, array = positions
  const callsign = (id) => { const m = /^([A-Z][A-Z0-9])(\d+)$/.exec(id || ''); return m && ICAO[m[1]] ? ICAO[m[1]] + m[2] : null; };
  const inside = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  let goodAt = 0, asOf = '', misses = 0, why = '', retry;    // one failed request must not empty the map: the last positions stay for 3 minutes
  async function planes() {
    clearTimeout(retry); if (document.hidden) return;
    try {
      // The relay itself refuses to send positions over 3 minutes old, so the visitor's clock doesn't matter here.
      const c = new AbortController(), t = setTimeout(() => c.abort(), 28000), res = await fetch(RELAY, { signal: c.signal, cache: 'no-store' }).catch((e) => { throw c.signal.aborted ? 'the feed took too long to answer' : navigator.onLine === false ? 'this device is offline' : 'the browser could not reach the feed, which can mean an ad blocker or privacy setting is blocking it'; });
      const d = await res.json().catch(() => null); clearTimeout(t);
      if (!Array.isArray(d?.planes)) throw res.status === 429 ? 'the daily limit has been reached' : `the feed answered with error ${res.status}${d?.detail ? ` (adsb.lol: ${d.detail})` : ''}`;
      const mine = new Map(S.board.map((r) => [callsign(r.ident), r.ident]));
      P = d.planes.filter((p) => mine.has(p.id) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.age > 120)).map((p) => ({ ...p, ident: mine.get(p.id) }));
      src = d.source || ''; full = !d.partial && d.planes.some((p) => p.kind);
      O = d.planes.filter((p) => !mine.has(p.id) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.age > (p.kind === 'military' ? 600 : 120))).map((p) => ({ ...p, name: p.kind === 'military' ? 'Military aircraft' : p.kind === 'private' ? 'Private or other aircraft' : p.id }));
      goodAt = Date.now(); asOf = d.time; misses = 0;
    } catch (e) {
      misses++; why = typeof e === 'string' ? e : 'the page hit an error (' + String(e?.message || e).slice(0, 90) + ')';
      if (goodAt ? Date.now() - goodAt > 3 * 60e3 : misses > 1) { P = false; O = []; }
      if (misses <= 4) retry = setTimeout(planes, 6000);
    }
    if (!touch.size) draw();
  }

  // Outlines seen from above, nose up, about 24 units across. Chosen from the aircraft's type code.
  const BODY = 'M0-12C.95-12 1.5-10.6 1.5-9V-3.7L11.3 3.1C11.7 3.4 11.9 3.8 11.9 4.3V5.4L1.5 2.3V7.5L4.7 9.9V11.3L0 10.1L-4.7 11.3V9.9L-1.5 7.5V2.3L-11.9 5.4V4.3C-11.9 3.8-11.7 3.4-11.3 3.1L-1.5-3.7V-9C-1.5-10.6-.95-12 0-12Z', pod = (x, y) => `M${x - .95} ${y}Q${x} ${y - 1} ${x + .95} ${y}V${y + 3.2}H${x - .95}Z`;
  const SHAPE = {
    jet: BODY + pod(4.9, -2.7) + pod(-4.9, -2.7),
    heavy: BODY + pod(4.2, -3.2) + pod(-4.2, -3.2) + pod(7.9, -.6) + pod(-7.9, -.6),
    prop: 'M-3.4-10.2H3.4V-9.2H.9C1.3-8.5 1.5-7.6 1.5-6.6V-4.6H11C11.6-4.6 12-4.1 12-3.5V-2.5C12-2 11.7-1.7 11.2-1.6L1.4-.7L.9 6.2H4C4.6 6.2 4.9 6.6 4.9 7.1V8.4L0 9.2L-4.9 8.4V7.1C-4.9 6.6-4.6 6.2-4 6.2H-.9L-1.4-.7L-11.2-1.6C-11.7-1.7-12-2-12-2.5V-3.5C-12-4.1-11.6-4.6-11-4.6H-1.5V-6.6C-1.5-7.6-1.3-8.5-.9-9.2H-3.4Z',
    fighter: 'M0-12.5L1.5-7.2L2.1-3.2L9.8 4.6V6.6L2.3 5.6L2.6 7L5.4 9.8V11.2L1.3 10.6L0 11.4L-1.3 10.6L-5.4 11.2V9.8L-2.6 7L-2.3 5.6L-9.8 6.6V4.6L-2.1-3.2L-1.5-7.2Z',
    heli: 'M0-6.5C2.2-6.5 3-4.3 3-1.8C3 .8 1.8 2.6.9 3.3V9.2H3V10.7H-3V9.2H-.9V3.3C-1.8 2.6-3 .8-3-1.8C-3-4.3-2.2-6.5 0-6.5ZM8.9-9.4L7.9-10.4L-8.9 6.4L-7.9 7.4ZM-8.9-9.4L-7.9-10.4L8.9 6.4L7.9 7.4Z',
  };
  const shapeOf = ({ type: t = '', kind }) => /^(H\d\d|H\dT|UH|AH|CH[45]|MH|EC\d\d|AS\d\d|A1[0-4]9|A169|B0\d|B4[0-3]\d|B505|R22|R44|R66|S6[14]|S7[06]|S92|MI\d)/.test(t) ? 'heli'
    : /^(F\d\d|F\d$|A10$|AV8|T38|HAWK|HUNT|F4)/.test(t) ? 'fighter' : /^(K35|C17$|C5M|C30J|C130|C30|B52|E3|E6|R135|A124|A34|A38|B74|B70|P3|IL)/.test(t) ? 'heavy'
    : /^(C1\d\d|C20[5-8]|C21\d|C303|C3\d\d|C4\d\d|C72R|C77R|C82|P28|P06|P32|P46|P750|PA|PC12|PC6|PIVI|SR2|S22|SIRA|SLG|BE([1-3]|[5-9])|BL8|B190|BN2|M20|DA[24]|DV|DHC|DH8|RV|T206|TBM|TAMP|TOBA|TEX2|U21|AT\d|AC|AA5|CH7|CH8|FDCT|SF34|E110|E120|SW4|GLST|LNC|COL|PTS|AEST|Q9|MQ)/.test(t) || !t && kind === 'private' ? 'prop' : 'jet';
  const icon_ = (p, x, y, size, fill, extra = '') => `<path class="ac" d="${SHAPE[shapeOf(p)]}" transform="translate(${x} ${y}) rotate(${Number(p.track) || 0}) scale(${size.toFixed(2)})" fill="${fill}" ${extra}/>`;
  const legendIcon = (shape, fill) => `<svg class="pl" viewBox="-13 -13 26 26" aria-hidden="true"><path d="${SHAPE[shape]}" fill="${fill}" transform="rotate(45)"/></svg>`;

  // Reported strike sites. The marker keeps its size at every zoom and sits at the named district, not a building.
  const strikes = (K?.strikes || []).filter((q) => Number.isFinite(q.lat) && Number.isFinite(q.lon) && /^\d{4}-\d\d-\d\d$/.test(q.date)).sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''));
  const when = (q) => dlabel(q.date) + (q.time ? `, ${q.approx ? 'about ' : ''}${time(q.time, { hour: 'numeric', minute: '2-digit' })} ET` : '');
  const CROSS = 'M0-12V-4M0 4V12M-12 0H-4M4 0H12M7.5 0A7.5 7.5 0 1 1-7.5 0A7.5 7.5 0 1 1 7.5 0Z';
  const cross = (at = '') => `<g ${at} fill="none" stroke-linecap="round" pointer-events="none"><path d="${CROSS}" stroke="var(--surface)" stroke-width="5"/><path d="${CROSS}" stroke="var(--ink)" stroke-width="2.2"/></g>`;

  function draw(mapOnly) {
    const now = Date.now(), all = (N?.notices || []).map((n) => ({ ...n, state: stateOf(n, now) }));
    const cur = all.filter((n) => n.state !== 'past');
    const zoneNotice = (z) => cur.filter((n) => n.zone === z).sort((a, b) => !!a.standing - !!b.standing || (a.state === 'on' ? -1 : 1) - (b.state === 'on' ? -1 : 1) || a.start.localeCompare(b.start))[0];
    fit(); const el = $('map'), [W, h] = shape(), k = W / V.w, ky = k / FLAT, x0 = V.x - V.w / 2, x1 = V.x + V.w / 2, y0 = V.y - h / ky / 2, y1 = V.y + h / ky / 2;
    const X = (x) => +((x - x0) * k).toFixed(1), Y = (y) => +((y1 - y) * ky).toFixed(1);
    const path = (r) => 'M' + r.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + 'Z';
    const mid = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    const straits = V.w < 7; tips = [];
    const tip = (html) => tips.push(html) - 1;
    let s = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Map of airspace zones between Florida and Cuba. Details are listed below.">${sat.on ? '' : `<path d="${M.land.map(path).join('')}" fill="var(--land)"/>`}`;
    el.classList.toggle('photo', sat.on); sat.place({ x0, x1, y0, y1, W, h }, mapOnly !== true);
    // The Havana flight region: shaded while US airlines are barred from it, otherwise just outlined when zoomed out.
    const B = cur.find((n) => barring(n, now)), wide = V.w > 9.5;
    if (F && B) s += `<path class="z" data-i="${tip(`<b>US airlines barred</b><br>${esc(F.name)}<br>${span(B)}, ${esc(B.altitude || 'altitudes not stated')}`)}" d="${path(F.ring)}" fill="var(--critical)" fill-opacity=".2" stroke="var(--critical)" stroke-width="2"/>`;
    else if (F && wide) s += `<path d="${path(F.ring)}" fill="none" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="6 4"/>`;
    if (F && wide) s += `<text class="lab" x="${X(-80.4)}" y="${Y(20.55)}" text-anchor="middle" font-weight="600">${B ? 'US airlines barred' : 'Havana flight region'}</text>`;
    // Straight lines between airports, for orientation only.
    for (const [x, y] of [[-80.29, 25.79], [-82.53, 27.98]]) s += `<path d="M${X(x)} ${Y(y)}L${X(-82.41)} ${Y(22.99)}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="1.5 4" stroke-linecap="round" fill="none"/>`;
    const zones = M.zones.map((z) => ({ ...z, n: zoneNotice(z.name) })).sort((a, b) => !!a.n - !!b.n);
    const style = (n) => { const c = n.level === 'closed' ? '--critical' : '--warning'; return `fill="var(${c})" fill-opacity="${n.standing ? .12 : n.state === 'on' ? .7 : .25}" stroke="var(${c})" stroke-width="2"`; };
    for (const z of zones) {
      const i = tip(`<b>${esc(z.name)}</b>, ${KIND[z.type]}<br>${z.n ? `${z.n.standing ? 'Routine, in use most days' : z.n.state === 'on' ? 'Active now' : 'Scheduled'}: ${span(z.n)}` : 'No current notice on file'}`);
      s += `<path class="z" data-i="${i}" d="${path(z.ring)}" ${z.n ? style(z.n) : 'fill="var(--ink2)" fill-opacity=".04" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="4 3" stroke-opacity=".7"'}/>`;
    }
    for (const n of cur.filter((n) => n.ring)) s += `<path class="z" data-i="${tip(`<b>${esc(n.title || n.id)}</b><br>${span(n)}`)}" d="${path(n.ring)}" ${style(n)}/>`;
    for (const t of T?.tfrs || []) for (const r of t.rings) s += `<path class="z" data-i="${tip(`<b>FAA ${esc(t.id)}</b>, temporary restriction<br>${esc(t.title)}`)}" d="${path(r)}" fill="var(--c5)" fill-opacity=".22" stroke="var(--c5)" stroke-width="1.5"/>`;
    for (const z of zones) {
      const [a, b] = z.name === 'W-174B' ? [-83.6, 24.55] : mid(z.ring);
      if (z.n && (straits || !z.n.standing)) s += `<text class="lab" x="${X(a)}" y="${Y(b) + 4}" text-anchor="middle" font-weight="600">${esc(z.name)}</text>`;
      else if (straits && z.type === 'W' && !['W-174E', 'W-174H', 'W-174F', 'W-174G', 'W-465D', 'W-465A'].includes(z.name) && a > x0 + .3 && a < x1 - .3 && b < y1 - .1) s += `<text class="zl" x="${X(a)}" y="${Y(b) + 3}" text-anchor="middle">${esc(z.name)}</text>`;
    }
    const where = (p) => { if (F && B && inside([p.lon, p.lat], F.ring)) return 'inside the area US airlines are barred from'; const z = zones.find((z) => z.n && inside([p.lon, p.lat], z.ring)); return z ? `within the ${z.name} outline (${z.n.state === 'on' ? 'active' : 'scheduled'})` : ''; };
    const alt = (p) => Number.isFinite(p.alt) ? `${Math.round(p.alt / 100) * 100 >= 1000 ? (Math.round(p.alt / 100) * 100).toLocaleString('en-US') : p.alt} ft` : 'altitude unknown';
    const others = $('others').checked ? O : O.filter((p) => p.kind === 'military'), rank = (p) => p.kind === 'military' ? 2 : shapeOf(p) === 'prop' ? 0 : 1, seenHere = others.filter((p) => p.lon >= x0 && p.lon <= x1 && p.lat >= y0 && p.lat <= y1).sort((a, b) => rank(a) - rank(b));   // small planes underneath, military on top
    const size = Math.max(.44, Math.min(.92, 1.02 - V.w * .045)) * (wide && W < 500 ? .75 : 1);
    // The chosen aircraft's path so far, ending at its live position.
    const live_ = pick && [...(P || []), ...O].find((p) => same(p, pick));
    if (pick && live_) Object.assign(pick, { lat: live_.lat, lon: live_.lon, alt: live_.alt, lost: false }); else if (pick) pick.lost = true;
    if (pick?.path?.length) {
      const d = 'M' + [...pick.path, [pick.lon, pick.lat]].map(([x, y]) => `${X(x)} ${Y(y)}`).join('L');
      s += `<path d="${d}" fill="none" stroke="var(--surface)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/><path d="${d}" fill="none" stroke="var(--c1)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/><circle cx="${X(pick.path[0][0])}" cy="${Y(pick.path[0][1])}" r="4.5" fill="var(--surface)" stroke="var(--c1)" stroke-width="2.5" pointer-events="none"/>`;
    }
    if (pick) s += `<circle cx="${X(pick.lon)}" cy="${Y(pick.lat)}" r="13" fill="none" stroke="var(--c1)" stroke-width="2.5" pointer-events="none"/>`;
    hits = [...seenHere, ...(P || [])];
    for (const [n, x, y, side] of PORTS) {
      if (!straits && n === 'Varadero' || wide && ['Santa Clara', 'Holguín'].includes(n)) continue;
      if (y > y1 - V.w * .02 || x < x0 || x > x1 || y < y0 + V.w * .01) continue;
      const right = X(x) > W - 80, gap = strikes.some((q) => Math.hypot(X(q.lon) - X(x), Y(q.lat) - Y(y)) < 14) ? 17 : 7;   // clears a strike marker
      s += `<circle cx="${X(x)}" cy="${Y(y)}" r="3.5" fill="var(--ink)"/><text class="lab" x="${side === 'n' ? X(x) : X(x) + (right ? -gap : gap)}" y="${Y(y) + (side === 'n' ? -7 : 4)}" text-anchor="${side === 'n' ? 'middle' : right ? 'end' : 'start'}">${n}</text>`;
    }
    for (const q of strikes) {
      if (q.lon < x0 || q.lon > x1 || q.lat < y0 || q.lat > y1) continue;
      const i = tip(`<b>${esc(q.by || 'Reported strike')}</b>, ${when(q)}<br>${esc(q.place)}<br>Approximate location`), a = X(q.lon), b = Y(q.lat);
      s += cross(`transform="translate(${a} ${b})"`) + `<circle class="z" data-i="${i}" cx="${a}" cy="${b}" r="15" fill="transparent"/>`;
      if (strikes.length < 4 || !wide) s += `<text class="lab" x="${a + (a < 90 ? 16 : -16)}" y="${b - 3}" text-anchor="${a < 90 ? 'start' : 'end'}" font-weight="600">Strike ${dlabel(q.date)}</text>`;
    }
    for (const [j, p] of seenHere.entries()) {
      const i = tip(`<b>${esc(p.name)}</b>${p.type ? `, ${esc(p.type)}` : ''}<br>${alt(p)}${p.age > 90 ? `, last seen ${Math.round(p.age / 60)} min ago` : ''}${where(p) ? '<br>' + where(p) : ''}`), a = X(p.lon), b = Y(p.lat);
      const mil = p.kind === 'military', small = !mil && ['prop', 'heli'].includes(shapeOf(p)), faded = p.age > 90 ? 'opacity=".5"' : '';
      s += (small && size < .6 ? `<circle cx="${a}" cy="${b}" r="1.7" fill="var(--air)" fill-opacity=".55"/>` : icon_(p, a, b, size * (mil ? 1.45 : small ? .8 : 1), mil ? 'var(--mil)' : 'var(--air)', faded)) + `<circle class="z" data-i="${i}" data-p="${j}" cx="${a}" cy="${b}" r="${wide ? 8 : 12}" fill="transparent"/>`;
    }
    for (const [j, p] of (P || []).entries()) {
      if (p.lon < x0 || p.lon > x1 || p.lat < y0 || p.lat > y1) continue;
      const i = tip(`<b>${esc(p.ident)}</b>, ${alt(p)}${where(p) ? '<br>' + where(p) : ''}`), a = X(p.lon), b = Y(p.lat);
      s += `<g>${icon_(p, a, b, 1.15, 'var(--c1)')}<circle class="z" data-i="${i}" data-p="${seenHere.length + j}" cx="${a}" cy="${b}" r="18" fill="transparent"/><text class="lab" x="${a + (a > W - 80 ? -13 : 13)}" y="${b - 8}" text-anchor="${a > W - 80 ? 'end' : 'start'}" font-weight="600">${esc(p.ident)}</text></g>`;
    }
    vec.innerHTML = s + '</svg>';
    $('airplanes').innerHTML = (Array.isArray(P) && misses ? `Positions from ${time(asOf)} ET, reconnecting. ` : '') + (P === null ? 'Loading live positions.' : P === false ? `Live plane positions are unavailable right now: ${esc(why)}. The page keeps trying.` :
      (P.length ? `<b>Live now:</b> ${P.map((p) => `${live(p.ident)} at ${alt(p)}${where(p) ? ', ' + where(p) : ''}`).join('; ')}. ` : 'No tracked Havana flight is showing right now. ') +
      (full && F && $('others').checked ? (() => { const l = others.filter((p) => inside([p.lon, p.lat], F.ring)), air = [...new Set(l.filter((p) => p.id).map((p) => p.id))].sort(); return `<b>In Cuban airspace now:</b> ${l.length ? `${l.length} other aircraft${air.length ? ` (${air.slice(0, 12).map(esc).join(', ')}${l.length > Math.min(12, air.length) ? ' and more' : ''})` : ''}` : 'no other aircraft showing'}. `; })() : '') +
      (/fi/.test(src) ? 'Positions: <a href="https://adsb.fi">adsb.fi</a>. Flown paths' : 'Positions and flown paths') + ': <a href="https://adsb.lol">adsb.lol</a>, under the <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>. Coverage near Cuba has gaps, so a missing plane doesn’t mean a cancelled flight.');
    $('zout').disabled = V.w >= Math.min(LIMIT[2] - LIMIT[0], (LIMIT[3] - LIMIT[1]) / (h / W * FLAT)) - .01; $('zin').disabled = V.w <= 1.21;
    if (mapOnly === true) return;
    card();

    const on = cur.filter((n) => n.state === 'on' && !n.standing), soon = cur.filter((n) => n.state === 'soon' && !n.standing).sort((a, b) => a.start.localeCompare(b.start)), closed = cur.filter((n) => n.level === 'closed' && n.state === 'on');
    const age = N ? (now - Date.parse(N.checked)) / 3600e3 : Infinity, names = (l) => [...new Set(l.map((n) => n.zone || n.title || n.id))].map(esc).join(', ');
    $('airnow').innerHTML = !N ? 'The list of activation notices could not be loaded.' :
      (closed.length ? `<b>${names(closed)}</b> until ${time(closed[0].end)} ET.` : on.length ? `<b>${names(on)} active now</b>, until ${time(on[0].end)} ET. ` : soon.length ? `<b>${names(soon)} scheduled</b>, ${span(soon[0])}. ` : age > 24 ? '<b>Activation status unknown.</b> ' : '<b>No activation notice on file for now.</b> ') +
      (closed.length ? '' : age > 24 ? '' : 'No notice on file bars airlines from Cuba.');
    const leg = P?.length ? [`<span>${legendIcon('jet', 'var(--c1)')}Tracked Havana flight</span>`] : [];
    if (others.some((p) => p.kind !== 'military')) leg.push(`<span>${legendIcon('jet', 'var(--air)')}Other aircraft</span>`);
    if (size < .6 && others.some((p) => p.kind !== 'military' && ['prop', 'heli'].includes(shapeOf(p)))) leg.push('<span><i class="dot"></i>Small aircraft</span>');
    if (others.some((p) => p.kind === 'military')) leg.push(`<span>${legendIcon('jet', 'var(--mil)')}Military aircraft</span>`);
    if (strikes.length) leg.push(`<span><svg class="pl" viewBox="-14 -14 28 28" aria-hidden="true">${cross()}</svg>Reported strike</span>`);
    if (on.some((n) => n.level !== 'closed')) leg.push('<span><i style="background:var(--warning)"></i>Active warning</span>');
    if (cur.some((n) => n.standing)) leg.push('<span><i class="up" style="opacity:.55"></i>Routine military area</span>');
    if (soon.length) leg.push('<span><i class="up"></i>Scheduled warning</span>');
    if (B && F || closed.some((n) => n.zone || n.ring)) leg.push('<span><i style="background:var(--critical)"></i>US airlines barred</span>');
    if (T?.tfrs.length) leg.push('<span><i style="background:var(--c5)"></i>Temporary restriction</span>');
    $('maplegend').innerHTML = leg.join('') + '<span><i class="zone"></i>Zone with no current notice</span><span><i class="route"></i>Direct line to Havana</span>';
    const hit = strikes.map((q) => `<li><b>${esc(q.by || 'Reported strike')}: ${esc(q.place)}</b><br><span>${when(q)}. ${esc(q.detail)} The map marker is approximate. ${/^https:/.test(q.url || '') ? `<a href="${esc(q.url)}">Source</a>` : ''}</span></li>`).join('');
    const notice = (n) => `<li><b>${esc(n.zone || n.title || '')}</b> ${n.standing ? 'Routine' : { on: 'Active now', soon: 'Scheduled', past: n.replaced ? 'Replaced' : n.lifted ? 'Lifted early' : 'Ended' }[n.state]}<br><span>${span(n)}${n.altitude ? `, ${esc(n.altitude)}` : ''}. Notice ${esc(n.id)}. ${/^https:/.test(n.url || '') ? `<a href="${esc(n.url)}">Source</a>` : ''}</span></li>`, list = [...[...cur].sort((x, y) => barring(y, now) - barring(x, now) || !!x.standing - !!y.standing), ...all.filter((n) => n.state === 'past').slice(-2).reverse()], main = (n) => n.state !== 'past' && !n.standing;
    // Current and coming notices stay in view. The rest folds away.
    $('airlist').innerHTML = hit + list.filter(main).map(notice).join('');
    $('airold').innerHTML = list.filter((n) => !main(n)).map(notice).join('') + (T?.tfrs || []).map((t) => `<li><b>${esc(t.title || t.id)}</b> Temporary restriction<br><span>Type: ${esc(t.type === 'VIP' ? 'VIP movement' : t.type.toLowerCase() || 'not stated')}. FAA notice ${esc(t.id)}. <a href="https://tfr.faa.gov/">FAA list</a></span></li>`).join('');
    $('airmore').hidden = !$('airold').innerHTML;
    $('airnote').textContent = (F && (B || wide) ? 'The Havana flight region is the airspace Cuba’s controllers manage, which reaches past the island. Its outline is approximate, from the VATSpy Data Project (CC BY-SA 4.0). ' : '') + (B ? 'The ban covers US airlines, not foreign ones. ' : '') + 'A warning area means possible hazardous activity. It does not close the airspace to airlines. ' +
      (N ? (N.direct ? `Notices are read automatically from published NOTAMs every few hours, last checked ${time(N.checked)} ET. Some, including Cuban notices, are added from news reports. Routine areas have been reserved for military use on most days for a long time. ` : `Activation notices are gathered from news reports several times a day and can lag or miss some, last checked ${time(N.checked)} ET. `) + (age > 24 ? 'That is over a day ago, so newer notices may be missing. ' : '') : '') +
      (T ? `Temporary restrictions come from the FAA automatically, last updated ${time(T.checked)} ET.` + (now - Date.parse(T.checked) > 14 * 3600e3 ? ' They may be out of date.' : '') : 'Temporary restrictions have not loaded yet.') + ' Not for flight planning.';
  }
  // Tapping an aircraft shows the path it has flown today. Private aircraft come without an ID, so they have no path.
  const same = (p, q) => q.hex ? p.hex === q.hex : q.id ? p.id === q.id : p === q.ref;
  // Keeps the latest leg only: cuts at the last long gap in time, and drops time on the ground.
  function leg_(t) {
    let from = 0; const pts = t.trace || [];
    for (let i = 1; i < pts.length; i++) if (pts[i][0] - pts[i - 1][0] > 2700 || pts[i - 1][3] === 'ground' || pts[i][6] & 2) from = i;
    const air = pts.slice(from).filter((p) => p[3] !== 'ground' && Number.isFinite(p[1]) && Number.isFinite(p[2])), step = Math.max(1, Math.floor(air.length / 700));
    return { path: air.filter((p, i) => i % step === 0 || i === air.length - 1).map((p) => [p[2], p[1]]), since: air.length ? (t.timestamp + air[0][0]) * 1000 : null };
  }
  async function choose(p) {
    const me = pick = { ref: p, hex: p.hex || '', id: p.id || '', name: p.ident || p.name, type: p.type || '', kind: p.kind, lat: p.lat, lon: p.lon, alt: p.alt, state: p.hex ? 'loading' : p.kind === 'private' ? 'private' : 'none' };
    draw();
    if (!p.hex) return;
    try {
      const r = await fetch(`${RELAY}?path=${p.hex}`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw r.status;
      const got = leg_(await r.json()); if (!got.path.length) throw 404;
      Object.assign(me, got, { state: 'ok' });
    } catch (e) { me.state = e === 429 ? 'limit' : 'none'; }
    if (pick === me) draw();
  }
  function card() {
    const el = $('picked'); el.hidden = !pick; if (!pick) return;
    const p = pick, alt = Number.isFinite(p.alt) ? `${(Math.round(p.alt / 100) * 100).toLocaleString('en-US')} ft` : 'altitude unknown';
    const note = { loading: 'Loading its path.', ok: `The blue line is the path flown since ${time(p.since, { hour: 'numeric', minute: '2-digit' })} ET, where receivers picked it up.`, private: 'Paths are shown for airline and military aircraft only.', limit: 'The daily limit for flight paths has been reached. Try again tomorrow.', none: 'No path is available for this aircraft.' }[p.state];
    const fa = p.id ? ` <a href="https://www.flightaware.com/live/flight/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Origin and destination on FlightAware</a>` : '';
    el.querySelector('p').innerHTML = `<b>${esc(p.name)}</b>${p.type ? `, ${esc(p.type)}` : ''}, ${p.lost ? 'no longer in view' : alt}. ${note}${fa}`;
  }
  $('unpick').onclick = () => { pick = null; draw(); };
  // Drag to move, pinch or use the buttons to zoom, tap for details. Handlers sit on the container because each redraw replaces the drawing.
  const touch = new Map(), pane = $('map'), box = $('tip'); let moved = 0, queued = false, settle;
  const soon_ = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(true); }); } clearTimeout(settle); settle = setTimeout(() => { if (!touch.size) draw(); }, 300); };
  function zoom(f, px, py) {                                                   // keeps the point under the fingers still
    const r = pane.getBoundingClientRect(), dx = px == null ? 0 : (px - r.left) / r.width - .5, dy = py == null ? 0 : (py - r.top - r.height / 2) / r.width * FLAT, was = V.w;
    V.w *= f; fit(); V.x += dx * (was - V.w); V.y -= dy * (was - V.w); box.hidden = true; soon_();
  }
  const detail = (e) => {
    const i = document.elementFromPoint(e.clientX, e.clientY)?.dataset?.i;
    if (i == null || !tips[i]) { box.hidden = true; return; }
    box.innerHTML = tips[i]; box.hidden = false;
    box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, e.clientX - box.offsetWidth / 2)) + 'px';
    box.style.top = Math.max(8, e.clientY - box.offsetHeight - 16) + 'px';
  };
  pane.onpointerdown = (e) => { if (e.button) return; if (!touch.size) moved = 0; touch.set(e.pointerId, [e.clientX, e.clientY]); pane.setPointerCapture(e.pointerId); };
  pane.onpointermove = (e) => {
    const old = touch.get(e.pointerId);
    if (!old) { if (e.pointerType === 'mouse') detail(e); return; }
    const all = [...touch.values()], mid = (l) => [l.reduce((s, p) => s + p[0], 0) / l.length, l.reduce((s, p) => s + p[1], 0) / l.length], gap = (l) => l.length > 1 ? Math.hypot(l[0][0] - l[1][0], l[0][1] - l[1][1]) : 0;
    const m0 = mid(all), g0 = gap(all); touch.set(e.pointerId, [e.clientX, e.clientY]);
    const now = [...touch.values()], m1 = mid(now), g1 = gap(now), W = pane.getBoundingClientRect().width;
    moved += Math.hypot(e.clientX - old[0], e.clientY - old[1]);
    if (moved < 6 && touch.size < 2) return;
    box.hidden = true; pane.classList.add('drag');
    V.x -= (m1[0] - m0[0]) / W * V.w; V.y += (m1[1] - m0[1]) / W * V.w * FLAT;
    if (g0 > 10 && g1 > 10) zoom(g0 / g1, ...m1); else { fit(); soon_(); }
  };
  pane.onpointerup = pane.onpointercancel = (e) => {
    if (!touch.delete(e.pointerId) || touch.size) return;
    pane.classList.remove('drag');
    if (e.type !== 'pointerup' || moved >= 6) return draw();
    const j = document.elementFromPoint(e.clientX, e.clientY)?.dataset?.p;
    if (j != null && hits[j]) { box.hidden = true; choose(hits[j]); } else detail(e);
  };
  pane.onpointerleave = (e) => { if (e.pointerType === 'mouse' && !touch.size) box.hidden = true; };
  pane.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(e.deltaY * .004), e.clientX, e.clientY); }, { passive: false });
  pane.onkeydown = (e) => {
    const step = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key];
    if (step) { V.x += step[0] * V.w; V.y += step[1] * V.w; soon_(); } else if (e.key === '+' || e.key === '=') zoom(.6); else if (e.key === '-') zoom(1 / .6); else return;
    e.preventDefault();
  };

  setInterval(async () => { N = await allNotices().catch(() => N); }, 10 * 60e3);
  satelliteControls(sat, () => draw()); $('others').onchange = () => draw(); draw(); setInterval(() => { if (!touch.size) draw(); }, 60e3);
  $('zin').onclick = () => zoom(.6); $('zout').onclick = () => zoom(1 / .6); $('zhome').onclick = () => { V = { ...HOME }; draw(); };
  let w = 0; new ResizeObserver(() => { const n = $('map').clientWidth; if (n && n !== w) { w = n; draw(); } }).observe($('map'));
  for (let i = 0; i < 40 && !S; i++) await new Promise((r) => setTimeout(r, 250));
  if (S) { planes(); setInterval(planes, 30e3); document.addEventListener('visibilitychange', planes); }
})();
