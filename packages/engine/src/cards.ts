// Card data, typed. The text comes straight from cards.json (copied from the handoff) and is
// never edited here, apart from showing the Lens cards' leading "..." as a real ellipsis, as printed.

import data from './cards.json';
import type { CardId, LensId } from './types.js';

export interface CategoryInfo {
  /** e.g. "travel". Matches `CardInfo.category`. */
  id: string;
  /** The printed name, e.g. "Food & Drink". */
  name: string;
  /** The letter that starts the code of every card in it: "T" for Travel. No two share one, and none is the Lens deck's. */
  letter: string;
  /** Key into `ICON_PATHS`. */
  icon: string;
  /** Border and tab color. */
  color: string;
  /** Background tint. */
  tint: string;
  /** Text color. */
  deep: string;
}

export interface CardInfo {
  /** The printed id, e.g. "travel-001". */
  id: string;
  /** This card's place in `MAIN_DECK`: its CardId. */
  index: CardId;
  /** The printed number within its category. With the category's letter it makes `code`. */
  number: number;
  /**
   * The short code in the card's top corner: its category's letter and its number, with no
   * leading zeros ("T7", "M50"). No other card has it, Lens cards included. It is what the Judge
   * writes on the Judge's pad, so they needn't write out the whole card.
   */
  code: string;
  text: string;
  /** The small italic line some cards carry. Flavor, not a rule. */
  description: string | null;
  /** A `CategoryInfo.id`. */
  category: string;
}

export interface LensInfo {
  /** The printed id, e.g. "lens-001". */
  id: string;
  /** This card's place in `LENS_CARDS`: its LensId. */
  index: LensId;
  number: number;
  /** The short code in the card's top corner: `LENS_LETTER` and its number ("L12"). Unique like a main-deck card's. */
  code: string;
  /** Starts with "…", e.g. "…while being chased by a goose". Shown after `LENS_PREFIX`. */
  text: string;
}

export const CATEGORIES: CategoryInfo[] = data.mainDeck.categories.map((category) => ({
  id: category.id,
  name: category.name,
  letter: category.letter,
  icon: category.icon,
  color: category.color,
  tint: category.tint,
  deep: category.deep,
}));

/** The whole main deck, flat: categories in order, cards in order. Index = CardId. */
export const MAIN_DECK: CardInfo[] = data.mainDeck.categories.flatMap((category) =>
  category.cards.map((card) => ({
    id: card.id,
    index: 0,
    number: card.number,
    code: card.code,
    text: card.text,
    description: card.description ?? null,
    category: category.id,
  })),
);
MAIN_DECK.forEach((card, index) => {
  card.index = index;
});

/** Index = LensId. */
export const LENS_CARDS: LensInfo[] = data.lens.cards.map((card, index) => ({
  id: card.id,
  index,
  number: card.number,
  code: card.code,
  text: card.text.replace(/^\.\.\./, '…'),
}));

/** "Rank them for…", printed small above every Lens card's phrase. */
export const LENS_PREFIX: string = data.lens.prefix;
/** The letter that starts every Lens card's code: "L". */
export const LENS_LETTER: string = data.lens.letter;
export const LENS_COLOR: string = data.lensColor;
/** 24 x 24 stroke icon paths, keyed by `CategoryInfo.icon`, plus "lens". */
export const ICON_PATHS: Record<string, string> = { ...data.iconPaths.paths };
