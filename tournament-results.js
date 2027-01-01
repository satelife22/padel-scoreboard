/*
 * What happens once an event is being played: group tables, who goes through, walkovers,
 * late running, and the copy players see. Pure functions, tested by tests/results.test.js.
 *
 * `play` is saved under /tournaments/<id>/play:
 *   on, auto       match day is running; courts start their own next match
 *   m/<match id>   { id: scoreboard match, a, b: team ids, c: court, at, r: result }
 *   out/<comp~team>  true when a team has withdrawn
 *   order/<comp~group>  team ids in finishing order, when the organiser decides it
 * A result: { w: 'a'|'b', s: [[6, 3], …], how: 'played'|'walkover'|'retired', at, auto }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tournament-logic.js'), require('./tournament-schedule.js'));
  else root.TournamentResults = factory(root.TournamentLogic, root.TournamentSchedule);
})(typeof self !== 'undefined' ? self : this, function (L, S) {
  'use strict';

  const list = x => Object.values(x || {});
  const scoringOf = (comp, stage) => L.SCORING[comp.sport].find(x => x.id === comp.rules[stage]) || L.SCORING[comp.sport][0];
  const formatOf = (comp, stage) => ({ sport: comp.sport, scoring: comp.rules[stage], point: comp.rules.point });

  // Fills in what the database leaves out.
  function tidyPlay(p) {
    p = p || {};
    const m = {};
    Object.entries(p.m || {}).forEach(([k, x]) => {
      if (!x) return;
      m[k] = Object.assign({}, x);
      if (x.r) m[k].r = Object.assign({}, x.r, { s: list(x.r.s).map(list) });
    });
    const order = {};
    Object.entries(p.order || {}).forEach(([k, x]) => { order[k] = list(x); });
    return Object.assign({}, p, { m, order, out: p.out || {}, on: !!p.on, auto: p.auto !== false, rev: p.rev || 0 });
  }
  const hasStarted = play => !!play.on || Object.keys(play.m).length > 0;

  // ---- Group tables ----
  // Games (or points) a result counts for. A deciding tiebreak counts as one game, and a
  // walkover as a win to nil.
  function tally(result, comp, stage) {
    const c = scoringOf(comp, stage);
    if (result.how === 'walkover') { const n = (c.target || 6) * c.sets; return result.w === 'a' ? [n, 0] : [0, n]; }
    return result.s.reduce((t, [a, b], i) => (c.decider && i === 2 ? [t[0] + (a > b), t[1] + (b > a)] : [t[0] + a, t[1] + b]), [0, 0]);
  }
  // games: [{ a, b, r }] with a result. Wins, then who won between the level teams, then
  // the difference or percentage, then the most won. `tied` means even that is level.
  function table(ids, games, comp, chosen) {
    const row = {};
    ids.forEach(t => { row[t] = { team: t, played: 0, won: 0, lost: 0, plus: 0, minus: 0 }; });
    games.forEach(g => {
      const [x, y] = tally(g.r, comp, 's1'), a = row[g.a], b = row[g.b];
      a.played++; b.played++; a.plus += x; a.minus += y; b.plus += y; b.minus += x;
      (g.r.w === 'a' ? a : b).won++; (g.r.w === 'a' ? b : a).lost++;
    });
    const rate = r => (comp.rules.rank === 'pct' ? (r.plus + r.minus ? r.plus / (r.plus + r.minus) : 0) : r.plus - r.minus);
    const split = (group, value) => {
      const sorted = group.map(t => [value(t), t]).sort((x, y) => y[0] - x[0]), out = [];
      sorted.forEach(([v, t], i) => { if (i && Math.abs(v - sorted[i - 1][0]) < 1e-9) out[out.length - 1].push(t); else out.push([t]); });
      return out;
    };
    let tied = false;
    const settle = group => {
      if (group.length < 2) return group;
      const inside = new Set(group), met = t => games.filter(g => inside.has(g.a) && inside.has(g.b) && (g.r.w === 'a' ? g.a : g.b) === t).length;
      const parts = split(group, met);
      if (parts.length > 1) return [].concat(...parts.map(settle));
      return [].concat(...split(group, t => rate(row[t])).map(p => [].concat(...split(p, t => row[t].plus).map(q => { if (q.length > 1) tied = true; return q; }))));
    };
    let order = [].concat(...split(ids, t => row[t].won).map(settle));
    const byHand = !!chosen && chosen.length === ids.length && ids.every(t => chosen.includes(t));
    if (byHand) { order = chosen; tied = false; }
    return { rows: order.map(t => Object.assign(row[t], { value: rate(row[t]) })), tied, byHand };
  }

  /*
   * Every match with its real teams as far as they're known. Each gets:
   *   a, b      team ids, or null while undecided
   *   result    a result, including walkovers against withdrawn teams
   *   status    'done' | 'live' | 'ready' | 'waiting'
   *   entry     what's saved for it, if anything
   * tables[competition] = [{ rows, tied, byHand, done, key }]
   */
  function resolve(comps, play) {
    const all = S.allMatches(comps), byId = {}, tables = {}, state = {};
    all.matches.forEach(m => { byId[m.id] = m; });
    const isOut = (m, t) => !!play.out[m.comp + '~' + t];
    const settle = m => {
      if (state[m.id]) return state[m.id];
      const s = state[m.id] = { entry: play.m[m.id] || null };
      const side = x => {
        if (x.team) return x.team;
        if (x.place) { const g = groupsOf(m.comp)[x.group]; return g.done && !g.tied ? g.rows[x.place - 1].team : null; }
        const from = settle(byId[x.win || x.lose]);
        if (!from.result || !from.a || !from.b) return null;
        const w = from.result.w, l = w === 'a' ? 'b' : 'a';
        return from[x.win ? w : l];
      };
      s.a = side(m.sides[0]); s.b = side(m.sides[1]);
      s.result = (s.entry && s.entry.r) || null;
      if (!s.result && !s.entry && s.a && s.b && (isOut(m, s.a) || isOut(m, s.b))) s.result = { w: isOut(m, s.a) ? 'b' : 'a', s: [], how: 'walkover', withdrawn: true };
      s.status = s.result ? 'done' : s.entry && s.entry.id ? 'live' : s.a && s.b ? 'ready' : 'waiting';
      return s;
    };
    const groupsOf = id => {
      if (tables[id]) return tables[id];
      const c = comps[id], out = tables[id] = [];
      if (c.draw.type !== 'groups') return out;
      c.draw.groups.forEach((g, gi) => {
        const ms = all.matches.filter(m => m.comp === id && m.group === gi).map(m => Object.assign({}, settle(m))), key = id + '~' + gi;
        const played = ms.filter(s => s.result).map(s => ({ a: s.a, b: s.b, r: s.result })), done = played.length === ms.length;
        out.push(Object.assign(table(g, played, c, done ? play.order[key] : null), { done, key, left: ms.length - played.length }));
      });
      return out;
    };
    Object.keys(comps).forEach(id => { if (!all.left.includes(id)) groupsOf(id); });
    const matches = all.matches.map(m => {
      const s = settle(m), known = !!(s.a && s.b);
      return Object.assign({}, m, s, known ? { known, teams: [s.a, s.b], sides: [{ team: s.a }, { team: s.b }] } : {});
    });
    const map = {}; matches.forEach(m => { map[m.id] = m; });
    return { matches, byId: map, tables, left: all.left };
  }
  // Matches already played or on court with teams that, on today's results, shouldn't be there.
  function conflicts(comps, play) {
    return resolve(comps, play).matches.filter(m => m.entry && m.entry.a && (m.entry.a !== m.a || m.entry.b !== m.b)).map(m => m.id);
  }
  // Applies a change to a copy of `play`: { 'm/<id>': value, … }; null removes.
  function withChange(play, changes) {
    const p = JSON.parse(JSON.stringify(play));
    Object.entries(changes).forEach(([path, value]) => {
      const keys = path.split('/'), last = keys.pop();
      let o = p;
      keys.forEach(k => { o = o[k] = o[k] || {}; });
      if (value === null) delete o[last]; else o[last] = value;
    });
    return tidyPlay(p);
  }

  // ---- Results ----
  // What a finished scoreboard match says. null when it ended level.
  function fromState(s, at) {
    if (!s || !s.matchOver || (s.winner !== 'a' && s.winner !== 'b')) return null;
    return { w: s.winner, s: list(s.setHistory).filter(Boolean).map(x => [Number(x.a) || 0, Number(x.b) || 0]), how: 'played', at, auto: true };
  }
  const sameResult = (x, y) => !!x && !!y && x.w === y.w && x.how === y.how && JSON.stringify(x.s) === JSON.stringify(y.s);
  // "6-3 4-6 10-8" -> [[6, 3], [4, 6], [10, 8]], or null if it can't be read
  function parseScore(text) {
    const parts = String(text || '').trim().split(/[\s,;]+/).filter(Boolean).map(p => /^(\d{1,2})[-–:/](\d{1,2})$/.exec(p));
    return parts.every(Boolean) ? parts.map(p => [Number(p[1]), Number(p[2])]) : null;
  }
  const setsWon = s => s.reduce((t, [a, b]) => [t[0] + (a > b), t[1] + (b > a)], [0, 0]);
  // flip: show it from the second team's side
  function scoreText(r, flip) {
    if (!r) return '';
    const s = r.s.map(([a, b]) => (flip ? b + '-' + a : a + '-' + b)).join(' ');
    return r.how === 'walkover' ? 'Walkover' : r.how === 'retired' ? (s ? s + ' ' : '') + 'retired' : s;
  }

  /*
   * New start times when play is running late: { '<match id>': minutes }. Goes through the
   * rest of today in order and moves a match back only as far as its court, its players
   * or the match it waits for need. `busy` = { '<match id>': expected end } for live ones.
   */
  function pushBack(view, items, comps, info, date, now, busy) {
    const today = view.matches.filter(m => items[m.id] && items[m.id].d === date), moved = {}, placed = [];
    S.addPlayers(today, comps);
    Object.keys(busy).forEach(id => { const m = view.byId[id], x = items[id]; if (m) { const t = today.find(y => y.id === id) || m; if (!t.mask) S.addPlayers([t], comps); placed.push({ m: t, c: (m.entry && m.entry.c) || (x && x.c), end: busy[id] }); } });
    today.filter(m => m.status === 'ready' || m.status === 'waiting').sort((a, b) => items[a.id].t - items[b.id].t || a.level - b.level).forEach(m => {
      const x = items[m.id];
      let t = Math.max(x.t, now);
      for (let again = true; again;) {
        again = false;
        placed.forEach(p => {
          const needs = m.deps.includes(p.m.id) || S.canClash(p.m, m) ? p.end + info.rest : p.c === x.c ? p.end : 0;
          // Only what comes before it can hold it up.
          if (needs > t) { t = needs; again = true; }
        });
      }
      t = Math.ceil(t / 5) * 5;
      if (t > x.t) moved[m.id] = t;
      placed.push({ m, c: x.c, end: t + m.mins });
    });
    return moved;
  }

  // ---- Knockout draws, round by round ----
  const SECTION = { k: 'Knockouts', w: 'Winners’ draw', l: 'Losers’ draw', f: 'Final', t: '3rd place', v: 'Silver draw', p: 'Plate' };
  const roundTitle = m => m.title.replace(/, match \d+$/, '').replace(/final \d+$/, 'final').replace(/^(Silver|Plate) (.)/, (x, w, c) => c.toUpperCase());
  function brackets(matches) {
    const out = [];
    matches.filter(m => m.group === undefined).forEach(m => {
      const code = m.id.split('~')[1], got = /^([kwlvp])(\d+)-(\d+)$/.exec(code), key = got ? got[1] : code === 'third' ? 't' : 'f';
      let s = out.find(x => x.key === key);
      if (!s) out.push(s = { key, name: SECTION[key], rounds: [] });
      const no = got ? Number(got[2]) : 0, title = roundTitle(m);
      let r = s.rounds.find(x => x.no === no);
      if (!r) s.rounds.push(r = { no, title, slots: key === 'l' || !got ? 0 : no / 2, matches: [] });
      r.matches.push({ m, at: got ? Number(got[3]) : 0 });
    });
    out.forEach(s => { s.rounds.sort((a, b) => (s.key === 'l' ? a.no - b.no : b.no - a.no)); s.rounds.forEach(r => r.matches.sort((a, b) => a.at - b.at)); });
    return out.sort((a, b) => 'kwlftvp'.indexOf(a.key) - 'kwlftvp'.indexOf(b.key));
  }

  // ---- The copy players see: names, times, courts and results, and nothing else ----
  function publicCopy(t, view) {
    const ids = Object.keys(t.comps).sort((a, b) => (t.comps[a].order || 0) - (t.comps[b].order || 0)), labels = {}, teams = {}, items = t.schedule.items;
    ids.forEach(id => {
      labels[id] = L.teamLabels(t.comps[id].teams);
      Object.entries(t.comps[id].teams || {}).forEach(([tid, x]) => { teams[id + '~' + tid] = { n: labels[id][tid], p: [x.p1 || '', x.p2 || ''] }; });
    });
    const sections = {};
    ids.forEach(id => brackets(view.matches.filter(m => m.comp === id)).forEach(s => s.rounds.forEach(r => r.matches.forEach(x => { sections[x.m.id] = [s.name, r.title]; }))));
    const side = (m, i) => { const team = i ? m.b : m.a; return team ? { t: m.comp + '~' + team } : { n: S.sideName(m.sides[i], m, t.comps, view.byId, labels) }; };
    return {
      name: t.info.name,
      days: (t.info.days || []).map(d => d.date),
      courts: Object.fromEntries(Object.entries(t.info.courts || {}).map(([id, c]) => [id, c.name || 'Court'])),
      comps: ids.filter(id => !view.left.includes(id)).map(id => {
        const c = t.comps[id];
        return {
          id, name: c.name, sport: c.sport, order: ids.indexOf(id), rank: c.rules.rank,
          tables: view.tables[id].map((g, i) => ({
            name: view.tables[id].length > 1 ? (c.sport === 'pickle' ? 'Pool ' : 'Group ') + S.letter(i) : 'Table', done: g.done, through: c.rules.structure === 'groups' ? c.rules.through : 0,
            rows: g.rows.map(r => ({ t: id + '~' + r.team, p: r.played, w: r.won, l: r.lost, v: c.rules.rank === 'pct' ? Math.round(r.value * 100) + '%' : (r.value > 0 ? '+' : '') + r.value }))
          }))
        };
      }),
      teams,
      matches: view.matches.map(m => {
        const x = items[m.id], out = { id: m.id, c: m.comp, s: m.title, a: side(m, 0), b: side(m, 1), mins: m.mins };
        if (x) { out.d = x.d; out.t = x.t; out.ct = m.status === 'live' && m.entry.c ? m.entry.c : x.c; }
        if (sections[m.id]) out.k = sections[m.id];
        if (m.status === 'live') out.live = m.entry.id;
        if (m.result) { out.w = m.result.w; out.r = m.result.s; out.how = m.result.how; }
        return out;
      })
    };
  }

  return { tidyPlay, hasStarted, formatOf, table, resolve, conflicts, withChange, fromState, sameResult, parseScore, setsWon, scoreText, pushBack, brackets, publicCopy };
});
