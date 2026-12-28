import { DEFAULT_RULES, changeRules } from '@dykm/engine';
import type { GameView, Rules, RulesPatch } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import {
  changedElsewhere,
  changedRules,
  doubleDownCounts,
  doubleDownMark,
  houseRuleLine,
  houseRuleNote,
  houseRules,
  mergePatches,
  ruleNow,
  rulePrinted,
  sameRules,
  settingOf,
  showSeconds,
  stepRule,
  usesHouseRules,
  verdictCaveat,
  widestShown,
} from './houseRuleNumbers';
import type { HouseRule, Setting } from './houseRuleNumbers';

const standard = (count: number, casual = false): Setting => ({ mode: 'standard', count, casual });
const TEAM: Setting = { mode: 'team', count: 9, casual: false };
const H2H: Setting = { mode: 'h2h', count: 2, casual: false };
const NOBODY: Setting = { mode: null, count: 1, casual: false };

function withPatch(patch: RulesPatch, from: Rules = DEFAULT_RULES): Rules {
  const changed = changeRules(from, patch);
  if (!changed.ok) throw new Error(changed.error);
  return changed.rules;
}

function find(rules: Rules, setting: Setting, label: string): HouseRule {
  const rule = houseRules(rules, setting).find((r) => r.label === label);
  if (!rule) throw new Error(`no ${label}`);
  return rule;
}

const labels = (rules: HouseRule[]): string[] => rules.map((rule) => rule.label);

describe('houseRules', () => {
  it('lists the numbers a Standard game uses, with this player count’s cards and turns', () => {
    const rules = houseRules(DEFAULT_RULES, standard(4));
    expect(labels(rules)).toEqual([
      'Cards each',
      'Turns as Judge',
      'Hand size',
      'Table bonus',
      'Table’s guess timer',
      'Double Down',
      'Mulligan draw',
      'Lens choices',
    ]);
    expect(rules.map((rule) => rule.value)).toEqual([2, 2, 6, 1, 60, 2, 6, 2]);
    expect(find(DEFAULT_RULES, standard(3), 'Turns as Judge').value).toBe(3);
    expect(find(DEFAULT_RULES, standard(7), 'Cards each').value).toBe(1);
  });

  it('leaves the Lens cards and power tokens out of a casual game', () => {
    expect(labels(houseRules(DEFAULT_RULES, standard(4, true)))).toEqual([
      'Cards each',
      'Turns as Judge',
      'Hand size',
      'Table bonus',
      'Table’s guess timer',
    ]);
    expect(labels(houseRules(DEFAULT_RULES, { ...TEAM, casual: true }))).toEqual([
      'Cards each',
      'Turns as Judge',
      'Hand size',
      'Table bonus',
      'Table’s guess timer',
    ]);
  });

  it('lists Team Play’s own cards and turns', () => {
    const rules = withPatch({ team: { cardsEach: 1, turnsEach: 3 } });
    expect(labels(houseRules(rules, TEAM))).toEqual(labels(houseRules(rules, standard(4))));
    expect(find(rules, TEAM, 'Cards each')).toMatchObject({ value: 1, printed: 2, fullLabel: 'Cards each in Team Play' });
    expect(find(rules, TEAM, 'Turns as Judge')).toMatchObject({ value: 3, printed: 2 });
    // Standard's numbers are untouched.
    expect(find(rules, standard(4), 'Cards each').value).toBe(2);
  });

  it('lists the table’s guess timer for Standard and Team Play, casual or not, in half minutes', () => {
    for (const setting of [standard(3), standard(7), standard(4, true), TEAM, { ...TEAM, casual: true }]) {
      expect(find(DEFAULT_RULES, setting, 'Table’s guess timer')).toMatchObject({
        id: 'guessSeconds',
        value: 60,
        printed: 60,
        limit: { min: 0, max: 180, step: 30 },
        hint: 'How long the table has to arrange the cards.',
      });
    }
    // Head to Head has no table's guess.
    expect(labels(houseRules(DEFAULT_RULES, H2H))).not.toContain('Table’s guess timer');

    expect([0, 30, 60, 90, 120, 150, 180].map(showSeconds)).toEqual([
      'Off',
      '30 sec',
      '1 min',
      '1 min 30',
      '2 min',
      '2 min 30',
      '3 min',
    ]);
    const off = find(withPatch({ guessSeconds: 0 }), standard(4), 'Table’s guess timer');
    expect(houseRuleLine(off)).toBe('Table’s guess timer Off (printed rules: 1 min)');
    expect(houseRuleLine(find(withPatch({ guessSeconds: 150 }), TEAM, 'Table’s guess timer'))).toBe(
      'Table’s guess timer 2 min 30 (printed rules: 1 min)',
    );
    // In a 2-player lobby it is a change that isn't in use.
    expect(changedElsewhere(withPatch({ guessSeconds: 0 }), H2H).map((rule) => rule.id)).toEqual(['guessSeconds']);
  });

  it('knows the longest a number is ever shown, so a stepper can keep its buttons still', () => {
    // "2 min 30" and "1 min 30".
    expect(widestShown(find(DEFAULT_RULES, standard(4), 'Table’s guess timer'))).toBe(8);
    expect(widestShown(find(DEFAULT_RULES, standard(4), 'Hand size'))).toBe(2);
    expect(widestShown(find(DEFAULT_RULES, standard(4), 'Table bonus'))).toBe(1);
  });

  it('reads the timer as printed when a server from before it sends rules without the number', () => {
    const old = { ...DEFAULT_RULES } as Partial<Rules>;
    delete old.guessSeconds;
    const rule = find(old as Rules, standard(4), 'Table’s guess timer');
    expect(rule.value).toBe(60);
    expect(changedRules(old as Rules, standard(4))).toEqual([]);
    expect(usesHouseRules(old as Rules)).toBe(false);
    // And the other numbers can still be stepped.
    expect(stepRule(old as Rules, find(old as Rules, standard(4), 'Hand size'), 1)).toMatchObject({ ok: true, value: 7 });
  });

  it('lists the rounds and the Lens choices for Head to Head, casual or not', () => {
    expect(labels(houseRules(DEFAULT_RULES, H2H))).toEqual(['Rounds', 'Lens choices']);
    expect(labels(houseRules(DEFAULT_RULES, { ...H2H, casual: true }))).toEqual(['Rounds', 'Lens choices']);
    expect(find(DEFAULT_RULES, H2H, 'Rounds')).toMatchObject({ value: 8, printed: 8, limit: { min: 2, max: 20, step: 2 } });
  });

  it('lists nothing until there are enough players for a mode', () => {
    expect(houseRules(DEFAULT_RULES, NOBODY)).toEqual([]);
  });

  it('gives every number an id of its own', () => {
    const ids = new Set<string>();
    for (const setting of [standard(3), standard(4), standard(5), standard(6), standard(7), TEAM, H2H]) {
      for (const rule of houseRules(DEFAULT_RULES, setting)) ids.add(rule.id);
    }
    // 5 player counts with 2 numbers each, 2 for teams, the rounds, and 6 shared.
    expect(ids.size).toBe(19);
  });

  it('builds a change the engine takes for every number, at both ends of its range', () => {
    for (const setting of [standard(3), standard(5), standard(7), TEAM, H2H]) {
      for (const rule of houseRules(DEFAULT_RULES, setting)) {
        for (const value of [rule.limit.min, rule.limit.max]) {
          const changed = changeRules(DEFAULT_RULES, rule.patch(value));
          // Some ends can't be reached on their own (a row too long); the shape is still right.
          if (!changed.ok) expect(changed.error).not.toMatch(/whole number|even number|Standard is for/);
          else expect(find(changed.rules, setting, rule.label).value).toBe(value);
        }
      }
    }
  });
});

