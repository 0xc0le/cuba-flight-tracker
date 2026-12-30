const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TZ = 'America/New_York', H = 3600e3;
const time = (t, o = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) => new Date(t).toLocaleString('en-US', { timeZone: TZ, ...o });
const dlabel = (d, o = { month: 'short', day: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const COLORS = { American: '--c1', Delta: '--c2', Southwest: '--c3', JetBlue: '--c4', United: '--c5' };
const icon = (kind, c) => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(${c})"/><path d="${{ ok: 'M7 12.5l3.4 3.4L17 9', down: 'M12 7v10M7.5 12.5L12 17l4.5-4.5', stop: 'M8 8l8 8M16 8l-8 8', alert: 'M12 6.5v6.5M12 17.2v.01', q: 'M7 12h10' }[kind]}" fill="none" stroke="${/warning|serious/.test(c) ? '#0b0b0b' : '#fff'}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const LEVEL = {
  normal: ['Flying normally', '--good', 'ok'], learning: ['Flying', '--good', 'ok'], reduced: ['Reduced', '--warning', 'down'],
  sharp: ['Sharp drop', '--serious', 'down'], halted: ['Halted', '--critical', 'stop'], ceased: ['Ceased', '--critical', 'stop'],
  unknown: ['Not enough data', '--ink2', 'q'], stale: ['Data out of date', '--ink2', 'q'],
  banned: ['Suspended', '--critical', 'stop'], afterban: ['Not yet resumed', '--warning', 'down'],
};
const demo = new URLSearchParams(location.search).get('demo');
let S, EV = [], BANS = [];
// A notice that bars US airlines from Havana: in force now, or over with no US landing recorded since it began.
const ban = (now = Date.now()) => {
  const by = (a, b) => b.end.localeCompare(a.end), on = BANS.filter((n) => Date.parse(n.start) <= now && now < Date.parse(n.end)).sort(by)[0];
  if (on) return { ...on, active: true };
  const last = BANS.filter((n) => Date.parse(n.end) <= now).sort(by)[0], L = S.status.lastLanding;
  return last && !(L && Date.parse(L.t) > Date.parse(last.start)) ? { ...last, active: false } : null;
};
const barred = (r) => ['scheduled', 'due'].includes(r.state) && BANS.some((n) => Date.parse(r.t) >= Date.parse(n.start) && Date.parse(r.t) < Date.parse(n.end));
// Notices read directly from the notice system, plus any gathered from news reports that it doesn't already cover.
async function allNotices() {
  const [news, feed] = await Promise.all(['notices.json', 'data/notams.json'].map((u) => get(u).catch(() => null)));
  if (!news && !feed?.checked) throw new Error('no notices');
  const now = Date.now(), T = Date.parse, key = (n) => n.zone || JSON.stringify(n.ring || n.id), next = new Map();
  for (const n of [...(feed?.notices || [])].sort((a, b) => a.start.localeCompare(b.start))) if (n.bars || !next.has(n.id + key(n)) && T(n.end) > now) next.set(n.bars ? n.id : n.id + key(n), { ...n, direct: true });
  const direct = [...next.values()];
  const extra = (news?.notices || []).filter((n) => {
    const twin = direct.find((d) => d.bars && d.id === n.id); if (twin) { twin.url = n.url; return false; }
    return !direct.some((d) => !d.standing && n.zone && d.zone === n.zone && T(d.start) < T(n.end) && T(n.start) < T(d.end));
  });
  return { checked: feed?.checked || news.checked, news: news?.checked, direct: !!feed?.checked, notices: [...direct, ...extra] };
}
const loadBans = async () => { BANS = (await allNotices()).notices.filter((n) => n.level === 'closed' && n.bars === 'havana'); };

// Follows the device until the visitor picks a side; the choice is remembered in this browser.
$('theme').onclick = () => {
  const el = document.documentElement, dark = el.dataset.theme ? el.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches;
  el.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('theme', el.dataset.theme); } catch {}
};

async function get(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
(async () => {
  try { S = await get(demo ? `demo-${demo === 'halt' ? 'halt' : 'normal'}.json` : 'data/summary.json'); } catch { $('empty').hidden = false; return; }
  if (!S.demo) { EV = await get('events.json').catch(() => []); await loadBans().catch(() => {}); }
  $('main').hidden = false;
  if (S.demo) { $('demo').hidden = false; $('demolinks').innerHTML = `Show <a href="?demo=normal">normal</a>, <a href="?demo=halt">halt</a> or <a href="?">live</a>.`; $('csv').hidden = true; }
  $('scope').onchange = $('range').onchange = charts;
  head(); tables(); charts(); countdown(); setInterval(countdown, 1000);
  let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; charts(); } });
  if (!S.demo) setInterval(async () => { try { S = await get('data/summary.json'); await loadBans().catch(() => {}); head(); tables(); charts(); countdown(); } catch {} }, 10 * 60e3);
})();

