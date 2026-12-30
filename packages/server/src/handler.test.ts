import type { Game, ServerMessage } from '@dykm/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUSY,
  GAME_CROWDED,
  MAX_CONNECTIONS_PER_GAME,
  MAX_SAVE_ATTEMPTS,
  NOT_JOINED,
  NO_GAME,
  NO_PLAYER,
  WENT_WRONG,
  handleConnect,
  handleDisconnect,
  mayConnect,
} from './handler.js';
import { MemoryStore } from './memory-store.js';
import { BAD_CODE, BAD_COMMAND, BAD_MESSAGE } from './messages.js';
import {
  FAKE_HOST_ONLY,
  FAKE_NAME_NEEDED,
  FAKE_REFUSAL,
  FAKE_STARTED,
  fakeEngine,
} from './testing/fake-engine.js';
import { createHarness, type Harness } from './testing/harness.js';

const CODE = 'ABCD';

/** Ana (the host) on connection `a`, Ben on `b`, and a device that is only watching on `s`. */
async function lobby(h: Harness): Promise<{ ana: string; ben: string }> {
  await h.newGame('a', CODE);
  await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
  await h.say('b', { action: 'hello', code: CODE });
  await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
  await h.say('s', { action: 'hello', code: CODE });
  h.clear();
  return { ana: 'player-1', ben: 'player-2' };
}

async function storedGame(h: Harness, code = CODE): Promise<Game> {
  const game = await h.store.getGame(code);
  if (!game) throw new Error(`no game ${code}`);
  return game;
}

function types(messages: ServerMessage[]): string[] {
  return messages.map((m) => m.type);
}

function errorsOf(messages: ServerMessage[]): string[] {
  return messages.flatMap((m) => (m.type === 'error' ? [m.message] : []));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('connect', () => {
  it('stores nothing and sends nothing', async () => {
    const h = createHarness();
    await handleConnect(h.deps, 'a', CODE);
    expect(await h.store.findConnection('a')).toBeNull();
    expect(await h.store.getGame(CODE)).toBeNull();
    expect(h.sent).toEqual([]);
    expect(h.lines).toEqual(['connect a ABCD']);
  });

  it('logs the code only when it reads as one', async () => {
    const h = createHarness();
    await handleConnect(h.deps, 'a', 'abcd');
    await handleConnect(h.deps, 'b', 'not a code\nconnect forged ABCD');
    await handleConnect(h.deps, 'c', null);
    await handleConnect(h.deps, 'd');
    expect(h.lines).toEqual(['connect a ABCD', 'connect b', 'connect c', 'connect d']);
  });
});

describe('hello', () => {
  it('opens a game somebody made and sends the device its view', async () => {
    const h = createHarness();
    await h.newGame('n', CODE);
    h.clear();
    await h.say('a', { action: 'hello', code: CODE });

    expect(types(h.inbox('a'))).toEqual(['view']);
    const view = h.lastView('a');
    expect(view.code).toBe(CODE);
    expect(view.status).toBe('lobby');
    expect(view.players).toEqual([]);
    expect(view.you).toBeNull();

    expect((await storedGame(h)).version).toBe(0);
    expect(await h.store.listConnections(CODE)).toEqual([
      { connectionId: 'n', code: CODE, playerId: null },
      { connectionId: 'a', code: CODE, playerId: null },
    ]);
  });

  it('opens the same game for a second device', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('c', { action: 'hello', code: CODE });
    expect(h.lastView('c').players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    expect((await storedGame(h)).version).toBe(2);
  });

  it('upper-cases the code and trims it', async () => {
    const h = createHarness();
    await h.newGame('n', ' ab2d ');
    expect(await h.store.getGame('AB2D')).not.toBeNull();
    await h.say('a', { action: 'hello', code: ' ab2d ' });
    expect(h.lastView('a').code).toBe('AB2D');
  });

  it('accepts look-alike characters an old link may hold', async () => {
    const h = createHarness();
    await h.newGame('n', 'O0I1');
    await h.say('a', { action: 'hello', code: 'o0i1' });
    expect(h.lastView('a').code).toBe('O0I1');
  });

  it.each([['ABC'], ['ABCDE'], ['AB-D'], ['AB D'], [''], [1234], [null], [undefined]])(
    'refuses %j as a code',
    async (code) => {
      const h = createHarness();
      await h.say('a', { action: 'hello', code });
      expect(h.inbox('a')).toEqual([{ type: 'error', message: BAD_CODE }]);
      expect(await h.store.findConnection('a')).toBeNull();
    },
  );

  it('binds the device to the player it stored, and tells the rest that player is back', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await handleDisconnect(h.deps, 'b');
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(false);
    h.clear();

    await h.say('b2', { action: 'hello', code: CODE, playerId: ben });

    expect(types(h.inbox('b2'))).toEqual(['view']);
    expect(h.lastView('b2').you).toEqual({ id: ben, isHost: false });
    expect(await h.store.findConnection('b2')).toEqual({ connectionId: 'b2', code: CODE, playerId: ben });
    for (const other of ['a', 's']) {
      expect(types(h.inbox(other))).toEqual(['view']);
      expect(h.lastView(other).players.find((p) => p.id === ben)?.connected).toBe(true);
    }
  });

  it("doesn't bind to an id that isn't in the game, and doesn't disturb anyone", async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('x', { action: 'hello', code: CODE, playerId: 'made-up' });

    expect(h.lastView('x').you).toBeNull();
    expect(await h.store.findConnection('x')).toEqual({ connectionId: 'x', code: CODE, playerId: null });
    expect(h.inbox('a')).toEqual([]);
    expect(h.inbox('b')).toEqual([]);
  });

  it('sends only the new device a view when nobody came online', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('s2', { action: 'hello', code: CODE });
    expect(h.sent.map((s) => s.to)).toEqual(['s2']);
  });

  it('keeps the device bound when it says hello again without an id', async () => {
    const h = createHarness();
    const { ana } = await lobby(h);
    await h.say('a', { action: 'hello', code: CODE });
    expect(h.lastView('a').you?.id).toBe(ana);
    expect(await h.store.listConnections(CODE)).toHaveLength(3);
    // Ana was already online, so nobody else needed a new view.
    expect(h.sent.map((s) => s.to)).toEqual(['a']);
  });

  it('moves a device that says hello to another game, and tells the game it left', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await h.newGame('w', 'WXYZ');
    await h.say('b', { action: 'hello', code: 'WXYZ' });

    expect(h.lastView('b').code).toBe('WXYZ');
    expect((await h.store.listConnections(CODE)).map((c) => c.connectionId).sort()).toEqual(['a', 's']);
    expect(await h.store.listConnections('WXYZ')).toEqual([
      { connectionId: 'w', code: 'WXYZ', playerId: null },
      { connectionId: 'b', code: 'WXYZ', playerId: null },
    ]);
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(false);
  });

  it('makes no game when two devices open a link at the same moment', async () => {
    const store = new MemoryStore();
    const save = vi.spyOn(store, 'saveGame');
    const h = createHarness({ store });
    await Promise.all([
      h.say('a', { action: 'hello', code: CODE }),
      h.say('b', { action: 'hello', code: CODE }),
    ]);

    expect(save).not.toHaveBeenCalled();
    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(h.inbox('b')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(await h.store.getGame(CODE)).toBeNull();
    expect(await h.store.listConnections(CODE)).toEqual([]);
  });
});

