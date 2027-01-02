// node tests/formats.test.js
const P = require('../padel-engine.js'), M = require('../match-formats.js');
let ok = 0, bad = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) ok++; else { bad++; console.log('FAIL', name, '\n   got ', g, '\n   want', w); } };
const mk = (sport, scoring, point, serving = true, first) => M.begin(P.createInitialState({ servingActive: serving }), { sport, scoring, point }, first);
let info;
const play = (s, seq, opts) => { for (const c of seq) { const r = M.applyPointWithInfo(s, c, opts); s = r.state; info = r.info; } return s; };
const game = (s, team, opts) => play(s, team.repeat(4), opts);
const games = (s, seq) => { for (const c of seq) s = game(s, c); return s; };
const pts = s => [s.pts.a, s.pts.b], hist = s => s.setHistory.map(h => h.a + '-' + h.b);
const rnd = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

// --- the new code agrees with padel-engine.js on everything padel-engine.js can play ---
{
  let diff = 0, points = 0;
  const keep = s => JSON.stringify([s.pts, s.games, s.sets, s.tiebreak, s.matchOver, s.winner, s.serverIndex, s.gamesInSet, s.tbPointsPlayed, hist(s)]);
  const infoKey = i => JSON.stringify([i.gameWon, i.setWon, i.matchWon, i.tiebreakStarted, i.changeEnds, i.serverChangedMidTiebreak]);
  for (let n = 0; n < 400; n++) {
    const r = rnd(n + 1), sets = n % 2 + 1, bias = 0.35 + 0.3 * r();
    let a = P.createInitialState({ servingActive: n % 3 > 0, setsToWin: sets });
    let b = JSON.parse(JSON.stringify(a)); b.format = { sport: 'padel', scoring: sets === 1 ? 'set1' : 'bo3', point: 'adv' };
    while (!a.matchOver) {
      const team = r() < bias ? 'a' : 'b', x = P.applyPointWithInfo(a, team), y = M.applyPointWithInfo(b, team);
      if (P.pointSignificance(a, team) !== M.pointSignificance(b, team)) diff++;
      a = x.state; b = y.state; points++;
      if (keep(a) !== keep(b) || infoKey(x.info) !== infoKey(y.info)) { diff++; break; }
    }
  }
  t('same as the standard engine over 400 random matches', [diff, points > 20000], [0, true]);
}
t('standard formats are left to the standard engine', [mk('padel', 'bo3', 'adv').format, mk('padel', 'set1', 'adv').setsToWin], [undefined, 1]);
t('ordinary match label', [M.label({ setsToWin: 1 }), M.label({ setsToWin: 2 })], ['Best of 1', 'Best of 3']);

// --- golden point and Star Point ---
let s = play(mk('padel', 'set1', 'golden'), 'aaabbb');
t('golden point at first deuce', [pts(s), M.isDecidingPoint(s), M.statusLine(s, 0)], [[40, 40], true, 'Golden point']);
t('golden point wins the game', [play(s, 'b').games, pts(play(s, 'b'))], [{ a: 0, b: 1 }, [0, 0]]);
t('40-30 is not a golden point', M.isDecidingPoint(play(mk('padel', 'set1', 'golden'), 'aaabb')), false);
s = play(mk('padel', 'set1', 'star'), 'aaabbb');
t('star: first deuce is ordinary', [M.isDecidingPoint(s), pts(play(s, 'a'))], [false, ['AD', 40]]);
t('star: advantage can still win', play(s, 'aa').games.a, 1);
s = play(s, 'ab'); t('star: second deuce is ordinary', [M.isDecidingPoint(s), pts(play(s, 'b'))], [false, [40, 'AD']]);
s = play(s, 'ba'); t('star: third deuce decides', [pts(s), M.isDecidingPoint(s), M.statusLine(s, 0), play(s, 'b').games.b], [[40, 40], true, 'Star Point', 1]);
s = play(play(s, 'b'), 'aaabbb'); t('star: count starts again each game', M.isDecidingPoint(s), false);