function head() {
  const s = S.status, age = S.demo ? 0 : (Date.now() - Date.parse(S.asOf)) / H;
  const B = S.demo ? null : ban(), known = ['halted', 'ceased'].includes(s.level) && age <= 14;
  const stale = age > 14, key = B?.active ? 'banned' : B && !known ? 'afterban' : stale ? 'stale' : s.level;
  const [name, col, ic] = LEVEL[key] || LEVEL.unknown;
  const src = ['banned', 'afterban'].includes(key) && /^https:/.test(B.url || '') ? ` <a href="${esc(B.url)}">Source</a>` : '';
  const reason = key === 'banned' ? `The FAA has barred US airlines from Cuban airspace until ${time(B.end)} ET. It can be extended or lifted early.` : key === 'afterban' ? `The FAA ban on US airlines ${B.lifted ? 'was lifted by' : B.direct ? 'ended' : 'was due to end'} ${time(B.end)} ET. No US landing in Havana has been recorded since it began.${B.direct ? '' : ' Check whether it was extended.'}` : stale ? `The last successful update was ${Math.floor(age)} hours ago, so this page cannot tell whether flights are still operating. Last known status: ${LEVEL[s.level][0].toLowerCase()}.` : s.reason;
  $('status').style.setProperty('--s', `var(${col})`);
  $('status').innerHTML = `<p class="lvl" style="margin:0">${icon(ic, col)}${name}</p><p>${esc(reason)}${src}</p>` + ((S.missed || S.errors)?.length ? `<p class="sub">${S.missed ? `FlightAware didn’t return data for ${esc(S.missed.join(', '))} in the latest update.` : 'Some smaller airports didn’t load in the latest update.'} The next run tries again.</p>` : '') + (S.asOf ? `<p class="sub">Flight data through ${time(S.asOf)} ET.</p>` : '');
  const L = s.lastLanding;
  const f = (label, big, small) => `<div><span>${label}</span><b>${big}</b><small>${small}</small></div>`;
  $('facts').innerHTML =
    f('Last US landing', L ? time(L.t, { hour: 'numeric', minute: '2-digit' }) : '–', L ? `${time(L.t, { weekday: 'short', month: 'short', day: 'numeric' })}, ${esc(L.carrier)} ${esc(L.ident)} from ${esc(L.from)}` : 'None on record') +
    f('Last 24 hours', s.last24 ?? '–', s.baseline != null ? `Typical day: ${s.baseline}` : 'Typical day not known yet') +
    f('Listed, next 24 hours', s.next24 ?? '–', B?.active ? 'As last reported. Any due during the FAA ban can’t fly' : 'Airlines can still cancel these') +
    f('From other countries', s.foreign24 ?? '–', 'Havana, last 24 hours');
}

