import { describe, expect, it } from 'vitest';
import { LENS_CARDS, MAIN_DECK, applyCommand, createGame, viewFor } from './index.js';
import type { CardId, Game, LensId, PlayState } from './index.js';
import { Table, playOut, seeded } from './test-helpers.js';
import { range } from './util.js';

const nobody = new Set<string>();

/** The cards and Lens cards that are out on the table right now: in a hand, or in the round. */
function onTheTable(play: PlayState): { cards: CardId[]; lens: LensId[] } {
  if (play.mode === 'h2h') return { cards: play.round.cards.slice(), lens: play.round.lensOptions.slice() };
  const picked = Object.values(play.round.picks).flat();
  return { cards: [...play.seats.flatMap((seat) => seat.hand), ...picked], lens: play.round.lensOptions.slice() };
}

/** Every card and Lens card is in exactly one place: a draw pile, a discard pile, or on the table. */
function expectNothingLost(game: Game): void {
  const play = game.play as PlayState;
  const out = onTheTable(play);
  const cards = [...play.deck, ...play.discard, ...out.cards];
  expect(cards).toHaveLength(MAIN_DECK.length);
  expect(new Set(cards).size).toBe(MAIN_DECK.length);
  const lens = [...play.lensDeck, ...play.lensDiscard, ...out.lens];
  expect(lens).toHaveLength(LENS_CARDS.length);
  expect(new Set(lens).size).toBe(LENS_CARDS.length);
}

/**
 * Play the game that has just started to its end. Returns every card and Lens card that was on
 * the table at any point, and whether a discard pile was ever shuffled back in.
 */
function playAndWatch(t: Table): { cards: Set<CardId>; lens: Set<LensId>; recycled: boolean } {
  const cards = new Set<CardId>();
  const lens = new Set<LensId>();
  let recycled = false;
  let discards = (t.game.play as PlayState).discard.length;
  let lensDiscards = (t.game.play as PlayState).lensDiscard.length;
  const look = (game: Game): void => {
    const play = game.play as PlayState;
    const out = onTheTable(play);
    for (const card of out.cards) cards.add(card);
    for (const one of out.lens) lens.add(one);
    // A discard pile only ever grows: it shrinks when its deck ran out and took it back.
    if (play.discard.length < discards || play.lensDiscard.length < lensDiscards) recycled = true;
    discards = play.discard.length;
    lensDiscards = play.lensDiscard.length;
    expectNothingLost(game);
  };
  look(t.game);
  playOut(t, look);
  expect(t.game.status).toBe('finished');
  return { cards, lens, recycled };
}

const sorted = (ids: Iterable<number>): number[] => [...ids].sort((a, b) => a - b);

describe('the first game of a room', () => {
  // These hands were written down from the engine as it was before a room remembered anything.
  it('is dealt exactly as it always was, from the same dice', () => {
    const t = new Table(2024);
    t.start(4);
    expect(t.std.seats.map((seat) => seat.hand)).toEqual([
      [243, 212, 193, 203, 153, 196],
      [105, 46, 134, 204, 190, 230],
      [137, 24, 291, 125, 263, 45],
      [1, 163, 279, 253, 78, 248],
    ]);
    expect(t.std.deck).toHaveLength(276);
    expect(t.std.deck.slice(-5)).toEqual([102, 142, 104, 96, 3]);
    expect(t.std.discard).toEqual([]);
    expect(t.std.lensDeck).toHaveLength(96);
    expect(t.std.lensDeck.slice(-4)).toEqual([80, 43, 59, 26]);
    expect(t.std.lensDiscard).toEqual([]);
    expect(t.game.seen).toBeUndefined();
  });

  it('is dealt as it always was in Team Play and Head to Head too', () => {
    const team = new Table(2026);
    team.start(9);
    expect(team.std.seats.map((seat) => seat.hand)).toEqual([
      [136, 92, 197, 183, 45, 65],
      [200, 234, 85, 12, 19, 179],
      [111, 32, 51, 94, 115, 260],
      [159, 0, 57, 77, 216, 264],
    ]);

    const two = new Table(2025);
    two.start(2);
    expect(two.h2h.round.lensOptions).toEqual([61, 95]);
    two.do(two.h2h.round.judge, { type: 'chooseLens', lens: 61 });
    expect(two.h2h.round.cards).toEqual([127, 183, 61, 51, 201]);
    expect(two.h2h.deck).toHaveLength(295);
    expect(two.h2h.discard).toEqual([]);
  });

  it('never has anything seen while it is being played', () => {
    const t = new Table(31);
    t.start(4);
    playOut(t, (game) => expect(game.seen).toBeUndefined());
    expect('seen' in t.game).toBe(false);
  });
});

