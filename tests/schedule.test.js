// node tests/schedule.test.js
const L = require('../tournament-logic.js'), S = require('../tournament-schedule.js');
let ok = 0, bad = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) ok++; else { bad++; console.log('FAIL', name, '\n   got ', g, '\n   want', w); } };
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const mk = (n, name = i => ['P' + i + 'a', 'P' + i + 'b'], seeds = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => { const [p1, p2] = name(i); return ['t' + i, { name: 'T' + i, p1, p2, ...(i < seeds ? { seed: i + 1 } : {}) }]; }));
const comp = (sport, rules, teams, order = 0, extra) => { const r = L.cleanRules(sport, Object.assign(L.presetRules(sport), rules)); return { name: 'C' + order, sport, rules: r, teams, order, draw: L.makeDraw(sport, r, teams, rng(order + 5)), ...extra }; };
const info = (courts, days = 3, extra) => ({ days: Array.from({ length: days }, (_, i) => ({ date: '2027-03-0' + (i + 5), start: '08:00', end: '21:00' })), courts: Object.fromEntries(Array.from({ length: courts }, (_, i) => ['c' + (i + 1), { name: 'Court ' + (i + 1), createdAt: i, padel: true, pickle: true }])), rest: 30, dailyLimit: 4, ...extra });
const name = m => m.title;

// --- the matches: right number in each stage, for every size and structure ---
{
  const wrong = [];
  for (let n = 3; n <= 128; n++) for (const st of L.STRUCTURES) for (const size of [3, 4, 6]) for (const through of [1, 2]) for (const silver of [false, true]) {
    if (st.id !== 'groups' && (size > 3 || through > 1 || silver)) continue;
    const c = comp('padel', { structure: st.id, size, through, silver }, mk(n)), ms = S.buildMatches('x', c);
    const want = L.plan('padel', c.rules, n).stages.map(s => s.matches), got = ['s1', 's2', 's3'].map(s => ms.filter(m => m.stage === s).length);
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push([n, st.id, size, through, silver, got, want]);
    if (new Set(ms.map(m => m.id)).size !== ms.length) wrong.push(['repeated id', n, st.id]);
    // Play it out: pick winners at random and check nobody meets themselves or plays after going out.
    const r = rng(n), res = {}, place = {}, losses = {};
    const groupsDone = () => c.draw.groups.forEach((g, gi) => { place[gi] = g.slice().sort(() => r() - 0.5); });
    if (c.draw.groups) groupsDone();
    const left = ms.slice(); let stuck = 0;
    while (left.length && stuck < left.length) {
      const m = left.shift(), who = m.sides.map(s => s.team || (s.place ? place[s.group][s.place - 1] : res[s.win || s.lose] && res[s.win || s.lose][s.win ? 0 : 1]));
      if (who.some(x => !x)) { left.push(m); stuck++; continue; }
      stuck = 0;
      if (who[0] === who[1]) wrong.push(['plays itself', n, st.id, m.id]);
      if (!who.every(w => m.teams.includes(w))) wrong.push(['not listed as possible', n, st.id, m.id]);
      if (m.title === 'Final' && who.some(w => losses[w] > (st.id === 'double' ? 1 : 99))) wrong.push(['finalist already out', n]);
      const win = r() < 0.5 ? 0 : 1; res[m.id] = [who[win], who[1 - win]]; losses[who[1 - win]] = (losses[who[1 - win]] || 0) + 1;
      if (st.id === 'double' && losses[who[1 - win]] > 2) wrong.push(['lost three times', n, m.id]);
    }
    if (left.length) wrong.push(['never playable', n, st.id, left[0].id]);
  }
  t('every size and structure gives the right matches and plays to the end', wrong.slice(0, 4), []);
}
{
  const wrong = [];
  for (let g = 2; g <= 42; g++) { const s = S.qualifierSlots(g, 2), h = s.length / 2, at = (gr, p) => s.findIndex(x => x && x.group === gr && x.place === p);
    for (let i = 0; i < g; i++) if (at(i, 1) < 0 || at(i, 2) < 0 || (at(i, 1) < h) === (at(i, 2) < h)) wrong.push([g, i]);
    for (let i = 0; i < s.length; i += 2) if (!s[i] && !s[i + 1]) wrong.push(['empty', g]); }
  t('teams from one group go to opposite halves', wrong, []);
}
{
  const c = comp('padel', { silver: true }, mk(32)), ms = S.buildMatches('x', c);
  const clash = ms.filter(m => m.sides.every(s => s.place) && m.sides[0].group === m.sides[1].group);
  t('silver draw: no first match between group mates', clash.length, 0);
  t('titles', ['Group A', 'Round of 16, match 1', 'Quarter-final 4', 'Semi-final 2', 'Final', '3rd place', 'Silver final'].map(x => ms.some(m => m.title === x)), Array(7).fill(true));
}

