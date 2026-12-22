import { describe, expect, it } from 'vitest';
import { viewFor } from './index.js';
import type { CardId, Game, H2HPlayView } from './index.js';
import { Table, playOut, withRight } from './test-helpers.js';

const nobody = new Set<string>();

function h2hView(game: Game, viewer: string | null): H2HPlayView {
  const play = viewFor(game, viewer, nobody).play;
  if (play === null || play.mode !== 'h2h') throw new Error('not a Head to Head view');
  return play;
}

/** Play Together rounds with the given points each (0, 1, 2, 3, 5, or 6 for a perfect first guess). */
function playRounds(t: Table, points: number[]): void {
  for (const want of points) {
    if (want === 6) t.playH2HRound(5);
    else t.playH2HRound(0, want);
    expect(t.h2h.round.points).toBe(want);
    t.do(t.h2h.round.judge, { type: 'nextRound' });
  }
}

describe('Head to Head, round by round', () => {
  it('starts with the chosen first Judge, and swaps Judge and Guesser every round', () => {
    const t = new Table(51);
    t.start(2, { first: 'p2' });
    expect(t.h2h.players).toEqual(['p2', 'p1']);
    expect(t.h2h.scores).toEqual([0, 0]);
    expect(t.h2h.scoring).toBe('together');
    expect(t.h2h.round).toMatchObject({ index: 0, extra: false, judge: 'p2', guesser: 'p1', phase: 'lens', cards: [] });
    expect(h2hView(t.game, 'p2').you.role).toBe('judge');
    expect(h2hView(t.game, 'p1').you.role).toBe('guesser');
    expect(h2hView(t.game, null).you.role).toBe('spectator');
    expect(h2hView(t.game, 'p1').totalRounds).toBe(8);

    const judges: string[] = [];
    for (let i = 0; i < 8; i++) {
      judges.push(t.h2h.round.judge);
      expect(t.h2h.round.guesser).not.toBe(t.h2h.round.judge);
      t.playH2HRound(1);
      t.do('p1', { type: 'nextRound' });
    }
    expect(judges).toEqual(['p2', 'p1', 'p2', 'p1', 'p2', 'p1', 'p2', 'p1']);
    expect(t.game.status).toBe('finished');
  });

  it('has no heart token and no power tokens', () => {
    const t = new Table(52);
    t.start(2);
    expect(t.refuse('p1', { type: 'flip' })).toBe("There's no heart token in Head to Head. Every round is a Love It round.");
    expect(t.refuse('p2', { type: 'mulligan' })).toBe('There are no power tokens in Head to Head.');
    expect(t.refuse('p2', { type: 'doubleDown' })).toBe('There are no power tokens in Head to Head.');
    expect(t.refuse('p2', { type: 'pick', cards: [1] })).toMatch(/nothing to pick in Head to Head/);
  });

  it('walks through Lens, Deal, Lock in, Guess, Count, Second guess, and Reveal', () => {
    const t = new Table(53);
    t.start(2);

    // Lens: the Judge draws two and picks one. Then 5 cards are dealt face up.
    const options = t.h2h.round.lensOptions;
    expect(options).toHaveLength(2);
    expect(t.refuse('p2', { type: 'chooseLens', lens: options[0] as number })).toBe('Only the Judge can do that.');
    const other = [0, 1, 2].find((lens) => !options.includes(lens)) as number;
    expect(t.refuse('p1', { type: 'chooseLens', lens: other })).toBe('Pick one of the Lens cards you drew.');
    expect(t.refuse('p1', { type: 'lock', order: [] })).toBe("It isn't time to lock in your order.");
    t.do('p1', { type: 'chooseLens', lens: options[1] as number });
    const cards = t.h2h.round.cards;
    expect(cards).toHaveLength(5);
    expect(new Set(cards).size).toBe(5);
    expect(t.h2h.round).toMatchObject({ phase: 'lock', lens: options[1], guess: cards });
    expect(t.h2h.deck).toHaveLength(295);
    expect(t.refuse('p1', { type: 'chooseLens', lens: options[0] as number })).toBe("It isn't time to pick a Lens.");

    // Lock in: only the Judge, and only a full order.
    const order = [cards[3], cards[0], cards[4], cards[1], cards[2]] as CardId[];
    expect(t.refuse('p2', { type: 'lock', order })).toBe('Only the Judge can do that.');
    const wrong = 'Your order needs every card in the row, each one once.';
    expect(t.refuse('p1', { type: 'lock', order: order.slice(0, 4) })).toBe(wrong);
    expect(t.refuse('p1', { type: 'lock', order: [...order.slice(0, 4), order[0] as number] })).toBe(wrong);
    expect(t.refuse('p2', { type: 'setGuess', order })).toBe("It isn't time to guess.");
    expect(t.refuse('p2', { type: 'submitGuess' })).toBe("It isn't time to guess.");
    t.do('p1', { type: 'lock', order });
    expect(t.h2h.round.phase).toBe('guess');
    expect(t.refuse('p1', { type: 'lock', order: cards })).toBe('Your order is already locked in.');

    // Guess: only the Guesser.
    const first = withRight(order, 2);
    expect(t.refuse('p1', { type: 'setGuess', order: first })).toBe('Only the Guesser can do that.');
    expect(t.refuse('p1', { type: 'submitGuess' })).toBe('Only the Guesser can do that.');
    expect(t.refuse('p2', { type: 'setGuess', order: first.slice(1) })).toBe('Your guess needs every card in the row, each one once.');
    expect(t.refuse('p1', { type: 'reveal', all: true })).toBe("It isn't time for the Reveal.");
    t.do('p2', { type: 'setGuess', order: first });
    t.do('p2', { type: 'submitGuess' });

    // Count: how many, not which ones.
    expect(t.h2h.round).toMatchObject({ phase: 'second', firstGuess: first, firstCount: 2, secondCount: null, points: null });
    expect(h2hView(t.game, 'p2').round).toMatchObject({ firstCount: 2, judgeOrder: null });

    // Second guess: rearrange freely, or leave the row alone.
    const second = withRight(order, 3);
    t.do('p2', { type: 'setGuess', order: second });
    t.do('p2', { type: 'submitGuess' });
    expect(t.h2h.round).toMatchObject({ phase: 'reveal', firstCount: 2, secondCount: 3, perfect: false, points: null });
    expect(t.h2h.scores).toEqual([0, 0]);
    expect(h2hView(t.game, 'p2').round).toMatchObject({ secondCount: 3, judgeOrder: null });
    expect(t.refuse('p2', { type: 'setGuess', order: first })).toBe("It isn't time to guess.");

    // Reveal: the Judge shows the real order. The Guesser scores 1 per card right on the second count.
    expect(t.refuse('p2', { type: 'reveal', all: true })).toBe('Only the Judge can do that.');
    expect(t.refuse('p1', { type: 'nextRound' })).toBe("This round isn't finished yet.");
    t.do('p1', { type: 'reveal', all: true });
    expect(t.h2h.round).toMatchObject({ phase: 'scored', points: 3 });
    expect(t.h2h.scores).toEqual([0, 3]);
    expect(h2hView(t.game, 'p2').round.judgeOrder).toEqual(order);

    // Reset: the 5 cards and both Lens cards are discarded, and the roles swap.
    t.do('p1', { type: 'nextRound' });
    expect(t.h2h.history).toHaveLength(1);
    expect(t.h2h.discard.slice().sort()).toEqual(cards.slice().sort());
    expect(t.h2h.lensDiscard.slice().sort()).toEqual(options.slice().sort());
    expect(t.h2h.round).toMatchObject({ index: 1, judge: 'p2', guesser: 'p1', phase: 'lens' });
    expect(t.h2h.round.lensOptions).toHaveLength(2);
  });

  it('scores a perfect first guess 6 and skips the second guess', () => {
    const t = new Table(54);
    t.start(2);
    t.do('p1', { type: 'chooseLens', lens: t.h2h.round.lensOptions[0] as number });
    const order = t.h2h.round.cards.slice().reverse();
    t.do('p1', { type: 'lock', order });
    t.do('p2', { type: 'setGuess', order });
    t.do('p2', { type: 'submitGuess' });
    expect(t.h2h.round).toMatchObject({ phase: 'reveal', firstCount: 5, secondCount: 5, perfect: true });
    expect(t.refuse('p2', { type: 'setGuess', order })).toBe("It isn't time to guess.");
    t.do('p1', { type: 'reveal', all: false });
    expect(t.h2h.round).toMatchObject({ phase: 'scored', points: 6, perfect: true });
    expect(t.h2h.scores).toEqual([0, 6]);
  });

  it('scores 5, with no bonus, for getting all five on the second guess', () => {
    const t = new Table(55);
    t.start(2);
    t.playH2HRound(3, 5);
    expect(t.h2h.round).toMatchObject({ firstCount: 3, secondCount: 5, perfect: false, points: 5 });
    expect(t.h2h.scores).toEqual([0, 5]);
  });

  it('counts whatever the Guesser leaves on the table, even if they change nothing', () => {
    const t = new Table(56);
    t.start(2);
    t.do('p1', { type: 'chooseLens', lens: t.h2h.round.lensOptions[0] as number });
    const order = withRight(t.h2h.round.cards, 1);
    t.do('p1', { type: 'lock', order });
    // The Guesser submits the row as dealt, twice.
    t.do('p2', { type: 'submitGuess' });
    expect(t.h2h.round).toMatchObject({ phase: 'second', firstCount: 1 });
    t.do('p2', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    expect(t.h2h.round).toMatchObject({ secondCount: 1, points: 1 });
  });

  it('lets the Judge or the host start the next round', () => {
    const t = new Table(57);
    t.start(2, { first: 'p2' });
    t.playH2HRound(2);
    // p2 is the Judge and p1 is the host: both may.
    t.do('p2', { type: 'nextRound' });
    t.playH2HRound(2);
    // Now p1 is the Judge and the host, so p2 may not.
    expect(t.refuse('p2', { type: 'nextRound' })).toBe('Only the Judge or the host can start the next round.');
    t.do('p1', { type: 'nextRound' });
    expect(t.h2h.round.index).toBe(2);
  });

  it('uses Lens cards even if the casual option was left on from a bigger game', () => {
    const t = new Table(58);
    t.start(2, { casual: true });
    expect(t.h2h.round.phase).toBe('lens');
    expect(t.h2h.round.lensOptions).toHaveLength(2);
  });
});

describe('Together', () => {
  const games: { points: number[]; total: number; verdict: string; bandIndex: number }[] = [
    { points: [0, 0, 0, 0, 0, 0, 0, 0], total: 0, verdict: 'Do You Even Know Me?', bandIndex: 0 },
    { points: [5, 5, 0, 0, 0, 0, 0, 0], total: 10, verdict: 'Do You Even Know Me?', bandIndex: 0 },
    { points: [5, 5, 1, 0, 0, 0, 0, 0], total: 11, verdict: 'Roommates', bandIndex: 1 },
    { points: [5, 5, 5, 0, 0, 0, 0, 0], total: 15, verdict: 'Roommates', bandIndex: 1 },
    { points: [6, 5, 5, 0, 0, 0, 0, 0], total: 16, verdict: 'Best Friends', bandIndex: 2 },
    { points: [5, 5, 5, 5, 0, 0, 0, 0], total: 20, verdict: 'Best Friends', bandIndex: 2 },
    { points: [6, 5, 5, 5, 0, 0, 0, 0], total: 21, verdict: 'Old Married Couple', bandIndex: 3 },
    { points: [6, 6, 5, 5, 5, 0, 0, 0], total: 27, verdict: 'Old Married Couple', bandIndex: 3 },
    { points: [6, 6, 6, 5, 5, 0, 0, 0], total: 28, verdict: 'Basically the Same Person', bandIndex: 4 },
    { points: [6, 6, 6, 6, 6, 6, 6, 6], total: 48, verdict: 'Basically the Same Person', bandIndex: 4 },
  ];

  for (const want of games) {
    it(`reads a combined ${want.total} as "${want.verdict}"`, () => {
      const t = new Table(60 + want.total);
      t.start(2);
      playRounds(t, want.points.slice(0, 7));
      expect(t.game.status).toBe('playing');
      expect(t.h2h.result).toBeNull();
      playRounds(t, want.points.slice(7));
      expect(t.game.status).toBe('finished');
      expect(t.h2h.scores[0] + t.h2h.scores[1]).toBe(want.total);
      expect(t.h2h.result).toEqual({ scoring: 'together', total: want.total, verdict: want.verdict, bandIndex: want.bandIndex });
      expect(h2hView(t.game, null).result).toEqual(t.h2h.result);
      // Eight rounds, no more: the last one stays on the table, and isn't repeated in the history.
      expect(t.h2h.round.index).toBe(7);
      expect(t.h2h.history).toHaveLength(7);
      expect(t.refuse('p1', { type: 'nextRound' })).toBe('This game is over.');
    });
  }

  it('never plays extra rounds, whatever the two scores are', () => {
    const t = new Table(59);
    t.start(2);
    playRounds(t, [3, 3, 3, 3, 3, 3, 3, 3]);
    expect(t.h2h.scores).toEqual([12, 12]);
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toMatchObject({ scoring: 'together', total: 24, verdict: 'Old Married Couple' });
  });
});

describe('Versus', () => {
  it('gives the win to the higher total after 8 rounds', () => {
    const t = new Table(71);
    t.start(2, { versus: true });
    expect(t.h2h.scoring).toBe('versus');
    // p2 guesses in rounds 1, 3, 5, 7. p1 guesses in rounds 2, 4, 6, 8.
    playRounds(t, [5, 1, 5, 1, 5, 1, 5, 1]);
    expect(t.h2h.scores).toEqual([4, 20]);
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: ['p2'] });
    expect(t.h2h.history).toHaveLength(7);
  });

  it('plays one more round each when tied, and both guess even if the first one breaks the tie', () => {
    const t = new Table(72);
    t.start(2, { versus: true });
    playRounds(t, [2, 2, 2, 2, 2, 2, 2, 2]);
    expect(t.h2h.scores).toEqual([8, 8]);
    expect(t.game.status).toBe('playing');
    expect(t.h2h.result).toBeNull();
    expect(t.h2h.round).toMatchObject({ index: 8, extra: true, judge: 'p1', guesser: 'p2', phase: 'lens' });
    expect(h2hView(t.game, 'p1').totalRounds).toBe(8);

    // p2 guesses and pulls ahead. p1 still gets a turn to guess.
    playRounds(t, [3]);
    expect(t.h2h.scores).toEqual([8, 11]);
    expect(t.game.status).toBe('playing');
    expect(t.h2h.round).toMatchObject({ index: 9, extra: true, judge: 'p2', guesser: 'p1' });
    playRounds(t, [5]);
    expect(t.h2h.scores).toEqual([13, 11]);
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: ['p1'] });
    expect(t.h2h.history).toHaveLength(9);
    expect(t.h2h.history.filter((round) => round.extra)).toHaveLength(1);
    expect(t.h2h.round.extra).toBe(true);
  });

  it('keeps going a pair at a time while tied, up to 3 extra pairs, then shares the win', () => {
    const t = new Table(73);
    t.start(2, { versus: true });
    playRounds(t, [1, 1, 1, 1, 1, 1, 1, 1]);
    for (let pair = 1; pair <= 3; pair++) {
      expect(t.game.status).toBe('playing');
      expect(t.h2h.round.index).toBe(8 + (pair - 1) * 2);
      playRounds(t, [2, 2]);
    }
    expect(t.h2h.scores).toEqual([10, 10]);
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: ['p1', 'p2'] });
    expect(t.h2h.round.index).toBe(13);
  });

  it('can be won in the second extra pair', () => {
    const t = new Table(74);
    t.start(2, { versus: true });
    playRounds(t, [0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    expect(t.game.status).toBe('playing');
    playRounds(t, [0, 2]);
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: ['p1'] });
  });

  it('takes the perfect-first-guess path to a win', () => {
    const t = new Table(75);
    t.start(2, { versus: true });
    // p2 nails round 1 on the first guess: 6 points, no second guess.
    t.playH2HRound(5);
    expect(t.h2h.round).toMatchObject({ perfect: true, firstCount: 5, points: 6 });
    expect(t.h2h.round.firstGuess).toEqual(t.h2h.round.judgeOrder);
    t.do('p1', { type: 'nextRound' });
    playRounds(t, [5, 5, 5, 5, 5, 5, 5]);
    expect(t.h2h.scores).toEqual([20, 21]);
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: ['p2'] });
  });
});

