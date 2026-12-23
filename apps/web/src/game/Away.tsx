// During a game: whose phone is away, among the people the game is waiting on.

import '../styles/presence.css';

import type { GameView } from '@dykm/engine';
import type { ReactNode } from 'react';
import { Dot } from '../components/Icon';
import { Waiting } from './parts';
import { awayLine, awayNow } from './presence';

interface AwayNoteProps {
  view: GameView;
  /** For inside a line of text (the action bar's status), where a paragraph can't go. */
  inline?: boolean;
}

/**
 * "Dev’s phone is away." Shown only when someone the game is waiting on has dropped off, so
 * the table knows why nothing is happening. Nothing at all when everyone is here.
 */
export function AwayNote({ view, inline = false }: AwayNoteProps) {
  const away = awayNow(view);
  if (away.length === 0) return null;
  const Tag = inline ? 'span' : 'p';
  return (
    <Tag className={`away-note${inline ? ' away-note--inline' : ''}`} role="status">
      <Dot filled={false} size={12} />
      <span>{awayLine(away.map((player) => player.name))}</span>
    </Tag>
  );
}

/** A waiting line, and under it whose phone is away. */
export function WaitingOn({ view, children }: { view: GameView; children: ReactNode }) {
  return (
    <div className="waiting-on">
      <Waiting>{children}</Waiting>
      <AwayNote view={view} />
    </div>
  );
}
