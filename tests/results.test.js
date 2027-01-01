// node tests/results.test.js
const L = require('../tournament-logic.js'), S = require('../tournament-schedule.js'), R = require('../tournament-results.js');
let ok = 0, bad = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) ok++; else { bad++; console.log('FAIL', name, '\n   got ', g, '\n   want', w); } };
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const mk = (n, p = '') => Object.fromEntries(Array.from({ length: n }, (_, i) => ['t' + i, { name: 'T' + i, p1: p + 'A' + i, p2: p + 'B' + i }]));
const comp = (sport, rules, teams, order = 0) => { const r = L.cleanRules(sport, Object.assign(L.presetRules(sport), rules)); return { name: 'C' + order, sport, rules: r, teams, order, draw: L.makeDraw(sport, r, teams, rng(order + 5)) }; };
const P = x => R.tidyPlay(x);
const pc = (rank = 'diff', s1 = 'set1') => ({ sport: 'padel', rules: { rank, s1 } });
const g = (a, b, x, y, how = 'played') => ({ a, b, r: { w: x > y ? 'a' : 'b', s: how === 'walkover' ? [] : [[x, y]], how } });
const order = x => x.rows.map(r => r.team).join('');

// --- tables ---
t('most wins first', order(R.table(['a', 'b', 'c'], [g('a', 'b', 6, 0), g('b', 'c', 6, 0), g('a', 'c', 6, 0)], pc())), 'abc');
t('two level: who won when they met, despite a worse difference', order(R.table(['a', 'b', 'c', 'd'], [g('b', 'a', 7, 6), g('a', 'c', 6, 0), g('a', 'd', 6, 0), g('b', 'c', 7, 6), g('d', 'b', 6, 0), g('c', 'd', 7, 6)], pc())), 'bacd');
t('three in a circle: games difference', order(R.table(['a', 'b', 'c'], [g('a', 'b', 6, 4), g('b', 'c', 6, 0), g('c', 'a', 6, 3)], pc())), 'bac');
{
  const x = R.table(['a', 'b', 'c'], [g('a', 'b', 6, 3), g('b', 'c', 6, 3), g('c', 'a', 6, 3)], pc());
  t('completely level is flagged', x.tied, true);
  const y = R.table(['a', 'b', 'c'], [g('a', 'b', 6, 3), g('b', 'c', 6, 3), g('c', 'a', 6, 3)], pc(), ['c', 'a', 'b']);
  t('the organiser can decide', [order(y), y.tied, y.byHand], ['cab', false, true]);
  t('an order with the wrong teams is ignored', R.table(['a', 'b', 'c'], [], pc(), ['c', 'a', 'z']).byHand, false);
}
t('percentage instead of difference', order(R.table(['a', 'b', 'c'], [g('a', 'b', 7, 6), g('b', 'c', 7, 5), g('c', 'a', 6, 4)], pc('pct'))), 'bca');
t('a walkover counts as a win to nil', (x => [x.rows[0].team, x.rows[0].plus, x.rows[1].minus])(R.table(['a', 'b'], [g('a', 'b', 1, 0, 'walkover')], pc())), ['a', 6, 6]);
t('a deciding tiebreak counts as one game', (x => [x.rows[0].plus, x.rows[0].minus])(R.table(['a', 'b'], [{ a: 'a', b: 'b', r: { w: 'a', how: 'played', s: [[6, 4], [4, 6], [10, 3]] } }], pc('diff', 'bo3tb'))), [11, 10]);

// --- scores ---
t('reads scores', [R.parseScore('6-3 4-6 10-8'), R.parseScore('11–7'), R.parseScore('six'), R.parseScore('')], [[[6, 3], [4, 6], [10, 8]], [[11, 7]], null, []]);
t('from the scoreboard', R.fromState({ matchOver: true, winner: 'b', setHistory: { 0: { a: 3, b: 6, mins: 20 } } }, 5), { w: 'b', s: [[3, 6]], how: 'played', at: 5, auto: true });
t('unfinished or level: nothing', [R.fromState({ matchOver: false }), R.fromState({ matchOver: true, winner: null }), R.fromState(null)], [null, null, null]);
t('score text', [R.scoreText({ s: [[6, 3], [4, 6]], how: 'played' }, true), R.scoreText({ s: [], how: 'walkover' }), R.scoreText({ s: [[2, 1]], how: 'retired' })], ['3-6 6-4', 'Walkover', '2-1 retired']);
t('tidy copes with what the database drops', P({ m: { x: { a: 1, r: { w: 'a', how: 'walkover' } } } }).m.x.r.s, []);