describe('hello from a page that knows a link does not make a game (v: 2)', () => {
  const V2 = { action: 'hello', code: CODE, v: 2 };
  const NEW = { ...V2, create: true };

  it('says there is no game for a code nobody made, and stores nothing', async () => {
    const h = createHarness();
    await h.say('a', V2);

    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(await h.store.getGame(CODE)).toBeNull();
    expect(await h.store.findConnection('a')).toBeNull();
    expect(await h.store.listConnections(CODE)).toEqual([]);
    expect(h.lines).toEqual(['hello ABCD a -> no game']);
  });

  it('says so every time, and to a device that offers a player id', async () => {
    const h = createHarness();
    await h.say('a', V2);
    await h.say('a', { ...V2, playerId: 'player-1' });
    expect(h.inbox('a')).toEqual([
      { type: 'noGame', code: CODE },
      { type: 'noGame', code: CODE },
    ]);
    expect(await h.store.getGame(CODE)).toBeNull();
    expect(await h.store.findConnection('a')).toBeNull();
  });

  it('names the code as the server reads it', async () => {
    const h = createHarness();
    await h.say('a', { action: 'hello', code: ' wx2z ', v: 2 });
    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: 'WX2Z' }]);
  });

  it('makes the game when the page asks for a new one', async () => {
    const h = createHarness();
    await h.say('a', NEW);

    expect(types(h.inbox('a'))).toEqual(['view']);
    const view = h.lastView('a');
    expect(view.code).toBe(CODE);
    expect(view.status).toBe('lobby');
    expect(view.players).toEqual([]);
    expect((await storedGame(h)).version).toBe(0);
    expect(await h.store.listConnections(CODE)).toEqual([{ connectionId: 'a', code: CODE, playerId: null }]);
  });

  it('opens a game that is there, like any hello', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await h.say('c', V2);
    expect(types(h.inbox('c'))).toEqual(['view']);
    expect(h.lastView('c').players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    expect((await storedGame(h)).version).toBe(2);
    // Nobody came online, so nobody else was told anything.
    expect(h.sent.map((s) => s.to)).toEqual(['c']);

    // And it binds a returning player the same way.
    await handleDisconnect(h.deps, 'b');
    h.clear();
    await h.say('b2', { ...V2, playerId: ben });
    expect(h.lastView('b2').you).toEqual({ id: ben, isHost: false });
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(true);
  });

  it('loads a game just made when its page is refreshed', async () => {
    const h = createHarness();
    await h.say('a', NEW);
    await handleDisconnect(h.deps, 'a');
    // The page after a refresh no longer asks for a new game.
    await h.say('a2', V2);
    expect(types(h.inbox('a2'))).toEqual(['view']);
    expect((await storedGame(h)).version).toBe(0);
  });

  it('refuses a new game whose code is taken, and leaves that game alone', async () => {
    const h = createHarness();
    await lobby(h);
    const before = await storedGame(h);

    await h.say('x', NEW);

    expect(h.inbox('x')).toEqual([{ type: 'codeTaken', code: CODE }]);
    expect(await h.store.findConnection('x')).toBeNull();
    expect((await h.store.listConnections(CODE)).map((c) => c.connectionId).sort()).toEqual(['a', 'b', 's']);
    expect(await storedGame(h)).toEqual(before);
    // The people in that game hear nothing about it.
    expect(h.sent.map((s) => s.to)).toEqual(['x']);
    expect(h.lines).toContain('hello ABCD x -> code taken');
  });

  it('refuses a new game for an empty lobby someone else has open', async () => {
    const h = createHarness();
    await h.say('a', NEW);
    await h.say('x', NEW);
    expect(h.inbox('x')).toEqual([{ type: 'codeTaken', code: CODE }]);
    expect(await h.store.listConnections(CODE)).toEqual([{ connectionId: 'a', code: CODE, playerId: null }]);
  });

  it('lets the device that made a game say hello again, still asking for it', async () => {
    const h = createHarness();
    // A phone that wakes before the first answer arrives says hello twice.
    await h.say('a', NEW);
    await h.say('a', NEW);
    expect(types(h.inbox('a'))).toEqual(['view', 'view']);
    expect((await storedGame(h)).version).toBe(0);
    expect(await h.store.listConnections(CODE)).toHaveLength(1);
  });

  it('gives a code to one of two devices that ask for it at the same moment', async () => {
    const h = createHarness();
    await Promise.all([h.say('a', NEW), h.say('b', NEW)]);

    const answers = [types(h.inbox('a')), types(h.inbox('b'))].map((t) => t.join()).sort();
    expect(answers).toEqual(['codeTaken', 'view']);
    expect((await storedGame(h)).version).toBe(0);
    // Only the device that got the game is in it.
    const winner = types(h.inbox('a'))[0] === 'view' ? 'a' : 'b';
    expect(await h.store.listConnections(CODE)).toEqual([{ connectionId: winner, code: CODE, playerId: null }]);
  });

  it('takes a device out of the game it was in before saying there is no game', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await h.say('b', { action: 'hello', code: 'WXYZ', v: 2 });

    expect(h.inbox('b')).toEqual([{ type: 'noGame', code: 'WXYZ' }]);
    expect(await h.store.getGame('WXYZ')).toBeNull();
    expect(await h.store.findConnection('b')).toBeNull();
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(false);
  });

  it('leaves a device that was turned away unable to act', async () => {
    const h = createHarness();
    await h.say('a', V2);
    h.clear();
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    expect(errorsOf(h.inbox('a'))).toEqual([NOT_JOINED]);
    expect(await h.store.getGame(CODE)).toBeNull();
  });

  it('carries on if the device goes away before it can be told', async () => {
    const h = createHarness();
    h.gone.add('a');
    await h.say('a', V2);
    await h.say('a', NEW);
    expect(h.sent).toEqual([]);
    // The game was made, and the closed socket is no longer listed in it.
    expect((await storedGame(h)).version).toBe(0);
    expect(await h.store.listConnections(CODE)).toEqual([]);
  });
});

