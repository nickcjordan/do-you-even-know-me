// The message handler, shared by the local dev server and the Lambda. It knows nothing about
// WebSockets or AWS: everything it touches comes in through `Deps`.
//
// The server holds the whole game. A device only ever gets a `GameView`, built for it by the
// engine, after `hello` and after every accepted command.

import { createHash, timingSafeEqual } from 'node:crypto';
import { normalizePassword } from '@dykm/engine';
import type {
  ClientMessage,
  Command,
  CommandResult,
  Game,
  GameView,
  PlayerId,
  ServerMessage,
} from '@dykm/engine';
import { playBots } from './bot-moves.js';
import { normalizeCode, parseClientMessage } from './messages.js';
import {
  MAX_REPORTS_PER_DAY,
  MAX_REPORTS_PER_GAME,
  REPORT_DAY_LIMIT,
  REPORT_FAILED,
  REPORT_LIMIT,
  REPORT_PLAYERS_ONLY,
  cleanNote,
  reportDay,
  reportFrom,
  type ProblemReport,
} from './report.js';
import { VersionConflictError, type Connection, type Store } from './store.js';

/** The part of `@dykm/engine` the handler uses, passed in so tests can swap it. */
export interface Engine {
  createGame(code: string, now: number): Game;
  applyCommand(
    game: Game,
    by: PlayerId | null,
    command: Command,
    ctx: { now: number; random: () => number },
  ): CommandResult;
  viewFor(game: Game, viewer: PlayerId | null, connected: ReadonlySet<PlayerId>): GameView;
  /** The next move any bot in the game has, or null. Left out, the game has no bots that move. */
  nextBotMove?(game: Game, random: () => number): { by: PlayerId; command: Command } | null;
}

/** What `send` throws when the connection is closed for good (API Gateway answers 410). */
export class GoneError extends Error {
  constructor(connectionId: string) {
    super(`Connection ${connectionId} is gone`);
    this.name = 'GoneError';
  }
}

export interface Deps {
  store: Store;
  /** Delivers one message to one device. Throws `GoneError` if that device has gone away. */
  send(connectionId: string, message: ServerMessage): Promise<void>;
  engine: Engine;
  now(): number;
  /** Uniform in [0, 1). All of the game's chance comes from here. */
  random(): number;
  newPlayerId(): PlayerId;
  /** One line per connect, disconnect, and command. Left out, those lines are dropped. */
  log?(line: string): void;
  /**
   * Passes a player's "Something broke?" report on to whoever looks after the site. Throws
   * when it couldn't be passed on, and then the player is told it didn't send.
   */
  sendReport(report: ProblemReport): Promise<void>;
}

/** How many times a command is tried when another command saved first. */
export const MAX_SAVE_ATTEMPTS = 5;

/** A guard for the loop in `sendViews`. Every extra pass has removed a connection, so it ends anyway. */
const MAX_SEND_PASSES = 5;

/**
 * The most devices one game may have open at once: a full table of 24, a TV, and room for
 * second tabs and phones that are reconnecting. Every open device is a record read and a view
 * sent on every move, so without a limit one game could be made to cost what a thousand do.
 * A device over the limit is turned away by `hello`, `join` and `claim`, and nothing is stored
 * for it. The count is read and then added to, not locked, so a pile-up can land a few over.
 */
export const MAX_CONNECTIONS_PER_GAME = 64;

export const NOT_JOINED = 'Join the game first.';
export const NO_GAME = "There's no game with that code.";
export const NO_PLAYER = "That player isn't in this game.";
export const BUSY = 'The game is busy. Please try that again.';
export const GAME_CROWDED = 'Too many devices have this game open. Close it on one of them, then try again.';
export const WENT_WRONG = 'Something went wrong. Please try that again.';

