// Every number in the game, from the handoff's tables. A game stores its own copy when it is
// created, so changing a default here never changes a game already in play.
// Don't change a rule here without asking Nick.

import type { Game, Mode, Rules } from './types.js';

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export const DEFAULT_RULES: Rules = deepFreeze<Rules>({
  handSize: 6,
  standard: {
    3: { cardsEach: 2, turnsEach: 3 },
    4: { cardsEach: 2, turnsEach: 2 },
    5: { cardsEach: 1, turnsEach: 2 },
    6: { cardsEach: 1, turnsEach: 1 },
    7: { cardsEach: 1, turnsEach: 1 },
  },
  team: { teams: 4, minPlayers: 8, minTeamSize: 2, cardsEach: 2, turnsEach: 2 },
  tableBonus: 1,
  doubleDownMultiplier: 2,
  mulliganDraw: 6,
  lensChoices: 2,
  // "Start the one-minute timer."
  guessSeconds: 60,
  h2h: {
    rounds: 8,
    cards: 5,
    pointsPerRight: 1,
    perfectFirstGuess: 6,
    bands: [
      { max: 10, name: 'Do You Even Know Me?' },
      { max: 15, name: 'Roommates' },
      { max: 20, name: 'Best Friends' },
      { max: 27, name: 'Old Married Couple' },
      { max: null, name: 'Basically the Same Person' },
    ],
    maxExtraPairs: 3,
  },
});

/**
 * How long the table has for its guess in this game, in seconds. 0 is no timer.
 *
 * This is the one place that reads the number off a stored game, because a game stored before
 * the timer (2026-12-28) has none:
 * - In the lobby, a missing number is the printed one. The game hasn't started, so it starts
 *   on today's rules, and `start` writes the number into the game's rules.
 * - Once a game is under way (or over), a missing number is 0: a game that was in progress
 *   when the timer shipped plays on as it began, with no timer.
 */
export function guessSecondsOf(game: Pick<Game, 'status' | 'rules'>): number {
  const stored: unknown = game.rules.guessSeconds;
  if (typeof stored === 'number') return stored;
  return game.status === 'lobby' ? DEFAULT_RULES.guessSeconds : 0;
}

/** The mode a player count gives: 2 is Head to Head, 3 to 7 is Standard, 8 or more is Team Play. */
export function modeForPlayerCount(n: number, rules: Rules): Mode | null {
  if (!Number.isInteger(n)) return null;
  if (n === 2) return 'h2h';
  if (rules.standard[n] !== undefined) return 'standard';
  if (n >= rules.team.minPlayers) return 'team';
  return null;
}

/** Which Together verdict band a combined score lands in. */
export function bandIndexFor(total: number, rules: Rules): number {
  const bands = rules.h2h.bands;
  for (let i = 0; i < bands.length; i++) {
    const max = bands[i]?.max;
    if (max !== null && max !== undefined && total <= max) return i;
  }
  return Math.max(0, bands.length - 1);
}