// --- an independent check of a timetable: no trust in the builder's own bookkeeping ---
function audit(comps, inf, r) {
  const { matches } = S.allMatches(comps), out = [], P = m => m.teams.flatMap(x => [comps[m.comp].teams[x].p1, comps[m.comp].teams[x].p2].map(s => s.toLowerCase()));
  const ms = matches.filter(m => r.items[m.id]).map(m => ({ m, ...r.items[m.id], end: r.items[m.id].t + m.mins, people: new Set(P(m)) })), by = Object.fromEntries(ms.map(x => [x.m.id, x]));
  const count = {};
  ms.forEach(x => {
    const day = inf.days.find(d => d.date === x.d); if (!day || x.t < L.timeMins(day.start) || x.end > L.timeMins(day.end)) out.push('hours');
    const ct = inf.courts[x.c]; if (!ct || !ct[comps[x.m.comp].sport] || (comps[x.m.comp].courts && !comps[x.m.comp].courts[x.c])) out.push('court not allowed');
    x.m.deps.forEach(d => { const q = by[d]; if (!q) out.push('waits for an unplaced match'); else if (q.d > x.d || (q.d === x.d && q.end + inf.rest > x.t)) out.push('too soon after ' + d); });
    if (x.m.group !== undefined) x.people.forEach(p => { const k = p + x.d; count[k] = (count[k] || 0) + 1; });
  });
  for (const a of ms) for (const b of ms) { if (a.m.id >= b.m.id || a.d !== b.d) continue;
    if (a.c === b.c && a.t < b.end && b.t < a.end) out.push('court used twice');
    if (a.t < b.end + inf.rest && b.t < a.end + inf.rest && (a.m.comp !== b.m.comp || (a.m.group !== undefined && b.m.group !== undefined)) && [...a.people].some(p => b.people.has(p))) out.push('player clash ' + a.m.id + ' ' + b.m.id); }
  if (Math.max(0, ...Object.values(count)) > inf.dailyLimit) out.push('over the daily limit');
  return out;
}
// The club's own event: 3 x 32 teams, every mixed player also in the men's or women's.
const event = (rules = {}) => ({
  M: comp('padel', rules, mk(32, i => ['m' + 2 * i, 'm' + (2 * i + 1)], 8), 0),
  W: comp('padel', rules, mk(32, i => ['w' + 2 * i, 'w' + (2 * i + 1)], 8), 1),
  X: comp('padel', rules, mk(32, i => ['M' + (i * 7) % 32 * 2, 'W' + (i * 11) % 32 * 2], 8), 2)
});
{
  const c = event(), inf = info(6), t0 = Date.now(), r = S.build(c, inf), took = Date.now() - t0;
  t('192 matches on 6 courts all placed', [r.total, r.unplaced.length, r.finalsMoved], [192, 0, false]);
  t('nobody double-booked, rested, within limits', [...new Set(audit(c, inf, r))], []);
  t('the built-in checker agrees', S.check(S.allMatches(c).matches, r.items, c, inf, name), {});
  const ms = S.allMatches(c).matches;
  t('semi-finals and finals are on the last day', [...new Set(ms.filter(m => m.stage === 's3').map(m => r.items[m.id].d))], ['2027-03-07']);
  t('finals are on the first court', ms.filter(m => m.title === 'Final').map(m => r.items[m.id].c), ['c1', 'c1', 'c1']);
  t('quick enough for a phone', took < 3000, true); console.log('   built in', took, 'ms; last finish by day', JSON.stringify(Object.values(ms.reduce((a, m) => { const x = r.items[m.id]; a[x.d] = Math.max(a[x.d] || 0, x.t + m.mins); return a; }, {})).map(v => (v / 60).toFixed(2))));
  const few = S.build(c, info(3)); t('too few courts: says what is left, no clashes', [few.unplaced.length > 0, [...new Set(audit(c, info(3), few))]], [true, []]);

  // pinned matches
  const g = ms.find(m => m.id.startsWith('M~g7')), keep = { [g.id]: { d: '2027-03-06', t: 600, c: 'c4', p: true } };
  const k = S.build(c, inf, { keep }); t('a moved match stays put', k.items[g.id], { d: '2027-03-06', t: 600, c: 'c4', p: true });
  t('the rest works around it', [k.unplaced.length, [...new Set(audit(c, inf, k))]], [0, []]);
  const qf = ms.find(m => m.comp === 'W' && m.title === 'Quarter-final 1'), k2 = S.build(c, inf, { keep: { [qf.id]: { d: '2027-03-06', t: 1080, c: 'c2', p: true } } });
  t('earlier rounds finish before a pinned quarter-final', [k2.items[qf.id].t, [...new Set(audit(c, inf, k2))]], [1080, []]);

  // problems after a bad move
  const a = ms.find(m => m.known && r.items[m.id].t === 480), b = ms.find(m => m.known && m.comp === a.comp && m.id !== a.id && m.teams.some(x => a.teams.includes(x)));
  const moved = { ...r.items, [b.id]: { ...r.items[a.id] } }, p = S.check(ms, moved, c, inf, name);
  t('moving onto a busy court and player is spotted', [p[b.id].some(x => /Same court/.test(x)), p[b.id].some(x => /would be playing/.test(x)), !!p[a.id]], [true, true, true]);
  const late = S.check(ms, { ...r.items, [ms.find(m => m.comp === 'M' && m.title === 'Final').id]: { d: '2027-03-05', t: 480, c: 'c1' } }, c, inf, name);
  t('a final before its semi-final is spotted', Object.values(late).flat().some(x => /starts before/.test(x)), true);
  t('a day that is not in the event, and closed hours', Object.values(S.check([a], { [a.id]: { d: '2027-04-01', t: 480, c: 'c1' } }, c, inf, name))[0].concat(Object.values(S.check([a], { [a.id]: { d: '2027-03-05', t: 1250, c: 'c1' } }, c, inf, name))[0]), ['That day isn’t part of the event.', 'It’s outside the day’s playing hours.']);

  t('over the daily limit is spotted', Object.values(S.check(ms, r.items, c, { ...inf, dailyLimit: 1 }, name)).flat().some(x => /over the limit of 1/.test(x)), true);
  t('key is steady, and changes with the draw', [S.scheduleKey(c, inf) === S.scheduleKey(JSON.parse(JSON.stringify(c)), inf), S.scheduleKey({ ...c, M: { ...c.M, draw: L.swapInDraw(c.M.draw, 't0', 't9') } }, inf) === S.scheduleKey(c, inf)], [true, false]);
  t('renaming a player keeps the key', S.scheduleKey({ ...c, M: { ...c.M, teams: { ...c.M.teams, t0: { ...c.M.teams.t0, p1: 'New' } } } }, inf) === S.scheduleKey(c, inf), true);
}
// --- other events ---
const tryEvent = (label, c, inf) => { const r = S.build(c, inf); t(label, [r.unplaced.length, [...new Set(audit(c, inf, r))], S.check(S.allMatches(c).matches, r.items, c, inf, name)], [0, [], {}]); return r; };
tryEvent('one-day round robin', { A: comp('pickle', { structure: 'robin' }, mk(6)) }, info(2, 1, { dailyLimit: 5 }));
tryEvent('double elimination and a plate knockout', { A: comp('pickle', { structure: 'double' }, mk(24), 0), B: comp('padel', { structure: 'plate' }, mk(19, i => ['P' + i + 'a', 'z' + i]), 1) }, info(6));
tryEvent('silver draw, odd numbers', { A: comp('padel', { silver: true, size: 5 }, mk(27)) }, info(4));
{
  const inf = info(5); ['c4', 'c5'].forEach(c => { inf.courts[c].padel = false; }); ['c1', 'c2', 'c3'].forEach(c => { inf.courts[c].pickle = false; });
  tryEvent('two sports on their own courts', { A: comp('padel', {}, mk(16), 0), B: comp('pickle', {}, mk(16, i => ['k' + i, 'j' + i]), 1) }, inf);
  const c = { A: comp('padel', {}, mk(8), 0, { courts: { c3: true } }) }, r = tryEvent('one competition kept to one court', c, info(5));
  t('only that court is used', [...new Set(Object.values(r.items).map(x => x.c))], ['c3']);
}
t('no draw: left out and named', (r => [r.total, r.left])(S.build({ A: { ...comp('padel', {}, mk(8)), draw: undefined } }, info(2))), [0, ['A']]);
t('no courts: nothing placed, no crash', S.build({ A: comp('padel', {}, mk(8)) }, info(0)).unplaced.length, 16);
{ // knockouts need two days here, so finals can't wait for the last one
  const c = { A: comp('padel', {}, mk(16)) }, inf = info(4, 2); inf.days[1] = { date: '2027-03-06', start: '08:00', end: '09:30' };
  const r = S.build(c, inf); t('finals move earlier when the last day is too short', [r.unplaced.length, r.finalsMoved], [0, true]);
}
{ // random events
  const wrong = [];
  for (let n = 0; n < 25; n++) { const r = rng(n + 77), pick = a => a[Math.floor(r() * a.length)], c = {};
    for (let i = 0; i < 1 + Math.floor(r() * 3); i++) { const sport = pick(['padel', 'pickle']), N = 3 + Math.floor(r() * 20); c['C' + i] = comp(sport, { structure: pick(L.STRUCTURES).id, size: pick([3, 4, 5]), through: pick([1, 2]), silver: r() < 0.5 }, mk(N, j => ['P' + Math.floor(r() * 9) + '_' + j, 'Q' + j]), i); }
    const inf = info(2 + Math.floor(r() * 5), 1 + Math.floor(r() * 3), { rest: pick([0, 15, 30, 60]), dailyLimit: 2 + Math.floor(r() * 4) }), b = S.build(c, inf), a = audit(c, inf, b).filter(x => x !== 'waits for an unplaced match'), k = S.check(S.allMatches(c).matches, b.items, c, inf, name);
    if (a.length || Object.keys(k).length) wrong.push([n, a[0], Object.values(k)[0]]); }
  t('25 random events: no clashes', wrong, []);
}
console.log(`schedule: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
