// Bots on the server: after a person's command the bots that are up move at once, in the same
// save, and every phone gets one update. First with a stand-in engine and scripted bot moves,
// then with the real rules on both stores.

import { actingNow, isYourMove } from '@dykm/engine';
import type { Command, Game, GameView, PlayerId } from '@dykm/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_BOT_MOVES } from './bot-moves.js';
import { DynamoStore } from './dynamo-store.js';
import { BUSY, MAX_SAVE_ATTEMPTS, NOT_JOINED, NO_PLAYER, type Engine } from './handler.js';
import { MemoryStore } from './memory-store.js';
import { engine as realEngine } from './real-engine.js';
import { VersionConflictError, type Store } from './store.js';
import { FakeDynamo } from './testing/fake-dynamo.js';
import { FAKE_REFUSAL, fakeEngine } from './testing/fake-engine.js';
import { createHarness, type Harness } from './testing/harness.js';

const CODE = 'BOTS';

type Move = { by: PlayerId; command: Command };

afterEach(() => {
  vi.restoreAllMocks();
});

async function storedGame(h: Harness): Promise<Game> {
  const game = await h.store.getGame(CODE);
  if (!game) throw new Error(`no game ${CODE}`);
  return game;
}

// ---------------------------------------------------------------------------
// With a stand-in engine: the handler's side of the bargain
// ---------------------------------------------------------------------------

/** The stand-in engine, with a "bot" (player-2) that makes the queued moves, one per ask. */
function scripted(queue: Move[]): Engine & { asked: number } {
  const engine: Engine & { asked: number } = {
    ...fakeEngine,
    asked: 0,
    nextBotMove(_game, random) {
      engine.asked++;
      random();
      return queue.shift() ?? null;
    },
  };
  return engine;
}

const rename = (n: number): Move => ({ by: 'player-2', command: { type: 'rename', name: `Bot ${n}` } });

/** Ana (the host) on `a`, a second player on `b`, and a device only watching on `s`. */
async function lobby(h: Harness): Promise<void> {
  await h.newGame('a', CODE);
  await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
  await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
  await h.say('s', { action: 'hello', code: CODE });
  h.clear();
  h.lines.length = 0;
}

