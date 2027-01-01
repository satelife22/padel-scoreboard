/*
 * Reception's Tournaments page: set up an event, choose each competition's rules, enter
 * teams and make the draw. index.html calls TournamentsPage.init() once with the helpers
 * it needs, then open() whenever the page is shown. The maths is in tournament-logic.js.
 *
 * Saved under /tournaments/<id>: `info` (dates, courts, limits) and `comps/<id>` (rules,
 * teams, draw), each with its own `rev` so two reception devices can't silently
 * overwrite each other. Saved rule sets are under /tournamentPresets.
 */
window.TournamentsPage = (function () {
  'use strict';
  const L = window.TournamentLogic;
  const COLOURS = ['#F2EFE6', '#EBA57D', '#62BDB4', '#B7A6E8', '#8FC1F0', '#E3C15A'];
  const TABS = [['setup', 'Setup'], ['rules', 'Rules'], ['teams', 'Teams'], ['draw', 'Draw']];
  const SPORT = { padel: 'Padel', pickle: 'Pickleball' };
  const device = Math.random().toString(36).slice(2);
  let app = null, root = null, loadNo = 0;
  let list = null, loadError = false, presets = {}, clubCourts = {};
  let cur = null, tab = 'setup', compId = null, swapping = false, swapFirst = null;

  const esc = s => app.esc(s);
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const comps = () => Object.entries(cur.comps).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const comp = () => cur.comps[compId];
  const teamsOf = c => c.teams || {};
  const teamCount = c => Object.keys(teamsOf(c)).length;
  const colourOf = id => COLOURS[Math.max(0, comps().findIndex(x => x[0] === id)) % COLOURS.length];
  const swatch = id => `<span class="tnSwatch" style="background:${colourOf(id)}"></span>`;
  const btn = (act, label, o) => { o = o || {}; return `<button type="button" class="tnBtn ${o.cls || ''}${o.on ? ' on' : ''}" data-act="${act}"${o.v !== undefined ? ` data-v="${esc(o.v)}"` : ''}${o.k !== undefined ? ` data-k="${esc(o.k)}"` : ''}${o.on !== undefined ? ` aria-pressed="${!!o.on}"` : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}${o.off ? ' disabled' : ''}>${label}</button>`; };
  const pills = (act, k, now, opts) => `<div class="tnWrap">${opts.map(([v, l]) => btn(act, esc(l), { k, v, on: String(now) === String(v) })).join('')}</div>`;
  const option = (label, html) => `<div class="tnOpt"><strong>${label}</strong><div>${html}</div></div>`;

  // ---- dates ----
  const pad = n => String(n).padStart(2, '0');
  const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return isoDay(d); };
  const showDay = iso => { const d = new Date(iso + 'T12:00'); return isNaN(d) ? 'No date' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); };
  function dateRange(info) {
    const days = (info.days || []).map(d => d.date).filter(Boolean).sort();
    if (!days.length) return 'No dates yet';
    return days.length === 1 ? showDay(days[0]) : showDay(days[0]) + ' to ' + showDay(days[days.length - 1]);
  }

  // ---- loading and saving ----
  const url = p => app.DB_URL + p + '.json';
  function withTimeout(promise) { return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 10000))]); }
  const read = p => withTimeout(app.dbFetch(url(p)).then(r => r.json()));
  async function write(method, p, body) {
    const r = await withTimeout(app.dbFetch(url(p), { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    if (!r.ok) throw new Error('refused ' + r.status);
  }
  // Fills in anything missing so the screens can rely on it (the database drops empty lists).
  function tidyInfo(i) {
    i = i || {};
    return Object.assign({}, i, { name: i.name || 'Tournament', days: Object.values(i.days || {}), courts: i.courts || {}, rest: i.rest >= 0 ? i.rest : 30, dailyLimit: i.dailyLimit || 4, rev: i.rev || 0 });
  }
  function tidyComp(c) {
    const out = Object.assign({}, c, { name: c.name || 'Competition', sport: c.sport === 'pickle' ? 'pickle' : 'padel', n: c.n || 32, teams: c.teams || {}, rev: c.rev || 0 });
    out.rules = L.cleanRules(out.sport, c.rules);
    if (out.draw) {
      out.draw = Object.assign({}, out.draw);
      if (out.draw.type === 'groups') out.draw.groups = Object.values(out.draw.groups || {}).map(g => Object.values(g || {}));
      else out.draw.slots = Object.values(out.draw.slots || {});
    }
    return out;
  }
  function tidyTournament(id, t) {
    const out = { id, info: tidyInfo(t.info), comps: {} };
    Object.entries(t.comps || {}).forEach(([cid, c]) => { if (c && c.name) out.comps[cid] = tidyComp(c); });
    return out;
  }
  async function load() {
    const mine = ++loadNo;
    loadError = false;
    try {
      const [all, saved, courts] = await Promise.all([read('/tournaments'), read('/tournamentPresets'), read('/courts')]);
      if (mine !== loadNo) return;
      presets = saved || {}; clubCourts = courts || {};
      list = Object.entries(all || {}).filter(x => x[1] && x[1].info).map(([id, t]) => tidyTournament(id, t));
      // Keep anything on screen that is still being saved.
      if (cur && !unsaved.size) {
        const fresh = list.find(t => t.id === cur.id);
        cur = fresh || null;
        if (cur && !cur.comps[compId]) compId = (comps()[0] || [])[0] || null;
      }
    } catch (err) { if (mine !== loadNo) return; loadError = true; }
    render();
  }

  const unsaved = new Map();
  let saving = false, retryTimer = null, note = '';
  function setNote(text, cls) { note = text ? `<span class="${cls}">${esc(text)}</span>` : ''; const el = document.getElementById('tnStatus'); if (el) el.innerHTML = note; }
  // part = 'info' or a competition's id
  function save(part) {
    unsaved.set(cur.id + '/' + part, { t: cur, part });
    setNote('Saving…', 'tnDim');
    flush();
  }
  async function flush() {
    if (saving) return;
    saving = true; clearTimeout(retryTimer);
    while (unsaved.size) {
      const [key, job] = unsaved.entries().next().value;
      unsaved.delete(key);
      try {
        if (!(await saveOne(job))) {
          unsaved.forEach((j, k) => { if (j.t === job.t) unsaved.delete(k); });
          await load();
          setNote('This was changed on another device, so your last change wasn’t saved. The latest version is showing now.', 'tnWarn');
          saving = false; return;
        }
      } catch (err) {
        if (!unsaved.has(key)) unsaved.set(key, job);
        setNote('Not saved yet. Trying again…', 'tnBad');
        retryTimer = setTimeout(flush, 4000);
        saving = false; return;
      }
    }
    saving = false;
    setNote('Saved', 'tnGood');
  }
  async function saveOne(job) {
    const thing = job.part === 'info' ? job.t.info : job.t.comps[job.part];
    if (!thing) return true; // removed in the meantime
    const path = '/tournaments/' + job.t.id + (job.part === 'info' ? '/info' : '/comps/' + job.part);
    const there = await read(path), rev = there ? there.rev || 0 : 0;
    // A save that timed out may still have arrived: our own mark on it means carry on.
    if (rev !== thing.rev && !(there && there.by === device)) return false;
    const next = rev + 1;
    await write('PUT', path, Object.assign({}, thing, { rev: next, by: device }));
    thing.rev = next;
    return true;
  }
  window.addEventListener('beforeunload', e => { if (unsaved.size || saving) e.preventDefault(); });

  // ---- screens ----
  function render() {
    if (!root) return;
    const a = document.activeElement, keep = a && root.contains(a) && a.dataset.act ? [a.dataset.act, a.dataset.k, a.dataset.v] : null;
    if (loadError && !cur) root.innerHTML = `<h1>Tournaments</h1><div class="tnCard tnStack"><p>Couldn’t load tournaments. Check the connection and try again.</p><div>${btn('reload', 'Try again', { cls: 'main' })}</div></div>`;
    else if (!list) root.innerHTML = '<h1>Tournaments</h1><p class="tnDim">Loading…</p>';
    else root.innerHTML = cur ? tournamentView() : listView();
    if (keep) {
      const same = [...root.querySelectorAll('[data-act]')].find(x => x.dataset.act === keep[0] && x.dataset.k === keep[1] && x.dataset.v === keep[2]);
      if (same) same.focus({ preventScroll: true });
    }
  }
  function listView() {
    const first = t => (t.info.days[0] || {}).date || '';
    const rows = list.slice().sort((a, b) => first(b).localeCompare(first(a))).map(t => {
      const cs = Object.values(t.comps), teams = cs.reduce((n, c) => n + teamCount(c), 0);
      return `<div class="tnItem"><div><div class="tnName">${esc(t.info.name)}</div><div class="tnDim">${esc(dateRange(t.info))} · ${count(cs.length, 'competition')} · ${count(teams, 'team')} entered</div></div>${btn('openT', 'Open', { v: t.id, aria: 'Open ' + t.info.name })}</div>`;
    }).join('');
    return `<div class="tnBar"><h1>Tournaments</h1>${btn('newT', 'New tournament', { cls: 'main' })}</div>
      <div class="tnCard tnList">${rows || '<p class="tnDim">No tournaments yet. Start one to set up its competitions, teams and draw.</p>'}</div>`;
  }
  function tournamentView() {
    const courts = Object.values(cur.info.courts).filter(c => c.padel || c.pickle).length;
    const body = tab === 'setup' ? setupTab() : !comp() ? '<div class="tnCard"><p>Add a competition on the Setup tab first.</p></div>' : compPicker() + ({ rules: rulesTab, teams: teamsTab, draw: drawTab })[tab]();
    return `<div>${btn('back', '‹ All tournaments', { cls: 'link' })}
      <div class="tnBar"><div><h1 id="tnTitle">${esc(cur.info.name)}</h1><p class="tnDim"><span id="tnDates">${esc(dateRange(cur.info))}</span> · ${count(courts, 'court')} <span id="tnStatus" role="status">${note}</span></p></div>
      <nav class="tnTabs" aria-label="Tournament">${TABS.map(([v, l]) => btn('tab', l, { v, on: tab === v })).join('')}</nav></div></div>${body}`;
  }
  const compPicker = () => `<div class="tnWrap">${comps().map(([id, c]) => btn('comp', `<span class="tnWrap">${swatch(id)}${esc(c.name)}</span>`, { v: id, on: id === compId })).join('')}</div>`;

  function fitCard() {
    const f = L.fit(cur.info, comps().map(x => x[1])), pct = Math.round(f.share * 100);
    const say = { ok: ['Should fit', 'tnGood'], tight: ['Tight fit', 'tnWarn'], no: ['Won’t fit', 'tnBad'], missing: [f.missing ? 'No ' + SPORT[f.missing].toLowerCase() + ' courts chosen' : 'Choose days and courts', 'tnBad'], empty: ['No competitions yet', 'tnDim'] }[f.level];
    const why = { ok: 'There’s room for rests between matches and some delays.', tight: 'Expect late finishes. Shorter matches, fewer teams or another court would help.', no: 'Add courts or hours, shorten the matches, or take fewer teams.' }[f.level] || '';
    return `<div class="tnCard tnStack" id="tnFit"><div class="tnFigures"><div><b class="${say[1]}">${say[0]}</b><span>${why}</span></div>
      <div><b>${count(f.matches, 'match', 'matches')}</b><span>Across ${count(comps().length, 'competition')}</span></div>
      <div><b>${count(Math.round(f.needHours), 'court hour')}</b><span>${Math.round(f.openHours)} available on ${count(f.courts, 'court')}</span></div></div>
      ${isFinite(pct) && pct ? `<div class="tnMeter" role="img" aria-label="${pct}% of court time needed"><div style="width:${Math.min(100, pct)}%"></div></div><p class="tnDim">Needs ${pct}% of the court time. This is an estimate until the timetable is built.</p>` : ''}</div>`;
  }
  function setupTab() {
    const i = cur.info, ids = new Set(Object.keys(clubCourts).concat(Object.keys(i.courts)));
    const courtRows = [...ids].map(id => [id, clubCourts[id] || i.courts[id], !clubCourts[id]]).sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0) || String(a[1].name).localeCompare(String(b[1].name), undefined, { numeric: true }));
    return fitCard() + `<div class="tnCard"><div class="tnBar"><h2>Competitions</h2>${btn('newC', 'Add competition')}</div><div class="tnList" style="margin-top:8px">
      ${comps().map(([id, c]) => { const p = L.plan(c.sport, c.rules, c.n); return `<div class="tnItem"><div><div class="tnName">${swatch(id)}${esc(c.name)}</div><div class="tnDim">${SPORT[c.sport]} · ${teamCount(c)} of ${c.n} teams · ${esc(p.summary)} · ${c.draw ? 'drawn' : 'not drawn'}</div></div>
        <div class="tnWrap">${btn('goRules', 'Edit rules', { v: id, cls: 'small', aria: 'Edit rules for ' + c.name })}${btn('renameC', 'Rename', { v: id, cls: 'small', aria: 'Rename ' + c.name })}${btn('deleteC', 'Remove', { v: id, cls: 'small danger', aria: 'Remove ' + c.name })}</div></div>`; }).join('') || '<p class="tnDim">None yet.</p>'}</div></div>
      <div class="tnTwo"><div class="tnCard tnStack"><h2>Name and days</h2><label>Name<input id="tnInfoName" data-field="name" value="${esc(i.name)}" maxlength="60" /></label>
        ${i.days.map((d, k) => `<div class="tnDay"><input type="date" aria-label="Day ${k + 1}" data-field="date" data-k="${k}" value="${esc(d.date)}" /><input type="time" aria-label="Day ${k + 1} starts" data-field="start" data-k="${k}" value="${esc(d.start)}" /><input type="time" aria-label="Day ${k + 1} ends" data-field="end" data-k="${k}" value="${esc(d.end)}" />${btn('removeDay', '✕', { v: k, aria: 'Remove day ' + (k + 1), off: i.days.length < 2 })}</div>`).join('')}
        <div>${btn('addDay', 'Add a day', { off: i.days.length >= 14 })}</div></div>
      <div class="tnCard tnStack"><h2>Courts to use</h2><div class="tnList">${courtRows.map(([id, c, gone]) => { const use = i.courts[id] || {}; return `<div class="tnItem"><div class="tnName">${esc(c.name || 'Court')}${gone ? ' <span class="tnDim">(deleted in Settings)</span>' : ''}</div><div class="tnWrap">${['padel', 'pickle'].map(s => btn('court', SPORT[s], { k: id, v: s, on: !!use[s], cls: 'small', aria: (c.name || 'Court') + ' for ' + SPORT[s] })).join('')}</div></div>`; }).join('') || '<p class="tnDim">No courts yet. Add them in Settings.</p>'}</div>
        ${option('Rest between matches', `<div class="tnWrap"><input class="tnShort" type="number" inputmode="numeric" min="0" max="180" step="5" aria-label="Minutes of rest" data-field="rest" value="${i.rest}" /> minutes</div>`)}
        ${option('Group matches a day', `<div class="tnWrap"><input class="tnShort" type="number" inputmode="numeric" min="1" max="20" aria-label="Most group matches a player can have in a day" data-field="dailyLimit" value="${i.dailyLimit}" /> at most, per player</div>`)}</div></div>
      <div>${btn('deleteT', 'Delete tournament', { cls: 'danger' })}</div>`;
  }

  // Court scoring today covers full sets with advantage. Other formats can be planned now.
  const scoredToday = c => c.sport === 'padel' && c.rules.point === 'adv' && L.plan(c.sport, c.rules, c.n).stages.every(s => !s.matches || ['set1', 'bo3'].includes(c.rules[s.key]));
  function rulesTab() {
    const c = comp(), r = c.rules, p = L.plan(c.sport, r, c.n), now = L.samePreset(c.sport, r), groups = r.structure === 'groups';
    const mine = Object.entries(presets).filter(x => x[1] && x[1].sport === c.sport);
    const point = L.POINTS[c.sport].find(x => x.id === r.point);
    return `<div class="tnCard tnStack">${option('Sport', pills('sport', '', c.sport, Object.entries(SPORT)))}
        ${option('Start from', `<div class="tnWrap">${L.PRESETS[c.sport].map(x => btn('preset', esc(x.label), { v: x.id, on: now === x.id })).join('')}${mine.map(([id, x]) => btn('myPreset', esc(x.name), { v: id, on: JSON.stringify(L.cleanRules(c.sport, x.rules)) === JSON.stringify(r) }) + btn('dropPreset', '✕', { v: id, cls: 'small', aria: 'Delete saved rules ' + x.name })).join('')}</div>`)}</div>
      <div class="tnTwo"><div class="tnCard"><h2 style="margin-bottom:14px">Draw</h2>
        ${option('Teams', `<div class="tnWrap">${[8, 16, 32].map(n => btn('n', n, { v: n, on: c.n === n })).join('')}<input class="tnShort" type="number" inputmode="numeric" min="${L.MIN_TEAMS}" max="${L.MAX_TEAMS}" aria-label="Number of teams" data-field="n" value="${c.n}" /></div>`)}
        ${option('Structure', pills('rule', 'structure', r.structure, L.STRUCTURES.map(s => [s.id, s.label])))}
        ${groups ? option('Group size', pills('rule', 'size', r.size, [[3, 3], [4, 4], [5, 5], [6, 6]])) + option('Go through', pills('rule', 'through', r.through, [[1, 'Top 1'], [2, 'Top 2']])) + option('Silver draw for the rest', pills('rule', 'silver', r.silver, [[true, 'Yes'], [false, 'No']])) : ''}
        ${groups || r.structure === 'plate' ? option('3rd place match', pills('rule', 'third', r.third, [[true, 'Yes'], [false, 'No']])) : ''}
        ${groups || r.structure === 'robin' ? option('If teams are level', pills('rule', 'rank', r.rank, [['diff', c.sport === 'padel' ? 'Games difference' : 'Points difference'], ['pct', c.sport === 'padel' ? '% of games won' : '% of points won']]) + '<p class="tnDim" style="margin-top:6px">Used after wins, then who won when they met.</p>') : ''}</div>
      <div class="tnCard"><h2 style="margin-bottom:14px">Scoring</h2>${option(c.sport === 'padel' ? 'At deuce' : 'Who can score', pills('rule', 'point', r.point, L.POINTS[c.sport].map(x => [x.id, x.label])))}<p class="tnDim" style="margin:8px 0 14px">${esc(point.note)}</p>
        ${p.stages.map(s => `<div class="tnStage${s.matches ? '' : ' off'}"><div><strong>${esc(s.name)}</strong><div class="tnDim">${s.matches ? count(s.matches, 'match', 'matches') + ', about ' + s.mins + ' min each' : 'No matches'}</div></div><select data-field="stage" data-k="${s.key}" aria-label="Scoring for ${esc(s.name)}">${L.SCORING[c.sport].map(x => `<option value="${x.id}"${r[s.key] === x.id ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>`).join('')}
        ${scoredToday(c) ? '' : '<p class="tnWarn">You can plan with these rules now. Scoring them on the courts is coming in the next update.</p>'}</div></div>
      <div class="tnCard tnFigures"><div><b>${count(p.matches, 'match', 'matches')}</b><span>${esc(p.summary)}</span></div><div><b>${count(Math.round(p.minutes / 60), 'court hour')}</b><span>Estimated, for this competition</span></div><div><b>${p.least} or more</b><span>Matches for every team</span></div></div>
      <div class="tnWrap">${btn('copyRules', 'Copy rules to other competitions', { off: comps().length < 2 })}${btn('savePreset', 'Save as my preset')}</div>`;
  }

  const sortedTeams = c => Object.entries(teamsOf(c)).sort((a, b) => (a[1].seed || 999) - (b[1].seed || 999) || (a[1].order || 0) - (b[1].order || 0));
  function teamsTab() {
    const c = comp(), rows = sortedTeams(c), labels = L.teamLabels(teamsOf(c)), also = L.otherEntries(cur.comps, compId), issues = L.checkTeams(rows.map(x => x[1]));
    const player = p => p ? esc(p) + (also[L.nameKey(p)] || []).map(n => ` <span class="tnAlso">${esc(n)}</span>`).join('') : '<span class="tnWarn">Player needed</span>';
    const both = new Set(rows.flatMap(x => [x[1].p1, x[1].p2]).map(L.nameKey).filter(k => also[k])).size;
    return `<div class="tnBar"><p style="font-size:19px"><strong>${rows.length} of ${c.n} teams are in.</strong>${both ? ' ' + count(both, 'player is', 'players are') + ' also in another competition.' : ''}</p>
      <div class="tnWrap">${btn('paste', 'Paste a list', { cls: 'main' })}${btn('import', 'Import CSV file')}${btn('addTeam', 'Add one team')}</div></div>
      ${issues.length ? `<div class="tnCard tnStack" role="alert"><h2>To check</h2><ul style="margin:0;padding-left:20px">${issues.slice(0, 12).map(x => `<li class="${x.block ? 'tnBad' : 'tnWarn'}">${esc(x.text)}</li>`).join('')}${issues.length > 12 ? `<li>And ${issues.length - 12} more.</li>` : ''}</ul></div>` : ''}
      <div class="tnCard">${rows.length ? `<table class="tnTeams"><thead><tr><th style="width:60px">Seed</th><th>Team</th><th>Players</th><th></th></tr></thead><tbody>${rows.map(([id, t]) => `<tr><td class="tnSeedCell">${t.seed ? t.seed : ''}</td><th scope="row">${esc(labels[id])}</th><td class="tnPlayersCell">${player(t.p1)}, ${player(t.p2)}</td><td>${btn('editTeam', 'Edit', { v: id, cls: 'small', aria: 'Edit ' + labels[id] })}</td></tr>`).join('')}</tbody></table>` : '<p class="tnDim">No teams yet. Paste a list, or add them one at a time.</p>'}</div>
      ${rows.length ? `<div class="tnBar">${btn('clearTeams', 'Remove all teams', { cls: 'danger' })}${btn('tab', 'Go to the draw', { v: 'draw', cls: 'main' })}</div>` : ''}`;
  }

  function drawTab() {
    const c = comp(), d = c.draw, teams = teamsOf(c), n = teamCount(c), labels = L.teamLabels(teams);
    const stop = L.checkTeams(Object.values(teams)).filter(x => x.block);
    if (!d) return `<div class="tnCard tnStack"><h2>No draw yet</h2><p>${n} of ${c.n} teams are in. Seeds are kept apart and everyone else is drawn at random.</p>
      ${stop.length ? `<p class="tnBad">Fix this on the Teams tab first: ${esc(stop[0].text)}</p>` : n < L.MIN_TEAMS ? `<p class="tnWarn">Add at least ${L.MIN_TEAMS} teams first.</p>` : ''}<div>${btn('makeDraw', 'Make the draw', { cls: 'main', off: stop.length || n < L.MIN_TEAMS })}</div></div>`;
    const old = d.key !== L.drawKey(c.sport, c.rules, teams);
    const team = id => {
      if (!id) return '<div class="tnTeam tnDim">Bye</div>';
      const t = teams[id], label = (t ? esc(labels[id]) : 'Removed team') + (t && t.seed ? ` <span class="tnDim">(${t.seed})</span>` : '');
      return swapping ? `<button type="button" class="tnTeam${swapFirst === id ? ' on' : ''}" aria-pressed="${swapFirst === id}" data-act="pick" data-v="${esc(id)}">${label}</button>` : `<div class="tnTeam">${label}</div>`;
    };
    const word = c.sport === 'padel' ? 'Group' : 'Pool';
    const cards = d.type === 'groups' ? d.groups.map((g, i) => `<div class="tnCard"><h2 style="margin-bottom:8px">${d.groups.length === 1 ? 'Everyone' : word + ' ' + String.fromCharCode(65 + i % 26) + (i > 25 ? Math.floor(i / 26) + 1 : '')}</h2>${g.map(team).join('')}</div>`)
      : Array.from({ length: d.slots.length / 2 }, (_, i) => `<div class="tnCard"><h2 style="margin-bottom:8px">Match ${i + 1}</h2>${team(d.slots[2 * i])}${team(d.slots[2 * i + 1])}</div>`);
    return `${old ? `<div class="tnCard tnBar" role="alert" style="border-color:var(--tn-warn)"><p class="tnWarn">The teams or format have changed since this draw. Redraw to include the changes.</p>${btn('makeDraw', 'Redraw', { cls: 'main', off: stop.length || n < L.MIN_TEAMS })}</div>` : ''}
      <div class="tnBar"><p>${swapping ? (swapFirst ? 'Now choose the team to swap with.' : 'Choose the first team to swap.') : d.type === 'groups' ? 'Numbers in brackets are seeds.' : 'First round. Winners of matches 1 and 2 meet next, then 3 and 4, and so on.'}</p>
      <div class="tnWrap">${btn('swap', swapping ? 'Stop swapping' : 'Swap two teams', { on: swapping, off: old })}${old ? '' : btn('makeDraw', 'Redraw', { off: stop.length })}${btn('clearDraw', 'Clear draw', { cls: 'danger' })}</div></div>
      <div class="tnGroups">${cards.join('')}</div>`;
  }

  // ---- pop-up ----
  let modalSave = null;
  function openModal(title, html, saveLabel, onSave, extra) {
    const m = document.getElementById('tnModal');
    m.innerHTML = `<form class="panel" role="dialog" aria-modal="true" aria-labelledby="tnModalTitle"><h2 id="tnModalTitle">${esc(title)}</h2><div class="tnStack">${html}<div id="tnModalError" role="alert"></div></div>
      <div class="panelBtns"><button type="button" class="ghostBtn" data-act="closeModal">Cancel</button><button type="submit" id="tnModalSave">${esc(saveLabel)}</button></div>${extra || ''}</form>`;
    modalSave = onSave;
    m.classList.add('show');
    const first = m.querySelector('input:not([type=file]), textarea'); if (first) first.focus();
  }
  function closeModal() { const m = document.getElementById('tnModal'); m.classList.remove('show'); m.innerHTML = ''; modalSave = null; }
  const val = id => document.getElementById(id).value.replace(/\s+/g, ' ').trim();
  const modalError = text => { document.getElementById('tnModalError').textContent = text; };
  const field = (id, label, value, attrs) => `<div><label for="${id}">${label}</label><input id="${id}" value="${esc(value)}" ${attrs || 'maxlength="60" autocomplete="off"'} /></div>`;
  // Toggle buttons inside a pop-up; the pressed ones are read back when saving.
  const toggles = (name, opts, single) => `<div class="tnWrap" data-toggles="${name}"${single ? ' data-single="1"' : ''}>${opts.map(([v, l, on]) => btn('toggle', esc(l), { v, on: !!on })).join('')}</div>`;
  const chosen = name => [...document.querySelectorAll(`#tnModal [data-toggles="${name}"] .on`)].map(b => b.dataset.v);

  const newComp = (name, sport, n, order) => ({ name, sport, n, order, rules: L.presetRules(sport), teams: {}, rev: 0 });
  function newTournament() {
    openModal('New tournament', field('tnNewName', 'Name', '') + field('tnNewDate', 'First day', isoDay(new Date()), 'type="date"') + field('tnNewDays', 'Number of days', 3, 'type="number" inputmode="numeric" min="1" max="14"')
      + `<div><label>Sport</label>${toggles('sport', [['padel', 'Padel', true], ['pickle', 'Pickleball']], true)}</div><div><label>Competitions to start with</label>${toggles('comps', ['Men’s doubles', 'Women’s doubles', 'Mixed doubles'].map(x => [x, x, true]))}</div>`, 'Create', async () => {
      const name = val('tnNewName'), date = val('tnNewDate'), days = parseInt(val('tnNewDays'), 10), sport = chosen('sport')[0];
      if (!name) return modalError('Give the tournament a name.');
      if (!date) return modalError('Choose the first day.');
      if (!(days >= 1 && days <= 14)) return modalError('Choose between 1 and 14 days.');
      const t = { id: app.genId(), info: { name, days: Array.from({ length: days }, (_, i) => ({ date: addDays(date, i), start: '08:00', end: '21:00' })), courts: {}, rest: 30, dailyLimit: 4, createdAt: Date.now(), rev: 1, by: device }, comps: {} };
      Object.entries(clubCourts).forEach(([id, c]) => { t.info.courts[id] = { name: c.name || 'Court', createdAt: c.createdAt || 0, padel: sport === 'padel', pickle: sport === 'pickle' }; });
      chosen('comps').forEach((label, i) => { t.comps[app.genId()] = Object.assign(newComp(label, sport, 32, i), { rev: 1, by: device }); });
      document.getElementById('tnModalSave').disabled = true;
      try { await write('PUT', '/tournaments/' + t.id, { info: t.info, comps: t.comps }); }
      catch (err) { const b = document.getElementById('tnModalSave'); if (b) { b.disabled = false; modalError('Couldn’t save. Check the connection and try again.'); } return; }
      list.push(t); openTournament(t); closeModal();
    });
  }
  function openTournament(t) { cur = t; tab = 'setup'; swapping = false; note = ''; compId = (comps()[0] || [])[0] || null; render(); app.scrollTop(); }

  function teamModal(id) {
    const c = comp(), t = teamsOf(c)[id] || {};
    openModal(id ? 'Edit team' : 'Add a team', field('tnP1', 'Player 1', t.p1 || '') + field('tnP2', 'Player 2', t.p2 || '') + field('tnTeamName', 'Team name (optional)', t.name || '', 'maxlength="60" autocomplete="off" placeholder="Their surnames are used if it’s blank"')
      + field('tnSeed', 'Seed (optional)', t.seed || '', `type="number" inputmode="numeric" min="1" max="${L.MAX_TEAMS}"`), 'Save', () => {
      const p1 = val('tnP1'), p2 = val('tnP2'), name = val('tnTeamName'), seed = val('tnSeed') ? parseInt(val('tnSeed'), 10) : null;
      if (!p1 && !p2 && !name) return modalError('Enter the players or a team name.');
      if (seed !== null && !(seed >= 1 && seed <= L.MAX_TEAMS)) return modalError('A seed is a number from 1 up.');
      if (!id && teamCount(c) >= L.MAX_TEAMS) return modalError('That’s the most teams one competition can have.');
      const other = seed && Object.entries(teamsOf(c)).find(([k, x]) => k !== id && x.seed === seed);
      if (other) return modalError(L.teamName(other[1]) + ' is already seed ' + seed + '.');
      const next = Object.assign({}, t, { p1, p2, name, order: t.order || Date.now() });
      if (seed) next.seed = seed; else delete next.seed;
      teamsOf(c)[id || app.genId()] = next;
      closeModal(); save(compId); render();
    }, id ? `<div class="panelBtns" style="margin-top:10px"><button type="button" class="ghostBtn" data-act="removeTeam" data-v="${esc(id)}">Remove this team</button></div>` : '');
  }
  function pasteModal(pickFile) {
    const c = comp();
    let ready = [];
    openModal(pickFile ? 'Import teams' : 'Paste a list of teams', `<p>One team per line: <strong>team, player 1, player 2</strong>. A seed can go at the end, and the team name can be left out. Cells copied from a spreadsheet work too.</p>
      ${pickFile ? '<div><label for="tnFile">CSV file</label><input id="tnFile" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" /></div>' : ''}
      <div><label for="tnPaste">Teams</label><textarea id="tnPaste" spellcheck="false" placeholder="Smash Bros, Liam Reid, Omar Haddad"></textarea></div><div id="tnFound" class="tnStack" aria-live="polite"></div>`, 'Add teams', () => {
      if (!ready.length) return modalError('There are no new teams to add.');
      if (teamCount(c) + ready.length > L.MAX_TEAMS) return modalError('One competition can have ' + L.MAX_TEAMS + ' teams at most.');
      const base = Date.now();
      ready.forEach((t, i) => { const x = { name: t.name, p1: t.p1, p2: t.p2, order: base + i }; if (t.seed) x.seed = t.seed; teamsOf(c)[app.genId()] = x; });
      closeModal(); save(compId); render();
    });
    const same = t => [t.p1, t.p2].map(L.nameKey).sort().join('|') + (t.p1 || t.p2 ? '' : L.nameKey(t.name));
    const show = () => {
      const got = L.parseTeams(document.getElementById('tnPaste').value), known = new Set(Object.values(teamsOf(c)).map(same));
      let repeats = 0;
      ready = got.teams.filter(t => { const k = same(t); if (known.has(k)) { repeats++; return false; } known.add(k); return true; });
      const over = teamCount(c) + ready.length - c.n;
      document.getElementById('tnFound').innerHTML = !got.teams.length ? '' : `<strong>${count(ready.length, 'team')} to add${repeats ? ', ' + repeats + (repeats === 1 ? ' repeat' : ' repeats') + ' left out' : ''}</strong>
        ${over > 0 ? `<p class="tnWarn">That’s ${over} more than the ${c.n} set in the rules.</p>` : ''}${got.problems.slice(0, 3).map(x => `<p class="tnWarn">${esc(x)}</p>`).join('')}
        <div class="tnPreview tnDim">${ready.map(t => `<div>${t.seed ? t.seed + '. ' : ''}<strong>${esc(L.teamName(t))}</strong>: ${esc([t.p1, t.p2].filter(Boolean).join(', ') || 'no players yet')}</div>`).join('')}</div>`;
      document.getElementById('tnModalSave').textContent = ready.length ? 'Add ' + count(ready.length, 'team') : 'Add teams';
      modalError('');
    };
    document.getElementById('tnPaste').addEventListener('input', show);
    if (pickFile) document.getElementById('tnFile').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      if (/\.(xlsx?|numbers|ods)$/i.test(f.name)) return modalError('Save that spreadsheet as a CSV file first, or copy its cells and paste them below.');
      if (f.size > 500000) return modalError('That file is too big to be a list of teams.');
      const text = await f.text(), box = document.getElementById('tnPaste');
      if (box) { box.value = text; show(); }
    });
  }

  // ---- what each button does ----
  const setRule = (k, v) => { comp().rules = L.cleanRules(comp().sport, Object.assign({}, comp().rules, { [k]: v === 'true' ? true : v === 'false' ? false : v })); save(compId); render(); };
  const setSport = (c, sport, rules) => { c.sport = sport; c.rules = L.cleanRules(sport, rules || L.presetRules(sport)); };
  const actions = {
    reload: () => { list = null; render(); load(); },
    newT: newTournament,
    openT: v => openTournament(list.find(t => t.id === v)),
    back: () => { cur = null; swapping = false; render(); load(); },
    tab: v => { tab = v; swapping = false; swapFirst = null; render(); },
    comp: v => { compId = v; swapping = false; swapFirst = null; render(); },
    goRules: v => { compId = v; tab = 'rules'; render(); app.scrollTop(); },
    addDay: () => { const d = cur.info.days, last = d[d.length - 1] || { date: isoDay(new Date()), start: '08:00', end: '21:00' }; d.push({ date: last.date ? addDays(last.date, 1) : '', start: last.start, end: last.end }); save('info'); render(); },
    removeDay: v => { cur.info.days.splice(+v, 1); save('info'); render(); },
    court: (v, k) => {
      const now = cur.info.courts[k] || {}, src = clubCourts[k] || now;
      cur.info.courts[k] = { name: src.name || 'Court', createdAt: src.createdAt || 0, padel: !!now.padel, pickle: !!now.pickle, [v]: !now[v] };
      save('info'); render();
    },
    newC: () => openModal('Add a competition', field('tnCompName', 'Name', '', 'maxlength="40" autocomplete="off" placeholder="Men’s B grade"') + `<div><label>Sport</label>${toggles('sport', [['padel', 'Padel', true], ['pickle', 'Pickleball']], true)}</div>` + field('tnCompN', 'Number of teams', 32, `type="number" inputmode="numeric" min="${L.MIN_TEAMS}" max="${L.MAX_TEAMS}"`), 'Add', () => {
      const name = val('tnCompName'), n = parseInt(val('tnCompN'), 10);
      if (!name) return modalError('Give the competition a name.');
      if (!(n >= L.MIN_TEAMS && n <= L.MAX_TEAMS)) return modalError('Choose between ' + L.MIN_TEAMS + ' and ' + L.MAX_TEAMS + ' teams.');
      const id = app.genId();
      cur.comps[id] = newComp(name, chosen('sport')[0], n, Math.max(-1, ...comps().map(x => x[1].order || 0)) + 1);
      compId = compId || id; closeModal(); save(id); render();
    }),
    renameC: async v => { const c = cur.comps[v], name = await app.ask({ title: 'Rename competition', input: c.name, ok: 'Save' }); if (name && name.trim()) { c.name = name.trim().slice(0, 40); save(v); render(); } },
    deleteC: async v => {
      const c = cur.comps[v], t = cur;
      if (!(await app.ask({ title: 'Remove ' + c.name + '?', text: teamCount(c) ? 'Its ' + count(teamCount(c), 'team') + (c.draw ? ' and draw' : '') + ' will be deleted too.' : '', ok: 'Remove', danger: true }))) return;
      try { await write('DELETE', '/tournaments/' + t.id + '/comps/' + v); } catch (err) { setNote('Couldn’t remove it. Check the connection and try again.', 'tnBad'); return; }
      delete t.comps[v]; unsaved.delete(t.id + '/' + v);
      if (compId === v) compId = (comps()[0] || [])[0] || null;
      render();
    },
    deleteT: async () => {
      const t = cur, n = Object.values(t.comps).reduce((a, c) => a + teamCount(c), 0);
      if (!(await app.ask({ title: 'Delete ' + t.info.name + '?', text: 'This deletes its competitions' + (n ? ', all ' + count(n, 'team') : '') + ' and draws. It can’t be undone.', ok: 'Delete', danger: true }))) return;
      unsaved.forEach((j, k) => { if (j.t === t) unsaved.delete(k); });
      try { await write('DELETE', '/tournaments/' + t.id); } catch (err) { setNote('Couldn’t delete it. Check the connection and try again.', 'tnBad'); return; }
      list = list.filter(x => x !== t); cur = null; render();
    },
    sport: v => { if (v !== comp().sport) { setSport(comp(), v); save(compId); render(); } },
    preset: v => { comp().rules = L.presetRules(comp().sport, v); save(compId); render(); },
    myPreset: v => { comp().rules = L.cleanRules(comp().sport, presets[v].rules); save(compId); render(); },
    dropPreset: async v => {
      if (!(await app.ask({ title: 'Delete ' + presets[v].name + '?', text: 'Competitions already using these rules keep them.', ok: 'Delete', danger: true }))) return;
      try { await write('DELETE', '/tournamentPresets/' + v); delete presets[v]; render(); } catch (err) { setNote('Couldn’t delete it. Check the connection and try again.', 'tnBad'); }
    },
    savePreset: async () => {
      const c = comp(), name = await app.ask({ title: 'Save these rules', text: 'They’ll be there to choose in every tournament.', input: '', ok: 'Save' });
      if (!name || !name.trim()) return;
      const id = app.genId(), p = { name: name.trim().slice(0, 40), sport: c.sport, rules: c.rules };
      try { await write('PUT', '/tournamentPresets/' + id, p); presets[id] = JSON.parse(JSON.stringify(p)); render(); setNote('Rules saved as ' + p.name, 'tnGood'); } catch (err) { setNote('Couldn’t save the rules. Check the connection and try again.', 'tnBad'); }
    },
    copyRules: () => {
      const from = comp();
      openModal('Copy ' + from.name + ' rules to', toggles('to', comps().filter(x => x[0] !== compId).map(([id, c]) => [id, c.name + (c.sport !== from.sport ? ' (changes it to ' + SPORT[from.sport].toLowerCase() + ')' : ''), c.sport === from.sport])) + '<p class="tnDim">Each competition keeps its own teams and number of teams.</p>', 'Copy rules', () => {
        const to = chosen('to'); if (!to.length) return modalError('Choose at least one competition.');
        to.forEach(id => { setSport(cur.comps[id], from.sport, from.rules); save(id); });
        closeModal(); render();
      });
    },
    n: v => { comp().n = +v; save(compId); render(); },
    rule: (v, k) => setRule(k, v),
    paste: () => pasteModal(false),
    import: () => pasteModal(true),
    addTeam: () => teamModal(null),
    editTeam: v => teamModal(v),
    removeTeam: async v => {
      const c = comp(), t = teamsOf(c)[v];
      if (!(await app.ask({ title: 'Remove ' + L.teamName(t) + '?', text: c.draw ? 'You’ll need to redraw afterwards.' : '', ok: 'Remove', danger: true }))) return;
      delete teamsOf(c)[v]; closeModal(); save(compId); render();
    },
    clearTeams: async () => {
      const c = comp();
      if (!(await app.ask({ title: 'Remove all ' + count(teamCount(c), 'team') + '?', text: 'This empties ' + c.name + (c.draw ? ' and its draw' : '') + '. It can’t be undone.', ok: 'Remove all', danger: true }))) return;
      c.teams = {}; delete c.draw; save(compId); render();
    },
    makeDraw: async () => {
      const c = comp(), n = teamCount(c);
      if (c.draw && !(await app.ask({ title: 'Redraw ' + c.name + '?', text: 'The current draw will be replaced.', ok: 'Redraw', danger: true }))) return;
      if (n !== c.n && !(await app.ask({ title: 'Draw with ' + count(n, 'team') + '?', text: 'This competition is set for ' + c.n + ' teams. Its size will change to ' + n + '.', ok: 'Make the draw' }))) return;
      c.n = n; c.draw = L.makeDraw(c.sport, c.rules, teamsOf(c)); swapping = false; swapFirst = null; save(compId); render();
    },
    clearDraw: async () => { const c = comp(); if (await app.ask({ title: 'Clear this draw?', text: 'The teams stay.', ok: 'Clear draw', danger: true })) { delete c.draw; swapping = false; save(compId); render(); } },
    swap: () => { swapping = !swapping; swapFirst = null; render(); },
    pick: v => {
      if (!swapFirst || swapFirst === v) { swapFirst = swapFirst ? null : v; render(); return; }
      comp().draw = L.swapInDraw(comp().draw, swapFirst, v); swapFirst = null; save(compId); render();
    },
    closeModal,
    toggle: (v, k, el) => {
      const box = el.closest('[data-toggles]');
      if (box.dataset.single) box.querySelectorAll('.tnBtn').forEach(b => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); });
      else el.setAttribute('aria-pressed', el.classList.toggle('on'));
    }
  };
  function onClick(e) { const b = e.target.closest('[data-act]'); if (b && !b.disabled) actions[b.dataset.act](b.dataset.v, b.dataset.k, b); }
  // Typed values save when the box is left. The page isn't redrawn then, because that would
  // swallow the tap that left the box; only the parts that depend on the value are.
  function onChange(e) {
    const el = e.target, f = el.dataset.field; if (!f || !cur) return;
    const i = cur.info, whole = (lo, hi, was) => { const n = Math.round(Number(el.value)); const ok = el.value !== '' && n >= lo && n <= hi; el.value = ok ? n : was; return ok ? n : was; };
    if (f === 'stage') { setRule(el.dataset.k, el.value); return; }
    if (f === 'n') { comp().n = whole(L.MIN_TEAMS, L.MAX_TEAMS, comp().n); save(compId); setTimeout(() => { if (tab === 'rules' && cur) render(); }, 250); return; }
    if (f === 'name') { i.name = el.value.replace(/\s+/g, ' ').trim() || i.name; el.value = i.name; document.getElementById('tnTitle').textContent = i.name; }
    if (f === 'rest') i.rest = whole(0, 180, i.rest);
    if (f === 'dailyLimit') i.dailyLimit = whole(1, 20, i.dailyLimit);
    if (['date', 'start', 'end'].includes(f)) {
      const d = i.days[+el.dataset.k];
      const next = Object.assign({}, d, { [f]: el.value });
      if (!el.value || (f !== 'date' && !(L.timeMins(next.end) > L.timeMins(next.start)))) { el.value = d[f]; setNote(el.value ? 'Play has to end after it starts.' : 'Choose a date or time.', 'tnBad'); return; }
      i.days[+el.dataset.k] = next;
      document.getElementById('tnDates').textContent = dateRange(i);
    }
    save('info');
    const box = document.getElementById('tnFit'); if (box) box.outerHTML = fitCard();
  }

  return {
    init(helpers) {
      app = helpers; root = document.getElementById('tnBody');
      const m = document.getElementById('tnModal');
      root.addEventListener('click', onClick); root.addEventListener('change', onChange);
      m.addEventListener('click', onClick);
      m.addEventListener('submit', e => { e.preventDefault(); if (modalSave) modalSave(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.classList.contains('show') && !document.querySelector('#askModal.show')) closeModal(); });
    },
    open() { render(); load(); }
  };
})();
