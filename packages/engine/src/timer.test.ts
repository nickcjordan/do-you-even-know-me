// The timer on the table's guess (Standard and Team Play). "Start the one-minute timer.
// Everyone else arranges the cards in the order they think you chose, lowest to highest. When
// time's up, the row stays as it is."

import { describe, expect, it } from 'vitest';
import { applyCommand, DEFAULT_RULES, viewFor } from './index.js';
import type { CardId, Game, Rules, StandardPlay, StandardPlayView } from './index.js';
import { guessSecondsOf } from './rules.js';
import { TIME_UP_GRACE_MS } from './standard.js';
import { Table, playOut } from './test-helpers.js';

const nobody = new Set<string>();

const TIMES_UP = 'Time’s up. The row stays as it is.';
const STILL_TIME = 'The table still has time.';
const LOCKED = "The table's guess is already locked in.";
const NOT_YET = "It isn't time for the table's guess.";
const NOT_UNDERSTOOD = "That isn't something you can do here.";

function stdView(game: Game, viewer: string | null): StandardPlayView {
  const play = viewFor(game, viewer, nobody).play;
  if (play === null || play.mode === 'h2h') throw new Error('not a Standard view');
  return play;
}

/** The Judge locks the row as dealt, which is what starts the timer. Returns the row. */
function judgeLocks(t: Table): CardId[] {
  t.toLock();
  const row = t.std.round.row as CardId[];
  t.do(t.judge(), { type: 'lock', order: row });
  return row;
}

/** Two neighbors swapped: a move the table might make. */
function swapped(row: CardId[]): CardId[] {
  return [row[1], row[0], ...row.slice(2)] as CardId[];
}

/** A game as it was stored before the timer: its rules have no number for it. */
function withoutTheNumber(t: Table): void {
  t.edit((game) => {
    delete (game.rules as Partial<Rules>).guessSeconds;
  });
}

describe('the printed rule', () => {
  it('is one minute', () => {
    expect(DEFAULT_RULES.guessSeconds).toBe(60);
  });
});

describe('the timer on the table’s guess', () => {
  it('starts when the Judge locks in, and runs for the game’s number of seconds', () => {
    const t = new Table(5);
    t.start(4);
    t.toLock();
    // No clock is running while the Judge decides.
    expect(t.std.round.guessEndsAt).toBeNull();
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();

    t.do('p1', { type: 'lock', order: t.std.round.row as CardId[] });
    expect(t.std.round.phase).toBe('guess');
    // `t.now` is the time of the lock: the timer runs from there.
    expect(t.std.round.guessEndsAt).toBe(t.now + 60_000);
    // Everyone is told when it ends: the players, the Judge, and a device that only watches.
    for (const viewer of ['p1', 'p2', 'p3', 'p4', null]) {
      expect(stdView(t.game, viewer).round.guessEndsAt).toBe(t.now + 60_000);
    }
  });

  it('follows the house rule', () => {
    const t = new Table(5);
    t.seat(4);
    t.do('p1', { type: 'setRules', rules: { guessSeconds: 150 } });
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    judgeLocks(t);
    expect(t.std.round.guessEndsAt).toBe(t.now + 150_000);
  });

  it('lets the table move cards until the time is up, and not after', () => {
    const t = new Table(5);
    t.start(4);
    const row = judgeLocks(t);
    const endsAt = t.std.round.guessEndsAt as number;

    // The last moment there is.
    t.now = endsAt - 1001;
    t.do('p2', { type: 'setGuess', order: swapped(row) });
    expect(t.std.round.guess).toEqual(swapped(row));

    // `refuse` runs the command one ms after `t.now`: here, right on the end.
    t.now = endsAt - 1;
    expect(t.refuse('p3', { type: 'setGuess', order: row })).toBe(TIMES_UP);
    t.now = endsAt + 30_000;
    expect(t.refuse('p3', { type: 'setGuess', order: row })).toBe(TIMES_UP);
    // The row stays as it is.
    expect(t.std.round.guess).toEqual(swapped(row));
    expect(t.std.round.phase).toBe('guess');
  });

  it('still lets the table lock its guess by hand, early or after the time', () => {
    const early = new Table(5);
    early.start(4);
    judgeLocks(early);
    early.do('p2', { type: 'submitGuess' });
    expect(early.std.round).toMatchObject({ phase: 'reveal', guessLocked: true });

    const late = new Table(5);
    late.start(4);
    const row = judgeLocks(late);
    late.now = (late.std.round.guessEndsAt as number) + 5000;
    late.do('p2', { type: 'submitGuess' });
    expect(late.std.round).toMatchObject({ phase: 'reveal', guessLocked: true, guess: row });
  });

  it('is gone from the view once the guess is locked, and from the round’s history', () => {
    const t = new Table(5);
    t.start(4);
    judgeLocks(t);
    t.do('p2', { type: 'submitGuess' });
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();
    t.do('p1', { type: 'reveal', all: true });
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();
    t.do('p1', { type: 'nextRound' });
    expect(stdView(t.game, 'p2').history[0]?.guessEndsAt).toBeNull();
    // The new round starts with no clock.
    expect(t.std.round.guessEndsAt).toBeNull();
  });
});