type Hello = Extract<ClientMessage, { action: 'hello' }>;
type Join = Extract<ClientMessage, { action: 'join' }>;
type Claim = Extract<ClientMessage, { action: 'claim' }>;
type Act = Extract<ClientMessage, { action: 'act' }>;
type AddHeld = Extract<ClientMessage, { action: 'addHeld' }>;
type Report = Extract<ClientMessage, { action: 'report' }>;

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/**
 * A socket opened. Nothing is stored yet: the device says which game it wants, and who it is,
 * in its `hello`. `code` is the `?code=` from the URL when there is one, and is only logged.
 */
/**
 * Whether a device may open a socket at all. With no password set, every device may. With one
 * set, the device has to give it as `key` when it connects. The check is made here, before
 * the connection exists, so a device without the password can never send a message.
 */
export function mayConnect(sitePassword: string | undefined, key: unknown): boolean {
  const wanted = normalizePassword(sitePassword ?? '');
  if (wanted === '') return true;
  if (typeof key !== 'string') return false;
  // Hashing first makes the two the same length, which timingSafeEqual needs.
  const a = createHash('sha256').update(wanted).digest();
  const b = createHash('sha256').update(normalizePassword(key)).digest();
  return timingSafeEqual(a, b);
}

export async function handleConnect(deps: Deps, connectionId: string, code?: unknown): Promise<void> {
  const shown = normalizeCode(code);
  deps.log?.(`connect ${short(connectionId)}${shown === null ? '' : ` ${shown}`}`);
}

/** A socket closed. Forgets it, and tells the rest of the game if a player just went offline. */
export async function handleDisconnect(deps: Deps, connectionId: string): Promise<void> {
  const connection = await dropConnection(deps, connectionId);
  deps.log?.(`disconnect ${short(connectionId)}${connection ? ` ${connection.code}` : ''}`);
}

/**
 * One frame from a device. Never throws: bad input, a refused command, and a failure on our
 * side all come back to the sender as an `error` message.
 */
