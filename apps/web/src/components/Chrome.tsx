// The frame around a screen: the site bar, the notices at the top, the action bar at the bottom.

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ConnState, Notice } from '../net/useGameSocket';
import { Dot, Icon } from './Icon';
import { Logo } from './Token';

interface SiteBarProps {
  /** Shown beside the logo on a game's pages. */
  code?: string;
  /** Hide the rules link on the rules page itself. */
  rulesLink?: boolean;
}

export function SiteBar({ code, rulesLink = true }: SiteBarProps) {
  return (
    <header className="site-bar">
      <Link to="/" className="site-bar__home" aria-label="Do You Even Know Me? Home">
        <Logo width={48} />
        <span className="site-bar__name">{code ? `Game ${code}` : 'Do You Even Know Me?'}</span>
      </Link>
      {rulesLink ? (
        <Link to="/rules" className="site-bar__link">
          Rules
        </Link>
      ) : null}
    </header>
  );
}

interface TopStackProps {
  conn?: ConnState;
  notice?: Notice | null;
  onDismiss?: () => void;
  children?: ReactNode;
}

/** Sticks to the top: the reconnecting line, a refused move, and the game's status box. */
export function TopStack({ conn = 'open', notice, onDismiss, children }: TopStackProps) {
  return (
    <div className="top-stack">
      {conn === 'reconnecting' ? (
        <p className="conn" role="status">
          <Dot filled={false} />
          Reconnecting…
        </p>
      ) : null}
      {notice ? (
        <div className="notice" role="alert" key={notice.id}>
          <span className="notice__text">{notice.message}</span>
          <button type="button" className="notice__close" onClick={onDismiss} aria-label="Dismiss">
            <Icon name="cross" size={20} />
          </button>
        </div>
      ) : null}
      {children}
    </div>
  );
}

interface ActionBarProps {
  /** A line above the buttons: a count, or why the button isn't ready. */
  status?: ReactNode;
  children: ReactNode;
}

/** The screen's main action, pinned to the bottom where a thumb can reach it. */
export function ActionBar({ status, children }: ActionBarProps) {
  return (
    <div className="action-bar">
      {status ? (
        <p className="action-bar__status" aria-live="polite">
          {status}
        </p>
      ) : null}
      {children}
    </div>
  );
}