describe('what differs from the printed rules', () => {
  it('is nothing for the printed rules', () => {
    for (const setting of [standard(4), TEAM, H2H, NOBODY]) {
      expect(changedRules(DEFAULT_RULES, setting)).toEqual([]);
      expect(changedElsewhere(DEFAULT_RULES, setting)).toEqual([]);
    }
    expect(usesHouseRules(DEFAULT_RULES)).toBe(false);
  });

  it('reads as a short line for each changed number', () => {
    const rules = withPatch({ handSize: 7, doubleDownMultiplier: 3, standard: { 4: { cardsEach: 3 } } });
    expect(changedRules(rules, standard(4)).map((rule) => houseRuleLine(rule))).toEqual([
      'Cards each 3 (printed rules: 2)',
      'Hand size 7 (printed rules: 6)',
      'Double Down ×3 (printed rules: ×2)',
    ]);
    const hand = find(rules, standard(4), 'Hand size');
    expect(ruleNow(hand)).toBe('Hand size 7');
    expect(rulePrinted(hand)).toBe('printed rules: 6');
    expect(usesHouseRules(rules)).toBe(true);
  });

  it('keeps a number for another player count apart, and names where it belongs', () => {
    const rules = withPatch({ handSize: 7, standard: { 4: { cardsEach: 3 } }, h2h: { rounds: 10 } });
    // A fifth player joined: 4 players' cards each no longer applies.
    expect(changedRules(rules, standard(5)).map((rule) => houseRuleLine(rule))).toEqual(['Hand size 7 (printed rules: 6)']);
    expect(changedElsewhere(rules, standard(5)).map((rule) => houseRuleLine(rule, true))).toEqual([
      'Cards each with 4 players 3 (printed rules: 2)',
      'Head to Head rounds 10 (printed rules: 8)',
    ]);
    // With 2 players, only the rounds are in use.
    expect(changedRules(rules, H2H).map((rule) => houseRuleLine(rule))).toEqual(['Rounds 10 (printed rules: 8)']);
    expect(changedElsewhere(rules, H2H).map((rule) => rule.id)).toEqual(['standard.4.cardsEach', 'handSize']);
  });

  it('counts a changed token number as not in use in a casual game', () => {
    const rules = withPatch({ mulliganDraw: 8, tableBonus: 2 });
    expect(changedRules(rules, standard(4, true)).map((rule) => rule.id)).toEqual(['tableBonus']);
    expect(changedElsewhere(rules, standard(4, true)).map((rule) => rule.id)).toEqual(['mulliganDraw']);
    expect(usesHouseRules(rules)).toBe(true);
  });

  it('says so before anyone has joined, when no mode is set', () => {
    const rules = withPatch({ handSize: 7 });
    expect(changedRules(rules, NOBODY)).toEqual([]);
    expect(changedElsewhere(rules, NOBODY).map((rule) => rule.id)).toEqual(['handSize']);
  });
});