describe('hello from a page from before v: 2', () => {
  it('is told there is no game for a code nobody made, and makes none', async () => {
    const h = createHarness();
    await h.say('a', { action: 'hello', code: CODE });
    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(await h.store.getGame(CODE)).toBeNull();
    expect(await h.store.findConnection('a')).toBeNull();
    expect(await h.store.listConnections(CODE)).toEqual([]);
  });

  it.each([[1], [0]])('treats v: %j the same way', async (v) => {
    const h = createHarness();
    await h.say('a', { action: 'hello', code: CODE, v });
    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(await h.store.getGame(CODE)).toBeNull();
  });

  it.each([['2'], [null], [2.5], [-2], [{ v: 2 }]])('reads a v of %j as none, so its `create` makes nothing', async (v) => {
    const h = createHarness();
    await h.say('a', { action: 'hello', code: CODE, v, create: true });
    expect(h.inbox('a')).toEqual([{ type: 'noGame', code: CODE }]);
    expect(await h.store.getGame(CODE)).toBeNull();
  });

  it('pays no attention to `create`: an old page never asks for a new game', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('x', { action: 'hello', code: CODE, create: true });
    expect(types(h.inbox('x'))).toEqual(['view']);
    expect(h.lastView('x').players.map((p) => p.name)).toEqual(['Ana', 'Ben']);

    // And for a code nobody has, it makes nothing.
    await h.say('y', { action: 'hello', code: 'WXYZ', create: true });
    expect(h.inbox('y')).toEqual([{ type: 'noGame', code: 'WXYZ' }]);
    expect(await h.store.getGame('WXYZ')).toBeNull();
    expect(await h.store.findConnection('y')).toBeNull();
  });

  it('opens the game a newer page made', async () => {
    const h = createHarness();
    await h.say('a', { action: 'hello', code: CODE, v: 2, create: true });
    await h.say('b', { action: 'hello', code: CODE });
    expect(types(h.inbox('b'))).toEqual(['view']);
    expect(await h.store.listConnections(CODE)).toHaveLength(2);
  });

  it('can still join and play in a game that is there', async () => {
    const h = createHarness();
    await h.newGame('a', CODE);
    await h.say('b', { action: 'hello', code: CODE });
    await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
    expect(types(h.inbox('b'))).toEqual(['view', 'welcome', 'view']);
    expect((await storedGame(h)).players.map((p) => p.name)).toEqual(['Ben']);
  });
});

describe('only "New game" makes a game', () => {
  const messages: Array<[string, Record<string, unknown>]> = [
    ['hello with no v', { action: 'hello', code: 'WXYZ' }],
    ['hello with v: 1', { action: 'hello', code: 'WXYZ', v: 1 }],
    ['hello with v: 2', { action: 'hello', code: 'WXYZ', v: 2 }],
    ['hello with a player id', { action: 'hello', code: 'WXYZ', playerId: 'player-1' }],
    ['join', { action: 'join', code: 'WXYZ', name: 'Ana' }],
    ['claim', { action: 'claim', code: 'WXYZ', playerId: 'player-1' }],
    ['act', { action: 'act', code: 'WXYZ', command: { type: 'start' } }],
    ['addHeld', { action: 'addHeld', code: 'WXYZ', name: 'Ana' }],
    ['report', { action: 'report', code: 'WXYZ', note: 'It broke.' }],
  ];

  it.each(messages)('%s for a code with no game makes none, and stores nothing', async (_what, message) => {
    const store = new MemoryStore();
    const save = vi.spyOn(store, 'saveGame');
    const h = createHarness({ store });
    await h.say('a', message);

    expect(save).not.toHaveBeenCalled();
    expect(await h.store.getGame('WXYZ')).toBeNull();
    expect(await h.store.findConnection('a')).toBeNull();
    expect(await h.store.listConnections('WXYZ')).toEqual([]);
    // The device is always told something.
    expect(h.inbox('a')).toHaveLength(1);
  });

  it('holds for every code a device tries, one after another', async () => {
    const store = new MemoryStore();
    const save = vi.spyOn(store, 'saveGame');
    const h = createHarness({ store });
    for (const code of ['AAAA', 'AAAB', 'AAAC', 'AAAD', 'AAAE']) {
      await h.say('a', { action: 'hello', code });
      await h.say('a', { action: 'join', code, name: 'Ana' });
      expect(await h.store.getGame(code)).toBeNull();
    }
    expect(save).not.toHaveBeenCalled();
    expect(await h.store.findConnection('a')).toBeNull();
  });
});