// Counts down to the next US flight due into Havana. Demo data runs on its own clock.
const opened = Date.now();
function countdown() {
  const now = S.demo ? Date.parse(S.asOf) + Date.now() - opened : Date.now(), el = $('next');
  const open = S.board.filter((r) => ['scheduled', 'en route', 'due'].includes(r.state)).sort((a, b) => a.t.localeCompare(b.t));
  const next = open.find((r) => Date.parse(r.t) > now), late = open.filter((r) => Date.parse(r.t) <= now).at(-1);
  const old = !S.demo && now - Date.parse(S.asOf) > 14 * H;
  const id = (r) => S.demo ? esc(r.ident) : live(r.ident);
  const p = (n) => String(n).padStart(2, '0'), clock = (t) => { const s = Math.floor((Date.parse(t) - now) / 1000); return `<p class="cd" role="timer" aria-live="off">${Math.floor(s / 3600)}h ${p(Math.floor(s / 60) % 60)}m ${p(s % 60)}s</p>`; };
  const B = S.demo ? null : ban(now), flip = countdown.was !== undefined && countdown.was !== !!B?.active;
  countdown.was = !!B?.active; if (flip) { head(); tables(); }
  let html;
  if (B?.active) html = `<p>FAA ban on US flights to Cuba is due to end in</p>${clock(B.end)}<p class="sub">${time(B.end)} ET. Flights may not resume then. The ban can be extended, and airlines may cancel later flights too.</p>`;
  else if (B) html = `<p><b>Next US flight uncertain</b></p><p class="sub">The FAA ban was due to end ${time(B.end)} ET, but no US flight has been recorded landing since it began.${next ? ` The next one listed is ${id(next)}, due ${time(next.t)} ET.` : ''}</p>`;
  else if (next) {
    html = `<p>Next US flight due into Havana</p>${clock(next.t)}<p class="sub">${esc(next.carrier)} ${id(next)} from ${esc(next.from)}, ${next.state === 'en route' ? 'in the air, ' : ''}landing ${time(next.t)} ET. ${old ? 'This listing is out of date.' : next.state === 'en route' ? '' : 'The airline can still cancel it.'}</p>`;
  } else html = `<p><b>${old ? 'Next flight unknown' : 'No upcoming US flight listed'}</b></p><p class="sub">${old ? 'The flight data is out of date.' : 'None is on the Havana board for the next 24 hours as of the last update.'}</p>`;
  if (late && !B) html += `<p class="sub">${id(late)} was due ${time(late.t)} ET. The next update will show whether it landed.</p>`;
  if (el.dataset.k !== html) { // keep links tappable: only the timer text changes each second
    const cd = el.querySelector('.cd'), t = /<p class="cd"[^>]*>([^<]*)/.exec(html), rest = html.replace(/(<p class="cd"[^>]*>)[^<]*/, '$1');
    if (cd && t && el.dataset.r === rest) cd.textContent = t[1]; else el.innerHTML = html;
    el.dataset.r = rest; el.dataset.k = html;
  }
  el.hidden = false;
}

const rows = () => { const a = S.daily[$('scope').value], n = +$('range').value; return n ? a.slice(-n) : a; };
const ticks = (max) => { const step = [1, 2, 5, 10, 20, 50].find((s) => max / s <= 5) || 100, out = []; for (let v = 0; v < max + step; v += step) out.push(v); return out; };

function frame(el, data, max, h, label) {
  const W = Math.max(300, el.clientWidth || 340), L = 26, R = 8, T = 22, B = 24, tk = ticks(max), top = tk.at(-1);
  const x = (i) => L + (W - L - R) * (i + .5) / data.length, y = (v) => h - B - (h - B - T) * v / top;
  const every = Math.ceil(data.length / Math.max(2, Math.floor((W - L) / 72)));
  const g = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(${v ? '--grid' : '--axis'})"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('') +
    data.map((r, i) => (data.length - 1 - i) % every || x(i) < L + 16 ? '' : `<text x="${Math.min(x(i), W - 22)}" y="${h - 6}" text-anchor="middle">${dlabel(r.day)}</text>`).join('');
  return { W, h, x, y, T, B, L, R, band: (W - L - R) / data.length, open: `<svg viewBox="0 0 ${W} ${h}" tabindex="0" role="img" aria-label="${esc(label)}">`, g };
}

