// The rules as a reducer: createGame makes an empty lobby, and applyCommand takes a game and one
// command and returns the next game. Nothing here does I/O, reads a clock, or calls Math.random:
// time and randomness come in through `ctx`, so the same commands always give the same game.
// Game behavior follows the handoff's rules.md. Don't change a rule here without asking Nick.

import { seatBot } from './bot-seat.js';
import {
  h2hChooseLens,
  h2hLock,
  h2hNextRound,
  h2hReveal,
  h2hSetGuess,
  h2hSubmitGuess,
  startH2H,
} from './h2h.js';
import { changeRules, readRulesPatch } from './house-rules.js';
import { DEFAULT_RULES, guessSecondsOf, modeForPlayerCount } from './rules.js';
import { seenAfter } from './seen.js';
import {
  standardChooseLens,
  standardDoubleDown,
  standardFlip,
  standardLock,
  standardMulligan,
  standardNextRound,
  standardPick,
  standardReveal,
  standardSetGuess,
  standardSubmitGuess,
  standardTimeUp,
  startStandard,
} from './standard.js';
import type { Command, CommandResult, Game, Options, PlayerId } from './types.js';
import { clone, cloneGame, isIntegerList, isRecord, shuffle } from './util.js';

/** Where time and randomness come from. */
export interface CommandContext {
  now: number;
  random: () => number;
}

/** The longest name a player may have. The web app's name boxes stop at the same length. */
export const NAME_MAX = 20;

/**
 * The most players one game holds, bots among them. A table is never this big: the number is
 * there so that a game, which is stored whole and sent to every phone, can't be made to grow
 * without end by joining it over and over.
 */
export const MAX_PLAYERS = 24;

/**
 * How many times one player may change their name in one game. Every accepted command is kept
 * in the game's move log, and a name can be changed at any point in a game, so without a limit
 * one phone could make the stored game as large as it liked a name at a time.
 */
export const MAX_RENAMES = 10;

const NOT_IN_GAME = "You're not in this game.";
const HOST_ONLY = 'Only the host can do that.';
const ALREADY_STARTED = 'This game has already started.';
const NOT_STARTED = "The game hasn't started yet.";
const GAME_OVER = 'This game is over.';
const NOT_UNDERSTOOD = "That isn't something you can do here.";
const WENT_WRONG = 'Something went wrong. Please try that again.';
const teamsOnly = (game: Game): string => `Teams are for Team Play, with ${game.rules.team.minPlayers} or more players.`;
const H2H_NO_TOKENS = 'There are no power tokens in Head to Head.';
const RULES_IN_LOBBY = 'House rules are set in the lobby, before the game starts.';
export const GAME_FULL = `This game is full. ${MAX_PLAYERS} is the most that can play.`;
export const NO_MORE_RENAMES = `You've changed your name ${MAX_RENAMES} times, which is the most one game allows.`;

export function createGame(code: string, now: number): Game {
  return {
    code,
    version: 0,
    createdAt: now,
    updatedAt: now,
    status: 'lobby',
    hostId: null,
    players: [],
    lobby: {
      options: { casual: false, h2hScoring: 'together' },
      teams: [],
      firstJudge: null,
    },
    rules: clone(DEFAULT_RULES),
    play: null,
    log: [],
  };
}

// ---------------------------------------------------------------------------
// Reading a command sent by a client: keep only the fields we know, with the right types.
// ---------------------------------------------------------------------------

type Parsed = { command: Command } | { error: string };

