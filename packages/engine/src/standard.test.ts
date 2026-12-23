import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, viewFor } from './index.js';
import type { CardId, Game, StandardPlay, StandardPlayView, StandardRound } from './index.js';
import { movedCard, scoreStandardRound } from './standard.js';
import { Table, playOut } from './test-helpers.js';
import { clone } from './util.js';

const nobody = new Set<string>();

function stdView(game: Game, viewer: string | null): StandardPlayView {
  const play = viewFor(game, viewer, nobody).play;
  if (play === null || play.mode === 'h2h') throw new Error('not a Standard view');
  return play;
}

function scoreOf(t: Table, seat: number) {
  const score = t.std.round.scores?.find((s) => s.seat === seat);
  if (score === undefined) throw new Error(`no score for seat ${seat}`);
  return score;
}

/** Every card and Lens card is in exactly one place. */
function expectNothingLost(game: Game): void {
  const play = game.play as StandardPlay;
  const played = Object.values(play.round.picks).flat();
  const cards = [...play.deck, ...play.discard, ...play.seats.flatMap((seat) => seat.hand), ...played];
  expect(cards).toHaveLength(300);
  expect(new Set(cards).size).toBe(300);
  const lens = [...play.lensDeck, ...play.lensDiscard, ...play.round.lensOptions];
  expect(lens).toHaveLength(96);
  expect(new Set(lens).size).toBe(96);
}

/** Play rounds the plain way until the last planned round is scored. */
function toLastScored(t: Table): void {
  for (;;) {
    t.playRound();
    if (t.std.round.index === t.std.judgeOrder.length - 1) return;
    t.do(t.judge(), { type: 'nextRound' });
  }
}

describe('scoring', () => {
  it('matches the worked example: cards 5th and 2nd, table right on the 5th, Double Down, 13 points', () => {
    const t = new Table(11);
    t.do(null, { type: 'join', playerId: 'jo', name: 'Jo' });
    t.do(null, { type: 'join', playerId: 'ana', name: 'Ana' });
    t.do(null, { type: 'join', playerId: 'ben', name: 'Ben' });
    t.do(null, { type: 'join', playerId: 'cy', name: 'Cy' });
    t.do('jo', { type: 'setFirstJudge', playerId: 'jo' });
    t.do('jo', { type: 'start' });
    t.toLock();

    expect(t.std.round.row).toHaveLength(6);
    const [a1, a2] = t.std.round.picks[1] as [CardId, CardId];
    const [b1, b2] = t.std.round.picks[2] as [CardId, CardId];
    const [c1, c2] = t.std.round.picks[3] as [CardId, CardId];

    // Ana's cards land 5th and 2nd.
    t.do('jo', { type: 'lock', order: [b1, a2, b2, c1, a1, c2] });
    // The table has her 5th card exactly right, but not her 2nd.
    t.do('ben', { type: 'setGuess', order: [a2, b1, b2, c1, a1, c2] });
    t.do('ana', { type: 'doubleDown' });
    t.do('cy', { type: 'submitGuess' });
    t.do('jo', { type: 'reveal', all: true });

    expect(t.std.round.phase).toBe('scored');
    expect(scoreOf(t, 1)).toEqual({
      seat: 1,
      cards: [
        { card: a1, place: 5, tableRight: true },
        { card: a2, place: 2, tableRight: false },
      ],
      doubledCard: a1,
      points: 13,
    });
    // Ben: 1st (not right) and 3rd (right) is 1 + 3 + 1. Cy: 4th and 6th, both right, is 4 + 6 + 2.
    expect(scoreOf(t, 2).points).toBe(5);
    expect(scoreOf(t, 3).points).toBe(12);
    expect(t.std.seats.map((seat) => seat.score)).toEqual([0, 13, 5, 12]);
    // The Judge scores nothing on their own turn.
    expect(t.std.round.scores?.some((s) => s.seat === 0)).toBe(false);
  });

  it('doubles only the higher card’s place, and never the bonus', () => {
    const t = new Table(12);
    t.start(4);
    t.toLock();
    const [a1, a2] = t.std.round.picks[1] as [CardId, CardId];
    const [b1, b2] = t.std.round.picks[2] as [CardId, CardId];
    const [c1, c2] = t.std.round.picks[3] as [CardId, CardId];
    const order = [b1, b2, a2, c1, c2, a1];
    t.do('p1', { type: 'lock', order });
    t.do('p2', { type: 'doubleDown' });
    // The table gets every card right.
    t.do('p3', { type: 'setGuess', order });
    t.do('p3', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });

    // Seat 1: 6th doubled is 12, plus 3 for the other card, plus 1 + 1 for the table. Not (6 + 1) x 2.
    expect(scoreOf(t, 1)).toMatchObject({ doubledCard: a1, points: 17 });
    // Seat 2 played no Double Down: 1 + 2, plus 1 + 1.
    expect(scoreOf(t, 2)).toMatchObject({ doubledCard: null, points: 5 });
    expect(scoreOf(t, 3)).toMatchObject({ doubledCard: null, points: 11 });
  });

  it('doubles the one card when a player plays one', () => {
    const t = new Table(13);
    t.start(5);
    t.toLock();
    const row = t.std.round.row as CardId[];
    expect(row).toHaveLength(4);
    const mine = (t.std.round.picks[2] as CardId[])[0] as CardId;
    const rest = row.filter((card) => card !== mine);
    const order = [rest[0], rest[1], mine, rest[2]] as CardId[];
    t.do('p1', { type: 'lock', order });
    t.do('p3', { type: 'doubleDown' });
    t.do('p2', { type: 'setGuess', order });
    t.do('p2', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    // 3rd place doubled is 6, plus 1 for the table.
    expect(scoreOf(t, 2)).toMatchObject({ doubledCard: mine, points: 7 });
  });

  it('follows the numbers stored with the game', () => {
    const round: StandardRound = {
      index: 0,
      tiebreak: false,
      judgeSeat: 0,
      judgePlayer: 'p1',
      playingSeats: [1, 2],
      cardsEach: 2,
      phase: 'reveal',
      flip: 'love',
      lensOptions: [],
      lens: null,
      picks: { 1: [10, 11], 2: [20, 21] },
      mulligans: [],
      doubleDowns: [1],
      row: [10, 11, 20, 21],
      judgeOrder: [10, 20, 21, 11],
      guess: [10, 21, 20, 11],
      guessLocked: true,
      revealed: 4,
      scores: null,
    };
    // Default: seat 1 has 1st and 4th, both right: 1 + (4 x 2) + 1 + 1 = 11. Seat 2: 2 + 3 = 5.
    expect(scoreStandardRound(round, DEFAULT_RULES).map((s) => s.points)).toEqual([11, 5]);
    const rules = clone(DEFAULT_RULES);
    rules.doubleDownMultiplier = 3;
    rules.tableBonus = 2;
    // 1 + (4 x 3) + 2 + 2 = 17.
    expect(scoreStandardRound(round, rules).map((s) => s.points)).toEqual([17, 5]);
    // A tiebreak round reports places and adds no points.
    const tiebreak = scoreStandardRound({ ...round, tiebreak: true }, DEFAULT_RULES);
    expect(tiebreak.map((s) => s.points)).toEqual([0, 0]);
    expect(tiebreak[0]?.cards.map((c) => c.place)).toEqual([1, 4]);
    expect(tiebreak[0]?.doubledCard).toBeNull();
  });
});

