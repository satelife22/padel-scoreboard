/*
 * Turns draws into matches, and matches into a timetable. Pure functions, tested by
 * tests/schedule.test.js.
 *
 * A match: { id, comp, stage: 's1'|'s2'|'s3', title, sides: [side, side], mins, deps, level }
 * A side is who plays: { team } | { group, place } | { win: id } | { lose: id }.
 * Ids depend only on the draw's shape ("<competition>~k8-1"), so a match keeps its id, and
 * its place in the timetable, when teams are renamed or swapped.
 *
 * A timetable: { "<match id>": { d: 'YYYY-MM-DD', t: minutes from midnight, c: court id, p: pinned } }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tournament-logic.js'));
  else root.TournamentSchedule = factory(root.TournamentLogic);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  const letter = i => String.fromCharCode(65 + i % 26) + (i > 25 ? Math.floor(i / 26) + 1 : '');
  const nextPower = n => { let p = 1; while (p < n) p *= 2; return p; };
  const roundName = slots => (slots === 2 ? 'Final' : slots === 4 ? 'Semi-final' : slots === 8 ? 'Quarter-final' : 'Round of ' + slots);

  // "Quarter-final 2", but "Round of 16, match 2"
  const numbered = (name, many, i) => name + (many ? (/\d$/.test(name) ? ', match ' : ' ') + (i + 1) : '');

  // ---- Every match of one competition ----
  function buildMatches(compId, comp) {
    const d = comp.draw, rules = L.cleanRules(comp.sport, comp.rules), out = [];
    if (!d) return out;
    const mins = L.plan(comp.sport, rules, Object.keys(comp.teams || {}).length || 32).stages.map(s => s.mins);
    const word = comp.sport === 'pickle' ? 'Pool' : 'Group';
    const add = (id, stage, title, a, b, extra) => {
      const m = Object.assign({ id: compId + '~' + id, comp: compId, stage: 's' + stage, title, sides: [a, b], mins: mins[stage - 1] }, extra);
      out.push(m);
      return m;
    };
    // One elimination draw. slots: sides in bracket order, null = bye. Returns each round's
    // losers (null where nobody lost) and the match or side that came through.
    function knockout(prefix, slots, stageOf, nameOf) {
      const losers = [];
      let now = slots;
      while (now.length > 1) {
        const next = [], lost = [], size = now.length;
        for (let i = 0; i < size; i += 2) {
          const a = now[i], b = now[i + 1];
          if (!a || !b) { next.push(a || b); lost.push(null); continue; }
          const m = add(prefix + size + '-' + i / 2, stageOf(size), numbered(nameOf(size), size > 2, i / 2), a, b);
          next.push({ win: m.id }); lost.push({ lose: m.id });
        }
        losers.push(lost); now = next;
      }
      return { losers, top: now[0] };
    }
    const seeded = list => { const size = nextPower(list.length); return L.seedOrder(size).map(s => list[s - 1] || null); };
    const thirdPlace = semis => { const s = semis.filter(Boolean); if (rules.third && s.length === 2) add('third', 3, '3rd place', s[0], s[1]); };

    if (d.type === 'groups') {
      d.groups.forEach((g, gi) => roundRobin(g.length).forEach((pairs, round) => pairs.forEach(([i, j]) =>
        add('g' + gi + '-' + i + '-' + j, 1, d.groups.length > 1 ? word + ' ' + letter(gi) : 'Round ' + (round + 1), { team: g[i] }, { team: g[j] }, { group: gi, round }))));
      if (rules.structure === 'robin') return finishMatches(out, d);
      const n = d.groups.length, through = rules.through;
      if (n * through > 1) {
        const k = knockout('k', qualifierSlots(n, through), size => (size <= 4 ? 3 : 2), roundName);
        if (n * through >= 4) thirdPlace(k.losers[k.losers.length - 2]);
      }
      const rest = [];
      for (let place = through + 1; place <= Math.max(...d.groups.map(g => g.length)); place++) d.groups.forEach((g, gi) => { if (g.length >= place) rest.push({ group: gi, place }); });
      if (rules.silver && rest.length > 1) knockout('v', keepGroupsApart(seeded(rest)), () => 2, size => 'Silver ' + roundName(size).toLowerCase());
      return finishMatches(out, d);
    }
    const slots = d.slots.map(id => (id ? { team: id } : null)), full = slots.length;
    if (rules.structure === 'double') {
      const w = knockout('w', slots, () => 1, size => (size === 2 ? 'Winners’ final' : 'Winners’ round ' + (Math.log2(full / size) + 1)));
      // Losers drop in round by round: play among themselves, then meet the next losers.
      let pool = w.losers[0], round = 1;
      const play = (list, name) => list.map(([a, b], i) => {
        if (!a || !b) return a || b;
        return { win: add('l' + round + '-' + i, 2, numbered(name, list.length > 1, i), a, b).id };
      });
      const halve = list => Array.from({ length: list.length / 2 }, (_, i) => [list[2 * i], list[2 * i + 1]]);
      for (let r = 1; r < w.losers.length; r++) {
        if (pool.length > w.losers[r].length) { pool = play(halve(pool), 'Losers’ round ' + round); round++; }
        const drop = r % 2 ? w.losers[r].slice().reverse() : w.losers[r]; // avoids instant rematches
        pool = play(pool.map((a, i) => [a, drop[i]]), pool.length === 1 ? 'Losers’ final' : 'Losers’ round ' + round); round++;
      }
      add('final', 3, 'Final', w.top, pool[0]);
      return finishMatches(out, d);
    }
    const k = knockout('k', slots, size => (size <= 4 ? 3 : size === full ? 1 : 2), roundName);
    if (slots.filter(Boolean).length >= 4) thirdPlace(k.losers[k.losers.length - 2]);
    if (full > 4) {
      const out1 = k.losers[0].filter(Boolean);
      if (out1.length > 1) knockout('p', seeded(out1), () => 1, size => 'Plate ' + roundName(size).toLowerCase());
    }
    return finishMatches(out, d);
  }

  // Everyone plays everyone, in rounds where nobody plays twice.
  function roundRobin(n) {
    const ids = Array.from({ length: n + n % 2 }, (_, i) => (i < n ? i : null)), rounds = [];
    for (let r = 0; r < ids.length - 1; r++) {
      const pairs = [];
      for (let i = 0; i < ids.length / 2; i++) { const a = ids[i], b = ids[ids.length - 1 - i]; if (a !== null && b !== null) pairs.push(a < b ? [a, b] : [b, a]); }
      rounds.push(pairs);
      ids.splice(1, 0, ids.pop());
    }
    return rounds;
  }
  // Group winners are spread like seeds. Each runner-up goes in the other half from their own
  // group's winner, so they can only meet again in the final.
  function qualifierSlots(n, through) {
    const size = nextPower(n * through), order = L.seedOrder(size);
    const slots = order.map(s => (s <= n ? { group: s - 1, place: 1 } : null));
    if (through === 2) [0, 1].forEach(half => {
      const from = half * size / 2, to = from + size / 2;
      const free = order.map((s, i) => [s, i]).filter(([s, i]) => i >= from && i < to && s > n && s <= 2 * n).sort((a, b) => a[0] - b[0]);
      const away = []; // groups whose winner is in the other half
      slots.forEach((x, i) => { if (x && x.place === 1 && (i < from || i >= to)) away.push(x.group); });
      away.sort((a, b) => a - b).forEach((g, i) => { slots[free[i][1]] = { group: g, place: 2 }; });
    });
    return slots;
  }
  function keepGroupsApart(slots) {
    const s = slots.slice(), same = i => s[i] && s[i + 1] && s[i].group === s[i + 1].group;
    for (let i = 0; i < s.length; i += 2) if (same(i)) for (let j = 0; j < s.length; j += 2) {
      if (j === i || !s[j + 1]) continue;
      const swap = () => { const x = s[i + 1]; s[i + 1] = s[j + 1]; s[j + 1] = x; };
      swap();
      if (!same(i) && !same(j)) break;
      swap();
    }
    return s;
  }

  // Adds what each match waits for, how deep it is, and every team that could be in it.
  function finishMatches(list, draw) {
    const byId = {}, groupGames = list.filter(m => m.group !== undefined).map(m => m.id);
    list.forEach(m => { byId[m.id] = m; });
    const visit = m => {
      if (m.deps) return m;
      const teams = new Set();
      m.deps = []; m.level = m.round || 0;
      m.sides.forEach(s => {
        if (s.team) teams.add(s.team);
        else if (s.place) { draw.groups[s.group].forEach(t => teams.add(t)); m.deps = groupGames; }
        else { const from = visit(byId[s.win || s.lose]); m.deps = m.deps.concat(from.id); from.teams.forEach(t => teams.add(t)); }
      });
      if (m.deps.length) m.level = 1 + Math.max.apply(null, m.deps.map(id => visit(byId[id]).level));
      m.known = m.sides.every(s => s.team);
      m.teams = [...teams];
      return m;
    };
    list.forEach(visit);
    return list;
  }

  // All competitions with a draw that's up to date. `left` names the ones without.
  function allMatches(comps) {
    const matches = [], left = [];
    Object.keys(comps).sort((a, b) => (comps[a].order || 0) - (comps[b].order || 0)).forEach(id => {
      const c = comps[id];
      if (!c.draw || c.draw.key !== L.drawKey(c.sport, c.rules, c.teams)) left.push(id);
      else buildMatches(id, c).forEach(m => matches.push(m));
    });
    return { matches, left };
  }

  // Each match gets a bit mask of the players who could be on court, for quick comparisons.
  // Someone in two competitions is recognised by name.
  function addPlayers(matches, comps) {
    const bit = new Map(), of = key => { if (!bit.has(key)) bit.set(key, 1n << BigInt(bit.size)); return bit.get(key); };
    const names = {};
    const teamMask = {};
    Object.keys(comps).forEach(cid => Object.entries(comps[cid].teams || {}).forEach(([tid, t]) => {
      const keys = [t.p1, t.p2].map(L.nameKey).filter(Boolean);
      teamMask[cid + '~' + tid] = keys.reduce((m, k) => { names[k] = names[k] || (L.nameKey(t.p1) === k ? t.p1 : t.p2); return m | of(k); }, of('team ' + cid + tid));
    }));
    matches.forEach(m => { m.mask = m.teams.reduce((a, t) => a | (teamMask[m.comp + '~' + t] || 0n), 0n); });
    const keyOf = new Map([...bit].map(([k, v]) => [v, k]));
    return mask => [...keyOf].filter(([v]) => v & mask).map(([, k]) => names[k]).filter(Boolean);
  }
  // Could these two share a player? Inside one competition only when the teams are known:
  // otherwise one comes after the other, or a team can only reach one of them.
  const canClash = (a, b) => (a.comp === b.comp ? a.known && b.known && !!(a.mask & b.mask) : !!(a.mask & b.mask));

  function courtsFor(comp, info) {
    const only = comp.courts && Object.keys(comp.courts).some(c => comp.courts[c]) ? comp.courts : null;
    return Object.keys(info.courts || {}).filter(id => info.courts[id][comp.sport] && (!only || only[id]))
      .sort((a, b) => courtOrder(info, a) - courtOrder(info, b));
  }
  const courtOrder = (info, id) => sortedCourts(info).indexOf(id);
  function sortedCourts(info) {
    return Object.keys(info.courts || {}).sort((a, b) => (info.courts[a].createdAt || 0) - (info.courts[b].createdAt || 0) || String(info.courts[a].name).localeCompare(String(info.courts[b].name), undefined, { numeric: true }));
  }
  function openDays(info) {
    return (info.days || []).map(x => ({ date: x.date, open: L.timeMins(x.start), close: L.timeMins(x.end) }))
      .filter(x => x.date && x.close > x.open).sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  /*
   * Build a timetable. Goes through the event in time order and gives each free court the
   * most urgent match that can be played then. `keep` holds places that must not move.
   * Tries a few ways of deciding what's urgent and returns the best result.
   */
  function build(comps, info, opts) {
    opts = opts || {};
    const { matches, left } = allMatches(comps), days = openDays(info);
    addPlayers(matches, comps);
    const byId = {}; matches.forEach(m => { byId[m.id] = m; });
    const keep = {};
    Object.entries(opts.keep || {}).forEach(([id, x]) => { if (byId[id] && x.p) keep[id] = x; });
    // Longest chain of play and rest still to come after each match.
    const chain = {}, later = {};
    matches.forEach(m => m.deps.forEach(d => { (later[d] = later[d] || []).push(m); }));
    const tail = m => (chain[m.id] !== undefined ? chain[m.id] : (chain[m.id] = m.mins + Math.max(0, ...(later[m.id] || []).map(x => info.rest + tail(x)))));
    matches.forEach(tail);
    const orders = [m => m.level * 1000, m => m.level * 1000 - chain[m.id], m => -chain[m.id]];
    const rules = opts.finalsLast === false || days.length < 2 ? [{ show: true }, {}] : [{ last: true, show: true }, { last: true }, { show: true }, {}];
    let best = null;
    for (const rule of rules) {
      for (const order of orders) {
        const r = attempt(matches, byId, later, comps, info, days, keep, order, rule);
        if (!best || r.unplaced.length < best.unplaced.length || (r.unplaced.length === best.unplaced.length && rule === best.rule && r.cost < best.cost)) best = Object.assign(r, { rule });
      }
      if (!best.unplaced.length) break;
    }
    return { items: best.items, unplaced: best.unplaced, left, total: matches.length, finalsMoved: !!rules[0].last && !best.rule.last };
  }

  function attempt(matches, byId, later, comps, info, days, keep, order, rule) {
    const rest = info.rest, items = {}, done = {}, perDay = {};
    const at = (day, t) => day * 10000 + t; // one number for day and time; days never touch
    const dayOf = {}; days.forEach((d, i) => { dayOf[d.date] = i; });
    const courtList = {}; Object.keys(comps).forEach(id => { courtList[id] = courtsFor(comps[id], info); });
    const courts = [...new Set([].concat(...Object.values(courtList)))].sort((a, b) => courtOrder(info, a) - courtOrder(info, b));
    const fixed = []; // everything placed so far: { m, from, to, c }
    const bump = (m, day) => { if (m.group !== undefined) playersIn(m).forEach(p => { perDay[p + '@' + day] = (perDay[p + '@' + day] || 0) + 1; }); };
    const people = {};
    const playersIn = m => people[m.id] || (people[m.id] = [].concat(...m.teams.map(t => { const x = comps[m.comp].teams[t] || {}; const names = [x.p1, x.p2].map(L.nameKey).filter(Boolean); return names.length ? names : [m.comp + t]; })));
    const put = (m, day, t, c, pinned) => {
      items[m.id] = { d: days[day] ? days[day].date : keep[m.id].d, t, c };
      if (pinned) items[m.id].p = true;
      done[m.id] = at(day, t + m.mins);
      fixed.push({ m, from: at(day, t), to: at(day, t + m.mins), c });
      bump(m, day);
    };
    Object.keys(keep).forEach(id => { const k = keep[id], day = dayOf[k.d]; if (day !== undefined) put(byId[id], day, k.t, k.c, true); });
    const pinnedStart = {}; fixed.forEach(f => { pinnedStart[f.m.id] = f.from; });
    // A match must finish before any pinned match that waits for it.
    const limit = {}, mustEnd = m => {
      if (limit[m.id] !== undefined) return limit[m.id];
      limit[m.id] = Infinity;
      (later[m.id] || []).forEach(x => { limit[m.id] = Math.min(limit[m.id], pinnedStart[x.id] !== undefined ? pinnedStart[x.id] - rest : mustEnd(x) - x.mins - rest); });
      return limit[m.id];
    };
    let waiting = matches.filter(m => !items[m.id]);
    const rank = new Map(waiting.map((m, i) => [m.id, [order(m), i]]));
    waiting.sort((a, b) => rank.get(a.id)[0] - rank.get(b.id)[0] || rank.get(a.id)[1] - rank.get(b.id)[1]);
    const anyEarlier = {}; matches.forEach(m => { if (m.stage !== 's3') anyEarlier[m.comp] = true; });
    let cost = 0;
    for (let day = 0; day < days.length && waiting.length; day++) {
      for (let t = days[day].open; t < days[day].close && waiting.length; t += 5) {
        const now = at(day, t);
        const busy = new Set(fixed.filter(f => f.from <= now && f.to > now).map(f => f.c));
        const free = courts.filter(c => !busy.has(c));
        if (!free.length) continue;
        // Only matches close enough in time can get in the way.
        const near = fixed.filter(f => f.to + rest > now && Math.floor(f.from / 10000) === day);
        for (const c of free) {
          const nextOnCourt = Math.min(Infinity, ...near.filter(f => f.c === c && f.from > now).map(f => f.from));
          const i = waiting.findIndex(m => {
            const end = now + m.mins;
            if (t + m.mins > days[day].close || end > nextOnCourt || !courtList[m.comp].includes(c)) return false;
            if (rule.last && m.stage === 's3' && anyEarlier[m.comp] && day < days.length - 1) return false;
            if (rule.show && m.title === 'Final' && c !== courtList[m.comp][0]) return false;
            for (const d of m.deps) if (done[d] === undefined || done[d] + (Math.floor(done[d] / 10000) === day ? rest : 0) > now) return false;
            if (end > mustEnd(m)) return false;
            if (m.group !== undefined && playersIn(m).some(p => (perDay[p + '@' + day] || 0) >= info.dailyLimit)) return false;
            return !near.some(f => f.from < end + rest && f.to + rest > now && canClash(f.m, m));
          });
          if (i < 0) continue;
          const m = waiting.splice(i, 1)[0];
          put(m, day, t, c, false);
          near.push(fixed[fixed.length - 1]);
          cost = at(day, t + m.mins);
        }
      }
    }
    return { items, unplaced: waiting.map(m => m.id), cost };
  }

  /*
   * Everything wrong with a timetable, whoever made it: { matchId: [text, …] }.
   * `name(m)` gives a match's title for the messages.
   */
  function check(matches, items, comps, info, name) {
    const playersOf = addPlayers(matches, comps), out = {}, days = openDays(info), rest = info.rest;
    const say = (m, text) => { (out[m.id] = out[m.id] || []).push(text); };
    const placed = matches.filter(m => items[m.id]).map(m => ({ m, x: items[m.id], end: items[m.id].t + m.mins }));
    const byId = {}; placed.forEach(p => { byId[p.m.id] = p; });
    placed.forEach(p => {
      const day = days.find(d => d.date === p.x.d), court = (info.courts || {})[p.x.c];
      if (!day) say(p.m, 'That day isn’t part of the event.');
      else if (p.x.t < day.open || p.end > day.close) say(p.m, 'It’s outside the day’s playing hours.');
      if (!courtsFor(comps[p.m.comp], info).includes(p.x.c)) say(p.m, (court ? court.name : 'That court') + ' isn’t set for this competition.');
      p.m.deps.forEach(id => {
        const q = byId[id];
        if (!q) return;
        const sameDay = q.x.d === p.x.d;
        if (q.x.d > p.x.d || (sameDay && q.end > p.x.t)) { if (!(out[p.m.id] || []).some(s => s.startsWith('It starts before'))) say(p.m, 'It starts before ' + name(q.m) + ' has finished.'); }
        else if (sameDay && q.end + rest > p.x.t && !(out[p.m.id] || []).some(s => s.startsWith('Less than'))) say(p.m, 'Less than ' + rest + ' minutes after ' + name(q.m) + '.');
      });
    });
    const dayLists = {};
    placed.forEach(p => { (dayLists[p.x.d] = dayLists[p.x.d] || []).push(p); });
    Object.values(dayLists).forEach(list => {
      list.sort((a, b) => a.x.t - b.x.t);
      list.forEach((a, i) => {
        for (let j = i + 1; j < list.length && list[j].x.t < a.end + rest; j++) {
          const b = list[j], overlap = b.x.t < a.end;
          if (overlap && a.x.c === b.x.c) { say(a.m, 'Same court as ' + name(b.m) + '.'); say(b.m, 'Same court as ' + name(a.m) + '.'); }
          if (!canClash(a.m, b.m)) continue;
          const who = playersOf(a.m.mask & b.m.mask), known = a.m.known && b.m.known;
          const people = known ? who.join(' and ') || 'A team' : 'Players who could be in both';
          const text = (overlap ? (known ? ' would be playing ' : ' might be playing ') : ' would get less than ' + rest + ' minutes’ rest after ');
          say(a.m, overlap ? people + text + name(b.m) + ' at the same time.' : people + ' would get less than ' + rest + ' minutes’ rest before ' + name(b.m) + '.');
          say(b.m, people + text + name(a.m) + (overlap ? ' at the same time.' : '.'));
        }
      });
    });
    // Too many group matches in one day, by player name.
    const perDay = {};
    placed.filter(p => p.m.group !== undefined).forEach(p => p.m.teams.forEach(t => {
      const team = comps[p.m.comp].teams[t] || {};
      [team.p1, team.p2].filter(L.nameKey).forEach(who => { const k = p.x.d + L.nameKey(who); (perDay[k] = perDay[k] || { who, list: [] }).list.push(p.m); });
    }));
    Object.values(perDay).filter(x => x.list.length > info.dailyLimit).forEach(x => x.list.forEach(m => say(m, x.who + ' has ' + x.list.length + ' group matches that day, over the limit of ' + info.dailyLimit + '.')));
    return out;
  }

  // What a timetable was built from. A different answer later means it's out of date.
  function scheduleKey(comps, info) {
    const { matches } = allMatches(comps);
    const text = JSON.stringify([matches.map(m => [m.id, m.mins, m.sides.map(s => s.team || '')]), openDays(info), info.rest, info.dailyLimit,
      Object.keys(info.courts || {}).sort().map(c => [c, !!info.courts[c].padel, !!info.courts[c].pickle]),
      Object.keys(comps).sort().map(c => [c, Object.keys(comps[c].courts || {}).filter(k => comps[c].courts[k]).sort()])]);
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(36) + text.length.toString(36);
  }

  // "Smash Bros", "Group A winner", "Winner of quarter-final 2"
  const lower = s => (/^Round of|^Final$|^Semi|^Quarter|^Silver|^Plate|^Winners|^Losers/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
  function sideName(side, match, comps, byId, labels) {
    if (side.team) return (labels[match.comp] || {})[side.team] || 'Removed team';
    if (side.place) return (comps[match.comp].sport === 'pickle' ? 'Pool ' : 'Group ') + letter(side.group) + (side.place === 1 ? ' winner' : ' ' + side.place + (['', '', 'nd', 'rd'][side.place] || 'th'));
    const from = byId[side.win || side.lose];
    return (side.win ? 'Winner of ' : 'Loser of ') + (from ? lower(from.title) : 'an earlier match');
  }

  return { addPlayers, canClash, buildMatches, allMatches, build, check, courtsFor, sortedCourts, openDays, scheduleKey, sideName, qualifierSlots, letter };
});
