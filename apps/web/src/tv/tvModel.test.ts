import type { GameView, H2HPlayView, StandardPlayView, StandardRoundView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { TestGame } from '../game/testGame';
import {
  MOST_NAMES_SHOWN,
  h2hWinnerTitle,
  lobbyShape,
  revealSlots,
  roundGain,
  roundLabel,
  rowShape,
  scoredCards,
  standardWinnerTitle,
  standings,
  tableMark,
  tvLinkFrom,
  tvPath,
  waitingLine,
  waitingNames,
  winnerTitle,
} from './tvModel';

function standardPlay(view: GameView): StandardPlayView {
  if (view.play === null || view.play.mode === 'h2h') throw new Error('not a Standard or Team Play game');
  return view.play;
}

function h2hPlay(view: GameView): H2HPlayView {
  if (view.play === null || view.play.mode !== 'h2h') throw new Error('not a Head to Head game');
  return view.play;
}

describe('waitingLine', () => {
  it('follows a Standard round from the flip to the scores, as a spectator sees it', () => {
    const t = new TestGame(4);
    const line = () => waitingLine(t.view(null));

    expect(line()).toBe('Waiting for P1 to flip the heart token.');
    t.do('p1', { type: 'flip' });
    expect(line()).toBe('Waiting for P1 to pick a Lens.');
    t.do('p1', { type: 'chooseLens', lens: t.standard().round.lensOptions[0] ?? 0 });
    expect(line()).toBe('Waiting for P2, P3, and P4 to pick.');
    t.pick(1);
    t.pick(3);
    expect(line()).toBe('Waiting for P3 to pick.');
    t.pick(2);
    expect(line()).toBe('P1 is deciding their order. Nobody talks about the cards until P1 locks in.');
    t.lock();
    expect(line()).toBe('The table is putting the cards in the order they think P1 chose.');
    t.do('p2', { type: 'submitGuess' });
    expect(line()).toBe('P1 is showing their real order.');
    t.do('p1', { type: 'reveal', all: true });
    // P1 is the Judge and the host, so there is nobody else to name.
    expect(line()).toBe('Waiting for P1 to keep things moving.');
  });

  it('names the host too when the Judge is someone else', () => {
    const t = new TestGame(3);
    t.toPick();
    t.allPick();
    t.lock();
    t.do('p2', { type: 'submitGuess' });
    t.do('p1', { type: 'reveal', all: true });
    t.do('p1', { type: 'nextRound' });
    t.toPick();
    t.allPick();
    t.lock();
    t.do('p3', { type: 'submitGuess' });
    t.do(t.judge, { type: 'reveal', all: true });
    expect(t.judge).toBe('p2');
    expect(waitingLine(t.view(null))).toBe('Waiting for P2 or P1 to keep things moving.');
  });

  it('follows a Head to Head round', () => {
    const t = new TestGame(2);
    const line = () => waitingLine(t.view(null));
    const { judge, guesser } = t.h2h().round;
    const name = (id: string) => (id === 'p1' ? 'P1' : 'P2');

    expect(line()).toBe(`Waiting for ${name(judge)} to pick a Lens.`);
    t.do(judge, { type: 'chooseLens', lens: t.h2h().round.lensOptions[0] ?? 0 });
    expect(line()).toBe(`${name(judge)} is deciding their order. Nobody talks about the cards until ${name(judge)} locks in.`);
    const cards = t.h2h().round.cards;
    t.do(judge, { type: 'lock', order: cards });
    expect(line()).toBe(`${name(guesser)} is putting the cards in the order they think ${name(judge)} chose.`);
    // A first guess with nothing in the right spot, so there is a second guess.
    t.do(guesser, { type: 'setGuess', order: [...cards.slice(1), cards[0] ?? 0] });
    t.do(guesser, { type: 'submitGuess' });
    expect(line()).toBe(`Waiting for ${name(guesser)} to lock in a second guess.`);
    t.do(guesser, { type: 'submitGuess' });
    expect(line()).toBe(`Waiting for ${name(judge)} to show their real order.`);
    t.do(judge, { type: 'reveal', all: true });
    expect(line()).toMatch(/^Waiting for P\d( or P\d)? to keep things moving\.$/);
  });

  it('waits for the first player, then for the host, in the lobby', () => {
    expect(waitingLine(new TestGame(0, { start: false }).view(null))).toBe('Waiting for the first player to join.');
    expect(waitingLine(new TestGame(3, { start: false }).view(null))).toBe('Waiting for P1 to start the game.');
  });

  it('says nothing once the game is over', () => {
    const t = new TestGame(4);
    const over: GameView = { ...t.view(null), status: 'finished' };
    expect(waitingLine(over)).toBeNull();
  });
});

describe('waitingNames', () => {
  it('lists everyone the game is waiting on, with who is away', () => {
    const t = new TestGame(4);
    t.toPick();
    t.away.add('p3');
    expect(waitingNames(t.view(null)).map((p) => [p.name, p.away])).toEqual([
      ['P2', false],
      ['P3', true],
      ['P4', false],
    ]);
  });

  it('keeps to the ones who are away when the whole of a big table is up', () => {
    const t = new TestGame(12);
    t.toPick();
    const everyone = waitingNames(t.view(null));
    // Three teams of three are picking: nine people, too many to list.
    expect(everyone).toEqual([]);
    const play = standardPlay(t.view(null));
    const picking = play.round.playingSeats.flatMap((seat) => play.seats[seat]?.members ?? []);
    expect(picking.length).toBeGreaterThan(MOST_NAMES_SHOWN);
    t.away.add(picking[0] ?? '');
    expect(waitingNames(t.view(null)).map((p) => p.id)).toEqual([picking[0]]);
  });
});

describe('roundLabel', () => {
  it('counts rounds from 1', () => {
    const t = new TestGame(4);
    expect(roundLabel(standardPlay(t.view(null)))).toBe('Round 1 of 8');
    expect(roundLabel(h2hPlay(new TestGame(2).view(null)))).toBe('Round 1 of 8');
  });

  it('names a tiebreak and an extra round', () => {
    const play = standardPlay(new TestGame(4).view(null));
    expect(roundLabel({ ...play, round: { ...play.round, index: 8, tiebreak: true } })).toBe('Tiebreak round');
    const h2h = h2hPlay(new TestGame(2).view(null));
    expect(roundLabel({ ...h2h, round: { ...h2h.round, index: 8, extra: true } })).toBe('Extra round');
  });
});

describe('rowShape', () => {
  it('keeps a short row in one column and splits a long one in two', () => {
    expect(rowShape(2)).toEqual({ columns: 1, rows: 2 });
    expect(rowShape(3)).toEqual({ columns: 1, rows: 3 });
    expect(rowShape(4)).toEqual({ columns: 2, rows: 2 });
    expect(rowShape(5)).toEqual({ columns: 2, rows: 3 });
    expect(rowShape(6)).toEqual({ columns: 2, rows: 3 });
  });

  it('never has no rows', () => {
    expect(rowShape(0)).toEqual({ columns: 1, rows: 1 });
  });
});

describe('lobbyShape', () => {
  it('lists a family in one column, a line each', () => {
    expect(lobbyShape(1)).toEqual({ columns: 1, rows: 1 });
    expect(lobbyShape(8)).toEqual({ columns: 1, rows: 8 });
    expect(lobbyShape(12)).toEqual({ columns: 1, rows: 12 });
  });

  it('goes to two columns for a crowd', () => {
    expect(lobbyShape(13)).toEqual({ columns: 2, rows: 7 });
    expect(lobbyShape(20)).toEqual({ columns: 2, rows: 10 });
  });

  it('never has no rows', () => {
    expect(lobbyShape(0)).toEqual({ columns: 1, rows: 1 });
  });
});

describe('tableMark', () => {
  const guess = [10, 20, 30];

  it('is right when the table had the card in this place', () => {
    expect(tableMark(guess, 20, 1)).toEqual({ right: true, guessedPlace: 2 });
  });

  it('says where the table had it otherwise, counting from 1', () => {
    expect(tableMark(guess, 30, 0)).toEqual({ right: false, guessedPlace: 3 });
  });

  it('copes with a card the guess doesn’t hold, and with no guess at all', () => {
    expect(tableMark(guess, 99, 0)).toEqual({ right: false, guessedPlace: null });
    expect(tableMark(null, 10, 0)).toBeNull();
  });
});

describe('revealSlots', () => {
  function atReveal(): { t: TestGame; round: () => StandardRoundView } {
    const t = new TestGame(4);
    t.toPick();
    t.allPick();
    const row = t.standard().round.row ?? [];
    // The Judge's order is the row backwards; the table leaves the row as it lies.
    t.do('p1', { type: 'lock', order: [...row].reverse() });
    t.do('p2', { type: 'submitGuess' });
    return { t, round: () => standardPlay(t.view(null)).round };
  }

  it('starts with every place hidden, showing what the table guessed there', () => {
    const { t, round } = atReveal();
    const row = t.standard().round.row ?? [];
    const slots = revealSlots(round());
    expect(slots).toHaveLength(row.length);
    expect(slots.every((slot) => slot.card === null && slot.mark === null)).toBe(true);
    expect(slots.map((slot) => slot.tableGuess)).toEqual(row);
  });

  it('shows the Judge’s cards from the lowest up as they are revealed, each marked against the guess', () => {
    const { t, round } = atReveal();
    const row = t.standard().round.row ?? [];
    const order = [...row].reverse();
    t.do('p1', { type: 'reveal', all: false });
    t.do('p1', { type: 'reveal', all: false });
    const slots = revealSlots(round());
    expect(slots.map((slot) => slot.card)).toEqual([order[0], order[1], ...row.slice(2).map(() => null)]);
    // The row has six cards, so reversed, none of the first two sits where the table had it.
    expect(slots[0]?.mark).toEqual({ right: false, guessedPlace: row.length });
    expect(slots[0]?.tableGuess).toBeNull();
    expect(slots[2]?.tableGuess).toBe(row[2]);
  });

  it('has no marks and no guesses in a round without a table’s guess', () => {
    const round = { ...atReveal().round(), guess: null };
    expect(revealSlots(round).every((slot) => slot.mark === null && slot.tableGuess === null)).toBe(true);
  });

  it('is empty before the row is face up', () => {
    const t = new TestGame(4);
    expect(revealSlots(standardPlay(t.view(null)).round)).toEqual([]);
  });
});

describe('scores', () => {
  function scored(): TestGame {
    const t = new TestGame(4);
    t.toPick();
    t.allPick();
    t.lock();
    t.do('p2', { type: 'submitGuess' });
    return t;
  }

  it('gives each seat its points for a scored round, and nothing to the Judge', () => {
    const t = scored();
    expect(roundGain(standardPlay(t.view(null)).round, 1)).toBeNull(); // not scored yet
    t.do('p1', { type: 'reveal', all: true });
    const play = standardPlay(t.view(null));
    expect(roundGain(play.round, 0)).toBeNull();
    for (const seat of [1, 2, 3]) expect(roundGain(play.round, seat)).toBe(play.seats[seat]?.score);
  });

  it('gives no points for a tiebreak round', () => {
    const t = scored();
    t.do('p1', { type: 'reveal', all: true });
    const round = { ...standardPlay(t.view(null)).round, tiebreak: true };
    expect(roundGain(round, 1)).toBeNull();
  });

  it('says who played each card of a scored round, and which the table had right', () => {
    const t = scored();
    t.do('p1', { type: 'reveal', all: true });
    const round = standardPlay(t.view(null)).round;
    const cards = scoredCards(round);
    expect(cards.map((entry) => entry.card)).toEqual(round.judgeOrder);
    // Two cards from each of the three seats that played, none from the Judge's.
    expect(cards.map((entry) => entry.owner).sort()).toEqual([1, 1, 2, 2, 3, 3]);
    // The table left the row as it lay, so a card is right where the Judge's order agrees with the row.
    const row = round.guess ?? [];
    expect(cards.map((entry) => entry.tableRight)).toEqual(cards.map((entry, index) => row[index] === entry.card));
    expect(cards.some((entry) => entry.doubled || entry.top)).toBe(false);
  });

  it('marks a doubled card, and the highest card of a tiebreak', () => {
    const t = scored();
    t.do('p1', { type: 'reveal', all: true });
    const round = standardPlay(t.view(null)).round;
    const last = round.judgeOrder?.[round.judgeOrder.length - 1] ?? 0;
    const doubled = {
      ...round,
      scores: (round.scores ?? []).map((score) => (score.seat === round.owners[last] ? { ...score, doubledCard: last } : score)),
    };
    expect(scoredCards(doubled).map((entry) => entry.doubled)).toEqual([false, false, false, false, false, true]);
    expect(scoredCards({ ...round, tiebreak: true }).map((entry) => entry.top)).toEqual([false, false, false, false, false, true]);
  });

  it('has no owners to give before a round is scored', () => {
    const t = scored();
    t.do('p1', { type: 'reveal', all: false });
    expect(scoredCards(standardPlay(t.view(null)).round).map((entry) => entry.owner)).toEqual([null]);
  });

  it('ranks the seats from the highest total down, ties in table order', () => {
    const play = standardPlay(new TestGame(4).view(null));
    const withScores: StandardPlayView = {
      ...play,
      seats: play.seats.map((seat, index) => ({ ...seat, score: [10, 30, 10, 20][index] ?? 0 })),
      winners: [1],
    };
    expect(standings(withScores).map((s) => [s.name, s.score, s.won])).toEqual([
      ['P2', 30, true],
      ['P4', 20, false],
      ['P1', 10, false],
      ['P3', 10, false],
    ]);
  });
});

describe('winnerTitle', () => {
  it('names one winner', () => {
    expect(winnerTitle(['Ben'], 4)).toBe('Ben wins!');
  });

  it('names the ones who share a win', () => {
    expect(winnerTitle(['Ana', 'Ben'], 4)).toBe('Ana and Ben share the win');
  });

  it('says everyone when all of them share it', () => {
    expect(winnerTitle(['Ana', 'Ben', 'Cleo'], 3)).toBe('Everyone shares the win');
  });

  it('has something to say with no winners at all', () => {
    expect(winnerTitle([], 4)).toBe('That’s the game');
  });

  it('reads the winners off a finished game', () => {
    const play = standardPlay(new TestGame(4).view(null));
    expect(standardWinnerTitle({ ...play, winners: [2] })).toBe('P3 wins!');
    expect(standardWinnerTitle({ ...play, winners: [0, 1, 2, 3] })).toBe('Everyone shares the win');

    const view = new TestGame(2, { versus: true }).view(null);
    const h2h = h2hPlay(view);
    expect(h2hWinnerTitle(view, { ...h2h, result: { scoring: 'versus', winners: ['p2'] } })).toBe('P2 wins!');
    expect(h2hWinnerTitle(view, { ...h2h, result: { scoring: 'versus', winners: ['p1', 'p2'] } })).toBe('Everyone shares the win');
  });
});

describe('the TV link', () => {
  it('is the game’s page with /tv on the end', () => {
    expect(tvPath('WXYZ')).toBe('/game/WXYZ/tv');
    expect(tvLinkFrom('https://example.test/game/WXYZ')).toBe('https://example.test/game/WXYZ/tv');
  });

  it('keeps the password an invite link carries after the #', () => {
    expect(tvLinkFrom('https://example.test/game/WXYZ#k=open%20sesame')).toBe('https://example.test/game/WXYZ/tv#k=open%20sesame');
  });
});