describe('"Play again" remembers what the room has seen', () => {
  it('records every card that has left the draw piles, and keeps it through the lobby', () => {
    const t = new Table(32);
    t.start(4);
    const first = playAndWatch(t);
    const play = t.std;
    t.do('p1', { type: 'playAgain' });

    // Everything that was ever on the table, and nothing that is still in a draw pile.
    expect(t.game.seen?.cards).toEqual(sorted(first.cards));
    expect(t.game.seen?.lens).toEqual(sorted(first.lens));
    expect(t.game.seen?.cards).toEqual(range(MAIN_DECK.length).filter((card) => !play.deck.includes(card)));
    expect(t.game.seen?.lens).toEqual(range(LENS_CARDS.length).filter((lens) => !play.lensDeck.includes(lens)));

    // Lobby commands, and a trip through the database, leave it alone.
    const seen = t.game.seen;
    t.do(null, { type: 'join', playerId: 'p5', name: 'P5' });
    t.do('p5', { type: 'rename', name: 'Five' });
    t.game = JSON.parse(JSON.stringify(t.game)) as Game;
    t.do('p1', { type: 'kick', playerId: 'p5' });
    expect(t.game.seen).toEqual(seen);
  });

  it('is never part of what a phone is sent', () => {
    const t = new Table(33);
    t.start(3);
    playOut(t);
    t.do('p1', { type: 'playAgain' });
    expect(t.game.seen?.cards.length).toBeGreaterThan(0);
    for (const viewer of ['p1', 'p2', null]) {
      expect(Object.keys(viewFor(t.game, viewer, nobody))).not.toContain('seen');
    }
  });

  it('deals a second game none of the first game’s cards or Lens cards', () => {
    for (const players of [3, 4, 7, 9]) {
      const t = new Table(40 + players);
      t.start(players);
      const first = playAndWatch(t);
      t.do('p1', { type: 'playAgain' });
      t.do('p1', { type: 'start' });

      // The draw piles are what nobody has seen, and the seen cards wait in the discards.
      expect(sorted(t.std.discard)).toEqual(sorted(first.cards));
      expect(sorted(t.std.lensDiscard)).toEqual(sorted(first.lens));
      expect(t.game.seen).toBeUndefined();

      const second = playAndWatch(t);
      expect(second.recycled).toBe(false);
      expect(second.cards.size).toBeGreaterThan(0);
      expect(second.lens.size).toBeGreaterThan(0);
      expect([...second.cards].filter((card) => first.cards.has(card))).toEqual([]);
      expect([...second.lens].filter((lens) => first.lens.has(lens))).toEqual([]);
    }
  });

  it('does the same in Head to Head, and from one mode to another', () => {
    const t = new Table(51);
    t.start(2, { versus: true });
    const first = playAndWatch(t);
    t.do('p1', { type: 'playAgain' });
    t.do('p1', { type: 'start' });
    const second = playAndWatch(t);
    expect([...second.cards].filter((card) => first.cards.has(card))).toEqual([]);
    expect([...second.lens].filter((lens) => first.lens.has(lens))).toEqual([]);

    // A third person arrives, so the next game is Standard. It still knows both games.
    t.do('p1', { type: 'playAgain' });
    expect(t.game.seen?.cards).toEqual(sorted([...first.cards, ...second.cards]));
    expect(t.game.seen?.lens).toEqual(sorted([...first.lens, ...second.lens]));
    t.do(null, { type: 'join', playerId: 'p3', name: 'P3' });
    t.do('p1', { type: 'start' });
    const third = playAndWatch(t);
    expect(third.recycled).toBe(false);
    const before = new Set([...first.cards, ...second.cards]);
    const lensBefore = new Set([...first.lens, ...second.lens]);
    expect([...third.cards].filter((card) => before.has(card))).toEqual([]);
    expect([...third.lens].filter((lens) => lensBefore.has(lens))).toEqual([]);
  });

  it('plays the same games again from the same dice and the same moves', () => {
    const t = new Table(52);
    t.start(4);
    playOut(t, undefined, { dice: seeded(9052) });
    t.do('p1', { type: 'playAgain' });
    t.do('p1', { type: 'start' });
    playOut(t, undefined, { dice: seeded(9053) });
    t.do('p1', { type: 'playAgain' });

    const random = seeded(52);
    let replay: Game = createGame(t.game.code, t.game.createdAt);
    for (const entry of t.game.log) {
      const result = applyCommand(replay, entry.by, entry.command, { now: entry.at, random });
      if (!result.ok) throw new Error(`replay refused ${entry.command.type}: ${result.error}`);
      replay = result.game;
    }
    expect(JSON.stringify(replay)).toBe(JSON.stringify(t.game));
  });
});