// --- set lengths ---
t('short set 4-2', hist(games(mk('padel', 'short2', 'adv'), 'ababaa')), ['4-2']);
s = games(mk('padel', 'short2', 'adv'), 'aaabbb'); t('short set 3-3 carries on', [s.games, s.tiebreak], [{ a: 3, b: 3 }, false]);
t('short set 5-3', hist(games(s, 'aa')), ['5-3']);
s = games(mk('padel', 'short2', 'adv'), 'aaabbbab'); t('short set tiebreak at 4-4, to 7', [s.tiebreak, hist(play(s, 'a'.repeat(7)))], [true, ['5-4']]);
s = games(games(mk('padel', 'short2', 'adv'), 'aaaa'), 'bbbb');
t('one set each: 10-point tiebreak', [s.tiebreak, M.pointsAreTheSet(s), M.statusLine(s, 0), s.sets], [true, true, 'Tiebreak to 10', { a: 1, b: 1 }]);
t('not over at 7-0', play(s, 'a'.repeat(7)).matchOver, false);
t('tiebreak 10-8', (x => [x.matchOver, x.winner, hist(x), x.sets])(play(play(s, 'ab'.repeat(8)), 'aa')), [true, 'a', ['4-0', '0-4', '10-8'], { a: 2, b: 1 }]);
t('10-9 carries on', play(s, 'ab'.repeat(9) + 'a').matchOver, false);
t('wins by two beyond 10', hist(play(s, 'ab'.repeat(10) + 'bb'))[2], '10-12');
t('short sets in two', (x => [x.matchOver, hist(x)])(games(mk('padel', 'short2', 'golden'), 'aaaaaaaa')), [true, ['4-0', '4-0']]);
t('full sets then 10-point tiebreak', (x => [x.tiebreak, hist(play(x, 'b'.repeat(10)))])(games(mk('padel', 'bo3tb', 'adv'), 'aaaaaabbbbbb')), [true, ['6-0', '0-6', '0-10']]);
t('a normal set tiebreak is still to 7 in that format', hist(play(games(mk('padel', 'bo3tb', 'adv'), 'aaaaabbbbbab'), 'a'.repeat(7))), ['7-6']);
s = games(mk('padel', 'pro9', 'adv'), 'ab'.repeat(7)); t('to 9: 7-7 carries on, 9-7 wins', [s.matchOver, hist(games(s, 'aa'))], [false, ['9-7']]);
s = games(s, 'ab'); t('to 9: tiebreak at 8-8', [s.tiebreak, hist(play(s, 'b'.repeat(7)))], [true, ['8-9']]);

// --- serve and ends in the deciding tiebreak ---
s = games(mk('padel', 'short2', 'adv'), 'aaaabbbb'); // 8 games: back to the first server
{
  const order = []; let ends = []; let x = s;
  for (let i = 0; i < 9; i++) { order.push(x.serverIndex); x = play(x, i % 2 ? 'a' : 'b'); if (info.changeEnds) ends.push(i + 1); }
  t('serve goes 1, then two each', order, [0, 1, 1, 2, 2, 3, 3, 0, 0]); t('ends change every 6 points', ends, [6]);
}

// --- timed ---
s = games(mk('padel', 'timed', 'golden'), 'aaaaaaaab'); t('timed: no set limit', [s.games, s.matchOver], [{ a: 8, b: 1 }, false]);
t('timed: last game counts, then it ends', (x => [x.matchOver, x.winner, hist(x), x.sets])(game(s, 'b', { timeUp: true })), [true, 'a', ['8-2'], { a: 1, b: 0 }]);
s = games(mk('padel', 'timed', 'golden'), 'aab'); let lv = game(s, 'b', { timeUp: true });
t('timed: level plays one more', [lv.matchOver, M.statusLine(lv, 21 * 6e4), game(lv, 'b', { timeUp: true }).winner], [false, 'Level: next game wins', 'b']);
t('timed: clock', [M.timeUp(s, 20 * 6e4 - 1), M.timeUp(s, 20 * 6e4), M.canFinishOnTime(s, 21 * 6e4), M.canFinishOnTime(play(s, 'a'), 21 * 6e4)], [false, true, true, false]);
t('timed: match point only once time is up', [M.pointSignificance(play(s, 'aaa'), 'a'), M.pointSignificance(play(s, 'aaa'), 'a', { timeUp: true })], [null, 'Match point']);
t('timed: finish', (x => [x.winner, hist(x), x.sets.a])(M.finish(s)), ['a', ['2-1'], 1]);

