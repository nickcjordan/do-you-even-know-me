// The rulebook's box: white, a 2px border, and a filled tab growing out of the top-left corner.

import type { ReactNode } from 'react';
import { Icon } from './Icon';

export type Tone = 'standard' | 'team' | 'h2h' | 'neutral';

interface BoxProps {
  /** The words in the corner tab. */
  tab: ReactNode;
  /** A UI icon name for the tab. */
  icon?: string;
  /** Which color the box wears. Leave off to take the color of the mode around it. */
  tone?: Tone;
  /** Something small to sit opposite the tab, on the box's top edge. */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Box({ tab, icon, tone, aside, className, children }: BoxProps) {
  return (
    <section className={`box${className ? ` ${className}` : ''}`} data-mode={tone}>
      <div className="box__top">
        <h2 className="box__tab">
          {icon ? <Icon name={icon} size={14} strokeWidth={2.4} /> : null}
          <span>{tab}</span>
        </h2>
        {aside ? <div className="box__aside">{aside}</div> : null}
      </div>
      <div className="box__body">{children}</div>
    </section>
  );
}

interface ModeStripProps {
  mode: Exclude<Tone, 'neutral'>;
  count: string;
  name: string;
  description: string;
}

/** A mode strip from the rulebook's cover: the player count in a filled block, then the mode. */
export function ModeStrip({ mode, count, name, description }: ModeStripProps) {
  return (
    <div className="mode-strip" data-mode={mode}>
      <span className="mode-strip__count">{count}</span>
      <span className="mode-strip__text">
        <span className="mode-strip__name">{name}</span>
        <span className="mode-strip__desc">{description}</span>
      </span>
    </div>
  );
}

/** The three strips, worded as on the cover. */
export const MODE_STRIPS: ModeStripProps[] = [
  { mode: 'standard', count: '3 to 7', name: 'Standard', description: 'Everyone for themselves' },
  { mode: 'team', count: '8+', name: 'Team Play', description: 'Teams share a hand and a score' },
  { mode: 'h2h', count: '2', name: 'Head to Head', description: 'Together, or against each other' },
];

/** A numbered step, as in the rulebook: a filled circle with the number. */
export function StepNumber({ n }: { n: number }) {
  return (
    <span className="step-number" aria-hidden="true">
      {n}
    </span>
  );
}
