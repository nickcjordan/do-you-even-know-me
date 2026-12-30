// One phone that seats several players. The phone says who it holds (`held`), every one of them
// counts as connected, and the phone only ever gets the view of the one player it is showing.

import { actingNow } from '@dykm/engine';
import type { Command, Game, GameView, PlayerId, ServerMessage } from '@dykm/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DynamoStore, connectionKey, gameKey } from './dynamo-store.js';
import { BUSY, MAX_SAVE_ATTEMPTS, NOT_JOINED, NO_GAME, handleDisconnect } from './handler.js';
import { MemoryStore } from './memory-store.js';
import { BAD_MESSAGE, MAX_HELD, parseClientMessage } from './messages.js';
import { engine as realEngine } from './real-engine.js';
import { VersionConflictError, type Store } from './store.js';
import { FakeDynamo } from './testing/fake-dynamo.js';
import { FAKE_NAME_NEEDED, FAKE_STARTED } from './testing/fake-engine.js';
import { createHarness, type Harness } from './testing/harness.js';

const CODE = 'HELD';

afterEach(() => {
  vi.restoreAllMocks();
});

async function storedGame(h: Harness): Promise<Game> {
  const game = await h.store.getGame(CODE);
  if (!game) throw new Error(`no game ${CODE}`);
  return game;
}

function types(messages: ServerMessage[]): string[] {
  return messages.map((m) => m.type);
}

function connected(view: GameView): Record<string, boolean> {
  return Object.fromEntries(view.players.map((p) => [p.name, p.connected]));
}

/** Ana (the host, player-1) on phone `a`, Ben (player-2) on phone `b`, and `s` only watching. */
async function lobby(h: Harness): Promise<void> {
  await h.newGame('a', CODE);
  await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
  await h.say('b', { action: 'join', code: CODE, name: 'Ben' });
  await h.say('s', { action: 'hello', code: CODE });
  h.clear();
  h.lines.length = 0;
}

// ---------------------------------------------------------------------------
// Reading the messages
// ---------------------------------------------------------------------------

describe('reading held players off the wire', () => {
  const hello = (extra: Record<string, unknown>): unknown => {
    const parsed = parseClientMessage(JSON.stringify({ action: 'hello', code: CODE, ...extra }));
    return parsed.ok ? parsed.message : parsed.error;
  };

  it('keeps the list a phone sends with its hello', () => {
    expect(hello({ playerId: 'p1', held: ['p1', 'p2'] })).toEqual({
      action: 'hello',
      code: CODE,
      playerId: 'p1',
      held: ['p1', 'p2'],
    });
    expect(hello({ held: ['p2'] })).toEqual({ action: 'hello', code: CODE, held: ['p2'] });
  });

  it('leaves the field out when there is no list, as every phone did before', () => {
    expect(hello({ playerId: 'p1' })).toEqual({ action: 'hello', code: CODE, playerId: 'p1' });
    for (const held of [undefined, null, [], 'p1', 7, { 0: 'p1' }]) {
      expect(hello({ playerId: 'p1', held })).toEqual({ action: 'hello', code: CODE, playerId: 'p1' });
    }
  });

  it('skips what is not an id, counts a repeat once, and stops at the most a phone can hold', () => {
    expect(hello({ held: ['p1', 7, null, '', 'p1', ['p3'], 'p2', 'x'.repeat(201)] })).toEqual({
      action: 'hello',
      code: CODE,
      held: ['p1', 'p2'],
    });
    const many = Array.from({ length: MAX_HELD + 10 }, (_, i) => `p${i}`);
    const parsed = hello({ held: many }) as { held: string[] };
    expect(parsed.held).toEqual(many.slice(0, MAX_HELD));
  });

  it('reads addHeld, and wants a name that is text', () => {
    expect(parseClientMessage(JSON.stringify({ action: 'addHeld', code: 'held', name: 'Ben', extra: 1 }))).toEqual({
      ok: true,
      message: { action: 'addHeld', code: CODE, name: 'Ben' },
    });
    expect(parseClientMessage(JSON.stringify({ action: 'addHeld', code: CODE }))).toEqual({ ok: false, error: BAD_MESSAGE });
    expect(parseClientMessage(JSON.stringify({ action: 'addHeld', code: CODE, name: 5 }))).toEqual({
      ok: false,
      error: BAD_MESSAGE,
    });
  });
});

// ---------------------------------------------------------------------------
// The stores
// ---------------------------------------------------------------------------