// --- play whole events, every structure, with random results, walkovers and withdrawals ---
{
  const wrong = [];
  let n = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed * 31), pick = a => a[Math.floor(r() * a.length)], st = pick(L.STRUCTURES).id, sport = pick(['padel', 'pickle']), N = 3 + Math.floor(r() * 22);
    const comps = { X: comp(sport, { structure: st, size: pick([3, 4, 5]), through: pick([1, 2]), silver: r() < 0.5, rank: pick(['diff', 'pct']) }, mk(N)) };
    let play = P({ on: true });
    for (let step = 0; step < 400; step++) {
      const v = R.resolve(comps, play);
      if (R.conflicts(comps, play).length) { wrong.push([seed, 'conflict']); break; }
      const tie = v.tables.X.find(x => x.done && x.tied);
      if (tie) { play = R.withChange(play, { ['order/' + tie.key]: tie.rows.map(x => x.team) }); continue; }
      if (r() < 0.03) play = R.withChange(play, { ['out/X~t' + Math.floor(r() * N)]: true });
      const ready = R.resolve(comps, play).matches.filter(m => m.status === 'ready');
      if (!ready.length) break;
      const m = pick(ready), w = pick(['a', 'b']);
      if (m.a === m.b) wrong.push([seed, 'plays itself']);
      play = R.withChange(play, { ['m/' + m.id]: { a: m.a, b: m.b, r: { w, s: [w === 'a' ? [6, Math.floor(r() * 5)] : [Math.floor(r() * 5), 6]], how: pick(['played', 'played', 'played', 'walkover']) } } });
      n++;
    }
    const v = R.resolve(comps, play), open = v.matches.filter(m => m.status !== 'done');
    if (open.length) wrong.push([seed, st, N, 'unfinished', open[0].id, open[0].status]);
    const inf = { days: [], courts: {} }, pub = R.publicCopy({ info: inf, comps, schedule: { items: {} } }, v);
    if (pub.matches.length !== v.matches.length) wrong.push([seed, 'public copy']);
  }
  t('60 random events play through to the end (' + n + ' matches)', wrong.slice(0, 3), []);
}

