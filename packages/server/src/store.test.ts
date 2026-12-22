// What every store must do, run against both of them. DynamoStore runs on FakeDynamo here:
// that proves its logic and its keys, not that DynamoDB itself accepts the expressions.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { Game } from '@dykm/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONNECTION_TTL_SECONDS,
  DynamoStore,
  GAME_TTL_SECONDS,
  type DynamoStoreOptions,
} from './dynamo-store.js';
import { MemoryStore } from './memory-store.js';
import { VersionConflictError, type Store } from './store.js';
import { FakeDynamo } from './testing/fake-dynamo.js';
import { fakeEngine } from './testing/fake-engine.js';

const NOW = 1_800_000_000_000;
const NOW_SECONDS = NOW / 1000;

function gameAt(version: number, code = 'ABCD'): Game {
  return { ...fakeEngine.createGame(code, NOW), version };
}

const stores: [string, () => Store][] = [
  ['MemoryStore', () => new MemoryStore({ now: () => NOW })],
  ['DynamoStore', () => new DynamoStore({ client: new FakeDynamo().client, tableName: 'games', now: () => NOW })],
];

describe.each(stores)('%s', (_name, make) => {
  let store: Store;
  beforeEach(() => {
    store = make();
  });

  describe('games', () => {
    it('has no game for a code nobody has used', async () => {
      expect(await store.getGame('ABCD')).toBeNull();
    });

    it('gives back the game that was saved', async () => {
      const game = gameAt(0);
      game.players.push({ id: 'p1', name: 'Ana', joinedAt: NOW });
      game.log.push({ at: NOW, by: null, command: { type: 'join', playerId: 'p1', name: 'Ana' } });
      await store.saveGame(game, null);
      expect(await store.getGame('ABCD')).toEqual(game);
    });

    it('keeps games apart by code', async () => {
      await store.saveGame(gameAt(0, 'ABCD'), null);
      await store.saveGame(gameAt(0, 'WXYZ'), null);
      expect((await store.getGame('WXYZ'))?.code).toBe('WXYZ');
      expect((await store.getGame('ABCD'))?.code).toBe('ABCD');
    });

    it('is not changed by later edits to the object that was saved or read', async () => {
      const game = gameAt(0);
      await store.saveGame(game, null);
      game.status = 'finished';
      const read = await store.getGame('ABCD');
      if (!read) throw new Error('no game');
      read.status = 'playing';
      expect((await store.getGame('ABCD'))?.status).toBe('lobby');
    });

    it('refuses to create a game where one already is', async () => {
      await store.saveGame(gameAt(0), null);
      const again = { ...gameAt(0), status: 'finished' as const };
      await expect(store.saveGame(again, null)).rejects.toBeInstanceOf(VersionConflictError);
      expect((await store.getGame('ABCD'))?.status).toBe('lobby');
    });

    it('saves over the version it was told to expect', async () => {
      await store.saveGame(gameAt(0), null);
      await store.saveGame(gameAt(1), 0);
      await store.saveGame(gameAt(2), 1);
      expect((await store.getGame('ABCD'))?.version).toBe(2);
    });

    it('refuses a save made from a version that has since moved on', async () => {
      await store.saveGame(gameAt(0), null);
      await store.saveGame(gameAt(1), 0);
      const stale = { ...gameAt(1), status: 'finished' as const };
      await expect(store.saveGame(stale, 0)).rejects.toBeInstanceOf(VersionConflictError);
      const stored = await store.getGame('ABCD');
      expect(stored?.version).toBe(1);
      expect(stored?.status).toBe('lobby');
    });

    it('refuses to update a game that is not there', async () => {
      await expect(store.saveGame(gameAt(1), 0)).rejects.toBeInstanceOf(VersionConflictError);
      expect(await store.getGame('ABCD')).toBeNull();
    });
  });

  describe('connections', () => {
    it('lists the connections of one game', async () => {
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
      await store.addConnection({ connectionId: 'c2', code: 'ABCD', playerId: 'p1' });
      await store.addConnection({ connectionId: 'c3', code: 'ABCD', playerId: 'p1' });
      await store.addConnection({ connectionId: 'c4', code: 'WXYZ', playerId: 'p9' });

      const listed = await store.listConnections('ABCD');
      expect(listed.sort((x, y) => x.connectionId.localeCompare(y.connectionId))).toEqual([
        { connectionId: 'c1', code: 'ABCD', playerId: null },
        { connectionId: 'c2', code: 'ABCD', playerId: 'p1' },
        { connectionId: 'c3', code: 'ABCD', playerId: 'p1' },
      ]);
      expect(await store.listConnections('WXYZ')).toEqual([{ connectionId: 'c4', code: 'WXYZ', playerId: 'p9' }]);
      expect(await store.listConnections('NONE')).toEqual([]);
    });

    it('finds a connection by its id alone', async () => {
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      expect(await store.findConnection('c1')).toEqual({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      expect(await store.findConnection('c2')).toBeNull();
    });

    it('replaces a connection added again under the same id', async () => {
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      expect(await store.listConnections('ABCD')).toEqual([{ connectionId: 'c1', code: 'ABCD', playerId: 'p1' }]);
    });

    it('sets and clears the player a connection is bound to', async () => {
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
      await store.setConnectionPlayer('c1', 'p1');
      expect(await store.findConnection('c1')).toEqual({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      expect(await store.listConnections('ABCD')).toEqual([{ connectionId: 'c1', code: 'ABCD', playerId: 'p1' }]);
      await store.setConnectionPlayer('c1', null);
      expect((await store.findConnection('c1'))?.playerId).toBeNull();
    });

    it("doesn't bring a connection back by binding it after it closed", async () => {
      await store.setConnectionPlayer('never-there', 'p1');
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
      await store.removeConnection('c1');
      await store.setConnectionPlayer('c1', 'p1');
      expect(await store.findConnection('c1')).toBeNull();
      expect(await store.findConnection('never-there')).toBeNull();
      expect(await store.listConnections('ABCD')).toEqual([]);
    });

    it('removes a connection and says what it was', async () => {
      await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      await store.addConnection({ connectionId: 'c2', code: 'ABCD', playerId: null });

      expect(await store.removeConnection('c1')).toEqual({ connectionId: 'c1', code: 'ABCD', playerId: 'p1' });
      expect(await store.findConnection('c1')).toBeNull();
      expect(await store.listConnections('ABCD')).toEqual([{ connectionId: 'c2', code: 'ABCD', playerId: null }]);
      // A second removal, or one for an id it never had, has nothing to report.
      expect(await store.removeConnection('c1')).toBeNull();
      expect(await store.removeConnection('c9')).toBeNull();
    });
  });
});

describe('MemoryStore with a file', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dykm-store-'));
    file = join(dir, 'nested', 'games.json');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('keeps games across a restart, but not connections', async () => {
    const first = new MemoryStore({ file, now: () => NOW });
    await first.saveGame(gameAt(0), null);
    await first.saveGame(gameAt(1), 0);
    await first.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });

    const second = new MemoryStore({ file, now: () => NOW });
    expect((await second.getGame('ABCD'))?.version).toBe(1);
    expect(await second.listConnections('ABCD')).toEqual([]);
    // The lock carries over too.
    await expect(second.saveGame(gameAt(1), 0)).rejects.toBeInstanceOf(VersionConflictError);
    await second.saveGame(gameAt(2), 1);
    expect((JSON.parse(readFileSync(file, 'utf8')) as { games: Record<string, Game> }).games.ABCD?.version).toBe(2);
  });

  it('starts empty when there is no file yet', async () => {
    const store = new MemoryStore({ file });
    expect(await store.getGame('ABCD')).toBeNull();
    expect(existsSync(file)).toBe(false);
  });

  it('drops games untouched for 30 days', async () => {
    const day = 24 * 60 * 60 * 1000;
    const first = new MemoryStore({ file, now: () => NOW });
    await first.saveGame({ ...gameAt(0, 'OLD1'), updatedAt: NOW - 31 * day }, null);
    await first.saveGame({ ...gameAt(0, 'NEW1'), updatedAt: NOW - 29 * day }, null);

    const second = new MemoryStore({ file, now: () => NOW });
    expect(await second.getGame('OLD1')).toBeNull();
    expect(await second.getGame('NEW1')).not.toBeNull();
  });

  it('sets an unreadable file aside and starts with no games', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = new MemoryStore({ file, now: () => NOW });
    await first.saveGame(gameAt(0), null);
    writeFileSync(file, '{"games": {"ABCD": ');

    const second = new MemoryStore({ file, now: () => NOW });
    expect(await second.getGame('ABCD')).toBeNull();
    expect(readFileSync(`${file}.unreadable`, 'utf8')).toBe('{"games": {"ABCD": ');
    expect(warn).toHaveBeenCalledTimes(1);
    await second.saveGame(gameAt(0), null);
    expect((await new MemoryStore({ file, now: () => NOW }).getGame('ABCD'))?.version).toBe(0);
  });
});