function charts() {
  const data = rows(), here = $('scope').value === 'havana' ? 'Havana' : 'all tracked Cuban airports';
  const used = Object.keys(COLORS).filter((c) => data.some((r) => r.regular[c]));
  const anyGap = data.some((r) => !r.complete);
  $('legend').innerHTML = used.map((c) => `<span><i style="background:var(${COLORS[c]})"></i>${c}</span>`).join('') + (anyGap ? '<span><i class="hatch"></i>Partial or no data</span>' : '');
  if (!data.length) { $('bars').innerHTML = $('lines').innerHTML = '<p class="none">No days recorded yet.</p>'; return; }
  const F = frame($('bars'), data, Math.max(1, ...data.map((r) => r.total)), 250, `Daily regular US landings, ${here}. Values are in the table below.`);
  const bw = Math.min(24, Math.max(2, F.band - 2));
  let b = F.open + `<defs><pattern id="h" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--axis)" stroke-width="1.5"/></pattern></defs>` + F.g;
  data.forEach((r, i) => {
    const X = F.x(i) - bw / 2;
    if (!r.complete) b += `<rect x="${F.x(i) - F.band / 2}" y="${F.T}" width="${F.band}" height="${F.h - F.B - F.T}" fill="url(#h)" opacity=".55"/>`;
    let acc = 0; const on = used.filter((c) => r.regular[c]);
    on.forEach((c, k) => {
      const y0 = F.y(acc), y1 = F.y(acc += r.regular[c]), topSeg = k === on.length - 1, gap = k ? 2 : 0, hh = Math.max(1, y0 - y1 - gap), q = topSeg ? Math.min(4, bw / 2, hh) : 0;
      b += `<path d="M${X} ${y1 + hh}V${y1 + q}Q${X} ${y1} ${X + q} ${y1}H${X + bw - q}Q${X + bw} ${y1} ${X + bw} ${y1 + q}V${y1 + hh}Z" fill="var(${COLORS[c]})"/>`;
    });
    if (r.complete && !r.total) b += `<text x="${F.x(i)}" y="${F.y(0) - 5}" text-anchor="middle" style="fill:var(--ink);font-weight:600">0</text>`;
    if (EV.some((e) => e.date === r.day)) b += `<path d="M${F.x(i)} 5l5 5-5 5-5-5z" fill="var(--ink)"/>`;
  });
  $('bars').innerHTML = b + `<rect class="cur" y="${F.T}" width="${F.band}" height="${F.h - F.B - F.T}" fill="var(--ink)" opacity="0"/></svg>`;
  $('legend').innerHTML += data.some((r) => EV.some((e) => e.date === r.day)) ? '<span><i class="dia"></i>Event, see timeline</span>' : '';
  hover($('bars'), data, F, (r) => `<b>${dlabel(r.day, { weekday: 'short', month: 'short', day: 'numeric' })}</b>${r.complete ? '' : ' (partial data)'}<br>` + (used.filter((c) => r.regular[c]).map((c) => `${c}: ${r.regular[c]}<br>`).join('')) + `Regular US total: ${r.total}` + (r.other ? `<br>Charter or cargo: ${r.other}` : '') + EV.filter((e) => e.date === r.day).map((e) => `<br>◆ ${esc(e.label)}`).join(''));

  const pts = data.filter((r) => r.avg7 != null);
  $('legend2').innerHTML = `<span><i style="background:var(--c1)"></i>Regular US</span><span><i style="background:var(--ink2)"></i>Other countries</span>`;
  if (pts.length < 2) { $('lines').innerHTML = '<p class="none">This starts after 8 full days of data.</p>'; return; }
  const G = frame($('lines'), data, Math.max(1, ...pts.flatMap((r) => [r.avg7, r.foreignAvg7])), 200, `Seven-day average landings, ${here}`);
  const line = (k, c) => { let d = '', pen = 0; data.forEach((r, i) => { if (r[k] == null) { pen = 0; return; } d += `${pen ? 'L' : 'M'}${G.x(i)} ${G.y(r[k])}`; pen = 1; }); const i = data.findLastIndex((r) => r[k] != null); return `<path d="${d}" fill="none" stroke="var(${c})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${G.x(i)}" cy="${G.y(data[i][k])}" r="4.5" fill="var(${c})" stroke="var(--surface)" stroke-width="2"/>`; };
  $('lines').innerHTML = G.open + G.g + line('foreignAvg7', '--ink2') + line('avg7', '--c1') + `<rect class="cur" y="${G.T}" width="${G.band}" height="${G.h - G.B - G.T}" fill="var(--ink)" opacity="0"/></svg>`;
  hover($('lines'), data, G, (r) => `<b>Week to ${dlabel(r.day)}</b><br>${r.avg7 == null ? 'Not enough data' : `Regular US: ${r.avg7} a day<br>Other countries: ${r.foreignAvg7} a day`}`);
}

