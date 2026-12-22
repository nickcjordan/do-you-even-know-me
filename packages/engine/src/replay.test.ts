import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyCommand, createGame, viewFor } from './index.js';
import type { Game } from './index.js';
import { Table, nextMove, playOut, seeded } from './test-helpers.js';

interface Setup {
  seed: number;
  players: number;
  casual?: boolean;
  versus?: boolean;
}

/** Play a whole game. The made-up players roll their own dice, so the engine's dice are its alone. */
function playWhole(setup: Setup): Table {
  const t = new Table(setup.seed);
  t.start(setup.players, { casual: setup.casual, versus: setup.versus, first: `p${(setup.seed % setup.players) + 1}` });
  playOut(t, undefined, { dice: seeded(setup.seed + 5000) });
  expect(t.game.status).toBe('finished');
  return t;
}

describe('the engine is pure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never reads the clock or Math.random: time and dice come from ctx', () => {
    const dice = seeded(77);
    const moves = seeded(78);
    const random = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    let steps = 0;
    for (const players of [2, 4, 9]) {
      let game: Game = createGame('PURE', 0);
      const act = (by: string | null, command: Parameters<typeof applyCommand>[2]): void => {
        const result = applyCommand(game, by, command, { now: ++steps, random: dice });
        if (result.ok) game = result.game;
        for (const player of game.players) viewFor(game, player.id, new Set());
        viewFor(game, null, new Set());
      };
      for (let i = 1; i <= players; i++) act(null, { type: 'join', playerId: `p${i}`, name: `P${i}` });
      act('p1', { type: 'shuffleTeams' });
      act('p1', { type: 'setFirstJudge', playerId: 'p2' });
      act('p1', { type: 'start' });
      for (let guard = 0; guard < 5000; guard++) {
        const move = nextMove(game, moves);
        if (move === null) break;
        act(move.by, move.command);
      }
      if (game.status !== 'finished') throw new Error('the game never ended');
    }
    const calls = random.mock.calls.length + now.mock.calls.length;
    vi.restoreAllMocks();
    expect(steps).toBeGreaterThan(300);
    expect(calls).toBe(0);
  });

  it('plays the same game from the same dice', () => {
    for (const players of [2, 3, 5, 8]) {
      const a = playWhole({ seed: 300 + players, players });
      const b = playWhole({ seed: 300 + players, players });
      expect(JSON.stringify(b.game)).toBe(JSON.stringify(a.game));
      const c = playWhole({ seed: 301 + players, players });
      expect(JSON.stringify(c.game.play)).not.toBe(JSON.stringify(a.game.play));
    }
  });

  it('keeps a full move log: replaying it rebuilds the game exactly', () => {
    const setups: Setup[] = [
      { seed: 401, players: 2, versus: true },
      { seed: 402, players: 4 },
      { seed: 403, players: 6, casual: true },
      { seed: 404, players: 9 },
    ];
    for (const setup of setups) {
      const t = playWhole(setup);
      const random = seeded(setup.seed);
      let replay: Game = createGame(t.game.code, t.game.createdAt);
      for (const entry of t.game.log) {
        const result = applyCommand(replay, entry.by, entry.command, { now: entry.at, random });
        if (!result.ok) throw new Error(`replay refused ${entry.command.type}: ${result.error}`);
        replay = result.game;
      }
      expect(replay.version).toBe(t.game.log.length);
      expect(JSON.stringify(replay)).toBe(JSON.stringify(t.game));
    }
  });

  it('survives a trip through JSON between every command, as it does in the database', () => {
    const t = new Table(405);
    t.start(5);
    playOut(t, () => {
      t.game = JSON.parse(JSON.stringify(t.game)) as Game;
    });
    expect(t.game.status).toBe('finished');
    const again = new Table(405);
    again.start(5);
    playOut(again);
    expect(JSON.stringify(t.game)).toBe(JSON.stringify(again.game));
  });
});
