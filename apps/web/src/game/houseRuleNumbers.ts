// House rules, for the screens: which of the game's numbers a host may change, what each is
// called, and how a game that isn't using the printed rules says so.
//
// Nothing here decides anything. The engine owns the limits (RULE_LIMITS) and the checks
// (changeRules), and the server has the last word. This only reads and words.

import { DEFAULT_RULES, RULE_LIMITS, changeRules } from '@dykm/engine';
import type { GameView, Mode, RuleLimit, Rules, RulesPatch } from '@dykm/engine';

/** What is being played: it decides which numbers matter. */
export interface Setting {
  mode: Mode | null;
  /** Players in the game. In Standard it picks the row of cards each and turns as Judge. */
  count: number;
  /** "Playing it casual": no Lens cards, Double Down, or Mulligan. */
  casual: boolean;
}

/** The lobby follows the players in it. A started game is what it started as. */
export function settingOf(view: GameView): Setting {
  const casual = view.lobby.options.casual;
  if (view.play) return { mode: view.play.mode, count: view.players.length, casual };
  return { mode: view.lobby.mode, count: view.players.length, casual };
}

export interface HouseRule {
  /** Unique among every number a host may change: "handSize", "standard.4.cardsEach". */
  id: string;
  /** What the lobby calls it: "Hand size". */
  label: string;
  /** The same, for when the setting it belongs to isn't the one on screen: "Cards each with 4 players". */
  fullLabel: string;
  /** One line on what the number does. */
  hint: string;
  value: number;
  /** The number in the printed rules. */
  printed: number;
  limit: RuleLimit;
  /** How a value reads: "7", or "×3" for the Double Down. */
  show: (value: number) => string;
  /** The change that sets this number, and nothing else. */
  patch: (value: number) => RulesPatch;
}

interface Entry extends Omit<HouseRule, 'value' | 'printed'> {
  read: (rules: Rules) => number;
  /** Whether the number is used in this setting. */
  applies: (setting: Setting) => boolean;
}

const plain = (value: number): string => String(value);

/**
 * The rules with every number in them. A server from before the table's timer sends rules
 * without that one (for the minutes a new page can be talking to an old server), and it reads
 * as the printed number, so nothing shows up as changed and the other steppers still work.
 */
function complete(rules: Rules): Rules {
  return typeof rules.guessSeconds === 'number' ? rules : { ...rules, guessSeconds: DEFAULT_RULES.guessSeconds };
}