export async function handleMessage(deps: Deps, connectionId: string, raw: string): Promise<void> {
  try {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      await refuse(deps, connectionId, `message from ${short(connectionId)}`, parsed.error);
      return;
    }
    const message = parsed.message;
    switch (message.action) {
      case 'ping':
        await reply(deps, connectionId, { type: 'pong' });
        return;
      case 'hello':
        await hello(deps, connectionId, message);
        return;
      case 'join':
        await join(deps, connectionId, message);
        return;
      case 'claim':
        await claim(deps, connectionId, message);
        return;
      case 'act':
        await act(deps, connectionId, message);
        return;
      case 'addHeld':
        await addHeld(deps, connectionId, message);
        return;
      case 'report':
        await problemReport(deps, connectionId, message);
        return;
    }
  } catch (err) {
    report(`message from ${connectionId} failed`, err);
    try {
      await reply(deps, connectionId, { type: 'error', message: WENT_WRONG });
    } catch (replyErr) {
      report(`couldn't tell ${connectionId} about the failure`, replyErr);
    }
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function hello(deps: Deps, connectionId: string, message: Hello): Promise<void> {
  const { code } = message;
  const before = await connectionIn(deps, connectionId, code);

  // A link doesn't make a game: a device is only given a game somebody asked for. "New game"
  // is a page that says `v: 2` and `create`. A page from before `v: 2` never asks for one, and
  // gets what every other device gets: the game with this code, or word that there is none.
  // A device this game already knows is only saying hello again.
  const creating = (message.v ?? 1) >= 2 && message.create === true && !before;
  // A new game needs a code nobody has. Checked before anything is stored for this device.
  if (creating && (await deps.store.getGame(code))) {
    await turnAway(deps, connectionId, code, 'codeTaken');
    return;
  }
  // A device this game doesn't know yet is one more for it to keep up to date.
  if (!before && (await crowded(deps, code))) {
    await refuse(deps, connectionId, `hello ${code} ${short(connectionId)}`, GAME_CROWDED);
    return;
  }

  // Register before reading the game. A command saved from this point on lists this device, so
  // it can't land in the gap between our read and our reply and leave this device a view behind.
  const offered = message.playerId ?? before?.playerId ?? null;
  // A phone that seats several players says so each time it connects. One that says nothing
  // keeps what it had.
  const held = message.held ?? before?.held;
  if (!before || before.playerId !== offered || !sameList(before.held, held)) {
    await deps.store.addConnection({ connectionId, code, playerId: offered, ...(held ? { held } : {}) });
  }

  const game = await gameFor(deps, code, creating ? 'new' : 'existing');
  if (typeof game === 'string') {
    // Nothing stays stored for a device that was turned away.
    await deps.store.removeConnection(connectionId);
    await turnAway(deps, connectionId, code, game);
    return;
  }

  // The id a device stored only counts if that player is still in the game.
  const bound =
    [message.playerId, before?.playerId].find((id) => id != null && isPlayer(game, id)) ?? null;
  if (bound !== offered) await deps.store.setConnectionPlayer(connectionId, bound);

  deps.log?.(`hello ${code} ${short(connectionId)} player=${bound === null ? 'none' : short(bound)}`);

  const connections = await deps.store.listConnections(code);
  const others = connections.filter((c) => c.connectionId !== connectionId);
  const wasConnected = connectedPlayers(game, before ? [...others, before] : others);
  const nowConnected = connectedPlayers(game, connections);

  if (sameSet(wasConnected, nowConnected)) {
    await sendViews(deps, game, { only: connectionId, connections });
  } else {
    await sendViews(deps, game, { connections });
  }
}

async function join(deps: Deps, connectionId: string, message: Join): Promise<void> {
  const { code, name } = message;
  const what = `join ${code} ${short(connectionId)}`;
  const before = await connectionIn(deps, connectionId, code);
  if (!before) {
    if (await crowded(deps, code)) {
      await refuse(deps, connectionId, what, GAME_CROWDED);
      return;
    }
    await deps.store.addConnection({ connectionId, code, playerId: null });
  }

  const playerId = deps.newPlayerId();
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    // Joining never makes a game. Only "New game" does (see `hello`).
    const game = await deps.store.getGame(code);
    if (!game) {
      // Nothing stays stored for a device that asked for a game that isn't there.
      if (!before) await deps.store.removeConnection(connectionId);
      await refuse(deps, connectionId, what, NO_GAME);
      return;
    }

    // A second tap on "Join" from a device that is already in: answer the same way, add nobody.
    if (before && before.playerId !== null && isPlayer(game, before.playerId)) {
      await reply(deps, connectionId, { type: 'welcome', code, playerId: before.playerId });
      await sendViews(deps, game, { only: connectionId });
      return;
    }

    const result = deps.engine.applyCommand(game, null, { type: 'join', playerId, name }, context(deps));
    if (!result.ok) {
      await refuse(deps, connectionId, what, result.error);
      return;
    }
    if (!(await save(deps, result.game, game.version))) continue;

    await deps.store.setConnectionPlayer(connectionId, playerId);
    deps.log?.(`${what} -> player ${short(playerId)} v${result.game.version}`);
    await reply(deps, connectionId, { type: 'welcome', code, playerId });
    await sendViews(deps, result.game);
    return;
  }
  await refuse(deps, connectionId, what, BUSY);
}

async function claim(deps: Deps, connectionId: string, message: Claim): Promise<void> {
  const { code, playerId } = message;
  const what = `claim ${code} ${short(connectionId)}`;
  const before = await connectionIn(deps, connectionId, code);
  if (!before) {
    if (await crowded(deps, code)) {
      await refuse(deps, connectionId, what, GAME_CROWDED);
      return;
    }
    // Registered before the game is read, for the same reason as in `hello`.
    await deps.store.addConnection({ connectionId, code, playerId: null });
  }

  const game = await deps.store.getGame(code);
  if (!game || !isPlayer(game, playerId)) {
    // Nothing stays stored for a device that asked for a game that isn't there.
    if (!game && !before) await deps.store.removeConnection(connectionId);
    await refuse(deps, connectionId, what, game ? NO_PLAYER : NO_GAME);
    return;
  }

  if (before?.playerId !== playerId) await deps.store.setConnectionPlayer(connectionId, playerId);
  deps.log?.(`${what} -> player ${short(playerId)}`);
  await reply(deps, connectionId, { type: 'welcome', code, playerId });

  // A shared phone claims at every handover, between players it already holds. Nothing anyone
  // else sees has changed then, so only this device needs its new view.
  const connections = await deps.store.listConnections(code);
  const others = connections.filter((c) => c.connectionId !== connectionId);
  const wasConnected = connectedPlayers(game, before ? [...others, before] : others);
  if (sameSet(wasConnected, connectedPlayers(game, connections))) {
    await sendViews(deps, game, { only: connectionId, connections });
  } else {
    await sendViews(deps, game, { connections });
  }
}