describe('join', () => {
  it('adds the player, sends welcome and then the view, and binds the device', async () => {
    const h = createHarness();
    await h.newGame('a', CODE);
    h.clear();
    await h.say('a', { action: 'join', code: CODE, name: 'Ana' });

    expect(h.inbox('a')[0]).toEqual({ type: 'welcome', code: CODE, playerId: 'player-1' });
    expect(types(h.inbox('a'))).toEqual(['welcome', 'view']);
    const view = h.lastView('a');
    expect(view.you).toEqual({ id: 'player-1', isHost: true });
    expect(view.players).toEqual([{ id: 'player-1', name: 'Ana', connected: true }]);

    expect(await h.store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'player-1' });
    const game = await storedGame(h);
    expect(game.version).toBe(1);
    expect(game.log).toEqual([
      { at: 1_000, by: null, command: { type: 'join', playerId: 'player-1', name: 'Ana' } },
    ]);
  });

  it('sends everyone in the game a view', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('c', { action: 'join', code: CODE, name: 'Cy' });

    expect(types(h.inbox('c'))).toEqual(['welcome', 'view']);
    for (const other of ['a', 'b', 's']) {
      expect(types(h.inbox(other))).toEqual(['view']);
      expect(h.lastView(other).players.map((p) => p.name)).toEqual(['Ana', 'Ben', 'Cy']);
    }
    expect(h.lastView('a').you?.id).toBe('player-1');
    expect(h.lastView('s').you).toBeNull();
  });

  it('works as the first message on a socket, for a game that is there', async () => {
    const h = createHarness();
    await h.newGame('n', 'WXYZ');
    await h.say('a', { action: 'join', code: 'wxyz', name: 'Ana' });
    expect(types(h.inbox('a'))).toEqual(['welcome', 'view']);
    expect((await storedGame(h, 'WXYZ')).players.map((p) => p.name)).toEqual(['Ana']);
  });

  it('is refused for a code with no game, without making one', async () => {
    const h = createHarness();
    await h.say('a', { action: 'join', code: 'wxyz', name: 'Ana' });
    expect(h.inbox('a')).toEqual([{ type: 'error', message: NO_GAME }]);
    expect(await h.store.getGame('WXYZ')).toBeNull();
    // Nothing stays stored for the device, so it can't act on a game that isn't there.
    expect(await h.store.findConnection('a')).toBeNull();
    expect(h.lines).toContain(`join WXYZ a -> refused: ${NO_GAME}`);
  });

  it('is refused when the game went away after the device opened it, and the device stays as it was', async () => {
    const store = new MemoryStore();
    const h = createHarness({ store });
    await h.newGame('a', CODE);
    vi.spyOn(store, 'getGame').mockResolvedValue(null);
    h.clear();
    await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
    expect(h.inbox('a')).toEqual([{ type: 'error', message: NO_GAME }]);
    expect(await h.store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: null });
  });

  it('sends a refusal to the sender only, and leaves the device unbound', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('s', { action: 'join', code: CODE, name: '   ' });

    expect(h.sent).toEqual([{ to: 's', message: { type: 'error', message: FAKE_NAME_NEEDED } }]);
    expect(await h.store.findConnection('s')).toEqual({ connectionId: 's', code: CODE, playerId: null });
    expect((await storedGame(h)).players).toHaveLength(2);
  });

  it('passes on the engine refusing a join once the game has started', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    h.clear();
    await h.say('s', { action: 'join', code: CODE, name: 'Cy' });
    expect(h.sent).toEqual([{ to: 's', message: { type: 'error', message: FAKE_STARTED } }]);
  });

  it('answers a second join from the same device without adding anyone', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'join', code: CODE, name: 'Ana again' });

    expect(h.sent.map((s) => s.to)).toEqual(['a', 'a']);
    expect(h.inbox('a')[0]).toEqual({ type: 'welcome', code: CODE, playerId: 'player-1' });
    expect(h.lastView('a').players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    expect((await storedGame(h)).version).toBe(2);
  });

  it('refuses a name that is not text', async () => {
    const h = createHarness();
    await h.say('a', { action: 'join', code: CODE, name: 42 });
    expect(h.inbox('a')).toEqual([{ type: 'error', message: BAD_MESSAGE }]);
  });
});

describe('claim', () => {
  it("binds the device to an existing player, sends welcome, then everyone's views", async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await handleDisconnect(h.deps, 'b');
    h.clear();

    await h.say('s', { action: 'claim', code: CODE, playerId: ben });

    expect(types(h.inbox('s'))).toEqual(['welcome', 'view']);
    expect(h.inbox('s')[0]).toEqual({ type: 'welcome', code: CODE, playerId: ben });
    expect(h.lastView('s').you).toEqual({ id: ben, isHost: false });
    expect(await h.store.findConnection('s')).toEqual({ connectionId: 's', code: CODE, playerId: ben });
    expect(types(h.inbox('a'))).toEqual(['view']);
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(true);
  });

  it('works from a device that has not said hello', async () => {
    const h = createHarness();
    const { ana } = await lobby(h);
    await h.say('new-phone', { action: 'claim', code: CODE, playerId: ana });
    expect(types(h.inbox('new-phone'))).toEqual(['welcome', 'view']);
    expect(h.lastView('new-phone').you?.id).toBe(ana);
  });

  it("refuses a player who isn't in the game", async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('s', { action: 'claim', code: CODE, playerId: 'made-up' });
    expect(h.sent).toEqual([{ to: 's', message: { type: 'error', message: NO_PLAYER } }]);
    expect((await h.store.findConnection('s'))?.playerId).toBeNull();
  });

  it('refuses a code with no game, without making one', async () => {
    const h = createHarness();
    await h.say('a', { action: 'claim', code: 'WXYZ', playerId: 'player-1' });
    expect(h.inbox('a')).toEqual([{ type: 'error', message: NO_GAME }]);
    expect(await h.store.getGame('WXYZ')).toBeNull();
    // Nothing stays stored for the device either.
    expect(await h.store.findConnection('a')).toBeNull();
    expect(await h.store.listConnections('WXYZ')).toEqual([]);
  });
});

