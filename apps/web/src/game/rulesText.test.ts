import { DEFAULT_RULES } from '@dykm/engine';
import { describe, expect, it } from 'vitest';
import rulesMarkdown from '../content/rules.md?raw';
import { isNote, parseMarkdown } from '../rules/markdown';
import type { Block } from '../rules/markdown';
import { RULE, checkRulesText } from './rulesText';

describe('the rules lines the screens show', () => {
  it('are all found in rules.md, character for character', () => {
    expect(checkRulesText(DEFAULT_RULES)).toEqual([]);
  });

  it('include the timer’s line and the Judge’s lead as rules.md now has them', () => {
    expect(RULE.timesUp).toBe('When time’s up, the row stays as it is.');
    expect(RULE.lockIn).toBe('Without a word, decide your order, lowest to highest.');
    expect(rulesMarkdown).toContain(`Start the one-minute timer. Everyone else arranges the cards in the order they think you chose, lowest to highest. ${RULE.timesUp}`);
  });

  it('would catch a line that had been reworded', () => {
    expect(checkRulesText({ ...DEFAULT_RULES, mulliganDraw: 7 })).toEqual(['Discard your hand and draw 7 new cards.']);
  });
});

describe('rules.md as the rules page reads it', () => {
  const blocks = parseMarkdown(rulesMarkdown);
  const lists = (from: Block[]): Extract<Block, { type: 'list' }>[] =>
    from.flatMap((block) => (block.type === 'list' ? [block, ...block.items.flatMap(lists)] : []));
  const tables = blocks.filter((block): block is Extract<Block, { type: 'table' }> => block.type === 'table');

  it('lists the Judge’s pad and the timer in the box', () => {
    const box = tables.find((table) => table.rows.some((row) => row[0] === 'Main deck'));
    expect(box?.rows.map((row) => row[0])).toEqual([
      'Main deck',
      'Lens cards',
      'Power tokens',
      'Heart token (Love It / Loathe It)',
      'Judge’s pad and pen',
      'One-minute timer',
      'Score counters',
      'Tray',
    ]);
    // Every row has the three cells its heading has.
    for (const row of box?.rows ?? []) expect(row).toHaveLength(box?.head.length ?? 0);
    expect(box?.rows[4]).toEqual(['Judge’s pad and pen', '1', 'Standard, Team Play']);
    expect(box?.rows[5]).toEqual(['One-minute timer', '1', 'Standard, Team Play']);
  });

  it('keeps both notes under “Lock in” inside that step, and the steps numbered 1 to 8', () => {
    const round = lists(blocks).find(
      (list) => list.ordered && list.items.some((item) => item[0]?.type === 'paragraph' && item[0].text.startsWith('**Lock in.**')),
    );
    expect(round?.items).toHaveLength(8);
    const lockIn = round?.items[3] ?? [];
    expect(lockIn.map((block) => block.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    const notes = lockIn.slice(1).map((block) => (block.type === 'paragraph' ? block.text : ''));
    expect(notes).toEqual([
      '*Highest is the one you love most (or loathe most).*',
      '*Every card has a short code in its top corner, like T7. Write those, not the whole card, and keep the pad to yourself.*',
    ]);
    expect(notes.every(isNote)).toBe(true);
    const guess = round?.items[4]?.[0];
    expect(guess?.type === 'paragraph' ? guess.text : '').toBe(
      '**The table’s guess.** Start the one-minute timer. Everyone else arranges the cards in the order they think you chose, lowest to highest. When time’s up, the row stays as it is.',
    );
  });
});
