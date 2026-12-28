// House rules: the numbers a host may change in the lobby, and the checks that keep a changed
// set playable. The printed numbers are DEFAULT_RULES, and nothing here changes them: a game
// holds its own copy, and `setRules` changes only that copy.
//
// Everything here is pure. The engine uses it to accept or refuse `setRules`, the server uses
// `readRulesPatch` to check what a device sent, and the web app uses `changeRules` to know
// which way a number can still go.
//
// Left out on purpose, because changing them changes what a mode is rather than tuning it:
// how many teams there are and how big, which player counts are Standard, the cards and
// points of a Head to Head round, the Together verdict bands, and the Versus extra rounds.

import { LENS_CARDS, MAIN_DECK } from './cards.js';
import type { Rules, RulesPatch, StandardCount } from './types.js';
import { clone, isRecord } from './util.js';

export interface RuleLimit {
  min: number;
  max: number;
  /** The number moves this many at a time. */
  step: number;
}

/** What each house-rule number may be. `cardsEach` and `turnsEach` hold for Standard and Team Play alike. */
export const RULE_LIMITS = {
  handSize: { min: 3, max: 10, step: 1 },
  cardsEach: { min: 1, max: 3, step: 1 },
  turnsEach: { min: 1, max: 5, step: 1 },
  tableBonus: { min: 1, max: 5, step: 1 },
  doubleDownMultiplier: { min: 2, max: 4, step: 1 },
  mulliganDraw: { min: 3, max: 10, step: 1 },
  lensChoices: { min: 1, max: 4, step: 1 },
  /** Seconds for the table's guess, half a minute at a time. 0 turns the timer off. */
  guessSeconds: { min: 0, max: 180, step: 30 },
  /** Even, so both players judge, and guess, the same number of times. */
  h2hRounds: { min: 2, max: 20, step: 2 },
} as const satisfies Record<string, RuleLimit>;

/** The most cards a row may hold. The printed rows hold 4 to 6. */
export const ROW_MAX = 12;

/** More player counts than a patch could ever name. */
const MAX_COUNTS = 20;

// ---------------------------------------------------------------------------
// Reading a patch: shape only. Whether the numbers are allowed is `changeRules`'s call.
// ---------------------------------------------------------------------------

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readCount(raw: unknown): Partial<StandardCount> | null {
  if (!isRecord(raw)) return null;
  const out: Partial<StandardCount> = {};
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    if (value === undefined) continue;
    if ((key !== 'cardsEach' && key !== 'turnsEach') || !isNumber(value)) return null;
    out[key] = value;
  }
  return out;
}

/**
 * A clean copy of a house-rules patch, or null when it isn't one. Strict: a patch that names
 * anything other than the numbers a host may change is refused whole, so nobody is left
 * thinking a number changed when it was quietly dropped.
 */
export function readRulesPatch(raw: unknown): RulesPatch | null {
  if (!isRecord(raw)) return null;
  const patch: RulesPatch = {};
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    if (value === undefined) continue;
    switch (key) {
      case 'handSize':
      case 'tableBonus':
      case 'doubleDownMultiplier':
      case 'mulliganDraw':
      case 'lensChoices':
      case 'guessSeconds':
        if (!isNumber(value)) return null;
        patch[key] = value;
        break;
      case 'standard': {
        if (!isRecord(value)) return null;
        const counts = Object.keys(value);
        if (counts.length > MAX_COUNTS) return null;
        const standard: Record<number, Partial<StandardCount>> = {};
        for (const count of counts) {
          // A player count, as JSON writes an object's key: "3", "4", ...
          if (!/^[1-9][0-9]?$/.test(count)) return null;
          const entry = readCount(value[count]);
          if (entry === null) return null;
          standard[Number(count)] = entry;
        }
        patch.standard = standard;
        break;
      }
      case 'team': {
        const entry = readCount(value);
        if (entry === null) return null;
        patch.team = entry;
        break;
      }
      case 'h2h': {
        if (!isRecord(value)) return null;
        const h2h: { rounds?: number } = {};
        for (const inner of Object.keys(value)) {
          const rounds = value[inner];
          if (rounds === undefined) continue;
          if (inner !== 'rounds' || !isNumber(rounds)) return null;
          h2h.rounds = rounds;
        }
        patch.h2h = h2h;
        break;
      }
      default:
        return null;
    }
  }
  return patch;
}