describe('when the cards nobody has seen run out', () => {
  /** A room in the lobby after a game, with all but `cards` cards and `lens` Lens cards seen. */
  function nearlyThrough(seed: number, players: number, unseen: { cards: CardId[]; lens: LensId[] }): Table {
    const t = new Table(seed);
    t.start(players);
    playOut(t);
    t.do('p1', { type: 'playAgain' });
    t.edit((game) => {
      game.seen = {
        cards: range(MAIN_DECK.length).filter((card) => !unseen.cards.includes(card)),
        lens: range(LENS_CARDS.length).filter((lens) => !unseen.lens.includes(lens)),
      };
    });
    return t;
  }

  it('deals them first, then shuffles the seen cards back in partway through the deal', () => {
    const unseen = { cards: [7, 19, 42, 77, 110, 150, 199, 233, 260, 299], lens: [5] };
    const t = nearlyThrough(61, 4, unseen);
    t.do('p1', { type: 'start' });

    // 24 cards to deal and 10 unseen: the first hand and most of the second are the unseen ones.
    const dealt = t.std.seats.flatMap((seat) => seat.hand);
    expect(dealt).toHaveLength(24);
    expect(new Set(dealt).size).toBe(24);
    expect(sorted(dealt.slice(0, 10))).toEqual(unseen.cards);
    expect(dealt.slice(10).filter((card) => unseen.cards.includes(card))).toEqual([]);
    expect(t.std.seats.map((seat) => seat.hand.length)).toEqual([6, 6, 6, 6]);
    // The seen cards went back in as the draw pile, and the discards start again from nothing.
    expect(t.std.deck).toHaveLength(MAIN_DECK.length - 24);
    expect(t.std.discard).toEqual([]);
    expectNothingLost(t.game);

    // The Lens deck does the same on the first draw: the one unseen card, then one from the rest.
    t.do(t.judge(), { type: 'flip' });
    expect(t.std.round.lensOptions).toHaveLength(2);
    expect(t.std.round.lensOptions[0]).toBe(5);
    expect(t.std.round.lensOptions[1]).not.toBe(5);
    expect(t.std.lensDeck).toHaveLength(LENS_CARDS.length - 2);
    expect(t.std.lensDiscard).toEqual([]);
    expectNothingLost(t.game);

    // The game plays out, and nothing is ever dealt twice at once.
    t.do(t.judge(), { type: 'chooseLens', lens: 5 });
    playAndWatch(t);

    // After a pile has gone round, what the room has seen is what has left the new pile.
    const play = t.std;
    t.do('p1', { type: 'playAgain' });
    expect(t.game.seen?.cards).toEqual(range(MAIN_DECK.length).filter((card) => !play.deck.includes(card)));
    expect(t.game.seen?.cards.length).toBeLessThan(MAIN_DECK.length - 10);
  });

  it('goes round partway through a later round as well', () => {
    // Enough unseen for the deal and a round or two, so the pile runs out while drawing back up.
    const t = nearlyThrough(62, 4, { cards: range(30), lens: range(3) });
    t.do('p1', { type: 'start' });
    expect(t.std.deck).toHaveLength(6);
    expect(t.std.discard).toHaveLength(MAIN_DECK.length - 30);
    const watched = playAndWatch(t);
    expect(watched.recycled).toBe(true);
    for (const card of range(30)) expect(watched.cards.has(card)).toBe(true);
  });

  it('does it in Head to Head, where the first deal is a Lens draw', () => {
    const t = nearlyThrough(63, 2, { cards: [11, 22, 33], lens: [9] });
    t.do('p1', { type: 'start' });
    expect(t.h2h.round.lensOptions[0]).toBe(9);
    expect(new Set(t.h2h.round.lensOptions).size).toBe(2);
    t.do(t.h2h.round.judge, { type: 'chooseLens', lens: 9 });
    expect(sorted(t.h2h.round.cards.slice(0, 3))).toEqual([11, 22, 33]);
    expect(new Set(t.h2h.round.cards).size).toBe(5);
    expectNothingLost(t.game);
    playAndWatch(t);
  });

  it('starts from a whole shuffled deck once every card has been seen', () => {
    const t = nearlyThrough(64, 4, { cards: [], lens: [] });
    expect(t.game.seen?.cards).toHaveLength(MAIN_DECK.length);
    t.do('p1', { type: 'start' });
    expect(t.game.seen).toBeUndefined();
    expect(t.std.deck).toHaveLength(MAIN_DECK.length - 24);
    expect(t.std.discard).toEqual([]);
    expect(t.std.lensDeck).toHaveLength(LENS_CARDS.length);
    expect(t.std.lensDiscard).toEqual([]);
    expectNothingLost(t.game);

    // The same dice deal it the same hands as a room that has seen nothing.
    const withAll = nearlyThrough(64, 4, { cards: [], lens: [] });
    const withNone = nearlyThrough(64, 4, { cards: range(MAIN_DECK.length), lens: range(LENS_CARDS.length) });
    expect(withNone.game.seen).toEqual({ cards: [], lens: [] });
    withAll.do('p1', { type: 'start' });
    withNone.do('p1', { type: 'start' });
    expect(withAll.std.seats.map((seat) => seat.hand)).toEqual(withNone.std.seats.map((seat) => seat.hand));
    expect(withAll.std.lensDeck).toEqual(withNone.std.lensDeck);
  });

  it('keeps the two decks apart: one can be used up while the other is not', () => {
    const t = nearlyThrough(65, 4, { cards: range(MAIN_DECK.length).slice(100), lens: [] });
    t.do('p1', { type: 'start' });
    expect(sorted(t.std.discard)).toEqual(range(100));
    expect(t.std.lensDeck).toHaveLength(LENS_CARDS.length);
    expect(t.std.lensDiscard).toEqual([]);
    expect(t.std.seats.flatMap((seat) => seat.hand).filter((card) => card < 100)).toEqual([]);
  });
});

