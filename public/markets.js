// Betting odds on US military action. Saved odds first, then a live feed while the page is open. Uses helpers from app.js.
(async () => {
  if (demo) return;
  const D = await get('data/markets.json').catch(() => null);
  if (!D?.checked) return;
  $('odds').hidden = false;
  const M = D.markets || [], COL = ['--c1', '--c2', '--c3', '--c4', '--c5'], seen = new Map();
  const pct = (p) => p < .01 ? '<1%' : p > .99 ? '>99%' : `${(p * 100).toFixed(p < .1 ? 1 : 0).replace(/\.0$/, '')}%`;
  const money = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(1)} million` : `$${Math.round(v / 1e3)}K`;
  const day = (t) => time(t, { month: 'short', day: 'numeric', year: 'numeric' });
  const ago = (m) => { const t = Date.now() / 1000 - 86400, h = m.history || []; let b = null; for (const x of h) if (x[0] <= t) b = x; return b && t - b[0] < 21600 ? b[1] : null; };
  $('oddslist').innerHTML = M.map((m, i) => `<li><i style="background:var(${COL[i]})"></i><div><b>${esc(m.question)}</b><span>${m.end ? `Closes ${day(m.end)}. ` : ''}${money(m.volume)} traded.</span></div><div class="p"><b id="odd${i}"></b><span id="chg${i}"></span></div></li>`).join('')
    || `<li class="none">No betting market on US military action against Cuba is open right now. New ones appear here when they open.</li>`;
  const done = (D.closed || []).filter((c) => c.result && !(D.markets || []).some((m) => m.id === c.id)).slice(0, 4); // a market can drop off the list without having closed
  $('oddsclosed').innerHTML = done.length ? 'Closed: ' + done.map((c) => `${esc(c.question)} <b>${esc(c.result)}</b>`).join('. ') + '.' : '';
  $('oddsnote').innerHTML = 'These are betting prices from Polymarket, not a forecast or official information, and they don’t affect the flight status above. Odds tied to a deadline usually shrink as it nears, even if tensions haven’t eased. Each market has its own definition of what counts.';
  const show = (i) => { const m = M[i], a = ago(m); $('odd' + i).textContent = pct(m.p); const d = a == null ? null : Math.round((m.p - a) * 100); $('chg' + i).textContent = d == null ? '' : d === 0 ? 'Flat, 24h' : `${d > 0 ? 'Up' : 'Down'} ${Math.abs(d)} ${Math.abs(d) === 1 ? 'pt' : 'pts'}, 24h`; };
  const state = (live) => {
    const old = (Date.now() - Date.parse(D.checked)) / H > 14;
    $('oddsnow').innerHTML = !M.length ? `Checked ${time(D.checked)} ET.` : live ? `<span class="st">${icon('ok', '--good')} <b>Live.</b></span> ${seen.size ? `Last change ${time(Math.max(...seen.values()), { hour: 'numeric', minute: '2-digit', second: '2-digit' })} ET.` : 'Waiting for the next change.'}` : `${old ? '<b>Out of date.</b> ' : ''}Odds from ${time(seen.size ? Math.max(...seen.values()) : D.checked)} ET. The live feed isn’t connected.`;
  };
  M.forEach((_, i) => show(i)); state(false);
  if (!M.length) return;

  function draw() {
    const el = $('oddschart'), W = Math.max(300, el.clientWidth || 340), h = 190, L = 40, R = 12, T = 10, B = 24, now = Date.now() / 1000;
    const S_ = M.map((m) => [...(m.history || []), [now, m.p]]), t0 = Math.min(...S_.map((s) => s[0][0])), max = Math.max(...S_.flat().map((p) => p[1]));
    if (now - t0 < 7200) { el.innerHTML = ''; return; }
    const top = [.05, .1, .2, .3, .4, .6, .8, 1].find((v) => v >= max) || 1, x = (t) => L + (W - L - R) * (t - t0) / (now - t0), y = (p) => h - B - (h - B - T) * p / top;
    let g = [0, .5, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${y(top * f)}" y2="${y(top * f)}" stroke="var(${f ? '--grid' : '--axis'})"/><text x="${L - 6}" y="${y(top * f) + 4}" text-anchor="end">${+(top * f * 100).toFixed(1)}%</text>`).join('');
    let n = 0; const every = W < 480 ? 2 : 1;
    for (let t = Math.ceil(t0 / 3600) * 3600; t < now; t += 3600) if (new Date(t * 1000).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }) === '12' && !(n++ % every) && x(t) > L + 14 && x(t) < W - 20) g += `<text x="${x(t)}" y="${h - 6}" text-anchor="middle">${time(t * 1000, { month: 'short', day: 'numeric' })}</text>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Betting odds over the past week">${g}${S_.map((s, i) => `<path d="M${s.map((p) => `${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('L')}" fill="none" stroke="var(${COL[i]})" stroke-width="2" stroke-linejoin="round"/><circle cx="${x(now)}" cy="${y(s.at(-1)[1])}" r="4" fill="var(${COL[i]})" stroke="var(--surface)" stroke-width="2"/>`).join('')}<line class="c" y1="${T}" y2="${h - B}" stroke="var(--ink2)" opacity="0"/></svg>`;
    const svg = el.firstChild, c = svg.querySelector('.c'), tip = $('tip');
    svg.onpointermove = svg.onpointerdown = (e) => {
      const b = svg.getBoundingClientRect(), t = Math.max(t0, Math.min(now, t0 + ((e.clientX - b.left) * W / b.width - L) / (W - L - R) * (now - t0)));
      c.setAttribute('x1', x(t)); c.setAttribute('x2', x(t)); c.setAttribute('opacity', .5);
      tip.innerHTML = `<b>${time(t * 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' })} ET</b>` + S_.map((s, i) => { const v = s.filter((p) => p[0] <= t).at(-1); return v ? `<br>${pct(v[1])} ${esc(M[i].question)}` : ''; }).join(''); tip.hidden = false;
      tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, e.clientX - tip.offsetWidth / 2)) + 'px'; tip.style.top = Math.max(8, b.top - tip.offsetHeight - 4) + 'px';
    };
    svg.onpointerleave = () => { tip.hidden = true; c.setAttribute('opacity', 0); };
  }
  draw(); let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; draw(); } });

  // Live feed: public, read only. Reconnects with growing pauses, and rests while the page is in the background.
  const Q = new Map(M.map((m) => [m.token, {}])), n01 = (v) => v == null || v === '' || !(Number(v) >= 0 && Number(v) <= 1) ? null : Number(v);
  let ws, ping, retry, wait = 2000, chartDue = 0;
  function apply(e) {
    const set = (token, o, fresh) => {
      const q = Q.get(String(token)); if (!q) return;
      for (const k in o) if (o[k] != null) q[k] = o[k];
      const i = M.findIndex((m) => m.token === String(token)), m = M[i];
      const p = q.bid != null && q.ask != null && q.ask >= q.bid && q.ask - q.bid <= .1 ? (q.bid + q.ask) / 2 : q.last ?? null;
      if (p == null || Math.abs(p - m.p) < 1e-6) return;
      m.p = p; seen.set(i, Date.now()); show(i);
      if (fresh && Date.now() > chartDue) { chartDue = Date.now() + 30000; if ($('tip').hidden) draw(); }
    };
    if (e.event_type === 'book') set(e.asset_id, { bid: e.bids?.length ? Math.max(...e.bids.map((b) => Number(b.price))) : null, ask: e.asks?.length ? Math.min(...e.asks.map((a) => Number(a.price))) : null });
    else if (e.event_type === 'best_bid_ask') set(e.asset_id, { bid: n01(e.best_bid), ask: n01(e.best_ask) }, 1);
    else if (e.event_type === 'price_change') (e.price_changes || []).forEach((c) => set(c.asset_id, { bid: n01(c.best_bid), ask: n01(c.best_ask) }, 1));
    else if (e.event_type === 'last_trade_price') set(e.asset_id, { last: n01(e.price) }, 1);
  }
  function connect() {
    clearTimeout(retry); if (document.hidden || (ws && ws.readyState < 2)) return;
    let s; try { s = ws = new WebSocket('wss://ws-subscriptions-clob.polymarket.com/ws/market'); } catch { return; }
    s.onopen = () => { s.send(JSON.stringify({ assets_ids: M.map((m) => m.token), type: 'market', custom_feature_enabled: true })); clearInterval(ping); ping = setInterval(() => s.readyState === 1 && s.send('PING'), 10000); };
    s.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } wait = 2000; [].concat(d).forEach((e) => e && apply(e)); state(true); };
    s.onclose = () => { if (ws !== s) return; clearInterval(ping); state(false); if (!document.hidden) retry = setTimeout(connect, wait = Math.min(wait * 2, 120000)); };
  }
  connect();
  document.addEventListener('visibilitychange', () => { if (document.hidden) ws?.close(); else { wait = 2000; connect(); } });
})();