/** A number of seconds as a timer setting reads: "Off", "30 sec", "1 min", "1 min 30". */
export function showSeconds(value: number): string {
  if (value <= 0) return 'Off';
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  if (minutes === 0) return `${seconds} sec`;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds}`;
}
const seated = (s: Setting): boolean => s.mode === 'standard' || s.mode === 'team';
const tokens = (s: Setting): boolean => seated(s) && !s.casual;

/** Standard's player counts, from the printed rules. A host can't add one. */
const STANDARD_COUNTS = Object.keys(DEFAULT_RULES.standard)
  .map(Number)
  .sort((a, b) => a - b);

function entries(): Entry[] {
  const out: Entry[] = [];
  for (const count of STANDARD_COUNTS) {
    const here = (s: Setting): boolean => s.mode === 'standard' && s.count === count;
    out.push({
      id: `standard.${count}.cardsEach`,
      label: 'Cards each',
      fullLabel: `Cards each with ${count} players`,
      hint: 'What everyone but the Judge plays each round.',
      limit: RULE_LIMITS.cardsEach,
      show: plain,
      read: (rules) => rules.standard[count]?.cardsEach ?? 0,
      patch: (value) => ({ standard: { [count]: { cardsEach: value } } }),
      applies: here,
    });
    out.push({
      id: `standard.${count}.turnsEach`,
      label: 'Turns as Judge',
      fullLabel: `Turns as Judge with ${count} players`,
      hint: 'How many times everyone is the Judge.',
      limit: RULE_LIMITS.turnsEach,
      show: plain,
      read: (rules) => rules.standard[count]?.turnsEach ?? 0,
      patch: (value) => ({ standard: { [count]: { turnsEach: value } } }),
      applies: here,
    });
  }
  const team = (s: Setting): boolean => s.mode === 'team';
  out.push({
    id: 'team.cardsEach',
    label: 'Cards each',
    fullLabel: 'Cards each in Team Play',
    hint: 'What every team but the Judge’s plays each round.',
    limit: RULE_LIMITS.cardsEach,
    show: plain,
    read: (rules) => rules.team.cardsEach,
    patch: (value) => ({ team: { cardsEach: value } }),
    applies: team,
  });
  out.push({
    id: 'team.turnsEach',
    label: 'Turns as Judge',
    fullLabel: 'Turns as Judge in Team Play',
    hint: 'How many times every team is the Judge.',
    limit: RULE_LIMITS.turnsEach,
    show: plain,
    read: (rules) => rules.team.turnsEach,
    patch: (value) => ({ team: { turnsEach: value } }),
    applies: team,
  });
  out.push({
    id: 'h2h.rounds',
    label: 'Rounds',
    fullLabel: 'Head to Head rounds',
    hint: 'Always an even number, so you both guess as often.',
    limit: RULE_LIMITS.h2hRounds,
    show: plain,
    read: (rules) => rules.h2h.rounds,
    patch: (value) => ({ h2h: { rounds: value } }),
    applies: (s) => s.mode === 'h2h',
  });
  out.push({
    id: 'handSize',
    label: 'Hand size',
    fullLabel: 'Hand size',
    hint: 'How many cards everyone holds.',
    limit: RULE_LIMITS.handSize,
    show: plain,
    read: (rules) => rules.handSize,
    patch: (value) => ({ handSize: value }),
    applies: seated,
  });
  out.push({
    id: 'tableBonus',
    label: 'Table bonus',
    fullLabel: 'Table bonus',
    hint: 'Points for each card the table’s guess gets right.',
    limit: RULE_LIMITS.tableBonus,
    show: plain,
    read: (rules) => rules.tableBonus,
    patch: (value) => ({ tableBonus: value }),
    applies: seated,
  });
  out.push({
    id: 'guessSeconds',
    label: 'Table’s guess timer',
    fullLabel: 'Table’s guess timer',
    hint: 'How long the table has to arrange the cards.',
    limit: RULE_LIMITS.guessSeconds,
    show: showSeconds,
    read: (rules) => complete(rules).guessSeconds,
    patch: (value) => ({ guessSeconds: value }),
    applies: seated,
  });
  out.push({
    id: 'doubleDownMultiplier',
    label: 'Double Down',
    fullLabel: 'Double Down',
    hint: 'How many times the card’s place in the row counts.',
    limit: RULE_LIMITS.doubleDownMultiplier,
    show: (value) => `×${value}`,
    read: (rules) => rules.doubleDownMultiplier,
    patch: (value) => ({ doubleDownMultiplier: value }),
    applies: tokens,
  });
  out.push({
    id: 'mulliganDraw',
    label: 'Mulligan draw',
    fullLabel: 'Mulligan draw',
    hint: 'How many new cards a Mulligan draws.',
    limit: RULE_LIMITS.mulliganDraw,
    show: plain,
    read: (rules) => rules.mulliganDraw,
    patch: (value) => ({ mulliganDraw: value }),
    applies: tokens,
  });
  out.push({
    id: 'lensChoices',
    label: 'Lens choices',
    fullLabel: 'Lens choices',
    hint: 'How many Lens cards the Judge picks from.',
    limit: RULE_LIMITS.lensChoices,
    show: plain,
    read: (rules) => rules.lensChoices,
    patch: (value) => ({ lensChoices: value }),
    applies: (s) => tokens(s) || s.mode === 'h2h',
  });
  return out;
}

const ENTRIES = entries();

function ruleOf(entry: Entry, rules: Rules): HouseRule {
  const { read, applies: _applies, ...rest } = entry;
  return { ...rest, value: read(rules), printed: read(DEFAULT_RULES) };
}

/** The numbers a host may change that are used in this setting, in the order the lobby lists them. */
export function houseRules(rules: Rules, setting: Setting): HouseRule[] {
  return ENTRIES.filter((entry) => entry.applies(setting)).map((entry) => ruleOf(entry, rules));
}

/** Those of them that aren't as printed. */
export function changedRules(rules: Rules, setting: Setting): HouseRule[] {
  return houseRules(rules, setting).filter((rule) => rule.value !== rule.printed);
}

/**
 * Numbers that aren't as printed but aren't used in this setting: for another number of
 * players, or for tokens in a casual game. They count again if the setting changes.
 */
export function changedElsewhere(rules: Rules, setting: Setting): HouseRule[] {
  return ENTRIES.filter((entry) => !entry.applies(setting))
    .map((entry) => ruleOf(entry, rules))
    .filter((rule) => rule.value !== rule.printed);
}

/** Whether any number a host may change isn't as printed, in any setting. */
export function usesHouseRules(rules: Rules): boolean {
  return ENTRIES.some((entry) => entry.read(rules) !== entry.read(DEFAULT_RULES));
}

/** "Hand size 7" */
export function ruleNow(rule: HouseRule, full = false): string {
  return `${full ? rule.fullLabel : rule.label} ${rule.show(rule.value)}`;
}

/** "printed rules: 6" */
export function rulePrinted(rule: HouseRule): string {
  return `printed rules: ${rule.show(rule.printed)}`;
}

/** "Hand size 7 (printed rules: 6)" */
export function houseRuleLine(rule: HouseRule, full = false): string {
  return `${ruleNow(rule, full)} (${rulePrinted(rule)})`;
}

export type Step =
  /** The number can move: `value` is where to, `rules` is the game's rules after it. */
  | { ok: true; value: number; patch: RulesPatch; rules: Rules }
  /** It can't. `why` is the engine's reason, or null at the end of the number's own range. */
  | { ok: false; why: string | null };

/** One tap on a stepper: the next number down (-1) or up (1), if the game could still be played. */
export function stepRule(rules: Rules, rule: HouseRule, direction: -1 | 1): Step {
  const value = rule.value + direction * rule.limit.step;
  if (value < rule.limit.min || value > rule.limit.max) return { ok: false, why: null };
  const patch = rule.patch(value);
  const changed = changeRules(complete(rules), patch);
  return changed.ok ? { ok: true, value, patch, rules: changed.rules } : { ok: false, why: changed.error };
}

/**
 * The most characters this number is ever shown in, over its whole range: 2 for a hand size,
 * 8 for the timer ("2 min 30"). The stepper keeps that much room for the number, so its
 * buttons stay where they are under a thumb while the number goes from "Off" to "1 min 30".
 */
export function widestShown(rule: Pick<HouseRule, 'limit' | 'show'>): number {
  let widest = 0;
  for (let value = rule.limit.min; value <= rule.limit.max; value += rule.limit.step) {
    widest = Math.max(widest, rule.show(value).length);
  }
  return widest;
}

/** Two changes as one, the later one winning where both set the same number. */
export function mergePatches(first: RulesPatch | null, second: RulesPatch): RulesPatch {
  if (first === null) return second;
  const out: RulesPatch = { ...first, ...second };
  if (first.standard || second.standard) {
    const standard: NonNullable<RulesPatch['standard']> = {};
    for (const part of [first.standard, second.standard]) {
      for (const [count, numbers] of Object.entries(part ?? {})) {
        standard[Number(count)] = { ...standard[Number(count)], ...numbers };
      }
    }
    out.standard = standard;
  }
  if (first.team || second.team) out.team = { ...first.team, ...second.team };
  if (first.h2h || second.h2h) out.h2h = { ...first.h2h, ...second.h2h };
  return out;
}

/** Whether two sets of rules agree on every number a host may change. */
export function sameRules(a: Rules, b: Rules): boolean {
  return ENTRIES.every((entry) => entry.read(a) === entry.read(b));
}

// ---------------------------------------------------------------------------
// Notes beside a printed rule
// ---------------------------------------------------------------------------

/** A printed rule the game screens quote that names a number a host may change. */
export type QuotedRule = 'doubleDown' | 'mulligan';

/** How a Double Down reads in the app's own words: "counts double", "counts 3 times". */
export function doubleDownCounts(multiplier: number): string {
  return multiplier === 2 ? 'counts double' : `counts ${multiplier} times`;
}

/** The same as one word after a place: "doubled", "3 times". */
export function doubleDownMark(multiplier: number): string {
  return multiplier === 2 ? 'doubled' : `${multiplier} times`;
}

/**
 * What to say beside a printed rule when this game's number isn't the printed one, or null
 * when it is. The rule's own wording is never changed: this goes next to it.
 *
 * `cardsEach` is how many cards a player plays this round, for the Double Down's "if you
 * played two".
 */
export function houseRuleNote(rules: Rules, about: QuotedRule, cardsEach?: number): string | null {
  const printed = DEFAULT_RULES;
  if (about === 'doubleDown') {
    const parts: string[] = [];
    if (rules.doubleDownMultiplier !== printed.doubleDownMultiplier) {
      parts.push(`In this game it ${doubleDownCounts(rules.doubleDownMultiplier)}, not double.`);
    }
    if (cardsEach !== undefined && cardsEach > 2) {
      parts.push(`You play ${cardsEach} cards a round here, so it’s your highest card.`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }
  // The Mulligan's line already carries this game's number. This says it isn't the printed one.
  return rules.mulliganDraw !== printed.mulliganDraw ? `The printed rules say ${printed.mulliganDraw}.` : null;
}

/**
 * Head to Head's verdicts are a table of scores written for the printed number of rounds. With
 * more or fewer rounds the table stays as it is, so the verdict runs high or low.
 */
export function verdictCaveat(rules: Rules): string | null {
  const printed = DEFAULT_RULES.h2h.rounds;
  if (rules.h2h.rounds === printed) return null;
  return `The Together verdicts are set for ${printed} rounds, so with ${rules.h2h.rounds} they’ll run ${rules.h2h.rounds > printed ? 'high' : 'low'}.`;
}
