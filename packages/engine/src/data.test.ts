import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  DEFAULT_RULES,
  ICON_PATHS,
  LENS_CARDS,
  LENS_COLOR,
  LENS_LETTER,
  LENS_PREFIX,
  MAIN_DECK,
  createGame,
  modeForPlayerCount,
} from './index.js';
import { bandIndexFor } from './rules.js';

describe('DEFAULT_RULES', () => {
  it('carries every number from the handoff tables', () => {
    expect(DEFAULT_RULES.handSize).toBe(6);
    expect(DEFAULT_RULES.standard).toEqual({
      3: { cardsEach: 2, turnsEach: 3 },
      4: { cardsEach: 2, turnsEach: 2 },
      5: { cardsEach: 1, turnsEach: 2 },
      6: { cardsEach: 1, turnsEach: 1 },
      7: { cardsEach: 1, turnsEach: 1 },
    });
    expect(DEFAULT_RULES.team).toEqual({ teams: 4, minPlayers: 8, minTeamSize: 2, cardsEach: 2, turnsEach: 2 });
    expect(DEFAULT_RULES.tableBonus).toBe(1);
    expect(DEFAULT_RULES.doubleDownMultiplier).toBe(2);
    expect(DEFAULT_RULES.mulliganDraw).toBe(6);
    expect(DEFAULT_RULES.lensChoices).toBe(2);
    expect(DEFAULT_RULES.h2h).toEqual({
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
    });
  });

  it('gives the rows and round totals in the handoff table', () => {
    const expected: Record<number, { row: number; rounds: number }> = {
      3: { row: 4, rounds: 9 },
      4: { row: 6, rounds: 8 },
      5: { row: 4, rounds: 10 },
      6: { row: 5, rounds: 6 },
      7: { row: 6, rounds: 7 },
    };
    for (const [players, want] of Object.entries(expected)) {
      const n = Number(players);
      const count = DEFAULT_RULES.standard[n];
      expect(count).toBeDefined();
      expect((n - 1) * (count?.cardsEach ?? 0)).toBe(want.row);
      expect(n * (count?.turnsEach ?? 0)).toBe(want.rounds);
    }
    const team = DEFAULT_RULES.team;
    expect((team.teams - 1) * team.cardsEach).toBe(6);
    expect(team.teams * team.turnsEach).toBe(8);
  });

  it('cannot be changed by accident, and each game gets its own copy', () => {
    expect(Object.isFrozen(DEFAULT_RULES)).toBe(true);
    expect(Object.isFrozen(DEFAULT_RULES.h2h.bands)).toBe(true);
    const game = createGame('ABCD', 5);
    expect(game.rules).toEqual(DEFAULT_RULES);
    expect(game.rules).not.toBe(DEFAULT_RULES);
    game.rules.handSize = 7;
    expect(DEFAULT_RULES.handSize).toBe(6);
  });
});

describe('modeForPlayerCount', () => {
  it('is Head to Head at 2, Standard at 3 to 7, and Team Play at 8 or more', () => {
    expect(modeForPlayerCount(0, DEFAULT_RULES)).toBeNull();
    expect(modeForPlayerCount(1, DEFAULT_RULES)).toBeNull();
    expect(modeForPlayerCount(2, DEFAULT_RULES)).toBe('h2h');
    for (const n of [3, 4, 5, 6, 7]) expect(modeForPlayerCount(n, DEFAULT_RULES)).toBe('standard');
    for (const n of [8, 9, 12, 40]) expect(modeForPlayerCount(n, DEFAULT_RULES)).toBe('team');
  });
});

describe('verdict bands', () => {
  it('change exactly at the edges in the rulebook', () => {
    const name = (total: number) => DEFAULT_RULES.h2h.bands[bandIndexFor(total, DEFAULT_RULES)]?.name;
    expect(name(0)).toBe('Do You Even Know Me?');
    expect(name(10)).toBe('Do You Even Know Me?');
    expect(name(11)).toBe('Roommates');
    expect(name(15)).toBe('Roommates');
    expect(name(16)).toBe('Best Friends');
    expect(name(20)).toBe('Best Friends');
    expect(name(21)).toBe('Old Married Couple');
    expect(name(27)).toBe('Old Married Couple');
    expect(name(28)).toBe('Basically the Same Person');
    expect(name(48)).toBe('Basically the Same Person');
  });
});