function parseCommand(raw: unknown): Parsed {
  if (!isRecord(raw) || typeof raw.type !== 'string') return { error: NOT_UNDERSTOOD };
  switch (raw.type) {
    case 'join':
      if (typeof raw.playerId !== 'string' || raw.playerId === '') return { error: NOT_UNDERSTOOD };
      if (typeof raw.name !== 'string') return { error: 'Enter a name.' };
      return { command: { type: 'join', playerId: raw.playerId, name: raw.name } };
    case 'rename':
      if (typeof raw.name !== 'string') return { error: 'Enter a name.' };
      return { command: { type: 'rename', name: raw.name } };
    case 'kick':
    case 'setFirstJudge':
      if (typeof raw.playerId !== 'string') return { error: 'Pick someone who is in the game.' };
      return { command: { type: raw.type, playerId: raw.playerId } };
    case 'setOptions': {
      if (!isRecord(raw.options)) return { error: "Those options don't look right." };
      const options: Partial<Options> = {};
      if (raw.options.casual !== undefined) {
        if (typeof raw.options.casual !== 'boolean') return { error: "Those options don't look right." };
        options.casual = raw.options.casual;
      }
      if (raw.options.h2hScoring !== undefined) {
        if (raw.options.h2hScoring !== 'together' && raw.options.h2hScoring !== 'versus') {
          return { error: 'Head to Head is scored Together or Versus.' };
        }
        options.h2hScoring = raw.options.h2hScoring;
      }
      return { command: { type: 'setOptions', options } };
    }
    case 'setTeams': {
      const teams = raw.teams;
      const fine =
        Array.isArray(teams) &&
        teams.every((team) => Array.isArray(team) && team.every((id) => typeof id === 'string'));
      if (!fine) return { error: "Those teams don't look right." };
      return { command: { type: 'setTeams', teams: (teams as string[][]).map((team) => team.slice()) } };
    }
    case 'chooseLens':
      if (typeof raw.lens !== 'number' || !Number.isInteger(raw.lens)) {
        return { error: 'Pick one of the Lens cards you drew.' };
      }
      return { command: { type: 'chooseLens', lens: raw.lens } };
    case 'pick':
      if (!isIntegerList(raw.cards)) return { error: 'You can only play cards from your hand.' };
      return { command: { type: 'pick', cards: raw.cards.slice() } };
    case 'lock':
      if (!isIntegerList(raw.order)) return { error: 'That order needs every card in the row, each one once.' };
      return { command: { type: 'lock', order: raw.order.slice() } };
    case 'setGuess': {
      if (!isIntegerList(raw.order)) return { error: 'That order needs every card in the row, each one once.' };
      const order = raw.order.slice();
      // Only a hint about which card moved. Anything that isn't a card in this order is dropped.
      const moved = typeof raw.moved === 'number' && order.includes(raw.moved) ? raw.moved : undefined;
      return { command: moved === undefined ? { type: 'setGuess', order } : { type: 'setGuess', order, moved } };
    }
    case 'reveal':
      return { command: { type: 'reveal', all: raw.all === true } };
    case 'setRules': {
      const rules = readRulesPatch(raw.rules);
      if (rules === null) return { error: "Those house rules don't look right." };
      return { command: { type: 'setRules', rules } };
    }
    case 'leave':
    case 'shuffleTeams':
    case 'start':
    case 'flip':
    case 'mulligan':
    case 'doubleDown':
    case 'submitGuess':
    case 'timeUp':
    case 'nextRound':
    case 'playAgain':
    case 'resetRules':
    case 'addBot':
      return { command: { type: raw.type } };
    default:
      return { error: NOT_UNDERSTOOD };
  }
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

/** Trim a name and check it: 1 to 20 characters, and not already taken (ignoring case). */
function cleanName(game: Game, raw: string, self: PlayerId | null): { name: string } | { error: string } {
  const name = raw.trim();
  const length = Array.from(name).length;
  if (length === 0) return { error: 'Enter a name.' };
  if (length > NAME_MAX) return { error: `Names can be up to ${NAME_MAX} characters.` };
  const lower = name.toLowerCase();
  if (game.players.some((player) => player.id !== self && player.name.toLowerCase() === lower)) {
    return { error: 'Someone here already has that name.' };
  }
  return { name };
}

function smallestTeam(teams: PlayerId[][]): PlayerId[] | undefined {
  let best: PlayerId[] | undefined;
  for (const team of teams) if (best === undefined || team.length < best.length) best = team;
  return best;
}

function largestTeam(teams: PlayerId[][]): PlayerId[] | undefined {
  let best: PlayerId[] | undefined;
  for (const team of teams) if (best === undefined || team.length > best.length) best = team;
  return best;
}

/** Deal ids into teams one at a time, so the teams come out even. */
function dealTeams(ids: PlayerId[], teamCount: number): PlayerId[][] {
  const teams: PlayerId[][] = [];
  for (let i = 0; i < teamCount; i++) teams.push([]);
  ids.forEach((id, i) => teams[i % teamCount]?.push(id));
  return teams;
}

/**
 * Keep the lobby's teams valid as people come and go. Outside Team Play there are no teams.
 * In Team Play: drop anyone who left, put anyone new on the smallest team, and if a team has
 * fallen under the minimum, move someone over from the largest.
 */
function syncTeams(game: Game): void {
  const { teams: teamCount, minTeamSize } = game.rules.team;
  if (modeForPlayerCount(game.players.length, game.rules) !== 'team' || teamCount < 1) {
    game.lobby.teams = [];
    return;
  }
  const ids = game.players.map((player) => player.id);
  const known = new Set(ids);
  const placed = new Set<PlayerId>();
  const teams: PlayerId[][] = [];
  for (let i = 0; i < teamCount; i++) {
    const kept: PlayerId[] = [];
    for (const id of game.lobby.teams[i] ?? []) {
      if (known.has(id) && !placed.has(id)) {
        placed.add(id);
        kept.push(id);
      }
    }
    teams.push(kept);
  }
  for (const id of ids) {
    if (!placed.has(id)) smallestTeam(teams)?.push(id);
  }
  for (let guard = 0; guard < ids.length; guard++) {
    const short = teams.find((team) => team.length < minTeamSize);
    const donor = largestTeam(teams);
    if (short === undefined || donor === undefined || donor.length <= minTeamSize) break;
    short.push(donor.pop() as PlayerId);
  }
  game.lobby.teams = teams;
}

/** Why a set of teams can't be used, or null if it is fine. */
function teamsProblem(game: Game, teams: PlayerId[][]): string | null {
  const { teams: teamCount, minTeamSize } = game.rules.team;
  if (teams.length !== teamCount) return `Team Play needs exactly ${teamCount} teams.`;
  const all = teams.flat();
  const ids = new Set(game.players.map((player) => player.id));
  const everyoneOnce = all.length === ids.size && new Set(all).size === all.length && all.every((id) => ids.has(id));
  if (!everyoneOnce) return 'Every player needs to be on exactly one team.';
  if (teams.some((team) => team.length < minTeamSize)) return `Each team needs ${minTeamSize} or more players.`;
  return null;
}

/** null when the host can start; otherwise a short reason fit to show. */
export function startBlockedBy(game: Game): string | null {
  if (game.status !== 'lobby') return ALREADY_STARTED;
  const count = game.players.length;
  const mode = modeForPlayerCount(count, game.rules);
  if (mode === null) return count < 2 ? 'You need at least 2 players to start.' : "This many players can't start a game.";
  const first = game.lobby.firstJudge;
  if (first === null || !game.players.some((player) => player.id === first)) return 'Pick who judges first.';
  if (mode === 'team') return teamsProblem(game, game.lobby.teams);
  return null;
}

function join(game: Game, by: PlayerId | null, command: Extract<Command, { type: 'join' }>, now: number): string | null {
  if (game.status !== 'lobby') return 'This game has already started, so nobody new can join.';
  if (game.players.some((player) => player.id === command.playerId || player.id === by)) {
    return "You're already in this game.";
  }
  if (game.players.length >= MAX_PLAYERS) return GAME_FULL;
  const cleaned = cleanName(game, command.name, null);
  if ('error' in cleaned) return cleaned.error;
  game.players.push({ id: command.playerId, name: cleaned.name, joinedAt: now });
  // The first person to join is the host.
  if (game.hostId === null) game.hostId = command.playerId;
  syncTeams(game);
  return null;
}

function rename(game: Game, by: PlayerId, raw: string): string | null {
  const cleaned = cleanName(game, raw, by);
  if ('error' in cleaned) return cleaned.error;
  const player = game.players.find((p) => p.id === by);
  if (player === undefined) return NOT_IN_GAME;
  // Counted from the move log, so nothing new is stored and a game from before the limit has
  // its earlier changes counted too.
  const renames = game.log.filter((entry) => entry.by === by && entry.command.type === 'rename').length;
  if (renames >= MAX_RENAMES) return NO_MORE_RENAMES;
  player.name = cleaned.name;
  // In Standard a seat carries its player's name. Teams keep "Team 1" to "Team 4".
  if (game.play !== null && game.play.mode === 'standard') {
    const seat = game.play.seats.find((s) => s.members.includes(by));
    if (seat !== undefined) seat.name = cleaned.name;
  }
  return null;
}

function removePlayer(game: Game, id: PlayerId): void {
  game.players = game.players.filter((player) => player.id !== id);
  // If the host leaves the lobby, the next player becomes host. A bot is never the host.
  if (game.hostId === id) game.hostId = game.players.find((player) => player.bot !== true)?.id ?? null;
  if (game.lobby.firstJudge === id) game.lobby.firstJudge = null;
  syncTeams(game);
}

function runLobby(game: Game, by: PlayerId, command: Command, ctx: CommandContext): string | null {
  const isHost = game.hostId === by;
  const started = game.status !== 'lobby';
  switch (command.type) {
    case 'leave':
      if (started) return "You can't leave once the game has started.";
      removePlayer(game, by);
      return null;
    case 'kick':
      if (!isHost) return HOST_ONLY;
      if (started) return "You can't remove a player once the game has started.";
      if (command.playerId === by) return "You can't remove yourself. You can leave the game instead.";
      if (!game.players.some((player) => player.id === command.playerId)) return "That player isn't in this game.";
      removePlayer(game, command.playerId);
      return null;
    case 'setOptions':
      if (!isHost) return HOST_ONLY;
      if (started) return ALREADY_STARTED;
      game.lobby.options = { ...game.lobby.options, ...command.options };
      return null;
    case 'setFirstJudge':
      if (!isHost) return HOST_ONLY;
      if (started) return ALREADY_STARTED;
      if (!game.players.some((player) => player.id === command.playerId)) return 'Pick someone who is in the game.';
      game.lobby.firstJudge = command.playerId;
      return null;
    case 'setTeams': {
      if (!isHost) return HOST_ONLY;
      if (started) return ALREADY_STARTED;
      if (modeForPlayerCount(game.players.length, game.rules) !== 'team') return teamsOnly(game);
      const problem = teamsProblem(game, command.teams);
      if (problem !== null) return problem;
      game.lobby.teams = command.teams.map((team) => team.slice());
      return null;
    }
    case 'shuffleTeams': {
      if (!isHost) return HOST_ONLY;
      if (started) return ALREADY_STARTED;
      if (modeForPlayerCount(game.players.length, game.rules) !== 'team') return teamsOnly(game);
      const ids = shuffle(
        game.players.map((player) => player.id),
        ctx.random,
      );
      game.lobby.teams = dealTeams(ids, game.rules.team.teams);
      return null;
    }
    case 'start': {
      if (!isHost) return HOST_ONLY;
      const blocked = startBlockedBy(game);
      if (blocked !== null) return blocked;
      const mode = modeForPlayerCount(game.players.length, game.rules);
      // A lobby stored before the table's timer has no number for it. From here on the game
      // carries the one it started with, like every other number (see `guessSecondsOf`).
      game.rules.guessSeconds = guessSecondsOf(game);
      if (mode === 'h2h') return startH2H(game, ctx.random);
      if (mode === 'standard' || mode === 'team') return startStandard(game, mode, ctx.random);
      return NOT_UNDERSTOOD;
    }
    case 'setRules': {
      if (!isHost) return HOST_ONLY;
      if (started) return RULES_IN_LOBBY;
      // House rules: only the numbers a host may change, and only if the game can still be played.
      // The timer's number is read the one way it is read everywhere, so a lobby stored before
      // the timer can still have its other numbers changed.
      const changed = changeRules({ ...game.rules, guessSeconds: guessSecondsOf(game) }, command.rules);
      if (!changed.ok) return changed.error;
      game.rules = changed.rules;
      return null;
    }
    case 'resetRules':
      if (!isHost) return HOST_ONLY;
      if (started) return RULES_IN_LOBBY;
      game.rules = clone(DEFAULT_RULES);
      return null;
    case 'addBot': {
      if (!isHost) return HOST_ONLY;
      if (started) return "You can't add a bot once the game has started.";
      if (game.players.length >= MAX_PLAYERS) return GAME_FULL;
      const problem = seatBot(game, ctx.now, ctx.random);
      if (problem === null) syncTeams(game);
      return problem;
    }
    default:
      return NOT_UNDERSTOOD;
  }
}

// ---------------------------------------------------------------------------
// Play
// ---------------------------------------------------------------------------

function runPlay(game: Game, by: PlayerId, command: Command, ctx: CommandContext): string | null {
  if (game.status === 'lobby' || game.play === null) return NOT_STARTED;
  if (game.status === 'finished') return GAME_OVER;
  const play = game.play;
  const { now, random } = ctx;

  if (play.mode === 'h2h') {
    switch (command.type) {
      case 'chooseLens':
        return h2hChooseLens(game, play, by, command.lens, random);
      case 'lock':
        return h2hLock(play, by, command.order);
      case 'setGuess':
        return h2hSetGuess(play, by, command.order);
      case 'submitGuess':
        return h2hSubmitGuess(play, by);
      case 'reveal':
        return h2hReveal(game, play, by);
      case 'nextRound':
        return h2hNextRound(game, play, by, random);
      case 'flip':
        return "There's no heart token in Head to Head. Every round is a Love It round.";
      case 'mulligan':
      case 'doubleDown':
        return H2H_NO_TOKENS;
      case 'pick':
        return "There's nothing to pick in Head to Head. The cards are dealt face up.";
      default:
        return NOT_UNDERSTOOD;
    }
  }

  switch (command.type) {
    case 'flip':
      return standardFlip(game, play, by, random);
    case 'chooseLens':
      return standardChooseLens(play, by, command.lens);
    case 'mulligan':
      return standardMulligan(game, play, by, random);
    case 'pick':
      return standardPick(play, by, command.cards, random);
    case 'lock':
      return standardLock(game, play, by, command.order, now);
    case 'doubleDown':
      return standardDoubleDown(game, play, by);
    case 'setGuess':
      return standardSetGuess(play, by, command.order, command.moved, now);
    case 'submitGuess':
      return standardSubmitGuess(play, by);
    case 'timeUp':
      // Anyone in the game: `run` has already checked that `by` is a player.
      return standardTimeUp(play, now);
    case 'reveal':
      return standardReveal(game, play, by, command.all);
    case 'nextRound':
      return standardNextRound(game, play, by, random);
    default:
      return NOT_UNDERSTOOD;
  }
}

function run(game: Game, by: PlayerId | null, command: Command, ctx: CommandContext): string | null {
  if (command.type === 'join') return join(game, by, command, ctx.now);

  if (by === null || !game.players.some((player) => player.id === by)) return NOT_IN_GAME;

  switch (command.type) {
    case 'rename':
      return rename(game, by, command.name);
    case 'leave':
    case 'kick':
    case 'setOptions':
    case 'setFirstJudge':
    case 'setTeams':
    case 'shuffleTeams':
    case 'start':
    case 'setRules':
    case 'resetRules':
    case 'addBot':
      return runLobby(game, by, command, ctx);
    case 'playAgain':
      if (game.hostId !== by) return HOST_ONLY;
      if (game.status !== 'finished') return 'You can play again once this game is over.';
      // Back to the lobby with the same players, options, teams, first Judge, and house rules.
      // The room remembers what it has been dealt, so the next game starts on cards nobody has seen.
      if (game.play !== null) game.seen = seenAfter(game.play);
      game.status = 'lobby';
      game.play = null;
      syncTeams(game);
      return null;
    default:
      return runPlay(game, by, command, ctx);
  }
}

/**
 * Apply one command. Never changes `game` and never throws for a bad command: a refusal comes
 * back as `{ ok: false, error }` with wording fit to show a player. Every accepted command bumps
 * `version` and is added to `log` with its time.
 */
export function applyCommand(game: Game, by: PlayerId | null, command: Command, ctx: CommandContext): CommandResult {
  try {
    const parsed = parseCommand(command);
    if ('error' in parsed) return { ok: false, error: parsed.error };
    const accepted = parsed.command;
    const actor = typeof by === 'string' && by !== '' ? by : null;

    const draft = cloneGame(game);
    const error = run(draft, actor, accepted, ctx);
    if (error !== null) return { ok: false, error };

    // Log the name a player ended up with, not the untrimmed text they typed.
    const logged: Command =
      accepted.type === 'join' || accepted.type === 'rename' ? { ...accepted, name: accepted.name.trim() } : accepted;
    draft.version = game.version + 1;
    draft.updatedAt = ctx.now;
    draft.log.push({ at: ctx.now, by: accepted.type === 'join' ? accepted.playerId : actor, command: logged });
    return { ok: true, game: draft };
  } catch {
    return { ok: false, error: WENT_WRONG };
  }
}