const stores: [string, () => Store][] = [
  ['MemoryStore', () => new MemoryStore()],
  ['DynamoStore', () => new DynamoStore({ client: new FakeDynamo().client, tableName: 'games' })],
];

describe.each(stores)('held players on %s', (_name, makeStore) => {
  it('keeps the list with the connection, and leaves it off a connection that has none', async () => {
    const store = makeStore();
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1', held: ['p1', 'p2'] });
    await store.addConnection({ connectionId: 'b', code: CODE, playerId: 'p3' });
    await store.addConnection({ connectionId: 'c', code: CODE, playerId: null, held: [] });

    const a = { connectionId: 'a', code: CODE, playerId: 'p1', held: ['p1', 'p2'] };
    const b = { connectionId: 'b', code: CODE, playerId: 'p3' };
    const c = { connectionId: 'c', code: CODE, playerId: null };
    expect(await store.findConnection('a')).toEqual(a);
    expect(await store.findConnection('b')).toEqual(b);
    expect(await store.findConnection('c')).toEqual(c);
    const listed = await store.listConnections(CODE);
    expect(listed.sort((x, y) => x.connectionId.localeCompare(y.connectionId))).toEqual([a, b, c]);
    expect(await store.removeConnection('a')).toEqual(a);
    expect(await store.removeConnection('b')).toEqual(b);
  });

  it('sets and clears the list without touching the player the connection shows', async () => {
    const store = makeStore();
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1' });
    await store.setConnectionHeld('a', ['p1', 'p2']);
    expect(await store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'p1', held: ['p1', 'p2'] });

    // And the other way round: showing someone else keeps the list.
    await store.setConnectionPlayer('a', 'p2');
    expect(await store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'p2', held: ['p1', 'p2'] });

    await store.setConnectionHeld('a', []);
    expect(await store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'p2' });
    expect(await store.listConnections(CODE)).toEqual([{ connectionId: 'a', code: CODE, playerId: 'p2' }]);
  });

  it("doesn't bring a connection back by setting its list after it closed", async () => {
    const store = makeStore();
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1' });
    await store.removeConnection('a');
    await store.setConnectionHeld('a', ['p1', 'p2']);
    await store.setConnectionHeld('never', ['p1']);
    expect(await store.findConnection('a')).toBeNull();
    expect(await store.listConnections(CODE)).toEqual([]);
  });

  it('is not changed by later edits to the list that was given or read', async () => {
    const store = makeStore();
    const held = ['p1', 'p2'];
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1', held });
    held.push('p3');
    const read = await store.findConnection('a');
    read?.held?.push('p4');
    (await store.listConnections(CODE))[0]?.held?.push('p5');
    const again = ['p1', 'p2'];
    await store.setConnectionHeld('a', again);
    again.push('p6');
    expect((await store.findConnection('a'))?.held).toEqual(['p1', 'p2']);
  });
});

describe('DynamoStore items for held players', () => {
  it('writes `held` on the connection item only when the phone holds someone', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games', now: () => 1_000_000 });
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1', held: ['p1', 'p2'] });
    await store.addConnection({ connectionId: 'b', code: CODE, playerId: 'p3' });
    expect(db.item(gameKey(CODE), connectionKey('a'))).toEqual({
      pk: gameKey(CODE),
      sk: connectionKey('a'),
      connectionId: 'a',
      playerId: 'p1',
      held: ['p1', 'p2'],
      ttl: 1_000 + 24 * 60 * 60,
    });
    expect(Object.keys(db.item(gameKey(CODE), connectionKey('b')) ?? {}).sort()).toEqual(['connectionId', 'pk', 'playerId', 'sk', 'ttl']);
    // The lookup item is as it always was.
    expect(db.item(connectionKey('a'), 'META')).toEqual({ pk: connectionKey('a'), sk: 'META', code: CODE, ttl: 1_000 + 24 * 60 * 60 });
  });

  it('reads an item with a `held` that is not a list of ids as holding nobody', async () => {
    const db = new FakeDynamo();
    const store = new DynamoStore({ client: db.client, tableName: 'games' });
    await store.addConnection({ connectionId: 'a', code: CODE, playerId: 'p1' });
    const item = db.item(gameKey(CODE), connectionKey('a'));
    if (!item) throw new Error('no item');
    item.held = 'p2';
    expect(await store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'p1' });
    item.held = [7, 'p2', null];
    expect(await store.findConnection('a')).toEqual({ connectionId: 'a', code: CODE, playerId: 'p1', held: ['p2'] });
  });
});

