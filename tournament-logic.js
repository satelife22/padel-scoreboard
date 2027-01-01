/*
 * Tournament logic: competition rules, team lists and draws. No screen or database code,
 * so it can be tested on its own (tests/tournament.test.js). The screens are in
 * tournaments.js; point-by-point scoring is padel-engine.js, which this does not touch.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TournamentLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_TEAMS = 3, MAX_TEAMS = 128;

  // Ways to play one match. mins = time on court including changeover. Padel sets are based
  // on this club's own matches; the pickleball figures are estimates.
  const SCORING = {
    padel: [
      { id: 'set1', label: 'One full set', mins: 40 },
      { id: 'short2', label: 'Two short sets, then a 10-point tiebreak', mins: 55 },
      { id: 'pro9', label: 'One set to 9 games', mins: 50 },
      { id: 'bo3tb', label: 'Best of 3, with a 10-point tiebreak as the third set', mins: 75 },
      { id: 'bo3', label: 'Best of 3 full sets', mins: 90 },
      { id: 'timed', label: '20 minutes, most games wins', mins: 25 }
    ],
    pickle: [
      { id: 'g11', label: 'One game to 11', mins: 20 },
      { id: 'g15', label: 'One game to 15', mins: 25 },
      { id: 'g21', label: 'One game to 21', mins: 35 },
      { id: 'b11', label: 'Best of 3 games to 11', mins: 50 },
      { id: 'b15', label: 'Best of 3 games to 15', mins: 65 }
    ]
  };
  const POINTS = {
    padel: [
      { id: 'adv', label: 'Advantage', note: 'Win by two points after deuce.' },
      { id: 'golden', label: 'Golden point', note: 'One deciding point at the first deuce.' },
      { id: 'star', label: 'Star Point', note: 'One deciding point after two advantages.' }
    ],
    pickle: [
      { id: 'side', label: 'Serving team', note: 'Only the serving team scores. Win by 2.' },
      { id: 'rally', label: 'Every rally', note: 'Every rally scores a point. Win by 2.' }
    ]
  };
  const STRUCTURES = [
    { id: 'groups', label: 'Groups, then knockouts' },
    { id: 'plate', label: 'Knockout and plate' },
    { id: 'double', label: 'Double elimination' },
    { id: 'robin', label: 'Round robin' }
  ];
  const BASE = { structure: 'groups', size: 4, through: 2, silver: false, third: true, rank: 'diff' };
  const PRESETS = {
    padel: [
      { id: 'club', label: 'Club standard', rules: { s1: 'set1', s2: 'set1', s3: 'bo3', point: 'adv' } },
      { id: 'fed', label: 'Federation style', rules: { s1: 'short2', s2: 'bo3tb', s3: 'bo3tb', point: 'star', rank: 'pct' } },
      { id: 'pko', label: 'Knockout and plate', rules: { structure: 'plate', s1: 'set1', s2: 'set1', s3: 'bo3', point: 'adv' } }
    ],
    pickle: [
      { id: 'pool', label: 'Pools and medals', rules: { s1: 'g11', s2: 'b11', s3: 'b11', point: 'side' } },
      { id: 'dbl', label: 'Double elimination', rules: { structure: 'double', s1: 'b11', s2: 'g15', s3: 'b11', point: 'side' } },
      { id: 'rr', label: 'Round robin', rules: { structure: 'robin', s1: 'g11', s2: 'b11', s3: 'b11', point: 'side' } }
    ]
  };

  const has = (list, id) => list.some(x => x.id === id);
  const sportOf = s => (s === 'pickle' ? 'pickle' : 'padel');
  function presetRules(sport, id) {
    const list = PRESETS[sportOf(sport)];
    return Object.assign({}, BASE, (list.find(p => p.id === id) || list[0]).rules);
  }
  // Fills gaps and replaces anything unknown, so old or damaged data can't break a screen.
  function cleanRules(sport, r) {
    const sp = sportOf(sport), d = presetRules(sp), x = r || {}, out = Object.assign({}, d);
    if (has(STRUCTURES, x.structure)) out.structure = x.structure;
    if ([3, 4, 5, 6].includes(Number(x.size))) out.size = Number(x.size);
    if ([1, 2].includes(Number(x.through))) out.through = Number(x.through);
    if (typeof x.silver === 'boolean') out.silver = x.silver;
    if (typeof x.third === 'boolean') out.third = x.third;
    if (x.rank === 'diff' || x.rank === 'pct') out.rank = x.rank;
    if (has(POINTS[sp], x.point)) out.point = x.point;
    ['s1', 's2', 's3'].forEach(k => { if (has(SCORING[sp], x[k])) out[k] = x[k]; });
    return out;
  }
  function samePreset(sport, rules) {
    const r = JSON.stringify(cleanRules(sport, rules));
    const p = PRESETS[sportOf(sport)].find(q => JSON.stringify(cleanRules(sport, Object.assign({}, BASE, q.rules))) === r);
    return p ? p.id : null;
  }

  function groupSizes(n, size) {
    const g = Math.max(1, size === 3 ? Math.floor(n / 3) : Math.round(n / size));
    const low = Math.floor(n / g), extra = n - low * g;
    return Array.from({ length: g }, (_, i) => low + (i < extra ? 1 : 0));
  }
  const pairs = n => n * (n - 1) / 2;
  const nextPower = n => { let p = 1; while (p < n) p *= 2; return p; };

  // What a competition involves for n teams: matches and time per stage, and the fewest
  // matches any team is sure of.
  function plan(sport, rawRules, n) {
    const sp = sportOf(sport), r = cleanRules(sp, rawRules);
    const padel = sp === 'padel';
    const mins = id => SCORING[sp].find(x => x.id === id).mins;
    let counts, names, least, summary, sizes = null;
    if (!(n >= MIN_TEAMS)) return { ok: false, stages: [], matches: 0, minutes: 0, least: 0, summary: 'Needs at least ' + MIN_TEAMS + ' teams', sizes };
    if (r.structure === 'groups') {
      sizes = groupSizes(n, r.size);
      const q = sizes.length * r.through, left = n - q;
      const last = Math.min(q - 1, 3), silver = r.silver && left > 1 ? left - 1 : 0;
      counts = [sizes.reduce((a, s) => a + pairs(s), 0), q - 1 - last + silver, last + (q >= 4 && r.third ? 1 : 0)];
      names = [padel ? 'Groups' : 'Pools', silver ? 'Early knockouts and silver draw' : 'Early knockouts', q >= 3 ? 'Semi-finals and final' : 'Final'];
      least = Math.min.apply(null, sizes) - 1; // only group matches are certain: an odd silver draw can have byes
      const lo = Math.min.apply(null, sizes), hi = Math.max.apply(null, sizes);
      summary = sizes.length + (sizes.length === 1 ? ' group of ' : ' groups of ') + (lo === hi ? lo : lo + ' or ' + hi);
    } else if (r.structure === 'plate') {
      const p = nextPower(n), first = n > 4 ? n - p / 2 : 0, plate = first > 1 ? first - 1 : 0, last = Math.min(n - 1, 3);
      counts = [first + plate, n - 1 - first - last, last + (n >= 4 && r.third ? 1 : 0)];
      names = [plate ? 'First round and plate' : 'First round', 'Early knockouts', 'Semi-finals and final'];
      // With byes, a team that skips round one and then loses has played once.
      least = n === p && (n > 4 || (n === 4 && r.third)) ? 2 : 1;
      summary = 'Knockout' + (plate ? ' with a plate' : '') + (p > n ? ', ' + (p - n) + (p - n === 1 ? ' team gets a bye' : ' teams get a bye') : '');
    } else if (r.structure === 'double') {
      counts = [n - 1, n - 2, 1];
      names = ['Winners’ bracket', 'Losers’ bracket', 'Final'];
      least = 2; summary = 'Out after two losses';
    } else {
      counts = [pairs(n), 0, 0];
      names = ['Everyone plays everyone', 'Not used', 'Not used'];
      least = n - 1; summary = 'One table of ' + n;
    }
    const stages = counts.map((c, i) => ({ key: 's' + (i + 1), name: names[i], matches: c, mins: mins(r['s' + (i + 1)]) }));
    return {
      ok: true, stages, sizes, least, summary,
      matches: counts.reduce((a, b) => a + b, 0),
      minutes: stages.reduce((a, s) => a + s.matches * s.mins, 0)
    };
  }

  const timeMins = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : NaN; };
  // A first guess at whether everything fits, before the real timetable is built. Courts are
  // never used all the time (rest, waiting for earlier rounds): in trial schedules, needing
  // up to about 60% of court time fitted and over 75% did not.
  function fit(info, comps) {
    const days = (info.days || []).map(d => timeMins(d.end) - timeMins(d.start));
    const open = days.reduce((a, d) => a + (d > 0 ? d : 0), 0);
    const courts = Object.values(info.courts || {});
    const count = { padel: courts.filter(c => c.padel).length, pickle: courts.filter(c => c.pickle).length, all: courts.filter(c => c.padel || c.pickle).length };
    const need = { padel: 0, pickle: 0, all: 0 };
    let matches = 0;
    comps.forEach(c => { const p = plan(c.sport, c.rules, c.n); need[sportOf(c.sport)] += p.minutes; need.all += p.minutes; matches += p.matches; });
    const missing = ['padel', 'pickle'].find(s => need[s] && !count[s]) || null;
    const share = Math.max.apply(null, ['padel', 'pickle', 'all'].map(s => (need[s] ? need[s] / (count[s] * open) : 0)));
    return {
      matches, needHours: need.all / 60, openHours: count.all * open / 60, courts: count.all, share, missing,
      level: !need.all ? 'empty' : missing || !open ? 'missing' : share <= 0.6 ? 'ok' : share <= 0.75 ? 'tight' : 'no'
    };
  }

  // ---- Team lists ----
  const tidy = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const nameKey = s => tidy(s).toLowerCase();
  const surname = s => { const w = tidy(s).split(' '); return w[w.length - 1]; };
  function teamName(t) {
    if (tidy(t.name)) return tidy(t.name);
    return [t.p1, t.p2].filter(x => tidy(x)).map(surname).join(' / ') || 'Unnamed team';
  }
  // Every team's display name. Unnamed teams that share surnames get initials, then full names.
  function teamLabels(teams) {
    const ids = Object.keys(teams || {}), out = {};
    const initial = s => { const w = tidy(s).split(' '); return w.length > 1 ? w[0][0] + '. ' + w[w.length - 1] : w[0]; };
    const count = {}, key = id => nameKey(out[id]);
    const tally = () => { Object.keys(count).forEach(k => delete count[k]); ids.forEach(id => { count[key(id)] = (count[key(id)] || 0) + 1; }); };
    ids.forEach(id => { out[id] = teamName(teams[id]); });
    [initial, tidy].forEach(how => {
      tally();
      const clash = ids.filter(id => count[key(id)] > 1 && !tidy(teams[id].name));
      clash.forEach(id => { out[id] = [teams[id].p1, teams[id].p2].filter(x => tidy(x)).map(how).join(' / ') || out[id]; });
    });
    return out;
  }
  // Splits pasted or CSV text into rows of cells, honouring quotes. The whole text uses one
  // separator: tab (copied from a spreadsheet), semicolon or comma.
  function splitRows(text) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const sep = src.includes('\t') ? '\t' : (src.includes(';') && !src.includes(',')) ? ';' : ',';
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
      else if (ch === '"' && !tidy(cell)) { quoted = true; cell = ''; }
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows.map(r => r.map(tidy)).filter(r => r.some(Boolean));
  }
  const seedFrom = s => { const m = /^#?(\d{1,3})$/.exec(tidy(s)); return m && +m[1] > 0 ? +m[1] : null; };
  // Accepts: team, player, player [, seed] · player, player · player / player · team only.
  function parseTeams(text) {
    const rows = splitRows(text), teams = [], problems = [];
    let map = null;
    if (rows.length && rows[0].some(c => /^(team|team name|name|player ?(1|2|one|two|a|b)|partner|seed)$/i.test(c))) {
      const head = rows.shift(), at = re => head.findIndex(c => re.test(c));
      map = { name: at(/^(team|team name|name)$/i), p1: at(/^player ?(1|one|a)$/i), p2: at(/^(player ?(2|two|b)|partner)$/i), seed: at(/^seed$/i) };
    }
    rows.forEach(cells => {
      let t;
      if (map) {
        const get = i => (i >= 0 && cells[i]) || '';
        t = { name: get(map.name), p1: get(map.p1), p2: get(map.p2), seed: seedFrom(get(map.seed)) };
      } else {
        const c = cells.slice(); let seed = null;
        while (c.length && !c[c.length - 1]) c.pop();
        if (c.length > 1 && seedFrom(c[c.length - 1])) seed = seedFrom(c.pop());
        const split = s => s.split(/\s*(?:\/|&|\+|\s-\s|\sand\s)\s*/i).filter(Boolean);
        if (c.length >= 3) t = { name: c[0], p1: c[1], p2: c[2], seed };
        else if (c.length === 2 && split(c[1]).length === 2) { const p = split(c[1]); t = { name: c[0], p1: p[0], p2: p[1], seed }; }
        else if (c.length === 2) t = { name: '', p1: c[0], p2: c[1], seed };
        else if (split(c[0]).length === 2) { const p = split(c[0]); t = { name: '', p1: p[0], p2: p[1], seed }; }
        else t = { name: c[0], p1: '', p2: '', seed };
        if (c.length > 3) problems.push('“' + cells.join(', ') + '” has extra columns, which were left out.');
      }
      if (!t.name && !t.p1 && !t.p2) return;
      ['name', 'p1', 'p2'].forEach(k => { t[k] = t[k].slice(0, 60); });
      teams.push(t);
    });
    return { teams, problems };
  }
  // Things to put right in one competition's list. block = stops the draw.
  function checkTeams(teams) {
    const out = [], seen = {}, names = {}, seeds = {}, labels = teamLabels(teams);
    teams.forEach((t, i) => {
      const label = labels[i], n = nameKey(label);
      if (!tidy(t.p1) || !tidy(t.p2)) out.push({ text: label + ' is missing a player.' });
      else if (nameKey(t.p1) === nameKey(t.p2)) out.push({ text: label + ' has the same player twice.', block: true });
      if (names[n]) out.push({ text: 'Two teams are called ' + label + '.' });
      names[n] = true;
      const own = nameKey(t.p1) === nameKey(t.p2) ? [t.p1] : [t.p1, t.p2];
      own.filter(p => tidy(p)).forEach(p => {
        const k = nameKey(p);
        if (seen[k]) out.push({ text: tidy(p) + ' is in both ' + seen[k] + ' and ' + label + '.', block: true });
        seen[k] = label;
      });
      if (t.seed) {
        if (seeds[t.seed]) out.push({ text: seeds[t.seed] + ' and ' + label + ' are both seed ' + t.seed + '.', block: true });
        seeds[t.seed] = label;
      }
    });
    return out;
  }
  // Names of other competitions each player is in: { 'liam reid': ['Mixed doubles'] }
  function otherEntries(comps, compId) {
    const out = {};
    Object.keys(comps || {}).filter(id => id !== compId).forEach(id => {
      Object.values(comps[id].teams || {}).forEach(t => [t.p1, t.p2].filter(x => tidy(x)).forEach(p => {
        const k = nameKey(p); out[k] = out[k] || [];
        if (!out[k].includes(comps[id].name)) out[k].push(comps[id].name);
      }));
    });
    return out;
  }

  // ---- The draw ----
  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  // Bracket order that keeps seeds apart: 1 and 2 can only meet in the final, and so on.
  function seedOrder(size) {
    let o = [1];
    while (o.length < size) { const m = o.length * 2 + 1; o = o.reduce((a, s) => a.concat(s, m - s), []); }
    return o;
  }
  const entrants = (teams, rng) => {
    const ids = Object.keys(teams);
    const seeded = ids.filter(id => teams[id].seed).sort((a, b) => teams[a].seed - teams[b].seed);
    return { seeded, rest: shuffle(ids.filter(id => !teams[id].seed).sort(), rng) };
  };
  // What the draw depends on. If this changes later, the draw is out of date.
  function drawKey(sport, rules, teams) {
    const r = cleanRules(sport, rules);
    return [r.structure, r.structure === 'groups' ? r.size : '', Object.keys(teams || {}).sort().join()].join('|');
  }
  // groups: [[teamId, …], …]   slots: [teamId or '' for a bye, …], first v second, third v fourth…
  // ('' rather than null, because the database drops nulls out of lists.)
  function makeDraw(sport, rules, teams, rng) {
    const random = rng || Math.random, r = cleanRules(sport, rules), n = Object.keys(teams || {}).length;
    if (n < MIN_TEAMS) return null;
    const e = entrants(teams, random), key = drawKey(sport, rules, teams);
    if (r.structure === 'groups' || r.structure === 'robin') {
      const sizes = r.structure === 'robin' ? [n] : groupSizes(n, r.size), g = sizes.length;
      const groups = sizes.map(() => []);
      // Seeds go round the groups and back again: 1 2 3 4, then 8 7 6 5.
      e.seeded.forEach((id, i) => {
        const lap = Math.floor(i / g), want = lap % 2 ? g - 1 - (i % g) : i % g;
        const spot = groups[want].length < sizes[want] ? want : groups.findIndex((x, k) => x.length < sizes[k]);
        groups[spot].push(id);
      });
      let k = 0;
      e.rest.forEach(id => { while (groups[k].length >= sizes[k]) k++; groups[k].push(id); });
      return { type: 'groups', groups, key };
    }
    const size = nextPower(n), all = e.seeded.concat(e.rest);
    return { type: 'bracket', slots: seedOrder(size).map(s => all[s - 1] || ''), key };
  }
  function swapInDraw(draw, a, b) {
    const sw = id => (id === a ? b : id === b ? a : id);
    return draw.type === 'groups' ? Object.assign({}, draw, { groups: draw.groups.map(g => g.map(sw)) })
      : Object.assign({}, draw, { slots: draw.slots.map(sw) });
  }

  return {
    MIN_TEAMS, MAX_TEAMS, SCORING, POINTS, STRUCTURES, PRESETS,
    presetRules, cleanRules, samePreset, groupSizes, plan, fit, timeMins,
    teamName, teamLabels, nameKey, parseTeams, checkTeams, otherEntries,
    makeDraw, drawKey, swapInDraw, seedOrder
  };
});