describe('timeUp', () => {
  it('is refused while the table still has time', () => {
    const t = new Table(5);
    t.start(4);
    const row = judgeLocks(t);
    const endsAt = t.std.round.guessEndsAt as number;

    expect(t.refuse('p2', { type: 'timeUp' })).toBe(STILL_TIME);
    expect(t.refuse('p1', { type: 'timeUp' })).toBe(STILL_TIME);
    // One ms short of the grace a device is given for rounding.
    t.now = endsAt - TIME_UP_GRACE_MS - 2;
    expect(t.refuse('p2', { type: 'timeUp' })).toBe(STILL_TIME);
    expect(t.std.round).toMatchObject({ phase: 'guess', guessLocked: false, guess: row });
  });

  it('locks the guess as it lies when a player’s device sends it on time', () => {
    const t = new Table(5);
    t.start(4);
    const row = judgeLocks(t);
    t.do('p3', { type: 'setGuess', order: swapped(row) });

    t.now = (t.std.round.guessEndsAt as number) - 1000;
    t.do('p2', { type: 'timeUp' });
    // Exactly what `submitGuess` does.
    expect(t.std.round).toMatchObject({ phase: 'reveal', guessLocked: true, guess: swapped(row), revealed: 0 });
    expect(t.game.log[t.game.log.length - 1]).toEqual({ at: t.now, by: 'p2', command: { type: 'timeUp' } });

    // Every other phone sends it too. They are turned down, and nothing changes.
    expect(t.refuse('p3', { type: 'timeUp' })).toBe(LOCKED);
    expect(t.refuse('p1', { type: 'timeUp' })).toBe(LOCKED);
    // The Reveal still waits for the Judge.
    t.do('p1', { type: 'reveal', all: true });
    expect(t.std.round.phase).toBe('scored');
  });

  it('is accepted inside the small grace before the end', () => {
    const t = new Table(5);
    t.start(4);
    judgeLocks(t);
    // `do` runs the command a second after `t.now`: here, right at the start of the grace.
    t.now = (t.std.round.guessEndsAt as number) - TIME_UP_GRACE_MS - 1000;
    t.do('p4', { type: 'timeUp' });
    expect(t.std.round.phase).toBe('reveal');
  });

  it('is accepted from the Judge, who can’t touch the guess any other way', () => {
    const t = new Table(5);
    t.start(4);
    const row = judgeLocks(t);
    t.now = t.std.round.guessEndsAt as number;
    expect(t.refuse('p1', { type: 'submitGuess' })).toBe("The Judge sits out the table's guess.");
    t.do('p1', { type: 'timeUp' });
    expect(t.std.round).toMatchObject({ phase: 'reveal', guessLocked: true, guess: row });
  });

  it('is accepted from a teammate who is sitting out, in Team Play', () => {
    const t = new Table(32);
    t.seat(8);
    // Teams fill evenly as people join: p1+p5, p2+p6, p3+p7, p4+p8.
    t.do('p1', { type: 'setFirstJudge', playerId: 'p6' });
    t.do('p1', { type: 'start' });
    const row = judgeLocks(t);
    expect(stdView(t.game, 'p2').you.role).toBe('sittingOut');
    expect(t.std.round.guessEndsAt).toBe(t.now + 60_000);

    expect(t.refuse('p2', { type: 'timeUp' })).toBe(STILL_TIME);
    t.now = t.std.round.guessEndsAt as number;
    expect(t.refuse('p2', { type: 'submitGuess' })).toBe("Your teammate is the Judge, so you're sitting out this round.");
    t.do('p2', { type: 'timeUp' });
    expect(t.std.round).toMatchObject({ phase: 'reveal', guessLocked: true, guess: row });
  });

  it('is only for a table’s guess that is open', () => {
    const t = new Table(5);
    t.seat(4);
    // In the lobby there is no game to time.
    expect(t.refuse('p1', { type: 'timeUp' })).toBe("The game hasn't started yet.");
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    expect(t.refuse('p2', { type: 'timeUp' })).toBe(NOT_YET);
    t.toLock();
    expect(t.refuse('p2', { type: 'timeUp' })).toBe(NOT_YET);
    // Only someone in the game.
    expect(t.refuse('stranger', { type: 'timeUp' })).toBe("You're not in this game.");
    expect(t.refuse(null, { type: 'timeUp' })).toBe("You're not in this game.");
  });

  it('isn’t a Head to Head move: the Guesser has no timer', () => {
    const t = new Table(3);
    t.start(2);
    const round = t.h2h.round;
    t.do(round.judge, { type: 'chooseLens', lens: round.lensOptions[0] as number });
    t.do(round.judge, { type: 'lock', order: t.h2h.round.cards });
    expect(t.h2h.round.phase).toBe('guess');
    t.now += 600_000;
    expect(t.refuse(round.guesser, { type: 'timeUp' })).toBe(NOT_UNDERSTOOD);
    expect(t.refuse(round.judge, { type: 'timeUp' })).toBe(NOT_UNDERSTOOD);
    // Ten minutes on, the Guesser can still move a card.
    t.do(round.guesser, { type: 'setGuess', order: t.h2h.round.cards.slice().reverse() });
  });
});

