// State Department and embassy alerts, and the timeline. Uses helpers from app.js.
(async () => {
  if (demo) return;
  const [hand, T, F] = await Promise.all([get('alerts.json').catch(() => null), get('events.json').catch(() => null), get('data/travel.json').catch(() => null)]);
  // The State Department feed comes first for the advisory. alerts.json, kept by hand, is the fallback and holds the embassy alerts.
  const C = F?.places?.Cuba, A = !C && !hand ? null : {
    advisory: C ? { ...C, url: 'https://travel.state.gov/en/international-travel/travel-advisories/cuba.html' } : hand.advisory, checked: C ? F.checked : hand.checked,
    embassyStaff: C && C.staff !== 'none found' ? C.staff : hand?.embassyStaff, alerts: hand?.alerts || [],
  };
  const link = (u, t = 'Source') => /^https:/.test(u || '') ? `<a href="${esc(u)}">${t}</a>` : '';
  if (A) {
    const L = { 1: ['Exercise normal precautions', '--good', 'ok'], 2: ['Exercise increased caution', '--warning', 'alert'], 3: ['Reconsider travel', '--serious', 'alert'], 4: ['Do not travel', '--critical', 'stop'] }[A.advisory.level];
    const staff = { 'ordered departure': '<b>Embassy staff have been ordered to leave.</b>', 'authorized departure': '<b>Embassy staff may leave voluntarily (authorized departure).</b>' }[A.embassyStaff] || 'No embassy staff departure order was found.';
    const old = (Date.now() - Date.parse(A.checked)) / H > 24;
    $('official').hidden = false;
    $('advisory').innerHTML = `<span class="adv">${icon(L[2], L[1])}<b>Level ${A.advisory.level} of 4: ${L[0]}</b></span> ${A.advisory.reason ? esc(A.advisory.reason) + '. ' : ''}In place since ${dlabel(A.advisory.issued, { month: 'short', day: 'numeric', year: 'numeric' })}. ${staff} ${link(A.advisory.url, 'State Department')}`;
    $('alerts').innerHTML = A.alerts.slice(0, 4).map((a) => `<li><b>${dlabel(a.date)}: ${esc(a.title)}.</b> <span>${esc(a.detail)} ${link(a.url, 'Embassy')}</span></li>`).join('');
    $('alertnote').textContent = `Last checked ${time(A.checked)} ET.` + (old ? ' That is over a day ago, so this may be out of date.' : '');
  }
  if (T?.length) {
    const K = { military: 'Military', diplomacy: 'Diplomacy', airspace: 'Airspace', flights: 'Flights', cuba: 'In Cuba' };
    const row = (e) => `<li><time datetime="${esc(e.time || e.date)}">${dlabel(e.date)}${e.time ? `<small>${e.approx ? '~' : ''}${time(e.time, { hour: 'numeric', minute: '2-digit' })}</small>` : ''}</time><div><b>${esc(e.label)}</b><br><span>${esc(e.detail)}</span><br><span class="meta">${K[e.kind] || 'Other'} · ${e.basis === 'official' ? 'Officially confirmed' : 'Reported by news media'} <span class="nb">· ${link(e.url)}</span></span></div></li>`;
    // Newest first. An entry without a time keeps its place in the file: just after the timed entry before it.
    let day = '', at = ''; const all = T.map((e, i) => { if (e.date !== day) at = ''; day = e.date; at = e.time || at; return { ...e, at, i }; }).sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at) || b.i - a.i);
    $('timeline').hidden = false;
    $('tl').innerHTML = all.slice(0, 7).map(row).join('');
    if (all.length > 7) { $('tlmore').hidden = false; $('tlold').innerHTML = all.slice(7).map(row).join(''); }
  }
})();