describe('a Standard round, step by step', () => {
  it('flips the heart token with the dice it is given', () => {
    const love = new Table();
    love.start(3);
    love.random = () => 0.49;
    love.do('p1', { type: 'flip' });
    expect(love.std.round.flip).toBe('love');

    const loathe = new Table();
    loathe.start(3);
    loathe.random = () => 0.5;
    loathe.do('p1', { type: 'flip' });
    expect(loathe.std.round.flip).toBe('loathe');
  });

  it('keeps the flip and the Lens to the Judge', () => {
    const t = new Table(2);
    t.start(4);
    expect(t.std.round).toMatchObject({ phase: 'flip', judgeSeat: 0, judgePlayer: 'p1', playingSeats: [1, 2, 3] });
    expect(t.refuse('p2', { type: 'flip' })).toBe('Only the Judge can do that.');
    expect(t.refuse('p1', { type: 'chooseLens', lens: 0 })).toBe("It isn't time to pick a Lens.");
    t.do('p1', { type: 'flip' });
    expect(t.refuse('p1', { type: 'flip' })).toBe('The heart token is already flipped for this round.');

    expect(t.std.round.phase).toBe('lens');
    const options = t.std.round.lensOptions;
    expect(options).toHaveLength(2);
    expect(t.refuse('p2', { type: 'chooseLens', lens: options[0] as number })).toBe('Only the Judge can do that.');
    const other = [0, 1, 2].find((lens) => !options.includes(lens)) as number;
    expect(t.refuse('p1', { type: 'chooseLens', lens: other })).toBe('Pick one of the Lens cards you drew.');
    t.do('p1', { type: 'chooseLens', lens: options[1] as number });
    expect(t.std.round).toMatchObject({ phase: 'pick', lens: options[1] });
  });

  it('checks every pick', () => {
    const t = new Table(3);
    t.start(4);
    const hand = t.hand(1).slice();
    expect(t.refuse('p2', { type: 'pick', cards: hand.slice(0, 2) })).toBe("It isn't time to pick cards.");
    t.toPick();

    expect(t.refuse('p1', { type: 'pick', cards: t.hand(0).slice(0, 2) })).toBe("The Judge doesn't play cards this round.");
    expect(t.refuse('p2', { type: 'pick', cards: hand.slice(0, 1) })).toBe('Pick exactly 2 cards.');
    expect(t.refuse('p2', { type: 'pick', cards: hand.slice(0, 3) })).toBe('Pick exactly 2 cards.');
    expect(t.refuse('p2', { type: 'pick', cards: [hand[0] as number, hand[0] as number] })).toBe('Pick different cards.');
    const notMine = t.hand(2)[0] as number;
    expect(t.refuse('p2', { type: 'pick', cards: [hand[0] as number, notMine] })).toBe('You can only play cards from your hand.');
    expect(t.refuse('p2', { type: 'pick', cards: [hand[0] as number, -1] })).toBe('You can only play cards from your hand.');

    t.do('p2', { type: 'pick', cards: [hand[4] as number, hand[1] as number] });
    expect(t.hand(1)).toEqual([hand[0], hand[2], hand[3], hand[5]]);
    expect(t.std.round.picks[1]).toEqual([hand[4], hand[1]]);
    expect(t.refuse('p2', { type: 'pick', cards: t.hand(1).slice(0, 2) })).toBe('Your cards are already in.');
    expect(t.std.round.phase).toBe('pick');
    expect(t.std.round.row).toBeNull();

    t.do('p3', { type: 'pick', cards: t.hand(2).slice(0, 2) });
    t.do('p4', { type: 'pick', cards: t.hand(3).slice(0, 2) });
    expect(t.std.round.phase).toBe('lock');
    const row = t.std.round.row as CardId[];
    expect(row.slice().sort((a, b) => a - b)).toEqual(Object.values(t.std.round.picks).flat().sort((a, b) => a - b));
    expect(t.std.round.guess).toEqual(row);
    expect(t.refuse('p3', { type: 'pick', cards: t.hand(2).slice(0, 2) })).toBe("It isn't time to pick cards.");
  });

  it('checks the Judge’s lock-in', () => {
    const t = new Table(4);
    t.start(4);
    t.toPick();
    expect(t.refuse('p1', { type: 'lock', order: [] })).toBe("It isn't time to lock in your order.");
    t.allPick();
    const row = t.std.round.row as CardId[];
    const reversed = row.slice().reverse();

    expect(t.refuse('p2', { type: 'lock', order: reversed })).toBe('Only the Judge can do that.');
    const wrong = 'Your order needs every card in the row, each one once.';
    expect(t.refuse('p1', { type: 'lock', order: row.slice(1) })).toBe(wrong);
    expect(t.refuse('p1', { type: 'lock', order: [...row, row[0] as number] })).toBe(wrong);
    expect(t.refuse('p1', { type: 'lock', order: [row[0] as number, ...row.slice(0, 5)] })).toBe(wrong);
    expect(t.refuse('p1', { type: 'lock', order: [...row.slice(0, 5), t.hand(0)[0] as number] })).toBe(wrong);
    // Nobody guesses or reveals before the Judge says "Locked."
    expect(t.refuse('p2', { type: 'setGuess', order: reversed })).toBe("It isn't time for the table's guess.");
    expect(t.refuse('p2', { type: 'submitGuess' })).toBe("It isn't time for the table's guess.");
    expect(t.refuse('p1', { type: 'reveal', all: true })).toBe("It isn't time for the Reveal.");

    t.do('p1', { type: 'lock', order: reversed });
    expect(t.std.round).toMatchObject({ phase: 'guess', judgeOrder: reversed });
    // The order is final.
    expect(t.refuse('p1', { type: 'lock', order: row })).toBe('Your order is already locked in.');
  });

  it('shares one guess across the table, without the Judge', () => {
    const t = new Table(5);
    t.start(4);
    t.toLock();
    const row = t.std.round.row as CardId[];
    t.do('p1', { type: 'lock', order: row });

    const swapped = [row[1], row[0], ...row.slice(2)] as CardId[];
    expect(t.refuse('p1', { type: 'setGuess', order: swapped })).toBe("The Judge sits out the table's guess.");
    expect(t.refuse('p1', { type: 'submitGuess' })).toBe("The Judge sits out the table's guess.");
    const wrong = "The table's guess needs every card in the row, each one once.";
    expect(t.refuse('p2', { type: 'setGuess', order: row.slice(0, 5) })).toBe(wrong);
    expect(t.refuse('p2', { type: 'setGuess', order: [...row.slice(0, 5), row[0] as number] })).toBe(wrong);

    expect(stdView(t.game, 'p2').round.guessMove).toBeNull();
    // Swapping two neighbors could be either card, so the device says which one it moved.
    t.do('p2', { type: 'setGuess', order: swapped, moved: row[1] });
    // Everyone sees the arrangement live, the Judge too, and who moved which card.
    for (const viewer of ['p1', 'p2', 'p3', 'p4', null]) {
      expect(stdView(t.game, viewer).round.guess).toEqual(swapped);
      expect(stdView(t.game, viewer).round.guessMove).toEqual({ by: 'p2', card: row[1] });
    }
    // Sending the same order again moves nothing, so the last move stands.
    t.do('p3', { type: 'setGuess', order: swapped });
    expect(t.std.round.guessMove).toEqual({ by: 'p2', card: row[1] });
    // With no hint, one card carried to the far end is still found.
    const carried = [...swapped.slice(1), swapped[0]] as CardId[];
    t.do('p3', { type: 'setGuess', order: carried });
    expect(t.std.round.guessMove).toEqual({ by: 'p3', card: swapped[0] });
    const again = swapped.slice().reverse();
    t.do('p4', { type: 'setGuess', order: again });
    expect(t.std.round.guess).toEqual(again);
    expect(t.std.round.guessMove?.by).toBe('p4');
    expect(t.refuse('p1', { type: 'reveal', all: true })).toBe("It isn't time for the Reveal.");

    t.do('p3', { type: 'submitGuess' });
    expect(t.std.round).toMatchObject({ phase: 'reveal', guessLocked: true, guess: again });
    // Who moved what matters only while the table is still guessing.
    expect(stdView(t.game, 'p2').round.guessMove).toBeNull();
    expect(t.refuse('p2', { type: 'setGuess', order: swapped })).toBe("The table's guess is already locked in.");
    expect(t.refuse('p2', { type: 'submitGuess' })).toBe("The table's guess is already locked in.");
  });

  it('reveals all at once or one card at a time, lowest first, on the Judge’s tap', () => {
    const t = new Table(6);
    t.start(5);
    t.toLock();
    const order = (t.std.round.row as CardId[]).slice().reverse();
    t.do('p1', { type: 'lock', order });
    t.do('p2', { type: 'submitGuess' });

    expect(t.refuse('p3', { type: 'reveal', all: true })).toBe('Only the Judge can do that.');
    expect(stdView(t.game, 'p2').round.revealedOrder).toEqual([null, null, null, null]);
    t.do('p1', { type: 'reveal', all: false });
    expect(stdView(t.game, 'p2').round.revealedOrder).toEqual([order[0], null, null, null]);
    expect(t.std.seats.every((seat) => seat.score === 0)).toBe(true);
    t.do('p1', { type: 'reveal', all: false });
    t.do('p1', { type: 'reveal', all: false });
    expect(stdView(t.game, 'p2').round.revealedOrder).toEqual([order[0], order[1], order[2], null]);
    expect(t.std.round.phase).toBe('reveal');
    expect(t.std.round.scores).toBeNull();
    t.do('p1', { type: 'reveal', all: false });
    expect(t.std.round.phase).toBe('scored');
    expect(stdView(t.game, 'p2').round.revealedOrder).toEqual(order);
    expect(t.refuse('p1', { type: 'reveal', all: false })).toBe("It isn't time for the Reveal.");

    // "Show all" can finish a reveal that started one card at a time.
    t.do('p1', { type: 'nextRound' });
    t.toLock();
    t.do(t.judge(), { type: 'lock', order: t.std.round.row as CardId[] });
    t.do('p1', { type: 'submitGuess' });
    t.do(t.judge(), { type: 'reveal', all: false });
    t.do(t.judge(), { type: 'reveal', all: true });
    expect(t.std.round.phase).toBe('scored');
    expect(t.std.round.revealed).toBe(4);
  });

  it('waits for the Judge or the host to start the next round, then resets', () => {
    const t = new Table(7);
    t.start(4, { first: 'p2' });
    expect(t.refuse('p2', { type: 'nextRound' })).toBe("This round isn't finished yet.");
    t.playRound();
    expect(t.std.seats[0]?.hand).toHaveLength(4);
    expect(t.std.seats[1]?.hand).toHaveLength(6);
    expect(t.refuse('p3', { type: 'nextRound' })).toBe('Only the Judge or the host can start the next round.');
    const played = t.std.round.row as CardId[];
    const lens = t.std.round.lensOptions.slice();
    expect(lens).toHaveLength(2);

    t.do('p1', { type: 'nextRound' }); // the host
    expect(t.std.history).toHaveLength(1);
    expect(t.std.round).toMatchObject({ index: 1, judgeSeat: 2, judgePlayer: 'p3', playingSeats: [3, 0, 1], phase: 'flip' });
    // Played cards and both Lens cards are discarded, and everyone who played draws back up to 6.
    expect(t.std.discard.slice().sort((a, b) => a - b)).toEqual(played.slice().sort((a, b) => a - b));
    expect(t.std.lensDiscard.slice().sort((a, b) => a - b)).toEqual(lens.sort((a, b) => a - b));
    expect(t.std.seats.map((seat) => seat.hand.length)).toEqual([6, 6, 6, 6]);
    expect(t.std.seats.map((seat) => seat.judgeTurns)).toEqual([0, 1, 0, 0]);
    expectNothingLost(t.game);

    t.playRound();
    t.do('p3', { type: 'nextRound' }); // the Judge
    expect(t.std.round.index).toBe(2);
  });
});

