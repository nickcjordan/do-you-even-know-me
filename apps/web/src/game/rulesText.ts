// Rules text the game screens show. Every line here is copied from rules.md, character for
// character, so the app never rewords a rule. Lines that carry a number take it from the
// game's own rules, and read exactly as rules.md does when the numbers are the defaults.
//
// `checkRulesText` (run by the dev gallery) confirms each line is still found in rules.md.

import type { Rules } from '@dykm/engine';
import rulesMarkdown from '../content/rules.md?raw';

export const RULE = {
  flip: "Flip the heart token to see if it's a Love It or a Loathe It round.",
  lockIn: 'Without a word, decide your order, lowest to highest.',
  highest: 'Highest is the one you love most (or loathe most).',
  dontReact: 'Try not to react while they do.',
  timesUp: 'When time’s up, the row stays as it is.',
  cantAgree: 'Can’t agree? Vote, and a tie leaves the card where it is.',
  explain: "Now's the time to explain yourself.",
  judgeNoScore: 'You don’t score on your own turn.',
  onceEach: 'You get one of each, to use once per game.',
  doubleDown: "Your card's place in the row counts double (your higher card, if you played two).",
  casual: 'Leave out the Lens cards, Double Down, and Mulligan. Cards still score their place in the row.',
  whisper: 'Agree quietly on your cards.',
  unevenTeams: 'Uneven teams are fine.',
  nextBirthday: 'Whoever has the next birthday',
  tiebreak: 'During the tiebreak round, skip the table’s guess and use no tokens.',
  tiebreakSteps: [
    'The next player who isn’t tied is the Judge.',
    'Each tied player plays one card.',
    'The Judge ranks just those cards, and the highest wins.',
  ],
  h2hLoveIt: 'No heart token here: every round is a Love It round.',
  bonusPoint: 'All five right on your first guess? Score a bonus point.',
  secondGuess: 'The Guesser can rearrange any cards, or leave the row alone.',
  versusTie: 'Tied? Play one more round each.',
} as const;

export function mulliganRule(rules: Rules): string {
  return `Discard your hand and draw ${rules.mulliganDraw} new cards.`;
}

export function togetherRule(rules: Rules): string {
  return `Share one score counter. After ${rules.h2h.rounds} rounds, read your verdict.`;
}

export function versusRule(rules: Rules): string {
  return `Keep your own scores. The higher total after ${rules.h2h.rounds} rounds wins. ${RULE.versusTie}`;
}

/** Each line that isn't in rules.md, so a reworded rule can't slip in unnoticed. */
export function checkRulesText(defaults: Rules): string[] {
  const plain = rulesMarkdown.replace(/\*+/g, '');
  const lines = [...Object.values(RULE).flat(), mulliganRule(defaults), togetherRule(defaults), versusRule(defaults)];
  return lines.filter((line) => !plain.includes(line));
}