describe('Head to Head, played out at random', () => {
  it('always ends, with every card and Lens card accounted for', () => {
    for (const versus of [false, true]) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const t = new Table(80 + seed);
        t.start(2, { versus, first: seed % 2 === 0 ? 'p1' : 'p2' });
        playOut(t, (game) => {
          const play = game.play;
          if (play === null || play.mode !== 'h2h') throw new Error('not Head to Head');
          const cards = [...play.deck, ...play.discard, ...play.round.cards];
          expect(cards).toHaveLength(300);
          expect(new Set(cards).size).toBe(300);
          const lens = [...play.lensDeck, ...play.lensDiscard, ...play.round.lensOptions];
          expect(lens).toHaveLength(96);
          expect(new Set(lens).size).toBe(96);
          expect(play.history).toHaveLength(play.round.index);
          const points = [...play.history, play.round].reduce((sum, round) => sum + (round.points ?? 0), 0);
          expect(play.scores[0] + play.scores[1]).toBe(points);
        });
        expect(t.game.status).toBe('finished');
        const rounds = t.h2h.round.index + 1;
        if (versus) {
          expect(rounds).toBeGreaterThanOrEqual(8);
          expect(rounds % 2).toBe(0);
          expect(rounds).toBeLessThanOrEqual(14);
        } else {
          expect(rounds).toBe(8);
        }
      }
    }
  });
});
