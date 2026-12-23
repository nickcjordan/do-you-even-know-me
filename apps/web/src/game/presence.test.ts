import type { StandardPlayView } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import { awayLine, awayNow, isAway, pickWaitingLine, stillPicking, waitingOn } from './presence';
import { TestGame } from './testGame';

const names = (people: { name: string }[]): string[] => people.map((person) => person.name);

function standardPlay(t: TestGame, viewer: string | null): StandardPlayView {
  const play = t.view(viewer).play;
  if (play === null || play.mode === 'h2h') throw new Error('not a Standard or Team Play game');
  return play;
}

describe('isAway', () => {
  it('is a player with no live connection', () => {
    expect(isAway({ id: 'a', name: 'Ana', connected: false })).toBe(true);
    expect(isAway({ id: 'a', name: 'Ana', connected: true })).toBe(false);
  });

  it('is never a bot, which has no phone to drop off', () => {
    expect(isAway({ id: 'b', name: 'Beep', connected: false, bot: true })).toBe(false);
  });
});

describe('waitingOn', () => {
  it('leaves bots out while there are people to wait on, and names them when there are none', () => {
    const t = new TestGame(4);
    t.toPick();
    const view = t.view('p1');
    const withBot = (ids: string[]) => ({
      ...view,
      players: view.players.map((player) => (ids.includes(player.id) ? { ...player, bot: true } : player)),
    });
    // p2, p3 and p4 are picking. With p3 a bot, the game is waiting on the two people.
    expect(names(waitingOn(view))).toEqual(['P2', 'P3', 'P4']);
    expect(names(waitingOn(withBot(['p3'])))).toEqual(['P2', 'P4']);
    // Nobody but bots to wait on: say so, since the game is in their hands.
    expect(names(waitingOn(withBot(['p2', 'p3', 'p4'])))).toEqual(['P2', 'P3', 'P4']);
  });

  it('is nobody in the lobby', () => {
    const t = new TestGame(4, { start: false });
    expect(waitingOn(t.view('p2'))).toEqual([]);
  });

  it('is the Judge while the heart token waits to be flipped, and says when their phone is away', () => {
    const t = new TestGame(4);
    expect(waitingOn(t.view('p2'))).toEqual([{ id: 'p1', name: 'P1', away: false, you: false }]);
    t.away.add('p1');
    expect(waitingOn(t.view('p2'))).toEqual([{ id: 'p1', name: 'P1', away: true, you: false }]);
  });

  it('marks the person looking at the screen', () => {
    const t = new TestGame(4);
    expect(waitingOn(t.view('p1'))).toEqual([{ id: 'p1', name: 'P1', away: false, you: true }]);
  });

  it('is every seat that has not picked, in table order', () => {
    const t = new TestGame(4);
    t.toPick();
    expect(names(waitingOn(t.view(null)))).toEqual(['P2', 'P3', 'P4']);
    t.pick(2);
    expect(names(waitingOn(t.view(null)))).toEqual(['P2', 'P4']);
  });

  it('gives a spectator the same answer as a player', () => {
    const t = new TestGame(5);
    t.toPick();
    t.away.add('p4');
    const strip = (view: ReturnType<TestGame['view']>) => waitingOn(view).map(({ id, away }) => ({ id, away }));
    expect(strip(t.view(null))).toEqual(strip(t.view('p2')));
  });
});

describe('awayNow', () => {
  it('is only the people being waited on whose phones are away', () => {
    const t = new TestGame(4);
    t.toPick();
    t.pick(1);
    // P2 has picked, so P2 being away holds nothing up. P4 has not.
    t.away.add('p2');
    t.away.add('p4');
    expect(names(awayNow(t.view('p3')))).toEqual(['P4']);
  });

  it('is empty when everyone being waited on is here', () => {
    const t = new TestGame(4);
    t.away.add('p3');
    expect(awayNow(t.view('p2'))).toEqual([]);
  });

  it('never names the viewer', () => {
    const t = new TestGame(4);
    t.away.add('p1');
    expect(awayNow(t.view('p1'))).toEqual([]);
    expect(names(awayNow(t.view('p2')))).toEqual(['P1']);
  });

  it('names an away Guesser in Head to Head', () => {
    const t = new TestGame(2);
    const round = t.h2h().round;
    t.do(round.judge, { type: 'chooseLens', lens: round.lensOptions[0] ?? 0 });
    t.do(round.judge, { type: 'lock', order: t.h2h().round.cards });
    t.away.add(round.guesser);
    expect(awayNow(t.view(round.judge)).map((p) => p.id)).toEqual([round.guesser]);
  });

  it('names an away teammate in Team Play, where the whole team is up', () => {
    const t = new TestGame(8);
    t.toPick();
    const play = standardPlay(t, null);
    const seat = play.round.playingSeats[0] ?? 0;
    const [first] = play.seats[seat]?.members ?? [];
    if (first === undefined) throw new Error('an empty team');
    t.away.add(first);
    expect(awayNow(t.view(null)).map((p) => p.id)).toEqual([first]);
  });
});

describe('awayLine', () => {
  it('says whose phone is away', () => {
    expect(awayLine([])).toBe('');
    expect(awayLine(['Dev'])).toBe('Dev’s phone is away.');
    expect(awayLine(['Cleo', 'Dev'])).toBe('Cleo’s and Dev’s phones are away.');
    expect(awayLine(['Ben', 'Cleo', 'Dev'])).toBe('Ben’s, Cleo’s, and Dev’s phones are away.');
  });
});

describe('stillPicking', () => {
  it('names the seats that have not picked, leaving out your own', () => {
    const t = new TestGame(4);
    t.toPick();
    t.pick(1);
    // P2 (seat 1) has picked and is waiting on the other two.
    expect(stillPicking(standardPlay(t, 'p2'))).toEqual(['P3', 'P4']);
    expect(pickWaitingLine(standardPlay(t, 'p2'))).toBe('Waiting for P3 and P4 to pick.');
    // The Judge and a spectator wait on the same two.
    expect(stillPicking(standardPlay(t, 'p1'))).toEqual(['P3', 'P4']);
    expect(stillPicking(standardPlay(t, null))).toEqual(['P3', 'P4']);
    t.pick(2);
    expect(pickWaitingLine(standardPlay(t, 'p2'))).toBe('Waiting for P4 to pick.');
  });

  it('names teams in Team Play', () => {
    const t = new TestGame(8);
    t.toPick();
    const play = standardPlay(t, null);
    const playing = play.round.playingSeats;
    t.pick(playing[0] ?? 0);
    expect(stillPicking(standardPlay(t, null))).toEqual(playing.slice(1).map((seat) => play.seats[seat]?.name));
  });

  it('falls back to "everyone else" when it has no names to give', () => {
    const t = new TestGame(4);
    t.toPick();
    const play = standardPlay(t, 'p2');
    const allIn: StandardPlayView = { ...play, round: { ...play.round, pickedSeats: play.round.playingSeats } };
    expect(pickWaitingLine(allIn)).toBe('Waiting for everyone else to pick.');
  });
});