describe('a game with as many devices open as it may have', () => {
  /** Ana, Ben and the watcher from `lobby`, and then devices that only watch, up to the limit. */
  async function crowd(h: Harness): Promise<{ ana: string; ben: string }> {
    const players = await lobby(h);
    for (let i = 3; i < MAX_CONNECTIONS_PER_GAME; i++) await h.say(`w${i}`, { action: 'hello', code: CODE, v: 2 });
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME);
    h.clear();
    h.lines.length = 0;
    return players;
  }

  it('is 64 devices', () => {
    expect(MAX_CONNECTIONS_PER_GAME).toBe(64);
  });

  it('turns the next hello away, tells only that device, and stores nothing for it', async () => {
    const h = createHarness();
    const { ben } = await crowd(h);

    await h.say('x', { action: 'hello', code: CODE, v: 2 });
    // Whoever it says it is, and whatever page it is.
    await h.say('y', { action: 'hello', code: CODE, v: 2, playerId: ben });
    await h.say('z', { action: 'hello', code: CODE });

    expect(h.sent).toEqual([
      { to: 'x', message: { type: 'error', message: GAME_CROWDED } },
      { to: 'y', message: { type: 'error', message: GAME_CROWDED } },
      { to: 'z', message: { type: 'error', message: GAME_CROWDED } },
    ]);
    for (const device of ['x', 'y', 'z']) expect(await h.store.findConnection(device)).toBeNull();
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME);
    expect(h.lines).toContain(`hello ABCD x -> refused: ${GAME_CROWDED}`);
  });

  it('turns a join away, and adds nobody', async () => {
    const h = createHarness();
    await crowd(h);
    const before = await storedGame(h);

    await h.say('x', { action: 'join', code: CODE, name: 'Cy' });

    expect(h.sent).toEqual([{ to: 'x', message: { type: 'error', message: GAME_CROWDED } }]);
    expect(await storedGame(h)).toEqual(before);
    expect(await h.store.findConnection('x')).toBeNull();
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME);
    expect(h.lines).toEqual([`join ABCD x -> refused: ${GAME_CROWDED}`]);
  });

  it('turns a claim away, and leaves the player on the device they had', async () => {
    const h = createHarness();
    const { ben } = await crowd(h);

    await h.say('x', { action: 'claim', code: CODE, playerId: ben });

    expect(h.sent).toEqual([{ to: 'x', message: { type: 'error', message: GAME_CROWDED } }]);
    expect(await h.store.findConnection('x')).toBeNull();
    expect((await h.store.findConnection('b'))?.playerId).toBe(ben);
    expect(h.lines).toEqual([`claim ABCD x -> refused: ${GAME_CROWDED}`]);
  });

  it('goes on serving every device it already has', async () => {
    const h = createHarness();
    const { ana, ben } = await crowd(h);

    // A phone that wakes says hello again on the socket it has.
    await h.say('b', { action: 'hello', code: CODE, v: 2, playerId: ben });
    expect(h.sent.map((s) => [s.to, s.message.type])).toEqual([['b', 'view']]);
    h.clear();

    // A device that was only watching joins, and one that is in switches who it shows.
    await h.say('s', { action: 'join', code: CODE, name: 'Cy' });
    expect(types(h.inbox('s'))).toEqual(['welcome', 'view']);
    h.clear();
    await h.say('w3', { action: 'claim', code: CODE, playerId: ana });
    expect(types(h.inbox('w3'))).toEqual(['welcome', 'view']);
    h.clear();

    // And a move still reaches all of them.
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });
    expect(h.sent).toHaveLength(MAX_CONNECTIONS_PER_GAME);
    expect(h.sent.every((s) => s.message.type === 'view')).toBe(true);
    expect((await storedGame(h)).players.map((p) => p.name)).toEqual(['Anabel', 'Ben', 'Cy']);
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME);
  });

  it('has room again as soon as a device leaves', async () => {
    const h = createHarness();
    await crowd(h);
    await h.say('x', { action: 'hello', code: CODE, v: 2 });
    expect(errorsOf(h.inbox('x'))).toEqual([GAME_CROWDED]);

    await handleDisconnect(h.deps, 'w10');
    h.clear();
    await h.say('x', { action: 'hello', code: CODE, v: 2 });
    expect(types(h.inbox('x'))).toEqual(['view']);
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME);
  });

  it('has room again when a device it listed turns out to be gone', async () => {
    const h = createHarness();
    await crowd(h);
    // Two phones went away without a goodbye. The next move finds out and forgets them.
    h.gone.add('w20');
    h.gone.add('w21');
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });
    expect(await h.store.listConnections(CODE)).toHaveLength(MAX_CONNECTIONS_PER_GAME - 2);

    h.clear();
    await h.say('x', { action: 'join', code: CODE, name: 'Cy' });
    expect(types(h.inbox('x'))).toEqual(['welcome', 'view']);
  });

  it('counts each game on its own', async () => {
    const h = createHarness();
    await crowd(h);
    await h.newGame('x', 'WXYZ');
    expect(types(h.inbox('x'))).toEqual(['view']);
    await h.say('y', { action: 'join', code: 'WXYZ', name: 'Zed' });
    expect(types(h.inbox('y'))).toEqual(['welcome', 'view']);
  });

  it('still tells a page asking for a new game that the code is taken', async () => {
    const h = createHarness();
    await crowd(h);
    await h.newGame('x', CODE);
    expect(h.inbox('x')).toEqual([{ type: 'codeTaken', code: CODE }]);
  });

  it('takes a device that comes over from another game out of that one, and turns it away', async () => {
    const h = createHarness();
    await crowd(h);
    await h.newGame('x', 'WXYZ');
    h.clear();
    await h.say('x', { action: 'hello', code: CODE, v: 2 });
    expect(h.inbox('x')).toEqual([{ type: 'error', message: GAME_CROWDED }]);
    expect(await h.store.findConnection('x')).toBeNull();
    expect(await h.store.listConnections('WXYZ')).toEqual([]);
  });

  it('lets a device in one under the limit, and not the one after it', async () => {
    const h = createHarness();
    await h.newGame('d0', CODE);
    for (let i = 1; i < MAX_CONNECTIONS_PER_GAME; i++) {
      await h.say(`d${i}`, { action: 'hello', code: CODE, v: 2 });
      expect(types(h.inbox(`d${i}`))).toEqual(['view']);
    }
    await h.say('over', { action: 'hello', code: CODE, v: 2 });
    expect(h.inbox('over')).toEqual([{ type: 'error', message: GAME_CROWDED }]);
  });
});