function hover(el, data, F, html) {
  const svg = el.querySelector('svg'), cur = el.querySelector('.cur'), tip = $('tip'); let at = data.length - 1;
  const show = (i) => {
    at = Math.max(0, Math.min(data.length - 1, i)); const r = svg.getBoundingClientRect(), k = r.width / F.W;
    cur.setAttribute('x', F.x(at) - F.band / 2); cur.setAttribute('opacity', .08);
    tip.innerHTML = html(data[at]); tip.hidden = false;
    const w = tip.offsetWidth, px = r.left + F.x(at) * k;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, px - w / 2)) + 'px';
    tip.style.top = Math.max(8, r.top - tip.offsetHeight - 4) + 'px';
  };
  const hide = () => { tip.hidden = true; cur.setAttribute('opacity', 0); };
  const move = (e) => { const r = svg.getBoundingClientRect(); show(Math.floor(((e.clientX - r.left) * F.W / r.width - F.L) / F.band)); };
  svg.onpointermove = svg.onpointerdown = move; svg.onpointerleave = hide; svg.onblur = hide;
  svg.onfocus = () => { if (svg.matches(':focus-visible')) show(at); };
  svg.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(at + d); } if (e.key === 'Escape') hide(); };
}
addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });

const ST = { flying: ['ok', '--good', 'Flying'], stopped: ['stop', '--critical', 'Stopped'], unclear: ['q', '--ink2', 'Unclear'], once: ['q', '--ink2', 'Seen once'], quiet: ['down', '--warning', 'Overdue'], some: ['down', '--warning', 'Some cancelled'], idle: ['q', '--ink2', 'None due'], landed: ['ok', '--good', 'Landed'], cancelled: ['stop', '--critical', 'Cancelled'], dropped: ['q', '--ink2', 'No longer listed'], barred: ['stop', '--critical', 'Barred by FAA'], 'no arrival': ['q', '--ink2', 'No arrival'], scheduled: ['', '', 'Scheduled'], due: ['', '', 'Due'], 'en route': ['', '', 'En route'] };
const st = (k) => { const [i, c, t] = ST[k]; return `<span class="st">${i ? icon(i, c) : ''}${t}</span>`; };
// Board flight number -> FlightAware live page, which uses three-letter airline codes.
const ICAO = { AA: 'AAL', DL: 'DAL', WN: 'SWA', B6: 'JBU', UA: 'UAL' };
const live = (id) => { const m = /^([A-Z][A-Z0-9])(\d+)$/.exec(id || ''); return m && ICAO[m[1]] ? `<a href="https://www.flightaware.com/live/flight/${ICAO[m[1]]}${m[2]}" target="_blank" rel="noopener">${esc(id)}</a>` : esc(id); };
// Status plus what the airport's lists show: how many were cancelled within a day either way, and the next one still listed.
const extra = (r) => [r.off ? `${r.off} cancelled` : '', r.off && r.next ? `next listed ${time(r.next, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''].filter(Boolean);
// On phones each table row stacks, and this line replaces the columns that would run off the screen.
const brief = (r, week, last, from) => `<td class="brief">${[...extra(r), last ? `Last landing ${time(last, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '', week != null ? `${week} in 7 days` : '', from?.length ? `Flies from ${from.map(esc).join(', ')}` : ''].filter(Boolean).map((t, i, all) => `<span class="nb">${t}${i < all.length - 1 ? ' ·' : ''}</span>`).join(' ')}</td>`;
const outlook = (r) => {
  const bits = extra(r);
  return st(r.state) + (bits.length ? `<small class="sub2">${bits.join(', ')}</small>` : '');
};
function tables() {
  const barredNow = !S.demo && BANS.some((b) => Date.parse(b.start) <= Date.now() && Date.now() < Date.parse(b.end));
  $('routes').innerHTML = S.routes.length ? `<thead><tr><th>Route</th><th>Airline</th><th>Status</th><th class="n">Past 7 days</th><th class="n">7 before</th><th>Last landing</th></tr></thead><tbody>` + S.routes.map((r) => `<tr><td>${esc(r.from)}–${esc(r.to)}</td><td>${esc(r.carrier)}</td><td>${barredNow ? st('barred') : outlook(r)}</td>${brief(barredNow ? {} : r, r.week, r.last)}<td class="n">${r.week ?? '–'}</td><td class="n">${r.prevWeek ?? '–'}</td><td>${time(r.last, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td></tr>`).join('') + '</tbody>' : '<tbody><tr><td>No regular US routes on record yet.</td></tr></tbody>';
  $('foreign').innerHTML = S.foreign?.length ? `<thead><tr><th>Airline</th><th>Status</th><th class="n">Past 7 days</th><th>Last landing</th><th>From</th></tr></thead><tbody>` + S.foreign.map((r) => `<tr><td>${esc(r.airline)}</td><td>${outlook(r)}</td>${brief(r, r.week, r.last, r.from)}<td class="n">${r.week ?? '–'}</td><td>${time(r.last, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>${r.from.map(esc).join(', ')}</td></tr>`).join('') + '</tbody>' : '<tbody><tr><td>None on record yet.</td></tr></tbody>';
  const rows = (L) => '<thead><tr><th>Arrival</th><th>Flight</th><th>From</th><th>Status</th></tr></thead><tbody>' + L.map((r) => `<tr><td>${time(r.t, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</td><td>${S.demo ? esc(r.ident) : live(r.ident)}</td><td>${esc(r.from)}</td><td>${st(!S.demo && barred(r) ? 'barred' : r.state)}</td></tr>`).join('') + '</tbody>';
  const now = S.demo ? Date.parse(S.asOf) : Date.now(), ahead = S.board.filter((r) => Date.parse(r.t) > now), past = S.board.filter((r) => Date.parse(r.t) <= now);
  $('board').innerHTML = ahead.length ? rows(ahead) : '<tbody><tr><td>No flights are listed for the next 24 hours.</td></tr></tbody>';
  $('boardmore').hidden = !past.length; $('boardold').innerHTML = past.length ? rows(past) : '';
  const cs = Object.keys(COLORS).filter((c) => S.daily.havana.some((r) => r.regular[c]));
  $('daily').innerHTML = `<thead><tr><th>Havana</th>${cs.map((c) => `<th class="n">${c}</th>`).join('')}<th class="n">Total</th><th class="n">Charter, cargo</th><th class="n">Other countries</th><th class="n">7-day avg</th></tr></thead><tbody>` + [...S.daily.havana].reverse().map((r) => `<tr><td>${dlabel(r.day)}${r.complete ? '' : ' (partial)'}</td>${cs.map((c) => `<td class="n">${r.regular[c] || 0}</td>`).join('')}<td class="n">${r.total}</td><td class="n">${r.other}</td><td class="n">${r.foreign}</td><td class="n">${r.avg7 ?? '–'}</td></tr>`).join('') + '</tbody>';
}
