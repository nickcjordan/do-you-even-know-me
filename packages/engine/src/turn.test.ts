import { describe, expect, it } from 'vitest';
import { actingNow, isYourMove, viewFor } from './index.js';
import type { PlayerId } from './index.js';
import { Table, nextMove, seeded } from './test-helpers.js';

const nobody = new Set<string>();
const sorted = (ids: PlayerId[]): PlayerId[] => [...ids].sort();

/** Play a whole game with made-up moves, checking `actingNow` before every one. Returns how many moves it saw. */
function playAndCheck(table: Table, dice: () => number): number {
  for (let moves = 0; moves < 5000; moves++) {
    const spectator = viewFor(table.game, null, nobody);
    const acting = actingNow(spectator);
    const move = nextMove(table.game, dice);
    if (move === null) {
      expect(table.game.status).toBe('finished');
      expect(acting).toEqual([]);
      return moves;
    }
    // While a game is on, it is always waiting on somebody.
    expect(acting.length).toBeGreaterThan(0);
    // Whoever moves next is one of them. Double Down is a play nobody waits for.
    if (move.command.type !== 'doubleDown') expect(acting).toContain(move.by);
    // Every device works out the same list, and knows whether it is on it.
    for (const player of table.game.players) {
      const theirs = viewFor(table.game, player.id, nobody);
      expect(sorted(actingNow(theirs))).toEqual(sorted(acting));
      expect(isYourMove(theirs)).toBe(acting.includes(player.id));
    }
    expect(isYourMove(spectator)).toBe(false);
    table.do(move.by, move.command);
  }
  throw new Error('the game never ended');
}

describe('actingNow', () => {
  it('is empty in the lobby', () => {
    const t = new Table(3);
    expect(actingNow(viewFor(t.game, null, nobody))).toEqual([]);
  });

  for (const players of [2, 3, 4, 5, 7, 8, 9]) {
    it(`names whoever moves next through a whole game with ${players} players`, () => {
      for (const seed of [11, 12, 13]) {
        const t = new Table(seed);
        t.start(players);
        expect(playAndCheck(t, seeded(seed + 100))).toBeGreaterThan(10);
      }
    });
  }

  it('waits on the Judge to flip, then on every seat that has not picked', () => {
    const t = new Table(21);
    t.start(4);
    const play = t.game.play;
    if (play === null || play.mode === 'h2h') throw new Error('not a Standard game');
    const judge = play.round.judgePlayer;
    expect(actingNow(viewFor(t.game, null, nobody))).toEqual([judge]);

    // Drive to the pick phase with the Judge's own moves.
    for (let guard = 0; guard < 10 && t.game.play?.round.phase !== 'pick'; guard++) {
      const move = nextMove(t.game, t.random, { tokens: false });
      if (move === null) throw new Error('the game ended early');
      t.do(move.by, move.command);
    }
    const everyoneElse = t.game.players.map((p) => p.id).filter((id) => id !== judge);
    expect(sorted(actingNow(viewFor(t.game, null, nobody)))).toEqual(sorted(everyoneElse));

    // One seat picks: it drops off the list, the rest stay.
    const first = nextMove(t.game, t.random, { tokens: false });
    if (first === null || first.command.type !== 'pick') throw new Error('expected a pick');
    t.do(first.by, first.command);
    expect(sorted(actingNow(viewFor(t.game, null, nobody)))).toEqual(sorted(everyoneElse.filter((id) => id !== first.by)));
  });
});
