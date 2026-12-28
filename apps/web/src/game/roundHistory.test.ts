import { DEFAULT_RULES } from '@dykm/engine';
import type { CardId, SeatScore, StandardPlayView, StandardRoundView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { scoredRounds, standardHighlights, tableRead } from './roundHistory';

const RULES = DEFAULT_RULES;

interface Made {
  index: number;
  judge: string;
  order: CardId[];
  guess: CardId[] | null;
  scores?: SeatScore[];
  tiebreak?: boolean;
  phase?: StandardRoundView['phase'];
}

function round({ index, judge, order, guess, scores = [], tiebreak = false, phase = 'scored' }: Made): StandardRoundView {
  return {
    index,
    tiebreak,
    judgeSeat: 0,
    judgePlayer: judge,
    playingSeats: [1, 2],
    cardsEach: 2,
    phase,
    flip: 'love',
    lensOptions: [],
    lens: null,
    pickedSeats: [1, 2],
    mulligans: [],
    doubleDowns: [],
    row: order,
    judgeOrder: order,
    revealedOrder: order,
    guess,
    guessMove: null,
    guessLocked: true,
    guessEndsAt: null,
    owners: {},
    scores,
  };
}

const score = (seat: number, points: number, doubled: { card: CardId; place: number } | null = null): SeatScore => ({
  seat,
  cards: doubled ? [{ card: doubled.card, place: doubled.place, tableRight: false }] : [],
  doubledCard: doubled?.card ?? null,
  points,
});

describe('scoredRounds', () => {
  const play = (current: StandardRoundView, history: StandardRoundView[]) => ({ round: current, history }) as StandardPlayView;
  const first = round({ index: 0, judge: 'a', order: [1, 2], guess: [1, 2] });

  it('leaves out the round in play until its points are in', () => {
    const current = round({ index: 1, judge: 'b', order: [3, 4], guess: [3, 4], phase: 'guess' });
    expect(scoredRounds(play(current, [first]))).toEqual([first]);
  });

  it('adds the round in play once it is scored, as at the end of a game', () => {
    const current = round({ index: 1, judge: 'b', order: [3, 4], guess: [3, 4] });
    expect(scoredRounds(play(current, [first]))).toEqual([first, current]);
  });
});

describe('tableRead', () => {
  it('counts the cards the table put in the Judge’s exact spot', () => {
    expect(tableRead(round({ index: 0, judge: 'a', order: [1, 2, 3, 4], guess: [1, 3, 2, 4] }))).toEqual({ right: 2, of: 4 });
  });

  it('is null for a tiebreak, which has no guess', () => {
    expect(tableRead(round({ index: 8, judge: 'a', order: [1, 2], guess: null, tiebreak: true }))).toBeNull();
  });
});

describe('standardHighlights', () => {
  it('finds nothing in a game with no scored rounds', () => {
    expect(standardHighlights([], RULES)).toEqual({
      bigRound: null,
      bestRead: null,
      surprise: null,
      doubleDown: null,
      bestKnown: null,
      hardest: null,
    });
  });

  it('picks the biggest round, the best read, and the Double Down that added the most', () => {
    const one = round({ index: 0, judge: 'a', order: [1, 2, 3, 4], guess: [2, 1, 3, 4], scores: [score(1, 7), score(2, 9)] });
    const two = round({
      index: 1,
      judge: 'b',
      order: [5, 6, 7, 8],
      guess: [5, 6, 7, 8],
      scores: [score(1, 12, { card: 8, place: 4 }), score(2, 5, { card: 6, place: 2 })],
    });
    const found = standardHighlights([one, two], RULES);
    expect(found.bigRound).toEqual({ round: two, score: two.scores?.[0] });
    expect(found.bestRead).toEqual({ round: two, right: 4, of: 4 });
    // A Double Down adds the card's place once more for each step of the multiplier past 1.
    expect(found.doubleDown).toEqual({ round: two, seat: 1, card: 8, gained: (RULES.doubleDownMultiplier - 1) * 4 });
  });

  it('calls a card a surprise only when the table had it two places or more away', () => {
    const near = round({ index: 0, judge: 'a', order: [1, 2, 3, 4], guess: [2, 1, 4, 3] });
    expect(standardHighlights([near], RULES).surprise).toBeNull();

    const far = round({ index: 1, judge: 'b', order: [5, 6, 7, 8], guess: [8, 6, 7, 5] });
    // Card 5 comes first in the Judge's order, so it is the first card found three places off.
    expect(standardHighlights([near, far], RULES).surprise).toEqual({ round: far, card: 5, guessed: 4, actual: 1, of: 4 });
  });

  it('names the Judge the table read best and worst, over all their rounds', () => {
    const rounds = [
      round({ index: 0, judge: 'a', order: [1, 2, 3, 4], guess: [1, 2, 3, 4] }),
      round({ index: 1, judge: 'b', order: [5, 6, 7, 8], guess: [6, 5, 8, 7] }),
      round({ index: 2, judge: 'a', order: [9, 10, 11, 12], guess: [10, 9, 11, 12] }),
    ];
    const found = standardHighlights(rounds, RULES);
    expect(found.bestKnown).toEqual({ player: 'a', right: 6, of: 8 });
    expect(found.hardest).toEqual({ player: 'b', right: 0, of: 4 });
  });

  it('names nobody when the table read every Judge equally well', () => {
    const rounds = [
      round({ index: 0, judge: 'a', order: [1, 2], guess: [1, 2] }),
      round({ index: 1, judge: 'b', order: [3, 4], guess: [3, 4] }),
    ];
    const found = standardHighlights(rounds, RULES);
    expect(found.bestKnown).toBeNull();
    expect(found.hardest).toBeNull();
  });

  it('leaves tiebreak rounds out', () => {
    const tiebreak = round({ index: 8, judge: 'a', order: [1, 2], guess: null, tiebreak: true, scores: [score(1, 0), score(2, 0)] });
    expect(standardHighlights([tiebreak], RULES).bigRound).toBeNull();
  });
});