describe('bot moves after a command', () => {
  it('are saved with the command in one save, and every phone gets one update', async () => {
    const queue: Move[] = [];
    const h = createHarness({ engine: scripted(queue) });
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame');
    queue.push(rename(1), rename(2), rename(3));

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });

    // One save, of the game as the bots left it, against the version the command was read at.
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[1]).toBe(2);
    expect(save.mock.calls[0]?.[0].version).toBe(6);
    const game = await storedGame(h);
    expect(game.version).toBe(6);
    expect(game.players.map((p) => p.name)).toEqual(['Anna', 'Bot 3']);
    // The log holds the person's move and then each bot move, in order.
    expect(game.log.slice(-4).map((entry) => [entry.by, entry.command.type])).toEqual([
      ['player-1', 'rename'],
      ['player-2', 'rename'],
      ['player-2', 'rename'],
      ['player-2', 'rename'],
    ]);

    // One view each, of the end state. Nothing in between is ever sent.
    expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
      ['a', 'view'],
      ['b', 'view'],
      ['s', 'view'],
    ]);
    for (const device of ['a', 'b', 's']) {
      expect(h.lastView(device).version).toBe(6);
      expect(h.lastView(device).players.map((p) => p.name)).toEqual(['Anna', 'Bot 3']);
    }
    expect(h.lines).toEqual([`act ${CODE} rename by player-1 -> v3, then 3 by bots -> v6`]);
  });

  it('leaves a command no bot answers exactly as it was', async () => {
    const engine = scripted([]);
    const h = createHarness({ engine });
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame');
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    expect(engine.asked).toBe(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect((await storedGame(h)).version).toBe(3);
    expect(h.sent).toHaveLength(3);
    expect(h.lines).toEqual([`act ${CODE} rename by player-1 -> v3`]);
  });

  it('works with an engine that has no bots at all', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    expect((await storedGame(h)).version).toBe(3);
    expect(h.sent).toHaveLength(3);
  });

  it('are not made when the command is refused', async () => {
    const engine = scripted([rename(1)]);
    const h = createHarness({ engine });
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame');
    await h.say('a', { action: 'act', code: CODE, command: { type: 'flip' } });
    expect(engine.asked).toBe(0);
    expect(save).not.toHaveBeenCalled();
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: FAKE_REFUSAL } }]);
  });

  it("use the handler's dice and its clock", async () => {
    const queue: Move[] = [{ by: 'player-2', command: { type: 'setFirstJudge', playerId: 'ignored' } }];
    let rolls = 0;
    // The stand-in engine's setFirstJudge picks whoever the dice land on: 0.99 is the last player.
    const h = createHarness({
      engine: scripted(queue),
      random: () => {
        rolls++;
        return 0.99;
      },
    });
    await lobby(h);
    rolls = 0;
    h.clock.now = 5_000;
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    const game = await storedGame(h);
    expect(game.lobby.firstJudge).toBe('player-2');
    expect(game.log.at(-1)?.at).toBe(5_000);
    // Asked twice (a move, then none), and the engine rolled once for the bot's move.
    expect(rolls).toBe(3);
  });

  it(`are stopped after ${MAX_BOT_MOVES} in a row, and what was done is still saved once`, async () => {
    let n = 0;
    const endless: Engine = { ...fakeEngine, nextBotMove: () => rename(++n) };
    const h = createHarness({ engine: endless });
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame');
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });

    expect(n).toBe(MAX_BOT_MOVES);
    expect(save).toHaveBeenCalledTimes(1);
    expect((await storedGame(h)).version).toBe(3 + MAX_BOT_MOVES);
    expect(h.sent.map((s) => s.message.type)).toEqual(['view', 'view', 'view']);
    expect(complaint).toHaveBeenCalledTimes(1);
    expect(String(complaint.mock.calls[0]?.[0])).toContain(`stopped after ${MAX_BOT_MOVES} moves`);
  });

  it('stop at a bot move the engine refuses, keeping the moves before it', async () => {
    const queue: Move[] = [rename(1), { by: 'player-2', command: { type: 'flip' } }, rename(2)];
    const h = createHarness({ engine: scripted(queue) });
    await lobby(h);
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });

    const game = await storedGame(h);
    expect(game.version).toBe(4);
    expect(game.players.map((p) => p.name)).toEqual(['Anna', 'Bot 1']);
    // The person who tapped is not told off for a bot's mistake.
    expect(h.sent.map((s) => s.message.type)).toEqual(['view', 'view', 'view']);
    expect(String(complaint.mock.calls[0]?.[0])).toContain('was refused flip');
  });

  it('are worked out again on the fresh game when another command saved first', async () => {
    const h = createHarness({
      engine: { ...fakeEngine, nextBotMove: (game) => (game.players[1]?.name.startsWith('Bot') ? null : rename(game.version)) },
    });
    await lobby(h);
    const realSave = h.store.saveGame.bind(h.store);
    let conflicts = 1;
    const save = vi.spyOn(h.store, 'saveGame').mockImplementation(async (game, expected) => {
      if (conflicts-- > 0) {
        // Someone else's command lands first.
        const now = await storedGame(h);
        await realSave({ ...now, version: now.version + 1 }, now.version);
        throw new VersionConflictError(game.code, expected);
      }
      return realSave(game, expected);
    });

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });

    expect(save).toHaveBeenCalledTimes(2);
    // The second try read v3, so the command made v4 and the bot's move, named for it, v5.
    const game = await storedGame(h);
    expect(game.version).toBe(5);
    expect(game.players.map((p) => p.name)).toEqual(['Anna', 'Bot 4']);
    expect(h.sent.map((s) => s.message.type)).toEqual(['view', 'view', 'view']);
  });

  it('are never saved when the game stays busy', async () => {
    const h = createHarness({ engine: { ...fakeEngine, nextBotMove: (game) => (game.version % 2 ? rename(1) : null) } });
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame').mockImplementation(async (game, expected) => {
      throw new VersionConflictError(game.code, expected);
    });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    expect(save).toHaveBeenCalledTimes(MAX_SAVE_ATTEMPTS);
    expect((await storedGame(h)).version).toBe(2);
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: BUSY } }]);
  });
});