describe('settingOf', () => {
  const lobby = (mode: GameView['lobby']['mode'], players: number, casual: boolean): GameView =>
    ({
      players: Array.from({ length: players }, (_, i) => ({ id: `p${i}` })),
      lobby: { mode, options: { casual, h2hScoring: 'together' } },
      play: null,
    }) as unknown as GameView;

  it('follows the players in the lobby', () => {
    expect(settingOf(lobby('standard', 5, false))).toEqual(standard(5));
    expect(settingOf(lobby('h2h', 2, true))).toEqual({ mode: 'h2h', count: 2, casual: true });
    expect(settingOf(lobby(null, 1, false))).toEqual(NOBODY);
  });

  it('is what the game started as, once it has', () => {
    const view = { ...lobby('standard', 9, false), play: { mode: 'team' } } as unknown as GameView;
    expect(settingOf(view)).toEqual(TEAM);
  });
});

describe('stepRule', () => {
  it('moves a number one step and gives the change to send', () => {
    const hand = find(DEFAULT_RULES, standard(4), 'Hand size');
    const up = stepRule(DEFAULT_RULES, hand, 1);
    expect(up).toMatchObject({ ok: true, value: 7, patch: { handSize: 7 } });
    if (up.ok) expect(up.rules.handSize).toBe(7);
    expect(stepRule(DEFAULT_RULES, hand, -1)).toMatchObject({ ok: true, value: 5, patch: { handSize: 5 } });
  });

  it('changes this player count’s row only', () => {
    const cards = find(DEFAULT_RULES, standard(5), 'Cards each');
    expect(stepRule(DEFAULT_RULES, cards, 1)).toMatchObject({ ok: true, patch: { standard: { 5: { cardsEach: 2 } } } });
    const turns = find(DEFAULT_RULES, TEAM, 'Turns as Judge');
    expect(stepRule(DEFAULT_RULES, turns, 1)).toMatchObject({ ok: true, patch: { team: { turnsEach: 3 } } });
  });

  it('moves Head to Head’s rounds two at a time', () => {
    const rounds = find(DEFAULT_RULES, H2H, 'Rounds');
    expect(stepRule(DEFAULT_RULES, rounds, 1)).toMatchObject({ ok: true, value: 10, patch: { h2h: { rounds: 10 } } });
    expect(stepRule(DEFAULT_RULES, rounds, -1)).toMatchObject({ ok: true, value: 6 });
  });

  it('stops at the ends of a number’s range, with nothing to explain', () => {
    const low = withPatch({ handSize: 3 });
    expect(stepRule(low, find(low, standard(4), 'Hand size'), -1)).toEqual({ ok: false, why: null });
    const high = withPatch({ handSize: 10 });
    expect(stepRule(high, find(high, standard(4), 'Hand size'), 1)).toEqual({ ok: false, why: null });
    expect(stepRule(DEFAULT_RULES, find(DEFAULT_RULES, standard(4), 'Table bonus'), -1)).toEqual({ ok: false, why: null });
  });

  it('gives the engine’s reason when the game couldn’t be played', () => {
    // 7 players, 2 cards each is a row of 12. 3 each would be 18.
    const seven = withPatch({ standard: { 7: { cardsEach: 2 } } });
    expect(stepRule(seven, find(seven, standard(7), 'Cards each'), 1)).toEqual({
      ok: false,
      why: 'With 7 players, 3 cards each makes a row of 18. A row can hold 12 at most.',
    });
    // A hand of 4 can't drop to 3 while anyone plays 3 cards.
    const three = withPatch({ handSize: 4, mulliganDraw: 4, standard: { 4: { cardsEach: 3 } } });
    expect(stepRule(three, find(three, standard(4), 'Hand size'), -1)).toEqual({
      ok: false,
      why: 'With 4 players, everyone plays 3 cards, so a hand needs at least 4 cards.',
    });
  });
});