describe('a game with the timer turned off', () => {
  function start(): Table {
    const t = new Table(5);
    t.seat(4);
    t.do('p1', { type: 'setRules', rules: { guessSeconds: 0 } });
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    return t;
  }

  it('never starts a clock, never closes the guess, and takes no timeUp', () => {
    const t = start();
    const row = judgeLocks(t);
    expect(t.std.round.guessEndsAt).toBeNull();
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();

    // An hour later the table is still at it.
    t.now += 3_600_000;
    t.do('p2', { type: 'setGuess', order: swapped(row) });
    expect(t.refuse('p2', { type: 'timeUp' })).toBe('This game has no timer on the table’s guess.');
    expect(t.refuse('p1', { type: 'timeUp' })).toBe('This game has no timer on the table’s guess.');
    expect(t.std.round.phase).toBe('guess');
    t.do('p3', { type: 'submitGuess' });
    expect(t.std.round).toMatchObject({ phase: 'reveal', guess: swapped(row) });
  });
});

describe('the tiebreak round', () => {
  it('has no table’s guess, so it has no timer', () => {
    const t = new Table(22);
    t.start(4);
    for (;;) {
      t.playRound();
      if (t.std.round.index === t.std.judgeOrder.length - 1) break;
      t.do(t.judge(), { type: 'nextRound' });
    }
    t.edit((game) => {
      const play = game.play as StandardPlay;
      [30, 30, 10, 5].forEach((score, i) => ((play.seats[i] as { score: number }).score = score));
    });
    t.do('p1', { type: 'nextRound' });
    expect(t.std.round.tiebreak).toBe(true);

    t.toLock();
    t.do(t.judge(), { type: 'lock', order: t.std.round.row as CardId[] });
    // Straight to the Reveal, with no clock.
    expect(t.std.round.phase).toBe('reveal');
    expect(t.std.round.guessEndsAt).toBeNull();
    expect(stdView(t.game, 'p1').round.guessEndsAt).toBeNull();
    t.now += 600_000;
    expect(t.refuse('p1', { type: 'timeUp' })).toBe("There's no table's guess in the tiebreak round.");
  });
});