// ---------------------------------------------------------------------------
// The handler, with the stand-in engine
// ---------------------------------------------------------------------------

describe('addHeld', () => {
  it('adds a player the phone holds too, answers with the new id, and goes on showing the same player', async () => {
    const h = createHarness();
    await lobby(h);

    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });

    expect((await storedGame(h)).players.map((p) => [p.id, p.name])).toEqual([
      ['player-1', 'Ana'],
      ['player-2', 'Ben'],
      ['player-3', 'Cy'],
    ]);
    // The answer, then the view, and the view is still Ana's.
    expect(h.inbox('a')).toEqual([
      { type: 'held', code: CODE, playerId: 'player-3' },
      { type: 'view', view: h.lastView('a'), now: h.clock.now },
    ]);
    expect(h.lastView('a').you).toEqual({ id: 'player-1', isHost: true });
    expect(await h.store.findConnection('a')).toEqual({
      connectionId: 'a',
      code: CODE,
      playerId: 'player-1',
      held: ['player-1', 'player-3'],
    });
    // Everyone sees the new player, and sees them as here.
    expect(types(h.inbox('b'))).toEqual(['view']);
    expect(types(h.inbox('s'))).toEqual(['view']);
    expect(connected(h.lastView('s'))).toEqual({ Ana: true, Ben: true, Cy: true });
    expect(h.lines).toEqual([`addHeld ${CODE} a -> player player-3 v3`]);
  });

  it('adds one after another to the same phone', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Di' });
    expect((await h.store.findConnection('a'))?.held).toEqual(['player-1', 'player-3', 'player-4']);
    expect(connected(h.lastView('b'))).toEqual({ Ana: true, Ben: true, Cy: true, Di: true });
  });

  it('adds to the phone, not to the player it happens to be showing', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-3' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Di' });
    expect(await h.store.findConnection('a')).toEqual({
      connectionId: 'a',
      code: CODE,
      playerId: 'player-3',
      held: ['player-1', 'player-3', 'player-4'],
    });
  });

  it('is refused for a device that has not joined, and adds nobody', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('s', { action: 'addHeld', code: CODE, name: 'Cy' });
    await h.say('new', { action: 'addHeld', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'addHeld', code: 'WXYZ', name: 'Cy' });
    expect(h.sent).toEqual([
      { to: 's', message: { type: 'error', message: NOT_JOINED } },
      { to: 'new', message: { type: 'error', message: NOT_JOINED } },
      { to: 'a', message: { type: 'error', message: NOT_JOINED } },
    ]);
    expect((await storedGame(h)).players).toHaveLength(2);
    expect(await h.store.getGame('WXYZ')).toBeNull();
  });

  it('is refused once the player the phone shows has left', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('b', { action: 'act', code: CODE, command: { type: 'leave' } });
    h.clear();
    await h.say('b', { action: 'addHeld', code: CODE, name: 'Cy' });
    expect(h.sent).toEqual([{ to: 'b', message: { type: 'error', message: NOT_JOINED } }]);
  });

  it('says so when the game is gone', async () => {
    const h = createHarness();
    await h.store.addConnection({ connectionId: 'a', code: CODE, playerId: 'player-1' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: NO_GAME } }]);
  });

  it("passes on the engine's refusal to the sender only, and the phone holds nobody new", async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('a', { action: 'addHeld', code: CODE, name: '   ' });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: FAKE_NAME_NEEDED } }]);
    expect((await h.store.findConnection('a'))?.held).toBeUndefined();

    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    h.clear();
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: FAKE_STARTED } }]);
    expect((await storedGame(h)).players).toHaveLength(2);
  });

  it('tries again when another command saved first, keeping the one player id', async () => {
    const h = createHarness();
    await lobby(h);
    const realSave = h.store.saveGame.bind(h.store);
    let conflicts = 2;
    vi.spyOn(h.store, 'saveGame').mockImplementation(async (game, expected) => {
      if (conflicts-- > 0) throw new VersionConflictError(game.code, expected);
      return realSave(game, expected);
    });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    expect((await storedGame(h)).players.map((p) => p.id)).toEqual(['player-1', 'player-2', 'player-3']);
    expect(h.inbox('a')[0]).toEqual({ type: 'held', code: CODE, playerId: 'player-3' });
  });

  it('gives up when the game stays busy, and the phone holds nobody new', async () => {
    const h = createHarness();
    await lobby(h);
    const save = vi.spyOn(h.store, 'saveGame').mockImplementation(async (game, expected) => {
      throw new VersionConflictError(game.code, expected);
    });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    expect(save).toHaveBeenCalledTimes(MAX_SAVE_ATTEMPTS);
    expect(h.sent).toEqual([{ to: 'a', message: { type: 'error', message: BUSY } }]);
    expect((await h.store.findConnection('a'))?.held).toBeUndefined();
  });
});