// --- group to knockout, corrections ---
{
  const comps = { X: comp('padel', { structure: 'groups', size: 4, through: 2 }, mk(8)) };
  let play = P({});
  const first = R.resolve(comps, play), semis = m => m.title.startsWith('Semi');
  t('knockouts wait for their group', first.matches.filter(semis).map(m => m.status), ['waiting', 'waiting']);
  const win = (m, w) => { play = R.withChange(play, { ['m/' + m.id]: { a: m.a, b: m.b, r: { w, s: [w === 'a' ? [6, 2] : [2, 6]], how: 'played' } } }); };
  first.matches.filter(m => m.group === 0).forEach(m => win(m, comps.X.draw.groups[0].indexOf(m.a) < comps.X.draw.groups[0].indexOf(m.b) ? 'a' : 'b'));
  let v = R.resolve(comps, play);
  t('one finished group fills its places', [v.matches.filter(semis).map(m => [!!m.a, !!m.b]).flat().filter(Boolean).length, v.tables.X[0].rows.map(x => x.team)], [2, comps.X.draw.groups[0]]);
  first.matches.filter(m => m.group === 1).forEach(m => win(m, 'a'));
  v = R.resolve(comps, play);
  if (v.tables.X[1].tied) play = R.withChange(play, { 'order/X~1': comps.X.draw.groups[1] });
  v = R.resolve(comps, play);
  const sf = v.matches.filter(semis);
  t('semi-finals ready', sf.map(m => m.status), ['ready', 'ready']);
  win(sf[0], 'a'); v = R.resolve(comps, play);
  const g0 = v.matches.filter(m => m.group === 0), key = m => m.id, lead = comps.X.draw.groups[0][0];
  let changed = play; g0.filter(m => m.a === lead || m.b === lead).forEach(m => { changed = R.withChange(changed, { ['m/' + m.id]: { a: m.a, b: m.b, r: { w: m.a === lead ? 'b' : 'a', s: [[0, 6]], how: 'played' } } }); });
  t('changing a group after its semi-final was played is caught', [R.conflicts(comps, play).length, R.conflicts(comps, changed).length > 0], [0, true]);
  t('the original is left alone', R.conflicts(comps, play).length, 0);
  t('final shows the winner and who is awaited', (f => [f.a, f.b, f.status])(R.resolve(comps, play).matches.find(m => m.title === 'Final')), [sf[0].a, null, 'waiting']);
  // withdrawing
  const out = R.withChange(play, { ['out/X~' + sf[1].a]: true }), fin = R.resolve(comps, out).matches.find(m => m.title === 'Final');
  t('a withdrawn team gives a walkover', [fin.b, fin.status], [sf[1].b, 'ready']);
  const live = R.withChange(out, { ['m/' + sf[1].id]: { id: 'zz', a: sf[1].a, b: sf[1].b } });
  t('but not in a match already on court', R.resolve(comps, live).byId[sf[1].id].status, 'live');
  const b = R.brackets(v.matches);
  t('bracket rounds', b.map(s => [s.name, s.rounds.map(x => [x.title, x.slots, x.matches.length])]), [['Knockouts', [['Semi-final', 2, 2], ['Final', 1, 1]]], ['3rd place', [['3rd place', 0, 1]]]]);
}
{
  const c = { X: comp('pickle', { structure: 'double' }, mk(8)) }, b = R.brackets(R.resolve(c, P({})).matches);
  t('double elimination sections', b.map(s => [s.name, s.rounds.map(r => r.matches.length)]), [['Winners’ draw', [4, 2, 1]], ['Losers’ draw', [2, 2, 1, 1]], ['Final', [1]]]);
}

// --- running late ---
{
  const comps = { M: comp('padel', { structure: 'robin' }, mk(4)), W: comp('padel', { structure: 'robin' }, mk(4, 'w'), 1) };
  const info = { days: [{ date: '2027-03-05', start: '08:00', end: '21:00' }], courts: { c1: { name: '1', padel: true }, c2: { name: '2', padel: true } }, rest: 30, dailyLimit: 9 };
  const items = S.build(comps, info).items, D = '2027-03-05', v = R.resolve(comps, P({}));
  t('on time: nothing moves', R.pushBack(v, items, comps, info, D, 480, {}), {});
  const one = Object.keys(items).find(k => items[k].t === 480 && items[k].c === 'c1'), m = v.byId[one], play = P({ m: { [one]: { id: 'x', a: m.a, b: m.b, c: 'c1' } } }), v2 = R.resolve(comps, play);
  const moved = R.pushBack(v2, items, comps, info, D, 540, { [one]: 550 }), after = {};
  Object.keys(items).forEach(k => { after[k] = { ...items[k], t: moved[k] || items[k].t }; });
  const next = Object.keys(items).filter(k => items[k].c === 'c1' && k !== one).sort((a, b) => items[a].t - items[b].t)[0];
  t('the next match waits for the court', [after[next].t >= 550, Object.keys(moved).every(k => moved[k] > items[k].t)], [true, true]);
  const rest = v2.matches.filter(x => x.status === 'ready'), probs = S.check(rest, Object.fromEntries(rest.map(x => [x.id, after[x.id]])), comps, info, x => x.title);
  t('nobody clashes afterwards', Object.values(probs).flat(), []);
  t('players still rest after the late match', rest.filter(x => x.teams.some(y => m.comp === x.comp && [m.a, m.b].includes(y))).every(x => after[x.id].t >= 580), true);
  const pub = R.publicCopy({ info: { ...info, name: 'E' }, comps, schedule: { items } }, v2), text = JSON.stringify(pub);
  t('public copy: live match, names, nothing else', [pub.matches.filter(x => x.live).length, pub.comps.length, pub.teams['M~t0'], Object.keys(pub).join()], [1, 2, { n: 'T0', p: ['A0', 'B0'] }, 'name,days,courts,comps,teams,matches']);
}
console.log(`results: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
