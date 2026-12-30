import { describe, expect, it } from 'vitest';
import { viewFor } from './index.js';
import type { CardId, Game, GameView, H2HPlay, PlayerId, SeatIndex, StandardPlay } from './index.js';
import { seatOf } from './standard.js';
import { Table, deepFreeze, playOut } from './test-helpers.js';
import { rightSpots } from './util.js';

const nobody = new Set<string>();

function copy(game: Game): Game {
  return JSON.parse(JSON.stringify(game)) as Game;
}

function json(game: Game, viewer: PlayerId | null): string {
  return JSON.stringify(viewFor(game, viewer, nobody));
}

/** Every card id a view mentions anywhere, whatever field it sits in. */
function cardsIn(value: unknown, key = '', out = new Set<CardId>()): Set<CardId> {
  const listKeys = ['hand', 'picks', 'row', 'judgeOrder', 'revealedOrder', 'guess', 'firstGuess', 'cards'];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'number' && listKeys.includes(key)) out.add(item);
      else cardsIn(item, key, out);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'owners' && v !== null && typeof v === 'object') for (const card of Object.keys(v)) out.add(Number(card));
      if ((k === 'card' || k === 'doubledCard') && typeof v === 'number') out.add(v);
      cardsIn(v, k, out);
    }
  }
  return out;
}

const SERVER_ONLY_KEYS = ['"deck"', '"discard"', '"lensDeck"', '"lensDiscard"', '"log"', '"judgeTurns"', '"joinedAt"'];

// ---------------------------------------------------------------------------
// Decoys: the same game with only its secrets changed. If a view is the same for the game and
// its decoy, that view cannot be carrying the secret.
// ---------------------------------------------------------------------------

/** Give every other seat a different hand, and stir the decks. */
function withOtherHands(game: Game, viewerSeat: SeatIndex | null): Game {
  const decoy = copy(game);
  const play = decoy.play as StandardPlay;
  play.seats.forEach((seat, i) => {
    if (i === viewerSeat) return;
    const fresh = play.deck.splice(0, seat.hand.length);
    play.deck.push(...seat.hand);
    seat.hand = fresh;
  });
  play.deck.reverse();
  play.discard.reverse();
  play.lensDeck.reverse();
  play.lensDiscard.reverse();
  return decoy;
}

/** Change who played what among the other seats. null when there is nothing to change. */
function withOtherOwners(game: Game, viewerSeat: SeatIndex | null): Game | null {
  const decoy = copy(game);
  const play = decoy.play as StandardPlay;
  const round = play.round;
  if (round.phase === 'scored') return null;
  const others = round.playingSeats.filter((seat) => seat !== viewerSeat && round.picks[seat] !== undefined);
  if (round.row === null) {
    // Nothing is face up yet: the others could have picked any cards at all.
    if (others.length === 0) return null;
    for (const seat of others) {
      const picked = round.picks[seat] as CardId[];
      const fresh = play.deck.splice(0, picked.length);
      play.deck.push(...picked);
      round.picks[seat] = fresh;
    }
    return decoy;
  }
  if (others.length < 2) return null;
  const moved = others.map((seat) => round.picks[seat] as CardId[]);
  others.forEach((seat, i) => {
    round.picks[seat] = moved[(i + 1) % moved.length] as CardId[];
  });
  return decoy;
}

/** Change the part of the Judge's order that hasn't been shown yet. */
function withOtherJudgeOrder(game: Game): Game | null {
  const decoy = copy(game);
  const round = (decoy.play as StandardPlay).round;
  if (round.judgeOrder === null || round.phase === 'scored') return null;
  const hidden = round.judgeOrder.slice(round.revealed);
  if (hidden.length < 2) return null;
  round.judgeOrder = [...round.judgeOrder.slice(0, round.revealed), ...hidden.reverse()];
  return decoy;
}

/** Change the Lens cards the viewer shouldn't know: both while the Judge chooses, the unpicked one after. */
function withOtherLensOptions(game: Game): Game | null {
  const decoy = copy(game);
  const play = decoy.play as StandardPlay | H2HPlay;
  const round = play.round;
  if (round.lensOptions.length === 0) return null;
  round.lensOptions = round.lensOptions.map((lens) => {
    if (lens === round.lens) return lens;
    const fresh = play.lensDeck.shift() as number;
    play.lensDeck.push(lens);
    return fresh;
  });
  return decoy;
}