describe('a phone that holds several players', () => {
  /** Ana's phone `a` also holds Cy (player-3). Ben has his own phone `b`. */
  async function shared(h: Harness): Promise<void> {
    await lobby(h);
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    h.clear();
  }

  it('comes back after a dropped connection with everyone it holds, and tells the rest', async () => {
    const h = createHarness();
    await shared(h);
    await handleDisconnect(h.deps, 'a');
    // Both of its players went away together, in one round of views.
    expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
      ['b', 'view'],
      ['s', 'view'],
    ]);
    expect(connected(h.lastView('b'))).toEqual({ Ana: false, Ben: true, Cy: false });

    h.clear();
    await h.say('a2', { action: 'hello', code: CODE, playerId: 'player-3', held: ['player-1', 'player-3'] });
    expect(await h.store.findConnection('a2')).toEqual({
      connectionId: 'a2',
      code: CODE,
      playerId: 'player-3',
      held: ['player-1', 'player-3'],
    });
    // It shows the player it said it was showing, and both are back for everyone.
    expect(h.lastView('a2').you).toEqual({ id: 'player-3', isHost: false });
    for (const device of ['a2', 'b', 's']) {
      expect(types(h.inbox(device))).toEqual(['view']);
      expect(connected(h.lastView(device))).toEqual({ Ana: true, Ben: true, Cy: true });
    }
  });

  it('counts only held players who are in the game', async () => {
    const h = createHarness();
    await lobby(h);
    await h.say('x', { action: 'hello', code: CODE, held: ['player-2', 'nobody', 'player-9'] });
    // It is only watching, and Ben was connected already: nobody else needs a new view.
    expect(h.lastView('x').you).toBeNull();
    expect(h.sent.map((s) => s.to)).toEqual(['x']);
    expect(connected(h.lastView('x'))).toEqual({ Ana: true, Ben: true });

    // But it does keep Ben connected when his own phone drops.
    h.clear();
    await handleDisconnect(h.deps, 'b');
    expect(h.sent).toEqual([]);
    await handleDisconnect(h.deps, 'x');
    expect(connected(h.lastView('a'))).toEqual({ Ana: true, Ben: false });
  });

  it('keeps its list when it says hello again without one, and takes a new list when it sends one', async () => {
    const h = createHarness();
    await shared(h);
    const add = vi.spyOn(h.store, 'addConnection');
    await h.say('a', { action: 'hello', code: CODE });
    await h.say('a', { action: 'hello', code: CODE, playerId: 'player-1', held: ['player-1', 'player-3'] });
    expect(add).not.toHaveBeenCalled();
    expect((await h.store.findConnection('a'))?.held).toEqual(['player-1', 'player-3']);
    // Nobody came or went, so only the phone itself was answered.
    expect(h.sent.map((s) => s.to)).toEqual(['a', 'a']);

    h.clear();
    await h.say('a', { action: 'hello', code: CODE, playerId: 'player-1', held: ['player-1'] });
    expect(add).toHaveBeenCalledTimes(1);
    expect((await h.store.findConnection('a'))?.held).toEqual(['player-1']);
    // Cy is no longer on any phone, and everyone is told.
    expect(h.sent.map((s) => s.to).sort()).toEqual(['a', 'b', 's']);
    expect(connected(h.lastView('b'))).toEqual({ Ana: true, Ben: true, Cy: false });
  });

  it('switches who it shows with claim, and only that phone hears about it', async () => {
    const h = createHarness();
    await shared(h);
    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-3' });
    expect(h.sent.map((s) => [s.to, s.message.type])).toEqual([
      ['a', 'welcome'],
      ['a', 'view'],
    ]);
    expect(h.lastView('a').you).toEqual({ id: 'player-3', isHost: false });
    expect(connected(h.lastView('a'))).toEqual({ Ana: true, Ben: true, Cy: true });

    // What it does next, it does as the player it now shows.
    h.clear();
    await h.say('a', { action: 'act', code: CODE, command: { type: 'rename', name: 'Cyd' } });
    expect((await storedGame(h)).players.map((p) => p.name)).toEqual(['Ana', 'Ben', 'Cyd']);
    expect(h.lastView('a').you?.id).toBe('player-3');
    expect(h.sent).toHaveLength(3);
  });

  it('still tells everyone when a claim brings a player online', async () => {
    const h = createHarness();
    await shared(h);
    await handleDisconnect(h.deps, 'b');
    h.clear();
    await h.say('s', { action: 'claim', code: CODE, playerId: 'player-2' });
    expect(h.sent.map((s) => [s.to, s.message.type]).sort()).toEqual([
      ['a', 'view'],
      ['s', 'view'],
      ['s', 'welcome'],
    ]);
    expect(connected(h.lastView('a'))).toEqual({ Ana: true, Ben: true, Cy: true });
  });

  it('gets one view per update, of the player on its screen', async () => {
    const h = createHarness();
    await shared(h);
    await h.say('b', { action: 'act', code: CODE, command: { type: 'rename', name: 'Benny' } });
    expect(types(h.inbox('a'))).toEqual(['view']);
    expect(h.lastView('a').you?.id).toBe('player-1');
  });

  it('lets a held player leave from the phone, and then shows nobody until it claims another', async () => {
    const h = createHarness();
    await shared(h);
    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-3' });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'leave' } });
    expect((await storedGame(h)).players.map((p) => p.name)).toEqual(['Ana', 'Ben']);
    expect(h.lastView('a').you).toBeNull();
    // Ana is still on this phone, so she never showed as away.
    expect(connected(h.lastView('b'))).toEqual({ Ana: true, Ben: true });

    h.clear();
    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-1' });
    expect(h.lastView('a').you).toEqual({ id: 'player-1', isHost: true });
    expect(h.sent.map((s) => s.to)).toEqual(['a', 'a']);
  });

  it('keeps a player connected through another phone that holds them, and says nothing when nothing changed', async () => {
    const h = createHarness();
    await shared(h);
    await h.say('a2', { action: 'hello', code: CODE, playerId: 'player-1', held: ['player-1', 'player-3'] });
    h.clear();
    await handleDisconnect(h.deps, 'a');
    expect(h.sent).toEqual([]);
    await handleDisconnect(h.deps, 'a2');
    expect(connected(h.lastView('b'))).toEqual({ Ana: false, Ben: true, Cy: false });
  });

  it('drops only the players nobody else has open', async () => {
    const h = createHarness();
    await shared(h);
    // Cy opens the game on a phone of their own as well.
    await h.say('c', { action: 'hello', code: CODE, playerId: 'player-3' });
    h.clear();
    await handleDisconnect(h.deps, 'a');
    expect(connected(h.lastView('b'))).toEqual({ Ana: false, Ben: true, Cy: true });
  });
});