describe('mergePatches', () => {
  it('starts from nothing', () => {
    expect(mergePatches(null, { handSize: 7 })).toEqual({ handSize: 7 });
  });

  it('keeps both changes, the later winning for the same number', () => {
    expect(mergePatches({ handSize: 7, tableBonus: 2 }, { handSize: 8 })).toEqual({ handSize: 8, tableBonus: 2 });
  });

  it('merges inside the player counts, teams and Head to Head', () => {
    const first: RulesPatch = { standard: { 4: { cardsEach: 3 } }, team: { cardsEach: 1 }, h2h: { rounds: 10 } };
    const second: RulesPatch = {
      standard: { 4: { turnsEach: 1 }, 5: { cardsEach: 2 } },
      team: { turnsEach: 3 },
      h2h: { rounds: 12 },
    };
    const merged = mergePatches(first, second);
    expect(merged).toEqual({
      standard: { 4: { cardsEach: 3, turnsEach: 1 }, 5: { cardsEach: 2 } },
      team: { cardsEach: 1, turnsEach: 3 },
      h2h: { rounds: 12 },
    });
    // What the engine makes of the merged change is what it makes of the two in turn.
    expect(withPatch(merged)).toEqual(withPatch(second, withPatch(first)));
  });

  it('leaves the changes it was given alone', () => {
    const first: RulesPatch = { standard: { 4: { cardsEach: 3 } } };
    mergePatches(first, { standard: { 4: { turnsEach: 1 } } });
    expect(first).toEqual({ standard: { 4: { cardsEach: 3 } } });
  });
});

describe('sameRules', () => {
  it('compares every number a host may change', () => {
    expect(sameRules(DEFAULT_RULES, withPatch({}))).toBe(true);
    expect(sameRules(DEFAULT_RULES, withPatch({ handSize: 7 }))).toBe(false);
    expect(sameRules(DEFAULT_RULES, withPatch({ standard: { 6: { turnsEach: 2 } } }))).toBe(false);
    expect(sameRules(withPatch({ h2h: { rounds: 10 } }), withPatch({ h2h: { rounds: 10 } }))).toBe(true);
  });
});

describe('notes beside a printed rule', () => {
  it('says nothing when the number is the printed one', () => {
    expect(houseRuleNote(DEFAULT_RULES, 'doubleDown', 2)).toBeNull();
    expect(houseRuleNote(DEFAULT_RULES, 'doubleDown')).toBeNull();
    expect(houseRuleNote(DEFAULT_RULES, 'mulligan')).toBeNull();
    expect(verdictCaveat(DEFAULT_RULES)).toBeNull();
  });

  it('says what a Double Down counts for in this game', () => {
    expect(houseRuleNote(withPatch({ doubleDownMultiplier: 3 }), 'doubleDown', 2)).toBe('In this game it counts 3 times, not double.');
    expect(doubleDownCounts(2)).toBe('counts double');
    expect(doubleDownCounts(4)).toBe('counts 4 times');
    expect(doubleDownMark(2)).toBe('doubled');
    expect(doubleDownMark(3)).toBe('3 times');
  });

  it('says which card a Double Down is on when a player plays more than two', () => {
    expect(houseRuleNote(DEFAULT_RULES, 'doubleDown', 3)).toBe('You play 3 cards a round here, so it’s your highest card.');
    expect(houseRuleNote(withPatch({ doubleDownMultiplier: 4 }), 'doubleDown', 3)).toBe(
      'In this game it counts 4 times, not double. You play 3 cards a round here, so it’s your highest card.',
    );
    // One card each is what the printed rule already covers.
    expect(houseRuleNote(DEFAULT_RULES, 'doubleDown', 1)).toBeNull();
  });

  it('says what the printed Mulligan draws', () => {
    expect(houseRuleNote(withPatch({ mulliganDraw: 8 }), 'mulligan')).toBe('The printed rules say 6.');
  });

  it('warns that the verdicts were written for the printed number of rounds', () => {
    expect(verdictCaveat(withPatch({ h2h: { rounds: 12 } }))).toBe(
      'The Together verdicts are set for 8 rounds, so with 12 they’ll run high.',
    );
    expect(verdictCaveat(withPatch({ h2h: { rounds: 4 } }))).toBe(
      'The Together verdicts are set for 8 rounds, so with 4 they’ll run low.',
    );
  });
});