interface Tally {
  views: number;
  hands: number;
  owners: number;
  judgeOrder: number;
  lens: number;
  phases: Set<string>;
}

function newTally(): Tally {
  return { views: 0, hands: 0, owners: 0, judgeOrder: 0, lens: 0, phases: new Set() };
}

/** Check every hiding rule for one viewer of a Standard or Team Play game. */
function checkStandardView(game: Game, viewer: PlayerId | null, tally: Tally): void {
  const play = game.play as StandardPlay;
  const round = play.round;
  const view: GameView = viewFor(game, viewer, nobody);
  const text = JSON.stringify(view);
  const pv = view.play;
  if (pv === null || pv.mode === 'h2h') throw new Error('expected a Standard view');
  tally.views++;
  tally.phases.add(round.tiebreak ? `tiebreak-${round.phase}` : round.phase);

  const seat = seatOf(play, viewer);
  const isJudge = viewer === round.judgePlayer;
  const scored = round.phase === 'scored';

  // Never the decks or the log.
  for (const key of SERVER_ONLY_KEYS) expect(text.includes(key)).toBe(false);

  // Your own seat's hand, and nobody else's.
  expect(pv.you.seat).toBe(seat);
  expect(pv.you.hand).toEqual(seat === null ? [] : play.seats[seat]?.hand);
  const seen = cardsIn(pv);
  play.seats.forEach((other, i) => {
    if (i === seat) return;
    expect(other.hand.filter((card) => seen.has(card))).toEqual([]);
  });
  expect(play.deck.filter((card) => seen.has(card))).toEqual([]);
  expect(text).toBe(json(withOtherHands(game, seat), viewer));
  tally.hands++;

  // Who played which card: only your own seat's, until the round is scored.
  const allPicked = Object.values(round.picks).flat();
  if (scored) {
    expect(Object.keys(pv.round.owners)).toHaveLength(allPicked.length);
    expect(pv.round.scores).toEqual(round.scores);
  } else {
    const mine = seat === null ? [] : (round.picks[seat] ?? []);
    expect(Object.keys(pv.round.owners).map(Number).sort()).toEqual(mine.slice().sort());
    expect(pv.round.scores).toBeNull();
    const decoy = withOtherOwners(game, seat);
    if (decoy !== null) {
      expect(text).toBe(json(decoy, viewer));
      tally.owners++;
    }
  }
  expect(pv.you.picks).toEqual(seat === null ? null : (round.picks[seat] ?? null));

  // The Judge's order: the Judge's alone until it is revealed, and then only as far as shown.
  if (scored) {
    expect(pv.round.judgeOrder).toEqual(round.judgeOrder);
    expect(pv.round.revealedOrder).toEqual(round.judgeOrder);
  } else if (isJudge) {
    expect(pv.round.judgeOrder).toEqual(round.judgeOrder);
  } else {
    expect(pv.round.judgeOrder).toBeNull();
    const decoy = withOtherJudgeOrder(game);
    if (decoy !== null) {
      expect(text).toBe(json(decoy, viewer));
      tally.judgeOrder++;
    }
  }
  if (!scored && round.row !== null) {
    const shown = round.row.map((_, i) => (i < round.revealed ? round.judgeOrder?.[i] : null));
    expect(pv.round.revealedOrder).toEqual(shown);
  }
  if (round.row === null) expect(pv.round.revealedOrder).toBeNull();

  // Lens options: the Judge's alone, and only while choosing.
  if (isJudge && round.phase === 'lens') {
    expect(pv.round.lensOptions).toEqual(round.lensOptions);
  } else {
    expect(pv.round.lensOptions).toEqual([]);
    const decoy = withOtherLensOptions(game);
    if (decoy !== null) {
      expect(text).toBe(json(decoy, viewer));
      tally.lens++;
    }
  }
  for (const past of pv.history) expect(past.lensOptions).toEqual([]);

  // What is public stays public.
  expect(pv.round.row).toEqual(round.row);
  expect(pv.round.guess).toEqual(round.guess);
  expect(pv.round.lens).toBe(round.lens);
  expect(pv.round.doubleDowns).toEqual(round.doubleDowns);
  expect(pv.seats.map((s) => s.score)).toEqual(play.seats.map((s) => s.score));
  expect(pv.history).toHaveLength(play.history.length);
}