// ---------------------------------------------------------------------------
// With the real rules: whole games on a shared phone
// ---------------------------------------------------------------------------

function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** The least the player this view is for can do now. */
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

/**
 * Plays a started game to the end the way phones do. `phones` maps a connection to the players
 * it holds. Whoever the game is waiting on moves next: their phone first switches to them with
 * `claim`, if it is showing someone else, and then sends their move.
 */
async function playOut(h: Harness, phones: Record<string, PlayerId[]>): Promise<{ claims: number; taps: number }> {
  const phoneOf = (player: PlayerId): string | undefined =>
    Object.keys(phones).find((phone) => phones[phone]?.includes(player));
  const anyPhone = Object.keys(phones)[0] as string;
  let claims = 0;
  let taps = 0;
  for (; taps < 2000; taps++) {
    const table = h.lastView(anyPhone);
    if (table.status === 'finished') return { claims, taps };
    const up = actingNow(table).find((id) => phoneOf(id) !== undefined);
    if (up === undefined) throw new Error('the game is waiting on nobody who has a phone');
    const phone = phoneOf(up) as string;

    if (h.lastView(phone).you?.id !== up) {
      h.clear();
      await h.say(phone, { action: 'claim', code: CODE, playerId: up });
      // A handover is between the phone and the server. No other phone hears of it.
      expect(h.sent.map((s) => [s.to, s.message.type])).toEqual([
        [phone, 'welcome'],
        [phone, 'view'],
      ]);
      claims++;
    }
    const view = h.lastView(phone);
    expect(view.you?.id).toBe(up);

    const before = (await storedGame(h)).version;
    h.clear();
    await h.say(phone, { action: 'act', code: CODE, command: tap(view) });
    expect(h.sent.every((s) => s.message.type === 'view')).toBe(true);
    // One view per phone, and each phone's view is still for the one player it shows.
    expect(h.sent.map((s) => s.to).sort()).toEqual(Object.keys(phones).sort());
    expect((await storedGame(h)).version).toBeGreaterThan(before);
    for (const other of Object.keys(phones)) {
      const seen = h.lastView(other);
      expect(phones[other]).toContain(seen.you?.id);
      // Everyone on a phone is connected, whoever it shows.
      for (const player of seen.players) expect(player.connected).toBe(player.bot !== true);
    }
  }
  throw new Error('the game never ended');
}

