// node tests/tournament.test.js
const L = require('../tournament-logic.js');
let ok = 0, bad = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) ok++; else { bad++; console.log('FAIL', name, '\n   got ', g, '\n   want', w); }
};
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const R = (sport, preset, extra) => Object.assign(L.presetRules(sport, preset), extra);
const counts = p => p.stages.map(s => s.matches);
const mk = (n, seeds = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['t' + i, { name: 'Team ' + i, p1: 'P' + i + 'a', p2: 'P' + i + 'b', ...(i < seeds ? { seed: i + 1 } : {}) }]));

// --- match counts, checked by hand ---
t('32 in groups of 4', counts(L.plan('padel', R('padel', 'club'), 32)), [48, 12, 4]);
t('32 court time', L.plan('padel', R('padel', 'club'), 32).minutes, 48 * 40 + 12 * 40 + 4 * 90);
t('32 with a silver draw', counts(L.plan('padel', R('padel', 'club', { silver: true }), 32)), [48, 27, 4]);
t('32 without 3rd place', counts(L.plan('padel', R('padel', 'club', { third: false }), 32)), [48, 12, 3]);
t('32 knockout and plate', counts(L.plan('padel', R('padel', 'pko'), 32)), [31, 12, 4]);
t('32 double elimination', counts(L.plan('pickle', R('pickle', 'dbl'), 32)), [31, 30, 1]);
t('8 round robin', counts(L.plan('pickle', R('pickle', 'rr'), 8)), [28, 0, 0]);
t('10 in groups of 4', [L.groupSizes(10, 4), counts(L.plan('padel', R('padel', 'club'), 10))], [[4, 3, 3], [12, 2, 4]]);
t('24 knockout: byes mean one match is the least', [counts(L.plan('padel', R('padel', 'pko'), 24)), L.plan('padel', R('padel', 'pko'), 24).least], [[15, 12, 4], 1]);
t('least matches', ['club', 'pko'].map(p => L.plan('padel', R('padel', p), 32).least), [3, 2]);
t('too few teams', L.plan('padel', R('padel', 'club'), 2).ok, false);
t('one small group still has a final', counts(L.plan('padel', R('padel', 'club'), 5)), [10, 0, 1]);

// --- every size and structure adds up, and every draw holds each team exactly once ---
let wrong = [];
for (let n = 3; n <= 128; n++) for (const s of L.STRUCTURES) for (const size of [3, 4, 5, 6]) for (const through of [1, 2]) for (const silver of [true, false]) {
  const rules = R('padel', 'club', { structure: s.id, size, through, silver });
  const p = L.plan('padel', rules, n), c = counts(p);
  if (c.some(x => x < 0 || !Number.isInteger(x)) || p.least < 1) wrong.push([n, s.id, size, through, c]);
  if (p.sizes && (p.sizes.reduce((a, b) => a + b) !== n || Math.min(...p.sizes) < 3 || Math.max(...p.sizes) - Math.min(...p.sizes) > 1)) wrong.push([n, size, p.sizes]);
  if (!silver && through === 1) {
    const teams = mk(n, Math.min(n, 8)), d = L.makeDraw('padel', rules, teams, rng(n)), ids = d.type === 'groups' ? d.groups.flat() : d.slots.filter(Boolean);
    if (ids.length !== n || new Set(ids).size !== n) wrong.push(['draw', n, s.id]);
    if (d.slots) for (let i = 0; i < d.slots.length; i += 2) if (!d.slots[i] && !d.slots[i + 1]) wrong.push(['empty match', n]);
  }
}
t('all sizes and structures', wrong.slice(0, 3), []);

