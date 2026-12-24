// What a room has already been dealt. "Play again" goes back to the lobby, and the next game
// builds its decks afresh. Shuffling every card back in each time let a card from the last game
// turn up again at once, so a game remembers which cards and Lens cards have left its draw piles
// and keeps them out until the ones nobody has seen run out.
//
// It works the way a table does with a real deck: keep drawing from the same pile from game to
// game, and only when it runs out shuffle the discards back in. Nothing about a deal, a hand or
// a score changes, only which cards are on top.

import { LENS_CARDS, MAIN_DECK } from './cards.js';
import type { PlayState, Seen } from './types.js';
import { range, shuffle, type Decks, type Random } from './util.js';

/**
 * One pile for a new game: the cards nobody has seen, shuffled, with the seen ones as its
 * discard pile. Drawing already shuffles a discard pile back in when its deck runs out, so a
 * deck that runs low, even partway through the opening deal, goes on to the seen cards.
 *
 * With nothing seen this is one shuffle of the whole deck, exactly as a room's first game has
 * always been dealt. When every card has been seen there is nothing left to keep back, so it
 * is the whole deck again.
 */
function freshPile(size: number, seen: readonly number[], random: Random): { deck: number[]; discard: number[] } {
  const all = range(size);
  const gone = new Set(seen);
  const unseen = all.filter((id) => !gone.has(id));
  if (unseen.length === 0 || unseen.length === size) return { deck: shuffle(all, random), discard: [] };
  // Read from `all`, so an id that isn't a card, or one listed twice, can't get into a pile.
  return { deck: shuffle(unseen, random), discard: all.filter((id) => gone.has(id)) };
}

/** The decks for a new game: the main deck first, then the Lens deck, as it has always been. */
export function freshDecks(seen: Seen | undefined, random: Random): Decks {
  const main = freshPile(MAIN_DECK.length, seen?.cards ?? [], random);
  const lens = freshPile(LENS_CARDS.length, seen?.lens ?? [], random);
  return { deck: main.deck, discard: main.discard, lensDeck: lens.deck, lensDiscard: lens.discard };
}

/**
 * What a room has seen once a game is over: every card that is no longer in the draw pile,
 * whether it sits in a hand, in a row or in the discards. The same for the Lens cards.
 *
 * If the deck ran out during the game and took its discards back, the draw pile is the cards
 * seen longest ago, and those are the ones the next game deals first.
 */
export function seenAfter(play: PlayState): Seen {
  const left = new Set(play.deck);
  const lensLeft = new Set(play.lensDeck);
  return {
    cards: range(MAIN_DECK.length).filter((id) => !left.has(id)),
    lens: range(LENS_CARDS.length).filter((id) => !lensLeft.has(id)),
  };
}