// ---------------------------------------------------------------------------
// Whether a set of rules can be played
// ---------------------------------------------------------------------------

function cards(n: number): string {
  return n === 1 ? '1 card' : `${n} cards`;
}

function outOfRange(value: number, limit: RuleLimit): boolean {
  return !Number.isInteger(value) || value < limit.min || value > limit.max;
}

function wholeNumber(what: string, limit: RuleLimit): string {
  return `${what} has to be a whole number from ${limit.min} to ${limit.max}.`;
}

/** One way of seating a game: a Standard player count, or Team Play's teams. */
interface Seating {
  /** How a message names it: "With 4 players" or "In Team Play". */
  where: string;
  /** Who plays cards: "everyone" or "each team". */
  who: string;
  seats: number;
  cardsEach: number;
  turnsEach: number;
  cardsLabel: string;
  turnsLabel: string;
}

function seatings(rules: Rules): Seating[] {
  const out: Seating[] = Object.keys(rules.standard)
    .map(Number)
    .sort((a, b) => a - b)
    .map((count) => {
      const entry = rules.standard[count] as StandardCount;
      return {
        where: `With ${count} players`,
        who: 'everyone',
        seats: count,
        cardsEach: entry.cardsEach,
        turnsEach: entry.turnsEach,
        cardsLabel: `Cards each with ${count} players`,
        turnsLabel: `Turns as Judge with ${count} players`,
      };
    });
  out.push({
    where: 'In Team Play',
    who: 'each team',
    seats: rules.team.teams,
    cardsEach: rules.team.cardsEach,
    turnsEach: rules.team.turnsEach,
    cardsLabel: 'Cards each in Team Play',
    turnsLabel: 'Turns as Judge in Team Play',
  });
  return out;
}

/**
 * Why a set of rules can't be played, in wording fit to show the host, or null when it can.
 * It looks at every player count, not only the one in the lobby right now, because people
 * can still join or leave before the game starts.
 */