describe('act', () => {
  it('applies the command as the bound player, saves, and sends every device its own view', async () => {
    const h = createHarness();
    const { ana, ben } = await lobby(h);
    h.clock.now = 5_000;
    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } });

    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b', 's']);
    expect(h.sent.every((s) => s.message.type === 'view')).toBe(true);
    expect(h.lastView('a').you).toEqual({ id: ana, isHost: true });
    expect(h.lastView('b').you).toEqual({ id: ben, isHost: false });
    expect(h.lastView('s').you).toBeNull();
    for (const device of ['a', 'b', 's']) {
      expect(h.lastView(device).version).toBe(3);
      expect(h.lastView(device).players.map((p) => p.name)).toEqual(['Ana', 'Benny']);
    }

    const game = await storedGame(h);
    expect(game.version).toBe(3);
    expect(game.updatedAt).toBe(5_000);
    expect(game.log.at(-1)).toEqual({ at: 5_000, by: ben, command: { type: 'rename', name: 'Benny' } });
  });

  it('puts the server’s clock on every view it sends, for the table’s timer', async () => {
    const h = createHarness();
    h.clock.now = 4_000;
    await h.say('a', { action: 'hello', code: CODE, create: true, v: 2 });
    expect(h.inbox('a')).toEqual([{ type: 'view', view: h.lastView('a'), now: 4_000 }]);

    h.clock.now = 6_500;
    await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
    await h.say('s', { action: 'hello', code: CODE });
    h.clear();
    h.clock.now = 9_250;
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anna' } });
    // The player's phone and the device that only watches are told the same time.
    expect(h.sent.map((s) => [s.to, s.message.type === 'view' ? s.message.now : null]).sort()).toEqual([
      ['a', 9_250],
      ['s', 9_250],
    ]);
  });

  it('never answers a refused timeUp with an error: the phone sent it on its own', async () => {
    const h = createHarness();
    await lobby(h);
    h.clock.now = 7_000;
    // The stand-in engine refuses it, as the real one does when the guess is already locked.
    await h.say('b', { action: 'act', code: CODE, command: { type: 'timeUp' } });

    // No error to show. The phone gets its own view again, with the server's time on it,
    // and nobody else hears a thing.
    expect(h.sent).toEqual([{ to: 'b', message: { type: 'view', view: h.lastView('b'), now: 7_000 } }]);
    expect(h.lastView('b').you).toEqual({ id: 'player-2', isHost: false });
    expect((await storedGame(h)).version).toBe(2);
    expect(h.lines.at(-1)).toBe(`act ${CODE} timeUp by player-2 -> refused: ${FAKE_REFUSAL}`);

    // The same from a device that isn't a player, and for a game that isn't there: nothing at all.
    h.clear();
    await h.say('s', { action: 'act', code: CODE, command: { type: 'timeUp' } });
    await h.say('never-said-hello', { action: 'act', code: CODE, command: { type: 'timeUp' } });
    expect(h.sent).toEqual([]);
    expect(h.lines.at(-1)).toBe(`act ${CODE} timeUp from never-said-hello -> refused: ${NOT_JOINED}`);
  });

  it("gives the engine the handler's randomness", async () => {
    // 0.75 of the way through two players lands on the second.
    const h = createHarness({ random: () => 0.75 });
    const { ben } = await lobby(h);
    await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: 'ignored' } });
    expect((await storedGame(h)).lobby.firstJudge).toBe(ben);
  });

  it('sends a refusal to the sender only and saves nothing', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('b', { action: 'act', code: CODE, command: { type: 'start' } });

    expect(h.sent).toEqual([{ to: 'b', message: { type: 'error', message: FAKE_HOST_ONLY } }]);
    expect((await storedGame(h)).version).toBe(2);
  });

  it('refuses a device that has not joined', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('s', { action: 'act', code: CODE, command: { type: 'start' } });
    await h.say('never-said-hello', { action: 'act', code: CODE, command: { type: 'start' } });

    expect(h.sent).toEqual([
      { to: 's', message: { type: 'error', message: NOT_JOINED } },
      { to: 'never-said-hello', message: { type: 'error', message: NOT_JOINED } },
    ]);
    expect((await storedGame(h)).status).toBe('lobby');
  });

  it('refuses a command for a game the device is not in', async () => {
    const h = createHarness();
    await lobby(h);
    await h.newGame('x', 'WXYZ');
    h.clear();
    await h.say('a', { action: 'act', code: 'WXYZ', command: { type: 'start' } });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: NOT_JOINED } }]);
  });

  it('treats a player who left as a device that is only watching', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('b', { action: 'act', code: CODE, command: { type: 'leave' } });
    expect(h.lastView('b').you).toBeNull();
    expect(h.lastView('a').players.map((p) => p.name)).toEqual(['Ana']);
    h.clear();

    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Ghost' } });
    expect(h.sent).toEqual([{ to: 'b', message: { type: 'error', message: NOT_JOINED } }]);

    // And they can join again from the same device.
    await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
    expect(h.lastView('b').you?.id).toBe('player-3');
  });

  it.each([
    ['join through act', { type: 'join', playerId: 'sneaky', name: 'Eve' }],
    ['an unknown command', { type: 'winTheGame' }],
    ['a command with no type', { name: 'Ana' }],
    ['a pick that is not a list', { type: 'pick', cards: 'all of them' }],
    ['an order holding something that is not a card', { type: 'setGuess', order: [1, '2', 3] }],
    ['a reveal with no choice', { type: 'reveal' }],
    ['a command that is not an object', 'start'],
  ])('refuses %s before it reaches the engine', async (_what, command) => {
    const apply = vi.fn(fakeEngine.applyCommand);
    const h = createHarness({ engine: { ...fakeEngine, applyCommand: apply } });
    await lobby(h);
    apply.mockClear();

    await h.say('a', { action: 'act', code: CODE, command });

    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: BAD_COMMAND } }]);
    expect(apply).not.toHaveBeenCalled();
  });

  it('hands the engine a clean command, without fields that do not belong to it', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', {
      action: 'act',
      code: CODE,
      command: { type: 'rename', name: 'Anabel', isHost: true, extra: { junk: [1, 2, 3] } },
    });
    expect((await storedGame(h)).log.at(-1)?.command).toEqual({ type: 'rename', name: 'Anabel' });
  });
});

