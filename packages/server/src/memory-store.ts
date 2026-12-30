// In-memory store for local dev and tests. Given a file path it also keeps the games on disk,
// so restarting the dev server doesn't lose a game in progress. Connections are never written:
// they end when the server does.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Game, PlayerId } from '@dykm/engine';
import { VersionConflictError, type Connection, type Store } from './store.js';

/** Matches the DynamoDB ttl: a game is dropped 30 days after its last change. */
const GAME_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface MemoryStoreOptions {
  /** JSON file to keep games in. Omit for a store that lives only in memory. */
  file?: string;
  now?: () => number;
}

interface GamesFile {
  games: Record<string, Game>;
}

/** Copies through JSON, so what comes back is exactly what a real database would give. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A connection that shares nothing with the one it was copied from. */
function own(connection: Connection): Connection {
  const { held, ...rest } = connection;
  return held && held.length > 0 ? { ...rest, held: [...held] } : rest;
}

export class MemoryStore implements Store {
  private readonly games = new Map<string, Game>();
  private readonly connections = new Map<string, Connection>();
  /** Reports counted per game. Like connections, never written to the file. */
  private readonly reports = new Map<string, number>();
  /** Reports counted per day, for every game together. Never written to the file either. */
  private readonly dayReports = new Map<string, number>();
  private readonly file: string | undefined;
  private readonly now: () => number;

  constructor(options: MemoryStoreOptions = {}) {
    this.file = options.file;
    this.now = options.now ?? Date.now;
    if (this.file) this.load(this.file);
  }

  async getGame(code: string): Promise<Game | null> {
    const game = this.games.get(code);
    return game ? copy(game) : null;
  }

  async saveGame(game: Game, expectedVersion: number | null): Promise<void> {
    const stored = this.games.get(game.code);
    const storedVersion = stored ? stored.version : null;
    if (storedVersion !== expectedVersion) throw new VersionConflictError(game.code, expectedVersion);
    this.games.set(game.code, copy(game));
    this.persist();
  }

  async addConnection(connection: Connection): Promise<void> {
    this.connections.set(connection.connectionId, own(connection));
  }

  async removeConnection(connectionId: string): Promise<Connection | null> {
    const connection = this.connections.get(connectionId);
    if (!connection) return null;
    this.connections.delete(connectionId);
    return own(connection);
  }

  async listConnections(code: string): Promise<Connection[]> {
    return [...this.connections.values()].filter((c) => c.code === code).map(own);
  }

  async setConnectionPlayer(connectionId: string, playerId: PlayerId | null): Promise<void> {
    const connection = this.connections.get(connectionId);
    if (connection) connection.playerId = playerId;
  }

  async findConnection(connectionId: string): Promise<Connection | null> {
    const connection = this.connections.get(connectionId);
    return connection ? own(connection) : null;
  }

  async setConnectionHeld(connectionId: string, held: readonly PlayerId[]): Promise<void> {
    const connection = this.connections.get(connectionId);
    if (!connection) return;
    if (held.length > 0) connection.held = [...held];
    else delete connection.held;
  }

  async countReport(code: string, max: number): Promise<number | null> {
    const count = this.reports.get(code) ?? 0;
    if (count >= max) return null;
    this.reports.set(code, count + 1);
    return count + 1;
  }

  async uncountReport(code: string): Promise<void> {
    const count = this.reports.get(code) ?? 0;
    if (count > 0) this.reports.set(code, count - 1);
  }

  async countDayReport(day: string, max: number): Promise<number | null> {
    const count = this.dayReports.get(day) ?? 0;
    if (count >= max) return null;
    this.dayReports.set(day, count + 1);
    return count + 1;
  }

  async uncountDayReport(day: string): Promise<void> {
    const count = this.dayReports.get(day) ?? 0;
    if (count > 0) this.dayReports.set(day, count - 1);
  }

  private load(file: string): void {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    let parsed: GamesFile;
    try {
      parsed = JSON.parse(text) as GamesFile;
    } catch {
      // A half-written or hand-edited file shouldn't stop the dev server. Keep it for a look.
      const aside = `${file}.unreadable`;
      renameSync(file, aside);
      console.warn(`[store] Couldn't read ${file}. Moved it to ${aside} and started with no games.`);
      return;
    }
    const oldest = this.now() - GAME_LIFETIME_MS;
    for (const game of Object.values(parsed.games ?? {})) {
      if (game.updatedAt >= oldest) this.games.set(game.code, game);
    }
  }

  private persist(): void {
    if (!this.file) return;
    const data: GamesFile = { games: Object.fromEntries(this.games) };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      // Write beside the file and swap it in, so a crash mid-write can't leave half a file.
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(data));
      renameSync(temp, this.file);
    } catch (err) {
      // The file is a convenience. A locked or unwritable file mustn't stop a game being played.
      console.warn(`[store] Couldn't write ${this.file}. The game is still in memory.`, err);
    }
  }
}
