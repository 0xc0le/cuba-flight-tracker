// State Department and embassy alerts, and the timeline. Uses helpers from app.js.
(async () => {
  if (demo) return;
  const [A, T] = await Promise.all([get('alerts.json').catch(() => null), get('events.json').catch(() => null)]);
  const link = (u, t = 'Source') => /^https:/.test(u || '') ? `<a href="${esc(u)}">${t}</a>` : '';
  if (A) {
    const L = { 1: ['Exercise normal precautions', '--good', 'ok'], 2: ['Exercise increased caution', '--warning', 'down'], 3: ['Reconsider travel', '--serious', 'down'], 4: ['Do not travel', '--critical', 'stop'] }[A.advisory.level];
    const staff = { 'ordered departure': '<b>Embassy staff have been ordered to leave.</b>', 'authorized departure': '<b>Embassy staff may leave voluntarily (authorized departure).</b>' }[A.embassyStaff] || 'No embassy staff departure order was found.';
    const old = (Date.now() - Date.parse(A.checked)) / H > 24;
    $('official').hidden = false;
    $('advisory').innerHTML = `<span class="adv">${icon(L[2], L[1])}<b>Level ${A.advisory.level} of 4: ${L[0]}</b></span> ${esc(A.advisory.reason)}. In place since ${dlabel(A.advisory.issued, { month: 'short', day: 'numeric', year: 'numeric' })}. ${staff} ${link(A.advisory.url, 'State Department')}`;
    $('alerts').innerHTML = A.alerts.slice(0, 4).map((a) => `<li><b>${dlabel(a.date)}: ${esc(a.title)}.</b> <span>${esc(a.detail)} ${link(a.url, 'Embassy')}</span></li>`).join('');
    $('alertnote').textContent = `Last checked ${time(A.checked)} ET.` + (old ? ' That is over a day ago, so this may be out of date.' : '');
  }
  if (T?.length) {
    const K = { military: 'Military', diplomacy: 'Diplomacy', airspace: 'Airspace', flights: 'Flights', cuba: 'In Cuba' };
    const row = (e) => `<li><time datetime="${esc(e.date)}">${dlabel(e.date)}</time><div><b>${esc(e.label)}</b><br><span>${esc(e.detail)}</span><br><span class="meta">${K[e.kind] || 'Other'} · ${e.basis === 'official' ? 'Officially confirmed' : 'Reported by news media'} · ${link(e.url)}</span></div></li>`;
    const all = [...T].sort((a, b) => b.date.localeCompare(a.date));
    $('timeline').hidden = false;
    $('tl').innerHTML = all.slice(0, 7).map(row).join('');
    if (all.length > 7) { $('tlmore').hidden = false; $('tlold').innerHTML = all.slice(7).map(row).join(''); }
  }
})();
