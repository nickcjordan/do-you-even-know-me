// Line icons in the same style as the cards' category icons: a 24 x 24 box, stroke 2,
// round caps and joins. Category and Lens icons come from the card data; the rest are the
// few the interface itself needs.

import { iconPath } from '../cards';

const UI_PATHS = {
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6 6l12 12M18 6L6 18',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v7h14v-7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  users: 'M5 20v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1M7 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M17 11a3 3 0 0 0 0-6M19 20v-1a4 4 0 0 0-2-3.5',
  round: 'M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  list: 'M4 7h16M4 12h16M4 17h10',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  arrowLeft: 'M19 12H5M11 6l-6 6 6 6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  clock: 'M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0',
  cards: 'M8 4h11v15H8zM8 7H5v13h10',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2',
} as const;

export type UiIconName = keyof typeof UI_PATHS;

interface IconProps {
  /** A UI icon name, or a card-data icon key ("travel", "lens", ...) with `from="cards"`. */
  name: string;
  from?: 'ui' | 'cards';
  size?: number;
  strokeWidth?: number;
  className?: string;
}

export function Icon({ name, from = 'ui', size = 20, strokeWidth = 2, className }: IconProps) {
  const d = from === 'cards' ? iconPath(name) : (UI_PATHS as Record<string, string>)[name] ?? '';
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

/** Connection status: a filled dot for here, a hollow one for away. Always paired with text. */
export function Dot({ filled, size = 10 }: { filled: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <circle
        cx="5"
        cy="5"
        r="3.75"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export type MarkKind = 'yes' | 'no' | 'wait';

const MARK_PATHS: Record<MarkKind, string> = {
  yes: 'M7 12.5l3.5 3.5L17 9',
  no: 'M8.5 8.5l7 7M15.5 8.5l-7 7',
  wait: 'M7.5 12h.01M12 12h.01M16.5 12h.01',
};

/**
 * A round mark that never leans on color: a filled circle with a check for yes (a right spot,
 * cards in), a hollow circle with a cross for no, a hollow circle with three dots for not yet.
 * Always paired with words.
 */
export function Mark({ kind, size = 20 }: { kind: MarkKind; size?: number }) {
  const filled = kind === 'yes';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
      <path
        d={MARK_PATHS[kind]}
        fill="none"
        stroke={filled ? '#fff' : 'currentColor'}
        strokeWidth={kind === 'wait' ? 2.8 : 2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
