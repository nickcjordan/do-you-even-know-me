// The one place the web app gets card data from.
//
// The data and its types live in @dykm/engine (which reads the handoff's cards.json). This
// module adds only lookups, so nothing else in the app imports card data directly.

import {
  CATEGORIES,
  ICON_PATHS,
  LENS_CARDS,
  LENS_COLOR,
  LENS_PREFIX,
  MAIN_DECK,
} from '@dykm/engine';
import type { CardId, CardInfo, CategoryInfo, LensId, LensInfo } from '@dykm/engine';

export { CATEGORIES, ICON_PATHS, LENS_CARDS, LENS_COLOR, LENS_PREFIX, MAIN_DECK };
export type { CardInfo, CategoryInfo, LensInfo };

const categoryById = new Map<string, CategoryInfo>(CATEGORIES.map((c) => [c.id, c]));

const UNKNOWN_CATEGORY: CategoryInfo = {
  id: 'unknown',
  name: 'Card',
  letter: '',
  icon: 'hot',
  color: '#1E1A1D',
  tint: '#E6E3E0',
  deep: '#1E1A1D',
};

/** A main-deck card by its CardId. An id outside the deck gives a blank card instead of a crash. */
export function cardInfo(id: CardId): CardInfo {
  return (
    MAIN_DECK[id] ?? {
      id: `unknown-${id}`,
      index: id,
      number: 0,
      // No code: there is nothing for the Judge to write down.
      code: '',
      text: '',
      description: null,
      category: UNKNOWN_CATEGORY.id,
    }
  );
}

export function categoryInfo(id: string): CategoryInfo {
  return categoryById.get(id) ?? UNKNOWN_CATEGORY;
}

export function categoryOfCard(id: CardId): CategoryInfo {
  return categoryInfo(cardInfo(id).category);
}

/**
 * Every Lens starts with "…" hard against its first word. A line may break after an ellipsis,
 * which would strand it at the end of a line, so a word joiner (U+2060, invisible) goes
 * between the two. The words themselves are untouched.
 */
const lensById: LensInfo[] = LENS_CARDS.map((lens) => ({ ...lens, text: lens.text.replace(/^…(?=\S)/, '…\u2060') }));

/** A Lens card by its LensId. */
export function lensInfo(id: LensId): LensInfo {
  return lensById[id] ?? { id: `unknown-${id}`, index: id, number: 0, code: '', text: '…' };
}

export function iconPath(name: string): string {
  return ICON_PATHS[name] ?? '';
}