describe('Double Down', () => {
  it('can be played once the cards are face up, any time before the Reveal', () => {
    const late = 'You can play Double Down once the cards are face up, any time before the Reveal.';
    const t = new Table(8);
    t.start(4);
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(late);
    t.toPick();
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(late);
    expect(stdView(t.game, 'p2').you.canDoubleDown).toBe(false);
    t.allPick();

    // Face up, before the Judge locks.
    expect(stdView(t.game, 'p2').you.canDoubleDown).toBe(true);
    expect(stdView(t.game, 'p1').you.canDoubleDown).toBe(false);
    expect(t.refuse('p1', { type: 'doubleDown' })).toBe("The Judge doesn't play cards this round.");
    t.do('p2', { type: 'doubleDown' });
    expect(t.std.round.doubleDowns).toEqual([1]);
    expect(t.std.seats[1]?.doubleDownUsed).toBe(true);
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe('Your Double Down is already used.');
    // It's public, like a token on the table.
    for (const viewer of ['p1', 'p3', null]) {
      expect(stdView(t.game, viewer).round.doubleDowns).toEqual([1]);
      expect(stdView(t.game, viewer).seats[1]?.doubleDownUsed).toBe(true);
    }

    // During the table's guess.
    t.do('p1', { type: 'lock', order: t.std.round.row as CardId[] });
    t.do('p3', { type: 'doubleDown' });
    // After the guess is in, before the first card is shown.
    t.do('p3', { type: 'submitGuess' });
    expect(stdView(t.game, 'p4').you.canDoubleDown).toBe(true);
    t.do('p1', { type: 'reveal', all: false });
    // Too late once the Reveal has begun.
    expect(stdView(t.game, 'p4').you.canDoubleDown).toBe(false);
    expect(t.refuse('p4', { type: 'doubleDown' })).toBe(late);
    t.do('p1', { type: 'reveal', all: true });
    expect(t.refuse('p4', { type: 'doubleDown' })).toBe(late);
    expect(t.std.round.scores?.map((s) => s.doubledCard !== null)).toEqual([true, true, false]);

    // Once per game.
    t.do('p1', { type: 'nextRound' });
    t.toLock();
    expect(t.std.round.doubleDowns).toEqual([]);
    expect(t.refuse('p3', { type: 'doubleDown' })).toBe('Your Double Down is already used.');
    expect(stdView(t.game, 'p3').you.canDoubleDown).toBe(false);
    t.do('p4', { type: 'doubleDown' });
    expect(t.std.round.doubleDowns).toEqual([3]);
  });
});

