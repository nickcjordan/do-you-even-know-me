import type { GameView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { FIXTURES, GALLERY_NOW } from '../fixtures';
import { TV_FIXTURES } from '../fixtures/tv';
import { barShare, timerWords } from './GuessTimer';
import { TestGame } from './testGame';
import {
  LAST_SECONDS,
  TIME_UP_AGAIN_MS,
  clockOffset,
  clockText,
  guessEndsAt,
  msToNextSecond,
  secondsLeft,
  shareLeft,
  timeUpStep,
  timerState,
} from './useCountdown';

const END = 1_000_000;

describe('clockOffset', () => {
  it('is how far ahead of the phone the server’s clock is', () => {
    expect(clockOffset(5_000, 2_000)).toBe(3_000);
    // A phone that is ahead of the server.
    expect(clockOffset(5_000, 65_000)).toBe(-60_000);
    expect(clockOffset(5_000, 5_000)).toBe(0);
  });

  it('is nothing when the server doesn’t say what its clock reads', () => {
    expect(clockOffset(undefined, 2_000)).toBe(0);
    expect(clockOffset(Number.NaN, 2_000)).toBe(0);
    expect(clockOffset('5000' as unknown as number, 2_000)).toBe(0);
  });
});

describe('secondsLeft', () => {
  it('counts whole seconds the way a kitchen timer shows them', () => {
    expect(secondsLeft(END, END - 60_000)).toBe(60);
    expect(secondsLeft(END, END - 59_999)).toBe(60);
    expect(secondsLeft(END, END - 59_000)).toBe(59);
    expect(secondsLeft(END, END - 1_000)).toBe(1);
    // The last second shows as 1 until it is spent.
    expect(secondsLeft(END, END - 1)).toBe(1);
    expect(secondsLeft(END, END)).toBe(0);
  });

  it('never goes below zero', () => {
    expect(secondsLeft(END, END + 1)).toBe(0);
    expect(secondsLeft(END, END + 90_000)).toBe(0);
  });

  it('is null when there is no timer, or a server from before the timer leaves the time out', () => {
    expect(secondsLeft(null, END)).toBeNull();
    expect(secondsLeft(undefined, END)).toBeNull();
  });
});

describe('how the time reads', () => {
  it('is minutes and two digits of seconds', () => {
    expect([180, 150, 75, 60, 59, 10, 8, 0].map(clockText)).toEqual(['3:00', '2:30', '1:15', '1:00', '0:59', '0:10', '0:08', '0:00']);
    expect(clockText(-3)).toBe('0:00');
  });

  it('says the last seconds and time’s up in words, not by color', () => {
    expect(timerState(60)).toBe('running');
    expect(timerState(LAST_SECONDS + 1)).toBe('running');
    expect(timerState(LAST_SECONDS)).toBe('last');
    expect(timerState(1)).toBe('last');
    expect(timerState(0)).toBe('done');
    expect(timerWords('running')).toBe('left for the table’s guess');
    expect(timerWords('running', true)).toBe('left');
    expect(timerWords('last')).toBe('Last 10 seconds');
    expect(timerWords('done')).toBe('Time’s up');
    expect(timerWords('done', true)).toBe('Time’s up');
  });

  it('shrinks the bar with the time, and empties it exactly at zero', () => {
    expect(shareLeft(60, 60)).toBe(1);
    expect(shareLeft(30, 60)).toBe(0.5);
    expect(shareLeft(0, 60)).toBe(0);
    // Out of range either way, and a game whose rules don't say how long.
    expect(shareLeft(90, 60)).toBe(1);
    expect(shareLeft(-5, 60)).toBe(0);
    expect(shareLeft(20, 0)).toBe(1);
    expect(shareLeft(0, 0)).toBe(0);
    expect(shareLeft(20, undefined as unknown as number)).toBe(1);
    // The bar is drawn a second ahead and glides there, so it arrives as the digits change.
    expect(barShare(60, 60)).toBeCloseTo(59 / 60);
    expect(barShare(1, 60)).toBe(0);
    expect(barShare(0, 60)).toBe(0);
  });
});

describe('ticking', () => {
  it('waits for the next whole second on the server’s clock', () => {
    expect(msToNextSecond(END, END - 41_300)).toBe(300);
    expect(msToNextSecond(END, END - 41_000)).toBe(1000);
    expect(msToNextSecond(END, END - 1)).toBe(1);
    // Past the end there is nothing to line up with.
    expect(msToNextSecond(END, END)).toBe(1000);
    expect(msToNextSecond(END, END + 12_345)).toBe(1000);
  });
});

describe('saying time’s up', () => {
  it('says nothing before the time, and looks again within a second', () => {
    expect(timeUpStep(END, END - 42_000)).toEqual({ send: false, againIn: 1000 });
    expect(timeUpStep(END, END - 300)).toEqual({ send: false, againIn: 300 });
    expect(timeUpStep(END, END - 1)).toEqual({ send: false, againIn: 1 });
  });

  it('says it at the time, and again every few seconds while the guess is still open', () => {
    expect(timeUpStep(END, END)).toEqual({ send: true, againIn: TIME_UP_AGAIN_MS });
    expect(timeUpStep(END, END + 9_000)).toEqual({ send: true, againIn: TIME_UP_AGAIN_MS });
    expect(TIME_UP_AGAIN_MS).toBeGreaterThanOrEqual(2000);
  });
});

describe('guessEndsAt', () => {
  it('is the server’s time for the guess, for every device, and only while the table is guessing', () => {
    const t = new TestGame(4);
    const everyone = ['p1', 'p2', 'p3', 'p4', null];
    const all = (): (number | null)[] => everyone.map((viewer) => guessEndsAt(t.view(viewer)));

    expect(all()).toEqual([null, null, null, null, null]); // flip
    t.toPick();
    expect(all()).toEqual([null, null, null, null, null]); // pick
    t.allPick();
    expect(all()).toEqual([null, null, null, null, null]); // lock
    t.lock();
    const ends = guessEndsAt(t.view('p2'));
    expect(ends).toBe(t.game.updatedAt + 60_000);
    expect(all()).toEqual([ends, ends, ends, ends, ends]); // guess: the Judge, the players, and a device watching
    t.do('p2', { type: 'submitGuess' });
    expect(all()).toEqual([null, null, null, null, null]); // reveal
  });

  it('is null in a game with the timer off, in the lobby, and in Head to Head', () => {
    const off = new TestGame(3, { start: false });
    expect(guessEndsAt(off.view('p1'))).toBeNull();
    off.do('p1', { type: 'setRules', rules: { guessSeconds: 0 } });
    off.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    off.do('p1', { type: 'start' });
    off.toPick();
    off.allPick();
    off.lock();
    expect(off.standard().round.phase).toBe('guess');
    expect(guessEndsAt(off.view('p2'))).toBeNull();

    const two = new TestGame(2);
    const judge = two.judge;
    two.do(judge, { type: 'chooseLens', lens: two.h2h().round.lensOptions[0] ?? 0 });
    two.do(judge, { type: 'lock', order: two.h2h().round.cards });
    expect(two.h2h().round.phase).toBe('guess');
    expect(guessEndsAt(two.view(judge))).toBeNull();
  });

  it('is null for a view from a server that leaves the time out', () => {
    const t = new TestGame(3);
    t.toPick();
    t.allPick();
    t.lock();
    const view = JSON.parse(JSON.stringify(t.view('p2'))) as GameView;
    if (view.play === null || view.play.mode === 'h2h') throw new Error('expected a Standard game');
    delete (view.play.round as { guessEndsAt?: number | null }).guessEndsAt;
    expect(guessEndsAt(view)).toBeNull();
  });
});

describe('the gallery’s timer screens', () => {
  const left = (key: string): number | null => {
    const fixture = [...FIXTURES, ...TV_FIXTURES].find((f) => f.key === key);
    if (!fixture) throw new Error(`No fixture called "${key}".`);
    return secondsLeft(guessEndsAt(fixture.view), GALLERY_NOW);
  };

  it('show the timer running, its last seconds, time’s up, and a game without one', () => {
    expect(left('std-guess-player')).toBe(42);
    expect(left('std-guess-judge')).toBe(42);
    expect(left('std-guess-last')).toBe(8);
    expect(left('std-guess-times-up')).toBe(0);
    expect(left('std-guess-judge-times-up')).toBe(0);
    expect(left('std-guess-no-timer')).toBeNull();
    expect(left('team-guess-player')).toBe(42);
    expect(left('team-guess-out')).toBe(42);
  });

  it('show it on the TV too', () => {
    expect(left('tv-guess')).toBe(42);
    expect(left('tv-guess-moved')).toBe(42);
    expect(left('tv-guess-last')).toBe(8);
    expect(left('tv-guess-times-up')).toBe(0);
    expect(left('tv-guess-no-timer')).toBeNull();
    expect(left('tv-team-guess')).toBe(42);
  });

  it('only put a time on a round that is in the table’s guess', () => {
    for (const { key, view } of [...FIXTURES, ...TV_FIXTURES]) {
      const play = view.play;
      if (play === null || play.mode === 'h2h') continue;
      if (play.round.phase !== 'guess') expect(play.round.guessEndsAt, key).toBeNull();
      for (const past of play.history) expect(past.guessEndsAt, key).toBeNull();
    }
  });
});