describe.each(stores)('a shared phone with the real engine on %s', (_name, makeStore) => {
  for (const players of [2, 3, 8]) {
    it(`plays a whole game of ${players} with every player on one phone`, async () => {
      const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(players) });
      await h.newGame('a', CODE);
      await h.say('a', { action: 'join', code: CODE, name: 'P1' });
      for (let i = 2; i <= players; i++) await h.say('a', { action: 'addHeld', code: CODE, name: `P${i}` });
      const ids = Array.from({ length: players }, (_, i) => `player-${i + 1}`);
      expect((await h.store.findConnection('a'))?.held).toEqual(ids);
      expect(h.lastView('a').players.every((p) => p.connected)).toBe(true);

      await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: 'player-2' } });
      await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
      expect(h.lastView('a').status).toBe('playing');

      const { claims } = await playOut(h, { a: ids });
      expect(h.lastView('a').status).toBe('finished');
      expect(claims).toBeGreaterThan(players);
    });
  }

  it('plays a mixed game: two on one phone, one on their own, and a bot', async () => {
    const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(42) });
    await h.newGame('a', CODE);
    await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Ben' });
    await h.say('c', { action: 'join', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'addBot' } });
    const bot = h.lastView('a').players.find((p) => p.bot === true)?.id as string;
    expect(h.lastView('c').players.map((p) => [p.name, p.connected])).toEqual([
      ['Ana', true],
      ['Ben', true],
      ['Cy', true],
      ['Beep', false],
    ]);

    // Holding a bot's id doesn't make it connected.
    await h.say('c', { action: 'hello', code: CODE, playerId: 'player-3', held: ['player-3', bot] });
    expect(h.lastView('c').players.find((p) => p.id === bot)?.connected).toBe(false);

    await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: bot } });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });
    const { claims } = await playOut(h, { a: ['player-1', 'player-2'], c: ['player-3'] });
    expect(h.lastView('c').status).toBe('finished');
    expect(claims).toBeGreaterThan(2);

    // The shared phone never got a view for anyone it doesn't hold, and Cy's phone only Cy's.
    expect(h.lastView('c').you?.id).toBe('player-3');
  });

  it('shows the shared phone one hand at a time: the hand of the player on its screen', async () => {
    const h = createHarness({ store: makeStore(), engine: realEngine, random: dice(7) });
    await h.newGame('a', CODE);
    await h.say('a', { action: 'join', code: CODE, name: 'Ana' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Ben' });
    await h.say('a', { action: 'addHeld', code: CODE, name: 'Cy' });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'setFirstJudge', playerId: 'player-1' } });
    await h.say('a', { action: 'act', code: CODE, command: { type: 'start' } });

    const game = await storedGame(h);
    if (game.play?.mode !== 'standard') throw new Error('expected a Standard game');
    const seats = game.play.seats;
    const hands = ['player-1', 'player-2', 'player-3'].map(
      (id) => seats.find((seat) => seat.members.includes(id))?.hand ?? [],
    );
    expect(hands.every((hand) => hand.length > 0)).toBe(true);
    const handShown = (): number[] => {
      const play = h.lastView('a').play;
      if (play?.mode !== 'standard') throw new Error('expected a Standard game');
      return play.you.hand;
    };

    // Showing Ana, every message so far held Ana's hand and nobody else's.
    const others = new Set([...(hands[1] ?? []), ...(hands[2] ?? [])]);
    for (const message of h.inbox('a')) {
      if (message.type !== 'view' || message.view.play?.mode !== 'standard') continue;
      expect(message.view.play.you.hand.some((card) => others.has(card))).toBe(false);
    }
    expect(handShown()).toEqual(hands[0]);

    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-2' });
    expect(handShown()).toEqual(hands[1]);
    await h.say('a', { action: 'claim', code: CODE, playerId: 'player-3' });
    expect(handShown()).toEqual(hands[2]);
  });
});
