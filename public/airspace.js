// Airspace map. Uses $, esc, time, TZ and demo from app.js.
(async () => {
  if (demo) return;
  const [M, N, T] = await Promise.all([get('map.json'), get('notices.json'), get('data/airspace.json').catch(() => null)].map((p) => Promise.resolve(p).catch(() => null)));
  if (!M) return;
  $('air').hidden = false;
  const VIEW = { straits: [-84, 22.5, -79.3, 26.4], cuba: [-85.4, 19.4, -73.8, 26.4] };
  const KIND = { W: 'Warning area', R: 'Restricted area', D: 'Danger area (Bahamas)', P: 'Prohibited area (Bahamas)' };
  const PORTS = [['Miami', -80.29, 25.79, 'e'], ['Tampa', -82.53, 27.98], ['Key West', -81.76, 24.56, 'n'], ['Havana', -82.41, 22.99, 'e'], ['Varadero', -81.44, 23.03, 'e'], ['Santa Clara', -79.94, 22.49, 'e'], ['Camagüey', -77.85, 21.42, 'n'], ['Holguín', -76.32, 20.79, 'e'], ['Santiago', -75.84, 19.97, 'e']];
  const span = (n) => `${time(n.start)} to ${time(n.end)} ET`;
  const stateOf = (n, now) => now < Date.parse(n.start) ? 'soon' : now < Date.parse(n.end) ? 'on' : 'past';

  function draw() {
    const now = Date.now(), all = (N?.notices || []).map((n) => ({ ...n, state: stateOf(n, now) }));
    const live = all.filter((n) => n.state !== 'past');
    const zoneNotice = (z) => live.filter((n) => n.zone === z).sort((a, b) => (a.state === 'on' ? -1 : 1) - (b.state === 'on' ? -1 : 1) || a.start.localeCompare(b.start))[0];
    const el = $('map'), [x0, y0, x1, y1] = VIEW[$('view').value], W = Math.max(300, el.clientWidth || 340), k = W / (x1 - x0), ky = k / Math.cos((y0 + y1) / 2 * Math.PI / 180), h = Math.round((y1 - y0) * ky);
    const X = (x) => +((x - x0) * k).toFixed(1), Y = (y) => +((y1 - y) * ky).toFixed(1);
    const path = (r) => 'M' + r.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + 'Z';
    const mid = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    const straits = $('view').value === 'straits', tips = [];
    const tip = (html) => tips.push(html) - 1;
    let s = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Map of airspace zones between Florida and Cuba. Details are listed below."><path d="${M.land.map(path).join('')}" fill="var(--land)"/>`;
    // Straight lines between airports, for orientation only.
    for (const [x, y] of [[-80.29, 25.79], [-82.53, 27.98]]) s += `<path d="M${X(x)} ${Y(y)}L${X(-82.41)} ${Y(22.99)}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="1.5 4" stroke-linecap="round" fill="none"/>`;
    const zones = M.zones.map((z) => ({ ...z, n: zoneNotice(z.name) })).sort((a, b) => !!a.n - !!b.n);
    const style = (n) => { const c = n.level === 'closed' ? '--critical' : '--warning'; return `fill="var(${c})" fill-opacity="${n.state === 'on' ? .7 : .25}" stroke="var(${c})" stroke-width="2"`; };
    for (const z of zones) {
      const i = tip(`<b>${esc(z.name)}</b>, ${KIND[z.type]}<br>${z.n ? `${z.n.state === 'on' ? 'Active now' : 'Scheduled'}: ${span(z.n)}` : 'No current notice on file'}`);
      s += `<path class="z" data-i="${i}" d="${path(z.ring)}" ${z.n ? style(z.n) : 'fill="var(--ink2)" fill-opacity=".04" stroke="var(--ink2)" stroke-width="1" stroke-dasharray="4 3" stroke-opacity=".7"'}/>`;
    }
    for (const n of live.filter((n) => n.ring)) s += `<path class="z" data-i="${tip(`<b>${esc(n.title || n.id)}</b><br>${span(n)}`)}" d="${path(n.ring)}" ${style(n)}/>`;
    for (const t of T?.tfrs || []) for (const r of t.rings) s += `<path class="z" data-i="${tip(`<b>FAA ${esc(t.id)}</b>, temporary restriction<br>${esc(t.title)}`)}" d="${path(r)}" fill="var(--c5)" fill-opacity=".22" stroke="var(--c5)" stroke-width="1.5"/>`;
    for (const z of zones) {
      const [a, b] = z.name === 'W-174B' ? [-83.6, 24.55] : mid(z.ring);
      if (z.n) s += `<text class="lab" x="${X(a)}" y="${Y(b) + 4}" text-anchor="middle" font-weight="600">${esc(z.name)}</text>`;
      else if (straits && z.type === 'W' && !['W-174E', 'W-174H', 'W-174F', 'W-174G', 'W-465D', 'W-465A'].includes(z.name) && a > x0 + .3 && a < x1 - .3 && b < y1 - .1) s += `<text class="zl" x="${X(a)}" y="${Y(b) + 3}" text-anchor="middle">${esc(z.name)}</text>`;
    }
    for (const [n, x, y, side] of PORTS) {
      if (!straits && n === 'Varadero') continue;
      if (y > y1 || x < x0 || x > x1 || y < y0 + .02) continue;
      const right = X(x) > W - 80;
      s += `<circle cx="${X(x)}" cy="${Y(y)}" r="3.5" fill="var(--ink)"/><text class="lab" x="${side === 'n' ? X(x) : X(x) + (right ? -7 : 7)}" y="${Y(y) + (side === 'n' ? -7 : 4)}" text-anchor="${side === 'n' ? 'middle' : right ? 'end' : 'start'}">${n}</text>`;
    }
    el.innerHTML = s + '</svg>';
    const svg = el.firstChild, box = $('tip');
    svg.onpointerdown = svg.onpointermove = (e) => {
      const i = e.target.dataset?.i; if (i == null) { box.hidden = true; return; }
      box.innerHTML = tips[i]; box.hidden = false;
      box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, e.clientX - box.offsetWidth / 2)) + 'px';
      box.style.top = Math.max(8, e.clientY - box.offsetHeight - 16) + 'px';
    };
    svg.onpointerleave = (e) => { if (e.pointerType === 'mouse') box.hidden = true; };

    const on = live.filter((n) => n.state === 'on'), soon = live.filter((n) => n.state === 'soon'), closed = live.filter((n) => n.level === 'closed');
    const age = N ? (now - Date.parse(N.checked)) / 3600e3 : Infinity, names = (l) => [...new Set(l.map((n) => n.zone || n.title || n.id))].map(esc).join(', ');
    $('airnow').innerHTML = !N ? 'The list of activation notices could not be loaded.' :
      (on.length ? `<b>${names(on)} active now</b>, until ${time(on[0].end)} ET. ` : soon.length ? `<b>${names(soon)} scheduled</b>, ${span(soon[0])}. ` : age > 24 ? '<b>Activation status unknown.</b> ' : '<b>No activation notice on file for now.</b> ') +
      (closed.length ? 'At least one notice bars airlines.' : age > 24 ? '' : 'No notice on file bars airlines from Cuba.');
    const leg = [];
    if (on.length) leg.push('<span><i style="background:var(--warning)"></i>Active warning</span>');
    if (soon.length) leg.push('<span><i class="up"></i>Scheduled warning</span>');
    if (closed.length) leg.push('<span><i style="background:var(--critical)"></i>Airlines barred</span>');
    if (T?.tfrs.length) leg.push('<span><i style="background:var(--c5)"></i>Temporary restriction</span>');
    $('maplegend').innerHTML = leg.join('') + '<span><i class="zone"></i>Zone with no current notice</span><span><i class="route"></i>Direct line to Havana</span>';
    $('airlist').innerHTML = [...live, ...all.filter((n) => n.state === 'past').slice(-2).reverse()].map((n) => `<li><b>${esc(n.zone || n.title || '')}</b> ${{ on: 'Active now', soon: 'Scheduled', past: 'Ended' }[n.state]}<br><span>${span(n)}${n.altitude ? `, ${esc(n.altitude)}` : ''}. Notice ${esc(n.id)}. ${/^https:/.test(n.url || '') ? `<a href="${esc(n.url)}">Source</a>` : ''}</span></li>`).join('') +
      (T?.tfrs || []).map((t) => `<li><b>${esc(t.title || t.id)}</b> Temporary restriction<br><span>Type: ${esc(t.type === 'VIP' ? 'VIP movement' : t.type.toLowerCase() || 'not stated')}. FAA notice ${esc(t.id)}. <a href="https://tfr.faa.gov/">FAA list</a></span></li>`).join('');
    $('airnote').textContent = 'A warning area means possible hazardous activity. It does not close the airspace to airlines. ' +
      (N ? `Activation notices are gathered from news reports several times a day and can lag or miss some, last checked ${time(N.checked)} ET. ` + (age > 24 ? 'That is over a day ago, so newer notices may be missing. ' : '') : '') +
      (T ? `Temporary restrictions come from the FAA automatically, last updated ${time(T.checked)} ET.` + (now - Date.parse(T.checked) > 14 * 3600e3 ? ' They may be out of date.' : '') : 'Temporary restrictions have not loaded yet.') + ' Not for flight planning.';
  }
  $('view').onchange = draw; draw(); setInterval(draw, 60e3);
  let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(); } });
})();
