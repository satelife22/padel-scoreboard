/*
 * Extra ways to score a match: golden point, Star Point, short sets, a 10-point deciding
 * tiebreak, one set to 9, timed matches and pickleball. Pure functions, like
 * padel-engine.js, and the match state has the same shape so the same screens show it.
 *
 * A match only has `state.format` ({sport, scoring, point}) when it uses one of these.
 * Without it every call is handed straight to padel-engine.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./padel-engine.js'));
  else root.MatchFormats = factory(root.PadelEngine);
})(typeof self !== 'undefined' ? self : this, function (Standard) {
  'use strict';

  // mins = time on court including changeover. Padel sets are based on this club's own
  // matches; the pickleball figures are estimates.
  const SCORING = {
    padel: [
      { id: 'set1', label: 'One full set', mins: 40, sets: 1, target: 6, tbAt: 6 },
      { id: 'short2', label: 'Two short sets, then a 10-point tiebreak', mins: 55, sets: 2, target: 4, tbAt: 4, decider: 10 },
      { id: 'pro9', label: 'One set to 9 games', mins: 50, sets: 1, target: 9, tbAt: 8 },
      { id: 'bo3tb', label: 'Best of 3, with a 10-point tiebreak as the third set', mins: 75, sets: 2, target: 6, tbAt: 6, decider: 10 },
      { id: 'bo3', label: 'Best of 3 full sets', mins: 90, sets: 2, target: 6, tbAt: 6 },
      { id: 'timed', label: '20 minutes, most games wins', mins: 25, sets: 1, clock: 20 }
    ],
    pickle: [
      { id: 'g11', label: 'One game to 11', mins: 20, sets: 1, target: 11 },
      { id: 'g15', label: 'One game to 15', mins: 25, sets: 1, target: 15 },
      { id: 'g21', label: 'One game to 21', mins: 35, sets: 1, target: 21 },
      { id: 'b11', label: 'Best of 3 games to 11', mins: 50, sets: 2, target: 11 },
      { id: 'b15', label: 'Best of 3 games to 15', mins: 65, sets: 2, target: 15 }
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

  const SEQ = [0, 15, 30, 40];
  const other = t => (t === 'a' ? 'b' : 'a');
  const isPickle = s => !!(s && s.format && s.format.sport === 'pickle');
  const config = f => SCORING[f.sport].find(x => x.id === f.scoring);

  // Anything unknown falls back to the sport's first choice.
  function clean(f) {
    const sport = f && f.sport === 'pickle' ? 'pickle' : 'padel';
    const pick = (list, id) => (list.find(x => x.id === id) || list[0]).id;
    return { sport, scoring: pick(SCORING[sport], f && f.scoring), point: pick(POINTS[sport], f && f.point) };
  }
  // What padel-engine.js already does, so these matches never need this file.
  const isStandard = f => f.sport === 'padel' && f.point === 'adv' && (f.scoring === 'set1' || f.scoring === 'bo3');
  // The format of any match, including ordinary ones that don't store it.
  const formatOf = s => (s.format ? clean(s.format) : { sport: 'padel', scoring: s.setsToWin === 1 ? 'set1' : 'bo3', point: 'adv' });
  function label(s) {
    const f = formatOf(s);
    if (!s.format) return 'Best of ' + (s.setsToWin === 1 ? '1' : '3');
    const point = f.point === 'adv' || f.point === 'side' ? '' : f.point === 'rally' ? ', rally scoring' : ', ' + POINTS.padel.find(x => x.id === f.point).label.toLowerCase();
    return config(f).label + point;
  }

  /*
   * Set a match up for a format, before its first point. Uses the serve order already on
   * the state: the first two entries are each team's first server. For pickleball without
   * names, `firstTeam` says who serves.
   */
  function begin(state, format, firstTeam) {
    const f = clean(format);
    state.setsToWin = config(f).sets;
    ['format', 'deuces', 'serveTeam', 'serveNo', 'startTeam', 'starters', 'rightSide'].forEach(k => delete state[k]);
    if (isStandard(f)) return state;
    state.format = f;
    if (f.sport === 'pickle') {
      const first = state.serveOrder[0], second = state.serveOrder[1];
      state.startTeam = state.servingActive || !firstTeam ? first.t : firstTeam;
      state.starters = { [first.t]: first.p, [second.t]: second.p };
      startPickleGame(state);
    } else if (f.point === 'star') state.deuces = 0;
    return state;
  }

  const newInfo = () => ({ gameWon: null, setWon: null, matchWon: null, tiebreakStarted: false, changeEnds: false, serverChangedMidTiebreak: false, sideOut: false, secondServer: false });

  function closeSet(state, team, score, info) {
    info.setWon = team;
    state.setHistory.push({ a: score.a, b: score.b, mins: Math.max(0, Math.round((Date.now() - state.setStartTime) / 60000)) });
    state.setStartTime = Date.now();
    state.sets[team]++;
    state.games = { a: 0, b: 0 };
    state.pts = { a: 0, b: 0 };
    state.gamesInSet = 0;
    state.tbPointsPlayed = 0;
    state.tiebreak = false;
    if (state.sets[team] >= state.setsToWin) { state.matchOver = true; state.winner = team; info.matchWon = team; }
  }

  // ---- Padel ----
  const tiebreakTarget = (state, c) => (isDecider(state, c) ? c.decider : 7);
  const isDecider = (state, c) => !!c.decider && state.sets.a === c.sets - 1 && state.sets.b === c.sets - 1;
  function startTiebreak(state, info) {
    state.tiebreak = true;
    state.tbPointsPlayed = 0;
    state.tbStartServerIndex = state.serverIndex;
    info.tiebreakStarted = true;
  }
  function winPadelSet(state, team, score, info, c) {
    closeSet(state, team, score, info);
    if (!state.matchOver && isDecider(state, c)) startTiebreak(state, info);
  }
  function winPadelGame(state, team, info, c, timeUp) {
    state.gamesInSet++;
    if (state.gamesInSet % 2 === 1) info.changeEnds = true;
    if (state.servingActive) state.serverIndex = (state.serverIndex + 1) % 4;
    info.gameWon = team;
    state.games[team]++;
    state.pts = { a: 0, b: 0 };
    if (state.format.point === 'star') state.deuces = 0;
    const g = state.games, o = other(team);
    if (c.clock) {
      // Time's up: the first finished game that leaves someone ahead ends the match.
      if (timeUp && g.a !== g.b) closeSet(state, g.a > g.b ? 'a' : 'b', g, info);
    } else if (g[team] === c.tbAt && g[o] === c.tbAt) startTiebreak(state, info);
    else if (g[team] >= c.target && g[team] - g[o] >= 2) winPadelSet(state, team, g, info, c);
  }
  function stepPadel(state, team, info, timeUp) {
    const c = config(state.format), o = other(team);
    if (state.tiebreak) {
      const before = state.serverIndex;
      state.pts[team]++;
      state.tbPointsPlayed++;
      if (state.servingActive) state.serverIndex = (state.tbStartServerIndex + Math.ceil(state.tbPointsPlayed / 2)) % 4;
      if (state.pts[team] >= tiebreakTarget(state, c) && state.pts[team] - state.pts[o] >= 2) {
        // A deciding tiebreak is the whole set, so its points are the score.
        const whole = isDecider(state, c);
        state.gamesInSet++;
        if (state.gamesInSet % 2 === 1) info.changeEnds = true;
        if (!whole) { state.games[team]++; info.gameWon = team; }
        if (state.servingActive) state.serverIndex = (state.tbStartServerIndex + 1) % 4;
        winPadelSet(state, team, whole ? state.pts : state.games, info, c);
      } else {
        if ((state.pts.a + state.pts.b) % 6 === 0) info.changeEnds = true;
        info.serverChangedMidTiebreak = state.servingActive && before !== state.serverIndex;
      }
      return;
    }
    const p = state.pts[team];
    if (p === 'AD' || (p === 40 && state.pts[o] !== 40 && state.pts[o] !== 'AD') || isDecidingPoint(state)) winPadelGame(state, team, info, c, timeUp);
    else if (p === 40 && state.pts[o] === 'AD') { state.pts[o] = 40; if (state.format.point === 'star') state.deuces++; }
    else if (p === 40) state.pts[team] = 'AD';
    else {
      state.pts[team] = SEQ[SEQ.indexOf(p) + 1];
      if (state.format.point === 'star' && state.pts.a === 40 && state.pts.b === 40) state.deuces = 1;
    }
  }
  // Is the next point a golden point or Star Point?
  function isDecidingPoint(state) {
    if (!state.format || isPickle(state) || state.tiebreak || state.pts.a !== 40 || state.pts.b !== 40) return false;
    return state.format.point === 'golden' || (state.format.point === 'star' && state.deuces >= 3);
  }

  // ---- Pickleball doubles ----
  // `pts` is the score in the game being played and `setHistory` holds finished games.
  // rightSide = which player of each team stands on the right. They swap when they score on
  // their own serve, and whoever is on the right serves first when the serve comes across.
  function startPickleGame(state) {
    state.rightSide = { a: state.starters.a, b: state.starters.b };
    state.serveTeam = state.startTeam;
    state.serveNo = state.format.point === 'side' ? 2 : 1; // the first team only gets one server
    setServer(state, state.rightSide[state.serveTeam]);
  }
  function setServer(state, p) {
    const i = state.serveOrder.findIndex(s => s.t === state.serveTeam && s.p === p);
    if (i >= 0) state.serverIndex = i;
  }
  function stepPickle(state, team, info) {
    const c = config(state.format), o = other(team), rally = state.format.point === 'rally';
    const scored = rally || team === state.serveTeam;
    if (scored) state.pts[team]++;
    if (team === state.serveTeam) state.rightSide[team] = 1 - state.rightSide[team];
    else if (!rally && state.serveNo === 1) {
      state.serveNo = 2; info.secondServer = true;
      setServer(state, 1 - state.serveOrder[state.serverIndex].p);
    } else {
      state.serveTeam = team; state.serveNo = 1; info.sideOut = true;
      // With rally scoring an odd score is served from the left.
      const right = state.rightSide[team];
      setServer(state, rally && state.pts[team] % 2 ? 1 - right : right);
    }
    if (!scored) return;
    if (state.pts[team] >= c.target && state.pts[team] - state.pts[o] >= 2) {
      closeSet(state, team, state.pts, info);
      if (state.matchOver) return;
      info.changeEnds = true;
      state.startTeam = other(state.startTeam);
      startPickleGame(state);
      return;
    }
    // Halfway through the last possible game the teams swap ends.
    const half = Math.ceil(c.target / 2), last = state.sets.a + state.sets.b === 2 * c.sets - 2;
    if (last && state.pts[team] === half && state.pts[o] < half) info.changeEnds = true;
  }

  // ---- What the app calls ----
  // opts.timeUp: the clock has run out (timed matches).
  function applyPointWithInfo(state, team, opts) {
    if (!state.format) return Standard.applyPointWithInfo(state, team);
    const s = JSON.parse(JSON.stringify(state)), info = newInfo();
    if (!s.matchOver) { if (isPickle(s)) stepPickle(s, team, info); else stepPadel(s, team, info, !!(opts && opts.timeUp)); }
    return { state: s, info };
  }
  function pointSignificance(state, team, opts) {
    if (!state.format) return Standard.pointSignificance(state, team);
    if (state.matchOver) return null;
    const next = applyPointWithInfo(state, team, opts).info;
    return next.matchWon ? 'Match point' : next.setWon ? (isPickle(state) ? 'Game point' : 'Set point') : null;
  }
  // Corrects a score by taking one point or one game off a team. Returns null if there's
  // nothing to take, otherwise { state, changeEnds } (the teams are back at their old ends).
  // It can't reopen a finished set: that's what Undo is for.
  function takeBack(state, team, what) {
    const s = JSON.parse(JSON.stringify(state)), o = other(team), star = s.format && s.format.point === 'star';
    if (s.matchOver) return null;
    if (what === 'games') {
      if (pointsAreTheSet(s) || !(s.games[team] > 0)) return null;
      const changeEnds = s.gamesInSet % 2 === 1;
      if (s.tiebreak) { s.tiebreak = false; s.tbPointsPlayed = 0; s.pts = { a: 0, b: 0 }; if (s.servingActive) s.serverIndex = s.tbStartServerIndex; }
      s.games[team]--;
      s.gamesInSet = Math.max(0, s.gamesInSet - 1);
      if (s.servingActive) s.serverIndex = (s.serverIndex + 3) % 4;
      return { state: s, changeEnds };
    }
    const p = s.pts[team];
    if (!p) return null;
    if (isPickle(s)) {
      s.pts[team]--;
      if (s.format.point === 'side') s.rightSide[team] = 1 - s.rightSide[team]; // they'd swapped sides on scoring
      return { state: s, changeEnds: false };
    }
    if (s.tiebreak) {
      const changeEnds = (s.pts.a + s.pts.b) % 6 === 0;
      s.pts[team]--;
      s.tbPointsPlayed = Math.max(0, s.tbPointsPlayed - 1);
      if (s.servingActive) s.serverIndex = (s.tbStartServerIndex + Math.ceil(s.tbPointsPlayed / 2)) % 4;
      return { state: s, changeEnds };
    }
    if (p === 'AD') s.pts[team] = 40;
    else {
      s.pts[team] = SEQ[SEQ.indexOf(p) - 1];
      if (s.pts[o] === 'AD') s.pts[o] = 40; // no advantage without deuce
      if (star) s.deuces = 0;
    }
    return { state: s, changeEnds: false };
  }

  // True when the running points are the set score: pickleball and a deciding tiebreak.
  const pointsAreTheSet = s => !!s.format && (isPickle(s) || (!!s.tiebreak && isDecider(s, config(s.format))));
  const liveSet = s => (pointsAreTheSet(s) ? s.pts : s.games) || { a: 0, b: 0 };
  const clockMins = s => (s.format && config(s.format).clock) || 0;
  const timeUp = (s, playedMs) => !!clockMins(s) && playedMs >= clockMins(s) * 60000;
  // Time ran out between games with someone ahead: nothing is left to play.
  const canFinishOnTime = (s, playedMs) => timeUp(s, playedMs) && !s.matchOver && s.pts.a === 0 && s.pts.b === 0 && s.games.a !== s.games.b;

  // End a match where it stands, keeping the unfinished set. Level means no winner.
  function finish(state) {
    const s = JSON.parse(JSON.stringify(state)), live = Object.assign({}, liveSet(s)), rank = v => (v === 'AD' ? 41 : v);
    const ahead = x => (x.a === x.b ? null : rank(x.a) > rank(x.b) ? 'a' : 'b');
    const winner = ahead(s.sets) || ahead(live) || (clockMins(s) ? null : ahead(s.pts));
    if (live.a || live.b) {
      s.setHistory.push({ a: live.a, b: live.b, mins: 0 });
      if (s.setsToWin === 1 && winner) s.sets[winner]++;
    }
    s.games = { a: 0, b: 0 }; s.pts = { a: 0, b: 0 }; s.tiebreak = false;
    s.matchOver = true; s.winner = winner;
    return s;
  }

  // The short line at the top of the scoreboard, or '' when there's nothing to say.
  function statusLine(s, playedMs) {
    if (!s.format || s.matchOver) return '';
    const name = t => (s.names && s.names[t]) || 'Team ' + t.toUpperCase();
    if (isPickle(s)) return name(s.serveTeam) + ' serving' + (s.format.point === 'side' ? ', server ' + s.serveNo : '');
    if (timeUp(s, playedMs)) return canFinishOnTime(s, playedMs) ? 'Tap TIME to finish' : s.games.a === s.games.b ? 'Level: next game wins' : 'Last game';
    if (isDecidingPoint(s)) return s.format.point === 'star' ? 'Star Point' : 'Golden point';
    if (pointsAreTheSet(s)) return 'Tiebreak to ' + config(s.format).decider;
    return '';
  }

  return {
    SCORING, POINTS, clean, isStandard, formatOf, label, begin, applyPointWithInfo, pointSignificance, takeBack,
    isPickle, isDecidingPoint, pointsAreTheSet, liveSet, clockMins, timeUp, canFinishOnTime, finish, statusLine
  };
});