// --- pickleball, only the serving team scores ---
const call = x => x.pts[x.serveTeam] + '-' + x.pts[x.serveTeam === 'a' ? 'b' : 'a'] + '-' + x.serveNo;
const who = x => { const v = x.serveOrder[x.serverIndex]; return v.t + v.p; };
s = mk('pickle', 'g11', 'side'); // order a0 b1 a1 b0: A's first server is a0, B's is b1
t('starts 0-0-2', [call(s), who(s)], ['0-0-2', 'a0']);
s = play(s, 'aa'); t('server keeps serving', [call(s), who(s)], ['2-0-2', 'a0']);
s = play(s, 'b'); t('side out: right-hand player serves', [call(s), who(s), info.sideOut], ['0-2-1', 'b1', true]);
s = play(s, 'a'); t('no point to the receivers, second server', [call(s), who(s), info.secondServer, pts(s)], ['0-2-2', 'b0', true, [2, 0]]);
s = play(s, 'b'); t('second server scores', [call(s), who(s)], ['1-2-2', 'b0']);
s = play(s, 'a'); t('back to A, even score so the first server is on the right', [call(s), who(s)], ['2-1-1', 'a0']);
s = play(s, 'aba'); t('after scoring, partner is second server', [call(s), who(s)], ['4-1-2', 'a1']);
s = play(s, 'b'); t('odd score: the other player is on the right', [call(s), who(s)], ['1-4-1', 'b0']);
s = mk('pickle', 'g11', 'side'); t('11-0', (x => [x.matchOver, hist(x), x.sets])(play(s, 'a'.repeat(11))), [true, ['11-0'], { a: 1, b: 0 }]);
s = play(s, 'a'.repeat(10) + 'b' + 'b'.repeat(10)); t('10-10 carries on', [pts(s), play(s, 'b').matchOver, hist(play(s, 'bb'))], [[10, 10], false, ['10-12']]);
t('game point only for the server', [M.pointSignificance(play(s, 'b'), 'b'), M.pointSignificance(play(s, 'b'), 'a')], ['Match point', null]);
{
  let x = mk('pickle', 'g11', 'side'), at = []; for (let i = 1; i <= 11; i++) { x = play(x, 'a'); if (info.changeEnds) at.push(i); }
  t('one game: ends at 6', at, [6]);
  x = mk('pickle', 'b15', 'side'); at = []; for (let i = 1; i <= 30; i++) { if (i === 16) x = play(x, 'b'); x = play(x, 'a'.repeat(x.serveTeam === 'a' ? 1 : 3)); if (info.changeEnds) at.push(x.sets.a + ':' + x.pts.a); if (x.matchOver) break; }
  t('best of 3: ends between games only, until the third', at, ['1:0']);
}
s = play(mk('pickle', 'b11', 'side'), 'a'.repeat(11));
t('next game: other team starts, as second server', [call(s), who(s), info.setWon, info.changeEnds, s.matchOver], ['0-0-2', 'b1', 'a', true, false]);
s = play(s, 'b'.repeat(11)); t('third game: first team again', [call(s), who(s), s.sets], ['0-0-2', 'a0', { a: 1, b: 1 }]);
s = play(s, 'aaaaaa'); t('third game: ends at 6', info.changeEnds, true);
t('status line', M.statusLine(mk('pickle', 'g11', 'side'), 0), 'TEAM A serving, server 2');
t('no names: chosen team serves first', (x => [x.serveTeam, call(x), pts(play(x, 'ab'))])(mk('pickle', 'g11', 'side', false, 'b')), ['b', '0-0-2', [0, 0]]);

// --- pickleball, every rally scores ---
s = mk('pickle', 'g21', 'rally'); s = play(s, 'ab');
t('rally: receivers score and serve', [pts(s), s.serveTeam, who(s), M.statusLine(s, 0)], [[1, 1], 'b', 'b0', 'TEAM B serving']);
t('rally to 21', hist(play(s, 'a'.repeat(20))), ['21-1']);
t('rally wins by two', [play(mk('pickle', 'g11', 'rally'), 'ab'.repeat(10) + 'a').matchOver, hist(play(mk('pickle', 'g11', 'rally'), 'ab'.repeat(10) + 'aa'))], [false, ['12-10']]);
t('ends at 8 and 11', [15, 21].map(n => { let x = mk('pickle', 'g' + n, 'rally'), at = 0; for (let i = 1; i < n; i++) { x = play(x, 'b'); if (info.changeEnds) at = i; } return at; }), [8, 11]);

