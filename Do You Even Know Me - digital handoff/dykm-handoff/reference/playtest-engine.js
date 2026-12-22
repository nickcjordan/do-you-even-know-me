// REFERENCE ONLY. Game engine from the earlier digital play-test prototype (a single-page claude.ai artifact,
// built 2026-12-14 to 12-17). Copied from the project file claude/playtest/engine.js (last updated 2026-12-17).
// Its defaults match the final rules EXCEPT where noted in HANDOFF.md (it carries many retired variants:
// bet tokens, Call it, Head to Head versions a/b/c, the "lastRound" tie-break). NLENS here is the old 30;
// newer games stored setup.nlens = 96. Card ids are indexes into the 300-card / Lens lists.
// Design worth keeping: a game = setup + a map of moves; computeState(setup, moves) derives everything
// deterministically (seeded RNG), so every device computes the same state from the same synced moves.

// Game engine. A game is a setup object plus a set of moves (key -> {t, ...}).
// computeState(setup, moves) derives everything; every device computes the same result.
var ENGINE = (function () {
  'use strict';
  var NCARDS = 300, NLENS = 30; // games made before 2026-12-17 used 30 Lens cards; newer ones store setup.nlens

  // ---------- seeded randomness ----------
  function hash(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rng() { return mulberry(hash(Array.prototype.join.call(arguments, '|'))); }
  function shuffle(arr, r) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }
  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }

  // ---------- settings ----------
  var DEFAULTS = {
    h2h: {
      // Head to Head as redesigned 2026-12-15: Judge and Guesser swap each round; Guess, Count, Second guess, Reveal.
      version: 'count', scoring: 'together', rounds: 8, cards: 5, ptsRight: 1, firstPerfect: 6,
      // Together verdicts (rulebook draft 33, 2026-12-15): five bands; bandN is the top score of band N.
      band1: 10, band2: 15, band3: 20, band4: 27,
      name1: 'Do You Even Know Me?', name2: 'Roommates', name3: 'Best Friends', name4: 'Old Married Couple', name5: 'Basically the Same Person',
      lens: true, lensChoice: true, tie: 'extra',
      // only used by the retired token versions (a, b, c), kept so old game logs still load
      turnCards: 'fresh', ptsExact: 1, bonusTopBottom: 1, flip: false
    },
    std: {
      handSize: 6, give3: 2, give4: 2, give5: 1, give6: 1, give7: 1,
      turns3: 3, turns4: 2, turns5: 2, turns6: 1, turns7: 1,
      // round: 'table' (Double Down after cards are face up, the Judge locks in, the table guesses the order,
      // +tableBonus for each of your cards the table placed exactly; no bet token) or 'bet' (the older bet-token round)
      round: 'table', tableBonus: 1,
      betMode: 'bonus', betPerCard: 1, betPts: 2, middle: 'either', twoCardBet: 'both',
      callIt: false, callRight: 2, callWrong: 2, callWrongTo: 'giver', // Call it cut by the user 2026-12-16; kept as an option
      doubleDown: true, ddPer: 'game', ddMult: 2, ddApplies: 'higher', ddWhen: 'always', mulligan: true, mulliganDraw: 6,
      flip: true, lens: true, lensChoice: true, tieBreak: 'round', botTurns: true, botCallChance: 0.3
    }
  };
  function withDefaults(mode, s) {
    var d = DEFAULTS[mode], o = {};
    for (var k in d) o[k] = (s && s[k] !== undefined) ? s[k] : d[k];
    return o;
  }

  // ---------- scoring ----------
  // tokens: array, tokens[i] = number (1..N) placed beside card i. (retired token versions only)
  function scoreH2H(guess, actual, S) {
    var n = actual.length, exact = 0;
    for (var i = 0; i < n; i++) if (guess[i] === actual[i]) exact++;
    var top = actual.indexOf(n), bot = actual.indexOf(1);
    var both = guess[top] === n && guess[bot] === 1;
    return { exact: exact, both: both, pts: exact * S.ptsExact + (both ? S.bonusTopBottom : 0) };
  }
  // How many cards sit in the same spot in two orders (arrays of card ids, lowest first).
  function rightSpots(a, b) { var c = 0; for (var i = 0; i < a.length; i++) if (a[i] === b[i]) c++; return c; }
  // Bands from the settings: cut-offs must rise; any that do not are skipped (old games saved only two).
  function bandList(S) {
    var out = [], lo = 0, i = 1;
    for (; i <= 4; i++) {
      var cut = S['band' + i];
      if (typeof cut !== 'number' || cut < lo) break;
      out.push({ lo: lo, hi: cut, name: S['name' + i] }); lo = cut + 1;
    }
    out.push({ lo: lo, hi: null, name: S['name' + i] });
    return out;
  }
  function bandIndex(total, S) { var b = bandList(S); for (var i = 0; i < b.length - 1; i++) if (total <= b[i].hi) return i; return b.length - 1; }
  function verdict(total, S) { return bandList(S)[bandIndex(total, S)].name; }
  // Is position pos (1..M) in the half named by bet ('H'|'L')? (retired bet round only)
  function inHalf(pos, M, bet, S) {
    if (M % 2 === 1) {
      var mid = (M + 1) / 2;
      if (pos === mid) return S.middle === 'either' ? true : S.middle === 'high' ? bet === 'H' : S.middle === 'low' ? bet === 'L' : false;
      return bet === 'H' ? pos > mid : pos < mid;
    }
    return bet === 'H' ? pos > M / 2 : pos <= M / 2;
  }
  // One Standard round. r: {M, order (cards lowest->highest), guess (table's order) , giverOf {card: seat}, givers [seats],
  // bets {seat: {bet, dd}}, call {card, giver}|null, ranker, k}
  function scoreStd(r, S, nSeats) {
    var pts = range(nSeats).map(function () { return 0; });
    var det = {};
    var posOf = {};
    r.order.forEach(function (c, i) { posOf[c] = i + 1; });
    r.givers.forEach(function (g) {
      var cards = r.order.filter(function (c) { return r.giverOf[c] === g; });
      var pos = cards.map(function (c) { return posOf[c]; });
      var place = pos.reduce(function (a, b) { return a + b; }, 0);
      var b = r.bets[g] || {};
      var dd = 0;
      var wins = pos.filter(function (p) { return b.bet && inHalf(p, r.M, b.bet, S); }).length;
      var perCard = S.betMode === 'perCard';
      if (b.dd && (S.ddWhen !== 'betWins' || !b.bet || (!perCard && (pos.length === 1 || S.twoCardBet === 'both') ? wins === pos.length : wins > 0))) {
        var base = S.ddApplies === 'both' ? place : Math.max.apply(null, pos);
        dd = (S.ddMult - 1) * base;
      }
      var bet = 0;
      if (b.bet && perCard) bet = S.betPerCard * wins;
      else if (b.bet) {
        if (pos.length === 1 || S.twoCardBet === 'both') bet = wins === pos.length ? S.betPts : 0;
        else if (S.twoCardBet === 'any') bet = wins > 0 ? S.betPts : 0;
        else bet = S.betPts * wins / pos.length; // 'split'
      }
      // table's guess (round 'table'): each of your cards the table put in exactly the right spot scores the bonus
      var tbCards = r.guess ? cards.filter(function (c) { return r.guess.indexOf(c) === r.order.indexOf(c); }) : [];
      var tb = tbCards.length * (S.tableBonus || 0);
      pts[g] += place + dd + bet + tb;
      det[g] = { cards: cards, pos: pos, place: place, dd: dd, bet: bet, betWon: bet > 0, betSide: b.bet, usedDD: !!b.dd, tb: tb, tbCards: tbCards };
    });
    var call = null;
    if (r.call && r.call.card != null) {
      var actual = r.giverOf[r.call.card];
      var right = actual === r.call.giver;
      if (right) pts[r.ranker] += S.callRight;
      else if (S.callWrongTo === 'giver') pts[actual] += S.callWrong;
      else if (S.callWrongTo === 'both') { pts[actual] += S.callWrong; if (r.call.giver !== actual && r.call.giver !== r.ranker) pts[r.call.giver] += S.callWrong; }
      call = { card: r.call.card, named: r.call.giver, actual: actual, right: right };
    }
    return { pts: pts, det: det, call: call };
  }

  // ---------- Head to Head ----------
  // (The retired token versions 'a', 'b', 'c' are omitted from this copy; only the current 'count' version remains.)
  function h2hState(setup, moves) {
    var S = withDefaults('h2h', setup.settings), N = S.cards, seed = setup.seed, NL = setup.nlens || NLENS;
    if (!setup.settings || setup.settings.lensChoice === undefined) S.lensChoice = false; // older games drew one Lens
    var deck = shuffle(range(NCARDS), rng(seed, 'deck'));
    var lensOrder = shuffle(range(NL), rng(seed, 'lens'));
    var st = { mode: 'h2h', S: S, players: setup.players, rounds: [], totals: [0, 0], done: false, started: !!moves.start };
    var maxRounds = S.rounds + (S.scoring === 'versus' && S.tie === 'extra' ? 6 : 0);
    var prevEnd = moves.start ? moves.start.t : setup.created;
    function deal(off) { var o = []; for (var i = 0; i < N; i++) o.push(deck[(off + i) % NCARDS]); return o; }
    for (var n = 0; n < maxRounds; n++) {
      if (n >= S.rounds) {
        // extra rounds only if tied after the planned rounds; they come in pairs so both guess once more
        var secondOfPair = (n - S.rounds) % 2 === 1;
        if (!secondOfPair && !(S.scoring === 'versus' && S.tie === 'extra' && st.totals[0] === st.totals[1])) break;
      }
      var p = 'r' + n + '-';
      var R = {
        n: n, extra: n >= S.rounds, start: prevEnd, flip: 'love',
        lens: S.lens ? lensOrder[n % NL] : null,
        cards: deal(n * N),
        rank: [null, null], guess: [null, null], res: [null, null], pts: [0, 0], revealed: 0, times: {}
      };
      st.rounds.push(R);
      R.judge = (setup.first + n) % 2; R.guesser = 1 - R.judge;
      if (S.lens && S.lensChoice) {
        // the Judge draws two Lens cards and picks one
        R.lensOpts = [lensOrder[(2 * n) % NL], lensOrder[(2 * n + 1) % NL]];
        var lm = moves[p + 'lens'];
        if (!lm) { R.lens = null; R.phase = 'lens'; break; }
        R.lens = lm.lens;
      }
      R.jr = moves[p + 'judge']; R.g1 = moves[p + 'g1'];
      if (!R.jr || !R.g1) { R.phase = 'guess'; break; }
      R.count1 = rightSpots(R.g1.order, R.jr.order);
      if (R.count1 === N) { R.final = R.g1.order; R.count2 = N; R.perfect = true; }
      else {
        R.g2 = moves[p + 'g2'];
        if (!R.g2) { R.phase = 'second'; break; }
        R.final = R.g2.order; R.count2 = rightSpots(R.g2.order, R.jr.order);
      }
      var gp = R.perfect ? S.firstPerfect : R.count2 * S.ptsRight;
      R.res[R.guesser] = { pts: gp, count1: R.count1, count2: R.count2, perfect: !!R.perfect };
      R.res[R.judge] = { pts: 0 };
      R.pts = [R.res[0].pts, R.res[1].pts];
      st.totals = [st.totals[0] + R.pts[0], st.totals[1] + R.pts[1]];
      var nx = moves[p + 'next'];
      if (!nx) { R.phase = 'talk'; break; }
      R.phase = 'done'; R.end = nx.t; prevEnd = nx.t;
    }
    var last = st.rounds[st.rounds.length - 1];
    if (last && last.phase === 'done') st.done = true;
    st.cur = last;
    st.together = st.totals[0] + st.totals[1];
    st.verdict = verdict(st.together, S);
    st.maxTotal = S.firstPerfect * S.rounds;
    return st;
  }

  // ---------- Standard ----------
  function stdConfig(S, nSeats, players, first) {
    var k = S['give' + nSeats], turns = S['turns' + nSeats];
    var seq = [];
    for (var t = 0; t < turns; t++) for (var i = 0; i < nSeats; i++) {
      var r = (first + i) % nSeats;
      if (players[r].bot && !S.botTurns) continue;
      seq.push(r);
    }
    return { k: k, turns: turns, rankers: seq };
  }
  // (The retired bet-token round and Call it branch are omitted from this copy; only round 'table' remains.)
  function stdState(setup, moves) {
    var S = withDefaults('std', setup.settings), seed = setup.seed, P = setup.players, NS = P.length, NL = setup.nlens || NLENS;
    var cfg = stdConfig(S, NS, P, setup.first);
    var deck = shuffle(range(NCARDS), rng(seed, 'deck'));
    var piles = range(NS).map(function (s) { return deck.filter(function (_, i) { return i % NS === s; }); });
    var ptr = range(NS).map(function () { return 0; });
    function draw(s) { var c = piles[s][ptr[s] % piles[s].length]; ptr[s]++; return c; }
    var hands = range(NS).map(function (s) { var h = []; for (var i = 0; i < S.handSize; i++) h.push(draw(s)); return h; });
    var lensOrder = shuffle(range(NL), rng(seed, 'lens'));
    var used = range(NS).map(function () { return { dd: false, mull: false }; });
    var st = { mode: 'std', S: S, players: P, k: cfg.k, nRounds: cfg.rankers.length, rounds: [], totals: range(NS).map(function () { return 0; }), done: false, started: !!moves.start };
    var prevEnd = moves.start ? moves.start.t : setup.created;
    function givingLeft(s, from) { var c = 0; for (var i = from; i < cfg.rankers.length; i++) if (cfg.rankers[i] !== s) c++; return c; }

    for (var n = 0; n < cfg.rankers.length; n++) {
      var p = 'r' + n + '-', ranker = cfg.rankers[n];
      var givers = []; for (var i = 1; i < NS; i++) givers.push((ranker + i) % NS);
      var R = {
        n: n, start: prevEnd, ranker: ranker, givers: givers,
        flip: !S.flip || rng(seed, 'flip', n)() < 0.5 ? 'love' : 'loathe',
        lens: S.lens ? lensOrder[n % NL] : null,
        hands: {}, picks: {}, mull: {}, bets: {}, times: {}, revealed: 0
      };
      st.rounds.push(R);
      if (S.lens && S.lensChoice) {
        // the Judge draws two Lens cards and picks one, before anyone picks
        R.lensOpts = [lensOrder[(2 * n) % NL], lensOrder[(2 * n + 1) % NL]];
        var lm = moves[p + 'lens'];
        if (P[ranker].bot) lm = { lens: R.lensOpts[rng(seed, 'botlens', n)() < 0.5 ? 0 : 1], bot: true };
        if (!lm) { R.lens = null; R.phase = 'lenspick'; break; }
        R.lens = lm.lens;
      }
      // Mulligans and picks
      var allPicked = true;
      givers.forEach(function (g) {
        var bot = P[g].bot, mm = moves[p + 'mull-' + g];
        var doMull = S.mulligan && !used[g].mull && (bot ? rng(seed, 'botmull', n, g)() < 0.08 : !!mm);
        if (doMull) {
          used[g].mull = true; R.mull[g] = mm || { t: null, bot: true };
          hands[g] = []; for (var i2 = 0; i2 < S.mulliganDraw; i2++) hands[g].push(draw(g));
        }
        R.hands[g] = hands[g].slice();
        var pk = moves[p + 'pick-' + g];
        if (bot) pk = { cards: shuffle(hands[g], rng(seed, 'botpick', n, g)).slice(0, cfg.k), bot: true };
        if (pk) R.picks[g] = pk; else allPicked = false;
      });
      R.handRanker = hands[ranker].slice();
      if (!allPicked) { R.phase = 'pick'; break; }
      var row = [], giverOf = {};
      givers.forEach(function (g) { R.picks[g].cards.forEach(function (c) { row.push(c); giverOf[c] = g; }); });
      R.row = shuffle(row.sort(function (a, b) { return a - b; }), rng(seed, 'row', n));
      R.giverOf = giverOf; R.M = R.row.length;
      // Double Down: any time after the cards are face up and before the Reveal (move r{n}-dd-{seat}); once per game.
      givers.forEach(function (g) {
        var want = P[g].bot ? rng(seed, 'botdd', n, g)() < 1 / Math.max(1, givingLeft(g, n)) : !!(moves[p + 'dd-' + g] || R.picks[g].dd);
        var dd = want && S.doubleDown && !used[g].dd; if (dd) used[g].dd = true; R.bets[g] = { dd: dd };
      });
      // The Judge locks in their order before anyone talks
      var lk = moves[p + 'rank'];
      if (P[ranker].bot) lk = { order: shuffle(R.row, rng(seed, 'botrank', n)), bot: true };
      if (!lk) { R.phase = 'lock'; break; }
      R.rank = lk;
      // The table's guess: entered by the first human giver to the Judge's left (the table settles it out loud)
      R.scribe = null; for (var si = 0; si < givers.length; si++) if (!P[givers[si]].bot) { R.scribe = givers[si]; break; }
      var gu = moves[p + 'guess'];
      if (R.scribe == null) gu = { order: shuffle(R.row, rng(seed, 'botguess', n)), bot: true };
      if (!gu) { R.phase = 'tguess'; break; }
      R.guess = gu;
      R.score = scoreStd({ M: R.M, order: lk.order, guess: gu.order, giverOf: giverOf, givers: givers, bets: R.bets, call: null, ranker: ranker }, S, NS);
      while (R.revealed < R.M && moves[p + 'rv-' + R.revealed]) R.revealed++;
      if (R.revealed < R.M) { R.phase = 'reveal'; break; }
      R.pts = R.score.pts;
      st.totals = st.totals.map(function (t, i3) { return t + R.pts[i3]; });
      // Reset: givers draw back up
      givers.forEach(function (g2) {
        var pc = R.picks[g2].cards;
        hands[g2] = hands[g2].filter(function (c) { return pc.indexOf(c) < 0; });
        while (hands[g2].length < S.handSize) hands[g2].push(draw(g2));
      });
      var nx = moves[p + 'next'];
      if (!nx) { R.phase = 'talk'; break; }
      R.phase = 'done'; R.end = nx.t; prevEnd = nx.t;
    }
    var last = st.rounds[st.rounds.length - 1];
    var mainDone = !!last && last.phase === 'done' && st.rounds.length === cfg.rankers.length;
    var mx = Math.max.apply(null, st.totals);
    st.winners = range(NS).filter(function (s) { return st.totals[s] === mx; });
    st.tied = st.winners.slice();
    st.k0 = cfg.k;
    // Tiebreak round: the next player in turn who isn't tied is the Judge; each tied player plays one card;
    // the Judge locks in an order of just those cards; the highest card wins. No table's guess, no tokens.
    if (mainDone && S.tieBreak === 'round' && st.tied.length > 1 && st.tied.length < NS) {
      var tbJ = null;
      for (var o = 1; o <= NS; o++) {
        var cand = (last.ranker + o) % NS;
        if (st.tied.indexOf(cand) < 0 && (S.botTurns || !P[cand].bot)) { tbJ = cand; break; }
      }
      if (tbJ != null) last = tiebreak(cfg.rankers.length, tbJ);
    }
    function tiebreak(n, ranker) {
      var p = 'r' + n + '-', givers = [];
      for (var i = 1; i < NS; i++) { var g0 = (ranker + i) % NS; if (st.tied.indexOf(g0) >= 0) givers.push(g0); }
      var R = { n: n, tb: true, start: prevEnd, ranker: ranker, givers: givers,
        flip: !S.flip || rng(seed, 'flip', n)() < 0.5 ? 'love' : 'loathe',
        lens: S.lens ? lensOrder[n % NL] : null,
        hands: {}, picks: {}, mull: {}, bets: {}, times: {}, revealed: 0, pts: range(NS).map(function () { return 0; }) };
      st.rounds.push(R); st.k = 1;
      if (S.lens && S.lensChoice) {
        R.lensOpts = [lensOrder[(2 * n) % NL], lensOrder[(2 * n + 1) % NL]];
        var lm = moves[p + 'lens'];
        if (P[ranker].bot) lm = { lens: R.lensOpts[rng(seed, 'botlens', n)() < 0.5 ? 0 : 1], bot: true };
        if (!lm) { R.lens = null; R.phase = 'lenspick'; return R; }
        R.lens = lm.lens;
      }
      var allPicked = true;
      givers.forEach(function (g) {
        R.hands[g] = hands[g].slice();
        var pk = moves[p + 'pick-' + g];
        if (P[g].bot) pk = { cards: shuffle(hands[g], rng(seed, 'botpick', n, g)).slice(0, 1), bot: true };
        if (pk) R.picks[g] = { cards: pk.cards.slice(0, 1), t: pk.t, bot: pk.bot }; else allPicked = false;
      });
      R.handRanker = hands[ranker].slice();
      if (!allPicked) { R.phase = 'pick'; return R; }
      var row = [], giverOf = {};
      givers.forEach(function (g) { row.push(R.picks[g].cards[0]); giverOf[R.picks[g].cards[0]] = g; });
      R.row = shuffle(row.sort(function (a, b) { return a - b; }), rng(seed, 'row', n));
      R.giverOf = giverOf; R.M = R.row.length;
      var lk = moves[p + 'rank'];
      if (P[ranker].bot) lk = { order: shuffle(R.row, rng(seed, 'botrank', n)), bot: true };
      if (!lk) { R.phase = 'lock'; return R; }
      R.rank = lk; R.guess = null;
      R.score = scoreStd({ M: R.M, order: lk.order, guess: null, giverOf: giverOf, givers: givers, bets: {}, call: null, ranker: ranker }, S, NS);
      while (R.revealed < R.M && moves[p + 'rv-' + R.revealed]) R.revealed++;
      if (R.revealed < R.M) { R.phase = 'reveal'; return R; }
      var top = lk.order[R.M - 1];
      st.tieBroken = { round: n, tb: true, winner: giverOf[top], places: givers.map(function (g) { return [g, R.score.det[g].pos[0]]; }) };
      var nx = moves[p + 'next'];
      if (!nx) { R.phase = 'talk'; return R; }
      R.phase = 'done'; R.end = nx.t; return R;
    }
    if (last && last.phase === 'done' && (!last.tb || st.tieBroken) && (last.tb || mainDone)) st.done = true;
    if (st.done && st.tieBroken && st.tieBroken.tb) st.winners = [st.tieBroken.winner];
    st.cur = last;
    st.hands = hands; st.used = used;
    return st;
  }

  function computeState(setup, moves) {
    return setup.mode === 'h2h' ? h2hState(setup, moves) : stdState(setup, moves);
  }

  return {
    hash: hash, rng: rng, shuffle: shuffle, range: range, DEFAULTS: DEFAULTS, withDefaults: withDefaults,
    rightSpots: rightSpots, bandList: bandList, bandIndex: bandIndex, scoreStd: scoreStd, verdict: verdict, stdConfig: stdConfig,
    computeState: computeState
  };
})();
if (typeof module !== 'undefined') module.exports = ENGINE;
