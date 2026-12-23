// Where games and open connections live. Two implementations: memory-store.ts (local dev and
// tests) and dynamo-store.ts (the Lambda).

import type { Game, PlayerId } from '@dykm/engine';

/** One open WebSocket. A player with two tabs open has two of these. */
export interface Connection {
  connectionId: string;
  /** The game this device is looking at. */
  code: string;
  /** The player this device is, or null while it is only watching. */
  playerId: PlayerId | null;
  /**
   * Every player this device holds, when one phone seats more than one and is passed around.
   * Left out for a device with one player or none. All of them count as connected, though the
   * device only ever gets the view of `playerId`.
   */
  held?: PlayerId[];
}

/** Thrown by `saveGame` when the stored game is not at the version the caller read. */
export class VersionConflictError extends Error {
  constructor(code: string, expectedVersion: number | null) {
    super(
      expectedVersion === null
        ? `Game ${code} already exists`
        : `Game ${code} is no longer at version ${expectedVersion}`,
    );
    this.name = 'VersionConflictError';
  }
}

export interface Store {
  getGame(code: string): Promise<Game | null>;

  /**
   * Saves a game under an optimistic lock.
   * `expectedVersion` is the version of the game as it was read; null means "this is a new game,
   * and nothing may be stored under its code yet". Throws `VersionConflictError` when the stored
   * game does not match, and leaves the stored game untouched.
   */
  saveGame(game: Game, expectedVersion: number | null): Promise<void>;

  /** Registers a connection, replacing any earlier record with the same id. */
  addConnection(connection: Connection): Promise<void>;

  /** Removes a connection and returns what was stored for it, or null if there was nothing. */
  removeConnection(connectionId: string): Promise<Connection | null>;

  /** Every open connection looking at a game. */
  listConnections(code: string): Promise<Connection[]>;

  /** Binds a registered connection to a player (or to nobody). Does nothing if the connection is gone. */
  setConnectionPlayer(connectionId: string, playerId: PlayerId | null): Promise<void>;

  /** Looks a connection up by id alone, which is all a disconnect event carries. */
  findConnection(connectionId: string): Promise<Connection | null>;

  /**
   * Sets every player a registered connection holds, leaving the player it shows as it is. An
   * empty list means it holds nobody extra. Does nothing if the connection is gone.
   */
  setConnectionHeld(connectionId: string, held: readonly PlayerId[]): Promise<void>;
}
