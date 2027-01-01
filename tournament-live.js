/*
 * Runs tournaments on match day, on any device signed in at reception. While an event is
 * on, every few seconds it: reads how its live matches are going, saves results as they
 * finish, puts each court's next match on, and refreshes the copy players see. It works
 * whichever page reception has open. tournaments.js draws the screens.
 *
 * Several reception devices can be open at once: results come from the same scoreboard so
 * they agree, and a match is claimed before it's put on court so it only starts once.
 */
window.TournamentLive = (function () {
  'use strict';
  const L = window.TournamentLogic, S = window.TournamentSchedule, R = window.TournamentResults;
  const TICK = 4000, FULL_READ = 60000, EARLY = 10, GAP = 90000, WATCH_AFTER = 15 * 60000;
  const device = Math.random().toString(36).slice(2);
  let app = null, page = null;
  const events = new Map(), states = new Map(), sent = new Map();
  let lastFull = 0, running = false;

  const url = p => app.DB_URL + p + '.json';
  const limit = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms || 8000))]);
  const read = p => limit(app.dbFetch(url(p)).then(r => r.json()));
  async function send(method, p, body) {
    const r = await limit(app.dbFetch(url(p), { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    if (!r.ok) throw new Error('refused ' + r.status);
  }
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const minsNow = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

  // Saves parts of `play` in one go: { 'm/<id>': value, 'on': true, … }; null removes.
  async function change(t, changes) {
    const rev = Math.max(Date.now(), (t.play.rev || 0) + 1);
    await send('PATCH', '/tournaments/' + t.id + '/play', Object.assign({ rev }, changes));
    t.play = R.withChange(t.play, Object.assign({ rev }, changes));
  }

  // ---- putting a match on court ----
  // Short names for the scoreboard: surnames, with an initial where two are the same.
  function shortNames(teams) {
    const all = teams.map(x => [x.p1 || '', x.p2 || '']), words = p => p.trim().split(/\s+/), last = p => { const w = words(p); return w[w.length - 1]; };
    const same = n => all.flat().filter(p => p && L.nameKey(last(p)) === L.nameKey(n)).length > 1;
    return all.map(ps => ps.map(p => (!p ? '' : same(last(p)) && words(p).length > 1 ? words(p)[0][0] + '. ' + last(p) : last(p))));
  }
  // Resolves to '' when it started, or why it didn't: 'busy', 'taken' or 'failed'.
  async function start(t, m, courtId) {
    const comp = t.comps[m.comp], path = '/tournaments/' + t.id + '/play/m/' + m.id, labels = L.teamLabels(comp.teams);
    try {
      if (await app.courtBusyMatchId(courtId)) return 'busy';
      const there = await read(path);
      if (there && (there.id || there.r)) return 'taken';
      const entry = { id: app.genId(), a: m.a, b: m.b, c: courtId, at: Date.now(), by: device };
      await change(t, { ['m/' + m.id]: entry });
      await new Promise(done => setTimeout(done, 700)); // another device may be claiming it too
      const mine = await read(path);
      if (!mine || mine.id !== entry.id) return 'taken';
      const A = comp.teams[m.a] || {}, B = comp.teams[m.b] || {}, short = shortNames([A, B]);
      try {
        await app.startTournamentMatch({ id: entry.id, names: { a: labels[m.a], b: labels[m.b] }, players: { a: short[0], b: short[1] }, format: R.formatOf(comp, m.stage), courtId, courtName: (t.info.courts[courtId] || {}).name || 'Court', tour: { t: t.id, m: m.id } });
      } catch (err) { await change(t, { ['m/' + m.id]: null }); return 'failed'; }
      return '';
    } catch (err) { return 'failed'; }
  }
  // "Restart Match" at reception gives the match a new id.
  function restarted(tour, id) {
    const t = events.get(tour.t) || { id: tour.t, play: R.tidyPlay(null) };
    change(t, { ['m/' + tour.m + '/id']: id, ['m/' + tour.m + '/r']: null }).catch(() => setTimeout(() => restarted(tour, id), 5000));
  }

  // ---- following the event ----
  async function followMatches(t) {
    let changed = false;
    const now = Date.now(), fixes = {};
    const watch = Object.entries(t.play.m).filter(([, x]) => x.id && (!x.r || (x.r.auto && now - x.r.at < WATCH_AFTER)));
    await Promise.all(watch.map(async ([key, x]) => {
      try {
        const had = states.get(x.id), rev = await read('/matches/' + x.id + '/state/rev');
        if (!had || rev !== had.rev) {
          const s = await read('/matches/' + x.id + '/state');
          if (!s) { if (!x.r && now - x.at > 60000) fixes['m/' + key] = null; return; } // never made it to the court
          states.set(x.id, s); changed = true;
        }
        const s = states.get(x.id), result = R.fromState(s, now);
        if (result && !R.sameResult(result, x.r)) fixes['m/' + key + '/r'] = result;
        if (!result && x.r) fixes['m/' + key + '/r'] = null; // the last point was undone
      } catch (err) { /* next time round */ }
    }));
    // Something may have changed it while we were reading (a result typed in, say).
    Object.keys(fixes).forEach(k => { const key = k.split('/')[1], was = watch.find(x => x[0] === key)[1], is = t.play.m[key]; if (!is || is.id !== was.id || (is.r && !is.r.auto)) delete fixes[k]; });
    if (Object.keys(fixes).length) { await change(t, fixes); changed = true; }
    return changed;
  }
  // The next match due on each court that's free.
  function due(t, view) {
    const date = today(), now = minsNow(), items = t.schedule.items, live = view.matches.filter(m => m.status === 'live');
    S.addPlayers(view.matches, t.comps);
    const out = [];
    [...new Set(Object.values(items).filter(x => x.d === date).map(x => x.c))].forEach(c => {
      if (live.some(m => m.entry.c === c)) return;
      const justDone = view.matches.some(m => m.entry && m.entry.r && m.entry.c === c && Date.now() - m.entry.r.at < GAP);
      const next = view.matches.filter(m => items[m.id] && items[m.id].d === date && items[m.id].c === c && m.status !== 'done').sort((a, b) => items[a.id].t - items[b.id].t)[0];
      if (!next || justDone || next.status !== 'ready' || now < items[next.id].t - EARLY || live.some(m => m.mask & next.mask)) return;
      out.push([next, c]);
    });
    return out;
  }
  async function publish(t, view) {
    if (!t.play.public) return;
    const copy = R.publicCopy(t, view), text = JSON.stringify(copy);
    if (sent.get(t.id) === text) return;
    await send('PUT', '/published/' + t.id, Object.assign({ rev: Date.now() }, copy));
    sent.set(t.id, text);
  }
  async function tickEvent(t) {
    let changed = false;
    const rev = await read('/tournaments/' + t.id + '/play/rev');
    if ((rev || 0) !== t.play.rev) {
      const p = await read('/tournaments/' + t.id + '/play');
      if (((p && p.rev) || 0) >= t.play.rev || !p) { t.play = R.tidyPlay(p); changed = true; }
    }
    if (!page.saving()) { // another device may have moved a match
      const srev = await read('/tournaments/' + t.id + '/schedule/rev');
      if ((srev || 0) > t.schedule.rev && !page.saving()) { const s = await read('/tournaments/' + t.id + '/schedule'); if (s && !page.saving()) { t.schedule = page.tidySchedule(s); changed = true; } }
    }
    if (t.play.on && await followMatches(t)) changed = true;
    let view = R.resolve(t.comps, t.play);
    if (t.play.on && t.play.auto) {
      for (const [m, c] of due(t, view)) if (await start(t, m, c) === '') changed = true;
      if (changed) view = R.resolve(t.comps, t.play);
    }
    await publish(t, view); // only sends when something is different
    return changed;
  }
  async function tick() {
    if (running || !app.isAdmin()) return;
    running = true;
    let changed = false;
    try {
      const open = page.current();
      if (Date.now() - lastFull > FULL_READ) {
        lastFull = Date.now();
        const ids = Object.keys((await limit(app.dbFetch(url('/tournaments') + '?shallow=true').then(r => r.json()))) || {});
        [...events.keys()].forEach(id => { if (!ids.includes(id)) events.delete(id); });
        await Promise.all(ids.filter(id => !open || id !== open.id).map(async id => {
          const [on, shared] = await Promise.all([read('/tournaments/' + id + '/play/on'), read('/tournaments/' + id + '/play/public')]);
          if (on || shared) events.set(id, page.tidy(id, await read('/tournaments/' + id)));
          else events.delete(id);
        }));
      }
      if (open) events.set(open.id, open); // the very same object the screens use
      for (const t of [...events.values()]) {
        if (t !== open && !t.play.on && !t.play.public) continue;
        try { if (await tickEvent(t) && page.current() === t) changed = true; } catch (err) { /* next time round */ }
      }
    } catch (err) { /* offline: try again next time */ }
    running = false;
    page.changed(changed);
  }

  return {
    init(helpers, hooks) { app = helpers; page = hooks; setInterval(tick, TICK); },
    tick, change, start, restarted, today, minsNow,
    stateOf: id => states.get(id) || null,
    // Publishes straight away after a change made here.
    publishNow: t => publish(t, R.resolve(t.comps, t.play)),
    unpublish: async t => { sent.delete(t.id); await send('DELETE', '/published/' + t.id); }
  };
})();
