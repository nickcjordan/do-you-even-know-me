// Wire protocol between the web app and the WebSocket server.
// Like Empire: the socket is opened with ?code=ABCD and every client message carries an
// `action` field, which API Gateway uses to route.

import type { Command, GameView, PlayerId } from './types.js';

/** 4 characters, uppercase, no look-alikes (no 0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 4;

/**
 * The site can have one shared password. A device gives it when it opens the socket, as `key`
 * beside `code` in the URL, and a device without it is refused before it connects. An invite
 * link carries it after the `#`, as `k`, so tapping a link is enough.
 */
export const KEY_PARAM = 'key';
export const LINK_KEY_PARAM = 'k';

/**
 * A password as it is compared. Phones capitalize, add spaces, and curl apostrophes on their
 * own, so none of those count.
 */
export function normalizePassword(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export type ClientMessage =
  /**
   * First message after connecting. `playerId` is what this device stored for this game, if anything.
   * `held` is every player this device holds, when one phone seats more than one.
   */
  | { action: 'hello'; code: string; playerId?: PlayerId; held?: PlayerId[] }
  /** Join the lobby under a name. The server makes the player id and answers with `welcome`. */
  | { action: 'join'; code: string; name: string }
  /** "That's me": take over an existing player on this device (new phone, cleared storage). */
  | { action: 'claim'; code: string; playerId: PlayerId }
  /** Any game command except `join`. */
  | { action: 'act'; code: string; command: Exclude<Command, { type: 'join' }> }
  | { action: 'ping' }
  /**
   * "Add someone on this phone": join another player that this device also holds. The server
   * makes the player id and answers with `held`. The device goes on showing the player it was.
   */
  | { action: 'addHeld'; code: string; name: string };

export type ServerMessage =
  /** Sent to one device after `join` or `claim`: store this id for the game code. */
  | { type: 'welcome'; code: string; playerId: PlayerId }
  /** The whole view for this device. Sent after `hello` and after every accepted command. */
  | { type: 'view'; view: GameView }
  /** A command was refused. `message` is plain wording fit to show the player. */
  | { type: 'error'; message: string }
  | { type: 'pong' }
  /** Sent to one device after `addHeld`: this device now holds this player too. Store the id with the others. */
  | { type: 'held'; code: string; playerId: PlayerId };