// ---------------------------------------------------------------------------
// With the real rules
// ---------------------------------------------------------------------------

const stores: [string, () => Store][] = [
  ['MemoryStore', () => new MemoryStore()],
  ['DynamoStore', () => new DynamoStore({ client: new FakeDynamo().client, tableName: 'games' })],
];

/** A seeded roll, so each run plays the same game. */
function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** The least a person can do with this view: no sorting, the first of everything. */
function tap(view: GameView): Command {
  const play = view.play;
  if (play === null) throw new Error('not started');
  if (play.mode === 'h2h') {
    const round = play.round;
    switch (round.phase) {
      case 'lens':
        return { type: 'chooseLens', lens: round.lensOptions[0] as number };
      case 'lock':
        return { type: 'lock', order: round.cards };
      case 'guess':
      case 'second':
        return { type: 'submitGuess' };
      case 'reveal':
        return { type: 'reveal', all: true };
      case 'scored':
        return { type: 'nextRound' };
    }
  }
  const round = play.round;
  switch (round.phase) {
    case 'flip':
      return { type: 'flip' };
    case 'lens':
      return { type: 'chooseLens', lens: round.lensOptions[0] as number };
    case 'pick':
      return { type: 'pick', cards: play.you.hand.slice(0, round.cardsEach) };
    case 'lock':
      return { type: 'lock', order: round.row ?? [] };
    case 'guess':
      return { type: 'submitGuess' };
    case 'reveal':
      return { type: 'reveal', all: true };
    case 'scored':
      return { type: 'nextRound' };
  }
}

/** Ana on `a` hosts a lobby with `bots` bots, and a device on `s` only watches. */
async function lobbyWithBots(h: Harness, bots: number): Promise<PlayerId[]> {
  await h.newGame('a', CODE);
  await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
  await h.say('s', { action: 'hello', code: CODE });
  for (let i = 0; i < bots; i++) await h.say('a', { action: 'act', code: CODE, command: { type: 'addBot' } });
  return h
    .lastView('a')
    .players.filter((p) => p.bot === true)
    .map((p) => p.id);
}