export function rulesProblem(rules: Rules): string | null {
  const L = RULE_LIMITS;

  // Each number on its own.
  if (outOfRange(rules.handSize, L.handSize)) return wholeNumber('The hand size', L.handSize);
  if (outOfRange(rules.tableBonus, L.tableBonus)) return wholeNumber('The table bonus', L.tableBonus);
  if (outOfRange(rules.doubleDownMultiplier, L.doubleDownMultiplier)) {
    return wholeNumber('The Double Down multiplier', L.doubleDownMultiplier);
  }
  if (outOfRange(rules.mulliganDraw, L.mulliganDraw)) return wholeNumber('The Mulligan draw', L.mulliganDraw);
  if (outOfRange(rules.lensChoices, L.lensChoices)) return wholeNumber('The number of Lens choices', L.lensChoices);
  if (outOfRange(rules.guessSeconds, L.guessSeconds) || rules.guessSeconds % L.guessSeconds.step !== 0) {
    return `The table’s guess timer has to be a whole number of seconds from ${L.guessSeconds.min} to ${L.guessSeconds.max}, in steps of ${L.guessSeconds.step}. ${L.guessSeconds.min} turns it off.`;
  }
  const rounds = rules.h2h.rounds;
  if (outOfRange(rounds, L.h2hRounds) || rounds % L.h2hRounds.step !== 0) {
    return `Head to Head needs an even number of rounds, from ${L.h2hRounds.min} to ${L.h2hRounds.max}.`;
  }
  const all = seatings(rules);
  for (const s of all) {
    if (outOfRange(s.cardsEach, L.cardsEach)) return wholeNumber(s.cardsLabel, L.cardsEach);
    if (outOfRange(s.turnsEach, L.turnsEach)) return wholeNumber(s.turnsLabel, L.turnsEach);
  }

  // The numbers together. A row is what every seat but the Judge's plays.
  for (const s of all) {
    const row = (s.seats - 1) * s.cardsEach;
    if (row < 2) return `${s.where}, that makes a row of ${cards(row)}. A row needs at least 2.`;
    if (row > ROW_MAX) {
      return `${s.where}, ${cards(s.cardsEach)} each makes a row of ${row}. A row can hold ${ROW_MAX} at most.`;
    }
    // A hand, dealt or drawn with a Mulligan, has to leave a choice.
    if (rules.handSize <= s.cardsEach) {
      return `${s.where}, ${s.who} plays ${cards(s.cardsEach)}, so a hand needs at least ${s.cardsEach + 1} cards.`;
    }
    if (rules.mulliganDraw <= s.cardsEach) {
      return `${s.where}, ${s.who} plays ${cards(s.cardsEach)}, so a Mulligan needs to draw at least ${s.cardsEach + 1}.`;
    }
  }

  // Enough cards for a whole game without going through a deck twice. From the main deck: the
  // hands dealt, what is played and drawn back every round, and a Mulligan for every seat (one
  // costs a hand's worth or its own draw, whichever is more). From the Lens deck: the choices
  // drawn every round, with one more round for a tiebreak. If a deck does run out, the engine
  // shuffles its discards back in; these checks mean it shouldn't have to.
  for (const s of all) {
    const turns = s.seats * s.turnsEach;
    const main =
      s.seats * rules.handSize +
      turns * (s.seats - 1) * s.cardsEach +
      s.seats * Math.max(rules.mulliganDraw, rules.handSize);
    if (main > MAIN_DECK.length) {
      return `${s.where}, that game could need ${main} cards, and the deck has ${MAIN_DECK.length}. Try fewer turns as Judge, or fewer cards each.`;
    }
    const lens = (turns + 1) * rules.lensChoices;
    if (lens > LENS_CARDS.length) {
      return `${s.where}, that game could need ${lens} Lens cards, and there are ${LENS_CARDS.length}. Try fewer turns as Judge, or fewer Lens choices.`;
    }
  }
  // Head to Head deals its cards fresh every round, and a tied Versus game adds rounds.
  const most = rounds + 2 * rules.h2h.maxExtraPairs;
  if (most * rules.h2h.cards > MAIN_DECK.length) {
    return `Head to Head with ${rounds} rounds could need ${most * rules.h2h.cards} cards, and the deck has ${MAIN_DECK.length}. Try fewer rounds.`;
  }
  if (most * rules.lensChoices > LENS_CARDS.length) {
    return `Head to Head with ${rounds} rounds could need ${most * rules.lensChoices} Lens cards, and there are ${LENS_CARDS.length}. Try fewer rounds, or fewer Lens choices.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Changing a game's rules
// ---------------------------------------------------------------------------

export type RulesChange = { ok: true; rules: Rules } | { ok: false; error: string };

/**
 * `rules` with a patch laid over it, if what comes out can be played. Never changes `rules`.
 * A patch that changes nothing is fine: it gives back an equal copy.
 */
export function changeRules(rules: Rules, patch: RulesPatch): RulesChange {
  const next = clone(rules);
  if (patch.handSize !== undefined) next.handSize = patch.handSize;
  if (patch.tableBonus !== undefined) next.tableBonus = patch.tableBonus;
  if (patch.doubleDownMultiplier !== undefined) next.doubleDownMultiplier = patch.doubleDownMultiplier;
  if (patch.mulliganDraw !== undefined) next.mulliganDraw = patch.mulliganDraw;
  if (patch.lensChoices !== undefined) next.lensChoices = patch.lensChoices;
  if (patch.guessSeconds !== undefined) next.guessSeconds = patch.guessSeconds;

  for (const key of Object.keys(patch.standard ?? {})) {
    const count = Number(key);
    const entry = patch.standard?.[count];
    const target = next.standard[count];
    if (entry === undefined) continue;
    if (target === undefined) {
      // Which player counts are Standard isn't a house rule.
      const counts = Object.keys(next.standard).map(Number);
      return { ok: false, error: `Standard is for ${Math.min(...counts)} to ${Math.max(...counts)} players.` };
    }
    if (entry.cardsEach !== undefined) target.cardsEach = entry.cardsEach;
    if (entry.turnsEach !== undefined) target.turnsEach = entry.turnsEach;
  }
  if (patch.team?.cardsEach !== undefined) next.team.cardsEach = patch.team.cardsEach;
  if (patch.team?.turnsEach !== undefined) next.team.turnsEach = patch.team.turnsEach;
  if (patch.h2h?.rounds !== undefined) next.h2h.rounds = patch.h2h.rounds;

  const error = rulesProblem(next);
  return error === null ? { ok: true, rules: next } : { ok: false, error };
}