// --- every format always reaches a proper end, and never stores anything odd ---
{
  const wrong = [];
  for (const sport of ['padel', 'pickle']) for (const f of M.SCORING[sport]) for (const p of M.POINTS[sport]) for (let n = 0; n < 40; n++) {
    const r = rnd(n * 7 + 3); let x = mk(sport, f.id, p.id, n % 2 === 0, n % 4 > 1 ? 'b' : 'a'), i = 0;
    while (!x.matchOver && i < 3000) { const before = JSON.stringify(x); const y = M.applyPointWithInfo(x, r() < 0.5 ? 'a' : 'b', { timeUp: i > 60 }); if (JSON.stringify(x) !== before) wrong.push('changed its input'); x = y.state; i++; if (x.serverIndex < 0 || x.serverIndex > 3 || JSON.stringify(x).includes('null,"b')) wrong.push('odd state'); }
    const last = x.setHistory[x.setHistory.length - 1];
    if (!x.matchOver || x.sets[x.winner] !== x.setsToWin || !(last[x.winner] > last[x.winner === 'a' ? 'b' : 'a'])) wrong.push([f.id, p.id, n]);
    if (x.format && M.applyPointWithInfo(x, 'a').state.setHistory.length !== x.setHistory.length) wrong.push('scored after the end');
  }
  t('every format plays to a proper end', wrong.slice(0, 3), []);
}
t('ending early keeps the score', (x => [x.winner, hist(x), x.sets, pts(x)])(M.finish(play(mk('pickle', 'g11', 'side'), 'aaab'))), ['a', ['3-0'], { a: 1, b: 0 }, [0, 0]]);
t('ending early when level has no winner', M.finish(mk('padel', 'timed', 'adv')).winner, null);
t('labels', [M.label(mk('padel', 'pro9', 'golden')), M.label(mk('pickle', 'g11', 'side')), M.label(mk('pickle', 'g15', 'rally'))], ['One set to 9 games, golden point', 'One game to 11', 'One game to 15, rally scoring']);
t('unknown format falls back', M.clean({ sport: 'padel', scoring: 'g11', point: 'x' }), { sport: 'padel', scoring: 'set1', point: 'adv' });
t('going back to standard clears the extras', (x => [x.format, x.serveTeam, x.rightSide])(M.begin(mk('pickle', 'g11', 'side'), { sport: 'padel', scoring: 'bo3', point: 'adv' })), [undefined, undefined, undefined]);

// Corrections: taking a point or game back returns to the score before it was added.
const core = s => JSON.stringify([s.pts, s.games, s.tiebreak, s.serverIndex, s.gamesInSet]);
{
  const wrong = [];
  for (const f of [['padel', 'set1', 'adv'], ['padel', 'set1', 'golden'], ['padel', 'short2', 'star'], ['padel', 'bo3tb', 'adv']]) {
    for (let n = 0; n < 400; n++) {
      let s = mk(f[0], f[1], f[2]); s.servingActive = true;
      for (let i = 0; i < n % 90; i++) { const x = M.applyPointWithInfo(s, Math.random() < 0.5 ? 'a' : 'b').state; if (x.matchOver) break; s = x; }
      for (const team of ['a', 'b']) {
        const r = M.applyPointWithInfo(s, team), up = r.state, deuceAgain = s.pts[team] === 40 && up.pts[team] === 40;
        if (r.info.gameWon || r.info.setWon || deuceAgain) continue;
        const back = M.takeBack(up, team, 'points');
        if (!back || core(back.state) !== core(s) || back.changeEnds !== r.info.changeEnds) wrong.push([f.join(), core(s), core(up), back && core(back.state)]);
      }
      const clean = Object.assign(JSON.parse(JSON.stringify(s)), { pts: { a: 0, b: 0 } });
      if (!s.tiebreak && !s.matchOver) {
        let g = clean, info; do { const r = M.applyPointWithInfo(g, 'a'); g = r.state; info = r.info; } while (!info.gameWon && !info.setWon);
        if (info.setWon) continue;
        const back = M.takeBack(g, 'a', 'games');
        if (!back || core(back.state) !== core(clean) || back.changeEnds !== info.changeEnds) wrong.push(['game', f.join(), core(clean), back && core(back.state)]);
      }
    }
  }
  t('taking a point or game back undoes it exactly', wrong.slice(0, 2), []);
}
t('no advantage is left without deuce', (x => x.state.pts)(M.takeBack(Object.assign(mk('padel', 'set1', 'adv'), { pts: { a: 40, b: 'AD' } }), 'a', 'points')), { a: 30, b: 40 });
t('nothing to take at love', [M.takeBack(mk('padel', 'set1', 'adv'), 'a', 'points'), M.takeBack(mk('padel', 'set1', 'adv'), 'a', 'games')], [null, null]);
t('pickleball gives the point and the sides back', (s => { const b = M.takeBack(M.applyPointWithInfo(s, 'a').state, 'a', 'points').state; return [b.pts, b.rightSide, b.serverIndex]; })(play(mk('pickle', 'g11', 'side'), 'aa')), (s => [s.pts, s.rightSide, s.serverIndex])(play(mk('pickle', 'g11', 'side'), 'aa')));
t('pickleball has no games box to take from', M.takeBack(play(mk('pickle', 'b11', 'side'), 'a'), 'a', 'games'), null);

console.log(`formats: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