/** Check every hiding rule for one viewer of a Head to Head game. */
function checkH2HView(game: Game, viewer: PlayerId | null, tally: Tally): void {
  const play = game.play as H2HPlay;
  const round = play.round;
  const view = viewFor(game, viewer, nobody);
  const text = JSON.stringify(view);
  const pv = view.play;
  if (pv === null || pv.mode !== 'h2h') throw new Error('expected a Head to Head view');
  tally.views++;
  tally.phases.add(round.phase);

  const isJudge = viewer === round.judge;
  const scored = round.phase === 'scored';

  for (const key of SERVER_ONLY_KEYS) expect(text.includes(key)).toBe(false);
  const seen = cardsIn(pv);
  expect(play.deck.filter((card) => seen.has(card))).toEqual([]);
  const stirred = copy(game);
  (stirred.play as H2HPlay).deck.reverse();
  (stirred.play as H2HPlay).lensDeck.reverse();
  expect(text).toBe(json(stirred, viewer));
  tally.hands++;

  // The Judge's order stays with the Judge until the Reveal.
  if (isJudge || scored) {
    expect(pv.round.judgeOrder).toEqual(round.judgeOrder);
  } else {
    expect(pv.round.judgeOrder).toBeNull();
    const order = round.judgeOrder;
    if (order !== null) {
      // Any other order that would give the same counts must look exactly the same to the Guesser.
      const other = permutations(round.cards).find(
        (candidate) =>
          candidate.join() !== order.join() &&
          (round.firstGuess === null || rightSpots(candidate, round.firstGuess) === round.firstCount) &&
          (round.secondCount === null || rightSpots(candidate, round.guess) === round.secondCount),
      );
      if (other !== undefined) {
        const decoy = copy(game);
        (decoy.play as H2HPlay).round.judgeOrder = other;
        expect(text).toBe(json(decoy, viewer));
        tally.judgeOrder++;
      }
    }
  }

  if (isJudge && round.phase === 'lens') {
    expect(pv.round.lensOptions).toEqual(round.lensOptions);
  } else {
    expect(pv.round.lensOptions).toEqual([]);
    const decoy = withOtherLensOptions(game);
    if (decoy !== null) {
      expect(text).toBe(json(decoy, viewer));
      tally.lens++;
    }
  }
  for (const past of pv.history) expect(past.lensOptions).toEqual([]);

  // The counts say how many, and the cards on the table are public.
  expect(pv.round.cards).toEqual(round.cards);
  expect(pv.round.guess).toEqual(round.guess);
  expect(pv.round.firstCount).toBe(round.firstCount);
  expect(pv.round.secondCount).toBe(round.secondCount);
  expect(pv.scores).toEqual(play.scores);
}

