// Small pure helpers shared by the engine. No I/O, no clock, no Math.random.

import type { Game } from './types.js';

export type Random = () => number;

/** A new array in random order (Fisher-Yates). The input is left alone. */
export function shuffle<T>(items: readonly T[], random: Random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(random() * (i + 1))));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

export function range(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i);
  return out;
}

/** Deep copy of plain data (objects, arrays, strings, numbers, booleans, null). */
export function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as unknown as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = clone((value as Record<string, unknown>)[key]);
    return out as T;
  }
  return value;
}

/** A copy of a game that is safe to change. Log entries are never changed, so they are shared. */
export function cloneGame(game: Game): Game {
  return {
    code: game.code,
    version: game.version,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    status: game.status,
    hostId: game.hostId,
    players: clone(game.players),
    lobby: clone(game.lobby),
    rules: clone(game.rules),
    play: clone(game.play),
    log: game.log.slice(),
    // Only there between two games in one room. Left off otherwise, as it always was.
    ...(game.seen === undefined ? {} : { seen: clone(game.seen) }),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isIntegerList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number' && Number.isInteger(item));
}

/** True when `order` holds exactly the cards in `of`, each once. */
export function isPermutation(order: readonly number[], of: readonly number[]): boolean {
  if (order.length !== of.length) return false;
  const want = new Set(of);
  const seen = new Set<number>();
  for (const item of order) {
    if (!want.has(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return seen.size === want.size;
}

/** How many cards sit in the same spot in two orders. */
export function rightSpots(a: readonly number[], b: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) count++;
  return count;
}

interface Pile {
  deck: number[];
  discard: number[];
}

/** Draw the top card. If the deck has run out, its discard pile is shuffled back in first. */
function drawFrom(pile: Pile, random: Random): number | undefined {
  if (pile.deck.length === 0 && pile.discard.length > 0) {
    pile.deck = shuffle(pile.discard, random);
    pile.discard = [];
  }
  return pile.deck.pop();
}

export interface Decks {
  deck: number[];
  discard: number[];
  lensDeck: number[];
  lensDiscard: number[];
}

/** Draw up to `count` main-deck cards. */
export function drawCards(decks: Decks, count: number, random: Random): number[] {
  const pile: Pile = { deck: decks.deck, discard: decks.discard };
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const card = drawFrom(pile, random);
    if (card === undefined) break;
    out.push(card);
  }
  decks.deck = pile.deck;
  decks.discard = pile.discard;
  return out;
}

/** Draw up to `count` Lens cards. */
export function drawLens(decks: Decks, count: number, random: Random): number[] {
  const pile: Pile = { deck: decks.lensDeck, discard: decks.lensDiscard };
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const lens = drawFrom(pile, random);
    if (lens === undefined) break;
    out.push(lens);
  }
  decks.lensDeck = pile.deck;
  decks.lensDiscard = pile.discard;
  return out;
}