describe('Mulligan', () => {
  it('swaps the whole hand for 6 new cards, before picking, once per game', () => {
    const t = new Table(9);
    t.start(4);
    expect(t.refuse('p2', { type: 'mulligan' })).toBe("You can play your Mulligan once it's time to pick.");
    expect(stdView(t.game, 'p2').you.canMulligan).toBe(false);
    t.toPick();
    expect(stdView(t.game, 'p2').you.canMulligan).toBe(true);
    expect(stdView(t.game, 'p1').you.canMulligan).toBe(false);
    expect(t.refuse('p1', { type: 'mulligan' })).toBe("The Judge doesn't play cards this round.");

    const old = t.hand(1).slice();
    const deckBefore = t.std.deck.length;
    t.do('p2', { type: 'mulligan' });
    const fresh = t.hand(1);
    expect(fresh).toHaveLength(6);
    expect(fresh.some((card) => old.includes(card))).toBe(false);
    expect(t.std.discard).toEqual(old);
    expect(t.std.deck).toHaveLength(deckBefore - 6);
    expect(t.std.seats[1]?.mulliganUsed).toBe(true);
    expect(t.std.round.mulligans).toEqual([1]);
    expect(stdView(t.game, 'p3').round.mulligans).toEqual([1]);
    expect(stdView(t.game, 'p3').seats[1]?.mulliganUsed).toBe(true);
    expect(stdView(t.game, 'p2').you.hand).toEqual(fresh);
    expect(t.refuse('p2', { type: 'mulligan' })).toBe('Your Mulligan is already used.');
    expectNothingLost(t.game);

    // Not after you've picked.
    t.do('p3', { type: 'pick', cards: t.hand(2).slice(0, 2) });
    expect(stdView(t.game, 'p3').you.canMulligan).toBe(false);
    expect(t.refuse('p3', { type: 'mulligan' })).toBe('You can only play your Mulligan before you pick.');
    // Still fine for someone who hasn't.
    t.do('p4', { type: 'mulligan' });
    t.allPick();
    expect(t.refuse('p3', { type: 'mulligan' })).toBe('You can only play your Mulligan before you pick.');

    // Once per game: gone in later rounds too.
    t.do('p1', { type: 'lock', order: t.std.round.row as CardId[] });
    t.do('p2', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    t.do('p1', { type: 'nextRound' });
    t.toPick();
    expect(t.std.round.mulligans).toEqual([]);
    expect(t.refuse('p4', { type: 'mulligan' })).toBe('Your Mulligan is already used.');
    expect(stdView(t.game, 'p4').you.canMulligan).toBe(false);
    expect(stdView(t.game, 'p3').you.canMulligan).toBe(true);
  });
});

describe('casual play', () => {
  it('leaves out the Lens cards, Double Down, and Mulligan, and still scores places and the table bonus', () => {
    const t = new Table(10);
    t.start(4, { casual: true });
    t.do('p1', { type: 'flip' });
    // No Lens: straight to picking.
    expect(t.std.round).toMatchObject({ phase: 'pick', lens: null, lensOptions: [] });
    expect(t.std.round.flip).not.toBeNull();
    expect(t.std.lensDeck).toHaveLength(96);
    expect(t.refuse('p1', { type: 'chooseLens', lens: 0 })).toBe("It isn't time to pick a Lens.");

    const casual = "Power tokens are left out when you're playing it casual.";
    expect(t.refuse('p2', { type: 'mulligan' })).toBe(casual);
    expect(stdView(t.game, 'p2').you.canMulligan).toBe(false);
    t.allPick();
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(casual);
    expect(stdView(t.game, 'p2').you.canDoubleDown).toBe(false);

    const row = t.std.round.row as CardId[];
    t.do('p1', { type: 'lock', order: row });
    t.do('p2', { type: 'submitGuess' }); // the table leaves the row as it is, so every card is right
    t.do('p1', { type: 'reveal', all: true });
    const total = t.std.round.scores?.reduce((sum, s) => sum + s.points, 0);
    // Places 1 to 6, plus 1 for each of the 6 cards.
    expect(total).toBe(21 + 6);
    expect(t.std.round.scores?.every((s) => s.doubledCard === null)).toBe(true);
    expect(t.std.seats.every((seat) => !seat.doubleDownUsed && !seat.mulliganUsed)).toBe(true);
  });

  it('plays a whole casual game without ever drawing a Lens', () => {
    const t = new Table(14);
    t.start(6, { casual: true });
    playOut(t, (game) => {
      const play = game.play as StandardPlay;
      expect(play.round.lens).toBeNull();
      expect(play.round.lensOptions).toEqual([]);
      expect(play.round.doubleDowns).toEqual([]);
      expect(play.round.mulligans).toEqual([]);
      expect(play.round.phase).not.toBe('lens');
    });
    expect(t.game.status).toBe('finished');
    expect(t.std.lensDeck).toHaveLength(96);
  });
});

describe('full games', () => {
  const table: Record<number, { cardsEach: number; row: number; turns: number; rounds: number }> = {
    3: { cardsEach: 2, row: 4, turns: 3, rounds: 9 },
    4: { cardsEach: 2, row: 6, turns: 2, rounds: 8 },
    5: { cardsEach: 1, row: 4, turns: 2, rounds: 10 },
    6: { cardsEach: 1, row: 5, turns: 1, rounds: 6 },
    7: { cardsEach: 1, row: 6, turns: 1, rounds: 7 },
  };

  for (const [players, want] of Object.entries(table)) {
    const n = Number(players);
    it(`plays ${n} players to the end: ${want.rounds} rounds, rows of ${want.row}`, () => {
      for (const seed of [1, 2, 3]) {
        const firstSeat = seed % n;
        const t = new Table(seed * 100 + n);
        t.start(n, { first: `p${firstSeat + 1}` });
        expect(t.std.mode).toBe('standard');
        expect(t.std.judgeOrder).toHaveLength(want.rounds);
        expect(t.std.seats.map((seat) => seat.name)).toEqual(t.game.players.map((p) => p.name));
        expect(t.std.seats.every((seat) => seat.hand.length === 6)).toBe(true);
        expect(t.std.deck).toHaveLength(300 - 6 * n);
        expect(stdView(t.game, 'p1').totalRounds).toBe(want.rounds);

        let runningTotal = 0;
        playOut(t, (game, move) => {
          const play = game.play as StandardPlay;
          const round = play.round;
          expectNothingLost(game);

          if (!round.tiebreak) {
            // The heart token passes to the left every round.
            expect(round.judgeSeat).toBe((firstSeat + round.index) % n);
            expect(round.judgePlayer).toBe(`p${round.judgeSeat + 1}`);
            expect(round.cardsEach).toBe(want.cardsEach);
            expect(round.playingSeats).toHaveLength(n - 1);
            expect(round.playingSeats[0]).toBe((round.judgeSeat + 1) % n);
            expect(round.playingSeats.includes(round.judgeSeat)).toBe(false);
            if (round.row !== null) expect(round.row).toHaveLength(want.row);
          }
          expect(play.history).toHaveLength(round.index);

          if (round.phase === 'flip') {
            // A new round: everyone is back up to 6 cards.
            expect(play.seats.map((seat) => seat.hand.length)).toEqual(Array(n).fill(6));
          }
          if (move.command.type === 'pick') {
            const seat = play.seats.findIndex((s) => s.members.includes(move.by));
            expect(play.seats[seat]?.hand).toHaveLength(6 - round.cardsEach);
          }
          if (move.command.type === 'reveal' && round.phase === 'scored') {
            const scores = round.scores ?? [];
            expect(scores.map((s) => s.seat)).toEqual(round.playingSeats);
            expect(scores.some((s) => s.seat === round.judgeSeat)).toBe(false);
            // Every place in the row is scored exactly once.
            const places = scores.flatMap((s) => s.cards.map((c) => c.place)).sort((a, b) => a - b);
            expect(places).toEqual((round.row ?? []).map((_, i) => i + 1));
            runningTotal += scores.reduce((sum, s) => sum + s.points, 0);
            expect(play.seats.reduce((sum, seat) => sum + seat.score, 0)).toBe(runningTotal);
          }
        });

        expect(t.game.status).toBe('finished');
        const rounds = [...t.std.history, t.std.round];
        const planned = rounds.filter((round) => !round.tiebreak);
        expect(planned).toHaveLength(want.rounds);
        expect(rounds.length - planned.length).toBeLessThanOrEqual(1);
        expect(planned.every((round) => round.phase === 'scored')).toBe(true);
        for (let seat = 0; seat < n; seat++) {
          expect(planned.filter((round) => round.judgeSeat === seat)).toHaveLength(want.turns);
        }

        const best = Math.max(...t.std.seats.map((seat) => seat.score));
        const top = t.std.seats.flatMap((seat, i) => (seat.score === best ? [i] : []));
        const winners = t.std.winners ?? [];
        expect(winners.length).toBeGreaterThan(0);
        expect(winners.every((seat) => top.includes(seat))).toBe(true);
        if (top.length === 1 || top.length === n) expect(winners).toEqual(top);
        else expect(winners).toHaveLength(1);
        expect(stdView(t.game, null).winners).toEqual(winners);
      }
    });
  }
});

describe('the end of the game', () => {
  it('gives the win to the highest total', () => {
    const t = new Table(20);
    t.start(4);
    toLastScored(t);
    expect(t.std.round.index).toBe(7);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [12, 40, 39, 7].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    expect(t.game.status).toBe('playing');
    expect(t.std.winners).toBeNull();
    t.do('p1', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toEqual([1]);
    // The last round stays on the table, and isn't repeated in the history.
    expect(t.std.round.index).toBe(7);
    expect(t.std.history).toHaveLength(7);
    expect(t.refuse('p1', { type: 'nextRound' })).toBe('This game is over.');
  });

  it('shares the win when every player is tied', () => {
    const t = new Table(21);
    t.start(3);
    toLastScored(t);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      for (const seat of play.seats) seat.score = 33;
    });
    t.do('p1', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toEqual([0, 1, 2]);
    expect(t.std.round.tiebreak).toBe(false);
  });

  it('plays a tiebreak round: the next player who isn’t tied judges, and the highest card wins', () => {
    const t = new Table(22);
    t.start(4);
    toLastScored(t);
    // The last Judge was seat 3. Seats 0 and 1 are tied for the most.
    expect(t.std.round.judgeSeat).toBe(3);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [30, 30, 10, 5].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });

    expect(t.game.status).toBe('playing');
    expect(t.std.winners).toBeNull();
    // After seat 3 come seats 0 and 1, both tied, so seat 2 is the Judge.
    expect(t.std.round).toMatchObject({
      index: 8,
      tiebreak: true,
      judgeSeat: 2,
      judgePlayer: 'p3',
      playingSeats: [0, 1],
      cardsEach: 1,
      phase: 'flip',
    });
    expect(t.std.history).toHaveLength(8);
    expect(stdView(t.game, 'p1').totalRounds).toBe(8);
    expect(t.std.seats.map((seat) => seat.hand.length)).toEqual([6, 6, 6, 6]);
    expect(stdView(t.game, 'p3').you.role).toBe('judge');
    expect(stdView(t.game, 'p1').you.role).toBe('player');
    expect(stdView(t.game, 'p4').you.role).toBe('sittingOut');

    // Flip and Lens as usual.
    t.do('p3', { type: 'flip' });
    expect(t.std.round.phase).toBe('lens');
    expect(t.std.round.lensOptions).toHaveLength(2);
    t.do('p3', { type: 'chooseLens', lens: t.std.round.lensOptions[1] as number });

    // No tokens, and only the tied players play: one card each.
    const noTokens = 'No power tokens in the tiebreak round.';
    expect(t.refuse('p1', { type: 'mulligan' })).toBe(noTokens);
    expect(stdView(t.game, 'p1').you.canMulligan).toBe(false);
    const onlyTied = 'Only the tied players play cards in the tiebreak round.';
    expect(t.refuse('p4', { type: 'pick', cards: t.hand(3).slice(0, 1) })).toBe(onlyTied);
    expect(t.refuse('p3', { type: 'pick', cards: t.hand(2).slice(0, 1) })).toBe("The Judge doesn't play cards this round.");
    expect(t.refuse('p1', { type: 'pick', cards: t.hand(0).slice(0, 2) })).toBe('Pick exactly 1 card.');
    const mine = t.hand(0)[2] as number;
    const theirs = t.hand(1)[4] as number;
    t.do('p1', { type: 'pick', cards: [mine] });
    t.do('p2', { type: 'pick', cards: [theirs] });
    expect(t.std.round.phase).toBe('lock');
    expect((t.std.round.row as CardId[]).slice().sort()).toEqual([mine, theirs].sort());
    expect(t.std.round.guess).toBeNull();
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(noTokens);
    expect(stdView(t.game, 'p2').you.canDoubleDown).toBe(false);

    // No table's guess: the Judge locks, then reveals.
    const noGuess = "There's no table's guess in the tiebreak round.";
    expect(t.refuse('p1', { type: 'setGuess', order: [mine, theirs] })).toBe(noGuess);
    t.do('p3', { type: 'lock', order: [mine, theirs] });
    expect(t.std.round.phase).toBe('reveal');
    expect(t.refuse('p1', { type: 'setGuess', order: [mine, theirs] })).toBe(noGuess);
    expect(t.refuse('p4', { type: 'submitGuess' })).toBe(noGuess);
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe(noTokens);
    t.do('p3', { type: 'reveal', all: false });
    expect(stdView(t.game, 'p4').round.revealedOrder).toEqual([mine, null]);
    t.do('p3', { type: 'reveal', all: false });

    // Tiebreak places add no points.
    expect(t.std.round.phase).toBe('scored');
    expect(t.std.round.scores).toEqual([
      { seat: 0, cards: [{ card: mine, place: 1, tableRight: false }], doubledCard: null, points: 0 },
      { seat: 1, cards: [{ card: theirs, place: 2, tableRight: false }], doubledCard: null, points: 0 },
    ]);
    expect(t.std.seats.map((seat) => seat.score)).toEqual([30, 30, 10, 5]);
    expect(t.game.status).toBe('playing');

    t.do('p3', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toEqual([1]);
    expect(t.std.round.tiebreak).toBe(true);
    expect(t.std.history).toHaveLength(8);
  });

  it('comes back around to the last Judge when everyone else is tied', () => {
    const t = new Table(23);
    t.start(3);
    toLastScored(t);
    expect(t.std.round.judgeSeat).toBe(2);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [20, 20, 4].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    expect(t.std.round).toMatchObject({ tiebreak: true, judgeSeat: 2, judgePlayer: 'p3', playingSeats: [0, 1] });
  });

  it('handles a three-way tie, in turn order from the Judge’s left', () => {
    const t = new Table(24);
    t.start(5, { first: 'p3' });
    toLastScored(t);
    // First Judge was seat 2, so after 10 rounds the last Judge is seat 1.
    expect(t.std.round.judgeSeat).toBe(1);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [18, 18, 3, 9, 18].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    // Seat 2 is next and isn't tied.
    expect(t.std.round).toMatchObject({ index: 10, tiebreak: true, judgeSeat: 2, playingSeats: [4, 0, 1], cardsEach: 1 });

    t.toLock();
    const row = t.std.round.row as CardId[];
    expect(row).toHaveLength(3);
    const top = (t.std.round.picks[4] as CardId[])[0] as CardId;
    const order = [...row.filter((card) => card !== top), top];
    t.do('p3', { type: 'lock', order });
    t.do('p3', { type: 'reveal', all: true });
    expect(t.std.seats.map((seat) => seat.score)).toEqual([18, 18, 3, 9, 18]);
    t.do('p1', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toEqual([4]);
  });

  it('skips the Lens in a casual tiebreak', () => {
    const t = new Table(25);
    t.start(4, { casual: true });
    toLastScored(t);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [9, 2, 9, 1].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    expect(t.std.round).toMatchObject({ tiebreak: true, judgeSeat: 1, playingSeats: [2, 0] });
    t.do('p2', { type: 'flip' });
    expect(t.std.round.phase).toBe('pick');
    playOut(t);
    expect(t.game.status).toBe('finished');
    expect(t.std.winners).toHaveLength(1);
    expect([0, 2]).toContain(t.std.winners?.[0]);
  });
});

describe('running out of cards', () => {
  it('shuffles the discard pile back in when the deck runs out', () => {
    const t = new Table(26);
    t.start(4);
    t.toPick();
    t.edit((game) => {
      const play = game.play as StandardPlay;
      play.discard = play.deck.splice(0, play.deck.length - 2);
    });
    expect(t.std.deck).toHaveLength(2);
    const old = t.hand(1).slice();
    t.do('p2', { type: 'mulligan' });
    expect(t.hand(1)).toHaveLength(6);
    expect(t.hand(1).some((card) => old.includes(card))).toBe(false);
    expectNothingLost(t.game);
    expect(t.std.deck.length + t.std.discard.length).toBe(300 - 24);
  });

  it('does the same for the Lens cards', () => {
    const t = new Table(27);
    t.start(4);
    t.edit((game) => {
      const play = game.play as StandardPlay;
      play.lensDiscard = play.lensDeck.splice(0, play.lensDeck.length - 1);
    });
    t.do('p1', { type: 'flip' });
    expect(t.std.round.lensOptions).toHaveLength(2);
    expect(new Set(t.std.round.lensOptions).size).toBe(2);
    expectNothingLost(t.game);
  });
});

describe('movedCard', () => {
  it('finds the one card that was moved', () => {
    expect(movedCard([1, 2, 3, 4, 5], [1, 2, 3, 4, 5])).toBeNull();
    expect(movedCard([1, 2, 3, 4, 5], [2, 3, 4, 1, 5])).toBe(1);
    expect(movedCard([1, 2, 3, 4, 5], [1, 5, 2, 3, 4])).toBe(5);
  });

  it('takes the sender’s word when two neighbors swap', () => {
    expect(movedCard([1, 2, 3], [2, 1, 3], 1)).toBe(1);
    expect(movedCard([1, 2, 3], [2, 1, 3], 2)).toBe(2);
    // With no word either card fits, and one of the two is named.
    expect([1, 2]).toContain(movedCard([1, 2, 3], [2, 1, 3]));
  });

  it('ignores a hint that names a card that didn’t move', () => {
    expect(movedCard([1, 2, 3, 4], [4, 1, 2, 3], 2)).toBe(4);
    expect(movedCard([1, 2, 3, 4], [4, 1, 2, 3], 99)).toBe(4);
  });

  it('names a card that changed place when several moves arrive as one', () => {
    const before = [1, 2, 3, 4, 5, 6];
    const after = [6, 5, 4, 3, 2, 1];
    expect(movedCard(before, after, 3)).toBe(3);
    expect([1, 6]).toContain(movedCard(before, after));
  });
});
