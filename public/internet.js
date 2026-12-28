// Cuba internet traffic. Uses helpers from app.js.
(async () => {
  if (demo) return;
  const D = await get('data/internet.json').catch(() => null);
  if (!D?.hours) return;
  $('net').hidden = false;
  const old = (Date.now() - Date.parse(D.through)) / H > 14;
  const [name, col, ic] = old ? ['Out of date', '--ink2', 'q'] : { normal: ['Normal', '--good', 'ok'], low: ['Below normal', '--warning', 'down'], drop: ['Sharp drop', '--critical', 'down'], unknown: ['Not enough data', '--ink2', 'q'] }[D.level];
  $('netnow').innerHTML = `<span class="st"><b>${icon(ic, col)} ${name}.</b></span> ` + (D.ratio == null ? '' : `Traffic in the ${old ? 'last recorded' : 'latest'} 3 hours was ${Math.round(D.ratio * 100)}% of typical for that time of day.`);
  $('netnote').innerHTML = `Data through ${time(D.through)} ET. On the chart, 100% is the busiest hour shown. A drop can mean a power cut, damage or a shutdown. Power cuts are common in Cuba, so check the news before reading more into it. Source: <a href="https://radar.cloudflare.com/cu">Cloudflare Radar</a> (CC BY-NC 4.0).`;
  $('netout').innerHTML = (D.outages || []).slice(0, 3).map((o) => `<li><b>${time(o.start, { month: 'short', day: 'numeric' })}: ${esc((o.cause || 'Outage').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()))}.</b> <span>${esc(o.text)} ${/^https:/.test(o.url) ? `<a href="${esc(o.url)}">Source</a>` : ''}</span></li>`).join('');
  function draw() {
    const el = $('netchart'), hs = D.hours, W = Math.max(300, el.clientWidth || 340), h = 190, L = 40, R = 8, T = 10, B = 24;
    const top = Math.max(...hs.flatMap((r) => [r.v, r.typical || 0])) || 1, x = (i) => L + (W - L - R) * i / (hs.length - 1), y = (v) => h - B - (h - B - T) * v / top;
    const line = (k) => { let d = '', pen = 0; hs.forEach((r, i) => { if (r[k] == null) { pen = 0; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r[k]).toFixed(1)}`; pen = 1; }); return d; };
    let g = [0, .5, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${y(top * f)}" y2="${y(top * f)}" stroke="var(${f ? '--grid' : '--axis'})"/><text x="${L - 6}" y="${y(top * f) + 4}" text-anchor="end">${f * 100}%</text>`).join('');
    let n = 0; const every = W < 480 ? 2 : 1;
    hs.forEach((r, i) => { if (new Date(r.t).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }) === '12' && !(n++ % every) && x(i) > L + 14 && x(i) < W - 20) g += `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${time(r.t, { month: 'short', day: 'numeric' })}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Cuba internet traffic by hour over the past week, against a typical day">${g}<path d="${line('typical')}" fill="none" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="3 3"/><path d="${line('v')}" fill="none" stroke="var(--c1)" stroke-width="2" stroke-linejoin="round"/><line class="c" y1="${T}" y2="${h - B}" stroke="var(--ink2)" opacity="0"/></svg>`;
    const svg = el.firstChild, c = svg.querySelector('.c'), tip = $('tip');
    svg.onpointermove = svg.onpointerdown = (e) => {
      const b = svg.getBoundingClientRect(), i = Math.max(0, Math.min(hs.length - 1, Math.round(((e.clientX - b.left) * W / b.width - L) / (W - L - R) * (hs.length - 1)))), r = hs[i];
      c.setAttribute('x1', x(i)); c.setAttribute('x2', x(i)); c.setAttribute('opacity', .5);
      tip.innerHTML = `<b>${time(r.t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' })} ET</b><br>${r.typical ? `${Math.round(r.v / r.typical * 100)}% of typical` : 'No comparison yet'}`; tip.hidden = false;
      tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, e.clientX - tip.offsetWidth / 2)) + 'px'; tip.style.top = Math.max(8, b.top - tip.offsetHeight - 4) + 'px';
    };
    svg.onpointerleave = () => { tip.hidden = true; c.setAttribute('opacity', 0); };
  }
  draw(); let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(); } });
})();