describe('a game stored before a room remembered anything', () => {
  it('plays again and starts from the whole deck when it was left in the lobby', () => {
    const t = new Table(71);
    t.start(4);
    playOut(t);
    t.do('p1', { type: 'playAgain' });
    // As it was stored then: back in the lobby, and nothing about what was dealt.
    t.edit((game) => {
      delete game.seen;
    });
    expect('seen' in t.game).toBe(false);

    t.do('p1', { type: 'start' });
    expect(t.std.deck).toHaveLength(MAIN_DECK.length - 24);
    expect(t.std.discard).toEqual([]);
    expect(t.std.lensDiscard).toEqual([]);
    const watched = playAndWatch(t);
    expect(watched.recycled).toBe(false);
  });

  it('starts remembering at its next "Play again" when it was stored finished or mid-game', () => {
    const t = new Table(72);
    t.start(3);
    let stored: string | null = null;
    playOut(t, (game) => {
      // A game stored part of the way through, and read back as the database gives it.
      if (stored === null && game.play !== null && game.play.round.index === 2) stored = JSON.stringify(game);
    });
    expect(stored).not.toBeNull();
    t.game = JSON.parse(stored as unknown as string) as Game;
    expect('seen' in t.game).toBe(false);
    playAndWatch(t);
    t.do('p1', { type: 'playAgain' });
    const seen = t.game.seen;
    expect(seen?.cards.length).toBeGreaterThan(18);
    expect(seen?.lens.length).toBeGreaterThan(0);
    t.do('p1', { type: 'start' });
    const second = playAndWatch(t);
    expect([...second.cards].filter((card) => seen?.cards.includes(card))).toEqual([]);
    expect([...second.lens].filter((lens) => seen?.lens.includes(lens))).toEqual([]);
  });

  it('shrugs off a seen list that has been damaged', () => {
    const t = new Table(73);
    t.start(4);
    playOut(t);
    t.do('p1', { type: 'playAgain' });
    t.edit((game) => {
      game.seen = { cards: [3, 3, 3, -1, 9999, 4], lens: [200, 2, 2] };
    });
    t.do('p1', { type: 'start' });
    expect(sorted(t.std.discard)).toEqual([3, 4]);
    expect(sorted(t.std.lensDiscard)).toEqual([2]);
    expectNothingLost(t.game);
  });
});
