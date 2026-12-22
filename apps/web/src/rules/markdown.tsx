// A small Markdown reader, just big enough for rules.md: headings, paragraphs, block quotes,
// tables, ordered and unordered lists (with notes and lists nested inside an item), bold, and
// italic. It never changes the words: it only decides how each piece is drawn.

import type { ReactNode } from 'react';

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: Block[][] };

const HEADING = /^(#{1,3})\s+(.*)$/;
const ORDERED = /^\d+\.\s+(.*)$/;
const BULLET = /^-\s+(.*)$/;
const INDENTED = /^ {2,}\S/;

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

function startsBlock(line: string): boolean {
  return HEADING.test(line) || ORDERED.test(line) || BULLET.test(line) || line.startsWith('|') || line.startsWith('>');
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function parseMarkdown(source: string): Block[] {
  return parseLines(source.replace(/\r\n/g, '\n').split('\n'));
}

function parseLines(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (isBlank(line)) {
      i += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = (heading[1] ?? '#').length as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: heading[2] ?? '' });
      i += 1;
      continue;
    }

    if (line.startsWith('>')) {
      const quoted: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) {
        quoted.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: quoted.join(' ') });
      continue;
    }

    if (line.startsWith('|')) {
      const table: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('|')) {
        table.push(cells(lines[i] ?? ''));
        i += 1;
      }
      // The second line is the |---|---| divider.
      const [head = [], , ...rows] = table;
      blocks.push({ type: 'table', head, rows });
      continue;
    }

    if (ORDERED.test(line) || BULLET.test(line)) {
      const ordered = ORDERED.test(line);
      const marker = ordered ? ORDERED : BULLET;
      const items: Block[][] = [];
      while (i < lines.length) {
        const first = marker.exec(lines[i] ?? '');
        if (!first) break;
        const item: string[] = [first[1] ?? ''];
        i += 1;
        // Indented lines (and the blank lines between them) belong to this item.
        while (i < lines.length) {
          const next = lines[i] ?? '';
          if (INDENTED.test(next)) {
            item.push(next.replace(/^ {1,3}/, ''));
            i += 1;
          } else if (isBlank(next) && INDENTED.test(lines[i + 1] ?? '')) {
            item.push('');
            i += 1;
          } else {
            break;
          }
        }
        items.push(parseLines(item));
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i] ?? '')) {
      paragraph.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
  }
  return blocks;
}

/** A paragraph that is one italic run is a note: commentary, not a rule. */
export function isNote(text: string): boolean {
  return /^\*[^*].*[^*]\*$/.test(text) && !text.slice(1, -1).includes('*');
}

/** Bold and italic. Everything else is shown as written. */
export function renderInline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g)
    .filter((part) => part !== '')
    .map((part, index) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
      if (part.startsWith('*') && part.endsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>;
      return part;
    });
}

/** The words of a piece of Markdown with the emphasis marks taken off. */
export function plainText(text: string): string {
  return text.replace(/\*+/g, '');
}
