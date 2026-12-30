// DynamoDB store for the Lambda. One table, string keys `pk` and `sk`:
//
//   pk               sk                    what
//   GAME#<code>      STATE                 the game
//   GAME#<code>      CONN#<connectionId>   a device looking at that game, and who it is (and, for a
//                                          phone that seats several players, `held`: all of them)
//   CONN#<id>        META                  which game a connection is in (all `$disconnect` gives us is the id)
//   GAME#<code>      REPORTS               `count`: how many "Something broke?" reports the game has sent
//   REPORTS#<day>    COUNT                 `count`: how many reports every game together sent that day
//                                          (UTC, as 2026-12-25)
//
// Every item carries `ttl` (epoch seconds): games go 30 days after their last change,
// connections after 1 day, a game's report count 30 days after its last report, and a day's
// report count 2 days after its last report.
//
// The report count has its own item because every save of a game puts the whole STATE item
// again, which would wipe an attribute kept on it. On its own item it is one conditional
// update that no save of the game can undo, and it never touches the game.
//
// The game is stored as gzipped JSON in `gameJsonGz`. It holds the full move log, which grows
// with every command, and DynamoDB caps an item at 400 KB. Gzipped, a long log stays far below
// that. `version`, `status`, `playerCount`, and `updatedAt` sit beside it as plain attributes
// for the version lock and for browsing the table.

import { gunzipSync, gzipSync } from 'node:zlib';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { Game, PlayerId } from '@dykm/engine';
import { VersionConflictError, type Connection, type Store } from './store.js';

const DAY_SECONDS = 24 * 60 * 60;
export const GAME_TTL_SECONDS = 30 * DAY_SECONDS;
export const CONNECTION_TTL_SECONDS = DAY_SECONDS;
/** A day's count is no use once the day is over. Two days leaves room for a slow clock. */
export const DAY_REPORTS_TTL_SECONDS = 2 * DAY_SECONDS;

const STATE = 'STATE';
const META = 'META';
const REPORTS = 'REPORTS';
const COUNT = 'COUNT';
const CONN_PREFIX = 'CONN#';

export const gameKey = (code: string): string => `GAME#${code}`;
export const dayReportsKey = (day: string): string => `REPORTS#${day}`;
export const connectionKey = (connectionId: string): string => `${CONN_PREFIX}${connectionId}`;

export interface DynamoStoreOptions {
  client: Pick<DynamoDBDocumentClient, 'send'>;
  tableName: string;
  now?: () => number;
}

/**
 * The `held` list of a stored connection, as a piece to spread into a `Connection`. Items
 * written before phones could hold several players have none, and so do most since.
 */
function heldOf(item: Record<string, unknown>): { held?: PlayerId[] } {
  const held = Array.isArray(item.held) ? item.held.filter((id): id is PlayerId => typeof id === 'string') : [];
  return held.length > 0 ? { held } : {};
}

function isConditionFailure(err: unknown): boolean {
  return err instanceof Error && err.name === 'ConditionalCheckFailedException';
}

export class DynamoStore implements Store {
  private readonly client: Pick<DynamoDBDocumentClient, 'send'>;
  private readonly tableName: string;
  private readonly now: () => number;

  constructor(options: DynamoStoreOptions) {
    this.client = options.client;
    this.tableName = options.tableName;
    this.now = options.now ?? Date.now;
  }