describe('version conflicts', () => {
  /**
   * A store where another device's command lands just after a read, as many times as `races`
   * says. Whoever read first then finds their save refused.
   */
  class RacingStore extends MemoryStore {
    races = 0;
    private landed = 0;

    override async getGame(code: string): Promise<Game | null> {
      const game = await super.getGame(code);
      if (game && this.races > 0) {
        this.races--;
        const theirs = fakeEngine.applyCommand(
          game,
          'player-1',
          { type: 'rename', name: `Ana ${++this.landed}` },
          { now: 2_000, random: () => 0 },
        );
        if (!theirs.ok) throw new Error(theirs.error);
        await super.saveGame(theirs.game, game.version);
      }
      return game;
    }
  }

  it('reads the game again and applies the command on top of the one that saved first', async () => {
    const store = new RacingStore();
    const h = createHarness({ store });
    await lobby(h);

    store.races = 1;
    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } });

    const game = await storedGame(h);
    expect(game.version).toBe(4);
    expect(game.players.map((p) => p.name)).toEqual(['Ana 1', 'Benny']);
    // One view each, of the final game. Nothing was sent for the attempt that lost.
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b', 's']);
    expect(h.lastView('s').version).toBe(4);
    expect(errorsOf(h.inbox('b'))).toEqual([]);
  });

  it(`keeps trying up to ${MAX_SAVE_ATTEMPTS} times`, async () => {
    const store = new RacingStore();
    const h = createHarness({ store });
    await lobby(h);

    store.races = MAX_SAVE_ATTEMPTS - 1;
    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } });

    const game = await storedGame(h);
    expect(game.version).toBe(2 + MAX_SAVE_ATTEMPTS);
    expect(game.players[1]?.name).toBe('Benny');
    expect(errorsOf(h.inbox('b'))).toEqual([]);
  });

  it('then gives up and tells the sender, without saving the command', async () => {
    const store = new RacingStore();
    const h = createHarness({ store });
    await lobby(h);

    store.races = MAX_SAVE_ATTEMPTS;
    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } });

    expect(h.sent).toEqual([{ to: 'b', message: { type: 'error', message: BUSY } }]);
    const game = await storedGame(h);
    expect(game.version).toBe(2 + MAX_SAVE_ATTEMPTS);
    expect(game.players[1]?.name).toBe('Ben');
  });

  it('retries a join the same way, keeping the one player id', async () => {
    const store = new RacingStore();
    const h = createHarness({ store });
    await lobby(h);

    store.races = 2;
    await h.say('c', { action: 'join', code: CODE, name: 'Cy' });

    expect(h.inbox('c')[0]).toEqual({ type: 'welcome', code: CODE, playerId: 'player-3' });
    const game = await storedGame(h);
    expect(game.version).toBe(5);
    expect(game.players.map((p) => p.id)).toEqual(['player-1', 'player-2', 'player-3']);
  });

  it('saves both when two players act at the same moment', async () => {
    const h = createHarness();
    await lobby(h);
    await Promise.all([
      h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } }),
      h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } }),
    ]);
    const game = await storedGame(h);
    expect(game.version).toBe(4);
    expect(game.players.map((p) => p.name)).toEqual(['Anabel', 'Benny']);
    expect(errorsOf(h.sent.map((s) => s.message))).toEqual([]);
  });
});

describe('presence', () => {
  it('keeps a player connected while any of their tabs is open', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    const benIsConnected = (device: string): boolean | undefined =>
      h.lastView(device).players.find((p) => p.id === ben)?.connected;

    // A second tab for Ben. He was already online, so only the new tab needs a view.
    await h.say('b2', { action: 'hello', code: CODE, playerId: ben });
    expect(h.sent.map((s) => s.to)).toEqual(['b2']);
    expect(h.lastView('b2').you?.id).toBe(ben);
    expect(benIsConnected('b2')).toBe(true);
    h.clear();

    // The first tab closes. Ben is still here on the second, so nothing changes for anyone.
    await handleDisconnect(h.deps, 'b');
    expect(h.sent).toEqual([]);
    expect((await h.store.listConnections(CODE)).map((c) => c.connectionId).sort()).toEqual(['a', 'b2', 's']);

    // The second tab closes. Now he is offline, and everyone left is told.
    await handleDisconnect(h.deps, 'b2');
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 's']);
    expect(benIsConnected('a')).toBe(false);
    expect(benIsConnected('s')).toBe(false);
    expect(h.lastView('a').players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    h.clear();

    // He comes back.
    await h.say('b3', { action: 'hello', code: CODE, playerId: ben });
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b3', 's']);
    expect(benIsConnected('a')).toBe(true);
  });

  it('shows both tabs the same player after a command', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    await h.say('b2', { action: 'hello', code: CODE, playerId: ben });
    h.clear();
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });
    expect(h.lastView('b').you?.id).toBe(ben);
    expect(h.lastView('b2').you?.id).toBe(ben);
  });

  it('says nothing when a device that was only watching leaves', async () => {
    const h = createHarness();
    await lobby(h);
    await handleDisconnect(h.deps, 's');
    expect(h.sent).toEqual([]);
    expect(await h.store.findConnection('s')).toBeNull();
  });

  it('ignores a disconnect for a connection it never heard from', async () => {
    const h = createHarness();
    await expect(handleDisconnect(h.deps, 'stranger')).resolves.toBeUndefined();
    expect(h.sent).toEqual([]);
  });
});

