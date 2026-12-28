// One Card component for every place a card shows up.
//   tall (default): the printed shape. Its size is its width: set --card-w, or let it fill.
//   short: the printed card's width with only the height its words need, for a hand on a phone.
//   wide: the same card laid out as a row, for lists. Its size is --card-u (one print point).
// See styles/card.css for where the numbers come from.
//
// Every card carries its short code in the top corner (T7, L12): what the Judge writes on the
// Judge's pad in place of the whole card. It is read out with the card, so it isn't hidden from
// a screen reader.

import type { CardId, LensId } from '@dykm/engine';
import type { CSSProperties } from 'react';
import { LENS_PREFIX, cardInfo, categoryInfo, lensInfo } from '../cards';
import { Icon } from './Icon';

type Shape = 'tall' | 'short' | 'wide';

interface MainCardProps {
  id: CardId;
  shape?: Shape;
  /** Leave the description off, for a row people have already read and are now sorting. */
  brief?: boolean;
  className?: string;
}

/** A main-deck card: the "corner tab" design, tinted version. */
export function MainCard({ id, shape = 'tall', brief = false, className }: MainCardProps) {
  const card = cardInfo(id);
  const category = categoryInfo(card.category);
  const length = card.text.length;
  // The print file steps the phrase down over 38 and over 50 characters.
  const step = length > 50 ? ' card__phrase--s2' : length > 38 ? ' card__phrase--s1' : '';
  const style = { '--c': category.color, '--bg': category.tint, '--d': category.deep } as CSSProperties;
  return (
    <div className={cardClass('card--main', shape, [brief ? 'card--brief' : '', className ?? ''].join(' '))}>
      <div className="card__panel" style={style}>
        {/* One line across the top: the tab, then the code. On a card too narrow for both, the
            tab's words give way, so the two never touch. */}
        <div className="card__top">
          <div className="card__tab">
            <Icon name={category.icon} from="cards" />
            <span>{category.name}</span>
          </div>
          {card.code ? <span className="card__code">{card.code}</span> : null}
        </div>
        <div className="card__body">
          <div className="card__mid">
            <p className={`card__phrase${step}`}>{card.text}</p>
          </div>
          {card.description && !brief ? <p className="card__desc">{card.description}</p> : null}
        </div>
      </div>
    </div>
  );
}

interface LensCardProps {
  id: LensId;
  className?: string;
}

/** A Lens card: the "title block" design. */
export function LensCard({ id, className }: LensCardProps) {
  const lens = lensInfo(id);
  return (
    <div className={cardClass('card--lens', 'tall', className)}>
      <div className="card__panel">
        <div className="card__lhead">
          <Icon name="lens" from="cards" strokeWidth={2.2} />
          <span>LENS</span>
        </div>
        {lens.code ? <span className="card__code">{lens.code}</span> : null}
        <div className="card__body">
          <span className="card__sub">{LENS_PREFIX}</span>
          <div className="card__mid">
            <p className="card__phrase">{lens.text}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The place of a card that hasn't been shown yet. */
export function HiddenCard({ label = 'Not shown yet', className }: { label?: string; className?: string }) {
  return (
    <div className={cardClass('card--hidden', 'wide', className)}>
      <div className="card__panel">
        <div className="card__body">
          <div className="card__mid">{label}</div>
        </div>
      </div>
    </div>
  );
}

function cardClass(kind: string, shape: Shape, extra?: string): string {
  const shapeClass = shape === 'wide' ? 'card--wide' : shape === 'short' ? 'card--short' : '';
  return ['card', kind, shapeClass, (extra ?? '').trim()].filter(Boolean).join(' ');
}