// --- seeding ---
const d32 = L.makeDraw('padel', R('padel', 'club'), mk(32, 8), rng(1));
t('one seed in each group', d32.groups.map(g => g.filter(id => +id.slice(1) < 8).length), Array(8).fill(1));
const d16 = L.makeDraw('padel', R('padel', 'club'), mk(16, 8), rng(1));
t('second lap of seeds runs back', d16.groups.map(g => g.slice(0, 2)), [['t0', 't7'], ['t1', 't6'], ['t2', 't5'], ['t3', 't4']]);
t('bracket order', L.seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
const ko = L.makeDraw('padel', R('padel', 'pko'), mk(6, 2), rng(2));
t('top seeds get the byes', [ko.slots.indexOf('t0'), ko.slots[1], ko.slots.indexOf('t1') >= 4, ko.slots.filter(x => x === '').length], [0, '', true, 2]);
t('draws differ', JSON.stringify(L.makeDraw('padel', R('padel', 'club'), mk(32), rng(1)).groups) !== JSON.stringify(L.makeDraw('padel', R('padel', 'club'), mk(32), rng(9)).groups), true);
const sw = L.swapInDraw(d32, d32.groups[0][1], d32.groups[1][1]);
t('swap two teams', [sw.groups[0][1], sw.groups[1][1], sw.groups.flat().length], [d32.groups[1][1], d32.groups[0][1], 32]);
const more = mk(33);
t('draw goes out of date when a team joins', L.drawKey('padel', R('padel', 'club'), more) === d32.key, false);
t('renaming a team keeps the draw', L.drawKey('padel', R('padel', 'club'), { ...mk(32, 8), t3: { name: 'New' } }) === d32.key, true);
t('scoring changes keep the draw', L.drawKey('padel', R('padel', 'club', { s1: 'timed' }), mk(32)) === d32.key, true);

// --- pasted lists ---
const P = s => L.parseTeams(s).teams.map(x => [x.name, x.p1, x.p2, x.seed]);
t('team and players', P('Smash Bros, Liam Reid, Omar Haddad\nNet Gains,Jack Nolan,Mateo Vega,2'), [['Smash Bros', 'Liam Reid', 'Omar Haddad', null], ['Net Gains', 'Jack Nolan', 'Mateo Vega', 2]]);
t('players only', P('Liam Reid, Omar Haddad\nJack Nolan / Mateo Vega\nAva Chen & Mia Brooks'), [['', 'Liam Reid', 'Omar Haddad', null], ['', 'Jack Nolan', 'Mateo Vega', null], ['', 'Ava Chen', 'Mia Brooks', null]]);
t('copied from a spreadsheet with headings', P('Seed\tTeam\tPlayer 1\tPlayer 2\r\n1\tVamos\tOscar Lund\tWill Barker\r\n\tLob City\tJosh Ellis\tAndre Costa\r\n'), [['Vamos', 'Oscar Lund', 'Will Barker', 1], ['Lob City', 'Josh Ellis', 'Andre Costa', null]]);
t('quotes and commas', P('"Reid, and Co",Liam Reid,"Omar ""O"" Haddad"'), [['Reid, and Co', 'Liam Reid', 'Omar "O" Haddad', null]]);
t('semicolons, blank lines, odd spaces', P('\n  Vamos ; Oscar  Lund ; Will Barker \n\n'), [['Vamos', 'Oscar Lund', 'Will Barker', null]]);
t('hyphenated and O\'-names stay whole', P("Ana Smith-Jones, Bea O'Neil"), [['', 'Ana Smith-Jones', "Bea O'Neil", null]]);
t('team name only', P('Mystery Team'), [['Mystery Team', '', '', null]]);
t('team, then players joined', P('Vamos, Oscar Lund / Will Barker'), [['Vamos', 'Oscar Lund', 'Will Barker', null]]);
t('empty', P('  \n '), []);
t('name from surnames', L.teamName({ p1: 'Liam Reid', p2: 'Omar Haddad' }), 'Reid / Haddad');

t('shared surnames get initials, then full names', Object.values(L.teamLabels({ a: { p1: 'Liam Ellis', p2: 'Jack Walsh' }, b: { p1: 'Oscar Ellis', p2: 'Josh Walsh' }, c: { p1: 'Al Ito', p2: 'Bo Ito' }, d: { p1: 'Abe Ito', p2: 'Bill Ito' }, e: { p1: 'Cy Roy', p2: 'Di Poe' } })), ['L. Ellis / J. Walsh', 'O. Ellis / J. Walsh', 'Al Ito / Bo Ito', 'Abe Ito / Bill Ito', 'Roy / Poe']);

// --- checks ---
t('two teams given the same name', L.checkTeams([{ name: 'A', p1: 'L', p2: 'M' }, { name: 'a', p1: 'N', p2: 'O' }]).map(x => x.text), ['Two teams are called a.']);
const chk = list => L.checkTeams(list).map(x => [x.text, !!x.block]);
t('clean list', L.checkTeams(Object.values(mk(8, 4))), []);
t('player in two teams', chk([{ name: 'A', p1: 'Liam Reid', p2: 'X Y' }, { name: 'B', p1: 'liam  reid', p2: 'Z W' }]), [['liam reid is in both A and B.', true]]);
t('missing player, repeated seed', chk([{ name: 'A', p1: 'L', p2: '', seed: 1 }, { name: 'B', p1: 'M', p2: 'N', seed: 1 }]), [['A is missing a player.', false], ['A and B are both seed 1.', true]]);
t('same player twice in a team', chk([{ name: 'A', p1: 'L', p2: 'l' }]), [['A has the same player twice.', true]]);
t('other competitions', L.otherEntries({ m: { name: 'Men', teams: { a: { p1: 'Liam Reid', p2: 'Q' } } }, x: { name: 'Mixed', teams: { b: { p1: 'LIAM REID', p2: 'Ava' } } } }, 'm'), { 'liam reid': ['Mixed'], ava: ['Mixed'] });

// --- bad or old data ---
t('unknown rules fall back', L.cleanRules('padel', { structure: 'x', size: 99, s1: 'g11', point: 'rally' }), L.presetRules('padel', 'club'));
t('no rules at all', L.cleanRules('pickle', null), L.presetRules('pickle', 'pool'));
t('preset is recognised', [L.samePreset('padel', R('padel', 'fed')), L.samePreset('padel', R('padel', 'fed', { size: 5 }))], ['fed', null]);

// --- does it fit (limits set from trial timetables) ---
const info = (courts, days = 3) => ({ days: Array(days).fill({ start: '08:00', end: '21:00' }), courts: Object.fromEntries(Array.from({ length: courts }, (_, i) => [i, { padel: true }])) });
const three = preset => Array(3).fill({ sport: 'padel', n: 32, rules: R('padel', preset) });
t('full sets: 6 courts fit, 5 are tight, 4 do not', [6, 5, 4].map(c => L.fit(info(c), three('club')).level), ['ok', 'tight', 'no']);
t('fit figures', [L.fit(info(6), three('club')).matches, L.fit(info(6), three('club')).needHours], [192, 138]);
t('pickleball with no pickleball court', L.fit(info(6), [{ sport: 'pickle', n: 8, rules: R('pickle', 'pool') }]).missing, 'pickle');
t('no competitions', L.fit(info(6), []).level, 'empty');
t('no court time', L.fit({ days: [], courts: {} }, three('club')).level, 'missing');

console.log(`tournament: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