describe('gone connections', () => {
  it('removes a connection a view could not reach, and still serves everyone else', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    h.gone.add('b');

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });

    expect(await h.store.findConnection('b')).toBeNull();
    expect((await storedGame(h)).players[0]?.name).toBe('Anabel');
    expect(errorsOf(h.inbox('a'))).toEqual([]);
    // Ben's only device is gone, so the others end up with a view that shows him offline.
    for (const device of ['a', 's']) {
      expect(h.lastView(device).players.find((p) => p.id === ben)?.connected).toBe(false);
      expect(h.lastView(device).players[0]?.name).toBe('Anabel');
    }
  });

  it("doesn't send a second round of views when the gone device wasn't a player's last", async () => {
    const h = createHarness();
    await lobby(h);
    h.gone.add('s');
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });
    expect(await h.store.findConnection('s')).toBeNull();
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b']);
  });

  it('cleans up when the sender itself has gone', async () => {
    const h = createHarness();
    const { ben } = await lobby(h);
    h.gone.add('b');
    await expect(h.say('b', { action: 'ping' })).resolves.toBeUndefined();
    expect(await h.store.findConnection('b')).toBeNull();
    expect(h.lastView('a').players.find((p) => p.id === ben)?.connected).toBe(false);
  });

  it('leaves a connection alone when a send fails for another reason', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = createHarness();
    await lobby(h);
    h.unreachable.add('b');

    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });

    expect(await h.store.findConnection('b')).not.toBeNull();
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 's']);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe('malformed input', () => {
  it.each([
    ['text that is not JSON', 'hello there'],
    ['an empty frame', ''],
    ['a JSON list', '[]'],
    ['a JSON string', '"hello"'],
    ['null', 'null'],
    ['an object with no action', '{}'],
    ['an action that is not text', '{"action":5}'],
    ['an unknown action', '{"action":"dance","code":"ABCD"}'],
    ['a claim with no player', '{"action":"claim","code":"ABCD"}'],
  ])('answers %s with an error', async (_what, raw) => {
    const h = createHarness();
    await expect(h.say('a', raw)).resolves.toBeUndefined();
    expect(h.inbox('a')).toEqual([{ type: 'error', message: BAD_MESSAGE }]);
  });

  it('answers ping with pong', async () => {
    const h = createHarness();
    await h.say('a', { action: 'ping' });
    expect(h.inbox('a')).toEqual([{ type: 'pong' }]);
    expect(await h.store.findConnection('a')).toBeNull();
  });

  it('tells the sender when something breaks on our side, and does not throw', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new MemoryStore();
    const h = createHarness({ store });
    await lobby(h);
    vi.spyOn(store, 'getGame').mockRejectedValue(new Error('the database is down'));

    await expect(
      h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } }),
    ).resolves.toBeUndefined();

    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: WENT_WRONG } }]);
    expect(errors).toHaveBeenCalled();
  });

  it('tells the sender when the engine throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = createHarness({
      engine: {
        ...fakeEngine,
        applyCommand: (game, by, command, ctx) => {
          if (command.type === 'start') throw new Error('engine bug');
          return fakeEngine.applyCommand(game, by, command, ctx);
        },
      },
    });
    await lobby(h);
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: WENT_WRONG } }]);
    expect((await storedGame(h)).status).toBe('lobby');
  });
});

describe('log', () => {
  it('writes one line per command', async () => {
    const h = createHarness();
    await lobby(h);
    h.lines.length = 0;
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Anabel' } });
    await h.say('b', { action: 'act', code: CODE, command: { type: 'start' } });
    await h.say('s', { action: 'act', code: CODE, command: { type: 'start' } });
    await h.say('s', 'gibberish');
    await handleDisconnect(h.deps, 's');
    expect(h.lines).toEqual([
      'act ABCD rename by player-1 -> v3',
      `act ABCD start by player-2 -> refused: ${FAKE_HOST_ONLY}`,
      `act ABCD start from s -> refused: ${NOT_JOINED}`,
      `message from s -> refused: ${BAD_MESSAGE}`,
      'disconnect s ABCD',
    ]);
  });

  it('cuts a UUID to its first block and leaves other ids whole', async () => {
    const h = createHarness();
    h.deps.newPlayerId = () => 'd19aa43b-6694-46b3-b857-fc399a3d6acf';
    await h.newGame('n', CODE);
    h.lines.length = 0;
    await h.say('L0SM9cOFvHcCIhw=', { action: 'join', code: CODE, name: 'Ana' });
    expect(h.lines).toEqual(['join ABCD L0SM9cOFvHcCIhw= -> player d19aa43b v1']);
  });
});

// Keeps the fake honest about the one refusal the tests above don't otherwise reach.
it('the fake engine refuses commands it does not know', () => {
  const game = fakeEngine.createGame(CODE, 0);
  const joined = fakeEngine.applyCommand(game, null, { type: 'join', playerId: 'p', name: 'Ana' }, { now: 0, random: () => 0 });
  if (!joined.ok) throw new Error(joined.error);
  expect(fakeEngine.applyCommand(joined.game, 'p', { type: 'flip' }, { now: 0, random: () => 0 })).toEqual({
    ok: false,
    error: FAKE_REFUSAL,
  });
  expect(game.players).toEqual([]);
});

describe('mayConnect', () => {
  it('lets every device in when the site has no password', () => {
    expect(mayConnect(undefined, undefined)).toBe(true);
    expect(mayConnect('', undefined)).toBe(true);
    expect(mayConnect('   ', 'anything')).toBe(true);
  });

  it('wants the password once one is set', () => {
    expect(mayConnect('goose chase', 'goose chase')).toBe(true);
    expect(mayConnect('goose chase', undefined)).toBe(false);
    expect(mayConnect('goose chase', '')).toBe(false);
    expect(mayConnect('goose chase', 'goose')).toBe(false);
    expect(mayConnect('goose chase', 'goose chase 2')).toBe(false);
  });

  it('forgives what phones do to typing', () => {
    expect(mayConnect('Goose Chase', '  goose   chase ')).toBe(true);
    expect(mayConnect("don't know me", 'Don\u2019t know me')).toBe(true);
  });

  it('refuses anything that is not text', () => {
    expect(mayConnect('goose chase', null)).toBe(false);
    expect(mayConnect('goose chase', ['goose chase'])).toBe(false);
    expect(mayConnect('goose chase', 42)).toBe(false);
  });
});