function permutations(items: CardId[]): CardId[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

function checkEveryone(game: Game, tally: Tally): void {
  const viewers: (PlayerId | null)[] = [...game.players.map((p) => p.id), null, 'someone-else'];
  for (const viewer of viewers) {
    if (game.play === null) continue;
    if (game.play.mode === 'h2h') checkH2HView(game, viewer, tally);
    else checkStandardView(game, viewer, tally);
  }
}

const STANDARD_PHASES = ['flip', 'lens', 'pick', 'lock', 'guess', 'reveal', 'scored'];

// These play whole games and look at every view at every step, which is seconds of work. On
// GitHub's runners the first has taken from 3 seconds to just over 5, and 5 is where a test is
// stopped unless it says otherwise.
describe('views never leak', { timeout: 30_000 }, () => {
  it('in a Standard game with power tokens, at every step and for every viewer', () => {
    const tally = newTally();
    for (const [players, seed] of [
      [3, 101],
      [4, 102],
      [7, 103],
    ] as const) {
      const t = new Table(seed);
      t.start(players);
      checkEveryone(t.game, tally);
      playOut(t, (game) => checkEveryone(game, tally));
      expect(t.game.status).toBe('finished');
    }
    for (const phase of STANDARD_PHASES) expect(tally.phases.has(phase)).toBe(true);
    expect(tally.views).toBeGreaterThan(1000);
    expect(tally.hands).toBe(tally.views);
    expect(tally.owners).toBeGreaterThan(100);
    expect(tally.judgeOrder).toBeGreaterThan(100);
    expect(tally.lens).toBeGreaterThan(100);
  });

  it('in a casual game', () => {
    const tally = newTally();
    const t = new Table(104);
    t.start(5, { casual: true });
    playOut(t, (game) => checkEveryone(game, tally));
    expect(t.game.status).toBe('finished');
    expect(tally.phases.has('lens')).toBe(false);
    expect(tally.owners).toBeGreaterThan(50);
    expect(tally.judgeOrder).toBeGreaterThan(50);
  });

  it('in a tiebreak round', () => {
    const tally = newTally();
    const t = new Table(105);
    t.start(5);
    for (;;) {
      t.playRound();
      if (t.std.round.index === t.std.judgeOrder.length - 1) break;
      t.do('p1', { type: 'nextRound' });
    }
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [14, 2, 14, 14, 6].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    expect(t.std.round.tiebreak).toBe(true);
    checkEveryone(t.game, tally);
    // Reveal one card at a time, so the half-shown order is checked too.
    t.toLock();
    checkEveryone(t.game, tally);
    t.do(t.judge(), { type: 'lock', order: (t.std.round.row as CardId[]).slice().reverse() });
    checkEveryone(t.game, tally);
    t.do(t.judge(), { type: 'reveal', all: false });
    checkEveryone(t.game, tally);
    t.do(t.judge(), { type: 'reveal', all: false });
    checkEveryone(t.game, tally);
    t.do(t.judge(), { type: 'reveal', all: false });
    checkEveryone(t.game, tally);
    expect(t.std.round.phase).toBe('scored');
    t.do('p1', { type: 'nextRound' });
    checkEveryone(t.game, tally);
    expect(t.game.status).toBe('finished');
    for (const phase of ['tiebreak-flip', 'tiebreak-lock', 'tiebreak-reveal', 'tiebreak-scored']) {
      expect(tally.phases.has(phase)).toBe(true);
    }
    expect(tally.owners).toBeGreaterThan(0);
    expect(tally.judgeOrder).toBeGreaterThan(0);
  });

  it('in Team Play, where teammates share a hand and the Judge’s teammates sit out', () => {
    const tally = newTally();
    for (const [players, seed] of [
      [8, 106],
      [9, 107],
    ] as const) {
      const t = new Table(seed);
      t.start(players, { first: 'p5' });
      checkEveryone(t.game, tally);
      playOut(t, (game) => {
        checkEveryone(game, tally);
        // Teammates get the same hand and picks. The Judge's teammates don't get the Judge's order.
        const play = game.play as StandardPlay;
        for (const seat of play.seats) {
          const views = seat.members.map((id) => viewFor(game, id, nobody).play);
          for (const view of views) {
            if (view === null || view.mode === 'h2h') throw new Error('expected a Team Play view');
            expect(view.you.hand).toEqual(seat.hand);
            if (view.you.role === 'sittingOut' && play.round.phase !== 'scored') {
              expect(view.round.judgeOrder).toBeNull();
              expect(view.round.lensOptions).toEqual([]);
            }
          }
        }
      });
      expect(t.game.status).toBe('finished');
    }
    for (const phase of STANDARD_PHASES) expect(tally.phases.has(phase)).toBe(true);
    expect(tally.owners).toBeGreaterThan(100);
    expect(tally.judgeOrder).toBeGreaterThan(100);
    expect(tally.lens).toBeGreaterThan(100);
  });

  it('in Head to Head, Together and Versus', () => {
    const tally = newTally();
    for (const [versus, seed] of [
      [false, 108],
      [true, 109],
      [true, 110],
    ] as const) {
      const t = new Table(seed);
      t.start(2, { versus });
      checkEveryone(t.game, tally);
      playOut(t, (game) => checkEveryone(game, tally));
      expect(t.game.status).toBe('finished');
    }
    for (const phase of ['lens', 'lock', 'guess', 'second', 'reveal', 'scored']) expect(tally.phases.has(phase)).toBe(true);
    expect(tally.judgeOrder).toBeGreaterThan(50);
    expect(tally.lens).toBeGreaterThan(50);
  });
});

describe('viewFor basics', () => {
  it('says who you are, who the host is, and who is connected', () => {
    const t = new Table(120);
    t.seat(3);
    const view = viewFor(t.game, 'p2', new Set(['p1', 'p2']));
    expect(view).toMatchObject({ code: 'TEST', version: 3, status: 'lobby', hostId: 'p1', you: { id: 'p2', isHost: false } });
    expect(view.players).toEqual([
      { id: 'p1', name: 'P1', connected: true },
      { id: 'p2', name: 'P2', connected: true },
      { id: 'p3', name: 'P3', connected: false },
    ]);
    expect(view.play).toBeNull();
    expect(view.rules).toEqual(t.game.rules);
    expect(viewFor(t.game, 'p1', nobody).you).toEqual({ id: 'p1', isHost: true });
    // A device that hasn't joined, or that holds an id from some other game.
    expect(viewFor(t.game, null, nobody).you).toBeNull();
    expect(viewFor(t.game, 'someone-else', nobody).you).toBeNull();
  });

  it('gives a spectator everything public and nothing else', () => {
    const t = new Table(121);
    t.start(4);
    t.toLock();
    const view = viewFor(t.game, null, nobody);
    expect(view.you).toBeNull();
    const play = view.play;
    if (play === null || play.mode === 'h2h') throw new Error('expected a Standard view');
    expect(play.you).toEqual({ role: 'spectator', seat: null, hand: [], picks: null, canMulligan: false, canDoubleDown: false });
    expect(play.round.row).toEqual(t.std.round.row);
    expect(play.round.owners).toEqual({});
    expect(play.round.pickedSeats).toEqual([1, 2, 3]);
  });

  it('opens everything up once a round is scored, and keeps it open in the history', () => {
    const t = new Table(122);
    t.start(4);
    t.playRound();
    const round = t.std.round;
    for (const viewer of ['p1', 'p3', null]) {
      const play = viewFor(t.game, viewer, nobody).play;
      if (play === null || play.mode === 'h2h') throw new Error('expected a Standard view');
      expect(play.round.judgeOrder).toEqual(round.judgeOrder);
      expect(play.round.revealedOrder).toEqual(round.judgeOrder);
      expect(play.round.scores).toEqual(round.scores);
      expect(Object.keys(play.round.owners)).toHaveLength(6);
      for (const [card, seat] of Object.entries(play.round.owners)) {
        expect(round.picks[seat]).toContain(Number(card));
      }
    }
    t.do('p1', { type: 'nextRound' });
    const later = viewFor(t.game, 'p4', nobody).play;
    if (later === null || later.mode === 'h2h') throw new Error('expected a Standard view');
    expect(later.history).toHaveLength(1);
    expect(later.history[0]).toMatchObject({ index: 0, phase: 'scored', judgeOrder: round.judgeOrder, scores: round.scores });
    expect(Object.keys(later.history[0]?.owners ?? {})).toHaveLength(6);
    expect(later.round.owners).toEqual({});
  });

  it('never hands out a piece of the stored game', () => {
    const t = new Table(123);
    t.start(4);
    t.playRound();
    const frozen = deepFreeze(t.game);
    const before = JSON.stringify(frozen);
    const view = viewFor(frozen, 'p2', nobody);
    // Scribbling on a view must not reach the game.
    const play = view.play;
    if (play === null || play.mode === 'h2h') throw new Error('expected a Standard view');
    play.you.hand.push(999);
    play.round.row?.reverse();
    play.round.scores?.pop();
    play.seats.pop();
    view.rules.handSize = 99;
    view.lobby.options.casual = true;
    view.players.pop();
    expect(JSON.stringify(frozen)).toBe(before);
    expect(JSON.stringify(viewFor(frozen, 'p2', nobody))).not.toBe(JSON.stringify(view));
  });
});
