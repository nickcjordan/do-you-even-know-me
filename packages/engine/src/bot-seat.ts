// Seating a bot in the lobby. A bot is a player with `bot: true` and no phone: the host adds
// one to fill a seat, and `kick` takes it out again. What a bot does once the game is on is in
// bots.ts.

import type { Game, PlayerId } from './types.js';
import type { Random } from './util.js';

/**
 * The names bots take, in the order they are handed out. Each reads as a bot wherever a name
 * is shown on its own. A game can hold as many bots as there are names.
 */
export const BOT_NAMES: readonly string[] = [
  'Beep',
  'Boop',
  'Clank',
  'Whirr',
  'Gizmo',
  'Sprocket',
  'Widget',
  'Gadget',
  'Bolt',
  'Cog',
  'Bleep',
  'Zap',
];

export const NO_MORE_BOTS = "That's every bot there is.";

/** True when this player id belongs to a bot. */
export function isBotPlayer(game: Game, id: PlayerId | null): boolean {
  return id !== null && game.players.some((player) => player.id === id && player.bot === true);
}

/** An id no player has. The dice give each bot its own, and with it its own taste. */
function newBotId(game: Game, random: Random): PlayerId {
  const roll = Math.min(0xffffffff, Math.max(0, Math.floor(random() * 0x100000000)));
  const base = `bot-${roll.toString(16).padStart(8, '0')}`;
  const taken = new Set(game.players.map((player) => player.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Add a bot to a draft of the lobby, under the first name on the list nobody here has. The
 * caller has checked that the host asked and that the game hasn't started. A bot is never the
 * host. Returns why not, or null.
 */
export function seatBot(game: Game, now: number, random: Random): string | null {
  const taken = new Set(game.players.map((player) => player.name.toLowerCase()));
  const name = BOT_NAMES.find((candidate) => !taken.has(candidate.toLowerCase()));
  if (name === undefined) return NO_MORE_BOTS;
  game.players.push({ id: newBotId(game, random), name, joinedAt: now, bot: true });
  return null;
}