  async getGame(code: string): Promise<Game | null> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: gameKey(code), sk: STATE },
        ConsistentRead: true,
      }),
    );
    if (!Item) return null;
    return JSON.parse(gunzipSync(Item.gameJsonGz as Uint8Array).toString('utf8')) as Game;
  }

  async saveGame(game: Game, expectedVersion: number | null): Promise<void> {
    const nowMs = this.now();
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            pk: gameKey(game.code),
            sk: STATE,
            version: game.version,
            status: game.status,
            playerCount: game.players.length,
            updatedAt: new Date(nowMs).toISOString(),
            gameJsonGz: gzipSync(JSON.stringify(game)),
            ttl: this.seconds(nowMs) + GAME_TTL_SECONDS,
          },
          ...(expectedVersion === null
            ? { ConditionExpression: 'attribute_not_exists(pk)' }
            : {
                ConditionExpression: '#version = :expected',
                ExpressionAttributeNames: { '#version': 'version' },
                ExpressionAttributeValues: { ':expected': expectedVersion },
              }),
        }),
      );
    } catch (err) {
      if (isConditionFailure(err)) throw new VersionConflictError(game.code, expectedVersion);
      throw err;
    }
  }

  async addConnection(connection: Connection): Promise<void> {
    const ttl = this.seconds(this.now()) + CONNECTION_TTL_SECONDS;
    const { connectionId, code, playerId } = connection;
    const held = connection.held && connection.held.length > 0 ? { held: connection.held } : {};
    // Both items or neither: a connection listed in a game with no way to find it on
    // disconnect would sit there looking like an open device.
    await this.client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.tableName,
              Item: { pk: connectionKey(connectionId), sk: META, code, ttl },
            },
          },
          {
            Put: {
              TableName: this.tableName,
              Item: { pk: gameKey(code), sk: connectionKey(connectionId), connectionId, playerId, ttl, ...held },
            },
          },
        ],
      }),
    );
  }

  async removeConnection(connectionId: string): Promise<Connection | null> {
    const code = await this.codeOf(connectionId);
    if (code === null) return null;
    const { Attributes } = await this.client.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: gameKey(code), sk: connectionKey(connectionId) },
        ReturnValues: 'ALL_OLD',
      }),
    );
    await this.client.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: connectionKey(connectionId), sk: META },
      }),
    );
    // No old item means another request removed this connection a moment ago and is handling it.
    if (!Attributes) return null;
    return {
      connectionId,
      code,
      playerId: (Attributes.playerId as PlayerId | null | undefined) ?? null,
      ...heldOf(Attributes),
    };
  }

  async listConnections(code: string): Promise<Connection[]> {
    const nowSeconds = this.seconds(this.now());
    const connections: Connection[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const page = await this.client.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
          ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
          ExpressionAttributeValues: { ':pk': gameKey(code), ':prefix': CONN_PREFIX },
          ConsistentRead: true,
          ExclusiveStartKey: startKey,
        }),
      );
      for (const item of page.Items ?? []) {
        // DynamoDB removes expired items when it gets to them, which can be days later. A
        // connection past its day is long closed (API Gateway ends them after 2 hours).
        if (typeof item.ttl === 'number' && item.ttl <= nowSeconds) continue;
        connections.push({
          connectionId: item.connectionId as string,
          code,
          playerId: (item.playerId as PlayerId | null | undefined) ?? null,
          ...heldOf(item),
        });
      }
      startKey = page.LastEvaluatedKey;
    } while (startKey);
    return connections;
  }

  async setConnectionPlayer(connectionId: string, playerId: PlayerId | null): Promise<void> {
    const code = await this.codeOf(connectionId);
    if (code === null) return;
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: gameKey(code), sk: connectionKey(connectionId) },
          UpdateExpression: 'SET #playerId = :playerId',
          // Without this, updating a connection that just closed would bring half of it back.
          ConditionExpression: 'attribute_exists(pk)',
          ExpressionAttributeNames: { '#playerId': 'playerId' },
          ExpressionAttributeValues: { ':playerId': playerId },
        }),
      );
    } catch (err) {
      if (!isConditionFailure(err)) throw err;
    }
  }

  async findConnection(connectionId: string): Promise<Connection | null> {
    const code = await this.codeOf(connectionId);
    if (code === null) return null;
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: gameKey(code), sk: connectionKey(connectionId) },
        ConsistentRead: true,
      }),
    );
    if (!Item) return null;
    return {
      connectionId,
      code,
      playerId: (Item.playerId as PlayerId | null | undefined) ?? null,
      ...heldOf(Item),
    };
  }

  async setConnectionHeld(connectionId: string, held: readonly PlayerId[]): Promise<void> {
    const code = await this.codeOf(connectionId);
    if (code === null) return;
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: gameKey(code), sk: connectionKey(connectionId) },
          // An empty list is stored as one, and reads back as holding nobody extra.
          UpdateExpression: 'SET #held = :held',
          ConditionExpression: 'attribute_exists(pk)',
          ExpressionAttributeNames: { '#held': 'held' },
          ExpressionAttributeValues: { ':held': [...held] },
        }),
      );
    } catch (err) {
      if (!isConditionFailure(err)) throw err;
    }
  }

  countReport(code: string, max: number): Promise<number | null> {
    return this.countUp({ pk: gameKey(code), sk: REPORTS }, max, GAME_TTL_SECONDS);
  }

  uncountReport(code: string): Promise<void> {
    return this.countDown({ pk: gameKey(code), sk: REPORTS });
  }

  countDayReport(day: string, max: number): Promise<number | null> {
    return this.countUp({ pk: dayReportsKey(day), sk: COUNT }, max, DAY_REPORTS_TTL_SECONDS);
  }

  uncountDayReport(day: string): Promise<void> {
    return this.countDown({ pk: dayReportsKey(day), sk: COUNT });
  }

  /** Adds one to the `count` on an item, unless it is already at `max`. The new count, or null. */
  private async countUp(key: { pk: string; sk: string }, max: number, ttlSeconds: number): Promise<number | null> {
    try {
      const { Attributes } = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: key,
          // ADD starts a number that isn't there yet from zero, so the first report makes the item.
          UpdateExpression: 'SET #ttl = :ttl ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :max',
          ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':one': 1,
            ':max': max,
            ':ttl': this.seconds(this.now()) + ttlSeconds,
          },
          ReturnValues: 'UPDATED_NEW',
        }),
      );
      const count = Attributes?.count;
      // Counted either way. Without the number it is at least the first.
      return typeof count === 'number' ? count : 1;
    } catch (err) {
      if (isConditionFailure(err)) return null;
      throw err;
    }
  }

  /** Takes one back off the `count` on an item. */
  private async countDown(key: { pk: string; sk: string }): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: key,
          UpdateExpression: 'ADD #count :back',
          // Never below zero, and never an item made just to hold a negative count.
          ConditionExpression: '#count > :none',
          ExpressionAttributeNames: { '#count': 'count' },
          ExpressionAttributeValues: { ':back': -1, ':none': 0 },
        }),
      );
    } catch (err) {
      if (!isConditionFailure(err)) throw err;
    }
  }

  private async codeOf(connectionId: string): Promise<string | null> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: connectionKey(connectionId), sk: META },
        ConsistentRead: true,
      }),
    );
    return typeof Item?.code === 'string' ? Item.code : null;
  }

  private seconds(ms: number): number {
    return Math.floor(ms / 1000);
  }
}
