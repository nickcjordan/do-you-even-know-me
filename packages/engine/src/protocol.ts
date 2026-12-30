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

/**
 * What a page says as `v` in its `hello`. Opening a link doesn't make a game: a game exists only
 * once somebody asks for a new one, and only a page that says 2 or more can ask (`create`). A
 * page from before that sends no `v`. It is shown a game that is there like any other page,
 * and told `noGame` when there isn't one, though it was written before that answer existed.
 */
export const PROTOCOL_VERSION = 2;

/**
 * The longest note a "Something broke?" report may carry, in characters, once the spaces at its
 * ends are trimmed. The form's text box stops at the same length.
 */
export const REPORT_NOTE_MAX = 500;

export type ClientMessage =
  /**
   * First message after connecting. `playerId` is what this device stored for this game, if
   * anything. `v` is the page's PROTOCOL_VERSION. `create` (only read with `v` of 2 or more)
   * asks for a new game with this code: "New game" on the home page. `held` is every player
   * this device holds, when one phone seats more than one.
   */
  | { action: 'hello'; code: string; playerId?: PlayerId; v?: number; create?: boolean; held?: PlayerId[] }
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
  | { action: 'addHeld'; code: string; name: string }
  /**
   * "Something broke?": a note about a problem, for whoever looks after the site. It is not a
   * game move: the game stays exactly as it was and nobody else's screen hears of it. Only a
   * device that is a player in the game may send one. The server answers with `reported`. It
   * was added without a new PROTOCOL_VERSION: a server from before it answers with an `error`.
   */
  | { action: 'report'; code: string; note: string };

export type ServerMessage =
  /** Sent to one device after `join` or `claim`: store this id for the game code. */
  | { type: 'welcome'; code: string; playerId: PlayerId }
  /**
   * The whole view for this device. Sent after `hello` and after every accepted command, and
   * in answer to a `timeUp` that was refused (a refused `timeUp` never gets an `error`: the
   * device sent it on its own, so there is nobody to tell).
   *
   * `now` is the server's clock (ms) as the view was sent. A device counts the table's timer
   * down against it, because a phone's own clock can be minutes out. It was added without a
   * new PROTOCOL_VERSION: a page from before it ignores it, and a page that gets a view
   * without one (a server from before it) takes its own clock to be right.
   */
  | { type: 'view'; view: GameView; now?: number }
  /** A command was refused. `message` is plain wording fit to show the player. */
  | { type: 'error'; message: string }
  | { type: 'pong' }
  /** Answer to a `hello` for a code nobody has started a game with. Nothing is kept. */
  | { type: 'noGame'; code: string }
  /** Answer to a `hello` with `create` for a code that already has a game: ask again with another code. */
  | { type: 'codeTaken'; code: string }
  /** Sent to one device after `addHeld`: this device now holds this player too. Store the id with the others. */
  | { type: 'held'; code: string; playerId: PlayerId }
  /**
   * Answer to `report`, sent to that device only: the note was passed on, or it wasn't, and
   * then `message` says why in plain wording fit to show.
   */
  | { type: 'reported'; code: string; ok: true }
  | { type: 'reported'; code: string; ok: false; message: string };
