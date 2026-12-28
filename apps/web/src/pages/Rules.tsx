// /rules: the rules, word for word from rules.md (a byte-for-byte copy of the handoff's file,
// read in at build time), drawn in the style of the printed rulebook: a box with a corner
// tab for each section, numbered steps, and the italic note style for commentary.
//
// Two lines of the file are not rules and are left out: its own title ("Rules: ... (current)")
// and the note to implementers under it.

import type { ReactNode } from 'react';
import type { Tone } from '../components/Box';
import { Box, StepNumber } from '../components/Box';
import { SiteBar } from '../components/Chrome';
import { Token } from '../components/Token';
import type { TokenKind } from '../components/Token';
import rulesMarkdown from '../content/rules.md?raw';
import type { Block } from '../rules/markdown';
import { isNote, parseMarkdown, plainText, renderInline } from '../rules/markdown';
import { useTitle } from './useTitle';

interface Section {
  title: string;
  blocks: Block[];
}

/** Everything from the first "##" on, split at each "##". */
function sections(blocks: Block[]): Section[] {
  const out: Section[] = [];
  for (const block of blocks) {
    if (block.type === 'heading' && block.level === 2) out.push({ title: block.text, blocks: [] });
    else out[out.length - 1]?.blocks.push(block);
  }
  return out;
}

/** A section wears its mode's color, as the rulebook's boxes do. */
function toneFor(title: string): Tone {
  if (title.includes('Head to Head')) return 'h2h';
  if (title.includes('Team Play')) return 'team';
  if (title.includes('Standard')) return 'standard';
  return 'neutral';
}

/** The token drawn beside the line that introduces it. */
function tokenFor(text: string): TokenKind | null {
  if (text.startsWith('**Double Down.**')) return 'dd';
  if (text.startsWith('**Mulligan.**')) return 'mul';
  return null;
}

const RULES = sections(parseMarkdown(rulesMarkdown));

export function Rules() {
  useTitle('Rules');
  return (
    <div className="page rules">
      <SiteBar rulesLink={false} />
      <h1 className="title">Rules</h1>
      {/* Not a rule, and not from rules.md: where to look when a game plays by other numbers. */}
      <p className="note">
        These are the printed rules, as changed in December 2026: a rulebook printed before then has no timer, Judge’s
        pad, or card codes. A host can change some of the numbers for a game (house rules), and the game lists any
        that differ.
      </p>
      {/* Not a rule either, and not from rules.md: what the site does in place of the pad and the timer in the box. */}
      <p className="note">
        Playing on this site? Your phone is the Judge’s pad, so it keeps your order for you, and the timer for the
        table’s guess runs on every screen.
      </p>
      <div className="stack">
        {RULES.map((section) => (
          <Box key={section.title} tab={section.title} tone={toneFor(section.title)}>
            <Blocks blocks={section.blocks} />
          </Box>
        ))}
      </div>
    </div>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: { block: Block }): ReactNode {
  switch (block.type) {
    case 'heading':
      return <h3 className="rules__subhead">{renderInline(block.text)}</h3>;

    case 'paragraph':
      if (isNote(block.text)) return <p className="note">{plainText(block.text)}</p>;
      return (
        <>
          <p>{renderInline(block.text)}</p>
          {block.text.startsWith('The heart token has a heart') ? (
            <div className="rules__hearts" aria-hidden="true">
              <Token kind="love" size={56} />
              <Token kind="loathe" size={56} />
            </div>
          ) : null}
        </>
      );

    case 'quote':
      return <blockquote className="note">{renderInline(block.text)}</blockquote>;

    case 'table': {
      const ladder = block.head[block.head.length - 1] === 'Verdict';
      return (
        <table className={`rules-table${ladder ? ' rules-table--ladder' : ''}`}>
          <thead>
            <tr>
              {block.head.map((cell, index) => (
                <th key={index} scope="col">
                  {renderInline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr
                key={r}
                style={ladder ? { ['--step' as string]: block.rows.length > 1 ? r / (block.rows.length - 1) : 1 } : undefined}
              >
                {row.map((cell, c) =>
                  c === 0 ? (
                    <th key={c} scope="row">
                      {renderInline(cell)}
                    </th>
                  ) : (
                    <td key={c}>{renderInline(cell)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }

    case 'list':
      if (block.ordered) {
        return (
          <ol className="steps">
            {block.items.map((item, index) => (
              <li key={index} className="steps__item">
                <StepNumber n={index + 1} />
                <div className="steps__text">
                  <span className="visually-hidden">Step {index + 1}. </span>
                  <Blocks blocks={item} />
                </div>
              </li>
            ))}
          </ol>
        );
      }
      return (
        <ul className="bullets">
          {block.items.map((item, index) => {
            const first = item[0];
            const token = first?.type === 'paragraph' ? tokenFor(first.text) : null;
            return (
              <li key={index} className={token ? 'bullets__item--token' : undefined}>
                {token ? <Token kind={token} size={48} /> : null}
                <div className="bullets__text">
                  <Blocks blocks={item} />
                </div>
              </li>
            );
          })}
        </ul>
      );
  }
}