describe('a game stored before the timer', () => {
  it('reads a missing number as the printed one in the lobby, and as no timer once it is playing', () => {
    const rules = { ...DEFAULT_RULES } as Partial<Rules>;
    delete rules.guessSeconds;
    const stored = rules as Rules;
    expect(guessSecondsOf({ status: 'lobby', rules: stored })).toBe(60);
    expect(guessSecondsOf({ status: 'playing', rules: stored })).toBe(0);
    expect(guessSecondsOf({ status: 'finished', rules: stored })).toBe(0);
    // A number that is there is the number, whatever the game is doing.
    for (const status of ['lobby', 'playing', 'finished'] as const) {
      expect(guessSecondsOf({ status, rules: { ...DEFAULT_RULES, guessSeconds: 90 } })).toBe(90);
      expect(guessSecondsOf({ status, rules: { ...DEFAULT_RULES, guessSeconds: 0 } })).toBe(0);
    }
  });

  it('in the lobby, starts on the printed minute, and keeps the number from then on', () => {
    const t = new Table(5);
    t.seat(4);
    withoutTheNumber(t);
    // A phone is always given a number.
    expect(viewFor(t.game, 'p1', nobody).rules.guessSeconds).toBe(60);

    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    // Not written yet: only `start` does that.
    expect('guessSeconds' in t.game.rules).toBe(false);
    t.do('p1', { type: 'start' });
    expect(t.game.rules.guessSeconds).toBe(60);
    expect(t.game.rules).toEqual(DEFAULT_RULES);

    judgeLocks(t);
    expect(t.std.round.guessEndsAt).toBe(t.now + 60_000);
  });

  it('in the lobby, can still have its house rules changed', () => {
    const t = new Table(5);
    t.seat(4);
    withoutTheNumber(t);
    t.do('p1', { type: 'setRules', rules: { handSize: 7 } });
    expect(t.game.rules).toEqual({ ...DEFAULT_RULES, handSize: 7 });

    withoutTheNumber(t);
    t.do('p1', { type: 'setRules', rules: { guessSeconds: 30 } });
    expect(t.game.rules.guessSeconds).toBe(30);
  });

  it('writes the number for Head to Head too, where nothing reads it', () => {
    const t = new Table(5);
    t.seat(2);
    withoutTheNumber(t);
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    expect(t.game.rules).toEqual(DEFAULT_RULES);
  });

  it('already playing, goes on with no timer', () => {
    const t = new Table(5);
    t.start(4);
    withoutTheNumber(t);
    expect(viewFor(t.game, 'p1', nobody).rules.guessSeconds).toBe(0);

    const row = judgeLocks(t);
    expect(t.std.round.guessEndsAt).toBeNull();
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();
    t.now += 3_600_000;
    t.do('p2', { type: 'setGuess', order: swapped(row) });
    expect(t.refuse('p2', { type: 'timeUp' })).toBe('This game has no timer on the table’s guess.');
    // Nothing writes a number into a game that is under way.
    expect('guessSeconds' in t.game.rules).toBe(false);
  });

  it('caught in the middle of a guess, has a round with no end time, and takes moves as before', () => {
    const t = new Table(5);
    t.start(4);
    const row = judgeLocks(t);
    // As that round was stored: no number in the rules, and no `guessEndsAt` on the round.
    t.edit((game) => {
      delete (game.rules as Partial<Rules>).guessSeconds;
      delete (game.play as StandardPlay).round.guessEndsAt;
    });
    expect(stdView(t.game, 'p2').round.guessEndsAt).toBeNull();
    t.now += 3_600_000;
    t.do('p2', { type: 'setGuess', order: swapped(row) });
    t.do('p3', { type: 'submitGuess' });
    expect(t.std.round.phase).toBe('reveal');
  });

  it('once it is over, gives the room the printed minute when it plays again', () => {
    const t = new Table(7);
    t.start(3);
    withoutTheNumber(t);
    playOut(t);
    expect(t.game.status).toBe('finished');
    expect('guessSeconds' in t.game.rules).toBe(false);

    t.do('p1', { type: 'playAgain' });
    expect(viewFor(t.game, 'p1', nobody).rules.guessSeconds).toBe(60);
    t.do('p1', { type: 'start' });
    expect(t.game.rules.guessSeconds).toBe(60);
    judgeLocks(t);
    expect(t.std.round.guessEndsAt).toBe(t.now + 60_000);
  });
});

describe('the engine’s own clock', () => {
  it('is the command’s time and nothing else: the same commands at the same times give the same game', () => {
    const play = (): Game => {
      const t = new Table(5);
      t.start(4);
      const row = judgeLocks(t);
      t.do('p2', { type: 'setGuess', order: swapped(row) });
      t.now = (t.std.round.guessEndsAt as number) + 10;
      t.do('p4', { type: 'timeUp' });
      return t.game;
    };
    expect(play()).toEqual(play());
  });

  it('never changes the game it is given', () => {
    const t = new Table(5);
    t.start(4);
    judgeLocks(t);
    const before = JSON.stringify(t.game);
    const at = t.std.round.guessEndsAt as number;
    const result = applyCommand(t.game, 'p2', { type: 'timeUp' }, { now: at, random: t.random });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(t.game)).toBe(before);
  });
});
