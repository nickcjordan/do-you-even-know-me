import { describe, expect, it } from 'vitest';
import { LENS_CARDS, MAIN_DECK } from './cards.js';
import { RULE_LIMITS, ROW_MAX, changeRules, readRulesPatch, rulesProblem } from './house-rules.js';
import { DEFAULT_RULES, createGame, viewFor } from './index.js';
import type { Command, Game, Rules, RulesPatch, StandardRound } from './index.js';
import { Table, playOut, seeded } from './test-helpers.js';

const nobody = new Set<string>();

/** DEFAULT_RULES with a patch laid over it, which must be allowed. */
function rulesWith(patch: RulesPatch): Rules {
  const changed = changeRules(DEFAULT_RULES, patch);
  if (!changed.ok) throw new Error(`should be allowed: ${changed.error}`);
  return changed.rules;
}

/** Why a patch over DEFAULT_RULES is refused. */
function refusal(patch: RulesPatch): string {
  const changed = changeRules(DEFAULT_RULES, patch);
  if (changed.ok) throw new Error(`should be refused: ${JSON.stringify(patch)}`);
  return changed.error;
}

describe('readRulesPatch', () => {
  it('reads every number a host may change', () => {
    const patch: RulesPatch = {
      handSize: 7,
      standard: { 4: { cardsEach: 3, turnsEach: 1 }, 5: { turnsEach: 3 } },
      team: { cardsEach: 1, turnsEach: 3 },
      tableBonus: 2,
      doubleDownMultiplier: 3,
      mulliganDraw: 7,
      lensChoices: 3,
      guessSeconds: 90,
      h2h: { rounds: 10 },
    };
    expect(readRulesPatch(patch)).toEqual(patch);
    // As it comes off the wire, where an object's keys are text.
    expect(readRulesPatch(JSON.parse(JSON.stringify(patch)))).toEqual(patch);
  });

  it('reads a patch that names nothing, and skips fields left undefined', () => {
    expect(readRulesPatch({})).toEqual({});
    expect(readRulesPatch({ handSize: undefined, standard: {}, team: {}, h2h: {} })).toEqual({
      standard: {},
      team: {},
      h2h: {},
    });
  });

  it('gives back a copy', () => {
    const raw = { standard: { 4: { cardsEach: 3 } } };
    const patch = readRulesPatch(raw);
    expect(patch?.standard).not.toBe(raw.standard);
    expect(patch?.standard?.[4]).not.toBe(raw.standard[4]);
  });

  it.each([
    [null],
    ['handSize'],
    [7],
    [[{ handSize: 7 }]],
    [{ handSize: '7' }],
    [{ handSize: null }],
    [{ handSize: Number.NaN }],
    [{ handSize: Number.POSITIVE_INFINITY }],
    [{ tableBonus: true }],
    [{ guessSeconds: '60' }],
    [{ guessSeconds: null }],
    [{ standard: [] }],
    [{ standard: { four: { cardsEach: 2 } } }],
    [{ standard: { '04': { cardsEach: 2 } } }],
    [{ standard: { 4: 2 } }],
    [{ standard: { 4: { cardsEach: '2' } } }],
    [{ standard: { 4: { cards: 2 } } }],
    [{ team: { teams: 2 } }],
    [{ team: { minPlayers: 6 } }],
    [{ team: 2 }],
    [{ h2h: { cards: 3 } }],
    [{ h2h: { rounds: '8' } }],
    [{ h2h: { bands: [] } }],
    [{ h2h: 8 }],
    // Not house rules at all.
    [{ casual: true }],
    [{ handSize: 7, deckSize: 500 }],
  ])('refuses %j', (raw) => {
    expect(readRulesPatch(raw)).toBeNull();
  });

  it('refuses keys that could be mistaken for a built-in', () => {
    expect(readRulesPatch(JSON.parse('{"__proto__": {"handSize": 9}}'))).toBeNull();
    expect(readRulesPatch(JSON.parse('{"standard": {"__proto__": {"cardsEach": 2}}}'))).toBeNull();
    expect(readRulesPatch(JSON.parse('{"constructor": 1}'))).toBeNull();
  });

  it('refuses a patch that names far too many player counts', () => {
    const standard: Record<number, object> = {};
    for (let count = 1; count <= 30; count++) standard[count] = {};
    expect(readRulesPatch({ standard })).toBeNull();
  });
});