describe('MemoryStore with a file it cannot write', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dykm-store-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('keeps the game in memory and carries on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const file = join(dir, 'games.json');
    const store = new MemoryStore({ file, now: () => NOW });
    // A folder sitting where the file should go: the write can't be swapped in.
    mkdirSync(file);

    await expect(store.saveGame(gameAt(0), null)).resolves.toBeUndefined();
    expect((await store.getGame('ABCD'))?.version).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('DynamoStore items', () => {
  let dynamo: FakeDynamo;
  let store: DynamoStore;
  beforeEach(() => {
    dynamo = new FakeDynamo();
    store = new DynamoStore({ client: dynamo.client, tableName: 'games', now: () => NOW });
  });

  it('keeps the game at GAME#<code> / STATE, gzipped, with a 30-day ttl', async () => {
    const game = gameAt(0);
    game.players.push({ id: 'p1', name: 'Ana', joinedAt: NOW });
    await store.saveGame(game, null);

    const item = dynamo.item('GAME#ABCD', 'STATE');
    expect(item).toMatchObject({
      pk: 'GAME#ABCD',
      sk: 'STATE',
      version: 0,
      status: 'lobby',
      playerCount: 1,
      updatedAt: new Date(NOW).toISOString(),
      ttl: NOW_SECONDS + GAME_TTL_SECONDS,
    });
    expect(GAME_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
    expect(JSON.parse(gunzipSync(item?.gameJsonGz as Uint8Array).toString('utf8'))).toEqual(game);
  });

  it('moves the ttl on with every save', async () => {
    let now = NOW;
    store = new DynamoStore({ client: dynamo.client, tableName: 'games', now: () => now });
    await store.saveGame(gameAt(0), null);
    now += 60_000;
    await store.saveGame(gameAt(1), 0);
    expect(dynamo.item('GAME#ABCD', 'STATE')?.ttl).toBe(NOW_SECONDS + 60 + GAME_TTL_SECONDS);
  });

  it('keeps a connection under its game and a lookup under its own id, with a 1-day ttl', async () => {
    await store.addConnection({ connectionId: 'c1=', code: 'ABCD', playerId: 'p1' });

    expect(dynamo.item('GAME#ABCD', 'CONN#c1=')).toEqual({
      pk: 'GAME#ABCD',
      sk: 'CONN#c1=',
      connectionId: 'c1=',
      playerId: 'p1',
      ttl: NOW_SECONDS + CONNECTION_TTL_SECONDS,
    });
    expect(dynamo.item('CONN#c1=', 'META')).toEqual({
      pk: 'CONN#c1=',
      sk: 'META',
      code: 'ABCD',
      ttl: NOW_SECONDS + CONNECTION_TTL_SECONDS,
    });
    expect(CONNECTION_TTL_SECONDS).toBe(24 * 60 * 60);
  });

  it('removes both items of a connection', async () => {
    await store.saveGame(gameAt(0), null);
    await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
    await store.removeConnection('c1');
    expect([...dynamo.items.keys()]).toEqual(['GAME#ABCD|STATE']);
  });

  it('does not list the game item as a connection', async () => {
    await store.saveGame(gameAt(0), null);
    expect(await store.listConnections('ABCD')).toEqual([]);
  });

  it('reads every page of a long list of connections', async () => {
    dynamo.pageSize = 2;
    for (let i = 0; i < 7; i++) {
      await store.addConnection({ connectionId: `c${i}`, code: 'ABCD', playerId: null });
    }
    dynamo.commands.length = 0;
    expect(await store.listConnections('ABCD')).toHaveLength(7);
    expect(dynamo.commands.filter((c) => c instanceof QueryCommand)).toHaveLength(4);
  });

  it('skips connections past their ttl that DynamoDB has not removed yet', async () => {
    let now = NOW;
    store = new DynamoStore({ client: dynamo.client, tableName: 'games', now: () => now });
    await store.addConnection({ connectionId: 'old', code: 'ABCD', playerId: 'p1' });
    now += (CONNECTION_TTL_SECONDS + 1) * 1000;
    await store.addConnection({ connectionId: 'new', code: 'ABCD', playerId: 'p2' });
    expect(await store.listConnections('ABCD')).toEqual([{ connectionId: 'new', code: 'ABCD', playerId: 'p2' }]);
  });

  it('reads with strong consistency, so a command sees the connection that just arrived', async () => {
    await store.saveGame(gameAt(0), null);
    await store.addConnection({ connectionId: 'c1', code: 'ABCD', playerId: null });
    dynamo.commands.length = 0;
    await store.getGame('ABCD');
    await store.findConnection('c1');
    await store.listConnections('ABCD');
    const reads = dynamo.commands.filter((c) => c instanceof GetCommand || c instanceof QueryCommand) as (
      | GetCommand
      | QueryCommand
    )[];
    expect(reads).toHaveLength(4);
    expect(reads.every((c) => c.input.ConsistentRead === true)).toBe(true);
    expect(reads.every((c) => c.input.TableName === 'games')).toBe(true);
  });

  it('passes on a failure that is not a version conflict', async () => {
    const broken = new DynamoStore({
      client: { send: (async () => Promise.reject(new Error('throttled'))) as DynamoStoreOptions['client']['send'] },
      tableName: 'games',
    });
    await expect(broken.saveGame(gameAt(0), null)).rejects.toThrow('throttled');
    await expect(broken.setConnectionPlayer('c1', 'p1')).rejects.toThrow('throttled');
  });
});