/**
 * "Add someone on this phone": joins a new player that this device holds as well. The device
 * goes on showing the player it was showing, and is told the new player's id.
 */
async function addHeld(deps: Deps, connectionId: string, message: AddHeld): Promise<void> {
  const { code, name } = message;
  const what = `addHeld ${code} ${short(connectionId)}`;
  const connection = await deps.store.findConnection(connectionId);
  if (!connection || connection.code !== code || connection.playerId === null) {
    await refuse(deps, connectionId, what, NOT_JOINED);
    return;
  }
  const showing = connection.playerId;

  const playerId = deps.newPlayerId();
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const game = await deps.store.getGame(code);
    if (!game || !isPlayer(game, showing)) {
      await refuse(deps, connectionId, what, game ? NOT_JOINED : NO_GAME);
      return;
    }

    const result = deps.engine.applyCommand(game, null, { type: 'join', playerId, name }, context(deps));
    if (!result.ok) {
      await refuse(deps, connectionId, what, result.error);
      return;
    }
    if (!(await save(deps, result.game, game.version))) continue;

    // Everyone this phone holds: who it held before, who it is showing, and the new player.
    const held = [...new Set([...(connection.held ?? []), showing, playerId])].filter((id) =>
      isPlayer(result.game, id),
    );
    await deps.store.setConnectionHeld(connectionId, held);
    deps.log?.(`${what} -> player ${short(playerId)} v${result.game.version}`);
    await reply(deps, connectionId, { type: 'held', code, playerId });
    await sendViews(deps, result.game);
    return;
  }
  await refuse(deps, connectionId, what, BUSY);
}

async function act(deps: Deps, connectionId: string, message: Act): Promise<void> {
  const { code, command } = message;
  // `timeUp` isn't something a person does: every phone in the game sends it on its own when
  // the table's timer runs out, and all but the first are turned down. So a refusal is logged
  // and never sent back as an `error`, which a phone would show its player.
  const turnDown = (what: string, reason: string): Promise<void> => {
    if (command.type !== 'timeUp') return refuse(deps, connectionId, what, reason);
    deps.log?.(`${what} -> refused: ${reason}`);
    return Promise.resolve();
  };

  const connection = await deps.store.findConnection(connectionId);
  if (!connection || connection.code !== code || connection.playerId === null) {
    await turnDown(`act ${code} ${command.type} from ${short(connectionId)}`, NOT_JOINED);
    return;
  }
  const playerId = connection.playerId;
  const what = `act ${code} ${command.type} by ${short(playerId)}`;

  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const game = await deps.store.getGame(code);
    if (!game) {
      await turnDown(what, NO_GAME);
      return;
    }
    if (!isPlayer(game, playerId)) {
      await turnDown(what, NOT_JOINED);
      return;
    }

    const result = deps.engine.applyCommand(game, playerId, command, context(deps));
    if (!result.ok) {
      await turnDown(what, result.error);
      // A phone whose `timeUp` was refused is behind (the guess is already locked) or ahead
      // (its clock ran fast). Its own view, with the server's time on it, puts it right.
      if (command.type === 'timeUp') await sendViews(deps, game, { only: connectionId });
      return;
    }
    // Bots the game is now waiting on move at once, inside this same save.
    const bots = playBots(deps, result.game);
    // Someone else's command saved first. Read the game again and try this one on top of it.
    if (!(await save(deps, bots.game, game.version))) continue;

    const botLine = bots.moves === 0 ? '' : `, then ${bots.moves} by bots -> v${bots.game.version}`;
    deps.log?.(`${what} -> v${result.game.version}${botLine}`);
    await sendViews(deps, bots.game);
    return;
  }
  await turnDown(what, BUSY);
}