describe('card data', () => {
  it('has the 8 categories, in order, with their printed names and counts', () => {
    expect(CATEGORIES.map((c) => c.name)).toEqual([
      'Travel',
      'Food & Drink',
      'Screens & Media',
      'Small Pleasures',
      'Social Life',
      'Adulting',
      'Pop Culture',
      'Hot Takes',
    ]);
    const counts = CATEGORIES.map((c) => MAIN_DECK.filter((card) => card.category === c.id).length);
    expect(counts).toEqual([50, 50, 50, 30, 30, 30, 30, 30]);
    for (const category of CATEGORIES) {
      expect(category.color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(category.tint).toMatch(/^#[0-9A-F]{6}$/i);
      expect(category.deep).toMatch(/^#[0-9A-F]{6}$/i);
      expect(ICON_PATHS[category.icon]).toBeTruthy();
    }
    expect(CATEGORIES[0]).toEqual({
      id: 'travel',
      name: 'Travel',
      letter: 'T',
      icon: 'travel',
      color: '#0B6E72',
      tint: '#D9EEEE',
      deep: '#083F42',
    });
  });

  it('has 300 main-deck cards, flat, where the index is the CardId', () => {
    expect(MAIN_DECK).toHaveLength(300);
    MAIN_DECK.forEach((card, index) => {
      expect(card.index).toBe(index);
      expect(card.text.length).toBeGreaterThan(0);
      expect(CATEGORIES.some((c) => c.id === card.category)).toBe(true);
    });
    expect(new Set(MAIN_DECK.map((card) => card.id)).size).toBe(300);
    expect(MAIN_DECK.filter((card) => card.description !== null)).toHaveLength(118);
    expect(MAIN_DECK[0]).toEqual({
      id: 'travel-001',
      index: 0,
      number: 1,
      code: 'T1',
      text: 'The window seat',
      description: null,
      category: 'travel',
    });
    expect(MAIN_DECK[50]?.id).toBe('food-001');
    expect(MAIN_DECK[50]?.description).toBe('Breakfast, but late and with a wait list.');
    expect(MAIN_DECK[299]?.id).toBe('hot-030');
  });

  it('has 96 Lens cards that start with a real ellipsis, as printed', () => {
    expect(LENS_CARDS).toHaveLength(96);
    LENS_CARDS.forEach((lens, index) => {
      expect(lens.index).toBe(index);
      expect(lens.number).toBe(index + 1);
      expect(lens.text.startsWith('…')).toBe(true);
      expect(lens.text.includes('...')).toBe(false);
      expect(lens.text.length).toBeGreaterThan(1);
    });
    expect(LENS_CARDS[0]).toEqual({ id: 'lens-001', index: 0, number: 1, code: 'L1', text: '…on your birthday' });
    expect(LENS_PREFIX).toBe('Rank them for…');
    expect(LENS_COLOR).toBe('#F2B33D');
    expect(ICON_PATHS.lens).toBeTruthy();
  });

  // The Judge writes these on the Judge's pad, so one code has to mean one card.
  it('gives every card a short code no other card has: its letter and its number', () => {
    const codes = [...MAIN_DECK, ...LENS_CARDS].map((card) => card.code);
    expect(codes).toHaveLength(396);
    expect(new Set(codes).size).toBe(396);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z][1-9][0-9]?$/);
      expect(code.length).toBeLessThanOrEqual(3);
    }

    // A letter each, and none of them the Lens deck's.
    const letters = [...CATEGORIES.map((category) => category.letter), LENS_LETTER];
    expect(letters).toEqual(['T', 'F', 'M', 'P', 'S', 'A', 'C', 'H', 'L']);
    expect(new Set(letters).size).toBe(letters.length);

    // Letter and number, with no leading zeros.
    for (const card of MAIN_DECK) {
      const category = CATEGORIES.find((c) => c.id === card.category);
      expect(card.code).toBe(`${category?.letter}${card.number}`);
    }
    for (const lens of LENS_CARDS) expect(lens.code).toBe(`${LENS_LETTER}${lens.number}`);

    expect(MAIN_DECK[6]?.code).toBe('T7');
    expect(MAIN_DECK[61]?.code).toBe('F12');
    expect(MAIN_DECK[149]?.code).toBe('M50');
    expect(LENS_CARDS[11]?.code).toBe('L12');
  });
});