describe('rulesProblem', () => {
  it('finds nothing wrong with the printed rules', () => {
    expect(rulesProblem(DEFAULT_RULES)).toBeNull();
  });

  it.each([
    ['handSize', RULE_LIMITS.handSize, /hand size has to be a whole number from 3 to 10/],
    ['tableBonus', RULE_LIMITS.tableBonus, /table bonus has to be a whole number from 1 to 5/],
    ['doubleDownMultiplier', RULE_LIMITS.doubleDownMultiplier, /Double Down multiplier has to be a whole number from 2 to 4/],
    ['mulliganDraw', RULE_LIMITS.mulliganDraw, /Mulligan draw has to be a whole number from 3 to 10/],
    ['lensChoices', RULE_LIMITS.lensChoices, /Lens choices has to be a whole number from 1 to 4/],
  ] as const)('keeps %s inside its range', (key, limit, message) => {
    expect(changeRules(DEFAULT_RULES, { [key]: limit.min }).ok).toBe(true);
    expect(changeRules(DEFAULT_RULES, { [key]: limit.max }).ok).toBe(true);
    expect(refusal({ [key]: limit.min - 1 })).toMatch(message);
    expect(refusal({ [key]: limit.max + 1 })).toMatch(message);
    expect(refusal({ [key]: limit.min + 0.5 })).toMatch(message);
    expect(refusal({ [key]: -limit.max })).toMatch(message);
  });

  it('keeps the table’s guess timer to half minutes, from off to 3 minutes', () => {
    expect(RULE_LIMITS.guessSeconds).toEqual({ min: 0, max: 180, step: 30 });
    for (const guessSeconds of [0, 30, 60, 90, 120, 150, 180]) {
      expect(rulesWith({ guessSeconds }).guessSeconds).toBe(guessSeconds);
    }
    const message =
      'The table’s guess timer has to be a whole number of seconds from 0 to 180, in steps of 30. 0 turns it off.';
    for (const guessSeconds of [-30, -1, 1, 15, 45, 59, 61, 75.5, 181, 210, 600, Number.NaN]) {
      expect(refusal({ guessSeconds })).toBe(message);
    }
    // Rules that have lost the number altogether can't be played either.
    const without = { ...DEFAULT_RULES } as Partial<Rules>;
    delete without.guessSeconds;
    expect(rulesProblem(without as Rules)).toBe(message);
  });

  it('keeps cards each and turns as Judge inside their ranges, for every player count and for teams', () => {
    for (const count of [3, 4, 5, 6, 7]) {
      expect(changeRules(DEFAULT_RULES, { standard: { [count]: { cardsEach: 1, turnsEach: 1 } } }).ok).toBe(true);
      expect(refusal({ standard: { [count]: { cardsEach: 0 } } })).toBe(
        `Cards each with ${count} players has to be a whole number from 1 to 3.`,
      );
      expect(refusal({ standard: { [count]: { cardsEach: 4 } } })).toMatch(/whole number from 1 to 3/);
      expect(refusal({ standard: { [count]: { cardsEach: 1.5 } } })).toMatch(/whole number from 1 to 3/);
      expect(refusal({ standard: { [count]: { turnsEach: 0 } } })).toBe(
        `Turns as Judge with ${count} players has to be a whole number from 1 to 5.`,
      );
      expect(refusal({ standard: { [count]: { turnsEach: 6 } } })).toMatch(/whole number from 1 to 5/);
    }
    expect(changeRules(DEFAULT_RULES, { team: { cardsEach: 3, turnsEach: 5 } }).ok).toBe(true);
    expect(refusal({ team: { cardsEach: 0 } })).toBe('Cards each in Team Play has to be a whole number from 1 to 3.');
    expect(refusal({ team: { cardsEach: 4 } })).toMatch(/Team Play has to be a whole number from 1 to 3/);
    expect(refusal({ team: { turnsEach: 0 } })).toBe('Turns as Judge in Team Play has to be a whole number from 1 to 5.');
    expect(refusal({ team: { turnsEach: 6 } })).toMatch(/Team Play has to be a whole number from 1 to 5/);
  });

  it('wants an even number of Head to Head rounds, so both players guess as often', () => {
    const message = 'Head to Head needs an even number of rounds, from 2 to 20.';
    for (const rounds of [2, 4, 8, 12, 20]) expect(changeRules(DEFAULT_RULES, { h2h: { rounds } }).ok).toBe(true);
    for (const rounds of [0, 1, 3, 7, 9, 21, 22, 8.5, -8]) expect(refusal({ h2h: { rounds } })).toBe(message);
  });

  it('refuses a row too long to sort', () => {
    // A row is what everyone but the Judge plays: 6 players each playing 3 with 7 at the table.
    expect(refusal({ standard: { 7: { cardsEach: 3 } } })).toBe(
      `With 7 players, 3 cards each makes a row of 18. A row can hold ${ROW_MAX} at most.`,
    );
    expect(refusal({ standard: { 6: { cardsEach: 3 } } })).toMatch(/row of 15/);
    // The longest rows allowed.
    expect(rulesWith({ standard: { 7: { cardsEach: 2 } } }).standard[7]?.cardsEach).toBe(2);
    expect(rulesWith({ standard: { 5: { cardsEach: 3 } } }).standard[5]?.cardsEach).toBe(3);
    expect(rulesWith({ team: { cardsEach: 3 } }).team.cardsEach).toBe(3);
  });

  it('wants a hand bigger than the cards each player must play', () => {
    expect(refusal({ handSize: 3, standard: { 4: { cardsEach: 3 } } })).toBe(
      'With 4 players, everyone plays 3 cards, so a hand needs at least 4 cards.',
    );
    expect(refusal({ handSize: 3, team: { cardsEach: 3 } })).toBe(
      'In Team Play, each team plays 3 cards, so a hand needs at least 4 cards.',
    );
    expect(changeRules(DEFAULT_RULES, { handSize: 4, mulliganDraw: 4, standard: { 4: { cardsEach: 3 } } }).ok).toBe(true);
    // The same check when the hand is fine and the cards each go up, one change at a time.
    const small = rulesWith({ handSize: 3 });
    expect(changeRules(small, { standard: { 3: { cardsEach: 3 } } })).toEqual({
      ok: false,
      error: 'With 3 players, everyone plays 3 cards, so a hand needs at least 4 cards.',
    });
  });

  it('wants a Mulligan to draw more than the cards each player must play', () => {
    expect(refusal({ mulliganDraw: 3, standard: { 3: { cardsEach: 3 } } })).toBe(
      'With 3 players, everyone plays 3 cards, so a Mulligan needs to draw at least 4.',
    );
    expect(refusal({ mulliganDraw: 3, team: { cardsEach: 3 } })).toBe(
      'In Team Play, each team plays 3 cards, so a Mulligan needs to draw at least 4.',
    );
  });

  it('refuses a game that could need more cards than the deck holds', () => {
    // 7 hands of 6, 21 rounds of 12 cards, and 7 Mulligans of 6.
    expect(refusal({ standard: { 7: { cardsEach: 2, turnsEach: 3 } } })).toBe(
      `With 7 players, that game could need 336 cards, and the deck has ${MAIN_DECK.length}. Try fewer turns as Judge, or fewer cards each.`,
    );
    // 5 hands of 6, 20 rounds of 12 cards, and 5 Mulligans of 6: every card, once.
    expect(changeRules(DEFAULT_RULES, { standard: { 5: { cardsEach: 3, turnsEach: 4 } } }).ok).toBe(true);
    // One more card in a hand tips it over, and so does one more in a Mulligan.
    expect(refusal({ handSize: 7, standard: { 5: { cardsEach: 3, turnsEach: 4 } } })).toMatch(/could need 310 cards/);
    expect(refusal({ mulliganDraw: 7, standard: { 5: { cardsEach: 3, turnsEach: 4 } } })).toMatch(/could need 305 cards/);
    // Team Play is 4 seats whatever the head count, so even its biggest game fits: 260 cards.
    expect(changeRules(DEFAULT_RULES, { handSize: 10, mulliganDraw: 10, team: { cardsEach: 3, turnsEach: 5 } }).ok).toBe(true);
  });

  it('refuses a game that could need more Lens cards than there are', () => {
    // 28 rounds and a tiebreak, 4 Lens cards each.
    expect(refusal({ lensChoices: 4, standard: { 7: { turnsEach: 4 } } })).toBe(
      `With 7 players, that game could need 116 Lens cards, and there are ${LENS_CARDS.length}. Try fewer turns as Judge, or fewer Lens choices.`,
    );
    // Head to Head: 20 rounds and up to 6 more to break a Versus tie.
    expect(refusal({ lensChoices: 4, h2h: { rounds: 20 } })).toBe(
      `Head to Head with 20 rounds could need 104 Lens cards, and there are ${LENS_CARDS.length}. Try fewer rounds, or fewer Lens choices.`,
    );
    expect(changeRules(DEFAULT_RULES, { lensChoices: 4, h2h: { rounds: 18 } }).ok).toBe(true);
    expect(changeRules(DEFAULT_RULES, { lensChoices: 3, h2h: { rounds: 20 } }).ok).toBe(true);
  });
});

