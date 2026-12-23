// Bots have no phone, so the server moves for them. After a person's command is accepted, every
// bot the game is now waiting on makes its move, one after another, until the game is waiting
// on a person again. All of it happens on the game in hand, before it is saved: one save and one
// update per phone, however many moves the bots made.

import type { Game } from '@dykm/engine';
import type { Deps } from './handler.js';

/**
 * The most bot moves that can follow one command. A round's worth is a handful (a Judge's flip,
 * Lens and lock, a pick per seat, the table's guess), so reaching this means a bot is going in
 * circles, and it is stopped.
 */
export const MAX_BOT_MOVES = 100;

export interface BotRun {
  /** The game after the bots' moves. The game passed in, if they made none. */
  game: Game;
  moves: number;
}

export function playBots(deps: Pick<Deps, 'engine' | 'now' | 'random'>, game: Game): BotRun {
  const next = deps.engine.nextBotMove;
  let current = game;
  let moves = 0;
  if (!next) return { game: current, moves };

  // The handler's own dice, for the brain and for the engine alike.
  const random = (): number => deps.random();
  while (moves < MAX_BOT_MOVES) {
    const move = next(current, random);
    if (move === null) return { game: current, moves };
    const result = deps.engine.applyCommand(current, move.by, move.command, { now: deps.now(), random });
    if (!result.ok) {
      // A bot only ever asks for a legal move, so this is a bug. Keep what the bots did so far.
      console.error(`[dykm] bot ${move.by} in ${game.code} was refused ${move.command.type}: ${result.error}`);
      return { game: current, moves };
    }
    current = result.game;
    moves++;
  }
  console.error(`[dykm] the bots in ${game.code} were stopped after ${MAX_BOT_MOVES} moves in a row`);
  return { game: current, moves };
}
