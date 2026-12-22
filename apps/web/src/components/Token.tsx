// The tokens and the logo, drawn from the handoff's own symbol sheet (design/token-symbols.svg,
// copied byte for byte to src/assets). The sheet is added to the page once; everything else
// points at its symbols, so the art is never redrawn here.

import type { Flip } from '@dykm/engine';
import sprite from '../assets/token-symbols.svg?raw';

/** Puts the symbol sheet in the page. Render it once, at the top of the app. */
export function TokenSprite() {
  // Zero-sized, not display:none, so the symbols stay available to every <use>.
  return (
    <div
      aria-hidden="true"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      dangerouslySetInnerHTML={{ __html: sprite }}
    />
  );
}

export type TokenKind = 'dd' | 'mul' | 'love' | 'loathe';

const TOKEN_NAME: Record<TokenKind, string> = {
  dd: 'Double Down',
  mul: 'Mulligan',
  love: 'Love It',
  loathe: 'Loathe It',
};

interface TokenProps {
  kind: TokenKind;
  /** Diameter in px. */
  size?: number;
  /** A power token that has been played: dimmed. Always pair it with the word "used". */
  used?: boolean;
  /** Read the token's name to screen readers. Leave off when the name is written next to it. */
  labelled?: boolean;
  className?: string;
}

// No viewBox on these <svg>s: each symbol in the sheet carries its own, and fills the box it is given.
export function Token({ kind, size = 32, used = false, labelled = false, className }: TokenProps) {
  const classes = ['token', used ? 'token--used' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <svg
      className={classes}
      width={size}
      height={size}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? TOKEN_NAME[kind] : undefined}
      aria-hidden={labelled ? undefined : true}
      focusable="false"
    >
      <use href={`#tok-${kind}`} />
    </svg>
  );
}

export function flipName(flip: Flip): string {
  return flip === 'love' ? 'Love It' : 'Loathe It';
}

/** Love It or Loathe It: always the heart token's art and the words together. */
export function FlipBadge({ flip, size = 28 }: { flip: Flip; size?: number }) {
  return (
    <span className="flip-badge">
      <Token kind={flip} size={size} />
      <span className="flip-badge__text">{flipName(flip)}</span>
    </span>
  );
}

interface PowerTokenProps {
  kind: 'dd' | 'mul';
  used: boolean;
  size?: number;
  /** Show the token's name beside it. Without it the name is still read to screen readers. */
  named?: boolean;
}

/** A seat's power token: full strength while it's unplayed, dimmed with "used" once played. */
export function PowerToken({ kind, used, size = 28, named = false }: PowerTokenProps) {
  return (
    <span className={`power-token${used ? ' power-token--used' : ''}`}>
      <Token kind={kind} size={size} used={used} />
      <span className="power-token__text">
        {named ? (
          <span className="power-token__name">{TOKEN_NAME[kind]}</span>
        ) : (
          <span className="visually-hidden">{TOKEN_NAME[kind]}</span>
        )}
        {used ? (
          <span className="power-token__state">used</span>
        ) : (
          <span className="visually-hidden">not used yet</span>
        )}
      </span>
    </span>
  );
}

interface LogoProps {
  /** Width in px. The logo is 19.2 : 12. */
  width?: number;
  className?: string;
}

/** The logo: one solid color (currentColor), never outlined or mirrored. */
export function Logo({ width = 96, className }: LogoProps) {
  return (
    <svg
      className={className}
      width={width}
      height={(width * 12) / 19.2}
      role="img"
      aria-label="Do You Even Know Me? logo: two eyes glancing sideways, one eyebrow raised"
      focusable="false"
    >
      <use href="#logo" />
    </svg>
  );
}