describe.each(stores)('bots with the real engine on %s', (_name, makeStore) => {
  it('seats bots the host adds: marked as bots, never connected, and removed with kick', async () => {
    const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(1) });
    const bots = await lobbyWithBots(h, 2);
    expect(bots).toHaveLength(2);
    const view = h.lastView('s');
    expect(view.players).toEqual([
      { id: 'player-1', name: 'Ana', connected: true },
      { id: bots[0], name: 'Beep', connected: false, bot: true },
      { id: bots[1], name: 'Boop', connected: false, bot: true },
    ]);
    expect(view.hostId).toBe('player-1');
    expect(view.lobby.mode).toBe('standard');

    await h.say('a', { action: 'act', code: CODE, command: { type: 'kick', playerId: bots[0] as string } });
    expect(h.lastView('s').players.map((p) => p.name)).toEqual(['Ana', 'Boop']);
    expect(h.lastView('s').lobby.mode).toBe('h2h');
  });

  it('never lets a device be a bot', async () => {
    const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(2) });
    const [bot] = (await lobbyWithBots(h, 2)) as [PlayerId];
    h.clear();

    // A device that says it is the bot is only watching, and the bot still shows as not connected.
    await h.say('x', { action: 'hello', code: CODE, playerId: bot });
    expect(h.lastView('x').you).toBeNull();
    expect(h.lastView('x').players.find((p) => p.id === bot)?.connected).toBe(false);
    expect((await h.store.findConnection('x'))?.playerId).toBeNull();
    // Nobody else was told anything: nothing they see changed.
    expect(h.sent.map((s) => s.to)).toEqual(['x']);

    h.clear();
    await h.say('x', { action: 'claim', code: CODE, playerId: bot });
    expect(h.sent).toEqual([{ to: 'x', message: { type: 'error', message: NO_PLAYER } }]);

    h.clear();
    await h.say('x', { action: 'act', code: CODE, command: { type: 'leave' } });
    expect(h.sent).toEqual([{ to: 'x', message: { type: 'error', message: NOT_JOINED } }]);
  });

  it('closes the table’s guess when a phone says the time is up, and a bot Judge then shows the order', async () => {
    const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(7) });
    const bots = await lobbyWithBots(h, 2);
    await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: bots[0] as string } });
    h.clock.now = 10_000;
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    // The bot Judge flips and picks a Lens, and the other bot picks. Ana picks, and the Judge locks.
    await h.say('a', { action: 'act', code: CODE, command: tap(h.lastView('a')) });

    const round = (): { phase: string; guessEndsAt: number | null; guessLocked: boolean } => {
      const play = h.lastView('a').play;
      if (play === null || play.mode === 'h2h') throw new Error('not a Standard game');
      return play.round;
    };
    // With a person among the guessers the bots leave the guess alone, and the clock is running.
    expect(round()).toMatchObject({ phase: 'guess', guessEndsAt: 70_000 });
    expect(realEngine.nextBotMove?.(await storedGame(h), dice(1))).toBeNull();

    // Too soon: nothing changes, and Ana is shown no error.
    h.clock.now = 40_000;
    h.clear();
    const version = (await storedGame(h)).version;
    await h.say('a', { action: 'act', code: CODE, command: { type: 'timeUp' } });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'view', view: h.lastView('a'), now: 40_000 } }]);
    expect((await storedGame(h)).version).toBe(version);
    expect(round()).toMatchObject({ phase: 'guess', guessLocked: false });

    // On time: the guess is locked as it lies, and the bot Judge shows its order in the same save.
    h.clock.now = 70_000;
    h.clear();
    await h.say('a', { action: 'act', code: CODE, command: { type: 'timeUp' } });
    expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
      ['a', 'view'],
      ['s', 'view'],
    ]);
    expect(round()).toMatchObject({ phase: 'scored', guessLocked: true, guessEndsAt: null });
    const log = (await storedGame(h)).log.slice(-2);
    expect(log.map((entry) => [entry.by, entry.command.type])).toEqual([
      ['player-1', 'timeUp'],
      [bots[0], 'reveal'],
    ]);
  });

  for (const players of [2, 3, 5, 8]) {
    it(`plays a whole game of one person and ${players - 1} bot${players === 2 ? '' : 's'}, one save and one update a tap`, async () => {
      const store = makeStore();
      const h = createHarness({ store, engine: realEngine, random: dice(players) });
      const bots = await lobbyWithBots(h, players - 1);
      // A bot judges first, so the bots are moving from the very first tap.
      await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: bots[0] as string } });
      const save = vi.spyOn(store, 'saveGame');

      let taps = 0;
      let botMoves = 0;
      let longestRun = 0;
      let command: Command = { type: 'start' };
      for (; taps < 600; taps++) {
        const before = await storedGame(h);
        h.clear();
        save.mockClear();
        await h.say('a', { action: 'act', code: CODE, command });

        // One save, and one view for the player's phone and one for the device watching.
        expect(save).toHaveBeenCalledTimes(1);
        expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
          ['a', 'view'],
          ['s', 'view'],
        ]);
        const after = await storedGame(h);
        const moved = after.version - before.version - 1;
        expect(moved).toBeGreaterThanOrEqual(0);
        // Everything after the person's move was a bot's.
        expect(after.log.slice(before.log.length + 1).every((entry) => bots.includes(entry.by as string))).toBe(true);
        expect(after.log[before.log.length]?.by).toBe('player-1');
        botMoves += moved;
        longestRun = Math.max(longestRun, moved);

        const view = h.lastView('a');
        expect(view.version).toBe(after.version);
        expect(h.lastView('s').version).toBe(after.version);
        if (view.status === 'finished') break;
        // The bots have done all they can: the game is waiting on the one person.
        expect(realEngine.nextBotMove?.(after, dice(1))).toBeNull();
        expect(isYourMove(view)).toBe(true);
        expect(actingNow(view)).toContain('player-1');
        command = tap(view);
      }

      expect(h.lastView('a').status).toBe('finished');
      expect(botMoves).toBeGreaterThan(taps / 2);
      expect(longestRun).toBeGreaterThan(1);
      // The bots never showed as connected, at any point.
      expect(h.lastView('s').players.filter((p) => p.bot === true).every((p) => !p.connected)).toBe(true);
    });
  }
});
