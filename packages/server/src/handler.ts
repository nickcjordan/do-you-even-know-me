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
import { normalizeCode, parseClientMessage } from './messages.js';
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
}

/** How many times a command is tried when another command saved first. */
export const MAX_SAVE_ATTEMPTS = 5;

/** A guard for the loop in `sendViews`. Every extra pass has removed a connection, so it ends anyway. */
const MAX_SEND_PASSES = 5;

export const NOT_JOINED = 'Join the game first.';
export const NO_GAME = "There's no game with that code.";
export const NO_PLAYER = "That player isn't in this game.";
export const BUSY = 'The game is busy. Please try that again.';
export const WENT_WRONG = 'Something went wrong. Please try that again.';

type Hello = Extract<ClientMessage, { action: 'hello' }>;
type Join = Extract<ClientMessage, { action: 'join' }>;
type Claim = Extract<ClientMessage, { action: 'claim' }>;
type Act = Extract<ClientMessage, { action: 'act' }>;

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

  // A page that says `v: 2` knows a link doesn't make a game: it is only given a game somebody
  // asked for. A page from before that sends no `v`, and is given a lobby for any code.
  const strict = (message.v ?? 1) >= 2;
  // "New game". A device this game already knows is only saying hello again.
  const creating = strict && message.create === true && !before;
  // A new game needs a code nobody has. Checked before anything is stored for this device.
  if (creating && (await deps.store.getGame(code))) {
    await turnAway(deps, connectionId, code, 'codeTaken');
    return;
  }

  // Register before reading the game. A command saved from this point on lists this device, so
  // it can't land in the gap between our read and our reply and leave this device a view behind.
  const offered = message.playerId ?? before?.playerId ?? null;
  if (!before || before.playerId !== offered) {
    await deps.store.addConnection({ connectionId, code, playerId: offered });
  }

  const game = await gameFor(deps, code, !strict ? 'any' : creating ? 'new' : 'existing');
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
  const before = await connectionIn(deps, connectionId, code);
  if (!before) await deps.store.addConnection({ connectionId, code, playerId: null });

  const playerId = deps.newPlayerId();
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const game = await loadOrCreate(deps, code);

    // A second tap on "Join" from a device that is already in: answer the same way, add nobody.
    if (before && before.playerId !== null && isPlayer(game, before.playerId)) {
      await reply(deps, connectionId, { type: 'welcome', code, playerId: before.playerId });
      await sendViews(deps, game, { only: connectionId });
      return;
    }

    const result = deps.engine.applyCommand(game, null, { type: 'join', playerId, name }, context(deps));
    if (!result.ok) {
      await refuse(deps, connectionId, `join ${code} ${short(connectionId)}`, result.error);
      return;
    }
    if (!(await save(deps, result.game, game.version))) continue;

    await deps.store.setConnectionPlayer(connectionId, playerId);
    deps.log?.(`join ${code} ${short(connectionId)} -> player ${short(playerId)} v${result.game.version}`);
    await reply(deps, connectionId, { type: 'welcome', code, playerId });
    await sendViews(deps, result.game);
    return;
  }
  await refuse(deps, connectionId, `join ${code} ${short(connectionId)}`, BUSY);
}

async function claim(deps: Deps, connectionId: string, message: Claim): Promise<void> {
  const { code, playerId } = message;
  const before = await connectionIn(deps, connectionId, code);
  // Registered before the game is read, for the same reason as in `hello`.
  if (!before) await deps.store.addConnection({ connectionId, code, playerId: null });

  const game = await deps.store.getGame(code);
  if (!game || !isPlayer(game, playerId)) {
    await refuse(deps, connectionId, `claim ${code} ${short(connectionId)}`, game ? NO_PLAYER : NO_GAME);
    return;
  }

  if (before?.playerId !== playerId) await deps.store.setConnectionPlayer(connectionId, playerId);
  deps.log?.(`claim ${code} ${short(connectionId)} -> player ${short(playerId)}`);
  await reply(deps, connectionId, { type: 'welcome', code, playerId });
  await sendViews(deps, game);
}

async function act(deps: Deps, connectionId: string, message: Act): Promise<void> {
  const { code, command } = message;
  const connection = await deps.store.findConnection(connectionId);
  if (!connection || connection.code !== code || connection.playerId === null) {
    await refuse(deps, connectionId, `act ${code} ${command.type} from ${short(connectionId)}`, NOT_JOINED);
    return;
  }
  const playerId = connection.playerId;
  const what = `act ${code} ${command.type} by ${short(playerId)}`;

  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const game = await deps.store.getGame(code);
    if (!game) {
      await refuse(deps, connectionId, what, NO_GAME);
      return;
    }
    if (!isPlayer(game, playerId)) {
      await refuse(deps, connectionId, what, NOT_JOINED);
      return;
    }

    const result = deps.engine.applyCommand(game, playerId, command, context(deps));
    if (!result.ok) {
      await refuse(deps, connectionId, what, result.error);
      return;
    }
    // Someone else's command saved first. Read the game again and try this one on top of it.
    if (!(await save(deps, result.game, game.version))) continue;

    deps.log?.(`${what} -> v${result.game.version}`);
    await sendViews(deps, result.game);
    return;
  }
  await refuse(deps, connectionId, what, BUSY);
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

function context(deps: Deps): { now: number; random: () => number } {
  return { now: deps.now(), random: () => deps.random() };
}

function isPlayer(game: Game, playerId: PlayerId): boolean {
  return game.players.some((p) => p.id === playerId);
}

/**
 * The game a `hello` is for, or why there isn't one for it.
 * - `existing`: only a game that is already there. Opening a link never makes one.
 * - `new`: a game made now. The code is taken if someone else made theirs a moment earlier.
 * - `any`: what a page from before `v: 2` gets, which is `loadOrCreate`.
 */
async function gameFor(
  deps: Deps,
  code: string,
  want: 'existing' | 'new' | 'any',
): Promise<Game | 'noGame' | 'codeTaken'> {
  if (want === 'any') return loadOrCreate(deps, code);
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

/**
 * The game with this code, made now as an empty lobby if there isn't one. It is what a page
 * from before `v: 2` expects of `hello`, and what `join` does.
 */
async function loadOrCreate(deps: Deps, code: string): Promise<Game> {
  const found = await deps.store.getGame(code);
  if (found) return found;
  const fresh = deps.engine.createGame(code, deps.now());
  if (await save(deps, fresh, null)) return fresh;
  // Another device opened the same link at the same moment and made it first.
  const theirs = await deps.store.getGame(code);
  if (!theirs) throw new Error(`Game ${code} was made by someone else and then couldn't be read`);
  return theirs;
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

/**
 * Players with at least one device open. A device bound to an id that isn't in the game
 * (kicked, left, or made up) counts as nobody.
 */
function connectedPlayers(game: Game, connections: readonly Connection[]): Set<PlayerId> {
  const players = new Set(game.players.map((p) => p.id));
  const connected = new Set<PlayerId>();
  for (const c of connections) {
    if (c.playerId !== null && players.has(c.playerId)) connected.add(c.playerId);
  }
  return connected;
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
  if (!connection || connection.playerId === null) return connection;

  const rest = await deps.store.listConnections(connection.code);
  // Another tab of the same player is still open: nothing anyone sees has changed.
  if (rest.some((c) => c.playerId === connection.playerId)) return connection;

  const game = await deps.store.getGame(connection.code);
  if (game && isPlayer(game, connection.playerId)) await sendViews(deps, game, { connections: rest });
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
        outcome: await trySend(deps, connection.connectionId, { type: 'view', view: viewOf(connection) }),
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
