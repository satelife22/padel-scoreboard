/*
 * The page players open on their phones: event.html?e=<tournament id>. No login. It reads
 * the copy reception publishes (/published/<id>, made by publicCopy in
 * tournament-results.js) and the live score of matches being played now.
 */
(function () {
  'use strict';
  const id = new URLSearchParams(location.search).get('e'), page = document.getElementById('page');
  const COLOURS = ['#F2EFE6', '#EBA57D', '#62BDB4', '#B7A6E8', '#8FC1F0', '#E3C15A'];
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
  const key = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const list = x => Object.values(x || {});
  const pad = n => String(n).padStart(2, '0');
  const clock = t => pad(Math.floor(t / 60) % 24) + ':' + pad(t % 60);
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const showDay = d => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const store = { get: () => { try { return localStorage.getItem('tnPlayer-' + id) || ''; } catch (e) { return ''; } }, set: v => { try { localStorage.setItem('tnPlayer-' + id, v); } catch (e) { /* private browsing */ } } };

  let data = null, tab = 'me', me = store.get(), day = null, comp = null, scores = {}, typed = '', lost = false, shown = '';
  const read = async p => { const r = await fetch(DB_URL + p + '.json'); if (!r.ok) throw new Error(r.status); return r.json(); };

  const compOf = c => data.comps.find(x => x.id === c) || { name: '', order: 0 };
  const colour = c => COLOURS[compOf(c).order % COLOURS.length];
  const what = m => `<span class="dim"><span class="sw" style="background:${colour(m.c)}"></span>${esc(compOf(m.c).name)}, ${esc(m.s[0].toLowerCase() + m.s.slice(1))}</span>`;
  const sideName = s => (s.t ? (data.teams[s.t] || {}).n || 'Team' : s.n);
  const players = s => (s.t ? list((data.teams[s.t] || {}).p).filter(Boolean) : []);
  const has = (s, who) => players(s).some(p => key(p) === who);
  const order = (a, b) => ((a.d || '9') + pad(a.t || 0).padStart(4, '0')).localeCompare((b.d || '9') + pad(b.t || 0).padStart(4, '0'));
  const setText = (m, i) => m.r.map(s => s[i]).join(' ');
  const finalText = (m, flip) => (m.how === 'walkover' ? 'Walkover' : m.r.map(s => (flip ? s[1] + '-' + s[0] : s[0] + '-' + s[1])).join(' ') + (m.how === 'retired' ? ' retired' : ''));
  const court = m => (m.ct && data.courts[m.ct]) || '';

  function liveTable(m) {
    const s = scores[m.live];
    if (!s) return `<div>${esc(sideName(m.a))}<br />${esc(sideName(m.b))}</div>`;
    const pickle = s.format && s.format.sport === 'pickle', sets = list(s.setHistory).filter(Boolean), now = (pickle ? s.pts : s.games) || {};
    const row = (k, name) => `<tr><th scope="row">${esc(name)}</th>${sets.map(x => `<td class="set">${esc(x[k])}</td>`).join('')}<td class="set">${esc(now[k] || 0)}</td>${pickle ? '' : `<td class="pts">${esc(s.pts ? s.pts[k] : 0)}</td>`}</tr>`;
    return `<table class="score"><tbody>${row('a', sideName(m.a))}${row('b', sideName(m.b))}</tbody></table>`;
  }
  function matchCard(m) {
    if (m.live) return `<div class="card"><div class="bar"><strong>${esc(court(m))}</strong><span class="live">Live</span></div>${what(m)}${liveTable(m)}</div>`;
    const row = i => `<div class="row${m.w ? (m.w === 'ab'[i] ? ' won' : ' lost') : ''}"><span>${esc(sideName(i ? m.b : m.a))}</span><b>${m.w ? esc(setText(m, i)) : ''}</b></div>`;
    return `<div class="card"><div class="bar"><strong>${m.t === undefined ? 'No time yet' : clock(m.t)}</strong><span class="dim">${m.w ? (m.how === 'walkover' ? 'Walkover' : m.how === 'retired' ? 'Retired' : 'Finished') : esc(court(m))}</span></div>${what(m)}${row(0)}${row(1)}</div>`;
  }
  const names = l => l.map(esc).join(' and ');

  function mine() {
    const everyone = new Map();
    Object.values(data.teams).forEach(t => list(t.p).forEach(p => { if (p && !everyone.has(key(p))) everyone.set(key(p), p); }));
    if (!me || !everyone.has(me)) {
      const q = key(typed), found = [...everyone].filter(([k]) => q && k.includes(q)).sort((a, b) => a[1].localeCompare(b[1]));
      return `<div class="card"><h2>Find your matches</h2><label for="who">Your name</label><input id="who" autocomplete="off" value="${esc(typed)}" /><div id="found">${foundList(q, found)}</div></div>${nowOn()}`;
    }
    const ms = data.matches.filter(m => has(m.a, me) || has(m.b, me)).sort(order), my = m => (has(m.a, me) ? 0 : 1);
    const live = ms.filter(m => m.live), next = ms.filter(m => !m.live && !m.w), done = ms.filter(m => m.w).reverse();
    const vs = m => { const i = my(m), us = i ? m.b : m.a, them = i ? m.a : m.b, mate = players(us).filter(p => key(p) !== me); return (mate.length ? 'With ' + names(mate) + ', against ' : 'Against ') + (them.t ? names(players(them)) || esc(sideName(them)) : esc(them.n.replace(/^(Winner|Loser)/, x => 'the ' + x.toLowerCase()))); };
    const time = m => (m.t === undefined ? 'No time yet' : (m.d === iso(new Date()) ? '' : showDay(m.d).replace(/,/g, '') + ', ') + clock(m.t));
    const first = next[0], groups = [];
    data.comps.forEach(c => c.tables.forEach(g => g.rows.forEach((r, i) => { if (has({ t: r.t }, me)) groups.push([c, g, i, r]); })));
    return `<div class="bar"><h1>${esc(everyone.get(me))}</h1><button data-act="forget">Change player</button></div>
      ${live.map(matchCard).join('')}
      ${first ? `<div class="card next"><span>Next: ${what(first)}</span><p class="when">${esc(time(first))}${court(first) ? '<br />' + esc(court(first)) : ''}</p><p>${vs(first)}</p></div>` : live.length ? '' : `<div class="card"><p>${done.length ? 'No more matches planned for you right now. If you go through, your next one shows here.' : 'No matches for you yet.'}</p></div>`}
      ${next.length > 1 ? `<div class="card"><h2>After that</h2>${next.slice(1).map(m => `<div class="item"><strong>${esc(time(m))}${court(m) ? ', ' + esc(court(m)) : ''}</strong><br />${what(m)}<br />${vs(m)}</div>`).join('')}</div>` : ''}
      ${done.length || groups.some(g => g[3].p) ? `<div class="card"><h2>Results so far</h2>${done.map(m => { const i = my(m), won = m.w === 'ab'[i]; return `<div class="item"><div class="row"><span>${won ? 'Beat' : 'Lost to'} ${esc(sideName(i ? m.a : m.b))}</span><b>${esc(finalText(m, i))}</b></div>${what(m)}</div>`; }).join('')}
        ${groups.filter(g => g[3].p).map(([c, g, i]) => `<div class="item row"><span><span class="sw" style="background:${colour(c.id)}"></span>${esc(c.name)}, ${esc(g.name.toLowerCase().replace(/ (.)$/, x => x.toUpperCase()))}</span><b>${i + 1}${['st', 'nd', 'rd'][i] || 'th'}${g.done ? '' : ' so far'}</b></div>`).join('')}</div>` : ''}
      <p class="dim">Times can move if matches run long, so check back before you play.</p>`;
  }
  const foundList = (q, found) => (!q ? '' : found.length ? found.slice(0, 12).map(([k, p]) => `<button class="name" data-act="me" data-v="${esc(k)}">${esc(p)}</button>`).join('') : '<p class="dim" style="margin-top:8px">No player by that name. Try your surname.</p>');
  function nowOn() {
    const live = data.matches.filter(m => m.live);
    return live.length ? `<h2>On court now</h2>${live.map(matchCard).join('')}` : '';
  }
  const compPick = () => (data.comps.length < 2 ? '' : `<div class="pick">${data.comps.map(c => `<button data-act="comp" data-v="${esc(c.id)}" class="${c.id === comp ? 'on' : ''}" aria-pressed="${c.id === comp}">${esc(c.name)}</button>`).join('')}</div>`);
  function schedule() {
    const days = data.days.filter(d => data.matches.some(m => m.d === d));
    if (!days.length) return '<p class="dim">No schedule yet.</p>';
    if (!days.includes(day)) day = days.includes(iso(new Date())) ? iso(new Date()) : days[0];
    const ms = data.matches.filter(m => m.d === day).sort(order), left = ms.filter(m => !m.w), done = ms.filter(m => m.w);
    return `<div class="pick">${days.map(d => `<button data-act="day" data-v="${d}" class="${d === day ? 'on' : ''}" aria-pressed="${d === day}">${esc(showDay(d))}</button>`).join('')}</div>${left.map(matchCard).join('')}${done.length ? `<h2>Finished</h2>${done.map(matchCard).join('')}` : ''}`;
  }
  function tables() {
    const c = compOf(comp), word = c.rank === 'pct' ? '%' : c.sport === 'pickle' ? 'Points' : 'Games';
    return compPick() + (c.tables.length ? c.tables.map(g => `<div class="card"><h2>${esc(g.name)}</h2><table><thead><tr><th>Team</th><th>Won</th><th>Lost</th><th>${word}</th></tr></thead><tbody>${g.rows.map((r, i) => `<tr class="${has({ t: r.t }, me) ? 'me' : ''}${g.through && i === g.through - 1 ? ' cut' : ''}"><th scope="row">${i + 1}. ${esc(sideName({ t: r.t }))}</th><td>${r.w}</td><td>${r.l}</td><td>${r.p ? esc(r.v) : ''}</td></tr>`).join('')}</tbody></table>${g.through ? `<p class="dim">Top ${g.through} go${g.through === 1 ? 'es' : ''} through.</p>` : ''}</div>`).join('') : '<p class="dim">This competition has no groups.</p>');
  }
  function knockouts() {
    const ms = data.matches.filter(m => m.c === comp && m.k), heads = [];
    ms.forEach(m => { const h = m.k[0] + '|' + m.k[1]; if (!heads.includes(h)) heads.push(h); });
    const many = new Set(ms.map(m => m.k[0])).size > 1;
    return compPick() + (heads.length ? heads.map(h => { const [s, r] = h.split('|'); return `<h2>${esc(many && s !== r && s !== 'Knockouts' ? s + ': ' + r.toLowerCase() : r)}</h2>${ms.filter(m => m.k[0] === s && m.k[1] === r).map(matchCard).join('')}`; }).join('') : '<p class="dim">This competition has no knockouts.</p>');
  }
  function render() {
    if (!data) { page.innerHTML = `<h1>Tournament</h1><p>${lost ? 'Couldn’t load this page. Check your connection. It’ll keep trying.' : 'This event isn’t being shared right now. Ask at reception for the latest link.'}</p>`; return; }
    if (!data.comps.some(c => c.id === comp)) comp = (data.comps[0] || {}).id;
    document.title = data.name;
    const tabs = [['me', 'My matches'], ['schedule', 'Schedule'], ['tables', 'Groups'], ['ko', 'Knockouts']];
    const html = `<p class="dim">${esc(data.name)}${lost ? ' · <strong>Offline, showing the last update</strong>' : ''}</p><nav aria-label="Sections">${tabs.map(([v, l]) => `<button data-act="tab" data-v="${v}" class="${tab === v ? 'on' : ''}" aria-pressed="${tab === v}">${l}</button>`).join('')}</nav>${!data.comps.length ? '<p class="dim">Nothing to show yet.</p>' : { me: mine, schedule, tables, ko: knockouts }[tab]()}`;
    if (html === shown) return;
    const box = document.getElementById('who'), typing = box && document.activeElement === box ? box.selectionStart : null;
    shown = html; page.innerHTML = html;
    const again = document.getElementById('who');
    if (again && typing !== null) { again.focus(); again.setSelectionRange(typing, typing); }
  }
  page.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const v = b.dataset.v;
    ({ tab: () => { tab = v; scrollTo(0, 0); }, day: () => { day = v; }, comp: () => { comp = v; }, me: () => { me = v; typed = ''; store.set(v); scrollTo(0, 0); }, forget: () => { me = ''; store.set(''); } })[b.dataset.act]();
    render(); readScores();
  });
  page.addEventListener('input', e => { if (e.target.id === 'who') { typed = e.target.value; render(); } });

  // The database drops empty lists, so put them back.
  function tidy(d) {
    d.days = list(d.days); d.courts = d.courts || {}; d.teams = d.teams || {};
    d.comps = list(d.comps); d.comps.forEach(c => { c.tables = list(c.tables); c.tables.forEach(g => { g.rows = list(g.rows); }); });
    d.matches = list(d.matches); d.matches.forEach(m => { m.r = list(m.r).map(list); });
    return d;
  }
  async function refresh() {
    try {
      const rev = await read('/published/' + encodeURIComponent(id) + '/rev');
      if (!rev) data = null;
      else if (!data || data.rev !== rev) { const d = await read('/published/' + encodeURIComponent(id)); data = d ? tidy(d) : null; }
      lost = false;
    } catch (err) { lost = true; }
    render();
  }
  // Only the live matches that are on screen.
  async function readScores() {
    if (!data || document.hidden) return;
    const want = data.matches.filter(m => m.live && (tab === 'me' ? !me || has(m.a, me) || has(m.b, me) : tab === 'tables' ? false : tab === 'ko' ? m.c === comp : m.d === day));
    await Promise.all(want.map(async m => { try { const s = await read('/matches/' + encodeURIComponent(m.live) + '/state'); if (s) scores[m.live] = s; } catch (err) { /* next time */ } }));
    render();
  }
  if (!id) { render(); return; }
  refresh().then(readScores);
  setInterval(() => { if (!document.hidden) refresh(); }, 15000);
  setInterval(readScores, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().then(readScores); });
})();