/**
 * "Something broke?": passes a player's note on to whoever looks after the site, and tells
 * that one device whether it went.
 *
 * It is not a game move. The game is read and never saved, so its version and its move log
 * stay as they were, and no other device is sent anything. Only a device that is a player in
 * the game may report, the note has to be 1 to 500 characters once trimmed, a game can send
 * `MAX_REPORTS_PER_GAME` in all, and every game together can send `MAX_REPORTS_PER_DAY` in a
 * day.
 */
async function problemReport(deps: Deps, connectionId: string, message: Report): Promise<void> {
  const { code } = message;
  const turnDown = async (who: string, reason: string): Promise<void> => {
    deps.log?.(`report ${code} ${who} -> refused: ${reason}`);
    await reply(deps, connectionId, { type: 'reported', code, ok: false, message: reason });
  };
  const device = `from ${short(connectionId)}`;

  const connection = await deps.store.findConnection(connectionId);
  if (!connection || connection.code !== code || connection.playerId === null) {
    await turnDown(device, REPORT_PLAYERS_ONLY);
    return;
  }
  const game = await deps.store.getGame(code);
  if (!game) {
    await turnDown(device, NO_GAME);
    return;
  }
  // A person in the game: not a device that is only watching, and never a bot.
  const player = game.players.find((p) => p.id === connection.playerId && p.bot !== true);
  if (!player) {
    await turnDown(device, REPORT_PLAYERS_ONLY);
    return;
  }
  const by = `by ${short(player.id)}`;

  const cleaned = cleanNote(message.note);
  if ('error' in cleaned) {
    await turnDown(by, cleaned.error);
    return;
  }

  // A place is taken before the report goes out, so the limit holds even when two phones
  // report in the same moment. If it then can't be sent, the place is given back.
  const unsent = async (err: unknown): Promise<void> => {
    reportUnsent(code, cleaned.note, err);
    await reply(deps, connectionId, { type: 'reported', code, ok: false, message: REPORT_FAILED });
  };

  let number: number | null;
  try {
    number = await deps.store.countReport(code, MAX_REPORTS_PER_GAME);
  } catch (err) {
    await unsent(err);
    return;
  }
  if (number === null) {
    await turnDown(by, REPORT_LIMIT);
    return;
  }
  // If a place can't be given back, it stays taken. Nothing else is lost.
  const giveBackGame = (): Promise<void> => deps.store.uncountReport(code).catch(() => undefined);

  // Then a place in the day's count, which every game shares: games are free to make, so the
  // limit on one game alone would let somebody fill the inbox a game at a time.
  const at = deps.now();
  const day = reportDay(at);
  let today: number | null;
  try {
    today = await deps.store.countDayReport(day, MAX_REPORTS_PER_DAY);
  } catch (err) {
    await giveBackGame();
    await unsent(err);
    return;
  }
  if (today === null) {
    await giveBackGame();
    await turnDown(by, REPORT_DAY_LIMIT);
    return;
  }

  try {
    await deps.sendReport(reportFrom(game, player.name, cleaned.note, number, at));
  } catch (err) {
    await giveBackGame();
    await deps.store.uncountDayReport(day).catch(() => undefined);
    await unsent(err);
    return;
  }

  deps.log?.(`report ${code} ${by} -> sent (${number} of ${MAX_REPORTS_PER_GAME})`);
  await reply(deps, connectionId, { type: 'reported', code, ok: true });
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

function context(deps: Deps): { now: number; random: () => number } {
  return { now: deps.now(), random: () => deps.random() };
}

/** A player a device can be. A bot has no phone, so no device is ever one. */
function isPlayer(game: Game, playerId: PlayerId): boolean {
  return game.players.some((p) => p.id === playerId && p.bot !== true);
}

/**
 * The game a `hello` is for, or why there isn't one for it.
 * - `existing`: only a game that is already there. Opening a link never makes one.
 * - `new`: a game made now. The code is taken if someone else made theirs a moment earlier.
 *
 * `new` is the one place a game is made.
 */
async function gameFor(
  deps: Deps,
  code: string,
  want: 'existing' | 'new',
): Promise<Game | 'noGame' | 'codeTaken'> {
  if (want === 'existing') return (await deps.store.getGame(code)) ?? 'noGame';
  const fresh = deps.engine.createGame(code, deps.now());
  return (await save(deps, fresh, null)) ? fresh : 'codeTaken';
}

/** Tells a device its `hello` found no game for it: no such game, or a code that is taken. */
async function turnAway(
  deps: Deps,
  connectionId: string,
  code: string,
  why: 'noGame' | 'codeTaken',
): Promise<void> {
  deps.log?.(`hello ${code} ${short(connectionId)} -> ${why === 'noGame' ? 'no game' : 'code taken'}`);
  await reply(deps, connectionId, { type: why, code });
}

/** Saves under the version lock. False means someone else saved first. */
async function save(deps: Deps, game: Game, expectedVersion: number | null): Promise<boolean> {
  try {
    await deps.store.saveGame(game, expectedVersion);
    return true;
  } catch (err) {
    if (err instanceof VersionConflictError) return false;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Connections and presence
// ---------------------------------------------------------------------------

/**
 * This device's record, if it is already registered to `code`. A device registered to another
 * game leaves that one first (one socket looks at one game).
 */
async function connectionIn(deps: Deps, connectionId: string, code: string): Promise<Connection | null> {
  const existing = await deps.store.findConnection(connectionId);
  if (existing && existing.code !== code) {
    await dropConnection(deps, connectionId);
    return null;
  }
  return existing;
}

/** Whether a game already has as many devices open as one game may. */
async function crowded(deps: Deps, code: string): Promise<boolean> {
  return (await deps.store.listConnections(code)).length >= MAX_CONNECTIONS_PER_GAME;
}

/** Everyone a device holds: the player it is showing, and any others seated on the same phone. */
function heldBy(connection: Connection): PlayerId[] {
  const held = connection.held ?? [];
  return connection.playerId === null ? held : [connection.playerId, ...held];
}

/**
 * Players with at least one device open. A phone that seats several players has all of them
 * connected, not only the one on its screen. A device bound to an id that isn't in the game
 * (kicked, left, or made up) counts as nobody, and a bot has no device, so it is never here.
 */
function connectedPlayers(game: Game, connections: readonly Connection[]): Set<PlayerId> {
  const connected = new Set<PlayerId>();
  for (const c of connections) {
    for (const id of heldBy(c)) if (isPlayer(game, id)) connected.add(id);
  }
  return connected;
}

function sameList(a: readonly PlayerId[] | undefined, b: readonly PlayerId[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((id, i) => y[i] === id);
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

/**
 * Forgets a connection. If that was a player's last open device, the rest of the game gets a
 * fresh view showing them offline. Returns what was stored for the connection.
 */
async function dropConnection(deps: Deps, connectionId: string): Promise<Connection | null> {
  const connection = await deps.store.removeConnection(connectionId);
  if (!connection) return connection;
  const theirs = heldBy(connection);
  if (theirs.length === 0) return connection;

  const rest = await deps.store.listConnections(connection.code);
  // Another tab of the same player is still open: nothing anyone sees has changed.
  const stillHere = new Set(rest.flatMap(heldBy));
  const leaving = theirs.filter((id) => !stillHere.has(id));
  if (leaving.length === 0) return connection;

  const game = await deps.store.getGame(connection.code);
  if (game && leaving.some((id) => isPlayer(game, id))) await sendViews(deps, game, { connections: rest });
  return connection;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

type Outcome = 'sent' | 'gone' | 'failed';

async function trySend(deps: Deps, connectionId: string, message: ServerMessage): Promise<Outcome> {
  try {
    await deps.send(connectionId, message);
    return 'sent';
  } catch (err) {
    if (err instanceof GoneError) return 'gone';
    // One device we couldn't reach mustn't stop the others from getting theirs.
    report(`send to ${connectionId} failed`, err);
    return 'failed';
  }
}

/** Sends one message to one device, and cleans up after the device if it has gone away. */
async function reply(deps: Deps, connectionId: string, message: ServerMessage): Promise<void> {
  if ((await trySend(deps, connectionId, message)) === 'gone') await dropConnection(deps, connectionId);
}

/** Tells one device its message was refused, in wording fit to show, and logs the refusal. */
async function refuse(deps: Deps, connectionId: string, what: string, message: string): Promise<void> {
  deps.log?.(`${what} -> refused: ${message}`);
  await reply(deps, connectionId, { type: 'error', message });
}

interface SendViewsOptions {
  /** Send to this one connection. Left out, every connection in the game gets its view. */
  only?: string;
  /** The game's connections, if the caller has just listed them. */
  connections?: Connection[];
}

/**
 * Sends each device its own view of the game. A device that turns out to be gone is removed,
 * and if that took a player offline, everyone left gets a fresh view saying so.
 *
 * Every view goes out with the server's clock on it (`now`), so a device can count the table's
 * timer down against the server's time and not its own.
 */
async function sendViews(deps: Deps, game: Game, options: SendViewsOptions = {}): Promise<void> {
  let only = options.only;
  let listed = options.connections;

  for (let pass = 0; pass < MAX_SEND_PASSES; pass++) {
    const connections = listed ?? (await deps.store.listConnections(game.code));
    listed = undefined;
    const connected = connectedPlayers(game, connections);
    const recipients = only === undefined ? connections : connections.filter((c) => c.connectionId === only);

    // Devices showing the same player (or nobody) get the same view, so build each once.
    const views = new Map<PlayerId | null, GameView>();
    const viewOf = (connection: Connection): GameView => {
      const viewer =
        connection.playerId !== null && connected.has(connection.playerId) ? connection.playerId : null;
      let view = views.get(viewer);
      if (!view) {
        view = deps.engine.viewFor(game, viewer, connected);
        views.set(viewer, view);
      }
      return view;
    };

    const outcomes = await Promise.all(
      recipients.map(async (connection) => ({
        connection,
        outcome: await trySend(deps, connection.connectionId, {
          type: 'view',
          view: viewOf(connection),
          now: deps.now(),
        }),
      })),
    );

    const gone = outcomes.filter((o) => o.outcome === 'gone').map((o) => o.connection.connectionId);
    if (gone.length === 0) return;
    await Promise.all(gone.map((id) => deps.store.removeConnection(id)));

    const left = connections.filter((c) => !gone.includes(c.connectionId));
    if (sameSet(connectedPlayers(game, left), connected)) return;
    // A player went offline with that connection. Everyone left needs to see it.
    only = undefined;
  }
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Ids as they appear in log lines. A UUID (player ids, and the dev server's connection ids) is
 * cut to its first block, which is random enough to tell a game's ids apart. Anything else,
 * API Gateway's connection ids above all, is left whole: those share their leading characters.
 */
function short(id: string): string {
  return UUID.test(id) ? id.slice(0, 8) : id;
}

/** Failures on our side always reach the console, whether or not a `log` was given. */
function report(what: string, err: unknown): void {
  console.error(`[dykm] ${what}:`, err);
}

/**
 * One error line for a "Something broke?" report that couldn't be passed on. It says which
 * game and what went wrong, and never what the player wrote: the failure's own words are cut
 * short, and the note is taken out of them in case they quote it back.
 */
function reportUnsent(code: string, note: string, err: unknown): void {
  const name = err instanceof Error ? err.name : 'Error';
  const said = (err instanceof Error ? err.message : String(err)).split(note).join('[the note]');
  console.error(`[dykm] report for game ${code} could not be sent: ${name}: ${said.replace(/\s+/g, ' ').slice(0, 200)}`);
}