describe('changeRules', () => {
  it('changes only what the patch names, and never the rules it was given', () => {
    const before = JSON.stringify(DEFAULT_RULES);
    const rules = rulesWith({ handSize: 7, standard: { 4: { cardsEach: 3 } }, h2h: { rounds: 10 } });
    expect(JSON.stringify(DEFAULT_RULES)).toBe(before);
    expect(rules).toEqual({
      ...DEFAULT_RULES,
      handSize: 7,
      standard: { ...DEFAULT_RULES.standard, 4: { cardsEach: 3, turnsEach: 2 } },
      h2h: { ...DEFAULT_RULES.h2h, rounds: 10 },
    });
    expect(Object.isFrozen(rules)).toBe(false);
  });

  it('accepts a patch that changes nothing', () => {
    expect(changeRules(DEFAULT_RULES, {})).toEqual({ ok: true, rules: DEFAULT_RULES });
    expect(changeRules(DEFAULT_RULES, { handSize: 6, standard: { 4: {} } })).toEqual({ ok: true, rules: DEFAULT_RULES });
  });

  it("won't make a new Standard player count", () => {
    expect(refusal({ standard: { 8: { cardsEach: 1, turnsEach: 1 } } })).toBe('Standard is for 3 to 7 players.');
    expect(refusal({ standard: { 2: { cardsEach: 1 } } })).toBe('Standard is for 3 to 7 players.');
  });

  it('checks the rules it ends up with, not only the number that moved', () => {
    // 3 cards each is fine with a hand of 6, and a hand of 3 is fine with 2 cards each. Not both.
    const three = rulesWith({ standard: { 4: { cardsEach: 3 } } });
    expect(changeRules(three, { handSize: 3 }).ok).toBe(false);
    expect(changeRules(three, { handSize: 4 }).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------

const SET: Command = { type: 'setRules', rules: { handSize: 7 } };

describe('setRules', () => {
  it('lets the host change the numbers in the lobby, and shows everyone', () => {
    const t = new Table();
    t.seat(4);
    t.do('p1', { type: 'setRules', rules: { handSize: 7, standard: { 4: { cardsEach: 3 } }, tableBonus: 2 } });
    expect(t.game.rules.handSize).toBe(7);
    expect(t.game.rules.standard[4]).toEqual({ cardsEach: 3, turnsEach: 2 });
    expect(t.game.rules.tableBonus).toBe(2);
    // Everything else is as printed.
    expect({ ...t.game.rules, handSize: 6, tableBonus: 1, standard: DEFAULT_RULES.standard }).toEqual(DEFAULT_RULES);

    for (const viewer of ['p1', 'p3', null]) {
      const view = viewFor(t.game, viewer, nobody);
      expect(view.rules.handSize).toBe(7);
      expect(view.rules.standard[4]?.cardsEach).toBe(3);
    }
    expect(t.game.log[t.game.log.length - 1]).toEqual({
      at: t.now,
      by: 'p1',
      command: { type: 'setRules', rules: { handSize: 7, standard: { 4: { cardsEach: 3 } }, tableBonus: 2 } },
    });
  });

  it('takes one change after another', () => {
    const t = new Table();
    t.seat(3);
    t.do('p1', { type: 'setRules', rules: { handSize: 8 } });
    t.do('p1', { type: 'setRules', rules: { mulliganDraw: 8 } });
    t.do('p1', { type: 'setRules', rules: { handSize: 9 } });
    expect(t.game.rules).toEqual({ ...DEFAULT_RULES, handSize: 9, mulliganDraw: 8 });
    // Sent twice (two quick taps on a slow connection): the second changes nothing, and is fine.
    t.do('p1', { type: 'setRules', rules: { handSize: 9 } });
    expect(t.game.rules.handSize).toBe(9);
  });

  it('never touches the printed rules, or another game', () => {
    const t = new Table();
    t.seat(3);
    t.do('p1', { type: 'setRules', rules: { handSize: 10, h2h: { rounds: 2 }, standard: { 3: { turnsEach: 1 } } } });
    expect(DEFAULT_RULES.handSize).toBe(6);
    expect(DEFAULT_RULES.h2h.rounds).toBe(8);
    expect(DEFAULT_RULES.standard[3]).toEqual({ cardsEach: 2, turnsEach: 3 });
    expect(createGame('NEXT', 1).rules).toEqual(DEFAULT_RULES);
  });

  it('is for the host only', () => {
    const t = new Table();
    t.seat(3);
    expect(t.refuse('p2', SET)).toBe('Only the host can do that.');
    expect(t.refuse('stranger', SET)).toBe("You're not in this game.");
    expect(t.refuse(null, SET)).toBe("You're not in this game.");
    expect(t.refuse('p2', { type: 'resetRules' })).toBe('Only the host can do that.');
    // The host role moves with the host.
    t.do('p1', { type: 'leave' });
    t.do('p2', SET);
    expect(t.game.rules.handSize).toBe(7);
  });

  it('is for the lobby only', () => {
    const lobbyOnly = 'House rules are set in the lobby, before the game starts.';
    const t = new Table();
    t.start(3);
    expect(t.refuse('p1', SET)).toBe(lobbyOnly);
    expect(t.refuse('p1', { type: 'resetRules' })).toBe(lobbyOnly);
    playOut(t);
    expect(t.game.status).toBe('finished');
    expect(t.refuse('p1', SET)).toBe(lobbyOnly);
    expect(t.refuse('p1', { type: 'resetRules' })).toBe(lobbyOnly);
    expect(t.game.rules).toEqual(DEFAULT_RULES);
  });

  it('refuses numbers that would break a game, and leaves the game alone', () => {
    const t = new Table();
    t.seat(4);
    const bad: [RulesPatch, RegExp][] = [
      [{ handSize: 2 }, /hand size has to be a whole number from 3 to 10/],
      [{ handSize: 11 }, /hand size/],
      [{ handSize: 6.5 }, /whole number/],
      [{ standard: { 4: { cardsEach: 0 } } }, /Cards each with 4 players/],
      [{ standard: { 7: { cardsEach: 3 } } }, /row of 18/],
      [{ standard: { 9: { cardsEach: 1 } } }, /Standard is for 3 to 7 players/],
      [{ handSize: 3, standard: { 4: { cardsEach: 3 } } }, /a hand needs at least 4 cards/],
      [{ mulliganDraw: 3, team: { cardsEach: 3 } }, /a Mulligan needs to draw at least 4/],
      [{ tableBonus: 0 }, /table bonus/],
      [{ doubleDownMultiplier: 1 }, /Double Down multiplier/],
      [{ lensChoices: 0 }, /Lens choices/],
      [{ h2h: { rounds: 7 } }, /even number of rounds/],
      [{ standard: { 7: { cardsEach: 2, turnsEach: 5 } } }, /could need \d+ cards, and the deck has 300/],
      // One good number doesn't carry a bad one in with it.
      [{ handSize: 7, tableBonus: 99 }, /table bonus/],
    ];
    for (const [rules, message] of bad) expect(t.refuse('p1', { type: 'setRules', rules })).toMatch(message);
    expect(t.game.rules).toEqual(DEFAULT_RULES);
  });

  it("refuses a patch that isn't one, and anything that isn't a house rule", () => {
    const t = new Table();
    t.seat(3);
    const message = "Those house rules don't look right.";
    const raw: unknown[] = [
      { type: 'setRules' },
      { type: 'setRules', rules: null },
      { type: 'setRules', rules: 7 },
      { type: 'setRules', rules: { handSize: '7' } },
      { type: 'setRules', rules: { h2h: { cards: 3 } } },
      { type: 'setRules', rules: { h2h: { bands: [{ max: null, name: 'Everyone wins' }] } } },
      { type: 'setRules', rules: { team: { teams: 2 } } },
      { type: 'setRules', rules: { handSize: 7, somethingElse: 1 } },
    ];
    for (const command of raw) expect(t.refuse('p1', command as Command)).toBe(message);
    expect(t.game.rules).toEqual(DEFAULT_RULES);
  });

  it("doesn't change which mode a player count gives", () => {
    const t = new Table();
    t.seat(8);
    const teams = t.game.lobby.teams;
    t.do('p1', { type: 'setRules', rules: { team: { cardsEach: 1, turnsEach: 3 }, handSize: 4 } });
    expect(viewFor(t.game, 'p1', nobody).lobby.mode).toBe('team');
    expect(t.game.lobby.teams).toEqual(teams);
    expect(t.game.rules.team).toEqual({ ...DEFAULT_RULES.team, cardsEach: 1, turnsEach: 3 });
  });
});

describe('resetRules', () => {
  it('puts every number back to the printed rules', () => {
    const t = new Table();
    t.seat(4);
    t.do('p1', {
      type: 'setRules',
      rules: {
        handSize: 8,
        standard: { 3: { turnsEach: 1 }, 4: { cardsEach: 3 } },
        team: { cardsEach: 1 },
        tableBonus: 3,
        doubleDownMultiplier: 3,
        mulliganDraw: 8,
        lensChoices: 3,
        guessSeconds: 0,
        h2h: { rounds: 4 },
      },
    });
    expect(t.game.rules).not.toEqual(DEFAULT_RULES);
    expect(t.game.rules.guessSeconds).toBe(0);
    t.do('p1', { type: 'resetRules' });
    expect(t.game.rules).toEqual(DEFAULT_RULES);
    // The game's own copy: changing it again mustn't reach the printed rules.
    expect(t.game.rules).not.toBe(DEFAULT_RULES);
    t.do('p1', SET);
    expect(DEFAULT_RULES.handSize).toBe(6);
    expect(t.game.log.map((entry) => entry.command.type).slice(-3)).toEqual(['setRules', 'resetRules', 'setRules']);
  });

  it('is fine when nothing was changed', () => {
    const t = new Table();
    t.seat(2);
    t.do('p1', { type: 'resetRules' });
    expect(t.game.rules).toEqual(DEFAULT_RULES);
  });
});

describe('play again', () => {
  it('keeps the house rules of the game just played', () => {
    const t = new Table(11);
    t.seat(3);
    const rules: RulesPatch = { handSize: 5, standard: { 3: { cardsEach: 1, turnsEach: 1 } }, tableBonus: 2 };
    t.do('p1', { type: 'setRules', rules });
    const house = t.game.rules;
    t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
    t.do('p1', { type: 'start' });
    playOut(t);
    expect(t.game.status).toBe('finished');

    t.do('p1', { type: 'playAgain' });
    expect(t.game.status).toBe('lobby');
    expect(t.game.rules).toEqual(house);
    expect(viewFor(t.game, 'p2', nobody).rules).toEqual(house);

    // And the next game plays by them, until the host changes them again.
    t.do('p1', { type: 'start' });
    expect(t.std.seats.map((seat) => seat.hand.length)).toEqual([5, 5, 5]);
    expect(t.std.round.cardsEach).toBe(1);
    expect(t.std.judgeOrder).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Whole games
// ---------------------------------------------------------------------------

/** Seat `count` players, set house rules, and start. The host is p1. */
function startWith(t: Table, count: number, rules: RulesPatch, opts: { casual?: boolean; versus?: boolean } = {}): void {
  t.seat(count);
  t.do('p1', { type: 'setRules', rules });
  if (opts.casual) t.do('p1', { type: 'setOptions', options: { casual: true } });
  if (opts.versus) t.do('p1', { type: 'setOptions', options: { h2hScoring: 'versus' } });
  t.do('p1', { type: 'setFirstJudge', playerId: 'p1' });
  t.do('p1', { type: 'start' });
}

/** What the rules say a scored round is worth to each seat, worked out the long way. */
function expectedPoints(round: StandardRound, rules: Rules): Map<number, number> {
  const order = round.judgeOrder ?? [];
  const out = new Map<number, number>();
  for (const seat of round.playingSeats) {
    let points = 0;
    let top = 0;
    for (const card of round.picks[seat] ?? []) {
      const place = order.indexOf(card) + 1;
      points += place;
      if (round.guess?.[place - 1] === card) points += rules.tableBonus;
      top = Math.max(top, place);
    }
    if (round.doubleDowns.includes(seat)) points += (rules.doubleDownMultiplier - 1) * top;
    out.set(seat, round.tiebreak ? 0 : points);
  }
  return out;
}

interface Seen {
  mulligans: number;
  doubleDowns: number;
  tableRight: number;
  rounds: number;
}

/**
 * Play a started Standard or Team Play game to its end, checking at every step that the
 * game's own numbers are the ones in use, and that no deck ever had to be shuffled back in.
 */
function playStandardOut(t: Table): Seen {
  const rules = t.game.rules;
  const seen: Seen = { mulligans: 0, doubleDowns: 0, tableRight: 0, rounds: 0 };
  let discards = 0;
  let lensDiscards = 0;
  const count = t.std.mode === 'team' ? rules.team : (rules.standard[t.std.seats.length] as { cardsEach: number; turnsEach: number });

  expect(t.std.judgeOrder).toHaveLength(t.std.seats.length * count.turnsEach);
  for (const seat of t.std.seats) expect(seat.hand).toHaveLength(rules.handSize);

  playOut(t, (game, move) => {
    const play = game.play;
    if (play === null || play.mode === 'h2h') throw new Error('not a Standard game');
    const round = play.round;

    // A discard pile only ever grows: it shrinks when a deck ran out and took it back.
    expect(play.discard.length).toBeGreaterThanOrEqual(discards);
    expect(play.lensDiscard.length).toBeGreaterThanOrEqual(lensDiscards);
    discards = play.discard.length;
    lensDiscards = play.lensDiscard.length;

    if (!round.tiebreak) expect(round.cardsEach).toBe(count.cardsEach);
    if (round.phase === 'lens') expect(round.lensOptions).toHaveLength(rules.lensChoices);

    if (move.command.type === 'mulligan') {
      seen.mulligans += 1;
      const seat = play.seats.findIndex((s) => s.members.includes(move.by));
      expect(play.seats[seat]?.hand).toHaveLength(rules.mulliganDraw);
    }
    if (move.command.type === 'doubleDown') seen.doubleDowns += 1;

    if (round.phase === 'lock' && !round.tiebreak) {
      expect(round.row).toHaveLength((play.seats.length - 1) * count.cardsEach);
    }
    if (move.command.type === 'nextRound' && game.status === 'playing') {
      // Reset: everyone who played has drawn back up. Nobody ever holds fewer than a hand.
      for (const seat of play.seats) expect(seat.hand.length).toBeGreaterThanOrEqual(rules.handSize);
    }
    if (move.command.type === 'reveal' && round.phase === 'scored') {
      seen.rounds += 1;
      const expected = expectedPoints(round, rules);
      for (const score of round.scores ?? []) {
        expect(score.points).toBe(expected.get(score.seat));
        seen.tableRight += score.cards.filter((c) => c.tableRight).length;
      }
    }
  });

  expect(t.game.status).toBe('finished');
  const totals = t.std.seats.map(() => 0);
  for (const round of [...t.std.history, t.std.round]) {
    for (const score of round.scores ?? []) totals[score.seat] = (totals[score.seat] ?? 0) + score.points;
  }
  expect(t.std.seats.map((seat) => seat.score)).toEqual(totals);
  expect(t.std.winners?.length).toBeGreaterThan(0);
  return seen;
}

describe('a whole game under house rules', () => {
  it('plays Standard to the end by the changed numbers', () => {
    const rules: RulesPatch = {
      handSize: 8,
      standard: { 4: { cardsEach: 3, turnsEach: 1 } },
      tableBonus: 3,
      doubleDownMultiplier: 3,
      mulliganDraw: 5,
      lensChoices: 3,
    };
    const total: Seen = { mulligans: 0, doubleDowns: 0, tableRight: 0, rounds: 0 };
    for (let seed = 1; seed <= 12; seed++) {
      const t = new Table(seed);
      startWith(t, 4, rules);
      expect(t.std.round.cardsEach).toBe(3);
      const seen = playStandardOut(t);
      // 4 players, 1 turn as Judge each, and at most one tiebreak round.
      expect(seen.rounds).toBeGreaterThanOrEqual(4);
      expect(seen.rounds).toBeLessThanOrEqual(5);
      for (const key of ['mulligans', 'doubleDowns', 'tableRight', 'rounds'] as const) total[key] += seen[key];
    }
    // The games really did use what was changed: tokens were played and the table scored.
    expect(total.mulligans).toBeGreaterThan(0);
    expect(total.doubleDowns).toBeGreaterThan(0);
    expect(total.tableRight).toBeGreaterThan(0);
  });

  it('scores the table bonus and Double Down by the changed numbers', () => {
    const t = new Table(3);
    startWith(t, 4, { tableBonus: 4, doubleDownMultiplier: 3 });
    t.toLock();
    const row = t.std.round.row as number[];
    const [first] = t.std.round.playingSeats as [number, ...number[]];
    t.do(t.member(first), { type: 'doubleDown' });
    // The Judge keeps the row as dealt and the table leaves its guess alone, so every card is right.
    t.do(t.judge(), { type: 'lock', order: row });
    t.do(t.member(first), { type: 'submitGuess' });
    t.do(t.judge(), { type: 'reveal', all: true });
    for (const score of t.std.round.scores ?? []) {
      const places = score.cards.map((c) => c.place);
      const plain = places.reduce((sum, place) => sum + place, 0) + 4 * places.length;
      expect(score.points).toBe(score.seat === first ? plain + 2 * Math.max(...places) : plain);
    }
  });

  it('plays Team Play to the end by the changed numbers', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const t = new Table(seed);
      startWith(t, 9, { handSize: 4, team: { cardsEach: 1, turnsEach: 3 }, mulliganDraw: 7, lensChoices: 1 });
      expect(t.std.mode).toBe('team');
      const seen = playStandardOut(t);
      // 4 teams, 3 turns as Judge each, and at most one tiebreak round.
      expect(seen.rounds).toBeGreaterThanOrEqual(12);
      expect(seen.rounds).toBeLessThanOrEqual(13);
    }
  });

  it('plays a casual game to the end by the changed numbers', () => {
    const t = new Table(5);
    startWith(t, 5, { handSize: 3, mulliganDraw: 3, standard: { 5: { cardsEach: 2, turnsEach: 1 } } }, { casual: true });
    const seen = playStandardOut(t);
    expect(seen.mulligans).toBe(0);
    expect(seen.doubleDowns).toBe(0);
  });

  it('plays the longest game the deck allows without shuffling a deck back in', () => {
    // 5 hands of 6, 20 rounds of 12 cards, and room for 5 Mulligans: all 300 cards.
    for (let seed = 1; seed <= 3; seed++) {
      const t = new Table(seed);
      startWith(t, 5, { standard: { 5: { cardsEach: 3, turnsEach: 4 } } });
      const seen = playStandardOut(t);
      expect(seen.rounds).toBeGreaterThanOrEqual(20);
    }
    // The most rounds there can be: 7 players judging 5 times each, 6 cards a round.
    const t = new Table(9);
    startWith(t, 7, { standard: { 7: { turnsEach: 5 } } });
    expect(playStandardOut(t).rounds).toBeGreaterThanOrEqual(35);
  });

  it('plays Head to Head for the changed number of rounds', () => {
    for (const [rounds, lensChoices] of [
      [2, 1],
      [4, 3],
      [12, 4],
      [20, 2],
    ] as const) {
      const t = new Table(rounds);
      startWith(t, 2, { h2h: { rounds }, lensChoices });
      let lensDiscards = 0;
      let discards = 0;
      playOut(t, (game) => {
        const play = game.play;
        if (play === null || play.mode !== 'h2h') throw new Error('not Head to Head');
        if (play.round.phase === 'lens') expect(play.round.lensOptions).toHaveLength(lensChoices);
        expect(play.discard.length).toBeGreaterThanOrEqual(discards);
        expect(play.lensDiscard.length).toBeGreaterThanOrEqual(lensDiscards);
        discards = play.discard.length;
        lensDiscards = play.lensDiscard.length;
      });
      expect(t.game.status).toBe('finished');
      expect(t.h2h.history.length + 1).toBe(rounds);
      expect(t.h2h.result?.scoring).toBe('together');
      expect(viewFor(t.game, 'p1', nobody).play).toMatchObject({ totalRounds: rounds });
    }
  });

  it('breaks a Versus tie after the changed number of rounds', () => {
    const t = new Table(2);
    startWith(t, 2, { h2h: { rounds: 2 } }, { versus: true });
    // One round each, both with 2 right: tied, so one more round each.
    t.playH2HRound(2);
    t.do('p1', { type: 'nextRound' });
    t.playH2HRound(2);
    t.do('p1', { type: 'nextRound' });
    expect(t.game.status).toBe('playing');
    expect(t.h2h.round).toMatchObject({ index: 2, extra: true });
    t.playH2HRound(5);
    t.do('p1', { type: 'nextRound' });
    t.playH2HRound(0);
    t.do('p1', { type: 'nextRound' });
    expect(t.game.status).toBe('finished');
    expect(t.h2h.result).toEqual({ scoring: 'versus', winners: [t.h2h.round.judge] });
  });
});

describe('any house rules the engine accepts', () => {
  /** A patch with every number picked at random from its range. Many are refused together. */
  function randomPatch(random: () => number): RulesPatch {
    const pick = (limit: { min: number; max: number; step: number }): number =>
      limit.min + limit.step * Math.floor((random() * (limit.max - limit.min + limit.step)) / limit.step);
    const L = RULE_LIMITS;
    const standard: Record<number, { cardsEach: number; turnsEach: number }> = {};
    for (const count of [3, 4, 5, 6, 7]) standard[count] = { cardsEach: pick(L.cardsEach), turnsEach: pick(L.turnsEach) };
    return {
      handSize: pick(L.handSize),
      standard,
      team: { cardsEach: pick(L.cardsEach), turnsEach: pick(L.turnsEach) },
      tableBonus: pick(L.tableBonus),
      doubleDownMultiplier: pick(L.doubleDownMultiplier),
      mulliganDraw: pick(L.mulliganDraw),
      lensChoices: pick(L.lensChoices),
      h2h: { rounds: pick(L.h2hRounds) },
      guessSeconds: pick(L.guessSeconds),
    };
  }

  it('give a game that plays to the end at every player count', () => {
    const random = seeded(2026);
    let accepted = 0;
    let refused = 0;
    const played = new Set<number>();
    for (let attempt = 0; attempt < 5000 && accepted < 40; attempt++) {
      const patch = randomPatch(random);
      const changed = changeRules(DEFAULT_RULES, patch);
      if (!changed.ok) {
        refused += 1;
        // The engine refuses what the check refuses, and says the same thing.
        if (refused <= 25) {
          const t = new Table();
          t.seat(2);
          expect(t.refuse('p1', { type: 'setRules', rules: patch })).toBe(changed.error);
        }
        continue;
      }
      accepted += 1;
      const count = 2 + (accepted % 8);
      played.add(count);
      const t = new Table(attempt + 1);
      startWith(t, count, patch, { versus: accepted % 3 === 0, casual: accepted % 5 === 0 });
      expect(t.game.rules).toEqual(changed.rules);
      if (count === 2) {
        playOut(t);
        expect(t.game.status).toBe('finished');
        expect(t.h2h.history.length + 1).toBeGreaterThanOrEqual(changed.rules.h2h.rounds);
      } else {
        playStandardOut(t);
      }
    }
    expect(accepted).toBe(40);
    expect(refused).toBeGreaterThan(0);
    expect([...played].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('leave a started game with the rules it started with', () => {
    const t = new Table(4);
    startWith(t, 3, { handSize: 4, standard: { 3: { cardsEach: 1, turnsEach: 1 } } });
    const started: Game = t.game;
    playOut(t);
    expect(t.game.rules).toEqual(started.rules);
    expect(t.std.history.length + 1).toBeGreaterThanOrEqual(3);
  });
});
